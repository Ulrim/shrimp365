"use client"

import { useEffect } from "react"
import { AlertCircle, RefreshCw } from "lucide-react"
import { useT } from "@/lib/i18n-context"
import { SupportLine } from "@/components/support/support-contact"

// 루트 구획의 오류 화면. 루트 레이아웃(<html>·<body>·언어·로그인 상태) **안에서** 그려지므로
// 여기서 <html> 을 또 열지 않는다. 루트 레이아웃 자체가 깨졌을 때의 화면은 global-error.tsx 다.
export default function RootError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string }
  unstable_retry: () => void
}) {
  const { t } = useT()

  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="bg-slate-950 flex items-center justify-center min-h-screen">
      <div className="flex flex-col items-center gap-4 text-center p-6">
        <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center">
          <AlertCircle className="w-7 h-7 text-red-400" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-white font-semibold text-lg">{t.error.serverError}</h1>
          <p className="text-slate-400 text-sm mt-1">{t.error.serverErrorMsg}</p>
        </div>
        {/* "초기화"는 자료를 지우는 말로 읽힌다 — 하는 일은 다시 불러오기다. */}
        <button
          type="button"
          onClick={() => unstable_retry()}
          className="flex items-center gap-2 px-5 min-h-[44px] bg-ocean-500 hover:bg-ocean-600 text-white rounded-xl text-sm font-medium transition-colors"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          {t.common.retry}
        </button>
        <SupportLine className="mt-2" />
      </div>
    </div>
  )
}
