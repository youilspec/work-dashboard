-- 카페24 미답변 Q&A. 0001_init.sql을 실행한 프로젝트에 한 번 실행합니다.
-- 제목과 최소한의 정보만 둡니다. 본문, 이메일, 회원 아이디, IP, 주문번호, 작성자 이름은 저장하지 않습니다.
create table if not exists inquiries (
  board_no int not null,
  article_no bigint not null,
  title text not null default '',
  created_at timestamptz not null,
  product_no bigint,
  secret boolean not null default false,
  synced_at timestamptz not null default now(),
  primary key (board_no, article_no)
);
-- 마지막 수집 상태 한 줄. 서버 함수만 씁니다.
create table if not exists inquiry_state (
  id int primary key check (id = 1),
  ok boolean not null,
  message text not null default '',
  count int not null default 0,
  ran_at timestamptz not null,
  last_ok_at timestamptz
);
alter table inquiries enable row level security;
alter table inquiry_state enable row level security;
drop policy if exists read_inquiries on inquiries;
create policy read_inquiries on inquiries for select to authenticated using (is_member());

-- 화면에 보여 줄 연결 상태. 마지막 수집이 성공했고 30분 안쪽이면 연결된 것으로 봅니다.
create or replace function inquiry_status()
returns table (connected boolean, last_ok_at timestamptz, ran_at timestamptz, message text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  return query select coalesce(s.ok and s.ran_at > now() - interval '30 minutes', false), s.last_ok_at, s.ran_at, coalesce(s.message, '')
  from (select 1) x left join inquiry_state s on s.id = 1;
end $$;
revoke all on function inquiry_status() from public, anon;
grant execute on function inquiry_status() to authenticated;
grant select on inquiries to authenticated;
grant all on inquiries, inquiry_state to service_role;
