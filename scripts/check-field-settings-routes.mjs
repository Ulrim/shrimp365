// 노지 화면 설정 라우트가 **인증·소유권·검증**을 실제로 지키는지 HTTP 로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 이 라우트로 저장된 값은 현장 제어기가 따른다. "열람자가 저장할 수 있는가", "남의 베드를
// 본문으로 지목해 바꿀 수 있는가", "기기 키로 다른 베드의 설정을 가져갈 수 있는가"는
// 타입 검사도 빌드도 잡지 못한다. 그래서 **실제로 서버를 띄우고 HTTP 로 주고받아** 본다
// (scripts/check-vision-snapshot.mjs 와 같은 방식).
//
// Supabase 는 흉내 낸 서버로 세운다 — supabase-js 가 실제로 보내는 요청(PostgREST 문법)을
// 받아 처리하고, 로그인 사용자 요청에는 RLS 자리를 대신해 자기 것만 돌려준다. DB 함수
// field_settings_apply 의 규칙 자체(범위·방향·이력)는 scripts/check-field-settings-sql.sh 가
// 진짜 PostgreSQL 로 본다. 여기서는 **라우트가 거기까지 가기 전에 무엇을 막는가**를 본다.
//
//   실행:  node scripts/check-field-settings-routes.mjs
//   필요:  먼저 `VERCEL=1 npx next build` 를 한 번 돌려 둘 것
//          (VERCEL 없이 빌드하면 standalone 이 되어 `next start` 가 안 된다).
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { once } from "node:events"

const STUB_PORT = 54331
const APP_PORT = 3131
const SERVICE_KEY = "test-service-role-key"
const ANON_KEY = "test-anon-key"

const OWNER = "a0000000-0000-0000-0000-000000000001"
const VIEWER = "b0000000-0000-0000-0000-000000000002"
const STRANGER = "c0000000-0000-0000-0000-000000000003"
const EMAIL = { [OWNER]: "owner@example.test", [VIEWER]: "viewer@example.test", [STRANGER]: "stranger@example.test" }

const FARM = "f0000000-0000-0000-0000-000000000001"
const OTHER_FARM = "f0000000-0000-0000-0000-000000000002"
const SHRIMP_FARM = "f0000000-0000-0000-0000-000000000003"
const T_FIELD = "10000000-0000-0000-0000-000000000001"     // 주인의 노지 베드
const T_INDOOR = "10000000-0000-0000-0000-000000000002"    // 주인의 실내 베드
const T_OTHER = "10000000-0000-0000-0000-000000000009"     // 남(STRANGER)의 노지 베드
const T_POND = "10000000-0000-0000-0000-000000000005"      // 주인의 새우 수조(tank_type 기본값이 '노지')

const farms = [
  { id: FARM, user_id: OWNER, farm_type: "agriculture" },
  { id: OTHER_FARM, user_id: STRANGER, farm_type: "agriculture" },
  { id: SHRIMP_FARM, user_id: OWNER, farm_type: "shrimp" },
]
const tanks = [
  { id: T_FIELD, farm_id: FARM, tank_type: "노지" },
  { id: T_INDOOR, farm_id: FARM, tank_type: "실내" },
  { id: T_OTHER, farm_id: OTHER_FARM, tank_type: "노지" },
  { id: T_POND, farm_id: SHRIMP_FARM, tank_type: "노지" },
]
const viewers = [{ farm_id: FARM, user_id: VIEWER }]
const devices = [
  { id: "d0000000-0000-0000-0000-000000000001", tank_id: T_FIELD, active: true, api_key: "key-field" },
  { id: "d0000000-0000-0000-0000-000000000002", tank_id: T_OTHER, active: true, api_key: "key-other" },
  { id: "d0000000-0000-0000-0000-000000000003", tank_id: T_FIELD, active: false, api_key: "key-inactive" },
]
/** tank_id → 설정 행. */
const settings = new Map()
const log = []
const judgements = []
/** 흉내 서버의 스위치. */
const flags = { migrated: true, rpcError: null, modeColumn: true, rpcCalls: 0, adminWrites: 0 }

