"use client"

import { createContext, useContext, useState, useEffect, ReactNode } from "react"
import { User as SupabaseUser, Session } from "@supabase/supabase-js"
import { supabase } from "@/lib/supabase"
import { isTestAccount } from "@/lib/mock-data"
import type { UiMode } from "@/lib/agri-route"
import { brandFromHost, returnOrigin } from "@/lib/brand"
import { authErrorCode, type AuthErrorCode } from "@/lib/auth-errors"

// Base URL for auth email links. Falls back to the current origin so signup /
// verification / password-reset links never become "undefined/..." if the env
// var is missing on the deploy target.
/** 메일 링크·소셜 로그인이 돌아올 주소. Farm365 도메인에서 가입하면 Farm365 로 돌아온다
 *  (lib/brand.ts returnOrigin). 전에는 NEXT_PUBLIC_SITE_URL 을 먼저 써서 언제나 shrimp365.kr 이었다.
 *  허용 목록 밖의 오리진(미리보기 등)은 전과 같이 NEXT_PUBLIC_SITE_URL, 없으면 현재 오리진. */
function siteUrl(): string {
  if (typeof window === "undefined") return process.env.NEXT_PUBLIC_SITE_URL || "https://www.shrimp365.kr"
  if (brandFromHost(window.location.host) === "farm365") return returnOrigin(window.location.origin)
  return process.env.NEXT_PUBLIC_SITE_URL || window.location.origin
}

interface AppUser {
  id: string
  email: string
  name: string
  role: string
  plan: "free" | "basic" | "pro" | "enterprise"
  /** 계정 기본 화면 모드(profiles.ui_mode). 로그인 뒤 /home 착지와 전환 스위치의
   *  저장값에만 쓰인다 — 지금 보고 있는 화면은 URL 이 정한다(설계서 mode-split 2장). */
  ui_mode: UiMode
}

type Profile = Pick<AppUser, "name" | "role" | "plan" | "ui_mode">

/** 인증 동작의 결과. `error` 는 한국어 문구(예전 그대로 — 기존 호출부 호환)이고,
 *  `code` 는 화면이 현재 언어 문구를 고를 때 쓴다(lib/auth-errors.ts 의 authErrorText). */
type AuthResult = { success: boolean; error?: string; code?: AuthErrorCode }

