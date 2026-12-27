"use client"

// 수요 예측 `/farm365/forecast`.
//
// 위에서 아래로: 품목 고르기·추가 → (a) 요약 → (b) 실적·예측 차트 → (c) 요인 + (f) 데이터 상태
// → (d) 주별 과부족 → (e) 외부 지표. 자료는 /api/agri/**(쿠키 세션, RLS)에서 받고, 농장·베드
// 목록만 lib/db 로 읽어 `farm_type === "agriculture"` 로 거른다.
//
// 열람자(canWrite=false)는 같은 화면을 읽기 전용으로 본다 — 고치기·올리기·다시 계산 단추가 없다.
// 503 + setup 은 DB 마이그레이션 전이다 — 고장이 아니라 "준비 필요"로 보여 준다.
import { useCallback, useEffect, useState } from "react"
import { Building2, Pencil, Plus, Settings2, TrendingUp, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { useAuth } from "@/lib/auth-context"
import { useAgriT, useT } from "@/lib/i18n-context"
import { getAllTanks, getFarms } from "@/lib/db"
import type { Farm, Tank } from "@/types"
import { AgriApiError, agriApi, errorText, type Product, type ProductView } from "./forecast-api"
import { ForecastChart } from "./forecast-chart"
import { DataStatusCard, DriversCard, GapCard, SummaryCard } from "./forecast-sections"
import { IndicatorPanel } from "./indicator-panel"
import { ProductDialog } from "./product-dialog"

const isAgri = (x: { farm_type?: string }) => x.farm_type === "agriculture"

interface Base {
  farms: Farm[]
  tanks: Tank[]
  products: Product[]
}

type BaseState = { status: "loading" } | { status: "setup" } | { status: "error" } | { status: "ready"; data: Base }
/** 선택한 품목의 예측. id 가 지금 선택과 다르면 "불러오는 중"으로 본다 — 다시 불러올 때(재계산 뒤)는
 *  새 응답이 올 때까지 이전 화면을 그대로 둔다. */
type ViewState = { status: "error"; id: string; setup: boolean } | { status: "ready"; id: string; data: ProductView }

/** 홈 카드 등에서 ?product=<id> 로 들어오면 그 품목을 먼저 보여 준다. */
function productFromUrl(): string | null {
  if (typeof window === "undefined") return null
  return new URLSearchParams(window.location.search).get("product")
}

export function AgriForecastView() {
  const { forecast: f, common } = useAgriT()
  const { locale } = useT()
  const { user } = useAuth()

  const [base, setBase] = useState<BaseState>({ status: "loading" })
  const [baseRetry, setBaseRetry] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<ViewState | null>(null)
  const [viewRetry, setViewRetry] = useState(0)
  const [recomputing, setRecomputing] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [dialog, setDialog] = useState<{ product: Product | null } | null>(null)

  const flash = useCallback((text: string, error = false) => {
    setNotice({ text, error })
    setTimeout(() => setNotice(cur => (cur?.text === text ? null : cur)), 4000)
  }, [])

  // 농장·베드·품목
  useEffect(() => {
    let alive = true
    Promise.all([getFarms(), getAllTanks(), agriApi<{ products: Product[] }>("/products")])
      .then(([farms, tanks, res]) => {
        if (!alive) return
        const agriFarms = farms.filter(isAgri)
        const farmIds = new Set(agriFarms.map(fm => fm.id))
        const products = res.products.filter(p => farmIds.has(p.farm_id))
        setBase({ status: "ready", data: { farms: agriFarms, tanks: tanks.filter(isAgri), products } })
        setSelected(cur => {
          if (cur && products.some(p => p.id === cur)) return cur
          const wanted = productFromUrl()
          const active = products.filter(p => p.active)
          return (wanted && products.some(p => p.id === wanted) ? wanted : (active[0] ?? products[0])?.id) ?? null
        })
      })
      .catch(e => {
        if (!alive) return
        setBase({ status: e instanceof AgriApiError && e.setup ? "setup" : "error" })
      })
    return () => { alive = false }
  }, [baseRetry])

  // 선택한 품목의 예측
  useEffect(() => {
    if (!selected) return
    let alive = true
    const id = selected
    agriApi<ProductView>(`/forecast?productId=${encodeURIComponent(id)}`)
      .then(data => { if (alive) setView({ status: "ready", id, data }) })
      .catch(e => { if (alive) setView({ status: "error", id, setup: e instanceof AgriApiError && e.setup }) })
    return () => { alive = false }
  }, [selected, viewRetry])

  async function recompute() {
    if (!selected) return
    setRecomputing(true)
    try {
      await agriApi("/forecast/run", { method: "POST", json: { product_id: selected } })
      flash(f.recomputeDone)
      setViewRetry(n => n + 1)
    } catch (e) {
      flash(errorText(e, f), true)
    } finally {
      setRecomputing(false)
    }
  }

  const ownedFarms = base.status === "ready" ? base.data.farms.filter(fm => fm.user_id === user?.id) : []
  const canAdd = ownedFarms.length > 0
  const products = base.status === "ready" ? base.data.products : []
  const current = products.find(p => p.id === selected) ?? null
  const canEditCurrent = !!current && ownedFarms.some(fm => fm.id === current.farm_id)

  const header = (
    <AgriPageHeader
      icon={TrendingUp}
      title={f.title}
      subtitle={f.subtitle}
      actions={canAdd && base.status === "ready" ? (
        <Button size="sm" onClick={() => setDialog({ product: null })}
          className="min-h-[44px] gap-2 bg-brand hover:bg-brand-hover text-white">
          <Plus className="w-4 h-4" aria-hidden="true" />{f.addProduct}
        </Button>
      ) : undefined}
    />
  )

  const dialogEl = base.status === "ready" && (
    <ProductDialog
      open={!!dialog}
      product={dialog?.product ?? null}
      farms={ownedFarms}
      tanks={base.data.tanks}
      f={f}
      onClose={() => setDialog(null)}
      onSaved={p => {
        setDialog(null)
        setBase(prev => prev.status === "ready"
          ? { status: "ready", data: { ...prev.data, products: prev.data.products.some(x => x.id === p.id)
              ? prev.data.products.map(x => (x.id === p.id ? p : x))
              : [...prev.data.products, p] } }
          : prev)
        setSelected(p.id)
        setViewRetry(n => n + 1)
        flash(f.productSaved)
      }}
      onDeleted={id => {
        setDialog(null)
        const rest = base.data.products.filter(x => x.id !== id)
        setBase({ status: "ready", data: { ...base.data, products: rest } })
        setSelected(rest[0]?.id ?? null)
        setView(null)
        flash(f.productDeleted)
      }}
    />
  )

  // ── 페이지 수준 상태 ──
  if (base.status === "loading") {
    return (
      <div className="space-y-6 animate-fade-in" role="status" aria-busy="true" aria-label={f.loadingAria}>
        {header}
        <div className="h-14 rounded-xl bg-muted animate-pulse" />
        <div className="h-48 rounded-xl bg-muted animate-pulse" />
        <div className="h-72 rounded-xl bg-muted animate-pulse" />
      </div>
    )
  }
  if (base.status === "setup") {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={Settings2} title={f.setupTitle} description={f.setupMsg} />
      </div>
    )
  }
  if (base.status === "error") {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriLoadError onRetry={() => { setBase({ status: "loading" }); setBaseRetry(n => n + 1) }} />
      </div>
    )
  }
  if (base.data.farms.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={Building2} title={common.noFarmsTitle} description={common.noFarmsMsg}
          ctaLabel={common.registerFarm} ctaHref="/farm365/farms" />
      </div>
    )
  }
  if (products.length === 0) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={TrendingUp} title={f.noProductsTitle}
          description={canAdd ? f.noProductsMsg : f.noProductsViewer}
          ctaLabel={canAdd ? f.addProduct : undefined} onCta={() => setDialog({ product: null })} />
        {dialogEl}
      </div>
    )
  }

  const farmName = (id: string) => base.data.farms.find(fm => fm.id === id)?.name
  const multiFarm = new Set(products.map(p => p.farm_id)).size > 1
  const ready = view?.status === "ready" && view.id === selected ? view.data : null

  return (
    <div className="space-y-6 animate-fade-in">
      {header}

      {/* 품목 고르기 */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <Select value={selected ?? undefined} onValueChange={setSelected}>
          <SelectTrigger aria-label={f.productSelectAria} className="min-h-[44px] bg-muted border-border w-full sm:w-80">
            <SelectValue placeholder={f.productSelectAria} />
          </SelectTrigger>
          <SelectContent className="bg-popover border-border">
            {products.map(p => (
              <SelectItem key={p.id} value={p.id}>
                {p.name} · {f.kind[p.kind]}{multiFarm ? ` · ${farmName(p.farm_id) ?? ""}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canEditCurrent && current && (
          <Button variant="outline" size="sm" onClick={() => setDialog({ product: current })}
            className="min-h-[44px] gap-2 border-border">
            <Pencil className="w-4 h-4" aria-hidden="true" />{f.editProduct}
          </Button>
        )}
        {ready && !ready.canWrite && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />{f.readOnly}
          </p>
        )}
      </div>

      {notice && (
        <p role={notice.error ? "alert" : "status"}
          className={notice.error ? "text-sm font-medium text-red-600 dark:text-red-400" : "text-sm font-medium text-emerald-600 dark:text-emerald-400"}>
          {notice.text}
        </p>
      )}

      {!ready ? (
        view?.status === "error" && view.id === selected ? (
          view.setup
            ? <AgriEmptyState icon={Settings2} title={f.setupTitle} description={f.setupMsg} />
            : <AgriLoadError onRetry={() => { setView(null); setViewRetry(n => n + 1) }} />
        ) : (
          <div className="space-y-6" role="status" aria-busy="true" aria-label={f.loadingAria}>
            <div className="h-48 rounded-xl bg-muted animate-pulse" />
            <div className="h-72 rounded-xl bg-muted animate-pulse" />
          </div>
        )
      ) : (
        <>
          <SummaryCard view={ready} f={f} locale={locale} recomputing={recomputing} onRecompute={recompute} />

          <Card className="bg-card border-border">
            <CardHeader className="pb-2"><CardTitle className="text-base text-foreground">{f.chartTitle}</CardTitle></CardHeader>
            <CardContent className="pt-0">
              <ForecastChart result={ready.result} f={f} locale={locale} unit={ready.product.unit} />
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DriversCard drivers={ready.result.drivers} f={f} locale={locale} unit={ready.product.unit} />
            <DataStatusCard view={ready} f={f} />
          </div>

          <GapCard view={ready} f={f} locale={locale} />

          <IndicatorPanel view={ready} f={f} locale={locale}
            onChanged={msg => { flash(msg); setViewRetry(n => n + 1) }} />
        </>
      )}

      {dialogEl}
    </div>
  )
}
