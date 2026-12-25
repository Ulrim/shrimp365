"use client"

// 메뉴 배지에 쓰는 "아직 아무도 보지 않은(접수됨) 요청" 건수.
// 메뉴는 데스크톱·모바일 두 벌이 함께 마운트되므로 값을 모듈에 하나만 두고 나눠 쓴다.
import { useEffect, useSyncExternalStore } from "react"

const REFRESH_MS = 5 * 60_000
/** 화면을 옮길 때마다 다시 묻지 않게 — 이 안에는 있는 값을 쓴다. */
const FRESH_MS = 60_000

let count: number | null = null
let fetchedAt = 0
let inflight: Promise<void> | null = null
const listeners = new Set<() => void>()

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** 목록 화면이 이미 받은 건수를 메뉴에도 반영한다(요청을 한 번 아낀다). */
export function setOpenTicketCount(n: number) {
  fetchedAt = Date.now()
  if (n === count) return
  count = n
  listeners.forEach(fn => fn())
}

export function refreshOpenTicketCount(): Promise<void> {
  if (inflight) return inflight
  inflight = (async () => {
    try {
      // 건수만 받는다(줄마다 요청자 계정을 읽는 비용을 피한다).
      const res = await fetch("/api/admin/support?counts=1", { cache: "no-store" })
      if (!res.ok) return
      const body = await res.json() as { counts?: { open?: unknown } }
      const n = body.counts?.open
      if (typeof n === "number" && Number.isFinite(n)) setOpenTicketCount(n)
    } catch {
      // 배지는 보조 표시다 — 실패하면 조용히 넘어가고 다음 주기에 다시 묻는다.
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 메뉴용. 권한이 없으면(enabled=false) 부르지 않는다. 아직 모르면 null. */
export function useOpenTicketCount(enabled: boolean): number | null {
  const value = useSyncExternalStore(subscribe, () => count, () => null)
  useEffect(() => {
    if (!enabled) return
    const tick = () => {
      if (document.visibilityState === "hidden") return
      if (Date.now() - fetchedAt >= FRESH_MS) void refreshOpenTicketCount()
    }
    tick()
    const timer = setInterval(tick, REFRESH_MS)
    document.addEventListener("visibilitychange", tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [enabled])
  return enabled ? value : null
}
