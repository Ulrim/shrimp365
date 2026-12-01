// 수요 예측 품목 — 목록·추가·수정·삭제. 로그인 사용자 세션(RLS)으로만 읽고 쓴다.
import type { NextRequest } from "next/server"
import { HttpError, getProduct, handle, listProducts, ownsFarm, readJson, userClient } from "@/lib/agri-forecast-server"

export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 본문에서 품목 칸을 꺼내 검사한다. partial 이면 온 칸만. */
function productFields(body: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {}
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
  if (!partial || has("name")) {
    const name = typeof body.name === "string" ? body.name.trim() : ""
    if (!name || name.length > 60) throw new HttpError(400, "품목 이름을 1~60자로 적어 주세요.")
    out.name = name
  }
  if (!partial || has("kind")) {
    if (body.kind !== "kit" && body.kind !== "crop") throw new HttpError(400, "품목 종류는 키트 또는 작물입니다.")
    out.kind = body.kind
  }
  if (!partial || has("unit")) {
    const unit = typeof body.unit === "string" ? body.unit.trim() : "개"
    if (!unit || unit.length > 10) throw new HttpError(400, "단위를 1~10자로 적어 주세요.")
    out.unit = unit
  }
  if (has("search_keywords")) {
    const list = Array.isArray(body.search_keywords) ? body.search_keywords : []
    out.search_keywords = list.filter((k): k is string => typeof k === "string")
      .map((k) => k.trim()).filter(Boolean).slice(0, 5).map((k) => k.slice(0, 30))
  }
  for (const [key, max, int] of [["bed_yield", 1_000_000, false], ["cycle_days", 730, true]] as const) {
    if (!has(key)) continue
    const v = body[key]
    if (v === null || v === "") { out[key] = null; continue }
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0 || n > max || (int && !Number.isInteger(n))) {
      throw new HttpError(400, key === "bed_yield" ? "베드당 수확량은 0보다 큰 수입니다." : "재배 주기는 1~730일입니다.")
    }
    out[key] = n
  }
  if (has("external_item_code")) {
    const c = typeof body.external_item_code === "string" ? body.external_item_code.trim().slice(0, 20) : ""
    out.external_item_code = c || null
  }
  if (has("active")) out.active = body.active !== false
  return out
}

async function setBeds(
  db: Awaited<ReturnType<typeof userClient>>["supabase"], productId: string, farmId: string, bedIds: unknown,
) {
  if (!Array.isArray(bedIds)) return
  const ids = [...new Set(bedIds.filter((b): b is string => typeof b === "string" && UUID.test(b)))].slice(0, 200)
  // 지우기 전에 확인한다 — 남의 베드가 섞여 넣기가 실패하면 기존 연결까지 잃는다.
  if (ids.length) {
    const { data: own, error: readError } = await db.from("tanks").select("id").eq("farm_id", farmId).in("id", ids)
    if (readError) throw readError
    if ((own ?? []).length !== ids.length) throw new HttpError(400, "이 농장의 베드만 연결할 수 있습니다.")
  }
  const { error: delError } = await db.from("agri_product_beds").delete().eq("product_id", productId)
  if (delError) throw delError
  if (!ids.length) return
  // RLS 가 같은 농장의 베드만 받는다 — 남의 베드면 여기서 거부된다.
  const { error } = await db.from("agri_product_beds").insert(ids.map((tank_id) => ({ product_id: productId, tank_id })))
  if (error) throw new HttpError(400, "이 농장의 베드만 연결할 수 있습니다.")
}

export async function GET(req: NextRequest) {
  return handle(async () => {
    const { supabase } = await userClient(req)
    const farmId = req.nextUrl.searchParams.get("farmId") ?? undefined
    return Response.json({ products: await listProducts(supabase, farmId && UUID.test(farmId) ? farmId : undefined) })
  })
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req)
    const farmId = typeof body.farm_id === "string" && UUID.test(body.farm_id) ? body.farm_id : null
    if (!farmId) throw new HttpError(400, "농장을 고르세요.")
    if (!(await ownsFarm(supabase, user.id, farmId))) throw new HttpError(403, "이 농장에 품목을 추가할 권한이 없습니다.")
    const fields = productFields(body, false)
    const { data, error } = await supabase.from("agri_products").insert({ ...fields, farm_id: farmId }).select("id").single()
    if (error) {
      if (error.code === "23505") throw new HttpError(409, "같은 이름의 품목이 이미 있습니다.")
      throw error
    }
    await setBeds(supabase, data.id, farmId, body.bed_ids)
    return Response.json({ product: await getProduct(supabase, data.id) }, { status: 201 })
  })
}

export async function PATCH(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req)
    const product = await getProduct(supabase, body.id)
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "이 품목을 고칠 권한이 없습니다.")
    const fields = productFields(body, true)
    if (Object.keys(fields).length) {
      const { error } = await supabase.from("agri_products").update(fields).eq("id", product.id)
      if (error) {
        if (error.code === "23505") throw new HttpError(409, "같은 이름의 품목이 이미 있습니다.")
        throw error
      }
    }
    await setBeds(supabase, product.id, product.farm_id, body.bed_ids)
    return Response.json({ product: await getProduct(supabase, product.id) })
  })
}

export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const product = await getProduct(supabase, req.nextUrl.searchParams.get("id"))
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "이 품목을 지울 권한이 없습니다.")
    // 발주·예측이 함께 지워진다(ON DELETE CASCADE). 화면이 먼저 확인을 받는다.
    const { error } = await supabase.from("agri_products").delete().eq("id", product.id)
    if (error) throw error
    return Response.json({ ok: true })
  })
}
