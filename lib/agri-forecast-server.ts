// 수요 예측 — 서버 쪽 자료 읽기·예측 실행·저장. API 라우트와 배치가 함께 쓴다.
//
// 엔진(lib/agri-forecast/*)은 DB 를 모른다. 여기서 발주·외부 지표·베드를 읽어
// 엔진에 넣고, 결과를 agri_forecast_runs / agri_forecasts 에 남긴다.
//
// 넘겨받는 Supabase 클라이언트가 권한을 정한다.
//   · 화면에서 부르는 API — 로그인 사용자 세션(RLS 적용, 자기 농장만)
//   · 배치(cron)          — 서비스 롤(모든 농장)

import { createServerClient } from "@supabase/ssr"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { NextRequest } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { FORECAST_CONFIG } from "@/lib/agri-forecast/config"
import { runForecast } from "@/lib/agri-forecast/engine"
import { gapByWeek, supplyByWeek } from "@/lib/agri-forecast/supply"
import type {
  ExternalWeek, ForecastResult, GapWeek, ProductKind, SupplyBed, SupplyWeek,
} from "@/lib/agri-forecast/types"
import { addDays, addWeeks, todayInSeoul, weekStart, weeksBetween } from "@/lib/agri-forecast/weeks"

// ── 인증 ─────────────────────────────────────────────────────────────────

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** 로그인 사용자 세션의 클라이언트. 로그인하지 않았으면 401. */
export async function userClient(req: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => req.cookies.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new HttpError(401, "로그인이 필요합니다.")
  return { supabase: supabase as unknown as SupabaseClient, user }
}

/** 배치 인증 — MRV 배치와 같다(Vercel Cron 의 Authorization: Bearer <CRON_SECRET>). */
export function authorizeCron(req: NextRequest): void {
  const secret = process.env.CRON_SECRET
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured; agri jobs are disabled")
  const header = req.headers.get("authorization") ?? ""
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : ""
  const a = Buffer.from(bearer)
  const b = Buffer.from(secret)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new HttpError(401, "invalid or missing cron credentials")
  }
}

/** 테이블이 아직 없을 때(agri_forecast.sql 미실행)의 오류인가. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === "42P01" || error.code === "PGRST205"
    || /(does not exist|schema cache|Could not find the table)/i.test(error.message ?? "")
}

export const MIGRATION_HINT = "supabase/migrations/agri_forecast.sql 을 Supabase SQL Editor 에서 실행하세요."

// ── 자료 모양 ────────────────────────────────────────────────────────────

export interface ProductRow {
  id: string
  farm_id: string
  name: string
  kind: ProductKind
  unit: string
  external_item_code: string | null
  search_keywords: string[]
  bed_yield: number | null
  cycle_days: number | null
  active: boolean
  created_at: string
}

export interface ForecastView {
  product: ProductRow & { bed_ids: string[] }
  result: ForecastResult
  runAt: string | null
  runId: string | null
  supply: SupplyWeek[]
  gap: GapWeek[]
  /** 외부 지표 추세(작은 차트) — 최근 26주와 예측 4주 */
  indicators: {
    weeks: string[]
    wholesalePrice: (number | null)[]
    volume: (number | null)[]
    searchRatio: (number | null)[]
    tavg: (number | null)[]
    holiday: (string | null)[]
  }
  /** 마지막 수집 시각과 결과 — 외부 자료가 낡았는지 화면이 알린다 */
  collected: { job: string; at: string; ok: boolean; message: string | null }[]
  /** 품목별로 올린 지표의 마지막 날짜 */
  uploads: { indicator: string; last: string; count: number }[]
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export function toProduct(r: Record<string, unknown>): ProductRow {
  return {
    id: String(r.id), farm_id: String(r.farm_id), name: String(r.name),
    kind: r.kind === "kit" ? "kit" : "crop", unit: String(r.unit ?? "개"),
    external_item_code: (r.external_item_code as string | null) ?? null,
    search_keywords: Array.isArray(r.search_keywords) ? (r.search_keywords as string[]) : [],
    bed_yield: num(r.bed_yield), cycle_days: num(r.cycle_days),
    active: r.active !== false, created_at: String(r.created_at ?? ""),
  }
}

