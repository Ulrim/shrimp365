// 위험 사례 묶기 — **순수 함수**. 판단 행(주의 이상)을 "베드 × 위험유형"의 사례로 묶는다.
//
// 규칙은 새로 만든 것이 아니다. OFDF 의 '독립 이벤트' 규칙을 그대로 옮겼다:
//   openfield/src/ofdf/labels/risk.py  event_ids()        — 해소 뒤 gap 시간을 **초과**해
//                                                            조용해야 다음 위험이 새 사례
//   openfield/src/ofdf/labels/risk.py  EVENT_GAP_HOURS    — 위험유형별 gap(시간)
// event_ids 는 1시간 격자 위에서 "조용한 칸 수 > gap" 을 본다. 위험 칸 i 와 다음 위험 칸 j
// 사이의 조용한 칸은 j-i-1 개이므로, 시각 차로는 `다음 − 직전 > (gap + 1)시간` 이면 새 사례다.
// 같은 입력에서 Python 과 결과가 같은지는 scripts/check-field-cases.mjs 가 대조한다.
//
// 이 파일은 런타임 import 가 없다(타입만) — node --experimental-strip-types 로 바로 불러
// 시험한다(app/api/field/_lib/judgements.ts 와 같은 이유).
//
// 한계(화면 "사례를 묶는 법"에 그대로 적는다):
//   - 서버는 "정상"과 "수신 없음"을 구분하지 않는다. 장비가 끊긴 동안은 조용했던 것으로 센다.
//   - 조치는 위험유형별로 가르지 못한다 — 서버에 조치별 위험유형이 없다. 사례 구간 안
//     판단 시각들의 **전체 조치**를 모은 것이다.
import type { FieldRiskAction, FieldRiskEvidence, FieldRiskJudgement, FieldRiskType } from "@/types"

/** 위험유형별 독립 사례 분리 기준(시간). 출처: openfield/src/ofdf/labels/risk.py:372
 *  EVENT_GAP_HOURS. `wind` 는 서버 위험 5종에 없어 옮기지 않았다. */
export const FIELD_EVENT_GAP_HOURS: Record<FieldRiskType, number> = {
  heat_dry: 6,
  rain_wet: 12,
  disease: 4,
  frost: 12,
  compound: 12,
}

const HOUR_MS = 3_600_000
/** 사례 하나에 적는 근거 수. */
export const CASE_EVIDENCE_MAX = 3

export interface FieldCase {
  risk: FieldRiskType
  /** 첫 위험 판단 시각(ISO). */
  start: string
  /** 마지막 위험 판단 시각(ISO). */
  end: string
  /** 끝 − 시작(시간). 판단 시각이 하나뿐이면 0. */
  durationHours: number
  peakLevel: 1 | 2 | 3
  /** 최고 등급이 처음 나온 판단 시각. */
  peakAt: string
  /** 위험 판단 시각 수(1·3시간 전망을 한 시각으로 센다). */
  judgedCount: number
  /** 사례 안 위험 판단 행(주의 이상, 두 전망 모두)의 신뢰도. 값이 하나도 없으면 null. */
  confidenceMin: number | null
  confidenceMean: number | null
  /** 가장 이른 예상 발생시각. */
  firstExpectedOnset: string | null
  /** 최고 등급 시각 판단의 근거(최대 3). */
  evidence: FieldRiskEvidence[]
  /** 최고 등급 시각의 환경값. */
  environmentAtPeak: Partial<Record<string, number>>
  /** 사례 구간 안 판단 시각들의 전체 조치 — `장치 명령` 으로 중복 제거. 위험유형별이 아니다. */
  executed: FieldRiskAction[]
  advisory: FieldRiskAction[]
  rejected: FieldRiskAction[]
  modelVersions: string[]
  /** 조회 시작에 붙어 있어 기간 밖(앞)으로 이어질 수 있다. */
  openStart: boolean
  /** 마지막 위험 판단이 아직 gap 안이라 끝나지 않았을 수 있다. */
  ongoing: boolean
}

export interface GroupOptions {
  /** 조회 기간 시작·끝(ISO). */
  from: string
  to: string
  /** 지금(ISO) — "진행 중" 판정. */
  now: string
}

/** 한 판단 시각의 상태 — 그 위험의 1·3시간 전망 중 높은 등급. */
interface Slot {
  t: number
  ts: string
  level: number
  rows: FieldRiskJudgement[]
}

