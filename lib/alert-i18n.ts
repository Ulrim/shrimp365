// 알림 문구를 **볼 때** 번역한다.
//
// 왜 이렇게 하나
// --------------
// 알림(alerts)의 message 는 서버가 한국어로 지어 저장한다(lib/thresholds.ts · lib/power.ts ·
// lib/device-offline.ts · vision/app/services/alert_service.py). 저장할 때는 누가 어느 언어로
// 볼지 모른다 — 한 농장을 한국인 주인과 베트남·인도네시아 작업자가 같이 본다. 그래서 저장은
// 지금처럼 두고, 화면이 그릴 때 현재 언어로 **다시 짓는다**.
//
// 규칙
// ----
//  · **한국어는 저장된 message 를 그대로 돌려준다.** 다시 짓지 않는다 — 한국어 사용자의 화면은
//    이 파일이 생기기 전과 글자 하나 다르지 않다.
//  · 다른 언어는 저장된 문구가 **아는 모양일 때만** 다시 짓는다. 모양은 정규식으로 원문에서
//    읽는다(숫자는 원문에 찍힌 글자를 그대로 쓴다 — 다시 반올림하지 않는다).
//  · 모르는 항목·모르는 모양은 **원문을 그대로** 돌려준다. 틀린 번역보다 한국어 원문이 낫다.
//
// 서버 문구가 바뀌면 여기 정규식이 맞지 않게 되고, 그때는 조용히 원문(한국어)으로 돌아간다 —
// 틀린 말이 나가지는 않는다. scripts/check-alert-i18n.mjs 가 서버 함수가 실제로 만든 문구로
// "한국어 틀로 다시 지으면 원문과 같은가"를 확인하니, 문구를 바꾼 사람은 그 검사에서 걸린다.
//
// 이 파일은 순수 함수만 둔다(React 없음) — 검사 스크립트와 서버도 읽는다.
// 화면에서는 lib/use-alert-text.ts 의 훅으로 쓴다.
import { ko, en, vi, id, type Dict, type Locale } from "@/lib/i18n"
import { PARAM_LABELS, alertDisplayLabel, type FarmProfile } from "@/lib/thresholds"
import { wqParamLabel } from "@/lib/wq-labels"
import { agriCommon } from "@/lib/i18n/agri/common"
import { agriOpenfield, FIELD_ALERT_PREFIX, FIELD_RISK_TYPES } from "@/lib/i18n/agri/openfield"
import { powerDict } from "@/lib/i18n/power"
import { BREAKER_ALERT_PREFIX, type PowerType } from "@/lib/power"
import { OFFLINE_PARAMETER } from "@/lib/device-offline"
import type { FieldRiskType } from "@/types"

const DICTS: Record<Locale, Dict> = { ko, en, vi, id }

/** 번역에 필요한 칸만. `Alert`(types/index.ts)를 그대로 넘겨도 되고, message 만 있어도 된다
 *  (비전 실시간 경보·화면에서 판정한 이상징후처럼 알림 행이 아닌 것). */
export interface AlertLike {
  message: string
  parameter?: string | null
  value?: number | null
  threshold?: number | null
  /** 그 알림이 달린 수조의 농장 유형 — 이름표("수온" / "양액 온도")를 고를 때만 쓴다. */
  farm_type?: FarmProfile
}

const fill = (tpl: string, vars: Record<string, string | number>): string =>
  tpl.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole))

/** 수질 9항목: 저장 키(한국어 라벨) → 컬럼 키. lib/thresholds.ts PARAM_LABELS 를 뒤집은 것. */
const WQ_COLUMNS = ["temperature", "ph", "do_level", "salinity", "ammonia", "nitrite", "nitrate", "alkalinity", "turbidity"] as const
const COLUMN_BY_KO: Record<string, string> = Object.fromEntries(WQ_COLUMNS.map(col => [PARAM_LABELS[col], col]))

/** 농업에서 "수온"을 읽는 말 — lib/thresholds.ts AGRI_DISPLAY_LABELS 와 같은 글자. */
const AGRI_TEMP_KO = agriCommon.ko.param.temperature

