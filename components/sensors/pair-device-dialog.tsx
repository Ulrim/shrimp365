"use client"

import { useState } from "react"
import { CheckCircle, Link2, Loader2, AlertTriangle, MapPin, MapPinCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog"
import type { Tank } from "@/types"
import { useT } from "@/lib/i18n-context"
import { pairErrorText } from "@/lib/pair-errors"
import { locate, type GeoFailure } from "@/lib/geolocate"
import { useGeoLabels, type GeoLabels } from "@/lib/use-geo-labels"
import { cn } from "@/lib/utils"

/** 이번 연결에서 장비 위치가 어떻게 됐는가 — "연결 완료" 화면이 그대로 말해 준다.
 *  `located` = 기록됨, `not_saved` = 위치는 받았는데 서버가 저장하지 못함(위치 칸이 없는 DB),
 *  그 밖은 위치를 못 받은 사유(lib/geolocate.ts). */
type LocationOutcome = "located" | "not_saved" | GeoFailure

type Result = { device_name: string; tank_name: string; serial: string | null; location: LocationOutcome }

function locationText(g: GeoLabels, outcome: Exclude<LocationOutcome, "located">): string {
  switch (outcome) {
    case "denied":      return g.pairDenied
    case "unavailable": return g.pairUnavailable
    case "timeout":     return g.pairTimeout
    case "unsupported": return g.pairUnsupported
    default:            return g.pairNotSaved
  }
}

/**
 * 기기 화면에 뜬 6자리 코드를 입력해 이 수조(베드)에 연결한다.
 *
 * 긴 API 키를 장비에 옮겨 적는 대신, 로그인한 계정 주인이 코드를 승인하는 방식.
 * 승인 전까지 장비는 아무 데이터도 올릴 수 없다.
 *
 * 버튼은 셸 강조색 토큰(`bg-brand`)을 따른다 — 새우 화면에서는 #1E40AF, 농업
 * 화면(/farm365)에서는 녹색. 새우·농업 농장 화면이 함께 쓰는 조각이라서다.
 *
 * 여는 버튼(trigger)은 세 가지다.
 *  · `dashed`(기본) — 기기 목록 아래의 조용한 점선 버튼(기기가 이미 있을 때).
 *  · `button` — 눈에 띄는 44px 버튼. 기기가 하나도 없는 수조 카드에 쓴다.
 *  · `none`   — 버튼 없이 밖에서 연다(`open`·`onOpenChange`). 딥링크(/farms?pair=…)와, 기기 수에
 *    따라 버튼 자리가 바뀌는 수조 카드가 쓴다(버튼은 아래 PairTriggerButton 으로 따로 그린다).
 *
 * ★ 이 창은 **연결에 성공한 뒤에도 떠 있어야 한다** — "연결 완료" 화면이 그 안에 있다.
 *   onSuccess 가 부모의 기기 목록을 다시 읽히므로, 부모가 "기기 0대일 때만" 그리는 가지 안에
 *   이 조각을 두면 성공하는 순간 통째로 사라진다. 가지 밖에 한 번만 둘 것.
 */
/** 연결창을 여는 버튼 — 창과 떨어진 자리에 그릴 때 쓴다(창은 `trigger="none"` 으로 밖에서 연다). */
export function PairTriggerButton({ variant, className, ...props }: {
  /** `button` = 눈에 띄는 44px(기기가 하나도 없을 때), `dashed` = 조용한 점선(추가 연결). */
  variant: "dashed" | "button"
} & React.ComponentProps<"button">) {
  const { t } = useT()
  const prominent = variant === "button"
  return (
    <button
      type="button"
      {...props}
      className={cn(
        prominent
          ? "w-full min-h-[44px] rounded-lg border border-brand-a40 bg-brand-a4 text-brand-fg hover:bg-brand hover:text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 px-3"
          : "w-full text-xs text-muted-foreground hover:text-foreground border border-dashed border-border rounded-lg py-2 min-h-[36px] transition-colors flex items-center justify-center gap-1.5",
        className,
      )}
    >
      <Link2 className={prominent ? "w-4 h-4" : "w-3.5 h-3.5"} aria-hidden="true" />
      {t.pairDevice.trigger}
    </button>
  )
}

export function PairDeviceDialog({ tank, onSuccess, trigger = "dashed", open: openProp, onOpenChange }: {
  tank: Tank
  onSuccess: () => void
  trigger?: "dashed" | "button" | "none"
  /** 넘기면 밖에서 여닫는다(제어형). 안 넘기면 여는 버튼이 스스로 여닫는다. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const { t } = useT()
  const g = useGeoLabels()
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = (v: boolean) => { setOpenState(v); onOpenChange?.(v) }
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<Result | null>(null)

  function close() {
    setOpen(false)
    // 다이얼로그가 닫히는 애니메이션 중에 내용이 바뀌지 않도록 잠깐 뒤에 초기화.
    setTimeout(() => {
      setCode(""); setName(""); setError(""); setResult(null); setSaving(false)
    }, 200)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    setSaving(true)
    try {
      // 연결하는 휴대폰의 현재 위치 — 페어링은 수조 옆에서 하므로 이 좌표가 곧 장비 위치다
      // (장비에는 GPS 가 없다). 못 받아도 연결은 되어야 하므로 6초만 기다리고 넘어간다.
      // 예전에는 실패를 조용히 삼켜서, 위치가 안 남은 줄을 아무도 몰랐다 — 사유를 들고 있다가
      // 연결 완료 화면에서 알려 준다.
      const pos = await locate({ timeoutMs: 6000, maximumAgeMs: 60_000 })
      const res = await fetch("/api/sensors/pair/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code, tank_id: tank.id, name,
          ...(pos.ok ? { latitude: pos.latitude, longitude: pos.longitude } : {}),
        }),
      })
      const json = await res.json()
      // 이미 승인한 코드를 다시 넣었다 — 실패가 아니므로 보는 언어로 알려 준다.
      if (!res.ok && json?.code === "already_linked") throw new Error(t.pairDevice.alreadyLinked)
      // 서버가 준 code 로 현재 언어 문구를 고른다. code 가 없으면 서버 문구(error) 그대로.
      if (!res.ok) throw new Error(pairErrorText(t, json, `${t.pairDevice.connectFailed} (${res.status})`))
      setResult({
        device_name: json.device_name, tank_name: json.tank_name, serial: json.serial ?? null,
        // 좌표를 보냈어도 서버가 저장했다고 답할 때만 "기록됨"이다(위치 칸이 없는 DB 는 좌표를 빼고 저장한다).
        location: !pos.ok ? pos.reason : json.located === true ? "located" : "not_saved",
      })
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
      {trigger !== "none" && (
        <DialogTrigger asChild>
          <PairTriggerButton variant={trigger} />
        </DialogTrigger>
      )}

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-ocean-500" /> {t.pairDevice.trigger}
          </DialogTitle>
        </DialogHeader>

        {result ? (
          <div className="space-y-4 py-2">
            <div className="flex flex-col items-center gap-2 py-3 text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-500/15 flex items-center justify-center">
                <CheckCircle className="w-6 h-6 text-emerald-500" />
              </div>
              <p className="text-foreground font-semibold">{t.pairDevice.done}</p>
              <p className="text-muted-foreground text-xs">
                {t.pairDevice.doneMsg.replace("{{device}}", result.device_name).replace("{{tank}}", result.tank_name)}
              </p>
              {result.serial && (
                <p className="text-[10px] text-muted-foreground font-mono">{result.serial}</p>
              )}
              <p className="text-muted-foreground text-xs mt-1">
                {t.pairDevice.doneHint}
              </p>
            </div>
            {/* 장비 위치가 기록됐는지 — 못 했으면 왜인지와, 나중에 넣는 길. */}
            {result.location === "located" ? (
              <p className="flex items-start gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
                <MapPinCheck className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                <span>{g.pairLocated}</span>
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground leading-relaxed">
                <MapPin className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
                <span>
                  <span className="text-foreground">{locationText(g, result.location)}</span>{" "}
                  {g.pairLater}
                </span>
              </p>
            )}
            <DialogFooter>
              <Button onClick={close} className="bg-brand hover:bg-brand-hover text-white w-full">
                {t.common.close}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t.pairDevice.codeHelpBefore}<span className="text-foreground font-semibold">{t.pairDevice.codeDigits}</span>{t.pairDevice.codeHelpAfter}
              {/* 코드가 어디서 나오는지 — 장비 화면의 버튼 이름을 그대로 적는다. */}
              <span className="block mt-1">{t.pairGuide.codeHint}</span>
            </p>

            <div className="space-y-1.5">
              <Label htmlFor="pair-code">{t.pairDevice.codeLabel}</Label>
              <Input
                id="pair-code"
                inputMode="numeric"
                autoComplete="off"
                placeholder="000000"
                value={code}
                // 숫자만 남긴다 — 하이픈이나 공백을 넣어도 그대로 통과시킨다.
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="min-h-[44px] text-center text-2xl font-mono tracking-[0.4em]"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pair-name">{t.pairDevice.nameLabel} <span className="text-muted-foreground font-normal">{t.pairDevice.nameOptional}</span></Label>
              <Input
                id="pair-name"
                placeholder={t.pairDevice.namePlaceholder.replace("{{tank}}", tank.name)}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                className="min-h-[44px]"
              />
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {t.pairDevice.locationNote}
            </p>

            {error && (
              <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2" role="alert">
                <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <p className="text-xs text-red-500">{error}</p>
              </div>
            )}

            <DialogFooter>
              <Button
                type="submit"
                disabled={saving || code.length !== 6}
                className="bg-brand hover:bg-brand-hover text-white w-full min-h-[44px]"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                {saving ? t.pairDevice.connecting : t.pairDevice.connect}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
