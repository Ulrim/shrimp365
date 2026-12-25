"use client"

// 연동 관제(/admin/integration) — 브리지로 붙은 모든 농장의 연동 상태를 농장 단위로 본다.
// 줄을 펼치면 기기별 상태(마지막 수신·버전·밀린 줄·마지막 오류)가 나온다.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Cable, ChevronDown, RefreshCw, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth-context"
import { useAutoRefresh } from "@/lib/use-auto-refresh"
import { cn } from "@/lib/utils"
import type { FarmIntegration } from "@/lib/integration-status"
import { LoadProblemView, StatsLoading, problemOf, type LoadProblem } from "@/components/admin/stats-status"
import { Empty, StatusChip, TONE_TEXT, absTime } from "@/components/admin/user-detail/parts"
import { ageLabel, fleetRows, fleetTotals, type FleetRow, type Tone } from "@/components/admin/integration/logic"
import { DeviceFactsCard, WarningBadges } from "@/components/admin/integration/parts"

interface FleetResponse {
  generated_at: string
  tablesMissing: boolean
  farms: FarmIntegration[]
}

/** 열린 A/S 요청 — 농장 줄에 번호로 걸어 둔다. */
interface OpenTicket { id: string; ticket_no: number; farm_id: string }

const SETUP_BODY = "연동 상태 표가 아직 없습니다. Supabase SQL Editor에서 araon_service.sql을 실행해 주세요."

/** 상태별 대수 — 0 은 흐리게, 있으면 그 상태의 색으로. */
function Count({ n, tone }: { n: number; tone: Tone }) {
  return <span className={cn("tabular-nums", n > 0 ? cn(TONE_TEXT[tone], "font-semibold") : "text-muted-foreground")}>{n}</span>
}

function Tickets({ tickets }: { tickets: OpenTicket[] | undefined }) {
  if (!tickets?.length) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex flex-wrap gap-x-1 gap-y-0.5">
      {tickets.map(t => (
        <Link
          key={t.id}
          href={`/admin/support/${encodeURIComponent(t.id)}`}
          aria-label={`A/S 요청 ${t.ticket_no}번`}
          className="inline-flex items-center min-h-[44px] px-1.5 font-mono text-xs tabular-nums text-foreground underline underline-offset-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          #{t.ticket_no}
        </Link>
      ))}
    </span>
  )
}

function Devices({ row, now, id }: { row: FleetRow; now: number; id: string }) {
  return (
    <div id={id} className="space-y-2">
      {row.devices.length === 0
        ? <Empty>등록된 기기가 없습니다</Empty>
        : row.devices.map(d => <DeviceFactsCard key={d.device_id} device={d} refMs={now} />)}
    </div>
  )
}

