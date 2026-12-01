// 수요 예측 엔진 — 발주 이력을 주별로 모으고, 데이터 양에 맞는 모델들을 백테스트로
// 겨루게 해 하나를 고르고, 향후 4주를 예측한다.
//
// 지키는 것
//   · 데이터가 모자라면(8주 미만) 숫자를 내지 않는다. 최근 평균과 외부 지표만 준다.
//   · 백테스트는 롤링 방식이다. 과거 시점마다 그 시점까지의 이력과 그 시점에 알 수
//     있던 외부 지표만 모델에 준다(knownExternal). 미래 값이 섞이면 정확도가 부풀려진다.
//   · 기준선(직전 4주 평균)보다 나은 모델이 없으면 기준선을 쓴다.
//   · 예측 구간은 백테스트 잔차의 분위수로 만든다. 잔차가 모자라면 구간을 내지 않는다.

import { FORECAST_CONFIG } from "./config"
import { MODELS, type Model } from "./models"
import type {
  BacktestScore, Driver, ExternalWeek, ForecastResult, ForecastTier, ForecastWeek, ModelName, OrderPoint,
} from "./types"
import { addWeeks, isValidDate, weekStart, weeksBetween } from "./weeks"

export interface ForecastInput {
  orders: OrderPoint[]
  /** 오늘(현지 날짜). 이 날이 속한 주는 아직 끝나지 않았으므로 이력에 넣지 않는다. */
  today: string
  /** 주별 외부 지표 — 과거와 미래(달력) 모두. 없으면 빈 배열. */
  external?: ExternalWeek[]
  horizon?: number
}

/**
 * 데이터 양에 따른 단계. 기간이 아니라 **발주가 실제로 있던 주**를 센다 — 8주 전에 한 건
 * 적고 그 뒤로 비어 있으면 '8주 이력'이 아니다(그대로 두면 예측 0 이 나온다).
 */
export function tierOf(dataWeeks: number): ForecastTier {
  if (dataWeeks < FORECAST_CONFIG.minWeeksBasic) return "insufficient"
  if (dataWeeks < FORECAST_CONFIG.minWeeksFull) return "basic"
  return "full"
}

export function candidatesFor(tier: ForecastTier, historyWeeks: number): Model[] {
  if (tier === "insufficient") return []
  const names: ModelName[] = tier === "basic"
    ? ["baseline", "ses", "holt"]
    : ["baseline", "ses", "holt", "ridge", "holt_winters"]
  // 백테스트 시점이 둘 이상 나와야 겨룰 수 있다.
  return names.map((n) => MODELS[n]).filter((m) => m.minHistory <= historyWeeks - 2)
}

/** 주별 합계. 발주가 없던 주는 0 으로 두고 따로 알려 준다. */
export function weeklySeries(orders: OrderPoint[], today: string) {
  const lastComplete = addWeeks(weekStart(today), -1)
  const valid = orders.filter((o) => isValidDate(o.date) && Number.isFinite(o.quantity))
  const inRange = valid.filter((o) => weekStart(o.date) <= lastComplete)
  if (!inRange.length) return { weeks: [] as string[], y: [] as number[], empty: [] as string[], lastComplete }
  const first = inRange.reduce((m, o) => (o.date < m ? o.date : m), inRange[0].date)
  const weeks = weeksBetween(first, lastComplete)
  const sums = new Map<string, number>()
  const seen = new Set<string>()
  for (const o of inRange) {
    const w = weekStart(o.date)
    sums.set(w, (sums.get(w) ?? 0) + o.quantity)
    seen.add(w)
  }
  return {
    weeks,
    y: weeks.map((w) => sums.get(w) ?? 0),
    empty: weeks.filter((w) => !seen.has(w)),
    lastComplete,
  }
}

/**
 * 예측 시점(origin 번째 주의 시작)에 알 수 있던 외부 지표만 돌려주는 조회 함수.
 * 그 주와 그 뒤의 주는 달력(공휴일)만 남긴다 — 공휴일은 미리 정해져 있다.
 */
export function knownExternal(byWeek: Map<string, ExternalWeek>, originWeek: string) {
  return (week: string): ExternalWeek | undefined => {
    const e = byWeek.get(week)
    if (!e || week < originWeek) return e
    return {
      week, holiday: e.holiday, holidayName: e.holidayName,
      wholesalePrice: null, volume: null, tavg: null, rainDays: null, searchRatio: null,
    }
  }
}

