"use client"

import { useState } from "react"
import { MapPin, LocateFixed, Loader2, ExternalLink, AlertTriangle } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { locate } from "@/lib/geolocate"
import { useT } from "@/lib/i18n-context"
import { geoErrorText } from "@/lib/use-geo-labels"

/** 좌표 입력의 문구. 새우 화면은 넘기지 않아 기본값(기존 한국어 그대로)을 쓰고,
 *  농업 화면(components/agri)은 농업 사전(4개 언어)에서 읽어 넘긴다.
 *  "현재 위치로"가 실패했을 때의 사유 문구(err*)는 사전에서 온다 — 기본은 새우 사전의 geo,
 *  농업 화면은 농업 사전의 geo 를 넘긴다. 위·경도 바뀜 경고와 입력칸 안내는 아직 공용 한국어다. */
export type CoordinateFieldLabels = {
  /** 라벨. 기본 "좌표". */
  title: string
  /** 선택 표시. 기본 "(선택)". */
  optional: string
  /** 현재 위치 버튼. 기본 "현재 위치로". */
  useCurrent: string
  /** 측위 중 버튼. 기본 "확인 중…". */
  locating: string
  /** 아래 안내 한 줄. 기본 "지도 표시와 폭우·태풍 경보에 씁니다. 양식장에 서서 …". */
  hint: string
  /** 지도 확인 링크. 기본 "지도에서 이 위치 확인". */
  openMap: string
  /** "현재 위치로" 실패 사유(lib/geolocate.ts 의 GeoFailure). 기본은 새우 사전 geo.err*. */
  errUnsupported: string
  errDenied: string
  errUnavailable: string
  errTimeout: string
}

const DEFAULT_LABELS: Omit<CoordinateFieldLabels, "errUnsupported" | "errDenied" | "errUnavailable" | "errTimeout"> = {
  title: "좌표",
  optional: "(선택)",
  useCurrent: "현재 위치로",
  locating: "확인 중…",
  hint: "지도 표시와 폭우·태풍 경보에 씁니다. 양식장에 서서 휴대폰으로 누르면 가장 정확합니다.",
  openMap: "지도에서 이 위치 확인",
}

/** 양식장(농장) 좌표 입력.
 *
 *  라즈베리파이에 GPS 를 다는 것보다 이쪽이 정확하고 싸다. 장비는 수조 옆에
 *  고정되어 움직이지 않으니 위치는 한 번만 정하면 되고, 창고 안에서는 GPS 가
 *  위성을 못 봐서 애초에 측위가 안 된다.
 *
 *  가장 쉬운 길은 "현재 위치로" 다. 농장에 서서 휴대폰으로 누르면 그 자리
 *  좌표가 들어간다. 주소를 좌표로 바꾸는 것(지오코딩)은 외부 서비스 키가
 *  필요하고 양식장처럼 주소가 뭉뚱그려진 곳에서는 정확도도 떨어진다.
 */
export function CoordinateField({
  latitude, longitude, onChange, labels,
}: {
  latitude: number | null
  longitude: number | null
  onChange: (lat: number | null, lon: number | null) => void
  /** 문구 덮어쓰기(부분). 넘기지 않은 키는 기본값(새우 문구) 그대로. */
  labels?: Partial<CoordinateFieldLabels>
}) {
  const { t } = useT()
  const L: CoordinateFieldLabels = {
    ...DEFAULT_LABELS,
    errUnsupported: t.geo.errUnsupported,
    errDenied: t.geo.errDenied,
    errUnavailable: t.geo.errUnavailable,
    errTimeout: t.geo.errTimeout,
    ...labels,
  }
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const useCurrentPosition = async () => {
    setError(null)
    setLocating(true)
    // 위치 획득은 기기 연결·[위치 기록]과 같은 헬퍼를 쓴다(lib/geolocate.ts — 사유 코드 반환).
    // 농장 좌표는 한 번 정하면 오래 쓰므로 넉넉히 기다리고(15초), 잡아 둔 옛 위치는 쓰지 않는다.
    const pos = await locate({ timeoutMs: 15_000, maximumAgeMs: 0 })
    setLocating(false)
    if (pos.ok) onChange(pos.latitude, pos.longitude)
    else setError(geoErrorText(L, pos.reason))
  }

  const num = (v: string): number | null => {
    if (v.trim() === "") return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }

  // 지도에서 좌표를 옮겨 적을 때 위도·경도를 바꿔 넣는 실수가 흔하다.
  // 위도는 -90~90 이므로 그 밖의 값이 들어오면 뒤바뀐 것이 거의 확실하다.
  const swapped = latitude !== null && Math.abs(latitude) > 90
  const outOfRange = longitude !== null && Math.abs(longitude) > 180
  const ready = latitude !== null && longitude !== null && !swapped && !outOfRange

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-muted-foreground text-sm flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5" /> {L.title} <span className="text-xs opacity-70">{L.optional}</span>
        </Label>
        <button
          type="button"
          onClick={useCurrentPosition}
          disabled={locating}
          className="text-xs px-2.5 py-1.5 min-h-[32px] rounded-lg border border-ocean-500/40 text-ocean-500 hover:bg-ocean-500/10 transition-colors disabled:opacity-50 flex items-center gap-1.5"
        >
          {locating
            ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {L.locating}</>
            : <><LocateFixed className="w-3.5 h-3.5" /> {L.useCurrent}</>}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Input
          type="number" step="any" inputMode="decimal"
          value={latitude ?? ""}
          onChange={e => onChange(num(e.target.value), longitude)}
          placeholder="위도 예: 34.6667"
          className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
          aria-label="위도"
        />
        <Input
          type="number" step="any" inputMode="decimal"
          value={longitude ?? ""}
          onChange={e => onChange(latitude, num(e.target.value))}
          placeholder="경도 예: 127.7614"
          className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
          aria-label="경도"
        />
      </div>

      {swapped && (
        <p className="text-xs text-amber-600 dark:text-amber-400 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
          <span>
            위도는 −90~90 사이입니다. <b>위도와 경도가 바뀐 것 같습니다</b> — 지도에서
            복사하면 <b>위도 먼저</b> 나옵니다(우리나라는 위도 33~38, 경도 125~130).
            <button
              type="button"
              onClick={() => onChange(longitude, latitude)}
              className="ml-1 underline font-semibold"
            >서로 바꾸기</button>
          </span>
        </p>
      )}
      {outOfRange && !swapped && (
        <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" /> 경도는 −180~180 사이입니다.
        </p>
      )}

      {error && <p className="text-xs text-red-500">{error}</p>}

      {!error && !swapped && !outOfRange && (
        <p className="text-xs text-muted-foreground">{L.hint}</p>
      )}

      {/* 저장하기 전에 엉뚱한 곳을 찍지 않았는지 눈으로 확인할 수 있게 한다. */}
      {ready && (
        <a
          href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-ocean-500 hover:underline"
        >
          <ExternalLink className="w-3 h-3" /> {L.openMap}
        </a>
      )}
    </div>
  )
}
