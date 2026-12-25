# 아라온실 연동 상용화 설계 (A/S 포함)

상태: 설계 확정, 구현 중. 작성 2026-12-25.
선행 문서: `docs/plans/araon-integration.md`(1단계·실시간 연동), `integrations/araon/README.md`.

## 1. 목표와 범위

아라온실 ↔ Farm365 연동을 **사람이 지켜보지 않아도 돌고, 고장 나면 원격으로 원인을 알 수 있는** 수준으로 올린다.

| 구분 | 내용 |
|---|---|
| 넣는 것 | 브리지 상태 보고(하트비트)·원격 진단, 농가용 연동 상태 화면, A/S 요청(티켓)과 운영자 화면, 연동 끊김 알림, 측정값 중복 방지, 엣지 앱 설정 화면, 무인 운영 보강, 설치·A/S 문서 |
| 넣지 않는 것 | 아라온실 장치 제어(쓰기), 기기 키 해시 전환(전 장비 공통 변경이라 별도 과제), 이메일·메신저 발송, 원격 자동 업데이트 |
| 시험 한계 | 실제 아라온실 엣지 서버·운영 Supabase가 없다. 시험은 모의 브로커·모의 Farm365·임시 Postgres까지다. |

## 2. 구성

```
아라온실 엣지 서버                                   Farm365 (Next.js + Supabase)
┌───────────────────────────────┐                  ┌──────────────────────────────────────┐
│ ai.culiver.farm365 (엣지 앱)   │  측정값 1분마다   │ POST /api/sensors/data  (중복이면 기존 id) │
│  services/bridge  ────────────┼─────────────────→│ POST /api/sensors/heartbeat (5분마다)     │
│   └ storage/state/health.json │  X-Device-Key    │   └ integration_heartbeats             │
│  www/index.html (설정 화면)    │                  │ /farm365/integration  연동 상태(농가)     │
│   └ provider API (서비스)      │                  │ /farm365/support      A/S 요청(농가)     │
└───────────────────────────────┘                  │ /admin/support        A/S·연동 관제(운영자)│
                                                   │ cron integration-watch → 웹푸시          │
                                                   └──────────────────────────────────────┘
```

## 3. DB — `supabase/migrations/araon_service.sql`

멱등(여러 번 실행 가능). 쓰기는 모두 서버(service_role)만 한다. 규약은 `power_readings.sql`·`agri_forecast.sql`을 따른다(ENABLE RLS → DROP POLICY IF EXISTS → 주인 SELECT → `farm_viewers`가 있으면 열람자 SELECT → 쓰기 정책 없음, `NOTIFY pgrst`).

### 3.1 `integration_heartbeats` — 기기별 최신 상태 1줄

| 칸 | 형 | 설명 |
|---|---|---|
| device_id | uuid PK, FK sensor_devices ON DELETE CASCADE | |
| agent | text NOT NULL | `araon-bridge` 등(최대 40자) |
| version | text | `^\d{1,3}\.\d{1,3}\.\d{1,3}$` |
| reported_at | timestamptz NOT NULL DEFAULT now() | 서버가 받은 시각 |
| device_time | timestamptz | 장비가 적은 시각 |
| clock_skew_s | integer | device_time − 서버 시각(초) |
| started_at | timestamptz | 브리지 시작 시각 |
| outbox_pending | integer NOT NULL DEFAULT 0 | 못 보낸 줄 |
| outbox_oldest_at | timestamptz | 가장 오래 밀린 줄의 측정 시각 |
| rejected_count | integer NOT NULL DEFAULT 0 | 거절 누계(브리지 기준) |
| last_error | text | 최대 300자, 키·토큰 가림 |
| last_error_at | timestamptz | |
| last_sent_at | timestamptz | 마지막으로 저장에 성공한 시각 |
| config_ok | boolean NOT NULL DEFAULT true | 설정 오류로 멈춘 상태면 false |
| detail | jsonb NOT NULL DEFAULT '{}' | 소스 통계(시설 ID, 코드 수, stale·missing 등). 서버가 `sanitizeDiag`로 거른다 |

주인: 그 기기의 베드가 내 농장일 때 SELECT. 기기 키는 이 표에 없다.

### 3.2 `integration_events` — 연동 사건 기록(A/S 이력)

