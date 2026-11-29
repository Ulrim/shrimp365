# -*- coding: utf-8 -*-
"""05_핵심코드.html — 실제 소스에서 줄 범위를 그대로 읽어 넣는다.

손으로 베끼면 증빙과 코드가 어긋나므로 추출만 한다. 발췌할 줄 범위는 아래
grab() 호출에 적혀 있으니, 코드가 밀리면 그 숫자만 고치고 다시 돌린다.

    python3 docs/midterm-2026/src/gen-05-code.py
    node    docs/midterm-2026/src/render.mjs 05
"""
import html, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
PI = ROOT / "raspberry-pi"

def grab(relpath, start, end):
    """1-기반 줄 범위를 (번호, 코드) 목록으로."""
    lines = (ROOT / relpath).read_text(encoding="utf-8").splitlines()
    return [(i, lines[i - 1]) for i in range(start, end + 1)]

KW = ("def","return","if","not","for","in","and","or","else","elif","None","True","False",
      "import","from","continue","break","class","while","try","except","raise","is","lambda")

# 한 번만 훑는다. 앞서 「문자열을 자리표시로 빼 둔 뒤 숫자를 물들이는」 방식은
# 자리표시 안의 숫자까지 물들여 복원이 깨졌다 — 토큰을 한 번에 가른다.
TOKEN = re.compile(
    r'(?P<cm>\#.*$)'
    r'|(?P<st>"[^"\n]*"|\'[^\'\n]*\')'
    r'|(?P<kw>\b(?:' + "|".join(sorted(KW, key=len, reverse=True)) + r')\b)'
    r'|(?P<nu>\b\d+\.?\d*\b)')


def render(rows):
    out = []
    for n, raw in rows:
        if raw.lstrip().startswith("#"):
            body = f'<span class="cm">{html.escape(raw)}</span>'
        else:
            parts, at = [], 0
            for m in TOKEN.finditer(raw):
                parts.append(html.escape(raw[at:m.start()]))
                kind = m.lastgroup
                parts.append(f'<span class="{kind}">{html.escape(m.group())}</span>')
                at = m.end()
            parts.append(html.escape(raw[at:]))
            body = "".join(parts)
        out.append(f'<div class="l"><i class="ln">{n}</i>{body}</div>')
    return "".join(out)


def block(title, path, rows, caption):
    return f"""      <div class="snip">
        <div class="cap"><span class="fn">{html.escape(path)}</span><span class="rg">{rows[0][0]}–{rows[-1][0]}행</span><b>{html.escape(title)}</b></div>
        <pre>{render(rows)}</pre>
        <div class="why">{caption}</div>
      </div>"""

# ── 발췌 범위 ────────────────────────────────────────────────────────────
B1 = block("판정 기준값 단일 원본", "raspberry-pi/limits.py", grab("raspberry-pi/limits.py", 20, 38),
  "장비 화면의 색·설비 운전 권고·서버 알림이 <b>이 표 하나</b>를 본다. "
  "<code>None</code> 은 그쪽 끝을 보지 않는다는 뜻 — 용존산소에 상한이 없는 것이 그 예다. "
  "수경재배는 근권 냉방으로 일부러 낮게 유지하므로 별도 표를 둔다.")

B2 = block("판정 — 정상 · 주의 · 위험 3단계", "raspberry-pi/limits.py", grab("raspberry-pi/limits.py", 48, 63),
  "<code>ok</code> 밴드 안이면 정상, 벗어나면 <code>warn</code> 밴드를 보고 주의와 위험을 가른다. "
  "장비 화면 JS 의 같은 이름 함수와 한 글자씩 대응시켜 두 구현이 갈라지지 않게 했다.")

B3 = block("이상탐지 기준 — 항목별 판정 폭", "raspberry-pi/anomaly.py", grab("raspberry-pi/anomaly.py", 47, 61),
  "<code>surge</code> 는 「짧은 시간에 이만큼 튀면 비정상」인 폭, <code>worsening</code> 은 어느 방향이 나빠지는 쪽인가, "
  "<code>diurnal</code> 은 하루 주기가 큰 항목인가다. 주기성 항목은 판정 방식이 갈린다 — "
  "낮밤 변동을 이상으로 잡으면 매일 오탐이 난다.")

B4 = block("① 급변 — 짧은 간격 안에서 크게 튀었다", "raspberry-pi/anomaly.py", grab("raspberry-pi/anomaly.py", 146, 168),
  "마지막 한 점만 보면 새벽에 벌어졌다 회복된 사고를 아침에 놓친다. 그래서 최근 6시간을 되짚어 "
  "가장 심한 것을 쓴다. 기록이 2시간 넘게 벌어져 있으면 그 사이 변화는 급변이라 부르지 않는다. "
  "판정 폭의 <b>2배</b>를 넘으면 위험, 그 아래는 주의다.")

