// 연동 상태 판정 — 순수 함수만 둔다(DB·네트워크 없음). 화면·API·배치·시험이 같은 규칙을 쓴다.
// 설계: docs/plans/araon-commercial.md 4.2·4.3

/** 마지막 수신이 이 시간을 넘으면 "정상"이 아니다(관제·관리자 화면과 같은 기준). */
export const OFFLINE_AFTER_MS = 5 * 60_000
/** 이 시간을 넘으면 "끊김"이다. 그 사이는 "지연". */
export const DISCONNECTED_AFTER_MS = 30 * 60_000
/** 장비 시계가 이만큼(초) 넘게 어긋나면 경고한다. */
export const CLOCK_SKEW_WARN_S = 120

/** 하트비트가 이 시간 안에 왔으면 "연동기는 살아 있다"(5분 주기 — 두 번 놓쳐도 봐준다). */
export const BRIDGE_ALIVE_MS = 15 * 60_000

export type DeviceState = "ok" | "delayed" | "offline" | "never" | "inactive"
/** no_data — 연동기(하트비트)는 살아 있는데 측정값이 들어오지 않는다. */
export type IntegrationWarning = "backlog" | "config_error" | "clock_skew" | "rejected" | "no_data"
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
  /** 측정값이 마지막으로 **도착한** 시각. 하트비트는 이 값을 움직이지 않는다 — 상태는 이것으로만 정한다. */
  last_seen_at: string | null
  /** 저장된 측정값 중 가장 늦은 측정 시각(recorded_at). */
  last_reading_at: string | null
  readings_24h: number
  /** 같은 기간에 왔어야 할 건수. **0 이면 모른다** — 화면은 수신율을 숨긴다. */
  expected_24h: number
  /** 전송 주기(초). 모르면 null. (서버는 늘 채운다 — 목업을 위해 선택 칸이다.) */
  interval_s?: number | null
  /** 주기를 어디서 알았나 — 브리지가 알려 줬거나(reported), 받은 값의 간격에서 쟀거나(observed). */
  interval_source?: "reported" | "observed" | null
  /** 연동기가 살아 있나(하트비트가 15분 안에 왔나). 하트비트가 없는 장비는 null. */
  bridge_alive?: boolean | null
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

/**
 * 기기 한 대의 연동 상태. 경계값(정확히 5분·30분)은 더 나은 쪽에 넣는다.
 *
 * `last_seen_at` 은 **측정값이 마지막으로 도착한 시각**이어야 한다(하트비트 시각이 아니다).
 * 연동기가 살아 있어도 값이 안 오면 끊김이다 — 농가가 보는 것은 값이지 연동기가 아니다.
 *
 * 전송 주기를 알면(intervalSeconds) 느리게 보내는 장비에 맞춰 기준을 늘린다:
 * 두 번 놓치기 전까지는 정상, 여섯 번 놓치면 끊김. 1분 주기 장비는 5분·30분 그대로다.
 */
export function deviceState(
  now: number,
  device: { active?: boolean | null; last_seen_at?: string | null },
  intervalSeconds?: number | null,
): DeviceState {
  if (device.active === false) return "inactive"
  const seen = device.last_seen_at ? Date.parse(device.last_seen_at) : NaN
  if (!Number.isFinite(seen)) return "never"
  const interval = validInterval(intervalSeconds)
  const okFor = interval ? Math.max(OFFLINE_AFTER_MS, interval * 2_500) : OFFLINE_AFTER_MS
  const offlineAfter = offlineAfterMs(interval)
  const age = now - seen
  if (age <= okFor) return "ok"
  if (age <= offlineAfter) return "delayed"
  return "offline"
}

/** 연동기가 살아 있나 — 하트비트를 서버가 받은 시각으로만 본다. 하트비트가 없으면 null. */
export function bridgeAlive(now: number, heartbeat: { reported_at?: string | null } | null | undefined): boolean | null {
  if (!heartbeat) return null
  const at = heartbeat.reported_at ? Date.parse(heartbeat.reported_at) : NaN
  return Number.isFinite(at) && now - at <= BRIDGE_ALIVE_MS
}

/**
 * 상태와 별개로 붙는 경고 사유. 하트비트가 없으면(브리지가 아닌 장비) 없다.
 * link 를 주면 "연동기는 살아 있는데 값이 안 온다"(no_data)도 가린다.
 */
