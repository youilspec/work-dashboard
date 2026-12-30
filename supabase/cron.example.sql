-- 10분마다 자동 수집. <프로젝트 주소>와 <CRON_SECRET 값>을 바꿔 SQL Editor에서 실행합니다.
-- 비밀 값이 들어가므로 값을 채운 파일은 저장소에 올리지 마세요.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('cafe24-sync', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://<프로젝트 주소>.supabase.co/functions/v1/cafe24-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET 값>'),
    body := '{}'::jsonb
  )
$$);
-- 멈추려면: select cron.unschedule('cafe24-sync');
