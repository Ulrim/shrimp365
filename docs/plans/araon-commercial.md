# 아라온실 연동 상용화 설계 (A/S 포함)

상태: 구현됨(브리지 0.3.1 — 버전은 `integrations/araon/lib/version.js`). 3~5장은 점검 뒤 고친 구현에 맞춰 2026-12-25에 다시 적었고, 3차 점검 수정(4.6, 4.7, 5장)을 같은 날 더했다. 운영 절차는 `docs/araon-설치-설명서.md`, `docs/araon-AS-대응-절차서.md`, `docs/araon-출시-점검표.md`.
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
| started_at | timestamptz | 브리지 시작 시각(장비 시계) |
| first_reported_at | timestamptz NOT NULL DEFAULT now() | 연동기가 **처음** 신호를 보낸 때(서버 시각). 서버는 이 칸을 보내지 않으므로 덮어써도 그대로 남는다. "값이 한 번도 안 옴" 알림의 기준(4.6) |
| outbox_pending | integer NOT NULL DEFAULT 0 | 못 보낸 줄 |
| outbox_oldest_at | timestamptz | 가장 오래 밀린 줄의 측정 시각 |
| rejected_count | integer NOT NULL DEFAULT 0 | 거절 누계(브리지 기준) |
| last_error | text | 최대 300자, 키·토큰 가림 |
| last_error_at | timestamptz | |
| last_sent_at | timestamptz | 마지막으로 저장에 성공한 시각 |
| config_ok | boolean NOT NULL DEFAULT true | 설정 오류로 멈춘 상태면 false |
| detail | jsonb NOT NULL DEFAULT '{}' | 소스 통계(시설 ID, 코드 수, stale·missing, `interval_s` 전송 주기 등). 서버가 `sanitizeDetail`로 거른다(숫자·불리언·짧은 문자열, 24칸) |

주인: 그 기기의 베드가 내 농장일 때 SELECT. 기기 키는 이 표에 없다. **`reported_at`이 "연동기가 살아 있다"의 유일한 근거다**(15분 안이면 살아 있음). `sensor_devices.last_seen_at`은 측정값이 도착한 시각이고 `/api/sensors/data`만 쓴다.

### 3.2 `integration_events` — 연동 사건 기록(A/S 이력)

`id uuid PK`, `device_id uuid FK CASCADE`, `farm_id uuid FK CASCADE`, `kind text CHECK (kind IN ('offline','recovered','error','restart','config_error','clock_skew'))`, `detail text`(300자), `created_at timestamptz DEFAULT now()`. 인덱스 `(farm_id, created_at DESC)`, `(device_id, created_at DESC)`. 주인·열람자 SELECT.

`dedupe_key text`(≤120자)와 유일 부분 인덱스 `uq_integration_events_dedupe (device_id, dedupe_key) WHERE dedupe_key IS NOT NULL` — 같은 사건은 한 줄만 남는다. 키: `restart`·`config_error`는 15분 칸 번호, `clock_skew`는 날짜(UTC), `offline`은 마지막 수신 시각(없으면 `never`), `recovered`는 앞선 `offline` 사건의 시각. 겹쳐 돈 감시 배치 중 줄을 새로 남긴 쪽만 푸시한다.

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
| closed_at | timestamptz | `resolved`·`closed`로 들어간 시각. 트리거가 채우고(둘 사이를 오가도 처음 값 유지) 다시 열면 비운다. 다시 열기 14일의 기준 |
| farmer_seen_at | timestamptz | 농가가 상세를 마지막으로 연 시각('새 답변' 표시). 이 칸만 바뀌면 `updated_at`은 그대로 |

