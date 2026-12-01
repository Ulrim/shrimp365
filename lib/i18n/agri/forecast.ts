// 농업(스마트팜) 사전 — forecast 섹션. 4개 언어를 한 파일에 둔다(설계서 mode-split.md 6장).
//
// 수요 예측 `/farm365/forecast`, 발주 입력 `/farm365/record/orders`, 홈의 "다음 주 예상 수요"
// 카드가 함께 읽는다. 엔진 결과(lib/agri-forecast/types.ts)의 코드값(요인·권고·모델·단계)을
// 사람이 읽는 문구로 바꾸는 표도 여기 있다. 자리표시자는 기존 관례 `{{n}}` `{{unit}}`.
//
// 정직하게 쓴다 — 데이터가 모자라면 숫자를 내지 않고, 참고 지표는 "예측에 쓰지 않음"으로 적는다.
import type { Locale } from "@/lib/i18n"

/** 방향 셋 — 오름·내림·변화 작음. */
interface Dir3 { up: string; down: string; flat: string }

export interface AgriForecastDict {
  // ── 페이지 ──
  title: string
  subtitle: string
  loadingAria: string
  setupTitle: string
  setupMsg: string
  noProductsTitle: string
  noProductsMsg: string
  noProductsViewer: string
  productSelectAria: string
  addProduct: string
  editProduct: string
  readOnly: string
  kind: { kit: string; crop: string }
  genericError: string

  // ── 요약 ──
  nextWeek: string
  /** `{{range}}` = "12/7–12/13" */
  weekOf: string
  vsLastWeek: string
  noLastWeek: string
  range: string
  method: string
  accuracy: string
  /** `{{pct}}` = 평균 오차(%) */
  mapeValue: string
  mapeNull: string
  fellBack: string
  computedAt: string
  notComputed: string
  recompute: string
  recomputing: string
  recomputeDone: string
  tier: { insufficient: string; basic: string; full: string }
  model: { baseline: string; ses: string; holt: string; holt_winters: string; ridge: string }
  insufficientBody: string
  weeksProgress: string
  recentAvg: string
  noOrdersYet: string
  ctaOrders: string

  // ── 차트 ──
  chartTitle: string
  actual: string
  forecast: string
  band: string
  chartEmpty: string
  chartNoForecast: string

  // ── 요인 ──
  driversTitle: string
  driversEmpty: string
  basisModel: string
  basisReference: string
  effect: Dir3
  driver: {
    level: string
    lag: string
    recentNone: string
    trend: Dir3
    season: Dir3
    price: Dir3
    volume: Dir3
    search: Dir3
    holiday: string
    holidayNone: string
    weather: string
    weatherNone: string
  }

  // ── 과부족 ──
  gapTitle: string
  gapTitleKit: string
  colWeek: string
  colDemand: string
  colSupply: string
  colGap: string
  colAdvice: string
  gapShort: string
  gapOver: string
  gapEven: string
  delayRisk: string
  delayRiskBeds: string
  gapEmpty: string
  supplyNoteCrop: string
  supplyNoteKit: string
  advice: {
    produce: string
    plant_more: string
    hold: string
    balanced: string
    no_supply: string
    no_forecast: string
  }

  // ── 외부 지표 ──
  indTitle: string
  indSub: string
  ind: { wholesale_price: string; volume: string; search: string; tavg: string }
  holidaysTitle: string
  noHolidays: string
  noData: string
  latest: string
  lastCollected: string
  collectFailed: string
  neverCollected: string
  autoCollected: string
  uploadedStatus: string
  notUploaded: string
  upload: string
  removeUpload: string
  removeConfirmTitle: string
  removeConfirmMsg: string
  removed: string
  howTo: { wholesale_price: string; volume: string; search: string }
  uploadTitle: string
  chooseFile: string
  fileHelp: string
  dateColumn: string
  valueColumn: string
  preview: string
  previewing: string
  previewSummary: string
  confirmUpload: string
  uploading: string
  uploadDone: string
  parseFailed: string
  tooManyRows: string
  emptyFile: string
  filePreview: string

  // ── 데이터 상태 ──
  statusTitle: string
  historyWeeks: string
  emptyWeeks: string
  emptyWeeksList: string
  noEmptyWeeks: string
  emptyAsZero: string
  needWeeks: string

  // ── 품목 대화상자 ──
  farm: string
  name: string
  namePlaceholder: string
  kindLabel: string
  kindHelp: { kit: string; crop: string }
  unit: string
  unitPlaceholder: string
  keywords: string
  keywordsHelp: string
  bedYield: string
  bedYieldHelp: string
  cycleDays: string
  cycleDaysHelp: string
  beds: string
  bedsHelp: string
  noBeds: string
  save: string
  saving: string
  cancel: string
  delete: string
  deleteTitle: string
  deleteMsg: string
  productSaved: string
  productDeleted: string

  // ── 홈 카드 ──
  homeTitle: string
  homeInsufficient: string
  homeNoProducts: string
  homeSetup: string
  homeCta: string
  homeLastWeek: string
  homeMore: string
  homeUnavailable: string

  // ── 발주 입력 ──
  orders: {
    title: string
    subtitle: string
    backAria: string
    tabManual: string
    tabCsv: string
    product: string
    selectProduct: string
    date: string
    quantity: string
    unitPrice: string
    channel: string
    channelPlaceholder: string
    customerType: string
    customerPlaceholder: string
    externalRef: string
    note: string
    optional: string
    save: string
    saving: string
    saved: string
    updated: string
    deleted: string
    error: { product: string; date: string; future: string; quantity: string; price: string }
    recentTitle: string
    recentEmpty: string
    edit: string
    delete: string
    deleteTitle: string
    deleteMsg: string
    editTitle: string
    source: { manual: string; csv: string; other: string }
    noProductsTitle: string
    noProductsMsg: string
    noProductsCta: string
    readOnly: string
    // CSV
    csvStep1: string
    csvStep2: string
    csvStep3: string
    csvHelp: string
    column: {
      ordered_at: string; quantity: string; product: string; unit_price: string
      channel: string; customer_type: string; external_ref: string; note: string
    }
    notUsed: string
    productMode: string
    productModeOne: string
    productModeColumn: string
    unmatched: string
    needColumns: string
    preview: string
    previewing: string
    summary: string
    previewLimited: string
    statusOk: string
    statusError: string
    statusDuplicate: string
    row: string
    confirmImport: string
    importing: string
    imported: string
    startOver: string
    hubTitle: string
    hubSub: string
  }
}

