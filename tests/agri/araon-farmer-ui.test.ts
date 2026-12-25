// 연동 상태·A/S 요청 화면의 순수 로직 — 정렬, 수신율, 답 한 줄, 체험 계정 저장소.
import { describe, expect, it } from "vitest"
import {
  blockedCount, eventLabel, headlineOf, ratePct, skewMinutes, sortDevices, supportHref, type LinkDevice,
} from "@/components/agri/integration/integration-api"
import {
  SupportApiError, byUrgency, isCategory, showReplyBox, supportErrorText, systemMessageText, threadTime, type SupportRequest,
} from "@/components/agri/support/support-api"
import { supportMock } from "@/components/agri/support/support-mock"
import { AgriApiError } from "@/components/agri/forecast/forecast-api"
import { mockAgriIntegration, mockSupportRequests } from "@/lib/mock-data"
import { bridgeAlive, deviceState, deviceWarnings, expected24h, reportedIntervalS, summarize } from "@/lib/integration-status"
import { agriDict } from "@/lib/i18n/agri"

const dev = (over: Partial<LinkDevice>): LinkDevice => ({
  device_id: "d", device_name: "dev", tank_id: "t", tank_name: null, state: "ok",
  last_seen_at: null, last_reading_at: null, readings_24h: 0, expected_24h: 1440, heartbeat: null, warnings: [],
  ...over,
})

describe("연동 상태 표시 도우미", () => {
  it("나쁜 상태부터, 같은 상태는 이름순(숫자는 숫자로)", () => {
    const sorted = sortDevices([
      dev({ device_id: "1", state: "ok", tank_name: "베드 10" }),
      dev({ device_id: "2", state: "inactive", tank_name: "가" }),
      dev({ device_id: "3", state: "offline", tank_name: "하" }),
      dev({ device_id: "4", state: "ok", tank_name: "베드 2" }),
      dev({ device_id: "5", state: "never", tank_name: "나" }),
      dev({ device_id: "6", state: "delayed", tank_name: "다" }),
    ], "ko")
    expect(sorted.map(d => d.device_id)).toEqual(["3", "6", "5", "4", "1", "2"])
  })

  it("수신율은 0~100 으로 자르고, 기대 건수가 없으면 null", () => {
    expect(ratePct({ readings_24h: 1380, expected_24h: 1440 })).toBe(96)
    expect(ratePct({ readings_24h: 2000, expected_24h: 1440 })).toBe(100)
    expect(ratePct({ readings_24h: 0, expected_24h: 1440 })).toBe(0)
    expect(ratePct({ readings_24h: 10, expected_24h: 0 })).toBeNull()
  })

  it("시계 어긋남은 분으로, 1분 미만도 1", () => {
    expect(skewMinutes(-600)).toBe(10)
    expect(skewMinutes(130)).toBe(2)
    expect(skewMinutes(20)).toBe(1)
    expect(skewMinutes(null)).toBe(1)
  })

  it("답 한 줄은 나쁜 것이 이긴다", () => {
    expect(headlineOf({ offline: 1, delayed: 2, ok: 3 })).toBe("offline")
    expect(headlineOf({ offline: 0, delayed: 2, ok: 3 })).toBe("delayed")
    expect(headlineOf({ offline: 0, delayed: 0, ok: 3 })).toBe("ok")
    expect(headlineOf({ offline: 0, delayed: 0, ok: 0 })).toBe("never")
  })

  it("막는 경고가 붙은 베드가 있으면 '모두 잘 들어온다'고 하지 않는다", () => {
    // 한 베드는 정상, 한 베드는 연동기만 켜져 있고 값이 한 번도 안 옴("아직" + no_data)
    const never = [dev({ device_id: "1", state: "ok" }), dev({ device_id: "2", state: "never", warnings: ["no_data"] })]
    expect(headlineOf(summarize(never), never)).toBe("attention")
    expect(blockedCount(never)).toBe(1)
    // 마지막 값은 아직 새것("정상")인데 설정 오류로 전송이 멈춤
    const config = [dev({ device_id: "1", state: "ok", warnings: ["config_error"] })]
    expect(headlineOf(summarize(config), config)).toBe("attention")
    // 끊김이 있으면 끊김이 이긴다. 늦어짐보다는 확인 필요가 먼저다.
    const off = [dev({ device_id: "1", state: "offline", warnings: ["no_data"] }), dev({ device_id: "2", state: "ok" })]
    expect(headlineOf(summarize(off), off)).toBe("offline")
    const late = [dev({ device_id: "1", state: "delayed" }), dev({ device_id: "2", state: "ok", warnings: ["config_error"] })]
    expect(headlineOf(summarize(late), late)).toBe("attention")
    // 기다리면 풀리는 경고(밀림·시계·거절)와 꺼 둔 기기의 옛 경고는 답을 바꾸지 않는다.
    const mild = [dev({ device_id: "1", state: "ok", warnings: ["backlog", "clock_skew", "rejected"] }), dev({ device_id: "2", state: "inactive", warnings: ["config_error"] })]
    expect(headlineOf(summarize(mild), mild)).toBe("ok")
  })

  it("'확인 필요' 답 한 줄이 네 언어에 모두 있다", () => {
    for (const locale of ["ko", "en", "vi", "id"] as const) {
      const h = agriDict(locale).integration.headline
      expect(h.attention).toContain("{{n}}")
      expect(h.attention).not.toBe(h.ok)
    }
  })

  it("닫힘으로 거절된 답글은 칸을 남긴다 — 쓰던 글과 까닭이 사라지지 않게", () => {
    expect(showReplyBox(false, false)).toBe(true)
    expect(showReplyBox(true, false)).toBe(false)
    // 답글이 409(closed_no_reply)로 거절된 뒤 최신 상태(닫힘)를 다시 받아도 칸은 그대로다.
    expect(showReplyBox(true, true)).toBe(true)
  })

  it("사건은 카드 제목과 같은 베드 이름으로 적는다 — 기기 등록 이름이 아니라", () => {
    const devices = [
      dev({ device_id: "d3", device_name: "araon-bed-3", tank_name: "3번 베드" }),
      dev({ device_id: "d4", device_name: "araon-bed-4", tank_name: null }),
    ]
    expect(eventLabel({ device_id: "d3", device_name: "araon-bed-3" }, devices)).toBe("3번 베드")
    // 베드 이름이 없으면 카드 제목도 기기 이름이다.
    expect(eventLabel({ device_id: "d4", device_name: "araon-bed-4" }, devices)).toBe("araon-bed-4")
    // 지금 목록에 없는 기기 — 서버가 실어 준 이름으로.
    expect(eventLabel({ device_id: "gone", device_name: "araon-old", tank_name: "옛 베드" }, devices)).toBe("옛 베드")
    expect(eventLabel({ device_id: "gone", device_name: "araon-old" }, devices)).toBe("araon-old")
    expect(eventLabel({ device_id: null, device_name: null }, devices)).toBe("—")
  })

  it("A/S 주소에는 농장과 분류만 싣는다", () => {
    expect(supportHref("a b")).toBe("/farm365/support?new=1&farm=a%20b&category=connection")
  })
})

