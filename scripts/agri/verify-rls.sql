-- 수요 예측 테이블 권한 검증 — PASS/FAIL 줄만 낸다(scripts/agri/verify-rls.sh).
\set ON_ERROR_STOP 1
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b'),('00000000-0000-0000-0000-00000000000c');
INSERT INTO farms (id,user_id,name) VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','A'),('10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b','B');
INSERT INTO tanks (id,farm_id,name) VALUES ('20000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','A1'),('20000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','B1');
INSERT INTO farm_viewers VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000c');
INSERT INTO agri_products (id,farm_id,name,kind) VALUES ('30000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','쪽파','crop'),('30000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','키트','kit');
INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity) VALUES ('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','2026-11-02',5),('10000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-00000000000b','2026-11-02',7);
INSERT INTO agri_forecast_runs (id,farm_id,product_id,tier,horizon_weeks,train_weeks,status) VALUES ('40000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','insufficient',4,1,'insufficient');
INSERT INTO agri_forecasts (run_id,week_start,yhat) VALUES ('40000000-0000-0000-0000-00000000000a','2026-11-30',3);
INSERT INTO ext_calendar (date,is_holiday,holiday_name,source) VALUES ('2026-12-25',true,'크리스마스','test');

CREATE FUNCTION pg_temp.expect(label text, ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE NOTICE '% %', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, label; END $$;
CREATE FUNCTION pg_temp.blocked(label text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE NOTICE 'FAIL %', label;
EXCEPTION WHEN insufficient_privilege OR raise_exception OR foreign_key_violation THEN
  RAISE NOTICE 'PASS %', label;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false) \g /dev/null
SELECT pg_temp.expect('소유자 A 는 자기 발주만 본다', (SELECT count(*) FROM agri_orders) = 1);
SELECT pg_temp.expect('소유자 A 는 자기 품목만 본다', (SELECT string_agg(name, ',') FROM agri_products) = '쪽파');
SELECT pg_temp.expect('공용 달력은 읽힌다', (SELECT count(*) FROM ext_calendar) = 1);
INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity) VALUES ('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','2026-11-03',2);
SELECT pg_temp.blocked('남의 농장에 발주를 쓸 수 없다', $$INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity) VALUES ('10000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-00000000000b','2026-11-03',2)$$);
SELECT pg_temp.blocked('내 농장 발주에 남의 품목을 넣을 수 없다', $$INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity) VALUES ('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000b','2026-11-03',2)$$);
SELECT pg_temp.blocked('남의 베드를 내 품목에 이을 수 없다', $$INSERT INTO agri_product_beds VALUES ('30000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000b')$$);
SELECT pg_temp.blocked('공용 자료는 쓸 수 없다', $$INSERT INTO ext_calendar (date,source) VALUES ('2026-01-01','x')$$);
INSERT INTO agri_product_beds VALUES ('30000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000a');
-- 주문번호 하나에 품목 두 줄은 받고, 같은 품목 줄을 두 번은 막는다
INSERT INTO agri_products (id,farm_id,name,kind) VALUES ('30000000-0000-0000-0000-0000000000a2','10000000-0000-0000-0000-00000000000a','키트A','kit');
INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity,external_ref) VALUES ('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','2026-11-05',1,'ORD-1'),('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-0000000000a2','2026-11-05',1,'ORD-1');
SELECT pg_temp.expect('주문번호 하나에 품목 여러 줄을 받는다', (SELECT count(*) FROM agri_orders WHERE external_ref = 'ORD-1') = 2);
DELETE FROM agri_orders WHERE external_ref = 'ORD-1';
DELETE FROM agri_products WHERE id = '30000000-0000-0000-0000-0000000000a2';

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false) \g /dev/null
SELECT pg_temp.expect('소유자 B 는 A 의 발주를 못 본다', (SELECT count(*) FROM agri_orders) = 1);
SELECT pg_temp.expect('소유자 B 는 A 의 예측을 못 본다', (SELECT count(*) FROM agri_forecasts) = 0);
SELECT pg_temp.expect('소유자 B 는 A 의 예측 실행을 못 본다', (SELECT count(*) FROM agri_forecast_runs) = 0);
SELECT pg_temp.expect('소유자 B 는 A 의 품목-베드 연결을 못 본다', (SELECT count(*) FROM agri_product_beds) = 0);
UPDATE agri_orders SET quantity = 999;
DELETE FROM agri_forecasts;
-- B 는 A 의 열람자이기도 하다(아래에서 연결) — 자기 농장 id 로 A 의 품목에 지표·예측을 붙일 수 없다
INSERT INTO farm_viewers VALUES ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b') ON CONFLICT DO NOTHING;
SELECT pg_temp.blocked('열람자가 자기 농장 id 로 남의 품목에 지표를 붙일 수 없다', $$INSERT INTO agri_indicator_points (farm_id,product_id,indicator,date,value) VALUES ('10000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-00000000000a','wholesale_price','2026-11-20',99999)$$);
SELECT pg_temp.blocked('열람자가 자기 농장 id 로 남의 품목에 예측 실행을 붙일 수 없다', $$INSERT INTO agri_forecast_runs (farm_id,product_id,tier,horizon_weeks,train_weeks,status) VALUES ('10000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-00000000000a','basic',4,9,'ok')$$);

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false) \g /dev/null
SELECT pg_temp.expect('열람자 C 는 A 의 발주를 본다', (SELECT count(*) FROM agri_orders) = 2);
SELECT pg_temp.expect('열람자 C 는 A 의 예측을 본다', (SELECT count(*) FROM agri_forecasts) = 1);
SELECT pg_temp.blocked('열람자는 발주를 쓸 수 없다', $$INSERT INTO agri_orders (farm_id,product_id,ordered_at,quantity) VALUES ('10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','2026-11-04',1)$$);
UPDATE agri_orders SET quantity = 1;

SELECT set_config('request.jwt.claim.sub','',false) \g /dev/null
SELECT pg_temp.expect('로그인하지 않으면 아무것도 못 본다', (SELECT count(*) FROM agri_orders) = 0);
RESET ROLE;
SELECT pg_temp.expect('B·C 가 A 의 발주를 고치지 못했다',
  (SELECT string_agg(quantity::text, ',' ORDER BY ordered_at) FROM agri_orders WHERE farm_id = '10000000-0000-0000-0000-00000000000a') = '5,2');
SELECT pg_temp.expect('B 가 A 의 예측을 지우지 못했다', (SELECT count(*) FROM agri_forecasts) = 1);
