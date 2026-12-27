"use client"

// 연동 상태 배지 — 색 + 아이콘 + 글자를 함께 쓴다(색만으로 뜻을 전하지 않는다).
// 끊김은 몇 시간씩 이어질 수 있어 깜빡이지 않는다. `never` 와 `inactive` 는 같은 회색이라
// 아이콘과 테두리(실선/점선)로 가른다.
import { CheckCircle2, CircleDashed, Clock, Power, WifiOff } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAgriT } from "@/lib/i18n-context"
import { AGRI_STATUS_STYLES } from "@/lib/agri-standards"
import type { IconComponent } from "@/types"
import type { LinkState } from "./integration-api"

export const LINK_STATE_STYLES: Record<LinkState, { icon: IconComponent; bg: string; text: string }> = {
  ok:       { icon: CheckCircle2, bg: AGRI_STATUS_STYLES.정상.bg,   text: AGRI_STATUS_STYLES.정상.text },
  delayed:  { icon: Clock,        bg: AGRI_STATUS_STYLES.주의.bg,   text: AGRI_STATUS_STYLES.주의.text },
  offline:  { icon: WifiOff,      bg: AGRI_STATUS_STYLES.위험.bg,   text: AGRI_STATUS_STYLES.위험.text },
  never:    { icon: CircleDashed, bg: AGRI_STATUS_STYLES.미측정.bg, text: AGRI_STATUS_STYLES.미측정.text },
  inactive: { icon: Power,        bg: `${AGRI_STATUS_STYLES.미측정.bg} border-dashed`, text: AGRI_STATUS_STYLES.미측정.text },
}

export function LinkStateBadge({ state, size = "sm", className }: { state: LinkState; size?: "sm" | "md"; className?: string }) {
  const { integration } = useAgriT()
  const style = LINK_STATE_STYLES[state]
  const Icon = style.icon
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap",
      size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
      style.bg, style.text, className,
    )}>
      <span aria-hidden="true" className="shrink-0 inline-flex"><Icon className={size === "sm" ? "w-3 h-3" : "w-3.5 h-3.5"} /></span>
      {integration.state[state]}
    </span>
  )
}