export function deviceWarnings(
  heartbeat: Pick<HeartbeatView, "outbox_pending" | "config_ok" | "clock_skew_s" | "rejected_count"> | null | undefined,
  link?: { state: DeviceState; bridge_alive: boolean | null },
): IntegrationWarning[] {
  if (!heartbeat) return []
  const out: IntegrationWarning[] = []
  if (link && link.bridge_alive === true && (link.state === "offline" || link.state === "never")) out.push("no_data")
  if (heartbeat.outbox_pending > 0) out.push("backlog")
  if (heartbeat.config_ok === false) out.push("config_error")
  if (heartbeat.clock_skew_s != null && Math.abs(heartbeat.clock_skew_s) > CLOCK_SKEW_WARN_S) out.push("clock_skew")
  if (heartbeat.rejected_count > 0) out.push("rejected")
  return out
}

/** 농가에게 "다 잘 들어온다"고 말하면 안 되는 경고 — 기다려서 풀리지 않고 값이 멈췄거나 곧 멈춘다. */
export const BLOCKING_WARNINGS: readonly IntegrationWarning[] = ["no_data", "config_error"]

/** 이 기기에 막는 경고가 있나. 꺼 둔 기기는 세지 않는다(옛 하트비트의 경고가 남아 있을 수 있다). */
export function hasBlockingWarning(d: { state: DeviceState; warnings: readonly string[] }): boolean {
  return d.state !== "inactive" && d.warnings.some((w) => (BLOCKING_WARNINGS as readonly string[]).includes(w))
}

/**
 * 판정에 쓰는 전송 주기 — 화면(연동 상태)과 감시 배치가 **같은 것**을 쓴다.
 * 브리지가 알려 준 값이 먼저, 없으면 받은 값의 간격에서 잰 값.
 */
export function effectiveInterval(
  reportedS: number | null | undefined, observedS: number | null | undefined,
): { interval_s: number | null; interval_source: "reported" | "observed" | null } {
  const r = validInterval(reportedS)
  if (r != null) return { interval_s: r, interval_source: "reported" }
  const o = validInterval(observedS)
  return o != null ? { interval_s: o, interval_source: "observed" } : { interval_s: null, interval_source: null }
}

/** 끊김으로 치는 기준(ms) — deviceState 와 같은 식. 주기를 모르면 30분, 알면 여섯 번 놓칠 때까지. */
export function offlineAfterMs(intervalSeconds?: number | null): number {
  const interval = validInterval(intervalSeconds)
  return interval ? Math.max(DISCONNECTED_AFTER_MS, interval * 6_000) : DISCONNECTED_AFTER_MS
}

/**
 * "연동기는 켜져 있는데 값이 한 번도 안 왔다"를 알려도 되는가.
 *
 * 기기를 Farm365 에 먼저 등록하고 연동기는 나중에 다는 것이 보통이라, 기기를 만든 때(created_at)부터 세면
 * 연동기를 막 켠 순간(첫 하트비트 직후, 첫 측정값 전)에 "고장"이라고 알리게 된다. 그래서 **연동기가
 * 처음 신호를 보낸 때**(서버가 찍은 first_reported_at)부터 센다. 그 칸이 없는 DB 에서는 연동기가 말한
 * 시작 시각(started_at)을 쓰되, 장비 시계가 앞서 있을 수 있어 지금보다 뒤면 믿지 않는다(= 아직 기다린다).
 * 기다리는 시간은 끊김 기준과 같다 — 30분, 느린 장비는 주기 여섯 번(두 번 이상을 늘 보장한다).
 *
 * 연동기를 **다시 켠 때**에도 같은 여유를 준다: 처음 신호는 이틀 전이어도 방금 다시 켰다면 첫 값을 기다린다.
 * 그래서 처음 신호와 이번 시작 시각 중 **늦은 쪽**부터 센다. 시작 시각은 장비가 말한 값이라 서버가 잰
 * 시계 오차(clock_skew_s = 장비 시각 − 서버 시각)만큼 바로잡고, 그래도 지금보다 뒤면 쓰지 않는다.
 *
 * 다만 **계속 다시 켜지는** 연동기(죽었다 살아나기를 되풀이하거나 감시 프로그램이 10~20분마다 다시 켬)는
 * 켤 때마다 여유가 새로 생겨 영영 알림이 가지 않는다. 그래서 다시 켜기가 이어진 묶음의 첫 재시작
 * (restartSeriesStart — 서버가 남긴 restart 사건에서 찾는다)을 알면, 다시 켜서 미룰 수 있는 것은 그때부터
 * RESTART_GRACE_CAP_MS(2시간)까지로 막는다. 한 번 다시 켠 것은 묶음의 시작이 곧 이번 시작이라 그대로다.
 */
