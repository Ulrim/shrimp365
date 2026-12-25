// 기기 키(X-Device-Key) 인증 — 기기가 부르는 라우트가 함께 쓴다. **서버 전용.**
import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase-server"

export { OFFLINE_AFTER_MS } from "@/lib/integration-status"

const RATE_LIMIT_WINDOW_MS = 60_000
const rateLimitMap = new Map<string, { count: number; windowStart: number }>()

function checkRateLimit(key: string, max: number): boolean {
  const now = Date.now()
  // 틀린 키로 마구 두드려도 표가 끝없이 커지지 않게 — 커지면 창이 지난 줄을 걷는다.
  if (rateLimitMap.size > 5000) {
    for (const [k, e] of rateLimitMap) if (now - e.windowStart > RATE_LIMIT_WINDOW_MS) rateLimitMap.delete(k)
  }
  const entry = rateLimitMap.get(key)
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(key, { count: 1, windowStart: now })
    return true
  }
  if (entry.count >= max) return false
  entry.count++
  return true
}

export interface AuthedDevice {
  id: string
  tank_id: string
  name: string
  active: boolean
}

export type DeviceAuth =
  | { error: NextResponse; admin?: undefined; device?: undefined }
  | { error?: undefined; admin: ReturnType<typeof createAdminClient>; device: AuthedDevice }

/**
 * 기기 키로 기기를 찾는다. 순서와 문구는 sensors/update 와 같다
 * (헤더 → 레이트리밋 → service-role 확인 → 조회).
 * 꺼 둔 기기(active=false)도 돌려준다 — 받을지 말지는 라우트가 정한다.
 *
 * @param bucketPrefix 라우트마다 한도를 따로 세기 위한 이름(예: "hb")
 */
export async function authenticateDevice(
  req: NextRequest, bucketPrefix: string, limitPerMin: number,
): Promise<DeviceAuth> {
  const apiKey = req.headers.get("X-Device-Key")?.trim()
  if (!apiKey) {
    return { error: NextResponse.json({ error: "X-Device-Key 헤더가 필요합니다." }, { status: 401 }) }
  }
  if (!checkRateLimit(`${bucketPrefix}:${apiKey}`, limitPerMin)) {
    return { error: NextResponse.json({ error: "요청이 너무 많습니다." }, { status: 429 }) }
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { error: NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET" }, { status: 503 }) }
  }

  const admin = createAdminClient()
  // 칸을 명시한다 — api_key·last_payload 는 읽지 않는다.
  const { data: device } = await admin
    .from("sensor_devices")
    .select("id, tank_id, name, active")
    .eq("api_key", apiKey)
    .maybeSingle()

  if (!device) {
    return { error: NextResponse.json({ error: "유효하지 않은 기기 키입니다." }, { status: 401 }) }
  }
  return {
    admin,
    device: {
      id: device.id as string,
      tank_id: device.tank_id as string,
      name: (device.name as string) ?? "",
      active: device.active !== false,
    },
  }
}
