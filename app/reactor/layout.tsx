import type { Metadata } from "next"
import type { ReactNode } from "react"
import { ReactorSessionProvider } from "@/lib/reactor/ui/session"
import { ReactorShell } from "@/components/reactor/shell"

/*
 * /reactor — 전구체 공침반응기 모니터링 구역.
 * MRV 처럼 조직 단위·초대 기반이고(같은 조직 장부를 쓴다), 대시보드 사이드바 대신 자체 내비를 둔다.
 */
export const metadata: Metadata = {
  title: "공침반응기 모니터링",
  description: "전구체 공침반응기의 pH·온도·교반·투입량을 실시간으로 보고, 이상을 감지해 기록합니다.",
  robots: { index: false, follow: false },
}

export default function ReactorLayout({ children }: { children: ReactNode }) {
  return (
    <ReactorSessionProvider>
      <ReactorShell>{children}</ReactorShell>
    </ReactorSessionProvider>
  )
}
