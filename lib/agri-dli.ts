// 일적산광량(DLI) — 하루 동안 베드가 받은 빛의 양(mol/m²/일).
//
//   DLI = Σ PPFD(μmol/m²/s) × 초 / 1,000,000
//
// 원자료는 wq_series(30분 구간 평균)다 — 구간 평균 × 1,800초를 더한다. 하루는 한국 시간 0시~24시.
// 구간이 비면(센서가 안 보냄) 0으로 치지 않고 '빠진 구간'으로 센다. 밤에 0을 보내지 않는 센서도 있어
// 빠진 구간이 곧 틀린 값은 아니지만, 낮 시간이 빠지면 DLI 가 실제보다 낮게 나온다 — 화면이 알린다.
// 같은 구간에 장치가 여럿이면(한 베드에 광량 센서 2대) 평균한다.

export const DLI_BUCKET_S = 1800
export const DLI_DAYS = 8
/** 하루 48칸 중 이만큼 이상 찼을 때만 '온전한 하루'로 본다(7일 평균에 넣는다). */
export const DLI_FULL_COVERAGE = 0.75
const KST_OFFSET_MS = 9 * 3_600_000
const DAY_MS = 86_400_000
const BUCKETS_PER_DAY = DAY_MS / (DLI_BUCKET_S * 1000)

export interface PpfdPoint { recorded_at: string; ppfd: number | null | undefined }

export interface DliDay {
  /** 한국 날짜 YYYY-MM-DD */
  date: string
  dli: number
  /** 값이 있는 30분 칸 수 */
  buckets: number
  /** 그날 칸 수(오늘은 지금까지 지난 칸) */
  possible: number
  /** buckets / possible >= DLI_FULL_COVERAGE */
  full: boolean
}

export interface DliSummary {
  today: DliDay | null
  yesterday: DliDay | null
  /** 오늘을 뺀 최근 7일 중 온전한 날의 평균. 온전한 날이 없으면 null */
  avg7: number | null
  avg7Days: number
  /** 오래된 날부터 — 막대그래프용(오늘 포함, 최대 DLI_DAYS) */
  days: DliDay[]
}

const kstDayIndex = (ms: number) => Math.floor((ms + KST_OFFSET_MS) / DAY_MS)
const kstDate = (dayIndex: number) => new Date(dayIndex * DAY_MS).toISOString().slice(0, 10)

/** 30분 칸마다 평균 PPFD(장치 평균). 음수·숫자 아님은 버린다. */
function bucketMeans(points: readonly PpfdPoint[]): Map<number, number> {
  const sums = new Map<number, [number, number]>()
  for (const p of points) {
    const v = p.ppfd
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue
    const t = Date.parse(p.recorded_at)
    if (!Number.isFinite(t)) continue
    const b = Math.floor(t / (DLI_BUCKET_S * 1000))
    const s = sums.get(b)
    if (s) { s[0] += v; s[1]++ } else sums.set(b, [v, 1])
  }
  return new Map([...sums].map(([b, [sum, n]]) => [b, sum / n]))
}

export function summarizeDli(points: readonly PpfdPoint[], nowMs = Date.now()): DliSummary {
  const means = bucketMeans(points)
  const todayIdx = kstDayIndex(nowMs)
  const perDay = new Map<number, { sum: number; n: number }>()
  for (const [b, mean] of means) {
    const startMs = b * DLI_BUCKET_S * 1000
    if (startMs > nowMs) continue
    const d = kstDayIndex(startMs)
    if (d < todayIdx - (DLI_DAYS - 1)) continue
    const e = perDay.get(d) ?? { sum: 0, n: 0 }
    e.sum += mean * DLI_BUCKET_S
    e.n++
    perDay.set(d, e)
  }
  const elapsedToday = Math.max(1, Math.ceil(((nowMs + KST_OFFSET_MS) % DAY_MS) / (DLI_BUCKET_S * 1000)))
  const days: DliDay[] = []
  for (let d = todayIdx - (DLI_DAYS - 1); d <= todayIdx; d++) {
    const e = perDay.get(d)
    if (!e) continue
    const possible = d === todayIdx ? elapsedToday : BUCKETS_PER_DAY
    days.push({ date: kstDate(d), dli: e.sum / 1e6, buckets: e.n, possible, full: e.n / possible >= DLI_FULL_COVERAGE })
  }
  const byDate = new Map(days.map(x => [x.date, x]))
  const past = days.filter(x => x.date !== kstDate(todayIdx) && x.full).slice(-7)
  return {
    today: byDate.get(kstDate(todayIdx)) ?? null,
    yesterday: byDate.get(kstDate(todayIdx - 1)) ?? null,
    avg7: past.length ? past.reduce((s, x) => s + x.dli, 0) / past.length : null,
    avg7Days: past.length,
    days,
  }
}

/** 목표 범위 대비 판정. */
export type DliStatus = "low" | "ok" | "high"
export function dliStatus(dli: number, range: readonly [number, number]): DliStatus {
  return dli < range[0] ? "low" : dli > range[1] ? "high" : "ok"
}
