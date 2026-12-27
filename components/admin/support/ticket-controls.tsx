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
import {
  PRIORITY_LABEL, STATUS_LABEL, controlConflicts, rebaseControls, type ControlField, type TicketRequest,
} from "@/components/admin/support/logic"
import { SELECT_CLS } from "@/components/admin/support/parts"

type Saved = Pick<TicketRequest, "status" | "priority" | "assignee">

const CONFLICT_LABEL: Record<ControlField, string> = { status: "상태", priority: "우선순위", assignee: "담당" }
const shown = (f: ControlField, v: Saved): string =>
  f === "status" ? STATUS_LABEL[v.status] : f === "priority" ? PRIORITY_LABEL[v.priority] : v.assignee || "미정"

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

  // 다른 곳에서 값이 바뀌어 들어오면(농가가 닫음·답글, 새로고침) 손대지 않은 칸만 그 값에 맞춘다.
  // 고쳐 놓고 아직 저장하지 않은 칸은 지우지 않는다 — 대신 서버 값도 바뀐 칸은 **알리고 고르게** 한다.
  // 말없이 두면 저장 한 번으로 남이 바꾼 값(농가가 닫은 요청)을 덮어쓴다.
  const [base, setBase] = useState(saved)
  const [conflicts, setConflicts] = useState<ControlField[]>([])
  /** 덮어쓰기로 정했다 — 그 뒤에야 저장이 열린다. 서버 값이 또 바뀌면 다시 묻는다. */
  const [overwrite, setOverwrite] = useState(false)
  if (base.status !== saved.status || base.priority !== saved.priority || base.assignee !== saved.assignee) {
    const local = { status, priority, assignee }
    const next = rebaseControls(local, base, saved)
    const fresh = controlConflicts(local, base, saved)
    setBase(saved)
    setStatus(next.status)
    setPriority(next.priority)
    setAssignee(next.assignee)
    if (fresh.length > 0) {
      setConflicts(prev => [...new Set([...prev, ...fresh])])
      setOverwrite(false)
    }
  }
  // 아직 다투는 칸만 — 손으로 서버 값과 같게 돌려놓았으면 물을 것이 없다.
  const differs: Record<ControlField, boolean> = {
    status: status !== saved.status,
    priority: priority !== saved.priority,
    assignee: assignee.trim() !== (saved.assignee ?? ""),
  }
  const openConflicts = conflicts.filter(f => differs[f])
  const mustChoose = openConflicts.length > 0 && !overwrite

  function followServer() {
    if (openConflicts.includes("status")) setStatus(saved.status)
    if (openConflicts.includes("priority")) setPriority(saved.priority)
    if (openConflicts.includes("assignee")) setAssignee(saved.assignee ?? "")
    setConflicts([])
    setOverwrite(false)
    setError(null)
  }

  const patch: OperatorPatch = {}
  if (status !== saved.status) patch.status = status
  if (priority !== saved.priority) patch.priority = priority
  if (assignee.trim() !== (saved.assignee ?? "")) patch.assignee = assignee.trim() || null
  const dirty = Object.keys(patch).length > 0

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!dirty || saving || mustChoose) return
    setSaving(true)
    setError(null)
    setDone(false)
    try {
      const res = await fetch(`/api/admin/support/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // expected_status: 이 폼이 알고 있는 서버 상태. 그 사이 바뀌었으면 서버가 409(conflict)로 거절한다 —
        // 새로고침하지 않고 저장을 눌러도 남이 바꾼 상태를 모르고 덮어쓰지 않는다.
        body: JSON.stringify({ ...patch, expected_status: saved.status }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string; code?: string } | null
        setError(body?.error || "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
        // 그 사이 상태가 바뀌었다 — 최신 값을 다시 읽으면 위의 안내(서버 값 따르기/덮어쓰기)가 뜬다.
        if (res.status === 409 && body?.code === "conflict") await Promise.resolve(onSaved()).catch(() => {})
        return
      }
      setConflicts([])
      setOverwrite(false)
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
        {openConflicts.length > 0 && (
          <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 space-y-2">
            <p className="text-xs font-medium text-foreground">저장하지 않은 사이에 다른 곳에서 값이 바뀌었습니다.</p>
            <ul className="text-xs text-foreground space-y-0.5">
              {openConflicts.map(f => (
                <li key={f} className="break-words">
                  {CONFLICT_LABEL[f]} — 지금 저장된 값: <strong>{shown(f, saved)}</strong> · 고쳐 둔 값:{" "}
                  <strong>{shown(f, { status, priority, assignee: assignee.trim() || null })}</strong>
                </li>
              ))}
            </ul>
            {overwrite ? (
              <p className="text-xs text-muted-foreground">저장을 누르면 고쳐 둔 값으로 덮어씁니다.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={followServer} disabled={saving} className="min-h-[44px] border-border">
                  저장된 값 따르기
                </Button>
                <Button type="button" variant="outline" onClick={() => setOverwrite(true)} disabled={saving} className="min-h-[44px] border-border">
                  고쳐 둔 값으로 덮어쓰기
                </Button>
              </div>
            )}
          </div>
        )}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!dirty || saving || mustChoose} className="min-h-[44px] bg-foreground text-background hover:bg-foreground/90">
            {saving ? "저장 중…" : "저장"}
          </Button>
          {done && !dirty && <p className="text-xs text-muted-foreground" role="status">저장했습니다</p>}
        </div>
        {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
      </form>
    </Section>
  )
}
