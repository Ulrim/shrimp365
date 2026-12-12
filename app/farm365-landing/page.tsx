import type { Metadata } from "next"
import { Farm365Landing } from "@/components/landing/farm365/farm365-landing"
import { BRANDS } from "@/lib/brand"
import { currentBrand } from "@/lib/brand-server"

// Farm365 랜딩 — 미들웨어가 Farm365 도메인의 '/' 를 이 경로로 rewrite 한다(lib/brand.ts FARM_LANDING_PATH).
// Farm365 도메인에서 이 주소를 직접 열면 '/' 로 308. canonical·OG 는 루트 레이아웃이 브랜드로 정한다.
// 설계서 docs/plans/farm365-domain.md 7장.
const TITLE = "Farm365 | 스마트팜 관리 — 양액·노지 재해위험·수요 예측"
const DESCRIPTION =
  "Farm365는 베드별 양액(EC·pH·양액 온도·DO·유량) 관리, 노지 1·3시간 재해위험 판단과 조치 권고, 발주 기록으로 보는 4주 수요 예측, 작업 일보·업무 배정을 한 화면에 모은 스마트팜 관리 서비스입니다."

// Shrimp365 도메인에서 이 내부 주소를 직접 열면 색인하지 않고 canonical 을 Farm365 로 —
// 같은 내용이 두 도메인에 색인되지 않게.
export async function generateMetadata(): Promise<Metadata> {
  const onFarm = (await currentBrand()) === "farm365"
  return {
    // absolute — 루트 레이아웃의 title.template("%s | Shrimp365" 등)이 덧붙지 않게
    title: { absolute: TITLE },
    description: DESCRIPTION,
    robots: onFarm ? { index: true, follow: true } : { index: false, follow: false },
    ...(onFarm ? {} : { alternates: { canonical: BRANDS.farm365.origin } }),
  }
}

export default function Farm365LandingPage() {
  return <Farm365Landing />
}
