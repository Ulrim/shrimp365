// 연동 상태(농가) — 농장의 기기별 수신 상태·브리지 하트비트·최근 사건. 설계 4.3.
import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { HttpError, handle, userClient } from "@/lib/agri-forecast-server"
import { createAdminClient } from "@/lib/supabase-server"
import { loadFarmIntegration } from "@/lib/integration-server"

export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/agri/integration?farm_id=
export async function GET(req: NextRequest) {
  return handle(async () => {
    const { supabase } = await userClient(req)
    const farmId = req.nextUrl.searchParams.get("farm_id") ?? ""
    if (!UUID.test(farmId)) throw new HttpError(400, "농장을 고르세요.")

    // 세션(RLS)으로 농장이 보이면 주인이거나 열람자다(farms_select_viewer).
    const { data: farm, error } = await supabase.from("farms").select("id").eq("id", farmId).maybeSingle()
    if (error) throw error
    if (!farm) throw new HttpError(404, "농장을 찾을 수 없습니다.")

    // 열람자에게는 sensor_devices 읽기 정책이 없다. 정책을 열면 그 줄의 기기 키까지 보이므로
    // 일부러 두지 않았다. 그래서 위에서 권한을 확인한 뒤 서버 키로 **칸을 골라** 읽는다
    // (api_key·last_payload 제외). 서버 키가 없는 배포에서는 세션으로 읽는다(주인만 보인다).
    const db: SupabaseClient = process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : supabase
    const view = await loadFarmIntegration(db, farmId, Date.now())

    // 표도 없고 보여 줄 기기도 없으면 설치 안내로 보낸다. 기기가 있으면 수신 상태만이라도 준다.
    if (view.tablesMissing && view.devices.length === 0) {
      return Response.json({
        error: "연동 상태 테이블이 아직 없습니다.",
        hint: "supabase/migrations/araon_service.sql 을 Supabase SQL Editor 에서 실행하세요.",
        setup: true,
      }, { status: 503 })
    }
    return Response.json(view, { headers: { "Cache-Control": "no-store" } })
  })
}
