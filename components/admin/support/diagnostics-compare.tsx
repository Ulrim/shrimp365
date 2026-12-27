"use client"

// 요청할 때 붙은 진단 스냅숏 ↔ 그 농장의 지금 연동 상태. A/S 가 "그때 무엇이 문제였고
// 지금은 어떤지"를 한눈에 견주는 곳이다. 스냅숏은 서버가 걸러 만든 것이지만(기기 키 없음)
// 원문을 보여 줄 때는 화면에서도 한 번 더 가린다.
import { useMemo } from "react"
import { ArrowRight, Stethoscope } from "lucide-react"
import { cn } from "@/lib/utils"
import type { FarmIntegration } from "@/lib/integration-status"
import { maskSecrets as maskText } from "@/lib/integration-status"
import { maskSecrets as maskFields } from "@/components/admin/diagnostics-view"
import { CopyButton, Empty, Section, absTime } from "@/components/admin/user-detail/parts"
import { LinkStateDot, WarningBadges } from "@/components/admin/integration/parts"
import { compareDevices, parseSnapshot, type DeviceCompare, type Snapshot } from "@/components/admin/support/logic"

const DETAILS_SUMMARY_CLS =
  "cursor-pointer select-none inline-flex items-center min-h-[44px] text-sm text-muted-foreground hover:text-foreground rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

