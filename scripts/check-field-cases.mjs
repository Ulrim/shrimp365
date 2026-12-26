// 위험 사례 묶기(components/agri/openfield/field-cases.ts)가 맞는지 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 사례 수는 과제 실적("위험유형별 독립 이벤트")으로 쓰이는 숫자다. 묶는 규칙은 OFDF 의
// event_ids(openfield/src/ofdf/labels/risk.py)를 TypeScript 로 **옮긴 것**이라, 옮기다
// 경계 하나가 어긋나면 화면과 학습 자료의 사례 수가 달라진다. 타입 검사는 이것을 못 잡는다.
//
//   1부  경계값 — 간격이 정확히 gap+1시간(같은 사례)·그보다 큼(새 사례), 위험유형 독립,
//        1·3시간 전망 중 높은 등급, 빈 입력, 기간 경계·진행 중, 조치 갈래
//   2부  CSV — 수식 주입 방지(= + - @), 쉼표·줄바꿈, BOM·CRLF, 머리 칸 수
//   3부  Python 대조 — 같은 시간 격자 입력을 event_ids 와 groupCases 에 넣어 사례 배정이
//        칸 단위로 같은지. pandas 가 없으면 **건너뛴다고 적고** 실패로 끝낸다(조용히 통과 금지).
//        건너뛰려면 --no-python.
//
//   실행:  node --experimental-strip-types scripts/check-field-cases.mjs
//          OFDF_PYTHON=/path/to/venv/bin/python 으로 파이썬을 고를 수 있다.
import { registerHooks } from "node:module"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// `@/…` 경로 별칭을 저장소 뿌리로 푼다(lib/admin-readings.ts 가 쓴다).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      const base = resolve(ROOT, specifier.slice(2))
      const file = [`${base}.ts`, `${base}/index.ts`].find(existsSync)
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

const { groupCases, FIELD_EVENT_GAP_HOURS, casesCsvRows, CASES_CSV_HEADER, casesCsvFilename } =
  await import("../components/agri/openfield/field-cases.ts")
const { toCsv } = await import("../lib/admin-readings.ts")

