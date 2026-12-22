export type { Dict } from "./types"
export { ko } from "./ko"
export { en } from "./en"
export { vi } from "./vi"
export { id } from "./id"

export type Locale = "ko" | "en" | "vi" | "id"

export const LOCALES: Locale[] = ["ko", "en", "vi", "id"]

export const LOCALE_NAMES: Record<Locale, string> = {
  ko: "한국어",
  en: "English",
  vi: "Tiếng Việt",
  id: "Bahasa Indonesia",
}

// Map country codes to default locale
export function countryToLocale(country: string | undefined): Locale {
  if (!country) return "en"
  const upper = country.toUpperCase()
  if (upper === "KR") return "ko"
  if (upper === "VN") return "vi"
  if (upper === "ID") return "id"
  return "en"
}

// Parse Accept-Language header to a supported locale
export function headerToLocale(acceptLanguage: string | null): Locale {
  if (!acceptLanguage) return "en"
  const langs = acceptLanguage
    .split(",")
    .map(l => l.split(";")[0].trim().toLowerCase().slice(0, 2))
  if (langs.includes("ko")) return "ko"
  if (langs.includes("vi")) return "vi"
  if (langs.includes("id")) return "id"
  return "en"
}

/**
 * Accept-Language 의 **최우선** 언어 — q 값이 가장 큰 것, 같으면 먼저 적힌 것.
 * 그 언어가 지원 언어가 아니면 null 이다.
 *
 * `headerToLocale` 은 "목록 어딘가에 있으면"이라 `en-US,en;q=0.9,ko;q=0.8` 도 한국어로 본다.
 * 여기서는 휴대폰에 맨 위로 설정해 둔 언어 하나만 본다.
 */
export function primaryHeaderLocale(acceptLanguage: string | null): Locale | null {
  if (!acceptLanguage) return null
  let best: { tag: string; q: number } | null = null
  for (const part of acceptLanguage.split(",")) {
    const [rawTag, ...params] = part.trim().split(";")
    const tag = rawTag.trim().toLowerCase()
    if (!tag) continue
    let q = 1
    for (const param of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param)
      if (m) q = Number(m[1])
    }
    if (!Number.isFinite(q) || q <= 0) continue
    if (!best || q > best.q) best = { tag, q }
  }
  if (!best) return null
  // 옛 안드로이드는 인도네시아어를 "in" 으로 보낸다(ISO 639 옛 코드).
  const primary = best.tag.split("-")[0]
  const code = primary === "in" ? "id" : primary
  return LOCALES.includes(code as Locale) ? (code as Locale) : null
}

/**
 * 로그인·가입·앱 화면의 첫 언어(쿠키가 없을 때 미들웨어가 쿠키로 남기는 값).
 *
 *   1. 사용자가 고른 언어(쿠키)
 *   2. 브라우저 최우선 언어가 베트남어·인도네시아어면 그 언어 — 한국에서 일하는 외국인
 *      작업자의 휴대폰은 한국 IP 로 접속하므로, 국가만 보면 한국어로 고정된다.
 *      영어는 넣지 않는다: 영어로 설정된 브라우저를 쓰는 한국 사용자는 그대로 한국어다.
 *   3. 접속 국가
 *   4. Accept-Language 에 든 언어
 */
export function pickRequestLocale(input: {
  cookie: string | null | undefined
  acceptLanguage: string | null
  country: string | null | undefined
}): Locale {
  const { cookie, acceptLanguage, country } = input
  if (cookie && LOCALES.includes(cookie as Locale)) return cookie as Locale

  const primary = primaryHeaderLocale(acceptLanguage)
  if (primary === "vi" || primary === "id") return primary

  if (country) return countryToLocale(country)
  return headerToLocale(acceptLanguage)
}
