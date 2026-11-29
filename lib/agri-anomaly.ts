// 스마트팜(수경재배) AI 이상감지 — 기준값을 넘기 전에 "평소와 다른 움직임"을 찾는다.
//
// raspberry-pi/anomaly.py · lib/thresholds.ts(detectTrendAnomalies)와 같은 세 가지를 본다:
//   급변(surge)      짧은 간격에 크게 튀었다 — 전극 이탈, 펌프 정지, 양액 보충 사고
//   연속 악화(drift) 한 방향으로 계속 간다 — 필터 막힘, EC 농축
//   범위 이탈(deviation) 이 베드의 평소 분포(표본 평균±3σ)에서 벗어났다
//
// 새우용 detectTrendAnomalies 는 항목 표(TREND_RULES)가 새우 수질 키라서 EC·유량·차압이 없다.
// 그 표를 늘리면 새우 판정이 움직일 수 있어(회귀 위험) 농업 판정은 이 파일에 따로 둔다.
// 새우 코드는 한 줄도 건드리지 않는다.
//
// ⚠ 이 판정에서 가장 조심할 것은 탐지가 아니라 **오탐**이다. 아래 네 가지는 모두
// 새우 쪽(lib/thresholds.ts)이 초판에서 겪고 고쳐 둔 것이고, 그 결론을 그대로 옮겼다.
//
//   ① 센서별로 나눈다. wq_series 는 `GROUP BY (버킷, device_id)` 라 센서가 두 대면
//      **같은 버킷 시각에 행이 두 개** 온다(supabase/migrations/wq_series_year.sql).
//      대시보드는 deviceId 를 넘기지 않아 전 센서가 섞여 오고, 수동 입력은 device_id 가
//      null 이다. 섞인 채로 이웃을 비교하면 두 센서의 캘리브레이션 차이(또는 센서값과
//      손기록의 차이)가 영원히 "급변"으로 잡힌다 — 같은 버킷이면 두 점의 시각이 같아
//      간격 상한도 무력하다. 그래서 반드시 센서별로 나눈 뒤 각각 시각순으로 본다.
//
//   ② 하루 주기가 큰 항목(양액 온도·pH·DO)은 **연속 악화를 세지 않는다.** 온실 양액조는
//      오전→오후 2~4℃ 상승이 정상이고 그에 따라 DO·pH 도 함께 움직인다. 이 주기를
//      "연속 악화"로 세면 정상 베드가 온종일 붉게 뜬다(새우 초판이 이 실수를 했다).
//      새우는 그 자리를 **날짜별 극값 ≥3일** 판정으로 대신하지만, 이 화면의 데이터 창은
//      24시간(getWaterQuality(tankId, 24))이라 날짜가 3개 모이지 않는다. 그래서 주기성
//      항목은 급변·범위 이탈로만 본다 — 없는 판정이 틀린 판정보다 낫다.
//      (주기와 무관한 수온 과열·DO 저하는 임계값·레시피 판정이 이미 알림으로 잡는다.)
//
//   ③ 급변의 간격 상한은 2시간이다. 새우 주석대로 "하루 주기의 2시간치 변화(수온 ~1℃,
//      DO ~0.8, pH ~0.14)는 어느 surge 값보다 작아 이 상한이 곧 주기성 오탐의 방어선"이다.
//      3시간으로 늘리면 자연 변화폭이 ~1.5℃·~1.2ppm·~0.21 로 커져 DO 의 방어선이 무너진다.
//      24시간 창의 버킷 폭은 6분(240점 상한)이라 2시간은 센서 기록에 넉넉하다.
//
//   ④ 비율 기준(유량·차압)에는 **최소 절대폭을 함께 요구한다.** 상대 30% 뿐이면 기준값이
//      작을 때 노이즈가 위험으로 뜬다(유량 0.5→0.3, 차압 0.10→0.20). 이 절대폭은 0 기준선
//      문제도 같이 해결한다 — 차압 0→0.2 는 걸리지 않고 0→6 은 걸린다.
//
// 0 의 뜻은 agriIsMissing 이 정한다 — EC·pH·온도·DO 의 0 은 "안 쟀다", 유량 0 은 펌프 정지(실측).
import { agriIsMissing } from "@/lib/agri-standards"
import type { AgriParamKey } from "@/lib/agri-params"
import type { WaterQualityReading } from "@/types"

