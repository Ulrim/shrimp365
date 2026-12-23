"use client"

import { usePathname } from "next/navigation"
import { isAgriPath } from "@/lib/agri-route"
import { useAgriT, useT } from "@/lib/i18n-context"
import type { Dict } from "@/lib/i18n"
import type { GeoFailure } from "@/lib/geolocate"

/** 휴대폰 위치 문구(사전의 geo 섹션). 새우·농업 사전이 같은 모양이다. */
export type GeoLabels = Dict["geo"]

/** 지금 화면에 맞는 위치 문구 — 농업 화면(/daumlabs/**)이면 농업 사전, 아니면 새우 사전.
 *
 *  기기 연결창과 [위치 기록] 버튼은 새우·농업 화면이 함께 쓰는 조각이라 어느 사전을 읽을지
 *  스스로 정해야 한다. 판정은 이 저장소의 다른 곳과 같이 주소로 한다(lib/agri-route.ts). */
export function useGeoLabels(): GeoLabels {
  const { t } = useT()
  const agri = useAgriT()
  const pathname = usePathname()
  return isAgriPath(pathname ?? "") ? agri.geo : t.geo
}

/** 농장 좌표의 "현재 위치로"가 실패했을 때 — 사유에 맞는 문구. */
export function geoErrorText(g: Pick<GeoLabels, "errUnsupported" | "errDenied" | "errUnavailable" | "errTimeout">, reason: GeoFailure): string {
  switch (reason) {
    case "unsupported": return g.errUnsupported
    case "denied":      return g.errDenied
    case "unavailable": return g.errUnavailable
    default:            return g.errTimeout
  }
}
