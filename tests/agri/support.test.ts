import { describe, expect, it } from "vitest"
import {
  SUPPORT_LIMITS, buildDiagnostics, farmerCanTransition, hasUnreadReply, maskEmail,
  validateMessage, validateNewRequest, validateOperatorPatch,
} from "@/lib/support"

const FARM = "11111111-2222-4333-8444-555555555555"
const DEVICE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
// 기기 키 모양(48자리 16진수) — 실제 키가 아니다.
const KEY48 = "0123456789abcdef".repeat(3)
const DAY = 86_400_000
const NOW = Date.parse("2026-12-25T03:00:00Z")

const base = { farm_id: FARM, category: "connection", title: "값이 안 들어와요", body: "어제부터 끊겼습니다." }

describe("validateNewRequest", () => {
  it("앞뒤 빈칸을 떼고 기본값을 채운다", () => {
    const r = validateNewRequest({ ...base, title: "  값이\n안 들어와요  ", body: "  첫 줄\r\n둘째 줄  ", contact: " 010-0000-0000 " })
    expect(r).toEqual({
      ok: true,
      value: {
        farm_id: FARM, category: "connection", title: "값이 안 들어와요", body: "첫 줄\n둘째 줄",
        contact: "010-0000-0000", attach_diagnostics: true,
      },
    })
  })

  it("연락처가 없으면 null, 진단 첨부는 명시적으로 false 일 때만 끈다", () => {
    const r = validateNewRequest({ ...base, contact: "   ", attach_diagnostics: false })
    expect(r.ok && r.value.contact).toBe(null)
    expect(r.ok && r.value.attach_diagnostics).toBe(false)
    const s = validateNewRequest({ ...base, attach_diagnostics: "no" })
    expect(s.ok && s.value.attach_diagnostics).toBe(true)
  })

  it("농장·종류가 틀리면 받지 않는다", () => {
    expect(validateNewRequest({ ...base, farm_id: "abc" })).toEqual({ ok: false, error: "farm" })
    expect(validateNewRequest({ ...base, farm_id: undefined })).toEqual({ ok: false, error: "farm" })
    expect(validateNewRequest({ ...base, category: "billing" })).toEqual({ ok: false, error: "category" })
    expect(validateNewRequest({ ...base, category: ["connection"] })).toEqual({ ok: false, error: "category" })
  })

  it("빈 제목·본문과 문자열이 아닌 값을 받지 않는다", () => {
    expect(validateNewRequest({ ...base, title: " \n " })).toEqual({ ok: false, error: "title" })
    expect(validateNewRequest({ ...base, title: 123 })).toEqual({ ok: false, error: "title" })
    expect(validateNewRequest({ ...base, body: "\u0000\u0007" })).toEqual({ ok: false, error: "body" })
    expect(validateNewRequest({ ...base, body: { text: "x" } })).toEqual({ ok: false, error: "body" })
  })

  it("길이 상한 — 딱 맞으면 받고 한 글자 넘으면 돌려보낸다", () => {
    expect(validateNewRequest({ ...base, title: "가".repeat(SUPPORT_LIMITS.title) }).ok).toBe(true)
    expect(validateNewRequest({ ...base, title: "가".repeat(SUPPORT_LIMITS.title + 1) })).toEqual({ ok: false, error: "title_long" })
    expect(validateNewRequest({ ...base, body: "가".repeat(SUPPORT_LIMITS.body) }).ok).toBe(true)
    expect(validateNewRequest({ ...base, body: "가".repeat(SUPPORT_LIMITS.body + 1) })).toEqual({ ok: false, error: "body_long" })
    expect(validateNewRequest({ ...base, contact: "1".repeat(SUPPORT_LIMITS.contact + 1) })).toEqual({ ok: false, error: "contact_long" })
  })

  it("제어 문자를 빼고, 모르는 칸(상태·우선순위·진단)은 버린다", () => {
    const r = validateNewRequest({ ...base, body: "가\u0000나\u0008다", status: "closed", priority: "urgent", diagnostics: { x: 1 }, user_id: "x" })
    expect(r.ok && r.value.body).toBe("가나다")
    expect(r.ok && Object.keys(r.value).sort()).toEqual(["attach_diagnostics", "body", "category", "contact", "farm_id", "title"])
  })

  it("객체가 아닌 입력", () => {
    for (const v of [null, undefined, "x", 3, [base]]) expect(validateNewRequest(v).ok).toBe(false)
  })
})

