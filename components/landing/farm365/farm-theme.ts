// Farm365 랜딩 전용 스타일. Shrimp365 랜딩의 "운영 콘솔" 체계(components/landing/ops-theme.ts —
// 평면·모노 숫자·얇은 선)를 그대로 따르되 강조색을 농업 녹색(#15803D, globals.css 의
// [data-mode="agriculture"] --brand 와 같은 값)으로 바꿨다.
//
// `.f365` 아래에만 걸려 앱의 다른 화면으로 새지 않는다. OPS_CSS 를 가져다 덮어쓰지 않고 따로 둔
// 이유: 새우 랜딩을 고칠 때 Farm365 랜딩이 같이 바뀌면 안 된다.
//
// 대비(WCAG AA):
//   본문 --f-ink / 보조 --f-sub 는 두 모드 모두 배경 대비 4.5:1 이상.
//   버튼 바탕은 두 모드 모두 #15803D(흰 글자 5.0:1). 어두운 모드에서 강조 글자는 #4ADE80.

export const FARM_CSS = `
.f365{
  --f-accent:#15803D; --f-accent-ink:#166534; --f-accent2:#16A34A; --f-btn:#15803D; --f-btn-hover:#166534;
  --f-bg:#F5F8F5; --f-panel:#FFFFFF; --f-ink:#0F2418; --f-sub:#46594D;
  --f-muted:#EAF2EC; --f-border:#D3E2D8; --f-hair:#E3ECE6;
  --f-warn:#B45309; --f-test:#9A3412; --f-test-bg:#FFF4E5;
  --f-mono:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
  --f-maxw:1120px;
  background:var(--f-bg); color:var(--f-ink); min-height:100vh; overflow-x:clip;
  font-size:16px; line-height:1.6;
}
@media (prefers-color-scheme:dark){
  .f365{
    --f-accent:#4ADE80; --f-accent-ink:#4ADE80; --f-accent2:#22C55E;
    --f-bg:#0A120E; --f-panel:#101C16; --f-ink:#E5F0E9; --f-sub:#9EB3A6;
    --f-muted:#15241C; --f-border:#24382D; --f-hair:#1A2A21;
    --f-warn:#FBBF24; --f-test:#FDBA74; --f-test-bg:#2A1A0C;
  }
}
.f365 *{box-sizing:border-box}
.f365 .mono{font-family:var(--f-mono);font-variant-numeric:tabular-nums}
.f365 .f365-wrap{max-width:var(--f-maxw);margin:0 auto;padding:0 24px}
.f365 :where(a){color:inherit;text-decoration:none}
.f365 :focus-visible{outline:2px solid var(--f-accent);outline-offset:2px;border-radius:6px}
.f365 :where(h1,h2,h3){margin:0;text-wrap:balance;letter-spacing:-.01em;line-height:1.25}
.f365 :where(p){margin:0}
.f365 .f365-eyebrow{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--f-accent);font-weight:600}
.f365 section[id]{scroll-margin-top:76px}

/* skip link */
.f365-skip{position:absolute;left:12px;top:-60px;z-index:50;background:var(--f-btn);color:#fff!important;padding:10px 14px;border-radius:8px;font-weight:600}
.f365-skip:focus{top:10px}

/* header */
.f365-header{position:sticky;top:0;z-index:30;background:color-mix(in srgb,var(--f-bg) 90%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--f-hair)}
.f365-nav{display:flex;align-items:center;gap:20px;min-height:64px}
.f365-brand{display:flex;align-items:center;gap:10px;min-height:44px}
.f365-brand .nm{display:block;font-weight:700;letter-spacing:-.02em;font-size:17px;line-height:1.1}
.f365-brand .tg{display:block;font-family:var(--f-mono);font-size:10px;letter-spacing:.15em;color:var(--f-accent);line-height:1.3;margin-top:2px}
.f365-mark{width:30px;height:30px;border:1.5px solid var(--f-accent);border-radius:8px;display:grid;place-items:center;color:var(--f-accent);flex:0 0 auto}
.f365-links{display:flex;gap:4px;margin-left:10px;font-size:14px;color:var(--f-sub)}
.f365-links a{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;border-radius:8px}
.f365-links a:hover{color:var(--f-ink);background:var(--f-muted)}
.f365-navright{margin-left:auto;display:flex;align-items:center;gap:8px}
.f365-subnav{display:none}

.f365-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:44px;padding:0 16px;border-radius:8px;font-size:14px;font-weight:600;border:1px solid transparent;cursor:pointer;transition:background .16s ease,border-color .16s ease,color .16s ease;white-space:nowrap;font-family:inherit;line-height:1.2}
.f365-btn.lg{min-height:48px;padding:0 22px;font-size:15.5px}
.f365-btn.primary{background:var(--f-btn);color:#fff}
.f365-btn.primary:hover{background:var(--f-btn-hover)}
.f365-btn.ghost{border-color:var(--f-border);color:var(--f-ink);background:var(--f-panel)}
.f365-btn.ghost:hover{background:var(--f-muted)}
.f365-btn.oncolor{background:#fff;color:#14532D}
.f365-btn.oncolor:hover{background:#F0FDF4}
.f365-btn.oncolor-ghost{border-color:rgba(255,255,255,.55);color:#fff;background:transparent}
.f365-btn.oncolor-ghost:hover{background:rgba(255,255,255,.12)}

/* hero */
.f365-hero{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:center;padding:72px 0 60px}
.f365-h1{font-size:clamp(28px,4.2vw,46px);font-weight:800;line-height:1.18;margin:14px 0 18px;word-break:keep-all}
.f365-h1 b{color:var(--f-accent);font-weight:800}
.f365-lede{font-size:16.5px;color:var(--f-sub);max-width:46ch;margin-bottom:26px;word-break:keep-all}
.f365-cta-row{display:flex;flex-wrap:wrap;gap:12px}
.f365-trust{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:13px;color:var(--f-sub);margin-top:22px;padding:0;list-style:none}
.f365-trust li{display:inline-flex;align-items:center;gap:7px}
.f365-trust svg{color:var(--f-accent);flex:0 0 auto}

/* figures (screenshots) */
.f365-fig{margin:0;min-width:0}
.f365-frame{background:var(--f-panel);border:1px solid var(--f-border);border-radius:14px;overflow:hidden}
.f365-frame img{display:block;width:100%;height:auto}
.f365-herostack{display:flex;flex-direction:column;gap:10px;padding:12px;background:var(--f-muted)}
.f365-herostack img{border-radius:8px}
.f365-company a{display:inline-flex;align-items:center;min-height:44px}
.f365-frame.dark{background:#0B1220;border-color:#1F2A3D}
.f365-figcap{display:flex;gap:7px;align-items:flex-start;font-size:13px;color:var(--f-sub);margin-top:10px;line-height:1.5}
.f365-figcap svg{flex:0 0 auto;margin-top:2px}
.f365-tag{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}
.f365-tag.test{color:var(--f-test);background:var(--f-test-bg);border:1px solid color-mix(in srgb,var(--f-test) 35%,transparent)}
.f365-tag.real{color:var(--f-accent-ink);background:var(--f-muted);border:1px solid color-mix(in srgb,var(--f-accent) 30%,transparent)}

/* sections */
.f365-blk{padding:72px 0}
.f365-panelbg{background:var(--f-panel);border-top:1px solid var(--f-hair);border-bottom:1px solid var(--f-hair)}
.f365-sec-head{max-width:60ch;margin-bottom:34px}
.f365-h2{font-size:clamp(24px,3vw,34px);font-weight:800;margin:10px 0 10px;word-break:keep-all}
.f365-sec-head p{color:var(--f-sub);font-size:15.5px;word-break:keep-all}

/* features — 6칸 격자: 앞의 둘은 3칸, 뒤의 셋은 2칸 */
.f365-feat{display:grid;grid-template-columns:repeat(6,1fr);gap:14px;padding:0;margin:0;list-style:none}
.f365-card{grid-column:span 2;background:var(--f-panel);border:1px solid var(--f-border);border-radius:12px;padding:22px;display:flex;flex-direction:column}
.f365-card.wide{grid-column:span 3}
.f365-cic{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;background:var(--f-muted);color:var(--f-accent);margin-bottom:14px}
.f365-card h3{font-size:17px;font-weight:700;margin-bottom:8px}
.f365-card>p{font-size:14.5px;color:var(--f-sub);word-break:keep-all}
.f365-points{list-style:none;padding:0;margin:14px 0 0;display:flex;flex-direction:column;gap:7px}
.f365-points li{display:flex;gap:8px;font-size:14px;line-height:1.5;word-break:keep-all}
.f365-points svg{color:var(--f-accent);flex:0 0 auto;margin-top:3px}
.f365-note{margin-top:auto;padding-top:14px;font-size:12.5px;color:var(--f-sub);display:flex;gap:6px;align-items:flex-start;line-height:1.5;word-break:keep-all}
.f365-note svg{flex:0 0 auto;margin-top:2px}

/* field screens */
.f365-shots{display:grid;grid-template-columns:minmax(0,.62fr) minmax(0,1.38fr);gap:20px;align-items:start}
.f365-shots-side{display:flex;flex-direction:column;gap:20px;min-width:0}
.f365-shot h3{font-size:15.5px;font-weight:700;margin-bottom:4px}
.f365-shot .d{font-size:13.5px;color:var(--f-sub);margin-bottom:12px;word-break:keep-all}
.f365-phone{max-width:300px;margin:0 auto}
.f365-phone .f365-frame{border-radius:22px}
.f365-srcnote{margin-top:26px;font-size:13px;color:var(--f-sub);display:flex;gap:8px;align-items:flex-start;word-break:keep-all}
.f365-srcnote svg{flex:0 0 auto;margin-top:2px;color:var(--f-accent)}

/* steps */
.f365-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding:0;margin:0;list-style:none;counter-reset:none}
.f365-step{border-top:2px solid var(--f-accent);padding:16px 2px 0}
.f365-stepnum{font-size:12.5px;color:var(--f-accent);font-weight:600;letter-spacing:.1em;display:flex;align-items:center;gap:8px}
.f365-step h3{font-size:16px;font-weight:700;margin:8px 0 6px}
.f365-step p{font-size:14px;color:var(--f-sub);word-break:keep-all}

/* case studies (플래그로 꺼 둠) */
.f365-cases{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}

/* faq — <details> 로 JS 없이 열고 닫는다 */
.f365 .f365-faqwrap{max-width:780px}
.f365-faqs{display:flex;flex-direction:column;gap:10px}
.f365-faq{background:var(--f-bg);border:1px solid var(--f-border);border-radius:10px}
.f365-faq summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px;padding:14px 18px;font-size:15.5px;font-weight:600;cursor:pointer;border-radius:10px}
.f365-faq summary::-webkit-details-marker{display:none}
.f365-faq summary:hover{background:var(--f-muted)}
.f365-faq summary svg{flex:0 0 auto;transition:transform .16s ease;color:var(--f-sub)}
.f365-faq[open] summary svg{transform:rotate(180deg)}
.f365-faqa{padding:0 18px 18px;color:var(--f-sub);font-size:14.5px;line-height:1.7;word-break:keep-all}
.f365-faqa p+p{margin-top:8px}

/* final cta */
.f365-finalcta{background:#14532D;border-radius:16px;padding:52px 40px;text-align:center;color:#fff}
.f365-finalcta .f365-h2{color:#fff}
.f365-ctasub{color:rgba(255,255,255,.88);margin:0 auto 26px;max-width:48ch;word-break:keep-all}
.f365-finalcta .f365-cta-row{justify-content:center}

/* footer */
.f365-footer{border-top:1px solid var(--f-hair);padding:36px 0 40px;color:var(--f-sub);font-size:13.5px;background:var(--f-panel)}
.f365-foot{display:grid;grid-template-columns:1.2fr 1fr;gap:24px 40px;align-items:start}
.f365-foot .f365-brand{margin-bottom:8px}
.f365-company{font-style:normal;line-height:1.7}
.f365-company a{text-decoration:underline;text-underline-offset:3px}
.f365-footlinks{display:flex;flex-wrap:wrap;gap:4px 8px;justify-content:flex-end;padding:0;margin:0;list-style:none}
.f365-footlinks a{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 8px;border-radius:8px}
.f365-footlinks a:hover{color:var(--f-ink);background:var(--f-muted)}
.f365-footlinks a.sister{color:var(--f-accent);font-weight:600}
.f365-copy{grid-column:1/-1;font-size:12.5px;border-top:1px solid var(--f-hair);padding-top:16px}

/* responsive */
@media (max-width:900px){
  .f365-header{position:static}
  .f365 section[id]{scroll-margin-top:8px}
  .f365-links{display:none}
  .f365-subnav{display:block}
  .f365-sublinks{display:flex;flex-wrap:wrap;gap:2px 4px;padding:0 0 8px;margin:0 -8px;list-style:none;font-size:14px;color:var(--f-sub)}
  .f365-sublinks a{display:inline-flex;align-items:center;min-height:44px;padding:0 8px;border-radius:8px}
  .f365-sublinks a:hover{background:var(--f-muted);color:var(--f-ink)}
  .f365-hero{grid-template-columns:1fr;gap:36px;padding:40px 0 44px}
  .f365-feat{grid-template-columns:1fr 1fr}
  .f365-card,.f365-card.wide{grid-column:span 1}
  .f365-card.wide{grid-column:span 2}
  .f365-shots{grid-template-columns:1fr}
  .f365-steps{grid-template-columns:1fr 1fr}
  .f365-foot{grid-template-columns:1fr}
  .f365-footlinks{justify-content:flex-start;margin-left:-8px}
}
@media (max-width:560px){
  .f365 .f365-wrap{padding:0 16px}
  .f365-nav{gap:10px}
  .f365-navright{gap:6px}
  .f365-navright .f365-btn{padding:0 12px;font-size:13.5px}
  .f365-feat,.f365-steps,.f365-cases{grid-template-columns:1fr}
  .f365-card.wide{grid-column:span 1}
  .f365-blk{padding:52px 0}
  .f365-finalcta{padding:36px 20px}
  .f365-cta-row .f365-btn.lg{flex:1 1 auto}
}
@media (max-width:380px){
  .f365-brand .tg{display:none}
}
@media (prefers-reduced-motion:reduce){ .f365 *{animation:none!important;transition:none!important;scroll-behavior:auto!important} }
`
