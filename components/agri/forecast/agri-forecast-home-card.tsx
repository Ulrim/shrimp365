"use client"

// 홈 `/farm365/home` 의 "다음 주 예상 수요" 카드.
//
// 홈의 나머지(베드 현황)가 그려진 뒤에 마운트되어 따로 불러온다 — 요약 API 는 품목마다 예측을
// 돌려 느릴 수 있어서, 이 카드가 홈을 붙잡으면 안 된다. 실패하면 조용한 한 줄만 남긴다.
// 품목은 최대 3개, 데이터가 모자라면 숫자 대신 "데이터 부족 — n/8주 기록".
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowDownRight, ArrowUpRight, ChevronRight, Minus, TrendingUp } from "lucide-react"
import { FORECAST_CONFIG } from "@/lib/agri-forecast/config"
import { useAgriT, useT } from "@/lib/i18n-context"
import { cn } from "@/lib/utils"
import { AgriApiError, adviceText, agriApi, fill, fmtQty, type ForecastSummary } from "./forecast-api"

const SHOW = 3
const TIMEOUT_MS = 30_000

type State =
  | { status: "loading" }
  | { status: "setup" }
  | { status: "error" }
  | { status: "ready"; products: ForecastSummary[] }

export function AgriForecastHomeCard() {
  const { forecast: f } = useAgriT()
  const { locale } = useT()
  const [state, setState] = useState<State>({ status: "loading" })

  useEffect(() => {
    let alive = true
    agriApi<{ products: ForecastSummary[] }>("/forecast", { signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then(res => { if (alive) setState({ status: "ready", products: res.products ?? [] }) })
      .catch(e => { if (alive) setState({ status: e instanceof AgriApiError && e.setup ? "setup" : "error" }) })
    return () => { alive = false }
  }, [])

  const shell = (children: ReactNode) => (
    <section className="bg-card border border-border rounded-2xl p-4 shadow-sm" aria-labelledby="home-forecast-title">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 id="home-forecast-title" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4" aria-hidden="true" />{f.homeTitle}
        </h2>
      </div>
      {children}
    </section>
  )

  const cta = (
    <Link href="/farm365/forecast"
      className="flex items-center justify-between gap-2 min-h-[44px] mt-2 pt-2 border-t border-border text-sm font-medium text-brand-fg hover:underline">
      {f.homeCta}<ChevronRight className="w-4 h-4" aria-hidden="true" />
    </Link>
  )

  if (state.status === "loading") {
    return shell(<div className="h-16 rounded-xl bg-muted animate-pulse" role="status" aria-busy="true" aria-label={f.loadingAria} />)
  }
  if (state.status === "error") {
    return shell(<><p className="text-sm text-muted-foreground">{f.homeUnavailable}</p>{cta}</>)
  }
  if (state.status === "setup") {
    return shell(<><p className="text-sm text-muted-foreground">{f.homeSetup}</p>{cta}</>)
  }
  if (state.products.length === 0) {
    return shell(<><p className="text-sm text-muted-foreground">{f.homeNoProducts}</p>{cta}</>)
  }

  const shown = state.products.slice(0, SHOW)
  const rest = state.products.length - shown.length

  return shell(
    <>
      <ul className="divide-y divide-border">
        {shown.map(p => {
          const unit = p.product.unit
          const head = (
            <span className="text-sm font-medium text-foreground truncate">{p.product.name}</span>
          )
          if (p.tier === "insufficient" || !p.next) {
            return (
              <li key={p.product.id} className="py-2 flex items-center justify-between gap-3">
                {head}
                <span className="text-xs text-amber-700 dark:text-amber-300 text-right">
                  {fill(f.homeInsufficient, { n: p.historyWeeks, need: FORECAST_CONFIG.minWeeksBasic })}
                </span>
              </li>
            )
          }
          const diff = p.lastActual != null ? p.next.yhat - p.lastActual : null
          const Icon = diff == null || Math.abs(diff) < 0.5 ? Minus : diff > 0 ? ArrowUpRight : ArrowDownRight
          const g = p.gap.find(x => x.week === p.next!.week) ?? p.gap[0]
          return (
            <li key={p.product.id} className="py-2 space-y-0.5">
              <div className="flex items-center justify-between gap-3">
                {head}
                <span className="text-lg font-bold tabular-nums text-foreground whitespace-nowrap">
                  {fmtQty(p.next.yhat, locale)}<span className="text-xs font-medium text-muted-foreground ml-0.5">{unit}</span>
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {p.lastActual != null ? fill(f.homeLastWeek, { n: `${fmtQty(p.lastActual, locale)}${unit}` }) : f.noLastWeek}
                </span>
                {g && g.advice !== "no_forecast" && (
                  <span className={cn(
                    "text-right",
                    g.advice === "plant_more" && "text-red-600 dark:text-red-400",
                    g.advice === "hold" && "text-amber-600 dark:text-amber-400",
                  )}>
                    {adviceText(g, f, locale, unit)}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {rest > 0 && <p className="text-xs text-muted-foreground mt-1">{fill(f.homeMore, { n: rest })}</p>}
      {cta}
    </>,
  )
}
