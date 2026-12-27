# Farm365 전용 도메인·랜딩 설계서

- 작성: 민준 (PM·아키텍트) · 2026-12-12
- 상태: **구현 완료(2026-12-12) — 도메인 구입·DNS·외부 설정(8장)만 남음.** 결정은 권고안대로: D2 `/farm365/…` 유지, D3 안내 띠만, D4 사례 영역 꺼 둠(SHOW_CASE_STUDIES=false)
- 선행: `mode-split.md`(화면 모드 분리, Farm365 이름 결정), `farm365-main-panel.md`
- 다음: 수아(랜딩 시안) → 서연(호스트 분기·인증·PWA·SEO) → 태양(검수) → 사람(도메인 구입·DNS·배포)

## 1. 목표와 범위

Farm365(스마트팜)를 **별도 제품처럼 보이게** 한다. 농업 고객(다움랩스 등)이 처음 보는 주소·랜딩·앱
이름·로그인 화면이 Farm365 여야 한다. 지금은 `www.shrimp365.kr` 랜딩(새우 양식)을 거쳐 들어온다.

**코드·DB·배포는 나누지 않는다.** 같은 Next 앱, 같은 Supabase 를 쓰고, 들어온 **도메인(Host)으로
브랜드를 가른다.** 저장소·DB 완전 분리는 하지 않는다. 그 판단 근거는 2026-12-12 검토
(공유 부분 — 인증·센서 수신·장비·관리자·결제 — 을 두 벌로 만드는 비용이 크다)에 따른다.

| 포함 | 제외 |
|---|---|
| Farm365 도메인 연결, 도메인별 브랜드 판정 | 저장소·DB·배포 분리 |
| Farm365 랜딩(한국어), 로그인·가입 화면 브랜딩 | 영어·베트남어·인니어 Farm365 랜딩(2차) |
| 도메인별 PWA 이름·아이콘·테마색, 메타·OG·사이트맵·robots | 카드뉴스 브랜드 분리(2차, 아래 7-4) |
| 인증 메일·네이버 로그인의 돌아올 주소를 도메인별로 | 두 도메인 사이 자동 로그인(SSO) |
| 기존 농업 사용자 안내 | 장비(라즈베리파이) 펌웨어 변경 |

## 2. 사람 결정 필요

| # | 결정 | 권고 | 왜 |
|---|---|---|---|
| D1 | **도메인 이름** — 예: `farm365.kr`, `farm365.co.kr`, `www.` 붙임 여부 | `farm365.kr` + `www.farm365.kr`(주 주소 `www`) | shrimp365 와 같은 꼴(`www.shrimp365.kr`). 구입 가능 여부·상표 확인은 사람이 한다 |
| D2 | **Farm365 주소에서 화면 경로** — `farm365.kr/farm365/home` 유지 vs `farm365.kr/home` | **1차는 `/farm365/…` 유지**, 2차에 접두사 제거 검토 | 농업 화면 20개 컴포넌트가 `/farm365/…` 를 직접 쓴다. 1차에서 바꾸면 회귀 범위가 커진다(5-2) |
| D3 | **기존 농업 사용자를 새 도메인으로 보낼지** | **1차: 안내만**(배너), 강제 이동 안 함 | 로그인은 도메인마다 따로다(5-3). 강제로 보내면 모두 다시 로그인해야 한다 |
| D4 | **랜딩에 실증·고객 사례를 실을지** — 나주 노지 대파 실증, 다움랩스 | 실증 과제명은 발주기관 표기 규칙 확인 후, 고객사명은 **동의서 받은 뒤에만** | 공개 페이지에 고객·과제를 허락 없이 싣지 않는다 |

## 3. 구조 — 한 앱, 도메인으로 브랜드 판정

```
www.shrimp365.kr ─┐                         ┌─ Shrimp365 랜딩·브랜드
                  ├─ 같은 Next 앱 ─ middleware ─┤
www.farm365.kr  ──┘   (Host 판정)            └─ Farm365 랜딩·브랜드
                         │
                    같은 Supabase · 같은 /api (장비·센서 수신 그대로)
```

### 3-1. 브랜드 판정 (`lib/brand.ts`, 신규)

