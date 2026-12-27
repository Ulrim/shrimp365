-- Farm365 수요 예측 — 품목·발주·외부 지표·예측 결과 (docs/plans/agri-forecast.md)
--
-- **사람이 Supabase SQL Editor 에서 실행한다.** 전체가 재실행 안전(멱등)이다.
-- 이 파일을 돌리기 전에는 /farm365/forecast 와 발주 입력 화면이 "준비 중"으로 뜨고
-- 예측 배치는 아무것도 하지 않는다.
--
-- 새우(Shrimp365) 테이블은 건드리지 않는다. 베드(tanks)는 읽기만 하고, 품목과 베드의
-- 연결은 별도 표(agri_product_beds)에 둔다.
--
-- 권한
--   agri_*  농장 소유자는 읽기·쓰기, 열람자(farm_viewers)는 읽기. 모두 farms 조인.
--   ext_*   공용 참조 자료(공휴일·날씨). 로그인 사용자는 읽기, 쓰기는 서비스 롤(배치)만.

-- ── 품목 ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agri_products (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id             uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  name                text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  kind                text NOT NULL CHECK (kind IN ('kit', 'crop')),
  unit                text NOT NULL DEFAULT '개' CHECK (length(btrim(unit)) BETWEEN 1 AND 10),
  -- 가격·거래물량 API 의 품목코드(키를 발급하면 쓴다). 지금은 비워 둔다.
  external_item_code  text,
  -- 검색 관심도 키워드 — 네이버 데이터랩에서 내려받을 때 쓴 말을 적어 둔다
  search_keywords     text[] NOT NULL DEFAULT '{}',
  -- 공급 계산(작물만): 베드 하나를 한 번 수확할 때 나오는 수량, 정식~수확 일수
  bed_yield           numeric CHECK (bed_yield IS NULL OR bed_yield > 0),
  cycle_days          integer CHECK (cycle_days IS NULL OR cycle_days BETWEEN 1 AND 730),
  active              boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (farm_id, name)
);
CREATE INDEX IF NOT EXISTS idx_agri_products_farm ON public.agri_products(farm_id);

-- 품목을 기르는 베드(작물만). 공급 예정 = 이 베드들의 수확 예정일 × 베드당 수확량.
CREATE TABLE IF NOT EXISTS public.agri_product_beds (
  product_id  uuid NOT NULL REFERENCES public.agri_products(id) ON DELETE CASCADE,
  tank_id     uuid NOT NULL REFERENCES public.tanks(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, tank_id)
);

-- ── 발주(주문) 이력 ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agri_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id        uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  product_id     uuid NOT NULL REFERENCES public.agri_products(id) ON DELETE CASCADE,
  ordered_at     date NOT NULL,
  quantity       numeric NOT NULL CHECK (quantity > 0),
  unit_price     numeric CHECK (unit_price IS NULL OR unit_price >= 0),
  channel        text CHECK (channel IS NULL OR length(channel) <= 40),
  customer_type  text CHECK (customer_type IS NULL OR length(customer_type) <= 40),
  source         text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv')),
  -- 외부 주문번호(스마트스토어 주문번호 등). 있으면 같은 주문을 두 번 올리지 못한다.
  external_ref   text CHECK (external_ref IS NULL OR length(external_ref) <= 80),
  note           text CHECK (note IS NULL OR length(note) <= 500),
  created_by     uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agri_orders_product_date ON public.agri_orders(product_id, ordered_at);
CREATE INDEX IF NOT EXISTS idx_agri_orders_farm_date ON public.agri_orders(farm_id, ordered_at DESC);
-- 주문번호 하나에 품목이 여럿 담길 수 있다(스마트스토어 주문 한 건에 상품 두 줄) — 품목까지 묶어 막는다.
DROP INDEX IF EXISTS public.uq_agri_orders_external_ref;
CREATE UNIQUE INDEX IF NOT EXISTS uq_agri_orders_external_ref_product
  ON public.agri_orders(farm_id, external_ref, product_id) WHERE external_ref IS NOT NULL;

-- 행의 품목은 행의 농장 것이어야 한다 — 남의 품목 id 를 넣어 섞지 못하게.
-- RLS 는 farm_id 만 본다. 열람자가 자기 농장 id 로 남의 품목에 값을 붙이는 것을 이 트리거가 막는다.
-- 발주·품목별 지표·예측 실행이 함께 쓴다(아래).
CREATE OR REPLACE FUNCTION public.agri_orders_same_farm() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.agri_products p WHERE p.id = NEW.product_id AND p.farm_id = NEW.farm_id) THEN
    RAISE EXCEPTION 'product % does not belong to farm %', NEW.product_id, NEW.farm_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_agri_orders_same_farm ON public.agri_orders;
