// 노지 화면 설정의 서버 쪽 검증(app/api/field/_lib/settings.ts)을 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 이 값은 현장 제어기가 따른다. "0.69 가 저장됐다"·"내려간 값이 저장됐다"는 타입 검사가
// 못 잡는다. 이 저장소에는 service_role 키가 없어 라우트 전체를 돌려 볼 수 없으므로,
// 거부 규칙은 순수 함수로 떼어 여기서 돌린다. DB 쪽 경계는 scripts/check-field-settings-sql.sh,
// 엣지 쪽은 openfield/tests/test_settings_sync.py 가 본다.
//
// 그리고 같은 범위(0.70 ~ 0.95)가 TS·SQL·Python 세 곳에 있다 — 셋이 같은 값인지 읽어서 견준다.
//
//   실행:  node --experimental-strip-types scripts/check-field-settings.mjs
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const {
  CONFIDENCE_MIN, CONFIDENCE_MAX, DEFAULT_FIELD_SETTINGS, parseSettingsPut, parseAppliedReport, applyStateOf,
} = await import("../app/api/field/_lib/settings.ts")

let failed = 0
let passed = 0
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}

const TANK = "10000000-0000-0000-0000-000000000001"
const put = (over = {}, current) => parseSettingsPut({ tank_id: TANK, confidence_threshold: 0.8, advisory_only: false, ...over }, current)
const rejected = (r, code) => r.ok === false && r.status === 422 && r.code === code

console.log("범위 — 0.69 / 0.70 / 0.95 / 0.96")
check("0.69 거부", rejected(put({ confidence_threshold: 0.69 }), "confidence_range"))
check("0.70 허용", put({ confidence_threshold: 0.7 }).ok === true)
check("0.95 허용", put({ confidence_threshold: 0.95 }).ok === true)
check("0.96 거부", rejected(put({ confidence_threshold: 0.96 }), "confidence_range"))
check("0 · 1 · 음수 거부", [0, 1, -0.8].every((v) => rejected(put({ confidence_threshold: v }), "confidence_range")))
// 0.7 + 0.1 은 0.7999999999999999 다 — 부동소수 오차로 거부하면 안 된다.
check("0.7 + 0.1(부동소수 0.7999…)은 0.80 으로 받는다", put({ confidence_threshold: 0.7 + 0.1 }).confidenceThreshold === 0.8)
check("0.01 단위가 아니면 거부(0.705)", rejected(put({ confidence_threshold: 0.705 }), "confidence_step"))
check("0.6999 는 0.70 으로 올려 받지 않는다", put({ confidence_threshold: 0.6999 }).ok === false)

console.log("형")
check('문자열 "0.8" 거부', rejected(put({ confidence_threshold: "0.8" }), "confidence_type"))
check("NaN · Infinity · null · true 거부", [NaN, Infinity, null, true].every((v) => rejected(put({ confidence_threshold: v }), "confidence_type")))
check('운영 모드 "false"(문자열) 거부', rejected(put({ advisory_only: "false" }), "advisory_type"))
check("운영 모드 1 · null 거부", [1, null, undefined].every((v) => rejected(put({ advisory_only: v }), "advisory_type")))
check("tank_id 가 uuid 가 아니면 거부", rejected(put({ tank_id: "1; drop table tanks" }), "tank_id"))
check("본문이 객체가 아니면 400", [null, [], "x", 3].every((b) => parseSettingsPut(b).status === 400))

console.log("올리는 방향만")
const at = (v) => ({ confidence_threshold: v })
check("0.80 → 0.79 거부", rejected(put({ confidence_threshold: 0.79 }, at(0.8)), "confidence_lower"))
check("0.80 → 0.70 거부(범위 안이어도)", rejected(put({ confidence_threshold: 0.7 }, at(0.8)), "confidence_lower"))
check("0.80 → 0.80 허용(운영 모드만 바꾸는 저장)", put({ confidence_threshold: 0.8, advisory_only: true }, at(0.8)).ok === true)
check("0.80 → 0.81 허용", put({ confidence_threshold: 0.81 }, at(0.8)).ok === true)
check("저장값이 0.8000000001 이어도 0.80 은 같은 값으로 본다", put({ confidence_threshold: 0.8 }, at(0.8000000001)).ok === true)
check("0.95 → 0.95 허용, 0.95 → 0.94 거부", put({ confidence_threshold: 0.95 }, at(0.95)).ok === true && rejected(put({ confidence_threshold: 0.94 }, at(0.95)), "confidence_lower"))
check("내리면서 운영 모드를 바꿔도 통째로 거부", rejected(put({ confidence_threshold: 0.75, advisory_only: true }, at(0.8)), "confidence_lower"))

