/**
 * 센서 수신 끊김 점검 — 스케줄러가 10분마다 때려 주는 창구.
 *
 * 센서 수집 라우트(app/api/sensors/data)는 **값이 올 때만** 돈다. 장비가 꺼지거나 인터넷이
 * 끊기면 아무도 그 라우트를 부르지 않으므로, "안 온다"는 사실은 밖에서 시계를 보고 알아내야
 * 한다. 이 라우트가 그 시계다.
 *
 *  1. 끊김 — 활성 기기가 OFFLINE_AFTER_MIN(30분) 넘게 조용하면 그 수조에 "수신 끊김" 알림을
 *     하나 만들고 푸시를 보낸다. 만들지 않는 경우(lib/device-offline.ts offlineAlertDecision):
 *       · **끊김 1회당 1건** — 그 수조에 기기의 마지막 수신 뒤에 만든 끊김 알림이 (해결 여부와
 *         상관없이) 이미 있다. 사람이 "처리"를 눌러 닫아도 같은 끊김으로 다시 울리지 않는다.
 *       · **재알림 간격** — 그 수조의 마지막 끊김 알림을 만든 지 OFFLINE_REALERT_HOURS(6시간)가
 *         안 됐다. 30분 넘는 간격으로 올리는 간헐 수신 장비가 주기마다 울리지 않게 한다.
 *       · 비워 둔 수조(inactive), 7일 넘게 죽은 방치 기기.
 *     한 번에 **새로 만드는** 알림은 MAX_NEW_ALERTS 건까지다. 이미 알린 수조는 이 상한을 쓰지
 *     않으므로, 넘친 몫은 다음 실행이 이어서 만든다(오래 기다린 수조부터).
 *  2. 복구 — 미해결 끊김 알림이 있는 수조에 알림이 다루는 끊김(7일 안)이 하나도 없으면 닫는다.
 *     수집 라우트는 이 알림을 닫지 않는다(그쪽은 자기가 판정한 항목만 닫는다) — 닫는 곳은 여기뿐이다.
 *
 * ★ 연동기(아라온실 브리지)로 붙은 기기는 **여기서 다루지 않는다** — integration_heartbeats 에 줄이
 *   있는 기기의 끊김은 연동 감시 배치(app/api/agri/jobs/integration-watch)가 전송 주기에 맞춘 기준으로
 *   알린다. 둘이 같은 기기를 보면 끊김 한 번에 푸시가 두 번 나가고, 10분 주기 장비가 30분에 잘못 울린다
 *   (lib/device-offline.ts withoutBridgeDevices).
 *
 * ★ 인증은 세션이 아니라 CRON_SECRET 이다(app/api/mrv/jobs/evaluate-alerts 와 같은 방식).
 *   모든 계정의 기기를 도는 창구라 어떤 사용자 세션으로도 열어서는 안 된다. 비밀값이
 *   설정돼 있지 않으면 열어 두지 않고 503 으로 닫는다.
 *
 * 스케줄은 vercel.json 이 아니라 Supabase pg_cron 이다(supabase/migrations/device_offline_cron.sql).
 * Vercel Hobby 요금제는 하루 1회를 넘는 cron 이 있으면 배포가 실패한다.
 *
 * 판정은 lib/device-offline.ts 의 순수 함수가 한다(scripts/check-freshness.mjs 로 검사).
 */

import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { createAdminClient } from "@/lib/supabase-server"
import { sendAlertPush } from "@/lib/push-server"
import {
  OFFLINE_AFTER_MIN, OFFLINE_MAX_AGE_DAYS, OFFLINE_PARAMETER,
  offlineAlertDecision, offlineAlertMessage, offlineCandidatesByTank, recoveredTanks, withoutBridgeDevices,
  type OfflineCandidate, type OfflineDevice,
} from "@/lib/device-offline"

/** 푸시 서비스가 느리면 건당 5초까지 기다린다(lib/push-server.ts). 아래 상한과 함께 본다. */
export const maxDuration = 60
export const dynamic = "force-dynamic"

/** 한 번에 읽는 끊긴 기기 수. 넘치는 몫은 다음 실행(10분 뒤)이 가져간다. */
const MAX_CANDIDATE_DEVICES = 5000
/** 한 번에 **새로 만드는** 알림 수 — 통신사 장애로 수백 대가 함께 끊겨도 실행 시간을 넘기지
 *  않게. 이미 알린 수조·재알림 간격 안의 수조는 세지 않는다(세면 뒤쪽 수조가 영영 밀린다). */
