// 연동 관제(운영자) 화면의 순수 계산 — 라벨·경과 표기·기기 한 대의 사실 줄·농장별 집계.
// 시각은 모두 인자로 받는다(렌더 중 시계를 읽지 않게). 시험: tests/agri/admin-console-support.test.ts
import {
  bridgeAlive,
  type DeviceState, type FarmIntegration, type IntegrationSummary, type IntegrationWarning,
} from "@/lib/integration-status"

export type Tone = "ok" | "warn" | "danger" | "idle"

export const LINK_STATE_LABEL: Record<DeviceState, string> = {
  ok: "정상", delayed: "늦어짐", offline: "끊김", never: "아직 안 들어옴", inactive: "꺼 둠",
}

export const LINK_STATE_TONE: Record<DeviceState, Tone> = {
  ok: "ok", delayed: "warn", offline: "danger", never: "idle", inactive: "idle",
}

const DEVICE_STATES: readonly string[] = ["ok", "delayed", "offline", "never", "inactive"]
export function isDeviceState(v: unknown): v is DeviceState {
  return typeof v === "string" && DEVICE_STATES.includes(v)
}

/** 기준 시각(refMs)에서 본 "n분 전". 스냅숏은 요청 시각을, 지금 상태는 현재 시각을 기준으로 준다. */
export function ageLabel(refMs: number, iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t) || !Number.isFinite(refMs)) return "—"
  const mins = Math.floor((refMs - t) / 60_000)
  if (mins < 1) return "방금 전"
  if (mins < 60) return `${mins}분 전`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}시간 전`
  return `${Math.floor(hrs / 24)}일 전`
}

/** 분 → "45분", "3시간 20분", "2일 4시간". */
export function durationLabel(minutes: number): string {
  const m = Math.max(0, Math.floor(Number.isFinite(minutes) ? minutes : 0))
  if (m < 60) return `${m}분`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d}일 ${h % 24}시간` : `${d}일`
}

/** 장비 시계 − 서버 시계. 양수면 장비가 앞선다. */
export function skewLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—"
  const abs = Math.abs(seconds)
  if (abs < 1) return "0초"
  const size = abs < 120 ? `${Math.round(abs)}초` : durationLabel(abs / 60)
  return `${size} ${seconds > 0 ? "빠름" : "느림"}`
}

const num = new Intl.NumberFormat("ko-KR")

// ── 기기 한 대 ───────────────────────────────────────────────────────────

/** 지금 상태(DeviceIntegration)와 요청 때 스냅숏(칸이 비어 있을 수 있다)을 함께 받는 느슨한 모양. */
export interface LooseHeartbeat {
  agent?: string | null
  version?: string | null
  reported_at?: string | null
  outbox_pending?: number | null
  outbox_oldest_at?: string | null
  rejected_count?: number | null
  last_error?: string | null
  last_error_at?: string | null
  clock_skew_s?: number | null
  config_ok?: boolean | null
  detail?: Record<string, number | boolean | string> | null
}

export interface LooseDevice {
  device_id?: string | null
  device_name?: string | null
  tank_name?: string | null
  state?: DeviceState | null
  last_seen_at?: string | null
  readings_24h?: number | null
  expected_24h?: number | null
  /** 전송 주기(초)와 그 출처. 예전 스냅숏에는 없다. */
  interval_s?: number | null
  interval_source?: string | null
  /** 연동기가 살아 있나. 예전 스냅숏에는 없어 하트비트 시각으로 다시 잰다. */
  bridge_alive?: boolean | null
  warnings?: readonly string[] | null
  heartbeat?: LooseHeartbeat | null
}

export type FactKey = "state" | "last_seen" | "bridge" | "rate" | "backlog" | "rejected" | "skew" | "version" | "config" | "error"

export interface DeviceFact {
  key: FactKey
  label: string
  value: string
  /** 두 시점을 견줄 때 쓰는 값 — 표기가 같아도 뜻이 다른 경우(오류 시각)를 가른다. */
  cmp: string
  /** 원문 그대로 보이는 줄(오류 문구) */
  mono?: boolean
}

