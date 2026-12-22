import { ko } from "@/lib/i18n/ko"

/**
 * 문의 경로 한 곳 — 도움말 맨 위 카드, 오류·404 화면, MRV 미초대 화면이 함께 읽는다.
 *
 * 지금 정해진 창구는 이메일 하나다(사전의 `settings.supportContact`, 4개 언어가 같은 값).
 * 전화·카카오톡 채널은 정해지면 환경변수만 채우면 된다 — 비어 있으면 그 줄은 그리지 않는다.
 *
 * NEXT_PUBLIC_* 은 빌드할 때 글자 그대로 치환되므로 반드시 리터럴로 참조한다.
 */

/** 전화번호는 숫자·공백·하이픈·괄호·맨 앞 + 만 받는다. 그 밖의 값은 없는 것으로 본다. */
function cleanPhone(raw: string | undefined): string {
  const v = (raw ?? "").trim()
  return /^\+?[0-9][0-9\s()-]{5,20}$/.test(v) ? v : ""
}

/** 채널 주소는 https 만 받는다 — 깨진 링크나 javascript: 주소를 화면에 내보내지 않는다. */
function cleanHttpsUrl(raw: string | undefined): string {
  const v = (raw ?? "").trim()
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : ""
}

export const SUPPORT = {
  email: ko.settings.supportContact,
  phone: cleanPhone(process.env.NEXT_PUBLIC_SUPPORT_PHONE),
  kakao: cleanHttpsUrl(process.env.NEXT_PUBLIC_SUPPORT_KAKAO_URL),
} as const

/** `tel:` 주소 — 사람이 읽는 표기에서 숫자와 맨 앞 + 만 남긴다. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^0-9+]/g, "")}`
}
