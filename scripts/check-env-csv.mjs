// 환경·기상 원자료 CSV(lib/env-csv.ts)가 맞는지 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 이 CSV 는 현장 실측 자료로 밖에 나간다. 틀리는 방식이 모두 조용하다 — 쪽을 덜 읽어도,
// 빈칸이 0 으로 바뀌어도, 상한에서 잘려도 파일은 멀쩡히 열린다. 타입 검사는 이것을 못 잡는다.
//
//   1부  행 → CSV 줄 — 칸 순서·단위 머리, 빈칸(0 아님), 환경 값 없는 줄 제외, 이슬점은
//        기온·습도가 둘 다 있을 때만, 값은 반올림 없이 그대로, 센서별 값 칸
//   2부  CSV 글 — BOM·CRLF, 수식 주입 방지(= + - @), 쉼표·따옴표, 파일 이름
//   3부  쪽 읽기 — (측정시각, id) 다음부터 빈 쪽이 올 때까지. 서버 상한이 쪽보다 작을 때, 전체 수를
//        못 셀 때, **읽는 도중 줄이 끼어들거나 지워질 때**(있던 줄이 빠지거나 겹치지 않는다),
//        상한(넘으면 행 없이 too_many), 오류는 던진다
//   4부  없는 칸 — canopy_temp·env_sensors 만 떼고 읽기, 환경 칸 자체가 없으면 빈 결과
//
//   실행:  node --experimental-strip-types scripts/check-env-csv.mjs
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// `@/…` 경로 별칭을 저장소 뿌리로 푼다.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      const base = resolve(ROOT, specifier.slice(2))
      const file = [`${base}.ts`, `${base}/index.ts`].find(existsSync)
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

const {
  ENV_CSV_PAGE, ENV_CSV_MAX_ROWS, ENV_CSV_COLUMNS, ENV_SENSORS_COL,
  columnsAfterMissing, kstSecond, readEnvRows, hasEnvValue, envCsvTable, envCsvText, envCsvFilename,
} = await import("../lib/env-csv.ts")
const { ENV_PARAMS, ENV_KEYS, dewPoint } = await import("../lib/env-params.ts")
// 환경 항목 수는 ENV_PARAMS 에서 읽는다 — 칸이 늘어도(ppfd.sql 의 광량) 자리 계산이 따라간다.
const N = ENV_PARAMS.length          // 지금 14(기존 13 + 광량 ppfd)
const DEW = 3 + N                    // 이슬점 칸 자리(시각·베드·기기 다음에 항목 N개)

let failed = 0
let passed = 0
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}

const LABELS = {
  time: "측정시각(KST)", bed: "베드", device: "기기", dewPoint: "이슬점", calc: "계산값",
  param: {
    air_temp: "기온", canopy_temp: "초관부 온도", humidity: "습도", soil_moisture: "토양수분", soil_temp: "지온",
    wind_speed: "풍속", wind_gust: "돌풍", wind_dir: "풍향", rain_day: "일강수",
    rain_rate: "강우강도", solar: "일사", uv_index: "자외선", ppfd: "광량", pressure: "기압",
  },
}
const NAMES = new Map([["d1", "나주 1호기"], ["d2", "나주 2호기"]])
const T0 = Date.parse("2026-11-30T15:00:00Z")   // KST 12월 1일 00:00
const iso = (min) => new Date(T0 + min * 60_000).toISOString()
let seq = 0
const row = (min, v = {}, device = "d1") => ({ id: `r${seq++}`, device_id: device, recorded_at: iso(min), ...v })
const table = (rows, tankName = "노지 1구역") => envCsvTable(rows, { tankName, deviceNames: NAMES, labels: LABELS })

