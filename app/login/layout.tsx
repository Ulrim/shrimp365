import type { Metadata } from "next"

import { BRANDS } from "@/lib/brand"
import { currentBrand } from "@/lib/brand-server"

export async function generateMetadata(): Promise<Metadata> {
  if ((await currentBrand()) === "farm365") {
    return {
      title: "로그인",
      description: "Farm365에 로그인하여 농장을 관리하세요.",
      alternates: { canonical: `${BRANDS.farm365.origin}/login` },
    }
  }
  return {
    title: "로그인",
    description: "Shrimp365에 로그인하여 양식장을 관리하세요.",
    alternates: { canonical: "https://www.shrimp365.kr/login" },
  }
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children
}
