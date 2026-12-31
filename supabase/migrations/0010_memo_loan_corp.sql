-- 메모, 대출금, 법인 정보를 두는 자리입니다. 0001_init.sql 다음에 실행합니다.
-- 실제 이름, 금액, 번호는 이 파일에 적지 않습니다. 데이터베이스에만 넣습니다.

create table if not exists memos (
  id bigint generated always as identity primary key,
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

-- 입금 한 건이 한 줄입니다. from_on은 이자를 세기 시작하는 날(이미 준 이자는 그날까지로 봄), cuts는 원금에서 빠진 금액입니다.
create table if not exists loans (
  id text primary key,
  lender text not null,
  company text not null,
  payer text not null,
  paid_on date not null,
  amount bigint not null check (amount > 0),
  rate numeric not null default 0.12 check (rate between 0 and 1),
  from_on date not null,
  closed_on date,
  cuts jsonb not null default '[]'::jsonb,
  unsure text,
  note text,
  check (from_on >= paid_on and (closed_on is null or closed_on >= paid_on))
);

-- 원금을 갚거나 이자를 준 내역입니다.
create table if not exists loan_pays (
  id text primary key,
  lender text not null,
  paid_on date not null,
  principal bigint not null default 0,
  interest bigint not null default 0,
  note text
);

create table if not exists corps (
  name text primary key,
  sort int not null default 0,
  biz_no text check (biz_no ~ '^[0-9]{3}-[0-9]{2}-[0-9]{5}$'),
  corp_no text check (corp_no ~ '^[0-9]{6}-[0-9]{7}$'),
  account text
);

alter table memos enable row level security;
alter table loans enable row level security;
alter table loan_pays enable row level security;
alter table corps enable row level security;
drop policy if exists read_memos on memos;
drop policy if exists add_memos on memos;
drop policy if exists del_memos on memos;
drop policy if exists read_loans on loans;
drop policy if exists read_loan_pays on loan_pays;
drop policy if exists read_corps on corps;
create policy read_memos on memos for select to authenticated using (is_member());
create policy add_memos on memos for insert to authenticated with check (is_member());
create policy del_memos on memos for delete to authenticated using (is_member());
create policy read_loans on loans for select to authenticated using (is_member());
create policy read_loan_pays on loan_pays for select to authenticated using (is_member());
create policy read_corps on corps for select to authenticated using (is_member());

revoke all on memos, loans, loan_pays, corps from anon, authenticated;
grant select, delete on memos to authenticated;
grant insert (body, created_at) on memos to authenticated;
grant select on loans, loan_pays, corps to authenticated;
grant all on memos, loans, loan_pays, corps to service_role;
notify pgrst, 'reload schema';
