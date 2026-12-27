import { describe, expect, it } from "vitest"
import {
  BRIDGE_ALIVE_MS, bridgeAlive, deviceState, deviceWarnings, effectiveInterval, expected24h, hasBlockingWarning,
  isSupersededBy, maskSecrets, neverSentIsOverdue, observedIntervalS, offlineAfterMs, recoveredSince, restartSeriesStart, RESTART_GRACE_CAP_MS,
  reportedIntervalS, sanitizeHeartbeat, summarize, supersedeWindow, truncateText, wellFormed,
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

describe("deviceState — 전송 주기를 알 때", () => {
  it("1분 주기는 기준이 그대로다(5분·30분)", () => {
    expect(deviceState(NOW, { last_seen_at: ago(5 * MIN + 1) }, 60)).toBe("delayed")
    expect(deviceState(NOW, { last_seen_at: ago(30 * MIN + 1) }, 60)).toBe("offline")
  })
  it("5분 주기 장비는 한 번 건너뛴 정도로 지연이 되지 않는다", () => {
    // 주기를 모르면 6분은 지연이다 — 5분 주기 장비가 멀쩡한데도 늘 '지연'으로 보였다.
    expect(deviceState(NOW, { last_seen_at: ago(6 * MIN) })).toBe("delayed")
    expect(deviceState(NOW, { last_seen_at: ago(6 * MIN) }, 300)).toBe("ok")
    expect(deviceState(NOW, { last_seen_at: ago(12.5 * MIN) }, 300)).toBe("ok")
    expect(deviceState(NOW, { last_seen_at: ago(13 * MIN) }, 300)).toBe("delayed")
    expect(deviceState(NOW, { last_seen_at: ago(31 * MIN) }, 300)).toBe("offline")
  })
  it("10분 주기 장비는 여섯 번 놓쳐야 끊김이다", () => {
    expect(deviceState(NOW, { last_seen_at: ago(45 * MIN) }, 600)).toBe("delayed")
    expect(deviceState(NOW, { last_seen_at: ago(61 * MIN) }, 600)).toBe("offline")
  })
  it("이상한 주기는 무시한다", () => {
    for (const v of [0, -1, NaN, Infinity, 1e9, null, undefined]) {
      expect(deviceState(NOW, { last_seen_at: ago(6 * MIN) }, v)).toBe("delayed")
    }
  })
})

describe("bridgeAlive", () => {
  it("하트비트가 없으면 null(브리지가 아닌 장비)", () => {
    expect(bridgeAlive(NOW, null)).toBeNull()
    expect(bridgeAlive(NOW, undefined)).toBeNull()
  })
  it("15분 안에 왔으면 살아 있다", () => {
    expect(bridgeAlive(NOW, { reported_at: ago(4 * MIN) })).toBe(true)
    expect(bridgeAlive(NOW, { reported_at: ago(BRIDGE_ALIVE_MS) })).toBe(true)
    expect(bridgeAlive(NOW, { reported_at: ago(BRIDGE_ALIVE_MS + 1) })).toBe(false)
    expect(bridgeAlive(NOW, { reported_at: "" })).toBe(false)
    expect(bridgeAlive(NOW, { reported_at: null })).toBe(false)
  })
})

describe("연동기는 살아 있는데 값이 안 온다(no_data)", () => {
  const clean = { outbox_pending: 0, config_ok: true, clock_skew_s: 0, rejected_count: 0 }
  it("하트비트는 4분 전, 마지막 값은 2시간 전 — 상태는 끊김이고 no_data 경고가 붙는다", () => {
    // 하트비트 시각은 상태에 들어가지 않는다. 값이 도착한 시각(last_seen_at)만 본다.
    const state = deviceState(NOW, { active: true, last_seen_at: ago(120 * MIN) })
    const alive = bridgeAlive(NOW, { reported_at: ago(4 * MIN) })
    expect(state).toBe("offline")
    expect(alive).toBe(true)
    expect(deviceWarnings(clean, { state, bridge_alive: alive })).toEqual(["no_data"])
  })
  it("값이 한 번도 안 온 연동기도 no_data", () => {
    expect(deviceWarnings(clean, { state: "never", bridge_alive: true })).toEqual(["no_data"])
  })
  it("연동기도 조용하면 no_data 가 아니다(그냥 끊김)", () => {
    expect(deviceWarnings(clean, { state: "offline", bridge_alive: false })).toEqual([])
  })
  it("값이 오고 있거나 잠깐 늦는 정도면 붙지 않는다. 꺼 둔 기기도 아니다", () => {
    for (const state of ["ok", "delayed", "inactive"] as const) {
      expect(deviceWarnings(clean, { state, bridge_alive: true })).toEqual([])
    }
  })
  it("다른 경고와 함께 붙는다 — no_data 가 맨 앞", () => {
    expect(deviceWarnings({ ...clean, config_ok: false, outbox_pending: 2 }, { state: "offline", bridge_alive: true }))
      .toEqual(["no_data", "backlog", "config_error"])
  })
  it("하트비트가 없으면 link 를 줘도 경고가 없다", () => {
    expect(deviceWarnings(null, { state: "offline", bridge_alive: null })).toEqual([])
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
  it("주기를 모르거나 이상하면 0 — 화면이 수신율을 숨긴다(1분으로 치지 않는다)", () => {
    for (const v of [undefined, null, 0, -5, NaN, Infinity, 1e9]) expect(expected24h(v)).toBe(0)
  })
  it("처음 값이 온 지 24시간이 안 된 장비는 그때부터만 센다", () => {
    // 2시간 전에 설치한 1분 주기 장비 — 1440 이 아니라 120.
    expect(expected24h(60, { nowMs: NOW, firstAtMs: NOW - 120 * MIN })).toBe(120)
    // 오래된 장비는 24시간으로 막는다.
    expect(expected24h(60, { nowMs: NOW, firstAtMs: NOW - 30 * 24 * 60 * MIN })).toBe(1440)
    expect(expected24h(300, { nowMs: NOW, firstAtMs: null })).toBe(288)
    expect(expected24h(300, { nowMs: NOW })).toBe(288)
  })
  it("주기 세 번에 못 미치는 기간은 아직 판단하지 않는다(0)", () => {
    expect(expected24h(300, { nowMs: NOW, firstAtMs: NOW - 14 * MIN })).toBe(0)
    expect(expected24h(300, { nowMs: NOW, firstAtMs: NOW - 15 * MIN })).toBe(3)
    // 처음 값의 시각이 앞서 있어도(시계 어긋남) 음수가 되지 않는다.
    expect(expected24h(60, { nowMs: NOW, firstAtMs: NOW + 10 * MIN })).toBe(0)
  })
})

describe("전송 주기 알아내기", () => {
  const every = (sec: number, n: number, skip: number[] = []) =>
    Array.from({ length: n }, (_, i) => i).filter((i) => !skip.includes(i)).map((i) => ago(i * sec * 1000))
  it("브리지가 하트비트 detail.interval_s 로 알려 준 값", () => {
    expect(reportedIntervalS({ detail: { interval_s: 300 } })).toBe(300)
    expect(reportedIntervalS({ detail: {} })).toBeNull()
    expect(reportedIntervalS(null)).toBeNull()
    for (const v of ["300", 0, -1, NaN, 1e9, true]) expect(reportedIntervalS({ detail: { interval_s: v } })).toBeNull()
  })
  it("sanitizeHeartbeat 가 interval_s 를 detail 에 남긴다", () => {
    expect(reportedIntervalS(sanitizeHeartbeat({ detail: { interval_s: 300 } }, NOW))).toBe(300)
  })
  it("받은 값의 간격(중앙값)으로 잰다", () => {
    expect(observedIntervalS(every(60, 30))).toBe(60)
    expect(observedIntervalS(every(300, 30))).toBe(300)
  })
  it("끊겼던 구간이 섞여도 평소 주기를 낸다. 순서가 뒤섞여도 같다", () => {
    const withGap = every(60, 40, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    expect(observedIntervalS(withGap)).toBe(60)
    expect(observedIntervalS([...withGap].reverse())).toBe(60)
  })
  it("표본이 모자라면 모른다(null)", () => {
    expect(observedIntervalS([])).toBeNull()
    expect(observedIntervalS(every(60, 5))).toBeNull()
    expect(observedIntervalS(every(60, 6))).toBe(60)
    expect(observedIntervalS(["어제", null, undefined])).toBeNull()
  })
})

describe("글 자르기 — 이모지를 반으로 자르지 않는다", () => {
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
  it("자른 자리에 걸친 이모지는 통째로 뺀다", () => {
    const text = "가".repeat(299) + "😀" + "나"
    expect(lone.test(text.slice(0, 300))).toBe(true)          // 그냥 자르면 반쪽이 남는다
    const cut = truncateText(text, 300)
    expect(lone.test(cut)).toBe(false)
    expect(cut).toBe("가".repeat(299))
    expect(JSON.stringify(cut)).not.toMatch(/\\ud83d/i)
  })
  it("걸치지 않으면 그대로 자른다", () => {
    expect(truncateText("가".repeat(298) + "😀" + "나", 300)).toBe("가".repeat(298) + "😀")
    expect(truncateText("짧은 글", 300)).toBe("짧은 글")
    expect(truncateText("abc", 0)).toBe("")
  })
  it("처음부터 섞여 온 반쪽도 지운다", () => {
    expect(wellFormed("a\uD83Db\uDE00c😀")).toBe("abc😀")
  })
  it("하트비트 오류 문구·agent 가 경계에 걸려도 저장할 수 있는 글이 된다", () => {
    const hb = sanitizeHeartbeat({
      agent: "z".repeat(39) + "😀",
      last_error: { message: "가".repeat(299) + "😀 뒤" },
      detail: { note: "n".repeat(79) + "😀" },
    }, NOW)
    for (const v of [hb.agent, hb.last_error, hb.detail.note]) expect(lone.test(String(v))).toBe(false)
    expect(hb.last_error).toBe("가".repeat(299))
    expect(hb.agent).toBe("z".repeat(39))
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

// ── 서버 쪽 조각(가짜 DB 로) ──────────────────────────────────────────────
import { recordEvent, selectAll } from "@/lib/integration-server"
import type { SupabaseClient } from "@supabase/supabase-js"

describe("selectAll — 줄 수 상한(max-rows)에 잘리지 않고 끝까지 읽는다", () => {
  /** 한 번에 maxRows 줄만 주는 서버 흉내. */
  const server = (total: number, maxRows: number, withCount = true) => {
    const calls: [number, number][] = []
    const run = async (from: number, to: number) => {
      calls.push([from, to])
      const end = Math.min(total, to + 1, from + maxRows)
      const data = Array.from({ length: Math.max(0, end - from) }, (_, i) => ({ device_id: `d${from + i}` }))
      return { data, error: null, count: withCount ? total : null }
    }
    return { run, calls }
  }
  it("서버가 1000줄씩만 줘도 2500줄을 모두 읽는다(겹치거나 빠지지 않는다)", async () => {
    const s = server(2500, 1000)
    const { rows, error } = await selectAll(s.run)
    expect(error).toBeNull()
    expect(rows).toHaveLength(2500)
    expect(new Set(rows.map((r) => r.device_id)).size).toBe(2500)
    expect(s.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
  })
  it("서버 상한이 쪽 크기보다 작아도(500) 받은 만큼만 나아가며 끝까지 읽는다", async () => {
    const s = server(1200, 500)
    const { rows } = await selectAll(s.run)
    expect(rows).toHaveLength(1200)
    expect(new Set(rows.map((r) => r.device_id)).size).toBe(1200)
  })
  it("한 쪽에 다 들어오면 한 번만 묻는다. 빈 표도 마찬가지", async () => {
    const a = server(37, 1000)
    expect((await selectAll(a.run)).rows).toHaveLength(37)
    expect(a.calls).toHaveLength(1)
    const b = server(0, 1000)
    expect((await selectAll(b.run)).rows).toHaveLength(0)
    expect(b.calls).toHaveLength(1)
  })
  it("건수를 못 받아도 꽉 찬 쪽이 이어지는 동안은 계속 읽는다", async () => {
    const s = server(2300, 1000, false)
    expect((await selectAll(s.run)).rows).toHaveLength(2300)
  })
  it("오류가 나면 거기서 멈추고 오류를 돌려준다", async () => {
    const res = await selectAll(async () => ({ data: null, error: { code: "42P01", message: "없음" } }))
    expect(res.error?.code).toBe("42P01")
  })
})

describe("recordEvent — 같은 사건은 한 번만", () => {
  /** (device_id, dedupe_key) 유일 인덱스를 흉내 낸 가짜 표. */
  const fakeDb = (opts: { hasKeyColumn?: boolean } = {}) => {
    const rows: Record<string, unknown>[] = []
    const db = {
      from: (table: string) => ({
        insert: async (row: Record<string, unknown>) => {
          if (table !== "integration_events") throw new Error(table)
          if ("dedupe_key" in row && opts.hasKeyColumn === false) {
            return { error: { code: "PGRST204", message: "Could not find the 'dedupe_key' column of 'integration_events' in the schema cache" } }
          }
          if (row.dedupe_key && rows.some((r) => r.device_id === row.device_id && r.dedupe_key === row.dedupe_key)) {
            return { error: { code: "23505", message: "duplicate key value violates unique constraint" } }
          }
          rows.push(row)
          return { error: null }
        },
      }),
    }
    return { db: db as unknown as SupabaseClient, rows }
  }
  const offline = { device_id: "dev-1", farm_id: "farm-1", kind: "offline" as const, detail: "40분째 수신이 없습니다.", dedupe_key: "2026-12-25T02:20:00.000Z" }

  it("겹쳐 돈 두 실행 가운데 한쪽만 남기고, 진 쪽은 false 를 받는다(알림을 보내지 않는다)", async () => {
    const { db, rows } = fakeDb()
    const [a, b] = await Promise.all([recordEvent(db, offline), recordEvent(db, offline)])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(rows[0].dedupe_key).toBe("offline:2026-12-25T02:20:00.000Z")
  })
  it("다른 끊김(마지막 수신 시각이 다름)·다른 기기·다른 종류는 따로 남는다", async () => {
    const { db, rows } = fakeDb()
    expect(await recordEvent(db, offline)).toBe(true)
    expect(await recordEvent(db, { ...offline, dedupe_key: "2026-12-25T09:00:00.000Z" })).toBe(true)
    expect(await recordEvent(db, { ...offline, device_id: "dev-2" })).toBe(true)
    expect(await recordEvent(db, { ...offline, kind: "recovered" })).toBe(true)
    expect(rows).toHaveLength(4)
  })
  it("재시작 사건은 같은 15분 칸에 한 번만 남는다", async () => {
    const { db, rows } = fakeDb()
    const slot = String(Math.floor(NOW / (15 * MIN)))
    const restart = { device_id: "dev-1", farm_id: "farm-1", kind: "restart" as const, dedupe_key: slot }
    const saved = []
    for (let i = 0; i < 12; i++) saved.push(await recordEvent(db, restart))
    expect(saved.filter(Boolean)).toHaveLength(1)
    expect(await recordEvent(db, { ...restart, dedupe_key: String(Number(slot) + 1) })).toBe(true)
    expect(rows).toHaveLength(2)
  })
  it("키 칸이 아직 없는 DB 에서는 키 없이 남긴다(예전 동작)", async () => {
    const { db, rows } = fakeDb({ hasKeyColumn: false })
    expect(await recordEvent(db, offline)).toBe(true)
    expect(rows).toHaveLength(1)
    expect("dedupe_key" in rows[0]).toBe(false)
  })
  it("긴 문구는 이모지를 반으로 자르지 않고 300자로 줄인다", async () => {
    const { db, rows } = fakeDb()
    await recordEvent(db, { device_id: "dev-1", farm_id: "farm-1", kind: "config_error", detail: "가".repeat(299) + "😀 뒤" })
    expect(rows[0].detail).toBe("가".repeat(299))
  })
})

describe("값이 한 번도 안 온 연동기 — 언제부터 고장으로 알리나", () => {
  it("연동기가 방금 처음 신호를 보냈으면 아직이다(기기를 오래전에 등록했어도)", () => {
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(0) })).toBe(false)
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(30 * MIN) })).toBe(false)
  })
  it("처음 신호 뒤 30분이 넘도록 값이 없으면 알린다", () => {
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(30 * MIN + 1) })).toBe(true)
  })
  it("느린 장비는 주기 여섯 번까지 기다린다 — 적어도 두 번은 늘 기다린다", () => {
    // 10분 주기: 60분
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(45 * MIN) }, 600)).toBe(false)
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(61 * MIN) }, 600)).toBe(true)
    for (const sec of [1, 60, 300, 600, 3600, 86_400]) expect(offlineAfterMs(sec)).toBeGreaterThanOrEqual(2 * sec * 1000)
  })
  it("처음 신호 시각을 모르면(옛 DB) 연동기가 말한 시작 시각을 쓴다 — 미래면 믿지 않는다", () => {
    expect(neverSentIsOverdue(NOW, { started_at: ago(10 * MIN) })).toBe(false)
    expect(neverSentIsOverdue(NOW, { started_at: ago(40 * MIN) })).toBe(true)
    expect(neverSentIsOverdue(NOW, { started_at: new Date(NOW + 3_600_000).toISOString() })).toBe(false)
    // 서버가 찍은 시각이 있으면 그것이 이긴다(연동기 시계가 틀려도)
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(MIN), started_at: ago(600 * MIN) })).toBe(false)
  })
  it("다시 켠 연동기에도 같은 여유를 준다 — 처음 신호와 이번 시작 중 늦은 쪽부터 센다", () => {
    const first = ago(2 * 24 * 60 * MIN)
    expect(neverSentIsOverdue(NOW, { first_reported_at: first, started_at: ago(12_000) })).toBe(false)
    expect(neverSentIsOverdue(NOW, { first_reported_at: first, started_at: ago(30 * MIN + 1) })).toBe(true)
  })
  it("시작 시각은 서버가 잰 시계 오차로 바로잡는다 — 앞선 시계가 알림을 막지도, 여유를 없애지도 않는다", () => {
    const first = ago(2 * 24 * 60 * MIN)
    // 장비 시계가 1시간 앞섰다: 12초 전에 켰는데 시작 시각은 미래로 찍힌다.
    const ahead = new Date(NOW - 12_000 + 3_600_000).toISOString()
    expect(neverSentIsOverdue(NOW, { first_reported_at: first, started_at: ahead, clock_skew_s: 3600 })).toBe(false)
    // 오차를 모르는데 미래면 시작 시각을 믿지 않고 처음 신호로 센다.
    expect(neverSentIsOverdue(NOW, { first_reported_at: first, started_at: ahead })).toBe(true)
    // 1시간 느린 시계: 12초 전에 켰는데 한 시간 전으로 찍힌다.
    const behind = new Date(NOW - 12_000 - 3_600_000).toISOString()
    expect(neverSentIsOverdue(NOW, { first_reported_at: first, started_at: behind, clock_skew_s: -3600 })).toBe(false)
  })
  it("계속 다시 켜지는 연동기는 영영 미루지 못한다 — 재시작 묶음의 첫 재시작부터 2시간까지만", () => {
    const first = ago(2 * 24 * 60 * MIN)
    const beat = { first_reported_at: first, started_at: ago(5 * MIN) }
    // 20분마다 다시 켜지기를 3시간째 — restart 사건이 이어져 있다.
    const loop = Array.from({ length: 10 }, (_, i) => ago((5 + i * 20) * MIN))
    const since = restartSeriesStart(NOW, loop)
    expect(since).toBe(NOW - 185 * MIN)
    expect(neverSentIsOverdue(NOW, beat)).toBe(false) // 묶음을 모르면 예전대로 기다린다
    expect(neverSentIsOverdue(NOW, beat, undefined, since)).toBe(true)
    // 묶음이 2시간 + 여유 30분을 넘기 전까지는 기다린다.
    expect(neverSentIsOverdue(NOW, beat, undefined, NOW - 149 * MIN)).toBe(false)
    expect(neverSentIsOverdue(NOW, beat, undefined, NOW - 151 * MIN)).toBe(true)
    // 한 번 다시 켠 것(묶음의 시작 = 이번 시작)은 그대로 30분을 기다린다.
    expect(neverSentIsOverdue(NOW, beat, undefined, restartSeriesStart(NOW, [ago(5 * MIN)]))).toBe(false)
    // 처음 신호 시각을 모르는 옛 DB 에서도 같은 상한이 걸린다.
    expect(neverSentIsOverdue(NOW, { started_at: ago(5 * MIN) }, undefined, since)).toBe(true)
    // 처음 신호가 방금이면 상한이 여유를 줄이지 않는다.
    expect(neverSentIsOverdue(NOW, { first_reported_at: ago(10 * MIN), started_at: ago(5 * MIN) }, undefined, NOW - 600 * MIN)).toBe(false)
  })
  it("재시작 묶음은 틈(끊김 기준 + 15분) 안에 이어진 것만 잇는다", () => {
    expect(RESTART_GRACE_CAP_MS).toBe(120 * MIN)
    expect(restartSeriesStart(NOW, [])).toBeNull()
    // 어제 한 번, 방금 한 번 — 이어지지 않는다.
    expect(restartSeriesStart(NOW, [ago(5 * MIN), ago(24 * 60 * MIN)])).toBe(NOW - 5 * MIN)
    // 마지막 재시작이 틈보다 오래됐으면 묶음이 없다.
    expect(restartSeriesStart(NOW, [ago(46 * MIN)])).toBeNull()
    expect(restartSeriesStart(NOW, [ago(44 * MIN)])).toBe(NOW - 44 * MIN)
    // 순서가 섞여 있거나 못 읽는 값·미래 값이 있어도 된다.
    expect(restartSeriesStart(NOW, [ago(40 * MIN), null, "어제", ago(5 * MIN), new Date(NOW + MIN).toISOString(), ago(80 * MIN)])).toBe(NOW - 80 * MIN)
    // 느린 장비(10분 주기: 끊김 기준 60분)는 틈도 길다.
    expect(restartSeriesStart(NOW, [ago(70 * MIN)], 600)).toBe(NOW - 70 * MIN)
  })
  it("아무 시각도 없으면 알리지 않는다", () => {
    expect(neverSentIsOverdue(NOW, null)).toBe(false)
    expect(neverSentIsOverdue(NOW, {})).toBe(false)
    expect(neverSentIsOverdue(NOW, { first_reported_at: "어제" })).toBe(false)
  })
})

