"use client"

import { BrandMark } from "@/components/ui/brand-mark"
import { useState } from "react"
import Link from "next/link"
import { useAuth } from "@/lib/auth-context"
import { useT } from "@/lib/i18n-context"
import { useBrand } from "@/lib/brand-context"
import { authErrorText } from "@/lib/auth-errors"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AlertCircle, CheckCircle2, ArrowLeft, Mail } from "lucide-react"

export default function ForgotPasswordPage() {
  const { sendPasswordReset } = useAuth()
  const { t } = useT()
  const brand = useBrand()
  const [email, setEmail] = useState("")
  const [error, setError] = useState("")
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)
    const result = await sendPasswordReset(email)
    setLoading(false)
    if (result.success) setSent(true)
    else setError(authErrorText(t, result.code, t.authErrors.resetSendFailed))
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6 relative overflow-hidden">
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-ocean-100 rounded-full blur-3xl opacity-50 pointer-events-none" />

      <div className="max-w-md w-full space-y-8 relative z-10">
        {/* Logo */}
        <div className="flex flex-col items-center gap-2">
          <Link href="/" className="flex items-center gap-2">
            <BrandMark size={32} icon={16} />
            <span className="text-foreground text-xl font-bold">{brand.name}</span>
          </Link>
          <h1 className="text-2xl font-bold text-foreground mt-2">{t.auth.forgotTitle}</h1>
          <p className="text-muted-foreground text-sm text-center">{t.auth.forgotSubtitle}</p>
        </div>

        <div className="bg-card border border-border rounded-2xl shadow-sm p-8">
          {sent ? (
            <div className="space-y-4">
              <div className="flex justify-center">
                <div className="w-16 h-16 rounded-full bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center">
                  <Mail className="w-8 h-8 text-emerald-600" />
                </div>
              </div>
              <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg px-4 py-3" role="status" aria-live="polite">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-medium text-sm">{t.auth.forgotSuccess}</p>
                  <p className="text-xs text-emerald-600 mt-1">
                    <span className="font-semibold">{email}</span>{t.auth.forgotSuccessMsg}
                  </p>
                </div>
              </div>
              <Link href="/login">
                <Button variant="outline" className="w-full gap-2 min-h-[44px]" aria-label={t.auth.goLogin}>
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  {t.auth.goLogin}
                </Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-foreground font-medium">{t.auth.emailLabel}</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="email@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  className="min-h-[44px]"
                  required
                />
              </div>

              {error && (
                <div
                  className="flex items-center gap-2 bg-destructive/10 border border-destructive/30 text-destructive rounded-lg px-3 py-2 text-sm"
                  role="alert"
                  aria-live="assertive"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {error}
                </div>
              )}

              <Button
                type="submit"
                className="w-full bg-ocean-600 hover:bg-ocean-700 text-white font-semibold min-h-[44px]"
                disabled={loading}
                aria-busy={loading}
              >
                {loading ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" aria-hidden="true" />
                    {t.auth.verifyResending}
                  </span>
                ) : t.auth.forgotButton}
              </Button>

              <Link href="/login">
                <Button variant="ghost" className="w-full gap-2 min-h-[44px] text-muted-foreground hover:text-foreground" aria-label={t.auth.goLogin}>
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  {t.auth.goLogin}
                </Button>
              </Link>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
