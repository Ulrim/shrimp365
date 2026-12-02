// 농업(스마트팜) 사전 — openfield 섹션(노지 재해위험 카드). 4개 언어를 한 파일에 둔다.
//
// 설계서 docs/plans/openfield-merge.md 6장. ko 는 OFDF `dashboard/plain.js` 의 농가 말을
// 그대로 옮겼다 — 패널(kiosk.html)에서 "비닐·부직포 덮기"라고 본 것을 휴대폰 Farm365 에서
// 다른 말로 읽으면 다른 일인 줄 안다. en/vi/id 는 같은 뜻으로 새로 썼다.
//
// 이 파일은 서버 라우트(app/api/field/device/judgements)도 import 한다 — 알림 message 의
// 농가 말(ko)이 여기서 나온다. 그러므로 "use client" 를 붙이지 말고 브라우저 전용 API 도
// 쓰지 않는다. index.ts 는 건드리지 않는다.
import type { Locale } from "@/lib/i18n"
import type { FieldRiskType } from "@/types"

/** OFDF 위험 유형 5종. DB CHECK(risk IN …)·라우트 검증과 같은 목록이다. 타입은 types/index.ts 가 쥔다. */
export const FIELD_RISK_TYPES = ["heat_dry", "rain_wet", "disease", "frost", "compound"] as const satisfies readonly FieldRiskType[]

/** alerts.parameter 접두 — `field:<risk>`. 라우트가 쓰고 화면이 번역한다. */
export const FIELD_ALERT_PREFIX = "field:"

/** 판단 레코드 `environment` 의 숫자 키 9개. 라우트는 이 키만 받고 나머지는 버린다. */
export const FIELD_ENV_KEYS = [
  "t_air", "canopy_temp", "rh", "leaf_wetness", "solar_w", "rain", "soil_moisture", "soil_index", "wind_speed",
] as const
export type FieldEnvKey = (typeof FIELD_ENV_KEYS)[number]

/** 환경 항목 단위 — 언어 무관. */
export const FIELD_ENV_UNITS: Record<FieldEnvKey, string> = {
  t_air: "℃", canopy_temp: "℃", rh: "%", leaf_wetness: "", solar_w: "W/m²", rain: "mm",
  soil_moisture: "%", soil_index: "", wind_speed: "m/s",
}

/** 조치 농가 말 키 — plain.js 의 PLAIN_ACTION 표 순서. 정규식 매칭은
 *  components/agri/openfield/field-action-plain.ts 가 맡고, 문구는 여기 사전이 맡는다. */
export const FIELD_ACTION_KEYS = [
  "coverDeploy", "coverPrepare", "noNightIrrigation", "stopIrrigation", "irrigate", "mistOff",
  "shadeDeploy", "shadeRetract", "noDeploy", "frostCheck", "drainage", "sprayPrep", "machineHalt", "offline",
] as const
export type FieldActionKey = (typeof FIELD_ACTION_KEYS)[number]

export interface AgriOpenfieldDict {
  /** 카드 제목. */
  title: string
  /** 카드 부제 — 어느 베드인지. `{{name}}`. */
  subtitle: string
  /** 위험 유형 이름(농가 말). */
  risk: Record<FieldRiskType, string>
  /** 등급 0 정상 · 1 주의 · 2 경계 · 3 긴급 — OFDF LEVEL_NAMES 순서. */
  level: [string, string, string, string]
  /** 알람 띠 큰 글씨. index = level(0 은 쓰지 않음, 3 은 2 보다 센 말). */
  headline: Record<FieldRiskType, [string, string, string, string]>
  /** level 0 일 때의 큰 글씨·"언제". */
  allClear: string
  allClearWhen: string
  /** 예상 발생 시각이 있을 때 — `{{time}}`. */
  whenAt: string
  /** 없을 때 — `{{h}}` 시간 안. */
  whenWithin: string
  /** 근거 한 줄 접두. */
  evidence: string
  /** 미니 격자 제목·시간 축. */
  gridHeading: string
  horizon1: string
  horizon3: string
  /** 격자에서 판단이 없는 칸. */
  noJudgement: string
  /** 할 일. */
  todoHeading: string
  autoHandled: string
  /** 구동부가 없어 사람이 직접 해야 하는 조치 배지. */
  byHand: string
  /** rejected_by 가 있는 조치 배지 — `{{by}}`. */
  rejectedBy: string
  action: Record<FieldActionKey, { what: string; why: string }>
  /** 환경 항목 이름 9개. */
  env: Record<FieldEnvKey, string>
  /** soil_index 로 대신 보일 때(실측 아님). */
  estimated: string
  envHeading: string
  /** 접기 영역. */
  details: string
  confidence: string
  modelVersion: string
  judgedAt: string
  /** 알림 목록 이름표 — `{{risk}}`. alerts.parameter `field:<risk>` 를 이것으로 번역한다. */
  alertLabel: string
  /** 판단이 아직 없음(카드 자체는 숨지만 aria·빈 격자에 쓴다). */
  empty: string

