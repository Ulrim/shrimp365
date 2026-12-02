# OFDF 미완료 3건 설계서 — 위험 사례 조회·CSV / 월간 리포트 / 화면 설정

- 작성: 민준 (PM·아키텍트) · 2026-12-02
- 상위 문서: `docs/plans/openfield-merge.md` (서버 계약 4-2, 하지 말 것 8장은 그대로 유효)
- 대상: 보고서 표의 "일부 구현" 3행. 구현 서연, 검수 태양.

## 0. 조사 결론 (설계의 전제 — 전부 코드에서 확인한 것)

| # | 사실 | 근거 |
|---|---|---|
| 1 | 보고서가 말하는 화면은 **Farm365 웹 `/daumlabs/dashboard`** 다. "기간 선택(6시간~1년)"은 여기에만 있다 | `components/agri/dashboard/environment-card.tsx:26` `RANGES = [6, 12, 24, 168, 720, 8760]`. `openfield/dashboard/*.html·plain.js` 에는 기간·CSV·리포트 코드가 없다 |
| 2 | **README 화면 표에는 M1~M3 뿐이다.** M4 는 `scripts/export_dashboard.py:10`("이벤트·알림 등급별 목록"), M7 은 `journal.py:150` 에 이름만 있다. **M5·M6 정의는 저장소 어디에도 없다** | `openfield/README.md:843-847`. 이 문서의 M5(이력)·M6(설정) 번호는 보고서 행 순서로 붙인 **가칭**이다 |
| 3 | "위험 사례" 묶는 규칙은 이미 있다 — 위험유형별로, 해소 뒤 정해진 시간이 지나야 다음 사례 | `openfield/src/ofdf/labels/risk.py:348` `event_ids`, `:372` `EVENT_GAP_HOURS`(heat_dry 6, rain_wet 12, disease 4, frost 12, compound 12) |
| 4 | 서버 DB 에 **조치(실행·거부·권고)도 이미 올라온다**. 판단 1행마다 그 주기의 `actions` 전체가 jsonb 로 붙는다(같은 `ts` 의 최대 10행이 같은 배열을 갖는다) | `upload.py:155` `actions_from`, `field_risk.sql` `actions jsonb` |
| 5 | 서버에 **없는 것**: 운영 모드(`operating_mode`), 조치별 위험유형(`risk_type` — 업로더가 안 보낸다), 농가 승인 여부, 비교구간 자료, 교정 결과 | `upload.py:167-175`, `journal.py:65-73` |
| 6 | 판단 시각 `ts` 는 **정시 격자**로 읽힌다 — 엣지는 5분마다 돌지만 `now = features.index[-1]`, 관측창은 `freq="h"`. 서버는 `(device_id, ts, risk, horizon_h)` 유니크라 **한 시간에 한 묶음**만 남고, 엣지 저널은 같은 시각의 줄이 주기마다 쌓인다 | `cli.py:336, 497`, `route.ts:79`. **실행으로 확인 필요(태양)** — 맞다면 `Journal.monthly_report` 의 판단 건수·유효 제어명령은 서버 집계보다 최대 12배 크게 나온다 |
| 7 | `storage_rate` 는 저널 줄에서 `["time"]` 을 읽는데 저널은 `timestamp` 로 쓴다 → 실제 저널을 넣으면 전 줄이 "읽히지 않은 줄"이 되어 저장률이 안 나온다. 테스트는 `{"time": …}` 를 직접 써서 통과한다 | `evaluation/availability.py:132`, `action/journal.py:58`, `tests/test_availability.py:77` |
| 8 | 엣지 실행 경로는 신뢰도 기준을 설정에서 읽지 않는다. `decide(..., confidence_threshold=)` 인자는 있으나 `cli.run_once` 가 넘기지 않아 코드 상수 0.70 이 쓰인다(`configs/fusion.yaml:11` 의 값은 이 경로와 무관) | `cli.py:517`, `recommend.py:24, 397` |
| 9 | `configs/weather.yaml` 의 `thresholds:` 는 **라벨(학습 정답) 기준**이다. 엣지 판단은 학습된 모델이 내고, L1 즉응규칙의 수치(돌풍 7·9·14 m/s, 토양수분 90)는 코드에 박혀 있다 → 화면에서 기준값을 바꿔도 **재학습 없이는 판단이 안 바뀐다** | `cli.py:412-435`, `recommend.py:213-246` |
| 10 | 장치 배치(`configs/devices.yaml`)는 이미 **장비 화면 [설정]→[무선 센서]**에서 등록·빼기가 되고 수집 브리지가 파일 변경을 다시 읽는다 | `raspberry-pi/webui.py:1914`, `openfield/scripts/zigbee_bridge.py:117`, `tests/test_bridge_reload.py` |
| 11 | "교정"은 `scripts/calibrate_field.py`(관측소↔포장 센서 편차 보정, 되돌림 세기 0~1)이고 산출물은 `artifacts/calibration`(저장소 밖). 엣지 실행 경로(`cli.py`)는 보정을 적용하지 않는다 | `calibrate_field.py:1-18, 55-57` |