`service_request_messages`: `id`, `request_id FK CASCADE`, `author_id uuid`, `author_role text CHECK IN ('farmer','operator','system')`, `body text NOT NULL (≤4000)`, `internal boolean NOT NULL DEFAULT false`(운영자 내부 메모 — 농가에게 안 보임), `created_at`. `author_role = 'system'` 글의 본문은 문장이 아니라 **코드**다: `status:<from>:<to>`, `farmer_closed`, `farmer_reopened`(`lib/support.ts` `parseSystemMessage`). 화면이 보는 사람의 언어로 푼다. 코드가 아닌 옛 글은 그대로 보인다.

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

공통: 기기 키 인증은 `lib/sensor-device.ts`의 `authenticateDevice(req, bucket)`로 모은다(헤더 → 레이트리밋 → service-role 확인 503 → `sensor_devices` 조회 → 401, 문구는 기존 `sensors/update` 그대로). 농가 API는 `lib/agri-api.ts`류의 기존 서버 인증 헬퍼와 `{ error, setup? }` 오류 모양을 따른다. 새 표가 없으면 **503 + `setup: true`**. A/S 라우트의 오류는 모두 `{ error, code }`이고 화면은 `code`로 문구를 고른다(코드 목록: `lib/support.ts` `SUPPORT_ERROR_TEXT`와 상태별 `unauthorized`·`forbidden`·`not_found`·`bad_request`·`unavailable`·`setup`·`server_error`·`too_large`).

### 4.1 `POST /api/sensors/data` (변경)
- **측정 시각**: `recorded_at`이 서버 시각보다 5분 안쪽으로 앞서면 보낸 그대로 저장한다(재전송이 중복으로 걸리게). 5분을 넘게 앞서면 서버 시각으로 바꾼다. 응답에 `recorded_at`(저장한 시각)과 `recorded_at_adjusted`(바꿨는지)를 싣는다. 바꾼 줄은 재전송해도 중복으로 걸리지 않는다.
- **중복**: insert가 23505(`uq_wqr_device_recorded`)로 막히면 같은 `(device_id, recorded_at)` 줄을 찾아 `200 { success: true, reading_id: <기존 id>, duplicate: true, … }`로 답하고, **뒷일(알림 판정, 수조 상태, 전력·관수 줄)을 다시 한다** — 첫 요청이 저장만 하고 죽었을 수 있어서다. 전력·관수 줄은 이미 있으면 건너뛴다. 그래서 중복 응답에도 `alerts_triggered`가 0이 아닐 수 있다. 이미 저장된 줄의 값은 바꾸지 않는다(같은 시각에 뒤늦게 온 다른 항목은 합쳐지지 않는다).
- `sensor_devices.last_seen_at`은 이 라우트만 갱신한다. 꺼 둔 기기의 키는 401.
- **"지금 값"인가**(경보 열고 닫기·수조 상태·마지막 수신값을 이 줄로 정할지): 15분 안의 값이고 같은 기기의 "더 새 줄"이 없을 때. "더 새 줄"은 서버 시각으로 가린다(`supersedeWindow`) — 측정 시각이 서버 시각 ±2분 안인 줄은 **서버 시각 + 1분보다 뒤에 찍힌 줄을 보지 않는다.** 5분까지 앞선 시각을 그대로 저장하므로, 시계가 잠깐 앞섰다가 바로잡힌 장비의 미래 줄 하나가 그 시각이 지날 때까지 방금 잰 값을 모두 "옛 값"으로 만들던 것을 막는다. 2분보다 오래된 밀린 값은 예전대로 더 새 줄이 하나라도 있으면 저장만 한다. 남는 틈: 시계가 **꾸준히** 1분 넘게 앞선 장비가 지금 값 바로 뒤에 2분 안쪽의 밀린 값을 보내면 그 한두 줄은 지금 값으로 처리된다(시계 경고 `clock_skew`는 120초부터 뜬다).

### 4.2 `POST /api/sensors/heartbeat` (신규)
헤더 `X-Device-Key`. 레이트리밋 버킷 `hb:<key>` 12회/분. 본문 16KB까지(모두 선택, 모르는 키는 버림):

