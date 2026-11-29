-- ---------------------------------------------------------------------------
-- 공침반응기 모니터링 — 반응기 · 레시피 · 배치 · 측정값 · 알람 · 장비 키.
--
-- ── 무엇인가 ─────────────────────────────────────────────────────────────────
-- 전구체 공침반응기의 pH · 온도 · 교반 · 원료 투입량을 장비에서 받아 저장하고,
-- 레시피(목표 범위)를 벗어나면 알람을 남기며, 배치마다 운전 기록을 묶는다.
-- 화면은 /reactor, API 는 /api/reactor.
--
-- ── 조직·사용자는 MRV 것을 그대로 쓴다 ───────────────────────────────────────
-- `mrv_organizations` · `mrv_users` 는 이름만 mrv_ 일 뿐 "조직과 그 구성원(초대)"
-- 이라는 일반적인 장부다. 같은 장부를 하나 더 만들면 초대·연계·권한 코드가 두 벌이
-- 되고 한쪽만 고쳐지는 날이 온다. 그래서 이 구역의 모든 표는 org_id 로 그 장부에
-- 묶이고, 변경 기록도 `mrv_audit_logs` 에 남긴다(entity 는 rx_ 로 시작).
-- ★ 그러므로 `mrv_platform.sql` 이 먼저 실행되어 있어야 한다.
--
-- 사용 조직을 여는 법(예시 — 값은 바꿔서 실행):
--   insert into public.mrv_organizations (id, name) values ('org-amp', '유한회사 에이엠피');
--   insert into public.mrv_users (id, org_id, email, role)
--     values ('user-amp-owner', 'org-amp', '로그인에 쓰는 이메일', 'owner');
--   insert into public.rx_reactors (id, org_id, name, volume_l)
--     values ('rx-amp-r01', 'org-amp', 'R-01', 5);
--
-- ── 측정값은 넓은 표 한 장 ───────────────────────────────────────────────────
-- 한 시각에 pH·온도·교반·투입량 3종이 함께 온다. 값마다 행을 나누면 1초 주기에서
-- 행 수가 6배가 되고 화면은 매번 다시 엮어야 한다. 값이 없는 칸은 null 로 둔다 —
-- 0 으로 채우면 "측정 안 됨" 과 "0" 을 구분할 수 없다.
--
-- 멱등이다. 여러 번 실행해도 안전하다.
-- ---------------------------------------------------------------------------

create table if not exists public.rx_reactors (
  id          text primary key,
  org_id      text not null references public.mrv_organizations(id) on delete cascade,
  name        text not null,
  volume_l    double precision,
  note        text,
  created_at  timestamptz not null default now(),
  constraint ux_rx_reactors_org_name unique (org_id, name)
);
create index if not exists ix_rx_reactors_org_id on public.rx_reactors (org_id);

-- 레시피. 내용은 버전 표에만 있고, 여기에는 "지금 몇 번 버전인가" 만 둔다.
create table if not exists public.rx_recipes (
  id               text primary key,
  org_id           text not null references public.mrv_organizations(id) on delete cascade,
  name             text not null,
  current_version  integer not null default 1,
  archived         boolean not null default false,
  created_at       timestamptz not null default now(),
  constraint ux_rx_recipes_org_name unique (org_id, name)
);
create index if not exists ix_rx_recipes_org_id on public.rx_recipes (org_id);

