-- 노지 화면 설정(신뢰도 기준 · 운영 모드)과 그 변경 이력 — docs/plans/ofdf-m5-m7.md 4장.
--
-- **사람이 Supabase SQL Editor 에서 실행한다.** 재실행 안전하다.
-- 이 파일을 돌리기 전에는 /daumlabs/field/settings 가 깨지지 않고 "이 파일을 실행하라"는
-- 안내를 띄우고, 엣지의 설정 가져오기(POST /api/field/device/settings)는 503 을 받아
-- **직전 값(없으면 코드 기본값 0.70 · 자동)으로 그대로 돈다.**
--
-- ── 무엇을 담나 ──────────────────────────────────────────────────────────────
-- field_edge_settings      베드마다 1행. 사람이 바꿀 수 있는 값은 **둘뿐**이다.
--   confidence_threshold   자동 실행을 허용하는 최소 판단 신뢰도. 0.70 ~ 0.95.
--   advisory_only          권고 고정. 참이면 AI(L2) 조치를 전부 농가 승인 대기로 둔다.
--   version                사람이 바꿀 때마다 +1. 0 = 한 번도 바꾼 적 없음(기본값 그대로).
--   applied_*              엣지가 마지막으로 보고한 "지금 실제로 쓰는 값" — 화면의
--                          "장비 적용됨(시각)"과 설치 구동부(읽기 전용) 표시에 쓴다.
-- field_edge_settings_log  변경 이력. 바뀐 칸마다 1행(누가·언제·이전값→새값). **추가만.**
--
-- ── 여기 없는 것 (일부러) ────────────────────────────────────────────────────
-- L0(하드웨어 안전)·L1(현장 즉응규칙 — 돌풍 7·9·14 m/s, 강우, 토양수분 상한, 통신 두절)의
-- 칸은 **두지 않는다.** 소프트웨어 설정으로 꺼지면 안 되는 것은 테이블에 자리 자체가 없어야
-- 한다. 판정 기준값·장치 배치·설치 구동부·교정 이력도 없다(설계서 4장의 근거).
--
-- ── 안전 경계 세 겹 중 가운데 ────────────────────────────────────────────────
--   ① 화면 입력 제한  ② 서버 라우트 검증 + **이 파일의 CHECK·함수**  ③ 엣지 재검증
-- 범위(0.70 ~ 0.95)는 CHECK 가 막는다 — 라우트를 거치지 않은 쓰기도 막힌다.
-- "올리는 방향만"은 field_settings_apply 가 막는다: 지금 값보다 낮은 신뢰도 기준은 거부.
-- 신뢰도 기준을 올리면 자동 실행이 줄 뿐이지만(조심스러운 쪽), 내리면 자동 실행이
-- 늘어난다. 내려야 한다면 화면이 아니라 검토를 거쳐 SQL 로 한다(맨 아래 [되돌리기]).
--
-- ── 누가 쓰고 누가 읽나 ──────────────────────────────────────────────────────
-- 쓰기: 서버 라우트의 service_role 만. 쓰기 정책을 두지 않고, authenticated·anon 의
--       INSERT/UPDATE/DELETE 권한도 걷는다. 소유권(농장 소유자만)은 라우트가 세션으로 확인한다.
-- 읽기: 농장 소유자 + farm_viewers(열람자). field_risk.sql 과 같은 정책 모양.

CREATE TABLE IF NOT EXISTS public.field_edge_settings (
  tank_id              uuid PRIMARY KEY REFERENCES public.tanks(id) ON DELETE CASCADE,
  confidence_threshold double precision NOT NULL DEFAULT 0.70
                       CONSTRAINT field_edge_settings_confidence_range
                       CHECK (confidence_threshold >= 0.70 AND confidence_threshold <= 0.95),
  advisory_only        boolean NOT NULL DEFAULT false,
  version              integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  updated_by           uuid,
  updated_at           timestamptz,
  applied_version      integer,
  applied_at           timestamptz,
  applied_values       jsonb
);

CREATE TABLE IF NOT EXISTS public.field_edge_settings_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tank_id          uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  version          integer NOT NULL,
  field            text NOT NULL CHECK (field IN ('confidence_threshold', 'advisory_only')),
  old_value        text NOT NULL,
  new_value        text NOT NULL,
  changed_by       uuid,
  changed_by_email text,
  changed_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fesl_tank_at ON public.field_edge_settings_log(tank_id, changed_at DESC);