**표면 결론: 세 건 모두 Farm365 웹.** `openfield/dashboard`(현장 오프라인 화면)는 건드리지 않는다(merge 8장).

## 1. 공통 — 진입점과 라우트

- 새 라우트 3개, 모두 `app/(dashboard)/daumlabs/field/` 아래. 기존 페이지처럼 `page.tsx` 는 뷰 한 줄만 부른다(`app/(dashboard)/daumlabs/dashboard/page.tsx` 와 같은 모양).
  - `/daumlabs/field/cases` (커밋 A) · `/daumlabs/field/report` (커밋 B) · `/daumlabs/field/settings` (커밋 C)
  - 베드는 `?tank=<id>` 로 받는다. **Next.js 16.2.4 — `page.tsx`·`searchParams`/`useSearchParams`(Suspense 경계 요구 여부) 규약을 `node_modules/next/dist/docs/` 에서 읽고 쓴다. 기억으로 쓰지 않는다.**
- **사이드바·하단 메뉴는 바꾸지 않는다**(수경재배 농가에게 노지 메뉴가 생기면 회귀). 진입은 모니터링 화면에서만:
  - `components/agri/openfield/field-links.tsx`(신규, 커밋 A) — 링크 줄. `agri-dashboard-view.tsx` 에서 `selectedIsField` 일 때만 `FieldRiskCard` 바로 아래에 렌더. 각 커밋이 자기 링크 한 개를 더한다.
- `components/layout/header.tsx:32` `agriPageLabels` 에 `/field/cases`·`/field/report`·`/field/settings` 제목 추가(각 커밋에서 한 줄).
- 문구는 `lib/i18n/agri/openfield.ts` 의 `AgriOpenfieldDict` 에 키를 더한다 — **ko·en·vi·id 넷 다**(타입이 강제한다). 이 파일은 서버 라우트도 import 하므로 `"use client"` 금지(파일 머리 주석).
- 각 화면의 베드 선택: 노지 베드(`tank_type === "노지"`)만 목록에. 노지 베드가 없으면 `AgriEmptyState`.
- 테스트 계정(`isTestAccount`)은 조회하지 않고 빈 상태(기존 농업 화면과 같음).

## 2. 커밋 A — 위험 사례 단위 조회 + CSV (마이그레이션 없음, 엣지 변경 없음)

### 자료 경로
`field_risk_judgements`(RLS 읽기, 소유자·열람자) → `lib/db.ts` 신규 함수 → 순수 함수로 사례 묶기 → 화면·CSV.

### 사례 정의 (README·코드의 기존 규칙을 그대로 옮긴다 — 새 규칙 아님)
- 단위: **베드 × 위험유형**. 한 판단 시각의 상태 = 그 위험의 1·3시간 전망 중 높은 등급.
- 주의(1) 이상이 이어지는 구간이 한 사례. 해소 뒤 `EVENT_GAP_HOURS[risk]` 시간을 **초과**해 조용해야 다음 위험이 새 사례다(`event_ids` 의 `quiet > gap_hours`). 시각 차로는 `다음 위험 ts − 직전 위험 ts > (gap + 1)시간` 이면 새 사례.
- 간격 표는 TS 상수로 한 번만 둔다(`FIELD_EVENT_GAP_HOURS`), 주석에 `risk.py:372` 를 출처로 적는다. `wind` 는 서버 위험 5종에 없으므로 옮기지 않는다.
- 한계(화면 정의 접기에 그대로 적는다): 서버는 "정상"과 "수신 없음"을 사례 묶기에서 구분하지 않는다 — 장비가 끊긴 동안은 조용했던 것으로 센다. 조회 기간 경계에 `gap` 이내로 붙은 사례는 "기간 밖으로 이어질 수 있음" 표시, 마지막 위험 판단이 지금부터 `gap` 이내면 "진행 중".

