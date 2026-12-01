"use client"

// 주별 실적(실선) + 예측(점선) + 예측 범위(띠) — 수요 예측 화면 (b).
//
// 실적은 최근 26주(FORECAST_CONFIG.historyWeeksShown)만 그린다. 예측선이 실적 끝에서 이어지도록
// 마지막 실적 주에 예측값으로 실적값을 한 번 넣는다. 구간(lower/upper)이 null 인 주는 띠를 건너뛴다.
// 축·그리드·툴팁은 농업 차트 공통 스타일(charts/chart-theme.ts)을 쓴다.
import {
  ComposedChart, Line, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts"
import { FORECAST_CONFIG } from "@/lib/agri-forecast/config"
import type { ForecastResult } from "@/lib/agri-forecast/types"
import type { AgriForecastDict } from "@/lib/i18n/agri/forecast"
import {
  GRID_STROKE, TICK_FILL, CHART_HEIGHT, sizing, tooltipContentStyle, tooltipLabelStyle, tooltipItemStyle,
} from "@/components/agri/charts/chart-theme"
import { fmtQty, weekRange, weekShort } from "./forecast-api"

/** 실적 선 색 — 농업 차트 팔레트(lib/agri-params)의 하늘색, 예측은 같은 계열의 녹색(brand). */
const ACTUAL_COLOR = "#0ea5e9"
const FORECAST_COLOR = "#16a34a"

interface Point {
  week: string
  actual: number | null
  forecast: number | null
  band: [number, number] | null
}

export function buildForecastData(result: ForecastResult): Point[] {
  const hist = result.history.slice(-FORECAST_CONFIG.historyWeeksShown)
  const points: Point[] = hist.map(h => ({ week: h.week, actual: h.qty, forecast: null, band: null }))
  if (result.forecast.length && points.length) {
    // 실선 끝과 점선 시작을 잇는다.
    points[points.length - 1].forecast = points[points.length - 1].actual
  }
  for (const f of result.forecast) {
    points.push({
      week: f.week, actual: null, forecast: f.yhat,
      band: f.lower != null && f.upper != null ? [f.lower, f.upper] : null,
    })
  }
  return points
}

export function ForecastChart({ result, f, locale, unit }: {
  result: ForecastResult
  f: AgriForecastDict
  locale: string
  unit: string
}) {
  const s = sizing(false)
  const data = buildForecastData(result)
  const hasBand = data.some(p => p.band)
  const unitSuffix = unit ? ` ${unit}` : ""

  if (!data.length) {
    return (
      <div role="status" className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: CHART_HEIGHT }}>
        {f.chartEmpty}
      </div>
    )
  }

  return (
    <figure aria-label={f.chartTitle}>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
          <XAxis dataKey="week" tickFormatter={weekShort} tick={{ fill: TICK_FILL, fontSize: s.tick }}
            tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={40} />
          <YAxis tick={{ fill: TICK_FILL, fontSize: s.tick }} tickLine={false} axisLine={false} width={s.yWidth}
            allowDecimals={false} tickFormatter={(v: number) => fmtQty(v, locale)} />
          <Tooltip
            contentStyle={tooltipContentStyle(false)} labelStyle={tooltipLabelStyle} itemStyle={tooltipItemStyle}
            labelFormatter={(w) => weekRange(String(w))}
            formatter={(v, name) => {
              if (Array.isArray(v)) return [`${fmtQty(Number(v[0]), locale)}–${fmtQty(Number(v[1]), locale)}${unitSuffix}`, name]
              return [`${fmtQty(Number(v), locale)}${unitSuffix}`, name]
            }}
          />
          <Legend wrapperStyle={{ fontSize: s.legend }} />
          {hasBand && (
            <Area dataKey="band" name={f.band} stroke="none" fill={FORECAST_COLOR} fillOpacity={0.12}
              connectNulls={false} isAnimationActive={false} activeDot={false} />
          )}
          <Line dataKey="actual" name={f.actual} stroke={ACTUAL_COLOR} strokeWidth={s.stroke}
            dot={false} activeDot={{ r: s.activeDot }} connectNulls={false} isAnimationActive={false} />
          {result.forecast.length > 0 && (
            <Line dataKey="forecast" name={f.forecast} stroke={FORECAST_COLOR} strokeWidth={s.stroke}
              strokeDasharray="6 4" dot={{ r: 3 }} activeDot={{ r: s.activeDot }} connectNulls={false} isAnimationActive={false} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      {result.forecast.length === 0 && (
        <figcaption className="mt-2 text-xs text-muted-foreground text-center">{f.chartNoForecast}</figcaption>
      )}
    </figure>
  )
}
