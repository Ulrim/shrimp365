/**
 * 반응기 장비 인증 — `X-API-Key` → (org, reactor).
 *
 * ★ 테넌시의 진실은 매칭된 키의 (org_id, reactor_id) 뿐이다. 요청 본문의 어떤 값도 믿지
 *   않는다 — 그러지 않으면 키 하나로 남의 반응기에 값을 써 넣을 수 있다.
 * MRV 키(mrv_api_keys) · 수질 센서 키와 표가 다르므로 서로의 창구를 열지 못한다.
 */
import type { NextRequest } from "next/server"
import { after } from "next/server"
import { HttpError } from "@/lib/mrv/http"
import { hashApiKey } from "@/lib/mrv/device-auth"
import { RX, reactorDb, type ReactorDb } from "./db"

export type ReactorDeviceAuth = { db: ReactorDb; orgId: string; reactorId: string; apiKeyId: string }

/** last_used_at 은 "이 장비가 살아 있는가" 만 답하면 되므로 5분에 한 번만 적는다. */
const REFRESH_MS = 5 * 60 * 1000
const touched = new Map<string, number>()

export async function authorizeReactorDevice(req: NextRequest): Promise<ReactorDeviceAuth> {
  const rawKey = req.headers.get("x-api-key")
  if (!rawKey) throw new HttpError(401, "missing api key")
  const db = reactorDb()
  const { data, error } = await db.from(RX.apiKeys).select("id, org_id, reactor_id, revoked")
    .eq("key_hash", await hashApiKey(rawKey)).maybeSingle()
  if (error) throw error
  const key = data as { id: string; org_id: string; reactor_id: string; revoked: boolean } | null
  // 없는 키와 끊긴 키를 구분해 알리지 않는다.
  if (!key || key.revoked) throw new HttpError(401, "invalid or revoked api key")

  const now = Date.now()
  const prev = touched.get(key.id)
  if (prev === undefined || now - prev >= REFRESH_MS) {
    if (touched.size > 2000) for (const [k, v] of touched) if (now - v >= REFRESH_MS) touched.delete(k)
    touched.set(key.id, now)
    // 응답 뒤에, 실패해도 조용히 — 이 칸을 못 적는 것이 값을 못 받는 이유가 되면 안 된다.
    after(async () => {
      const { error: e } = await db.from(RX.apiKeys).update({ last_used_at: new Date().toISOString() }).eq("id", key.id)
      if (e) console.error("[reactor] failed to touch api key last_used_at", key.id, e)
    })
  }
  return { db, orgId: key.org_id, reactorId: key.reactor_id, apiKeyId: key.id }
}
