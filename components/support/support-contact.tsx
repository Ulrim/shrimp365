"use client"

import { Mail, MessageCircle, Phone } from "lucide-react"
import { useT } from "@/lib/i18n-context"
import { SUPPORT, telHref } from "@/lib/support"
import { cn } from "@/lib/utils"
import type { Dict } from "@/lib/i18n"
import type { IconComponent } from "@/types"

// 문의 경로를 화면에 그리는 두 모양 — 도움말 맨 위 카드, 오류·404 화면의 한 줄.
// 어떤 창구가 있는지는 lib/support.ts 한 곳이 정한다(전화·카카오는 값이 있을 때만 나온다).

interface Channel {
  key: "email" | "phone" | "kakao"
  icon: IconComponent
  label: string
  value: string
  href: string
  external: boolean
}

function supportChannels(t: Dict): Channel[] {
  const list: Channel[] = [
    { key: "email", icon: Mail, label: t.support.email, value: SUPPORT.email, href: `mailto:${SUPPORT.email}`, external: false },
  ]
  if (SUPPORT.phone) {
    list.push({ key: "phone", icon: Phone, label: t.support.phone, value: SUPPORT.phone, href: telHref(SUPPORT.phone), external: false })
  }
  if (SUPPORT.kakao) {
    list.push({ key: "kakao", icon: MessageCircle, label: t.support.kakao, value: SUPPORT.kakao.replace(/^https:\/\//i, ""), href: SUPPORT.kakao, external: true })
  }
  return list
}

const externalProps = { target: "_blank", rel: "noopener noreferrer" } as const

/** 도움말 맨 위 "문의" 카드. */
export function SupportCard({ className }: { className?: string }) {
  const { t } = useT()
  const channels = supportChannels(t)

  return (
    <section aria-labelledby="support-card-title" className={cn("bg-card border border-border rounded-2xl p-4 shadow-sm", className)}>
      <h2 id="support-card-title" className="font-semibold text-foreground text-sm">{t.support.title}</h2>
      <p className="text-xs text-muted-foreground mt-0.5 mb-3">{t.support.desc}</p>
      <ul className={cn("grid gap-2", channels.length > 1 && "sm:grid-cols-2")}>
        {channels.map(c => (
          <li key={c.key}>
            <a
              href={c.href}
              {...(c.external ? externalProps : {})}
              className="flex items-center gap-3 min-h-[52px] px-3 py-2 rounded-xl border border-border bg-muted/40 hover:bg-muted transition-colors"
            >
              <c.icon className="w-5 h-5 text-brand-fg shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs text-muted-foreground">{c.label}</span>
                <span className="block text-sm font-medium text-foreground break-all">{c.value}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** 오류·404 화면의 문의 줄. 두 화면 모두 어두운 바탕이라 글자색은 밝은 쪽으로 고정한다. */
export function SupportLine({ className }: { className?: string }) {
  const { t } = useT()
  const channels = supportChannels(t)

  return (
    <div className={cn("text-sm text-slate-400", className)}>
      <p>{t.support.errorLine}</p>
      <ul className="flex flex-wrap items-center justify-center gap-x-4">
        {channels.map(c => (
          <li key={c.key}>
            <a
              href={c.href}
              {...(c.external ? externalProps : {})}
              className="inline-flex items-center gap-1.5 min-h-[44px] text-slate-200 underline underline-offset-2 hover:text-white"
            >
              <c.icon className="w-4 h-4 shrink-0" />
              {c.key === "kakao" ? c.label : c.value}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
