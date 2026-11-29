"use client"

/**
 * 공침반응기 구역의 셸 — 상단 내비 + 접근 게이트. 규칙은 MRV 셸과 같다:
 * 세션 확정 전에는 아무것도 그리지 않고, 401 은 로그인으로, 403/409 는 안내 화면으로 바꾼다.
 */
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, type ReactNode } from "react"
import { useReactorSession } from "@/lib/reactor/ui/session"

const NAV: { to: string; label: string }[] = [
  { to: "/reactor/overview", label: "반응기 현황" },
  { to: "/reactor/trend", label: "실시간 트렌드" },
  { to: "/reactor/recipes", label: "레시피 관리" },
  { to: "/reactor/batches", label: "배치 이력" },
  { to: "/reactor/alarms", label: "알람·조치 내역" },
  { to: "/reactor/kpi", label: "KPI 리포트" },
  { to: "/reactor/settings", label: "설정" },
]

function Gate({ status }: { status: 403 | 409 }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-10 text-center">
      <h1 className="text-lg font-bold text-mrv-fg">이용 신청이 필요합니다</h1>
      <p className="text-sm text-mrv-muted">
        {status === 403
          ? "계정은 정상 인증되었습니다. 다만 공침반응기 모니터링은 조직 단위로 등록(초대)된 계정만 이용할 수 있습니다. 담당자에게 등록을 요청해 주세요."
          : "이 계정이 둘 이상의 조직에 초대되어 있어 자동 연결이 중단되었습니다. 관리자에게 문의해 주세요."}
      </p>
      <Link href="/login" className="mx-auto rounded-md border border-mrv-border px-4 py-2 text-sm text-mrv-fg hover:bg-mrv-bg">
        다른 계정으로 로그인
      </Link>
    </div>
  )
}

function ReactorPicker() {
  const { reactors, selectedReactorId, setSelectedReactorId } = useReactorSession()
  if (reactors.length === 0) return null
  if (reactors.length === 1) return <span className="text-xs text-mrv-muted">{reactors[0].name}</span>
  return (
    <label className="flex items-center gap-1.5 text-xs text-mrv-muted">
      <span className="sr-only">반응기 선택</span>
      <select
        value={selectedReactorId ?? ""}
        onChange={(e) => setSelectedReactorId(e.target.value)}
        className="rounded-md border border-mrv-border bg-mrv-surface px-2 py-1 text-xs text-mrv-fg"
      >
        {reactors.map((r) => (<option key={r.id} value={r.id}>{r.name}</option>))}
      </select>
    </label>
  )
}

export function ReactorShell({ children }: { children: ReactNode }) {
  const session = useReactorSession()
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (session.isUnauthenticated) router.replace(`/login?redirect=${encodeURIComponent(pathname)}`)
  }, [session.isUnauthenticated, router, pathname])

  if (session.isLoading || session.isUnauthenticated) return null
  if (session.gateStatus !== null) return <Gate status={session.gateStatus} />

  return (
    <div className="flex min-h-screen flex-col bg-mrv-bg text-mrv-fg">
      <nav aria-label="주요 메뉴" className="sticky top-0 z-40 flex items-center gap-1 border-b border-mrv-border bg-mrv-surface px-4 py-3 sm:px-6 print:hidden">
        <div className="flex shrink-0 items-center gap-2 pr-3">
          <Link href="/home" className="flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-mrv-muted hover:bg-mrv-bg hover:text-mrv-fg">
            <span aria-hidden="true">←</span><span className="hidden sm:inline">shrimp365</span>
          </Link>
          <Link href="/reactor/overview" className="text-sm font-bold text-mrv-fg">공침반응기 모니터링</Link>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {NAV.map((item) => {
            const active = pathname === item.to || pathname.startsWith(item.to + "/")
            return (
              <Link key={item.to} href={item.to} aria-current={active ? "page" : undefined}
                className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-mrv-primary/10 text-mrv-primary" : "text-mrv-muted hover:bg-mrv-bg hover:text-mrv-fg"}`}>
                {item.label}
              </Link>
            )
          })}
        </div>
        <div className="flex shrink-0 items-center gap-3 pl-3">
          {session.orgName && <span className="hidden text-xs text-mrv-muted md:inline">{session.orgName}</span>}
          <ReactorPicker />
        </div>
      </nav>
      <main className="flex-1">{children}</main>
    </div>
  )
}
