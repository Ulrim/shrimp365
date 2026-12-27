# 아라온실 연동 상용화 — 화면 설계 (수아)

상태: 설계 확정. 작성 2026-12-25. 계약 문서는 `docs/plans/araon-commercial.md`(이하 "설계서")이고, 이 문서는 그 6장의 상세다.
API 모양·상태 판정은 설계서 4장을 그대로 쓴다. 이 문서가 설계서와 어긋나면 설계서가 맞다.

판단 근거: `ui-ux-pro-max` 스킬의 우선순위 표(접근성 → 터치 → 레이아웃 → 색 → 폼)를 적용했다. 스킬의 검색 스크립트는 실행하지 못했다(수아는 명령 실행 권한이 없다). 새 팔레트·새 글꼴은 들이지 않고 저장소에 있는 토큰만 쓴다.

## 0. 공통 규칙

### 0.1 다시 쓰는 것 (이름 그대로)

| 쓰임 | 이름 · 파일 |
|---|---|
| 페이지 머리 | `AgriPageHeader` (`components/agri/agri-page-header.tsx`) — `icon`, `title`, `subtitle`, `actions` |
| 로딩·오류 | `AgriSpinner`, `AgriLoadError` (`components/agri/agri-load-state.tsx`) — `retry` 카운터 패턴 |
| 빈 상태·준비 중 | `AgriEmptyState` (`components/agri/agri-empty-state.tsx`) |
| 요약 칸 | `StatCard` (`components/agri/dashboard/stat-card.tsx`) |
| 배지 스타일 표 | `AGRI_STATUS_STYLES` (`lib/agri-standards.ts`) — 배지 뼈대는 `BedStatusBadge`와 같다 |
| 상대 시각 | `agoLabel(t.time, iso)` (`components/agri/dashboard/time-ago.ts`) |
| 폼 클래스 | `INPUT_CLS`, `LABEL_CLS`, `CTA_CLS`, `DIALOG_CLS`, `ICON_BTN_CLS`, `FIELD_ERROR_CLS`, `fill()` (`components/agri/farms/form-styles.ts`) |
| API | `agriApi`, `AgriApiError`(`.setup`) (`components/agri/forecast/forecast-api.ts`) |
| 자동 새로고침 | `useAutoRefresh(reload, 60, enabled)` (`lib/use-auto-refresh.ts`) |
| Radix 래퍼 | `components/ui/{card,button,dialog,select,input,label,textarea,tabs,badge}` — 새로 만들지 않는다 |
| 운영자 화면 | `StatsLoading`, `LoadProblemView`, `problemOf` (`components/admin/stats-status.tsx`), `Section`, `Field`, `Empty`, `NeutralBadge`, `Dot`, `StatusChip`, `TONE_TEXT`, `relTime`, `absTime`, `CopyButton` (`components/admin/user-detail/parts.tsx`), `maskSecrets` (`components/admin/diagnostics-view.tsx`) |

### 0.2 틀

- 페이지 파일은 3줄 래퍼, 본문은 `"use client"` 뷰. `[id]` 페이지는 `app/(admin)/admin/users/[id]/page.tsx`처럼 `params: Promise<{ id: string }>`를 `await`해 뷰에 넘긴다.
- 농가 화면 바깥 틀: `space-y-6 animate-fade-in max-w-3xl mx-auto`(목록·대화), 연동 상태만 `max-w-5xl`(카드 2열).
- 카드: `Card className="bg-card border-border"`, 안쪽 `p-4 sm:p-5`. 타일: `rounded-lg bg-muted/50 px-3 py-2 min-w-0`(dli-card의 `stat`과 같다).
- 강조색은 `brand` 토큰만: `bg-brand hover:bg-brand-hover text-white`, `text-brand-fg`, `bg-brand-a10`, `border-brand-a25`. `bg-brand/10`·`ocean-*` 금지. 운영자 화면은 brand를 쓰지 않고 `foreground` 중립색.
- 숫자·시각·건수·버전·요청 번호는 `tabular-nums`. 요청 번호와 버전은 `font-mono`도 붙인다(카드뉴스의 수치 표기와 맞춘다).
- 그림자·그라데이션을 더하지 않는다. 구분은 여백과 `border-border`로 한다.
- 동적 Tailwind 클래스 금지 — 상태→클래스는 정적 `Record` 표로 둔다.
- 모든 색 클래스는 `dark:` 짝을 둔다. 깜빡임은 `motion-reduce:animate-none`.
- 렌더 중 `Date.now()` 금지 — 뷰가 `now` 상태를 들고 자식에 내려 준다.
- 본문·답글은 **텍스트로만** 그린다(`whitespace-pre-wrap break-words`). `dangerouslySetInnerHTML` 금지.

### 0.3 상태 배지 — 색 + 아이콘 + 글자

뼈대(공통): `inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap px-2 py-0.5 text-[11px]`(sm) / `px-2.5 py-1 text-xs`(md). 아이콘 `w-3 h-3`(sm)·`w-3.5 h-3.5`(md), `aria-hidden="true"`. 배지에 `role="status"`를 달지 않는다(목록에 수십 개가 생겨 읽기 프로그램이 시끄럽다) — 글자가 그대로 읽힌다.

**연동 상태** — `components/agri/integration/link-state-badge.tsx`의 `LINK_STATE_STYLES: Record<LinkState, …>`

| state | 아이콘(lucide) | 클래스 (bg · text) | ko | en |
|---|---|---|---|---|
| `ok` | `CheckCircle2` | `AGRI_STATUS_STYLES.정상` (`bg-emerald-500/10 border-emerald-500/20` · `text-emerald-600 dark:text-emerald-400`) | 정상 | Working |
| `delayed` | `Clock` | `AGRI_STATUS_STYLES.주의` (amber) | 늦어짐 | Delayed |
| `offline` | `WifiOff` | `AGRI_STATUS_STYLES.위험` (red) | 끊김 | Disconnected |
| `never` | `CircleDashed` | `AGRI_STATUS_STYLES.미측정` (`bg-muted border-border` · `text-muted-foreground`) | 아직 안 들어옴 | No data yet |
| `inactive` | `Power` | `AGRI_STATUS_STYLES.미측정` + `border-dashed` | 꺼 둠 | Turned off |

`never`와 `inactive`는 같은 회색이라 아이콘과 테두리(실선/점선)로 가른다. 깜빡임은 쓰지 않는다 — 끊김은 몇 시간씩 이어질 수 있어 계속 깜빡이면 피로하다.

**A/S 요청 상태** — `components/agri/support/ticket-status-badge.tsx`의 `TICKET_STATUS_STYLES`

| status | 아이콘 | 클래스 | ko | en | 농가가 읽는 뜻 |
|---|---|---|---|---|---|
| `open` | `Inbox` | `bg-sky-500/15 border-sky-500/20 text-sky-800 dark:text-sky-300` | 접수됨 | Received | 요청이 들어갔다 |
| `in_progress` | `Wrench` | `bg-brand-a10 border-brand-a25 text-brand-fg` | 확인 중 | In progress | 담당자가 보고 있다 |
| `waiting_user` | `MessageCircleQuestion` | `AGRI_STATUS_STYLES.주의` | 답변 필요 | Needs your reply | 내가 답해야 한다 |
| `resolved` | `CheckCircle2` | `AGRI_STATUS_STYLES.정상` | 해결됨 | Resolved | |
| `closed` | `Archive` | `AGRI_STATUS_STYLES.미측정` | 닫힘 | Closed | |

sky 색은 `dli-card.tsx`의 `STATUS_CLS.high`에 이미 있는 값이다.