describe("목 자료는 서버 판정 규칙과 어긋나지 않는다", () => {
  const now = Date.parse("2026-12-25T03:00:00Z")
  const view = mockAgriIntegration(now)

  it("기기 상태·경고·요약이 순수 함수의 결과와 같다", () => {
    for (const d of view.devices) {
      expect(deviceState(now, { active: true, last_seen_at: d.last_seen_at })).toBe(d.state)
      expect(bridgeAlive(now, d.heartbeat)).toBe(d.bridge_alive)
      expect(deviceWarnings(d.heartbeat, { state: d.state, bridge_alive: d.bridge_alive ?? null })).toEqual(d.warnings)
      // 수신율의 분모는 서버 규칙 그대로 — 주기를 모르면 0(화면은 숨긴다).
      expect(expected24h(d.interval_s)).toBe(d.expected_24h)
      if (d.interval_source === "reported") expect(reportedIntervalS(d.heartbeat)).toBe(d.interval_s)
    }
    expect(summarize(view.devices)).toEqual(view.summary)
    expect(view.devices.map(d => d.state).sort()).toEqual(["delayed", "never", "offline", "ok"])
    expect(view.events).toHaveLength(5)
  })

  it("연동기는 켜져 있는데 값이 끊긴 기기가 있고, 그 사건은 베드 이름으로 읽힌다", () => {
    const silent = view.devices.find(d => d.warnings.includes("no_data"))!
    expect(silent).toMatchObject({ state: "offline", bridge_alive: true })
    // 연동기가 살아 있다는 신호(하트비트)가 방금 왔어도 "마지막으로 받은 때"는 측정값 기준이다.
    expect(Date.parse(silent.heartbeat!.reported_at)).toBeGreaterThan(Date.parse(silent.last_seen_at!))
    const e = view.events.find(x => x.device_id === silent.device_id)!
    expect(e.device_name).toBe(silent.device_name)
    expect(eventLabel(e, view.devices)).toBe(silent.tank_name)
    // 주기를 모르는 기기는 수신율을 내지 않는다.
    expect(ratePct(view.devices.find(d => d.state === "never")!)).toBeNull()
  })

  it("요청 3건은 답변 필요·확인 중·해결됨", () => {
    expect(mockSupportRequests(now).map(t => t.request.status)).toEqual(["waiting_user", "in_progress", "resolved"])
  })
})