function slotsOf(rows: FieldRiskJudgement[]): Slot[] {
  const byTime = new Map<number, Slot>()
  for (const r of rows) {
    if (!(r.level >= 1)) continue
    const t = Date.parse(r.ts)
    if (!Number.isFinite(t)) continue
    const slot = byTime.get(t)
    if (slot) {
      slot.rows.push(r)
      if (r.level > slot.level) slot.level = r.level
    } else {
      byTime.set(t, { t, ts: r.ts, level: r.level, rows: [r] })
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t)
}

const actionKey = (a: FieldRiskAction) => `${a.device} ${a.command}`

function buildCase(risk: FieldRiskType, slots: Slot[], gapMs: number, opts: { from: number; now: number }): FieldCase {
  const first = slots[0]
  const last = slots[slots.length - 1]
  let peak = first
  for (const s of slots) if (s.level > peak.level) peak = s

  // 최고 등급 시각의 대표 행: 등급 높은 것 → 같으면 짧은 전망(1시간).
  let peakRow = peak.rows[0]
  for (const r of peak.rows) {
    if (r.level > peakRow.level || (r.level === peakRow.level && r.horizon_h < peakRow.horizon_h)) peakRow = r
  }

  let confMin: number | null = null
  let confSum = 0
  let confN = 0
  let onset: number | null = null
  const versions: string[] = []
  const executed = new Map<string, FieldRiskAction>()
  const advisory = new Map<string, FieldRiskAction>()
  const rejected = new Map<string, FieldRiskAction>()
  for (const s of slots) {
    for (const r of s.rows) {
      if (typeof r.confidence === "number" && Number.isFinite(r.confidence)) {
        confMin = confMin === null ? r.confidence : Math.min(confMin, r.confidence)
        confSum += r.confidence
        confN += 1
      }
      if (r.expected_onset) {
        const o = Date.parse(r.expected_onset)
        if (Number.isFinite(o) && (onset === null || o < onset)) onset = o
      }
      if (r.model_version && !versions.includes(r.model_version)) versions.push(r.model_version)
      for (const a of r.actions ?? []) {
        if (!a || typeof a.device !== "string" || typeof a.command !== "string") continue
        // 업로더(upload.py actions_from)와 같은 갈래: 거부 → 권고 → 실행.
        const bucket = a.rejected_by ? rejected : a.advisory ? advisory : a.executed ? executed : null
        if (!bucket) continue
        const key = actionKey(a)
        if (!bucket.has(key)) bucket.set(key, a)
      }
    }
  }

  return {
    risk,
    start: first.ts,
    end: last.ts,
    durationHours: (last.t - first.t) / HOUR_MS,
    peakLevel: Math.min(3, Math.max(1, peak.level)) as 1 | 2 | 3,
    peakAt: peak.ts,
    judgedCount: slots.length,
    confidenceMin: confMin,
    confidenceMean: confN > 0 ? confSum / confN : null,
    firstExpectedOnset: onset === null ? null : new Date(onset).toISOString(),
    evidence: (peakRow.evidence ?? []).slice(0, CASE_EVIDENCE_MAX),
    environmentAtPeak: peakRow.environment ?? {},
    executed: [...executed.values()],
    advisory: [...advisory.values()],
    rejected: [...rejected.values()],
    modelVersions: versions,
    // 기간 시작 **전**의 위험 판단 t0(< from)이 이 사례에 붙으려면 start − t0 ≤ gap+1시간.
    // 그런 t0 이 있을 수 있는 조건은 start − from < gap+1시간.
    openStart: first.t - opts.from < gapMs,
    // 지금 **뒤**의 위험 판단이 이 사례에 붙을 수 있는 조건도 같다.
    ongoing: opts.now - last.t < gapMs,
  }
}

/** 판단 행들을 사례로 묶는다. 돌려주는 순서는 최신(시작 시각 내림차순). */
export function groupCases(rows: FieldRiskJudgement[], options: GroupOptions): FieldCase[] {
  const from = Date.parse(options.from)
  const now = Date.parse(options.now)
  const byRisk = new Map<FieldRiskType, FieldRiskJudgement[]>()
  for (const r of rows) {
    if (!(r.risk in FIELD_EVENT_GAP_HOURS)) continue
    const list = byRisk.get(r.risk)
    if (list) list.push(r)
    else byRisk.set(r.risk, [r])
  }

  const cases: FieldCase[] = []
  for (const [risk, list] of byRisk) {
    // event_ids 의 `quiet > gap_hours` — 시각 차로는 (gap + 1)시간 초과.
    const gapMs = (FIELD_EVENT_GAP_HOURS[risk] + 1) * HOUR_MS
    const slots = slotsOf(list)
    let current: Slot[] = []
    for (const s of slots) {
      if (current.length > 0 && s.t - current[current.length - 1].t > gapMs) {
        cases.push(buildCase(risk, current, gapMs, { from, now }))
        current = []
      }
      current.push(s)
    }
    if (current.length > 0) cases.push(buildCase(risk, current, gapMs, { from, now }))
  }
  return cases.sort((a, b) => (Date.parse(b.start) - Date.parse(a.start)) || (a.risk < b.risk ? -1 : a.risk > b.risk ? 1 : 0))
}

/** CSV·화면에 적는 조치 한 줄 — 엣지가 보낸 말 그대로(`장치 명령`). */
export const actionText = (a: FieldRiskAction): string => actionKey(a)

/** 거부 조치 한 줄 — `장치 명령(누가 막았나)`. */
export const rejectedText = (a: FieldRiskAction): string => `${actionKey(a)}(${a.rejected_by ?? ""})`

// ─── CSV ─────────────────────────────────────────────────────────────────────

/** CSV 머리 — ko 고정, 순서 고정(설계서 docs/plans/ofdf-m5-m7.md 2장). */
export const CASES_CSV_HEADER = [
  "사례번호", "베드", "위험유형", "최고등급", "시작(KST)", "끝(KST)", "지속(시간)", "판단 수",
  "최고등급 시각(KST)", "신뢰도 최저", "신뢰도 평균", "예상 발생시각(KST)", "근거1", "근거2", "근거3",
  "기온", "초관부온도", "상대습도", "엽면습윤", "일사", "강수", "토양수분", "토양수분지수", "풍속",
  "실행 조치(그 시각의 전체 조치)", "권고 조치(그 시각의 전체 조치)", "거부 조치(사유)", "모델버전", "기간 밖 이어짐", "진행 중",
] as const

const CSV_ENV_KEYS = [
  "t_air", "canopy_temp", "rh", "leaf_wetness", "solar_w", "rain", "soil_moisture", "soil_index", "wind_speed",
] as const

const pad2 = (n: number) => String(n).padStart(2, "0")
/** ISO → `YYYY-MM-DD HH:mm`(KST). 한국은 일광절약시간이 없어 고정 +9시간이면 된다. */
export function kstMinute(iso: string | null): string {
  if (!iso) return ""
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ""
  const d = new Date(t + 9 * HOUR_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

const round = (v: number | null, digits: number): number | null =>
  v === null || !Number.isFinite(v) ? null : Number(v.toFixed(digits))

function evidenceText(e: FieldRiskEvidence | undefined, names?: Record<string, string>): string {
  if (!e) return ""
  // 엣지가 붙인 말 → 환경 항목 사전 → 피처 이름 그대로.
  const name = e.label ?? names?.[e.feature] ?? e.feature
  return e.value === null || !Number.isFinite(e.value) ? name : `${name} ${Number(e.value.toFixed(2))}`
}

export interface CasesCsvLabels {
  tankName: string
  /** ko 고정 — 위험유형·등급 이름. */
  risk: Record<FieldRiskType, string>
  level: readonly string[]
  /** 근거에 엣지가 붙인 말이 없을 때 쓰는 환경 항목 이름(ko). */
  env?: Record<string, string>
}

/** 사례 → CSV 줄(머리 제외). 줄 순서는 받은 그대로, 사례번호는 1부터.
 *  칸을 글로 만드는 일(따옴표·수식 주입 방지)은 lib/admin-readings.ts 의 toCsv 가 한다. */
export function casesCsvRows(cases: FieldCase[], labels: CasesCsvLabels): (string | number | null)[][] {
  return cases.map((c, i) => [
    i + 1,
    labels.tankName,
    labels.risk[c.risk] ?? c.risk,
    labels.level[c.peakLevel] ?? String(c.peakLevel),
    kstMinute(c.start),
    kstMinute(c.end),
    round(c.durationHours, 2),
    c.judgedCount,
    kstMinute(c.peakAt),
    round(c.confidenceMin, 3),
    round(c.confidenceMean, 3),
    kstMinute(c.firstExpectedOnset),
    evidenceText(c.evidence[0], labels.env),
    evidenceText(c.evidence[1], labels.env),
    evidenceText(c.evidence[2], labels.env),
    ...CSV_ENV_KEYS.map((k) => {
      const v = c.environmentAtPeak[k]
      return typeof v === "number" && Number.isFinite(v) ? v : null
    }),
    c.executed.map(actionText).join("; "),
    c.advisory.map(actionText).join("; "),
    c.rejected.map(rejectedText).join("; "),
    c.modelVersions.join("; "),
    c.openStart ? "예" : "아니오",
    c.ongoing ? "예" : "아니오",
  ])
}

/** `ofdf_위험사례_<베드>_<from>_<to>.csv` — 날짜는 KST. 파일 이름에 못 쓰는 글자는 `_`. */
export function casesCsvFilename(tankName: string, fromIso: string, toIso: string): string {
  const safe = tankName.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || "bed"
  return `ofdf_위험사례_${safe}_${kstMinute(fromIso).slice(0, 10)}_${kstMinute(toIso).slice(0, 10)}.csv`
}
