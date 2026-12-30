-- 업무 대시보드 데이터베이스. Supabase의 SQL Editor에 그대로 붙여 넣어 한 번 실행합니다.

-- 볼 수 있는 사람의 이메일 목록. 여기에 있는 로그인 계정만 데이터를 읽습니다.
create table if not exists app_users (email text primary key);

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_users where lower(email) = lower(auth.jwt() ->> 'email'))
$$;

create table if not exists orders (
  order_id text primary key,
  order_date timestamptz not null,
  payment_date timestamptz,
  paid boolean not null default false,
  canceled boolean not null default false,
  payment_amount numeric not null default 0,
  buyer_name text,
  depositor text,
  pay_method text,
  place_id text,
  place_name text,
  synced_at timestamptz not null default now()
);
create index if not exists orders_date on orders (order_date);

create table if not exists order_items (
  item_code text primary key,
  order_id text not null references orders on delete cascade,
  product_code text,
  sku text,
  product_name text,
  option_value text,
  quantity int not null default 1,
  price numeric not null default 0,
  status text,
  status_text text,
  carrier text,
  tracking_no text,
  claim_reason text
);
create index if not exists items_order on order_items (order_id);

create table if not exists stock (
  code text primary key,
  barcode text,
  name text not null,
  qty int not null,
  updated_at timestamptz not null default now()
);

create table if not exists incoming (
  id bigint generated always as identity primary key,
  code text,
  name text not null,
  qty int not null check (qty > 0),
  eta date,
  step int not null default 0 check (step between 0 and 4),
  note text,
  created_at timestamptz not null default now()
);

create table if not exists done_marks (
  key text primary key,
  done_by text,
  done_at timestamptz not null default now()
);

create table if not exists sync_log (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  ok boolean not null,
  message text,
  orders int
);

-- 카페24 토큰과 연결 확인용 값. 정책을 만들지 않으므로 로그인한 사람도 읽지 못하고 서버 함수만 씁니다.
create table if not exists cafe24_token (
  id int primary key check (id = 1),
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create table if not exists oauth_state (state text primary key, created_at timestamptz not null default now());

alter table app_users enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table stock enable row level security;
alter table incoming enable row level security;
alter table done_marks enable row level security;
alter table sync_log enable row level security;
alter table cafe24_token enable row level security;
alter table oauth_state enable row level security;

drop policy if exists read_orders on orders;
drop policy if exists read_items on order_items;
drop policy if exists read_stock on stock;
drop policy if exists all_incoming on incoming;
drop policy if exists all_done on done_marks;
create policy read_orders on orders for select to authenticated using (is_member());
create policy read_items on order_items for select to authenticated using (is_member());
create policy read_stock on stock for select to authenticated using (is_member());
create policy all_incoming on incoming for all to authenticated using (is_member()) with check (is_member());
create policy all_done on done_marks for all to authenticated using (is_member()) with check (is_member());

-- 재고 파일을 올리면 이전 재고를 한 번에 바꿉니다.
create or replace function replace_stock(rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  delete from stock where true;
  insert into stock (code, barcode, name, qty)
  select r ->> 'code', nullif(r ->> 'barcode', ''), r ->> 'name', (r ->> 'qty')::int
  from jsonb_array_elements(rows) r;
  get diagnostics n = row_count;
  return n;
end $$;

-- 설정 화면에 보여 줄 연결 상태. 토큰 자체는 내보내지 않습니다.
create or replace function dashboard_status()
returns table (connected boolean, refresh_expires_at timestamptz, last_run timestamptz, last_ok boolean, last_message text, last_orders int, stock_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  return query select
    exists (select 1 from cafe24_token t where t.refresh_expires_at > now()),
    (select t.refresh_expires_at from cafe24_token t),
    l.ran_at, l.ok, l.message, l.orders,
    (select max(s.updated_at) from stock s)
  from (select 1) x left join lateral (select * from sync_log order by id desc limit 1) l on true;
end $$;

revoke all on function replace_stock(jsonb), dashboard_status(), is_member() from public, anon;
grant execute on function replace_stock(jsonb), dashboard_status(), is_member() to authenticated;

-- 표를 읽고 쓸 기본 권한. 누가 어떤 줄을 볼 수 있는지는 위의 정책이 정합니다.
grant usage on schema public to authenticated, service_role;
grant select on orders, order_items, stock to authenticated;
grant select, insert, update, delete on incoming, done_marks to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
