// A/S 요청 한 건(농가) — 대화 보기, 닫기·다시 열기. 운영자 내부 메모는 내보내지 않는다.
import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { readJson } from "@/lib/agri-forecast-server"
import { SUPPORT_LIMITS, farmerCanTransition, farmerRequestView, requestClosedAtMs } from "@/lib/support"
import {
  MAX_MESSAGES_PER_REQUEST, addSystemMessage, fail, isMissingColumn, loadOwnedRequest, messageCount, openCount,
  pushToOperators, supportHandle,
} from "../_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const { id } = await params
    const { db, request } = await loadOwnedRequest(req, id)
    const { data: messages, error } = await db.from("service_request_messages")
      .select("id, author_role, body, created_at")
      .eq("request_id", request.id).eq("internal", false)
      .order("created_at", { ascending: true }).limit(500)
    if (error) throw error

    // 열어 봤다고 찍는다 — 목록의 '새 답변' 표시가 이것으로 꺼진다. updated_at 은 움직이지 않는다(트리거).
    // 칸이 아직 없는 DB 면 조용히 넘어간다. 실패해도 대화는 보여 준다.
    const { error: seenError } = await db.from("service_requests")
      .update({ farmer_seen_at: new Date().toISOString() }).eq("id", request.id)
    if (seenError && !isMissingColumn(seenError)) console.warn("[support] 열람 시각 기록 실패:", seenError.code ?? "", seenError.message)

    // 농가에게는 운영 쪽 칸(담당자·우선순위·첫 응답 시각·요청자 id)을 내보내지 않는다.
    return Response.json({
      request: {
        ...farmerRequestView(request),
        can_reopen: farmerCanTransition(request.status, "reopen", requestClosedAtMs(request), Date.now()).ok,
      },
      messages: messages ?? [],
    })
  })
}

/**
 * 다시 열기 — "상태가 그대로인가 → 열린 요청 상한 → 고치기"를 DB 함수 하나(한 트랜잭션, 농장별 잠금)로 한다.
 * 세고 나서 고치는 두 번의 요청 사이에 다른 다시 열기·새 요청이 끼어들면 상한(농장당 10건)을 넘는다.
 *
 * 그 함수가 아직 없는 DB(araon_service.sql 재실행 전)에서는 예전처럼 세고 → 조건부로 고친다.
 * 이 길에서는 동시에 누른 두 건이 상한을 한 건 넘길 수 있다 — SQL 을 실행하면 닫힌다.
 */
async function reopen(db: SupabaseClient, request: { id: string; farm_id: string; status: string }): Promise<void> {
  const rpc = await db.rpc("service_request_farmer_reopen", { p_id: request.id, p_from: request.status })
  if (!rpc.error) {
    if (rpc.data === "ok") return
    fail(rpc.data === "open_limit" ? "open_limit" : "conflict")
  }
  // PGRST202: 함수가 스키마 캐시에 없다. 42883: 함수가 없다.
  if (rpc.error.code !== "PGRST202" && rpc.error.code !== "42883") throw rpc.error

  if ((await openCount(db, request.farm_id)) >= SUPPORT_LIMITS.openPerFarm) fail("open_limit")
  const { data, error } = await db.from("service_requests")
    .update({ status: "open", resolved_at: null })
    .eq("id", request.id).eq("status", request.status).select("id, status").maybeSingle()
  if (error) throw error
  if (!data) fail("conflict")
}

export async function PATCH(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const { id } = await params
    const { db, user, request } = await loadOwnedRequest(req, id)
    const body = await readJson(req, 2_000)
    const now = Date.now()
    const move = farmerCanTransition(request.status, body.action, requestClosedAtMs(request), now)
    if (!move.ok) fail(move.error)
    const reopening = body.action === "reopen"

    // 횟수 제한 — 닫고 다시 열기를 되풀이하면 그때마다 대화에 한 줄이 남고 운영자 전원에게 알림이 간다.
    // 이 요청에 이 사람이 남긴 상태 변경 줄(시스템 글)을 24시간 기준으로 센다.
    const { count: flips, error: fErr } = await db.from("service_request_messages")
      .select("id", { count: "exact", head: true })
      .eq("request_id", request.id).eq("author_role", "system").eq("author_id", user.id)
      .gte("created_at", new Date(now - 86_400_000).toISOString())
    if (fErr) throw fErr
    if ((flips ?? 0) >= SUPPORT_LIMITS.flipsPerDay) fail("rate_limited", { retry_after_s: 86_400 })

    if (reopening) {
      // 글 수 상한에 닿은 요청은 다시 열어도 더 적을 수 없다 — 새 요청을 내게 한다.
      if ((await messageCount(db, request.id)) >= MAX_MESSAGES_PER_REQUEST) fail("thread_full")
      await reopen(db, request)
    } else {
      // 읽은 뒤 그 사이에 상태가 바뀌었으면 고치지 않는다(운영자와 동시에 누른 경우).
      // 닫은 시각(closed_at)은 DB 트리거가 찍고 지운다 — 여기서 쓰지 않는다.
      const { data, error } = await db.from("service_requests")
        .update({ status: move.next })
        .eq("id", request.id).eq("status", request.status).select("id, status").maybeSingle()
      if (error) throw error
      if (!data) fail("conflict")
    }

    await addSystemMessage(db, request.id, user.id, { kind: reopening ? "farmer_reopened" : "farmer_closed" })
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
