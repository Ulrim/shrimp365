// 수요 예측 화면의 API 호출과 표시용 도우미 — /api/agri/** 를 쿠키 세션으로 부른다.
//
// 응답 모양은 서버(lib/agri-forecast-server.ts·app/api/agri/**)가 정한다. 여기서는 type 만
// 가져온다(import type — 서버 코드가 번들에 들어오지 않는다). 오류는 `{ error, hint?, setup? }`
// 이고, 503 + setup:true 는 "DB 마이그레이션 전" — 화면이 고장이 아니라 준비 중으로 보여 준다.
import type { ForecastView, ProductRow } from "@/lib/agri-forecast-server"
import type { ForecastTier, ForecastWeek, GapWeek, Driver, ModelName, ProductKind } from "@/lib/agri-forecast/types"
import type { CleanOrder, OrderError } from "@/lib/agri-orders"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import { addDays } from "@/lib/agri-forecast/weeks"

export type Product = ProductRow & { bed_ids: string[] }
export type ProductView = ForecastView & { canWrite: boolean }

export interface OrderRow {
  id: string
  farm_id: string
  product_id: string
  ordered_at: string
  quantity: number
  unit_price: number | null
  channel: string | null
  customer_type: string | null
  source: string | null
  external_ref: string | null
  note: string | null
  created_at: string
}

/** GET /api/agri/forecast (품목 없이) — 홈 카드용 요약 한 줄. */
export interface ForecastSummary {
  product: { id: string; name: string; kind: ProductKind; unit: string }
  tier: ForecastTier
  model: ModelName | null
  mape: number | null
  historyWeeks: number
  recentAverage: number | null
  lastActual: number | null
  next: ForecastWeek | null
  forecast: ForecastWeek[]
  gap: GapWeek[]
  drivers: Driver[]
  runAt: string | null
}

export type ImportRowResult =
  | { row: number; status: "ok"; order: CleanOrder }
  | { row: number; status: "error"; errors: OrderError[] }
  | { row: number; status: "duplicate"; order: CleanOrder }

export interface OrderImportPreview {
  dryRun: true
  summary: { total: number; ok: number; errors: number; duplicates: number }
  rows: ImportRowResult[]
}
export interface OrderImportDone {
  dryRun: false
  summary: { total: number; ok: number; errors: number; duplicates: number; inserted: number }
}
export interface IndicatorImportResult {
  dryRun: boolean
  summary: { total: number; ok: number; errors: number; first: string | null; last: string | null }
}

export class AgriApiError extends Error {
  constructor(public status: number, message: string, public setup = false, public hint?: string) { super(message) }
}

/** /api/agri/** 호출. 실패하면 AgriApiError(서버 문구 그대로, 없으면 빈 문자열). */
export async function agriApi<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  let res: Response
  try {
    res = await fetch(`/api/agri${path}`, {
      cache: "no-store",
      ...rest,
      headers: json !== undefined ? { "Content-Type": "application/json", ...(rest.headers ?? {}) } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    })
  } catch {
    throw new AgriApiError(0, "")
  }
  const body = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) {
    throw new AgriApiError(
      res.status,
      typeof body.error === "string" ? body.error : "",
      body.setup === true,
      typeof body.hint === "string" ? body.hint : undefined,
    )
  }
  return body as T
}

/** 사용자에게 보여 줄 오류 문구 — 서버 문구(한국어)가 있으면 그것, 없으면 사전의 일반 문구. */
export function errorText(e: unknown, f: AgriForecastDict): string {
  return e instanceof AgriApiError && e.message ? e.message : f.genericError
}

// ── 표시 도우미 ─────────────────────────────────────────────────────────

/** `{{key}}` 자리표시자 채우기. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{{${k}}}`))
}

export function intlLocale(locale: string): string {
  return locale === "ko" ? "ko-KR" : locale === "vi" ? "vi-VN" : locale === "id" ? "id-ID" : "en-US"
}

/** 수량 — 정수면 정수, 아니면 소수 한 자리까지. */
export function fmtQty(n: number | null | undefined, locale: string): string {
  if (n == null || !Number.isFinite(n)) return "–"
  return n.toLocaleString(intlLocale(locale), { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 })
}

/** 주 월요일 → "12/7–12/13". */
export function weekRange(week: string): string {
  const end = addDays(week, 6)
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
  return `${md(week)}–${md(end)}`
}

/** 주 월요일 → "12/7" (차트 눈금). */
export function weekShort(week: string): string {
  return `${Number(week.slice(5, 7))}/${Number(week.slice(8, 10))}`
}

/** ISO 시각 → 현지 날짜·시각 짧게. */
export function fmtTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return "–"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "–"
  return d.toLocaleString(intlLocale(locale), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

/** 요인 하나를 문구로. 값의 단위는 요인마다 다르다(types.ts Driver 주석). */
export function driverText(d: Driver, f: AgriForecastDict, locale: string, unit: string): string {
  const t = f.driver
  const num = typeof d.value === "number" && Number.isFinite(d.value) ? d.value : null
  const qty = (v: number) => `${fmtQty(Math.abs(v), locale)}${unit}`
  const pctDir = (dict: { up: string; down: string; flat: string }) => {
    // 가격·거래량·검색은 값(변화율 %)의 부호로 문구를 고른다 — direction 은 "수요에 미치는 쪽"이라
    // 지표 자체가 오르고 내린 것과 다를 수 있다(모델 요인). 그 방향은 아이콘과 effect 로 따로 보인다.
    if (num == null || Math.abs(num) < 0.5) return dict.flat
    return fill(num > 0 ? dict.up : dict.down, { n: fmtQty(Math.abs(num), locale) })
  }
  switch (d.code) {
    case "level": return num == null ? t.recentNone : fill(t.level, { n: qty(num) })
    case "lag": return num == null ? t.recentNone : fill(t.lag, { n: qty(num) })
    case "trend":
    case "season": {
      const dict = d.code === "trend" ? t.trend : t.season
      if (num == null || d.direction === "flat") return dict.flat
      return fill(num > 0 ? dict.up : dict.down, { n: qty(num) })
    }
    case "price": return pctDir(t.price)
    case "volume": return pctDir(t.volume)
    case "search": return pctDir(t.search)
    case "holiday": return typeof d.value === "string" && d.value ? fill(t.holiday, { name: d.value }) : t.holidayNone
    case "weather": return num == null ? t.weatherNone : fill(t.weather, { n: num.toFixed(1) })
  }
}

/** 권고 코드 → 문구. 키트·작물 구분은 서버가 코드로 이미 했다(produce 는 키트만). */
export function adviceText(g: GapWeek, f: AgriForecastDict, locale: string, unit: string): string {
  const n = g.advice === "produce" ? g.demand : g.gap
  return fill(f.advice[g.advice], { n: fmtQty(n == null ? null : Math.abs(n), locale), unit })
}