/** 서버 문구 맨 앞의 항목 이름(한국어) → 현재 언어. 모르는 이름이면 null(= 번역하지 않는다). */
function itemLabel(koLabel: string, locale: Locale): string | null {
  if (koLabel === AGRI_TEMP_KO) return agriCommon[locale].param.temperature
  if (koLabel === "EC") return "EC"
  const col = COLUMN_BY_KO[koLabel]
  return col ? wqParamLabel(DICTS[locale], col) : null
}

/** "M월 D일" 의 M·D → 현재 언어의 짧은 날짜. Intl 에 기대지 않는다(환경마다 결과가 다르다). */
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
function monthDay(locale: Locale, month: number, day: number): string | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null
  if (locale === "ko") return `${month}월 ${day}일`
  if (locale === "en") return `${MONTHS_EN[month - 1]} ${day}`
  if (locale === "id") return `${day} ${MONTHS_ID[month - 1]}`
  return `${day}/${month}`   // vi — 일/월
}

/** 끊긴 시간. 서버는 늘 분으로 적는다("185분째"). 한국어 틀은 그 모양 그대로 두고(원문 재현),
 *  다른 언어는 길어지면 시간·일로 올려 읽기 쉽게 한다. */
function duration(a: Dict["alertText"], locale: Locale, minutes: number): string {
  if (locale === "ko" || minutes < 120) return fill(a.durMin, { n: minutes })
  if (minutes < 48 * 60) return fill(a.durHour, { n: Math.round(minutes / 60) })
  return fill(a.durDay, { n: Math.round(minutes / (24 * 60)) })
}

const NUM = "-?\\d+(?:\\.\\d+)?"

// ── 서버가 짓는 문구의 모양 ────────────────────────────────────────────────
// 각 정규식 위에 그 문구를 만드는 코드의 자리를 적어 둔다. 순서는 뜻이 없다 — 서로 겹치지 않는다.

// lib/thresholds.ts checkThresholds: `${label} ${value} — 위험 수준|주의 수준 (기준: ${threshold})`
const RE_THRESHOLD = new RegExp(`^(.+?) (${NUM}) — (위험 수준|주의 수준) \\(기준: (${NUM})\\)$`)
// lib/thresholds.ts checkRecipe
const RE_RECIPE_EC = new RegExp(`^EC (${NUM}) mS/cm — 목표 (${NUM})±(${NUM}) 이탈$`)
const RE_RECIPE_PH = new RegExp(`^pH (${NUM}) — 목표 (${NUM})±(${NUM}) 이탈$`)
// lib/thresholds.ts parseTrendAlerts(장비가 보낸 추세): `${label} ${value} — 급변|연속 악화|평소 범위 이탈 감지 (기준 이탈 전)`
const RE_TREND = new RegExp(`^(.+?) (${NUM}) — (급변|연속 악화|평소 범위 이탈) 감지 \\(기준 이탈 전\\)$`)
// lib/thresholds.ts checkMissingInput
const RE_MISSING = /^(.*) — (\d+)일째 수질 기록이 없습니다 \(마지막 기록 (\d+)월 (\d+)일\)\. 측정값을 입력하거나 센서 상태를 확인하세요\.$/
const RE_MISSING_NEVER = /^(.*) — 등록 후 (\d+)일 동안 수질 기록이 한 번도 없습니다\. 첫 측정값을 입력하세요\.$/
// lib/power.ts breakerAlerts
const RE_BREAKER = /^(.+) 회로 차단기 (-?\d+)℃ — (과열, 부하를 줄이고 즉시 점검|온도 높음, 부하·단자 조임 점검) \((.+)\)$/
// lib/device-offline.ts offlineAlertMessage
const RE_OFFLINE = /^(.+) 수신이 (\d+)분째 끊겼습니다 — 장비 전원과 인터넷을 확인하세요$/
const OFFLINE_NAME_FALLBACK_KO = "센서 기기"
// vision/app/services/alert_service.py
const RE_VISION_LOW = /^\[임계값 경보\] (.*): 개체수 (-?\d+)마리가 설정 임계값 (\d+)마리 미만입니다\.$/
const RE_VISION_DROP = /^\[개체수 급감\] (.*): 최근 (\d+)분 평균 (\d+)마리 대비 (-?\d+)마리로 (\d+)% 감소했습니다\. 수조 상태를 확인하세요\.$/
const RE_VISION_COMPOUND = /^\[긴급·복합\] (.*): 최근 (\d+)분 평균 (\d+)마리 대비 (-?\d+)마리로 (\d+)% 감소했고, 같은 시간대에 용존산소도 (\d+)% 떨어졌습니다\. 폐사가 진행 중일 수 있습니다 — 즉시 확인하세요\.$/
const RE_VISION_SPIKE = /^\[개체수 급증\] (.*): 최근 (\d+)분 평균 (\d+)마리 대비 (-?\d+)마리로 (\d+)% 증가했습니다\.$/
const RE_VISION_OFFLINE = /^\[카메라 오프라인\] (.*): 카메라 연결이 끊어졌습니다\.$/
// lib/thresholds.ts detectTrendAnomalies — 화면(브라우저)에서 판정하는 이상징후. 알림 행은 아니지만 같은 자리에 뜬다.
const RE_ANOM_SURGE = new RegExp(`^(.+?) (${NUM}) — (\\d+)(분|시간|일) 전 (${NUM}) 에서 (${NUM}) 급변$`)
const RE_ANOM_DAILY = new RegExp(`^(.+?) — 일별 (최고|최저)값이 (\\d+)일 연속 (상승|하락) \\((${NUM}) → (${NUM})\\)$`)
const RE_ANOM_DRIFT = new RegExp(`^(.+?) (${NUM}) — (\\d+)시간째 계속 (상승|하락) \\((${NUM}) → (${NUM})\\)$`)
const RE_ANOM_DEVIATION = new RegExp(`^(.+?) (${NUM}) — 평소 범위\\(평균 (${NUM})\\) 를 벗어남$`)

