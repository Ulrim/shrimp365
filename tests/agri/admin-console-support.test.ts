// 운영자 A/S·연동 관제 화면의 순수 계산(components/admin/{support,integration}/logic.ts)과 메뉴 권한.
import { describe, expect, it } from "vitest"
import type { DeviceIntegration, FarmIntegration, HeartbeatView } from "@/lib/integration-status"
import { summarize } from "@/lib/integration-status"
import { buildDiagnostics } from "@/lib/support"
import { ADMIN_PAGES, adminAccess, adminPageOf, firstAllowedAdminHref } from "@/lib/admin-access"
import {
  ageLabel, deviceFacts, durationLabel, fleetRows, fleetTotals, skewLabel,
} from "@/components/admin/integration/logic"
import {
  compareDevices, controlConflicts, elapsedInfo, farmerReadState, parseSnapshot, rebaseControls, systemMessageLabel,
} from "@/components/admin/support/logic"

const NOW = Date.parse("2026-12-25T03:00:00Z")
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

function hb(over: Partial<HeartbeatView> = {}): HeartbeatView {
  return {
    agent: "araon-bridge", version: "0.2.0", reported_at: ago(1), started_at: ago(600),
    outbox_pending: 0, outbox_oldest_at: null, rejected_count: 0, last_error: null, last_error_at: null,
    last_sent_at: ago(1), clock_skew_s: 2, config_ok: true, detail: {}, ...over,
  }
}

function dev(id: string, over: Partial<DeviceIntegration> = {}): DeviceIntegration {
  return {
    device_id: id, device_name: `기기 ${id}`, tank_id: `t-${id}`, tank_name: "베드 1", state: "ok",
    last_seen_at: ago(1), last_reading_at: ago(1), readings_24h: 1380, expected_24h: 1440,
    heartbeat: hb(), warnings: [], ...over,
  }
}

function farm(id: string, name: string, devices: DeviceIntegration[]): FarmIntegration {
  return {
    farm_id: id, farm_name: name, generated_at: new Date(NOW).toISOString(),
    summary: summarize(devices), devices, events: [], tablesMissing: false,
  }
}

describe("시간 표기", () => {
  it("기준 시각에서 본 경과", () => {
    expect(ageLabel(NOW, ago(0))).toBe("방금 전")
    expect(ageLabel(NOW, ago(59))).toBe("59분 전")
    expect(ageLabel(NOW, ago(60))).toBe("1시간 전")
    expect(ageLabel(NOW, ago(60 * 49))).toBe("2일 전")
    expect(ageLabel(NOW, null)).toBe("—")
    expect(ageLabel(NaN, ago(1))).toBe("—")
  })
  it("분을 읽기 쉬운 길이로", () => {
    expect(durationLabel(45)).toBe("45분")
    expect(durationLabel(120)).toBe("2시간")
    expect(durationLabel(200)).toBe("3시간 20분")
    expect(durationLabel(60 * 52)).toBe("2일 4시간")
    expect(durationLabel(-5)).toBe("0분")
  })
  it("시계 차이는 방향을 글자로", () => {
    expect(skewLabel(null)).toBe("—")
    expect(skewLabel(0)).toBe("0초")
    expect(skewLabel(45)).toBe("45초 빠름")
    expect(skewLabel(-600)).toBe("10분 느림")
  })
})

