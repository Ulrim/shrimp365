// 화면 문구 번역의 "조용히 틀리는 자리"를 실행으로 확인한다(상용화 점검표 B5).
//
// 알림 문구는 scripts/check-alert-i18n.mjs 가 본다. 여기는 그 밖의 세 가지다.
//
//   1부  저장값 → 표시 라벨(lib/record-option-labels.ts)
//        일지의 사료 종류·투입 자재·진단 검사 항목은 **한국어 문자열이 DB 에 저장**된다.
//        번역은 보이는 글자만 바꾼다. 한국어 화면의 라벨은 저장값과 글자 하나 다르지 않아야 하고
//        (다르면 기존 사용자의 화면이 달라진다), 다른 언어에는 한글이 남지 않아야 한다.
//   2부  기기 연결 오류 code(app/api/sensors/pair/claim → lib/pair-errors.ts)
//        서버가 내려 주는 code 마다 사전 문구가 있어야 하고, 한국어 사전 문구는 서버의 error 문구와 같아야 한다.
//   3부  로그인·가입 오류 분류(lib/auth-errors.ts) — Supabase 가 실제로 주는 원문 표본.
//   4부  사전 4개 언어의 키·자리표시자({{x}})가 같다. 새 섹션(en·vi·id)에 한글이 남아 있지 않다.
//
//   실행:  node --experimental-strip-types scripts/check-ui-i18n.mjs
import { registerHooks } from "node:module"
import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// `@/…` 경로 별칭과, 확장자 없는 상대 경로(./ko)를 .ts 로 푼다(check-alert-i18n.mjs 와 같은 방식).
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

const { ko, en, vi, id } = await import("../lib/i18n/index.ts")
const { agriRecord } = await import("../lib/i18n/agri/record.ts")
const { agriCommon } = await import("../lib/i18n/agri/common.ts")
const { journalOptionLabel, diagnosisTestLabel, diagnosisResultLabel, agriJournalOptionLabel } = await import("../lib/record-option-labels.ts")
const { AGRI_NUTRIENT_TYPES, AGRI_INPUT_TYPES } = await import("../components/agri/agri-journal-constants.ts")
const { PAIR_ERROR_KEYS, pairErrorText } = await import("../lib/pair-errors.ts")
const { authErrorCode, authErrorText } = await import("../lib/auth-errors.ts")

const DICTS = { ko, en, vi, id }
const OTHERS = ["en", "vi", "id"]
const HANGUL = /[가-힣]/

let failed = 0
let passed = 0
function ok(name, cond, detail = "") {
  if (cond) passed++
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}
const read = rel => readFileSync(resolve(ROOT, rel), "utf8")

// ── 1부 ────────────────────────────────────────────────────────────────────────────────
console.log("1부 — 저장값 → 표시 라벨: 한국어는 저장값 그대로, 다른 언어는 한글 없음")

