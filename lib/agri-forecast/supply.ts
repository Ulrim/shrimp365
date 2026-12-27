// 공급 예정과 과부족 — 수요 예측과 따로 계산한다.
//
// 센서 값은 '수요'가 아니라 '공급 가능량'을 설명한다. 그래서 수요 모델 입력에 넣지
// 않고, 베드의 정식일·수확 예정일과 품목의 베드당 수확량으로 주별 수확 예정량을
// 만든 뒤 수요 예측과 맞대어 본다. 최근 센서 이상은 '수확 지연 위험'으로 표시만
// 하고 수량을 깎지 않는다 — 얼마나 늦어질지는 아무도 모른다.

import { FORECAST_CONFIG } from "./config"
import type { ForecastWeek, GapWeek, ProductKind, SupplyBed, SupplyWeek } from "./types"
import { addDays, isValidDate, weekStart } from "./weeks"

export interface SupplyInput {
  kind: ProductKind
  weeks: string[]
  beds: SupplyBed[]
  /** 베드 한 개를 한 번 수확할 때 나오는 수량(품목 단위). 없으면 공급을 계산하지 않는다. */
  bedYield: number | null
  /** 정식부터 수확까지 일수 — 베드에 수확 예정일이 없을 때 쓴다 */
  cycleDays: number | null
}

/** 베드의 수확 예정일 — 베드에 적힌 날, 없으면 정식일 + 재배 주기. */
export function harvestDate(bed: SupplyBed, cycleDays: number | null): string | null {
  if (bed.harvestOn && isValidDate(bed.harvestOn)) return bed.harvestOn
  if (bed.plantedOn && isValidDate(bed.plantedOn) && cycleDays && cycleDays > 0) {
    return addDays(bed.plantedOn, Math.round(cycleDays))
  }
  return null
}

export function supplyByWeek({ kind, weeks, beds, bedYield, cycleDays }: SupplyInput): SupplyWeek[] {
  // 키트는 재배해서 나오는 물건이 아니다 — 공급(생산)은 권고의 대상이지 계산 대상이 아니다.
  const computable = kind === "crop" && beds.length > 0 && bedYield != null && bedYield > 0
  return weeks.map((week) => {
    const harvesting = beds
      .map((bed) => ({ bed, on: harvestDate(bed, cycleDays) }))
      .filter((x) => x.on && weekStart(x.on) === week)
      .map(({ bed }) => ({ id: bed.id, name: bed.name, anomaly: bed.anomaly }))
    return {
      week,
      supply: computable ? harvesting.length * (bedYield as number) : null,
      beds: harvesting,
      delayRisk: harvesting.some((b) => b.anomaly),
    }
  })
}

export function gapByWeek(kind: ProductKind, forecast: ForecastWeek[], supply: SupplyWeek[], weeks: string[]): GapWeek[] {
  const demandOf = new Map(forecast.map((f) => [f.week, f.yhat]))
  const supplyOf = new Map(supply.map((s) => [s.week, s]))
  return weeks.map((week) => {
    const demand = demandOf.get(week) ?? null
    const s = supplyOf.get(week)
    const supplyQty = s?.supply ?? null
    const delayRisk = s?.delayRisk ?? false
    if (demand == null) {
      return { week, demand: null, supply: supplyQty, gap: null, advice: "no_forecast", delayRisk }
    }
    if (kind === "kit") {
      return { week, demand, supply: null, gap: null, advice: "produce", delayRisk: false }
    }
    if (supplyQty == null) {
      return { week, demand, supply: null, gap: null, advice: "no_supply", delayRisk }
    }
    const gap = Math.round((demand - supplyQty) * 10) / 10
    const tolerance = Math.max(1, demand * FORECAST_CONFIG.balancedTolerance)
    const advice = gap > tolerance ? "plant_more" : gap < -tolerance ? "hold" : "balanced"
    return { week, demand, supply: supplyQty, gap, advice, delayRisk }
  })
}
