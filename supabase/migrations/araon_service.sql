-- ============================================================
-- 아라온실 연동 상용화 — 브리지 상태·연동 사건·A/S 요청 + 측정값 중복 방지
-- (docs/plans/araon-commercial.md 3장)
--
-- 넣는 것
--   integration_heartbeats     기기별 최신 브리지 상태 1줄
--   integration_events         연동 사건 기록(끊김·회복·재시작 등, A/S 이력)
--   service_requests           A/S 요청
--   service_request_messages   A/S 대화(운영자 내부 메모 포함)
--   uq_wqr_device_recorded     같은 기기·같은 시각 측정값은 한 줄만
--
-- 쓰기는 모두 서버(service_role)만 한다. 농가는 읽기만 하고, 진단·티켓을 고칠 수 없다.
-- 기기 키(sensor_devices.api_key)는 이 표들 어디에도 없다.
--
-- ⚠ 실행 순서: 앱(라우트)을 먼저 배포하고 이 파일을 나중에 실행한다.
--   /api/sensors/data 가 중복(23505)을 처리하기 전에 유일 인덱스가 걸리면
--   브리지 재전송이 500 이 되어 뒷줄이 막힌다.
--
-- ⚠ 실행 전에 지워질 중복 건수를 먼저 세어 본다(아래 5번 단계가 지운다):
--   SELECT count(*) AS 지워질_줄 FROM (
--     SELECT row_number() OVER (PARTITION BY device_id, recorded_at
--                               ORDER BY created_at NULLS LAST, id) AS rn
--     FROM public.water_quality_readings
--     WHERE device_id IS NOT NULL AND recorded_at IS NOT NULL
--   ) x WHERE rn > 1;
--   기기별로 보려면:
--   SELECT device_id, count(*) - count(DISTINCT recorded_at) AS 중복
--   FROM public.water_quality_readings
--   WHERE device_id IS NOT NULL AND recorded_at IS NOT NULL
--   GROUP BY device_id HAVING count(*) > count(DISTINCT recorded_at);
--
-- 선행: sensor_devices(add_sensor_devices.sql). farm_viewers 는 없어도 된다.
-- 실행 전에도 수신·화면은 멈추지 않는다 — 서버가 "준비 중"(503 setup)으로 답한다.
-- 재실행 안전(멱등).
--
-- 실행 위치: Supabase Dashboard → SQL Editor
-- ============================================================