```json
{
  "agent": "araon-bridge", "version": "0.3.1",
  "device_time": "2026-12-25T03:00:00.000Z", "started_at": "…",
  "outbox": { "pending": 0, "oldest_at": null },
  "rejected": { "count": 0 },
  "sent": { "last_at": "…" },
  "last_error": { "at": "…", "message": "…" },
  "config_ok": true,
  "detail": { "facility": "W4.1", "codes": 6, "stale": 0, "missing": 2, "messages": 1200, "dropped": 0, "interval_s": 60 }
}
```

- 응답 `200 { success: true, server_time, active, clock_skew_s }`. 표가 없으면 `stored: false`를 더한다.
- **`sensor_devices.last_seen_at`을 건드리지 않는다.** 하트비트만 오고 값이 안 오는 연동기가 "정상"으로 보이지 않게 하기 위해서다.
- **꺼 둔 기기**의 키: `200 { success: true, active: false, stored: false, … }`이고 아무것도 쓰지 않는다. 브리지는 설정 화면의 키 줄에 "Farm365 에서 꺼 둔 기기"로 표시한다.
- `detail.interval_s`(초)는 시설 상태를 분 시계로 뽑아 보내는 기기만 싣는다. 서버가 24시간 수신율의 분모와 느린 장비의 끊김 기준에 쓴다.
- 문자열은 가린 뒤(`maskSecrets`) 자른다. 자를 때 이모지 반쪽(짝 잃은 대리 문자)을 남기지 않는다(`truncateText`).
- 사건: `started_at`이 바뀌면 `restart`, `config_ok`가 false로 바뀌면 `config_error` — 기기마다 15분에 한 번. `|clock_skew_s| > 120`이면 `clock_skew` — 하루 한 번.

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

`devices[]`에는 위 칸 말고 `interval_s`, `interval_source`(`reported`=브리지가 알림, `observed`=받은 값 30건의 간격 중앙값), `bridge_alive`(하트비트 15분 안이면 true, 하트비트가 없는 장비는 null), `warnings`가 있다. `heartbeat`에는 `started_at`, `outbox_oldest_at`, `last_sent_at`, `detail`도 실린다. 줄 수 상한(PostgREST max-rows)에 잘리지 않게 `selectAll`이 쪽을 넘겨 끝까지 읽는다.

상태 판정은 `lib/integration-status.ts`의 순수 함수로 한다(시험 대상). **상태는 측정값이 도착한 시각(`last_seen_at`)으로만 정한다.**
- `never`: 수신 기록 없음 / `inactive`: 기기 꺼 둠
- `ok`: 마지막 수신 ≤ 5분 / `delayed`: ≤ 30분 / `offline`: 30분 초과
- 주기를 아는 느린 장비는 기준을 늘린다: 정상 = max(5분, 주기×2.5), 끊김 = max(30분, 주기×6).
- `expected_24h`: 주기를 알 때만 `min(24시간, 첫 수신 이후) ÷ 주기`. **0이면 모른다** — 화면은 수신율을 숨긴다(주기를 모르거나, 그 기간이 주기 세 번에 못 미칠 때). 화면은 100%를 넘겨 그리지 않는다.
- `warnings`(상태와 별개, 하트비트가 있을 때만): `no_data`(연동기는 살아 있는데 상태가 `offline`·`never`), `backlog`(`outbox_pending > 0`), `config_error`, `clock_skew`(±120초 초과), `rejected`(`rejected_count > 0`).

