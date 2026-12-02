"use client"

// 노지 월간 리포트 `/daumlabs/field/report` — docs/plans/ofdf-m5-m7.md 3장.
//
// 서버에 **수신된 판단**(field_risk_judgements)을 DB 함수 field_monthly_report 로 한 달치
// 집계해 보인다. 세는 법은 supabase/migrations/field_report.sql 머리에 있고, 화면의
// "숫자를 세는 법" 접기가 그것을 문장으로 옮긴다. 읽기 전용이다.
//
// 지키는 것:
//   - 판단 0건인 달은 타일·표를 그리지 않는다. "자료 없음" 한 장뿐 — 0 이나 — 로 채운
//     리포트 모양을 만들지 않는다(없는 숫자를 그리지 않는다).
//   - 권고모드 비율이 mode 칸 없이 신뢰도로 **산출**된 값이면 "산출값" 꼬리표를 붙인다.
//   - 가동률은 "판단 수신 가동률"이다. 사업계획서의 수집·저장률(98%)과 다른 지표임을 적는다.
//   - 함수가 아직 없으면(field_report.sql 미실행) 깨지지 않고 그 SQL 을 실행하라고 안내한다.
import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Activity, ArrowLeft, Ban, ChevronDown, ClipboardCheck, Database, FileBarChart, Hand, Inbox, Sprout, Zap } from "lucide-react"
import { useAgriT } from "@/lib/i18n-context"
import { getFieldMonthlyReport } from "@/lib/db"
import { FIELD_RISK_TYPES } from "@/lib/i18n/agri/openfield"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError, AgriSpinner } from "@/components/agri/agri-load-state"
import { FieldBedSelect, useFieldBeds } from "./field-beds"
import { FIELD_LEVEL_STYLES } from "./field-risk-model"
import { kstMinute } from "./field-cases"
import type { FieldMonthlyReport, IconComponent } from "@/types"

/** 고를 수 있는 달 수 — 이번 달 포함 최근 13개월. */
const MONTHS_BACK = 13
const KST_OFFSET_MS = 9 * 3_600_000

