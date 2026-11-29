/**
 * 이상 판정 — 최근 측정값과 레시피로 "지금 무엇이 벗어나 있고, 무엇을 해야 하는가" 를 낸다.
 *
 * 순수 모듈이다. 같은 입력이면 같은 출력이고, 시각은 인자로만 받는다(now() 없음).
 * 서버는 수신할 때마다 이 함수 하나로 알람을 열고 닫는다 — 판정 규칙이 여기 말고
 * 다른 곳에 생기면 화면·알람·장비 지시가 서로 다른 말을 하게 된다.
 */

import { FEED_KEYS, FEED_LABEL, type FeedKey, type RecipeParams } from "./params"

export type Sample = {
  /** epoch ms */
  t: number
  ph: number | null
  temp_c: number | null
  rpm: number | null
  feed_metal: number | null
  feed_naoh: number | null
  feed_nh3: number | null
}

export type ConditionKind =
  | "ph_low" | "ph_high" | "ph_unrecovered" | "ph_hard"
  | "temp_dev" | "rpm_dev"
  | "feed_metal_dev" | "feed_naoh_dev" | "feed_nh3_dev"

export type Severity = "info" | "warn" | "crit"

export type Condition = {
  kind: ConditionKind
  severity: Severity
  /** 이 상태가 시작된 시각(epoch ms). */
  since: number
  value: number
  limit: number
  message: string
  action: string
}

export type Directive = {
  /** ok 정상 · correct NaOH 보정 · stop 원료 투입 정지 */
  state: "ok" | "correct" | "stop"
  /** state 가 correct 일 때 권하는 NaOH 투입 속도(mL/min). */
  naoh_rate: number | null
  reason: string | null
}

export type Evaluation = { conditions: Condition[]; directive: Directive }

const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * 맨 끝 표본부터 거슬러 올라가며 `bad` 가 이어진 구간의 시작 시각을 찾는다.
 * 값이 없는 표본(null)은 판단 근거가 아니므로 건너뛴다 — 끊긴 것으로도, 이어진 것으로도 치지 않는다.
 */
function runStart(samples: Sample[], pick: (s: Sample) => number | null, bad: (v: number) => boolean): { since: number; value: number } | null {
  let since: number | null = null
  let value: number | null = null
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    const v = pick(samples[i])
    if (v === null) continue
    if (!bad(v)) break
    since = samples[i].t
    if (value === null) value = v
  }
  return since === null || value === null ? null : { since, value }
}

/** NaOH 보정 속도. 벗어난 만큼 비례해서 올리거나 내리고, 한도에서 자른다. */
export function correctedNaohRate(params: RecipeParams, ph: number): number {
  const dev = params.ph_target - ph // 낮으면 +, 높으면 −
  const pct = Math.max(-params.interlock.correct_max_pct, Math.min(params.interlock.correct_max_pct, (dev / params.ph_tol) * 10))
  return r2(params.feeds.naoh.rate * (1 + pct / 100))
}

/**
 * @param samples 시간 오름차순. 적어도 stop_after_s 만큼의 구간을 담아야 미복귀 판정이 된다.
 */
