// A/S 라우트의 실패 — 화면(support-api.ts)과 체험 계정 저장소(support-mock.ts)가 같은 것을 던진다.
import { AgriApiError } from "@/components/agri/forecast/forecast-api"

/** `code` 는 서버가 주는 고정 코드다. 서버 문구는 한국어뿐이라 싣지 않는다 — 화면은 코드로 사전에서 고른다. */
export class SupportApiError extends AgriApiError {
  constructor(status: number, public code: string | null, setup = false) { super(status, "", setup) }
}