/** 판정에 곁들이는 맥락.
 *
 *  **판정을 바꾸지 않는다** — 등급도 종류도 그대로 두고 "읽는 법"만 덧붙인다.
 *  문구를 여기 담지 않는 것은 알림 키 규약과 같은 이유다: 저장(전달)은 키로 하고
 *  현지화는 표시 시점에 한다(카드가 4개 언어 사전에서 고른다). */
export type AgriAnomalyContext = "pump_restart"

export interface AgriAnomaly {
  parameter: AgriParamKey
  kind: "surge" | "drift" | "deviation"
  type: "danger" | "warning"
  /** 화면에 그대로 보이는 한국어 설명(새우 detectTrendAnomalies 의 message 와 같은 관례). */
  message: string
  /** 있으면 카드가 이 맥락 한 줄을 함께 보여 준다. 판정과는 무관하다. */
  context?: AgriAnomalyContext
}

type Worsening = "up" | "down" | "both"

interface Rule {
  worsening: Worsening
  /** 급변 기준 절대폭(저장 단위). 범위 이탈의 "최소 유의 변화"(÷4) 근거이기도 하다. */
  surgeAbs: number
  /** 급변 기준 비율(직전 값 대비). 있으면 surgeAbs 와 **둘 다** 넘어야 급변이다. */
  surgeRel?: number
  /** 하루 주기가 큰 항목인가. 참이면 연속 악화를 세지 않는다(위 주석 ②). */
  diurnal: boolean
  label: string
  /** 메시지용 환산 — 저장값 × scale. EC 는 µS/cm → mS/cm. */
  scale: number
  digits: number
  unit: string
}

const RULES: Record<AgriParamKey, Rule> = {
  conductivity:  { worsening: "both", surgeAbs: 300, diurnal: false, label: "EC",       scale: 1 / 1000, digits: 2, unit: "mS/cm" },
  ph:            { worsening: "both", surgeAbs: 0.4, diurnal: true,  label: "pH",       scale: 1,        digits: 2, unit: "" },
  temperature:   { worsening: "both", surgeAbs: 2.0, diurnal: true,  label: "양액 온도", scale: 1,        digits: 1, unit: "°C" },
  do_level:      { worsening: "down", surgeAbs: 1.2, diurnal: true,  label: "DO",       scale: 1,        digits: 1, unit: "ppm" },
  // 유량·차압은 기준값이 농장마다 크게 달라 비율로 본다. 절대 하한은 실무상 의미 있는
  // 최소 변화 — 유량 1 L/min(순환 펌프 한 대분 변화), 차압 0.5 kPa(필터 막힘의 첫 단계).
  flow_rate:     { worsening: "down", surgeAbs: 1.0, surgeRel: 0.3, diurnal: false, label: "유량", scale: 1, digits: 1, unit: "L/min" },
  diff_pressure: { worsening: "up",   surgeAbs: 0.5, surgeRel: 0.3, diurnal: false, label: "차압", scale: 1, digits: 1, unit: "kPa" },
}

const H = 3600_000
/** 판정에 필요한 최소 측정 횟수. 2~3개로는 추세라고 부를 수 없다. */
export const AGRI_ANOMALY_MIN_SAMPLES = 4
/** 두 기록이 이보다 벌어져 있으면 그 사이 변화를 "급변"이라 부르지 않는다(위 주석 ③). */
const SURGE_MAX_GAP_H = 2
/** 최근 몇 시간까지 되짚어 급변을 찾을지. 마지막 한 점만 보면 새벽에 벌어졌다
 *  회복된 사고를 아침에 놓친다. */
const SURGE_SCAN_H = 6
/** 연속 악화를 볼 최대 구간과, 그보다 짧으면 노이즈로 보는 최소 구간. */
const DRIFT_WINDOW_H = 12
const DRIFT_MIN_SPAN_H = 2
/** 펌프 재가동 맥락을 붙일 시간 창. 차압 변화가 유량 복귀로부터 이 시간 안의 일이면
 *  "재가동 직후"로 읽을 수 있다. 급변 되짚기 창과 같은 6시간을 쓴다 — 판정이 보던
 *  구간과 다른 창을 쓰면 "판정은 났는데 맥락은 없다"가 또 생긴다. */
const PUMP_RESTART_CONTEXT_H = SURGE_SCAN_H
/** 평소 범위(평균·표준편차)를 논하려면 이만큼의 표본이 있어야 한다. */
const DEVIATION_MIN_SAMPLES = 12
const DEVIATION_SIGMA = 3

