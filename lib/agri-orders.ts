// 발주 입력·CSV 가져오기의 검사 — 화면과 API 가 같은 규칙을 쓴다. 순수 함수만 둔다.
//
// CSV 는 화면에서 읽어 열을 맞춘 뒤 행 목록으로 보낸다. 서버는 이 파일의 규칙으로
// 다시 검사한다 — 화면 검사는 편의이고 서버 검사가 진짜다.

import { isValidDate } from "./agri-forecast/weeks"

export const ORDER_LIMITS = {
  /** 한 번에 가져올 수 있는 행 수 */
  maxImportRows: 5000,
  quantityMax: 1_000_000,
  priceMax: 100_000_000,
  textMax: { channel: 40, customer_type: 40, note: 500, external_ref: 80 },
} as const

/** 화면·CSV 에서 받은 발주 한 줄. 문자열이어도 된다 — normalizeOrder 가 고친다. */
export interface OrderInput {
  product_id?: unknown
  ordered_at?: unknown
  quantity?: unknown
  unit_price?: unknown
  channel?: unknown
  customer_type?: unknown
  external_ref?: unknown
  note?: unknown
}

export interface CleanOrder {
  product_id: string
  ordered_at: string
  quantity: number
  unit_price: number | null
  channel: string | null
  customer_type: string | null
  external_ref: string | null
  note: string | null
}