describe("복귀 — 끊김 사건 뒤에 값이 실제로 와야 한다", () => {
  it("끊김 사건보다 뒤에 도착한 값이 있을 때만", () => {
    expect(recoveredSince(ago(MIN), ago(10 * MIN))).toBe(true)
    expect(recoveredSince(ago(100 * MIN), ago(10 * MIN))).toBe(false)
    expect(recoveredSince(ago(10 * MIN), ago(10 * MIN))).toBe(false)
  })
  it("값이 한 번도 안 왔거나 사건 시각을 모르면 복귀가 아니다", () => {
    expect(recoveredSince(null, ago(10 * MIN))).toBe(false)
    expect(recoveredSince(ago(MIN), null)).toBe(false)
  })
  it("주기 보고만 길어져 상태가 정상이 돼도(값은 100분 전 그대로) 복귀가 아니다", () => {
    const lastSeen = ago(100 * MIN)
    expect(deviceState(NOW, { active: true, last_seen_at: lastSeen }, 3600)).toBe("ok")
    expect(recoveredSince(lastSeen, ago(70 * MIN))).toBe(false)
  })
})

describe("판정에 쓰는 주기 — 화면과 감시가 같은 출처", () => {
  it("연동기가 알려 준 값이 먼저, 없으면 받은 값에서 잰 값", () => {
    expect(effectiveInterval(300, 60)).toEqual({ interval_s: 300, interval_source: "reported" })
    expect(effectiveInterval(null, 600)).toEqual({ interval_s: 600, interval_source: "observed" })
    expect(effectiveInterval(null, null)).toEqual({ interval_s: null, interval_source: null })
    expect(effectiveInterval(0, 600)).toEqual({ interval_s: 600, interval_source: "observed" })
  })
  it("주기를 안 알리는 10분 주기 장비는 40분 조용해도 끊김이 아니다(화면과 같다)", () => {
    const { interval_s } = effectiveInterval(null, 600)
    expect(deviceState(NOW, { active: true, last_seen_at: ago(40 * MIN) }, interval_s)).toBe("delayed")
  })
})

