"use client"

// A/S 요청 처리 — 상태·우선순위·담당. 바뀐 칸만 PATCH 로 보낸다.
import { useId, useState } from "react"
import { SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import {
  SUPPORT_LIMITS, SUPPORT_PRIORITIES, SUPPORT_STATUSES, type OperatorPatch, type SupportPriority, type SupportStatus,
} from "@/lib/support"
import { Section } from "@/components/admin/user-detail/parts"
import { PRIORITY_LABEL, STATUS_LABEL, type TicketRequest } from "@/components/admin/support/logic"
import { SELECT_CLS } from "@/components/admin/support/parts"

type Saved = Pick<TicketRequest, "status" | "priority" | "assignee">

export function TicketControls({ id, saved, onSaved }: {
  id: string
  /** 서버에 저장돼 있는 값 */
  saved: Saved
  /** 저장이 끝난 뒤 — 부모가 요청을 다시 읽는다(상태 변경 기록 글이 생긴다). */
  onSaved: () => void | Promise<void>
}) {
  const uid = useId()
  const [status, setStatus] = useState<SupportStatus>(saved.status)
  const [priority, setPriority] = useState<SupportPriority>(saved.priority)
  const [assignee, setAssignee] = useState(saved.assignee ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  // 다른 곳에서 값이 바뀌어 들어오면(농가가 닫음, 새로고침) 손대지 않은 폼을 그 값에 맞춘다.
  const [base, setBase] = useState(saved)
  if (base.status !== saved.status || base.priority !== saved.priority || base.assignee !== saved.assignee) {
    setBase(saved)
    setStatus(saved.status)
    setPriority(saved.priority)
    setAssignee(saved.assignee ?? "")
  }

  const patch: OperatorPatch = {}
  if (status !== saved.status) patch.status = status
  if (priority !== saved.priority) patch.priority = priority
  if (assignee.trim() !== (saved.assignee ?? "")) patch.assignee = assignee.trim() || null
  const dirty = Object.keys(patch).length > 0

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!dirty || saving) return
    setSaving(true)
    setError(null)
    setDone(false)
    try {
      const res = await fetch(`/api/admin/support/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null
        setError(body?.error || "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
        return
      }
      await onSaved()
      setDone(true)
    } catch {
      setError("저장하지 못했습니다. 연결을 확인해 주세요.")
    } finally {
      setSaving(false)
    }
  }

  const touch = () => { setDone(false); setError(null) }

  return (
    <Section icon={SlidersHorizontal} title="처리">
      <form onSubmit={save} className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1 min-w-0">
            <Label htmlFor={`${uid}-status`} className="text-xs text-muted-foreground">상태</Label>
            <select
              id={`${uid}-status`}
              value={status}
              onChange={e => { setStatus(e.target.value as SupportStatus); touch() }}
              disabled={saving}
              className={cn(SELECT_CLS, "w-full")}
            >
              {SUPPORT_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </div>
          <div className="space-y-1 min-w-0">
            <Label htmlFor={`${uid}-priority`} className="text-xs text-muted-foreground">우선순위</Label>
            <select
              id={`${uid}-priority`}
              value={priority}
              onChange={e => { setPriority(e.target.value as SupportPriority); touch() }}
              disabled={saving}
              className={cn(SELECT_CLS, "w-full")}
            >
              {SUPPORT_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-assignee`} className="text-xs text-muted-foreground">담당</Label>
          <Input
            id={`${uid}-assignee`}
            value={assignee}
            onChange={e => { setAssignee(e.target.value); touch() }}
            maxLength={SUPPORT_LIMITS.assignee}
            disabled={saving}
            placeholder="담당자 이름 (비우면 미정)"
            autoComplete="off"
            className="h-11"
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!dirty || saving} className="min-h-[44px] bg-foreground text-background hover:bg-foreground/90">
            {saving ? "저장 중…" : "저장"}
          </Button>
          {done && !dirty && <p className="text-xs text-muted-foreground" role="status">저장했습니다</p>}
        </div>
        {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
      </form>
    </Section>
  )
}
