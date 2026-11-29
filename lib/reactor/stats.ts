/**
 * 배치 집계와 KPI — 순수 계산. DB 가 낸 합계 행을 받아 화면·리포트에 쓰는 값으로 바꾼다.
 * 순수 모듈이다(상대 import 만). 화면은 이 결과를 그대로 보여 주고 다시 계산하지 않는다.
 */

import { FEED_KEYS, type FeedKey, type RecipeParams } from "./params"

/** rx_batch_stats() 가 돌려주는 한 행. */
export type RawBatchStats = {
  n: number
  first_time: string | null
  last_time: string | null
  ph_avg: number | null; ph_min: number | null; ph_max: number | null
  n_ph: number; n_ph_out: number
  temp_avg: number | null; temp_min: number | null; temp_max: number | null
  rpm_avg: number | null
  feed_metal_avg: number | null; feed_naoh_avg: number | null; feed_nh3_avg: number | null
}

export type FeedUsage = { planned_ml: number | null; actual_ml: number | null; diff_pct: number | null; within: boolean | null }

export type BatchStats = {
  samples: number
  /** 측정값이 덮은 시간(분). 배치 시작~끝이 아니라 실제 값이 있는 구간이다. */
  covered_min: number | null
  ph_avg: number | null; ph_min: number | null; ph_max: number | null
  /** pH 가 범위 안에 있던 비율(%). 표본 수 기준. */
  ph_in_range_pct: number | null
  /** pH 가 범위를 벗어나 있던 시간(분) — 벗어난 표본 비율 × 덮은 시간. */
  ph_out_min: number | null
  temp_avg: number | null; temp_min: number | null; temp_max: number | null
  rpm_avg: number | null
  usage: Record<FeedKey, FeedUsage>
  total_ml: number | null
}

const r = (v: number, d: number) => { const k = 10 ** d; return Math.round(v * k) / k }

export function summarizeBatch(raw: RawBatchStats, params: RecipeParams): BatchStats {
  const covered = raw.first_time && raw.last_time
    ? (new Date(raw.last_time).getTime() - new Date(raw.first_time).getTime()) / 60000 : null
  const usage = {} as Record<FeedKey, FeedUsage>
  let total: number | null = null
  for (const k of FEED_KEYS) {
    const avg = raw[`feed_${k}_avg` as const]
    const planned = params.feeds[k].total_ml
    // 실적 = 평균 속도 × 덮은 시간. 표본 간격이 고르다는 전제다(장비가 일정 주기로 보낸다).
    const actual = avg !== null && covered !== null ? r(avg * covered, 0) : null
    const diff = actual !== null && planned !== null && planned > 0 ? r((actual - planned) / planned * 100, 2) : null
    usage[k] = { planned_ml: planned, actual_ml: actual, diff_pct: diff, within: diff === null ? null : Math.abs(diff) <= params.feeds[k].tol_pct }
    if (actual !== null) total = (total ?? 0) + actual
  }
  const outRatio = raw.n_ph > 0 ? raw.n_ph_out / raw.n_ph : null
  return {
    samples: raw.n,
    covered_min: covered === null ? null : r(covered, 1),
    ph_avg: raw.ph_avg === null ? null : r(raw.ph_avg, 3), ph_min: raw.ph_min, ph_max: raw.ph_max,
    ph_in_range_pct: outRatio === null ? null : r((1 - outRatio) * 100, 2),
    ph_out_min: outRatio === null || covered === null ? null : r(outRatio * covered, 1),
    temp_avg: raw.temp_avg === null ? null : r(raw.temp_avg, 2), temp_min: raw.temp_min, temp_max: raw.temp_max,
    rpm_avg: raw.rpm_avg === null ? null : r(raw.rpm_avg, 0),
    usage, total_ml: total,
  }
}

// ── KPI ──────────────────────────────────────────────────────────────────────

export type BatchOutcome = { status: "running" | "completed" | "aborted"; verdict: "pass" | "conditional" | "discard" | null; started_at: string; ended_at: string | null }

/** 도입 전 실적. 같은 식으로 비교하려고 비율이 아니라 원래 숫자를 받는다. */
export type KpiBaseline = { total_batches: number; completed_batches: number; discarded_batches: number; run_hours: number }

export type KpiResult = {
  total_batches: number
  completed_batches: number
  discarded_batches: number
  run_hours: number
  /** 완료 배치 수 ÷ 총 운전시간(배치/100시간). */
  productivity_rate: number | null
  /** 도입 전 = 100 으로 본 지수. 기준이 없으면 null. */
  productivity_index: number | null
  /** 생산성 향상률(%) = (후 − 전) ÷ 전 × 100. */
  productivity_gain_pct: number | null
  /** 불량률(%) = 폐기 배치 ÷ 끝난 배치 × 100. */
  defect_pct: number | null
  baseline_defect_pct: number | null
  /** 불량 개선율(%) = (전 − 후) ÷ 전 × 100. */
  defect_improvement_pct: number | null
}

/** 폐기 = 중단된 배치, 또는 끝났지만 판정이 폐기인 배치. */
export function isDiscarded(b: BatchOutcome): boolean {
  return b.status === "aborted" || b.verdict === "discard"
}

export function computeKpi(batches: BatchOutcome[], baseline: KpiBaseline | null): KpiResult {
  const ended = batches.filter((b) => b.status !== "running" && b.ended_at !== null)
  const discarded = ended.filter(isDiscarded).length
  const completed = ended.length - discarded
  const hours = ended.reduce((sum, b) => sum + Math.max(0, new Date(b.ended_at as string).getTime() - new Date(b.started_at).getTime()) / 3600000, 0)
  const rate = hours > 0 ? completed / hours * 100 : null
  const baseRate = baseline && baseline.run_hours > 0 ? baseline.completed_batches / baseline.run_hours * 100 : null
  const index = rate !== null && baseRate !== null && baseRate > 0 ? rate / baseRate * 100 : null
  const defect = ended.length > 0 ? discarded / ended.length * 100 : null
  const baseDefect = baseline && baseline.total_batches > 0 ? baseline.discarded_batches / baseline.total_batches * 100 : null
  return {
    total_batches: ended.length, completed_batches: completed, discarded_batches: discarded, run_hours: r(hours, 1),
    productivity_rate: rate === null ? null : r(rate, 2),
    productivity_index: index === null ? null : r(index, 1),
    productivity_gain_pct: index === null ? null : r(index - 100, 1),
    defect_pct: defect === null ? null : r(defect, 1),
    baseline_defect_pct: baseDefect === null ? null : r(baseDefect, 1),
    defect_improvement_pct: defect !== null && baseDefect !== null && baseDefect > 0 ? r((baseDefect - defect) / baseDefect * 100, 1) : null,
  }
}

export function parseBaseline(raw: unknown): KpiBaseline {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>
  const get = (k: string, int: boolean) => {
    const v = o[k]
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || (int && !Number.isInteger(v))) throw new Error(`${k} must be a non-negative ${int ? "integer" : "number"}`)
    return v
  }
  const b = { total_batches: get("total_batches", true), completed_batches: get("completed_batches", true), discarded_batches: get("discarded_batches", true), run_hours: get("run_hours", false) }
  if (b.completed_batches + b.discarded_batches > b.total_batches) throw new Error("completed_batches + discarded_batches must not exceed total_batches")
  return b
}
