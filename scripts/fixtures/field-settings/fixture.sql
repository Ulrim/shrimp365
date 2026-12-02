-- 화면 설정 점검용 모형. Supabase 에 있는 역할 셋과 auth.uid(), 그리고 정책이 조인하는
-- farms · tanks · farm_viewers 의 최소 모양.
create role anon;
create role authenticated;
create role service_role bypassrls;

create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;

create table farms (id uuid primary key, user_id uuid not null, name text not null);
create table tanks (id uuid primary key, farm_id uuid not null references farms(id) on delete cascade, name text not null);
create table farm_viewers (farm_id uuid not null references farms(id) on delete cascade, user_id uuid not null);

-- 주인 a…1 의 농장에 베드 둘, 남 c…3 의 농장에 베드 하나. b…2 는 주인 농장의 열람자.
insert into farms values
  ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '주인 농장'),
  ('f0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003', '남의 농장');
insert into tanks values
  ('10000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', '노지 1'),
  ('10000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000001', '노지 2'),
  ('10000000-0000-0000-0000-000000000009', 'f0000000-0000-0000-0000-000000000002', '남의 노지');
insert into farm_viewers values ('f0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002');

-- Supabase 는 public 스키마의 테이블·함수를 세 역할에 기본으로 열어 준다. 그 상태를 흉내 내야
-- 마이그레이션의 REVOKE 가 실제로 막는지 볼 수 있다.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
grant select on farms, tanks, farm_viewers to anon, authenticated, service_role;
