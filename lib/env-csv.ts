// 환경·기상 원자료 CSV — 대시보드 "환경·기상" 카드의 "CSV 내려받기".
//
// 화면의 추세는 구간 평균(wq_series)이지만 CSV 는 water_quality_readings 의 **실제 행**이다.
// 집계·보간을 하지 않는다 — 한 줄 = 장비가 한 번 올린 줄. 값이 없는 칸은 빈칸(0 이 아니다).
//
// 여기에는 순수 함수만 둔다(Supabase 를 부르지 않는다). 읽는 쪽(lib/db.ts getEnvRawRange)은
// 쪽 하나를 읽는 함수만 넘기고, 쪽 넘기기·상한·없는 칸 처리는 여기서 한다 —
// scripts/check-env-csv.mjs 가 가짜 읽기 함수로 그대로 돌려 본다.
import { ENV_PARAMS, ENV_KEYS, ENV_LATER_KEYS, dewPoint, parseEnvEach, type EnvParamKey, type EachKey } from "@/lib/env-params"
import { toCsv } from "@/lib/admin-readings"

/** 한 번에 읽는 행 수 — API(PostgREST) 상한과 같다. */
export const ENV_CSV_PAGE = 1000
/** 한 파일의 행 상한. 넘으면 잘린 파일을 만들지 않고 기간을 줄이라고 알린다.
 *  1년치를 받을 수 있게 잡았다 — 5분 간격 기기 한 대가 1년에 약 10.5만 행이다(4대까지). */
export const ENV_CSV_MAX_ROWS = 500_000
/** 센서별 값 칸(env_sensors.sql). 따로 생기는 칸이라 없는 DB 에서는 이것만 뗀다. */
export const ENV_SENSORS_COL = "env_sensors"
/** 읽으려는 칸 — 환경 13항목 + 센서별 값. id·device_id·recorded_at 은 읽는 쪽이 늘 붙인다. */
export const ENV_CSV_COLUMNS: readonly string[] = [...ENV_KEYS, ENV_SENSORS_COL]

export type EnvRawRow = {
  id: string
  device_id: string | null
  recorded_at: string
  env_sensors?: unknown
} & Partial<Record<EnvParamKey, number | null>>

export interface EnvPageResult {
  data: EnvRawRow[] | null
  error: { code?: string; message?: string } | null
  /** 조건에 맞는 전체 행 수(첫 쪽에서만 센다). 못 셌으면 null. */
  count: number | null
}
/** 어디까지 읽었나 — 마지막으로 받은 줄의 (측정시각, id). 다음 쪽은 이 줄 **다음**부터다. */
export interface EnvCursor { recorded_at: string; id: string }
/** 쪽 하나를 읽는다 — `cols` 칸을, `after` 다음 줄부터(null 이면 처음부터) `limit` 행.
 *  (recorded_at, id) 오름차순이어야 한다. 전체 행 수는 첫 쪽(after === null)에서만 세면 된다. */
export type EnvPageFetcher = (cols: readonly string[], after: EnvCursor | null, limit: number) => Promise<EnvPageResult>

export type EnvReadResult =
  | { status: "ok"; rows: EnvRawRow[] }
  /** 상한을 넘는다. total 은 센 행 수(못 셌으면 null). 행은 돌려주지 않는다 — 잘린 자료를 쓰지 못하게. */
  | { status: "too_many"; total: number | null }

/** 오류가 "그 칸이 없다"면 그 칸을 뗀 목록을 돌려준다. 다른 오류면 null.
 *
 *  app/api/sensors/data 가 저장할 때 하는 것과 같은 규칙이다:
 *   · 따로 마이그레이션으로 생기는 칸(canopy_temp, env_sensors)은 그것만 뗀다.
 *   · 나머지 환경 칸은 한 마이그레이션(environment_readings.sql)에서 같이 생기므로
 *     하나가 없으면 다 없다 — 환경 칸이 하나도 안 남은 목록을 돌려준다(받을 자료가 없다). */
