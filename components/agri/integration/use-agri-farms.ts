"use client"

// 농업 농장 목록 — 연동 상태·A/S 요청 화면이 함께 쓴다.
// 체험 계정은 목 농장 하나를 돌려준다(목 농장·기기는 모두 새우 것이라 따로 둔다).
import { useCallback, useEffect, useMemo, useState } from "react"
import { getFarms } from "@/lib/db"
import { MOCK_AGRI_FARM, isTestAccount } from "@/lib/mock-data"
import { useAuth } from "@/lib/auth-context"

export interface AgriFarmOption { id: string; name: string; owned: boolean }

export type FarmsLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; farms: AgriFarmOption[] }

const MOCK_FARMS_READY: FarmsLoad = { status: "ready", farms: [{ ...MOCK_AGRI_FARM, owned: true }] }

export function useAgriFarms(): { load: FarmsLoad; mock: boolean; retry: () => void } {
  const { user } = useAuth()
  const userId = user?.id
  const mock = isTestAccount(user?.email)
  const [state, setState] = useState<FarmsLoad>({ status: "loading" })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!userId || mock) return   // 사용자를 알기 전에는 '농장 없음'을 띄우지 않는다
    let alive = true
    getFarms()
      .then(all => {
        if (!alive) return
        setState({
          status: "ready",
          farms: all.filter(f => f.farm_type === "agriculture").map(f => ({ id: f.id, name: f.name, owned: f.user_id === userId })),
        })
      })
      .catch(() => { if (alive) setState({ status: "error" }) })
    return () => { alive = false }
  }, [userId, mock, tick])

  const retry = useCallback(() => { setState({ status: "loading" }); setTick(n => n + 1) }, [])
  const load = useMemo<FarmsLoad>(() => (mock ? MOCK_FARMS_READY : state), [mock, state])
  return { load, mock, retry }
}
