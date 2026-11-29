#!/usr/bin/env python3
"""눌러 볼 수 있는 화면 데모 한 장(demo/index.html)을 만든다.
웹 9개 · 터치 13개 화면 시안(src/web.html · dashboard.html · hmi-all.html)을 그대로 가져와
섀도 DOM 두 개에 넣고, 메뉴와 버튼을 눌러 화면을 오가게 한다.   python3 src/build-demo.py"""
import base64, json, re
from pathlib import Path
H = Path(__file__).resolve().parent; ROOT = H.parent
rd = lambda n: (H/n).read_text(encoding="utf-8")
def style(t): return re.search(r"<style>(.*?)</style>", t, re.S).group(1)
def between(t, a, b): i = t.index(a); return t[i:t.index(b, i)]
fix = lambda css: css.replace(":root", ":host").replace('"Pretendard"', '"Pretendard","Noto Sans KR"')

common = re.sub(r"@font-face\{.*?\}\n", "", rd("common.css"), flags=re.S)
web, dash, hmi = rd("web.html"), rd("dashboard.html"), rd("hmi-all.html")
web_css = fix(common + style(dash) + style(web)) + ':host{display:block;width:1600px;height:1000px;background:var(--bg);color:var(--tx);font-family:"Pretendard","Noto Sans KR",system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}aside a{cursor:pointer}[data-go],[data-act],[data-ack],.btn{cursor:pointer}input{outline:none}.in:focus-within{border-color:#0F3B78;box-shadow:0 0 0 3px #0F3B7822}'
hmi_css = fix(common + style(hmi)) + ':host{display:block;width:800px;height:480px;background:var(--navy);font-family:"Pretendard","Noto Sans KR",system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}[data-h]{cursor:pointer}:host{user-select:none}'
web_js = between(web, "// ── 작은 차트 도구", "document.getElementById('main').innerHTML")
hmi_js = between(hmi, "const LOGO=", "document.getElementById('app').innerHTML")
dash_main = re.search(r"<main>(.*?)</main>", dash, re.S).group(1)
dash_js = re.findall(r"<script>(.*?)</script>", dash, re.S)[-1].replace("document.getElementById('chart')", "root.getElementById('chart')")
logo = re.search(r'<div class="logo">.*?</div></div>', web, re.S).group(0)
font = base64.b64encode((ROOT.parent.parent.parent/"public/fonts/PretendardVariable.subset.woff2").read_bytes()).decode()