describe("A/S 요청 목록·저장소", () => {
  const row = (over: Partial<SupportRequest>): SupportRequest => ({
    id: "x", ticket_no: 1, category: "other", title: "t", status: "open",
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", unread: false, ...over,
  })

  it("답해야 하는 것 → 새 답변 → 최근 순", () => {
    const list = [
      row({ id: "old", updated_at: "2026-12-01T00:00:00Z" }),
      row({ id: "new", updated_at: "2026-12-03T00:00:00Z" }),
      row({ id: "unread", unread: true, status: "in_progress" }),
      row({ id: "wait", status: "waiting_user" }),
    ].sort(byUrgency)
    expect(list.map(r => r.id)).toEqual(["wait", "unread", "new", "old"])
  })

  it("분류 값은 정해진 다섯 가지만", () => {
    expect(isCategory("connection")).toBe(true)
    expect(isCategory("billing")).toBe(false)
    expect(isCategory(null)).toBe(false)
  })

  it("시각은 보는 사람의 시간대로 YYYY-MM-DD HH:mm — 서울로 못 박지 않는다", () => {
    const iso = "2026-12-24T18:05:00Z"
    expect(threadTime(iso, "Asia/Seoul")).toBe("2026-12-25 03:05")
    expect(threadTime(iso, "Asia/Ho_Chi_Minh")).toBe("2026-12-25 01:05")
    expect(threadTime(iso, "Asia/Jakarta")).toBe("2026-12-25 01:05")
    // 시간대를 넘기지 않으면(화면) 실행 환경의 시간대 — 연동 상태 화면과 같은 기준.
    const d = new Date(iso)
    const p2 = (n: number) => String(n).padStart(2, "0")
    expect(threadTime(iso)).toBe(
      `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`)
    expect(threadTime(null)).toBe("–")
    expect(threadTime("엉뚱한 값")).toBe("–")
  })

  it("체험 계정 저장소 — 만들기·답글·닫기·다시 열기", () => {
    const before = supportMock.list()
    expect(before).toHaveLength(3)
    const fresh = before.find(r => r.status === "waiting_user")!
    expect(fresh.unread).toBe(true)
    // 새 답변 표시는 읽음 상태다 — 답글을 쓰지 않아도 열어 보기만 하면 꺼진다.
    supportMock.get(fresh.id)
    expect(supportMock.list().find(r => r.id === fresh.id)?.unread).toBe(false)
    // 농가가 받는 요청에는 운영자 쪽 칸이 없다.
    const got = supportMock.get(fresh.id).request as Record<string, unknown>
    for (const k of ["assignee", "priority", "first_response_at", "user_id", "farmer_seen_at"]) expect(got).not.toHaveProperty(k)

    const created = supportMock.create({ farm_id: "f", category: "data", title: "  값이 이상해요 ", body: "내용", contact: "" })
    expect(created.ticket_no).toBeGreaterThan(Math.max(...before.map(r => r.ticket_no)))
    expect(supportMock.get(created.id).request).toMatchObject({ status: "open", title: "값이 이상해요", contact: null, can_reopen: false })

    const waiting = before.find(r => r.status === "waiting_user")!
    supportMock.reply(waiting.id, "네, 어제 다시 설치했습니다.")
    const after = supportMock.get(waiting.id)
    expect(after.request.status).toBe("in_progress")
    expect(after.messages.at(-1)).toMatchObject({ author_role: "farmer", body: "네, 어제 다시 설치했습니다." })
    expect(supportMock.list().find(r => r.id === waiting.id)?.unread).toBe(false)

    supportMock.change(created.id, "close")
    expect(supportMock.get(created.id).request).toMatchObject({ status: "closed", can_reopen: true })
    expect(supportMock.get(created.id).messages.at(-1)).toMatchObject({ author_role: "system", body: "farmer_closed" })
    expect(() => supportMock.change(created.id, "close")).toThrow(AgriApiError)
    try { supportMock.change(created.id, "close") } catch (e) { expect(e).toMatchObject({ status: 409, code: "closed" }) }
    supportMock.change(created.id, "reopen")
    expect(supportMock.get(created.id).request.status).toBe("open")
    expect(() => supportMock.get("없는-id")).toThrow(AgriApiError)
  })
})

