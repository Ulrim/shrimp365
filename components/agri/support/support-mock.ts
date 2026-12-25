// 체험 계정용 A/S 요청 저장소 — 이 탭의 메모리에만 있다(새로 고치면 처음으로 돌아간다).
// 목록 화면과 상세 화면이 다른 페이지라, 보낸 글이 화면을 옮겨도 남도록 모듈에 둔다.
import { mockSupportRequests, type MockSupportThread } from "@/lib/mock-data"
import { farmerCanTransition, hasUnreadReply, requestClosedAtMs, type FarmerAction } from "@/lib/support"
import { SupportApiError } from "./support-error"
import type { NewRequestBody, SupportRequest, SupportThread } from "./support-api"

let threads: MockSupportThread[] | null = null
let seq = 0
/** 요청별로 농가가 마지막으로 열어 본 때 — 서버의 farmer_seen_at 과 같은 구실. */
const seenAt = new Map<string, string>()

/** 서버와 같은 규칙(lib/support.ts) — 열어 본 뒤로 담당자의 새 글이 없으면 읽은 것이다. */
function unread(t: MockSupportThread): boolean {
  return hasUnreadReply(t.messages.map(m => ({ ...m, internal: false })), seenAt.get(t.request.id) ?? null)
}

function all(): MockSupportThread[] {
  threads ??= mockSupportRequests(Date.now())
  return threads
}

function find(id: string): MockSupportThread {
  const t = all().find(x => x.request.id === id)
  if (!t) throw new SupportApiError(404, "not_found")
  return t
}

const nowIso = () => new Date().toISOString()
const nextId = (prefix: string) => `${prefix}-new-${++seq}`

const closedAt = (t: MockSupportThread) => requestClosedAtMs(t.request)

export const supportMock = {
  list(): SupportRequest[] {
    return all().map(t => {
      const r = t.request
      return {
        id: r.id, ticket_no: r.ticket_no, category: r.category, title: r.title, status: r.status,
        created_at: r.created_at, updated_at: r.updated_at, unread: unread(t),
      }
    })
  },

  get(id: string): SupportThread {
    const t = find(id)
    // 열어 보면 읽은 것이다(서버도 상세를 줄 때 찍는다).
    seenAt.set(id, nowIso())
    return {
      request: { ...t.request, can_reopen: farmerCanTransition(t.request.status, "reopen", closedAt(t), Date.now()).ok },
      messages: t.messages.map(m => ({ ...m })),
    }
  },

  create(input: NewRequestBody): { id: string; ticket_no: number } {
    const at = nowIso()
    const id = nextId("mock-ticket")
    const ticket_no = Math.max(0, ...all().map(t => t.request.ticket_no)) + 1
    all().unshift({
      request: {
        id, ticket_no, farm_id: input.farm_id, category: input.category, title: input.title.trim(), body: input.body.trim(),
        contact: input.contact.trim() || null, status: "open", diagnostics: { attached: true },
        created_at: at, updated_at: at, resolved_at: null, closed_at: null,
      },
      messages: [],
    })
    return { id, ticket_no }
  },

  reply(id: string, body: string): void {
    const t = find(id)
    const at = nowIso()
    t.messages.push({ id: nextId("mock-msg"), author_role: "farmer", body: body.trim(), created_at: at })
    t.request = { ...t.request, status: t.request.status === "waiting_user" ? "in_progress" : t.request.status, updated_at: at }
  },

  change(id: string, action: FarmerAction): void {
    const t = find(id)
    const move = farmerCanTransition(t.request.status, action, closedAt(t), Date.now())
    if (!move.ok) throw new SupportApiError(409, move.error)
    const at = nowIso()
    t.messages.push({ id: nextId("mock-msg"), author_role: "system", body: action === "close" ? "farmer_closed" : "farmer_reopened", created_at: at })
    t.request = {
      ...t.request, status: move.next, updated_at: at,
      resolved_at: action === "reopen" ? null : t.request.resolved_at,
      closed_at: action === "close" ? at : null,
    }
  },
}
