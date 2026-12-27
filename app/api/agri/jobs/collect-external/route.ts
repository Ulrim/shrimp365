// 외부 자료 수집 배치 — 하루 1회(vercel.json crons). CRON_SECRET 으로만 부른다.
//
// 공휴일(작년·올해·내년)과, 수요 예측 품목이 있는 농업 농장 좌표의 날씨를 받는다.
// 실패는 ext_collect_log 에 남기고 다음 대상으로 넘어간다 — 하나가 실패해도 나머지는 받는다.
import type { NextRequest } from "next/server"
import { createAdminClient } from "@/lib/supabase-server"
import { authorizeCron, handle, regionOf } from "@/lib/agri-forecast-server"
import { collectHolidays, collectWeather } from "@/lib/agri-forecast-collect"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function GET(req: NextRequest) {
  return handle(async () => {
    authorizeCron(req)
    const db = createAdminClient()
    const started = Date.now()
    const holidays = await collectHolidays(db)

    const { data: products, error } = await db.from("agri_products").select("farm_id").eq("active", true)
    if (error) throw error
    const farmIds = [...new Set((products ?? []).map((p) => p.farm_id as string))]
    const regions = new Set<string>()
    if (farmIds.length) {
      const { data: farms } = await db.from("farms").select("id,latitude,longitude,farm_type").in("id", farmIds)
      for (const f of farms ?? []) {
        if (f.farm_type && f.farm_type !== "agriculture") continue
        const r = regionOf(f.latitude as number | null, f.longitude as number | null)
        if (r) regions.add(r)
      }
    }
    const weather = await collectWeather(db, [...regions])
    const all = [...holidays, ...weather]
    return Response.json({
      ok: all.every((r) => r.ok), duration_ms: Date.now() - started,
      results: all.map(({ job, target, ok, rows, message }) => ({ job, target, ok, rows, message })),
    })
  })
}
