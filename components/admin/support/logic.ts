// A/S 요청(운영자) 화면의 순수 계산 — 라벨·응대 경과·진단 스냅숏 읽기·요청 때↔지금 견주기.
// 시각은 모두 인자로 받는다. 시험: tests/agri/admin-console-support.test.ts
import type { FarmIntegration } from "@/lib/integration-status"
import {
  OPEN_STATUSES, parseSystemMessage, type ServiceRequestMessage, type SupportCategory, type SupportPriority, type SupportStatus,
} from "@/lib/support"
import {
  deviceFacts, durationLabel, isDeviceState,
  type FactKey, type LooseDevice, type LooseHeartbeat, type Tone,
} from "@/components/admin/integration/logic"

// ── API 응답 모양 (app/api/admin/support/**) ─────────────────────────────

export interface QueueRequest {
  id: string
  ticket_no: number
  farm_id: string
  category: SupportCategory
  title: string
  status: SupportStatus
  priority: SupportPriority
  assignee: string | null
  created_at: string
  updated_at: string
  first_response_at: string | null
  resolved_at: string | null
  farm_name: string
  /** 가린 이메일 */
  requester: string
  elapsed_min: number
  awaiting_first_response: boolean
}

export interface QueueResponse {
  generated_at: string
  counts: Partial<Record<SupportStatus, number>>
  requests: QueueRequest[]
}

export interface TicketRequest {
  id: string
  ticket_no: number
  farm_id: string
  category: SupportCategory
  title: string
  body: string
  contact: string | null
  status: SupportStatus
  priority: SupportPriority
  assignee: string | null
  created_at: string
  updated_at: string
  first_response_at: string | null
  resolved_at: string | null
  /** 해결·닫힘이 된 때. 칸이 아직 없는 DB 에서는 오지 않는다. */
  closed_at?: string | null
  /** 농가가 이 요청을 마지막으로 열어 본 때. null = 아직 안 열어 봄. */
  farmer_seen_at?: string | null
  requester: string
  requester_id: string
}

export interface TicketResponse {
  request: TicketRequest
  farm: { id: string; name: string | null; location: string | null } | null
  messages: ServiceRequestMessage[]
  diagnostics: unknown
  current: FarmIntegration | null
}

// ── 처리 폼 ──────────────────────────────────────────────────────────────

export interface ControlsForm { status: SupportStatus; priority: SupportPriority; assignee: string }

/** 서버 값이 바뀌어 들어왔을 때 처리 폼을 맞춘다 — **손대지 않은 칸만** 새 값으로 옮긴다.
 *  운영자가 고쳐 놓고 아직 저장하지 않은 칸(로컬 값 ≠ 예전 서버 값)은 그대로 둔다.
 *  (농가가 답글을 달아 상태만 바뀌었는데 적어 둔 우선순위·담당이 지워지면 안 된다.) */
export function rebaseControls(
  local: ControlsForm,
  base: Pick<TicketRequest, "status" | "priority" | "assignee">,
  saved: Pick<TicketRequest, "status" | "priority" | "assignee">,
): ControlsForm {
  return {
    status: local.status === base.status ? saved.status : local.status,
    priority: local.priority === base.priority ? saved.priority : local.priority,
    assignee: local.assignee.trim() === (base.assignee ?? "") ? saved.assignee ?? "" : local.assignee,
  }
}

export type ControlField = "status" | "priority" | "assignee"

/**
 * 고쳐 놓고 저장하지 않은 칸 가운데 **서버 값도 그 사이 바뀐** 칸.
 * rebaseControls 는 그런 칸의 로컬 값을 남긴다 — 그대로 저장하면 남(농가·다른 운영자)이 바꾼 값을 말없이
 * 덮어쓴다(농가가 닫은 요청을 운영자가 모르고 '해결됨'으로 되돌리는 경우). 화면은 이 칸들을 알리고,
 * 서버 값을 따를지 덮어쓸지 고르게 한 뒤에만 저장을 연다. 로컬 값이 새 서버 값과 같으면 다툴 것이 없다.
 */
export function controlConflicts(
  local: ControlsForm,
  base: Pick<TicketRequest, "status" | "priority" | "assignee">,
  saved: Pick<TicketRequest, "status" | "priority" | "assignee">,
): ControlField[] {
  const out: ControlField[] = []
  if (local.status !== base.status && saved.status !== base.status && local.status !== saved.status) out.push("status")
  if (local.priority !== base.priority && saved.priority !== base.priority && local.priority !== saved.priority) out.push("priority")
  const mine = local.assignee.trim()
  if (mine !== (base.assignee ?? "") && (saved.assignee ?? "") !== (base.assignee ?? "") && mine !== (saved.assignee ?? "")) out.push("assignee")
  return out
}

