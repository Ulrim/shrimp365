import { ENV_KEYS, type EnvParamKey, type EnvEach } from "@/lib/env-params"
import { supabase, DbFarm, DbTank, DbWaterQuality, DbJournalEntry, DbSensorDevice, DbProductionCycle, DbGrowthSample, DbCycleCost, DbCycleHarvest, DbInventoryItem, DbInventoryTransaction } from "@/lib/supabase"
import { Farm, Tank, WaterQualityReading, PowerReading, JournalEntry, DiagnosisResult, Alert, SensorDevice, ProductionCycle, GrowthSample, CycleCost, CycleHarvest, InventoryItem, InventoryTransaction, FieldRiskJudgement, FieldMonthlyReport } from "@/types"
import { checkThresholds, checkRecipe, hasRecipe, resolvableParameters, checkAgriStops, resolvableAgriStops, planMissingInputAlerts, MISSING_INPUT_PARAMETER, type TankRecipe, type FarmProfile } from "@/lib/thresholds"
import { PLAN_LIMITS, type Plan } from "@/lib/plans"
import { isTestAccount } from "@/lib/mock-data"
import { isMissingColumnError } from "@/lib/wq-source"
import type { ControlStateRow } from "@/lib/power-remote"
import type { IrrigationReading } from "@/lib/irrigation"
import { readEnvRows, type EnvPageResult, type EnvReadResult } from "@/lib/env-csv"

// ─────────────────────────────────────────────
// 타입 변환 헬퍼
// ─────────────────────────────────────────────
function toFarm(f: DbFarm, tankCount = 0): Farm {
  return {
    ...f,
    owner_name: f.owner_name ?? "",
    // 마이그레이션 전이면 컬럼이 없어 undefined 로 온다. null 로 맞춰 둔다.
    latitude: f.latitude ?? null,
    longitude: f.longitude ?? null,
    // 마이그레이션 전이면 컬럼이 없다. 기본은 언제나 새우 양식이다.
    farm_type: f.farm_type ?? "shrimp",
    tank_count: tankCount,
  }
}

/** 조인해 온 farms 행에서 농장 유형을 뽑는다.
 *  Supabase 조인 결과는 카디널리티에 따라 객체 또는 배열로 온다.
 *  마이그레이션 전 DB 에는 farm_type 칸이 없어 undefined 로 오므로 새우로 본다. */
function joinedFarmType(row: { farms?: unknown }): "shrimp" | "agriculture" {
  const joined = row.farms
  const farm = Array.isArray(joined) ? joined[0] : joined
  return (farm as { farm_type?: string } | undefined)?.farm_type === "agriculture"
    ? "agriculture"
    : "shrimp"
}

/** 조인해 온 `tanks(name, farms(*))` 에서 그 수조가 속한 농장의 유형을 뽑는다.
 *
 *  알림·일지처럼 수조를 참조하는 목록이 **자기 축을 스스로 들고 오게** 하는
 *  공통 경로다. 화면 쪽에서 tank_id → 수조 목록 → farm_type 으로 되짚지
 *  않아도 되고, 이미 있던 `tanks(name)` 조인을 넓히는 것이라 조회는 한 번도
 *  늘지 않는다. 수조 목록을 들고 있지 않은 화면(알림 패널)도 판정할 수 있다.
 *
 *  `farms(*)` 로 받는 이유는 getAllTanks 와 같다 — 마이그레이션 전 DB 에는
 *  farm_type 칸이 없어 이름으로 집으면 쿼리 전체가 400 으로 죽는다.
 *
 *  조인이 비면(수조가 지워진 알림 등) undefined 를 준다. "모르는 것"과
 *  "새우인 것"을 구분해 두고, 읽는 쪽(각 뷰의 farm_type 필터)이 새우로 본다. */
function joinedTankFarmType(joined: unknown): "shrimp" | "agriculture" | undefined {
  const tank = Array.isArray(joined) ? joined[0] : joined
  if (!tank) return undefined
  return joinedFarmType(tank as { farms?: unknown })
}

function toTank(t: DbTank, farmType?: "shrimp" | "agriculture"): Tank {
  return {
    ...t,
    // 농장 유형은 조인해 온 경우에만 싣는다. 조인 없는 경로에서 "shrimp" 를
    // 기본으로 채우면 "모르는 것"과 "새우인 것"이 구분되지 않는다.
    ...(farmType ? { farm_type: farmType } : {}),
    stocking_date: t.stocking_date ?? null,
    harvest_date: t.harvest_date ?? null,
    tank_type: t.tank_type ?? "노지",
    // 양액 레시피 — 미설정(NULL)과 마이그레이션 전(undefined)을 같게 다룬다.
    target_ec: t.target_ec ?? null,
    ec_tolerance: t.ec_tolerance ?? 100,
    target_ph: t.target_ph ?? null,
    ph_tolerance: t.ph_tolerance ?? 0.5,
  }
}

/** 수질 측정 칸 — 이 중 하나라도 있으면 '수질 기록' 이다(환경·기상만 든 줄과 가른다). */
const WATER_COLS = [
  "temperature", "ph", "do_level", "salinity", "conductivity", "flow_rate", "diff_pressure",
  "ammonia", "nitrite", "nitrate", "alkalinity", "turbidity",
] as const

function toWaterQuality(w: DbWaterQuality): WaterQualityReading {
  return {
    id: w.id,
    tank_id: w.tank_id,
    device_id: w.device_id ?? null,
    temperature: w.temperature ?? 0,
    ph: w.ph ?? 0,
    do_level: w.do_level ?? 0,
    salinity: w.salinity ?? 0,
    ammonia: w.ammonia ?? 0,
    nitrite: w.nitrite ?? 0,
    nitrate: w.nitrate ?? 0,
    alkalinity: w.alkalinity ?? 0,
    turbidity: w.turbidity ?? 0,
    // 전도도는 안 쓰는 농장이 대부분이라 0 으로 채우지 않는다 —
    // 0 으로 두면 "쟀는데 0" 과 "안 쟀다" 가 구분되지 않는다.
    conductivity: w.conductivity ?? null,
    // 유량·차압도 전도도와 같은 이유로 0 을 채우지 않는다.
    flow_rate: w.flow_rate ?? null,
    diff_pressure: w.diff_pressure ?? null,
    // 환경·기상 — 안 재는 장비가 대부분이라 역시 0 을 채우지 않는다.
    ...Object.fromEntries(ENV_KEYS.map(k => [k, w[k] ?? null])),
    recorded_at: w.recorded_at,
    created_at: w.created_at,
  }
}

// ─────────────────────────────────────────────
// FARMS
// ─────────────────────────────────────────────
export async function getFarms(): Promise<Farm[]> {
  const { data, error } = await supabase
    .from("farms")
    .select("*, tanks(count)")
    .order("created_at", { ascending: true })

  if (error) throw error
  return (data || []).map((f: DbFarm & { tanks: { count: number }[] }) =>
    toFarm(f, f.tanks?.[0]?.count ?? 0)
  )
}

// farm_type 은 정의된 경우에만 insert 에 싣는다 — 마이그레이션 전 DB 에서
// 새우 계정의 농장 추가가 "없는 컬럼" 오류로 막히면 안 된다.
export async function createFarm(values: { name: string; location?: string; area?: number; owner_name?: string; latitude?: number | null; longitude?: number | null; farm_type?: "shrimp" | "agriculture" }) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("로그인이 필요합니다.")

  const { data: profile } = await supabase.from("profiles").select("plan").eq("id", user.id).single()
  const plan: Plan = isTestAccount(user.email) ? "pro" : ((profile?.plan as Plan) || "free")
  const limit = PLAN_LIMITS[plan].farms

  const { count } = await supabase.from("farms").select("*", { count: "exact", head: true }).eq("user_id", user.id)
  if (limit !== Infinity && (count ?? 0) >= limit) {
    throw new Error(`현재 플랜(${plan.toUpperCase()})에서는 양식장을 최대 ${limit}개까지 등록할 수 있습니다. 업그레이드하려면 /pricing 페이지를 방문하세요.`)
  }

  const { farm_type, ...rest } = values
  const { data, error } = await supabase
    .from("farms")
    .insert({ ...rest, ...(farm_type !== undefined ? { farm_type } : {}), user_id: user.id })
    .select()
    .single()

  if (error) throw error
  return toFarm(data)
}

export async function updateFarm(id: string, values: Partial<{ name: string; location: string; owner_name: string; area: number; latitude: number | null; longitude: number | null; farm_type: "shrimp" | "agriculture" }>) {
  const { data, error } = await supabase
    .from("farms")
    .update(values)
    .eq("id", id)
    .select()
    .single()

  if (error) throw error
  return toFarm(data)
}

