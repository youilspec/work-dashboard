-- 법인 정보에 주소와 이메일 추가. 실제 값은 데이터베이스에만 넣는다.
alter table corps add column if not exists address text;
alter table corps add column if not exists email text;
notify pgrst, 'reload schema';
