"use client"

// A/S 요청 한 건 `/farm365/support/[id]` — 요청 본문과 대화, 답글, 닫기·다시 열기.
//
// 30초마다 대화를 다시 받는다. 답글 입력 칸은 따로 상태를 들고 있어 다시 받아도 쓰던 글이 남는다.
// 첨부된 진단 원문은 농가에게 보이지 않는다 — 함께 전달됐다는 한 줄만 둔다.
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, LifeBuoy, Paperclip, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AgriEmptyState } from "@/components/agri/agri-empty-state"
import { AgriLoadError } from "@/components/agri/agri-load-state"
import { AgriApiError } from "@/components/agri/forecast/forecast-api"
import { DIALOG_CLS, ICON_BTN_CLS, fill } from "@/components/agri/farms/form-styles"
import { cn } from "@/lib/utils"
import { useAuth } from "@/lib/auth-context"
import { useAgriT } from "@/lib/i18n-context"
import { useAutoRefresh } from "@/lib/use-auto-refresh"
import { isTestAccount } from "@/lib/mock-data"
import { MessageThread } from "./message-thread"
import { ReplyBox } from "./reply-box"
import { TicketStatusBadge } from "./ticket-status-badge"
import {
  changeRequest, getThread, sendReply, showReplyBox, supportErrorText, systemMessageText, threadTime,
  type SupportMessage, type SupportThread,
} from "./support-api"

type Outcome =
  | { status: "loading" }
  | { status: "setup" }
  | { status: "notFound" }
  | { status: "error" }
  | { status: "ready"; thread: SupportThread }

const WRAP_CLS = "space-y-6 animate-fade-in max-w-3xl mx-auto"
const LOADING: Outcome = { status: "loading" }
const LIST_HREF = "/farm365/support"

function outcomeOfError(e: unknown): Outcome {
  if (e instanceof AgriApiError) {
    if (e.setup) return { status: "setup" }
    // 남의 요청은 서버가 "없다"고 답한다. 권한 없음(403)도 농가에게는 같은 뜻이다.
    if (e.status === 404 || e.status === 403) return { status: "notFound" }
  }
  return { status: "error" }
}

/** `useSearchParams`(접수 알림 `?created=`) 때문에 Suspense 로 감싼다. */
export function SupportDetailView({ id }: { id: string }) {
  return (
    <Suspense fallback={null}>
      <SupportDetailInner id={id} />
    </Suspense>
  )
}

