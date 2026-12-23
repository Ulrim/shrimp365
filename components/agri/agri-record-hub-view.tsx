"use client"

// 기록 허브 `/farm365/record` — 수아 시안 mode-split-ui.md 5-2.
// 측정 기록 / 영농 일지 / 발주 입력 / 측정 파일 가져오기. 데이터 로딩이 없어 로딩·에러·빈 상태도 없다.
// 앞의 둘은 매일 쓰는 큰 카드(2열), 발주 입력은 아래 한 줄을 다 쓰는 가로 카드다 — max-w-lg 폭에
// 3열을 넣으면 휴대폰·태블릿에서 글자가 접힌다.
import Link from "next/link"
import { useAgriT } from "@/lib/i18n-context"
import { ClipboardList, BookOpen, ArrowLeft, ShoppingBasket, ChevronRight, FileUp } from "lucide-react"

export function AgriRecordHubView() {
  const { record, forecast, sensorImport } = useAgriT()

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] py-10 px-4">
      <div className="w-full max-w-lg space-y-8">
        <div className="flex items-center gap-3">
          <Link
            href="/farm365/home"
            aria-label={record.backToHomeAria}
            className="text-muted-foreground hover:text-foreground transition-colors duration-200 p-2 -ml-2 min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </Link>
          <h1 className="text-2xl font-bold text-foreground">{record.chooseTitle}</h1>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Link
            href="/farm365/record/water-quality"
            aria-label={`${record.measureTitle} - ${record.measureSub}`}
            className="group flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-brand-a25 bg-brand-a5 hover:bg-brand-a10 hover:border-brand-a50 transition-colors duration-200 py-10 sm:py-12 px-6 text-center shadow-sm hover:shadow-md min-h-[44px]"
          >
            <div className="w-14 h-14 rounded-2xl bg-brand flex items-center justify-center text-white" aria-hidden="true">
              <ClipboardList className="w-7 h-7" />
            </div>
            <div>
              <p className="text-xl font-bold text-brand-fg">{record.measureTitle}</p>
              <p className="text-sm text-brand-fg-a80 mt-1">{record.measureSub}</p>
            </div>
          </Link>

          <Link
            href="/farm365/record/journal"
            aria-label={`${record.journalTitle} - ${record.journalSub}`}
            className="group flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50 hover:bg-emerald-100 hover:border-emerald-400 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/15 transition-colors duration-200 py-10 sm:py-12 px-6 text-center shadow-sm hover:shadow-md min-h-[44px]"
          >
            <div className="w-14 h-14 rounded-2xl bg-emerald-500 flex items-center justify-center text-white" aria-hidden="true">
              <BookOpen className="w-7 h-7" />
            </div>
            <div>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400">{record.journalTitle}</p>
              <p className="text-sm text-emerald-600 dark:text-emerald-400/80 mt-1">{record.journalSub}</p>
            </div>
          </Link>

          <Link
            href="/farm365/record/orders"
            aria-label={`${forecast.orders.hubTitle} - ${forecast.orders.hubSub}`}
            className="sm:col-span-2 flex items-center gap-4 rounded-2xl border-2 border-amber-200 bg-amber-50 hover:bg-amber-100 hover:border-amber-400 dark:border-amber-500/30 dark:bg-amber-500/10 dark:hover:bg-amber-500/15 transition-colors duration-200 p-5 text-left shadow-sm hover:shadow-md min-h-[44px]"
          >
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-amber-600 flex items-center justify-center text-white" aria-hidden="true">
              <ShoppingBasket className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-lg font-bold text-amber-800 dark:text-amber-300">{forecast.orders.hubTitle}</p>
              <p className="text-sm text-amber-700 dark:text-amber-400/80 mt-0.5">{forecast.orders.hubSub}</p>
            </div>
            <ChevronRight className="w-5 h-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          </Link>

          <Link
            href="/farm365/record/sensor-import"
            aria-label={`${sensorImport.hubTitle} - ${sensorImport.hubSub}`}
            className="sm:col-span-2 flex items-center gap-4 rounded-2xl border-2 border-sky-200 bg-sky-50 hover:bg-sky-100 hover:border-sky-400 dark:border-sky-500/30 dark:bg-sky-500/10 dark:hover:bg-sky-500/15 transition-colors duration-200 p-5 text-left shadow-sm hover:shadow-md min-h-[44px]"
          >
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-sky-600 flex items-center justify-center text-white" aria-hidden="true">
              <FileUp className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-lg font-bold text-sky-800 dark:text-sky-300">{sensorImport.hubTitle}</p>
              <p className="text-sm text-sky-700 dark:text-sky-400/80 mt-0.5">{sensorImport.hubSub}</p>
            </div>
            <ChevronRight className="w-5 h-5 shrink-0 text-sky-700 dark:text-sky-400" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  )
}
