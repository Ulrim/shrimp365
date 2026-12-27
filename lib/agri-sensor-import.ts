// 센서 측정 파일 가져오기 — 화면 검사와 서버 재검사가 함께 쓰는 순수 함수.
//
// 파일 형식은 아라온실 연동 브리지(integrations/araon)와 같은 컬리버 기록 형식이다:
//   time,device,metric,unit,value
//   2026-12-22T09:00:00+09:00,bed1,ppfd,umol/m2/s,72
// 검사 규칙도 같다(오월리 808 시험 analyze.py 와 같은 결과): 시차 없는 시각·없는 날짜·미래 시각·
// 단위 틀림·숫자 아님은 오류, 설정에 없는 장치나 Farm365 범위 밖 값은 중복 검사 전에 거르고,
// 장치·항목·시각이 같으면 먼저 받은 값을 남긴다. 간격 초과와 유량 0 은 표시만 한다.
// 바꾸면 integrations/araon/lib/normalize.js·pipeline.js 도 같이 바꾼다(시험이 같은 표본으로 확인한다).

export const SENSOR_METRICS = {
  ppfd: { unit: "umol/m2/s", field: "ppfd", range: [0, 3000] },
  flow: { unit: "L/min", field: "flow_rate", range: [0, 1000] },
  water_temp: { unit: "degC", field: "temperature", range: [-5, 60] },
} as const

export type SensorMetric = keyof typeof SENSOR_METRICS
export type SensorField = (typeof SENSOR_METRICS)[SensorMetric]["field"]
export const SENSOR_HEADER = ["time", "device", "metric", "unit", "value"] as const

export const SENSOR_IMPORT_LIMITS = {
  /** 한 파일의 행 수 상한 — 분 단위 6대면 약 2주치 */
  maxFileRows: 120_000,
  /** 서버 한 번에 받는 Farm365 줄 수 */
  maxRowsPerRequest: 2_000,
  defaultIntervalS: 60,
  futureSlackMs: 5 * 60_000,
} as const

export type IssueReason =
  | "invalid" | "duplicate" | "conflict" | "gap" | "zero_flow"
  | "unmapped_device" | "out_of_range"
export type InvalidCause = "columns" | "device" | "unit_or_metric" | "time" | "future_time" | "value"

export interface SensorRecord {
  timeMs: number
  /** UTC ISO 8601 */
  time: string
  device: string
  metric: SensorMetric
  value: number
}

export interface SensorIssue {
  reason: IssueReason
  /** 파일의 줄 번호(머리줄 = 1). 간격처럼 줄 하나에 매이지 않으면 null */
  row: number | null
  device?: string
  metric?: string
  time?: string
  detail?: string
}

export interface SensorTotals {
  input: number
  stored: number
  invalid: number
  duplicate: number
  conflict: number
  unmapped: number
  out_of_range: number
  gaps: number
  zero_flow: number
}

/** Farm365 에 넣을 한 줄 — 같은 베드·같은 시각의 항목을 묶는다. */
export interface ReadingRow {
  tank_id: string
  recorded_at: string
  ppfd?: number
  flow_rate?: number
  temperature?: number
}

/** 장치 → 베드. 일반 객체의 상속 속성(constructor 등)을 장치로 잘못 읽지 않게 자기 속성만 본다. */
function bedFor(bedOf: Readonly<Record<string, string | undefined>>, device: string): string | undefined {
  if (!Object.hasOwn(bedOf, device)) return undefined
  const v = bedOf[device]
  return typeof v === "string" && v ? v : undefined
}

const DEVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const ISO_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):?(\d{2}))$/
const NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