### 파일 단위 작업 (서연)
1. `lib/db.ts` — `getFieldRiskRange(tankId, fromIso, toIso)` 추가(함수 추가만).
   - `.gte("level", 1)`, `ts` 오름차순, 필요한 칸만 select, `.range()` 로 1,000행씩 넘기며 읽는다(API 상한 1,000 — `lib/db.ts:318` 주석과 같은 이유). 상한 20쪽. 넘으면 `{ rows, truncated: true }` — **조용히 자르지 않는다.**
   - 테이블 없음(42P01·PGRST205)은 `getFieldRiskLatest`(`lib/db.ts:1389`)와 같은 판정으로 빈 결과.
2. `components/agri/openfield/field-cases.ts`(신규, 순수 함수, 런타임 import 없음 — `app/api/field/_lib/judgements.ts` 처럼 `node --experimental-strip-types` 로 시험 가능하게)
   - `groupCases(rows, { from, to, now })` → `FieldCase[]`
   - `FieldCase`: `risk, start, end(마지막 위험 판단 시각), durationHours, peakLevel, peakAt(최고 등급 첫 시각), judgedCount(위험 판단 시각 수), confidenceMin, confidenceMean, firstExpectedOnset, evidence(peakAt 판단의 근거 최대 3), environmentAtPeak, executed[], advisory[], rejected[], openStart, ongoing`
   - 조치 세 목록은 사례 구간 안 판단 시각들의 `actions` 를 `장치 명령` 문자열로 중복 제거한 것. **위험유형별로 가르지 않는다**(전제 5 — 서버에 조치별 위험유형이 없다). 화면·CSV 머리에 "그 시각의 전체 조치"라고 적는다.
3. `components/agri/openfield/field-cases-view.tsx`(신규) + `app/(dashboard)/daumlabs/field/cases/page.tsx`
   - 머리: `AgriPageHeader` · 베드 선택 · 기간 단추(7일·30일·90일·1년 — `environment-card.tsx` `RangeButtons` 의 모양) · 위험유형 필터 칩 · [CSV 내보내기].
   - 목록: 최신순 카드/표. 한 줄 = 한 사례 — 위험유형(농가 말 `of.risk`) · 최고 등급(색은 `field-risk-card.tsx` 의 등급 색 재사용) · 시작~끝(KST) · 지속 · 판단 수.
   - 펼침: 근거 3개, 신뢰도 최저/평균, 예상 발생시각, 최고 등급 시각의 환경 9항목(`of.env`), 조치 3목록(`field-action-plain.ts` 로 농가 말, 못 바꾸면 원문).
   - 빈 상태 3가지를 구분: ① 테이블/판단 자체가 없음 ② 기간 안에 위험 사례 없음(판단은 수신됨) ③ `truncated` — "기간을 줄여 주세요".
4. CSV — `lib/admin-readings.ts` 의 `toCsv`·`csvCell`(BOM, CRLF, **수식 주입 방지**)을 쓴다. `lib/export.ts` 는 주입 방지가 없으므로 쓰지 않는다. 내려받기는 `components/admin/readings-view.tsx:449` 의 Blob 방식.
   - 한 줄 = 한 사례. 머리(ko 고정, 순서 고정):
     `사례번호, 베드, 위험유형, 최고등급, 시작(KST), 끝(KST), 지속(시간), 판단 수, 최고등급 시각(KST), 신뢰도 최저, 신뢰도 평균, 예상 발생시각(KST), 근거1, 근거2, 근거3, 기온, 초관부온도, 상대습도, 엽면습윤, 일사, 강수, 토양수분, 토양수분지수, 풍속, 실행 조치, 권고 조치, 거부 조치(사유), 모델버전, 기간 밖 이어짐, 진행 중`
   - 파일명 `ofdf_위험사례_<베드>_<from>_<to>.csv`. 지금 화면의 필터(기간·위험유형)가 그대로 적용된 것만.
5. `field-links.tsx` 신규 + `agri-dashboard-view.tsx` 장착 한 곳, `header.tsx` 한 줄, 사전 키 추가.

