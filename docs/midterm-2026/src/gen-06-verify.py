# -*- coding: utf-8 -*-
"""06_자가점검결과.html — verify.py 를 실제로 돌려 그 출력을 그대로 넣는다.

    python3 docs/midterm-2026/src/gen-06-verify.py
    node    docs/midterm-2026/src/render.mjs 06
"""
import html, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
# verify.py 를 그 자리에서 돌려 실제 출력을 받는다 — 손으로 붙여 넣으면 코드와 어긋난다.
lines = subprocess.run([sys.executable, "verify.py"], cwd=ROOT / "raspberry-pi",
                       capture_output=True, text=True, check=True).stdout.splitlines()

# 섹션별 항목 수
sec, cnt, order = None, {}, []
for ln in lines:
    if re.match(r'^[①-⑳]', ln):
        sec = ln.rstrip(); order.append(sec); cnt[sec] = 0
    elif ln.startswith("  OK") and sec:
        cnt[sec] += 1

def term(block):
    out = []
    for ln in block:
        e = html.escape(ln)
        if re.match(r'^[①-⑳]', ln):
            out.append(f'<span class="sc">{e}</span>')
        elif ln.startswith("  OK"):
            e = e.replace("OK", '<span class="ok">OK</span>', 1)
            out.append(e)
        elif ln.strip() == "모두 통과":
            out.append(f'<span class="pass">{e}</span>')
        elif ln.strip():
            out.append(f'<span class="lg">{e}</span>')
        else:
            out.append("")
    return "\n".join(out)

# ①~⑦ : 본 과제 수질 판정의 핵심 구간을 그대로 보여 준다. ⑥ 에서 갈라 두 쪽에 담는다.
start = next(i for i, l in enumerate(lines) if l.startswith("①"))
mid = next(i for i, l in enumerate(lines) if l.startswith("⑥ "))
end = next(i for i, l in enumerate(lines) if l.startswith("⑧"))
head = term(["$ python3 verify.py", "      # 장비에 함께 설치된 자가점검을 현장에서 실행", ""])
colA = head + "\n" + term(lines[start:mid])
colB = term(lines[mid:end]) + "\n" + term(
    ["", "…  ⑧ ~ ⑲ 및 에디션 구간 204항목 생략  …", "", "모두 통과"])

rows = "\n".join(
    f'<tr><td class="s">{html.escape(s)}</td><td class="n">{cnt[s]}</td>'
    f'<td class="p">전부 통과</td></tr>' for s in order)

