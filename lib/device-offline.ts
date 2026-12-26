// 센서 수신이 끊겼는지 판정한다 — **순수 함수만** 둔다(React·Supabase·환경변수 없음).
//
// 왜 한 곳에 모으나
// -----------------
// 같은 물음이 세 곳에서 나온다. 화면("이 값이 지금 값인가"), 홈의 수조 집계("정상이라고
// 세어도 되나"), 스케줄러 라우트("끊김 알림을 만들 때인가"). 화면마다 조건을 따로 적으면
// 한쪽만 고쳐져 어긋나고, 그 어긋남은 "몇 시간 전 값이 초록색으로 남는" 식으로 조용히 틀린다.
//
// 검사: node --experimental-strip-types scripts/check-freshness.mjs

/** 화면 — 마지막 수신 뒤 이만큼 지나면 값을 흐리게 하고 "수신 끊김"을 붙인다(분).
 *  장비는 1분마다 올린다. 10분이면 재시작·잠깐의 통신 끊김은 넘기고 실제 정지는 잡는다. */
export const STALE_AFTER_MIN = 10

/** 알림·푸시 — 이만큼 끊기면 알린다(분). 화면 표시보다 길게 둔다 — 휴대폰을 울리는 일은
 *  잠깐의 끊김(공유기 재부팅·장비 업데이트)으로 일어나면 안 된다. */
export const OFFLINE_AFTER_MIN = 30

/** 이보다 오래 죽어 있던 기기는 **방치 기기**로 보고 알림 판정에서 뺀다(일) — 새 끊김 알림을
 *  만들지 않고, 열린 알림을 붙잡아 두지도 않는다(만들 때와 닫을 때 같은 창을 쓴다).
 *  철거했거나 창고에 둔 장비다 — 이 기능을 배포한 날 그런 기기마다 푸시가 나가면 안 되고,
 *  같은 수조의 다른 기기가 복구됐는데 방치 기기 때문에 알림이 영영 열려 있어도 안 된다. */
export const OFFLINE_MAX_AGE_DAYS = 7

/** 같은 수조에 끊김 알림을 다시 만들기까지 두는 간격(시간). 약한 LTE 로 30분 넘는 간격을 두고
 *  올리는 장비는 주기마다 "끊김 → 복구"를 되풀이한다 — 그때마다 휴대폰을 울리면 알림을 끄게 된다.
 *  마지막 끊김 알림(해결 여부 무관)을 만든 지 이만큼 안 지났으면 새 알림·푸시를 만들지 않는다. */
export const OFFLINE_REALERT_HOURS = 6

/** 끊김 알림 행의 parameter 값. 이 문자열이 곧 식별자다 — 중복 방지와 복구가
 *  tank_id + 이 값으로 같은 알림을 찾는다. 임계값 항목 라벨(수온·pH·DO…)·"입력 누락"과
 *  겹치지 않아야 하고, 알림 번역기(lib/alert-i18n.ts)도 이 리터럴로 알아본다.
 *  계약: value = 끊긴 분, threshold = OFFLINE_AFTER_MIN. */
export const OFFLINE_PARAMETER = "수신 끊김"

/** 이 알림이 끊김 알림인가 — 목록에서 수질 알림과 다르게 그릴 때 쓴다. */
export function isOfflineAlert(parameter: string | null | undefined): boolean {
  return parameter === OFFLINE_PARAMETER
}

const MIN_MS = 60_000

type TimeLike = string | number | Date | null | undefined

function toMs(at: TimeLike): number | null {
  if (at === null || at === undefined || at === "") return null
  const ms = at instanceof Date ? at.getTime() : typeof at === "number" ? at : new Date(at).getTime()
  return Number.isFinite(ms) ? ms : null
}

/** 그 시각부터 지금까지 몇 분인가(내림). 시각이 없거나 읽을 수 없으면 null.
 *  장비 시계가 앞서 미래 시각이 와도 음수를 돌려주지 않는다 — "-3분 전"은 없다. */
export function minutesSince(at: TimeLike, now: number): number | null {
  const ms = toMs(at)
  if (ms === null) return null
  return Math.max(0, Math.floor((now - ms) / MIN_MS))
}

/** 판정에 필요한 기기 칸만. SensorDevice 를 그대로 넘겨도 된다. */
export interface FreshnessDevice {
  active: boolean
  last_seen_at: string | null
}

