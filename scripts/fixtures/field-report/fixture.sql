-- 월간 리포트 점검용 자료 — 답을 **미리 아는** 판단들.
-- 실제 스키마의 최소 모형이다. field_risk_judgements 는 supabase/migrations/field_risk.sql 과
-- 같은 칸·같은 제약(유니크 포함)으로 두되 RLS 는 뺐다(RLS 는 checks.sql 끝에서 따로 본다).
create role authenticated;

create table farms (id uuid primary key, user_id uuid, name text not null);
create table tanks (id uuid primary key, farm_id uuid not null references farms(id) on delete cascade, name text not null);
create table sensor_devices (id uuid primary key);

create table field_risk_judgements (
  id             uuid primary key default gen_random_uuid(),
  tank_id        uuid not null references tanks(id) on delete cascade,
  device_id      uuid references sensor_devices(id) on delete set null,
  ts             timestamptz not null,
  risk           text not null check (risk in ('heat_dry','rain_wet','disease','frost','compound')),
  horizon_h      smallint not null check (horizon_h in (1,3)),
  level          smallint not null check (level between 0 and 3),
  level_name     text,
  confidence     double precision,
  model_version  text,
  expected_onset timestamptz,
  evidence       jsonb not null default '[]',
  actions        jsonb not null default '[]',
  environment    jsonb not null default '{}',
  created_at     timestamptz not null default now(),
  unique (device_id, ts, risk, horizon_h)
);

insert into farms values ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '시험 농장');
insert into tanks values
  ('10000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', '가 — 11월 판단 4시각'),
  ('10000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000001', '나 — 판단 없음'),
  ('10000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000001', '다 — mode 전부 있음'),
  ('10000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-000000000001', '라 — mode 섞임'),
  ('10000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-000000000001', '마 — 장치 둘');
insert into sensor_devices values ('d0000000-0000-0000-0000-000000000001'), ('d0000000-0000-0000-0000-000000000002');

-- 한 판단 시각 = 위험 5종 × 전망 2개 = 10행, 모두 같은 actions 를 갖는다(업로더가 그렇게 보낸다).
-- 한 위험(p_risk)만 등급·신뢰도를 주고 나머지 4종은 정상(0)으로 채운다.
create or replace function put_cycle(
  p_tank uuid, p_device uuid, p_ts timestamptz,
  p_risk text, p_level_h1 int, p_level_h3 int, p_conf double precision,
  p_actions jsonb, p_mode text default null
) returns void language sql as $$
  insert into field_risk_judgements (tank_id, device_id, ts, risk, horizon_h, level, confidence, actions)
  select p_tank, p_device, p_ts, k.risk, h.h,
         case when k.risk = p_risk then (case h.h when 1 then p_level_h1 else p_level_h3 end) else 0 end,
         case when k.risk = p_risk then p_conf else 0.95 end,
         p_actions
  from unnest(array['heat_dry','rain_wet','disease','frost','compound']) as k(risk)
  cross join (values (1), (3)) as h(h);
$$;

-- 조치 묶음: 실행 2 · 거부 1 · 권고 1.
create or replace function acts_2e_1r_1a() returns jsonb language sql immutable as $$
  select '[
    {"device":"야간피복","command":"야간 피복 전개","layer":2,"executed":true, "rejected_by":null,"advisory":false},
    {"device":"알림","command":"서리 경보","layer":2,"executed":true, "rejected_by":null,"advisory":false},
    {"device":"관수","command":"관수 준비·실행","layer":2,"executed":false,"rejected_by":"L1 강우 규칙","advisory":false},
    {"device":"차광","command":"차광 한정 전개","layer":2,"executed":false,"rejected_by":null,"advisory":true}
  ]'::jsonb
$$;

-- ── 가: 2026년 11월 ──────────────────────────────────────────────────────────
-- 경계 밖 둘(세면 안 된다): 10/31 23:00 KST, 12/1 00:00 KST.
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-10-31 23:00+09', 'frost', 2, 2, 0.90, acts_2e_1r_1a());
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-12-01 00:00+09', 'frost', 2, 2, 0.90, acts_2e_1r_1a());
-- 경계 안 넷:
--  ① 11/1 00:00 KST (= 10/31 15:00 UTC — UTC 로 자르면 10월로 샌다) frost 3시간 경계(2), 신뢰도 0.90, 조치 2실행·1거부·1권고
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-01 00:00+09', 'frost', 1, 2, 0.90, acts_2e_1r_1a());
--  ② 11/10 05:00 KST frost 3시간 주의(1), 신뢰도 0.60(→ 산출 권고), 조치 없음
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-10 05:00+09', 'frost', 1, 1, 0.60, '[]');
--  ③ 11/10 06:00 KST disease **1시간 전망만** 경계(2), 3시간은 정상 — 위험등급 발생에 안 들어간다.
--     1시간 전망의 신뢰도가 0.50 이어도 산출 권고가 아니다(3시간 전망만 본다).
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-10 06:00+09', 'disease', 2, 0, 0.50, '[]');
--  ④ 11/30 23:00 KST 전부 정상, 실행 1(알림만) — 판단 건수·가동률에는 들어간다.
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-30 23:00+09', 'frost', 0, 0, 0.99,
                 '[{"device":"알림","command":"정상","executed":true,"rejected_by":null,"advisory":false}]');
-- 같은 시간 칸의 정시가 아닌 판단(11/10 05:30) — 판단 건수는 +1, 시간 칸 수는 그대로.
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-10 05:30+09', 'frost', 0, 0, 0.99, '[]');
-- actions 가 배열이 아닌 깨진 행 — 집계가 죽지 않아야 한다. 신뢰도 정확히 0.70 은 산출 권고가 아니다.
select put_cycle('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-20 12:00+09', 'heat_dry', 1, 1, 0.70, '{"oops":true}');

-- ── 다: mode 가 전부 있다 — 신뢰도가 낮아도 mode 를 따른다 ────────────────────
select put_cycle('10000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-05 01:00+09', 'frost', 1, 1, 0.50, '[]');   -- 신뢰도 낮음, mode 자동
select put_cycle('10000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-05 02:00+09', 'frost', 1, 1, 0.99, '[]');   -- 신뢰도 높음, mode 권고
select put_cycle('10000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-05 03:00+09', 'frost', 1, 1, 0.50, '[]');   -- 신뢰도 낮음, mode 안전정지

-- ── 라: mode 섞임 ────────────────────────────────────────────────────────────
select put_cycle('10000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-06 01:00+09', 'frost', 1, 1, 0.50, '[]');   -- mode 없음 → 산출 권고
select put_cycle('10000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-06 02:00+09', 'frost', 1, 1, 0.50, '[]');   -- mode 자동

-- ── 마: 같은 시각에 장치 둘 ──────────────────────────────────────────────────
select put_cycle('10000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000001',
                 '2026-11-07 01:00+09', 'frost', 1, 1, 0.90, acts_2e_1r_1a());
select put_cycle('10000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000002',
                 '2026-11-07 01:00+09', 'frost', 1, 1, 0.90, acts_2e_1r_1a());
