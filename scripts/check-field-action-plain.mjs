// 엣지가 내는 조치 문자열 **전부**를 농가 말 표 두 벌에 통과시켜, 뜻이 뒤집히거나 엉뚱한
// 말로 바뀌는 것이 없는지 본다.
//
// 왜 이 검사가 있나
// -----------------
// 농가 말 표는 정규식을 위에서부터 훑어 처음 걸리는 줄을 쓴다. 그래서 순서 하나가 뜻을
// 뒤집는다 — L1 조치 "차광막·피복 전개 금지"(돌풍 때 펴지 말라)가 /피복 전개/ 에 먼저 걸려
// "비닐·부직포 덮기"로 보이던 적이 있다. 타입 검사도 빌드도 이것을 못 잡는다.
// 표는 두 벌이다(현장 패널 openfield/dashboard/plain.js, 웹
// components/agri/openfield/field-action-plain.ts + 사전). 한쪽만 고치면 두 화면이 다른 말을 한다.
//
//   1부  조치 문자열 수집 — openfield/src/ofdf/action/*.py 의 Action("장치", "명령", …) 전부.
//        장치·명령이 글자 그대로 적혀 있지 않은 호출이 있으면 실패(수집에서 빠지므로).
//   2부  문자열마다 **기대하는 농가 말**을 아래 EXPECTED 에 적어 두고 두 표의 결과와 견준다.
//        EXPECTED 에 없는 새 문자열이 생기면 실패 — 조치 문구를 더하면 여기서 걸린다.
//   3부  방향 — 하지 말라·멈추라·걷으라는 조치(금지·중단·중지·회수·차단·잠금·정지)가
//        "하라"는 말로 바뀌지 않는가, 그 반대는 없는가.
//   4부  두 표가 같은 말을 하는가 — plain.js 의 문구 = 웹 사전(ko)의 문구.
//
//   실행:  node --experimental-strip-types scripts/check-field-action-plain.mjs
import { registerHooks } from "node:module"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import vm from "node:vm"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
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
const { plainAction: webPlain } = await import("../components/agri/openfield/field-action-plain.ts")
const { agriOpenfield, FIELD_ACTION_KEYS } = await import("../lib/i18n/agri/openfield.ts")

// 현장 패널의 표 — 브라우저용 스크립트라 vm 에 올려 그 안의 plainAction 을 부른다.
const kiosk = vm.createContext({})
vm.runInContext(readFileSync(resolve(ROOT, "openfield/dashboard/plain.js"), "utf8"), kiosk)
const kioskPlain = (a) => vm.runInContext(`plainAction(${JSON.stringify(a)})`, kiosk)

let failed = 0
let passed = 0
function check(name, cond, detail = "") {
  if (cond) passed++
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}

