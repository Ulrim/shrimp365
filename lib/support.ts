// A/S 요청(티켓) — 입력 검사·상태 전이·진단 스냅숏. DB 도 서버도 모르는 순수 함수만 둔다.
// 라우트(app/api/agri/support, app/api/admin/support)와 화면이 함께 쓴다.
import { maskSecrets, sanitizeDetail } from "@/lib/integration-status"

export const SUPPORT_CATEGORIES = ["connection", "data", "install", "account", "other"] as const
export const SUPPORT_STATUSES = ["open", "in_progress", "waiting_user", "resolved", "closed"] as const
export const SUPPORT_PRIORITIES = ["low", "normal", "high", "urgent"] as const

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number]
export type SupportStatus = (typeof SUPPORT_STATUSES)[number]
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number]
export type SupportAuthorRole = "farmer" | "operator" | "system"
export type FarmerAction = "close" | "reopen"

/** 열려 있다고 치는 상태 — 농장당 건수 상한과 운영자 미처리 건수가 이 묶음을 센다. */
export const OPEN_STATUSES: readonly SupportStatus[] = ["open", "in_progress", "waiting_user"]

export const SUPPORT_LIMITS = {
  title: 120,
  body: 4000,
  contact: 120,
  assignee: 60,
  /** 농장 하나가 동시에 열어 둘 수 있는 요청 수 */
  openPerFarm: 10,
  /** 닫은 뒤 농가가 다시 열 수 있는 기간 */
  reopenDays: 14,
} as const

export interface ServiceRequest {
  id: string
  ticket_no: number
  farm_id: string
  user_id: string
  category: SupportCategory
  title: string
  body: string
  contact: string | null
  status: SupportStatus
  priority: SupportPriority
  diagnostics: Record<string, unknown>
  assignee: string | null
  created_at: string
  updated_at: string
  first_response_at: string | null
  resolved_at: string | null
}

export interface ServiceRequestMessage {
  id: string
  request_id: string
  author_id: string | null
  author_role: SupportAuthorRole
  body: string
  internal: boolean
  created_at: string
}

export type SupportError =
  | "farm" | "category" | "title" | "title_long" | "body" | "body_long" | "contact_long"
  | "action" | "closed" | "not_closed" | "reopen_expired"
  | "status" | "priority" | "assignee_long" | "empty"

export const SUPPORT_ERROR_TEXT: Record<SupportError, string> = {
  farm: "농장을 고르세요.",
  category: "요청 종류를 고르세요.",
  title: "제목을 적어 주세요.",
  title_long: `제목은 ${SUPPORT_LIMITS.title}자까지 적을 수 있습니다.`,
  body: "내용을 적어 주세요.",
  body_long: `내용은 ${SUPPORT_LIMITS.body}자까지 적을 수 있습니다.`,
  contact_long: `연락처는 ${SUPPORT_LIMITS.contact}자까지 적을 수 있습니다.`,
  action: "할 수 없는 요청입니다.",
  closed: "이미 닫힌 요청입니다.",
  not_closed: "닫힌 요청만 다시 열 수 있습니다.",
  reopen_expired: `닫은 지 ${SUPPORT_LIMITS.reopenDays}일이 지나 다시 열 수 없습니다. 새 요청을 내 주세요.`,
  status: "상태 값이 올바르지 않습니다.",
  priority: "우선순위 값이 올바르지 않습니다.",
  assignee_long: `담당자 이름은 ${SUPPORT_LIMITS.assignee}자까지 적을 수 있습니다.`,
  empty: "바꿀 내용이 없습니다.",
}

type Checked<T> = { ok: true; value: T } | { ok: false; error: SupportError }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v)
}

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v)

/** 여러 줄 글 — 줄바꿈·탭만 남기고 제어 문자를 뺀다(Postgres text 는 NUL 을 받지 않는다). */
function cleanText(v: unknown): string {
  if (typeof v !== "string") return ""
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim()
}

/** 한 줄 글 — 줄바꿈도 빈칸으로. */
function cleanLine(v: unknown): string {
  return cleanText(v).replace(/\s+/g, " ")
}

export interface NewRequestInput {
  farm_id: string
  category: SupportCategory
  title: string
  body: string
  contact: string | null
  attach_diagnostics: boolean
}

