// 예측 모델 — 데이터가 적은 농가에 맞는 작은 모델만 둔다.
//
//   baseline      직전 4주 평균. 모든 모델이 이겨야 하는 기준선.
//   ses           단순 지수평활
//   holt          추세 지수평활(감쇠 추세 — 4주 뒤까지 추세를 그대로 늘리지 않는다)
//   holt_winters  계절 지수평활(가법, 52주). 두 해치(104주)부터.
//   ridge         외부 변수 릿지 회귀(지난 발주량·계절·명절·도매가격·거래물량·날씨·검색)
//
// 모든 모델은 '그 시점까지의 이력'과 '그 시점에 알 수 있던 외부 지표'만 받는다.
// 외부 지표를 잘라 주는 것은 엔진(engine.ts 의 knownExternal)이 한다 — 모델은
// 받은 것만 쓴다.

import { FORECAST_CONFIG } from "./config"
import type { Driver, ExternalWeek, ModelName } from "./types"
import { yearFraction } from "./weeks"

/** 모델에 넘기는 것 — 이력과 외부 지표 조회. */
export interface ModelInput {
  /** 주별 발주량(오래된 것부터) */
  y: number[]
  /** y 와 같은 길이의 주 */
  weeks: string[]
  /** 예측할 주(horizon 개) */
  future: string[]
  /** 주의 외부 지표. 예측 시점 뒤의 주는 달력(공휴일)만 들어 있다. */
  ext: (week: string) => ExternalWeek | undefined
}

export interface ModelOutput {
  yhat: number[]
  drivers: Driver[]
}

export interface Model {
  name: ModelName
  /** 이만큼 이력이 있어야 돌 수 있다 */
  minHistory: number
  run(input: ModelInput): ModelOutput
}

const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0)
const clamp0 = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
const dirOf = (v: number, scale: number): Driver["direction"] =>
  Math.abs(v) <= Math.max(1e-9, scale * 0.02) ? "flat" : v > 0 ? "up" : "down"

// ── 기준선 ──────────────────────────────────────────────────────────────────

export const baseline: Model = {
  name: "baseline",
  minHistory: 4,
  run({ y, future }) {
    const level = mean(y.slice(-4))
    return {
      yhat: future.map(() => clamp0(level)),
      drivers: [{ code: "level", direction: "flat", weight: level, value: round1(level), basis: "model" }],
    }
  },
}

// ── 단순 지수평활 ───────────────────────────────────────────────────────────

function sesFit(y: number[], alpha: number): { level: number; sse: number } {
  let level = y[0]
  let sse = 0
  for (let t = 1; t < y.length; t++) {
    const err = y[t] - level
    sse += err * err
    level = alpha * y[t] + (1 - alpha) * level
  }
  return { level, sse }
}

export const ses: Model = {
  name: "ses",
  minHistory: 4,
  run({ y, future }) {
    let best = { level: y[y.length - 1], sse: Infinity }
    for (const alpha of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const fit = sesFit(y, alpha)
      if (fit.sse < best.sse) best = fit
    }
    const recent = mean(y.slice(-4))
    return {
      yhat: future.map(() => clamp0(best.level)),
      drivers: [{
        code: "level", direction: dirOf(best.level - recent, recent),
        weight: Math.abs(best.level), value: round1(best.level), basis: "model",
      }],
    }
  },
}

// ── 감쇠 추세 지수평활(Holt) ─────────────────────────────────────────────────

function holtFit(y: number[], a: number, b: number, phi: number) {
  let level = y[0]
  let trend = y[1] - y[0]
  let sse = 0
  for (let t = 1; t < y.length; t++) {
    const pred = level + phi * trend
    const err = y[t] - pred
    sse += err * err
    const prev = level
    level = a * y[t] + (1 - a) * (level + phi * trend)
    trend = b * (level - prev) + (1 - b) * phi * trend
  }
  return { level, trend, sse }
}

function dampedSteps(level: number, trend: number, phi: number, horizon: number): number[] {
  const out: number[] = []
  let acc = 0
  for (let h = 1; h <= horizon; h++) {
    acc += Math.pow(phi, h)
    out.push(level + acc * trend)
  }
  return out
}

export const holt: Model = {
  name: "holt",
  minHistory: 6,
  run({ y, future }) {
    let best = { level: y[y.length - 1], trend: 0, sse: Infinity, phi: 0.9 }
    for (const a of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      for (const b of [0.05, 0.1, 0.2, 0.3]) {
        for (const phi of [0.8, 0.9, 0.98]) {
          const fit = holtFit(y, a, b, phi)
          if (fit.sse < best.sse) best = { ...fit, phi }
        }
      }
    }
    const yhat = dampedSteps(best.level, best.trend, best.phi, future.length).map(clamp0)
    const scale = Math.max(1, Math.abs(best.level))
    return {
      yhat,
      drivers: [
        { code: "trend", direction: dirOf(best.trend, scale), weight: Math.abs(best.trend) * future.length,
          value: round1(best.trend), basis: "model" },
        { code: "level", direction: "flat", weight: Math.abs(best.level) * 0.01,
          value: round1(best.level), basis: "model" },
      ],
    }
  },
}

