// 운영자(admin) 인가 — /api/admin/* 라우트가 함께 쓴다. **서버 전용.**
// 판정은 app/api/admin/diag 와 같다: profiles.role === 'admin' 또는 총 관리자 이메일.
import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { createServerClient } from "@supabase/ssr"
import type { User } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase-server"
import { SUPER_ADMIN_EMAIL } from "@/lib/control-auth"

export interface AdminAuth {
  user: User
  admin: ReturnType<typeof createAdminClient>
}

/**
 * 호출자가 운영자인지 확인한다. 아니면 그대로 돌려줄 응답(401·403·503)을 준다.
 *
 *   const auth = await requireAdmin(req)
 *   if (auth instanceof NextResponse) return auth
 *
 * 브라우저가 보낸 role 은 믿지 않는다 — 세션의 사용자로 profiles 를 직접 조회한다.
 */
export async function requireAdmin(req?: NextRequest): Promise<AdminAuth | NextResponse> {
  const jar = req ? req.cookies : await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => jar.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 })

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET" }, { status: 503 })
  }
  const admin = createAdminClient()
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()
  const isOwner = (user.email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL.trim().toLowerCase()
  if (profile?.role !== "admin" && !isOwner) {
    return NextResponse.json({ error: "권한이 없습니다." }, { status: 403 })
  }
  return { user, admin }
}