-- ── 1. 브리지 상태(하트비트) ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.integration_heartbeats (
  device_id         uuid PRIMARY KEY REFERENCES public.sensor_devices(id) ON DELETE CASCADE,
  agent             text NOT NULL CHECK (length(agent) BETWEEN 1 AND 40),
  version           text CHECK (version IS NULL OR version ~ '^\d{1,3}\.\d{1,3}\.\d{1,3}$'),
  -- 서버가 받은 시각. 장비 시계는 믿지 않는다.
  reported_at       timestamptz NOT NULL DEFAULT now(),
  device_time       timestamptz,
  -- device_time − 서버 시각(초)
  clock_skew_s      integer,
  started_at        timestamptz,
  outbox_pending    integer NOT NULL DEFAULT 0 CHECK (outbox_pending >= 0),
  outbox_oldest_at  timestamptz,
  rejected_count    integer NOT NULL DEFAULT 0 CHECK (rejected_count >= 0),
  last_error        text CHECK (last_error IS NULL OR length(last_error) <= 300),
  last_error_at     timestamptz,
  last_sent_at      timestamptz,
  config_ok         boolean NOT NULL DEFAULT true,
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- ── 2. 연동 사건 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.integration_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   uuid REFERENCES public.sensor_devices(id) ON DELETE CASCADE,
  farm_id     uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('offline','recovered','error','restart','config_error','clock_skew')),
  detail      text CHECK (detail IS NULL OR length(detail) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_integration_events_farm_time ON public.integration_events (farm_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_events_device_time ON public.integration_events (device_id, created_at DESC);

-- ── 3. A/S 요청 ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.service_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 사람이 부르는 번호
  ticket_no          bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  farm_id            uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category           text NOT NULL CHECK (category IN ('connection','data','install','account','other')),
  title              text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  body               text NOT NULL CHECK (length(btrim(body)) >= 1 AND length(body) <= 4000),
  contact            text CHECK (contact IS NULL OR length(contact) <= 120),
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting_user','resolved','closed')),
  priority           text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  -- 요청 시점 진단 스냅숏. 서버가 만든다 — 키·토큰 없음.
  diagnostics        jsonb NOT NULL DEFAULT '{}'::jsonb,
  assignee           text CHECK (assignee IS NULL OR length(assignee) <= 60),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  first_response_at  timestamptz,
  resolved_at        timestamptz
);
CREATE INDEX IF NOT EXISTS idx_service_requests_farm_time ON public.service_requests (farm_id, created_at DESC);
-- 운영자 목록은 상태로 거르고 최근 변경 순으로 본다.
CREATE INDEX IF NOT EXISTS idx_service_requests_status_updated ON public.service_requests (status, updated_at DESC);

CREATE OR REPLACE FUNCTION public.service_requests_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_service_requests_updated_at ON public.service_requests;
CREATE TRIGGER trg_service_requests_updated_at BEFORE UPDATE ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION public.service_requests_set_updated_at();

CREATE TABLE IF NOT EXISTS public.service_request_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id   uuid NOT NULL REFERENCES public.service_requests(id) ON DELETE CASCADE,
  -- 운영자·시스템 글도 있어 auth.users 에 묶지 않는다.
  author_id    uuid,
  author_role  text NOT NULL CHECK (author_role IN ('farmer','operator','system')),
  body         text NOT NULL CHECK (length(btrim(body)) >= 1 AND length(body) <= 4000),
  -- 운영자 내부 메모 — 농가에게 보이지 않는다(아래 정책).
  internal     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_request_messages_request_time ON public.service_request_messages (request_id, created_at);

-- ── 4. 권한 ──────────────────────────────────────────────────────────────
ALTER TABLE public.integration_heartbeats   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_events       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_requests         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_request_messages ENABLE ROW LEVEL SECURITY;

-- 열람자는 sensor_devices 를 읽지 못한다(기기 키가 든 표라 일부러 막아 두었다).
-- 그래서 "이 기기가 내가 열람하는 농장 것인가"만 예/아니오로 답하는 함수를 둔다.
-- auth.uid() 기준으로만 답하고 다른 칸은 내보내지 않는다.
CREATE OR REPLACE FUNCTION public.integration_viewer_sees_device(d uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF to_regclass('public.farm_viewers') IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.sensor_devices sd
    JOIN public.tanks t ON t.id = sd.tank_id
    JOIN public.farm_viewers v ON v.farm_id = t.farm_id
    WHERE sd.id = d AND v.user_id = auth.uid()
  );
END $$;
REVOKE ALL ON FUNCTION public.integration_viewer_sees_device(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.integration_viewer_sees_device(uuid) TO authenticated;

-- 주인: 그 기기의 베드가 내 농장일 때. 쓰기 정책은 어느 표에도 두지 않는다(service_role 만 쓴다).
-- 정책은 로그인 사용자에게만 건다 — 권한이 실수로 열려도 비로그인(anon)에게는 걸리는 정책이 없다.
DROP POLICY IF EXISTS "ihb_select_owner" ON public.integration_heartbeats;
CREATE POLICY "ihb_select_owner" ON public.integration_heartbeats FOR SELECT TO authenticated
  USING (device_id IN (
    SELECT sd.id FROM public.sensor_devices sd
    JOIN public.tanks t ON t.id = sd.tank_id
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "iev_select_owner" ON public.integration_events;
CREATE POLICY "iev_select_owner" ON public.integration_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.farms f WHERE f.id = farm_id AND f.user_id = auth.uid()));

-- A/S 요청과 대화는 농장 주인만 본다(연락처·상담 내용이라 열람자에게는 열지 않는다).
-- 농업 모드 전용 기능이 아니므로 agri_ 함수에 기대지 않고 같은 조건을 그대로 쓴다.
DROP POLICY IF EXISTS "sr_select_owner" ON public.service_requests;
CREATE POLICY "sr_select_owner" ON public.service_requests FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.farms f WHERE f.id = farm_id AND f.user_id = auth.uid()));

