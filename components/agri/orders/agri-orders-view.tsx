"use client"

// 발주 입력 `/farm365/record/orders` — 수요 예측의 입력.
//
// 직접 입력 / CSV 가져오기 두 탭과, 그 아래 최근 발주 50건(수정·삭제). 저장·수정·삭제마다 서버가
// 그 품목의 예측을 다시 계산한다(app/api/agri/orders). 과거 이력이 없어 지금부터 쌓는 화면이라
// 날짜 기본값은 오늘(서울)이고, 오늘 뒤의 날짜는 받지 않는다.
//
// 쓰기는 농장 소유자만 — 열람자는 최근 목록만 읽는다(서버 RLS·ownsFarm 이 진짜 관문).
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Building2, Lock, Pencil, ShoppingBasket, Trash2, TrendingUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { useAuth } from "@/lib/auth-context"
import { useAgriT, useT } from "@/lib/i18n-context"
import { getFarms } from "@/lib/db"
import { todayInSeoul } from "@/lib/agri-forecast/weeks"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import type { Farm } from "@/types"
import {
  AgriApiError, agriApi, errorText, fill, fmtQty, type OrderRow, type Product,
} from "@/components/agri/forecast/forecast-api"
import { OrderFields, checkOrder, emptyOrderForm, type OrderForm } from "./order-fields"
import { OrderCsvImport } from "./order-csv-import"

const isAgri = (x: { farm_type?: string }) => x.farm_type === "agriculture"
const RECENT = 50

type BaseState =
  | { status: "loading" }
  | { status: "setup" }
  | { status: "error" }
  | { status: "ready"; farms: Farm[]; products: Product[] }