### 검수 (태양)
- `groupCases` 단위 시험: 간격 경계(정확히 gap+1시간 = 같은 사례, 그보다 크면 새 사례), 위험유형 독립, 1·3시간 중 높은 등급, 빈 입력, 기간 경계·진행 중 표시. `event_ids` 와 같은 입력(시간 격자)에서 사례 수가 일치하는지 대조.
- CSV: `=`·`+`·`-`·`@` 로 시작하는 조치 문구가 `'` 로 막히는지, 엑셀에서 한글, 쉼표·줄바꿈 든 사유.
- 수경재배 베드 선택 시 링크 줄이 안 보인다. 새우 화면·`app/api/sensors/data/route.ts`·`lib/thresholds.ts` diff 0. `npm run build`·lint.
- 1년 기간에서 요청 수·`truncated` 동작.

### 1차에서 뺀 것
- 판단 원자료(행 단위) CSV — 사례 CSV 만 요구됐다. 필요하면 같은 조회 결과로 추가.
- 사례별 "실제 피해·사후 결과"(`DecisionRecord.outcome`)·농가 승인 여부 — 서버에 없다(전제 5).
- 조치의 위험유형별 귀속 — 업로더가 `risk_type` 을 보내야 한다(커밋 C 의 엣지 변경에 한 줄로 얹을 수 있음, 그 이후 자료부터만).

## 3. 커밋 B — 월간 리포트 화면 (마이그레이션 1개, 읽기 전용)

### 자료 경로 — 확정
**서버 `field_risk_judgements` 를 SQL 함수로 집계한다.** 엣지 저널(`logs/journal.jsonl`)은 웹이 읽을 수 없고, 읽게 하려면 엣지 배포가 먼저라 "12월 초 발행"에 못 맞춘다. 서버에는 판단·조치(실행·거부)가 이미 있다(전제 4).

- 11월 자료가 서버에 실제로 있는지는 **이 저장소에서 확인할 수 없다**(DB 접근 없음). 사람이 아래를 먼저 돌린다. 0행이면 화면은 "자료 없음"이 정답이고, 11월 숫자는 엣지 저널에만 있다는 뜻이다.
  ```sql
  SELECT tank_id, count(DISTINCT ts) AS 판단시각수, min(ts), max(ts)
  FROM public.field_risk_judgements
  WHERE ts >= '2026-11-01T00:00:00+09:00' AND ts < '2026-12-01T00:00:00+09:00'
  GROUP BY tank_id;
  ```
- 업로더 큐는 7일치가 상한이다(`upload.py:47`). 7일 넘게 끊긴 구간은 서버에 영영 없다 — 그래서 **수신 범위와 가동률을 숫자 옆에 항상 같이 보인다.**

### 항목 — `Journal.monthly_report` 와의 대응
| 화면 항목 | 서버 집계 규칙 | 저널과 다른 점 |
|---|---|---|
| 판단 건수 | `count(DISTINCT (device_id, ts))` | 저널은 5분 주기마다 한 줄. 전제 6 이 맞으면 저널 값이 더 크다. 화면 이름은 "판단 건수(판단 시각 기준·서버 수신분)" |
| 위험등급 발생 | `horizon_h = 3 AND level >= 1` 을 `(risk, level)` 별로 센다 | 저널도 대표 시계(3시간)만 적는다(`cli.py:520-528`) — 같은 정의 |
| 유효 제어명령 | 판단 시각마다 한 행만 골라(`DISTINCT ON (device_id, ts)`) `actions` 중 `executed = true` 개수 합 | 저널 `executed` 와 같은 기준(거부 아님 + 권고 아님, `upload.py:172`). 같은 `ts` 의 10행을 다 더하면 10배가 된다 — **반드시 한 행만** |
| 상위계층 거부 | 같은 방식으로 `rejected_by IS NOT NULL` 개수 합 | 같음 |
| 권고모드 비율 | `mode` 칸이 있으면 `mode LIKE '권고%'` 인 판단 시각 비율. 없으면 **산출**: 3시간 전망에서 주의 이상이면서 `confidence < 0.70` 인 위험이 하나라도 있는 판단 시각 비율 | 엔진의 조건(`recommend.py:438-440, 477`)을 그대로 옮긴 것이나 안전정지·로컬 독립운전 주기 제외는 반영 못 한다. 화면에 "산출값(운영 모드 기록 없음)" 꼬리표. `mode` 는 커밋 C 이후 자료부터 들어온다 |
| 가동률 | `판단이 수신된 시간 칸 수 ÷ 그 달의 전체 시간 수`(진행 중인 달은 지금까지) | 사업계획서 "수집·저장률 98%"(`measure_availability.py`, 엣지 산출)와 **다른 지표**다. 화면 이름 "판단 수신 가동률". 수집·저장률이라고 쓰지 않는다 |
| "…차이" | **만들지 않는다** | 보고서 왼쪽 열이 잘려 무엇의 차이인지 모른다. 적용↔비교구간 차이라면 서버에 비교구간 자료가 없다(엣지는 `zone: treatment` 만 판단·업로드). 사용자 확인 뒤 결정 |