const TREND_KIND: Record<string, "trendSurge" | "trendDrift" | "trendDeviation"> = {
  "급변": "trendSurge", "연속 악화": "trendDrift", "평소 범위 이탈": "trendDeviation",
}
const AGO_UNIT: Record<string, "agoMin" | "agoHour" | "agoDay"> = { "분": "agoMin", "시간": "agoHour", "일": "agoDay" }

/** lib/power.ts TYPE_KO 의 한국어 이름 → 종류 키. 전력 사전의 ko 가 같은 글자다. */
const POWER_TYPE_BY_KO: Record<string, PowerType> = Object.fromEntries(
  (Object.entries(powerDict.ko.type) as [PowerType, string][]).map(([type, name]) => [name, type]),
)

/**
 * 저장된(한국어) 알림 문구를 `locale` 의 문구로 다시 짓는다. **한국어도 다시 짓는다** —
 * 검사 스크립트가 원문 재현을 확인하려고 쓴다. 화면은 아래 `alertText` 를 쓴다.
 *
 * @returns 다시 지은 문구. 아는 모양이 아니면 null.
 */
export function rebuildAlertText(alert: AlertLike, locale: Locale): string | null {
  const msg = alert.message
  if (typeof msg !== "string" || !msg) return null
  const a = DICTS[locale].alertText
  const parameter = alert.parameter ?? ""
  let m: RegExpExecArray | null

  // 노지 재해위험 — 문구가 사전(agriOpenfield.ko)에서 나왔으므로 사전끼리 맞바꾼다.
  // (app/api/field/device/judgements/route.ts: `${level[n]} · ${headline[risk][n]}`)
  // 사전 문구와 **글자 전체가 같을 때만** 바꾼다. parameter 가 `field:<risk>` 면 그 위험만 보고,
  // 아니면(농업 대시보드는 parameter 를 이름표로 바꿔서 넘긴다) 다섯 위험을 다 견준다.
  const isFieldKey = parameter.startsWith(FIELD_ALERT_PREFIX)
  const risks: readonly FieldRiskType[] = isFieldKey
    ? [parameter.slice(FIELD_ALERT_PREFIX.length) as FieldRiskType]
    : FIELD_RISK_TYPES
  for (const risk of risks) {
    const headline = agriOpenfield.ko.headline[risk]
    if (!headline) continue
    for (let level = 1; level <= 3; level++) {
      if (msg === `${agriOpenfield.ko.level[level]} · ${headline[level]}`) {
        const d = agriOpenfield[locale]
        return `${d.level[level]} · ${d.headline[risk][level]}`
      }
    }
  }
  if (isFieldKey) return null

  if (msg === ko.alertText.flowStop) return a.flowStop

  if ((m = RE_THRESHOLD.exec(msg))) {
    const label = itemLabel(m[1], locale)
    if (!label) return null
    return fill(a.threshold, {
      label, value: m[2], threshold: m[4],
      level: m[3] === "위험 수준" ? a.levelDanger : a.levelWarning,
    })
  }
  if ((m = RE_RECIPE_EC.exec(msg))) return fill(a.recipeEc, { value: m[1], target: m[2], tol: m[3] })
  if ((m = RE_RECIPE_PH.exec(msg))) return fill(a.recipePh, { value: m[1], target: m[2], tol: m[3] })

  if ((m = RE_TREND.exec(msg))) {
    const label = itemLabel(m[1], locale)
    if (!label) return null
    return fill(a.trend, { label, value: m[2], kind: a[TREND_KIND[m[3]]] })
  }

  if ((m = RE_MISSING.exec(msg))) {
    const date = monthDay(locale, Number(m[3]), Number(m[4]))
    if (!date) return null
    return fill(a.missing, { name: m[1], days: m[2], date })
  }
  if ((m = RE_MISSING_NEVER.exec(msg))) return fill(a.missingNever, { name: m[1], days: m[2] })

  if ((m = RE_BREAKER.exec(msg))) {
    const type = POWER_TYPE_BY_KO[m[1]]
    if (!type) return null
    const tpl = m[3].startsWith("과열") ? a.breakerCrit : a.breakerWarn
    return fill(tpl, { type: powerDict[locale].type[type], t: m[2], id: m[4] })
  }

  if ((m = RE_OFFLINE.exec(msg))) {
    const dur = duration(a, locale, Number(m[2]))
    return m[1] === OFFLINE_NAME_FALLBACK_KO
      ? fill(a.offlineNoName, { dur })
      : fill(a.offline, { name: m[1], dur })
  }
  // 끊김 알림인데 문구 모양이 달라졌다(서버 쪽 문구를 고쳤다) — 계약(value = 끊긴 분)으로 짓는다.
  // 기기 이름은 문구에서만 알 수 있으므로 뺀다. 한국어 재현은 할 수 없으니 ko 는 null.
  if (parameter === OFFLINE_PARAMETER && locale !== "ko"
      && typeof alert.value === "number" && Number.isFinite(alert.value) && alert.value >= 0) {
    return fill(a.offlineNoName, { dur: duration(a, locale, Math.round(alert.value)) })
  }

  if ((m = RE_VISION_LOW.exec(msg))) return fill(a.visionLow, { name: m[1], count: m[2], th: m[3] })
  if ((m = RE_VISION_DROP.exec(msg))) return fill(a.visionDrop, { name: m[1], win: m[2], avg: m[3], count: m[4], pct: m[5] })
  if ((m = RE_VISION_COMPOUND.exec(msg))) return fill(a.visionCompound, { name: m[1], win: m[2], avg: m[3], count: m[4], pct: m[5], do: m[6] })
  if ((m = RE_VISION_SPIKE.exec(msg))) return fill(a.visionSpike, { name: m[1], win: m[2], avg: m[3], count: m[4], pct: m[5] })
  if ((m = RE_VISION_OFFLINE.exec(msg))) return fill(a.visionOffline, { name: m[1] })

  if ((m = RE_ANOM_SURGE.exec(msg))) {
    const label = itemLabel(m[1], locale)
    if (!label) return null
    return fill(a.anomSurge, { label, to: m[2], ago: fill(a[AGO_UNIT[m[4]]], { n: m[3] }), from: m[5], delta: m[6] })
  }
  if ((m = RE_ANOM_DAILY.exec(msg))) {
    const label = itemLabel(m[1], locale)
    // "최고…상승" · "최저…하락" 두 조합만 서버가 만든다. 엇갈린 조합은 모르는 문구다.
    const up = m[2] === "최고" && m[4] === "상승"
    const down = m[2] === "최저" && m[4] === "하락"
    if (!label || (!up && !down)) return null
    return fill(up ? a.anomDailyUp : a.anomDailyDown, { label, days: m[3], from: m[5], to: m[6] })
  }
  if ((m = RE_ANOM_DRIFT.exec(msg))) {
    const label = itemLabel(m[1], locale)
    if (!label) return null
    return fill(m[4] === "상승" ? a.anomDriftUp : a.anomDriftDown, { label, value: m[2], hours: m[3], from: m[5], to: m[6] })
  }
  if ((m = RE_ANOM_DEVIATION.exec(msg))) {
    const label = itemLabel(m[1], locale)
    if (!label) return null
    return fill(a.anomDeviation, { label, value: m[2], mean: m[3] })
  }

  return null
}

