// 일지 선택지의 **저장값 → 표시 라벨** — 이 파일 한 곳에만 둔다.
//
// 사료 종류·미생물제·양액 종류·투입 자재는 선택한 문자열이 그대로 DB
// (journal_entries.feed_type / microbial_type)에 들어간다. 그 문자열이 한국어("기타",
// "컬리버 1호", "자가 배양액")라서 외국인 작업자 화면에도 한국어가 떴다.
//
// **저장값은 바꾸지 않는다.** 바꾸면 이미 쌓인 기록·CSV·재고 자동차감 메모와 어긋난다.
// Select 의 value 는 저장값 그대로 두고, 눈에 보이는 글자만 여기서 바꾼다.
// 모르는 값(옛 기록의 자유 입력, "PHOCA 9071(39%)" 같은 제품명)은 그대로 돌려준다.
import type { Dict } from "@/lib/i18n"
import type { AgriRecordDict } from "@/lib/i18n/agri/record"

const CULIVER_RE = /^컬리버 (\d+)호$/

/** 새우 일지(사료 종류·미생물 종류) 저장값의 표시 라벨. */
export function journalOptionLabel(value: string, t: Dict): string {
  if (value === "기타") return t.recordX.optOther
  const culiver = CULIVER_RE.exec(value)
  if (culiver) return t.recordX.optCuliver.replace("{{n}}", culiver[1])
  return value
}

/** 질병 진단 검사 항목(diagnosis_results.test_type) 저장값의 표시 라벨.
 *  AHPND · EHP · WSSV 는 언어와 무관한 약어라 그대로다. */
export function diagnosisTestLabel(value: string, t: Dict): string {
  if (value === "총비브리오") return t.recordX.optTotalVibrio
  if (value === "기타") return t.recordX.optOther
  return value
}

/** 질병 진단 결과(diagnosis_results.result) 저장값의 표시 라벨. 저장값은 "양성"·"의심"·"음성" 그대로다. */
export function diagnosisResultLabel(value: string, t: Dict): string {
  if (value === "양성") return t.diagnosis.resultPositive
  if (value === "의심") return t.diagnosis.resultSuspected
  if (value === "음성") return t.diagnosis.resultNegative
  return value
}

/** 농업 일지 저장값 → 사전 키. 값은 components/agri/agri-journal-constants.ts 의 목록과 같다. */
const AGRI_OPTION_KEY: Record<string, keyof AgriRecordDict["option"]> = {
  "A/B 표준 배양액": "nutrientAb",
  "자가 배양액": "nutrientOwn",
  "추비(단비)": "nutrientTopdress",
  "미생물제": "inputMicrobial",
  "칼슘·규산 보충제": "inputCalcium",
  "천적": "inputNatural",
  "기타": "other",
}

/** 농업 일지(양액 종류·투입 자재) 저장값의 표시 라벨. */
export function agriJournalOptionLabel(value: string, r: AgriRecordDict): string {
  const key = AGRI_OPTION_KEY[value]
  return key ? r.option[key] : value
}
