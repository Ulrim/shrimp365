// 연동 끊김 감시 배치 — CRON_SECRET 으로만 부른다. 설계 4.6.
//
// 브리지로 붙은(하트비트를 보낸 적 있는) 기기 중 30분 넘게 **측정값이 오지 않는** 것을 찾아
// `offline` 사건을 남기고 농장 주인에게 웹푸시한다. 다시 값이 오면 `recovered` 를 남긴다.
// 판정은 측정값이 도착한 시각(sensor_devices.last_seen_at — /api/sensors/data 만 쓴다)으로만 한다.
// 하트비트가 계속 와도 값이 안 오면 끊김이다 — 그때는 알림 문구에 "연동기는 켜져 있다"를 밝힌다.
// 화면의 상태는 조회 시점에 따로 계산한다 — 이 배치는 알림 보조라 하루 한 번만 돌아도 된다.
//
// 겹쳐 돌아도(Vercel cron + NAS 스케줄러) 같은 끊김을 두 번 알리지 않는다: 사건에 끊김마다 고유한
// 키(dedupe_key)를 붙여 유일 인덱스가 한쪽만 통과시키고, 사건을 새로 남긴 쪽만 푸시한다.
import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase-server"
import { authorizeCron, handle, isMissingTable } from "@/lib/agri-forecast-server"
import { observedIntervalFor, recordEvent, selectAll } from "@/lib/integration-server"
import {
  OFFLINE_AFTER_MS, RESTART_GRACE_CAP_MS, bridgeAlive, deviceState, effectiveInterval, neverSentIsOverdue, recoveredSince,
  reportedIntervalS, restartSeriesGapMs, restartSeriesStart,
} from "@/lib/integration-status"
import { operatorUserIds, pushToUsers, sendAlertPush } from "@/lib/push-server"

export const dynamic = "force-dynamic"
export const maxDuration = 60

type Row = Record<string, unknown>

