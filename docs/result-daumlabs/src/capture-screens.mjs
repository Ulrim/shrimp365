// 스마트팜 결과보고서 **제2부(노지 재해위험 AI)** 의 화면 그림을 실제 화면에서 뜬다.
// 제1부(수경재배) 16장은 docs/delivery-daumlabs/src/capture-agri-screens.mjs 가 뜬다.
//
// 왜 손으로 그리지 않나
// ---------------------
// 화면 시안을 그려 넣으면 그 순간부터 실물과 어긋나고, 받는 쪽이 실제 화면을
// 열어 보면 다른 그림이 나온다. 여기서는 **병합된 그 코드**를 그대로 빌드해
// 띄워서 찍는다. 화면을 고치면 이 스크립트를 다시 돌리는 것만으로 그림이 따라온다.
// 틀(흉내 Supabase · 창 높이 재기 · 2배 배율)은 docs/delivery-daumlabs/src/
// capture-agri-screens.mjs 의 것을 가져와, 노지 화면이 읽는 자료 넷을 더했다:
//
//   field_risk_judgements      판단 행(위험 5종 × 전망 2개, 정시 격자)
//   rpc/field_monthly_report   월간 집계 — field_report.sql 의 세는 규칙을 JS 로 옮긴 것
//   field_edge_settings        화면 설정 + 엣지 적용 보고
//   field_edge_settings_log    변경 이력
//
// 자료는 어디서 오나 — 그리고 왜 그것을 밝혀야 하나
// -------------------------------------------------
// 운영 Supabase 에 붙지 않는다. 남의 농장 실데이터를 보고서에 실을 수 없고,
// 서비스 롤 키를 여기 둘 수도 없다. 대신 **지어낸 자료**를 흉내 서버가 돌려준다.
// 기온·강수·바람을 식으로 만들고(자리마다 늘 같은 값), 거기서 위험 등급을 정하고,
// 조치 문자열은 엣지(openfield/src/ofdf/action/recommend.py)가 실제로 내는
// 글자 그대로를 쓴다. 엣지가 지금 내는 등급은 정상·주의·경계 셋뿐이라
// (cli.py LEVEL_NAMES) 긴급(3)은 만들지 않는다.
//
// 그래서 이 그림들은 "화면이 이렇게 생겼다"의 증빙이지 "현장에서 이 값이
// 나왔다"의 증빙이 **아니다**. 그림 속 건수·비율을 성과로 인용하면 안 된다.
// 월간 집계 숫자도 여기 JS 가 센 것이다 — SQL 자체가 맞는지는
// scripts/check-field-report-sql.sh 가 진짜 PostgreSQL 로 따로 본다.
//
// 화면은 **찍는 시각 기준**이다(기간 단추·"지난달"·진행 중 표시가 지금을 읽는다).
// 달이 바뀐 뒤 다시 돌리면 아래 FIXED 달력(2026-10-27 ~)과 어긋난다.
//
// 실행 (저장소 뿌리에서, 3~6분):
//
//     FARM_NAME=… FARM_LOCATION=… FARM_OWNER=… FARM_NO_COORDS=1 OUT_DIR=docs/result-daumlabs/assets \
//       node docs/delivery-daumlabs/src/capture-agri-screens.mjs   # 제1부 16장 + 빌드(견본 값은 README 부록 C)
//     SKIP_BUILD=1 node docs/result-daumlabs/src/capture-screens.mjs                                # 제2부 11장
//     node docs/result-daumlabs/src/capture-screens.mjs                                             # 이것만 (빌드 포함)
//     PRINT_DATA=1 node docs/result-daumlabs/src/capture-screens.mjs   # 자료만 확인
//
// 결과: docs/result-daumlabs/assets/21..31_*.png (2배 배율) · evidence/10_위험사례_CSV견본.csv
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readdirSync, mkdirSync, statSync, existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..", "..", "..")
const OUT = path.resolve(HERE, "..", "assets")
const EVIDENCE = path.resolve(HERE, "..", "evidence")
mkdirSync(OUT, { recursive: true })
mkdirSync(EVIDENCE, { recursive: true })

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  try {
    const root = "/opt/pw-browsers"
    for (const dir of readdirSync(root).filter((d) => d.startsWith("chromium-"))) {
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
        const p = `${root}/${dir}/${sub}`
        if (existsSync(p)) return p
      }
    }
  } catch { /* playwright 가 알아서 찾게 둔다 */ }
  return undefined
}

// 포트는 다움랩스 캡처(docs/delivery-daumlabs/src/capture-agri-screens.mjs)와 **같게** 둔다.
// 흉내 서버 주소가 빌드에 박히므로, 주소가 같아야 빌드 한 번으로 두 캡처를 이어 돌릴 수 있다
// (그쪽을 먼저 돌리고 이쪽은 SKIP_BUILD=1). 둘을 동시에 돌리지는 못한다.
const STUB_PORT = 54341
const APP_PORT = 3141
const ANON_KEY = "capture-anon-key"
const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
// 가짜 주소다. 테스트 계정 목록(lib/mock-data)에 없는 주소여야 화면이 실데이터 경로를 탄다.
const EMAIL = "sample-owner@example.com"
const FARM_ID = "a1111111-1111-4111-8111-111111111111"
const TANK_NFT = "b2222222-2222-4222-8222-222222222221"
const TANK_FIELD = "b2222222-2222-4222-8222-222222222229"
const DEV_NFT = "c3333333-3333-4333-8333-333333333331"
const DEV_FIELD = "c3333333-3333-4333-8333-333333333339"