DROP POLICY IF EXISTS "srm_select_owner" ON public.service_request_messages;
CREATE POLICY "srm_select_owner" ON public.service_request_messages FOR SELECT TO authenticated
  USING (internal = false AND EXISTS (
    SELECT 1 FROM public.service_requests r
    JOIN public.farms f ON f.id = r.farm_id
    WHERE r.id = request_id AND f.user_id = auth.uid()
  ));

-- 열람자(farm_viewers): 연동 상태와 사건만. farm_viewers 가 없는 DB 에서도 오류 없이 지나간다.
DROP POLICY IF EXISTS "ihb_select_viewer" ON public.integration_heartbeats;
DROP POLICY IF EXISTS "iev_select_viewer" ON public.integration_events;
DO $$ BEGIN
  IF to_regclass('public.farm_viewers') IS NOT NULL THEN
    EXECUTE $p$
      CREATE POLICY "ihb_select_viewer" ON public.integration_heartbeats FOR SELECT TO authenticated
        USING (public.integration_viewer_sees_device(device_id))
    $p$;
    EXECUTE $p$
      CREATE POLICY "iev_select_viewer" ON public.integration_events FOR SELECT TO authenticated
        USING (farm_id IN (SELECT v.farm_id FROM public.farm_viewers v WHERE v.user_id = auth.uid()))
    $p$;
  END IF;
END $$;

-- Supabase 는 새 표를 anon·authenticated 에게 통째로 열어 둔다 — 읽기만 남기고 거둔다.
REVOKE ALL ON public.integration_heartbeats, public.integration_events,
              public.service_requests, public.service_request_messages
  FROM anon, authenticated;
GRANT SELECT ON public.integration_heartbeats, public.integration_events,
                public.service_requests, public.service_request_messages
  TO authenticated;

-- ── 5. 측정값 중복 방지 ──────────────────────────────────────────────────
-- 통합본만 실행한 DB 에는 이 칸이 없을 수 있다(sensor_readings_device_id.sql 과 같은 정의).
ALTER TABLE public.water_quality_readings
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES public.sensor_devices(id) ON DELETE SET NULL;

-- 같은 기기·같은 시각 줄은 하나만. 수기·파일 가져오기(device_id NULL)는 건드리지 않는다.
-- 인덱스를 걸기 전에 이미 쌓인 중복을 지운다: (device_id, recorded_at)이 같은 줄 중
-- created_at·id 가 가장 앞선 한 줄만 남긴다(재전송된 줄은 같은 값이라 먼저 온 것을 남긴다).
-- 정리와 인덱스 생성 사이에 새 중복이 끼지 않도록 한 블록에서 표를 잠그고 한다 —
-- 그동안 수신은 잠깐 기다린다(브리지는 다시 보낸다). 표가 크면 시간이 걸린다.
-- 인덱스가 이미 있으면 통째로 건너뛴다.
DO $$
DECLARE removed bigint;
BEGIN
  IF to_regclass('public.uq_wqr_device_recorded') IS NULL THEN
    LOCK TABLE public.water_quality_readings IN SHARE ROW EXCLUSIVE MODE;

    WITH ranked AS (
      SELECT id, row_number() OVER (PARTITION BY device_id, recorded_at
                                    ORDER BY created_at NULLS LAST, id) AS rn
      FROM public.water_quality_readings
      WHERE device_id IS NOT NULL AND recorded_at IS NOT NULL
    )
    DELETE FROM public.water_quality_readings w
    USING ranked r
    WHERE w.id = r.id AND r.rn > 1;
    GET DIAGNOSTICS removed = ROW_COUNT;
    RAISE NOTICE 'water_quality_readings 중복 % 줄 삭제', removed;

    CREATE UNIQUE INDEX uq_wqr_device_recorded
      ON public.water_quality_readings (device_id, recorded_at) WHERE device_id IS NOT NULL;
  END IF;
END $$;

-- 확인: 중복이 남지 않았는지(0 줄이어야 한다)
--   SELECT device_id, recorded_at, count(*) FROM public.water_quality_readings
--   WHERE device_id IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1;

-- API 스키마 캐시 갱신
NOTIFY pgrst, 'reload schema';
