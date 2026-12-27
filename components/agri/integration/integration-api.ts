// 연동 상태 화면의 조회와 표시 도우미 — GET /api/agri/integration 을 쿠키 세션으로 부른다.
//
// 응답 모양은 서버(lib/integration-status.ts)가 정한다. 여기서는 type 만 가져온다.
import type {
  DeviceIntegration, DeviceState, FarmIntegration, IntegrationEventRow, IntegrationWarning,
} from "@/lib/integration-status"
import { hasBlockingWarning } from "@/lib/integration-status"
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

/** 사건 한 줄의 이름 — 카드 제목과 같은 말(베드 이름)로 적는다. 사건에 실린 device_name 은
 *  기기 등록 이름("araon-bed-3")이라 카드 어디에도 없어, 그대로 쓰면 어느 베드 일인지 알 수 없다.
 *  지금 목록에 없는 기기(지워짐)는 서버가 실어 준 이름으로 떨어진다. */
export function eventLabel(
  e: Pick<LinkEvent, "device_id" | "device_name"> & { tank_name?: string | null },
  devices: readonly Pick<LinkDevice, "device_id" | "tank_name" | "device_name">[],
): string {
  const d = e.device_id ? devices.find(x => x.device_id === e.device_id) : undefined
  return (d ? deviceLabel(d) : "") || e.tank_name || e.device_name || "—"
}

export function sortDevices(devices: readonly LinkDevice[], locale: string): LinkDevice[] {
  const il = intlLocale(locale)
  return [...devices].sort((a, b) =>
    STATE_ORDER[a.state] - STATE_ORDER[b.state]
    || deviceLabel(a).localeCompare(deviceLabel(b), il, { numeric: true }))
}

export type Headline = "offline" | "attention" | "delayed" | "ok" | "never"

/** 값이 멈췄거나 곧 멈출 경고(no_data·config_error)가 붙은, 꺼 두지 않은 기기 수. */
export function blockedCount(devices: readonly Pick<LinkDevice, "state" | "warnings">[]): number {
  return devices.filter(hasBlockingWarning).length
}

/**
 * 맨 위 답 한 줄 — 나쁜 것이 이긴다: 끊김 > 확인 필요 > 늦어짐 > 정상 > 아직.
 *
 * 상태 건수만 보면 안 된다. 연동기는 켜져 있는데 값이 한 번도 안 온 베드("아직" + no_data)나 설정 오류가
 * 난 베드(마지막 값이 아직 5분 안이라 "정상")가 있어도 "모든 베드의 값이 잘 들어오고 있습니다"가 된다.
 * 그런 경고가 하나라도 있으면 "확인 필요"(attention)다 — 카드·A/S 안내와 같은 말을 한다.
 */
export function headlineOf(
  s: Pick<IntegrationResponse["summary"], "offline" | "delayed" | "ok">,
  devices: readonly Pick<LinkDevice, "state" | "warnings">[] = [],
): Headline {
  if (s.offline > 0) return "offline"
  if (blockedCount(devices) > 0) return "attention"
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
