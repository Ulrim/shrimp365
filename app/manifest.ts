import { MetadataRoute } from "next"

import { currentBrand } from "@/lib/brand-server"

// 도메인마다 앱 이름·첫 화면·테마색이 다르다(설계서 docs/plans/farm365-domain.md 5장).
// 아이콘은 Farm365 전용 그림이 나올 때까지 같은 물방울 아이콘을 쓴다.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const shrimp = shrimpManifest()
  if ((await currentBrand()) !== "farm365") return shrimp
  return {
    ...shrimp,
    // id 를 따로 두어 두 도메인에서 설치한 앱이 서로 다른 앱으로 잡히게 한다.
    id: "/farm365/home",
    name: "Farm365 — 스마트팜 관리",
    short_name: "Farm365",
    description: "양액 관리·노지 재해위험 AI·수요 예측을 한 화면에서.",
    start_url: "/farm365/home",
    theme_color: "#15803D",
  }
}

function shrimpManifest(): MetadataRoute.Manifest {
  return {
    name: "Shrimp365 — AI 새우 양식 관리",
    short_name: "Shrimp365",
    description:
      "AI 기반 새우 양식 수질 모니터링·양식 일지·질병 진단 통합 플랫폼. 완전 무료.",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1E40AF",
    orientation: "portrait",
    lang: "ko",
    categories: ["business", "productivity", "utilities"],
    icons: [
      { src: "/favicon.ico", sizes: "16x16 32x32 48x48 64x64", type: "image/x-icon" },
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // maskable — 안드로이드가 원형·물방울 등으로 잘라내므로 여백을 둔 별도 이미지.
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }
}