const farmOf = (tankId) => farms.find((f) => f.id === tanks.find((t) => t.id === tankId)?.farm_id)
/** RLS 자리 — 소유자·열람자만 그 농장의 것을 본다. */
const canRead = (userId, tankId) => {
  const farm = farmOf(tankId)
  return !!farm && (farm.user_id === userId || viewers.some((v) => v.farm_id === farm.id && v.user_id === userId))
}

function eqFilters(url) {
  const out = {}
  for (const [key, raw] of url.searchParams) {
    if (["select", "order", "limit", "on_conflict", "columns"].includes(key)) continue
    if (raw.startsWith("eq.")) out[key] = raw.slice(3)
  }
  return out
}
const match = (row, filters) => Object.entries(filters).every(([k, v]) => String(row[k]) === v)

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${STUB_PORT}`)
  const auth = req.headers.authorization ?? ""
  const isAdmin = auth === `Bearer ${SERVICE_KEY}`
  const userId = auth.startsWith("Bearer tok-") ? auth.slice("Bearer tok-".length) : null
  let body = ""
  for await (const chunk of req) body += chunk
  const json = (code, value) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)) }
  const missing = (what) => json(404, { code: "PGRST205", message: `Could not find the table 'public.${what}' in the schema cache` })
  const filters = eqFilters(url)
  const table = url.pathname.replace("/rest/v1/", "")

  if (url.pathname === "/auth/v1/user") {
    if (!userId || !EMAIL[userId]) return json(401, { message: "no session" })
    return json(200, { id: userId, aud: "authenticated", email: EMAIL[userId], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() })
  }
  if (!isAdmin && !userId) return json(401, { message: "no auth" })

  if (table === "tanks" && req.method === "GET") {
    return json(200, tanks.filter((t) => match(t, filters) && (isAdmin || canRead(userId, t.id))))
  }
  if (table === "farms" && req.method === "GET") {
    // farm_viewers_muan.sql: 열람자도 farms 행을 읽는다. 소유 판정은 user_id 필터가 한다.
    return json(200, farms.filter((f) => match(f, filters) && (isAdmin || f.user_id === userId || viewers.some((v) => v.farm_id === f.id && v.user_id === userId))))
  }
  if (table === "farm_viewers" && req.method === "GET") {
    return json(200, viewers.filter((v) => match(v, filters) && (isAdmin || v.user_id === userId)))
  }
  if (table === "sensor_devices") {
    if (!isAdmin) return json(200, [])
    if (req.method === "GET") return json(200, devices.filter((d) => match(d, filters)))
    if (req.method === "PATCH") return json(200, [])
  }
  if (table === "alerts") return json(200, [])

  if (table === "field_edge_settings") {
    if (!flags.migrated) return missing("field_edge_settings")
    if (req.method === "GET") {
      return json(200, [...settings.values()].filter((s) => match(s, filters) && (isAdmin || canRead(userId, s.tank_id))))
    }
    if (!isAdmin) return json(403, { code: "42501", message: "permission denied for table field_edge_settings" })
    flags.adminWrites++
    if (req.method === "POST") {     // upsert(ignoreDuplicates) — 없을 때만 기본값으로 만든다
      const parsed = JSON.parse(body)
      for (const row of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!settings.has(row.tank_id)) {
          settings.set(row.tank_id, { tank_id: row.tank_id, confidence_threshold: 0.7, advisory_only: false, version: 0,
            updated_at: null, applied_version: null, applied_at: null, applied_values: null })
        }
      }
      return json(201, [])
    }
    if (req.method === "PATCH") {
      const patch = JSON.parse(body)
      for (const row of settings.values()) if (match(row, filters)) Object.assign(row, patch)
      return json(200, [])
    }
  }
  if (table === "field_edge_settings_log" && req.method === "GET") {
    if (!flags.migrated) return missing("field_edge_settings_log")
    return json(200, log.filter((l) => match(l, filters) && (isAdmin || canRead(userId, l.tank_id))).reverse())
  }
  if (table === "rpc/field_settings_apply") {
    if (!isAdmin) return json(403, { code: "42501", message: "permission denied for function field_settings_apply" })
    if (!flags.migrated) return json(404, { code: "PGRST202", message: "Could not find the function public.field_settings_apply in the schema cache" })
    flags.rpcCalls++
    if (flags.rpcError) return json(400, { code: "22023", message: flags.rpcError })
    const a = JSON.parse(body)
    const cur = settings.get(a.p_tank_id) ?? { tank_id: a.p_tank_id, confidence_threshold: 0.7, advisory_only: false, version: 0,
      updated_at: null, applied_version: null, applied_at: null, applied_values: null }
    settings.set(a.p_tank_id, cur)
    const changed = []
    if (Math.round(a.p_confidence * 100) !== Math.round(cur.confidence_threshold * 100)) changed.push("confidence_threshold")
    if (a.p_advisory_only !== cur.advisory_only) changed.push("advisory_only")
    if (changed.length) {
      cur.version += 1
      for (const field of changed) {
        log.push({ id: `l${log.length}`, tank_id: a.p_tank_id, version: cur.version, field,
          old_value: field === "advisory_only" ? String(cur.advisory_only) : cur.confidence_threshold.toFixed(2),
          new_value: field === "advisory_only" ? String(a.p_advisory_only) : a.p_confidence.toFixed(2),
          changed_by: a.p_user, changed_by_email: a.p_email, changed_at: new Date().toISOString() })
      }
      cur.confidence_threshold = a.p_confidence
      cur.advisory_only = a.p_advisory_only
      cur.updated_at = new Date().toISOString()
    }
    return json(200, { changed, version: cur.version, confidence_threshold: cur.confidence_threshold, advisory_only: cur.advisory_only })
  }
  if (table === "field_risk_judgements" && req.method === "POST") {
    const rows = JSON.parse(body)
    if (!flags.modeColumn && rows.some((r) => "mode" in r)) {
      return json(400, { code: "PGRST204", message: "Could not find the 'mode' column of 'field_risk_judgements' in the schema cache" })
    }
    judgements.push(...rows)
    return json(201, rows.map((_, i) => ({ id: `j${i}` })))
  }

  json(404, { message: `흉내 서버가 모르는 경로: ${req.method} ${url.pathname}` })
})

// ── 검사 ────────────────────────────────────────────────────────────────────
let failures = 0
let passes = 0
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ok  " : "FAIL  "}${name}${ok || !detail ? "" : ` — ${detail}`}`)
  if (ok) passes++
  else failures++
}

