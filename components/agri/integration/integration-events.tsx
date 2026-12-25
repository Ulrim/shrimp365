"use client"

// 최근에 있었던 일 — 끊김·회복 같은 사건을 시간순으로. 사건의 detail 은 운영자용이라 그리지 않는다.
import { AlertTriangle, CheckCircle2, Clock, RotateCw, Settings2, WifiOff } from "lucide-react"
import { useAgriT, useT } from "@/lib/i18n-context"
import { agoLabel } from "@/components/agri/dashboard/time-ago"
import { fill } from "@/components/agri/farms/form-styles"
import type { IntegrationEventKind } from "@/lib/integration-status"
import type { IconComponent } from "@/types"
import { eventLabel, type LinkDevice, type LinkEvent } from "./integration-api"

const MAX_EVENTS = 20

const EVENT_STYLES: Record<IntegrationEventKind, { icon: IconComponent; color: string }> = {
  offline:      { icon: WifiOff,       color: "text-red-600 dark:text-red-400" },
  recovered:    { icon: CheckCircle2,  color: "text-emerald-600 dark:text-emerald-400" },
  error:        { icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400" },
  restart:      { icon: RotateCw,      color: "text-muted-foreground" },
  config_error: { icon: Settings2,     color: "text-red-600 dark:text-red-400" },
  clock_skew:   { icon: Clock,         color: "text-amber-600 dark:text-amber-400" },
}

interface IntegrationEventsProps {
  events: readonly LinkEvent[]
  /** 사건을 베드 이름으로 적으려고 받는다. */
  devices: readonly LinkDevice[]
  /** 기록할 수 없는 때(기록 표가 아직 없음)나 지금 끊김·늦어짐이 있는 때 — 빈 목록을 "아무 일 없었다"로 읽히게 두지 않는다. */
  quietWhenEmpty: boolean
}

export function IntegrationEvents({ events, devices, quietWhenEmpty }: IntegrationEventsProps) {
  const { integration: it } = useAgriT()
  const { t } = useT()
  const shown = events.filter(e => e.kind in EVENT_STYLES).slice(0, MAX_EVENTS)
  // 끊김은 하루 한 번 도는 점검이 적는다. 방금 끊긴 기기는 위 카드에 "끊김"으로 떠 있어도 여기엔 아직 없다.
  if (shown.length === 0 && quietWhenEmpty) return null
  return (
    <section aria-labelledby="link-events-title" className="space-y-2">
      <h2 id="link-events-title" className="text-base font-semibold text-foreground">{it.eventsTitle}</h2>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{it.eventsEmpty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((e, i) => {
            const style = EVENT_STYLES[e.kind]
            const Icon = style.icon
            return (
              <li key={`${e.created_at}-${e.kind}-${i}`} className="flex items-start gap-3 py-3">
                <span aria-hidden="true" className={`mt-0.5 shrink-0 ${style.color}`}><Icon className="w-4 h-4" /></span>
                <p className="text-sm text-foreground min-w-0 flex-1 break-words">{fill(it.event[e.kind], { name: eventLabel(e, devices) })}</p>
                <time dateTime={e.created_at} className="text-xs text-muted-foreground tabular-nums shrink-0">{agoLabel(t.time, e.created_at)}</time>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
