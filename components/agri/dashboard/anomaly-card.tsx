"use client"

// AI 이상감지 카드 — 기준값을 넘기 전에 "평소와 다른 움직임"(급변·연속 악화·평소 범위 이탈)을 보여준다.
// 판정은 lib/agri-anomaly.ts. 알림을 만들지 않는 **표시용**이다(알림은 기존 임계값·레시피 판정이 맡는다).
//
// "이상 없음"은 **실제로 판정한 항목이 있을 때만** 말한다 — 기록 수(readings.length)로는
// 판정 가능 여부를 알 수 없다. 센서별로 나누면 계열마다 4건을 못 넘길 수 있고, 환경 측정만
// 20건 쌓인 베드는 EC·유량 판정이 0 건이다. 그때 "이상 징후가 없습니다"는 틀린 판정이다
// (없는 판정이 틀린 판정보다 낫다). 그래서 analyzable 로 묻는다 — 판정과 **같은 한 번의**
// 센서별 분리에서 나온 값이라 "분석 가능 0개인데 이상 징후가 떠 있는" 조합이 불가능하다.
import { useMemo } from "react"
import { BrainCircuit } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAgriT } from "@/lib/i18n-context"
import { detectAgriAnomalies } from "@/lib/agri-anomaly"
import { cn } from "@/lib/utils"
import type { WaterQualityReading } from "@/types"

export function AnomalyCard({ readings }: { readings: WaterQualityReading[] }) {
  const { advisor } = useAgriT()
  const { anomalies, analyzable } = useMemo(() => detectAgriAnomalies(readings), [readings])
  const kindLabel = {
    surge: advisor.kindSurge,
    drift: advisor.kindDrift,
    deviation: advisor.kindDeviation,
  } as const

  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2 p-4">
        <CardTitle className="text-foreground text-sm flex items-center gap-1.5">
          <BrainCircuit className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          {advisor.anomalyTitle}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{advisor.anomalySubtitle}</p>
      </CardHeader>
      <CardContent className="space-y-2 p-4 pt-0">
        {analyzable === 0 ? (
          <p className="text-xs text-muted-foreground" role="status">{advisor.anomalyNeedData}</p>
        ) : anomalies.length === 0 ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-400" role="status">{advisor.anomalyNone}</p>
        ) : (
          <ul className="space-y-1.5">
            {anomalies.map(a => (
              <li
                key={a.parameter}
                className={cn(
                  "rounded-lg border px-3 py-2 text-xs leading-relaxed",
                  a.type === "danger"
                    ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                <span className="font-semibold mr-1.5">{kindLabel[a.kind]}</span>
                {a.message}
                {/* 맥락 한 줄 — 판정이 아니다. 같은 색 안에서 한 톤 낮춰 "이건 설명"으로
                    읽히게 한다(별도 회색은 경고색 배경 위에서 대비가 무너진다). */}
                {a.context === "pump_restart" && (
                  <span className="block mt-1 font-normal opacity-80">{advisor.contextPumpRestart}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
