// 결과보고서(README.md)를 A4 PDF 한 권으로 조판한다.
//
// 왜 README 를 그대로 조판하나
// ----------------------------
// 선례(docs/result-03-bluestartup/src/build-pdf.mjs)는 PDF 본문을 스크립트 안에 따로
// 썼다. 그러면 README 와 PDF 가 두 벌이 되어 한쪽만 고쳐진다. 이 보고서는 발주처에
// 건네는 것이 PDF 이고 저장소에서 읽는 것이 README 라, **한 벌(README.md)만 쓰고**
// 이 스크립트가 표지·목차·그림 캡션·쪽번호를 붙여 조판한다.
//
// 마크다운은 이 README 가 쓰는 만큼만 읽는다(외부 변환기를 들이지 않았다):
//   제목(#·##·###) · 문단 · 표 · 목록(한 단계) · 코드 울타리 · 인용(>) · 가로줄 ·
//   그림(`![제목](assets/…)` + 바로 다음 줄의 `*캡션*`) · 굵게 · `코드`
// 여기 없는 문법을 README 에 쓰면 글자 그대로 찍힌다 — PDF 를 열어 확인할 것.
//
// 목차의 쪽번호는 두 번 조판해 채운다: 한 번 찍어 pdftotext 로 장 제목이 몇 쪽에
// 있는지 읽고, 그 번호를 넣어 다시 찍는다. pdftotext 가 없으면 쪽번호 없이 낸다.
//
// 실행 (저장소 뿌리에서):
//
//     node docs/result-daumlabs/src/build-pdf.mjs
//
// 결과: docs/result-daumlabs/스마트팜_개발_결과보고서.pdf
import { chromium } from "playwright-core"
import { readFile, writeFile, stat } from "node:fs/promises"
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { execFileSync } from "node:child_process"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BASE = path.resolve(HERE, "..")
const ROOT = path.resolve(BASE, "..", "..")
const OUT = path.join(BASE, "스마트팜_개발_결과보고서.pdf")
const FOOTER = "스마트팜(Farm365) 개발 결과보고서"

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  try {
    const root = "/opt/pw-browsers"
    for (const dir of readdirSync(root).filter((d) => d.startsWith("chromium-"))) {
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
        if (existsSync(`${root}/${dir}/${sub}`)) return `${root}/${dir}/${sub}`
      }
    }
  } catch { /* 아래 후보로 */ }
  return ["/opt/pw-browsers/chromium", "/usr/bin/chromium", "/usr/bin/google-chrome"].find((p) => existsSync(p))
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** 줄 안 문법 — `코드` 와 **굵게**. 코드 안의 별표는 건드리지 않는다. */
function inline(text) {
  return text.split(/(`[^`]+`)/).map((part) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return `<code>${esc(part.slice(1, -1))}</code>`
    return esc(part).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
  }).join("")
}

/** PNG 를 data URI 로 싣고, 머리(IHDR)에서 가로·세로를 읽어 함께 돌려준다. */
async function loadPng(rel) {
  const buf = await readFile(path.join(BASE, rel))
  return { uri: `data:image/png;base64,${buf.toString("base64")}`, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/** README → { cover, chapters[] }. `## ` 가 장 하나이고 장마다 새 쪽에서 시작한다. */
async function parse(md) {
  const lines = md.split("\n")
  const chapters = []
  const preface = []           // 첫 `## ` 앞 — 표지에 쓴다
  let cur = null
  const out = () => (cur ? cur.html : preface)
  let i = 0
  let title = ""

  const isTableRow = (l) => /^\|.*\|\s*$/.test(l)
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim())

  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith("# ")) { title = line.slice(2).trim(); i++; continue }
    if (line.startsWith("## ")) {
      cur = { title: line.slice(3).trim(), html: [] }
      chapters.push(cur)
      i++; continue
    }
    if (line.startsWith("### ")) { out().push(`<h3>${inline(line.slice(4).trim())}</h3>`); i++; continue }
    if (/^---+\s*$/.test(line)) { i++; continue }       // 가로줄은 쪽 나눔이 대신한다
    if (line.trim() === "") { i++; continue }

    if (line.startsWith("```")) {
      const body = []
      i++
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++])
      i++
      out().push(`<pre>${esc(body.join("\n"))}</pre>`)
      continue
    }
    const img = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(line)
    if (img) {
      let caption = img[1]
      const next = /^\*(.+)\*\s*$/.exec(lines[i + 1] ?? "")
      if (next) { caption = next[1]; i++ }
      const [, head, rest] = /^(그림 \d+\.)\s*(.*)$/.exec(caption) ?? [null, "", caption]
      // 휴대폰 그림은 세로로 길다 — 폭을 줄여 한 쪽에 들어가게 한다. 가로로 넓은 화면
      // (세로가 가로의 0.82배 이하)은 높이를 묶어 한 쪽에 두 장이 들어가게 한다 —
      // 그러지 않으면 그림마다 쪽이 넘어가 반쯤 빈 쪽이 줄줄이 생긴다.
      const png = await loadPng(img[2])
      const cls = /모바일/.test(img[2]) ? "fig phone" : png.height / png.width <= 0.82 ? "fig wide" : "fig"
      // 아주 긴 휴대폰 화면은 한 장으로 넣으면 폭이 손톱만 해져 글자가 안 읽힌다.
      // 같은 그림을 세로로 몇 토막 내어 **왼쪽에서 오른쪽으로 이어** 놓는다(위 → 아래 순).
      const ratio = png.height / png.width
      const parts = cls === "fig phone" && ratio > 3.2 ? Math.ceil(ratio / 2.6) : 1
      const body = parts === 1
        ? `<img src="${png.uri}" alt="${esc(img[1])}">`
        : `<div class="strips">` + Array.from({ length: parts }, (_, k) =>
            `<div class="strip" style="aspect-ratio:${png.width}/${png.height / parts}">` +
            `<img src="${png.uri}" alt="${k === 0 ? esc(img[1]) : ""}" style="top:-${k * 100}%"></div>`).join("") + `</div>`
      out().push(`<figure class="${cls}">${body}` +
        `<figcaption><b>${esc(head)}</b> ${inline(rest)}${parts > 1 ? ` <i>긴 화면이라 ${parts}토막으로 나눠 왼쪽부터 이어 놓았다.</i>` : ""}</figcaption></figure>`)
      i++; continue
    }
    if (isTableRow(line) && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const head = cells(line)
      i += 2
      const rows = []
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]))
      out().push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
        rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") + `</tbody></table>`)
      continue
    }
    if (line.startsWith(">")) {
      const body = []
      while (i < lines.length && lines[i].startsWith(">")) body.push(lines[i++].replace(/^>\s?/, ""))
      out().push(`<div class="callout">${inline(body.join(" "))}</div>`)
      continue
    }
    const bullet = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(line)
    if (bullet) {
      const ordered = bullet[2] !== "-"
      const items = []
      while (i < lines.length) {
        const m = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(lines[i])
        if (m) { items.push(m[3]); i++; continue }
        // 들여쓴 이어지는 줄은 앞 항목에 붙인다.
        if (/^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1] += " " + lines[i].trim(); i++; continue }
        break
      }
      const tag = ordered ? "ol" : "ul"
      out().push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`)
      continue
    }
    // 문단 — 빈 줄이나 다른 블록이 나올 때까지. 머리말의 `**이름** 값` 줄은 줄마다 끊는다.
    const para = []
    while (i < lines.length && lines[i].trim() !== "" && !/^(#|```|>|\||!\[|---|\s*(-|\d+\.)\s)/.test(lines[i])) para.push(lines[i++])
    const meta = para.every((l) => /^\*\*[^*]+\*\*\s/.test(l))
    out().push(meta ? para.map((l) => `<p class="meta">${inline(l)}</p>`).join("") : `<p>${inline(para.join(" "))}</p>`)
  }
  return { title, preface, chapters }
}