**운영자 화면**은 콘솔 중립색 규칙을 따른다: 상태는 `Dot` + 글자, 색은 `Tone`으로만.
연동 `ok→ok`, `delayed→warn`, `offline→danger`, `never·inactive→idle`. 요청 `open→danger`(아직 아무도 안 봄), `in_progress→warn`, `waiting_user→idle`, `resolved→ok`, `closed→idle`. 우선순위는 `NeutralBadge`: `urgent`=`strong` "긴급", `high`="높음", `normal`="보통", `low`="낮음"(글자색 `text-muted-foreground`).

### 0.4 접근성·터치

- 누를 수 있는 것은 모두 `min-h-[44px]`, 아이콘만 있는 것은 `min-w-[44px]`도. 누르는 것 사이 간격 `gap-2`(8px) 이상.
- 목록의 한 줄 전체가 링크다(`Link`가 `li` 안을 다 덮는다). 줄 안에 또 다른 버튼을 넣지 않는다.
- 초점: `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`(운영자) / 농가 입력은 `INPUT_CLS`의 `focus-visible:ring-brand-a50`.
- 아이콘은 `aria-hidden="true"`. 아이콘만 있는 버튼·링크는 `aria-label`.
- 오류는 `role="alert"`, 저장 알림·끊김 안내는 `role="status"`. 폼 오류는 그 칸 바로 아래 `FIELD_ERROR_CLS` + `aria-invalid` + `aria-describedby`.
- 구역은 `<section aria-labelledby>`와 `h2`. 페이지마다 `h1`은 하나(`AgriPageHeader`).
- 대화창: 열면 첫 입력 칸에 초점, 닫으면 연 버튼으로 돌아간다(Radix 기본). 저장 중에는 버튼 `disabled` + 글자를 "보내는 중…"으로.
- 390px에서 가로 스크롤이 생기지 않게 한다: 긴 글 `break-words`, 이름 `min-w-0 truncate`, 표는 쓰지 않고 카드 목록으로 쌓는다.

### 0.5 다섯 가지 상태 (농가 화면 공통)

| 상태 | 조건 | 그리는 것 |
|---|---|---|
| 로딩 | 사용자 확인 전, 조회 중 | 머리 + `h-28 rounded-xl bg-muted animate-pulse motion-reduce:animate-none` 뼈대 3개, 감싼 `div`에 `role="status" aria-busy="true"` |
| 준비 중 | `AgriApiError.setup`(503 + `setup: true`) | 머리 + `AgriEmptyState`(아이콘 `Wrench`), CTA 없음 |
| 오류 | 그 밖의 실패 | 머리 + `AgriLoadError`(`retry` 카운터) |
| 빈 상태 | 농장 0개 / 기기 0개 / 요청 0건 | `AgriEmptyState` + 다음 할 일 CTA |
| 테스트 계정 | `isTestAccount(user?.email)` | API를 부르지 않고 목 자료. 자동 새로고침 끔. 쓰기는 목 목록에만 더하고 화면 위에 안내 띠 |

테스트 계정 안내 띠(공통): `rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground`, `role="note"`.
목 자료는 `lib/mock-data.ts`에 `MOCK_AGRI_INTEGRATION`(기기 4대: ok·delayed+backlog·offline+config_error·never, 사건 5건), `MOCK_SUPPORT_REQUESTS`(3건: waiting_user·in_progress·resolved)와 대화 목록을 둔다. 시각은 고정 문자열이 아니라 `now` 기준 상대값으로 만든다.

### 0.6 열람 계정

연동 상태는 열람자도 본다. A/S 요청은 농장 주인만 낸다(설계서 3.3 RLS). 열람 농장을 고르면 "A/S 요청" 단추 자리에 `Lock` 아이콘 + 안내 한 줄(`support.ownerOnly`)을 둔다(`agri-orders-view.tsx`의 `o.readOnly` 줄과 같은 모양). 단추를 비활성으로 남겨 두지 않는다.

## 1. 연동 상태(농가) `/farm365/integration`

농가가 여는 이유는 하나다 — "지금 값이 제대로 들어오고 있나, 아니면 누굴 불러야 하나". 그래서 맨 위에 답 한 줄을 두고, 그 아래에 베드별 근거, 맨 아래에 지난 일을 둔다.

### 1.1 파일

```
app/(dashboard)/farm365/integration/page.tsx          3줄 래퍼
components/agri/integration/
  integration-view.tsx        IntegrationView — 조회·상태 분기·자동 새로고침
  integration-summary.tsx     IntegrationSummary — 답 한 줄 + 요약 4칸
  device-link-card.tsx        DeviceLinkCard — 베드(기기) 한 장
  link-state-badge.tsx        LinkStateBadge, LINK_STATE_STYLES
  link-warning-list.tsx       LinkWarningList — 경고 4종
  integration-events.tsx      IntegrationEvents — 최근 사건
  integration-api.ts          타입(IntegrationResponse, LinkDevice, LinkState, LinkWarning), 조회 함수
```

### 1.2 구성 (위에서 아래)

1. `AgriPageHeader` — `icon={Cable}`, `actions` = 농장 `Select`(농장이 2개 이상일 때만) + "새로고침" 단추(`variant="outline"`, `RefreshCw`, `aria-label`).
2. `IntegrationSummary`
   - **답 한 줄**(`h2`, `text-lg font-semibold`) + 아이콘 `w-6 h-6`. 나쁜 것이 이긴다: 끊김 > **확인 필요** > 늦어짐 > 전부 정상 > 전부 아직. "확인 필요"(`headline.attention`, 경고 아이콘·위험색, `{{n}}` = 해당 기기 수)는 끊긴 기기는 없지만 꺼 두지 않은 기기에 막는 경고(`no_data`·`config_error`)가 붙어 있을 때다 — 상태 건수만 보면 그런 베드가 있어도 "모든 베드의 값이 잘 들어오고 있습니다"가 된다. 같은 조건에서 A/S 안내 띠도 뜬다. 키가 거절된 연동기는 하트비트도 보내지 못하므로 따로 경고가 없고 "끊김"으로 잡힌다.
   - 그 아래 `text-xs text-muted-foreground tabular-nums`로 "확인한 시각"(`generated_at`).
   - `StatCard` 4칸: 정상 / 늦어짐 / 끊김 / 전체. `iconBg`·`iconColor`는 정적 문자열(`bg-emerald-500/10`·`text-emerald-600 dark:text-emerald-400` 등). `never`는 "전체" 칸의 `sub`에 "아직 안 들어옴 N대"로 적는다.
   - 끊김이나 늦어짐이 1대 이상이면 요약 바로 아래에 **A/S 띠**: `rounded-xl border border-brand-a25 bg-brand-a10 p-4`, 문구 + `CTA_CLS` 단추 "A/S 요청하기". 전부 정상이면 띠 대신 페이지 맨 아래에 `variant="outline"` 단추만 둔다.
3. 베드 목록 — `section` + `h2` "베드별 상태". 정렬: `offline` → `delayed` → `never` → `ok` → `inactive`, 같은 상태 안에서는 베드 이름순.
4. `IntegrationEvents` — `section` + `h2` "최근에 있었던 일", 최대 20건.

### 1.3 `DeviceLinkCard`

네 줄로 쌓는다: ① 베드 이름(`text-base font-semibold truncate`) + 오른쪽 `LinkStateBadge` md ② "아라온실 연동기 · v0.3.1"(하트비트가 알린 버전 그대로)(`text-xs text-muted-foreground`, 버전 `font-mono`) ③ 타일 2개(`grid grid-cols-2 gap-2`, 값 `text-xl font-semibold tabular-nums`) ④ `LinkWarningList`(있을 때만).

