// 수경재배(/daumlabs) 판정 원칙이 **코드에서 실제로 지켜지는지** 실행으로 확인한다.
//
// 왜 이 점검이 있나
// -----------------
// 결과보고서 3장("안전·판정 원칙")은 다섯 가지를 적는다 — 전역 EC 기준선이 없다,
// 0 의 뜻은 항목마다 다르다, 기준이 없으면 판정하지 않는다, 새우 판정은 그대로다,
// EC 는 µS/cm 로 저장하고 mS/cm 로 보인다. 이 저장소에는 농업 판정을 돌려 보는
// 점검이 따로 없었다(노지 쪽 scripts/check-field-*.mjs 만 있다). 보고서에 적은
// 문장을 읽은 것으로 끝내지 않으려고, 판정 함수를 **그대로 불러** 문장마다 값을
// 넣어 본다. 앱 코드는 한 글자도 고치지 않는다 — 읽어서 부르기만 한다.
//
// 대상(전부 순수 함수):
//   lib/thresholds.ts       checkThresholds · checkRecipe · checkAgriStops ·
//                           resolvableAgriStops · resolvableParameters · hasThresholdLine
//   lib/agri-standards.ts   getAgriStatus · agriEcToMicroSiemens · agriNumOrNull
//   lib/agri-anomaly.ts     detectAgriAnomalies (급변·연속 악화·평소 범위 이탈, 펌프 재가동 맥락)
//
//   실행:  node --experimental-strip-types docs/result-daumlabs/src/check-agri-judgement.mjs
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

// `@/…` 경로 별칭을 저장소 뿌리로 푼다(scripts/check-field-cases.mjs 와 같은 방법).
// 아이콘 묶음(lucide-react)은 판정과 무관하고 node 에서 바로 못 읽으므로 빈 모듈로 바꾼다.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "lucide-react") {
      return { url: "data:text/javascript,export const Zap=0,Droplets=0,ThermometerSun=0,Wind=0,Waves=0,Gauge=0", shortCircuit: true }
    }
    if (specifier.startsWith("@/")) {
      const base = resolve(ROOT, specifier.slice(2))
      const file = [`${base}.ts`, `${base}/index.ts`].find(existsSync)
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

const T = await import(pathToFileURL(resolve(ROOT, "lib/thresholds.ts")).href)
const S = await import(pathToFileURL(resolve(ROOT, "lib/agri-standards.ts")).href)

let pass = 0, fail = 0
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ok  ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}
const types = (alerts) => alerts.map((a) => `${a.parameter}:${a.type}`).join(",")

// ── 1. EC — 전역 기준선이 없다. 베드 레시피 목표 ± 허용폭으로만 판정한다 ──────────
console.log("1부 — EC 는 레시피로만 판정한다")
const recipe = { target_ec: 1800, ec_tolerance: 100, target_ph: null, ph_tolerance: null }
check("레시피 없는 베드: EC 가 얼마든 알림 없음(0.2 / 1.8 / 9.9 mS/cm)",
  [200, 1800, 9900].every((ec) => T.checkRecipe({ conductivity: ec }, null).length === 0))
check("레시피 없는 베드: 전역 임계 판정도 EC 를 보지 않는다",
  T.checkThresholds({ conductivity: 9900 }, "agriculture").length === 0)
check("레시피 없는 베드: 화면 상태는 '기준없음'(초록으로 칠하지 않는다)",
  S.getAgriStatus("conductivity", 1800, null) === "기준없음")
check("목표 1.80 ±0.10 — 1.85 는 정상(알림 없음)", T.checkRecipe({ conductivity: 1850 }, recipe).length === 0
  && S.getAgriStatus("conductivity", 1850, recipe) === "정상")
check("목표 1.80 ±0.10 — 정확히 1.90(허용폭 끝)은 정상", T.checkRecipe({ conductivity: 1900 }, recipe).length === 0
  && S.getAgriStatus("conductivity", 1900, recipe) === "정상")
