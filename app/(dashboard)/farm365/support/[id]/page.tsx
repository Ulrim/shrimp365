import { SupportDetailView } from "@/components/agri/support/support-detail-view"

// 요청 한 건 — 내 요청인지는 API 가 확인한다(남의 요청은 "없다"고 답한다).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <SupportDetailView id={id} />
}