/** 기록 한 건 정규화. 틀리면 이유를 돌려준다. */
export function normalizeSensorCells(cells: readonly string[], nowMs = Date.now()): { ok: true; record: SensorRecord } | { ok: false; cause: InvalidCause } {
  if (cells.length !== 5) return { ok: false, cause: "columns" }
  const [stamp, device, metric, unit, raw] = cells.map(c => (c ?? "").trim())
  if (!DEVICE_RE.test(device)) return { ok: false, cause: "device" }
  if (!(metric in SENSOR_METRICS) || SENSOR_METRICS[metric as SensorMetric].unit !== unit) return { ok: false, cause: "unit_or_metric" }
  const m = stamp.match(ISO_WITH_ZONE)
  if (!m) return { ok: false, cause: "time" }
  const timeMs = Date.parse(stamp)
  if (!Number.isFinite(timeMs)) return { ok: false, cause: "time" }
  // 2월 30일·24시처럼 형식만 맞는 시각은 Date 가 다음 날로 넘긴다 — 적힌 그대로인지 되짚는다.
  const off = m[7] === "Z" ? 0 : (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]))
  const wall = new Date(timeMs + off * 60_000)
  if (wall.getUTCFullYear() !== Number(m[1]) || wall.getUTCMonth() + 1 !== Number(m[2]) || wall.getUTCDate() !== Number(m[3]) ||
      wall.getUTCHours() !== Number(m[4]) || wall.getUTCMinutes() !== Number(m[5]) || wall.getUTCSeconds() !== Number(m[6] ?? 0)) {
    return { ok: false, cause: "time" }
  }
  // Farm365 는 미래 시각을 받은 시각으로 바꿔 저장한다 — 장비 시계·시차가 틀린 것이니 먼저 거른다.
  if (timeMs > nowMs + SENSOR_IMPORT_LIMITS.futureSlackMs) return { ok: false, cause: "future_time" }
  if (!NUMBER_RE.test(raw)) return { ok: false, cause: "value" }
  const value = Number(raw)
  if (!Number.isFinite(value) || (metric === "ppfd" && value < 0)) return { ok: false, cause: "value" }
  return { ok: true, record: { timeMs, time: new Date(timeMs).toISOString(), device, metric: metric as SensorMetric, value } }
}

export interface CheckResult {
  totals: SensorTotals
  issues: SensorIssue[]
  /** 저장할 줄(베드·시각별로 묶음, 시각 순) */
  rows: ReadingRow[]
  /** 파일에 나온 장치 이름(처음 나온 순) — 화면이 베드를 고르게 한다 */
  devices: string[]
}

/**
 * 파일 전체를 검사한다.
 * @param rows   머리줄을 뺀 행. row 는 파일의 줄 번호
 * @param bedOf  장치 이름 → Farm365 베드(tank_id). 없으면 그 장치는 건너뛴다
 */
export function checkSensorFile(
  rows: readonly { row: number; cells: readonly string[] }[],
  bedOf: Readonly<Record<string, string | undefined>>,
  intervalS: number = SENSOR_IMPORT_LIMITS.defaultIntervalS,
  nowMs = Date.now(),
): CheckResult {
  if (!Number.isInteger(intervalS) || intervalS < 1) throw new RangeError("interval")
  const totals: SensorTotals = { input: 0, stored: 0, invalid: 0, duplicate: 0, conflict: 0, unmapped: 0, out_of_range: 0, gaps: 0, zero_flow: 0 }
  const issues: SensorIssue[] = []
  const seen = new Map<string, number>()      // device|metric|timeMs → 값
  const stored: SensorRecord[] = []
  const devices: string[] = []
  const known = new Set<string>()

  for (const { row, cells } of rows) {
    totals.input++
    const n = normalizeSensorCells(cells, nowMs)
    if (!n.ok) { totals.invalid++; issues.push({ reason: "invalid", row, detail: n.cause }); continue }
    const r = n.record
    if (!known.has(r.device)) { known.add(r.device); devices.push(r.device) }
    if (!bedFor(bedOf, r.device)) {
      totals.unmapped++
      issues.push({ reason: "unmapped_device", row, device: r.device, metric: r.metric, time: r.time })
      continue
    }
    const [lo, hi] = SENSOR_METRICS[r.metric].range
    if (r.value < lo || r.value > hi) {
      totals.out_of_range++
      issues.push({ reason: "out_of_range", row, device: r.device, metric: r.metric, time: r.time, detail: String(r.value) })
      continue
    }
    const key = `${r.device}|${r.metric}|${r.timeMs}`
    const prior = seen.get(key)
    if (prior !== undefined) {
      const reason = prior === r.value ? "duplicate" : "conflict"
      totals[reason]++
      issues.push({ reason, row, device: r.device, metric: r.metric, time: r.time, detail: `first=${prior}, later=${r.value}` })
      continue
    }
    seen.set(key, r.value)
    stored.push(r)
    totals.stored++
    if (r.metric === "flow" && r.value === 0) {
      totals.zero_flow++
      issues.push({ reason: "zero_flow", row, device: r.device, metric: r.metric, time: r.time })
    }
  }

  // 간격 — 장치·항목별로 시각 순으로 다시 본다(순서가 뒤섞인 파일도 맞게).
  const series = new Map<string, number[]>()
  for (const r of stored) {
    const k = `${r.device}|${r.metric}`
    const list = series.get(k)
    if (list) list.push(r.timeMs)
    else series.set(k, [r.timeMs])
  }
  for (const [k, list] of series) {
    list.sort((a, b) => a - b)
    const [device, metric] = k.split("|")
    for (let i = 1; i < list.length; i++) {
      const dt = (list[i] - list[i - 1]) / 1000
      if (dt > intervalS) {
        totals.gaps++
        issues.push({ reason: "gap", row: null, device, metric, time: new Date(list[i]).toISOString(), detail: `gap=${dt}s, expected=${intervalS}s` })
      }
    }
  }

  // 두 장치가 같은 베드의 같은 칸을 채우면 먼저 나온 값만 남는다 — 버려진 값은 충돌로 센다.
  const readings = toReadingRows(stored, bedOf)
  const dropped = stored.length - readings.reduce((n, r) => n + Object.keys(r).length - 2, 0)
  if (dropped > 0) { totals.conflict += dropped; totals.stored -= dropped }
  return { totals, issues, rows: readings, devices }
}