/** 농장 좌표를 날씨 지역 열쇠로 — 0.1도 반올림. 좌표가 없으면 null. */
export function regionOf(lat: number | null | undefined, lon: number | null | undefined): string | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return `${lat.toFixed(1)},${lon.toFixed(1)}`
}

// ── 1000행 넘게 읽기 ─────────────────────────────────────────────────────

/** PostgREST 는 한 번에 최대 1000행을 준다(lib/db.ts 참고). 넘으면 잘린 채로 조용히 온다 —
 *  발주 이력이 잘리면 최근 주가 0 이 되어 예측이 틀린다. 1000행씩 끝까지 읽는다.
 *  build 는 정렬까지 건 질의를 돌려줘야 한다(쪽마다 순서가 같아야 한다). */
const PAGE = 1000
async function fetchAll<T>(build: () => { range(from: number, to: number): PromiseLike<{ data: unknown; error: unknown }> }): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** 품목의 발주 전부(날짜순). */
export async function loadOrders(db: SupabaseClient, productId: string) {
  const rows = await fetchAll<{ ordered_at: string; quantity: number | string }>(() =>
    db.from("agri_orders").select("ordered_at,quantity").eq("product_id", productId)
      .order("ordered_at").order("id"))
  return rows.map((o) => ({ date: String(o.ordered_at), quantity: Number(o.quantity) }))
}

// ── 외부 지표를 주 단위로 ────────────────────────────────────────────────

interface DailyRow { date: string }

function groupByWeek<T extends DailyRow>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const w = weekStart(r.date)
    const list = out.get(w)
    if (list) list.push(r); else out.set(w, [r])
  }
  return out
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null)

/** 품목 하나의 주별 외부 지표(from ~ to 주). 없는 자료는 null 로 둔다. */
export async function loadExternal(
  db: SupabaseClient, product: ProductRow, region: string | null, from: string, to: string,
): Promise<ExternalWeek[]> {
  const fromDay = weekStart(from)
  const toDay = addDays(weekStart(to), 6)

  // 날씨는 3년이면 1000일을 넘는다 — 모두 끝까지 읽는다.
  const [calRows, weatherRows, pts, marketRows, searchRows] = await Promise.all([
    fetchAll<{ date: string; is_holiday: boolean; holiday_name: string | null }>(() =>
      db.from("ext_calendar").select("date,is_holiday,holiday_name").gte("date", fromDay).lte("date", toDay).order("date")),
    region
      ? fetchAll<{ date: string; tavg: number | null; rain: number | null }>(() =>
          db.from("ext_weather_daily").select("date,tavg,rain").eq("region", region)
            .gte("date", fromDay).lte("date", toDay).order("date").order("source"))
      : Promise.resolve([]),
    fetchAll<{ indicator: string; date: string; value: number }>(() =>
      db.from("agri_indicator_points").select("indicator,date,value").eq("product_id", product.id)
        .gte("date", fromDay).lte("date", toDay).order("date").order("indicator")),
    product.external_item_code
      ? fetchAll<{ date: string; wholesale_price: number | null; volume: number | null }>(() =>
          db.from("ext_market_daily").select("date,wholesale_price,volume").eq("item_code", product.external_item_code!)
            .gte("date", fromDay).lte("date", toDay).order("date").order("source"))
      : Promise.resolve([]),
    product.search_keywords.length
      ? fetchAll<{ keyword: string; week_start: string; ratio: number }>(() =>
          db.from("ext_search_trend").select("keyword,week_start,ratio").in("keyword", product.search_keywords)
            .gte("week_start", fromDay).lte("week_start", toDay).order("week_start").order("keyword"))
      : Promise.resolve([]),
  ])

  const calWeeks = groupByWeek(calRows)
  const weatherWeeks = groupByWeek(weatherRows)
  const marketWeeks = groupByWeek(marketRows)

  const pick = (indicator: string) => groupByWeek(pts.filter((p) => p.indicator === indicator))
  const upPrice = pick("wholesale_price")
  const upVolume = pick("volume")
  const upSearch = pick("search")

  return weeksBetween(fromDay, toDay).map((week) => {
    const days = calWeeks.get(week) ?? []
    const hol = days.find((d) => d.is_holiday)
    const wx = weatherWeeks.get(week) ?? []
    const tavgs = wx.map((d) => num(d.tavg)).filter((v): v is number => v != null)
    const rains = wx.map((d) => num(d.rain)).filter((v): v is number => v != null)
    // 올린 값이 있으면 그것, 없으면 API 로 받은 값
    const price = avg((upPrice.get(week) ?? []).map((p) => Number(p.value)))
      ?? avg((marketWeeks.get(week) ?? []).map((m) => num(m.wholesale_price)).filter((v): v is number => v != null))
    const volUp = (upVolume.get(week) ?? []).map((p) => Number(p.value))
    const volMk = (marketWeeks.get(week) ?? []).map((m) => num(m.volume)).filter((v): v is number => v != null)
    const volume = volUp.length ? volUp.reduce((s, v) => s + v, 0) : volMk.length ? volMk.reduce((s, v) => s + v, 0) : null
    const searchUp = avg((upSearch.get(week) ?? []).map((p) => Number(p.value)))
    const searchApi = avg(searchRows.filter((r) => r.week_start === week).map((r) => Number(r.ratio)))
    return {
      week,
      holiday: Boolean(hol),
      holidayName: hol?.holiday_name ?? null,
      wholesalePrice: price,
      volume,
      tavg: tavgs.length ? Math.round(avg(tavgs)! * 10) / 10 : null,
      rainDays: rains.length ? rains.filter((r) => r >= 1).length : null,
      searchRatio: searchUp ?? searchApi,
    }
  })
}