// 새우 일지 선택지는 lib/record-actions.ts 에 있다(그 파일은 DB 계층을 끌어와 여기서 import 하지 않는다).
function listOf(src, name) {
  const m = new RegExp(`${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src)
  return m ? [...m[1].matchAll(/"([^"]*)"/g)].map(x => x[1]) : []
}
const actions = read("lib/record-actions.ts")
const FEED_TYPES = listOf(actions, "FEED_TYPES")
const MICROBIAL_TYPES = listOf(actions, "MICROBIAL_TYPES")
ok("FEED_TYPES · MICROBIAL_TYPES 를 읽었다", FEED_TYPES.length >= 2 && MICROBIAL_TYPES.length >= 2, `${FEED_TYPES.length}/${MICROBIAL_TYPES.length}`)
const TEST_TYPES = ["AHPND", "총비브리오", "EHP", "WSSV", "기타"]
const RESULTS = ["양성", "의심", "음성"]

const groups = [
  ["새우 사료·미생물", [...FEED_TYPES, ...MICROBIAL_TYPES], (v, loc) => journalOptionLabel(v, DICTS[loc])],
  ["진단 검사 항목", TEST_TYPES, (v, loc) => diagnosisTestLabel(v, DICTS[loc])],
  ["진단 결과", RESULTS, (v, loc) => diagnosisResultLabel(v, DICTS[loc])],
  ["농업 양액·자재", [...AGRI_NUTRIENT_TYPES, ...AGRI_INPUT_TYPES], (v, loc) => agriJournalOptionLabel(v, agriRecord[loc])],
]
for (const [name, values, label] of groups) {
  for (const v of values) {
    ok(`${name} "${v}" ko = 저장값`, label(v, "ko") === v, label(v, "ko"))
    for (const loc of OTHERS) {
      const out = label(v, loc)
      ok(`${name} "${v}" ${loc} 한글 없음`, !!out && !HANGUL.test(out), out)
    }
  }
}
// 목록에 없는 값(옛 기록·직접 입력)은 저장된 글자 그대로 보인다.
ok("모르는 값은 그대로", journalOptionLabel("옛 사료 A", en) === "옛 사료 A" && agriJournalOptionLabel("옛 자재", agriRecord.en) === "옛 자재")

// ── 2부 ────────────────────────────────────────────────────────────────────────────────
console.log("2부 — 기기 연결 오류: 서버 code ↔ 사전 문구")
const route = read("app/api/sensors/pair/claim/route.ts")
const pairs = [...route.matchAll(/\{\s*error:\s*"([^"]+)",\s*code:\s*"([a-z_]+)"\s*\}/g)].map(m => ({ error: m[1], code: m[2] }))
ok("라우트의 오류 응답을 읽었다", pairs.length >= 8, String(pairs.length))
// code 없이 error 만 내려 주는 응답이 남아 있으면 그 오류는 외국인 작업자에게 한국어로 보인다.
const bare = [...route.matchAll(/NextResponse\.json\(\s*\{\s*error:\s*"[^"]+"\s*\}/g)]
ok("code 없는 오류 응답이 없다", bare.length === 0, bare.map(m => m[0]).join(" | "))
for (const { error, code } of pairs) {
  const key = PAIR_ERROR_KEYS[code]
  ok(`code "${code}" 에 사전 키가 있다`, !!key)
  if (!key) continue
  // 서버 내부 표지(SERVICE_ROLE_KEY_NOT_SET)는 사람에게 보일 문구가 아니라서 견주지 않는다.
  if (HANGUL.test(error)) ok(`code "${code}" ko 문구 = 서버 error 문구`, ko.pairErrors[key] === error, `${ko.pairErrors[key]} ≠ ${error}`)
  for (const loc of OTHERS) ok(`code "${code}" ${loc} 한글 없음`, !HANGUL.test(DICTS[loc].pairErrors[key]), DICTS[loc].pairErrors[key])
}
ok("사전 키마다 서버 code 가 있다", Object.keys(ko.pairErrors).every(k => pairs.some(p => PAIR_ERROR_KEYS[p.code] === k)),
  Object.keys(ko.pairErrors).filter(k => !pairs.some(p => PAIR_ERROR_KEYS[p.code] === k)).join(","))
// code 를 모르는 응답(옛 서버·새 오류)은 서버 문구 그대로, 본문이 비면 넘겨 준 문구.
ok("모르는 code 는 서버 문구", pairErrorText(en, { error: "새 오류", code: "brand_new" }, "fb") === "새 오류")
ok("code 없는 응답은 서버 문구", pairErrorText(en, { error: "옛 서버 문구" }, "fb") === "옛 서버 문구")
ok("본문이 비면 넘겨 준 문구", pairErrorText(en, null, "fb") === "fb" && pairErrorText(en, {}, "fb") === "fb")
ok("아는 code 는 현재 언어", pairErrorText(vi, { error: "코드가 만료되었습니다.", code: "code_expired" }, "fb") === vi.pairErrors.codeExpired)

// ── 3부 ────────────────────────────────────────────────────────────────────────────────
console.log("3부 — 로그인·가입 오류 분류")
const authSamples = [
  [{ message: "Invalid login credentials", code: "invalid_credentials", status: 400 }, "invalid_credentials"],
  [{ message: "Invalid login credentials" }, "invalid_credentials"],
  [{ message: "Email not confirmed", code: "email_not_confirmed" }, "email_not_confirmed"],
  [{ message: "User already registered", code: "user_already_exists", status: 422 }, "email_taken"],
  [{ message: "A user with this email address has already been registered", code: "email_exists" }, "email_taken"],
  [{ message: "Email rate limit exceeded", code: "over_email_send_rate_limit", status: 429 }, "rate_limited"],
  [{ message: "For security purposes, you can only request this after 42 seconds.", status: 429 }, "rate_limited"],
  [{ message: "Request rate limit reached", code: "over_request_rate_limit" }, "rate_limited"],
  [{ message: "Password should be at least 6 characters.", code: "weak_password" }, "weak_password"],
  [{ message: "New password should be different from the old password.", code: "same_password" }, "same_password"],
  [{ message: "Unable to validate email address: invalid format", code: "validation_failed" }, "invalid_email"],
  [{ message: "Email address \"a@b\" is invalid", code: "email_address_invalid" }, "invalid_email"],
  [{ message: "Failed to fetch", name: "AuthRetryableFetchError" }, "network"],
  [{ message: "Database error saving new user", code: "unexpected_failure", status: 500 }, "unknown"],
  [null, "unknown"],
]
for (const [err, want] of authSamples) {
  const got = authErrorCode(err)
  ok(`"${err?.message ?? "null"}" → ${want}`, got === want, got)
}
// 이전 로그인 화면이 보이던 한국어와 같아야 한다(auth-context 가 돌려주던 문구).
ok("ko 잘못된 비밀번호 문구 무변", authErrorText(ko, "invalid_credentials", "x") === "이메일 또는 비밀번호가 올바르지 않습니다.")
ok("ko 이메일 미인증 문구 무변", authErrorText(ko, "email_not_confirmed", "x") === "이메일 인증이 필요합니다. 메일함을 확인해주세요.")
ok("ko 이미 가입된 이메일 문구 무변", authErrorText(ko, "email_taken", "x") === "이미 사용 중인 이메일입니다.")
ok("모르는 오류는 넘겨 준 일반 문구", authErrorText(en, "unknown", "fallback") === "fallback" && authErrorText(en, undefined, "fallback") === "fallback")
for (const code of ["invalid_credentials", "email_not_confirmed", "email_taken", "rate_limited", "weak_password", "invalid_email", "same_password", "network"]) {
  for (const loc of OTHERS) {
    const out = authErrorText(DICTS[loc], code, "")
    ok(`${code} ${loc} 문구 있음·한글 없음`, !!out && !HANGUL.test(out), out)
  }
}

// ── 4부 ────────────────────────────────────────────────────────────────────────────────
console.log("4부 — 사전 4개 언어: 키·자리표시자가 같다")
function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === "object") flatten(v, key, out)
    else out[key] = v
  }
  return out
}
const holders = s => (typeof s === "string" ? [...s.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort().join(",") : "")
function parity(name, dicts) {
  const flat = Object.fromEntries(Object.entries(dicts).map(([loc, d]) => [loc, flatten(d)]))
  const koKeys = Object.keys(flat.ko)
  for (const loc of OTHERS) {
    const keys = Object.keys(flat[loc])
    const missing = koKeys.filter(k => !(k in flat[loc]))
    const extra = keys.filter(k => !(k in flat.ko))
    ok(`${name} ${loc} 키 수 ${keys.length} = ko ${koKeys.length}`, missing.length === 0 && extra.length === 0,
      `빠짐 ${missing.slice(0, 5).join(",")} / 남음 ${extra.slice(0, 5).join(",")}`)
    const bad = koKeys.filter(k => k in flat[loc] && holders(flat.ko[k]) !== holders(flat[loc][k]))
    ok(`${name} ${loc} 자리표시자가 ko 와 같다`, bad.length === 0, bad.slice(0, 5).join(","))
  }
  return flat
}
const flat = parity("공용 사전", DICTS)
parity("농업 기록 사전", agriRecord)
parity("농업 공통 사전", agriCommon)

// 이번에 넣은 섹션 — 영어 채움이나 한글이 남아 있으면 안 된다.
const NEW_SECTIONS = ["recordX.", "alertText.", "authErrors.", "authX.", "pairErrors.", "uiX."]
for (const loc of OTHERS) {
  const left = Object.entries(flat[loc]).filter(([k, v]) => NEW_SECTIONS.some(p => k.startsWith(p)) && typeof v === "string" && HANGUL.test(v))
  ok(`${loc} 새 섹션에 한글 없음`, left.length === 0, left.map(([k]) => k).slice(0, 5).join(","))
}
for (const loc of ["vi", "id"]) {
  // en 과 글자가 완전히 같은 값 = 번역을 안 하고 영어를 채워 둔 자리일 수 있다(짧은 기호·고유명은 제외).
  const same = Object.entries(flat[loc]).filter(([k, v]) =>
    NEW_SECTIONS.some(p => k.startsWith(p)) && typeof v === "string" && v === flat.en[k] && /[a-z]{4,}\s+[a-z]{3,}/i.test(v))
  ok(`${loc} 새 섹션에 영어 채움 없음`, same.length === 0, same.map(([k, v]) => `${k}="${v}"`).slice(0, 6).join(" | "))
}

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
