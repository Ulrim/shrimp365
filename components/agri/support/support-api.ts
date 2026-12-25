// A/S 요청 화면의 API 호출 — /api/agri/support/** 를 쿠키 세션으로 부른다.
//
// 응답 모양은 서버(app/api/agri/support, lib/support.ts)가 정한다. 여기서는 type 과 상수만 가져온다.
// 체험 계정은 서버를 부르지 않고 목 저장소(support-mock.ts)로 간다 — 뷰가 mock 을 넘겨 고른다.
import {
  OPEN_STATUSES, SUPPORT_CATEGORIES, SUPPORT_LIMITS,
  type FarmerAction, type ServiceRequest, type ServiceRequestMessage, type SupportCategory, type SupportStatus,
} from "@/lib/support"
import { agriApi } from "@/components/agri/forecast/forecast-api"
import { supportMock } from "./support-mock"

export { OPEN_STATUSES, SUPPORT_CATEGORIES, SUPPORT_LIMITS }
export type TicketStatus = SupportStatus
export type TicketCategory = SupportCategory

/** 목록 한 줄. */
export type SupportRequest =
  Pick<ServiceRequest, "id" | "ticket_no" | "category" | "title" | "status" | "created_at" | "updated_at"> & { unread: boolean }

/** 요청 한 건. 진단(diagnostics)은 붙었는지만 본다 — 원문은 농가 화면에 그리지 않는다. */
export type SupportRequestDetail = Omit<ServiceRequest, "user_id"> & { can_reopen: boolean }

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

/** 목록 순서 — 내가 답해야 하는 것 → 새 답변이 온 것 → 최근에 바뀐 것. */
export function byUrgency(a: SupportRequest, b: SupportRequest): number {
  const rank = (r: SupportRequest) => (r.status === "waiting_user" ? 0 : r.unread ? 1 : 2)
  return rank(a) - rank(b) || b.updated_at.localeCompare(a.updated_at)
}

export async function listRequests(farmId: string, mock: boolean): Promise<SupportRequest[]> {
  if (mock) return supportMock.list()
  const res = await agriApi<{ requests: SupportRequest[] }>(`/support?farm_id=${encodeURIComponent(farmId)}`)
  return res.requests
}

/** 진단은 늘 함께 보낸다 — 없으면 원격으로 원인을 찾지 못해 한 번 더 여쭤야 한다. */
export async function createRequest(input: NewRequestBody, mock: boolean): Promise<{ id: string; ticket_no: number }> {
  if (mock) return supportMock.create(input)
  return agriApi<{ id: string; ticket_no: number }>("/support", { method: "POST", json: { ...input, attach_diagnostics: true } })
}

export async function getThread(id: string, mock: boolean): Promise<SupportThread> {
  if (mock) return supportMock.get(id)
  return agriApi<SupportThread>(`/support/${encodeURIComponent(id)}`)
}

export async function sendReply(id: string, body: string, mock: boolean): Promise<void> {
  if (mock) { supportMock.reply(id, body); return }
  await agriApi(`/support/${encodeURIComponent(id)}/messages`, { method: "POST", json: { body } })
}

export async function changeRequest(id: string, action: FarmerAction, mock: boolean): Promise<void> {
  if (mock) { supportMock.change(id, action); return }
  await agriApi(`/support/${encodeURIComponent(id)}`, { method: "PATCH", json: { action } })
}

const SEOUL_TIME = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
})

/** ISO → `YYYY-MM-DD HH:mm`(서울). 대화는 며칠 뒤에 다시 읽으므로 "3일 전"이 아니라 날짜로 적는다. */
export function seoulTime(iso: string | null | undefined): string {
  if (!iso) return "–"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "–" : SEOUL_TIME.format(d)
}