export function evaluate(samples: Sample[], params: RecipeParams): Evaluation {
  const conditions: Condition[] = []
  let directive: Directive = { state: "ok", naoh_rate: null, reason: null }
  if (samples.length === 0) return { conditions, directive }
  const last = samples[samples.length - 1]
  const il = params.interlock
  const lo = params.ph_target - params.ph_tol
  const hi = params.ph_target + params.ph_tol

  // ── pH ──
  const low = runStart(samples, (s) => s.ph, (v) => v < lo)
  const high = low ? null : runStart(samples, (s) => s.ph, (v) => v > hi)
  const out = low ?? high
  if (out) {
    const heldS = (last.t - out.since) / 1000
    const dir = low ? "하한" : "상한"
    const limit = low ? lo : hi
    const hard = Math.abs(out.value - params.ph_target) > il.hard_ph_dev
    if (hard) {
      conditions.push({ kind: "ph_hard", severity: "crit", since: out.since, value: out.value, limit: r2(params.ph_target + (low ? -1 : 1) * il.hard_ph_dev),
        message: `pH ${out.value.toFixed(2)} — 즉시 정지 한계 초과`, action: il.auto_stop ? "원료 투입 정지(인터록)" : "알림 · 작업자 확인" })
      if (il.auto_stop) directive = { state: "stop", naoh_rate: null, reason: "ph_hard" }
    } else if (heldS >= il.stop_after_s) {
      conditions.push({ kind: "ph_unrecovered", severity: "crit", since: out.since, value: out.value, limit: r2(limit),
        message: `pH ${out.value.toFixed(2)} — ${Math.round(il.stop_after_s / 60)}분 동안 범위로 돌아오지 않음`, action: il.auto_stop ? "원료 투입 정지(인터록)" : "알림 · 작업자 확인" })
      if (il.auto_stop) directive = { state: "stop", naoh_rate: null, reason: "ph_unrecovered" }
    } else if (heldS >= il.alarm_delay_s) {
      const rate = correctedNaohRate(params, out.value)
      conditions.push({ kind: low ? "ph_low" : "ph_high", severity: "warn", since: out.since, value: out.value, limit: r2(limit),
        message: `pH ${out.value.toFixed(2)} — ${dir}(${limit.toFixed(2)}) 이탈`,
        action: il.auto_correct ? `NaOH ${params.feeds.naoh.rate.toFixed(2)} → ${rate.toFixed(2)} mL/min 자동 보정` : "알림 · 작업자 확인 후 보정" })
      if (il.auto_correct) directive = { state: "correct", naoh_rate: rate, reason: low ? "ph_low" : "ph_high" }
    }
  }

  // ── 온도 · 교반 — 알람까지만(보정·정지 대상이 아니다) ──
  const simple: [ConditionKind, (s: Sample) => number | null, number, number, string, string][] = [
    ["temp_dev", (s) => s.temp_c, params.temp_target, params.temp_tol, "온도", "℃"],
    ["rpm_dev", (s) => s.rpm, params.rpm_target, params.rpm_tol, "교반", "rpm"],
  ]
  for (const [kind, pick, target, tol, label, unit] of simple) {
    const run = runStart(samples, pick, (v) => Math.abs(v - target) > tol)
    if (run && (last.t - run.since) / 1000 >= il.alarm_delay_s) {
      const limit = run.value > target ? target + tol : target - tol
      conditions.push({ kind, severity: "warn", since: run.since, value: run.value, limit: r2(limit),
        message: `${label} ${r2(run.value)} ${unit} — 범위(${r2(target - tol)}–${r2(target + tol)}) 이탈`, action: "알림 · 설비 점검" })
    }
  }

  // ── 투입량 ──
  // NaOH 는 pH 에 맞춰 일부러 움직이므로 허용오차가 아니라 보정 한도를 넘을 때만 이상으로 본다.
  // 투입이 정지된 상태(지시가 stop)에서는 0 이 정상이므로 보지 않는다.
  if (directive.state !== "stop") {
    for (const k of FEED_KEYS) {
      const spec = params.feeds[k]
      if (spec.rate <= 0) continue
      const tolPct = k === "naoh" ? Math.max(spec.tol_pct, il.correct_max_pct) : spec.tol_pct
      const pick = (s: Sample) => s[`feed_${k}` as `feed_${FeedKey}`]
      const run = runStart(samples, pick, (v) => Math.abs(v - spec.rate) / spec.rate * 100 > tolPct)
      if (run && (last.t - run.since) / 1000 >= il.alarm_delay_s) {
        const devPct = (run.value - spec.rate) / spec.rate * 100
        const severe = Math.abs(devPct) > 50
        conditions.push({ kind: `feed_${k}_dev` as ConditionKind, severity: severe ? "crit" : "warn", since: run.since, value: run.value, limit: spec.rate,
          message: `${FEED_LABEL[k]} 투입 ${r2(run.value)} mL/min — 설정 ${spec.rate} 대비 ${devPct >= 0 ? "+" : ""}${devPct.toFixed(1)} %`,
          action: severe ? "알림 · 펌프 토출 점검" : "알림 · 기록" })
      }
    }
  }
  return { conditions, directive }
}
