-- ============================================================
-- Shrimp365 통합 마이그레이션 (필수 스키마)
--
-- ⚠ 이 파일은 supabase/build-combined.sh 가 자동 생성합니다.
--   직접 고치지 마세요. 원본은 migrations/ 의 개별 파일입니다.
--
-- Supabase SQL Editor 에 전체를 붙여넣고 한 번 실행하세요.
-- 모두 재실행 안전(멱등)이라 이미 실행한 것이 섞여 있어도 됩니다.
-- 순서: 카드뉴스 → 게시판 → 센서 → 좌표 → 관제센터 → 농업 모드 → 환경·기상 → 전력 회로 → 웹푸시
-- ============================================================


-- ==================== card_news.sql ====================
-- ============================================================
-- 카드뉴스 (card news) — 공개 콘텐츠 아카이브
--
-- 목적: SNS용 카드뉴스를 자사 웹사이트에도 게시해 검색 유입을 만든다.
--       비로그인 방문자·검색 크롤러가 전문을 읽을 수 있어야 하므로
--       anon SELECT를 허용하고, 쓰기는 service_role(관리자 API)만 가능하다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

-- 1. 테이블 ---------------------------------------------------
create table if not exists public.card_news (
  id           uuid primary key default gen_random_uuid(),
  -- URL 슬러그. 검색엔진에 노출되는 주소가 되므로 소문자·하이픈만 사용.
  slug         text not null,
  -- 언어. 같은 주제를 언어별로 따로 등록한다(각각 독립 URL).
  locale       text not null default 'ko' check (locale in ('ko','en','vi','id')),
  title        text not null,
  summary      text not null default '',
  -- 본문(카드 밖 설명글). 줄바꿈 유지 텍스트.
  body         text not null default '',
  -- 카드 이미지 URL 배열. 순서가 곧 카드 순서(1장 → N장).
  images       text[] not null default '{}',
  -- 대표 이미지(OG/썸네일). 비우면 images[1]을 사용.
  cover_url    text,
  tags         text[] not null default '{}',
  published    boolean not null default true,
  published_at timestamptz not null default now(),
  view_count   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- 슬러그는 언어별로 유일 (같은 슬러그를 ko/en/vi/id로 각각 등록 가능)
create unique index if not exists card_news_slug_locale_key
  on public.card_news (slug, locale);

create index if not exists card_news_published_idx
  on public.card_news (locale, published, published_at desc);

create index if not exists card_news_tags_idx
  on public.card_news using gin (tags);

-- 2. RLS ------------------------------------------------------
alter table public.card_news enable row level security;

-- 읽기: 게시된 글은 누구나(비로그인 포함) 조회 가능 → SEO 색인용
drop policy if exists "card_news public read" on public.card_news;
create policy "card_news public read"
  on public.card_news for select
  to anon, authenticated
  using (published = true);

-- 쓰기 정책은 만들지 않는다.
-- RLS가 켜져 있고 정책이 없으면 anon/authenticated의 insert/update/delete는 모두 거부된다.
-- 등록·수정은 service_role 키를 쓰는 /api/cardnews (관리자 전용)에서만 수행한다.
revoke insert, update, delete on public.card_news from anon, authenticated;

-- 3. 조회수 증가 함수 -----------------------------------------
-- SECURITY DEFINER + search_path 고정 (권한 상승 경로 차단)
create or replace function public.increment_card_news_view(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.card_news set view_count = view_count + 1 where id = p_id and published = true;
$$;

grant execute on function public.increment_card_news_view(uuid) to anon, authenticated;

-- 4. Storage 버킷 ---------------------------------------------
-- 카드 이미지 저장소. 공개 읽기(이미지가 검색결과/SNS 미리보기에 떠야 함).
insert into storage.buckets (id, name, public)
values ('card-news', 'card-news', true)
on conflict (id) do update set public = true;

drop policy if exists "card-news public read" on storage.objects;
create policy "card-news public read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'card-news');

-- 업로드는 로그인 사용자만 가능하되, 실제 등록(insert into card_news)은
-- 관리자 API에서만 되므로 일반 사용자가 파일만 올려도 사이트에는 노출되지 않는다.
drop policy if exists "card-news authenticated upload" on storage.objects;
create policy "card-news authenticated upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'card-news');

drop policy if exists "card-news owner delete" on storage.objects;
create policy "card-news owner delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'card-news' and owner = auth.uid());


-- ==================== card_news_likes.sql ====================
-- ============================================================
-- 카드뉴스 좋아요
--
-- 로그인 사용자당 글 하나에 한 번만 누를 수 있다(PK로 강제).
-- 카운트는 목록에서도 필요하므로 card_news.like_count에 트리거로 동기화한다
-- (매번 count(*)를 세면 목록 조회가 느려진다).
--
-- 실행 조건: card_news.sql 을 먼저 실행해야 한다.
-- ============================================================

-- 1. 카운트 컬럼 ----------------------------------------------
alter table public.card_news
  add column if not exists like_count integer not null default 0;

-- 2. 좋아요 테이블 --------------------------------------------
create table if not exists public.card_news_likes (
  card_news_id uuid not null references public.card_news(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (card_news_id, user_id)
);

create index if not exists card_news_likes_user_idx
  on public.card_news_likes (user_id);

-- 3. RLS ------------------------------------------------------
alter table public.card_news_likes enable row level security;

-- 읽기: 누구나(비로그인 포함). 내가 눌렀는지 판별하는 데도 쓰인다.
drop policy if exists "card_news_likes read" on public.card_news_likes;
create policy "card_news_likes read"
  on public.card_news_likes for select
  to anon, authenticated
  using (true);

-- 쓰기: 본인 행만. 남의 이름으로 누를 수 없다.
drop policy if exists "card_news_likes insert" on public.card_news_likes;
create policy "card_news_likes insert"
  on public.card_news_likes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "card_news_likes delete" on public.card_news_likes;
create policy "card_news_likes delete"
  on public.card_news_likes for delete
  to authenticated
  using (auth.uid() = user_id);

-- update는 의미가 없으므로 정책을 두지 않는다(= 거부).
revoke update on public.card_news_likes from anon, authenticated;

-- 4. 카운트 동기화 트리거 --------------------------------------
create or replace function public.sync_card_news_like_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.card_news
       set like_count = like_count + 1
     where id = new.card_news_id;
    return new;
  else
    update public.card_news
       set like_count = greatest(like_count - 1, 0)
     where id = old.card_news_id;
    return old;
  end if;
end;
$$;

drop trigger if exists card_news_like_count_trg on public.card_news_likes;
create trigger card_news_like_count_trg
  after insert or delete on public.card_news_likes
  for each row execute function public.sync_card_news_like_count();

-- 5. 기존 데이터 정합성 맞추기 ---------------------------------
-- (재실행하거나 수동으로 행을 지운 뒤에도 카운트가 맞도록)
update public.card_news c
   set like_count = coalesce(l.n, 0)
  from (select card_news_id, count(*) as n from public.card_news_likes group by 1) l
 where l.card_news_id = c.id;

update public.card_news
   set like_count = 0
 where id not in (select card_news_id from public.card_news_likes)
   and like_count <> 0;


-- ==================== board_locale.sql ====================
-- ============================================================
-- 게시판 언어 분리
--
-- 목적: 한국어 사용자에게는 한국어 글만, 영어 사용자에게는 영어 글만 보이게 한다.
--       작성자가 언어를 고르지 않아도 되도록, 글 저장 시 앱이 본문을 판별해
--       locale 값을 자동으로 채운다. 이 마이그레이션은 컬럼 추가 + 기존 글 백필.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

-- 1. 컬럼 추가 ------------------------------------------------
alter table public.board_posts
  add column if not exists locale text not null default 'ko';

alter table public.board_posts
  drop constraint if exists board_posts_locale_check;
alter table public.board_posts
  add constraint board_posts_locale_check check (locale in ('ko','en','vi','id'));

-- 목록 조회는 항상 (locale, 최신순)이므로 복합 인덱스로 대체
create index if not exists idx_board_posts_locale_created
  on public.board_posts (locale, created_at desc);

-- 2. 기존 글 백필 ---------------------------------------------
-- 문자 체계로 판별한다. 한글/베트남어 성조 문자는 확실한 신호이고,
-- 영어와 인도네시아어는 문자가 같으므로 인도네시아어 고빈도 단어로 구분한다.
update public.board_posts
set locale = case
  -- 한글 음절이 하나라도 있으면 한국어
  when (title || ' ' || content) ~ '[가-힣]' then 'ko'
  -- 베트남어 고유 문자(성조 포함)
  when (title || ' ' || content) ~* '[ăâđêôơưáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]' then 'vi'
  -- 인도네시아어 고빈도 기능어
  when (' ' || lower(title || ' ' || content) || ' ') ~ ' (yang|dan|untuk|tidak|dengan|adalah|saya|ini|itu|dari|akan|sudah|bisa|udang|tambak) ' then 'id'
  -- 라틴 문자만 있고 위 조건에 모두 해당하지 않으면 영어
  when (title || ' ' || content) ~ '[A-Za-z]' then 'en'
  else 'ko'
end;

-- 3. 참고 -----------------------------------------------------
-- RLS 정책은 그대로 둔다. 언어 필터링은 애플리케이션 질의(.eq('locale', …))에서
-- 수행한다 — 정책으로 막으면 사용자가 언어를 바꿨을 때 본인 글이 사라져 혼란스럽다.


-- ==================== board_post_likes.sql ====================
-- ============================================================
-- 게시판 좋아요
--
-- 카드뉴스 좋아요(card_news_likes.sql)와 동일한 구조.
-- 로그인 사용자당 글 하나에 한 번만 누를 수 있고, 카운트는 트리거로
-- board_posts.like_count에 동기화한다.
--
-- 실행 조건: community_board.sql 을 먼저 실행해야 한다.
-- ============================================================

-- 1. 카운트 컬럼 ----------------------------------------------
alter table public.board_posts
  add column if not exists like_count integer not null default 0;

-- 2. 좋아요 테이블 --------------------------------------------
create table if not exists public.board_post_likes (
  post_id    uuid not null references public.board_posts(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists board_post_likes_user_idx
  on public.board_post_likes (user_id);

-- 3. RLS ------------------------------------------------------
alter table public.board_post_likes enable row level security;

-- 읽기: 누구나(비로그인 포함). 게시판이 공개 열람이므로 좋아요 수도 공개된다.
drop policy if exists "board_post_likes read" on public.board_post_likes;
create policy "board_post_likes read"
  on public.board_post_likes for select
  to anon, authenticated
  using (true);

-- 쓰기: 본인 행만.
drop policy if exists "board_post_likes insert" on public.board_post_likes;
create policy "board_post_likes insert"
  on public.board_post_likes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "board_post_likes delete" on public.board_post_likes;
create policy "board_post_likes delete"
  on public.board_post_likes for delete
  to authenticated
  using (auth.uid() = user_id);

revoke update on public.board_post_likes from anon, authenticated;

-- 4. 카운트 동기화 트리거 --------------------------------------
create or replace function public.sync_board_post_like_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.board_posts
       set like_count = like_count + 1
     where id = new.post_id;
    return new;
  else
    update public.board_posts
       set like_count = greatest(like_count - 1, 0)
     where id = old.post_id;
    return old;
  end if;
end;
$$;

drop trigger if exists board_post_like_count_trg on public.board_post_likes;
create trigger board_post_like_count_trg
  after insert or delete on public.board_post_likes
  for each row execute function public.sync_board_post_like_count();

-- 5. 기존 데이터 정합성 맞추기 ---------------------------------
update public.board_posts p
   set like_count = coalesce(l.n, 0)
  from (select post_id, count(*) as n from public.board_post_likes group by 1) l
 where l.post_id = p.id;

update public.board_posts
   set like_count = 0
 where id not in (select post_id from public.board_post_likes)
   and like_count <> 0;


-- ==================== add_sensor_devices.sql ====================
-- ============================================================
-- Sensor Devices Table
-- Supabase SQL Editor에서 실행하세요
-- ============================================================

CREATE TABLE IF NOT EXISTS public.sensor_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id      UUID NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  device_type  TEXT NOT NULL DEFAULT 'multi'
                 CHECK (device_type IN ('multi','temperature','ph','do')),
  api_key      TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(24), 'hex'),
  active       BOOLEAN DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensor_devices_tank
  ON public.sensor_devices(tank_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sensor_devices_api_key
  ON public.sensor_devices(api_key);

ALTER TABLE public.sensor_devices ENABLE ROW LEVEL SECURITY;

-- 본인 수조의 기기만 조회·수정·삭제 가능
-- (재실행 안전 — 이미 있으면 지우고 다시 만든다)
DROP POLICY IF EXISTS "devices_all_own" ON public.sensor_devices;
CREATE POLICY "devices_all_own" ON public.sensor_devices FOR ALL
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

DO $$ BEGIN
  RAISE NOTICE 'sensor_devices table created successfully!';
END $$;


-- ==================== sensor_device_identity.sql ====================
-- ============================================================
-- 센서 기기 식별 정보
--
-- 라즈베리파이가 스스로를 알릴 수 있게 한다. API 키는 등록 직후 한 번만
-- 보여 주고 다시 확인할 수 없으므로, 화면에서 "이 카드가 어느 장비인지"를
-- 구분할 수단이 없었다. 라즈베리파이 CPU 시리얼(보드마다 고정)을 받아
-- 기기 카드에 표시한다.
--
-- 실행 조건: add_sensor_devices.sql 을 먼저 실행해야 한다.
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

alter table public.sensor_devices
  -- 라즈베리파이 CPU 시리얼 등 하드웨어 고정값. 기기를 눈으로 구분하는 용도.
  add column if not exists serial text,
  -- 장비에서 돌아가는 클라이언트 버전. 문제 생겼을 때 원인 추적용.
  add column if not exists firmware text,
  -- 마지막으로 수신한 원본 측정값 전체(JSON).
  -- 수질 기록에 저장하지 않는 값(전도도·TDS·ORP 등)도 여기에는 남아
  -- 기기가 실제로 무엇을 보내고 있는지 화면에서 확인할 수 있다.
  add column if not exists last_payload jsonb;

-- 같은 보드를 두 번 등록하는 실수를 잡기 위한 인덱스(유일성은 강제하지 않는다.
-- 보드를 교체하고 기존 기기 항목을 재사용하는 경우가 있기 때문).
create index if not exists idx_sensor_devices_serial
  on public.sensor_devices (serial)
  where serial is not null;


-- ==================== sensor_pairing.sql ====================
-- ============================================================
-- 센서 기기 페어링 (코드로 연결)
--
-- 기존 방식은 화면에서 발급한 긴 API 키를 장비 설정 파일에 옮겨 적어야 했다.
-- 현장에서 이 작업이 가장 큰 걸림돌이라, TV·셋톱박스가 쓰는 방식으로 바꾼다.
--
--   1. 장비가 서버에 코드를 요청한다 → 6자리 코드를 화면에 띄운다
--   2. 농가가 로그인한 상태에서 코드를 입력하고 수조를 고른다
--   3. 장비가 폴링하다가 기기 키를 받아 저장한다
--
-- 이메일만으로 기기를 지정하지 않는 이유:
--   이메일은 공개 정보라 아무나 남의 계정으로 가짜 수질값을 밀어 넣을 수 있다.
--   수질 데이터는 알림과 판단의 근거이므로 "어디로 보낼지"와 "보내도 되는지"를
--   반드시 분리해야 한다. 승인은 로그인한 계정 주인만 할 수 있다.
--
-- 실행 조건: add_sensor_devices.sql, sensor_device_identity.sql 을 먼저 실행.
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

create table if not exists public.sensor_pairings (
  id             uuid primary key default gen_random_uuid(),

  -- 화면에 띄우는 6자리 숫자. 사람이 옮겨 적는 값이라 짧게 유지한다.
  code           text not null check (code ~ '^[0-9]{6}$'),

  -- 코드를 요청한 장비만 아는 값. 기기 키는 이 값을 제시해야 받을 수 있다.
  -- 코드만 알아낸 제3자가 키를 가로채지 못하게 한다.
  pairing_secret text not null,

  -- 장비가 자기소개로 보낸 값. 승인 화면에서 어느 기기인지 보여 준다.
  serial         text,
  firmware       text,

  -- 승인되면 채워진다.
  device_id      uuid references public.sensor_devices(id) on delete cascade,
  claimed_by     uuid references auth.users(id) on delete set null,
  claimed_at     timestamptz,

  -- 코드는 짧게 살아 있어야 한다. 오래 열어 두면 추측 공격의 여지가 커진다.
  expires_at     timestamptz not null default (now() + interval '15 minutes'),
  created_at     timestamptz not null default now()
);

-- 아직 승인되지 않은 코드는 서로 겹치면 안 된다.
-- 승인이 끝난 코드는 나중에 재사용해도 무방하다.
create unique index if not exists sensor_pairings_active_code
  on public.sensor_pairings (code)
  where claimed_at is null;

create index if not exists sensor_pairings_secret_idx
  on public.sensor_pairings (pairing_secret);

create index if not exists sensor_pairings_expires_idx
  on public.sensor_pairings (expires_at);

-- RLS: 이 테이블은 전적으로 서버(service_role)를 통해서만 다룬다.
-- 정책을 만들지 않으므로 anon·authenticated 는 아무것도 할 수 없다.
alter table public.sensor_pairings enable row level security;
revoke all on public.sensor_pairings from anon, authenticated;

-- 만료되고 승인도 안 된 코드를 정리한다.
-- 페어링 요청이 들어올 때 서버가 호출하므로 별도 스케줄러가 필요 없다.
create or replace function public.purge_expired_sensor_pairings()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.sensor_pairings
   where claimed_at is null
     and expires_at < now() - interval '1 hour';
$$;


-- ==================== sensor_agent_update.sql ====================
-- ============================================================
-- 센서 장비 원격 소프트웨어 업데이트
-- Supabase SQL Editor 에서 실행하세요.
--
-- 승인제입니다. 기기는 스스로 최신 버전을 받아가지 않고,
-- 계정 주인이 웹에서 "업데이트" 를 누른 기기만 다음 확인 때 받아 갑니다.
--
-- 꾸러미의 진짜 여부는 이 표가 아니라 **서명**이 보장합니다.
-- 이 표는 "어느 기기에 어느 버전을 허용했는가" 만 담습니다.
-- 그래서 이 DB 가 통째로 털려도 남의 장비에서 코드를 실행할 수는 없습니다.
-- ============================================================

ALTER TABLE public.sensor_devices
  -- 기기가 보고한 현재 버전
  ADD COLUMN IF NOT EXISTS agent_version     TEXT,
  ADD COLUMN IF NOT EXISTS agent_version_at  TIMESTAMPTZ,

  -- 주인이 승인한 목표 버전. NULL 이면 "업데이트하지 말 것".
  ADD COLUMN IF NOT EXISTS update_to         TEXT,
  ADD COLUMN IF NOT EXISTS update_requested_at TIMESTAMPTZ,

  -- 기기가 되보고하는 진행 상황
  ADD COLUMN IF NOT EXISTS update_status     TEXT,
  ADD COLUMN IF NOT EXISTS update_message    TEXT,
  ADD COLUMN IF NOT EXISTS update_status_at  TIMESTAMPTZ;

-- 버전 문자열은 기기가 내려받을 주소의 일부가 된다.
-- 형식을 DB 에서 한 번, 기기에서 한 번 더 막는다.
DO $$ BEGIN
  ALTER TABLE public.sensor_devices
    ADD CONSTRAINT sensor_devices_update_to_format
    CHECK (update_to IS NULL OR update_to ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.sensor_devices
    ADD CONSTRAINT sensor_devices_agent_version_format
    CHECK (agent_version IS NULL OR agent_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.sensor_devices
    ADD CONSTRAINT sensor_devices_update_status_valid
    CHECK (update_status IS NULL OR update_status IN
      ('requested','downloading','applied','failed','rolled_back'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 업데이트를 기다리는 기기만 훑을 때 쓴다.
CREATE INDEX IF NOT EXISTS idx_sensor_devices_update_pending
  ON public.sensor_devices(update_to)
  WHERE update_to IS NOT NULL;

DO $$ BEGIN
  RAISE NOTICE '원격 업데이트 컬럼이 추가되었습니다.';
END $$;


-- ==================== farm_coordinates.sql ====================
-- ============================================================
-- 양식장 좌표
-- Supabase SQL Editor 에서 실행하세요.
--
-- 지도 표시와 기상 연동(폭우·태풍 경보)에 쓰입니다.
-- 라즈베리파이에 GPS 를 달 필요는 없습니다 — 장비는 수조 옆에 고정되어
-- 움직이지 않으므로, 농장 좌표만 있으면 장비 위치도 정해집니다.
-- 오히려 GPS 는 창고 안에서 위성이 안 잡혀 측위가 되지 않습니다.
-- ============================================================

ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS latitude   DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude  DOUBLE PRECISION;

-- 좌표 범위를 벗어난 값이 들어오면 지도가 엉뚱한 곳을 가리키고
-- 기상 예보도 다른 지역 것을 끌어온다.
DO $$ BEGIN
  ALTER TABLE public.farms
    ADD CONSTRAINT farms_latitude_range
    CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.farms
    ADD CONSTRAINT farms_longitude_range
    CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 좌표가 있는 농장만 지도·기상에 태운다.
CREATE INDEX IF NOT EXISTS idx_farms_coords
  ON public.farms(latitude, longitude)
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

DO $$ BEGIN
  RAISE NOTICE '양식장 좌표 컬럼이 추가되었습니다.';
END $$;


-- ==================== control_center.sql ====================
-- ============================================================
-- 관제센터 권한
-- Supabase SQL Editor 에서 실행하세요.
--
-- 권한은 두 단계다.
--   · 총 관리자(admin)  — kjs100184@gmail.com 하나로 고정. 매니저를 선임·해임한다.
--   · 매니저(manager)   — 총 관리자가 선임. 관제센터를 볼 수 있지만 선임은 못 한다.
--
-- 판별은 전부 서버에서 한다. 화면의 역할 표시는 편의일 뿐이고,
-- 실제 데이터는 API 가 세션으로 역할을 확인한 뒤에만 내준다.
-- 자기 role 을 스스로 바꾸는 길은 security_hardening_profiles.sql 에서
-- 이미 막혀 있다(authenticated 는 name 컬럼만 UPDATE 가능).
-- ============================================================

-- 1) role 값을 다섯 가지로 제한한다.
--    지금까지 제약이 없어 어떤 문자열이든 들어갈 수 있었다.
--
--    CHECK 를 걸기 전에 기존 데이터를 먼저 정리한다. 허용값 밖의 role 이
--    하나라도 있으면 제약 추가가 통째로 실패하기 때문이다. NULL 이나
--    예상 밖 값은 기본값인 farmer(양식어가·최소 권한)로 되돌린다.
-- 예전에 컬럼 인라인으로 붙은 profiles_role_check 가 남아 있으면 farmer 를
-- 막으므로 함께 지운다(없어도 오류 안 남).
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_valid;

UPDATE public.profiles
SET role = 'farmer'
WHERE role IS NULL OR role NOT IN ('admin', 'manager', 'operator', 'viewer', 'farmer');

DO $$ BEGIN
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_role_valid
    CHECK (role IN ('admin', 'manager', 'operator', 'viewer', 'farmer'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CHECK 는 role IS NULL 을 통과시킨다. 신규 행이 role 없이 들어오는 것을 막고
-- 기본값을 farmer(양식어가·최소 권한)로 고정한다.
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'farmer';
DO $$ BEGIN
  ALTER TABLE public.profiles ALTER COLUMN role SET NOT NULL;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'role 을 NOT NULL 로 바꾸지 못했습니다(%). 기존 NULL 이 남아 있는지 확인하세요.', SQLERRM;
END $$;

-- 2) 총 관리자 지정.
--    이메일로 계정을 찾아 role 을 admin 으로 올린다. 아직 가입 전이면
--    아무 일도 하지 않으므로, 가입 후 이 파일을 다시 실행하면 된다.
UPDATE public.profiles
SET role = 'admin'
WHERE id = (SELECT id FROM auth.users WHERE email = 'kjs100184@gmail.com')
  AND role IS DISTINCT FROM 'admin';

DO $$
DECLARE
  found int;
BEGIN
  SELECT count(*) INTO found FROM auth.users WHERE email = 'kjs100184@gmail.com';
  IF found = 0 THEN
    RAISE NOTICE '아직 kjs100184@gmail.com 계정이 없습니다. 가입 후 이 파일을 다시 실행하세요.';
  ELSE
    RAISE NOTICE '총 관리자가 지정되었습니다: kjs100184@gmail.com';
  END IF;
END $$;


-- ==================== agriculture_mode.sql ====================
-- 농업 모드(쪽파 스마트 수경재배) — 스키마 확장
--
-- 배경: 기존 Shrimp365 계정으로 수경재배(NFT 베드) 농가도 쓸 수 있게 한다.
--   1) farms.farm_type          — 농장 단위 유형. 기본 shrimp 라 기존 계정 무변화.
--   2) tanks 레시피 4칸          — 베드별 목표 EC/pH 와 허용 오차. NULL = 미설정.
--   3) 유량·차압 측정 칸         — 순환 유량(L/min), UV 살균기·필터 차압(kPa).
--   4) wq_series 재정의          — 반환 칸이 늘어 DROP 후 CREATE.
--
-- 단위 원칙: EC 는 µS/cm 로 저장한다(wq_conductivity.sql 원칙). mS/cm 표시는
-- 화면에서 나눈다. 사업 목표 ±0.1 dS/m = ±0.1 mS/cm = ±100 µS/cm.
--
-- 전부 재실행 안전(멱등)이다. Supabase SQL Editor 에서 실행한다(사람 몫).
-- 선행 권장: sensor_readings_device_id.sql, wq_conductivity.sql — 안 돌린 DB 를
-- 만나도 되도록 아래에서 해당 칸을 방어적으로 함께 만든다.

-- ── 1) 농장 유형 ─────────────────────────────────────────────
-- 기존 행은 DEFAULT 로 전부 shrimp (기존 계정 무변화)
ALTER TABLE public.farms
  ADD COLUMN IF NOT EXISTS farm_type TEXT NOT NULL DEFAULT 'shrimp';
DO $$ BEGIN
  ALTER TABLE public.farms ADD CONSTRAINT farms_farm_type_check
    CHECK (farm_type IN ('shrimp', 'agriculture'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2) 베드별 양액 레시피 ────────────────────────────────────
-- target_* 이 NULL 이면 레시피 미설정 — 알림을 만들지 않는다.
ALTER TABLE public.tanks
  ADD COLUMN IF NOT EXISTS target_ec    double precision,
  ADD COLUMN IF NOT EXISTS ec_tolerance double precision NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS target_ph    double precision,
  ADD COLUMN IF NOT EXISTS ph_tolerance double precision NOT NULL DEFAULT 0.5;

-- 값 범위 — wqr_conductivity_range 와 같은 패턴.
-- 목표 EC 는 측정 칸과 같은 상한(200,000 µS/cm), 폼은 0.1~10 mS/cm 로 더 좁게 받는다.
DO $$ BEGIN
  ALTER TABLE public.tanks ADD CONSTRAINT tanks_target_ec_range
    CHECK (target_ec IS NULL OR (target_ec > 0 AND target_ec <= 200000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.tanks ADD CONSTRAINT tanks_ec_tolerance_range
    CHECK (ec_tolerance > 0 AND ec_tolerance <= 10000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.tanks ADD CONSTRAINT tanks_target_ph_range
    CHECK (target_ph IS NULL OR (target_ph >= 0 AND target_ph <= 14));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.tanks ADD CONSTRAINT tanks_ph_tolerance_range
    CHECK (ph_tolerance > 0 AND ph_tolerance <= 7);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 3) 유량·차압 측정 칸 ─────────────────────────────────────
-- 선행 마이그레이션을 안 돌린 DB 방어 — 아래 wq_series 가 이 칸들을 참조한다.
ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS device_id UUID
    REFERENCES public.sensor_devices(id) ON DELETE SET NULL;
ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS conductivity double precision;

ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS flow_rate     double precision,
  ADD COLUMN IF NOT EXISTS diff_pressure double precision;

-- 값 범위 — 서버 수신 화이트리스트(route.ts VALID_RANGE)와 같은 값.
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings
    ADD CONSTRAINT wqr_flow_rate_range
    CHECK (flow_rate IS NULL OR (flow_rate >= 0 AND flow_rate <= 1000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings
    ADD CONSTRAINT wqr_diff_pressure_range
    CHECK (diff_pressure IS NULL OR (diff_pressure >= 0 AND diff_pressure <= 1000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 4) wq_series 재정의 ─────────────────────────────────────
-- 그래프용 구간 평균 함수(wq_conductivity.sql 갱신판)에 유량·차압을 더한다.
-- 돌려주는 칸이 늘었으므로 CREATE OR REPLACE 로는 안 된다(42P13).
-- 먼저 지우고 새로 만든다. 지운 잠깐 사이에는 웹이 폴백 경로(최신 1,000행)로
-- 그리므로 화면이 멈추지는 않는다.
DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(r.temperature)::float8, AVG(r.ph)::float8, AVG(r.do_level)::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(r.conductivity)::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 60))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신 (이걸 빼먹으면 웹이 새 칸을 못 본다)
NOTIFY pgrst, 'reload schema';


-- ==================== environment_readings.sql ====================
-- ============================================================
-- 환경·기상 측정 칸 — 스마트팜 장비가 수질 값과 같은 줄로 올린다
--
-- 장비(raspberry-pi/field_env.py)가 같은 파이의 노지 수집기 파일을 읽어
-- 지그비 온습도·토양수분과 기상센서(WS90) 값을 /api/sensors/data 로 함께 보낸다.
-- 따로 테이블을 두지 않고 water_quality_readings 에 칸을 더한 이유:
--   · 장비는 한 번에 한 줄을 보낸다. 줄을 둘로 나누면 재전송 큐·중복 처리를 두 벌 둬야 한다.
--   · 웹 그래프가 수질과 환경을 같은 시간축으로 겹쳐 볼 수 있다.
-- 안 재는 장비는 모두 null 이다(새우 장비 포함 — 화면·알림은 그대로).
--
-- 실행 전에도 장비는 멈추지 않는다 — 서버가 환경 칸만 빼고 수질 값을 저장한다.
-- 재실행 안전(멱등).
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS air_temp      double precision,  -- 기온(2m) 또는 초관부 온도(지상 10cm), °C
  ADD COLUMN IF NOT EXISTS humidity      double precision,  -- 상대습도, %
  ADD COLUMN IF NOT EXISTS soil_moisture double precision,  -- 토양 체적함수율, %
  ADD COLUMN IF NOT EXISTS soil_temp     double precision,  -- 지온, °C
  ADD COLUMN IF NOT EXISTS wind_speed    double precision,  -- 평균 풍속, m/s
  ADD COLUMN IF NOT EXISTS wind_gust     double precision,  -- 돌풍(WS90 은 28초 창 최댓값), m/s
  ADD COLUMN IF NOT EXISTS wind_dir      double precision,  -- 풍향, 도(0=북, 시계방향)
  ADD COLUMN IF NOT EXISTS rain_day      double precision,  -- 장비 현지 자정부터의 강수 누계, mm
  ADD COLUMN IF NOT EXISTS rain_rate     double precision,  -- 강우강도, mm/h
  ADD COLUMN IF NOT EXISTS solar         double precision,  -- 일사, W/m²
  ADD COLUMN IF NOT EXISTS uv_index      double precision,  -- 자외선 지수
  ADD COLUMN IF NOT EXISTS pressure      double precision;  -- 해면기압, hPa

-- 값 범위 — 서버 수신 화이트리스트(route.ts ENV_RANGE)와 같은 값.
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings ADD CONSTRAINT wqr_env_range CHECK (
        (air_temp      IS NULL OR air_temp      BETWEEN -50  AND 70)
    AND (humidity      IS NULL OR humidity      BETWEEN 0    AND 100)
    AND (soil_moisture IS NULL OR soil_moisture BETWEEN 0    AND 100)
    AND (soil_temp     IS NULL OR soil_temp     BETWEEN -30  AND 70)
    AND (wind_speed    IS NULL OR wind_speed    BETWEEN 0    AND 80)
    AND (wind_gust     IS NULL OR wind_gust     BETWEEN 0    AND 100)
    AND (wind_dir      IS NULL OR wind_dir      BETWEEN 0    AND 360)
    AND (rain_day      IS NULL OR rain_day      BETWEEN 0    AND 1000)
    AND (rain_rate     IS NULL OR rain_rate     BETWEEN 0    AND 500)
    AND (solar         IS NULL OR solar         BETWEEN 0    AND 2000)
    AND (uv_index      IS NULL OR uv_index      BETWEEN 0    AND 20)
    AND (pressure      IS NULL OR pressure      BETWEEN 800  AND 1100)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── wq_series 재정의 ─────────────────────────────────────────
-- 웹 그래프·대시보드는 원본 행이 아니라 이 구간 평균 함수로 읽는다(lib/db.ts
-- getWaterQuality). 환경 칸을 돌려주지 않으면 값이 저장돼도 웹 "환경·기상" 카드가
-- 영영 비어 보인다. agriculture_mode.sql 판에 환경 칸 12개를 더한다.
--   · 풍향은 각도라 산술평균이 틀린다(350°·10° → 180°). 단위벡터 평균으로 낸다.
--   · 오늘 강수(rain_day)는 자정에 0 으로 돌아가는 누계라 평균·최대가 아니라
--     구간의 마지막 값을 쓴다.
-- 돌려주는 칸이 늘었으므로 CREATE OR REPLACE 로는 안 된다(42P13). 지우고 새로 만든다.
DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  air_temp float8, humidity float8, soil_moisture float8, soil_temp float8,
  wind_speed float8, wind_gust float8, wind_dir float8,
  rain_day float8, rain_rate float8, solar float8, uv_index float8, pressure float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(r.temperature)::float8, AVG(r.ph)::float8, AVG(r.do_level)::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(r.conductivity)::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    AVG(r.air_temp)::float8, AVG(r.humidity)::float8,
    AVG(r.soil_moisture)::float8, AVG(r.soil_temp)::float8,
    AVG(r.wind_speed)::float8, AVG(r.wind_gust)::float8,
    CASE WHEN COUNT(r.wind_dir) = 0 THEN NULL ELSE
      (DEGREES(ATAN2(AVG(SIN(RADIANS(r.wind_dir))), AVG(COS(RADIANS(r.wind_dir))))) + 360)::numeric % 360
    END::float8,
    (ARRAY_AGG(r.rain_day ORDER BY r.recorded_at DESC) FILTER (WHERE r.rain_day IS NOT NULL))[1]::float8,
    AVG(r.rain_rate)::float8, AVG(r.solar)::float8, AVG(r.uv_index)::float8, AVG(r.pressure)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 60))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신 (이걸 빼먹으면 서버가 새 칸을 못 본다)
NOTIFY pgrst, 'reload schema';


-- ==================== power_readings.sql ====================
-- ============================================================
-- 분전반 전력 회로 기록 — 양식장(Shrimp365)·스마트팜(Farm365) 공통
--
-- 장비(raspberry-pi/field_env.py)가 Zigbee 계측 차단기·클램프 전력계 값을 회로마다
-- /api/sensors/data 의 power 배열로 올린다(5분마다, 차단기 과열 중에는 매 측정).
-- 회로 수가 농장마다 달라(현장에서 고른다 — 설계서 farm365-main-panel.md 4-1)
-- 수질 기록의 칸으로 두지 않고 회로 한 줄 = 한 행으로 둔다.
--
-- 쓰기는 서버(service_role)만 한다. 읽기는 농장 주인과 열람자(farm_viewers)만.
-- 실행 전에도 장비·수질 수신은 멈추지 않는다 — 서버가 전력 기록만 건너뛴다.
-- 재실행 안전(멱등).
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.power_readings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id          uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  device_id        uuid REFERENCES public.sensor_devices(id) ON DELETE SET NULL,
  circuit_id       text NOT NULL CHECK (circuit_id ~ '^[A-Za-z0-9_.-]{1,32}$'),
  circuit_type     text NOT NULL DEFAULT 'other' CHECK (circuit_type IN (
                     'main','aerator','circulation_pump','irrigation_pump','heater','ventilation',
                     'cooling','lighting','uv','dosing','feeder','other')),
  state            smallint CHECK (state IS NULL OR state IN (0, 1)),
  power_w          double precision CHECK (power_w IS NULL OR power_w BETWEEN 0 AND 100000),
  current_a        double precision CHECK (current_a IS NULL OR current_a BETWEEN 0 AND 1000),
  voltage_v        double precision CHECK (voltage_v IS NULL OR voltage_v BETWEEN 0 AND 500),
  energy_today_kwh double precision CHECK (energy_today_kwh IS NULL OR energy_today_kwh BETWEEN 0 AND 10000),
  device_temp      double precision CHECK (device_temp IS NULL OR device_temp BETWEEN -40 AND 150),
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- 웹 카드는 "베드의 최근 24시간" 을 읽는다.
CREATE INDEX IF NOT EXISTS power_readings_tank_time ON public.power_readings (tank_id, recorded_at DESC);

ALTER TABLE public.power_readings ENABLE ROW LEVEL SECURITY;

-- 주인: 자기 농장의 베드만 읽는다. 쓰기 정책은 두지 않는다(service_role 만 쓴다).
DROP POLICY IF EXISTS "pwr_select_owner" ON public.power_readings;
CREATE POLICY "pwr_select_owner" ON public.power_readings FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

-- 열람자(farm_viewers): 연결된 농장의 베드만. farm_viewers 가 없는 DB 에서도 오류 없이 지나간다.
DROP POLICY IF EXISTS "pwr_select_viewer" ON public.power_readings;
DO $$ BEGIN
  IF to_regclass('public.farm_viewers') IS NOT NULL THEN
    EXECUTE $p$
      CREATE POLICY "pwr_select_viewer" ON public.power_readings FOR SELECT
        USING (tank_id IN (
          SELECT t.id FROM public.tanks t
          JOIN public.farm_viewers v ON v.farm_id = t.farm_id
          WHERE v.user_id = auth.uid()
        ))
    $p$;
  END IF;
END $$;

GRANT SELECT ON public.power_readings TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== power_remote.sql ====================
-- ============================================================
-- 웹에서 전력 회로 켜고 끄기·예약 — 명령함과 장비 제어 상태
--
-- 웹은 장비에 직접 닿지 못한다(장비는 농장 공유기 뒤에 있다). 그래서
--   1) 웹이 명령을 power_commands 에 넣고(/api/power/command — 농장 주인만)
--   2) 장비가 15초마다 /api/sensors/power 로 가져가 실행한 뒤 결과를 돌려준다.
-- 장비는 같은 길로 회로 규칙·손 조작 상태(power_control.py snapshot)를
-- power_control_state 에 올린다 — 웹 카드가 이것으로 버튼과 예약을 그린다.
--
-- 안전 규칙은 장비가 지킨다: 인입 회로 제어 금지, 과열 중 켜기 금지,
-- 산소 부족 강제 켜기(산소공급기) — 웹에서 꺼도 산소가 낮으면 장비가 다시 켠다.
-- 2분 안에 장비가 가져가지 않은 명령은 버린다(늦게 도착한 '켜기' 가 엉뚱한 때 실행되지 않게).
--
-- 쓰기는 서버(service_role)만 한다. 읽기는 농장 주인과 열람자(farm_viewers)만.
-- 재실행 안전(멱등). 실행 전에는 웹 카드에 버튼이 나오지 않을 뿐 다른 기능은 그대로다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.power_control_state (
  device_id   uuid PRIMARY KEY REFERENCES public.sensor_devices(id) ON DELETE CASCADE,
  tank_id     uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  control     jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS power_control_state_tank ON public.power_control_state (tank_id);

CREATE TABLE IF NOT EXISTS public.power_commands (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   uuid NOT NULL REFERENCES public.sensor_devices(id) ON DELETE CASCADE,
  tank_id     uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  circuit_id  text NOT NULL CHECK (circuit_id ~ '^[A-Za-z0-9_.-]{1,32}$'),
  action      text NOT NULL CHECK (action IN ('set', 'auto', 'rule')),
  body        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'done', 'failed', 'expired')),
  result      text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  picked_at   timestamptz,
  done_at     timestamptz
);
CREATE INDEX IF NOT EXISTS power_commands_device_pending ON public.power_commands (device_id, created_at)
  WHERE status IN ('pending', 'sent');
CREATE INDEX IF NOT EXISTS power_commands_tank_time ON public.power_commands (tank_id, created_at DESC);

ALTER TABLE public.power_control_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.power_commands ENABLE ROW LEVEL SECURITY;

-- 주인: 자기 농장의 수조·베드만 읽는다. 쓰기 정책은 두지 않는다(service_role 만 쓴다).
DROP POLICY IF EXISTS "pcs_select_owner" ON public.power_control_state;
CREATE POLICY "pcs_select_owner" ON public.power_control_state FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));
DROP POLICY IF EXISTS "pcmd_select_owner" ON public.power_commands;
CREATE POLICY "pcmd_select_owner" ON public.power_commands FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

-- 열람자(farm_viewers): 상태만 본다(버튼은 서버가 주인에게만 허락한다).
DROP POLICY IF EXISTS "pcs_select_viewer" ON public.power_control_state;
DO $$ BEGIN
  IF to_regclass('public.farm_viewers') IS NOT NULL THEN
    EXECUTE $p$
      CREATE POLICY "pcs_select_viewer" ON public.power_control_state FOR SELECT
        USING (tank_id IN (
          SELECT t.id FROM public.tanks t
          JOIN public.farm_viewers v ON v.farm_id = t.farm_id
          WHERE v.user_id = auth.uid()
        ))
    $p$;
  END IF;
END $$;

GRANT SELECT ON public.power_control_state TO authenticated;
GRANT SELECT ON public.power_commands TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== irrigation_readings.sql ====================
-- ============================================================
-- 관수 밸브·유량계 기록 — 지그비 투야 스마트 워터밸브 + 유량계
--
-- 장비(raspberry-pi/field_env.py read_irrigation)가 밸브마다 열림·닫힘, 순간 유량(L/min),
-- 오늘 사용량(L)을 /api/sensors/data 의 irrigation 배열로 올린다(5분마다, 열고 닫힐 때 바로).
-- 켤 때만 흐르는 관수 라인이라 유량 0 은 고장이 아니다 — 수질의 유량(flow_rate, 0 이면 순환 멈춤
-- 경보) 칸에 넣지 않고 밸브 한 개 = 한 행으로 따로 둔다. 경보는 만들지 않는다.
--
-- 쓰기는 서버(service_role)만 한다. 읽기는 농장 주인과 열람자(farm_viewers)만.
-- 실행 전에도 장비·수질 수신은 멈추지 않는다 — 서버가 관수 기록만 건너뛴다. 재실행 안전(멱등).
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.irrigation_readings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id          uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  device_id        uuid REFERENCES public.sensor_devices(id) ON DELETE SET NULL,
  valve_id         text NOT NULL CHECK (valve_id ~ '^[A-Za-z0-9_.-]{1,32}$'),
  state            smallint CHECK (state IS NULL OR state IN (0, 1)),
  flow_lpm         double precision CHECK (flow_lpm IS NULL OR flow_lpm BETWEEN 0 AND 1000),
  volume_today_l   double precision CHECK (volume_today_l IS NULL OR volume_today_l BETWEEN 0 AND 1000000),
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS irrigation_readings_tank_time ON public.irrigation_readings (tank_id, recorded_at DESC);

ALTER TABLE public.irrigation_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "irr_select_owner" ON public.irrigation_readings;
CREATE POLICY "irr_select_owner" ON public.irrigation_readings FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "irr_select_viewer" ON public.irrigation_readings;
DO $$ BEGIN
  IF to_regclass('public.farm_viewers') IS NOT NULL THEN
    EXECUTE $p$
      CREATE POLICY "irr_select_viewer" ON public.irrigation_readings FOR SELECT
        USING (tank_id IN (
          SELECT t.id FROM public.tanks t
          JOIN public.farm_viewers v ON v.farm_id = t.farm_id
          WHERE v.user_id = auth.uid()
        ))
    $p$;
  END IF;
END $$;

GRANT SELECT ON public.irrigation_readings TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== env_sensors.sql ====================
-- ============================================================
-- 환경 센서별 값 — 같은 칸에 센서가 여러 대일 때 한 대 한 대의 값
--
-- 스마트팜 장비(raspberry-pi/field_env.py payload_each)는 기온·습도·토양수분 등 칸마다
-- 센서 평균을 수질 값과 같은 줄로 올린다(environment_readings.sql). 같은 칸에 센서가
-- 2대 이상이면 센서별 지금 값도 함께 올린다. 웹 "환경·기상" 카드는 평균을 보이고,
-- 칸을 누르면 이 값을 펼친다. 모양:
--   {"air_temp": [{"id": "TH-01", "v": 23.1}, {"id": "TH-02", "v": 24.0}], ...}
-- 서버(lib/env-params.ts parseEnvEach)가 칸 이름·센서 이름·값 범위를 검증한 뒤에만 쓴다.
--
-- 읽기 권한은 water_quality_readings 의 기존 정책을 그대로 따른다(새 정책 없음).
-- 실행 전에도 장비는 멈추지 않는다 — 서버가 이 칸만 빼고 저장한다.
-- 재실행 안전(멱등). environment_readings.sql 다음에 실행한다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS env_sensors jsonb;  -- 칸 → [{id, v}] (2대 이상인 칸만)

-- 모양과 크기 상한 — 칸 6개 × 16대면 넉넉히 4KB 안쪽이다.
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings ADD CONSTRAINT wqr_env_sensors_shape CHECK (
    env_sensors IS NULL
    OR (jsonb_typeof(env_sensors) = 'object' AND pg_column_size(env_sensors) <= 8192)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- API 스키마 캐시 갱신 (이걸 빼먹으면 서버가 새 칸을 못 본다)
NOTIFY pgrst, 'reload schema';


-- ==================== canopy_temp.sql ====================
-- ============================================================
-- 초관부 온도 칸 — 2m 기온(기상센서)과 지상 10cm 초관부 온도(지그비 온습도계)를 따로 둔다
--
-- environment_readings.sql 의 air_temp 는 "2m 기온, 없으면 초관부 온도" 한 칸이었다.
-- 기상센서와 초관부 센서를 함께 단 농장에서는 air_temp 가 2m 를 쓰므로 초관부 값이
-- 웹 어디에도 남지 않았다. 장비(raspberry-pi/field_env.py)는 둘 다 있을 때
-- canopy_temp 를 따로 올린다(1.9.4+). 둘 중 하나만 있으면 지금처럼 air_temp 한 칸이다.
--
-- 실행 전에도 장비는 멈추지 않는다 — 서버가 canopy_temp 칸만 빼고 저장한다.
-- environment_readings.sql 다음에 실행한다(wq_series 를 그 판 위에 다시 만든다). 재실행 안전.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS canopy_temp double precision;  -- 초관부 온도(지상 10cm), °C

-- 값 범위 — 서버 수신(lib/env-params.ts ENV_PARAMS)과 같은 값.
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings ADD CONSTRAINT wqr_canopy_range CHECK (
    canopy_temp IS NULL OR canopy_temp BETWEEN -50 AND 70
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── wq_series 재정의 ── environment_readings.sql 판에 canopy_temp 한 칸을 더한다.
DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  air_temp float8, humidity float8, soil_moisture float8, soil_temp float8,
  wind_speed float8, wind_gust float8, wind_dir float8,
  rain_day float8, rain_rate float8, solar float8, uv_index float8, pressure float8,
  canopy_temp float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(r.temperature)::float8, AVG(r.ph)::float8, AVG(r.do_level)::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(r.conductivity)::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    AVG(r.air_temp)::float8, AVG(r.humidity)::float8,
    AVG(r.soil_moisture)::float8, AVG(r.soil_temp)::float8,
    AVG(r.wind_speed)::float8, AVG(r.wind_gust)::float8,
    CASE WHEN COUNT(r.wind_dir) = 0 THEN NULL ELSE
      (DEGREES(ATAN2(AVG(SIN(RADIANS(r.wind_dir))), AVG(COS(RADIANS(r.wind_dir))))) + 360)::numeric % 360
    END::float8,
    (ARRAY_AGG(r.rain_day ORDER BY r.recorded_at DESC) FILTER (WHERE r.rain_day IS NOT NULL))[1]::float8,
    AVG(r.rain_rate)::float8, AVG(r.solar)::float8, AVG(r.uv_index)::float8, AVG(r.pressure)::float8,
    AVG(r.canopy_temp)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 60))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신 (이걸 빼먹으면 서버가 새 칸을 못 본다)
-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== wq_series_year.sql ====================
-- ============================================================
-- 그래프 기간을 1년까지 — wq_series 의 최대 기간 60일 → 366일
--
-- 웹 환경·기상 카드의 기간 단추(6시간·12시간·24시간·일주일·한 달·1년) 중 1년이
-- 60일에서 잘리지 않게 한다. 점 수는 그대로(p_max_points, 기본 240)라 기간이 길수록
-- 구간 평균의 칸이 넓어질 뿐 화면으로 오는 행 수는 같다.
--
-- canopy_temp.sql 다음에 실행한다(같은 함수를 그 판 위에 다시 만든다). 재실행 안전.
-- 실행 전에도 웹은 멈추지 않는다 — 1년을 고르면 60일까지만 보일 뿐이다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  air_temp float8, humidity float8, soil_moisture float8, soil_temp float8,
  wind_speed float8, wind_gust float8, wind_dir float8,
  rain_day float8, rain_rate float8, solar float8, uv_index float8, pressure float8,
  canopy_temp float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(r.temperature)::float8, AVG(r.ph)::float8, AVG(r.do_level)::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(r.conductivity)::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    AVG(r.air_temp)::float8, AVG(r.humidity)::float8,
    AVG(r.soil_moisture)::float8, AVG(r.soil_temp)::float8,
    AVG(r.wind_speed)::float8, AVG(r.wind_gust)::float8,
    CASE WHEN COUNT(r.wind_dir) = 0 THEN NULL ELSE
      (DEGREES(ATAN2(AVG(SIN(RADIANS(r.wind_dir))), AVG(COS(RADIANS(r.wind_dir))))) + 360)::numeric % 360
    END::float8,
    (ARRAY_AGG(r.rain_day ORDER BY r.recorded_at DESC) FILTER (WHERE r.rain_day IS NOT NULL))[1]::float8,
    AVG(r.rain_rate)::float8, AVG(r.solar)::float8, AVG(r.uv_index)::float8, AVG(r.pressure)::float8,
    AVG(r.canopy_temp)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 366))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== wq_series_nonzero.sql ====================