describe("validateMessage", () => {
  it("본문을 다듬고 internal 은 true 일 때만 켠다", () => {
    expect(validateMessage({ body: "  확인했습니다  " })).toEqual({ ok: true, value: { body: "확인했습니다", internal: false } })
    expect(validateMessage({ body: "메모", internal: true })).toEqual({ ok: true, value: { body: "메모", internal: true } })
    expect(validateMessage({ body: "메모", internal: "true" })).toEqual({ ok: true, value: { body: "메모", internal: false } })
  })
  it("빈 글·긴 글", () => {
    expect(validateMessage({ body: "  " })).toEqual({ ok: false, error: "body" })
    expect(validateMessage({})).toEqual({ ok: false, error: "body" })
    expect(validateMessage({ body: "가".repeat(SUPPORT_LIMITS.body + 1) })).toEqual({ ok: false, error: "body_long" })
  })
})

describe("farmerCanTransition", () => {
  it("닫기 — 닫힌 것만 빼고 모두", () => {
    for (const s of ["open", "in_progress", "waiting_user", "resolved"] as const) {
      expect(farmerCanTransition(s, "close", null, NOW)).toEqual({ ok: true, next: "closed" })
    }
    expect(farmerCanTransition("closed", "close", NOW, NOW)).toEqual({ ok: false, error: "closed" })
  })

  it("다시 열기 — 닫히거나 해결된 것만, 14일 안에", () => {
    expect(farmerCanTransition("closed", "reopen", NOW - DAY, NOW)).toEqual({ ok: true, next: "open" })
    expect(farmerCanTransition("resolved", "reopen", NOW - DAY, NOW)).toEqual({ ok: true, next: "open" })
    expect(farmerCanTransition("closed", "reopen", NOW - 14 * DAY, NOW)).toEqual({ ok: true, next: "open" })
    expect(farmerCanTransition("closed", "reopen", NOW - 14 * DAY - 1, NOW)).toEqual({ ok: false, error: "reopen_expired" })
    expect(farmerCanTransition("open", "reopen", NOW, NOW)).toEqual({ ok: false, error: "not_closed" })
    expect(farmerCanTransition("waiting_user", "reopen", NOW, NOW)).toEqual({ ok: false, error: "not_closed" })
  })

  it("닫은 시각을 모르면 다시 열 수 없다", () => {
    expect(farmerCanTransition("closed", "reopen", null, NOW)).toEqual({ ok: false, error: "reopen_expired" })
    expect(farmerCanTransition("closed", "reopen", NaN, NOW)).toEqual({ ok: false, error: "reopen_expired" })
  })

  it("농가는 다른 상태로 바꿀 수 없다", () => {
    for (const a of ["resolved", "in_progress", "open", "", undefined, null, { action: "close" }]) {
      expect(farmerCanTransition("open", a, null, NOW)).toEqual({ ok: false, error: "action" })
    }
  })
})

describe("validateOperatorPatch", () => {
  it("아는 칸만 추린다", () => {
    expect(validateOperatorPatch({ status: "resolved", priority: "high", assignee: "  김 운영  ", farm_id: FARM, diagnostics: {} }))
      .toEqual({ ok: true, value: { status: "resolved", priority: "high", assignee: "김 운영" } })
  })
  it("빈 담당자는 해제(null)", () => {
    expect(validateOperatorPatch({ assignee: "" })).toEqual({ ok: true, value: { assignee: null } })
    expect(validateOperatorPatch({ assignee: null })).toEqual({ ok: true, value: { assignee: null } })
  })
  it("틀린 값·빈 요청", () => {
    expect(validateOperatorPatch({ status: "done" })).toEqual({ ok: false, error: "status" })
    expect(validateOperatorPatch({ priority: "asap" })).toEqual({ ok: false, error: "priority" })
    expect(validateOperatorPatch({ assignee: "가".repeat(SUPPORT_LIMITS.assignee + 1) })).toEqual({ ok: false, error: "assignee_long" })
    expect(validateOperatorPatch({})).toEqual({ ok: false, error: "empty" })
    expect(validateOperatorPatch({ title: "x" })).toEqual({ ok: false, error: "empty" })
    expect(validateOperatorPatch(null)).toEqual({ ok: false, error: "empty" })
  })
})