  // ── 노지 화면 3종(docs/plans/ofdf-m5-m7.md) ────────────────────────────────
  /** 모니터링의 노지 베드 아래 링크 줄. */
  links: {
    heading: string
    cases: string
    report: string
  }
  /** 세 화면이 함께 쓰는 문구. */
  shared: {
    bedSelectAria: string
    noFieldBedsTitle: string
    noFieldBedsMsg: string
    backToMonitoring: string
  }
  /** 위험 사례 조회(/daumlabs/field/cases). */
  cases: {
    title: string
    subtitle: string
    /** 기간 단추 — 7일·30일·90일·1년. */
    ranges: [string, string, string, string]
    rangeAria: string
    riskFilterAria: string
    allRisks: string
    exportCsv: string
    /** `{{n}}` 건. */
    count: string
    peak: string
    /** `{{h}}` 시간. */
    durationHours: string
    durationUnder1: string
    /** `{{n}}` 회. */
    judged: string
    ongoing: string
    openStart: string
    peakAt: string
    confidence: string
    expectedOnset: string
    envAtPeak: string
    actionsNote: string
    executed: string
    advisory: string
    rejected: string
    noActions: string
    emptyNoDataTitle: string
    emptyNoDataMsg: string
    emptyNoCasesTitle: string
    emptyNoCasesMsg: string
    truncated: string
    howTitle: string
    how: string[]
  }
  /** 월간 리포트(/daumlabs/field/report). */
  report: {
    title: string
    subtitle: string
    monthAria: string
    /** 자료 출처 한 줄. */
    source: string
    /** 수신 범위 접두. */
    received: string
    /** 장치 `{{n}}`대. */
    devices: string
    inProgress: string
    cycles: string
    cyclesSub: string
    executed: string
    executedSub: string
    rejected: string
    rejectedSub: string
    advisoryRate: string
    /** 꼬리표 — mode 기록 없이 산출 / 일부만 산출. */
    tagDerived: string
    tagMixed: string
    derivedNote: string
    mixedNote: string
    /** "판단 수신 가동률" — 수집·저장률이라고 쓰지 않는다. */
    uptime: string
    uptimeNote: string
    /** `{{n}}` / `{{total}}`. */
    ofCycles: string
    ofHours: string
    riskTableTitle: string
    riskTableNote: string
    /** `{{month}}`. 판단 0건인 달 — 타일 없이 이 한 장만. */
    noDataTitle: string
    noDataMsg: string
    notReadyTitle: string
    notReadyMsg: string
    howTitle: string
    how: string[]
  }
}

