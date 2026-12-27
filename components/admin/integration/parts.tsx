"use client"

// 연동 상태를 운영자 화면에 그리는 조각 — 연동 관제와 A/S 한 건 화면이 함께 쓴다.
// 콘솔 규칙대로 상태는 점 + 글자, 색은 Tone 으로만.
import { Dot, NeutralBadge, TONE_TEXT } from "@/components/admin/user-detail/parts"
import { cn } from "@/lib/utils"
import type { DeviceState } from "@/lib/integration-status"
import { LINK_STATE_LABEL, LINK_STATE_TONE, deviceFacts, type LooseDevice } from "@/components/admin/integration/logic"

export function LinkStateDot({ state }: { state: DeviceState | null | undefined }) {
  if (!state) return <span className="text-xs text-muted-foreground">상태 모름</span>
  const tone = LINK_STATE_TONE[state]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap", TONE_TEXT[tone])}>
      <Dot tone={tone} />
      {LINK_STATE_LABEL[state]}
    </span>
  )
}

/** 경고 사유 — 코드 그대로(로그·문서에서 찾기 쉽게). */
export function WarningBadges({ warnings }: { warnings: readonly string[] | null | undefined }) {
  if (!warnings?.length) return null
  return (
    <span className="inline-flex flex-wrap gap-1">
      {warnings.map(w => <NeutralBadge key={w}><span className="font-mono">{w}</span></NeutralBadge>)}
    </span>
  )
}

/** 기기 한 대 — 이름·상태·경고와 사실 줄(마지막 수신·수신율·밀린 줄·버전·오류 …). */
export function DeviceFactsCard({ device, refMs }: { device: LooseDevice; refMs: number }) {
  // "상태"는 머리 줄의 점으로 이미 보인다.
  const facts = deviceFacts(device, refMs).filter(f => f.key !== "state")
  return (
    <div className="rounded-lg border border-border bg-background p-3 min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-foreground break-words min-w-0">{device.device_name || "이름 없는 기기"}</span>
        {device.tank_name && <span className="text-xs text-muted-foreground break-words">{device.tank_name}</span>}
        <LinkStateDot state={device.state} />
        <WarningBadges warnings={device.warnings} />
      </div>
      <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {facts.map(f => (
          <div key={f.key} className={cn("flex gap-2 min-w-0", f.mono && "sm:col-span-2")}>
            <dt className="text-muted-foreground shrink-0 w-20">{f.label}</dt>
            <dd className={cn("text-foreground min-w-0 tabular-nums", f.mono ? "font-mono break-all whitespace-pre-wrap" : "break-words")}>
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