- "마지막으로 받은 때" = `last_seen_at` → `agoLabel`. 값 위에 마우스를 올리거나 눌렀을 때의 정확한 시각은 `title`이 아니라 타일 아래 `text-xs`로 항상 적는다(휴대폰에는 hover가 없다). `delayed`·`offline`이면 값 색을 `text-amber-600 dark:text-amber-400` / `text-red-600 dark:text-red-400`.
- "최근 24시간" = `round(readings_24h / expected_24h × 100)`%, 100 초과는 100으로 자른다. `expected_24h`가 0이면 "—". 아래에 얇은 막대(`h-1.5 rounded-full bg-muted` 안에 `bg-brand`, 폭은 `style={{ width }}`), 막대에 `role="img"` + `aria-label`("최근 24시간 수신율 87%"). 막대 색은 한 가지 — 좋고 나쁨은 숫자와 배지가 말한다.
- `heartbeat === null`(브리지가 아닌 기기): 둘째 줄에 기기 이름만, 경고 구역 없음.
- `never`: 타일 대신 안내 한 줄(`integration.neverHint`).
- `inactive`: 카드 전체 `opacity-70`, 안내 한 줄 + "농장·기기 관리" 링크(`/farm365/farms`).

### 1.4 `LinkWarningList` — 경고 4종 (농가용 말)

줄 모양: `flex items-start gap-2 rounded-lg border px-3 py-2 text-sm`, 색은 `AGRI_STATUS_STYLES.주의.bg` + `text-foreground`, 아이콘만 `text-amber-600 dark:text-amber-400`. `config_error`만 `AGRI_STATUS_STYLES.위험.bg`. 목록에 `role="list"`, 각 줄 제목은 `font-medium`, 풀이는 `text-muted-foreground`.

| 코드 | 아이콘 | ko 제목 | ko 풀이 | en |
|---|---|---|---|---|
| `backlog` | `Hourglass` | 아직 못 보낸 값이 {{n}}건 있습니다 | 인터넷이 다시 이어지면 자동으로 올라옵니다. 한 시간이 지나도 줄지 않으면 A/S를 요청해 주세요. | {{n}} readings are waiting to be sent — They upload on their own once the connection is back. If the number does not go down within an hour, request service. |
| `config_error` | `Settings2` | 연동기 설정에 문제가 있어 값을 보내지 못하고 있습니다 | 설치하신 분이나 저희가 설정을 고쳐야 합니다. A/S를 요청해 주세요. | The link device's settings have a problem, so it cannot send data — The installer or our team needs to fix the settings. Please request service. |
| `clock_skew` | `Clock` | 온실 장비의 시계가 {{m}}분 맞지 않습니다 | 기록 시각이 실제와 다르게 남을 수 있습니다. A/S를 요청해 주세요. | The greenhouse device's clock is off by {{m}} min — Recorded times may be wrong. Please request service. |
| `rejected` | `Ban` | 받지 못한 값이 {{n}}건 있습니다 | 범위를 벗어났거나 형식이 맞지 않는 값입니다. 계속 늘어나면 A/S를 요청해 주세요. | {{n}} readings could not be accepted — They were out of range or in the wrong format. If the number keeps growing, request service. |

`{{m}}` = `round(|clock_skew_s| / 60)`, 1 미만이면 1. `last_error` 원문은 농가 화면에 그리지 않는다(영문 기술 문구다). 운영자 화면에서만 보인다.

### 1.5 `IntegrationEvents`

`ul.divide-y divide-border`, 한 줄 `flex items-start gap-3 py-3`: 아이콘(`w-4 h-4 mt-0.5`) · 글(`text-sm`) · 시각(`text-xs text-muted-foreground tabular-nums shrink-0`, `agoLabel`). `detail`은 그리지 않는다(운영자용).

| kind | 아이콘 · 색 | ko | en |
|---|---|---|---|
| `offline` | `WifiOff` · red | {{name}} — 값이 끊겼습니다 | {{name}} — data stopped coming in |
| `recovered` | `CheckCircle2` · emerald | {{name}} — 다시 들어옵니다 | {{name}} — data is coming in again |
| `error` | `AlertTriangle` · amber | {{name}} — 보내는 중 오류가 있었습니다 | {{name}} — there was an error while sending |
| `restart` | `RotateCw` · muted | {{name}} — 연동기가 다시 켜졌습니다 | {{name}} — the link device restarted |
| `config_error` | `Settings2` · red | {{name}} — 연동기 설정에 문제가 생겼습니다 | {{name}} — the link device's settings have a problem |
| `clock_skew` | `Clock` · amber | {{name}} — 장비 시계가 맞지 않습니다 | {{name}} — the device clock is off |

### 1.6 배치

- **390px**: 한 줄로 쌓는다. `StatCard`는 `grid grid-cols-2 gap-3`. 머리의 농장 `Select`는 `w-full`, 새로고침은 그 옆 아이콘 단추. A/S 띠는 글 아래 단추 `w-full`. 카드 안 타일 2개는 `grid-cols-2` 유지(값이 짧다).
- **≥1024px**: `StatCard` `lg:grid-cols-4`. 베드 카드 `grid lg:grid-cols-2 gap-4`. A/S 띠는 글 왼쪽·단추 오른쪽(`sm:flex-row sm:items-center sm:justify-between`). 사건 목록은 한 열 그대로(읽는 글이라 넓히지 않는다).

### 1.7 상태별 문구

| 상태 | ko | en |
|---|---|---|
| 답: 끊김 있음 | {{n}}대에서 값이 들어오지 않습니다 | {{n}} device(s) are not sending data |
| 답: 늦어짐만 | {{n}}대가 평소보다 늦게 들어옵니다 | {{n}} device(s) are sending later than usual |
| 답: 전부 정상 | 모든 베드의 값이 잘 들어오고 있습니다 | All beds are sending data normally |
| 답: 전부 아직 | 아직 들어온 값이 없습니다 | No data has come in yet |
| 준비 중(503) | 연동 상태 화면을 준비하고 있습니다 / 곧 열립니다. 측정값은 지금도 평소처럼 저장되고 있습니다. | The link status screen is being set up / It will open soon. Your readings are still being saved as usual. |
| 농장 없음 | `common.noFarmsTitle`·`common.noFarmsMsg`·`common.registerFarm` 재사용 → `/farm365/farms` | |
| 기기 없음 | 연결된 기기가 없습니다 / 농장·기기 관리에서 베드에 기기를 연결하면 여기에 상태가 나옵니다. [기기 연결하러 가기] | No devices connected / Connect a device to a bed in Farms & devices and its status will show here. [Connect a device] |
| 사건 없음 | 기록된 일이 없습니다 | Nothing has been recorded |
| 테스트 계정 띠 | 체험 계정이라 예시 자료를 보여 드립니다. | This is a demo account, so sample data is shown. |

자동 새로고침 60초(`useAutoRefresh`, 탭이 가려지면 멈춤). 새로고침 실패는 화면을 지우지 않고 요약 아래에 `role="status"` 한 줄("방금 새로 받지 못했습니다. 잠시 뒤 다시 받습니다.")만 띄운다.

"A/S 요청하기"는 `/farm365/support?new=1&farm=<id>&category=connection`으로 간다. 진단은 서버가 붙이므로 주소에 기기 정보를 싣지 않는다.

## 2. A/S 요청(농가) `/farm365/support`, `/farm365/support/[id]`

### 2.1 파일

```
app/(dashboard)/farm365/support/page.tsx              3줄 래퍼
app/(dashboard)/farm365/support/[id]/page.tsx         async, await params
components/agri/support/
  support-list-view.tsx       SupportListView — 목록, ?new=1 이면 대화창을 연 채로 시작
  support-detail-view.tsx     SupportDetailView — 요청 한 건 + 대화
  new-request-dialog.tsx      NewRequestDialog — 새 요청 폼
  ticket-status-badge.tsx     TicketStatusBadge, TICKET_STATUS_STYLES
  message-thread.tsx          MessageThread — 대화 말풍선(운영자 화면도 쓴다)
  reply-box.tsx               ReplyBox — 답글 입력(운영자 화면도 쓴다)
  support-api.ts              타입(SupportRequest, SupportMessage, TicketStatus, TicketCategory), 호출 함수
```