export type OrderError = "product" | "date" | "quantity" | "price" | "future"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** '2026.11.02', '2026/11/2', '2026-11-02 13:05:00', '20261102' → '2026-11-02'. 못 읽으면 null. */
export function normalizeDate(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null
  const s = String(raw).trim()
  // 시간대가 붙은 시각(2026-11-29T20:00:00Z, +00:00)은 한국 날짜로 옮긴다.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const t = Date.parse(s)
    if (Number.isFinite(t)) return new Date(t + 9 * 3_600_000).toISOString().slice(0, 10)
  }
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T].*)?\.?$/.exec(s)
  if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (!m) return null
  const d = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`
  return isValidDate(d) ? d : null
}

/** '1,200', ' 3 ', '3개', '₩12,000' → 숫자. 못 읽으면 null. */
export function normalizeNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null
  if (typeof raw !== "string") return null
  const s = raw.replace(/[,\s₩원]/g, "").replace(/(개|kg|단|ea|EA)$/, "")
  if (s === "" || !/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function text(raw: unknown, max: number): string | null {
  if (raw == null) return null
  const s = String(raw).replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  return s ? s.slice(0, max) : null
}

/** 발주 한 줄을 검사하고 고친다. today 보다 뒤의 날짜는 받지 않는다(예약 주문은 발주일로 적는다). */
export function normalizeOrder(input: OrderInput, today: string):
  { ok: true; order: CleanOrder } | { ok: false; errors: OrderError[] } {
  const errors: OrderError[] = []
  const product = typeof input.product_id === "string" && UUID.test(input.product_id) ? input.product_id : null
  if (!product) errors.push("product")
  const date = normalizeDate(input.ordered_at)
  if (!date) errors.push("date")
  else if (date > today) errors.push("future")
  const qty = normalizeNumber(input.quantity)
  if (qty == null || qty <= 0 || qty > ORDER_LIMITS.quantityMax) errors.push("quantity")
  const priceRaw = input.unit_price
  const price = priceRaw == null || priceRaw === "" ? null : normalizeNumber(priceRaw)
  if (priceRaw != null && priceRaw !== "" && (price == null || price < 0 || price > ORDER_LIMITS.priceMax)) {
    errors.push("price")
  }
  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    order: {
      product_id: product!, ordered_at: date!, quantity: qty!, unit_price: price,
      channel: text(input.channel, ORDER_LIMITS.textMax.channel),
      customer_type: text(input.customer_type, ORDER_LIMITS.textMax.customer_type),
      external_ref: text(input.external_ref, ORDER_LIMITS.textMax.external_ref),
      note: text(input.note, ORDER_LIMITS.textMax.note),
    },
  }
}

/** 같은 발주로 볼 열쇠 — 주문번호가 있으면 그것, 없으면 품목·날짜·수량·채널. */
export function duplicateKey(o: Pick<CleanOrder, "product_id" | "ordered_at" | "quantity" | "channel" | "external_ref">): string {
  // 주문번호 하나에 품목이 여럿 담길 수 있다 — 품목까지 묶는다(DB 유일 색인과 같다).
  if (o.external_ref) return `ref:${o.external_ref}|${o.product_id}`
  return `row:${o.product_id}|${o.ordered_at}|${o.quantity}|${o.channel ?? ""}`
}

// ── CSV ──────────────────────────────────────────────────────────────────

/** RFC 4180 CSV 읽기 — 따옴표 안의 쉼표·줄바꿈, BOM, 쉼표/탭/세미콜론 구분자. */
export function parseCsv(textIn: string): string[][] {
  const textBody = textIn.replace(/^﻿/, "")
  const firstLine = (textBody.split(/\r?\n/, 1)[0] ?? "").replace(/"[^"]*"/g, "")   // 따옴표 안은 세지 않는다
  const delimiter = [",", "\t", ";"].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best, ",")
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < textBody.length; i++) {
    const c = textBody[i]
    if (quoted) {
      if (c === '"') {
        if (textBody[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else cell += c
      continue
    }
    if (c === '"' && cell === "") { quoted = true; continue }
    if (c === delimiter) { row.push(cell); cell = ""; continue }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && textBody[i + 1] === "\n") i++
      row.push(cell); cell = ""
      if (row.some((v) => v.trim() !== "")) rows.push(row)
      row = []
      continue
    }
    cell += c
  }
  row.push(cell)
  if (row.some((v) => v.trim() !== "")) rows.push(row)
  return rows
}

/** 발주 CSV 의 열 역할. */
export type OrderColumn = "ordered_at" | "quantity" | "product" | "unit_price" | "channel" | "customer_type" | "external_ref" | "note"

/** 머리글 이름으로 열 역할을 짐작한다 — 화면에서 사람이 고칠 수 있다. */
export function guessOrderColumns(header: string[]): Partial<Record<OrderColumn, number>> {
  const rules: [OrderColumn, RegExp][] = [
    ["external_ref", /(주문\s*번호|order\s*(no|id|number))/i],
    ["ordered_at", /(발주일|주문일|결제일|날짜|일자|date)/i],
    ["quantity", /(수량|개수|qty|quantity)/i],
    ["unit_price", /(단가|판매가|가격|price)/i],
    // '상품주문번호'·'주문번호'는 상품 열이 아니다
    ["product", /^(?!.*번호)(?!.*(no|id|number)$).*(품목|상품명|상품|제품|product|item)/i],
    ["channel", /(채널|판매처|channel)/i],
    ["customer_type", /(고객|거래처|customer)/i],
    ["note", /(메모|비고|note|memo)/i],
  ]
  const out: Partial<Record<OrderColumn, number>> = {}
  // 스마트스토어는 '주문번호'(한 주문)와 '상품주문번호'(한 줄)를 함께 준다. 줄마다 다른 쪽이 중복을 바로 가린다.
  const line = header.findIndex((h) => /상품\s*주문\s*번호/.test(h))
  if (line >= 0) out.external_ref = line
  header.forEach((h, i) => {
    if (i === line) return
    for (const [col, re] of rules) {
      if (out[col] === undefined && re.test(h)) { out[col] = i; break }
    }
  })
  return out
}

// ── 외부 지표 업로드 ─────────────────────────────────────────────────────

export const INDICATORS = ["wholesale_price", "retail_price", "volume", "search"] as const
export type Indicator = (typeof INDICATORS)[number]

/** 지표 한 줄 검사. 검색 관심도는 0~100, 나머지는 0 이상. */
export function normalizeIndicator(indicator: Indicator, rawDate: unknown, rawValue: unknown, today: string):
  { date: string; value: number } | null {
  const date = normalizeDate(rawDate)
  const value = normalizeNumber(rawValue)
  if (!date || date > today || value == null || value < 0) return null
  if (indicator === "search" && value > 100) return null
  return { date, value }
}
