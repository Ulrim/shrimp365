"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts"
import { getFarms, getAllTanks, getAlerts, getDiagnoses, getWaterQuality, getInventoryItems, getSensorDevices } from "@/lib/db"
import { MOCK_FARMS, MOCK_TANKS, MOCK_ALERTS, MOCK_DIAGNOSES, MOCK_WATER_QUALITY, MOCK_INVENTORY_ITEMS, MOCK_SENSOR_DEVICES, isTestAccount } from "@/lib/mock-data"
import { useAuth } from "@/lib/auth-context"
import { Farm, Tank, Alert, DiagnosisResult, WaterQualityReading, InventoryItem, SensorDevice } from "@/types"
import { DeviceCurrentValues } from "@/components/sensors/device-current-values"
import { PowerCard } from "@/components/power/power-card"
import { IrrigationCard } from "@/components/irrigation/irrigation-card"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Building2, Layers, AlertTriangle, ThermometerSun,
  Droplets, Wind, FlaskConical, ArrowRight,
  CheckCircle2, AlertCircle, XCircle, Activity,
  BookOpen, Bot, Package, WifiOff
} from "lucide-react"
import { formatDateTime } from "@/lib/utils"
import { useT } from "@/lib/i18n-context"
import { useAlertText } from "@/lib/use-alert-text"
import { useAutoRefresh, sinceLabel } from "@/lib/use-auto-refresh"
import { WeatherCard } from "@/components/weather/weather-card"
import { useNow } from "@/lib/use-now"
import { tankDisplayStatus, tankFreshness, isOfflineAlert, type Freshness } from "@/lib/device-offline"
import { loadTankSignals, signalFreshness, hasNoDevices, NO_SIGNALS, type TankSignals } from "@/lib/tank-signals"
import { FreshnessBadge } from "@/components/sensors/freshness-badge"
import { ConnectDeviceCard } from "@/components/sensors/connect-device-card"

/** 이 대시보드는 새우 전용이다(농업은 components/agri/agri-dashboard-view.tsx).
 *  혼합 계정의 수경재배 농장·베드·알림은 여기서 걸러 낸다. 값이 없으면 새우로 본다. */
const isShrimp = (x: { farm_type?: "shrimp" | "agriculture" | null }) => (x.farm_type ?? "shrimp") !== "agriculture"

