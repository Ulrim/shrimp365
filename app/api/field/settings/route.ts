// 노지 화면 설정 — 읽기와 저장.
//
//   GET /api/field/settings?tank=<id>   현재 값 · 엣지 적용 상태 · 변경 이력(최근 50)
//   PUT /api/field/settings             { tank_id, confidence_threshold, advisory_only }
//
// 설계: docs/plans/ofdf-m5-m7.md 4장. 바꿀 수 있는 값은 둘뿐이고, L0·L1 은 테이블에 칸이 없다.
//
// 권한
//   읽기 — 사용자 세션 클라이언트로만 읽는다. RLS(소유자·열람자)가 남의 베드를 걸러 낸다.
//   쓰기 — **농장 소유자만.** 주인은 세션에서 정하고, 본문의 사용자 값(changed_by 등)은
//          받지도 않는다(모르는 키는 422). 소유권을 서버에서 확인한 뒤에만 service_role 로
//          DB 함수 field_settings_apply 를 부른다 — 값·버전·이력을 한 트랜잭션으로 쓴다.
//          열람자(farm_viewers)는 403, 남의 베드는 404(있는지조차 알려 주지 않는다).
//
// 검증은 세 겹 중 가운데다: ① 화면 입력 제한 ② **여기(_lib/settings.ts) + DB CHECK·함수**
// ③ 엣지 재검증(openfield/src/ofdf/settings_sync.py).
//
// SUPABASE_SERVICE_ROLE_KEY 는 이 파일(서버)에서만 쓴다.
import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase-server"
import { sessionClient } from "@/lib/vision-server"
import {
  DEFAULT_FIELD_SETTINGS, isUuid, parseSettingsPut,
  type FieldSettingsLogRow, type FieldSettingsResponse,
} from "@/app/api/field/_lib/settings"

export const dynamic = "force-dynamic"

const LOG_LIMIT = 50
const MIGRATION_HINT = "설정 테이블이 없습니다. supabase/migrations/field_settings.sql 을 SQL Editor 에서 실행하세요."

/** 테이블·함수가 아직 없다(마이그레이션 전). */
function isNotMigrated(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "PGRST202" || err.code === "42883") return true
  return /field_edge_settings|field_settings_apply/.test(err.message ?? "") && /(does not exist|not find|schema cache)/i.test(err.message ?? "")
}

const unauthorized = () => NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })
const notFound = () => NextResponse.json({ error: "베드를 찾을 수 없습니다." }, { status: 404 })

export async function GET(req: NextRequest) {
  const supabase = sessionClient(req)
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return unauthorized()

  const tankId = req.nextUrl.searchParams.get("tank")
  if (!isUuid(tankId)) return NextResponse.json({ error: "tank 가 올바르지 않습니다." }, { status: 400 })

  // RLS 가 건다 — 소유자·열람자가 아니면 베드가 안 보인다.
  const { data: tank } = await supabase.from("tanks").select("id, farm_id").eq("id", tankId).maybeSingle()
  if (!tank) return notFound()
  // 소유자인가 — farms 를 내 user_id 로 찾는다. 열람자는 farms 가 보여도 user_id 가 달라 0행이다.
  const { data: owned } = await supabase.from("farms").select("id").eq("id", tank.farm_id).eq("user_id", user.id).maybeSingle()

  const base: FieldSettingsResponse = {
    ready: true,
    canEdit: !!owned,
    settings: { ...DEFAULT_FIELD_SETTINGS, updated_at: null },
    applied: { version: null, at: null, values: null },
    log: [],
  }

  const { data: row, error } = await supabase
    .from("field_edge_settings")
    .select("confidence_threshold, advisory_only, version, updated_at, applied_version, applied_at, applied_values")
    .eq("tank_id", tankId)
    .maybeSingle()
  if (error) {
    if (isNotMigrated(error)) return NextResponse.json({ ...base, ready: false, canEdit: false } satisfies FieldSettingsResponse)
    console.error("[field/settings] read error:", error)
    return NextResponse.json({ error: "설정을 읽지 못했습니다." }, { status: 500 })
  }
  if (row) {
    base.settings = {
      version: Number(row.version) || 0,
      confidence_threshold: Number(row.confidence_threshold),
      advisory_only: row.advisory_only === true,
      updated_at: row.updated_at ?? null,
    }
    base.applied = {
      version: typeof row.applied_version === "number" ? row.applied_version : null,
      at: row.applied_at ?? null,
      values: row.applied_values && typeof row.applied_values === "object" ? row.applied_values : null,
    }
  }

  const { data: log, error: logError } = await supabase
    .from("field_edge_settings_log")
    .select("id, version, field, old_value, new_value, changed_by_email, changed_at")
    .eq("tank_id", tankId)
    .order("changed_at", { ascending: false })
    .limit(LOG_LIMIT)
  if (logError && !isNotMigrated(logError)) console.warn("[field/settings] log read:", logError.message)
  base.log = (log ?? []) as FieldSettingsLogRow[]

  return NextResponse.json(base)
}