### 4.4 A/S 요청 — 농가
- `GET /api/agri/support?farm_id=` → `{ requests: [ {id, ticket_no, category, title, status, created_at, updated_at, unread} ] }`. `unread`는 읽음 상태다: 운영자의 공개 답글이 `farmer_seen_at`보다 새롭고 그 뒤 농가가 글을 쓰지 않았을 때만 true.
- `POST /api/agri/support` `{ farm_id, category, title, body, contact?, attach_diagnostics: true }` → 서버가 4.3과 같은 자료로 `diagnostics`를 만들어 넣는다(기기 키·`last_payload` 제외). 응답 `201 { id, ticket_no }`. 생성 시 운영자에게 웹푸시.
- `GET /api/agri/support/[id]` → 요청 + `internal = false` 메시지. 열면 `farmer_seen_at`을 찍는다. `request`는 허용 목록으로만 내보낸다: `id, ticket_no, farm_id, category, title, body, contact, status, diagnostics, created_at, updated_at, resolved_at, closed_at, can_reopen`. **담당자·우선순위·첫 응답 시각·요청자 id는 주지 않는다.**
- `POST /api/agri/support/[id]/messages` `{ body }` → 농가 답글. 상태가 `waiting_user`면 `in_progress`로. 닫힌 요청에는 409 `closed_no_reply`.
- `PATCH /api/agri/support/[id]` `{ action: 'close' | 'reopen' }` — 농가는 닫기와 다시 열기만. 다시 열기는 `closed_at`부터 14일.

한도(`SUPPORT_LIMITS`): 열린 요청 농장당 10건(생성·다시 열기 모두, 409 `open_limit`), 새 요청 한 사람당 시간 5건·하루 20건(429 `rate_limited` + `retry_after_s`), 농가의 닫기·다시 열기 요청 하나당 24시간 6번(429), 요청 하나의 글 300개(409 `thread_full`, 시스템 글 포함).

**열린 요청 상한은 DB가 센다**(`araon_service.sql` 3차). 농장마다 잠금 하나(`pg_advisory_xact_lock`)를 잡고 세므로 같은 농장의 새 요청과 다시 열기는 줄을 서고, 동시에 눌러도 한 건만 통과한다.
- 새 요청: `BEFORE INSERT` 트리거 `service_requests_open_guard`가 11번째를 SQLSTATE `SR001`로 거절 → 라우트가 409 `open_limit`.
- 농가의 다시 열기: `service_request_farmer_reopen(p_id, p_from)`이 "읽었던 상태 그대로인가 → 상한 → 고치기"를 한 트랜잭션에서 하고 `ok`·`conflict`·`open_limit`을 돌려준다. `service_role`만 실행할 수 있다.
- 운영자의 상태 변경은 상한에 막히지 않는다(운영자는 상한과 무관하게 다시 열 수 있어야 한다). 그래서 운영자가 다시 연 뒤에는 열린 요청이 10건을 넘을 수 있다.
- 상한 10은 SQL과 `SUPPORT_LIMITS.openPerFarm` 두 곳에 있다 — 함께 바꾼다.
- SQL을 다시 실행하기 전의 DB에서는 예전 방식(세고 나서 넣기/고치기)으로 돌고, 그동안은 겹친 요청이 한두 건 넘길 수 있다.

### 4.5 A/S·연동 관제 — 운영자
인가: `requireAdmin()`(쿠키 세션 → service-role로 `profiles.role` 조회).
- `GET /api/admin/support?status=&q=` 전체 요청 목록(농장명·요청자 마스킹 이메일·경과 시간).
- `GET /api/admin/support/[id]` 요청·모든 메시지·진단 스냅숏·그 농장의 **현재** 연동 상태. `request`에 `closed_at`, `farmer_seen_at`이 더 있다(SQL을 다시 실행하기 전에는 없다).
- `PATCH /api/admin/support/[id]` `{ status?, priority?, assignee?, expected_status? }` — `expected_status`(화면이 알고 있던 상태)를 보내면, 상태를 바꾸려는데 지금 상태가 그것과 다를 때 409 `conflict`로 거절한다(운영자가 '해결됨'을 골라 둔 사이 농가가 닫은 경우). 상태를 바꾸는 UPDATE는 읽은 상태 그대로일 때만 적용된다. 화면은 409를 받으면 최신 값을 다시 읽고 "저장된 값 따르기 / 고쳐 둔 값으로 덮어쓰기"를 묻는다. `POST …/messages` `{ body, internal? }`. 첫 운영자 공개 답글에 `first_response_at`, `resolved`로 바뀔 때 `resolved_at`. 상태를 바꾸면 시스템 글 `status:<from>:<to>`가 남는다. 공개 답글은 농가에게 웹푸시.
- `GET /api/admin/integration` 모든 농장의 브리지 상태(4.3 요약을 농장별로).
- 운영자 쪽 '읽지 않음'(`operator_seen_at`)은 없다. 메뉴의 미처리 건수 배지와 목록의 상태로 본다.