function StatCard({ icon, label, value, sub, color, iconBg }: { icon: React.ReactNode; label: string; value: string | number; sub?: string; color: string; iconBg: string }) {
  // iconBg 는 정적 Tailwind 클래스로 받는다. 예전엔 color 문자열을 치환해
  // 배경을 만들었는데, '-500' 색은 치환이 안 먹어 아이콘이 같은 색 배경에
  // 묻혀 안 보였다(그리고 런타임 생성 클래스는 JIT 가 못 잡는다).
  return (
    <Card className="bg-muted border-border min-w-0 overflow-hidden">
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm text-muted-foreground mb-1 truncate">{label}</p>
            <p className={`text-2xl sm:text-3xl font-bold ${color}`}>{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-1 truncate">{sub}</p>}
          </div>
          <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>
            {icon}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export function DashboardView() {
  const { user } = useAuth()
  const router = useRouter()
  const { t, locale } = useT()
  const { alertText } = useAlertText()
  // 계정의 전체 농장·수조. 화면에 쓰는 것은 아래에서 새우 몫만 걸러 낸다.
  const [allFarms, setAllFarms] = useState<Farm[]>([])
  const [allTanks, setAllTanks] = useState<Tank[]>([])
  const [allAlerts, setAllAlerts] = useState<Alert[]>([])
  const [diagnoses, setDiagnoses] = useState<DiagnosisResult[]>([])
  const [wqData, setWqData]         = useState<WaterQualityReading[]>([])
  // 사용자가 고른 수조. 실제로 쓰는 값은 아래 selectedTankId 로, 목록에서
  // 파생시킨다 — 고른 수조가 목록에서 빠지면(삭제·유형 변경) 첫 수조로 돌아간다.
  const [pickedTankId, setPickedTankId] = useState<string>("")
  // 선택한 수조의 센서(기기)들 — 센서별 마지막 수신값 요약에 쓴다.
  const [tankDevices, setTankDevices] = useState<SensorDevice[]>([])
  const [lowStockItems, setLowStockItems]   = useState<InventoryItem[]>([])
  const [loading, setLoading]       = useState(true)
  // 수조별 수신 신호(기기·마지막 기록 시각) — "측정 전"·"수신 끊김"을 가리고 기기 연결 안내를 띄운다.
  const [signals, setSignals] = useState<TankSignals>(NO_SIGNALS)
  // "N분 전"·끊김 판정의 기준 시각. 1분마다 올라가 데이터가 안 와도 화면이 다시 그려진다.
  const now = useNow()
  const isDemo = isTestAccount(user?.email)

  // 혼합 계정(양식장+수경재배)에서 안 거르면 새우 대시보드에서 수경재배 베드를
  // 골라 새우 기준으로 판정하게 되고(염도 0·22 ℃ 로 통째로 빨개진다), 농장 수·
  // 수조 수도 남의 것까지 세게 된다.
  const farms = useMemo(() => allFarms.filter(isShrimp), [allFarms])
  const tanks = useMemo(() => allTanks.filter(isShrimp), [allTanks])
  // 알림도 같이 거른다. 안 거르면 빨간 배너와 "오늘의 알림" 개수가 이 화면에서는
  // 고를 수도 없는 베드를 지목한다. farm_type 은 알림이 조인으로 들고 온다(getAlerts).
  const alerts = useMemo(() => allAlerts.filter(isShrimp), [allAlerts])

  // 고른 수조가 이 화면 목록에 없으면 첫 수조로 떨어진다. 상태를 고쳐 쓰지
  // 않고 파생시킨다 — 효과 안에서 setState 하면 렌더가 한 번 더 돈다.
  const selectedTankId = useMemo(() => {
    if (!tanks.length) return ""
    return tanks.some(tk => tk.id === pickedTankId) ? pickedTankId : tanks[0].id
  }, [tanks, pickedTankId])

  // 새우 수조가 하나도 없으면(selectedTankId === "") 측정값·기기 로더가 아예 돌지
  // 않는다 — 상태에 남은 값을 그대로 그리지 않도록 파생으로 비운다. 대시보드는
  // 수조 말고도 농장·알림·재고를 그리므로 화면을 통째로 비울 수 없고, 효과 안에서
  // setState 하면 렌더가 한 번 더 돈다.
  //
  // 수조가 있으면 값이 그대로 지나가므로 기존 동작은 바뀌지 않는다.
  const visibleWq = selectedTankId ? wqData : []
  const visibleDevices = selectedTankId ? tankDevices : []

  // 수신 신호는 수조 목록이 바뀔 때(첫 로딩·1분 자동갱신)마다 다시 읽는다. 데모 계정은 고정
  // 데이터라 읽지 않는다(모름 → 예전처럼 그린다). 실패해도 던지지 않는다(loadTankSignals).
  useEffect(() => {
    if (isDemo || tanks.length === 0) return
    let alive = true
    loadTankSignals(tanks.map(tk => tk.id)).then(sig => { if (alive) setSignals(sig) })
    return () => { alive = false }
  }, [tanks, isDemo])

  const TANK_STATUS_META = {
    active:   { label: t.dashboard.normal,  color: "text-emerald-500", bg: "bg-emerald-500/10 border-emerald-500/20", dot: "bg-emerald-400" },
    warning:  { label: t.dashboard.warning, color: "text-amber-500",   bg: "bg-amber-500/10 border-amber-500/20",   dot: "bg-amber-400" },
    danger:   { label: t.dashboard.danger,  color: "text-red-500",     bg: "bg-red-500/10 border-red-500/20",       dot: "bg-red-400" },
    inactive: { label: t.dashboard.normal,  color: "text-muted-foreground",   bg: "bg-muted/50 border-border",             dot: "bg-muted-foreground/40" },
  }

  const ALERT_ICONS = {
    danger:  <XCircle className="w-4 h-4 text-red-500" />,
    warning: <AlertCircle className="w-4 h-4 text-amber-500" />,
    info:    <CheckCircle2 className="w-4 h-4 text-ocean-500" />,
  }

  // 센서가 1분마다 값을 올리므로 화면도 그 주기로 다시 불러온다.
  // 첫 로딩과 같은 일을 하되, 이미 뜬 화면을 비우지 않도록 loading 은 건드리지 않는다.
  const reload = useCallback(async () => {
    if (isTestAccount(user?.email)) return   // 데모 계정은 고정 데이터
    const [f, tk, a, d, inv] = await Promise.all([
      getFarms(), getAllTanks(), getAlerts(true), getDiagnoses(), getInventoryItems()
    ])
    setAllFarms(f)
    setAllTanks(tk)
    setAllAlerts(a.filter(x => !x.resolved))
    setDiagnoses(d)
    setLowStockItems(inv.filter(i => i.reorder_level > 0 && i.current_stock <= i.reorder_level))
    if (selectedTankId) {
      setWqData(await getWaterQuality(selectedTankId, 24))
      try { setTankDevices(await getSensorDevices(selectedTankId)) } catch { }
    }
  }, [user?.email, selectedTankId])

  const { lastRefreshed } = useAutoRefresh(reload, 60, !loading)

  useEffect(() => {
    async function load() {
      const mock = isTestAccount(user?.email)
      if (mock) {
        setAllFarms(MOCK_FARMS)
        setAllTanks(MOCK_TANKS)
        setAllAlerts(MOCK_ALERTS.filter(x => !x.resolved))
        setDiagnoses(MOCK_DIAGNOSES)
        setLowStockItems(MOCK_INVENTORY_ITEMS.filter(i => i.reorder_level > 0 && i.current_stock <= i.reorder_level))
        setPickedTankId("tank-1")
        setWqData(MOCK_WATER_QUALITY["tank-1"] || [])
        setLoading(false)
        return
      }
      try {
        const [f, tk, a, d, inv] = await Promise.all([
          getFarms(), getAllTanks(), getAlerts(true), getDiagnoses(), getInventoryItems()
        ])
        setAllFarms(f)
        setAllTanks(tk)
        setAllAlerts(a.filter(x => !x.resolved))
        setDiagnoses(d)
        setLowStockItems(inv.filter(i => i.reorder_level > 0 && i.current_stock <= i.reorder_level))

        // 첫 수조도 새우 몫에서 고른다 — 수경재배 베드를 골라 두면 아래
        // 보정 효과가 다시 고르면서 24시간 측정 조회가 한 번 헛돈다.
        const firstTank = tk.find(isShrimp) ?? null
        if (firstTank) {
          setPickedTankId(firstTank.id)
          const wq = await getWaterQuality(firstTank.id, 24)
          setWqData(wq)
          // 첫 수조의 기기도 여기서 읽는다. 아래 수조 변경 효과는 로딩 중에는 건너뛰고 수조가
          // 바뀔 때만 다시 돌아, 첫 화면에서는 1분 뒤 자동갱신 전까지 센서별 현재값이 비어 있었다.
          try { setTankDevices(await getSensorDevices(firstTank.id)) } catch { }
        }

        if (!f.length) router.replace("/onboarding")
      } catch { } finally {
        setLoading(false)
      }
    }
    load()
  }, [user, router])

  useEffect(() => {
    if (!selectedTankId || loading) return
    const mock = isTestAccount(user?.email)
    if (mock) {
      setWqData(MOCK_WATER_QUALITY[selectedTankId] || [])
      setTankDevices(MOCK_SENSOR_DEVICES.filter(d => d.tank_id === selectedTankId))
      return
    }
    async function reloadWq() {
      try {
        const wq = await getWaterQuality(selectedTankId, 24)
        setWqData(wq)
      } catch { }
      try { setTankDevices(await getSensorDevices(selectedTankId)) } catch { setTankDevices([]) }
    }
    reloadWq()
  }, [selectedTankId])

  // 수조를 어느 칸에 셀지 — 측정값이 한 번도 없거나 수신이 끊긴 수조는 "정상"에 세지 않는다
  // (lib/device-offline.ts). 방금 만든 수조가 초록 "정상"으로 뜨던 문제를 막는다.
  const shownStatus = new Map(tanks.map(tk => [tk.id, tankDisplayStatus(tk.status, signalFreshness(signals, tk.id, now).state)]))
  const countShown = (s: string) => tanks.filter(tk => shownStatus.get(tk.id) === s).length
  const statusCounts = {
    active:  countShown("normal"),
    warning: countShown("warning"),
    danger:  countShown("danger"),
  }

  const localeStr = locale === "ko" ? "ko-KR" : locale === "vi" ? "vi-VN" : locale === "id" ? "id-ID" : "en-US"

  const chartData = visibleWq
    .filter((_, i) => i % 4 === 0)
    .slice(-24)
    .map(r => ({
      time: new Date(r.recorded_at).toLocaleTimeString(localeStr, { hour: "2-digit", minute: "2-digit" }),
      [t.waterQuality.temperature]: +r.temperature.toFixed(1),
      DO:   +r.do_level.toFixed(1),
      pH:   +r.ph.toFixed(2),
    }))

  const latestWq = visibleWq[visibleWq.length - 1]
  // 선택한 수조의 값이 "지금 값"인가. 그래프는 24시간 창이라 그 안에 기록이 없으면 latestWq 가
  // 비므로, 그때는 수조별 마지막 기록 시각(signals)으로 "측정 전"과 "마지막 기록 N일 전"을 가린다.
  const UNKNOWN: Freshness = { state: "unknown", minutes: null, at: null }
  // 기기는 수조 목록과 같은 묶음(signals)에서 읽는다 — 오른쪽 수조 목록의 표시와 어긋나지 않게.
  // 아직 못 읽었으면(null) 판정하지 않는다: 기기를 모르는 채 "마지막 기록 N분 전"이라고 적으면
  // 끊긴 수조가 수기 기록 수조처럼 보인다.
  const selectedFreshness: Freshness = !selectedTankId || isDemo || !signals.devices ? UNKNOWN
    : tankFreshness(
        latestWq?.recorded_at ?? signals.lastReadingAt[selectedTankId],
        signals.devices.filter(d => d.tank_id === selectedTankId),
        now,
      )
  const stale = selectedFreshness.state === "offline"

  // 최상단 배너 — 끊김 알림만 있는가, 그렇다면 어느 수조들인가(같은 수조의 알림이 여럿이어도 한 번).
  const onlyOfflineAlerts = alerts.length > 0 && alerts.every(a => isOfflineAlert(a.parameter))
  const offlineTankNames = Array.from(new Set(alerts.filter(a => isOfflineAlert(a.parameter)).map(a => a.tank_name).filter(Boolean)))

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64" role="status" aria-label={t.common.loading}>
        <div className="w-8 h-8 border-4 border-ocean-500 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Alert Banner — 끊김 알림만 있으면 빨간 "즉시 대응" 배너가 아니라 중립 배너다. 장비가 꺼진 것은
          수질이 나빠진 것이 아니다. 수질 알림이 하나라도 섞여 있으면 예전 그대로 빨간 배너. */}
      {alerts.length > 0 && onlyOfflineAlerts && (
        <div className="bg-muted border border-border rounded-xl p-4 flex items-start gap-3" role="status">
          <WifiOff className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground">{t.freshness.bannerTitle.replace("{{n}}", String(offlineTankNames.length))}</p>
            <p className="text-xs text-muted-foreground mt-0.5 break-words">
              {offlineTankNames.join(", ")} — {t.freshness.bannerHint}
            </p>
          </div>
          {/* [전체 보기](/water-quality) 대신 기기가 있는 곳으로 — 실계정의 수질 화면 알림 이력은 비어 있다. */}
          <Link href="/farms" className="shrink-0">
            <Button size="sm" variant="outline" className="border-border text-foreground hover:bg-accent text-xs h-8 min-h-[44px]">
              {t.freshness.bannerCta}
            </Button>
          </Link>
        </div>
      )}
      {alerts.length > 0 && !onlyOfflineAlerts && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 flex items-start gap-3" role="alert" aria-label={`${t.a11y.unresolvedAlerts} ${alerts.length}${t.a11y.unitCase}`}>
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1">
            <p className="text-sm font-medium text-red-700">{alerts.length} {t.dashboard.alertsToday}</p>
            <p className="text-xs text-red-600/80 mt-0.5">
              {alerts.map(a => a.tank_name).join(", ")} — {t.dashboard.alertsNone}
            </p>
          </div>
          <Link href="/water-quality" className="shrink-0">
            <Button size="sm" variant="outline" aria-label={t.dashboard.viewAllAlerts} className="border-red-500/40 text-red-700 hover:bg-red-500/20 text-xs h-8 min-h-[44px]">
              {t.dashboard.viewAllAlerts}
            </Button>
          </Link>
        </div>
      )}

      {/* Low Stock Warning */}
      {lowStockItems.length > 0 && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex items-start gap-3" role="alert" aria-label={`${t.inventory.lowStockItems} ${lowStockItems.length}${t.common.unit.pcs}`}>
          <Package className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1">
            <p className="text-sm font-medium text-amber-700">{t.inventory.lowStockItems} {lowStockItems.length}{t.common.unit.pcs}</p>
            <p className="text-xs text-amber-600/80 mt-0.5">
              {lowStockItems.slice(0, 3).map(i => i.name).join(", ")}
              {lowStockItems.length > 3 ? ` +${lowStockItems.length - 3}` : ""}
            </p>
          </div>
          <Link href="/inventory" className="shrink-0">
            <Button size="sm" variant="outline" aria-label={t.a11y.goToInventory} className="border-amber-500/40 text-amber-700 hover:bg-amber-500/20 text-xs h-8 min-h-[44px]">
              {t.nav.inventory}
            </Button>
          </Link>
        </div>
      )}

      {/* 기기가 하나도 없는 계정 — 연결 안내. 닫으면 이 브라우저에서 다시 뜨지 않는다. */}
      {hasNoDevices(signals, tanks.length) && (
        <ConnectDeviceCard mode="shrimp" href="/farms?pair=1" labels={t.pairGuide} />
      )}

      {/* Quick Actions */}
      <div>
        <p className="text-xs text-muted-foreground mb-3 font-medium">{t.dashboard.quickActions}</p>
        <div className="overflow-x-auto -mx-1 px-1">
          <div className="flex gap-3 pb-1 min-w-max sm:min-w-0 sm:grid sm:grid-cols-4">
            {[
              { href: "/water-quality", icon: <Droplets className="w-5 h-5 text-ocean-500" />, bg: "bg-ocean-500/20", label: t.dashboard.addWaterQuality },
              { href: "/journal",       icon: <BookOpen  className="w-5 h-5 text-teal-500"  />, bg: "bg-teal-500/20",  label: t.nav.journal },
              { href: "/ai-advisor",    icon: <Bot       className="w-5 h-5 text-purple-400"/>, bg: "bg-purple-500/20",label: t.nav.aiAdvisor },
              { href: "/inventory",     icon: <Package   className="w-5 h-5 text-amber-500" />, bg: "bg-amber-500/20", label: t.nav.inventory },
            ].map(item => (
              <Link key={item.href} href={item.href} aria-label={item.label}>
                <div className="flex flex-col items-center gap-2 p-4 rounded-xl bg-muted border border-border hover:border-ocean-500/30 hover:bg-ocean-500/5 transition-all cursor-pointer w-32 sm:w-auto min-h-[44px]">
                  <div className={`w-10 h-10 rounded-xl ${item.bg} flex items-center justify-center`} aria-hidden="true">{item.icon}</div>
                  <span className="text-xs text-foreground/80 text-center font-medium">{item.label}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* 자동갱신 표시 — 돌고 있는지 사람이 알 수 있어야 믿고 볼 수 있다 */}
      {lastRefreshed && (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          1분마다 자동갱신 · 마지막 {sinceLabel(lastRefreshed)}
        </p>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={<Building2 className="w-5 h-5 text-ocean-500" />} label={t.dashboard.activeFarms} value={farms.length} sub={`${t.common.total} ${tanks.length}`} color="text-ocean-500" iconBg="bg-ocean-500/20" />
        <StatCard icon={<Layers className="w-5 h-5 text-teal-500" />} label={t.dashboard.activeTanks} value={statusCounts.active} sub={`${t.dashboard.warning} ${statusCounts.warning} / ${t.dashboard.danger} ${statusCounts.danger}`} color="text-teal-500" iconBg="bg-teal-500/20" />
        <StatCard icon={<AlertTriangle className="w-5 h-5 text-amber-500" />} label={t.dashboard.alertsToday} value={alerts.length} sub={onlyOfflineAlerts ? t.freshness.offline : t.dashboard.alertsNone} color="text-amber-500" iconBg="bg-amber-500/20" />
        <StatCard icon={<FlaskConical className="w-5 h-5 text-purple-400" />} label={t.dashboard.positiveTests} value={diagnoses[0]?.test_type || "—"} sub={diagnoses[0] ? `${diagnoses[0].tank_name} · ${diagnoses[0].result}` : t.dashboard.noJournal} color="text-purple-400" iconBg="bg-purple-500/20" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Main Chart */}
        <div className="xl:col-span-2">
          <Card className="bg-card border-border h-full">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={selectedTankId}
                    onChange={e => setPickedTankId(e.target.value)}
                    aria-label={t.reports.selectTank}
                    className="bg-muted border border-border rounded-lg px-2 py-1 text-foreground text-sm focus:outline-none focus:border-ocean-500 max-w-[180px] sm:max-w-none"
                  >
                    {tanks.map(tk => <option key={tk.id} value={tk.id}>{tk.name}</option>)}
                  </select>
                  <span className="text-muted-foreground text-xs">({t.waterQuality?.period24h ?? "24h"})</span>
                </div>
                <Link href="/water-quality" aria-label={t.a11y.viewAllWaterQuality} className="text-xs text-ocean-500 hover:text-ocean-600 flex items-center gap-1">
                  {t.dashboard.viewAll} <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              {chartData.length > 0 ? (
                <div role="img" aria-label={t.a11y.wqChart}>
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="time" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} tickLine={false} axisLine={false} interval={5} />
                    <YAxis tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} tickLine={false} axisLine={false} width={35} />
                    <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "12px" }} labelStyle={{ color: "hsl(var(--muted-foreground))" }} />
                    <Legend wrapperStyle={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }} />
                    <Line type="monotone" dataKey={t.waterQuality.temperature} stroke="#0ea5e9" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="DO"   stroke="#14b8a6" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="pH"   stroke="#a78bfa" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[220px] flex flex-col items-center justify-center gap-2 text-muted-foreground text-sm" role="status" aria-label={t.waterQuality.noData}>
                  <Droplets className="w-8 h-8 text-muted-foreground/30" aria-hidden="true" />
                  {t.dashboard.noFarmsMsg}
                  {/* 최근 24시간에 값이 없는 이유 — 측정 전인지, 끊겼는지, 마지막 기록이 언제인지. */}
                  <FreshnessBadge freshness={selectedFreshness} />
                </div>
              )}

              {latestWq && (
                <div className="mt-4">
                  {/* 이 값이 언제 값인가 — 측정 시각 없이 초록으로 남으면 몇 시간 전 값을 지금 값으로 읽는다. */}
                  <div className="flex justify-end mb-2 min-h-[20px]">
                    <FreshnessBadge freshness={selectedFreshness} />
                  </div>
                  <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 ${stale ? "opacity-70" : ""}`}>
                  {[
                    { label: t.waterQuality.temperature, value: latestWq.temperature.toFixed(1), unit: "°C", icon: <ThermometerSun className="w-4 h-4" />, ok: latestWq.temperature >= 25 && latestWq.temperature <= 32 },
                    { label: t.waterQuality.do_,         value: latestWq.do_level.toFixed(1),    unit: "mg/L", icon: <Wind className="w-4 h-4" />,           ok: latestWq.do_level >= 5 },
                    { label: t.waterQuality.ph,          value: latestWq.ph.toFixed(2),          unit: "",     icon: <Droplets className="w-4 h-4" />,         ok: latestWq.ph >= 7.5 && latestWq.ph <= 8.5 },
                  ].map(item => {
                    // 수신이 끊긴 값은 초록(정상)으로 그리지 않는다 — 회색. 범위를 벗어났던 값은 빨강을 남긴다
                    // (끊기기 직전의 위험 신호를 지우면 안 된다).
                    const tone = !item.ok ? "bad" : stale ? "stale" : "ok"
                    const box = tone === "bad" ? "bg-red-500/5 border-red-500/20" : tone === "stale" ? "bg-muted/50 border-border" : "bg-emerald-500/5 border-emerald-500/20"
                    const text = tone === "bad" ? "text-red-500" : tone === "stale" ? "text-muted-foreground" : "text-emerald-500"
                    return (
                    <div key={item.label} className={`flex items-center gap-2 p-3 rounded-xl border ${box}`}>
                      <span className={text}>{item.icon}</span>
                      <div>
                        <p className="text-xs text-muted-foreground">{item.label}</p>
                        <p className={`text-sm font-bold ${text}`}>{item.value}{item.unit}</p>
                      </div>
                    </div>
                    )
                  })}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right panel */}
        <div className="space-y-4">
          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-foreground text-base">{t.dashboard.activeTanks}</CardTitle>
                <Link href="/farms" aria-label={t.a11y.viewAllTanks} className="text-xs text-ocean-500 hover:text-ocean-600 flex items-center gap-1">{t.dashboard.viewAll} <ArrowRight className="w-3 h-3" aria-hidden="true" /></Link>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {tanks.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">{t.dashboard.noFarmsTitle}</p>
              ) : tanks.slice(0, 6).map(tank => {
                // 측정 전·수신 끊김은 "정상"이 아니다 — 중립색, 깜빡이지 않는다.
                const shown = shownStatus.get(tank.id)
                const neutral = shown === "pending" || shown === "offline"
                const meta = neutral
                  ? { ...TANK_STATUS_META.inactive, label: shown === "pending" ? t.freshness.pending : t.freshness.offline }
                  : TANK_STATUS_META[tank.status] || TANK_STATUS_META.inactive
                return (
                  <div key={tank.id} className={`flex items-center justify-between p-3 rounded-xl border ${meta.bg}`}>
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${meta.dot} ${tank.status !== "active" && !neutral ? "animate-pulse" : ""}`} />
                      <div>
                        <p className="text-sm font-medium text-foreground">{tank.name}</p>
                        <p className="text-xs text-muted-foreground">{tank.cycle_day}</p>
                      </div>
                    </div>
                    <span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span>
                  </div>
                )
              })}
            </CardContent>
          </Card>

          <WeatherCard
            latitude={farms[0]?.latitude ?? null}
            longitude={farms[0]?.longitude ?? null}
            farmName={farms[0]?.name}
          />

          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <CardTitle className="text-foreground text-base flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-500" /> {t.dashboard.recentAlerts}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {alerts.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">{t.dashboard.noAlerts}</p>
              ) : alerts.slice(0, 3).map(alert => (
                <div key={alert.id} className={`flex items-start gap-2.5 p-3 rounded-xl border ${
                  // 수신 끊김은 수질 경보가 아니다 — 회색으로 구별한다.
                  isOfflineAlert(alert.parameter) ? "bg-muted/50 border-border"
                    : alert.type === "danger" ? "bg-red-500/5 border-red-500/20" : "bg-amber-500/5 border-amber-500/20"
                }`}>
                  {isOfflineAlert(alert.parameter)
                    ? <WifiOff className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    : ALERT_ICONS[alert.type]}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground font-medium truncate">{alert.tank_name}</p>
                    <p className="text-xs text-muted-foreground truncate">{alertText(alert)}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{formatDateTime(alert.created_at)}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 선택한 수조의 센서별 마지막 수신값 — 센서가 있을 때만 보인다 */}
      <DeviceCurrentValues devices={visibleDevices} />

      {/* 분전반 전력 — 장비가 회로 값을 올린 수조만. 없으면 카드가 그려지지 않는다 */}
      {selectedTankId && (
        <PowerCard tankId={selectedTankId} tankName={tanks.find(tk => tk.id === selectedTankId)?.name ?? ""}
          now={lastRefreshed} mock={isTestAccount(user?.email)} />
      )}
      {/* 관수 밸브(지그비 밸브 + 유량계) — 장비가 밸브 값을 올린 수조만 */}
      {selectedTankId && (
        <IrrigationCard tankId={selectedTankId} tankName={tanks.find(tk => tk.id === selectedTankId)?.name ?? ""}
          now={lastRefreshed} mock={isTestAccount(user?.email)} />
      )}

      {/* Diagnoses table */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-foreground text-base">{t.dashboard.recentJournal}</CardTitle>
            <Link href="/diagnosis" aria-label={t.a11y.viewAllDiagnoses} className="text-xs text-ocean-500 hover:text-ocean-600 flex items-center gap-1">{t.dashboard.viewAll} <ArrowRight className="w-3 h-3" aria-hidden="true" /></Link>
          </div>
        </CardHeader>
        <CardContent>
          {diagnoses.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">{t.dashboard.noJournal}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-sm">
                <thead>
                  <tr className="text-muted-foreground text-xs border-b border-border">
                    <th className="text-left pb-2 font-medium">{t.diagnosis.tank}</th>
                    <th className="text-left pb-2 font-medium">{t.diagnosis.testType}</th>
                    <th className="text-left pb-2 font-medium">{t.diagnosis.result}</th>
                    <th className="text-right pb-2 font-medium">{t.diagnosis.resultPositive}</th>
                    <th className="text-right pb-2 font-medium">{t.common.status}</th>
                    <th className="text-right pb-2 font-medium">{t.diagnosis.testedAt}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {diagnoses.slice(0, 5).map(d => (
                    <tr key={d.id} className="hover:bg-accent">
                      <td className="py-3 text-foreground font-medium">{d.tank_name}</td>
                      <td className="py-3 text-foreground/80">{d.test_type}</td>
                      <td className="py-3"><Badge variant={d.result === t.diagnosis.resultPositive ? "danger" : d.result === t.diagnosis.resultSuspected ? "warning" : "success"}>{d.result}</Badge></td>
                      <td className="py-3 text-right text-foreground/80">{d.vibrio_count.toLocaleString()} CFU/mL</td>
                      <td className="py-3 text-right">
                        <Badge variant={d.risk_level === "high" || d.risk_level === "critical" ? "danger" : d.risk_level === "medium" ? "warning" : "success"}>
                          {d.risk_level === "low" ? t.reports.normalDays : d.risk_level === "medium" ? t.reports.warningDays : d.risk_level === "high" ? t.reports.dangerDays : t.diagnosis.urgentAction}
                        </Badge>
                      </td>
                      <td className="py-3 text-right text-muted-foreground text-xs">{formatDateTime(d.tested_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