ALTER TABLE public.field_edge_settings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_edge_settings_log ENABLE ROW LEVEL SECURITY;

-- 쓰기 권한을 걷는다. 정책이 없어 어차피 막히지만, 누가 나중에 느슨한 정책을 더해도
-- 로그가 고쳐지거나 지워지지 않게 권한에서도 막아 둔다.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.field_edge_settings     FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.field_edge_settings_log FROM anon, authenticated;

-- 소유자: 내 농장의 베드 것만 읽는다.
DROP POLICY IF EXISTS "fes_select_owner" ON public.field_edge_settings;
CREATE POLICY "fes_select_owner" ON public.field_edge_settings FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "fesl_select_owner" ON public.field_edge_settings_log;
CREATE POLICY "fesl_select_owner" ON public.field_edge_settings_log FOR SELECT
  USING (tank_id IN (
    SELECT t.id FROM public.tanks t
    JOIN public.farms f ON f.id = t.farm_id
    WHERE f.user_id = auth.uid()
  ));

-- 열람자(farm_viewers): 읽기만. farm_viewers 는 farm_viewers_muan.sql 을 돌려야 생긴다 —
-- 그 전에 이 파일을 돌려도 멈추지 않게 테이블이 있을 때만 만든다(field_risk.sql 과 같다).
DROP POLICY IF EXISTS "fes_select_viewer" ON public.field_edge_settings;
DROP POLICY IF EXISTS "fesl_select_viewer" ON public.field_edge_settings_log;
DO $$ BEGIN
  IF to_regclass('public.farm_viewers') IS NOT NULL THEN
    EXECUTE $p$
      CREATE POLICY "fes_select_viewer" ON public.field_edge_settings FOR SELECT
        USING (tank_id IN (
          SELECT t.id FROM public.tanks t
          JOIN public.farm_viewers v ON v.farm_id = t.farm_id
          WHERE v.user_id = auth.uid()
        ))
    $p$;
    EXECUTE $p$
      CREATE POLICY "fesl_select_viewer" ON public.field_edge_settings_log FOR SELECT
        USING (tank_id IN (
          SELECT t.id FROM public.tanks t
          JOIN public.farm_viewers v ON v.farm_id = t.farm_id
          WHERE v.user_id = auth.uid()
        ))
    $p$;
  END IF;
END $$;