export const agriForecast: Record<Locale, AgriForecastDict> = {
  ko: {
    title: "수요 예측",
    subtitle: "발주 기록으로 앞으로 4주의 수요를 주 단위로 내다봅니다",
    loadingAria: "수요 예측 불러오는 중",
    setupTitle: "수요 예측 준비가 필요합니다",
    setupMsg: "관리자가 데이터베이스 설정을 마치면 쓸 수 있습니다.",
    noProductsTitle: "아직 예측할 품목이 없습니다",
    noProductsMsg: "키트나 작물을 품목으로 등록하면 발주를 기록하고 수요를 예측할 수 있습니다.",
    noProductsViewer: "농장 소유자가 품목을 등록하면 여기에 보입니다.",
    productSelectAria: "품목 선택",
    addProduct: "품목 추가",
    editProduct: "품목 수정",
    readOnly: "보기 전용 — 농장 소유자만 고칠 수 있습니다",
    kind: { kit: "키트", crop: "작물" },
    genericError: "요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",

    nextWeek: "다음 주 예상 수요",
    weekOf: "{{range}} 주",
    vsLastWeek: "지난주 실적 {{n}}{{unit}} 대비",
    noLastWeek: "지난주 실적 없음",
    range: "예측 범위 {{lo}}~{{hi}}{{unit}}",
    method: "예측 방법",
    accuracy: "정확도",
    mapeValue: "평균 오차 {{pct}}%",
    mapeNull: "아직 정확도를 잴 수 없습니다(실제와 견줄 주가 부족)",
    fellBack: "더 나은 방법을 찾지 못해 기준선(직전 4주 평균)으로 예측했습니다.",
    computedAt: "마지막 계산 {{time}}",
    notComputed: "아직 계산 전",
    recompute: "다시 계산",
    recomputing: "계산 중…",
    recomputeDone: "다시 계산했습니다.",
    tier: {
      insufficient: "데이터 부족 — 참고 지표만 표시",
      basic: "기초 예측",
      full: "예측(정확도 표시)",
    },
    model: {
      baseline: "기준선(직전 4주 평균)",
      ses: "지수평활",
      holt: "추세 지수평활",
      holt_winters: "계절 지수평활",
      ridge: "외부 변수 회귀",
    },
    insufficientBody: "발주가 {{need}}주 이상 쌓이면 예측을 시작합니다. 그전에는 숫자를 내지 않습니다.",
    weeksProgress: "{{n}} / {{need}}주 기록",
    recentAvg: "최근 4주 평균 {{n}}{{unit}} (참고값, 예측 아님)",
    noOrdersYet: "아직 발주 기록이 없습니다. 오늘부터 들어오는 주문을 적어 주세요.",
    ctaOrders: "발주 입력하러 가기",

    chartTitle: "주별 발주 실적과 예측",
    actual: "실적",
    forecast: "예측",
    band: "예측 범위(80%)",
    chartEmpty: "아직 그릴 실적이 없습니다",
    chartNoForecast: "데이터가 부족해 예측선은 그리지 않습니다",

    driversTitle: "예측에 영향을 준 요인",
    driversEmpty: "아직 보여 줄 요인이 없습니다",
    basisModel: "예측에 반영",
    basisReference: "참고 지표 — 예측에 쓰지 않음",
    effect: { up: "수요를 올리는 쪽", down: "수요를 내리는 쪽", flat: "영향 작음" },
    driver: {
      level: "최근 주당 수준 약 {{n}}",
      lag: "최근 4주 평균 {{n}}",
      recentNone: "최근 발주 흐름",
      trend: { up: "주마다 약 {{n}}씩 늘어나는 추세", down: "주마다 약 {{n}}씩 줄어드는 추세", flat: "뚜렷한 추세 없음" },
      season: { up: "해마다 이맘때 늘어나는 계절", down: "해마다 이맘때 줄어드는 계절", flat: "계절 영향 작음" },
      price: { up: "도매가격 {{n}}% 상승", down: "도매가격 {{n}}% 하락", flat: "도매가격 변동 작음" },
      volume: { up: "도매 거래량 {{n}}% 증가", down: "도매 거래량 {{n}}% 감소", flat: "도매 거래량 변동 작음" },
      search: { up: "검색 관심도 {{n}}% 상승", down: "검색 관심도 {{n}}% 하락", flat: "검색 관심도 변동 작음" },
      holiday: "{{name}} 주간",
      holidayNone: "공휴일이 낀 주",
      weather: "평균기온 {{n}}℃",
      weatherNone: "날씨(기온·강수)",
    },

    gapTitle: "주별 수요·수확 과부족",
    gapTitleKit: "주별 생산·재고 준비",
    colWeek: "주",
    colDemand: "예상 수요",
    colSupply: "수확 예정",
    colGap: "과부족",
    colAdvice: "권고",
    gapShort: "부족 {{n}}",
    gapOver: "과잉 {{n}}",
    gapEven: "맞음",
    delayRisk: "수확 지연 위험",
    delayRiskBeds: "센서 이상 베드: {{beds}}",
    gapEmpty: "예측이 생기면 주별 권고가 여기에 나옵니다.",
    supplyNoteCrop: "수확 예정 = 연결한 베드의 수확 예정일(없으면 정식일 + 재배 주기) × 베드당 수확량",
    supplyNoteKit: "키트는 수확 계산 없이 예상 수요만큼 생산·재고 준비를 권합니다.",
    advice: {
      produce: "키트 {{n}}{{unit}} 생산·재고 준비",
      plant_more: "부족 {{n}}{{unit}} — 다음 작기 정식 물량 늘리기",
      hold: "과잉 {{n}}{{unit}} — 정식 물량 줄이기·출하처 찾기",
      balanced: "수요와 수확 예정이 맞습니다",
      no_supply: "베드·베드당 수확량을 설정하면 공급을 계산합니다",
      no_forecast: "데이터가 부족해 권고를 낼 수 없습니다",
    },

    indTitle: "외부 지표",
    indSub: "가격·거래량·검색 관심도는 직접 올린 파일로, 날씨·공휴일은 자동으로 모읍니다.",
    ind: { wholesale_price: "도매가격(원)", volume: "도매 거래량", search: "검색 관심도", tavg: "평균기온(℃)" },
    holidaysTitle: "공휴일 주간",
    noHolidays: "표시 기간에 공휴일이 없습니다",
    noData: "자료 없음",
    latest: "최근 {{v}}",
    lastCollected: "마지막 수집 {{time}}",
    collectFailed: "마지막 수집 실패 {{time}}",
    neverCollected: "아직 수집 기록 없음",
    autoCollected: "자동 수집",
    uploadedStatus: "올린 자료 {{count}}건 · 마지막 날짜 {{date}}",
    notUploaded: "아직 올린 자료 없음",
    upload: "CSV 올리기",
    removeUpload: "올린 자료 지우기",
    removeConfirmTitle: "올린 자료를 지울까요?",
    removeConfirmMsg: "'{{name}}'에 올린 자료를 모두 지웁니다. 되돌릴 수 없습니다.",
    removed: "올린 자료를 지웠습니다.",
    howTo: {
      wholesale_price: "KAMIS 누리집에서 품목의 기간별 도매가격을 엑셀로 내려받아 CSV로 저장한 뒤 올리세요.",
      volume: "KAMIS 누리집에서 기간별 거래물량을 엑셀로 내려받아 CSV로 저장한 뒤 올리세요.",
      search: "네이버 데이터랩 검색어트렌드에서 품목 검색어를 조회한 결과를 내려받아 CSV로 저장한 뒤 올리세요(값 0~100).",
    },
    uploadTitle: "{{name}} 올리기",
    chooseFile: "CSV 파일 고르기",
    fileHelp: "첫 줄은 머리글이어야 합니다. 엑셀 파일은 'CSV로 저장'한 뒤 올리세요.",
    dateColumn: "날짜 열",
    valueColumn: "값 열",
    preview: "미리 보기",
    previewing: "확인 중…",
    previewSummary: "올릴 수 있는 날짜 {{ok}}개 · 읽지 못한 행 {{errors}}개 · 기간 {{first}} ~ {{last}}",
    confirmUpload: "올리기",
    uploading: "올리는 중…",
    uploadDone: "{{ok}}개 날짜를 올렸습니다. 예측을 다시 계산했습니다.",
    parseFailed: "파일을 읽지 못했습니다. CSV 파일인지 확인해 주세요.",
    tooManyRows: "한 번에 {{max}}행까지 올릴 수 있습니다.",
    emptyFile: "읽을 행이 없습니다.",
    filePreview: "파일 앞부분",

    statusTitle: "데이터 상태",
    historyWeeks: "기록된 주 {{n}}주",
    emptyWeeks: "발주가 없던 주 {{n}}주",
    emptyWeeksList: "예: {{list}}",
    noEmptyWeeks: "빠진 주 없음",
    emptyAsZero: "발주가 없던 주는 0으로 계산합니다. 판매가 있었는데 적지 않은 주가 있으면 발주 입력에서 채워 주세요.",
    needWeeks: "예측 시작까지 {{n}}주 더 필요",

    farm: "농장",
    name: "품목 이름",
    namePlaceholder: "예: 상추 키트",
    kindLabel: "종류",
    kindHelp: {
      kit: "만들어 파는 제품 — 생산·재고 수량을 권합니다",
      crop: "베드에서 기르는 작물 — 정식 물량을 권합니다",
    },
    unit: "단위",
    unitPlaceholder: "개·kg·단",
    keywords: "검색어(쉼표로 구분, 최대 5개)",
    keywordsHelp: "네이버 데이터랩에서 조회할 때 쓴 검색어를 적어 두세요.",
    bedYield: "베드당 수확량",
    bedYieldHelp: "베드 하나에서 한 번 수확하는 양({{unit}})",
    cycleDays: "재배 주기(일)",
    cycleDaysHelp: "정식부터 수확까지 걸리는 날. 베드에 수확 예정일이 없을 때 씁니다.",
    beds: "수확할 베드",
    bedsHelp: "이 작물을 기르는 베드를 고르세요. 수확 예정을 계산할 때 씁니다.",
    noBeds: "이 농장에 베드가 없습니다.",
    save: "저장",
    saving: "저장 중…",
    cancel: "취소",
    delete: "삭제",
    deleteTitle: "품목을 지울까요?",
    deleteMsg: "'{{name}}'의 발주 기록과 예측이 함께 지워지고 되돌릴 수 없습니다.",
    productSaved: "품목을 저장했습니다.",
    productDeleted: "품목을 지웠습니다.",

    homeTitle: "다음 주 예상 수요",
    homeInsufficient: "데이터 부족 — {{n}}/{{need}}주 기록",
    homeNoProducts: "품목을 등록하면 다음 주 수요를 내다볼 수 있습니다.",
    homeSetup: "수요 예측은 준비 중입니다.",
    homeCta: "수요 예측 보기",
    homeLastWeek: "지난주 {{n}}",
    homeMore: "외 {{n}}개 품목",
    homeUnavailable: "예측을 지금 불러오지 못했습니다.",

    orders: {
      title: "발주 입력",
      subtitle: "주문이 들어온 날짜와 수량을 적으면 수요 예측에 바로 반영됩니다",
      backAria: "기록 고르기로 돌아가기",
      tabManual: "직접 입력",
      tabCsv: "CSV 가져오기",
      product: "품목",
      selectProduct: "품목을 고르세요",
      date: "발주일",
      quantity: "수량",
      unitPrice: "단가(원)",
      channel: "판매 채널",
      channelPlaceholder: "예: 스마트스토어",
      customerType: "고객 유형",
      customerPlaceholder: "예: 개인·식당",
      externalRef: "주문번호",
      note: "메모",
      optional: "(선택)",
      save: "발주 저장",
      saving: "저장 중…",
      saved: "저장했습니다. 예측을 다시 계산했습니다.",
      updated: "고쳤습니다.",
      deleted: "지웠습니다.",
      error: {
        product: "품목을 고르세요.",
        date: "발주일을 2026-11-02 처럼 적어 주세요.",
        future: "오늘보다 뒤의 날짜는 적을 수 없습니다.",
        quantity: "수량은 0보다 큰 수입니다.",
        price: "단가는 0 이상의 수입니다.",
      },
      recentTitle: "최근 발주",
      recentEmpty: "아직 발주 기록이 없습니다.",
      edit: "수정",
      delete: "삭제",
      deleteTitle: "발주를 지울까요?",
      deleteMsg: "{{date}} {{product}} {{qty}} 발주를 지웁니다. 예측을 다시 계산합니다.",
      editTitle: "발주 수정",
      source: { manual: "직접", csv: "CSV", other: "기타" },
      noProductsTitle: "먼저 품목을 등록하세요",
      noProductsMsg: "발주는 품목별로 적습니다. 수요 예측 화면에서 키트나 작물을 품목으로 등록하세요.",
      noProductsCta: "품목 등록하러 가기",
      readOnly: "보기 전용 — 농장 소유자만 발주를 적을 수 있습니다",
      csvStep1: "1. 파일 고르기",
      csvStep2: "2. 열 맞추기",
      csvStep3: "3. 미리 보기",
      csvHelp: "주문 내역을 CSV로 내려받아 올리세요. 첫 줄은 머리글이어야 합니다.",
      column: {
        ordered_at: "발주일", quantity: "수량", product: "품목", unit_price: "단가",
        channel: "판매 채널", customer_type: "고객 유형", external_ref: "주문번호", note: "메모",
      },
      notUsed: "(쓰지 않음)",
      productMode: "품목 정하기",
      productModeOne: "모든 행을 한 품목으로",
      productModeColumn: "파일의 품목 열로(이름이 정확히 같아야 함)",
      unmatched: "품목 이름이 맞지 않는 행 {{n}}개: {{names}}",
      needColumns: "발주일 열과 수량 열을 고르세요.",
      preview: "미리 보기",
      previewing: "확인 중…",
      summary: "전체 {{total}} · 저장 가능 {{ok}} · 오류 {{errors}} · 중복 {{duplicates}}",
      previewLimited: "미리 보기는 앞 500행까지만 보여 줍니다.",
      statusOk: "정상",
      statusError: "오류",
      statusDuplicate: "중복(건너뜀)",
      row: "행",
      confirmImport: "{{n}}건 저장",
      importing: "저장 중…",
      imported: "{{n}}건을 저장했습니다. 예측을 다시 계산했습니다.",
      startOver: "다른 파일",
      hubTitle: "발주 입력",
      hubSub: "주문 수량 · CSV 가져오기",
    },
  },

  en: {
    title: "Demand forecast",
    subtitle: "Looks four weeks ahead, week by week, from your order records",
    loadingAria: "Loading demand forecast",
    setupTitle: "Demand forecast needs setup",
    setupMsg: "It will be available once an administrator finishes the database setup.",
    noProductsTitle: "No products to forecast yet",
    noProductsMsg: "Register kits or crops as products to record orders and forecast demand.",
    noProductsViewer: "Products appear here once the farm owner registers them.",
    productSelectAria: "Select product",
    addProduct: "Add product",
    editProduct: "Edit product",
    readOnly: "View only — only the farm owner can make changes",
    kind: { kit: "Kit", crop: "Crop" },
    genericError: "Could not complete the request. Please try again shortly.",

    nextWeek: "Expected demand next week",
    weekOf: "Week of {{range}}",
    vsLastWeek: "vs. {{n}}{{unit}} last week",
    noLastWeek: "No orders last week",
    range: "Range {{lo}}–{{hi}}{{unit}}",
    method: "Method",
    accuracy: "Accuracy",
    mapeValue: "Average error {{pct}}%",
    mapeNull: "Accuracy can't be measured yet (not enough weeks to compare)",
    fellBack: "No method beat the baseline, so the baseline (last 4-week average) is used.",
    computedAt: "Last computed {{time}}",
    notComputed: "Not computed yet",
    recompute: "Recompute",
    recomputing: "Computing…",
    recomputeDone: "Recomputed.",
    tier: {
      insufficient: "Not enough data — reference indicators only",
      basic: "Basic forecast",
      full: "Forecast (with accuracy)",
    },
    model: {
      baseline: "Baseline (last 4-week average)",
      ses: "Exponential smoothing",
      holt: "Trend smoothing",
      holt_winters: "Seasonal smoothing",
      ridge: "Regression with external factors",
    },
    insufficientBody: "Forecasting starts after {{need}} weeks of orders. Until then no number is shown.",
    weeksProgress: "{{n}} / {{need}} weeks recorded",
    recentAvg: "Last 4-week average {{n}}{{unit}} (reference, not a forecast)",
    noOrdersYet: "No orders recorded yet. Start entering orders from today.",
    ctaOrders: "Enter orders",

    chartTitle: "Weekly orders and forecast",
    actual: "Actual",
    forecast: "Forecast",
    band: "Forecast range (80%)",
    chartEmpty: "No order history to plot yet",
    chartNoForecast: "No forecast line — not enough data",

    driversTitle: "What drives the forecast",
    driversEmpty: "No factors to show yet",
    basisModel: "Used in forecast",
    basisReference: "Reference indicator — not used in forecast",
    effect: { up: "Pushes demand up", down: "Pushes demand down", flat: "Little effect" },
    driver: {
      level: "Recent weekly level about {{n}}",
      lag: "Last 4-week average {{n}}",
      recentNone: "Recent order pattern",
      trend: { up: "Rising about {{n}} per week", down: "Falling about {{n}} per week", flat: "No clear trend" },
      season: { up: "Seasonal rise at this time of year", down: "Seasonal dip at this time of year", flat: "Little seasonal effect" },
      price: { up: "Wholesale price up {{n}}%", down: "Wholesale price down {{n}}%", flat: "Wholesale price stable" },
      volume: { up: "Wholesale volume up {{n}}%", down: "Wholesale volume down {{n}}%", flat: "Wholesale volume stable" },
      search: { up: "Search interest up {{n}}%", down: "Search interest down {{n}}%", flat: "Search interest stable" },
      holiday: "{{name}} week",
      holidayNone: "Week with a public holiday",
      weather: "Average temperature {{n}}℃",
      weatherNone: "Weather (temperature, rain)",
    },

    gapTitle: "Weekly demand vs. harvest",
    gapTitleKit: "Weekly production & stock",
    colWeek: "Week",
    colDemand: "Demand",
    colSupply: "Planned harvest",
    colGap: "Gap",
    colAdvice: "Advice",
    gapShort: "Short {{n}}",
    gapOver: "Surplus {{n}}",
    gapEven: "Even",
    delayRisk: "Harvest delay risk",
    delayRiskBeds: "Sensor issues: {{beds}}",
    gapEmpty: "Weekly advice appears here once there is a forecast.",
    supplyNoteCrop: "Planned harvest = linked beds' harvest date (or planting date + cycle) × yield per bed",
    supplyNoteKit: "For kits, prepare production and stock to match expected demand.",
    advice: {
      produce: "Prepare {{n}}{{unit}} of kits (production/stock)",
      plant_more: "Short {{n}}{{unit}} — plant more next cycle",
      hold: "Surplus {{n}}{{unit}} — plant less or find buyers",
      balanced: "Demand and planned harvest match",
      no_supply: "Set beds and yield per bed to calculate supply",
      no_forecast: "Not enough data for advice",
    },

    indTitle: "External indicators",
    indSub: "Price, volume and search interest come from files you upload; weather and holidays are collected automatically.",
    ind: { wholesale_price: "Wholesale price (KRW)", volume: "Wholesale volume", search: "Search interest", tavg: "Avg. temperature (℃)" },
    holidaysTitle: "Holiday weeks",
    noHolidays: "No public holidays in this period",
    noData: "No data",
    latest: "Latest {{v}}",
    lastCollected: "Last collected {{time}}",
    collectFailed: "Last collection failed {{time}}",
    neverCollected: "Not collected yet",
    autoCollected: "Collected automatically",
    uploadedStatus: "{{count}} points uploaded · last date {{date}}",
    notUploaded: "Nothing uploaded yet",
    upload: "Upload CSV",
    removeUpload: "Remove uploaded data",
    removeConfirmTitle: "Remove uploaded data?",
    removeConfirmMsg: "All data uploaded for '{{name}}' will be removed. This can't be undone.",
    removed: "Uploaded data removed.",
    howTo: {
      wholesale_price: "Download the product's wholesale prices by period from the KAMIS website as Excel, save as CSV, then upload.",
      volume: "Download trading volume by period from the KAMIS website as Excel, save as CSV, then upload.",
      search: "Look up your product keyword in Naver DataLab search trends, download the result, save as CSV, then upload (values 0–100).",
    },
    uploadTitle: "Upload {{name}}",
    chooseFile: "Choose CSV file",
    fileHelp: "The first row must be a header. Save Excel files as CSV before uploading.",
    dateColumn: "Date column",
    valueColumn: "Value column",
    preview: "Preview",
    previewing: "Checking…",
    previewSummary: "{{ok}} dates ready · {{errors}} unreadable rows · {{first}} to {{last}}",
    confirmUpload: "Upload",
    uploading: "Uploading…",
    uploadDone: "Uploaded {{ok}} dates and recomputed the forecast.",
    parseFailed: "Could not read the file. Please check it is a CSV file.",
    tooManyRows: "Up to {{max}} rows can be uploaded at once.",
    emptyFile: "No rows to read.",
    filePreview: "First rows of the file",

    statusTitle: "Data status",
    historyWeeks: "{{n}} weeks recorded",
    emptyWeeks: "{{n}} weeks without orders",
    emptyWeeksList: "e.g. {{list}}",
    noEmptyWeeks: "No missing weeks",
    emptyAsZero: "Weeks without orders count as 0. If you sold something in a week but didn't record it, fill it in on the order page.",
    needWeeks: "{{n}} more weeks until forecasting starts",

    farm: "Farm",
    name: "Product name",
    namePlaceholder: "e.g. Lettuce kit",
    kindLabel: "Type",
    kindHelp: {
      kit: "A product you make and sell — advice is production/stock quantity",
      crop: "A crop grown in beds — advice is planting quantity",
    },
    unit: "Unit",
    unitPlaceholder: "pcs, kg, bunch",
    keywords: "Search keywords (comma separated, up to 5)",
    keywordsHelp: "Note the keywords you used in Naver DataLab.",
    bedYield: "Yield per bed",
    bedYieldHelp: "Amount harvested from one bed per harvest ({{unit}})",
    cycleDays: "Growing cycle (days)",
    cycleDaysHelp: "Days from planting to harvest. Used when a bed has no harvest date.",
    beds: "Harvest beds",
    bedsHelp: "Choose the beds growing this crop. Used to calculate planned harvest.",
    noBeds: "This farm has no beds.",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    delete: "Delete",
    deleteTitle: "Delete this product?",
    deleteMsg: "Orders and forecasts for '{{name}}' will be deleted too. This can't be undone.",
    productSaved: "Product saved.",
    productDeleted: "Product deleted.",

    homeTitle: "Expected demand next week",
    homeInsufficient: "Not enough data — {{n}}/{{need}} weeks recorded",
    homeNoProducts: "Register products to see next week's demand.",
    homeSetup: "Demand forecast is being set up.",
    homeCta: "Open demand forecast",
    homeLastWeek: "Last week {{n}}",
    homeMore: "+{{n}} more products",
    homeUnavailable: "Couldn't load the forecast right now.",

    orders: {
      title: "Order entry",
      subtitle: "Record the date and quantity of each order — the forecast updates right away",
      backAria: "Back to record choices",
      tabManual: "Enter manually",
      tabCsv: "Import CSV",
      product: "Product",
      selectProduct: "Choose a product",
      date: "Order date",
      quantity: "Quantity",
      unitPrice: "Unit price (KRW)",
      channel: "Sales channel",
      channelPlaceholder: "e.g. online store",
      customerType: "Customer type",
      customerPlaceholder: "e.g. individual, restaurant",
      externalRef: "Order no.",
      note: "Note",
      optional: "(optional)",
      save: "Save order",
      saving: "Saving…",
      saved: "Saved. The forecast was recomputed.",
      updated: "Updated.",
      deleted: "Deleted.",
      error: {
        product: "Choose a product.",
        date: "Enter the order date like 2026-11-02.",
        future: "Dates after today can't be entered.",
        quantity: "Quantity must be greater than 0.",
        price: "Unit price must be 0 or more.",
      },
      recentTitle: "Recent orders",
      recentEmpty: "No orders recorded yet.",
      edit: "Edit",
      delete: "Delete",
      deleteTitle: "Delete this order?",
      deleteMsg: "The order {{date}} {{product}} {{qty}} will be deleted and the forecast recomputed.",
      editTitle: "Edit order",
      source: { manual: "Manual", csv: "CSV", other: "Other" },
      noProductsTitle: "Register a product first",
      noProductsMsg: "Orders are recorded per product. Register kits or crops on the demand forecast page.",
      noProductsCta: "Register products",
      readOnly: "View only — only the farm owner can record orders",
      csvStep1: "1. Choose file",
      csvStep2: "2. Match columns",
      csvStep3: "3. Preview",
      csvHelp: "Export your order history as CSV and upload it. The first row must be a header.",
      column: {
        ordered_at: "Order date", quantity: "Quantity", product: "Product", unit_price: "Unit price",
        channel: "Sales channel", customer_type: "Customer type", external_ref: "Order no.", note: "Note",
      },
      notUsed: "(not used)",
      productMode: "Product",
      productModeOne: "All rows are one product",
      productModeColumn: "Use the file's product column (names must match exactly)",
      unmatched: "{{n}} rows with unknown product names: {{names}}",
      needColumns: "Choose the order date and quantity columns.",
      preview: "Preview",
      previewing: "Checking…",
      summary: "Total {{total}} · ready {{ok}} · errors {{errors}} · duplicates {{duplicates}}",
      previewLimited: "The preview shows only the first 500 rows.",
      statusOk: "OK",
      statusError: "Error",
      statusDuplicate: "Duplicate (skipped)",
      row: "Row",
      confirmImport: "Save {{n}} orders",
      importing: "Saving…",
      imported: "Saved {{n}} orders. The forecast was recomputed.",
      startOver: "Another file",
      hubTitle: "Order entry",
      hubSub: "Order quantities · CSV import",
    },
  },

  vi: {
    title: "Dự báo nhu cầu",
    subtitle: "Dự báo nhu cầu 4 tuần tới theo từng tuần dựa trên đơn hàng",
    loadingAria: "Đang tải dự báo nhu cầu",
    setupTitle: "Cần thiết lập dự báo nhu cầu",
    setupMsg: "Tính năng sẽ dùng được khi quản trị viên hoàn tất thiết lập cơ sở dữ liệu.",
    noProductsTitle: "Chưa có sản phẩm để dự báo",
    noProductsMsg: "Đăng ký bộ kit hoặc cây trồng làm sản phẩm để ghi đơn hàng và dự báo nhu cầu.",
    noProductsViewer: "Sản phẩm sẽ hiện ở đây khi chủ nông trại đăng ký.",
    productSelectAria: "Chọn sản phẩm",
    addProduct: "Thêm sản phẩm",
    editProduct: "Sửa sản phẩm",
    readOnly: "Chỉ xem — chỉ chủ nông trại mới sửa được",
    kind: { kit: "Bộ kit", crop: "Cây trồng" },
    genericError: "Không xử lý được yêu cầu. Vui lòng thử lại sau.",

    nextWeek: "Nhu cầu dự kiến tuần tới",
    weekOf: "Tuần {{range}}",
    vsLastWeek: "so với {{n}}{{unit}} tuần trước",
    noLastWeek: "Tuần trước không có đơn",
    range: "Khoảng {{lo}}–{{hi}}{{unit}}",
    method: "Phương pháp",
    accuracy: "Độ chính xác",
    mapeValue: "Sai số trung bình {{pct}}%",
    mapeNull: "Chưa đo được độ chính xác (chưa đủ tuần để so sánh)",
    fellBack: "Không có phương pháp nào tốt hơn đường cơ sở nên dùng đường cơ sở (trung bình 4 tuần gần nhất).",
    computedAt: "Tính lần cuối {{time}}",
    notComputed: "Chưa tính",
    recompute: "Tính lại",
    recomputing: "Đang tính…",
    recomputeDone: "Đã tính lại.",
    tier: {
      insufficient: "Thiếu dữ liệu — chỉ hiển thị chỉ số tham khảo",
      basic: "Dự báo cơ bản",
      full: "Dự báo (kèm độ chính xác)",
    },
    model: {
      baseline: "Đường cơ sở (trung bình 4 tuần gần nhất)",
      ses: "Làm trơn hàm mũ",
      holt: "Làm trơn có xu hướng",
      holt_winters: "Làm trơn theo mùa",
      ridge: "Hồi quy với yếu tố bên ngoài",
    },
    insufficientBody: "Dự báo bắt đầu khi có từ {{need}} tuần đơn hàng. Trước đó sẽ không hiển thị con số.",
    weeksProgress: "Đã ghi {{n}} / {{need}} tuần",
    recentAvg: "Trung bình 4 tuần gần nhất {{n}}{{unit}} (tham khảo, không phải dự báo)",
    noOrdersYet: "Chưa có đơn hàng. Hãy ghi các đơn nhận được từ hôm nay.",
    ctaOrders: "Nhập đơn hàng",

    chartTitle: "Đơn hàng theo tuần và dự báo",
    actual: "Thực tế",
    forecast: "Dự báo",
    band: "Khoảng dự báo (80%)",
    chartEmpty: "Chưa có dữ liệu đơn hàng để vẽ",
    chartNoForecast: "Không vẽ đường dự báo vì thiếu dữ liệu",

    driversTitle: "Yếu tố ảnh hưởng dự báo",
    driversEmpty: "Chưa có yếu tố để hiển thị",
    basisModel: "Dùng trong dự báo",
    basisReference: "Chỉ số tham khảo — không dùng trong dự báo",
    effect: { up: "Làm tăng nhu cầu", down: "Làm giảm nhu cầu", flat: "Ảnh hưởng nhỏ" },
    driver: {
      level: "Mức gần đây khoảng {{n}} mỗi tuần",
      lag: "Trung bình 4 tuần gần nhất {{n}}",
      recentNone: "Diễn biến đơn hàng gần đây",
      trend: { up: "Tăng khoảng {{n}} mỗi tuần", down: "Giảm khoảng {{n}} mỗi tuần", flat: "Không có xu hướng rõ" },
      season: { up: "Mùa tăng vào thời điểm này hằng năm", down: "Mùa giảm vào thời điểm này hằng năm", flat: "Ảnh hưởng mùa vụ nhỏ" },
      price: { up: "Giá bán buôn tăng {{n}}%", down: "Giá bán buôn giảm {{n}}%", flat: "Giá bán buôn ổn định" },
      volume: { up: "Lượng giao dịch tăng {{n}}%", down: "Lượng giao dịch giảm {{n}}%", flat: "Lượng giao dịch ổn định" },
      search: { up: "Mức quan tâm tìm kiếm tăng {{n}}%", down: "Mức quan tâm tìm kiếm giảm {{n}}%", flat: "Mức quan tâm tìm kiếm ổn định" },
      holiday: "Tuần {{name}}",
      holidayNone: "Tuần có ngày lễ",
      weather: "Nhiệt độ trung bình {{n}}℃",
      weatherNone: "Thời tiết (nhiệt độ, mưa)",
    },

    gapTitle: "Nhu cầu và thu hoạch theo tuần",
    gapTitleKit: "Chuẩn bị sản xuất & tồn kho theo tuần",
    colWeek: "Tuần",
    colDemand: "Nhu cầu",
    colSupply: "Thu hoạch dự kiến",
    colGap: "Chênh lệch",
    colAdvice: "Khuyến nghị",
    gapShort: "Thiếu {{n}}",
    gapOver: "Dư {{n}}",
    gapEven: "Cân bằng",
    delayRisk: "Nguy cơ chậm thu hoạch",
    delayRiskBeds: "Luống có cảm biến bất thường: {{beds}}",
    gapEmpty: "Khuyến nghị theo tuần sẽ hiện ở đây khi có dự báo.",
    supplyNoteCrop: "Thu hoạch dự kiến = ngày thu hoạch của luống đã liên kết (hoặc ngày trồng + chu kỳ) × sản lượng mỗi luống",
    supplyNoteKit: "Với bộ kit, hãy chuẩn bị sản xuất và tồn kho theo nhu cầu dự kiến.",
    advice: {
      produce: "Chuẩn bị {{n}}{{unit}} bộ kit (sản xuất/tồn kho)",
      plant_more: "Thiếu {{n}}{{unit}} — tăng lượng trồng vụ tới",
      hold: "Dư {{n}}{{unit}} — giảm lượng trồng hoặc tìm nơi tiêu thụ",
      balanced: "Nhu cầu và thu hoạch dự kiến cân bằng",
      no_supply: "Thiết lập luống và sản lượng mỗi luống để tính nguồn cung",
      no_forecast: "Thiếu dữ liệu để đưa ra khuyến nghị",
    },

    indTitle: "Chỉ số bên ngoài",
    indSub: "Giá, lượng giao dịch và mức quan tâm tìm kiếm lấy từ tệp bạn tải lên; thời tiết và ngày lễ được thu thập tự động.",
    ind: { wholesale_price: "Giá bán buôn (KRW)", volume: "Lượng giao dịch", search: "Mức quan tâm tìm kiếm", tavg: "Nhiệt độ TB (℃)" },
    holidaysTitle: "Tuần có ngày lễ",
    noHolidays: "Không có ngày lễ trong giai đoạn này",
    noData: "Không có dữ liệu",
    latest: "Gần nhất {{v}}",
    lastCollected: "Thu thập lần cuối {{time}}",
    collectFailed: "Lần thu thập cuối thất bại {{time}}",
    neverCollected: "Chưa thu thập",
    autoCollected: "Thu thập tự động",
    uploadedStatus: "Đã tải {{count}} điểm · ngày cuối {{date}}",
    notUploaded: "Chưa tải lên",
    upload: "Tải CSV lên",
    removeUpload: "Xóa dữ liệu đã tải",
    removeConfirmTitle: "Xóa dữ liệu đã tải?",
    removeConfirmMsg: "Toàn bộ dữ liệu đã tải cho '{{name}}' sẽ bị xóa và không thể khôi phục.",
    removed: "Đã xóa dữ liệu đã tải.",
    howTo: {
      wholesale_price: "Tải giá bán buôn theo kỳ của sản phẩm từ trang KAMIS dưới dạng Excel, lưu thành CSV rồi tải lên.",
      volume: "Tải lượng giao dịch theo kỳ từ trang KAMIS dưới dạng Excel, lưu thành CSV rồi tải lên.",
      search: "Tra từ khóa sản phẩm trong xu hướng tìm kiếm Naver DataLab, tải kết quả, lưu thành CSV rồi tải lên (giá trị 0–100).",
    },
    uploadTitle: "Tải lên {{name}}",
    chooseFile: "Chọn tệp CSV",
    fileHelp: "Dòng đầu phải là tiêu đề. Hãy lưu tệp Excel thành CSV trước khi tải lên.",
    dateColumn: "Cột ngày",
    valueColumn: "Cột giá trị",
    preview: "Xem trước",
    previewing: "Đang kiểm tra…",
    previewSummary: "{{ok}} ngày hợp lệ · {{errors}} dòng không đọc được · {{first}} đến {{last}}",
    confirmUpload: "Tải lên",
    uploading: "Đang tải lên…",
    uploadDone: "Đã tải lên {{ok}} ngày và tính lại dự báo.",
    parseFailed: "Không đọc được tệp. Hãy kiểm tra đó là tệp CSV.",
    tooManyRows: "Mỗi lần tải tối đa {{max}} dòng.",
    emptyFile: "Không có dòng nào để đọc.",
    filePreview: "Các dòng đầu của tệp",

    statusTitle: "Tình trạng dữ liệu",
    historyWeeks: "Đã ghi {{n}} tuần",
    emptyWeeks: "{{n}} tuần không có đơn",
    emptyWeeksList: "VD: {{list}}",
    noEmptyWeeks: "Không thiếu tuần nào",
    emptyAsZero: "Tuần không có đơn được tính là 0. Nếu có bán mà chưa ghi, hãy bổ sung ở trang nhập đơn hàng.",
    needWeeks: "Cần thêm {{n}} tuần để bắt đầu dự báo",

    farm: "Nông trại",
    name: "Tên sản phẩm",
    namePlaceholder: "VD: Bộ kit xà lách",
    kindLabel: "Loại",
    kindHelp: {
      kit: "Sản phẩm bạn làm và bán — khuyến nghị số lượng sản xuất/tồn kho",
      crop: "Cây trồng trên luống — khuyến nghị lượng trồng",
    },
    unit: "Đơn vị",
    unitPlaceholder: "cái, kg, bó",
    keywords: "Từ khóa tìm kiếm (cách nhau bằng dấu phẩy, tối đa 5)",
    keywordsHelp: "Ghi lại từ khóa bạn đã dùng trên Naver DataLab.",
    bedYield: "Sản lượng mỗi luống",
    bedYieldHelp: "Lượng thu hoạch một lần từ một luống ({{unit}})",
    cycleDays: "Chu kỳ trồng (ngày)",
    cycleDaysHelp: "Số ngày từ trồng đến thu hoạch. Dùng khi luống chưa có ngày thu hoạch.",
    beds: "Luống thu hoạch",
    bedsHelp: "Chọn các luống trồng cây này. Dùng để tính thu hoạch dự kiến.",
    noBeds: "Nông trại này chưa có luống.",
    save: "Lưu",
    saving: "Đang lưu…",
    cancel: "Hủy",
    delete: "Xóa",
    deleteTitle: "Xóa sản phẩm này?",
    deleteMsg: "Đơn hàng và dự báo của '{{name}}' cũng sẽ bị xóa và không thể khôi phục.",
    productSaved: "Đã lưu sản phẩm.",
    productDeleted: "Đã xóa sản phẩm.",

    homeTitle: "Nhu cầu dự kiến tuần tới",
    homeInsufficient: "Thiếu dữ liệu — đã ghi {{n}}/{{need}} tuần",
    homeNoProducts: "Đăng ký sản phẩm để xem nhu cầu tuần tới.",
    homeSetup: "Dự báo nhu cầu đang được thiết lập.",
    homeCta: "Mở dự báo nhu cầu",
    homeLastWeek: "Tuần trước {{n}}",
    homeMore: "+{{n}} sản phẩm khác",
    homeUnavailable: "Hiện không tải được dự báo.",

    orders: {
      title: "Nhập đơn hàng",
      subtitle: "Ghi ngày và số lượng mỗi đơn — dự báo được cập nhật ngay",
      backAria: "Quay lại chọn loại ghi chép",
      tabManual: "Nhập tay",
      tabCsv: "Nhập CSV",
      product: "Sản phẩm",
      selectProduct: "Chọn sản phẩm",
      date: "Ngày đặt",
      quantity: "Số lượng",
      unitPrice: "Đơn giá (KRW)",
      channel: "Kênh bán",
      channelPlaceholder: "VD: cửa hàng trực tuyến",
      customerType: "Loại khách hàng",
      customerPlaceholder: "VD: cá nhân, nhà hàng",
      externalRef: "Mã đơn",
      note: "Ghi chú",
      optional: "(tùy chọn)",
      save: "Lưu đơn hàng",
      saving: "Đang lưu…",
      saved: "Đã lưu. Dự báo đã được tính lại.",
      updated: "Đã sửa.",
      deleted: "Đã xóa.",
      error: {
        product: "Hãy chọn sản phẩm.",
        date: "Nhập ngày đặt theo dạng 2026-11-02.",
        future: "Không thể nhập ngày sau hôm nay.",
        quantity: "Số lượng phải lớn hơn 0.",
        price: "Đơn giá phải từ 0 trở lên.",
      },
      recentTitle: "Đơn hàng gần đây",
      recentEmpty: "Chưa có đơn hàng nào.",
      edit: "Sửa",
      delete: "Xóa",
      deleteTitle: "Xóa đơn hàng này?",
      deleteMsg: "Đơn {{date}} {{product}} {{qty}} sẽ bị xóa và dự báo được tính lại.",
      editTitle: "Sửa đơn hàng",
      source: { manual: "Nhập tay", csv: "CSV", other: "Khác" },
      noProductsTitle: "Hãy đăng ký sản phẩm trước",
      noProductsMsg: "Đơn hàng được ghi theo sản phẩm. Đăng ký bộ kit hoặc cây trồng ở trang dự báo nhu cầu.",
      noProductsCta: "Đăng ký sản phẩm",
      readOnly: "Chỉ xem — chỉ chủ nông trại mới ghi được đơn hàng",
      csvStep1: "1. Chọn tệp",
      csvStep2: "2. Ghép cột",
      csvStep3: "3. Xem trước",
      csvHelp: "Xuất lịch sử đơn hàng thành CSV rồi tải lên. Dòng đầu phải là tiêu đề.",
      column: {
        ordered_at: "Ngày đặt", quantity: "Số lượng", product: "Sản phẩm", unit_price: "Đơn giá",
        channel: "Kênh bán", customer_type: "Loại khách hàng", external_ref: "Mã đơn", note: "Ghi chú",
      },
      notUsed: "(không dùng)",
      productMode: "Sản phẩm",
      productModeOne: "Mọi dòng là một sản phẩm",
      productModeColumn: "Dùng cột sản phẩm trong tệp (tên phải khớp chính xác)",
      unmatched: "{{n}} dòng có tên sản phẩm không khớp: {{names}}",
      needColumns: "Hãy chọn cột ngày đặt và cột số lượng.",
      preview: "Xem trước",
      previewing: "Đang kiểm tra…",
      summary: "Tổng {{total}} · lưu được {{ok}} · lỗi {{errors}} · trùng {{duplicates}}",
      previewLimited: "Bản xem trước chỉ hiện 500 dòng đầu.",
      statusOk: "Hợp lệ",
      statusError: "Lỗi",
      statusDuplicate: "Trùng (bỏ qua)",
      row: "Dòng",
      confirmImport: "Lưu {{n}} đơn",
      importing: "Đang lưu…",
      imported: "Đã lưu {{n}} đơn. Dự báo đã được tính lại.",
      startOver: "Tệp khác",
      hubTitle: "Nhập đơn hàng",
      hubSub: "Số lượng đặt · nhập CSV",
    },
  },

  id: {
    title: "Prakiraan permintaan",
    subtitle: "Memperkirakan permintaan 4 minggu ke depan per minggu dari catatan pesanan",
    loadingAria: "Memuat prakiraan permintaan",
    setupTitle: "Prakiraan permintaan perlu disiapkan",
    setupMsg: "Fitur ini dapat dipakai setelah admin menyelesaikan penyiapan basis data.",
    noProductsTitle: "Belum ada produk untuk diprakirakan",
    noProductsMsg: "Daftarkan kit atau tanaman sebagai produk untuk mencatat pesanan dan memprakirakan permintaan.",
    noProductsViewer: "Produk muncul di sini setelah pemilik kebun mendaftarkannya.",
    productSelectAria: "Pilih produk",
    addProduct: "Tambah produk",
    editProduct: "Ubah produk",
    readOnly: "Hanya lihat — hanya pemilik kebun yang dapat mengubah",
    kind: { kit: "Kit", crop: "Tanaman" },
    genericError: "Permintaan tidak dapat diproses. Coba lagi sebentar lagi.",

    nextWeek: "Perkiraan permintaan minggu depan",
    weekOf: "Minggu {{range}}",
    vsLastWeek: "dibanding {{n}}{{unit}} minggu lalu",
    noLastWeek: "Tidak ada pesanan minggu lalu",
    range: "Rentang {{lo}}–{{hi}}{{unit}}",
    method: "Metode",
    accuracy: "Akurasi",
    mapeValue: "Rata-rata galat {{pct}}%",
    mapeNull: "Akurasi belum dapat diukur (minggu pembanding belum cukup)",
    fellBack: "Tidak ada metode yang lebih baik dari garis dasar, jadi dipakai garis dasar (rata-rata 4 minggu terakhir).",
    computedAt: "Terakhir dihitung {{time}}",
    notComputed: "Belum dihitung",
    recompute: "Hitung ulang",
    recomputing: "Menghitung…",
    recomputeDone: "Sudah dihitung ulang.",
    tier: {
      insufficient: "Data kurang — hanya indikator acuan",
      basic: "Prakiraan dasar",
      full: "Prakiraan (dengan akurasi)",
    },
    model: {
      baseline: "Garis dasar (rata-rata 4 minggu terakhir)",
      ses: "Pemulusan eksponensial",
      holt: "Pemulusan tren",
      holt_winters: "Pemulusan musiman",
      ridge: "Regresi dengan faktor eksternal",
    },
    insufficientBody: "Prakiraan dimulai setelah ada {{need}} minggu pesanan. Sebelum itu tidak ada angka yang ditampilkan.",
    weeksProgress: "{{n}} / {{need}} minggu tercatat",
    recentAvg: "Rata-rata 4 minggu terakhir {{n}}{{unit}} (acuan, bukan prakiraan)",
    noOrdersYet: "Belum ada pesanan. Mulai catat pesanan yang masuk sejak hari ini.",
    ctaOrders: "Catat pesanan",

    chartTitle: "Pesanan mingguan dan prakiraan",
    actual: "Aktual",
    forecast: "Prakiraan",
    band: "Rentang prakiraan (80%)",
    chartEmpty: "Belum ada riwayat pesanan untuk digambar",
    chartNoForecast: "Garis prakiraan tidak digambar karena data kurang",

    driversTitle: "Faktor yang memengaruhi prakiraan",
    driversEmpty: "Belum ada faktor untuk ditampilkan",
    basisModel: "Dipakai dalam prakiraan",
    basisReference: "Indikator acuan — tidak dipakai dalam prakiraan",
    effect: { up: "Menaikkan permintaan", down: "Menurunkan permintaan", flat: "Pengaruh kecil" },
    driver: {
      level: "Tingkat mingguan terbaru sekitar {{n}}",
      lag: "Rata-rata 4 minggu terakhir {{n}}",
      recentNone: "Pola pesanan terbaru",
      trend: { up: "Naik sekitar {{n}} per minggu", down: "Turun sekitar {{n}} per minggu", flat: "Tidak ada tren jelas" },
      season: { up: "Musim naik pada waktu ini setiap tahun", down: "Musim turun pada waktu ini setiap tahun", flat: "Pengaruh musim kecil" },
      price: { up: "Harga grosir naik {{n}}%", down: "Harga grosir turun {{n}}%", flat: "Harga grosir stabil" },
      volume: { up: "Volume grosir naik {{n}}%", down: "Volume grosir turun {{n}}%", flat: "Volume grosir stabil" },
      search: { up: "Minat pencarian naik {{n}}%", down: "Minat pencarian turun {{n}}%", flat: "Minat pencarian stabil" },
      holiday: "Minggu {{name}}",
      holidayNone: "Minggu dengan hari libur",
      weather: "Suhu rata-rata {{n}}℃",
      weatherNone: "Cuaca (suhu, hujan)",
    },

    gapTitle: "Permintaan vs. panen per minggu",
    gapTitleKit: "Persiapan produksi & stok per minggu",
    colWeek: "Minggu",
    colDemand: "Permintaan",
    colSupply: "Rencana panen",
    colGap: "Selisih",
    colAdvice: "Saran",
    gapShort: "Kurang {{n}}",
    gapOver: "Lebih {{n}}",
    gapEven: "Seimbang",
    delayRisk: "Risiko panen terlambat",
    delayRiskBeds: "Bedeng dengan sensor bermasalah: {{beds}}",
    gapEmpty: "Saran mingguan muncul di sini setelah ada prakiraan.",
    supplyNoteCrop: "Rencana panen = tanggal panen bedeng terhubung (atau tanggal tanam + siklus) × hasil per bedeng",
    supplyNoteKit: "Untuk kit, siapkan produksi dan stok sesuai perkiraan permintaan.",
    advice: {
      produce: "Siapkan {{n}}{{unit}} kit (produksi/stok)",
      plant_more: "Kurang {{n}}{{unit}} — tambah tanam siklus berikutnya",
      hold: "Lebih {{n}}{{unit}} — kurangi tanam atau cari pembeli",
      balanced: "Permintaan dan rencana panen seimbang",
      no_supply: "Atur bedeng dan hasil per bedeng untuk menghitung pasokan",
      no_forecast: "Data kurang untuk memberi saran",
    },

    indTitle: "Indikator eksternal",
    indSub: "Harga, volume, dan minat pencarian berasal dari berkas yang Anda unggah; cuaca dan hari libur dikumpulkan otomatis.",
    ind: { wholesale_price: "Harga grosir (KRW)", volume: "Volume grosir", search: "Minat pencarian", tavg: "Suhu rata-rata (℃)" },
    holidaysTitle: "Minggu hari libur",
    noHolidays: "Tidak ada hari libur pada periode ini",
    noData: "Tidak ada data",
    latest: "Terbaru {{v}}",
    lastCollected: "Terakhir dikumpulkan {{time}}",
    collectFailed: "Pengumpulan terakhir gagal {{time}}",
    neverCollected: "Belum dikumpulkan",
    autoCollected: "Dikumpulkan otomatis",
    uploadedStatus: "{{count}} titik diunggah · tanggal terakhir {{date}}",
    notUploaded: "Belum ada unggahan",
    upload: "Unggah CSV",
    removeUpload: "Hapus data unggahan",
    removeConfirmTitle: "Hapus data unggahan?",
    removeConfirmMsg: "Semua data yang diunggah untuk '{{name}}' akan dihapus dan tidak dapat dikembalikan.",
    removed: "Data unggahan dihapus.",
    howTo: {
      wholesale_price: "Unduh harga grosir per periode dari situs KAMIS dalam Excel, simpan sebagai CSV, lalu unggah.",
      volume: "Unduh volume perdagangan per periode dari situs KAMIS dalam Excel, simpan sebagai CSV, lalu unggah.",
      search: "Cari kata kunci produk di tren pencarian Naver DataLab, unduh hasilnya, simpan sebagai CSV, lalu unggah (nilai 0–100).",
    },
    uploadTitle: "Unggah {{name}}",
    chooseFile: "Pilih berkas CSV",
    fileHelp: "Baris pertama harus berupa judul kolom. Simpan berkas Excel sebagai CSV sebelum mengunggah.",
    dateColumn: "Kolom tanggal",
    valueColumn: "Kolom nilai",
    preview: "Pratinjau",
    previewing: "Memeriksa…",
    previewSummary: "{{ok}} tanggal siap · {{errors}} baris tak terbaca · {{first}} s.d. {{last}}",
    confirmUpload: "Unggah",
    uploading: "Mengunggah…",
    uploadDone: "{{ok}} tanggal diunggah dan prakiraan dihitung ulang.",
    parseFailed: "Berkas tidak dapat dibaca. Pastikan berkas CSV.",
    tooManyRows: "Maksimal {{max}} baris sekali unggah.",
    emptyFile: "Tidak ada baris untuk dibaca.",
    filePreview: "Baris awal berkas",

    statusTitle: "Status data",
    historyWeeks: "{{n}} minggu tercatat",
    emptyWeeks: "{{n}} minggu tanpa pesanan",
    emptyWeeksList: "mis. {{list}}",
    noEmptyWeeks: "Tidak ada minggu yang kosong",
    emptyAsZero: "Minggu tanpa pesanan dihitung 0. Jika ada penjualan yang belum dicatat, lengkapi di halaman pesanan.",
    needWeeks: "Perlu {{n}} minggu lagi sampai prakiraan dimulai",

    farm: "Kebun",
    name: "Nama produk",
    namePlaceholder: "mis. Kit selada",
    kindLabel: "Jenis",
    kindHelp: {
      kit: "Produk yang Anda buat dan jual — saran berupa jumlah produksi/stok",
      crop: "Tanaman di bedeng — saran berupa jumlah tanam",
    },
    unit: "Satuan",
    unitPlaceholder: "buah, kg, ikat",
    keywords: "Kata kunci pencarian (pisahkan dengan koma, maks. 5)",
    keywordsHelp: "Catat kata kunci yang Anda pakai di Naver DataLab.",
    bedYield: "Hasil per bedeng",
    bedYieldHelp: "Jumlah panen sekali dari satu bedeng ({{unit}})",
    cycleDays: "Siklus tanam (hari)",
    cycleDaysHelp: "Hari dari tanam sampai panen. Dipakai bila bedeng belum punya tanggal panen.",
    beds: "Bedeng panen",
    bedsHelp: "Pilih bedeng yang menanam tanaman ini. Dipakai untuk menghitung rencana panen.",
    noBeds: "Kebun ini belum punya bedeng.",
    save: "Simpan",
    saving: "Menyimpan…",
    cancel: "Batal",
    delete: "Hapus",
    deleteTitle: "Hapus produk ini?",
    deleteMsg: "Pesanan dan prakiraan '{{name}}' juga akan dihapus dan tidak dapat dikembalikan.",
    productSaved: "Produk disimpan.",
    productDeleted: "Produk dihapus.",

    homeTitle: "Perkiraan permintaan minggu depan",
    homeInsufficient: "Data kurang — {{n}}/{{need}} minggu tercatat",
    homeNoProducts: "Daftarkan produk untuk melihat permintaan minggu depan.",
    homeSetup: "Prakiraan permintaan sedang disiapkan.",
    homeCta: "Buka prakiraan permintaan",
    homeLastWeek: "Minggu lalu {{n}}",
    homeMore: "+{{n}} produk lain",
    homeUnavailable: "Prakiraan tidak dapat dimuat saat ini.",

    orders: {
      title: "Catat pesanan",
      subtitle: "Catat tanggal dan jumlah setiap pesanan — prakiraan langsung diperbarui",
      backAria: "Kembali ke pilihan pencatatan",
      tabManual: "Isi manual",
      tabCsv: "Impor CSV",
      product: "Produk",
      selectProduct: "Pilih produk",
      date: "Tanggal pesan",
      quantity: "Jumlah",
      unitPrice: "Harga satuan (KRW)",
      channel: "Saluran penjualan",
      channelPlaceholder: "mis. toko daring",
      customerType: "Jenis pelanggan",
      customerPlaceholder: "mis. perorangan, restoran",
      externalRef: "No. pesanan",
      note: "Catatan",
      optional: "(opsional)",
      save: "Simpan pesanan",
      saving: "Menyimpan…",
      saved: "Tersimpan. Prakiraan dihitung ulang.",
      updated: "Diperbarui.",
      deleted: "Dihapus.",
      error: {
        product: "Pilih produk.",
        date: "Isi tanggal pesan seperti 2026-11-02.",
        future: "Tanggal setelah hari ini tidak dapat diisi.",
        quantity: "Jumlah harus lebih dari 0.",
        price: "Harga satuan harus 0 atau lebih.",
      },
      recentTitle: "Pesanan terbaru",
      recentEmpty: "Belum ada pesanan.",
      edit: "Ubah",
      delete: "Hapus",
      deleteTitle: "Hapus pesanan ini?",
      deleteMsg: "Pesanan {{date}} {{product}} {{qty}} akan dihapus dan prakiraan dihitung ulang.",
      editTitle: "Ubah pesanan",
      source: { manual: "Manual", csv: "CSV", other: "Lainnya" },
      noProductsTitle: "Daftarkan produk dulu",
      noProductsMsg: "Pesanan dicatat per produk. Daftarkan kit atau tanaman di halaman prakiraan permintaan.",
      noProductsCta: "Daftarkan produk",
      readOnly: "Hanya lihat — hanya pemilik kebun yang dapat mencatat pesanan",
      csvStep1: "1. Pilih berkas",
      csvStep2: "2. Cocokkan kolom",
      csvStep3: "3. Pratinjau",
      csvHelp: "Ekspor riwayat pesanan sebagai CSV lalu unggah. Baris pertama harus judul kolom.",
      column: {
        ordered_at: "Tanggal pesan", quantity: "Jumlah", product: "Produk", unit_price: "Harga satuan",
        channel: "Saluran penjualan", customer_type: "Jenis pelanggan", external_ref: "No. pesanan", note: "Catatan",
      },
      notUsed: "(tidak dipakai)",
      productMode: "Produk",
      productModeOne: "Semua baris satu produk",
      productModeColumn: "Pakai kolom produk di berkas (nama harus sama persis)",
      unmatched: "{{n}} baris dengan nama produk tidak cocok: {{names}}",
      needColumns: "Pilih kolom tanggal pesan dan kolom jumlah.",
      preview: "Pratinjau",
      previewing: "Memeriksa…",
      summary: "Total {{total}} · siap {{ok}} · galat {{errors}} · duplikat {{duplicates}}",
      previewLimited: "Pratinjau hanya menampilkan 500 baris pertama.",
      statusOk: "OK",
      statusError: "Galat",
      statusDuplicate: "Duplikat (dilewati)",
      row: "Baris",
      confirmImport: "Simpan {{n}} pesanan",
      importing: "Menyimpan…",
      imported: "{{n}} pesanan disimpan. Prakiraan dihitung ulang.",
      startOver: "Berkas lain",
      hubTitle: "Catat pesanan",
      hubSub: "Jumlah pesanan · impor CSV",
    },
  },
}
