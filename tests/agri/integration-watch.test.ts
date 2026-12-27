// 연동 끊김 감시 배치(GET /api/agri/jobs/integration-watch) — 가짜 DB 로 라우트를 통째로 돌린다.
// 알림(웹푸시)은 보내지 않고 불린 것만 센다.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const pushes: string[] = []

/** PostgREST 질의 흉내 — 이 라우트가 쓰는 것만(select·eq·in·order·range·limit·maybeSingle·insert). */
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let sort: { col: string; asc: boolean } | null = null
  let take: number | null = null
  let single = false
  let inserted: Row | null = null
  const run = () => {
    if (inserted) {
      const key = inserted.dedupe_key
      if (table === "integration_events" && key
        && tables[table].some(r => r.device_id === inserted!.device_id && r.dedupe_key === key)) {
        return { data: null, error: { code: "23505", message: "duplicate" } }
      }
      tables[table].push({ created_at: new Date(Date.now()).toISOString(), ...inserted })
      return { data: null, error: null }
    }
    let rows = (tables[table] ?? []).filter(r => filters.every(f => f(r)))
    if (sort) {
      const { col, asc } = sort
      rows = [...rows].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (asc ? 1 : -1))
    }
    if (take != null) rows = rows.slice(0, take)
    return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null, count: rows.length }
  }
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => { filters.push(r => r[col] === v); return q },
    gte: (col: string, v: unknown) => { filters.push(r => r[col] != null && String(r[col]) >= String(v)); return q },
    in: (col: string, vs: unknown[]) => { filters.push(r => vs.includes(r[col])); return q },
    order: (col: string, o?: { ascending?: boolean }) => { sort ??= { col, asc: o?.ascending !== false }; return q },
    range: () => q,
    limit: (n: number) => { take = n; return q },
    maybeSingle: () => { single = true; return q },
    insert: (row: Row) => { inserted = row; return q },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  }
  return q
}

vi.mock("@/lib/supabase-server", () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }))
vi.mock("@/lib/push-server", () => ({
  sendAlertPush: async (_tank: string, alert: { message: string }) => { pushes.push(alert.message) },
  pushToUsers: async () => {},
  operatorUserIds: async () => [],
}))

const NOW = Date.parse("2026-12-25T03:00:00.000Z")
const MIN = 60_000
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const DEVICE = "d1"

async function runWatch(): Promise<{ checked: number; offline: number; recovered: number }> {
  const { GET } = await import("@/app/api/agri/jobs/integration-watch/route")
  const req = { headers: new Headers({ authorization: "Bearer test-secret" }) } as unknown as NextRequest
  const res = await GET(req)
  expect(res.status).toBe(200)
  return res.json()
}

const events = (kind: string) => tables.integration_events.filter(e => e.kind === kind)

beforeEach(() => {
  process.env.CRON_SECRET = "test-secret"
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  pushes.length = 0
  tables.integration_heartbeats = []
  tables.integration_events = []
  tables.water_quality_readings = []
  tables.tanks = [{ id: "t1", farm_id: "f1" }]
  // 기기는 두 달 전에 미리 등록해 두었다.
  tables.sensor_devices = [{ id: DEVICE, name: "1번 베드", tank_id: "t1", active: true, last_seen_at: null, created_at: ago(60 * 24 * 60 * MIN) }]
})

