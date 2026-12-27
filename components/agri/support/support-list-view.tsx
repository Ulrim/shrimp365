"use client"

// A/S 요청 목록 `/farm365/support`.
//
// 내가 답해야 하는 요청이 맨 위, 끝난 요청은 아래 접이 구역. `?new=1` 로 오면(연동 상태 화면의
// "A/S 요청하기") 새 요청 대화창을 연 채로 시작한다. 요청은 농장 주인만 내고 본다 — 열람 농장을
// 고르면 서버를 부르지 않고 안내만 둔다(서버도 403 으로 막는다).
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Building2, ChevronDown, LifeBuoy, Lock, Plus, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { AgriApiError } from "@/components/agri/forecast/forecast-api"
import { CTA_CLS, fill } from "@/components/agri/farms/form-styles"
import { agoLabel } from "@/components/agri/dashboard/time-ago"
import { useAgriFarms } from "@/components/agri/integration/use-agri-farms"
import { cn } from "@/lib/utils"
import { useAgriT, useT } from "@/lib/i18n-context"
import { useAutoRefresh } from "@/lib/use-auto-refresh"
import { NewRequestDialog } from "./new-request-dialog"
import { TicketStatusBadge } from "./ticket-status-badge"
import { SUPPORT_LIMITS, byUrgency, isCategory, isOpenStatus, listRequests, type SupportRequest } from "./support-api"

type Outcome =
  | { status: "loading" }
  | { status: "setup" }
  | { status: "error" }
  | { status: "ready"; requests: SupportRequest[] }

const WRAP_CLS = "space-y-6 animate-fade-in max-w-3xl mx-auto"
const LOADING: Outcome = { status: "loading" }

/** `useSearchParams` 는 Suspense 경계가 필요하다(Next 문서) — 페이지 래퍼는 3줄 그대로 두고 여기서 감싼다. */
export function SupportListView() {
  return (
    <Suspense fallback={null}>
      <SupportListInner />
    </Suspense>
  )
}

