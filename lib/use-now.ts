"use client"

import { useEffect, useState } from "react"

/** 지금 시각(ms)을 일정 주기로 새로 준다 — "3분 전" 같은 상대 시각을 다시 그리게 한다.
 *
 *  상대 시각을 렌더 중에 `Date.now()` 로 계산하면 두 가지가 어긋난다. 데이터가 새로 오지
 *  않는 한 화면이 다시 그려지지 않아 "3분 전"이 한 시간째 그대로 남고(센서가 멈췄을 때가
 *  바로 그 경우다), 렌더가 순수하지 않게 된다. 시각을 상태로 들고 주기마다 올린다.
 *
 *  탭을 다른 곳에 뒀다 돌아오면 브라우저가 타이머를 늦췄을 수 있으므로 그 순간에도 한 번 올린다. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = setInterval(tick, intervalMs)
    const onVisible = () => { if (document.visibilityState === "visible") tick() }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [intervalMs])
  return now
}
