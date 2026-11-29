"use client"

/**
 * 공침반응기 화면의 세션 + 반응기 선택 컨텍스트.
 * /auth/me 한 번으로 조직·역할을 받고, 반응기 목록에서 하나를 골라 둔다(브라우저에만 기억).
 * 접근 권한은 언제나 서버가 판정한다 — 여기 값은 화면 편의일 뿐이다.
 */
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react"
import { ApiError, rxFetch, useApiQuery } from "@/lib/reactor/client"
import type { AuthMe, Reactor, ReactorListResponse, Role } from "@/lib/reactor/api-types"

const STORAGE_KEY = "reactor.selectedReactorId"
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const getStored = () => { try { return window.localStorage.getItem(STORAGE_KEY) } catch { return null } }
const getServer = () => null
function writeStored(id: string) {
  try { window.localStorage.setItem(STORAGE_KEY, id) } catch { /* 기억하지 못해도 이번 화면에는 반영된다 */ }
  for (const l of listeners) l()
}

export type ReactorSession = {
  isLoading: boolean
  /** 세션 없음(401) — 로그인으로 보낸다. */
  isUnauthenticated: boolean
  /** 인증은 됐으나 초대 없음(403) · 여러 조직(409). */
  gateStatus: 403 | 409 | null
  orgName: string | null
  role: Role | null
  /** owner · operator — 쓰기 버튼을 보여 줄지. 최종 판정은 서버가 한다. */
  canWrite: boolean
  isOwner: boolean
  reactors: Reactor[]
  selectedReactorId: string | null
  selectedReactor: Reactor | null
  setSelectedReactorId: (id: string) => void
  /** 반응기를 새로 등록한 뒤 목록을 다시 읽는다. */
  refreshReactors: () => void
}

const Ctx = createContext<ReactorSession | null>(null)

export function ReactorSessionProvider({ children }: { children: ReactNode }) {
  const me = useApiQuery<AuthMe>((signal) => rxFetch<AuthMe>("/auth/me", { signal }), [])
  const list = useApiQuery<ReactorListResponse>((signal) => rxFetch<ReactorListResponse>("/reactors", { signal }), [], { enabled: !!me.data })
  const reactors = useMemo(() => list.data?.reactors ?? [], [list.data])
  const stored = useSyncExternalStore(subscribe, getStored, getServer)
  const selectedReactorId = useMemo(
    () => (stored && reactors.some((r) => r.id === stored) ? stored : reactors[0]?.id ?? null),
    [stored, reactors],
  )
  const setSelectedReactorId = useCallback((id: string) => writeStored(id), [])
  const status = me.error instanceof ApiError ? me.error.status : null
  const role = me.data?.role ?? null
  const value: ReactorSession = {
    isLoading: me.isLoading || (!!me.data && list.isLoading && !list.data),
    isUnauthenticated: status === 401,
    gateStatus: status === 403 || status === 409 ? status : null,
    orgName: me.data?.org_name ?? null,
    role,
    canWrite: role === "owner" || role === "operator",
    isOwner: role === "owner",
    reactors,
    selectedReactorId,
    selectedReactor: reactors.find((r) => r.id === selectedReactorId) ?? null,
    setSelectedReactorId,
    refreshReactors: list.refetch,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useReactorSession(): ReactorSession {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error("useReactorSession must be used inside <ReactorSessionProvider>")
  return ctx
}