export async function deleteFarm(id: string) {
  const { error } = await supabase.from("farms").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// TANKS
// ─────────────────────────────────────────────
export async function getTanksByFarm(farmId: string): Promise<Tank[]> {
  const { data, error } = await supabase
    .from("tanks")
    .select("*")
    .eq("farm_id", farmId)
    .order("name", { ascending: true })

  if (error) throw error
  // 화살표로 감싼다 — `.map(toTank)` 는 두 번째 인자로 index 를 넘긴다.
  return (data || []).map(t => toTank(t))
}

export async function getAllTanks(): Promise<Tank[]> {
  // farms 조인은 원래 RLS 용이었다. 여기에 농장 유형을 함께 실어, 화면이
  // "이 수조가 지금 이 화면(URL)에 속하는가"를 판단할 수 있게 한다.
  //
  // farm_type 을 이름으로 집지 않고 `*` 로 받는 이유: 마이그레이션 전 DB 에는
  // 그 칸이 없어 이름을 집으면 쿼리 전체가 400 으로 죽는다. 그러면 기존 새우
  // 계정의 수조 목록이 통째로 사라진다.
  const { data, error } = await supabase
    .from("tanks")
    .select("*, farms!inner(*)")
    .order("name", { ascending: true })

  if (error) throw error
  return (data || []).map(t => toTank(t, joinedFarmType(t)))
}

export async function createTank(values: {
  farm_id: string
  name: string
  volume: number
  stocking_density: number
  shrimp_count: number
  cycle_day?: number
  stocking_date?: string | null
  harvest_date?: string | null
  tank_type?: "노지" | "실내" | "반실내"
  /** 양액 레시피(농업 모드) — µS/cm. 정의된 경우에만 insert 에 실린다. */
  target_ec?: number | null
  ec_tolerance?: number
  target_ph?: number | null
  ph_tolerance?: number
  // 반환이 void 인 이유는 아래 주석 참고.
}): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("로그인이 필요합니다.")

  const { data: profile } = await supabase.from("profiles").select("plan").eq("id", user.id).single()
  const plan: Plan = isTestAccount(user.email) ? "pro" : ((profile?.plan as Plan) || "free")
  const limit = PLAN_LIMITS[plan].tanksPerFarm

  if (limit !== Infinity) {
    const { count } = await supabase.from("tanks").select("*", { count: "exact", head: true }).eq("farm_id", values.farm_id)
    if ((count ?? 0) >= limit) {
      throw new Error(`현재 플랜(${plan.toUpperCase()})에서는 양식장당 수조를 최대 ${limit}개까지 등록할 수 있습니다. 업그레이드하려면 /pricing 페이지를 방문하세요.`)
    }
  }

  // 일부러 아무것도 돌려주지 않는다. 이 select 에는 farms 조인이 없어
  // toTank() 가 farm_type 을 채울 수 없고, 그 객체를 축 필터가 걸린 목록에
  // 낙관적으로 꽂으면 방금 만든 수조가 화면에서 사라진다 — 일지에서 세 번
  // 터진 그 버그다(개정 4). 조인 없는 경로에 "shrimp" 를 채워 넣는 것은
  // "모르는 것"과 "새우인 것"을 뭉개므로 하지 않는다. 호출부는 전부 저장 후
  // 재조회하므로 반환이 필요 없다. 필요해지면 이 select 에 farms(*) 를 달 것.
  const { error } = await supabase.from("tanks").insert(values)
  if (error) throw error
}

export async function updateTank(id: string, values: Partial<DbTank>): Promise<void> {
  // createTank 와 같은 이유로 반환하지 않는다.
  const { error } = await supabase.from("tanks").update(values).eq("id", id)
  if (error) throw error
}

