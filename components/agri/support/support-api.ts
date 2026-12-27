// A/S 요청 화면의 API 호출 — /api/agri/support/** 를 쿠키 세션으로 부른다.
//
// 응답 모양은 서버(app/api/agri/support, lib/support.ts)가 정한다. 여기서는 type 과 상수만 가져온다.
// 체험 계정은 서버를 부르지 않고 목 저장소(support-mock.ts)로 간다 — 뷰가 mock 을 넘겨 고른다.
import {
  OPEN_STATUSES, SUPPORT_CATEGORIES, SUPPORT_LIMITS, parseSystemMessage,
  type FarmerAction, type FarmerServiceRequest, type ServiceRequest, type ServiceRequestMessage, type SupportCategory, type SupportStatus,
} from "@/lib/support"
import type { AgriSupportDict } from "@/lib/i18n/agri/support"
import { fill } from "@/components/agri/forecast/forecast-api"
import { SupportApiError } from "./support-error"
import { supportMock } from "./support-mock"

export { OPEN_STATUSES, SUPPORT_CATEGORIES, SUPPORT_LIMITS, SupportApiError }
export type TicketStatus = SupportStatus
export type TicketCategory = SupportCategory

/** 목록 한 줄. */
export type SupportRequest =
  Pick<ServiceRequest, "id" | "ticket_no" | "category" | "title" | "status" | "created_at" | "updated_at"> & { unread: boolean }

/** 요청 한 건. 진단(diagnostics)은 붙었는지만 본다 — 원문은 농가 화면에 그리지 않는다.
 *  담당자·우선순위·첫 응답 시각은 운영자 쪽 칸이라 서버가 농가에게 주지 않는다 — 여기서도 읽지 않는다. */
export type SupportRequestDetail = FarmerServiceRequest & { can_reopen: boolean }

export type SupportMessage = Pick<ServiceRequestMessage, "id" | "author_role" | "body" | "created_at"> & { internal?: boolean }

export interface SupportThread { request: SupportRequestDetail; messages: SupportMessage[] }

export interface NewRequestBody {
  farm_id: string
  category: TicketCategory
  title: string
  body: string
  contact: string
}

export const isCategory = (v: unknown): v is TicketCategory =>
  typeof v === "string" && (SUPPORT_CATEGORIES as readonly string[]).includes(v)

export const isOpenStatus = (s: TicketStatus) => OPEN_STATUSES.includes(s)

/** 목록 순서 — 내가 답해야 하는 것 → 아직 읽지 않은 답변이 있는 것 → 최근에 바뀐 것.
 *  `unread` 는 서버의 읽음 상태다: 요청을 열어 보면 꺼진다. */
export function byUrgency(a: SupportRequest, b: SupportRequest): number {
  const rank = (r: SupportRequest) => (r.status === "waiting_user" ? 0 : r.unread ? 1 : 2)
  return rank(a) - rank(b) || b.updated_at.localeCompare(a.updated_at)
}

// ── 서버 호출 ────────────────────────────────────────────────────────────

