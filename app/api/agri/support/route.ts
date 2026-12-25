// A/S 요청(농가) — 목록과 새 요청. 농장 주인만 쓴다.
//
// 진단 스냅숏은 화면이 보낸 것을 받지 않고 서버가 연동 상태에서 직접 만든다(기기 키·last_payload 없음).
import type { NextRequest } from "next/server"
import { HttpError, readJson } from "@/lib/agri-forecast-server"
import { loadFarmIntegration } from "@/lib/integration-server"
import {
  OPEN_STATUSES, SUPPORT_ERROR_TEXT, SUPPORT_LIMITS, buildDiagnostics, hasUnreadReply, validateNewRequest,
  type ServiceRequestMessage,
} from "@/lib/support"
import { REQUEST_LIST_COLS, pushToOperators, requireOwner, supportHandle } from "./_lib/server"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  return supportHandle(async () => {
    const { db, farmId } = await requireOwner(req, req.nextUrl.searchParams.get("farm_id"))
    const { data, error } = await db.from("service_requests").select(REQUEST_LIST_COLS)
      .eq("farm_id", farmId).order("updated_at", { ascending: false }).limit(100)
    if (error) throw error
    const rows = (data ?? []) as { id: string }[]

    // '새 답글' 표시 — 요청별 공개 글의 마지막 글쓴이를 본다.
    const byRequest = new Map<string, Pick<ServiceRequestMessage, "author_role" | "internal" | "created_at">[]>()
    if (rows.length) {
      const { data: msgs, error: mErr } = await db.from("service_request_messages")
        .select("request_id, author_role, internal, created_at")
        .in("request_id", rows.map(r => r.id)).eq("internal", false)
        .order("created_at", { ascending: false }).limit(1000)
      if (mErr) throw mErr
      for (const m of (msgs ?? []) as (Pick<ServiceRequestMessage, "request_id" | "author_role" | "internal" | "created_at">)[]) {
        const list = byRequest.get(m.request_id) ?? []
        list.push(m)
        byRequest.set(m.request_id, list)
      }
    }
    return Response.json({ requests: rows.map(r => ({ ...r, unread: hasUnreadReply(byRequest.get(r.id) ?? []) })) })
  })
}

export async function POST(req: NextRequest) {
  return supportHandle(async () => {
    const body = await readJson(req, 50_000)
    const checked = validateNewRequest(body)
    // 농장 칸이 틀렸어도 로그인 확인이 먼저다(requireOwner 가 401 → 400 → 403 순으로 본다).
    const { session, user, db, farmId } = await requireOwner(req, checked.ok ? checked.value.farm_id : body.farm_id)
    if (!checked.ok) throw new HttpError(400, SUPPORT_ERROR_TEXT[checked.error])
    const input = checked.value

    const { count, error: cErr } = await db.from("service_requests").select("id", { count: "exact", head: true })
      .eq("farm_id", farmId).in("status", [...OPEN_STATUSES])
    if (cErr) throw cErr
    if ((count ?? 0) >= SUPPORT_LIMITS.openPerFarm) {
      throw new HttpError(409, `열려 있는 요청이 ${SUPPORT_LIMITS.openPerFarm}건입니다. 끝난 요청을 닫고 다시 내 주세요.`)
    }

    // 진단을 못 만들어도 요청은 받는다 — 연동이 고장 난 바로 그때 내는 요청이다.
    let diagnostics: Record<string, unknown> = {}
    if (input.attach_diagnostics) {
      try {
        diagnostics = buildDiagnostics(await loadFarmIntegration(session, farmId, Date.now()))
      } catch (e) {
        console.warn("[support] 진단 스냅숏 실패:", e instanceof Error ? e.message : (e as { message?: string })?.message ?? "")
      }
    }

    const { data, error } = await db.from("service_requests")
      .insert({
        farm_id: farmId, user_id: user.id, category: input.category,
        title: input.title, body: input.body, contact: input.contact, diagnostics,
      })
      .select("id, ticket_no").single()
    if (error) throw error

    await pushToOperators(db, {
      title: `A/S 요청 #${data.ticket_no}`,
      body: input.title,
      url: `/admin/support/${data.id}`,
      tag: `support-${data.id}`,
    })
    return Response.json({ id: data.id, ticket_no: data.ticket_no }, { status: 201 })
  })
}