### 4.6 `GET /api/agri/jobs/integration-watch` (cron)
`CRON_SECRET` 규약(기존 jobs와 같다). 하트비트가 있는(=브리지로 붙은) 기기를 4.3과 같은 규칙으로 판정한다. **전송 주기도 화면과 같은 출처다**(`effectiveInterval`): 연동기가 알려 준 값, 없으면 받은 값의 간격에서 잰 값(알려 준 값이 없고 5분 넘게 조용한 기기만 조회한다).
- `offline`이고 마지막 사건이 `offline`이 아니면 `offline` 사건을 남기고 농장 주인과 운영자에게 웹푸시.
- `offline`이고 마지막 사건도 `offline`인데 **그 사건 뒤에 측정값이 도착했으면**(`last_seen_at` > 사건 시각) 그 끊김은 끝났고 지금은 새 끊김이다: 못 보고 지나간 `recovered`를 먼저 남기고(`dedupe_key` = 앞선 끊김 사건의 시각) 새 `offline` 사건과 웹푸시를 낸다. 배치가 하루 한 번만 돌아 복귀와 다음 끊김이 한 간격 안에 지나가도 놓치지 않는다. 연동기가 살아 있으면 문구에 "연동기는 켜져 있지만 N분째 측정값이 오지 않습니다"라고 밝힌다.
- 값이 **한 번도** 안 온 기기는, 연동기가 살아 있고 **연동기가 처음 신호를 보낸 지**(`first_reported_at`) 끊김 기준(30분, 느린 장비는 주기×6 — 늘 주기 두 번 이상)이 넘었을 때만 알린다. 기기를 등록한 때부터 세지 않는다 — 기기를 미리 등록해 두는 것이 보통이라, 그렇게 세면 연동기를 켠 직후(첫 하트비트 뒤, 첫 측정값 전)에 고장으로 알린다. `first_reported_at` 칸이 없는 DB에서는 연동기가 말한 `started_at`을 쓰되 미래면 믿지 않는다. **연동기를 다시 켠 때에도 같은 여유를 준다**: `first_reported_at`과 `started_at` 중 늦은 쪽부터 센다(`neverSentIsOverdue`). `started_at`은 장비가 말한 값이라 서버가 잰 `clock_skew_s`만큼 바로잡고, 그래도 지금보다 뒤면 쓰지 않는다.
- `recovered`는 **끊김 사건을 남긴 뒤에 측정값이 실제로 도착했을 때만** 남긴다(`last_seen_at` > 그 사건의 시각). 상태만 보지 않는다 — 연동기가 주기를 길게 보고하면 값 없이도 기준이 늘어나 "정상"이 되기 때문이다. 하트비트만으로는 풀리지 않는다.
- 겹쳐 돌아도(Vercel cron + NAS) `dedupe_key`로 한 번만 알린다.

Vercel cron은 요금제에 따라 하루 1회일 수 있으므로 **화면 판정은 조회 시점에 계산**하고, cron은 알림 보조다. NAS 작업 스케줄러에서는 15분마다 부른다.

