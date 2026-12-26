// 휴대폰의 현재 위치를 한 번 받는다 — 브라우저 Geolocation 을 감싼 것 하나.
//
// 쓰는 곳은 셋이다: 기기 연결 때 장비 위치 기록(components/sensors/pair-device-dialog.tsx),
// 이미 연결한 기기의 위치 기록(components/sensors/device-location-button.tsx), 농장 좌표의
// "현재 위치로"(components/farms/coordinate-field.tsx). 셋이 따로 부르면 실패 사유를 다루는
// 방식이 어긋난다 — 한쪽은 문구를 띄우고 한쪽은 조용히 넘어가는 식으로(실제로 그랬다).
//
// ★ 응답 헤더 `Permissions-Policy: geolocation=(self)`(next.config.ts)가 있어야 동작한다.
//   `geolocation=()` 이면 브라우저가 권한을 묻지도 않고 곧바로 "거부"로 답한다.
//
// 절대 던지지 않는다. 실패는 사유 코드로 돌려주고, 문구는 부르는 쪽이 사전에서 고른다.

/** 위치를 못 받은 사유. 화면 문구(사전의 geo 섹션)와 1:1 이다. */
export type GeoFailure =
  /** 사람이 거부했거나, 브라우저·사이트 설정이 막고 있다. */
  | "denied"
  /** 권한은 있는데 위치를 못 잡았다(실내·GPS 꺼짐). */
  | "unavailable"
  /** 제한 시간 안에 답이 없다. */
  | "timeout"
  /** 이 브라우저에 위치 기능이 없다(또는 https 가 아니다). */
  | "unsupported"

export type GeoResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; reason: GeoFailure }

export interface LocateOptions {
  /** 위치를 잡는 데 주는 시간(ms). 권한을 묻는 창이 떠 있는 동안은 세지 않는다(브라우저 규칙). */
  timeoutMs?: number
  /** 이만큼 이내에 잡아 둔 위치는 그대로 쓴다(ms). 0 이면 항상 새로 잡는다. */
  maximumAgeMs?: number
  /** 권한 창을 띄워 놓고 답하지 않는 경우까지 포함한 최종 한도(ms) — 이 뒤로는 기다리지 않는다. */
  promptGraceMs?: number
}

/** 좌표는 소수 6자리(약 0.1 m)로 맞춘다 — 그보다 긴 자릿수는 측위 오차보다 작아 뜻이 없다. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

export function locate({ timeoutMs = 6000, maximumAgeMs = 60_000, promptGraceMs = 20_000 }: LocateOptions = {}): Promise<GeoResult> {
  return new Promise(resolve => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ ok: false, reason: "unsupported" })
      return
    }
    let settled = false
    const finish = (result: GeoResult) => {
      if (settled) return
      settled = true
      clearTimeout(guard)
      resolve(result)
    }
    // 브라우저의 timeout 은 권한을 얻은 **뒤부터** 센다. 권한 창을 그대로 두면 영영 답이 없어
    // 부르는 쪽(기기 연결)이 멈춘 채 남으므로, 바깥에서 한 번 더 끊는다.
    const guard = setTimeout(() => finish({ ok: false, reason: "timeout" }), timeoutMs + promptGraceMs)
    try {
      navigator.geolocation.getCurrentPosition(
        pos => finish({ ok: true, latitude: round6(pos.coords.latitude), longitude: round6(pos.coords.longitude) }),
        err => finish({
          ok: false,
          reason: err.code === err.PERMISSION_DENIED ? "denied"
            : err.code === err.POSITION_UNAVAILABLE ? "unavailable"
            : "timeout",
        }),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: maximumAgeMs },
      )
    } catch {
      finish({ ok: false, reason: "unavailable" })
    }
  })
}
