// 다움랩스 납품 패키지의 **화면 캡처**를 실제 화면에서 뜬다.
//
// 왜 손으로 그리지 않나
// ---------------------
// 화면 시안을 그려 넣으면 그 순간부터 실물과 어긋나고, 받는 쪽이 실제 화면을
// 열어 보면 다른 그림이 나온다. 여기서는 **운영에 올라간 그 코드**를 그대로
// 띄워서 찍는다. 화면을 고치면 이 스크립트를 다시 돌리는 것만으로 납품 이미지가
// 따라온다. (docs/result-03-bluestartup/src/capture-screens.mjs 와 같은 방법이다.)
//
// 자료는 어디서 오나 — 그리고 왜 그것을 밝혀야 하나
// -------------------------------------------------
// 운영 Supabase 에 붙지 않는다. 남의 농장 실데이터를 보고서에 실을 수 없고,
// 서비스 롤 키를 여기 둘 수도 없다. 대신 **만들어 낸 자료**를 흉내 서버가
// 돌려준다 — 7일·10분 간격의 양액 측정 6종, 베드 2개, 기기 2대, 알림 4건.
// 값 생성식은 supabase/migrations/agriculture_demo_seed.sql 의 것을 옮겨
// 왔다(그쪽 random() 자리에는 자리마다 늘 같은 값이 나오는 잡음을 쓴다 —
// 돌릴 때마다 그림이 달라지면 납품한 이미지와 다시 뜬 이미지가 어긋난다).
//
// 그래서 이 이미지들은 "화면이 이렇게 생겼다"의 증빙이지 "현장에서 이 값이
// 나왔다"의 증빙이 **아니다**. README 의 캡션에 그대로 적어 두었다.
//
// 지도 타일(OpenStreetMap)은 바깥 인터넷이라 막는다 — 농장 지도 카드는 회색
// 바탕에 마커만 보인다. 실제 배포에서는 타일이 깔린다.
//
// 실행 (저장소 뿌리에서, 3~6분):
//
//     node docs/delivery-daumlabs/src/capture-agri-screens.mjs
//     SKIP_BUILD=1 node docs/delivery-daumlabs/src/capture-agri-screens.mjs
//
// 결과: docs/delivery-daumlabs/assets/*.png  (인쇄용 2배 배율)
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readdirSync, mkdirSync, statSync, existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..", "..", "..")
// OUT_DIR 로 출력 폴더를 바꿀 수 있다 — 결과보고서(docs/result-daumlabs)가 같은 화면을
// 자기 폴더에 다시 뜰 때 쓴다. 주지 않으면 이 납품 패키지의 assets/ 그대로다.
const OUT = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : path.resolve(HERE, "..", "assets")
mkdirSync(OUT, { recursive: true })

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  // 배포본에 따라 폴더 이름이 chrome-linux / chrome-linux64 로 갈린다.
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

// 블루스타트업 캡처(54331/3131)와 포트를 달리 둔다 — 둘을 같이 돌려도 안 부딪친다.
const STUB_PORT = 54341
const APP_PORT = 3141
const ANON_KEY = "capture-anon-key"
const USER_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
const EMAIL = "daumlabs@example.com"   // 테스트 계정 목록(lib/mock-data)에 없는 주소여야 농업 화면이 실데이터 경로를 탄다
const FARM_ID = "a1111111-1111-4111-8111-111111111111"
const TANK1 = "b2222222-2222-4222-8222-222222222221"
const TANK2 = "b2222222-2222-4222-8222-222222222222"
const DEV1 = "c3333333-3333-4333-8333-333333333331"
const DEV2 = "c3333333-3333-4333-8333-333333333332"

const NOW = Math.floor(Date.now() / 60_000) * 60_000   // 분에 맞춘다(시드의 date_trunc('minute') 와 같다)
const MIN = 60_000
const HOUR = 3_600_000
const iso = (ms) => new Date(ms).toISOString()

// ── 만들어 낸 자료 ──────────────────────────────────────────────────────────

