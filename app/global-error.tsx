"use client"

import { useEffect, useSyncExternalStore } from "react"
import { ko, en, vi, id, type Dict, type Locale, LOCALES } from "@/lib/i18n"
import { SUPPORT } from "@/lib/support"

// 루트 레이아웃 자체가 깨졌을 때의 화면. 루트 레이아웃을 **대신**하므로 <html>·<body> 를
// 직접 열고, 언어·로그인 맥락(useT 등)과 전역 CSS 에 기대지 않는다 — 글자는 사전에서 바로,
// 모양은 인라인 스타일로 그린다. 보통의 오류는 app/error.tsx 가 받는다.

const DICTS: Record<Locale, Dict> = { ko, en, vi, id }

function readLocale(): Locale {
  const m = document.cookie.match(/(?:^|;\s*)shrimp365_lang=([^;]+)/)
  return m && LOCALES.includes(m[1] as Locale) ? (m[1] as Locale) : "ko"
}

const subscribe = () => () => {}

export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string }
  unstable_retry: () => void
}) {
  // 쿠키는 브라우저에만 있다 — 서버에서 그릴 때는 한국어로 두고 브라우저에서 맞춘다.
  const locale = useSyncExternalStore<Locale>(subscribe, readLocale, () => "ko")
  const t = DICTS[locale]

  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <html lang={locale}>
      <body style={{ margin: 0, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#020617", color: "#fff", fontFamily: "system-ui, -apple-system, sans-serif" }}>
        <title>{t.error.serverError}</title>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, textAlign: "center", padding: 24, maxWidth: 420 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{t.error.serverError}</h1>
            <p style={{ margin: "6px 0 0", fontSize: 14, color: "#94a3b8" }}>{t.error.serverErrorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => unstable_retry()}
            style={{ minHeight: 44, padding: "0 20px", border: 0, borderRadius: 12, background: "#0ea5e9", color: "#fff", fontSize: 14, fontWeight: 500, cursor: "pointer" }}
          >
            {t.common.retry}
          </button>
          <p style={{ margin: 0, fontSize: 14, color: "#94a3b8" }}>
            {t.support.errorLine}{" "}
            <a href={`mailto:${SUPPORT.email}`} style={{ color: "#e2e8f0", textDecoration: "underline" }}>{SUPPORT.email}</a>
          </p>
        </div>
      </body>
    </html>
  )
}
