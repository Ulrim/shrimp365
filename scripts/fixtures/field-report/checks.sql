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

-- "지금"을 12월 2일로 고정한다(11월은 끝난 달, 12월은 진행 중인 달).
\set now '''2026-12-02 10:30+09'''
\set A '''10000000-0000-0000-0000-000000000001'''

\echo '── 가: 11월 (끝난 달) ───────────────────────────────────'
create temp table a as select field_monthly_report(:A, '2026-11-01', :now) as j;

select chk('달 이름', j->>'month', '2026-11') from a;
select chk('시작은 11/1 00:00 KST', (j->>'period_start')::timestamptz, '2026-11-01 00:00+09'::timestamptz) from a;
select chk('끝은 12/1 00:00 KST', (j->>'period_end')::timestamptz, '2026-12-01 00:00+09'::timestamptz) from a;
select chk('끝난 달은 진행 중이 아니다', (j->>'in_progress')::boolean, false) from a;
-- 경계 안 6시각(①②③④ + 05:30 + 깨진 actions). 10/31 23:00·12/1 00:00 은 빠진다.
select chk('판단 건수 = 판단 시각 수(10행을 1건으로)', (j->>'cycles')::int, 6) from a;
select chk('행 수로 세면 60 — 이 방식을 안 쓰는 이유',
           (select count(*)::int from field_risk_judgements
             where tank_id = :A and ts >= '2026-11-01 00:00+09' and ts < '2026-12-01 00:00+09'), 60);
select chk('첫 수신은 11/1 00:00 KST(UTC 로는 10월)', (j->>'first_ts')::timestamptz, '2026-11-01 00:00+09'::timestamptz) from a;
select chk('마지막 수신은 11/30 23:00 KST', (j->>'last_ts')::timestamptz, '2026-11-30 23:00+09'::timestamptz) from a;
-- 조치: ① 2실행·1거부, ④ 1실행. 같은 ts 의 10행을 다 더하면 30·10 이 된다.
select chk('유효 제어명령 — 판단 시각마다 한 번만', (j->>'executed')::int, 3) from a;
select chk('상위계층 거부 — 판단 시각마다 한 번만', (j->>'rejected')::int, 1) from a;
-- 위험등급: 3시간 전망만. ① frost_2, ② frost_1, 깨진 행 heat_dry_1. ③(1시간 전망만 경계)은 없다.
select chk('위험등급 발생', j->'risk_counts', '{"frost_1": 1, "frost_2": 1, "heat_dry_1": 1}'::jsonb) from a;
select chk('1시간 전망만 위험인 disease 는 세지 않는다', j->'risk_counts' ? 'disease_2', false) from a;
-- 권고(산출): ②만. ③은 1시간 전망, 깨진 행은 신뢰도가 정확히 0.70(미만이 아니다).
select chk('권고모드 판단 시각(산출)', (j->>'advisory_cycles')::int, 1) from a;
select chk('근거는 산출값', j->>'advisory_basis', 'derived') from a;
-- 시간 칸: 11/1 00시, 11/10 05시(05:00·05:30 한 칸), 06시, 11/20 12시, 11/30 23시 = 5
select chk('판단이 수신된 시간 칸 수', (j->>'hours_with_data')::int, 5) from a;
select chk('11월 전체 시간 수 = 30일 × 24', (j->>'hours_total')::int, 720) from a;
select chk('장치 수', (j->>'devices')::int, 1) from a;

\echo ''
\echo '── 달 안의 아무 날을 줘도 같은 달 ───────────────────────'
select chk('11/17 을 줘도 11월 전체', field_monthly_report(:A, '2026-11-17', :now), (select j from a));

\echo ''
\echo '── 가: 10월·12월 (경계 밖 행이 제 달로 가는가) ──────────'
select chk('10/31 23:00 KST 는 10월 것', (field_monthly_report(:A, '2026-10-01', :now)->>'cycles')::int, 1);
select chk('10월 전체 시간 수 = 31일 × 24', (field_monthly_report(:A, '2026-10-01', :now)->>'hours_total')::int, 744);
select chk('12/1 00:00 KST 는 12월 것', (field_monthly_report(:A, '2026-12-01', :now)->>'cycles')::int, 1);
select chk('12월은 진행 중', (field_monthly_report(:A, '2026-12-01', :now)->>'in_progress')::boolean, true);
-- 12/1 00:00 ~ 12/2 10:30 = 34.5시간 → 올림 35
select chk('진행 중인 달의 시간 수는 지금까지(올림)', (field_monthly_report(:A, '2026-12-01', :now)->>'hours_total')::int, 35);
select chk('아직 오지 않은 달의 시간 수는 0', (field_monthly_report(:A, '2027-01-01', :now)->>'hours_total')::int, 0);

