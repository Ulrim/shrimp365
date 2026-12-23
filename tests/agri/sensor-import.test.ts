// 센서 측정 파일 가져오기 검사 — 아라온실 브리지 시험과 같은 표본으로 같은 건수가 나와야 한다.
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parseCsv } from "@/lib/agri-orders"
import {
  SENSOR_HEADER, checkSensorFile, cleanReadingRow, clashingDevices, normalizeSensorCells,
} from "@/lib/agri-sensor-import"

const NOW = Date.parse("2026-12-23T00:00:00Z")
const T1 = "00000000-0000-4000-8000-000000000001"
const T2 = "00000000-0000-4000-8000-000000000002"
const T3 = "00000000-0000-4000-8000-000000000003"
const T4 = "00000000-0000-4000-8000-000000000004"
const T5 = "00000000-0000-4000-8000-000000000005"
// 브리지 mapping.example.json 과 같다 — 베드마다 따로, 유량·수온은 양액 탱크 하나에.
const BEDS = { bed1: T1, bed2: T3, bed3: T4, bed4: T5, loop: T2, tank: T2 }

function sample() {
  const text = readFileSync(path.join(__dirname, "../../integrations/araon/test/fixtures/culiver-sample.csv"), "utf8")
  const [header, ...rows] = parseCsv(text)
  return { header, rows: rows.map((cells, i) => ({ row: i + 2, cells })) }
}

describe("checkSensorFile", () => {
  it("브리지 시험과 같은 건수", () => {
    const { header, rows } = sample()
    expect(header).toEqual([...SENSOR_HEADER])
    const r = checkSensorFile(rows, BEDS, 60, NOW)
    const t = r.totals
    expect([t.input, t.stored, t.duplicate, t.conflict, t.invalid, t.gaps, t.zero_flow]).toEqual([20, 17, 1, 1, 1, 1, 1])
    expect(r.devices).toEqual(["bed1", "bed2", "bed3", "bed4", "loop", "tank"])
  })

  it("같은 베드·시각을 한 줄로 묶고 먼저 받은 값을 남긴다", () => {
    const rows = [
      { row: 2, cells: ["2026-12-22T09:00:00+09:00", "loop", "flow", "L/min", "12.5"] },
      { row: 3, cells: ["2026-12-22T09:00:00+09:00", "tank", "water_temp", "degC", "18.2"] },
      { row: 4, cells: ["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "80"] },
    ]
    const r = checkSensorFile(rows, { loop: T2, tank: T2, bed1: T1 }, 60, NOW)
    expect(r.rows).toEqual([
      { tank_id: T1, recorded_at: "2026-12-22T00:00:00.000Z", ppfd: 80 },
      { tank_id: T2, recorded_at: "2026-12-22T00:00:00.000Z", flow_rate: 12.5, temperature: 18.2 },
    ])
  })

  it("베드를 고르지 않은 장치와 범위 밖 값은 중복 검사 전에 거른다", () => {
    const rows = [
      { row: 2, cells: ["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "5000"] },
      { row: 3, cells: ["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "80"] },
      { row: 4, cells: ["2026-12-22T09:00:00+09:00", "bed9", "ppfd", "umol/m2/s", "80"] },
    ]
    const r = checkSensorFile(rows, { bed1: T1 }, 60, NOW)
    expect(r.totals).toMatchObject({ stored: 1, out_of_range: 1, unmapped: 1, conflict: 0 })
    expect(r.rows[0].ppfd).toBe(80)
  })

  it("상속 속성 이름(constructor 등)의 장치를 베드로 잇지 않는다", () => {
    const r = checkSensorFile([{ row: 2, cells: ["2026-12-22T09:00:00+09:00", "constructor", "ppfd", "umol/m2/s", "1"] }], {}, 60, NOW)
    expect(r.totals).toMatchObject({ stored: 0, unmapped: 1 })
    expect(r.rows).toEqual([])
  })

  it("한 베드의 같은 칸을 두 장치가 채우면 뒤 값은 충돌로 센다", () => {
    const rows = [
      { row: 2, cells: ["2026-12-22T09:00:00+09:00", "a", "ppfd", "umol/m2/s", "10"] },
      { row: 3, cells: ["2026-12-22T09:00:00+09:00", "b", "ppfd", "umol/m2/s", "20"] },
    ]
    const r = checkSensorFile(rows, { a: T1, b: T1 }, 60, NOW)
    expect(r.totals).toMatchObject({ stored: 1, conflict: 1 })
    expect(r.rows).toEqual([{ tank_id: T1, recorded_at: "2026-12-22T00:00:00.000Z", ppfd: 10 }])
  })

  it("순서가 뒤섞여도 간격을 맞게 센다", () => {
    const at = (m: string) => ({ row: 0, cells: [`2026-12-22T09:${m}:00+09:00`, "bed1", "ppfd", "umol/m2/s", "1"] })
    const r = checkSensorFile([at("02"), at("00"), at("01"), at("05")], { bed1: T1 }, 60, NOW)
    expect(r.totals.gaps).toBe(1)
  })
})

describe("normalizeSensorCells", () => {
  const ok = ["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "72"]
  it.each([
    [["2026-12-22T09:00:00", "bed1", "ppfd", "umol/m2/s", "72"], "time"],
    [["2026-02-30T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "72"], "time"],
    [["2026-12-22T24:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "72"], "time"],
    [["2027-01-01T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "72"], "future_time"],
    [["2026-12-22T09:00:00+09:00", "bed 1", "ppfd", "umol/m2/s", "72"], "device"],
    [["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "lux", "72"], "unit_or_metric"],
    [["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "abc"], "value"],
    [["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s", "-1"], "value"],
    [["2026-12-22T09:00:00+09:00", "bed1", "ppfd", "umol/m2/s"], "columns"],
  ])("%j → %s", (cells, cause) => {
    expect(normalizeSensorCells(cells as string[], NOW)).toEqual({ ok: false, cause })
  })
  it("정상", () => expect(normalizeSensorCells(ok, NOW).ok).toBe(true))
})

describe("cleanReadingRow (서버 재검사)", () => {
  it("범위 밖·미래·빈 줄·모르는 칸은 거른다", () => {
    expect(cleanReadingRow({ tank_id: T1, recorded_at: "2026-12-22T00:00:00Z", ppfd: 3001 }, NOW)).toBeNull()
    expect(cleanReadingRow({ tank_id: T1, recorded_at: "2027-01-01T00:00:00Z", ppfd: 1 }, NOW)).toBeNull()
    expect(cleanReadingRow({ tank_id: T1, recorded_at: "2026-12-22T00:00:00Z" }, NOW)).toBeNull()
    expect(cleanReadingRow({ tank_id: "x", recorded_at: "2026-12-22T00:00:00Z", ppfd: 1 }, NOW)).toBeNull()
    expect(cleanReadingRow({ tank_id: T1, recorded_at: "2026-12-22T00:00:00Z", ppfd: 1, ph: 7 }, NOW))
      .toEqual({ tank_id: T1, recorded_at: "2026-12-22T00:00:00.000Z", ppfd: 1 })
  })
})

describe("clashingDevices", () => {
  it("두 장치가 같은 베드의 같은 칸을 채우면 알린다", () => {
    expect(clashingDevices({ a: ["ppfd"], b: ["ppfd"], c: ["flow"] }, { a: T1, b: T1, c: T1 })).toEqual([["a", "b"]])
    expect(clashingDevices({ a: ["ppfd"], b: ["ppfd"] }, { a: T1, b: T2 })).toEqual([])
  })
})
