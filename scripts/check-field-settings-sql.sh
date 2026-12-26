#!/usr/bin/env bash
# 노지 화면 설정 SQL 을 **진짜 PostgreSQL** 에 올려 경계가 실제로 막히는지 본다.
#
# 왜 이 점검이 있나
# -----------------
# supabase/migrations/field_settings.sql 은 현장 제어기가 따르는 값을 담는다. 여기가
# 틀리면 "화면에서는 막혔는데 DB 에는 들어간" 값이 엣지로 내려간다. 타입 검사와 빌드는
# CHECK·권한·정책을 보지 못한다. 그래서 실제로 넣어 본다(scripts/check-vision-uptime-sql.sh 선례).
#
#   신뢰도 기준 0.69 / 0.70 / 0.95 / 0.96 — 범위 밖은 거부되는가
#   내리는 저장(0.80 → 0.79)도 받고 이력이 남는가 — 단 0.70 미만은 내리는 길로도 거부되는가
#   이력이 바뀐 칸만, 정확한 이전값으로, 값과 같은 버전으로 남는가
#   바뀐 것이 없으면 버전도 이력도 그대로인가
#   라우트를 거치지 않은 UPDATE/INSERT 도 CHECK 가 막는가
#   주인·열람자는 읽기만, 남은 0행 — 이력 UPDATE·DELETE 불가, 저장 함수 직접 호출 불가
#   L0·L1 칸이 테이블에 없는가
#   마이그레이션을 두 번 돌려도 되는가(재실행 안전)
#
# 쓰고 버리는 클러스터를 임시 디렉터리에 세우므로 어떤 데이터베이스도 건드리지
# 않는다. 끝나면 지운다.
#
# 실행 (저장소 뿌리에서):
#
#     ./scripts/check-field-settings-sql.sh
#
# 필요한 것: PostgreSQL 16 (initdb·pg_ctl·psql). 우분투라면
#
#     sudo apt-get install -y postgresql-16
#
# CI 에는 넣지 않았다 — 데이터베이스 서버가 필요해 다른 검사와 함께 돌릴 수 없다.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="$ROOT/supabase/migrations/field_settings.sql"
FIXTURES="$ROOT/scripts/fixtures/field-settings"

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

cp "$MIGRATION" "$WORK/field_settings.sql"
cp "$FIXTURES/fixture.sql" "$FIXTURES/checks.sql" "$WORK/"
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
  if ! MIGRATE_OUT="$(run "$PSQL -q -v ON_ERROR_STOP=1 -f $WORK/field_settings.sql" 2>&1)"; then
    echo "$MIGRATE_OUT"
    echo "  FAIL  field_settings.sql ${round}번째 실행이 오류로 멈췄습니다."
    exit 1
  fi
done
echo "  ok    field_settings.sql 을 두 번 돌려도 오류가 없다(재실행 안전)"

OUTPUT="$(run "$PSQL -f $WORK/checks.sql" 2>&1 | grep -v '^CREATE \|^SELECT \|^GRANT\|^ALTER \|^SET\|^RESET\|^DELETE \|^Output format\|^Tuples only')" || true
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