interface AuthContextType {
  user: AppUser | null
  session: Session | null
  loading: boolean
  /** profiles 조회가 끝났는가(성공·실패 모두 true, 로그아웃 시 false).
   *  `loading=false` 직후의 user.role 은 프로필 도착 전 임시값("farmer")이다 —
   *  role 로 화면을 막거나 돌려보내는 곳(관리자 콘솔 가드)은 이 값을 기다린다. */
  profileReady: boolean
  login: (email: string, password: string) => Promise<AuthResult>
  signInWithProvider: (provider: "google" | "kakao") => Promise<AuthResult>
  logout: () => Promise<void>
  signup: (email: string, password: string, name: string) => Promise<AuthResult>
  updateProfile: (name: string) => Promise<void>
  /** 기본 화면 모드 저장. 화면 상태는 먼저 바꾸고 DB 실패는 경고만 남긴다
   *  (마이그레이션 전 DB 에서도 전환 자체는 되어야 한다). */
  updateUiMode: (mode: UiMode) => Promise<void>
  updatePassword: (newPassword: string) => Promise<AuthResult>
  updateEmail: (newEmail: string) => Promise<AuthResult>
  sendPasswordReset: (email: string) => Promise<AuthResult>
  resendVerification: (email: string) => Promise<AuthResult>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | null>(null)

/** 컬럼 부재 에러인가 — 마이그레이션 전 DB. PostgREST 는 42703 과 함께
 *  "column profiles.ui_mode does not exist" 류의 메시지를 준다. */
function isMissingColumnError(error: { code?: string; message?: string }, column: string): boolean {
  const msg = (error.message || "").toLowerCase()
  return error.code === "42703" || (msg.includes(column) && msg.includes("column"))
}

async function fetchProfile(userId: string): Promise<Profile> {
  // ui_mode 를 함께 읽는다. 컬럼이 아직 없으면(profiles_ui_mode.sql 미실행) 예전
  // select 로 한 번 더 — sensor_device_location 과 같은 폴백 패턴.
  const selectProfile = (columns: string) =>
    supabase.from("profiles").select(columns).eq("id", userId).single()
  let { data, error } = await selectProfile("name, role, plan, plan_expires_at, ui_mode")
  if (error && isMissingColumnError(error, "ui_mode")) {
    ;({ data, error } = await selectProfile("name, role, plan, plan_expires_at"))
  }
  if (error && error.code !== "PGRST116") {
    console.warn("[auth] fetchProfile failed:", error.message)
  }
  // plan_expires_at 만료 체크 제거 — 모든 기능 무료 개방
  const row = data as { name?: string; role?: string; plan?: string; ui_mode?: string } | null
  const plan = (row?.plan as Profile["plan"]) || "free"
  return {
    name: row?.name || "",
    role: row?.role || "farmer",
    plan,
    ui_mode: row?.ui_mode === "agriculture" ? "agriculture" : "shrimp",
  }
}

function toAppUser(sbUser: SupabaseUser, profile: Profile): AppUser {
  const email = sbUser.email || ""
  return {
    id: sbUser.id,
    email,
    name: profile.name || email.split("@")[0] || "",
    role: profile.role,
    plan: isTestAccount(email) ? "pro" : profile.plan,
    ui_mode: profile.ui_mode,
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileReady, setProfileReady] = useState(false)

  useEffect(() => {
    // onAuthStateChange fires immediately with the current session on subscribe,
    // so we don't need a separate getSession() call — which avoids the navigator.locks
    // race condition triggered by React Strict Mode double-invoking effects.
    //
    // 이 콜백 안에서 다른 supabase 호출을 기다리면 안 된다.
    // 콜백이 도는 동안 auth 라이브러리가 토큰 잠금(navigator.locks)을 쥐고 있는데,
    // profiles 조회도 세션이 필요해 같은 잠금을 기다린다 — 서로 물려 멈춘다.
    // 그러면 setLoading(false) 까지 못 가서 대시보드·수질기록이 영영 로딩만 돈다.
    // 콘솔에 "Lock ... was released because another request stole it" 이 찍히는 것이
    // 이 상태의 신호다.
    //
    // 그래서 세션은 즉시 반영하고, 프로필 조회는 잠금을 놓은 뒤에 따로 돌린다.
    let alive = true
    // 지금 user 상태에 담긴 계정 — 같은 계정의 세션 갱신인지 가리는 데 쓴다.
    let lastUserId: string | null = null

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session)

        if (!session?.user) {
          lastUserId = null
          setUser(null)
          setProfileReady(false)
          setLoading(false)
          if (event === "SIGNED_OUT") window.location.replace("/")
          return
        }

        // 프로필이 오기 전에도 화면은 떠야 한다. 이메일만으로 먼저 채운다.
        // 단 같은 사용자의 토큰 갱신(TOKEN_REFRESHED 등)이면 이미 받은 프로필을
        // 임시값으로 덮지 않는다 — 그러면 콘솔 가드가 잠깐 권한 없음으로 본다.
        const sameUser = lastUserId === session.user.id
        lastUserId = session.user.id
        if (!sameUser) {
          setUser(toAppUser(session.user, { name: "", role: "farmer", plan: "free", ui_mode: "shrimp" }))
          setProfileReady(false)
        }
        setLoading(false)

        // 잠금 밖에서 조회한다. setTimeout 0 이면 콜백이 끝난 뒤에 실행된다.
        const userId = session.user.id
        const sbUser = session.user
        setTimeout(async () => {
          try {
            const profile = await fetchProfile(userId)
            // 그 사이 다른 계정으로 바뀌었으면(로그아웃·재로그인) 늦게 온 답은 버린다.
            if (alive && lastUserId === userId) setUser(toAppUser(sbUser, profile))
          } catch (e) {
            // 프로필을 못 읽어도 로그인 상태는 유지한다. 위에서 채워 둔 값으로 쓴다.
            console.warn("[auth] profile load failed:", e)
          } finally {
            // 실패해도 끝은 끝이다 — 기다리는 화면이 무한 스피너에 갇히지 않게.
            if (alive && lastUserId === userId) setProfileReady(true)
          }
        }, 0)
      }
    )

