// 수요 예측 설정값 — 요청서 '1. 기본 가정'을 코드에서 떼어 둔다.
//
// 사람에게 확인한 답(2026-12-01): 품목은 키트와 작물 둘 다, 과거 발주 이력 없음
// (지금부터 입력), 예측 단위는 주, 권고는 키트 생산·재고와 작물 파종·정식 둘 다.

export const FORECAST_CONFIG = {
  /** 예측 구간(주) */
  horizonWeeks: 4,
  /** 이 주 수 미만이면 예측하지 않는다 — '데이터 부족, 참고 지표만' */
  minWeeksBasic: 8,
  /** 이 주 수 이상이면 계절성·외부 변수 모델까지 후보에 넣는다 */
  minWeeksFull: 26,
  /** 화면 차트에 보여 줄 과거 주 수 */
  historyWeeksShown: 26,
  /** 예측 구간의 아래·위 분위수 — 80% 구간 */
  intervalQuantiles: [0.1, 0.9] as const,
  /** 예측 구간을 만들 최소 잔차 수. 모자라면 구간을 내지 않는다. */
  minResidualsForInterval: 5,
  /** Holt-Winters 계절 주기(주). 두 주기(104주) 이상 있어야 후보가 된다. */
  seasonPeriod: 52,
  /** 릿지 회귀 정칙화 세기(표준화한 피처 기준) */
  ridgeLambda: 2,
  /** 수요와 공급 차이를 '맞음'으로 볼 폭(수요 대비) */
  balancedTolerance: 0.1,
} as const

export type ForecastConfig = typeof FORECAST_CONFIG
