import webpush from "web-push"
import type { SupabaseClient } from "@supabase/supabase-js"
import { SUPER_ADMIN_EMAIL } from "@/lib/control-auth"
import { createAdminClient } from "@/lib/supabase-server"
import { truncateText } from "@/lib/integration-status"

// 웹푸시 발송 — **서버 전용**.
//
// VAPID 개인키와 service-role 키를 쓰므로 클라이언트 컴포넌트에서 import 하지
// 말 것. "use client" 파일에서 이 모듈을 부르면 빌드는 통과할 수 있어도
// 개인키가 브라우저 번들로 흘러 들어간다.
//
// 설정이 없으면 아무것도 하지 않는다. 사장님이 VAPID 키를 넣기 전에도 앱은
// 지금까지처럼 그대로 돌아가야 하고, 그때 알림은 기존 인탭 방식으로 나간다.

/** 푸시로 알릴 최소 정보. 센서 API 가 만든 알림에서 이만큼만 떼어 온다. */
export interface PushAlert {
  type: "danger" | "warning"
  message: string
  /** 어느 항목인지(DO·pH…). 알림을 항목 단위로 묶는 데 쓴다 — 없으면 한 수조의
   *  여러 항목 알림이 서로를 덮어써 마지막 하나만 남는다. */
  parameter?: string | null
}

interface VapidDetails {
  subject: string
  publicKey: string
  privateKey: string
}

/** 환경변수는 **호출 시점에** 읽는다. 모듈 최상단에서 굳혀 두면 환경변수를
 *  넣고 재배포해도 값이 안 바뀌는 배포 형태가 있다(ai-advisor 와 같은 이유). */
function readVapid(): VapidDetails | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT
  // 하나라도 없으면 조용히 끈다. 로그도 남기지 않는다 — 설정 전에는 센서가
  // 1분마다 값을 올릴 때마다 같은 경고가 찍혀 로그가 못 쓰게 된다.
  if (!publicKey || !privateKey || !subject) return null
  return { subject, publicKey, privateKey }
}

/** 웹푸시가 설정되어 있는지. 화면·진단에서 쓰라고 열어 둔다. */
export function isPushConfigured(): boolean {
  return readVapid() !== null
}

/** 푸시 서비스가 응답하지 않으면 센서 수집 응답이 같이 늘어지고, 장비는
 *  타임아웃으로 판단해 같은 측정을 다시 올린다. 알림 때문에 측정이 중복되면 안 된다. */
const SEND_TIMEOUT_MS = 5_000
function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("push send timeout")), SEND_TIMEOUT_MS)),
  ])
}

interface SubscriptionRow {
  endpoint: string
  p256dh: string
  auth: string
}

/**
 * 이 수조 주인의 모든 기기로 위험·주의 알림을 밀어 보낸다.
 *
 * 절대 throw 하지 않는다. 센서 수집 응답이 푸시 때문에 깨지면 수질 데이터가
 * 통째로 유실된다 — 알림보다 측정이 우선이다.
 *
 * @param tankId 알림이 발생한 수조 id
 * @param alert  등급과 문구
 */
export async function sendAlertPush(tankId: string, alert: PushAlert): Promise<void> {
  try {
    const vapid = readVapid()
    if (!vapid) return

    let admin
    try {
      admin = createAdminClient()
    } catch {
      // service-role 키가 없는 배포 — 여기까지 올 일은 거의 없다(센서 API 가
      // 이미 그 키로 동작 중이므로). 조용히 넘긴다.
      return
    }

    // 수조 → 양식장 → 주인. 알림은 수조 단위로 생기지만 구독은 사람 단위다.
    const { data: tank } = await admin
      .from("tanks")
      .select("name, farms!tanks_farm_id_fkey(user_id)")
      .eq("id", tankId)
      .maybeSingle()
    if (!tank) return

    const farm = (Array.isArray(tank.farms) ? tank.farms[0] : tank.farms) as
      | { user_id?: string }
      | undefined
    const userId = farm?.user_id
    if (!userId) return

    const { data: subs, error } = await admin
      .from("push_subscriptions")
      .select("endpoint, p256dh, auth")
      .eq("user_id", userId)

    // 마이그레이션 전 DB 에는 테이블이 없다. 그래도 수집은 멈추면 안 된다.
    if (error || !subs || subs.length === 0) return

    const payload = JSON.stringify({
      title: `${alert.type === "danger" ? "🔴" : "🟡"} ${tank.name || "수조"}`,
      body: alert.message,
      url: `/water-quality?tank=${tankId}`,
      // 같은 수조라도 **항목이 다르면 다른 알림**이다. 수조 단위로 묶으면
      // DO 위험과 pH 주의가 같은 분에 걸렸을 때 하나가 조용히 사라진다.
      tag: `shrimp365-${tankId}-${alert.parameter ?? "etc"}`,
      // 위험은 소리·진동을 다시 울리고 손으로 닫을 때까지 남긴다.
      // 주의 알림이 떠 있는 상태에서 위험으로 올라갔을 때, 조용히 교체되면
      // 새벽에 자는 사람은 깨지 않는다 — 이 기능이 있는 이유가 그 순간이다.
      urgent: alert.type === "danger",
    })

    const expired: string[] = []
    const delivered: string[] = []

    await Promise.all(
      (subs as SubscriptionRow[]).map(async (sub) => {
        try {
          await withTimeout(webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            {
              vapidDetails: vapid,
              // 기기가 꺼져 있어도 한 시간까지는 푸시 서비스가 들고 있다가
              // 켜지면 전달한다. 그보다 오래된 수질 알림은 이미 소용이 없다.
              TTL: 3600,
              urgency: alert.type === "danger" ? "high" : "normal",
            }
          ))
          delivered.push(sub.endpoint)
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode
          // 410 Gone / 404 Not Found — 브라우저가 구독을 버렸다는 뜻이다.
          // 그대로 두면 이 사용자에게 알림이 갈 때마다 영원히 실패한다.
          if (status === 410 || status === 404) {
            expired.push(sub.endpoint)
            return
          }
          console.error(
            `[push] 발송 실패 status=${status ?? "?"} — ${e instanceof Error ? e.message : String(e)}`
          )
        }
      })
    )

    if (expired.length > 0) {
      await admin.from("push_subscriptions").delete().in("endpoint", expired)
    }
    if (delivered.length > 0) {
      await admin
        .from("push_subscriptions")
        .update({ last_used_at: new Date().toISOString() })
        .in("endpoint", delivered)
    }
  } catch (e) {
    // 여기까지 온 예외는 전부 삼킨다. 센서 수집 응답은 무조건 나가야 한다.
    console.error("[push] sendAlertPush 실패:", e instanceof Error ? e.message : e)
  }
}