월 경계는 **KST**(`Asia/Seoul`)로 자른다.

### 파일 단위 작업 (서연)
1. `supabase/migrations/field_report.sql`(신규, 재실행 안전)
   - `ALTER TABLE public.field_risk_judgements ADD COLUMN IF NOT EXISTS mode text;`
   - `CREATE OR REPLACE FUNCTION public.field_monthly_report(p_tank_id uuid, p_month date) RETURNS jsonb` — `LANGUAGE sql STABLE SECURITY INVOKER`(RLS 가 그대로 걸린다, `vision_uptime.sql` 과 같은 선택). 돌려주는 키: `month, period_start, period_end, cycles, first_ts, last_ts, hours_with_data, hours_total, risk_counts({"frost_2": n, …}), executed, rejected, advisory_cycles, advisory_basis('mode' | 'derived' | 'mixed'), devices`.
   - `GRANT EXECUTE … TO authenticated`, `NOTIFY pgrst, 'reload schema'`, 파일 머리에 "무엇을 어떻게 세는가"와 위 한계를 `vision_uptime.sql` 처럼 적는다.
2. `scripts/fixtures/field-report/` + `scripts/check-field-report-sql.sh` — `scripts/check-vision-uptime-sql.sh` 선례대로 **진짜 PostgreSQL** 에 올려 답을 대조. 최소 사례: 같은 `ts` 10행의 조치가 한 번만 세어지는가, KST 월 경계(10/31 23:00 KST·12/1 00:00 KST), 3시간 전망만 세는가, `mode` 있음/없음/섞임, 빈 달.
3. `lib/db.ts` — `getFieldMonthlyReport(tankId, month)`(`supabase.rpc`). 함수 없음(마이그레이션 전)은 `null` 로 돌려 화면이 "아직 준비되지 않음(`field_report.sql` 실행 필요)"을 띄운다.
4. `components/agri/openfield/field-report-view.tsx`(신규) + `app/(dashboard)/daumlabs/field/report/page.tsx`
   - 머리: 베드 선택 · 월 선택(기본 = 지난달, 오늘 기준 2026-11) · 자료 출처 한 줄("서버에 수신된 판단 기준") · 수신 범위(`first_ts ~ last_ts`).
   - 타일 5: 판단 건수 · 유효 제어명령 · 상위계층 거부 · 권고모드 비율 · 판단 수신 가동률(`StatCard` 재사용).
   - 표: 위험유형 5 × 등급(주의·경계·긴급) 발생 건수.
   - 접기 "숫자를 세는 법": 위 대응표의 규칙을 문장으로.
   - **`cycles === 0` 이면 타일·표를 그리지 않고 "이 달에 수신된 판단이 없습니다" 한 장.** 0 이나 `—` 로 채운 리포트 모양을 만들지 않는다. 진행 중인 달은 "집계 중(이번 달)" 꼬리표.
5. `field-links.tsx` 링크 한 개, `header.tsx` 한 줄, 사전 키.

### 검수 (태양)
- SQL 점검 스크립트 전건 통과(실행 로그 첨부). 열람자·타인 계정으로 부르면 빈 결과(RLS).
- 화면: 자료 없는 달 → 숫자 0 개가 아니라 "자료 없음". 함수 없음 → 안내. `advisory_basis = 'derived'` 일 때 꼬리표.
- 전제 6(같은 시각 `ts` 가 한 시간 동안 반복되는가)을 `python -m ofdf.cli once` 두 번으로 확인해 보고 — 맞으면 민준이 `Journal.monthly_report`·"유효 제어명령 60회" 지표의 세는 단위를 사용자에게 따로 올린다(이 커밋에서 고치지 않는다).
- `npm run build`·lint, 새우·수경재배 화면 diff 0.

