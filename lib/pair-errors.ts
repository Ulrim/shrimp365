// 기기 연결(코드 승인) 오류 — 서버가 내려 주는 `code` → 사전 키.
//
// app/api/sensors/pair/claim 은 오류에 한국어 `error` 문구와 `code` 를 함께 싣는다.
// 화면은 code 로 현재 언어 문구를 고른다. code 가 없거나(옛 서버) 모르는 값이면
// 서버가 준 error 문구를 그대로 쓴다 — 아무 말도 안 하는 것보다 한국어가 낫다.
import type { Dict } from "@/lib/i18n"

/** 서버의 code 값 → t.pairErrors 의 키. 서버 라우트의 code 리터럴과 짝이다. */
export const PAIR_ERROR_KEYS: Record<string, keyof Dict["pairErrors"]> = {
  unauthorized: "unauthorized",
  too_many_attempts: "tooManyAttempts",
  invalid_code: "invalidCode",
  tank_required: "tankRequired",
  server_not_configured: "serverNotConfigured",
  tank_not_found: "tankNotFound",
  code_not_found: "codeNotFound",
  code_expired: "codeExpired",
  register_failed: "registerFailed",
  code_used: "codeUsed",
}

/**
 * 오류 응답 본문에서 화면에 보일 문구를 고른다.
 *
 * @param body     응답 JSON(`{ error, code }`). 모양을 모르면 unknown 그대로 넘긴다.
 * @param fallback code 도 error 도 없을 때 쓸 문구(예: "연결 실패 (500)").
 */
export function pairErrorText(t: Dict, body: unknown, fallback: string): string {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; code?: unknown }
  const key = typeof b.code === "string" ? PAIR_ERROR_KEYS[b.code] : undefined
  if (key) return t.pairErrors[key]
  return typeof b.error === "string" && b.error ? b.error : fallback
}