describe("elapsedInfo — 응대 경과", () => {
  const base = { created_at: ago(30), updated_at: ago(30), first_response_at: null, resolved_at: null, status: "open" as const }
  it("첫 답글 전: 4시간까지 중립, 넘으면 주의, 24시간 넘으면 지연", () => {
    expect(elapsedInfo(base, NOW)).toMatchObject({ minutes: 30, tone: null, late: false, awaiting: true })
    expect(elapsedInfo({ ...base, created_at: ago(240) }, NOW).tone).toBe(null)
    expect(elapsedInfo({ ...base, created_at: ago(241) }, NOW)).toMatchObject({ tone: "warn", late: false })
    expect(elapsedInfo({ ...base, created_at: ago(1441) }, NOW)).toMatchObject({ tone: "danger", late: true })
  })
  it("답글이 나간 요청은 오래돼도 색을 주지 않는다", () => {
    const r = { ...base, created_at: ago(3000), first_response_at: ago(2900), status: "waiting_user" as const }
    expect(elapsedInfo(r, NOW)).toMatchObject({ tone: null, late: false, awaiting: false, minutes: 3000 })
  })
  it("끝난 요청은 끝난 때까지만 센다", () => {
    const r = { ...base, created_at: ago(3000), resolved_at: ago(2000), status: "resolved" as const }
    expect(elapsedInfo(r, NOW)).toMatchObject({ minutes: 1000, tone: null, awaiting: false })
    // 해결 시각 없이 닫힌 요청(농가가 닫음)은 마지막 변경 시각까지
    const c = { ...base, created_at: ago(3000), updated_at: ago(2500), status: "closed" as const }
    expect(elapsedInfo(c, NOW).minutes).toBe(500)
  })
})

describe("deviceFacts", () => {
  it("브리지 기기의 줄", () => {
    const facts = Object.fromEntries(deviceFacts(dev("a", {
      state: "offline", last_seen_at: ago(90),
      heartbeat: hb({ outbox_pending: 1200, outbox_oldest_at: ago(95), rejected_count: 3, clock_skew_s: -300, config_ok: false, last_error: "HTTP 401", last_error_at: ago(10) }),
    }), NOW).map(f => [f.key, f.value]))
    expect(facts.state).toBe("끊김")
    expect(facts.last_seen).toBe("1시간 전")
    // 값은 90분째 안 오는데 연동기는 1분 전에도 살아 있었다 — 두 줄이 따로 보여야 한다.
    expect(facts.bridge).toBe("살아 있음 (1분 전)")
    expect(facts.rate).toBe("1,380 / 1,440 (96%)")
    expect(facts.backlog).toBe("1,200줄 (가장 오래된 것 1시간 전)")
    expect(facts.rejected).toBe("3건")
    expect(facts.skew).toBe("5분 느림")
    expect(facts.version).toBe("araon-bridge 0.2.0")
    expect(facts.config).toBe("오류로 멈춤")
    expect(facts.error).toBe("(10분 전) HTTP 401")
  })
  it("연동기 생존은 서버 값(bridge_alive)을 따르고, 없으면(옛 스냅숏) 하트비트 시각으로 잰다", () => {
    const bridge = (d: Parameters<typeof deviceFacts>[0]) => deviceFacts(d, NOW).find(f => f.key === "bridge")!.value
    expect(bridge(dev("a", { bridge_alive: false, heartbeat: hb({ reported_at: ago(1) }) }))).toBe("응답 없음 (1분 전)")
    expect(bridge(dev("a", { heartbeat: hb({ reported_at: ago(40) }) }))).toBe("응답 없음 (40분 전)")
    expect(bridge(dev("a", { heartbeat: null }))).toBe("—")
  })
  it("기대 건수를 모르면(0) 비율을 지어내지 않는다", () => {
    const rate = (d: Parameters<typeof deviceFacts>[0]) => deviceFacts(d, NOW).find(f => f.key === "rate")!.value
    expect(rate(dev("a", { readings_24h: 288, expected_24h: 0 }))).toBe("288건 (기대 건수 모름)")
    expect(rate(dev("a", { readings_24h: 288, expected_24h: 288, interval_s: 300, interval_source: "reported" })))
      .toBe("288 / 288 (100%) · 300초 주기(연동기 보고)")
    expect(rate(dev("a", { readings_24h: 300, expected_24h: 288, interval_s: 300, interval_source: "observed" })))
      .toBe("300 / 288 (100%) · 300초 주기(받은 값으로 추정)")
  })
  it("하트비트가 없는 기기는 브리지 줄이 빈칸", () => {
    const facts = Object.fromEntries(deviceFacts(dev("a", { heartbeat: null }), NOW).map(f => [f.key, f.value]))
    expect(facts.backlog).toBe("—")
    expect(facts.version).toBe("—")
    expect(facts.error).toBe("—")
  })
})