export async function GET(req: NextRequest) {
  return handle(async () => {
    authorizeCron(req)
    const db = createAdminClient()
    const now = Date.now()

    // 줄 수 상한(PostgREST max-rows)에 잘리지 않게 끝까지 읽는다.
    // first_reported_at(연동기가 처음 신호를 보낸 때)은 araon_service.sql 을 다시 실행해야 생긴다 — 없으면 빼고 읽는다.
    const readBeats = (cols: string) => selectAll((from, to) =>
      db.from("integration_heartbeats").select(cols, { count: "exact" }).order("device_id").range(from, to))
    let { rows: beats, error } = await readBeats("device_id, reported_at, started_at, first_reported_at, clock_skew_s, detail")
    if (error && (error.code === "42703" || error.code === "PGRST204")) {
      ({ rows: beats, error } = await readBeats("device_id, reported_at, started_at, clock_skew_s, detail"))
    }
    if (error) {
      if (isMissingTable(error)) return Response.json({ ok: true, setup: true, checked: 0, offline: 0, recovered: 0 })
      throw error
    }
    const beatByDevice = new Map(beats.map((b) => [b.device_id as string, b]))
    const ids = [...beatByDevice.keys()]

    const devices: Row[] = []
    for (let i = 0; i < ids.length; i += 100) {
      // 칸을 명시한다 — api_key·last_payload 는 읽지 않는다. (묶음이 100개라 한 쪽에 다 들어온다.)
      const { data, error: devError } = await db.from("sensor_devices")
        .select("id, name, tank_id, active, last_seen_at").in("id", ids.slice(i, i + 100))
      if (devError) throw devError
      devices.push(...((data as Row[] | null) ?? []))
    }

    let offline = 0, recovered = 0, checked = 0
    // 운영자 목록은 한 번만 찾는다(끊긴 기기가 여럿이어도).
    let operators: string[] | undefined
    for (const d of devices) {
      const deviceId = d.id as string
      const beat = beatByDevice.get(deviceId) as {
        reported_at?: string | null; started_at?: string | null; first_reported_at?: string | null
        clock_skew_s?: number | null
        detail?: Record<string, unknown> | null
      }
      const alive = bridgeAlive(now, beat) === true
      const lastSeenAt = (d.last_seen_at as string | null) ?? null
      if (d.active === false) continue // 꺼 둔 기기는 끊김이 아니다.
      // 전송 주기는 화면과 **같은 출처**로 정한다 — 연동기가 알려 준 값, 없으면 받은 값의 간격.
      // (연동기 값만 보면 10분 주기인데 주기를 안 알리는 장비가 화면은 "늦어짐"인데 30분에 끊김 알림을 받는다.)
      // 받은 값 조회는 필요할 때만: 알려 준 주기가 없고, 값이 온 적이 있고, 5분 넘게 조용한 기기.
      const reportedS = reportedIntervalS(beat)
      const seenMs = lastSeenAt ? Date.parse(lastSeenAt) : NaN
      const observedS = reportedS == null && Number.isFinite(seenMs) && now - seenMs > OFFLINE_AFTER_MS
        ? await observedIntervalFor(db as unknown as SupabaseClient, deviceId)
        : null
      const { interval_s: intervalS } = effectiveInterval(reportedS, observedS)
      let state = deviceState(now, { active: true, last_seen_at: lastSeenAt }, intervalS)
      // 지연(정상과 끊김 사이)은 건드리지 않는다.
      if (state === "never") {
        // 값이 한 번도 안 온 기기 — 연동기가 **켜진 지** 충분히 지났는데도 그렇다면 설치가 잘못된 것이라 알린다.
        // 기기를 만든 때가 아니라 연동기가 처음 신호를 보낸 때부터 센다(neverSentIsOverdue).
        // 연동기도 조용하면(아직 설치 전이거나 꺼짐) 건드리지 않는다.
        if (!alive) continue
        if (!neverSentIsOverdue(now, beat, intervalS)) {
          // 아직 기다리는 중 — 다만 **다시 켜서** 기다리는 것이라면, 계속 다시 켜지는 연동기가 알림을 영영
          // 미루지 못하게 재시작 묶음의 길이를 본다(상한 2시간 — RESTART_GRACE_CAP_MS).
          const waitingOnRestart = !!beat?.started_at
            && (!beat.first_reported_at || neverSentIsOverdue(now, { first_reported_at: beat.first_reported_at }, intervalS))
          if (!waitingOnRestart) continue
          const lookback = RESTART_GRACE_CAP_MS + 2 * restartSeriesGapMs(intervalS)
          const { data: restarts, error: restartsError } = await db.from("integration_events")
            .select("created_at").eq("device_id", deviceId).eq("kind", "restart")
            .gte("created_at", new Date(now - lookback).toISOString())
            .order("created_at", { ascending: false }).limit(200)
          if (restartsError) continue // 읽지 못하면 예전대로 기다린다.
          const seriesStart = restartSeriesStart(now, ((restarts as Row[] | null) ?? []).map((r) => r.created_at as string | null), intervalS)
          if (!neverSentIsOverdue(now, beat, intervalS, seriesStart)) continue
        }
        state = "offline"
      }
      checked++

      // 같은 끊김을 두 번 알리지 않게, 이 기기의 마지막 끊김/복귀 사건을 본다.
      const { data: last, error: lastError } = await db.from("integration_events")
        .select("kind, created_at").eq("device_id", deviceId).in("kind", ["offline", "recovered"])
        .order("created_at", { ascending: false }).limit(1).maybeSingle()
      if (lastError) {
        if (isMissingTable(lastError)) return Response.json({ ok: true, setup: true, checked: 0, offline: 0, recovered: 0 })
        throw lastError
      }
      const wasOffline = (last as Row | null)?.kind === "offline"
      const name = (d.name as string) || "기기"
      // 끊김 사건 **뒤에** 측정값이 도착했다 = 그 끊김은 끝났다. 이 배치가 도는 사이(하루 한 번일 수도 있다)에
      // 복귀와 다음 끊김이 모두 지나갔어도, 사건이 아니라 값이 온 시각으로 가려 새 끊김을 놓치지 않는다.
      const outageEnded = wasOffline && recoveredSince(lastSeenAt, (last as Row | null)?.created_at as string | null)

      if (state === "offline" && outageEnded) {
        // 못 보고 지나간 복귀를 먼저 남긴다(겹친 실행은 같은 키라 한쪽만 남긴다). 그 뒤 새 끊김을 알린다.
        const saved = await recordEvent(db, {
          device_id: deviceId, kind: "recovered", detail: "다시 수신되기 시작했습니다.",
          dedupe_key: String((last as Row | null)?.created_at ?? ""),
        })
        if (saved) recovered++
      }

      if (state === "offline" && (!wasOffline || outageEnded)) {
        const minutes = lastSeenAt ? Math.floor((now - Date.parse(lastSeenAt)) / 60_000) : null
        const detail = minutes === null
          ? "연동기는 켜져 있지만 측정값이 한 번도 오지 않았습니다."
          : alive
            ? `연동기는 켜져 있지만 ${minutes}분째 측정값이 오지 않습니다.`
            : `${minutes}분째 수신이 없습니다.`
        // 끊김 하나는 "마지막으로 값이 온 시각"으로 가린다 — 겹친 실행은 같은 키를 내고 한쪽만 남긴다.
        const saved = await recordEvent(db, {
          device_id: deviceId, kind: "offline", detail,
          dedupe_key: lastSeenAt ? new Date(lastSeenAt).toISOString() : "never",
        })
        // 사건을 새로 남기지 못했으면(겹친 실행이 먼저 남겼거나 실패) 알리지 않는다.
        if (!saved) continue
        offline++
        await sendAlertPush(d.tank_id as string, {
          type: "warning",
          message: minutes === null
            ? `연동 끊김 — ${name}: 연동기는 켜져 있지만 측정값이 한 번도 오지 않았습니다.`
            : alive
              ? `연동 끊김 — ${name}: 연동기는 켜져 있지만 30분 넘게 측정값이 오지 않습니다.`
              : `연동 끊김 — ${name}: 30분 넘게 측정값이 오지 않습니다.`,
          parameter: "integration",
        })
        // 운영자에게도 — 농가가 알림을 꺼 두었어도 누군가는 알아야 한다.
        operators ??= await operatorUserIds(db as unknown as SupabaseClient)
        await pushToUsers(db as unknown as SupabaseClient, operators, {
          title: "연동 끊김",
          body: `${name}: ${detail}`,
          url: "/admin/integration",
          tag: `farm365-integration-${deviceId}`,
        })
      } else if (state !== "offline" && outageEnded) {
        // 끊김 사건 **뒤에** 측정값이 실제로 도착했을 때만 복귀다. 상태만 보면, 연동기가 주기를 길게 보고해
        // 끊김 기준이 늘어난 것만으로도(값은 하나도 안 왔는데) "다시 수신"이 남는다.
        const saved = await recordEvent(db, {
          device_id: deviceId, kind: "recovered", detail: "다시 수신되기 시작했습니다.",
          dedupe_key: String((last as Row | null)?.created_at ?? ""),
        })
        if (saved) recovered++
      }
    }

    return Response.json({ ok: true, checked, offline, recovered })
  })
}
