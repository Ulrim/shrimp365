"use client"

// "기기를 연결하면 측정값이 자동으로 들어옵니다" 안내 카드 — 기기가 하나도 없는 계정의
// 홈·대시보드에 뜬다(상용화 점검표 B1). 가입과 농장 등록을 마쳐도 장비를 연결하라는 안내가
// 어디에도 없어, 연결 메뉴를 찾지 못하고 손으로만 쓰다 떠나는 일이 있었다.
//
// 손으로만 기록하는 농가도 있다 — 그 사람에게 매번 같은 카드를 보이면 귀찮기만 하다.
// X 로 닫으면 **이 브라우저에** 기억하고 다시 띄우지 않는다. 기기를 연결하면 부르는 쪽이
// 아예 그리지 않는다(show 조건).
import { useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { Link2, X } from "lucide-react"

/** 닫았다는 표시. 양식장·스마트팜을 따로 기억한다(한쪽만 손으로 쓰는 혼합 계정). */
const KEY = (mode: "shrimp" | "agriculture") => `shrimp365:pair-guide-dismissed:${mode}`

// localStorage 는 사생활 보호 모드·저장 차단 설정에서 접근만 해도 던진다 — 읽기·쓰기를 모두 감싼다.
function readDismissed(mode: "shrimp" | "agriculture"): boolean {
  try { return window.localStorage.getItem(KEY(mode)) === "1" } catch { return false }
}
function writeDismissed(mode: "shrimp" | "agriculture") {
  try { window.localStorage.setItem(KEY(mode), "1") } catch { /* 기억은 못 해도 이번 화면에서는 닫힌다 */ }
}

function subscribeStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange)
  return () => window.removeEventListener("storage", onChange)
}

export interface ConnectDeviceCardLabels {
  cardTitle: string
  cardBody: string
  codeHint: string
  button: string
  dismissAria: string
}

export function ConnectDeviceCard({ mode, href, labels, className }: {
  mode: "shrimp" | "agriculture"
  /** 연결창까지 한 번에 가는 딥링크(/farms?pair=… · /daumlabs/farms?pair=…). */
  href: string
  labels: ConnectDeviceCardLabels
  className?: string
}) {
  // 닫았는지는 localStorage 가 들고 있다. 서버 렌더와 첫 클라이언트 렌더에서는 "닫힘"으로 읽어
  // 그리지 않는다 — 닫아 둔 사람에게 카드가 깜빡 떴다 사라지면 안 되고, 두 렌더가 같아야 한다.
  // 다른 탭에서 닫으면 storage 이벤트로 이 탭도 따라 닫힌다.
  const stored = useSyncExternalStore(subscribeStorage, () => readDismissed(mode), () => true)
  const [closedNow, setClosedNow] = useState(false)
  const visible = !stored && !closedNow
  if (!visible) return null

  return (
    <section
      aria-label={labels.cardTitle}
      className={`relative rounded-2xl border border-brand-a30 bg-brand-a4 p-4 shadow-sm ${className ?? ""}`}
    >
      <button
        type="button"
        onClick={() => { writeDismissed(mode); setClosedNow(true) }}
        aria-label={labels.dismissAria}
        title={labels.dismissAria}
        className="absolute top-1 right-1 w-11 h-11 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
      {/* 닫기 버튼 자리만큼 제목 줄 오른쪽을 비운다 — 아래 버튼은 카드 폭을 다 쓴다. */}
      <div className="flex items-start gap-3 pr-9">
        <div className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0" aria-hidden="true">
          <Link2 className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{labels.cardTitle}</p>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{labels.cardBody}</p>
        </div>
      </div>
      <Link
        href={href}
        className="mt-3 flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors px-4"
      >
        <Link2 className="w-4 h-4" aria-hidden="true" />
        {labels.button}
      </Link>
      <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">{labels.codeHint}</p>
    </section>
  )
}
