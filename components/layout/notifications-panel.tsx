"use client"

import { useState, useEffect, useRef } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Bell, BellRing, X, CheckCircle2, AlertCircle, XCircle, Info, CheckCheck, RefreshCw, ArrowRight } from "lucide-react"
import { getAlerts, resolveAlert } from "@/lib/db"
import { MOCK_ALERTS, isTestAccount } from "@/lib/mock-data"
import { useAuth } from "@/lib/auth-context"
import { useT } from "@/lib/i18n-context"
import { formatDateTime } from "@/lib/utils"
import { AGRI_PREFIX, isAgriPath } from "@/lib/agri-route"
import { hasThresholdLine } from "@/lib/thresholds"
import { isOfflineAlert } from "@/lib/device-offline"
import { useAlertText } from "@/lib/use-alert-text"
import type { Alert } from "@/types"
import type { AlertNotifyPermission } from "@/lib/use-alert-notifications"

interface NotificationsPanelProps {
  open: boolean
  onClose: () => void
  onCountChange?: (count: number) => void
  /** 기기 알림 상태 — 헤더가 훅에서 받아 내려 준다. */
  notifyPermission?: AlertNotifyPermission
  /** 권한이 있어도 이 브라우저가 실제로 띄울 수 있는지. 안드로이드 크롬은 못 띄운다. */
  notifyDeliverable?: boolean
  /** 서버 푸시 구독이 살아 있는지 — 참이면 앱을 닫아도 알림이 온다. */
  notifyPushActive?: boolean
  onEnableNotify?: () => void
}

const TYPE_ICON: Record<Alert["type"], React.ReactNode> = {
  danger:  <XCircle className="w-4 h-4 text-red-400 shrink-0" />,
  warning: <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />,
  info:    <Info className="w-4 h-4 text-ocean-400 shrink-0" />,
}

const TYPE_BG: Record<Alert["type"], string> = {
  danger:  "border-red-500/20 bg-red-500/5",
  warning: "border-amber-500/20 bg-amber-500/5",
  info:    "border-ocean-500/20 bg-ocean-500/5",
}