check("목표 1.80 ±0.10 — 1.95 는 주의", types(T.checkRecipe({ conductivity: 1950 }, recipe)) === "EC:warning"
  && S.getAgriStatus("conductivity", 1950, recipe) === "주의")
check("목표 1.80 ±0.10 — 정확히 2.00(허용폭 2배 끝)은 주의", types(T.checkRecipe({ conductivity: 2000 }, recipe)) === "EC:warning"
  && S.getAgriStatus("conductivity", 2000, recipe) === "주의")
check("목표 1.80 ±0.10 — 2.10 은 위험", types(T.checkRecipe({ conductivity: 2100 }, recipe)) === "EC:danger"
  && S.getAgriStatus("conductivity", 2100, recipe) === "위험")
check("낮은 쪽도 같다 — 1.65 주의 · 1.50 위험",
  types(T.checkRecipe({ conductivity: 1650 }, recipe)) === "EC:warning"
  && types(T.checkRecipe({ conductivity: 1500 }, recipe)) === "EC:danger")
check("허용폭을 안 넣으면 기본 ±0.10 mS/cm(100 µS/cm)",
  T.checkRecipe({ conductivity: 1900 }, { target_ec: 1800 }).length === 0
  && types(T.checkRecipe({ conductivity: 1901 }, { target_ec: 1800 })) === "EC:warning")
check("베드마다 허용폭이 다르면 그 값으로 — ±0.15 인 베드의 1.94 는 정상",
  T.checkRecipe({ conductivity: 1940 }, { target_ec: 1800, ec_tolerance: 150 }).length === 0)
const ecAlert = T.checkRecipe({ conductivity: 2100 }, recipe)[0]
check("알림 문구는 mS/cm, 저장값·임계치는 µS/cm",
  ecAlert.message === "EC 2.10 mS/cm — 목표 1.80±0.10 이탈" && ecAlert.value === 2100 && ecAlert.threshold === 1900,
  JSON.stringify(ecAlert))
check("화면 판정과 알림 판정이 같은 규칙이다(1.50 ~ 2.10, 0.01 간격 전수)", (() => {
  for (let ec = 1500; ec <= 2100; ec += 10) {
    const a = T.checkRecipe({ conductivity: ec }, recipe)[0]?.type ?? "ok"
    const s = S.getAgriStatus("conductivity", ec, recipe)
    if ({ ok: "정상", warning: "주의", danger: "위험" }[a] !== s) return false
  }
  return true
})())

// ── 2. 0 의 뜻은 항목마다 다르다 ────────────────────────────────────────────
console.log("2부 — 0 의 뜻은 항목마다 다르다")
check("EC·pH·양액 온도·DO 의 0 은 '미측정'(안 쟀다)",
  ["conductivity", "ph", "temperature", "do_level"].every((k) => S.getAgriStatus(k, 0, recipe) === "미측정"))
check("그 0 으로는 알림을 만들지 않는다",
  T.checkThresholds({ temperature: 0, ph: 0, do_level: 0 }, "agriculture").length === 0
  && T.checkRecipe({ conductivity: 0, ph: 0 }, { target_ec: 1800, target_ph: 6 }).length === 0)
check("그 0 으로는 열린 알림을 닫지도 않는다(전극이 물 밖으로 나온 0 을 복귀로 읽지 않는다)",
  T.resolvableParameters({ temperature: 0, ph: 0, do_level: 0 }, "agriculture").length === 0)
check("유량 0 은 실측이고 '위험' — 순환 펌프 정지", S.getAgriStatus("flow_rate", 0) === "위험")
check("차압 0 은 실측이지만 판정하지 않는다('기준없음' — 막힘은 차압이 오를 때 생긴다)",
  S.getAgriStatus("diff_pressure", 0) === "기준없음")
