"use client"

// 노지 설정 `/farm365/field/settings` — docs/plans/ofdf-m5-m7.md 4장.
//
// 바꿀 수 있는 값은 **둘뿐**이다: 신뢰도 기준(0.70 ~ 0.95)과 운영 모드(자동 /
// 권고 고정). L0·L1 안전규칙, 판정 기준값, 장치 배치, 교정 이력은 여기서 못 바꾼다 — 바뀐 것처럼
// 보이는 편집기를 만들지 않고, "어디서 바꾸는지 / 왜 여기 없는지"만 읽기 전용으로 적는다.
//
// 이 화면의 입력 제한은 검증 세 겹의 **첫 겹**일 뿐이다. 슬라이더를 우회해 보낸 값은 서버
// 라우트(app/api/field/settings)와 DB(CHECK·field_settings_apply)가 막고, 그래도 샌 값은
// 엣지(settings_sync.py)가 막는다. 쓰기 권한도 서버가 세션으로 정한다 — 여기의 canEdit 은
// 단추를 감추는 용도일 뿐이다.
//
// 저장은 서버 라우트로만 한다(브라우저에서 테이블에 직접 쓰지 않는다 — 쓰기 정책이 없다).
import { Suspense, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, CheckCircle2, Clock, Database, Lock, SlidersHorizontal, Sprout, Unplug } from "lucide-react"
import { useAgriT } from "@/lib/i18n-context"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AgriPageHeader } from "@/components/agri/agri-page-header"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError, AgriSpinner } from "@/components/agri/agri-load-state"
import {
  CONFIDENCE_MAX, CONFIDENCE_MIN, applyStateOf, hundredths,
  type FieldSettingsResponse,
} from "@/app/api/field/_lib/settings"
import { FieldBedSelect, useFieldBeds } from "./field-beds"
import { kstMinute } from "./field-cases"

type Loaded =
  | { key: string; state: "ok"; data: FieldSettingsResponse }
  | { key: string; state: "failed" }

/** 사람이 만지고 있는 값. 어느 베드·어느 버전 위에서 만진 것인지 함께 둔다 — 베드를 바꾸거나
 *  저장해 버전이 오르면 저절로 버려진다(effect 로 복사·초기화하지 않는다). */
interface Draft { base: string; conf: number; advisory: boolean }

const MAX_H = hundredths(CONFIDENCE_MAX)
const MIN_H = hundredths(CONFIDENCE_MIN)
const fmt = (h: number) => (h / 100).toFixed(2)

/** `useSearchParams`(useFieldBeds)는 Suspense 경계가 필요하다. */
export function FieldSettingsView() {
  return (
    <Suspense fallback={<AgriSpinner />}>
      <SettingsInner />
    </Suspense>
  )
}