B5 = block("④ 평소 범위 이탈 — 이 수조의 자기 기준", "raspberry-pi/anomaly.py", grab("raspberry-pi/anomaly.py", 214, 231),
  "수조마다 평소 분포가 다르므로 절대 기준으로는 잡히지 않는 변화가 있다. "
  "<b>표본</b> 표준편차(÷N−1)에 3σ 를 쓴다 — 모집단 식(÷N)에 2.5σ 는 표본이 적을 때 정상값까지 이탈로 찍었다. "
  "늘 같은 값이면 σ 가 0 에 가까워 아주 작은 변화도 무한대 배수가 되므로, 판정 폭의 1/4 을 최소 유의미 변화로 둔다.")

B6 = block("서버로 보내는 추세 요약", "raspberry-pi/anomaly.py", grab("raspberry-pi/anomaly.py", 239, 254),
  "중첩 JSON 이 아니라 문자열인 이유는 서버가 기기 카드에 남기는 <code>last_payload</code> 가 "
  "스칼라만 보관하기 때문이다 — 배열로 보내면 나중에 「그때 장비가 뭘 보냈나」를 볼 수 없다. "
  "심한 것부터 최대 세 개만 보낸다.")

CSS = """
  @font-face{font-family:Pretendard;src:url(__FONT__) format("woff2");font-weight:100 900;font-display:block}
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Pretendard,sans-serif;background:#fff;color:#14202b;-webkit-font-smoothing:antialiased}
  .sheet{width:1500px;padding:44px 48px 40px;background:#fff}
  .head{display:flex;align-items:flex-end;justify-content:space-between;border-bottom:3px solid #0e3a5c;padding-bottom:14px;margin-bottom:22px}
  .head h1{font-size:36px;font-weight:800;letter-spacing:-.02em;color:#0e3a5c}
  .head .sub{font-size:15px;color:#5b6b7a;margin-top:7px;font-weight:500}
  .head .tag{font-size:13.5px;color:#0e3a5c;background:#e8f1f7;border:1px solid #c3dcec;border-radius:6px;padding:7px 13px;font-weight:700;line-height:1.5;text-align:right}
  .grid{display:flex;gap:16px;align-items:flex-start}
  .col{flex:1;display:flex;flex-direction:column;gap:14px}
  .snip{border:2px solid #cfdae3;border-radius:11px;overflow:hidden;background:#fff}
  .cap{display:flex;align-items:center;gap:9px;background:#0e3a5c;padding:9px 13px;color:#fff}
  .cap .fn{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.3px;font-weight:600;color:#a8cfe6;background:rgba(255,255,255,.1);padding:2.5px 7px;border-radius:4px}
  .cap .rg{font-size:11.8px;color:#8fb6cf;font-variant-numeric:tabular-nums}
  .cap b{font-size:15px;font-weight:800;margin-left:auto;letter-spacing:-.01em}
  pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.4px;line-height:1.62;padding:11px 13px 12px;background:#f8fbfd;color:#1b2a36;border-bottom:1px solid #e6edf2}
  pre .l{white-space:pre-wrap;word-break:break-word;padding-left:41px;text-indent:-41px}
  pre .ln{display:inline-block;width:30px;text-align:right;margin-right:11px;color:#a9bccb;font-style:normal;font-size:11.3px}
  pre .kw{color:#9a2a8f;font-weight:600}
  pre .st{color:#0b6b4f}
  pre .nu{color:#b4530a}
  pre .cm{color:#8294a3}
  .why{font-size:13px;line-height:1.56;color:#3a4855;padding:10px 13px 11px;background:#fff}
  .why b{color:#0e3a5c;font-weight:700}
  .why code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;background:#eef4f8;color:#0e3a5c;padding:1px 4px;border-radius:3px}
  .foot{margin-top:18px;font-size:12.5px;color:#7a8894;display:flex;justify-content:space-between;border-top:1px solid #e2e9ee;padding-top:11px}
"""

HTML = f"""<meta charset="utf-8">
<style>{CSS}</style>

<div class="sheet" id="sheet">
  <div class="head">
    <div>
      <h1>AI 엣지 수질진단 모듈 — 핵심 알고리즘 코드</h1>
      <div class="sub">현장 엣지 장비가 서버 없이 스스로 판단하는 부분 — 실제 소스에서 발췌(행번호 표기)</div>
    </div>
    <div class="tag">㈜컬리버 · Shrimp365<br>2026년 전남 지역기업 성장사다리<br>과제 1. 시제품 제작 — 결과증빙</div>
  </div>

  <div class="grid">
    <div class="col">
{B1}
{B2}
{B3}
    </div>
    <div class="col">
{B4}
{B5}
{B6}
    </div>
  </div>

  <div class="foot">
    <div>Shrimp365 — 판정 기준(limits.py) · 경량 이상탐지(anomaly.py) / 발췌는 가공하지 않은 실제 소스다</div>
    <div>기준 커밋 : __SHA__ · 2026-11-29</div>
  </div>
</div>
"""

out = ROOT / "docs/midterm-2026/src/05_핵심코드.html"
sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT,
                     capture_output=True, text=True).stdout.strip() or "(미확인)"
out.write_text(HTML.replace("__SHA__", sha), encoding="utf-8")
print("작성:", out, len(HTML), "bytes")
