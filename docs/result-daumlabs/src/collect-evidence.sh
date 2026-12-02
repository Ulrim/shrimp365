#!/usr/bin/env bash
# 스마트팜(/daumlabs) 결과보고서에 붙일 **시험 결과**를 실제로 돌려서 모은다.
# 01~11 은 제2부(노지 재해위험 AI)와 공통 빌드, 12~14 는 제1부(수경재배)와 저장소 전체다.
#
# 왜 이 스크립트가 있나
# ---------------------
# "통과했습니다"라고 사람이 옮겨 적은 숫자는 증빙이 되지 않는다. 그래서 각 파일
# 머리에 **언제·어느 커밋에서·무슨 명령으로** 돌렸는지를 적고, 그 아래에 출력을
# 그대로 담는다. 누구든 같은 명령으로 다시 만들 수 있어야 한다.
# (docs/result-03-bluestartup/src/collect-evidence.sh 와 같은 방식이다.)
#
# 실행 (저장소 뿌리에서, 5~10분):
#
#     ./docs/result-daumlabs/src/collect-evidence.sh
#
# 필요한 것
#   - node, npm 의존성(node_modules)
#   - PostgreSQL 16 (initdb·pg_ctl·psql) — SQL 점검 둘이 임시 클러스터를 세웠다 지운다
#   - openfield 를 깐 파이썬:  python3 -m venv openfield/.venv
#                              openfield/.venv/bin/pip install -e "openfield[dev]"
#     다른 곳에 깔았으면 OFDF_PY=/경로/python 으로 알려 준다.
#
# 순서가 중요하다 — 라우트 점검은 `next start` 로 서버를 띄우므로 빌드 **뒤**에 돈다.
# 화면 캡처(capture-screens.mjs)는 .next 를 흉내 서버 주소로 다시 빌드하므로,
# 캡처를 먼저 하고 이 스크립트를 나중에 돌린다(여기 빌드가 평소 빌드로 되돌린다).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
OUT="$ROOT/docs/result-daumlabs/evidence"
PY="${OFDF_PY:-$ROOT/openfield/.venv/bin/python}"
cd "$ROOT"
mkdir -p "$OUT"

COMMIT="$(git rev-parse HEAD)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
# 이 보고서 폴더는 뺀다 — 결과 파일을 쓰는 동안 스스로 "변경 있음"이 되기 때문이다.
# 그 밖(앱 코드·엣지 코드·SQL·점검 스크립트)에 손댄 것이 있으면 머리에 적힌다.
DIRTY="$(git status --porcelain -- . ':(exclude)docs/result-daumlabs' | wc -l)"

header() {  # header <파일> <시험명> <실행명령>
  {
    echo "시험명   : $2"
    echo "실행일시 : $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
    echo "저장소   : ulrim/shrimp365  $BRANCH @ $COMMIT"
    if [ "$DIRTY" -gt 0 ]; then
      echo "           ⚠ 커밋되지 않은 변경 $DIRTY 건이 있는 상태에서 돌렸다"
    else
      echo "           (docs/result-daumlabs 밖에 커밋되지 않은 변경 없음)"
    fi
    echo "실행환경 : node $(node -v), $($PY -V 2>&1), $(psql --version 2>/dev/null | head -1), $(uname -sr)"
    echo "실행명령 : $3"
    echo "────────────────────────────────────────────────────────────────"
    echo
  } > "$1"
}

run() {  # run <파일> <시험명> <보여 줄 명령> <명령…>
  local file="$1" name="$2" shown="$3"; shift 3
  echo "▶ $name"
  header "$file" "$name" "$shown"
  # 색 코드·진행 표시가 기록에 섞이지 않게 한다. 임시 경로는 돌릴 때마다 달라 그대로 둔다.
  ( NO_COLOR=1 FORCE_COLOR=0 CI=1 "$@" ) 2>&1 | sed -e 's/\x1b\[[0-9;]*[A-Za-z]//g' >> "$file"
  local code=${PIPESTATUS[0]}
  { echo; echo "────────────────────────────────────────────────────────────────"
    echo "종료 코드: $code"; } >> "$file"
  [ "$code" -eq 0 ] && echo "  통과" || echo "  ⚠ 실패 (종료 코드 $code) — $file 를 보라"
  return "$code"
}

fails=0

run "$OUT/01_tsc.txt" "타입 검사" "npx tsc --noEmit" \
    npx tsc --noEmit || fails=$((fails+1))

# VERCEL=1 — 운영 배포(Vercel)와 같은 출력 모양으로 빌드한다. 없이 빌드하면 standalone 이
# 되어 뒤의 라우트 점검이 `next start` 로 서버를 띄우지 못한다.
run "$OUT/02_build.txt" "프로덕션 빌드" "VERCEL=1 npm run build" \
    env VERCEL=1 npm run build || fails=$((fails+1))

run "$OUT/03_openfield_pytest.txt" "엣지(openfield) 단위·시나리오 시험 (pytest)" "cd openfield && python -m pytest -q" \
    bash -c "cd openfield && '$PY' -m pytest -q" || fails=$((fails+1))