/** 새 요청 입력 검사. 길이를 넘으면 자르지 않고 돌려보낸다 — 잘린 줄 모르고 내는 일이 없게. */
export function validateNewRequest(input: unknown): Checked<NewRequestInput> {
  const o = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  if (!isUuid(o.farm_id)) return { ok: false, error: "farm" }
  if (!isOneOf(SUPPORT_CATEGORIES, o.category)) return { ok: false, error: "category" }
  const title = cleanLine(o.title)
  if (!title) return { ok: false, error: "title" }
  if (title.length > SUPPORT_LIMITS.title) return { ok: false, error: "title_long" }
  const body = cleanText(o.body)
  if (!body) return { ok: false, error: "body" }
  if (body.length > SUPPORT_LIMITS.body) return { ok: false, error: "body_long" }
  const contact = cleanLine(o.contact)
  if (contact.length > SUPPORT_LIMITS.contact) return { ok: false, error: "contact_long" }
  return {
    ok: true,
    value: {
      farm_id: o.farm_id.toLowerCase(), category: o.category, title, body,
      contact: contact || null,
      // 빼 달라고 명시했을 때만 뺀다 — 진단이 없으면 A/S 가 한 번 더 물어야 한다.
      attach_diagnostics: o.attach_diagnostics !== false,
    },
  }
}

/** 답글 입력 검사. internal 은 운영자 라우트만 쓴다(농가 라우트는 버린다). */
export function validateMessage(input: unknown): Checked<{ body: string; internal: boolean }> {
  const o = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const body = cleanText(o.body)
  if (!body) return { ok: false, error: "body" }
  if (body.length > SUPPORT_LIMITS.body) return { ok: false, error: "body_long" }
  return { ok: true, value: { body, internal: o.internal === true } }
}

/**
 * 농가가 할 수 있는 상태 변경 — 닫기와, 닫은 지 14일 안의 다시 열기뿐이다.
 * closedAtMs 는 닫히거나 해결된 시각. 모르면(null) 다시 열 수 없다.
 */
export function farmerCanTransition(
  status: SupportStatus, action: unknown, closedAtMs: number | null, nowMs: number,
): { ok: true; next: SupportStatus } | { ok: false; error: SupportError } {
  if (action === "close") {
    if (status === "closed") return { ok: false, error: "closed" }
    return { ok: true, next: "closed" }
  }
  if (action === "reopen") {
    if (status !== "closed" && status !== "resolved") return { ok: false, error: "not_closed" }
    if (closedAtMs == null || !Number.isFinite(closedAtMs)) return { ok: false, error: "reopen_expired" }
    if (nowMs - closedAtMs > SUPPORT_LIMITS.reopenDays * 86_400_000) return { ok: false, error: "reopen_expired" }
    return { ok: true, next: "open" }
  }
  return { ok: false, error: "action" }
}

export interface OperatorPatch {
  status?: SupportStatus
  priority?: SupportPriority
  /** null 이면 담당 해제 */
  assignee?: string | null
}

/** 운영자가 바꿀 수 있는 칸만 추린다. 모르는 칸은 버리고, 바꿀 것이 없으면 오류. */
export function validateOperatorPatch(input: unknown): Checked<OperatorPatch> {
  const o = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const out: OperatorPatch = {}
  if (o.status !== undefined) {
    if (!isOneOf(SUPPORT_STATUSES, o.status)) return { ok: false, error: "status" }
    out.status = o.status
  }
  if (o.priority !== undefined) {
    if (!isOneOf(SUPPORT_PRIORITIES, o.priority)) return { ok: false, error: "priority" }
    out.priority = o.priority
  }
  if (o.assignee !== undefined) {
    const a = cleanLine(o.assignee)
    if (a.length > SUPPORT_LIMITS.assignee) return { ok: false, error: "assignee_long" }
    out.assignee = a || null
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "empty" }
  return { ok: true, value: out }
}

/** 농가 목록의 '새 답글' 표시 — 마지막 공개 글을 운영자가 썼으면 아직 농가 차례다. */
export function hasUnreadReply(messages: readonly Pick<ServiceRequestMessage, "author_role" | "internal" | "created_at">[]): boolean {
  let last: Pick<ServiceRequestMessage, "author_role" | "internal" | "created_at"> | null = null
  for (const m of messages) {
    if (m.internal || m.author_role === "system") continue
    if (!last || m.created_at > last.created_at) last = m
  }
  return last?.author_role === "operator"
}

// ── 비밀 가리기 ──────────────────────────────────────────────────────────

const MASK = "[가림]"

/** 공용 가림(lib/integration-status)에 더해, 다른 글자에 붙어 있어 낱말 경계로는 안 잡히는 긴 16진수도 지운다. */
function scrub(s: string): string {
  return maskSecrets(s).replace(/[0-9a-f]{32,}/gi, MASK)
}