function SupportListInner() {
  const { support: s, common } = useAgriT()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { load, mock, retry: retryFarms } = useAgriFarms()

  const [pickedFarm, setPickedFarm] = useState(() => searchParams.get("farm") ?? "")
  const farms = useMemo(() => (load.status === "ready" ? load.farms : []), [load])
  const farm = farms.find(f => f.id === pickedFarm) ?? farms[0] ?? null
  const farmId = farm?.id ?? ""
  const owned = farm?.owned === true

  const fromLink = searchParams.get("new") === "1"
  const [dialogOpen, setDialogOpen] = useState(fromLink)
  const linkCategory = searchParams.get("category")
  const [pastOpen, setPastOpen] = useState(false)

  const [attempt, setAttempt] = useState(0)
  const key = `${farmId}:${attempt}`
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null)

  useEffect(() => {
    if (!farmId || !owned) return
    let alive = true
    listRequests(farmId, mock)
      .then(requests => { if (alive) setResult({ key, outcome: { status: "ready", requests } }) })
      .catch(e => { if (alive) setResult({ key, outcome: { status: e instanceof AgriApiError && e.setup ? "setup" : "error" } }) })
    return () => { alive = false }
  }, [farmId, owned, key, mock])

  const outcome: Outcome = result?.key === key ? result.outcome : LOADING

  // 새 답변 표시가 늦지 않게 1분마다 다시 받는다. 실패하면 이미 뜬 목록을 그대로 둔다.
  const reload = useCallback(async () => {
    if (!farmId || !owned || mock) return
    const requests = await listRequests(farmId, false)
    setResult(prev => (prev && prev.key !== key ? prev : { key, outcome: { status: "ready", requests } }))
  }, [farmId, owned, key, mock])
  useAutoRefresh(reload, 60, outcome.status === "ready" && !mock)

  const requests = outcome.status === "ready" ? outcome.requests : []
  const active = requests.filter(r => isOpenStatus(r.status)).sort(byUrgency)
  const past = requests.filter(r => !isOpenStatus(r.status)).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const atLimit = active.length >= SUPPORT_LIMITS.openPerFarm
  const canCreate = owned && outcome.status === "ready" && !atLimit

  function closeDialog(open: boolean) {
    setDialogOpen(open)
    // 주소에 ?new=1 이 남아 있으면 새로 고칠 때마다 대화창이 다시 열린다.
    if (!open && fromLink) router.replace("/farm365/support")
  }

  const newButton = (
    <Button onClick={() => setDialogOpen(true)} disabled={!canCreate}
      aria-describedby={atLimit ? "support-limit-note" : undefined}
      className={cn(CTA_CLS, "min-h-[44px] w-full sm:w-auto shrink-0")}>
      <span aria-hidden="true" className="inline-flex"><Plus className="w-4 h-4" /></span>{s.newRequest}
    </Button>
  )

  const header = (
    <AgriPageHeader
      icon={LifeBuoy}
      title={s.title}
      subtitle={s.subtitle}
      actions={farm && (
        <>
          {farms.length > 1 && (
            <Select value={farmId} onValueChange={setPickedFarm}>
              <SelectTrigger aria-label={s.farmSelect} className="min-h-[44px] w-full sm:w-52 bg-card border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {farms.map(f => <SelectItem key={f.id} value={f.id} className="min-h-[44px]">{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {owned && newButton}
        </>
      )}
    />
  )

  if (load.status === "error") {
    return <div className={WRAP_CLS}>{header}<AgriLoadError onRetry={retryFarms} /></div>
  }
  if (load.status === "loading" || (owned && outcome.status === "loading")) {
    return (
      <div className={WRAP_CLS}>
        {header}
        <div className="space-y-3" role="status" aria-busy="true" aria-label={common.loading}>
          {[0, 1, 2].map(i => <div key={i} className="h-28 rounded-xl bg-muted animate-pulse motion-reduce:animate-none" />)}
        </div>
      </div>
    )
  }
  if (!farm) {
    return (
      <div className={WRAP_CLS}>
        {header}
        <AgriEmptyState icon={Building2} title={common.noFarmsTitle} description={common.noFarmsMsg}
          ctaLabel={common.registerFarm} ctaHref="/farm365/farms" />
      </div>
    )
  }
  if (!owned) {
    return (
      <div className={WRAP_CLS}>
        {header}
        <p className="text-sm text-muted-foreground flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-flex shrink-0"><Lock className="w-4 h-4" /></span>{s.ownerOnly}
        </p>
      </div>
    )
  }
  if (outcome.status === "setup") {
    return <div className={WRAP_CLS}>{header}<AgriEmptyState icon={Wrench} title={s.setupTitle} description={s.setupMsg} /></div>
  }
  if (outcome.status !== "ready") {
    return <div className={WRAP_CLS}>{header}<AgriLoadError onRetry={() => setAttempt(n => n + 1)} /></div>
  }

  return (
    <div className={WRAP_CLS}>
      {header}

      {mock && (
        <p role="note" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{s.mockNote}</p>
      )}
      {atLimit && <p id="support-limit-note" className="text-sm text-muted-foreground">{s.limitReached}</p>}

      {requests.length === 0 ? (
        <AgriEmptyState icon={LifeBuoy} title={s.emptyTitle} description={s.emptyMsg}
          ctaLabel={s.newRequest} onCta={() => setDialogOpen(true)} />
      ) : (
        <>
          {active.length > 0 && (
            <ul className="space-y-2">
              {active.map(r => <RequestRow key={r.id} request={r} />)}
            </ul>
          )}
          {past.length > 0 && (
            <section className="space-y-2">
              <h2>
                <button type="button" onClick={() => setPastOpen(v => !v)} aria-expanded={pastOpen} aria-controls="support-past-list"
                  className="min-h-[44px] w-full flex items-center justify-between gap-2 rounded-lg px-2 -mx-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="tabular-nums">{fill(s.pastTitle, { n: past.length })}</span>
                  <span aria-hidden="true" className="inline-flex">
                    <ChevronDown className={cn("w-4 h-4 transition-transform motion-reduce:transition-none", pastOpen && "rotate-180")} />
                  </span>
                </button>
              </h2>
              <ul id="support-past-list" hidden={!pastOpen} className="space-y-2">
                {past.map(r => <RequestRow key={r.id} request={r} />)}
              </ul>
            </section>
          )}
        </>
      )}

      <NewRequestDialog open={dialogOpen && canCreate} onOpenChange={closeDialog} farmId={farmId} mock={mock}
        initialCategory={fromLink && isCategory(linkCategory) ? linkCategory : null}
        onCreated={c => router.push(`/farm365/support/${encodeURIComponent(c.id)}?created=${c.ticket_no}`)} />
    </div>
  )
}

/** 한 줄 전체가 링크다 — 줄 안에 또 다른 단추를 넣지 않는다. */
function RequestRow({ request: r }: { request: SupportRequest }) {
  const { support: s } = useAgriT()
  const { t } = useT()
  return (
    <li>
      <Link href={`/farm365/support/${encodeURIComponent(r.id)}`}
        className="block min-h-[72px] rounded-xl border border-border bg-card p-4 hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">#{r.ticket_no}</span>
          <TicketStatusBadge status={r.status} />
          {r.unread && (
            <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-brand-fg">
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-brand" />{s.unread}
            </span>
          )}
        </div>
        <p className="text-sm font-medium text-foreground line-clamp-2 break-words mt-1.5">{r.title}</p>
        <p className="text-xs text-muted-foreground tabular-nums mt-1">
          {s.category[r.category] ?? r.category} · {agoLabel(t.time, r.updated_at)}
        </p>
      </Link>
    </li>
  )
}
