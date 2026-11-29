/**
 * /api/reactor/* 응답 형태. 서버 라우트와 화면이 함께 본다(형태가 어긋나면 컴파일에서 걸린다).
 * 키는 snake_case — 같은 앱의 /api/mrv 와 맞춘다.
 */

import type { RecipeParams } from "./params"
import type { BatchStats, KpiBaseline, KpiResult } from "./stats"
import type { ConditionKind, Directive, Severity } from "./engine"

export type Role = "owner" | "operator" | "viewer"
export type AuthMe = { org_id: string; org_name: string | null; role: Role; user_id: string }

export type Reactor = { id: string; name: string; volume_l: number | null; note: string | null }

export type Reading = {
  time: string
  ph: number | null; temp_c: number | null; rpm: number | null
  feed_metal: number | null; feed_naoh: number | null; feed_nh3: number | null
}

/** 그래프용(구간 평균). ph_min/ph_max 는 구간 안의 최소·최대 — 평균에 묻힌 이탈을 보이게 한다. */
export type SeriesPoint = Reading & { ph_min: number | null; ph_max: number | null; n: number }
export type SeriesResponse = { reactor_id: string; from: string; to: string; bucket_s: number; points: SeriesPoint[] }

export type BatchStatus = "running" | "completed" | "aborted"
export type Verdict = "pass" | "conditional" | "discard"

export type Batch = {
  id: string; reactor_id: string; reactor_name: string; batch_no: string
  recipe_id: string | null; recipe_name: string; recipe_version: number
  status: BatchStatus; verdict: Verdict | null
  started_at: string; ended_at: string | null; note: string | null
}
/** 목록 한 줄. stats 는 끝난 배치에만 있다(끝날 때 굳힌 값). */
export type BatchListItem = Batch & { stats: BatchStats | null; alarm_count: number }
export type BatchListResponse = { batches: BatchListItem[] }

export type Alarm = {
  id: string; reactor_id: string; reactor_name: string; batch_id: string | null; batch_no: string | null
  kind: ConditionKind; severity: Severity
  occurred_at: string; resolved_at: string | null
  detected_value: number | null; limit_value: number | null
  message: string; action: string | null
  acked_at: string | null; acked_by_email: string | null
}
export type AlarmListResponse = { alarms: Alarm[] }

export type BatchReport = {
  batch: Batch
  params: RecipeParams
  /** 도는 중이면 지금까지의 집계, 끝났으면 끝날 때 굳힌 집계. */
  stats: BatchStats | null
  stats_frozen: boolean
  alarms: Alarm[]
  started_by_email: string | null
  ended_by_email: string | null
}

export type ReactorOverview = {
  reactor: Reactor
  /** 마지막으로 받은 값. 한 번도 못 받았으면 null. */
  latest: Reading | null
  /** 마지막 수신 뒤 지난 시간(초). 값이 오래됐는지 화면이 판단한다. */
  latest_age_s: number | null
  batch: Batch | null
  params: RecipeParams | null
  stats: BatchStats | null
  /** 지금 서버가 판단한 상태. 도는 배치가 없으면 null. */
  directive: Directive | null
  open_alarms: Alarm[]
  recent_alarms: Alarm[]
}
export type ReactorListResponse = { reactors: Reactor[] }

export type RecipeVersion = { id: string; version: number; params: RecipeParams; rationale: string; created_at: string; created_by_email: string | null }
export type Recipe = { id: string; name: string; current_version: number; archived: boolean; created_at: string; in_use: boolean; params: RecipeParams | null }
export type RecipeListResponse = { recipes: Recipe[] }
export type RecipeDetail = { recipe: Recipe; versions: RecipeVersion[] }

export type KpiResponse = { from: string; to: string; kpi: KpiResult; baseline: KpiBaseline | null }
export type SettingsResponse = { baseline: KpiBaseline | null; updated_at: string | null }

export type Device = { id: string; reactor_id: string; reactor_name: string; label: string | null; revoked: boolean; created_at: string; last_used_at: string | null }
export type DeviceListResponse = { devices: Device[] }

// ── 요청 본문 ──
export type CreateReactorBody = { name: string; volume_l?: number | null; note?: string | null }
export type CreateRecipeBody = { name: string; params: RecipeParams; rationale: string }
export type AddRecipeVersionBody = { params: RecipeParams; rationale: string }
export type StartBatchBody = { reactor_id: string; recipe_id: string; note?: string | null }
export type EndBatchBody = { outcome: "completed" | "aborted"; verdict?: Verdict | null; note?: string | null }
export type ClaimDeviceBody = { code: string; reactor_id: string; label?: string | null }