/**
 * 수조(베드) 한 칸의 측정값이 어떤 상태인가.
 *
 *  · `pending` — 측정값이 한 번도 없다. "정상"이 아니라 **"측정 전"**이다.
 *  · `live`    — 활성 기기가 수신 중이다. 값 옆에 "N분 전"만 붙인다.
 *  · `offline` — 활성 기기가 있는데 STALE_AFTER_MIN 넘게 아무것도 안 왔다. 값은 흐리게,
 *                회색 "수신 끊김 · N분 전". 초록/정상으로 그리지 않는다.
 *  · `manual`  — 수신한 적 있는 활성 기기가 없다(수기 기록만 쓰는 수조). 끊김이 아니다 —
 *                마지막 기록 시각만 보여 준다.
 *  · `unknown` — 마지막 기록 시각을 조회하지 않았다(수조가 많아 생략). 예전처럼 그린다.
 */
export type FreshnessState = "pending" | "live" | "offline" | "manual" | "unknown"

export interface Freshness {
  state: FreshnessState
  /** 화면에 적을 "N분 전"의 N. offline 은 **마지막 수신**부터, 그 밖은 **마지막 기록**부터. 없으면 null. */
  minutes: number | null
  /** 위 minutes 의 기준 시각(ms). 없으면 null. */
  at: number | null
}

/**
 * @param lastReadingAt 마지막 수질 기록 시각. `null` = 조회했지만 기록 없음, `undefined` = 조회 안 함.
 * @param devices       그 수조의 기기들(없으면 빈 배열). 꺼 둔 기기(active=false)는 세지 않는다.
 */
export function tankFreshness(
  lastReadingAt: TimeLike,
  devices: readonly FreshnessDevice[],
  now: number,
): Freshness {
  const readingMs = toMs(lastReadingAt)
  // 수신한 적 있는 활성 기기 중 가장 최근 수신. 연결만 하고 아직 한 번도 안 보낸 기기는
  // "끊김"이 아니다 — 방금 연결한 수조에 곧바로 끊김이 뜨면 안 된다.
  let seenMs: number | null = null
  for (const d of devices) {
    if (!d.active) continue
    const ms = toMs(d.last_seen_at)
    if (ms !== null && (seenMs === null || ms > seenMs)) seenMs = ms
  }

  if (seenMs !== null) {
    const linkMin = Math.max(0, Math.floor((now - seenMs) / MIN_MS))
    if (linkMin > STALE_AFTER_MIN) return { state: "offline", minutes: linkMin, at: seenMs }
    // 수신 중. 적는 시각은 화면에 보이는 **값**의 시각이다 — 전력만 올리는 장비가 살아 있어도
    // 수질 값은 몇 시간 전 수기 기록일 수 있다. 기록 시각을 모르면 수신 시각으로 갈음한다.
    const at = readingMs ?? seenMs
    return { state: "live", minutes: Math.max(0, Math.floor((now - at) / MIN_MS)), at }
  }

  if (readingMs !== null) {
    return { state: "manual", minutes: Math.max(0, Math.floor((now - readingMs) / MIN_MS)), at: readingMs }
  }
  if (lastReadingAt === undefined) return { state: "unknown", minutes: null, at: null }
  return { state: "pending", minutes: null, at: null }
}

/** 홈·대시보드의 수조 집계 칸. DB 의 tank.status 에 수신 상태를 얹은 것이다. */
export type TankDisplayStatus = "danger" | "warning" | "normal" | "pending" | "offline" | "inactive"

/**
 * 이 수조를 어느 칸에 셀 것인가.
 *
 * 위험·주의는 그대로 둔다 — 마지막으로 확인된 사실이고, 끊겼다고 회색으로 내리면 위험이
 * 묻힌다. 바뀌는 것은 "정상"뿐이다: 측정값이 없거나 수신이 끊긴 수조를 초록으로 세지 않는다.
 */
export function tankDisplayStatus(
  status: "active" | "warning" | "danger" | "inactive" | string | null | undefined,
  freshness: FreshnessState,
): TankDisplayStatus {
  if (status === "danger") return "danger"
  if (status === "warning") return "warning"
  if (status === "inactive") return "inactive"
  if (freshness === "pending") return "pending"
  if (freshness === "offline") return "offline"
  return "normal"
}

// ─── 스케줄러(app/api/jobs/device-offline) 몫 ──────────────────────────────────

