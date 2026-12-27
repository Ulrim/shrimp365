"use client"

// 센서 측정 파일 가져오기 `/farm365/record/sensor-import`.
//
// 파일 고르기 → 장치와 베드 잇기 → 검사(이 기기, lib/agri-sensor-import.ts) → 서버 비교(dryRun) → 저장.
// 파일은 브라우저에서 읽고, 저장할 줄만 2천 줄씩 나눠 보낸다. 서버가 줄마다 다시 검사하고
// 이미 있는 베드·시각은 건너뛴다(app/api/agri/sensor-import). 내 농장에만 올릴 수 있다(열람 농장 제외).
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, FileSpreadsheet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { CsvFileInput, CsvSample, type CsvTable } from "@/components/agri/forecast/csv-file-input"
import { AgriApiError, agriApi, fill } from "@/components/agri/forecast/forecast-api"
import { useAuth } from "@/lib/auth-context"
import { useAgriT } from "@/lib/i18n-context"
import { getFarms, getTanksByFarm } from "@/lib/db"
import {
  SENSOR_HEADER, SENSOR_IMPORT_LIMITS, SENSOR_METRICS, checkSensorFile, clashingDevices,
  type CheckResult, type SensorMetric,
} from "@/lib/agri-sensor-import"
import type { Farm, Tank } from "@/types"

const SKIP = "-"
const ISSUE_LIMIT = 50
/** 확인할 줄 표의 순서 — 저장을 막는 것부터, 베드를 고르지 않은 장치는 맨 뒤. */
const ISSUE_ORDER: Record<string, number> = { invalid: 0, conflict: 1, out_of_range: 2, duplicate: 3, gap: 4, zero_flow: 5, unmapped_device: 6 }
const KST = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
const inputCls = "min-h-[44px] bg-background border-border"

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; farms: Farm[] }
interface ServerSummary { fresh: number; existing: number; rejected: number }

