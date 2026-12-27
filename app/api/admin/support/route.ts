// A/S 요청 목록(운영자) — 모든 농장의 요청을 service-role 로 읽는다.
// 그래서 맨 앞의 requireAdmin 이 이 자료의 유일한 방어선이다. 확인 전에 자료를 내주는 분기를 두지 않는다.
import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireAdmin } from "@/lib/admin-auth"
import { OPEN_STATUSES, SUPPORT_STATUSES, maskEmail, type SupportStatus } from "@/lib/support"
import { supportHandle } from "@/app/api/agri/support/_lib/server"

export const dynamic = "force-dynamic"

const LIST_COLS =
  "id, ticket_no, farm_id, user_id, category, title, status, priority, assignee, created_at, updated_at, first_response_at, resolved_at"

type Row = {
  id: string; ticket_no: number; farm_id: string; user_id: string; status: SupportStatus
  created_at: string; first_response_at: string | null; resolved_at: string | null
} & Record<string, unknown>

/** 요청자 이메일(가려서). 프로필 표에는 이메일이 없어 계정에서 읽는다. */
async function maskedEmails(db: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < userIds.length; i += 10) {
    await Promise.all(userIds.slice(i, i + 10).map(async (id) => {
      try {
        const { data } = await db.auth.admin.getUserById(id)
        out.set(id, maskEmail(data?.user?.email))
      } catch { /* 지워진 계정 — 빈칸으로 둔다 */ }
    }))
  }
  return out
}

export async function GET(req: NextRequest) {
  return supportHandle(async () => {
    const auth = await requireAdmin(req)
    if (auth instanceof NextResponse) return auth
    const db = auth.admin as unknown as SupabaseClient
    const sp = req.nextUrl.searchParams
    const status = sp.get("status") ?? ""
    // 검색어는 글자·숫자·빈칸만 남긴다 — 아래 or() 거르개 문법에 끼어들 수 없게.
    const q = (sp.get("q") ?? "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60)

    // 상태별 건수는 거르개와 상관없이 전체 기준 — 화면의 미처리 건수 표시에 쓴다.
    const counted = await Promise.all(SUPPORT_STATUSES.map(s =>
      db.from("service_requests").select("id", { count: "exact", head: true }).eq("status", s)))
    const counts = Object.fromEntries(SUPPORT_STATUSES.map((s, i) => [s, counted[i].error ? 0 : counted[i].count ?? 0]))

    // 메뉴 배지용 — 건수만 필요할 때는 줄(과 줄마다 읽는 요청자 계정)을 건너뛴다.
    if (sp.get("counts") === "1") {
      return Response.json({ generated_at: new Date().toISOString(), counts, requests: [] })
    }

    let query = db.from("service_requests").select(LIST_COLS).order("updated_at", { ascending: false }).limit(200)
    if (status === "active") query = query.in("status", [...OPEN_STATUSES])
    else if ((SUPPORT_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status)
    if (/^\d{1,15}$/.test(q)) {
      query = query.eq("ticket_no", Number(q))
    } else if (q) {
      // 제목이나 농장 이름에 든 말
      const { data: farms } = await db.from("farms").select("id").ilike("name", `%${q}%`).limit(50)
      const farmIds = (farms ?? []).map(f => f.id as string)
      query = farmIds.length
        ? query.or(`title.ilike."%${q}%",farm_id.in.(${farmIds.join(",")})`)
        : query.ilike("title", `%${q}%`)
    }
    const { data, error } = await query
    if (error) throw error
    const rows = (data ?? []) as unknown as Row[]

    const farmIds = [...new Set(rows.map(r => r.farm_id))]
    const { data: farmRows } = farmIds.length
      ? await db.from("farms").select("id, name").in("id", farmIds)
      : { data: [] as { id: string; name: string | null }[] }
    const farmName = new Map((farmRows ?? []).map(f => [f.id as string, (f.name as string | null) ?? ""]))
    const emails = await maskedEmails(db, [...new Set(rows.map(r => r.user_id))])

    const now = Date.now()
    return Response.json({
      generated_at: new Date(now).toISOString(),
      counts,
      requests: rows.map(({ user_id, ...r }) => ({
        ...r,
        farm_name: farmName.get(r.farm_id) ?? "",
        requester: emails.get(user_id) ?? "",
        // 접수부터 지금(끝났으면 해결 시각)까지 걸린 분
        elapsed_min: Math.max(0, Math.round(((r.resolved_at ? Date.parse(r.resolved_at) : now) - Date.parse(r.created_at)) / 60_000)),
        // 아직 운영자 공개 답글이 없는 열린 요청
        awaiting_first_response: !r.first_response_at && OPEN_STATUSES.includes(r.status),
      })),
    })
  })
}
