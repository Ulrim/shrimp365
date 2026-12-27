import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

// Google ad/analytics domains — only widened in CSP when AdSense is enabled.
const adsEnabled = !!process.env.NEXT_PUBLIC_ADSENSE_CLIENT
const adScript = adsEnabled
  ? " https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.googleadservices.com https://partner.googleadservices.com https://*.google.com"
  : ""
const adFrame = adsEnabled
  ? " https://googleads.g.doubleclick.net https://*.doubleclick.net https://*.google.com"
  : ""
const adImg = adsEnabled
  ? " https://*.googlesyndication.com https://*.g.doubleclick.net https://*.google.com"
  : ""
const adConnect = adsEnabled
  ? " https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.g.doubleclick.net https://*.google.com"
  : ""

// Daum(카카오) 우편번호 서비스 — 주소 검색 위젯에 필요한 도메인.
// 카카오 통합으로 daum + kakao CDN 도메인을 모두 허용해야 한다.
const daumScript = " https://t1.daumcdn.net https://*.daumcdn.net https://*.kakaocdn.net"
const daumFrame = " https://postcode.map.daum.net https://*.daum.net https://*.kakao.com"
const daumImg = " https://*.daumcdn.net https://*.daum.net https://*.kakaocdn.net https://*.kakao.com"
const daumConnect = " https://*.daumcdn.net https://*.daum.net https://*.kakaocdn.net https://dapi.kakao.com"

// OpenStreetMap 타일 — Leaflet 지도(관제센터·양식장·프로필 지도)가 지도 타일을
// <img> 로 받아 온다. CSP img-src 에 이 호스트가 없으면 타일이 전부 차단돼
// 지도가 빈 화면(회색)으로만 보인다. 항상 허용한다.
const mapImg = " https://tile.openstreetmap.org https://*.tile.openstreetmap.org"

// Google Analytics (gtag.js) — 항상 허용.
const gaScript = " https://www.googletagmanager.com"
const gaImg = " https://www.googletagmanager.com https://www.google-analytics.com https://*.google-analytics.com"
const gaConnect = " https://www.googletagmanager.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com"

// Sentry — DSN이 설정된 경우에만 정확한 ingest 호스트를 connect-src에 허용.
// (CSP가 없으면 브라우저가 에러 리포트 전송 자체를 차단해 Sentry가 조용히 무동작함)
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
const sentryIngestHost = (() => {
  if (!sentryDsn) return null
  try { return new URL(sentryDsn).host } catch { return null }
})()
const sentryConnect = sentryIngestHost ? ` https://${sentryIngestHost}` : ""

const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // 위치(geolocation)는 **자기 출처에만** 연다 — 기기 연결 때 휴대폰 위치를 장비 위치로 기록하는 것
  // (components/sensors/pair-device-dialog.tsx · device-location-button.tsx)과 농장 좌표의
  // "현재 위치로"(components/farms/coordinate-field.tsx)가 여기에 기댄다. `()` 로 막아 두면
  // 브라우저가 권한을 묻지도 않고 거부해 두 기능이 조용히 실패한다. iframe·제3자 출처는 여전히
  // 못 쓴다(self 만). 카메라·마이크는 브라우저에서 쓰는 코드가 없어 계속 막는다.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' 'unsafe-eval'${adScript}${daumScript}${gaScript}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: https://*.supabase.co${mapImg}${adImg}${daumImg}${gaImg}`,
      "font-src 'self'",
      `connect-src 'self' https://*.supabase.co wss://*.supabase.co${adConnect}${daumConnect}${gaConnect}${sentryConnect}`,
      `frame-src 'self'${adFrame}${daumFrame}`,
      "frame-ancestors 'none'",
    ].join("; "),
  },
]

const nextConfig: NextConfig = {
  // standalone은 Docker(NAS) 전용 — Vercel 환경에서는 자동 비활성화
  output: process.env.VERCEL ? undefined : "standalone",
  poweredByHeader: false,
  // 관제센터는 관리자 콘솔로 옮겼다(docs/plans/admin-console.md). 무안군 담당자에게
  // 안내된 옛 주소가 깨지지 않게 영구(308) 이동한다. 파일 시스템보다 먼저 걸리므로
  // app/ 에 /control 페이지를 두지 않는다.
  async redirects() {
    return [
      { source: "/control", destination: "/admin/control", permanent: true },
      // 스마트팜 화면 주소를 /daumlabs → /farm365 로 바꿨다. 즐겨찾기·홈 화면 바로가기·
      // 안내된 옛 주소가 깨지지 않게 영구(308) 이동한다.
      { source: "/daumlabs", destination: "/farm365", permanent: true },
      { source: "/daumlabs/:path*", destination: "/farm365/:path*", permanent: true },
    ]
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ]
  },
};

export default withSentryConfig(nextConfig, {
  // Only upload source maps if SENTRY_AUTH_TOKEN is available (CI/CD env).
  silent: true,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  automaticVercelMonitors: !!process.env.VERCEL,
});
