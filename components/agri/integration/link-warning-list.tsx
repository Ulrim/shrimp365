"use client"

// 기기 카드 안의 경고 — 농가가 읽는 말로만 적는다. 연동기가 남긴 오류 원문(last_error)은
// 영문 기술 문구라 여기 그리지 않는다(운영자 화면에서만 본다).
import { Ban, Clock, Hourglass, Settings2, Unplug } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAgriT } from "@/lib/i18n-context"
import { AGRI_STATUS_STYLES } from "@/lib/agri-standards"
import { fill } from "@/components/agri/farms/form-styles"
import type { IconComponent } from "@/types"
import { skewMinutes, type LinkDevice, type LinkWarning } from "./integration-api"

const WARNING_STYLES: Record<LinkWarning, { icon: IconComponent; box: string; iconColor: string }> = {
  // 연동기는 켜져 있는데 값이 안 온다 — 기다려서 풀리는 일이 아니라 맨 위에, 위험색으로.
  no_data:      { icon: Unplug,    box: AGRI_STATUS_STYLES.위험.bg, iconColor: AGRI_STATUS_STYLES.위험.text },
  backlog:      { icon: Hourglass, box: AGRI_STATUS_STYLES.주의.bg, iconColor: AGRI_STATUS_STYLES.주의.text },
  config_error: { icon: Settings2, box: AGRI_STATUS_STYLES.위험.bg, iconColor: AGRI_STATUS_STYLES.위험.text },
  clock_skew:   { icon: Clock,     box: AGRI_STATUS_STYLES.주의.bg, iconColor: AGRI_STATUS_STYLES.주의.text },
  rejected:     { icon: Ban,       box: AGRI_STATUS_STYLES.주의.bg, iconColor: AGRI_STATUS_STYLES.주의.text },
}

export function LinkWarningList({ device }: { device: LinkDevice }) {
  const { integration: it } = useAgriT()
  const hb = device.heartbeat
  // 모르는 코드가 와도(서버가 먼저 바뀐 경우) 깨지지 않게 아는 것만 그린다.
  const warnings = device.warnings.filter((w): w is LinkWarning => w in WARNING_STYLES)
  if (!hb || warnings.length === 0) return null
  const vars: Record<LinkWarning, Record<string, number>> = {
    no_data: {},
    backlog: { n: hb.outbox_pending },
    config_error: {},
    clock_skew: { m: skewMinutes(hb.clock_skew_s) },
    rejected: { n: hb.rejected_count },
  }
  return (
    <ul role="list" className="space-y-2">
      {warnings.map(w => {
        const style = WARNING_STYLES[w]
        const Icon = style.icon
        return (
          <li key={w} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm text-foreground", style.box)}>
            <span aria-hidden="true" className={cn("mt-0.5 shrink-0", style.iconColor)}><Icon className="w-4 h-4" /></span>
            <div className="min-w-0 break-words">
              <p className="font-medium tabular-nums">{fill(it.warning[w].title, vars[w])}</p>
              <p className="text-muted-foreground">{it.warning[w].body}</p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