const font = await readFile(path.join(ROOT, "public/fonts/PretendardVariable.woff2"))
const fontUri = `data:font/woff2;base64,${font.toString("base64")}`
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim()
const today = new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Seoul" })

const { title, preface, chapters } = await parse(await readFile(path.join(BASE, "README.md"), "utf8"))
const figures = chapters.reduce((n, c) => n + c.html.filter((h) => h.startsWith("<figure")).length, 0)

const CSS = `
@font-face { font-family: PretendardX; src: url(${fontUri}) format("woff2"); font-weight: 100 900; font-display: block; }
@page { size: A4; margin: 17mm 16mm 15mm; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: PretendardX, system-ui, sans-serif; color: #0F172A; font-size: 10pt; line-height: 1.66;
       -webkit-print-color-adjust: exact; print-color-adjust: exact; word-break: keep-all; overflow-wrap: break-word; }
.page { break-after: page; }
.page:last-child { break-after: auto; }
.page:has(+ .cont) { break-after: auto; }
.cont { margin-top: 26px; break-after: page; }

.cover { height: 247mm; display: flex; flex-direction: column; justify-content: center; }
.cover .kicker { font-size: 11pt; color: #166534; font-weight: 700; letter-spacing: .5px; }
.cover h1 { font-size: 26pt; font-weight: 800; line-height: 1.28; margin-top: 10px; letter-spacing: -1px; }
.cover .lead { margin-top: 18px; font-size: 10.6pt; color: #475569; line-height: 1.75; }
.cover .warn { margin-top: 20px; border-left: 4px solid #BE123C; background: #FFF5F6; padding: 11px 15px;
               font-size: 9.6pt; line-height: 1.7; border-radius: 0 6px 6px 0; }
.cover dl { margin-top: 34px; border-top: 2px solid #166534; padding-top: 18px;
            display: grid; grid-template-columns: 92px 1fr; gap: 9px 14px; font-size: 9.8pt; }
.cover dt { color: #64748B; font-weight: 650; }

h2 { font-size: 16pt; font-weight: 800; letter-spacing: -.4px; padding-bottom: 8px;
     border-bottom: 2.5px solid #166534; margin-bottom: 12px; }
h3 { font-size: 11.6pt; font-weight: 750; margin-top: 16px; break-after: avoid; }
p { margin-top: 8px; }
p.meta { margin-top: 2px; }
ol, ul { margin: 8px 0 0 19px; }
li { margin-top: 3px; }
p, li { orphans: 2; widows: 2; }
code { font-family: ui-monospace, Menlo, monospace; font-size: 8.4pt; background: #F1F5F9; padding: 1px 4px;
       border-radius: 3px; }
pre { font-family: ui-monospace, Menlo, monospace; font-size: 7.9pt; line-height: 1.55; background: #F8FAFC;
      border: 1px solid #E2E8F0; border-radius: 5px; padding: 9px 11px; margin-top: 9px; white-space: pre-wrap;
      color: #334155; break-inside: avoid; }

table { width: 100%; border-collapse: collapse; font-size: 8.8pt; margin-top: 11px; line-height: 1.55; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #CBD5E1; padding: 5px 7px; text-align: left; vertical-align: top; }
th { background: #EEF7F0; font-weight: 700; color: #14532D; white-space: nowrap; }
td code { font-size: 7.8pt; }
td:first-child { min-width: 6.4em; }

.callout { margin-top: 13px; border-left: 4px solid #BE123C; background: #FFF5F6; padding: 10px 14px;
           font-size: 9.4pt; line-height: 1.7; border-radius: 0 6px 6px 0; break-inside: avoid; }

.fig { margin-top: 14px; break-inside: avoid; text-align: center; }
/* 긴 화면도 한 쪽을 넘지 않게 높이를 묶는다(쪽 안쪽 높이 265mm 에서 장 제목·주의 상자·캡션 자리를 뺀 값). */
.fig img { max-width: 100%; max-height: 180mm; border: 1px solid #E2E8F0; border-radius: 5px; }
.fig.phone img { max-height: 200mm; }
.fig.wide img { max-height: 104mm; }
.strips { display: flex; justify-content: center; gap: 5mm; }
.strip { width: 54mm; position: relative; overflow: hidden; border: 1px solid #E2E8F0; border-radius: 5px; }
.strip img { position: absolute; left: 0; width: 100%; max-height: none !important; border: none; border-radius: 0; }
.fig + p, .fig + ul { margin-top: 12px; }
.fig figcaption { margin-top: 6px; font-size: 8.8pt; line-height: 1.55; color: #475569; text-align: left; }
.fig figcaption b { color: #0F172A; font-weight: 750; }

.toc { margin-top: 14px; }
.toc div { display: flex; align-items: baseline; gap: 8px; padding: 7px 0; border-bottom: 1px solid #E2E8F0; font-size: 10.6pt; }
.toc div span.dots { flex: 1; border-bottom: 1px dotted #94A3B8; transform: translateY(-3px); }
.toc div span.pg { color: #475569; font-variant-numeric: tabular-nums; }
.toc-note { margin-top: 16px; font-size: 9pt; color: #64748B; line-height: 1.7; }
`

