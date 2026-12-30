-- 슬랙 '해야 할 일' 목록을 받아 두는 자리입니다. 0001_init.sql 다음에 실행합니다.
-- 슬랙이 원본입니다. 대시보드에서 완료하거나 되돌린 것은 want에 적어 두었다가 다음 수집 때 슬랙에 반영합니다.

create table if not exists todos (
  id text primary key check (id ~ '^[A-Za-z0-9:._-]{4,80}$'),
  item_id text not null,
  item_type text not null,
  ts text,
  body text not null,
  links jsonb not null default '[]'::jsonb,
  created_at timestamptz not null,
  done_at timestamptz,
  done_by text check (done_by in ('slack', 'dash')),
  want text check (want in ('done', 'open')),
  updated_at timestamptz not null default now()
);

create table if not exists todo_state (
  id int primary key check (id = 1),
  ran_at timestamptz not null,
  ok boolean not null,
  message text,
  last_ok_at timestamptz,
  count int
);

alter table todos enable row level security;
alter table todo_state enable row level security;
drop policy if exists read_todos on todos;
drop policy if exists read_todo_state on todo_state;
create policy read_todos on todos for select to authenticated using (is_member());
create policy read_todo_state on todo_state for select to authenticated using (is_member());

-- 수집 결과 받기. items는 슬랙의 끝나지 않은 할일 전체입니다. 하나라도 형식이 틀리면 전체를 되돌립니다.
create or replace function ingest_todos(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run timestamptz; n int; v_done int; v_wait int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if jsonb_typeof(p) is distinct from 'object' or p ->> 'version' is distinct from '1' then raise exception '형식 오류: version은 1이어야 합니다.'; end if;
  v_run := (p ->> 'run_at')::timestamptz;
  if v_run is null or v_run > now() + interval '10 minutes' or v_run < now() - interval '1 hour' then raise exception '형식 오류: run_at이 없거나 오래됐습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('todo_feed'));
  if exists (select 1 from todo_state where ran_at > v_run) then raise exception '더 최근에 받은 결과가 있어 넣지 않았습니다.'; end if;

  if (p ->> 'ok')::boolean is distinct from true then
    insert into todo_state (id, ran_at, ok, message) values (1, v_run, false, left(p ->> 'message', 200))
    on conflict (id) do update set ran_at = excluded.ran_at, ok = false, message = excluded.message;
    return jsonb_build_object('result', 'failed');
  end if;

  if jsonb_typeof(p -> 'items') is distinct from 'array' or (p ->> 'total')::int is distinct from jsonb_array_length(p -> 'items') then
    raise exception '형식 오류: 슬랙이 알려 준 건수와 읽은 건수가 다릅니다.'; end if;

  -- 목록에 있으면 끝나지 않은 할일입니다. 대시보드에서 완료했는데 슬랙에 아직 반영되지 않은 것(want = done)만 완료로 둡니다.
  insert into todos as t (id, item_id, item_type, ts, body, links, created_at)
  select x ->> 'id', x ->> 'item_id', x ->> 'item_type', nullif(x ->> 'ts', ''), left(x ->> 'body', 4000), coalesce(x -> 'links', '[]'::jsonb), (x ->> 'created_at')::timestamptz
  from jsonb_array_elements(p -> 'items') x
  on conflict (id) do update set body = excluded.body, links = excluded.links, created_at = excluded.created_at, updated_at = now(),
    done_at = case when t.want = 'done' then t.done_at end, done_by = case when t.want = 'done' then t.done_by end,
    want = case when t.want = 'open' then null else t.want end;
  get diagnostics n = row_count;

  -- 목록에서 빠졌으면 슬랙에서 완료하거나 지운 것입니다.
  with gone as (
    update todos t set done_at = coalesce(t.done_at, v_run), done_by = coalesce(t.done_by, 'slack'), want = null, updated_at = now()
    where (t.done_at is null or t.want is not null) and t.want is distinct from 'open'
      and not exists (select 1 from jsonb_array_elements(p -> 'items') x where x ->> 'id' = t.id)
    returning 1)
  select count(*) into v_done from gone;
  select count(*) into v_wait from todos where want is not null;

  insert into todo_state (id, ran_at, ok, message, last_ok_at, count) values (1, v_run, true, null, v_run, n)
  on conflict (id) do update set ran_at = excluded.ran_at, ok = true, message = null, last_ok_at = excluded.last_ok_at, count = excluded.count;
  return jsonb_build_object('result', 'ok', 'items', n, 'done', v_done, 'waiting', v_wait);
end $$;

-- 화면에서 완료나 되돌리기를 누를 때 씁니다.
create or replace function todo_mark(p_id text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  update todos set done_at = case when p_done then now() end, done_by = case when p_done then 'dash' end,
    want = case when p_done then 'done' else 'open' end, updated_at = now() where id = p_id;
  if not found then raise exception '할일을 찾지 못했습니다.'; end if;
end $$;

revoke all on function ingest_todos(jsonb), todo_mark(text, boolean) from public, anon;
grant execute on function ingest_todos(jsonb), todo_mark(text, boolean) to authenticated;
revoke all on todos, todo_state from anon, authenticated;
grant select on todos, todo_state to authenticated;
grant all on todos, todo_state to service_role;
notify pgrst, 'reload schema';