-- 설정 저장 — **한 트랜잭션**으로 값·버전·이력을 함께 쓴다(라우트가 service_role 로 부른다).
--   · 범위 밖(0.70 ~ 0.95) → 거부            (SQLSTATE 22023, 'confidence_out_of_range')
--   · 지금 값보다 낮은 신뢰도 기준 → 거부     (SQLSTATE 22023, 'confidence_lower_not_allowed')
--   · 바뀐 칸마다 이력 1행, version + 1. 바뀐 것이 없으면 이력도 버전도 그대로.
-- 신뢰도 기준은 소수 둘째 자리로 맞춘다(화면이 0.01 단위다).
CREATE OR REPLACE FUNCTION public.field_settings_apply(
  p_tank_id       uuid,
  p_confidence    double precision,
  p_advisory_only boolean,
  p_user          uuid,
  p_email         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_old   public.field_edge_settings%ROWTYPE;
  v_conf  double precision;
  v_ver   integer;
  v_changed text[] := '{}';
BEGIN
  IF p_tank_id IS NULL OR p_advisory_only IS NULL OR p_confidence IS NULL
     OR p_confidence = 'NaN'::double precision THEN  -- PostgreSQL 에서 NaN 은 NaN 과 같다
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_conf := round(p_confidence::numeric, 2)::double precision;
  IF v_conf < 0.70 OR v_conf > 0.95 THEN
    RAISE EXCEPTION 'confidence_out_of_range' USING ERRCODE = '22023';
  END IF;

  -- 같은 베드의 저장이 겹치면 줄을 세운다(버전이 같은 수로 두 번 오르지 않게).
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tank_id::text, 0));

  -- 행이 없으면 기본값(0.70 · 자동 · version 0)으로 만든다.
  INSERT INTO public.field_edge_settings (tank_id) VALUES (p_tank_id) ON CONFLICT (tank_id) DO NOTHING;
  SELECT * INTO v_old FROM public.field_edge_settings WHERE tank_id = p_tank_id FOR UPDATE;

  -- 올리는 방향만. 같은 값은 허용(운영 모드만 바꾸는 저장).
  IF v_conf < round(v_old.confidence_threshold::numeric, 2)::double precision THEN
    RAISE EXCEPTION 'confidence_lower_not_allowed' USING ERRCODE = '22023';
  END IF;

  IF v_conf <> round(v_old.confidence_threshold::numeric, 2)::double precision THEN
    v_changed := array_append(v_changed, 'confidence_threshold');
  END IF;
  IF p_advisory_only <> v_old.advisory_only THEN
    v_changed := array_append(v_changed, 'advisory_only');
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN jsonb_build_object('changed', v_changed, 'version', v_old.version,
      'confidence_threshold', v_old.confidence_threshold, 'advisory_only', v_old.advisory_only);
  END IF;

  v_ver := v_old.version + 1;
  UPDATE public.field_edge_settings
     SET confidence_threshold = v_conf, advisory_only = p_advisory_only,
         version = v_ver, updated_by = p_user, updated_at = now()
   WHERE tank_id = p_tank_id;

  IF 'confidence_threshold' = ANY (v_changed) THEN
    INSERT INTO public.field_edge_settings_log (tank_id, version, field, old_value, new_value, changed_by, changed_by_email)
    VALUES (p_tank_id, v_ver, 'confidence_threshold',
            to_char(v_old.confidence_threshold::numeric, 'FM0.00'), to_char(v_conf::numeric, 'FM0.00'),
            p_user, left(p_email, 254));
  END IF;
  IF 'advisory_only' = ANY (v_changed) THEN
    INSERT INTO public.field_edge_settings_log (tank_id, version, field, old_value, new_value, changed_by, changed_by_email)
    VALUES (p_tank_id, v_ver, 'advisory_only', v_old.advisory_only::text, p_advisory_only::text,
            p_user, left(p_email, 254));
  END IF;

  RETURN jsonb_build_object('changed', v_changed, 'version', v_ver,
    'confidence_threshold', v_conf, 'advisory_only', p_advisory_only);
END;
$$;

-- 이 함수는 서버 라우트(service_role)만 부른다. 로그인한 사용자가 직접 부르지 못하게 걷는다
-- (부르더라도 SECURITY INVOKER 라 RLS·권한에 막히지만, 문을 하나 더 닫아 둔다).
REVOKE ALL ON FUNCTION public.field_settings_apply(uuid, double precision, boolean, uuid, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.field_settings_apply(uuid, double precision, boolean, uuid, text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.field_settings_apply(uuid, double precision, boolean, uuid, text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.field_settings_apply(uuid, double precision, boolean, uuid, text) TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- [확인] 지금 설정과 엣지 적용 상태.
--   SELECT tank_id, confidence_threshold, advisory_only, version, applied_version, applied_at
--   FROM public.field_edge_settings;
--
-- [확인] 변경 이력.
--   SELECT changed_at, changed_by_email, field, old_value, new_value, version
--   FROM public.field_edge_settings_log ORDER BY changed_at DESC LIMIT 20;
--
-- [되돌리기] 신뢰도 기준을 **내려야** 할 때 — 화면에서는 안 된다. 검토를 거친 뒤 아래를
-- 한 번에 실행한다(이력을 손으로 남긴다). 0.70 미만은 CHECK 가 막는다.
--   BEGIN;
--   WITH old AS (SELECT * FROM public.field_edge_settings WHERE tank_id = '<베드 id>' FOR UPDATE),
--   upd AS (
--     UPDATE public.field_edge_settings s
--        SET confidence_threshold = 0.70, version = s.version + 1, updated_at = now()
--      WHERE s.tank_id = '<베드 id>' RETURNING s.version
--   )
--   INSERT INTO public.field_edge_settings_log (tank_id, version, field, old_value, new_value, changed_by_email)
--   SELECT old.tank_id, upd.version, 'confidence_threshold',
--          to_char(old.confidence_threshold::numeric, 'FM0.00'), '0.70', 'SQL Editor(검토 후 수동)'
--   FROM old, upd;
--   COMMIT;
