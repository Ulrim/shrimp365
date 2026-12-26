// 코드로 기기 연결(/api/sensors/pair, /api/sensors/pair/claim) — 가짜 DB 로 라우트를 통째로 돌린다.
//  · 연결 비밀로 기기 키를 받아 갈 수 있는 것은 승인 뒤 10분, 그 기기의 가장 최근 승인뿐이다.
//  · 장비가 내린 코드는 DELETE 로 없앨 수 있고, 없앤 코드는 승인되지 않는다.
//  · 이미 승인한 코드를 다시 넣으면 "찾을 수 없음"이 아니라 "이미 연결됨"으로 답한다.
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
let seq = 0
let currentUser: { id: string } | null = null
/** 질의가 실행되기 직전에 끼어든다 — 늦추거나(Promise), 결과를 바꿔치기한다(값을 돌려주면 그것이 답이 된다). */
let intercept: ((q: { table: string; op: string; payload: Row }) => unknown) | null = null

/** PostgREST 질의 흉내 — 두 라우트가 쓰는 것만. */
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let sort: { col: string; asc: boolean } | null = null
  let take: number | null = null
  let one = false
  let op: "select" | "insert" | "update" | "delete" = "select"
  let payload: Row = {}
  const run = () => {
    const all = (tables[table] ??= [])
    if (op === "insert") {
      if (table === "sensor_pairings" && all.some(r => r.code === payload.code && r.claimed_at == null)) {
        return { data: null, error: { code: "23505", message: "duplicate" } }
      }
      const row: Row = { id: `${table}-${++seq}`, created_at: new Date().toISOString(), ...payload }
      if (table === "sensor_pairings") {
        row.claimed_at ??= null; row.device_id ??= null
        row.expires_at ??= new Date(Date.now() + 15 * 60_000).toISOString()
      }
      if (table === "sensor_devices") { row.api_key ??= `key-${seq}-${"a".repeat(40)}`; row.tanks = tables.tanks.find(t => t.id === row.tank_id) }
      all.push(row)
      return { data: one ? row : [row], error: null }
    }
    let rows = all.filter(r => filters.every(f => f(r)))
    if (op === "delete") {
      tables[table] = all.filter(r => !rows.includes(r))
      return { data: one ? rows[0] ?? null : rows, error: null }
    }
    if (op === "update") {
      for (const r of rows) {
        Object.assign(r, payload)
        if (table === "sensor_devices") r.tanks = tables.tanks.find(t => t.id === r.tank_id)
      }
      return { data: one ? rows[0] ?? null : rows, error: null }
    }
    if (sort) {
      const { col, asc } = sort
      rows = [...rows].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (asc ? 1 : -1))
    }
    if (take != null) rows = rows.slice(0, take)
    return { data: one ? rows[0] ?? null : rows, error: null }
  }
  const q = {
    select: () => q,
    insert: (row: Row) => { op = "insert"; payload = row; return q },
    update: (row: Row) => { op = "update"; payload = row; return q },
    delete: () => { op = "delete"; return q },
    eq: (col: string, v: unknown) => { filters.push(r => r[col] === v); return q },
    neq: (col: string, v: unknown) => { filters.push(r => r[col] !== v); return q },
    is: (col: string, v: unknown) => { filters.push(r => (r[col] ?? null) === v); return q },
    gt: (col: string, v: unknown) => { filters.push(r => r[col] != null && String(r[col]) > String(v)); return q },
    order: (col: string, o?: { ascending?: boolean }) => { sort ??= { col, asc: o?.ascending !== false }; return q },
    limit: (n: number) => { take = n; return q },
    maybeSingle: () => { one = true; return q },
    single: () => { one = true; return q },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(intercept?.({ table, op, payload })).then(forced => forced ?? run()).then(ok, bad),
  }
  return q
}

vi.mock("@/lib/supabase-server", () => ({
  createAdminClient: () => ({
    from: (t: string) => query(t),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "farmer@example.com" } } }) } },
  }),
}))
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}))

const NOW = Date.parse("2026-12-25T03:00:00.000Z")
const MIN = 60_000
const BASE = "http://farm365.test/api/sensors/pair"
const OWNER = { id: "owner-1" }

