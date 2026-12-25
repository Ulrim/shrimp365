// A/S 요청 라우트(농가·운영자)가 함께 쓰는 서버 쪽 조각. **서버 전용.**
//
// service_requests·service_request_messages 에는 쓰기 정책이 없다 — 쓰기는 모두 여기서 service-role 로 한다.
// 그래서 라우트 안의 소유 확인(requireOwner)·운영자 확인(requireAdmin)이 유일한 방어선이다.
import type { SupabaseClient } from "@supabase/supabase-js"
import type { NextRequest } from "next/server"
import { HttpError, isMissingTable, ownsFarm, userClient } from "@/lib/agri-forecast-server"
import { createAdminClient } from "@/lib/supabase-server"
import { isUuid, type ServiceRequest } from "@/lib/support"

export const SUPPORT_MIGRATION_HINT = "supabase/migrations/araon_service.sql 을 Supabase SQL Editor 에서 실행하세요."

/** 농가에게 내보내는 요청 칸(목록). */
export const REQUEST_LIST_COLS = "id, ticket_no, category, title, status, created_at, updated_at"
/** 요청 한 건 전체. 이 표에는 기기 키가 없다(진단은 서버가 걸러 만든 스냅숏). */
export const REQUEST_COLS =
  "id, ticket_no, farm_id, user_id, category, title, body, contact, status, priority, diagnostics, assignee, created_at, updated_at, first_response_at, resolved_at"
export const MESSAGE_COLS = "id, request_id, author_id, author_role, body, internal, created_at"

/** 요청 하나에 달 수 있는 글 수 — 끝없이 쌓이지 않게. */
export const MAX_MESSAGES_PER_REQUEST = 300

/** 라우트 본문을 감싼다 — HttpError 는 그 상태로, 표가 없으면 503 + setup 으로. */
export async function supportHandle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status })
    if (isMissingTable(e as { code?: string; message?: string })) {
      return Response.json({ error: "A/S 요청 기능을 준비하고 있습니다.", hint: SUPPORT_MIGRATION_HINT, setup: true }, { status: 503 })
    }
    console.error("[support]", (e as { code?: string })?.code ?? "", e instanceof Error ? e.message : (e as { message?: string })?.message ?? e)
    return Response.json({ error: "요청을 처리하지 못했습니다." }, { status: 500 })
  }
}

/** service-role 클라이언트. 키가 없는 배포면 이웃 라우트와 같은 503. */
export function serviceClient(): SupabaseClient {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(503, "SERVICE_ROLE_KEY_NOT_SET")
  return createAdminClient() as unknown as SupabaseClient
}

/**
 * 로그인한 사람이 이 농장의 주인인지 확인한다(세션 클라이언트 = RLS 로 본다).
 * A/S 요청에는 연락처·상담 내용이 있어 열람자(farm_viewers)에게는 열지 않는다 — 마이그레이션의 정책과 같다.
 */
export async function requireOwner(req: NextRequest, farmId: unknown) {
  const { supabase, user } = await userClient(req)
  if (!isUuid(farmId)) throw new HttpError(400, "농장을 고르세요.")
  if (!(await ownsFarm(supabase, user.id, farmId))) throw new HttpError(403, "이 농장의 A/S 요청을 볼 권한이 없습니다.")
  return { session: supabase, user, db: serviceClient(), farmId }
}

/**
 * 요청 한 건을 읽고 호출자가 그 농장 주인인지 확인한다.
 * 남의 요청은 "없다"(404)고 답한다 — 번호를 넣어 보며 있는지 알아낼 수 없게.
 */
export async function loadOwnedRequest(req: NextRequest, id: string) {
  const { supabase, user } = await userClient(req)
  if (!isUuid(id)) throw new HttpError(404, "요청을 찾을 수 없습니다.")
  const db = serviceClient()
  const request = await readRequest(db, id)
  if (!request || !(await ownsFarm(supabase, user.id, request.farm_id))) throw new HttpError(404, "요청을 찾을 수 없습니다.")
  return { session: supabase, user, db, request }
}

export async function readRequest(db: SupabaseClient, id: string): Promise<ServiceRequest | null> {
  const { data, error } = await db.from("service_requests").select(REQUEST_COLS).eq("id", id).maybeSingle()
  if (error) throw error
  return (data as ServiceRequest | null) ?? null
}

/** 상태 변경 등을 대화에 한 줄로 남긴다. 실패해도 본 작업은 이미 끝났으므로 넘어간다. */
export async function addSystemMessage(db: SupabaseClient, requestId: string, authorId: string, body: string): Promise<void> {
  const { error } = await db.from("service_request_messages")
    .insert({ request_id: requestId, author_id: authorId, author_role: "system", body, internal: false })
  if (error) console.warn("[support] 시스템 글 기록 실패:", error.code ?? "", error.message)
}

// 웹푸시(사람 id 로 보내기)는 lib/push-server.ts 에 있다 — 연동 감시 배치와 함께 쓴다.
export { pushToUsers, pushToOperators, operatorUserIds, type UserPush as SupportPush } from "@/lib/push-server"