/** 같은 베드·시각을 한 줄로. 두 장치가 같은 베드의 같은 칸을 채우면 먼저 나온 값을 남기고 충돌로 본다. */
export function toReadingRows(records: readonly SensorRecord[], bedOf: Readonly<Record<string, string | undefined>>): ReadingRow[] {
  const rows = new Map<string, ReadingRow>()
  for (const r of records) {
    const tank = bedFor(bedOf, r.device)
    if (!tank) continue
    const id = `${tank}|${r.time}`
    let row = rows.get(id)
    if (!row) rows.set(id, (row = { tank_id: tank, recorded_at: r.time }))
    const field = SENSOR_METRICS[r.metric].field
    if (row[field] === undefined) row[field] = r.value
  }
  return [...rows.values()].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.tank_id.localeCompare(b.tank_id))
}

/** 두 장치를 같은 베드에 이었을 때 같은 칸을 함께 채우는지 — 화면이 미리 경고한다. */
export function clashingDevices(devicesByMetric: Readonly<Record<string, readonly SensorMetric[]>>, bedOf: Readonly<Record<string, string | undefined>>): string[][] {
  const owner = new Map<string, string>()
  const clashes: string[][] = []
  for (const [device, metrics] of Object.entries(devicesByMetric)) {
    const tank = bedFor(bedOf, device)
    if (!tank) continue
    for (const m of metrics) {
      const slot = `${tank}|${SENSOR_METRICS[m].field}`
      const other = owner.get(slot)
      if (other && other !== device) clashes.push([other, device])
      else owner.set(slot, device)
    }
  }
  return clashes
}

/** 서버 재검사 — 화면이 보낸 줄이 형식·범위에 맞는지. 틀린 줄은 null. */
export function cleanReadingRow(raw: unknown, nowMs = Date.now()): ReadingRow | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.tank_id !== "string" || !/^[0-9a-f-]{36}$/i.test(r.tank_id)) return null
  if (typeof r.recorded_at !== "string") return null
  const t = Date.parse(r.recorded_at)
  if (!Number.isFinite(t) || t > nowMs + SENSOR_IMPORT_LIMITS.futureSlackMs) return null
  const out: ReadingRow = { tank_id: r.tank_id, recorded_at: new Date(t).toISOString() }
  let any = false
  for (const { field, range } of Object.values(SENSOR_METRICS)) {
    const v = r[field]
    if (v === undefined || v === null) continue
    if (typeof v !== "number" || !Number.isFinite(v) || v < range[0] || v > range[1]) return null
    out[field] = v
    any = true
  }
  return any ? out : null
}
