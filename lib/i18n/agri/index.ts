// 농업(스마트팜) 전용 사전 조립 — 설계서 docs/plans/mode-split.md 6장.
//
// 새우 사전(lib/i18n/{ko,en,vi,id}.ts)과 별개다. 농업 화면(components/agri/**)은
// useAgriT() 로 이 사전을 읽고, 저장·취소·시간 같은 공용 문구만 기존 t.common 을 쓴다.
// 섹션은 파일 하나씩이고 각 파일이 자기 타입과 4개 언어를 함께 갖는다 — 여러 사람이
// 동시에 다른 섹션을 채워도 이 파일과 서로의 파일을 건드릴 일이 없다.
import type { Locale } from "@/lib/i18n"
import { agriCommon, type AgriCommonDict } from "./common"
import { agriNav, type AgriNavDict } from "./nav"
import { agriHome, type AgriHomeDict } from "./home"
import { agriDashboard, type AgriDashboardDict } from "./dashboard"
import { agriRecord, type AgriRecordDict } from "./record"
import { agriNutrient, type AgriNutrientDict } from "./nutrient"
import { agriJournal, type AgriJournalDict } from "./journal"
import { agriFarms, type AgriFarmsDict } from "./farms"
import { agriOpenfield, type AgriOpenfieldDict } from "./openfield"
import { agriEnvironment, type AgriEnvironmentDict } from "./environment"
import { agriForecast, type AgriForecastDict } from "./forecast"
import { agriSensorImport, type AgriSensorImportDict } from "./sensor-import"
import { agriDli, type AgriDliDict } from "./dli"
import { agriIntegration, type AgriIntegrationDict } from "./integration"
import { agriSupport, type AgriSupportDict } from "./support"
import { agriAdvisor, type AgriAdvisorDict } from "./advisor"
import { agriPairGuide, type AgriPairGuideDict } from "./pair-guide"
import { agriGeo, type AgriGeoDict } from "./geo"

export interface AgriDict {
  common: AgriCommonDict
  nav: AgriNavDict
  home: AgriHomeDict
  dashboard: AgriDashboardDict
  record: AgriRecordDict
  nutrient: AgriNutrientDict
  journal: AgriJournalDict
  farms: AgriFarmsDict
  /** 노지 재해위험 카드(OFDF 병합) — docs/plans/openfield-merge.md */
  openfield: AgriOpenfieldDict
  /** 환경·기상 카드(지그비 온습도·토양, 기상센서) — lib/env-params.ts */
  environment: AgriEnvironmentDict
  /** 수요 예측·발주 입력·홈 예측 카드 — lib/agri-forecast */
  forecast: AgriForecastDict
  /** 센서 측정 파일 가져오기 — lib/agri-sensor-import.ts */
  sensorImport: AgriSensorImportDict
  /** 일적산광량(DLI) 카드 — lib/agri-dli.ts */
  dli: AgriDliDict
  /** 연동 상태(온실 장비 → Farm365) — lib/integration-status.ts */
  integration: AgriIntegrationDict
  /** A/S 요청 — lib/support.ts */
  support: AgriSupportDict
  /** AI 어드바이저 화면·AI 이상감지 카드 */
  advisor: AgriAdvisorDict
  /** 가입 직후 기기 연결 안내(등록 완료 화면·빈 홈/모니터링·베드 고르기) */
  pairGuide: AgriPairGuideDict
  /** 휴대폰 위치 — 연결 결과의 위치 기록 여부·[위치 기록]·"현재 위치로" 실패 사유 */
  geo: AgriGeoDict
}

export function agriDict(locale: Locale): AgriDict {
  return {
    common: agriCommon[locale],
    nav: agriNav[locale],
    home: agriHome[locale],
    dashboard: agriDashboard[locale],
    record: agriRecord[locale],
    nutrient: agriNutrient[locale],
    journal: agriJournal[locale],
    farms: agriFarms[locale],
    openfield: agriOpenfield[locale],
    environment: agriEnvironment[locale],
    forecast: agriForecast[locale],
    sensorImport: agriSensorImport[locale],
    dli: agriDli[locale],
    integration: agriIntegration[locale],
    support: agriSupport[locale],
    advisor: agriAdvisor[locale],
    pairGuide: agriPairGuide[locale],
    geo: agriGeo[locale],
  }
}