/** 스케줄러가 읽는 기기 칸. */
export interface OfflineDevice {
  id: string
  tank_id: string | null
  name: string | null
  active: boolean
  last_seen_at: string | null
}

/**
 * 연동기(브리지)로 붙은 기기를 뺀다 — 그 기기의 끊김은 **연동 감시 배치**가 맡는다.
 *
 * 끊김을 지켜보는 곳이 둘이다. 이 스케줄러(고정 30분)와 연동 감시
 * (app/api/agri/jobs/integration-watch — 전송 주기에 맞춘 기준, lib/integration-status.ts).
 * 둘이 같은 기기를 보면 끊김 한 번에 푸시가 두 번 나가고("수신 끊김" + "연동 끊김"),
 * 10분 주기로 올리는 연동 장비는 연동 감시가 아직 정상으로 보는 30분에 이쪽 알림을 받는다.
 * 그래서 기기마다 주인을 하나로 둔다: 하트비트를 보낸 적 있는 기기(integration_heartbeats 에
 * 줄이 있는 기기)는 연동 감시, 그 밖은 이 스케줄러. 알림을 만들 때와 닫을 때 모두 같은 목록으로 거른다.
 *
 * @param bridgeDeviceIds integration_heartbeats.device_id 목록
 */
export function withoutBridgeDevices<T extends { id: string }>(
  devices: readonly T[],
  bridgeDeviceIds: ReadonlySet<string>,
): T[] {
  if (bridgeDeviceIds.size === 0) return devices.slice()
  return devices.filter(d => !bridgeDeviceIds.has(d.id))
}

/** 이 기기가 "끊김" 상태인가 — 활성이고, 수조에 붙어 있고, 수신한 적이 있고, 그 뒤
 *  OFFLINE_AFTER_MIN 넘게 조용하다. 한 번도 안 보낸 기기는 끊긴 것이 아니다. */
export function isDeviceOffline(d: OfflineDevice, now: number): boolean {
  if (!d.active || !d.tank_id) return false
  const mins = minutesSince(d.last_seen_at, now)
  return mins !== null && mins > OFFLINE_AFTER_MIN
}

/** 알림이 다루는 끊김인가 — 끊겼고, 끊긴 지 OFFLINE_MAX_AGE_DAYS 를 넘기지 않았다.
 *  알림을 **만들 때**(offlineCandidatesByTank)와 **닫을 때**(recoveredTanks)가 함께 쓴다 —
 *  두 곳의 창이 다르면 방치 기기가 알림을 만들지는 않으면서 닫히지도 못하게 붙잡는다. */
export function isAlertableOffline(d: OfflineDevice, now: number): boolean {
  if (!isDeviceOffline(d, now)) return false
  const mins = minutesSince(d.last_seen_at, now)
  return mins !== null && mins <= OFFLINE_MAX_AGE_DAYS * 24 * 60
}

export interface OfflineCandidate {
  device: OfflineDevice
  tankId: string
  /** 끊긴 지 몇 분. 알림 행의 value 로 들어간다. */
  minutes: number
}

/**
 * 새 끊김 알림을 **검토할** 기기를 수조별로 묶는다.
 *
 * 끊긴 지 OFFLINE_MAX_AGE_DAYS 를 넘긴 기기는 뺀다(새 알림을 만들지 않는다).
 * 수조 안에서는 **가장 최근에 끊긴 기기가 먼저**다 — 어제 끊긴 A 의 알림이 이미 있는
 * 수조에서 오늘 B 가 끊기면, B 를 봐야 "B 의 마지막 수신 뒤에 만든 알림이 없다"는 사실이
 * 잡힌다. 라우트는 수조마다 **맨 앞 하나만** 본다(offlineAlertDecision): 그 수조의 마지막
 * 알림이 맨 앞 기기의 마지막 수신보다 뒤면 나머지 기기(더 먼저 끊김)의 수신보다도 뒤다.
 * 그래서 한 번의 실행이 한 수조에 알림을 둘 만들지 않는다.
 */
export function offlineCandidatesByTank(
  devices: readonly OfflineDevice[],
  now: number,
): Map<string, OfflineCandidate[]> {
  const byTank = new Map<string, OfflineCandidate[]>()
  for (const device of devices) {
    if (!isAlertableOffline(device, now)) continue
    const minutes = minutesSince(device.last_seen_at, now)
    if (minutes === null) continue
    const tankId = device.tank_id as string
    const list = byTank.get(tankId) ?? []
    list.push({ device, tankId, minutes })
    byTank.set(tankId, list)
  }
  for (const list of byTank.values()) list.sort((a, b) => a.minutes - b.minutes)
  return byTank
}