/**
 * 화면에 그릴 알림 문구.
 *
 *  · 한국어: 저장된 message 그대로.
 *  · 그 밖: 아는 모양이면 그 언어로 다시 지은 문구, 아니면 저장된 message 그대로.
 */
export function alertText(alert: AlertLike, locale: Locale): string {
  if (locale === "ko") return alert.message
  try {
    return rebuildAlertText(alert, locale) ?? alert.message
  } catch {
    // 번역은 덤이다 — 여기서 던져 알림 목록 전체가 사라지면 안 된다.
    return alert.message
  }
}

const TREND_SUFFIX_KO = " 추세"   // lib/thresholds.ts TREND_SUFFIX
const VISION_PARAM: Record<string, "paramCountDrop" | "paramCountSpike" | "paramCountLow" | "paramCameraOffline" | "paramCountDo"> = {
  shrimp_count_drop: "paramCountDrop",
  shrimp_count_spike: "paramCountSpike",
  shrimp_count_low: "paramCountLow",
  shrimp_camera_offline: "paramCameraOffline",
  shrimp_count_do_critical: "paramCountDo",
}

/**
 * 알림의 항목 이름표(alerts.parameter 저장 키 → 화면 문구).
 *
 *  · 한국어: 지금까지 쓰던 `alertDisplayLabel` 의 결과 그대로.
 *  · 그 밖: 아는 키면 그 언어 이름, 모르면 `alertDisplayLabel` 의 결과(= 저장 키) 그대로.
 *
 * `profile` 은 그 알림이 달린 수조의 농장 유형이다(농업이면 "수온" 을 "양액 온도" 로 읽는다).
 */
