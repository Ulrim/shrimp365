// 외부 자료 수집 — 키가 필요 없는 공개 API 만 쓴다(2026-12-01, 사람의 요청: 가능하면 키 발급 없이).
//
//   공휴일  Nager.Date   GET https://date.nager.at/api/v3/PublicHolidays/{year}/KR
//           응답 [{ date, localName, name, types, ... }]. 설날·추석 사흘과 대체공휴일이
//           날짜별로 따로 온다(2026-12-01 실제 응답으로 확인 — docs/plans/agri-forecast.md).
//   날씨    Open-Meteo   과거 https://archive-api.open-meteo.com/v1/archive
//                        최근·예보 https://api.open-meteo.com/v1/forecast (past_days, forecast_days)
//           daily=temperature_2m_mean,temperature_2m_min,temperature_2m_max,precipitation_sum
//           timezone=Asia/Seoul. 응답 daily.time[] 와 같은 길이의 값 배열(실제 응답으로 확인).
//           ★ Open-Meteo 무료 API 는 비상업용이다(약관 2026-12-01 확인). 상업 서비스로 쓰려면
//             유료 요금제(키)로 바꾸거나 기상청 API 로 옮긴다. 저장소의 /api/weather 도 같다.
//
// 가격·거래물량(KAMIS·aT)과 검색 관심도(네이버 데이터랩)는 키가 있어야 받는다. 키 없이
// 시작하므로 수집하지 않고, 화면에서 품목별로 표를 올린다(agri_indicator_points).
//
// 수집이 실패해도 예측과 화면은 돈다 — 마지막으로 받은 값을 쓰고, 수집 기록에 실패를 남긴다.

import type { SupabaseClient } from "@supabase/supabase-js"
import { addDays, todayInSeoul } from "./agri-forecast/weeks"

const NAGER = "https://date.nager.at/api/v3/PublicHolidays"
const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
const FORECAST = "https://api.open-meteo.com/v1/forecast"
const DAILY = "temperature_2m_mean,temperature_2m_min,temperature_2m_max,precipitation_sum"

/** 날씨를 처음 받을 때 거슬러 올라갈 날 수(약 2년 — 계절 모델이 104주를 쓴다). */
const WEATHER_BACKFILL_DAYS = 730
/** 과거 자료(archive)는 며칠 늦게 올라온다. 그 사이는 예보 API 의 past_days 로 채운다. */
const ARCHIVE_LAG_DAYS = 6

export interface CollectResult { job: string; target: string | null; ok: boolean; rows: number; message: string | null }

async function fetchJson(url: string, tries = 3): Promise<unknown> {
  let last: unknown = null
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000), cache: "no-store" })
      if (res.ok) return await res.json()
      last = new Error(`HTTP ${res.status}`)
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break   // 다시 해도 같다
    } catch (e) {
      last = e
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** i))
  }
  throw last instanceof Error ? last : new Error(String(last))
}

async function log(db: SupabaseClient, r: CollectResult) {
  await db.from("ext_collect_log").insert({ job: r.job, target: r.target, ok: r.ok, rows: r.rows, message: r.message?.slice(0, 500) ?? null })
}

// ── 공휴일 ───────────────────────────────────────────────────────────────

interface NagerHoliday { date: string; localName: string; name: string }

/** 명절 주간 표시 — 공휴일 이름에서 정한다. */
export function seasonTag(h: Pick<NagerHoliday, "localName" | "name">): string | null {
  if (/설날|Lunar New Year/i.test(`${h.localName} ${h.name}`)) return "seollal"
  if (/추석|Chuseok/i.test(`${h.localName} ${h.name}`)) return "chuseok"
  return null
}

export function parseNager(body: unknown): NagerHoliday[] {
  if (!Array.isArray(body)) throw new Error("unexpected holiday response")
  return body.filter((h): h is NagerHoliday =>
    !!h && typeof h.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.date) && typeof h.localName === "string")
}

