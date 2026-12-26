"use client"

// 모니터링 `/farm365/dashboard` — 수아 시안 mode-split-ui.md 5-5.
//
// 헤더 → 알림 배너 → 통계 4칸 → 베드 현황(카드) → 양액 상태·차압 추세 → 센서별 현재값 →
// 최근 알림. 데이터는 lib/db 함수만 쓰고, 뷰 안에서 `farm_type === "agriculture"` 로
// 거른다. 농업 농장이 0개면 빈 상태 + "농장 등록하기", 베드 0개면 "베드 추가하기".
//
// 선택 베드(베드 카드 button)가 양액 상태·차압·센서 구역을 바꾼다. 선택값은 상태에
// 두되 실제 쓰는 id 는 목록에서 파생시킨다 — 베드가 사라지면 첫 베드로 떨어진다.
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useAuth } from "@/lib/auth-context"
import { useT, useAgriT } from "@/lib/i18n-context"
import { getFarms, getAllTanks, getAlerts, getLatestWaterQuality, getWaterQuality, getSensorDevices, getSensorDevicesForTanks, getDeviceSignalsForTanks, getLastReadingTimes, getFieldRiskLatest, resolveAlert, type DeviceSignal } from "@/lib/db"
import { sensorsOnFrom, metricOn, featureOn, type SensorsOn } from "@/lib/sensors-on"
import { AGRI_PARAMS } from "@/lib/agri-params"
import { isTestAccount } from "@/lib/mock-data"
import { cn } from "@/lib/utils"
import { useAutoRefresh } from "@/lib/use-auto-refresh"
import { Button } from "@/components/ui/button"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { NutrientStatusCard } from "@/components/sensors/nutrient-status-card"
import { DeviceCurrentValues } from "@/components/sensors/device-current-values"
import { StatCard } from "@/components/agri/dashboard/stat-card"
import { BedCard } from "@/components/agri/dashboard/bed-card"
import { DpTrendCard } from "@/components/agri/dashboard/dp-trend-card"
import { AnomalyCard } from "@/components/agri/dashboard/anomaly-card"
import { EnvironmentCard } from "@/components/agri/dashboard/environment-card"
import { DliCard } from "@/components/agri/dashboard/dli-card"
import { PowerCard } from "@/components/power/power-card"
import { IrrigationCard } from "@/components/irrigation/irrigation-card"
import { RecentAlerts } from "@/components/agri/dashboard/recent-alerts"
import { agoLabel } from "@/components/agri/dashboard/time-ago"
import { FieldRiskCard } from "@/components/agri/openfield/field-risk-card"
import { isFieldAlert, fieldAlertLabel } from "@/components/agri/openfield/field-alert-label"
import { FieldLinks } from "@/components/agri/openfield/field-links"
import { useNow } from "@/lib/use-now"
import { tankDisplayStatus, tankFreshness, type Freshness, isOfflineAlert } from "@/lib/device-offline"
import { ConnectDeviceCard } from "@/components/sensors/connect-device-card"
import { LayoutDashboard, Building2, Sprout, AlertTriangle, FlaskConical, ArrowRight, ClipboardList, WifiOff } from "lucide-react"
import type { Farm, Tank, Alert, WaterQualityReading, SensorDevice, FieldRiskJudgement } from "@/types"

const isAgri = (x: { farm_type?: string }) => x.farm_type === "agriculture"

/** 베드가 이 수를 넘으면 카드별 최신값 조회를 생략한다(조회 폭주 방지). */
const MAX_LATEST_LOOKUPS = 12
/** 알림 배너에 적는 베드 이름 최대 개수. */
const BANNER_NAMES = 3

interface BaseData {
  farms: Farm[]
  tanks: Tank[]
  alerts: Alert[]
  /** 베드별 최신 측정. 베드가 MAX_LATEST_LOOKUPS 를 넘으면 null(조회 안 함). */
  latest: Record<string, WaterQualityReading | null> | null
  /** 베드별로 장비 [센서 설정]에서 켜 둔 것. 없거나 옛 장비면 null(모두 그린다). */
  sensorsOn: Record<string, SensorsOn>
  /** 이 베드들에 붙은 기기 전부 — 수신 끊김 판정과 기기 연결 안내에 쓴다. null = 모름(조회 실패). */
  devices: DeviceSignal[] | null
  /** 베드별 마지막 기록 시각 — latest 를 읽지 않았을 때(베드가 많을 때)만 채운다.
   *  키 없음 = 모름(lib/db getLastReadingTimes). */
  lastReadingAt: Record<string, string | null>
}

