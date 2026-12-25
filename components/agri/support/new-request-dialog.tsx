"use client"

// 새 A/S 요청 — 칸 순서는 농가가 생각하는 순서다: 무슨 일인지 → 자세히 → 연락처.
// 진단(지금의 연동 상태)은 서버가 붙인다. 끄는 스위치는 두지 않는다 — 진단 없이는 원격으로 원인을 못 찾는다.
// 보내기에 실패해도 쓴 글은 지우지 않는다.
import { useRef, useState, type KeyboardEvent } from "react"
import { Check, Paperclip } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { useAgriT } from "@/lib/i18n-context"
import { CTA_CLS, DIALOG_CLS, FIELD_ERROR_CLS, INPUT_CLS, LABEL_CLS, fill } from "@/components/agri/farms/form-styles"
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS, createRequest, supportErrorText, type TicketCategory } from "./support-api"

interface NewRequestDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  farmId: string
  /** 연동 상태 화면에서 넘어오면 "값이 안 들어와요"가 골라져 있다. */
  initialCategory?: TicketCategory | null
  mock: boolean
  onCreated: (created: { id: string; ticket_no: number }) => void
}

/** 쓰던 글 — 대화창 밖(부모)에 둔다. */
interface Draft { category: TicketCategory | null; title: string; body: string; contact: string }
const EMPTY_DRAFT: Draft = { category: null, title: "", body: "", contact: "" }

export function NewRequestDialog({ open, onOpenChange, farmId, initialCategory, mock, onCreated }: NewRequestDialogProps) {
  const { support: s } = useAgriT()
  // 대화창은 닫히면 안쪽이 통째로 내려간다. 휴대폰에서 바깥을 잘못 건드리거나 Esc·X 로 닫혀도
  // 길게 쓴 글이 사라지지 않게 글은 여기서 들고 있다. 농장을 바꾸면 그 농장 글이 아니므로 버린다.
  const [saved, setSaved] = useState<{ farmId: string; draft: Draft } | null>(null)
  const draft = saved?.farmId === farmId ? saved.draft : EMPTY_DRAFT
  const setDraft = (patch: Partial<Draft>) =>
    setSaved(prev => ({ farmId, draft: { ...(prev?.farmId === farmId ? prev.draft : EMPTY_DRAFT), ...patch } }))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(DIALOG_CLS, "sm:max-w-lg max-h-[85dvh] overflow-y-auto")}>
        <DialogHeader>
          <DialogTitle>{s.form.dialogTitle}</DialogTitle>
          <DialogDescription className="sr-only">{s.subtitle}</DialogDescription>
        </DialogHeader>
        {/* 바깥을 건드리거나 Esc·X 로 닫혔다 다시 열어도 쓰던 글이 남는다. 보냈거나 '취소'를 눌렀을 때만 비운다. */}
        {open && <FormBody farmId={farmId} mock={mock}
          draft={{ ...draft, category: draft.category ?? initialCategory ?? null }} onDraft={setDraft}
          onCancel={() => { setSaved(null); onOpenChange(false) }} onCreated={c => { setSaved(null); onCreated(c) }} />}
      </DialogContent>
    </Dialog>
  )
}

type Field = "category" | "title" | "body" | "contact"