export async function deleteTank(id: string) {
  const { error } = await supabase.from("tanks").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// WATER QUALITY
// ─────────────────────────────────────────────
// deviceId 를 주면 그 센서(기기)가 잰 값만 돌려준다. 없으면 수조 전체(합산).
//
// Supabase API 는 요청당 최대 1,000행만 준다. 센서 여러 대가 분 단위로 올리면
// 7일치는 수만 행이라, 예전처럼 "오래된 순 + 상한" 으로 받으면 화면이
// 가장 오래된 일부만 보게 된다(최신 값·센서 표시가 영영 안 보이는 버그).
// 그래서 ① DB 함수 wq_series(구간 평균으로 압축, 전 구간 커버)를 먼저 쓰고,
// ② 함수가 아직 없으면(마이그레이션 전) 최신 순으로 1,000행을 받아 뒤집는다
//    — 이 경우 구간이 길면 최근 것부터 보이는 게 옳다.
type WqSeriesRow = {
  recorded_at: string; device_id: string | null
  temperature: number | null; ph: number | null; do_level: number | null
  salinity: number | null; ammonia: number | null; nitrite: number | null
  nitrate: number | null; alkalinity: number | null; turbidity: number | null
  conductivity?: number | null
  flow_rate?: number | null
  diff_pressure?: number | null
} & Partial<Record<EnvParamKey, number | null>>  // environment_readings.sql 판부터 함께 온다

export async function getWaterQuality(tankId: string, hours = 168, deviceId?: string | null): Promise<WaterQualityReading[]> {
  // ① 구간 평균 시리즈 (전 구간 커버, 행 수 상한 안전)
  const { data: series, error: rpcError } = await supabase.rpc("wq_series", {
    p_tank: tankId,
    p_hours: hours,
    p_device: deviceId ?? null,
  })
  if (!rpcError && Array.isArray(series)) {
    return (series as WqSeriesRow[]).map(r => toWaterQuality({
      id: `${r.recorded_at}:${r.device_id ?? "manual"}`,
      tank_id: tankId,
      device_id: r.device_id,
      temperature: r.temperature, ph: r.ph, do_level: r.do_level,
      salinity: r.salinity, ammonia: r.ammonia, nitrite: r.nitrite,
      nitrate: r.nitrate, alkalinity: r.alkalinity, turbidity: r.turbidity,
      conductivity: r.conductivity ?? null,
      flow_rate: r.flow_rate ?? null,
      diff_pressure: r.diff_pressure ?? null,
      // 환경·기상 — 이 칸을 빼먹으면 대시보드 "환경·기상" 카드가 늘 비어 보인다.
      ...Object.fromEntries(ENV_KEYS.map(k => [k, r[k] ?? null])),
      recorded_at: r.recorded_at,
      created_at: r.recorded_at,
    }))
  }

  // ② 폴백 — 최신 순 1,000행을 받아 시간순으로 뒤집는다.
  const since = new Date(Date.now() - hours * 3_600_000).toISOString()
  let query = supabase
    .from("water_quality_readings")
    .select("*")
    .eq("tank_id", tankId)
    .gte("recorded_at", since)
  if (deviceId) query = query.eq("device_id", deviceId)

  const { data, error } = await query.order("recorded_at", { ascending: false }).limit(1000)

  if (error) throw error
  return (data || []).map(toWaterQuality).reverse()
}

/** 베드의 분전반 전력 회로 기록(최근 hours 시간, 오래된 것부터).
 *  power_readings.sql 을 아직 안 돌린 DB 면 빈 배열 — 카드가 안 뜰 뿐 화면은 멀쩡하다. */
export async function getPowerReadings(tankId: string, hours = 24): Promise<PowerReading[]> {
  const since = new Date(Date.now() - hours * 3_600_000).toISOString()
  const { data, error } = await supabase
    .from("power_readings")
    .select("tank_id, circuit_id, circuit_type, state, power_w, current_a, voltage_v, energy_today_kwh, device_temp, recorded_at")
    .eq("tank_id", tankId)
    .gte("recorded_at", since)
    .order("recorded_at", { ascending: false })
    .limit(1000)   // API 상한 — 최신 순으로 받아야 회로가 많아도 지금 값이 잘리지 않는다(getWaterQuality ② 와 같은 이유)
  if (error) return []
  const rows = ((data || []) as PowerReading[]).reverse()
  // 상한에 걸렸으면 가장 오래된 시각의 묶음은 일부 회로만 들어왔을 수 있다(인입 없이 분기 몇 개만 등) —
  // 그 점을 그래프 첫 점으로 쓰면 전체 전력이 뚝 떨어져 보인다. 그 시각 줄을 통째로 버린다.
  if (rows.length >= 1000) {
    const oldest = rows[0].recorded_at
    return rows.filter(r => r.recorded_at !== oldest)
  }
  return rows
}

/** 수조·베드의 관수 밸브 기록(최근 hours 시간, 오래된 것부터). 없거나 irrigation_readings.sql 전이면 []. */
export async function getIrrigationReadings(tankId: string, hours = 24): Promise<IrrigationReading[]> {
  const since = new Date(Date.now() - hours * 3_600_000).toISOString()
  const { data, error } = await supabase
    .from("irrigation_readings")
    .select("valve_id, state, flow_lpm, volume_today_l, recorded_at")
    .eq("tank_id", tankId)
    .gte("recorded_at", since)
    .order("recorded_at", { ascending: false })
    .limit(1000)   // 최신 순으로 받아야 밸브가 많아도 지금 값이 잘리지 않는다
  if (error) return []
  return ((data || []) as IrrigationReading[]).reverse()
}

/** 수조·베드에 붙은 장비들의 전력 제어 상태(power_remote.sql). 없거나 SQL 전이면 [] — 카드는 버튼 없이 그린다. */
export async function getPowerControl(tankId: string): Promise<ControlStateRow[]> {
  const { data, error } = await supabase
    .from("power_control_state")
    .select("device_id, control, updated_at")
    .eq("tank_id", tankId)
  if (error) return []
  return (data || []) as ControlStateRow[]
}

/** 일적산광량(DLI)용 광량 — 최근 8일을 30분 구간 평균으로(lib/agri-dli.ts).
 *  p_hours 192 / p_max_points 384 → 구간 1,800초. 한국 0시가 구간 경계에 맞는다(UTC 시각 경계와 같다).
 *  wq_series 가 없거나 ppfd 칸 전(ppfd.sql 미실행)이면 빈 목록. */
export async function getPpfdSeries(tankId: string): Promise<{ recorded_at: string; ppfd: number | null }[]> {
  const { data, error } = await supabase.rpc("wq_series", { p_tank: tankId, p_hours: 192, p_device: null, p_max_points: 384 })
  if (error || !Array.isArray(data)) return []
  return (data as { recorded_at: string; ppfd?: number | null }[])
    .filter(r => typeof r.ppfd === "number")
    .map(r => ({ recorded_at: r.recorded_at, ppfd: r.ppfd as number }))
}

/** 베드의 센서별 환경 값 기록(최근 hours 시간, 오래된 것부터). 없거나 env_sensors.sql 전이면 [].
 *  env_sensors 칸은 wq_series 가 돌려주지 않는다(구간 평균으로 묶을 수 없다) — 따로 읽는다.
 *  장비가 5분마다 올리므로 24시간이 288줄이다. API 상한(1,000행) 때문에 최신 순으로 받아 뒤집는다. */
export async function getEnvSensorSeries(tankId: string, hours = 24): Promise<{ each: EnvEach; recorded_at: string }[]> {
  const since = new Date(Date.now() - hours * 3_600_000).toISOString()
  const { data, error } = await supabase
    .from("water_quality_readings")
    .select("env_sensors, recorded_at")
    .eq("tank_id", tankId)
    .not("env_sensors", "is", null)
    .gte("recorded_at", since)
    .order("recorded_at", { ascending: false })
    .limit(1000)
  if (error || !data) return []
  return (data as { env_sensors: EnvEach | null; recorded_at: string }[])
    .filter(r => r.env_sensors)
    .map(r => ({ each: r.env_sensors as EnvEach, recorded_at: r.recorded_at }))
    .reverse()
}

/** 베드의 환경·기상 **원자료 행**을 기간으로 읽는다 — 환경·기상 카드의 CSV 내려받기.
 *
 *  화면 추세(getWaterQuality)와 달리 wq_series 를 쓰지 않는다 — 구간 평균이 아니라 장비가 올린
 *  줄 그대로다. 환경 값이 하나라도 있는 줄만, `[fromIso, toIso]`, 측정시각 오름차순.
 *  API 가 한 번에 1,000행까지만 주므로 (측정시각, id) 다음부터 쪽을 넘기며 빈 쪽이 올 때까지 읽고, 상한(50만 행)을 넘으면
 *  행 없이 `too_many` 를 돌려준다(조용히 자르지 않는다 — lib/env-csv.ts readEnvRows).
 *  canopy_temp·env_sensors 칸이 아직 없는 DB 에서는 그 칸만 빼고 읽는다.
 *  RLS 적용 — 로그인한 사용자가 볼 수 있는 줄만 온다(소유자·열람자). */
export async function getEnvRawRange(
  tankId: string, fromIso: string, toIso: string,
  onProgress?: (read: number, total: number | null) => void,
): Promise<EnvReadResult> {
  // or= 안의 값은 따옴표로 싼다 — 시각의 `:` `.` `+`, id 의 `-` 가 PostgREST 구분자와 섞이지 않게.
  const q = (v: string) => `"${v.replace(/["\\]/g, "\\$&")}"`
  return readEnvRows(async (cols, after, limit) => {
    const envCols = cols.filter(c => (ENV_KEYS as readonly string[]).includes(c))
    let query = supabase
      .from("water_quality_readings")
      // 전체 행 수는 첫 쪽에서만 센다 — 상한을 넘으면 읽기 전에 그만두고, 진행 표시의 분모로 쓴다.
      .select(["id", "device_id", "recorded_at", ...cols].join(","), after === null ? { count: "exact" } : undefined)
      .eq("tank_id", tankId)
      .gte("recorded_at", fromIso)
      .lte("recorded_at", toIso)
      // 수질 값만 있는 줄은 서버에서 거른다 — 수질을 자주 올리는 베드에서 상한을 헛되이 채우지 않게.
      .or(envCols.map(c => `${c}.not.is.null`).join(","))
    // 마지막으로 읽은 줄 다음부터 — 자리(offset)로 넘기면 읽는 사이 끼어든 줄만큼 끝이 빠진다.
    if (after) {
      const at = q(after.recorded_at), id = q(after.id)
      query = query.or(`recorded_at.gt.${at},and(recorded_at.eq.${at},id.gt.${id})`)
    }
    const res = await query
      .order("recorded_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(limit)
    return res as unknown as EnvPageResult
  }, { onProgress })
}

export async function getLatestWaterQuality(tankId: string, deviceId?: string | null): Promise<WaterQualityReading | null> {
  // 수질 칸이 하나라도 있는 줄만 — 수질 센서 없이 환경·기상만 올리는 장비(노지)의 줄이
  // 마지막이면 최신 EC·pH 가 0·미측정으로 깜빡인다(같은 베드에 양액 장비가 함께 있을 때).
  let query = supabase
    .from("water_quality_readings")
    .select("*")
    .eq("tank_id", tankId)
    .or(WATER_COLS.map(c => `${c}.not.is.null`).join(","))
  if (deviceId) query = query.eq("device_id", deviceId)

  const { data, error } = await query
    .order("recorded_at", { ascending: false })
    .limit(1)
    // 값이 아직 없는 베드(막 연결한 기기)는 흔하다 — single() 은 그때마다 406 을 콘솔에 남긴다.
    .maybeSingle()

  if (error || !data) return null
  return toWaterQuality(data)
}

/** 한 번의 조회에 넣는 수조 id 수(URL 길이). */
const TANK_ID_CHUNK = 100
/** 묶음 조회가 실패했을 때만 쓰는 수조별 조회의 상한(수조마다 조회 1회 — 폭주 방지). */
const MAX_LAST_READING_FALLBACK = 24

/**
 * 수조별 **마지막 기록 시각**만 가볍게 읽는다 — 홈·대시보드·농장 화면이 "측정 전"과 "N분 전"을
 * 가릴 때 쓴다(lib/device-offline.ts 의 tankFreshness).
 *
 * 돌려주는 값: 시각 문자열 = 기록 있음, `null` = 조회했지만 기록 없음(측정 전),
 * **키 없음** = 조회하지 못함(모름 — 화면은 예전처럼 그린다). 모름을 null 로 뭉개면
 * 조회가 한 번 실패했다고 멀쩡한 수조가 "측정 전"으로 바뀐다.
 *
 * 수조가 몇 개든 **묶음당 조회 1회**다: 수조에 측정 기록을 끼워 읽되(water_quality_readings.tank_id
 * 외래키) 끼운 쪽을 최신순 1줄로 자른다. PostgREST 는 끼운 표의 order·limit 을 수조마다 따로
 * 적용한다(idx_wqr_tank_recorded 를 탄다). 예전에는 수조마다 한 번씩 조회하고 24개에서 끊어서,
 * 그 뒤 수조는 측정값이 없어도 "정상"으로 남았다.
 */
export async function getLastReadingTimes(tankIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  const failed: string[] = []
  for (let i = 0; i < tankIds.length; i += TANK_ID_CHUNK) {
    const ids = tankIds.slice(i, i + TANK_ID_CHUNK)
    const { data, error } = await supabase
      .from("tanks")
      .select("id, water_quality_readings(recorded_at)")
      .in("id", ids)
      .order("recorded_at", { referencedTable: "water_quality_readings", ascending: false })
      .limit(1, { referencedTable: "water_quality_readings" })
    if (error) { failed.push(...ids); continue }
    for (const row of (data ?? []) as { id: string; water_quality_readings: unknown }[]) {
      // 끼운 쪽이 배열이 아니면(예상 밖 모양) "기록 없음"으로 단정하지 않고 모름으로 둔다.
      if (!Array.isArray(row.water_quality_readings)) continue
      const first = row.water_quality_readings[0] as { recorded_at?: string } | undefined
      out[row.id] = first?.recorded_at ?? null
    }
  }
  // 묶음 조회가 실패한 수조만 예전 방식(수조마다 1회)으로 읽는다. 상한을 넘는 몫은 모름으로 남는다.
  await Promise.all(failed.slice(0, MAX_LAST_READING_FALLBACK).map(async id => {
    const { data, error } = await supabase
      .from("water_quality_readings")
      .select("recorded_at")
      .eq("tank_id", id)
      .order("recorded_at", { ascending: false })
      .limit(1)
    if (error) return
    out[id] = (data?.[0]?.recorded_at as string | undefined) ?? null
  }))
  return out
}

export async function insertWaterQuality(
  tankId: string,
  values: Omit<WaterQualityReading, "id" | "tank_id" | "created_at">
) {
  // 손으로 적은 기록이라는 표시(source='manual') — 관리자 콘솔이 수기 기록을 가려 본다.
  // source 칸은 supabase/migrations/wq_source.sql 로 생긴다. 실행 전 DB 에서는 칸이
  // 없어 insert 가 실패하므로, 그때만 source 를 빼고 한 번 더 넣는다(수기 입력이 깨지지 않게).
  const row = { ...values, tank_id: tankId }
  let { data, error } = await supabase
    .from("water_quality_readings")
    .insert({ ...row, source: "manual" })
    .select()
    .single()
  if (error && isMissingColumnError(error, "source")) {
    ;({ data, error } = await supabase
      .from("water_quality_readings")
      .insert(row)
      .select()
      .single())
  }

  if (error) throw error

  // 판정 프로필과 베드 레시피를 한 번에 조회한다.
  //
  // 지금까지 이 수동 입력 경로에는 checkRecipe 가 아예 없었다 — 센서로 들어온
  // 값에는 레시피 이탈 알림이 생기는데 손으로 적은 같은 값에는 안 생겼다.
  // 두 경로의 판정이 다르면 농가는 어느 쪽도 믿지 않는다. 대칭으로 맞춘다.
  //
  // 판정 축은 URL 이 아니라 farms.farm_type 이다(설계서 3-5). 조회 실패는
  // 비치명 — profile 은 "shrimp", recipe 는 null 로 남아 기존 흐름 그대로다.
  let recipe: TankRecipe | null = null
  let profile: FarmProfile = "shrimp"
  try {
    const { data: tankRow, error: tankErr } = await supabase
      .from("tanks")
      .select("target_ec, ec_tolerance, target_ph, ph_tolerance, farms!inner(farm_type)")
      .eq("id", tankId)
      .maybeSingle()
    if (tankErr) console.warn("[db] 베드 레시피·농장유형 조회 실패 — shrimp 프로필로 진행:", tankErr.message)
    if (tankRow) {
      recipe = tankRow as TankRecipe
      const joined = (tankRow as { farms?: unknown }).farms
      const farmRow = Array.isArray(joined) ? joined[0] : joined
      if ((farmRow as { farm_type?: string } | undefined)?.farm_type === "agriculture") {
        profile = "agriculture"
      }
      // 레시피는 농업 농장에서만 적용한다 — 센서 경로와 같은 규칙.
      // 농장을 shrimp 로 되돌려도 tanks 의 target_ec/target_ph 는 남고, 새우
      // 농장 폼에는 그 칸이 없어 지울 방법이 없다. 그 잔재를 적용하면 염도
      // 알림이 영구히 사라지고 양식지 pH 가 매번 danger 로 뜬다.
      if (profile !== "agriculture") recipe = null
    }
  } catch { /* 컬럼 없음 등 — 기본값(새우·레시피 없음)으로 진행 */ }

  // Auto-generate alerts and update tank status based on threshold violations
  const globalValues = {
    temperature: values.temperature,
    ph: values.ph,
    do_level: values.do_level,
    salinity: values.salinity,
    ammonia: values.ammonia,
    nitrite: values.nitrite,
    nitrate: values.nitrate,
    alkalinity: values.alkalinity,
    turbidity: values.turbidity,
  }
  // 센서 경로(app/api/sensors/data/route.ts)와 같은 예외 규칙.
  //  - 염도: 레시피가 있는 베드에서는 새우 해수 기준이 오탐이 된다.
  //  - pH: 목표 pH 가 있으면 레시피가 판정을 맡는다. 전역 체크와 둘이 다투면
  //    같은 parameter("pH") 알림이 저장할 때마다 뒤집힌다.
  if (hasRecipe(recipe)) delete (globalValues as { salinity?: number }).salinity
  if (recipe?.target_ph != null) delete (globalValues as { ph?: number }).ph

  // "정지" 사실(유량 0 = 펌프 정지)도 센서 경로와 **같이** 판정한다. 한쪽만 고치면
  // 손으로 "유량 0" 을 적은 농가에는 알림이 안 생기는 새 비대칭이 생긴다.
  // 농업 폼은 빈 칸을 null 로, "0" 은 0 으로 저장한다(agriNumOrNull) — 그 구별이
  // 여기까지 와야 뜻이 있다. 새우 프로필에서는 언제나 빈 배열이다.
  const thresholdAlerts = [
    ...checkThresholds(globalValues, profile),
    ...checkRecipe({ conductivity: values.conductivity ?? undefined, ph: values.ph }, recipe),
    ...checkAgriStops({ flow_rate: values.flow_rate ?? null }, profile),
  ]
  // 같은 항목이 아직 열려 있으면 새 줄을 만들지 않고 그 줄을 갱신한다.
  // 센서 경로(app/api/sensors/data/route.ts)와 **같은 규칙**이다.
  //
  // 이 경로에는 원래 중복 억제도 자동 해제도 없었다. 수동 입력은 하루 몇 번이라
  // 밤새 480건 쌓이는 문제가 없었기 때문이다. 그런데 열린 알림 **개수**를 세는
  // 화면이 생기면서(대시보드 "EC 이탈" 타일) 결과가 달라졌다 — 이탈한 값을
  // 손으로 적을 때마다 개수가 1씩 오르고, 정상값을 적어도 내려가지 않는다.
  // 센서가 없는 베드에서는 다음 수신이 닫아 주지도 않으니 영영 0 이 안 된다.
  // 두 경로의 알림 규칙을 하나로 맞춘다.
  for (const alert of thresholdAlerts) {
    try {
      const { data: open } = await supabase
        .from("alerts")
        .select("id")
        .eq("tank_id", tankId)
        .eq("parameter", alert.parameter)
        .eq("resolved", false)
        .limit(1)
        .maybeSingle()

      if (open) {
        // 이미 알린 상태다. 최신 값과 심각도만 반영한다.
        await supabase
          .from("alerts")
          .update({ type: alert.type, value: alert.value, message: alert.message })
          .eq("id", open.id)
      } else {
        await supabase.from("alerts").insert({
          tank_id: tankId,
          type: alert.type,
          parameter: alert.parameter,
          value: alert.value,
          threshold: alert.threshold,
          message: alert.message,
          resolved: false,
        })
      }
    } catch { /* alert insert failure is non-fatal */ }
  }

  // 범위 안으로 돌아온 항목은 알림을 닫는다. 안 닫으면 위 중복 억제 때문에
  // 다음에 정말 문제가 생겨도 옛 알림만 갱신되고 새로 알리지 않는다.
  //
  // 판정한 항목만 닫는다 — resolvableParameters 가 값 키를 알림 키("수온")로
  // 바꾸면서 "이번에 판정한 것만" 을 함께 거른다. 빈 칸으로 저장된 0 은
  // 판정도 복귀도 아니다(그래서 안 적은 항목이 남의 알림을 닫지 않는다).
  const stillBad = new Set(thresholdAlerts.map(a => a.parameter))
  const recovered = resolvableParameters(globalValues, profile)
    .filter(p => !stillBad.has(p))
  // 레시피 알림은 parameter 가 값 키와 달라("EC"/"pH") 별도 매핑으로 잡는다.
  // 0 은 판정에서 제외했으므로 복귀에서도 제외한다(비대칭이면 전극이 물 밖에
  // 나온 순간 진짜 이탈 알림이 닫힌다).
  const ec = values.conductivity
  if (recipe?.target_ec != null && ec != null && ec !== 0 && !stillBad.has("EC")) {
    recovered.push("EC")
  }
  if (recipe?.target_ph != null && values.ph !== 0 && !stillBad.has("pH")) {
    recovered.push("pH")
  }
  // 펌프가 다시 돌면(유량 > 0) "정지" 알림을 닫는다 — 판정과 같은 조건.
  recovered.push(...resolvableAgriStops({ flow_rate: values.flow_rate ?? null }, profile)
    .filter(p => !stillBad.has(p)))
  // 기록이 다시 들어왔으니 이 수조의 입력 누락 알림도 닫는다. 주기 판정
  // (syncMissingInputAlerts)이 돌 때까지 기다리지 않는다 — 방금 입력한 사람의
  // 화면에 "기록이 없습니다" 가 그대로 남아 있으면 안 된다. 아래 한 번의
  // .in("parameter", …) 에 같이 실어 보낸다.
  recovered.push(MISSING_INPUT_PARAMETER)
  if (recovered.length > 0) {
    try {
      await supabase
        .from("alerts")
        .update({ resolved: true })
        .eq("tank_id", tankId)
        .eq("resolved", false)
        .in("parameter", recovered)
    } catch { /* non-fatal */ }
  }

  // Sync tank status with the worst threshold level from this reading
  const newStatus = thresholdAlerts.some(a => a.type === "danger") ? "danger"
    : thresholdAlerts.some(a => a.type === "warning") ? "warning"
    : "active"
  try {
    await supabase.from("tanks").update({ status: newStatus }).eq("id", tankId)
  } catch { /* non-fatal */ }

  return toWaterQuality(data)
}

// ─────────────────────────────────────────────
// JOURNAL ENTRIES
// ─────────────────────────────────────────────
/** journal_entries 행 → JournalEntry.
 *
 *  조회·생성·수정 세 경로가 **같은 매핑**을 쓰게 한군데로 모은다. 같은
 *  타입인데 경로마다 필드가 있다 없다 하면, 화면의 farm_type 필터가 방금
 *  저장한 일지를 남의 화면 몫으로 보고 목록에서 지워 버린다 — 저장은 됐는데
 *  카드가 사라지니 농가는 다시 쓴다.
 *
 *  farm_type 은 일지 자신의 칸이 아니라 tanks→farms 조인에서 파생한다.
 *  그래서 세 경로 모두 select 에 `tanks(name, farms(*))` 를 실어야 한다.
 *  이미 있던 `tanks(name)` 조인을 넓히는 것이라 조회는 한 번도 늘지 않고,
 *  `farms(*)` 로 받는 이유는 getAllTanks 와 같다 — 마이그레이션 전 DB 에는
 *  farm_type 칸이 없어 이름으로 집으면 쿼리 전체가 400 으로 죽는다. */
function toJournalEntry(e: DbJournalEntry & { tanks?: unknown }): JournalEntry {
  return {
    id: e.id,
    tank_id: e.tank_id,
    tank_name: (e.tanks as { name: string } | null)?.name ?? "",
    date: e.date,
    feeding_amount: e.feeding_amount ?? 0,
    feed_type: e.feed_type ?? "",
    feeding_times: e.feeding_times ?? 0,
    mortality_count: e.mortality_count ?? 0,
    water_exchange_rate: e.water_exchange_rate ?? 0,
    microbial_input: e.microbial_input ?? false,
    microbial_type: e.microbial_type ?? undefined,
    microbial_amount: e.microbial_amount ?? null,
    disinfection: e.disinfection ?? false,
    disinfection_type: e.disinfection_type ?? null,
    check_aeration: e.check_aeration ?? false,
    check_filtration: e.check_filtration ?? false,
    check_circulation: e.check_circulation ?? false,
    check_feeding_check: e.check_feeding_check ?? false,
    notes: e.notes ?? undefined,
    created_by: e.created_by ?? "",
    created_at: e.created_at,
    farm_type: joinedTankFarmType(e.tanks),
  }
}

// 세 경로가 같은 조인을 쓴다. 하나만 좁히면 farm_type 이 빠져 축 필터가
// 방금 저장한 일지를 지운다 — 문자열을 나눠 두지 않는 이유다.
const JOURNAL_SELECT = "*, tanks(name, farms(*))"

export async function getJournalEntries(
  tankId?: string,
  limit = 50,
  from?: string,
  to?: string,
  offset = 0
): Promise<JournalEntry[]> {
  let query = supabase
    .from("journal_entries")
    .select(JOURNAL_SELECT)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1)

  if (tankId) query = query.eq("tank_id", tankId)
  if (from) query = query.gte("date", from)
  if (to) query = query.lte("date", to)

  const { data, error } = await query
  if (error) throw error

  return (data || []).map(toJournalEntry)
}

export async function updateJournalEntry(
  id: string,
  values: Partial<Omit<DbJournalEntry, "id" | "created_at" | "created_by">>
): Promise<JournalEntry> {
  const { data, error } = await supabase
    .from("journal_entries")
    .update(values)
    .eq("id", id)
    .select(JOURNAL_SELECT)
    .single()

  if (error) throw error
  return toJournalEntry(data)
}

export async function deleteJournalEntry(id: string) {
  const { error } = await supabase.from("journal_entries").delete().eq("id", id)
  if (error) throw error
}

export async function createJournalEntry(values: Omit<DbJournalEntry, "id" | "created_at" | "created_by">): Promise<JournalEntry> {
  const { data: { user } } = await supabase.auth.getUser()

  const { data, error } = await supabase
    .from("journal_entries")
    .insert({ ...values, created_by: user?.id ?? null })
    .select(JOURNAL_SELECT)
    .single()

  if (error) throw error
  return toJournalEntry(data)
}

// ─────────────────────────────────────────────
// DIAGNOSIS RESULTS
// ─────────────────────────────────────────────
export async function getDiagnoses(
  tankId?: string,
  from?: string,
  to?: string,
  offset = 0,
  limit = 50
): Promise<DiagnosisResult[]> {
  let query = supabase
    .from("diagnosis_results")
    .select("*, tanks(name)")
    .order("tested_at", { ascending: false })
    .range(offset, offset + limit - 1)

  if (tankId) query = query.eq("tank_id", tankId)
  if (from) query = query.gte("tested_at", from)
  if (to) query = query.lte("tested_at", to + "T23:59:59")

  const { data, error } = await query
  if (error) throw error

  return (data || []).map((d) => ({
    id: d.id,
    tank_id: d.tank_id,
    tank_name: (d.tanks as { name: string } | null)?.name ?? "",
    test_type: d.test_type as DiagnosisResult["test_type"],
    result: d.result as DiagnosisResult["result"],
    vibrio_count: d.vibrio_count ?? 0,
    pathogenic_ratio: d.pathogenic_ratio ?? 0,
    risk_level: d.risk_level as DiagnosisResult["risk_level"],
    tested_at: d.tested_at,
    tested_by: d.tested_by ?? "",
    action_taken: d.action_taken ?? undefined,
    notes: d.notes ?? undefined,
  }))
}

export async function updateDiagnosis(
  id: string,
  values: Partial<{
    tank_id: string
    test_type: string
    result: string
    vibrio_count: number
    pathogenic_ratio: number
    risk_level: string
    action_taken: string | null
    notes: string | null
  }>
): Promise<DiagnosisResult> {
  const { data, error } = await supabase
    .from("diagnosis_results")
    .update(values)
    .eq("id", id)
    .select("*, tanks(name)")
    .single()

  if (error) throw error
  return {
    id: data.id,
    tank_id: data.tank_id,
    tank_name: (data.tanks as { name: string } | null)?.name ?? "",
    test_type: data.test_type as DiagnosisResult["test_type"],
    result: data.result as DiagnosisResult["result"],
    vibrio_count: data.vibrio_count ?? 0,
    pathogenic_ratio: data.pathogenic_ratio ?? 0,
    risk_level: data.risk_level as DiagnosisResult["risk_level"],
    tested_at: data.tested_at,
    tested_by: data.tested_by ?? "",
    action_taken: data.action_taken ?? undefined,
    notes: data.notes ?? undefined,
  } as DiagnosisResult
}

export async function deleteDiagnosis(id: string) {
  const { error } = await supabase.from("diagnosis_results").delete().eq("id", id)
  if (error) throw error
}

export async function getDiagnosisCount(): Promise<number> {
  const { count, error } = await supabase
    .from("diagnosis_results")
    .select("*", { count: "exact", head: true })
    .in("risk_level", ["high", "critical"])
  if (error) return 0
  return count ?? 0
}

export async function createDiagnosis(values: {
  tank_id: string
  test_type: string
  result: string
  vibrio_count: number
  pathogenic_ratio: number
  risk_level: string
  action_taken?: string
  notes?: string
}) {
  const { data: { user } } = await supabase.auth.getUser()

  const { data, error } = await supabase
    .from("diagnosis_results")
    .insert({ ...values, tested_by: user?.id ?? null })
    .select("*, tanks(name)")
    .single()

  if (error) throw error
  return {
    id: data.id,
    tank_id: data.tank_id,
    tank_name: (data.tanks as { name: string } | null)?.name ?? "",
    test_type: data.test_type as DiagnosisResult["test_type"],
    result: data.result as DiagnosisResult["result"],
    vibrio_count: data.vibrio_count ?? 0,
    pathogenic_ratio: data.pathogenic_ratio ?? 0,
    risk_level: data.risk_level as DiagnosisResult["risk_level"],
    tested_at: data.tested_at,
    tested_by: data.tested_by ?? "",
    action_taken: data.action_taken ?? undefined,
    notes: data.notes ?? undefined,
  } as DiagnosisResult
}

// ─────────────────────────────────────────────
// ALERTS
// ─────────────────────────────────────────────
export async function getAlerts(onlyActive = true): Promise<Alert[]> {
  let query = supabase
    .from("alerts")
    .select("*, tanks(name, farms(*))")
    .order("created_at", { ascending: false })
    .limit(50)

  if (onlyActive) query = query.eq("resolved", false)

  const { data, error } = await query
  if (error) throw error

  return (data || []).map((a) => ({
    id: a.id,
    tank_id: a.tank_id,
    tank_name: (a.tanks as { name: string } | null)?.name ?? "",
    type: a.type as Alert["type"],
    parameter: a.parameter ?? "",
    value: a.value ?? 0,
    threshold: a.threshold ?? 0,
    message: a.message,
    created_at: a.created_at,
    resolved: a.resolved,
    farm_type: joinedTankFarmType(a.tanks),
  }))
}

export async function resolveAlert(id: string) {
  const { error } = await supabase
    .from("alerts")
    .update({ resolved: true })
    .eq("id", id)
  if (error) throw error
}

export async function createAlert(values: {
  tank_id: string
  type: "danger" | "warning" | "info"
  parameter?: string
  value?: number
  threshold?: number
  message: string
}) {
  const { data, error } = await supabase
    .from("alerts")
    .insert(values)
    .select()
    .single()
  if (error) throw error
  return data
}

// ─────────────────────────────────────────────
// 입력 누락 알림
// ─────────────────────────────────────────────
//
// 이 저장소에는 스케줄러(cron)가 없다. 수질 위험·위험도 상승 알림은 값이
// 들어오는 순간(센서 수신 API·수동 입력)에 만들어지지만, **입력 누락은 아무
// 일도 일어나지 않는 것이 사건**이라 그 방식으로는 영영 만들어지지 않는다.
//
// 그래서 화면이 켜져 있는 동안 브라우저가 대신 돌린다 — 헤더의 알림 폴링
// (components/layout/header.tsx, 60초)에 얹었다. 헤더는 대시보드 전 화면에
// 떠 있어 어느 페이지를 열어도 판정이 돌고, 판정 결과가 곧바로 같은 폴링의
// 다음 조회에 잡힌다.
//
// 다만 60초마다 실제로 훑으면 안 된다. 그래서 두 겹으로 막는다.
//  ① 브라우저 단위 스로틀 — localStorage 에 마지막 실행 시각을 남기고
//     MISSING_INPUT_CHECK_INTERVAL_MIN 안에는 건너뛴다. localStorage 는 같은
//     출처의 모든 탭이 공유하므로 탭을 10개 열어도 시간당 한 번이다.
//  ② 알림 단위 중복 방지 — 센서 수신 경로(app/api/sensors/data/route.ts)와
//     같은 방식으로, 열려 있는 같은 알림이 있으면 새로 만들지 않고 갱신만 한다.
//     ①을 뚫고 두 탭이 동시에 들어오더라도 여기서 걸린다.
//  그래도 정확히 같은 순간에 겹쳐 두 줄이 생겼다면, 다음 판정 때 가장 오래된
//  한 줄만 남기고 나머지를 닫아 스스로 정리한다.
//
// 쓰기는 전부 사용자 세션(anon 키 + RLS)으로 나간다. alerts 의 RLS 정책
// (alerts_all_own)이 본인 수조로 범위를 좁혀 주므로 service-role 이 필요 없다.

/** 한 브라우저에서 입력 누락 판정을 다시 돌리기까지의 최소 간격(분).
 *  72시간을 보는 판정이라 한 시간 늦어도 의미가 달라지지 않는다. */
const MISSING_INPUT_CHECK_INTERVAL_MIN = 60

const MISSING_INPUT_CHECK_KEY = "shrimp365.missing-input-checked-at"

/** 이번 주기에 판정을 돌릴 차례인지. 돌릴 차례면 곧바로 시각을 찍고 true 를
 *  돌려준다 — 비동기 작업을 시작하기 **전에** 자리를 선점해야 다른 탭이
 *  같은 창으로 들어오지 않는다. */
function claimMissingInputCheck(email?: string | null): boolean {
  const who = email ?? ""
  const now = Date.now()
  try {
    const raw = window.localStorage.getItem(MISSING_INPUT_CHECK_KEY)
    if (raw) {
      const sep = raw.lastIndexOf("|")
      const lastWho = sep >= 0 ? raw.slice(0, sep) : ""
      const lastAt = Number(sep >= 0 ? raw.slice(sep + 1) : raw)
      // 계정이 바뀌었으면 남의 기록이다. 기다리지 않고 바로 돌린다.
      if (lastWho === who && Number.isFinite(lastAt) &&
          now - lastAt < MISSING_INPUT_CHECK_INTERVAL_MIN * 60_000) {
        return false
      }
    }
    window.localStorage.setItem(MISSING_INPUT_CHECK_KEY, `${who}|${now}`)
    return true
  } catch {
    // 사생활 보호 모드 등으로 localStorage 를 못 쓰는 브라우저. 스로틀만
    // 포기하고 판정은 돌린다 — 중복은 위 ②가 막는다.
    return true
  }
}

/**
 * 기록이 끊긴 수조를 찾아 입력 누락 알림을 만들고, 돌아온 수조의 알림은 닫는다.
 *
 * 실패는 삼킨다 — 알림 폴링에 얹혀 도는 부가 작업이라 여기서 던지면 정작
 * 봐야 할 알림 목록 갱신까지 멈춘다.
 *
 * @param email 로그인 계정. 데모 계정은 목데이터로 화면을 그리므로 건너뛴다.
 * @returns 알림을 만들거나 닫아 목록이 달라졌으면 true.
 */
export async function syncMissingInputAlerts(email?: string | null): Promise<boolean> {
  if (typeof window === "undefined") return false
  // 데모 계정 화면은 MOCK_ALERTS 로 그린다. 여기서 DB 를 건드리면 시연 중에
  // 알림함이 목데이터와 어긋난다.
  if (isTestAccount(email)) return false
  if (!claimMissingInputCheck(email)) return false

  try {
    const tanks = await getAllTanks()
    if (tanks.length === 0) return false
    const tankIds = tanks.map(t => t.id)

    // 열려 있는 입력 누락 알림을 한 번에 가져온다(수조마다 조회하지 않는다).
    const { data: openRows, error: openErr } = await supabase
      .from("alerts")
      .select("id, tank_id, value")
      .in("tank_id", tankIds)
      .eq("parameter", MISSING_INPUT_PARAMETER)
      .eq("resolved", false)
      .order("created_at", { ascending: true })
    if (openErr) throw openErr

    // 수조별 마지막 기록 시각. 비운 수조는 애초에 판정하지 않으니 묻지 않는다.
    const judged = tanks.filter(t => t.status !== "inactive")
    const lastAt = new Map<string, string | null>()
    await Promise.all(judged.map(async t => {
      const latest = await getLatestWaterQuality(t.id)
      lastAt.set(t.id, latest?.recorded_at ?? null)
    }))

    // 무엇을 만들고 갱신하고 닫을지는 순수 함수가 정한다(판정과 쓰기를 갈라 둔다).
    const plan = planMissingInputAlerts(tanks, lastAt, openRows ?? [])

    if (plan.resolve.length > 0) {
      await supabase.from("alerts").update({ resolved: true }).in("id", plan.resolve)
    }
    for (const r of plan.refresh) {
      await supabase.from("alerts").update({ value: r.value, message: r.message }).eq("id", r.id)
    }
    if (plan.insert.length > 0) {
      await supabase.from("alerts").insert(plan.insert)
    }

    // 갱신만 한 경우는 목록의 구성이 그대로라 다시 불러올 필요가 없다.
    return plan.insert.length > 0 || plan.resolve.length > 0
  } catch {
    // 다음 주기에 다시 시도한다. 자리는 이미 선점했으므로 한 간격 뒤가 된다.
    return false
  }
}

// ─────────────────────────────────────────────
// SENSOR DEVICES
// ─────────────────────────────────────────────

function toSensorDevice(d: DbSensorDevice): SensorDevice {
  return {
    id: d.id,
    tank_id: d.tank_id,
    name: d.name,
    device_type: d.device_type,
    api_key: d.api_key,
    active: d.active,
    last_seen_at: d.last_seen_at,
    serial: d.serial ?? null,
    firmware: d.firmware ?? null,
    last_payload: d.last_payload ?? null,
    agent_version: d.agent_version ?? null,
    update_to: d.update_to ?? null,
    update_status: d.update_status ?? null,
    update_message: d.update_message ?? null,
    update_status_at: d.update_status_at ?? null,
    latitude: d.latitude ?? null,
    longitude: d.longitude ?? null,
    located_at: d.located_at ?? null,
    created_at: d.created_at,
  }
}

/** 이 기기에 특정 버전으로의 업데이트를 승인한다.
 *  기기는 다음 확인 때(하루 한 번) 이 값을 보고 받아 간다.
 *  null 을 주면 승인을 거둬들인다 — 아직 안 받아 갔다면 취소된다. */
export async function requestDeviceUpdate(id: string, version: string | null): Promise<SensorDevice> {
  // 다운그레이드 승인 방지 — 장비는 현재보다 높지 않은 버전을 거부하므로
  // (updater.py), 낮거나 같은 버전을 승인해 두면 장비가 매번 거부하고
  // 승인이 영영 소비되지 않는 상태로 남는다. 여기서 미리 막는다.
  if (version) {
    const { data: dev } = await supabase
      .from("sensor_devices").select("agent_version").eq("id", id).single()
    const cur = dev?.agent_version as string | null | undefined
    const parse = (v: string) => v.split(".").map(Number)
    if (cur && /^\d+\.\d+\.\d+$/.test(cur) && /^\d+\.\d+\.\d+$/.test(version)) {
      const [a, b] = [parse(version), parse(cur)]
      const newer = a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]
      if (!newer) throw new Error(`현재 버전(${cur})보다 높은 버전만 승인할 수 있습니다.`)
    }
  }

  const { data, error } = await supabase
    .from("sensor_devices")
    .update({
      update_to: version,
      update_requested_at: version ? new Date().toISOString() : null,
      update_status: version ? "requested" : null,
      update_message: null,
    })
    .eq("id", id)
    .select()
    .single()

  if (error) throw error
  return toSensorDevice(data)
}