const EMPTY: BaseData = { farms: [], tanks: [], alerts: [], latest: {}, sensorsOn: {}, devices: null, lastReadingAt: {} }

// 테스트 계정은 목데이터가 전부 새우라 농업 화면에서는 빈 상태가 정상이다.
async function loadBase(mock: boolean): Promise<BaseData> {
  if (mock) return EMPTY
  const [f, tk, al] = await Promise.all([getFarms(), getAllTanks(), getAlerts(true)])
  const farms = f.filter(isAgri)
  const tanks = tk.filter(isAgri)
  const alerts = al.filter(a => isAgri(a) && !a.resolved)
  let latest: BaseData["latest"] = null
  let sensorsOn: BaseData["sensorsOn"] = {}
  const ids = tanks.map(t => t.id)
  if (tanks.length <= MAX_LATEST_LOOKUPS) {
    // 센서 설정(sensorsOn)은 기기의 last_payload 를 봐야 해서 여기서는 기기를 통째로 읽는다.
    const [rows, devices] = await Promise.all([
      Promise.all(tanks.map(t => getLatestWaterQuality(t.id).catch(() => null))),
      getSensorDevicesForTanks(ids).catch(() => null),
    ])
    latest = Object.fromEntries(tanks.map((t, i) => [t.id, rows[i]]))
    sensorsOn = Object.fromEntries(tanks.map(t => [t.id, sensorsOnFrom((devices ?? []).filter(d => d.tank_id === t.id))]))
    return { farms, tanks, alerts, latest, sensorsOn, devices, lastReadingAt: {} }
  }
  // 베드가 많으면 베드별 최신값(베드마다 조회 1회)은 읽지 않는다. 그래도 수신 끊김·측정 전·기기
  // 연결 안내는 보여야 하므로 판정에 필요한 것만 가볍게 읽는다(기기 1회 + 마지막 기록 시각 1회).
  const [devices, lastReadingAt] = await Promise.all([
    getDeviceSignalsForTanks(ids).catch(() => null),
    getLastReadingTimes(ids).catch(() => ({} as Record<string, string | null>)),
  ])
  return { farms, tanks, alerts, latest, sensorsOn, devices, lastReadingAt }
}

interface TankDetail {
  wq: WaterQualityReading[]
  devices: SensorDevice[]
  /** 노지 재해위험 판단(risk × horizon 별 최신). 노지 베드가 아니면 조회하지 않는다. */
  fieldRisk: FieldRiskJudgement[]
}

// 노지 판단은 노지 베드에서만 묻는다 — 수경재배 베드는 조회 0회, 화면도 무변(openfield-merge.md 6장).
async function loadTankDetail(tankId: string, isField: boolean): Promise<TankDetail> {
  const [wq, devices, fieldRisk] = await Promise.all([
    getWaterQuality(tankId, 24).catch(() => [] as WaterQualityReading[]),
    getSensorDevices(tankId).catch(() => [] as SensorDevice[]),
    isField ? getFieldRiskLatest(tankId).catch(() => [] as FieldRiskJudgement[]) : Promise.resolve([] as FieldRiskJudgement[]),
  ])
  return { wq, devices, fieldRisk }
}