let failed = 0
let passed = 0
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`) }
}

const H = 3_600_000
const T0 = Date.parse("2026-11-01T00:00:00+09:00")
const iso = (hours) => new Date(T0 + hours * H).toISOString()
let seq = 0
function row(risk, hours, level, extra = {}) {
  return {
    id: `r${seq++}`, tank_id: "t", device_id: "d", ts: iso(hours), risk, horizon_h: 3, level,
    level_name: null, confidence: null, model_version: null, expected_onset: null,
    evidence: [], actions: [], environment: {}, created_at: iso(hours), ...extra,
  }
}
const FAR = { from: iso(-1000), to: iso(5000), now: iso(5000) }

console.log("1부 — 경계값")
{
  check("빈 입력 → 사례 0", groupCases([], FAR).length === 0)

  for (const [risk, gap] of Object.entries(FIELD_EVENT_GAP_HOURS)) {
    // 위험 칸 0 과 gap+1 사이의 조용한 칸은 정확히 gap 개 → event_ids 는 같은 사례(quiet > gap 아님).
    const same = groupCases([row(risk, 0, 1), row(risk, gap + 1, 1)], FAR)
    check(`${risk}: 간격 정확히 gap+1(${gap + 1})시간 → 같은 사례`, same.length === 1 && same[0].judgedCount === 2, `사례 ${same.length}`)
    const split = groupCases([row(risk, 0, 1), row(risk, gap + 2, 1)], FAR)
    check(`${risk}: 간격 gap+2(${gap + 2})시간 → 새 사례`, split.length === 2, `사례 ${split.length}`)
    // 격자에서 5분만 넘어도 새 사례(격자 밖 시각에도 "초과" 규칙이 그대로다).
    const fiveMin = groupCases([row(risk, 0, 1), row(risk, gap + 1 + 5 / 60, 1)], FAR)
    check(`${risk}: gap+1시간 5분 → 새 사례`, fiveMin.length === 2, `사례 ${fiveMin.length}`)
  }

  // 위험유형 독립 — 같은 시각의 서로 다른 위험은 서로 다른 사례.
  const indep = groupCases([row("frost", 0, 1), row("disease", 0, 2), row("frost", 1, 1)], FAR)
  check("위험유형 독립", indep.length === 2 && indep.find((c) => c.risk === "frost").judgedCount === 2)

  // disease(gap 4)와 frost(gap 12)는 같은 간격에서 다르게 묶인다.
  const mixed = groupCases([row("frost", 0, 1), row("frost", 8, 1), row("disease", 0, 1), row("disease", 8, 1)], FAR)
  check("같은 8시간 간격 — frost 1건·disease 2건",
    mixed.filter((c) => c.risk === "frost").length === 1 && mixed.filter((c) => c.risk === "disease").length === 2)

  // 1·3시간 전망 중 높은 등급 + 판단 시각 수는 시각으로 센다.
  const hz = groupCases([
    row("frost", 0, 1, { horizon_h: 1, confidence: 0.9 }),
    row("frost", 0, 3, { horizon_h: 3, confidence: 0.6, evidence: [{ feature: "t_air", label: "기온", value: -1.234, contribution: 0.4 }], environment: { t_air: -1.2 } }),
    row("frost", 1, 2, { horizon_h: 3, confidence: 0.8 }),
    row("frost", 2, 3, { horizon_h: 1 }),
  ], FAR)
  check("높은 전망의 등급을 쓴다", hz.length === 1 && hz[0].peakLevel === 3 && hz[0].peakAt === iso(0), JSON.stringify(hz[0]?.peakAt))
  check("판단 수는 시각 수", hz[0].judgedCount === 3)
  check("지속 시간", hz[0].durationHours === 2)
  check("근거·환경은 최고 등급 시각 판단에서", hz[0].evidence.length === 1 && hz[0].environmentAtPeak.t_air === -1.2)
  check("신뢰도 최저·평균", hz[0].confidenceMin === 0.6 && Math.abs(hz[0].confidenceMean - (0.9 + 0.6 + 0.8) / 3) < 1e-12)

  // level 0 행이 섞여 와도 무시(조회는 level ≥ 1 만 읽지만 함수가 스스로도 지킨다).
  check("정상(0) 행은 사례를 만들지 않는다", groupCases([row("frost", 0, 0)], FAR).length === 0)

  // 기간 경계 · 진행 중 — frost gap 12 → 13시간.
  const edge = (start, nowAfter) => groupCases([row("frost", start, 1)], { from: iso(0), to: iso(start + nowAfter), now: iso(start + nowAfter) })[0]
  check("시작이 기간 시작에서 12시간 59분 → 기간 밖 이어짐", edge(13 - 1 / 60, 100).openStart === true)
  check("시작이 기간 시작에서 정확히 13시간 → 이어지지 않음", edge(13, 100).openStart === false)
  check("끝이 지금에서 12시간 59분 전 → 진행 중", edge(50, 13 - 1 / 60).ongoing === true)
  check("끝이 지금에서 정확히 13시간 전 → 끝남", edge(50, 13).ongoing === false)

  // 조치 갈래 — 거부 > 권고 > 실행, `장치 명령` 으로 중복 제거, 구간 전체에서 모은다.
  const act = (device, command, o = {}) => ({ device, command, layer: 2, reason: null, risk_type: null, executed: false, rejected_by: null, advisory: false, ...o })
  const ac = groupCases([
    row("frost", 0, 1, { actions: [act("야간피복", "전개", { executed: true }), act("관수", "시작", { rejected_by: "L1 강우" })] }),
    row("frost", 1, 1, { actions: [act("야간피복", "전개", { executed: true }), act("차광", "전개", { advisory: true })] }),
  ], FAR)[0]
  check("조치 갈래·중복 제거", ac.executed.length === 1 && ac.advisory.length === 1 && ac.rejected.length === 1,
    `${ac.executed.length}/${ac.advisory.length}/${ac.rejected.length}`)

  // 최신순.
  const order = groupCases([row("frost", 0, 1), row("frost", 100, 1), row("disease", 50, 1)], FAR)
  check("최신순 정렬", order.map((c) => c.start).join() === [iso(100), iso(50), iso(0)].join())
}

console.log("2부 — CSV")
{
  const act = (device, command, o = {}) => ({ device, command, layer: 2, reason: null, risk_type: null, executed: false, rejected_by: null, advisory: false, ...o })
  const labels = { tankName: "=cmd|' /C calc'!A0", risk: { frost: "추위·서리", heat_dry: "더위·가뭄", rain_wet: "비·물많음", disease: "병 생기기 쉬움", compound: "겹친 위험" }, level: ["정상", "주의", "경계", "긴급"] }
  const cases = groupCases([
    row("frost", 0, 2, {
      actions: [
        act("=HYPERLINK(\"http://x\")", "열기", { executed: true }),
        act("+관수", "시작", { advisory: true }),
        act("-차광", "전개, 즉시\n두 줄", { rejected_by: "@L1 \"돌풍\"" }),
      ],
      evidence: [{ feature: "t_air", label: "@기온", value: -2, contribution: 0.5 }],
    }),
  ], FAR)
  const rows = casesCsvRows(cases, labels)
  check("머리 칸 수 = 줄 칸 수", rows[0].length === CASES_CSV_HEADER.length, `${rows[0].length} vs ${CASES_CSV_HEADER.length}`)
  const csv = toCsv([...CASES_CSV_HEADER], rows)
  check("BOM 으로 시작", csv.charCodeAt(0) === 0xfeff)
  check("줄 끝 CRLF", csv.endsWith("\r\n") && csv.split("\r\n").length >= 3)
  check("= 로 시작하는 베드 이름이 ' 로 막힌다", csv.includes(",'=cmd|' /C calc'!A0,"))
  check("= 로 시작하는 실행 조치가 ' 로 막힌다", csv.includes(`"'=HYPERLINK(""http://x"") 열기"`))
  check("+ 로 시작하는 권고 조치가 ' 로 막힌다", csv.includes(",'+관수 시작,"))
  check("- 로 시작하고 쉼표·줄바꿈·따옴표 든 거부 조치", csv.includes(`"'-차광 전개, 즉시\n두 줄(@L1 ""돌풍"")"`))
  check("@ 로 시작하는 근거가 ' 로 막힌다", csv.includes(",'@기온 -2,"))
  check("한글 머리", csv.includes("사례번호,베드,위험유형,최고등급,시작(KST)"))
  check("KST 시각", csv.includes("2026-11-01 00:00"))
  check("파일 이름", casesCsvFilename("A/1 번 밭", iso(0), iso(24)) === "ofdf_위험사례_A_1_번_밭_2026-11-01_2026-11-02.csv",
    casesCsvFilename("A/1 번 밭", iso(0), iso(24)))
}

console.log("3부 — Python event_ids 대조")
if (process.argv.includes("--no-python")) {
  console.log("  건너뜀(--no-python)")
} else {
  const py = process.env.OFDF_PYTHON || "python3"
  const code = `
