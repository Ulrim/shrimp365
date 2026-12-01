// 주간 예측 배치 — 주 1회(vercel.json crons). CRON_SECRET 으로만 부른다.
// 농업 농장의 활성 품목마다 예측을 새로 계산해 남긴다. 품목 하나가 실패해도 나머지는 돈다.
import type { NextRequest } from "next/server"
import { createAdminClient } from "@/lib/supabase-server"
import { authorizeCron, handle, listProducts, runAndStore } from "@/lib/agri-forecast-server"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function GET(req: NextRequest) {
  return handle(async () => {
    authorizeCron(req)
    const db = createAdminClient()
    const started = Date.now()
    const products = (await listProducts(db)).filter((p) => p.active)
    const { data: farms } = products.length
      ? await db.from("farms").select("id,farm_type").in("id", [...new Set(products.map((p) => p.farm_id))])
      : { data: [] }
    const agri = new Set((farms ?? []).filter((f) => !f.farm_type || f.farm_type === "agriculture").map((f) => f.id as string))
    const results = []
    for (const product of products.filter((p) => agri.has(p.farm_id))) {
      try {
        const { result } = await runAndStore(db, product, "cron")
        results.push({ product_id: product.id, ok: true, tier: result.tier, model: result.model })
      } catch (e) {
        console.error("[agri-forecast] cron run failed", product.id, e)
        results.push({ product_id: product.id, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return Response.json({ ok: results.every((r) => r.ok), products: results.length, duration_ms: Date.now() - started, results })
  })
}