const TOGGLE_CLS =
  "flex items-center gap-2 w-full min-h-[44px] text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function AdminIntegrationFleetView() {
  const { user } = useAuth()
  const [data, setData] = useState<FleetResponse | null>(null)
  const [tickets, setTickets] = useState<Map<string, OpenTicket[]>>(new Map())
  const [problem, setProblem] = useState<{ kind: LoadProblem; setup: boolean } | null>(null)
  // 이미 뜬 판을 두고 새로 읽기만 실패했다 — 판은 그대로 두고 한 줄로 알린다.
  const [stale, setStale] = useState(false)
  const hasData = useRef(false)
  const [loading, setLoading] = useState(true)
  const [manual, setManual] = useState(false)
  const [now, setNow] = useState(0)
  const [query, setQuery] = useState("")
  const [onlyProblems, setOnlyProblems] = useState(true)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const load = useCallback(async () => {
    // 관제판은 띄워 두고 보는 화면이다. 한 번의 통신 실패로 판을 지우면 누가 다시 누를 때까지
    // 죽은 화면이 된다. 권한 거절만은 곧바로 보여 준다(선임 해제 등).
    const fail = (kind: LoadProblem, setup: boolean) => {
      if (hasData.current && kind !== "forbidden" && !setup) { setStale(true); return }
      hasData.current = false
      setProblem({ kind, setup })
      setData(null)
    }
    try {
      // 열린 요청은 곁들이는 정보다 — 못 읽어도 연동 상태는 보여 준다.
      const [res, tRes] = await Promise.all([
        fetch("/api/admin/integration", { cache: "no-store" }),
        fetch("/api/admin/support?status=active", { cache: "no-store" }).catch(() => null),
      ])
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { setup?: boolean } | null
        fail(problemOf(res.status), body?.setup === true)
        return
      }
      setData(await res.json() as FleetResponse)
      hasData.current = true
      setStale(false)
      setProblem(null)
      setNow(Date.now())
      if (tRes?.ok) {
        const body = await tRes.json().catch(() => null) as { requests?: OpenTicket[] } | null
        const byFarm = new Map<string, OpenTicket[]>()
        for (const t of body?.requests ?? []) {
          byFarm.set(t.farm_id, [...(byFarm.get(t.farm_id) ?? []), { id: t.id, ticket_no: t.ticket_no, farm_id: t.farm_id }])
        }
        setTickets(byFarm)
      }
    } catch {
      fail("failed", false)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!user) return
    const t = setTimeout(() => { load() }, 0)
    return () => clearTimeout(t)
  }, [user, load])

  // 실패 화면에서는 돌리지 않는다(다시 시도 단추가 있다).
  const { refreshing: auto, lastRefreshed } = useAutoRefresh(load, 60, !!user && !loading && !problem)

  async function refresh() {
    setManual(true)
    await load()
    setManual(false)
  }

  const rows = useMemo(() => fleetRows(data?.farms ?? []), [data])
  const totals = useMemo(() => fleetTotals(rows), [rows])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(r => (!onlyProblems || r.problem) && (!q || r.farm_name.toLowerCase().includes(q)))
  }, [rows, query, onlyProblems])

  if (loading) return <StatsLoading label="연동 상태 불러오는 중" />
  if (problem || !data) {
    return (
      <LoadProblemView
        problem={problem?.kind ?? "failed"}
        onRetry={refresh}
        retrying={manual}
        body={problem?.setup ? SETUP_BODY : undefined}
      />
    )
  }

  const toggle = (farmId: string) => setOpen(prev => {
    const next = new Set(prev)
    if (!next.delete(farmId)) next.add(farmId)
    return next
  })
  const problems = rows.filter(r => r.problem).length
  const spinning = manual || auto

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-xl font-bold text-foreground lg:sr-only">연동 관제</h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            농장 {rows.length}곳 · 기기 {totals.total}대 · 손볼 농장 {problems}곳
          </p>
          <div className="flex flex-wrap gap-1.5">
            <StatusChip tone="ok" label="정상" count={totals.ok} />
            <StatusChip tone="warn" label="늦어짐" count={totals.delayed} />
            <StatusChip tone="danger" label="끊김" count={totals.offline} />
            <StatusChip tone="idle" label="아직" count={totals.never} />
            <StatusChip tone="idle" label="꺼 둠" count={totals.inactive} />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            기준 {absTime(data.generated_at)} · 1분마다 새로 읽습니다
            {lastRefreshed && !stale ? ` · 자동 갱신 ${lastRefreshed.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : ""}
          </p>
          {stale && (
            <p role="status" className="text-xs font-medium text-amber-600 dark:text-amber-400">
              방금 새로 읽지 못했습니다. 위 기준 시각의 자료이며, 1분 뒤 다시 읽습니다.
            </p>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={spinning}
          aria-label="연동 상태 새로고침"
          className="border-border text-muted-foreground hover:text-foreground gap-2 min-h-[44px] shrink-0"
        >
          <RefreshCw className={cn("w-4 h-4", spinning && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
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
            placeholder="농장 이름 검색"
            aria-label="농장 이름으로 검색"
            className="pl-9 h-11"
          />
        </div>
        <button
          type="button"
          aria-pressed={onlyProblems}
          onClick={() => setOnlyProblems(v => !v)}
          className={cn(
            "min-h-[44px] px-3 rounded-lg border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            onlyProblems
              ? "bg-foreground text-background border-foreground"
              : "bg-background text-muted-foreground border-input hover:text-foreground",
          )}
        >
          문제 있는 농장만
        </button>
      </div>

      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-base text-foreground flex items-center gap-2">
            <Cable className="w-4 h-4 text-muted-foreground" aria-hidden="true" /> 농장별 연동
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{shown.length}곳</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <Empty>연동기로 붙은 농장이 아직 없습니다</Empty>
          ) : shown.length === 0 ? (
            <Empty>{onlyProblems && !query.trim() ? "문제 있는 농장이 없습니다" : "조건에 맞는 농장이 없습니다"}</Empty>
          ) : (
            <>
              {/* 모바일 — 카드 목록 */}
              <ul className="sm:hidden divide-y divide-border">
                {shown.map(r => {
                  const expanded = open.has(r.farm_id)
                  const panel = `fleet-m-${r.farm_id}`
                  return (
                    <li key={r.farm_id} className="py-2 space-y-1.5">
                      <button type="button" onClick={() => toggle(r.farm_id)} aria-expanded={expanded} aria-controls={expanded ? panel : undefined} className={TOGGLE_CLS}>
                        <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden="true" />
                        <span className="min-w-0 flex-1 text-sm font-medium text-foreground break-words">{r.farm_name || "농장 이름 없음"}</span>
                        <span className="text-xs text-muted-foreground tabular-nums shrink-0">기기 {r.summary.total}대</span>
                      </button>
                      <div className="pl-6 space-y-1.5 text-xs">
                        <div className="flex flex-wrap gap-1.5">
                          <StatusChip tone="ok" label="정상" count={r.summary.ok} />
                          <StatusChip tone="warn" label="늦어짐" count={r.summary.delayed} />
                          <StatusChip tone="danger" label="끊김" count={r.summary.offline} />
                          <StatusChip tone="idle" label="아직" count={r.summary.never} />
                          <WarningBadges warnings={r.warnings} />
                        </div>
                        <p className="text-muted-foreground tabular-nums break-words">
                          {r.oldestOfflineAt ? `가장 오래된 끊김 ${ageLabel(now, r.oldestOfflineAt)} · ` : ""}
                          밀린 줄 {r.backlog}
                          {r.versions.length ? ` · 버전 ${r.versions.join(", ")}` : ""}
                        </p>
                        {r.lastError && (
                          <p className="font-mono text-foreground/80 break-all line-clamp-2">
                            <span className="font-sans text-muted-foreground">마지막 오류 ({ageLabel(now, r.lastError.at)}) </span>
                            {r.lastError.message}
                          </p>
                        )}
                        {!!tickets.get(r.farm_id)?.length && (
                          <p className="flex flex-wrap items-center gap-x-1 text-muted-foreground">열린 요청 <Tickets tickets={tickets.get(r.farm_id)} /></p>
                        )}
                        {expanded && <Devices row={r} now={now} id={panel} />}
                      </div>
                    </li>
                  )
                })}
              </ul>

              {/* sm 이상 — 표. 농장 칸의 단추로 기기 줄을 펼친다. */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground text-xs border-b border-border">
                      <th scope="col" className="text-left pb-3 pr-3 font-medium">농장</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">기기</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">정상</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">늦어짐</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">끊김</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">아직</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">가장 오래된 끊김</th>
                      <th scope="col" className="text-right pb-3 pr-3 font-medium whitespace-nowrap">밀린 줄</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium whitespace-nowrap">버전</th>
                      <th scope="col" className="text-left pb-3 pr-3 font-medium">경고 · 마지막 오류</th>
                      <th scope="col" className="text-left pb-3 font-medium whitespace-nowrap">열린 요청</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {shown.map(r => {
                      const expanded = open.has(r.farm_id)
                      const panel = `fleet-d-${r.farm_id}`
                      return (
                        <Fragment key={r.farm_id}>
                          <tr className="hover:bg-accent transition-colors align-top">
                            <td className="py-1 pr-3 min-w-[11rem]">
                              <button type="button" onClick={() => toggle(r.farm_id)} aria-expanded={expanded} aria-controls={expanded ? panel : undefined} className={TOGGLE_CLS}>
                                <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden="true" />
                                <span className="min-w-0 font-medium text-foreground break-words">{r.farm_name || "농장 이름 없음"}</span>
                              </button>
                            </td>
                            <td className="py-3 pr-3 text-right tabular-nums text-foreground/80">{r.summary.total}</td>
                            <td className="py-3 pr-3 text-right"><Count n={r.summary.ok} tone="ok" /></td>
                            <td className="py-3 pr-3 text-right"><Count n={r.summary.delayed} tone="warn" /></td>
                            <td className="py-3 pr-3 text-right"><Count n={r.summary.offline} tone="danger" /></td>
                            <td className="py-3 pr-3 text-right"><Count n={r.summary.never} tone="idle" /></td>
                            <td className="py-3 pr-3 text-right text-xs tabular-nums whitespace-nowrap text-muted-foreground">
                              {r.oldestOfflineAt ? ageLabel(now, r.oldestOfflineAt) : "—"}
                            </td>
                            <td className="py-3 pr-3 text-right"><Count n={r.backlog} tone="warn" /></td>
                            <td className="py-3 pr-3 font-mono text-xs tabular-nums text-foreground/80 whitespace-nowrap">{r.versions.join(", ") || "—"}</td>
                            <td className="py-3 pr-3 max-w-[18rem] space-y-1">
                              <WarningBadges warnings={r.warnings} />
                              {r.lastError ? (
                                <p className="font-mono text-xs text-foreground/80 break-all line-clamp-2" title={r.lastError.message}>
                                  <span className="font-sans text-muted-foreground">({ageLabel(now, r.lastError.at)}) </span>
                                  {r.lastError.message}
                                </p>
                              ) : r.warnings.length === 0 && <span className="text-muted-foreground">—</span>}
                            </td>
                            <td className={cn("text-xs", tickets.get(r.farm_id)?.length ? "py-0" : "py-3")}><Tickets tickets={tickets.get(r.farm_id)} /></td>
                          </tr>
                          {expanded && (
                            <tr>
                              <td colSpan={11} className="py-3 pl-6 bg-muted/40">
                                <Devices row={r} now={now} id={panel} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