function SettingsInner() {
  const { openfield: of } = useAgriT()
  const s = of.settings
  const fb = useFieldBeds()
  const tankId = fb.selected?.id ?? ""

  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ base: string; kind: "ok" | "error"; text: string } | null>(null)

  const key = `${tankId}:${attempt}`
  useEffect(() => {
    if (!tankId) return
    let alive = true
    fetch(`/api/field/settings?tank=${encodeURIComponent(tankId)}`, { cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw new Error(String(res.status))
        const data = await res.json() as FieldSettingsResponse
        if (alive) setLoaded({ key, state: "ok", data })
      })
      .catch(() => { if (alive) setLoaded({ key, state: "failed" }) })
    return () => { alive = false }
  }, [tankId, key])
  const mine = loaded && loaded.key === key ? loaded : null

  const header = (
    <AgriPageHeader
      icon={SlidersHorizontal}
      title={s.title}
      subtitle={s.subtitle}
      actions={
        <Button asChild variant="outline" className="min-h-[44px]">
          <Link href="/farm365/dashboard">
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
        <AgriEmptyState icon={Sprout} title={of.shared.noFieldBedsTitle} description={of.shared.noFieldBedsMsg} ctaLabel={of.shared.backToMonitoring} ctaHref="/farm365/dashboard" />
      </div>
    )
  }

  const picker = <FieldBedSelect beds={fb.beds} selectedId={fb.selected.id} onSelect={fb.select} />

  if (!mine) return <div className="space-y-5 animate-fade-in">{header}{picker}<AgriSpinner /></div>
  if (mine.state === "failed") {
    return <div className="space-y-5 animate-fade-in">{header}{picker}<AgriLoadError onRetry={() => setAttempt(n => n + 1)} /></div>
  }

  const data = mine.data
  if (!data.ready) {
    return (
      <div className="space-y-5 animate-fade-in">
        {header}
        {picker}
        <AgriEmptyState icon={Database} title={s.notReadyTitle} description={s.notReadyMsg}>
          <code className="mt-1 rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground break-all">supabase/migrations/field_settings.sql</code>
        </AgriEmptyState>
        <LockedSection installed={null} reported={false} />
      </div>
    )
  }

  const savedH = hundredths(data.settings.confidence_threshold)
  const base = `${tankId}:${data.settings.version}`
  const live = draft && draft.base === base ? draft : null
  // 고를 수 있는 범위는 늘 0.70 ~ 0.95 다. 내리는 것도 되지만, 내리면 자동 실행이 늘어나므로
  // 저장 전 확인 창이 그 사실을 따로 적어 묻는다(lowering).
  const floorH = MIN_H
  const confH = Math.min(MAX_H, Math.max(MIN_H, live ? live.conf : savedH))
  const advisory = live ? live.advisory : data.settings.advisory_only
  const confChanged = confH !== savedH
  const lowering = confH < savedH
  const modeChanged = advisory !== data.settings.advisory_only
  const dirty = confChanged || modeChanged
  const canEdit = data.canEdit
  const modeName = (on: boolean) => (on ? s.modeAdvisory : s.modeAuto)
  const shownNotice = notice && notice.base === base ? notice : null

  const edit = (patch: Partial<Pick<Draft, "conf" | "advisory">>) =>
    setDraft({ base, conf: confH, advisory, ...patch })

  async function save() {
    setSaving(true)
    setNotice(null)
    try {
      const res = await fetch("/api/field/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tank_id: tankId, confidence_threshold: confH / 100, advisory_only: advisory }),
      })
      const j = await res.json().catch(() => null) as { error?: unknown; version?: unknown } | null
      if (!res.ok) {
        setNotice({ base, kind: "error", text: typeof j?.error === "string" ? `${s.saveFailed} — ${j.error}` : s.saveFailed })
        return
      }
      // 저장되면 버전이 오른다 — 새 버전 꼬리표로 알림을 달고 다시 읽는다(초안은 꼬리표가 달라 버려진다).
      const version = typeof j?.version === "number" ? j.version : data.settings.version
      setNotice({ base: `${tankId}:${version}`, kind: "ok", text: s.saved })
      setAttempt(n => n + 1)
    } catch {
      setNotice({ base, kind: "error", text: s.saveFailed })
    } finally {
      setSaving(false)
      setConfirming(false)
    }
  }

  const state = applyStateOf({ version: data.settings.version, applied_version: data.applied.version, applied_at: data.applied.at })
  const eff = data.applied.values

  return (
    <div className="space-y-5 animate-fade-in">
      {header}
      {picker}

      {/* ① 바꿀 수 있는 값 */}
      <section aria-labelledby="fs-edit" className="rounded-xl border border-border bg-card p-4 space-y-5">
        <h2 id="fs-edit" className="text-sm font-semibold text-foreground">{s.editableTitle}</h2>
        {!canEdit && (
          <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground flex items-start gap-2">
            <Lock className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            {s.viewerNote}
          </p>
        )}

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="fs-conf" className="text-sm font-medium text-foreground">{s.confidenceLabel}</label>
            <output htmlFor="fs-conf" className="text-2xl font-bold tabular-nums text-foreground">{fmt(confH)}</output>
          </div>
          <input
            id="fs-conf"
            type="range"
            min={floorH}
            max={MAX_H}
            step={1}
            value={confH}
            disabled={!canEdit || saving}
            onChange={e => edit({ conf: Number(e.target.value) })}
            aria-valuetext={fmt(confH)}
            aria-describedby="fs-conf-help"
            className="w-full h-11 accent-[var(--brand,#16a34a)] disabled:opacity-50"
          />
          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums" aria-hidden="true">
            <span>{fmt(floorH)}</span>
            <span>{fmt(MAX_H)}</span>
          </div>
          <p id="fs-conf-help" className="text-xs text-muted-foreground leading-relaxed">
            {s.confidenceHelp} {s.confidenceRange}
          </p>
        </div>

        <fieldset className="space-y-2" disabled={!canEdit || saving}>
          <legend className="text-sm font-medium text-foreground">{s.modeLabel}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {([false, true] as const).map(on => (
              <label
                key={String(on)}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 min-h-[44px] cursor-pointer transition-colors",
                  advisory === on ? "border-brand bg-brand-a10" : "border-border hover:bg-muted/50",
                  !canEdit && "cursor-default opacity-70",
                )}
              >
                <input type="radio" name="fs-mode" className="mt-1 accent-[var(--brand,#16a34a)]" checked={advisory === on} onChange={() => edit({ advisory: on })} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">{modeName(on)}</span>
                  <span className="block text-xs text-muted-foreground">{on ? s.modeAdvisoryHelp : s.modeAutoHelp}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {canEdit && (
          <div className="flex items-center gap-3 flex-wrap">
            <Button type="button" onClick={() => setConfirming(true)} disabled={!dirty || saving} className="min-h-[44px] bg-brand text-white hover:bg-brand-hover">
              {saving ? s.saving : s.save}
            </Button>
            {!dirty && <span className="text-xs text-muted-foreground">{s.noChanges}</span>}
          </div>
        )}
        {shownNotice && (
          <p role={shownNotice.kind === "error" ? "alert" : "status"}
            className={cn("text-sm", shownNotice.kind === "error" ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400")}>
            {shownNotice.text}
          </p>
        )}
      </section>

      {/* ② 장비 적용 상태 */}
      <section aria-labelledby="fs-apply" className="rounded-xl border border-border bg-card p-4 space-y-2">
        <h2 id="fs-apply" className="text-sm font-semibold text-foreground">{s.applyTitle}</h2>
        <p className="flex items-start gap-2 text-sm text-foreground" role="status">
          {state === "applied" && <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
          {state === "pending" && <Clock className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />}
          {state === "never" && <Unplug className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span>
            {state === "applied" && s.applyApplied.replace("{{time}}", `${kstMinute(data.applied.at)} KST`)}
            {state === "pending" && s.applyPending.replace("{{saved}}", String(data.settings.version)).replace("{{applied}}", String(data.applied.version ?? 0))}
            {state === "never" && s.applyNever}
          </span>
        </p>
        {state === "never" && <p className="text-xs text-muted-foreground">{s.applyNeverHelp}</p>}
        {eff && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {s.effectiveNow}: {s.confidenceLabel} {Number(eff.confidence_threshold).toFixed(2)} · {modeName(eff.advisory_only === true)}
            {state !== "applied" && data.applied.at && <> · {s.lastReport} {kstMinute(data.applied.at)} KST</>}
          </p>
        )}
        {/* 엣지는 현장 화면(ofdf serve) 설정과 여기 값 중 더 높은 쪽으로 돈다. 적용됐는데도
            보고된 기준이 저장한 값보다 높으면 그 이유를 적는다 — 낮춘 값이 먹지 않는다. */}
        {eff && state === "applied" && Number(eff.confidence_threshold) > data.settings.confidence_threshold + 0.0001 && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {s.effectiveHigherNote.replace("{{value}}", Number(eff.confidence_threshold).toFixed(2))}
          </p>
        )}
      </section>

      {/* ③ 여기서 바꿀 수 없는 것 */}
      <LockedSection installed={eff ? eff.installed_devices ?? null : null} reported={!!eff} />

      {/* ④ 변경 이력 */}
      <section aria-labelledby="fs-history" className="rounded-xl border border-border bg-card p-4 space-y-2">
        <h2 id="fs-history" className="text-sm font-semibold text-foreground">{s.historyTitle}</h2>
        {data.log.length === 0 ? (
          <p className="text-sm text-muted-foreground">{s.historyEmpty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="text-muted-foreground text-left">
                  <th scope="col" className="font-medium pb-1.5 pr-3 whitespace-nowrap">{s.colWhen} (KST)</th>
                  <th scope="col" className="font-medium pb-1.5 pr-3">{s.colWho}</th>
                  <th scope="col" className="font-medium pb-1.5 pr-3">{s.colWhat}</th>
                  <th scope="col" className="font-medium pb-1.5 pr-3 whitespace-nowrap">{s.colChange}</th>
                  <th scope="col" className="font-medium pb-1.5 text-right">{s.colVersion}</th>
                </tr>
              </thead>
              <tbody>
                {data.log.map(row => {
                  const isMode = row.field === "advisory_only"
                  const show = (v: string) => (isMode ? modeName(v === "true") : v)
                  return (
                    <tr key={row.id} className="border-t border-border text-foreground">
                      <td className="py-1.5 pr-3 whitespace-nowrap"><time dateTime={row.changed_at}>{kstMinute(row.changed_at)}</time></td>
                      <td className="py-1.5 pr-3 break-all">{row.changed_by_email ?? s.unknownUser}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{isMode ? s.modeLabel : s.confidenceLabel}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{show(row.old_value)} → {show(row.new_value)}</td>
                      <td className="py-1.5 text-right">{row.version}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 저장 전 확인 — 이전값 → 새값 */}
      <Dialog open={confirming} onOpenChange={open => { if (!open && !saving) setConfirming(false) }}>
        <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-sm w-full">
          <DialogHeader>
            <DialogTitle>{s.confirmTitle}</DialogTitle>
            <DialogDescription>{fb.selected.name}</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 text-sm tabular-nums">
            {confChanged && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">{s.confidenceLabel}</dt>
                <dd className="font-semibold">{fmt(savedH)} → {fmt(confH)}</dd>
              </div>
            )}
            {modeChanged && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">{s.modeLabel}</dt>
                <dd className="font-semibold">{modeName(data.settings.advisory_only)} → {modeName(advisory)}</dd>
              </div>
            )}
          </dl>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {s.confirmNote}
          </p>
          {lowering && (
            <p role="alert" className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300 leading-relaxed">
              {s.confirmLowerNote}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={saving} className="min-h-[44px] border-border">{s.cancel}</Button>
            <Button onClick={save} disabled={saving || !dirty} className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">{saving ? s.saving : s.confirm}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** 읽기 전용 안내 — L0·L1 규칙, 설치 구동부(엣지 보고값), 다른 곳에서 바꾸는 것. 입력 칸이 없다. */
function LockedSection({ installed, reported }: { installed: string[] | null; reported: boolean }) {
  const { openfield: of } = useAgriT()
  const s = of.settings
  return (
    <section aria-labelledby="fs-locked" className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="space-y-1">
        <h2 id="fs-locked" className="text-sm font-semibold text-foreground flex items-center gap-1.5">
          <Lock className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          {s.lockedTitle}
        </h2>
        <p className="text-xs text-muted-foreground leading-relaxed">{s.lockedWhy}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-foreground">{s.l0Title}</h3>
          <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground leading-relaxed">
            {s.l0.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-foreground">{s.l1Title}</h3>
          <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground leading-relaxed">
            {s.l1.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
      </div>

      {reported && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-foreground">{s.installedTitle}</h3>
          {installed === null ? (
            <p className="text-xs text-muted-foreground">{s.installedAll}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {installed.map(name => <li key={name} className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs text-foreground">{name}</li>)}
            </ul>
          )}
          <p className="text-xs text-muted-foreground leading-relaxed">{s.installedWhy}</p>
        </div>
      )}

      <div className="space-y-1.5">
        <h3 className="text-xs font-semibold text-foreground">{s.elsewhereTitle}</h3>
        <dl className="space-y-1.5 text-xs">
          {s.elsewhere.map(item => (
            <div key={item.what} className="grid grid-cols-1 sm:grid-cols-[8rem_1fr] gap-x-3">
              <dt className="font-medium text-foreground">{item.what}</dt>
              <dd className="text-muted-foreground leading-relaxed">{item.where}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