```ts
export type Brand = "shrimp365" | "farm365"
export const BRANDS = {
  shrimp365: { name: "Shrimp365", origin: process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.shrimp365.kr", theme: "#1E40AF", home: "/home" },
  farm365:   { name: "Farm365",   origin: process.env.NEXT_PUBLIC_FARM_SITE_URL ?? "https://www.farm365.kr", theme: "#15803D", home: "/farm365/home" },
}
export function brandFromHost(host: string | null): Brand   // farm365 도메인 목록에 있으면 farm365, 아니면 shrimp365
```

- **허용 목록으로만 판정한다**(`NEXT_PUBLIC_FARM_HOSTS`, 쉼표 구분 — 운영 도메인·미리보기 도메인).
  Host 헤더는 요청자가 바꿀 수 있으므로, 목록 밖의 Host 는 모두 Shrimp365 로 본다.
- 미들웨어가 판정 결과를 요청 헤더 `x-brand` 로 넘긴다(지금 `x-locale` 을 넘기는 방식과 같다).
  서버 컴포넌트·`generateMetadata`·라우트 핸들러는 `headers().get("x-brand")` 로 읽는다.
- 브라우저는 `window.location.host` 로 같은 함수를 쓴다(`useBrand()` 훅).

### 3-2. 미들웨어 동작 (Farm365 도메인일 때만 바뀐다)

| 요청 | Shrimp365 도메인(지금과 같음) | Farm365 도메인 |
|---|---|---|
| `/` | 새우 랜딩(언어 리디렉트 포함) | **Farm365 랜딩**으로 rewrite(`/farm365-landing`) — 언어 리디렉트 안 함(1차 한국어만) |
| `/en`·`/vi`·`/id`, `/board`, `/cardnews`, `/3d`, `/mrv` | 그대로 | **`www.shrimp365.kr` 같은 경로로 308** (새우 콘텐츠를 Farm365 주소로 내보내지 않는다) |
| `/login`·`/signup`·`/forgot-password`·`/reset-password` | 그대로 | 같은 페이지, **Farm365 브랜딩**(`x-brand`) |
| 로그인 뒤 착지(`/home`) | `ui_mode` 로 `/home` 또는 `/farm365/home` | **언제나 `/farm365/home`** |
| `/farm365/*` | 그대로(보호 경로) | 그대로(보호 경로) |
| 새우 화면(`/dashboard`, `/water-quality` …) | 그대로 | **`www.shrimp365.kr` 같은 경로로 308** |
| `/api/*` | 그대로 | 그대로(장비가 어느 도메인으로 보내도 받는다) |
| `/manifest.webmanifest`, `/robots.txt`, `/sitemap.xml`, `/opengraph-image` | 새우판 | **Farm365판**(4장) |

- 공통(`/privacy`, `/terms`, `/pricing`, `/guide`)은 1차에 Shrimp365 쪽으로 308 하되,
  약관·개인정보처리방침에 Farm365 서비스명을 넣는 법무 검토가 끝나면 Farm365 판을 둔다(7-3).

## 4. 메타·검색·앱(PWA)

| 항목 | 지금 | 바꿀 것 |
|---|---|---|
| `app/layout.tsx` `metadata` | `metadataBase`·canonical·JSON-LD 가 `https://www.shrimp365.kr` 고정 | `generateMetadata` 로 바꿔 `x-brand` 에 따라 제목·설명·canonical·OG·JSON-LD(조직은 같은 CULIVER, 제품명만 다름) |
| `app/manifest.ts` | 이름 `Shrimp365`, 테마 파랑, `start_url: /home` | 브랜드별: Farm365 는 이름 `Farm365 — 스마트팜 관리`, 테마 녹색, `start_url: /farm365/home`, Farm365 아이콘(`/icons/farm365-*.png`, 수아) |
| `app/robots.ts`, `app/sitemap.ts` | `NEXT_PUBLIC_SITE_URL` 기준 | 브랜드별 BASE. Farm365 사이트맵은 랜딩·로그인·가입만(공개 페이지가 적다) |
| `app/opengraph-image.tsx` | Shrimp365 | Farm365 판 이미지 |
| 파비콘·애플 아이콘 | 공용 물방울 | 1차 공용 유지(설계서 mode-split 결정 3: 마크 공용). 2차에 Farm365 마크 검토 |
| 서비스 워커 `public/sw.js` | 오리진마다 따로 등록됨 | 코드 변경 없음. **푸시 구독은 오리진마다 다르다** — Farm365 도메인에서 알림을 받으려면 거기서 다시 '알림 켜기'(5-4) |