// 앞 장의 마지막 쪽이 몇 줄뿐이라 거의 빈 쪽이 생기는 자리 — 이 장은 새 쪽에서 시작하지 않고
// 앞 장 바로 아래에 잇는다. (장 제목은 README 의 `## ` 글자 그대로.)
const CONTINUES = new Set(["7. 남은 결정 사항"])

function documentHtml(pages) {
  const toc = chapters.map((c, n) =>
    `<div><span>${esc(c.title)}</span><span class="dots"></span><span class="pg">${pages ? pages[n] ?? "" : ""}</span></div>`).join("")
  const lead = preface.filter((h) => !h.startsWith('<p class="meta">') && !h.startsWith('<div class="callout">')).join("\n")
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style>
<section class="page cover">
  <div class="kicker">Farm365 · 스마트팜 (/daumlabs)</div>
  <h1>스마트팜(Farm365)<br>개발 결과보고서</h1>
  <p class="lead">제1부 수경재배(EC 기기 양액 모니터링)와 제2부 노지 재해위험 AI 의 개발 결과를
  화면 그림과 시험 실행 기록으로 정리했습니다. 확인하지 못한 것과 실패한 점검도 그대로 적었습니다.</p>
  <div class="warn"><b>화면 그림은 견본 자료입니다.</b> 이 보고서의 그림은 화면 구성을 보이기 위한 견본 자료이며
  현장 측정 결과가 아닙니다. 그림 속 수치는 성과나 실적이 아니므로 인용하지 마십시오.</div>
  <dl>
    <dt>개발 기간</dt><dd>2026. 8. 18. ~ 2026. 12. 2. — PR #38 · #55 · #92 · #93 · #95 · #96 (병합일 기준)</dd>
    <dt>작성일</dt><dd>${esc(today)}</dd>
    <dt>대상</dt><dd>웹 <code>/daumlabs</code> · 판정 <code>lib/thresholds.ts</code> · 서버 <code>app/api/</code> · 엣지 <code>openfield/</code></dd>
    <dt>저장소</dt><dd>ulrim/shrimp365</dd>
    <dt>문서 생성</dt><dd>커밋 <code>${esc(commit)}</code></dd>
    <dt>구성</dt><dd>본문 7장(제1부·제2부 포함) · 부록 3 · 그림 ${figures}장 · 시험 실행 기록(<code>evidence/</code>)</dd>
  </dl>
</section>
<section class="page">
  <h2>목차</h2>
  <div class="toc">${toc}</div>
  <div class="toc-note">${lead}</div>
  ${preface.filter((h) => h.startsWith('<div class="callout">')).join("\n")}
</section>
${chapters.map((c) => `<section class="${CONTINUES.has(c.title) ? "cont" : "page"}"><h2>${esc(c.title)}</h2>\n${c.html.join("\n")}</section>`).join("\n")}
</html>`
}

async function render(html) {
  const browser = await chromium.launch({ executablePath: findChromium(), args: ["--no-sandbox", "--no-proxy-server"] })
  const page = await browser.newPage()
  await page.setContent(html, { waitUntil: "load" })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  await page.pdf({
    path: OUT, format: "A4", printBackground: true, displayHeaderFooter: true,
    headerTemplate: `<div></div>`,
    footerTemplate: `<div style="width:100%;font-size:8px;color:#94A3B8;padding:0 16mm;display:flex;
      justify-content:space-between;font-family:sans-serif"><span>${FOOTER}</span>
      <span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    margin: { top: "17mm", bottom: "15mm", left: "16mm", right: "16mm" },
  })
  await browser.close()
}

