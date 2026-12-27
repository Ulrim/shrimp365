// 수요 예측 엔진의 입력·출력 모양 — 엔진(lib/agri-forecast/*)과 API·화면이 함께 본다.
//
// 엔진은 순수 TypeScript 다. DB·네트워크·시계를 모른다. 날짜는 모두 'YYYY-MM-DD'
// 문자열(현지 날짜)로 다룬다 — Date 객체의 시간대 해석이 서버(UTC)와 화면(KST)에서
// 달라 주가 하루씩 밀리는 일을 막기 위해서다.

/** 품목 종류. 키트(제품)와 재배 작물을 같은 표에 둔다. */
export type ProductKind = "kit" | "crop"

/** 발주 한 건 — 엔진이 쓰는 칸만. */
export interface OrderPoint {
  /** 발주일 'YYYY-MM-DD' */
  date: string
  quantity: number
}

/** 주 하나의 외부 지표. 값이 없으면 null — 엔진이 빼고 계산한다. */
export interface ExternalWeek {
  /** 그 주의 월요일 'YYYY-MM-DD' */
  week: string
  /** 그 주 안에 공휴일·명절이 있는가 */
  holiday: boolean
  /** 공휴일 이름(여럿이면 첫 번째). 요인 문구에 쓴다. */
  holidayName: string | null
  /** 도매가격 주 평균(원) */
  wholesalePrice: number | null
  /** 도매 거래물량 주 합계 */
  volume: number | null
  /** 평균기온(℃) */
  tavg: number | null
  /** 강수일수(일 강수 1mm 이상) */
  rainDays: number | null
  /** 검색 관심도(0~100 상대값) */
  searchRatio: number | null
}

/** 예측 모델 이름. */
export type ModelName = "baseline" | "ses" | "holt" | "holt_winters" | "ridge"

/** 데이터 양에 따른 단계. */
export type ForecastTier = "insufficient" | "basic" | "full"

/** 영향 요인 하나. */
export interface Driver {
  /** 요인 코드 — 화면이 문구로 바꾼다(lib/i18n/agri/forecast.ts). */
  code:
    | "level" | "trend" | "season" | "holiday"
    | "price" | "volume" | "search" | "weather" | "lag"
  /** 수요를 올리는 쪽인가 내리는 쪽인가 */
  direction: "up" | "down" | "flat"
  /** 크기 — 정렬용. 단위는 요인마다 다르다(주당 수량 또는 표준화 기여도). */
  weight: number
  /** 문구에 넣을 값 — 변화율(%), 공휴일 이름, 주당 증감 수량 등 */
  value: number | string | null
  /**
   * model     : 선택된 모델이 실제로 이 값을 써서 예측했다
   * reference : 모델 입력은 아니고 참고로 보여 주는 지표다 — 화면이 구분해 적는다
   */
  basis: "model" | "reference"
}

/** 예측 주 하나. */
export interface ForecastWeek {
  week: string
  yhat: number
  /** 예측 구간 — 백테스트 잔차가 모자라면 null */
  lower: number | null
  upper: number | null
}

/** 백테스트 결과 한 모델. */
export interface BacktestScore {
  model: ModelName
  /** 실제값 0 인 주는 빼고 잰 평균절대백분율오차(0~1). 계산 불가면 null. */
  mape: number | null
  mae: number
  /** 비교한 (예측, 실제) 쌍의 수 */
  points: number
}

/** 예측 한 번의 결과. */
export interface ForecastResult {
  tier: ForecastTier
  /** 예측을 낸 모델. insufficient 이면 null. */
  model: ModelName | null
  /** 이력에 들어간 주 수(첫 발주 주 ~ 마지막 완결 주) */
  historyWeeks: number
  /** 그중 발주가 한 건도 없던 주 */
  emptyWeeks: string[]
  /** 이력(주별 합계) — 화면 차트용 */
  history: { week: string; qty: number }[]
  /** 향후 예측. insufficient 이면 빈 배열. */
  forecast: ForecastWeek[]
  /** 선택된 모델의 백테스트 점수 */
  score: BacktestScore | null
  /** 비교한 모든 후보의 점수(선택 근거) */
  candidates: BacktestScore[]
  /** 기준선보다 나은 모델이 없어 기준선을 택했는가 */
  fellBackToBaseline: boolean
  drivers: Driver[]
  /** 최근 4주 평균 — 데이터가 모자라도 보여 줄 수 있는 참고값. 이력이 없으면 null. */
  recentAverage: number | null
  /** 예측 기준 주(마지막 완결 주의 다음 주) */
  firstForecastWeek: string
}

/** 공급 계산에 쓰는 베드 하나. */
export interface SupplyBed {
  id: string
  name: string
  /** 정식일 */
  plantedOn: string | null
  /** 수확 예정일(베드에 적힌 값). 없으면 정식일 + 재배 주기. */
  harvestOn: string | null
  /** 최근 센서 이상 — 수확 지연 위험 표시용 */
  anomaly: string | null
}

export interface SupplyWeek {
  week: string
  /** 수확 예정 수량. 공급을 계산할 수 없으면 null(키트·베드 미지정·수량 미설정). */
  supply: number | null
  /** 그 주에 수확 예정인 베드 */
  beds: { id: string; name: string; anomaly: string | null }[]
  /** 그 주 수확 베드 중 센서 이상이 있는 것이 있는가 */
  delayRisk: boolean
}

/** 주별 과부족과 권고. */
export interface GapWeek {
  week: string
  demand: number | null
  supply: number | null
  /** 수요 − 공급. 둘 중 하나라도 없으면 null. 양수면 부족. */
  gap: number | null
  /**
   * 권고 코드 — 화면이 품목 종류에 맞는 문구로 바꾼다.
   *   produce      키트: 예측 수요만큼 생산·재고 준비
   *   plant_more   작물: 부족 — 파종·정식 물량 늘리기
   *   hold         작물: 과잉 — 정식 물량 줄이기·출하처 찾기
   *   balanced     작물: 수요와 공급이 맞음
   *   no_supply    작물: 공급을 계산할 수 없음(베드·수량 미설정)
   *   no_forecast  예측이 없음(데이터 부족)
   */
  advice: "produce" | "plant_more" | "hold" | "balanced" | "no_supply" | "no_forecast"
  delayRisk: boolean
}
