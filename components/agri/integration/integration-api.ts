// 연동 상태 화면의 조회와 표시 도우미 — GET /api/agri/integration 을 쿠키 세션으로 부른다.
//
// 응답 모양은 서버(lib/integration-status.ts)가 정한다. 여기서는 type 만 가져온다.
import type {
  DeviceIntegration, DeviceState, FarmIntegration, IntegrationEventRow, IntegrationWarning,
} from "@/lib/integration-status"
import { agriApi, intlLocale } from "@/components/agri/forecast/forecast-api"

export type IntegrationResponse = FarmIntegration
export type LinkDevice = DeviceIntegration
export type LinkState = DeviceState
export type LinkWarning = IntegrationWarning
export type LinkEvent = IntegrationEventRow

export function fetchIntegration(farmId: string): Promise<IntegrationResponse> {
  return agriApi<IntegrationResponse>(`/integration?farm_id=${encodeURIComponent(farmId)}`)
}

/** 나쁜 것부터 — 끊김 → 늦어짐 → 아직 → 정상 → 꺼 둠. */
const STATE_ORDER: Record<LinkState, number> = { offline: 0, delayed: 1, never: 2, ok: 3, inactive: 4 }

export const deviceLabel = (d: Pick<LinkDevice, "tank_name" | "device_name">) => d.tank_name || d.device_name

export function sortDevices(devices: readonly LinkDevice[], locale: string): LinkDevice[] {
  const il = intlLocale(locale)
  return [...devices].sort((a, b) =>
    STATE_ORDER[a.state] - STATE_ORDER[b.state]
    || deviceLabel(a).localeCompare(deviceLabel(b), il, { numeric: true }))
}

export type Headline = "offline" | "delayed" | "ok" | "never"

/** 맨 위 답 한 줄 — 나쁜 것이 이긴다: 끊김 > 늦어짐 > 정상 > 아직. */
export function headlineOf(s: Pick<IntegrationResponse["summary"], "offline" | "delayed" | "ok">): Headline {
  if (s.offline > 0) return "offline"
  if (s.delayed > 0) return "delayed"
  if (s.ok > 0) return "ok"
  return "never"
}

/** 최근 24시간 수신율(%). 기대 건수를 모르면 null. */
export function ratePct(d: Pick<LinkDevice, "readings_24h" | "expected_24h">): number | null {
  if (!(d.expected_24h > 0)) return null
  return Math.max(0, Math.min(100, Math.round((d.readings_24h / d.expected_24h) * 100)))
}

/** 시계 어긋남(초) → 분. 1분 미만도 1로 적는다(경고가 뜬 이상 0분이라고 하지 않는다). */
export function skewMinutes(skewS: number | null | undefined): number {
  return Math.max(1, Math.round(Math.abs(skewS ?? 0) / 60))
}

/** ISO → "오후 3:05" 같은 시각만. */
export function clockTime(iso: string, locale: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "–"
  return d.toLocaleTimeString(intlLocale(locale), { hour: "2-digit", minute: "2-digit" })
}

/** A/S 요청 화면으로 — 진단은 서버가 붙이므로 주소에 기기 정보를 싣지 않는다. */
export const supportHref = (farmId: string) =>
  `/farm365/support?new=1&farm=${encodeURIComponent(farmId)}&category=connection`
