// A/S 요청 답글(운영자) — 공개 답글과 내부 메모. 내부 메모는 농가에게 가지 않고 알림도 없다.
import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAdmin } from "@/lib/admin-auth"
import { HttpError, readJson } from "@/lib/agri-forecast-server"
import { SUPPORT_ERROR_TEXT, isUuid, validateMessage } from "@/lib/support"
import {
  MAX_MESSAGES_PER_REQUEST, MESSAGE_COLS, pushToUsers, readRequest, supportHandle,
} from "@/app/api/agri/support/_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const auth = await requireAdmin(req)
    if (auth instanceof NextResponse) return auth
    const db = auth.admin as unknown as SupabaseClient
    const { id } = await params
    const request = isUuid(id) ? await readRequest(db, id) : null
    if (!request) throw new HttpError(404, "요청을 찾을 수 없습니다.")
    const checked = validateMessage(await readJson(req, 50_000))
    if (!checked.ok) throw new HttpError(400, SUPPORT_ERROR_TEXT[checked.error])
    const { body, internal } = checked.value

    const { count, error: cErr } = await db.from("service_request_messages")
      .select("id", { count: "exact", head: true }).eq("request_id", request.id)
    if (cErr) throw cErr
    if ((count ?? 0) >= MAX_MESSAGES_PER_REQUEST) throw new HttpError(409, "이 요청에는 더 적을 수 없습니다.")

    const { data, error } = await db.from("service_request_messages")
      .insert({ request_id: request.id, author_id: auth.user.id, author_role: "operator", body, internal })
      .select(MESSAGE_COLS).single()
    if (error) throw error

    // 내부 메모는 요청 줄을 건드리지 않는다 — updated_at 이 움직이면 농가 목록 순서가 이유 없이 바뀐다.
    let firstResponseAt = request.first_response_at
    if (!internal) {
      // 첫 공개 답글의 시각(응대 시간 집계). 이미 있으면 같은 값을 다시 써 updated_at 만 움직인다.
      firstResponseAt = request.first_response_at ?? new Date().toISOString()
      const { error: uErr } = await db.from("service_requests")
        .update({ first_response_at: firstResponseAt }).eq("id", request.id)
      if (uErr) console.warn("[support] 요청 갱신 실패:", uErr.code ?? "", uErr.message)

      // 알림에는 답글 본문을 싣지 않는다 — 잠금 화면에 상담 내용이 뜨지 않게.
      await pushToUsers(db, [request.user_id], {
        title: `A/S 요청 #${request.ticket_no} 답글`,
        body: `"${request.title}" 요청에 답글이 달렸습니다.`,
        url: `/farm365/support/${request.id}`,
        tag: `support-${request.id}`,
      })
    }
    return Response.json({ message: data, first_response_at: firstResponseAt }, { status: 201 })
  })
}