검색 중복 방지: 같은 페이지가 두 도메인에 뜨지 않게 3-2 의 308 이 막는다. 랜딩은 도메인마다 내용이
다르므로 중복이 아니다. Shrimp365 랜딩에는 "스마트팜은 Farm365" 링크를 하나 둔다(서로 링크, canonical 은 각자).

## 5. 로그인·세션·알림

### 5-1. 인증 메일과 소셜 로그인의 돌아올 주소 — **반드시 고칠 것**

지금 `lib/auth-context.tsx` 의 `siteUrl()` 은 `NEXT_PUBLIC_SITE_URL`(운영값 `https://www.shrimp365.kr`)을
먼저 쓴다. 그대로 두면 **Farm365 주소에서 가입해도 확인 메일·비밀번호 재설정 메일 링크가
shrimp365.kr 로 간다.** 같은 문제가 `app/auth/callback/route.ts`, `app/auth/naver/*` 에 있다.

- `siteUrl()` → `brandOrigin()`: 브라우저에서는 현재 오리진이 허용 목록(두 브랜드의 origin)에
  있으면 그것, 아니면 Shrimp365 origin. 서버 라우트는 `x-brand` 로 고른다.
- **Supabase 대시보드(사람):** Authentication → URL Configuration 의 Redirect URLs 에
  `https://www.farm365.kr/auth/callback`, `https://www.farm365.kr/reset-password` 를 더한다.
  Site URL 은 Shrimp365 그대로 둔다.
- **메일 문구(사람):** Supabase 메일 템플릿은 하나다. 제목·본문의 "Shrimp365" 를
  "Shrimp365·Farm365" 처럼 둘 다 읽히게 바꾸거나, 링크(`{{ .ConfirmationURL }}`)만 쓰고 브랜드명을 뺀다.
- **네이버 로그인(사람):** 네이버 개발자센터 애플리케이션의 서비스 URL·Callback URL 에 Farm365 도메인을 더한다.

### 5-2. 화면 경로 (D2)

1차는 `www.farm365.kr/farm365/home` 꼴을 그대로 쓴다. 접두사를 떼려면 `lib/agri-route.ts`
`AGRI_PREFIX` 를 도메인에 따라 `""` 로 바꾸고, 미들웨어가 `/home` → 내부 `/farm365/home` 으로
rewrite 해야 한다. 농업 화면이 `/farm365/…` 리터럴을 쓰는 곳(현장관리 포함)을 모두 고쳐야 하고,
새우 경로(`/home`, `/journal`)와 이름이 겹치므로 미들웨어 표가 복잡해진다. 1차 안정화 뒤 따로 설계한다.

### 5-3. 세션은 도메인마다 따로

Supabase 세션 쿠키는 도메인에 묶인다. `shrimp365.kr` 와 `farm365.kr` 는 서로 다른 도메인이라
**한쪽에서 로그인해도 다른 쪽은 로그인 전**이다. 계정(이메일·비밀번호·네이버)은 같으므로 같은
계정으로 다시 로그인하면 같은 농장·자료가 보인다. 도메인 간 자동 로그인(토큰을 넘겨 주는 SSO)은
보안 검토가 필요해 이번 범위에서 뺀다.

- Farm365 도메인에서 '양식장/스마트팜' 전환 스위치를 누르면 `www.shrimp365.kr/home` 으로 간다
  (다시 로그인이 필요할 수 있다고 안내). 새우 농장이 없는 계정에는 스위치를 숨긴다.

### 5-4. 기존 농업 사용자 (D3)

