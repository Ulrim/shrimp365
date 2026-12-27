"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useAuth } from "@/lib/auth-context"
import { useT } from "@/lib/i18n-context"
import { authErrorText } from "@/lib/auth-errors"
import { Eye, EyeOff, AlertCircle, CheckCircle2 } from "lucide-react"
import { SocialLogin } from "@/components/auth/social-login"
import { LegalText } from "@/components/auth/legal-text"
import { LanguageSwitcher } from "@/components/ui/language-switcher"
import { fillMinLength, isPasswordLongEnough } from "@/lib/password"
import { OPS_CSS } from "@/components/landing/ops-theme"
import { useBrand } from "@/lib/brand-context"

const DropMark = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2.5c4 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2-6.5 6-11Z" />
  </svg>
)

const BAR_COLORS = ["", "var(--s-crit)", "var(--s-warn)", "var(--s-blue)", "var(--s-good)"]

// 언어 선택 알약을 이 화면의 색(OPS_CSS 의 --s-*)에 맞춘다.
const AUTH_LANG_CLASS = "border-[color:var(--s-border)] bg-[var(--s-panel)] text-[color:var(--s-ink)]"

export default function SignupPage() {
  const router = useRouter()
  const { signup, user } = useAuth()
  const { t } = useT()
  const brand = useBrand()

  useEffect(() => { if (user) router.replace("/") }, [user, router])

  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  // 약관·개인정보처리방침 동의(필수). 버튼을 꺼 두지 않고 제출할 때 알린다 —
  // 꺼진 버튼은 왜 안 눌리는지 말해 주지 않는다.
  const [agreed, setAgreed] = useState(false)
  const agreeRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  // 강도 막대는 참고 표시다 — 통과 기준은 길이(lib/password.ts) 하나뿐이다.
  const strength = (() => {
    if (!password) return 0
    let s = 0
    if (password.length >= 10) s++
    if (/[0-9]/.test(password)) s++
    if (/[a-zA-Z]/.test(password)) s++
    if (/[^a-zA-Z0-9]/.test(password)) s++
    return s
  })()
  const strengthLabel = ["", t.signupX.weak, t.signupX.medium, t.signupX.strong, t.signupX.veryStrong]

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!name.trim()) { setError(t.signupX.nameRequired); return }
    if (password !== confirmPassword) { setError(t.auth.resetPasswordMismatch); return }
    if (!isPasswordLongEnough(password)) { setError(fillMinLength(t.signupX.passwordMin8)); return }
    if (!agreed) {
      setError(t.auth.legalAgreeRequired)
      agreeRef.current?.focus()
      return
    }
    setLoading(true)
    const result = await signup(email, password, name)
    setLoading(false)
    if (result.success) {
      sessionStorage.setItem("pendingVerifyEmail", email)
      router.replace("/verify-email")
    } else setError(authErrorText(t, result.code, t.authErrors.signupFailed))
  }

  return (
    <div className="s365" data-brand={brand.brand}>
      <style>{OPS_CSS}</style>
      <div className="s365-auth-main" style={{ minHeight: "100vh" }}>
        <div className="s365-auth-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 20 }}>
            <Link href="/" className="s365-brand"><span className="s365-mark"><DropMark /></span> {brand.name}</Link>
            <LanguageSwitcher variant="compact" className={AUTH_LANG_CLASS} />
          </div>

          <div className="s365-authbox">
            <div className="top">
              <span className="s365-mark"><DropMark size={13} /></span>
              <h1>{t.auth.signupTitle}</h1>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="s365-fieldrow">
                <label htmlFor="name">{t.auth.nameLabel}</label>
                <input id="name" type="text" className="s365-input" placeholder={t.auth.namePlaceholder}
                  value={name} onChange={e => setName(e.target.value)} autoComplete="name" required />
              </div>
              <div className="s365-fieldrow">
                <label htmlFor="email">{t.auth.emailLabel}</label>
                <input id="email" type="email" className="s365-input" placeholder="email@example.com"
                  value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required />
              </div>
              <div className="s365-fieldrow">
                <label htmlFor="password">{t.auth.passwordLabel}</label>
                <div className="s365-inwrap">
                  <input id="password" type={showPassword ? "text" : "password"} className="s365-input" style={{ paddingRight: 40 }}
                    placeholder={fillMinLength(t.auth.resetNewPasswordPlaceholder)} value={password}
                    onChange={e => setPassword(e.target.value)} autoComplete="new-password"
                    aria-describedby="password-rule" required />
                  <button type="button" className="toggle" onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? t.signupX.hidePassword : t.signupX.showPassword}>
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {/* 통과 기준(필수) — 채우면 초록으로 바뀐다. 아래 막대와 섞이지 않게 따로 적는다. */}
                <p id="password-rule" className="s365-hint" style={{ margin: 0, display: "flex", alignItems: "center", gap: 4, color: isPasswordLongEnough(password) ? "var(--s-good)" : undefined }}>
                  {isPasswordLongEnough(password) && <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  {fillMinLength(t.signupX.passwordRule)}
                </p>
                {password && (
                  <div>
                    <div className="s365-strength">
                      {[1, 2, 3, 4].map(i => (
                        <i key={i} style={{ background: i <= strength ? BAR_COLORS[strength] : "var(--s-muted)" }} />
                      ))}
                    </div>
                    <p className="s365-hint" style={{ color: strength <= 1 ? "var(--s-crit)" : strength === 2 ? "var(--s-warn)" : "var(--s-good)" }}>
                      {t.signupX.strengthLabel}: {strengthLabel[strength]}
                    </p>
                  </div>
                )}
              </div>
              <div className="s365-fieldrow">
                <label htmlFor="confirmPassword">{t.auth.resetConfirmPassword}</label>
                <div className="s365-inwrap">
                  <input id="confirmPassword" type="password" className="s365-input" style={{ paddingRight: 40 }}
                    placeholder={t.auth.resetConfirmPasswordPlaceholder} value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" required />
                  {confirmPassword && (
                    <span className="toggle" style={{ pointerEvents: "none" }}>
                      {password === confirmPassword
                        ? <CheckCircle2 className="w-4 h-4" style={{ color: "var(--s-good)" }} />
                        : <AlertCircle className="w-4 h-4" style={{ color: "var(--s-crit)" }} />}
                    </span>
                  )}
                </div>
              </div>

              {/* 약관·개인정보처리방침 동의 — 체크박스와 글 모두 누르는 곳이고(44px), 링크는 새 탭. */}
              <div className="flex items-start gap-0.5 -ml-3 mb-3">
                <label htmlFor="agree" className="grid place-items-center w-11 h-11 shrink-0 cursor-pointer">
                  <input id="agree" ref={agreeRef} type="checkbox" checked={agreed}
                    onChange={e => { setAgreed(e.target.checked); if (e.target.checked && error === t.auth.legalAgreeRequired) setError("") }}
                    aria-required="true" className="w-5 h-5 cursor-pointer" style={{ accentColor: "var(--s-blue)" }} />
                </label>
                <label htmlFor="agree" className="flex-1 min-h-11 flex items-center cursor-pointer" style={{ fontSize: 13.5, lineHeight: 1.45, color: "var(--s-ink)" }}>
                  <span><LegalText template={t.auth.legalAgree} /></span>
                </label>
              </div>

              {error && (
                <div className="s365-alert err" role="alert"><AlertCircle className="w-4 h-4" style={{ flex: "0 0 auto" }} /> {error}</div>
              )}

              <button type="submit" className="s365-btn primary full lg" disabled={loading}>
                {loading ? t.auth.signupLoading : t.auth.signupButton}
              </button>
            </form>

            <SocialLogin />

            <div className="s365-authfoot">
              <span>{t.auth.hasAccount} <Link href="/login">{t.auth.goLogin}</Link></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
