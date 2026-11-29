/**
 * 레시피 내용(params) — 형태와 검증.
 *
 * 순수 모듈이다(상대 import 만, now()·난수 없음). scripts/reactor/verify.mjs 가 이 파일을
 * 따로 컴파일해 검사하므로 `@/` 별칭이나 외부 의존성을 들이지 말 것.
 */

export type FeedKey = "metal" | "naoh" | "nh3"
export const FEED_KEYS: readonly FeedKey[] = ["metal", "naoh", "nh3"]
export const FEED_LABEL: Record<FeedKey, string> = { metal: "금속염 용액", naoh: "NaOH", nh3: "암모니아수" }

export type FeedSpec = {
  /** 투입 속도(mL/min). */
  rate: number
  /** 허용오차(%). */
  tol_pct: number
  /** 계획 총량(mL). 없으면 계획 대비를 내지 않는다. */
  total_ml: number | null
}

export type Interlock = {
  /** 범위를 이만큼 계속 벗어나면 알람(초). */
  alarm_delay_s: number
  /** NaOH 자동 보정 한도(±%). */
  correct_max_pct: number
  /** 이만큼 지나도 돌아오지 않으면 투입 정지(초). */
  stop_after_s: number
  /** 목표에서 이만큼 벗어나면 기다리지 않고 즉시 정지. */
  hard_ph_dev: number
  auto_correct: boolean
  auto_stop: boolean
}

export type RecipeParams = {
  ph_target: number
  ph_tol: number
  temp_target: number
  temp_tol: number
  rpm_target: number
  rpm_tol: number
  /** 계획 운전 시간(분). */
  duration_min: number
  feeds: Record<FeedKey, FeedSpec>
  interlock: Interlock
}

export const DEFAULT_INTERLOCK: Interlock = {
  alarm_delay_s: 30,
  correct_max_pct: 20,
  stop_after_s: 300,
  hard_ph_dev: 0.5,
  auto_correct: true,
  auto_stop: true,
}

export class ParamsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ParamsError"
  }
}

function num(obj: Record<string, unknown>, key: string, lo: number, hi: number, label = key): number {
  const v = obj[key]
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ParamsError(`${label} must be a number`)
  if (v < lo || v > hi) throw new ParamsError(`${label} must be between ${lo} and ${hi}`)
  return v
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

/**
 * 신뢰할 수 없는 입력을 RecipeParams 로 확정한다. 물리적으로 말이 안 되는 값은 받지 않는다 —
 * 레시피가 곧 알람·정지의 기준이라, 잘못된 레시피 한 장이 배치를 통째로 버리게 만든다.
 */
export function parseRecipeParams(raw: unknown): RecipeParams {
  if (!isObject(raw)) throw new ParamsError("params must be an object")
  const feedsRaw = raw.feeds
  if (!isObject(feedsRaw)) throw new ParamsError("feeds must be an object")
  const feeds = {} as Record<FeedKey, FeedSpec>
  for (const k of FEED_KEYS) {
    const f = feedsRaw[k]
    if (!isObject(f)) throw new ParamsError(`feeds.${k} is required`)
    const total = f.total_ml
    feeds[k] = {
      rate: num(f, "rate", 0, 10000, `feeds.${k}.rate`),
      tol_pct: num(f, "tol_pct", 0.1, 100, `feeds.${k}.tol_pct`),
      total_ml: total === null || total === undefined ? null : num(f, "total_ml", 0, 1e7, `feeds.${k}.total_ml`),
    }
  }
  const il = isObject(raw.interlock) ? raw.interlock : {}
  const interlock: Interlock = {
    alarm_delay_s: il.alarm_delay_s === undefined ? DEFAULT_INTERLOCK.alarm_delay_s : num(il, "alarm_delay_s", 0, 3600, "interlock.alarm_delay_s"),
    correct_max_pct: il.correct_max_pct === undefined ? DEFAULT_INTERLOCK.correct_max_pct : num(il, "correct_max_pct", 0, 100, "interlock.correct_max_pct"),
    stop_after_s: il.stop_after_s === undefined ? DEFAULT_INTERLOCK.stop_after_s : num(il, "stop_after_s", 10, 7200, "interlock.stop_after_s"),
    hard_ph_dev: il.hard_ph_dev === undefined ? DEFAULT_INTERLOCK.hard_ph_dev : num(il, "hard_ph_dev", 0.05, 7, "interlock.hard_ph_dev"),
    auto_correct: typeof il.auto_correct === "boolean" ? il.auto_correct : DEFAULT_INTERLOCK.auto_correct,
    auto_stop: typeof il.auto_stop === "boolean" ? il.auto_stop : DEFAULT_INTERLOCK.auto_stop,
  }
  const params: RecipeParams = {
    ph_target: num(raw, "ph_target", 0, 14),
    ph_tol: num(raw, "ph_tol", 0.01, 3),
    temp_target: num(raw, "temp_target", 0, 150),
    temp_tol: num(raw, "temp_tol", 0.1, 30),
    rpm_target: num(raw, "rpm_target", 0, 5000),
    rpm_tol: num(raw, "rpm_tol", 1, 1000),
    duration_min: num(raw, "duration_min", 1, 60 * 24 * 14),
    feeds,
    interlock,
  }
  if (interlock.stop_after_s <= interlock.alarm_delay_s) {
    throw new ParamsError("interlock.stop_after_s must be greater than interlock.alarm_delay_s")
  }
  if (interlock.hard_ph_dev <= params.ph_tol) {
    throw new ParamsError("interlock.hard_ph_dev must be greater than ph_tol")
  }
  return params
}
