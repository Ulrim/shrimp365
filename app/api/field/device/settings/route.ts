// 노지 화면 설정 — 엣지(OFDF 제어기)가 5분마다 가져가는 창구.
//
//   POST /api/field/device/settings
//     본문  { applied_version, effective: { confidence_threshold, advisory_only, installed_devices } }
//     응답  { version, confidence_threshold, advisory_only }
//
// 엣지가 **가져간다**(서버가 밀지 않는다). 요청 본문은 적용 보고를 겸한다 — 엣지가 지금
// 실제로 쓰는 값을 applied_* 에 적어 화면의 "장비 적용됨(시각)"에 쓴다. 보고의 모양이
// 어긋나도 설정은 돌려준다(보고 한 칸 때문에 엣지가 설정을 못 가져가면 안 된다).
//
// 인증은 X-Device-Key(판단 수신 라우트 app/api/field/device/judgements 와 같다). 서버는 그
// 키로 tank_id 를 찾는다 — 본문으로 베드를 고를 수 없으니 다른 베드의 설정이 섞이지 않는다.
//
// 응답의 값은 DB CHECK(0.70 ~ 0.95)를 통과한 것이지만 엣지는 믿지 않고 같은 범위로 다시
// 검증한다(openfield/src/ofdf/settings_sync.py). 테이블이 없으면 503 — 엣지는 직전 값을 유지한다.
import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase-server"
import { DEFAULT_FIELD_SETTINGS, parseAppliedReport } from "@/app/api/field/_lib/settings"

export const dynamic = "force-dynamic"

function isMissingTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  if (err.code === "42P01" || err.code === "PGRST205") return true
  return /field_edge_settings/.test(err.message ?? "") && /(does not exist|not find|schema cache)/i.test(err.message ?? "")
}

const notMigrated = () => NextResponse.json(
  { error: "field_edge_settings 테이블이 없습니다. supabase/migrations/field_settings.sql 을 SQL Editor 에서 실행하세요." },
  { status: 503 },
)

export async function POST(req: NextRequest) {
  const key = req.headers.get("X-Device-Key")?.trim()
  if (!key) return NextResponse.json({ error: "X-Device-Key 헤더가 필요합니다." }, { status: 401 })
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "서버에 SUPABASE_SERVICE_ROLE_KEY 가 설정되지 않았습니다." }, { status: 503 })
  }

  // 본문은 없어도 된다(적용 보고 없이 가져가기만 하는 요청).
  let body: unknown = null
  try {
    body = await req.json()
  } catch { /* 보고 없음으로 본다 */ }

  const admin = createAdminClient()
  const { data: device } = await admin
    .from("sensor_devices")
    .select("id, tank_id, active")
    .eq("api_key", key)
    .maybeSingle()
  if (!device) return NextResponse.json({ error: "유효하지 않은 기기 키입니다." }, { status: 401 })
  if (!device.active) return NextResponse.json({ error: "비활성화된 기기입니다." }, { status: 401 })

  const report = parseAppliedReport(body)
  if (report) {
    // 행이 없으면 기본값(0.70 · 자동 · version 0)으로 만든다 — 적용 보고를 둘 자리다.
    // 사람이 바꾼 값(confidence_threshold·advisory_only·version)은 여기서 건드리지 않는다.
    const { error: seedError } = await admin
      .from("field_edge_settings")
      .upsert({ tank_id: device.tank_id }, { onConflict: "tank_id", ignoreDuplicates: true })
    if (seedError) {
      if (isMissingTable(seedError)) return notMigrated()
      console.warn("[field/device/settings] seed non-fatal:", seedError.message)
    } else {
      const { error: reportError } = await admin
        .from("field_edge_settings")
        .update({ applied_version: report.appliedVersion, applied_at: new Date().toISOString(), applied_values: report.effective })
        .eq("tank_id", device.tank_id)
      if (reportError) console.warn("[field/device/settings] report non-fatal:", reportError.message)
    }
  }

  const { data: row, error } = await admin
    .from("field_edge_settings")
    .select("version, confidence_threshold, advisory_only")
    .eq("tank_id", device.tank_id)
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return notMigrated()
    console.error("[field/device/settings] read error:", error)
    return NextResponse.json({ error: "설정을 읽지 못했습니다." }, { status: 500 })
  }

  return NextResponse.json({
    version: row ? Number(row.version) || 0 : DEFAULT_FIELD_SETTINGS.version,
    confidence_threshold: row ? Number(row.confidence_threshold) : DEFAULT_FIELD_SETTINGS.confidence_threshold,
    advisory_only: row ? row.advisory_only === true : DEFAULT_FIELD_SETTINGS.advisory_only,
  })
}