-- ============================================================
-- 그래프 평균에서 "미측정 0" 빼기 — wq_series 의 수온·pH·DO·전도도 평균
--
-- 이 저장소 규약상 수온·pH·DO·전도도의 0 은 "전극이 물 밖 / 못 읽음" 이다(서버 판정·화면 모두
-- 0 을 미측정으로 본다). 그런데 구간 평균(AVG)은 0 을 그대로 넣어, 일주일 그래프(42분 칸)에서
-- pH 가 30분 0·12분 6.0 이면 1.7 로 그려졌다. NULLIF(값, 0) 로 평균에서 뺀다.
--
-- wq_series_year.sql 다음에 실행한다(같은 함수를 그 판 위에 다시 만든다). 재실행 안전.
-- 실행 전에도 웹은 멈추지 않는다 — 평균이 예전처럼 계산될 뿐이다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  air_temp float8, humidity float8, soil_moisture float8, soil_temp float8,
  wind_speed float8, wind_gust float8, wind_dir float8,
  rain_day float8, rain_rate float8, solar float8, uv_index float8, pressure float8,
  canopy_temp float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(NULLIF(r.temperature, 0))::float8, AVG(NULLIF(r.ph, 0))::float8, AVG(NULLIF(r.do_level, 0))::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(NULLIF(r.conductivity, 0))::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    AVG(r.air_temp)::float8, AVG(r.humidity)::float8,
    AVG(r.soil_moisture)::float8, AVG(r.soil_temp)::float8,
    AVG(r.wind_speed)::float8, AVG(r.wind_gust)::float8,
    CASE WHEN COUNT(r.wind_dir) = 0 THEN NULL ELSE
      (DEGREES(ATAN2(AVG(SIN(RADIANS(r.wind_dir))), AVG(COS(RADIANS(r.wind_dir))))) + 360)::numeric % 360
    END::float8,
    (ARRAY_AGG(r.rain_day ORDER BY r.recorded_at DESC) FILTER (WHERE r.rain_day IS NOT NULL))[1]::float8,
    AVG(r.rain_rate)::float8, AVG(r.solar)::float8, AVG(r.uv_index)::float8, AVG(r.pressure)::float8,
    AVG(r.canopy_temp)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 366))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== ppfd.sql ====================
