"use client"

// 최근에 있었던 일 — 끊김·회복 같은 사건을 시간순으로. 사건의 detail 은 운영자용이라 그리지 않는다.
import { AlertTriangle, CheckCircle2, Clock, RotateCw, Settings2, WifiOff } from "lucide-react"
import { useAgriT, useT } from "@/lib/i18n-context"
import { agoLabel } from "@/components/agri/dashboard/time-ago"
import { fill } from "@/components/agri/farms/form-styles"
import type { IntegrationEventKind } from "@/lib/integration-status"
import type { IconComponent } from "@/types"
import type { LinkEvent } from "./integration-api"

const MAX_EVENTS = 20

const EVENT_STYLES: Record<IntegrationEventKind, { icon: IconComponent; color: string }> = {
  offline:      { icon: WifiOff,       color: "text-red-600 dark:text-red-400" },
  recovered:    { icon: CheckCircle2,  color: "text-emerald-600 dark:text-emerald-400" },
  error:        { icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400" },
  restart:      { icon: RotateCw,      color: "text-muted-foreground" },
  config_error: { icon: Settings2,     color: "text-red-600 dark:text-red-400" },
  clock_skew:   { icon: Clock,         color: "text-amber-600 dark:text-amber-400" },
}

export function IntegrationEvents({ events }: { events: readonly LinkEvent[] }) {
  const { integration: it } = useAgriT()
  const { t } = useT()
  const shown = events.filter(e => e.kind in EVENT_STYLES).slice(0, MAX_EVENTS)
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
                <p className="text-sm text-foreground min-w-0 flex-1 break-words">{fill(it.event[e.kind], { name: e.device_name || "—" })}</p>
                <time dateTime={e.created_at} className="text-xs text-muted-foreground tabular-nums shrink-0">{agoLabel(t.time, e.created_at)}</time>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