check("빈 값(null)은 어느 항목이든 '미측정'",
  ["conductivity", "ph", "temperature", "do_level", "flow_rate", "diff_pressure"].every((k) => S.getAgriStatus(k, null) === "미측정"))
check("입력 폼: 빈 칸만 null, 유량 '0' 은 0 으로 저장된다",
  S.agriNumOrNull("") === null && S.agriNumOrNull("   ") === null && S.agriNumOrNull("0") === 0)

// ── 3. 유량 0 = 펌프 정지(기준이 아니라 사실) ───────────────────────────────
console.log("3부 — 유량 0 은 펌프 정지 알림, 그 밖의 유량·차압에는 기준이 없다")
const stop = T.checkAgriStops({ flow_rate: 0 }, "agriculture")
check("유량 0 → '유량 정지' 위험 알림 1건", stop.length === 1 && stop[0].parameter === "유량 정지" && stop[0].type === "danger")
check("문구: 유량 0 L/min — 순환 펌프 정지(양액이 흐르지 않습니다)",
  stop[0]?.message === "유량 0 L/min — 순환 펌프 정지(양액이 흐르지 않습니다)", stop[0]?.message)
check("이 알림에는 「측정값 / 기준」 줄을 붙이지 않는다(넘어선 선이 없다)", T.hasThresholdLine("유량 정지") === false)
check("EC·pH 이탈 알림에는 기준 줄이 붙는다", T.hasThresholdLine("EC") && T.hasThresholdLine("pH"))
check("0 이 아닌 유량에는 아무 말도 하지 않는다(0.1 / 3 / 12 L/min)",
  [0.1, 3, 12].every((v) => T.checkAgriStops({ flow_rate: v }, "agriculture").length === 0
    && S.getAgriStatus("flow_rate", v) === "기준없음"))
check("유량계가 없는 베드(null)는 판정하지 않는다",
  T.checkAgriStops({ flow_rate: null }, "agriculture").length === 0 && T.checkAgriStops({}, "agriculture").length === 0)
check("유량이 0 보다 커지면 알림을 닫는다", T.resolvableAgriStops({ flow_rate: 11.8 }, "agriculture").join() === "유량 정지")
check("유량이 여전히 0 이거나 값이 없으면 닫지 않는다",
  T.resolvableAgriStops({ flow_rate: 0 }, "agriculture").length === 0
  && T.resolvableAgriStops({ flow_rate: null }, "agriculture").length === 0
  && T.resolvableAgriStops({}, "agriculture").length === 0)
check("차압은 값이 얼마든 '기준없음'(0.3 / 18 / 60 kPa)",
  [0.3, 18, 60].every((v) => S.getAgriStatus("diff_pressure", v) === "기준없음"))

// ── 4. pH · 양액 온도 · DO — 공통 기준(표 하나에서 화면과 알림이 함께 나온다) ─────
console.log("4부 — pH·양액 온도·DO 의 공통 기준")
const band = (key, v) => `${S.getAgriStatus(key, v)}/${T.checkThresholds({ [key]: v }, "agriculture")[0]?.type ?? "ok"}`
check("pH 6.0 정상 · 5.2 주의 · 6.8 주의 · 4.8 위험 · 7.2 위험",
  [band("ph", 6.0), band("ph", 5.2), band("ph", 6.8), band("ph", 4.8), band("ph", 7.2)].join(" ")
  === "정상/ok 주의/warning 주의/warning 위험/danger 위험/danger")
check("양액 온도 22 정상 · 14 주의 · 28 주의 · 11 위험 · 31 위험",
  [band("temperature", 22), band("temperature", 14), band("temperature", 28), band("temperature", 11), band("temperature", 31)].join(" ")
  === "정상/ok 주의/warning 주의/warning 위험/danger 위험/danger")
check("DO 6 정상 · 3 주의 · 1.5 위험", [band("do_level", 6), band("do_level", 3), band("do_level", 1.5)].join(" ")
  === "정상/ok 주의/warning 위험/danger")
