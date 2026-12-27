"use client"

// 베드(기기) 한 장 — 이름·상태 / 연동기·버전·살아 있는지 / 마지막 수신·24시간 수신율 / 경고.
//
// "마지막으로 받은 때"는 **측정값**이 마지막으로 도착한 때다. 연동기가 살아 있다는 신호는
// 값이 아니므로 따로 적는다 — 연동기만 켜져 있고 값은 몇 시간째 안 오는 일이 실제로 있다.
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { useAgriT, useT } from "@/lib/i18n-context"
import { agoLabel } from "@/components/agri/dashboard/time-ago"
import { fill } from "@/components/agri/farms/form-styles"
import { fmtTime } from "@/components/agri/forecast/forecast-api"
import { LinkStateBadge } from "./link-state-badge"
import { LinkWarningList } from "./link-warning-list"
import { deviceLabel, ratePct, type LinkDevice, type LinkState } from "./integration-api"

const TILE_CLS = "rounded-lg bg-muted/50 px-3 py-2 min-w-0"

/** 마지막 수신 값의 글자색 — 좋고 나쁨은 배지가 말하고, 이 색은 거드는 정도다. */
const SEEN_CLS: Record<LinkState, string> = {
  ok: "text-foreground",
  delayed: "text-amber-600 dark:text-amber-400",
  offline: "text-red-600 dark:text-red-400",
  never: "text-foreground",
  inactive: "text-foreground",
}

export function DeviceLinkCard({ device }: { device: LinkDevice }) {
  const { integration: it } = useAgriT()
  const { t, locale } = useT()
  const hb = device.heartbeat
  const pct = ratePct(device)
  const name = deviceLabel(device)

  return (
    <Card className={cn("bg-card border-border", device.state === "inactive" && "opacity-70")}>
      <CardContent className="p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base font-semibold text-foreground truncate min-w-0">{name}</h3>
          <LinkStateBadge state={device.state} size="md" className="shrink-0" />
        </div>

        <p className="text-xs text-muted-foreground break-words">
          {hb ? (
            <>
              {it.bridgeName}
              {hb.version && <> · <span className="font-mono tabular-nums">v{hb.version}</span></>}
              {typeof device.bridge_alive === "boolean" && (
                <> · <span className={cn("tabular-nums", !device.bridge_alive && "font-medium text-amber-600 dark:text-amber-400")}>
                  {fill(device.bridge_alive ? it.bridgeAlive : it.bridgeSilent, { ago: agoLabel(t.time, hb.reported_at) || "—" })}
                </span></>
              )}
            </>
          ) : device.device_name}
        </p>

        {device.state === "never" ? (
          <p className="text-sm text-muted-foreground">{it.neverHint}</p>
        ) : device.state === "inactive" ? (
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{it.inactiveHint}</p>
            <Link href="/farm365/farms"
              className="inline-flex items-center min-h-[44px] text-sm font-medium text-brand-fg underline underline-offset-4 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {it.manageDevices}
            </Link>
          </div>
        ) : (
          // 수신율은 알 때만 그린다 — 전송 주기를 모르거나 막 설치한 기기에 낮은 숫자를 지어내지 않는다.
          <dl className={cn("grid gap-2", pct !== null && "grid-cols-2")}>
            <div className={TILE_CLS}>
              <dt className="text-xs text-muted-foreground">{it.lastSeen}</dt>
              <dd className={cn("text-xl font-semibold tabular-nums break-words", SEEN_CLS[device.state])}>
                {agoLabel(t.time, device.last_seen_at) || "—"}
              </dd>
              {/* 정확한 시각은 늘 적어 둔다 — 휴대폰에는 마우스를 올리는 동작이 없다. */}
              <dd className="text-xs text-muted-foreground tabular-nums">{fmtTime(device.last_seen_at, locale)}</dd>
            </div>
            {pct !== null && (
              <div className={TILE_CLS}>
                <dt className="text-xs text-muted-foreground">{it.rate24h}</dt>
                <dd className="text-xl font-semibold tabular-nums text-foreground">{pct}%</dd>
                <dd>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden mt-1" role="img" aria-label={fill(it.rate24hAria, { pct })}>
                    <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums mt-1">
                    {fill(it.rateCount, { got: device.readings_24h.toLocaleString(), expected: device.expected_24h.toLocaleString() })}
                  </p>
                </dd>
              </div>
            )}
          </dl>
        )}

        <LinkWarningList device={device} />
      </CardContent>
    </Card>
  )
}