`id uuid PK`, `device_id uuid FK CASCADE`, `farm_id uuid FK CASCADE`, `kind text CHECK (kind IN ('offline','recovered','error','restart','config_error','clock_skew'))`, `detail text`(300자), `created_at timestamptz DEFAULT now()`. 인덱스 `(farm_id, created_at DESC)`, `(device_id, created_at DESC)`. 주인·열람자 SELECT.

### 3.3 `service_requests` — A/S 요청

| 칸 | 형 | 설명 |
|---|---|---|
| id | uuid PK | |
| ticket_no | bigint GENERATED ALWAYS AS IDENTITY UNIQUE | 사람이 부르는 번호 |
| farm_id | uuid NOT NULL FK farms CASCADE | |
| user_id | uuid NOT NULL FK auth.users | 낸 사람 |
| category | text CHECK IN ('connection','data','install','account','other') | |
| title | text NOT NULL (≤120자) | |
| body | text NOT NULL (≤4000자) | |
| contact | text (≤120자) | 회신 받을 연락처(선택) |
| status | text NOT NULL DEFAULT 'open' CHECK IN ('open','in_progress','waiting_user','resolved','closed') | |
| priority | text NOT NULL DEFAULT 'normal' CHECK IN ('low','normal','high','urgent') | 운영자가 정한다 |
| diagnostics | jsonb NOT NULL DEFAULT '{}' | 요청 시점 진단 스냅숏. **서버가 만든다**, 키·토큰 없음 |
| assignee | text | 운영자 표시명(≤60자) |
| created_at, updated_at | timestamptz | |
| first_response_at, resolved_at | timestamptz | 응대 시간 집계용 |

`service_request_messages`: `id`, `request_id FK CASCADE`, `author_id uuid`, `author_role text CHECK IN ('farmer','operator','system')`, `body text NOT NULL (≤4000)`, `internal boolean NOT NULL DEFAULT false`(운영자 내부 메모 — 농가에게 안 보임), `created_at`.

RLS: 농가는 `agri_owns_farm(farm_id)`인 요청과 그 요청의 `internal = false` 메시지만 SELECT. INSERT·UPDATE 정책 없음(모두 API 경유). `agri_owns_farm`이 없는 DB를 위해 같은 조건을 인라인 `EXISTS (SELECT 1 FROM farms f WHERE f.id = farm_id AND f.user_id = auth.uid())`로 쓴다. 이 기능은 농업 모드 전용이 아니므로 `agri_` 함수에 기대지 않는다.

### 3.4 측정값 중복 방지

```sql
-- 같은 기기·같은 시각 줄은 하나만. 수기·파일 가져오기(device_id NULL)는 건드리지 않는다.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wqr_device_recorded
  ON public.water_quality_readings (device_id, recorded_at) WHERE device_id IS NOT NULL;
```

- 인덱스 앞에 **기존 중복을 지우는 단계**가 있다. `(device_id, recorded_at)`이 같은 줄 중 `created_at`·`id`가 가장 앞선 한 줄만 남긴다. 파일 머리에 "먼저 건수를 세어 보라"는 확인 쿼리를 주석으로 둔다.
- **배포 순서: 앱(라우트) 먼저, SQL 나중.** 라우트가 23505를 처리하기 전에 인덱스가 걸리면 재전송이 500이 되어 브리지 뒷줄이 막힌다.
- `power_readings`·`irrigation_readings`는 이번 범위가 아니다(브리지가 보내지 않는다).

## 4. API 계약

공통: 기기 키 인증은 `lib/sensor-device.ts`의 `authenticateDevice(req, bucket)`로 모은다(헤더 → 레이트리밋 → service-role 확인 503 → `sensor_devices` 조회 → 401, 문구는 기존 `sensors/update` 그대로). 농가 API는 `lib/agri-api.ts`류의 기존 서버 인증 헬퍼와 `{ error, setup? }` 오류 모양을 따른다. 새 표가 없으면 **503 + `setup: true`**.

### 4.1 `POST /api/sensors/data` (변경)
insert가 23505(`uq_wqr_device_recorded`)로 막히면 같은 `(device_id, recorded_at)` 줄을 찾아 **`200 { success: true, reading_id: <기존 id>, tank_id, duplicate: true, alerts_triggered: 0, trend_alerts: 0 }`**. 알림 판정·`last_payload` 갱신은 하지 않는다. `last_seen_at`은 갱신한다.