describe("진단 스냅숏 ↔ 지금", () => {
  it("첨부가 없으면 null", () => {
    expect(parseSnapshot({})).toBeNull()
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot("x")).toBeNull()
  })

  it("서버가 만든 스냅숏을 읽고 바뀐 줄만 표시한다", () => {
    const thenMs = NOW - 120 * 60_000
    const atThen = (min: number) => new Date(thenMs - min * 60_000).toISOString()
    const then = {
      ...farm("f1", "농장", [
        dev("11111111-1111-4111-8111-111111111111", {
          state: "offline", last_seen_at: atThen(45), readings_24h: 700,
          heartbeat: hb({ outbox_pending: 500, last_error: "ECONNRESET", last_error_at: atThen(40) }), warnings: ["backlog"],
        }),
        dev("22222222-2222-4222-8222-222222222222", { device_name: "지워진 기기" }),
      ]),
      generated_at: new Date(thenMs).toISOString(),
    }
    const snapshot = parseSnapshot(buildDiagnostics(then))
    expect(snapshot?.devices).toHaveLength(2)
    expect(snapshot?.devices[0].warnings).toEqual(["backlog"])

    const current = farm("f1", "농장", [
      dev("11111111-1111-4111-8111-111111111111", { heartbeat: hb({ last_error: "ECONNRESET", last_error_at: atThen(40) }) }),
      dev("33333333-3333-4333-8333-333333333333", { device_name: "새 기기" }),
    ])
    const out = compareDevices(snapshot, current, NOW)
    expect(out.map(d => d.name)).toEqual(["기기 11111111-1111-4111-8111-111111111111", "새 기기", "지워진 기기"])

    const row = (i: number, key: string) => out[i].rows.find(r => r.key === key)!
    expect(row(0, "state")).toMatchObject({ before: "끊김", now: "정상", changed: true })
    // 스냅숏의 "n분 전"은 요청 시각 기준이다
    expect(row(0, "last_seen")).toMatchObject({ before: "45분 전", now: "1분 전", changed: true })
    expect(row(0, "backlog")).toMatchObject({ before: "500줄", now: "0줄", changed: true })
    // 같은 오류가 그대로면 표기(경과)가 달라도 바뀐 것이 아니다
    expect(row(0, "error").changed).toBe(false)
    expect(row(0, "version").changed).toBe(false)
    // 한쪽에만 있는 기기는 바뀐 줄로 치지 않는다
    expect(out[1].before).toBeNull()
    expect(out[1].rows.every(r => r.before === null && !r.changed)).toBe(true)
    expect(out[2].now).toBeNull()
    expect(out[2].rows.every(r => r.now === null && !r.changed)).toBe(true)
  })

  it("숫자가 같은 '24시간 수신' 줄은 바뀐 것이 아니다 — 주기 출처 표기가 달라도", () => {
    const d = dev("11111111-1111-4111-8111-111111111111", {
      state: "never", last_seen_at: null, readings_24h: 0, expected_24h: 1440, interval_s: 60, interval_source: "reported",
    })
    const f = farm("f1", "농장", [d])
    // 지금 서버가 만드는 스냅숏: 출처까지 남으므로 두 쪽 글자가 같다.
    const fresh = compareDevices(parseSnapshot(buildDiagnostics(f)), f, NOW)[0].rows.find(r => r.key === "rate")!
    expect(fresh.before).toBe(fresh.now)
    expect(fresh.now).toContain("60초 주기(연동기 보고)")
    expect(fresh.changed).toBe(false)
    // 출처를 남기기 전의 스냅숏: 글자는 다르지만(출처 없음) 숫자가 같으니 바뀐 것이 아니다.
    const old = buildDiagnostics(f) as { devices: Record<string, unknown>[] }
    delete old.devices[0].interval_source
    const legacy = compareDevices(parseSnapshot(old), f, NOW)[0].rows.find(r => r.key === "rate")!
    expect(legacy.before).not.toBe(legacy.now)
    expect(legacy.changed).toBe(false)
    // 숫자가 달라지면 바뀐 것이다.
    const later = farm("f1", "농장", [{ ...d, readings_24h: 30 }])
    expect(compareDevices(parseSnapshot(buildDiagnostics(f)), later, NOW)[0].rows.find(r => r.key === "rate")!.changed).toBe(true)
  })

  it("스냅숏이 없으면 지금 상태만, 지금을 못 읽으면 스냅숏만", () => {
    const current = farm("f1", "농장", [dev("a")])
    expect(compareDevices(null, current, NOW)[0].rows[0]).toMatchObject({ before: null, now: "정상", changed: false })
    const snapshot = parseSnapshot({ generated_at: ago(60), devices: [{ device_name: "x", state: "weird", heartbeat: "no" }, 3] })
    expect(snapshot?.devices).toHaveLength(1)
    expect(snapshot?.devices[0]).toMatchObject({ state: null, heartbeat: null })
    expect(compareDevices(snapshot, null, NOW)).toHaveLength(1)
    expect(compareDevices(null, null, NOW)).toEqual([])
  })
})

