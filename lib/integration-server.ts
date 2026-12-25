// 연동 상태 — 서버 쪽 자료 읽기·사건 기록. **서버 전용.**
//
// 넘겨받는 Supabase 클라이언트가 볼 수 있는 범위를 정한다(세션이면 RLS, service-role 이면 전부).
// 어느 쪽이든 칸을 명시해 읽는다 — sensor_devices.api_key·last_payload 는 절대 읽지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTable } from "@/lib/agri-forecast-server"
import {
  bridgeAlive, deviceState, deviceWarnings, effectiveInterval, expected24h, observedIntervalS, reportedIntervalS,
  sanitizeDetail, summarize, truncateText,
  type DeviceIntegration, type FarmIntegration, type HeartbeatView,
  type IntegrationEventKind, type IntegrationEventRow,
} from "@/lib/integration-status"

const DEVICE_COLS = "id, name, tank_id, active, last_seen_at, created_at"
const HEARTBEAT_COLS =
  "device_id, agent, version, reported_at, started_at, outbox_pending, outbox_oldest_at, rejected_count, last_error, last_error_at, last_sent_at, clock_skew_s, config_ok, detail"
const EVENT_COLS = "kind, device_id, farm_id, detail, created_at"

type Row = Record<string, unknown>
type DbError = { code?: string; message?: string }

type Page = { data: unknown; error: DbError | null; count?: number | null }

/** 한 번에 달라고 하는 줄 수. 서버(PostgREST max-rows)가 더 적게 줘도 아래에서 이어 읽는다. */
const PAGE_SIZE = 1000
/** 폭주 방지 — 한 조회에서 이만큼 넘게는 읽지 않는다. */
const MAX_ROWS = 200_000

/**
 * 조건에 맞는 줄을 **끝까지** 읽는다.
 *
 * PostgREST 는 한 번에 주는 줄 수를 서버 설정(max-rows, Supabase 기본 1000)으로 자른다 — `.limit(5000)` 을
 * 붙여도 1000줄만 오고 오류도 없다. 그래서 전체 건수(count: "exact")를 함께 받아, 다 받을 때까지
 * `.range()` 로 이어 읽는다. 쪽이 겹치거나 빠지지 않게 `run` 은 **순서를 고정**(order)해서 조회해야 한다.
 */
export async function selectAll(
  run: (from: number, to: number) => PromiseLike<Page>,
): Promise<{ rows: Row[]; error: DbError | null }> {
  const rows: Row[] = []
  while (rows.length < MAX_ROWS) {
    const { data, error, count } = await run(rows.length, rows.length + PAGE_SIZE - 1)
    if (error) return { rows, error }
    const page = (data as Row[] | null) ?? []
    rows.push(...page)
    // 빈 쪽이면 끝. 건수를 알면 그만큼, 모르면 꽉 찬 쪽이 아닐 때 끝낸다.
    if (page.length === 0) break
    if (typeof count === "number" ? rows.length >= count : page.length < PAGE_SIZE) break
  }
  return { rows, error: null }
}

/** `.in()` 목록이 길면 주소가 넘친다 — 나눠서 읽고 합친다. 묶음마다 끝까지 읽는다(selectAll). */
async function selectIn(
  ids: string[],
  run: (chunk: string[], from: number, to: number) => PromiseLike<Page>,
  size = 100,
): Promise<{ rows: Row[]; error: DbError | null }> {
  const rows: Row[] = []
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size)
    const res = await selectAll((from, to) => run(chunk, from, to))
    rows.push(...res.rows)
    if (res.error) return { rows, error: res.error }
  }
  return { rows, error: null }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0)

function toHeartbeat(r: Row): HeartbeatView {
  return {
    agent: str(r.agent) ?? "unknown",
    version: str(r.version),
    reported_at: str(r.reported_at) ?? "",
    started_at: str(r.started_at),
    outbox_pending: int(r.outbox_pending),
    outbox_oldest_at: str(r.outbox_oldest_at),
    rejected_count: int(r.rejected_count),
    last_error: str(r.last_error),
    last_error_at: str(r.last_error_at),
    last_sent_at: str(r.last_sent_at),
    clock_skew_s: typeof r.clock_skew_s === "number" ? r.clock_skew_s : null,
    config_ok: r.config_ok !== false,
    detail: sanitizeDetail(r.detail),
  }
}

/** 주기를 재려고 읽는 최근 측정 시각 수. */
const CADENCE_SAMPLES = 30