/** 지금(ms)에서 n달 전의 KST 달 `YYYY-MM`. */
function kstMonth(nowMs: number, monthsAgo: number): string {
  const d = new Date(nowMs + KST_OFFSET_MS)
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - monthsAgo, 1))
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}`
}

type Loaded =
  | { key: string; state: "ok"; report: FieldMonthlyReport }
  /** 함수 없음 — field_report.sql 미실행. */
  | { key: string; state: "notReady" }
  | { key: string; state: "failed" }

const percent = (part: number, whole: number) => (whole > 0 ? `${(Math.min(1, part / whole) * 100).toFixed(1)}%` : "—")

/** `useSearchParams`(useFieldBeds)는 Suspense 경계가 필요하다. */
export function FieldReportView() {
  return (
    <Suspense fallback={<AgriSpinner />}>
      <ReportInner />
    </Suspense>
  )
}

function ReportInner() {
  const { openfield: of } = useAgriT()
  const r = of.report
  const fb = useFieldBeds()
  const tankId = fb.selected?.id ?? ""

  // 화면을 연 시각 기준으로 달 목록을 만든다(렌더 중에 시계를 읽지 않는다).
  const [openedAt] = useState(() => Date.now())
  const months = useMemo(() => Array.from({ length: MONTHS_BACK }, (_, i) => kstMonth(openedAt, i)), [openedAt])
  // 기본은 지난달 — 월간 리포트는 끝난 달을 보는 것이 보통이다.
  const [month, setMonth] = useState(() => kstMonth(openedAt, 1))
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  const key = `${tankId}:${month}:${attempt}`
  useEffect(() => {
    if (!tankId) return
    let alive = true
    getFieldMonthlyReport(tankId, month)
      .then(report => { if (alive) setLoaded(report ? { key, state: "ok", report } : { key, state: "notReady" }) })
      .catch(() => { if (alive) setLoaded({ key, state: "failed" }) })
    return () => { alive = false }
  }, [tankId, month, key])
  const mine = loaded && loaded.key === key ? loaded : null

  const header = (
    <AgriPageHeader
      icon={FileBarChart}
      title={r.title}
      subtitle={r.subtitle}
      actions={
        <Button asChild variant="outline" className="min-h-[44px]">
          <Link href="/daumlabs/dashboard">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            {of.shared.backToMonitoring}
          </Link>
        </Button>
      }
    />
  )

  if (fb.loading) return <div className="space-y-6 animate-fade-in">{header}<AgriSpinner /></div>
  if (fb.error) return <div className="space-y-6 animate-fade-in">{header}<AgriLoadError onRetry={fb.retry} /></div>
  if (!fb.selected) {
    return (
      <div className="space-y-6 animate-fade-in">
        {header}
        <AgriEmptyState icon={Sprout} title={of.shared.noFieldBedsTitle} description={of.shared.noFieldBedsMsg} ctaLabel={of.shared.backToMonitoring} ctaHref="/daumlabs/dashboard" />
      </div>
    )
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {header}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <FieldBedSelect beds={fb.beds} selectedId={fb.selected.id} onSelect={fb.select} />
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger aria-label={r.monthAria} className="w-full sm:w-40 min-h-[44px] bg-muted border-border text-foreground focus:ring-brand-a30 tabular-nums">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-popover border-border">
            {months.map(m => <SelectItem key={m} value={m} className="tabular-nums">{m}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {!mine ? (
        <AgriSpinner />
      ) : mine.state === "failed" ? (
        <AgriLoadError onRetry={() => setAttempt(n => n + 1)} />
      ) : mine.state === "notReady" ? (
        <AgriEmptyState icon={Database} title={r.notReadyTitle} description={r.notReadyMsg}>
          <code className="mt-1 rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground break-all">supabase/migrations/field_report.sql</code>
        </AgriEmptyState>
      ) : mine.report.cycles === 0 ? (
        // 0건인 달 — 타일·표 없이 이 한 장뿐이다.
        <AgriEmptyState icon={Inbox} title={r.noDataTitle.replace("{{month}}", mine.report.month)} description={r.noDataMsg} />
      ) : (
        <ReportBody report={mine.report} />
      )}

      <details className="group text-xs text-muted-foreground">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1 min-h-[44px] font-medium hover:text-foreground">
          <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          {r.howTitle}
        </summary>
        <ul className="list-disc pl-9 space-y-1 leading-relaxed">
          {r.how.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </details>
    </div>
  )
}

/** 리포트 타일. 모니터링의 StatCard 는 이름·설명을 한 줄로 **자른다** — 여기서는 "판단 시각 기준"·
 *  "산출값" 같은 말이 잘리면 숫자의 뜻이 달라지므로 줄을 바꿔 끝까지 보인다. */
function Tile({ icon: Icon, label, value, sub, tag }: { icon: IconComponent; label: string; value: string; sub: string; tag?: string | null }) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 min-w-0 shadow-sm space-y-1">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs sm:text-sm text-muted-foreground break-keep">{label}</p>
        <Icon className="w-4 h-4 shrink-0 text-brand-fg mt-0.5" aria-hidden="true" />
      </div>
      <p className="text-2xl font-bold tabular-nums text-foreground">{value}</p>
      {tag && <p><span className="rounded border border-amber-500/50 text-amber-600 dark:text-amber-400 text-[10px] font-bold px-1.5 py-px">{tag}</span></p>}
      <p className="text-xs text-muted-foreground break-keep">{sub}</p>
    </div>
  )
}

function ReportBody({ report }: { report: FieldMonthlyReport }) {
  const { openfield: of } = useAgriT()
  const r = of.report
  const derived = report.advisory_basis === "derived" || report.advisory_basis === "mixed"
  const advisoryTag = report.advisory_basis === "derived" ? r.tagDerived : report.advisory_basis === "mixed" ? r.tagMixed : null

  return (
    <>
      <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground space-y-1">
        <p className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-foreground tabular-nums">{report.month}</span>
          {report.in_progress && <span className="rounded border border-amber-500/50 text-amber-600 dark:text-amber-400 text-[10px] font-bold px-1.5 py-px">{r.inProgress}</span>}
          <span>{r.source}</span>
        </p>
        <p className="tabular-nums">
          {r.received} · {kstMinute(report.first_ts)} ~ {kstMinute(report.last_ts)} KST
          {report.devices > 1 && <> · {r.devices.replace("{{n}}", String(report.devices))}</>}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Tile icon={ClipboardCheck} label={r.cycles} value={report.cycles.toLocaleString()} sub={r.cyclesSub} />
        <Tile icon={Zap} label={r.executed} value={report.executed.toLocaleString()} sub={r.executedSub} />
        <Tile icon={Ban} label={r.rejected} value={report.rejected.toLocaleString()} sub={r.rejectedSub} />
        <Tile
          icon={Hand}
          label={r.advisoryRate}
          tag={advisoryTag}
          value={percent(report.advisory_cycles, report.cycles)}
          sub={r.ofCycles.replace("{{n}}", report.advisory_cycles.toLocaleString()).replace("{{total}}", report.cycles.toLocaleString())}
        />
        <Tile
          icon={Activity}
          label={r.uptime}
          value={percent(report.hours_with_data, report.hours_total)}
          sub={r.ofHours.replace("{{n}}", report.hours_with_data.toLocaleString()).replace("{{total}}", report.hours_total.toLocaleString())}
        />
      </div>

      {/* 타일의 한 줄 설명은 좁으면 잘린다 — 오해하면 안 되는 두 가지는 타일 밖에 온전히 적는다 */}
      <ul className="text-xs text-muted-foreground space-y-1">
        {derived && (
          <li className="flex gap-2">
            <span className="shrink-0 rounded border border-amber-500/50 text-amber-600 dark:text-amber-400 text-[10px] font-bold px-1.5 py-px h-fit">{advisoryTag}</span>
            <span>{report.advisory_basis === "derived" ? r.derivedNote : r.mixedNote}</span>
          </li>
        )}
        <li>{r.uptimeNote}</li>
      </ul>

      <section aria-label={r.riskTableTitle} className="rounded-xl border border-border bg-card p-4 space-y-2">
        <h2 className="text-sm font-semibold text-foreground">{r.riskTableTitle}</h2>
        <p className="text-xs text-muted-foreground">{r.riskTableNote}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="text-left font-medium pb-1.5">{of.gridHeading}</th>
                {([1, 2, 3] as const).map(lv => (
                  <th key={lv} scope="col" className="text-right font-medium pb-1.5 w-20">
                    <span className={cn("inline-flex items-center gap-1", FIELD_LEVEL_STYLES[lv].text)}>
                      <span className={cn("w-1.5 h-1.5 rounded-full", FIELD_LEVEL_STYLES[lv].dot)} aria-hidden="true" />
                      {of.level[lv]}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FIELD_RISK_TYPES.map(risk => (
                <tr key={risk} className="border-t border-border">
                  <th scope="row" className="text-left font-medium text-foreground py-1.5 pr-2">{of.risk[risk]}</th>
                  {([1, 2, 3] as const).map(lv => (
                    <td key={lv} className="py-1.5 text-right text-foreground">{(report.risk_counts[`${risk}_${lv}`] ?? 0).toLocaleString()}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
