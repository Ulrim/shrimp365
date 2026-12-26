/**
 * 수요 예측 엔진 검증 — lib/agri-forecast/*.ts
 *
 *   npm run agri:verify-forecast
 *
 * TypeScript 를 그대로 실행할 수 없으므로 scripts/mrv/verify-kpi.mjs 와 같이 tsc 로
 * CommonJS 임시 산출물을 만들어 불러온다(검증이 끝나면 지운다).
 *
 * 확인하는 것
 *   · 주 계산(월요일 시작, 연말·윤년, 틀린 날짜)
 *   · 데이터 양에 따른 분기 — 8주 미만이면 예측 수치를 내지 않는다
 *   · 모델별 계산 — 일정한 수요, 선형 추세, 계절, 외부 변수
 *   · 백테스트에 미래 데이터가 섞이지 않는다(미래 발주·외부 지표를 바꿔도 과거 시점 예측이 같다)
 *   · 기준선보다 나쁜 모델은 채택되지 않는다
 *   · 예측 구간, 공급 과부족
 */

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..", "..")
const outDir = mkdtempSync(join(tmpdir(), "agri-forecast-"))
let passed = 0
const failures = []
/** VERBOSE=1 이면 통과한 항목 이름도 줄마다 찍는다(시험 기록용). */
const VERBOSE = process.env.VERBOSE === "1"
function check(name, fn) {
  try { fn(); passed++; if (VERBOSE) console.log(`  ✓ ${name}`) } catch (e) { failures.push(`${name}: ${e.message}`) }
}

