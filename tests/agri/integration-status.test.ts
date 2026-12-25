import { describe, expect, it } from "vitest"
import {
  deviceState, deviceWarnings, expected24h, maskSecrets, sanitizeHeartbeat, summarize,
} from "@/lib/integration-status"

const NOW = Date.parse("2026-12-25T03:00:00.000Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const MIN = 60_000

describe("deviceState", () => {
  it("꺼 둔 기기는 수신 기록과 상관없이 inactive", () => {
    expect(deviceState(NOW, { active: false, last_seen_at: ago(MIN) })).toBe("inactive")
    expect(deviceState(NOW, { active: false, last_seen_at: null })).toBe("inactive")
  })
  it("수신 기록이 없거나 읽을 수 없으면 never", () => {
    expect(deviceState(NOW, { active: true, last_seen_at: null })).toBe("never")
    expect(deviceState(NOW, { active: true })).toBe("never")
    expect(deviceState(NOW, { active: true, last_seen_at: "어제" })).toBe("never")
  })
  it("active 가 비어 있으면 켜 둔 것으로 본다", () => {
    expect(deviceState(NOW, { active: null, last_seen_at: ago(MIN) })).toBe("ok")
  })
  it("정확히 5분은 ok, 1ms 넘으면 delayed", () => {
    expect(deviceState(NOW, { active: true, last_seen_at: ago(5 * MIN) })).toBe("ok")
    expect(deviceState(NOW, { active: true, last_seen_at: ago(5 * MIN + 1) })).toBe("delayed")
  })
  it("정확히 30분은 delayed, 1ms 넘으면 offline", () => {
    expect(deviceState(NOW, { active: true, last_seen_at: ago(30 * MIN) })).toBe("delayed")
    expect(deviceState(NOW, { active: true, last_seen_at: ago(30 * MIN + 1) })).toBe("offline")
  })
  it("수신 시각이 조금 앞서 있어도 ok", () => {
    expect(deviceState(NOW, { active: true, last_seen_at: ago(-2000) })).toBe("ok")
  })
})

describe("deviceWarnings", () => {
  const clean = { outbox_pending: 0, config_ok: true, clock_skew_s: 2, rejected_count: 0 }
  it("하트비트가 없으면 경고도 없다", () => {
    expect(deviceWarnings(null)).toEqual([])
    expect(deviceWarnings(undefined)).toEqual([])
  })
  it("문제없는 하트비트는 빈 목록", () => {
    expect(deviceWarnings(clean)).toEqual([])
    expect(deviceWarnings({ ...clean, clock_skew_s: null })).toEqual([])
  })
  it("사유마다 코드를 싣는다", () => {
    expect(deviceWarnings({ ...clean, outbox_pending: 3 })).toEqual(["backlog"])
    expect(deviceWarnings({ ...clean, config_ok: false })).toEqual(["config_error"])
    expect(deviceWarnings({ ...clean, rejected_count: 1 })).toEqual(["rejected"])
    expect(deviceWarnings({ outbox_pending: 1, config_ok: false, clock_skew_s: -500, rejected_count: 9 }))
      .toEqual(["backlog", "config_error", "clock_skew", "rejected"])
  })
  it("시계 어긋남은 120초를 넘을 때만(양쪽 방향)", () => {
    expect(deviceWarnings({ ...clean, clock_skew_s: 120 })).toEqual([])
    expect(deviceWarnings({ ...clean, clock_skew_s: -120 })).toEqual([])
    expect(deviceWarnings({ ...clean, clock_skew_s: 121 })).toEqual(["clock_skew"])
    expect(deviceWarnings({ ...clean, clock_skew_s: -121 })).toEqual(["clock_skew"])
  })
})

describe("summarize", () => {
  it("상태별로 센다", () => {
    expect(summarize([
      { state: "ok" }, { state: "ok" }, { state: "delayed" }, { state: "offline" },
      { state: "never" }, { state: "inactive" },
    ])).toEqual({ total: 6, ok: 2, delayed: 1, offline: 1, never: 1, inactive: 1 })
  })
  it("기기가 없으면 모두 0", () => {
    expect(summarize([])).toEqual({ total: 0, ok: 0, delayed: 0, offline: 0, never: 0, inactive: 0 })
  })
})

describe("expected24h", () => {
  it("주기로 하루 기대 건수를 낸다", () => {
    expect(expected24h(60)).toBe(1440)
    expect(expected24h(300)).toBe(288)
  })
  it("주기를 모르거나 이상하면 1분으로 본다", () => {
    for (const v of [undefined, null, 0, -5, NaN, Infinity]) expect(expected24h(v)).toBe(1440)
  })
})

describe("maskSecrets", () => {
  const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef"
  it("기기 키(긴 16진수)를 가린다", () => {
    const out = maskSecrets(`401 for key ${KEY} at /api/sensors/data`)
    expect(out).not.toContain(KEY)
    expect(out).toContain("/api/sensors/data")
  })
  it("이름표가 붙은 값·Bearer·JWT 를 가린다", () => {
    expect(maskSecrets("X-Device-Key: abcd1234zz")).not.toContain("abcd1234zz")
    expect(maskSecrets("FARM365_KEY_A=shortkey1")).not.toContain("shortkey1")
    expect(maskSecrets('{"token":"tok_live_9999"}')).not.toContain("tok_live_9999")
    expect(maskSecrets("Authorization: Bearer abc.def-ghi_123")).not.toContain("abc.def-ghi_123")
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4"
    expect(maskSecrets(`got ${jwt}`)).not.toContain(jwt)
  })
  it("평범한 문구는 그대로 둔다", () => {
    const s = "ECONNREFUSED 10.0.0.5:443 — 3회 재시도 후 실패"
    expect(maskSecrets(s)).toBe(s)
  })
})

describe("sanitizeHeartbeat", () => {
  const full = {
    agent: "araon-bridge", version: "0.2.0",
    device_time: "2026-12-25T03:00:02.000Z", started_at: "2026-12-24T00:00:00Z",
    outbox: { pending: 4, oldest_at: "2026-12-25T02:50:00Z" },
    rejected: { count: 2 },
    sent: { last_at: "2026-12-25T02:59:00Z" },
    last_error: { at: "2026-12-25T02:58:00Z", message: "timeout" },
    config_ok: true,
    detail: { facility: "W4.1", codes: 6, stale: 0, missing: 2, ok: true },
    api_key: "should-be-dropped",
  }

  it("정상 본문을 저장 모양으로 옮긴다(모르는 키는 버린다)", () => {
    const out = sanitizeHeartbeat(full, NOW)
    expect(out).toEqual({
      agent: "araon-bridge", version: "0.2.0",
      device_time: "2026-12-25T03:00:02.000Z", clock_skew_s: 2,
      started_at: "2026-12-24T00:00:00.000Z",
      outbox_pending: 4, outbox_oldest_at: "2026-12-25T02:50:00.000Z",
      rejected_count: 2, last_error: "timeout", last_error_at: "2026-12-25T02:58:00.000Z",
      last_sent_at: "2026-12-25T02:59:00.000Z", config_ok: true,
      detail: { facility: "W4.1", codes: 6, stale: 0, missing: 2, ok: true },
    })
    expect(JSON.stringify(out)).not.toContain("should-be-dropped")
  })

  it("빈 본문·객체가 아닌 본문도 기본값으로 받는다", () => {
    const empty = {
      agent: "unknown", version: null, device_time: null, clock_skew_s: null, started_at: null,
      outbox_pending: 0, outbox_oldest_at: null, rejected_count: 0, last_error: null,
      last_error_at: null, last_sent_at: null, config_ok: true, detail: {},
    }
    for (const body of [{}, null, undefined, "text", 3, [1, 2]]) expect(sanitizeHeartbeat(body, NOW)).toEqual(empty)
  })

  it("긴 문자열을 자른다", () => {
    const out = sanitizeHeartbeat({
      agent: "g".repeat(500), // 16진수 글자가 아닌 것(a~f 는 키로 보고 가린다)
      last_error: { message: "오류 ".repeat(1000) },
      detail: { note: "z".repeat(500) },
    }, NOW)
    expect(out.agent).toHaveLength(40)
    expect(out.last_error!.length).toBeLessThanOrEqual(300)
    expect((out.detail.note as string).length).toBeLessThanOrEqual(80)
  })

  it("오류 문구와 detail 문자열의 키·토큰을 가린다", () => {
    const key = "deadbeef".repeat(6)
    const out = sanitizeHeartbeat({
      last_error: { message: `401 X-Device-Key: ${key} 거절` },
      detail: { last_url: `https://f.example/api?token=tok_abcdef123`, raw: key },
    }, NOW)
    const text = JSON.stringify(out)
    expect(text).not.toContain(key)
    expect(text).not.toContain("tok_abcdef123")
    expect(out.last_error).toContain("401")
  })

  it("상한에 걸쳐 잘리는 키 조각도 남기지 않는다", () => {
    const key = "deadbeef".repeat(6)
    const out = sanitizeHeartbeat({ last_error: { message: "x".repeat(280) + " " + key } }, NOW)
    expect(out.last_error).not.toMatch(/deadbeef/)
  })

  it("형식이 틀린 버전은 버린다", () => {
    for (const v of ["v0.2.0", "0.2", "1.2.3.4", "1.2.3-beta", "../../etc", 2, null, "1234.0.0"]) {
      expect(sanitizeHeartbeat({ version: v }, NOW).version).toBeNull()
    }
    expect(sanitizeHeartbeat({ version: " 10.20.30 " }, NOW).version).toBe("10.20.30")
  })

  it("숫자가 아니거나 음수인 건수는 0, 소수는 내림, 터무니없이 크면 상한", () => {
    const n = (pending: unknown, count?: unknown) =>
      sanitizeHeartbeat({ outbox: { pending }, rejected: { count } }, NOW)
    expect(n(NaN, NaN)).toMatchObject({ outbox_pending: 0, rejected_count: 0 })
    expect(n(-3, -1)).toMatchObject({ outbox_pending: 0, rejected_count: 0 })
    expect(n(Infinity, "7")).toMatchObject({ outbox_pending: 0, rejected_count: 0 })
    expect(n(12.9, 3)).toMatchObject({ outbox_pending: 12, rejected_count: 3 })
    expect(n(1e15).outbox_pending).toBe(2_000_000_000)
  })

  it("detail 은 숫자·불리언·짧은 문자열만 — 중첩·배열·null·NaN·민감한 이름은 버린다", () => {
    const out = sanitizeHeartbeat({
      detail: {
        codes: 6, up: false, facility: "W4.1",
        nested: { a: 1 }, list: [1, 2], nothing: null, bad: NaN, inf: Infinity,
        api_key: "abcd", device_token: "t", "이상한 키": 1, "": 2,
      },
    }, NOW)
    expect(out.detail).toEqual({ codes: 6, up: false, facility: "W4.1" })
  })

  it("detail 은 24칸까지만", () => {
    const detail = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]))
    expect(Object.keys(sanitizeHeartbeat({ detail }, NOW).detail)).toHaveLength(24)
  })

  it("시각이 틀리면 null, 시계 차이는 장비 − 서버(초)", () => {
    expect(sanitizeHeartbeat({ device_time: "not a date" }, NOW)).toMatchObject({ device_time: null, clock_skew_s: null })
    expect(sanitizeHeartbeat({ device_time: 1766631600000 }, NOW).device_time).toBeNull()
    expect(sanitizeHeartbeat({ device_time: "1970-01-01T00:00:10Z" }, NOW).device_time).toBeNull()
    expect(sanitizeHeartbeat({ device_time: ago(10 * MIN) }, NOW).clock_skew_s).toBe(-600)
    expect(sanitizeHeartbeat({ device_time: ago(-10 * MIN) }, NOW).clock_skew_s).toBe(600)
  })

  it("config_ok 는 명시적으로 false 일 때만 false", () => {
    expect(sanitizeHeartbeat({ config_ok: false }, NOW).config_ok).toBe(false)
    for (const v of [true, undefined, null, 0, "false"]) expect(sanitizeHeartbeat({ config_ok: v }, NOW).config_ok).toBe(true)
  })
})
