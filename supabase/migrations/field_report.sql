-- 노지 재해위험 월간 리포트 — docs/plans/ofdf-m5-m7.md 3장.
--
-- **사람이 Supabase SQL Editor 에서 실행한다.** 재실행 안전하다(여러 번 돌려도 같다).
-- 먼저 field_risk.sql 이 돌아 있어야 한다(field_risk_judgements 테이블).
-- 이 파일을 돌리기 전에는 /daumlabs/field/report 가 깨지지 않고
-- "field_report.sql 을 실행하라"는 안내를 띄운다.
--
-- 하는 일 둘:
--   1) field_risk_judgements 에 `mode`(운영 모드) 칸을 더한다. 값은 엣지가 올린다
--      ("자동" · "권고(농가 승인 필요)" · "일부 수동(구동부 미설치)" · "안전정지" · "로컬 독립운전").
--      엣지를 새 버전으로 올리기 전에 들어온 행은 null 로 남는다.
--   2) field_monthly_report(베드, 달) — 한 달을 한 번에 집계해 jsonb 로 돌려준다.
--
-- ── 무엇을 어떻게 세는가 ─────────────────────────────────────────────────────
-- 월 경계는 **한국 시간**이다. p_month 가 그 달의 어느 날이든 그 달 1일 00:00 KST 부터
-- 다음 달 1일 00:00 KST 직전까지.
--
--   cycles           판단 건수 = (device_id, ts) 의 서로 다른 조합 수.
--                    **판단 시각 기준·서버 수신분**이다. 한 판단 시각에는 위험 5종 ×
--                    전망 2개 = 최대 10행이 있지만 1건으로 센다.
--   risk_counts      위험등급 발생 = 3시간 전망(horizon_h = 3)에서 주의 이상인 행을
--                    "위험_등급"(예 "frost_2")별로 센 수. 1시간 전망은 세지 않는다 —
--                    엣지 저널(Journal.monthly_report)도 대표 전망(3시간)만 적는다.
--   executed         유효 제어명령 = 판단 시각마다 **한 행만** 골라 그 actions 중
--                    executed = true 의 개수를 더한 것. 같은 ts 의 10행은 같은 actions
--                    배열을 통째로 갖고 있다 — 다 더하면 10배가 된다.
--   rejected         상위계층 거부 = 같은 방식으로 rejected_by 가 있는 조치 수.
--   advisory_cycles  권고모드였던 판단 시각 수.
--                      mode 가 있으면  mode LIKE '권고%'
--                      mode 가 없으면  **산출값**: 3시간 전망에서 주의 이상이면서
--                                      confidence < 0.70 인 위험이 하나라도 있는 판단 시각.
--                    산출값은 엔진의 조건(recommend.py)을 옮긴 것이지만 안전정지·로컬
--                    독립운전 주기를 빼지 못한다. advisory_basis 가 어느 쪽인지 알려 준다:
--                      'mode'    전부 기록값      'derived' 전부 산출값
--                      'mixed'   섞임             null      판단 0건
--   hours_with_data  판단이 수신된 시간 칸 수(KST 정시 기준, 장치 무관).
--   hours_total      그 달의 전체 시간 수. 진행 중인 달은 지금까지(올림), 아직 오지 않은 달은 0.
--                    hours_with_data ÷ hours_total 이 화면의 "판단 수신 가동률"이다.
--
-- ── 이 숫자가 아닌 것 ────────────────────────────────────────────────────────
--   - 사업계획서의 "수집·저장률 98%" 가 아니다. 그것은 엣지가 센서값을 받아 저장한 비율
--     (openfield/scripts/measure_availability.py)이고, 이것은 서버가 판단을 받은 시간의 비율이다.
--   - 엣지 저널의 판단 건수와 다를 수 있다. 엣지는 5분마다 돌지만 판단 시각은 정시 격자라
--     서버에는 (device_id, ts, risk, horizon_h) 유니크로 한 시간에 한 묶음만 남는다.
--   - 업로더 큐는 7일치가 상한이다(upload.py). 7일 넘게 끊긴 구간은 서버에 영영 없다.
--   - 한 베드에 장치가 둘이면 cycles·조치 수는 장치별로 따로 센다(devices 로 알 수 있다).
--
-- 권한: SECURITY INVOKER — 부르는 사람의 RLS 가 그대로 걸린다(vision_uptime.sql 과 같은
-- 선택). 소유자·열람자가 아니면 행이 안 보여 판단 0건으로 나온다.
--
-- 점검: scripts/check-field-report-sql.sh 가 이 파일을 진짜 PostgreSQL 에 올려 답을 맞춘다.

ALTER TABLE public.field_risk_judgements ADD COLUMN IF NOT EXISTS mode text;