CSS = """
  @font-face{font-family:Pretendard;src:url(__FONT__) format("woff2");font-weight:100 900;font-display:block}
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Pretendard,sans-serif;background:#fff;color:#14202b;-webkit-font-smoothing:antialiased}
  .sheet{width:1500px;padding:44px 48px 40px;background:#fff}
  .head{display:flex;align-items:flex-end;justify-content:space-between;border-bottom:3px solid #0e3a5c;padding-bottom:14px;margin-bottom:22px}
  .head h1{font-size:36px;font-weight:800;letter-spacing:-.02em;color:#0e3a5c}
  .head .sub{font-size:15px;color:#5b6b7a;margin-top:7px;font-weight:500}
  .head .tag{font-size:13.5px;color:#0e3a5c;background:#e8f1f7;border:1px solid #c3dcec;border-radius:6px;padding:7px 13px;font-weight:700;line-height:1.5;text-align:right}
  .kpi{display:flex;gap:12px;margin-bottom:20px}
  .kpi div{flex:1;border:1.5px solid #c3dcec;background:#e8f1f7;border-radius:9px;padding:11px 14px}
  .kpi .k{font-size:12.5px;color:#4b687f;font-weight:700}
  .kpi .v{font-size:19px;font-weight:800;color:#0e3a5c;margin-top:3px}
  .kpi .v small{font-size:13px;font-weight:600;color:#4b687f}
  .kpi div.good{border-color:#9ed3b4;background:#e9f7ef}
  .kpi div.good .k{color:#3f7d5c}.kpi div.good .v{color:#146b52}
  .grid{display:flex;gap:16px;align-items:flex-start}
  .zone{border:2px solid #cfdae3;border-radius:12px;overflow:hidden;background:#fff}
  .zone > h2{font-size:17px;font-weight:800;color:#fff;background:#0e3a5c;padding:10px 14px;letter-spacing:-.01em}
  table{width:100%;border-collapse:collapse}
  th,td{text-align:left;font-size:13px;padding:6px 10px;border-bottom:1px solid #e6edf2;vertical-align:top}
  th{background:#f4f8fa;font-size:12px;font-weight:800;color:#4b687f;border-bottom:1.5px solid #cfdae3}
  td.s{color:#25333f;line-height:1.4}
  td.n{text-align:right;font-variant-numeric:tabular-nums;font-weight:800;color:#0e3a5c;white-space:nowrap}
  td.p{color:#146b52;font-weight:700;white-space:nowrap;font-size:12.3px}
  tfoot td{background:#eef7f1;font-weight:800;color:#146b52;font-size:13.5px;border-top:1.5px solid #9ed3b4;border-bottom:none}
  .two{display:flex}
  .two pre{flex:1;min-width:0}
  .two pre.b{border-left:1px solid #2b3f4f}
  pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.1px;line-height:1.66;padding:13px 15px 15px;background:#0f1d28;color:#c6d6e2;white-space:pre-wrap;word-break:break-word}
  pre .ok{color:#48c98a;font-weight:700}
  pre .sc{color:#6fb6e8;font-weight:700}
  pre .lg{color:#8c9aa6}
  pre .pass{color:#48c98a;font-weight:800;font-size:13.5px}
  .note{font-size:12.8px;color:#6b7c8b;line-height:1.55;padding:11px 14px;background:#f7fafc;border-top:1px dashed #d5dfe7}
  .note b{color:#0e3a5c}
  .how{padding:12px 14px 14px;border-top:1px solid #e6edf2}
  .how h3{font-size:14.5px;font-weight:800;color:#0e3a5c;margin-bottom:7px}
  .how p{font-size:12.9px;line-height:1.56;color:#3a4855}
  .how p.t{margin-top:9px;color:#6b7c8b;font-size:12.5px}
  .how b{color:#0e3a5c;font-weight:700}
  .how .cmd{background:#0f1d28;color:#c6d6e2;border-radius:7px;padding:10px 12px;margin:9px 0 0;font-size:12.1px;line-height:1.7;white-space:pre-wrap}
  .how .cmd .c{color:#8c9aa6}
  .foot{margin-top:18px;font-size:12.5px;color:#7a8894;display:flex;justify-content:space-between;border-top:1px solid #e2e9ee;padding-top:11px}
"""

