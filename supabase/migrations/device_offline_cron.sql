-- 센서 수신 끊김 점검 스케줄 — Supabase SQL Editor 에서 한 번 실행하세요.
--
-- ★ 실행 전에 아래 "여기를 바꾸세요" 한 곳의 <CRON_SECRET> 을 실제 값으로 바꾸세요.
--   배포 환경변수 CRON_SECRET(Vercel → Settings → Environment Variables)과 **같은 값**이어야
--   합니다. 바꾸지 않고 실행하면 맨 아래 검사에서 멈추고 아무것도 등록하지 않습니다.
--   값을 넣은 이 파일을 저장소에 커밋하지 마세요.
--
-- 왜 필요한가
-- -----------
-- 센서가 멈춰도 알림이 없었다. 값이 올 때만 도는 수집 라우트는 "안 온다"는 사실을 알 수
-- 없으므로, 밖에서 10분마다 /api/jobs/device-offline 을 불러 시계를 보게 한다. 그 라우트가
-- 30분 넘게 조용한 기기를 찾아 "수신 끊김" 알림·푸시를 만들고, 다시 수신되면 닫는다.
--
-- 왜 Vercel Cron(vercel.json)이 아닌가
-- ------------------------------------
-- Vercel Hobby 요금제는 하루 1회를 넘는 cron 이 있으면 **배포 자체가 실패**한다.
-- 요금제와 무관하게 도는 Supabase pg_cron + pg_net 으로 부른다.
--
-- 재실행 안전: 같은 이름의 작업이 있으면 지우고 다시 등록한다.
-- 문법 근거: Supabase 문서 "Cron quickstart", "pg_net: Async Networking" (2026-12 확인).
-- ※ 실제 DB 에서 돌려 본 것은 아니다 — 실행 뒤 맨 아래 "확인" 쿼리로 등록·응답을 꼭 보세요.

-- ---------------------------------------------------------------------------
-- 1. 확장 켜기 (이미 켜져 있으면 그대로 둔다)
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- 2. 등록 — 10분마다
-- ---------------------------------------------------------------------------
do $do$
declare
  -- ▼▼▼ 여기를 바꾸세요 (1/1) — 배포의 CRON_SECRET 과 같은 값 ▼▼▼
  v_secret text := '<CRON_SECRET>';
  -- ▲▲▲
  v_url    text := 'https://www.shrimp365.kr/api/jobs/device-offline';
  v_job    text := 'shrimp365-device-offline';
begin
  if v_secret is null or v_secret = '' or v_secret like '<%>' then
    raise exception '<CRON_SECRET> 을 실제 값으로 바꾼 뒤 실행하세요. 아무것도 등록하지 않았습니다.';
  end if;

  -- 같은 이름이 있으면 지운다. cron.unschedule 은 없는 이름에 오류를 내므로 있을 때만 부른다.
  perform cron.unschedule(jobid) from cron.job where jobname = v_job;

  -- 비밀값은 작업 명령문 안에 그대로 들어간다(cron.job.command). 이 표는 postgres 롤만
  -- 읽는다 — anon·authenticated 에게 cron 스키마 권한을 주지 마세요.
  perform cron.schedule(
    v_job,
    '*/10 * * * *',
    format(
      $job$
      select net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || %L),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
      ) as request_id;
      $job$,
      v_url, v_secret
    )
  );

  raise notice '등록했습니다: % → % (10분마다)', v_job, v_url;
end
$do$;

-- ---------------------------------------------------------------------------
-- 확인 (등록 뒤 10분쯤 지나서)
-- ---------------------------------------------------------------------------
-- 등록됐는지:
--   select jobid, jobname, schedule, active from cron.job where jobname = 'shrimp365-device-offline';
-- 돌았는지:
--   select status, return_message, start_time from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'shrimp365-device-offline')
--   order by start_time desc limit 5;
-- 서버가 뭐라고 답했는지(200 과 건수 JSON 이어야 한다. 401 = 비밀값 불일치, 503 = 배포에 CRON_SECRET 없음):
--   select status_code, content, error_msg, created from net._http_response order by created desc limit 5;
--
-- 손으로 한 번 불러 보기(터미널):
--   curl -X POST https://www.shrimp365.kr/api/jobs/device-offline -H "Authorization: Bearer <CRON_SECRET>"

-- ---------------------------------------------------------------------------
-- 해제 (끊김 알림을 끄고 싶을 때)
-- ---------------------------------------------------------------------------
--   select cron.unschedule(jobid) from cron.job where jobname = 'shrimp365-device-offline';
--
-- 실행 기록(cron.job_run_details)은 자동으로 지워지지 않는다. 10분마다면 하루 144줄이다.
-- 가끔 비우려면:
--   delete from cron.job_run_details where end_time < now() - interval '14 days';
