// 로그인·가입·비밀번호 재설정 오류 — Supabase 가 주는 영어 원문을 **코드**로 추려, 화면이
// 현재 언어 문구(t.auth · t.authErrors)를 고르게 한다.
//
// 예전에는 auth-context 가 한국어 문구를 직접 돌려주거나(로그인) Supabase 의 영어 원문을
// 그대로 흘렸다(가입). 외국인 작업자는 한국어를, 한국 사용자는 "Email rate limit exceeded" 를 봤다.
// 흔한 것만 가려내고 나머지는 "unknown" — 화면이 그 자리의 일반 문구를 쓴다.
//
// 순수 함수만 둔다(React·Supabase import 없음).
import type { Dict } from "@/lib/i18n"

export type AuthErrorCode =
  | "invalid_credentials"   // 이메일·비밀번호가 틀렸다
  | "email_not_confirmed"   // 가입은 했는데 인증 메일을 안 눌렀다
  | "email_taken"           // 이미 가입된 이메일
  | "rate_limited"          // 요청 과다(로그인 시도·메일 발송)
  | "weak_password"
  | "invalid_email"
  | "same_password"         // 재설정에 이전과 같은 비밀번호
  | "network"
  | "unknown"

/** Supabase AuthError 에서 읽는 칸. `code` 는 새 버전이 주고, 옛 버전은 message 뿐이다. */
export interface AuthErrorLike {
  message?: string | null
  code?: string | null
  status?: number | null
  name?: string | null
}

export function authErrorCode(error: AuthErrorLike | null | undefined): AuthErrorCode {
  if (!error) return "unknown"
  const code = (error.code || "").toLowerCase()
  const msg = (error.message || "").toLowerCase()

  if (code === "invalid_credentials" || msg.includes("invalid login")) return "invalid_credentials"
  if (code === "email_not_confirmed" || msg.includes("email not confirmed")) return "email_not_confirmed"
  if (code === "user_already_exists" || code === "email_exists" || msg.includes("already registered") || msg.includes("already been registered")) return "email_taken"
  if (code === "same_password" || msg.includes("different from the old password")) return "same_password"
  if (code === "weak_password" || msg.includes("password should be") || msg.includes("weak password")) return "weak_password"
  if (code === "email_address_invalid" || msg.includes("unable to validate email") || msg.includes("invalid email") || (msg.includes("email address") && msg.includes("invalid"))) return "invalid_email"
  if (error.status === 429 || code.includes("rate_limit") || msg.includes("rate limit") || msg.includes("too many requests") || msg.includes("for security purposes")) return "rate_limited"
  if (error.name === "AuthRetryableFetchError" || msg.includes("failed to fetch") || msg.includes("network")) return "network"
  return "unknown"
}

/**
 * 코드 → 현재 언어 문구.
 *
 * @param fallback 코드가 없거나 "unknown" 일 때 쓸 문구 — 그 화면의 일반 실패 문구를 넘긴다
 *                 (로그인이면 t.auth.loginFailed, 가입이면 t.authErrors.signupFailed …).
 */
export function authErrorText(t: Dict, code: AuthErrorCode | null | undefined, fallback: string): string {
  switch (code) {
    case "invalid_credentials": return t.auth.invalidCredentials
    case "email_not_confirmed": return t.auth.emailNotConfirmed
    case "email_taken":         return t.auth.emailInUse
    case "rate_limited":        return t.authErrors.rateLimited
    case "weak_password":       return t.authErrors.weakPassword
    case "invalid_email":       return t.authErrors.invalidEmail
    case "same_password":       return t.authErrors.samePassword
    case "network":             return t.authErrors.network
    default:                    return fallback
  }
}
