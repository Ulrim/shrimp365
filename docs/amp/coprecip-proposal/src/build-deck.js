// 제안서 PPT 를 만든다.
//   node build-deck.js <이미지 폴더> <meta.json> <내보낼.pptx> [apply_theme.js 경로]
// 이미지 폴더에는 out/ 의 PNG 를 키(00·W1·H01 …) 이름의 JPG 로 줄여 둔 것이 있어야 한다.
const pptxgen = require("pptxgenjs");
const path = require("path");
const [IMG, METAF, OUT, APPLY] = process.argv.slice(2);
const META = require(path.resolve(METAF));

const THEME = { name: "AMP Coprecip", headFontFace: "맑은 고딕", bodyFontFace: "맑은 고딕",
  colors: { dk1: "0B1A33", lt1: "FFFFFF", dk2: "0A1324", lt2: "F2F5FA", accent1: "22C3E6", accent2: "1E4FA8",
    accent3: "0E7A45", accent4: "C47A00", accent5: "C42B2B", accent6: "42526B", hlink: "1E4FA8", folHlink: "42526B" } };
const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.33 × 7.5
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = "전구체 공침반응기 이상상황 감지 및 제어 프로그램 제안서";
pres.author = "주식회사 컬리버"; pres.company = "주식회사 컬리버";
const C = pres.SchemeColor;
const W = 13.33, M = 0.6;

// ── 레이아웃 ───────────────────────────────────────────────────────
pres.defineSlideMaster({ title: "COVER", background: { color: THEME.colors.dk2 }, objects: [
  { placeholder: { options: { name: "title", type: "title", x: M, y: 2.35, w: 8.6, h: 1.9, fontSize: 38, bold: true, color: C.background1, valign: "top", align: "left", margin: 0 }, text: "" } },
  { placeholder: { options: { name: "body", type: "body", x: M, y: 4.45, w: 8.6, h: 1.0, fontSize: 18, color: C.accent1, valign: "top", margin: 0 }, text: "" } } ] });
pres.defineSlideMaster({ title: "DIVIDER", background: { color: THEME.colors.dk2 }, objects: [
  { placeholder: { options: { name: "title", type: "title", x: M, y: 2.7, w: 9.5, h: 1.1, fontSize: 38, bold: true, color: C.background1, valign: "top", align: "left", margin: 0 }, text: "" } },
  { placeholder: { options: { name: "body", type: "body", x: M, y: 3.9, w: 9.5, h: 1.2, fontSize: 18, color: C.accent1, valign: "top", margin: 0 }, text: "" } } ] });
pres.defineSlideMaster({ title: "CONTENT", background: { color: THEME.colors.lt2 }, margin: [1.6, M, 0.7, M], objects: [
  { placeholder: { options: { name: "title", type: "title", x: M, y: 0.42, w: W - 2 * M, h: 0.62, fontSize: 28, bold: true, color: C.text1, valign: "top", align: "left", margin: 0 }, text: "" } },
  { placeholder: { options: { name: "body", type: "body", x: M, y: 1.06, w: W - 2 * M, h: 0.4, fontSize: 14, color: C.accent6, valign: "top", margin: 0 }, text: "" } },
  { text: { text: "전구체 공침반응기 이상상황 감지 및 제어 프로그램 제안서  ·  주식회사 컬리버", options: { x: M, y: 7.02, w: 9, h: 0.3, fontSize: 10, color: C.accent6, margin: 0 } } } ],
  slideNumber: { x: W - M - 0.6, y: 7.02, w: 0.6, h: 0.3, fontSize: 10, color: C.accent6, align: "right" } });