const MAX_NEW_ALERTS = 50
/** 새 알림 만들기를 멈추는 시각(ms) — maxDuration 안에 복구 단계까지 끝내려고 남겨 둔다. */
const CREATE_DEADLINE_MS = 40_000
/** 한 번에 살피는 미해결 끊김 알림 수. */
const MAX_OPEN_ALERTS = 5000
/** 수조 묶음 하나에서 읽는 끊김 알림 이력 수(7일 창). 재알림 간격이 있어 수조당 하루 4건이 한계다. */
const MAX_ALERT_HISTORY = 5000
/** 복구 판정용으로 수조 묶음 하나에서 읽는 기기 수. */
const MAX_TANK_DEVICES = 5000
/** 푸시·삽입을 함께 돌리는 묶음 크기. */
const BATCH = 10
/** `.in()` 한 번에 넣는 id 수(URL 길이). */
const IN_CHUNK = 100
/** 한 번의 조회로 받는 줄 수. PostgREST 가 응답을 이보다 적게 자르더라도(max-rows) 아래
 *  readAll 은 "빈 쪽이 올 때까지" 읽으므로 빠지는 줄이 없다. */
const PAGE = 1000
/** 응답에 싣는 오류 줄 수. */
const MAX_ERRORS = 5

const DEVICE_COLS = "id, tank_id, name, active, last_seen_at"

function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  // 길이가 다르면 timingSafeEqual 이 던지므로 먼저 거른다(길이 노출은 감수한다).
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

/** 통과하면 null, 아니면 닫는 응답. */
function authorizeCron(req: NextRequest): NextResponse | null {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured; device-offline endpoint is disabled" },
      { status: 503 },
    )
  }
  const header = req.headers.get("authorization") ?? ""
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : ""
  if (!constantTimeEquals(bearer, secret)) {
    return NextResponse.json({ error: "invalid or missing cron credentials" }, { status: 401 })
  }
  return null
}

function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

type PageResult<T> = { data: T[] | null; error: { message: string } | null }

/**
 * 조회 결과를 끝까지 읽는다(`cap` 줄까지).
 *
 * PostgREST 는 한 번에 돌려주는 줄 수를 자른다(Supabase 기본 1000). 잘린 줄을 "없다"로 읽으면
 * 여기서는 곧 사고다 — 알림 이력이 잘리면 같은 끊김으로 또 울리고, 기기 목록이 잘리면 끊긴
 * 기기를 못 보고 알림을 닫는다. 받은 줄 수만큼 자리를 옮겨 **빈 쪽이 올 때까지** 읽는다.
 * 쪽을 넘기려면 순서가 고정돼야 하므로 부르는 쪽이 id 까지 정렬을 건다.
 */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<PageResult<T>>, cap: number): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = []
  while (rows.length < cap) {
    const { data, error } = await page(rows.length, Math.min(rows.length + PAGE, cap) - 1)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) return { rows, truncated: false }
    rows.push(...data)
  }
  return { rows, truncated: true }
}

/** 연동기 하트비트 표가 아직 없는 DB(araon_service.sql 미실행) — 연동 기기가 없는 것으로 본다. */
function isMissingHeartbeatTable(err: { code?: string; message?: string }): boolean {
  return err.code === "42P01" || err.code === "PGRST205"
    || (/integration_heartbeats/.test(err.message ?? "") && /(does not exist|not find|schema cache)/i.test(err.message ?? ""))
}

/**
 * 주어진 기기 중 연동기(브리지)로 붙은 것의 id — integration_heartbeats 에 줄이 있는 기기.
 * 읽지 못하면 던진다. 부르는 쪽은 그때 거르지 않고 진행한다(알림을 빠뜨리는 것보다 겹치는 편이 낫다).
 */
async function bridgeDeviceIds(admin: ReturnType<typeof createAdminClient>, deviceIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const ids of chunk(deviceIds, IN_CHUNK)) {
    const { data, error } = await admin.from("integration_heartbeats").select("device_id").in("device_id", ids)
    if (error) {
      if (isMissingHeartbeatTable(error)) return new Set()
      throw new Error(error.message)
    }
    for (const row of data ?? []) out.add(row.device_id as string)
  }
  return out
}