export function SensorImportView() {
  const { sensorImport: s } = useAgriT()
  const { user } = useAuth()
  const [load, setLoad] = useState<Load>({ status: "loading" })
  const [retry, setRetry] = useState(0)
  const [farmId, setFarmId] = useState("")
  const [tankState, setTankState] = useState<{ farmId: string; list: Tank[] | "error" } | null>(null)
  const [tankRetry, setTankRetry] = useState(0)
  const [table, setTable] = useState<CsvTable | null>(null)
  const [headerBad, setHeaderBad] = useState(false)
  const [bedOf, setBedOf] = useState<Record<string, string>>({})
  const [intervalS, setIntervalS] = useState(String(SENSOR_IMPORT_LIMITS.defaultIntervalS))
  const [result, setResult] = useState<CheckResult | null>(null)
  const [server, setServer] = useState<ServerSummary | null>(null)
  const [busy, setBusy] = useState<null | "check" | { done: number; total: number }>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!user) return   // 사용자를 알기 전에는 '내 농장 없음'을 띄우지 않는다
    let alive = true
    getFarms()
      .then(all => {
        if (!alive) return
        const farms = all.filter(f => f.farm_type === "agriculture" && f.user_id === user?.id)
        setLoad({ status: "ready", farms })
        setFarmId(cur => cur || farms[0]?.id || "")
      })
      .catch(() => { if (alive) setLoad({ status: "error" }) })
    return () => { alive = false }
  }, [retry, user])

  useEffect(() => {
    if (!farmId) return
    let alive = true
    getTanksByFarm(farmId)
      .then(list => { if (alive) setTankState({ farmId, list }) })
      .catch(() => { if (alive) setTankState({ farmId, list: "error" }) })
    return () => { alive = false }
  }, [farmId, tankRetry])

  const tankLoad = tankState?.farmId === farmId ? tankState.list : null
  const tanks = Array.isArray(tankLoad) ? tankLoad : null

  /** 파일의 장치와 장치별 항목(처음 나온 순). */
  const devices = useMemo(() => {
    const byDevice = new Map<string, Set<SensorMetric>>()
    for (const r of table?.rows ?? []) {
      const d = (r[1] ?? "").trim()
      const m = (r[2] ?? "").trim()
      if (!d) continue
      if (!byDevice.has(d)) {
        if (byDevice.size >= 200) continue
        byDevice.set(d, new Set())
      }
      if (m in SENSOR_METRICS) byDevice.get(d)!.add(m as SensorMetric)
    }
    return byDevice
  }, [table])

  const clashes = useMemo(() => clashingDevices(
    Object.fromEntries([...devices].map(([d, ms]) => [d, [...ms]])), bedOf,
  ), [devices, bedOf])

  const clearCheck = () => { setResult(null); setServer(null); setError(null) }

  function loaded(t: CsvTable) {
    const header = t.header.map(h => h.trim().toLowerCase())
    const ok = header.length === SENSOR_HEADER.length && SENSOR_HEADER.every((h, i) => header[i] === h)
    setHeaderBad(!ok)
    setTable(t)
    setNotice(null)
    clearCheck()
    // 장치 이름이 베드 이름과 같으면 미리 잇는다.
    const byName = new Map((tanks ?? []).map(tk => [tk.name.trim(), tk.id]))
    const guess: Record<string, string> = {}
    for (const r of t.rows) {
      const d = (r[1] ?? "").trim()
      if (d && !(d in guess) && byName.has(d)) guess[d] = byName.get(d)!
    }
    setBedOf(guess)
  }

  function reset() {
    setTable(null); setHeaderBad(false); setBedOf({}); clearCheck()
  }

  const interval = Number(intervalS)
  const intervalOk = Number.isInteger(interval) && interval >= 1 && interval <= 86_400
  const mapped = Object.values(bedOf).some(Boolean)

  const post = (rows: unknown[], dryRun: boolean) =>
    agriApi<{ summary: ServerSummary & { inserted?: number } }>("/sensor-import", { method: "POST", json: { farm_id: farmId, rows, dryRun } })

  const message = (e: unknown) => (e instanceof AgriApiError && e.message ? e.message : s.genericError)

  async function check() {
    if (!table || headerBad || !intervalOk) return
    setBusy("check")
    clearCheck()
    try {
      const r = checkSensorFile(table.rows.map((cells, i) => ({ row: i + 2, cells })), bedOf, interval)
      setResult(r)
      const sum: ServerSummary = { fresh: 0, existing: 0, rejected: 0 }
      for (let i = 0; i < r.rows.length; i += SENSOR_IMPORT_LIMITS.maxRowsPerRequest) {
        const res = await post(r.rows.slice(i, i + SENSOR_IMPORT_LIMITS.maxRowsPerRequest), true)
        sum.fresh += res.summary.fresh; sum.existing += res.summary.existing; sum.rejected += res.summary.rejected
      }
      setServer(sum)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    if (!result) return
    const step = SENSOR_IMPORT_LIMITS.maxRowsPerRequest
    let inserted = 0
    setError(null)
    setBusy({ done: 0, total: result.rows.length })
    try {
      for (let i = 0; i < result.rows.length; i += step) {
        const res = await post(result.rows.slice(i, i + step), false)
        inserted += res.summary.inserted ?? 0
        setBusy({ done: Math.min(i + step, result.rows.length), total: result.rows.length })
      }
      reset()
      setNotice(fill(s.saved, { n: inserted }))
    } catch (e) {
      // 앞 묶음은 저장됐을 수 있다 — 다시 검사하면 이미 있는 줄로 잡힌다.
      setError(inserted > 0 ? `${message(e)} ${fill(s.savedBefore, { n: inserted })}` : message(e))
      setServer(null)
    } finally {
      setBusy(null)
    }
  }

  const issueText = useCallback((i: CheckResult["issues"][number]) => {
    const parts = [i.device, i.metric, i.time ? KST.format(new Date(i.time)) : undefined].filter(Boolean)
    const why = i.reason === "invalid" && i.detail ? s.cause[i.detail as keyof typeof s.cause] ?? i.detail : i.detail
    return [parts.join(" · "), why].filter(Boolean).join(" — ")
  }, [s])

  const sortedIssues = useMemo(() => (result?.issues ?? [])
    .map((i, n) => ({ i, n }))
    .sort((a, b) => (ISSUE_ORDER[a.i.reason] - ISSUE_ORDER[b.i.reason]) || (a.n - b.n))
    .slice(0, ISSUE_LIMIT).map(x => x.i), [result])

  if (load.status === "error") return <AgriLoadError onRetry={() => { setLoad({ status: "loading" }); setRetry(n => n + 1) }} message={s.loadFailed} />

  const farms = load.status === "ready" ? load.farms : []
  const working = busy !== null

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/farm365/record" aria-label={s.backAria}
          className="text-muted-foreground hover:text-foreground transition-colors p-2 -ml-2 min-h-[44px] min-w-[44px] flex items-center justify-center">
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </Link>
        <h1 className="text-2xl font-bold text-foreground">{s.title}</h1>
      </div>
      <p className="text-sm text-muted-foreground">{s.intro}</p>

      {notice && <p role="status" className="text-sm rounded-lg bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 px-3 py-2">{notice}</p>}

      {load.status === "loading" ? (
        <div className="h-40 rounded-xl bg-muted/50 animate-pulse" aria-hidden="true" />
      ) : farms.length === 0 ? (
        <Card className="border-border"><CardContent className="py-8 text-center text-sm text-muted-foreground">{s.noFarms}</CardContent></Card>
      ) : (
        <Card className="border-border">
          <CardContent className="p-4 sm:p-6 space-y-6">
            {farms.length > 1 && (
              <div className="space-y-1.5 max-w-sm">
                <Label htmlFor="si-farm">{s.farm}</Label>
                <Select value={farmId} onValueChange={v => { setFarmId(v); reset() }} disabled={working}>
                  <SelectTrigger id="si-farm" className={inputCls}><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    {farms.map(f => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            {tankLoad === "error" ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-red-600 dark:text-red-400">{s.loadFailed}</span>
                <Button type="button" variant="outline" className="min-h-[44px] border-border"
                  onClick={() => { setTankState(null); setTankRetry(n => n + 1) }}>{s.retry}</Button>
              </div>
            ) : tanks !== null && tanks.length === 0 ? (
              <p className="text-sm text-muted-foreground">{s.noBeds}</p>
            ) : (
              <>
                <section className="space-y-3" aria-labelledby="si-step1">
                  <h2 id="si-step1" className="text-sm font-semibold text-foreground">{s.step1}</h2>
                  <details className="rounded-lg border border-border px-3 py-2 text-sm">
                    <summary className="cursor-pointer min-h-[32px] flex items-center gap-2 font-medium">
                      <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />{s.formatTitle}
                    </summary>
                    <p className="mt-2 text-muted-foreground">{s.formatHelp}</p>
                    <pre className="mt-2 overflow-x-auto rounded bg-muted/60 p-2 text-xs">{`time,device,metric,unit,value
2026-12-22T09:00:00+09:00,bed1,ppfd,umol/m2/s,72
2026-12-22T09:00:00+09:00,loop,flow,L/min,12.5
2026-12-22T09:00:00+09:00,tank,water_temp,degC,18.2`}</pre>
                  </details>
                  <CsvFileInput label={s.chooseFile} help={s.fileHelp} maxRows={SENSOR_IMPORT_LIMITS.maxFileRows}
                    messages={{ parseFailed: s.parseFailed, tooManyRows: s.tooManyRows, emptyFile: s.emptyFile }}
                    onLoaded={loaded} disabled={working || tanks === null} />
                  {headerBad && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{s.headerMismatch}</p>}
                </section>

                {table && !headerBad && (
                  <section className="space-y-3" aria-labelledby="si-step2">
                    <h2 id="si-step2" className="text-sm font-semibold text-foreground">{s.step2}</h2>
                    <CsvSample table={table} title={s.filePreview} />
                    <div className="divide-y divide-border rounded-lg border border-border">
                      {[...devices].map(([device, metrics]) => (
                        <div key={device} className="flex flex-col sm:flex-row sm:items-center gap-2 px-3 py-2">
                          <div className="sm:w-1/2 min-w-0">
                            <p className="text-sm font-medium truncate">{device}</p>
                            <p className="text-xs text-muted-foreground">{[...metrics].join(", ") || "—"}</p>
                          </div>
                          <Select value={bedOf[device] ?? SKIP} disabled={working}
                            onValueChange={v => { setBedOf(prev => ({ ...prev, [device]: v === SKIP ? "" : v })); clearCheck() }}>
                            <SelectTrigger aria-label={`${device} → ${s.bed}`} className={`${inputCls} sm:w-1/2`}><SelectValue /></SelectTrigger>
                            <SelectContent className="bg-popover border-border">
                              <SelectItem value={SKIP}>{s.skip}</SelectItem>
                              {(tanks ?? []).map(tk => <SelectItem key={tk.id} value={tk.id}>{tk.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                      ))}
                    </div>
                    {clashes.map(([a, b]) => (
                      <p key={`${a}|${b}`} className="text-xs text-amber-700 dark:text-amber-300">{fill(s.clash, { a, b })}</p>
                    ))}
                    <div className="max-w-[12rem] space-y-1.5">
                      <Label htmlFor="si-interval">{s.interval}</Label>
                      <Input id="si-interval" inputMode="numeric" value={intervalS} className={inputCls} disabled={working}
                        aria-describedby="si-interval-help" aria-invalid={!intervalOk}
                        onChange={e => { setIntervalS(e.target.value); clearCheck() }} />
                      <p id="si-interval-help" className="text-xs text-muted-foreground">{s.intervalHelp}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" onClick={check} disabled={!mapped || !intervalOk || working}
                        className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
                        {busy === "check" ? s.serverChecking : s.check}
                      </Button>
                      <Button type="button" variant="outline" onClick={reset} disabled={working} className="min-h-[44px] border-border">{s.startOver}</Button>
                    </div>
                  </section>
                )}

                {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

                {result && (
                  <section className="space-y-3" aria-labelledby="si-step3">
                    <h2 id="si-step3" className="text-sm font-semibold text-foreground">{s.step3}</h2>
                    <dl className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {(["input", "stored", "duplicate", "conflict", "invalid", "unmapped", "out_of_range", "gaps", "zero_flow"] as const).map(k => (
                        <div key={k} className="rounded-lg bg-muted/50 px-2 py-2 text-center">
                          <dt className="text-xs text-muted-foreground">{s.total[k]}</dt>
                          <dd className="text-lg font-semibold tabular-nums">{result.totals[k].toLocaleString()}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="text-xs text-muted-foreground">{s.totalNote}</p>

                    {result.issues.length > 0 && (
                      <div className="overflow-x-auto rounded-lg border border-border max-h-72 overflow-y-auto">
                        <table className="w-full text-xs">
                          <caption className="text-left px-2 py-1.5 font-medium">{fill(s.issuesTitle, { n: Math.min(ISSUE_LIMIT, result.issues.length) })}</caption>
                          <thead className="bg-muted/60 sticky top-0">
                            <tr className="text-left">
                              <th scope="col" className="px-2 py-1.5 font-medium">{s.issueRow}</th>
                              <th scope="col" className="px-2 py-1.5 font-medium">{s.issueReason}</th>
                              <th scope="col" className="px-2 py-1.5 font-medium">{s.issueWhat}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sortedIssues.map((i, n) => (
                              <tr key={n} className="border-t border-border align-top">
                                <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{i.row ?? "—"}</td>
                                <td className="px-2 py-1.5 whitespace-nowrap">{s.reason[i.reason]}</td>
                                <td className="px-2 py-1.5 break-all">{issueText(i)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <p id="si-progress" role="status" aria-live="polite" className="sr-only">
                      {typeof busy === "object" && busy ? fill(s.saving, { ...busy }) : ""}
                    </p>
                    {server && (
                      <>
                        <p role="status" className="text-sm rounded-lg bg-muted/60 px-3 py-2">{fill(s.serverSummary, { ...server })}</p>
                        {server.fresh === 0 ? (
                          <p className="text-sm text-muted-foreground">{s.nothingNew}</p>
                        ) : (
                          <Button type="button" onClick={save} disabled={working} aria-describedby="si-progress" className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">
                            {typeof busy === "object" && busy ? fill(s.saving, { ...busy }) : fill(s.save, { n: server.fresh })}
                          </Button>
                        )}
                      </>
                    )}
                  </section>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