describe("값이 한 번도 안 온 연동기", () => {
  it("연동기를 방금 켰으면(첫 하트비트 직후) 알리지 않는다 — 기기를 오래전에 등록했어도", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(0), started_at: ago(10_000), first_reported_at: ago(0), detail: { interval_s: 60 } }]
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 0 })
    expect(events("offline")).toHaveLength(0)
    expect(pushes).toHaveLength(0)
  })

  it("연동기가 켜진 지 30분이 넘도록 값이 없으면 한 번 알린다", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(MIN), started_at: ago(45 * MIN), first_reported_at: ago(45 * MIN), detail: { interval_s: 60 } }]
    expect(await runWatch()).toMatchObject({ offline: 1 })
    expect(pushes[0]).toContain("한 번도 오지 않았습니다")
    // 겹쳐 돌아도 한 번뿐
    expect(await runWatch()).toMatchObject({ offline: 0 })
    expect(events("offline")).toHaveLength(1)
  })

  it("처음 신호 시각 칸이 없는 DB 에서는 연동기가 말한 시작 시각으로 센다", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(0), started_at: ago(5 * MIN), detail: {} }]
    expect(await runWatch()).toMatchObject({ offline: 0 })
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(0), started_at: ago(50 * MIN), detail: {} }]
    expect(await runWatch()).toMatchObject({ offline: 1 })
  })
})

describe("복귀", () => {
  beforeEach(() => {
    // 마지막 값은 100분 전, 끊김 사건은 70분 전에 남았다.
    tables.sensor_devices[0].last_seen_at = ago(100 * MIN)
    tables.integration_events = [{ device_id: DEVICE, farm_id: "f1", kind: "offline", created_at: ago(70 * MIN), dedupe_key: `offline:${ago(100 * MIN)}` }]
  })

  it("연동기가 주기를 길게(1시간) 보고한 것만으로는 복귀가 아니다 — 값이 하나도 안 왔다", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(MIN), started_at: ago(600 * MIN), first_reported_at: ago(600 * MIN), detail: { interval_s: 3600 } }]
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 0 })
    expect(events("recovered")).toHaveLength(0)
    // 주기 보고가 되돌아와도 같은 끊김이 이어진다 — 새 사건도, 놓친 알림도 없다.
    tables.integration_heartbeats[0].detail = { interval_s: 60 }
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 0 })
    expect(events("offline")).toHaveLength(1)
  })

  it("끊김 사건 뒤에 값이 도착하면 복귀를 남긴다", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(MIN), started_at: ago(600 * MIN), first_reported_at: ago(600 * MIN), detail: { interval_s: 60 } }]
    tables.sensor_devices[0].last_seen_at = ago(MIN)
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 1 })
    expect(events("recovered")).toHaveLength(1)
  })
})

describe("배치가 못 본 사이에 복귀했다가 다시 끊긴 기기", () => {
  beforeEach(() => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(MIN), started_at: ago(6000 * MIN), first_reported_at: ago(6000 * MIN), detail: { interval_s: 60 } }]
    // 어제 끊김을 알렸다(그때 마지막 값은 26시간 전). 그 뒤 값이 다시 오다가 45분 전에 또 멈췄다 — 그 사이 배치는 돌지 않았다.
    tables.integration_events = [{ device_id: DEVICE, farm_id: "f1", kind: "offline", created_at: ago(24 * 60 * MIN), dedupe_key: `offline:${ago(26 * 60 * MIN)}` }]
    tables.sensor_devices[0].last_seen_at = ago(45 * MIN)
  })

  it("두 번째 끊김을 알리고, 놓친 복귀도 남긴다", async () => {
    expect(await runWatch()).toMatchObject({ offline: 1, recovered: 1 })
    expect(events("offline")).toHaveLength(2)
    expect(events("recovered")).toHaveLength(1)
    expect(pushes).toHaveLength(1)
    expect(pushes[0]).toContain("연동 끊김")
  })

  it("같은 끊김은 다음 실행·겹친 실행에서 다시 알리지 않는다", async () => {
    await runWatch()
    vi.setSystemTime(NOW + 60 * MIN)
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 0 })
    expect(events("offline")).toHaveLength(2)
    expect(events("recovered")).toHaveLength(1)
    expect(pushes).toHaveLength(1)
  })

  it("끊김 사건 뒤에 값이 온 적이 없으면(같은 끊김이 이어짐) 아무것도 남기지 않는다", async () => {
    tables.sensor_devices[0].last_seen_at = ago(26 * 60 * MIN)
    expect(await runWatch()).toMatchObject({ offline: 0, recovered: 0 })
    expect(events("offline")).toHaveLength(1)
    expect(pushes).toHaveLength(0)
  })
})

