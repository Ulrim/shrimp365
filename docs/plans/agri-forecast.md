# Farm365 수요 예측 — 작업 요약

> 요청서: 「Farm365(다움랩스) 수요예측 기능 개발 요청서」(2026-12-01).
> 대상: 농업 모드(`/farm365/*`). 새우 화면·데이터에는 손대지 않았다.
> 요청서의 `/daumlabs/*` 는 main 에서 `/farm365/*` 로 바뀐 뒤라(#90) 그 주소를 쓴다.

## 1. 사람에게 확인한 답 (요청서 1장)

| # | 질문 | 답(2026-12-01) | 반영 |
|---|---|---|---|
| 1 | 예측 대상 품목 | 키트와 작물 **둘 다** | `agri_products.kind` = `kit` · `crop` |
| 2 | 과거 발주 데이터 | **없음 — 지금부터 입력** | 8주가 쌓일 때까지 화면은 "데이터 부족 — 참고 지표만 표시". 정확도는 그 뒤부터 말할 수 있다 |
| 3 | 채널·주기 | **주 단위로 충분** | 예측 단위 주(월요일 시작), 구간 4주 |
| 4 | 예측으로 내릴 결정 | **둘 다** | 키트 → 생산·재고 수량, 작물 → 다음 작기 정식 물량(부족·과잉) |
| 5 | 외부 API 키 | **가능하면 발급하지 않고 진행** | 아래 3장 |

## 2. 추가한 것

| 구분 | 위치 |
|---|---|
| DB | `supabase/migrations/agri_forecast.sql` (사람이 SQL Editor 에서 실행, 재실행 안전) |
| 예측 엔진 | `lib/agri-forecast/` — `weeks` `models` `engine` `supply` `advisor` `config` `types` (순수 TypeScript, 외부 의존성 없음) |
| 서버 | `lib/agri-forecast-server.ts`(자료 읽기·실행·저장), `lib/agri-forecast-collect.ts`(수집기), `lib/agri-orders.ts`(발주·CSV 검사) |
| API | `app/api/agri/{products, orders, orders/import, indicators/import, forecast, forecast/run, jobs/collect-external, jobs/run-forecast}` |
| 화면 | `/farm365/forecast`, `/farm365/record/orders`, `/farm365/home` 의 "다음 주 예상 수요" 카드, 메뉴(사이드바·하단·검색·헤더) |
| AI 어드바이저 | 컨텍스트에 `[수요 예측]` 블록, 수요 질문의 규칙 기반 답(`lib/agri-forecast/advisor.ts`). 새우 화면 `/ai-advisor` 와 스마트팜 화면 `/farm365/ai-advisor`(mode=agriculture) 둘 다 붙인다 |
| 검증 | `npm run agri:verify-forecast`(엔진·입력 검사·수집기 해석·어드바이저), `npm run agri:verify-rls`(임시 Postgres 로 권한) |

### 테이블

| 테이블 | 내용 | 권한 |
|---|---|---|
| `agri_products` | 품목(이름·종류·단위·검색 키워드·베드당 수확량·재배 주기) | 소유자 읽기·쓰기, 열람자 읽기 |
| `agri_product_beds` | 품목을 기르는 베드(같은 농장 베드만) | 〃 |
| `agri_orders` | 발주(수동·CSV, 주문번호가 있으면 중복 금지) | 〃 |
| `agri_indicator_points` | 품목별로 올린 가격·거래물량·검색 관심도 | 〃 |
| `agri_forecast_runs` / `agri_forecasts` | 예측 실행(모델·정확도·후보 점수)과 주별 결과·요인 | 〃 |
| `ext_calendar` · `ext_weather_daily` | 공휴일 · 날씨(배치가 채움) | 로그인 사용자 읽기, 서비스 롤 쓰기 |
| `ext_market_daily` · `ext_search_trend` | 가격·검색 API 자리(키 발급 전까지 빈 표) | 〃 |
| `ext_collect_log` | 수집 실행 기록(성공·실패) | 〃 |

요청서의 표에서 바꾼 것: 품목·베드 연결 표와 품목별 지표 표를 더했다. 베드(`tanks`)에 칸을
더하지 않으려고(새우 테이블 무변경) 연결을 따로 두었고, 키 없이 가격·검색을 쓰려면 농가가
올린 값을 농장 권한으로 담을 곳이 필요했다(`ext_*` 는 공용이라 농가가 쓸 수 없다).

## 3. 외부 자료 — 키 없이

| 자료 | 어떻게 | 확인한 명세 |
|---|---|---|
| 공휴일·명절 | **Nager.Date** `GET https://date.nager.at/api/v3/PublicHolidays/{year}/KR` — 키 없음. 매일 배치가 작년·올해·내년을 받는다 | 2026-12-01 실제 응답으로 확인(`scripts/agri/fixtures/nager-2026-KR.json`): `[{date, localName, name, types…}]`, 설날·추석 사흘과 대체공휴일이 날짜별로 온다 |
| 날씨 | **Open-Meteo** 과거 `archive-api.open-meteo.com/v1/archive`, 최근·예보 `api.open-meteo.com/v1/forecast`(`past_days`, `forecast_days=16`), `daily=temperature_2m_mean,temperature_2m_min,temperature_2m_max,precipitation_sum`, `timezone=Asia/Seoul`. 농장 좌표 0.1도 단위 | 2026-12-01 실제 응답으로 확인(`scripts/agri/fixtures/open-meteo-archive.json`) |
| 도매가격·거래물량 | **품목별 CSV 올리기**(날짜·값 두 열). KAMIS 누리집에서 내려받은 표를 쓴다 | KAMIS·aT API 는 인증키가 필요하다. 키를 받으면 `ext_market_daily` 에 넣는 수집기를 더하면 엔진은 그대로 쓴다(품목의 `external_item_code`) |
| 검색 관심도 | **품목별 CSV 올리기**(0~100). 네이버 데이터랩 웹 결과를 내려받아 쓴다 | 데이터랩 API 는 Client ID·Secret 이 필요하다(`ext_search_trend` 자리만 있다) |

> **Open-Meteo 무료 API 는 비상업용이다**(약관 2026-12-01 확인: "You may only use the free API services
> for non-commercial purposes", 하루 1만 회 미만). Farm365 를 유료 서비스로 운영하면 Open-Meteo
> 유료 요금제(키)로 바꾸거나 기상청 단기예보(공공데이터포털 키)로 옮겨야 한다. 저장소의 기존
> `/api/weather` 도 같은 무료 API 를 쓴다.

외부 수집이 실패해도 예측과 화면은 돈다 — 마지막으로 받은 값을 쓰고, 화면에 마지막 수집 시각과
실패를 보여 준다(`ext_collect_log`).

## 4. 예측 엔진

| 발주 이력 | 후보 모델 | 화면 |
|---|---|---|
| 8주 미만 | 없음 — 숫자를 내지 않는다. 최근 4주 평균과 참고 지표만 | 데이터 부족 — 참고 지표만 표시 |
| 8~25주 | 기준선(직전 4주 평균) · 단순 지수평활 · 감쇠 추세 지수평활 | 기초 예측 |
| 26주 이상 | 위 + 외부 변수 릿지 회귀, 104주부터 계절 지수평활(52주) | 예측(정확도 표시) |

- **롤링 백테스트.** 모든 후보를 같은 시점들에서, 그 시점까지의 발주와 그 시점에 알 수 있던 외부
  지표만으로 4주를 예측해 맞춘다(`knownExternal` — 예측 시점부터는 달력만 남긴다). 미래 발주·가격을
  바꿔도 과거 시점 예측이 같은지 시험으로 묶었다.
- **선택.** MAE 가 가장 낮은 후보. 기준선보다 낮지 않으면 기준선을 쓰고 화면에 그렇게 적는다.
  MAPE 는 실제값 0 인 주를 빼고 잰다.
- **예측 구간.** 백테스트 잔차의 10·90% 분위수(80% 구간). 잔차가 5개 미만이면 구간을 내지 않는다.
- **요인.** 모델이 실제로 쓴 요인 상위 3개(`basis: model`)와, 모델 입력이 아닌 참고 지표(다가오는
  명절, 도매가격·검색 관심도 4주 변화, `basis: reference`)를 구분해 적는다.
- **릿지 입력.** 지난 1·2·4주 발주량, 4주 평균, 연중 주기, 그 주의 공휴일, 직전 주의 도매가격·
  거래물량 변화율·평균기온·강수일수·검색 관심도와 변화율. 학습 구간에 값이 모자란 열은 뺀다.
- **공급 과부족.** 품목에 연결한 베드의 수확 예정일(없으면 정식일 + 재배 주기) × 베드당 수확량.
  최근 7일 미해결 센서 알림이 있는 베드는 "수확 지연 위험"으로 표시만 하고 수량을 깎지 않는다.
  키트는 공급을 계산하지 않고 예측 수요만큼 생산·재고를 권한다.
- **LLM 은 숫자를 만들지 않는다.** 어드바이저는 계산된 블록의 줄을 옮기거나 인용만 한다.

설정값은 `lib/agri-forecast/config.ts` 에 모았다(4주, 8·26주, 80% 구간 등).

## 5. 배치

| 경로 | 주기(vercel.json, UTC) | 한국 시각 | 하는 일 |
|---|---|---|---|
| `/api/agri/jobs/collect-external` | `10 18 * * *` | 매일 03:10 | 공휴일, 품목이 있는 농업 농장 좌표의 날씨(처음엔 2년치) |
| `/api/agri/jobs/run-forecast` | `40 18 * * 0` | 월요일 03:40 | 농업 농장의 활성 품목 예측 |

- 인증은 MRV 배치와 같은 `CRON_SECRET`(`Authorization: Bearer …`). 요청서의 `FORECAST_CRON_SECRET`
  은 따로 두지 않았다 — Vercel Cron 은 `CRON_SECRET` 하나만 붙여 보낸다.
- 배치를 기다리지 않아도 된다: 발주를 입력·수정·삭제하거나 지표를 올리면 그 품목을 바로 다시
  계산하고, 화면을 열 때 저장본이 낡았으면(그 뒤 발주가 들어왔거나 주가 바뀜) 새로 계산한다.
- **NAS(Docker) 배포**에는 Vercel Cron 이 없다. Synology DSM → 제어판 → 작업 스케줄러에 사용자 정의
  스크립트로 같은 시각에 아래를 건다(`NAS-DEPLOY.md` "Farm365 수요 예측 배치").

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/agri/jobs/collect-external
```

## 6. 환경변수

| 이름 | 필요 | 비고 |
|---|---|---|
| `CRON_SECRET` | 배치를 돌리려면 | 이미 MRV 배치가 쓰는 값 |
| `SUPABASE_SERVICE_ROLE_KEY` | 배치를 돌리려면 | 이미 있는 값 |
| `DATA_GO_KR_SERVICE_KEY`, `NAVER_DATALAB_CLIENT_ID`, `NAVER_DATALAB_CLIENT_SECRET` | **지금은 필요 없음** | 키를 발급하면 가격·검색 수집기를 더할 때 쓴다 |

## 7. 사람이 할 일

1. Supabase SQL Editor 에서 `supabase/migrations/agri_forecast.sql` 실행.
2. 배포 후 `CRON_SECRET` 으로 `/api/agri/jobs/collect-external` 을 한 번 불러 공휴일·날씨를 채운다
   (농장에 좌표가 있어야 날씨를 받는다 — 농장·기기 관리에서 위치를 정한다).
3. `/farm365/forecast` 에서 품목을 만들고(작물이면 베드·베드당 수확량·재배 주기), `/farm365/record/orders`
   에서 발주를 쌓는다. 8주부터 예측 수치가 나온다.
4. 상업 운영이면 날씨 출처(Open-Meteo 비상업 약관)를 정한다.

## 8. 검증한 것과 못 한 것

- 엔진·입력 검사·수집기 응답 해석·어드바이저: `npm run agri:verify-forecast`.
- 권한: `npm run agri:verify-rls` — 임시 Postgres 에 마이그레이션을 두 번 적용하고, 다른 농장의
  발주·예측·베드 연결이 보이지 않음, 남의 농장에 쓸 수 없음, 열람자는 읽기만, 공용 자료는 쓸 수 없음을
  확인(17개 항목). 실제 Supabase 에서는 돌리지 않았다.
- 외부 API 는 이 세션에서 실제로 불러 응답 형식을 확인했다. 운영 배포에서의 배치 실행은 확인하지 못했다.
- 실제 발주 자료가 없어 **정확도는 아직 말할 수 없다.** 엔진은 합성 자료로만 시험했다.
