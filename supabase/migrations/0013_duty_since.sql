-- 매달 업무를 완료할 때까지 남기기 위한 등록일입니다. 0012_duties.sql 다음에 실행합니다.
-- 이 날짜보다 먼저 끝난 달은 놓친 것으로 세지 않습니다. 새로 넣는 업무는 넣은 날(한국 날짜)이 기본값입니다.
alter table duties add column if not exists since date not null default ((now() at time zone 'Asia/Seoul')::date);
notify pgrst, 'reload schema';