describe("다시 켠 연동기", () => {
  it("처음 신호는 이틀 전이어도 방금 다시 켰으면(첫 값 전) 알리지 않는다", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(0), started_at: ago(12_000), first_reported_at: ago(2 * 24 * 60 * MIN), detail: { interval_s: 60 } }]
    expect(await runWatch()).toMatchObject({ offline: 0 })
    expect(pushes).toHaveLength(0)
    // 다시 켠 지 30분이 넘도록 값이 없으면 알린다.
    tables.integration_heartbeats[0].started_at = ago(31 * MIN)
    expect(await runWatch()).toMatchObject({ offline: 1 })
  })
})

describe("계속 다시 켜지는 연동기", () => {
  // 시설코드가 틀려 값은 한 번도 못 보내면서 20분마다 다시 켜진다 — 시작 시각은 늘 30분 안쪽이다.
  const looping = (minutes: number) => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(0), started_at: ago(5 * MIN), first_reported_at: ago(2 * 24 * 60 * MIN), detail: { interval_s: 60 } }]
    tables.integration_events = []
    for (let m = 5; m <= minutes; m += 20) tables.integration_events.push({ device_id: DEVICE, kind: "restart", created_at: ago(m * MIN), dedupe_key: `r${m}` })
  }
  it("다시 켜기가 2시간 넘게 이어지면 '값이 한 번도 오지 않았습니다'를 알린다", async () => {
    looping(185)
    expect(await runWatch()).toMatchObject({ offline: 1 })
    expect(pushes).toHaveLength(1)
    expect(events("offline")[0].detail).toContain("한 번도 오지 않았습니다")
    // 같은 끊김을 두 번 알리지 않는다.
    expect(await runWatch()).toMatchObject({ offline: 0 })
    expect(pushes).toHaveLength(1)
  })
  it("이어진 지 2시간이 안 됐으면 아직 기다린다 — 다른 기기의 재시작은 세지 않는다", async () => {
    looping(105)
    for (let m = 125; m <= 400; m += 20) tables.integration_events.push({ device_id: "other", kind: "restart", created_at: ago(m * MIN), dedupe_key: `o${m}` })
    expect(await runWatch()).toMatchObject({ offline: 0 })
    expect(pushes).toHaveLength(0)
  })
  it("어제 여러 번 껐다 켰어도 오늘 한 번 다시 켠 것은 기다린다(묶음이 이어지지 않는다)", async () => {
    looping(5)
    for (let m = 24 * 60; m <= 27 * 60; m += 20) tables.integration_events.push({ device_id: DEVICE, kind: "restart", created_at: ago(m * MIN), dedupe_key: `y${m}` })
    expect(await runWatch()).toMatchObject({ offline: 0 })
    expect(pushes).toHaveLength(0)
  })
})

describe("화면과 같은 주기", () => {
  it("주기를 알리지 않는 10분 주기 장비는 40분 조용해도 끊김으로 알리지 않는다(받은 값에서 잰다)", async () => {
    tables.integration_heartbeats = [{ device_id: DEVICE, reported_at: ago(MIN), started_at: ago(600 * MIN), first_reported_at: ago(600 * MIN), detail: {} }]
    tables.sensor_devices[0].last_seen_at = ago(40 * MIN)
    tables.water_quality_readings = Array.from({ length: 12 }, (_, i) => ({ device_id: DEVICE, recorded_at: ago((40 + i * 10) * MIN) }))
    expect(await runWatch()).toMatchObject({ offline: 0 })
    // 받은 값이 1분 주기였다면 40분은 끊김이다.
    tables.water_quality_readings = Array.from({ length: 12 }, (_, i) => ({ device_id: DEVICE, recorded_at: ago((40 + i) * MIN) }))
    expect(await runWatch()).toMatchObject({ offline: 1 })
  })
})