### 1차에서 뺀 것
- "…차이" 행(위 표). · PDF/인쇄 전용 서식(브라우저 인쇄로 대신). · 엣지 저널 기반 수치와의 대조 표시.
- `storage_rate` 의 `time`/`timestamp` 어긋남(전제 7) 수정 — 이 화면의 가동률과 다른 지표다. 별도 버그로 서연에게 넘긴다(두 키 다 읽기 + 실제 `DecisionRecord` 로 쓰는 테스트 1건).

## 4. 커밋 C — 화면 설정 (마이그레이션 1개 + 엣지 변경 — 가장 위험, 마지막)

### 1차 범위와 근거
| 값 | 1차 | 근거 |
|---|---|---|
| 신뢰도 기준 | **편집** — 0.70 ~ 0.95, 0.01 단위. 범위 안에서 올리기·내리기 모두(사용자 결정 2026-12: 처음에는 "올리는 방향만"으로 잠갔다가 풀었다 — 내리는 저장은 확인 창이 "자동 실행이 늘어난다"고 묻고 이력에 남는다) | 올리면 자동 실행이 줄고 내리면 는다. **0.70 미만은 어떤 경로로도 불가**(화면·라우트·DB CHECK·엣지) — 사업계획서 기준 아래로 내리는 일은 파일·검토를 거치게 둔다 |
| 운영 모드 | **편집** — `자동` / `권고 고정` | 권고 고정 = L2(AI) 조치를 전부 농가 승인 대기로. L0·L1 은 영향 없음 |
| L0 하드웨어 안전, L1 즉응규칙(돌풍·강우·토양수분 상한·통신 두절) | **편집 불가, 화면에 "바꿀 수 없음"으로 명시** | 소프트웨어 설정으로 꺼지면 안 된다(README 4.7). 서버 테이블에 칸 자체를 두지 않는다 |
| 판정 기준값(`weather.yaml thresholds`) | 제외 | 전제 9 — 라벨 기준이라 재학습 없이는 판단이 안 바뀐다. 화면에서 바뀐 것처럼 보이는 편집기를 만들지 않는다 |
| 장치 배치(`devices.yaml`) | 제외(안내 문구만) | 전제 10 — 장비 화면 [무선 센서]에 이미 있다 |
| 설치 구동부(`edge.installed_devices`) | 제외, 엣지가 보고한 현재 값을 읽기 전용 표시 | 없는 장치를 "설치"로 바꾸면 실행 안 된 명령이 실행으로 기록된다(README 6장 "기계가 못 하는 조치"). 현장 확인이 필요한 값 |
| 교정 이력 | 제외 | 전제 11 — 이력이 될 자료가 서버에도 저장소에도 없다. 무엇의 이력인지 사용자 확인 필요 |
| **변경 이력** | **포함** — 누가·언제·무엇을(이전값→새값)·엣지 적용 시각 | 요구사항 |

### 저장·전달
- **저장은 DB**(표면이 웹이므로). 엣지는 5분 주기마다 **가져간다**(서버가 밀지 않는다 — 통신이 끊겨도 엣지는 마지막으로 받은 값으로 돈다).
- 안전 경계는 세 겹: ① 화면 입력 제한 ② 서버 라우트 검증 + DB `CHECK` ③ **엣지가 받은 값을 같은 범위로 다시 검증**(범위 밖이면 버리고 직전 값 유지, 로그). 서버가 틀려도 엣지가 막는다.

```
웹 화면 ─PUT /api/field/settings(세션)─▶ field_edge_settings (+ field_edge_settings_log)
엣지 ─POST /api/field/device/settings(X-Device-Key, 적용 보고)─▶ 응답 = 원하는 설정
  └ 범위 재검증 → logs/remote_settings.json(임시파일 경유) → decide(confidence_threshold, force_advisory)
```