const MIN = 60_000
const HOUR = 3_600_000
const KST = 9 * HOUR
const NOW = Math.floor(Date.now() / MIN) * MIN
const iso = (ms) => new Date(ms).toISOString()
const round = (v, d) => Number(v.toFixed(d))
const sin24 = (hours) => Math.sin((2 * Math.PI * hours) / 24)
/** KST 달력 시각 → ms. */
const kst = (y, mo, d, h = 0) => Date.UTC(y, mo - 1, d, h) - KST

/** 자리마다 늘 같은 값이 나오는 잡음(-1~1). 돌릴 때마다 그림이 달라지면 안 된다. */
function jitter(ms, salt) {
  const x = Math.sin((ms / 600_000) * 12.9898 + salt * 78.233) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

// ── 농장·베드 ───────────────────────────────────────────────────────────────
// 이름에 "견본"을 넣는다 — 그림만 따로 돌아다녀도 지어낸 자료임이 보이게.
const farm = {
  id: FARM_ID, user_id: USER_ID,
  name: "견본 농장 (지어낸 자료)",
  location: "(견본)", owner_name: "견본", area: 990,
  latitude: null, longitude: null,
  farm_type: "agriculture",
  created_at: iso(NOW - 200 * 24 * HOUR),
}
const tankBase = {
  farm_id: FARM_ID, volume: 0, status: "active",
  stocking_density: 0, shrimp_count: 0, cycle_day: 0, stocking_date: null, harvest_date: null,
  target_ec: null, ec_tolerance: 100, target_ph: null, ph_tolerance: 0.5,
  created_at: iso(NOW - 190 * 24 * HOUR), farms: farm,
}
const tanks = [
  // 수경재배 베드 — 이 베드를 고르면 노지 카드·링크가 **안 보인다**는 것을 같이 보이려고 둔다.
  { ...tankBase, id: TANK_NFT, name: "1번 베드 (수경재배·견본)", tank_type: "실내", volume: 900, target_ec: 1800, target_ph: 6.0 },
  { ...tankBase, id: TANK_FIELD, name: "노지 대파 포장 (견본)", tank_type: "노지" },
]

// 수경재배 베드의 양액 측정 — 3일·10분 간격. 모니터링 화면이 비지 않게 하는 용도뿐이다.
const READINGS = []
for (let t = NOW - 72 * HOUR; t <= NOW; t += 10 * MIN) {
  const h = (t - NOW) / HOUR + 720
  READINGS.push({
    id: `${TANK_NFT}:${t}`, tank_id: TANK_NFT, device_id: DEV_NFT,
    temperature: round(22.9 + 0.8 * sin24(h - 9) + jitter(t, 2) * 0.25, 2),
    ph: round(6.0 + 0.12 * sin24(h) + jitter(t, 4) * 0.04, 2),
    do_level: round(7.0 + 0.6 * sin24(h - 15) + jitter(t, 3) * 0.3, 2),
    conductivity: round(1800 + 55 * sin24(h) + jitter(t, 1) * 25, 1),
    flow_rate: round(12 + 0.25 * sin24(h) + jitter(t, 5) * 0.2, 2),
    diff_pressure: round(9 + jitter(t, 6) * 0.4, 2),
    salinity: null, ammonia: null, nitrite: null, nitrate: null, alkalinity: null, turbidity: null,
    recorded_at: iso(t), created_at: iso(t),
  })
}
const lastReading = READINGS.at(-1)
const devices = [
  {
    id: DEV_NFT, tank_id: TANK_NFT, name: "견본 수집기", device_type: "multi", api_key: "(미표시)", active: true,
    last_seen_at: iso(NOW - 3 * MIN), serial: "SAMPLE-0001", firmware: "1.7.0", agent_version: "1.9.4",
    update_to: null, update_status: null, update_message: null, update_status_at: null,
    last_payload: {
      sensors_on: "ph,do,ec,flow,dp",
      temperature: lastReading.temperature, ph: lastReading.ph, do_level: lastReading.do_level,
      conductivity: Math.round(lastReading.conductivity), flow_rate: lastReading.flow_rate,
      diff_pressure: lastReading.diff_pressure,
    },
    created_at: iso(NOW - 190 * 24 * HOUR),
  },
  {
    id: DEV_FIELD, tank_id: TANK_FIELD, name: "견본 노지 엣지", device_type: "multi", api_key: "(미표시)", active: true,
    last_seen_at: iso(NOW - 4 * MIN), serial: "SAMPLE-0009", firmware: "1.7.0", agent_version: "1.9.4",
    update_to: null, update_status: null, update_message: null, update_status_at: null,
    last_payload: {}, created_at: iso(NOW - 60 * 24 * HOUR),
  },
]

// ── 지어낸 날씨 → 판단 ──────────────────────────────────────────────────────
// 달력은 고정이다. 2026-10-27 00:00 KST 부터 지금의 정시까지 한 시간에 한 묶음.
const DATA_START = kst(2026, 10, 27, 0)
const DATA_END = Math.floor(NOW / HOUR) * HOUR
/** 서버에 판단이 안 올라온 구간(장비·회선 두절을 흉내). 가동률이 100% 가 아니게 된다. */
const OUTAGES = [
  [kst(2026, 11, 12, 2), kst(2026, 11, 12, 11)],
  [kst(2026, 11, 24, 13), kst(2026, 11, 25, 20)],
]
/** 비 — [시작, 끝, 최대 시간강수(mm)]. */
const RAINS = [
  [kst(2026, 11, 3, 15), kst(2026, 11, 4, 3), 3.2],
  [kst(2026, 11, 14, 9), kst(2026, 11, 15, 2), 9.5],
  [kst(2026, 11, 27, 20), kst(2026, 11, 28, 5), 2.1],
]
/** 돌풍이 분 밤 — L1 즉응규칙("전개 금지")이 AI 의 피복 전개를 막는 장면을 만든다. */
const GUSTS = [[kst(2026, 11, 19, 19), kst(2026, 11, 20, 1), 7.8]]

const kstHour = (t) => new Date(t + KST).getUTCHours()
const isNight = (t) => { const h = kstHour(t); return h >= 18 || h < 8 }

function rainAt(t) {
  for (const [a, b, peak] of RAINS) {
    if (t >= a && t < b) return round(Math.max(0.3, peak * Math.sin(Math.PI * (t - a) / (b - a)) + jitter(t, 11) * 0.3), 1)
  }
  return 0
}
/** 비가 그친 뒤 몇 시간째인가(비 오는 중이면 0, 해당 없으면 null). */
function sinceRain(t) {
  for (const [a, b] of RAINS) {
    if (t >= a && t < b) return 0
    if (t >= b && t < b + 16 * HOUR) return (t - b) / HOUR
  }
  return null
}
function weather(t) {
  const day = (t - DATA_START) / (24 * HOUR)
  const h = kstHour(t)
  const rain = rainAt(t)
  const wet = sinceRain(t)
  // 늦가을로 가며 내려가는 일평균 + 9일 주기 기압골 + 12월 초 한기.
  const mean = 13 - 0.22 * day + 3.5 * Math.sin((2 * Math.PI * day) / 9) - (t >= kst(2026, 12, 1, 0) ? 3.5 : 0)
  const amp = rain > 0 ? 1.5 : 5.5
  const tAir = round(mean + amp * Math.cos((2 * Math.PI * (h - 15)) / 24) + jitter(t, 21) * 0.5, 1)
  let wind = 1.6 + 1.1 * Math.max(0, sin24(h - 9)) + jitter(t, 22) * 0.5
  for (const [a, b, g] of GUSTS) if (t >= a && t < b) wind = g * 0.62 + jitter(t, 23) * 0.3
  const gust = GUSTS.find(([a, b]) => t >= a && t < b)?.[2] ?? null
  // 맑고 바람 없는 밤에는 잎 온도가 기온보다 더 떨어진다(복사냉각).
  const canopy = round(tAir - (isNight(t) && rain === 0 && wind < 3 ? 1.9 : isNight(t) ? 0.6 : -0.8), 1)
  const rh = round(Math.min(98, Math.max(35, rain > 0 ? 95 + jitter(t, 24) * 2 : 68 - 2.6 * (tAir - mean) + (wet !== null ? 14 - wet : 0))), 0)
  const solar = round(Math.max(0, (rain > 0 ? 120 : 520) * Math.sin((Math.PI * (h - 7)) / 10.5)) * (h >= 7 && h <= 17 ? 1 : 0), 0)
  const leaf = round(rain > 0 ? 1 : wet !== null ? Math.max(0, 1 - wet / 12) : rh >= 92 ? 0.6 : 0, 2)
  const soil = round(Math.min(46, 27 + (wet !== null ? Math.max(0, 14 - wet * 0.8) : 0) + jitter(t, 25) * 0.6), 1)
  return {
    gust,
    env: {
      t_air: tAir, canopy_temp: canopy, rh, leaf_wetness: leaf, solar_w: solar, rain,
      soil_moisture: soil, soil_index: round(Math.min(1, soil / 45), 2), wind_speed: round(Math.max(0.2, wind), 1),
    },
  }
}

const RISKS = ["heat_dry", "rain_wet", "disease", "frost", "compound"]
const LEVEL_NAMES = ["정상", "주의", "경계"]
const LABELS = {
  t_air: "기온", canopy_temp: "초관부 온도", rh: "상대습도", leaf_wetness: "엽면습윤",
  rain: "시간 강수", soil_moisture: "토양수분", wind_speed: "풍속", tmin_forecast: "예보 최저기온",
}

/** 전망 시각(t+h)의 "앞으로 있을 날씨"로 등급을 정한다. */
function levelsAt(t, horizon) {
  const f = weather(t + horizon * HOUR).env
  const wet = sinceRain(t + horizon * HOUR)
  const lv = { heat_dry: 0, rain_wet: 0, disease: 0, frost: 0, compound: 0 }
  if (f.rain >= 4) lv.rain_wet = 2
  else if (f.rain >= 0.5 || (wet !== null && wet > 0 && wet <= 5 && f.soil_moisture >= 38)) lv.rain_wet = 1
  if (wet !== null && f.t_air >= 7 && f.t_air <= 22) {
    if (f.leaf_wetness >= 0.75 && f.rh >= 93 && wet === 0 && f.rain >= 5) lv.disease = 2
    else if (f.leaf_wetness >= 0.4) lv.disease = 1
  }
  if (isNight(t + horizon * HOUR) && f.rain === 0) {
    if (f.canopy_temp <= 0.5) lv.frost = 2
    else if (f.canopy_temp <= 2.5) lv.frost = 1
  }
  const active = ["rain_wet", "disease", "frost"].filter((r) => lv[r] >= 1)
  if (active.length >= 2) lv.compound = Math.max(...active.map((r) => lv[r]))
  return lv
}
const confidenceOf = (t, risk, horizon) =>
  round(0.80 + jitter(t, 31 + RISKS.indexOf(risk) * 2 + horizon) * 0.14, 2)

function evidenceOf(risk, env, t) {
  const item = (feature, value, contribution) => ({ feature, label: LABELS[feature], value, contribution })
  if (risk === "frost") return [item("canopy_temp", env.canopy_temp, 0.41), item("tmin_forecast", round(env.canopy_temp - 0.8 + jitter(t, 41) * 0.3, 1), 0.27), item("wind_speed", env.wind_speed, 0.12)]
  if (risk === "rain_wet") return [item("rain", env.rain, 0.44), item("soil_moisture", env.soil_moisture, 0.23), item("rh", env.rh, 0.11)]
  if (risk === "disease") return [item("leaf_wetness", env.leaf_wetness, 0.39), item("rh", env.rh, 0.25), item("t_air", env.t_air, 0.1)]
  if (risk === "compound") return [item("rain", env.rain, 0.3), item("leaf_wetness", env.leaf_wetness, 0.22), item("canopy_temp", env.canopy_temp, 0.15)]
  return []
}

// 구동부가 달린 장치 — openfield/configs/weather.yaml edge.installed_devices 와 같다.
const INSTALLED = ["관수밸브", "전 구동부", "해당 구동부"]
const NO_ACTUATOR = "구동부 미설치 — 농가가 직접"
const RISK_KO = { rain_wet: "강우·과습", disease: "병해", frost: "서리" }

/** 그 주기의 조치 전체 — recommend.decide 의 순서(L1 → L2, 거부, 구동부 미설치 권고)를 따른다.
 *  장치·명령·사유는 recommend.py 의 글자 그대로다. */
function actionsAt(t) {
  const { env, gust } = weather(t)
  const lv = levelsAt(t, 3)
  const out = []
  const push = (device, command, layer, reason, riskType, advisory = false) =>
    out.push({ device, command, layer, reason, risk_type: riskType, executed: false, rejected_by: null, advisory })

  // L1 현장 즉응규칙
  if (gust !== null && gust >= 7) push("차광막·피복", "전개 금지", 1, `3초 순간최대풍속 ${gust.toFixed(1)}m/s`, null)
  if (env.rain >= 0.5) {
    push("관수밸브", "관수 즉시 중단", 1, "강우 감지", null)
    push("살수", "살수 즉시 중단", 1, "강우 감지", null)
    push("차광막", "차광 회수", 1, "젖은 차광망은 풍하중이 커짐", null)
  }
  // L2 AI
  const ai = (risk, rows) => {
    if (lv[risk] < 1) return
    const score = confidenceOf(t, risk, 3)
    const below = score < 0.70
    for (const [device, command, reason] of rows) {
      push(device, command, 2, below ? `${reason} (신뢰도 ${score.toFixed(2)} — 농가 승인 후 실행)` : reason, risk, below)
    }
  }
  ai("rain_wet", [
    ["관수밸브", "관수 중단", "강우·과습 예상 — 과습 가중 방지"],
    ["살수", "살수 금지", "강우 중 살수 중복 방지"],
    ["알림", "배수로·고랑 확인, 무름·뿌리피해 예찰", "과습 지속 시 뿌리활력 저하"],
  ])
  ai("disease", [
    ["살수", "살수 금지", "잎 젖음 시간 연장 방지"],
    ["알림", "노균병·잎마름병 예찰·방제 준비", "엽면습윤 지속 + 고습 — 병해 유리환경"],
    ...(lv.disease >= 2 ? [["알림", "방제 일정 조정 권고", "경계 등급 도달"]] : []),
  ])
  ai("frost", [
    isNight(t) ? ["야간피복", "야간 피복 전개", "초관부 복사냉각으로 서리 예상"] : ["야간피복", "일몰 후 피복 준비", "주간 전개는 광 부족을 유발"],
    ["관수밸브", "야간·새벽 관수 금지", "관수가 동결피해를 키움"],
    ["알림", "서리 경보 — 익일 동해 예찰", "잎 끝 황화·동해 확인"],
  ])
  const detail = ["rain_wet", "disease", "frost"].filter((r) => lv[r] >= 1).map((r) => `${RISK_KO[r]} ${LEVEL_NAMES[lv[r]]}`).join(" / ")
  ai("compound", [
    ["관수밸브", "관수 중단 유지", detail],
    ["살수", "살수 금지", detail],
    ["알림", "방제 준비·배수 확인·야간 피복 권고 동시 발송", detail],
  ])

  // 같은 `장치 명령` 은 한 번만(_deduplicate), 상위 계층의 금지에 걸리면 거부(_is_blocked).
  const seen = new Set()
  const resolved = out.filter((a) => { const k = `${a.device} ${a.command}`; if (seen.has(k)) return false; seen.add(k); return true })
  const forbid = resolved.find((a) => a.layer === 1 && a.command === "전개 금지")
  for (const a of resolved) {
    if (forbid && a.layer === 2 && a.device === "야간피복" && a.command.includes("전개")) {
      a.rejected_by = `L1 '${forbid.device} ${forbid.command}' 우선 (${forbid.reason})`
    }
  }
  // 구동부가 없는 장치는 거부가 아니라 권고다 — 사람이 직접 한다.
  for (const a of resolved) {
    if (a.rejected_by || a.device === "알림" || INSTALLED.includes(a.device)) continue
    a.advisory = true
    if (!a.reason.includes(NO_ACTUATOR)) a.reason = `${a.reason} (${NO_ACTUATOR})`
  }
  for (const a of resolved) a.executed = a.rejected_by === null && !a.advisory
  return resolved
}

const inOutage = (t) => OUTAGES.some(([a, b]) => t >= a && t < b)

const JUDGEMENTS = []
for (let t = DATA_START; t <= DATA_END; t += HOUR) {
  if (inOutage(t)) continue
  const { env } = weather(t)
  const actions = actionsAt(t)
  for (const horizon of [1, 3]) {
    const lv = levelsAt(t, horizon)
    for (const risk of RISKS) {
      const level = lv[risk]
      JUDGEMENTS.push({
        id: `j-${t / HOUR}-${risk}-${horizon}`,
        tank_id: TANK_FIELD, device_id: DEV_FIELD, ts: iso(t),
        risk, horizon_h: horizon, level, level_name: LEVEL_NAMES[level],
        confidence: confidenceOf(t, risk, horizon),
        model_version: "ofdf-weather-0.1.0",
        expected_onset: level >= 1 ? iso(t + horizon * HOUR) : null,
        evidence: level >= 1 ? evidenceOf(risk, weather(t + horizon * HOUR).env, t) : [],
        actions, environment: env,
        // mode 칸은 비운다 — 설정 연동(엣지 새 버전) 전에 올라온 행이 이 모양이다.
        // 그래서 리포트의 권고모드 비율에 "산출값" 꼬리표가 붙는다.
        mode: null,
        created_at: iso(t + 2 * MIN),
      })
    }
  }
}

/** field_monthly_report(supabase/migrations/field_report.sql)의 세는 규칙을 그대로 옮겼다.
 *  이 베드에는 장치가 하나라 (device_id, ts) 는 ts 로 줄여 센다. */
function monthlyReport({ p_tank_id, p_month }) {
  const [y, mo] = String(p_month).split("-").map(Number)
  const start = kst(y, mo, 1), end = kst(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1)
  const until = Math.min(end, Math.max(start, Date.now()))
  const rows = JUDGEMENTS.filter((j) => j.tank_id === p_tank_id && Date.parse(j.ts) >= start && Date.parse(j.ts) < end)
  const cycles = new Map()          // ts → 그 시각의 한 행
  const lowConf = new Set()
  const riskCounts = {}
  for (const j of rows) {
    if (!cycles.has(j.ts)) cycles.set(j.ts, j)
    if (j.horizon_h === 3 && j.level >= 1) {
      riskCounts[`${j.risk}_${j.level}`] = (riskCounts[`${j.risk}_${j.level}`] ?? 0) + 1
      if (j.confidence < 0.70) lowConf.add(j.ts)
    }
  }
  let executed = 0, rejected = 0
  for (const j of cycles.values()) {
    executed += j.actions.filter((a) => a.executed === true).length
    rejected += j.actions.filter((a) => (a.rejected_by ?? "") !== "").length
  }
  const ts = [...cycles.keys()].sort()
  return {
    month: `${y}-${String(mo).padStart(2, "0")}`,
    period_start: iso(start), period_end: iso(end),
    in_progress: Date.now() >= start && Date.now() < end,
    cycles: cycles.size,
    first_ts: ts[0] ?? null, last_ts: ts.at(-1) ?? null,
    hours_with_data: cycles.size,
    hours_total: Math.ceil((until - start) / HOUR),
    risk_counts: riskCounts,
    executed, rejected,
    advisory_cycles: [...cycles.keys()].filter((k) => lowConf.has(k)).length,
    advisory_basis: cycles.size === 0 ? null : "derived",
    devices: cycles.size === 0 ? 0 : 1,
  }
}

// ── 화면 설정 + 변경 이력 ───────────────────────────────────────────────────
// 0.70 → 0.85 로 올렸다가 0.80 으로 **내린** 이력을 둔다(양방향이 이력에 남는다는 것).
const SETTINGS = [{
  tank_id: TANK_FIELD, confidence_threshold: 0.80, advisory_only: false, version: 3,
  updated_by: USER_ID, updated_at: iso(kst(2026, 12, 2, 10) + 12 * MIN),
  applied_version: 3, applied_at: iso(NOW - 4 * MIN),
  applied_values: { confidence_threshold: 0.80, advisory_only: false, installed_devices: INSTALLED },
}]
const logRow = (n, version, field, oldValue, newValue, at) => ({
  id: `log-${n}`, tank_id: TANK_FIELD, version, field, old_value: oldValue, new_value: newValue,
  changed_by: USER_ID, changed_by_email: EMAIL, changed_at: iso(at),
})
const SETTINGS_LOG = [
  logRow(1, 1, "confidence_threshold", "0.70", "0.85", kst(2026, 12, 2, 9) + 5 * MIN),
  logRow(2, 2, "advisory_only", "false", "true", kst(2026, 12, 2, 9) + 31 * MIN),
  logRow(3, 3, "confidence_threshold", "0.85", "0.80", kst(2026, 12, 2, 10) + 12 * MIN),
  logRow(4, 3, "advisory_only", "true", "false", kst(2026, 12, 2, 10) + 12 * MIN),
]

// ── 흉내 낸 Supabase (PostgREST 최소 구현) ──────────────────────────────────
const TABLES = {
  farms: () => [{ ...farm, tanks: [{ count: tanks.length }] }],
  tanks: () => tanks,
  sensor_devices: () => devices,
  alerts: () => [],
  journal_entries: () => [],
  water_quality_readings: () => READINGS,
  profiles: () => [{ id: USER_ID, name: "견본 계정", role: "farmer", plan: "pro", plan_expires_at: null, ui_mode: "agriculture" }],
  field_risk_judgements: () => JUDGEMENTS,
  field_edge_settings: () => SETTINGS,
  field_edge_settings_log: () => SETTINGS_LOG,
  farm_viewers: () => [],
}

/** `col=eq.v` · `in.(..)` · `gte.` · `lte.` 만 본다. 숫자 칸은 숫자로 견준다(level=gte.1). */
function applyFilters(rows, params) {
  const skip = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict", "columns"])
  const cmp = (a, b) => (typeof a === "number" ? a - Number(b) : String(a) < b ? -1 : String(a) > b ? 1 : 0)
  for (const [key, raw] of params.entries()) {
    if (skip.has(key)) continue
    const [op, ...rest] = raw.split(".")
    const val = rest.join(".")
    if (op === "eq") rows = rows.filter((r) => String(r[key]) === val)
    else if (op === "in") {
      const set = new Set(val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")))
      rows = rows.filter((r) => set.has(String(r[key])))
    } else if (op === "gte") rows = rows.filter((r) => cmp(r[key], val) >= 0)
    else if (op === "lte") rows = rows.filter((r) => cmp(r[key], val) <= 0)
    else if (op === "not") rows = []   // .not("env_sensors","is",null) — 환경 칸은 없다
  }
  return rows
}

function applyOrderLimit(rows, params) {
  const order = params.get("order")
  if (order) {
    for (const part of order.split(",").reverse()) {
      const [col, ...mods] = part.split(".")
      const desc = mods.includes("desc")
      rows = [...rows].sort((a, b) => {
        const x = a[col], y = b[col]
        if (x === y) return 0
        return (x > y ? 1 : -1) * (desc ? -1 : 1)
      })
    }
  }
  // `.range(a, b)` 는 offset·limit 로 온다 — 위험 사례 조회가 1,000행씩 쪽을 넘긴다.
  const offset = Number(params.get("offset") ?? 0)
  const limit = params.get("limit")
  if (offset || limit) rows = rows.slice(offset, limit ? offset + Number(limit) : undefined)
  return rows
}

/** wq_series(p_tank, p_hours, p_device) — SQL 과 같은 칸 폭(240점 상한)으로 묶는다. */
function wqSeries({ p_tank, p_hours, p_device }) {
  const sec = Math.max(60, Math.ceil((p_hours * 3600) / 240))
  const since = NOW - Math.min(Math.max(p_hours, 1), 24 * 366) * HOUR
  const buckets = new Map()
  for (const r of READINGS) {
    const t = new Date(r.recorded_at).getTime()
    if (r.tank_id !== p_tank || t <= since || (p_device && r.device_id !== p_device)) continue
    const key = Math.floor(t / 1000 / sec) * sec
    const acc = buckets.get(key) ?? { bucket: key, device_id: r.device_id, n: 0, sum: {} }
    for (const k of ["temperature", "ph", "do_level", "conductivity", "flow_rate", "diff_pressure"]) acc.sum[k] = (acc.sum[k] ?? 0) + r[k]
    acc.n += 1
    buckets.set(key, acc)
  }
  return [...buckets.values()].sort((a, b) => a.bucket - b.bucket).map((a) => ({
    recorded_at: iso(a.bucket * 1000), device_id: a.device_id,
    temperature: a.sum.temperature / a.n, ph: a.sum.ph / a.n, do_level: a.sum.do_level / a.n,
    conductivity: a.sum.conductivity / a.n, flow_rate: a.sum.flow_rate / a.n, diff_pressure: a.sum.diff_pressure / a.n,
    salinity: null, ammonia: null, nitrite: null, nitrate: null, alkalinity: null, turbidity: null,
    sample_count: a.n,
  }))
}

/** 요청 하나의 답. 흉내 서버(서버 라우트가 부른다)와 브라우저 가로채기가 **같은 함수**를 쓴다. */
function answer(pathname, params, body, accept) {
  if (pathname === "/rest/v1/rpc/wq_series") return wqSeries(body ?? {})
  if (pathname === "/rest/v1/rpc/field_monthly_report") return monthlyReport(body ?? {})
  if (pathname.startsWith("/rest/v1/rpc/")) return []
  const make = TABLES[pathname.replace("/rest/v1/", "")]
  if (!make) return []
  const rows = applyOrderLimit(applyFilters(make(), params), params)
  // `.single()` 은 Accept 헤더로 "객체 하나"를 요구한다 — 배열을 돌려주면 화면이 깨진다.
  if ((accept ?? "").includes("pgrst.object")) return rows[0] ?? null
  return rows
}

const userJson = {
  id: USER_ID, aud: "authenticated", email: EMAIL,
  app_metadata: {}, user_metadata: {}, created_at: iso(NOW - 200 * 24 * HOUR),
}

const stub = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${STUB_PORT}`)
  const chunks = []
  req.on("data", (c) => chunks.push(c))
  req.on("end", () => {
    const json = (code, value) => {
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      })
      res.end(JSON.stringify(value))
    }
    if (url.pathname === "/auth/v1/user") {
      const auth = req.headers.authorization ?? ""
      if (!auth.startsWith("Bearer ") || auth === `Bearer ${ANON_KEY}`) return json(401, { message: "no session" })
      return json(200, userJson)
    }
    let body = null
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null } catch { /* 본문 없음 */ }
    json(200, answer(url.pathname, url.searchParams, body, req.headers.accept))
  })
})

function sessionCookieValue() {
  const session = {
    access_token: "capture-access-token", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "capture-refresh",
    user: userJson,
  }
  return `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`
}

// 키는 전부 이 캡처에서만 쓰는 가짜 값이다 — 진짜 Supabase 에 닿지 않는다.
const APP_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${STUB_PORT}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: "capture-service-key",
  VERCEL: "1",
}

// 자료만 확인하는 모드 — 빌드·캡처 없이 지어낸 값이 의도대로 나왔는지 본다.
if (process.env.PRINT_DATA) {
  const risky = JUDGEMENTS.filter((j) => j.level >= 1)
  console.log(`판단 ${JUDGEMENTS.length}행 (${JUDGEMENTS[0].ts} ~ ${JUDGEMENTS.at(-1).ts}), 주의 이상 ${risky.length}행`)
  for (const m of ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]) {
    console.log(m, JSON.stringify(monthlyReport({ p_tank_id: TANK_FIELD, p_month: m })))
  }
  const last = JUDGEMENTS.filter((j) => j.ts === JUDGEMENTS.at(-1).ts)
  console.log("지금:", last.map((j) => `${j.risk}/${j.horizon_h}h=${j.level}`).join(" "))
  console.log("지금 조치:", JSON.stringify(last[0].actions, null, 1))
  console.log("거부가 든 시각 수:", new Set(JUDGEMENTS.filter((j) => j.actions.some((a) => a.rejected_by)).map((j) => j.ts)).size)
  process.exit(0)
}

if (!process.env.SKIP_BUILD) {
  console.log("흉내 서버 주소로 빌드합니다(2~4분)…")
  const build = spawn("npx", ["next", "build"], {
    cwd: ROOT, env: { ...process.env, ...APP_ENV, NODE_ENV: "production" },
    stdio: ["ignore", "ignore", "inherit"],
  })
  const [code] = await once(build, "exit")
  if (code !== 0) { console.error("빌드 실패"); process.exit(1) }
}

stub.listen(STUB_PORT)
await once(stub, "listening")

const server = spawn("npx", ["next", "start", "--port", String(APP_PORT)], {
  cwd: ROOT, detached: true,
  env: { ...process.env, ...APP_ENV, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
})
const serverLog = []
server.stdout.on("data", (d) => serverLog.push(String(d)))
server.stderr.on("data", (d) => serverLog.push(String(d)))

const app = (p) => `http://127.0.0.1:${APP_PORT}${p}`
async function waitForApp(timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try { await fetch(app("/api/version"), { redirect: "manual" }); return true }
    catch { await new Promise((r) => setTimeout(r, 400)) }
  }
  return false
}

const shots = []
let browser

/** 화면 한 장. 이 앱의 스크롤 컨테이너는 <main> 안쪽이라 fullPage 로는 아래가 안 찍힌다.
 *  내용 높이만큼 **창을 키워** 한 장에 담는다(재는 법은 다움랩스 캡처와 같다 — main 의
 *  자식 높이 합). 다이얼로그처럼 창 한가운데 뜨는 것은 fixed 로 창 높이를 고정한다. */
async function shoot(page, name, width, { max = 3800, min = 1000, fixed = 0, clip = null } = {}) {
  const measure = () => page.evaluate(() => {
    const main = document.querySelector("main")
    if (!main) return null
    const cs = getComputedStyle(main)
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    const kids = [...main.children].reduce((s, el) => {
      const m = getComputedStyle(el)
      return s + el.getBoundingClientRect().height + parseFloat(m.marginTop) + parseFloat(m.marginBottom)
    }, 0)
    return Math.ceil(main.getBoundingClientRect().top + window.scrollY + kids + pad + 8)
  })
  if (fixed) {
    await page.setViewportSize({ width, height: fixed })
    await page.waitForTimeout(800)
  } else {
    for (let i = 0; i < 2; i++) {
      const h = Math.min(max, Math.max(min, (await measure()) ?? 900))
      await page.setViewportSize({ width, height: h })
      await page.waitForTimeout(900)
    }
  }
  const file = path.join(OUT, `${name}.png`)
  await page.waitForTimeout(700)
  await page.screenshot({ path: file, ...(clip ? { clip: await clip() } : {}) })
  shots.push(file)
  const { width: w, height: h } = page.viewportSize()
  console.log(`  찍음  ${name}.png  (${w}×${h} @2x · ${Math.round(statSync(file).size / 1024)} KB)`)
}

async function newContext(width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,          // 인쇄 기준 — 선례와 같은 규칙
    locale: "ko-KR", timezoneId: "Asia/Seoul",
    bypassCSP: true, acceptDownloads: true,
    isMobile: width < 600, hasTouch: width < 600,
  })
  await context.addInitScript(() => {
    try { localStorage.setItem("shrimp365_cookie_consent", "accepted") } catch { /* 저장 불가 */ }
  })
  await context.addCookies([
    { name: "sb-127-auth-token", value: sessionCookieValue(),
      domain: "127.0.0.1", path: "/", httpOnly: false, secure: false, sameSite: "Lax" },
    { name: "shrimp365_lang", value: "ko", domain: "127.0.0.1", path: "/", sameSite: "Lax" },
  ])
  const page = await context.newPage()
  const problems = []
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`))
  await page.route(`http://127.0.0.1:${STUB_PORT}/**`, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.pathname === "/auth/v1/user") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(userJson) })
    }
    let body = null
    try { body = req.postData() ? JSON.parse(req.postData()) : null } catch { /* 본문 없음 */ }
    route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify(answer(url.pathname, url.searchParams, body, req.headers()["accept"])),
    })
  })
  // 바깥 인터넷은 막는다 — 프록시 인증서 오류가 화면에 끼어든다.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  return { context, page, problems }
}