// ── 계절 지수평활(Holt-Winters, 가법) ────────────────────────────────────────

function hwFit(y: number[], m: number, a: number, b: number, g: number, phi: number) {
  const first = y.slice(0, m)
  const second = y.slice(m, 2 * m)
  let level = mean(first)
  let trend = (mean(second) - mean(first)) / m
  const season = first.map((v) => v - level)
  let sse = 0
  for (let t = m; t < y.length; t++) {
    const s = season[t % m]
    const pred = level + phi * trend + s
    const err = y[t] - pred
    sse += err * err
    const prev = level
    level = a * (y[t] - s) + (1 - a) * (level + phi * trend)
    trend = b * (level - prev) + (1 - b) * phi * trend
    season[t % m] = g * (y[t] - level) + (1 - g) * s
  }
  return { level, trend, season, sse }
}

export const holtWinters: Model = {
  name: "holt_winters",
  minHistory: 2 * FORECAST_CONFIG.seasonPeriod,
  run({ y, future }) {
    const m = FORECAST_CONFIG.seasonPeriod
    const phi = 0.95
    let best: ReturnType<typeof hwFit> | null = null
    for (const a of [0.1, 0.3, 0.5]) {
      for (const b of [0.01, 0.05, 0.1]) {
        for (const g of [0.05, 0.1, 0.3]) {
          const fit = hwFit(y, m, a, b, g, phi)
          if (!best || fit.sse < best.sse) best = fit
        }
      }
    }
    const fit = best!
    const steps = dampedSteps(fit.level, fit.trend, phi, future.length)
    const n = y.length
    const yhat = steps.map((v, i) => clamp0(v + fit.season[(n + i) % m]))
    const seasonal = fit.season[n % m]
    const scale = Math.max(1, Math.abs(fit.level))
    return {
      yhat,
      drivers: [
        { code: "season", direction: dirOf(seasonal, scale), weight: Math.abs(seasonal),
          value: round1(seasonal), basis: "model" },
        { code: "trend", direction: dirOf(fit.trend, scale), weight: Math.abs(fit.trend) * future.length,
          value: round1(fit.trend), basis: "model" },
        { code: "level", direction: "flat", weight: Math.abs(fit.level) * 0.01,
          value: round1(fit.level), basis: "model" },
      ],
    }
  },
}

// ── 외부 변수 릿지 회귀 ─────────────────────────────────────────────────────

/** 피처 이름과 요인 코드. */
const FEATURES = [
  ["lag1", "lag"], ["lag2", "lag"], ["lag4", "lag"], ["ma4", "lag"],
  ["season_sin", "season"], ["season_cos", "season"],
  ["holiday", "holiday"],
  ["price_chg", "price"], ["volume_chg", "volume"],
  ["tavg", "weather"], ["rain_days", "weather"],
  ["search", "search"], ["search_chg", "search"],
] as const satisfies readonly (readonly [string, Driver["code"]])[]

type FeatureRow = (number | null)[]

