"use client"

// 노지 화면 3종(위험 사례·월간 리포트·화면 설정)이 함께 쓰는 베드 고르기.
//
// 노지 베드(`tank_type === "노지"`)만 목록에 둔다. 고른 베드는 주소(`?tank=<id>`)에 남겨
// 세 화면을 오가도 같은 베드가 이어진다. `useSearchParams` 를 쓰므로 **부르는 뷰가
// Suspense 로 감싸야 한다**(Next 문서 use-search-params — 없으면 프로덕션 빌드가 실패한다).
// 테스트 계정은 조회하지 않고 빈 목록(기존 농업 화면과 같다).
import { useEffect, useMemo, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { useAgriT } from "@/lib/i18n-context"
import { getAllTanks } from "@/lib/db"
import { isTestAccount } from "@/lib/mock-data"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Tank } from "@/types"

const NO_BEDS: Tank[] = []

export interface FieldBeds {
  loading: boolean
  error: boolean
  retry: () => void
  beds: Tank[]
  selected: Tank | null
  select: (id: string) => void
}

export function useFieldBeds(): FieldBeds {
  const { user } = useAuth()
  const mock = isTestAccount(user?.email)
  const ready = !!user
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [loaded, setLoaded] = useState<Tank[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [picked, setPicked] = useState("")

  useEffect(() => {
    if (!ready || mock) return
    let alive = true
    getAllTanks()
      .then(tanks => {
        if (!alive) return
        setLoaded(tanks.filter(tk => tk.farm_type === "agriculture" && tk.tank_type === "노지"))
      })
      .catch(() => { if (alive) setError(true) })
    return () => { alive = false }
  }, [ready, mock, attempt])

  const beds = mock ? NO_BEDS : loaded ?? NO_BEDS
  const urlTank = searchParams.get("tank")
  // 고른 것 → ?tank= → 첫 베드. 상태로 복사하지 않고 파생시킨다(목록에서 사라지면 첫 베드로).
  const selected = useMemo(() => {
    if (!beds.length) return null
    return beds.find(b => b.id === picked) ?? beds.find(b => b.id === urlTank) ?? beds[0]
  }, [beds, picked, urlTank])

  return {
    loading: !error && !mock && loaded === null,
    error,
    retry: () => { setError(false); setAttempt(n => n + 1) },
    beds,
    selected,
    select: (id: string) => {
      setPicked(id)
      router.replace(`${pathname}?tank=${encodeURIComponent(id)}`, { scroll: false })
    },
  }
}

export function FieldBedSelect({ beds, selectedId, onSelect }: { beds: Tank[]; selectedId: string; onSelect: (id: string) => void }) {
  const { common, openfield: of } = useAgriT()
  return (
    <Select value={selectedId} onValueChange={onSelect}>
      <SelectTrigger aria-label={of.shared.bedSelectAria} className="w-full sm:w-52 min-h-[44px] bg-muted border-border text-foreground focus:ring-brand-a30">
        <SelectValue placeholder={common.selectBed} />
      </SelectTrigger>
      <SelectContent className="bg-popover border-border">
        {beds.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