describe("지금 값인가 — 미래 시각이 찍힌 줄", () => {
  const at = (ms: number) => NOW + ms
  it("방금 잰 값은 4분 앞선 줄에 밀리지 않는다(시계가 앞섰다가 바로잡힌 장비)", () => {
    expect(isSupersededBy(at(0), NOW, at(4 * MIN))).toBe(false)
    expect(isSupersededBy(at(-30_000), NOW, at(4 * MIN))).toBe(false)
    const w = supersedeWindow(at(0), NOW)
    expect(w.after).toBe(new Date(NOW).toISOString())
    expect(w.until).toBe(new Date(NOW + MIN).toISOString())
  })
  it("서버 시각 + 1분 안쪽의 더 새 줄은 그대로 더 새 줄이다(분 칸 반올림·몇 초 빠른 시계)", () => {
    expect(isSupersededBy(at(-30_000), NOW, at(20_000))).toBe(true)
    expect(isSupersededBy(at(-30_000), NOW, at(MIN))).toBe(true)
    expect(isSupersededBy(at(-30_000), NOW, at(MIN + 1))).toBe(false)
  })
  it("밀린 옛 값은 더 새 줄이 하나라도 있으면 지금 값이 아니다 — 미래 줄이어도", () => {
    expect(isSupersededBy(at(-10 * MIN), NOW, at(4 * MIN))).toBe(true)
    expect(isSupersededBy(at(-10 * MIN), NOW, at(-MIN))).toBe(true)
    expect(supersedeWindow(at(-10 * MIN), NOW).until).toBeNull()
  })
  it("더 옛 줄·같은 시각 줄은 밀어내지 않는다. 미래 줄 자신도 지금 값이다", () => {
    expect(isSupersededBy(at(0), NOW, at(-MIN))).toBe(false)
    expect(isSupersededBy(at(0), NOW, at(0))).toBe(false)
    expect(isSupersededBy(at(4 * MIN), NOW, at(0))).toBe(false)
  })
})

describe("막는 경고", () => {
  it("no_data·config_error 만 막는 경고다. 꺼 둔 기기는 세지 않는다", () => {
    expect(hasBlockingWarning({ state: "never", warnings: ["no_data"] })).toBe(true)
    expect(hasBlockingWarning({ state: "ok", warnings: ["config_error", "backlog"] })).toBe(true)
    expect(hasBlockingWarning({ state: "ok", warnings: ["backlog", "clock_skew", "rejected"] })).toBe(false)
    expect(hasBlockingWarning({ state: "inactive", warnings: ["config_error"] })).toBe(false)
  })
})