CREATE TRIGGER trg_agri_orders_same_farm BEFORE INSERT OR UPDATE ON public.agri_orders
  FOR EACH ROW EXECUTE FUNCTION public.agri_orders_same_farm();

-- ── 품목별 외부 지표(농가가 올린 값) ─────────────────────────────────────
-- 가격·거래물량·검색 관심도는 API 키가 있어야 자동으로 받는다. 키 없이 시작하므로
-- KAMIS·네이버 데이터랩 웹에서 내려받은 표를 품목별로 올려 둔다.
CREATE TABLE IF NOT EXISTS public.agri_indicator_points (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id     uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  product_id  uuid NOT NULL REFERENCES public.agri_products(id) ON DELETE CASCADE,
  indicator   text NOT NULL CHECK (indicator IN ('wholesale_price', 'retail_price', 'volume', 'search')),
  date        date NOT NULL,
  value       numeric NOT NULL,
  source      text NOT NULL DEFAULT 'upload' CHECK (length(source) <= 40),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, indicator, date, source)
);
CREATE INDEX IF NOT EXISTS idx_agri_indicator_product ON public.agri_indicator_points(product_id, indicator, date);
DROP TRIGGER IF EXISTS trg_agri_indicator_same_farm ON public.agri_indicator_points;
CREATE TRIGGER trg_agri_indicator_same_farm BEFORE INSERT OR UPDATE ON public.agri_indicator_points
  FOR EACH ROW EXECUTE FUNCTION public.agri_orders_same_farm();

-- ── 예측 실행과 결과 ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agri_forecast_runs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id        uuid NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  product_id     uuid NOT NULL REFERENCES public.agri_products(id) ON DELETE CASCADE,
  run_at         timestamptz NOT NULL DEFAULT now(),
  tier           text NOT NULL CHECK (tier IN ('insufficient', 'basic', 'full')),
  model          text,
  horizon_weeks  smallint NOT NULL,
  train_weeks    integer NOT NULL,
  mape           double precision,
  mae            double precision,
  status         text NOT NULL CHECK (status IN ('ok', 'insufficient', 'error')),
  trigger        text NOT NULL DEFAULT 'cron' CHECK (trigger IN ('cron', 'manual')),
  -- 후보 점수, 기준선 채택 여부, 빈 주, 최근 평균, 오류 문구 등
  params         jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_agri_forecast_runs_product ON public.agri_forecast_runs(product_id, run_at DESC);
DROP TRIGGER IF EXISTS trg_agri_forecast_runs_same_farm ON public.agri_forecast_runs;
CREATE TRIGGER trg_agri_forecast_runs_same_farm BEFORE INSERT OR UPDATE ON public.agri_forecast_runs
  FOR EACH ROW EXECUTE FUNCTION public.agri_orders_same_farm();

CREATE TABLE IF NOT EXISTS public.agri_forecasts (
  run_id      uuid NOT NULL REFERENCES public.agri_forecast_runs(id) ON DELETE CASCADE,
  week_start  date NOT NULL,
  yhat        double precision NOT NULL,
  yhat_lower  double precision,
  yhat_upper  double precision,
  drivers     jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (run_id, week_start)
);

-- ── 공용 외부 자료(배치가 채운다) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ext_calendar (
  date          date PRIMARY KEY,
  is_holiday    boolean NOT NULL DEFAULT false,
  holiday_name  text,
  season_tag    text,
  source        text NOT NULL,
  fetched_at    timestamptz NOT NULL DEFAULT now()
);

-- 지역은 농장 좌표를 0.1도로 반올림한 'lat,lon' — 같은 동네 농장은 한 번만 받는다.
CREATE TABLE IF NOT EXISTS public.ext_weather_daily (
  region      text NOT NULL,
  date        date NOT NULL,
  tavg        double precision,
  tmin        double precision,
  tmax        double precision,
  rain        double precision,
  source      text NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (region, date, source)
);

-- 가격·거래물량 API(키 필요)용 자리. 키를 발급하기 전에는 비어 있다.
CREATE TABLE IF NOT EXISTS public.ext_market_daily (
  item_code        text NOT NULL,
  date             date NOT NULL,
  wholesale_price  double precision,
  retail_price     double precision,
  volume           double precision,
  source           text NOT NULL,
  fetched_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_code, date, source)
);

