// 품목별 외부 지표 올리기 — API 키 없이 시작하므로 KAMIS 가격·거래물량과 네이버 데이터랩
// 검색 관심도를 웹에서 내려받아 날짜·값 두 열로 올린다.
//
//   { product_id, indicator: 'wholesale_price'|'retail_price'|'volume'|'search', rows: [{ date, value }], dryRun }
//
// 같은 날짜 값은 새로 올린 것으로 바꾼다(source='upload').
import type { NextRequest } from "next/server"
import { HttpError, getProduct, handle, ownsFarm, readJson, runAndStore, userClient } from "@/lib/agri-forecast-server"
import { todayInSeoul } from "@/lib/agri-forecast/weeks"
import { INDICATORS, normalizeIndicator, type Indicator } from "@/lib/agri-orders"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req, 4_000_000)
    const product = await getProduct(supabase, body.product_id)
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "이 품목에 지표를 올릴 권한이 없습니다.")
    const indicator = body.indicator as Indicator
    if (!INDICATORS.includes(indicator)) throw new HttpError(400, "지표 종류를 고르세요.")
    const rows = Array.isArray(body.rows) ? body.rows : []
    if (!rows.length) throw new HttpError(400, "올릴 행이 없습니다.")
    if (rows.length > 5000) throw new HttpError(413, "한 번에 5000행까지 올릴 수 있습니다.")

    const today = todayInSeoul()
    const byDate = new Map<string, number>()
    let bad = 0
    for (const raw of rows) {
      const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
      const v = normalizeIndicator(indicator, r.date, r.value, today)
      if (!v) { bad++; continue }
      byDate.set(v.date, v.value)                       // 같은 날짜가 여럿이면 마지막 값
    }
    const points = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))
    const summary = { total: rows.length, ok: points.length, errors: bad,
      first: points[0]?.[0] ?? null, last: points[points.length - 1]?.[0] ?? null }
    if (body.dryRun !== false) return Response.json({ dryRun: true, summary })

    for (let i = 0; i < points.length; i += 500) {
      const chunk = points.slice(i, i + 500).map(([date, value]) => ({
        farm_id: product.farm_id, product_id: product.id, indicator, date, value, source: "upload",
      }))
      const { error } = await supabase.from("agri_indicator_points")
        .upsert(chunk, { onConflict: "product_id,indicator,date,source" })
      if (error) throw error
    }
    try { await runAndStore(supabase, product, "manual") } catch (e) { console.error("[agri-forecast] refresh after indicator upload", e) }
    return Response.json({ dryRun: false, summary })
  })
}

export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const product = await getProduct(supabase, req.nextUrl.searchParams.get("productId"))
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "권한이 없습니다.")
    const indicator = req.nextUrl.searchParams.get("indicator") as Indicator
    if (!INDICATORS.includes(indicator)) throw new HttpError(400, "지표 종류를 고르세요.")
    const { error } = await supabase.from("agri_indicator_points").delete()
      .eq("product_id", product.id).eq("indicator", indicator).eq("source", "upload")
    if (error) throw error
    try { await runAndStore(supabase, product, "manual") } catch (e) { console.error("[agri-forecast] refresh after indicator delete", e) }
    return Response.json({ ok: true })
  })
}
