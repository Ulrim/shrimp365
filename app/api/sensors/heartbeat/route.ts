import { NextRequest, NextResponse } from "next/server"
import { authenticateDevice } from "@/lib/sensor-device"
import { isMissingTable } from "@/lib/agri-forecast-server"
import { recordEvent } from "@/lib/integration-server"
import { CLOCK_SKEW_WARN_S, sanitizeHeartbeat } from "@/lib/integration-status"

export const dynamic = "force-dynamic"

/** 하트비트 본문은 작다. 넘으면 읽지 않는다. */
const MAX_BODY_BYTES = 16_384
const DAY_MS = 86_400_000

// POST /api/sensors/heartbeat
// 브리지가 5분마다 자기 상태(밀린 줄·마지막 오류·시계)를 알린다. 기기 인증: X-Device-Key.
// 측정값이 없어도 "브리지는 살아 있다"를 알 수 있어, 원격으로 고장 원인을 가릴 수 있다.
export async function POST(req: NextRequest) {
  const auth = await authenticateDevice(req, "hb", 12)
  if (auth.error) return auth.error
  const { admin, device } = auth

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "요청이 너무 큽니다." }, { status: 413 })
  }
  let body: unknown = {}
  try {
    const text = await req.text()
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "요청이 너무 큽니다." }, { status: 413 })
    }
    // 본문의 칸은 모두 선택이다 — 빈 본문도 "살아 있다"는 신호로 받는다.
    if (text.trim()) body = JSON.parse(text)
  } catch {
    return NextResponse.json({ error: "요청 본문이 유효한 JSON이 아닙니다." }, { status: 400 })
  }

  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const hb = sanitizeHeartbeat(body, now)

  // 기기가 살아 있다는 사실은 표가 있든 없든 남긴다.
  try {
    await admin.from("sensor_devices").update({ last_seen_at: nowIso }).eq("id", device.id)
  } catch (e) { console.warn("[sensors/heartbeat] non-fatal:", e instanceof Error ? e.message : e) }

  const base = { success: true, server_time: nowIso, active: device.active, clock_skew_s: hb.clock_skew_s }

  // 재시작·설정 오류 전이를 가리려면 직전 상태가 필요하다.
  const { data: prev, error: prevError } = await admin
    .from("integration_heartbeats")
    .select("started_at, config_ok")
    .eq("device_id", device.id)
    .maybeSingle()
  if (prevError) {
    if (isMissingTable(prevError)) return NextResponse.json({ ...base, stored: false })
    console.error("[sensors/heartbeat] read error:", prevError.message)
    return NextResponse.json({ error: "상태 저장에 실패했습니다." }, { status: 500 })
  }

  const { error: upsertError } = await admin
    .from("integration_heartbeats")
    .upsert({ device_id: device.id, ...hb, reported_at: nowIso }, { onConflict: "device_id" })
  if (upsertError) {
    if (isMissingTable(upsertError)) return NextResponse.json({ ...base, stored: false })
    console.error("[sensors/heartbeat] upsert error:", upsertError.message)
    return NextResponse.json({ error: "상태 저장에 실패했습니다." }, { status: 500 })
  }

  // 사건 기록 — 실패해도 응답은 나간다(recordEvent 가 삼킨다).
  if (prev?.started_at && hb.started_at && Date.parse(prev.started_at) !== Date.parse(hb.started_at)) {
    await recordEvent(admin, {
      device_id: device.id, kind: "restart",
      detail: `브리지가 다시 시작했습니다${hb.version ? ` (버전 ${hb.version})` : ""}.`,
    })
  }
  if (prev && prev.config_ok !== false && !hb.config_ok) {
    await recordEvent(admin, {
      device_id: device.id, kind: "config_error",
      detail: hb.last_error ?? "브리지 설정에 오류가 있어 전송을 멈췄습니다.",
    })
  }
  if (hb.clock_skew_s !== null && Math.abs(hb.clock_skew_s) > CLOCK_SKEW_WARN_S) {
    // 5분마다 오는 신호라 그대로 남기면 하루 288줄이 쌓인다 — 하루 한 번만.
    const { data: recent, error: recentError } = await admin
      .from("integration_events")
      .select("id")
      .eq("device_id", device.id)
      .eq("kind", "clock_skew")
      .gte("created_at", new Date(now - DAY_MS).toISOString())
      .limit(1)
    if (!recentError && (recent ?? []).length === 0) {
      await recordEvent(admin, {
        device_id: device.id, kind: "clock_skew",
        detail: `장비 시계가 서버보다 ${Math.abs(hb.clock_skew_s)}초 ${hb.clock_skew_s > 0 ? "빠릅니다" : "느립니다"}.`,
      })
    }
  }

  return NextResponse.json(base)
}