`ui_mode = agriculture` 계정이 `www.shrimp365.kr` 에 로그인하면, 농업 화면 상단에 한 번 닫을 수 있는
배너를 띄운다: "Farm365 전용 주소가 생겼습니다 — www.farm365.kr (같은 계정으로 로그인)".
강제 이동은 하지 않는다. 현장 휴대폰의 홈 화면 바로가기·알림 구독은 기존 도메인에서 그대로 돈다.

## 6. 장비·외부 연동 — 바꾸지 않는다

| 대상 | 지금 주소 | 이번 변경 |
|---|---|---|
| 수질·스마트팜 장비 업로드, 페어링(`/api/sensors/*`) | `www.shrimp365.kr` | 없음. 두 도메인 모두 같은 API 를 받는다 |
| 노지 OFDF 엣지 업로더(`OFDF_UPLOAD_URL`) | `https://www.shrimp365.kr/api/field/device/judgements` | 없음. 새 설치분부터 Farm365 주소로 적어도 된다 |
| 라즈베리파이 키오스크(`config.ini [webui] mode`) | 장비 안 화면 | 없음 |
| Vercel Cron(MRV·수요 예측 배치) | 프로젝트 단위 | 없음 |

## 7. Farm365 랜딩 (`app/farm365-landing/page.tsx` + `components/landing/farm365/*`)

### 7-1. 구성 (위에서 아래, 한국어)

1. **상단바** — Farm365 로고(공용 마크 + 'Farm365'·'SMART FARMING'), 기능·도입 사례·문의, 로그인·무료로 시작
2. **첫 화면** — 한 줄 가치("양액부터 노지 재해까지, 농장의 오늘과 다음 4주를 한 화면에서"),
   보조 문장, CTA 둘(무료로 시작 → `/signup`, 도입 상담 → 문의), 오른쪽에 실제 화면 캡처(시험 환경 표시)
3. **무엇을 하나** — 카드 4~6개, 지금 있는 기능만 적는다
   - 양액 관리: EC·pH·양액온도·DO·유량, 베드별 레시피와 이탈 알림
   - 노지 재해위험 AI: 고온·건조·강우·병해·서리 1·3시간 판단과 조치 권고(엣지 제어기)
   - 수요 예측: 발주 기록으로 향후 4주, 수확 예정과 맞댄 과부족
   - 현장관리: 작업 일보·업무 배정
   - 장비 연결: 6자리 코드 페어링, 통신이 끊겨도 현장 제어기는 혼자 돈다
4. **현장 화면** — 휴대폰·터치패널·운영자 화면 캡처 3장(라즈베리파이 증빙 캡처 재사용, 출처 표기 유지)
5. **도입 사례·실증** — D4 결정 전에는 이 구역을 비활성(플래그)으로 둔다
6. **도입 절차** — 가입 → 농장·베드 등록 → 장비 연결 → 알림 받기(4단계)
7. **자주 묻는 질문** — 장비 없이도 쓸 수 있나, 요금, 자료는 어디 저장되나, 통신이 끊기면
8. **문의·바닥글** — CULIVER INC., 사업자 정보, 약관·개인정보처리방침, "양식장은 Shrimp365" 링크

### 7-2. 쓰면 안 되는 것

- 검증하지 않은 성능 수치(정확도·절감률·수확량 증가율). 모델 성능을 적으려면 `openfield/reports/성능평가서.md`
  의 수치와 시험 조건을 같이 적는다.
- 고객사·기관 로고와 이름(D4 동의 전).
- 합성 자료로 찍은 캡처를 출처 표기 없이 쓰는 것.

### 7-3. 약관·개인정보처리방침

같은 법인(CULIVER)·같은 DB 이므로 문서는 하나로 두되 서비스명에 Farm365 를 더해야 한다.
문구는 법무 확인 뒤 수정한다(사람). 그 전까지 Farm365 랜딩 바닥글은 Shrimp365 의 문서로 링크한다.

### 7-4. 카드뉴스(2차)

`card_news` 에 브랜드 칸이 없다. Farm365 카드뉴스(노지 장비 등)를 Farm365 랜딩에 보여 주려면
`brand` 칸(기본 `shrimp365`)과 발행 스킬(`cardnews-publish`) 수정이 필요하다. 1차는 랜딩에 넣지 않는다.