function SupportDetailInner({ id }: { id: string }) {
  const { support: s, common } = useAgriT()
  const { user } = useAuth()
  const mock = isTestAccount(user?.email)
  const createdNo = useSearchParams().get("created")

  const [attempt, setAttempt] = useState(0)
  const key = `${id}:${attempt}`
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // 답글을 보냈는데 그 사이 요청이 닫혀 거절됐다 — 쓰던 글과 까닭이 든 답글 칸을 치우지 않는다.
  const [keepReplyBox, setKeepReplyBox] = useState(false)

  useEffect(() => {
    if (!user) return
    let alive = true
    getThread(id, mock)
      .then(thread => { if (alive) setResult({ key, outcome: { status: "ready", thread } }) })
      .catch(e => { if (alive) setResult({ key, outcome: outcomeOfError(e) }) })
    return () => { alive = false }
  }, [id, key, mock, user])

  const outcome: Outcome = result?.key === key ? result.outcome : LOADING

  // 다시 받기 — 실패하면 이미 뜬 대화를 그대로 둔다(던지면 useAutoRefresh 가 삼킨다).
  const reload = useCallback(async () => {
    const thread = await getThread(id, mock)
    setResult(prev => (prev && prev.key !== key ? prev : { key, outcome: { status: "ready", thread } }))
  }, [id, key, mock])
  useAutoRefresh(reload, 30, outcome.status === "ready" && !mock)

  const thread = outcome.status === "ready" ? outcome.thread : null
  // 첫 말풍선은 요청 본문이다.
  const messages = useMemo<SupportMessage[]>(() => {
    if (!thread) return []
    const r = thread.request
    return [{ id: `request-${r.id}`, author_role: "farmer", body: r.body, created_at: r.created_at }, ...thread.messages]
  }, [thread])

  const back = (
    <Link href={LIST_HREF} aria-label={s.backAria} className={cn(ICON_BTN_CLS, "-ml-2 shrink-0")}>
      <span aria-hidden="true" className="inline-flex"><ArrowLeft className="w-5 h-5" /></span>
    </Link>
  )

  if (outcome.status === "loading") {
    return (
      <div className={WRAP_CLS}>
        {back}
        <div className="space-y-3" role="status" aria-busy="true" aria-label={common.loading}>
          {[0, 1, 2].map(i => <div key={i} className="h-28 rounded-xl bg-muted animate-pulse motion-reduce:animate-none" />)}
        </div>
      </div>
    )
  }
  if (outcome.status === "setup") {
    return <div className={WRAP_CLS}>{back}<AgriEmptyState icon={Wrench} title={s.setupTitle} description={s.setupMsg} /></div>
  }
  if (outcome.status === "notFound") {
    return (
      <div className={WRAP_CLS}>
        {back}
        <AgriEmptyState icon={LifeBuoy} title={s.notFoundTitle} description={s.notFoundMsg} ctaLabel={s.notFoundCta} ctaHref={LIST_HREF} />
      </div>
    )
  }
  if (!thread) {
    return <div className={WRAP_CLS}>{back}<AgriLoadError onRetry={() => setAttempt(n => n + 1)} /></div>
  }

  const r = thread.request
  const finished = r.status === "resolved" || r.status === "closed"
  const hasDiagnostics = !!r.diagnostics && Object.keys(r.diagnostics).length > 0

  async function act(action: "close" | "reopen") {
    setBusy(true)
    setActionError(null)
    try {
      await changeRequest(id, action, mock)
      setConfirmClose(false)
      await reload().catch(() => setAttempt(n => n + 1))
    } catch (e) {
      // 그 사이 상태가 바뀌었을 수 있다 — 까닭을 보는 사람의 말로 알리고 최신 상태를 다시 받는다.
      // (서버 문구는 한국어뿐이라 그대로 내지 않는다. 코드로 사전에서 고른다.)
      setActionError(supportErrorText(e, s))
      setConfirmClose(false)
      void reload().catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  async function reply(body: string) {
    try {
      await sendReply(id, body, mock)
    } catch (e) {
      // 닫힌 요청에 답글(409) 등 — 최신 상태를 다시 받아 배지와 단추가 맞게 바뀌게 한다.
      // 다시 받으면 요청이 "닫힘"이 되어 답글 칸이 사라질 차례인데, 그러면 길게 쓴 글과 거절된 까닭이
      // 함께 없어진다. 칸을 남겨 둔다 — 글은 그대로 있고, '다시 열기'를 누른 뒤 그대로 보낼 수 있다.
      setKeepReplyBox(true)
      void reload().catch(() => {})
      throw new Error(supportErrorText(e, s))
    }
    setKeepReplyBox(false)
    // 보낸 글은 저장됐다. 다시 받기가 실패해도 답글 실패로 보이면 안 된다.
    await reload().catch(() => {})
  }

  return (
    <div className={WRAP_CLS}>
      <div className="space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          {back}
          <span className="font-mono text-sm text-muted-foreground tabular-nums">#{r.ticket_no}</span>
          <TicketStatusBadge status={r.status} size="md" />
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight break-words">{r.title}</h1>
        <p className="text-xs text-muted-foreground tabular-nums">
          {s.category[r.category] ?? r.category} · {fill(s.receivedAt, { time: threadTime(r.created_at) })}
        </p>
      </div>

      {mock && (
        <p role="note" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{s.mockNote}</p>
      )}
      {createdNo && createdNo === String(r.ticket_no) && (
        <p role="status" className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{fill(s.created, { no: r.ticket_no })}</p>
      )}

      <p role="status" className={cn(
        "text-sm",
        r.status === "waiting_user"
          ? "rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-foreground font-medium"
          : "text-muted-foreground",
      )}>
        {s.hint[r.status] ?? ""}
      </p>

      <MessageThread
        messages={messages}
        labels={{ aria: s.thread.aria, farmer: s.thread.me, operator: s.thread.operator, system: s.thread.system }}
        systemText={body => systemMessageText(body, s)}
        firstNote={hasDiagnostics && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden="true" className="inline-flex shrink-0 mt-0.5"><Paperclip className="w-3.5 h-3.5" /></span>
            {s.thread.diagAttached}
          </p>
        )}
      />

      {showReplyBox(finished, keepReplyBox) && (
        <ReplyBox onSend={reply}
          labels={{
            label: s.reply.label, placeholder: s.reply.placeholder, send: s.reply.send, sending: s.reply.sending,
            tooLong: s.form.tooLong, failed: s.form.failed,
          }} />
      )}

      {actionError && <p role="alert" className="text-sm text-red-600 dark:text-red-400 break-words">{actionError}</p>}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end sm:items-center">
        {!finished ? (
          <Button variant="outline" onClick={() => setConfirmClose(true)} disabled={busy} className="min-h-[44px] w-full sm:w-auto border-border">
            {s.close.button}
          </Button>
        ) : r.can_reopen ? (
          <Button variant="outline" onClick={() => void act("reopen")} disabled={busy} className="min-h-[44px] w-full sm:w-auto border-border">
            {s.reopen.button}
          </Button>
        ) : (
          <>
            <p className="text-sm text-muted-foreground sm:mr-auto">{s.reopen.expired}</p>
            <Button asChild variant="outline" className="min-h-[44px] w-full sm:w-auto border-border shrink-0">
              <Link href={`${LIST_HREF}?new=1&farm=${encodeURIComponent(r.farm_id)}`}>{s.newRequest}</Link>
            </Button>
          </>
        )}
      </div>

      <Dialog open={confirmClose} onOpenChange={open => { if (!busy) setConfirmClose(open) }}>
        <DialogContent className={DIALOG_CLS}>
          <DialogHeader>
            <DialogTitle>{s.close.title}</DialogTitle>
            <DialogDescription>{s.close.body}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmClose(false)} disabled={busy} className="min-h-[44px] border-border">{s.form.cancel}</Button>
            <Button onClick={() => void act("close")} disabled={busy} className="min-h-[44px] bg-brand hover:bg-brand-hover text-white">{s.close.confirm}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
