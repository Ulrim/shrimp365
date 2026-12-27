"use client"

// 발주 한 건의 입력 칸 — 새 발주 폼과 수정 대화상자가 같은 칸을 쓴다.
//
// 화면 검사는 lib/agri-orders.ts normalizeOrder 로 먼저 한다(오늘 이후 날짜·수량 0 이하 등).
// 서버가 같은 함수로 다시 검사한다 — 화면 검사는 편의다.
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ORDER_LIMITS, normalizeOrder, type OrderError } from "@/lib/agri-orders"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import type { Product } from "@/components/agri/forecast/forecast-api"

export const orderInputCls = "min-h-[44px] bg-muted border-border focus-visible:ring-brand-a50"

export interface OrderForm {
  product_id: string
  ordered_at: string
  quantity: string
  unit_price: string
  channel: string
  customer_type: string
  external_ref: string
  note: string
}

export function emptyOrderForm(today: string, productId = ""): OrderForm {
  return { product_id: productId, ordered_at: today, quantity: "", unit_price: "", channel: "", customer_type: "", external_ref: "", note: "" }
}

/** 화면 검사. 통과하면 서버로 보낼 본문, 아니면 첫 오류 코드. */
export function checkOrder(form: OrderForm, today: string):
  { ok: true; body: Record<string, unknown> } | { ok: false; error: OrderError } {
  const r = normalizeOrder({ ...form, unit_price: form.unit_price.trim() === "" ? null : form.unit_price }, today)
  if (!r.ok) return { ok: false, error: r.errors[0] }
  return { ok: true, body: { ...r.order } }
}

export function OrderFields({ form, set, products, f, today, idPrefix, productNames }: {
  form: OrderForm
  set: <K extends keyof OrderForm>(k: K, v: OrderForm[K]) => void
  products: Product[]
  f: AgriForecastDict
  today: string
  idPrefix: string
  /** 여러 농장이면 품목 이름 뒤에 농장 이름을 붙인다. */
  productNames: (p: Product) => string
}) {
  const o = f.orders
  const id = (k: string) => `${idPrefix}-${k}`
  const unit = products.find(p => p.id === form.product_id)?.unit
  const opt = <span className="text-muted-foreground font-normal"> {o.optional}</span>
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={id("product")}>{o.product}</Label>
        <Select value={form.product_id || undefined} onValueChange={v => set("product_id", v)}>
          <SelectTrigger id={id("product")} className={orderInputCls}><SelectValue placeholder={o.selectProduct} /></SelectTrigger>
          <SelectContent className="bg-popover border-border">
            {products.map(p => <SelectItem key={p.id} value={p.id}>{productNames(p)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={id("date")}>{o.date}</Label>
          <Input id={id("date")} type="date" value={form.ordered_at} max={today} required
            onChange={e => set("ordered_at", e.target.value)} className={orderInputCls} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("qty")}>{o.quantity}{unit ? ` (${unit})` : ""}</Label>
          <Input id={id("qty")} type="number" inputMode="decimal" min={0} step="any" required value={form.quantity}
            onChange={e => set("quantity", e.target.value)} className={orderInputCls} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("price")}>{o.unitPrice}{opt}</Label>
          <Input id={id("price")} type="number" inputMode="decimal" min={0} step="any" value={form.unit_price}
            onChange={e => set("unit_price", e.target.value)} className={orderInputCls} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("ref")}>{o.externalRef}{opt}</Label>
          <Input id={id("ref")} value={form.external_ref} maxLength={ORDER_LIMITS.textMax.external_ref}
            onChange={e => set("external_ref", e.target.value)} className={orderInputCls} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("channel")}>{o.channel}{opt}</Label>
          <Input id={id("channel")} value={form.channel} maxLength={ORDER_LIMITS.textMax.channel} placeholder={o.channelPlaceholder}
            onChange={e => set("channel", e.target.value)} className={orderInputCls} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("customer")}>{o.customerType}{opt}</Label>
          <Input id={id("customer")} value={form.customer_type} maxLength={ORDER_LIMITS.textMax.customer_type} placeholder={o.customerPlaceholder}
            onChange={e => set("customer_type", e.target.value)} className={orderInputCls} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id("note")}>{o.note}{opt}</Label>
        <Textarea id={id("note")} value={form.note} maxLength={ORDER_LIMITS.textMax.note} rows={2}
          onChange={e => set("note", e.target.value)} className="bg-muted border-border focus-visible:ring-brand-a50" />
      </div>
    </div>
  )
}