check("DO 에는 상한이 없다 — 14 ppm(과포화)도 정상", band("do_level", 14) === "정상/ok")
// 경계값 — 선 위의 값은 안쪽이다(5.5 는 정상, 5.0 은 주의이지 위험이 아니다).
check("pH 경계: 5.5·6.5 는 정상, 5.0·7.0 은 주의(위험 아님)",
  [band("ph", 5.5), band("ph", 6.5), band("ph", 5.0), band("ph", 7.0)].join(" ") === "정상/ok 정상/ok 주의/warning 주의/warning")
check("양액 온도 경계: 16·26 은 정상, 12·30 은 주의(위험 아님)",
  [band("temperature", 16), band("temperature", 26), band("temperature", 12), band("temperature", 30)].join(" ")
  === "정상/ok 정상/ok 주의/warning 주의/warning")
check("DO 경계: 4.0 은 정상, 2.0 은 주의(위험 아님), 1.9 는 위험",
  [band("do_level", 4.0), band("do_level", 2.0), band("do_level", 1.9)].join(" ") === "정상/ok 주의/warning 위험/danger")
check("pH 레시피가 있으면 레시피가 우선한다 — 목표 6.2 ±0.4 에서 6.7 은 주의(공통 기준으로도 주의), 5.9 는 정상",
  S.getAgriStatus("ph", 6.7, { target_ph: 6.2, ph_tolerance: 0.4 }) === "주의"
  && S.getAgriStatus("ph", 5.9, { target_ph: 6.2, ph_tolerance: 0.4 }) === "정상")
check("농업 프로필은 새우 전용 항목(염도·암모니아·아질산염 등)을 판정하지 않는다",
  T.checkThresholds({ salinity: 3, ammonia: 5, nitrite: 9, nitrate: 500, alkalinity: 10 }, "agriculture").length === 0)

// ── 5. 새우 화면 회귀 0 — 기본 프로필은 언제나 새우이고, 농업 판정은 끼어들지 않는다 ──
console.log("5부 — 새우 판정은 그대로다")
const shrimpValues = { temperature: 22, ph: 6.0, do_level: 3.5, salinity: 3, ammonia: 0.3 }
check("프로필을 안 넘기면 새우 판정이다(인자 생략 = 'shrimp')",
  JSON.stringify(T.checkThresholds(shrimpValues)) === JSON.stringify(T.checkThresholds(shrimpValues, "shrimp")))
check("같은 값이 농업 프로필과 새우 프로필에서 다르게 판정된다(양액 22 ℃·pH 6.0 은 농업에서 정상)",
  T.checkThresholds({ temperature: 22, ph: 6.0 }, "agriculture").length === 0
  && T.checkThresholds({ temperature: 22, ph: 6.0 }).length > 0)
check("새우 프로필에서는 유량 0 이어도 '유량 정지' 알림이 없다",
  T.checkAgriStops({ flow_rate: 0 }).length === 0 && T.checkAgriStops({ flow_rate: 0 }, "shrimp").length === 0)
check("새우 프로필에서는 '유량 정지' 복귀 처리도 하지 않는다", T.resolvableAgriStops({ flow_rate: 5 }).length === 0)
check("새우 임계값 표에 농업 숫자가 섞이지 않았다(표가 서로 다른 객체)", T.WQ_THRESHOLDS !== T.AGRI_THRESHOLDS
  && JSON.stringify(T.WQ_THRESHOLDS.temperature) !== JSON.stringify(T.AGRI_THRESHOLDS.temperature))