// ── 라벨 ─────────────────────────────────────────────────────────────────

export const STATUS_LABEL: Record<SupportStatus, string> = {
  open: "접수됨", in_progress: "확인 중", waiting_user: "답변 기다림", resolved: "해결됨", closed: "닫힘",
}

/** open 이 빨강인 것은 "아직 아무도 안 봤다"는 뜻이다. */
export const STATUS_TONE: Record<SupportStatus, Tone> = {
  open: "danger", in_progress: "warn", waiting_user: "idle", resolved: "ok", closed: "idle",
}

/** 대화 사이의 기록 한 줄 — 서버는 코드로 저장한다(`status:open:closed` 등). 운영자 말로 푼다.
 *  코드가 아닌 옛 줄은 그대로 보인다. */
export function systemMessageLabel(body: string): string {
  const m = parseSystemMessage(body)
  if (!m) return body
  if (m.kind === "farmer_closed") return "농가가 요청을 닫았습니다"
  if (m.kind === "farmer_reopened") return "농가가 요청을 다시 열었습니다"
  return `상태: ${STATUS_LABEL[m.from]} → ${STATUS_LABEL[m.to]}`
}

/** 농가가 마지막 공개 답글을 읽었나 — 답을 보냈는데 반응이 없을 때 "아직 안 읽음"인지 가린다.
 *  공개 답글이 없거나 열람 시각 칸이 없으면(undefined) null. */
export function farmerReadState(
  messages: readonly Pick<ServiceRequestMessage, "author_role" | "internal" | "created_at">[],
  farmerSeenAt: string | null | undefined,
): "read" | "unread" | null {
  if (farmerSeenAt === undefined) return null
  let last = ""
  for (const m of messages) if (m.author_role === "operator" && !m.internal && m.created_at > last) last = m.created_at
  if (!last) return null
  const seen = farmerSeenAt ? Date.parse(farmerSeenAt) : NaN
  return Number.isFinite(seen) && seen >= Date.parse(last) ? "read" : "unread"
}

export const PRIORITY_LABEL: Record<SupportPriority, string> = {
  urgent: "긴급", high: "높음", normal: "보통", low: "낮음",
}

export const CATEGORY_LABEL: Record<SupportCategory, string> = {
  connection: "연결", data: "측정값", install: "설치", account: "계정", other: "기타",
}

// ── 응대 경과 ────────────────────────────────────────────────────────────

const WARN_AFTER_MIN = 4 * 60
const LATE_AFTER_MIN = 24 * 60

export interface ElapsedInfo {
  minutes: number
  label: string
  /** 첫 답글을 기다리는 동안만 색을 준다. 그 밖에는 null(중립). */
  tone: Tone | null
  /** 24시간 넘게 첫 답글이 없다 — 색과 함께 "응대 지연" 글자를 붙인다. */
  late: boolean
  awaiting: boolean
}

/** 접수 후 경과. 첫 공개 답글 전의 열린 요청은 지금까지, 끝난 요청은 끝난 때까지 센다. */
export function elapsedInfo(
  r: Pick<QueueRequest, "created_at" | "updated_at" | "first_response_at" | "resolved_at" | "status">,
  nowMs: number,
): ElapsedInfo {
  const created = Date.parse(r.created_at)
  const isOpen = OPEN_STATUSES.includes(r.status)
  const end = isOpen ? nowMs : Date.parse(r.resolved_at ?? r.updated_at)
  const raw = (end - created) / 60_000
  const minutes = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0
  const awaiting = isOpen && !r.first_response_at
  const late = awaiting && minutes > LATE_AFTER_MIN
  return {
    minutes,
    label: durationLabel(minutes),
    tone: !awaiting ? null : late ? "danger" : minutes > WARN_AFTER_MIN ? "warn" : null,
    late,
    awaiting,
  }
}

// ── 진단 스냅숏 ──────────────────────────────────────────────────────────

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null)
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null)
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null)

export interface SnapshotEvent {
  kind: string | null
  device_name: string | null
  detail: string | null
  created_at: string | null
}

export interface Snapshot {
  generated_at: string | null
  tables_missing: boolean
  devices: LooseDevice[]
  events: SnapshotEvent[]
}

