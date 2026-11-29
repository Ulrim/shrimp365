// 제안용 이미지를 PNG 로 굽는다.  node docs/amp/coprecip-proposal/src/render.mjs [이름…]
import { createRequire } from "node:module";
// 저장소에 playwright 가 없으면 전역 설치본을 쓴다.
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright-core")); }
catch { ({ chromium } = require(process.env.PLAYWRIGHT_DIR || "/opt/node22/lib/node_modules/playwright")); }
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "out");
const JOBS = [
  ["hmi", 800, 480, "02-터치화면-HMI.png"],
  ["dashboard", 1600, 1000, "01-웹-대시보드.png"],
  ["diagram", 1600, 900, "03-시스템-구성도.png"],
  ["module", 1600, 900, "04-제어-데이터수집-모듈.png"],
  ["site1", 1280, 960, "05-설치예상도-반응기.png"],
  ["site2", 1280, 960, "06-설치예상도-약품투입부.png"],
  ["site3", 960, 1280, "07-설치예상도-제어반-신호연계.png"],
  ["label", 514, 160, "../src/label.png"],
  ["clean1", 1280, 960, "08-설치모습-반응기(라벨없음).png"],
  ["clean2", 1280, 960, "09-설치모습-약품투입부(라벨없음).png"],
  ["overview", 1600, 900, "00-한장-요약.png"],
];
const only = process.argv.slice(2);
const browser = await chromium.launch();
for (const [name, w, h, file] of JOBS) {
  if (only.length && !only.includes(name)) continue;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await page.goto("file://" + path.join(here, name + ".html"));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, file) });
  await page.close();
  console.log("✓", file);
}
await browser.close();