// ── 예측 실행 ────────────────────────────────────────────────────────────

async function farmRegion(db: SupabaseClient, farmId: string): Promise<string | null> {
  const { data } = await db.from("farms").select("latitude,longitude").eq("id", farmId).maybeSingle()
  return regionOf(num(data?.latitude), num(data?.longitude))
}

/** 품목 하나를 예측하고 저장한다. 저장한 run id 를 돌려준다. */
export async function runAndStore(
  db: SupabaseClient, product: ProductRow, trigger: "cron" | "manual", today = todayInSeoul(),
): Promise<{ runId: string | null; result: ForecastResult }> {
  const orders = await loadOrders(db, product.id)

  const region = await farmRegion(db, product.farm_id)
  const first = orders[0]?.date ?? addWeeks(today, -FORECAST_CONFIG.historyWeeksShown)
  const external = await loadExternal(db, product, region, first, addWeeks(today, FORECAST_CONFIG.horizonWeeks + 1))

  let result: ForecastResult
  try {
    result = runForecast({ orders, today, external })
  } catch (e) {
    await db.from("agri_forecast_runs").insert({
      farm_id: product.farm_id, product_id: product.id, tier: "insufficient", model: null,
      horizon_weeks: FORECAST_CONFIG.horizonWeeks, train_weeks: 0, status: "error", trigger,
      params: { error: e instanceof Error ? e.message : String(e) },
    })
    throw e
  }

  const { data: run, error: runError } = await db.from("agri_forecast_runs").insert({
    farm_id: product.farm_id, product_id: product.id,
    tier: result.tier, model: result.model, horizon_weeks: FORECAST_CONFIG.horizonWeeks,
    train_weeks: result.historyWeeks, mape: result.score?.mape ?? null, mae: result.score?.mae ?? null,
    status: result.tier === "insufficient" ? "insufficient" : "ok", trigger,
    params: {
      candidates: result.candidates, fellBackToBaseline: result.fellBackToBaseline,
      emptyWeeks: result.emptyWeeks, recentAverage: result.recentAverage,
      firstForecastWeek: result.firstForecastWeek, drivers: result.drivers, today,
    },
  }).select("id").single()
  if (runError) throw runError

  if (result.forecast.length) {
    const { error: fcError } = await db.from("agri_forecasts").insert(result.forecast.map((f) => ({
      run_id: run.id, week_start: f.week, yhat: f.yhat, yhat_lower: f.lower, yhat_upper: f.upper,
      drivers: result.drivers,
    })))
    if (fcError) throw fcError
  }
  return { runId: run.id as string, result }
}