async function requestCode(serial: string): Promise<{ code: string; pairing_secret: string }> {
  const { POST } = await import("@/app/api/sensors/pair/route")
  const res = await POST(new NextRequest(BASE, { method: "POST", body: JSON.stringify({ serial, firmware: "test 1.0.0" }) }))
  expect(res.status).toBe(200)
  return res.json()
}
async function poll(secret: string): Promise<{ status: number; body: Row }> {
  const { GET } = await import("@/app/api/sensors/pair/route")
  const res = await GET(new NextRequest(`${BASE}?secret=${secret}`))
  return { status: res.status, body: await res.json() }
}
async function cancel(secret: string, inBody = false): Promise<{ status: number; body: Row }> {
  const { DELETE } = await import("@/app/api/sensors/pair/route")
  const res = await DELETE(inBody
    ? new NextRequest(BASE, { method: "DELETE", body: JSON.stringify({ pairing_secret: secret }) })
    : new NextRequest(`${BASE}?secret=${secret}`, { method: "DELETE" }))
  return { status: res.status, body: await res.json() }
}
async function claim(code: string, user = OWNER): Promise<{ status: number; body: Row }> {
  currentUser = user
  const { POST } = await import("@/app/api/sensors/pair/claim/route")
  const res = await POST(new NextRequest(`${BASE}/claim`, { method: "POST", body: JSON.stringify({ code, tank_id: "t1" }) }))
  return { status: res.status, body: await res.json() }
}
const deviceKey = () => tables.sensor_devices[0].api_key as string

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test"
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test"
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon"
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  currentUser = OWNER
  intercept = null
  tables.sensor_pairings = []
  tables.sensor_devices = []
  tables.tanks = [{ id: "t1", name: "1번 베드", farms: { user_id: OWNER.id } }]
})

describe("기기 키를 받아 가는 창", () => {
  it("승인 직후에는 키를 준다 — 응답을 놓쳐도 다시 물을 수 있다(기존 장비와 같은 흐름)", async () => {
    const { code, pairing_secret } = await requestCode("pi-0001")
    expect((await poll(pairing_secret)).body).toEqual({ status: "pending" })
    expect((await claim(code)).status).toBe(200)
    const first = await poll(pairing_secret)
    expect(first.body).toMatchObject({ status: "linked", device_name: "1번 베드 센서", tank_name: "1번 베드" })
    expect(first.body.device_key).toBe(deviceKey())
    vi.setSystemTime(NOW + 9 * MIN)
    expect((await poll(pairing_secret)).body.device_key).toBe(deviceKey())
  })

  it("승인 뒤 10분이 지나면 연결 비밀로 키를 꺼낼 수 없다", async () => {
    const { code, pairing_secret } = await requestCode("pi-0002")
    await claim(code)
    vi.setSystemTime(NOW + 10 * MIN + 1000)
    const late = await poll(pairing_secret)
    expect(late.status).toBe(200)
    expect(late.body).toEqual({ status: "expired" })
  })

  it("같은 기기를 다시 연결하면 옛 연결 비밀은 새 키를 받지 못한다", async () => {
    const a = await requestCode("araon-bed1")
    await claim(a.code)
    const oldKey = deviceKey()
    vi.setSystemTime(NOW + 2 * MIN)
    const b = await requestCode("araon-bed1")
    expect((await claim(b.code)).status).toBe(200)
    expect(tables.sensor_devices).toHaveLength(1)
    expect(deviceKey()).not.toBe(oldKey)
    // 옛 비밀: 아직 10분 안이지만 키를 주지 않는다.
    expect((await poll(a.pairing_secret)).body).toEqual({ status: "expired" })
    // 새 비밀만 새 키를 받는다.
    expect((await poll(b.pairing_secret)).body.device_key).toBe(deviceKey())
  })
})

