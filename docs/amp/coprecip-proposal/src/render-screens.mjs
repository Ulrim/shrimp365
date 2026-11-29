// 웹·터치 화면 전체를 굽는다.  node docs/amp/coprecip-proposal/src/render-screens.mjs
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright-core")); }
catch { ({ chromium } = require(process.env.PLAYWRIGHT_DIR || "/opt/node22/lib/node_modules/playwright")); }
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "out");
const WEB = [["dashboard.html","","W1-반응기-현황"],["web.html","trend","W2-실시간-트렌드"],["web.html","recipe","W3-레시피-관리"],
  ["web.html","batches","W4-배치-이력"],["web.html","report","W5-배치-리포트"],["web.html","alarms","W6-알람-조치-내역"],
  ["web.html","kpi","W7-KPI-리포트"],["web.html","waste","W8-폐수처리-연계"],["web.html","settings","W9-설정"]];
const HMI = [["hmi.html","","H01-현재-화면-정상"],["hmi-all.html","warn","H02-주의-자동보정"],["hmi-all.html","stop","H03-위험-투입정지"],
  ["hmi-all.html","trend","H04-트렌드"],["hmi-all.html","recipe","H05-레시피-선택"],["hmi-all.html","start","H06-배치-시작-사전점검"],
  ["hmi-all.html","alarms","H07-알람-내역"],["hmi-all.html","pump","H08-펌프-수동"],["hmi-all.html","confirm","H09-정지-확인"],
  ["hmi-all.html","menu","H10-설정-메뉴"],["hmi-all.html","calib","H11-pH-센서-교정"],["hmi-all.html","info","H12-기기-정보"],
  ["hmi-all.html","offline","H13-통신-끊김"]];
const browser = await chromium.launch();
async function shot(file, s, w, h, dest) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await page.goto("file://" + path.join(here, file) + (s ? "?s=" + s : ""));
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300);
  await page.screenshot({ path: dest }); await page.close(); console.log("✓", path.basename(dest));
}
for (const d of ["web", "hmi"]) fs.mkdirSync(path.join(out, d), { recursive: true });
for (const [f, s, n] of WEB) await shot(f, s, 1600, 1000, path.join(out, "web", n + ".png"));
for (const [f, s, n] of HMI) await shot(f, s, 800, 480, path.join(out, "hmi", n + ".png"));
// 한눈에 보는 모음판
const sheet = (title, dir, list, cols, w) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="common.css">
<style>body{width:${w}px;background:#0A1324;color:#fff;padding:36px 40px}h1{margin:0 0 6px;font-size:30px;font-weight:800}p{margin:0 0 24px;color:#A9B6CC;font-size:16px}
.g{display:grid;grid-template-columns:repeat(${cols},1fr);gap:22px}figure{margin:0}img{width:100%;display:block;border-radius:10px;border:1.5px solid #26375A}
figcaption{font-size:15px;font-weight:700;margin-top:8px;color:#EAF0FA}</style>
<h1>${title}</h1><p>화면 시안 · 수치는 예시 값입니다</p><div class="g">${list.map(([, , n]) => `<figure><img src="../out/${dir}/${n}.png"><figcaption>${n.replace(/-/g, " ")}</figcaption></figure>`).join("")}</div>`;
fs.writeFileSync(path.join(here, "_sheet-web.html"), sheet("웹 화면 전체 (PC · 9개)", "web", WEB, 3, 2000));
fs.writeFileSync(path.join(here, "_sheet-hmi.html"), sheet("라즈베리파이 터치 화면 전체 (7인치 800×480 · 13개)", "hmi", HMI, 4, 2000));
for (const [f, n] of [["_sheet-web.html", "10-웹-화면-전체.png"], ["_sheet-hmi.html", "11-터치-화면-전체.png"]]) {
  const page = await browser.newPage({ viewport: { width: 2000, height: 1000 }, deviceScaleFactor: 1.5 });
  await page.goto("file://" + path.join(here, f)); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, n), fullPage: true }); await page.close(); console.log("✓", n);
}
await browser.close();
