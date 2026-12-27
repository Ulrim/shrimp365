// A/S 요청 라우트(농가·운영자)가 함께 쓰는 서버 쪽 조각. **서버 전용.**
//
// service_requests·service_request_messages 에는 쓰기 정책이 없다 — 쓰기는 모두 여기서 service-role 로 한다.
// 그래서 라우트 안의 소유 확인(requireOwner)·운영자 확인(requireAdmin)이 유일한 방어선이다.
import type { SupabaseClient } from "@supabase/supabase-js"
import type { NextRequest } from "next/server"
import { HttpError, isMissingTable, ownsFarm, userClient } from "@/lib/agri-forecast-server"
import { createAdminClient } from "@/lib/supabase-server"
import {
  OPEN_STATUSES, SUPPORT_ERROR_TEXT, SUPPORT_LIMITS, isUuid, supportErrorStatus, systemMessageBody,
  type ServiceRequest, type SupportError, type SystemMessage,
} from "@/lib/support"

export const SUPPORT_MIGRATION_HINT = "supabase/migrations/araon_service.sql 을 Supabase SQL Editor 에서 실행하세요."

/** 농가 목록에 쓰는 요청 칸. farmer_seen_at 은 '새 답변' 계산에만 쓰고 내보내지 않는다. */
export const REQUEST_LIST_COLS = "id, ticket_no, category, title, status, created_at, updated_at"
/** 요청 한 건 전체. 이 표에는 기기 키가 없다(진단은 서버가 걸러 만든 스냅숏). */
export const REQUEST_COLS =
  "id, ticket_no, farm_id, user_id, category, title, body, contact, status, priority, diagnostics, assignee, created_at, updated_at, first_response_at, resolved_at"
/** araon_service.sql 을 다시 실행해야 생기는 칸 — 없으면 빼고 읽는다(selectWithNewCols). */
export const REQUEST_NEW_COLS = "closed_at, farmer_seen_at"
export const MESSAGE_COLS = "id, request_id, author_id, author_role, body, internal, created_at"

/** 요청 하나에 달 수 있는 글 수 — 끝없이 쌓이지 않게. 시스템 글(상태 변경)도 함께 센다. */
export const MAX_MESSAGES_PER_REQUEST = SUPPORT_LIMITS.messagesPerRequest

type DbError = { code?: string; message?: string }

/** 칸이 없어서 난 오류인가(마이그레이션을 다시 실행하기 전의 DB). */
export function isMissingColumn(error: DbError | null | undefined): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204")
}

/**
 * 코드가 붙은 오류. 응답은 `{ error: 한국어 문구, code }` — 화면은 code 로 자기 언어의 문구를 고른다.
 * extra 는 응답에 그대로 덧붙인다(예: retry_after_s).
 */
export class SupportHttpError extends HttpError {
  constructor(status: number, message: string, public code: string, public extra: Record<string, unknown> = {}) {
    super(status, message)
  }
}

/** lib/support 의 오류 코드로 실패를 낸다. 상태는 코드가 정한다(supportErrorStatus). */
export function fail(code: SupportError, extra: Record<string, unknown> = {}): never {
  throw new SupportHttpError(supportErrorStatus(code), SUPPORT_ERROR_TEXT[code], code, extra)
}

/** 요청을 찾지 못했다(남의 요청도 같은 답). */
export function notFound(): never {
  throw new SupportHttpError(404, "요청을 찾을 수 없습니다.", "not_found")
}

/** 코드 없이 던진 HttpError(로그인·권한 확인 등 공용 조각)에는 상태로 코드를 붙인다. */
function codeOfStatus(status: number): string {
  switch (status) {
    case 400: return "bad_request"
    case 401: return "unauthorized"
    case 403: return "forbidden"
    case 404: return "not_found"
    case 409: return "conflict"
    case 413: return "too_large"
    case 429: return "rate_limited"
    case 503: return "unavailable"
    default: return status >= 500 ? "server_error" : "bad_request"
  }
}

/** 라우트 본문을 감싼다 — HttpError 는 그 상태로, 표가 없으면 503 + setup 으로. 모든 오류에 code 가 붙는다. */
export async function supportHandle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof SupportHttpError) {
      return Response.json({ ...e.extra, error: e.message, code: e.code }, { status: e.status })
    }
    if (e instanceof HttpError) return Response.json({ error: e.message, code: codeOfStatus(e.status) }, { status: e.status })
    if (isMissingTable(e as DbError)) {
      return Response.json({ error: "A/S 요청 기능을 준비하고 있습니다.", code: "setup", hint: SUPPORT_MIGRATION_HINT, setup: true }, { status: 503 })
    }
    console.error("[support]", (e as { code?: string })?.code ?? "", e instanceof Error ? e.message : (e as { message?: string })?.message ?? e)
    return Response.json({ error: "요청을 처리하지 못했습니다.", code: "server_error" }, { status: 500 })
  }
}