describe("장비 쪽 코드 취소", () => {
  it("승인 전 코드를 지운다 — 그 코드는 더 이상 승인되지 않고 기기 키도 그대로다", async () => {
    const first = await requestCode("araon-bed2")
    await claim(first.code)
    const workingKey = deviceKey()
    // 「다시 연결」 코드를 받았다가 취소했다.
    const again = await requestCode("araon-bed2")
    expect(await cancel(again.pairing_secret)).toEqual({ status: 200, body: { status: "cancelled" } })
    expect(tables.sensor_pairings).toHaveLength(1)
    const late = await claim(again.code)
    expect(late.status).toBe(404)
    expect(deviceKey()).toBe(workingKey)
    // 한 번 더 불러도 탈이 없다.
    expect(await cancel(again.pairing_secret)).toEqual({ status: 404, body: { status: "not_found" } })
  })

  it("본문으로 비밀을 보내도 된다", async () => {
    const { pairing_secret } = await requestCode("araon-bed3")
    expect(await cancel(pairing_secret, true)).toEqual({ status: 200, body: { status: "cancelled" } })
    expect(tables.sensor_pairings).toHaveLength(0)
  })

  it("이미 승인된 코드는 지우지 않고 409 linked 로 답한다 — 키는 싣지 않는다", async () => {
    const { code, pairing_secret } = await requestCode("araon-bed4")
    await claim(code)
    const res = await cancel(pairing_secret)
    expect(res).toEqual({ status: 409, body: { status: "linked" } })
    expect(tables.sensor_pairings).toHaveLength(1)
    // 장비는 곧바로 GET 으로 새 키를 받아 갈 수 있다.
    expect((await poll(pairing_secret)).body.device_key).toBe(deviceKey())
  })

  it("비밀이 없거나 짧으면 400", async () => {
    expect((await cancel("short")).status).toBe(400)
  })
})

describe("이미 승인한 코드를 다시 넣었을 때", () => {
  it("같은 사용자에게는 '이미 연결된 코드'라고 답한다", async () => {
    const { code } = await requestCode("araon-bed5")
    expect((await claim(code)).status).toBe(200)
    const again = await claim(code)
    expect(again.status).toBe(409)
    expect(again.body).toMatchObject({ code: "already_linked", device_name: "1번 베드 센서", tank_name: "1번 베드" })
    expect(String(again.body.error)).toContain("이미 연결된 코드입니다")
    expect(tables.sensor_devices).toHaveLength(1)
  })

  it("남이 승인한 코드나 하루 지난 코드는 예전대로 '찾을 수 없음'이다", async () => {
    const { code } = await requestCode("araon-bed6")
    await claim(code)
    tables.tanks.push({ id: "t2", name: "남의 베드", farms: { user_id: "other" } })
    currentUser = { id: "other" }
    const { POST } = await import("@/app/api/sensors/pair/claim/route")
    const res = await POST(new NextRequest(`${BASE}/claim`, { method: "POST", body: JSON.stringify({ code, tank_id: "t2" }) }))
    expect(res.status).toBe(404)
    expect((await res.json()).code).toBe("code_not_found")   // already_linked 가 아니다
    vi.setSystemTime(NOW + 25 * 60 * MIN)
    expect((await claim(code)).status).toBe(404)
  })
})

