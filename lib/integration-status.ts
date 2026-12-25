// 연동 상태 판정 — 순수 함수만 둔다(DB·네트워크 없음). 화면·API·배치·시험이 같은 규칙을 쓴다.
// 설계: docs/plans/araon-commercial.md 4.2·4.3

/** 마지막 수신이 이 시간을 넘으면 "정상"이 아니다(관제·관리자 화면과 같은 기준). */
export const OFFLINE_AFTER_MS = 5 * 60_000
/** 이 시간을 넘으면 "끊김"이다. 그 사이는 "지연". */
export const DISCONNECTED_AFTER_MS = 30 * 60_000
/** 장비 시계가 이만큼(초) 넘게 어긋나면 경고한다. */
export const CLOCK_SKEW_WARN_S = 120

export type DeviceState = "ok" | "delayed" | "offline" | "never" | "inactive"
export type IntegrationWarning = "backlog" | "config_error" | "clock_skew" | "rejected"
export type IntegrationEventKind = "offline" | "recovered" | "error" | "restart" | "config_error" | "clock_skew"

/** 화면에 내보내는 하트비트 — 기기 키는 이 표에 애초에 없다. */
export interface HeartbeatView {
  agent: string
  version: string | null
  reported_at: string
  started_at: string | null
  outbox_pending: number
  outbox_oldest_at: string | null
  rejected_count: number
  last_error: string | null
  last_error_at: string | null
  last_sent_at: string | null
  clock_skew_s: number | null
  config_ok: boolean
  detail: Record<string, number | boolean | string>
}

export interface DeviceIntegration {
  device_id: string
  device_name: string
  tank_id: string
  tank_name: string | null
  state: DeviceState
  last_seen_at: string | null
  last_reading_at: string | null
  readings_24h: number
  expected_24h: number
  heartbeat: HeartbeatView | null
  warnings: IntegrationWarning[]
}

export interface IntegrationSummary {
  total: number
  ok: number
  delayed: number
  offline: number
  never: number
  inactive: number
}

export interface IntegrationEventRow {
  kind: IntegrationEventKind
  device_id: string | null
  device_name: string | null
  detail: string | null
  created_at: string
}

export interface FarmIntegration {
  farm_id: string
  farm_name: string | null
  generated_at: string
  summary: IntegrationSummary
  devices: DeviceIntegration[]
  events: IntegrationEventRow[]
  /** 하트비트·사건 표가 아직 없다(araon_service.sql 미실행). 기기 상태는 그래도 채운다. */
  tablesMissing: boolean
}

// ── 상태 판정 ────────────────────────────────────────────────────────────

/** 기기 한 대의 연동 상태. 경계값(정확히 5분·30분)은 더 나은 쪽에 넣는다. */
export function deviceState(
  now: number,
  device: { active?: boolean | null; last_seen_at?: string | null },
): DeviceState {
  if (device.active === false) return "inactive"
  const seen = device.last_seen_at ? Date.parse(device.last_seen_at) : NaN
  if (!Number.isFinite(seen)) return "never"
  const age = now - seen
  if (age <= OFFLINE_AFTER_MS) return "ok"
  if (age <= DISCONNECTED_AFTER_MS) return "delayed"
  return "offline"
}

/** 상태와 별개로 붙는 경고 사유. 하트비트가 없으면(브리지가 아닌 장비) 없다. */
export function deviceWarnings(
  heartbeat: Pick<HeartbeatView, "outbox_pending" | "config_ok" | "clock_skew_s" | "rejected_count"> | null | undefined,
): IntegrationWarning[] {
  if (!heartbeat) return []
  const out: IntegrationWarning[] = []
  if (heartbeat.outbox_pending > 0) out.push("backlog")
  if (heartbeat.config_ok === false) out.push("config_error")
  if (heartbeat.clock_skew_s != null && Math.abs(heartbeat.clock_skew_s) > CLOCK_SKEW_WARN_S) out.push("clock_skew")
  if (heartbeat.rejected_count > 0) out.push("rejected")
  return out
}

export function summarize(devices: readonly { state: DeviceState }[]): IntegrationSummary {
  const s: IntegrationSummary = { total: devices.length, ok: 0, delayed: 0, offline: 0, never: 0, inactive: 0 }
  for (const d of devices) s[d.state]++
  return s
}

