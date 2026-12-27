import { NextRequest, NextResponse } from "next/server"
import { createServerClient } from "@supabase/ssr"
import { createAdminClient } from "@/lib/supabase-server"

// 로그인한 계정 주인이 코드를 입력해 기기를 자기 수조에 붙이는 경로.
// 이 승인이 있어야만 장비가 기기 키를 받을 수 있다.

// 코드는 6자리(100만 가지)라 무차별 대입을 반드시 막아야 한다.
// 사용자당 제한만으로는 계정 여러 개로 병렬 추측이 가능하므로,
// 전역(프로세스 전체) 제한을 한 겹 더 둔다.
const CLAIM_WINDOW_MS = 10 * 60_000
const CLAIM_MAX_ATTEMPTS = 10   // 사용자당 10분에 10회
const CLAIM_GLOBAL_MAX = 60     // 전체 합산 10분에 60회 — 정상 사용엔 넉넉, 병렬 대입엔 벽
// 이미 승인한 코드를 다시 넣었을 때 "이미 연결됨"으로 답해 주는 기간.
const ALREADY_LINKED_WINDOW_MS = 24 * 60 * 60_000
const attempts = new Map<string, { count: number; windowStart: number }>()
let globalWindow = { count: 0, windowStart: 0 }

function tooManyAttempts(userId: string): boolean {
  const now = Date.now()
  if (now - globalWindow.windowStart > CLAIM_WINDOW_MS) {
    globalWindow = { count: 0, windowStart: now }
  }
  globalWindow.count++
  if (globalWindow.count > CLAIM_GLOBAL_MAX) return true

  const entry = attempts.get(userId)
  if (!entry || now - entry.windowStart > CLAIM_WINDOW_MS) {
    attempts.set(userId, { count: 1, windowStart: now })
    return false
  }
  if (entry.count >= CLAIM_MAX_ATTEMPTS) return true
  entry.count++
  return false
}

// 오류 응답에는 `error`(한국어 문구)와 `code`(기계가 읽는 키)를 함께 싣는다.
// 화면(components/sensors/pair-device-dialog.tsx)은 code 로 현재 언어 문구(t.pairErrors)를 고르고,
// code 를 모르는 옛 클라이언트·장비는 지금처럼 error 문구를 그대로 쓴다 — error 문구는 바꾸지 않는다.
// code 값은 lib/pair-errors.ts 의 PAIR_ERROR_KEYS 와 짝이다.

