\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on

create or replace function chk(name text, got anyelement, want anyelement)
returns text language sql immutable as $$
  select case when got is not distinct from want
              then '  ok    ' || name || ' — ' || coalesce(got::text, 'null')
              else '  FAIL  ' || name || ' — 나온 값 ' || coalesce(got::text, 'null')
                   || ' / 기대한 값 ' || coalesce(want::text, 'null') end
$$;

-- 문장을 돌려 보고 오류 문구(없으면 'ok')를 돌려준다. 부른 역할의 권한 그대로 돈다.
create or replace function try(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;

\set T1 '''10000000-0000-0000-0000-000000000001'''
\set T2 '''10000000-0000-0000-0000-000000000002'''
\set OWNER '''a0000000-0000-0000-0000-000000000001'''

create or replace function apply1(conf double precision, adv boolean) returns jsonb language sql as $$
  select field_settings_apply('10000000-0000-0000-0000-000000000001', conf, adv,
                              'a0000000-0000-0000-0000-000000000001', 'owner@example.test')
$$;
create or replace function ver1() returns int language sql as $$
  select version from field_edge_settings where tank_id = '10000000-0000-0000-0000-000000000001'
$$;
create or replace function conf1() returns numeric language sql as $$
  select round(confidence_threshold::numeric, 2) from field_edge_settings where tank_id = '10000000-0000-0000-0000-000000000001'
$$;
create or replace function logs1() returns int language sql as $$
  select count(*)::int from field_edge_settings_log where tank_id = '10000000-0000-0000-0000-000000000001'
$$;

\echo '── 테이블 모양 — L0·L1 칸이 없다 ────────────────────────'
select chk('설정 테이블의 칸은 이것뿐',
  (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
    where table_schema = 'public' and table_name = 'field_edge_settings'),
  'tank_id,confidence_threshold,advisory_only,version,updated_by,updated_at,applied_version,applied_at,applied_values');
select chk('이력 테이블이 받는 칸 이름은 둘뿐',
  try($$insert into field_edge_settings_log (tank_id, version, field, old_value, new_value)
        values ('10000000-0000-0000-0000-000000000001', 1, 'wind_lock', '14', '99')$$) like '%violates check constraint%', true);

\echo ''
\echo '── 범위 — 0.69 / 0.70 / 0.95 / 0.96 ─────────────────────'
select chk('0.69 는 거부', try($$select apply1(0.69, false)$$), 'confidence_out_of_range');
select chk('0.96 은 거부', try($$select apply1(0.96, false)$$), 'confidence_out_of_range');
select chk('0.5 는 거부', try($$select apply1(0.5, false)$$), 'confidence_out_of_range');
select chk('NaN 은 거부', try($$select apply1('NaN', false)$$), 'invalid_arguments');
select chk('null 은 거부', try($$select apply1(null, false)$$), 'invalid_arguments');
select chk('운영 모드 null 은 거부', try($$select apply1(0.8, null)$$), 'invalid_arguments');
select chk('거부된 저장은 이력을 남기지 않는다', logs1(), 0);

-- 기본값과 같은 값(0.70 · 자동) → 바뀐 것 없음.
select chk('0.70(기본값 그대로)은 받되 바뀐 것이 없다', apply1(0.70, false)->'changed', '[]'::jsonb);
select chk('버전은 0 그대로', ver1(), 0);
select chk('이력 0행', logs1(), 0);

\echo ''
\echo '── 올리기 · 이력 ────────────────────────────────────────'
select chk('0.70 → 0.80 저장', apply1(0.80, false)->'changed', '["confidence_threshold"]'::jsonb);
select chk('버전 1', ver1(), 1);
select chk('저장된 값', conf1(), 0.80::numeric);
select chk('이력 1행 — 바뀐 칸만', logs1(), 1);
select chk('이력: 이전값 → 새값', (select old_value || '→' || new_value from field_edge_settings_log where tank_id = :T1 and version = 1), '0.70→0.80');
select chk('이력: 누가', (select changed_by_email from field_edge_settings_log where tank_id = :T1 and version = 1), 'owner@example.test');
select chk('이력: 누가(id)', (select changed_by from field_edge_settings_log where tank_id = :T1 and version = 1), :OWNER::uuid);
select chk('이력: 언제', (select changed_at is not null from field_edge_settings_log where tank_id = :T1 and version = 1), true);

select chk('같은 값 다시 저장 → 바뀐 것 없음', apply1(0.80, false)->'changed', '[]'::jsonb);
select chk('버전 그대로', ver1(), 1);
select chk('이력 그대로', logs1(), 1);
select chk('0.804 는 0.80 으로 맞춰져 바뀐 것 없음', apply1(0.804, false)->'changed', '[]'::jsonb);

\echo ''
\echo '── 내리기 — 범위 안이면 받고 이력이 남는다 ─────────────'
select chk('0.80 → 0.79 는 받는다', apply1(0.79, false)->'changed', '["confidence_threshold"]'::jsonb);
select chk('저장된 값 0.79', conf1(), 0.79::numeric);
select chk('버전 2', ver1(), 2);
select chk('이력 1줄 더(모두 2줄)', logs1(), 2);
select chk('이력: 이전값 → 새값', (select old_value || '→' || new_value from field_edge_settings_log where tank_id = :T1 and version = 2), '0.80→0.79');
select chk('이력: 내릴 때도 누가', (select changed_by_email from field_edge_settings_log where tank_id = :T1 and version = 2), 'owner@example.test');
select chk('0.79 → 0.70(하한) + 권고 고정을 한 번에', apply1(0.70, true)->'changed', '["confidence_threshold", "advisory_only"]'::jsonb);
select chk('버전 3', ver1(), 3);
select chk('이력: 같은 버전으로 두 줄', (select count(*)::int from field_edge_settings_log where tank_id = :T1 and version = 3), 2);
select chk('하한 0.70 저장됨', conf1(), 0.70::numeric);

\echo ''
\echo '── 0.70 미만은 내리는 길로도 안 된다 ────────────────────'
select chk('0.70 → 0.69 는 거부', try($$select apply1(0.69, true)$$), 'confidence_out_of_range');
select chk('0.70 → 0.694(0.69 로 맞춰짐)도 거부', try($$select apply1(0.694, true)$$), 'confidence_out_of_range');
select chk('0.70 → 0.50 거부', try($$select apply1(0.50, false)$$), 'confidence_out_of_range');
select chk('값은 그대로', conf1(), 0.70::numeric);
select chk('운영 모드도 그대로', (select advisory_only from field_edge_settings where tank_id = :T1), true);
select chk('버전 그대로', ver1(), 3);
select chk('이력 그대로', logs1(), 4);

\echo ''
\echo '── 운영 모드 · 두 칸 함께 ───────────────────────────────'
select chk('권고 고정 → 자동 + 0.70 → 0.95 를 한 번에', apply1(0.95, false)->'changed', '["confidence_threshold", "advisory_only"]'::jsonb);
select chk('버전 4', ver1(), 4);
select chk('이력: 정확한 이전값', (select old_value || '→' || new_value from field_edge_settings_log where tank_id = :T1 and version = 4 and field = 'confidence_threshold'), '0.70→0.95');
select chk('자동 → 권고 고정', apply1(0.95, true)->'changed', '["advisory_only"]'::jsonb);
select chk('버전 5', ver1(), 5);
select chk('이력: 운영 모드 한 줄만', (select string_agg(field || ':' || old_value || '→' || new_value, ',') from field_edge_settings_log where tank_id = :T1 and version = 5), 'advisory_only:false→true');
select chk('상한 0.95 저장됨', conf1(), 0.95::numeric);
select chk('0.95 에서 0.96 은 거부', try($$select apply1(0.96, false)$$), 'confidence_out_of_range');

\echo ''
\echo '── 다른 베드와 섞이지 않는다 ────────────────────────────'
select chk('노지 2 는 아직 행이 없다', (select count(*)::int from field_edge_settings where tank_id = :T2), 0);
select chk('노지 2 를 0.75 로', field_settings_apply(:T2, 0.75, false, :OWNER, 'owner@example.test')->>'version', '1');
select chk('노지 1 은 그대로 0.95 · v5', conf1()::text || ' v' || ver1(), '0.95 v5');
select chk('노지 2 의 이력은 제 것만', (select count(*)::int from field_edge_settings_log where tank_id = :T2), 1);

\echo ''
\echo '── 라우트를 거치지 않은 쓰기 — CHECK 가 막는다 ──────────'
select chk('UPDATE 0.50', try($$update field_edge_settings set confidence_threshold = 0.50 where tank_id = '10000000-0000-0000-0000-000000000001'$$) like '%field_edge_settings_confidence_range%', true);
select chk('UPDATE 0.96', try($$update field_edge_settings set confidence_threshold = 0.96 where tank_id = '10000000-0000-0000-0000-000000000001'$$) like '%field_edge_settings_confidence_range%', true);
select chk('INSERT 0.69', try($$insert into field_edge_settings (tank_id, confidence_threshold) values ('10000000-0000-0000-0000-000000000009', 0.69)$$) like '%field_edge_settings_confidence_range%', true);
select chk('값은 그대로', conf1(), 0.95::numeric);

\echo ''
\echo '── 권한 — 주인 · 열람자 · 남 ────────────────────────────'
set role authenticated;
select set_config('test.uid', 'a0000000-0000-0000-0000-000000000001', false) \g /dev/null
select chk('주인은 자기 베드 설정 둘을 읽는다', (select count(*)::int from field_edge_settings), 2);
select chk('주인은 이력을 읽는다', (select count(*)::int from field_edge_settings_log) > 0, true);
select chk('주인도 직접 UPDATE 는 못 한다', try($$update field_edge_settings set advisory_only = true$$) like 'permission denied%', true);
select chk('주인도 직접 INSERT 는 못 한다', try($$insert into field_edge_settings (tank_id) values ('10000000-0000-0000-0000-000000000009')$$) like 'permission denied%', true);
select chk('이력 UPDATE 불가', try($$update field_edge_settings_log set new_value = '0.70'$$) like 'permission denied%', true);
select chk('이력 DELETE 불가', try($$delete from field_edge_settings_log$$) like 'permission denied%', true);
select chk('이력 INSERT 불가(지어내기)', try($$insert into field_edge_settings_log (tank_id, version, field, old_value, new_value) values ('10000000-0000-0000-0000-000000000001', 9, 'advisory_only', 'true', 'false')$$) like 'permission denied%', true);
select chk('저장 함수를 직접 부르지 못한다', try($$select field_settings_apply('10000000-0000-0000-0000-000000000001', 0.95, true, 'a0000000-0000-0000-0000-000000000001', 'x')$$) like 'permission denied%', true);

select set_config('test.uid', 'b0000000-0000-0000-0000-000000000002', false) \g /dev/null
select chk('열람자는 읽는다', (select count(*)::int from field_edge_settings), 2);
select chk('열람자는 이력도 읽는다', (select count(*)::int from field_edge_settings_log) > 0, true);
select chk('열람자는 쓰지 못한다', try($$update field_edge_settings set advisory_only = true$$) like 'permission denied%', true);

select set_config('test.uid', 'c0000000-0000-0000-0000-000000000003', false) \g /dev/null
select chk('남은 설정 0행', (select count(*)::int from field_edge_settings), 0);
select chk('남은 이력 0행', (select count(*)::int from field_edge_settings_log), 0);
reset role;

set role anon;
select chk('비로그인은 0행', (select count(*)::int from field_edge_settings), 0);
select chk('비로그인은 저장 함수를 못 부른다', try($$select field_settings_apply('10000000-0000-0000-0000-000000000001', 0.95, true, null, 'x')$$) like 'permission denied%', true);
reset role;

set role service_role;
select chk('service_role 은 저장 함수를 부른다', (field_settings_apply('10000000-0000-0000-0000-000000000002', 0.75, true, 'a0000000-0000-0000-0000-000000000001', 'owner@example.test')->>'version'), '2');
select chk('service_role 로 내리는 것도 받는다', (field_settings_apply('10000000-0000-0000-0000-000000000002', 0.74, true, 'a0000000-0000-0000-0000-000000000001', 'owner@example.test')->>'version'), '3');
select chk('service_role 로도 0.70 미만은 안 된다', try($$select field_settings_apply('10000000-0000-0000-0000-000000000002', 0.69, true, null, 'x')$$), 'confidence_out_of_range');
reset role;

select chk('아무도 못 건드린 뒤 값 그대로', conf1()::text || ' v' || ver1() || ' 이력 ' || logs1(), '0.95 v5 이력 7');

\echo ''
\echo '── 베드를 지우면 설정·이력도 지워진다 ───────────────────'
delete from tanks where id = '10000000-0000-0000-0000-000000000002';
select chk('설정 행 없음', (select count(*)::int from field_edge_settings where tank_id = :T2), 0);
select chk('이력 행 없음', (select count(*)::int from field_edge_settings_log where tank_id = :T2), 0);
