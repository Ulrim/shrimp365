// 주 계산 — 'YYYY-MM-DD' 문자열만 다룬다. 주는 월요일에 시작한다.
//
// Date 객체를 쓰더라도 UTC 자정으로만 만들고 UTC 로만 읽는다. 서버(UTC)와
// 화면(KST)에서 같은 날짜가 같은 주로 떨어져야 하기 때문이다.

const DAY_MS = 86_400_000
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' 를 UTC 자정의 시각(ms)으로. 형식이 틀리면 NaN. */
export function dayNumber(date: string): number {
  const m = ISO_DATE.exec(date)
  if (!m) return NaN
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  // 2026-02-31 같은 날짜는 Date.UTC 가 3월로 넘긴다 — 되돌려 보아 다르면 틀린 날짜다.
  const back = new Date(t)
  if (back.getUTCFullYear() !== Number(m[1]) || back.getUTCMonth() !== Number(m[2]) - 1
      || back.getUTCDate() !== Number(m[3])) return NaN
  return t
}

export function isValidDate(date: string): boolean {
  return !Number.isNaN(dayNumber(date))
}

function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  return fromMs(dayNumber(date) + days * DAY_MS)
}

/** 그 날짜가 속한 주의 월요일. */
export function weekStart(date: string): string {
  const ms = dayNumber(date)
  const dow = new Date(ms).getUTCDay()          // 0=일 … 6=토
  const back = (dow + 6) % 7                     // 월요일까지 거슬러 갈 날 수
  return fromMs(ms - back * DAY_MS)
}

export function addWeeks(week: string, n: number): string {
  return addDays(week, n * 7)
}

/** from 주부터 to 주까지(둘 다 포함) 월요일 목록. */
export function weeksBetween(from: string, to: string): string[] {
  const out: string[] = []
  const end = dayNumber(weekStart(to))
  for (let ms = dayNumber(weekStart(from)); ms <= end; ms += 7 * DAY_MS) out.push(fromMs(ms))
  return out
}

/** 두 주 사이의 주 수(b − a). */
export function weekDiff(a: string, b: string): number {
  return Math.round((dayNumber(weekStart(b)) - dayNumber(weekStart(a))) / (7 * DAY_MS))
}

/** 그 주의 일요일. */
export function weekEnd(week: string): string {
  return addDays(weekStart(week), 6)
}

/** 일 년 중 몇째 주인가를 0~1 로(계절 주기 피처용). 주의 목요일 기준. */
export function yearFraction(week: string): number {
  const thursday = dayNumber(addDays(weekStart(week), 3))
  const year = new Date(thursday).getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const length = Date.UTC(year + 1, 0, 1) - start
  return (thursday - start) / length
}

/** 지금 날짜(현지) — 서버에서 쓸 때 KST 로 맞춘다. 엔진은 부르지 않는다. */
export function todayInSeoul(now: Date = new Date()): string {
  return fromMs(now.getTime() + 9 * 3_600_000).slice(0, 10)
}