// ── 도구 ───────────────────────────────────────────────────────────
let sec = "";
const section = (t) => { sec = t; pres.addSection({ title: t }); };
function page(title, sub, notes) {
  const s = pres.addSlide({ masterName: "CONTENT", sectionTitle: sec });
  s.addText(title, { placeholder: "title" }); s.addText(sub || " ", { placeholder: "body" });
  if (notes) s.addNotes(notes); return s;
}
function divider(title, sub, notes) {
  const s = pres.addSlide({ masterName: "DIVIDER", sectionTitle: sec });
  s.addText(title, { placeholder: "title" }); s.addText(sub, { placeholder: "body" }); if (notes) s.addNotes(notes); return s;
}
let n = 0; const nm = (p) => `${p}-${++n}`;
// 그림: 틀(x,y,w,h) 안에 비율을 지켜 넣고, 흰 바탕 틀과 그림자를 깐다
function pic(s, key, x, y, w, h, alt) {
  const [iw, ih] = META[key], r = iw / ih; let pw = w, ph = w / r; if (ph > h) { ph = h; pw = h * r; }
  const px = x + (w - pw) / 2, py = y + (h - ph) / 2;
  s.addShape(pres.shapes.RECTANGLE, { x: px - 0.04, y: py - 0.04, w: pw + 0.08, h: ph + 0.08, fill: { color: C.background1 }, line: { color: "D5DDEA", width: 0.75 },
    shadow: { type: "outer", color: "0B1A33", opacity: 0.18, blur: 8, offset: 3, angle: 90 }, objectName: nm("frame") });
  s.addImage({ path: path.join(IMG, key + ".jpg"), x: px, y: py, w: pw, h: ph, altText: alt || key, objectName: nm("img") });
  return { x: px, y: py, w: pw, h: ph };
}
function card(s, x, y, w, h, head, body, opt = {}) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.08, fill: { color: opt.dark ? C.text2 : C.background1 }, line: { color: opt.dark ? THEME.colors.dk2 : "D5DDEA", width: 0.75 }, objectName: nm("card") });
  s.addText(head, { x: x + 0.22, y: y + 0.16, w: w - 0.44, h: 0.4, fontSize: opt.hs || 16, bold: true, color: opt.dark ? C.accent1 : C.accent2, margin: 0, valign: "top", isTextBox: true, objectName: nm("card-head") });
  const items = Array.isArray(body) ? body.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < body.length - 1, paraSpaceAfter: 5 } })) : body;
  s.addText(items, { x: x + 0.22, y: y + 0.62, w: w - 0.44, h: h - 0.76, fontSize: opt.fs || 14, color: opt.dark ? C.background1 : C.text1, margin: 0, valign: "top", isTextBox: true, objectName: nm("card-body") });
}
function chip(s, x, y, t, color) {
  s.addShape(pres.shapes.OVAL, { x, y, w: 0.46, h: 0.46, fill: { color: color || C.accent1 }, line: { color: color || C.accent1, width: 0 }, objectName: nm("chip") });
  s.addText(String(t), { x, y, w: 0.46, h: 0.46, fontSize: 15, bold: true, color: C.text2, align: "center", valign: "middle", margin: 0, isTextBox: true, objectName: nm("chip-n") });
}
function points(s, x, y, w, list, gap = 0.98) { // 번호 칩 + 굵은 제목 + 설명
  list.forEach(([h, d], i) => { const yy = y + i * gap; chip(s, x, yy, i + 1);
    s.addText(h, { x: x + 0.62, y: yy - 0.03, w: w - 0.62, h: 0.34, fontSize: 15, bold: true, color: C.text1, margin: 0, valign: "top", isTextBox: true, objectName: nm("pt-h") });
    s.addText(d, { x: x + 0.62, y: yy + 0.31, w: w - 0.62, h: gap - 0.36, fontSize: 14, color: C.accent6, margin: 0, valign: "top", isTextBox: true, objectName: nm("pt-d") }); });
}
const cap = (s, x, y, w, t) => s.addText(t, { x, y, w, h: 0.5, fontSize: 12, color: C.accent6, margin: 0, valign: "top", isTextBox: true, objectName: nm("cap") });
const capH = (s, x, y, w, h, d) => s.addText([{ text: h, options: { bold: true, color: C.text1, fontSize: 14, breakLine: true } }, { text: d, options: { color: C.accent6, fontSize: 12 } }],
  { x, y, w, h: 0.75, margin: 0, valign: "top", isTextBox: true, objectName: nm("cap") });
function trio(s, keys, caps, explain) { // 터치 화면 세 장 나란히 + 아래 설명 카드
  const w = 3.9, gap = (W - 2 * M - 3 * w) / 2, y = 1.7;
  keys.forEach((k, i) => { const x = M + i * (w + gap); const f = pic(s, k, x, y, w, 2.4); capH(s, x, f.y + f.h + 0.18, w, caps[i][0], caps[i][1]); });
  if (explain) card(s, M, 5.0, W - 2 * M, 1.8, explain[0], explain.slice(1), { fs: 14 });
}
function duo(s, keys, caps) { // 웹 화면 두 장 나란히
  const w = 5.9, gap = W - 2 * M - 2 * w;
  keys.forEach((k, i) => { const x = M + i * (w + gap); const f = pic(s, k, x, 1.7, w, 3.75); capH(s, x, f.y + f.h + 0.2, w, caps[i][0], caps[i][1]); });
}

// ══ 표지 ══════════════════════════════════════════════════════════
section("개요");
{ const s = pres.addSlide({ masterName: "COVER", sectionTitle: sec });
  s.addText("전구체 공침반응기\n이상상황 감지 및 제어 프로그램", { placeholder: "title" });
  s.addText("제안서 — 설치 모습 · 화면 구성 · 동작 방식", { placeholder: "body" });
  s.addText([{ text: "수신  유한회사 에이엠피", options: { breakLine: true } }, { text: "제안  주식회사 컬리버" }],
    { x: M, y: 5.9, w: 6, h: 0.8, fontSize: 14, color: C.background1, margin: 0, valign: "top", isTextBox: true, objectName: "cover-meta" });
  s.addImage({ path: path.join(IMG, "09.jpg"), x: 9.45, y: 1.55, w: 3.3, h: 2.475, altText: "약품 투입부 설치 예상 모습", objectName: "cover-img-1" });
  s.addImage({ path: path.join(IMG, "H01.jpg"), x: 9.45, y: 4.2, w: 3.3, h: 1.98, altText: "터치 화면", objectName: "cover-img-2" });
  s.addNotes("에이엠피 요청에 따라, 견적서에 적은 두 항목(제어·데이터 수집 모듈 / 이상상황 감지 및 제어 프로그램)이 설치되면 어떤 모습이고 어떤 화면이 나오는지를 그림으로 설명하는 자료입니다."); }

