import { describe, expect, it } from "vitest"
import { dliStatus, summarizeDli, type PpfdPoint } from "@/lib/agri-dli"

// 한국 시간 2026-12-23 15:00 = UTC 06:00
const NOW = Date.parse("2026-12-23T06:00:00Z")
/** 한국 시간 날짜·시각에서 30분마다 일정한 PPFD */
function day(date: string, fromH: number, toH: number, ppfd: number): PpfdPoint[] {
  const out: PpfdPoint[] = []
  for (let m = fromH * 60; m < toH * 60; m += 30) {
    const t = Date.parse(`${date}T00:00:00+09:00`) + m * 60_000
    out.push({ recorded_at: new Date(t).toISOString(), ppfd })
  }
  return out
}

describe("summarizeDli", () => {
  it("하루 종일 200 μmol 이면 17.28 mol", () => {
    const s = summarizeDli(day("2026-12-22", 0, 24, 200), NOW)
    expect(s.yesterday?.dli).toBeCloseTo(17.28, 5)
    expect(s.yesterday?.full).toBe(true)
    expect(s.avg7).toBeCloseTo(17.28, 5)
  })

  it("한국 날짜로 자른다 — 한국 0시 직전·직후는 다른 날", () => {
    const pts = [...day("2026-12-21", 23, 24, 100), ...day("2026-12-22", 0, 1, 300)]
    const s = summarizeDli(pts, NOW)
    expect(s.days.map(d => [d.date, +d.dli.toFixed(2)])).toEqual([["2026-12-21", 0.36], ["2026-12-22", 1.08]])
  })

  it("오늘은 지금까지 지난 칸으로 채움률을 잰다", () => {
    const s = summarizeDli(day("2026-12-23", 0, 15, 0), NOW)
    expect(s.today).toMatchObject({ buckets: 30, possible: 30, full: true, dli: 0 })
  })

  it("빠진 구간이 많은 날은 7일 평균에서 뺀다", () => {
    const pts = [...day("2026-12-22", 6, 18, 400), ...day("2026-12-21", 0, 24, 100)]
    const s = summarizeDli(pts, NOW)
    expect(s.yesterday?.full).toBe(false)
    expect(s.avg7Days).toBe(1)
    expect(s.avg7).toBeCloseTo(8.64, 5)
  })

  it("한 칸에 장치가 둘이면 평균, 음수·빈 값은 버린다", () => {
    const t = "2026-12-22T03:00:00.000Z"
    const s = summarizeDli([{ recorded_at: t, ppfd: 100 }, { recorded_at: t, ppfd: 300 }, { recorded_at: t, ppfd: -5 }, { recorded_at: t, ppfd: null }], NOW)
    expect(s.yesterday?.dli).toBeCloseTo(0.36, 5)
  })

  it("8일보다 오래된 날과 미래 칸은 넣지 않는다", () => {
    const s = summarizeDli([...day("2026-12-10", 0, 24, 200), ...day("2026-12-23", 16, 17, 999)], NOW)
    expect(s.days).toEqual([])
  })
})

it("dliStatus", () => {
  expect(dliStatus(10, [12, 17])).toBe("low")
  expect(dliStatus(12, [12, 17])).toBe("ok")
  expect(dliStatus(18, [12, 17])).toBe("high")
})