describe("서버가 코드로 주는 것은 보는 사람의 말로 푼다", () => {
  const LOCALES = ["ko", "en", "vi", "id"] as const
  const HANGUL = /[가-힣]/
  // 서버 계약(lib/support.ts SupportError + 라우트의 일반 코드)
  const CODES = [
    "farm", "category", "title", "title_long", "body", "body_long", "contact_long", "action", "empty",
    "closed", "not_closed", "reopen_expired", "open_limit", "closed_no_reply", "thread_full", "conflict", "rate_limited",
    "unauthorized", "forbidden", "not_found", "bad_request", "unavailable", "server_error",
  ]

  it("상태 기록 — 농가 화면의 상태 이름으로, 농가가 한 일은 1인칭으로", () => {
    const ko = agriDict("ko").support
    expect(systemMessageText("status:open:waiting_user", ko)).toBe("상태가 바뀌었습니다: 답변 필요")
    expect(systemMessageText("farmer_closed", ko)).toBe("내가 이 요청을 닫았습니다")
    expect(systemMessageText("farmer_reopened", agriDict("en").support)).toBe("You reopened this request")
    // 코드가 아닌 옛 줄은 그대로
    expect(systemMessageText("상태: 접수 → 농가 답변 대기", ko)).toBe("상태: 접수 → 농가 답변 대기")
    expect(systemMessageText("status:open:nope", ko)).toBe("status:open:nope")
    for (const locale of ["en", "vi", "id"] as const) {
      const s = agriDict(locale).support
      for (const body of ["status:open:in_progress", "status:in_progress:resolved", "farmer_closed", "farmer_reopened"]) {
        const text = systemMessageText(body, s)
        expect(text).not.toMatch(HANGUL)
        expect(text).not.toContain("{{")
        expect(text).not.toBe(body)
      }
    }
  })

  it("오류 — 어떤 코드든 그 언어의 문구가 나오고 서버 문구는 새지 않는다", () => {
    for (const locale of LOCALES) {
      const s = agriDict(locale).support
      for (const code of [...CODES, "처음 보는 코드", null]) {
        const text = supportErrorText(new SupportApiError(409, code), s)
        expect(text.length).toBeGreaterThan(0)
        expect(text).not.toContain("{{")
        if (locale !== "ko") expect(text).not.toMatch(HANGUL)
      }
      expect(supportErrorText(new SupportApiError(409, "open_limit"), s)).toBe(s.limitReached)
      expect(supportErrorText(new SupportApiError(409, "closed_no_reply"), s)).toBe(s.errors.closedNoReply)
      expect(supportErrorText(new SupportApiError(429, "rate_limited"), s)).toBe(s.errors.rateLimited)
      expect(supportErrorText(new SupportApiError(409, "reopen_expired"), s)).toBe(s.reopen.expired)
      // 모르는 코드·연결 실패는 일반 문구
      expect(supportErrorText(new SupportApiError(500, "뭔가"), s)).toBe(s.form.failed)
      expect(supportErrorText(new SupportApiError(0, null), s)).toBe(s.form.failed)
      expect(supportErrorText(new AgriApiError(409, "닫힌 요청에는 답글을 달 수 없습니다."), s)).toBe(s.form.failed)
    }
    expect(supportErrorText(new SupportApiError(400, "title_long"), agriDict("en").support)).toContain("120")
  })

  it("SupportApiError 는 서버 문구를 싣지 않는다", () => {
    expect(new SupportApiError(409, "closed").message).toBe("")
  })
})

describe("사전", () => {
  it("네 언어 모두 자리표시자를 같은 자리에 갖는다", () => {
    const holes = (v: unknown, path = ""): string[] =>
      typeof v === "string" ? [`${path}:${(v.match(/\{\{\w+\}\}/g) ?? []).sort().join(",")}`]
        : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => holes(x, `${path}.${k}`)) : []
    const ko = agriDict("ko")
    for (const locale of ["en", "vi", "id"] as const) {
      const d = agriDict(locale)
      expect(holes(d.integration)).toEqual(holes(ko.integration))
      expect(holes(d.support)).toEqual(holes(ko.support))
    }
  })
})