export async function getSensorDevices(tankId: string): Promise<SensorDevice[]> {
  const { data, error } = await supabase
    .from("sensor_devices")
    .select("*")
    .eq("tank_id", tankId)
    .order("created_at", { ascending: true })

  if (error) throw error
  return (data || []).map(toSensorDevice)
}

/** 여러 베드의 장비를 한 번에 — 대시보드 베드 카드가 꺼 둔 센서 칸을 가릴 때 쓴다. */
export async function getSensorDevicesForTanks(tankIds: string[]): Promise<SensorDevice[]> {
  if (!tankIds.length) return []
  const { data, error } = await supabase
    .from("sensor_devices")
    .select("*")
    .in("tank_id", tankIds)

  if (error) throw error
  return (data || []).map(toSensorDevice)
}

/** 수신 판정에 필요한 기기 칸만(lib/device-offline.ts 의 OfflineDevice 와 같은 모양). */
export type DeviceSignal = Pick<SensorDevice, "id" | "tank_id" | "name" | "active" | "last_seen_at">

/**
 * 여러 수조의 기기를 **수신 판정에 필요한 칸만** 읽는다 — 홈·대시보드가 1분마다 다시 읽는 몫이다.
 * getSensorDevicesForTanks 는 `*` 라 api_key(장비 비밀값)와 last_payload(원본 측정값)까지
 * 내려받는다. "끊겼는가"를 가리는 데는 둘 다 필요 없다.
 */