async function run(req: NextRequest): Promise<NextResponse> {
  const denied = authorizeCron(req)
  if (denied) return denied

  const startedAt = Date.now()
  const now = startedAt
  const errors: string[] = []
  const note = (where: string, e: unknown) => {
    const line = `${where}: ${errText(e)}`
    console.error("[device-offline]", line)
    if (errors.length < MAX_ERRORS) errors.push(line)
  }
  // offline_devices 만 기기 수, 나머지는 **수조** 수다(알림은 수조에 붙는다).
  const counts = {
    offline_devices: 0, offline_tanks: 0, skipped_bridge_devices: 0, created: 0,
    skipped_existing: 0, skipped_cooldown: 0, skipped_inactive_tank: 0, deferred: 0,
    resolved: 0,
  }
  const done = () => NextResponse.json({
    ok: errors.length === 0,
    ...counts,
    errors,
    duration_ms: Date.now() - startedAt,
  })

  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch (e) {
    note("admin client", e)
    return done()
  }

  // ── 1. 끊김 ────────────────────────────────────────────────────────────────
  try {
    const offlineBefore = new Date(now - OFFLINE_AFTER_MIN * 60_000).toISOString()
    const notOlderThan = new Date(now - OFFLINE_MAX_AGE_DAYS * 86_400_000).toISOString()
    const { rows: scanned, truncated } = await readAll<OfflineDevice>((from, to) => admin
      .from("sensor_devices")
      .select(DEVICE_COLS)
      .eq("active", true)
      .not("tank_id", "is", null)
      .lt("last_seen_at", offlineBefore)   // null(한 번도 수신 없음)은 이 비교에서 빠진다
      .gte("last_seen_at", notOlderThan)
      .order("last_seen_at", { ascending: true })   // 오래 끊긴 기기부터 — 상한에 걸려도 밀려나지 않게
      .order("id", { ascending: true })
      .range(from, to), MAX_CANDIDATE_DEVICES)
    if (truncated) note("offline scan", `끊긴 기기가 ${MAX_CANDIDATE_DEVICES}대를 넘어 일부만 읽었습니다`)

    // 연동기로 붙은 기기는 연동 감시 배치의 몫이다(머리말 ★). 목록을 읽지 못하면 거르지 않는다.
    let offlineDevices = scanned
    try {
      offlineDevices = withoutBridgeDevices(scanned, await bridgeDeviceIds(admin, scanned.map(d => d.id)))
      counts.skipped_bridge_devices = scanned.length - offlineDevices.length
    } catch (e) {
      note("bridge lookup", e)
    }

    // DB 가 이미 걸렀지만 같은 규칙을 한 번 더 태운다 — 판정의 기준은 순수 함수 쪽이다.
    const byTank = offlineCandidatesByTank(offlineDevices, now)
    counts.offline_devices = Array.from(byTank.values()).reduce((n, l) => n + l.length, 0)
    counts.offline_tanks = byTank.size

    // 만들 것부터 **먼저 다 가린다** — 상한(MAX_NEW_ALERTS)은 그 뒤에, 새로 만드는 건수에만 건다.
    // 가리기 전에 상한을 깎으면 이미 알린 수조가 매번 자리를 차지해 뒤쪽 수조는 영영 알림이 없다.
    const toCreate: OfflineCandidate[] = []
    for (const ids of chunk(Array.from(byTank.keys()), IN_CHUNK)) {
      // 비워 둔 수조(inactive)는 알리지 않는다 — 출하 뒤 장비를 꺼 둔 것이 정상이다
      // (입력 누락 점검 checkMissingInput 과 같은 규칙). 수집 라우트가 값이 오면 상태를
      // 되살리므로, inactive 인 채로 살아 있는 기기를 놓칠 일은 없다.
      const { data: tanks, error: tankError } = await admin.from("tanks").select("id, status").in("id", ids)
      if (tankError) throw new Error(tankError.message)
      const inactive = new Set((tanks ?? []).filter(t => t.status === "inactive").map(t => t.id as string))

      // 수조별 **가장 최근** 끊김 알림(해결 여부 무관). 최신순으로 읽으므로 수조마다 처음 나온
      // 줄이 그것이다. 7일보다 오래된 알림은 판정에 쓰이지 않는다(후보 기기의 마지막 수신이
      // 모두 7일 안이고, 재알림 간격은 6시간이다).
      const latestAlertAt = new Map<string, string>()
      const history = await readAll<{ tank_id: string; created_at: string }>((from, to) => admin
        .from("alerts")
        .select("tank_id, created_at")
        .eq("parameter", OFFLINE_PARAMETER)
        .in("tank_id", ids)
        .gte("created_at", notOlderThan)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to), MAX_ALERT_HISTORY)
      for (const a of history.rows) if (!latestAlertAt.has(a.tank_id)) latestAlertAt.set(a.tank_id, a.created_at)
      if (history.truncated) note("alert history", `끊김 알림 이력이 ${MAX_ALERT_HISTORY}건을 넘어 일부만 읽었습니다`)

      for (const tankId of ids) {
        // 수조마다 가장 최근에 끊긴 기기 하나만 보면 된다(offlineCandidatesByTank 설명 참고).
        const c = (byTank.get(tankId) as OfflineCandidate[])[0]
        if (inactive.has(tankId)) { counts.skipped_inactive_tank++; continue }
        // 이력을 다 못 읽었는데 이 수조의 알림이 안 보이면 "없다"고 단정하지 않는다 —
        // 잘린 뒤쪽에 있을 수 있다. 이번에는 미루고 다음 실행에 맡긴다(중복 푸시보다 낫다).
        if (history.truncated && !latestAlertAt.has(tankId)) { counts.deferred++; continue }
        const decision = offlineAlertDecision(c.device.last_seen_at, latestAlertAt.get(tankId) ?? null, now)
        if (decision === "existing") counts.skipped_existing++
        else if (decision === "cooldown") counts.skipped_cooldown++
        else toCreate.push(c)
      }
    }

    // 오래 기다린 수조부터 만든다 — 새로 끊기는 수조가 계속 생겨도 먼저 끊긴 쪽이 밀리지 않는다.
    toCreate.sort((a, b) => b.minutes - a.minutes)
    const work = toCreate.slice(0, MAX_NEW_ALERTS)
    counts.deferred += toCreate.length - work.length

    for (const group of chunk(work, BATCH)) {
      if (Date.now() - startedAt > CREATE_DEADLINE_MS) { counts.deferred += group.length; continue }
      await Promise.all(group.map(async c => {
        try {
          const message = offlineAlertMessage(c.device.name, c.minutes)
          const { error: insertError } = await admin.from("alerts").insert({
            tank_id: c.tankId,
            type: "warning",
            parameter: OFFLINE_PARAMETER,
            value: c.minutes,
            threshold: OFFLINE_AFTER_MIN,
            message,
            resolved: false,
          })
          // 저장하지 못한 알림으로 휴대폰을 울리면 눌러도 없는 알림이다 — 다음 실행이 다시 시도한다.
          if (insertError) throw new Error(insertError.message)
          counts.created++
          // sendAlertPush 는 절대 throw 하지 않는다(설정이 없으면 조용히 건너뛴다).
          await sendAlertPush(c.tankId, { type: "warning", message, parameter: OFFLINE_PARAMETER })
        } catch (e) {
          note(`tank ${c.tankId}`, e)
        }
      }))
    }
  } catch (e) {
    note("offline scan", e)
  }

  // ── 2. 복구 ────────────────────────────────────────────────────────────────
  try {
    const open = await readAll<{ tank_id: string | null }>((from, to) => admin
      .from("alerts")
      .select("tank_id")
      .eq("parameter", OFFLINE_PARAMETER)
      .eq("resolved", false)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to), MAX_OPEN_ALERTS)
    if (open.truncated) note("recovery", `미해결 끊김 알림이 ${MAX_OPEN_ALERTS}건을 넘어 오래된 것부터 일부만 살폈습니다`)

    const openTanks = Array.from(new Set(open.rows.map(a => a.tank_id).filter((id): id is string => !!id)))
    for (const ids of chunk(openTanks, IN_CHUNK)) {
      // 그 수조의 기기를 **전부** 읽는다 — 일부만 보면 끊긴 기기를 못 보고 잘못 닫는다.
      const devices = await readAll<OfflineDevice>((from, to) => admin
        .from("sensor_devices")
        .select(DEVICE_COLS)
        .in("tank_id", ids)
        .order("id", { ascending: true })
        .range(from, to), MAX_TANK_DEVICES)
      // 다 못 읽었으면 이 묶음은 닫지 않는다 — 못 본 기기가 끊겨 있을 수 있다.
      if (devices.truncated) { note("recovery", `수조 묶음의 기기가 ${MAX_TANK_DEVICES}대를 넘어 닫기를 건너뜁니다`); continue }

      // 만들 때와 같은 목록으로 거른다 — 연동 기기의 끊김이 이쪽 알림을 붙잡아 두지 않게.
      let own = devices.rows
      try {
        own = withoutBridgeDevices(devices.rows, await bridgeDeviceIds(admin, devices.rows.map(d => d.id)))
      } catch (e) {
        note("bridge lookup", e)
      }
      const recovered = recoveredTanks(ids, own, now)
      if (recovered.length === 0) continue
      const { data: closed, error: closeError } = await admin
        .from("alerts")
        .update({ resolved: true })
        .eq("parameter", OFFLINE_PARAMETER)
        .eq("resolved", false)
        .in("tank_id", recovered)
        .select("id")
      if (closeError) throw new Error(closeError.message)
      counts.resolved += closed?.length ?? 0
    }
  } catch (e) {
    note("recovery", e)
  }

  // 실패해도 500 을 내지 않는다 — 스케줄러(pg_net)는 응답 코드를 보고 다시 부르지 않고,
  // 한쪽(끊김/복구)이 실패해도 다른 쪽 결과는 유효하다. 무엇이 됐고 안 됐는지를 건수로 돌려준다.
  return done()
}

export async function GET(req: NextRequest) {
  return run(req)
}

export async function POST(req: NextRequest) {
  return run(req)
}