export async function PUT(req: NextRequest) {
  const supabase = sessionClient(req)
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return unauthorized()

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "요청 본문이 유효한 JSON이 아닙니다." }, { status: 400 })
  }
  // 모양·범위부터 본다(현재 값 없이). 여기서 걸리면 DB 를 건드리지 않는다.
  const shape = parseSettingsPut(body)
  if (!shape.ok) return NextResponse.json({ error: shape.error, code: shape.code, field: shape.field }, { status: shape.status })

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "서버에 SUPABASE_SERVICE_ROLE_KEY 가 설정되지 않았습니다." }, { status: 503 })
  }
  const admin = createAdminClient()

  // 소유권 — 서버에서, 세션의 user.id 로. 본문이 말하는 주인은 없다.
  const { data: tank } = await admin.from("tanks").select("id, farm_id, tank_type").eq("id", shape.tankId).maybeSingle()
  if (!tank) return notFound()
  const { data: farm } = await admin.from("farms").select("id, user_id, farm_type").eq("id", tank.farm_id).maybeSingle()
  if (!farm) return notFound()
  if (farm.user_id !== user.id) {
    // 열람자는 "있지만 못 바꾼다", 그 밖의 사람에게는 있는지도 알려 주지 않는다.
    const { data: viewer } = await admin.from("farm_viewers").select("farm_id").eq("farm_id", farm.id).eq("user_id", user.id).maybeSingle()
    if (viewer) return NextResponse.json({ error: "열람 계정은 설정을 바꿀 수 없습니다. 농장 소유자만 바꿀 수 있습니다." }, { status: 403 })
    return notFound()
  }
  if (farm.farm_type !== "agriculture" || tank.tank_type !== "노지") {
    return NextResponse.json({ error: "노지 베드에서만 쓰는 설정입니다." }, { status: 422 })
  }

  // 올리는 방향만 — 현재 값과 견준다. (DB 함수가 한 번 더 막는다: 두 저장이 겹쳐도 안전하다.)
  const { data: current, error: readError } = await admin
    .from("field_edge_settings").select("confidence_threshold").eq("tank_id", shape.tankId).maybeSingle()
  if (readError) {
    if (isNotMigrated(readError)) return NextResponse.json({ error: MIGRATION_HINT }, { status: 503 })
    console.error("[field/settings] read error:", readError)
    return NextResponse.json({ error: "설정을 읽지 못했습니다." }, { status: 500 })
  }
  const parsed = parseSettingsPut(body, { confidence_threshold: Number(current?.confidence_threshold ?? DEFAULT_FIELD_SETTINGS.confidence_threshold) })
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, code: parsed.code, field: parsed.field }, { status: parsed.status })

  const { data, error } = await admin.rpc("field_settings_apply", {
    p_tank_id: parsed.tankId,
    p_confidence: parsed.confidenceThreshold,
    p_advisory_only: parsed.advisoryOnly,
    p_user: user.id,
    p_email: user.email ?? null,
  })
  if (error) {
    if (isNotMigrated(error)) return NextResponse.json({ error: MIGRATION_HINT }, { status: 503 })
    const message = error.message ?? ""
    if (message.includes("confidence_lower_not_allowed")) {
      return NextResponse.json({ error: "신뢰도 기준은 올리는 방향으로만 바꿀 수 있습니다.", code: "confidence_lower", field: "confidence_threshold" }, { status: 422 })
    }
    if (message.includes("confidence_out_of_range") || message.includes("invalid_arguments") || error.code === "23514") {
      return NextResponse.json({ error: "허용 범위를 벗어난 값입니다.", code: "confidence_range", field: "confidence_threshold" }, { status: 422 })
    }
    console.error("[field/settings] apply error:", error)
    return NextResponse.json({ error: "설정을 저장하지 못했습니다." }, { status: 500 })
  }
  return NextResponse.json(data)
}