### 4.2 `POST /api/sensors/heartbeat` (신규)
헤더 `X-Device-Key`. 레이트리밋 버킷 `hb:<key>` 12회/분. 본문(모두 선택, 모르는 키는 버림):

```json
{
  "agent": "araon-bridge", "version": "0.2.0",
  "device_time": "2026-12-25T03:00:00.000Z", "started_at": "…",
  "outbox": { "pending": 0, "oldest_at": null },
  "rejected": { "count": 0 },
  "sent": { "last_at": "…" },
  "last_error": { "at": "…", "message": "…" },
  "config_ok": true,
  "detail": { "facility": "W4.1", "codes": 6, "stale": 0, "missing": 2, "messages": 1200 }
}
```

응답 `200 { success: true, server_time, active, clock_skew_s }`. 표가 없으면 `last_seen_at`만 갱신하고 `{ success: true, stored: false }`. 서버는 문자열 길이를 자르고 `maskSecrets`로 가린 뒤 저장한다. `|clock_skew_s| > 120`이면 `integration_events(kind='clock_skew')`를 하루 한 번만 남긴다. `started_at`이 바뀌면 `restart` 사건을 남긴다.

### 4.3 `GET /api/agri/integration?farm_id=`
농장 주인·열람자. 응답:

```json
{ "farm_id": "…", "generated_at": "…",
  "summary": { "total": 3, "ok": 2, "delayed": 0, "offline": 1, "never": 0 },
  "devices": [ { "device_id": "…", "device_name": "…", "tank_id": "…", "tank_name": "베드 1",
      "state": "ok|delayed|offline|never|inactive", "last_seen_at": "…", "last_reading_at": "…",
      "readings_24h": 1380, "expected_24h": 1440,
      "heartbeat": { "agent": "…", "version": "…", "reported_at": "…", "outbox_pending": 0,
                     "rejected_count": 0, "last_error": null, "last_error_at": null,
                     "clock_skew_s": 2, "config_ok": true } | null } ],
  "events": [ { "kind": "offline", "device_name": "…", "detail": "…", "created_at": "…" } ] }
```

상태 판정은 `lib/integration-status.ts`의 순수 함수로 한다(시험 대상).
- `never`: 수신 기록 없음 / `inactive`: 기기 꺼 둠
- `ok`: 마지막 수신 ≤ 5분(기존 `OFFLINE_AFTER_MS` 공용 상수로 옮겨 쓴다)
- `delayed`: 5분 < 마지막 수신 ≤ 30분
- `offline`: 30분 초과
- 하트비트가 있고 `outbox_pending > 0` 또는 `config_ok = false` 또는 `|clock_skew_s| > 120`이면 상태와 별개로 `warnings: string[]`에 사유 코드(`backlog`, `config_error`, `clock_skew`, `rejected`)를 싣는다.

### 4.4 A/S 요청 — 농가
- `GET /api/agri/support?farm_id=` → `{ requests: [ {id, ticket_no, category, title, status, created_at, updated_at, unread} ] }`
- `POST /api/agri/support` `{ farm_id, category, title, body, contact?, attach_diagnostics: true }` → 서버가 4.3과 같은 자료로 `diagnostics`를 만들어 넣는다(기기 키·`last_payload` 제외). 열려 있는 요청은 농장당 10건까지. 생성 시 운영자에게 웹푸시. 응답 `201 { id, ticket_no }`.
- `GET /api/agri/support/[id]` → 요청 + `internal = false` 메시지.
- `POST /api/agri/support/[id]/messages` `{ body }` → 농가 답글. 상태가 `waiting_user`면 `in_progress`로.
- `PATCH /api/agri/support/[id]` `{ action: 'close' | 'reopen' }` — 농가는 닫기와 (닫은 지 14일 안의) 다시 열기만.

