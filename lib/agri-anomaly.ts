// 스마트팜(수경재배) AI 이상감지 — 기준값을 넘기 전에 "평소와 다른 움직임"을 찾는다.
//
// raspberry-pi/anomaly.py · lib/thresholds.ts(detectTrendAnomalies)와 같은 세 가지를 본다:
//   급변(surge)      짧은 간격에 크게 튀었다 — 전극 이탈, 펌프 정지, 양액 보충 사고
//   연속 악화(drift) 한 방향으로 계속 간다 — 필터 막힘, 근권 온도 상승, 산소 저하
//   범위 이탈(deviation) 이 베드의 평소 분포(평균±3σ)에서 벗어났다
//
// 새우용 detectTrendAnomalies 는 항목 표(TREND_RULES)가 새우 수질 키라서 EC·유량·차압이 없다.
// 그 표를 늘리면 새우 판정이 움직일 수 있어(회귀 위험) 농업 판정은 이 파일에 따로 둔다.
// 새우 코드는 한 줄도 건드리지 않는다.
//
// 0 의 뜻은 agriIsMissing 이 정한다 — EC·pH·온도·DO 의 0 은 "안 쟀다", 유량 0 은 펌프 정지(실측).
import { agriIsMissing } from "@/lib/agri-standards"
import type { AgriParamKey } from "@/lib/agri-params"
import type { WaterQualityReading } from "@/types"

export interface AgriAnomaly {
  parameter: AgriParamKey
  kind: "surge" | "drift" | "deviation"
  type: "danger" | "warning"
  /** 화면에 그대로 보이는 한국어 설명(새우 detectTrendAnomalies 의 message 와 같은 관례). */
  message: string
}

type Worsening = "up" | "down" | "both"

interface Rule {
  worsening: Worsening
  /** 급변 기준. abs 는 저장 단위 절대값, rel 은 직전 값 대비 비율. */
  surgeAbs?: number
  surgeRel?: number
  label: string
  /** 메시지용 환산 — 저장값 × scale. EC 는 µS/cm → mS/cm. */
  scale: number
  digits: number
  unit: string
}

const RULES: Record<AgriParamKey, Rule> = {
  conductivity:  { worsening: "both", surgeAbs: 300, label: "EC",       scale: 1 / 1000, digits: 2, unit: "mS/cm" },
  ph:            { worsening: "both", surgeAbs: 0.4, label: "pH",       scale: 1,        digits: 2, unit: "" },
  temperature:   { worsening: "both", surgeAbs: 2.0, label: "양액 온도", scale: 1,        digits: 1, unit: "°C" },
  do_level:      { worsening: "down", surgeAbs: 1.2, label: "DO",       scale: 1,        digits: 1, unit: "ppm" },
  flow_rate:     { worsening: "down", surgeRel: 0.3, label: "유량",     scale: 1,        digits: 1, unit: "L/min" },
  diff_pressure: { worsening: "up",   surgeRel: 0.3, label: "차압",     scale: 1,        digits: 1, unit: "kPa" },
}

const H = 3600_000
/** 판정에 필요한 최소 측정 횟수. 2~3개로는 추세라고 부를 수 없다. */
export const AGRI_ANOMALY_MIN_SAMPLES = 4
/** 두 기록이 이보다 벌어져 있으면 그 사이 변화를 "급변"이라 부르지 않는다. */
const SURGE_MAX_GAP_H = 3
/** 연속 악화를 볼 최대 구간과, 그보다 짧으면 노이즈로 보는 최소 구간. */
const DRIFT_WINDOW_H = 12
const DRIFT_MIN_SPAN_H = 2
/** 평소 범위(평균·표준편차)를 논하려면 이만큼의 표본이 있어야 한다. */
const DEVIATION_MIN_SAMPLES = 12
const DEVIATION_SIGMA = 3

interface Point { t: number; v: number }

function isWorsening(delta: number, w: Worsening): boolean {
  if (delta === 0) return false
  return w === "both" ? true : w === "up" ? delta > 0 : delta < 0
}