interface Point { t: number; v: number }

function isWorsening(delta: number, w: Worsening): boolean {
  if (delta === 0) return false
  return w === "both" ? true : w === "up" ? delta > 0 : delta < 0
}

/** 이 기준값에서 "급변"이라 부를 최소 변화폭. 비율 기준 항목은 절대폭과 비율 중 큰 쪽 —
 *  즉 둘을 **모두** 넘어야 한다. 비율만 쓰면 기준값이 작을 때 노이즈가 걸리고,
 *  기준값이 0 이면 어떤 변화도 못 잡는다(위 주석 ④). */
function surgeLimit(rule: Rule, base: number): number {
  return Math.max(rule.surgeAbs, Math.abs(base) * (rule.surgeRel ?? 0))
}

function fmtGap(ms: number): string {
  const h = ms / H
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}분 전`
  if (h < 48) return `${Math.round(h)}시간 전`
  return `${Math.round(h / 24)}일 전`
}

/** 끝에서 거슬러 올라가며 연속으로 같은 방향인 구간의 시작 인덱스. */
function runStart(pts: Point[], sign: number, maxSpanMs: number): number {
  const last = pts.length - 1
  let i = last
  while (i > 0) {
    const d = pts[i].v - pts[i - 1].v
    if (d === 0 || Math.sign(d) !== sign) break
    if (pts[last].t - pts[i - 1].t > maxSpanMs) break
    i--
  }
  return i
}

/** 한 항목의 측정점을 **센서별로** 갈라 각각 시각순으로 돌려준다(위 주석 ①).
 *  수동 입력(device_id = null)은 한 묶음으로 본다 — 사람이 적은 기록끼리는 같은 계열이다.
 *  최소 표본을 못 넘긴 계열은 아예 빼므로, 결과가 빈 배열이면 "판정할 수 없다"는 뜻이다. */
function seriesByDevice(readings: WaterQualityReading[], key: AgriParamKey): Point[][] {
  const groups = new Map<string, Point[]>()
  for (const r of readings) {
    const v = r[key]
    if (typeof v !== "number" || agriIsMissing(key, v)) continue
    const t = new Date(r.recorded_at).getTime()
    if (!Number.isFinite(t)) continue
    const g = r.device_id ?? "__manual__"
    const arr = groups.get(g)
    if (arr) arr.push({ t, v })
    else groups.set(g, [{ t, v }])
  }
  const out: Point[][] = []
  for (const pts of groups.values()) {
    if (pts.length < AGRI_ANOMALY_MIN_SAMPLES) continue
    pts.sort((a, b) => a.t - b.t)
    out.push(pts)
  }
  return out
}

/** 판정 한 건과 **그 판정이 가리키는 시각**. 시각은 맥락(펌프 재가동) 판단에만 쓰고
 *  판정 자체에는 영향이 없다 — 그래서 공개 타입(AgriAnomaly)에 넣지 않는다. */
interface Judged { anomaly: AgriAnomaly; at: number }

/** 한 센서의 한 항목에서 이상 징후를 하나 뽑는다 — 급변 → 연속 악화 → 범위 이탈 순으로
 *  먼저 걸린 것만 쓴다. 같은 값에 세 줄이 뜨면 읽는 사람이 무엇부터 볼지 알 수 없다. */
function judge(key: AgriParamKey, rule: Rule, pts: Point[]): Judged | null {
  const fmt = (n: number) => (n * rule.scale).toFixed(rule.digits)
  const withUnit = (n: number) => `${fmt(n)}${rule.unit ? " " + rule.unit : ""}`
  const last = pts[pts.length - 1]

  // ① 급변 — 최근 구간을 되짚어 기준폭 대비 가장 심한 것을 쓴다.
  let worst: { from: Point; to: Point; size: number; limit: number } | null = null
  for (let i = pts.length - 1; i > 0; i--) {
    if (last.t - pts[i].t > SURGE_SCAN_H * H) break
    const a = pts[i - 1], b = pts[i]
    if (b.t - a.t > SURGE_MAX_GAP_H * H) continue     // 벌어진 간격은 급변이라 못 부른다
    const delta = b.v - a.v
    if (!isWorsening(delta, rule.worsening)) continue
    const size = Math.abs(delta)
    const limit = surgeLimit(rule, a.v)
    if (size < limit) continue
    // 비율 기준이 섞여 있어 폭의 절대값이 아니라 "기준폭의 몇 배인가"로 고른다.
    if (!worst || size / limit > worst.size / worst.limit) worst = { from: a, to: b, size, limit }
  }
  if (worst) {
    return {
      anomaly: {
        parameter: key, kind: "surge",
        // 기준폭의 2배를 넘을 때만 위험 — 새우와 같은 등급 규칙. 기준폭 한 번 넘은 것은 주의다.
        type: worst.size >= worst.limit * 2 ? "danger" : "warning",
        message: `${rule.label} ${fmtGap(Date.now() - worst.to.t)} ${withUnit(worst.from.v)} → ${withUnit(worst.to.v)} 급변`,
      },
      at: worst.to.t,
    }
  }

  // ② 연속 악화 — 주기성이 없는 항목(EC·유량·차압)만. 끝에서 거슬러 같은 방향이 이어진 구간.
  if (!rule.diurnal) {
    const step = last.v - pts[pts.length - 2].v
    const sign = Math.sign(step)
    if (sign !== 0 && isWorsening(step, rule.worsening)) {
      const i0 = runStart(pts, sign, DRIFT_WINDOW_H * H)
      const start = pts[i0]
      const span = last.t - start.t
      const total = Math.abs(last.v - start.v)
      const limit = surgeLimit(rule, start.v)
      // 방향이 이어지는 것만으로는 부족하다 — 합계 변화가 급변 기준폭만큼은 되어야 한다.
      if (pts.length - 1 - i0 >= 3 && span >= DRIFT_MIN_SPAN_H * H && total >= limit) {
        return {
          anomaly: {
            parameter: key, kind: "drift",
            type: total >= limit * 2 ? "danger" : "warning",
            message: `${rule.label} ${Math.round(span / H)}시간째 ${sign > 0 ? "상승" : "하락"} 중 (${withUnit(start.v)} → ${withUnit(last.v)})`,
          },
          at: last.t,
        }
      }
    }
  }

  // ③ 평소 범위 이탈 — 마지막 값을 뺀 나머지의 평균±3σ.
  //    **표본** 표준편차(÷(N−1))를 쓰고, 급변 기준폭의 1/4 을 최소 유의 변화로 요구한다.
  //    모집단 식(÷N)에 가드가 없던 초판은 값이 거의 고정된 구간에서 pH 0.07 같은
  //    실무상 무의미한 차이를 이탈로 찍었다(새우가 같은 실수를 하고 고친 자리다).
  if (pts.length >= DEVIATION_MIN_SAMPLES) {
    const base = pts.slice(0, -1).map(p => p.v)
    const mean = base.reduce((s, x) => s + x, 0) / base.length
    const variance = base.reduce((s, x) => s + (x - mean) ** 2, 0) / (base.length - 1)
    const sd = Math.sqrt(variance)
    const gap = last.v - mean
    if (sd > 0 && Math.abs(gap) >= rule.surgeAbs / 4 && Math.abs(gap) / sd >= DEVIATION_SIGMA
        && isWorsening(gap, rule.worsening)) {
      return {
        anomaly: {
          parameter: key, kind: "deviation", type: "warning",
          message: `${rule.label} ${withUnit(last.v)} — 평소(${withUnit(mean)})에서 벗어남`,
        },
        at: last.t,
      }
    }
  }

  return null
}

// ── 펌프 재가동 맥락 ────────────────────────────────────────────────────
//
// 정지했다 다시 돈 펌프는 차압을 **정상적으로도** 끌어올린다. `유량 0,0,0→12` 와
// `차압 0,0,0→2.0` 을 함께 넣으면 출력은 "차압 0.0 → 2.0 kPa 급변 (danger)" 한 줄뿐이다
// (유량 복귀는 악화 방향이 아니라 설계대로 무표시). 정지가 몇 시간 전이면 유량 쪽
// 맥락은 사라지고 차압만 빨갛게 남아, 읽는 사람은 필터가 막힌 줄 안다.
//
// **판정에서 빼지는 않는다.** `worsening: "up"` 비율 항목에서 `0 → 양수` 상승을
// 제외하면 "재가동했는데 차압이 0 → 6 kPa(이미 막힌 필터)" 를 놓친다. 그건 진짜
// 위험이고, 없는 판정이 틀린 판정보다 낫다는 원칙은 **놓치자**는 뜻이 아니다.
// 그래서 등급도 종류도 그대로 두고 맥락 한 줄만 함께 준다.

/** 이 베드에서 유량이 0 에서 올라온 가장 최근 시각. 없으면 null.
 *
 *  판정과 **같은 계열 분리**(seriesByDevice)를 쓴다 — 유량이 어느 센서에 붙어 있어도
 *  같은 베드의 사실이므로 센서를 가리지 않고 가장 늦은 복귀를 집는다. 최소 표본을
 *  못 넘긴 유량 계열은 여기서도 빠진다(맥락도 판정과 같은 근거 위에 선다). */
function lastPumpRestartAt(readings: WaterQualityReading[]): number | null {
  let at: number | null = null
  for (const pts of seriesByDevice(readings, "flow_rate")) {
    for (let i = 1; i < pts.length; i++) {
      // 0 은 유량에서 실측이다(AGRI_ZERO_MEANING) — "안 쟀다"가 아니라 정지다.
      if (pts[i - 1].v === 0 && pts[i].v > 0 && (at === null || pts[i].t > at)) at = pts[i].t
    }
  }
  return at
}

/** 판정 결과 한 벌.
 *
 *  **두 값을 함께 돌려주는 이유**: 전에는 `detectAgriAnomalies` 와
 *  `agriAnalyzableCount` 가 각각 센서별 분리(seriesByDevice)를 6회씩 돌렸다.
 *  성능은 무해하지만 둘이 **어긋날 여지**가 문제였다 — 한쪽의 표본 조건만
 *  고치면 "분석 가능 0개"인데 이상 징후가 떠 있는 상태가 만들어진다.
 *  같은 한 번의 분리에서 둘을 함께 내면 그 조합이 구조적으로 불가능해진다. */
export interface AgriAnomalyResult {
  /** 항목당 최대 하나. 센서가 여럿이면 그 항목에서 가장 심한 것만. */
  anomalies: AgriAnomaly[]
  /** 판정에 실제로 쓸 수 있는 항목 수 — 센서별로 나눈 뒤 최소 표본을 넘긴 항목의 가지수.
   *  0 이면 "이상 없음"이 아니라 "아직 분석할 값이 없음"이다. 기록 수(readings.length)로는
   *  이것을 알 수 없다 — 환경 측정만 20건 쌓인 베드도 EC·유량 판정은 0 건이다. */
  analyzable: number
}

/** 한 베드의 측정 기록(순서·센서 무관)에서 이상 징후와 분석 가능 항목 수를 함께 뽑는다. */
export function detectAgriAnomalies(readings: WaterQualityReading[]): AgriAnomalyResult {
  if (readings.length < AGRI_ANOMALY_MIN_SAMPLES) return { anomalies: [], analyzable: 0 }

  const best = new Map<AgriParamKey, AgriAnomaly>()
  const keep = (a: AgriAnomaly) => {
    const cur = best.get(a.parameter)
    if (!cur || (cur.type !== "danger" && a.type === "danger")) best.set(a.parameter, a)
  }

  // 차압 판정에 맥락을 붙일지 보려면 유량 쪽 사실이 필요하다 — 베드당 한 번만 구한다.
  const restartAt = lastPumpRestartAt(readings)

  let analyzable = 0
  for (const key of Object.keys(RULES) as AgriParamKey[]) {
    const rule = RULES[key]
    // 센서별 분리는 항목마다 **한 번**이다. 그 결과로 판정과 집계를 같이 한다.
    const series = seriesByDevice(readings, key)
    if (series.length > 0) analyzable++
    for (const pts of series) {
      const found = judge(key, rule, pts)
      if (!found) continue
      // 차압이 움직인 시각이 유량 복귀 이후 6시간 안이면 "재가동 직후" 로 읽을 수 있다.
      const restarted = key === "diff_pressure" && restartAt !== null
        && found.at >= restartAt && found.at - restartAt <= PUMP_RESTART_CONTEXT_H * H
      keep(restarted ? { ...found.anomaly, context: "pump_restart" } : found.anomaly)
    }
  }

  // 위험을 먼저, 그다음 급변 → 연속 악화 → 범위 이탈 순으로 읽히게 한다.
  const kindOrder = { surge: 0, drift: 1, deviation: 2 }
  const anomalies = [...best.values()].sort((a, b) =>
    (a.type === b.type ? 0 : a.type === "danger" ? -1 : 1) || kindOrder[a.kind] - kindOrder[b.kind])
  return { anomalies, analyzable }
}