/** /api/agri/support/** 호출. agriApi 와 같되 오류의 `code` 를 읽고 서버 문구는 버린다. */
async function supportApi<T>(path: string, init?: { method: string; json: unknown }): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/agri/support${path}`, {
      cache: "no-store",
      ...(init ? { method: init.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.json) } : {}),
    })
  } catch {
    throw new SupportApiError(0, null)
  }
  const body = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) throw new SupportApiError(res.status, typeof body.code === "string" ? body.code : null, body.setup === true)
  return body as T
}

/** 오류를 보는 사람의 말로 — 코드로 고르고, 모르는 코드는 일반 문구로 떨어진다. */
export function supportErrorText(e: unknown, s: AgriSupportDict): string {
  if (!(e instanceof SupportApiError)) return s.form.failed
  const tooLong = (max: number) => fill(s.form.tooLong, { max: max.toLocaleString() })
  switch (e.code) {
    case "open_limit": return s.limitReached
    case "rate_limited": return s.errors.rateLimited
    case "closed": case "not_closed": case "conflict": return s.errors.changed
    case "reopen_expired": return s.reopen.expired
    case "closed_no_reply": return s.errors.closedNoReply
    case "thread_full": return s.errors.threadFull
    case "title_long": return tooLong(SUPPORT_LIMITS.title)
    case "body_long": return tooLong(SUPPORT_LIMITS.body)
    case "contact_long": return tooLong(SUPPORT_LIMITS.contact)
    case "farm": case "category": case "title": case "body": case "action": case "empty": case "bad_request":
      return s.errors.invalid
    case "unauthorized": return s.errors.signedOut
    case "forbidden": return s.ownerOnly
    default: return e.status === 429 ? s.errors.rateLimited : s.form.failed
  }
}

/**
 * 답글 칸을 보일까. 끝난(해결·닫힘) 요청에는 없다 — 단, 보내려던 답글이 "그 사이 닫혔다"로 거절된
 * 뒤에는 남긴다. 최신 상태를 다시 받으면 요청이 닫힘이 되는데, 그때 칸을 치우면 쓰던 글과 거절된 까닭이
 * 1초 만에 함께 사라진다.
 */
export function showReplyBox(finished: boolean, keepAfterRejectedReply: boolean): boolean {
  return !finished || keepAfterRejectedReply
}

/** 대화 사이의 기록 한 줄(author_role = system). 서버는 코드를 저장한다 — 농가의 말과 농가 화면의
 *  상태 이름으로 푼다. 코드가 아닌 옛 글은 그대로 둔다. */
export function systemMessageText(body: string, s: AgriSupportDict): string {
  const m = parseSystemMessage(body)
  if (!m) return body
  if (m.kind === "farmer_closed") return s.systemMsg.farmerClosed
  if (m.kind === "farmer_reopened") return s.systemMsg.farmerReopened
  return fill(s.systemMsg.status, { to: s.status[m.to] ?? m.to })
}

export async function listRequests(farmId: string, mock: boolean): Promise<SupportRequest[]> {
  if (mock) return supportMock.list()
  const res = await supportApi<{ requests: SupportRequest[] }>(`?farm_id=${encodeURIComponent(farmId)}`)
  return res.requests
}

/** 진단은 늘 함께 보낸다 — 없으면 원격으로 원인을 찾지 못해 한 번 더 여쭤야 한다. */
export async function createRequest(input: NewRequestBody, mock: boolean): Promise<{ id: string; ticket_no: number }> {
  if (mock) return supportMock.create(input)
  return supportApi<{ id: string; ticket_no: number }>("", { method: "POST", json: { ...input, attach_diagnostics: true } })
}

export async function getThread(id: string, mock: boolean): Promise<SupportThread> {
  if (mock) return supportMock.get(id)
  return supportApi<SupportThread>(`/${encodeURIComponent(id)}`)
}

export async function sendReply(id: string, body: string, mock: boolean): Promise<void> {
  if (mock) { supportMock.reply(id, body); return }
  await supportApi(`/${encodeURIComponent(id)}/messages`, { method: "POST", json: { body } })
}

export async function changeRequest(id: string, action: FarmerAction, mock: boolean): Promise<void> {
  if (mock) { supportMock.change(id, action); return }
  await supportApi(`/${encodeURIComponent(id)}`, { method: "PATCH", json: { action } })
}

const THREAD_TIME_OPTS: Intl.DateTimeFormatOptions = {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
}
// 브라우저 시간대 — 연동 상태 화면(fmtTime·clockTime)과 같은 기준이다. 베트남·인도네시아 농가에게
// 서울 시각을 표시 없이 보여 주면 두 화면의 시각이 서로 어긋나 보인다.
const LOCAL_TIME = new Intl.DateTimeFormat("sv-SE", THREAD_TIME_OPTS)

/** ISO → `YYYY-MM-DD HH:mm`(보는 사람의 시간대). 대화는 며칠 뒤에 다시 읽으므로 "3일 전"이 아니라 날짜로 적는다.
 *  `timeZone` 은 시험용이다 — 화면에서는 넘기지 않는다. */
export function threadTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "–"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "–"
  return (timeZone ? new Intl.DateTimeFormat("sv-SE", { ...THREAD_TIME_OPTS, timeZone }) : LOCAL_TIME).format(d)
}