// ── 사람 id 로 보내기 (A/S 요청·연동 끊김) ─────────────────────────────────
// 위 sendAlertPush 는 수조 주인에게 가는 수질 알림 전용이다. 규칙은 같다:
// 설정이 없으면 조용히 끄고, 절대 throw 하지 않고, 5초에서 끊고, 만료 구독은 지운다.


export interface UserPush {
  title: string
  body: string
  /** 앱 안 경로("/…") — 서비스워커가 그 밖의 주소는 버린다. */
  url: string
  tag: string
}

export async function pushToUsers(db: SupabaseClient, userIds: readonly string[], push: UserPush): Promise<void> {
  try {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
    const privateKey = process.env.VAPID_PRIVATE_KEY
    const subject = process.env.VAPID_SUBJECT
    if (!publicKey || !privateKey || !subject) return
    const ids = [...new Set(userIds)].filter(Boolean)
    if (ids.length === 0) return

    const { data: subs, error } = await db.from("push_subscriptions").select("endpoint, p256dh, auth").in("user_id", ids)
    if (error || !subs || subs.length === 0) return

    const payload = JSON.stringify({ title: push.title, body: truncateText(push.body, 160), url: push.url, tag: push.tag })
    const expired: string[] = []
    const delivered: string[] = []
    await Promise.all((subs as { endpoint: string; p256dh: string; auth: string }[]).map(async (sub) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { vapidDetails: { subject, publicKey, privateKey }, TTL: 86_400, urgency: "normal" },
          ),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("push send timeout")), SEND_TIMEOUT_MS) }),
        ])
        delivered.push(sub.endpoint)
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode
        if (status === 410 || status === 404) expired.push(sub.endpoint)
        else console.error(`[push] 푸시 실패 status=${status ?? "?"} — ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        clearTimeout(timer)
      }
    }))
    if (expired.length > 0) await db.from("push_subscriptions").delete().in("endpoint", expired)
    if (delivered.length > 0) {
      await db.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).in("endpoint", delivered)
    }
  } catch (e) {
    console.error("[push] 푸시 실패:", e instanceof Error ? e.message : e)
  }
}

/** 운영자 목록을 기억해 두는 시간. 운영자가 바뀌어도 이 시간 뒤에는 반영된다. */
const OPERATOR_CACHE_MS = 5 * 60_000
let operatorCache: { ids: string[]; at: number } | null = null

/**
 * 운영자 계정들 — profiles.role = 'admin' 과 총 관리자(이메일로 찾는다). 실패하면 찾은 데까지만.
 *
 * 결과를 5분 동안 기억한다. 푸시 한 번마다 가입자 목록(auth.admin.listUsers 1000명)을 읽으면
 * A/S 요청·답글이 몰릴 때 관리 API 를 그만큼 두드리게 된다. 한 명도 못 찾은 결과는 기억하지 않는다.
 */
export async function operatorUserIds(db: SupabaseClient): Promise<string[]> {
  const now = Date.now()
  if (operatorCache && now - operatorCache.at < OPERATOR_CACHE_MS) return [...operatorCache.ids]
  const ids = new Set<string>()
  let complete = true
  try {
    const { data, error } = await db.from("profiles").select("id").eq("role", "admin").limit(200)
    if (error) complete = false
    for (const p of data ?? []) ids.add(p.id as string)
  } catch { complete = false /* 아래 총 관리자만이라도 */ }
  try {
    // 이메일로 한 명을 찾는 API 가 없어 목록에서 고른다. 가입자가 1000명을 넘으면 뒷쪽은 못 찾는다.
    const target = SUPER_ADMIN_EMAIL.trim().toLowerCase()
    const { data, error } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 })
    if (error) complete = false
    const owner = data?.users.find(u => (u.email ?? "").trim().toLowerCase() === target)
    if (owner) ids.add(owner.id)
  } catch { complete = false /* 총 관리자를 못 찾아도 admin 들에게는 간다 */ }
  // 읽다가 실패한 결과는 기억하지 않는다 — 일부만 찾은 목록이 5분 동안 굳지 않게.
  if (complete && ids.size > 0) operatorCache = { ids: [...ids], at: now }
  return [...ids]
}

export async function pushToOperators(db: SupabaseClient, push: UserPush): Promise<void> {
  try {
    await pushToUsers(db, await operatorUserIds(db), push)
  } catch (e) {
    console.error("[push] 운영자 푸시 실패:", e instanceof Error ? e.message : e)
  }
}