    return () => {
      alive = false
      subscription.unsubscribe()
    }
  }, [])

  const login = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      const msg =
        error.message.includes("Invalid login") || error.message.includes("invalid_credentials")
          ? "이메일 또는 비밀번호가 올바르지 않습니다."
          : error.message.includes("Email not confirmed")
          ? "이메일 인증이 필요합니다. 메일함을 확인해주세요."
          : "로그인에 실패했습니다."
      return { success: false, error: msg, code: authErrorCode(error) }
    }
    return { success: true }
  }

  // Google / Kakao — Supabase 기본 OAuth. 성공 시 브라우저가 provider로 리다이렉트된다.
  const signInWithProvider = async (provider: "google" | "kakao") => {
    // 카카오 이메일(account_email)은 비즈앱 심사 전에는 제공되지 않아 요청 시 KOE205가
    // 발생한다. 비즈앱 승인 전까지는 닉네임만 요청한다.
    // (승인 후 이메일까지 받으려면 "profile_nickname account_email"로 확장)
    const kakaoScopes = process.env.NEXT_PUBLIC_KAKAO_SCOPES || "profile_nickname"
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${siteUrl()}/auth/callback?next=/home`,
        ...(provider === "kakao" ? { scopes: kakaoScopes } : {}),
      },
    })
    if (error) {
      console.warn("[auth] OAuth failed:", error.message)
      return { success: false, error: "소셜 로그인에 실패했습니다. 잠시 후 다시 시도해주세요.", code: authErrorCode(error) }
    }
    return { success: true }
  }

  const logout = async () => {
    // 0) 이 기기의 푸시 구독을 먼저 끊는다. 공용 태블릿에서 로그아웃만 하고
    //    아무도 로그인하지 않으면, 끊지 않는 한 앞사람 수조 알림이 이 기기
    //    잠금화면에 계속 뜬다. 세션이 살아 있는 지금 해야 서버가 받아 준다.
    try {
      const reg = await navigator.serviceWorker?.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => {})
        await sub.unsubscribe().catch(() => {})
      }
    } catch {
      // 푸시 해지가 안 돼도 로그아웃 자체는 반드시 진행한다.
    }
    // 1) global — 서버 측 세션(refresh token)을 revoke 해 해당 계정 연결을 실제로 끊는다.
    try {
      await supabase.auth.signOut({ scope: "global" })
    } catch (e) {
      console.warn("[auth] global signOut failed:", e)
    }
    // 2) local — 서버 revoke가 네트워크 오류로 실패해도 이 기기의 세션/쿠키는 반드시 제거.
    try {
      await supabase.auth.signOut({ scope: "local" })
    } catch (e) {
      console.warn("[auth] local signOut failed:", e)
    }
    setUser(null)
    setSession(null)
    setProfileReady(false)
    // 로그아웃 후 홈페이지 첫 화면(마케팅 랜딩)으로 이동. 전체 새로고침으로
    // 남은 상태/캐시까지 깨끗이 초기화한다. 랜딩에 로그인 버튼이 있다.
    if (typeof window !== "undefined") window.location.replace("/")
  }

  const signup = async (email: string, password: string, name: string) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name }, emailRedirectTo: `${siteUrl()}/auth/callback?next=/home` },
    })
    if (error) {
      const msg = error.message.includes("already registered")
        ? "이미 사용 중인 이메일입니다."
        : error.message
      return { success: false, error: msg, code: authErrorCode(error) }
    }
    return { success: true }
  }

  const updateProfile = async (name: string) => {
    if (!user) return
    await supabase.from("profiles").update({ name }).eq("id", user.id)
    setUser(prev => prev ? { ...prev, name } : null)
  }

  const updateUiMode = async (mode: UiMode) => {
    if (!user) return
    // 낙관적 갱신 — 스위치는 URL 이동과 함께 즉시 반응해야 한다.
    setUser(prev => prev ? { ...prev, ui_mode: mode } : null)
    const { error } = await supabase.from("profiles").update({ ui_mode: mode }).eq("id", user.id)
    // 컬럼이 없거나(마이그레이션 전) 네트워크가 끊겨도 화면은 URL 로 계속 동작한다.
    if (error) console.warn("[auth] updateUiMode failed:", error.message)
  }

  const updatePassword = async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) return { success: false, error: "비밀번호 변경에 실패했습니다.", code: authErrorCode(error) }
    return { success: true }
  }

  const updateEmail = async (newEmail: string) => {
    const { error } = await supabase.auth.updateUser({ email: newEmail })
    if (error) return { success: false, error: "이메일 변경에 실패했습니다.", code: authErrorCode(error) }
    return { success: true }
  }

  const resendVerification = async (email: string) => {
    const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${siteUrl()}/auth/callback?next=/home` } })
    if (error) return { success: false, error: "재발송에 실패했습니다.", code: authErrorCode(error) }
    return { success: true }
  }

  const sendPasswordReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${siteUrl()}/reset-password`,
    })
    if (error) return { success: false, error: "재설정 메일 발송에 실패했습니다.", code: authErrorCode(error) }
    return { success: true }
  }

  const refreshProfile = async () => {
    const { data: { user: sbUser } } = await supabase.auth.getUser()
    if (!sbUser) return
    const profile = await fetchProfile(sbUser.id)
    setUser(toAppUser(sbUser, profile))
  }

  return (
    <AuthContext.Provider value={{ user, session, loading, profileReady, login, signInWithProvider, logout, signup, updateProfile, updateUiMode, updatePassword, updateEmail, sendPasswordReset, resendVerification, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used within AuthProvider")
  return ctx
}