### 파일 단위 작업 (서연)
1. `supabase/migrations/field_settings.sql`(신규, 재실행 안전 — `field_risk.sql` 의 모양을 따른다)
   - `field_edge_settings`: `tank_id uuid PK REFERENCES tanks ON DELETE CASCADE`, `confidence_threshold double precision NOT NULL DEFAULT 0.70 CHECK (BETWEEN 0.70 AND 0.95)`, `advisory_only boolean NOT NULL DEFAULT false`, `version integer NOT NULL DEFAULT 1`, `updated_by uuid`, `updated_at`, `applied_version integer`, `applied_at timestamptz`, `applied_values jsonb`.
   - `field_edge_settings_log`: `id, tank_id, version, field, old_value text, new_value text, changed_by uuid, changed_by_email text, changed_at`. **추가만** — UPDATE·DELETE 정책 없음.
   - RLS: 두 테이블 모두 SELECT 만(소유자 + `farm_viewers`, `field_risk.sql:45-70` 과 같은 정책 모양). 쓰기 정책 없음 — 쓰기는 라우트의 service_role 만.
2. `app/api/field/settings/route.ts`(신규) — `GET`(현재 값·적용 상태·이력 최근 50), `PUT`.
   - 세션 인증은 기존 세션 라우트 방식(`app/api/vision/alert-configs/route.ts` 의 `requireSession`). **소유자만 PUT**(열람자 403). 주인은 세션에서 정하고 본문의 사용자 값은 믿지 않는다.
   - 검증은 순수 함수 `app/api/field/_lib/settings.ts` 로 뗀다(`_lib/judgements.ts` 선례). 바뀐 칸마다 로그 1행, `version + 1`. 바뀐 것이 없으면 로그도 버전도 그대로.
   - **Next.js 16.2.4 라우트 핸들러 규약을 문서에서 확인.**
3. `app/api/field/device/settings/route.ts`(신규) — `X-Device-Key` 인증은 `device/judgements/route.ts:45-66` 그대로. 본문 `{ applied_version, effective: { confidence_threshold, advisory_only, installed_devices } }` 를 `applied_*` 에 적고, 응답으로 `{ version, confidence_threshold, advisory_only }`. 행이 없으면 기본값(0.70·자동·version 0)을 답한다. 테이블 없음은 503 + 안내(기존 라우트와 같은 문구 방식).
4. 엣지 `openfield/src/ofdf/settings_sync.py`(신규) — `upload.py` 의 틀을 따른다.
   - 환경변수 `OFDF_SETTINGS_URL` + 기존 `OFDF_DEVICE_KEY_FILE`. **없으면 완전히 비활성 — 기존 동작 100% 유지.**
   - 받은 값 재검증(0.70~0.95, bool) → `logs/remote_settings.json` 에 임시파일 경유로 저장 → 다음 주기부터 적용. 실패·타임아웃·범위 밖은 직전 저장값, 그것도 없으면 코드 기본값. 판단 주기를 막지 않게 타임아웃 짧게(`upload.TIMEOUT_SECONDS`).
5. 엣지 `openfield/src/ofdf/action/recommend.py` — `decide(..., force_advisory: bool = False)` 추가. **L2 루프 안의 `advisory = force_advisory or score < confidence_threshold` 한 줄**만. `hardware_actions`·`field_rule_actions`·`BLOCKING_RULES` 는 건드리지 않는다. 기본값이 기존 동작이다.
6. 엣지 `openfield/src/ofdf/cli.py` — `run_once` 에서 동기화 호출, `decide` 에 두 값 전달. `openfield/src/ofdf/upload.py` — 판단에 `"mode": decision.mode` 추가, `actions_from` 에 `risk_type` 추가. 서버 `app/api/field/_lib/judgements.ts` — `mode`(32자) 받아 저장. 구버전 서버·엣지 조합에서도 깨지지 않는다(서버는 모르는 키를 버리고, `mode` 는 없으면 null).
7. `openfield/deploy/ofdf.default.example` — `OFDF_SETTINGS_URL` 예시 한 줄. `openfield/README.md` §0·§6 에 화면 설정 절, `docs/plans/openfield-merge.md` 4-2 계약에 `mode` 추가 사실 한 줄(민준이 쓴다).
8. `components/agri/openfield/field-settings-view.tsx`(신규) + `app/(dashboard)/daumlabs/field/settings/page.tsx`
   - ① 바꿀 수 있는 것: 신뢰도 기준(슬라이더+숫자, 0.70~0.95) · 운영 모드(2택). 저장 전 확인 창에 "이전값 → 새값".
   - ② 적용 상태: "장비 적용됨(시각)" / "장비가 아직 가져가지 않음(저장 버전 n, 적용 버전 m)" / "장비가 설정 동기화를 쓰지 않음(적용 보고 없음)".
   - ③ 바꿀 수 없는 것(읽기 전용): L0·L1 규칙 목록과 수치, 설치 구동부(엣지 보고값), 판정 기준값·장치 배치는 어디서 바꾸는지 안내.
   - ④ 변경 이력 표: 언제 · 누가 · 무엇을 · 이전 → 새 · 버전.
   - 열람자는 ①이 비활성.

