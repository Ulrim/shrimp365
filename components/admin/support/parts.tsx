"use client"

// A/S 요청(운영자) 화면의 작은 조각 — 상태 점·우선순위 배지·경과 표기.
import { Dot, NeutralBadge, TONE_TEXT } from "@/components/admin/user-detail/parts"
import { cn } from "@/lib/utils"
import type { SupportPriority, SupportStatus } from "@/lib/support"
import { PRIORITY_LABEL, STATUS_LABEL, STATUS_TONE, type ElapsedInfo } from "@/components/admin/support/logic"

/** 목록·표·필터가 함께 쓰는 select 모양(users-view 와 같고 터치 높이만 키웠다). */
export const SELECT_CLS =
  "min-h-[44px] rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"

export function TicketStatusDot({ status }: { status: SupportStatus }) {
  const tone = STATUS_TONE[status]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap", TONE_TEXT[tone])}>
      <Dot tone={tone} />
      {STATUS_LABEL[status]}
    </span>
  )
}

export function PriorityBadge({ priority }: { priority: SupportPriority }) {
  if (priority === "urgent") return <NeutralBadge strong>{PRIORITY_LABEL.urgent}</NeutralBadge>
  if (priority === "high") return <NeutralBadge>{PRIORITY_LABEL.high}</NeutralBadge>
  return <span className="text-xs text-muted-foreground whitespace-nowrap">{PRIORITY_LABEL[priority]}</span>
}

/** 접수 후 경과. 응대가 늦으면 색에 더해 글자로도 알린다. */
export function ElapsedText({ info }: { info: ElapsedInfo }) {
  return (
    <span className={cn("tabular-nums whitespace-nowrap", info.tone ? cn(TONE_TEXT[info.tone], "font-semibold") : "text-muted-foreground")}>
      {info.label}
      {info.late ? " · 응대 지연" : info.awaiting ? " · 첫 답글 전" : ""}
    </span>
  )
}

export function ticketNo(n: number): string {
  return `#${n}`
}
