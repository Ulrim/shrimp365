// 수조(베드)들의 "수신 신호" 한 묶음 — 홈·대시보드가 측정 전/수신 끊김을 가리고, 기기 연결
// 안내 카드를 띄울지 정하는 데 쓴다. 조회는 lib/db, 판정은 lib/device-offline(순수 함수).
import { getDeviceSignalsForTanks, getLastReadingTimes, type DeviceSignal } from "@/lib/db"
import { tankFreshness, type Freshness } from "@/lib/device-offline"

export interface TankSignals {
  /** 이 수조들에 붙은 기기 전부(판정에 필요한 칸만). `null` = 모름(아직 안 읽었거나 조회 실패). */
  devices: DeviceSignal[] | null
  /** 수조별 마지막 기록 시각. 키가 없으면 모름(lib/db getLastReadingTimes 참고). */
  lastReadingAt: Record<string, string | null>
}

/** 아직 아무것도 읽지 않은 상태 — 화면은 예전처럼 그린다. */
export const NO_SIGNALS: TankSignals = { devices: null, lastReadingAt: {} }

/** 실패해도 던지지 않는다 — 이 신호는 덧붙이는 정보라, 못 읽었다고 홈이 통째로 오류 화면이 되면 안 된다. */
export async function loadTankSignals(tankIds: string[]): Promise<TankSignals> {
  if (tankIds.length === 0) return { devices: [], lastReadingAt: {} }
  const [devices, lastReadingAt] = await Promise.all([
    getDeviceSignalsForTanks(tankIds).catch(() => null),
    getLastReadingTimes(tankIds).catch(() => ({} as Record<string, string | null>)),
  ])
  return { devices, lastReadingAt }
}

const UNKNOWN: Freshness = { state: "unknown", minutes: null, at: null }

/** 그 수조의 수신 상태. 기기 목록을 모르면 판정하지 않는다(unknown). */
export function signalFreshness(signals: TankSignals, tankId: string, now: number): Freshness {
  if (!signals.devices) return UNKNOWN
  return tankFreshness(
    signals.lastReadingAt[tankId],   // 키 없음 = undefined = 모름
    signals.devices.filter(d => d.tank_id === tankId),
    now,
  )
}

/** 기기 연결 안내 카드를 띄울 것인가 — 수조는 있는데 기기가 **하나도** 없을 때만.
 *  모름(null)이면 띄우지 않는다. 기기가 있는 사람에게 조회 실패로 안내가 뜨면 안 된다. */
export function hasNoDevices(signals: TankSignals, tankCount: number): boolean {
  return tankCount > 0 && signals.devices !== null && signals.devices.length === 0
}