describe("fleetRows — 농장별 집계", () => {
  const farms = [
    farm("a", "가 농장", [dev("1")]),
    farm("b", "나 농장", [
      dev("2", { state: "offline", last_seen_at: ago(300), heartbeat: hb({ outbox_pending: 40, last_error: "옛 오류", last_error_at: ago(500) }), warnings: ["backlog"] }),
      dev("3", { state: "offline", last_seen_at: ago(900), heartbeat: hb({ version: "0.1.0", outbox_pending: 2, last_error: "새 오류", last_error_at: ago(5), config_ok: false }), warnings: ["backlog", "config_error"] }),
    ]),
    farm("c", "다 농장", [dev("4", { state: "delayed" })]),
    farm("d", "라 농장", [dev("5", { state: "never", last_seen_at: null })]),
    farm("e", "마 농장", [dev("6", { state: "never", last_seen_at: null, heartbeat: null }), dev("7")]),
  ]
  const rows = fleetRows(farms)

  it("끊김 → 늦어짐 → 이름 순", () => {
    expect(rows.map(r => r.farm_id)).toEqual(["b", "c", "a", "d", "e"])
  })
  it("밀린 줄·가장 오래된 끊김·경고·버전·마지막 오류를 모은다", () => {
    const b = rows[0]
    expect(b.backlog).toBe(42)
    expect(b.oldestOfflineAt).toBe(ago(900))
    expect(b.warnings).toEqual(["config_error", "backlog"])
    expect(b.versions).toEqual(["0.1.0", "0.2.0"])
    expect(b.lastError).toMatchObject({ message: "새 오류", device: "기기 3" })
  })
  it("손볼 농장 판정", () => {
    const problem = Object.fromEntries(rows.map(r => [r.farm_id, r.problem]))
    // 하트비트는 오는데 측정값이 없는 기기(d)는 문제, 브리지가 아닌 기기가 조용한 것(e)은 아니다
    expect(problem).toEqual({ a: false, b: true, c: true, d: true, e: false })
  })
  it("합계", () => {
    expect(fleetTotals(rows)).toEqual({ total: 7, ok: 2, delayed: 1, offline: 2, never: 2, inactive: 0 })
  })
})

describe("관리자 메뉴 권한 — A/S 요청·연동 관제", () => {
  it("admin 만 본다", () => {
    expect(adminAccess({ email: "a@example.com", role: "admin" })).toMatchObject({ support: true, integration: true })
    expect(adminAccess({ email: "m@example.com", role: "manager" })).toMatchObject({ support: false, integration: false, control: true })
    expect(adminAccess({ email: "f@example.com", role: "farmer" })).toMatchObject({ console: false, support: false, integration: false })
    expect(adminAccess(null)).toMatchObject({ support: false, integration: false })
  })
  it("하위 주소는 부모 화면의 키를 물려받는다", () => {
    expect(adminPageOf("/admin/support")).toBe("support")
    expect(adminPageOf("/admin/support/1b2c/")).toBe("support")
    expect(adminPageOf("/admin/integration")).toBe("integration")
    expect(ADMIN_PAGES.map(p => p.key)).toContain("support")
  })
  it("매니저의 첫 화면은 그대로 관제센터", () => {
    expect(firstAllowedAdminHref(adminAccess({ email: "m@example.com", role: "manager" }))).toBe("/admin/control")
  })
})

