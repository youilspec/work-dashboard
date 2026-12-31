-- 매달 반복되는 업무입니다. 정한 날짜(from_day~to_day) 동안만 할 일 맨 위에 뜨고, 완료는 달마다 따로 남깁니다.
-- to_day가 31이면 그 달 말일까지입니다. 실제 업무 이름은 이 파일에 적지 않습니다. 데이터베이스에만 넣습니다.
create table if not exists duties (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  title text not null check (length(btrim(title)) between 1 and 100),
  note text,
  from_day int not null check (from_day between 1 and 28),
  to_day int not null check (to_day between 1 and 31),
  sort int not null default 0,
  active boolean not null default true,
  check (to_day >= from_day)
);
create table if not exists duty_marks (
  duty_id text not null references duties (id) on delete cascade,
  ym text not null check (ym ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  done_at timestamptz not null default now(),
  primary key (duty_id, ym)
);
alter table duties enable row level security;
alter table duty_marks enable row level security;
drop policy if exists read_duties on duties;
drop policy if exists read_duty_marks on duty_marks;
drop policy if exists add_duty_marks on duty_marks;
drop policy if exists del_duty_marks on duty_marks;
create policy read_duties on duties for select to authenticated using (is_member());
create policy read_duty_marks on duty_marks for select to authenticated using (is_member());
create policy add_duty_marks on duty_marks for insert to authenticated with check (is_member());
create policy del_duty_marks on duty_marks for delete to authenticated using (is_member());
revoke all on duties, duty_marks from anon, authenticated;
grant select on duties to authenticated;
grant select, delete on duty_marks to authenticated;
grant insert (duty_id, ym) on duty_marks to authenticated;
grant all on duties, duty_marks to service_role;
notify pgrst, 'reload schema';
