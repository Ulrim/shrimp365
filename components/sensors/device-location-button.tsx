"use client"

// 이미 연결된 기기의 위치를 나중에 기록한다 — 기기 카드의 [위치 기록].
//
// 장비에는 GPS 가 없어서, 연결하는 순간 휴대폰 위치를 장비 위치로 적어 둔다(관제 지도의 장비
// 표식). 그런데 그때 위치를 못 받은 기기(권한 거부·실내)와 위치 기록이 생기기 전에 연결한
// 기기는 좌표가 비어 있고, 다시 넣을 길이 없었다 — 기기를 지우고 재연결하는 수밖에.
//
//  · 좌표가 없으면 눈에 보이는 44px 버튼 "위치 기록".
//  · 좌표가 있으면 조용한 한 줄 "위치 기록됨 · 다시 기록"(장비를 옮겼을 때).
//
// 누르면 먼저 묻는다 — 이 좌표는 **지금 이 휴대폰이 있는 곳**이라, 사무실에서 누르면 장비가
// 사무실에 찍힌다. 저장은 lib/db 의 setSensorDeviceLocation(클라이언트 업데이트, RLS 그대로)이
// 하고, 새우·농업 화면이 함께 쓴다(문구는 주소에 맞는 사전 — useGeoLabels).
import { useState } from "react"
import { Loader2, MapPin, MapPinCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { setSensorDeviceLocation } from "@/lib/db"
import { locate } from "@/lib/geolocate"
import { useT } from "@/lib/i18n-context"
import { geoErrorText, useGeoLabels } from "@/lib/use-geo-labels"
import type { SensorDevice } from "@/types"

/** 좌표가 실제로 들어 있는 기기인가(0,0 도 좌표다 — null 만 "없음"). */
export function hasDeviceLocation(device: Pick<SensorDevice, "latitude" | "longitude">): boolean {
  return typeof device.latitude === "number" && typeof device.longitude === "number"
}

export function DeviceLocationButton({ device, onSaved }: {
  device: SensorDevice
  /** 저장에 성공했을 때 — 갱신된 기기 행을 목록에 반영한다. */
  onSaved: (updated: SensorDevice) => void
}) {
  const { t } = useT()
  const g = useGeoLabels()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const located = hasDeviceLocation(device)

  function openDialog() {
    setError(null)
    setDone(false)
    setOpen(true)
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      // 한 번 누르는 일이라 넉넉히 기다리고(15초), 예전에 잡아 둔 위치는 쓰지 않는다 —
      // 다른 곳에서 잡힌 좌표가 장비 위치로 남으면 안 된다.
      const pos = await locate({ timeoutMs: 15_000, maximumAgeMs: 0 })
      if (!pos.ok) { setError(geoErrorText(g, pos.reason)); return }
      const res = await setSensorDeviceLocation(device.id, pos.latitude, pos.longitude)
      if (!res.ok) {
        setError(res.reason === "no_columns" ? g.saveNoColumns
          : res.reason === "forbidden" ? g.saveForbidden
          : g.saveFailed)
        return
      }
      onSaved(res.device)
      setDone(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {located ? (
        <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
          <MapPinCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{g.recorded}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={openDialog}
            aria-label={g.recordAria.replace("{{name}}", device.name)}
            // 글자는 작게 두되 누르는 영역은 44px — 줄 자체가 그 높이를 갖는다(아래 업데이트 버튼과 겹치지 않게).
            className="min-h-[44px] inline-flex items-center px-1 underline underline-offset-2 hover:text-foreground transition-colors"
          >
            {g.rerecord}
          </button>
        </p>
      ) : (
        <button
          type="button"
          onClick={openDialog}
          aria-label={g.recordAria.replace("{{name}}", device.name)}
          className="mt-2 w-full min-h-[44px] rounded-lg border border-brand-a40 text-brand-fg hover:bg-brand-a10 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 px-3"
        >
          <MapPin className="w-4 h-4" aria-hidden="true" />
          {g.record}
        </button>
      )}

      <Dialog open={open} onOpenChange={v => { if (!busy) setOpen(v) }}>
        <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-sm w-full">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center gap-2">
              <MapPin className="w-4 h-4 text-brand-fg" aria-hidden="true" /> {g.confirmTitle}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              <strong className="text-foreground break-all">{device.name}</strong> — {g.confirmBody}
            </DialogDescription>
          </DialogHeader>
          {done && (
            <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2 flex items-center gap-2">
              <MapPinCheck className="w-4 h-4 shrink-0" aria-hidden="true" /> {g.saved}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{error}</p>
          )}
          <DialogFooter className="mt-2 gap-2 sm:gap-0">
            {done ? (
              <Button type="button" onClick={() => setOpen(false)} className="bg-brand hover:bg-brand-hover text-white w-full min-h-[44px]">
                {t.common.close}
              </Button>
            ) : (<>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)} className="border-border text-muted-foreground w-full sm:w-auto min-h-[44px]">
                {t.common.cancel}
              </Button>
              <Button type="button" onClick={save} disabled={busy} className="bg-brand hover:bg-brand-hover text-white w-full sm:w-auto min-h-[44px]">
                {busy && <Loader2 className="w-4 h-4 animate-spin mr-1.5" aria-hidden="true" />}
                {busy ? g.locating : g.confirmAction}
              </Button>
            </>)}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