export const agriOpenfield: Record<Locale, AgriOpenfieldDict> = {
  ko: {
    title: "노지 재해위험",
    subtitle: "{{name}} · 앞으로 1·3시간 전망",
    risk: {
      heat_dry: "더위·가뭄", rain_wet: "비·물많음", disease: "병 생기기 쉬움", frost: "추위·서리", compound: "겹친 위험",
    },
    level: ["정상", "주의", "경계", "긴급"],
    headline: {
      frost: ["", "오늘 밤 서리가 내릴 수 있습니다", "오늘 밤 서리가 내립니다", "지금 서리가 내리고 있습니다"],
      heat_dry: ["", "낮에 더위·가뭄 피해가 올 수 있습니다", "낮에 더위·가뭄 피해가 옵니다", "더위·가뭄 피해가 바로 옵니다"],
      rain_wet: ["", "비로 물이 많아질 수 있습니다", "비로 물이 많아집니다", "물이 넘칩니다 — 바로 빼야 합니다"],
      disease: ["", "병이 생기기 쉬운 날씨가 됩니다", "병이 생기기 아주 쉬운 날씨입니다", "병이 번지기 가장 쉬운 날씨입니다"],
      compound: ["", "위험이 둘 겹칠 수 있습니다", "위험이 둘 겹칩니다", "위험이 겹쳐 바로 조치가 필요합니다"],
    },
    allClear: "지금 조치할 일이 없습니다",
    allClearWhen: "앞으로 3시간 안에 올 위험이 없습니다",
    whenAt: "{{time}}쯤",
    whenWithin: "앞으로 {{h}}시간 안",
    evidence: "근거",
    gridHeading: "위험별 전망",
    horizon1: "1시간",
    horizon3: "3시간",
    noJudgement: "—",
    todoHeading: "할 일",
    autoHandled: "자동으로 처리 중입니다",
    byHand: "직접",
    rejectedBy: "보류 · {{by}}",
    action: {
      coverDeploy: { what: "비닐·부직포 덮기", why: "해 지면 덮고 해 뜨면 걷습니다" },
      coverPrepare: { what: "해 진 뒤 덮을 준비", why: "낮에 덮으면 햇빛이 모자랍니다" },
      noNightIrrigation: { what: "밤·새벽에 물 주지 않기", why: "물을 주면 더 얼어붙습니다" },
      stopIrrigation: { what: "물 주기 멈추기", why: "흙에 물이 이미 많습니다" },
      irrigate: { what: "물 주기", why: "흙이 말라 뿌리가 마릅니다" },
      mistOff: { what: "미세살수 끄기", why: "잎이 젖으면 병이 번집니다" },
      shadeDeploy: { what: "차광막 치기", why: "가장 더운 때만, 최대 2시간" },
      shadeRetract: { what: "차광막·피복 걷기", why: "바람에 찢어지거나 시간이 다 됐습니다" },
      noDeploy: { what: "차광막·피복 펴지 않기", why: "바람이 셉니다" },
      frostCheck: { what: "내일 아침 잎 끝 살펴보기", why: "언 자리가 있으면 사진을 남겨 주세요" },
      drainage: { what: "고랑·배수로 터 주기", why: "물이 고이면 뿌리가 상합니다" },
      sprayPrep: { what: "약 칠 준비", why: "노균병·잎마름병이 번지기 쉽습니다" },
      machineHalt: { what: "기계 멈춤 — 현장 확인 필요", why: "안전장치가 걸렸습니다" },
      offline: { what: "통신 끊김 — 제어기가 혼자 돌고 있음", why: "복구되면 기록이 올라갑니다" },
    },
    env: {
      t_air: "기온", canopy_temp: "잎 높이 온도", rh: "습도", leaf_wetness: "잎 젖음", solar_w: "햇빛",
      rain: "비", soil_moisture: "흙 수분", soil_index: "흙 수분", wind_speed: "바람",
    },
    estimated: "추정",
    envHeading: "지금 날씨",
    details: "자세히",
    confidence: "신뢰도",
    modelVersion: "모델",
    judgedAt: "판단 시각",
    alertLabel: "노지 · {{risk}}",
    empty: "아직 판단이 없습니다",
    links: { heading: "노지 기록", cases: "위험 사례", report: "월간 리포트" },
    shared: {
      bedSelectAria: "노지 베드 선택",
      noFieldBedsTitle: "노지 베드가 없습니다",
      noFieldBedsMsg: "베드 유형이 '노지'인 베드에서만 볼 수 있는 화면입니다.",
      backToMonitoring: "모니터링으로",
    },
    cases: {
      title: "위험 사례",
      subtitle: "주의 이상 판단을 사례 단위로 묶어 봅니다",
      ranges: ["7일", "30일", "90일", "1년"],
      rangeAria: "조회 기간",
      riskFilterAria: "위험 유형",
      allRisks: "전체",
      exportCsv: "CSV 내보내기",
      count: "사례 {{n}}건",
      peak: "최고 등급",
      durationHours: "{{h}}시간",
      durationUnder1: "1시간 미만",
      judged: "판단 {{n}}회",
      ongoing: "진행 중",
      openStart: "기간 밖으로 이어질 수 있음",
      peakAt: "최고 등급 시각",
      confidence: "신뢰도 최저 / 평균",
      expectedOnset: "예상 발생시각",
      envAtPeak: "최고 등급 시각의 날씨",
      actionsNote: "조치는 그 시각의 전체 조치입니다. 위험 유형별로 가르지 못합니다.",
      executed: "실행",
      advisory: "권고",
      rejected: "거부",
      noActions: "없음",
      emptyNoDataTitle: "아직 수신된 판단이 없습니다",
      emptyNoDataMsg: "장비가 판단을 올리기 시작하면 여기에 사례가 쌓입니다.",
      emptyNoCasesTitle: "이 기간에는 위험 사례가 없습니다",
      emptyNoCasesMsg: "판단은 수신되고 있습니다. 주의 이상으로 판단된 때가 없었습니다.",
      truncated: "판단이 너무 많아 앞부분만 읽었습니다. 아래 사례는 전부가 아닙니다 — 기간을 줄여 주세요.",
      howTitle: "사례를 묶는 법",
      how: [
        "한 사례는 한 베드의 한 위험 유형에서 주의 이상 판단이 이어진 구간입니다. 한 시각의 등급은 1시간·3시간 전망 중 높은 쪽입니다.",
        "위험이 풀린 뒤 정해진 시간(더위·가뭄 6시간, 병 4시간, 그 밖 12시간)을 넘겨 조용해야 다음 위험을 새 사례로 셉니다.",
        "서버는 '정상'과 '수신 없음'을 구분하지 못합니다. 장비가 끊긴 동안은 조용했던 것으로 셉니다.",
        "조치는 사례 구간 안 판단 시각들의 전체 조치를 모은 것입니다.",
        "판단 수는 판단 시각(서버에 수신된 것) 기준입니다.",
      ],
    },
    report: {
      title: "월간 리포트",
      subtitle: "서버에 수신된 판단을 달 단위로 셉니다",
      monthAria: "달 선택",
      source: "서버에 수신된 판단 기준",
      received: "수신 범위",
      devices: "장치 {{n}}대",
      inProgress: "집계 중(이번 달)",
      cycles: "판단 건수",
      cyclesSub: "판단 시각 기준 · 서버 수신분",
      executed: "유효 제어명령",
      executedSub: "실행으로 분류된 조치",
      rejected: "상위계층 거부",
      rejectedSub: "안전·현장 규칙이 막은 조치",
      advisoryRate: "권고모드 비율",
      tagDerived: "산출값",
      tagMixed: "일부 산출값",
      derivedNote: "권고모드 비율은 산출값입니다. 이 달에는 운영 모드 기록이 없어, 3시간 전망에서 주의 이상이면서 신뢰도가 0.70 미만인 위험이 있던 판단 시각을 권고모드로 셌습니다. 안전정지·로컬 독립운전 시각을 빼지 못합니다.",
      mixedNote: "권고모드 비율의 일부는 산출값입니다. 운영 모드 기록이 있는 판단 시각은 기록대로, 없는 시각은 신뢰도 0.70 미만 여부로 셌습니다.",
      uptime: "판단 수신 가동률",
      uptimeNote: "판단 수신 가동률은 서버가 판단을 받은 시간의 비율입니다. 사업계획서의 수집·저장률(98%)과 다른 지표입니다 — 그 값은 장비에서 따로 산출합니다.",
      ofCycles: "{{n}} / {{total}}건",
      ofHours: "{{n}} / {{total}}시간",
      riskTableTitle: "위험등급 발생",
      riskTableNote: "3시간 전망에서 주의 이상으로 판단된 판단 시각 수입니다.",
      noDataTitle: "{{month}}에 수신된 판단이 없습니다",
      noDataMsg: "이 달에는 서버가 받은 판단이 없어 보여 드릴 숫자가 없습니다. 장비 안의 기록에만 남아 있을 수 있습니다.",
      notReadyTitle: "월간 리포트가 아직 준비되지 않았습니다",
      notReadyMsg: "관리자가 Supabase SQL Editor 에서 아래 파일을 실행하면 이 화면이 열립니다.",
      howTitle: "숫자를 세는 법",
      how: [
        "달은 한국 시간으로 자릅니다(1일 0시부터 다음 달 1일 0시 전까지).",
        "판단 건수는 판단 시각 기준입니다. 한 판단 시각에는 위험 5종 × 전망 2개의 판단이 있지만 1건으로 셉니다. 장비는 5분마다 돌지만 판단 시각은 정시 단위라 서버에는 한 시간에 한 건이 남습니다 — 장비 안 기록(5분 주기 단위)의 건수와 다를 수 있습니다.",
        "유효 제어명령과 상위계층 거부는 판단 시각마다 그 시각의 조치를 한 번만 셉니다.",
        "위험등급 발생은 3시간 전망만 셉니다. 1시간 전망은 세지 않습니다.",
        "권고모드 비율은 권고모드였던 판단 시각 ÷ 판단 건수입니다.",
        "판단 수신 가동률은 판단이 수신된 시간 칸 수 ÷ 그 달의 전체 시간 수입니다. 진행 중인 달은 지금까지의 시간으로 나눕니다.",
        "장비가 7일 넘게 끊기면 그 구간의 판단은 서버에 올라오지 않습니다.",
      ],
    },
  },
  en: {
    title: "Open-field weather risk",
    subtitle: "{{name}} · next 1 h and 3 h",
    risk: {
      heat_dry: "Heat & drought", rain_wet: "Rain & waterlogging", disease: "Disease-prone", frost: "Cold & frost", compound: "Combined risk",
    },
    level: ["Normal", "Caution", "Warning", "Emergency"],
    headline: {
      frost: ["", "Frost is possible tonight", "Frost tonight", "Frost is forming now"],
      heat_dry: ["", "Heat and drought stress possible today", "Heat and drought stress today", "Heat and drought damage imminent"],
      rain_wet: ["", "Rain may waterlog the field", "Rain will waterlog the field", "Field flooding — drain now"],
      disease: ["", "Weather is turning disease-prone", "Weather is highly disease-prone", "Peak conditions for disease spread"],
      compound: ["", "Two risks may overlap", "Two risks are overlapping", "Overlapping risks — act now"],
    },
    allClear: "Nothing to do right now",
    allClearWhen: "No risk expected in the next 3 hours",
    whenAt: "around {{time}}",
    whenWithin: "within {{h}} h",
    evidence: "Why",
    gridHeading: "Outlook by risk",
    horizon1: "1 h",
    horizon3: "3 h",
    noJudgement: "—",
    todoHeading: "To do",
    autoHandled: "Being handled automatically",
    byHand: "By hand",
    rejectedBy: "On hold · {{by}}",
    action: {
      coverDeploy: { what: "Cover with film or fleece", why: "Cover at sunset, uncover at sunrise" },
      coverPrepare: { what: "Get covers ready for after sunset", why: "Covering by day cuts off sunlight" },
      noNightIrrigation: { what: "No watering at night or dawn", why: "Water makes freezing worse" },
      stopIrrigation: { what: "Stop watering", why: "The soil is already wet" },
      irrigate: { what: "Water the field", why: "Dry soil dries the roots" },
      mistOff: { what: "Turn off misting", why: "Wet leaves spread disease" },
      shadeDeploy: { what: "Pull the shade net", why: "Hottest hours only, 2 h max" },
      shadeRetract: { what: "Retract shade and covers", why: "Wind damage or time is up" },
      noDeploy: { what: "Do not deploy shade or covers", why: "Wind is strong" },
      frostCheck: { what: "Check leaf tips tomorrow morning", why: "Photograph any frozen spots" },
      drainage: { what: "Open furrows and drains", why: "Standing water rots roots" },
      sprayPrep: { what: "Prepare to spray", why: "Downy mildew and leaf blight spread easily" },
      machineHalt: { what: "Equipment stopped — check on site", why: "A safety interlock tripped" },
      offline: { what: "Link down — controller running alone", why: "Records upload once restored" },
    },
    env: {
      t_air: "Air temp", canopy_temp: "Canopy temp", rh: "Humidity", leaf_wetness: "Leaf wetness", solar_w: "Sunlight",
      rain: "Rain", soil_moisture: "Soil moisture", soil_index: "Soil moisture", wind_speed: "Wind",
    },
    estimated: "est.",
    envHeading: "Weather now",
    details: "Details",
    confidence: "Confidence",
    modelVersion: "Model",
    judgedAt: "Judged at",
    alertLabel: "Field · {{risk}}",
    empty: "No judgement yet",
    links: { heading: "Field records", cases: "Risk cases", report: "Monthly report" },
    shared: {
      bedSelectAria: "Select open-field bed",
      noFieldBedsTitle: "No open-field beds",
      noFieldBedsMsg: "This screen is only for beds whose type is open field.",
      backToMonitoring: "Back to monitoring",
    },
    cases: {
      title: "Risk cases",
      subtitle: "Caution-or-higher judgements grouped into cases",
      ranges: ["7 days", "30 days", "90 days", "1 year"],
      rangeAria: "Period",
      riskFilterAria: "Risk type",
      allRisks: "All",
      exportCsv: "Export CSV",
      count: "{{n}} cases",
      peak: "Peak level",
      durationHours: "{{h}} h",
      durationUnder1: "under 1 h",
      judged: "{{n}} judgements",
      ongoing: "Ongoing",
      openStart: "May extend before this period",
      peakAt: "Peak time",
      confidence: "Confidence min / mean",
      expectedOnset: "Expected onset",
      envAtPeak: "Weather at peak",
      actionsNote: "Actions are all actions issued at those times. They cannot be split by risk type.",
      executed: "Run",
      advisory: "Advised",
      rejected: "Rejected",
      noActions: "None",
      emptyNoDataTitle: "No judgements received yet",
      emptyNoDataMsg: "Cases will appear here once the device starts uploading judgements.",
      emptyNoCasesTitle: "No risk cases in this period",
      emptyNoCasesMsg: "Judgements are arriving. None reached caution or higher.",
      truncated: "Too many judgements — only the first part was read, so the list below is incomplete. Choose a shorter period.",
      howTitle: "How cases are grouped",
      how: [
        "A case is a run of caution-or-higher judgements for one risk type on one bed. The level at a time is the higher of the 1 h and 3 h outlooks.",
        "After a risk clears, a set quiet time must be exceeded (heat & drought 6 h, disease 4 h, others 12 h) before the next risk counts as a new case.",
        "The server cannot tell “normal” from “nothing received”. Time while the device was offline counts as quiet.",
        "Actions are everything issued at the judgement times inside the case.",
        "Judgement counts are by judgement time, as received by the server.",
      ],
    },
    report: {
      title: "Monthly report",
      subtitle: "Judgements received by the server, counted by month",
      monthAria: "Select month",
      source: "Based on judgements received by the server",
      received: "Received",
      devices: "{{n}} devices",
      inProgress: "In progress (this month)",
      cycles: "Judgements",
      cyclesSub: "By judgement time · received by server",
      executed: "Effective control commands",
      executedSub: "Actions classed as executed",
      rejected: "Rejected by upper layer",
      rejectedSub: "Blocked by safety or field rules",
      advisoryRate: "Advisory-mode share",
      tagDerived: "Derived",
      tagMixed: "Partly derived",
      derivedNote: "The advisory-mode share is derived. No operating mode was recorded this month, so a judgement time counts as advisory when any risk at caution or higher in the 3 h outlook had confidence below 0.70. Safety-stop and local-standalone times cannot be excluded.",
      mixedNote: "Part of the advisory-mode share is derived. Times with a recorded operating mode use the record; the rest use confidence below 0.70.",
      uptime: "Judgement reception uptime",
      uptimeNote: "Judgement reception uptime is the share of hours in which the server received a judgement. It is not the collection-and-storage rate (98%) in the project plan — that figure is produced separately on the device.",
      ofCycles: "{{n}} of {{total}}",
      ofHours: "{{n}} of {{total}} h",
      riskTableTitle: "Risk levels raised",
      riskTableNote: "Number of judgement times at caution or higher in the 3 h outlook.",
      noDataTitle: "No judgements received in {{month}}",
      noDataMsg: "The server received no judgements this month, so there are no figures to show. They may exist only in the device's own log.",
      notReadyTitle: "The monthly report is not set up yet",
      notReadyMsg: "This screen opens once an administrator runs the file below in the Supabase SQL Editor.",
      howTitle: "How the figures are counted",
      how: [
        "Months are cut in Korea time (from 00:00 on the 1st to just before 00:00 on the 1st of the next month).",
        "Judgements are counted by judgement time. One judgement time holds 5 risks × 2 outlooks but counts once. The device runs every 5 minutes, yet judgement times are on the hour, so the server keeps one per hour — this can differ from the device's own log, which counts 5-minute cycles.",
        "Effective control commands and upper-layer rejections count each judgement time's actions once.",
        "Risk levels raised count the 3 h outlook only, not the 1 h outlook.",
        "Advisory-mode share is advisory judgement times ÷ judgements.",
        "Judgement reception uptime is hours with a judgement ÷ hours in the month. For a month in progress, hours so far.",
        "If the device is offline for more than 7 days, judgements from that stretch never reach the server.",
      ],
    },
  },
  vi: {
    title: "Rủi ro thời tiết ngoài đồng",
    subtitle: "{{name}} · dự báo 1 giờ và 3 giờ tới",
    risk: {
      heat_dry: "Nóng & hạn", rain_wet: "Mưa & úng nước", disease: "Dễ phát bệnh", frost: "Lạnh & sương giá", compound: "Rủi ro chồng chéo",
    },
    level: ["Bình thường", "Chú ý", "Cảnh báo", "Khẩn cấp"],
    headline: {
      frost: ["", "Đêm nay có thể có sương giá", "Đêm nay có sương giá", "Sương giá đang hình thành"],
      heat_dry: ["", "Ban ngày có thể bị nóng và hạn", "Ban ngày sẽ bị nóng và hạn", "Thiệt hại do nóng hạn sắp xảy ra"],
      rain_wet: ["", "Mưa có thể gây úng nước", "Mưa sẽ gây úng nước", "Ruộng ngập — cần tiêu nước ngay"],
      disease: ["", "Thời tiết đang chuyển sang dễ phát bệnh", "Thời tiết rất dễ phát bệnh", "Điều kiện lan bệnh cao nhất"],
      compound: ["", "Hai rủi ro có thể chồng lên nhau", "Hai rủi ro đang chồng lên nhau", "Rủi ro chồng chéo — cần xử lý ngay"],
    },
    allClear: "Hiện không có việc cần làm",
    allClearWhen: "Không có rủi ro trong 3 giờ tới",
    whenAt: "khoảng {{time}}",
    whenWithin: "trong {{h}} giờ tới",
    evidence: "Lý do",
    gridHeading: "Dự báo theo rủi ro",
    horizon1: "1 giờ",
    horizon3: "3 giờ",
    noJudgement: "—",
    todoHeading: "Việc cần làm",
    autoHandled: "Đang xử lý tự động",
    byHand: "Làm tay",
    rejectedBy: "Tạm dừng · {{by}}",
    action: {
      coverDeploy: { what: "Phủ màng hoặc vải không dệt", why: "Phủ khi mặt trời lặn, mở khi mặt trời mọc" },
      coverPrepare: { what: "Chuẩn bị phủ sau khi trời tối", why: "Phủ ban ngày sẽ thiếu nắng" },
      noNightIrrigation: { what: "Không tưới ban đêm và rạng sáng", why: "Tưới nước làm đóng băng nặng hơn" },
      stopIrrigation: { what: "Ngừng tưới", why: "Đất đã quá ẩm" },
      irrigate: { what: "Tưới nước", why: "Đất khô làm rễ khô" },
      mistOff: { what: "Tắt phun sương", why: "Lá ướt làm bệnh lan" },
      shadeDeploy: { what: "Kéo lưới che nắng", why: "Chỉ lúc nóng nhất, tối đa 2 giờ" },
      shadeRetract: { what: "Thu lưới che và màng phủ", why: "Gió làm rách hoặc đã hết giờ" },
      noDeploy: { what: "Không kéo lưới che hay màng phủ", why: "Gió mạnh" },
      frostCheck: { what: "Sáng mai kiểm tra chóp lá", why: "Có chỗ bị đông thì chụp ảnh lại" },
      drainage: { what: "Khơi rãnh và mương tiêu", why: "Nước đọng làm hỏng rễ" },
      sprayPrep: { what: "Chuẩn bị phun thuốc", why: "Bệnh sương mai, cháy lá dễ lan" },
      machineHalt: { what: "Máy dừng — cần kiểm tra tại chỗ", why: "Thiết bị an toàn đã ngắt" },
      offline: { what: "Mất kết nối — bộ điều khiển chạy độc lập", why: "Khôi phục xong sẽ tải lên bản ghi" },
    },
    env: {
      t_air: "Nhiệt độ không khí", canopy_temp: "Nhiệt độ tán lá", rh: "Độ ẩm", leaf_wetness: "Lá ướt", solar_w: "Nắng",
      rain: "Mưa", soil_moisture: "Ẩm đất", soil_index: "Ẩm đất", wind_speed: "Gió",
    },
    estimated: "ước tính",
    envHeading: "Thời tiết hiện tại",
    details: "Chi tiết",
    confidence: "Độ tin cậy",
    modelVersion: "Mô hình",
    judgedAt: "Thời điểm đánh giá",
    alertLabel: "Ngoài đồng · {{risk}}",
    empty: "Chưa có đánh giá",
    links: { heading: "Hồ sơ ngoài đồng", cases: "Đợt rủi ro", report: "Báo cáo tháng" },
    shared: {
      bedSelectAria: "Chọn luống ngoài đồng",
      noFieldBedsTitle: "Không có luống ngoài đồng",
      noFieldBedsMsg: "Màn hình này chỉ dành cho luống có loại là ngoài đồng.",
      backToMonitoring: "Về giám sát",
    },
    cases: {
      title: "Đợt rủi ro",
      subtitle: "Gom các đánh giá từ mức chú ý trở lên thành từng đợt",
      ranges: ["7 ngày", "30 ngày", "90 ngày", "1 năm"],
      rangeAria: "Khoảng thời gian",
      riskFilterAria: "Loại rủi ro",
      allRisks: "Tất cả",
      exportCsv: "Xuất CSV",
      count: "{{n}} đợt",
      peak: "Mức cao nhất",
      durationHours: "{{h}} giờ",
      durationUnder1: "dưới 1 giờ",
      judged: "{{n}} lần đánh giá",
      ongoing: "Đang diễn ra",
      openStart: "Có thể bắt đầu trước khoảng này",
      peakAt: "Thời điểm cao nhất",
      confidence: "Độ tin cậy thấp nhất / trung bình",
      expectedOnset: "Thời điểm dự kiến",
      envAtPeak: "Thời tiết lúc cao nhất",
      actionsNote: "Đây là toàn bộ biện pháp tại các thời điểm đó, không tách được theo loại rủi ro.",
      executed: "Thực hiện",
      advisory: "Khuyến nghị",
      rejected: "Từ chối",
      noActions: "Không có",
      emptyNoDataTitle: "Chưa nhận được đánh giá nào",
      emptyNoDataMsg: "Khi thiết bị bắt đầu gửi đánh giá, các đợt sẽ hiện ở đây.",
      emptyNoCasesTitle: "Không có đợt rủi ro trong khoảng này",
      emptyNoCasesMsg: "Vẫn đang nhận đánh giá. Không có lần nào từ mức chú ý trở lên.",
      truncated: "Quá nhiều đánh giá — chỉ đọc được phần đầu nên danh sách dưới đây chưa đầy đủ. Hãy chọn khoảng ngắn hơn.",
      howTitle: "Cách gom thành đợt",
      how: [
        "Một đợt là chuỗi đánh giá từ mức chú ý trở lên của một loại rủi ro trên một luống. Mức tại một thời điểm là mức cao hơn giữa dự báo 1 giờ và 3 giờ.",
        "Sau khi rủi ro hết, phải yên lặng quá một khoảng định sẵn (nóng & hạn 6 giờ, bệnh 4 giờ, còn lại 12 giờ) thì rủi ro kế tiếp mới tính là đợt mới.",
        "Máy chủ không phân biệt được “bình thường” với “không nhận được gì”. Thời gian thiết bị mất kết nối được tính là yên lặng.",
        "Biện pháp là toàn bộ biện pháp tại các thời điểm đánh giá trong đợt.",
        "Số lần đánh giá tính theo thời điểm đánh giá mà máy chủ nhận được.",
      ],
    },
    report: {
      title: "Báo cáo tháng",
      subtitle: "Đếm theo tháng các đánh giá máy chủ đã nhận",
      monthAria: "Chọn tháng",
      source: "Dựa trên các đánh giá máy chủ đã nhận",
      received: "Đã nhận",
      devices: "{{n}} thiết bị",
      inProgress: "Đang tổng hợp (tháng này)",
      cycles: "Số đánh giá",
      cyclesSub: "Theo thời điểm đánh giá · máy chủ đã nhận",
      executed: "Lệnh điều khiển hiệu lực",
      executedSub: "Biện pháp được xếp là đã thực hiện",
      rejected: "Bị lớp trên từ chối",
      rejectedSub: "Bị quy tắc an toàn hoặc hiện trường chặn",
      advisoryRate: "Tỷ lệ chế độ khuyến nghị",
      tagDerived: "Giá trị suy ra",
      tagMixed: "Một phần suy ra",
      derivedNote: "Tỷ lệ chế độ khuyến nghị là giá trị suy ra. Tháng này không có bản ghi chế độ vận hành, nên một thời điểm được tính là khuyến nghị khi có rủi ro từ mức chú ý trở lên ở dự báo 3 giờ với độ tin cậy dưới 0,70. Không loại được các thời điểm dừng an toàn và chạy độc lập.",
      mixedNote: "Một phần tỷ lệ chế độ khuyến nghị là giá trị suy ra. Thời điểm có bản ghi chế độ vận hành thì theo bản ghi; còn lại theo độ tin cậy dưới 0,70.",
      uptime: "Tỷ lệ nhận đánh giá",
      uptimeNote: "Tỷ lệ nhận đánh giá là tỷ lệ số giờ máy chủ nhận được đánh giá. Đây không phải tỷ lệ thu thập và lưu trữ (98%) trong kế hoạch dự án — chỉ số đó được tính riêng trên thiết bị.",
      ofCycles: "{{n}} / {{total}}",
      ofHours: "{{n}} / {{total}} giờ",
      riskTableTitle: "Số lần xuất hiện mức rủi ro",
      riskTableNote: "Số thời điểm đánh giá từ mức chú ý trở lên ở dự báo 3 giờ.",
      noDataTitle: "Không nhận được đánh giá nào trong {{month}}",
      noDataMsg: "Tháng này máy chủ không nhận được đánh giá nào nên không có số liệu để hiển thị. Có thể chúng chỉ còn trong nhật ký của thiết bị.",
      notReadyTitle: "Báo cáo tháng chưa được thiết lập",
      notReadyMsg: "Màn hình này sẽ mở khi quản trị viên chạy tệp dưới đây trong Supabase SQL Editor.",
      howTitle: "Cách đếm số liệu",
      how: [
        "Tháng được cắt theo giờ Hàn Quốc (từ 0 giờ ngày 1 đến trước 0 giờ ngày 1 tháng sau).",
        "Số đánh giá tính theo thời điểm đánh giá. Một thời điểm có 5 loại rủi ro × 2 dự báo nhưng chỉ tính một lần. Thiết bị chạy mỗi 5 phút, nhưng thời điểm đánh giá theo giờ tròn nên máy chủ chỉ giữ một lần mỗi giờ — có thể khác với nhật ký của thiết bị (đếm theo chu kỳ 5 phút).",
        "Lệnh điều khiển hiệu lực và số bị lớp trên từ chối chỉ đếm biện pháp của mỗi thời điểm một lần.",
        "Số lần xuất hiện mức rủi ro chỉ tính dự báo 3 giờ, không tính dự báo 1 giờ.",
        "Tỷ lệ chế độ khuyến nghị = số thời điểm ở chế độ khuyến nghị ÷ số đánh giá.",
        "Tỷ lệ nhận đánh giá = số giờ có đánh giá ÷ tổng số giờ của tháng. Tháng đang diễn ra thì chia cho số giờ đến hiện tại.",
        "Nếu thiết bị mất kết nối quá 7 ngày, các đánh giá trong khoảng đó sẽ không lên máy chủ.",
      ],
    },
  },
  id: {
    title: "Risiko cuaca lahan terbuka",
    subtitle: "{{name}} · prakiraan 1 jam dan 3 jam",
    risk: {
      heat_dry: "Panas & kering", rain_wet: "Hujan & tergenang", disease: "Rawan penyakit", frost: "Dingin & embun beku", compound: "Risiko gabungan",
    },
    level: ["Normal", "Waspada", "Peringatan", "Darurat"],
    headline: {
      frost: ["", "Malam ini mungkin ada embun beku", "Malam ini ada embun beku", "Embun beku sedang terbentuk"],
      heat_dry: ["", "Siang ini mungkin terjadi stres panas dan kering", "Siang ini terjadi stres panas dan kering", "Kerusakan akibat panas dan kering segera terjadi"],
      rain_wet: ["", "Hujan dapat menggenangi lahan", "Hujan akan menggenangi lahan", "Lahan tergenang — segera buang air"],
      disease: ["", "Cuaca mulai rawan penyakit", "Cuaca sangat rawan penyakit", "Kondisi puncak penyebaran penyakit"],
      compound: ["", "Dua risiko dapat bertumpuk", "Dua risiko sedang bertumpuk", "Risiko bertumpuk — segera bertindak"],
    },
    allClear: "Tidak ada yang perlu dilakukan sekarang",
    allClearWhen: "Tidak ada risiko dalam 3 jam ke depan",
    whenAt: "sekitar {{time}}",
    whenWithin: "dalam {{h}} jam",
    evidence: "Alasan",
    gridHeading: "Prakiraan per risiko",
    horizon1: "1 jam",
    horizon3: "3 jam",
    noJudgement: "—",
    todoHeading: "Yang perlu dilakukan",
    autoHandled: "Sedang ditangani otomatis",
    byHand: "Manual",
    rejectedBy: "Ditunda · {{by}}",
    action: {
      coverDeploy: { what: "Tutup dengan plastik atau kain nonwoven", why: "Tutup saat matahari terbenam, buka saat terbit" },
      coverPrepare: { what: "Siapkan penutup untuk setelah gelap", why: "Menutup di siang hari mengurangi sinar matahari" },
      noNightIrrigation: { what: "Jangan menyiram malam atau subuh", why: "Air membuat pembekuan lebih parah" },
      stopIrrigation: { what: "Hentikan penyiraman", why: "Tanah sudah terlalu basah" },
      irrigate: { what: "Siram lahan", why: "Tanah kering membuat akar kering" },
      mistOff: { what: "Matikan pengabutan", why: "Daun basah menyebarkan penyakit" },
      shadeDeploy: { what: "Pasang jaring peneduh", why: "Hanya saat terpanas, maksimal 2 jam" },
      shadeRetract: { what: "Gulung jaring peneduh dan penutup", why: "Robek karena angin atau waktunya habis" },
      noDeploy: { what: "Jangan pasang jaring peneduh atau penutup", why: "Angin kencang" },
      frostCheck: { what: "Periksa ujung daun besok pagi", why: "Foto bagian yang membeku" },
      drainage: { what: "Buka alur dan saluran drainase", why: "Air menggenang merusak akar" },
      sprayPrep: { what: "Siapkan penyemprotan", why: "Embun bulu dan hawar daun mudah menyebar" },
      machineHalt: { what: "Mesin berhenti — periksa di lokasi", why: "Pengaman terpicu" },
      offline: { what: "Koneksi putus — pengendali berjalan sendiri", why: "Catatan diunggah setelah pulih" },
    },
    env: {
      t_air: "Suhu udara", canopy_temp: "Suhu tajuk", rh: "Kelembapan", leaf_wetness: "Daun basah", solar_w: "Sinar matahari",
      rain: "Hujan", soil_moisture: "Kelembapan tanah", soil_index: "Kelembapan tanah", wind_speed: "Angin",
    },
    estimated: "perkiraan",
    envHeading: "Cuaca saat ini",
    details: "Rincian",
    confidence: "Keyakinan",
    modelVersion: "Model",
    judgedAt: "Waktu penilaian",
    alertLabel: "Lahan · {{risk}}",
    empty: "Belum ada penilaian",
    links: { heading: "Catatan lahan", cases: "Kasus risiko", report: "Laporan bulanan" },
    shared: {
      bedSelectAria: "Pilih bedeng lahan terbuka",
      noFieldBedsTitle: "Tidak ada bedeng lahan terbuka",
      noFieldBedsMsg: "Layar ini hanya untuk bedeng bertipe lahan terbuka.",
      backToMonitoring: "Kembali ke pemantauan",
    },
    cases: {
      title: "Kasus risiko",
      subtitle: "Penilaian tingkat waspada ke atas dikelompokkan per kasus",
      ranges: ["7 hari", "30 hari", "90 hari", "1 tahun"],
      rangeAria: "Periode",
      riskFilterAria: "Jenis risiko",
      allRisks: "Semua",
      exportCsv: "Ekspor CSV",
      count: "{{n}} kasus",
      peak: "Tingkat tertinggi",
      durationHours: "{{h}} jam",
      durationUnder1: "kurang dari 1 jam",
      judged: "{{n}} penilaian",
      ongoing: "Berlangsung",
      openStart: "Mungkin dimulai sebelum periode ini",
      peakAt: "Waktu puncak",
      confidence: "Keyakinan terendah / rata-rata",
      expectedOnset: "Perkiraan waktu terjadi",
      envAtPeak: "Cuaca saat puncak",
      actionsNote: "Ini semua tindakan pada waktu-waktu tersebut, tidak dapat dipisah per jenis risiko.",
      executed: "Dijalankan",
      advisory: "Disarankan",
      rejected: "Ditolak",
      noActions: "Tidak ada",
      emptyNoDataTitle: "Belum ada penilaian yang diterima",
      emptyNoDataMsg: "Kasus akan muncul di sini setelah perangkat mulai mengunggah penilaian.",
      emptyNoCasesTitle: "Tidak ada kasus risiko pada periode ini",
      emptyNoCasesMsg: "Penilaian tetap diterima. Tidak ada yang mencapai tingkat waspada ke atas.",
      truncated: "Penilaian terlalu banyak — hanya bagian awal yang dibaca, jadi daftar di bawah belum lengkap. Pilih periode yang lebih pendek.",
      howTitle: "Cara mengelompokkan kasus",
      how: [
        "Satu kasus adalah rangkaian penilaian tingkat waspada ke atas untuk satu jenis risiko pada satu bedeng. Tingkat pada satu waktu adalah yang lebih tinggi antara prakiraan 1 jam dan 3 jam.",
        "Setelah risiko reda, masa tenang yang ditentukan harus terlampaui (panas & kering 6 jam, penyakit 4 jam, lainnya 12 jam) sebelum risiko berikutnya dihitung sebagai kasus baru.",
        "Server tidak dapat membedakan “normal” dari “tidak ada yang diterima”. Waktu saat perangkat terputus dihitung sebagai tenang.",
        "Tindakan adalah semua tindakan pada waktu penilaian di dalam kasus.",
        "Jumlah penilaian dihitung per waktu penilaian yang diterima server.",
      ],
    },
    report: {
      title: "Laporan bulanan",
      subtitle: "Penilaian yang diterima server, dihitung per bulan",
      monthAria: "Pilih bulan",
      source: "Berdasarkan penilaian yang diterima server",
      received: "Diterima",
      devices: "{{n}} perangkat",
      inProgress: "Sedang dihitung (bulan ini)",
      cycles: "Jumlah penilaian",
      cyclesSub: "Per waktu penilaian · diterima server",
      executed: "Perintah kendali efektif",
      executedSub: "Tindakan yang tergolong dijalankan",
      rejected: "Ditolak lapisan atas",
      rejectedSub: "Diblokir aturan keselamatan atau lapangan",
      advisoryRate: "Porsi mode saran",
      tagDerived: "Nilai turunan",
      tagMixed: "Sebagian turunan",
      derivedNote: "Porsi mode saran adalah nilai turunan. Bulan ini tidak ada catatan mode operasi, jadi satu waktu penilaian dihitung sebagai mode saran bila ada risiko tingkat waspada ke atas pada prakiraan 3 jam dengan keyakinan di bawah 0,70. Waktu henti aman dan operasi mandiri lokal tidak dapat dikecualikan.",
      mixedNote: "Sebagian porsi mode saran adalah nilai turunan. Waktu yang memiliki catatan mode operasi mengikuti catatan; sisanya memakai keyakinan di bawah 0,70.",
      uptime: "Ketersediaan penerimaan penilaian",
      uptimeNote: "Ketersediaan penerimaan penilaian adalah porsi jam saat server menerima penilaian. Ini bukan tingkat pengumpulan dan penyimpanan (98%) dalam rencana proyek — angka itu dihitung terpisah di perangkat.",
      ofCycles: "{{n}} dari {{total}}",
      ofHours: "{{n}} dari {{total}} jam",
      riskTableTitle: "Kemunculan tingkat risiko",
      riskTableNote: "Jumlah waktu penilaian pada tingkat waspada ke atas dalam prakiraan 3 jam.",
      noDataTitle: "Tidak ada penilaian yang diterima pada {{month}}",
      noDataMsg: "Server tidak menerima penilaian bulan ini, jadi tidak ada angka untuk ditampilkan. Mungkin hanya ada di catatan perangkat.",
      notReadyTitle: "Laporan bulanan belum disiapkan",
      notReadyMsg: "Layar ini terbuka setelah administrator menjalankan berkas di bawah ini di Supabase SQL Editor.",
      howTitle: "Cara menghitung angka",
      how: [
        "Bulan dipotong menurut waktu Korea (dari pukul 00.00 tanggal 1 hingga sebelum pukul 00.00 tanggal 1 bulan berikutnya).",
        "Penilaian dihitung per waktu penilaian. Satu waktu berisi 5 risiko × 2 prakiraan tetapi dihitung sekali. Perangkat berjalan tiap 5 menit, namun waktu penilaian tepat per jam sehingga server menyimpan satu per jam — bisa berbeda dari catatan perangkat yang menghitung siklus 5 menit.",
        "Perintah kendali efektif dan penolakan lapisan atas menghitung tindakan tiap waktu penilaian satu kali.",
        "Kemunculan tingkat risiko hanya menghitung prakiraan 3 jam, bukan 1 jam.",
        "Porsi mode saran = waktu penilaian dalam mode saran ÷ jumlah penilaian.",
        "Ketersediaan penerimaan penilaian = jam yang memiliki penilaian ÷ jumlah jam dalam bulan. Untuk bulan berjalan, jam hingga saat ini.",
        "Jika perangkat terputus lebih dari 7 hari, penilaian pada rentang itu tidak akan sampai ke server.",
      ],
    },
  },
}