console.log("바꿀 수 없는 값 — 모르는 키는 거부")
for (const key of ["wind_lock", "wind_recover", "field_rules", "installed_devices", "thresholds", "changed_by", "changed_by_email", "version", "user_id"]) {
  check(`'${key}' 를 실어 보내면 거부`, rejected(put({ [key]: 99 }), "unknown_key"))
}
const good = put({ confidence_threshold: 0.85, advisory_only: true })
check("통과한 결과에는 세 값뿐", good.ok && Object.keys(good).sort().join() === "advisoryOnly,confidenceThreshold,ok,tankId")

console.log("엣지 적용 보고")
const rep = (over = {}, eff = {}) => parseAppliedReport({ applied_version: 3, effective: { confidence_threshold: 0.85, advisory_only: true, installed_devices: ["관수밸브", "전 구동부"], ...eff }, ...over })
check("정상 보고", rep()?.appliedVersion === 3 && rep().effective.installed_devices.length === 2)
check("installed_devices null(전부 설치로 봄)", rep({}, { installed_devices: null })?.effective.installed_devices === null)
check("엣지 기본값 0.70 보고도 받는다", rep({}, { confidence_threshold: 0.7 })?.effective.confidence_threshold === 0.7)
check("모양이 어긋나면 null(422 아님)", [null, {}, { applied_version: 1 }, { applied_version: -1, effective: {} }].every((b) => parseAppliedReport(b) === null)
  && rep({ applied_version: "3" }) === null && rep({}, { advisory_only: "true" }) === null && rep({}, { confidence_threshold: 7 }) === null && rep({}, { installed_devices: "all" }) === null)
check("장치 이름은 20개·32자로 자른다", (() => {
  const r = rep({}, { installed_devices: Array.from({ length: 50 }, (_, i) => `장치${i}`.padEnd(60, "x")) })
  return r.effective.installed_devices.length === 20 && r.effective.installed_devices.every((d) => d.length <= 32)
})())
check("보고에 낀 다른 키는 저장하지 않는다", Object.keys(rep({}, { wind_lock: 99 }).effective).sort().join() === "advisory_only,confidence_threshold,installed_devices")

console.log("적용 상태")
check("보고 없음 → never", applyStateOf({ version: 2, applied_version: null, applied_at: null }) === "never")
check("같은 버전 → applied", applyStateOf({ version: 2, applied_version: 2, applied_at: "2026-12-02T00:00:00Z" }) === "applied")
check("뒤처짐 → pending", applyStateOf({ version: 3, applied_version: 2, applied_at: "2026-12-02T00:00:00Z" }) === "pending")
check("바꾼 적 없고(0) 엣지도 0 → applied", applyStateOf({ version: 0, applied_version: 0, applied_at: "2026-12-02T00:00:00Z" }) === "applied")

console.log("같은 범위가 세 곳에서 같은가")
const sql = readFileSync(resolve(ROOT, "supabase/migrations/field_settings.sql"), "utf8")
const py = readFileSync(resolve(ROOT, "openfield/src/ofdf/settings_sync.py"), "utf8")
const engine = readFileSync(resolve(ROOT, "openfield/src/ofdf/action/recommend.py"), "utf8")
const sqlCheck = /CHECK \(confidence_threshold >= ([\d.]+) AND confidence_threshold <= ([\d.]+)\)/.exec(sql)
const sqlDefault = /confidence_threshold double precision NOT NULL DEFAULT ([\d.]+)/.exec(sql)
const sqlFn = /IF v_conf < ([\d.]+) OR v_conf > ([\d.]+) THEN/.exec(sql)
const pyMax = /^CONFIDENCE_MAX = ([\d.]+)$/m.exec(py)
const pyMinIsEngine = /^CONFIDENCE_MIN = CONFIDENCE_THRESHOLD$/m.test(py)
const engineDefault = /^CONFIDENCE_THRESHOLD = ([\d.]+)$/m.exec(engine)
check("SQL CHECK 하한·상한", sqlCheck && Number(sqlCheck[1]) === CONFIDENCE_MIN && Number(sqlCheck[2]) === CONFIDENCE_MAX)
check("SQL 함수 하한·상한", sqlFn && Number(sqlFn[1]) === CONFIDENCE_MIN && Number(sqlFn[2]) === CONFIDENCE_MAX)
check("SQL 기본값 = 하한", sqlDefault && Number(sqlDefault[1]) === CONFIDENCE_MIN)
check("엣지 상한", pyMax && Number(pyMax[1]) === CONFIDENCE_MAX)
check("엣지 하한 = 엔진 기본값 = TS 하한", pyMinIsEngine && engineDefault && Number(engineDefault[1]) === CONFIDENCE_MIN)
check("TS 기본값", DEFAULT_FIELD_SETTINGS.confidence_threshold === 0.7 && DEFAULT_FIELD_SETTINGS.advisory_only === false && DEFAULT_FIELD_SETTINGS.version === 0)
check("SQL 테이블에 L0·L1 칸 이름이 없다", !/^\s+(wind|gust|rain|soil|comms|field_rule|hardware|l0|l1)\w*\s+(double|boolean|integer|numeric|text|jsonb)/im.test(sql))

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