`useSearchParams`를 쓰는 뷰는 페이지에서 `Suspense`로 감싼다(구현 전에 `node_modules/next/dist/docs/`의 `use-search-params` 문서를 확인).

### 2.2 목록 `SupportListView`

1. `AgriPageHeader` — `icon={LifeBuoy}`, `actions` = 농장 `Select`(2개 이상일 때) + `CTA_CLS` 단추 "새 요청"(`Plus`).
2. 요청 목록 `ul.space-y-2`. 한 줄 = `Link`(`block rounded-xl border border-border bg-card p-4 hover:bg-accent`, `min-h-[72px]`), 세 줄: 번호(`font-mono text-xs`) + `TicketStatusBadge` sm / 제목(`text-sm font-medium line-clamp-2`) / 분류 · `agoLabel`(`text-xs text-muted-foreground tabular-nums`).

- `unread`가 참이면 오른쪽 위에 점(`w-2 h-2 rounded-full bg-brand`) + 글자 "새 답변"(`text-xs font-medium text-brand-fg`). 점만 두지 않는다.
- 정렬: `waiting_user` → 읽지 않은 것 → `updated_at` 내림차순. 닫힌 요청(`resolved`·`closed`)은 "지난 요청" 접이 구역(`button aria-expanded aria-controls`, 기본 접힘)으로 내린다.
- 열린 요청이 10건이면 "새 요청" 단추를 `disabled`로 두고 아래에 이유 한 줄(`support.limitReached`)을 `aria-describedby`로 잇는다.

**390px**: 머리 아래 "새 요청" 단추 `w-full`. **≥1024px**: `max-w-3xl` 한 열 그대로(글 목록은 넓히면 읽기 어렵다), 단추는 머리 오른쪽.

### 2.3 새 요청 `NewRequestDialog`

`Dialog` + `DIALOG_CLS`(390px에서 `max-w-[95vw]`, 내용이 길면 `max-h-[85dvh] overflow-y-auto`). 칸 순서는 농가가 생각하는 순서다 — 무슨 일인지 → 자세히 → 연락처.

| 칸 | 컴포넌트 | 규칙 |
|---|---|---|
| 어떤 문제인가요? | 고르는 단추 5개(`role="radiogroup"`, 각 `role="radio" aria-checked`, `min-h-[44px] rounded-lg border px-3`, 고른 것 `border-brand bg-brand-a10 text-brand-fg` + `Check` 아이콘). 390px `grid-cols-2`, 그 이상 `grid-cols-3` | 필수. 화살표 키로 옮긴다 |
| 제목 | `Input` + `INPUT_CLS` | 필수, 120자. 오른쪽 아래 글자 수 `tabular-nums` |
| 자세한 내용 | `Textarea` `rows={5}` + `INPUT_CLS` | 필수, 4,000자. 도움말 `aria-describedby` |
| 회신 받을 연락처 | `Input` `inputMode="tel"` `autoComplete="tel"` | 선택, 120자 |
| 진단 첨부 안내 | 입력이 아니라 **알림 상자**(`rounded-lg bg-muted/50 px-3 py-2 text-xs`, `Paperclip`) | `attach_diagnostics`는 항상 `true`. 끄는 스위치를 두지 않는다 — 진단 없이는 원격으로 원인을 못 찾는다 |

분류(카테고리) 문구:

| 값 | ko | en |
|---|---|---|
| `connection` | 값이 안 들어와요 | Data is not coming in |
| `data` | 값이 이상해요 | The values look wrong |
| `install` | 설치·이전 | Installation or relocation |
| `account` | 계정·로그인 | Account or sign-in |
| `other` | 그 밖의 문의 | Something else |

버튼: "취소"(`variant="outline"`), "요청 보내기"(`CTA_CLS`). 둘 다 `min-h-[44px] w-full sm:w-auto`. 보낸 뒤 `/farm365/support/<id>`로 옮기고 위에 "요청이 접수되었습니다. 번호는 #{{no}} 입니다."(`role="status"`).

오류: 400은 그 칸 아래, 409·429(10건 초과)는 버튼 위 오류 블록(`text-sm text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2`, `role="alert"`), 그 밖은 "보내지 못했습니다. 잠시 뒤 다시 시도해 주세요."와 함께 **쓴 글을 지우지 않는다**.

### 2.4 상세 `SupportDetailView`

위에서 아래로: 뒤로(`ICON_BTN_CLS`, `aria-label`) + `#번호` + `TicketStatusBadge` md → 제목(`h1 text-xl sm:text-2xl font-bold break-words`) → 분류 · 접수 시각(`text-xs text-muted-foreground tabular-nums`) → 안내 띠 → `MessageThread` → `ReplyBox` → 닫기/다시 열기.

- **안내 띠**(상태별 한 줄, `role="status"`): `waiting_user`만 amber 띠로 눈에 띄게, 나머지는 `text-sm text-muted-foreground`.
- `MessageThread`: `ol.space-y-3`, `aria-label="대화"`. 말풍선은 좌우로 가르지 않고 **왼쪽 정렬 한 줄**로 쌓고 보낸 사람 이름표로 가른다(좁은 화면에서 긴 글이 좁아지지 않게).
  - 농가: `rounded-xl border border-border bg-card p-3`, 이름표 "나".
  - 담당자: `rounded-xl border border-brand-a25 bg-brand-a10 p-3`, 이름표 `Headset` + "Farm365 담당자".
  - 시스템: 가운데 `text-xs text-muted-foreground`(상태가 바뀐 기록).
  - 첫 말풍선은 요청 본문(`body`)이다. 시각은 `text-xs tabular-nums`, 절대 시각(`YYYY-MM-DD HH:mm`, 서울).
  - 새 글이 오면 목록 끝으로 스크롤하되 `prefers-reduced-motion`이면 `behavior: "auto"`.
- `ReplyBox`: `Textarea rows={3}` + "답글 보내기"(`CTA_CLS`). `Label`은 보이게 둔다("답글"). `resolved`·`closed`에서는 입력 칸을 그리지 않는다. 예외: 보낸 답글이 "그 사이 닫혔다"(409 `closed_no_reply`)로 거절된 뒤에는 칸을 남긴다 — 최신 상태를 다시 받아 요청이 닫힘으로 바뀌어도 쓰던 글과 거절된 까닭(보는 사람의 언어)이 그대로 보이고, '다시 열기'를 누른 뒤 그대로 보낼 수 있다.
- **닫기**: `variant="outline"` "이 요청 닫기" → 확인 `Dialog`("이 요청을 닫을까요? / 닫은 뒤에도 14일 동안은 다시 열 수 있습니다." [취소] [닫기]). **다시 열기**: 닫은 지 14일 안이면 `variant="outline"` "다시 열기", 지났으면 단추 대신 "닫은 지 14일이 지나 다시 열 수 없습니다. 새 요청을 내 주세요." + "새 요청" 링크.
- 첨부된 진단은 농가에게 원문을 보여 주지 않는다. 첫 말풍선 아래에 `Paperclip` + "요청할 때의 연동 상태가 함께 전달되었습니다." 한 줄만 둔다.

**390px**: `ReplyBox`는 대화 아래에 그대로 둔다(화면 아래 고정하지 않는다 — 하단 메뉴와 겹친다). 단추 `w-full`. **≥1024px**: `max-w-3xl`, 단추 `sm:w-auto` 오른쪽 정렬.