{ const s = page("한 장 요약 — 설치하면 이렇게 됩니다", "반응기 옆에 분전함 하나를 달면, 현장 터치 화면과 사무실 웹에서 같은 값을 보고 이상은 자동으로 잡습니다",
    "전체 흐름입니다. ① 현장에 분전함을 달아 기존 펌프·pH 컨트롤러·제어반의 신호를 가져오고 ② 분전함 앞면 터치 화면에서 바로 보고 정지할 수 있으며 ③ 사무실 PC와 휴대폰 웹에서 트렌드·알람·배치 리포트를 봅니다. 아래 네 단계(감지·알람·보정·정지)가 프로그램의 핵심입니다.");
  pic(s, "00", M, 1.65, W - 2 * M, 5.15, "현장 → 터치 화면 → 웹 요약"); }

{ const s = page("지금의 문제와 도입 목적", "공침반응은 pH · 온도 · 투입량 · 교반이 입자 크기와 조성을 좌우합니다",
    "신청서에 적으신 문제를 그대로 정리했습니다. 지금은 작업자가 보고 손으로 조작하는 비중이 높아 이탈을 즉시 바로잡기 어렵고, 한 번 벗어난 배치는 뒤 공정에서 회복이 안 돼 전량 폐기로 이어집니다. 목표는 '이상이 생긴 뒤 폐기'에서 '이상을 감지해 제어'로 바꾸는 것입니다.");
  const w = (W - 2 * M - 0.6) / 3, y = 1.75, h = 2.75;
  card(s, M, y, w, h, "지금 — 사람이 보고 손으로", ["작업자 확인과 수동 조작 의존도가 높음", "pH 이탈, NaOH·NH4OH 투입량 오류를 즉시 보정하기 어려움", "펌프 토출 불량·센서 이상을 늦게 알게 됨"]);
  card(s, M + w + 0.3, y, w, h, "그 결과 — 전량 폐기", ["조성·입도 조건을 벗어난 배치는 회복이 어려움", "재시험 반복, 원료·시약 손실", "폐수처리 부하 증가"]);
  card(s, M + 2 * (w + 0.3), y, w, h, "도입 후 — 감지하고 제어", ["공정 데이터를 실시간으로 수집", "레시피 기준으로 pH 자동/반자동 보정", "투입량 오류 감지, 미복귀 시 정지", "배치 리포트 자동 생성"], { dark: true });
  s.addText("이상 발생 후 폐기  →  이상 감지 후 제어", { x: M, y: 4.85, w: W - 2 * M, h: 0.6, fontSize: 24, bold: true, color: C.accent2, margin: 0, isTextBox: true, objectName: "goal" });
  s.addText("폐수처리 공정과 그 원인 공정(공침)을 데이터로 잇는 개선 체계를 만드는 것이 이번 구축의 목적입니다.", { x: M, y: 5.5, w: W - 2 * M, h: 0.5, fontSize: 14, color: C.accent6, margin: 0, isTextBox: true, objectName: "goal-sub" }); }

{ const s = page("제안 범위", "견적서의 두 항목이 각각 무엇을 하는지",
    "하드웨어는 반응기 옆에 다는 분전함(제어·데이터 수집 모듈)이고, 소프트웨어는 그 안에서 도는 감지·제어 프로그램과 웹 화면입니다. 신청서의 구축범위 항목(데이터 수집, 제어 로직, 운전 화면, 보고 기능, 확장성)을 그대로 옮겼습니다.");
  const w = (W - 2 * M - 0.3) / 2;
  card(s, M, 1.7, w, 2.55, "① 공침반응기 제어·데이터 수집 모듈 (H/W)", ["분전함 1식 — 라즈베리파이 기반 제어부, 7인치 터치 HMI", "신호 입력: pH · 온도 · 투입량/유량 · 펌프·밸브 운전상태 · 센서 오류", "출력: 펌프 보정, 투입 정지 인터록", "센서, 통신·배선 자재"]);
  card(s, M + w + 0.3, 1.7, w, 2.55, "② 이상상황 감지 및 제어 프로그램 (S/W)", ["운전 데이터 수집, 레시피 관리", "pH · 온도 · 투입량 제어, 알람-보정-정지 인터록", "반응기 상태 대시보드, 실시간 트렌드", "배치별 운전조건 · 사용량 · 이상 및 조치 내역 리포트, KPI"]);
  s.addTable([
    [{ text: "구분", options: { bold: true, color: C.background1, fill: { color: C.text2 } } }, { text: "내용", options: { bold: true, color: C.background1, fill: { color: C.text2 } } }],
    ["데이터 수집", "pH, 온도, 원료별 투입량/유량, 펌프 운전상태, 밸브 상태, 센서 오류 신호"],
    ["제어 로직", "목표 pH 범위 · 투입량 허용오차 · 교반 범위를 레시피로 관리, 이상 시 알람-보정-정지"],
    ["확장성", "공정수 재순환, 폐수처리 시스템, AI 품질예측, Digital Twin 과 연계할 수 있는 구조"],
  ], { x: M, y: 4.5, w: W - 2 * M, colW: [2.2, W - 2 * M - 2.2], fontSize: 13, color: C.text1, fill: { color: C.background1 }, border: { type: "solid", color: "D5DDEA", pt: 0.75 }, rowH: 0.42, valign: "middle", objectName: "scope-table" }); }