/**
 * 받은 값의 간격에서 잰 전송 주기(초) — 화면과 감시 배치가 같은 표본 수·같은 식으로 잰다.
 * 읽지 못하거나 표본이 모자라면 null.
 */
export async function observedIntervalFor(client: SupabaseClient, deviceId: string): Promise<number | null> {
  const { data, error } = await client.from("water_quality_readings").select("recorded_at")
    .eq("device_id", deviceId).order("recorded_at", { ascending: false }).limit(CADENCE_SAMPLES)
  if (error) return null
  return observedIntervalS(((data as Row[] | null) ?? []).map((r) => str(r.recorded_at)))
}

interface ReadingStats { count: number; lastAt: string | null; firstAt: string | null; observedS: number | null }

/**
 * 기기별 24시간 수신 건수, 마지막·처음 측정 시각, 받은 값에서 잰 전송 주기.
 * 실패하면(옛 DB 에 device_id 칸 없음 등) 0·null.
 */
async function readingStats(client: SupabaseClient, deviceIds: string[], nowMs: number) {
  const since = new Date(nowMs - 86_400_000).toISOString()
  const out = new Map<string, ReadingStats>()
  // 한꺼번에 수백 건을 쏘지 않게 여덟 대씩 끊는다.
  for (let i = 0; i < deviceIds.length; i += 8) {
    await Promise.all(deviceIds.slice(i, i + 8).map(async (id) => {
      const [cnt, recent, first] = await Promise.all([
        client.from("water_quality_readings").select("id", { count: "exact", head: true })
          .eq("device_id", id).gte("recorded_at", since),
        client.from("water_quality_readings").select("recorded_at")
          .eq("device_id", id).order("recorded_at", { ascending: false }).limit(CADENCE_SAMPLES),
        client.from("water_quality_readings").select("recorded_at")
          .eq("device_id", id).order("recorded_at", { ascending: true }).limit(1).maybeSingle(),
      ])
      const recentAts = recent.error ? [] : ((recent.data as Row[] | null) ?? []).map((r) => str(r.recorded_at))
      out.set(id, {
        count: cnt.error ? 0 : (cnt.count ?? 0),
        lastAt: recentAts[0] ?? null,
        firstAt: first.error ? null : str((first.data as Row | null)?.recorded_at),
        observedS: observedIntervalS(recentAts),
      })
    }))
  }
  return out
}

