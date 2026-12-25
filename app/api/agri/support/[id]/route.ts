// A/S 요청 한 건(농가) — 대화 보기, 닫기·다시 열기. 운영자 내부 메모는 내보내지 않는다.
import type { NextRequest } from "next/server"
import { HttpError, readJson } from "@/lib/agri-forecast-server"
import { SUPPORT_ERROR_TEXT, farmerCanTransition, type ServiceRequest } from "@/lib/support"
import { addSystemMessage, loadOwnedRequest, pushToOperators, supportHandle } from "../_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

/** 닫히거나 해결된 시각. 닫은 시각 칸이 따로 없어 마지막 변경 시각으로 본다. */
function closedAtMs(r: ServiceRequest): number | null {
  const at = r.status === "resolved" ? r.resolved_at ?? r.updated_at : r.updated_at
  const t = Date.parse(at ?? "")
  return Number.isFinite(t) ? t : null
}

export async function GET(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const { id } = await params
    const { db, request } = await loadOwnedRequest(req, id)
    const { data: messages, error } = await db.from("service_request_messages")
      .select("id, author_role, body, created_at")
      .eq("request_id", request.id).eq("internal", false)
      .order("created_at", { ascending: true }).limit(500)
    if (error) throw error
    // user_id 는 화면에 쓸 일이 없어 뺀다.
    const { user_id, ...rest } = request
    void user_id
    return Response.json({
      request: { ...rest, can_reopen: farmerCanTransition(request.status, "reopen", closedAtMs(request), Date.now()).ok },
      messages: messages ?? [],
    })
  })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const { id } = await params
    const { db, user, request } = await loadOwnedRequest(req, id)
    const body = await readJson(req, 2_000)
    const move = farmerCanTransition(request.status, body.action, closedAtMs(request), Date.now())
    if (!move.ok) throw new HttpError(move.error === "action" ? 400 : 409, SUPPORT_ERROR_TEXT[move.error])

    const reopening = body.action === "reopen"
    // 읽은 뒤 그 사이에 상태가 바뀌었으면 고치지 않는다(운영자와 동시에 누른 경우).
    const { data, error } = await db.from("service_requests")
      .update(reopening ? { status: move.next, resolved_at: null } : { status: move.next })
      .eq("id", request.id).eq("status", request.status).select("id, status").maybeSingle()
    if (error) throw error
    if (!data) throw new HttpError(409, "그 사이 요청 상태가 바뀌었습니다. 새로 고친 뒤 다시 해 주세요.")

    await addSystemMessage(db, request.id, user.id, reopening ? "농가가 요청을 다시 열었습니다." : "농가가 요청을 닫았습니다.")
    if (reopening) {
      await pushToOperators(db, {
        title: `A/S 요청 #${request.ticket_no} 다시 열림`,
        body: request.title,
        url: `/admin/support/${request.id}`,
        tag: `support-${request.id}`,
      })
    }
    return Response.json({ ok: true, status: move.next })
  })
}
