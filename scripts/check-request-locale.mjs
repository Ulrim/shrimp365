// 첫 접속 언어 판정(lib/i18n 의 pickRequestLocale · primaryHeaderLocale)을 실행으로 확인한다.
//
// 왜 이 검사가 있나
// -----------------
// 미들웨어가 쿠키 없는 첫 방문자에게 언어 쿠키를 남긴다. 예전에는 접속 국가만 봐서, 한국에서
// 일하는 베트남·인도네시아 작업자의 휴대폰이 한국어로 고정됐다. 규칙을 넓히다가 반대로
// 영어 브라우저를 쓰는 한국 사용자를 영어로 보내면 안 된다 — 둘 다 조용히 틀리는 종류다.
//
//   순서: 쿠키 → 브라우저 최우선 언어(vi·id 만) → 접속 국가 → Accept-Language
//
//   실행:  node --experimental-strip-types scripts/check-request-locale.mjs
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// `@/…` 경로 별칭과, 확장자 없는 상대 경로(./ko)를 .ts 로 푼다.
registerHooks({
  resolve(specifier, context, next) {
    let base = null
    if (specifier.startsWith("@/")) base = resolve(ROOT, specifier.slice(2))
    else if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !/\.[a-z]+$/.test(specifier)) {
      base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
    }
    if (base) {
      const file = [`${base}.ts`, `${base}/index.ts`].find(existsSync)
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    return next(specifier, context)
  },
})

const { pickRequestLocale, primaryHeaderLocale } = await import("../lib/i18n/index.ts")

let failed = 0
let passed = 0
function check(name, got, want) {
  if (got === want) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; console.log(`  FAIL ${name} — ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`) }
}
const pick = (cookie, acceptLanguage, country) => pickRequestLocale({ cookie, acceptLanguage, country })

console.log("1부 — 최우선 언어")
check("vi-VN,vi;q=0.9,en;q=0.8 → vi", primaryHeaderLocale("vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"), "vi")
check("id-ID,id;q=0.9 → id", primaryHeaderLocale("id-ID,id;q=0.9,en;q=0.8"), "id")
check("옛 안드로이드 in-ID → id", primaryHeaderLocale("in-ID,in;q=0.9,en;q=0.8"), "id")
check("en-US,en;q=0.9,ko;q=0.8 → en(목록의 ko 가 아니라 맨 위)", primaryHeaderLocale("en-US,en;q=0.9,ko;q=0.8"), "en")
check("q 가 큰 쪽이 최우선 — en;q=0.5,vi;q=0.9 → vi", primaryHeaderLocale("en;q=0.5, vi;q=0.9"), "vi")
check("q 가 같으면 먼저 적힌 것 — ko,vi → ko", primaryHeaderLocale("ko,vi"), "ko")
check("q=0 은 '받지 않음' — vi;q=0,ko → ko", primaryHeaderLocale("vi;q=0, ko;q=0.8"), "ko")
check("지원하지 않는 언어(ja) → null", primaryHeaderLocale("ja-JP,ja;q=0.9,vi;q=0.8"), null)
check("* → null", primaryHeaderLocale("*"), null)
check("빈 값·null → null", primaryHeaderLocale("") ?? primaryHeaderLocale(null), null)
check("대문자·공백 — ' VI-vn ; q=1 ' → vi", primaryHeaderLocale(" VI-vn ; q=1 , en;q=0.2"), "vi")

console.log("2부 — 쿠키가 먼저")
check("쿠키 ko + 베트남어 휴대폰 + VN → ko(사용자가 고른 언어)", pick("ko", "vi-VN,vi;q=0.9", "VN"), "ko")
check("쿠키 en + KR → en", pick("en", "ko-KR,ko;q=0.9", "KR"), "en")
check("쿠키 id + KR → id", pick("id", "ko-KR", "KR"), "id")
check("모르는 쿠키 값은 무시 — xx + KR → ko", pick("xx", "ko-KR", "KR"), "ko")
check("빈 쿠키는 무시", pick("", "vi-VN", "KR"), "vi")

console.log("3부 — 한국 IP 의 외국인 작업자 휴대폰")
check("vi 휴대폰 + KR → vi", pick(null, "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7", "KR"), "vi")
check("id 휴대폰 + KR → id", pick(null, "id-ID,id;q=0.9,en-US;q=0.8", "KR"), "id")
check("in-ID 휴대폰 + KR → id", pick(null, "in-ID,in;q=0.9,en;q=0.8", "KR"), "id")
check("vi 휴대폰 + US(로밍·VPN) → vi", pick(null, "vi", "US"), "vi")

console.log("4부 — 예전과 같아야 하는 경우")
check("en-US 브라우저 + KR → ko(영어는 우선 규칙에 없다)", pick(null, "en-US,en;q=0.9", "KR"), "ko")
check("en-US 브라우저(목록에 ko) + KR → ko", pick(null, "en-US,en;q=0.9,ko;q=0.8", "KR"), "ko")
check("ko 휴대폰 + KR → ko", pick(null, "ko-KR,ko;q=0.9,en-US;q=0.8", "KR"), "ko")
check("ko 휴대폰 + VN(출장) → vi — 국가 규칙 그대로", pick(null, "ko-KR,ko;q=0.9", "VN"), "vi")
check("en 브라우저 + VN → vi", pick(null, "en-US,en;q=0.9", "VN"), "vi")
check("en 브라우저 + ID → id", pick(null, "en-US", "ID"), "id")
check("en 브라우저 + US → en", pick(null, "en-US", "US"), "en")
check("vi 가 2순위(en 최우선) + KR → ko", pick(null, "en-US,en;q=0.9,vi;q=0.8", "KR"), "ko")
check("헤더 없음 + KR → ko", pick(null, null, "KR"), "ko")

console.log("5부 — 국가를 모를 때(자체 서버·NAS 배포)는 Accept-Language")
check("ko 휴대폰 → ko", pick(null, "ko-KR,ko;q=0.9,en;q=0.8", null), "ko")
check("vi 휴대폰 → vi", pick(null, "vi-VN,vi;q=0.9", null), "vi")
check("id 휴대폰 → id", pick(null, "id-ID", null), "id")
check("en 브라우저(목록에 ko) → ko — headerToLocale 그대로", pick(null, "en-US,en;q=0.9,ko;q=0.8", null), "ko")
check("en 브라우저 → en", pick(null, "en-US,en;q=0.9", null), "en")
check("ja 브라우저 → en", pick(null, "ja-JP,ja;q=0.9", null), "en")
check("헤더도 국가도 없음 → en — 예전 그대로", pick(null, null, undefined), "en")

console.log(`\n${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