\echo ''
\echo '── 나: 빈 달 ────────────────────────────────────────────'
create temp table b as select field_monthly_report('10000000-0000-0000-0000-000000000002', '2026-11-01', :now) as j;
select chk('판단 0건', (j->>'cycles')::int, 0) from b;
select chk('한 줄은 돌아온다(null 이 아니다)', j is not null, true) from b;
select chk('유효 제어명령 0', (j->>'executed')::int, 0) from b;
select chk('위험등급 빈 객체', j->'risk_counts', '{}'::jsonb) from b;
select chk('근거 없음(null)', j->>'advisory_basis', null::text) from b;
select chk('첫 수신 없음(null)', j->>'first_ts', null::text) from b;
select chk('없는 베드도 같은 모양', (field_monthly_report('99999999-9999-9999-9999-999999999999', '2026-11-01', :now)->>'cycles')::int, 0);

\echo ''
\echo '── 다: mode 가 전부 있다 ────────────────────────────────'
create temp table c as select field_monthly_report('10000000-0000-0000-0000-000000000003', '2026-11-01', :now) as j;
select chk('근거는 기록값', j->>'advisory_basis', 'mode') from c;
-- 신뢰도 낮음+자동(아님) / 신뢰도 높음+권고(맞음) / 신뢰도 낮음+안전정지(아님) → 1
select chk('mode 가 있으면 신뢰도가 아니라 mode 를 따른다', (j->>'advisory_cycles')::int, 1) from c;
select chk('판단 건수', (j->>'cycles')::int, 3) from c;

\echo ''
\echo '── 라: mode 섞임 ────────────────────────────────────────'
create temp table d as select field_monthly_report('10000000-0000-0000-0000-000000000004', '2026-11-01', :now) as j;
select chk('근거는 섞임', j->>'advisory_basis', 'mixed') from d;
-- mode 없는 시각은 산출(신뢰도 0.50 → 권고), mode 자동인 시각은 신뢰도가 낮아도 아님 → 1
select chk('행마다 제 근거로 센다', (j->>'advisory_cycles')::int, 1) from d;

\echo ''
\echo '── 마: 같은 시각에 장치 둘 ──────────────────────────────'
create temp table e as select field_monthly_report('10000000-0000-0000-0000-000000000005', '2026-11-01', :now) as j;
select chk('판단 건수는 장치별로', (j->>'cycles')::int, 2) from e;
select chk('유효 제어명령도 장치별로', (j->>'executed')::int, 4) from e;
select chk('시간 칸은 하나', (j->>'hours_with_data')::int, 1) from e;
select chk('장치 수 2', (j->>'devices')::int, 2) from e;

\echo ''
\echo '── 재실행·권한 ──────────────────────────────────────────'
select chk('authenticated 가 부를 수 있다',
           has_function_privilege('authenticated', 'field_monthly_report(uuid, date, timestamptz)', 'execute'), true);
select chk('SECURITY INVOKER 다(RLS 가 그대로 걸린다)',
           (select prosecdef from pg_proc where proname = 'field_monthly_report'), false);

-- RLS: 소유자 정책(field_risk.sql 과 같은 모양)을 걸고, 주인이 아닌 사람으로 부르면 0건이어야 한다.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
grant select on field_risk_judgements, tanks, farms to authenticated;
alter table field_risk_judgements enable row level security;
create policy "frj_select_owner" on field_risk_judgements for select
  using (tank_id in (select t.id from tanks t join farms f on f.id = t.farm_id where f.user_id = auth.uid()));

set role authenticated;
select set_config('test.uid', 'a0000000-0000-0000-0000-000000000001', false) \g /dev/null
select chk('주인은 자기 판단을 본다', (field_monthly_report(:A, '2026-11-01', :now)->>'cycles')::int, 6);
select set_config('test.uid', 'b0000000-0000-0000-0000-000000000002', false) \g /dev/null
select chk('남은 0건으로 나온다(RLS)', (field_monthly_report(:A, '2026-11-01', :now)->>'cycles')::int, 0);
reset role;
