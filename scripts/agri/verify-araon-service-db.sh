#!/usr/bin/env bash
# 아라온실 연동·A/S 스키마 검증 — 임시 Postgres 를 띄워 supabase/migrations/araon_service.sql 을
# 실제로 (두 번) 적용하고, 측정값 중복 정리·유일 인덱스와 농장 사이 격리, 내부 메모 가림,
# 농가·열람자 쓰기 금지, 비로그인 차단을 시험한다. 운영 DB 에 접속하지 않는다.
#
# 사용:  bash scripts/agri/verify-araon-service-db.sh   (npm run agri:verify-araon-db)
# 요구:  postgresql-16 서버 바이너리. root 로 돌리면 postgres 계정으로 initdb 한다.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA="${PGDATA:-/var/tmp/araon-verify-pg}"
PGPORT="${PGPORT:-55436}"
MIGRATION="$ROOT/supabase/migrations/araon_service.sql"
export PATH="$PATH:$PGBIN"

if [ ! -x "$PGBIN/initdb" ]; then
  echo "Postgres 서버 바이너리가 없습니다: $PGBIN (PGBIN 으로 위치를 알려 주세요)" >&2
  exit 2
fi

# root 는 initdb 를 못 하므로 postgres 계정으로 내린다. 그 밖에는 지금 계정 그대로.
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -c "$1"; else bash -c "$1"; fi; }

WORK="$(mktemp -d)"
cleanup() {
  as_pg "$PGBIN/pg_ctl -D $PGDATA stop -m immediate" >/dev/null 2>&1 || true
  rm -rf "$PGDATA" "$WORK"
}
trap cleanup EXIT

rm -rf "$PGDATA"; mkdir -p "$PGDATA"; chmod 700 "$PGDATA"
if [ "$(id -u)" = 0 ]; then chown postgres "$PGDATA"; fi
as_pg "$PGBIN/initdb -D $PGDATA -U postgres --auth=trust" >/dev/null
as_pg "$PGBIN/pg_ctl -D $PGDATA -o '-k /tmp -p $PGPORT -c listen_addresses=' -l $PGDATA/log start" >/dev/null
for _ in $(seq 1 30); do
  psql -h /tmp -p "$PGPORT" -U postgres -tc "select 1" >/dev/null 2>&1 && break
  sleep 1
done