-- 검색 관심도 API(키 필요)용 자리. 키를 발급하기 전에는 비어 있다.
CREATE TABLE IF NOT EXISTS public.ext_search_trend (
  keyword     text NOT NULL,
  week_start  date NOT NULL,
  ratio       double precision NOT NULL,
  source      text NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (keyword, week_start, source)
);

-- 수집 배치의 실행 기록 — 실패도 남겨 화면이 '마지막 수집 시각'과 오류를 보여 준다.
CREATE TABLE IF NOT EXISTS public.ext_collect_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job         text NOT NULL,
  target      text,
  ok          boolean NOT NULL,
  rows        integer NOT NULL DEFAULT 0,
  message     text,
  started_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ext_collect_log_job ON public.ext_collect_log(job, started_at DESC);

-- ── RLS ──────────────────────────────────────────────────────────────────
ALTER TABLE public.agri_products         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agri_product_beds     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agri_orders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agri_indicator_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agri_forecast_runs    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agri_forecasts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_calendar          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_weather_daily     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_market_daily      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_search_trend      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_collect_log       ENABLE ROW LEVEL SECURITY;

-- 내 농장 / 내가 열람하는 농장 — 정책마다 같은 조인을 쓰므로 함수로 둔다.
-- SECURITY DEFINER 로 farms·farm_viewers 를 읽되, 오직 auth.uid() 기준으로만 답한다.
CREATE OR REPLACE FUNCTION public.agri_owns_farm(f uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.farms WHERE id = f AND user_id = auth.uid())
$$;
CREATE OR REPLACE FUNCTION public.agri_views_farm(f uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.agri_owns_farm(f) THEN RETURN true; END IF;
  IF to_regclass('public.farm_viewers') IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.farm_viewers WHERE farm_id = f AND user_id = auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.agri_owns_farm(uuid) FROM public;
REVOKE ALL ON FUNCTION public.agri_views_farm(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.agri_owns_farm(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.agri_views_farm(uuid) TO authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agri_products', 'agri_orders', 'agri_indicator_points', 'agri_forecast_runs'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (public.agri_views_farm(farm_id))', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL USING (public.agri_owns_farm(farm_id)) WITH CHECK (public.agri_owns_farm(farm_id))', t || '_write', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS agri_product_beds_read ON public.agri_product_beds;
DROP POLICY IF EXISTS agri_product_beds_write ON public.agri_product_beds;
CREATE POLICY agri_product_beds_read ON public.agri_product_beds FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.agri_products p WHERE p.id = product_id AND public.agri_views_farm(p.farm_id)));
-- 베드도 같은 농장의 것이어야 한다.
CREATE POLICY agri_product_beds_write ON public.agri_product_beds FOR ALL
  USING (EXISTS (SELECT 1 FROM public.agri_products p WHERE p.id = product_id AND public.agri_owns_farm(p.farm_id)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.agri_products p JOIN public.tanks t ON t.farm_id = p.farm_id
    WHERE p.id = product_id AND t.id = tank_id AND public.agri_owns_farm(p.farm_id)));

DROP POLICY IF EXISTS agri_forecasts_read ON public.agri_forecasts;
DROP POLICY IF EXISTS agri_forecasts_write ON public.agri_forecasts;
CREATE POLICY agri_forecasts_read ON public.agri_forecasts FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.agri_forecast_runs r WHERE r.id = run_id AND public.agri_views_farm(r.farm_id)));
CREATE POLICY agri_forecasts_write ON public.agri_forecasts FOR ALL
  USING (EXISTS (SELECT 1 FROM public.agri_forecast_runs r WHERE r.id = run_id AND public.agri_owns_farm(r.farm_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.agri_forecast_runs r WHERE r.id = run_id AND public.agri_owns_farm(r.farm_id)));

-- 공용 자료: 로그인 사용자 읽기만. 쓰기 정책을 두지 않는다 — 서비스 롤은 RLS 를 거치지 않는다.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_calendar', 'ext_weather_daily', 'ext_market_daily', 'ext_search_trend', 'ext_collect_log'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', t || '_read', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- [확인] 다른 농장의 발주가 보이지 않는지 — 농장이 둘인 두 계정으로 각각 로그인해
--   SELECT count(*) FROM public.agri_orders;   -- 자기 농장 것만 센다
