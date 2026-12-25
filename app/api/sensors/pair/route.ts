import { NextRequest, NextResponse } from "next/server"
import { randomBytes, randomInt } from "crypto"
import { createAdminClient } from "@/lib/supabase-server"

// 장비가 코드를 요청(POST)하고, 승인될 때까지 상태를 확인(GET)하는 경로.
// 둘 다 로그인 없이 호출되므로 남용 방지가 중요하다.

const REQUEST_LIMIT_WINDOW_MS = 60 * 60_000 // 1시간
const REQUEST_LIMIT_MAX = 10                // 장비 하나가 1시간에 코드 10개까지
const POLL_LIMIT_WINDOW_MS = 60_000
const POLL_LIMIT_MAX = 120                  // 5초 간격 폴링이면 분당 12회. 넉넉히 잡음

const requestCounts = new Map<string, { count: number; windowStart: number }>()
// 승인 뒤 기기 키를 받아 갈 수 있는 시간. 장비는 5초마다 묻기 때문에 몇 초면 받아 간다 —
// 응답을 놓쳐도 다시 물을 수 있을 만큼만 열어 두고, 그 뒤에는 연결 비밀로 키를 꺼낼 수 없다.
const KEY_WINDOW_MS = 10 * 60_000

// 승인이 진행 중(주인이 줄을 차지했고 기기 키를 바꾸는 중 — claimed_at 은 있고 device_id 는 아직 빈 줄)으로
// 보는 시간. claim 라우트는 한두 번의 DB 왕복이면 끝나므로 넉넉하다. 이보다 오래 그대로면 승인하던
// 요청이 죽은 것이다.
const CLAIM_IN_FLIGHT_MS = 60_000
// 장비의 취소(DELETE)가 진행 중인 승인을 기다리는 횟수·간격 — 장비는 8초에 포기하므로 그 안에 답한다.
const CANCEL_WAIT_TRIES = 12
const CANCEL_WAIT_MS = 250

function claimInFlight(p: { device_id: string | null; claimed_at: string | null }, now: number): boolean {
  if (!p.claimed_at || p.device_id) return false
  const at = Date.parse(p.claimed_at)
  return Number.isFinite(at) && now - at <= CLAIM_IN_FLIGHT_MS
}

const pollCounts = new Map<string, { count: number; windowStart: number }>()

function rateLimited(map: Map<string, { count: number; windowStart: number }>, key: string, windowMs: number, max: number): boolean {
  const now = Date.now()
  const entry = map.get(key)
  if (!entry || now - entry.windowStart > windowMs) {
    map.set(key, { count: 1, windowStart: now })
    return false
  }
  if (entry.count >= max) return true
  entry.count++
  return false
}

function clientKey(req: NextRequest, fallback: string): string {
  // Vercel 뒤에서는 x-forwarded-for 가 실제 클라이언트다.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  return ip || fallback
}

function shortString(v: unknown, max = 64): string | null {
  if (typeof v !== "string") return null
  const t = v.trim().slice(0, max)
  return t || null
}

/** 6자리 코드. 헷갈리기 쉬운 값(000000 등)도 그대로 쓰되 유일성만 보장한다. */
function makeCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0")
}

// ── 코드 발급 ────────────────────────────────────────────────────────────────
// POST /api/sensors/pair   { serial?, firmware? }
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const serial = shortString(body.serial)
  const firmware = shortString(body.firmware)

  // 같은 장비가 코드를 계속 새로 뽑아 코드 공간을 채우는 것을 막는다.
  if (rateLimited(requestCounts, serial ?? clientKey(req, "anon"), REQUEST_LIMIT_WINDOW_MS, REQUEST_LIMIT_MAX)) {
    return NextResponse.json(
      { error: "코드 요청이 너무 잦습니다. 잠시 후 다시 시도하세요." },
      { status: 429 },
    )
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET" }, { status: 503 })
  }
  const admin = createAdminClient()

  // 오래된 미승인 코드를 치운다(별도 스케줄러 없이 유지되도록).
  // 실패해도 코드 발급 자체를 막지는 않는다.
  try {
    await admin.rpc("purge_expired_sensor_pairings")
  } catch (e) {
    console.warn("[sensors/pair] purge 실패:", e instanceof Error ? e.message : e)
  }

  const pairingSecret = randomBytes(32).toString("hex")

  // 활성 코드가 겹치면 유니크 인덱스가 막는다. 몇 번 다시 뽑아 본다.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeCode()
    const { data, error } = await admin
      .from("sensor_pairings")
      .insert({ code, pairing_secret: pairingSecret, serial, firmware })
      .select("code, expires_at")
      .single()

    if (!error && data) {
      return NextResponse.json({
        code: data.code,
        pairing_secret: pairingSecret,
        expires_at: data.expires_at,
      })
    }
    if (error?.code !== "23505") {
      console.error("[sensors/pair] insert", error)
      return NextResponse.json({ error: "코드 발급에 실패했습니다." }, { status: 500 })
    }
  }

  return NextResponse.json({ error: "코드 발급에 실패했습니다. 다시 시도하세요." }, { status: 503 })
}

