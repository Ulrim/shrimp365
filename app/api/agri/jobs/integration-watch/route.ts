// 연동 끊김 감시 배치 — CRON_SECRET 으로만 부른다. 설계 4.6.
//
// 브리지로 붙은(하트비트를 보낸 적 있는) 기기 중 30분 넘게 수신이 없는 것을 찾아
// `offline` 사건을 남기고 농장 주인에게 웹푸시한다. 다시 수신되면 `recovered` 를 남긴다.
// 화면의 상태는 조회 시점에 따로 계산한다 — 이 배치는 알림 보조라 하루 한 번만 돌아도 된다.
import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase-server"
import { authorizeCron, handle, isMissingTable } from "@/lib/agri-forecast-server"
import { recordEvent } from "@/lib/integration-server"
import { deviceState } from "@/lib/integration-status"
import { operatorUserIds, pushToUsers, sendAlertPush } from "@/lib/push-server"

export const dynamic = "force-dynamic"
export const maxDuration = 60

type Row = Record<string, unknown>

export async function GET(req: NextRequest) {
  return handle(async () => {
    authorizeCron(req)
    const db = createAdminClient()
    const now = Date.now()

    const { data: beats, error } = await db.from("integration_heartbeats").select("device_id").limit(5000)
    if (error) {
      if (isMissingTable(error)) return Response.json({ ok: true, setup: true, checked: 0, offline: 0, recovered: 0 })
      throw error
    }
    const ids = ((beats as Row[] | null) ?? []).map((b) => b.device_id as string)

    const devices: Row[] = []
    for (let i = 0; i < ids.length; i += 100) {
      // 칸을 명시한다 — api_key·last_payload 는 읽지 않는다.
      const { data, error: devError } = await db.from("sensor_devices")
        .select("id, name, tank_id, active, last_seen_at").in("id", ids.slice(i, i + 100))
      if (devError) throw devError
      devices.push(...((data as Row[] | null) ?? []))
    }

    let offline = 0, recovered = 0, checked = 0
    // 운영자 목록은 한 번만 찾는다(끊긴 기기가 여럿이어도).
    let operators: string[] | undefined
    for (const d of devices) {
      const state = deviceState(now, {
        active: d.active as boolean | null, last_seen_at: d.last_seen_at as string | null,
      })
      // 꺼 둔 기기·아직 한 번도 안 붙은 기기는 끊김이 아니다. 지연(5~30분)은 건드리지 않는다.
      if (state === "inactive" || state === "never") continue
      checked++
      const deviceId = d.id as string

      // 같은 끊김을 두 번 알리지 않게, 이 기기의 마지막 끊김/복귀 사건을 본다.
      const { data: last, error: lastError } = await db.from("integration_events")
        .select("kind").eq("device_id", deviceId).in("kind", ["offline", "recovered"])
        .order("created_at", { ascending: false }).limit(1).maybeSingle()
      if (lastError) {
        if (isMissingTable(lastError)) return Response.json({ ok: true, setup: true, checked: 0, offline: 0, recovered: 0 })
        throw lastError
      }
      const wasOffline = (last as Row | null)?.kind === "offline"

      if (state === "offline" && !wasOffline) {
        const minutes = Math.floor((now - Date.parse(d.last_seen_at as string)) / 60_000)
        const saved = await recordEvent(db, {
          device_id: deviceId, kind: "offline",
          detail: `${minutes}분째 수신이 없습니다.`,
        })
        // 사건을 못 남겼으면 알리지 않는다 — 다음 실행에서 또 울리게 된다.
        if (!saved) continue
        offline++
        await sendAlertPush(d.tank_id as string, {
          type: "warning",
          message: `연동 끊김 — ${(d.name as string) || "기기"}: 30분 넘게 측정값이 오지 않습니다.`,
          parameter: "integration",
        })
        // 운영자에게도 — 농가가 알림을 꺼 두었어도 누군가는 알아야 한다.
        operators ??= await operatorUserIds(db as unknown as SupabaseClient)
        await pushToUsers(db as unknown as SupabaseClient, operators, {
          title: "연동 끊김",
          body: `${(d.name as string) || "기기"}: ${minutes}분째 수신이 없습니다.`,
          url: "/admin/integration",
          tag: `farm365-integration-${deviceId}`,
        })
      } else if (state !== "offline" && wasOffline) {
        if (await recordEvent(db, { device_id: deviceId, kind: "recovered", detail: "다시 수신되기 시작했습니다." })) {
          recovered++
        }
      }
    }

    return Response.json({ ok: true, checked, offline, recovered })
  })
}