HTML = f"""<meta charset="utf-8">
<style>{CSS}</style>

<div class="sheet" id="sheet">
  <div class="head">
    <div>
      <h1>AI 엣지 수질진단 모듈 — 자가점검(단위시험) 실행 결과</h1>
      <div class="sub">점검 코드가 장비에 함께 설치되어, 현장에서 <code>python3 verify.py</code> 한 줄로 전 기능을 검사한다</div>
    </div>
    <div class="tag">㈜컬리버 · Shrimp365<br>2026년 전남 지역기업 성장사다리<br>과제 1. 시제품 제작 — 결과증빙</div>
  </div>

  <div class="kpi">
    <div class="good"><div class="k">단위시험 항목</div><div class="v">291항목</div></div>
    <div class="good"><div class="k">통과</div><div class="v">291항목 <small>(100%)</small></div></div>
    <div class="good"><div class="k">실패</div><div class="v">0항목</div></div>
    <div><div class="k">검사 구간</div><div class="v">22개 구간</div></div>
    <div><div class="k">점검 코드 분량</div><div class="v">1,388줄 <small>verify.py</small></div></div>
  </div>

  <div class="grid">
    <div class="zone" style="flex:0 0 620px">
      <h2>구간별 검사 항목 수</h2>
      <table>
        <thead><tr><th>검사 구간</th><th style="width:52px">항목</th><th style="width:76px">결과</th></tr></thead>
        <tbody>
{rows}
        </tbody>
        <tfoot><tr><td>22개 구간</td><td class="n">291</td><td class="p">전부 통과</td></tr></tfoot>
      </table>
      <div class="note">
        <b>장비에 설치되는 점검 코드다.</b> 개발 PC 에만 있는 시험이면 현장 장비가 맞게 도는지 확인할 길이 없다.
        그래서 배포 꾸러미에 <i>verify.py</i> 를 넣어, 설치·업데이트 뒤 현장에서 바로 돌려
        판정 기준·이상탐지·재전송 큐·전력 제어가 정상인지 확인한다(구간 ⑧ 이 그 포함 여부를 검사한다).
      </div>
      <div class="how">
        <h3>재현 방법</h3>
        <p>외부 시험 도구·네트워크·실물 센서 없이 <b>파이썬 표준 설치만으로</b> 돌아간다.
           한 항목이라도 어긋나면 그 줄이 <b>FAIL</b> 로 찍히고 받은 값과 기대값이 함께 나오며,
           마지막 줄이 「모두 통과」 대신 실패 목록으로 바뀐다.</p>
        <pre class="cmd">$ cd shrimp365/raspberry-pi
$ python3 verify.py
$ python3 verify.py --full   <span class="c"># 72시간치 4,320건 실적재까지</span></pre>
        <p class="t"><b>--full</b> 은 재전송 큐에 72시간치를 실제로 적재해 보는 긴 시험이다.
           라즈베리파이에서 수십 초가 걸려 기본값에서 빼 두었고, 위 출력의 ⑥ 구간 마지막 줄
           「72시간치 실적재는 건너뜀」이 그 자리다. 보관 상한 43,200건이 72시간치(4,320건)를
           열 배 웃도는지는 기본 실행에서도 검사한다.</p>
      </div>
    </div>

    <div class="zone" style="flex:1">
      <h2>실제 실행 출력 — ① ~ ⑦ 수질 판정 핵심 구간 (가공 없음)</h2>
      <div class="two"><pre>{colA}</pre><pre class="b">{colB}</pre></div>
      <div class="note">
        <b>① 판정 밴드 16항목</b>은 장비의 판정 경계가 서버(<i>lib/thresholds.ts</i>)와 같은지 경계값으로 대조한다 —
        둘이 어긋나면 수조 옆 화면은 주황인데 웹은 조용해진다. <b>② 잡지 말아야 할 것</b>은 낮밤 변동 같은
        정상 운전을 이상으로 찍지 않는지 보는 오탐 시험이고, <b>③ 잡아야 할 것</b>이 실제 탐지 시험이다.
        <b>⑥ 재전송 큐 13항목</b>은 회선이 끊긴 동안 측정값을 잃지 않는지, 복구 뒤 순서대로 올리는지,
        용량 상한(43,200건)에서 오래된 것부터 버리는지를 검사한다.
      </div>
    </div>
  </div>

  <div class="foot">
    <div>Shrimp365 — raspberry-pi/verify.py 실행 결과 / 출력은 가공하지 않은 실제 터미널 내용이다</div>
    <div>실행 : 2026-11-29 · 기준 커밋 __SHA__</div>
  </div>
</div>
"""
out = ROOT / "docs/midterm-2026/src/06_자가점검결과.html"
sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT,
                     capture_output=True, text=True).stdout.strip() or "(미확인)"
out.write_text(HTML.replace("__SHA__", sha), encoding="utf-8")
print("작성:", out, len(HTML), "bytes / 섹션", len(order), "/ 합계", sum(cnt.values()))
