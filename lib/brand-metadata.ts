import type { Metadata } from "next"

import { BRANDS } from "@/lib/brand"

// Farm365 도메인의 기본 메타데이터. Shrimp365 쪽은 app/layout.tsx 의 기존 객체를 그대로 쓴다.
// 문구는 실제로 있는 기능만 적는다(설계서 7-2 "쓰지 않는 것").
const FARM = BRANDS.farm365.origin

export const FARM_TITLE = "Farm365 | 스마트팜 관리 — 양액·노지 재해위험·수요 예측"
export const FARM_DESCRIPTION =
  "수경재배 양액(EC·pH·양액온도) 관리, 노지 재해위험 AI 판단과 조치 권고, 발주 기록으로 보는 4주 수요 예측까지. 스마트팜 운영을 한 화면에서."

export const FARM_METADATA: Metadata = {
  metadataBase: new URL(FARM),
  title: { default: FARM_TITLE, template: "%s | Farm365" },
  description: FARM_DESCRIPTION,
  keywords: [
    "스마트팜", "스마트팜 관리", "수경재배", "양액 관리", "EC pH", "양액 모니터링",
    "노지 재해", "서리 경보", "작물 재해위험", "수요 예측", "농산물 발주 관리",
    "Farm365", "팜365", "컬리버",
  ],
  authors: [{ name: "CULIVER INC.", url: FARM }],
  creator: "CULIVER INC.",
  publisher: "CULIVER INC.",
  category: "Business Software",
  applicationName: "Farm365",
  openGraph: {
    type: "website",
    locale: "ko_KR",
    url: FARM,
    siteName: "Farm365",
    title: "Farm365 | 스마트팜 관리",
    description: "양액 관리·노지 재해위험 AI·수요 예측을 한 화면에서.",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Farm365 — 스마트팜 관리" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Farm365 | 스마트팜 관리",
    description: "양액 관리·노지 재해위험 AI·수요 예측을 한 화면에서.",
    images: ["/opengraph-image"],
  },
  // 언어판이 아직 한국어뿐이라 hreflang 은 내지 않는다.
  alternates: { canonical: FARM },
  robots: { index: true, follow: true },
  // 검색엔진 소유 확인 코드는 도메인을 산 뒤 사람이 받아 넣는다(설계서 10장).
}

export function farmJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${FARM}/#organization`,
        name: "CULIVER INC.",
        alternateName: "컬리버",
        url: FARM,
        contactPoint: { "@type": "ContactPoint", email: "contact@culiver.ai", contactType: "customer service", availableLanguage: ["Korean"] },
      },
      {
        "@type": "WebSite",
        "@id": `${FARM}/#website`,
        url: FARM,
        name: "Farm365",
        description: FARM_DESCRIPTION,
        publisher: { "@id": `${FARM}/#organization` },
        inLanguage: ["ko-KR"],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${FARM}/#app`,
        name: "Farm365",
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Smart Farm Management Software",
        operatingSystem: "Web, iOS, Android",
        description: FARM_DESCRIPTION,
        url: FARM,
        author: { "@id": `${FARM}/#organization` },
        inLanguage: ["ko-KR"],
      },
    ],
  }
}
