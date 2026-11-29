/**
 * 공침반응기 구역의 인증 — MRV 의 조직·구성원 장부를 그대로 쓴다.
 *
 * `authorizeMrv()` 가 세션 → mrv_users → org_id/role 을 확정한다(초대 없는 계정 403,
 * 여러 조직 409 까지 같은 규칙). 이 구역은 MRV 의 구독 플랜과 무관하므로 plan 은 쓰지 않는다.
 * 모든 /api/reactor 라우트의 첫 줄이어야 한다.
 */
import type { NextRequest } from "next/server"
import { authorizeMrv, requireOwner, requireWriter, type MrvAuth } from "@/lib/mrv/auth"

export type ReactorAuth = MrvAuth
export { requireOwner, requireWriter }

export async function authorizeReactor(req: NextRequest): Promise<ReactorAuth> {
  return authorizeMrv(req)
}