function FormBody({ farmId, mock, draft, onDraft, onCancel, onCreated }: {
  farmId: string
  mock: boolean
  draft: Draft
  onDraft: (patch: Partial<Draft>) => void
  onCancel: () => void
  onCreated: (created: { id: string; ticket_no: number }) => void
}) {
  const { support: s } = useAgriT()
  const f = s.form
  const { category, title, body, contact } = draft
  const setCategory = (v: TicketCategory) => onDraft({ category: v })
  const setTitle = (v: string) => onDraft({ title: v })
  const setBody = (v: string) => onDraft({ body: v })
  const setContact = (v: string) => onDraft({ contact: v })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const radios = useRef<(HTMLButtonElement | null)[]>([])
  const titleRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const contactRef = useRef<HTMLInputElement>(null)

  const clear = (field: Field) => { setErrors(prev => ({ ...prev, [field]: undefined })); setFormError(null) }
  const tooLong = (max: number) => fill(f.tooLong, { max: max.toLocaleString() })

  function pick(index: number, focus: boolean) {
    const n = SUPPORT_CATEGORIES.length
    const i = ((index % n) + n) % n
    setCategory(SUPPORT_CATEGORIES[i])
    clear("category")
    if (focus) radios.current[i]?.focus()
  }

  // 고르는 단추 묶음은 화살표 키로 옮긴다(Tab 은 묶음을 한 번에 지나간다).
  function onRadioKey(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); pick(index + 1, true) }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); pick(index - 1, true) }
    else if (e.key === "Home") { e.preventDefault(); pick(0, true) }
    else if (e.key === "End") { e.preventDefault(); pick(SUPPORT_CATEGORIES.length - 1, true) }
  }

  async function submit() {
    const next: Partial<Record<Field, string>> = {}
    if (!category) next.category = f.required
    if (!title.trim()) next.title = f.required
    else if (title.trim().length > SUPPORT_LIMITS.title) next.title = tooLong(SUPPORT_LIMITS.title)
    if (!body.trim()) next.body = f.required
    else if (body.trim().length > SUPPORT_LIMITS.body) next.body = tooLong(SUPPORT_LIMITS.body)
    if (contact.trim().length > SUPPORT_LIMITS.contact) next.contact = tooLong(SUPPORT_LIMITS.contact)
    setErrors(next)
    if (!category || next.category || next.title || next.body || next.contact) {
      // 틀린 첫 칸으로 데려간다.
      if (next.category) radios.current[0]?.focus()
      else if (next.title) titleRef.current?.focus()
      else if (next.body) bodyRef.current?.focus()
      else contactRef.current?.focus()
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      onCreated(await createRequest({ farm_id: farmId, category, title, body, contact }, mock))
    } catch (e) {
      // 서버 문구(한국어)를 그대로 내지 않는다 — 코드로 사전에서 고른다.
      setFormError(supportErrorText(e, s))
      setBusy(false)
    }
  }

  const titleLen = title.trim().length
  const focusable = category ? SUPPORT_CATEGORIES.indexOf(category) : 0

  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }} noValidate className="space-y-4 min-w-0">
      <div className="space-y-2">
        <p id="sr-category-label" className={LABEL_CLS}>{f.category}</p>
        <div role="radiogroup" aria-labelledby="sr-category-label" aria-required="true"
          aria-invalid={errors.category ? true : undefined} aria-describedby={errors.category ? "sr-category-err" : undefined}
          className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {SUPPORT_CATEGORIES.map((c, i) => {
            const on = category === c
            return (
              <button key={c} type="button" role="radio" aria-checked={on} tabIndex={i === focusable ? 0 : -1}
                ref={el => { radios.current[i] = el }}
                onClick={() => pick(i, false)} onKeyDown={e => onRadioKey(e, i)}
                className={cn(
                  "min-h-[44px] rounded-lg border px-3 py-2 text-sm text-left flex items-center gap-1.5 transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-a50",
                  on ? "border-brand bg-brand-a10 text-brand-fg font-medium" : "border-border bg-muted text-foreground hover:bg-accent",
                )}>
                {on && <span aria-hidden="true" className="inline-flex shrink-0"><Check className="w-4 h-4" /></span>}
                <span className="min-w-0 break-words">{s.category[c]}</span>
              </button>
            )
          })}
        </div>
        {errors.category && <p id="sr-category-err" role="alert" className={FIELD_ERROR_CLS}>{errors.category}</p>}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sr-title" className={LABEL_CLS}>{f.title}</Label>
        <Input id="sr-title" ref={titleRef} value={title} placeholder={f.titlePlaceholder} required
          onChange={e => { setTitle(e.target.value); clear("title") }}
          aria-invalid={errors.title ? true : undefined} aria-describedby={errors.title ? "sr-title-err sr-title-count" : "sr-title-count"}
          className={cn(INPUT_CLS, "min-h-[44px] text-base sm:text-sm")} />
        <div className="flex items-start justify-between gap-2">
          <p id="sr-title-err" role={errors.title ? "alert" : undefined} className={FIELD_ERROR_CLS}>{errors.title ?? ""}</p>
          <p id="sr-title-count" className={cn("text-xs tabular-nums shrink-0", titleLen > SUPPORT_LIMITS.title ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
            {titleLen} / {SUPPORT_LIMITS.title}
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sr-body" className={LABEL_CLS}>{f.body}</Label>
        <Textarea id="sr-body" ref={bodyRef} rows={5} value={body} required
          onChange={e => { setBody(e.target.value); clear("body") }}
          aria-invalid={errors.body ? true : undefined} aria-describedby={errors.body ? "sr-body-err sr-body-help" : "sr-body-help"}
          className={cn(INPUT_CLS, "text-base sm:text-sm")} />
        <p id="sr-body-help" className="text-xs text-muted-foreground">{f.bodyHelp}</p>
        {errors.body && <p id="sr-body-err" role="alert" className={FIELD_ERROR_CLS}>{errors.body}</p>}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sr-contact" className={LABEL_CLS}>{f.contact}</Label>
        <Input id="sr-contact" ref={contactRef} value={contact} autoComplete="tel"
          onChange={e => { setContact(e.target.value); clear("contact") }}
          aria-invalid={errors.contact ? true : undefined} aria-describedby={errors.contact ? "sr-contact-err sr-contact-help" : "sr-contact-help"}
          className={cn(INPUT_CLS, "min-h-[44px] text-base sm:text-sm")} />
        <p id="sr-contact-help" className="text-xs text-muted-foreground">{f.contactHelp}</p>
        {errors.contact && <p id="sr-contact-err" role="alert" className={FIELD_ERROR_CLS}>{errors.contact}</p>}
      </div>

      <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground flex items-start gap-2">
        <span aria-hidden="true" className="inline-flex shrink-0 mt-0.5"><Paperclip className="w-3.5 h-3.5" /></span>
        <span className="min-w-0">{f.diagNote}</span>
      </p>

      {formError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 break-words">
          {formError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy} className="min-h-[44px] w-full sm:w-auto border-border">{f.cancel}</Button>
        <Button type="submit" disabled={busy} className={cn(CTA_CLS, "min-h-[44px] w-full sm:w-auto px-6")}>{busy ? f.submitting : f.submit}</Button>
      </div>
    </form>
  )
}
