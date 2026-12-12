import type { Metadata } from "next"

import { BRANDS } from "@/lib/brand"
import { currentBrand } from "@/lib/brand-server"

export async function generateMetadata(): Promise<Metadata> {
  if ((await currentBrand()) === "farm365") {
    const url = `${BRANDS.farm365.origin}/signup`
    return {
      title: "회원가입",
      description: "Farm365에 가입하고 양액 관리·재해위험 판단·수요 예측을 시작하세요.",
      alternates: { canonical: url },
      openGraph: {
        url, siteName: "Farm365", title: "회원가입", description: "Farm365에 가입하고 스마트팜 관리를 시작하세요.",
        images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Farm365 — 스마트팜 관리" }],
      },
    }
  }
  return {
    title: "회원가입",
    description: "Shrimp365에 가입하고 AI 기반 새우 양식 관리를 시작하세요. 무료로 시작 가능합니다.",
    alternates: { canonical: "https://www.shrimp365.kr/signup" },
    openGraph: {
      url: "https://www.shrimp365.kr/signup",
      title: "회원가입",
      description: "Shrimp365에 가입하고 AI 기반 새우 양식 관리를 시작하세요.",
    },
  }
}

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children
}
