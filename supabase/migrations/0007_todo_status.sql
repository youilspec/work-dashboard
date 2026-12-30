-- 할 일의 상태와 마감일. 0006_todos.sql 다음에 실행합니다.
-- 슬랙에는 '진행 중'과 '완료'만 있어 대기, 진행중, 보류와 여기서 정한 마감일은 이 표에만 둡니다. 완료는 슬랙에도 반영합니다.
alter table todos add column if not exists status text not null default 'wait' check (status in ('wait', 'doing', 'hold'));
alter table todos add column if not exists due_on date;
alter table todos add column if not exists due_set boolean not null default false;  -- 대시보드에서 마감일을 정했거나 지웠으면 true
alter table todos add column if not exists slack_due date;                          -- 슬랙에 따로 지정된 마감일

-- 수집 결과 받기. items는 슬랙의 끝나지 않은 할 일 전체입니다. 하나라도 형식이 틀리면 전체를 되돌립니다.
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

  -- 목록에 있으면 끝나지 않은 할 일입니다. 대시보드에서 완료했는데 슬랙에 아직 반영되지 않은 것(want = done)만 완료로 둡니다.
  insert into todos as t (id, item_id, item_type, ts, body, links, created_at, slack_due)
  select x ->> 'id', x ->> 'item_id', x ->> 'item_type', nullif(x ->> 'ts', ''), left(x ->> 'body', 4000), coalesce(x -> 'links', '[]'::jsonb), (x ->> 'created_at')::timestamptz, (x ->> 'due')::date
  from jsonb_array_elements(p -> 'items') x
  on conflict (id) do update set body = excluded.body, links = excluded.links, created_at = excluded.created_at, slack_due = excluded.slack_due, updated_at = now(),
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

-- 상태 고르기. 완료했다가 다른 상태로 바꾸면 슬랙에서도 다시 엽니다.
create or replace function todo_status(p_id text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if p_status = 'done' then
    update todos set done_at = now(), done_by = 'dash', want = 'done', updated_at = now() where id = p_id;
  elsif p_status in ('wait', 'doing', 'hold') then
    update todos set status = p_status, want = case when done_at is not null then 'open' else want end, done_at = null, done_by = null, updated_at = now() where id = p_id;
  else raise exception '알 수 없는 상태입니다.'; end if;
  if not found then raise exception '할 일을 찾지 못했습니다.'; end if;
end $$;

-- 마감일 정하기. null이면 마감일 없음입니다.
create or replace function todo_due(p_id text, p_due date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  update todos set due_on = p_due, due_set = true, updated_at = now() where id = p_id;
  if not found then raise exception '할 일을 찾지 못했습니다.'; end if;
end $$;

revoke all on function ingest_todos(jsonb), todo_status(text, text), todo_due(text, date) from public, anon;
grant execute on function ingest_todos(jsonb), todo_status(text, text), todo_due(text, date) to authenticated;
notify pgrst, 'reload schema';