export function alertParamLabel(parameter: string, locale: Locale, profile: FarmProfile = "shrimp"): string {
  const fallback = alertDisplayLabel(parameter, profile)
  if (locale === "ko" || !parameter) return fallback
  const d = DICTS[locale]
  const a = d.alertText

  const base = (key: string): string | null => {
    if (profile === "agriculture" && key === PARAM_LABELS.temperature) return agriCommon[locale].param.temperature
    if (key === "EC") return "EC"
    const col = COLUMN_BY_KO[key] ?? ((WQ_COLUMNS as readonly string[]).includes(key) ? key : null)
    return col ? wqParamLabel(d, col) : null
  }

  const direct = base(parameter)
  if (direct) return direct
  if (parameter.endsWith(TREND_SUFFIX_KO)) {
    const label = base(parameter.slice(0, -TREND_SUFFIX_KO.length))
    return label ? fill(a.paramTrend, { label }) : fallback
  }
  if (parameter === "입력 누락") return a.paramMissing   // lib/thresholds.ts MISSING_INPUT_PARAMETER
  if (parameter === "유량 정지") return a.paramFlowStop   // lib/thresholds.ts AGRI_ZERO_STOP
  if (parameter === OFFLINE_PARAMETER) return a.paramOffline
  if (parameter.startsWith(BREAKER_ALERT_PREFIX)) {
    return fill(a.paramBreaker, { id: parameter.slice(BREAKER_ALERT_PREFIX.length) })
  }
  if (parameter.startsWith(FIELD_ALERT_PREFIX)) {
    const name = agriOpenfield[locale].risk[parameter.slice(FIELD_ALERT_PREFIX.length) as FieldRiskType]
    return name ? agriOpenfield[locale].alertLabel.replace("{{risk}}", name) : fallback
  }
  const vision = VISION_PARAM[parameter]
  if (vision) return a[vision]
  return fallback
}