### 4.5 A/S·연동 관제 — 운영자
인가: 기존 `/api/admin/diag`의 admin 판정을 `lib/admin-auth.ts`(없으면 신설)의 `requireAdmin()`으로 모아 쓴다.
- `GET /api/admin/support?status=&q=` 전체 요청 목록(농장명·요청자 마스킹 이메일·경과 시간).
- `GET /api/admin/support/[id]` 요청·모든 메시지·진단 스냅숏·그 농장의 **현재** 연동 상태.
- `PATCH /api/admin/support/[id]` `{ status?, priority?, assignee? }`, `POST …/messages` `{ body, internal? }`. 첫 운영자 공개 답글에 `first_response_at`, `resolved`로 바뀔 때 `resolved_at`. 공개 답글은 농가에게 웹푸시.
- `GET /api/admin/integration` 모든 농장의 브리지 상태(4.3 요약을 농장별로).

### 4.6 `GET /api/agri/jobs/integration-watch` (cron)
`CRON_SECRET` 규약(기존 jobs와 같다). 하트비트가 있는(=브리지로 붙은) 기기 중 30분 넘게 수신이 없는 것을 찾아, 마지막 사건이 `offline`이 아니면 `offline` 사건을 남기고 농장 주인에게 웹푸시(운영자에게도). 다시 수신되면 `recovered`. Vercel cron은 요금제에 따라 하루 1회일 수 있으므로 **화면 판정은 조회 시점에 계산**하고, cron은 알림 보조다. NAS 작업 스케줄러에서는 15분마다 부르도록 문서에 적는다.

## 5. 브리지(`integrations/araon`) 보강 — 버전 0.2.0

| 항목 | 내용 |
|---|---|
| 버전 | `lib/version.js` 한 곳. manifest·package와 맞는지 시험으로 확인 |
| 상태 모음 | `lib/health.js` — 시작 시각, outbox 대기·가장 오래된 줄, 거절 누계, 마지막 성공·오류, 샘플러 통계, 설정 요약(키 값 없음). `storage/state/health.json`에 1분마다 원자적으로 쓴다 |
| 하트비트 | 5분마다 기기 키별로 `POST /api/sensors/heartbeat`. 실패해도 전송을 막지 않는다 |
| 키 오류 | 401·403은 **거절로 버리지 않고** outbox에 둔 채 그 키만 쉰다(지수 백오프 최대 30분). 키를 고치면 이어 보낸다 |
| 재시도 | 통신 오류·5xx는 키별 지수 백오프(5초→최대 10분, 성공하면 초기화) |
| 중복 응답 | `duplicate: true`는 성공으로 친다 |
| 크기 상한 | outbox 최대 7일 또는 20만 줄(넘으면 가장 오래된 것부터 버리고 `dropped` 누계), `rejected.jsonl` 5MB에서 `.1`로 한 번 돌림, `sent.txt`는 실행 중에도 하루 한 번 정리 |
| 설정 오류 | `onStart`에서 설정이 틀려도 서비스는 떠서 `config_ok: false` 상태를 provider·health.json으로 알린다. 설정을 고치면 재시작 없이 다시 읽는다 |
| 시계 | 하트비트 응답의 `clock_skew_s`가 ±120초를 넘으면 로그와 상태에 경고 |

### 5.1 엣지 앱 설정 화면 (`edge-app/www/`, provider API)

아라온실 2.2.0 규격: 페이지는 `app.ajax`로 `/service/ai.culiver.farm365/bridge/api/<경로>`를 부른다. manifest에 `ag.webapp.service.ACCESS`, 서비스 `api` 선언(`callers: ["ai.culiver.farm365"]`)을 둔다.

| API | 내용 |
|---|---|
| `GET status` | health.json 내용(키 없음) |
| `GET config` | mapping(키 값 없음, 키가 들어 있는지 여부만) |
| `PUT config` | mapping 검사 후 `storage/mapping.json`에 원자적 저장, 브리지 다시 읽기 |
| `PUT keys` | `{ FARM365_KEY_X: "…" }` 저장. **읽어 주는 API는 없다**(쓰기 전용) |
| `POST test` | 키별로 Farm365 `GET /api/sensors/data`를 불러 어느 농장·베드에 붙었는지(마스킹된 계정) 돌려준다 |
| `GET diagnostics` | A/S용 진단 묶음(JSON): 버전, 상태, 설정(키 없음), 최근 거절 사유 집계, 최근 로그 200줄(키 가림) |

화면: ① 연결 상태 요약 ② Farm365 주소 ③ 장치↔기기 키(입력 전용, 저장 뒤 `●●●●`) ④ 시설코드 매핑 표(시설 ID·코드·장치·항목·배율) ⑤ 연결 시험 ⑥ 진단 묶음 내려받기. `ag.webapp.storage.ACCESS`는 **선언하지 않는다**(페이지가 keys.json을 읽지 못하게).

