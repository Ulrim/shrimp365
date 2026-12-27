"use client"

// A/S 요청 한 건(/admin/support/[id]) — 대화(내부 메모 포함)·답글·처리·진단 견주기.
// 농가가 적은 글은 모두 글자로만 그린다(HTML 로 풀지 않는다).
import { useCallback, useEffect, useId, useState } from "react"
import Link from "next/link"
import { ArrowLeft, FileQuestion, Lock, MessagesSquare, RefreshCw, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/lib/auth-context"
import { cn } from "@/lib/utils"
import { OPEN_STATUSES, SUPPORT_LIMITS, type ServiceRequestMessage } from "@/lib/support"
import { LoadProblemView, StatsLoading, problemOf, type LoadProblem } from "@/components/admin/stats-status"
import { CopyButton, Section, absTime } from "@/components/admin/user-detail/parts"
import { CATEGORY_LABEL, elapsedInfo, farmerReadState, systemMessageLabel, type TicketResponse } from "@/components/admin/support/logic"
import { ElapsedText, PriorityBadge, TicketStatusDot, ticketNo } from "@/components/admin/support/parts"
import { TicketControls } from "@/components/admin/support/ticket-controls"
import { DiagnosticsCompare } from "@/components/admin/support/diagnostics-compare"
import { SETUP_BODY } from "@/components/admin/support/support-queue-view"
import { refreshOpenTicketCount } from "@/components/admin/support/open-count"

const TEXT_CLS = "text-sm text-foreground whitespace-pre-wrap break-words"

function BackLink() {
  return (
    <Link
      href="/admin/support"
      className="inline-flex items-center gap-1.5 min-h-[44px] text-sm text-muted-foreground hover:text-foreground transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="w-4 h-4" aria-hidden="true" /> A/S 요청 목록
    </Link>
  )
}

// ─── 대화 ────────────────────────────────────────────────────────────────────

/** 글 하나. 내부 메모는 색이 아니라 점선 테두리·자물쇠·이름표로 가른다. */
function Message({ m }: { m: ServiceRequestMessage }) {
  if (m.author_role === "system") {
    return (
      <li className="text-center text-xs text-muted-foreground break-words">
        {systemMessageLabel(m.body)} · <time dateTime={m.created_at} className="tabular-nums">{absTime(m.created_at)}</time>
      </li>
    )
  }
  const fromFarmer = m.author_role === "farmer"
  return (
    <li className={cn("flex", fromFarmer ? "justify-start" : "justify-end")}>
      <div
        className={cn(
          "max-w-[92%] sm:max-w-[80%] min-w-0 rounded-lg px-3 py-2",
          m.internal
            ? "border border-dashed border-foreground/40 bg-muted"
            : fromFarmer ? "bg-muted" : "border border-border bg-card",
        )}
      >
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {m.internal ? (
            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
              <Lock className="w-3 h-3" aria-hidden="true" /> 내부 메모 — 농가에게 보이지 않음
            </span>
          ) : (
            <span className="font-semibold text-foreground">{fromFarmer ? "농가" : "운영자 답글"}</span>
          )}
          <time dateTime={m.created_at} className="tabular-nums">{absTime(m.created_at)}</time>
        </p>
        <p className={cn(TEXT_CLS, "mt-1")}>{m.body}</p>
      </div>
    </li>
  )
}

// ─── 답글 ────────────────────────────────────────────────────────────────────

type Target = "public" | "internal"

const TARGET_CLS =
  "flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-lg border text-sm font-medium cursor-pointer transition-colors " +
  "peer-focus-visible:ring-2 peer-focus-visible:ring-ring " +
  "border-border text-muted-foreground hover:text-foreground " +
  "peer-checked:bg-foreground peer-checked:text-background peer-checked:border-foreground"

function ReplyBox({ id, closed, onSent }: { id: string; closed: boolean; onSent: () => void | Promise<void> }) {
  const uid = useId()
  const [target, setTarget] = useState<Target>("public")
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<Target | null>(null)
  const internal = target === "internal"
  const body = text.trim()

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!body || sending) return
    setSending(true)
    setError(null)
    setSent(null)
    try {
      const res = await fetch(`/api/admin/support/${encodeURIComponent(id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, internal }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { error?: string } | null
        setError(j?.error || "보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
        return
      }
      setText("")
      setSent(target)
      // 메모를 남긴 뒤 다음 글이 실수로 메모가 되거나, 그 반대가 되지 않게 기본값으로 돌린다.
      setTarget("public")
      await onSent()
    } catch {
      setError("보내지 못했습니다. 연결을 확인해 주세요.")
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={send} className="space-y-2 border-t border-border pt-3">
      <fieldset className="flex gap-2" disabled={sending}>
        <legend className="sr-only">보낼 곳</legend>
        <label className="flex-1 flex">
          <input
            type="radio" name={`${uid}-target`} className="peer sr-only"
            checked={!internal} onChange={() => { setTarget("public"); setSent(null) }}
          />
          <span className={TARGET_CLS}>농가에게 답글</span>
        </label>
        <label className="flex-1 flex">
          <input
            type="radio" name={`${uid}-target`} className="peer sr-only"
            checked={internal} onChange={() => { setTarget("internal"); setSent(null) }}
          />
          <span className={TARGET_CLS}><Lock className="w-3.5 h-3.5" aria-hidden="true" /> 내부 메모</span>
        </label>
      </fieldset>

      <Textarea
        value={text}
        onChange={e => { setText(e.target.value); setSent(null); setError(null) }}
        maxLength={SUPPORT_LIMITS.body}
        rows={4}
        disabled={sending}
        aria-label={internal ? "내부 메모 내용" : "농가에게 보낼 답글 내용"}
        aria-describedby={`${uid}-hint`}
        placeholder={internal ? "운영자끼리만 보는 메모" : "농가에게 보낼 답글"}
        className={cn("min-h-[110px] resize-y", internal && "border-dashed border-foreground/40 bg-muted")}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={`${uid}-hint`} className="text-xs text-muted-foreground min-w-0">
          {internal
            ? "내부 메모는 농가에게 보이지 않고 알림도 가지 않습니다."
            : closed
              ? "끝난 요청입니다. 답글은 농가에게 알림으로 가지만 상태는 바뀌지 않습니다."
              : "보내면 농가에게 알림이 갑니다."}
          <span className="tabular-nums"> · {text.length}/{SUPPORT_LIMITS.body}</span>
        </p>
        <Button type="submit" disabled={!body || sending} className="min-h-[44px] gap-2 bg-foreground text-background hover:bg-foreground/90">
          {internal ? <Lock className="w-4 h-4" aria-hidden="true" /> : <Send className="w-4 h-4" aria-hidden="true" />}
          {sending ? "보내는 중…" : internal ? "메모 남기기" : "농가에게 보내기"}
        </Button>
      </div>
      {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
      {sent && <p className="text-xs text-muted-foreground" role="status">{sent === "internal" ? "메모를 남겼습니다" : "답글을 보냈습니다"}</p>}
    </form>
  )
}

// ─── 화면 ────────────────────────────────────────────────────────────────────

type Problem = { kind: LoadProblem | "not_found"; setup: boolean }

export function AdminSupportTicketView({ id }: { id: string }) {
  const { user } = useAuth()
  const [detail, setDetail] = useState<TicketResponse | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/support/${encodeURIComponent(id)}`, { cache: "no-store" })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { setup?: boolean } | null
        setProblem({ kind: res.status === 404 ? "not_found" : problemOf(res.status), setup: body?.setup === true })
        setDetail(null)
        return
      }
      setDetail(await res.json() as TicketResponse)
      setProblem(null)
      setNow(Date.now())
    } catch {
      setProblem({ kind: "failed", setup: false })
      setDetail(null)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [id])

  useEffect(() => {
    if (!user) return
    const t = setTimeout(() => { load() }, 0)
    return () => clearTimeout(t)
  }, [user, load])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  const refresh = () => { setRefreshing(true); return load() }
  // 상태가 바뀌면 메뉴의 미처리 건수도 달라진다.
  const afterChange = async () => { await load(); void refreshOpenTicketCount() }

  if (loading) return <StatsLoading label="A/S 요청 불러오는 중" />
  if (problem?.kind === "not_found") {
    return (
      <div className="space-y-4">
        <BackLink />
        <div className="flex flex-col items-center justify-center text-center gap-3 py-16 px-4 rounded-xl border border-border bg-card" role="alert">
          <FileQuestion className="w-10 h-10 text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold text-foreground">요청을 찾을 수 없습니다</p>
          <p className="text-sm text-muted-foreground max-w-sm">주소가 잘못됐거나 농장이 지워져 함께 없어진 요청입니다.</p>
        </div>
      </div>
    )
  }
  if (problem || !detail) {
    return (
      <div className="space-y-4">
        <BackLink />
        <LoadProblemView
          problem={problem?.kind ?? "failed"}
          onRetry={refresh}
          retrying={refreshing}
          body={problem?.setup ? SETUP_BODY : undefined}
        />
      </div>
    )
  }

  const { request: r, farm, messages, diagnostics, current } = detail
  const readState = farmerReadState(messages, r.farmer_seen_at)
  const closed = !OPEN_STATUSES.includes(r.status)
  const farmName = farm?.name || current?.farm_name || "농장 이름 없음"

  return (
    <div className="space-y-4 animate-fade-in">
      <BackLink />

      {/* 머리 — 번호·제목·상태·농장·요청자 */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-sm tabular-nums text-muted-foreground">{ticketNo(r.ticket_no)}</span>
            <TicketStatusDot status={r.status} />
            <PriorityBadge priority={r.priority} />
            <span className="text-xs text-muted-foreground">{CATEGORY_LABEL[r.category] ?? r.category}</span>
          </div>
          <h2 className="text-xl font-bold text-foreground break-words">{r.title}</h2>
          <p className="text-sm text-muted-foreground break-words">
            <Link
              href={`/admin/users/${encodeURIComponent(r.requester_id)}`}
              className="text-foreground underline underline-offset-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {farmName}
            </Link>
            {farm?.location ? ` · ${farm.location}` : ""}
            {" · "}{r.requester || "요청자 모름"}
          </p>
          {r.contact && (
            <p className="flex items-center gap-1 text-sm min-w-0">
              <span className="text-muted-foreground shrink-0">연락처</span>
              <span className="text-foreground break-all">{r.contact}</span>
              <CopyButton value={r.contact} label="연락처 복사" />
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            접수 <time dateTime={r.created_at} className="tabular-nums">{absTime(r.created_at)}</time>
            {" · "}경과 <ElapsedText info={elapsedInfo(r, now)} />
            {r.first_response_at && <> · 첫 답글 <span className="tabular-nums">{absTime(r.first_response_at)}</span></>}
            {r.resolved_at && <> · 해결 <span className="tabular-nums">{absTime(r.resolved_at)}</span></>}
            {readState === "unread" && <> · <span className="font-medium text-foreground">농가가 마지막 답글을 아직 안 읽음</span></>}
            {readState === "read" && r.farmer_seen_at && <> · 농가 확인 <span className="tabular-nums">{absTime(r.farmer_seen_at)}</span></>}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={refreshing}
          aria-label="요청 새로고침"
          className="border-border text-muted-foreground hover:text-foreground gap-2 min-h-[44px] shrink-0 self-start"
        >
          <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
          새로고침
        </Button>
      </div>

      {/* 좁은 화면: 처리 → 대화·답글 → 진단. lg: 왼쪽 대화, 오른쪽 처리·진단. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="lg:col-start-2 lg:row-start-1 min-w-0">
          <TicketControls
            id={r.id}
            saved={{ status: r.status, priority: r.priority, assignee: r.assignee }}
            onSaved={afterChange}
          />
        </div>

        <div className="lg:col-start-1 lg:row-start-1 lg:row-span-2 min-w-0">
          <Section icon={MessagesSquare} title="대화">
            <ol className="space-y-3">
              <li className="flex justify-start">
                <div className="max-w-[92%] sm:max-w-[80%] min-w-0 rounded-lg px-3 py-2 bg-muted">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">농가 · 요청 내용</span>
                    <time dateTime={r.created_at} className="tabular-nums">{absTime(r.created_at)}</time>
                  </p>
                  <p className={cn(TEXT_CLS, "mt-1")}>{r.body}</p>
                </div>
              </li>
              {messages.map(m => <Message key={m.id} m={m} />)}
            </ol>
            <div className="mt-4">
              <ReplyBox id={r.id} closed={closed} onSent={afterChange} />
            </div>
          </Section>
        </div>

        <div className="lg:col-start-2 lg:row-start-2 min-w-0">
          <DiagnosticsCompare diagnostics={diagnostics} current={current} now={now} />
        </div>
      </div>
    </div>
  )
}
