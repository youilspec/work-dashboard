-- 10분마다 자동 수집. 비밀 값은 Vault에 암호화해 두고, 예약 작업은 실행할 때마다 Vault에서 읽습니다.
-- 그래서 예약 작업 목록(cron.job)에도, 이 파일에도 비밀 값이 남지 않습니다.
-- 미리 할 일: cafe24-sync 함수의 "Verify JWT"를 끕니다 (함수가 x-cron-secret과 로그인 계정을 직접 확인합니다).

-- 1) 비밀 값을 새로 만들어 Vault에 넣습니다 (화면에 값이 나오지 않습니다).
select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cron_secret') is not null as saved;

-- 2) 아래 결과를 복사해 Edge Functions > Secrets 의 CRON_SECRET 에 넣습니다. 넣은 뒤 이 쿼리 창은 저장하지 말고 닫습니다.
-- select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret';

-- 3) 예약합니다. <프로젝트 주소>만 바꿉니다.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('cafe24-sync', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://<프로젝트 주소>.supabase.co/functions/v1/cafe24-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb
  )
$$);
-- 멈추려면: select cron.unschedule('cafe24-sync');
