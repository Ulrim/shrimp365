"use client"

// 연동 상태 `/farm365/integration` — "지금 값이 제대로 들어오고 있나, 아니면 누굴 불러야 하나".
//
// 맨 위에 답 한 줄, 그 아래 베드별 근거, 맨 아래 지난 일. 상태 판정은 서버가 조회 시점에 한다
// (lib/integration-status.ts). 1분마다 다시 받고, 다시 받기에 실패해도 이미 뜬 화면은 지우지 않는다.
// 연동 상태는 열람자도 보지만 A/S 요청은 농장 주인만 낸다.
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Building2, Cable, LifeBuoy, Lock, RefreshCw, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { AgriApiError } from "@/components/agri/forecast/forecast-api"
import { CTA_CLS } from "@/components/agri/farms/form-styles"
import { cn } from "@/lib/utils"
import { useAgriT, useT } from "@/lib/i18n-context"
import { useAutoRefresh } from "@/lib/use-auto-refresh"
import { mockAgriIntegration } from "@/lib/mock-data"
import { useAgriFarms } from "./use-agri-farms"
import { IntegrationSummary } from "./integration-summary"
import { DeviceLinkCard } from "./device-link-card"
import { IntegrationEvents } from "./integration-events"
import { blockedCount, fetchIntegration, sortDevices, supportHref, type IntegrationResponse } from "./integration-api"

type Outcome =
  | { status: "loading" }
  | { status: "setup" }
  | { status: "error" }
  | { status: "ready"; data: IntegrationResponse }

const WRAP_CLS = "space-y-6 animate-fade-in max-w-5xl mx-auto"
const LOADING: Outcome = { status: "loading" }