// ── 1부 수집 ────────────────────────────────────────────────────────────────
const ACTION_DIR = resolve(ROOT, "openfield/src/ofdf/action")
const found = new Map()      // "장치 명령" → { device, command, layer }
let calls = 0
for (const file of readdirSync(ACTION_DIR).filter((f) => f.endsWith(".py"))) {
  const src = readFileSync(resolve(ACTION_DIR, file), "utf8")
  // `Action(` 뒤 200자를 **먹지 않고** 본다 — 먹으면 바로 뒤의 호출을 건너뛰고, `)` 에서 끊으면
  // 괄호가 든 명령("즉시 완전 회수(5분 이내)")을 놓친다.
  // 클래스 정의(`class Action:`)·형 표기(`list[Action]`)는 괄호가 안 붙어 여기 오지 않는다.
  for (const m of src.matchAll(/\bAction\((?=\s*([\s\S]{0,200}))/g)) {
    calls++
    const lit = /^"([^"]*)",\s*"([^"]*)",\s*Layer\.(\w+)/.exec(m[1])
    if (!lit) {
      check(`${file}: Action( 의 장치·명령이 글자 그대로가 아니다 — 수집에서 빠진다`, false, m[1].slice(0, 60).replace(/\s+/g, " "))
      continue
    }
    found.set(`${lit[1]} ${lit[2]}`, { device: lit[1], command: lit[2], layer: lit[3] })
  }
}
console.log(`1부 — 조치 문자열 수집: Action( 호출 ${calls}곳, 서로 다른 문자열 ${found.size}종`)
check("조치 문자열을 하나 이상 모았다", found.size > 0)

// ── 2부 기대값 ──────────────────────────────────────────────────────────────
// 값: 농가 말 키. null = 짝 없는 알림(할 일이 아니라 목록에 올리지 않는다).
// **조치 문구를 더하거나 바꾸면 여기에 한 줄을 적는다.** 적을 때 뜻을 한 번 읽게 하려는 것이다.
const EXPECTED = {
  // L0 하드웨어 안전
  "전 구동부 전원 차단": "machineHalt",
  "해당 구동부 정지·경보": "machineHalt",
  // L1 현장 즉응규칙
  "전 구동부 경보·구동 잠금": "machineHalt",
  "차광막·피복 즉시 완전 회수(5분 이내)": "shadeRetract",
  "차광막·피복 전개 금지": "noDeploy",            // ← 뒤집혀 보이던 줄. 덮으라는 말이 아니다
  "관수밸브 관수 즉시 중단": "stopIrrigation",
  "살수 살수 즉시 중단": "mistOff",
  "차광막 차광 회수": "shadeRetract",
  "관수밸브 관수 금지": "stopIrrigation",
  "알림 배수 상태 확인": "drainage",
  "살수 살수 즉시 중지": "mistOff",
  "제어기 로컬 독립운전": "offline",
  // L2 AI — 고온·건조
  "관수밸브 관수 준비·실행": "irrigate",
  "알림 고온·건조 주의 알림": null,
  "차광막 차광 한정 전개": "shadeDeploy",
  // L2 AI — 강우·과습
  "관수밸브 관수 중단": "stopIrrigation",
  "살수 살수 금지": "mistOff",
  "알림 배수로·고랑 확인, 무름·뿌리피해 예찰": "drainage",
  // L2 AI — 병해
  "알림 노균병·잎마름병 예찰·방제 준비": "sprayPrep",
  "알림 방제 일정 조정 권고": "sprayPrep",
  // L2 AI — 서리
  "야간피복 야간 피복 전개": "coverDeploy",
  "야간피복 일몰 후 피복 준비": "coverPrepare",
  "관수밸브 야간·새벽 관수 금지": "noNightIrrigation",
  "알림 서리 경보 — 익일 동해 예찰": "frostCheck",
  // L2 AI — 복합
  "관수밸브 관수 중단 유지": "stopIrrigation",
  "알림 방제 준비·배수 확인·야간 피복 권고 동시 발송": "compoundNotice",   // 셋을 묶은 알림 — 한 마디로 줄이지 않는다
}

/** 하지 말라·멈추라·걷으라는 농가 말. 나머지는 "하라"·"살펴보라"다. */
const RESTRAIN = new Set(["noDeploy", "noNightIrrigation", "stopIrrigation", "mistOff", "shadeRetract", "machineHalt"])
/** 명령 문구가 억제 쪽인가. */
const restrains = (command) => /금지|중단|중지|회수|차단|잠금|정지/.test(command)

const ko = agriOpenfield.ko.action
console.log("2·3부 — 문자열마다 두 표에 통과")
for (const [text, a] of found) {
  const action = { device: a.device, command: a.command, layer: 2, reason: "사유", risk_type: null, executed: true, rejected_by: null, advisory: false }
  if (!(text in EXPECTED)) {
    check(`"${text}" — 기대값이 없다. 뜻을 확인하고 EXPECTED 에 적을 것`, false)
    continue
  }
  const want = EXPECTED[text]
  const web = webPlain(action)
  const webKey = web === null ? null : web.kind === "key" ? web.key : `(원문) ${web.what}`
  check(`웹 표: "${text}" → ${want}`, webKey === want, `나온 값 ${webKey}`)

  const k = kioskPlain(action)
  const wantText = want === null ? null : ko[want]
  check(`현장 패널 표: "${text}" → ${wantText === null ? "(목록에 안 올림)" : wantText?.what}`,
    wantText === null ? k === null : !!wantText && k !== null && k.what === wantText.what && k.why === wantText.why,
    `나온 값 ${k === null ? "null" : `${k.what} / ${k.why}`}`)

  // 방향 — 억제 조치는 억제의 말로, 그렇지 않은 조치는 억제가 아닌 말로.
  if (want !== null && ko[want]) {
    check(`방향: "${text}"`, restrains(a.command) === RESTRAIN.has(want),
      `명령은 ${restrains(a.command) ? "억제" : "실행·확인"}인데 농가 말 '${ko[want].what}'는 ${RESTRAIN.has(want) ? "억제" : "실행·확인"}`)
  }
  // 원문이 그대로 새지 않는다(표에 짝이 없어 OFDF 어휘가 농가 화면에 나오는 것).
  check(`짝 있음: "${text}"`, web === null || web.kind === "key", "표에 짝이 없어 원문이 그대로 보인다")
}
for (const text of Object.keys(EXPECTED)) {
  check(`EXPECTED 의 "${text}" 는 엣지가 더는 내지 않는다 — 줄을 지울 것`, found.has(text))
}

// ── 4부 두 표가 같은 말인가 ─────────────────────────────────────────────────
console.log("4부 — 두 표의 문구")
const kioskTable = vm.runInContext("PLAIN_ACTION.map(([re, [what, why]]) => ({ what, why }))", kiosk)
const webTexts = FIELD_ACTION_KEYS.map((key) => ko[key])
for (const row of kioskTable) {
  check(`현장 패널의 '${row.what}' 가 웹 사전(ko)에 같은 문구로 있다`, webTexts.some((t) => t.what === row.what && t.why === row.why))
}
for (const key of FIELD_ACTION_KEYS) {
  check(`웹 사전의 ${key}('${ko[key].what}')가 현장 패널 표에 같은 문구로 있다`, kioskTable.some((r) => r.what === ko[key].what && r.why === ko[key].why))
  for (const locale of ["en", "vi", "id"]) {
    const t = agriOpenfield[locale].action[key]
    check(`${locale}.${key} 문구가 있다`, !!t && t.what.trim() !== "" && t.why.trim() !== "")
  }
}
check("두 표의 줄 수가 같다", kioskTable.length === FIELD_ACTION_KEYS.length, `${kioskTable.length} vs ${FIELD_ACTION_KEYS.length}`)
check("쓰이는 키는 모두 사전에 있다", Object.values(EXPECTED).every((k) => k === null || FIELD_ACTION_KEYS.includes(k)))

console.log(`\n조치 문자열 ${found.size}종 · ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
