"use client"

// 연동 상태의 답 한 줄 + 요약 4칸. 나쁜 것이 이긴다: 끊김 > 확인 필요 > 늦어짐 > 정상 > 아직.
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, LayoutGrid, WifiOff } from "lucide-react"
import { useAgriT, useT } from "@/lib/i18n-context"
import { StatCard } from "@/components/agri/dashboard/stat-card"
import { fill } from "@/components/agri/farms/form-styles"
import type { IconComponent } from "@/types"
import { blockedCount, clockTime, headlineOf, type Headline, type IntegrationResponse } from "./integration-api"

const HEADLINE_STYLES: Record<Headline, { icon: IconComponent; color: string }> = {
  offline: { icon: WifiOff,      color: "text-red-600 dark:text-red-400" },
  attention: { icon: AlertTriangle, color: "text-red-600 dark:text-red-400" },
  delayed: { icon: Clock,        color: "text-amber-600 dark:text-amber-400" },
  ok:      { icon: CheckCircle2, color: "text-emerald-600 dark:text-emerald-400" },
  never:   { icon: CircleDashed, color: "text-muted-foreground" },
}

export function IntegrationSummary({ data }: { data: IntegrationResponse }) {
  const { integration: it } = useAgriT()
  const { locale } = useT()
  const s = data.summary
  const kind = headlineOf(s, data.devices)
  const style = HEADLINE_STYLES[kind]
  const Icon = style.icon
  const n = kind === "offline" ? s.offline : kind === "attention" ? blockedCount(data.devices) : kind === "delayed" ? s.delayed : 0

  return (
    <section aria-labelledby="link-headline" className="space-y-4">
      <div>
        <div className="flex items-start gap-2">
          <span aria-hidden="true" className={`shrink-0 ${style.color}`}><Icon className="w-6 h-6" /></span>
          <h2 id="link-headline" className="text-lg font-semibold text-foreground tabular-nums break-words min-w-0">
            {fill(it.headline[kind], { n })}
          </h2>
        </div>
        <p className="text-xs text-muted-foreground tabular-nums mt-1">
          {fill(it.checkedAt, { time: clockTime(data.generated_at, locale) })}
        </p>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={CheckCircle2} label={it.summary.ok} value={s.ok}
          iconBg="bg-emerald-500/10" iconColor="text-emerald-600 dark:text-emerald-400" />
        <StatCard icon={Clock} label={it.summary.delayed} value={s.delayed}
          iconBg="bg-amber-500/10" iconColor="text-amber-600 dark:text-amber-400" />
        <StatCard icon={WifiOff} label={it.summary.offline} value={s.offline}
          iconBg="bg-red-500/10" iconColor="text-red-600 dark:text-red-400" />
        <StatCard icon={LayoutGrid} label={it.summary.total} value={s.total}
          sub={s.never > 0 ? fill(it.summary.neverSub, { n: s.never }) : undefined}
          iconBg="bg-muted" iconColor="text-muted-foreground" />
      </div>
    </section>
  )
}
