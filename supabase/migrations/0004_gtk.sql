-- 글로벌TOPK(GTK)에 신청한 파운드마레 물량을 받아 두는 자리입니다. 0001_init.sql 다음에 실행합니다.
-- 직접 적는 입고 예정(incoming)과는 별도 표이며 서로 덮어쓰지 않습니다. 금액, 이름, 연락처는 받지 않습니다.

create table if not exists gtk_items (
  it_code text primary key check (it_code ~ '^IT[0-9]{13}$'),  -- 묶음 번호(GR)는 합포장·분리로 바뀌므로 품목 번호로 구분합니다.
  gr_code text not null,
  app_code text,
  barcode text not null check (barcode ~ '^BA3A[0-9]+$'),
  name text not null,
  ordered int not null check (ordered >= 0),  -- 검수 전 신청 수량. 다시 받아도 줄어들지 않습니다.
  qty int not null check (qty >= 0),          -- GTK에 지금 적힌 수량. 검수 뒤에는 양품 수량으로 바뀝니다.
  bad int,
  status text not null,
  returned boolean not null default false,
  order_no text,
  tracking text,
  applied_at timestamptz not null,
  wh_in_at timestamptz,
  shipped_on date,
  bl text,
  memo text,
  received_at timestamptz,
  received_by text check (received_by in ('auto', 'manual', 'undo')),
  excluded boolean not null default false,
  present boolean not null default true,
  first_seen timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists gtk_state (
  id int primary key check (id = 1),
  ran_at timestamptz not null,
  ok boolean not null,
  message text,
  last_ok_at timestamptz,
  count int
);

alter table gtk_items enable row level security;
alter table gtk_state enable row level security;
drop policy if exists read_gtk_items on gtk_items;
drop policy if exists read_gtk_state on gtk_state;
create policy read_gtk_items on gtk_items for select to authenticated using (is_member());
create policy read_gtk_state on gtk_state for select to authenticated using (is_member());

-- 수집 결과 받기. 하나라도 형식이 틀리면 전체를 되돌립니다. 목록에서 사라진 품목은 지우지 않고 표시만 합니다.
create or replace function ingest_gtk(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run timestamptz; v_from date; n int; v_recv int := 0; v_gone int := 0;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if jsonb_typeof(p) is distinct from 'object' or p ->> 'version' is distinct from '1' then raise exception '형식 오류: version은 1이어야 합니다.'; end if;
  v_run := (p ->> 'run_at')::timestamptz;
  if v_run is null or v_run > now() + interval '10 minutes' or v_run < now() - interval '1 day' then raise exception '형식 오류: run_at이 없거나 오래됐습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('gtk_feed'));
  if exists (select 1 from gtk_state where ran_at > v_run) then raise exception '더 최근에 받은 결과가 있어 넣지 않았습니다.'; end if;

  if (p ->> 'ok')::boolean is distinct from true then
    insert into gtk_state (id, ran_at, ok, message) values (1, v_run, false, left(p ->> 'message', 200))
    on conflict (id) do update set ran_at = excluded.ran_at, ok = false, message = excluded.message;
    return jsonb_build_object('result', 'failed');
  end if;

  v_from := (p ->> 'range_from')::date;
  if v_from is null or jsonb_typeof(p -> 'items') is distinct from 'array' or coalesce((p ->> 'total')::int, 0) < 1 then
    raise exception '형식 오류: GTK 목록을 읽은 결과가 비어 있습니다.'; end if;
  select count(*) - count(distinct x ->> 'it') into n from jsonb_array_elements(p -> 'items') x;
  if n > 0 then raise exception '형식 오류: 같은 품목 번호가 두 번 들어 있습니다.'; end if;

  insert into gtk_items as g (it_code, gr_code, app_code, barcode, name, ordered, qty, bad, status, returned, order_no, tracking, applied_at, wh_in_at, shipped_on, bl, memo)
  select x ->> 'it', x ->> 'gr', x ->> 'app', x ->> 'barcode', left(x ->> 'name', 120),
    (x ->> 'qty')::int + coalesce((x ->> 'bad')::int, 0), (x ->> 'qty')::int, (x ->> 'bad')::int, left(x ->> 'status', 40), coalesce((x ->> 'returned')::boolean, false),
    nullif(x ->> 'order_no', ''), nullif(left(x ->> 'tracking', 80), ''), (x ->> 'applied_at')::timestamptz, (x ->> 'wh_in_at')::timestamptz, (x ->> 'shipped_on')::date,
    nullif(x ->> 'bl', ''), nullif(left(x ->> 'memo', 300), '')
  from jsonb_array_elements(p -> 'items') x
  on conflict (it_code) do update set gr_code = excluded.gr_code, app_code = excluded.app_code, barcode = excluded.barcode, name = excluded.name,
    ordered = greatest(g.ordered, excluded.qty), qty = excluded.qty, bad = coalesce(excluded.bad, g.bad), status = excluded.status, returned = excluded.returned,
    order_no = coalesce(excluded.order_no, g.order_no), tracking = coalesce(excluded.tracking, g.tracking), applied_at = excluded.applied_at,
    wh_in_at = coalesce(excluded.wh_in_at, g.wh_in_at), shipped_on = coalesce(excluded.shipped_on, g.shipped_on), bl = coalesce(excluded.bl, g.bl),
    memo = coalesce(excluded.memo, g.memo), present = true, updated_at = now();
  get diagnostics n = row_count;

  update gtk_items g set present = false, updated_at = now()
  where g.present and g.received_at is null and g.applied_at >= v_from + 7
    and not exists (select 1 from jsonb_array_elements(p -> 'items') x where x ->> 'it' = g.it_code);
  get diagnostics v_gone = row_count;

  -- 이지어드민 재고가 실제로 늘어난 것을 확인한 품목만 입고로 표시합니다. 사람이 되돌린 품목은 건드리지 않습니다.
  update gtk_items g set received_at = (r ->> 'at')::timestamptz, received_by = 'auto', updated_at = now()
  from jsonb_array_elements(coalesce(p -> 'received', '[]'::jsonb)) r
  where g.it_code = r ->> 'it' and g.received_at is null and g.received_by is null and g.shipped_on is not null and not g.returned;
  get diagnostics v_recv = row_count;

  insert into gtk_state (id, ran_at, ok, message, last_ok_at, count) values (1, v_run, true, null, v_run, n)
  on conflict (id) do update set ran_at = excluded.ran_at, ok = true, message = null, last_ok_at = excluded.last_ok_at, count = excluded.count;
  return jsonb_build_object('result', 'ok', 'items', n, 'received', v_recv, 'gone', v_gone);
end $$;

-- 화면에서 사람이 입고 확인, 되돌리기, 제외를 누를 때 씁니다.
create or replace function gtk_mark(p_it text, p_act text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if p_act = 'received' then update gtk_items set received_at = now(), received_by = 'manual', updated_at = now() where it_code = p_it;
  elsif p_act = 'undo' then update gtk_items set received_at = null, received_by = case when received_at is null then received_by else 'undo' end, excluded = false, updated_at = now() where it_code = p_it;
  elsif p_act = 'exclude' then update gtk_items set excluded = true, updated_at = now() where it_code = p_it;
  else raise exception '알 수 없는 동작입니다.'; end if;
  if not found then raise exception '품목을 찾지 못했습니다.'; end if;
end $$;

revoke all on function ingest_gtk(jsonb), gtk_mark(text, text) from public, anon;
grant execute on function ingest_gtk(jsonb), gtk_mark(text, text) to authenticated;
revoke all on gtk_items, gtk_state from anon, authenticated;
grant select on gtk_items, gtk_state to authenticated;
grant all on gtk_items, gtk_state to service_role;