/** 새 끊김 알림을 만들 것인가. */
export type OfflineAlertDecision =
  /** 만든다. */
  | "create"
  /** 이 끊김의 알림이 이미 있다(기기의 마지막 수신 **뒤에** 만든 알림 — 해결 여부 무관). */
  | "existing"
  /** 지난 끊김의 알림이지만 만든 지 OFFLINE_REALERT_HOURS 가 안 됐다 — 다시 울리지 않는다. */
  | "cooldown"

/**
 * 끊긴 기기 하나를 두고, 그 수조의 **가장 최근 끊김 알림**(해결 여부 무관)만 보고 정한다.
 *
 *  · 끊김 1회당 1건 — 마지막 수신 뒤에 만든 알림이 있으면 같은 끊김이다. 사람이 "처리"로
 *    닫았어도 다시 만들지 않는다.
 *  · 재알림 간격 — 간헐 수신 장비가 주기마다 새 끊김을 만들어도 OFFLINE_REALERT_HOURS 안에는
 *    한 번만 알린다. 간격이 지나도 여전히 끊겨 있으면 그때 만든다(늦게라도 알린다).
 *
 * @param lastSeenAt    끊긴 기기의 마지막 수신 시각
 * @param latestAlertAt 그 수조의 가장 최근 끊김 알림 생성 시각. 없으면 null
 */
export function offlineAlertDecision(
  lastSeenAt: TimeLike,
  latestAlertAt: TimeLike,
  now: number,
): OfflineAlertDecision {
  const alertMs = toMs(latestAlertAt)
  if (alertMs === null) return "create"
  const seenMs = toMs(lastSeenAt)
  if (seenMs !== null && alertMs > seenMs) return "existing"
  if (now - alertMs < OFFLINE_REALERT_HOURS * 60 * MIN_MS) return "cooldown"
  return "create"
}

/**
 * 끊김 알림을 닫아도 되는 수조.
 *
 * 닫는 조건은 "그 수조에 **알림이 다루는 끊김**(isAlertableOffline)이 하나도 없다"다. 활성
 * 기기가 모두 다시 수신 중일 때가 그렇고, 끊긴 기기를 사람이 끄거나 지운 경우도 그렇다(남은
 * 끊김이 없는데 알림만 영영 열려 있으면 안 된다).
 *
 * 7일 넘게 죽은 방치 기기는 세지 않는다 — 알림을 만들 때와 같은 창이다. 세면, 방치 기기가
 * 하나 남은 수조는 다른 기기가 복구돼도 알림이 닫히지 않고, 그 기기가 끊길 때마다 열린 알림이
 * 하나씩 쌓인다. 화면(tankFreshness — 가장 최근에 수신한 기기 기준)이 "수신 중"인데 알림함만
 * 끊김으로 남는 어긋남도 여기서 생겼다. 대신 기기가 하나뿐인 수조가 7일 넘게 끊겨 있으면
 * 그 알림은 7일째에 닫힌다(화면의 회색 "수신 끊김" 배지는 그대로 남는다).
 *
 * @param tankIds 미해결 끊김 알림이 있는 수조
 * @param devices 그 수조들의 기기 **전부**(일부만 넘기면 끊긴 기기를 못 봐 잘못 닫는다)
 */
export function recoveredTanks(
  tankIds: readonly string[],
  devices: readonly OfflineDevice[],
  now: number,
): string[] {
  const stillOffline = new Set<string>()
  for (const d of devices) {
    if (d.tank_id && isAlertableOffline(d, now)) stillOffline.add(d.tank_id)
  }
  return Array.from(new Set(tankIds)).filter(id => !stillOffline.has(id))
}

/** 알림 문구(한국어로 저장한다 — 다른 언어 표시는 lib/alert-i18n.ts 가 parameter·value 로 다시 만든다). */
export function offlineAlertMessage(deviceName: string | null | undefined, minutes: number): string {
  const name = (deviceName ?? "").trim() || "센서 기기"
  return `${name} 수신이 ${minutes}분째 끊겼습니다 — 장비 전원과 인터넷을 확인하세요`
}