### 4.7 코드로 기기 연결 (`/api/sensors/pair`, `/api/sensors/pair/claim`) — 기존 경로, 3차 점검에서 고침
브리지 0.3.0부터 기기 키를 이 경로로 받는다(농가 화면: 「농장·기기 관리」 → 베드 카드 → 「코드로 기기 연결」). DB 변경은 없다(`sensor_pairings`의 기존 칸).
- `POST /api/sensors/pair` `{ serial?, firmware? }` → `{ code(6자리), pairing_secret, expires_at }`. 코드 수명 15분. `serial`(없으면 IP)마다 1시간 10개(429).
- `GET /api/sensors/pair?secret=` → `pending` / `expired` / `revoked` / 404 `not_found` / `linked` + `device_key`. **키는 승인 뒤 10분 안이고 그 연결이 그 기기의 가장 최근 승인일 때만** 준다. 아니면 200 `expired`(키 없음). 확인하지 못하면 503(장비는 코드를 버리지 않고 다시 묻는다). 다시 연결하면 앞선 비밀은 새 키를 받지 못한다.
- `DELETE /api/sensors/pair`(`?secret=` 또는 본문 `{ pairing_secret }`) → 장비가 화면에서 내린 코드를 없앤다. **승인 전 줄만** 지운다: 200 `cancelled`, 404 `not_found`, 409 `linked`(이미 승인됨 — 장비는 GET으로 새 키를 받아 간다).
- `POST /api/sensors/pair/claim` `{ code, tank_id, name?, latitude?, longitude? }` — 로그인한 농장 주인만. 사용자당 10분 10회, 전체 10분 60회(429 "시도가 너무 많습니다. 10분 후 다시 시도하세요."). 같은 `serial`을 같은 주인이 다시 승인하면 기기 줄을 이어 쓰고 키만 새로 낸다.
  - 오류: 404 "수조를 찾을 수 없습니다." / 404 "코드를 찾을 수 없습니다. 기기 화면의 코드를 다시 확인하세요." / 410 "코드가 만료되었습니다. 기기에서 새 코드를 받아 주세요." / 409 "이미 처리된 코드입니다."(같은 순간의 경합에서 진 쪽) / 409 `code: "already_linked"` "이미 연결된 코드입니다. 기기 목록에서 연결된 기기를 확인하세요."(같은 사용자가 24시간 안에 승인한 코드를 다시 넣음 — 화면은 `pairDevice.alreadyLinked`를 4개 언어로 보여 준다. 남이 승인한 코드에는 404로 답한다).
- `/api/vision/pair`, `/api/mrv/pair`는 손대지 않았다.

## 5. 브리지(`integrations/araon`) 보강 — 버전 0.3.1

0.2.1까지의 보강에 0.3.0(코드로 연결, 꺼 둔 기기 상태 `inactive`, `outbox.ahead`)과 0.3.1(아래 '측정 시각'·'코드로 연결' 줄)을 더했다. 판마다 바뀐 것은 `integrations/araon/README.md`.