대화는 30초마다 다시 받는다(`useAutoRefresh(reload, 30, !mock)`). 입력 중인 글은 건드리지 않는다.

### 2.5 상태별 문구

| 자리 | ko | en |
|---|---|---|
| 준비 중(503) | A/S 요청 화면을 준비하고 있습니다 / 곧 열립니다. 급한 일은 설정의 고객 지원 연락처로 알려 주세요. | The service request screen is being set up / It will open soon. For anything urgent, use the support contact in Settings. |
| 요청 없음 | 아직 낸 요청이 없습니다 / 값이 안 들어오거나 이상하면 여기서 알려 주세요. 연동 상태가 함께 전달되어 빨리 확인할 수 있습니다. [새 요청] | No requests yet / If data stops or looks wrong, tell us here. The link status is sent along so we can check quickly. [New request] |
| 없는 요청(404) | 요청을 찾을 수 없습니다 / 지워졌거나 다른 농장의 요청입니다. [목록으로] | Request not found / It was removed or belongs to another farm. [Back to list] |
| 안내 `open` | 요청이 접수되었습니다. 담당자가 확인하면 알려 드립니다. | Your request was received. We will let you know when someone picks it up. |
| 안내 `in_progress` | 담당자가 확인하고 있습니다. | Our team is looking into it. |
| 안내 `waiting_user` | 담당자가 답변을 기다리고 있습니다. 아래에 답글을 남겨 주세요. | Our team is waiting for your reply. Please answer below. |
| 안내 `resolved` | 해결된 요청입니다. 같은 문제가 다시 생기면 다시 열어 주세요. | This request is resolved. Reopen it if the problem comes back. |
| 안내 `closed` | 닫힌 요청입니다. | This request is closed. |
| 테스트 계정 띠 | 체험 계정이라 예시 요청을 보여 드립니다. 여기서 보낸 글은 저장되지 않습니다. | This is a demo account, so sample requests are shown. Anything you send here is not saved. |

## 3. 운영자 `/admin/support`, `/admin/support/[id]`, `/admin/integration`

한국어 전용(사전 없음, 문구를 파일에 직접 쓴다 — 콘솔 기존 관례). 색은 중립. 셸 머리(`h1`)가 메뉴 라벨을 이미 띄우므로 뷰의 제목은 `h2 … lg:sr-only`(`users-view.tsx`와 같다).

### 3.1 파일

```
app/(admin)/admin/support/page.tsx            3줄 래퍼
app/(admin)/admin/support/[id]/page.tsx       async, await params
app/(admin)/admin/integration/page.tsx        3줄 래퍼
components/admin/support/
  support-queue-view.tsx      AdminSupportQueueView — 목록·필터·미처리 건수
  support-ticket-view.tsx     AdminSupportTicketView — 한 건 처리
  ticket-controls.tsx         TicketControls — 상태·우선순위·담당
  diagnostics-compare.tsx     DiagnosticsCompare — 요청 때 진단 ↔ 지금 상태
  integration-fleet-view.tsx  AdminIntegrationFleetView — 모든 농장의 연동 상태
  parts.tsx                   TicketStatusDot, PriorityBadge, LinkStateDot, elapsedLabel
  mock.ts                     테스트·모니터 계정용 목 자료
```

메뉴: `AdminPageKey`에 `support`("A/S 요청", `LifeBuoy`)와 `integration`("연동 관제", `Cable`)을 더한다. `support` 라벨 옆에 미처리(`open`) 건수를 `NeutralBadge strong`으로 띄운다 — 웹푸시가 안 가는 경우의 보완이다(설계서 10장).

### 3.2 목록 `AdminSupportQueueView`

- 머리 줄: "미처리 N건 · 전체 M건"(`tabular-nums`) + "새로고침"(`RefreshCw`, `min-h-[44px]`).
- 필터 줄(`flex flex-col sm:flex-row gap-2`): 검색 `Input type="search"`(제목·농장·번호, `aria-label`), 상태 `select`(전체 / 접수됨 / 확인 중 / 답변 기다림 / 해결됨 / 닫힘, 기본 "열린 요청만"). `select`는 `users-view.tsx`의 것과 같은 클래스에 `min-h-[44px]`를 더한다.
- **390px**: `ul.divide-y` 카드 목록 — 번호·`TicketStatusDot`·`PriorityBadge` / 제목 / 농장명 · 요청자(가린 이메일) · 경과.
- **≥640px**: 표(`table`, `th scope="col"`): 번호 · 상태 · 우선순위 · 제목 · 농장 · 요청자 · 담당 · 접수 후 경과 · 마지막 변경. 줄 전체가 링크.
- 경과(`elapsedLabel`): `first_response_at`이 없으면 접수 후 시간. 4시간 넘으면 `TONE_TEXT.warn`, 24시간 넘으면 `TONE_TEXT.danger` + "응대 지연" 글자(색만 쓰지 않는다).
- 빈 상태: `Empty` "열린 요청이 없습니다" / "조건에 맞는 요청이 없습니다". 로딩 `StatsLoading`, 오류 `LoadProblemView`(`problemOf(status)`). 503 + `setup`이면 `LoadProblemView`의 `body`를 "A/S 표가 아직 없습니다. Supabase SQL Editor에서 araon_service.sql을 실행해 주세요."로 바꾼다.

### 3.3 한 건 `AdminSupportTicketView`

**≥1024px** 2단(`grid lg:grid-cols-[minmax(0,1fr)_360px] gap-4`): 왼쪽 = 요청 본문 + 대화 + 답글, 오른쪽 = 처리 + 진단. **390px**: 처리 → 대화 → 답글 → 진단 순으로 한 줄(진단은 `Section` 안 접이, 기본 접힘).

- 머리: `← 목록`(링크, `min-h-[44px]`), `#번호`(`font-mono`), 제목, 농장명(→ `/admin/users/<user_id>` 링크), 요청자 가린 이메일, 연락처(있으면 `CopyButton`).
- `TicketControls`(`Section icon={SlidersHorizontal} title="처리"`): 상태 `select`, 우선순위 `select`, 담당 `Input`(60자) + "저장". 바뀐 칸이 있을 때만 "저장"이 켜진다. 저장 뒤 `role="status"` "저장했습니다". `resolved`로 바꿀 때는 확인 없이 저장한다(되돌릴 수 있다). 서버 값이 바뀌어 들어오면(농가가 닫음, 새로고침) 손대지 않은 칸만 그 값을 따르고 고쳐 둔 칸은 남긴다. 그때 **고쳐 둔 칸의 서버 값도 바뀌어 있으면**(`controlConflicts`) 폼 안에 알림(`role="alert"`, 주의색)을 띄운다: "저장하지 않은 사이에 다른 곳에서 값이 바뀌었습니다." + 칸마다 "상태 — 지금 저장된 값: 닫힘 · 고쳐 둔 값: 해결됨" + 단추 두 개 "저장된 값 따르기" / "고쳐 둔 값으로 덮어쓰기". 하나를 고르기 전에는 "저장"이 꺼져 있다. 새로고침 없이 저장을 눌러도 서버가 `expected_status`로 409를 내고(설계 4.5), 화면은 최신 값을 다시 읽어 같은 알림을 띄운다.
- 진단의 요청 때 ↔ 지금 비교에서 "24시간 수신" 줄은 숫자(받은 건수·기대 건수·주기)로만 견준다. 주기의 출처 표기("(연동기 보고)")는 스냅숏에도 남기지만(`interval_source`), 그 칸이 없는 옛 스냅숏과 견줘도 숫자가 같으면 "(바뀜)"을 붙이지 않는다.
- 대화: `MessageThread`를 다시 쓰되 `variant="admin"`(brand 색 없이 `bg-muted`), 내부 메모는 `border-dashed border-foreground/40 bg-muted` + `Lock` + 이름표 "내부 메모 — 농가에게 보이지 않음".
- 답글: `ReplyBox` + **보낼 곳 고르기**(`role="radiogroup"` 단추 2개: "농가에게 답글" / "내부 메모"). 기본은 "농가에게 답글". 내부 메모를 고르면 입력 칸 테두리가 점선으로 바뀌고 버튼 글자가 "메모 남기기"로 바뀐다 — 잘못 보내는 사고를 색이 아니라 글자와 테두리로 막는다. 농가에게 답글일 때 버튼 아래에 "보내면 농가에게 알림이 갑니다."
- `DiagnosticsCompare`(`Section icon={Stethoscope} title="연동 상태"`): 두 열 "요청할 때"(`diagnostics`, 시각 표기) / "지금"(현재 연동 상태). 줄은 기기별로 `LinkStateDot` + 마지막 수신 + 24시간 수신율 + 밀린 줄 + 거절 누계 + 시계 차이 + 버전 + `last_error`(원문, `font-mono text-xs break-all`). 두 열의 값이 다르면 "지금" 쪽을 `font-semibold`로 하고 앞에 "→"를 둔다. 390px에서는 열을 나란히 두지 않고 기기마다 "요청할 때 → 지금"을 위아래로 쌓는다. 맨 아래 "원문 보기"(접이, `pre` + `maskSecrets` 적용 뒤 `JSON.stringify`) + `CopyButton`.