# 3부(Python event_ids 대조)가 pandas 를 쓴다 — 위 pytest 와 같은 파이썬을 넘긴다.
# 넘기지 않으면 그 점검은 "건너뛰었다"가 아니라 실패로 끝난다(조용히 통과하지 않는다).
run "$OUT/04_위험사례_묶기_점검.txt" "위험 사례 묶기·CSV 점검" \
    "OFDF_PYTHON=<openfield 파이썬> node --experimental-strip-types scripts/check-field-cases.mjs" \
    env OFDF_PYTHON="$PY" node --experimental-strip-types scripts/check-field-cases.mjs || fails=$((fails+1))

run "$OUT/05_월간리포트_SQL_점검.txt" "월간 리포트 SQL 점검 (PostgreSQL 16 실행)" \
    "./scripts/check-field-report-sql.sh" \
    ./scripts/check-field-report-sql.sh || fails=$((fails+1))

run "$OUT/06_설정_SQL_점검.txt" "화면 설정 SQL 점검 (PostgreSQL 16 실행)" \
    "./scripts/check-field-settings-sql.sh" \
    ./scripts/check-field-settings-sql.sh || fails=$((fails+1))

run "$OUT/07_설정_검증함수_점검.txt" "화면 설정 서버 검증 함수 점검" \
    "node --experimental-strip-types scripts/check-field-settings.mjs" \
    node --experimental-strip-types scripts/check-field-settings.mjs || fails=$((fails+1))

run "$OUT/08_설정_라우트_점검.txt" "화면 설정 라우트 인증·소유권 점검 (로컬 서버 HTTP, 흉내 Supabase)" \
    "node scripts/check-field-settings-routes.mjs" \
    node scripts/check-field-settings-routes.mjs || fails=$((fails+1))

run "$OUT/09_조치문구_대조_점검.txt" "조치 문구(농가 말) 두 표 전수 대조 점검" \
    "node --experimental-strip-types scripts/check-field-action-plain.mjs" \
    node --experimental-strip-types scripts/check-field-action-plain.mjs || fails=$((fails+1))

# 이것은 통과·실패를 가르는 시험이 아니라 **지금 동작의 기록**이다(보고서 6장 ③의 근거).
run "$OUT/11_저널_중복계수_확인.txt" "엣지 저널 — 같은 판단 시각을 주기마다 다시 세는가 (현 동작 기록)" \
    "cd openfield && python -m pytest -q -s -p no:cacheprovider ../docs/result-daumlabs/src/check_journal_duplicate.py" \
    bash -c "cd openfield && '$PY' -m pytest -q -s -p no:cacheprovider ../docs/result-daumlabs/src/check_journal_duplicate.py 2>&1 | grep -v 'WARNING  ofdf.edge'" || fails=$((fails+1))

run "$OUT/14_수경재배_판정_점검.txt" "수경재배 판정 원칙 점검 (EC 레시피·0 의 뜻·유량 정지·새우 무변·단위)" \
    "node --experimental-strip-types docs/result-daumlabs/src/check-agri-judgement.mjs" \
    node --experimental-strip-types docs/result-daumlabs/src/check-agri-judgement.mjs || fails=$((fails+1))

# ── 알려진 기존 실패 ─────────────────────────────────────────────────────────
# 아래 둘은 이 보고서를 만들기 전부터 실패하던 것이다. 숨기지 않고 **그대로 기록**하되,
# 이 스크립트의 통과·실패 집계에는 넣지 않는다(넣으면 "새로 깨진 것"과 구분이 안 된다).
# 통과로 바뀌었거나 실패 모양이 달라졌으면 보고서 4장의 서술을 고칠 것.
known() {  # known <파일> <시험명> <보여 줄 명령> <명령…>
  local file="$1"
  run "$@" >/dev/null
  local code=$?
  echo "▶ $2"
  if [ "$code" -eq 0 ]; then echo "  통과했다 — 더는 '기존 실패'가 아니다. 보고서를 고칠 것"
  else echo "  기존 실패 그대로 (종료 코드 $code) — 기록만 했다: $file"; fi
  known_fails=$((known_fails + (code != 0)))
}
known_fails=0

known "$OUT/12_lint_기존실패.txt" "린트 (알려진 기존 실패)" "npm run lint" \
    npm run lint

known "$OUT/13_메뉴일치_점검_기존실패.txt" "사이드바·하단 메뉴 일치 점검 (알려진 기존 실패)" \
    "node scripts/check-nav-parity.mjs" \
    node scripts/check-nav-parity.mjs

echo
if [ "$fails" -eq 0 ]; then
  echo "열한 건 전부 통과했습니다(기존 실패 $known_fails 건은 따로 기록). 결과는 $OUT 에 있습니다."
else
  echo "$fails 건 실패했습니다(기존 실패 $known_fails 건과 별개). 결과보고서에 붙이기 전에 원인을 적으십시오."
fi
echo "※ evidence/10_위험사례_CSV견본.csv 는 이 스크립트가 아니라 capture-screens.mjs 가 받는다(지어낸 자료)."
exit "$fails"
