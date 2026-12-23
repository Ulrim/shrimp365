"use client"

// 일적산광량(DLI) 카드 — 고른 베드가 최근 8일 동안 하루에 받은 빛의 양(lib/agri-dli.ts).
//
// 광량(PPFD) 값이 하나라도 있는 베드에만 그린다. 목표 범위는 농가가 베드마다 넣는다 — 작물·생육 단계마다
// 다르고, 검증된 작물별 기준표를 아직 갖추지 못해 기본값을 두지 않는다. 목표는 이 기기에만 저장된다.
import { useEffect, useId, useState } from "react"
import { Bar, BarChart, Cell, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAgriT } from "@/lib/i18n-context"
import { getPpfdSeries } from "@/lib/db"
import { dliStatus, summarizeDli, type DliDay, type DliStatus } from "@/lib/agri-dli"
import { cn } from "@/lib/utils"

type Target = [number, number]
const KEY = (tankId: string) => `farm365.dliTarget.${tankId}`
const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(v[k] ?? ""))
const fmt = (n: number) => n.toFixed(1)

function readTarget(tankId: string): Target | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(tankId)) ?? "null")
    return Array.isArray(v) && v.length === 2 && v.every(x => typeof x === "number" && x > 0) && v[0] < v[1] ? [v[0], v[1]] : null
  } catch { return null }
}

const STATUS_CLS: Record<DliStatus, string> = {
  low: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  ok: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  high: "bg-sky-500/15 text-sky-800 dark:text-sky-300",
}
const BAR = { low: "#d97706", ok: "#16a34a", high: "#0284c7", none: "#84cc16" }

export function DliCard({ tankId, tankName, now, mock = false }: { tankId: string; tankName: string; now: Date | null; mock?: boolean }) {
  const { dli: d } = useAgriT()
  const id = useId()
  const [data, setData] = useState<{ tankId: string; at: number; points: { recorded_at: string; ppfd: number | null }[] } | null>(null)
  const [target, setTarget] = useState<{ tankId: string; value: Target | null } | null>(null)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ min: "", max: "" })
  const [formError, setFormError] = useState(false)

  useEffect(() => {
    if (mock || !tankId) return
    let alive = true
    getPpfdSeries(tankId).then(points => { if (alive) setData({ tankId, at: Date.now(), points }) })
    return () => { alive = false }
  }, [tankId, now, mock])

  // localStorage 는 브라우저에만 있다 — 그린 뒤에 읽는다.
  useEffect(() => {
    const value = readTarget(tankId)
    const t = setTimeout(() => setTarget({ tankId, value }), 0)
    return () => clearTimeout(t)
  }, [tankId])

  if (!data || data.tankId !== tankId || !data.points.length) return null
  const s = summarizeDli(data.points, now?.getTime() ?? data.at)
  if (!s.days.length) return null
  const range = target?.tankId === tankId ? target.value : null

  function openEditor() {
    setForm({ min: range ? String(range[0]) : "", max: range ? String(range[1]) : "" })
    setFormError(false)
    setEditing(true)
  }
  function save() {
    const min = Number(form.min), max = Number(form.max)
    if (!(min > 0 && max > 0 && min < max && max <= 100)) { setFormError(true); return }
    try { localStorage.setItem(KEY(tankId), JSON.stringify([min, max])) } catch {}
    setTarget({ tankId, value: [min, max] })
    setEditing(false)
  }
  function clear() {
    try { localStorage.removeItem(KEY(tankId)) } catch {}
    setTarget({ tankId, value: null })
    setEditing(false)
  }

  const stat = (label: string, day: DliDay | null, sub?: string, compare = true) => (
    <div className="rounded-lg bg-muted/50 px-3 py-2 min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      {day ? (
        <>
          <p className="text-xl font-semibold tabular-nums">{fmt(day.dli)} <span className="text-xs font-normal text-muted-foreground">{d.unit}</span></p>
          {compare && range && day.full && (
            <span className={cn("inline-block mt-0.5 rounded px-1.5 py-0.5 text-xs font-medium", STATUS_CLS[dliStatus(day.dli, range)])}>
              {d[dliStatus(day.dli, range)]}
            </span>
          )}
          {!day.full && <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">{fill(d.partial, { pct: Math.round((day.buckets / day.possible) * 100) })}</p>}
          {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
        </>
      ) : <p className="text-sm text-muted-foreground mt-1">{d.noData}</p>}
    </div>
  )

  const chart = s.days.map(day => ({ ...day, label: day.date.slice(5).replace("-", "/") }))
  const isToday = (date: string) => date === s.today?.date
  // 오늘과 측정이 빠진 날은 판정하지 않는다 — 실제보다 낮게 나와 '모자람'으로 잘못 보인다.
  const barColor = (day: DliDay) => (!range || isToday(day.date) || !day.full ? BAR.none : BAR[dliStatus(day.dli, range)])

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sun className="w-4 h-4 text-lime-600" aria-hidden="true" />{d.title}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{fill(d.subtitle, { bed: tankName })}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {stat(d.yesterday, s.yesterday)}
          {stat(d.avg7, s.avg7 === null ? null : { date: "", dli: s.avg7, buckets: 1, possible: 1, full: true }, fill(d.avg7Days, { n: s.avg7Days }))}
          {stat(d.today, s.today, d.todayNote, false)}
        </div>

        <div className="h-40" role="img" aria-label={d.chartAria}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
              <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={40} />
              {range && <ReferenceArea y1={range[0]} y2={range[1]} fill="#16a34a" fillOpacity={0.08} />}
              <Tooltip formatter={(v) => [`${fmt(Number(v))} ${d.unit}`, d.title]} />
              <Bar dataKey="dli" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {chart.map(day => <Cell key={day.date} fill={barColor(day)} fillOpacity={day.full && !isToday(day.date) ? 1 : 0.4} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs text-muted-foreground">{d.partialLegend}</p>

        <div className="border-t border-border pt-3 space-y-2">
          {!editing ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm">
                <span className="text-muted-foreground">{d.target}: </span>
                {range ? <span className="font-medium tabular-nums">{fmt(range[0])}–{fmt(range[1])} {d.unit}</span> : <span className="text-muted-foreground">{d.targetNone}</span>}
              </p>
              <Button type="button" variant="outline" size="sm" className="min-h-[44px] border-border" onClick={openEditor}>{d.targetEdit}</Button>
            </div>
          ) : (
            <div className="space-y-2">
              <p id={`${id}-help`} className="text-xs text-muted-foreground">{d.targetHelp}</p>
              <div className="flex flex-wrap items-end gap-2">
                {(["min", "max"] as const).map(k => (
                  <div key={k} className="space-y-1 w-28">
                    <Label htmlFor={`${id}-${k}`}>{k === "min" ? d.targetMin : d.targetMax}</Label>
                    <Input id={`${id}-${k}`} inputMode="decimal" value={form[k]} className="min-h-[44px]"
                      aria-describedby={`${id}-help`} aria-invalid={formError}
                      onChange={e => { setForm(f => ({ ...f, [k]: e.target.value })); setFormError(false) }} />
                  </div>
                ))}
                <Button type="button" className="min-h-[44px] bg-brand hover:bg-brand-hover text-white" onClick={save}>{d.targetSave}</Button>
                {range && <Button type="button" variant="ghost" className="min-h-[44px]" onClick={clear}>{d.targetClear}</Button>}
              </div>
              {formError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{d.targetInvalid}</p>}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