// ── 6. EC 단위 — 저장 µS/cm, 화면·입력 mS/cm ───────────────────────────────
console.log("6부 — EC 단위")
check("입력 1.80 mS/cm → 저장 1800 µS/cm", S.agriEcToMicroSiemens("1.80") === 1800)
check("입력 2.05 → 2050 (부동소수 오차 없이 정수)", S.agriEcToMicroSiemens("2.05") === 2050)
check("빈 칸·0 은 저장하지 않는다(null)", S.agriEcToMicroSiemens("") === null && S.agriEcToMicroSiemens("0") === null)

// ── 7. 펌프 재가동 직후의 차압 변화 — 판정은 그대로, 맥락만 붙인다 ───────────────
console.log("7부 — 펌프 재가동 맥락")
try {
  const A = await import(pathToFileURL(resolve(ROOT, "lib/agri-anomaly.ts")).href)
  const now = Date.UTC(2026, 10, 20, 3, 0)
  const MIN = 60_000
  // 10분 간격 12점. 가운데 30분 동안 펌프가 멈췄다(유량 0·차압 0 근처)가 다시 돈다.
  const series = (stopFrom, stopTo) => Array.from({ length: 12 }, (_, i) => {
    const stopped = i >= stopFrom && i < stopTo
    return {
      id: `r${i}`, tank_id: "t", device_id: "d",
      temperature: 22, ph: 6.0, do_level: 7, conductivity: 1800,
      flow_rate: stopped ? 0 : 12, diff_pressure: stopped ? 0.3 : 12,
      recorded_at: new Date(now - (11 - i) * 10 * MIN).toISOString(),
      created_at: new Date(now - (11 - i) * 10 * MIN).toISOString(),
    }
  })
  const restarted = A.detectAgriAnomalies(series(5, 8))
  const dp = restarted.anomalies.find((a) => a.parameter === "diff_pressure")
  check("펌프가 멈췄다 돈 뒤의 차압 상승은 이상으로 **잡힌다**(판정을 빼지 않는다)", !!dp, JSON.stringify(restarted.anomalies))
  check("그 판정에 '펌프 재가동' 맥락이 붙는다", dp?.context === "pump_restart", JSON.stringify(dp))
  const steady = A.detectAgriAnomalies(series(99, 99))
  check("펌프가 멈춘 적 없는 평탄한 기록에는 이상도 맥락도 없다", steady.anomalies.length === 0, JSON.stringify(steady.anomalies))
  check("기록이 4건 미만이면 '이상 없음'이 아니라 분석 가능 0", (() => {
    const r = A.detectAgriAnomalies(series(99, 99).slice(0, 3))
    return r.anomalies.length === 0 && r.analyzable === 0
  })())

  // ── 8. AI 이상감지의 세 판정 — 급변 · 연속 악화 · 평소 범위 이탈 ─────────────────
  console.log("8부 — AI 이상감지 세 판정")
  /** 한 센서의 기록을 만든다. values[i] 는 그 시각의 항목별 값(없는 항목은 평탄한 기본값). */
  const rows = (stepMin, values) => values.map((v, i) => ({
    id: `x${i}`, tank_id: "t", device_id: "d",
    temperature: 22, ph: 6.0, do_level: 7, conductivity: 1800, flow_rate: 12, diff_pressure: 12,
    ...v,
    recorded_at: new Date(now - (values.length - 1 - i) * stepMin * MIN).toISOString(),
    created_at: new Date(now - (values.length - 1 - i) * stepMin * MIN).toISOString(),
  }))
  const only = (res, key) => res.anomalies.filter((a) => a.parameter === key)

  // 급변 — 10분 사이 EC 1.80 → 2.20 mS/cm(기준폭 0.3 초과, 2배인 0.6 미만 → 주의).
  const surge = A.detectAgriAnomalies(rows(10, [...Array(7).fill({}), { conductivity: 2200 }]))
  check("급변: EC 가 10분 사이 0.40 mS/cm 뛰면 '급변' 주의", only(surge, "conductivity")[0]?.kind === "surge"
    && only(surge, "conductivity")[0]?.type === "warning", JSON.stringify(surge.anomalies))
  const surge2 = A.detectAgriAnomalies(rows(10, [...Array(7).fill({}), { conductivity: 2500 }]))
  check("급변: 기준폭의 2배(0.60)를 넘으면 위험", only(surge2, "conductivity")[0]?.type === "danger", JSON.stringify(surge2.anomalies))
  const small = A.detectAgriAnomalies(rows(10, [...Array(7).fill({}), { conductivity: 2000 }]))
  check("급변: 기준폭(0.30)에 못 미치는 변화(0.20)는 잡지 않는다", only(small, "conductivity").length === 0, JSON.stringify(small.anomalies))

  // 연속 악화 — 10분마다 EC 가 0.04 씩 2시간 동안 오른다(한 걸음은 급변이 아니고 합계 0.48 ≥ 0.30).
  const drift = A.detectAgriAnomalies(rows(10, Array.from({ length: 13 }, (_, i) => ({ conductivity: 1800 + i * 40 }))))
  check("연속 악화: EC 가 2시간 동안 한 방향으로 0.48 mS/cm 오르면 '연속 악화'",
    only(drift, "conductivity")[0]?.kind === "drift", JSON.stringify(drift.anomalies))
  const shortDrift = A.detectAgriAnomalies(rows(10, Array.from({ length: 7 }, (_, i) => ({ conductivity: 1800 + i * 40 }))))
  check("연속 악화: 이어진 구간이 2시간에 못 미치면(1시간) 세지 않는다", only(shortDrift, "conductivity").length === 0, JSON.stringify(shortDrift.anomalies))
  // 하루 주기가 큰 항목(양액 온도)은 같은 모양으로 올라도 연속 악화로 세지 않는다.
  const diurnal = A.detectAgriAnomalies(rows(10, Array.from({ length: 13 }, (_, i) => ({ temperature: 22 + i * 0.15 }))))
  check("연속 악화: 양액 온도(하루 주기 항목)는 같은 모양으로 올라도 세지 않는다",
    only(diurnal, "temperature").length === 0, JSON.stringify(diurnal.anomalies))

  // 평소 범위 이탈 — 150분 간격(급변을 논할 수 없는 간격) 14점. 1.79~1.81 을 오가다 마지막에 1.90.
  const dev = A.detectAgriAnomalies(rows(150, [...Array.from({ length: 13 }, (_, i) => ({ conductivity: i % 2 ? 1810 : 1790 })), { conductivity: 1900 }]))
  check("평소 범위 이탈: 평소 1.79~1.81 이던 EC 가 1.90 이면 '평소 범위 이탈' 주의",
    only(dev, "conductivity")[0]?.kind === "deviation" && only(dev, "conductivity")[0]?.type === "warning", JSON.stringify(dev.anomalies))
  const devFew = A.detectAgriAnomalies(rows(150, [...Array.from({ length: 8 }, (_, i) => ({ conductivity: i % 2 ? 1810 : 1790 })), { conductivity: 1900 }]))
  check("평소 범위 이탈: 기록이 12건에 못 미치면(9건) 판정하지 않는다", only(devFew, "conductivity").length === 0, JSON.stringify(devFew.anomalies))
  const devTiny = A.detectAgriAnomalies(rows(150, [...Array.from({ length: 13 }, (_, i) => ({ conductivity: i % 2 ? 1801 : 1799 })), { conductivity: 1820 }]))
  check("평소 범위 이탈: 통계로는 벗어나도 실무상 작은 차이(0.02 mS/cm)는 잡지 않는다", only(devTiny, "conductivity").length === 0, JSON.stringify(devTiny.anomalies))
} catch (e) {
  check("lib/agri-anomaly.ts 를 불러 재가동 맥락을 확인한다", false, String(e?.message ?? e).split("\n")[0])
}

console.log(`\n${pass} 통과, ${fail} 실패`)
process.exit(fail ? 1 : 0)