function DeviceBlock({ d, hasSnapshot, hasCurrent }: { d: DeviceCompare; hasSnapshot: boolean; hasCurrent: boolean }) {
  return (
    <li className="rounded-lg border border-border bg-background p-3 min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-foreground break-words min-w-0">{d.name}</span>
        {d.tank_name && <span className="text-xs text-muted-foreground break-words">{d.tank_name}</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {hasSnapshot && (d.before ? <LinkStateDot state={d.before.state} /> : <span className="text-muted-foreground">그때 없던 기기</span>)}
        {hasSnapshot && hasCurrent && <ArrowRight className="w-3 h-3 text-muted-foreground" aria-label="지금은" role="img" />}
        {hasCurrent && (d.now ? <LinkStateDot state={d.now.state} /> : <span className="text-muted-foreground">지금은 없는 기기</span>)}
        <WarningBadges warnings={(d.now ?? d.before)?.warnings} />
      </div>

      {/* 좁은 화면은 줄마다 "요청할 때 → 지금"을 위아래로, sm 이상은 두 열로 나란히. */}
      {/* 열 머리는 눈으로 보는 용도다 — 읽기 프로그램에는 칸마다 붙인 이름표가 읽힌다. */}
      <div className="mt-2 hidden sm:grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-2 text-xs text-muted-foreground" aria-hidden="true">
        <span />
        <span>{hasSnapshot ? "요청할 때" : ""}</span>
        <span>{hasCurrent ? "지금" : ""}</span>
      </div>
      <dl className="mt-1.5 space-y-1.5 text-xs">
        {d.rows.filter(r => r.key !== "state").map(r => (
          <div key={r.key} className="sm:grid sm:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-2 min-w-0">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className={cn("min-w-0 text-foreground/80 tabular-nums", r.mono ? "font-mono break-all whitespace-pre-wrap" : "break-words")}>
              <span className="font-sans text-muted-foreground sm:sr-only">요청할 때 </span>
              {r.before ?? "—"}
            </dd>
            <dd className={cn(
              "min-w-0 tabular-nums",
              r.changed ? "font-semibold text-foreground" : "text-foreground/80",
              r.mono ? "font-mono break-all whitespace-pre-wrap" : "break-words",
            )}>
              <span className="font-sans font-normal text-muted-foreground sm:sr-only">지금 </span>
              {r.changed && <span aria-hidden="true">→ </span>}
              {r.now ?? "—"}
              {r.changed && <span className="sr-only"> (바뀜)</span>}
            </dd>
          </div>
        ))}
      </dl>

      <SourceStats device={d} />
    </li>
  )
}

/** 브리지가 하트비트에 실은 소스 통계(시설 ID, 코드 수 …). 자주 볼 것이 아니라 접어 둔다. */
function SourceStats({ device }: { device: DeviceCompare }) {
  const detail = (device.now ?? device.before)?.heartbeat?.detail
  const entries = Object.entries(detail ?? {})
  if (entries.length === 0) return null
  return (
    <details className="mt-1">
      <summary className={cn(DETAILS_SUMMARY_CLS, "text-xs")}>소스 통계 {device.now ? "(지금)" : "(요청할 때)"}</summary>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {entries.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-mono text-muted-foreground break-all">{k}</dt>
            <dd className="font-mono text-foreground break-all tabular-nums">{String(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function SnapshotEvents({ snapshot }: { snapshot: Snapshot }) {
  if (snapshot.events.length === 0) return null
  return (
    <details>
      <summary className={DETAILS_SUMMARY_CLS}>요청 전의 연동 사건 {snapshot.events.length}건</summary>
      <ul className="space-y-1.5 text-xs">
        {snapshot.events.map((e, i) => (
          <li key={i} className="min-w-0">
            <span className="text-muted-foreground tabular-nums">{absTime(e.created_at)}</span>{" "}
            <span className="font-mono text-foreground">{e.kind ?? "?"}</span>
            {e.device_name && <span className="text-foreground/80 break-words"> · {e.device_name}</span>}
            {e.detail && <p className="font-mono text-foreground/80 break-all whitespace-pre-wrap">{e.detail}</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function DiagnosticsCompare({ diagnostics, current, now }: {
  /** 요청에 저장된 진단(jsonb 그대로) */
  diagnostics: unknown
  /** 그 농장의 지금 연동 상태. 읽지 못했으면 null */
  current: FarmIntegration | null
  now: number
}) {
  const snapshot = useMemo(() => parseSnapshot(diagnostics), [diagnostics])
  const devices = useMemo(() => compareDevices(snapshot, current, now), [snapshot, current, now])
  // 이름에 key·token 이 든 칸은 값을 줄이고, 문자열 안에 섞인 키·토큰 꼴도 가린다.
  const raw = useMemo(() => maskText(JSON.stringify(maskFields(diagnostics ?? {}), null, 2) ?? "{}"), [diagnostics])
  const hasRaw = raw !== "{}"

  return (
    <Section icon={Stethoscope} title="연동 상태">
      <div className="space-y-3">
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            요청할 때:{" "}
            {snapshot
              ? <span className="text-foreground tabular-nums">{absTime(snapshot.generated_at)}</span>
              : "진단이 첨부되지 않았습니다"}
          </p>
          <p>
            지금:{" "}
            {current
              ? <span className="text-foreground tabular-nums">{absTime(current.generated_at)}</span>
              : "지금 상태를 읽지 못했습니다"}
          </p>
          {(snapshot?.tables_missing || current?.tablesMissing) && (
            <p role="note">
              연동 상태 표(araon_service.sql)가 없{current?.tablesMissing ? "어" : "던 때의 진단이라"} 브리지 정보(밀린 줄·버전·오류)가 비어 있을 수 있습니다.
            </p>
          )}
        </div>

        {devices.length === 0 ? (
          <Empty>이 농장에 등록된 기기가 없습니다</Empty>
        ) : (
          <ul className="space-y-2">
            {devices.map(d => <DeviceBlock key={d.id} d={d} hasSnapshot={!!snapshot} hasCurrent={!!current} />)}
          </ul>
        )}

        {snapshot && <SnapshotEvents snapshot={snapshot} />}

        {hasRaw && (
          <details>
            <summary className={DETAILS_SUMMARY_CLS}>진단 원문 보기</summary>
            <div className="relative">
              <div className="absolute right-1 top-1"><CopyButton value={raw} label="진단 원문 복사" /></div>
              <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 pr-10 text-[11px] leading-relaxed font-mono text-foreground whitespace-pre-wrap break-all">{raw}</pre>
            </div>
          </details>
        )}
      </div>
    </Section>
  )
}
