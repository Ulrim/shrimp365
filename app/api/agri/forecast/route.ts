// 수요 예측 조회.
//   ?productId=…  품목 하나 — 최신 예측(발주가 바뀌었으면 새로 계산), 실적, 정확도, 요인, 공급 과부족, 외부 지표
//   (없음)        요약 — 내가 볼 수 있는 활성 품목마다 다음 주 예측·증감·과부족(홈 카드·AI 어드바이저)
import type { NextRequest } from "next/server"
import { forecastView, getProduct, handle, listProducts, ownsFarm, userClient } from "@/lib/agri-forecast-server"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function GET(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const productId = req.nextUrl.searchParams.get("productId")
    if (productId) {
      const product = await getProduct(supabase, productId)
      const canWrite = await ownsFarm(supabase, user.id, product.farm_id)
      return Response.json({ ...(await forecastView(supabase, product, { canWrite })), canWrite })
    }

    const products = (await listProducts(supabase)).filter((p) => p.active)
    const owned = new Map<string, boolean>()
    const summary = []
    for (const product of products.slice(0, 20)) {
      if (!owned.has(product.farm_id)) owned.set(product.farm_id, await ownsFarm(supabase, user.id, product.farm_id))
      const v = await forecastView(supabase, product, { canWrite: owned.get(product.farm_id)!, light: true })
      const r = v.result
      const lastActual = r.history.length ? r.history[r.history.length - 1].qty : null
      summary.push({
        product: { id: product.id, name: product.name, kind: product.kind, unit: product.unit },
        // 발주가 실제로 있던 주(엔진의 데이터 부족 판정과 같은 수)
        tier: r.tier, model: r.model, mape: r.score?.mape ?? null, historyWeeks: r.historyWeeks - r.emptyWeeks.length,
        recentAverage: r.recentAverage, lastActual,
        next: r.forecast[0] ?? null,
        forecast: r.forecast,
        gap: v.gap,
        drivers: r.drivers.slice(0, 3),
        runAt: v.runAt,
      })
    }
    return Response.json({ products: summary })
  })
}
