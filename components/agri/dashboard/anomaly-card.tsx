"use client"

// AI 이상감지 카드 — 기준값을 넘기 전에 "평소와 다른 움직임"(급변·연속 악화·평소 범위 이탈)을 보여준다.
// 판정은 lib/agri-anomaly.ts. 알림을 만들지 않는 **표시용**이다(알림은 기존 임계값·레시피 판정이 맡는다).
// 측정이 4회 미만이면 추세를 말하지 않는다 — 없는 판정이 틀린 판정보다 낫다.
import { useMemo } from "react"
import { BrainCircuit } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAgriT } from "@/lib/i18n-context"
import { detectAgriAnomalies, AGRI_ANOMALY_MIN_SAMPLES } from "@/lib/agri-anomaly"
import { cn } from "@/lib/utils"
import type { WaterQualityReading } from "@/types"

export function AnomalyCard({ readings }: { readings: WaterQualityReading[] }) {
  const { advisor } = useAgriT()
  const anomalies = useMemo(() => detectAgriAnomalies(readings), [readings])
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
        {readings.length < AGRI_ANOMALY_MIN_SAMPLES ? (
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
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
