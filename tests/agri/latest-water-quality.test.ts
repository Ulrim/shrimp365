// getLatestWaterQuality — 값이 아직 없는 베드에서 PostgREST 406(PGRST116)을 내지 않는다.
// single() 은 줄이 없으면 406 으로 답해 브라우저 콘솔에 오류가 남는다. maybeSingle() 은 조용히 null 이다.
import { beforeEach, describe, expect, it, vi } from "vitest"

const calls: string[] = []
let rows: Record<string, unknown>[] = []

vi.mock("@/lib/supabase", () => {
  const q = {
    select: () => q, eq: () => q, or: () => q, order: () => q, limit: () => q,
    single: async () => {
      calls.push("single")
      return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { code: "PGRST116", message: "0 rows" } }
    },
    maybeSingle: async () => { calls.push("maybeSingle"); return { data: rows[0] ?? null, error: null } },
  }
  return { supabase: { from: () => q } }
})

beforeEach(() => { calls.length = 0; rows = [] })

describe("getLatestWaterQuality", () => {
  it("값이 없는 베드는 406 을 내는 single() 을 쓰지 않고 null 을 돌려준다", async () => {
    const { getLatestWaterQuality } = await import("@/lib/db")
    expect(await getLatestWaterQuality("t1")).toBeNull()
    expect(calls).toEqual(["maybeSingle"])
  })

  it("값이 있으면 그 줄을 돌려준다", async () => {
    rows = [{ id: "r1", tank_id: "t1", ec: 1.8, ph: 6.1, recorded_at: "2026-12-25T02:59:00.000Z" }]
    const { getLatestWaterQuality } = await import("@/lib/db")
    const got = await getLatestWaterQuality("t1", "d1")
    expect(got).toMatchObject({ id: "r1", tank_id: "t1", recorded_at: "2026-12-25T02:59:00.000Z" })
  })
})