### 검수 (태양)
- `pytest`(openfield): `force_advisory=True` 여도 L0·L1 조치·거부 사유가 **한 글자도 안 바뀌는지**(기존 시나리오 85회 전건 재통과 포함), 기본 인자에서 기존 결과와 동일, 동기화 모듈의 범위 밖 값 거부·오프라인 유지·환경변수 없을 때 무동작(모의 서버, `test_upload` 방식).
- 라우트: 0.69·0.96·문자열·타 농장 tank·열람자 PUT → 거부. DB `CHECK` 가 라우트를 우회한 값도 막는지. 로그가 값이 바뀐 칸만, 정확한 이전값으로 남는지. 로그 UPDATE·DELETE 불가.
- 기기 키 없이/틀린 키로 device 라우트 401. 다른 베드의 설정이 섞이지 않는지.
- 보안: service_role 사용 범위, 본문으로 `tank_id`·`changed_by` 위조 시도.
- `npm run build`·lint, 새우·수경재배 diff 0, `app/api/sensors/data/route.ts`·`lib/thresholds.ts` diff 0.

## 5. 순서와 커밋

| 순서 | 커밋 | 왜 이 순서 | 사람 손 없이 동작 |
|---|---|---|---|
| 1 | **A 위험 사례 + CSV** | 읽기만, 마이그레이션·엣지 변경 없음. 공통 진입점(`field-links`)도 여기서 만든다 | 예 |
| 2 | **B 월간 리포트** | 읽기만, SQL 1개. 기한이 걸린 건이라 A 직후 | SQL 실행 뒤 |
| 3 | **C 화면 설정** | 쓰기 경로 + 엣지 제어 로직 + 현장 배포. 검수 비중이 가장 크다 | SQL 실행 + 엣지 배포 뒤 |

- 오늘 하나만 나갈 수 있다면 B 를 먼저 낸다(이때 `field-links.tsx` 는 B 가 만든다).
- 세 커밋은 서로의 파일을 고치지 않는다. 겹치는 곳은 `field-links.tsx`·`header.tsx`·`openfield.ts`·`lib/db.ts` 의 **줄 추가**뿐이다.
- 각 커밋 뒤 태양 검수 → 다음 커밋.

## 6. 사람 몫 (에이전트가 못 하는 것)

1. **11월 자료 확인 쿼리**(3장) 실행 — 결과가 리포트 발행 가능 여부를 정한다.
2. `supabase/migrations/field_report.sql` 실행(B), `supabase/migrations/field_settings.sql` 실행(C). 둘 다 재실행 안전.
3. 엣지(라즈베리파이)에 C 배포: 코드 갱신, `/etc/default/ofdf` 에 `OFDF_SETTINGS_URL` 추가, `ofdf-edge` 재시작. **배포 전에는 화면에서 저장해도 장비에 적용되지 않는다** — 화면이 "장비가 아직 가져가지 않음"으로 보인다.
4. 프로덕션 병합·배포(브랜치 `claude/agriculture-ec-device-ui-seovwl`).

## 7. 사용자에게 되물을 것

1. 리포트 행 왼쪽 열의 **"…차이"** 가 무엇의 차이인지(원문 전체). 적용↔비교구간이면 비교구간 자료를 서버로 올리는 일이 선행된다.
2. **"교정 이력"** 이 `calibrate_field.py` 현장 보정의 실행 이력인지, 센서 교정인지.
3. 설정을 바꿀 수 있는 사람 — 농장 소유자(이 설계) 인지, 관리자(`profiles.role`) 한정인지.
4. 신뢰도 기준 하한을 0.70 으로 묶는 것(자동 실행을 넓히는 변경은 화면에서 불가)에 동의하는지.
5. 전제 6 이 확인되면: 월간 "판단 건수·유효 제어명령"을 **판단 시각 단위**(서버)로 볼지 **5분 주기 단위**(엣지 저널)로 볼지 — 성과목표 "유효 제어명령 60회"의 세는 단위와 직결된다.
