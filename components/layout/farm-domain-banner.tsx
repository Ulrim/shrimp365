"use client"

import { useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import { X } from "lucide-react"

import { BRANDS, farmHosts } from "@/lib/brand"
import { useBrand } from "@/lib/brand-context"
import { isAgriPath } from "@/lib/agri-route"

// Shrimp365 도메인에서 스마트팜 화면을 쓰는 사람에게 Farm365 주소를 알린다.
// 강제로 옮기지 않는다(설계서 farm365-domain.md 결정 D3) — 옮기면 다시 로그인해야 하므로.
// Farm365 도메인이 아직 없으면(NEXT_PUBLIC_FARM_HOSTS 비어 있음) 아무것도 그리지 않는다.
const DISMISS_KEY = "farm365_domain_banner_dismissed"

const noSubscribe = () => () => {}
function readDismissed(): boolean {
  try { return window.localStorage.getItem(DISMISS_KEY) === "1" } catch { return false }
}

export function FarmDomainBanner() {
  const pathname = usePathname() ?? ""
  const brand = useBrand()
  // 서버 렌더와 하이드레이션 첫 렌더는 '닫힘'으로 두고(어긋나지 않게), 그 뒤 localStorage 를 읽는다.
  const stored = useSyncExternalStore(noSubscribe, readDismissed, () => true)
  const [closedNow, setClosedNow] = useState(false)
  const dismissed = stored || closedNow

  if (brand.brand !== "shrimp365" || farmHosts().length === 0 || !isAgriPath(pathname) || dismissed) return null

  const farm = BRANDS.farm365
  const host = farm.origin.replace(/^https?:\/\//, "")
  const close = () => {
    setClosedNow(true)
    try { window.localStorage.setItem(DISMISS_KEY, "1") } catch { /* 저장 못 해도 이번 화면에선 닫힌다 */ }
  }

  return (
    <div role="region" aria-label="Farm365 주소 안내" className="flex items-center gap-3 border-b border-border bg-brand-a10 px-4 py-2 text-sm text-foreground lg:px-6">
      <p className="flex-1">
        스마트팜 화면은 이제{" "}
        <a href={`${farm.origin}${pathname}`} className="font-semibold text-brand-fg underline underline-offset-2">{host}</a>
        에서도 열립니다. 주소가 바뀌어 처음 한 번은 다시 로그인해야 합니다.
      </p>
      <button
        type="button"
        onClick={close}
        aria-label="안내 닫기"
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