export function columnsAfterMissing(
  cols: readonly string[], error: { code?: string; message?: string },
): readonly string[] | null {
  // 코드로만 판정한다 — select·filter 는 Postgres 42703, 스키마 캐시는 PGRST204(lib/wq-source.ts 와 같은 코드).
  // 문구("does not exist"·"not found")까지 보면 권한 오류나 없는 테이블이 "받을 자료 없음"으로 삼켜진다.
  if (error.code !== "42703" && error.code !== "PGRST204") return null
  const msg = error.message ?? ""
  // 앞뒤가 단어 문자면 다른 칸 이름의 부분 문자열일 수 있다(air_temp ⊂ air_temp_max) — 경계를 본다.
  const named = cols.find(c => new RegExp(`(^|[^A-Za-z0-9_])${c}([^A-Za-z0-9_]|$)`, "i").test(msg))
  if (!named) return null
  const alone = named === ENV_SENSORS_COL || (ENV_LATER_KEYS as readonly string[]).includes(named)
  if (alone) return cols.filter(c => c !== named)
  return cols.filter(c => c === ENV_SENSORS_COL)
}

/** 기간의 원자료 행을 끝까지 읽는다. 상한을 넘으면 `too_many`(행 없이), 읽기 오류는 던진다.
 *
 *  자리(offset)가 아니라 **마지막으로 읽은 줄의 (측정시각, id) 다음부터** 읽는다. 읽는 사이
 *  앞쪽에 줄이 끼어들거나(통신이 돌아온 장비가 밀린 줄을 보낸다) 지워져도 자리가 밀리지 않아,
 *  처음부터 있던 줄이 빠지거나 두 번 들어가지 않는다.
 *  끝은 **빈 쪽**이다. "쪽이 덜 찼으면 끝"도 "센 수만큼 읽었으면 끝"도 쓰지 않는다 — 서버의
 *  행 상한이 쪽 크기보다 작을 수 있고, 읽는 사이 줄이 늘 수 있다. */
export async function readEnvRows(
  fetchPage: EnvPageFetcher,
  opts: { page?: number; maxRows?: number; onProgress?: (read: number, total: number | null) => void } = {},
): Promise<EnvReadResult> {
  const page = opts.page ?? ENV_CSV_PAGE
  const maxRows = opts.maxRows ?? ENV_CSV_MAX_ROWS
  let cols = ENV_CSV_COLUMNS
  const rows: EnvRawRow[] = []
  const seen = new Set<string>()
  let total: number | null = null
  let after: EnvCursor | null = null
  for (;;) {
    const res = await fetchPage(cols, after, page)
    if (res.error) {
      // 마이그레이션 전 DB — 없는 칸을 떼고 처음부터 다시 읽는다(첫 쪽에서만 일어난다).
      const next = after === null ? columnsAfterMissing(cols, res.error) : null
      if (next && next.length < cols.length) {
        if (!next.some(c => (ENV_KEYS as readonly string[]).includes(c))) return { status: "ok", rows: [] }
        cols = next
        continue
      }
      throw res.error
    }
    if (after === null && typeof res.count === "number") total = res.count
    if (total !== null && total > maxRows) return { status: "too_many", total }
    const batch = res.data ?? []
    if (batch.length === 0) break
    let fresh = 0
    for (const r of batch) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      rows.push(r)
      fresh++
    }
    // 새 줄이 하나도 없으면 서버가 "다음부터"를 지키지 않은 것이다 — 같은 쪽을 끝없이 읽지 않는다.
    if (fresh === 0) throw new Error("env csv: page did not advance")
    if (rows.length > maxRows) return { status: "too_many", total }
    const last = batch[batch.length - 1]
    after = { recorded_at: last.recorded_at, id: last.id }
    opts.onProgress?.(rows.length, total)
  }
  return { status: "ok", rows }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

/** 환경 값이 하나라도 있는 줄인가 — 수질 값만 있는 줄은 CSV 에서 뺀다. */
export function hasEnvValue(r: EnvRawRow): boolean {
  return ENV_KEYS.some(k => isNum(r[k]))
}

export interface EnvCsvLabels {
  time: string
  bed: string
  device: string
  /** 이슬점 이름과 "계산값" 표시. */
  dewPoint: string
  calc: string
  param: Record<EnvParamKey, string>
}

/** 측정시각 — KST `YYYY-MM-DD HH:mm:ss`. 초까지 적는다: 같은 분에 온 두 줄(기기 둘, 밀린 줄 재전송)이
 *  같은 시각으로 찍히지 않게. 관리자 CSV 의 formatKst(분까지)와는 따로 둔다. 한국은 일광절약시간이 없다. */
