"use client"

// 발주 CSV 가져오기 — 파일 고르기 → 열 맞추기 → 미리 보기(dryRun) → 저장.
//
// 열 역할은 lib/agri-orders.ts guessOrderColumns 로 짐작하고 사람이 고친다. 품목은 두 가지로 정한다:
//   · 모든 행을 한 품목으로
//   · 파일의 품목 열 — 등록한 품목 이름과 **정확히** 같아야 한다(앞뒤 공백만 무시). 맞지 않는 행은
//     product_id 없이 보내고 서버가 '품목 오류'로 돌려준다(미리 보기에 그대로 보인다).
// 서버가 행마다 정상·오류·중복을 판정한다. 저장할 때 오류·중복 행은 건너뛴다.
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ORDER_LIMITS, guessOrderColumns, type OrderColumn, type OrderError } from "@/lib/agri-orders"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import { cn } from "@/lib/utils"
import type { Farm } from "@/types"
import {
  agriApi, errorText, fill, fmtQty, type OrderImportDone, type OrderImportPreview, type Product,
} from "@/components/agri/forecast/forecast-api"
import { CsvFileInput, CsvSample, type CsvTable } from "@/components/agri/forecast/csv-file-input"
import { orderInputCls } from "./order-fields"

const COLUMNS: OrderColumn[] = ["ordered_at", "quantity", "product", "unit_price", "channel", "customer_type", "external_ref", "note"]
const NONE = "-1"

type Mapping = Partial<Record<OrderColumn, number>>

