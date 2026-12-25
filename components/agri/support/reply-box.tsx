"use client"

// 답글 입력 — 보내기에 실패해도 쓴 글을 지우지 않는다. 문구를 밖에서 받으므로 운영자 화면도 쓴다.
import { useId, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { CTA_CLS, FIELD_ERROR_CLS, INPUT_CLS, LABEL_CLS, fill } from "@/components/agri/farms/form-styles"
import { SUPPORT_LIMITS } from "./support-api"

export interface ReplyBoxLabels {
  label: string
  placeholder: string
  send: string
  sending: string
  /** `{{max}}` */
  tooLong: string
  failed: string
}

interface ReplyBoxProps {
  /** 실패하면 던진다. 던진 Error 의 message 가 있으면 그것을, 없으면 labels.failed 를 보인다. */
  onSend: (body: string) => Promise<void>
  labels: ReplyBoxLabels
  /** 보내기 단추 왼쪽에 놓을 것(운영자의 '내부 메모' 선택 등). */
  extra?: ReactNode
  /** 단추 색 — 농가 화면은 brand, 운영자 화면은 중립색을 넘긴다. */
  buttonClassName?: string
  className?: string
}

export function ReplyBox({ onSend, labels, extra, buttonClassName, className }: ReplyBoxProps) {
  const id = useId()
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tooLong = text.trim().length > SUPPORT_LIMITS.body
  const shownError = tooLong ? fill(labels.tooLong, { max: SUPPORT_LIMITS.body.toLocaleString() }) : error

  async function submit() {
    const body = text.trim()
    if (!body || tooLong || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSend(body)
      setText("")
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : labels.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }} noValidate className={cn("space-y-2", className)}>
      <Label htmlFor={id} className={LABEL_CLS}>{labels.label}</Label>
      <Textarea id={id} rows={3} value={text} placeholder={labels.placeholder}
        onChange={e => { setText(e.target.value); setError(null) }}
        aria-invalid={shownError ? true : undefined} aria-describedby={shownError ? `${id}-err` : undefined}
        className={cn(INPUT_CLS, "text-base sm:text-sm")} />
      {shownError && <p id={`${id}-err`} role="alert" className={FIELD_ERROR_CLS}>{shownError}</p>}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        {extra}
        <Button type="submit" disabled={busy || !text.trim() || tooLong}
          className={cn("min-h-[44px] w-full sm:w-auto px-6", buttonClassName ?? CTA_CLS)}>
          {busy ? labels.sending : labels.send}
        </Button>
      </div>
    </form>
  )
}
