// 연동 관제(운영자) — 브리지가 붙은 모든 농장의 연동 상태. 설계 4.5.
import { NextRequest, NextResponse } from "next/server"
import { requireAdmin } from "@/lib/admin-auth"
import { loadAllIntegration } from "@/lib/integration-server"

export const dynamic = "force-dynamic"

// GET /api/admin/integration
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth instanceof NextResponse) return auth

  try {
    const all = await loadAllIntegration(auth.admin, Date.now())
    if (all.tablesMissing) {
      return NextResponse.json({
        error: "연동 상태 테이블이 아직 없습니다.",
        hint: "supabase/migrations/araon_service.sql 을 Supabase SQL Editor 에서 실행하세요.",
        setup: true,
      }, { status: 503 })
    }
    return NextResponse.json(all, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    console.error("[admin/integration]", e instanceof Error ? e.message : e)
    return NextResponse.json({ error: "요청을 처리하지 못했습니다." }, { status: 500 })
  }
}
