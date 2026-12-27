"use client"

// 외부 지표 — 수요 예측 화면 (e).
//
// 도매가격·거래량·검색 관심도는 품목별로 사람이 올린 CSV(API 키 없음), 평균기온·공휴일은
// 배치가 자동으로 모은다(collected 의 job 'weather'·'holidays'). 작은 차트마다 마지막 값과
// 자료 상태(마지막 수집 시각·올린 건수)를 붙이고, 소유자에게는 올리기·지우기 단추를 준다.
import { useState } from "react"
import { LineChart, Line, ResponsiveContainer, YAxis, Tooltip } from "recharts"
import { CalendarDays, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import { tooltipContentStyle, tooltipItemStyle, tooltipLabelStyle } from "@/components/agri/charts/chart-theme"
import {
  agriApi, errorText, fill, fmtQty, fmtTime, weekRange, type IndicatorImportResult, type ProductView,
} from "./forecast-api"
import { CsvFileInput, CsvSample, type CsvTable } from "./csv-file-input"

type Uploadable = "wholesale_price" | "volume" | "search"
type SeriesKey = Uploadable | "tavg"

const SERIES: { key: SeriesKey; field: keyof ProductView["indicators"]; color: string }[] = [
  { key: "wholesale_price", field: "wholesalePrice", color: "#8b5cf6" },
  { key: "volume",          field: "volume",         color: "#6366f1" },
  { key: "search",          field: "searchRatio",    color: "#0ea5e9" },
  { key: "tavg",            field: "tavg",           color: "#f59e0b" },
]

const MAX_ROWS = 5000

export function IndicatorPanel({ view, f, locale, onChanged }: {
  view: ProductView
  f: AgriForecastDict
  locale: string
  onChanged: (message: string) => void
}) {
  const [uploadFor, setUploadFor] = useState<Uploadable | null>(null)
  const [removeFor, setRemoveFor] = useState<Uploadable | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const ind = view.indicators
  const collected = (job: string) => view.collected.find(c => c.job === job)
  const uploads = (key: string) => view.uploads.find(u => u.indicator === key)

  const collectLine = (job: string) => {
    const c = collected(job)
    if (!c) return <span>{f.neverCollected}</span>
    return c.ok
      ? <span>{fill(f.lastCollected, { time: fmtTime(c.at, locale) })}</span>
      : <span className="text-amber-600 dark:text-amber-400">{fill(f.collectFailed, { time: fmtTime(c.at, locale) })}</span>
  }

  async function remove() {
    if (!removeFor) return
    setRemoving(true)
    setRemoveError(null)
    try {
      await agriApi(`/indicators/import?productId=${encodeURIComponent(view.product.id)}&indicator=${removeFor}`, { method: "DELETE" })
      setRemoveFor(null)
      onChanged(f.removed)
    } catch (e) {
      setRemoveError(errorText(e, f))
    } finally {
      setRemoving(false)
    }
  }

  const holidays = ind.weeks.map((w, i) => ({ week: w, name: ind.holiday[i] })).filter(h => h.name)

  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base text-foreground">{f.indTitle}</CardTitle>
        <p className="text-xs text-muted-foreground">{f.indSub}</p>
      </CardHeader>
      <CardContent className="pt-0 space-y-4">
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SERIES.map(s => {
            const values = ind[s.field] as (number | null)[]
            const data = ind.weeks.map((w, i) => ({ week: w, v: values[i] ?? null }))
            const last = [...values].reverse().find(v => v != null) ?? null
            const label = f.ind[s.key]
            const up = s.key !== "tavg" ? uploads(s.key) : undefined
            return (
              <li key={s.key} className="rounded-xl border border-border p-3 space-y-2 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-foreground truncate">{label}</p>
                  <p className="text-xs text-muted-foreground tabular-nums shrink-0">
                    {last == null ? f.noData : fill(f.latest, { v: fmtQty(last, locale) })}
                  </p>
                </div>
                {last == null ? (
                  <div className="h-16 rounded-lg bg-muted/50 flex items-center justify-center text-xs text-muted-foreground">{f.noData}</div>
                ) : (
                  <div className="h-16" aria-hidden="true">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
                        <YAxis hide domain={["auto", "auto"]} />
                        <Tooltip
                          contentStyle={tooltipContentStyle(false)} labelStyle={tooltipLabelStyle} itemStyle={tooltipItemStyle}
                          labelFormatter={(_, p) => (p?.[0]?.payload?.week ? weekRange(String(p[0].payload.week)) : "")}
                          formatter={(v) => [fmtQty(Number(v), locale), label]}
                        />
                        <Line dataKey="v" stroke={s.color} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {s.key === "tavg"
                    ? <>{f.autoCollected} · {collectLine("weather")}</>
                    : up ? fill(f.uploadedStatus, { count: up.count, date: up.last }) : f.notUploaded}
                </p>
                {s.key !== "tavg" && (
                  <>
                    <p className="text-xs text-muted-foreground/90">{f.howTo[s.key]}</p>
                    {view.canWrite && (
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setUploadFor(s.key as Uploadable)}
                          className="min-h-[44px] gap-2 border-border">
                          <Upload className="w-4 h-4" aria-hidden="true" />{f.upload}
                        </Button>
                        {up && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => { setRemoveError(null); setRemoveFor(s.key as Uploadable) }}
                            className="min-h-[44px] gap-2 text-muted-foreground" aria-label={`${label} — ${f.removeUpload}`}>
                            <Trash2 className="w-4 h-4" aria-hidden="true" />{f.removeUpload}
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ul>

        <div className="rounded-xl border border-border p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm font-medium text-foreground flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-muted-foreground" aria-hidden="true" />{f.holidaysTitle}
            </p>
            <p className="text-xs text-muted-foreground">{f.autoCollected} · {collectLine("holidays")}</p>
          </div>
          {holidays.length === 0 ? (
            <p className="text-xs text-muted-foreground">{f.noHolidays}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {holidays.map(h => (
                <li key={h.week} className="text-xs rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 px-2.5 py-1">
                  {weekRange(h.week)} · {h.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>

      <IndicatorUploadDialog
        indicator={uploadFor}
        productId={view.product.id}
        f={f}
        onClose={() => setUploadFor(null)}
        onDone={msg => { setUploadFor(null); onChanged(msg) }}
      />

      <Dialog open={!!removeFor} onOpenChange={o => { if (!o && !removing) setRemoveFor(null) }}>
        <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{f.removeConfirmTitle}</DialogTitle>
            <DialogDescription>{removeFor ? fill(f.removeConfirmMsg, { name: f.ind[removeFor] }) : ""}</DialogDescription>
          </DialogHeader>
          {removeError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{removeError}</p>}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRemoveFor(null)} disabled={removing} className="min-h-[44px] border-border">{f.cancel}</Button>
            <Button onClick={remove} disabled={removing} className="min-h-[44px] bg-red-600 hover:bg-red-700 text-white">{f.delete}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

// ── 지표 올리기 대화상자 ────────────────────────────────────────────────

/** 날짜 열 짐작 — 머리글 이름, 없으면 첫 열. */
function guessDateColumn(header: string[]): number {
  const i = header.findIndex(h => /(날짜|일자|기간|date|day|week)/i.test(h))
  return i === -1 ? 0 : i
}

/** 값 열 짐작 — 날짜 열이 아닌 첫 숫자 열(가격 표의 쉼표·원 표기도 숫자로 본다). */
function guessValueColumn(table: CsvTable, dateCol: number): number {
  const sample = table.rows.slice(0, 20)
  for (let j = 0; j < table.header.length; j++) {
    if (j === dateCol) continue
    const numeric = sample.filter(r => /^-?[\d,]+(\.\d+)?\s*(원)?$/.test((r[j] ?? "").trim())).length
    if (numeric >= Math.max(1, sample.length / 2)) return j
  }
  return dateCol === 0 ? 1 : 0
}

function IndicatorUploadDialog({ indicator, productId, f, onClose, onDone }: {
  indicator: Uploadable | null
  productId: string
  f: AgriForecastDict
  onClose: () => void
  onDone: (message: string) => void
}) {
  return (
    <Dialog open={!!indicator} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto">
        {indicator && <UploadBody key={indicator} indicator={indicator} productId={productId} f={f} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  )
}

function UploadBody({ indicator, productId, f, onClose, onDone }: {
  indicator: Uploadable
  productId: string
  f: AgriForecastDict
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [table, setTable] = useState<CsvTable | null>(null)
  const [dateCol, setDateCol] = useState(0)
  const [valueCol, setValueCol] = useState(1)
  const [preview, setPreview] = useState<IndicatorImportResult["summary"] | null>(null)
  const [busy, setBusy] = useState<"preview" | "upload" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const name = f.ind[indicator]

  function loaded(t: CsvTable) {
    const d = guessDateColumn(t.header)
    setTable(t)
    setDateCol(d)
    setValueCol(guessValueColumn(t, d))
    setPreview(null)
    setError(null)
  }

  const rows = () => (table?.rows ?? []).map(r => ({ date: (r[dateCol] ?? "").trim(), value: (r[valueCol] ?? "").trim() }))

  async function send(dryRun: boolean) {
    if (!table) return
    setBusy(dryRun ? "preview" : "upload")
    setError(null)
    try {
      const res = await agriApi<IndicatorImportResult>("/indicators/import", {
        method: "POST", json: { product_id: productId, indicator, rows: rows(), dryRun },
      })
      if (dryRun) setPreview(res.summary)
      else onDone(fill(f.uploadDone, { ok: res.summary.ok }))
    } catch (e) {
      setError(errorText(e, f))
    } finally {
      setBusy(null)
    }
  }

  const colSelect = (id: string, label: string, value: number, set: (n: number) => void) => (
    <div className="space-y-1.5 min-w-0">
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <Select value={String(value)} onValueChange={v => { set(Number(v)); setPreview(null) }}>
        <SelectTrigger id={id} className="min-h-[44px] bg-muted border-border"><SelectValue /></SelectTrigger>
        <SelectContent className="bg-popover border-border">
          {table!.header.map((h, i) => <SelectItem key={i} value={String(i)}>{h}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )

  return (
    <>
      <DialogHeader>
        <DialogTitle>{fill(f.uploadTitle, { name })}</DialogTitle>
        <DialogDescription>{f.howTo[indicator]}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <CsvFileInput label={f.chooseFile} help={f.fileHelp} maxRows={MAX_ROWS}
          messages={{ parseFailed: f.parseFailed, tooManyRows: f.tooManyRows, emptyFile: f.emptyFile }}
          onLoaded={loaded} disabled={!!busy} />
        {table && (
          <>
            <CsvSample table={table} title={f.filePreview} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {colSelect("ind-date-col", f.dateColumn, dateCol, setDateCol)}
              {colSelect("ind-value-col", f.valueColumn, valueCol, setValueCol)}
            </div>
            {preview && (
              <p role="status" className="text-sm rounded-lg bg-muted/60 px-3 py-2">
                {fill(f.previewSummary, { ok: preview.ok, errors: preview.errors, first: preview.first ?? "–", last: preview.last ?? "–" })}
              </p>
            )}
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </div>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose} disabled={!!busy} className="min-h-[44px] border-border">{f.cancel}</Button>
        {!preview ? (
          <Button onClick={() => send(true)} disabled={!table || !!busy || dateCol === valueCol}
            className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
            {busy === "preview" ? f.previewing : f.preview}
          </Button>
        ) : (
          <Button onClick={() => send(false)} disabled={!!busy || preview.ok === 0}
            className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
            {busy === "upload" ? f.uploading : f.confirmUpload}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
