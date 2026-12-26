// AI 어드바이저 연결 — 계산된 예측을 글로 옮기기만 한다. 숫자를 새로 만들지 않는다.
//
//   forecastContextBlock  화면이 어드바이저에 보내는 컨텍스트에 붙는 '[수요 예측]' 블록
//   isDemandQuestion      "다음 달 얼마나 준비해야 해?" 같은 질문인가
//   demandAnswer          LLM 키가 없을 때의 규칙 기반 답 — 블록의 줄을 그대로 옮긴다
//
// LLM 에게 숫자 예측을 시키지 않는다(요청서 5장). LLM 은 블록의 값을 인용해 설명만 한다.

import type { Driver, ForecastWeek, GapWeek, ModelName, ProductKind } from "./types"

/** GET /api/agri/forecast(요약)의 품목 한 줄 — 필요한 칸만. */
export interface ForecastSummaryItem {
  product: { name: string; kind: ProductKind; unit: string }
  tier: "insufficient" | "basic" | "full"
  model: ModelName | null
  mape: number | null
  historyWeeks: number
  recentAverage: number | null
  forecast: ForecastWeek[]
  gap: GapWeek[]
  drivers: Driver[]
}

export const FORECAST_BLOCK_TITLE = "[수요 예측]"

const MODEL_KO: Record<ModelName, string> = {
  baseline: "기준선(직전 4주 평균)", ses: "지수평활", holt: "추세 지수평활",
  holt_winters: "계절 지수평활", ridge: "외부 변수 회귀",
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

function driverText(d: Driver): string | null {
  const v = d.value
  const dir = d.direction === "up" ? "상승" : d.direction === "down" ? "하락" : "보합"
  const tail = d.basis === "reference" ? "(참고)" : ""
  switch (d.code) {
    case "holiday": return typeof v === "string" && v ? `${v} 주간${tail}` : null
    case "price": return typeof v === "number" ? `도매가격 ${fmt(Math.abs(v))}% ${dir}${tail}` : null
    case "volume": return typeof v === "number" ? `거래물량 ${fmt(Math.abs(v))}% ${dir}${tail}` : null
    case "search": return typeof v === "number" ? `검색 관심도 ${fmt(Math.abs(v))}% ${dir}${tail}` : null
    case "trend": return d.direction === "flat" ? null : `최근 추세 ${dir}${tail}`
    case "season": return d.direction === "flat" ? null : `계절 영향 ${dir}${tail}`
    case "lag": return d.direction === "flat" ? null : `최근 발주량 ${dir}${tail}`
    case "weather": return d.direction === "flat" ? null : `날씨 영향 ${dir}${tail}`
    default: return null
  }
}

function gapText(g: GapWeek, unit: string, kind: ProductKind): string | null {
  if (g.gap == null) return null
  if (kind === "kit") return null
  if (g.advice === "plant_more") return `${g.week} 주 부족 ${fmt(g.gap)}${unit}`
  if (g.advice === "hold") return `${g.week} 주 과잉 ${fmt(-g.gap)}${unit}`
  return null
}

/** 컨텍스트 블록. 품목이 없으면 빈 문자열. maxChars 를 넘으면 뒤 품목을 뺀다. */
export function forecastContextBlock(items: ForecastSummaryItem[], maxChars = 900): string {
  if (!items.length) return ""
  const lines: string[] = [FORECAST_BLOCK_TITLE]
  for (const it of items) {
    const { name, unit, kind } = it.product
    const kindKo = kind === "kit" ? "키트" : "작물"
    let line: string
    if (it.tier === "insufficient" || !it.forecast.length) {
      const avg = it.recentAverage != null ? `, 최근 4주 평균 ${fmt(it.recentAverage)}${unit}` : ""
      line = `- ${name}(${kindKo}): 데이터 부족(발주 이력 ${it.historyWeeks}주, 8주부터 예측) — 예측 수치 없음${avg}`
    } else {
      const next = it.forecast[0]
      const band = next.lower != null && next.upper != null ? ` (80% 구간 ${fmt(next.lower)}~${fmt(next.upper)})` : ""
      const total = it.forecast.reduce((s, f) => s + f.yhat, 0)
      const acc = it.mape != null ? `MAPE ${Math.round(it.mape * 100)}%` : "정확도 측정 전"
      const drivers = it.drivers.map(driverText).filter(Boolean).slice(0, 3).join("·")
      const gaps = it.gap.map((g) => gapText(g, unit, kind)).filter(Boolean).join(", ")
      line = `- ${name}(${kindKo}): 다음 주 ${fmt(next.yhat)}${unit}${band}, 4주 합계 ${fmt(total)}${unit}, `
        + `${it.model ? MODEL_KO[it.model] : ""} ${acc}`
        + (drivers ? `, 요인 ${drivers}` : "")
        + (gaps ? `, 과부족 ${gaps}` : "")
    }
    if ([...lines, line].join("\n").length > maxChars) break
    lines.push(line)
  }
  return lines.length > 1 ? lines.join("\n") : ""
}

/** 컨텍스트에서 '[수요 예측]' 블록 앞부분만 돌려준다. 블록이 없으면 그대로.
 *  스마트팜 어드바이저의 규칙 기반 요약이 "베드별 최신 측정:" 뒤를 통째로 옮기므로,
 *  블록을 떼지 않으면 예측 줄이 베드 측정값처럼 섞여 나온다. */
export function withoutForecastBlock(context: string): string {
  const start = context.indexOf(FORECAST_BLOCK_TITLE)
  return start < 0 ? context : context.slice(0, start).trimEnd()
}

/** 수요·발주·준비 물량을 묻는 질문인가. */
export function isDemandQuestion(question: string): boolean {
  return /(수요|발주|주문량|얼마나\s*(준비|만들|심|생산)|준비해야|생산량|재고|파종|정식\s*물량|키트\s*몇|몇\s*개)/.test(question)
}

/** 규칙 기반 답. 컨텍스트에 블록이 없으면 어디서 입력하는지 알려 준다. */
export function demandAnswer(context: string): string {
  const start = context.indexOf(FORECAST_BLOCK_TITLE)
  if (start < 0) {
    return [
      "## 수요 예측",
      "",
      "아직 계산된 수요 예측이 없습니다.",
      "",
      "- **Farm365 → 수요 예측**에서 품목(키트·작물)을 등록하고",
      "- **발주 입력**에서 주문을 기록하면, 8주부터 주 단위로 다음 4주 수요를 계산합니다.",
      "",
      "예측 수치는 발주 이력으로 계산한 값만 보여 드립니다. 기록이 없을 때 숫자를 짐작해 드리지 않습니다.",
    ].join("\n")
  }
  const rows = context.slice(start + FORECAST_BLOCK_TITLE.length).split("\n")
    .filter((l) => l.startsWith("- ")).map((l) => l.trim())
  return [
    "## 다음 4주 수요 예측",
    "",
    ...rows,
    "",
    "- 숫자는 발주 이력으로 계산한 주 단위 예측입니다(80% 구간은 과거 예측 오차로 만든 범위).",
    "- '데이터 부족' 품목은 발주가 8주 이상 쌓이면 예측이 나옵니다.",
    "- 작물은 베드의 정식일·수확 예정일로 공급을 맞대어 부족·과잉을 알려 드립니다. 자세한 표는 **수요 예측** 화면에 있습니다.",
  ].join("\n")
}