interface BacktestPoint { origin: number; step: number; pred: number; actual: number }

/** 롤링 백테스트 — origin 마다 그 앞의 이력으로만 예측해 실제와 맞춘다. */
export function backtest(
  model: Model, y: number[], weeks: string[], byWeek: Map<string, ExternalWeek>,
  firstOrigin: number, horizon: number,
): BacktestPoint[] {
  const points: BacktestPoint[] = []
  for (let origin = firstOrigin; origin < y.length; origin++) {
    const steps = Math.min(horizon, y.length - origin)
    const future = weeks.slice(origin, origin + steps)
    const out = model.run({
      y: y.slice(0, origin), weeks: weeks.slice(0, origin), future,
      ext: knownExternal(byWeek, weeks[origin]),
    })
    for (let s = 0; s < steps; s++) {
      points.push({ origin, step: s + 1, pred: out.yhat[s], actual: y[origin + s] })
    }
  }
  return points
}

export function score(model: ModelName, points: BacktestPoint[]): BacktestScore {
  const mae = points.length ? points.reduce((s, p) => s + Math.abs(p.actual - p.pred), 0) / points.length : Infinity
  const nonzero = points.filter((p) => p.actual !== 0)
  const mape = nonzero.length
    ? nonzero.reduce((s, p) => s + Math.abs(p.actual - p.pred) / Math.abs(p.actual), 0) / nonzero.length
    : null
  return { model, mae, mape, points: points.length }
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/** 백테스트 잔차(실제 − 예측)로 예측 구간을 만든다. 단계별 잔차가 모자라면 전체 잔차를 쓴다. */
export function intervals(yhat: number[], points: BacktestPoint[]): { lower: number | null; upper: number | null }[] {
  const [ql, qu] = FORECAST_CONFIG.intervalQuantiles
  const min = FORECAST_CONFIG.minResidualsForInterval
  const all = points.map((p) => p.actual - p.pred).sort((a, b) => a - b)
  return yhat.map((v, i) => {
    const own = points.filter((p) => p.step === i + 1).map((p) => p.actual - p.pred).sort((a, b) => a - b)
    const res = own.length >= min ? own : all.length >= min ? all : null
    if (!res) return { lower: null, upper: null }
    return {
      lower: Math.max(0, v + quantile(res, ql)),
      upper: Math.max(0, v + quantile(res, qu)),
    }
  })
}

/** 모델 입력이 아닌 참고 지표 — 다가오는 공휴일, 도매가격·검색 관심도 4주 변화. */
export function referenceDrivers(
  byWeek: Map<string, ExternalWeek>, lastComplete: string, future: string[],
): Driver[] {
  const out: Driver[] = []
  const holidayWeek = future.map((w) => byWeek.get(w)).find((e) => e?.holiday)
  if (holidayWeek) {
    out.push({ code: "holiday", direction: "up", weight: 1, value: holidayWeek.holidayName, basis: "reference" })
  }
  const trend = (pick: (e: ExternalWeek) => number | null) => {
    const recent: number[] = []
    const before: number[] = []
    for (let k = 0; k < 8; k++) {
      const v = byWeek.get(addWeeks(lastComplete, -k))
      const x = v ? pick(v) : null
      if (x == null || !Number.isFinite(x)) continue
      ;(k < 4 ? recent : before).push(x)
    }
    if (!recent.length || !before.length) return null
    const a = recent.reduce((s, v) => s + v, 0) / recent.length
    const b = before.reduce((s, v) => s + v, 0) / before.length
    return b === 0 ? null : (a - b) / Math.abs(b)
  }
  for (const [code, pick] of [
    ["price", (e: ExternalWeek) => e.wholesalePrice],
    ["search", (e: ExternalWeek) => e.searchRatio],
    ["volume", (e: ExternalWeek) => e.volume],
  ] as const) {
    const c = trend(pick)
    if (c == null) continue
    out.push({
      code, direction: Math.abs(c) < 0.03 ? "flat" : c > 0 ? "up" : "down",
      weight: Math.abs(c), value: Math.round(c * 1000) / 10, basis: "reference",
    })
  }
  return out
}

export function runForecast(input: ForecastInput): ForecastResult {
  const horizon = input.horizon ?? FORECAST_CONFIG.horizonWeeks
  const byWeek = new Map((input.external ?? []).map((e) => [e.week, e]))
  const { weeks, y, empty, lastComplete } = weeklySeries(input.orders, input.today)
  const firstForecastWeek = addWeeks(lastComplete, 1)
  const future = Array.from({ length: horizon }, (_, i) => addWeeks(firstForecastWeek, i))
  const tier = tierOf(weeks.length - empty.length)
  const recentAverage = y.length ? y.slice(-4).reduce((s, v) => s + v, 0) / Math.min(4, y.length) : null
  const reference = referenceDrivers(byWeek, lastComplete, future)
  const history = weeks.map((week, i) => ({ week, qty: y[i] }))

  const empty_ = {
    tier, model: null, historyWeeks: weeks.length, emptyWeeks: empty, history,
    forecast: [], score: null, candidates: [], fellBackToBaseline: false,
    drivers: reference.slice(0, 3), recentAverage, firstForecastWeek,
  } satisfies ForecastResult

  const candidates = candidatesFor(tier, weeks.length)
  if (!candidates.length) return empty_

  // 후보들을 같은 시점들에서 잰다 — 시점이 다르면 오차를 비교할 수 없다.
  // 계절 모델(104주부터)은 따로 잰다. 함께 재면 공통 시점이 104주부터로 밀려 모든 후보의
  // 비교가 몇 점으로 줄어든다. 계절 모델은 자기 시점들에서 그때까지의 승자와 기준선을
  // 함께 다시 재어, 둘 다 이길 때만 고른다.
  const seasonal = candidates.find((m) => m.name === "holt_winters")
  const regular = candidates.filter((m) => m !== seasonal)
  const firstOrigin = Math.max(6, ...regular.map((m) => m.minHistory))
  const runs = regular.map((m) => {
    const points = backtest(m, y, weeks, byWeek, firstOrigin, horizon)
    return { model: m, points, score: score(m.name, points) }
  })
  const base = runs.find((r) => r.model.name === "baseline")!
  const best = runs.reduce((a, b) => (b.score.mae < a.score.mae ? b : a), base)
  let chosen = best.score.mae < base.score.mae ? best : base
  if (seasonal) {
    const from = Math.max(firstOrigin, seasonal.minHistory)
    const points = backtest(seasonal, y, weeks, byWeek, from, horizon)
    const hw = { model: seasonal, points, score: score(seasonal.name, points) }
    const rivals = [base, chosen].map((r) => score(r.model.name, r.points.filter((p) => p.origin >= from)))
    runs.push(hw)
    if (points.length && rivals.every((s) => hw.score.mae < s.mae)) chosen = hw
  }
  const fellBackToBaseline = chosen === base && runs.length > 1

  // 고른 모델을 전체 이력에 맞춰 예측한다. 예측 시점(첫 예측 주) 이후의 외부 지표는 달력만.
  const out = chosen.model.run({
    y, weeks, future, ext: knownExternal(byWeek, firstForecastWeek),
  })
  const bands = intervals(out.yhat, chosen.points)
  const forecast: ForecastWeek[] = future.map((week, i) => ({
    week, yhat: round(out.yhat[i]), lower: roundOrNull(bands[i].lower), upper: roundOrNull(bands[i].upper),
  }))

  // 모델이 쓴 요인 상위 3개 + 모델 입력이 아닌 참고 지표(같은 코드는 빼고) 최대 2개
  const modelDrivers = [...out.drivers].sort((a, b) => b.weight - a.weight).slice(0, 3)
  const used = new Set(modelDrivers.map((d) => d.code))
  const drivers = [...modelDrivers, ...reference.filter((d) => !used.has(d.code)).slice(0, 2)]

  return {
    tier, model: chosen.model.name, historyWeeks: weeks.length, emptyWeeks: empty, history,
    forecast, score: chosen.score, candidates: runs.map((r) => r.score), fellBackToBaseline,
    drivers, recentAverage, firstForecastWeek,
  }
}

function round(v: number): number {
  return Math.round(v * 10) / 10
}
function roundOrNull(v: number | null): number | null {
  return v == null ? null : round(v)
}