function fmtGap(ms: number): string {
  const h = ms / H
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}분 전`
  if (h < 48) return `${Math.round(h)}시간 전`
  return `${Math.round(h / 24)}일 전`
}

/** 한 베드의 측정 기록(순서 무관)에서 항목당 최대 하나의 이상 징후를 뽑는다. */
export function detectAgriAnomalies(readings: WaterQualityReading[]): AgriAnomaly[] {
  if (readings.length < AGRI_ANOMALY_MIN_SAMPLES) return []
  const out: AgriAnomaly[] = []

  for (const key of Object.keys(RULES) as AgriParamKey[]) {
    const rule = RULES[key]
    const fmt = (n: number) => (n * rule.scale).toFixed(rule.digits)
    const withUnit = (n: number) => `${fmt(n)}${rule.unit ? " " + rule.unit : ""}`

    const pts: Point[] = []
    for (const r of readings) {
      const v = r[key]
      if (typeof v !== "number" || agriIsMissing(key, v)) continue
      const t = new Date(r.recorded_at).getTime()
      if (Number.isFinite(t)) pts.push({ t, v })
    }
    pts.sort((a, b) => a.t - b.t)
    if (pts.length < AGRI_ANOMALY_MIN_SAMPLES) continue
    const last = pts[pts.length - 1]

    // 1) 급변 — 최근 6시간 안의 연속한 두 점
    let found: AgriAnomaly | null = null
    for (let i = pts.length - 1; i > 0 && last.t - pts[i].t <= 6 * H; i--) {
      const a = pts[i - 1], b = pts[i]
      const gap = b.t - a.t
      if (gap > SURGE_MAX_GAP_H * H) continue
      const delta = b.v - a.v
      if (!isWorsening(delta, rule.worsening)) continue
      const size = Math.abs(delta)
      const limit = rule.surgeAbs ?? (a.v > 0 ? a.v * (rule.surgeRel ?? 0) : Infinity)
      if (size >= limit) {
        found = {
          parameter: key, kind: "surge", type: "danger",
          message: `${rule.label} ${fmtGap(Date.now() - b.t)} ${withUnit(a.v)} → ${withUnit(b.v)} 급변`,
        }
        break
      }
    }

    // 2) 연속 악화 — 끝에서 거슬러 같은 방향이 이어진 구간
    if (!found) {
      let i = pts.length - 1
      const sign = Math.sign(last.v - pts[i - 1].v)
      if (sign !== 0 && isWorsening(sign, rule.worsening)) {
        while (i > 0) {
          const d = pts[i].v - pts[i - 1].v
          if (d === 0 || Math.sign(d) !== sign) break
          if (last.t - pts[i - 1].t > DRIFT_WINDOW_H * H) break
          i--
        }
        const span = last.t - pts[i].t
        const steps = pts.length - 1 - i
        if (steps >= 3 && span >= DRIFT_MIN_SPAN_H * H) {
          found = {
            parameter: key, kind: "drift", type: "warning",
            message: `${rule.label} ${Math.round(span / H)}시간째 ${sign > 0 ? "상승" : "하락"} 중 (${withUnit(pts[i].v)} → ${withUnit(last.v)})`,
          }
        }
      }
    }

    // 3) 평소 범위 이탈 — 마지막 값을 뺀 나머지의 평균±3σ
    if (!found && pts.length >= DEVIATION_MIN_SAMPLES) {
      const base = pts.slice(0, -1).map(p => p.v)
      const mean = base.reduce((s, x) => s + x, 0) / base.length
      const sd = Math.sqrt(base.reduce((s, x) => s + (x - mean) ** 2, 0) / base.length)
      if (sd > 0 && Math.abs(last.v - mean) > DEVIATION_SIGMA * sd && isWorsening(last.v - mean, rule.worsening)) {
        found = {
          parameter: key, kind: "deviation", type: "warning",
          message: `${rule.label} ${withUnit(last.v)} — 평소(${withUnit(mean)})에서 벗어남`,
        }
      }
    }

    if (found) out.push(found)
  }

  // 위험 먼저
  return out.sort((a, b) => (a.type === b.type ? 0 : a.type === "danger" ? -1 : 1))
}
