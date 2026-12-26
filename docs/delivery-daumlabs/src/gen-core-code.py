# -*- coding: utf-8 -*-
"""핵심코드.html — 스마트팜(/daumlabs) 핵심 코드를 실제 소스에서 그대로 읽어 넣는다.

docs/midterm-2026/src/gen-05-code.py 와 같은 방식이다. 손으로 베끼면 증빙과
코드가 어긋나므로 **추출만** 한다. 발췌할 줄 범위는 아래 BLOCKS 에 적혀 있으니,
코드가 밀리면 그 숫자만 고치고 다시 돌린다.

중간점검 판과 다른 점은 둘이다.
  · 언어가 셋이다(TypeScript · Python · SQL) — 토큰 가르는 표를 언어별로 둔다.
  · 한 장 PNG 가 아니라 **인쇄용 여러 장 HTML** 이다. 담을 코드가 20 토막이라
    1500px 한 판에 넣으면 글자가 6px 이 된다. A4 세로로 흘려 인쇄한다.

주석을 지우지 않는다. 이 저장소의 주석은 "왜 그렇게 했는지"를 적어 둔 것이
많아 그 자체가 설명이다 — 설명을 새로 쓰는 것보다 코드에 붙은 말을 그대로
보여 주는 쪽이 정확하다.

    python3 docs/delivery-daumlabs/src/gen-core-code.py
    node    docs/delivery-daumlabs/src/render-core-code.mjs   # 깨지지 않는지 확인
"""
import base64
import html
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT = ROOT / "docs/delivery-daumlabs/핵심코드.html"


def grab(relpath, start, end):
    """1-기반 줄 범위를 (번호, 코드) 목록으로."""
    lines = (ROOT / relpath).read_text(encoding="utf-8").splitlines()
    if end > len(lines):
        raise SystemExit(f"{relpath}: {end}행은 파일 끝({len(lines)}행)을 넘는다")
    return [(i, lines[i - 1]) for i in range(start, end + 1)]


# ── 토큰 가르기 ───────────────────────────────────────────────────────────
# 한 번만 훑는다. 「문자열을 자리표시로 빼 둔 뒤 숫자를 물들이는」 방식은
# 자리표시 안의 숫자까지 물들여 복원이 깨진다(중간점검 판에서 겪은 자리다).
KEYWORDS = {
    "ts": ("const", "let", "var", "function", "return", "if", "else", "for", "of", "in",
           "export", "import", "from", "type", "interface", "class", "new", "typeof",
           "null", "undefined", "true", "false", "async", "await", "try", "catch",
           "throw", "continue", "break", "while", "switch", "case", "default", "as",
           "readonly", "keyof", "void", "number", "string", "boolean", "Record",
           "Partial", "Set", "Map", "Math", "Object", "Number", "Array"),
    "py": ("def", "return", "if", "not", "for", "in", "and", "or", "else", "elif",
           "None", "True", "False", "import", "from", "continue", "break", "class",
           "while", "try", "except", "raise", "is", "lambda", "dict", "float", "round",
           "bool", "int", "str"),
    "sql": ("ALTER", "TABLE", "ADD", "COLUMN", "IF", "NOT", "EXISTS", "CONSTRAINT",
            "CHECK", "DEFAULT", "NULL", "CREATE", "FUNCTION", "DROP", "RETURNS",
            "LANGUAGE", "STABLE", "AS", "SELECT", "FROM", "WHERE", "GROUP", "BY",
            "ORDER", "ASC", "AND", "OR", "DO", "BEGIN", "END", "EXCEPTION", "WHEN",
            "THEN", "REVOKE", "ALL", "ON", "GRANT", "EXECUTE", "TO", "WITH",
            "double", "precision", "TEXT", "UUID", "int", "float8", "timestamptz",
            "REFERENCES", "DELETE", "SET", "IS", "NOTIFY", "LEAST", "GREATEST", "COUNT",
            "AVG", "CEIL", "FLOOR", "EXTRACT", "to_timestamp", "make_interval"),
}

COMMENT = {"ts": r"//.*$", "py": r"\#.*$", "sql": r"--.*$"}


