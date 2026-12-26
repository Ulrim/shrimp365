"use client"

import { useEffect } from "react"
import { AlertCircle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n-context"

export default function DashboardError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string }
  unstable_retry: () => void
}) {
  const { t } = useT()

  useEffect(() => {
    console.error(error.message)
  }, [error])

  return (
    <div className="flex flex-col items-center justify-center h-[60vh] gap-4 text-center">
      <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center">
        <AlertCircle className="w-7 h-7 text-red-400" />
      </div>
      <div>
        <p className="text-foreground font-semibold text-lg">{t.error.serverError}</p>
        <p className="text-muted-foreground text-sm mt-1 max-w-sm">
          {t.error.serverErrorMsg}
        </p>
      </div>
      {/* "초기화"는 자료를 지우는 말로 읽힌다 — 하는 일은 다시 불러오기다. */}
      <Button
        onClick={() => unstable_retry()}
        className="bg-ocean-500 hover:bg-ocean-600 text-white gap-2 min-h-[44px]"
      >
        <RefreshCw className="w-4 h-4" />
        {t.common.retry}
      </Button>
    </div>
  )
}
