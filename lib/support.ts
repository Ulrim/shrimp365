// 이 파일은 두 가지를 담는다(둘 다 `@/lib/support` 로 읽는다).
//  1) 문의 창구(SUPPORT·telHref) — 도움말 카드, 오류·404 화면, MRV 미초대 화면.
//  2) A/S 요청(티켓) 규칙 — 아래 설명.
//
// A/S 요청(티켓) — 입력 검사·상태 전이·진단 스냅숏. DB 도 서버도 모르는 순수 함수만 둔다.
// 라우트(app/api/agri/support, app/api/admin/support)와 화면이 함께 쓴다.
import { ko } from "@/lib/i18n/ko"
import { maskSecrets, sanitizeDetail, truncateText, wellFormed } from "@/lib/integration-status"

// ── 1) 문의 창구 ─────────────────────────────────────────────

/**
 * 문의 경로 한 곳 — 도움말 맨 위 카드, 오류·404 화면, MRV 미초대 화면이 함께 읽는다.
 *
 * 지금 정해진 창구는 이메일 하나다(사전의 `settings.supportContact`, 4개 언어가 같은 값).
 * 전화·카카오톡 채널은 정해지면 환경변수만 채우면 된다 — 비어 있으면 그 줄은 그리지 않는다.
 *
 * NEXT_PUBLIC_* 은 빌드할 때 글자 그대로 치환되므로 반드시 리터럴로 참조한다.
 */

/** 전화번호는 숫자·공백·하이픈·괄호·맨 앞 + 만 받는다. 그 밖의 값은 없는 것으로 본다. */
function cleanPhone(raw: string | undefined): string {
  const v = (raw ?? "").trim()
  return /^\+?[0-9][0-9\s()-]{5,20}$/.test(v) ? v : ""
}

/** 채널 주소는 https 만 받는다 — 깨진 링크나 javascript: 주소를 화면에 내보내지 않는다. */
function cleanHttpsUrl(raw: string | undefined): string {
  const v = (raw ?? "").trim()
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : ""
}

export const SUPPORT = {
  email: ko.settings.supportContact,
  phone: cleanPhone(process.env.NEXT_PUBLIC_SUPPORT_PHONE),
  kakao: cleanHttpsUrl(process.env.NEXT_PUBLIC_SUPPORT_KAKAO_URL),
} as const

/** `tel:` 주소 — 사람이 읽는 표기에서 숫자와 맨 앞 + 만 남긴다. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^0-9+]/g, "")}`
}

// ── 2) A/S 요청(티켓) ────────────────────────────────────────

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
  /** 요청 하나에 달 수 있는 글 수(시스템 글 포함) — 끝없이 쌓이지 않게. */
  messagesPerRequest: 300,
  /** 한 사람이 새로 낼 수 있는 요청 수 — 한 시간·하루. 닫고 다시 내기를 되풀이해도 여기서 멈춘다. */
  createPerHour: 5,
  createPerDay: 20,
  /** 농가가 요청 하나를 닫고 다시 여는 횟수 — 24시간에. 그때마다 대화에 한 줄이 남고 운영자에게 알림이 간다. */
  flipsPerDay: 6,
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
  /** 해결되거나 닫힌 시각(DB 트리거가 찍는다). 열려 있으면 null. 칸이 아직 없는 DB 에서는 undefined. */
  closed_at?: string | null
  /** 농가가 이 요청을 마지막으로 열어 본 시각. 운영자 화면에만 내보낸다. */
  farmer_seen_at?: string | null
}

/** 농가에게 내보내는 요청 — 운영 쪽 칸(담당자·우선순위·첫 응답 시각·요청자 id·열람 시각)은 없다. */
export type FarmerServiceRequest =
  Omit<ServiceRequest, "user_id" | "assignee" | "priority" | "first_response_at" | "farmer_seen_at" | "closed_at">
  & { closed_at: string | null }

/**
 * 농가 응답용으로 요청 줄을 추린다. 담당자 이름·우선순위는 운영자끼리 보는 값이다.
 * 빼는 칸을 적는 대신 **내보낼 칸을 적는다** — 표에 칸이 늘어도 농가 응답에 저절로 실리지 않게.
 */
export function farmerRequestView(r: ServiceRequest): FarmerServiceRequest {
  return {
    id: r.id, ticket_no: r.ticket_no, farm_id: r.farm_id, category: r.category,
    title: r.title, body: r.body, contact: r.contact, status: r.status, diagnostics: r.diagnostics,
    created_at: r.created_at, updated_at: r.updated_at, resolved_at: r.resolved_at,
    closed_at: r.closed_at ?? null,
  }
}

/**
 * 해결되거나 닫힌 시각(ms) — 다시 열기 14일을 여기서부터 센다. 모르면 null.
 *
 * closed_at 은 열린 상태에서 해결·닫힘으로 **넘어갈 때만** 찍힌다(DB 트리거). updated_at 으로 세면
 * 닫힌 요청을 건드릴 때마다(해결→닫기, 운영자의 담당자 변경·답글) 14일이 처음부터 다시 시작한다.
 * 칸이 아직 없는 DB(undefined)에서만 예전 방식(해결 시각, 없으면 마지막 변경 시각)으로 센다.
 */
