"use client"

import { ChevronDown, Globe } from "lucide-react"
import { useT } from "@/lib/i18n-context"
import { LOCALES, LOCALE_NAMES, type Locale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const LOCALE_FLAGS: Record<Locale, string> = {
  ko: "🇰🇷",
  en: "🇺🇸",
  vi: "🇻🇳",
  id: "🇮🇩",
}

interface LanguageSwitcherProps {
  collapsed?: boolean
  /**
   * sidebar : 사이드바 아래칸(기본, 예전 모양 그대로).
   * compact : 알약 모양 버튼 한 개 — 로그인·가입 화면 위쪽, 더보기 시트, 설정 패널.
   *           사이드바는 lg 이상에서만 보이므로 휴대폰에서 언어를 바꾸는 자리는 이쪽이다.
   */
  variant?: "sidebar" | "compact"
  /** compact 에서 보일 글자 — 언어 이름("Tiếng Việt") 또는 좁은 자리용 코드("VI"). */
  display?: "name" | "code"
  className?: string
}

export function LanguageSwitcher({ collapsed = false, variant = "sidebar", display = "name", className }: LanguageSwitcherProps) {
  const { locale, setLocale, t } = useT()

  const options = LOCALES.map(l => (
    <option key={l} value={l} className="bg-slate-800 text-slate-300">
      {LOCALE_FLAGS[l]} {LOCALE_NAMES[l]}
    </option>
  ))

  if (variant === "compact") {
    // 보이는 것은 알약, 누르는 것은 그 위를 덮은 투명한 기본 select 다 — 휴대폰에서
    // 시스템 선택창이 뜨고, 키보드로도 그대로 쓸 수 있다. 터치 영역은 44px.
    return (
      <div
        className={cn(
          "relative inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-full border border-border bg-card text-foreground text-sm font-medium",
          "focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-1",
          className,
        )}
      >
        <Globe className="w-4 h-4 shrink-0 opacity-70" aria-hidden="true" />
        <span aria-hidden="true" className="whitespace-nowrap">
          {display === "code" ? locale.toUpperCase() : LOCALE_NAMES[locale]}
        </span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" aria-hidden="true" />
        <select
          value={locale}
          onChange={e => setLocale(e.target.value as Locale)}
          aria-label={t.lang.select}
          title={t.lang.select}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        >
          {options}
        </select>
      </div>
    )
  }

  return (
    <div className={cn("relative flex items-center gap-2 px-2 py-1.5", className)}>
      <Globe className="w-4 h-4 text-slate-400 shrink-0" />
      {!collapsed && (
        <select
          value={locale}
          onChange={e => setLocale(e.target.value as Locale)}
          title={t.lang.select}
          className="flex-1 bg-transparent text-xs text-muted-foreground hover:text-foreground cursor-pointer outline-none appearance-none"
          style={{ WebkitAppearance: "none" }}
        >
          {options}
        </select>
      )}
      {collapsed && (
        <select
          value={locale}
          onChange={e => setLocale(e.target.value as Locale)}
          title={t.lang.select}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
        >
          {options}
        </select>
      )}
      {collapsed && (
        <span className="text-xs pointer-events-none">{LOCALE_FLAGS[locale]}</span>
      )}
    </div>
  )
}