describe("승인과 장비 쪽 취소가 겹칠 때", () => {
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  // 승인 횟수 제한(계정당 10분에 10번)이 앞선 시험에서 이어지지 않게 라우트를 새로 읽는다.
  beforeEach(() => { vi.resetModules() })
  /** 잘 쓰던 키가 있는 베드에서 「다시 연결」 코드를 받은 상태. */
  async function repairing(serial: string) {
    const first = await requestCode(serial)
    expect((await claim(first.code)).status).toBe(200)
    return { workingKey: deviceKey(), again: await requestCode(serial) }
  }

  it("승인이 기기 키를 바꾸는 사이에 취소가 와도 — 409 linked 이고 장비는 새 키를 받아 간다", async () => {
    const { workingKey, again } = await repairing("araon-race1")
    // 기기 키를 바꾸는 질의가 늦다 — 그 사이에 장비가 취소를 보낸다.
    let during: Row | null = null
    intercept = async ({ table, op }) => {
      if (table !== "sensor_devices" || op !== "update") return
      intercept = null
      during = (await poll(again.pairing_secret)).body
      await sleep(400)
    }
    const owner = claim(again.code)
    await sleep(100)
    const device = await cancel(again.pairing_secret, true)
    expect((await owner).status).toBe(200)
    // 진행 중에는 장비에게 pending — 옛 키를 내주지도, revoked 라고 하지도 않는다.
    expect(during).toEqual({ status: "pending" })
    expect(device).toEqual({ status: 409, body: { status: "linked" } })
    expect(deviceKey()).not.toBe(workingKey)
    // 409 를 받은 장비가 한 번 묻는 GET 에 새 키가 온다.
    expect((await poll(again.pairing_secret)).body).toMatchObject({ status: "linked", device_key: deviceKey() })
  })

  it("취소가 먼저 이기면 — cancelled 이고 승인은 409, 기기 키는 그대로다", async () => {
    const { workingKey, again } = await repairing("araon-race2")
    // 주인이 코드를 찾은 직후, 줄을 차지하기 직전에 장비의 취소가 끝난다.
    let device: { status: number; body: Row } | null = null
    intercept = async ({ table, op }) => {
      if (table !== "sensor_pairings" || op !== "update") return
      intercept = null
      device = await cancel(again.pairing_secret, true)
    }
    const owner = await claim(again.code)
    expect(device).toEqual({ status: 200, body: { status: "cancelled" } })
    expect(owner.status).toBe(409)
    expect(deviceKey()).toBe(workingKey)
    expect(tables.sensor_devices).toHaveLength(1)
    expect(tables.sensor_devices[0].active).not.toBe(true) // 기기 행을 건드리지 않았다
    expect((await poll(again.pairing_secret)).status).toBe(404)
  })

  it("기기 키를 바꾸지 못하면 승인을 되돌린다 — 키는 그대로, 코드는 다시 승인할 수 있다", async () => {
    const { workingKey, again } = await repairing("araon-race3")
    intercept = ({ table, op }) => {
      if (table !== "sensor_devices" || op !== "update") return
      intercept = null
      return { data: null, error: { message: "connection reset" } }
    }
    expect((await claim(again.code)).status).toBe(500)
    expect(deviceKey()).toBe(workingKey)
    expect((await poll(again.pairing_secret)).body).toEqual({ status: "pending" })
    // 같은 코드로 다시 하면 된다.
    expect((await claim(again.code)).status).toBe(200)
    expect((await poll(again.pairing_secret)).body.device_key).toBe(deviceKey())
  })

  it("키를 바꾼 뒤 승인을 마무리하지 못하면 예전 키로 되돌린다 — 승인된 줄에 옛 키가 남지 않는다", async () => {
    const { workingKey, again } = await repairing("araon-race4")
    intercept = ({ table, op, payload }) => {
      if (table !== "sensor_pairings" || op !== "update" || !("device_id" in payload)) return
      return { data: null, error: { message: "connection reset" } }
    }
    expect((await claim(again.code)).status).toBe(500)
    intercept = null
    expect(deviceKey()).toBe(workingKey)
    expect(tables.sensor_devices).toHaveLength(1)
    expect((await poll(again.pairing_secret)).body).toEqual({ status: "pending" })
    // 장비가 그 코드를 버리면 깨끗이 취소된다.
    expect(await cancel(again.pairing_secret, true)).toEqual({ status: 200, body: { status: "cancelled" } })
  })

  it("처음 보는 기기: 마무리하지 못하면 만든 기기를 지우고 코드를 되돌린다", async () => {
    const { code, pairing_secret } = await requestCode("pi-new-1")
    intercept = ({ table, op, payload }) => {
      if (table !== "sensor_pairings" || op !== "update" || !("device_id" in payload)) return
      return { data: null, error: { message: "connection reset" } }
    }
    expect((await claim(code)).status).toBe(500)
    intercept = null
    expect(tables.sensor_devices).toHaveLength(0)
    expect((await poll(pairing_secret)).body).toEqual({ status: "pending" })
    expect((await claim(code)).status).toBe(200)
    expect((await poll(pairing_secret)).body.device_key).toBe(deviceKey())
  })

  it("승인하던 요청이 죽어 줄이 진행 중으로 남으면 취소는 503 — 취소됐다고도 승인됐다고도 하지 않는다", async () => {
    const { code, pairing_secret } = await requestCode("araon-race5")
    tables.sensor_pairings[0].claimed_at = new Date(NOW).toISOString()
    tables.sensor_pairings[0].claimed_by = OWNER.id
    expect((await poll(pairing_secret)).body).toEqual({ status: "pending" })
    const res = await cancel(pairing_secret, true)
    expect(res.status).toBe(503)
    expect(tables.sensor_pairings).toHaveLength(1)
    expect(code).toHaveLength(6)
  }, 10_000)
})