def tokenizer(lang):
    kw = "|".join(sorted(KEYWORDS[lang], key=len, reverse=True))
    return re.compile(
        r"(?P<cm>" + COMMENT[lang] + r")"
        r"|(?P<st>\"[^\"\n]*\"|'[^'\n]*'|`[^`\n]*`)"
        r"|(?P<kw>\b(?:" + kw + r")\b)"
        r"|(?P<nu>\b\d+\.?\d*\b)"
    )


TOKENIZERS = {lang: tokenizer(lang) for lang in KEYWORDS}
# 줄 전체가 주석인가 — 언어별 시작 기호. TS 의 JSDoc(`/** … */`)도 주석으로 본다.
LINE_COMMENT = {"ts": ("//", "/*", "*/", "*"), "py": ("#",), "sql": ("--",)}


def render_code(rows, lang):
    out = []
    token = TOKENIZERS[lang]
    for n, raw in rows:
        stripped = raw.lstrip()
        if stripped.startswith(LINE_COMMENT[lang]):
            body = f'<span class="cm">{html.escape(raw)}</span>'
        else:
            parts, at = [], 0
            for m in token.finditer(raw):
                parts.append(html.escape(raw[at:m.start()]))
                parts.append(f'<span class="{m.lastgroup}">{html.escape(m.group())}</span>')
                at = m.end()
            parts.append(html.escape(raw[at:]))
            body = "".join(parts)
        out.append(f'<div class="l"><i class="ln">{n}</i>{body}</div>')
    return "".join(out)


def block(title, path, start, end, why, lang=None):
    if lang is None:
        lang = {"ts": "ts", "tsx": "ts", "py": "py", "sql": "sql"}[path.rsplit(".", 1)[-1]]
    rows = grab(path, start, end)
    return f"""      <section class="snip">
        <div class="cap">
          <span class="fn">{html.escape(path)}</span>
          <span class="rg">{rows[0][0]}–{rows[-1][0]}행</span>
          <b>{html.escape(title)}</b>
        </div>
        <pre class="code">{render_code(rows, lang)}</pre>
        <div class="why">{why}</div>
      </section>"""