-- p_now 는 "지금"을 바꿔 끼워 점검하려고 둔 것이다. 화면은 넘기지 않는다(기본 now()).
CREATE OR REPLACE FUNCTION public.field_monthly_report(
  p_tank_id uuid,
  p_month   date,
  p_now     timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH bounds AS (
    SELECT
      date_trunc('month', p_month::timestamp)::date                                         AS month_start,
      (date_trunc('month', p_month::timestamp) AT TIME ZONE 'Asia/Seoul')                       AS p_start,
      ((date_trunc('month', p_month::timestamp) + interval '1 month') AT TIME ZONE 'Asia/Seoul') AS p_end
  ),
  win AS (
    SELECT b.*, least(b.p_end, greatest(b.p_start, p_now)) AS p_until FROM bounds b
  ),
  r AS (
    SELECT j.device_id, j.ts, j.risk, j.horizon_h, j.level, j.confidence, j.actions, j.mode
    FROM public.field_risk_judgements j, win w
    WHERE j.tank_id = p_tank_id AND j.ts >= w.p_start AND j.ts < w.p_end
  ),
  -- 판단 시각마다 한 행. mode 가 적힌 행을 먼저 고른다(같은 시각이면 모두 같은 값이어야 한다).
  cycle AS (
    SELECT DISTINCT ON (r.device_id, r.ts)
      r.device_id, r.ts, r.mode,
      CASE WHEN jsonb_typeof(r.actions) = 'array' THEN r.actions ELSE '[]'::jsonb END AS actions
    FROM r
    ORDER BY r.device_id, r.ts, (r.mode IS NULL), r.risk, r.horizon_h
  ),
  -- mode 가 없을 때의 산출: 3시간 전망에서 주의 이상 + 신뢰도 0.70 미만인 위험이 있는 판단 시각.
  low_conf AS (
    SELECT DISTINCT r.device_id, r.ts FROM r
    WHERE r.horizon_h = 3 AND r.level >= 1 AND r.confidence < 0.70
  ),
  cyc AS (
    SELECT
      c.*,
      CASE
        WHEN c.mode IS NOT NULL THEN c.mode LIKE '권고%'
        ELSE EXISTS (SELECT 1 FROM low_conf l WHERE l.ts = c.ts AND l.device_id IS NOT DISTINCT FROM c.device_id)
      END AS is_advisory,
      (SELECT count(*) FROM jsonb_array_elements(c.actions) a WHERE a->'executed' = 'true'::jsonb) AS n_executed,
      (SELECT count(*) FROM jsonb_array_elements(c.actions) a WHERE coalesce(a->>'rejected_by', '') <> '') AS n_rejected
    FROM cycle c
  ),
  tally AS (
    SELECT
      count(*)                                         AS cycles,
      min(ts)                                          AS first_ts,
      max(ts)                                          AS last_ts,
      count(DISTINCT date_trunc('hour', ts AT TIME ZONE 'Asia/Seoul')) AS hours_with_data,
      coalesce(sum(n_executed), 0)                     AS executed,
      coalesce(sum(n_rejected), 0)                     AS rejected,
      count(*) FILTER (WHERE is_advisory)              AS advisory_cycles,
      count(*) FILTER (WHERE mode IS NOT NULL)         AS with_mode,
      count(DISTINCT device_id)                        AS devices
    FROM cyc
  ),
  risks AS (
    SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) AS risk_counts
    FROM (
      SELECT r.risk || '_' || r.level AS k, count(*) AS n
      FROM r WHERE r.horizon_h = 3 AND r.level >= 1
      GROUP BY 1
    ) x
  )
  SELECT jsonb_build_object(
    'month',           to_char(w.month_start, 'YYYY-MM'),
    'period_start',    w.p_start,
    'period_end',      w.p_end,
    'in_progress',     (p_now >= w.p_start AND p_now < w.p_end),
    'cycles',          t.cycles,
    'first_ts',        t.first_ts,
    'last_ts',         t.last_ts,
    'hours_with_data', t.hours_with_data,
    'hours_total',     ceil(extract(epoch FROM (w.p_until - w.p_start)) / 3600.0)::int,
    'risk_counts',     k.risk_counts,
    'executed',        t.executed,
    'rejected',        t.rejected,
    'advisory_cycles', t.advisory_cycles,
    'advisory_basis',  CASE
                         WHEN t.cycles = 0 THEN NULL
                         WHEN t.with_mode = t.cycles THEN 'mode'
                         WHEN t.with_mode = 0 THEN 'derived'
                         ELSE 'mixed'
                       END,
    'devices',         t.devices
  )
  FROM win w CROSS JOIN tally t CROSS JOIN risks k
$$;

GRANT EXECUTE ON FUNCTION public.field_monthly_report(uuid, date, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- [먼저 확인] 11월 자료가 서버에 있는가 — 0행이면 리포트 화면은 "자료 없음"이 정답이다.
--   SELECT tank_id, count(DISTINCT ts) AS 판단시각수, min(ts), max(ts)
--   FROM public.field_risk_judgements
--   WHERE ts >= '2026-11-01T00:00:00+09:00' AND ts < '2026-12-01T00:00:00+09:00'
--   GROUP BY tank_id;
--
-- [확인] 함수가 도는가.
--   SELECT public.field_monthly_report('<베드 id>'::uuid, '2026-11-01');
