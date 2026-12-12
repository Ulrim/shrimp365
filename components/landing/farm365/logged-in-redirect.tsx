"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { BRANDS } from "@/lib/brand"

/**
 * 로그인한 사람이 Farm365 랜딩에 오면 농장 홈으로 보낸다 — Shrimp365 랜딩(landing-page.tsx)이
 * '/home' 으로 보내는 것과 같은 동작. 랜딩 본문은 서버 컴포넌트로 두려고 이것만 따로 뺐다.
 * 아무것도 그리지 않는다.
 */
export function LoggedInRedirect() {
  const { user } = useAuth()
  const router = useRouter()
  useEffect(() => {
    if (user) router.replace(BRANDS.farm365.home)
  }, [user, router])
  return null
}
