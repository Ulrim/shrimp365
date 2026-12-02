"use client"

// 위험 사례 조회 `/daumlabs/field/cases` — docs/plans/ofdf-m5-m7.md 2장.
//
// field_risk_judgements 의 주의 이상 판단을 "베드 × 위험유형"의 사례로 묶어 최신순으로 보인다.
// 묶는 규칙은 field-cases.ts(OFDF event_ids 를 옮긴 순수 함수)가 쥐고, 여기는 그리기만 한다.
// CSV 는 지금 화면의 필터(기간·위험유형)가 걸린 사례만 담는다 — 한 줄 = 한 사례.
//
// 빈 상태는 셋을 가른다: ① 판단 자체가 없음 ② 기간 안에 위험 사례 없음(판단은 수신됨)
// ③ 판단이 너무 많아 일부만 읽음(조용히 자르지 않고 "기간을 줄여 주세요").
import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ChevronDown, Download, ListChecks, Sprout, Inbox, ShieldCheck } from "lucide-react"
import { useAgriT } from "@/lib/i18n-context"
import { getFieldRiskRange, hasFieldRiskJudgements } from "@/lib/db"
import { toCsv } from "@/lib/admin-readings"
import { agriOpenfield, FIELD_ENV_KEYS, FIELD_ENV_UNITS, FIELD_RISK_TYPES, type FieldEnvKey } from "@/lib/i18n/agri/openfield"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError, AgriSpinner } from "@/components/agri/agri-load-state"
import { FieldBedSelect, useFieldBeds } from "./field-beds"
import { plainAction } from "./field-action-plain"
import { FIELD_LEVEL_STYLES, fmtEnv } from "./field-risk-model"
import {
  CASES_CSV_HEADER, actionText, casesCsvFilename, casesCsvRows, groupCases, kstMinute, type FieldCase,
} from "./field-cases"
import type { FieldRiskAction, FieldRiskType } from "@/types"

/** 기간 단추(일) — 이름은 사전 cases.ranges 같은 순서. */
const RANGE_DAYS = [7, 30, 90, 365] as const
type RangeDays = (typeof RANGE_DAYS)[number]
const DAY_MS = 86_400_000