# ── 담는 범위와 그 근거 ───────────────────────────────────────────────────
#
# 고른 기준: **스마트팜 화면이 숫자를 판단하는 자리**와 **그 판단이 알림·화면
# 두 쪽에서 어긋나지 않게 묶어 둔 자리**다. 화면을 그리는 코드(components/agri/**)
# 는 넣지 않았다 — 2,700줄이고, 그 화면이 무엇을 보고 색을 칠하는지는 아래
# 판정 코드가 답한다(화면 자체는 캡처 11장이 증빙한다).
CHAPTERS = [
    ("1", "판정 기준 — 새우와 농업을 가르는 한 줄", [
        block("농업 전역 기준 — 이 표가 농업 판정의 유일한 숫자다",
              "lib/thresholds.ts", 38, 45,
              "새우 해수 기준(<code>WQ_THRESHOLDS</code>)을 근권 냉방 22~24 ℃ 베드에 그대로 대면 "
              "정상 운전이 매 수신마다 「수온 주의」 알림이 된다. 그래서 표를 가른다. "
              "<b>EC 는 이 표에 없다</b> — 정상 EC 는 베드 레시피마다 달라 전역 기준선이 존재하지 않는다. "
              "EC 판정은 아래 <code>checkRecipe</code> 가 혼자 맡는다."),
        block("프로필 분기 — 기본값이 \"shrimp\" 다",
              "lib/thresholds.ts", 117, 137,
              "두 번째 인자의 기본값이 <code>\"shrimp\"</code> 라서 기존 호출부는 한 글자도 고치지 않아도 "
              "이전과 똑같이 돈다(새우 회귀 0 의 기계적 보증). 농업이면 판정 항목이 수온·pH·DO 3종으로 줄고 "
              "염도·암모니아·아질산염 같은 새우 항목은 <b>표에 없어서</b> 아예 빠진다."),
        block("알림의 parameter 는 라벨이 아니라 **키**다",
              "lib/thresholds.ts", 84, 98,
              "<code>alerts.parameter</code> 는 화면에 쓰이기 전에 먼저 DB 에 저장되고, 센서 라우트가 그 값으로 "
              "열린 알림을 찾아 중복을 억제하고 범위로 돌아온 항목을 닫는다 — 즉 <b>알림 행의 식별자</b>다. "
              "그래서 프로필에 따라 저장 키를 갈아 끼우지 않고, 화면 문구만 "
              "<code>alertDisplayLabel</code> 이 표시 시점에 덮는다(저장 키 「수온」 → 화면 「양액 온도」)."),
        block("판정한 항목만 복귀시킨다 — 비대칭이 버그의 정체였다",
              "lib/thresholds.ts", 173, 193,
              "0 은 이 저장소 규약상 「미측정」이라 <code>checkThresholds</code> 가 판정에서 건너뛴다. "
              "판정을 안 한 값으로 알림을 닫으면 전극이 물 밖으로 나와 DO 0.0 을 계속 보낼 때 열려 있던 "
              "저산소 알림이 조용히 닫힌다 — 기기는 살아 있으니 오프라인 표시도 없고 알림함만 초록색이 된다. "
              "건너뛰는 조건이 <code>checkThresholds</code> 첫 줄과 같아야 하므로 <b>같은 파일</b>에 둔다."),
    ]),
    ("2", "양액 레시피 — 베드마다 다른 목표값", [
        block("checkRecipe — 목표 ±오차는 주의, ±2×오차는 위험",
              "lib/thresholds.ts", 322, 348,
              "전역 기준의 첫 번째 「농장별 설정」이다. 베드(tank)마다 목표 EC/pH 와 허용 오차를 두고 "
              "이탈하면 알림을 만든다. 단위 원칙은 <b>저장·비교는 µS/cm, 문구만 mS/cm</b> — "
              "사업 목표 ±0.1 dS/m = ±100 µS/cm 가 <code>ec_tolerance</code> 기본값이다. "
              "값이 0 이면(전극이 물 밖) 판정하지 않는다."),
        block("스키마 — 농장 유형과 베드 레시피 4칸",
              "supabase/migrations/agriculture_mode.sql", 16, 50,
              "<code>farms.farm_type</code> 의 기본값이 <code>'shrimp'</code> 라 기존 계정의 행은 전부 그대로다. "
              "레시피 <code>target_*</code> 가 NULL 이면 「미설정」이고 알림을 만들지 않는다. "
              "CHECK 제약의 상한은 측정 칸과 같은 값으로 맞춰 두었다 — 폼은 0.1~10 mS/cm 로 더 좁게 받는다."),
    ]),
    ("3", "0 의 뜻 — 유량 0 은 「안 쟀다」가 아니라 「펌프가 멈췄다」", [
        block("AGRI_ZERO_MEANING — 0 과 \"안 쟀다\"를 구별할 수 있는 항목만 measured",
              "lib/agri-standards.ts", 85, 109,
              "전에는 <code>value === 0</code> 이면 전부 미측정이었다. EC·pH 에서는 맞는 판단이지만"
              "(전극이 물 밖으로 나오면 0 을 보낸다) 유량에서는 정반대다 — <b>유량 0 = 펌프 정지</b>, "
              "수경재배에서 가장 위급한 값인데 화면에는 「—」로 떴다. 갈리는 기준은 스키마다: "
              "유량·차압은 nullable 이고 빈 칸이 null 로 저장되므로 0 은 「쟀더니 0」이다."),
        block("AGRI_ZERO_STOP — 기준선이 아니라 **사실**을 적는다",
              "lib/thresholds.ts", 220, 228,
              "이 구멍을 밴드 표로 막지 않았다. <code>flow_rate: { warning: { min: 1 } }</code> 은 "
              "「유량 1 미만은 이상」이라는 <b>전역 기준선</b>이고, 정상 유량은 베드 규모·배관 길이마다 달라 "
              "그런 숫자는 존재하지 않는다. 대신 「유량 0 = 펌프 정지」라는 사실만 적는다. "
              "차압 0 은 정상 운전이라(막힘은 차압이 <b>오를</b> 때 생긴다) 표에 유량 한 줄만 있다."),
        block("checkAgriStops — 새우 프로필에서는 언제나 빈 배열",
              "lib/thresholds.ts", 253, 276,
              "<code>checkThresholds</code> 와 합치지 않은 이유: 저쪽은 밴드 표(min/max)로 도는 함수다. "
              "여기에 끼워 넣으려면 그 루프 안에 특례 분기를 심어야 하고, 그러면 「이 표가 농업 판정의 유일한 "
              "숫자다」라는 표의 뜻이 깨진다. 함수를 가르면 <b>새우 무변이 읽기만으로 증명된다</b>."),
        block("getAgriStatus — 화면 색과 알림이 같은 표를 본다",
              "lib/agri-standards.ts", 186, 222,
              "위에서부터 먼저 걸리는 것이 이긴다: 미측정 → 유량 0(위험) → 레시피 → 전역 기준 → 기준없음. "
              "3단계가 <code>checkRecipe</code> 와 <b>같은 규칙</b>인 것이 핵심이다 — 화면 판정과 알림 판정이 "
              "어긋나면 농가는 둘 다 믿지 않는다. 2단계도 전에는 화면에만 있어서 "
              "「화면은 위험인데 알림은 없음」이 됐다."),
    ]),
    ("4", "AI 이상감지 — 기준을 넘기 전에 「평소와 다른 움직임」", [
        block("항목별 판정 폭 — 유량·차압만 비율로 본다",
              "lib/agri-anomaly.ts", 78, 88,
              "<code>surgeAbs</code> 는 「짧은 시간에 이만큼 튀면 비정상」인 폭, <code>diurnal</code> 은 하루 주기가 "
              "큰 항목인가다. 유량·차압은 기준값이 농장마다 크게 달라 비율(<code>surgeRel</code>)로 보되 "
              "<b>절대 하한을 함께 요구한다</b> — 상대 30% 뿐이면 유량 0.5→0.3 같은 노이즈가 위험으로 뜬다. "
              "이 절대폭이 0 기준선 문제도 같이 푼다(차압 0→0.2 는 안 걸리고 0→6 은 걸린다)."),
        block("센서별로 나눈다 — 섞으면 캘리브레이션 차이가 영원히 급변이 된다",
              "lib/agri-anomaly.ts", 141, 162,
              "<code>wq_series</code> 는 <code>GROUP BY (버킷, device_id)</code> 라 센서가 두 대면 같은 버킷 시각에 "
              "행이 둘 온다. 대시보드는 센서를 고르지 않아 전 센서가 섞여 오고 수동 입력은 "
              "<code>device_id</code> 가 null 이다. 섞인 채로 이웃을 비교하면 두 센서의 차이가 영원히 「급변」으로 "
              "잡히고, 같은 버킷이면 시각이 같아 간격 상한도 무력하다. 최소 표본(4건)을 못 넘긴 계열은 빼므로 "
              "결과가 빈 배열이면 <b>「판정할 수 없다」</b>는 뜻이다(「이상 없음」이 아니다)."),
        block("① 급변 — 최근 6시간을 되짚어 가장 심한 것을 쓴다",
              "lib/agri-anomaly.ts", 168, 201,
              "마지막 한 점만 보면 새벽에 벌어졌다 회복된 사고를 아침에 놓친다. 기록이 2시간 넘게 벌어져 "
              "있으면 그 사이 변화는 급변이라 부르지 않는다 — 하루 주기의 2시간치 변화(수온 ~1℃, DO ~0.8, "
              "pH ~0.14)는 어느 판정 폭보다 작아 이 상한이 곧 주기성 오탐의 방어선이다. "
              "판정 폭의 <b>2배</b>를 넘으면 위험, 그 아래는 주의다."),
        block("② 연속 악화 · ③ 평소 범위 이탈",
              "lib/agri-anomaly.ts", 203, 247,
              "연속 악화는 <b>주기성이 없는 항목(EC·유량·차압)만</b> 센다. 온실 양액조는 오전→오후 2~4℃ 상승이 "
              "정상이고 DO·pH 도 따라 움직이는데 그것을 악화로 세면 정상 베드가 온종일 붉게 뜬다. "
              "범위 이탈은 <b>표본</b> 표준편차(÷N−1)에 3σ 를 쓰고 판정 폭의 1/4 을 최소 유의 변화로 요구한다 — "
              "모집단 식(÷N)에 가드가 없던 초판은 pH 0.07 같은 실무상 무의미한 차이를 이탈로 찍었다."),
        block("펌프 재가동 맥락 — 판정은 그대로 두고 읽는 법만 덧붙인다",
              "lib/agri-anomaly.ts", 249, 282,
              "정지했다 다시 돈 펌프는 차압을 정상적으로도 끌어올린다. 그 상승을 판정에서 빼면 "
              "「재가동했는데 차압이 0 → 6 kPa(이미 막힌 필터)」를 놓친다 — 그건 진짜 위험이다. "
              "그래서 등급도 종류도 그대로 두고 맥락 한 줄만 함께 준다. 문구를 여기 담지 않는 것은 "
              "알림 키 규약과 같은 이유다(저장은 키로, 현지화는 표시 시점에 — 카드가 4개 언어 사전에서 고른다)."),
    ]),
    ("5", "센서 수신 — 알림의 수명", [
        block("서버에는 URL 이 없다 — 판정 축은 farms.farm_type 하나다",
              "app/api/sensors/data/route.ts", 338, 372,
              "화면의 <code>/daumlabs</code> 분기는 여기까지 오지 않으므로 판정 축은 데이터다. "
              "베드 레시피 조회에 농장 유형을 조인해 프로필을 함께 받는다(조인이라 쿼리 수는 안 늘고, "
              "실패하면 새우로 남는다). 마지막 줄이 중요하다 — <b>새우 농장이면 레시피를 버린다</b>. "
              "농장을 agriculture 로 썼다 되돌리면 <code>target_*</code> 가 tanks 에 남는데, 그 값을 적용하면 "
              "양식지 pH 7.8 이 남은 목표 6.0±0.5 에 걸려 매 수신마다 danger 가 뜬다."),
        block("수조 색을 정하는 것은 지금 값의 판정뿐이다",
              "app/api/sensors/data/route.ts", 415, 429,
              "추세 경고까지 섞으면 기준 안에서 멀쩡히 도는 베드가 「위험」으로 보여 진짜 이탈과 구분되지 "
              "않는다. 그래서 둘을 나눠 두고 알림 수명(중복 억제·복귀·푸시)만 함께 태운다. "
              "「정지」 사실은 지금 값의 판정이라 수조 색에 함께 넣는다 — 화면이 그 값을 위험으로 칠하는데 "
              "수조 색만 초록이면 또 어긋난다."),
        block("중복 억제 — 1분마다 측정하므로 밤새 480건이 쌓인다",
              "app/api/sensors/data/route.ts", 434, 481,
              "아직 해결되지 않은 같은 알림이 있으면 그 값만 갱신하고 새 줄은 만들지 않는다. "
              "같은 항목을 찾는 열쇠가 <code>(tank_id, parameter, resolved=false)</code> 라 "
              "<code>parameter</code> 가 식별자여야 하는 이유가 여기 있다. "
              "주의 → 위험으로 <b>올라갈 때만</b> 푸시를 한 번 더 보낸다 — 그대로면 1분마다 같은 푸시가 쌓인다."),
        block("복귀 — 펌프가 다시 돌면 「정지」 알림을 닫는다",
              "app/api/sensors/data/route.ts", 519, 532,
              "판정(<code>checkAgriStops</code>)과 <b>같은 조건</b>으로 고르므로(<code>resolvableAgriStops</code>) "
              "유량계가 빠진 수신 한 줄이 남의 알림을 닫는 일은 없다. 레시피 알림은 "
              "<code>parameter</code> 가 값 키와 달라(\"EC\"/\"pH\") 별도 매핑으로 복귀를 잡고, "
              "여기서도 0 은 제외한다 — 판정을 안 했으면 복귀도 아니다."),
    ]),
    ("6", "현장 장비(라즈베리파이) — 유량·차압과 양액 계산", [
        block("센서 스펙 — 유량·차압은 기본 꺼짐",
              "raspberry-pi/shrimp365_sensor.py", 384, 399,
              "기존 3종(pH·DO·EC)은 켜 둔 채로 두어야 예전 설정 파일과 동작이 같다. "
              "유량·차압은 수경재배 전용이라 끈다 — 새우 장비가 없는 센서를 매 주기 읽으려다 오류를 쌓으면 "
              "안 된다. 켜기 전에는 어떤 장비에도 영향이 없다."),
        block("단위 통일 — kPa 와 L/min 으로 올린다",
              "raspberry-pi/shrimp365_sensor.py", 755, 769,
              "차압은 변환기의 단위 코드(mbar/bar/mmHg)를 kPa 로 환산한다. 코드가 없으면 kPa 로 간주한다. "
              "유량은 단위 코드표에 항목이 없어 환산하지 않고 L/min 그대로 보낸다 — "
              "서버 화이트리스트(<code>route.ts</code> VALID_RANGE)와 DB CHECK 가 같은 범위를 쓴다."),
        block("nutrient_plan — 보충량·교환량은 장비가 계산한다",
              "raspberry-pi/shrimp365_sensor.py", 876, 917,
              "상대농도는 <b>원수 자체의 전도도를 뺀</b> 양액 성분만의 농도다(원수 EC 가 0.3 이면 "
              "EC 1.8 은 100% 가 아니다). 데드밴드 0.05 mS/cm 는 센서 흔들림 수준이라 그 안쪽은 건드리지 "
              "않는다. 교정값(<code>cal_ec_rise</code>·<code>cal_ml</code>)이 장비에만 있으므로 "
              "<b>서버는 이 계산을 하지 않는다</b>."),
        block("nutrient_payload — 계산의 진실은 장비, 웹은 표시",
              "raspberry-pi/shrimp365_sensor.py", 939, 961,
              "<code>nut_*</code> 키가 서버의 <code>sanitizePayload</code> 를 그대로 통과해 "
              "<code>sensor_devices.last_payload</code> 에 실리고, 웹 대시보드의 양액 상태 카드가 그 값을 "
              "보여 준다(카드는 <code>nut_percent</code> 가 숫자일 때만 렌더된다). "
              "<code>nut_target_ec</code> 는 저장 원칙대로 µS/cm 로 보낸다 — 화면에서 ÷1000."),
    ]),
    ("7", "화면 축과 그래프 — URL 하나로 가른다", [
        block("URL 이 화면을 결정한다 — 컨텍스트도 DB 조회도 없다",
              "lib/agri-route.ts", 44, 86,
              "순수 함수 + <code>usePathname</code> 훅 하나뿐이라 비동기가 없고, 따라서 "
              "<b>첫 페인트가 항상 옳다</b>. 계정 모드(<code>profiles.ui_mode</code>)는 전환 스위치가 저장하고 "
              "<code>/home</code> 착지만 결정한다 — 렌더링 판정은 끝까지 URL 이다. 서버(센서 라우트)에는 "
              "URL 이 없어 거기서는 <code>farms.farm_type</code> 을 본다(5장)."),
        block("wq_series — 그래프 점 수를 240 으로 묶는다",
              "supabase/migrations/agriculture_mode.sql", 76, 119,
              "기간이 길어도 돌려주는 행 수가 같게 칸 폭을 키운다(24시간이면 6분, 7일이면 42분 평균). "
              "<code>GROUP BY (버킷, device_id)</code> 라 센서가 여러 대면 한 버킷에 행이 여러 개 온다 — "
              "AI 이상감지가 반드시 센서별로 나눠 봐야 하는 이유가 이 한 줄이다(4장). "
              "돌려주는 칸이 늘어 <code>CREATE OR REPLACE</code> 로는 안 되고(42P13) 지우고 다시 만든다."),
    ]),
    ("8", "AI 어드바이저 — 농업 프롬프트와 규칙 기반 폴백", [
        block("농업 시스템 프롬프트 — 알림 기준을 그대로 싣는다",
              "app/api/ai-advisor/route.ts", 171, 185,
              "모델에게 주는 기준값이 이 서비스의 <b>실제 알림 기준</b>과 같아야 한다. 어긋나면 "
              "화면은 주의인데 AI 는 괜찮다고 말한다. 목표 pH 가 설정된 베드에서는 전역 범위가 쓰이지 "
              "않는다는 것까지 적어 둔 것이 그 때문이다. 「새우 양식 내용은 답하지 마세요」 한 줄로 "
              "축을 고정한다."),
        block("규칙 기반 폴백 — AI 백엔드가 전부 실패·미설정일 때",
              "app/api/ai-advisor/route.ts", 574, 593,
              "새우용 <code>buildAnswer</code> 와 완전히 분리돼 있다(새우 응답은 한 글자도 바뀌지 않는다). "
              "LLM 없이도 질문의 낱말로 갈라 EC·pH·뿌리·수온/DO·유량/차압·기준 여섯 갈래의 답을 돌려준다 — "
              "<b>납품 캡처 12번이 바로 이 경로의 답</b>이다(캡처 환경에는 AI 백엔드가 없다)."),
        block("유량·차압 답변",
              "app/api/ai-advisor/route.ts", 683, 689,
              "숫자 기준을 적지 않는다. 차압은 베드·배관마다 정상값이 달라 "
              "「처음 며칠의 값을 자기 베드의 기준으로 삼으세요」가 이 서비스가 줄 수 있는 가장 정확한 조언이다 — "
              "코드 쪽에 전역 차압 기준선이 없는 것과 같은 판단이다."),
    ]),
]

