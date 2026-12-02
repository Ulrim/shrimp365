// 노지 화면 설정의 검증 — **순수 함수**. 화면·서버 라우트가 같은 규칙을 쓴다.
//
// 라우트에서 떼어 둔 이유는 judgements.ts 와 같다: 이 저장소에는 service_role 키가 없어
// 라우트 전체를 돌려 볼 수 없으니, "어느 값이 왜 거부되는가"는 DB 없이 여기서 끝낸다
// (scripts/check-field-settings.mjs 가 node --experimental-strip-types 로 시험한다).
// 이 파일은 런타임 import 가 없다.
//
// 바꿀 수 있는 값은 **둘뿐**이다(docs/plans/ofdf-m5-m7.md 4장).
//   confidence_threshold  0.70 ~ 0.95, 0.01 단위, **올리는 방향만**
//   advisory_only         참/거짓(권고 고정)
// L0(하드웨어 안전)·L1(현장 즉응규칙)은 여기 키가 없다. 모르는 키가 오면 조용히 버리지 않고
// **거부한다** — "바뀐 줄 알았는데 안 바뀐" 상태를 만들지 않으려는 것이다.
//
// 같은 범위가 세 군데 더 있다. 넷이 어긋나면 안 된다:
//   supabase/migrations/field_settings.sql   CHECK · field_settings_apply
//   openfield/src/ofdf/settings_sync.py      CONFIDENCE_MIN / CONFIDENCE_MAX (엣지 재검증)
//   components/agri/openfield/field-settings-view.tsx  (이 파일의 상수를 가져다 쓴다)

export const CONFIDENCE_MIN = 0.7
export const CONFIDENCE_MAX = 0.95
export const CONFIDENCE_STEP = 0.01

/** 한 번도 바꾸지 않은 베드의 값 — 엣지 코드 기본값과 같다(recommend.py CONFIDENCE_THRESHOLD). */
export const DEFAULT_FIELD_SETTINGS = { version: 0, confidence_threshold: CONFIDENCE_MIN, advisory_only: false } as const

/** PUT 본문이 가질 수 있는 키 전부. */
const PUT_KEYS: ReadonlySet<string> = new Set(["tank_id", "confidence_threshold", "advisory_only"])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v)

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** 0.01 단위 정수(70 ~ 95)로 본다 — 부동소수 비교(0.7 + 0.1 ≠ 0.8)를 피한다. */
export const hundredths = (v: number): number => Math.round(v * 100)

export type SettingsError =
  | "body" | "unknown_key" | "tank_id" | "confidence_type" | "confidence_step"
  | "confidence_range" | "confidence_lower" | "advisory_type"

export type ParsedSettings =
  | { ok: true; tankId: string; confidenceThreshold: number; advisoryOnly: boolean }
  | { ok: false; status: 400 | 422; code: SettingsError; field?: string; error: string }

/** PUT /api/field/settings 본문 검증. `current` 를 주면 "올리는 방향만"까지 본다
 *  (라우트는 본문 모양을 먼저 보고, 소유권을 확인한 뒤 현재 값과 함께 다시 부른다). */