describe("hasUnreadReply", () => {
  const m = (author_role: "farmer" | "operator" | "system", created_at: string, internal = false) => ({ author_role, created_at, internal })
  it("마지막 공개 글이 운영자 것이면 새 답글", () => {
    expect(hasUnreadReply([])).toBe(false)
    expect(hasUnreadReply([m("operator", "2026-12-25T01:00:00Z")])).toBe(true)
    expect(hasUnreadReply([m("operator", "2026-12-25T01:00:00Z"), m("farmer", "2026-12-25T02:00:00Z")])).toBe(false)
    // 순서가 뒤섞여 와도 시각으로 본다
    expect(hasUnreadReply([m("farmer", "2026-12-25T02:00:00Z"), m("operator", "2026-12-25T03:00:00Z")])).toBe(true)
  })
  it("내부 메모와 시스템 글은 세지 않는다", () => {
    expect(hasUnreadReply([m("farmer", "2026-12-25T01:00:00Z"), m("operator", "2026-12-25T02:00:00Z", true)])).toBe(false)
    expect(hasUnreadReply([m("operator", "2026-12-25T01:00:00Z"), m("system", "2026-12-25T02:00:00Z")])).toBe(true)
  })
})

describe("maskEmail", () => {
  it("앞 두 글자와 도메인만 남긴다", () => {
    expect(maskEmail("grower@example.com")).toBe("gr***@example.com")
    expect(maskEmail("  grower@example.com ")).toBe("gr***@example.com")
    expect(maskEmail("ab@example.com")).toBe("a***@example.com")
    expect(maskEmail("a@example.com")).toBe("a***@example.com")
  })
  it("이메일 모양이 아니면 아무것도 드러내지 않는다", () => {
    expect(maskEmail("not-an-email")).toBe("***")
    expect(maskEmail("@example.com")).toBe("***")
    expect(maskEmail("grower@")).toBe("***")
    expect(maskEmail("")).toBe("")
    expect(maskEmail(null)).toBe("")
    expect(maskEmail(undefined)).toBe("")
  })
})