{ const s = page("시스템 구성", "현장 설비는 그대로 두고, 모듈이 값을 모아 판단하고, 화면과 웹으로 보여 줍니다",
    "왼쪽이 지금 쓰시는 설비, 가운데가 새로 다는 분전함, 오른쪽이 웹 화면입니다. '신규' 표시가 이번 공급 범위입니다. 신호를 통신으로 받을지, 아날로그나 접점으로 받을지는 현장 실사 후 확정합니다.");
  pic(s, "03", M, 1.65, W - 2 * M, 5.15, "시스템 구성도"); }

{ const s = page("동작 방식 — 감지 · 알람 · 보정 · 정지", "레시피에 적어 둔 범위를 벗어나면 단계적으로 대응합니다",
    "예: pH 목표 11.00±0.10 에서 10.86 으로 떨어지면 30초 뒤 알람, NaOH 투입량을 자동으로 올려 보정, 5분 안에 돌아오지 않으면 원료 투입을 정지합니다. 교반과 온도는 유지합니다. 시간과 허용 범위는 레시피에서 바꿉니다. 수치는 예시입니다.");
  const steps = [["감지", "pH 범위, 투입량 허용오차, 펌프·센서 이상을 1초마다 확인"], ["알람", "현장 화면과 웹에 표시, 지정한 사람에게 알림"], ["보정", "NaOH 투입량을 자동 또는 반자동으로 조정"], ["정지", "정해 둔 시간 안에 복귀하지 않으면 원료 투입 정지"], ["기록", "pH 변화량, 누적 투입량, 이상과 조치를 배치 리포트로 저장"]];
  const w = 2.2, gap = (W - 2 * M - 5 * w) / 4;
  steps.forEach(([h, d], i) => { const x = M + i * (w + gap);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.75, w, h: 2.25, rectRadius: 0.08, fill: { color: i === 3 ? C.text2 : C.background1 }, line: { color: "D5DDEA", width: 0.75 }, objectName: nm("step") });
    chip(s, x + 0.2, 1.93, i + 1);
    s.addText(h, { x: x + 0.78, y: 1.93, w: w - 0.9, h: 0.46, fontSize: 20, bold: true, color: i === 3 ? C.accent1 : C.accent2, margin: 0, valign: "middle", isTextBox: true, objectName: nm("step-h") });
    s.addText(d, { x: x + 0.2, y: 2.6, w: w - 0.4, h: 1.3, fontSize: 14, color: i === 3 ? C.background1 : C.text1, margin: 0, valign: "top", isTextBox: true, objectName: nm("step-d") }); });
  const f = pic(s, "H02", M, 4.3, 3.6, 2.4, "주의 화면"); pic(s, "H03", M + 3.9, 4.3, 3.6, 2.4, "정지 화면");
  s.addText([{ text: "왼쪽 — 주의", options: { bold: true, breakLine: true } }, { text: "pH 하한 이탈, NaOH 자동 보정 중. 정지까지 남은 시간을 보여 줍니다.", options: { breakLine: true } }, { text: " ", options: { breakLine: true } },
    { text: "오른쪽 — 투입 정지", options: { bold: true, breakLine: true } }, { text: "복귀하지 않아 인터록이 걸린 상태. 원인 추정과 지금 할 일을 순서대로 안내합니다." }],
    { x: M + 7.9, y: 4.3, w: W - 2 * M - 7.9, h: 2.4, fontSize: 14, color: C.text1, margin: 0, valign: "top", isTextBox: true, objectName: "flow-cap" }); }

// ══ 설치 모습 ═════════════════════════════════════════════════════
section("설치 모습");
divider("설치 모습", "보내주신 현장 사진에 분전함을 합성했습니다\n위치와 배선은 현장 실사 후 확정합니다");

{ const s = page("제어·데이터 수집 모듈", "현재 현장에서 쓰고 있는 분전함에 릴레이 출력부를 더해 공침반응기용으로 답니다",
    "앞면은 7인치 터치 화면이고, 안에는 센서 전원, 제어부(라즈베리파이) 전원, 단자대가 들어 있습니다. 공침반응기용으로는 펌프 보정·투입 정지를 위한 릴레이 출력부와 기존 장비 신호 입력이 추가됩니다. 앞면의 화면·명판과 내부의 릴레이는 합성이고, 그 밖은 현재 납품 중인 실물 사진입니다.");
  pic(s, "04", M, 1.65, W - 2 * M, 5.15, "분전함 앞모습과 내부"); }