/** 화면에 줄 것 — 최신 예측(발주가 그 뒤로 바뀌었으면 새로 계산), 공급, 외부 지표, 수집 상태. */
export async function forecastView(
  db: SupabaseClient, product: ProductRow & { bed_ids: string[] },
  options: { canWrite: boolean; light?: boolean },
): Promise<ForecastView> {
  const today = todayInSeoul()
  const [{ data: lastRun }, { data: lastOrder }] = await Promise.all([
    db.from("agri_forecast_runs").select("id,run_at,status").eq("product_id", product.id)
      .neq("status", "error").order("run_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("agri_orders").select("created_at").eq("product_id", product.id)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ])

  // 저장된 예측이 없거나, 그 뒤에 발주가 들어왔거나, 주가 바뀌었으면 다시 계산한다.
  // (발주를 지우면 created_at 으로는 알 수 없다 — 발주 API 가 지운 뒤 다시 계산한다.)
  const stale = !lastRun
    || (lastOrder?.created_at && lastOrder.created_at > lastRun.run_at)
    || weekStart(todayInSeoul(new Date(lastRun.run_at))) !== weekStart(today)

  let runId: string | null = lastRun?.id ?? null
  let runAt: string | null = lastRun?.run_at ?? null
  let result: ForecastResult | null = null

  if (stale && options.canWrite) {
    const fresh = await runAndStore(db, product, "manual", today)
    runId = fresh.runId
    runAt = new Date().toISOString()
    result = fresh.result
  }
  if (!result) {
    // 열람자(쓰기 불가)이거나 저장본이 최신이면 — 같은 입력이므로 계산 결과는 같다.
    // 화면의 이력·외부 지표를 채우려고 저장하지 않고 한 번 더 돈다.
    const orders = await loadOrders(db, product.id)
    const region = await farmRegion(db, product.farm_id)
    const first = orders[0]?.date ?? addWeeks(today, -FORECAST_CONFIG.historyWeeksShown)
    const external = await loadExternal(db, product, region, first, addWeeks(today, FORECAST_CONFIG.horizonWeeks + 1))
    result = runForecast({ orders, today, external })
  }

  // 공급 — 품목에 연결한 베드의 정식일·수확 예정일과 최근 센서 이상
  const futureWeeks = Array.from({ length: FORECAST_CONFIG.horizonWeeks }, (_, i) => addWeeks(result!.firstForecastWeek, i))
  let beds: SupplyBed[] = []
  if (product.kind === "crop" && product.bed_ids.length) {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const [{ data: tanks }, { data: alerts }] = await Promise.all([
      db.from("tanks").select("id,name,stocking_date,harvest_date").in("id", product.bed_ids),
      db.from("alerts").select("tank_id,message,type,created_at").in("tank_id", product.bed_ids)
        .eq("resolved", false).in("type", ["danger", "warning"]).gte("created_at", since)
        .order("created_at", { ascending: false }),
    ])
    const anomalyOf = new Map<string, string>()
    for (const a of (alerts ?? []) as { tank_id: string; message: string }[]) {
      if (!anomalyOf.has(a.tank_id)) anomalyOf.set(a.tank_id, a.message)
    }
    beds = ((tanks ?? []) as { id: string; name: string; stocking_date: string | null; harvest_date: string | null }[])
      .map((t) => ({
        id: t.id, name: t.name,
        plantedOn: t.stocking_date ? String(t.stocking_date).slice(0, 10) : null,
        harvestOn: t.harvest_date ? String(t.harvest_date).slice(0, 10) : null,
        anomaly: anomalyOf.get(t.id) ?? null,
      }))
  }
  const supply = supplyByWeek({ kind: product.kind, weeks: futureWeeks, beds, bedYield: product.bed_yield, cycleDays: product.cycle_days })
  const gap = gapByWeek(product.kind, result.forecast, supply, futureWeeks)

  // 요약(홈 카드·어드바이저)에는 외부 지표 차트·수집 기록이 필요 없다 — 읽지 않는다.
  if (options.light) {
    return {
      product, result, runAt, runId, supply, gap,
      indicators: { weeks: [], wholesalePrice: [], volume: [], searchRatio: [], tavg: [], holiday: [] },
      collected: [], uploads: [],
    }
  }

  // 외부 지표 작은 차트 — 최근 26주 + 예측 4주
  const indFrom = addWeeks(result.firstForecastWeek, -FORECAST_CONFIG.historyWeeksShown)
  const indTo = addWeeks(result.firstForecastWeek, FORECAST_CONFIG.horizonWeeks - 1)
  const region = await farmRegion(db, product.farm_id)
  const ext = await loadExternal(db, product, region, indFrom, indTo)

  const [{ data: logs }, ...uploadCounts] = await Promise.all([
    db.from("ext_collect_log").select("job,started_at,ok,message").order("started_at", { ascending: false }).limit(20),
    // 지표마다 개수와 마지막 날짜 — 행을 다 읽지 않는다.
    ...(["wholesale_price", "retail_price", "volume", "search"] as const).map(async (indicator) => {
      const { data, count } = await db.from("agri_indicator_points").select("date", { count: "exact" })
        .eq("product_id", product.id).eq("indicator", indicator).order("date", { ascending: false }).limit(1)
      return { indicator, last: (data?.[0] as { date?: string } | undefined)?.date ?? null, count: count ?? 0 }
    }),
  ])
  const collected: ForecastView["collected"] = []
  for (const l of (logs ?? []) as { job: string; started_at: string; ok: boolean; message: string | null }[]) {
    if (!collected.some((c) => c.job === l.job)) collected.push({ job: l.job, at: l.started_at, ok: l.ok, message: l.message })
  }
  const uploads = uploadCounts.filter((u) => u.count > 0 && u.last)
    .map((u) => ({ indicator: u.indicator, last: String(u.last), count: u.count }))

  return {
    product, result, runAt, runId, supply, gap,
    indicators: {
      weeks: ext.map((e) => e.week),
      wholesalePrice: ext.map((e) => e.wholesalePrice),
      volume: ext.map((e) => e.volume),
      searchRatio: ext.map((e) => e.searchRatio),
      tavg: ext.map((e) => e.tavg),
      holiday: ext.map((e) => (e.holiday ? e.holidayName : null)),
    },
    collected,
    uploads,
  }
}

/** 품목 목록(연결한 베드 id 포함). */
export async function listProducts(db: SupabaseClient, farmId?: string) {
  let q = db.from("agri_products").select("*, agri_product_beds(tank_id)").order("created_at")
  if (farmId) q = q.eq("farm_id", farmId)
  const { data, error } = await q
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...toProduct(r),
    bed_ids: ((r.agri_product_beds as { tank_id: string }[] | null) ?? []).map((b) => b.tank_id),
  }))
}