### 3.4 `/admin/integration` `AdminIntegrationFleetView`

- 머리: `StatusChip` 4개(정상 / 늦어짐 / 끊김 / 아직) + "새로고침". 60초 자동 새로고침.
- 필터: 검색(농장명), "문제 있는 농장만" 단추(`aria-pressed`, 기본 켬).
- 목록은 농장 단위. **390px** 카드, **≥640px** 표: 농장 · 기기 수 · 정상/늦어짐/끊김/아직(`tabular-nums`, 0은 `text-muted-foreground`) · 가장 오래된 끊김 · 밀린 줄 합계 · 경고(코드 그대로 `NeutralBadge`: `backlog`, `config_error`, `clock_skew`, `rejected`) · 열린 요청(있으면 `#번호` 링크).
- 줄을 누르면 그 자리에서 펼쳐(`aria-expanded`) 기기별 줄을 보인다(3.3의 진단 줄과 같은 모양). 정렬: 끊김 수 → 늦어짐 수 → 농장명.
- 빈 상태: `Empty` "연동기로 붙은 농장이 아직 없습니다" / 필터 결과 0이면 "문제 있는 농장이 없습니다".

## 4. 엣지 앱 설정 화면 `integrations/araon/edge-app/www/`

아라온실 웹 셸 안에서 열리는 평범한 HTML·JS다. React·Tailwind·번들러를 쓰지 않는다. 쓰는 사람은 **설치 기사**(농가가 아니다) — 기술 용어를 써도 되지만, 온실 현장의 태블릿·휴대폰에서 장갑 낀 손으로 누른다.

### 4.1 파일

```
edge-app/www/index.html           뼈대: toolkits css → <_session /> → toolkits js → app.js (예제 service-provider.html 순서)
edge-app/www/assets/css/app.css   이 화면 전용 스타일(아래 토큰)
edge-app/www/assets/js/app.js     화면 동작 — 전역을 만들지 않는 IIFE 하나
edge-app/www/assets/js/api.js     app.ajax 를 감싼 call(method, path, body) → Promise. PROCESS 상태는 건너뛴다
```

### 4.2 모양

셸의 `ag.toolkits.css`가 바탕을 정하므로 그 위에 **`.f365-` 접두사 클래스만** 더한다(셸 스타일과 부딪히지 않게). 값은 Farm365 농업 모드와 맞춘다.

```css
.f365 { --f-brand:#15803D; --f-brand-hover:#16A34A; --f-ink:#0F1F45; --f-bg:#F2F5FB; --f-line:#D8DEEA;
        --f-ok:#059669; --f-warn:#B45309; --f-bad:#DC2626; --f-mute:#5B6478;
        font-family:"Pretendard Variable",Pretendard,system-ui,sans-serif; color:var(--f-ink); }
```

- 글꼴 파일을 묶음에 넣지 않는다(엣지 서버는 인터넷이 없을 수 있다) — 시스템 글꼴로 떨어진다. 숫자·키·시설코드는 `font-family: ui-monospace, monospace`.
- 폭: `max-width: 880px; margin: 0 auto; padding: 16px`. 구역은 `.f365-card`(흰 바탕, `1px solid var(--f-line)`, `border-radius: 12px`, `padding: 16px`), 구역 사이 `16px`. 그림자 없음.
- 입력·단추 `min-height: 44px; font-size: 16px`(iOS 확대 방지). 초점 `outline: 2px solid var(--f-brand); outline-offset: 2px` — 지우지 않는다.
- `--f-warn`은 흰 바탕에서 4.5:1을 넘는 amber-700 값이다. 상태는 색 + 기호(●/▲/■/○) + 글자.
- `@media (prefers-reduced-motion: reduce)`에서 전환을 끈다. 다크 모드는 셸을 따른다(따로 만들지 않는다).

### 4.3 구역 (설계서 5.1의 ①~⑥ 순서)

| # | 구역 `h2` | 내용 | API |
|---|---|---|---|
| ① | 연결 상태 | 큰 한 줄 판정 + 정의 목록(`dl`): 마지막으로 보낸 때 · 밀린 줄 · 거절 누계 · 마지막 오류(시각 + 문구) · 시계 차이 · 버전 · 켜진 때. 30초마다 다시 읽는다 | `GET status` |
| ② | Farm365 주소 | `input type="url"`, 기본값 표시. `https://`가 아니면 칸 아래 오류 | `GET/PUT config` |
| ③ | 기기 연결 | 장치(키 이름)마다 한 줄: 이름 · 상태("연결됨 · 키 저장됨 ●●●●" / "아직 연결하지 않았습니다") · 「Farm365와 연결」/「다시 연결」 → 6자리 코드와 남은 시간, 안내 세 줄(2번째 줄은 Farm365의 「농장·기기 관리」), 「연결 취소」(0.3.0~). 손으로 넣기는 접힌 고급 칸의 `input type="password" autocomplete="off"`. 저장한 키는 **다시 보여 주지 않는다**. 실제 문구는 `edge-app/www/assets/js/app.js`의 `TEXT` | `POST pair/start`, `GET pair/status`, `POST pair/cancel`, `PUT keys` |
| ④ | 시설코드 매핑 | 줄마다: 시설 ID · 코드 · 장치(키 이름 `select`) · 항목(`select`) · 배율(`input inputmode="decimal"`) · 삭제. 아래 "줄 추가" | `GET/PUT config` |
| ⑤ | 연결 시험 | "연결 시험" 단추 → 키마다 한 줄 결과: ● 연결됨 — 농장명 · 베드명 · 계정(가려진 값) / ■ 실패 — 이유 | `POST test` |
| ⑥ | 진단 묶음 | "진단 묶음 내려받기"(파일 `farm365-diag-YYYYMMDD-HHmm.json`) + 설명 한 줄 | `GET diagnostics` |

판정 줄(①) 문구:

| 조건 | 기호 · 색 | 문구 |
|---|---|---|
| `config_ok === false` | ■ `--f-bad` | 설정에 문제가 있어 보내지 못하고 있습니다. 아래에서 고쳐 주세요. |
| 꺼 둔 기기(`inactive`) | ■ `--f-bad` | Farm365 에서 꺼 둔 기기입니다({이름}). Farm365 의 기기 목록에서 다시 켜 주세요. 키는 바꾸지 않아도 됩니다. 그동안의 값은 지워지지 않고 기다립니다. |
| 키 오류로 쉬는 중(`key_rejected`) | ■ `--f-bad` | 기기 키가 맞지 않습니다({이름}). ③에서 「다시 연결」을 눌러 주세요. 그동안의 값은 지워지지 않고 기다립니다. |
| 키 없음(`missing`) | ■ `--f-bad` | 기기 키가 없습니다({이름}). ③에서 「Farm365와 연결」을 눌러 주세요. 그동안의 값은 지워지지 않고 기다립니다. |
| 밀린 줄 > 0 이고 시각이 앞선 줄 > 0 | ▲ `--f-warn` | 장비 시계가 앞서 있을 때 기록된 값이 {n}줄 있습니다. 기다리지 않고 보내며(기기마다 1분에 50줄쯤), 새로 잰 값이 먼저 갑니다. 이 줄들은 잰 시각이 아니라 Farm365 가 받은 시각으로 저장됩니다. 엣지 서버의 시각 설정을 확인해 주세요. |
| 밀린 줄 > 0 | ▲ `--f-warn` | 보내지 못한 값이 {n}줄 있습니다. 통신이 돌아오면 이어서 보냅니다. |
| 시계 차이 > 120초 | ▲ `--f-warn` | 이 장비의 시계가 {m}분 틀립니다. 엣지 서버의 시각 설정을 확인해 주세요. |
| 그 밖 | ● `--f-ok` | 정상입니다. 마지막으로 보낸 때 {시각}. |
| 한 번도 못 보냄 | ○ `--f-mute` | 아직 보낸 값이 없습니다. ②~④를 채운 뒤 ⑤로 시험해 주세요. |

그 밖의 문구: 저장 성공 "저장했습니다. 다시 시작하지 않아도 바로 반영됩니다." / 저장 실패 "저장하지 못했습니다: {사유}" / 매핑 0줄 "매핑이 없습니다. '줄 추가'로 시설코드를 넣어 주세요." / 키 안내 "키는 Farm365 → 농장·기기 관리 → 기기 연결에서 받습니다. 저장한 뒤에는 이 화면에서도 다시 볼 수 없습니다." / 진단 안내 "버전·상태·설정·최근 기록이 들어 있습니다. 기기 키는 들어 있지 않습니다. A/S 담당자에게 보내 주세요." / 삭제 확인 "이 줄을 지울까요?"(`confirm`이 아니라 줄 안에서 [지우기] [취소]로 바꿔 묻는다) / 서비스가 응답하지 않을 때 "연동 서비스가 응답하지 않습니다. 아라온실의 앱 관리에서 'Farm365 전송' 서비스가 실행 중인지 확인해 주세요. [다시 시도]".

### 4.4 배치

- **390px**: 매핑 표를 `table`로 두지 않고 줄마다 `.f365-card` 안 2열 격자(`grid-template-columns: 1fr 1fr`, 시설 ID와 코드 / 장치와 항목 / 배율과 삭제)로 쌓는다. 키 줄은 이름·상태 위, 입력·저장 아래. 저장 단추는 화면 폭.
- **≥1024px**: 매핑은 진짜 `table`(`th scope="col"`). 키 줄은 한 줄. ①의 `dl`은 2열.
- 구역마다 저장 단추가 따로 있다(②·④는 `PUT config` 한 번, ③은 키 하나씩). 페이지 전체 저장 단추를 두지 않는다 — 어느 것이 저장됐는지 헷갈린다.

### 4.5 접근성·안전

- 구역은 `<section aria-labelledby>`. 결과·저장 알림은 `aria-live="polite"`, 오류는 `role="alert"`.
- 모든 입력에 보이는 `<label for>`. 키 입력은 `aria-describedby`로 안내 문구를 잇는다.
- 서버에서 온 글(오류 문구, 농장명)은 `textContent`로만 넣는다. `innerHTML` 금지.
- 키 값을 `console`·주소·`localStorage`에 남기지 않는다. 저장이 끝나면 입력 칸을 비운다.
- 저장하지 않은 변경이 있으면 구역 제목 옆에 "저장 안 됨" 글자를 띄우고 `beforeunload`로 한 번 묻는다.
- 요청 중에는 그 단추만 `disabled` + "저장하는 중…". 15초 넘으면 실패로 보고 문구를 띄운다.

화면 언어는 한국어 하나다(아라온실 셸이 한국어). 문구는 `app.js` 맨 위 `TEXT` 객체 한 곳에 모은다.

## 5. 다국어 키

파일: `lib/i18n/agri/integration.ts`(`AgriIntegrationDict`, `agriIntegration`), `lib/i18n/agri/support.ts`(`AgriSupportDict`, `agriSupport`). `lib/i18n/agri/index.ts`의 세 곳에 `integration`, `support`로 등록한다. `Record<Locale, …>`라 **vi·id도 채워야 타입이 통과한다** — 아래 ko·en을 기준으로 구현자가 옮긴다(농가용 쉬운 말로, 기술 용어 음차 금지). 자리표시자는 `{{n}}` 꼴, `fill()`로 채운다. "다시 시도"·"불러오는 중"·농장 없음은 `common`의 기존 키를 쓴다.

메뉴(`lib/i18n/agri/nav.ts`): `integration` "연동 상태" / "Link status", `integrationDesc` "센서 값이 잘 들어오는지 확인" / "Check that sensor data is arriving", `support` "A/S 요청" / "Service requests", `supportDesc` "문제를 알리고 답변 받기" / "Report a problem and get a reply".

### 5.1 `integration`

| 키 | ko | en |
|---|---|---|
| `title` | 연동 상태 | Link status |
| `subtitle` | 온실 장비의 값이 Farm365로 잘 들어오는지 봅니다 | See whether your greenhouse data is reaching Farm365 |
| `farmSelect` / `refresh` | 농장 선택 / 새로고침 | Choose a farm / Refresh |
| `checkedAt` | {{time}}에 확인 | Checked at {{time}} |
| `refreshFailed` | 방금 새로 받지 못했습니다. 잠시 뒤 다시 받습니다. | Could not refresh just now. Trying again shortly. |
| `headline.offline` / `.delayed` / `.ok` / `.never` | 1.7 표 | 1.7 표 |
| `summary.ok` / `.delayed` / `.offline` / `.total` | 정상 / 늦어짐 / 끊김 / 전체 | Working / Delayed / Disconnected / All |
| `summary.neverSub` | 아직 안 들어옴 {{n}}대 | {{n}} with no data yet |
| `state.ok` / `.delayed` / `.offline` / `.never` / `.inactive` | 0.3 표 | 0.3 표 |
| `bedsTitle` | 베드별 상태 | Status by bed |
| `lastSeen` / `rate24h` | 마지막으로 받은 때 / 최근 24시간 | Last received / Last 24 hours |
| `rate24hAria` | 최근 24시간 수신율 {{pct}}% | {{pct}}% received in the last 24 hours |
| `rateCount` | {{got}} / {{expected}}건 | {{got}} of {{expected}} |
| `bridgeName` | 아라온실 연동기 | Araon link device |
| `neverHint` | 기기를 연결했지만 아직 값이 한 번도 오지 않았습니다. 설치가 끝났는데도 이렇다면 A/S를 요청해 주세요. | The device is connected but no data has arrived yet. If installation is finished, please request service. |
| `inactiveHint` | 이 기기는 꺼 두었습니다. 농장·기기 관리에서 다시 켤 수 있습니다. | This device is turned off. You can turn it on in Farms & devices. |
| `manageDevices` | 농장·기기 관리 | Farms & devices |
| `warning.backlog.title` / `.body` (그리고 `config_error`, `clock_skew`, `rejected`) | 1.4 표 | 1.4 표 |
| `eventsTitle` | 최근에 있었던 일 | Recent activity |
| `eventsEmpty` | 기록된 일이 없습니다 | Nothing has been recorded |
| `event.offline` … `event.clock_skew` (6개) | 1.5 표 | 1.5 표 |
| `supportBanner` | 값이 계속 안 들어오면 저희가 원격으로 확인해 드립니다. 지금 상태가 함께 전달됩니다. | If data still does not arrive, we can check remotely. The current status is sent along. |
| `supportCta` | A/S 요청하기 | Request service |
| `setupTitle` / `setupMsg` | 1.7 표 | 1.7 표 |
| `noDevicesTitle` / `noDevicesMsg` / `noDevicesCta` | 1.7 표 | 1.7 표 |
| `mockNote` | 체험 계정이라 예시 자료를 보여 드립니다. | This is a demo account, so sample data is shown. |