CSS = """
  @font-face{font-family:Pretendard;src:url(__FONT__) format("woff2");font-weight:100 900;font-display:block}
  @page{size:A4 portrait;margin:14mm 12mm 12mm}
  *{box-sizing:border-box;margin:0;padding:0}
  html{background:#eef2f5}
  body{font-family:Pretendard,system-ui,-apple-system,sans-serif;background:#eef2f5;color:#14202b;-webkit-font-smoothing:antialiased}
  .sheet{max-width:860px;margin:0 auto;padding:26px 30px 34px;background:#fff}
  .head{border-bottom:3px solid #14532d;padding-bottom:13px;margin-bottom:16px}
  .head h1{font-size:25px;font-weight:800;letter-spacing:-.02em;color:#14532d;line-height:1.3}
  .head .sub{font-size:12.5px;color:#556472;margin-top:7px;font-weight:500;line-height:1.65}
  .head .meta{font-size:11.5px;color:#14532d;background:#eaf4ed;border:1px solid #c4dfcd;border-radius:6px;padding:8px 11px;margin-top:11px;line-height:1.7}
  .head .meta b{font-weight:700}
  .toc{border:1px solid #d3dde4;border-radius:9px;padding:11px 14px;margin-bottom:20px;background:#f8fafb}
  .toc h2{font-size:12px;font-weight:700;color:#556472;margin-bottom:6px;letter-spacing:.02em}
  .toc ol{margin:0;padding-left:2px;list-style:none}
  .toc li{font-size:12.5px;line-height:1.75;color:#24323e}
  .ch{margin-top:22px;break-after:avoid}
  .ch h2{font-size:16.5px;font-weight:800;color:#14532d;border-left:4px solid #14532d;padding-left:9px;line-height:1.35}
  .snip{border:1.5px solid #d3dde4;border-radius:9px;overflow:hidden;background:#fff;margin-top:12px}
  .cap{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:#14532d;padding:7px 11px;color:#fff;break-after:avoid}
  .cap .fn{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;font-weight:600;color:#bfe3cb;background:rgba(255,255,255,.12);padding:2px 6px;border-radius:4px}
  .cap .rg{font-size:10.5px;color:#9ccbac;font-variant-numeric:tabular-nums}
  .cap b{font-size:13px;font-weight:800;letter-spacing:-.01em;flex:1 1 100%;margin-top:1px}
  pre.code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.3px;line-height:1.58;padding:9px 11px 10px;background:#f8fbfc;color:#1b2a36;border-bottom:1px solid #e3ebef}
  pre.code .l{white-space:pre-wrap;word-break:break-word;padding-left:38px;text-indent:-38px}
  pre.code .ln{display:inline-block;width:28px;text-align:right;margin-right:10px;color:#a9bccb;font-style:normal;font-size:9.3px}
  pre.code .kw{color:#9a2a8f;font-weight:600}
  pre.code .st{color:#0b6b4f}
  pre.code .nu{color:#b4530a}
  pre.code .cm{color:#7d8e9c}
  .why{font-size:11.8px;line-height:1.62;color:#36434f;padding:9px 11px 10px;background:#fff}
  .why b{color:#14532d;font-weight:700}
  .why code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.8px;background:#eef4f1;color:#14532d;padding:1px 4px;border-radius:3px}
  .foot{margin-top:22px;font-size:11px;color:#76848f;border-top:1px solid #dde5ea;padding-top:10px;line-height:1.7}
  @media print{
    html,body{background:#fff}
    .sheet{max-width:none;padding:0}
    .snip{break-inside:auto}
    .cap,.why{break-inside:avoid}
  }
"""