console.log("1부 — 행 → CSV 줄")
{
  const t = table([row(0, { air_temp: 3.25, humidity: 81.5 })])
  check("머리 칸 수 = 시각·베드·기기 + 환경 항목 + 이슬점", t.header.length === 3 + N + 1, `${t.header.length}`)
  check("항목 순서가 ENV_PARAMS 와 같다", ENV_KEYS.every((k, i) => t.header[3 + i].startsWith(LABELS.param[k])))
  check("단위를 머리에 — 기온 (°C)·일사 (W/m²)·기압 (hPa)",
    t.header[3] === "기온 (°C)" && t.header.includes("일사 (W/m²)") && t.header.includes("기압 (hPa)"))
  check("단위 없는 항목(자외선)은 괄호 없이", t.header.includes("자외선"))
  check("이슬점 머리에 계산값 표시", t.header[DEW] === "이슬점 (°C · 계산값)", t.header[DEW])
  check("측정시각은 KST YYYY-MM-DD HH:mm:ss", t.rows[0][0] === "2026-12-01 00:00:00", String(t.rows[0][0]))
  check("초까지 — 같은 분의 두 줄이 다른 시각으로", kstSecond("2026-12-01T03:04:05.900Z") === "2026-12-01 12:04:05" && kstSecond("2026-12-01T03:04:59+00:00") === "2026-12-01 12:04:59")
  check("자정 넘김(UTC 15시 = KST 다음 날 0시)·틀린 시각은 빈칸", kstSecond("2026-12-31T15:00:01Z") === "2027-01-01 00:00:01" && kstSecond("x") === "")
  check("베드·기기 이름", t.rows[0][1] === "노지 1구역" && t.rows[0][2] === "나주 1호기")
  check("값은 저장된 그대로(반올림 없음)", t.rows[0][3] === 3.25 && t.rows[0][5] === 81.5)
  check("없는 값은 빈칸(null) — 0 이 아니다",
    ENV_KEYS.every((k, i) => (k === "air_temp" || k === "humidity") || t.rows[0][3 + i] === null))
  check("이슬점 = dewPoint(기온, 습도) 소수 1자리", t.rows[0][DEW] === Number(dewPoint(3.25, 81.5).toFixed(1)), String(t.rows[0][DEW]))

  const zero = table([row(0, { rain_day: 0, wind_speed: 0, air_temp: 0 })])
  check("실제 0 은 0 으로 남는다(빈칸과 구분)", zero.rows[0][3] === 0 && zero.rows[0][3 + ENV_KEYS.indexOf("rain_day")] === 0)

  check("기온만 있으면 이슬점 빈칸", table([row(0, { air_temp: 10 })]).rows[0][DEW] === null)
  check("습도만 있으면 이슬점 빈칸", table([row(0, { humidity: 50 })]).rows[0][DEW] === null)
  check("초관부 온도로는 이슬점을 계산하지 않는다", table([row(0, { canopy_temp: 10, humidity: 50 })]).rows[0][DEW] === null)
  check("습도 0 이면 이슬점 빈칸(식이 성립하지 않는다)", table([row(0, { air_temp: 10, humidity: 0 })]).rows[0][DEW] === null)

  const mixed = [row(0, { air_temp: 1 }), row(5, {}), row(10, { temperature: 22, ph: 6 }), row(15, { air_temp: null, humidity: null }), row(20, { pressure: 1013 })]
  check("환경 값이 하나도 없는 줄은 뺀다", table(mixed).rows.length === 2, `${table(mixed).rows.length}`)
  check("hasEnvValue — NaN·글자는 값이 아니다", !hasEnvValue(row(0, { air_temp: NaN })) && !hasEnvValue(row(0, { air_temp: "3" })))
  check("빈 입력 → 줄 0", table([]).rows.length === 0)

  check("기기 이름을 모르면 기기 ID", table([row(0, { air_temp: 1 }, "d9")]).rows[0][2] === "d9")
  check("기기 없는 줄(수기)은 빈칸", table([row(0, { air_temp: 1 }, null)]).rows[0][2] === "")

  const two = table([row(0, { air_temp: 1 }, "d1"), row(0, { air_temp: 2 }, "d2"), row(5, { air_temp: 3 }, "d1")])
  check("기기가 여러 대면 줄을 합치지 않는다 — 같은 시각 두 줄",
    two.rows.length === 3 && two.rows[0][2] === "나주 1호기" && two.rows[1][2] === "나주 2호기" && two.rows[0][3] === 1 && two.rows[1][3] === 2)
  check("줄 순서는 받은 그대로", two.rows.map((r) => r[3]).join() === "1,2,3")

  // 센서별 값 — 한 기기에 같은 칸 센서가 2대 이상.
  const each = table([
    row(0, { air_temp: 2.5, humidity: 70, env_sensors: { air_temp: [{ id: "TH-02", v: 3 }, { id: "TH-01", v: 2 }], humidity: [{ id: "TH-01", v: 68 }, { id: "TH-02", v: 72 }] } }),
    row(5, { air_temp: 4, humidity: 71, env_sensors: { air_temp: [{ id: "TH-01", v: 3.5 }, { id: "TH-03", v: 4.5 }] } }),
    row(10, { air_temp: 5 }),
  ])
  const extra = each.header.slice(DEW + 1)
  check("센서별 칸 — 항목은 ENV_PARAMS 순, 센서는 이름순",
    extra.join("|") === "기온 [TH-01] (°C)|기온 [TH-02] (°C)|기온 [TH-03] (°C)|습도 [TH-01] (%)|습도 [TH-02] (%)", extra.join("|"))
  check("대표값 칸은 저장된 평균 그대로", each.rows[0][3] === 2.5 && each.rows[1][3] === 4)
  check("센서별 값이 제 칸에", each.rows[0].slice(DEW + 1).join() === "2,3,,68,72", each.rows[0].slice(DEW + 1).join())
  check("그 줄에 없는 센서는 빈칸", each.rows[1].slice(DEW + 1).join() === "3.5,,4.5,,", each.rows[1].slice(DEW + 1).join())
  check("센서별 값이 없는 줄은 모두 빈칸", each.rows[2].slice(DEW + 1).every((v) => v === null))
  check("모든 줄의 칸 수 = 머리 칸 수", each.rows.every((r) => r.length === each.header.length))
  const bad = table([row(0, { air_temp: 1, env_sensors: { air_temp: [{ id: "=1+1", v: 1 }, { id: "TH-01", v: 999 }], bogus: [{ id: "A", v: 1 }, { id: "B", v: 2 }] } })])
  check("센서별 값은 검증을 거친다(이름·범위·모르는 칸) — 남는 것이 없으면 칸도 없다", bad.header.length === DEW + 1, `${bad.header.length}`)
  check("env_sensors 가 글자·배열이어도 죽지 않는다", table([row(0, { air_temp: 1, env_sensors: "x" }), row(1, { air_temp: 1, env_sensors: [1] })]).rows.length === 2)
}