function change(now: number | null | undefined, before: number | null | undefined): number | null {
  if (now == null || before == null || !Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null
  return (now - before) / Math.abs(before)
}

/**
 * 목표 주 t 의 피처. 발주량은 t 이전 값만, 외부 지표는 **t 직전 주** 값을 쓴다
 * (도매가격 전주 대비 변화율 등). 달력(공휴일)만 t 자신의 값을 쓴다 — 미리 알 수 있다.
 */
function featureRow(series: number[], t: number, weeks: string[], ext: ModelInput["ext"]): FeatureRow {
  const week = weeks[t]
  const prev = ext(weeks[t - 1])
  const prev2 = ext(weeks[t - 2])
  const frac = yearFraction(week)
  const cal = ext(week)
  return [
    series[t - 1], series[t - 2], series[t - 4], mean(series.slice(t - 4, t)),
    Math.sin(2 * Math.PI * frac), Math.cos(2 * Math.PI * frac),
    cal?.holiday ? 1 : 0,
    change(prev?.wholesalePrice, prev2?.wholesalePrice),
    change(prev?.volume, prev2?.volume),
    prev?.tavg ?? null, prev?.rainDays ?? null,
    prev?.searchRatio ?? null, change(prev?.searchRatio, prev2?.searchRatio),
  ]
}

/** (A + λI) x = b 를 가우스 소거로 푼다. A 는 대칭 양정치. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let pivot = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r
    ;[M[c], M[pivot]] = [M[pivot], M[c]]
    const p = M[c][c] || 1e-12
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / p
      if (f === 0) continue
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12))
}

export const ridge: Model = {
  name: "ridge",
  minHistory: 20,
  run({ y, weeks, future, ext }) {
    // 미래 주까지 이어 붙인 주 목록 — 재귀 예측에서 피처를 만들 때 쓴다.
    const allWeeks = [...weeks, ...future]

    // 예측 시점 뒤의 외부 지표는 모른다. 마지막으로 알던 값을 그대로 둔다(변화율 0).
    const lastKnown = weeks.length - 1
    const extAt = (week: string): ExternalWeek | undefined => {
      const i = allWeeks.indexOf(week)
      const cal = ext(week)
      if (i <= lastKnown) return cal
      const held = ext(weeks[lastKnown])
      return held && { ...held, week, holiday: cal?.holiday ?? false, holidayName: cal?.holidayName ?? null }
    }

    const rows: FeatureRow[] = []
    const target: number[] = []
    for (let t = 4; t < y.length; t++) {
      rows.push(featureRow(y, t, weeks, extAt))
      target.push(y[t])
    }

    // 쓸 수 있는 열만 — 학습 구간에 값이 하나도 없거나 변하지 않는 열은 뺀다.
    const cols: number[] = []
    const colMean: number[] = []
    const colStd: number[] = []
    for (let j = 0; j < FEATURES.length; j++) {
      const vals = rows.map((r) => r[j]).filter((v): v is number => v != null && Number.isFinite(v))
      if (vals.length < Math.max(4, rows.length * 0.5)) continue
      const m = mean(vals)
      const sd = Math.sqrt(mean(vals.map((v) => (v - m) ** 2)))
      if (sd < 1e-9) continue
      cols.push(j); colMean.push(m); colStd.push(sd)
    }

    const z = (row: FeatureRow) =>
      cols.map((j, k) => {
        const v = row[j]
        return ((v == null || !Number.isFinite(v) ? colMean[k] : v) - colMean[k]) / colStd[k]
      })

    const yMean = mean(target)
    const X = rows.map(z)
    const p = cols.length
    const XtX = Array.from({ length: p }, (_, i) =>
      Array.from({ length: p }, (_, k) => X.reduce((s, r) => s + r[i] * r[k], 0) + (i === k ? FORECAST_CONFIG.ridgeLambda : 0)))
    const Xty = Array.from({ length: p }, (_, i) => X.reduce((s, r, n) => s + r[i] * (target[n] - yMean), 0))
    const beta = p ? solve(XtX, Xty) : []

    // 재귀 예측 — 예측값을 다음 주의 지난 발주량으로 쓴다.
    const series = [...y]
    const yhat: number[] = []
    let firstContrib: number[] = []
    for (let h = 0; h < future.length; h++) {
      const t = y.length + h
      const zr = z(featureRow(series, t, allWeeks, extAt))
      const contrib = zr.map((v, k) => v * beta[k])
      if (h === 0) firstContrib = contrib
      const pred = clamp0(yMean + contrib.reduce((s, v) => s + v, 0))
      yhat.push(pred)
      series.push(pred)
    }

    // 요인 — 첫 예측 주에서 피처별 기여를 요인 코드로 묶는다.
    const byCode = new Map<Driver["code"], number>()
    cols.forEach((j, k) => {
      const code = FEATURES[j][1]
      byCode.set(code, (byCode.get(code) ?? 0) + (firstContrib[k] ?? 0))
    })
    const scale = Math.max(1, Math.abs(yMean))
    const firstExt = extAt(future[0])
    const lastExt = ext(weeks[lastKnown])
    const prevExt = ext(weeks[lastKnown - 1])
    const valueOf = (code: Driver["code"]): Driver["value"] => {
      switch (code) {
        case "holiday": return firstExt?.holidayName ?? null
        case "price": return pct(change(lastExt?.wholesalePrice, prevExt?.wholesalePrice))
        case "volume": return pct(change(lastExt?.volume, prevExt?.volume))
        case "search": return pct(change(lastExt?.searchRatio, prevExt?.searchRatio))
        case "weather": return lastExt?.tavg ?? null
        case "lag": return round1(mean(y.slice(-4)))
        default: return null
      }
    }
    const drivers: Driver[] = [...byCode.entries()].map(([code, c]) => ({
      code, direction: dirOf(c, scale), weight: Math.abs(c), value: valueOf(code), basis: "model" as const,
    }))
    return { yhat, drivers }
  },
}

export const MODELS: Record<ModelName, Model> = {
  baseline, ses, holt, holt_winters: holtWinters, ridge,
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

function pct(v: number | null): number | null {
  return v == null ? null : Math.round(v * 1000) / 10
}