/** @supabase/ssr 가 쓰는 쿠키 모양(base64- 접두사 + base64url(JSON)). */
function cookieOf(userId) {
  const session = {
    access_token: `tok-${userId}`, token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "test-refresh",
    user: { id: userId, aud: "authenticated", email: EMAIL[userId], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  }
  return `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`
}

const app = (path) => `http://127.0.0.1:${APP_PORT}${path}`
const get = (tank, userId) => fetch(app(`/api/field/settings?tank=${tank}`), { headers: userId ? { Cookie: cookieOf(userId) } : {} })
const put = (body, userId) => fetch(app("/api/field/settings"), {
  method: "PUT", headers: { "Content-Type": "application/json", ...(userId ? { Cookie: cookieOf(userId) } : {}) },
  body: typeof body === "string" ? body : JSON.stringify(body),
})
const device = (key, body) => fetch(app("/api/field/device/settings"), {
  method: "POST", headers: { "Content-Type": "application/json", ...(key ? { "X-Device-Key": key } : {}) },
  body: body === undefined ? "" : JSON.stringify(body),
})
const good = (over = {}) => ({ tank_id: T_FIELD, confidence_threshold: 0.8, advisory_only: false, ...over })
const st = (res) => `받은 상태: ${res.status}`

async function run() {
  let res, j

  console.log("읽기 — GET /api/field/settings")
  res = await get(T_FIELD, null)
  check("로그인 없이 읽으면 401", res.status === 401, st(res))
  res = await get("not-a-uuid", OWNER)
  check("tank 가 uuid 가 아니면 400", res.status === 400, st(res))
  res = await get(T_FIELD, STRANGER)
  check("남의 베드는 404(있는지도 알려 주지 않는다)", res.status === 404, st(res))
  res = await get(T_FIELD, OWNER); j = await res.json()
  check("주인은 읽는다 — 저장 전에는 기본값(0.70 · 자동 · v0)", res.status === 200 && j.ready === true && j.canEdit === true
    && j.settings.confidence_threshold === 0.7 && j.settings.advisory_only === false && j.settings.version === 0 && j.log.length === 0, JSON.stringify(j))
  check("적용 보고가 없으면 applied 가 비어 있다", j.applied.at === null && j.applied.version === null)
  res = await get(T_FIELD, VIEWER); j = await res.json()
  check("열람자는 읽되 canEdit 이 false", res.status === 200 && j.canEdit === false, JSON.stringify(j))

  console.log("쓰기 — 인증·소유권")
  res = await put(good(), null)
  check("로그인 없이 저장하면 401", res.status === 401, st(res))
  res = await put(good(), VIEWER)
  check("열람자가 저장하면 403", res.status === 403, st(res))
  res = await put(good(), STRANGER)
  check("남이 저장하면 404", res.status === 404, st(res))
  res = await put(good({ tank_id: T_OTHER }), OWNER)
  check("주인이 본문으로 남의 베드를 지목하면 404", res.status === 404, st(res))
  res = await put(good({ tank_id: "10000000-0000-0000-0000-0000000000ff" }), OWNER)
  check("없는 베드는 404", res.status === 404, st(res))
  res = await put(good({ tank_id: T_INDOOR }), OWNER)
  check("노지가 아닌 베드는 422", res.status === 422, st(res))
  res = await put(good({ tank_id: T_POND }), OWNER)
  check("새우 수조(tank_type 기본값이 '노지')는 422", res.status === 422, st(res))
  check("여기까지 저장 함수는 한 번도 불리지 않았다", flags.rpcCalls === 0 && settings.size === 0 && log.length === 0, `rpc ${flags.rpcCalls}`)

  console.log("쓰기 — 값 검증(0.69 / 0.70 / 0.95 / 0.96 · 형 · 모르는 키)")
  for (const [name, body] of [
    ["0.69", good({ confidence_threshold: 0.69 })],
    ["0.96", good({ confidence_threshold: 0.96 })],
    ['문자열 "0.8"', good({ confidence_threshold: "0.8" })],
    ["0.705(0.01 단위 아님)", good({ confidence_threshold: 0.705 })],
    ['운영 모드 "true"', good({ advisory_only: "true" })],
    ["changed_by 위조", good({ changed_by: STRANGER })],
    ["changed_by_email 위조", good({ changed_by_email: "admin@example.test" })],
    ["user_id 위조", good({ user_id: STRANGER })],
    ["version 위조", good({ version: 99 })],
    ["L1 수치(wind_lock)", good({ wind_lock: 99 })],
    ["installed_devices", good({ installed_devices: ["차광막"] })],
  ]) {
    res = await put(body, OWNER)
    check(`${name} → 422`, res.status === 422, st(res))
  }
  res = await put("{깨진", OWNER)
  check("깨진 JSON → 400", res.status === 400, st(res))
  check("거부된 요청은 저장 함수까지 가지 않았다", flags.rpcCalls === 0 && log.length === 0, `rpc ${flags.rpcCalls}`)

  console.log("쓰기 — 저장과 이력")
  res = await put(good({ confidence_threshold: 0.7 }), OWNER); j = await res.json()
  check("0.70(하한)은 받는다 — 기본값과 같아 바뀐 것 없음", res.status === 200 && j.changed.length === 0 && j.version === 0, JSON.stringify(j))
  res = await put(good({ confidence_threshold: 0.8 }), OWNER); j = await res.json()
  check("0.70 → 0.80 저장", res.status === 200 && j.version === 1 && j.confidence_threshold === 0.8, JSON.stringify(j))
  check("이력의 '누가'는 세션의 사용자다", log.length === 1 && log[0].changed_by === OWNER && log[0].changed_by_email === EMAIL[OWNER], JSON.stringify(log[0]))
  check("이력: 이전값 → 새값", log[0].old_value === "0.70" && log[0].new_value === "0.80")

  console.log("쓰기 — 내리기(범위 안이면 받고 이력이 남는다)")
  res = await put(good({ confidence_threshold: 0.79 }), OWNER); j = await res.json()
  check("0.80 → 0.79 는 200", res.status === 200 && j.version === 2 && j.confidence_threshold === 0.79, JSON.stringify(j))
  check("내린 것도 이력 1줄 — 누가·이전값 → 새값", log.length === 2 && log[1].old_value === "0.80" && log[1].new_value === "0.79" && log[1].changed_by === OWNER, JSON.stringify(log[1]))
  const before = flags.rpcCalls
  res = await put(good({ confidence_threshold: 0.69 }), OWNER); j = await res.json()
  check("0.79 → 0.69 는 422(범위) — 내리는 길로도 0.70 미만은 안 된다", res.status === 422 && j.code === "confidence_range", JSON.stringify(j))
  check("저장 함수까지 가지 않았고 값·이력 그대로", flags.rpcCalls === before && settings.get(T_FIELD).confidence_threshold === 0.79 && log.length === 2)
  res = await put(good({ confidence_threshold: 0.79 }), VIEWER)
  check("열람자는 내리는 것도 못 한다(403)", res.status === 403, st(res))
  // SQL 을 다시 실행하지 않은 DB(이전 판 함수)는 내림을 거부한다 — 500 이 아니라 "다시 실행하라"로.
  flags.rpcError = "confidence_lower_not_allowed"
  res = await put(good({ confidence_threshold: 0.75 }), OWNER); j = await res.json()
  check("이전 판 DB 함수의 거부는 503 + field_settings.sql 재실행 안내", res.status === 503 && j.code === "stale_migration" && /field_settings\.sql/.test(j.error ?? ""), JSON.stringify(j))
  flags.rpcError = "confidence_out_of_range"
  res = await put(good({ confidence_threshold: 0.85 }), OWNER)
  check("DB 가 거부한 범위 밖도 422", res.status === 422, st(res))
  flags.rpcError = null

  res = await put(good({ confidence_threshold: 0.95, advisory_only: true }), OWNER); j = await res.json()
  check("0.95(상한) + 권고 고정 저장 — 이력 두 줄, 같은 버전", res.status === 200 && j.version === 3 && log.filter((l) => l.version === 3).length === 2, JSON.stringify(j))

  console.log("엣지 — POST /api/field/device/settings")
  res = await device(null, {})
  check("기기 키 없으면 401", res.status === 401, st(res))
  res = await device("unknown-key", {})
  check("모르는 기기 키는 401", res.status === 401, st(res))
  res = await device("key-inactive", {})
  check("비활성 기기는 401", res.status === 401, st(res))
  res = await device("key-field", undefined); j = await res.json()
  check("본문 없이도 설정을 돌려준다", res.status === 200 && j.version === 3 && j.confidence_threshold === 0.95 && j.advisory_only === true, JSON.stringify(j))
  check("응답에는 세 값뿐", Object.keys(j).sort().join() === "advisory_only,confidence_threshold,version")
  check("보고가 없으면 applied 를 건드리지 않는다", settings.get(T_FIELD).applied_at === null)

  res = await device("key-field", { applied_version: 2, effective: { confidence_threshold: 0.95, advisory_only: true, installed_devices: ["관수밸브", "전 구동부"] } })
  check("적용 보고를 받는다", res.status === 200 && settings.get(T_FIELD).applied_version === 2 && !!settings.get(T_FIELD).applied_at, JSON.stringify(settings.get(T_FIELD)))
  check("보고가 사람이 정한 값을 바꾸지 못한다", settings.get(T_FIELD).confidence_threshold === 0.95 && settings.get(T_FIELD).version === 3)
  res = await device("key-field", { applied_version: 2, tank_id: T_OTHER, version: 99, confidence_threshold: 0.7, advisory_only: false,
    effective: { confidence_threshold: 0.7, advisory_only: false, installed_devices: null } })
  check("본문으로 다른 베드를 지목해도 제 베드에만 적힌다", !settings.has(T_OTHER) && settings.get(T_FIELD).version === 3 && settings.get(T_FIELD).confidence_threshold === 0.95)
  res = await device("key-field", { applied_version: "x", effective: "?" }); j = await res.json()
  check("보고 모양이 어긋나도 설정은 돌려준다", res.status === 200 && j.confidence_threshold === 0.95, JSON.stringify(j))

  res = await device("key-other", { applied_version: 0, effective: { confidence_threshold: 0.7, advisory_only: false, installed_devices: null } }); j = await res.json()
  check("다른 베드의 기기는 제 베드의 기본값을 받는다(섞이지 않는다)", res.status === 200 && j.version === 0 && j.confidence_threshold === 0.7 && j.advisory_only === false, JSON.stringify(j))
  check("그 보고는 그 베드 행에만 적힌다", settings.get(T_OTHER)?.applied_version === 0 && settings.get(T_FIELD).applied_version === 2)

  res = await get(T_FIELD, OWNER); j = await res.json()
  check("화면이 적용 상태와 설치 구동부를 읽는다", j.applied.version === 2 && j.applied.values?.installed_devices === null && j.settings.version === 3 && j.log.length === 4, JSON.stringify(j.applied))
  res = await get(T_FIELD, VIEWER); j = await res.json()
  check("열람자도 이력을 읽는다", j.log.length === 4 && j.canEdit === false)

  console.log("마이그레이션 전 — 깨지지 않고 안내로 떨어진다")
  flags.migrated = false
  res = await get(T_FIELD, OWNER); j = await res.json()
  check("GET 은 200 · ready:false", res.status === 200 && j.ready === false && j.canEdit === false, JSON.stringify(j))
  res = await put(good({ confidence_threshold: 0.95, advisory_only: false }), OWNER); j = await res.json()
  check("PUT 은 503 + 어느 SQL 인지", res.status === 503 && /field_settings\.sql/.test(j.error ?? ""), JSON.stringify(j))
  res = await device("key-field", { applied_version: 2, effective: { confidence_threshold: 0.95, advisory_only: true, installed_devices: null } }); j = await res.json()
  check("엣지는 503 을 받는다(직전 값 유지)", res.status === 503 && /field_settings\.sql/.test(j.error ?? ""), JSON.stringify(j))
  flags.migrated = true

  console.log("판단 수신 — mode 칸이 아직 없는 DB 에서도 판단이 올라온다")
  const judgement = (mode) => ({ ts: "2026-12-02T10:00:00+09:00", risk: "frost", horizon_h: 3, level: 0, ...(mode === undefined ? {} : { mode }) })
  const upload = (items) => fetch(app("/api/field/device/judgements"), {
    method: "POST", headers: { "Content-Type": "application/json", "X-Device-Key": "key-field" }, body: JSON.stringify({ judgements: items }),
  })
  res = await upload([judgement("자동")]); j = await res.json()
  check("mode 칸이 있으면 mode 가 저장된다", res.status === 200 && j.accepted === 1 && judgements.at(-1).mode === "자동", JSON.stringify(j))
  res = await upload([judgement()])
  check("구버전 엣지(mode 없음)는 mode 키 없이 저장된다", res.status === 200 && !("mode" in judgements.at(-1)), JSON.stringify(judgements.at(-1)))
  flags.modeColumn = false
  const count = judgements.length
  res = await upload([judgement("권고(농가 승인 필요)")]); j = await res.json()
  check("field_report.sql 전(mode 칸 없음) — mode 를 떼고 다시 넣어 판단은 저장된다", res.status === 200 && j.accepted === 1 && judgements.length === count + 1 && !("mode" in judgements.at(-1)), `${res.status} ${JSON.stringify(j)}`)
  flags.modeColumn = true
}

// ── 띄우고 내리기 ───────────────────────────────────────────────────────────
stub.listen(STUB_PORT)
await once(stub, "listening")

const server = spawn("npx", ["next", "start", "--port", String(APP_PORT)], {
  detached: true,
  env: {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${STUB_PORT}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    NODE_ENV: "production",
    VERCEL: "1",
  },
  stdio: ["ignore", "pipe", "pipe"],
})
const out = []
server.stdout.on("data", (d) => out.push(String(d)))
server.stderr.on("data", (d) => out.push(String(d)))

async function waitForApp(timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      await fetch(app("/api/field/device/settings"), { method: "POST", body: "x" })
      return true
    } catch {
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  return false
}

try {
  if (!(await waitForApp())) {
    console.error("서버가 뜨지 않았습니다. `VERCEL=1 npx next build` 를 먼저 돌렸는지 확인하세요.")
    console.error(out.join(""))
    process.exitCode = 1
  } else {
    await run()
    console.log(failures === 0 ? `\n전부 통과했습니다 — ${passes}건.` : `\n${failures}건 실패했습니다.`)
    if (failures > 0) { process.exitCode = 1; console.error(out.join("").split("\n").filter((l) => /error|Error/.test(l)).slice(-15).join("\n")) }
  }
} finally {
  try { process.kill(-server.pid, "SIGTERM") } catch { server.kill("SIGTERM") }
  stub.close()
}
