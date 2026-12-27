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

/** 조치 농가 말 키 — plain.js 의 PLAIN_ACTION 과 같은 집합(매칭 순서는 여기가 아니라 표가 정한다). 정규식 매칭은
 *  components/agri/openfield/field-action-plain.ts 가 맡고, 문구는 여기 사전이 맡는다. */
export const FIELD_ACTION_KEYS = [
  "coverDeploy", "coverPrepare", "noNightIrrigation", "stopIrrigation", "irrigate", "mistOff",
  "shadeDeploy", "shadeRetract", "noDeploy", "frostCheck", "drainage", "sprayPrep", "machineHalt", "offline",
  "compoundNotice",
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
    settings: string
  }
  /** 세 화면이 함께 쓰는 문구. */
  shared: {
    bedSelectAria: string
    noFieldBedsTitle: string
    noFieldBedsMsg: string
    backToMonitoring: string
  }
  /** 위험 사례 조회(/farm365/field/cases). */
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
  /** 월간 리포트(/farm365/field/report). */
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
  /** 노지 설정(/farm365/field/settings). 바꿀 수 있는 값은 신뢰도 기준·운영 모드 둘뿐이다. */
  settings: {
    title: string
    subtitle: string
    editableTitle: string
    confidenceLabel: string
    confidenceHelp: string
    /** 고를 수 있는 범위와 올리기·내리기의 뜻. */
    confidenceRange: string
    modeLabel: string
    modeAuto: string
    modeAutoHelp: string
    modeAdvisory: string
    modeAdvisoryHelp: string
    save: string
    saving: string
    noChanges: string
    confirmTitle: string
    confirmNote: string
    /** 신뢰도 기준을 **내릴 때만** 확인 창에 보이는 경고 — 자동 실행이 늘어난다. */
    confirmLowerNote: string
    confirm: string
    cancel: string
    saved: string
    saveFailed: string
    viewerNote: string
    applyTitle: string
    /** `{{time}}`. */
    applyApplied: string
    /** `{{saved}}` · `{{applied}}`. */
    applyPending: string
    applyNever: string
    applyNeverHelp: string
    effectiveNow: string
    /** 장비가 보고한 기준이 저장한 값보다 높을 때 — 현장 화면 설정이 더 높아 그 값으로 돈다. `{{value}}`. */
    effectiveHigherNote: string
    lastReport: string
    lockedTitle: string
    lockedWhy: string
    l0Title: string
    l0: string[]
    l1Title: string
    l1: string[]
    installedTitle: string
    installedAll: string
    installedWhy: string
    elsewhereTitle: string
    elsewhere: { what: string; where: string }[]
    historyTitle: string
    historyEmpty: string
    colWhen: string
    colWho: string
    colWhat: string
    colChange: string
    colVersion: string
    unknownUser: string
    notReadyTitle: string
    notReadyMsg: string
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
      noDeploy: { what: "차광막·비닐 펴지 말기", why: "돌풍이 붑니다 — 펴면 찢어지거나 날아갑니다" },
      frostCheck: { what: "내일 아침 잎 끝 살펴보기", why: "언 자리가 있으면 사진을 남겨 주세요" },
      drainage: { what: "고랑·배수로 터 주기", why: "물이 고이면 뿌리가 상합니다" },
      sprayPrep: { what: "약 칠 준비", why: "노균병·잎마름병이 번지기 쉽습니다" },
      machineHalt: { what: "기계 멈춤 — 현장 확인 필요", why: "안전장치가 걸렸습니다" },
      offline: { what: "통신 끊김 — 제어기가 혼자 돌고 있음", why: "복구되면 기록이 올라갑니다" },
      compoundNotice: { what: "약 칠 준비 · 배수로 확인 · 밤에 덮을 준비", why: "위험이 겹쳤습니다 — 셋을 함께 챙겨 주세요" },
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
    links: { heading: "노지 기록", cases: "위험 사례", report: "월간 리포트", settings: "노지 설정" },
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
        "유효 제어명령은 장비 현장 화면 월간 리포트의 '장치 제어명령'(목표 60회)과 다른 숫자입니다. 여기서는 밤새 이어진 명령도 판단 시각(1시간)마다 세고 알림도 넣습니다. 현장 화면은 새로 내린 명령만 한 번 세고 알림은 뺍니다 — 목표 60회는 현장 화면의 숫자로 봅니다.",
        "위험등급 발생은 3시간 전망만 셉니다. 1시간 전망은 세지 않습니다.",
        "권고모드 비율은 권고모드였던 판단 시각 ÷ 판단 건수입니다.",
        "판단 수신 가동률은 판단이 수신된 시간 칸 수 ÷ 그 달의 전체 시간 수입니다. 진행 중인 달은 지금까지의 시간으로 나눕니다.",
        "장비가 7일 넘게 끊기면 그 구간의 판단은 서버에 올라오지 않습니다.",
      ],
    },
    settings: {
      title: "노지 설정",
      subtitle: "판단 신뢰도 기준과 운영 모드",
      editableTitle: "바꿀 수 있는 값",
      confidenceLabel: "신뢰도 기준",
      confidenceHelp: "판단 신뢰도가 이 값보다 낮으면 자동으로 실행하지 않고 농가 승인을 기다립니다.",
      confidenceRange: "0.70부터 0.95까지 고를 수 있습니다. 올리면 자동으로 실행되는 조치가 줄고, 내리면 늘어납니다.",
      modeLabel: "운영 모드",
      modeAuto: "자동",
      modeAutoHelp: "신뢰도가 기준 이상이면 AI 조치를 자동으로 실행합니다.",
      modeAdvisory: "권고 고정",
      modeAdvisoryHelp: "AI 조치를 모두 농가 승인 뒤에 실행합니다. 안전장치와 현장 즉응규칙은 그대로 작동합니다.",
      save: "저장",
      saving: "저장 중…",
      noChanges: "바뀐 것이 없습니다",
      confirmTitle: "이대로 바꿀까요?",
      confirmNote: "장비는 다음 판단 주기(5분 이내)에 새 값을 가져갑니다.",
      confirmLowerNote: "기준을 내리면 자동으로 실행되는 조치가 늘어납니다. 지금까지 농가 승인을 기다리던 조치 가운데 일부가 승인 없이 바로 실행됩니다.",
      confirm: "바꾸기",
      cancel: "취소",
      saved: "저장했습니다. 장비가 가져가면 적용 상태가 바뀝니다.",
      saveFailed: "저장하지 못했습니다",
      viewerNote: "열람 계정은 읽기만 할 수 있습니다. 설정은 농장 소유자가 바꿉니다.",
      applyTitle: "장비 적용 상태",
      applyApplied: "장비 적용됨 · {{time}}",
      applyPending: "장비가 아직 가져가지 않음 (저장 버전 {{saved}}, 적용 버전 {{applied}})",
      applyNever: "장비가 설정 동기화를 쓰지 않음 (적용 보고 없음)",
      applyNeverHelp: "장비에 설정 동기화가 배포되기 전에는 여기서 저장해도 장비에 적용되지 않습니다. 장비는 기본값(신뢰도 기준 0.70 · 자동)으로 돕니다.",
      effectiveNow: "장비가 지금 쓰는 값",
      effectiveHigherNote: "장비 현장 화면에서 정한 기준({{value}})이 더 높아 그 값으로 돕니다. 장비는 두 값 중 더 높은 쪽을 씁니다 — 여기서 낮춘 값은 현장 설정을 낮추기 전에는 쓰이지 않습니다.",
      lastReport: "마지막 보고",
      lockedTitle: "여기서 바꿀 수 없는 것",
      lockedWhy: "아래 규칙은 화면 설정으로 끄거나 바꿀 수 없습니다. 권고 고정이어도, 통신이 끊겨도 그대로 작동합니다.",
      l0Title: "하드웨어 안전 (L0)",
      l0: [
        "비상정지 접점이 열리면 모든 구동부의 전원을 끊습니다.",
        "정격 전류의 1.3배가 3초 넘게 흐르면 그 구동부를 멈추고 경보를 냅니다.",
      ],
      l1Title: "현장 즉응규칙 (L1)",
      l1: [
        "돌풍 7 m/s 이상 — 차광막·피복을 펴지 않습니다.",
        "돌풍 9 m/s 이상 — 차광막·피복을 바로 걷습니다(5분 이내).",
        "돌풍 14 m/s 이상 — 경보를 내고 구동을 잠급니다. 현장 확인 뒤 손으로 풉니다.",
        "비가 감지되면 — 관수·살수를 바로 멈추고 차광막을 걷습니다.",
        "토양수분이 농가 상한을 넘으면 — 관수를 금지합니다.",
        "살수 중 풍속이 4 m/s 를 넘으면 — 살수를 바로 멈춥니다.",
        "서버 응답이 3분 동안 없으면 — 제어기가 혼자 돕니다.",
      ],
      installedTitle: "설치된 구동부 (장비 보고값)",
      installedAll: "장비 설정에 적지 않음 — 전부 설치된 것으로 봅니다",
      installedWhy: "장비의 설정 파일(edge.installed_devices)에서 바꿉니다. 없는 장치를 '설치'로 바꾸면 실행되지 않은 명령이 실행으로 기록되므로, 현장 확인이 필요한 값입니다.",
      elsewhereTitle: "다른 곳에서 바꾸는 것",
      elsewhere: [
        { what: "판정 기준값", where: "화면에 없습니다. 학습 정답을 만드는 기준이라 값을 바꿔도 모델을 다시 학습하기 전에는 판단이 달라지지 않습니다." },
        { what: "장치 배치", where: "장비 화면의 [설정] → [무선 센서]에서 등록하고 뺍니다." },
        { what: "교정 이력", where: "이 화면에 없습니다. 현장 보정 결과가 서버에 올라오지 않습니다." },
      ],
      historyTitle: "변경 이력",
      historyEmpty: "아직 바꾼 적이 없습니다",
      colWhen: "언제",
      colWho: "누가",
      colWhat: "무엇을",
      colChange: "이전 → 새 값",
      colVersion: "버전",
      unknownUser: "알 수 없음",
      notReadyTitle: "노지 설정이 아직 준비되지 않았습니다",
      notReadyMsg: "관리자가 Supabase SQL Editor 에서 아래 파일을 실행하면 이 화면이 열립니다. 그때까지 장비는 기본값(신뢰도 기준 0.70 · 자동)으로 돕니다.",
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
      noDeploy: { what: "Do not unroll shade nets or covers", why: "Gusty wind — they can tear or blow away" },
      frostCheck: { what: "Check leaf tips tomorrow morning", why: "Photograph any frozen spots" },
      drainage: { what: "Open furrows and drains", why: "Standing water rots roots" },
      sprayPrep: { what: "Prepare to spray", why: "Downy mildew and leaf blight spread easily" },
      machineHalt: { what: "Equipment stopped — check on site", why: "A safety interlock tripped" },
      offline: { what: "Link down — controller running alone", why: "Records upload once restored" },
      compoundNotice: { what: "Prepare to spray · check drains · get covers ready for tonight", why: "Risks are overlapping — do all three" },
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
    links: { heading: "Field records", cases: "Risk cases", report: "Monthly report", settings: "Field settings" },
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
        "Effective control commands is not the same number as “device control commands” (target 60) in the on-site panel's monthly report. Here a command that stays on overnight is counted at every judgement time (hourly) and notifications are included. The on-site panel counts only newly issued commands once and leaves notifications out — the 60-command target is judged on the on-site figure.",
        "Risk levels raised count the 3 h outlook only, not the 1 h outlook.",
        "Advisory-mode share is advisory judgement times ÷ judgements.",
        "Judgement reception uptime is hours with a judgement ÷ hours in the month. For a month in progress, hours so far.",
        "If the device is offline for more than 7 days, judgements from that stretch never reach the server.",
      ],
    },
    settings: {
      title: "Field settings",
      subtitle: "Confidence threshold and operating mode",
      editableTitle: "What you can change",
      confidenceLabel: "Confidence threshold",
      confidenceHelp: "When a judgement's confidence is below this value, actions wait for the farmer's approval instead of running automatically.",
      confidenceRange: "You can choose from 0.70 to 0.95. Raising it means fewer actions run automatically; lowering it means more.",
      modeLabel: "Operating mode",
      modeAuto: "Automatic",
      modeAutoHelp: "AI actions run automatically when confidence is at or above the threshold.",
      modeAdvisory: "Advisory only",
      modeAdvisoryHelp: "Every AI action waits for the farmer's approval. Safety devices and on-site reflex rules keep working.",
      save: "Save",
      saving: "Saving…",
      noChanges: "Nothing has changed",
      confirmTitle: "Apply these changes?",
      confirmNote: "The device picks up the new values on its next judgement cycle (within 5 minutes).",
      confirmLowerNote: "Lowering the threshold means more actions run automatically. Some actions that have been waiting for the farmer's approval will run straight away without it.",
      confirm: "Apply",
      cancel: "Cancel",
      saved: "Saved. The applied status changes once the device picks it up.",
      saveFailed: "Could not save",
      viewerNote: "Viewer accounts are read-only. Settings are changed by the farm owner.",
      applyTitle: "Device status",
      applyApplied: "Applied on device · {{time}}",
      applyPending: "Device has not picked it up yet (saved version {{saved}}, applied version {{applied}})",
      applyNever: "Device is not using settings sync (no report received)",
      applyNeverHelp: "Until settings sync is deployed on the device, saving here does not reach it. The device runs on defaults (threshold 0.70, automatic).",
      effectiveNow: "Values the device is using now",
      effectiveHigherNote: "The threshold set on the device's on-site panel ({{value}}) is higher, so the device runs on that. It uses the higher of the two — a lower value saved here is not used until the on-site setting is lowered.",
      lastReport: "Last report",
      lockedTitle: "What cannot be changed here",
      lockedWhy: "The rules below cannot be switched off or changed from this screen. They keep working in advisory-only mode and when the link is down.",
      l0Title: "Hardware safety (L0)",
      l0: [
        "When the emergency-stop contact opens, power to all actuators is cut.",
        "When current exceeds 1.3× the rating for more than 3 seconds, that actuator stops and an alarm is raised.",
      ],
      l1Title: "On-site reflex rules (L1)",
      l1: [
        "Gusts of 7 m/s or more — shade nets and covers are not deployed.",
        "Gusts of 9 m/s or more — shade nets and covers are retracted at once (within 5 minutes).",
        "Gusts of 14 m/s or more — alarm and actuator lock, released by hand after an on-site check.",
        "Rain detected — irrigation and misting stop at once and the shade net is retracted.",
        "Soil moisture above the farm's limit — irrigation is forbidden.",
        "Wind above 4 m/s while misting — misting stops at once.",
        "No server response for 3 minutes — the controller runs on its own.",
      ],
      installedTitle: "Installed actuators (reported by the device)",
      installedAll: "Not listed in the device config — all are treated as installed",
      installedWhy: "Changed in the device's config file (edge.installed_devices). Marking a missing actuator as installed would record commands as executed when nothing ran, so it needs an on-site check.",
      elsewhereTitle: "Changed elsewhere",
      elsewhere: [
        { what: "Risk criteria", where: "Not on this screen. They define the training labels, so changing them does not change judgements until the model is retrained." },
        { what: "Sensor placement", where: "Registered and removed on the device screen under [Settings] → [Wireless sensors]." },
        { what: "Calibration history", where: "Not on this screen. Field calibration results are not uploaded to the server." },
      ],
      historyTitle: "Change history",
      historyEmpty: "No changes yet",
      colWhen: "When",
      colWho: "Who",
      colWhat: "What",
      colChange: "Old → new",
      colVersion: "Version",
      unknownUser: "Unknown",
      notReadyTitle: "Field settings are not set up yet",
      notReadyMsg: "This screen opens once an administrator runs the file below in the Supabase SQL Editor. Until then the device runs on defaults (threshold 0.70, automatic).",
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
      noDeploy: { what: "Không được kéo lưới che hay màng phủ", why: "Gió giật mạnh — kéo ra sẽ rách hoặc bị thổi bay" },
      frostCheck: { what: "Sáng mai kiểm tra chóp lá", why: "Có chỗ bị đông thì chụp ảnh lại" },
      drainage: { what: "Khơi rãnh và mương tiêu", why: "Nước đọng làm hỏng rễ" },
      sprayPrep: { what: "Chuẩn bị phun thuốc", why: "Bệnh sương mai, cháy lá dễ lan" },
      machineHalt: { what: "Máy dừng — cần kiểm tra tại chỗ", why: "Thiết bị an toàn đã ngắt" },
      offline: { what: "Mất kết nối — bộ điều khiển chạy độc lập", why: "Khôi phục xong sẽ tải lên bản ghi" },
      compoundNotice: { what: "Chuẩn bị phun thuốc · kiểm tra mương tiêu · chuẩn bị phủ ban đêm", why: "Các rủi ro đang chồng lên nhau — hãy làm cả ba việc" },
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
    links: { heading: "Hồ sơ ngoài đồng", cases: "Đợt rủi ro", report: "Báo cáo tháng", settings: "Cài đặt ngoài đồng" },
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
        "Lệnh điều khiển hiệu lực khác với “lệnh điều khiển thiết bị” (mục tiêu 60 lần) trong báo cáo tháng trên màn hình tại hiện trường. Ở đây, lệnh kéo dài suốt đêm được đếm ở mỗi thời điểm đánh giá (mỗi giờ) và tính cả thông báo. Màn hình tại hiện trường chỉ đếm một lần cho lệnh mới ban hành và không tính thông báo — mục tiêu 60 lần được xét theo con số tại hiện trường.",
        "Số lần xuất hiện mức rủi ro chỉ tính dự báo 3 giờ, không tính dự báo 1 giờ.",
        "Tỷ lệ chế độ khuyến nghị = số thời điểm ở chế độ khuyến nghị ÷ số đánh giá.",
        "Tỷ lệ nhận đánh giá = số giờ có đánh giá ÷ tổng số giờ của tháng. Tháng đang diễn ra thì chia cho số giờ đến hiện tại.",
        "Nếu thiết bị mất kết nối quá 7 ngày, các đánh giá trong khoảng đó sẽ không lên máy chủ.",
      ],
    },
    settings: {
      title: "Cài đặt ngoài đồng",
      subtitle: "Ngưỡng độ tin cậy và chế độ vận hành",
      editableTitle: "Những gì có thể thay đổi",
      confidenceLabel: "Ngưỡng độ tin cậy",
      confidenceHelp: "Khi độ tin cậy của đánh giá thấp hơn giá trị này, biện pháp sẽ chờ nông hộ phê duyệt thay vì tự động chạy.",
      confidenceRange: "Có thể chọn từ 0,70 đến 0,95. Tăng lên thì ít biện pháp tự động chạy hơn; giảm xuống thì nhiều hơn.",
      modeLabel: "Chế độ vận hành",
      modeAuto: "Tự động",
      modeAutoHelp: "Biện pháp AI tự động chạy khi độ tin cậy đạt ngưỡng trở lên.",
      modeAdvisory: "Chỉ khuyến nghị",
      modeAdvisoryHelp: "Mọi biện pháp AI đều chờ nông hộ phê duyệt. Thiết bị an toàn và quy tắc phản ứng tại chỗ vẫn hoạt động.",
      save: "Lưu",
      saving: "Đang lưu…",
      noChanges: "Không có gì thay đổi",
      confirmTitle: "Áp dụng các thay đổi này?",
      confirmNote: "Thiết bị sẽ lấy giá trị mới ở chu kỳ đánh giá kế tiếp (trong vòng 5 phút).",
      confirmLowerNote: "Giảm ngưỡng thì nhiều biện pháp sẽ tự động chạy hơn. Một số biện pháp trước đây chờ nông hộ phê duyệt sẽ chạy ngay mà không cần phê duyệt.",
      confirm: "Áp dụng",
      cancel: "Hủy",
      saved: "Đã lưu. Trạng thái áp dụng sẽ đổi khi thiết bị lấy về.",
      saveFailed: "Không lưu được",
      viewerNote: "Tài khoản xem chỉ được đọc. Cài đặt do chủ trang trại thay đổi.",
      applyTitle: "Trạng thái trên thiết bị",
      applyApplied: "Thiết bị đã áp dụng · {{time}}",
      applyPending: "Thiết bị chưa lấy về (phiên bản đã lưu {{saved}}, phiên bản đang áp dụng {{applied}})",
      applyNever: "Thiết bị không dùng đồng bộ cài đặt (chưa có báo cáo)",
      applyNeverHelp: "Trước khi triển khai đồng bộ cài đặt lên thiết bị, lưu ở đây sẽ không tới được thiết bị. Thiết bị chạy với mặc định (ngưỡng 0,70, tự động).",
      effectiveNow: "Giá trị thiết bị đang dùng",
      effectiveHigherNote: "Ngưỡng đặt trên màn hình tại hiện trường của thiết bị ({{value}}) cao hơn nên thiết bị chạy theo giá trị đó. Thiết bị dùng giá trị cao hơn trong hai giá trị — giá trị thấp hơn lưu ở đây chưa được dùng cho đến khi hạ cài đặt tại hiện trường.",
      lastReport: "Báo cáo gần nhất",
      lockedTitle: "Những gì không thể thay đổi ở đây",
      lockedWhy: "Các quy tắc dưới đây không thể tắt hay thay đổi từ màn hình này. Chúng vẫn hoạt động ở chế độ chỉ khuyến nghị và khi mất kết nối.",
      l0Title: "An toàn phần cứng (L0)",
      l0: [
        "Khi tiếp điểm dừng khẩn cấp mở, nguồn của mọi cơ cấu chấp hành bị cắt.",
        "Khi dòng điện vượt 1,3 lần định mức quá 3 giây, cơ cấu đó dừng và báo động.",
      ],
      l1Title: "Quy tắc phản ứng tại chỗ (L1)",
      l1: [
        "Gió giật từ 7 m/s — không kéo lưới che và màng phủ.",
        "Gió giật từ 9 m/s — thu lưới che và màng phủ ngay (trong 5 phút).",
        "Gió giật từ 14 m/s — báo động và khóa cơ cấu, mở khóa bằng tay sau khi kiểm tra tại chỗ.",
        "Phát hiện mưa — dừng tưới và phun sương ngay, thu lưới che.",
        "Ẩm đất vượt giới hạn của trang trại — cấm tưới.",
        "Gió trên 4 m/s khi đang phun sương — dừng phun ngay.",
        "Máy chủ không phản hồi trong 3 phút — bộ điều khiển chạy độc lập.",
      ],
      installedTitle: "Cơ cấu chấp hành đã lắp (thiết bị báo cáo)",
      installedAll: "Không ghi trong cấu hình thiết bị — coi như đã lắp tất cả",
      installedWhy: "Thay đổi trong tệp cấu hình của thiết bị (edge.installed_devices). Nếu đánh dấu cơ cấu chưa có là đã lắp, lệnh chưa chạy sẽ bị ghi là đã chạy, nên cần kiểm tra tại chỗ.",
      elsewhereTitle: "Thay đổi ở nơi khác",
      elsewhere: [
        { what: "Tiêu chí đánh giá", where: "Không có trên màn hình. Đây là tiêu chí tạo nhãn huấn luyện, nên thay đổi cũng không làm đánh giá khác đi cho tới khi huấn luyện lại mô hình." },
        { what: "Bố trí thiết bị", where: "Đăng ký và gỡ trên màn hình thiết bị, mục [Cài đặt] → [Cảm biến không dây]." },
        { what: "Lịch sử hiệu chuẩn", where: "Không có trên màn hình này. Kết quả hiệu chỉnh tại hiện trường không được tải lên máy chủ." },
      ],
      historyTitle: "Lịch sử thay đổi",
      historyEmpty: "Chưa có thay đổi nào",
      colWhen: "Khi nào",
      colWho: "Ai",
      colWhat: "Mục",
      colChange: "Cũ → mới",
      colVersion: "Phiên bản",
      unknownUser: "Không rõ",
      notReadyTitle: "Cài đặt ngoài đồng chưa được thiết lập",
      notReadyMsg: "Màn hình này sẽ mở khi quản trị viên chạy tệp dưới đây trong Supabase SQL Editor. Cho tới lúc đó thiết bị chạy với mặc định (ngưỡng 0,70, tự động).",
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
      noDeploy: { what: "Jangan bentangkan jaring peneduh atau penutup", why: "Angin kencang — bisa robek atau terbang" },
      frostCheck: { what: "Periksa ujung daun besok pagi", why: "Foto bagian yang membeku" },
      drainage: { what: "Buka alur dan saluran drainase", why: "Air menggenang merusak akar" },
      sprayPrep: { what: "Siapkan penyemprotan", why: "Embun bulu dan hawar daun mudah menyebar" },
      machineHalt: { what: "Mesin berhenti — periksa di lokasi", why: "Pengaman terpicu" },
      offline: { what: "Koneksi putus — pengendali berjalan sendiri", why: "Catatan diunggah setelah pulih" },
      compoundNotice: { what: "Siapkan penyemprotan · periksa drainase · siapkan penutup untuk malam", why: "Risiko bertumpuk — lakukan ketiganya" },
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
    links: { heading: "Catatan lahan", cases: "Kasus risiko", report: "Laporan bulanan", settings: "Pengaturan lahan" },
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
        "Perintah kendali efektif berbeda dengan “perintah kendali perangkat” (target 60 kali) pada laporan bulanan di panel lapangan. Di sini, perintah yang berlangsung semalaman dihitung pada setiap waktu penilaian (per jam) dan notifikasi ikut dihitung. Panel lapangan hanya menghitung perintah yang baru dikeluarkan satu kali dan tidak menghitung notifikasi — target 60 kali dinilai dari angka panel lapangan.",
        "Kemunculan tingkat risiko hanya menghitung prakiraan 3 jam, bukan 1 jam.",
        "Porsi mode saran = waktu penilaian dalam mode saran ÷ jumlah penilaian.",
        "Ketersediaan penerimaan penilaian = jam yang memiliki penilaian ÷ jumlah jam dalam bulan. Untuk bulan berjalan, jam hingga saat ini.",
        "Jika perangkat terputus lebih dari 7 hari, penilaian pada rentang itu tidak akan sampai ke server.",
      ],
    },
    settings: {
      title: "Pengaturan lahan",
      subtitle: "Ambang keyakinan dan mode operasi",
      editableTitle: "Yang dapat diubah",
      confidenceLabel: "Ambang keyakinan",
      confidenceHelp: "Jika keyakinan penilaian di bawah nilai ini, tindakan menunggu persetujuan petani dan tidak dijalankan otomatis.",
      confidenceRange: "Dapat dipilih dari 0,70 sampai 0,95. Menaikkannya berarti lebih sedikit tindakan yang berjalan otomatis; menurunkannya berarti lebih banyak.",
      modeLabel: "Mode operasi",
      modeAuto: "Otomatis",
      modeAutoHelp: "Tindakan AI dijalankan otomatis bila keyakinan mencapai ambang atau lebih.",
      modeAdvisory: "Hanya saran",
      modeAdvisoryHelp: "Semua tindakan AI menunggu persetujuan petani. Pengaman dan aturan refleks lapangan tetap bekerja.",
      save: "Simpan",
      saving: "Menyimpan…",
      noChanges: "Tidak ada yang berubah",
      confirmTitle: "Terapkan perubahan ini?",
      confirmNote: "Perangkat mengambil nilai baru pada siklus penilaian berikutnya (dalam 5 menit).",
      confirmLowerNote: "Menurunkan ambang berarti lebih banyak tindakan berjalan otomatis. Sebagian tindakan yang selama ini menunggu persetujuan petani akan langsung dijalankan tanpa persetujuan.",
      confirm: "Terapkan",
      cancel: "Batal",
      saved: "Tersimpan. Status penerapan berubah setelah perangkat mengambilnya.",
      saveFailed: "Gagal menyimpan",
      viewerNote: "Akun peninjau hanya dapat membaca. Pengaturan diubah oleh pemilik lahan.",
      applyTitle: "Status di perangkat",
      applyApplied: "Diterapkan di perangkat · {{time}}",
      applyPending: "Perangkat belum mengambilnya (versi tersimpan {{saved}}, versi diterapkan {{applied}})",
      applyNever: "Perangkat tidak memakai sinkronisasi pengaturan (belum ada laporan)",
      applyNeverHelp: "Sebelum sinkronisasi pengaturan dipasang di perangkat, menyimpan di sini tidak sampai ke perangkat. Perangkat berjalan dengan bawaan (ambang 0,70, otomatis).",
      effectiveNow: "Nilai yang dipakai perangkat sekarang",
      effectiveHigherNote: "Ambang yang diatur di panel lapangan perangkat ({{value}}) lebih tinggi, jadi perangkat memakai nilai itu. Perangkat memakai yang lebih tinggi dari keduanya — nilai lebih rendah yang disimpan di sini tidak dipakai sampai pengaturan lapangan diturunkan.",
      lastReport: "Laporan terakhir",
      lockedTitle: "Yang tidak dapat diubah di sini",
      lockedWhy: "Aturan di bawah ini tidak dapat dimatikan atau diubah dari layar ini. Aturan tetap bekerja dalam mode hanya saran dan saat koneksi putus.",
      l0Title: "Keselamatan perangkat keras (L0)",
      l0: [
        "Saat kontak henti darurat terbuka, daya semua aktuator diputus.",
        "Saat arus melebihi 1,3× nilai nominal lebih dari 3 detik, aktuator itu berhenti dan alarm berbunyi.",
      ],
      l1Title: "Aturan refleks lapangan (L1)",
      l1: [
        "Embusan angin 7 m/s atau lebih — jaring peneduh dan penutup tidak dipasang.",
        "Embusan angin 9 m/s atau lebih — jaring peneduh dan penutup segera digulung (dalam 5 menit).",
        "Embusan angin 14 m/s atau lebih — alarm dan kunci aktuator, dibuka manual setelah pemeriksaan di lokasi.",
        "Hujan terdeteksi — penyiraman dan pengabutan segera berhenti dan jaring peneduh digulung.",
        "Kelembapan tanah di atas batas lahan — penyiraman dilarang.",
        "Angin di atas 4 m/s saat pengabutan — pengabutan segera berhenti.",
        "Server tidak merespons selama 3 menit — pengendali berjalan sendiri.",
      ],
      installedTitle: "Aktuator terpasang (dilaporkan perangkat)",
      installedAll: "Tidak tercantum di konfigurasi perangkat — semua dianggap terpasang",
      installedWhy: "Diubah di berkas konfigurasi perangkat (edge.installed_devices). Menandai aktuator yang tidak ada sebagai terpasang akan mencatat perintah sebagai dijalankan padahal tidak, jadi perlu pemeriksaan di lokasi.",
      elsewhereTitle: "Diubah di tempat lain",
      elsewhere: [
        { what: "Kriteria penilaian", where: "Tidak ada di layar. Ini kriteria pembuat label pelatihan, jadi mengubahnya tidak mengubah penilaian sampai model dilatih ulang." },
        { what: "Penempatan perangkat", where: "Didaftarkan dan dilepas di layar perangkat pada [Pengaturan] → [Sensor nirkabel]." },
        { what: "Riwayat kalibrasi", where: "Tidak ada di layar ini. Hasil kalibrasi lapangan tidak diunggah ke server." },
      ],
      historyTitle: "Riwayat perubahan",
      historyEmpty: "Belum ada perubahan",
      colWhen: "Kapan",
      colWho: "Siapa",
      colWhat: "Apa",
      colChange: "Lama → baru",
      colVersion: "Versi",
      unknownUser: "Tidak diketahui",
      notReadyTitle: "Pengaturan lahan belum disiapkan",
      notReadyMsg: "Layar ini terbuka setelah administrator menjalankan berkas di bawah ini di Supabase SQL Editor. Sampai saat itu perangkat berjalan dengan bawaan (ambang 0,70, otomatis).",
    },
  },
}