async function assemble(
  client: SupabaseClient, farmIds: string[], nowMs: number, eventsPerFarm: number,
): Promise<{ farms: FarmIntegration[]; tablesMissing: boolean }> {
  if (farmIds.length === 0) return { farms: [], tablesMissing: false }

  const farmsRes = await selectIn(farmIds, (c, from, to) =>
    client.from("farms").select("id, name", { count: "exact" }).in("id", c).order("id").range(from, to))
  if (farmsRes.error) throw farmsRes.error
  const tanksRes = await selectIn(farmIds, (c, from, to) =>
    client.from("tanks").select("id, name, farm_id", { count: "exact" }).in("farm_id", c).order("id").range(from, to))
  if (tanksRes.error) throw tanksRes.error
  const tankById = new Map(tanksRes.rows.map((t) => [t.id as string, t]))

  const devicesRes = await selectIn([...tankById.keys()], (c, from, to) =>
    client.from("sensor_devices").select(DEVICE_COLS, { count: "exact" }).in("tank_id", c)
      .order("created_at", { ascending: true }).order("id").range(from, to))
  if (devicesRes.error) throw devicesRes.error
  // 묶음을 나눠 읽었으니 만든 순서로 다시 맞춘다.
  devicesRes.rows.sort((a, b) => (str(a.created_at) ?? "").localeCompare(str(b.created_at) ?? ""))
  const deviceIds = devicesRes.rows.map((d) => d.id as string)

  let tablesMissing = false
  const hbRes = await selectIn(deviceIds, (c, from, to) =>
    client.from("integration_heartbeats").select(HEARTBEAT_COLS, { count: "exact" }).in("device_id", c)
      .order("device_id").range(from, to))
  if (hbRes.error) {
    if (!isMissingTable(hbRes.error)) throw hbRes.error
    tablesMissing = true
  }
  const hbByDevice = new Map(hbRes.error ? [] : hbRes.rows.map((h) => [h.device_id as string, toHeartbeat(h)]))

  const stats = await readingStats(client, deviceIds, nowMs)

  const devicesByFarm = new Map<string, DeviceIntegration[]>()
  const nameByDevice = new Map<string, string>()
  for (const d of devicesRes.rows) {
    const id = d.id as string
    const tank = tankById.get(d.tank_id as string)
    if (!tank) continue
    const heartbeat = hbByDevice.get(id) ?? null
    const s = stats.get(id)
    const name = str(d.name) ?? ""
    nameByDevice.set(id, name)
    const list = devicesByFarm.get(tank.farm_id as string) ?? []
    // 전송 주기 — 브리지가 알려 준 값이 먼저, 없으면 받은 값의 간격에서 잰 값.
    // (감시 배치도 같은 함수를 쓴다 — effectiveInterval.)
    const { interval_s: intervalS, interval_source: intervalSource } =
      effectiveInterval(reportedIntervalS(heartbeat), s?.observedS)
    // 상태는 **측정값이 도착한 시각**(sensor_devices.last_seen_at — /api/sensors/data 만 쓴다)으로만 정한다.
    // 하트비트는 연동기가 살아 있는지만 말해 준다(bridge_alive) — 살아 있는데 값이 없으면 no_data 경고.
    const state = deviceState(nowMs, { active: d.active as boolean | null, last_seen_at: str(d.last_seen_at) }, intervalS)
    const alive = bridgeAlive(nowMs, heartbeat)
    // 처음 값이 온 때부터만 기대 건수를 센다. 값이 한 번도 없으면 만든 때부터.
    const firstAt = Date.parse(s?.firstAt ?? str(d.created_at) ?? "")
    list.push({
      device_id: id,
      device_name: name,
      tank_id: d.tank_id as string,
      tank_name: str(tank.name),
      state,
      last_seen_at: str(d.last_seen_at),
      last_reading_at: s?.lastAt ?? null,
      readings_24h: s?.count ?? 0,
      expected_24h: expected24h(intervalS, { nowMs, firstAtMs: Number.isFinite(firstAt) ? firstAt : null }),
      interval_s: intervalS,
      interval_source: intervalSource,
      bridge_alive: alive,
      heartbeat,
      warnings: deviceWarnings(heartbeat, { state, bridge_alive: alive }),
    })
    devicesByFarm.set(tank.farm_id as string, list)
  }

  const eventsByFarm = new Map<string, IntegrationEventRow[]>()
  if (!tablesMissing) {
    for (const farmId of farmIds) {
      const { data, error } = await client.from("integration_events").select(EVENT_COLS)
        .eq("farm_id", farmId).order("created_at", { ascending: false }).limit(eventsPerFarm)
      if (error) {
        if (!isMissingTable(error)) throw error
        tablesMissing = true
        break
      }
      eventsByFarm.set(farmId, ((data as Row[] | null) ?? []).map((e) => ({
        kind: e.kind as IntegrationEventKind,
        device_id: str(e.device_id),
        device_name: e.device_id ? nameByDevice.get(e.device_id as string) ?? null : null,
        detail: str(e.detail),
        created_at: str(e.created_at) ?? "",
      })))
    }
  }

  const generatedAt = new Date(nowMs).toISOString()
  const nameByFarm = new Map(farmsRes.rows.map((f) => [f.id as string, str(f.name)]))
  const farms = farmIds.map((farmId): FarmIntegration => {
    const devices = devicesByFarm.get(farmId) ?? []
    return {
      farm_id: farmId,
      farm_name: nameByFarm.get(farmId) ?? null,
      generated_at: generatedAt,
      summary: summarize(devices),
      devices,
      events: eventsByFarm.get(farmId) ?? [],
      tablesMissing,
    }
  })
  return { farms, tablesMissing }
}

/**
 * 농장 하나의 연동 상태(설계 4.3). 호출자가 이 농장을 볼 수 있는지는 **부르기 전에** 확인한다.
 * 하트비트·사건 표가 없어도 기기 상태는 돌려준다(heartbeat: null, events: [], tablesMissing: true).
 */
export async function loadFarmIntegration(
  client: SupabaseClient, farmId: string, nowMs: number,
): Promise<FarmIntegration> {
  const { farms } = await assemble(client, [farmId], nowMs, 20)
  return farms[0]
}

export interface AllIntegration {
  generated_at: string
  tablesMissing: boolean
  /** 브리지(하트비트를 보낸 기기)가 붙은 농장만. 농장 이름순. */
  farms: FarmIntegration[]
}

