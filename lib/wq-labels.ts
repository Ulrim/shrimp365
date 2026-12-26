// 수질 9항목의 이름 — 컬럼 키("temperature") → 현재 언어 이름.
//
// pH·DO 는 언어와 무관한 기호라 그대로 둔다. 한국어 값은 lib/utils.ts WQ_BOUNDS 의 label ·
// lib/thresholds.ts PARAM_LABELS 와 같은 글자다(수온·염도·암모니아…) — 그래서 검증 문구와
// 알림 이름표를 이 함수로 바꿔도 한국어 화면은 달라지지 않는다.
// 서버·검사 스크립트도 읽으므로 React 를 import 하지 않는다.
import type { Dict } from "@/lib/i18n"

export function wqParamLabel(t: Dict, key: string): string {
  switch (key) {
    case "temperature": return t.waterQuality.temperature
    case "ph":          return "pH"
    case "do_level":    return "DO"
    case "salinity":    return t.waterQuality.salinity
    case "ammonia":     return t.waterQuality.ammonia
    case "nitrite":     return t.waterQuality.nitrite
    case "nitrate":     return t.waterQuality.nitrate
    case "alkalinity":  return t.waterQuality.alkalinity
    case "turbidity":   return t.waterQuality.turbidity
    default:            return key
  }
}
