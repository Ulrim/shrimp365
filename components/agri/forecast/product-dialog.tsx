"use client"

// 품목 추가·수정·삭제 대화상자 — 수요 예측 화면 (a).
//
// 키트(만들어 파는 제품)와 작물(베드에서 기르는 것)을 한 표에 둔다. 작물만 베드당 수확량·재배 주기·
// 수확 베드를 받는다 — 공급(수확 예정) 계산에 쓴다. 베드는 그 농장의 농업 베드(tanks) 중에서 고른다.
// 검사는 서버(app/api/agri/products)가 다시 한다. 삭제는 발주·예측이 함께 지워지므로 한 번 더 묻는다.
import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import type { Farm, Tank } from "@/types"
import { agriApi, errorText, fill, type Product } from "./forecast-api"

const inputCls = "min-h-[44px] bg-muted border-border focus-visible:ring-brand-a50"

interface Form {
  farm_id: string
  name: string
  kind: "kit" | "crop"
  unit: string
  keywords: string
  bed_yield: string
  cycle_days: string
  bed_ids: string[]
}

function initial(product: Product | null, farms: Farm[]): Form {
  if (product) {
    return {
      farm_id: product.farm_id, name: product.name, kind: product.kind, unit: product.unit,
      keywords: product.search_keywords.join(", "),
      bed_yield: product.bed_yield != null ? String(product.bed_yield) : "",
      cycle_days: product.cycle_days != null ? String(product.cycle_days) : "",
      bed_ids: product.bed_ids,
    }
  }
  return { farm_id: farms[0]?.id ?? "", name: "", kind: "crop", unit: "", keywords: "", bed_yield: "", cycle_days: "", bed_ids: [] }
}

