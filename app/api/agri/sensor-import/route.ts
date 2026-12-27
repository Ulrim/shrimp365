// 센서 측정 파일 가져오기 — 화면이 파일을 검사해 베드·시각별로 묶은 줄을 보낸다.
//
//   { farm_id, rows: [{ tank_id, recorded_at, ppfd?, flow_rate?, temperature? }], dryRun }
//
// 화면 검사(lib/agri-sensor-import.ts checkSensorFile)를 믿지 않고 줄마다 다시 본다. 같은 베드·같은 시각의
// 기록이 이미 있으면 건너뛴다 — 같은 파일을 두 번 올려도 두 번 저장되지 않는다. 지난 기록이라 알림은
// 판정하지 않는다(센서 수신 라우트와 달리 이 길로는 알림이 울리지 않는다).
import type { NextRequest } from "next/server"
import { HttpError, handle, ownsFarm, readJson, userClient } from "@/lib/agri-forecast-server"
import { SENSOR_IMPORT_LIMITS, cleanReadingRow, type ReadingRow } from "@/lib/agri-sensor-import"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PPFD_HINT = "광량(PPFD) 칸이 아직 없습니다. supabase/migrations/ppfd.sql 을 Supabase SQL Editor 에서 실행하세요."

function missingColumn(e: { code?: string; message?: string } | null | undefined): boolean {
  return Boolean(e && (e.code === "42703" || e.code === "PGRST204" || /column .*(does not exist|schema cache)/i.test(e.message ?? "")))
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const { supabase, user } = await userClient(req)
    const body = await readJson(req, 1_500_000)
    const farmId = typeof body.farm_id === "string" && UUID.test(body.farm_id) ? body.farm_id : null
    if (!farmId) throw new HttpError(400, "농장을 고르세요.")
    if (!(await ownsFarm(supabase, user.id, farmId))) throw new HttpError(403, "이 농장에 기록을 올릴 권한이 없습니다.")
    const raw = Array.isArray(body.rows) ? body.rows : []
    if (!raw.length) throw new HttpError(400, "올릴 기록이 없습니다.")
    if (raw.length > SENSOR_IMPORT_LIMITS.maxRowsPerRequest) throw new HttpError(413, `한 번에 ${SENSOR_IMPORT_LIMITS.maxRowsPerRequest}줄까지 올릴 수 있습니다.`)

    const { data: tanks, error: tErr } = await supabase.from("tanks").select("id").eq("farm_id", farmId)
    if (tErr) throw tErr
    const ours = new Set((tanks ?? []).map(t => t.id as string))

    const now = Date.now()
    let rejected = 0
    const clean: ReadingRow[] = []
    const ids = new Set<string>()
    for (const r of raw) {
      const c = cleanReadingRow(r, now)
      if (!c || !ours.has(c.tank_id)) { rejected++; continue }
      const id = `${c.tank_id}|${Date.parse(c.recorded_at)}`
      if (ids.has(id)) { rejected++; continue }   // 화면이 묶었으면 겹칠 수 없다 — 겹치면 받지 않는다
      ids.add(id)
      clean.push(c)
    }

    if (clean.some(c => c.ppfd !== undefined)) {
      const { error } = await supabase.from("water_quality_readings").select("ppfd").limit(1)
      if (missingColumn(error)) throw new HttpError(503, PPFD_HINT)
      if (error) throw error
    }

    // 이미 저장된 기록 — 올리는 베드들의 시각 범위만 읽는다.
    const existing = new Set<string>()
    if (clean.length) {
      const times = clean.map(c => c.recorded_at).sort()
      const tankIds = [...new Set(clean.map(c => c.tank_id))]
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("water_quality_readings")
          .select("tank_id,recorded_at")
          .in("tank_id", tankIds).gte("recorded_at", times[0]).lte("recorded_at", times[times.length - 1])
          .order("recorded_at").order("id").range(from, from + 999)
        if (error) throw error
        for (const o of data ?? []) existing.add(`${o.tank_id}|${Date.parse(o.recorded_at as string)}`)
        if (!data || data.length < 1000) break
      }
    }
    const fresh = clean.filter(c => !existing.has(`${c.tank_id}|${Date.parse(c.recorded_at)}`))
    const summary = { total: raw.length, fresh: fresh.length, existing: clean.length - fresh.length, rejected }

    if (body.dryRun !== false) return Response.json({ dryRun: true, summary })

    let inserted = 0
    for (let i = 0; i < fresh.length; i += 500) {
      const chunk = fresh.slice(i, i + 500).map(c => ({ ...c, source: "sensor" }))
      let { error } = await supabase.from("water_quality_readings").insert(chunk)
      // source 칸(wq_source.sql)이 없는 DB — 출처 없이 한 번 더.
      if (error && missingColumn(error) && /source/.test(error.message ?? "")) {
        ({ error } = await supabase.from("water_quality_readings").insert(chunk.map(({ source, ...rest }) => { void source; return rest })))
      }
      if (error) {
        if (missingColumn(error) && /ppfd/.test(error.message ?? "")) throw new HttpError(503, PPFD_HINT)
        console.error("[sensor-import] insert", error)
        if (error.code === "42501") throw new HttpError(403, `${inserted}건까지 저장했습니다. 이 베드에 기록을 쓸 권한이 없습니다.`)
        throw new HttpError(500, `이 묶음에서 ${inserted}건까지 저장하고 멈췄습니다. 다시 검사하면 저장된 기록은 건너뜁니다.`)
      }
      inserted += chunk.length
    }
    return Response.json({ dryRun: false, summary: { ...summary, inserted } })
  })
}