export function kstSecond(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ""
  const d = new Date(t + 9 * 3_600_000)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

const withUnit = (label: string, unit: string) => (unit ? `${label} (${unit})` : label)

/** 원자료 행 → CSV 머리와 줄. 줄 순서는 받은 그대로(측정시각 오름차순).
 *
 *  칸: 측정시각(KST) · 베드 · 기기 · 환경 13항목 · 이슬점(계산값) · [센서별 값 …]
 *   · 13항목은 DB 에 저장된 값 그대로다(반올림하지 않는다).
 *   · 이슬점은 같은 줄에 기온·습도가 둘 다 있을 때만 계산한다(소수 1자리). DB 칸이 아니다.
 *   · 한 기기에 같은 칸 센서가 2대 이상이면 13항목 칸의 값은 장비가 낸 평균이고, 센서 한 대
 *     한 대의 값(env_sensors)은 뒤에 `기온 [TH-01] (°C)` 꼴 칸으로 붙는다. 그 기간에 한 번이라도
 *     온 센서만 칸이 생기고, 그 줄에 값이 없으면 빈칸이다.
 *   · 베드에 기기가 여러 대면 줄이 기기마다 따로다(합치지 않는다) — "기기" 칸으로 가른다. */
export function envCsvTable(
  rows: EnvRawRow[],
  opts: { tankName: string; deviceNames: ReadonlyMap<string, string>; labels: EnvCsvLabels },
): { header: string[]; rows: (string | number | null)[][] } {
  const { tankName, deviceNames, labels } = opts
  const kept = rows.filter(hasEnvValue).map(r => ({ r, each: parseEnvEach(r.env_sensors) }))

  // 센서별 칸 — 항목은 ENV_PARAMS 순서, 센서는 이름순.
  const ids = new Map<EachKey, Set<string>>()
  for (const { each } of kept) {
    if (!each) continue
    for (const [k, list] of Object.entries(each) as [EachKey, { id: string; v: number }[]][]) {
      const set = ids.get(k) ?? new Set<string>()
      for (const s of list) set.add(s.id)
      ids.set(k, set)
    }
  }
  const sensorCols = ENV_PARAMS.flatMap(p => {
    const set = ids.get(p.key as EachKey)
    return set ? [...set].sort().map(id => ({ key: p.key as EachKey, id, unit: p.unit })) : []
  })

  const header = [
    labels.time, labels.bed, labels.device,
    ...ENV_PARAMS.map(p => withUnit(labels.param[p.key], p.unit)),
    `${labels.dewPoint} (°C · ${labels.calc})`,
    ...sensorCols.map(c => withUnit(`${labels.param[c.key]} [${c.id}]`, c.unit)),
  ]
  const body = kept.map(({ r, each }) => {
    const dew = isNum(r.air_temp) && isNum(r.humidity) ? dewPoint(r.air_temp, r.humidity) : null
    return [
      kstSecond(r.recorded_at),
      tankName,
      r.device_id ? (deviceNames.get(r.device_id) ?? r.device_id) : "",
      ...ENV_KEYS.map(k => (isNum(r[k]) ? r[k] as number : null)),
      dew === null ? null : Number(dew.toFixed(1)),
      ...sensorCols.map(c => each?.[c.key]?.find(s => s.id === c.id)?.v ?? null),
    ]
  })
  return { header, rows: body }
}

/** 표 → CSV 글. UTF-8 BOM·CRLF·수식 주입 방지(`=` `+` `-` `@` 로 시작하는 글자 칸 앞에 `'`)는
 *  lib/admin-readings 의 toCsv 가 한다 — 베드·기기 이름과 머리 칸 모두에 걸린다. */
export function envCsvText(table: { header: string[]; rows: (string | number | null)[][] }): string {
  return toCsv(table.header, table.rows)
}

/** `<머리말>_<베드>_<from>_<to>.csv` — 날짜는 KST. 파일 이름에 못 쓰는 글자는 `_`. */
export function envCsvFilename(prefix: string, tankName: string, fromIso: string, toIso: string): string {
  const safe = tankName.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || "bed"
  return `${prefix}_${safe}_${kstSecond(fromIso).slice(0, 10)}_${kstSecond(toIso).slice(0, 10)}.csv`
}