// ── 라우트 공통 ──────────────────────────────────────────────────────────

/** 라우트 본문을 감싼다 — HttpError 는 그 상태로, 테이블이 없으면 503 과 안내로. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status })
    const err = e as { code?: string; message?: string }
    if (isMissingTable(err)) {
      return Response.json({ error: "수요 예측 테이블이 아직 없습니다.", hint: MIGRATION_HINT, setup: true }, { status: 503 })
    }
    console.error("[agri-forecast]", e)
    return Response.json({ error: "요청을 처리하지 못했습니다." }, { status: 500 })
  }
}

/** JSON 본문 — 크기를 제한한다(CSV 5천 행 정도). */
export async function readJson(req: Request, maxBytes = 2_000_000): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") ?? 0)
  if (length > maxBytes) throw new HttpError(413, "요청이 너무 큽니다.")
  const text = await req.text()
  if (text.length > maxBytes) throw new HttpError(413, "요청이 너무 큽니다.")
  try {
    const body = JSON.parse(text)
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error()
    return body as Record<string, unknown>
  } catch {
    throw new HttpError(400, "요청 형식이 올바르지 않습니다.")
  }
}

/** 품목 하나(내가 볼 수 있는 것). 없으면 404. */
export async function getProduct(db: SupabaseClient, productId: unknown) {
  if (typeof productId !== "string" || !/^[0-9a-f-]{36}$/i.test(productId)) throw new HttpError(400, "품목을 고르세요.")
  const list = await listProductsById(db, productId)
  if (!list) throw new HttpError(404, "품목을 찾을 수 없습니다.")
  return list
}

async function listProductsById(db: SupabaseClient, id: string) {
  const { data, error } = await db.from("agri_products").select("*, agri_product_beds(tank_id)").eq("id", id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const r = data as Record<string, unknown>
  return {
    ...toProduct(r),
    bed_ids: ((r.agri_product_beds as { tank_id: string }[] | null) ?? []).map((b) => b.tank_id),
  }
}

/** 이 사용자가 이 농장의 소유자인가(쓰기 권한). 열람자는 읽기만 한다. */
export async function ownsFarm(db: SupabaseClient, userId: string, farmId: string): Promise<boolean> {
  const { data } = await db.from("farms").select("id").eq("id", farmId).eq("user_id", userId).maybeSingle()
  return Boolean(data)
}