/** 기기 한 대를 A/S 가 보는 줄로 푼다. 하트비트가 없으면(브리지가 아닌 장비) 그 줄은 "—". */
export function deviceFacts(d: LooseDevice, refMs: number): DeviceFact[] {
  const hb = d.heartbeat ?? null
  const fact = (key: FactKey, label: string, value: string, cmp = value, mono = false): DeviceFact =>
    ({ key, label, value, cmp, ...(mono ? { mono } : {}) })

  const seen = ageLabel(refMs, d.last_seen_at)
  const count = d.readings_24h ?? null
  const expected = d.expected_24h ?? null
  // 기대 건수 0 = 주기를 모른다(또는 막 설치했다) — 비율을 지어내지 않고 받은 건수만 적는다.
  const interval = d.interval_s && d.interval_s > 0
    ? ` · ${num.format(d.interval_s)}초 주기${d.interval_source === "reported" ? "(연동기 보고)" : d.interval_source === "observed" ? "(받은 값으로 추정)" : ""}`
    : ""
  const rate = count == null
    ? "—"
    : expected && expected > 0
      ? `${num.format(count)} / ${num.format(expected)} (${Math.min(100, Math.round((count / expected) * 100))}%)${interval}`
      : `${num.format(count)}건 (기대 건수 모름)${interval}`

  // 측정값 수신(last_seen)과 따로 본다 — 연동기만 살아 있고 값은 안 오는 경우를 가르는 줄이다.
  const alive = d.bridge_alive ?? bridgeAlive(refMs, hb)
  const bridge = !hb || alive == null
    ? "—"
    : `${alive ? "살아 있음" : "응답 없음"} (${ageLabel(refMs, hb.reported_at)})`

  const pending = hb?.outbox_pending ?? null
  const backlog = pending == null
    ? "—"
    : pending > 0 && hb?.outbox_oldest_at
      ? `${num.format(pending)}줄 (가장 오래된 것 ${ageLabel(refMs, hb.outbox_oldest_at)})`
      : `${num.format(pending)}줄`

  const version = hb ? [hb.agent, hb.version].filter(Boolean).join(" ") || "—" : "—"
  const error = hb?.last_error
    ? `${hb.last_error_at ? `(${ageLabel(refMs, hb.last_error_at)}) ` : ""}${hb.last_error}`
    : hb ? "없음" : "—"

  return [
    fact("state", "상태", d.state ? LINK_STATE_LABEL[d.state] : "—"),
    fact("last_seen", "마지막 수신", seen),
    fact("bridge", "연동기", bridge, !hb || alive == null ? "—" : alive ? "alive" : "silent"),
    // 견줄 때는 숫자만 본다 — 주기의 출처 표기("(연동기 보고)")는 옛 스냅숏에 없어, 글자째 견주면
    // 숫자가 같아도 "(바뀜)"이 된다.
    fact("rate", "24시간 수신", rate, count == null ? "—" : `${count}/${expected ?? 0}/${d.interval_s ?? 0}`),
    fact("backlog", "밀린 줄", backlog, pending == null ? "—" : String(pending)),
    fact("rejected", "거절 누계", hb?.rejected_count == null ? "—" : `${num.format(hb.rejected_count)}건`),
    fact("skew", "시계 차이", hb ? skewLabel(hb.clock_skew_s) : "—"),
    fact("version", "버전", version),
    fact("config", "설정", hb?.config_ok == null ? "—" : hb.config_ok ? "정상" : "오류로 멈춤"),
    fact("error", "마지막 오류", error, hb?.last_error ? `${hb.last_error_at ?? ""}|${hb.last_error}` : error, true),
  ]
}

// ── 농장별 집계 ──────────────────────────────────────────────────────────

const WARNING_ORDER: readonly IntegrationWarning[] = ["no_data", "config_error", "backlog", "rejected", "clock_skew"]

export interface FleetRow {
  farm_id: string
  farm_name: string
  summary: IntegrationSummary
  devices: FarmIntegration["devices"]
  /** 밀린 줄 합계 */
  backlog: number
  /** 끊긴 기기 중 가장 오래전에 멈춘 것의 마지막 수신 시각 */
  oldestOfflineAt: string | null
  warnings: IntegrationWarning[]
  versions: string[]
  /** 가장 최근 오류 */
  lastError: { message: string; at: string | null; device: string } | null
  /** 손봐야 할 것이 있는 농장 */
  problem: boolean
}

export function fleetRows(farms: readonly FarmIntegration[]): FleetRow[] {
  const rows = farms.map((f): FleetRow => {
    let backlog = 0
    let oldestOfflineAt: string | null = null
    let lastError: FleetRow["lastError"] = null
    // 하트비트는 오는데 측정값이 한 번도 안 들어온 기기 — 매핑·키 문제일 가능성이 크다.
    let silentBridge = false
    const warnings = new Set<IntegrationWarning>()
    const versions = new Set<string>()
    for (const d of f.devices) {
      for (const w of d.warnings) warnings.add(w)
      if (d.state === "offline" && d.last_seen_at && (!oldestOfflineAt || d.last_seen_at < oldestOfflineAt)) {
        oldestOfflineAt = d.last_seen_at
      }
      const hb = d.heartbeat
      if (!hb) continue
      backlog += hb.outbox_pending
      if (hb.version) versions.add(hb.version)
      if (d.state === "never") silentBridge = true
      if (hb.last_error && (!lastError || (hb.last_error_at ?? "") > (lastError.at ?? ""))) {
        lastError = { message: hb.last_error, at: hb.last_error_at, device: d.device_name }
      }
    }
    return {
      farm_id: f.farm_id,
      farm_name: f.farm_name ?? "",
      summary: f.summary,
      devices: f.devices,
      backlog,
      oldestOfflineAt,
      warnings: WARNING_ORDER.filter(w => warnings.has(w)),
      versions: [...versions].sort(),
      lastError,
      problem: f.summary.offline > 0 || f.summary.delayed > 0 || warnings.size > 0 || silentBridge,
    }
  })
  // 끊김 많은 농장 → 늦어짐 많은 농장 → 이름
  return rows.sort((a, b) =>
    b.summary.offline - a.summary.offline ||
    b.summary.delayed - a.summary.delayed ||
    a.farm_name.localeCompare(b.farm_name, "ko"))
}

export function fleetTotals(rows: readonly FleetRow[]): IntegrationSummary {
  const t: IntegrationSummary = { total: 0, ok: 0, delayed: 0, offline: 0, never: 0, inactive: 0 }
  for (const r of rows) {
    t.total += r.summary.total; t.ok += r.summary.ok; t.delayed += r.summary.delayed
    t.offline += r.summary.offline; t.never += r.summary.never; t.inactive += r.summary.inactive
  }
  return t
}
