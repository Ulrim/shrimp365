/**
 * Farm365 도메인 판정 검증 — lib/brand.ts
 *
 *   npm run verify:brand
 *
 * 확인하는 것
 *   · 허용 목록(NEXT_PUBLIC_FARM_HOSTS)에 있는 Host 만 Farm365 — 대소문자·끝의 점은 무시, 포트는 구분
 *   · 목록이 비어 있으면 어떤 Host 든 Shrimp365(도메인을 사기 전 = 지금과 같음)
 *   · 메일 링크·소셜 로그인의 돌아올 주소가 남의 도메인으로 새지 않는다
 *   · Farm365 도메인에서 열어 둘 주소와 Shrimp365 로 보낼 주소
 */

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const outDir = mkdtempSync(join(tmpdir(), "brand-"))
let passed = 0
const failures = []
const VERBOSE = process.env.VERBOSE === "1"
function check(name, fn) {
  try { fn(); passed++; if (VERBOSE) console.log(`  ✓ ${name}`) } catch (e) { failures.push(`${name}: ${e.message}`) }
}

try {
  execFileSync("npx", [
    "tsc", join(ROOT, "lib/brand.ts"),
    "--outDir", outDir, "--module", "commonjs", "--target", "es2022",
    "--moduleResolution", "node", "--strict", "--skipLibCheck",
  ], { stdio: "inherit", cwd: ROOT })

  // 정식 주소는 모듈을 불러올 때 읽으므로 먼저 정한다.
  process.env.NEXT_PUBLIC_SITE_URL = "https://www.shrimp365.kr"
  process.env.NEXT_PUBLIC_FARM_SITE_URL = "https://www.farm365.kr/"
  delete process.env.NEXT_PUBLIC_FARM_HOSTS
  const require = createRequire(join(outDir, "x.cjs"))
  const b = require(join(outDir, "brand.js"))
  const HOSTS = b.farmHosts("www.farm365.kr, farm365.kr ,farm365.local:3000")

  // ── 판정 ──────────────────────────────────────────────────────────────
  check("목록 파싱 — 공백·대소문자 정리, 빈 칸 버림", () => {
    assert.deepEqual(b.farmHosts(" WWW.Farm365.kr,, farm365.kr. "), ["www.farm365.kr", "farm365.kr"])
    assert.deepEqual(b.farmHosts(""), [])
    assert.deepEqual(b.farmHosts(undefined), [])
  })
  check("목록이 비면(환경변수 없음) 모든 Host 가 Shrimp365", () => {
    for (const h of ["www.farm365.kr", "farm365.kr", "www.shrimp365.kr", "localhost:3000", null, ""]) {
      assert.equal(b.brandFromHost(h), "shrimp365", String(h))
    }
  })
  check("목록에 있는 Host 만 Farm365", () => {
    assert.equal(b.brandFromHost("www.farm365.kr", HOSTS), "farm365")
    assert.equal(b.brandFromHost("FARM365.KR.", HOSTS), "farm365")
    assert.equal(b.brandFromHost("farm365.local:3000", HOSTS), "farm365")
  })
  check("비슷한 Host 는 Shrimp365 — 접미사·접두사·포트 차이", () => {
    for (const h of ["evil-farm365.kr", "farm365.kr.evil.com", "www.farm365.kr:8443", "farm365.local", "sub.www.farm365.kr"]) {
      assert.equal(b.brandFromHost(h, HOSTS), "shrimp365", h)
    }
  })
  check("브랜드 정보 — 정식 주소 끝의 / 제거, 모르는 값은 Shrimp365", () => {
    assert.equal(b.BRANDS.farm365.origin, "https://www.farm365.kr")
    assert.equal(b.brandInfo("farm365").home, "/farm365/home")
    assert.equal(b.brandInfo("x").brand, "shrimp365")
    assert.equal(b.parseBrand("FARM365"), "shrimp365")
  })

  // ── 돌아올 주소 ────────────────────────────────────────────────────────
  check("돌아올 주소 — 두 정식 주소·허용 Host·로컬은 그대로", () => {
    assert.equal(b.returnOrigin("https://www.farm365.kr", HOSTS), "https://www.farm365.kr")
    assert.equal(b.returnOrigin("https://www.shrimp365.kr", HOSTS), "https://www.shrimp365.kr")
    assert.equal(b.returnOrigin("https://farm365.kr", HOSTS), "https://farm365.kr")
    assert.equal(b.returnOrigin("http://localhost:3000", HOSTS), "http://localhost:3000")
  })
  check("돌아올 주소 — 모르는 도메인·잘못된 값은 Shrimp365 정식 주소", () => {
    for (const o of ["https://evil.example", "https://farm365.kr.evil.com", "not a url", null, ""]) {
      assert.equal(b.returnOrigin(o, HOSTS), "https://www.shrimp365.kr", String(o))
    }
  })
  check("서버 콜백 주소 — Farm365 Host 면 Farm365, 아니면 전과 같이 NEXT_PUBLIC_SITE_URL", () => {
    assert.equal(b.serverSiteUrl("www.farm365.kr", "https://www.farm365.kr", HOSTS), "https://www.farm365.kr")
    // 미리보기·로컬 호스트는 자기 주소로(상태·세션 쿠키가 그 호스트에 있다)
    assert.equal(b.serverSiteUrl("farm365.local:3000", "http://farm365.local:3000", HOSTS), "http://farm365.local:3000")
    assert.equal(b.serverSiteUrl("www.shrimp365.kr", "https://www.shrimp365.kr", HOSTS), "https://www.shrimp365.kr")
    assert.equal(b.serverSiteUrl("evil.example", "https://evil.example", HOSTS), "https://www.shrimp365.kr")
  })

  check("www 유무만 다른 호스트는 정식 주소로, 미리보기·로컬은 그대로", () => {
    assert.equal(b.farmCanonicalRedirect("farm365.kr"), "https://www.farm365.kr")
    assert.equal(b.farmCanonicalRedirect("FARM365.KR."), "https://www.farm365.kr")
    assert.equal(b.farmCanonicalRedirect("www.farm365.kr"), null)
    assert.equal(b.farmCanonicalRedirect("farm365.local:3000"), null)
    assert.equal(b.farmCanonicalRedirect("preview-farm365.vercel.app"), null)
    assert.equal(b.farmCanonicalRedirect(null), null)
  })
  check("공용 문서는 임시 이동(307) 대상, 새우 콘텐츠는 아님", () => {
    for (const p of ["/terms", "/privacy", "/pricing", "/guide", "/guide/x"]) assert.equal(b.isTemporaryOnFarm(p), true, p)
    for (const p of ["/cardnews", "/en", "/board", "/home", "/termsx"]) assert.equal(b.isTemporaryOnFarm(p), false, p)
  })

  // ── Farm365 도메인에서 열어 둘 주소 ────────────────────────────────────
  check("열어 둘 주소 — 랜딩·농업 화면·인증·함께 쓰는 화면·정적 파일", () => {
    for (const p of ["/", "/farm365/home", "/farm365/forecast", "/login", "/signup", "/auth/callback",
      "/auth/naver/callback", "/verify-email", "/forgot-password", "/reset-password", "/onboarding", "/help",
      "/admin/users", "/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/opengraph-image",
      "/sw.js", "/icons/icon-192.png", "/landing/farm365/hero.webp", "/fonts/PretendardVariable.subset.woff2"]) {
      assert.equal(b.isOpenOnFarm(p), true, p)
    }
  })
  check("보낼 주소 — 새우 화면·새우 공개 콘텐츠·언어판", () => {
    for (const p of ["/home", "/dashboard", "/water-quality", "/journal", "/cardnews", "/cardnews/abc",
      "/board", "/guide", "/pricing", "/en", "/vi/guide", "/demo", "/3d/muan", "/farm365x", "/loginx", "/terms", "/privacy"]) {
      assert.equal(b.isOpenOnFarm(p), false, p)
    }
  })
} finally {
  rmSync(outDir, { recursive: true, force: true })
}

if (failures.length) {
  console.error(`\n✗ ${failures.length}건 실패 (통과 ${passed})`)
  for (const f of failures) console.error("  - " + f)
  process.exit(1)
}
console.log(`✓ Farm365 도메인 판정 ${passed}건 통과`)