export function IntegrationView() {
  const { integration: it, common, support } = useAgriT()
  const { locale } = useT()
  const { load, mock, retry: retryFarms } = useAgriFarms()

  const [pickedFarm, setPickedFarm] = useState("")
  const farms = useMemo(() => (load.status === "ready" ? load.farms : []), [load])
  // 고른 농장이 목록에 없으면 첫 농장으로 떨어진다. 상태를 고쳐 쓰지 않고 파생시킨다.
  const farm = farms.find(f => f.id === pickedFarm) ?? farms[0] ?? null
  const farmId = farm?.id ?? ""

  const [attempt, setAttempt] = useState(0)
  const key = `${farmId}:${attempt}`
  // 결과는 **어느 농장 것인지와 함께** 둔다 — 농장을 바꾸는 사이 늦게 온 응답을 다른 농장 이름으로 그리지 않게.
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [mockData] = useState(() => mockAgriIntegration(Date.now()))

  useEffect(() => {
    if (!farmId || mock) return
    let alive = true
    fetchIntegration(farmId)
      .then(data => { if (alive) { setResult({ key, outcome: { status: "ready", data } }); setRefreshFailed(false) } })
      .catch(e => { if (alive) setResult({ key, outcome: { status: e instanceof AgriApiError && e.setup ? "setup" : "error" } }) })
    return () => { alive = false }
  }, [farmId, key, mock])

  const outcome: Outcome = mock ? { status: "ready", data: mockData } : result?.key === key ? result.outcome : LOADING

  // 다시 받기 — 실패해도 화면을 비우지 않고 한 줄만 띄운다.
  const reload = useCallback(async () => {
    if (!farmId || mock) return
    try {
      const data = await fetchIntegration(farmId)
      setResult(prev => (prev && prev.key !== key ? prev : { key, outcome: { status: "ready", data } }))
      setRefreshFailed(false)
    } catch {
      setRefreshFailed(true)
    }
  }, [farmId, key, mock])
  useAutoRefresh(reload, 60, outcome.status === "ready" && !mock)

  const refreshNow = () => {
    setRefreshing(true)
    void reload().finally(() => setRefreshing(false))
  }

  const header = (
    <AgriPageHeader
      icon={Cable}
      title={it.title}
      subtitle={it.subtitle}
      actions={farm && (
        <>
          {farms.length > 1 && (
            <Select value={farmId} onValueChange={v => { setPickedFarm(v); setRefreshFailed(false) }}>
              <SelectTrigger aria-label={it.farmSelect} className="min-h-[44px] flex-1 min-w-0 sm:w-52 sm:flex-none bg-card border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {farms.map(f => <SelectItem key={f.id} value={f.id} className="min-h-[44px]">{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" onClick={refreshNow} disabled={mock || refreshing || outcome.status !== "ready"}
            aria-label={it.refresh} className="min-h-[44px] min-w-[44px] border-border shrink-0">
            <span aria-hidden="true" className="inline-flex">
              <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin motion-reduce:animate-none")} />
            </span>
            <span className="hidden sm:inline">{it.refresh}</span>
          </Button>
        </>
      )}
    />
  )

  if (load.status === "error") {
    return <div className={WRAP_CLS}>{header}<AgriLoadError onRetry={retryFarms} /></div>
  }
  if (load.status === "loading" || (farm && outcome.status === "loading")) {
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
  if (outcome.status === "setup") {
    return <div className={WRAP_CLS}>{header}<AgriEmptyState icon={Wrench} title={it.setupTitle} description={it.setupMsg} /></div>
  }
  if (outcome.status !== "ready") {
    return <div className={WRAP_CLS}>{header}<AgriLoadError onRetry={() => setAttempt(n => n + 1)} /></div>
  }

  const data = outcome.data
  if (data.devices.length === 0) {
    return (
      <div className={WRAP_CLS}>
        {header}
        <AgriEmptyState icon={Cable} title={it.noDevicesTitle} description={it.noDevicesMsg}
          ctaLabel={farm.owned ? it.noDevicesCta : undefined} ctaHref="/farm365/farms" />
      </div>
    )
  }

  const devices = sortDevices(data.devices, locale)
  // 연동기는 켜져 있는데 값이 한 번도 안 온 기기("아직" 상태 + no_data)도 기다려서 풀리는 일이 아니다.
  // 설정 오류(config_error)도 같다 — 마지막 값이 아직 새것이라 "정상"으로 보여도 전송은 멈춰 있다.
  const trouble = data.summary.offline + data.summary.delayed > 0 || blockedCount(data.devices) > 0
  const ownerOnly = (
    <p className="text-sm text-muted-foreground flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-flex shrink-0"><Lock className="w-4 h-4" /></span>{support.ownerOnly}
    </p>
  )

  return (
    <div className={WRAP_CLS}>
      {header}

      {mock && (
        <p role="note" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{it.mockNote}</p>
      )}

      <IntegrationSummary data={data} />

      {refreshFailed && <p role="status" className="text-sm text-amber-600 dark:text-amber-400">{it.refreshFailed}</p>}

      {trouble && (
        <div className="rounded-xl border border-brand-a25 bg-brand-a10 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-foreground min-w-0">{it.supportBanner}</p>
          {farm.owned ? (
            <Button asChild className={cn(CTA_CLS, "min-h-[44px] w-full sm:w-auto shrink-0")}>
              <Link href={supportHref(farm.id)}>
                <span aria-hidden="true" className="inline-flex"><LifeBuoy className="w-4 h-4" /></span>{it.supportCta}
              </Link>
            </Button>
          ) : ownerOnly}
        </div>
      )}

      <section aria-labelledby="link-beds-title" className="space-y-3">
        <h2 id="link-beds-title" className="text-base font-semibold text-foreground">{it.bedsTitle}</h2>
        <ul className="grid gap-4 lg:grid-cols-2">
          {devices.map(d => <li key={d.device_id} className="min-w-0"><DeviceLinkCard device={d} /></li>)}
        </ul>
      </section>

      <IntegrationEvents events={data.events} devices={data.devices} quietWhenEmpty={trouble || data.tablesMissing === true} />

      {!trouble && (
        farm.owned ? (
          <Button asChild variant="outline" className="min-h-[44px] w-full sm:w-auto border-border">
            <Link href={supportHref(farm.id)}>
              <span aria-hidden="true" className="inline-flex"><LifeBuoy className="w-4 h-4" /></span>{it.supportCta}
            </Link>
          </Button>
        ) : ownerOnly
      )}
    </div>
  )
}