export function AgriOrdersView() {
  const { forecast: f, common } = useAgriT()
  const { locale } = useT()
  const { user } = useAuth()
  const o = f.orders
  const today = todayInSeoul()

  const [base, setBase] = useState<BaseState>({ status: "loading" })
  const [retry, setRetry] = useState(0)
  const [orders, setOrders] = useState<OrderRow[] | null>(null)
  const [ordersError, setOrdersError] = useState(false)
  const [ordersRetry, setOrdersRetry] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [editTarget, setEditTarget] = useState<OrderRow | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<OrderRow | null>(null)

  const flash = useCallback((msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice(cur => (cur === msg ? null : cur)), 4000)
  }, [])

  useEffect(() => {
    let alive = true
    Promise.all([getFarms(), agriApi<{ products: Product[] }>("/products")])
      .then(([farms, res]) => {
        if (!alive) return
        const agriFarms = farms.filter(isAgri)
        const ids = new Set(agriFarms.map(fm => fm.id))
        setBase({ status: "ready", farms: agriFarms, products: res.products.filter(p => ids.has(p.farm_id)) })
      })
      .catch(e => { if (alive) setBase({ status: e instanceof AgriApiError && e.setup ? "setup" : "error" }) })
    return () => { alive = false }
  }, [retry])

  useEffect(() => {
    if (base.status !== "ready" || base.products.length === 0) return
    let alive = true
    agriApi<{ orders: OrderRow[] }>(`/orders?limit=${RECENT}`)
      .then(res => { if (alive) { setOrders(res.orders); setOrdersError(false) } })
      .catch(() => { if (alive) setOrdersError(true) })
    return () => { alive = false }
  }, [base, ordersRetry])

  const reloadOrders = () => setOrdersRetry(n => n + 1)

  const farms = useMemo(() => (base.status === "ready" ? base.farms : []), [base])
  const products = useMemo(() => (base.status === "ready" ? base.products : []), [base])
  const ownedFarmIds = useMemo(() => new Set(farms.filter(fm => fm.user_id === user?.id).map(fm => fm.id)), [farms, user?.id])
  const writable = products.filter(p => ownedFarmIds.has(p.farm_id) && p.active)
  const writableFarms = farms.filter(fm => writable.some(p => p.farm_id === fm.id))
  const multiFarm = new Set(products.map(p => p.farm_id)).size > 1
  const farmName = (id: string) => farms.find(fm => fm.id === id)?.name ?? ""
  const productLabel = (p: Product) => (multiFarm ? `${p.name} · ${farmName(p.farm_id)}` : p.name)
  const productById = (id: string) => products.find(p => p.id === id)

  const header = (
    <div className="flex items-start gap-3">
      <Link href="/farm365/record" aria-label={o.backAria}
        className="text-muted-foreground hover:text-foreground transition-colors duration-200 p-2 -ml-2 min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0">
        <ArrowLeft className="w-5 h-5" aria-hidden="true" />
      </Link>
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">{o.title}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">{o.subtitle}</p>
      </div>
    </div>
  )

  if (base.status === "loading") {
    return (
      <div className="space-y-6 animate-fade-in max-w-3xl mx-auto" role="status" aria-busy="true" aria-label={f.loadingAria}>
        {header}
        <div className="h-96 rounded-xl bg-muted animate-pulse" />
      </div>
    )
  }
  if (base.status === "setup") {
    return <div className="space-y-6 max-w-3xl mx-auto">{header}<AgriEmptyState icon={ShoppingBasket} title={f.setupTitle} description={f.setupMsg} /></div>
  }
  if (base.status === "error") {
    return <div className="space-y-6 max-w-3xl mx-auto">{header}<AgriLoadError onRetry={() => { setBase({ status: "loading" }); setRetry(n => n + 1) }} /></div>
  }
  if (farms.length === 0) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        {header}
        <AgriEmptyState icon={Building2} title={common.noFarmsTitle} description={common.noFarmsMsg}
          ctaLabel={common.registerFarm} ctaHref="/farm365/farms" />
      </div>
    )
  }
  if (products.length === 0) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto">
        {header}
        <AgriEmptyState icon={TrendingUp} title={o.noProductsTitle}
          description={ownedFarmIds.size > 0 ? o.noProductsMsg : f.noProductsViewer}
          ctaLabel={ownedFarmIds.size > 0 ? o.noProductsCta : undefined} ctaHref="/farm365/forecast" />
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in max-w-3xl mx-auto">
      {header}

      {notice && <p role="status" className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{notice}</p>}

      {writable.length === 0 ? (
        <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Lock className="w-4 h-4" aria-hidden="true" />{o.readOnly}</p>
      ) : (
        <Card className="bg-card border-border">
          <CardContent className="p-4 sm:p-5">
            <Tabs defaultValue="manual">
              <TabsList className="grid grid-cols-2 w-full h-auto">
                <TabsTrigger value="manual" className="min-h-[44px]">{o.tabManual}</TabsTrigger>
                <TabsTrigger value="csv" className="min-h-[44px]">{o.tabCsv}</TabsTrigger>
              </TabsList>
              <TabsContent value="manual" className="mt-4">
                <ManualForm products={writable} f={f} today={today} productLabel={productLabel}
                  onSaved={() => { flash(o.saved); reloadOrders() }} />
              </TabsContent>
              <TabsContent value="csv" className="mt-4">
                <OrderCsvImport farms={writableFarms} products={writable} f={f} locale={locale}
                  onImported={msg => { flash(msg); reloadOrders() }} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}

      {/* 최근 발주 */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-base text-foreground">{o.recentTitle}</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          {ordersError ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-muted-foreground">{common.loadErrorMsg}</p>
              <Button variant="outline" onClick={reloadOrders} className="min-h-[44px] border-border">{common.retry}</Button>
            </div>
          ) : orders == null ? (
            <div className="h-32 rounded-xl bg-muted animate-pulse" role="status" aria-busy="true" />
          ) : orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">{o.recentEmpty}</p>
          ) : (
            <div className="relative overflow-x-auto -mx-1 px-1">
              <table className="w-full text-sm min-w-[640px]">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground border-b border-border">
                    <th scope="col" className="py-2 pr-3 font-medium">{o.date}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{o.product}</th>
                    <th scope="col" className="py-2 pr-3 font-medium text-right">{o.quantity}</th>
                    <th scope="col" className="py-2 pr-3 font-medium text-right">{o.unitPrice}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{o.channel}</th>
                    <th scope="col" className="py-2 pr-3 font-medium">{o.externalRef}</th>
                    <th scope="col" className="py-2 pr-3 font-medium"><span className="sr-only">{o.note}</span></th>
                    <th scope="col" className="py-2 font-medium"><span className="sr-only">{o.edit}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map(row => {
                    const p = productById(row.product_id)
                    const canEdit = ownedFarmIds.has(row.farm_id)
                    const src = row.source === "manual" ? o.source.manual : row.source === "csv" ? o.source.csv : o.source.other
                    return (
                      <tr key={row.id} className="border-b border-border last:border-0 align-middle">
                        <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">{row.ordered_at}</td>
                        <td className="py-1.5 pr-3">
                          <span className="font-medium text-foreground">{p ? productLabel(p) : "–"}</span>
                          <span className="block text-xs text-muted-foreground">{src}{row.customer_type ? ` · ${row.customer_type}` : ""}</span>
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">{fmtQty(Number(row.quantity), locale)}{p?.unit ?? ""}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{row.unit_price != null ? fmtQty(Number(row.unit_price), locale) : "–"}</td>
                        <td className="py-1.5 pr-3">{row.channel ?? "–"}</td>
                        <td className="py-1.5 pr-3 text-xs">{row.external_ref ?? "–"}</td>
                        <td className="py-1.5 pr-3 text-xs text-muted-foreground max-w-[160px] truncate" title={row.note ?? undefined}>{row.note ?? ""}</td>
                        <td className="py-1.5 whitespace-nowrap">
                          {canEdit && (
                            <div className="flex">
                              <Button variant="ghost" size="sm" onClick={() => setEditTarget(row)} aria-label={`${o.edit} — ${row.ordered_at} ${p?.name ?? ""}`}
                                className="min-h-[44px] min-w-[44px] text-muted-foreground"><Pencil className="w-4 h-4" aria-hidden="true" /></Button>
                              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(row)} aria-label={`${o.delete} — ${row.ordered_at} ${p?.name ?? ""}`}
                                className="min-h-[44px] min-w-[44px] text-muted-foreground hover:text-red-600"><Trash2 className="w-4 h-4" aria-hidden="true" /></Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <EditDialog order={editTarget} products={products.filter(p => editTarget && p.farm_id === editTarget.farm_id)}
        f={f} today={today} productLabel={productLabel}
        onClose={() => setEditTarget(null)} onSaved={() => { setEditTarget(null); flash(o.updated); reloadOrders() }} />
      <DeleteDialog order={deleteTarget} product={deleteTarget ? productById(deleteTarget.product_id) : undefined} f={f} locale={locale}
        onClose={() => setDeleteTarget(null)} onDeleted={() => { setDeleteTarget(null); flash(o.deleted); reloadOrders() }} />
    </div>
  )
}

// ── 직접 입력 ────────────────────────────────────────────────────────────

function ManualForm({ products, f, today, productLabel, onSaved }: {
  products: Product[]
  f: AgriForecastDict
  today: string
  productLabel: (p: Product) => string
  onSaved: () => void
}) {
  const o = f.orders
  const [form, setForm] = useState<OrderForm>(() => emptyOrderForm(today, products.length === 1 ? products[0].id : ""))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof OrderForm>(k: K, v: OrderForm[K]) => { setForm(prev => ({ ...prev, [k]: v })); setError(null) }

  async function submit() {
    const checked = checkOrder(form, today)
    if (!checked.ok) { setError(o.error[checked.error]); return }
    setBusy(true)
    try {
      await agriApi("/orders", { method: "POST", json: checked.body })
      // 품목·날짜는 남긴다 — 같은 날 여러 건을 연달아 적는 경우가 많다.
      setForm(prev => ({ ...emptyOrderForm(prev.ordered_at, prev.product_id), channel: prev.channel, customer_type: prev.customer_type }))
      onSaved()
    } catch (e) {
      setError(errorText(e, f))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }} className="space-y-4" noValidate>
      <OrderFields form={form} set={set} products={products} f={f} today={today} idPrefix="new-order" productNames={productLabel} />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full sm:w-auto min-h-[44px] px-6 bg-brand hover:bg-brand-hover text-white">
        {busy ? o.saving : o.save}
      </Button>
    </form>
  )
}

// ── 수정·삭제 ────────────────────────────────────────────────────────────

function EditDialog({ order, products, f, today, productLabel, onClose, onSaved }: {
  order: OrderRow | null
  products: Product[]
  f: AgriForecastDict
  today: string
  productLabel: (p: Product) => string
  onClose: () => void
  onSaved: () => void
}) {
  return (
    <Dialog open={!!order} onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-xl max-h-[90vh] overflow-y-auto">
        {order && <EditBody key={order.id} order={order} products={products} f={f} today={today} productLabel={productLabel} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}

function EditBody({ order, products, f, today, productLabel, onClose, onSaved }: {
  order: OrderRow
  products: Product[]
  f: AgriForecastDict
  today: string
  productLabel: (p: Product) => string
  onClose: () => void
  onSaved: () => void
}) {
  const o = f.orders
  const [form, setForm] = useState<OrderForm>({
    product_id: order.product_id, ordered_at: order.ordered_at, quantity: String(order.quantity),
    unit_price: order.unit_price != null ? String(order.unit_price) : "", channel: order.channel ?? "",
    customer_type: order.customer_type ?? "", external_ref: order.external_ref ?? "", note: order.note ?? "",
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof OrderForm>(k: K, v: OrderForm[K]) => { setForm(prev => ({ ...prev, [k]: v })); setError(null) }

  async function save() {
    const checked = checkOrder(form, today)
    if (!checked.ok) { setError(o.error[checked.error]); return }
    setBusy(true)
    try {
      await agriApi("/orders", { method: "PATCH", json: { id: order.id, ...checked.body } })
      onSaved()
    } catch (e) {
      setError(errorText(e, f))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void save() }} noValidate className="space-y-4">
      <DialogHeader>
        <DialogTitle>{o.editTitle}</DialogTitle>
        <DialogDescription className="sr-only">{o.subtitle}</DialogDescription>
      </DialogHeader>
      <OrderFields form={form} set={set} products={products} f={f} today={today} idPrefix="edit-order" productNames={productLabel} />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="min-h-[44px] border-border">{f.cancel}</Button>
        <Button type="submit" disabled={busy} className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">{busy ? f.saving : f.save}</Button>
      </DialogFooter>
    </form>
  )
}

function DeleteDialog({ order, product, f, locale, onClose, onDeleted }: {
  order: OrderRow | null
  product: Product | undefined
  f: AgriForecastDict
  locale: string
  onClose: () => void
  onDeleted: () => void
}) {
  const o = f.orders
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (!order) return
    setBusy(true)
    setError(null)
    try {
      await agriApi(`/orders?id=${encodeURIComponent(order.id)}`, { method: "DELETE" })
      onDeleted()
    } catch (e) {
      setError(errorText(e, f))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!order} onOpenChange={open => { if (!open && !busy) { setError(null); onClose() } }}>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{o.deleteTitle}</DialogTitle>
          <DialogDescription>
            {order ? fill(o.deleteMsg, {
              date: order.ordered_at, product: product?.name ?? "",
              qty: `${fmtQty(Number(order.quantity), locale)}${product?.unit ?? ""}`,
            }) : ""}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-[44px] border-border">{f.cancel}</Button>
          <Button onClick={remove} disabled={busy} className="min-h-[44px] bg-red-600 hover:bg-red-700 text-white">{o.delete}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