// ── 상태 확인 ────────────────────────────────────────────────────────────────
// GET /api/sensors/pair?secret=...
// 승인 전에는 pending, 승인 후에는 기기 키를 돌려준다 — 단, 승인 뒤 10분 안이고
// 이 연결이 그 기기의 **가장 최근 승인**일 때만이다(아래 keyStillRetrievable).
export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")?.trim()
  if (!secret || secret.length < 32) {
    return NextResponse.json({ error: "secret 이 필요합니다." }, { status: 400 })
  }

  if (rateLimited(pollCounts, secret, POLL_LIMIT_WINDOW_MS, POLL_LIMIT_MAX)) {
    return NextResponse.json({ error: "요청이 너무 많습니다." }, { status: 429 })
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET" }, { status: 503 })
  }
  const admin = createAdminClient()

  const { data: pairing } = await admin
    .from("sensor_pairings")
    .select("id, device_id, claimed_at, expires_at")
    .eq("pairing_secret", secret)
    .maybeSingle()

  if (!pairing) {
    return NextResponse.json({ status: "not_found" }, { status: 404 })
  }

  if (!pairing.claimed_at) {
    // 아직 아무도 승인하지 않았다. 만료됐으면 장비가 새 코드를 받아야 한다.
    if (new Date(pairing.expires_at).getTime() < Date.now()) {
      return NextResponse.json({ status: "expired" })
    }
    return NextResponse.json({ status: "pending" })
  }

  // 승인이 진행 중이다 — 기기 키가 아직 정해지지 않았다. 장비는 조금 뒤 다시 묻는다.
  if (claimInFlight(pairing, Date.now())) return NextResponse.json({ status: "pending" })

  // 승인됨 — 받아 갈 수 있는 동안에만 기기 키를 넘긴다. 지났으면 장비가 아는 "expired"로 답한다
  // (라즈베리파이·아라온 연동기 모두 새 코드를 받는다). 키는 싣지 않는다.
  const retrievable = await keyStillRetrievable(admin, pairing, Date.now())
  if (retrievable === null) {
    // 확인하지 못했다 — 키도 "expired"도 내지 않는다. 장비는 5xx 에 코드를 버리지 않고 다시 묻는다.
    return NextResponse.json({ error: "잠시 후 다시 시도하세요." }, { status: 503 })
  }
  if (!retrievable) return NextResponse.json({ status: "expired" })

  const { data: device } = await admin
    .from("sensor_devices")
    .select("api_key, name, tank_id, tanks!sensor_devices_tank_id_fkey(name, farms!tanks_farm_id_fkey(user_id))")
    .eq("id", pairing.device_id)
    .maybeSingle()

  if (!device) {
    // 승인 후 기기가 삭제된 경우. 장비는 처음부터 다시 시작해야 한다.
    return NextResponse.json({ status: "revoked" })
  }

  const tank = (Array.isArray(device.tanks) ? device.tanks[0] : device.tanks) as
    | { name?: string; farms?: { user_id?: string } | { user_id?: string }[] }
    | undefined
  const farm = (Array.isArray(tank?.farms) ? tank?.farms[0] : tank?.farms) as
    | { user_id?: string }
    | undefined

  // 장비 화면에 "어느 계정에 연결됐는지" 띄우기 위한 값.
  // 화면이 수조 옆에 놓이므로 이메일은 일부만 보여 준다.
  let account: string | null = null
  if (farm?.user_id) {
    const { data: owner } = await admin.auth.admin.getUserById(farm.user_id)
    const email = owner?.user?.email
    if (email) {
      const [local, domain] = email.split("@")
      if (domain) {
        const head = local.slice(0, 2)
        const tail = local.length > 3 ? local.slice(-1) : ""
        account = `${head}${"*".repeat(Math.max(1, local.length - head.length - tail.length))}${tail}@${domain}`
      } else {
        account = email
      }
    }
  }

  return NextResponse.json({
    status: "linked",
    device_key: device.api_key,
    device_name: device.name,
    tank_name: tank?.name ?? null,
    account,
  })
}