/** 운영자 화면 — 브리지가 붙은 모든 농장의 연동 상태. service-role 클라이언트로 부른다. */
export async function loadAllIntegration(adminClient: SupabaseClient, nowMs: number): Promise<AllIntegration> {
  const generated_at = new Date(nowMs).toISOString()
  const { rows: hb, error } = await selectAll((from, to) =>
    adminClient.from("integration_heartbeats").select("device_id", { count: "exact" }).order("device_id").range(from, to))
  if (error) {
    if (isMissingTable(error)) return { generated_at, tablesMissing: true, farms: [] }
    throw error
  }
  const deviceIds = hb.map((h) => h.device_id as string)
  const devs = await selectIn(deviceIds, (c, from, to) =>
    adminClient.from("sensor_devices").select("id, tank_id", { count: "exact" }).in("id", c).order("id").range(from, to))
  if (devs.error) throw devs.error
  const tankIds = [...new Set(devs.rows.map((d) => d.tank_id as string))]
  const tanks = await selectIn(tankIds, (c, from, to) =>
    adminClient.from("tanks").select("id, farm_id", { count: "exact" }).in("id", c).order("id").range(from, to))
  if (tanks.error) throw tanks.error
  const farmIds = [...new Set(tanks.rows.map((t) => t.farm_id as string))]

  const { farms, tablesMissing } = await assemble(adminClient, farmIds, nowMs, 10)
  farms.sort((a, b) => (a.farm_name ?? "").localeCompare(b.farm_name ?? "", "ko"))
  return { generated_at, tablesMissing, farms }
}

/** 기기가 속한 농장. 못 찾으면 null. */
export async function farmIdOfDevice(adminClient: SupabaseClient, deviceId: string): Promise<string | null> {
  const { data: device } = await adminClient.from("sensor_devices").select("tank_id").eq("id", deviceId).maybeSingle()
  if (!device?.tank_id) return null
  const { data: tank } = await adminClient.from("tanks").select("farm_id").eq("id", device.tank_id).maybeSingle()
  return (tank?.farm_id as string | undefined) ?? null
}

function isMissingColumn(error: DbError | null | undefined): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204")
}

/**
 * 연동 사건을 남긴다(A/S 이력). 절대 throw 하지 않는다 — 사건 기록 때문에 수신이 깨지면 안 된다.
 *
 * `dedupe_key` 를 주면 같은 기기·같은 키의 사건은 **한 번만** 남는다(uq_integration_events_dedupe).
 * 읽고-나서-쓰기로는 겹쳐 도는 두 실행이 둘 다 "아직 없다"고 보고 둘 다 남긴다. 유일 인덱스에 맡기면
 * 한쪽만 이기고, 진 쪽은 false 를 받아 알림도 보내지 않는다. 같은 키로 횟수 제한(시간 칸)도 건다.
 * 그 칸이 아직 없는 DB(araon_service.sql 재실행 전)에서는 키 없이 남긴다 — 예전 동작 그대로.
 *
 * @returns **이번에 새로** 남겼으면 true. 이미 있거나(중복) 표가 없거나 실패하면 false.
 */
export async function recordEvent(
  adminClient: SupabaseClient,
  event: {
    device_id: string; farm_id?: string | null; kind: IntegrationEventKind
    detail?: string | null; dedupe_key?: string | null
  },
): Promise<boolean> {
  try {
    const farmId = event.farm_id ?? await farmIdOfDevice(adminClient, event.device_id)
    if (!farmId) return false
    const row: Record<string, unknown> = {
      device_id: event.device_id,
      farm_id: farmId,
      kind: event.kind,
      detail: event.detail ? truncateText(event.detail, 300) || null : null,
    }
    const key = event.dedupe_key ? `${event.kind}:${event.dedupe_key}`.slice(0, 120) : null
    let { error } = await adminClient.from("integration_events").insert(key ? { ...row, dedupe_key: key } : row)
    if (key && isMissingColumn(error)) ({ error } = await adminClient.from("integration_events").insert(row))
    // 같은 사건이 이미 있다 — 겹친 실행이 먼저 남겼거나 횟수 제한에 걸렸다. 오류가 아니다.
    if (error?.code === "23505") return false
    if (error && !isMissingTable(error)) console.warn("[integration] 사건 기록 실패:", error.message)
    return !error
  } catch (e) {
    console.warn("[integration] 사건 기록 실패:", e instanceof Error ? e.message : e)
    return false
  }
}