export async function POST(req: NextRequest) {
  // 1. 로그인 확인
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => req.cookies.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 })

  if (tooManyAttempts(user.id)) {
    return NextResponse.json(
      { error: "시도가 너무 많습니다. 10분 후 다시 시도하세요.", code: "too_many_attempts" },
      { status: 429 },
    )
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const code = typeof body.code === "string" ? body.code.replace(/\D/g, "").slice(0, 6) : ""
  const tankId = typeof body.tank_id === "string" ? body.tank_id : ""
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : ""

  if (code.length !== 6) return NextResponse.json({ error: "6자리 코드를 입력하세요.", code: "invalid_code" }, { status: 400 })
  if (!tankId) return NextResponse.json({ error: "수조를 선택하세요.", code: "tank_required" }, { status: 400 })

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET", code: "server_not_configured" }, { status: 503 })
  }
  const admin = createAdminClient()

  // 2. 이 수조가 정말 내 것인지 확인한다.
  //    service-role 은 RLS 를 우회하므로 소유권을 직접 확인해야 한다.
  const { data: tank } = await admin
    .from("tanks")
    .select("id, name, farms!tanks_farm_id_fkey(user_id)")
    .eq("id", tankId)
    .maybeSingle()

  const farm = tank?.farms as unknown as { user_id?: string } | { user_id?: string }[] | null
  const ownerId = Array.isArray(farm) ? farm[0]?.user_id : farm?.user_id
  if (!tank || ownerId !== user.id) {
    return NextResponse.json({ error: "수조를 찾을 수 없습니다.", code: "tank_not_found" }, { status: 404 })
  }

  // 3. 아직 승인되지 않은 코드를 찾는다.
  const { data: pairing } = await admin
    .from("sensor_pairings")
    .select("id, serial, firmware, expires_at, claimed_at")
    .eq("code", code)
    .is("claimed_at", null)
    .maybeSingle()

  if (!pairing) {
    // 방금 내가 승인한 코드를 다시 넣었다(연결을 두 번 눌렀다) — "찾을 수 없다"고 하면 실패한 줄 안다.
    // 내가 승인한 코드에만 답한다(남의 코드가 있는지는 알려 주지 않는다). 번호는 재사용되므로 하루 안의 것만.
    const { data: mine } = await admin
      .from("sensor_pairings")
      .select("id, device_id, claimed_at")
      .eq("code", code)
      .eq("claimed_by", user.id)
      .gt("claimed_at", new Date(Date.now() - ALREADY_LINKED_WINDOW_MS).toISOString())
      .order("claimed_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (mine) {
      const { data: linked } = mine.device_id
        ? await admin.from("sensor_devices")
          .select("name, tanks!sensor_devices_tank_id_fkey(name)").eq("id", mine.device_id).maybeSingle()
        : { data: null }
      const linkedTank = (Array.isArray(linked?.tanks) ? linked?.tanks[0] : linked?.tanks) as { name?: string } | undefined
      return NextResponse.json({
        error: "이미 연결된 코드입니다. 기기 목록에서 연결된 기기를 확인하세요.",
        code: "already_linked",
        device_name: linked?.name ?? null,
        tank_name: linkedTank?.name ?? null,
      }, { status: 409 })
    }
    return NextResponse.json({ error: "코드를 찾을 수 없습니다. 기기 화면의 코드를 다시 확인하세요.", code: "code_not_found" }, { status: 404 })
  }
  if (new Date(pairing.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: "코드가 만료되었습니다. 기기에서 새 코드를 받아 주세요.", code: "code_expired" }, { status: 410 })
  }

  // 연결하는 휴대폰의 현재 위치 — 페어링은 현장에서 하므로 이 좌표가 곧
  // 장비 위치다(GPS 없는 장비의 위치 파악 방법). 권한 거부 등으로 없으면 생략.
  const lat = typeof body.latitude === "number" && body.latitude >= -90 && body.latitude <= 90
    ? body.latitude : null
  const lng = typeof body.longitude === "number" && body.longitude >= -180 && body.longitude <= 180
    ? body.longitude : null

  // 4. 먼저 페어링 줄을 차지한다 — 기기 키는 그다음에 바꾼다.
  //
  //    예전에는 키를 먼저 바꾸고 줄을 차지했다. 그 사이에 장비가 코드를 취소(DELETE)하면 줄은 사라졌는데
  //    키는 이미 바뀌어, 장비는 "취소됐다"고 믿은 채 잘 쓰던 키가 거절됐다. 그래서 순서를 뒤집는다.
  //    claimed_at 이 비어 있는 줄만 갱신하므로 두 사람이 같은 코드를 넣어도, 취소와 겹쳐도 한쪽만 이긴다.
  //    device_id 는 아직 비워 둔다 — "승인됐지만 기기 연결 중"이라는 표시다. 그동안 장비의 GET 은 pending,
  //    DELETE 는 이 승인이 끝나기를 기다린다(../route.ts). 기기가 지워지면 줄도 함께 지워지므로(on delete
  //    cascade) 평소에는 승인된 줄의 device_id 가 비어 있을 일이 없다.
  const { data: claimed, error: claimError } = await admin
    .from("sensor_pairings")
    .update({ claimed_by: user.id, claimed_at: new Date().toISOString() })
    .eq("id", pairing.id)
    .is("claimed_at", null)
    .select("id")
    .maybeSingle()

  if (claimError || !claimed) {
    // 졌다(다른 사람이 승인했거나 장비가 취소했다) — 아직 아무것도 바꾸지 않았으니 되돌릴 것도 없다.
    return NextResponse.json({ error: "이미 처리된 코드입니다.", code: "code_used" }, { status: 409 })
  }

  // 차지한 줄을 도로 내놓는다(기기 쪽 작업이 실패했을 때) — 코드는 다시 승인할 수 있고, 장비는 계속 pending 이다.
  // 그 사이 같은 번호가 새로 발급돼 되돌릴 수 없으면 줄을 지운다(장비는 not_found 를 보고 새 코드를 받는다).
  const releaseClaim = async () => {
    const { error } = await admin.from("sensor_pairings")
      .update({ claimed_by: null, claimed_at: null }).eq("id", pairing.id).is("device_id", null)
    if (error) await admin.from("sensor_pairings").delete().eq("id", pairing.id).is("device_id", null)
  }

  // 5. 기기를 만들거나 — 같은 기기의 재연결이면 기존 행을 재사용한다.
  //
  //    기기는 하드웨어 고유번호(라즈베리파이 CPU 시리얼)를 보고한다. 같은
  //    시리얼의 기기가 이미 이 사용자 소유로 등록돼 있으면 새로 만들지 않고
  //    그 행을 되살린다(새 기기 키 발급, 수조·이름·좌표 갱신). 그래야
  //    계정 변경→재연결을 반복해도 기기가 늘어나지 않고, 그 기기의 센서별
  //    수질 이력도 그대로 이어진다.
  let device: { id: string; name: string } | null = null
  let deviceError: { message?: string } | null = null
  // 재사용이면 실패해도 지우면 안 된다(이력 보존) — 대신 바꾸기 전 값으로 되돌린다.
  let before: { api_key: unknown; tank_id: unknown; name: unknown; active: unknown } | null = null
  let located = false          // 이번 연결에서 좌표를 실제로 저장했는가(응답으로 알려 준다)

  if (pairing.serial) {
    const { data: existing } = await admin
      .from("sensor_devices")
      .select("id, name, api_key, tank_id, active, tanks!sensor_devices_tank_id_fkey(farms!tanks_farm_id_fkey(user_id))")
      .eq("serial", pairing.serial)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    const exTank = existing?.tanks as unknown as
      | { farms?: { user_id?: string } | { user_id?: string }[] }
      | { farms?: { user_id?: string } | { user_id?: string }[] }[] | null
    const exTankOne = Array.isArray(exTank) ? exTank[0] : exTank
    const exFarm = exTankOne && (Array.isArray(exTankOne.farms) ? exTankOne.farms[0] : exTankOne.farms)
    const sameOwner = existing && exFarm?.user_id === user.id

    if (existing && sameOwner) {
      // 새 기기 키 — 기기 쪽은 이전 키를 이미 버렸다(계정 변경 시 삭제).
      const newKey = Array.from(crypto.getRandomValues(new Uint8Array(24)))
        .map(b => b.toString(16).padStart(2, "0")).join("")
      const basePatch: Record<string, unknown> = {
        tank_id: tankId,
        name: name || existing.name,          // 새 이름이 없으면 기존 이름 유지
        firmware: pairing.firmware,
        api_key: newKey,
        active: true,
        update_to: null, update_status: null, update_message: null,
      }
      const patch = lat !== null && lng !== null
        ? { ...basePatch, latitude: lat, longitude: lng, located_at: new Date().toISOString() }
        : basePatch

      const prior = { api_key: existing.api_key, tank_id: existing.tank_id, name: existing.name, active: existing.active }
      let res = await admin.from("sensor_devices").update(patch).eq("id", existing.id).select("id, name").single()
      located = patch !== basePatch
      if (res.error && patch !== basePatch
          && /latitude|longitude|located_at|column|schema/i.test(res.error.message || "")) {
        res = await admin.from("sensor_devices").update(basePatch).eq("id", existing.id).select("id, name").single()
        located = false
      }
      device = res.data
      deviceError = res.error
      if (res.data) before = prior
    }
  }

  if (!device && !deviceError) {
    // 처음 보는 기기 — 새로 만든다. api_key 는 테이블 기본값으로 자동 생성.
    // 위치 컬럼 마이그레이션 전이라면 좌표만 빼고 다시 시도한다(등록이 우선).
    const baseDevice = {
      tank_id: tankId,
      name: name || `${tank.name} 센서`,
      device_type: "multi",
      serial: pairing.serial,
      firmware: pairing.firmware,
    }
    const withLocation = lat !== null && lng !== null
      ? { ...baseDevice, latitude: lat, longitude: lng, located_at: new Date().toISOString() }
      : baseDevice

    let res = await admin.from("sensor_devices").insert(withLocation).select("id, name").single()
    located = withLocation !== baseDevice
    if (res.error && withLocation !== baseDevice
        && /latitude|longitude|located_at|column|schema/i.test(res.error.message || "")) {
      console.warn("[sensors/pair/claim] 위치 컬럼 없음 — 좌표 없이 등록(마이그레이션 필요)")
      res = await admin.from("sensor_devices").insert(baseDevice).select("id, name").single()
      located = false
    }
    device = res.data
    deviceError = res.error
  }

  if (deviceError || !device) {
    // 키는 바뀌지 않았다 — 차지한 줄만 내놓으면 처음 상태다.
    console.error("[sensors/pair/claim] device insert", deviceError?.message)
    await releaseClaim()
    return NextResponse.json({ error: "기기 등록에 실패했습니다.", code: "register_failed" }, { status: 500 })
  }

  // 6. 승인을 마무리한다 — 줄에 기기를 적는 순간부터 장비가 GET 으로 키를 받아 간다.
  const deviceId = device.id
  const finish = () => admin
    .from("sensor_pairings")
    .update({ device_id: deviceId })
    .eq("id", pairing.id)
    .eq("claimed_by", user.id)
    .select("id")
    .maybeSingle()
  let done = await finish()
  if (done.error) done = await finish()   // 잠깐의 통신 오류로 키만 바뀐 채 남지 않게 한 번 더 한다

  if (done.error || !done.data) {
    // 마무리하지 못했다 — 장비가 새 키를 받아 갈 길이 없으니 기기를 바꾸기 전으로 돌린다
    // (재사용한 기기는 예전 키·수조·이름으로, 새로 만든 기기는 삭제). 그다음 줄을 내놓는다.
    console.error("[sensors/pair/claim] finish", done.error?.message)
    if (before) await admin.from("sensor_devices").update(before).eq("id", deviceId)
    else await admin.from("sensor_devices").delete().eq("id", deviceId)
    await releaseClaim()
    return NextResponse.json({ error: "기기 등록에 실패했습니다.", code: "register_failed" }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    device_id: device.id,
    device_name: device.name,
    tank_name: tank.name,
    serial: pairing.serial,
    // 이번 연결에서 장비 좌표를 **실제로 저장했는가**. 좌표가 안 왔거나, 위치 칸이 없는 DB 라
    // 좌표를 빼고 저장했으면 false — 화면이 "위치가 기록되었습니다"를 사실대로 말하게 한다.
    located,
  })
}