interface Loaded {
  /** 어느 베드·기간의 결과인지 — 늦게 끝난 앞 요청을 그리지 않으려는 꼬리표. */
  key: string
  cases: FieldCase[]
  from: string
  to: string
  truncated: boolean
  /** 기간에 위험 판단이 0건일 때만 묻는다 — 이 베드에 판단이 한 건이라도 있는가. */
  anyJudgement: boolean
  failed: boolean
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** `useSearchParams`(useFieldBeds)는 Suspense 경계가 필요하다 — 페이지 래퍼는 한 줄로 두고 여기서 감싼다. */
export function FieldCasesView() {
  return (
    <Suspense fallback={<AgriSpinner />}>
      <CasesInner />
    </Suspense>
  )
}

function CasesInner() {
  const { openfield: of } = useAgriT()
  const c = of.cases
  const fb = useFieldBeds()
  const tankId = fb.selected?.id ?? ""

  const [days, setDays] = useState<RangeDays>(30)
  const [risk, setRisk] = useState<FieldRiskType | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const key = `${tankId}:${days}:${attempt}`
  useEffect(() => {
    if (!tankId) return
    let alive = true
    const now = new Date()
    const to = now.toISOString()
    const from = new Date(now.getTime() - days * DAY_MS).toISOString()
    getFieldRiskRange(tankId, from, to)
      .then(async ({ rows, truncated }) => {
        const anyJudgement = rows.length > 0 ? true : await hasFieldRiskJudgements(tankId)
        if (!alive) return
        setLoaded({ key, cases: groupCases(rows, { from, to, now: to }), from, to, truncated, anyJudgement, failed: false })
      })
      .catch(() => {
        if (alive) setLoaded({ key, cases: [], from, to, truncated: false, anyJudgement: false, failed: true })
      })
    return () => { alive = false }
  }, [tankId, days, key])

  const mine = loaded && loaded.key === key ? loaded : null
  const shown = useMemo(() => (mine ? mine.cases.filter(x => !risk || x.risk === risk) : []), [mine, risk])

  function download() {
    if (!mine || !fb.selected) return
    // CSV 는 ko 고정(설계서) — 화면 언어와 무관하게 같은 머리·같은 이름으로 나간다.
    const ko = agriOpenfield.ko
    const rows = casesCsvRows(shown, { tankName: fb.selected.name, risk: ko.risk, level: ko.level, env: ko.env })
    saveBlob(
      new Blob([toCsv([...CASES_CSV_HEADER], rows)], { type: "text/csv;charset=utf-8" }),
      casesCsvFilename(fb.selected.name, mine.from, mine.to),
    )
  }

  const header = (
    <AgriPageHeader
      icon={ListChecks}
      title={c.title}
      subtitle={c.subtitle}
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

  const chip = (on: boolean) => cn(
    "text-xs rounded-full border px-2.5 py-1 min-h-[32px] transition-colors",
    on ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:bg-muted",
  )

  return (
    <div className="space-y-5 animate-fade-in">
      {header}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FieldBedSelect beds={fb.beds} selectedId={fb.selected.id} onSelect={fb.select} />
        <Button type="button" variant="outline" className="min-h-[44px]" onClick={download} disabled={!mine || shown.length === 0 || mine.truncated}>
          <Download className="w-4 h-4" aria-hidden="true" />
          {c.exportCsv}
        </Button>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={c.rangeAria}>
          {RANGE_DAYS.map((d, i) => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={chip(days === d)}>{c.ranges[i]}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={c.riskFilterAria}>
          <button type="button" onClick={() => setRisk(null)} aria-pressed={risk === null} className={chip(risk === null)}>{c.allRisks}</button>
          {FIELD_RISK_TYPES.map(r => (
            <button key={r} type="button" onClick={() => setRisk(r)} aria-pressed={risk === r} className={chip(risk === r)}>{of.risk[r]}</button>
          ))}
        </div>
      </div>

      {!mine ? (
        <AgriSpinner />
      ) : mine.failed ? (
        <AgriLoadError onRetry={() => setAttempt(n => n + 1)} />
      ) : (
        <>
          {mine.truncated && (
            <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{c.truncated}</p>
          )}
          <p className="text-xs text-muted-foreground tabular-nums" role="status">
            {c.count.replace("{{n}}", String(shown.length))} · {kstMinute(mine.from)} ~ {kstMinute(mine.to)} KST
          </p>

          {!mine.anyJudgement ? (
            <AgriEmptyState icon={Inbox} title={c.emptyNoDataTitle} description={c.emptyNoDataMsg} />
          ) : shown.length === 0 ? (
            <AgriEmptyState icon={ShieldCheck} title={c.emptyNoCasesTitle} description={c.emptyNoCasesMsg} />
          ) : (
            <ul className="space-y-2">
              {shown.map(x => {
                const id = `${x.risk}:${x.start}`
                return <CaseRow key={id} item={x} open={open === id} onToggle={() => setOpen(open === id ? null : id)} />
              })}
            </ul>
          )}
        </>
      )}

      <details className="group text-xs text-muted-foreground">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1 min-h-[44px] font-medium hover:text-foreground">
          <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          {c.howTitle}
        </summary>
        <ul className="list-disc pl-9 space-y-1 leading-relaxed">
          {c.how.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </details>
    </div>
  )
}

function durationLabel(hours: number, c: { durationHours: string; durationUnder1: string }): string {
  if (hours < 1) return c.durationUnder1
  return c.durationHours.replace("{{h}}", Number.isInteger(hours) ? String(hours) : hours.toFixed(1))
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`)

function CaseRow({ item, open, onToggle }: { item: FieldCase; open: boolean; onToggle: () => void }) {
  const { openfield: of } = useAgriT()
  const c = of.cases
  const style = FIELD_LEVEL_STYLES[item.peakLevel]
  const panelId = `case-${item.risk}-${Date.parse(item.start)}`
  const env = FIELD_ENV_KEYS.filter(k => typeof item.environmentAtPeak[k] === "number")

  return (
    <li className="rounded-xl border border-border bg-card overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId}
        className="w-full text-left px-4 py-3 min-h-[44px] flex items-start gap-3 hover:bg-muted/50 transition-colors">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-foreground">{of.risk[item.risk]}</span>
            <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap", style.chip)}>
              <span className={cn("w-1.5 h-1.5 rounded-full", style.dot)} aria-hidden="true" />
              <span className="sr-only">{c.peak} </span>{of.level[item.peakLevel]}
            </span>
            {item.ongoing && <span className="rounded border border-brand-a25 text-brand-fg text-[10px] font-bold px-1.5 py-px">{c.ongoing}</span>}
            {item.openStart && <span className="rounded border border-border text-muted-foreground text-[10px] font-medium px-1.5 py-px">{c.openStart}</span>}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            <time dateTime={item.start}>{kstMinute(item.start)}</time> ~ <time dateTime={item.end}>{kstMinute(item.end)}</time> KST
            {" · "}{durationLabel(item.durationHours, c)}{" · "}{c.judged.replace("{{n}}", String(item.judgedCount))}
          </p>
        </div>
        <ChevronDown className={cn("w-4 h-4 mt-1 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>

      {open && (
        <div id={panelId} className="border-t border-border px-4 py-3 space-y-3 text-xs">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
            <dt className="text-muted-foreground">{c.peakAt}</dt>
            <dd className="text-foreground">{kstMinute(item.peakAt)}</dd>
            <dt className="text-muted-foreground">{c.confidence}</dt>
            <dd className="text-foreground">{pct(item.confidenceMin)} / {pct(item.confidenceMean)}</dd>
            <dt className="text-muted-foreground">{c.expectedOnset}</dt>
            <dd className="text-foreground">{item.firstExpectedOnset ? kstMinute(item.firstExpectedOnset) : "—"}</dd>
            <dt className="text-muted-foreground">{of.evidence}</dt>
            <dd className="text-foreground">
              {item.evidence.length === 0 ? "—" : item.evidence.map((e, i) => {
                const k = e.feature as FieldEnvKey
                const name = e.label ?? of.env[k] ?? e.feature
                return <span key={i} className="mr-2 whitespace-nowrap">{name}{e.value === null ? "" : ` ${fmtEnv(e.value)}${FIELD_ENV_UNITS[k] ?? ""}`}</span>
              })}
            </dd>
          </dl>

          {env.length > 0 && (
            <section aria-label={c.envAtPeak} className="space-y-1.5">
              <h3 className="font-semibold text-muted-foreground">{c.envAtPeak}</h3>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                {env.map(k => (
                  <div key={k} className="rounded-lg border border-border bg-muted/40 px-2 py-1.5 min-w-0">
                    <p className="text-[10px] text-muted-foreground truncate">{of.env[k]}{k === "soil_index" ? ` (${of.estimated})` : ""}</p>
                    <p className="text-sm font-bold tabular-nums text-foreground">{fmtEnv(item.environmentAtPeak[k])}<span className="text-[10px] font-medium text-muted-foreground ml-0.5">{FIELD_ENV_UNITS[k]}</span></p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-1.5">
            <p className="text-muted-foreground">{c.actionsNote}</p>
            <ActionList label={c.executed} actions={item.executed} />
            <ActionList label={c.advisory} actions={item.advisory} />
            <ActionList label={c.rejected} actions={item.rejected} rejected />
          </section>
        </div>
      )}
    </li>
  )
}

/** 조치 한 묶음 — 농가 말로 바꿀 수 있으면 바꾸고, 못 바꾸면 엣지가 보낸 말 그대로. */
function ActionList({ label, actions, rejected = false }: { label: string; actions: FieldRiskAction[]; rejected?: boolean }) {
  const { openfield: of } = useAgriT()
  return (
    <div className="flex gap-2">
      <span className="shrink-0 w-12 font-semibold text-muted-foreground">{label}</span>
      {actions.length === 0 ? (
        <span className="text-muted-foreground">{of.cases.noActions}</span>
      ) : (
        <ul className="min-w-0 space-y-0.5">
          {actions.map((a, i) => {
            const plain = plainAction(a)
            const raw = actionText(a)
            return (
              <li key={i} className={cn("break-words", rejected ? "text-muted-foreground" : "text-foreground")}>
                {/* 기록 화면이다 — 농가 말로 바꿔 보이되 엣지가 보낸 원문을 함께 둔다. 바꾼 말이
                    원문과 어긋나도(농가 말 표의 한계) 무엇이 실제로 내려졌는지 읽을 수 있어야 한다. */}
                {plain?.kind === "key" ? <>{of.action[plain.key].what} <span className="text-muted-foreground">· {raw}</span></> : raw}
                {rejected && a.rejected_by && <span className="ml-1">({of.rejectedBy.replace("{{by}}", a.rejected_by)})</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
