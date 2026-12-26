// 알림 문구 번역(lib/alert-i18n.ts)을 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 알림 message 는 서버가 한국어로 지어 저장하고, 화면이 볼 때 현재 언어로 다시 짓는다.
// 다시 지으려면 저장된 문구의 모양을 정규식으로 읽어야 하는데, 이게 조용히 틀리는 자리다.
//   · 서버 문구를 고치면 정규식이 안 맞는다 → 외국인 작업자 화면이 말없이 한국어로 돌아간다.
//   · 정규식이 엉뚱한 문구에 맞으면 → 틀린 번역이 나간다(한국어 원문보다 나쁘다).
//   · 한국어 화면이 달라지면 안 된다 — 한국어는 저장된 문구 그대로여야 한다.
//
// 그래서 **서버 함수가 실제로 만든 문구**(lib/thresholds.ts · lib/power.ts · lib/device-offline.ts ·
// 노지 사전)를 표본으로 삼아, 한국어 틀로 다시 지은 결과가 원문과 글자 하나 다르지 않은지 본다.
// 같으면 "읽기(정규식) → 짓기(틀)"가 그 문구를 정확히 이해했다는 뜻이다.
// 비전 문구는 파이썬(vision/app/services/alert_service.py)이 지어서 여기서 부를 수 없다 —
// 그 f-string 을 그대로 옮긴 표본을 쓴다. 그쪽 문구를 바꾸면 이 표본도 같이 바꾼다.
//
//   실행:  node --experimental-strip-types scripts/check-alert-i18n.mjs
//          (-v 를 붙이면 표본마다 4개 언어 출력을 모두 찍는다)
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// `@/…` 경로 별칭과, 확장자 없는 상대 경로(./ko)를 .ts 로 푼다.
registerHooks({
  resolve(specifier, context, next) {
    let base = null
    if (specifier.startsWith("@/")) base = resolve(ROOT, specifier.slice(2))
    else if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !/\.[a-z]+$/.test(specifier)) {
      base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
    }
    if (base) {
      const file = [`${base}.ts`, `${base}/index.ts`].find(existsSync)
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

const { alertText, rebuildAlertText, alertParamLabel } = await import("../lib/alert-i18n.ts")
const {
  checkThresholds, checkRecipe, checkAgriStops, parseTrendAlerts, checkMissingInput,
  detectTrendAnomalies, alertDisplayLabel, MISSING_INPUT_PARAMETER, TREND_ALERT_PARAMETERS, AGRI_STOP_PARAMETERS,
} = await import("../lib/thresholds.ts")
const { breakerAlerts, BREAKER_ALERT_PREFIX, POWER_TYPES } = await import("../lib/power.ts")
const { offlineAlertMessage, OFFLINE_PARAMETER, OFFLINE_AFTER_MIN } = await import("../lib/device-offline.ts")
const { agriOpenfield, FIELD_RISK_TYPES, FIELD_ALERT_PREFIX } = await import("../lib/i18n/agri/openfield.ts")
const { ko, en, vi, id } = await import("../lib/i18n/index.ts")

const VERBOSE = process.argv.includes("-v")
const OTHERS = ["en", "vi", "id"]
const HANGUL = /[가-힣]/

let failed = 0
let passed = 0
function ok(name, cond, detail = "") {
  if (cond) { passed++; if (VERBOSE) console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}

// ── 표본 모으기 ────────────────────────────────────────────────────────────
/** @type {{ kind: string, alert: { message: string, parameter?: string, value?: number, threshold?: number, farm_type?: string } }[]} */
const samples = []
const add = (kind, alert) => samples.push({ kind, alert })

// 1) 임계값 — 새우 9항목의 상·하한, 위험·주의
for (const a of checkThresholds({
  temperature: 36, ph: 6.8, do_level: 3.8, salinity: 41, ammonia: 0.62,
  nitrite: 0.55, nitrate: 25, alkalinity: 55, turbidity: 32.5,
})) add("임계값(새우)", a)
for (const a of checkThresholds({ temperature: 23.5, ph: 8.7, do_level: 4.5, salinity: 12, alkalinity: 190 })) add("임계값(새우)", a)
// 농업 — "수온" 이 문구에서는 "양액 온도" 로 나온다
for (const a of checkThresholds({ temperature: 27.4, ph: 7.2, do_level: 1.5 }, "agriculture")) add("임계값(농업)", { ...a, farm_type: "agriculture" })

// 2) 레시피(EC·pH) · 유량 정지
for (const a of checkRecipe({ conductivity: 1200, ph: 6.9 }, { target_ec: 1500, ec_tolerance: 100, target_ph: 6, ph_tolerance: 0.5 })) add("레시피", { ...a, farm_type: "agriculture" })
for (const a of checkRecipe({ conductivity: 1850, ph: 5.15 }, { target_ec: 1600, target_ph: 6.2, ph_tolerance: 0.25 })) add("레시피", { ...a, farm_type: "agriculture" })
for (const a of checkAgriStops({ flow_rate: 0 }, "agriculture")) add("유량 정지", { ...a, farm_type: "agriculture" })

// 3) 장비가 보낸 추세
for (const a of parseTrendAlerts("do_level:surge:danger:3.10,ph:deviation:warning:7.42,ammonia:drift:warning:0.8", 9)) add("추세(장비)", a)
for (const a of parseTrendAlerts("temperature:drift:warning:31,turbidity:surge:danger:28.44", 9)) add("추세(장비)", a)

// 4) 입력 누락 — 마지막 기록이 있을 때 / 한 번도 없을 때
const NOW = new Date(2026, 5, 20, 9, 0, 0).getTime()
const missing = [
  checkMissingInput({ name: "A-1", created_at: new Date(2026, 0, 2).toISOString() }, new Date(2026, 5, 15, 8, 0, 0).toISOString(), NOW),
  checkMissingInput({ name: "Pond 3 — east", created_at: new Date(2026, 0, 2).toISOString() }, new Date(2026, 11 - 6, 1, 8, 0, 0).toISOString(), NOW),
  checkMissingInput({ name: "B-2", created_at: new Date(2026, 5, 10).toISOString() }, null, NOW),
]
ok("입력 누락 표본이 3건 만들어진다", missing.every(Boolean), JSON.stringify(missing.map(Boolean)))
for (const a of missing) if (a) add("입력 누락", a)

// 5) 차단기 과열 — 종류 12가지 전부, 과열·온도 높음
const circuits = POWER_TYPES.map((type, i) => ({
  id: `C-${String(i + 1).padStart(2, "0")}`, type, state: 1, power: null, current: null, voltage: null, energy_today: null,
  temp: i % 2 === 0 ? 82.4 : 66,
}))
for (const a of breakerAlerts(circuits).alerts) add("차단기", a)

// 6) 수신 끊김 — 계약: parameter "수신 끊김", value = 끊긴 분, threshold = 30
for (const [name, minutes] of [["A-1 sensor", 45], ["Pi-07", 185], [null, 4320]]) {
  add("수신 끊김", { parameter: OFFLINE_PARAMETER, value: minutes, threshold: OFFLINE_AFTER_MIN, message: offlineAlertMessage(name, minutes) })
}

// 7) 노지 재해위험 — 위험 5종 × 등급 1~3. 라우트가 짓는 식 그대로(`${level} · ${headline}`).
for (const risk of FIELD_RISK_TYPES) {
  for (const level of [1, 2, 3]) {
    add("노지", {
      parameter: `${FIELD_ALERT_PREFIX}${risk}`, value: level, threshold: 2, farm_type: "agriculture",
      message: `${agriOpenfield.ko.level[level]} · ${agriOpenfield.ko.headline[risk][level]}`,
    })
  }
}

// 농업 대시보드는 노지 알림의 parameter 를 이름표("노지 · 추위·서리")로 바꿔서 목록에 넘긴다 —
// 키가 없어도 문구만으로 알아봐야 한다.
add("노지(이름표로 바뀐 parameter)", {
  parameter: agriOpenfield.ko.alertLabel.replace("{{risk}}", agriOpenfield.ko.risk.frost), value: 3, threshold: 2, farm_type: "agriculture",
  message: `${agriOpenfield.ko.level[3]} · ${agriOpenfield.ko.headline.frost[3]}`,
})
// 위 경로가 안전하려면 노지 문구가 위험·등급마다 달라야 한다(같으면 엉뚱한 위험의 번역이 나간다).
{
  const all = FIELD_RISK_TYPES.flatMap(risk => [1, 2, 3].map(level => `${agriOpenfield.ko.level[level]} · ${agriOpenfield.ko.headline[risk][level]}`))
  ok("노지 문구 15개가 서로 다르다", new Set(all).size === all.length, `${new Set(all).size}/${all.length}`)
}

// 8) 비전(개체수) — vision/app/services/alert_service.py 의 f-string 을 그대로 옮긴 표본
add("비전", { parameter: "shrimp_count_low", value: 812, threshold: 1000, message: "[임계값 경보] Cam-1: 개체수 812마리가 설정 임계값 1000마리 미만입니다." })
add("비전", { parameter: "shrimp_count_drop", value: 640, threshold: 1012.4, message: "[개체수 급감] Cam-1: 최근 30분 평균 1012마리 대비 640마리로 37% 감소했습니다. 수조 상태를 확인하세요." })
add("비전", { parameter: "shrimp_count_do_critical", value: 640, threshold: 1012.4, message: "[긴급·복합] Tank A cam: 최근 30분 평균 1012마리 대비 640마리로 37% 감소했고, 같은 시간대에 용존산소도 22% 떨어졌습니다. 폐사가 진행 중일 수 있습니다 — 즉시 확인하세요." })
add("비전", { parameter: "shrimp_count_spike", value: 1900, threshold: 1012.4, message: "[개체수 급증] Cam-2: 최근 60분 평균 1012마리 대비 1900마리로 88% 증가했습니다." })
add("비전", { parameter: "shrimp_camera_offline", message: "[카메라 오프라인] Cam-2: 카메라 연결이 끊어졌습니다." })

// 9) 화면에서 판정하는 이상징후(detectTrendAnomalies) — 네 모양이 다 나오게 값을 만든다
const at = (d, h) => new Date(2026, 5, d, h, 0, 0).toISOString()
const anomalies = [
  // 급변 — 암모니아가 1시간 사이 0.4 튄다
  ...detectTrendAnomalies([0.1, 0.1, 0.1, 0.5].map((v, i) => ({ ammonia: v, recorded_at: at(10, 8 + i) }))),
  // 일별 극값 — 수온 최고값이 3일 연속 오른다(기록 간격이 멀어 급변은 아니다)
  ...detectTrendAnomalies([[10, 6, 26], [10, 15, 28], [11, 6, 26.5], [11, 15, 29.2], [12, 6, 27], [12, 15, 30.5]]
    .map(([d, h, v]) => ({ temperature: v, recorded_at: at(d, h) }))),
  // 일별 극값 — DO 최저값이 3일 연속 내린다
  ...detectTrendAnomalies([[10, 5, 5.5], [10, 15, 7.5], [11, 5, 4.8], [11, 15, 7.4], [12, 5, 4.1], [12, 15, 7.3]]
    .map(([d, h, v]) => ({ do_level: v, recorded_at: at(d, h) }))),
  // 연속 악화 — 질산염이 3시간째 오른다
  ...detectTrendAnomalies([5, 8, 11, 14].map((v, i) => ({ nitrate: v, recorded_at: at(10, 8 + i) }))),
  // 평소 범위 이탈 — 탁도가 늘 5 근처였다가 7
  ...detectTrendAnomalies([5.0, 5.2, 5.0, 5.2, 5.0, 5.2, 5.0, 5.2, 5.2, 5.0, 5.2, 7.0].map((v, i) => ({ turbidity: v, recorded_at: at(10, i) }))),
]
ok("이상징후 표본에 급변·연속 악화·범위 이탈이 모두 있다",
  ["surge", "drift", "deviation"].every(k => anomalies.some(a => a.kind === k)) && anomalies.length >= 5,
  anomalies.map(a => `${a.kind}:${a.message}`).join(" / "))
for (const a of anomalies) add("이상징후(화면)", { message: a.message, parameter: a.parameter, value: a.value })

// ── 1부: 아는 문구 ─────────────────────────────────────────────────────────
console.log(`1부 — 서버가 실제로 만든 문구 ${samples.length}건: 한국어 재현 · 3개 언어 번역`)
for (const { kind, alert } of samples) {
  const tag = `[${kind}] ${alert.message}`
  // (가) 한국어 틀로 다시 지으면 원문과 같다 — 읽기와 짓기가 이 문구를 정확히 이해했다
  const rebuiltKo = rebuildAlertText(alert, "ko")
  ok(`${tag} — 한국어 재현`, rebuiltKo === alert.message, `다시 지은 문구: ${JSON.stringify(rebuiltKo)}`)
  // (나) 한국어 화면은 저장된 문구 그대로
  ok(`${tag} — ko 무변`, alertText(alert, "ko") === alert.message)
  // (다) 다른 언어: 번역되고, 한글이 남지 않고, 자리표시자가 남지 않는다
  for (const locale of OTHERS) {
    const out = alertText(alert, locale)
    ok(`${tag} — ${locale} 번역됨`, out !== alert.message && !HANGUL.test(out) && !out.includes("{{"), JSON.stringify(out))
  }
  if (VERBOSE) for (const locale of OTHERS) console.log(`        ${locale}: ${alertText(alert, locale)}`)
}

// 종류마다 하나씩은 늘 보여 준다 — 번역 품질을 눈으로 볼 수 있게.
if (!VERBOSE) {
  const seen = new Set()
  for (const { kind, alert } of samples) {
    if (seen.has(kind)) continue
    seen.add(kind)
    console.log(`  · [${kind}] ko: ${alert.message}`)
    for (const locale of OTHERS) console.log(`      ${locale}: ${alertText(alert, locale)}`)
  }
}

// ── 2부: 모르는 문구는 원문 그대로 ─────────────────────────────────────────
console.log("2부 — 모르는 항목·모르는 모양은 저장된 문구 그대로(틀린 번역보다 원문)")
const unknown = [
  // 모르는 항목 이름 — 모양은 임계값 알림과 같다
  { parameter: "오존", value: 3, threshold: 2, message: "오존 3 — 위험 수준 (기준: 2)" },
  { parameter: "오존 추세", value: 3, threshold: 0, message: "오존 3.00 — 급변 감지 (기준 이탈 전)" },
  // 아는 항목이지만 모르는 모양
  { parameter: "수온", value: 36, threshold: 35, message: "수온이 너무 높습니다 (36)" },
  { parameter: "수온", value: 36, threshold: 35, message: "수온 36 — 위험 수준 (기준: 35) 즉시 조치" },
  { parameter: "수온", value: 36, threshold: 35, message: "수온 36 — 심각 수준 (기준: 35)" },
  // 데모 계정의 목 알림(lib/mock-data.ts) — 자유 문장
  { parameter: "turbidity", value: 32.5, threshold: 20, message: "탁도가 임계치를 초과했습니다. 즉시 환수 또는 여과 점검이 필요합니다" },
  // 모르는 부하 종류의 차단기 문구
  { parameter: `${BREAKER_ALERT_PREFIX}X-01`, value: 82, threshold: 80, message: "양수기 회로 차단기 82℃ — 과열, 부하를 줄이고 즉시 점검 (X-01)" },
  // 노지 — 모르는 위험 / 사전에 없는 문구
  { parameter: `${FIELD_ALERT_PREFIX}locust`, value: 3, threshold: 2, message: "긴급 · 메뚜기 떼" },
  { parameter: `${FIELD_ALERT_PREFIX}frost`, value: 3, threshold: 2, message: "긴급 · 사전에 없는 문구" },
  // 입력 누락 — 날짜가 깨진 문구
  { parameter: MISSING_INPUT_PARAMETER, value: 96, threshold: 72, message: "A-1 — 4일째 수질 기록이 없습니다 (마지막 기록 13월 40일). 측정값을 입력하거나 센서 상태를 확인하세요." },
  // 이상징후 — 서버가 만들지 않는 엇갈린 조합
  { parameter: "수온", message: "수온 — 일별 최고값이 3일 연속 하락 (28.0 → 30.5)" },
  // 영어로 저장된 문구 · 빈 문구
  { parameter: "custom", message: "Pump A needs service" },
  { parameter: "수온", message: "" },
]
for (const alert of unknown) {
  for (const locale of ["ko", ...OTHERS]) {
    ok(`${locale} 원문 그대로 — ${JSON.stringify(alert.message)}`, alertText(alert, locale) === alert.message, JSON.stringify(alertText(alert, locale)))
  }
}
// 수신 끊김: 문구 모양이 달라져도 계약(parameter·value)으로 짓는다. 한국어는 그래도 원문.
const offlineOdd = { parameter: OFFLINE_PARAMETER, value: 45, threshold: 30, message: "기기 응답 없음" }
ok("수신 끊김(낯선 문구) — ko 는 원문", alertText(offlineOdd, "ko") === offlineOdd.message)
for (const locale of OTHERS) {
  const out = alertText(offlineOdd, locale)
  ok(`수신 끊김(낯선 문구) — ${locale} 는 value 로 짓는다`, out !== offlineOdd.message && out.includes("45") && !HANGUL.test(out), out)
}
ok("수신 끊김 — 185분은 영어에서 시간으로 읽힌다", alertText({ parameter: OFFLINE_PARAMETER, value: 185, message: offlineAlertMessage("Pi-07", 185) }, "en").includes("3 h"))
ok("수신 끊김 — 이름 없는 기기는 한국어 대체 이름을 번역문에 넣지 않는다", !HANGUL.test(alertText({ parameter: OFFLINE_PARAMETER, value: 45, message: offlineAlertMessage(null, 45) }, "vi")))

// ── 3부: 항목 이름표 ───────────────────────────────────────────────────────
console.log("3부 — 항목 이름표(alerts.parameter)")
const paramKeys = [
  ["수온", "shrimp"], ["수온", "agriculture"], ["pH", "shrimp"], ["DO", "shrimp"], ["염도", "shrimp"], ["암모니아", "shrimp"],
  ["아질산염", "shrimp"], ["질산염", "shrimp"], ["알칼리도", "shrimp"], ["탁도", "shrimp"], ["EC", "agriculture"],
  ...TREND_ALERT_PARAMETERS.map(p => [p, "shrimp"]),
  ...AGRI_STOP_PARAMETERS.map(p => [p, "agriculture"]),
  [MISSING_INPUT_PARAMETER, "shrimp"], [OFFLINE_PARAMETER, "shrimp"], [`${BREAKER_ALERT_PREFIX}PUMP-01`, "shrimp"],
  ...FIELD_RISK_TYPES.map(r => [`${FIELD_ALERT_PREFIX}${r}`, "agriculture"]),
  ["shrimp_count_drop", "shrimp"], ["shrimp_count_spike", "shrimp"], ["shrimp_count_low", "shrimp"],
  ["shrimp_camera_offline", "shrimp"], ["shrimp_count_do_critical", "shrimp"],
]
for (const [parameter, profile] of paramKeys) {
  ok(`ko 이름표 무변 — ${parameter}(${profile})`, alertParamLabel(parameter, "ko", profile) === alertDisplayLabel(parameter, profile))
  for (const locale of OTHERS) {
    const out = alertParamLabel(parameter, locale, profile)
    ok(`${locale} 이름표 — ${parameter}(${profile})`, !!out && !HANGUL.test(out) && !out.includes("{{") && !out.includes("_"), out)
  }
}
ok("차단기 이름표에 회로 이름이 남는다", alertParamLabel(`${BREAKER_ALERT_PREFIX}PUMP-01`, "en").includes("PUMP-01"))
ok("모르는 키는 그대로 — vi", alertParamLabel("오존", "vi") === "오존")
ok("모르는 추세 키는 그대로 — en", alertParamLabel("오존 추세", "en") === "오존 추세")
ok("목 알림의 컬럼 키도 읽는다 — en ammonia", alertParamLabel("ammonia", "en") === en.waterQuality.ammonia)
if (!VERBOSE) for (const p of ["수온 추세", MISSING_INPUT_PARAMETER, OFFLINE_PARAMETER, "field:frost"]) {
  console.log(`  · ${p} → ${OTHERS.map(l => `${l}: ${alertParamLabel(p, l, p.startsWith("field:") ? "agriculture" : "shrimp")}`).join(" · ")}`)
}

// ── 4부: 사전 ──────────────────────────────────────────────────────────────
console.log("4부 — alertText 사전: 4개 언어 키·자리표시자가 같다")
const holders = s => [...s.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort().join(",")
for (const key of Object.keys(ko.alertText)) {
  for (const [locale, dict] of [["en", en], ["vi", vi], ["id", id]]) {
    const v = dict.alertText[key]
    ok(`${locale}.alertText.${key}`, typeof v === "string" && v.length > 0 && holders(v) === holders(ko.alertText[key]),
      `자리표시자 ko[${holders(ko.alertText[key])}] ≠ ${locale}[${typeof v === "string" ? holders(v) : "없음"}]`)
  }
}
for (const [locale, dict] of [["en", en], ["vi", vi], ["id", id]]) {
  ok(`${locale}.alertText 에 ko 에 없는 키가 없다`, Object.keys(dict.alertText).every(k => k in ko.alertText))
}

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