## 6. 화면

UI 상세는 `docs/plans/araon-commercial-ui.md`(수아).

| 화면 | 경로 | 요지 |
|---|---|---|
| 연동 상태(농가) | `/farm365/integration` | 요약 띠(정상·지연·끊김), 베드별 카드(마지막 수신, 24시간 수신율, 밀린 줄, 경고), 최근 사건, "A/S 요청" 단추(진단 자동 첨부) |
| A/S 요청(농가) | `/farm365/support`, `/farm365/support/[id]` | 요청 목록·새 요청·대화. 상태 배지, 4개 언어 |
| A/S·연동 관제(운영자) | `/admin/support`, `/admin/support/[id]`, `/admin/integration` | 목록 필터, 상태·우선순위·담당 변경, 내부 메모, 진단 스냅숏과 현재 상태 나란히 보기. 한국어 |

`lib/agri-route.ts`의 `AGRI_ROUTES`와 `AGRI_ONLY_ROUTES` 둘 다에 새 경로를 넣는다. 농업 테스트 계정용 목 자료를 둔다.

## 7. 보안

- 기기 키는 응답·진단·티켓·로그 어디에도 넣지 않는다. 서버 select는 칸을 명시한다(`api_key`, `last_payload` 제외). 문자열은 `maskSecrets`를 거친다.
- 진단·티켓 첨부는 쓰기 정책 없는 표에 둔다(농가가 고칠 수 없게).
- 농가 API는 농장 소유를, 운영자 API는 admin을 라우트 안에서 확인한다(`/api/*`는 미들웨어 보호 밖).
- 입력 길이·열거값은 서버에서 검사한다. 본문은 텍스트로만 그린다(HTML 금지).
- 엣지 앱 provider는 앱 키를 아는 호출자면 부를 수 있으므로 키를 돌려주는 API를 두지 않는다.

## 8. 시험 계획

| 층 | 방법 |
|---|---|
| 순수 로직 | vitest `tests/agri/integration-status.test.ts`, `support.test.ts`(상태 판정, 진단 가림, 입력 검사, 상태 전이) |
| 브리지 | `node --test` — 백오프, 401 보류, 상한, 하트비트, 설정 오류 상태, provider 처리기 |
| DB | 임시 Postgres에 마이그레이션 두 번 적용 + RLS(다른 농장 요청·내부 메모가 안 보임, 농가가 쓰지 못함, 중복 정리·유일 인덱스) |
| API·화면 | 모의 Supabase + 빌드한 앱에 Playwright: 연동 상태, 요청 생성→운영자 답글→농가 확인, 휴대폰 폭 |
| 엣지 앱 | 시험 브로커 + 모의 Farm365로 묶음(.tar) 실행: 측정값·하트비트 도착, 키 오류 보류 후 회복 |
| 정적 | `tsc`, `eslint`, `next build` |

## 9. 사람이 할 일

1. 앱 배포(라우트가 먼저).
2. Supabase SQL Editor에서 `araon_service.sql` 실행. 실행 전 중복 건수 확인 쿼리를 본다.
3. cron(또는 NAS 작업 스케줄러)에 `integration-watch` 등록, `CRON_SECRET` 확인.
4. 운영자 계정에서 웹푸시 허용(티켓·끊김 알림을 받으려면).
5. 엣지 서버와 같은 CPU에서 엣지 앱을 묶어 설치하고 설정 화면에서 주소·키·시설코드를 넣는다.
6. 실제 엣지 서버에서 하루 병행 시험.

## 10. 남는 위험

- 실제 엣지 서버·브로커 인증·ARM64 미검증.
- 운영자 알림이 웹푸시 하나뿐이다. 운영자가 알림을 허용하지 않으면 아무에게도 가지 않는다 → 운영자 화면의 미처리 건수 표시로 보완하고, 이메일 발송은 다음 과제로 둔다.
- 레이트리밋이 인스턴스 메모리 기반이다(기존 한계 그대로).
- 기기 키 평문 저장(기존 한계 그대로).
- 상업적 이용: 카페 145번(기술이전 절차) 본문을 확인하지 못했다.