page = r'''<title>공침반응기 모니터링 데모</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;600;700;800&display=swap">
<style>
/* 탭 두 개(웹 / 터치) + 실제 크기 화면을 폭에 맞춰 줄여 보여 주는 무대 + 아래의 "상황 만들어 보기" 판. 어두운 한 가지 모습. */
@font-face{font-family:"Pretendard";src:url(data:font/woff2;base64,__FONT__) format("woff2-variations");font-weight:100 900;font-display:swap}
:root{--ink:#0A1324;--panel:#111D33;--panel2:#18263F;--line:#26375A;--cyan:#22C3E6;--text:#EAF0FA;--text2:#A9B6CC;--text3:#7D8BA3;--ok:#3DD68C;--amber:#FFB020;--red:#FF6B6B;
  --font:"Pretendard","Noto Sans KR",system-ui,sans-serif;color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
body{background:var(--ink);color:var(--text);font-family:var(--font);font-size:15px;line-height:1.5;-webkit-font-smoothing:antialiased;
  padding-block:20px 32px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1500px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.hd{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px 20px}
.hd h1{margin:0;font-size:24px;font-weight:800;letter-spacing:-.02em;text-wrap:balance}
.hd p{margin:0;color:var(--text2);font-size:14px;flex:1 1 320px;min-width:0}
.bar1{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.tabs{display:flex;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:5px;width:max-content;max-width:100%}
button{font:inherit;cursor:pointer}
.tabs button{font-weight:700;color:var(--text2);background:transparent;border:1px solid transparent;border-radius:8px;padding:9px 16px}
.tabs button[aria-selected="true"]{background:var(--cyan);color:#03222B}
button:focus-visible{outline:3px solid #7FE3F7;outline-offset:2px}
#simstate{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;border:1px solid var(--line);background:var(--panel);border-radius:12px;padding:8px 14px;flex:1 1 320px;min-width:0;font-variant-numeric:tabular-nums}
#simstate b{font-weight:800}#simstate span{color:var(--text2);font-size:13.5px}
#simstate[data-kind="ok"] b{color:var(--ok)}#simstate[data-kind="w"]{border-color:var(--amber)}#simstate[data-kind="w"] b{color:var(--amber)}
#simstate[data-kind="c"]{border-color:var(--red);background:#B3261E26}#simstate[data-kind="c"] b{color:var(--red)}
#pause{color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:9px 14px;font-weight:700}
.stage{position:relative;width:100%;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#000;touch-action:manipulation}
.stage>div{position:absolute;left:0;top:0;transform-origin:0 0}
.hmiwrap{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:18px;align-items:start}
.dev{background:linear-gradient(160deg,#F3EEDC,#DCD4BB);border-radius:18px;padding:5% 7% 7%;box-shadow:0 18px 40px rgba(0,0,0,.45)}
.dev .stage{border:10px solid #0b0d10;border-radius:10px}
.dev .plate{margin:5% auto 0;width:62%;background:#ECEAE4;color:#1c1c1c;text-align:center;padding:8px 6px;font-weight:600;font-size:clamp(11px,1.5vw,17px);line-height:1.3}
.dev .plate small{display:block;font-weight:500;font-size:.72em}
.pick{display:flex;flex-direction:column;gap:6px;min-width:0}
.pick h2,.sim h2{margin:0 0 4px;font-size:15px;font-weight:800}
.pick button{text-align:left;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 12px;color:var(--text);font-weight:700}
.pick button small,.faults button small{display:block;color:var(--text2);font-weight:500;font-size:12.5px}
.pick button[aria-current="true"]{border-color:var(--cyan);background:#22C3E61A}
.sim{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:18px;border:1px solid var(--line);background:var(--panel);border-radius:14px;padding:16px}
.sim p{margin:0 0 10px;color:var(--text2);font-size:13.5px}
.faults{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px}
.faults button{text-align:left;background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--text)}
.faults button b{display:block;font-weight:800}
.faults button[aria-pressed="true"]{border-color:var(--amber);background:#FFB0201F}
.faults button[aria-pressed="true"] b::after{content:" · 켜짐";color:var(--amber);font-weight:700}
#f-reset{margin-top:8px;background:transparent;border:1px solid var(--line);border-radius:10px;padding:8px 14px;color:var(--text);font-weight:700}
#simlog{list-style:none;margin:0;padding:0;font-size:13.5px;display:flex;flex-direction:column;gap:5px;font-variant-numeric:tabular-nums}
#simlog time{color:var(--text3);margin-right:8px}
#toast{position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);max-width:min(92vw,640px);z-index:50;background:#0B1A33;border:1.5px solid var(--cyan);color:#fff;border-radius:12px;padding:12px 18px;font-weight:600;box-shadow:0 10px 30px rgba(0,0,0,.5)}
#toast[data-kind="ok"]{border-color:var(--ok)}#toast[data-kind="w"]{border-color:var(--amber)}#toast[data-kind="c"]{border-color:var(--red);background:#5a1512}
.foot{color:var(--text3);font-size:13px;margin:8px 0 0}
@media (max-width:820px){.hmiwrap,.sim{grid-template-columns:minmax(0,1fr)}.hd h1{font-size:20px}}
</style>
<div class="wrap">
  <div class="hd"><h1>공침반응기 모니터링 시스템 — 눌러 보는 데모</h1>
    <p>모의 반응기 한 대가 돌고 있습니다. 화면의 버튼을 누르면 반응하고, 아래 [상황 만들어 보기]로 이상을 일으키면 감지 → 알람 → 보정 → 정지가 실제로 진행됩니다. 시간은 10배 빠르게 흐르고, 실제 장비와는 연결되어 있지 않습니다.</p></div>
  <div class="bar1">
    <div class="tabs" role="tablist" aria-label="화면 종류">
      <button id="tab-web" role="tab" aria-selected="true" aria-controls="pane-web">웹 화면 (PC)</button>
      <button id="tab-hmi" role="tab" aria-selected="false" aria-controls="pane-hmi">현장 터치 화면</button></div>
    <div id="simstate" aria-live="polite"></div>
    <button id="pause" aria-pressed="false">❚❚ 시간 멈추기</button></div>
  <section id="pane-web" role="tabpanel" aria-labelledby="tab-web">
    <div class="stage" id="stage-web" style="aspect-ratio:1600/1000"><div id="host-web"></div></div>
    <p class="foot">왼쪽 메뉴로 화면을 오갑니다. 레시피 값을 고쳐 저장하면 판정 기준이 바뀌고, [원격 투입 정지]는 실제로 모의 반응기를 멈춥니다. PC 화면이라 좁은 화면에서는 작게 보입니다.</p></section>
  <section id="pane-hmi" role="tabpanel" aria-labelledby="tab-hmi" hidden>
    <div class="hmiwrap">
      <div class="dev"><div class="stage" id="stage-hmi" style="aspect-ratio:800/480"><div id="host-hmi"></div></div>
        <div class="plate">공침반응기 모니터링 시스템<small>유한회사 에이엠피</small></div></div>
      <div class="pick" id="pick"><h2>화면 고르기 <span style="font-weight:500;color:var(--text3);font-size:13px">· 화면 안의 버튼도 눌립니다</span></h2></div></div>
    <p class="foot">분전함 앞면의 7인치(800×480) 터치 화면입니다. 정지 뒤 재개는 여기서만 할 수 있습니다.</p></section>
  <section class="sim" aria-label="상황 만들어 보기">
    <div><h2>상황 만들어 보기</h2><p>눌러서 이상을 일으키고, 다시 누르면 해제합니다. 웹과 터치 화면이 같은 반응기를 보고 있어 양쪽이 함께 바뀝니다.</p>
      <div class="faults" id="faults"></div><button id="f-reset">모두 정상으로 되돌리기</button></div>
    <div><h2>일어난 일</h2><ul id="simlog"></ul></div></section>
</div>
<div id="toast" role="status" hidden></div>
<script>
const WEB=(()=>{__WEBJS__
  V._reset=()=>{seed=7}; return V;})();
const LOGO_WEB=__LOGO__;
const WEB_CSS=`__WEBCSS__`;
const HMI_CSS=`__HMICSS__`;
__LIVEJS__
</script>
'''
bt = lambda s: s.replace("\\", "\\\\").replace("`", "\\`").replace("${", "\\${")
out = (page.replace("__FONT__", font).replace("__WEBJS__", web_js).replace("__LOGO__", json.dumps(logo, ensure_ascii=False))
       .replace("__WEBCSS__", bt(web_css)).replace("__HMICSS__", bt(hmi_css)).replace("__LIVEJS__", rd("demo-live.js")))
(ROOT/"demo").mkdir(exist_ok=True); (ROOT/"demo/index.html").write_text(out, encoding="utf-8")
print("✓ demo/index.html", len(out)//1024, "KB")
