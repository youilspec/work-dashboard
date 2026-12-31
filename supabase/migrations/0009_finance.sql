-- 자금(통장 잔액, 쿠팡 정산, 카드 한도)과 메타 광고 성과를 받아 두는 자리입니다. 0001_init.sql 다음에 실행합니다.
-- 출처와 계정마다 한 줄이고, 마지막으로 성공한 값만 남깁니다. 실패하면 값은 그대로 두고 실패했다는 표시만 바꿉니다.
-- 등록된 계정만 볼 수 있습니다.

create table if not exists finance (
  source text not null check (source in ('ibk', 'coupang_fast', 'coupang_due', 'shinhan', 'meta')),
  key text not null check (length(key) between 1 and 30),
  ran_at timestamptz not null,
  ok boolean not null,
  message text,
  as_of timestamptz,
  data jsonb,
  primary key (source, key)
);

alter table finance enable row level security;
drop policy if exists read_finance on finance;
create policy read_finance on finance for select to authenticated using (is_member());

-- 하나라도 형식이 틀리면 전체를 되돌립니다. 이미 있는 값보다 오래된 값은 받지 않습니다.
create or replace function ingest_finance(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run timestamptz; x jsonb; v_as timestamptz; n int := 0; f int := 0; o int := 0; r int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if jsonb_typeof(p) is distinct from 'object' or p ->> 'version' is distinct from '1' then raise exception '형식 오류: version은 1이어야 합니다.'; end if;
  v_run := (p ->> 'run_at')::timestamptz;
  if v_run is null or v_run > now() + interval '10 minutes' or v_run < now() - interval '1 hour' then raise exception '형식 오류: run_at이 없거나 오래됐습니다.'; end if;
  if jsonb_typeof(p -> 'rows') is distinct from 'array' or jsonb_array_length(p -> 'rows') not between 1 and 40 then raise exception '형식 오류: rows가 없습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('finance_feed'));

  for x in select * from jsonb_array_elements(p -> 'rows') loop
    if (x ->> 'ok')::boolean is distinct from true then
      insert into finance (source, key, ran_at, ok, message) values (x ->> 'source', x ->> 'key', v_run, false, left(x ->> 'message', 200))
      on conflict (source, key) do update set ran_at = excluded.ran_at, ok = false, message = excluded.message where finance.ran_at <= excluded.ran_at;
      f := f + 1; continue;
    end if;
    v_as := (x ->> 'as_of')::timestamptz;
    if v_as is null or v_as > now() + interval '10 minutes' then raise exception '형식 오류: as_of가 없거나 미래입니다.'; end if;
    if jsonb_typeof(x -> 'data') is distinct from 'object' or length((x -> 'data')::text) > 60000 then raise exception '형식 오류: data가 없거나 너무 깁니다.'; end if;
    if x ->> 'source' <> 'meta' and jsonb_typeof(x -> 'data' -> 'amount') is distinct from 'number' then raise exception '형식 오류: 금액이 없습니다.'; end if;
    insert into finance (source, key, ran_at, ok, message, as_of, data) values (x ->> 'source', x ->> 'key', v_run, true, null, v_as, x -> 'data')
    on conflict (source, key) do update set ran_at = excluded.ran_at, ok = true, message = null, as_of = excluded.as_of, data = excluded.data
      where finance.as_of is null or finance.as_of <= excluded.as_of;
    get diagnostics r = row_count;
    if r = 1 then n := n + 1; else o := o + 1; end if;
  end loop;
  return jsonb_build_object('saved', n, 'failed', f, 'older', o);
end $$;

revoke all on function ingest_finance(jsonb) from public, anon;
grant execute on function ingest_finance(jsonb) to authenticated;
revoke all on finance from anon, authenticated;
grant select on finance to authenticated;
grant all on finance to service_role;
notify pgrst, 'reload schema';
