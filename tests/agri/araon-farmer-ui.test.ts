// 연동 상태·A/S 요청 화면의 순수 로직 — 정렬, 수신율, 답 한 줄, 체험 계정 저장소.
import { describe, expect, it } from "vitest"
import {
  headlineOf, ratePct, skewMinutes, sortDevices, supportHref, type LinkDevice,
} from "@/components/agri/integration/integration-api"
import { byUrgency, isCategory, seoulTime, type SupportRequest } from "@/components/agri/support/support-api"
import { supportMock } from "@/components/agri/support/support-mock"
import { AgriApiError } from "@/components/agri/forecast/forecast-api"
import { mockAgriIntegration, mockSupportRequests } from "@/lib/mock-data"
import { deviceState, deviceWarnings, summarize } from "@/lib/integration-status"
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
      expect(deviceWarnings(d.heartbeat)).toEqual(d.warnings)
    }
    expect(summarize(view.devices)).toEqual(view.summary)
    expect(view.devices.map(d => d.state).sort()).toEqual(["delayed", "never", "offline", "ok"])
    expect(view.events).toHaveLength(5)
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

  it("시각은 서울 기준 YYYY-MM-DD HH:mm", () => {
    expect(seoulTime("2026-12-24T18:05:00Z")).toBe("2026-12-25 03:05")
    expect(seoulTime(null)).toBe("–")
    expect(seoulTime("엉뚱한 값")).toBe("–")
  })

  it("체험 계정 저장소 — 만들기·답글·닫기·다시 열기", () => {
    const before = supportMock.list()
    expect(before).toHaveLength(3)
    expect(before.find(r => r.status === "waiting_user")?.unread).toBe(true)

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
    expect(() => supportMock.change(created.id, "close")).toThrow(AgriApiError)
    supportMock.change(created.id, "reopen")
    expect(supportMock.get(created.id).request.status).toBe("open")
    expect(() => supportMock.get("없는-id")).toThrow(AgriApiError)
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
