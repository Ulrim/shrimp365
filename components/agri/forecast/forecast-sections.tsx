"use client"

// 수요 예측 화면의 조각들 — 요약(a)·요인(c)·과부족 표(d)·데이터 상태(f).
// 차트(b)는 forecast-chart.tsx, 외부 지표(e)는 indicator-panel.tsx.
import { Fragment } from "react"
import Link from "next/link"
import { ArrowDownRight, ArrowUpRight, Minus, RefreshCw, AlertTriangle, Info, ClipboardList } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FORECAST_CONFIG } from "@/lib/agri-forecast/config"
import type { Driver } from "@/lib/agri-forecast/types"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import { cn } from "@/lib/utils"
import { adviceText, driverText, fill, fmtQty, fmtTime, weekRange, type ProductView } from "./forecast-api"

const NEED = FORECAST_CONFIG.minWeeksBasic

// ── (a) 요약 ─────────────────────────────────────────────────────────────

export function SummaryCard({ view, f, locale, recomputing, onRecompute }: {
  view: ProductView
  f: AgriForecastDict
  locale: string
  recomputing: boolean
  onRecompute: () => void
}) {
  const r = view.result
  const unit = view.product.unit
  const last = r.history.length ? r.history[r.history.length - 1] : null
  const next = r.forecast[0] ?? null

  const footer = (
    <div className="flex items-center justify-between gap-2 flex-wrap pt-3 border-t border-border">
      <p className="text-xs text-muted-foreground">
        {view.runAt ? fill(f.computedAt, { time: fmtTime(view.runAt, locale) }) : f.notComputed}
      </p>
      {view.canWrite && (
        <Button type="button" variant="outline" size="sm" onClick={onRecompute} disabled={recomputing}
          className="min-h-[44px] gap-2 border-border">
          <RefreshCw className={cn("w-4 h-4", recomputing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
          {recomputing ? f.recomputing : f.recompute}
        </Button>
      )}
    </div>
  )

  const tierBadge = (
    <span className={cn(
      "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium border",
      r.tier === "insufficient"
        ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25"
        : "bg-brand-a10 text-brand-fg border-brand-a25",
    )}>
      {f.tier[r.tier]}
    </span>
  )

  // 데이터 부족 — 숫자(예측)를 내지 않는다. 기록한 주 수와 참고값만.
  if (r.tier === "insufficient" || !next) {
    // 엔진(tierOf)과 같이 발주가 실제로 있던 주를 센다
    const recorded = r.historyWeeks - r.emptyWeeks.length
    const pct = Math.min(100, Math.round((recorded / NEED) * 100))
    return (
      <Card className="bg-card border-border">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-muted-foreground">{f.nextWeek}</h2>
            {tierBadge}
          </div>
          <p className="text-sm text-foreground">{fill(f.insufficientBody, { need: NEED })}</p>
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{fill(f.weeksProgress, { n: recorded, need: NEED })}</span>
              <span className="tabular-nums">{pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar"
              aria-valuemin={0} aria-valuemax={NEED} aria-valuenow={Math.min(recorded, NEED)}
              aria-label={fill(f.weeksProgress, { n: recorded, need: NEED })}>
              <div className="h-full bg-brand rounded-full" style={{ width: `${pct}%` }} />
            </div>
          </div>
          {r.recentAverage != null ? (
            <p className="text-sm text-muted-foreground">{fill(f.recentAvg, { n: fmtQty(r.recentAverage, locale), unit })}</p>
          ) : r.historyWeeks === 0 ? (
            <p className="text-sm text-muted-foreground">{f.noOrdersYet}</p>
          ) : null}
          {view.canWrite && (
            <Link href="/farm365/record/orders"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-brand text-white text-sm font-medium hover:bg-brand-hover transition-colors duration-200">
              <ClipboardList className="w-4 h-4" aria-hidden="true" />{f.ctaOrders}
            </Link>
          )}
          {footer}
        </CardContent>
      </Card>
    )
  }

  const diff = last ? next.yhat - last.qty : null
  const diffPct = last && last.qty > 0 && diff != null ? Math.round((diff / last.qty) * 100) : null
  const DiffIcon = diff == null || Math.abs(diff) < 0.5 ? Minus : diff > 0 ? ArrowUpRight : ArrowDownRight

  return (
    <Card className="bg-card border-border">
      <CardContent className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-semibold text-muted-foreground">
            {f.nextWeek} <span className="font-normal">· {fill(f.weekOf, { range: weekRange(next.week) })}</span>
          </h2>
          {tierBadge}
        </div>
        <div className="flex items-end gap-x-4 gap-y-1 flex-wrap">
          <p className="text-4xl font-bold tabular-nums text-foreground">
            {fmtQty(next.yhat, locale)}<span className="text-lg font-semibold text-muted-foreground ml-1">{unit}</span>
          </p>
          {diff != null && last ? (
            <p className="text-sm text-muted-foreground flex items-center gap-1 pb-1">
              <DiffIcon className="w-4 h-4" aria-hidden="true" />
              <span className="tabular-nums font-medium text-foreground">
                {diff > 0 ? "+" : diff < 0 ? "−" : "±"}{fmtQty(Math.abs(diff), locale)}{unit}
                {diffPct != null && ` (${diffPct > 0 ? "+" : ""}${diffPct}%)`}
              </span>
              <span>{fill(f.vsLastWeek, { n: fmtQty(last.qty, locale), unit })}</span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground pb-1">{f.noLastWeek}</p>
          )}
        </div>
        {next.lower != null && next.upper != null && (
          <p className="text-sm text-muted-foreground">
            {fill(f.range, { lo: fmtQty(next.lower, locale), hi: fmtQty(next.upper, locale), unit })}
          </p>
        )}
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-muted/50 p-3">
            <dt className="text-xs text-muted-foreground">{f.method}</dt>
            <dd className="font-medium text-foreground mt-0.5">{r.model ? f.model[r.model] : "–"}</dd>
          </div>
          <div className="rounded-xl bg-muted/50 p-3">
            <dt className="text-xs text-muted-foreground">{f.accuracy}</dt>
            <dd className="font-medium text-foreground mt-0.5">
              {r.score?.mape != null ? fill(f.mapeValue, { pct: (r.score.mape * 100).toFixed(1) }) : f.mapeNull}
            </dd>
          </div>
        </dl>
        {r.fellBackToBaseline && (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />{f.fellBack}
          </p>
        )}
        {footer}
      </CardContent>
    </Card>
  )
}

// ── (c) 요인 ─────────────────────────────────────────────────────────────

export function DriversCard({ drivers, f, locale, unit }: { drivers: Driver[]; f: AgriForecastDict; locale: string; unit: string }) {
  const top = drivers.slice(0, 3)
  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2"><CardTitle className="text-base text-foreground">{f.driversTitle}</CardTitle></CardHeader>
      <CardContent className="pt-0">
        {top.length === 0 ? (
          <p className="text-sm text-muted-foreground">{f.driversEmpty}</p>
        ) : (
          <ul className="space-y-2">
            {top.map((d, i) => {
              const Icon = d.direction === "up" ? ArrowUpRight : d.direction === "down" ? ArrowDownRight : Minus
              const model = d.basis === "model"
              return (
                <li key={`${d.code}-${i}`} className={cn(
                  "flex items-start gap-3 rounded-xl p-3 border",
                  model ? "border-border bg-muted/40" : "border-dashed border-border",
                )}>
                  <span className={cn(
                    "w-8 h-8 shrink-0 rounded-lg flex items-center justify-center",
                    model ? "bg-brand-a10 text-brand-fg" : "bg-muted text-muted-foreground",
                  )} aria-hidden="true">
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{driverText(d, f, locale, unit)}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {model ? `${f.basisModel} · ${f.effect[d.direction]}` : f.basisReference}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

// ── (d) 주별 과부족 ──────────────────────────────────────────────────────

export function GapCard({ view, f, locale }: { view: ProductView; f: AgriForecastDict; locale: string }) {
  const kit = view.product.kind === "kit"
  const unit = view.product.unit
  const rows = view.gap
  const empty = rows.length === 0 || rows.every(g => g.advice === "no_forecast")
  const riskBeds = (week: string) =>
    (view.supply.find(s => s.week === week)?.beds ?? []).filter(b => b.anomaly).map(b => b.name)

  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2">
        <CardTitle className="text-base text-foreground">{kit ? f.gapTitleKit : f.gapTitle}</CardTitle>
        <p className="text-xs text-muted-foreground">{kit ? f.supplyNoteKit : f.supplyNoteCrop}</p>
      </CardHeader>
      <CardContent className="pt-0">
        {empty ? (
          <p className="text-sm text-muted-foreground">{f.gapEmpty}</p>
        ) : (
          <div className="relative overflow-x-auto -mx-1 px-1">
            <table className="w-full text-sm sm:min-w-[480px]">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b border-border">
                  <th scope="col" className="py-2 pr-3 font-medium whitespace-nowrap">{f.colWeek}</th>
                  <th scope="col" className="py-2 pr-3 font-medium text-right whitespace-nowrap">{f.colDemand}</th>
                  {!kit && <th scope="col" className="py-2 pr-3 font-medium text-right whitespace-nowrap">{f.colSupply}</th>}
                  {!kit && <th scope="col" className="py-2 pr-3 font-medium text-right whitespace-nowrap">{f.colGap}</th>}
                  <th scope="col" className="py-2 font-medium hidden sm:table-cell">{f.colAdvice}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(g => {
                  const beds = riskBeds(g.week)
                  const gapLabel = g.gap == null ? "–"
                    : g.advice === "plant_more" ? fill(f.gapShort, { n: fmtQty(g.gap, locale) })
                    : g.advice === "hold" ? fill(f.gapOver, { n: fmtQty(Math.abs(g.gap), locale) })
                    : f.gapEven
                  const advice = (
                    <>
                      <p>{adviceText(g, f, locale, unit)}</p>
                      {g.delayRisk && (
                        <p className="mt-1 inline-flex items-start gap-1 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 px-2 py-1 text-xs">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
                          <span>{f.delayRisk}{beds.length > 0 && ` — ${fill(f.delayRiskBeds, { beds: beds.join(", ") })}`}</span>
                        </p>
                      )}
                    </>
                  )
                  // 휴대폰에서는 권고를 숫자 줄 아래 한 줄로 내린다 — 열로 두면 표가 가로로 잘린다.
                  return (
                    <Fragment key={g.week}>
                    <tr className="border-b border-border last:border-0 align-top max-sm:border-b-0">
                      <th scope="row" className="py-2.5 pr-3 font-medium text-foreground whitespace-nowrap">{weekRange(g.week)}</th>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{fmtQty(g.demand, locale)}</td>
                      {!kit && <td className="py-2.5 pr-3 text-right tabular-nums">{fmtQty(g.supply, locale)}</td>}
                      {!kit && (
                        <td className={cn(
                          "py-2.5 pr-3 text-right tabular-nums whitespace-nowrap font-medium",
                          g.advice === "plant_more" && "text-red-600 dark:text-red-400",
                          g.advice === "hold" && "text-amber-600 dark:text-amber-400",
                        )}>{gapLabel}</td>
                      )}
                      <td className="py-2.5 hidden sm:table-cell">{advice}</td>
                    </tr>
                    <tr className="sm:hidden border-b border-border last:border-0">
                      <td colSpan={kit ? 2 : 4} className="pb-2.5 pt-0 text-[13px] text-muted-foreground">{advice}</td>
                    </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ── (f) 데이터 상태 ──────────────────────────────────────────────────────

export function DataStatusCard({ view, f }: { view: ProductView; f: AgriForecastDict }) {
  const r = view.result
  // 발주가 있던 주 — 엔진의 데이터 부족 판정과 같은 수
  const recorded = r.historyWeeks - r.emptyWeeks.length
  const remaining = r.tier === "insufficient" ? Math.max(0, NEED - recorded) : 0
  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2"><CardTitle className="text-base text-foreground">{f.statusTitle}</CardTitle></CardHeader>
      <CardContent className="pt-0 space-y-2 text-sm">
        <p className="text-foreground">{fill(f.historyWeeks, { n: r.historyWeeks })}</p>
        {remaining > 0 && <p className="text-amber-700 dark:text-amber-300">{fill(f.needWeeks, { n: remaining })}</p>}
        {r.emptyWeeks.length === 0 ? (
          <p className="text-muted-foreground">{f.noEmptyWeeks}</p>
        ) : (
          <p className="text-foreground">
            {fill(f.emptyWeeks, { n: r.emptyWeeks.length })}
            <span className="text-muted-foreground"> · {fill(f.emptyWeeksList, {
              list: r.emptyWeeks.slice(0, 4).map(weekRange).join(", ") + (r.emptyWeeks.length > 4 ? " …" : ""),
            })}</span>
          </p>
        )}
        <p className="text-xs text-muted-foreground">{f.emptyAsZero}</p>
      </CardContent>
    </Card>
  )
}