console.log("2부 — CSV 글")
{
  const text = envCsvText(table([row(0, { air_temp: 1.5, humidity: 60 }, "d1")], "=HYPERLINK(\"x\")"))
  check("UTF-8 BOM 으로 시작", text.charCodeAt(0) === 0xfeff)
  check("줄 끝 CRLF, 마지막 줄도", text.endsWith("\r\n") && text.split("\r\n").length === 3)
  const line = text.split("\r\n")[1]
  check("베드 이름이 = 로 시작하면 ' 를 붙인다", line.includes(`"'=HYPERLINK(""x"")"`), line)
  check("빈칸은 빈 글자 — 0 이 들어가지 않는다", line.endsWith(",1.5,,60," + ",".repeat(N - 3) + Number(dewPoint(1.5, 60).toFixed(1))), line)
  for (const lead of ["+", "-", "@"]) {
    const names = new Map([["d1", `${lead}cmd`]])
    const l = envCsvText(envCsvTable([row(0, { air_temp: 1 })], { tankName: "b", deviceNames: names, labels: LABELS })).split("\r\n")[1]
    check(`기기 이름이 ${lead} 로 시작하면 ' 를 붙인다`, l.split(",")[2] === `'${lead}cmd`, l)
  }
  check("음수 값은 숫자 그대로(-3.2) — ' 가 붙지 않는다", envCsvText(table([row(0, { air_temp: -3.2 })])).split("\r\n")[1].split(",")[3] === "-3.2")
  check("쉼표 든 이름은 따옴표로", envCsvText(table([row(0, { air_temp: 1 })], "1구역, 동쪽")).includes(`"1구역, 동쪽"`))
  check("파일 이름 — 머리말_베드_KST날짜_KST날짜.csv",
    envCsvFilename("환경기상", "노지 1/구역", iso(-60), iso(0)) === "환경기상_노지_1_구역_2026-11-30_2026-12-01.csv",
    envCsvFilename("환경기상", "노지 1/구역", iso(-60), iso(0)))
}

