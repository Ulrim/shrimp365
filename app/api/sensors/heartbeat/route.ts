import { NextRequest, NextResponse } from "next/server"
import { authenticateDevice } from "@/lib/sensor-device"
import { isMissingTable } from "@/lib/agri-forecast-server"
import { recordEvent } from "@/lib/integration-server"
import { CLOCK_SKEW_WARN_S, sanitizeHeartbeat } from "@/lib/integration-status"

export const dynamic = "force-dynamic"

/** 하트비트 본문은 작다. 넘으면 읽지 않는다. */
const MAX_BODY_BYTES = 16_384
const DAY_MS = 86_400_000
/** 재시작·설정 오류 사건은 기기마다 이 시간에 한 번만 남긴다(고장 난 브리지가 사건 표를 채우지 않게). */
const EVENT_THROTTLE_MS = 15 * 60_000

// POST /api/sensors/heartbeat
// 브리지가 5분마다 자기 상태(밀린 줄·마지막 오류·시계)를 알린다. 기기 인증: X-Device-Key.
// 측정값이 없어도 "브리지는 살아 있다"를 알 수 있어, 원격으로 고장 원인을 가릴 수 있다.
//
// **sensor_devices.last_seen_at 은 건드리지 않는다.** 그 칸은 "측정값이 마지막으로 도착한 때"이고
// /api/sensors/data 만 쓴다. 화면의 상태와 끊김 감시가 그 칸으로 판정하므로, 하트비트가 그 칸을
// 움직이면 값이 안 오는 연동기가 계속 "정상"으로 보이고 끊김 알림도 울리지 않는다.
// 연동기가 살아 있는지는 integration_heartbeats.reported_at 으로 따로 본다.
//
// 응답: { success, server_time, active, clock_skew_s, stored? }
//   active:false — 농가가 꺼 둔 기기다. 서버는 아무것도 남기지 않는다(stored:false).
//   stored:false — 상태를 저장하지 않았다(꺼 둔 기기이거나 표가 아직 없다).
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

  const base = { success: true, server_time: nowIso, active: device.active, clock_skew_s: hb.clock_skew_s }

  // 꺼 둔 기기의 키로는 아무것도 쓰지 않는다(/api/sensors/data 가 401 로 막는 것과 같은 뜻).
  // 꺼졌다는 사실만 알려 준다 — 브리지가 그 사실을 현장 화면에 띄울 수 있게.
  if (!device.active) return NextResponse.json({ ...base, stored: false })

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
  // 재시작·설정 오류는 15분 칸에 한 번만 남는다(dedupe_key — 유일 인덱스가 겹친 요청도 막는다).
  // started_at 은 장비가 보낸 값이라, 매번 다른 값을 보내면 하루 수만 줄을 쌓을 수 있었다.
  const slot = Math.floor(now / EVENT_THROTTLE_MS)
  if (prev?.started_at && hb.started_at && Date.parse(prev.started_at) !== Date.parse(hb.started_at)) {
    await recordEvent(admin, {
      device_id: device.id, kind: "restart", dedupe_key: String(slot),
      detail: `브리지가 다시 시작했습니다${hb.version ? ` (버전 ${hb.version})` : ""}.`,
    })
  }
  if (prev && prev.config_ok !== false && !hb.config_ok) {
    await recordEvent(admin, {
      device_id: device.id, kind: "config_error", dedupe_key: String(slot),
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
        // 날짜(UTC)를 키로 — 겹친 두 요청이 둘 다 "오늘 없다"고 봐도 한 줄만 남는다.
        device_id: device.id, kind: "clock_skew", dedupe_key: nowIso.slice(0, 10),
        detail: `장비 시계가 서버보다 ${Math.abs(hb.clock_skew_s)}초 ${hb.clock_skew_s > 0 ? "빠릅니다" : "느립니다"}.`,
      })
    }
  }

  return NextResponse.json(base)
}