export function AgriDashboardView() {
  const { user } = useAuth()
  const { t } = useT()
  const { common, dashboard: dd, openfield: of, pairGuide } = useAgriT()
  const ready = !!user
  const mock = isTestAccount(user?.email)
  // "N분 전"·끊김 판정의 기준 시각. 1분마다 올라가 데이터가 안 와도 화면이 다시 그려진다.
  // (아래 `now` 는 카드들이 쓰는 "마지막으로 불러온 시각"이다 — 다른 물음이라 따로 둔다.)
  const nowMs = useNow()

  const [base, setBase] = useState<BaseData>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  // 처음 불러온 시각 — 자동 새로고침(1분 뒤 첫 회)이 돌기 전에도 카드들이 기준 시각을 갖게.
  // 없으면 첫 1분 동안 환경 카드의 6·12시간 단추가 24시간을 그대로 보이고 끊김 표시도 안 뜬다.
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [retry, setRetry] = useState(0)

  const [pickedTankId, setPickedTankId] = useState("")
  // 베드 상세는 **어느 베드 것인지와 함께** 둔다. 베드를 바꾸는 사이에 앞 베드의 불러오기(자동 새로고침
  // 포함)가 늦게 끝나도, 꼬리표가 지금 베드와 다르면 그리지 않는다 — 다른 베드 값이 이 베드 이름으로 보이면 안 된다.
  const [detail, setDetail] = useState<{
    tankId: string; wq: WaterQualityReading[]; devices: SensorDevice[]; fieldRisk: FieldRiskJudgement[]
  } | null>(null)

  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [resolveError, setResolveError] = useState<string | null>(null)

  const { farms, tanks, alerts, latest } = base

  // 고른 베드가 목록에 없으면 첫 베드로 떨어진다. 상태를 고쳐 쓰지 않고 파생시킨다.
  const selectedTankId = useMemo(() => {
    if (!tanks.length) return ""
    return tanks.some(tk => tk.id === pickedTankId) ? pickedTankId : tanks[0].id
  }, [tanks, pickedTankId])
  const selectedTank = tanks.find(tk => tk.id === selectedTankId) ?? null
  const selectedIsField = selectedTank?.tank_type === "노지"
  // 베드가 하나도 없으면 상세 상태에 남은 직전 값을 그리지 않는다.
  const mine = detail && selectedTankId && detail.tankId === selectedTankId ? detail : null
  const visibleWq = mine ? mine.wq : []
  const visibleDevices = mine ? mine.devices : []
  const visibleFieldRisk = mine && selectedIsField ? mine.fieldRisk : []

  useEffect(() => {
    if (!ready) return
    let alive = true
    loadBase(mock)
      .then(d => {
        if (!alive) return
        setBase(d)
        setLoadedAt(new Date())
        setLoading(false)
      })
      .catch(() => {
        if (!alive) return
        setLoadError(true)
        setLoading(false)
      })
    return () => { alive = false }
  }, [ready, mock, retry])

  useEffect(() => {
    if (!selectedTankId || mock) return
    let alive = true
    const tankId = selectedTankId
    loadTankDetail(tankId, selectedIsField).then(({ wq, devices, fieldRisk }) => {
      if (!alive) return
      setDetail({ tankId, wq, devices, fieldRisk })
    })
    return () => { alive = false }
  }, [selectedTankId, selectedIsField, mock])

  // 센서가 1분마다 값을 올리므로 화면도 그 주기로 다시 불러온다. 이미 뜬 화면을
  // 비우지 않도록 loading 은 건드리지 않는다.
  const reload = useCallback(async () => {
    if (mock) return
    const d = await loadBase(mock)
    setBase(d)
    if (selectedTankId) {
      const tankId = selectedTankId
      const { wq, devices, fieldRisk } = await loadTankDetail(tankId, selectedIsField)
      // 그사이 다른 베드를 골랐으면 버린다(위 detail 설명).
      setDetail(prev => (prev && prev.tankId !== tankId) ? prev : { tankId, wq, devices, fieldRisk })
    }
  }, [mock, selectedTankId, selectedIsField])
  const { lastRefreshed } = useAutoRefresh(reload, 60, !loading && !loadError)
  const now = lastRefreshed ?? loadedAt

  const handleResolve = async (id: string) => {
    setResolveError(null)
    setResolvingId(id)
    try {
      await resolveAlert(id)
      setBase(b => ({ ...b, alerts: b.alerts.filter(a => a.id !== id) }))
    } catch {
      setResolveError(dd.resolveFailed)
    } finally {
      setResolvingId(null)
    }
  }

  const header = (
    <AgriPageHeader
      icon={LayoutDashboard}
      title={dd.title}
      subtitle={dd.subtitle}
      actions={
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Button asChild variant="outline" className="min-h-[44px] flex-1 sm:flex-none">
            <Link href="/farm365/record/water-quality">
              <ClipboardList className="w-4 h-4" aria-hidden="true" />
              {dd.actionRecord}
            </Link>
          </Button>
          <Button asChild className="min-h-[44px] flex-1 sm:flex-none bg-brand text-white hover:bg-brand-hover">
            <Link href="/farm365/water-quality">
              {dd.actionNutrient}
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      }
    />
  )

  if (loading) {
    return (
      <div className="space-y-6 animate-fade-in" role="status" aria-label={common.loading}>
        {header}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-24 rounded-xl bg-muted animate-pulse motion-reduce:animate-none" />)}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {[0, 1, 2].map(i => <div key={i} className="h-44 rounded-xl bg-muted animate-pulse motion-reduce:animate-none" />)}
        </div>
        <div className="h-40 rounded-xl bg-muted animate-pulse motion-reduce:animate-none" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriLoadError onRetry={() => { setLoadError(false); setLoading(true); setRetry(n => n + 1) }} />
      </div>
    )
  }

  if (farms.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={Building2} title={common.noFarmsTitle} description={common.noFarmsMsg} ctaLabel={common.registerFarm} ctaHref="/farm365/farms" />
      </div>
    )
  }

  if (tanks.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={Sprout} title={dd.noBedsTitle} description={dd.noBedsMsg} ctaLabel={dd.addBedCta} ctaHref="/farm365/farms" />
      </div>
    )
  }

  // 베드별 수신 상태 — 측정값이 한 번도 없거나 수신이 끊긴 베드는 "정상"으로 세지도 그리지도 않는다
  // (lib/device-offline.ts). 기기 목록을 모르면(조회 실패) 판정하지 않는다.
  const UNKNOWN: Freshness = { state: "unknown", minutes: null, at: null }
  const freshnessOf = (tk: Tank): Freshness => {
    if (!base.devices) return UNKNOWN
    // latest 가 null 이면 베드가 많아 최신값을 읽지 않은 것 — 따로 읽어 둔 마지막 기록 시각을 쓴다
    // (키가 없으면 undefined = 모름).
    const lastAt = latest ? (latest[tk.id]?.recorded_at ?? null) : base.lastReadingAt[tk.id]
    return tankFreshness(lastAt, base.devices.filter(dv => dv.tank_id === tk.id), nowMs)
  }
  const freshById = new Map(tanks.map(tk => [tk.id, freshnessOf(tk)]))
  const shownOf = (tk: Tank) => tankDisplayStatus(tk.status, freshById.get(tk.id)?.state ?? "unknown")
  const counts = {
    ok: tanks.filter(tk => shownOf(tk) === "normal").length,
    warn: tanks.filter(tk => shownOf(tk) === "warning").length,
    danger: tanks.filter(tk => shownOf(tk) === "danger").length,
  }
  const ecDeviations = alerts.filter(a => a.parameter === "EC").length
  const bannerNames = Array.from(new Set(alerts.map(a => a.tank_name).filter(Boolean)))
  const onlyOfflineAlerts = alerts.length > 0 && alerts.every(a => isOfflineAlert(a.parameter))
  // 장비 [센서 설정]에서 꺼 둔 것은 카드째 그리지 않는다(남은 카드가 자리를 채운다).
  const on = sensorsOnFrom(visibleDevices)
  const nutrientOn = featureOn("nutrient", on)
  const dpOn = metricOn("diff_pressure", on)
  // AI 이상감지가 볼 수 있는 수질 항목이 하나라도 켜져 있나 — 다른 카드와 같은 근거(sensors_on).
  // env·power 만 재는 장비가 달린 베드에서는 이 카드도 그려지지 않는다.
  const anomalyOn = AGRI_PARAMS.some(prm => metricOn(prm.key, on))
  const hasNutrient = nutrientOn && visibleDevices.some(dv => dv.active && typeof dv.last_payload?.nut_percent === "number")
  const hasDp = dpOn && visibleWq.some(r => typeof r.diff_pressure === "number")
  // 노지 재해위험 알림은 parameter 가 키("field:frost")라 alertDisplayLabel 이 모른다. 목록에 넘기기
  // 전에 **표시용 사본**의 parameter 만 농가 말로 바꾼다 — alertDisplayLabel 은 모르는 이름을
  // 그대로 돌려주므로 그 말이 이름표가 된다. 원본(처리 id·EC 집계)은 건드리지 않는다.
  const shownAlerts = alerts.map(a => isFieldAlert(a.parameter) ? { ...a, parameter: fieldAlertLabel(a.parameter, of) } : a)

  return (
    <div className="space-y-6 animate-fade-in">
      {header}

      {/* 끊김 알림만 있으면 빨간 배너가 아니라 중립 배너다 — 장비가 꺼진 것은 양액이 나빠진 것이 아니다.
          다른 알림이 하나라도 섞여 있으면 예전 그대로 빨간 배너. */}
      {alerts.length > 0 && onlyOfflineAlerts && (
        <div className="bg-muted border border-border rounded-xl p-4 flex items-start gap-3 flex-wrap sm:flex-nowrap" role="status">
          <WifiOff className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">{dd.offlineBanner.replace("{{n}}", String(bannerNames.length))}</p>
            <p className="text-xs text-muted-foreground mt-0.5 break-words">
              {bannerNames.slice(0, BANNER_NAMES).join(", ")}
              {bannerNames.length > BANNER_NAMES && ` ${dd.alertBannerMore.replace("{{n}}", String(bannerNames.length - BANNER_NAMES))}`}
              {" — "}{dd.offlineBannerHint}
            </p>
          </div>
          <Button asChild size="sm" variant="outline" className="border-border text-foreground hover:bg-accent text-xs min-h-[44px] w-full sm:w-auto">
            <Link href="/farm365/farms">{dd.offlineBannerCta}</Link>
          </Button>
        </div>
      )}
      {alerts.length > 0 && !onlyOfflineAlerts && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 flex items-start gap-3 flex-wrap sm:flex-nowrap" role="alert">
          <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-red-700 dark:text-red-300">{dd.alertBanner.replace("{{count}}", String(alerts.length))}</p>
            <p className="text-xs text-red-600/80 dark:text-red-400/80 mt-0.5 break-words">
              {bannerNames.slice(0, BANNER_NAMES).join(", ")}
              {bannerNames.length > BANNER_NAMES && ` ${dd.alertBannerMore.replace("{{n}}", String(bannerNames.length - BANNER_NAMES))}`}
            </p>
          </div>
          <Button asChild size="sm" variant="outline" className="border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/20 text-xs min-h-[44px] w-full sm:w-auto">
            <Link href="/farm365/water-quality#alerts">{dd.viewAlerts}</Link>
          </Button>
        </div>
      )}

      {/* 기기가 하나도 없는 계정 — 연결 안내. 닫으면 이 브라우저에서 다시 뜨지 않는다. */}
      {base.devices !== null && base.devices.length === 0 && (
        <ConnectDeviceCard mode="agriculture" href="/farm365/farms?pair=1" labels={pairGuide} />
      )}

      {/* 자동갱신 표시 — 돌고 있는지 사람이 알 수 있어야 믿고 볼 수 있다 */}
      {lastRefreshed && (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5" role="status">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          {dd.autoRefresh.replace("{{ago}}", agoLabel(t.time, lastRefreshed.toISOString()))}
        </p>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard icon={Building2} label={dd.statFarms} value={farms.length} sub={dd.statFarmsSub.replace("{{n}}", String(tanks.length))} />
        <StatCard
          icon={Sprout}
          label={dd.statBeds}
          value={tanks.length}
          sub={dd.statBedsSub.replace("{{ok}}", String(counts.ok)).replace("{{warn}}", String(counts.warn)).replace("{{danger}}", String(counts.danger))}
        />
        <StatCard icon={AlertTriangle} label={dd.statAlerts} value={alerts.length} sub={dd.statAlertsSub} iconColor="text-amber-500" iconBg="bg-amber-500/10" />
        {/* checkRecipe 가 parameter:"EC" 를 넣는다(lib/thresholds.ts) → 추가 조회 0회 */}
        <StatCard icon={FlaskConical} label={dd.statEcDeviation} value={ecDeviations} sub={dd.statEcDeviationSub} />
      </div>

      <section aria-label={dd.bedsHeading} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">{dd.bedsHeading}</h2>
          <Link href="/farm365/farms" className="text-xs text-brand-fg font-medium inline-flex items-center gap-1 min-h-[44px] hover:underline">
            {dd.bedDetail} <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {tanks.map(tk => (
            <BedCard
              key={tk.id}
              tank={tk}
              latest={latest ? latest[tk.id] ?? null : undefined}
              sensorsOn={base.sensorsOn[tk.id] ?? null}
              freshness={freshById.get(tk.id)}
              selected={tk.id === selectedTankId}
              onSelect={() => setPickedTankId(tk.id)}
            />
          ))}
        </div>
      </section>

      {/* 노지 재해위험 — 노지 베드이고 판단이 있을 때만. 수경재배 베드에는 아무것도 안 보인다 */}
      {selectedIsField && selectedTank && visibleFieldRisk.length > 0 && (
        <FieldRiskCard judgements={visibleFieldRisk} tankName={selectedTank.name} />
      )}
      {/* 노지 화면(위험 사례 등)으로 가는 링크 — 위 카드와 같은 조건(노지 베드이고 판단이 있을 때)으로
          묻는다. tank_type 은 DB 기본값이 '노지'라, 유형만 보면 OFDF 장비가 없는 베드에도 링크가 뜬다.
          사이드바에는 넣지 않는다 */}
      {selectedIsField && selectedTank && visibleFieldRisk.length > 0 && <FieldLinks tankId={selectedTank.id} />}

      {/* 환경·기상 — 장비가 지그비·기상센서 값을 올린 베드만. 없으면 카드가 그려지지 않는다 */}
      {selectedTank && featureOn("env", on) && <EnvironmentCard readings={visibleWq} tankId={selectedTank.id} tankName={selectedTank.name} now={now} mock={mock} />}

      {/* 일적산광량 — 광량(PPFD) 값이 있는 베드만. 없으면 카드가 그려지지 않는다 */}
      {selectedTank && featureOn("env", on) && <DliCard tankId={selectedTank.id} tankName={selectedTank.name} now={now} mock={mock} />}

      {/* 전력 — 장비가 분전반 회로 값을 올린 베드만. 없으면 카드가 그려지지 않는다 */}
      {selectedTank && featureOn("power", on) && <PowerCard tankId={selectedTank.id} tankName={selectedTank.name} now={now} mock={mock} />}

      {/* 관수 밸브(지그비 밸브 + 유량계) — 장비가 밸브 값을 올린 베드만. 없으면 카드가 그려지지 않는다 */}
      {selectedTank && <IrrigationCard tankId={selectedTank.id} tankName={selectedTank.name} now={now} mock={mock} />}

      {hasNutrient || hasDp ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {hasNutrient && selectedTank && (
            <section className={cn("space-y-2", dpOn ? "lg:col-span-2" : "lg:col-span-3")} aria-label={dd.nutrientHeading.replace("{{name}}", selectedTank.name)}>
              <h2 className="text-sm font-semibold text-foreground">{dd.nutrientHeading.replace("{{name}}", selectedTank.name)}</h2>
              <NutrientStatusCard devices={visibleDevices} tank={selectedTank} />
            </section>
          )}
          {dpOn && (
            <div className={hasNutrient ? "" : "lg:col-span-3"}>
              <DpTrendCard readings={visibleWq} />
            </div>
          )}
        </div>
      ) : (nutrientOn || dpOn) && (
        <AgriEmptyState
          icon={FlaskConical}
          title={common.noData}
          description={dd.noDataCompact}
          ctaLabel={dd.actionRecord}
          ctaHref="/farm365/record/water-quality"
          className="py-8"
        />
      )}

      {/* AI 이상감지 — 선택한 베드의 최근 24시간 측정에서 평소와 다른 움직임을 찾는다.
          시연 계정(mock)은 측정 기록을 불러오지 않으므로 그리지 않는다 — 그대로 두면
          "측정이 쌓이면 분석합니다"만 영구히 보이고, 없는 추세를 지어내는 것은 더 나쁘다. */}
      {selectedTank && !mock && anomalyOn && <AnomalyCard readings={visibleWq} />}

      {/* 센서별 마지막 수신값 — 기기 raw 그대로(수정 없이 import). 센서가 있을 때만 보인다 */}
      <DeviceCurrentValues devices={visibleDevices} />

      <RecentAlerts alerts={shownAlerts} onResolve={handleResolve} resolvingId={resolvingId} error={resolveError} />
    </div>
  )
}