/** 전송 주기(초)로 24시간 기대 건수를 낸다. 주기를 모르면 1분으로 본다. */
export function expected24h(intervalSeconds?: number | null): number {
  const sec = typeof intervalSeconds === "number" && Number.isFinite(intervalSeconds) && intervalSeconds >= 1
    ? intervalSeconds : 60
  return Math.round(86_400 / sec)
}

// ── 하트비트 본문 거르기 ─────────────────────────────────────────────────

const VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/
const MASK = "[가림]"
const SENSITIVE_NAME = /(key|token|secret|passw|authorization|credential)/i
const INT_MAX = 2_000_000_000

/** 문자열에 섞인 키·토큰을 가린다. 장비가 오류 문구에 요청 헤더를 그대로 실어 보낼 수 있다. */
export function maskSecrets(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${MASK}`)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, MASK)
    // 이름에 key·token 등이 든 `이름=값`, `이름: 값`
    .replace(
      /([A-Za-z0-9_-]*(?:key|token|secret|passw(?:or)?d|authorization)[A-Za-z0-9_-]*["']?\s*[:=]\s*["']?)([^\s"',;&]{4,})/gi,
      `$1${MASK}`,
    )
    // 기기 키는 48자 16진수다. 이름표 없이 섞여도 가린다.
    .replace(/\b[0-9a-f]{32,}\b/gi, MASK)
}

function cleanString(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null
  // 가린 뒤에 자른다 — 먼저 자르면 잘린 키 조각이 패턴을 빠져나간다.
  const s = maskSecrets(v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max * 4)).slice(0, max).trim()
  return s || null
}

function isoTime(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 40) return null
  const t = Date.parse(v)
  // 2000~2100년 밖은 시계가 초기화된 장비이거나 쓰레기 값이다.
  if (!Number.isFinite(t) || t < 946_684_800_000 || t > 4_102_444_800_000) return null
  return new Date(t).toISOString()
}

function count(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return 0
  return Math.min(Math.floor(v), INT_MAX)
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** 소스 통계 — 숫자·불리언·짧은 문자열만, 24칸까지. 중첩·배열·민감한 이름은 버린다. */
export function sanitizeDetail(v: unknown): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {}
  let n = 0
  for (const [k, x] of Object.entries(obj(v))) {
    if (n >= 24) break
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(k) || SENSITIVE_NAME.test(k)) continue
    if (typeof x === "number" && Number.isFinite(x)) out[k] = x
    else if (typeof x === "boolean") out[k] = x
    else if (typeof x === "string") {
      const s = cleanString(x, 80)
      if (s === null) continue
      out[k] = s
    } else continue
    n++
  }
  return out
}

/** integration_heartbeats 에 넣을 칸(device_id·reported_at 은 라우트가 붙인다). */
export interface HeartbeatInput {
  agent: string
  version: string | null
  device_time: string | null
  clock_skew_s: number | null
  started_at: string | null
  outbox_pending: number
  outbox_oldest_at: string | null
  rejected_count: number
  last_error: string | null
  last_error_at: string | null
  last_sent_at: string | null
  config_ok: boolean
  detail: Record<string, number | boolean | string>
}

/** 장비가 보낸 하트비트 본문을 저장할 모양으로 거른다. 모르는 키는 버린다. */
export function sanitizeHeartbeat(body: unknown, serverNowMs: number): HeartbeatInput {
  const b = obj(body)
  const outbox = obj(b.outbox)
  const lastError = obj(b.last_error)
  const deviceTime = isoTime(b.device_time)
  const version = typeof b.version === "string" && VERSION_RE.test(b.version.trim()) ? b.version.trim() : null
  let skew: number | null = null
  if (deviceTime) {
    const s = Math.round((Date.parse(deviceTime) - serverNowMs) / 1000)
    skew = Math.max(-INT_MAX, Math.min(INT_MAX, s))
  }
  return {
    agent: cleanString(b.agent, 40) ?? "unknown",
    version,
    device_time: deviceTime,
    clock_skew_s: skew,
    started_at: isoTime(b.started_at),
    outbox_pending: count(outbox.pending),
    outbox_oldest_at: isoTime(outbox.oldest_at),
    rejected_count: count(obj(b.rejected).count),
    last_error: cleanString(lastError.message, 300),
    last_error_at: isoTime(lastError.at),
    last_sent_at: isoTime(obj(b.sent).last_at),
    // 명시적으로 false 일 때만 설정 오류다. 칸이 빠졌다고 오류로 치지 않는다.
    config_ok: b.config_ok !== false,
    detail: sanitizeDetail(b.detail),
  }
}