export function ProductDialog({ open, product, farms, tanks, f, onClose, onSaved, onDeleted }: {
  open: boolean
  /** null 이면 새 품목 */
  product: Product | null
  /** 쓸 수 있는(소유한) 농업 농장 */
  farms: Farm[]
  tanks: Tank[]
  f: AgriForecastDict
  onClose: () => void
  onSaved: (p: Product) => void
  onDeleted: (id: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto">
        {open && (
          <Body key={product?.id ?? "new"} product={product} farms={farms} tanks={tanks} f={f}
            onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Body({ product, farms, tanks, f, onClose, onSaved, onDeleted }: {
  product: Product | null
  farms: Farm[]
  tanks: Tank[]
  f: AgriForecastDict
  onClose: () => void
  onSaved: (p: Product) => void
  onDeleted: (id: string) => void
}) {
  const [form, setForm] = useState<Form>(() => initial(product, farms))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(prev => ({ ...prev, [k]: v }))
  const farmBeds = tanks.filter(t => t.farm_id === form.farm_id)
  const unit = form.unit.trim() || "–"

  async function save() {
    setBusy(true)
    setError(null)
    const body: Record<string, unknown> = {
      name: form.name.trim(),
      kind: form.kind,
      unit: form.unit.trim(),
      search_keywords: form.keywords.split(/[,，]/).map(s => s.trim()).filter(Boolean),
      bed_yield: form.kind === "crop" && form.bed_yield.trim() ? Number(form.bed_yield) : null,
      cycle_days: form.kind === "crop" && form.cycle_days.trim() ? Number(form.cycle_days) : null,
      bed_ids: form.kind === "crop" ? form.bed_ids : [],
    }
    try {
      const res = product
        ? await agriApi<{ product: Product }>("/products", { method: "PATCH", json: { id: product.id, ...body } })
        : await agriApi<{ product: Product }>("/products", { method: "POST", json: { farm_id: form.farm_id, ...body } })
      onSaved(res.product)
    } catch (e) {
      setError(errorText(e, f))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!product) return
    setBusy(true)
    setError(null)
    try {
      await agriApi(`/products?id=${encodeURIComponent(product.id)}`, { method: "DELETE" })
      onDeleted(product.id)
    } catch (e) {
      setError(errorText(e, f))
      setBusy(false)
    }
  }

  if (confirmDelete && product) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{f.deleteTitle}</DialogTitle>
          <DialogDescription>{fill(f.deleteMsg, { name: product.name })}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={busy} className="min-h-[44px] border-border">{f.cancel}</Button>
          <Button onClick={remove} disabled={busy} className="min-h-[44px] bg-red-600 hover:bg-red-700 text-white">{f.delete}</Button>
        </DialogFooter>
      </>
    )
  }

  const canSave = !busy && form.name.trim() !== "" && form.unit.trim() !== "" && (product || form.farm_id)

  return (
    <form onSubmit={e => { e.preventDefault(); if (canSave) void save() }} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{product ? f.editProduct : f.addProduct}</DialogTitle>
        <DialogDescription className="sr-only">{f.subtitle}</DialogDescription>
      </DialogHeader>

      {!product && farms.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor="pd-farm">{f.farm}</Label>
          <Select value={form.farm_id} onValueChange={v => setForm(prev => ({ ...prev, farm_id: v, bed_ids: [] }))}>
            <SelectTrigger id="pd-farm" className={inputCls}><SelectValue /></SelectTrigger>
            <SelectContent className="bg-popover border-border">
              {farms.map(fm => <SelectItem key={fm.id} value={fm.id}>{fm.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="pd-name">{f.name}</Label>
        <Input id="pd-name" value={form.name} maxLength={60} placeholder={f.namePlaceholder}
          onChange={e => set("name", e.target.value)} className={inputCls} required />
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium mb-1.5">{f.kindLabel}</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {(["kit", "crop"] as const).map(k => (
            <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => set("kind", k)}
              className={cn(
                "min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors duration-200",
                form.kind === k ? "border-brand bg-brand-a10 text-foreground" : "border-border text-muted-foreground hover:bg-accent",
              )}>
              <span className="block text-sm font-semibold">{f.kind[k]}</span>
              <span className="block text-xs mt-0.5">{f.kindHelp[k]}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="pd-unit">{f.unit}</Label>
          <Input id="pd-unit" value={form.unit} maxLength={10} placeholder={f.unitPlaceholder}
            onChange={e => set("unit", e.target.value)} className={inputCls} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pd-keywords">{f.keywords}</Label>
          <Input id="pd-keywords" value={form.keywords} maxLength={160}
            onChange={e => set("keywords", e.target.value)} className={inputCls} aria-describedby="pd-keywords-help" />
          <p id="pd-keywords-help" className="text-xs text-muted-foreground">{f.keywordsHelp}</p>
        </div>
      </div>

      {form.kind === "crop" && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pd-yield">{f.bedYield}</Label>
              <Input id="pd-yield" type="number" inputMode="decimal" min={0} step="any" value={form.bed_yield}
                onChange={e => set("bed_yield", e.target.value)} className={inputCls} aria-describedby="pd-yield-help" />
              <p id="pd-yield-help" className="text-xs text-muted-foreground">{fill(f.bedYieldHelp, { unit })}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pd-cycle">{f.cycleDays}</Label>
              <Input id="pd-cycle" type="number" inputMode="numeric" min={1} max={730} step={1} value={form.cycle_days}
                onChange={e => set("cycle_days", e.target.value)} className={inputCls} aria-describedby="pd-cycle-help" />
              <p id="pd-cycle-help" className="text-xs text-muted-foreground">{f.cycleDaysHelp}</p>
            </div>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{f.beds}</legend>
            <p className="text-xs text-muted-foreground">{f.bedsHelp}</p>
            {farmBeds.length === 0 ? (
              <p className="text-sm text-muted-foreground">{f.noBeds}</p>
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-48 overflow-y-auto">
                {farmBeds.map(b => {
                  const checked = form.bed_ids.includes(b.id)
                  return (
                    <li key={b.id}>
                      <label className="flex items-center gap-3 min-h-[44px] px-2 rounded-lg hover:bg-accent cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-[var(--brand)]" checked={checked}
                          onChange={() => set("bed_ids", checked ? form.bed_ids.filter(x => x !== b.id) : [...form.bed_ids, b.id])} />
                        <span className="text-sm truncate">{b.name}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          </fieldset>
        </>
      )}

      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <DialogFooter className="gap-2 sm:justify-between">
        {product ? (
          <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={busy}
            className="min-h-[44px] text-red-600 hover:text-red-700 hover:bg-red-500/10">{f.delete}</Button>
        ) : <span />}
        <div className="flex gap-2 justify-end">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="min-h-[44px] border-border">{f.cancel}</Button>
          <Button type="submit" disabled={!canSave} className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
            {busy ? f.saving : f.save}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}