| 항목 | 내용 |
|---|---|
| 버전 | `lib/version.js` 한 곳. manifest·package와 맞는지 시험으로 확인 |
| 상태 모음 | `lib/health.js` — 시작 시각, outbox 대기·가장 오래된 줄, 거절 누계, 마지막 성공·오류, 샘플러 통계, 설정 요약(키 값 없음). `storage/state/health.json`에 1분마다 원자적으로 쓴다 |
| 하트비트 | 5분마다(시작 15초 뒤 한 번, 설정·키를 다시 읽은 직후마다) 기기 키별로 `POST /api/sensors/heartbeat`. 실패해도 전송을 막지 않는다. `detail.interval_s`를 싣고, `active:false` 답을 기억해 키 상태 `inactive`로 보인다. `active:true` 답이 오면 그 키의 키 오류 보류를 풀고 바로 이어 보낸다(0.3.1) |
| 키 오류 | 401·403은 **거절로 버리지 않고** outbox에 둔 채 그 키만 쉰다(1분에서 두 배씩 최대 30분). 키를 고치면 이어 보낸다. 키 상태(`status.keys[].state`): `ok`·`missing`·`inactive`(꺼 둔 기기 — 키 거절보다 먼저 본다)·`key_rejected`·`retrying` |
| 재시도 | 키별 지수 백오프(5초→최대 10분, 성공하면 초기화). 쉬는 시간이 끝나는 때에 맞춰 다시 보낸다. 간격·쉬는 시간은 단조 시계로 잰다 |
| 버려도 되는 답 | **Farm365가 JSON으로 그렇게 답했을 때만** `rejected.jsonl`로 뺀다: 400·413·422 + `{error}`, 또는 2xx `success`인데 `reading_id` 없음. 200 HTML(공유기·통신사 안내 화면), 404, 408, 429, 5xx, 3xx는 남겨 두고 쉰다 |
| 측정 시각 | 시각 때문에 줄을 세워 두지 않는다(0.3.1 — 0.3.0까지는 서버 시계보다 앞선 줄을 기다렸고, 밀린 줄이 한 줄마다 1분씩 더 앞서 있어 시계가 앞서 있던 만큼 새 줄이 막혔다). 측정 시각이 장비 시계와 Farm365 시계 둘 다보다 앞선 줄(시설 상태를 분 시계로 뽑는 기기만)은 '시계가 앞서 있을 때 기록된 줄'로 본다: 10분 안에 그 시각이 될 줄 → 새 줄·지난 줄 → 더 앞선 줄 순으로 보내고, 하트비트로 시계가 확인된 뒤에는 `recorded_at`을 보내는 때의 Farm365 시각으로 바꿔 보내며 보낸 표시를 남기지 않는다. 시계가 확인되기 전에는 10분 안쪽으로 앞선 줄만 남겨 두고 하트비트를 재촉한다. 상태에 `outbox.ahead {count, oldest_at}`(Farm365 시계보다 5분 넘게 앞선 줄)로 보인다. 한 번에 키마다 50줄씩 보낸다. 서버가 시각을 바꿔 저장했다고 답하면(`recorded_at_adjusted`) 로그·마지막 오류에 남긴다. 장비 시계가 2026년 이전이면 줄을 만들지 않는다 |
| 코드로 연결 | `lib/pairing.js`. 4.7의 경로로 코드를 받고 5초마다 묻는다. 연결 비밀은 메모리에만 둔다. 화면에서 내린 코드(취소·이쪽 만료·새 코드·주소의 서버 변경·손으로 키 넣기·서비스 멈춤)는 `DELETE`로 Farm365에 알리고, 409면 GET 한 번으로 새 키를 받아 저장한다(0.3.1). 서비스가 죽었다 켜진 뒤에는 알릴 수 없다 |
| 설정 다시 읽기 | 시설·코드·기기·항목·배율이 그대로인 줄은 샘플러가 들고 있던 값을 넘겨받는다(0.3.1 — 다시 읽은 직후의 분 시계에 그 분의 줄을 잃지 않게) |
| 시계 이동 | 벽시계가 2분 넘게 튀면 7일 나이 상한을 멈추고, 하트비트가 시계를 확인해 준 뒤에 다시 적용한다(20만 줄 상한은 그대로) |
| 장부 | `outbox.jsonl`은 덧붙이기만 한다(줄과 `{"done": id}` 끝 표시, 덧붙일 때 fsync). 대기 줄은 메모리에 올려 두고, 끝난 줄이 200줄 이상이면서 남은 줄보다 많으면 다시 쓴다. 반쯤 쓰인 마지막 줄은 그 줄만 버린다. 한 폴더는 한 프로세스만 쓴다 |
| 같은 시각의 항목 | 아직 안 보낸 같은 기기·시각 줄에는 합친다(먼저 온 값 유지). 이미 보낸 뒤에 온 항목은 보낼 수 없어 `outbox.late`로 세고 로그에 남긴다 |
| 중복 응답 | `duplicate: true`는 성공으로 친다 |
| 크기 상한 | outbox 최대 7일 또는 20만 줄(넘으면 가장 오래된 것부터 버리고 `dropped` 누계), `rejected.jsonl` 5MB에서 `.1`로 한 번 돌림, `sent.txt`는 실행 중에도 하루 한 번 정리 |
| 설정 오류 | `onStart`에서 설정이 틀려도 서비스는 떠서 `config_ok: false` 상태를 provider·health.json으로 알린다. 설정을 고치면 재시작 없이 다시 읽는다. 저장 폴더 오류로 못 떴으면 1분마다 다시 해 본다. 설정을 다시 읽으면 보내던 옛 묶음은 그만둔다 |
| 시계 | 하트비트 응답의 `clock_skew_s`가 ±120초를 넘으면 로그와 상태에 경고 |

