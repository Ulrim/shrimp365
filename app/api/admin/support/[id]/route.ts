// A/S 요청 한 건(운영자) — 모든 글(내부 메모 포함)·요청 때의 진단 스냅숏·그 농장의 지금 연동 상태.
// service-role 로 읽으므로 requireAdmin 이 유일한 방어선이다. 기기 키·last_payload 는 어느 자료에도 없다.
import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAdmin } from "@/lib/admin-auth"
import { readJson } from "@/lib/agri-forecast-server"
import { loadFarmIntegration } from "@/lib/integration-server"
import type { FarmIntegration } from "@/lib/integration-status"
import { OPEN_STATUSES, isUuid, maskEmail, validateOperatorPatch } from "@/lib/support"
import { MESSAGE_COLS, addSystemMessage, fail, notFound, readRequest, supportHandle } from "@/app/api/agri/support/_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const auth = await requireAdmin(req)
    if (auth instanceof NextResponse) return auth
    const db = auth.admin as unknown as SupabaseClient
    const { id } = await params
    const request = isUuid(id) ? await readRequest(db, id) : null
    if (!request) notFound()

    const [messages, farm, account] = await Promise.all([
      db.from("service_request_messages").select(MESSAGE_COLS)
        .eq("request_id", request.id).order("created_at", { ascending: true }).limit(1000),
      db.from("farms").select("id, name, location").eq("id", request.farm_id).maybeSingle(),
      db.auth.admin.getUserById(request.user_id).catch(() => null),
    ])
    if (messages.error) throw messages.error

    // 지금 상태를 못 읽어도 요청은 보여 준다 — 스냅숏만으로도 응대할 수 있다.
    let current: FarmIntegration | null = null
    try {
      current = await loadFarmIntegration(db, request.farm_id, Date.now())
    } catch (e) {
      console.warn("[support] 현재 연동 상태 읽기 실패:", e instanceof Error ? e.message : (e as { message?: string })?.message ?? "")
    }

    const { user_id, diagnostics, ...rest } = request
    return Response.json({
      request: { ...rest, requester: maskEmail(account?.data?.user?.email), requester_id: user_id },
      farm: farm.data ?? null,
      messages: messages.data ?? [],
      diagnostics,
      current,
    })
  })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const auth = await requireAdmin(req)
    if (auth instanceof NextResponse) return auth
    const db = auth.admin as unknown as SupabaseClient
    const { id } = await params
    const request = isUuid(id) ? await readRequest(db, id) : null
    if (!request) notFound()
    const body = await readJson(req, 5_000)
    const checked = validateOperatorPatch(body)
    if (!checked.ok) fail(checked.error)

    const patch: Record<string, unknown> = { ...checked.value }
    const next = checked.value.status
    // 화면이 알고 있던 상태(expected_status)와 지금 상태가 다르면 상태를 고치지 않는다 — 운영자가 '해결됨'을
    // 골라 둔 사이 농가가 닫았다면, 모르고 누른 저장이 그 닫힘을 되돌리면 안 된다. 화면은 409 를 받으면
    // 최신 값을 다시 읽고, 운영자가 "덮어쓰기"를 고른 뒤 새 expected_status 로 다시 보낸다.
    // (이 칸을 보내지 않는 호출은 예전처럼 그대로 고친다.)
    const expected = (body as Record<string, unknown>).expected_status
    if (next !== undefined && typeof expected === "string" && expected !== request.status) fail("conflict")
    const statusChanged = next !== undefined && next !== request.status
    if (statusChanged) {
      if (next === "resolved") patch.resolved_at = new Date().toISOString()
      // 다시 여는 것이면 해결 시각을 지운다 — 다음 해결 때 새로 찍힌다.
      // (닫은 시각 closed_at 은 DB 트리거가 찍고 지운다. 농가의 다시 열기 14일은 그 시각부터 센다.)
      else if (OPEN_STATUSES.includes(next)) patch.resolved_at = null
    }
    // 상태를 바꿀 때는 읽은 상태 그대로일 때만 고친다 — 읽고 쓰는 사이에 농가가 닫거나 다시 연 경우.
    let update = db.from("service_requests").update(patch).eq("id", request.id)
    if (statusChanged) update = update.eq("status", request.status)
    const { data, error } = await update.select("id, status, priority, assignee, updated_at, resolved_at").maybeSingle()
    if (error) throw error
    if (!data) { if (statusChanged) fail("conflict"); notFound() }

    if (statusChanged) {
      // 본문은 코드다(status:<앞>:<뒤>) — 농가 화면은 자기 언어로, 운영자 화면은 운영자 말로 풀어 쓴다.
      await addSystemMessage(db, request.id, auth.user.id, { kind: "status", from: request.status, to: next })
    }
    return Response.json({ ok: true, request: data })
  })
}