export function OrderCsvImport({ farms, products, f, locale, onImported }: {
  /** 쓸 수 있는(소유한) 농업 농장 중 품목이 있는 것 */
  farms: Farm[]
  /** 쓸 수 있는 품목 */
  products: Product[]
  f: AgriForecastDict
  locale: string
  onImported: (message: string) => void
}) {
  const o = f.orders
  const [farmId, setFarmId] = useState(farms[0]?.id ?? "")
  const [table, setTable] = useState<CsvTable | null>(null)
  const [mapping, setMapping] = useState<Mapping>({})
  const [mode, setMode] = useState<"one" | "column">("one")
  const [oneProduct, setOneProduct] = useState("")
  const [preview, setPreview] = useState<OrderImportPreview | null>(null)
  const [busy, setBusy] = useState<"preview" | "import" | null>(null)
  const [error, setError] = useState<string | null>(null)

  const farmProducts = useMemo(() => products.filter(p => p.farm_id === farmId), [products, farmId])
  const byName = useMemo(() => new Map(farmProducts.map(p => [p.name.trim(), p.id])), [farmProducts])

  function loaded(t: CsvTable) {
    const guess = guessOrderColumns(t.header)
    setTable(t)
    setMapping(guess)
    setMode(guess.product !== undefined ? "column" : "one")
    setPreview(null)
    setError(null)
  }

  function reset() {
    setTable(null); setMapping({}); setPreview(null); setError(null)
  }

  /** 서버로 보낼 행 — 매핑한 열만. */
  const built = useMemo(() => (table?.rows ?? []).map(r => {
    const cell = (col: OrderColumn) => {
      const i = mapping[col]
      return i === undefined ? undefined : (r[i] ?? "").trim()
    }
    const name = cell("product")
    const productId = mode === "one" ? oneProduct : (name ? byName.get(name) : undefined)
    return {
      product_id: productId || undefined,
      ordered_at: cell("ordered_at"),
      quantity: cell("quantity"),
      unit_price: cell("unit_price") || null,
      channel: cell("channel") || null,
      customer_type: cell("customer_type") || null,
      external_ref: cell("external_ref") || null,
      note: cell("note") || null,
      _name: name,
    }
  }), [table, mapping, mode, oneProduct, byName])

  const unmatched = mode === "column"
    ? [...new Set(built.filter(b => !b.product_id && b._name).map(b => b._name as string))]
    : []
  const unmatchedRows = mode === "column" ? built.filter(b => !b.product_id).length : 0

  const ready = !!table && mapping.ordered_at !== undefined && mapping.quantity !== undefined
    && (mode === "one" ? !!oneProduct : mapping.product !== undefined)

  async function send(dryRun: boolean) {
    if (!ready) return
    setBusy(dryRun ? "preview" : "import")
    setError(null)
    try {
      const rows = built.map(({ _name, ...rest }) => { void _name; return rest })
      if (dryRun) {
        setPreview(await agriApi<OrderImportPreview>("/orders/import", { method: "POST", json: { farm_id: farmId, rows, dryRun: true } }))
      } else {
        const res = await agriApi<OrderImportDone>("/orders/import", { method: "POST", json: { farm_id: farmId, rows, dryRun: false } })
        reset()
        onImported(fill(o.imported, { n: res.summary.inserted }))
      }
    } catch (e) {
      setError(errorText(e, f))
    } finally {
      setBusy(null)
    }
  }

  const productName = (id: string | undefined) => farmProducts.find(p => p.id === id)?.name
  const errText = (codes: OrderError[]) => codes.map(c => o.error[c]).join(" ")

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{o.csvHelp}</p>

      {farms.length > 1 && (
        <div className="space-y-1.5 max-w-sm">
          <Label htmlFor="csv-farm">{f.farm}</Label>
          <Select value={farmId} onValueChange={v => { setFarmId(v); setOneProduct(""); setPreview(null) }}>
            <SelectTrigger id="csv-farm" className={orderInputCls}><SelectValue /></SelectTrigger>
            <SelectContent className="bg-popover border-border">
              {farms.map(fm => <SelectItem key={fm.id} value={fm.id}>{fm.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}

      <section className="space-y-2" aria-labelledby="csv-step1">
        <h3 id="csv-step1" className="text-sm font-semibold text-foreground">{o.csvStep1}</h3>
        <CsvFileInput label={f.chooseFile} help={f.fileHelp} maxRows={ORDER_LIMITS.maxImportRows}
          messages={{ parseFailed: f.parseFailed, tooManyRows: f.tooManyRows, emptyFile: f.emptyFile }}
          onLoaded={loaded} disabled={!!busy} />
      </section>

      {table && (
        <section className="space-y-3" aria-labelledby="csv-step2">
          <h3 id="csv-step2" className="text-sm font-semibold text-foreground">{o.csvStep2}</h3>
          <CsvSample table={table} title={f.filePreview} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {COLUMNS.map(col => (
              <div key={col} className="space-y-1.5 min-w-0">
                <Label htmlFor={`csv-col-${col}`}>
                  {o.column[col]}{(col === "ordered_at" || col === "quantity") && <span aria-hidden="true"> *</span>}
                </Label>
                <Select value={mapping[col] === undefined ? NONE : String(mapping[col])}
                  onValueChange={v => { setMapping(prev => ({ ...prev, [col]: v === NONE ? undefined : Number(v) })); setPreview(null) }}>
                  <SelectTrigger id={`csv-col-${col}`} className={orderInputCls}><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    <SelectItem value={NONE}>{o.notUsed}</SelectItem>
                    {table.header.map((h, i) => <SelectItem key={i} value={String(i)}>{h}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium mb-1">{o.productMode}</legend>
            {(["one", "column"] as const).map(m => (
              <label key={m} className="flex items-center gap-3 min-h-[44px] px-2 rounded-lg hover:bg-accent cursor-pointer">
                <input type="radio" name="csv-product-mode" className="w-5 h-5 accent-[var(--brand)]" checked={mode === m}
                  onChange={() => { setMode(m); setPreview(null) }} />
                <span className="text-sm">{m === "one" ? o.productModeOne : o.productModeColumn}</span>
              </label>
            ))}
            {mode === "one" && (
              <div className="max-w-sm pl-2">
                <Select value={oneProduct || undefined} onValueChange={v => { setOneProduct(v); setPreview(null) }}>
                  <SelectTrigger aria-label={o.product} className={orderInputCls}><SelectValue placeholder={o.selectProduct} /></SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    {farmProducts.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {mode === "column" && unmatchedRows > 0 && mapping.product !== undefined && (
              <p className="text-xs text-amber-700 dark:text-amber-300 pl-2">
                {fill(o.unmatched, { n: unmatchedRows, names: unmatched.slice(0, 5).join(", ") + (unmatched.length > 5 ? " …" : "") })}
              </p>
            )}
          </fieldset>

          {!ready && <p className="text-xs text-muted-foreground">{mapping.ordered_at === undefined || mapping.quantity === undefined ? o.needColumns : o.selectProduct}</p>}

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => send(true)} disabled={!ready || !!busy}
              className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
              {busy === "preview" ? o.previewing : o.preview}
            </Button>
            <Button type="button" variant="outline" onClick={reset} disabled={!!busy} className="min-h-[44px] border-border">{o.startOver}</Button>
          </div>
        </section>
      )}

      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {preview && (
        <section className="space-y-3" aria-labelledby="csv-step3">
          <h3 id="csv-step3" className="text-sm font-semibold text-foreground">{o.csvStep3}</h3>
          <p role="status" className="text-sm rounded-lg bg-muted/60 px-3 py-2">
            {fill(o.summary, { ...preview.summary })}
          </p>
          {preview.summary.total > preview.rows.length && <p className="text-xs text-muted-foreground">{o.previewLimited}</p>}
          <div className="relative overflow-x-auto rounded-lg border border-border max-h-96 overflow-y-auto">
            <table className="w-full text-xs min-w-[520px]">
              <thead className="bg-muted/60 sticky top-0">
                <tr className="text-left">
                  <th scope="col" className="px-2 py-2 font-medium">{o.row}</th>
                  <th scope="col" className="px-2 py-2 font-medium">{o.date}</th>
                  <th scope="col" className="px-2 py-2 font-medium">{o.product}</th>
                  <th scope="col" className="px-2 py-2 font-medium text-right">{o.quantity}</th>
                  <th scope="col" className="px-2 py-2 font-medium">{o.statusOk} / {o.statusError}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map(r => {
                  const raw = built[r.row - 1]
                  const order = r.status === "error" ? null : r.order
                  return (
                    <tr key={r.row} className="border-t border-border align-top">
                      <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{r.row}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{order?.ordered_at ?? raw?.ordered_at ?? ""}</td>
                      <td className="px-2 py-1.5">{productName(order?.product_id ?? raw?.product_id) ?? raw?._name ?? ""}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{order ? fmtQty(order.quantity, locale) : raw?.quantity ?? ""}</td>
                      <td className="px-2 py-1.5">
                        <span className={cn(
                          "inline-block rounded px-1.5 py-0.5 font-medium",
                          r.status === "ok" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                          r.status === "error" && "bg-red-500/10 text-red-700 dark:text-red-300",
                          r.status === "duplicate" && "bg-muted text-muted-foreground",
                        )}>
                          {r.status === "ok" ? o.statusOk : r.status === "error" ? o.statusError : o.statusDuplicate}
                        </span>
                        {r.status === "error" && <span className="block mt-0.5 text-red-700 dark:text-red-300">{errText(r.errors)}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Button type="button" onClick={() => send(false)} disabled={!!busy || preview.summary.ok === 0}
            className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
            {busy === "import" ? o.importing : fill(o.confirmImport, { n: preview.summary.ok })}
          </Button>
        </section>
      )}
    </div>
  )
}
