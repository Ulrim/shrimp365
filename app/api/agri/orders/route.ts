// 발주(주문) 이력 — 조회·입력·수정·삭제. 로그인 사용자 세션(RLS)으로만 읽고 쓴다.
import type { NextRequest } from "next/server"
import { HttpError, getProduct, handle, ownsFarm, readJson, runAndStore, userClient } from "@/lib/agri-forecast-server"
import { todayInSeoul } from "@/lib/agri-forecast/weeks"
import { normalizeOrder, type OrderError } from "@/lib/agri-orders"

export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ERROR_TEXT: Record<OrderError, string> = {
  product: "품목을 고르세요.",
  date: "발주일을 2026-11-02 처럼 적어 주세요.",
  future: "오늘보다 뒤의 날짜는 적을 수 없습니다.",
  quantity: "수량은 0보다 큰 수입니다.",
  price: "단가는 0 이상의 수입니다.",
}

/** 발주가 바뀌면 그 품목의 예측을 다시 계산한다. 실패해도 발주 저장은 그대로 둔다. */
async function refresh(db: Awaited<ReturnType<typeof userClient>>["supabase"], productId: string) {
  try {
    await runAndStore(db, await getProduct(db, productId), "manual")
  } catch (e) {
    console.error("[agri-forecast] refresh after order change failed", e)
  }
}

export async function GET(req: NextRequest) {
  return handle(async () => {
    const { supabase } = await userClient(req)
    const sp = req.nextUrl.searchParams
    const productId = sp.get("productId")
    const farmId = sp.get("farmId")
    const limit = Math.min(500, Math.max(1, Number(sp.get("limit")) || 50))
    let q = supabase.from("agri_orders")
      .select("id,farm_id,product_id,ordered_at,quantity,unit_price,channel,customer_type,source,external_ref,note,created_at")
      .order("ordered_at", { ascending: false }).order("created_at", { ascending: false }).limit(limit)
    if (productId && UUID.test(productId)) q = q.eq("product_id", productId)
    if (farmId && UUID.test(farmId)) q = q.eq("farm_id", farmId)
    const { data, error } = await q
    if (error) throw error
    return Response.json({ orders: data ?? [] })
  })
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req)
    const checked = normalizeOrder(body, todayInSeoul())
    if (!checked.ok) throw new HttpError(400, ERROR_TEXT[checked.errors[0]])
    const product = await getProduct(supabase, checked.order.product_id)
    if (!(await ownsFarm(supabase, user.id, product.farm_id))) throw new HttpError(403, "이 농장에 발주를 적을 권한이 없습니다.")
    const { data, error } = await supabase.from("agri_orders")
      .insert({ ...checked.order, farm_id: product.farm_id, source: "manual" }).select("id").single()
    if (error) {
      if (error.code === "23505") throw new HttpError(409, "같은 주문번호·품목의 발주가 이미 있습니다.")
      throw error
    }
    await refresh(supabase, product.id)
    return Response.json({ id: data.id }, { status: 201 })
  })
}

export async function PATCH(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req)
    const id = typeof body.id === "string" && UUID.test(body.id) ? body.id : null
    if (!id) throw new HttpError(400, "고칠 발주를 고르세요.")
    const { data: current, error: readError } = await supabase.from("agri_orders").select("*").eq("id", id).maybeSingle()
    if (readError) throw readError
    if (!current) throw new HttpError(404, "발주를 찾을 수 없습니다.")
    const checked = normalizeOrder({ ...current, ...body }, todayInSeoul())
    if (!checked.ok) throw new HttpError(400, ERROR_TEXT[checked.errors[0]])
    const product = await getProduct(supabase, checked.order.product_id)
    if (product.farm_id !== current.farm_id || !(await ownsFarm(supabase, user.id, product.farm_id))) {
      throw new HttpError(403, "이 발주를 고칠 권한이 없습니다.")
    }
    const { error } = await supabase.from("agri_orders").update(checked.order).eq("id", id)
    if (error) {
      if (error.code === "23505") throw new HttpError(409, "같은 주문번호·품목의 발주가 이미 있습니다.")
      throw error
    }
    await refresh(supabase, product.id)
    if (product.id !== current.product_id) await refresh(supabase, current.product_id)
    return Response.json({ ok: true })
  })
}

export async function DELETE(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const id = req.nextUrl.searchParams.get("id")
    if (!id || !UUID.test(id)) throw new HttpError(400, "지울 발주를 고르세요.")
    const { data: current } = await supabase.from("agri_orders").select("id,farm_id,product_id").eq("id", id).maybeSingle()
    if (!current) throw new HttpError(404, "발주를 찾을 수 없습니다.")
    if (!(await ownsFarm(supabase, user.id, current.farm_id))) throw new HttpError(403, "이 발주를 지울 권한이 없습니다.")
    const { error } = await supabase.from("agri_orders").delete().eq("id", id)
    if (error) throw error
    await refresh(supabase, current.product_id)
    return Response.json({ ok: true })
  })
}
