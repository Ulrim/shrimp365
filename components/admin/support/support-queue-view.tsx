"use client"

// A/S 요청 목록(/admin/support) — 모든 농장의 요청을 상태·검색으로 걸러 본다.
// 거르기와 검색은 서버(/api/admin/support)가 한다. 화면은 받은 줄을 그대로 그린다.
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ChevronRight, LifeBuoy, RefreshCw, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth-context"
import { cn } from "@/lib/utils"
import { SUPPORT_STATUSES, type SupportStatus } from "@/lib/support"
import { LoadProblemView, StatsLoading, problemOf, type LoadProblem } from "@/components/admin/stats-status"
import { Empty } from "@/components/admin/user-detail/parts"
import { ageLabel } from "@/components/admin/integration/logic"
import {
  CATEGORY_LABEL, STATUS_LABEL, elapsedInfo, type QueueRequest, type QueueResponse,
} from "@/components/admin/support/logic"
import { ElapsedText, PriorityBadge, SELECT_CLS, TicketStatusDot, ticketNo } from "@/components/admin/support/parts"
import { setOpenTicketCount } from "@/components/admin/support/open-count"

type Filter = "active" | "all" | SupportStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: "active", label: "열린 요청만" },
  { value: "all", label: "전체" },
  ...SUPPORT_STATUSES.map(s => ({ value: s, label: STATUS_LABEL[s] })),
]

/** 서버가 한 번에 주는 줄 수(app/api/admin/support/route.ts 의 limit). */
const SERVER_LIMIT = 200

export const SETUP_BODY = "A/S 표가 아직 없습니다. Supabase SQL Editor에서 araon_service.sql을 실행해 주세요."

const href = (r: QueueRequest) => `/admin/support/${encodeURIComponent(r.id)}`