export async function getDeviceSignalsForTanks(tankIds: string[]): Promise<DeviceSignal[]> {
  const out: DeviceSignal[] = []
  for (let i = 0; i < tankIds.length; i += TANK_ID_CHUNK) {
    const { data, error } = await supabase
      .from("sensor_devices")
      .select("id, tank_id, name, active, last_seen_at")
      .in("tank_id", tankIds.slice(i, i + TANK_ID_CHUNK))
    if (error) throw error
    out.push(...((data ?? []) as DeviceSignal[]))
  }
  return out
}

export async function createSensorDevice(values: {
  tank_id: string
  name: string
  device_type: SensorDevice["device_type"]
}): Promise<SensorDevice> {
  const { data, error } = await supabase
    .from("sensor_devices")
    .insert(values)
    .select()
    .single()

  if (error) throw error
  return toSensorDevice(data)
}

export async function deleteSensorDevice(id: string): Promise<void> {
  const { error } = await supabase.from("sensor_devices").delete().eq("id", id)
  if (error) throw error
}

export async function toggleSensorDevice(id: string, active: boolean): Promise<SensorDevice> {
  const { data, error } = await supabase
    .from("sensor_devices")
    .update({ active })
    .eq("id", id)
    .select()
    .single()

  if (error) throw error
  return toSensorDevice(data)
}

