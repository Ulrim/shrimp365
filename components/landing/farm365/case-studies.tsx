// Farm365 랜딩 5번 구역 — 도입 사례·실증. 설계서 farm365-domain.md 7-1(5)·2장 D4.
//
// ★ 사람 결정(D4) 전에는 아무것도 그리지 않는다. 실증 과제명은 발주기관 표기 규칙을 확인한 뒤,
//   고객사명은 동의서를 받은 뒤에만 싣는다. 결정이 나면 CASE_STUDIES 를 채우고 플래그를 켠다.
//   수치(절감률·수확량 등)를 적으려면 출처와 시험 조건을 같은 카드에 함께 적는다(7-2).

import { FlaskConical } from "lucide-react"

export const SHOW_CASE_STUDIES = false

export interface CaseStudy {
  /** 승인받은 표기 그대로 */
  title: string
  /** 무엇을, 어디서, 언제 */
  summary: string
  /** 근거 문서·시험 조건 — 비우지 않는다 */
  source: string
}

/** 승인 전에는 비워 둔다. 고객사·기관 이름을 미리 적어 두지 않는다. */
const CASE_STUDIES: CaseStudy[] = []

export function CaseStudies() {
  if (!SHOW_CASE_STUDIES || CASE_STUDIES.length === 0) return null
  return (
    <section className="f365-blk" id="cases" aria-labelledby="f365-cases-h">
      <div className="f365-wrap">
        <div className="f365-sec-head">
          <span className="f365-eyebrow mono">Field trials</span>
          <h2 className="f365-h2" id="f365-cases-h">도입 사례·실증</h2>
        </div>
        <ul className="f365-cases" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {CASE_STUDIES.map((c) => (
            <li key={c.title} className="f365-card">
              <div className="f365-cic"><FlaskConical className="w-5 h-5" aria-hidden="true" /></div>
              <h3>{c.title}</h3>
              <p>{c.summary}</p>
              <p className="f365-note">{c.source}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