/** 운영자 목록의 요청자 이메일 — 앞 두 글자와 도메인만 보인다. */
export function maskEmail(email: unknown): string {
  if (typeof email !== "string") return ""
  const e = email.trim()
  const at = e.lastIndexOf("@")
  if (at <= 0 || at === e.length - 1) return e ? "***" : ""
  const local = e.slice(0, at)
  const shown = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${shown}***@${e.slice(at + 1)}`
}

// ── 진단 스냅숏 ──────────────────────────────────────────────────────────

const DIAG_LIMITS = { devices: 60, events: 30, text: 300, name: 80, warnings: 8 } as const
const DEVICE_STATES = ["ok", "delayed", "offline", "never", "inactive"]

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null)
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v !== "" ? scrub(v).slice(0, max) : null
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null)
/** 시각은 ISO 로 다시 적는다 — 시각 칸에 다른 글이 실려 들어오지 못하게. */
const time = (v: unknown): string | null => {
  if (typeof v !== "string") return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** 소스 통계 — 공용 거름(숫자·불리언·짧은 글, 민감한 이름 제외)을 거친 뒤 글은 한 번 더 지운다. */
function pickDetail(v: unknown): Rec {
  return Object.fromEntries(
    Object.entries(sanitizeDetail(v)).map(([k, x]) => [k, typeof x === "string" ? scrub(x) : x]),
  )
}

function pickHeartbeat(v: unknown): Rec | null {
  const h = rec(v)
  if (!h) return null
  return {
    agent: str(h.agent, 40),
    version: str(h.version, 20),
    reported_at: time(h.reported_at),
    started_at: time(h.started_at),
    outbox_pending: num(h.outbox_pending),
    outbox_oldest_at: time(h.outbox_oldest_at),
    rejected_count: num(h.rejected_count),
    last_error: str(h.last_error, DIAG_LIMITS.text),
    last_error_at: time(h.last_error_at),
    last_sent_at: time(h.last_sent_at),
    clock_skew_s: num(h.clock_skew_s),
    config_ok: bool(h.config_ok),
    detail: pickDetail(h.detail),
  }
}

function pickDevice(v: unknown): Rec | null {
  const d = rec(v)
  if (!d) return null
  return {
    device_id: isUuid(d.device_id) ? d.device_id : null,
    device_name: str(d.device_name, DIAG_LIMITS.name),
    tank_id: isUuid(d.tank_id) ? d.tank_id : null,
    tank_name: str(d.tank_name, DIAG_LIMITS.name),
    state: typeof d.state === "string" && DEVICE_STATES.includes(d.state) ? d.state : null,
    last_seen_at: time(d.last_seen_at),
    last_reading_at: time(d.last_reading_at),
    readings_24h: num(d.readings_24h),
    expected_24h: num(d.expected_24h),
    warnings: Array.isArray(d.warnings)
      ? d.warnings.filter((w): w is string => typeof w === "string" && /^[a-z_]{1,24}$/.test(w)).slice(0, DIAG_LIMITS.warnings)
      : [],
    heartbeat: pickHeartbeat(d.heartbeat),
  }
}

/**
 * 요청 시점의 연동 상태를 티켓에 붙일 스냅숏으로 옮긴다.
 *
 * 입력을 그대로 복사하지 않고 **아는 칸만 골라** 새로 만든다. 연동 상태 자료에 나중에 칸이 늘거나
 * 기기 줄이 통째로 실려 와도(api_key, last_payload …) 여기를 지나면 남지 않는다. 문자열은 한 번 더 가린다.
 */
export function buildDiagnostics(farmIntegration: unknown): Record<string, unknown> {
  const src = rec(farmIntegration)
  if (!src) return {}
  const summary = rec(src.summary)
  return {
    farm_id: isUuid(src.farm_id) ? src.farm_id : null,
    farm_name: str(src.farm_name, DIAG_LIMITS.name),
    // 하트비트·사건 표가 없던 때의 스냅숏인지 — 비어 있는 이유를 운영자가 알 수 있게.
    tables_missing: src.tablesMissing === true,
    generated_at: time(src.generated_at),
    summary: summary
      ? {
          total: num(summary.total), ok: num(summary.ok), delayed: num(summary.delayed),
          offline: num(summary.offline), never: num(summary.never), inactive: num(summary.inactive),
        }
      : null,
    devices: (Array.isArray(src.devices) ? src.devices : [])
      .slice(0, DIAG_LIMITS.devices).map(pickDevice).filter((d): d is Rec => d !== null),
    events: (Array.isArray(src.events) ? src.events : []).slice(0, DIAG_LIMITS.events).flatMap(v => {
      const e = rec(v)
      if (!e) return []
      return [{
        device_id: isUuid(e.device_id) ? e.device_id : null,
        kind: typeof e.kind === "string" && /^[a-z_]{1,24}$/.test(e.kind) ? e.kind : null,
        device_name: str(e.device_name, DIAG_LIMITS.name),
        detail: str(e.detail, DIAG_LIMITS.text),
        created_at: time(e.created_at),
      }]
    }),
  }
}