-- 레시피 버전. 추가만 한다(고치지 않는다) — 지난 배치가 어떤 조건으로 돌았는지가 바뀌면 안 된다.
create table if not exists public.rx_recipe_versions (
  id           text primary key,
  org_id       text not null references public.mrv_organizations(id) on delete cascade,
  recipe_id    text not null references public.rx_recipes(id) on delete cascade,
  version      integer not null,
  params_json  jsonb not null,
  rationale    text not null,
  created_by   text references public.mrv_users(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint ux_rx_recipe_versions_recipe_version unique (recipe_id, version)
);
create index if not exists ix_rx_recipe_versions_org_id on public.rx_recipe_versions (org_id);

-- 배치. 시작할 때의 레시피 내용을 params_json 에 **복사해 둔다** — 레시피가 나중에
-- 바뀌어도 이 배치의 판정 기준은 그대로다. 끝나면 집계를 stats_json 에 굳힌다.
create table if not exists public.rx_batches (
  id              text primary key,
  org_id          text not null references public.mrv_organizations(id) on delete cascade,
  reactor_id      text not null references public.rx_reactors(id) on delete cascade,
  batch_no        text not null,
  recipe_id       text references public.rx_recipes(id) on delete set null,
  recipe_name     text not null,
  recipe_version  integer not null,
  params_json     jsonb not null,
  status          text not null default 'running',
  verdict         text,
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  started_by      text references public.mrv_users(id) on delete set null,
  ended_by        text references public.mrv_users(id) on delete set null,
  stats_json      jsonb,
  note            text,
  constraint ck_rx_batches_status check (status in ('running', 'completed', 'aborted')),
  constraint ck_rx_batches_verdict check (verdict is null or verdict in ('pass', 'conditional', 'discard')),
  constraint ck_rx_batches_ended check ((status = 'running') = (ended_at is null)),
  constraint ux_rx_batches_org_batch_no unique (org_id, batch_no)
);
create index if not exists ix_rx_batches_org_started on public.rx_batches (org_id, started_at desc);
-- 한 반응기에서 동시에 도는 배치는 하나뿐이다.
create unique index if not exists ux_rx_batches_one_running
  on public.rx_batches (reactor_id) where status = 'running';

create table if not exists public.rx_readings (
  "time"      timestamptz not null,
  reactor_id  text not null references public.rx_reactors(id) on delete cascade,
  org_id      text not null references public.mrv_organizations(id) on delete cascade,
  batch_id    text references public.rx_batches(id) on delete set null,
  ph          double precision,
  temp_c      double precision,
  rpm         double precision,
  feed_metal  double precision,   -- mL/min
  feed_naoh   double precision,   -- mL/min
  feed_nh3    double precision,   -- mL/min
  primary key ("time", reactor_id)
);
create index if not exists ix_rx_readings_org_id on public.rx_readings (org_id);
create index if not exists ix_rx_readings_batch_time on public.rx_readings (batch_id, "time");
create index if not exists ix_rx_readings_time_brin on public.rx_readings using brin ("time");

create table if not exists public.rx_alarms (
  id              text primary key,
  org_id          text not null references public.mrv_organizations(id) on delete cascade,
  reactor_id      text not null references public.rx_reactors(id) on delete cascade,
  batch_id        text references public.rx_batches(id) on delete cascade,
  kind            text not null,
  severity        text not null,
  occurred_at     timestamptz not null,
  detected_value  double precision,
  limit_value     double precision,
  message         text not null,
  action          text,
  resolved_at     timestamptz,
  acked_by        text references public.mrv_users(id) on delete set null,
  acked_at        timestamptz,
  created_at      timestamptz not null default now(),
  constraint ck_rx_alarms_severity check (severity in ('info', 'warn', 'crit'))
);
create index if not exists ix_rx_alarms_org_occurred on public.rx_alarms (org_id, occurred_at desc);
create index if not exists ix_rx_alarms_batch on public.rx_alarms (batch_id);
-- 같은 배치에서 같은 종류의 알람은 풀리기 전까지 하나만 열려 있다(수신마다 새로 쌓이지 않게).
create unique index if not exists ux_rx_alarms_open_kind
  on public.rx_alarms (batch_id, kind) where resolved_at is null;

-- 장비 키. 원문은 저장하지 않는다(sha256 해시만).
-- 수질 센서 키 · MRV 키와 **표를 따로 둔다** — 한 체계의 키가 다른 체계의 창구를 열면 안 된다.
create table if not exists public.rx_api_keys (
  id            text primary key,
  org_id        text not null references public.mrv_organizations(id) on delete cascade,
  reactor_id    text not null references public.rx_reactors(id) on delete cascade,
  key_hash      text not null unique,
  label         text,
  revoked       boolean not null default false,
  last_used_at  timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists ix_rx_api_keys_org_id on public.rx_api_keys (org_id);

-- 장비 페어링(6자리 코드). 구조와 이유는 mrv_device_pairing.sql 과 같다.
create table if not exists public.rx_device_pairings (
  id              text primary key,
  code            text not null check (code ~ '^[0-9]{6}$'),
  pairing_secret  text not null unique,
  serial          text,
  firmware        text,
  org_id          text references public.mrv_organizations(id) on delete cascade,
  reactor_id      text references public.rx_reactors(id) on delete cascade,
  api_key_id      text references public.rx_api_keys(id) on delete cascade,
  claimed_by      text references public.mrv_users(id) on delete set null,
  claimed_at      timestamptz,
  issued_key      text,
  expires_at      timestamptz not null default (now() + interval '15 minutes'),
  created_at      timestamptz not null default now()
);
create unique index if not exists ux_rx_device_pairings_active_code
  on public.rx_device_pairings (code) where claimed_at is null;

create or replace function public.purge_expired_rx_device_pairings()
returns void language sql security definer set search_path = public
as $$
  delete from public.rx_device_pairings where claimed_at is null and expires_at < now();
$$;

-- 조직별 설정. 지금은 KPI 비교 기준(도입 전 실적) 하나다.
create table if not exists public.rx_settings (
  org_id         text primary key references public.mrv_organizations(id) on delete cascade,
  baseline_json  jsonb,
  updated_by     text references public.mrv_users(id) on delete set null,
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 집계 함수 (security invoker — 호출자의 권한·RLS 를 그대로 따른다)
-- ---------------------------------------------------------------------------

-- 그래프용 내려 뽑기. 1초 값을 그대로 보내면 6시간에 21,600점이다.
create or replace function public.rx_aggregate_readings(
  p_reactor_id text, p_from timestamptz, p_to timestamptz, p_bucket_s integer
) returns table (
  bucket timestamptz, ph double precision, ph_min double precision, ph_max double precision,
  temp_c double precision, rpm double precision,
  feed_metal double precision, feed_naoh double precision, feed_nh3 double precision, n bigint
) language sql stable security invoker set search_path = public
as $$
  select date_bin(make_interval(secs => greatest(p_bucket_s, 1)), "time", timestamptz '2000-01-01') as bucket,
         avg(ph), min(ph), max(ph), avg(temp_c), avg(rpm),
         avg(feed_metal), avg(feed_naoh), avg(feed_nh3), count(*)
    from public.rx_readings
   where reactor_id = p_reactor_id and "time" >= p_from and "time" < p_to
   group by 1 order by 1;
$$;

-- 배치 한 건의 집계. 범위 밖 표본 수는 넘겨받은 한계로 센다(한계는 배치의 params_json 에서 온다).
create or replace function public.rx_batch_stats(
  p_batch_id text, p_ph_lo double precision, p_ph_hi double precision
) returns table (
  n bigint, first_time timestamptz, last_time timestamptz,
  ph_avg double precision, ph_min double precision, ph_max double precision, n_ph bigint, n_ph_out bigint,
  temp_avg double precision, temp_min double precision, temp_max double precision,
  rpm_avg double precision,
  feed_metal_avg double precision, feed_naoh_avg double precision, feed_nh3_avg double precision
) language sql stable security invoker set search_path = public
as $$
  select count(*), min("time"), max("time"),
         avg(ph), min(ph), max(ph), count(ph),
         count(*) filter (where ph is not null and (ph < p_ph_lo or ph > p_ph_hi)),
         avg(temp_c), min(temp_c), max(temp_c), avg(rpm),
         avg(feed_metal), avg(feed_naoh), avg(feed_nh3)
    from public.rx_readings where batch_id = p_batch_id;
$$;

-- ---------------------------------------------------------------------------
-- RLS — 서버는 service-role 로 붙어 org_id 를 직접 거르지만, 다른 경로로 DB 에 닿았을
-- 때의 2차 방어선으로 남긴다(MRV 와 같은 규율).
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  org_scoped text[] := array['rx_reactors','rx_recipes','rx_recipe_versions','rx_batches',
                             'rx_readings','rx_alarms','rx_api_keys','rx_settings'];
begin
  foreach t in array org_scoped loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('drop policy if exists org_isolation_%s on public.%I', t, t);
    execute format('create policy org_isolation_%s on public.%I '
      'using (org_id in (select public.mrv_current_org_ids())) '
      'with check (org_id in (select public.mrv_current_org_ids()))', t, t);
  end loop;
end $$;

-- 페어링 표는 서버만 만진다. 정책 없이 RLS 만 켜고 권한을 거둔다.
alter table public.rx_device_pairings enable row level security;
revoke all on public.rx_device_pairings from anon, authenticated;
revoke all on public.rx_api_keys from anon;
