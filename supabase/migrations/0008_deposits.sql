-- 통장 입금 중 주문과 자동으로 맞춰지지 않은 것(페이액션 '자동매칭 실패 알림')을 받아 두는 자리입니다. 0001_init.sql 다음에 실행합니다.
-- 페이액션이 원본입니다. 받을 때마다 최근 45일 목록 전체로 바꿉니다. 등록된 계정만 볼 수 있습니다.

create table if not exists deposits (
  id text primary key check (id ~ '^[0-9A-Za-z:_-]{4,80}$'),
  name text not null check (length(name) between 1 and 60),
  amount int not null check (amount > 0),
  paid_at timestamptz not null
);

create table if not exists deposit_state (
  id int primary key check (id = 1),
  ran_at timestamptz not null,
  ok boolean not null,
  message text,
  last_ok_at timestamptz,
  count int
);

alter table deposits enable row level security;
alter table deposit_state enable row level security;
drop policy if exists read_deposits on deposits;
drop policy if exists read_deposit_state on deposit_state;
create policy read_deposits on deposits for select to authenticated using (is_member());
create policy read_deposit_state on deposit_state for select to authenticated using (is_member());

-- 하나라도 형식이 틀리면 전체를 되돌립니다.
create or replace function ingest_deposits(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run timestamptz; n int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if jsonb_typeof(p) is distinct from 'object' or p ->> 'version' is distinct from '1' then raise exception '형식 오류: version은 1이어야 합니다.'; end if;
  v_run := (p ->> 'run_at')::timestamptz;
  if v_run is null or v_run > now() + interval '10 minutes' or v_run < now() - interval '1 hour' then raise exception '형식 오류: run_at이 없거나 오래됐습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('deposit_feed'));
  if exists (select 1 from deposit_state where ran_at > v_run) then raise exception '더 최근에 받은 결과가 있어 넣지 않았습니다.'; end if;

  if (p ->> 'ok')::boolean is distinct from true then
    insert into deposit_state (id, ran_at, ok, message) values (1, v_run, false, left(p ->> 'message', 200))
    on conflict (id) do update set ran_at = excluded.ran_at, ok = false, message = excluded.message;
    return jsonb_build_object('result', 'failed');
  end if;

  if jsonb_typeof(p -> 'items') is distinct from 'array' or (p ->> 'total')::int is distinct from jsonb_array_length(p -> 'items') then
    raise exception '형식 오류: 건수가 다릅니다.'; end if;
  delete from deposits where true;
  insert into deposits (id, name, amount, paid_at)
  select x ->> 'id', x ->> 'name', (x ->> 'amount')::int, (x ->> 'paid_at')::timestamptz from jsonb_array_elements(p -> 'items') x;
  get diagnostics n = row_count;
  insert into deposit_state (id, ran_at, ok, message, last_ok_at, count) values (1, v_run, true, null, v_run, n)
  on conflict (id) do update set ran_at = excluded.ran_at, ok = true, message = null, last_ok_at = excluded.last_ok_at, count = excluded.count;
  return jsonb_build_object('result', 'ok', 'items', n);
end $$;

revoke all on function ingest_deposits(jsonb) from public, anon;
grant execute on function ingest_deposits(jsonb) to authenticated;
revoke all on deposits, deposit_state from anon, authenticated;
grant select on deposits, deposit_state to authenticated;
grant all on deposits, deposit_state to service_role;
notify pgrst, 'reload schema';
