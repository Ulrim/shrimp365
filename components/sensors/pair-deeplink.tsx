"use client"

// 딥링크로 기기 연결창을 바로 연다 — `/farms?pair=…` · `/daumlabs/farms?pair=…`.
//
// 농장 등록 완료 화면과 홈·대시보드의 "기기 연결 (6자리 코드)" 버튼이 여기로 온다. 예전 길은
// 더보기 → 양식장·수조 → 수조 카드 아래 16px 줄을 펼치는 것이었다 — 장비를 손에 든 사람이
// 찾지 못했다(상용화 점검표 B1).
//
//  · `?pair=<수조 id>` — 그 수조의 연결창을 연다.
//  · `?pair=1`(그 밖의 값) — 수조가 하나면 바로 연결창, 여럿이면 어느 수조인지 먼저 묻는다.
//    등록 완료 화면은 방금 만든 수조의 id 를 모른다(createTank 가 돌려주지 않는다).
//
// 창을 닫으면 주소에서 `pair` 를 지운다 — 새로 고침·뒤로 가기로 창이 다시 뜨지 않게.
import { Suspense, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { ChevronRight, Link2 } from "lucide-react"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { PairDeviceDialog } from "@/components/sensors/pair-device-dialog"
import type { Tank } from "@/types"

export interface PairDeepLinkLabels {
  chooseTitle: string
  chooseDesc: string
  noTanks: string
}

interface Props {
  /** 이 화면이 다루는 수조(베드) 전부 — 화면이 이미 거른 목록(새우만·농업만)을 넘긴다. */
  tanks: Tank[]
  /** 수조 목록을 다 불러왔는가. 불러오기 전에는 "수조 없음"으로 읽지 않는다. */
  ready: boolean
  /** 연결에 성공했을 때 — 화면이 기기 목록을 다시 읽게 한다. */
  onPaired: (tank: Tank) => void
  labels: PairDeepLinkLabels
  /** 수조 이름 아래에 적을 농장 이름(농장이 여럿일 때 구분용). */
  farmNameOf?: (tank: Tank) => string | undefined
}

/** `useSearchParams` 는 Suspense 경계가 필요하다(Next 문서 — 없으면 프로덕션 빌드가 실패한다). */
export function PairDeepLink(props: Props) {
  return (
    <Suspense fallback={null}>
      <PairDeepLinkInner {...props} />
    </Suspense>
  )
}

function PairDeepLinkInner({ tanks, ready, onPaired, labels, farmNameOf }: Props) {
  const pathname = usePathname()
  const pair = useSearchParams().get("pair")
  // 고르기 창에서 사람이 고른 수조.
  const [pickedId, setPickedId] = useState<string | null>(null)

  if (!pair || !ready) return null

  // 주소가 가리키는 수조 → 사람이 고른 수조 → 하나뿐이면 그 수조.
  const tank = tanks.find(tk => tk.id === pair)
    ?? tanks.find(tk => tk.id === pickedId)
    ?? (tanks.length === 1 ? tanks[0] : null)

  // 주소에서 pair 를 지운다. history API 는 Next 라우터와 맞물려 useSearchParams 가 따라온다 —
  // pair 가 사라지면 이 조각이 통째로 그려지지 않는다(창이 닫힌다).
  const finish = () => {
    setPickedId(null)
    const params = new URLSearchParams(window.location.search)
    params.delete("pair")
    const qs = params.toString()
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname)
  }

  if (tank) {
    return (
      <PairDeviceDialog
        tank={tank}
        trigger="none"
        open
        onOpenChange={open => { if (!open) finish() }}
        onSuccess={() => onPaired(tank)}
      />
    )
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) finish() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-brand-fg" aria-hidden="true" /> {labels.chooseTitle}
          </DialogTitle>
          <DialogDescription>{tanks.length === 0 ? labels.noTanks : labels.chooseDesc}</DialogDescription>
        </DialogHeader>
        {tanks.length > 0 && (
          <ul className="space-y-2 max-h-[55vh] overflow-y-auto">
            {tanks.map(tk => {
              const farm = farmNameOf?.(tk)
              return (
                <li key={tk.id}>
                  <button
                    type="button"
                    onClick={() => setPickedId(tk.id)}
                    className="w-full min-h-[52px] rounded-xl border border-border bg-card hover:border-brand hover:bg-brand-a4 transition-colors px-4 py-2 flex items-center justify-between gap-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground truncate">{tk.name}</span>
                      {farm && <span className="block text-xs text-muted-foreground truncate">{farm}</span>}
                    </span>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