{ const s = page("설치 모습 — 약품 투입부", "Chemical Feeder 왼쪽 벽면에 분전함을 달고 신호선을 연결합니다",
    "약품 펌프 3대(금속염·NaOH·암모니아)의 운전상태와 투입량, pH 컨트롤러의 pH·온도 값, 제어반의 릴레이 접점을 가져옵니다. 기존 설비는 바꾸지 않고 신호만 인출합니다. 합성 이미지이며 실제 위치와 배선 경로는 실사 후 정합니다.");
  pic(s, "09", M, 1.65, 6.9, 5.15, "약품 투입부 설치 예상 모습");
  points(s, M + 7.25, 1.8, W - 2 * M - 7.25, [["벽면 부착", "작업자가 서서 화면을 보는 높이. 기존 설비 앞을 가리지 않습니다."], ["펌프 3대 연계", "운전상태·투입량 수집, 보정·정지 신호 출력."], ["pH 컨트롤러 연계", "pH·온도 값을 받아 레시피 범위와 비교합니다."], ["기존 설비는 그대로", "제어반 회로를 바꾸지 않고 신호만 가져옵니다."]], 1.2); }

{ const s = page("신호 연계 — 약품 투입부", "어디에서 무엇을 가져오는지",
    "점선은 신호선의 예상 경로입니다. 실제로는 몰딩이나 전선관으로 정리합니다.");
  pic(s, "06", M, 1.65, 6.9, 5.15, "약품 투입부 신호 연계");
  s.addTable([
    [{ text: "대상", options: { bold: true, color: C.background1, fill: { color: C.text2 } } }, { text: "가져오는 것", options: { bold: true, color: C.background1, fill: { color: C.text2 } } }, { text: "내보내는 것", options: { bold: true, color: C.background1, fill: { color: C.text2 } } }],
    ["약품 펌프 3대", "운전상태, 투입량", "NaOH 보정, 투입 정지"], ["pH 컨트롤러", "pH, 온도", "—"], ["약품 투입 제어반", "릴레이 접점", "인터록"], ["반응기", "pH·온도 센서 값", "—"], ["교반기", "운전상태, 회전수", "—"],
  ], { x: M + 7.25, y: 1.75, w: W - 2 * M - 7.25, colW: [1.7, 1.6, 1.58], fontSize: 12, color: C.text1, fill: { color: C.background1 }, border: { type: "solid", color: "D5DDEA", pt: 0.75 }, rowH: 0.48, valign: "middle", objectName: "signal-table" });
  cap(s, M + 7.25, 4.9, W - 2 * M - 7.25, "※ 통신 · 아날로그(4–20 mA) · 접점 중 어느 방식으로 받을지는 기존 장비 사양을 확인한 뒤 확정합니다."); }

{ const s = page("설치 모습 — 공침반응기", "기존 반응기 컨트롤러 옆, 부스 프레임 기둥에 눈높이로 다는 안",
    "반응기 쪽에 두는 안입니다. 반응기의 pH·온도 센서, 교반기, 투입 펌프 값을 받습니다. 분전함은 한 대이므로 약품 투입부 벽면과 이 위치 중 한 곳을 실사 때 정합니다.");
  const w = (W - 2 * M - 0.35) / 2; pic(s, "08", M, 1.65, w, 4.6, "반응기 설치 예상 모습"); pic(s, "05", M + w + 0.35, 1.65, w, 4.6, "반응기 신호 연계");
  cap(s, M, 6.42, W - 2 * M, "왼쪽: 설치 예상 모습 · 오른쪽: 같은 사진에 연계 대상 표시. 분전함은 한 대이며, 약품 투입부 벽면과 이 위치 중 한 곳을 현장 실사 때 정합니다."); }

{ const s = page("제어반 안의 신호 연계 지점", "기존 회로는 바꾸지 않고, 신호 인출용 단자만 더합니다",
    "약품 투입 제어반 내부입니다. 펌프 1·2·3 운전 릴레이의 접점과 단자대에서 신호를 인출해 절연한 뒤 분전함으로 보냅니다.");
  pic(s, "07", M, 1.65, 4.0, 5.15, "제어반 내부 신호 연계");
  points(s, M + 4.5, 1.9, W - 2 * M - 4.5, [["펌프 운전 릴레이", "펌프 1·2·3 의 운전상태를 접점으로 읽습니다."], ["단자대(TB)", "신호선을 여기서 인출합니다."], ["신호 인터페이스 추가", "접점 절연과 인출 단자. 기존 회로에 영향을 주지 않게 분리합니다."], ["분전함으로", "케이블 인입구를 거쳐 제어·데이터 수집 모듈로 갑니다."]], 1.15); }

// ══ 현장 터치 화면 ════════════════════════════════════════════════
section("현장 터치 화면");
divider("현장 터치 화면", "분전함 앞면 7인치 화면 · 13개 화면\n장갑 낀 손으로 누를 수 있게 버튼을 크게 잡았습니다");

