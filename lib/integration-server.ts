// 연동 상태 — 서버 쪽 자료 읽기·사건 기록. **서버 전용.**
//
// 넘겨받는 Supabase 클라이언트가 볼 수 있는 범위를 정한다(세션이면 RLS, service-role 이면 전부).
// 어느 쪽이든 칸을 명시해 읽는다 — sensor_devices.api_key·last_payload 는 절대 읽지 않는다.
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingTable } from "@/lib/agri-forecast-server"
import {
  deviceState, deviceWarnings, expected24h, sanitizeDetail, summarize,
  type DeviceIntegration, type FarmIntegration, type HeartbeatView,
  type IntegrationEventKind, type IntegrationEventRow,
} from "@/lib/integration-status"

const DEVICE_COLS = "id, name, tank_id, active, last_seen_at"
const HEARTBEAT_COLS =
  "device_id, agent, version, reported_at, started_at, outbox_pending, outbox_oldest_at, rejected_count, last_error, last_error_at, last_sent_at, clock_skew_s, config_ok, detail"
const EVENT_COLS = "kind, device_id, farm_id, detail, created_at"

type Row = Record<string, unknown>
type DbError = { code?: string; message?: string }

/** `.in()` 목록이 길면 주소가 넘친다 — 나눠서 읽고 합친다. */
async function selectIn(
  ids: string[],
  run: (chunk: string[]) => PromiseLike<{ data: unknown; error: DbError | null }>,
  size = 100,
): Promise<{ rows: Row[]; error: DbError | null }> {
  const rows: Row[] = []
  for (let i = 0; i < ids.length; i += size) {
    const { data, error } = await run(ids.slice(i, i + size))
    if (error) return { rows, error }
    rows.push(...((data as Row[] | null) ?? []))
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

/** 기기별 24시간 수신 건수와 마지막 측정 시각. 실패하면(옛 DB 에 device_id 칸 없음 등) 0·null. */
async function readingStats(client: SupabaseClient, deviceIds: string[], nowMs: number) {
  const since = new Date(nowMs - 86_400_000).toISOString()
  const out = new Map<string, { count: number; lastAt: string | null }>()
  // 한꺼번에 수백 건을 쏘지 않게 여덟 대씩 끊는다.
  for (let i = 0; i < deviceIds.length; i += 8) {
    await Promise.all(deviceIds.slice(i, i + 8).map(async (id) => {
      const [cnt, last] = await Promise.all([
        client.from("water_quality_readings").select("id", { count: "exact", head: true })
          .eq("device_id", id).gte("recorded_at", since),
        client.from("water_quality_readings").select("recorded_at")
          .eq("device_id", id).order("recorded_at", { ascending: false }).limit(1).maybeSingle(),
      ])
      out.set(id, {
        count: cnt.error ? 0 : (cnt.count ?? 0),
        lastAt: last.error ? null : str((last.data as Row | null)?.recorded_at),
      })
    }))
  }
  return out
}

async function assemble(
  client: SupabaseClient, farmIds: string[], nowMs: number, eventsPerFarm: number,
): Promise<{ farms: FarmIntegration[]; tablesMissing: boolean }> {
  if (farmIds.length === 0) return { farms: [], tablesMissing: false }

  const farmsRes = await selectIn(farmIds, (c) => client.from("farms").select("id, name").in("id", c))
  if (farmsRes.error) throw farmsRes.error
  const tanksRes = await selectIn(farmIds, (c) => client.from("tanks").select("id, name, farm_id").in("farm_id", c))
  if (tanksRes.error) throw tanksRes.error
  const tankById = new Map(tanksRes.rows.map((t) => [t.id as string, t]))

  const devicesRes = await selectIn([...tankById.keys()], (c) =>
    client.from("sensor_devices").select(DEVICE_COLS).in("tank_id", c).order("created_at", { ascending: true }))
  if (devicesRes.error) throw devicesRes.error
  const deviceIds = devicesRes.rows.map((d) => d.id as string)

  let tablesMissing = false
  const hbRes = await selectIn(deviceIds, (c) =>
    client.from("integration_heartbeats").select(HEARTBEAT_COLS).in("device_id", c))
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
    list.push({
      device_id: id,
      device_name: name,
      tank_id: d.tank_id as string,
      tank_name: str(tank.name),
      state: deviceState(nowMs, { active: d.active as boolean | null, last_seen_at: str(d.last_seen_at) }),
      last_seen_at: str(d.last_seen_at),
      last_reading_at: s?.lastAt ?? null,
      readings_24h: s?.count ?? 0,
      expected_24h: expected24h(),
      heartbeat,
      warnings: deviceWarnings(heartbeat),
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
  const { data: hb, error } = await adminClient.from("integration_heartbeats").select("device_id").limit(5000)
  if (error) {
    if (isMissingTable(error)) return { generated_at, tablesMissing: true, farms: [] }
    throw error
  }
  const deviceIds = ((hb as Row[] | null) ?? []).map((h) => h.device_id as string)
  const devs = await selectIn(deviceIds, (c) => adminClient.from("sensor_devices").select("id, tank_id").in("id", c))
  if (devs.error) throw devs.error
  const tankIds = [...new Set(devs.rows.map((d) => d.tank_id as string))]
  const tanks = await selectIn(tankIds, (c) => adminClient.from("tanks").select("id, farm_id").in("id", c))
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

/**
 * 연동 사건을 남긴다(A/S 이력). 절대 throw 하지 않는다 — 사건 기록 때문에 수신이 깨지면 안 된다.
 * @returns 남겼으면 true. 표가 없거나 실패하면 false.
 */
export async function recordEvent(
  adminClient: SupabaseClient,
  event: { device_id: string; farm_id?: string | null; kind: IntegrationEventKind; detail?: string | null },
): Promise<boolean> {
  try {
    const farmId = event.farm_id ?? await farmIdOfDevice(adminClient, event.device_id)
    if (!farmId) return false
    const { error } = await adminClient.from("integration_events").insert({
      device_id: event.device_id,
      farm_id: farmId,
      kind: event.kind,
      detail: event.detail ? event.detail.slice(0, 300) : null,
    })
    if (error && !isMissingTable(error)) console.warn("[integration] 사건 기록 실패:", error.message)
    return !error
  } catch (e) {
    console.warn("[integration] 사건 기록 실패:", e instanceof Error ? e.message : e)
    return false
  }
}
