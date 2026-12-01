// 발주 CSV 가져오기 — 화면이 CSV 를 읽어 열을 맞춘 행 목록을 보낸다.
//
//   { farm_id, rows: [{ product_id, ordered_at, quantity, ... }], dryRun }
//
// dryRun 이면 저장하지 않고 행마다 결과(정상·오류·중복)를 돌려준다(미리보기).
// 중복은 이미 저장된 발주와 같은 것(주문번호, 없으면 품목·날짜·수량·채널)과 파일 안에서
// 겹친 것이다. 저장할 때 중복과 오류 행은 건너뛴다.
import type { NextRequest } from "next/server"
import { HttpError, handle, ownsFarm, readJson, runAndStore, toProduct, userClient } from "@/lib/agri-forecast-server"
import { todayInSeoul } from "@/lib/agri-forecast/weeks"
import { ORDER_LIMITS, duplicateKey, normalizeOrder, type CleanOrder, type OrderError } from "@/lib/agri-orders"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type RowResult =
  | { row: number; status: "ok"; order: CleanOrder }
  | { row: number; status: "error"; errors: OrderError[] }
  | { row: number; status: "duplicate"; order: CleanOrder }

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req, 4_000_000)
    const farmId = typeof body.farm_id === "string" && UUID.test(body.farm_id) ? body.farm_id : null
    if (!farmId) throw new HttpError(400, "농장을 고르세요.")
    if (!(await ownsFarm(supabase, user.id, farmId))) throw new HttpError(403, "이 농장에 발주를 올릴 권한이 없습니다.")
    const rows = Array.isArray(body.rows) ? body.rows : []
    if (!rows.length) throw new HttpError(400, "올릴 행이 없습니다.")
    if (rows.length > ORDER_LIMITS.maxImportRows) throw new HttpError(413, `한 번에 ${ORDER_LIMITS.maxImportRows}행까지 올릴 수 있습니다.`)

    const { data: productRows, error: pErr } = await supabase.from("agri_products").select("*").eq("farm_id", farmId)
    if (pErr) throw pErr
    const products = new Set((productRows ?? []).map((p) => toProduct(p).id))

    const today = todayInSeoul()
    const checked: RowResult[] = rows.map((raw, i) => {
      const r = normalizeOrder((raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, today)
      if (!r.ok) return { row: i + 1, status: "error", errors: r.errors }
      if (!products.has(r.order.product_id)) return { row: i + 1, status: "error", errors: ["product"] }
      return { row: i + 1, status: "ok", order: r.order }
    })

    // 이미 저장된 발주와 겹치는지 — 올리는 행들의 날짜 범위만 읽는다.
    const good = checked.filter((c): c is Extract<RowResult, { status: "ok" }> => c.status === "ok")
    const existing = new Set<string>()
    if (good.length) {
      const dates = good.map((g) => g.order.ordered_at).sort()
      const { data: old, error } = await supabase.from("agri_orders")
        .select("product_id,ordered_at,quantity,channel,external_ref")
        .eq("farm_id", farmId).gte("ordered_at", dates[0]).lte("ordered_at", dates[dates.length - 1])
      if (error) throw error
      for (const o of old ?? []) {
        existing.add(duplicateKey({ ...o, quantity: Number(o.quantity) } as CleanOrder))
        if (o.external_ref) existing.add(`ref:${o.external_ref}`)
      }
    }
    const seen = new Set<string>()
    const results: RowResult[] = checked.map((c) => {
      if (c.status !== "ok") return c
      const key = duplicateKey(c.order)
      if (existing.has(key) || seen.has(key)) return { row: c.row, status: "duplicate", order: c.order }
      seen.add(key)
      return c
    })

    const toInsert = results.filter((r): r is Extract<RowResult, { status: "ok" }> => r.status === "ok")
    const summary = {
      total: results.length,
      ok: toInsert.length,
      errors: results.filter((r) => r.status === "error").length,
      duplicates: results.filter((r) => r.status === "duplicate").length,
    }
    if (body.dryRun !== false) {
      return Response.json({ dryRun: true, summary, rows: results.slice(0, 500) })
    }

    let inserted = 0
    for (let i = 0; i < toInsert.length; i += 500) {
      const chunk = toInsert.slice(i, i + 500).map((r) => ({ ...r.order, farm_id: farmId, source: "csv" }))
      const { error } = await supabase.from("agri_orders").insert(chunk)
      if (error) {
        if (error.code === "23505") throw new HttpError(409, `주문번호가 겹치는 발주가 있어 ${inserted}건까지만 올렸습니다. 미리보기를 다시 해 주세요.`)
        throw error
      }
      inserted += chunk.length
    }
    // 올린 품목들의 예측을 다시 계산한다.
    for (const productId of new Set(toInsert.map((r) => r.order.product_id))) {
      const row = (productRows ?? []).find((p) => p.id === productId)
      if (!row) continue
      try { await runAndStore(supabase, toProduct(row), "manual") } catch (e) { console.error("[agri-forecast] refresh after import", e) }
    }
    return Response.json({ dryRun: false, summary: { ...summary, inserted } })
  })
}