{ const s = page("터치 화면 전체", "정상 · 주의 · 정지 · 트렌드 · 레시피 · 배치 시작 · 알람 · 펌프 수동 · 설정",
    "터치 화면 13개를 한 장에 모았습니다. 인터넷이 끊겨도 감시·보정·정지는 장비에서 그대로 동작합니다(H13).");
  pic(s, "11", M, 1.65, W - 2 * M, 5.15, "터치 화면 모음"); }

{ const s = page("운전 중 — 정상에서 정지까지", "상태에 따라 화면 색과 안내가 바뀝니다",
    "정상일 때는 조용하게, 주의일 때는 주황, 정지일 때는 빨강으로 바뀝니다. 색만이 아니라 문구와 표지도 함께 바뀌어 한눈에 구분됩니다.");
  trio(s, ["H01", "H02", "H03"], [["정상", "pH · 온도 · 교반 · 경과 시간과 펌프 3대를 한 화면에"], ["주의 — 자동 보정", "이탈 값, 보정 내용, 정지까지 남은 시간"], ["위험 — 투입 정지", "원인 추정과 지금 할 일을 순서대로"]],
    ["화면이 알려 주는 것", "정상일 때는 조용하게, 주의는 주황, 정지는 빨강 — 색과 함께 문구와 표지도 바뀝니다", "주의 단계에서는 무엇을 보정하고 있는지와 정지까지 남은 시간을 보여 줍니다", "화면의 수치는 예시 값입니다"]); }

{ const s = page("배치 시작과 확인", "레시피를 고르고, 사전 점검을 통과해야 시작됩니다",
    "레시피는 웹에서 관리하고 현장에서는 선택만 합니다. 시작 전에 센서 교정 유효 여부, 펌프 통신, 인터록 출력 등을 자동으로 점검합니다.");
  trio(s, ["H05", "H06", "H04"], [["레시피 선택", "웹과 같은 버전인지 표시. 값 수정은 웹에서"], ["사전 점검", "센서 · 펌프 · 교반기 · 인터록 · 서버 연결 6항목"], ["트렌드", "pH · 온도 · 교반 · 투입량을 목표 범위와 함께"]],
    ["배치를 시작하는 순서", "레시피는 웹에서 관리하고 현장에서는 고르기만 합니다 — 현장에서 값이 바뀌는 일을 막습니다", "센서 교정 유효 여부, 펌프 통신, 인터록 출력 시험을 통과해야 시작 버튼이 켜집니다", "시작 시각 · 작업자 · 레시피 버전이 배치 리포트에 남습니다"]); }

{ const s = page("조작과 점검", "수동 조작, 정지, 센서 교정",
    "수동 모드에서는 자동 보정이 멈추고 일정 시간이 지나면 자동으로 돌아옵니다. 정지는 '투입만 정지'와 '배치 중단'을 나눠 실수로 배치를 버리지 않게 했습니다. pH 센서 교정은 화면 안내대로 2점 교정을 진행하고 기록이 남습니다.");
  trio(s, ["H08", "H09", "H11"], [["펌프 수동", "펌프별 유량 조절, 시작/정지, 10초 시험 토출"], ["정지 확인", "투입만 정지 / 배치 중단을 구분"], ["pH 센서 교정", "2점 교정을 단계별로 안내, 기록 저장"]],
    ["안전하게 조작하도록", "수동 모드에서는 자동 보정이 멈추고, 일정 시간이 지나면 자동으로 돌아옵니다", "정지는 '투입만 정지'와 '배치 중단'을 나눠 실수로 배치를 버리지 않게 했습니다", "그 밖의 화면: 알람 내역 · 설정 메뉴 · 기기 정보 · 통신 끊김(끊겨도 장비 단독으로 감시·보정·정지)"]); }

// ══ 웹 화면 ═══════════════════════════════════════════════════════
section("웹 화면");
divider("웹 화면", "사무실 PC와 휴대폰에서 보는 화면 · 9개 화면\n트렌드, 레시피, 배치 리포트, KPI");

{ const s = page("웹 화면 전체", "반응기 현황 · 트렌드 · 레시피 · 배치 이력 · 배치 리포트 · 알람 · KPI · 폐수처리 연계 · 설정",
    "웹 화면 9개를 한 장에 모았습니다. 이어지는 장에서 하나씩 설명합니다.");
  pic(s, "10", M, 1.65, W - 2 * M, 5.15, "웹 화면 모음"); }

{ const s = page("반응기 현황", "지금 반응기가 어떤 상태인지 한 화면에서",
    "첫 화면입니다. pH·온도·교반·누적 투입량·경과 시간이 위에, 트렌드와 반응기 상태도가 가운데, 알람·조치 내역과 원료별 투입 현황이 아래에 있습니다. 그래프의 주황 표시는 pH 가 하한을 벗어났다가 자동 보정으로 돌아온 지점입니다.");
  pic(s, "W1", M, 1.65, 7.9, 5.15, "반응기 현황 화면");
  points(s, M + 8.25, 1.85, W - 2 * M - 8.25, [["핵심 값 5개", "목표 범위와 함께 표시, 벗어나면 색이 바뀝니다."], ["트렌드와 이상 표시", "언제 벗어났고 어떻게 돌아왔는지 그래프에 남습니다."], ["반응기 상태도", "펌프 3대와 반응기를 그림으로."], ["알람 · 투입 현황", "최근 조치와 계획 대비 투입량."]], 1.15); }