describe("buildDiagnostics", () => {
  const integration = {
    farm_id: FARM,
    generated_at: "2026-12-25T03:00:00.000Z",
    summary: { total: 2, ok: 1, delayed: 0, offline: 1, never: 0, inactive: 0, api_key: KEY48 },
    devices: [
      {
        device_id: DEVICE, device_name: "아라온 브리지", tank_id: FARM, tank_name: "베드 1",
        state: "offline", last_seen_at: "2026-12-25T02:00:00Z", last_reading_at: "2026-12-25T02:00:00Z",
        readings_24h: 1380, expected_24h: 1440, warnings: ["backlog", "clock_skew", KEY48, 5],
        // 기기 줄이 통째로 실려 온 경우
        api_key: KEY48, last_payload: { ph: 7.1, key: KEY48 }, serial: "SN-1",
        heartbeat: {
          agent: "araon-bridge", version: "0.2.0", reported_at: "2026-12-25T02:00:00Z",
          outbox_pending: 12, rejected_count: 3, last_error: `401 유효하지 않은 기기 키입니다. key=${KEY48}`,
          last_error_at: "2026-12-25T02:10:00Z", clock_skew_s: 2, config_ok: true,
          started_at: "2026-12-24T00:00:00Z", outbox_oldest_at: null, last_sent_at: "2026-12-25T01:59:00Z",
          // 이름표 없이 다른 글자에 붙은 키, 민감한 이름의 칸, 중첩
          detail: { facility: "W4.1", codes: 6, note: `id_${KEY48}`, device_key: KEY48, nested: { k: KEY48 } }, api_key: KEY48,
        },
      },
      "not-a-device",
      { device_id: KEY48, device_name: KEY48, state: "hacked", last_seen_at: KEY48, readings_24h: "many", heartbeat: KEY48 },
    ],
    events: [
      { kind: "offline", device_name: "아라온 브리지", detail: `Bearer ${KEY48}`, created_at: "2026-12-25T02:31:00Z", api_key: KEY48 },
      { kind: KEY48, detail: 7 },
    ],
    api_key: KEY48,
    last_payload: { any: KEY48 },
    keys: [KEY48],
  }

  it("아는 칸만 옮긴다", () => {
    const d = buildDiagnostics(integration) as { summary: unknown; devices: Record<string, unknown>[]; events: Record<string, unknown>[] }
    expect(Object.keys(d).sort()).toEqual(["devices", "events", "farm_id", "farm_name", "generated_at", "summary", "tables_missing"])
    expect(d.summary).toEqual({ total: 2, ok: 1, delayed: 0, offline: 1, never: 0, inactive: 0 })
    expect(d.devices).toHaveLength(2)
    expect(d.devices[0]).toEqual({
      device_id: DEVICE, device_name: "아라온 브리지", tank_id: FARM, tank_name: "베드 1",
      state: "offline", last_seen_at: "2026-12-25T02:00:00.000Z", last_reading_at: "2026-12-25T02:00:00.000Z",
      readings_24h: 1380, expected_24h: 1440, warnings: ["backlog", "clock_skew"],
      heartbeat: {
        agent: "araon-bridge", version: "0.2.0", reported_at: "2026-12-25T02:00:00.000Z",
        started_at: "2026-12-24T00:00:00.000Z", outbox_pending: 12, outbox_oldest_at: null, rejected_count: 3,
        last_error: "401 유효하지 않은 기기 키입니다. key=[가림]",
        last_error_at: "2026-12-25T02:10:00.000Z", last_sent_at: "2026-12-25T01:59:00.000Z", clock_skew_s: 2, config_ok: true,
        detail: { facility: "W4.1", codes: 6, note: "id_[가림]" },
      },
    })
    // 엉뚱한 값은 null 로
    expect(d.devices[1]).toMatchObject({ device_id: null, state: null, last_seen_at: null, readings_24h: null, heartbeat: null })
    expect(d.events[0].detail).not.toContain(KEY48)
    expect(d.events[1]).toEqual({ device_id: null, kind: null, device_name: null, detail: null, created_at: null })
  })

  it("기기 키·last_payload 가 입력 어디에 있어도 결과에 남지 않는다", () => {
    const json = JSON.stringify(buildDiagnostics(integration))
    expect(json).not.toContain(KEY48)
    expect(json).not.toMatch(/[0-9a-f]{48}/i)
    expect(json).not.toContain("api_key")
    expect(json).not.toContain("last_payload")
    expect(json).not.toContain("SN-1")
  })

  it("JSON 으로 그대로 저장할 수 있고, 줄 수에 상한이 있다", () => {
    const many = {
      ...integration,
      summary: { total: Infinity, ok: NaN },
      devices: Array.from({ length: 500 }, () => integration.devices[0]),
      events: Array.from({ length: 500 }, () => integration.events[0]),
    }
    const d = buildDiagnostics(many) as { summary: Record<string, unknown>; devices: unknown[]; events: unknown[] }
    expect(JSON.parse(JSON.stringify(d))).toEqual(d)
    expect(d.summary.total).toBe(null)
    expect(d.summary.ok).toBe(null)
    expect(d.devices.length).toBeLessThanOrEqual(60)
    expect(d.events.length).toBeLessThanOrEqual(30)
  })

  it("긴 글은 자른다", () => {
    const d = buildDiagnostics({ devices: [{ heartbeat: { last_error: "오".repeat(5000) } }] }) as { devices: { heartbeat: { last_error: string } }[] }
    expect(d.devices[0].heartbeat.last_error).toHaveLength(300)
  })

  it("자료가 없으면 빈 객체", () => {
    for (const v of [null, undefined, "x", 1, []]) expect(buildDiagnostics(v)).toEqual({})
  })
})
