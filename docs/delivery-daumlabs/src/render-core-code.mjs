#!/usr/bin/env node
/**
 * 핵심코드.html 점검 — 브라우저로 열어 인쇄 모양이 깨지지 않는지 본다.
 *
 *     node docs/delivery-daumlabs/src/render-core-code.mjs [출력폴더]
 *
 * 하는 일
 *   · A4 세로 PDF 로 찍어 쪽수를 센다(인쇄가 이 문서의 쓰임이다).
 *   · 가로 넘침(코드 줄이 판 밖으로 나가는 것)을 찾는다 — 발췌 코드에 긴 줄이
 *     섞이면 인쇄에서 오른쪽이 잘린다. `white-space:pre-wrap` 이 막고 있지만
 *     글꼴이 안 실리면 깨지므로 매번 확인한다.
 *   · 글꼴이 실제로 실렸는지 본다(data URI woff2). 안 실리면 한글이 두부(□)가 된다.
 *   · 첫 두 쪽을 PNG 로 떠서 눈으로 볼 수 있게 둔다.
 *
 * 산출물은 저장소에 넣지 않는다 — 기본 출력은 임시 폴더다(점검 자료일 뿐).
 * docs/midterm-2026/src/render.mjs 의 chromium 찾기를 그대로 쓴다.
 */
import { mkdir } from "node:fs/promises"
import { existsSync, readdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createRequire } from "node:module"

const { chromium } = await (async () => {
  const req = createRequire(import.meta.url)
  for (const name of ["playwright-core", "playwright"]) {
    try {
      const m = await import(pathToFileURL(req.resolve(name)).href)
      if (m.chromium) return m
      if (m.default?.chromium) return m.default
    } catch { /* 다음 후보 */ }
  }
  throw new Error("playwright 를 찾지 못했습니다 — npm i -D playwright-core")
})()

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DOC = path.resolve(HERE, "..", "핵심코드.html")
const OUT = process.argv[2] ?? path.join(tmpdir(), "delivery-daumlabs-check")

function findChromium() {
  const cands = [process.env.CHROMIUM, process.env.CHROMIUM_PATH]
  try {
    for (const dir of readdirSync("/opt/pw-browsers").filter((d) => d.startsWith("chromium-"))) {
      cands.push(`/opt/pw-browsers/${dir}/chrome-linux64/chrome`, `/opt/pw-browsers/${dir}/chrome-linux/chrome`)
    }
  } catch { /* 아래 고정 후보로 */ }
  cands.push("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome")
  return cands.filter(Boolean).find((p) => existsSync(p))
}

if (!existsSync(DOC)) {
  console.error(`${DOC} 가 없습니다 — python3 docs/delivery-daumlabs/src/gen-core-code.py 를 먼저 돌리세요.`)
  process.exit(1)
}
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: findChromium(), args: ["--no-sandbox"] })
const page = await browser.newPage({ viewportSize: { width: 900, height: 1200 }, deviceScaleFactor: 2 })
const problems = []
page.on("pageerror", (e) => problems.push(`페이지 오류: ${e.message}`))
await page.goto(pathToFileURL(DOC).href, { waitUntil: "load" })
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(500)

const report = await page.evaluate(() => {
  const sheet = document.querySelector(".sheet")
  // 판 밖으로 나간 요소 — 코드 줄이 잘리는 자리다.
  const limit = sheet.getBoundingClientRect().right + 1
  const over = [...document.querySelectorAll(".snip *")]
    .filter((el) => el.getBoundingClientRect().right > limit)
    .map((el) => el.className || el.tagName)
  return {
    snips: document.querySelectorAll(".snip").length,
    chapters: document.querySelectorAll(".ch").length,
    lines: document.querySelectorAll("pre.code .l").length,
    height: Math.ceil(document.body.scrollHeight),
    overflow: [...new Set(over)].slice(0, 5),
    // 한글이 Pretendard 로 그려졌나 — 안 실리면 폭이 달라진다.
    fontLoaded: document.fonts.check('16px Pretendard'),
  }
})
if (report.overflow.length) problems.push(`가로 넘침: ${report.overflow.join(", ")}`)
if (!report.fontLoaded) problems.push("Pretendard 글꼴이 실리지 않았습니다(한글이 두부로 나올 수 있음)")

const pdf = path.join(OUT, "핵심코드.pdf")
await page.pdf({ path: pdf, format: "A4", printBackground: true })
for (const [i, y] of [0, 1200, 2400].entries()) {
  await page.evaluate((top) => window.scrollTo(0, top), y)
  await page.waitForTimeout(200)
  await page.screenshot({ path: path.join(OUT, `check-${i + 1}.png`) })
}
await browser.close()

console.log(`문서   ${DOC}`)
console.log(`       ${report.chapters}장 · ${report.snips}토막 · 코드 ${report.lines}줄 · 높이 ${report.height}px`)
console.log(`PDF    ${pdf}  (${Math.round(statSync(pdf).size / 1024)} KB)`)
console.log(`미리보기 ${path.join(OUT, "check-1.png")} 외 2장`)
console.log(problems.length ? `\n문제 ${problems.length}건:\n  - ${problems.join("\n  - ")}` : "\n문제 없음.")
process.exitCode = problems.length ? 1 : 0