export function neverSentIsOverdue(
  now: number,
  beat: { first_reported_at?: string | null; started_at?: string | null; clock_skew_s?: number | null } | null | undefined,
  intervalSeconds?: number | null,
  restartSeriesStartMs?: number | null,
): boolean {
  const first = beat?.first_reported_at ? Date.parse(beat.first_reported_at) : NaN
  const skew = typeof beat?.clock_skew_s === "number" && Number.isFinite(beat.clock_skew_s) ? beat.clock_skew_s * 1000 : 0
  const started = (beat?.started_at ? Date.parse(beat.started_at) : NaN) - skew
  let since = first
  let fromRestart = false
  if (!Number.isFinite(first)) { since = started; fromRestart = true }
  else if (Number.isFinite(started) && started <= now && started > first) { since = started; fromRestart = true }
  if (fromRestart && typeof restartSeriesStartMs === "number" && Number.isFinite(restartSeriesStartMs)) {
    since = Math.min(since, restartSeriesStartMs + RESTART_GRACE_CAP_MS)
    if (Number.isFinite(first)) since = Math.max(since, first)
  }
  if (!Number.isFinite(since) || since > now) return false
  return now - since > offlineAfterMs(intervalSeconds)
}

/**
 * 다시 켜기로 "값이 한 번도 안 옴" 알림을 미룰 수 있는 최대 시간 — 이어진 재시작 묶음의 첫 재시작부터 2시간.
 * 2시간인 까닭: 설치·점검 때 몇 번 껐다 켜는 것은 넉넉히 덮고, 되풀이해 죽는 연동기는 반나절 안에 드러나게.
 * (그 뒤에도 평소 여유 30분·느린 장비는 주기 여섯 번은 그대로 기다린다.)
 */
export const RESTART_GRACE_CAP_MS = 2 * 60 * 60_000
/** restart 사건은 15분 칸에 한 번만 남는다(/api/sensors/heartbeat) — 묶음을 이을 때 그만큼 틈을 더 봐준다. */
const RESTART_EVENT_SLOT_MS = 15 * 60_000

/** 재시작 묶음을 잇는 틈 — 이보다 오래 켜져 있었다면 그사이 "값이 안 옴" 알림이 나갔을 것이므로 묶음이 끊긴다. */
export function restartSeriesGapMs(intervalSeconds?: number | null): number {
  return offlineAfterMs(intervalSeconds) + RESTART_EVENT_SLOT_MS
}

/**
 * 지금까지 **이어진** 재시작 묶음의 첫 재시작 시각(ms). restart 사건 시각들을 받아, 지금에서 거꾸로
 * 틈(restartSeriesGapMs) 안에 이어지는 것만 따라간다. 이어지는 것이 없으면 null.
 */
export function restartSeriesStart(
  now: number, restartAts: (string | null | undefined)[], intervalSeconds?: number | null,
): number | null {
  const gap = restartSeriesGapMs(intervalSeconds)
  const times = restartAts.map((t) => (t ? Date.parse(t) : NaN)).filter((t) => Number.isFinite(t) && t <= now).sort((a, b) => b - a)
  let head = now
  for (const t of times) {
    if (head - t > gap) break
    head = t
  }
  return head === now ? null : head
}

/**
 * 끊겼던 기기가 **돌아왔나** — 끊김 사건을 남긴 뒤에 측정값이 실제로 도착했을 때만이다.
 * 상태만 보면 안 된다: 연동기가 주기를 길게 보고하면 값이 하나도 안 왔는데도 기준이 늘어나 "정상"이 된다.
 */
export function recoveredSince(lastSeenAt: string | null | undefined, offlineEventAt: string | null | undefined): boolean {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN
  const off = offlineEventAt ? Date.parse(offlineEventAt) : NaN
  return Number.isFinite(seen) && Number.isFinite(off) && seen > off
}

// ── "지금 값"인가 ────────────────────────────────────────────────────────

/** 서버 시각보다 이만큼까지 앞선 줄은 "지금 있는 줄"로 친다(분 칸 반올림·몇 초 빠른 시계). */
export const CURRENT_TOLERANCE_MS = 60_000
/** 측정 시각이 서버 시각에서 이 안쪽이면 "방금 잰 값"이다. */
export const NEAR_NOW_MS = 2 * 60_000

/**
 * 이 측정(recordedAtMs)을 밀어내는 "더 새 줄"을 찾을 범위. `until` 이 null 이면 위쪽 끝이 없다.
 *
 * 미래 시각이 찍힌 줄(5분까지는 보낸 그대로 저장한다)을 그대로 "더 새 줄"로 치면, 시계가 잠깐 앞섰다가
 * 바로잡힌 장비는 그 시각이 지날 때까지 방금 잰 값이 모두 "옛 값" 취급을 받아 경보가 열리지도 닫히지도
 * 않는다. 그래서 **방금 잰 값**(측정 시각이 서버 시각 ±2분 안)은 서버 시각 + 1분보다 뒤에 찍힌 줄을
 * 보지 않는다. 밀린 옛 값(2분보다 오래된 줄)은 예전대로 더 새 줄이 하나라도 있으면 저장만 한다 —
 * 시계가 꾸준히 앞선 장비가 지금 값 뒤에 밀린 값을 보낼 때 옛 값이 경보를 닫지 않게.
 */