### 5.1 엣지 앱 설정 화면 (`edge-app/www/`, provider API)

아라온실 2.2.0 규격: 페이지는 `app.ajax`로 `/service/ai.culiver.farm365/bridge/api/<경로>`를 부른다. manifest에 `ag.webapp.service.ACCESS`, 서비스 `api` 선언(`callers: ["ai.culiver.farm365"]`)을 둔다.

| API | 내용 |
|---|---|
| `GET status` | health.json 내용(키 없음) |
| `GET config` | mapping(키 값 없음, 키가 들어 있는지 여부만) |
| `PUT config` | mapping 검사 후 `storage/mapping.json`에 원자적 저장, 브리지 다시 읽기. **주소의 서버가 바뀌거나 앞선 주소를 알 수 없으면(설정 없음·깨짐) 저장된 키를 지운다** |
| `PUT keys` | `{ FARM365_KEY_X: "…" }` 저장. **읽어 주는 API는 없다**(쓰기 전용). 설정(주소)을 저장하기 전에는 키 값을 받지 않는다(409 `CONFIG_REQUIRED`, 지우기는 된다) |
| `POST test` | 키별로 Farm365 `GET /api/sensors/data`를 한꺼번에 불러(전체 시한 8초) 어느 농장·베드에 붙었는지(마스킹된 계정) 돌려준다 |
| `POST pair/start`, `GET pair/status`, `POST pair/cancel` | 코드로 연결(0.3.0). 화면에는 6자리 코드와 남은 시간만 간다 |
| `GET diagnostics` | A/S용 진단 묶음(JSON): 버전, 상태, 설정(키 없음), 코드로 연결의 진행 상태(코드·비밀 없음), 최근 거절 사유 집계, 최근 로그 200줄(키 가림) |

화면: ① 연결 상태 요약 ② Farm365 주소 ③ 기기 연결(「Farm365와 연결」로 코드 받기, 연결 뒤 `●●●●`. 손으로 넣기는 접힌 고급 칸) ④ 시설코드 매핑 표(시설 ID·코드·장치·항목·배율) ⑤ 연결 시험 ⑥ 진단 묶음 내려받기. `ag.webapp.storage.ACCESS`는 **선언하지 않는다**(페이지가 keys.json을 읽지 못하게). 묶음은 `edge-app/package-lock.json`으로 `npm ci` 한다. `prepare.sh`는 툴킷 CSS의 외부 글꼴 `@import`를 빼서 인터넷 없이도 화면이 열리게 한다.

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
5. 엣지 서버와 같은 CPU에서 엣지 앱을 묶어 설치하고 설정 화면에서 주소·시설코드를 저장한 뒤 키 이름마다 코드로 연결한다(농장 주인이 「농장·기기 관리」에서 승인).
6. 실제 엣지 서버에서 하루 병행 시험.

## 10. 남는 위험

- 실제 엣지 서버·브로커 인증·ARM64 미검증.
- 운영자 알림이 웹푸시 하나뿐이다. 운영자가 알림을 허용하지 않으면 아무에게도 가지 않는다 → 운영자 화면의 미처리 건수 표시로 보완하고, 이메일 발송은 다음 과제로 둔다.
- 레이트리밋이 인스턴스 메모리 기반이다(기존 한계 그대로).
- 기기 키 평문 저장(기존 한계 그대로).
- 상업적 이용: 카페 145번(기술이전 절차) 본문을 확인하지 못했다.