### 5.2 `support`

| 키 | ko | en |
|---|---|---|
| `title` | A/S 요청 | Service requests |
| `subtitle` | 문제를 알려 주시면 담당자가 확인하고 답해 드립니다 | Tell us about a problem and our team will reply |
| `newRequest` / `backAria` | 새 요청 / 요청 목록으로 | New request / Back to requests |
| `unread` | 새 답변 | New reply |
| `pastTitle` | 지난 요청 ({{n}}) | Past requests ({{n}}) |
| `limitReached` | 열려 있는 요청이 10건입니다. 끝난 요청을 닫으면 새로 낼 수 있습니다. | You have 10 open requests. Close finished ones to send a new one. |
| `ownerOnly` | A/S 요청은 농장 주인만 낼 수 있습니다. | Only the farm owner can send service requests. |
| `status.open` … `status.closed` (5개) | 0.3 표 | 0.3 표 |
| `hint.open` … `hint.closed` (5개) | 2.5 표의 안내 | 2.5 표 |
| `category.connection` … `category.other` (5개) | 2.3 표 | 2.3 표 |
| `form.dialogTitle` | 새 A/S 요청 | New service request |
| `form.category` | 어떤 문제인가요? | What is the problem? |
| `form.title` | 제목 | Title |
| `form.titlePlaceholder` | 예: 물 온도 값이 어제부터 안 들어와요 | e.g. Water temperature stopped coming in yesterday |
| `form.body` | 자세한 내용 | Details |
| `form.bodyHelp` | 언제부터, 어느 베드에서, 무엇이 이상한지 적어 주세요. | Tell us since when, in which bed, and what looks wrong. |
| `form.contact` | 회신 받을 연락처 (선택) | Contact for replies (optional) |
| `form.contactHelp` | 전화번호나 이메일. 비워 두면 이 화면과 알림으로 답해 드립니다. | Phone or email. If empty, we reply here and by notification. |
| `form.diagNote` | 지금의 연동 상태가 함께 전달됩니다. 비밀번호나 기기 키는 포함되지 않습니다. | The current link status is sent along. Passwords and device keys are not included. |
| `form.submit` / `form.submitting` | 요청 보내기 / 보내는 중… | Send request / Sending… |
| `form.cancel` / `form.required` | 취소 / 꼭 넣어 주세요. | Cancel / This is required. |
| `form.tooLong` | {{max}}자까지 쓸 수 있습니다. | Up to {{max}} characters. |
| `form.failed` | 보내지 못했습니다. 잠시 뒤 다시 시도해 주세요. | Could not send. Please try again shortly. |
| `created` | 요청이 접수되었습니다. 번호는 #{{no}} 입니다. | Your request was received. Its number is #{{no}}. |
| `receivedAt` | {{time}} 접수 | Received {{time}} |
| `thread.aria` | 대화 | Conversation |
| `thread.me` / `.operator` / `.system` | 나 / Farm365 담당자 / 알림 | Me / Farm365 support / Notice |
| `thread.diagAttached` | 요청할 때의 연동 상태가 함께 전달되었습니다. | The link status at the time of the request was sent along. |
| `reply.label` / `.placeholder` | 답글 / 답글을 적어 주세요 | Reply / Write your reply |
| `reply.send` / `.sending` | 답글 보내기 / 보내는 중… | Send reply / Sending… |
| `close.button` / `.title` / `.body` / `.confirm` | 이 요청 닫기 / 이 요청을 닫을까요? / 닫은 뒤에도 14일 동안은 다시 열 수 있습니다. / 닫기 | Close this request / Close this request? / You can reopen it for 14 days after closing. / Close |
| `reopen.button` / `.expired` | 다시 열기 / 닫은 지 14일이 지나 다시 열 수 없습니다. 새 요청을 내 주세요. | Reopen / It has been more than 14 days since this was closed. Please send a new request. |
| `emptyTitle` / `emptyMsg` | 2.5 표 | 2.5 표 |
| `notFoundTitle` / `notFoundMsg` / `notFoundCta` | 2.5 표 | 2.5 표 |
| `setupTitle` / `setupMsg` | 2.5 표 | 2.5 표 |
| `mockNote` | 2.5 표 | 2.5 표 |

용어 약속(네 언어 공통): "하트비트"·"브리지"·"outbox"·"동기화" 같은 말은 농가 화면에 쓰지 않는다. 브리지 = "연동기", 수신 = "값이 들어온다", outbox 대기 = "아직 못 보낸 값", 하트비트 = 쓰지 않음(상태로만 보인다).

## 6. 다른 파일에 필요한 것 (수아 몫이 아님)

| 파일 | 필요한 변경 |
|---|---|
| `lib/agri-route.ts` | `AGRI_ROUTES`·`AGRI_ONLY_ROUTES`에 `/integration`, `/support` |
| `components/layout/sidebar.tsx`, `bottom-nav.tsx`, `header.tsx`, `search-panel.tsx` | `AGRI_MONITOR_NAV`·`AGRI_MORE`·`agriPageLabels`·검색 항목에 두 화면(아이콘 `Cable`, `LifeBuoy`). `scripts/check-nav-parity.mjs` 통과 확인 |
| `lib/admin-access.ts`, `components/admin/admin-nav.tsx` | `AdminPageKey`·`adminAccess()`·`ADMIN_PAGES`·`META`에 `support`, `integration`. 메뉴의 미처리 건수 배지 |
| `lib/mock-data.ts` | `MOCK_AGRI_INTEGRATION`, `MOCK_SUPPORT_REQUESTS`(0.5) |
| `components/agri/dashboard/environment-card.tsx` | 끊김 안내(`ed.stale`) 옆에 "연동 상태 보기" 링크(→ `/farm365/integration`) — 선택 |
| API(4.3) | `devices[].warnings: string[]`가 기기별로 실린다는 전제로 그렸다. `rejected` 경고에 쓸 건수는 `heartbeat.rejected_count`, 시계는 `heartbeat.clock_skew_s` |
| API(4.4) | 10건 초과 응답의 상태 코드를 정해 달라(화면은 409·429 둘 다 같은 문구로 받는다). 404는 `notFound*` 문구로 받는다 |

## 7. 확인하지 못한 것

- 화면을 실제로 그려 보지 않았다(명령 실행 권한 없음). 390px 넘침·대비는 구현 뒤 서연·태양이 확인해야 한다. 특히 `text-sky-800`/`bg-sky-500/15`와 `--f-warn`의 대비.
- 아라온실 셸의 `ag.toolkits.css`가 어떤 기본 스타일을 주는지 읽지 못했다. `.f365-` 접두사로 부딪힘을 피했지만 실제 셸 안에서의 모습은 확인이 필요하다.
- vi·id 번역문은 쓰지 않았다(구현자 몫).
