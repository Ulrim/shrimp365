import { AdminSupportTicketView } from "@/components/admin/support/support-ticket-view"

// A/S 요청 한 건 — 화면 권한은 관리자 레이아웃이 `support` 키로 판정한다
// (lib/admin-access.ts 의 adminPageOf 가 하위 주소를 부모 화면으로 본다).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <AdminSupportTicketView id={id} />
}