/** 자리마다 늘 같은 값이 나오는 잡음(-1~1). 시드 SQL 의 random() 자리에 쓴다. */
function jitter(ms, salt) {
  const x = Math.sin((ms / 600_000) * 12.9898 + salt * 78.233) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

// 베드 두 개. 값 생성식의 계수는 agriculture_demo_seed.sql 5) 절과 같다.
//
//   stopFrom/stopTo  순환 펌프가 멈춰 있던 구간(지금으로부터 몇 시간 전)
//                    1번 베드는 멈췄다 돌아왔고(해결된 "유량 정지"), 2번 베드는
//                    지금도 멈춰 있다(열린 "유량 정지"). 이 둘이 알림 4건과
//                    AI 이상감지 카드의 근거다.
const BEDS = [
  {
    tankId: TANK1, deviceId: DEV1, name: "1번 베드 (NFT-A)",
    targetEc: 1800, ecTol: 100, targetPh: 6.0, phTol: 0.5,
    phase: 0, flowBase: 12.0, dpEnd: 29.0,
    excAmp: 290, excAgeH: 75,      // 3일 전 EC 이탈 산 — 꼭대기가 목표+250 근처에 오게 맞춘 값
    tailDrop: 0,
    stopFrom: 1.34, stopTo: 0.66,  // 80분 전 ~ 40분 전 (복귀함)
  },
  {
    tankId: TANK2, deviceId: DEV2, name: "2번 베드 (NFT-B)",
    targetEc: 2000, ecTol: 150, targetPh: 6.2, phTol: 0.4,
    phase: 5, flowBase: 10.5, dpEnd: 18.0,
    excAmp: 0, excAgeH: 0,
    tailDrop: 280,                 // 최근 8시간 하향 드리프트 → 열린 EC 이탈 알림과 짝
    stopFrom: 0.6, stopTo: -1,     // 36분 전부터 지금까지 (멈춘 채)
  },
]

const SPAN_H = 168          // 7일
const STEP_MS = 10 * MIN    // 10분 간격 — 시드와 같다

/** 베드 하나의 원본 측정 이력(오래된 것부터). water_quality_readings 한 줄의 모양. */
function readingsFor(b) {
  const rows = []
  const start = NOW - SPAN_H * HOUR
  for (let t = start; t <= NOW; t += STEP_MS) {
    const h = (t - start) / HOUR          // 시작부터 경과 시간
    const ageH = (NOW - t) / HOUR         // 지금으로부터 몇 시간 전
    const stopped = ageH <= b.stopFrom && ageH >= b.stopTo

    const temperature = round(22.9 + 0.8 * sin24(h + b.phase - 9.0) + jitter(t, 2) * 0.25, 2)
    const ph = round(b.targetPh + 0.12 * sin24(h + b.phase)
                     - 0.25 * ((h % 48) / 48) + jitter(t, 4) * 0.04, 2)
    const doLevel = round(7.0 + 0.6 * sin24(h + b.phase - 15.0) + jitter(t, 3) * 0.3, 2)
    const conductivity = round(
      b.targetEc
      + 55.0 * sin24(h + b.phase)
      + b.excAmp * Math.max(0, 1 - Math.abs(ageH - b.excAgeH) / 3)
      - b.tailDrop * Math.max(0, (8 - ageH) / 8)
      + jitter(t, 1) * 25.0, 1)
    // 유량 — 36시간 전 90분간 급감(시드와 같다) + 펌프 정지 구간은 0(실측).
    const dip = ageH >= 36.0 && ageH <= 37.5 ? 7.5 : 0
    const flowRate = stopped ? 0
      : round(Math.max(0, b.flowBase + 0.25 * sin24(h + b.phase) - dip + jitter(t, 5) * 0.2), 2)
    // 차압 — 필터가 막혀 가며 단조 상승. 양액이 흐르지 않으면 걸리는 차압도 없다.
    const dpBase = 8.0 + (b.dpEnd - 8.0) * Math.pow(h / SPAN_H, 1.3) + jitter(t, 6) * 0.4
    const diffPressure = stopped ? round(0.3 + jitter(t, 7) * 0.1, 2) : round(dpBase, 2)

    rows.push({
      id: `${b.tankId}:${t}`,
      tank_id: b.tankId, device_id: b.deviceId,
      temperature, ph, do_level: doLevel, conductivity,
      flow_rate: flowRate, diff_pressure: diffPressure,
      // 새우 전용 칸 — 농업 문맥에 없는 값이라 비운다(그래프에 선을 만들면 안 된다).
      salinity: null, ammonia: null, nitrite: null, nitrate: null, alkalinity: null, turbidity: null,
      recorded_at: iso(t), created_at: iso(t),
    })
  }
  return rows
}

const sin24 = (hours) => Math.sin((2 * Math.PI * hours) / 24)
const round = (v, d) => Number(v.toFixed(d))

const READINGS = Object.fromEntries(BEDS.map((b) => [b.tankId, readingsFor(b)]))
const LAST = Object.fromEntries(BEDS.map((b) => [b.tankId, READINGS[b.tankId].at(-1)]))

// ── 베드·농장·기기 ─────────────────────────────────────────────────────────
// 농장 이름·주소·대표자·좌표는 환경변수로 바꿔 끼울 수 있다 — 결과보고서
// (docs/result-daumlabs)처럼 밖으로 나가는 문서가 같은 화면을 **견본 값**으로 다시 뜰 때 쓴다.
// 주지 않으면 이 납품 패키지의 값 그대로다. FARM_NO_COORDS=1 이면 좌표를 비운다.
const farm = {
  id: FARM_ID, user_id: USER_ID,
  name: process.env.FARM_NAME ?? "다움랩스 쪽파 수경재배 시험포",
  location: process.env.FARM_LOCATION ?? "전라남도 나주시 남평읍",
  owner_name: process.env.FARM_OWNER ?? "노현승", area: 330,
  latitude: process.env.FARM_NO_COORDS ? null : 35.0292,
  longitude: process.env.FARM_NO_COORDS ? null : 126.8483,
  farm_type: "agriculture",
  created_at: iso(NOW - 120 * 24 * HOUR),
}

function tankRow(b, status) {
  return {
    id: b.tankId, farm_id: FARM_ID, name: b.name,
    volume: b.tankId === TANK1 ? 900 : 750,
    status, tank_type: "실내",
    // 새우 전용 칸 — 농업 문맥에 뜻이 없는 값이라 0·NULL.
    stocking_density: 0, shrimp_count: 0, cycle_day: 0,
    stocking_date: null, harvest_date: null,
    target_ec: b.targetEc, ec_tolerance: b.ecTol,
    target_ph: b.targetPh, ph_tolerance: b.phTol,
    created_at: iso(NOW - 110 * 24 * HOUR),
    farms: farm,
  }
}
// 1번은 정상(펌프가 돌아왔다), 2번은 위험(지금 멈춰 있다).
const tanks = [tankRow(BEDS[0], "active"), tankRow(BEDS[1], "danger")]

/** 장비(shrimp365_sensor.py)의 nutrient_plan 과 같은 식으로 양액 상태를 만든다.
 *  원수 전도도 0.3 mS/cm, 데드밴드 0.05 mS/cm, 교정 0.05 mS/cm 당 10 mL/100 L. */
function nutrientPayload(b, ecUs, tankLiters) {
  const ec = ecUs / 1000, target = b.targetEc / 1000, source = 0.3
  const percent = Math.round(((ec - source) / (target - source)) * 1000) / 10
  const out = { nut_percent: percent, nut_target_ec: b.targetEc, nut_calibrated: true }
  if (ec < target - 0.05) {
    const totalMl = ((target - ec) / 0.05) * 10 * (tankLiters / 100)
    return { ...out, nut_verdict: "low",
             nut_dose_a_ml: Math.round(totalMl / 2), nut_dose_b_ml: Math.round(totalMl / 2),
             nut_exchange_l: 0 }
  }
  if (ec > target + 0.05) {
    return { ...out, nut_verdict: "high", nut_dose_a_ml: 0, nut_dose_b_ml: 0,
             nut_exchange_l: Math.round((tankLiters * (ec - target)) / (ec - source)) }
  }
  return { ...out, nut_verdict: "ok", nut_dose_a_ml: 0, nut_dose_b_ml: 0, nut_exchange_l: 0 }
}

function deviceRow(b, devId, serial, seenMinAgo, tankLiters) {
  const last = LAST[b.tankId]
  return {
    id: devId, tank_id: b.tankId,
    name: b.tankId === TANK1 ? "NFT-A 수집기" : "NFT-B 수집기",
    device_type: "multi", api_key: "(미표시)", active: true,
    last_seen_at: iso(NOW - seenMinAgo * MIN),
    serial, firmware: "1.7.0", agent_version: "1.9.4",
    update_to: null, update_status: null, update_message: null, update_status_at: null,
    // 장비가 올린 마지막 원본 payload 그대로. 센서 오류 키는 없다(값이 다 들어온 상태).
    last_payload: {
      sensors_on: "ph,do,ec,flow,dp,nutrient",
      temperature: last.temperature, ph: last.ph, do_level: last.do_level,
      conductivity: Math.round(last.conductivity), tds: Math.round(last.conductivity / 2),
      flow_rate: last.flow_rate, diff_pressure: last.diff_pressure,
      ...nutrientPayload(b, last.conductivity, tankLiters),
    },
    created_at: iso(NOW - 110 * 24 * HOUR),
  }
}
const devices = [
  deviceRow(BEDS[0], DEV1, "DEMO-NFT-A-0001", 3, 900),
  deviceRow(BEDS[1], DEV2, "DEMO-NFT-B-0002", 6, 750),
]

// ── 알림 4건 ────────────────────────────────────────────────────────────────
// 문구·parameter·threshold 는 lib/thresholds.ts 의 checkRecipe / checkAgriStops
// 출력 형식과 같다. 값은 위에서 만든 측정 이력에서 그대로 꺼내 쓴다 — 하드코딩하면
// 그래프와 알림이 어긋난다.
const ecPeak = Math.max(...READINGS[TANK1].map((r) => r.conductivity))
const ec2Now = LAST[TANK2].conductivity
const alertRow = (tankId, type, parameter, value, threshold, message, resolved, atMs) => ({
  id: `al-${parameter}-${tankId.slice(-4)}-${resolved ? "r" : "o"}`,
  tank_id: tankId, type, parameter, value, threshold, message, resolved,
  created_at: iso(atMs),
  tanks: { name: tanks.find((t) => t.id === tankId).name, farms: farm },
})
const alerts = [
  // (해결됨) 1번 베드 — 3일 전 EC 이탈 산. |2050-1800| = 250 > 2×100 → danger, 경계 1900
  alertRow(TANK1, "danger", "EC", Math.round(ecPeak), 1900,
    `EC ${(ecPeak / 1000).toFixed(2)} mS/cm — 목표 1.80±0.10 이탈`, true, NOW - 75 * HOUR),
  // (해결됨) 1번 베드 — 80분 전 순환 펌프 정지. 40분 전 유량이 돌아와 닫혔다.
  alertRow(TANK1, "danger", "유량 정지", 0, 0,
    "유량 0 L/min — 순환 펌프 정지(양액이 흐르지 않습니다)", true, NOW - 80 * MIN),
  // (열림) 2번 베드 — 지금 EC 가 목표보다 낮다. 기기 payload 의 'low' 판정과 짝이 맞는다.
  alertRow(TANK2, "warning", "EC", Math.round(ec2Now), 1850,
    `EC ${(ec2Now / 1000).toFixed(2)} mS/cm — 목표 2.00±0.15 이탈`, false, NOW - 2 * HOUR),
  // (열림) 2번 베드 — 지금 순환 펌프가 멈춰 있다. 이번에 만든 판정(checkAgriStops)의 산출물.
  alertRow(TANK2, "danger", "유량 정지", 0, 0,
    "유량 0 L/min — 순환 펌프 정지(양액이 흐르지 않습니다)", false, NOW - 36 * MIN),
]

// ── 영농 일지 4건 ───────────────────────────────────────────────────────────
const journalRow = (i, tankId, dayAgo, v) => ({
  id: `jr-${i}`, tank_id: tankId,
  date: iso(NOW - dayAgo * 24 * HOUR).slice(0, 10),
  feeding_amount: 0, feed_type: "", feeding_times: 0, mortality_count: 0,
  water_exchange_rate: 0, microbial_input: false, microbial_type: null, microbial_amount: null,
  disinfection: false, disinfection_type: null,
  check_aeration: false, check_filtration: false, check_circulation: false, check_feeding_check: false,
  notes: null, created_by: USER_ID,
  created_at: iso(NOW - dayAgo * 24 * HOUR + 9 * HOUR),
  ...v,
  tanks: { name: tanks.find((t) => t.id === tankId).name, farms: farm },
})
const journal = [
  journalRow(1, TANK2, 0, {
    feed_type: "A/B 표준 배양액", feeding_amount: 240, feeding_times: 1,
    check_circulation: true, check_filtration: true,
    notes: "순환 펌프 정지 알림 확인. 펌프 흡입구 막힘 의심 — 오후에 분해 점검 예정.",
  }),
  journalRow(2, TANK1, 1, {
    feed_type: "추비(단비)", feeding_amount: 120, feeding_times: 2, water_exchange_rate: 10,
    microbial_input: true, microbial_type: "칼슘·규산 보충제", microbial_amount: 200,
    check_circulation: true, check_aeration: true, check_feeding_check: true,
    notes: "잎끝 황화 약간 보임. 칼슘 보충 후 경과 관찰.",
  }),
  journalRow(3, TANK1, 3, {
    feed_type: "A/B 표준 배양액", feeding_amount: 300, feeding_times: 1, water_exchange_rate: 30,
    check_filtration: true, check_feeding_check: true,
    notes: "EC 이탈 알림(2.05) 후 원수 30% 교환. 두 시간 뒤 1.82 로 복귀.",
  }),
  journalRow(4, TANK2, 5, {
    feed_type: "자가 배양액", feeding_amount: 180, feeding_times: 1,
    disinfection: true, disinfection_type: "차아염소산수(배관 세정)",
    check_filtration: true,
    notes: "필터 차압 상승(16 kPa) — 메시 세척. 세척 후 9 kPa.",
  }),
]

// ── 흉내 낸 Supabase (PostgREST 최소 구현) ──────────────────────────────────
const TABLES = {
  farms: () => [{ ...farm, tanks: [{ count: tanks.length }] }],
  tanks: () => tanks,
  sensor_devices: () => devices,
  alerts: () => alerts,
  journal_entries: () => journal,
  water_quality_readings: () => BEDS.flatMap((b) => READINGS[b.tankId]),
  profiles: () => [{ id: USER_ID, name: "다움랩스", role: "farmer", plan: "pro", plan_expires_at: null, ui_mode: "agriculture" }],
}

/** `col=eq.v` · `in.(..)` · `gte.` · `lte.` 만 본다. `or=`·`not.` 는 무시한다 —
 *  이 자료는 농장 하나뿐이라 넓게 돌려줘도 화면이 같다. */
function applyFilters(rows, params) {
  const skip = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict", "columns"])
  for (const [key, raw] of params.entries()) {
    if (skip.has(key)) continue
    const [op, ...rest] = raw.split(".")
    const val = rest.join(".")
    if (op === "eq") rows = rows.filter((r) => String(r[key]) === val)
    else if (op === "in") {
      const set = new Set(val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")))
      rows = rows.filter((r) => set.has(String(r[key])))
    } else if (op === "gte") rows = rows.filter((r) => String(r[key]) >= val)
    else if (op === "lte") rows = rows.filter((r) => String(r[key]) <= val)
    else if (op === "not") { /* .not("env_sensors","is",null) — 환경 칸은 없으므로 비운다 */
      rows = []
    }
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
  const limit = params.get("limit")
  if (limit) rows = rows.slice(0, Number(limit))
  return rows
}

/** wq_series(p_tank, p_hours, p_device) — SQL 과 같은 칸 폭(240점 상한)으로 묶는다. */
function wqSeries({ p_tank, p_hours, p_device }) {
  const sec = Math.max(60, Math.ceil((p_hours * 3600) / 240))
  const since = NOW - Math.min(Math.max(p_hours, 1), 24 * 366) * HOUR
  const rows = (READINGS[p_tank] ?? [])
    .filter((r) => new Date(r.recorded_at).getTime() > since)
    .filter((r) => !p_device || r.device_id === p_device)
  const buckets = new Map()
  for (const r of rows) {
    const t = new Date(r.recorded_at).getTime()
    const key = Math.floor(t / 1000 / sec) * sec
    const id = `${key}:${r.device_id}`
    const acc = buckets.get(id) ?? { bucket: key, device_id: r.device_id, n: 0, sum: {} }
    for (const k of ["temperature", "ph", "do_level", "conductivity", "flow_rate", "diff_pressure"]) {
      if (typeof r[k] === "number") acc.sum[k] = (acc.sum[k] ?? 0) + r[k]
    }
    acc.n += 1
    buckets.set(id, acc)
  }
  return [...buckets.values()]
    .sort((a, b) => a.bucket - b.bucket)
    .map((a) => ({
      recorded_at: iso(a.bucket * 1000), device_id: a.device_id,
      temperature: a.sum.temperature / a.n, ph: a.sum.ph / a.n, do_level: a.sum.do_level / a.n,
      conductivity: a.sum.conductivity / a.n,
      flow_rate: a.sum.flow_rate / a.n, diff_pressure: a.sum.diff_pressure / a.n,
      salinity: null, ammonia: null, nitrite: null, nitrate: null, alkalinity: null, turbidity: null,
      sample_count: a.n,
    }))
}

/** 요청 하나의 답. 흉내 서버와 브라우저 가로채기가 **같은 함수**를 쓴다. */
function answer(pathname, params, body, accept) {
  if (pathname === "/rest/v1/rpc/wq_series") return wqSeries(body ?? {})
  if (pathname.startsWith("/rest/v1/rpc/")) return []
  const table = pathname.replace("/rest/v1/", "")
  const make = TABLES[table]
  if (!make) return []
  let rows = applyOrderLimit(applyFilters(make(), params), params)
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
      if (!auth.startsWith("Bearer ") || auth === `Bearer ${ANON_KEY}`) {
        return json(401, { message: "no session" })
      }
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

const APP_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${STUB_PORT}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: "capture-service-key",
  VERCEL: "1",
}

// 자료만 확인하는 모드 — 빌드·캡처 없이 만들어 낸 값이 의도대로 나왔는지 본다.
//     PRINT_DATA=1 node docs/delivery-daumlabs/src/capture-agri-screens.mjs
if (process.env.PRINT_DATA) {
  for (const b of BEDS) {
    const rows = READINGS[b.tankId], last = LAST[b.tankId]
    const at = (minAgo) => rows.find((r) => Math.abs(new Date(r.recorded_at).getTime() - (NOW - minAgo * MIN)) < STEP_MS / 2)
    console.log(`\n■ ${b.name} — ${rows.length}행 (${rows[0].recorded_at} ~ ${last.recorded_at})`)
    console.log(`  지금  EC ${last.conductivity} µS/cm · pH ${last.ph} · ${last.temperature}℃ · DO ${last.do_level} · 유량 ${last.flow_rate} · 차압 ${last.diff_pressure}`)
    console.log(`  EC 최대 ${Math.max(...rows.map((r) => r.conductivity))} / 최소 ${Math.min(...rows.map((r) => r.conductivity))}`)
    console.log(`  차압 첫 ${rows[0].diff_pressure} → 끝 ${last.diff_pressure}`)
    for (const m of [90, 80, 70, 50, 40, 30, 10, 0]) {
      const r = at(m)
      if (r) console.log(`   ${String(m).padStart(3)}분 전  유량 ${String(r.flow_rate).padStart(5)} · 차압 ${String(r.diff_pressure).padStart(5)} · EC ${r.conductivity}`)
    }
    console.log("  payload:", JSON.stringify(devices.find((d) => d.tank_id === b.tankId).last_payload))
  }
  console.log("\n■ 알림")
  for (const a of alerts) console.log(`  ${a.resolved ? "해결" : "열림"} ${a.type.padEnd(7)} ${a.parameter.padEnd(6)} ${a.message}  (${a.created_at})`)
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

/** 화면 한 장.
 *
 *  이 앱의 스크롤 컨테이너는 <main> **안쪽**이다(app/(dashboard)/layout.tsx 가
 *  `overflow-auto` 를 거기 둔다). 그래서 fullPage 로는 접힌 아래쪽이 안 찍히고,
 *  창보다 큰 clip 도 쓸 수 없다. 내용 높이만큼 **창을 키워** 한 장에 담는다.
 *  (다이얼로그처럼 창 한가운데 뜨는 것은 fixed 로 창 높이를 고정한다.)
 */
// min 기본값이 1,000 인 이유: 데스크톱 셸의 왼쪽 메뉴가 그만큼 길다. 내용이 짧은
// 화면(홈·입력 폼)을 내용 높이에 딱 맞춰 자르면 메뉴가 중간에서 잘려 "메뉴가 모자란
// 화면"처럼 보인다. 메뉴가 없는 모바일은 부르는 쪽에서 min 을 낮춘다.
async function shoot(page, name, width, { max = 3800, min = 1000, fixed = 0 } = {}) {
  // <main> 자체의 높이는 재면 안 된다. 이 셸에서 main 은 `flex-1` 이라
  //   · 내용이 창보다 길면 내용만큼 자라고(넘친 부분은 부모의 overflow-hidden 이 가린다)
  //   · 내용이 창보다 짧으면 창에 맞춰 늘어난다
  // 어느 쪽이든 scrollHeight = clientHeight 라 "내용이 얼마나 되는지"를 말해 주지
  // 않는다. 그래서 처음에는 창이 8px 씩만 자라 아래가 잘렸고(1,016 / 1,032 / 1,048 …),
  // 창을 줄였다 재는 방법도 화면마다 들쭉날쭉했다.
  //
  // main 은 플렉스 **아이템**이지 컨테이너가 아니므로 그 **자식**은 늘어나지 않는다 —
  // 자식의 박스 높이가 곧 내용 높이다. 머리글 높이(main 의 top) + 자식 + 안쪽 여백.
  const measure = () => page.evaluate(() => {
    const main = document.querySelector("main")
    if (!main) return null
    const cs = getComputedStyle(main)
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    const kids = [...main.children].reduce((s, el) => {
      const m = getComputedStyle(el)
      return s + el.getBoundingClientRect().height
        + parseFloat(m.marginTop) + parseFloat(m.marginBottom)
    }, 0)
    const top = main.getBoundingClientRect().top + window.scrollY   // 머리글 높이
    return Math.ceil(top + kids + pad + 8)
  })
  if (fixed) {
    await page.setViewportSize({ width, height: fixed })
    await page.waitForTimeout(800)
  } else {
    // 두 번 잰다 — 창 높이를 바꾸면 폭이 그대로여도 카드가 다시 흘러 높이가 바뀐다.
    for (let i = 0; i < 2; i++) {
      const h = Math.min(max, Math.max(min, (await measure()) ?? 900))
      await page.setViewportSize({ width, height: h })
      await page.waitForTimeout(900)
    }
  }
  const file = path.join(OUT, `${name}.png`)
  // 창을 키우면 차트(recharts)가 다시 그려진다 — 끝나기를 기다린다.
  await page.waitForTimeout(700)
  await page.screenshot({ path: file })
  const { width: w, height: h } = page.viewportSize()
  shots.push(file)
  const kb = Math.round(statSync(file).size / 1024)
  console.log(`  찍음  ${name}.png  (${w}×${h} @2x · ${kb} KB)`)
}

async function dismissCookie(page) {
  for (const label of ["모두 동의", "필수만 허용", "Accept all", "Essential only"]) {
    const btn = page.getByRole("button", { name: label })
    if (await btn.count()) { await btn.first().click().catch(() => {}); break }
  }
  await page.waitForTimeout(400)
}

async function newContext(width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    // 인쇄 기준 300dpi 까지 견디도록 2배로 찍는다(중간점검·결과보고서와 같은 규칙).
    deviceScaleFactor: 2,
    locale: "ko-KR", timezoneId: "Asia/Seoul",
    bypassCSP: true,
    isMobile: width < 600, hasTouch: width < 600,
  })
  // 쿠키 안내 띠가 화면 아래를 덮는다 — 동의한 상태로 시작한다.
  await context.addInitScript(() => {
    try { localStorage.setItem("shrimp365_cookie_consent", "accepted") } catch { /* 저장 불가 */ }
  })
  await context.addCookies([
    { name: "sb-127-auth-token", value: sessionCookieValue(),
      domain: "127.0.0.1", path: "/", httpOnly: false, secure: false, sameSite: "Lax" },
    // 언어 자동 판정(미들웨어)이 끼어들지 않게 한국어로 고정한다.
    { name: "shrimp365_lang", value: "ko", domain: "127.0.0.1", path: "/", sameSite: "Lax" },
  ])
  const page = await context.newPage()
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
  // 바깥 인터넷은 막는다 — 지도 타일·프록시 인증서 오류가 화면에 끼어든다.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  return { context, page }
}

/** 기록 위저드의 1단계(베드 고르기)를 넘겨 2단계를 띄운다.
 *  고르는 칸은 Radix Select 라 `role=combobox` + `aria-label="베드"` 로 집는다 —
 *  그냥 첫 combobox 를 집으면 사이드바 아래의 언어 선택(<select>)이 걸린다. */
async function pickBed(page) {
  await page.getByRole("combobox", { name: "베드" }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(700)
  await page.getByRole("option", { name: /NFT-A/ }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(700)
  await page.getByRole("button", { name: /다음/ }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(1400)
}

async function goto(page, p, wait = 2500) {
  await page.goto(app(p), { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(wait)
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
    const { context, page } = await newContext(W, 1000)

    await goto(page, "/daumlabs/home", 3500)
    await dismissCookie(page)
    await shoot(page, "01_홈", W)

    await goto(page, "/daumlabs/dashboard", 5000)
    await shoot(page, "02_모니터링", W)

    await goto(page, "/daumlabs/water-quality", 5000)
    await shoot(page, "03_양액관리_EC", W)

    for (const [label, name] of [["유량", "04_양액관리_유량"], ["차압", "05_양액관리_차압"]]) {
      await page.getByRole("tab", { name: label }).first().click({ timeout: 20_000 })
      await page.waitForTimeout(2500)
      await shoot(page, name, W)
    }

    await goto(page, "/daumlabs/farms", 4000)
    await shoot(page, "06_농장기기관리", W)

    // 베드 수정 다이얼로그 — 양액 레시피 입력칸이 보이는 장.
    await page.getByRole("button", { name: /베드 수정/ }).first().click({ timeout: 20_000 })
    await page.waitForTimeout(1200)
    await shoot(page, "07_베드수정_레시피", W, { fixed: 1020 })
    await page.keyboard.press("Escape")
    await page.waitForTimeout(500)

    // 측정 입력 폼 — 1단계(베드 선택) 뒤 2단계(EC·pH, 목표값 힌트)까지.
    await goto(page, "/daumlabs/record/water-quality", 3500)
    await pickBed(page)
    await shoot(page, "08_측정입력_EC", W)

    // 영농 일지 입력 — 2단계(양액 작업)까지.
    await goto(page, "/daumlabs/record/journal", 3500)
    await pickBed(page)
    await shoot(page, "09_영농일지입력", W)

    await goto(page, "/daumlabs/journal", 4000)
    await shoot(page, "10_영농일지목록", W)

    await goto(page, "/daumlabs/ai-advisor", 4000)
    await shoot(page, "11_AI어드바이저", W, { fixed: 860 })

    // 규칙 기반 폴백 답변 한 장 — 이 캡처 환경에는 AI 백엔드가 없으므로
    // app/api/ai-advisor/route.ts 의 buildAgriAnswer 가 답한다.
    await page.getByRole("button", { name: /EC가 목표보다/ }).first().click({ timeout: 20_000 })
    await page.waitForTimeout(6000)
    await shoot(page, "12_AI어드바이저_답변", W, { fixed: 1000 })

    // 알림함 — 열린 알림 2건("유량 정지" 포함).
    await goto(page, "/daumlabs/dashboard", 4500)
    await page.locator('button[title="알림"]').first().click({ timeout: 20_000 })
    await page.waitForTimeout(2000)
    await shoot(page, "13_알림함_유량정지", W, { fixed: 1020 })
    await context.close()

    // ── 모바일 390 (농가는 휴대폰으로 본다) ─────────────────────────────
    const MW = 390
    const m = await newContext(MW, 844)
    await goto(m.page, "/daumlabs/home", 3500)
    await dismissCookie(m.page)
    await shoot(m.page, "14_모바일_홈", MW, { max: 3000, min: 560 })

    await goto(m.page, "/daumlabs/dashboard", 5000)
    await shoot(m.page, "15_모바일_모니터링", MW, { max: 5200, min: 560 })

    await goto(m.page, "/daumlabs/water-quality", 5000)
    await shoot(m.page, "16_모바일_양액관리", MW, { max: 5200, min: 560 })
    await m.context.close()
  }
} finally {
  if (browser) await browser.close()
  try { process.kill(-server.pid, "SIGTERM") } catch { server.kill("SIGTERM") }
  stub.close()
}

console.log(`\n${shots.length}장을 ${path.relative(ROOT, OUT)} 에 넣었습니다.`)
console.log("※ 화면 자료는 만들어 낸 값입니다 — 이 이미지들은 \"화면이 이렇게 생겼다\"의")
console.log("  증빙이지 \"현장에서 이 값이 나왔다\"의 증빙이 아닙니다(README 참고).")