psql_db() { local db="$1"; shift; psql -h /tmp -p "$PGPORT" -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
# 실패하면 무엇이 틀렸는지 보이도록 출력을 남긴다.
run_quiet() {
  local label="$1"; shift
  if ! "$@" >"$WORK/out.log" 2>&1; then
    echo "✗ $label 실패" >&2; cat "$WORK/out.log" >&2; exit 1
  fi
}

# ── 선행 스키마: 수요 예측 검증과 같은 Supabase 흉내 + 이 마이그레이션이 기대는 표 ──
cat >"$WORK/prereq.sql" <<'SQL'
-- 운영과 같게: 열람자는 자기 연결 행만 읽고, 농장·베드는 읽기 전용으로 본다(farm_viewers_muan.sql).
ALTER TABLE public.farm_viewers ENABLE ROW LEVEL SECURITY;
CREATE POLICY farm_viewers_select_self ON public.farm_viewers FOR SELECT USING (user_id = auth.uid());
CREATE POLICY farms_select_viewer ON public.farms FOR SELECT
  USING (id IN (SELECT farm_id FROM public.farm_viewers WHERE user_id = auth.uid()));
CREATE POLICY tanks_select_viewer ON public.tanks FOR SELECT
  USING (farm_id IN (SELECT farm_id FROM public.farm_viewers WHERE user_id = auth.uid()));

-- Supabase 는 public 의 새 표를 anon 에게도 통째로 연다 — 마이그레이션의 REVOKE 가 일을 하는지 보려고 흉내 낸다.
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA auth TO anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;

-- Supabase 의 서버 역할 — 마이그레이션이 다시 열기 함수의 실행 권한을 이 역할에만 준다.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END $$;

-- add_sensor_devices.sql 과 같은 모양(기기 키 포함, 주인만 보는 정책)
CREATE TABLE public.sensor_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  name text NOT NULL,
  api_key text UNIQUE NOT NULL DEFAULT md5(random()::text),
  active boolean DEFAULT true,
  last_seen_at timestamptz,
  last_payload jsonb,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.sensor_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY devices_all_own ON public.sensor_devices FOR ALL
  USING (tank_id IN (SELECT t.id FROM public.tanks t JOIN public.farms f ON f.id = t.farm_id WHERE f.user_id = auth.uid()));

-- schema.sql + sensor_readings_device_id.sql 의 수질 기록(시험에 쓰는 칸만)
CREATE TABLE public.water_quality_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  device_id uuid REFERENCES public.sensor_devices(id) ON DELETE SET NULL,
  temperature numeric,
  recorded_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_wqr_device_recorded ON public.water_quality_readings (device_id, recorded_at DESC);
SQL

# ── 마이그레이션 전 자료: 농장 둘(A·B), 열람자 C(A 농장), 중복 측정값 ──
cat >"$WORK/seed-before.sql" <<'SQL'
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b'),('00000000-0000-0000-0000-00000000000c');
INSERT INTO farms (id,user_id,name) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','A'),('10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b','B');
INSERT INTO tanks (id,farm_id,name) VALUES ('20000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','A1'),('20000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','B1');
INSERT INTO farm_viewers VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000c');
INSERT INTO sensor_devices (id,tank_id,name) VALUES
  ('50000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000a','A 브리지'),
  ('50000000-0000-0000-0000-0000000000a2','20000000-0000-0000-0000-00000000000a','A 둘째 기기'),
  ('50000000-0000-0000-0000-00000000000b','20000000-0000-0000-0000-00000000000b','B 브리지');
-- A 브리지: 같은 시각 3줄(먼저 저장된 ...01 이 남아야 한다) + 다른 시각 1줄
INSERT INTO water_quality_readings (id,tank_id,device_id,temperature,recorded_at,created_at) VALUES
  ('60000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',21,'2026-12-25 03:00+00','2026-12-25 03:00:20+00'),
  ('60000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',21,'2026-12-25 03:00+00','2026-12-25 03:00:05+00'),
  ('60000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',21,'2026-12-25 03:00+00','2026-12-25 03:05:00+00'),
  ('60000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',22,'2026-12-25 03:01+00','2026-12-25 03:01:05+00'),
-- 같은 베드의 둘째 기기가 같은 시각에 잰 줄 — 기기가 다르므로 남는다
  ('60000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-0000000000a2',23,'2026-12-25 03:00+00','2026-12-25 03:00:06+00'),
-- 수기 입력(기기 없음) 같은 시각 2줄 — 건드리지 않는다
  ('60000000-0000-0000-0000-000000000006','20000000-0000-0000-0000-00000000000a',NULL,24,'2026-12-25 03:00+00','2026-12-25 03:00:07+00'),
  ('60000000-0000-0000-0000-000000000007','20000000-0000-0000-0000-00000000000a',NULL,24,'2026-12-25 03:00+00','2026-12-25 03:00:08+00'),
-- B 브리지: 같은 시각 2줄, created_at 도 같다(id 가 앞선 ...08 이 남는다)
  ('60000000-0000-0000-0000-000000000009','20000000-0000-0000-0000-00000000000b','50000000-0000-0000-0000-00000000000b',25,'2026-12-25 03:00+00','2026-12-25 03:00:09+00'),
  ('60000000-0000-0000-0000-000000000008','20000000-0000-0000-0000-00000000000b','50000000-0000-0000-0000-00000000000b',25,'2026-12-25 03:00+00','2026-12-25 03:00:09+00');
SQL

# ── 첫 적용 뒤 자료(두 번째 적용이 이 자료를 건드리지 않는지도 본다) ──
cat >"$WORK/seed-after.sql" <<'SQL'
INSERT INTO integration_heartbeats (device_id,agent,version,outbox_pending) VALUES
  ('50000000-0000-0000-0000-00000000000a','araon-bridge','0.2.0',3),
  ('50000000-0000-0000-0000-00000000000b','araon-bridge','0.2.0',0);
INSERT INTO integration_events (device_id,farm_id,kind,detail) VALUES
  ('50000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','offline','A 끊김'),
  ('50000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','restart','B 재시작');
INSERT INTO service_requests (id,farm_id,user_id,category,title,body,contact,created_at,updated_at) VALUES
  ('70000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','connection','A 요청','측정값이 안 와요','010-0000-0000','2026-12-01','2026-12-01'),
  ('70000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b','data','B 요청','값이 이상해요',NULL,'2026-12-01','2026-12-01');
-- 닫은 시각 칸이 생기기 전에 끝난 요청 흉내(closed_at 없음) — 두 번째 적용이 채워야 한다.
INSERT INTO service_requests (id,farm_id,user_id,category,title,body,status,created_at,updated_at,resolved_at) VALUES
  ('70000000-0000-0000-0000-0000000000a3','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','data','A 옛 해결','끝난 요청','resolved','2026-11-01','2026-11-25','2026-11-20'),
  ('70000000-0000-0000-0000-0000000000a4','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','data','A 옛 닫힘','끝난 요청','closed','2026-11-01','2026-11-25',NULL);
INSERT INTO service_request_messages (request_id,author_id,author_role,body,internal) VALUES
  ('70000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','farmer','A 농가 글',false),
  ('70000000-0000-0000-0000-00000000000a',NULL,'operator','A 운영자 답글',false),
  ('70000000-0000-0000-0000-00000000000a',NULL,'operator','A 내부 메모',true),
  ('70000000-0000-0000-0000-00000000000b',NULL,'operator','B 운영자 답글',false),
  ('70000000-0000-0000-0000-00000000000b',NULL,'operator','B 내부 메모',true);
-- first_reported_at 칸이 생기기 전의 하트비트 흉내(B 브리지) — 두 번째 적용이 채워야 한다.
ALTER TABLE integration_heartbeats ALTER COLUMN first_reported_at DROP NOT NULL;
UPDATE integration_heartbeats SET first_reported_at = NULL, started_at = '2026-12-20 00:00+00', reported_at = '2026-12-24 00:00+00'
  WHERE device_id = '50000000-0000-0000-0000-00000000000b';
SQL

# ── 검증(PASS/FAIL 줄만 낸다) ──
cat >"$WORK/verify.sql" <<'SQL'
\set ON_ERROR_STOP 1
CREATE FUNCTION pg_temp.expect(label text, ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE NOTICE '% %', CASE WHEN coalesce(ok, false) THEN 'PASS' ELSE 'FAIL' END, label; END $$;
-- 권한 부족(GRANT 없음·RLS 위반 모두 42501)으로 막혀야 한다
CREATE FUNCTION pg_temp.blocked(label text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE NOTICE 'FAIL %', label;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'PASS %', label;
END $$;
-- 정해진 SQLSTATE 로 거절돼야 한다
CREATE FUNCTION pg_temp.raises(label text, stmt text, state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE NOTICE 'FAIL %', label;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE '% %', CASE WHEN SQLSTATE = state THEN 'PASS' ELSE 'FAIL(' || SQLSTATE || ')' END, label;
END $$;
CREATE FUNCTION pg_temp.violates(label text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE NOTICE 'FAIL %', label;
EXCEPTION WHEN unique_violation OR check_violation THEN
  RAISE NOTICE 'PASS %', label;
END $$;
-- 한 줄도 안 보이거나(RLS) 아예 읽지 못해야(GRANT 없음) 한다
CREATE FUNCTION pg_temp.sees_none(label text, tbl text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO n;
  RAISE NOTICE '% %', CASE WHEN n = 0 THEN 'PASS' ELSE 'FAIL' END, label;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'PASS %', label;
END $$;
-- 네 표 모두에 쓰기(INSERT·UPDATE·DELETE)가 막히는지
CREATE FUNCTION pg_temp.writes_blocked(who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.blocked(who || ' 하트비트 INSERT 불가', $q$INSERT INTO integration_heartbeats (device_id,agent) VALUES ('50000000-0000-0000-0000-0000000000a2','x')$q$);
  PERFORM pg_temp.blocked(who || ' 하트비트 UPDATE 불가', $q$UPDATE integration_heartbeats SET config_ok = false$q$);
  PERFORM pg_temp.blocked(who || ' 하트비트 DELETE 불가', $q$DELETE FROM integration_heartbeats$q$);
  PERFORM pg_temp.blocked(who || ' 사건 INSERT 불가', $q$INSERT INTO integration_events (farm_id,kind) VALUES ('10000000-0000-0000-0000-00000000000a','recovered')$q$);
  PERFORM pg_temp.blocked(who || ' 사건 UPDATE 불가', $q$UPDATE integration_events SET detail = 'x'$q$);
  PERFORM pg_temp.blocked(who || ' 사건 DELETE 불가', $q$DELETE FROM integration_events$q$);
  PERFORM pg_temp.blocked(who || ' A/S 요청 INSERT 불가', $q$INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','t','b')$q$);
  PERFORM pg_temp.blocked(who || ' A/S 요청 UPDATE 불가', $q$UPDATE service_requests SET status = 'resolved', priority = 'urgent', diagnostics = '{"x":1}'$q$);
  PERFORM pg_temp.blocked(who || ' A/S 요청 DELETE 불가', $q$DELETE FROM service_requests$q$);
  PERFORM pg_temp.blocked(who || ' A/S 대화 INSERT 불가', $q$INSERT INTO service_request_messages (request_id,author_role,body) VALUES ('70000000-0000-0000-0000-00000000000a','operator','가짜 운영자 글')$q$);
  PERFORM pg_temp.blocked(who || ' A/S 대화 UPDATE 불가', $q$UPDATE service_request_messages SET internal = false$q$);
  PERFORM pg_temp.blocked(who || ' A/S 대화 DELETE 불가', $q$DELETE FROM service_request_messages$q$);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- ── 중복 정리·유일 인덱스 ──
SELECT pg_temp.expect('A 브리지의 같은 시각 3줄이 1줄로 줄었다',
  (SELECT count(*) FROM water_quality_readings WHERE device_id = '50000000-0000-0000-0000-00000000000a' AND recorded_at = '2026-12-25 03:00+00') = 1);
SELECT pg_temp.expect('먼저 저장된 줄(created_at 가장 앞)이 남았다',
  (SELECT id FROM water_quality_readings WHERE device_id = '50000000-0000-0000-0000-00000000000a' AND recorded_at = '2026-12-25 03:00+00') = '60000000-0000-0000-0000-000000000001');
SELECT pg_temp.expect('created_at 이 같으면 id 가 앞선 줄이 남았다',
  (SELECT string_agg(id::text, ',') FROM water_quality_readings WHERE device_id = '50000000-0000-0000-0000-00000000000b') = '60000000-0000-0000-0000-000000000008');
SELECT pg_temp.expect('다른 시각 줄·다른 기기의 같은 시각 줄은 그대로다',
  (SELECT count(*) FROM water_quality_readings WHERE id IN ('60000000-0000-0000-0000-000000000004','60000000-0000-0000-0000-000000000005')) = 2);
SELECT pg_temp.expect('수기 입력(기기 없음) 중복 2줄은 건드리지 않았다',
  (SELECT count(*) FROM water_quality_readings WHERE device_id IS NULL) = 2);
SELECT pg_temp.expect('전체 9줄 중 3줄만 지워졌다', (SELECT count(*) FROM water_quality_readings) = 6);
SELECT pg_temp.expect('uq_wqr_device_recorded 는 유일·부분 인덱스다',
  (SELECT i.indisunique AND i.indisvalid AND pg_get_expr(i.indpred, i.indrelid) ILIKE '%device_id IS NOT NULL%'
   FROM pg_index i WHERE i.indexrelid = 'public.uq_wqr_device_recorded'::regclass));
SELECT pg_temp.violates('같은 기기·같은 시각 두 번째 줄은 거절된다',
  $$INSERT INTO water_quality_readings (tank_id,device_id,temperature,recorded_at) VALUES ('20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',21,'2026-12-25 03:00+00')$$);
INSERT INTO water_quality_readings (tank_id,device_id,temperature,recorded_at) VALUES ('20000000-0000-0000-0000-00000000000a',NULL,24,'2026-12-25 03:00+00');
SELECT pg_temp.expect('기기 없는 줄은 같은 시각이어도 더 들어간다',
  (SELECT count(*) FROM water_quality_readings WHERE device_id IS NULL AND recorded_at = '2026-12-25 03:00+00') = 3);
INSERT INTO water_quality_readings (tank_id,device_id,temperature,recorded_at) VALUES ('20000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a',21,'2026-12-25 03:02+00');
SELECT pg_temp.expect('같은 기기의 새 시각 줄은 들어간다',
  (SELECT count(*) FROM water_quality_readings WHERE device_id = '50000000-0000-0000-0000-00000000000a') = 3);

-- ── 두 번째 적용이 자료를 건드리지 않았다 ──
SELECT pg_temp.expect('재적용 뒤에도 자료가 그대로다',
  (SELECT count(*) FROM integration_heartbeats) = 2 AND (SELECT count(*) FROM integration_events) = 2
  AND (SELECT count(*) FROM service_requests) = 4 AND (SELECT count(*) FROM service_request_messages) = 5);
SELECT pg_temp.expect('네 표 모두 RLS 가 켜져 있다',
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
     AND relname IN ('integration_heartbeats','integration_events','service_requests','service_request_messages')) = 4);
SELECT pg_temp.expect('쓰기 정책이 하나도 없다(SELECT 정책만)',
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND cmd <> 'SELECT'
     AND tablename IN ('integration_heartbeats','integration_events','service_requests','service_request_messages')) = 0);
SELECT pg_temp.expect('anon 에게는 어떤 권한도 없다',
  NOT has_table_privilege('anon','public.integration_heartbeats','SELECT') AND NOT has_table_privilege('anon','public.integration_events','SELECT')
  AND NOT has_table_privilege('anon','public.service_requests','SELECT') AND NOT has_table_privilege('anon','public.service_request_messages','SELECT'));
SELECT pg_temp.expect('authenticated 에게는 SELECT 만 있다',
  has_table_privilege('authenticated','public.service_requests','SELECT')
  AND NOT has_table_privilege('authenticated','public.service_requests','INSERT, UPDATE, DELETE, TRUNCATE')
  AND NOT has_table_privilege('authenticated','public.service_request_messages','INSERT, UPDATE, DELETE, TRUNCATE')
  AND NOT has_table_privilege('authenticated','public.integration_heartbeats','INSERT, UPDATE, DELETE, TRUNCATE')
  AND NOT has_table_privilege('authenticated','public.integration_events','INSERT, UPDATE, DELETE, TRUNCATE'));

-- ── 제약·트리거(서버 역할로) ──
SELECT pg_temp.violates('모르는 사건 종류는 거절된다', $$INSERT INTO integration_events (farm_id,kind) VALUES ('10000000-0000-0000-0000-00000000000a','hacked')$$);
SELECT pg_temp.violates('버전 형식이 틀리면 거절된다', $$UPDATE integration_heartbeats SET version = '0.2.0-beta; drop'$$);
SELECT pg_temp.violates('300자를 넘는 오류 문구는 거절된다', $$UPDATE integration_heartbeats SET last_error = repeat('가', 301)$$);
SELECT pg_temp.violates('모르는 요청 상태는 거절된다', $$UPDATE service_requests SET status = 'deleted'$$);
SELECT pg_temp.violates('모르는 글쓴이 역할은 거절된다', $$INSERT INTO service_request_messages (request_id,author_role,body) VALUES ('70000000-0000-0000-0000-00000000000a','admin','x')$$);
SELECT pg_temp.expect('요청 번호(ticket_no)가 서로 다르게 붙는다', (SELECT count(DISTINCT ticket_no) FROM service_requests) = 4);
UPDATE service_requests SET priority = 'high' WHERE id = '70000000-0000-0000-0000-00000000000b';
SELECT pg_temp.expect('요청을 고치면 updated_at 이 바뀐다',
  (SELECT updated_at > now() - interval '5 minutes' AND created_at = '2026-12-01' FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000b'));
SELECT pg_temp.expect('고치지 않은 요청의 updated_at 은 그대로다',
  (SELECT updated_at = '2026-12-01' FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000a'));

-- ── 닫은 시각(closed_at)·열람 시각(farmer_seen_at) ──
SELECT pg_temp.expect('새 칸이 있다(closed_at·farmer_seen_at·dedupe_key)',
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND (table_name, column_name) IN (('service_requests','closed_at'),('service_requests','farmer_seen_at'),('integration_events','dedupe_key'))) = 3);
SELECT pg_temp.expect('이 칸이 생기기 전에 끝난 요청은 해결 시각으로 채워졌다(updated_at 은 그대로)',
  (SELECT closed_at = '2026-11-20' AND updated_at = '2026-11-25' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
SELECT pg_temp.expect('해결 시각이 없는 닫힌 요청은 마지막 변경 시각으로 채워졌다',
  (SELECT closed_at = '2026-11-25' AND updated_at = '2026-11-25' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a4'));
SELECT pg_temp.expect('열려 있는 요청의 닫은 시각은 비어 있다',
  (SELECT closed_at IS NULL FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000a'));
UPDATE service_requests SET farmer_seen_at = now() WHERE id = '70000000-0000-0000-0000-00000000000a';
SELECT pg_temp.expect('열어 보기만 해서는(farmer_seen_at) updated_at 이 움직이지 않는다',
  (SELECT updated_at = '2026-12-01' AND farmer_seen_at IS NOT NULL FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000a'));
-- 30일 전에 해결된 요청을 농가가 "닫기"로 바꿔도 닫은 시각은 그대로다(14일 창을 되살릴 수 없다)
UPDATE service_requests SET status = 'closed' WHERE id = '70000000-0000-0000-0000-0000000000a3';
SELECT pg_temp.expect('해결 → 닫힘으로 옮겨도 닫은 시각은 처음 그대로다',
  (SELECT closed_at = '2026-11-20' AND updated_at > now() - interval '5 minutes' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
UPDATE service_requests SET assignee = '김담당', first_response_at = now() WHERE id = '70000000-0000-0000-0000-0000000000a3';
SELECT pg_temp.expect('닫힌 요청의 다른 칸을 고쳐도 닫은 시각은 그대로다',
  (SELECT closed_at = '2026-11-20' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
UPDATE service_requests SET closed_at = now(), assignee = '이담당' WHERE id = '70000000-0000-0000-0000-0000000000a3';
SELECT pg_temp.expect('다른 칸과 함께 닫은 시각을 덮어쓰려 해도 그대로다',
  (SELECT closed_at = '2026-11-20' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
UPDATE service_requests SET status = 'open', resolved_at = NULL WHERE id = '70000000-0000-0000-0000-0000000000a3';
SELECT pg_temp.expect('다시 열면 닫은 시각이 지워진다',
  (SELECT closed_at IS NULL FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
UPDATE service_requests SET status = 'resolved', resolved_at = now() WHERE id = '70000000-0000-0000-0000-0000000000a3';
SELECT pg_temp.expect('다시 해결하면 닫은 시각이 새로 찍힌다',
  (SELECT closed_at > now() - interval '5 minutes' FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000a3'));
DELETE FROM service_requests WHERE id IN ('70000000-0000-0000-0000-0000000000a3','70000000-0000-0000-0000-0000000000a4');

-- ── 연동 사건 중복 방지(dedupe_key) ──
INSERT INTO integration_events (device_id,farm_id,kind,detail,dedupe_key) VALUES
  ('50000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','offline','끊김','offline:2026-12-25T02:00:00.000Z');
SELECT pg_temp.violates('같은 기기·같은 키의 사건은 두 번 남지 않는다(겹친 감시 실행)',
  $$INSERT INTO integration_events (device_id,farm_id,kind,dedupe_key) VALUES ('50000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','offline','offline:2026-12-25T02:00:00.000Z')$$);
INSERT INTO integration_events (device_id,farm_id,kind,dedupe_key) VALUES
  ('50000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','offline','offline:2026-12-25T05:00:00.000Z'),
  ('50000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','offline','offline:2026-12-25T02:00:00.000Z'),
  ('50000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','restart',NULL),
  ('50000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','restart',NULL);
SELECT pg_temp.expect('다른 끊김·다른 기기·키 없는 사건은 그대로 들어간다',
  (SELECT count(*) FROM integration_events WHERE device_id = '50000000-0000-0000-0000-0000000000a2') = 4
  AND (SELECT count(*) FROM integration_events WHERE device_id = '50000000-0000-0000-0000-00000000000b' AND dedupe_key IS NOT NULL) = 1);
SELECT pg_temp.violates('120자를 넘는 키는 거절된다',
  $$INSERT INTO integration_events (farm_id,kind,dedupe_key) VALUES ('10000000-0000-0000-0000-00000000000a','restart',repeat('k',121))$$);
DELETE FROM integration_events WHERE device_id = '50000000-0000-0000-0000-0000000000a2' OR dedupe_key IS NOT NULL;

-- ── 연동기가 처음 신호를 보낸 때(first_reported_at) ──
SELECT pg_temp.expect('first_reported_at 칸은 비울 수 없고 기본값이 있다',
  (SELECT is_nullable = 'NO' AND column_default ILIKE '%now()%' FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'integration_heartbeats' AND column_name = 'first_reported_at'));
SELECT pg_temp.expect('이 칸이 생기기 전의 줄은 알던 가장 이른 시각(시작 시각)으로 채워졌다',
  (SELECT first_reported_at = '2026-12-20 00:00+00' FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-00000000000b'));
-- 서버의 하트비트 저장(upsert)과 같은 모양 — first_reported_at 을 보내지 않는다.
INSERT INTO integration_heartbeats (device_id, agent, reported_at) VALUES ('50000000-0000-0000-0000-00000000000b', 'araon-bridge', now())
  ON CONFLICT (device_id) DO UPDATE SET agent = excluded.agent, reported_at = excluded.reported_at;
SELECT pg_temp.expect('하트비트를 덮어써도 처음 신호 시각은 그대로다',
  (SELECT first_reported_at = '2026-12-20 00:00+00' AND reported_at > now() - interval '5 minutes'
   FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-00000000000b'));
INSERT INTO integration_heartbeats (device_id, agent) VALUES ('50000000-0000-0000-0000-0000000000a2', 'araon-bridge');
SELECT pg_temp.expect('첫 하트비트는 처음 신호 시각을 서버 시각으로 찍는다',
  (SELECT first_reported_at > now() - interval '5 minutes' FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-0000000000a2'));
DELETE FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-0000000000a2';

-- ── 열린 요청 상한(농장당 10) ──
-- A 농장에는 열린 요청이 1건 있다. 9건을 더 넣으면 10건 — 11번째는 거절된다.
INSERT INTO service_requests (farm_id,user_id,category,title,body)
  SELECT '10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','cap ' || g,'b' FROM generate_series(1, 9) g;
SELECT pg_temp.expect('열린 요청 10건까지는 들어간다',
  (SELECT count(*) FROM service_requests WHERE farm_id = '10000000-0000-0000-0000-00000000000a' AND status = 'open') = 10);
SELECT pg_temp.raises('11번째 열린 요청은 DB 가 거절한다(SR001)',
  $$INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','cap 11','b')$$, 'SR001');
INSERT INTO service_requests (id,farm_id,user_id,category,title,body,status) VALUES
  ('70000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','cap closed','b','closed'),
  ('70000000-0000-0000-0000-0000000000c2','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','cap resolved','b','resolved');
SELECT pg_temp.expect('끝난 요청은 상한과 무관하게 들어간다',
  (SELECT count(*) FROM service_requests WHERE id IN ('70000000-0000-0000-0000-0000000000c1','70000000-0000-0000-0000-0000000000c2')) = 2);
INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b','other','cap B','b');
SELECT pg_temp.expect('다른 농장은 A 농장의 상한에 걸리지 않는다',
  (SELECT count(*) FROM service_requests WHERE farm_id = '10000000-0000-0000-0000-00000000000b' AND status = 'open') = 2);
SELECT pg_temp.expect('상한에 닿은 농장의 다시 열기는 open_limit — 상태는 그대로',
  public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000c1', 'closed') = 'open_limit'
  AND (SELECT status FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000c1') = 'closed');
UPDATE service_requests SET status = 'in_progress' WHERE id = '70000000-0000-0000-0000-0000000000c2';
SELECT pg_temp.expect('운영자의 상태 변경(UPDATE)은 상한에 막히지 않는다',
  (SELECT status FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000c2') = 'in_progress');
UPDATE service_requests SET status = 'resolved' WHERE id = '70000000-0000-0000-0000-0000000000c2';
DELETE FROM service_requests WHERE title = 'cap 9';
SELECT pg_temp.expect('읽었던 상태와 다르면 conflict(운영자가 먼저 바꿈)',
  public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000c2', 'closed') = 'conflict'
  AND (SELECT status FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000c2') = 'resolved');
SELECT pg_temp.expect('열린 요청·없는 요청은 다시 열 수 없다(conflict)',
  public.service_request_farmer_reopen('70000000-0000-0000-0000-00000000000a', 'open') = 'conflict'
  AND public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000ff', 'closed') = 'conflict');
SELECT pg_temp.expect('자리가 있으면 다시 열기가 ok 를 돌려준다',
  public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000c1', 'closed') = 'ok');
SELECT pg_temp.expect('다시 열린 요청은 접수됨 — 닫은 시각·해결 시각이 지워졌다',
  (SELECT status = 'open' AND closed_at IS NULL AND resolved_at IS NULL FROM service_requests WHERE id = '70000000-0000-0000-0000-0000000000c1'));
SELECT pg_temp.expect('방금 다시 열어 10건이 됐으니 다음 다시 열기는 open_limit',
  public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000c2', 'resolved') = 'open_limit');
SELECT pg_temp.expect('다시 열기 함수는 서버 역할만 실행할 수 있다',
  has_function_privilege('service_role', 'public.service_request_farmer_reopen(uuid, text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.service_request_farmer_reopen(uuid, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.service_request_farmer_reopen(uuid, text)', 'EXECUTE'));
DELETE FROM service_requests WHERE title LIKE 'cap%';

-- ── 농가 A ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false) \g /dev/null
SELECT pg_temp.expect('농가 A 는 자기 기기의 하트비트만 본다', (SELECT string_agg(device_id::text, ',') FROM integration_heartbeats) = '50000000-0000-0000-0000-00000000000a');
SELECT pg_temp.expect('농가 A 는 자기 농장의 사건만 본다', (SELECT string_agg(detail, ',') FROM integration_events) = 'A 끊김');
SELECT pg_temp.expect('농가 A 는 자기 A/S 요청만 본다', (SELECT string_agg(title, ',') FROM service_requests) = 'A 요청');
SELECT pg_temp.expect('농가 A 는 자기 요청의 공개 글만 본다(내부 메모·B 글 안 보임)',
  (SELECT string_agg(body, ',' ORDER BY body) FROM service_request_messages) = 'A 농가 글,A 운영자 답글');
SELECT pg_temp.expect('농가 A 는 내부 메모를 조건으로 찾아도 못 본다', (SELECT count(*) FROM service_request_messages WHERE internal) = 0);
SELECT pg_temp.writes_blocked('농가 A:');

-- ── 농가 B ──
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false) \g /dev/null
SELECT pg_temp.expect('농가 B 는 A 의 하트비트를 못 본다', (SELECT count(*) FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-00000000000a') = 0);
SELECT pg_temp.expect('농가 B 는 A 의 사건을 못 본다', (SELECT count(*) FROM integration_events WHERE farm_id = '10000000-0000-0000-0000-00000000000a') = 0);
SELECT pg_temp.expect('농가 B 는 A 의 A/S 요청을 못 본다', (SELECT count(*) FROM service_requests WHERE farm_id = '10000000-0000-0000-0000-00000000000a') = 0);
SELECT pg_temp.expect('농가 B 는 A 요청의 글을 못 본다', (SELECT count(*) FROM service_request_messages WHERE request_id = '70000000-0000-0000-0000-00000000000a') = 0);
SELECT pg_temp.expect('농가 B 는 자기 것은 본다(하트비트·사건·요청·공개 글 1줄씩)',
  (SELECT count(*) FROM integration_heartbeats) = 1 AND (SELECT count(*) FROM integration_events) = 1
  AND (SELECT count(*) FROM service_requests) = 1 AND (SELECT string_agg(body, ',') FROM service_request_messages) = 'B 운영자 답글');

-- ── 열람자 C (A 농장) ──
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false) \g /dev/null
SELECT pg_temp.expect('열람자 C 는 A 의 하트비트를 본다(B 것은 못 본다)', (SELECT string_agg(device_id::text, ',') FROM integration_heartbeats) = '50000000-0000-0000-0000-00000000000a');
SELECT pg_temp.expect('열람자 C 는 A 의 사건을 본다(B 것은 못 본다)', (SELECT string_agg(detail, ',') FROM integration_events) = 'A 끊김');
SELECT pg_temp.expect('열람자 C 는 기기 표(기기 키)를 여전히 못 본다', (SELECT count(*) FROM sensor_devices) = 0);
SELECT pg_temp.expect('열람자 C 는 A/S 요청·대화를 못 본다(주인 전용)', (SELECT count(*) FROM service_requests) = 0 AND (SELECT count(*) FROM service_request_messages) = 0);
SELECT pg_temp.writes_blocked('열람자 C:');

-- ── 로그인했지만 농장이 없는 사용자 ──
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000ff',false) \g /dev/null
SELECT pg_temp.expect('남남인 사용자는 아무것도 못 본다',
  (SELECT count(*) FROM integration_heartbeats) = 0 AND (SELECT count(*) FROM integration_events) = 0
  AND (SELECT count(*) FROM service_requests) = 0 AND (SELECT count(*) FROM service_request_messages) = 0);

-- ── 비로그인(anon) ──
RESET ROLE;
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub','',false) \g /dev/null
SELECT pg_temp.sees_none('anon 은 하트비트를 못 본다', 'integration_heartbeats');
SELECT pg_temp.sees_none('anon 은 사건을 못 본다', 'integration_events');
SELECT pg_temp.sees_none('anon 은 A/S 요청을 못 본다', 'service_requests');
SELECT pg_temp.sees_none('anon 은 A/S 대화를 못 본다', 'service_request_messages');
SELECT pg_temp.blocked('anon 은 A/S 요청을 넣지 못한다', $$INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','t','b')$$);
SELECT pg_temp.blocked('anon 은 열람자 판정 함수를 부르지 못한다', $$SELECT public.integration_viewer_sees_device('50000000-0000-0000-0000-00000000000a')$$);
RESET ROLE;

-- ── GRANT 가 실수로 다시 열려도 RLS 만으로 막히는지 ──
-- (INSERT 는 오류, UPDATE·DELETE 는 0줄 — 뒤에서 자료가 그대로인지 본다)
GRANT ALL ON integration_heartbeats, integration_events, service_requests, service_request_messages TO authenticated, anon;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false) \g /dev/null
SELECT pg_temp.blocked('RLS 만으로: 농가 A 하트비트 INSERT 불가', $$INSERT INTO integration_heartbeats (device_id,agent) VALUES ('50000000-0000-0000-0000-0000000000a2','x')$$);
SELECT pg_temp.blocked('RLS 만으로: 농가 A 사건 INSERT 불가', $$INSERT INTO integration_events (farm_id,kind) VALUES ('10000000-0000-0000-0000-00000000000a','recovered')$$);
SELECT pg_temp.blocked('RLS 만으로: 농가 A A/S 요청 INSERT 불가', $$INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','t','b')$$);
SELECT pg_temp.blocked('RLS 만으로: 농가 A A/S 대화 INSERT 불가', $$INSERT INTO service_request_messages (request_id,author_role,body) VALUES ('70000000-0000-0000-0000-00000000000a','operator','가짜 운영자 글')$$);
UPDATE integration_heartbeats SET outbox_pending = 0, config_ok = false;
DELETE FROM integration_heartbeats;
UPDATE integration_events SET detail = '고침';
DELETE FROM integration_events;
UPDATE service_requests SET status = 'resolved', priority = 'urgent', diagnostics = '{"x":1}';
DELETE FROM service_requests;
UPDATE service_request_messages SET internal = false, body = '고침';
DELETE FROM service_request_messages;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false) \g /dev/null
SELECT pg_temp.blocked('RLS 만으로: 열람자 C 사건 INSERT 불가', $$INSERT INTO integration_events (farm_id,kind) VALUES ('10000000-0000-0000-0000-00000000000a','recovered')$$);
UPDATE integration_heartbeats SET config_ok = false;
DELETE FROM integration_events;
RESET ROLE;
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub','',false) \g /dev/null
SELECT pg_temp.expect('RLS 만으로: anon 은 네 표에서 0줄을 본다',
  (SELECT count(*) FROM integration_heartbeats) = 0 AND (SELECT count(*) FROM integration_events) = 0
  AND (SELECT count(*) FROM service_requests) = 0 AND (SELECT count(*) FROM service_request_messages) = 0);
RESET ROLE;
SELECT pg_temp.expect('RLS 만으로: 농가·열람자의 UPDATE·DELETE 가 한 줄도 바꾸지 못했다',
  (SELECT count(*) FROM integration_heartbeats WHERE config_ok) = 2
  AND (SELECT outbox_pending FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-00000000000a') = 3
  AND (SELECT string_agg(detail, ',' ORDER BY detail) FROM integration_events) = 'A 끊김,B 재시작'
  AND (SELECT count(*) FROM service_requests WHERE status = 'open' AND diagnostics = '{}'::jsonb) = 2
  AND (SELECT priority FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000a') = 'normal'
  AND (SELECT count(*) FROM service_request_messages WHERE internal) = 2
  AND (SELECT count(*) FROM service_request_messages WHERE body = '고침') = 0);

-- ── 지움 전파 ──
DELETE FROM sensor_devices WHERE id = '50000000-0000-0000-0000-00000000000a';
SELECT pg_temp.expect('기기를 지우면 하트비트·사건이 함께 지워진다',
  (SELECT count(*) FROM integration_heartbeats WHERE device_id = '50000000-0000-0000-0000-00000000000a') = 0
  AND (SELECT count(*) FROM integration_events WHERE device_id = '50000000-0000-0000-0000-00000000000a') = 0);
DELETE FROM service_requests WHERE id = '70000000-0000-0000-0000-00000000000a';
SELECT pg_temp.expect('요청을 지우면 대화가 함께 지워진다', (SELECT count(*) FROM service_request_messages WHERE request_id = '70000000-0000-0000-0000-00000000000a') = 0);
SQL

# ── farm_viewers 가 없는 DB ──
cat >"$WORK/verify-noviewers.sql" <<'SQL'
\set ON_ERROR_STOP 1
CREATE FUNCTION pg_temp.expect(label text, ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE NOTICE '% %', CASE WHEN coalesce(ok, false) THEN 'PASS' ELSE 'FAIL' END, label; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
INSERT INTO farms (id,user_id,name) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','A');
INSERT INTO tanks (id,farm_id,name) VALUES ('20000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','A1');
INSERT INTO sensor_devices (id,tank_id,name) VALUES ('50000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000a','A 브리지');
INSERT INTO integration_heartbeats (device_id,agent) VALUES ('50000000-0000-0000-0000-00000000000a','araon-bridge');
INSERT INTO integration_events (device_id,farm_id,kind) VALUES ('50000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','offline');
SELECT pg_temp.expect('farm_viewers 없는 DB: 두 번 적용되고 열람자 정책은 만들지 않는다',
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%viewer') = 0
  AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname IN ('ihb_select_owner','iev_select_owner','sr_select_owner','srm_select_owner')) = 4);
SELECT pg_temp.expect('farm_viewers 없는 DB: 측정값 기기 칸과 유일 인덱스가 생겼다',
  to_regclass('public.uq_wqr_device_recorded') IS NOT NULL);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false) \g /dev/null
SELECT pg_temp.expect('farm_viewers 없는 DB: 주인은 하트비트·사건을 본다', (SELECT count(*) FROM integration_heartbeats) = 1 AND (SELECT count(*) FROM integration_events) = 1);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false) \g /dev/null
SELECT pg_temp.expect('farm_viewers 없는 DB: 남은 못 본다', (SELECT count(*) FROM integration_heartbeats) = 0 AND (SELECT count(*) FROM integration_events) = 0);
SELECT pg_temp.expect('farm_viewers 없는 DB: 열람자 판정 함수는 아니오로 답한다', NOT public.integration_viewer_sees_device('50000000-0000-0000-0000-00000000000a'));
RESET ROLE;
SQL

# ── 실행 ──
psql -h /tmp -p "$PGPORT" -U postgres -q -c "create database araon_base;"
run_quiet "Supabase 흉내 스키마" psql_db araon_base -q -f "$ROOT/scripts/agri/supabase-stub.sql"

# (1) farm_viewers 가 있는 DB
psql -h /tmp -p "$PGPORT" -U postgres -q -c "create database araontest template araon_base;"
run_quiet "선행 스키마" psql_db araontest -q -f "$WORK/prereq.sql"
run_quiet "마이그레이션 전 자료" psql_db araontest -q -f "$WORK/seed-before.sql"
run_quiet "마이그레이션 1회차" psql_db araontest -q -f "$MIGRATION"
grep -E '중복 [0-9]+ 줄 삭제' "$WORK/out.log" | sed -E 's/^.*NOTICE:  /1회차: /' || true
run_quiet "첫 적용 뒤 자료" psql_db araontest -q -f "$WORK/seed-after.sql"
# 두 번 적용한다 — 재실행 안전(멱등)인지 함께 본다.
run_quiet "마이그레이션 2회차(재실행)" psql_db araontest -q -f "$MIGRATION"
if grep -qE '중복 [0-9]+ 줄 삭제' "$WORK/out.log"; then echo "FAIL 2회차가 중복 정리를 다시 돌렸다"; else echo "PASS 2회차는 중복 정리를 건너뛴다(인덱스가 이미 있음)"; fi >"$WORK/extra.log"

# (2) farm_viewers 가 없는 DB — 측정값 표에 device_id 칸도 없는 옛 모양
psql -h /tmp -p "$PGPORT" -U postgres -q -c "create database araon_nofv template araon_base;"
run_quiet "선행 스키마(farm_viewers 없음)" psql_db araon_nofv -q -f "$WORK/prereq.sql"
run_quiet "farm_viewers·device_id 제거" psql_db araon_nofv -q -c "
  DROP POLICY farms_select_viewer ON public.farms;
  DROP POLICY tanks_select_viewer ON public.tanks;
  DROP TABLE public.farm_viewers;
  ALTER TABLE public.water_quality_readings DROP COLUMN device_id;"
run_quiet "마이그레이션 1회차(farm_viewers 없음)" psql_db araon_nofv -q -f "$MIGRATION"
run_quiet "마이그레이션 2회차(farm_viewers 없음)" psql_db araon_nofv -q -f "$MIGRATION"

# (3) 동시에 누른 다시 열기·새 요청 — 두 접속이 같은 농장의 마지막 한 자리를 두고 다툰다.
#     첫 접속이 트랜잭션을 연 채 2초 머무는 동안 둘째 접속이 들어온다. 잠금이 없으면 둘 다 "9건"을 보고 통과한다.
psql -h /tmp -p "$PGPORT" -U postgres -q -c "create database araon_race template araon_base;"
run_quiet "선행 스키마(동시성)" psql_db araon_race -q -f "$WORK/prereq.sql"
run_quiet "마이그레이션(동시성)" psql_db araon_race -q -f "$MIGRATION"
run_quiet "동시성 자료" psql_db araon_race -q -c "
  INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-00000000000a');
  INSERT INTO farms (id,user_id,name) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','A');
  INSERT INTO service_requests (farm_id,user_id,category,title,body)
    SELECT '10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','open ' || g,'b' FROM generate_series(1, 9) g;
  INSERT INTO service_requests (id,farm_id,user_id,category,title,body,status) VALUES
    ('70000000-0000-0000-0000-0000000000d1','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','x','b','closed'),
    ('70000000-0000-0000-0000-0000000000d2','10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','y','b','closed');"
race_sql() { psql -h /tmp -p "$PGPORT" -U postgres -d araon_race -At "$@" 2>&1; }
open_a() { race_sql -c "SELECT count(*) FROM service_requests WHERE status IN ('open','in_progress','waiting_user')"; }
{
  # 다시 열기 ↔ 다시 열기
  race_sql -c "BEGIN" -c "SELECT public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000d1','closed')" -c "SELECT pg_sleep(2)" -c "COMMIT" >"$WORK/race1.log" &
  RACE_PID=$!
  sleep 0.7
  SECOND="$(race_sql -c "SELECT public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000d2','closed')")"
  wait "$RACE_PID" || true
  if grep -qx 'ok' "$WORK/race1.log" && [ "$SECOND" = "open_limit" ] && [ "$(open_a)" = "10" ]; then
    echo "PASS 동시에 누른 다시 열기 둘 중 하나만 통과한다(열린 요청 10건)"
  else
    echo "FAIL 동시에 누른 다시 열기 둘 중 하나만 통과한다 — 첫째 $(tr '\n' ' ' <"$WORK/race1.log") 둘째 $SECOND 열린 $(open_a)"
  fi
  # 다시 열기 ↔ 새 요청
  race_sql -c "UPDATE service_requests SET status = 'closed' WHERE id = '70000000-0000-0000-0000-0000000000d1'" >/dev/null
  race_sql -c "BEGIN" -c "SELECT public.service_request_farmer_reopen('70000000-0000-0000-0000-0000000000d1','closed')" -c "SELECT pg_sleep(2)" -c "COMMIT" >"$WORK/race2.log" &
  RACE_PID=$!
  sleep 0.7
  SECOND="$(race_sql -c "INSERT INTO service_requests (farm_id,user_id,category,title,body) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','other','late','b')" || true)"
  wait "$RACE_PID" || true
  if grep -qx 'ok' "$WORK/race2.log" && echo "$SECOND" | grep -q 'open_limit' && [ "$(open_a)" = "10" ]; then
    echo "PASS 다시 열기와 동시에 낸 새 요청은 거절된다(열린 요청 10건)"
  else
    echo "FAIL 다시 열기와 동시에 낸 새 요청은 거절된다 — 첫째 $(tr '\n' ' ' <"$WORK/race2.log") 둘째 $SECOND 열린 $(open_a)"
  fi
} >>"$WORK/extra.log"

# NOTICE: 접두사를 떼고 PASS/FAIL 줄만 남긴다. psql 이 중간에 멈추면 그것도 실패다.
STATUS=0
psql_db araontest -f "$WORK/verify.sql" >"$WORK/verify.log" 2>&1 || STATUS=1
psql_db araon_nofv -f "$WORK/verify-noviewers.sql" >"$WORK/verify2.log" 2>&1 || STATUS=1
RESULT="$(cat "$WORK/extra.log" "$WORK/verify.log" "$WORK/verify2.log" | sed -E 's/^.*NOTICE:  //' | grep -E '^(PASS|FAIL)' || true)"
echo "$RESULT"

if [ "$STATUS" != 0 ]; then
  echo
  echo "✗ 검증 SQL 이 끝까지 돌지 못했다:"
  grep -hE 'ERROR|FATAL' -A3 "$WORK/verify.log" "$WORK/verify2.log" || true
  exit 1
fi
if echo "$RESULT" | grep -q '^FAIL'; then
  echo
  echo "✗ 아라온실 연동·A/S 스키마 검증 실패 — 위 FAIL 항목을 확인할 것"
  exit 1
fi
echo
echo "✓ 아라온실 연동·A/S 스키마 검증 통과 — $(echo "$RESULT" | grep -c '^PASS')개 항목"
