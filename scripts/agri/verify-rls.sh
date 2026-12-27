#!/usr/bin/env bash
# 수요 예측 스키마 검증 — 임시 Postgres 를 띄워 supabase/migrations/agri_forecast.sql 을
# 실제로 (두 번) 적용하고, 농장 사이 격리(다른 농장의 발주·예측이 보이지 않음)와
# 열람자 읽기 전용, 공용 자료 쓰기 금지를 시험한다. 운영 DB 에 접속하지 않는다.
#
# 사용:  bash scripts/agri/verify-rls.sh
# 요구:  postgresql-16 서버 바이너리, postgres 계정으로 initdb 가능한 환경.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA="${PGDATA:-/var/tmp/agri-verify-pg}"
PGPORT="${PGPORT:-55433}"
export PATH="$PATH:$PGBIN"

cleanup() {
  su postgres -c "$PGBIN/pg_ctl -D $PGDATA stop -m immediate" >/dev/null 2>&1 || true
  rm -rf "$PGDATA"
}
trap cleanup EXIT

rm -rf "$PGDATA"; mkdir -p "$PGDATA"; chown postgres "$PGDATA"; chmod 700 "$PGDATA"
su postgres -c "$PGBIN/initdb -D $PGDATA -U postgres --auth=trust" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $PGDATA -o '-k /tmp -p $PGPORT -c listen_addresses=' -l $PGDATA/log start" >/dev/null
for _ in $(seq 1 30); do
  psql -h /tmp -p "$PGPORT" -U postgres -tc "select 1" >/dev/null 2>&1 && break
  sleep 1
done

PSQL="psql -h /tmp -p $PGPORT -U postgres -d agritest -v ON_ERROR_STOP=1"
psql -h /tmp -p "$PGPORT" -U postgres -q -c "create database agritest;"
$PSQL -q -f "$ROOT/scripts/agri/supabase-stub.sql"
$PSQL -q -f "$ROOT/supabase/migrations/agri_forecast.sql" >/dev/null 2>&1

# NOTICE: 접두사를 떼고 PASS/FAIL 줄만 남긴다.
# 두 번 적용한다 — 재실행 안전(멱등)인지도 함께 본다.
$PSQL -q -f "$ROOT/supabase/migrations/agri_forecast.sql" >/dev/null 2>&1

RESULT="$( $PSQL -f "$ROOT/scripts/agri/verify-rls.sql" 2>&1 | sed -E 's/^.*NOTICE:  //' | grep -E '^(PASS|FAIL)' || true)"
echo "$RESULT"

if echo "$RESULT" | grep -q FAIL; then
  echo
  echo "✗ 수요 예측 권한 검증 실패 — 위 FAIL 항목을 확인할 것"
  exit 1
fi
echo
echo "✓ 수요 예측 권한 검증 통과 — $(echo "$RESULT" | grep -c PASS)개 항목"
