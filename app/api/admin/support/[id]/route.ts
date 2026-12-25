// A/S 요청 한 건(운영자) — 모든 글(내부 메모 포함)·요청 때의 진단 스냅숏·그 농장의 지금 연동 상태.
// service-role 로 읽으므로 requireAdmin 이 유일한 방어선이다. 기기 키·last_payload 는 어느 자료에도 없다.
import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAdmin } from "@/lib/admin-auth"
import { HttpError, readJson } from "@/lib/agri-forecast-server"
import { loadFarmIntegration } from "@/lib/integration-server"
import type { FarmIntegration } from "@/lib/integration-status"
import { OPEN_STATUSES, SUPPORT_ERROR_TEXT, isUuid, maskEmail, validateOperatorPatch, type SupportStatus } from "@/lib/support"
import { MESSAGE_COLS, addSystemMessage, readRequest, supportHandle } from "@/app/api/agri/support/_lib/server"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

const STATUS_LABEL: Record<SupportStatus, string> = {
  open: "접수", in_progress: "처리 중", waiting_user: "농가 답변 대기", resolved: "해결", closed: "닫힘",
}

export async function GET(req: NextRequest, { params }: Params) {
  return supportHandle(async () => {
    const auth = await requireAdmin(req)
    if (auth instanceof NextResponse) return auth
    const db = auth.admin as unknown as SupabaseClient
    const { id } = await params
    const request = isUuid(id) ? await readRequest(db, id) : null
    if (!request) throw new HttpError(404, "요청을 찾을 수 없습니다.")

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
    if (!request) throw new HttpError(404, "요청을 찾을 수 없습니다.")
    const checked = validateOperatorPatch(await readJson(req, 5_000))
    if (!checked.ok) throw new HttpError(400, SUPPORT_ERROR_TEXT[checked.error])

    const patch: Record<string, unknown> = { ...checked.value }
    const next = checked.value.status
    const statusChanged = next !== undefined && next !== request.status
    if (statusChanged) {
      if (next === "resolved") patch.resolved_at = new Date().toISOString()
      // 다시 여는 것이면 해결 시각을 지운다 — 다음 해결 때 새로 찍힌다.
      else if (OPEN_STATUSES.includes(next)) patch.resolved_at = null
    }
    const { data, error } = await db.from("service_requests").update(patch).eq("id", request.id)
      .select("id, status, priority, assignee, updated_at, resolved_at").maybeSingle()
    if (error) throw error
    if (!data) throw new HttpError(404, "요청을 찾을 수 없습니다.")

    if (statusChanged) {
      await addSystemMessage(db, request.id, auth.user.id, `상태: ${STATUS_LABEL[request.status]} → ${STATUS_LABEL[next]}`)
    }
    return Response.json({ ok: true, request: data })
  })
}