export function supersedeWindow(recordedAtMs: number, nowMs: number): { after: string; until: string | null } {
  const nearNow = Math.abs(nowMs - recordedAtMs) <= NEAR_NOW_MS
  return {
    after: new Date(recordedAtMs).toISOString(),
    until: nearNow ? new Date(nowMs + CURRENT_TOLERANCE_MS).toISOString() : null,
  }
}

/** supersedeWindow 와 같은 규칙을 값으로 — 다른 줄(otherMs)이 이 측정을 "옛 값"으로 만드는가. */
export function isSupersededBy(recordedAtMs: number, nowMs: number, otherMs: number): boolean {
  const w = supersedeWindow(recordedAtMs, nowMs)
  return otherMs > recordedAtMs && (w.until === null || otherMs <= Date.parse(w.until))
}

export function summarize(devices: readonly { state: DeviceState }[]): IntegrationSummary {
  const s: IntegrationSummary = { total: devices.length, ok: 0, delayed: 0, offline: 0, never: 0, inactive: 0 }
  for (const d of devices) s[d.state]++
  return s
}

/** 쓸 수 있는 전송 주기(1초~하루)만 통과시킨다. 아니면 null. */
function validInterval(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 86_400 ? v : null
}

/** 브리지가 하트비트 detail.interval_s 로 알려 준 전송 주기(초). 없거나 이상하면 null. */
export function reportedIntervalS(heartbeat: { detail?: Record<string, unknown> | null } | null | undefined): number | null {
  return validInterval(heartbeat?.detail?.interval_s)
}

/**
 * 받은 측정 시각들에서 전송 주기(초)를 잰다 — 이웃한 간격의 중앙값.
 * 끊겼던 구간(큰 간격)이 섞여도 중앙값은 평소 주기를 가리킨다. 표본이 6개 미만이면 모른다(null).
 */
export function observedIntervalS(recordedAts: readonly (string | null | undefined)[]): number | null {
  const times = recordedAts.map((v) => (v ? Date.parse(v) : NaN)).filter(Number.isFinite).sort((a, b) => a - b)
  const gaps: number[] = []
  for (let i = 1; i < times.length; i++) if (times[i] > times[i - 1]) gaps.push(times[i] - times[i - 1])
  if (gaps.length < 5) return null
  gaps.sort((a, b) => a - b)
  const mid = gaps.length >> 1
  const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2
  return validInterval(Math.round(median / 1000))
}

/**
 * 최근 24시간에 왔어야 할 건수. **모르면 0** — 화면은 수신율을 숨긴다.
 *
 *  · 주기를 모르면 0. 예전처럼 1분으로 치면 5분 주기 장비가 멀쩡한데도 20%로 보인다.
 *  · 처음 값이 온 지 24시간이 안 된 장비는 그때부터만 센다(설치 2시간 된 장비가 8%로 보이지 않게).
 *  · 그 기간이 주기 세 번에 못 미치면 아직 판단할 수 없다 — 0.
 */
export function expected24h(
  intervalSeconds?: number | null,
  window?: { nowMs: number; firstAtMs?: number | null },
): number {
  const sec = validInterval(intervalSeconds)
  if (!sec) return 0
  let spanMs = 86_400_000
  if (window && typeof window.firstAtMs === "number" && Number.isFinite(window.firstAtMs)) {
    spanMs = Math.max(0, Math.min(spanMs, window.nowMs - window.firstAtMs))
  }
  const n = Math.floor(spanMs / (sec * 1000))
  return n >= 3 ? n : 0
}

/**
 * 글을 max 글자(UTF-16 단위)로 자른다 — 짝 잃은 대리 문자(이모지 반쪽)를 남기지 않는다.
 * 반쪽이 남으면 JSON 에 `\ud83d` 로 실려 Postgres 가 거절하고, 그 한 글자 때문에 저장이 통째로 실패한다.
 */
export function truncateText(text: string, max: number): string {
  return wellFormed(text.slice(0, Math.max(0, max)))
}

/** 짝 잃은 대리 문자를 지운다(입력에 처음부터 섞여 온 것도). */
export function wellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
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
  const s = truncateText(maskSecrets(wellFormed(v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max * 4)), max).trim()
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
