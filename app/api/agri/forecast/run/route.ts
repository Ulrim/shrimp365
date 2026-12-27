// 수요 예측 수동 재계산 — 농장 소유자만.
import type { NextRequest } from "next/server"
import { HttpError, getProduct, handle, ownsFarm, readJson, runAndStore, userClient } from "@/lib/agri-forecast-server"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req)
    const product = await getProduct(supabase, body.product_id)
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "이 품목의 예측을 다시 계산할 권한이 없습니다.")
    const { runId, result } = await runAndStore(supabase, product, "manual")
    return Response.json({ runId, tier: result.tier, model: result.model })
  })
}