import json, random, sys
sys.path.insert(0, ${JSON.stringify(resolve(ROOT, "openfield/src"))})
import pandas as pd
from ofdf.labels.risk import event_ids, EVENT_GAP_HOURS
rng = random.Random(20261202)
out = []
for risk, gap in EVENT_GAP_HOURS.items():
    if risk == "wind":
        continue
    for trial in range(40):
        n = rng.randint(1, 400)
        p_on = rng.choice([0.02, 0.1, 0.3, 0.6])
        # 조용한 구간 길이가 gap 언저리에 자주 오도록 섞는다.
        states = []
        while len(states) < n:
            if rng.random() < 0.5:
                states += [0] * rng.choice([gap - 1, gap, gap + 1, gap + 2, 1])
                states += [rng.randint(1, 3)] * rng.randint(1, 4)
            else:
                states.append(rng.randint(1, 3) if rng.random() < p_on else 0)
        states = states[:n]
        ids = event_ids(pd.Series(states), gap).tolist()
        out.append({"risk": risk, "gap": gap, "states": states, "ids": ids})
json.dump(out, sys.stdout)
`
  const r = spawnSync(py, ["-c", code], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) {
    failed++
    console.log(`  FAIL Python 을 돌리지 못했습니다(${py}) — pandas 가 깔린 파이썬을 OFDF_PYTHON 으로 주거나 --no-python.`)
    console.log(String(r.stderr).split("\n").slice(-3).join("\n"))
  } else {
    const trials = JSON.parse(r.stdout)
    let mismatches = 0
    let events = 0
    for (const tr of trials) {
      if (FIELD_EVENT_GAP_HOURS[tr.risk] !== tr.gap) { mismatches++; console.log(`  FAIL gap 표가 다르다: ${tr.risk} ts=${FIELD_EVENT_GAP_HOURS[tr.risk]} py=${tr.gap}`); continue }
      const rows = []
      tr.states.forEach((level, i) => { if (level > 0) rows.push(row(tr.risk, i, level)) })
      const cases = groupCases(rows, FAR).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      // Python: 사례 번호별 (첫 칸, 끝 칸, 칸 수, 최고 등급)
      const expected = new Map()
      tr.ids.forEach((id, i) => {
        if (id < 0) return
        const e = expected.get(id) ?? { first: i, last: i, n: 0, peak: 0 }
        e.last = i; e.n += 1; e.peak = Math.max(e.peak, tr.states[i])
        expected.set(id, e)
      })
      const exp = [...expected.values()]
      events += exp.length
      const same = exp.length === cases.length && exp.every((e, k) =>
        cases[k].start === iso(e.first) && cases[k].end === iso(e.last) && cases[k].judgedCount === e.n && cases[k].peakLevel === e.peak)
      if (!same) { mismatches++; if (mismatches <= 3) console.log(`  FAIL ${tr.risk} 길이 ${tr.states.length}: py ${exp.length}건 vs ts ${cases.length}건`) }
    }
    check(`Python event_ids 와 사례 배정 일치 — 시계열 ${trials.length}개, 사례 ${events}건`, mismatches === 0, `불일치 ${mismatches}`)
    check("위험 5종 모두 대조", ["heat_dry", "rain_wet", "disease", "frost", "compound"].every((k) => trials.some((t) => t.risk === k)))
  }
}

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
