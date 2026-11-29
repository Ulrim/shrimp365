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
web_css = fix(common + style(dash) + style(web)) + ':host{display:block;width:1600px;height:1000px;background:var(--bg);color:var(--tx);font-family:"Pretendard","Noto Sans KR",system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}aside a{cursor:pointer}[data-go]{cursor:pointer}'
hmi_css = fix(common + style(hmi)) + ':host{display:block;width:800px;height:480px;background:var(--navy);font-family:"Pretendard","Noto Sans KR",system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}.btn,.box,.it{cursor:pointer}'
web_js = between(web, "// ── 작은 차트 도구", "document.getElementById('main').innerHTML")
hmi_js = between(hmi, "const LOGO=", "document.getElementById('app').innerHTML")
dash_main = re.search(r"<main>(.*?)</main>", dash, re.S).group(1)
dash_js = re.findall(r"<script>(.*?)</script>", dash, re.S)[-1].replace("document.getElementById('chart')", "root.getElementById('chart')")
logo = re.search(r'<div class="logo">.*?</div></div>', web, re.S).group(0)
font = base64.b64encode((ROOT.parent.parent.parent/"public/fonts/PretendardVariable.subset.woff2").read_bytes()).decode()

page = r'''<title>공침반응기 화면 데모</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;600;700;800&display=swap">
<style>
/* 한 화면 = 탭 두 개(웹 / 터치) + 실제 크기 화면을 폭에 맞춰 줄여 보여 주는 무대. 어두운 한 가지 모습으로 고정한다. */
@font-face{font-family:"Pretendard";src:url(data:font/woff2;base64,__FONT__) format("woff2-variations");font-weight:100 900;font-display:swap}
:root{--ink:#0A1324;--panel:#111D33;--panel2:#18263F;--line:#26375A;--cyan:#22C3E6;--text:#EAF0FA;--text2:#A9B6CC;--text3:#7D8BA3;--ok:#3DD68C;
  --font:"Pretendard","Noto Sans KR",system-ui,sans-serif;color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
html,body{height:auto}
body{background:var(--ink);color:var(--text);font-family:var(--font);font-size:15px;line-height:1.5;-webkit-font-smoothing:antialiased;
  padding-block:20px 32px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1500px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.hd{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px 20px}
.hd h1{margin:0;font-size:24px;font-weight:800;letter-spacing:-.02em;text-wrap:balance}
.hd p{margin:0;color:var(--text2);font-size:14px;flex:1 1 320px;min-width:0}
.tabs{display:flex;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:5px;width:max-content;max-width:100%}
.tabs button,.pick button{font:inherit;font-weight:700;color:var(--text2);background:transparent;border:1px solid transparent;border-radius:8px;padding:9px 16px;cursor:pointer}
.tabs button[aria-selected="true"]{background:var(--cyan);color:#03222B}
.tabs button:focus-visible,.pick button:focus-visible{outline:3px solid #7FE3F7;outline-offset:2px}
.stage{position:relative;width:100%;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#000}
.stage>div{position:absolute;left:0;top:0;transform-origin:0 0}
.hmiwrap{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:18px;align-items:start}
.dev{background:linear-gradient(160deg,#F3EEDC,#DCD4BB);border-radius:18px;padding:5% 7% 7%;box-shadow:0 18px 40px rgba(0,0,0,.45)}
.dev .stage{border:10px solid #0b0d10;border-radius:10px}
.dev .plate{margin:5% auto 0;width:62%;background:#ECEAE4;color:#1c1c1c;text-align:center;padding:8px 6px;font-weight:600;font-size:clamp(11px,1.5vw,17px);line-height:1.3}
.dev .plate small{display:block;font-weight:500;font-size:.72em}
.pick{display:flex;flex-direction:column;gap:6px;min-width:0}
.pick h2{margin:0 0 4px;font-size:15px;font-weight:800}
.pick button{display:grid;grid-template-columns:42px 1fr;gap:8px;text-align:left;background:var(--panel);border-color:var(--line);padding:8px 12px;color:var(--text)}
.pick button b{color:var(--text3);font-weight:700}
.pick button small{display:block;color:var(--text2);font-weight:500;font-size:12.5px}
.pick button[aria-current="true"]{border-color:var(--cyan);background:#22C3E61A}
.pick button[aria-current="true"] b{color:var(--cyan)}
.foot{color:var(--text3);font-size:13px}
@media (max-width:820px){.hmiwrap{grid-template-columns:minmax(0,1fr)}.hd h1{font-size:20px}}
</style>
<div class="wrap">
  <div class="hd"><h1>공침반응기 이상상황 감지·제어 — 화면 데모</h1>
    <p>메뉴와 버튼을 눌러 화면을 오가 볼 수 있는 시안입니다. 수치는 모두 예시 값이고, 장비와 연결되어 있지 않습니다.</p></div>
  <div class="tabs" role="tablist" aria-label="화면 종류">
    <button id="tab-web" role="tab" aria-selected="true" aria-controls="pane-web">웹 화면 (PC)</button>
    <button id="tab-hmi" role="tab" aria-selected="false" aria-controls="pane-hmi">현장 터치 화면</button></div>
  <section id="pane-web" role="tabpanel" aria-labelledby="tab-web">
    <div class="stage" id="stage-web" style="aspect-ratio:1600/1000"><div id="host-web"></div></div>
    <p class="foot">왼쪽 메뉴로 9개 화면을 오갑니다. [배치 이력]에서 "리포트 ›"를 누르면 배치 리포트가 열립니다. PC 화면 시안이라 좁은 화면에서는 작게 보입니다.</p></section>
  <section id="pane-hmi" role="tabpanel" aria-labelledby="tab-hmi" hidden>
    <div class="hmiwrap">
      <div class="dev"><div class="stage" id="stage-hmi" style="aspect-ratio:800/480"><div id="host-hmi"></div></div>
        <div class="plate">공침반응기 모니터링 시스템<small>주식회사 컬리버</small></div></div>
      <div class="pick" id="pick"><h2>화면 고르기 <span style="font-weight:500;color:var(--text3);font-size:13px">· 화면 안의 버튼도 눌립니다</span></h2></div></div>
    <p class="foot">분전함 앞면의 7인치(800×480) 터치 화면입니다.</p></section>
</div>
<script>
const WEB=(()=>{__WEBJS__
  V.dash=()=>__DASH__; V._reset=()=>{seed=7}; return V;})();
function dashChart(root){__DASHJS__}
const HMI=(()=>{__HMIJS__
  V.main=()=>hdr('R-01 · 5 L · 배치 B-0712-02 · 레시피 NCM811-A',RUN)+`<div class="body" style="grid-template-rows:minmax(0,1fr) auto">
   <div style="display:grid;grid-template-columns:1.25fr 1fr 1fr 1fr;gap:8px;min-height:0">
    <div class="box" style="border-color:#22C3E688;background:linear-gradient(180deg,#22C3E614,transparent 60%),var(--navy2)"><h2>pH <em>✓ 정상</em></h2><div class="v" style="font-size:70px">11.02</div><div class="sub">목표 11.00 ± 0.10 · 자동 보정</div></div>
    <div class="box"><h2>온도 <em>✓</em></h2><div class="v">52.3<small>℃</small></div><div class="sub">목표 52.0 ± 1.0</div></div>
    <div class="box"><h2>교반 <em>✓</em></h2><div class="v">800<small>rpm</small></div><div class="sub">설정 800 · 부하 정상</div></div>
    <div class="box"><h2>경과 시간</h2><div class="v">06:42</div><div class="sub">전체 20:00 · 34 %</div></div></div>
   ${pumps([OK,'<span class="tg ok">운전 · pH 연동</span>',OK])}</div>
   <div class="bot" style="grid-auto-columns:auto;grid-template-columns:1fr auto auto auto auto"><div class="btn" style="justify-content:flex-start;border-color:#3DD68C55;background:#3DD68C14;font-size:15px;text-align:left">✓ 정상 운전 — 모든 값이 레시피 범위 안에 있습니다<br><span style="font-weight:500;font-size:12.5px;color:var(--txt-d2)">최근 이상: 10:14 pH 10.86 → NaOH 자동 보정 후 2분 만에 복귀</span></div><div class="btn" style="min-width:76px">레시피</div><div class="btn" style="min-width:76px">트렌드</div><div class="btn" style="min-width:76px">알람</div><div class="btn r" style="min-width:90px">정지</div></div>`;
  V._reset=()=>{seed=11}; return V;})();

const LOGO_WEB=__LOGO__;
const NAV=[['dash','반응기 현황'],['trend','실시간 트렌드'],['recipe','레시피 관리'],['batches','배치 이력'],['alarms','알람·조치 내역'],['kpi','KPI 리포트'],['waste','폐수처리 연계'],['settings','설정']];
const SCREENS=[['main','H01','현재 화면 — 정상','pH·온도·교반·경과 시간, 펌프 3대'],['warn','H02','주의 — 자동 보정','pH 이탈, 보정 내용, 정지까지 남은 시간'],['stop','H03','위험 — 투입 정지','인터록, 원인 추정, 지금 할 일'],
 ['trend','H04','트렌드','pH 그래프와 목표 범위'],['recipe','H05','레시피 선택','목록과 조건 확인'],['start','H06','배치 시작','사전 점검 6항목'],['alarms','H07','알람 내역','시각·등급·조치·결과'],
 ['pump','H08','펌프 수동','유량 조절, 시작/정지, 시험 토출'],['confirm','H09','정지 확인','투입만 정지 / 배치 중단'],['menu','H10','설정 메뉴','교정·보정·네트워크·화면'],
 ['calib','H11','pH 센서 교정','2점 교정 단계'],['info','H12','기기 정보','장비 정보, 연결 상태'],['offline','H13','통신 끊김','끊겨도 장비 단독 동작']];

// ── 웹 ──
const rw=document.getElementById('host-web').attachShadow({mode:'open'});
rw.innerHTML=`<style>__WEBCSS__</style><div class="app"><aside>${LOGO_WEB}<nav id="nav"></nav><div class="foot">장비 R-01 연결됨 · 1초 주기<br>마지막 수신 14:32:05</div></aside><main id="main"></main></div>`;
function showWeb(s){ WEB._reset(); const key=s==='report'?'batches':s, m=rw.getElementById('main');
  rw.getElementById('nav').innerHTML=NAV.map(([k,t])=>`<a data-go="${k}" class="${k===key?'on':''}">${t}${k==='alarms'?' <em>1</em>':''}</a>`).join('');
  m.style.cssText=s==='dash'?'display:grid;grid-template-rows:auto auto 1fr auto;gap:14px':'';
  m.innerHTML=WEB[s](); if(s==='dash') dashChart(rw); }
rw.addEventListener('click',e=>{ const a=e.target.closest('[data-go]'); if(a){showWeb(a.dataset.go);return}
  const t=(e.target.textContent||'').trim(); if(t.startsWith('리포트')||e.target.closest('tr')&&rw.getElementById('main').textContent.includes('배치 목록')&&e.target.closest('table')&&e.target.closest('tr').querySelector('td b')) showWeb('report');
  else if(t.includes('목록')&&t.length<6) showWeb('batches'); });

// ── 터치 ──
const rh=document.getElementById('host-hmi').attachShadow({mode:'open'});
rh.innerHTML=`<style>__HMICSS__</style><div id="app"></div>`;
const pick=document.getElementById('pick'); let cur='main';
SCREENS.forEach(([k,n,t,d])=>{const b=document.createElement('button');b.id='pick-'+k;b.innerHTML=`<b>${n}</b><span>${t}<small>${d}</small></span>`;b.onclick=()=>showHmi(k);pick.appendChild(b)});
function showHmi(k){ cur=k; HMI._reset(); rh.getElementById('app').innerHTML=HMI[k](); SCREENS.forEach(([s])=>document.getElementById('pick-'+s).setAttribute('aria-current',s===k)); }
const GO=[['이 레시피로','start'],['배치 시작','main'],['‹ 레시피','recipe'],['‹ 설정','menu'],['‹ 현재 화면','main'],['‹ 뒤로','main'],['취소','main'],['투입 재개','main'],['배치 중단','main'],['길게 눌러','main'],['투입 정지','stop'],
 ['펌프 시험','pump'],['펌프 수동','pump'],['알람','alarms'],['레시피','recipe'],['트렌드','trend'],['전체 정지','confirm'],['정지','confirm'],['pH 센서 교정','calib'],['기기 정보','info'],['이 값으로 확정','menu'],['‹ 이전 단계','menu'],['네트워크','info']];
rh.addEventListener('click',e=>{ const el=e.target.closest('.btn,.box'); if(!el) return; const t=el.textContent; if(el.classList.contains('box')&&cur!=='menu') return;
  for(const [w,to] of GO){ if(t.includes(w)){ if(to!==cur) showHmi(to); return } } });

// ── 탭 · 크기 맞춤 ──
function fit(){ for(const [id,w] of [['web',1600],['hmi',800]]){ const st=document.getElementById('stage-'+id); if(!st.clientWidth) continue; document.getElementById('host-'+id).style.transform='scale('+st.clientWidth/w+')'; } }
function tab(which){ for(const id of ['web','hmi']){ document.getElementById('tab-'+id).setAttribute('aria-selected',id===which); document.getElementById('pane-'+id).hidden=id!==which; } fit(); }
document.getElementById('tab-web').onclick=()=>tab('web'); document.getElementById('tab-hmi').onclick=()=>tab('hmi');
new ResizeObserver(fit).observe(document.querySelector('.wrap')); window.addEventListener('resize',fit);
showWeb('dash'); showHmi('main'); fit();
</script>
'''
bt = lambda s: s.replace("\\", "\\\\").replace("`", "\\`").replace("${", "\\${")
out = (page.replace("__FONT__", font).replace("__WEBJS__", web_js).replace("__HMIJS__", hmi_js).replace("__DASHJS__", dash_js)
       .replace("__DASH__", json.dumps(dash_main, ensure_ascii=False)).replace("__LOGO__", json.dumps(logo, ensure_ascii=False))
       .replace("__WEBCSS__", bt(web_css)).replace("__HMICSS__", bt(hmi_css)))
(ROOT/"demo").mkdir(exist_ok=True); (ROOT/"demo/index.html").write_text(out, encoding="utf-8")
print("✓ demo/index.html", len(out)//1024, "KB")