export function AdminSupportQueueView() {
  const { user } = useAuth()
  const [filter, setFilter] = useState<Filter>("active")
  const [query, setQuery] = useState("")
  const [applied, setApplied] = useState("")
  const [data, setData] = useState<QueueResponse | null>(null)
  const [problem, setProblem] = useState<{ kind: LoadProblem; setup: boolean } | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  // 경과 시간 계산의 기준 — 렌더 중에 시계를 읽지 않으려고 상태로 든다.
  const [now, setNow] = useState(0)
  // 늦게 도착한 옛 응답이 새 결과를 덮지 않게 한다.
  const seq = useRef(0)

  // 글자를 칠 때마다 묻지 않는다.
  useEffect(() => {
    const t = setTimeout(() => setApplied(query.trim()), 300)
    return () => clearTimeout(t)
  }, [query])

  const load = useCallback(async () => {
    const mine = ++seq.current
    const sp = new URLSearchParams()
    if (filter !== "all") sp.set("status", filter)
    if (applied) sp.set("q", applied)
    try {
      const res = await fetch(`/api/admin/support?${sp}`, { cache: "no-store" })
      if (mine !== seq.current) return
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { setup?: boolean } | null
        setProblem({ kind: problemOf(res.status), setup: body?.setup === true })
        setData(null)
        return
      }
      const body = await res.json() as QueueResponse
      if (mine !== seq.current) return
      setData(body)
      setProblem(null)
      setNow(Date.now())
      if (typeof body.counts?.open === "number") setOpenTicketCount(body.counts.open)
    } catch {
      if (mine !== seq.current) return
      setProblem({ kind: "failed", setup: false })
      setData(null)
    } finally {
      if (mine === seq.current) { setLoading(false); setRefreshing(false) }
    }
  }, [filter, applied])

  useEffect(() => {
    if (!user) return
    // setState 가 effect 본문에서 동기로 불리지 않도록 한 틱 미룬다(user-detail-view 와 같은 방식).
    const t = setTimeout(() => { setRefreshing(true); load() }, 0)
    return () => clearTimeout(t)
  }, [user, load])

  // 화면을 켜 둔 채로도 경과 시간이 흐르게.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  const refresh = () => { setRefreshing(true); load() }

  if (loading) return <StatsLoading label="A/S 요청 불러오는 중" />
  if (problem || !data) {
    return (
      <LoadProblemView
        problem={problem?.kind ?? "failed"}
        onRetry={refresh}
        retrying={refreshing}
        body={problem?.setup ? SETUP_BODY : undefined}
      />
    )
  }

  const counts = data.counts
  const total = SUPPORT_STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0)
  const active = (counts.open ?? 0) + (counts.in_progress ?? 0) + (counts.waiting_user ?? 0)
  const rows = data.requests
  const narrowed = filter !== "active" || applied !== ""

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-foreground lg:sr-only">A/S 요청</h2>
          <p className="text-sm text-muted-foreground mt-0.5 lg:mt-0 tabular-nums">
            미처리 <span className={cn("font-semibold", (counts.open ?? 0) > 0 ? "text-foreground" : "")}>{counts.open ?? 0}</span>건
            {" · "}열린 요청 {active}건{" · "}전체 {total}건
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={refreshing}
          aria-label="A/S 요청 목록 새로고침"
          className="border-border text-muted-foreground hover:text-foreground gap-2 min-h-[44px] shrink-0"
        >
          <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
          새로고침
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            maxLength={60}
            placeholder="제목·농장·번호 검색"
            aria-label="제목, 농장 이름 또는 요청 번호로 검색"
            className="pl-9 h-11"
          />
        </div>
        <select
          value={filter}
          onChange={e => setFilter(e.target.value as Filter)}
          aria-label="상태 필터"
          className={cn(SELECT_CLS, "sm:w-44")}
        >
          {FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      </div>

      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-base text-foreground flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-muted-foreground" aria-hidden="true" /> 요청
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{rows.length}건</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <Empty>{narrowed ? "조건에 맞는 요청이 없습니다" : "열린 요청이 없습니다"}</Empty>
          ) : (
            <>
              {/* 모바일 — 카드 목록. 한 줄 전체가 링크다. */}
              <ul className="sm:hidden divide-y divide-border -mx-2">
                {rows.map(r => (
                  <li key={r.id}>
                    <Link
                      href={href(r)}
                      className="flex items-start gap-2 px-2 py-3 rounded-lg hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">{ticketNo(r.ticket_no)}</span>
                          <TicketStatusDot status={r.status} />
                          <PriorityBadge priority={r.priority} />
                        </div>
                        <p className="text-sm font-medium text-foreground break-words">{r.title}</p>
                        <p className="text-xs text-muted-foreground break-words">
                          {r.farm_name || "농장 이름 없음"} · {r.requester || "요청자 모름"}
                          {r.assignee ? ` · 담당 ${r.assignee}` : ""}
                        </p>
                        <p className="text-xs"><ElapsedText info={elapsedInfo(r, now)} /></p>
                      </div>
                      <ChevronRight className="w-4 h-4 shrink-0 mt-1 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>

              {/* sm 이상 — 표. 제목 칸이 링크다. */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground text-xs border-b border-border">
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">번호</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">상태</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">우선순위</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium">제목</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium">농장</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">요청자</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">담당</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">접수 후 경과</th>
                      <th scope="col" className="text-right pb-3 font-medium whitespace-nowrap">마지막 변경</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map(r => (
                      <tr key={r.id} className="group hover:bg-accent transition-colors">
                        <td className="py-3 pr-3 font-mono text-xs tabular-nums text-muted-foreground whitespace-nowrap">{ticketNo(r.ticket_no)}</td>
                        <td className="py-3 pr-3 whitespace-nowrap"><TicketStatusDot status={r.status} /></td>
                        <td className="py-3 pr-3 whitespace-nowrap"><PriorityBadge priority={r.priority} /></td>
                        <td className="py-1 pr-3 min-w-[14rem]">
                          <Link
                            href={href(r)}
                            className="flex items-center gap-1 min-h-[44px] pr-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="min-w-0">
                              <span className="block text-foreground font-medium break-words group-hover:underline underline-offset-2">{r.title}</span>
                              <span className="block text-xs text-muted-foreground">{CATEGORY_LABEL[r.category] ?? r.category}</span>
                            </span>
                            <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                          </Link>
                        </td>
                        <td className="py-3 pr-3 text-foreground/80 break-words max-w-[12rem]">{r.farm_name || "—"}</td>
                        <td className="py-3 pr-3 text-xs text-muted-foreground whitespace-nowrap">{r.requester || "—"}</td>
                        <td className="py-3 pr-3 text-xs text-foreground/80 whitespace-nowrap">{r.assignee || <span className="text-muted-foreground">—</span>}</td>
                        <td className="py-3 pr-3 text-right text-xs"><ElapsedText info={elapsedInfo(r, now)} /></td>
                        <td className="py-3 text-right text-xs text-muted-foreground whitespace-nowrap tabular-nums">{ageLabel(now, r.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {rows.length >= SERVER_LIMIT && (
                <p className="mt-3 text-xs text-muted-foreground" role="note">
                  최근에 바뀐 {SERVER_LIMIT}건까지만 보입니다. 더 오래된 요청은 검색이나 상태 필터로 찾으세요.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
