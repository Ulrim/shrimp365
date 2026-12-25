"use client"

// A/S 요청 상태 배지 — 색 + 아이콘 + 글자를 함께 쓴다(색만으로 뜻을 전하지 않는다).
import { Archive, CheckCircle2, Inbox, MessageCircleQuestion, Wrench } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAgriT } from "@/lib/i18n-context"
import { AGRI_STATUS_STYLES } from "@/lib/agri-standards"
import type { IconComponent } from "@/types"
import type { TicketStatus } from "./support-api"

export const TICKET_STATUS_STYLES: Record<TicketStatus, { icon: IconComponent; cls: string }> = {
  open:         { icon: Inbox,                 cls: "bg-sky-500/15 border-sky-500/20 text-sky-800 dark:text-sky-300" },
  in_progress:  { icon: Wrench,                cls: "bg-brand-a10 border-brand-a25 text-brand-fg" },
  waiting_user: { icon: MessageCircleQuestion, cls: `${AGRI_STATUS_STYLES.주의.bg} ${AGRI_STATUS_STYLES.주의.text}` },
  resolved:     { icon: CheckCircle2,          cls: `${AGRI_STATUS_STYLES.정상.bg} ${AGRI_STATUS_STYLES.정상.text}` },
  closed:       { icon: Archive,               cls: `${AGRI_STATUS_STYLES.미측정.bg} ${AGRI_STATUS_STYLES.미측정.text}` },
}

export function TicketStatusBadge({ status, size = "sm", className }: { status: TicketStatus; size?: "sm" | "md"; className?: string }) {
  const { support } = useAgriT()
  // 서버가 먼저 바뀌어 모르는 상태가 와도 화면이 죽지 않게.
  const style = TICKET_STATUS_STYLES[status] ?? TICKET_STATUS_STYLES.closed
  const Icon = style.icon
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap",
      size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
      style.cls, className,
    )}>
      <span aria-hidden="true" className="shrink-0 inline-flex"><Icon className={size === "sm" ? "w-3 h-3" : "w-3.5 h-3.5"} /></span>
      {support.status[status] ?? status}
    </span>
  )
}
