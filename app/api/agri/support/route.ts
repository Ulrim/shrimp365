// A/S 요청(농가) — 목록과 새 요청. 농장 주인만 쓴다.
//
// 진단 스냅숏은 화면이 보낸 것을 받지 않고 서버가 연동 상태에서 직접 만든다(기기 키·last_payload 없음).
import type { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { readJson } from "@/lib/agri-forecast-server"
import { loadFarmIntegration } from "@/lib/integration-server"
import {
  OPEN_STATUSES, SUPPORT_LIMITS, buildDiagnostics, hasUnreadReply, validateNewRequest,
  type ServiceRequestMessage,
} from "@/lib/support"
import {
  REQUEST_LIST_COLS, fail, openCount, pushToOperators, requireOwner, selectWithNewCols, supportHandle,
} from "./_lib/server"

export const dynamic = "force-dynamic"

type PublicMessage = Pick<ServiceRequestMessage, "request_id" | "author_role" | "internal" | "created_at">

const MESSAGE_PAGE = 1000
/** '새 답변' 계산에 읽는 글의 상한(쪽 수). 요청 100건 × 글 300개가 최악이다. */
const MESSAGE_PAGES_MAX = 30

/**
 * 요청마다 농가·운영자의 **마지막** 공개 글 시각만 모은다(시스템 글 제외).
 * 새 글부터 쪽을 넘기며 읽고, 모든 요청의 운영자·농가 마지막 글을 찾았거나 글이 끝나면 멈춘다.
 * 예전에는 최신 1000줄만 읽어, 글이 많은 농장에서는 오래된 요청의 표시가 조용히 꺼졌다.
 */
async function lastPublicMessages(db: SupabaseClient, requestIds: string[]): Promise<Map<string, PublicMessage[]>> {
  const byRequest = new Map<string, PublicMessage[]>()
  const done = new Set<string>()
  let read = 0
  for (let page = 0; page < MESSAGE_PAGES_MAX && done.size < requestIds.length; page++) {
    const { data, error, count } = await db.from("service_request_messages")
      .select("request_id, author_role, internal, created_at", { count: "exact" })
      .in("request_id", requestIds).eq("internal", false).in("author_role", ["farmer", "operator"])
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(read, read + MESSAGE_PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as PublicMessage[]
    for (const m of rows) {
      const list = byRequest.get(m.request_id) ?? []
      // 새 글부터 오므로 글쓴이별 첫 줄이 곧 마지막 글이다.
      if (list.some(x => x.author_role === m.author_role)) continue
      list.push(m)
      byRequest.set(m.request_id, list)
      if (list.length === 2) done.add(m.request_id)
    }
    // 서버가 한 번에 주는 줄 수(max-rows)가 MESSAGE_PAGE 보다 적을 수 있다 — 받은 만큼만 나아가고,
    // 전체 건수를 다 읽었거나 빈 쪽이 오면 멈춘다.
    read += rows.length
    if (rows.length === 0 || read >= (count ?? 0)) break
  }
  return byRequest
}

export async function GET(req: NextRequest) {
  return supportHandle(async () => {
    const { db, farmId } = await requireOwner(req, req.nextUrl.searchParams.get("farm_id"))
    const { data, error } = await selectWithNewCols(REQUEST_LIST_COLS, "farmer_seen_at", (cols) =>
      db.from("service_requests").select(cols)
        .eq("farm_id", farmId).order("updated_at", { ascending: false }).limit(100))
    if (error) throw error
    const rows = (data ?? []) as unknown as ({ id: string; farmer_seen_at?: string | null } & Record<string, unknown>)[]

    // '새 답변' 표시 — 농가가 마지막으로 열어 본 뒤에 달린 운영자 공개 글이 있는가.
    const byRequest = rows.length ? await lastPublicMessages(db, rows.map(r => r.id)) : new Map<string, PublicMessage[]>()
    return Response.json({
      // 열람 시각은 계산에만 쓰고 내보내지 않는다.
      requests: rows.map(({ farmer_seen_at, ...r }) => ({
        ...r, unread: hasUnreadReply(byRequest.get(r.id) ?? [], farmer_seen_at ?? null),
      })),
    })
  })
}

/** 이 사람이 since 뒤에 낸 요청 수. */
async function createdSince(db: SupabaseClient, userId: string, sinceMs: number): Promise<number> {
  const { count, error } = await db.from("service_requests").select("id", { count: "exact", head: true })
    .eq("user_id", userId).gte("created_at", new Date(sinceMs).toISOString())
  if (error) throw error
  return count ?? 0
}

export async function POST(req: NextRequest) {
  return supportHandle(async () => {
    const body = await readJson(req, 50_000)
    const checked = validateNewRequest(body)
    // 농장 칸이 틀렸어도 로그인 확인이 먼저다(requireOwner 가 401 → 400 → 403 순으로 본다).
    const { session, user, db, farmId } = await requireOwner(req, checked.ok ? checked.value.farm_id : body.farm_id)
    if (!checked.ok) fail(checked.error)
    const input = checked.value

    // 횟수 제한 — 닫으면 "열린 요청" 자리가 비므로, 내고 닫기를 되풀이하면 상한(openPerFarm)만으로는
    // 요청과 운영자 알림이 끝없이 쌓인다. 사람(user_id)마다 한 시간·하루에 낼 수 있는 수를 따로 센다.
    const now = Date.now()
    if ((await createdSince(db, user.id, now - 3_600_000)) >= SUPPORT_LIMITS.createPerHour) {
      fail("rate_limited", { retry_after_s: 3600 })
    }
    if ((await createdSince(db, user.id, now - 86_400_000)) >= SUPPORT_LIMITS.createPerDay) {
      fail("rate_limited", { retry_after_s: 86_400 })
    }

    if ((await openCount(db, farmId)) >= SUPPORT_LIMITS.openPerFarm) fail("open_limit")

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
    // SR001: DB 가 열린 요청 상한을 넘는다고 거절했다(araon_service.sql 의 service_requests_open_guard —
    // 농장별 잠금 안에서 세므로 동시에 낸 요청·다시 열기와 다퉈도 한 건만 통과한다).
    if (error?.code === "SR001") fail("open_limit")
    if (error) throw error

    // (아래는 그 트리거가 아직 없는 DB 를 위한 것이다 — 있으면 걸릴 일이 없다.)
    // 세고 나서 넣는 사이에 다른 요청이 끼어들 수 있다(동시에 두 번 누름). 넣은 뒤 열린 요청을 먼저 낸
    // 순서로 다시 보고, 내 것이 상한 밖이면 거둔다 — 두 요청이 같은 순서를 보므로 뒤에 낸 쪽만 물러난다.
    const { data: openRows, error: oErr } = await db.from("service_requests").select("id")
      .eq("farm_id", farmId).in("status", [...OPEN_STATUSES])
      .order("created_at", { ascending: true }).order("ticket_no", { ascending: true })
      .limit(SUPPORT_LIMITS.openPerFarm)
    if (!oErr && openRows && openRows.length >= SUPPORT_LIMITS.openPerFarm && !openRows.some(r => r.id === data.id)) {
      const { error: dErr } = await db.from("service_requests").delete().eq("id", data.id)
      if (dErr) console.warn("[support] 상한 초과 요청 정리 실패:", dErr.code ?? "", dErr.message)
      else fail("open_limit")
    }

    await pushToOperators(db, {
      title: `A/S 요청 #${data.ticket_no}`,
      body: input.title,
      url: `/admin/support/${data.id}`,
      tag: `support-${data.id}`,
    })
    return Response.json({ id: data.id, ticket_no: data.ticket_no }, { status: 201 })
  })
}
