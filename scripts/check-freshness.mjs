// 센서 수신 상태 판정(lib/device-offline.ts)을 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 이 판정은 조용히 틀리는 종류다. 끊긴 값을 초록으로 그려도, 수기 기록만 쓰는 수조에
// "수신 끊김"을 붙여도, 같은 끊김으로 푸시를 열 번 보내도 화면은 멀쩡해 보인다.
// 경우의 수를 여기 적어 두고, 규칙을 고칠 때마다 돌린다.
//
//   실행:  node --experimental-strip-types scripts/check-freshness.mjs
const {
  STALE_AFTER_MIN, OFFLINE_AFTER_MIN, OFFLINE_MAX_AGE_DAYS, OFFLINE_REALERT_HOURS, OFFLINE_PARAMETER,
  minutesSince, tankFreshness, tankDisplayStatus, isDeviceOffline, isAlertableOffline, isOfflineAlert,
  offlineCandidatesByTank, offlineAlertDecision, recoveredTanks, offlineAlertMessage, withoutBridgeDevices,
} = await import("../lib/device-offline.ts")

let failed = 0
let passed = 0
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name} — ${g} (기대 ${w})`) }
}

const NOW = Date.parse("2026-12-22T12:00:00Z")
const ago = min => new Date(NOW - min * 60_000).toISOString()
const dev = (min, extra = {}) => ({ active: true, last_seen_at: min === null ? null : ago(min), ...extra })
const state = (reading, devices) => tankFreshness(reading, devices, NOW).state
const mins = (reading, devices) => tankFreshness(reading, devices, NOW).minutes

console.log("0부 — 상수(화면·알림·번역기가 함께 기대는 값)")
check("STALE_AFTER_MIN = 10", STALE_AFTER_MIN, 10)
check("OFFLINE_AFTER_MIN = 30", OFFLINE_AFTER_MIN, 30)
check("OFFLINE_MAX_AGE_DAYS = 7", OFFLINE_MAX_AGE_DAYS, 7)
check("OFFLINE_REALERT_HOURS = 6", OFFLINE_REALERT_HOURS, 6)
check('OFFLINE_PARAMETER = "수신 끊김"', OFFLINE_PARAMETER, "수신 끊김")
check("isOfflineAlert — 끊김만 참", [isOfflineAlert("수신 끊김"), isOfflineAlert("입력 누락"), isOfflineAlert("DO"), isOfflineAlert(null)], [true, false, false, false])

console.log("1부 — 경과 시간")
check("3분 전 → 3", minutesSince(ago(3), NOW), 3)
check("59초 전 → 0(내림)", minutesSince(new Date(NOW - 59_000).toISOString(), NOW), 0)
check("미래 시각(장비 시계가 앞섬) → 0", minutesSince(ago(-5), NOW), 0)
check("null → null", minutesSince(null, NOW), null)
check("읽을 수 없는 문자열 → null", minutesSince("어제", NOW), null)
check("Date 객체도 받는다", minutesSince(new Date(NOW - 120_000), NOW), 2)

console.log("2부 — 측정 전")
check("기록 없음 + 기기 없음 → pending", state(null, []), "pending")
check("기록 없음 + 방금 연결해 아직 안 보낸 기기 → pending", state(null, [dev(null)]), "pending")
check("기록 없음 + 꺼 둔 기기(예전에 수신) → pending", state(null, [dev(500, { active: false })]), "pending")
check("기록 시각을 조회하지 않음(undefined) + 기기 없음 → unknown", state(undefined, []), "unknown")

console.log("3부 — 수신 중")
check("기기 3분 전 수신 + 기록 3분 전 → live", state(ago(3), [dev(3)]), "live")
check("  └ 적는 값은 3", mins(ago(3), [dev(3)]), 3)
check("기기 정확히 10분 전 → 아직 live(경계는 초과)", state(ago(10), [dev(10)]), "live")
check("기기 수신 중인데 수질 기록은 5시간 전(전력만 올리는 장비) → live", state(ago(300), [dev(1)]), "live")
check("  └ 적는 값은 **값의 시각** 300", mins(ago(300), [dev(1)]), 300)
check("기기 수신 중 + 기록 시각 모름 → live, 수신 시각으로 갈음", mins(undefined, [dev(2)]), 2)
check("기기 2대 — 하나만 살아 있어도 live(값이 들어오고 있다)", state(ago(1), [dev(400), dev(1)]), "live")

console.log("4부 — 수신 끊김")
check("기기 11분 전 → offline", state(ago(11), [dev(11)]), "offline")
check("기기 42분 전 → offline, 적는 값 42", mins(ago(42), [dev(42)]), 42)
check("끊김의 N 은 **마지막 수신**부터 — 기록이 더 오래돼도 42", mins(ago(900), [dev(42)]), 42)
check("기기 2대 모두 끊김 → 가장 최근 수신 기준 15", mins(ago(15), [dev(200), dev(15)]), 15)
check("끊긴 기기 + 기록 없음 → offline(측정 전이 아니다)", state(null, [dev(60)]), "offline")
check("끊긴 기기를 사람이 끔 → 끊김이 아니다(manual)", state(ago(60), [dev(60, { active: false })]), "manual")

console.log("5부 — 수기 기록만 쓰는 수조는 끊김이 아니다")
check("기기 없음 + 기록 3시간 전 → manual", state(ago(180), []), "manual")
check("  └ 적는 값 180", mins(ago(180), []), 180)
check("기기 없음 + 기록 5일 전 → 여전히 manual", state(ago(5 * 1440), []), "manual")
check("연결만 한 기기(수신 0회) + 수기 기록 → manual", state(ago(30), [dev(null)]), "manual")

console.log("6부 — 홈·대시보드 집계 칸")
check("active + live → normal", tankDisplayStatus("active", "live"), "normal")
check("active + manual → normal", tankDisplayStatus("active", "manual"), "normal")
check("active + unknown → normal(예전 그대로)", tankDisplayStatus("active", "unknown"), "normal")
check("active + pending → pending(새 수조를 정상으로 세지 않는다)", tankDisplayStatus("active", "pending"), "pending")
check("active + offline → offline", tankDisplayStatus("active", "offline"), "offline")
check("danger + offline → danger(끊겼다고 위험을 내리지 않는다)", tankDisplayStatus("danger", "offline"), "danger")
check("warning + pending → warning", tankDisplayStatus("warning", "pending"), "warning")
check("inactive + pending → inactive", tankDisplayStatus("inactive", "pending"), "inactive")

console.log("7부 — 알림: 끊긴 기기")
const D = (id, tank, min, extra = {}) => ({ id, tank_id: tank, name: `기기 ${id}`, active: true, last_seen_at: min === null ? null : ago(min), ...extra })
check("30분 전 → 아직 아님(경계는 초과)", isDeviceOffline(D("a", "t1", 30), NOW), false)
check("31분 전 → 끊김", isDeviceOffline(D("a", "t1", 31), NOW), true)
check("한 번도 수신 없는 기기 → 아님", isDeviceOffline(D("a", "t1", null), NOW), false)
check("꺼 둔 기기 → 아님", isDeviceOffline(D("a", "t1", 90, { active: false }), NOW), false)
check("수조에 안 붙은 기기 → 아님", isDeviceOffline(D("a", null, 90), NOW), false)

const cands = offlineCandidatesByTank([
  D("a", "t1", 45), D("b", "t1", 1500), D("c", "t2", 5), D("d", "t3", 8 * 1440),
  D("e", "t4", 7 * 1440), D("f", "t5", null), D("g", "t6", 90, { active: false }),
], NOW)
check("후보 수조 — t1(끊김 2대)·t4(7일 정각)만", [...cands.keys()].sort(), ["t1", "t4"])
check("수조 안 순서 — 최근에 끊긴 기기 먼저", cands.get("t1").map(c => c.device.id), ["a", "b"])
check("끊긴 분이 실린다", cands.get("t1")[0].minutes, 45)
check("8일 죽은 기기는 새 알림 후보가 아니다", cands.has("t3"), false)
check("수신 중(5분 전)인 기기는 후보가 아니다", cands.has("t2"), false)

console.log("8부 — 알림: 복구")
check("활성 기기가 모두 수신 중 → 닫는다", recoveredTanks(["t1"], [D("a", "t1", 2), D("b", "t1", 1)], NOW), ["t1"])
check("하나라도 아직 끊김 → 안 닫는다", recoveredTanks(["t1"], [D("a", "t1", 2), D("b", "t1", 90)], NOW), [])
check("끊긴 기기를 껐다 → 남은 끊김이 없으니 닫는다", recoveredTanks(["t1"], [D("a", "t1", 90, { active: false })], NOW), ["t1"])
check("기기를 지웠다(기기 0대) → 닫는다", recoveredTanks(["t1"], [], NOW), ["t1"])
// 방치 기기(7일 초과)는 만들 때도 닫을 때도 세지 않는다 — 같은 창.
check("7일 정각 → 아직 알림이 다루는 끊김", isAlertableOffline(D("a", "t1", 7 * 1440), NOW), true)
check("7일 + 1분 → 방치 기기(알림 판정에서 빠진다)", isAlertableOffline(D("a", "t1", 7 * 1440 + 1), NOW), false)
check("방치 기기 A(9일) + 복구된 B → 닫는다(A 가 붙잡지 않는다)", recoveredTanks(["t1"], [D("a", "t1", 9 * 1440), D("b", "t1", 1)], NOW), ["t1"])
check("방치 기기 A(9일) + 아직 끊긴 B(45분) → 안 닫는다", recoveredTanks(["t1"], [D("a", "t1", 9 * 1440), D("b", "t1", 45)], NOW), [])
check("기기 하나뿐인 수조가 8일째 끊김 → 방치로 보고 닫는다", recoveredTanks(["t1"], [D("a", "t1", 8 * 1440)], NOW), ["t1"])
check("7일 안에 끊긴 기기(2일)는 다른 기기가 살아 있어도 안 닫는다", recoveredTanks(["t1"], [D("a", "t1", 2 * 1440), D("b", "t1", 1)], NOW), [])
// 화면(가장 최근 수신 기기 기준)과 알림함이 같은 쪽을 본다.
check("  └ 화면도 A(9일)+B(1분) 를 수신 중으로 그린다", state(ago(1), [dev(9 * 1440), dev(1)]), "live")
check("다른 수조의 끊김은 상관없다", recoveredTanks(["t1", "t2"], [D("a", "t1", 1), D("b", "t2", 90)], NOW), ["t1"])
check("같은 수조 id 가 두 번 와도 한 번만", recoveredTanks(["t1", "t1"], [D("a", "t1", 1)], NOW), ["t1"])
check("수신 20분 전(10~30분 사이) → 알림 기준으로는 수신 중, 닫는다", recoveredTanks(["t1"], [D("a", "t1", 20)], NOW), ["t1"])

console.log("9부 — 알림: 끊김 1회당 1건 + 재알림 간격")
const decide = (seenMin, alertMin) => offlineAlertDecision(ago(seenMin), alertMin === null ? null : ago(alertMin), NOW)
check("끊김 알림이 한 번도 없었다 → 만든다", decide(45, null), "create")
check("마지막 수신(45분 전) 뒤에 만든 알림(10분 전) → 같은 끊김", decide(45, 10), "existing")
check("  └ 알림을 만든 지 3일이 지나도 같은 끊김이면 다시 안 만든다", decide(4 * 1440, 3 * 1440), "existing")
check("지난 끊김의 알림(2시간 전) 뒤에 복구됐다가 다시 끊김(35분 전) → 간격 안이라 안 울린다", decide(35, 120), "cooldown")
check("  └ 5시간 59분 전 알림 → 아직 간격 안", decide(35, 359), "cooldown")
check("  └ 6시간 정각 → 만든다", decide(35, 360), "create")
check("지난 끊김의 알림이 7시간 전 → 만든다", decide(35, 420), "create")
check("알림 시각과 마지막 수신이 같다 → 그 뒤에 만든 알림이 아니다(간격으로 판정)", decide(40, 40), "cooldown")
check("마지막 수신을 읽을 수 없고 알림은 1시간 전 → 간격으로 막는다", offlineAlertDecision(null, ago(60), NOW), "cooldown")
// 간헐 수신(40분마다 한 번 올리는 약한 LTE) — 10분 주기 점검을 3주기 돌려도 알림은 1건.
{
  let latestAlert = null, lastSeen = NOW - 35 * 60_000, created = 0
  for (let t = NOW; t <= NOW + 120 * 60_000; t += 10 * 60_000) {
    if (t - lastSeen >= 40 * 60_000) lastSeen = t - 60_000           // 장비가 한 번 올렸다
    const offline = isAlertableOffline({ id: "x", tank_id: "t", name: "x", active: true, last_seen_at: new Date(lastSeen).toISOString() }, t)
    if (offline && offlineAlertDecision(new Date(lastSeen).toISOString(), latestAlert, t) === "create") { created++; latestAlert = new Date(t).toISOString() }
  }
  check("간헐 수신 3주기(2시간) → 알림 1건", created, 1)
}

console.log("10부 — 알림 문구")
check("이름·분이 들어간다", offlineAlertMessage("1번 수조 센서", 42), "1번 수조 센서 수신이 42분째 끊겼습니다 — 장비 전원과 인터넷을 확인하세요")
check("이름이 비면 '센서 기기'", offlineAlertMessage("  ", 31), "센서 기기 수신이 31분째 끊겼습니다 — 장비 전원과 인터넷을 확인하세요")

console.log("11부 — 연동기(브리지) 기기는 연동 감시 배치의 몫 — 끊김 한 번에 푸시 두 번을 막는다")
{
  const D2 = (id, tank, min) => ({ id, tank_id: tank, name: id, active: true, last_seen_at: ago(min) })
  const devices = [D2("native", "t1", 45), D2("araon", "t2", 45), D2("araon-slow", "t3", 35)]
  const bridge = new Set(["araon", "araon-slow"])
  const own = withoutBridgeDevices(devices, bridge)
  check("연동 기기를 뺀다", own.map(d => d.id), ["native"])
  check("  └ 알림 후보는 일반 기기의 수조뿐", Array.from(offlineCandidatesByTank(own, NOW).keys()), ["t1"])
  check("거르지 않으면 연동 기기도 후보가 된다(겹침의 원인)", Array.from(offlineCandidatesByTank(devices, NOW).keys()), ["t1", "t2", "t3"])
  check("연동 기기가 없으면 그대로", withoutBridgeDevices(devices, new Set()).length, 3)
  check("연동 기기만 끊긴 수조의 열린 알림은 닫는다", recoveredTanks(["t2"], withoutBridgeDevices([D2("araon", "t2", 45)], bridge), NOW), ["t2"])
  check("같은 수조에 일반 기기가 끊겨 있으면 닫지 않는다", recoveredTanks(["t2"], withoutBridgeDevices([D2("araon", "t2", 45), D2("native2", "t2", 45)], bridge), NOW), [])
}

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