/** 장비 위치를 못 저장한 사유 — 화면 문구(사전 geo.save*)와 1:1 이다. */
export type DeviceLocationFailure =
  /** 위치 칸이 없는 DB(supabase/migrations/sensor_device_location.sql 실행 전). */
  | "no_columns"
  /** 고친 행이 없다 — 내 농장의 기기가 아니거나(RLS) 이미 지워진 기기. */
  | "forbidden"
  | "failed"

/**
 * 이미 연결된 기기의 위치를 기록한다(기기 카드의 [위치 기록]).
 *
 * 연결할 때 위치를 못 받은 기기(권한 거부·실내)와, 위치 기록이 생기기 전에 연결한 기기를
 * 위한 길이다. toggleSensorDevice 와 같은 클라이언트 업데이트라 RLS(devices_all_own — 수조가
 * 내 농장 것일 때만)가 그대로 걸린다. 바꾸는 칸은 좌표 둘과 기록 시각뿐이다.
 *
 * 실패 사유를 가려 돌려준다(던지지 않는다) — 사유마다 사람이 할 일이 달라서다.
 */
export async function setSensorDeviceLocation(
  id: string, latitude: number, longitude: number,
): Promise<{ ok: true; device: SensorDevice } | { ok: false; reason: DeviceLocationFailure }> {
  // 범위를 벗어난 값은 DB 제약(sensor_devices_lat_range)에 걸리기 전에 여기서 막는다.
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { ok: false, reason: "failed" }
  }
  const { data, error } = await supabase
    .from("sensor_devices")
    .update({ latitude, longitude, located_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .maybeSingle()

  if (error) {
    // PGRST204 = 스키마 캐시에 그 칸이 없다, 42703 = 없는 칸. 문구로도 한 번 더 본다.
    const missing = error.code === "PGRST204" || error.code === "42703"
      || /latitude|longitude|located_at|schema cache/i.test(error.message || "")
    return { ok: false, reason: missing ? "no_columns" : "failed" }
  }
  // 오류 없이 0행 — RLS 가 걸러 냈다(남의 기기·열람 전용 계정).
  if (!data) return { ok: false, reason: "forbidden" }
  return { ok: true, device: toSensorDevice(data) }
}

// ─────────────────────────────────────────────
// 생산 관리 — 타입 변환 헬퍼
// ─────────────────────────────────────────────
function toCycle(c: DbProductionCycle & { tanks?: { name?: string; farms?: { name?: string } | null } | null }): ProductionCycle {
  const doc = Math.floor((Date.now() - new Date(c.stocking_date).getTime()) / 86400000)
  return {
    id: c.id, tank_id: c.tank_id, user_id: c.user_id, name: c.name,
    status: c.status, stocking_date: c.stocking_date, stocking_count: c.stocking_count,
    pl_source: c.pl_source, pl_stage: c.pl_stage, pl_species: c.pl_species ?? null,
    initial_weight_g: (c as unknown as { initial_weight_g?: number | null }).initial_weight_g ?? null,
    target_weight_g: c.target_weight_g, target_harvest_date: c.target_harvest_date,
    actual_harvest_date: c.actual_harvest_date,
    actual_harvest_weight_kg: c.actual_harvest_weight_kg,
    actual_harvest_count: c.actual_harvest_count,
    notes: c.notes, created_at: c.created_at, updated_at: c.updated_at,
    tank_name: c.tanks?.name,
    farm_name: c.tanks?.farms?.name,
    doc: c.status === "active" ? Math.max(0, doc) : undefined,
  }
}

function toSample(s: DbGrowthSample): GrowthSample { return { ...s } }
function toCost(c: DbCycleCost): CycleCost { return { ...c } }
function toHarvest(h: DbCycleHarvest): CycleHarvest { return { ...h } }

// ─────────────────────────────────────────────
// 생산 사이클 CRUD
// ─────────────────────────────────────────────
export async function getProductionCycles(tankId?: string): Promise<ProductionCycle[]> {
  let q = supabase
    .from("production_cycles")
    .select("*, tanks(name, farms(name))")
    .order("stocking_date", { ascending: false })
  if (tankId) q = q.eq("tank_id", tankId)
  const { data, error } = await q
  if (error) throw error
  return (data || []).map((c) => toCycle(c as DbProductionCycle & { tanks?: { name?: string; farms?: { name?: string } | null } | null }))
}

export async function createProductionCycle(values: {
  tank_id: string; name: string; stocking_date: string; stocking_count: number
  pl_source?: string; pl_stage?: string; pl_species?: string; initial_weight_g?: number; target_weight_g?: number; target_harvest_date?: string; notes?: string
}): Promise<ProductionCycle> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("로그인이 필요합니다.")
  const { data, error } = await supabase
    .from("production_cycles")
    .insert({ ...values, user_id: user.id, status: "active" })
    .select("*, tanks(name, farms(name))")
    .single()
  if (error) throw error
  return toCycle(data as DbProductionCycle & { tanks?: { name?: string; farms?: { name?: string } | null } | null })
}