export function NotificationsPanel({ open, onClose, onCountChange, notifyPermission, notifyDeliverable = true, notifyPushActive = false, onEnableNotify }: NotificationsPanelProps) {
  const { user } = useAuth()
  const { t } = useT()
  // 알림 문구·이름표는 서버가 한국어로 저장한다 — 볼 때 현재 언어로 바꾼다(lib/alert-i18n.ts).
  // 한국어 화면에서는 저장된 문구·기존 이름표 그대로다.
  const { alertText, alertParamLabel } = useAlertText()
  // "더 보기"는 지금 보는 화면의 축을 따른다 — 농업 화면이면 양액 관리로.
  const isAgri = isAgriPath(usePathname() ?? "")
  const router = useRouter()
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [loading, setLoading] = useState(false)
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const loadAlerts = async () => {
    setLoading(true)
    try {
      const data = await getAlerts(true)
      const mock = isTestAccount(user?.email)
      const final = data.length ? data : (mock ? MOCK_ALERTS.filter(a => !a.resolved) : [])
      setAlerts(final)
      onCountChange?.(final.length)
    } catch {
      if (isTestAccount(user?.email)) {
        const mock = MOCK_ALERTS.filter(a => !a.resolved)
        setAlerts(mock)
        onCountChange?.(mock.length)
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) loadAlerts()
  }, [open, user?.email])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose()
    }
    function onClickOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) onClose()
    }
    window.addEventListener("keydown", onKey)
    document.addEventListener("mousedown", onClickOutside)
    return () => {
      window.removeEventListener("keydown", onKey)
      document.removeEventListener("mousedown", onClickOutside)
    }
  }, [open, onClose])

  async function handleResolve(id: string) {
    setResolvingId(id)
    try {
      await resolveAlert(id)
    } catch { /* for mock alerts, just remove locally */ }
    const updated = alerts.filter(a => a.id !== id)
    setAlerts(updated)
    onCountChange?.(updated.length)
    setResolvingId(null)
  }

  async function handleResolveAll() {
    const ids = alerts.map(a => a.id)
    for (const id of ids) {
      try { await resolveAlert(id) } catch { /* ignore */ }
    }
    setAlerts([])
    onCountChange?.(0)
  }

  if (!open) return null

  return (
    <div ref={panelRef} className="absolute right-0 top-12 w-80 sm:w-96 bg-card border border-border rounded-2xl shadow-2xl overflow-hidden z-[150]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-ocean-500" />
          <span className="text-sm font-semibold text-foreground">{t.notif.title}</span>
          {alerts.length > 0 && (
            <span className="w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center font-bold">
              {alerts.length > 9 ? "9+" : alerts.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {alerts.length > 0 && (
            <button
              onClick={handleResolveAll}
              className="text-xs text-muted-foreground hover:text-ocean-500 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-accent transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              {t.notif.resolveAll}
            </button>
          )}
          <button onClick={loadAlerts} className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-accent transition-colors">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-accent transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 기기 알림 — 브라우저가 지원할 때만 노출한다. 차단 상태면 안내만 남긴다. */}
      {notifyPermission && notifyPermission !== "unsupported" && (
        <div className="px-4 py-2 border-b border-border">
          {notifyPermission === "default" ? (
            <button
              onClick={onEnableNotify}
              className="w-full flex items-center justify-center gap-2 min-h-[44px] rounded-lg bg-ocean-500/10 text-ocean-600 hover:bg-ocean-500/20 text-xs font-medium transition-colors"
            >
              <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
              {t.notif.enableDevice}
            </button>
          ) : notifyPermission === "granted" ? (
            notifyPushActive ? (
              // 서버 푸시가 붙었다. 이건 "탭이 열려 있으면 뜬다"와 전혀 다른 약속이라
              // 문구도 달라야 한다 — 새벽에 앱을 닫고 자도 온다는 것이 요점이다.
              <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-600">
                <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                {t.notif.devicePushOn}
              </p>
            ) : notifyDeliverable ? (
              <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-600">
                <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                {t.notif.deviceOn}
              </p>
            ) : (
              // 권한은 받았지만 브라우저가 생성자를 막는 경우(안드로이드 크롬 등).
              // "켜짐"이라고 말해 놓고 한 건도 안 오는 것보다 사실대로 알리는 편이 낫다.
              <p className="text-center text-xs text-amber-600">{t.notif.deviceUnsupported}</p>
            )
          ) : (
            <p className="text-center text-xs text-muted-foreground">{t.notif.deviceBlocked}</p>
          )}
        </div>
      )}

      {/* Alert list */}
      <div className="max-h-[420px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="w-6 h-6 border-2 border-ocean-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : alerts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            </div>
            <p className="text-sm text-foreground font-medium">{t.notif.allResolved}</p>
            <p className="text-xs text-muted-foreground">{t.notif.allResolvedMsg}</p>
          </div>
        ) : (
          <div className="p-2 space-y-1.5">
            {alerts.map(alert => (
              <div
                key={alert.id}
                className={`flex items-start gap-3 p-3 rounded-xl border ${TYPE_BG[alert.type]} group`}
              >
                <div className="mt-0.5">{TYPE_ICON[alert.type]}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="text-sm text-foreground font-medium truncate">{alert.tank_name}</span>
                    {alert.parameter && (
                      // 저장 키를 그대로 찍지 않는다 — 농업에서는 "수온"이 아니라
                      // "양액 온도"로 읽어야 한다(lib/thresholds.ts).
                      //
                      // 기준은 **그 알림이 달린 수조의 농장 유형**이지 지금 보고
                      // 있는 주소가 아니다. 이 패널은 헤더에 붙어 두 축의 알림을
                      // 함께 보여 주므로, 주소로 이름표를 정하면 새우 양식지의
                      // "수온"이 농업 주소에서 "양액 온도"로 뒤바뀐다.
                      <span className="text-xs text-muted-foreground shrink-0">
                        {alertParamLabel(alert.parameter, alert.farm_type ?? "shrimp")}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-foreground/80 leading-relaxed">{alertText(alert)}</p>
                  {/* 넘어선 선이 없는 알림(입력 누락·추세)에는 이 줄을 붙이지 않는다.
                      조건은 lib/thresholds.ts 의 hasThresholdLine 하나로 모아 두었다 —
                      화면마다 적으면 한쪽만 고쳐져 어긋난다. */}
                  {hasThresholdLine(alert.parameter) && !isOfflineAlert(alert.parameter) && alert.value != null && alert.threshold != null && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t.notif.measured}: <span className="text-foreground">{alert.value}</span> / {t.notif.threshold}: {alert.threshold}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">{formatDateTime(alert.created_at)}</p>
                </div>
                <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <button
                    // 갈 곳도 그 알림이 속한 축이다. 주소를 기준으로 삼으면
                    // 농업 주소에서 새우 알림을 눌렀을 때 /daumlabs/water-quality
                    // 로 가고, 그 화면에는 그 수조가 없어 고를 수가 없다.
                    // 순수 새우 계정에서는 모든 알림이 shrimp 라 결과가 지금과
                    // 한 글자도 다르지 않다.
                    onClick={() => {
                      const prefix = alert.farm_type === "agriculture" ? AGRI_PREFIX : ""
                      router.push(`${prefix}/water-quality?tank=${alert.tank_id}`)
                      onClose()
                    }}
                    className="p-1.5 rounded-lg hover:bg-accent text-muted-foreground hover:text-ocean-500 transition-colors"
                    title={t.notif.gotoTank}
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleResolve(alert.id)}
                    disabled={resolvingId === alert.id}
                    className="p-1.5 rounded-lg hover:bg-accent text-muted-foreground hover:text-emerald-500 transition-colors"
                    title={t.notif.markResolved}
                  >
                    {resolvingId === alert.id
                      ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      : <CheckCircle2 className="w-3.5 h-3.5" />
                    }
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="border-t border-border px-4 py-2">
        <a href={isAgri ? `${AGRI_PREFIX}/water-quality` : "/water-quality"} onClick={onClose} className="text-xs text-ocean-500 hover:text-ocean-600 flex items-center justify-center gap-1">
          {t.notif.viewMore} →
        </a>
      </div>
    </div>
  )
}
