"use client"

// 대화 — 좌우로 가르지 않고 왼쪽 정렬 한 줄로 쌓는다(좁은 화면에서 긴 글이 좁아지지 않게).
// 누가 썼는지는 이름표로 가른다. 글은 텍스트로만 그린다(HTML 로 풀지 않는다).
// 문구를 밖에서 받으므로 운영자 화면도 같은 것을 쓸 수 있다.
import { useEffect, useRef, type ReactNode } from "react"
import { Headset, StickyNote, User } from "lucide-react"
import { cn } from "@/lib/utils"
import { threadTime, type SupportMessage } from "./support-api"

export interface MessageThreadLabels {
  aria: string
  /** 농가가 쓴 글의 이름표 — 농가 화면에서는 "나". */
  farmer: string
  operator: string
  /** 상태가 바뀐 기록 앞에 읽어 주는 말(화면에는 보이지 않는다). */
  system: string
  /** 운영자 내부 메모 이름표. 농가 화면에는 내부 메모가 오지 않는다. */
  internal?: string
}

interface MessageThreadProps {
  messages: readonly SupportMessage[]
  labels: MessageThreadLabels
  /** 상태 기록(author_role = system)의 글 — 서버는 코드를 저장하므로 보는 사람의 말로 풀어 넘긴다. */
  systemText: (body: string) => string
  /** 첫 글(요청 본문) 아래에 붙이는 한 줄 — 진단 첨부 안내 등. */
  firstNote?: ReactNode
  className?: string
}

export function MessageThread({ messages, labels, systemText, firstNote, className }: MessageThreadProps) {
  const endRef = useRef<HTMLLIElement>(null)
  const seen = useRef(messages.length)

  // 새 글이 왔을 때만 끝으로 간다 — 처음 열 때는 제목부터 읽게 둔다.
  useEffect(() => {
    if (messages.length > seen.current) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      endRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" })
    }
    seen.current = messages.length
  }, [messages.length])

  return (
    <ol aria-label={labels.aria} className={cn("space-y-3", className)}>
      {messages.map((m, i) => {
        if (m.author_role === "system") {
          return (
            <li key={m.id} className="text-center text-xs text-muted-foreground break-words px-2">
              <span className="sr-only">{labels.system}: </span>
              {systemText(m.body)} · <time dateTime={m.created_at} className="tabular-nums">{threadTime(m.created_at)}</time>
            </li>
          )
        }
        const operator = m.author_role === "operator"
        const internal = m.internal === true
        const Icon = internal ? StickyNote : operator ? Headset : User
        return (
          <li key={m.id} className={cn(
            "rounded-xl border p-3 min-w-0",
            internal ? "border-dashed border-border bg-muted/50"
              : operator ? "border-brand-a25 bg-brand-a10" : "border-border bg-card",
          )}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className={cn("flex items-center gap-1.5 text-xs font-medium min-w-0", operator && !internal ? "text-brand-fg" : "text-muted-foreground")}>
                <span aria-hidden="true" className="inline-flex shrink-0"><Icon className="w-3.5 h-3.5" /></span>
                <span className="truncate">
                  {operator ? labels.operator : labels.farmer}{internal && labels.internal ? ` · ${labels.internal}` : ""}
                </span>
              </p>
              <time dateTime={m.created_at} className="text-xs text-muted-foreground tabular-nums shrink-0">{threadTime(m.created_at)}</time>
            </div>
            <p className="text-sm text-foreground whitespace-pre-wrap break-words">{m.body}</p>
            {i === 0 && firstNote}
          </li>
        )
      })}
      <li ref={endRef} aria-hidden="true" className="h-0" />
    </ol>
  )
}