/** service-role 클라이언트. 키가 없는 배포면 이웃 라우트와 같은 503. */
export function serviceClient(): SupabaseClient {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new SupportHttpError(503, "SERVICE_ROLE_KEY_NOT_SET", "unavailable")
  return createAdminClient() as unknown as SupabaseClient
}

/**
 * 로그인한 사람이 이 농장의 주인인지 확인한다(세션 클라이언트 = RLS 로 본다).
 * A/S 요청에는 연락처·상담 내용이 있어 열람자(farm_viewers)에게는 열지 않는다 — 마이그레이션의 정책과 같다.
 */
export async function requireOwner(req: NextRequest, farmId: unknown) {
  const { supabase, user } = await userClient(req)
  if (!isUuid(farmId)) fail("farm")
  if (!(await ownsFarm(supabase, user.id, farmId))) throw new SupportHttpError(403, "이 농장의 A/S 요청을 볼 권한이 없습니다.", "forbidden")
  return { session: supabase, user, db: serviceClient(), farmId }
}

/**
 * 요청 한 건을 읽고 호출자가 그 농장 주인인지 확인한다.
 * 남의 요청은 "없다"(404)고 답한다 — 번호를 넣어 보며 있는지 알아낼 수 없게.
 */
export async function loadOwnedRequest(req: NextRequest, id: string) {
  const { supabase, user } = await userClient(req)
  if (!isUuid(id)) notFound()
  const db = serviceClient()
  const request = await readRequest(db, id)
  if (!request || !(await ownsFarm(supabase, user.id, request.farm_id))) notFound()
  return { session: supabase, user, db, request }
}

/**
 * 새 칸(REQUEST_NEW_COLS)까지 읽되, 그 칸이 아직 없는 DB 면 빼고 다시 읽는다.
 * 앱을 먼저 배포하고 SQL 을 나중에 실행하므로(마이그레이션 머리말) 두 모양 모두에서 돌아야 한다.
 */
export async function selectWithNewCols<T extends { data: unknown; error: DbError | null }>(
  cols: string, newCols: string, run: (cols: string) => PromiseLike<T>,
): Promise<T> {
  const res = await run(`${cols}, ${newCols}`)
  return isMissingColumn(res.error) ? run(cols) : res
}

export async function readRequest(db: SupabaseClient, id: string): Promise<ServiceRequest | null> {
  const { data, error } = await selectWithNewCols(REQUEST_COLS, REQUEST_NEW_COLS, (cols) =>
    db.from("service_requests").select(cols).eq("id", id).maybeSingle())
  if (error) throw error
  return (data as unknown as ServiceRequest | null) ?? null
}

/** 이 요청에 달린 글 수(내부 메모·시스템 글 포함). */
export async function messageCount(db: SupabaseClient, requestId: string): Promise<number> {
  const { count, error } = await db.from("service_request_messages")
    .select("id", { count: "exact", head: true }).eq("request_id", requestId)
  if (error) throw error
  return count ?? 0
}

/** 농장에 열려 있는 요청 수(농장당 상한 확인용). */
export async function openCount(db: SupabaseClient, farmId: string): Promise<number> {
  const { count, error } = await db.from("service_requests").select("id", { count: "exact", head: true })
    .eq("farm_id", farmId).in("status", [...OPEN_STATUSES])
  if (error) throw error
  return count ?? 0
}

/**
 * 상태 변경을 대화에 한 줄로 남긴다 — 본문은 문장이 아니라 코드다(lib/support systemMessageBody).
 * 글 수 상한을 넘으면 남기지 않는다: 닫고 다시 열기를 되풀이해 대화를 끝없이 늘릴 수 없게.
 * 실패해도 본 작업은 이미 끝났으므로 넘어간다.
 */
export async function addSystemMessage(db: SupabaseClient, requestId: string, authorId: string, message: SystemMessage): Promise<void> {
  try {
    if ((await messageCount(db, requestId)) >= MAX_MESSAGES_PER_REQUEST) return
  } catch { /* 세지 못해도 한 줄은 남긴다 */ }
  const { error } = await db.from("service_request_messages")
    .insert({ request_id: requestId, author_id: authorId, author_role: "system", body: systemMessageBody(message), internal: false })
  if (error) console.warn("[support] 시스템 글 기록 실패:", error.code ?? "", error.message)
}

// 웹푸시(사람 id 로 보내기)는 lib/push-server.ts 에 있다 — 연동 감시 배치와 함께 쓴다.
export { pushToUsers, pushToOperators, operatorUserIds, type UserPush as SupportPush } from "@/lib/push-server"
