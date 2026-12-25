// A/S 요청 답글(농가). 운영자가 답을 기다리던 요청(waiting_user)이면 처리 중으로 돌린다.
import type { NextRequest } from "next/server"
import { HttpError, readJson } from "@/lib/agri-forecast-server"
import { SUPPORT_ERROR_TEXT, validateMessage } from "@/lib/support"
import { MAX_MESSAGES_PER_REQUEST, loadOwnedRequest, pushToOperators, supportHandle } from "../../_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const { id } = await params
    const { db, user, request } = await loadOwnedRequest(req, id)
    const checked = validateMessage(await readJson(req, 50_000))
    if (!checked.ok) throw new HttpError(400, SUPPORT_ERROR_TEXT[checked.error])
    if (request.status === "closed") throw new HttpError(409, "닫힌 요청에는 답글을 달 수 없습니다. 다시 열어 주세요.")

    const { count, error: cErr } = await db.from("service_request_messages")
      .select("id", { count: "exact", head: true }).eq("request_id", request.id)
    if (cErr) throw cErr
    if ((count ?? 0) >= MAX_MESSAGES_PER_REQUEST) throw new HttpError(409, "이 요청에는 더 적을 수 없습니다. 새 요청을 내 주세요.")

    // internal 은 농가가 보내도 버린다 — 농가 글은 언제나 공개다.
    const { data, error } = await db.from("service_request_messages")
      .insert({ request_id: request.id, author_id: user.id, author_role: "farmer", body: checked.value.body, internal: false })
      .select("id, author_role, body, created_at").single()
    if (error) throw error

    // 상태가 그대로여도 고쳐 쓴다 — updated_at 이 움직여야 운영자 목록 맨 위로 올라온다.
    const status = request.status === "waiting_user" ? "in_progress" : request.status
    const { error: uErr } = await db.from("service_requests").update({ status }).eq("id", request.id).eq("status", request.status)
    if (uErr) console.warn("[support] 요청 갱신 실패:", uErr.code ?? "", uErr.message)

    await pushToOperators(db, {
      title: `A/S 요청 #${request.ticket_no} 농가 답글`,
      body: request.title,
      url: `/admin/support/${request.id}`,
      tag: `support-${request.id}`,
    })
    return Response.json({ message: data, status }, { status: 201 })
  })
}