{ const s = page("실시간 트렌드와 레시피 관리", "값의 흐름을 보고, 기준을 정합니다",
    "트렌드는 pH·온도·교반·투입량을 같은 시간축으로 겹쳐 보고 이전 배치와 비교하거나 CSV 로 내보냅니다. 레시피는 목표 pH·온도·교반·원료별 투입 조건·운전 구간과 이상 시 대응(알람까지 시간, 보정 한도, 미복귀 정지 시간)을 담고, 바꿀 때마다 버전이 올라갑니다.");
  duo(s, ["W2", "W3"], [["실시간 트렌드", "4단 그래프, 커서 값, 이전 배치와 겹쳐 보기, CSV 내보내기"], ["레시피 관리", "목표 값 · 투입 조건 · 운전 구간 · 이상 시 대응 · 변경 이력"]]); }

{ const s = page("배치 이력과 배치 리포트", "배치마다 운전조건 · 사용량 · 이상 및 조치 내역이 자동으로 남습니다",
    "배치 이력은 배치별 상태, pH 이탈 시간, 알람 수, 판정을 목록으로 봅니다. 한 줄을 누르면 그 배치의 리포트가 열리고 운전 곡선, 원료 사용량 계획 대비 실적, 운전 일지를 PDF 로 내보낼 수 있습니다. 검증 보고서와 후속 공정 최적화 자료로 씁니다.");
  duo(s, ["W4", "W5"], [["배치 이력", "상태 · pH 이탈 시간 · 알람 수 · 총 투입량 · 판정"], ["배치 리포트", "운전 곡선, 계획 대비 사용량, 운전 일지, PDF 내보내기"]]); }

{ const s = page("알람·조치 내역과 KPI 리포트", "무슨 일이 있었고, 그래서 얼마나 나아졌는지",
    "알람 내역은 감지 값, 자동 조치, 복귀까지 걸린 시간, 결과를 남깁니다. KPI 리포트는 신청서의 두 지표(생산성, 불량률)를 배치 로그에서 자동 집계합니다. 화면의 '현재' 값은 화면 구성을 보이기 위한 예시이고 실제 값은 구축 후 운전 데이터로 채워집니다.");
  duo(s, ["W6", "W7"], [["알람·조치 내역", "감지 값 · 조치 · 복귀 시간 · 결과, 종류별 건수"], ["KPI 리포트", "생산성 지수 · 불량률을 도입 전과 같은 기준으로 비교 (수치는 예시)"]]); }

{ const s = page("폐수처리 연계와 설정", "원인 공정과 폐수처리를 잇고, 장비와 권한을 관리합니다",
    "폐수처리 연계는 공침 배치의 운전조건과 폐수 성상을 같은 화면에서 보는 화면으로, 기존 폐수처리 모니터링 데이터와 연결하는 것을 전제로 한 구성안입니다. 설정에서는 장비 연결, 신호 상태, pH 센서 교정 이력, 안전 설정, 알림 수신자, 사용자 권한을 관리합니다.");
  duo(s, ["W8", "W9"], [["폐수처리 연계", "배치별 폐수 부하와 폐수 성상 추이 (연계 구성안)"], ["설정", "장비 · 신호 상태 · 센서 교정 이력 · 안전 설정 · 알림 · 권한"]]); }