-- ============================================================
-- 광량(PPFD) 칸 — 실내·수직농장 베드의 광합성 유효광량, μmol/m²/s
--
-- 아라온실 연동(integrations/araon)이 단별 광량을 올리면서 생긴 칸이다. 일사(solar, W/m²)는
-- 햇빛 에너지이고 PPFD 는 광합성에 쓰이는 광자 수라 단위가 달라 한 칸에 섞지 않는다.
--
-- 실행 전에도 장비는 멈추지 않는다 — 서버가 ppfd 칸만 빼고 저장한다(lib/env-params.ts ENV_LATER_KEYS).
-- wq_series_nonzero.sql 다음에 실행한다(wq_series 를 그 판 위에 다시 만든다). 재실행 안전.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS ppfd double precision;  -- 광합성 유효광량, μmol/m²/s

-- 값 범위 — 서버 수신(lib/env-params.ts ENV_PARAMS)과 같은 값.
DO $$ BEGIN
  ALTER TABLE public.water_quality_readings ADD CONSTRAINT wqr_ppfd_range CHECK (
    ppfd IS NULL OR ppfd BETWEEN 0 AND 3000
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── wq_series 재정의 ── wq_series_nonzero.sql 판에 ppfd 한 칸을 더한다.
DROP FUNCTION IF EXISTS public.wq_series(uuid, int, uuid, int);

CREATE FUNCTION public.wq_series(
  p_tank uuid,
  p_hours int,
  p_device uuid DEFAULT NULL,
  p_max_points int DEFAULT 240
)
RETURNS TABLE (
  recorded_at timestamptz,
  device_id uuid,
  temperature float8, ph float8, do_level float8, salinity float8,
  ammonia float8, nitrite float8, nitrate float8, alkalinity float8, turbidity float8,
  conductivity float8,
  flow_rate float8,
  diff_pressure float8,
  air_temp float8, humidity float8, soil_moisture float8, soil_temp float8,
  wind_speed float8, wind_gust float8, wind_dir float8,
  rain_day float8, rain_rate float8, solar float8, uv_index float8, pressure float8,
  canopy_temp float8,
  ppfd float8,
  sample_count int
)
LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(60, CEIL(p_hours * 3600.0 / GREATEST(LEAST(p_max_points, 500), 50))::int) AS sec
  )
  SELECT
    to_timestamp(FLOOR(EXTRACT(epoch FROM r.recorded_at) / w.sec) * w.sec) AS recorded_at,
    r.device_id,
    AVG(NULLIF(r.temperature, 0))::float8, AVG(NULLIF(r.ph, 0))::float8, AVG(NULLIF(r.do_level, 0))::float8, AVG(r.salinity)::float8,
    AVG(r.ammonia)::float8, AVG(r.nitrite)::float8, AVG(r.nitrate)::float8,
    AVG(r.alkalinity)::float8, AVG(r.turbidity)::float8,
    AVG(NULLIF(r.conductivity, 0))::float8,
    AVG(r.flow_rate)::float8,
    AVG(r.diff_pressure)::float8,
    AVG(r.air_temp)::float8, AVG(r.humidity)::float8,
    AVG(r.soil_moisture)::float8, AVG(r.soil_temp)::float8,
    AVG(r.wind_speed)::float8, AVG(r.wind_gust)::float8,
    CASE WHEN COUNT(r.wind_dir) = 0 THEN NULL ELSE
      (DEGREES(ATAN2(AVG(SIN(RADIANS(r.wind_dir))), AVG(COS(RADIANS(r.wind_dir))))) + 360)::numeric % 360
    END::float8,
    (ARRAY_AGG(r.rain_day ORDER BY r.recorded_at DESC) FILTER (WHERE r.rain_day IS NOT NULL))[1]::float8,
    AVG(r.rain_rate)::float8, AVG(r.solar)::float8, AVG(r.uv_index)::float8, AVG(r.pressure)::float8,
    AVG(r.canopy_temp)::float8,
    AVG(r.ppfd)::float8,
    COUNT(*)::int
  FROM public.water_quality_readings r, w
  WHERE r.tank_id = p_tank
    AND r.recorded_at > now() - make_interval(hours => LEAST(GREATEST(p_hours, 1), 24 * 366))
    AND (p_device IS NULL OR r.device_id = p_device)
  GROUP BY 1, 2, w.sec
  ORDER BY 1 ASC