try {
  execFileSync("npx", [
    "tsc",
    ...["types", "config", "weeks", "models", "engine", "supply", "advisor"].map((m) => join(ROOT, "lib/agri-forecast", `${m}.ts`)),
    join(ROOT, "lib/agri-orders.ts"), join(ROOT, "lib/agri-forecast-collect.ts"),
    "--outDir", outDir, "--module", "commonjs", "--target", "es2022",
    "--moduleResolution", "node", "--strict", "--skipLibCheck",
  ], { stdio: "inherit", cwd: ROOT })

  const require = createRequire(join(outDir, "x.cjs"))
  // 여러 폴더를 함께 컴파일하면 tsc 가 공통 상위(lib/)를 기준으로 폴더 구조를 남긴다.
  const F = join(outDir, "agri-forecast")
  const weeks = require(join(F, "weeks.js"))
  const engine = require(join(F, "engine.js"))
  const models = require(join(F, "models.js"))
  const supply = require(join(F, "supply.js"))
  const { FORECAST_CONFIG } = require(join(F, "config.js"))
  const orders = require(join(outDir, "agri-orders.js"))
  const advisor = require(join(F, "advisor.js"))
  const collect = require(join(outDir, "agri-forecast-collect.js"))
  const fixture = (name) => JSON.parse(readFileSync(join(HERE, "fixtures", name), "utf8"))

  // ── 도우미 ──────────────────────────────────────────────────────────────
  const START = "2025-01-06"                       // 월요일
  /** 주별 수량 목록을 발주(그 주 수요일 하루 한 건)로 바꾼다. */
  const ordersFrom = (qty, start = START) =>
    qty.map((q, i) => ({ date: weeks.addDays(weeks.addWeeks(start, i), 2), quantity: q }))
  /** 마지막 주의 다음 주 화요일 — 그 주는 미완결이라 이력에서 빠진다. */
  const todayAfter = (n, start = START) => weeks.addDays(weeks.addWeeks(start, n), 1)
  const ext = (week, over = {}) => ({
    week, holiday: false, holidayName: null, wholesalePrice: null, volume: null,
    tavg: null, rainDays: null, searchRatio: null, ...over,
  })

  // ── 주 계산 ─────────────────────────────────────────────────────────────
  check("weekStart 월요일", () => {
    assert.equal(weeks.weekStart("2026-12-01"), "2026-11-30")   // 화 → 월
    assert.equal(weeks.weekStart("2026-11-30"), "2026-11-30")   // 월
    assert.equal(weeks.weekStart("2026-12-06"), "2026-11-30")   // 일 → 그 주 월
    assert.equal(weeks.weekStart("2027-01-01"), "2026-12-28")   // 연말을 넘는다
    assert.equal(weeks.weekStart("2024-02-29"), "2024-02-26")   // 윤일
  })
  check("틀린 날짜", () => {
    assert.equal(weeks.isValidDate("2026-02-30"), false)
    assert.equal(weeks.isValidDate("2026/02/01"), false)
    assert.equal(weeks.isValidDate("2026-02-28"), true)
  })
  check("weeksBetween·weekDiff", () => {
    assert.deepEqual(weeks.weeksBetween("2026-11-26", "2026-12-08"), ["2026-11-23", "2026-11-30", "2026-12-07"])
    assert.equal(weeks.weekDiff("2026-11-23", "2026-12-08"), 2)
  })
  check("서울 날짜", () => {
    assert.equal(weeks.todayInSeoul(new Date("2026-11-30T15:30:00Z")), "2026-12-01")
    assert.equal(weeks.todayInSeoul(new Date("2026-11-30T14:59:00Z")), "2026-11-30")
  })

  // ── 주별 합계 ───────────────────────────────────────────────────────────
  check("주별 합계와 빈 주, 미완결 주 제외", () => {
    const orders = [
      { date: "2026-11-02", quantity: 3 }, { date: "2026-11-04", quantity: 2 },   // 11-02 주
      { date: "2026-11-18", quantity: 7 },                                          // 11-16 주 (11-09 주는 빔)
      { date: "2026-12-01", quantity: 100 },                                        // 이번 주 — 미완결
      { date: "2026-13-01", quantity: 5 },                                          // 틀린 날짜는 버린다
    ]
    const s = engine.weeklySeries(orders, "2026-12-01")
    assert.deepEqual(s.weeks, ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"])
    assert.deepEqual(s.y, [5, 0, 7, 0])
    assert.deepEqual(s.empty, ["2026-11-09", "2026-11-23"])
  })

  // ── 데이터 부족 분기 ────────────────────────────────────────────────────
  check("발주 없음 — 예측하지 않는다", () => {
    const r = engine.runForecast({ orders: [], today: "2026-12-01" })
    assert.equal(r.tier, "insufficient")
    assert.equal(r.model, null)
    assert.equal(r.forecast.length, 0)
    assert.equal(r.recentAverage, null)
    assert.equal(r.firstForecastWeek, "2026-11-30")
  })
  check("7주 — 예측 수치를 내지 않고 최근 평균만", () => {
    const q = [10, 12, 11, 13, 12, 14, 13]
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(7) })
    assert.equal(r.historyWeeks, 7)
    assert.equal(r.tier, "insufficient")
    assert.equal(r.forecast.length, 0)
    assert.equal(r.score, null)
    assert.equal(r.recentAverage, (13 + 12 + 14 + 13) / 4)
  })
  check("8주 — 기초 예측(baseline·ses·holt)", () => {
    const q = [10, 12, 11, 13, 12, 14, 13, 15]
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(8) })
    assert.equal(r.tier, "basic")
    assert.ok(["baseline", "ses", "holt"].includes(r.model))
    assert.equal(r.forecast.length, FORECAST_CONFIG.horizonWeeks)
    assert.deepEqual(r.candidates.map((c) => c.model).sort(), ["baseline", "holt", "ses"])
  })
  check("기간이 아니라 발주가 있던 주를 센다 — 8주 전 한 건이면 데이터 부족", () => {
    const r = engine.runForecast({ orders: [{ date: weeks.addDays(START, 2), quantity: 5 }], today: todayAfter(9) })
    assert.equal(r.historyWeeks, 9)
    assert.equal(r.tier, "insufficient")
    assert.equal(r.forecast.length, 0)
  })
  check("계절 모델이 후보가 되어도 다른 후보의 백테스트가 줄지 않는다", () => {
    const y = Array.from({ length: 106 }, (_, i) => 20 + (i % 52 >= 38 && i % 52 < 42 ? 30 : 0) + (i % 3))
    const r = engine.runForecast({ orders: ordersFrom(y), today: todayAfter(106) })
    const base = r.candidates.find((c) => c.model === "baseline")
    const hw = r.candidates.find((c) => c.model === "holt_winters")
    assert.ok(hw, "계절 모델이 후보에 있어야 한다")
    assert.ok(base.points > 300, `baseline points ${base.points}`)
    assert.ok(r.forecast.every((f) => f.lower !== null))
  })
  check("26주 — 외부 변수 회귀까지 후보", () => {
    const q = Array.from({ length: 26 }, (_, i) => 20 + (i % 3))
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(26) })
    assert.equal(r.tier, "full")
    assert.ok(r.candidates.some((c) => c.model === "ridge"))
    assert.ok(!r.candidates.some((c) => c.model === "holt_winters"))   // 104주 미만
  })

  // ── 모델별 계산 ─────────────────────────────────────────────────────────
  const run = (model, y, start = START, extFn = () => undefined, h = 4) => {
    const ws = y.map((_, i) => weeks.addWeeks(start, i))
    const future = Array.from({ length: h }, (_, i) => weeks.addWeeks(start, y.length + i))
    return models.MODELS[model].run({ y, weeks: ws, future, ext: extFn })
  }
  check("기준선 = 직전 4주 평균", () => {
    assert.deepEqual(run("baseline", [1, 2, 3, 4, 5, 6, 7, 8]).yhat, [6.5, 6.5, 6.5, 6.5])
  })
  check("일정한 수요 — 모든 모델이 그 값을 낸다", () => {
    const y = Array.from({ length: 30 }, () => 20)
    for (const m of ["baseline", "ses", "holt", "ridge"]) {
      for (const v of run(m, y).yhat) assert.ok(Math.abs(v - 20) < 0.5, `${m} → ${v}`)
    }
  })
  check("선형 추세 — holt 는 올라가고 ses 는 평평하다", () => {
    const y = Array.from({ length: 20 }, (_, i) => 10 + 2 * i)          // 마지막 48
    const h = run("holt", y).yhat
    assert.ok(h[0] > 48 && h[3] > h[0], `holt ${h}`)
    const s = run("ses", y).yhat
    assert.ok(s.every((v) => v === s[0]), `ses ${s}`)
  })
  check("음수 예측은 0 으로", () => {
    const y = Array.from({ length: 12 }, (_, i) => Math.max(0, 40 - 4 * i))   // 0 으로 떨어진다
    for (const v of run("holt", y).yhat) assert.ok(v >= 0)
  })
  check("계절(52주) — holt_winters 가 작년 같은 주의 높이를 따라간다", () => {
    const y = Array.from({ length: 110 }, (_, i) => (i % 52 >= 38 && i % 52 < 42 ? 60 : 20))
    // 110 주차 = 110 % 52 = 6 → 평주. 다음 성수기 직전까지 평평해야 한다.
    const flat = run("holt_winters", y).yhat
    for (const v of flat) assert.ok(Math.abs(v - 20) < 6, `flat ${flat}`)
    // 142 주 이력 → 다음 4주가 142..145 = 38..41 주차, 성수기다
    const y2 = Array.from({ length: 142 }, (_, i) => (i % 52 >= 38 && i % 52 < 42 ? 60 : 20))
    const peak = run("holt_winters", y2).yhat
    for (const v of peak) assert.ok(v > 45, `peak ${peak}`)
  })
  check("릿지 — 공휴일 주에 수요가 뛰면 다음 공휴일 주를 높게 본다", () => {
    const n = 40
    const hol = new Set([5, 13, 21, 29, 37, 42])                       // 42 = 예측 구간 안
    const y = Array.from({ length: n }, (_, i) => (hol.has(i) ? 50 : 20))
    const ws = Array.from({ length: n + 4 }, (_, i) => weeks.addWeeks(START, i))
    const byWeek = new Map(ws.map((w, i) => [w, ext(w, { holiday: hol.has(i), holidayName: hol.has(i) ? "추석" : null })]))
    const out = run("ridge", y, START, (w) => byWeek.get(w))
    // 예측 구간: 40, 41, 42(공휴일), 43
    assert.ok(out.yhat[2] > out.yhat[0] + 15, `ridge ${out.yhat}`)
    // 요인은 첫 예측 주(40, 평주) 기준이다 — 공휴일 요인은 수요를 내리는 쪽으로 잡힌다
    const holiday = out.drivers.find((d) => d.code === "holiday")
    assert.equal(holiday?.basis, "model")
    assert.equal(holiday?.direction, "down")
  })
  check("릿지 — 쓸 수 없는 외부 지표(전부 빈 값)는 빼고 돈다", () => {
    const y = Array.from({ length: 30 }, (_, i) => 10 + (i % 4))
    const out = run("ridge", y, START, (w) => ext(w))
    assert.equal(out.yhat.length, 4)
    for (const v of out.yhat) assert.ok(Number.isFinite(v) && v >= 0)
  })

  // ── 미래 데이터 누설 ─────────────────────────────────────────────────────
  check("백테스트 — 미래 발주를 바꿔도 과거 시점 예측은 같다", () => {
    const base = Array.from({ length: 30 }, (_, i) => 20 + (i % 5))
    const spiked = base.map((v, i) => (i >= 20 ? v * 10 : v))
    const ws = base.map((_, i) => weeks.addWeeks(START, i))
    for (const name of ["baseline", "ses", "holt", "ridge"]) {
      const m = models.MODELS[name]
      const a = engine.backtest(m, base, ws, new Map(), 20, 4).filter((p) => p.origin <= 20)
      const b = engine.backtest(m, spiked, ws, new Map(), 20, 4).filter((p) => p.origin <= 20)
      assert.deepEqual(a.map((p) => p.pred), b.map((p) => p.pred), name)
    }
  })
  check("백테스트 — 예측 시점 뒤의 외부 지표(가격·검색·날씨)는 모델에 가지 않는다", () => {
    const n = 34
    const y = Array.from({ length: n }, (_, i) => 20 + (i % 3))
    const ws = Array.from({ length: n + 4 }, (_, i) => weeks.addWeeks(START, i))
    const mk = (spike) => new Map(ws.map((w, i) => [w, ext(w, {
      wholesalePrice: i >= 24 && spike ? 99999 : 1000 + 10 * i,
      searchRatio: i >= 24 && spike ? 100 : 30 + (i % 4),
      tavg: i >= 24 && spike ? 45 : 10,
      holiday: i === 26, holidayName: i === 26 ? "설날" : null,
    })]))
    const a = engine.backtest(models.ridge, y, ws.slice(0, n), mk(false), 20, 4).filter((p) => p.origin <= 24)
    const b = engine.backtest(models.ridge, y, ws.slice(0, n), mk(true), 20, 4).filter((p) => p.origin <= 24)
    assert.deepEqual(a.map((p) => p.pred), b.map((p) => p.pred))
  })
  check("knownExternal — 예측 시점부터는 달력만 남는다", () => {
    const m = new Map([["2026-11-30", ext("2026-11-30", { holiday: true, holidayName: "X", wholesalePrice: 5 })],
                       ["2026-11-23", ext("2026-11-23", { wholesalePrice: 4 })]])
    const get = engine.knownExternal(m, "2026-11-30")
    assert.equal(get("2026-11-23").wholesalePrice, 4)
    assert.equal(get("2026-11-30").wholesalePrice, null)
    assert.equal(get("2026-11-30").holiday, true)
  })

  // ── 모델 선택 ───────────────────────────────────────────────────────────
  check("기준선보다 나쁜 모델은 채택하지 않는다", () => {
    // 무작위에 가까운 수요 — 어떤 모델도 기준선을 크게 이기지 못한다
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const q = Array.from({ length: 20 }, () => 10 + Math.round(rnd() * 20))
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(20) })
    const base = r.candidates.find((c) => c.model === "baseline")
    assert.ok(r.score.mae <= base.mae)
    if (r.model === "baseline") assert.equal(r.fellBackToBaseline, true)
  })
  check("추세가 뚜렷하면 기준선을 이긴 모델을 쓴다", () => {
    const q = Array.from({ length: 20 }, (_, i) => 10 + 3 * i)
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(20) })
    assert.notEqual(r.model, "baseline")
    assert.equal(r.fellBackToBaseline, false)
    assert.ok(r.forecast[0].yhat > 60)
  })
  check("모든 후보는 같은 백테스트 시점들에서 잰다", () => {
    const q = Array.from({ length: 30 }, (_, i) => 20 + (i % 4))
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(30) })
    const counts = new Set(r.candidates.map((c) => c.points))
    assert.equal(counts.size, 1)
  })
  check("MAPE 는 실제값 0 인 주를 빼고 잰다", () => {
    const s = engine.score("baseline", [{ origin: 0, step: 1, pred: 5, actual: 0 }, { origin: 0, step: 2, pred: 9, actual: 10 }])
    assert.equal(s.mape, 0.1)
    assert.equal(s.mae, 3)
    assert.equal(engine.score("baseline", [{ origin: 0, step: 1, pred: 5, actual: 0 }]).mape, null)
  })

  // ── 예측 구간 ───────────────────────────────────────────────────────────
  check("예측 구간은 예측값을 감싸고 0 아래로 내려가지 않는다", () => {
    let seed = 3
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const q = Array.from({ length: 30 }, () => 5 + Math.round(rnd() * 10))
    const r = engine.runForecast({ orders: ordersFrom(q), today: todayAfter(30) })
    for (const f of r.forecast) {
      assert.ok(f.lower !== null && f.upper !== null)
      assert.ok(f.lower <= f.yhat + 1e-9 && f.yhat <= f.upper + 1e-9, JSON.stringify(f))
      assert.ok(f.lower >= 0)
    }
  })
  check("잔차가 모자라면 구간을 내지 않는다", () => {
    const b = engine.intervals([10, 10], [{ origin: 6, step: 1, pred: 9, actual: 10 }])
    assert.deepEqual(b, [{ lower: null, upper: null }, { lower: null, upper: null }])
  })

  // ── 요인 ────────────────────────────────────────────────────────────────
  check("참고 지표 — 다가오는 명절, 도매가격 상승", () => {
    const q = [10, 12, 11, 13, 12, 14, 13, 15, 14, 16]
    const today = todayAfter(10)
    const first = weeks.addWeeks(START, 10)
    const external = Array.from({ length: 14 }, (_, i) => {
      const w = weeks.addWeeks(START, i)
      return ext(w, { wholesalePrice: i < 6 ? 1000 : 1200, holiday: w === weeks.addWeeks(first, 1), holidayName: w === weeks.addWeeks(first, 1) ? "추석" : null })
    })
    const r = engine.runForecast({ orders: ordersFrom(q), today, external })
    const hol = r.drivers.find((d) => d.code === "holiday")
    assert.equal(hol?.value, "추석")
    assert.equal(hol?.basis, "reference")
    const price = r.drivers.find((d) => d.code === "price")
    assert.equal(price?.direction, "up")
    assert.equal(price?.value, 20)
    assert.ok(r.drivers.length <= 5)
  })
  check("데이터 부족이어도 참고 지표는 보여 준다", () => {
    const today = todayAfter(3)
    const first = weeks.addWeeks(START, 3)
    const r = engine.runForecast({ orders: ordersFrom([1, 2, 3]), today,
      external: [ext(first, { holiday: true, holidayName: "설날" })] })
    assert.equal(r.tier, "insufficient")
    assert.equal(r.drivers[0]?.value, "설날")
  })

  // ── 공급·과부족 ─────────────────────────────────────────────────────────
  const W = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]
  const fc = W.map((week) => ({ week, yhat: 20, lower: null, upper: null }))
  check("공급 — 수확 예정일(없으면 정식일+재배주기)로 주별 수량", () => {
    const beds = [
      { id: "a", name: "A", plantedOn: null, harvestOn: "2026-12-02", anomaly: null },
      { id: "b", name: "B", plantedOn: "2026-10-12", harvestOn: null, anomaly: "EC 이탈" },   // +60일 = 12-11
      { id: "c", name: "C", plantedOn: null, harvestOn: null, anomaly: null },                // 계산 불가
    ]
    const s = supply.supplyByWeek({ kind: "crop", weeks: W, beds, bedYield: 15, cycleDays: 60 })
    assert.deepEqual(s.map((x) => x.supply), [15, 15, 0, 0])
    assert.equal(s[1].delayRisk, true)
    assert.equal(s[0].delayRisk, false)
  })
  check("공급 — 키트·베드 없음·수량 미설정이면 계산하지 않는다", () => {
    const bed = [{ id: "a", name: "A", plantedOn: null, harvestOn: "2026-12-02", anomaly: null }]
    assert.ok(supply.supplyByWeek({ kind: "kit", weeks: W, beds: bed, bedYield: 15, cycleDays: null }).every((x) => x.supply === null))
    assert.ok(supply.supplyByWeek({ kind: "crop", weeks: W, beds: [], bedYield: 15, cycleDays: null }).every((x) => x.supply === null))
    assert.ok(supply.supplyByWeek({ kind: "crop", weeks: W, beds: bed, bedYield: null, cycleDays: null }).every((x) => x.supply === null))
  })
  check("과부족 — 부족·과잉·맞음·키트·예측 없음", () => {
    const sup = [30, 20, 0, null].map((v, i) => ({ week: W[i], supply: v, beds: [], delayRisk: false }))
    const g = supply.gapByWeek("crop", fc, sup, W)
    assert.deepEqual(g.map((x) => x.advice), ["hold", "balanced", "plant_more", "no_supply"])
    assert.deepEqual(g.map((x) => x.gap), [-10, 0, 20, null])
    assert.ok(supply.gapByWeek("kit", fc, sup, W).every((x) => x.advice === "produce"))
    assert.ok(supply.gapByWeek("crop", [], sup, W).every((x) => x.advice === "no_forecast" && x.demand === null))
  })

  // ── 발주 입력 검사 ──────────────────────────────────────────────────────
  const PID = "11111111-2222-3333-4444-555555555555"
  check("날짜 형식 여러 가지", () => {
    assert.equal(orders.normalizeDate("2026.11.2"), "2026-11-02")
    assert.equal(orders.normalizeDate("2026/11/02 13:05:00"), "2026-11-02")
    assert.equal(orders.normalizeDate("20261102"), "2026-11-02")
    assert.equal(orders.normalizeDate("2026-11-02T10:00:00+09:00"), "2026-11-02")
    assert.equal(orders.normalizeDate("2026-02-30"), null)
    assert.equal(orders.normalizeDate("11/02/2026"), null)
  })
  check("수량·단가 숫자 읽기", () => {
    assert.equal(orders.normalizeNumber("1,200"), 1200)
    assert.equal(orders.normalizeNumber("3개"), 3)
    assert.equal(orders.normalizeNumber("₩12,000"), 12000)
    assert.equal(orders.normalizeNumber("삼"), null)
    assert.equal(orders.normalizeNumber(""), null)
  })
  check("발주 검사 — 정상·오류·미래 날짜", () => {
    const ok = orders.normalizeOrder({ product_id: PID, ordered_at: "2026.11.02", quantity: "3", channel: " 스마트스토어 " }, "2026-12-01")
    assert.equal(ok.ok, true)
    assert.equal(ok.order.channel, "스마트스토어")
    assert.equal(ok.order.unit_price, null)
    const bad = orders.normalizeOrder({ product_id: "x", ordered_at: "2027-01-01", quantity: 0, unit_price: "-1" }, "2026-12-01")
    assert.deepEqual(bad.errors.sort(), ["future", "price", "product", "quantity"])
  })
  check("중복 열쇠 — 주문번호가 있으면 그것", () => {
    const a = { product_id: PID, ordered_at: "2026-11-02", quantity: 3, channel: null, external_ref: null }
    assert.equal(orders.duplicateKey(a), orders.duplicateKey({ ...a }))
    assert.notEqual(orders.duplicateKey(a), orders.duplicateKey({ ...a, quantity: 4 }))
    // 주문번호 하나에 품목이 여럿일 수 있다 — 품목까지 묶는다
    const r = { ...a, external_ref: "2026110212345" }
    assert.equal(orders.duplicateKey(r), `ref:2026110212345|${PID}`)
    assert.notEqual(orders.duplicateKey(r), orders.duplicateKey({ ...r, product_id: "99999999-2222-3333-4444-555555555555" }))
  })
  check("CSV — 따옴표 안 쉼표·줄바꿈, BOM, 탭", () => {
    const rows = orders.parseCsv('\ufeff주문일,상품명,수량,메모\r\n2026-11-02,"쪽파, 1단",3,"두 줄\n메모"\r\n\r\n2026-11-03,키트,1,""""\n')
    assert.deepEqual(rows, [["주문일", "상품명", "수량", "메모"], ["2026-11-02", "쪽파, 1단", "3", "두 줄\n메모"], ["2026-11-03", "키트", "1", '"']])
    assert.deepEqual(orders.parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]])
  })
  check("CSV 머리글로 열 짐작 — 스마트스토어식 이름", () => {
    const g = orders.guessOrderColumns(["상품주문번호", "주문일시", "상품명", "수량", "판매가", "배송메모"])
    assert.deepEqual(g, { external_ref: 0, ordered_at: 1, product: 2, quantity: 3, unit_price: 4, note: 5 })
    // '주문번호'와 '상품주문번호'가 함께 오면 줄 번호(상품주문번호)를 주문번호 열로, 상품 열로 잡지 않는다
    const g2 = orders.guessOrderColumns(["주문번호", "상품주문번호", "결제일", "상품명", "수량"])
    assert.deepEqual(g2, { external_ref: 1, ordered_at: 2, product: 3, quantity: 4 })
  })
  check("CSV — 따옴표 안의 쉼표로 구분자를 잘못 고르지 않는다", () => {
    assert.deepEqual(orders.parseCsv('"주문일";"수량, 개"\n2026-11-02;3'), [["주문일", "수량, 개"], ["2026-11-02", "3"]])
  })
  check("시간대가 붙은 시각은 한국 날짜로", () => {
    assert.equal(orders.normalizeDate("2026-11-29T20:00:00Z"), "2026-11-30")
    assert.equal(orders.normalizeDate("2026-11-29T20:00:00+09:00"), "2026-11-29")
  })
  check("외부 지표 — 검색 관심도는 0~100", () => {
    assert.deepEqual(orders.normalizeIndicator("search", "2026-11-02", "55.5", "2026-12-01"), { date: "2026-11-02", value: 55.5 })
    assert.equal(orders.normalizeIndicator("search", "2026-11-02", "120", "2026-12-01"), null)
    assert.deepEqual(orders.normalizeIndicator("wholesale_price", "2026.11.02", "3,450", "2026-12-01"), { date: "2026-11-02", value: 3450 })
    assert.equal(orders.normalizeIndicator("volume", "2026-12-02", "1", "2026-12-01"), null)
  })

  // ── 수집기 응답 해석(2026-12-01 실제 응답) ──────────────────────────────
  check("Nager.Date — 2026 한국 공휴일, 설날·추석 사흘", () => {
    const h = collect.parseNager(fixture("nager-2026-KR.json"))
    assert.equal(h.filter((x) => x.localName === "설날").length, 3)
    assert.equal(h.filter((x) => x.localName === "추석").length, 3)
    assert.equal(collect.seasonTag(h.find((x) => x.localName === "추석")), "chuseok")
    assert.equal(collect.seasonTag(h.find((x) => x.localName === "설날")), "seollal")
    assert.equal(collect.seasonTag(h.find((x) => x.localName === "한글날")), null)
    assert.throws(() => collect.parseNager({ error: "x" }))
  })
  check("Open-Meteo — 일자료를 행으로", () => {
    const rows = collect.parseOpenMeteo(fixture("open-meteo-archive.json"), "35.0,126.7")
    assert.equal(rows.length, 7)
    assert.equal(rows[0].date, "2025-11-01")
    assert.ok(typeof rows[0].tavg === "number" && typeof rows[0].rain === "number")
    assert.equal(rows[0].source, "open-meteo")
    assert.throws(() => collect.parseOpenMeteo({ reason: "x" }, "r"))
  })

  // ── AI 어드바이저 ───────────────────────────────────────────────────────
  const item = (over) => ({
    product: { name: "쪽파", kind: "crop", unit: "단" }, tier: "basic", model: "holt", mape: 0.18,
    historyWeeks: 12, recentAverage: 30,
    forecast: [{ week: "2026-12-07", yhat: 32, lower: 25, upper: 40 }, { week: "2026-12-14", yhat: 33, lower: null, upper: null },
               { week: "2026-12-21", yhat: 34, lower: null, upper: null }, { week: "2026-12-28", yhat: 35, lower: null, upper: null }],
    gap: [{ week: "2026-12-07", demand: 32, supply: 10, gap: 22, advice: "plant_more", delayRisk: false }],
    drivers: [{ code: "holiday", direction: "up", weight: 1, value: "크리스마스", basis: "reference" },
              { code: "trend", direction: "up", weight: 2, value: 1, basis: "model" }],
    ...over,
  })
  check("어드바이저 블록 — 계산된 숫자만 옮긴다", () => {
    const b = advisor.forecastContextBlock([item({})])
    assert.ok(b.startsWith("[수요 예측]"))
    assert.match(b, /다음 주 32단 \(80% 구간 25~40\), 4주 합계 134단/)
    assert.match(b, /MAPE 18%/)
    assert.match(b, /크리스마스 주간\(참고\)/)
    assert.match(b, /2026-12-07 주 부족 22단/)
  })
  check("어드바이저 블록 — 데이터 부족이면 숫자를 내지 않는다", () => {
    const b = advisor.forecastContextBlock([item({ tier: "insufficient", model: null, forecast: [], historyWeeks: 3, recentAverage: 12 })])
    assert.match(b, /데이터 부족\(발주 이력 3주, 8주부터 예측\) — 예측 수치 없음, 최근 4주 평균 12단/)
    assert.doesNotMatch(b, /다음 주/)
    assert.equal(advisor.forecastContextBlock([]), "")
  })
  check("어드바이저 블록 — 길이 제한", () => {
    const many = Array.from({ length: 40 }, (_, i) => item({ product: { name: `품목${i}`, kind: "kit", unit: "개" } }))
    assert.ok(advisor.forecastContextBlock(many, 900).length <= 900)
  })
  check("수요 질문 알아보기와 규칙 기반 답", () => {
    assert.ok(advisor.isDemandQuestion("다음 달 얼마나 준비해야 해?"))
    assert.ok(advisor.isDemandQuestion("키트 몇 개 만들어 둘까"))
    assert.ok(!advisor.isDemandQuestion("pH 가 낮아요"))
    const ctx = "운영 양식장: 1개\n\n" + advisor.forecastContextBlock([item({})])
    const a = advisor.demandAnswer(ctx)
    assert.match(a, /다음 주 32단/)
    assert.match(advisor.demandAnswer("운영 양식장: 1개"), /아직 계산된 수요 예측이 없습니다/)
  })
  check("스마트팜 어드바이저 컨텍스트 — 블록을 맨 뒤에 붙이고, 요약은 블록을 떼고 읽는다", () => {
    // components/ai-advisor/ai-advisor-view.tsx 의 buildAgriContext 가 만드는 모양(mode=agriculture).
    const base = ["운영 농장: 1개", "운영 베드: 2개 (위험 0개, 주의 1개)", "활성 알림 0건:",
      "베드별 최신 측정:", "- A-1: EC 1.20 mS/cm, pH 6.0, 양액 온도 21.0°C", "- A-2: 미측정"].join("\n")
    const ctx = base + "\n\n" + advisor.forecastContextBlock([item({})])
    assert.match(advisor.demandAnswer(ctx), /다음 주 32단/)
    assert.doesNotMatch(advisor.demandAnswer(ctx), /A-1/)          // 베드 줄을 예측으로 옮기지 않는다
    assert.equal(advisor.withoutForecastBlock(ctx), base)           // 요약이 읽는 부분에 예측 줄이 없다
    assert.equal(advisor.withoutForecastBlock(base), base)
    // 라우트의 스마트팜 경로가 수요 질문·프롬프트 규칙을 실제로 갖고 있는가(글자로 확인).
    const route = readFileSync(join(ROOT, "app/api/ai-advisor/route.ts"), "utf8")
    const agriPrompt = route.slice(route.indexOf("const AGRI_SYSTEM_PROMPT"), route.indexOf("function buildUserMessage"))
    assert.match(agriPrompt, /\[수요 예측\] 블록이 있으면 그 줄의 숫자만 인용/)
    const agriAnswer = route.slice(route.indexOf("function buildAgriAnswer"), route.indexOf("function agriSummary"))
    assert.match(agriAnswer, /isDemandQuestion\(question\)\) return demandAnswer\(context\)/)
    const view = readFileSync(join(ROOT, "components/ai-advisor/ai-advisor-view.tsx"), "utf8")
    const agriCtx = view.slice(view.indexOf("async function buildAgriContext"), view.indexOf("async function buildContext"))
    assert.match(agriCtx, /forecastBlock\(\)/)
  })
} finally {
  rmSync(outDir, { recursive: true, force: true })
}

if (failures.length) {
  console.error(`[agri-forecast] ${failures.length}건 실패 / ${passed}건 통과`)
  for (const f of failures) console.error("  ✗ " + f)
  process.exit(1)
}
console.log(`[agri-forecast] ${passed}건 모두 통과`)
