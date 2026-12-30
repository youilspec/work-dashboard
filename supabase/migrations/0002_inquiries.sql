-- 카페24 미답변 Q&A. 0001_init.sql을 실행한 프로젝트에 한 번 실행합니다.
-- 제목과 최소한의 정보만 둡니다. 본문, 이메일, 회원 아이디, IP, 주문번호, 작성자 이름은 저장하지 않습니다.
create table if not exists inquiries (
  board_no int not null,
  article_no bigint not null,
  title text not null default '',
  created_at timestamptz not null,
  product_no bigint,
  secret boolean not null,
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
-- 미답변 글 목록을 통째로 바꿉니다. 함수 하나가 한 트랜잭션이므로 중간에 실패하면 지우기까지 모두 취소되어
-- 이전 목록이 그대로 남습니다. 읽는 쪽은 바뀌기 전 목록 아니면 바뀐 뒤 목록만 봅니다.
create or replace function replace_inquiries(p_rows jsonb, p_run_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int; prev timestamptz;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or p_run_at is null then raise exception 'replace_inquiries: bad arguments'; end if;
  -- 수집이 겹쳐 돌아도 한 번에 하나만 바꿉니다. 뒤에 온 쪽은 앞의 것이 끝날 때까지 기다립니다.
  perform pg_advisory_xact_lock(hashtext('replace_inquiries'));
  select ran_at into prev from inquiry_state where id = 1;
  -- 더 늦게 시작한 수집이 이미 기록돼 있으면, 더 오래된 결과로 덮어쓰지 않습니다.
  if prev is not null and prev > p_run_at then return false; end if;
  delete from inquiries where true;
  -- 값이 비었거나 형식이 틀리거나 같은 글이 두 번 있으면 여기서 오류가 나고 전부 취소됩니다.
  insert into inquiries (board_no, article_no, title, created_at, product_no, secret, synced_at)
  select (r ->> 'board_no')::int, (r ->> 'article_no')::bigint, coalesce(r ->> 'title', ''), (r ->> 'created_at')::timestamptz,
         (r ->> 'product_no')::bigint, (r ->> 'secret')::boolean, p_run_at
  from jsonb_array_elements(p_rows) r;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_rows) then raise exception 'replace_inquiries: row count mismatch'; end if;
  insert into inquiry_state (id, ok, message, count, ran_at, last_ok_at) values (1, true, '', n, p_run_at, p_run_at)
  on conflict (id) do update set ok = true, message = '', count = excluded.count, ran_at = excluded.ran_at, last_ok_at = excluded.last_ok_at;
  return true;
end $$;

-- 실패 기록. 목록, 마지막 성공 시각, 건수는 건드리지 않습니다.
create or replace function inquiry_failed(p_message text, p_run_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare prev timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('replace_inquiries'));
  select ran_at into prev from inquiry_state where id = 1;
  if prev is not null and prev > p_run_at then return false; end if;
  insert into inquiry_state (id, ok, message, count, ran_at) values (1, false, coalesce(p_message, ''), 0, p_run_at)
  on conflict (id) do update set ok = false, message = excluded.message, ran_at = excluded.ran_at;
  return true;
end $$;
revoke all on function replace_inquiries(jsonb, timestamptz), inquiry_failed(text, timestamptz) from public, anon, authenticated;
grant execute on function replace_inquiries(jsonb, timestamptz), inquiry_failed(text, timestamptz) to service_role;
revoke all on function inquiry_status() from public, anon;
grant execute on function inquiry_status() to authenticated;
grant select on inquiries to authenticated;
-- 서버 함수도 표를 직접 고치지 않고 위의 두 함수만 씁니다.
grant select on inquiries, inquiry_state to service_role;