## 8. 배포 (사람)

1. 도메인 구입(D1), DNS — Vercel: 프로젝트 Domains 에 `farm365.kr`·`www.farm365.kr` 추가,
   안내대로 A/CNAME 설정, 인증서 자동 발급. NAS: 리버스 프록시에 호스트 추가 + 인증서.
2. 환경변수: `NEXT_PUBLIC_FARM_SITE_URL=https://www.farm365.kr`,
   `NEXT_PUBLIC_FARM_HOSTS=www.farm365.kr,farm365.kr`(+ 미리보기 도메인).
3. Supabase Redirect URLs, 네이버 Callback URL, 메일 템플릿(5-1).
4. 배포 뒤 확인 — 9장 검수 목록을 운영 주소에서 한 번 더.

## 9. 검수 기준 (태양)

- [ ] `www.shrimp365.kr` 의 모든 공개·로그인 화면이 **이전과 같다**(랜딩·언어 리디렉트·메타·사이트맵 스냅샷 비교)
- [ ] 허용 목록 밖 Host(예: `Host: evil.example`)로 요청하면 Shrimp365 로 판정
- [ ] Farm365 도메인: `/` 는 Farm365 랜딩, 새우 화면·새우 콘텐츠는 Shrimp365 로 308, `/api/*` 는 그대로 응답
- [ ] Farm365 도메인에서 가입 → 확인 메일 링크가 Farm365 도메인으로 돌아와 `/farm365/home` 착지
- [ ] 비밀번호 재설정·네이버 로그인도 Farm365 도메인으로 돌아온다
- [ ] Farm365 도메인의 manifest·OG·canonical·robots·sitemap 이 Farm365 값
- [ ] 장비 업로드(`/api/sensors/data`, `/api/field/device/judgements`)가 두 도메인 모두에서 성공
- [ ] 랜딩: 360px 폭에서 깨지지 않음, 접근성(대비·초점·대체 텍스트), 미확인 수치·고객명 없음
- [ ] `npx tsc --noEmit`, `npm run lint`, `npm run build`

## 10. 작업 순서

| 단계 | 담당 | 산출물 |
|---|---|---|
| 0 | 사람 | D1~D4 결정, 도메인 구입 |
| 1 | 수아 | 랜딩 시안(`farm365-domain-ui.md`), Farm365 앱 아이콘·OG 이미지 |
| 2 | 서연 | `lib/brand.ts`, 미들웨어 분기, `generateMetadata`·manifest·robots·sitemap 브랜드별, 인증 돌아올 주소(5-1) |
| 3 | 서연 | 랜딩 구현(7장), 로그인·가입 화면 브랜딩, 기존 사용자 배너(5-4) |
| 4 | 태양 | 9장 검수 — Host 헤더를 바꿔 가며 로컬에서, 미리보기 도메인에서 |
| 5 | 사람 | DNS·환경변수·Supabase·네이버 설정, 배포, 운영 주소 확인 |

로컬 확인은 `/etc/hosts` 에 `127.0.0.1 farm365.local` 을 두고 `NEXT_PUBLIC_FARM_HOSTS=farm365.local:3000` 으로 띄운다.

## 11. 위험

| 위험 | 대응 |
|---|---|
| 인증 메일이 엉뚱한 도메인으로 감 | 5-1 을 2단계 첫 작업으로, 검수 항목으로 묶음 |
| 같은 계정인데 다시 로그인해야 해서 혼란 | 배너·로그인 화면에 "Shrimp365 와 같은 계정" 문구 |
| 미들웨어 분기로 새우 화면 회귀 | Farm365 Host 일 때만 새 분기를 타게 하고, Shrimp365 경로는 코드상 지금 흐름을 그대로 둔다. 9장 첫 항목 |
| 무료 날씨 API(Open-Meteo) 비상업 약관 | 도메인 분리와 무관하지만 Farm365 를 상용 제품으로 내세우는 시점이라 함께 결정(`agri-forecast.md` 3장) |
| 검색 순위 분산 | 서로 링크, canonical 각자, 새우 콘텐츠는 Farm365 로 내보내지 않음 |