describe("처리 폼 — 서버 값이 바뀌어 들어와도 저장하지 않은 칸은 남는다", () => {
  const base = { status: "waiting_user", priority: "normal", assignee: null } as const

  it("농가 답글로 상태만 바뀌면 고쳐 둔 우선순위·담당은 그대로", () => {
    const local = { status: "waiting_user", priority: "urgent", assignee: "김담당" } as const
    const saved = { status: "in_progress", priority: "normal", assignee: null } as const
    expect(rebaseControls(local, base, saved)).toEqual({ status: "in_progress", priority: "urgent", assignee: "김담당" })
  })

  it("손대지 않은 폼은 통째로 새 값을 따른다", () => {
    const local = { status: "waiting_user", priority: "normal", assignee: "" } as const
    const saved = { status: "closed", priority: "high", assignee: "박담당" } as const
    expect(rebaseControls(local, base, saved)).toEqual({ status: "closed", priority: "high", assignee: "박담당" })
  })

  it("고쳐 둔 상태는 서버 상태가 바뀌어도 덮어쓰지 않는다", () => {
    const local = { status: "resolved", priority: "normal", assignee: "" } as const
    const saved = { status: "in_progress", priority: "normal", assignee: null } as const
    expect(rebaseControls(local, base, saved).status).toBe("resolved")
  })
})

describe("처리 폼 — 고쳐 둔 칸의 서버 값이 바뀌면 알리고 고르게 한다", () => {
  const base = { status: "in_progress", priority: "normal", assignee: null } as const

  it("'해결됨'을 골라 둔 사이 농가가 닫았다 — 상태가 다투는 칸이다", () => {
    const local = { status: "resolved", priority: "normal", assignee: "" } as const
    const saved = { status: "closed", priority: "normal", assignee: null } as const
    expect(rebaseControls(local, base, saved).status).toBe("resolved")
    expect(controlConflicts(local, base, saved)).toEqual(["status"])
  })

  it("손대지 않은 칸이 바뀐 것은 다툼이 아니다(그냥 새 값을 따른다)", () => {
    const local = { status: "in_progress", priority: "urgent", assignee: "" } as const
    const saved = { status: "waiting_user", priority: "normal", assignee: null } as const
    expect(controlConflicts(local, base, saved)).toEqual([])
  })

  it("고쳐 둔 값이 새 서버 값과 같으면 물을 것이 없다", () => {
    const local = { status: "closed", priority: "normal", assignee: "" } as const
    const saved = { status: "closed", priority: "normal", assignee: null } as const
    expect(controlConflicts(local, base, saved)).toEqual([])
  })

  it("우선순위·담당도 같은 규칙이다", () => {
    const local = { status: "in_progress", priority: "urgent", assignee: " 김담당 " } as const
    const saved = { status: "in_progress", priority: "high", assignee: "박담당" } as const
    expect(controlConflicts(local, base, saved)).toEqual(["priority", "assignee"])
  })
})

describe("대화 기록 — 운영자 화면", () => {
  it("코드는 운영자 말로, 옛 줄은 그대로", () => {
    expect(systemMessageLabel("status:open:waiting_user")).toBe("상태: 접수됨 → 답변 기다림")
    expect(systemMessageLabel("farmer_closed")).toBe("농가가 요청을 닫았습니다")
    expect(systemMessageLabel("farmer_reopened")).toBe("농가가 요청을 다시 열었습니다")
    expect(systemMessageLabel("농가가 요청을 닫았습니다.")).toBe("농가가 요청을 닫았습니다.")
  })

  it("농가가 마지막 공개 답글을 읽었는지", () => {
    const msgs = [
      { author_role: "operator", internal: false, created_at: ago(60) },
      { author_role: "operator", internal: true, created_at: ago(10) },
    ] as const
    expect(farmerReadState(msgs, null)).toBe("unread")
    expect(farmerReadState(msgs, ago(90))).toBe("unread")
    expect(farmerReadState(msgs, ago(30))).toBe("read")
    // 열람 시각 칸이 없는 DB, 공개 답글이 없는 요청 — 모른다
    expect(farmerReadState(msgs, undefined)).toBeNull()
    expect(farmerReadState([{ author_role: "farmer", internal: false, created_at: ago(5) }], ago(1))).toBeNull()
  })
})