/** (측정시각, id) 순서 비교 — 서버의 ORDER BY recorded_at, id 와 같다. */
const cmp = (a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
/** 가짜 읽기 함수 — store.rows 에서 after 다음 줄부터 limit 행. serverMax 는 서버의 행 상한.
 *  before(n번째 요청) 로 요청 직전에 store 를 바꿀 수 있다(읽는 도중의 삽입·삭제). */
function fakeFetch(rows, { serverMax = Infinity, count = true, calls = [], before } = {}) {
  const store = { rows: [...rows].sort(cmp) }
  const fn = async (cols, after, limit) => {
    before?.(calls.length, store)
    calls.push({ cols: [...cols], after, limit })
    const rest = after ? store.rows.filter((r) => cmp(r, after) > 0) : store.rows
    return { data: rest.slice(0, Math.min(limit, serverMax)), error: null, count: count && !after ? rest.length : null }
  }
  fn.store = store
  return fn
}
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `m${String(i).padStart(6, "0")}`, device_id: "d1", recorded_at: iso(i * 5), air_temp: i % 30 }))
const ids = (res) => res.rows.map((r) => r.id)
const noDup = (res) => new Set(ids(res)).size === res.rows.length

console.log("3부 — 쪽 읽기")
{
  check("쪽 크기 1,000 · 상한 500,000", ENV_CSV_PAGE === 1000 && ENV_CSV_MAX_ROWS === 500_000)

  for (const n of [0, 1, 999, 1000, 1001, 2500]) {
    const calls = []
    const res = await readEnvRows(fakeFetch(many(n), { calls }))
    const want = Math.ceil(n / 1000) + 1   // 마지막은 빈 쪽
    check(`${n}행 → 모두 읽는다(요청 ${want}번 — 빈 쪽에서 끝)`, res.status === "ok" && res.rows.length === n && calls.length === want, `${res.rows?.length}행 ${calls.length}번`)
  }
  {
    const calls = []
    const res = await readEnvRows(fakeFetch(many(2500), { calls }))
    check("읽은 순서 그대로, 빠진 줄 없음", res.rows.every((r, i) => r.id === many(2500)[i].id))
    check("둘째 쪽부터는 마지막으로 읽은 (측정시각, id) 다음부터",
      calls[0].after === null && calls[1].after.id === "m000999" && calls[1].after.recorded_at === iso(999 * 5) && calls[2].after.id === "m001999")
  }
  {
    const res = await readEnvRows(fakeFetch(many(2500), { serverMax: 300 }))
    check("서버 상한(300)이 쪽보다 작아도 끝까지", res.status === "ok" && res.rows.length === 2500 && noDup(res), `${res.rows?.length}`)
  }
  {
    const calls = []
    const res = await readEnvRows(fakeFetch(many(2500), { count: false, calls }))
    check("전체 수를 못 세도 빈 쪽이 올 때까지 읽는다", res.status === "ok" && res.rows.length === 2500 && calls.length === 4, `${res.rows?.length}행 ${calls.length}번`)
  }
  {
    // 같은 측정시각의 줄이 쪽 경계에 걸친다 — id 로 이어 읽어야 빠지지 않는다.
    const same = Array.from({ length: 25 }, (_, i) => ({ id: `s${String(i).padStart(2, "0")}`, device_id: "d1", recorded_at: iso(0), air_temp: i }))
    const res = await readEnvRows(fakeFetch(same), { page: 10 })
    check("같은 시각 25줄을 10줄씩 — 모두, 한 번씩", res.status === "ok" && res.rows.length === 25 && noDup(res))
  }
  {
    // 읽는 도중 삽입 — 첫 쪽을 읽은 뒤, 이미 지나온 앞쪽에 밀린 줄 7개가 들어온다(통신 복구).
    const orig = many(3000)
    const late = Array.from({ length: 7 }, (_, i) => ({ id: `late${i}`, device_id: "d1", recorded_at: iso(i * 5 + 1), air_temp: 1 }))
    const f = fakeFetch(orig, { before: (n, store) => { if (n === 1) store.rows = [...store.rows, ...late].sort(cmp) } })
    const res = await readEnvRows(f)
    const got = new Set(ids(res))
    check("읽는 도중 삽입(앞쪽 7줄) — 원래 있던 3,000줄이 하나도 빠지지 않는다", res.status === "ok" && orig.every((r) => got.has(r.id)), `${orig.filter((r) => !got.has(r.id)).length}줄 빠짐`)
    check("읽는 도중 삽입 — 중복 없음, 마지막 줄까지", noDup(res) && got.has("m002999") && res.rows.length === 3000, `${res.rows.length}`)
  }
  {
    // 읽는 도중 삽입 — 아직 안 읽은 뒤쪽에 들어온 줄은 그대로 받는다(세어 둔 3,000 에서 멈추지 않는다).
    const orig = many(3000)
    const tail = Array.from({ length: 5 }, (_, i) => ({ id: `tail${i}`, device_id: "d1", recorded_at: iso(2500 * 5 + i + 1), air_temp: 1 }))
    const res = await readEnvRows(fakeFetch(orig, { before: (n, store) => { if (n === 1) store.rows = [...store.rows, ...tail].sort(cmp) } }))
    const got = new Set(ids(res))
    check("읽는 도중 삽입(뒤쪽 5줄) — 원래 줄 모두 + 새 줄, 중복 없음", orig.every((r) => got.has(r.id)) && res.rows.length === 3005 && noDup(res), `${res.rows.length}`)
  }
  {
    // 읽는 도중 삭제 — 첫 쪽을 읽은 뒤, 이미 읽은 앞쪽 줄 7개가 지워진다. 자리로 넘기면 뒤의 7줄을 건너뛴다.
    const orig = many(3000)
    const res = await readEnvRows(fakeFetch(orig, { before: (n, store) => { if (n === 1) store.rows = store.rows.slice(7) } }))
    const got = new Set(ids(res))
    check("읽는 도중 삭제(앞쪽 7줄) — 원래 있던 줄이 하나도 빠지지 않는다", res.status === "ok" && orig.every((r) => got.has(r.id)) && res.rows.length === 3000, `${orig.filter((r) => !got.has(r.id)).length}줄 빠짐`)
    check("읽는 도중 삭제 — 중복 없음", noDup(res))
  }
  {
    // 읽는 도중 삭제 — 아직 안 읽은 뒤쪽 줄이 지워지면 그 줄만 없다(남은 줄은 모두, 세어 둔 수를 기다리지 않는다).
    const orig = many(3000)
    const gone = new Set(orig.slice(1500, 1510).map((r) => r.id))
    const res = await readEnvRows(fakeFetch(orig, { before: (n, store) => { if (n === 1) store.rows = store.rows.filter((r) => !gone.has(r.id)) } }))
    const got = new Set(ids(res))
    check("읽는 도중 삭제(뒤쪽 10줄) — 남아 있는 줄은 모두, 중복 없음", orig.every((r) => gone.has(r.id) || got.has(r.id)) && res.rows.length === 2990 && noDup(res), `${res.rows.length}`)
  }
  {
    let threw = null
    try { await readEnvRows(async () => ({ data: many(1000), error: null, count: 3000 })) } catch (e) { threw = e }
    check("서버가 '다음부터'를 무시하고 같은 쪽을 주면 던진다(끝없이 읽지 않는다)", threw !== null)
  }
  {
    const seen = []
    await readEnvRows(fakeFetch(many(2500)), { onProgress: (n, total) => seen.push(`${n}/${total}`) })
    check("진행 알림 — 쪽마다 읽은 수/전체", seen.join() === "1000/2500,2000/2500,2500/2500", seen.join())
  }

  {
    const calls = []
    const res = await readEnvRows(fakeFetch(many(50_001), { calls }), { maxRows: 50_000 })
    check("50,001행 → too_many, 행을 돌려주지 않는다", res.status === "too_many" && res.total === 50_001 && !("rows" in res))
    check("상한을 넘으면 첫 쪽에서 그만둔다(나머지를 읽지 않는다)", calls.length === 1, `${calls.length}번`)
  }
  {
    const res = await readEnvRows(fakeFetch(many(50_000)), { maxRows: 50_000 })
    check("정확히 50,000행은 받는다", res.status === "ok" && res.rows.length === 50_000)
  }
  {
    const res = await readEnvRows(fakeFetch(many(50_001), { count: false }), { maxRows: 50_000 })
    check("전체 수를 못 세도 상한을 넘으면 too_many(잘린 5만 행을 주지 않는다)", res.status === "too_many" && res.total === null && !("rows" in res))
  }
  {
    // 셀 때는 상한 안이었는데 읽는 사이 늘어 넘었다.
    const extra = Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, device_id: "d1", recorded_at: iso(49_999 * 5 + i + 1), air_temp: 1 }))
    const res = await readEnvRows(fakeFetch(many(49_998), { before: (n, store) => { if (n === 1) store.rows = [...store.rows, ...extra].sort(cmp) } }), { maxRows: 50_000 })
    check("읽는 사이 늘어 상한을 넘어도 too_many", res.status === "too_many" && !("rows" in res))
  }
  {
    const res = await readEnvRows(fakeFetch(many(31)), { page: 10, maxRows: 30 })
    check("상한·쪽 크기를 바꿔도 같은 규칙", res.status === "too_many")
  }
  {
    let threw = null
    try {
      await readEnvRows(async (cols, after) => !after
        ? { data: many(1000), error: null, count: 3000 }
        : { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" }, count: null })
    } catch (e) { threw = e }
    check("도중 오류는 던진다 — 읽은 데까지만 돌려주지 않는다", threw?.code === "57014")
  }
  {
    let threw = null
    try { await readEnvRows(async () => ({ data: null, error: { code: "42501", message: "permission denied for table water_quality_readings" }, count: null })) }
    catch (e) { threw = e }
    check("권한 오류는 던진다(없는 칸으로 오해하지 않는다)", threw?.code === "42501")
  }
}

console.log("4부 — 없는 칸(마이그레이션 전 DB)")
{
  const missing = (col) => ({ code: "42703", message: `column water_quality_readings.${col} does not exist` })
  const noCanopy = columnsAfterMissing(ENV_CSV_COLUMNS, missing("canopy_temp"))
  check("canopy_temp 가 없으면 그것만 뗀다", noCanopy.length === ENV_CSV_COLUMNS.length - 1 && !noCanopy.includes("canopy_temp") && noCanopy.includes("air_temp"))
  const noEach = columnsAfterMissing(ENV_CSV_COLUMNS, missing(ENV_SENSORS_COL))
  check("env_sensors 가 없으면 그것만 뗀다", noEach.length === ENV_CSV_COLUMNS.length - 1 && !noEach.includes(ENV_SENSORS_COL))
  const noEnv = columnsAfterMissing(ENV_CSV_COLUMNS, missing("air_temp"))
  check("기본 환경 칸이 없으면 환경 칸을 모두 뗀다", !noEnv.some((c) => ENV_KEYS.includes(c)))
  check("PostgREST 스키마 캐시 문구도 알아본다",
    !columnsAfterMissing(ENV_CSV_COLUMNS, { code: "PGRST204", message: "Could not find the 'canopy_temp' column of 'water_quality_readings' in the schema cache" }).includes("canopy_temp"))
  check("다른 오류는 null", columnsAfterMissing(ENV_CSV_COLUMNS, { code: "57014", message: "statement timeout" }) === null)
  check("코드로만 판정 — 문구에 칸 이름·'does not exist' 가 있어도 코드가 다르면 null",
    columnsAfterMissing(ENV_CSV_COLUMNS, { code: "42501", message: "permission denied for column air_temp of relation water_quality_readings" }) === null
    && columnsAfterMissing(ENV_CSV_COLUMNS, { code: "42P01", message: "relation \"water_quality_readings\" does not exist (air_temp)" }) === null
    && columnsAfterMissing(ENV_CSV_COLUMNS, { message: "column water_quality_readings.air_temp does not exist" }) === null)
  check("이름을 못 집으면 null", columnsAfterMissing(ENV_CSV_COLUMNS, { code: "42703", message: "column x.foo does not exist" }) === null)
  check("부분 문자열은 집지 않는다(air_temp_max)", columnsAfterMissing(ENV_CSV_COLUMNS, missing("air_temp_max")) === null)

  /** 없는 칸을 고르면 400 을 주는 가짜 DB. */
  const dbWithout = (absent, rows, calls = []) => {
    const f = fakeFetch(rows)
    return async (cols, after, limit) => {
      calls.push([...cols])
      const bad = cols.find((c) => absent.includes(c))
      return bad ? { data: null, error: missing(bad), count: null } : f(cols, after, limit)
    }
  }
  {
    const calls = []
    const res = await readEnvRows(dbWithout(["canopy_temp"], many(1200), calls))
    check("canopy_temp 없는 DB — 죽지 않고 나머지를 끝까지 읽는다", res.status === "ok" && res.rows.length === 1200, `${res.rows?.length}`)
    check("다시 읽을 때 canopy_temp 만 빠졌다", calls.at(-1).length === ENV_CSV_COLUMNS.length - 1 && !calls.at(-1).includes("canopy_temp"))
    const t = table(res.rows)
    check("그때도 초관부 온도 칸은 머리에 남고 값은 빈칸", t.header[4] === "초관부 온도 (°C)" && t.rows.every((r) => r[4] === null))
  }
  {
    const res = await readEnvRows(dbWithout(["canopy_temp", ENV_SENSORS_COL], many(10)))
    check("canopy_temp·env_sensors 둘 다 없는 DB", res.status === "ok" && res.rows.length === 10)
  }
  {
    const calls = []
    const res = await readEnvRows(dbWithout([...ENV_KEYS], many(10), calls))
    check("환경 칸이 아예 없는 DB — 빈 결과(오류 아님)", res.status === "ok" && res.rows.length === 0 && calls.length === 1)
  }
  check("ENV_PARAMS 14항목(광량 ppfd 포함) + env_sensors", ENV_PARAMS.length === 14 && ENV_CSV_COLUMNS.length === 15)
}

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