async function goto(page, p, wait = 3000) {
  await page.goto(app(p), { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(wait)
}

const Q = `?tank=${TANK_FIELD}`

/** 월 선택(Radix Select)에서 한 달을 고른다. */
async function pickMonth(page, month) {
  await page.getByRole("combobox", { name: /달|월/ }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(600)
  await page.getByRole("option", { name: month }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(1800)
}

/** 신뢰도 슬라이더를 0.01 씩 n 칸 내린다(키보드 — 사람이 하는 것과 같은 입력 경로). */
async function lowerConfidence(page, steps) {
  const slider = page.locator("#fs-conf")
  await slider.focus()
  for (let i = 0; i < steps; i++) await page.keyboard.press("ArrowLeft")
  await page.waitForTimeout(400)
}

try {
  if (!(await waitForApp())) {
    console.error("서버가 뜨지 않았습니다.\n" + serverLog.join(""))
    process.exitCode = 1
  } else {
    browser = await chromium.launch({
      executablePath: findChromium(),
      args: ["--no-sandbox", "--no-proxy-server"],
    })

    // ── 데스크톱 1440 ───────────────────────────────────────────────────
    const W = 1440
    const { context, page, problems } = await newContext(W, 1000)

    // 01 모니터링 — 노지 베드를 고르면 재해위험 카드 아래에 링크 줄이 선다.
    await goto(page, "/daumlabs/dashboard", 5000)
    await page.getByRole("button", { name: /노지 대파 포장/ }).first().click({ timeout: 20_000 })
    await page.waitForTimeout(3500)
    await shoot(page, "21_모니터링_노지베드", W)
    // 02 같은 화면에서 재해위험 카드 + "노지 기록" 링크 줄만 크게.
    await shoot(page, "22_모니터링_노지기록_바로가기", W, {
      clip: async () => {
        const card = await page.getByLabel("노지 재해위험", { exact: true }).first().boundingBox()
        const nav = await page.getByRole("navigation", { name: "노지 기록" }).boundingBox()
        const x = Math.max(0, card.x - 16), y = Math.max(0, card.y - 16)
        return { x, y, width: Math.min(W - x, card.width + 32), height: nav.y + nav.height + 16 - y }
      },
    })

    // 03 위험 사례 목록 — 기간·위험유형 필터와 CSV 단추. 기본 30일.
    await goto(page, `/daumlabs/field/cases${Q}`, 5000)
    await shoot(page, "23_위험사례_목록", W)

    // CSV 견본 — 화면의 [CSV 내보내기] 단추를 실제로 눌러 받은 파일 그대로.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 20_000 }),
      page.getByRole("button", { name: /CSV/ }).first().click(),
    ])
    const csvPath = path.join(EVIDENCE, "10_위험사례_CSV견본.csv")
    await download.saveAs(csvPath)
    console.log(`  받음  ${path.relative(ROOT, csvPath)}`)

    // 04 사례 하나를 펼친 모습 — 거부된 조치가 든 사례(돌풍 밤의 서리)를 고른다.
    await page.getByRole("button", { name: "추위·서리", exact: true }).click({ timeout: 20_000 })
    await page.waitForTimeout(900)
    const rows = page.locator("ul > li > button[aria-expanded]")
    const n = await rows.count()
    let opened = false
    for (let i = 0; i < n && !opened; i++) {
      await rows.nth(i).click()
      await page.waitForTimeout(350)
      if (await page.getByText(/우선 \(/).count()) opened = true
      else await rows.nth(i).click()
    }
    if (!opened && n) await rows.first().click()
    await page.waitForTimeout(600)
    await shoot(page, "24_위험사례_펼침", W)

    // 05 월간 리포트 — 기본이 지난달(자료 있는 달). "숫자를 세는 법"을 펼쳐 둔다.
    await goto(page, `/daumlabs/field/report${Q}`, 5000)
    await page.locator("details > summary").first().click()
    await page.waitForTimeout(500)
    await shoot(page, "25_월간리포트_자료있는달", W)

    // 06 자료 없는 달 — 타일·표 없이 "자료 없음" 한 장.
    await pickMonth(page, "2026-09")
    await shoot(page, "26_월간리포트_자료없는달", W)

    // 07 설정 화면 — 바꿀 수 있는 값 둘, 적용 상태, 바꿀 수 없는 것, 변경 이력.
    await goto(page, `/daumlabs/field/settings${Q}`, 5000)
    await shoot(page, "27_노지설정", W)
    // 08 변경 이력 표만 크게.
    await shoot(page, "28_노지설정_변경이력", W, {
      clip: async () => {
        const box = await page.locator("section[aria-labelledby='fs-history']").boundingBox()
        return { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24 }
      },
    })

    // 09 신뢰도를 내릴 때의 확인 창 — 0.80 → 0.72, 경고 문구가 뜬다. 저장은 누르지 않는다.
    await lowerConfidence(page, 8)
    await page.getByRole("button", { name: "저장", exact: true }).click({ timeout: 20_000 })
    await page.waitForTimeout(1200)
    await shoot(page, "29_노지설정_내릴때_확인창", W, { fixed: 900 })
    await page.keyboard.press("Escape")
    await context.close()

    // ── 모바일 390 (농가는 휴대폰으로 본다) ─────────────────────────────
    const MW = 390
    const m = await newContext(MW, 844)
    await goto(m.page, `/daumlabs/field/cases${Q}`, 5000)
    // 30일치는 휴대폰에서 스무 장이 넘는 긴 목록이다 — 그림은 7일로 줄여 한눈에 들어오게 한다.
    await m.page.getByRole("button", { name: "7일", exact: true }).click({ timeout: 20_000 })
    await m.page.waitForTimeout(2500)
    await shoot(m.page, "30_모바일_위험사례", MW, { max: 2600, min: 560 })
    await goto(m.page, `/daumlabs/field/report${Q}`, 5000)
    await shoot(m.page, "31_모바일_월간리포트", MW, { max: 3200, min: 560 })
    await m.context.close()

    for (const p of [...problems, ...m.problems]) console.log(`  ⚠ ${p}`)
  }
} finally {
  if (browser) await browser.close()
  try { process.kill(-server.pid, "SIGTERM") } catch { server.kill("SIGTERM") }
  stub.close()
}

console.log(`\n${shots.length}장을 ${path.relative(ROOT, OUT)} 에 넣었습니다.`)
console.log("※ 화면 자료는 지어낸 값입니다 — \"화면이 이렇게 생겼다\"의 증빙이지")
console.log("  \"현장에서 이 값이 나왔다\"의 증빙이 아닙니다. 그림 속 수치를 성과로 인용하지 마십시오.")