/** 찍힌 PDF 에서 장 제목이 처음 나오는 쪽을 읽는다(목차 쪽은 건너뛴다). */
function chapterPages() {
  let text
  try { text = execFileSync("pdftotext", ["-layout", OUT, "-"], { maxBuffer: 64 << 20 }).toString() }
  catch { return null }
  const pages = text.split("\f")
  const norm = (s) => s.replace(/\s+/g, "")
  return chapters.map((c) => {
    for (let p = 2; p < pages.length; p++) {
      const lines = pages[p].split("\n")
      if ((CONTINUES.has(c.title) ? lines : lines.slice(0, 4)).some((l) => norm(l) === norm(c.title))) return p + 1
    }
    return ""
  })
}

await render(documentHtml(null))
const pages = chapterPages()
if (pages) await render(documentHtml(pages))
else console.log("pdftotext 가 없어 목차에 쪽번호를 넣지 못했습니다.")
await writeFile(path.join(HERE, ".pdf-source.html"), documentHtml(pages))

const { size } = await stat(OUT)
let count = ""
try { count = /Pages:\s+(\d+)/.exec(execFileSync("pdfinfo", [OUT]).toString())?.[1] ?? "" } catch { /* 없으면 생략 */ }
console.log(`만들었습니다: ${path.relative(ROOT, OUT)}  (${(size / 1024 / 1024).toFixed(1)} MB${count ? ` · ${count}쪽` : ""})`)
if (pages) console.log("목차 쪽번호: " + chapters.map((c, n) => `${c.title.split(" ")[0]} ${pages[n]}`).join(" · "))