export function parseSettingsPut(body: unknown, current?: { confidence_threshold: number }): ParsedSettings {
  const bad = (status: 400 | 422, code: SettingsError, error: string, field?: string): ParsedSettings =>
    ({ ok: false, status, code, field, error })

  if (!isObject(body)) return bad(400, "body", "요청 본문이 JSON 객체가 아닙니다.")
  for (const key of Object.keys(body)) {
    if (!PUT_KEYS.has(key)) {
      return bad(422, "unknown_key", `'${key.slice(0, 40)}' 는 화면에서 바꿀 수 없는 값입니다. 바꿀 수 있는 것은 신뢰도 기준과 운영 모드뿐입니다.`, key.slice(0, 40))
    }
  }
  if (!isUuid(body.tank_id)) return bad(422, "tank_id", "tank_id 가 올바르지 않습니다.", "tank_id")

  const raw = body.confidence_threshold
  // 문자열 "0.8" 을 숫자로 바꿔 받지 않는다 — 형이 다르면 보낸 쪽이 틀린 것이다.
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return bad(422, "confidence_type", "신뢰도 기준은 숫자여야 합니다.", "confidence_threshold")
  }
  const h = hundredths(raw)
  if (Math.abs(raw * 100 - h) > 1e-6) {
    return bad(422, "confidence_step", "신뢰도 기준은 0.01 단위여야 합니다.", "confidence_threshold")
  }
  if (h < hundredths(CONFIDENCE_MIN) || h > hundredths(CONFIDENCE_MAX)) {
    return bad(422, "confidence_range", `신뢰도 기준은 ${CONFIDENCE_MIN.toFixed(2)} ~ ${CONFIDENCE_MAX.toFixed(2)} 사이여야 합니다.`, "confidence_threshold")
  }
  if (typeof body.advisory_only !== "boolean") {
    return bad(422, "advisory_type", "운영 모드(advisory_only)는 true 또는 false 여야 합니다.", "advisory_only")
  }
  if (current && h < hundredths(current.confidence_threshold)) {
    return bad(422, "confidence_lower",
      `신뢰도 기준은 올리는 방향으로만 바꿀 수 있습니다(지금 ${current.confidence_threshold.toFixed(2)}). 내리면 자동 실행이 늘어나므로 화면에서는 받지 않습니다.`,
      "confidence_threshold")
  }
  return { ok: true, tankId: body.tank_id, confidenceThreshold: h / 100, advisoryOnly: body.advisory_only }
}

/** 엣지가 보고한 "지금 실제로 쓰는 값". 화면에 읽기 전용으로 보인다. */
export interface AppliedReport {
  appliedVersion: number
  effective: {
    confidence_threshold: number
    advisory_only: boolean
    /** 구동부가 달린 장치 이름. null = 엣지 설정에 적지 않음(전부 달린 것으로 본다). */
    installed_devices: string[] | null
  }
}

const MAX_DEVICES = 20

/** POST /api/field/device/settings 본문에서 적용 보고를 꺼낸다. 모양이 어긋나면 null —
 *  보고 한 칸이 틀렸다고 엣지가 설정을 못 가져가면 안 되므로 422 로 돌려보내지 않는다. */
export function parseAppliedReport(body: unknown): AppliedReport | null {
  if (!isObject(body) || !isObject(body.effective)) return null
  const version = body.applied_version
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0 || version > 2_000_000_000) return null
  const e = body.effective
  const c = e.confidence_threshold
  if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 1) return null
  if (typeof e.advisory_only !== "boolean") return null
  let devices: string[] | null = null
  if (Array.isArray(e.installed_devices)) {
    devices = []
    for (const d of e.installed_devices.slice(0, MAX_DEVICES)) {
      if (typeof d === "string" && d.trim()) devices.push(d.trim().slice(0, 32))
    }
  } else if (e.installed_devices !== null && e.installed_devices !== undefined) {
    return null
  }
  return {
    appliedVersion: version,
    effective: { confidence_threshold: Math.round(c * 10000) / 10000, advisory_only: e.advisory_only, installed_devices: devices },
  }
}

/** 화면의 "적용 상태" 세 갈래. */
export type ApplyState = "never" | "applied" | "pending"

/** never: 엣지의 적용 보고가 한 번도 없다(설정 동기화를 쓰지 않거나 아직 배포 전).
 *  applied: 엣지가 저장된 버전을 쓰고 있다. pending: 저장은 됐고 엣지가 아직 안 가져갔다. */
export function applyStateOf(s: { version: number; applied_version: number | null; applied_at: string | null }): ApplyState {
  if (s.applied_at === null || s.applied_version === null) return "never"
  return s.applied_version >= s.version ? "applied" : "pending"
}

/** GET /api/field/settings 응답. 화면이 이 모양을 그대로 쓴다. */
export interface FieldSettingsResponse {
  /** false = 테이블이 아직 없다(field_settings.sql 미실행). 이때 나머지 칸은 기본값이다. */
  ready: boolean
  /** 농장 소유자인가 — 열람자는 false(읽기만). 서버가 세션으로 정한다. */
  canEdit: boolean
  settings: { version: number; confidence_threshold: number; advisory_only: boolean; updated_at: string | null }
  applied: { version: number | null; at: string | null; values: AppliedReport["effective"] | null }
  log: FieldSettingsLogRow[]
}

export interface FieldSettingsLogRow {
  id: string
  version: number
  field: "confidence_threshold" | "advisory_only"
  old_value: string
  new_value: string
  changed_by_email: string | null
  changed_at: string
}
