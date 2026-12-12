// 들어온 도메인으로 브랜드를 가른다 — Shrimp365(새우 양식) / Farm365(스마트팜).
// 설계서 docs/plans/farm365-domain.md 3장.
//
// 코드·DB·배포는 하나다. Farm365 도메인으로 들어오면 랜딩·로그인 화면·앱 이름·검색 정보가
// Farm365 이고, 그 밖의 도메인은 언제나 Shrimp365 다.
//
// ★ 허용 목록으로만 판정한다. Host 헤더는 요청자가 바꿀 수 있으므로 목록에 없는 Host 는
//   모두 Shrimp365 로 본다. 목록은 NEXT_PUBLIC_FARM_HOSTS(쉼표 구분). 비어 있으면 Farm365
//   도메인은 없는 것이다 — 도메인을 사기 전에는 지금과 똑같이 돈다.
//
// 엣지(미들웨어)·서버·브라우저가 모두 쓰므로 Node 전용 API 를 쓰지 않는다.

export type Brand = "shrimp365" | "farm365"

export interface BrandInfo {
  brand: Brand
  name: string
  /** 정식 주소(끝에 / 없음) — canonical·메일 링크·사이트맵 */
  origin: string
  /** 앱 테마색(PWA·브라우저 주소창) */
  theme: string
  /** 로그인 뒤 처음 가는 곳 */
  home: string
}

const SHRIMP_ORIGIN = trimSlash(process.env.NEXT_PUBLIC_SITE_URL || "https://www.shrimp365.kr")
const FARM_ORIGIN = trimSlash(process.env.NEXT_PUBLIC_FARM_SITE_URL || "https://www.farm365.kr")
const FARM_HOST = new URL(FARM_ORIGIN).host.toLowerCase()

export const BRANDS: Record<Brand, BrandInfo> = {
  shrimp365: { brand: "shrimp365", name: "Shrimp365", origin: SHRIMP_ORIGIN, theme: "#1E40AF", home: "/home" },
  farm365: { brand: "farm365", name: "Farm365", origin: FARM_ORIGIN, theme: "#15803D", home: "/farm365/home" },
}

/** 미들웨어가 판정 결과를 서버 컴포넌트에 넘기는 요청 헤더. */
export const BRAND_HEADER = "x-brand"

function trimSlash(s: string): string {
  return s.replace(/\/+$/, "")
}

/** 'Host' 값을 비교용으로 — 소문자, 끝의 점 제거. 포트는 남긴다(로컬 확인용 'farm365.local:3000'). */
function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "")
}

/** Farm365 로 볼 Host 목록. 운영 도메인과 미리보기 도메인을 쉼표로 적는다. */
export function farmHosts(raw: string | undefined = process.env.NEXT_PUBLIC_FARM_HOSTS): string[] {
  return (raw ?? "").split(",").map(normalizeHost).filter(Boolean)
}

export function brandFromHost(host: string | null | undefined, hosts: string[] = farmHosts()): Brand {
  if (!host) return "shrimp365"
  return hosts.includes(normalizeHost(host)) ? "farm365" : "shrimp365"
}

export function brandInfo(brand: Brand | string | null | undefined): BrandInfo {
  return brand === "farm365" ? BRANDS.farm365 : BRANDS.shrimp365
}

/** 미들웨어가 넘긴 헤더 값을 믿을 수 있는 Brand 로. 모르는 값은 Shrimp365. */
export function parseBrand(value: string | null | undefined): Brand {
  return value === "farm365" ? "farm365" : "shrimp365"
}

/**
 * 메일 링크·소셜 로그인이 돌아올 주소. 지금 오리진이 두 브랜드의 정식 주소이거나 Farm365
 * 허용 Host 면 그것을 쓰고, 아니면 Shrimp365 정식 주소. 로컬 개발(localhost)은 그대로 둔다.
 *
 * 전에는 NEXT_PUBLIC_SITE_URL(shrimp365.kr)을 무조건 먼저 써서, Farm365 에서 가입해도 확인
 * 메일 링크가 shrimp365.kr 로 갔다.
 */