function snapshotHeartbeat(v: unknown): LooseHeartbeat | null {
  const h = rec(v)
  if (!h) return null
  const detail: Record<string, number | boolean | string> = {}
  for (const [k, x] of Object.entries(rec(h.detail) ?? {})) {
    if (typeof x === "number" || typeof x === "boolean" || typeof x === "string") detail[k] = x
  }
  return {
    agent: str(h.agent), version: str(h.version), reported_at: str(h.reported_at),
    outbox_pending: num(h.outbox_pending), outbox_oldest_at: str(h.outbox_oldest_at),
    rejected_count: num(h.rejected_count), last_error: str(h.last_error), last_error_at: str(h.last_error_at),
    clock_skew_s: num(h.clock_skew_s), config_ok: bool(h.config_ok), detail,
  }
}

/** 티켓에 붙은 진단(jsonb)을 화면이 쓰는 모양으로 읽는다. 첨부가 없거나 모양이 다르면 null. */
export function parseSnapshot(diagnostics: unknown): Snapshot | null {
  const src = rec(diagnostics)
  if (!src || !Array.isArray(src.devices)) return null
  const devices = src.devices.flatMap((v): LooseDevice[] => {
    const d = rec(v)
    if (!d) return []
    return [{
      device_id: str(d.device_id), device_name: str(d.device_name), tank_name: str(d.tank_name),
      state: isDeviceState(d.state) ? d.state : null,
      last_seen_at: str(d.last_seen_at), readings_24h: num(d.readings_24h), expected_24h: num(d.expected_24h),
      interval_s: num(d.interval_s), interval_source: str(d.interval_source), bridge_alive: bool(d.bridge_alive),
      warnings: Array.isArray(d.warnings) ? d.warnings.filter((w): w is string => typeof w === "string") : [],
      heartbeat: snapshotHeartbeat(d.heartbeat),
    }]
  })
  const events = (Array.isArray(src.events) ? src.events : []).flatMap((v): SnapshotEvent[] => {
    const e = rec(v)
    return e ? [{ kind: str(e.kind), device_name: str(e.device_name), detail: str(e.detail), created_at: str(e.created_at) }] : []
  })
  return { generated_at: str(src.generated_at), tables_missing: src.tables_missing === true, devices, events }
}

export interface CompareRow {
  key: FactKey
  label: string
  /** 요청할 때. 그때 없던 기기면 null */
  before: string | null
  /** 지금. 지금은 없는 기기면 null */
  now: string | null
  changed: boolean
  mono?: boolean
}

export interface DeviceCompare {
  /** 목록 key — 기기 id 가 없는 옛 스냅숏 줄은 순번으로 만든다 */
  id: string
  name: string
  tank_name: string | null
  before: LooseDevice | null
  now: LooseDevice | null
  rows: CompareRow[]
}

/**
 * 요청 때 스냅숏과 지금 상태를 기기별로 짝짓는다(기기 id 기준).
 * 지금 있는 기기를 먼저, 그 뒤에 스냅숏에만 남은(지워진) 기기를 둔다.
 */
export function compareDevices(snapshot: Snapshot | null, current: FarmIntegration | null, nowMs: number): DeviceCompare[] {
  const snapMs = snapshot?.generated_at ? Date.parse(snapshot.generated_at) : NaN
  const beforeById = new Map<string, LooseDevice>()
  const unmatched: LooseDevice[] = []
  for (const d of snapshot?.devices ?? []) {
    if (d.device_id && !beforeById.has(d.device_id)) beforeById.set(d.device_id, d)
    else unmatched.push(d)
  }

  const build = (id: string, before: LooseDevice | null, now: LooseDevice | null): DeviceCompare => {
    const b = before ? deviceFacts(before, snapMs) : null
    const n = now ? deviceFacts(now, nowMs) : null
    const base = (n ?? b)!
    return {
      id,
      name: now?.device_name || before?.device_name || "이름 없는 기기",
      tank_name: now?.tank_name ?? before?.tank_name ?? null,
      before, now,
      rows: base.map((f, i): CompareRow => ({
        key: f.key, label: f.label,
        before: b ? b[i].value : null,
        now: n ? n[i].value : null,
        changed: !!b && !!n && b[i].cmp !== n[i].cmp,
        ...(f.mono ? { mono: true } : {}),
      })),
    }
  }

  const out: DeviceCompare[] = []
  for (const d of current?.devices ?? []) {
    const before = beforeById.get(d.device_id) ?? null
    beforeById.delete(d.device_id)
    out.push(build(d.device_id, before, d))
  }
  for (const [id, d] of beforeById) out.push(build(id, d, null))
  unmatched.forEach((d, i) => out.push(build(`snapshot-${i}`, d, null)))
  return out
}