def toc(chapters):
    items = "".join(f"<li>{html.escape(n)}장 · {html.escape(title)}</li>" for n, title in chapters)
    return f'<nav class="toc"><h2>담은 범위</h2><ol>{items}</ol></nav>'


sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT,
                     capture_output=True, text=True).stdout.strip() or "(미확인)"
today = subprocess.run(["date", "+%Y-%m-%d"], capture_output=True, text=True).stdout.strip()

body = []
for num, title, blocks in CHAPTERS:
    body.append(f'    <div class="ch"><h2>{num}. {html.escape(title)}</h2></div>')
    body.extend(blocks)

font = (ROOT / "public/fonts/PretendardVariable.woff2").read_bytes()
font_uri = "data:font/woff2;base64," + base64.b64encode(font).decode()

DOC = f"""<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<title>다움랩스 스마트팜 — 핵심 코드</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>{CSS}</style>

<div class="sheet">
  <div class="head">
    <h1>다움랩스 스마트팜(쪽파 NFT 수경재배) — 핵심 코드</h1>
    <div class="sub">
      웹 화면 <code>/daumlabs</code> 와 현장 장비가 숫자를 판단하는 자리를 실제 소스에서 발췌했습니다(행번호 표기).
      주석은 지우지 않았습니다 — 이 저장소의 주석은 「왜 그렇게 했는지」를 적어 둔 것이라 그 자체가 설명입니다.
    </div>
    <div class="meta">
      <b>기준 커밋</b> {sha} · <b>생성일</b> {today}<br>
      <b>발췌는 가공하지 않은 실제 소스입니다.</b> 손으로 옮겨 적은 코드가 아니며,
      <code>docs/delivery-daumlabs/src/gen-core-code.py</code> 가 저장소에서 해당 행을 읽어 그대로 넣습니다.
      코드가 바뀌면 이 문서를 다시 생성해야 합니다.
    </div>
  </div>

{toc([(n, t) for n, t, _ in CHAPTERS])}

{chr(10).join(body)}

  <div class="foot">
    다움랩스 스마트팜 납품 패키지 — 핵심 코드 / 전체 소스는 같은 패키지의 소스 아카이브에 들어 있습니다.<br>
    함께 납품되는 화면 캡처는 <b>흉내 서버가 돌려주는 만들어 낸 자료</b>로 찍은 것입니다 —
    「화면이 이렇게 생겼다」의 증빙이지 「현장에서 이 값이 나왔다」의 증빙이 아닙니다(README 참고).
  </div>
</div>
</html>
"""

OUT.write_text(DOC.replace("__FONT__", font_uri), encoding="utf-8")
print("작성:", OUT)
print(f"  {len(DOC)/1024:.0f} KB (글꼴 포함 {len(DOC.replace('__FONT__', font_uri))/1024/1024:.1f} MB)")
print(f"  {sum(len(b) for _, _, b in CHAPTERS)}토막 · {len(CHAPTERS)}장 · 기준 커밋 {sha}")