export async function updateProductionCycle(id: string, values: Partial<{
  name: string; status: "active" | "completed" | "cancelled"
  target_weight_g: number; target_harvest_date: string
  actual_harvest_date: string; actual_harvest_weight_kg: number; actual_harvest_count: number; notes: string
}>): Promise<void> {
  const { error } = await supabase.from("production_cycles").update({ ...values, updated_at: new Date().toISOString() }).eq("id", id)
  if (error) throw error
}

export async function deleteProductionCycle(id: string): Promise<void> {
  const { error } = await supabase.from("production_cycles").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// 성장 샘플링 CRUD
// ─────────────────────────────────────────────
export async function getGrowthSamples(cycleId: string): Promise<GrowthSample[]> {
  const { data, error } = await supabase
    .from("growth_samples")
    .select("*")
    .eq("cycle_id", cycleId)
    .order("sampled_at", { ascending: true })
  if (error) throw error
  return (data || []).map(toSample)
}

export async function createGrowthSample(values: {
  cycle_id: string; tank_id: string; sampled_at: string
  sample_count: number; total_weight_g: number
  survival_rate?: number; notes?: string
}): Promise<GrowthSample> {
  if (!values.sample_count || values.sample_count <= 0) {
    throw new Error("표본 수는 1 이상이어야 합니다.")
  }
  const abw_g = values.total_weight_g / values.sample_count
  const { data: cycleData } = await supabase.from("production_cycles").select("stocking_count").eq("id", values.cycle_id).single()
  const stocking = cycleData?.stocking_count ?? 0
  const survRate = values.survival_rate ?? null
  const est_pop = survRate !== null && stocking > 0 ? Math.round(stocking * survRate / 100) : null
  const est_biomass = est_pop !== null ? Math.round(est_pop * abw_g) / 1000 : null

  const { data, error } = await supabase
    .from("growth_samples")
    .insert({ ...values, abw_g, estimated_population: est_pop, estimated_biomass_kg: est_biomass })
    .select()
    .single()
  if (error) throw error
  return toSample(data)
}

export async function deleteGrowthSample(id: string): Promise<void> {
  const { error } = await supabase.from("growth_samples").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// 비용 CRUD
// ─────────────────────────────────────────────
export async function getCycleCosts(cycleId: string): Promise<CycleCost[]> {
  const { data, error } = await supabase
    .from("cycle_costs")
    .select("*")
    .eq("cycle_id", cycleId)
    .order("recorded_at", { ascending: true })
  if (error) throw error
  return (data || []).map(toCost)
}

export async function createCycleCost(values: {
  cycle_id: string; category: CycleCost["category"]; label: string; amount: number; recorded_at: string; notes?: string
}): Promise<CycleCost> {
  const { data, error } = await supabase.from("cycle_costs").insert(values).select().single()
  if (error) throw error
  return toCost(data)
}

export async function deleteCycleCost(id: string): Promise<void> {
  const { error } = await supabase.from("cycle_costs").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// 수확 CRUD
// ─────────────────────────────────────────────
export async function getCycleHarvests(cycleId: string): Promise<CycleHarvest[]> {
  const { data, error } = await supabase
    .from("cycle_harvests")
    .select("*")
    .eq("cycle_id", cycleId)
    .order("harvested_at", { ascending: true })
  if (error) throw error
  return (data || []).map(toHarvest)
}

export async function createCycleHarvest(values: {
  cycle_id: string; harvested_at: string; weight_kg: number; price_per_kg: number; count?: number; notes?: string
}): Promise<CycleHarvest> {
  const revenue = values.weight_kg * values.price_per_kg
  const { data, error } = await supabase
    .from("cycle_harvests")
    .insert({ ...values, revenue })
    .select()
    .single()
  if (error) throw error
  return toHarvest(data)
}

export async function deleteCycleHarvest(id: string): Promise<void> {
  const { error } = await supabase.from("cycle_harvests").delete().eq("id", id)
  if (error) throw error
}

// ─────────────────────────────────────────────
// 재고 관리
// ─────────────────────────────────────────────
function toInventoryItem(r: DbInventoryItem): InventoryItem { return { ...r } }

function toInventoryTransaction(r: DbInventoryTransaction & { inventory_items?: { name: string; unit: string } | null; tanks?: { name: string } | null }): InventoryTransaction {
  return {
    ...r,
    item_name: r.inventory_items?.name,
    item_unit: r.inventory_items?.unit,
    tank_name: r.tanks?.name ?? null,
  }
}

export async function getInventoryItems(): Promise<InventoryItem[]> {
  const { data, error } = await supabase
    .from("inventory_items")
    .select("*")
    .order("category", { ascending: true })
  if (error) throw error
  return (data || []).map(toInventoryItem)
}

export async function createInventoryItem(values: {
  category: InventoryItem["category"]; name: string; unit: string
  current_stock?: number; reorder_level?: number; notes?: string
}): Promise<InventoryItem> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("로그인이 필요합니다.")
  const { data, error } = await supabase
    .from("inventory_items")
    .insert({ ...values, user_id: user.id, current_stock: values.current_stock ?? 0, reorder_level: values.reorder_level ?? 0 })
    .select()
    .single()
  if (error) throw error
  return toInventoryItem(data)
}

export async function updateInventoryItem(id: string, values: Partial<{
  name: string; category: InventoryItem["category"]; unit: string
  current_stock: number; reorder_level: number; notes: string | null
}>): Promise<void> {
  const { error } = await supabase
    .from("inventory_items")
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", id)
  if (error) throw error
}

export async function deleteInventoryItem(id: string): Promise<void> {
  const { error } = await supabase.from("inventory_items").delete().eq("id", id)
  if (error) throw error
}

export async function getInventoryTransactions(itemId?: string): Promise<InventoryTransaction[]> {
  let q = supabase
    .from("inventory_transactions")
    .select("*, inventory_items(name, unit), tanks(name)")
    .order("recorded_at", { ascending: false })
    .limit(200)
  if (itemId) q = q.eq("item_id", itemId)
  const { data, error } = await q
  if (error) throw error
  return (data || []).map((r) => toInventoryTransaction(r as DbInventoryTransaction & { inventory_items: { name: string; unit: string } | null; tanks: { name: string } | null }))
}

export async function createInventoryTransaction(values: {
  item_id: string; type: "in" | "out"; quantity: number
  unit_price?: number; tank_id?: string; supplier?: string
  recorded_at: string; notes?: string
}): Promise<InventoryTransaction> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("로그인이 필요합니다.")

  const { data, error } = await supabase
    .from("inventory_transactions")
    .insert({ ...values, user_id: user.id })
    .select("*, inventory_items(name, unit), tanks(name)")
    .single()
  if (error) throw error

  // Update current_stock
  const { data: item } = await supabase.from("inventory_items").select("current_stock").eq("id", values.item_id).single()
  if (item) {
    const delta = values.type === "in" ? values.quantity : -values.quantity
    await supabase.from("inventory_items").update({ current_stock: Math.max(0, item.current_stock + delta), updated_at: new Date().toISOString() }).eq("id", values.item_id)
  }

  return toInventoryTransaction(data as DbInventoryTransaction & { inventory_items: { name: string; unit: string } | null; tanks: { name: string } | null })
}

export async function deleteInventoryTransaction(id: string, itemId: string, type: "in" | "out", quantity: number): Promise<void> {
  const { error } = await supabase.from("inventory_transactions").delete().eq("id", id)
  if (error) throw error

  const { data: item } = await supabase.from("inventory_items").select("current_stock").eq("id", itemId).single()
  if (item) {
    const delta = type === "in" ? -quantity : quantity
    await supabase.from("inventory_items").update({ current_stock: Math.max(0, item.current_stock + delta), updated_at: new Date().toISOString() }).eq("id", itemId)
  }
}

// ─────────────────────────────────────────────
// 노지 재해위험 판단 (OFDF) — docs/plans/openfield-merge.md 6장
// ─────────────────────────────────────────────

/** jsonb 칸은 모양을 믿지 않는다 — 배열이 아니면 빈 배열, 객체가 아니면 빈 객체. */
function toFieldRisk(r: Record<string, unknown>): FieldRiskJudgement {
  const env = r.environment
  return {
    id: String(r.id),
    tank_id: String(r.tank_id),
    device_id: (r.device_id as string | null) ?? null,
    ts: String(r.ts),
    risk: r.risk as FieldRiskJudgement["risk"],
    horizon_h: (Number(r.horizon_h) === 1 ? 1 : 3),
    level: Math.min(3, Math.max(0, Number(r.level) || 0)) as FieldRiskJudgement["level"],
    level_name: (r.level_name as string | null) ?? null,
    confidence: typeof r.confidence === "number" ? r.confidence : null,
    model_version: (r.model_version as string | null) ?? null,
    expected_onset: (r.expected_onset as string | null) ?? null,
    evidence: Array.isArray(r.evidence) ? (r.evidence as FieldRiskJudgement["evidence"]) : [],
    actions: Array.isArray(r.actions) ? (r.actions as FieldRiskJudgement["actions"]) : [],
    environment: env && typeof env === "object" && !Array.isArray(env) ? (env as FieldRiskJudgement["environment"]) : {},
    created_at: String(r.created_at),
  }
}

/** 이 베드의 risk × horizon 별 **최신 1건**(최대 5 × 2 = 10건). RLS 적용(소유자·열람자).
 *
 *  최근 50건을 받아 클라이언트에서 그룹별 첫 행만 남긴다 — 한 주기(5분)에 최대 10행이
 *  들어오므로 50건이면 다섯 주기치, 어느 위험이 한 주기 빠져도 그 전 값이 잡힌다.
 *  테이블이 아직 없으면(field_risk.sql 미실행) 빈 배열 — 노지 카드가 조용히 숨는다. */
export async function getFieldRiskLatest(tankId: string): Promise<FieldRiskJudgement[]> {
  const { data, error } = await supabase
    .from("field_risk_judgements")
    .select("*")
    .eq("tank_id", tankId)
    .order("ts", { ascending: false })
    .limit(50)
  if (error) {
    const missing = error.code === "42P01" || error.code === "PGRST205"
      || (/field_risk_judgements/.test(error.message ?? "") && /(does not exist|not find|schema cache)/i.test(error.message ?? ""))
    if (missing) return []
    throw error
  }
  const seen = new Set<string>()
  const out: FieldRiskJudgement[] = []
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const key = `${row.risk}:${row.horizon_h}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(toFieldRisk(row))
  }
  return out
}

/** field_risk_judgements 가 아직 없는가(field_risk.sql 미실행) — getFieldRiskLatest 와 같은 판정. */
function isFieldRiskTableMissing(error: { code?: string; message?: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205"
    || (/field_risk_judgements/.test(error.message ?? "") && /(does not exist|not find|schema cache)/i.test(error.message ?? ""))
}

/** 한 번에 읽는 행 수(API 상한)와 최대 쪽 수 — 위험 사례 조회용. */
const FIELD_RANGE_PAGE = 1000
const FIELD_RANGE_MAX_PAGES = 20

/** 이 베드의 **위험 판단(주의 이상)** 을 기간으로 읽는다 — 위험 사례 조회(/farm365/field/cases).
 *
 *  `ts` 오름차순, `[fromIso, toIso]`. API 가 한 번에 1,000행까지만 주므로 쪽을 넘기며 읽는다.
 *  20쪽(2만 행)을 넘으면 거기서 멈추고 `truncated: true` — **조용히 자르지 않는다**(화면이
 *  "기간을 줄여 주세요"를 띄운다). 테이블이 아직 없으면 빈 결과. RLS 적용(소유자·열람자). */
export async function getFieldRiskRange(
  tankId: string, fromIso: string, toIso: string,
): Promise<{ rows: FieldRiskJudgement[]; truncated: boolean }> {
  const rows: FieldRiskJudgement[] = []
  for (let page = 0; page < FIELD_RANGE_MAX_PAGES; page++) {
    const { data, error } = await supabase
      .from("field_risk_judgements")
      .select("id, tank_id, device_id, ts, risk, horizon_h, level, level_name, confidence, model_version, expected_onset, evidence, actions, environment, created_at")
      .eq("tank_id", tankId)
      .gte("level", 1)
      .gte("ts", fromIso)
      .lte("ts", toIso)
      // id 를 두 번째 정렬로 — 같은 ts 의 행이 쪽 경계에서 빠지거나 두 번 오지 않게.
      .order("ts", { ascending: true })
      .order("id", { ascending: true })
      .range(page * FIELD_RANGE_PAGE, (page + 1) * FIELD_RANGE_PAGE - 1)
    if (error) {
      if (isFieldRiskTableMissing(error)) return { rows: [], truncated: false }
      throw error
    }
    const batch = (data ?? []) as Record<string, unknown>[]
    for (const r of batch) rows.push(toFieldRisk(r))
    if (batch.length < FIELD_RANGE_PAGE) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

/** 이 베드에 판단이 한 건이라도 수신됐는가(등급 무관). "위험 사례 없음"과 "판단 자체가 없음"을
 *  가르는 데 쓴다. 테이블이 없으면 false. */
export async function hasFieldRiskJudgements(tankId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("field_risk_judgements")
    .select("id")
    .eq("tank_id", tankId)
    .limit(1)
  if (error) {
    if (isFieldRiskTableMissing(error)) return false
    throw error
  }
  return (data ?? []).length > 0
}

/** 이 베드의 한 달 집계 — DB 함수 field_monthly_report. `month` 는 `YYYY-MM`(KST 달).
 *
 *  함수가 아직 없으면(field_report.sql 미실행) **null** — 화면이 깨지지 않고 "이 SQL 을
 *  실행하라"는 안내를 띄운다. 판단이 0건인 달은 null 이 아니라 `cycles: 0` 인 집계다.
 *  RLS 적용(SECURITY INVOKER) — 소유자·열람자가 아니면 0건으로 나온다. */
export async function getFieldMonthlyReport(tankId: string, month: string): Promise<FieldMonthlyReport | null> {
  const { data, error } = await supabase.rpc("field_monthly_report", { p_tank_id: tankId, p_month: `${month}-01` })
  if (error) {
    // PGRST202: 스키마 캐시에 함수 없음 · 42883: 함수 없음 · 42P01/PGRST205: 판단 테이블부터 없음.
    const missing = error.code === "PGRST202" || error.code === "42883" || isFieldRiskTableMissing(error)
      || (/field_monthly_report/.test(error.message ?? "") && /(does not exist|not find|schema cache)/i.test(error.message ?? ""))
    if (missing) return null
    throw error
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  const j = data as Record<string, unknown>
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0)
  const str = (v: unknown) => (typeof v === "string" && v ? v : null)
  const counts: Record<string, number> = {}
  if (j.risk_counts && typeof j.risk_counts === "object" && !Array.isArray(j.risk_counts)) {
    for (const [k, v] of Object.entries(j.risk_counts as Record<string, unknown>)) counts[k] = num(v)
  }
  const basis = j.advisory_basis
  return {
    month: str(j.month) ?? month,
    period_start: str(j.period_start) ?? "",
    period_end: str(j.period_end) ?? "",
    in_progress: j.in_progress === true,
    cycles: num(j.cycles),
    first_ts: str(j.first_ts),
    last_ts: str(j.last_ts),
    hours_with_data: num(j.hours_with_data),
    hours_total: num(j.hours_total),
    risk_counts: counts,
    executed: num(j.executed),
    rejected: num(j.rejected),
    advisory_cycles: num(j.advisory_cycles),
    advisory_basis: basis === "mode" || basis === "derived" || basis === "mixed" ? basis : null,
    devices: num(j.devices),
  }
}
