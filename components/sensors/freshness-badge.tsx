"use client"

// 측정값이 "지금 값"인지 한 줄로 알려 준다 — 판정은 lib/device-offline.ts(tankFreshness).
//
//  · 수신 중      → 시계 + "3분 전"
//  · 수신 끊김    → 회색 배지 "수신 끊김 · 42분 전" (초록·정상으로 그리지 않는다)
//  · 측정 전      → 중립 배지 "측정 전"
//  · 수기 기록만  → "마지막 기록 3시간 전" (끊김이 아니다)
//
// 색만으로 뜻을 전하지 않는다 — 아이콘과 글자를 함께 쓴다. 양식장·스마트팜 화면이 함께 쓴다.
import { Clock, WifiOff, CircleDashed } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/lib/i18n-context"
import type { Dict } from "@/lib/i18n"
import type { Freshness } from "@/lib/device-offline"

/** N분 → "N분 전". 공용 time 사전(4개 언어)을 쓴다. 시각을 받지 않고 분을 받는다 — 지금 시각은
 *  부르는 쪽이 useNow 로 들고 있고, 여기서 Date.now 를 읽으면 화면이 제때 다시 그려지지 않는다. */
export function agoFromMinutes(time: Dict["time"], minutes: number): string {
  if (minutes < 1) return time.justNow
  if (minutes < 60) return time.minutesAgo.replace("{{n}}", String(minutes))
  const h = Math.floor(minutes / 60)
  if (h < 24) return time.hoursAgo.replace("{{n}}", String(h))
  return time.daysAgo.replace("{{n}}", String(Math.floor(h / 24)))
}

/** 배지에 적을 글자만 필요할 때(목록 한 줄·aria). 적을 것이 없으면 빈 문자열. */
export function freshnessText(t: Dict, f: Freshness): string {
  switch (f.state) {
    case "pending": return t.freshness.pending
    case "offline": return f.minutes === null
      ? t.freshness.offline
      : t.freshness.offlineAgo.replace("{{ago}}", agoFromMinutes(t.time, f.minutes))
    case "manual": return f.minutes === null ? "" : t.freshness.lastRecord.replace("{{ago}}", agoFromMinutes(t.time, f.minutes))
    case "live": return f.minutes === null ? "" : agoFromMinutes(t.time, f.minutes)
    default: return ""
  }
}

export function FreshnessBadge({ freshness, className }: { freshness: Freshness; className?: string }) {
  const { t } = useT()
  const text = freshnessText(t, freshness)
  if (!text) return null

  if (freshness.state === "offline" || freshness.state === "pending") {
    const Icon = freshness.state === "offline" ? WifiOff : CircleDashed
    return (
      <span
        role="status"
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap tabular-nums",
          className,
        )}
      >
        <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
        {text}
      </span>
    )
  }
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap tabular-nums", className)}>
      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
      {text}
    </span>
  )
}
