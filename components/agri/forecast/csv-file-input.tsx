"use client"

// CSV 파일 고르기 — 발주 가져오기와 지표 올리기가 함께 쓴다.
//
// 파일을 브라우저에서 읽어(lib/agri-orders.ts parseCsv) 머리글과 행으로 나눠 넘긴다. 서버에는
// 열을 맞춘 행 목록만 보낸다 — 파일 자체는 올리지 않는다. 행 수 상한도 여기서 먼저 막는다.
import { useId, useRef, useState } from "react"
import { FileUp } from "lucide-react"
import { parseCsv } from "@/lib/agri-orders"

export interface CsvTable {
  fileName: string
  header: string[]
  rows: string[][]
}

interface Props {
  label: string
  help: string
  maxRows: number
  messages: { parseFailed: string; tooManyRows: string; emptyFile: string }
  onLoaded: (table: CsvTable) => void
  disabled?: boolean
}

/** 파일 크기 상한 — 5천 행이면 수 MB 를 넘지 않는다. 엉뚱한 큰 파일을 읽느라 화면이 멈추지 않게. */
const MAX_BYTES = 8_000_000

export function CsvFileInput({ label, help, maxRows, messages, onLoaded, disabled }: Props) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)

  async function handle(file: File | undefined) {
    setError(null)
    if (!file) return
    setName(file.name)
    if (file.size > MAX_BYTES) { setError(messages.tooManyRows.replace("{{max}}", String(maxRows))); return }
    let text: string
    try {
      text = await file.text()
    } catch {
      setError(messages.parseFailed)
      return
    }
    // 엑셀 원본(.xlsx)은 압축 파일이라 첫 글자가 'PK' 다 — CSV 로 저장하라고 알린다.
    if (text.startsWith("PK")) { setError(messages.parseFailed); return }
    const table = parseCsv(text)
    if (table.length < 2) { setError(messages.emptyFile); return }
    const [header, ...rows] = table
    if (rows.length > maxRows) { setError(messages.tooManyRows.replace("{{max}}", String(maxRows))); return }
    const width = header.length
    onLoaded({
      fileName: file.name,
      header: header.map((h, i) => h.trim() || `#${i + 1}`),
      rows: rows.map(r => (r.length >= width ? r : [...r, ...Array(width - r.length).fill("")])),
    })
    if (ref.current) ref.current.value = ""
  }

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className={`flex items-center justify-center gap-2 min-h-[44px] px-4 py-3 rounded-xl border-2 border-dashed border-border bg-muted/40 text-sm font-medium text-foreground transition-colors duration-200 ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer hover:border-brand-a50 hover:bg-brand-a5"}`}
      >
        <FileUp className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{name ?? label}</span>
      </label>
      <input
        ref={ref}
        id={id}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="sr-only"
        disabled={disabled}
        onChange={e => { void handle(e.target.files?.[0]) }}
      />
      <p className="text-xs text-muted-foreground">{help}</p>
      {error && <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}

/** 머리글 몇 줄을 그대로 보여 주는 작은 표 — 열을 고를 때 무엇이 어느 열인지 보이게. */
export function CsvSample({ table, title, maxRows = 3 }: { table: CsvTable; title: string; maxRows?: number }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <div className="relative overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead className="bg-muted/60">
            <tr>{table.header.map((h, i) => <th key={i} scope="col" className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.slice(0, maxRows).map((r, i) => (
              <tr key={i} className="border-t border-border">
                {table.header.map((_, j) => <td key={j} className="px-2 py-1.5 whitespace-nowrap text-muted-foreground">{r[j]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