/**
 * 이 연결 비밀로 아직 기기 키를 받아 갈 수 있나.
 *
 *  · 승인 뒤 10분이 지나면 안 된다 — 한 번 새어 나간 비밀이 키를 계속 꺼내지 못하게.
 *  · 같은 기기가 그 뒤에 다시 연결(새 키 발급)됐으면 안 된다 — 옛 비밀이 새 키를 받지 못하게.
 *    (재연결은 유출된 키를 바꾸는 방법이라, 옛 비밀을 쥔 쪽은 여기서 끊겨야 한다.)
 */
async function keyStillRetrievable(
  admin: ReturnType<typeof createAdminClient>,
  pairing: { id: string; device_id: string | null; claimed_at: string | null },
  now: number,
): Promise<boolean | null> {
  const claimedAt = pairing.claimed_at ? Date.parse(pairing.claimed_at) : NaN
  if (!Number.isFinite(claimedAt) || now - claimedAt > KEY_WINDOW_MS) return false
  if (!pairing.device_id) return true // 기기가 지워진 경우 — 아래에서 revoked 로 답한다.
  const { data: newer, error } = await admin
    .from("sensor_pairings")
    .select("id")
    .eq("device_id", pairing.device_id)
    .gt("claimed_at", pairing.claimed_at)
    .neq("id", pairing.id)
    .limit(1)
  if (error) {
    console.error("[sensors/pair] newer pairing check", error.message)
    return null
  }
  return !newer || newer.length === 0
}

// ── 코드 취소(장비 쪽) ───────────────────────────────────────────────────────
// DELETE /api/sensors/pair?secret=...   (또는 본문 { pairing_secret })
// 장비가 화면에서 내린 코드(취소·재시작·새 코드)를 없앤다. 그대로 두면 주인이 그 코드를 뒤늦게 승인해
// 기기 키가 바뀌고, 장비는 그 사실을 몰라 잘 쓰던 키가 거절된다. **승인 전 코드만** 지운다.
export async function DELETE(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown> | null
  const fromBody = typeof body?.pairing_secret === "string" ? body.pairing_secret
    : typeof body?.secret === "string" ? body.secret : null
  const secret = (fromBody ?? req.nextUrl.searchParams.get("secret") ?? "").trim()
  if (secret.length < 32 || secret.length > 200) {
    return NextResponse.json({ error: "secret 이 필요합니다." }, { status: 400 })
  }

  if (rateLimited(pollCounts, secret, POLL_LIMIT_WINDOW_MS, POLL_LIMIT_MAX)) {
    return NextResponse.json({ error: "요청이 너무 많습니다." }, { status: 429 })
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVICE_ROLE_KEY_NOT_SET" }, { status: 503 })
  }
  const admin = createAdminClient()

  // 승인 전(claimed_at 이 빈) 줄만 지운다 — 승인과 겹쳐도 둘 중 하나만 이긴다.
  // 승인이 진행 중이면(주인이 줄을 먼저 차지하고 기기 키를 바꾸는 중) 끝나기를 잠깐 기다린다:
  //  · 승인이 끝났다 → 409 linked. 이때는 장비가 곧바로 GET 으로 새 키를 받아 갈 수 있다.
  //  · 승인이 실패해 줄이 풀렸다 → 지우고 cancelled. 기기 키는 그대로다.
  // 기다려도 끝나지 않으면 어느 쪽인지 모르므로 "취소됐다"고도 "승인됐다"고도 하지 않는다(503).
  for (let attempt = 0; ; attempt++) {
    const { data: removed, error } = await admin
      .from("sensor_pairings")
      .delete()
      .eq("pairing_secret", secret)
      .is("claimed_at", null)
      .select("id")
    if (error) {
      console.error("[sensors/pair] cancel", error.message)
      return NextResponse.json({ error: "취소에 실패했습니다." }, { status: 500 })
    }
    if (removed && removed.length > 0) return NextResponse.json({ status: "cancelled" })

    const { data: left } = await admin
      .from("sensor_pairings")
      .select("id, device_id, claimed_at")
      .eq("pairing_secret", secret)
      .maybeSingle()
    if (!left) return NextResponse.json({ status: "not_found" }, { status: 404 })
    // 이미 승인됐다 — 지우지 않는다. 기기 키가 새로 나갔으니 장비는 GET 으로 받아 가야 한다.
    if (left.device_id) return NextResponse.json({ status: "linked" }, { status: 409 })
    if (attempt >= CANCEL_WAIT_TRIES) {
      return NextResponse.json({ error: "승인이 진행 중입니다. 잠시 후 다시 시도하세요." }, { status: 503 })
    }
    await new Promise(resolve => setTimeout(resolve, CANCEL_WAIT_MS))
  }
}
