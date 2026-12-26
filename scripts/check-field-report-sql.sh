#!/usr/bin/env bash
# 노지 월간 리포트 SQL 을 **진짜 PostgreSQL** 에 올려 답이 맞는지 본다.
#
# 왜 이 점검이 있나
# -----------------
# supabase/migrations/field_report.sql 은 사람이 SQL Editor 에 붙여 넣는
# 파일이다. 틀려도 타입 검사나 빌드가 잡아 주지 않고, 화면에는 "유효 제어명령
# 30회" 같은 그럴듯한 숫자로 나온다 — 틀린 줄 모른 채 월간 보고에 들어간다.
# 그래서 답을 **미리 아는** 자료를 넣고 숫자를 맞춰 본다(scripts/check-vision-uptime-sql.sh 선례).
#
#   같은 판단 시각의 10행이 가진 조치를 한 번만 세는가   (다 더하면 10배)
#   한국 시간으로 달을 자르는가                          (10/31 23:00 KST · 12/1 00:00 KST)
#   3시간 전망만 위험등급으로 세는가
#   mode 칸이 있음 / 없음 / 섞임 — 권고모드 근거가 맞게 갈리는가
#   판단이 한 건도 없는 달 — 0건인 한 줄이 돌아오는가
#   진행 중인 달 — 전체 시간 수가 지금까지인가
#   마이그레이션을 두 번 돌려도 되는가(재실행 안전)
#   주인이 아닌 사람에게는 0건인가(RLS, SECURITY INVOKER)
#
# 쓰고 버리는 클러스터를 임시 디렉터리에 세우므로 어떤 데이터베이스도 건드리지
# 않는다. 끝나면 지운다.
#
# 실행 (저장소 뿌리에서):
#
#     ./scripts/check-field-report-sql.sh
#
# 필요한 것: PostgreSQL 16 (initdb·pg_ctl·psql). 우분투라면
#
#     sudo apt-get install -y postgresql-16
#
# CI 에는 넣지 않았다 — 데이터베이스 서버가 필요해 다른 검사와 함께 돌릴 수 없다.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="$ROOT/supabase/migrations/field_report.sql"
FIXTURES="$ROOT/scripts/fixtures/field-report"

# ── 도구 찾기 ────────────────────────────────────────────────────────────────
PGBIN=""
for candidate in /usr/lib/postgresql/16/bin /usr/lib/postgresql/*/bin /usr/local/pgsql/bin; do
  if [ -x "$candidate/initdb" ]; then PGBIN="$candidate"; break; fi
done
if [ -z "$PGBIN" ] && command -v initdb >/dev/null 2>&1; then
  PGBIN="$(dirname "$(command -v initdb)")"
fi
if [ -z "$PGBIN" ]; then
  echo "PostgreSQL 을 찾지 못했습니다. sudo apt-get install -y postgresql-16" >&2
  exit 1
fi

# ── 어느 계정으로 돌릴까 ─────────────────────────────────────────────────────
# postgres 는 root 로 뜨지 않는다. root 로 불렀다면 평범한 계정을 하나 빌린다.
RUN_AS=""
if [ "$(id -u)" -eq 0 ]; then
  for account in pgtest postgres nobody; do
    if id "$account" >/dev/null 2>&1; then RUN_AS="$account"; break; fi
  done
  if [ -z "$RUN_AS" ]; then
    echo "root 로는 PostgreSQL 을 띄울 수 없습니다. 일반 계정으로 실행하세요." >&2
    exit 1
  fi
fi

WORK="$(mktemp -d)"
cleanup() {
  run "$PGBIN/pg_ctl -D $WORK/data -m immediate stop" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

run() {  # 한 명령을 (필요하면) 빌린 계정으로 돌린다
  if [ -n "$RUN_AS" ]; then su "$RUN_AS" -c "$1"; else sh -c "$1"; fi
}

cp "$MIGRATION" "$WORK/field_report.sql"
cp "$FIXTURES/fixture.sql" "$FIXTURES/modes.sql" "$FIXTURES/checks.sql" "$WORK/"
if [ -n "$RUN_AS" ]; then chown -R "$RUN_AS" "$WORK"; fi
chmod 711 "$WORK"

echo "PostgreSQL 을 임시로 띄웁니다 ($PGBIN)…"
run "$PGBIN/initdb -D $WORK/data -U postgres --locale=C --encoding=UTF8" >/dev/null 2>&1
run "$PGBIN/pg_ctl -D $WORK/data -o \"-k $WORK -c listen_addresses=''\" -l $WORK/log start" >/dev/null
for _ in $(seq 1 30); do
  if run "$PGBIN/psql -h $WORK -U postgres -tAc 'select 1'" >/dev/null 2>&1; then break; fi
  sleep 1
done

PSQL="$PGBIN/psql -h $WORK -U postgres"
run "$PSQL -q -v ON_ERROR_STOP=1 -f $WORK/fixture.sql" >/dev/null
# 마이그레이션은 두 번 돌린다 — 재실행 안전해야 한다. 오류가 나면 여기서 멈춘다.
for round in 1 2; do
  if ! MIGRATE_OUT="$(run "$PSQL -q -v ON_ERROR_STOP=1 -f $WORK/field_report.sql" 2>&1)"; then
    echo "$MIGRATE_OUT"
    echo "  FAIL  field_report.sql ${round}번째 실행이 오류로 멈췄습니다."
    exit 1
  fi
done
echo "  ok    field_report.sql 을 두 번 돌려도 오류가 없다(재실행 안전)"
run "$PSQL -q -v ON_ERROR_STOP=1 -f $WORK/modes.sql"

OUTPUT="$(run "$PSQL -f $WORK/checks.sql" 2>&1 | grep -v '^CREATE \|^SELECT \|^GRANT\|^ALTER \|^SET\|^RESET\|^Output format\|^Tuples only')" || true
echo "$OUTPUT"

# psql 이 오류로 멈추면 FAIL 줄 없이 끝난다 — 그것을 통과로 읽으면 안 된다.
if echo "$OUTPUT" | grep -q 'ERROR'; then
  echo
  echo "점검 SQL 이 오류로 멈췄습니다."
  exit 1
fi

if echo "$OUTPUT" | grep -q 'FAIL'; then
  echo
  echo "$(echo "$OUTPUT" | grep -c 'FAIL')건 실패했습니다."
  exit 1
fi
echo
echo "전부 통과했습니다 — $(echo "$OUTPUT" | grep -c '  ok ')건."