$$;

REVOKE ALL ON FUNCTION public.wq_series(uuid, int, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.wq_series(uuid, int, uuid, int) TO authenticated;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';


-- ==================== push_subscriptions.sql ====================
-- ============================================================
-- 웹푸시 구독 (앱을 닫아도 오는 알림)
--
-- 지금까지 기기 알림은 브라우저 탭 안에서 new Notification() 으로 띄웠다.
-- 그건 탭이 살아 있어야만 뜬다. 새벽 세 시에 DO 가 무너지는 순간이 정확히
-- 이 알림이 필요한 때인데, 그때 앱은 닫혀 있다. 게다가 안드로이드 크롬은
-- 그 생성자를 아예 막아서 양식장 운영자 주력 단말에서는 한 건도 안 온다.
--
-- 해결은 서비스워커 + 서버 푸시다. 브라우저가 푸시 서비스(FCM·Mozilla·Apple)
-- 에서 받아 온 구독 정보를 여기에 저장해 두면, 센서 API 가 이상을 감지할 때
-- 서버가 그 주소로 밀어 준다.
--
-- 저장하는 값은 브라우저가 만들어 준 PushSubscription 그대로다.
--   endpoint — 푸시 서비스가 발급한 이 기기 전용 주소. 사실상 기본키다.
--   p256dh·auth — 본문을 암호화해 보낼 때 쓰는 공개키와 인증 비밀값.
--                 서버는 이 값으로 암호화만 하고 복호화는 브라우저가 한다.
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- 재실행 안전(멱등)하다.
-- ============================================================

create table if not exists public.push_subscriptions (
  -- 푸시 서비스가 발급한 주소가 곧 기기 식별자다. 같은 주소가 두 줄이면
  -- 같은 알림이 두 번 가므로 기본키로 못 박는다.
  endpoint     text primary key,

  user_id      uuid not null references auth.users(id) on delete cascade,

  p256dh       text not null,
  auth         text not null,

  -- 어느 기기인지 사람이 알아볼 단서. 나중에 "이 기기 알림 끄기" 화면을
  -- 만들 때 필요하다. 없어도 발송에는 지장이 없다.
  user_agent   text,

  created_at   timestamptz not null default now(),
  -- 마지막으로 이 구독에 실제로 밀어 넣은 시각. 오래 안 쓰인 구독을
  -- 골라내는 근거가 된다(만료 구독은 410 응답을 받는 즉시 서버가 지운다).
  last_used_at timestamptz
);

-- 발송할 때는 항상 "이 사용자의 모든 기기"로 조회한다. 그 경로에 인덱스를 둔다.
create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

-- ─── RLS: 본인 구독만 다룰 수 있다 ────────────────────────────────────────
-- service_role 은 RLS 를 우회하므로 서버가 발송 시 전체를 조회할 수 있다.
-- 정책은 브라우저(anon 키)에서 직접 접근하는 경우를 위한 것이다.
alter table public.push_subscriptions enable row level security;

-- Supabase 는 public 스키마의 새 테이블에 anon·authenticated·service_role 권한을
-- 자동으로 붙여 준다. 그 기본값에 기대지 않고 필요한 것만 명시한다.
--   · anon(비로그인)은 구독할 일이 없다 — 아예 뗀다.
--   · authenticated 는 테이블 권한만 갖고, 어느 줄을 만질 수 있는지는 아래 RLS 가 정한다.
--   · service_role 은 발송 때 전체를 조회하고 만료 구독을 지운다.
--     RLS 는 우회하지만 **테이블 GRANT 까지 우회하지는 않으므로** 명시가 필요하다.
revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select using (auth.uid() = user_id);

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own" on public.push_subscriptions
  for insert with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own" on public.push_subscriptions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete using (auth.uid() = user_id);

-- ─── 구독 저장 함수 ───────────────────────────────────────────────────────
-- 그냥 upsert 로 두면 안 되는 경우가 하나 있다.
--
-- 창고에 놓인 태블릿 한 대를 두 사람이 번갈아 쓰면, 앞사람이 로그아웃하고
-- 뒷사람이 로그인해도 브라우저의 푸시 endpoint 는 그대로다. 이때 뒷사람의
-- upsert 는 앞사람 소유의 행을 건드리게 되는데, RLS 가 그것을 막는다.
-- 막히면 알림은 계속 **앞사람에게** 간다 — 오작동이자 사생활 문제다.
--
-- 그래서 이 한 동작만 security definer 로 처리한다. 소유자를 옮기는 일은
-- 정책 문법으로 표현할 수 없는 종류의 조작이라, service_role 키를 API 에서
-- 쓰는 대신 검토 가능한 DB 함수 안에 가둔다. 신원은 auth.uid() 로만 잡고
-- 클라이언트가 보낸 user_id 는 아예 받지 않는다.
create or replace function public.save_push_subscription(
  p_endpoint   text,
  p_p256dh     text,
  p_auth       text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_endpoint is null or p_p256dh is null or p_auth is null then
    raise exception '구독 정보가 불완전합니다.' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, user_agent)
  values (p_endpoint, uid, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update
    set user_id    = excluded.user_id,
        p256dh     = excluded.p256dh,
        auth       = excluded.auth,
        user_agent = coalesce(excluded.user_agent, public.push_subscriptions.user_agent);
end;
$$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