export async function collectHolidays(db: SupabaseClient, today = todayInSeoul()): Promise<CollectResult[]> {
  const year = Number(today.slice(0, 4))
  const results: CollectResult[] = []
  for (const y of [year - 2, year - 1, year, year + 1]) {
    const target = String(y)
    try {
      const holidays = parseNager(await fetchJson(`${NAGER}/${y}/KR`))
      // 같은 날 공휴일이 둘이면(어린이날·부처님오신날) 이름을 잇는다.
      const byDate = new Map<string, { name: string; tag: string | null }>()
      for (const h of holidays) {
        const cur = byDate.get(h.date)
        byDate.set(h.date, cur ? { name: `${cur.name}·${h.localName}`, tag: cur.tag ?? seasonTag(h) } : { name: h.localName, tag: seasonTag(h) })
      }
      const rows = [...byDate.entries()].map(([date, v]) => ({
        date, is_holiday: true, holiday_name: v.name.slice(0, 60), season_tag: v.tag, source: "nager.date",
        fetched_at: new Date().toISOString(),
      }))
      if (rows.length) {
        const { error } = await db.from("ext_calendar").upsert(rows, { onConflict: "date" })
        if (error) throw error
      }
      results.push({ job: "holidays", target, ok: true, rows: rows.length, message: null })
    } catch (e) {
      results.push({ job: "holidays", target, ok: false, rows: 0, message: e instanceof Error ? e.message : String(e) })
    }
  }
  for (const r of results) await log(db, r)
  return results
}

// ── 날씨 ─────────────────────────────────────────────────────────────────

interface OpenMeteoDaily {
  daily?: {
    time?: string[]
    temperature_2m_mean?: (number | null)[]
    temperature_2m_min?: (number | null)[]
    temperature_2m_max?: (number | null)[]
    precipitation_sum?: (number | null)[]
  }
}

export function parseOpenMeteo(body: unknown, region: string) {
  const d = (body as OpenMeteoDaily)?.daily
  if (!d || !Array.isArray(d.time)) throw new Error("unexpected weather response")
  const at = (a: (number | null)[] | undefined, i: number) => {
    const v = a?.[i]
    return typeof v === "number" && Number.isFinite(v) ? v : null
  }
  return d.time.map((date, i) => ({
    region, date, tavg: at(d.temperature_2m_mean, i), tmin: at(d.temperature_2m_min, i),
    tmax: at(d.temperature_2m_max, i), rain: at(d.precipitation_sum, i),
    source: "open-meteo", fetched_at: new Date().toISOString(),
  })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date))
}

export async function collectWeather(db: SupabaseClient, regions: string[], today = todayInSeoul()): Promise<CollectResult[]> {
  const results: CollectResult[] = []
  for (const region of regions) {
    const [lat, lon] = region.split(",")
    try {
      const { data: last } = await db.from("ext_weather_daily").select("date")
        .eq("region", region).eq("source", "open-meteo").lte("date", addDays(today, -ARCHIVE_LAG_DAYS))
        .order("date", { ascending: false }).limit(1).maybeSingle()
      const archiveEnd = addDays(today, -ARCHIVE_LAG_DAYS)
      // 저장된 최근 값은 예보 API 에서 온 것일 수 있다. 마지막 2주는 매번 과거 자료(archive)로
      // 다시 받아 덮는다 — 그래야 예보값이 확정값으로 바뀐다.
      const refreshFrom = addDays(archiveEnd, -14)
      const nextDay = last?.date ? addDays(String(last.date), 1) : addDays(today, -WEATHER_BACKFILL_DAYS)
      const archiveStart = nextDay < refreshFrom ? nextDay : refreshFrom
      let rows: ReturnType<typeof parseOpenMeteo> = []
      if (archiveStart <= archiveEnd) {
        const q = new URLSearchParams({ latitude: lat, longitude: lon, start_date: archiveStart, end_date: archiveEnd, daily: DAILY, timezone: "Asia/Seoul" })
        rows = rows.concat(parseOpenMeteo(await fetchJson(`${ARCHIVE}?${q}`), region))
      }
      // 최근 며칠과 앞으로 16일 — 예보 값은 나중에 과거 자료가 오면 덮인다.
      const q2 = new URLSearchParams({ latitude: lat, longitude: lon, daily: DAILY, timezone: "Asia/Seoul", past_days: String(ARCHIVE_LAG_DAYS + 2), forecast_days: "16" })
      const recent = parseOpenMeteo(await fetchJson(`${FORECAST}?${q2}`), region)
      const archived = new Set(rows.map((r) => r.date))
      rows = rows.concat(recent.filter((r) => !archived.has(r.date) && r.date > archiveEnd))
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from("ext_weather_daily").upsert(rows.slice(i, i + 500), { onConflict: "region,date,source" })
        if (error) throw error
      }
      results.push({ job: "weather", target: region, ok: true, rows: rows.length, message: null })
    } catch (e) {
      results.push({ job: "weather", target: region, ok: false, rows: 0, message: e instanceof Error ? e.message : String(e) })
    }
  }
  for (const r of results) await log(db, r)
  return results
}