export function requestClosedAtMs(
  r: Pick<ServiceRequest, "status" | "updated_at" | "resolved_at" | "closed_at">,
): number | null {
  if (r.status !== "closed" && r.status !== "resolved") return null
  const at = r.closed_at !== undefined
    ? r.closed_at
    : r.status === "resolved" ? r.resolved_at ?? r.updated_at : r.updated_at
  const t = Date.parse(at ?? "")
  return Number.isFinite(t) ? t : null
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
  | "open_limit" | "closed_no_reply" | "thread_full" | "conflict" | "rate_limited"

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
  open_limit: `열려 있는 요청이 ${SUPPORT_LIMITS.openPerFarm}건입니다. 끝난 요청을 닫고 다시 해 주세요.`,
  closed_no_reply: "닫힌 요청에는 답글을 달 수 없습니다. 다시 열어 주세요.",
  thread_full: "이 요청에는 더 적을 수 없습니다. 새 요청을 내 주세요.",
  conflict: "그 사이 요청 상태가 바뀌었습니다. 새로 고친 뒤 다시 해 주세요.",
  rate_limited: "요청이 너무 잦습니다. 잠시 뒤에 다시 해 주세요.",
}

/** 오류 코드별 HTTP 상태. 화면은 응답의 code 로 문구를 고른다(서버 문구는 한국어뿐이다). */
export function supportErrorStatus(code: SupportError): number {
  switch (code) {
    case "closed": case "not_closed": case "reopen_expired":
    case "open_limit": case "closed_no_reply": case "thread_full": case "conflict":
      return 409
    case "rate_limited":
      return 429
    default:
      return 400
  }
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
  // 짝 잃은 대리 문자(이모지 반쪽)도 뺀다 — JSON 으로 실어 보낼 때 Postgres 가 거절한다.
  return wellFormed(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim()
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

/**
 * 농가 목록의 '새 답변' 표시 — **농가가 아직 보지 않은** 운영자 공개 답글이 있는가.
 *
 * seenAt 은 농가가 그 요청을 마지막으로 열어 본 시각(service_requests.farmer_seen_at, 상세 조회가 찍는다).
 * 마지막 운영자 공개 글이 그보다 뒤일 때만 새 답변이다 — 열어 보면 꺼진다.
 * 농가가 그 뒤에 글을 썼어도 본 것으로 친다. 열람 시각을 모르면(null — 칸이 없는 DB, 한 번도 안 열어 봄)
 * 이 "차례" 규칙만 남는다. 내부 메모와 시스템 글은 세지 않는다.
 */
export function hasUnreadReply(
  messages: readonly Pick<ServiceRequestMessage, "author_role" | "internal" | "created_at">[],
  seenAt?: string | null,
): boolean {
  let lastOperator = ""
  let lastFarmer = ""
  for (const m of messages) {
    if (m.internal) continue
    if (m.author_role === "operator" && m.created_at > lastOperator) lastOperator = m.created_at
    else if (m.author_role === "farmer" && m.created_at > lastFarmer) lastFarmer = m.created_at
  }
  if (!lastOperator) return false
  const op = Date.parse(lastOperator)
  if (lastFarmer && Date.parse(lastFarmer) > op) return false
  const seen = seenAt ? Date.parse(seenAt) : NaN
  return !(Number.isFinite(seen) && seen >= op)
}

// ── 시스템 글 ────────────────────────────────────────────────────────────
// 상태 변경은 대화에 한 줄로 남는다. 본문에 문장을 넣지 않고 **코드**를 넣는다 — 농가 화면은
// 네 언어로, 운영자 화면은 운영자 말로 풀어 쓴다. (예전 줄은 한국어 문장 그대로 남아 있다.)

export type SystemMessage =
  | { kind: "status"; from: SupportStatus; to: SupportStatus }
  | { kind: "farmer_closed" }
  | { kind: "farmer_reopened" }

/** 시스템 글 본문(코드)을 만든다. */
export function systemMessageBody(m: SystemMessage): string {
  return m.kind === "status" ? `status:${m.from}:${m.to}` : m.kind
}

/** 시스템 글 본문을 읽는다. 코드가 아니면(예전에 문장으로 남긴 줄) null — 화면은 본문을 그대로 보여 준다. */
export function parseSystemMessage(body: unknown): SystemMessage | null {
  if (typeof body !== "string") return null
  if (body === "farmer_closed" || body === "farmer_reopened") return { kind: body }
  const m = /^status:([a-z_]+):([a-z_]+)$/.exec(body)
  if (m && isOneOf(SUPPORT_STATUSES, m[1]) && isOneOf(SUPPORT_STATUSES, m[2])) return { kind: "status", from: m[1], to: m[2] }
  return null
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
  typeof v === "string" && v !== "" ? truncateText(scrub(v), max) : null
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
    interval_s: num(d.interval_s),
    // 주기의 출처 — 운영자 화면이 요청 때와 지금을 같은 글자로 적게 함께 남긴다.
    interval_source: d.interval_source === "reported" || d.interval_source === "observed" ? d.interval_source : null,
    bridge_alive: bool(d.bridge_alive),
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
