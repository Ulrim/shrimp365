"use client"

// 알림 문구 번역(lib/alert-i18n.ts)을 화면에서 쓰는 훅.
//
//   const { alertText, alertParamLabel } = useAlertText()
//   <p>{alertText(alert)}</p>
//
// 한국어 화면에서는 저장된 message · 지금까지의 이름표를 그대로 돌려준다.
import { useMemo } from "react"
import { useT } from "@/lib/i18n-context"
import { alertText, alertParamLabel, type AlertLike } from "@/lib/alert-i18n"
import type { FarmProfile } from "@/lib/thresholds"

export function useAlertText() {
  const { locale } = useT()
  return useMemo(() => ({
    /** 현재 언어의 알림 문구. 모르는 모양이면 저장된 문구 그대로. */
    alertText: (alert: AlertLike) => alertText(alert, locale),
    /** 현재 언어의 항목 이름표. `profile` 은 그 알림이 달린 수조의 농장 유형. */
    alertParamLabel: (parameter: string, profile: FarmProfile = "shrimp") =>
      alertParamLabel(parameter, locale, profile),
  }), [locale])
}