// ══ 기대효과와 진행 ═══════════════════════════════════════════════
section("기대효과와 진행");
{ const s = page("기대효과 — 핵심성과지표", "신청서에 적으신 목표를 그대로 옮겼습니다",
    "생산성은 구축 전 지수 100 에서 115 로(15% 향상), 불량률은 10.0% 에서 6.0% 로(40% 개선)가 목표입니다. 구축 전후 같은 기간 또는 같은 배치 수 기준으로 배치 로그, 알람 이력, 폐기 배치 수를 비교해 검증합니다.");
  const cw = 4.1, ch = 4.3;
  const base = { barDir: "col", showLegend: false, showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 14, dataLabelFontBold: true, dataLabelFontFace: "+mn-lt", dataLabelColor: THEME.colors.dk1,
    catAxisLabelFontFace: "+mn-lt", valAxisLabelFontFace: "+mn-lt", titleFontFace: "+mn-lt", catAxisLabelColor: THEME.colors.accent6, valAxisLabelColor: THEME.colors.accent6, catAxisLabelFontSize: 12, valAxisLabelFontSize: 11,
    valGridLine: { color: "D5DDEA", size: 0.75 }, catGridLine: { style: "none" }, showTitle: true, titleFontSize: 14, titleColor: THEME.colors.dk1, barGapWidthPct: 80 };
  s.addChart(pres.charts.BAR, [{ name: "생산성 지수", labels: ["구축 전", "구축 후 목표"], values: [100, 115] }], { ...base, x: M, y: 1.7, w: cw, h: ch, title: "생산성 지수 (구축 전 = 100)", chartColors: [THEME.colors.accent2], valAxisMinVal: 0, valAxisMaxVal: 140, objectName: "chart-productivity" });
  s.addChart(pres.charts.BAR, [{ name: "불량률", labels: ["구축 전", "구축 후 목표"], values: [10.0, 6.0] }], { ...base, x: M + cw + 0.3, y: 1.7, w: cw, h: ch, title: "불량률 (%, 폐기 배치 비율)", chartColors: [THEME.colors.accent1], valAxisMinVal: 0, valAxisMaxVal: 12, dataLabelFormatCode: "0.0", objectName: "chart-defect" });
  const x = M + 2 * cw + 0.65;
  card(s, x, 1.7, W - M - x, 2.05, "달성 방안", ["레시피 기반 자동 운전", "pH 이탈 자동 보정", "투입량 오류 조기 감지"], { fs: 14 });
  card(s, x, 3.95, W - M - x, 2.05, "검증 방법", ["구축 전후 같은 기간·배치 수", "배치 로그, 알람 이력, 폐기 배치 수 비교"], { fs: 14 });
  cap(s, M, 6.25, W - 2 * M, "생산성 향상률 = (구축 후 − 구축 전) ÷ 구축 전 × 100 = 15 %   ·   불량 개선율 = (구축 전 − 구축 후) ÷ 구축 전 × 100 = 40 %"); }

{ const s = page("진행 순서", "견적서 납기 기준 — 계약 후 1개월 이내",
    "먼저 현장 실사에서 기존 장비의 신호 방식과 설치 위치를 정하고, 분전함 제작·설치, 프로그램 적용과 시운전, 교육과 검증 순으로 진행합니다. 단계별 날짜는 계약 후 협의합니다.");
  const steps = [["현장 실사", ["기존 장비 신호 방식 확인", "분전함 위치 · 배선 경로", "레시피 값 · 알람 기준 협의"]], ["제작 · 설치", ["분전함 제작(릴레이 출력부 포함)", "센서 · 신호선 배선", "기존 제어반 신호 인출"]], ["적용 · 시운전", ["레시피 입력", "알람-보정-정지 동작 시험", "터치 화면 · 웹 화면 확인"]], ["교육 · 검증", ["운전자 교육", "배치 리포트 · KPI 집계 확인", "구축 전후 비교 자료 정리"]]];
  const w = (W - 2 * M - 0.9) / 4;
  steps.forEach(([h, b], i) => { const x = M + i * (w + 0.3); card(s, x, 1.75, w, 3.1, " ", b, { fs: 14 }); chip(s, x + 0.22, 1.9, i + 1);
    s.addText(h, { x: x + 0.8, y: 1.9, w: w - 1.0, h: 0.46, fontSize: 16, bold: true, color: C.accent2, margin: 0, valign: "middle", isTextBox: true, objectName: nm("sch-h") }); });
  s.addText("단계별 일정은 계약 후 협의하여 확정합니다.", { x: M, y: 5.15, w: W - 2 * M, h: 0.4, fontSize: 14, color: C.accent6, margin: 0, isTextBox: true, objectName: "sch-note" }); }

{ const s = page("확정이 필요한 사항", "이 자료의 그림은 시안입니다 — 아래 항목은 현장 실사와 협의로 정합니다",
    "제안 단계의 그림이므로 아직 정해지지 않은 것을 분명히 적었습니다. 특히 기존 반응기 컨트롤러와 pH 컨트롤러에서 값을 어떤 방식으로 받을 수 있는지가 구성에 가장 큰 영향을 줍니다.");
  const w = (W - 2 * M - 0.3) / 2;
  card(s, M, 1.7, w, 2.3, "현장에서 확인할 것", ["기존 반응기 컨트롤러 · pH 컨트롤러의 신호 출력 방식", "펌프의 외부 제어 입력 가능 여부", "분전함 설치 위치와 전원, 배선 경로"]);
  card(s, M + w + 0.3, 1.7, w, 2.3, "협의로 정할 것", ["레시피 값(목표 pH, 투입 속도, 허용오차)", "알람까지 시간, 보정 한도, 미복귀 정지 시간", "알림 수신자와 방법, 사용자 권한"]);
  card(s, M, 4.2, W - 2 * M, 1.75, "이 자료를 보실 때", ["화면 속 수치(pH 11.00, 52 ℃, 800 rpm, NCM811-A 등)는 화면 구성을 보이기 위한 예시 값입니다", "설치 모습은 보내주신 현장 사진에 분전함 사진을 합성한 것으로, 실제 설치 전의 예상 모습입니다", "화면에 넣은 세부 기능의 범위는 계약 범위에 맞춰 조정합니다"], { dark: true }); }

(async () => {
  await pres.writeFile({ fileName: OUT });
  if (APPLY) { const { applyTheme } = require(path.resolve(APPLY)); await applyTheme(OUT, THEME); }
  console.log("✓", OUT);
})();
