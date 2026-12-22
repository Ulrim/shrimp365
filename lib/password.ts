/**
 * 비밀번호 최소 길이 — 가입·재설정·설정(비밀번호 변경) 세 화면이 함께 쓰는 한 값.
 *
 * 예전에는 화면마다 달랐다(안내는 6자, 가입은 8자 거절, 재설정·설정은 6자 통과).
 * 안내·오류 문구는 사전에 `{{n}}` 자리로 들어 있고 `fillMinLength()` 가 이 값을 채운다 —
 * 숫자를 바꿀 때 고칠 곳은 여기 한 줄이다.
 *
 * 서버 쪽 기준은 Supabase 대시보드(Authentication → 비밀번호 최소 길이)에 따로 있다.
 * 거기가 이 값보다 작으면 화면이 먼저 막고, 크면 서버 오류가 그대로 보이므로 같은 값으로 맞춘다.
 *
 * 가입 화면의 강도 막대는 이 기준과 별개인 참고 표시다(10자·숫자·영문·특수문자).
 */
export const MIN_PASSWORD_LENGTH = 8

export function isPasswordLongEnough(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH
}

/** 사전 문구의 `{{n}}` 을 최소 길이로 채운다. */
export function fillMinLength(text: string): string {
  return text.replace("{{n}}", String(MIN_PASSWORD_LENGTH))
}
