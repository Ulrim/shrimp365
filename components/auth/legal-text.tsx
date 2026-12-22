"use client"

import { Fragment } from "react"
import { useT } from "@/lib/i18n-context"
import { localizedHref } from "@/lib/marketing-locale"

/**
 * 약관·개인정보처리방침 링크가 든 한 줄.
 *
 * 문장은 사전에 `{{terms}}` · `{{privacy}}` 자리로 들어 있다 — 언어마다 어순이 달라
 * 링크를 문장 앞뒤에 붙이는 식으로는 맞출 수 없다. 링크는 지금 언어의 주소(/vi/terms 등)로,
 * 새 탭에서 연다(가입 폼에 적던 내용이 사라지지 않게).
 */
export function LegalText({ template }: { template: string }) {
  const { t, locale } = useT()
  const LINKS: Record<string, { href: string; label: string }> = {
    "{{terms}}":   { href: localizedHref("/terms", locale),   label: t.settings.legalTerms },
    "{{privacy}}": { href: localizedHref("/privacy", locale), label: t.settings.legalPrivacy },
  }

  return (
    <>
      {template.split(/(\{\{terms\}\}|\{\{privacy\}\})/).map((part, i) => {
        const link = LINKS[part]
        if (!link) return <Fragment key={i}>{part}</Fragment>
        return (
          <a
            key={i}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            // 밑줄은 인라인으로 준다 — 로그인·가입 화면의 테마(.s365 a)가 링크 밑줄을 지운다.
            className="font-semibold hover:opacity-80"
            style={{ textDecoration: "underline", textUnderlineOffset: 2 }}
          >
            {link.label}
          </a>
        )
      })}
    </>
  )
}