export function returnOrigin(currentOrigin: string | null | undefined, hosts: string[] = farmHosts()): string {
  if (!currentOrigin) return SHRIMP_ORIGIN
  let url: URL
  try { url = new URL(currentOrigin) } catch { return SHRIMP_ORIGIN }
  const origin = trimSlash(url.origin)
  if (origin === SHRIMP_ORIGIN || origin === FARM_ORIGIN) return origin
  if (hosts.includes(normalizeHost(url.host))) return origin
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return origin
  return SHRIMP_ORIGIN
}

/**
 * 서버 라우트(인증 콜백·네이버 로그인)가 돌아갈 주소. Farm365 도메인이면 Farm365 정식 주소,
 * 아니면 전과 같이 NEXT_PUBLIC_SITE_URL, 그것도 없으면(로컬 개발) 요청의 오리진.
 */
export function serverSiteUrl(host: string | null | undefined, requestOrigin: string, hosts: string[] = farmHosts()): string {
  if (brandFromHost(host, hosts) === "farm365") {
    // 정식 호스트면 정식 주소. 미리보기·로컬처럼 허용 목록에 있는 다른 호스트는 그 호스트로 —
    // 상태 쿠키(네이버)와 세션 쿠키가 놓인 곳으로 돌아와야 하기 때문이다(허용 목록이라 안전).
    const h = normalizeHost(host!)
    if (h === FARM_HOST) return FARM_ORIGIN
    let protocol = "https:"
    try { protocol = new URL(requestOrigin).protocol } catch { /* 기본 https */ }
    return `${protocol}//${h}`
  }
  return process.env.NEXT_PUBLIC_SITE_URL || requestOrigin
}

/**
 * www 유무만 다른 Farm365 호스트(예: farm365.kr ↔ www.farm365.kr)면 정식 주소를 돌려준다 —
 * 미들웨어가 그리로 보낸다. 쿠키가 호스트마다 따로라 둘을 섞으면 로그인이 끊긴다.
 * 미리보기·로컬 호스트는 건드리지 않는다(null).
 */
export function farmCanonicalRedirect(host: string | null | undefined): string | null {
  if (!host) return null
  const h = normalizeHost(host)
  if (h === FARM_HOST) return null
  const bare = (x: string) => x.replace(/^www\./, "")
  return bare(h) === bare(FARM_HOST) ? FARM_ORIGIN : null
}

/**
 * Farm365 도메인에서 열어 두는 주소. 나머지(새우 화면·새우 공개 콘텐츠)는 Shrimp365 도메인의
 * 같은 주소로 보낸다(308) — 같은 페이지가 두 도메인에 뜨지 않게.
 *
 * '/help'·'/onboarding'·'/admin' 은 두 모드가 함께 쓰는 로그인 화면이라 열어 둔다. 보내 버리면
 * 도메인이 바뀌어 다시 로그인해야 한다(세션은 도메인마다 따로다).
 */
const FARM_OPEN_PREFIXES = [
  "/farm365", "/auth", "/login", "/signup", "/verify-email", "/forgot-password", "/reset-password",
  "/onboarding", "/help", "/admin",
]
const FARM_OPEN_EXACT = new Set([
  "/", "/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/opengraph-image", "/icon.svg", "/apple-icon.png",
])

export function isOpenOnFarm(pathname: string): boolean {
  if (FARM_OPEN_EXACT.has(pathname)) return true
  if (FARM_OPEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) return true
  // public/ 의 정적 파일(아이콘·서비스 워커·이미지·글꼴) — 마지막 조각에 확장자가 있다
  return /\/[^/]+\.[a-z0-9]{2,5}$/i.test(pathname)
}

/**
 * Farm365 판이 나중에 생길 수 있는 공용 문서. 영구 이동(308)은 브라우저가 기한 없이 기억하므로
 * 이 주소들은 임시 이동(307)으로 Shrimp365 에 보낸다.
 */
const FARM_TEMPORARY = ["/terms", "/privacy", "/pricing", "/guide"]
export function isTemporaryOnFarm(pathname: string): boolean {
  return FARM_TEMPORARY.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

/** Farm365 랜딩의 내부 경로 — 미들웨어가 Farm365 도메인의 '/' 를 이리로 rewrite 한다. */
export const FARM_LANDING_PATH = "/farm365-landing"
