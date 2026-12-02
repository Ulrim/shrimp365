"use client"

// 노지 화면으로 가는 링크 줄 — 모니터링에서 **노지 베드를 골랐을 때만** 재해위험 카드 아래에 선다.
//
// 사이드바·하단 메뉴에는 넣지 않는다. 수경재배 농가에게 노지 메뉴가 생기면 회귀다
// (docs/plans/ofdf-m5-m7.md 1장). 지금 고른 베드를 `?tank=` 로 넘긴다.
import Link from "next/link"
import { FileBarChart, ListChecks, SlidersHorizontal } from "lucide-react"
import { useAgriT } from "@/lib/i18n-context"
import type { IconComponent } from "@/types"

export function FieldLinks({ tankId }: { tankId: string }) {
  const { openfield: of } = useAgriT()
  const q = `?tank=${encodeURIComponent(tankId)}`
  const items: { href: string; label: string; icon: IconComponent }[] = [
    { href: `/daumlabs/field/cases${q}`, label: of.links.cases, icon: ListChecks },
    { href: `/daumlabs/field/report${q}`, label: of.links.report, icon: FileBarChart },
    { href: `/daumlabs/field/settings${q}`, label: of.links.settings, icon: SlidersHorizontal },
  ]
  return (
    <nav aria-label={of.links.heading} className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-muted-foreground mr-1">{of.links.heading}</span>
      {items.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted transition-colors"
        >
          <Icon className="w-4 h-4 text-brand-fg" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  )
}
