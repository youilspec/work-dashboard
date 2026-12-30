-- 네이버페이센터와 톡체크아웃 관리자 화면에서 읽어 온 문의와 발송지연을 받아 두는 자리입니다.
-- 0001_init.sql 다음에 실행합니다. 카페24 Q&A 초안(0002)과는 서로 독립이라 어느 쪽만 적용해도 됩니다.
-- 고객 이름, 아이디, 연락처, 주소는 받지도 저장하지도 않습니다. 문의 본문과 답변 본문은 별도 표(channel_texts)에 두고 등록된 계정만, 보존 기간 안에서만 읽습니다.

create table if not exists channel_items (
  channel text not null check (channel in ('naverpay', 'talkcheckout')),
  kind text not null check (kind in ('inquiry', 'delay')),
  ext_key text not null,                 -- 채널의 문의번호나 주문번호를 한 방향으로 바꾼 값. 원래 번호는 저장하지 않습니다.
  tail text not null,                    -- 원래 번호의 끝 4자리 (관리자 화면에서 찾을 때 대조용)
  category text,                         -- 문의 유형 (배송, 상품, 교환 등)
  product text,                          -- 상품명
  title text,                            -- 문의 제목 (있을 때만, 80자까지)
  status text not null check (status in ('waiting', 'answered', 'delayed')),
  opened_at timestamptz not null,        -- 문의: 접수 시각, 발송지연: 결제 시각
  due_on date,                           -- 발송지연: 발송기한
  closed_at timestamptz,                 -- 문의: 답변한 시각
  synced_at timestamptz not null,
  primary key (channel, kind, ext_key),
  check ((kind = 'delay') = (status = 'delayed')),
  check ((status = 'answered') = (closed_at is not null))
);

-- 채널과 종류마다 마지막 수집 결과 한 줄. 정책을 만들지 않으므로 channel_status() 함수로만 읽습니다.
create table if not exists channel_state (
  channel text not null check (channel in ('naverpay', 'talkcheckout')),
  kind text not null check (kind in ('inquiry', 'delay')),
  code text not null check (code in ('ok', 'reauth', 'error', 'partial', 'invalid')),
  message text,
  count int,                             -- 마지막으로 성공했을 때의 건수
  ran_at timestamptz not null,           -- 마지막 실행 시각 (성공이든 실패든)
  last_ok_at timestamptz,                -- 마지막으로 성공한 시각
  primary key (channel, kind)
);

alter table channel_state add column if not exists range_from date;   -- 문의: 마지막 성공 때 관리자 화면에 실제로 지정돼 있던 조회 시작일
alter table channel_state add column if not exists range_to date;     -- 문의: 조회 끝일

-- 문의 본문과 답변 본문. 목록과 따로 두어 상세를 열 때만 한 건씩 읽습니다.
-- 목록에서 글이 빠지면 함께 지워지고(cascade), 마지막 성공 수집 후 7일이 지나면 읽히지 않고 다음 수신 때 지워집니다.
create table if not exists channel_texts (
  channel text not null,
  kind text not null,
  ext_key text not null,
  body text,
  answer text,
  primary key (channel, kind, ext_key),
  foreign key (channel, kind, ext_key) references channel_items on delete cascade
);
alter table channel_texts enable row level security;
drop policy if exists read_channel_texts on channel_texts;
create policy read_channel_texts on channel_texts for select to authenticated using (is_member() and exists (
  select 1 from channel_items i where i.channel = channel_texts.channel and i.kind = channel_texts.kind and i.ext_key = channel_texts.ext_key and i.synced_at > now() - interval '7 days'));

alter table channel_items enable row level security;
alter table channel_state enable row level security;
drop policy if exists read_channel_items on channel_items;
create policy read_channel_items on channel_items for select to authenticated using (is_member());

-- 글자 칸 정리: 줄바꿈과 제어문자를 없애고, 이메일, 전화번호, 9자리 이상 숫자는 가린 뒤 길이를 자릅니다.
create or replace function channel_clean(t text, n int) returns text
language sql immutable set search_path = public as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''),
    '[[:cntrl:]]+', ' ', 'g'),
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[가림]', 'g'),
    '\d{9,}', '[가림]', 'g'),
    '0\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}', '[가림]', 'g'),
    '\s+', ' ', 'g')), n), '')
$$;

drop function if exists channel_first_day(timestamptz);
-- 본문 정리: 줄바꿈은 남기고 다른 제어문자를 없앤 뒤, 이메일, 전화번호, 9자리 이상 숫자를 가리고 길이를 자릅니다.
create or replace function channel_clean_body(t text, n int) returns text
language sql immutable set search_path = public as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(replace(coalesce(t, ''), E'\r', ''),
    '[\x01-\x09\x0b-\x1f\x7f]+', ' ', 'g'),
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[가림]', 'g'),
    '\d{9,}', '[가림]', 'g'),
    '0\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}', '[가림]', 'g'),
    E'\n{3,}', E'\n\n', 'g')), n), '')
$$;

-- 한 구역(채널 + 종류)을 처리합니다. ingest_channels 안에서만 부릅니다.
create or replace function channel_ingest_section(s jsonb, p_run timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ch text := s ->> 'channel'; kd text := s ->> 'kind'; st text := s ->> 'status';
  prev_ran timestamptz; today date := (p_run at time zone 'Asia/Seoul')::date; r_from date; r_to date;
  bad text; n int; msg text;
begin
  select ran_at into prev_ran from channel_state where channel = ch and kind = kd;
  if prev_ran is not null and prev_ran >= p_run then
    return jsonb_build_object('channel', ch, 'kind', kd, 'result', 'skipped', 'message', '더 새로운 실행 결과가 이미 있어 넣지 않았습니다.');
  end if;

  -- 로그인 만료, 화면 오류, 끝까지 못 읽음: 기존 목록은 그대로 두고 상태만 남깁니다.
  if st in ('reauth', 'error', 'partial') then
    insert into channel_state (channel, kind, code, message, ran_at) values (ch, kd, st, channel_clean(s ->> 'message', 200), p_run)
    on conflict (channel, kind) do update set code = excluded.code, message = excluded.message, ran_at = excluded.ran_at;
    return jsonb_build_object('channel', ch, 'kind', kd, 'result', 'kept', 'message', st);
  end if;

  begin
    select string_agg(k, ', ') into bad from jsonb_object_keys(s) k where k not in ('channel', 'kind', 'status', 'message', 'range', 'total', 'complete', 'items');
    if bad is not null then raise exception '구역에 받지 않는 항목이 있습니다: %', bad; end if;
    if st is distinct from 'ok' then raise exception 'status는 ok, reauth, error, partial 중 하나여야 합니다.'; end if;
    if s -> 'complete' is distinct from 'true'::jsonb then raise exception '끝까지 읽었다는 표시(complete: true)가 없습니다.'; end if;
    if jsonb_typeof(s -> 'items') is distinct from 'array' then raise exception 'items가 목록이 아닙니다.'; end if;
    n := jsonb_array_length(s -> 'items');
    if n > 500 then raise exception '한 구역은 500건까지 받습니다. (%건)', n; end if;
    if jsonb_typeof(s -> 'total') is distinct from 'number' or (s ->> 'total')::numeric <> n then
      raise exception '관리자 화면에 표시된 건수(total)와 읽어 온 건수(%건)가 다릅니다.', n; end if;
    if kd = 'inquiry' then
      -- 조회 기간은 약 2주: 끝일은 오늘이나 어제, 시작일은 오늘에서 11일 전부터 15일 전 사이(13일 전이 기준, 하루 이틀 오차 허용).
      -- 화면의 "최근 1주" 같은 문구가 아니라 날짜 칸에 실제로 들어 있는 값을 읽어 확인했다는 표시(verified)가 있어야 합니다.
      if coalesce(s #>> '{range,from}', '') !~ '^\d{4}-\d\d-\d\d$' or coalesce(s #>> '{range,to}', '') !~ '^\d{4}-\d\d-\d\d$' then raise exception '문의 조회 기간(range.from, range.to)이 날짜가 아닙니다.'; end if;
      if s #> '{range,verified}' is distinct from 'true'::jsonb then raise exception '날짜 칸의 실제 값을 확인했다는 표시(range.verified)가 없습니다. 기간 문구만으로는 받지 않습니다.'; end if;
      r_from := (s #>> '{range,from}')::date; r_to := (s #>> '{range,to}')::date;
      if r_to not between today - 1 and today or r_from not between today - 15 and today - 11 then
        raise exception '문의 조회 기간이 약 2주가 아닙니다. 시작일은 %부터 % 사이, 끝일은 % 또는 %여야 합니다. (받은 값 %부터 %)', today - 15, today - 11, today - 1, today, r_from, r_to; end if;
    elsif s ? 'range' then raise exception '발송지연은 현재 목록 전체를 받으므로 range를 넣지 않습니다.';
    end if;

    select string_agg(distinct k, ', ') into bad from jsonb_array_elements(s -> 'items') i, lateral jsonb_object_keys(case when jsonb_typeof(i) = 'object' then i else '{}'::jsonb end) k
      where k not in ('id', 'category', 'product', 'title', 'status', 'opened_at', 'closed_at', 'due_on') and not (kd = 'inquiry' and k in ('body', 'answer'));
    if bad is not null then raise exception '받지 않는 항목이 들어 있습니다: %. 이름, 아이디, 연락처, 주소는 보내지 않습니다.', bad; end if;

    select min(o) into n from jsonb_array_elements(s -> 'items') with ordinality x(i, o) where
      jsonb_typeof(i) is distinct from 'object'
      or coalesce(i ->> 'id', '') !~ '^[A-Za-z0-9_-]{4,64}$'
      or coalesce(i ->> 'opened_at', '') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$'
      or (i ? 'closed_at' and jsonb_typeof(i -> 'closed_at') <> 'null' and i ->> 'closed_at' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$')
      or (i ? 'due_on' and jsonb_typeof(i -> 'due_on') <> 'null' and i ->> 'due_on' !~ '^\d{4}-\d\d-\d\d$')
      or (kd = 'inquiry' and coalesce(i ->> 'status', '') not in ('waiting', 'answered'))
      or (kd = 'delay' and i ->> 'status' is distinct from 'delayed')
      or ((i ->> 'status' = 'answered') <> (i ->> 'closed_at' is not null))
      or (i ? 'body' and jsonb_typeof(i -> 'body') not in ('string', 'null')) or (i ? 'answer' and jsonb_typeof(i -> 'answer') not in ('string', 'null'))
      or (i ->> 'answer' is not null and i ->> 'status' is distinct from 'answered')
      or (kd = 'delay' and channel_clean(i ->> 'product', 80) is null)
      or (kd = 'inquiry' and coalesce(channel_clean(i ->> 'category', 20), channel_clean(i ->> 'product', 80), channel_clean(i ->> 'title', 80)) is null);
    if n is not null then raise exception '%번째 항목의 형식이 맞지 않습니다.', n; end if;

    select min(o) into n from jsonb_array_elements(s -> 'items') with ordinality x(i, o) where
      (i ->> 'opened_at')::timestamptz > p_run + interval '5 minutes'
      or (i ->> 'closed_at')::timestamptz < (i ->> 'opened_at')::timestamptz
      or (i ->> 'closed_at')::timestamptz > p_run + interval '5 minutes'
      or (kd = 'inquiry' and ((i ->> 'opened_at')::timestamptz at time zone 'Asia/Seoul')::date not between r_from - 1 and r_to + 1)
      or (kd = 'delay' and (i ->> 'opened_at')::timestamptz < p_run - interval '90 days');
    if n is not null then raise exception '%번째 항목의 날짜가 받는 범위 밖입니다.', n; end if;

    select count(*) - count(distinct i ->> 'id') into n from jsonb_array_elements(s -> 'items') i;
    if n > 0 then raise exception '같은 번호가 두 번 들어 있습니다. 임의로 합치지 않고 받지 않습니다. (%건)', n; end if;

    delete from channel_items where channel = ch and kind = kd;
    insert into channel_items (channel, kind, ext_key, tail, category, product, title, status, opened_at, due_on, closed_at, synced_at)
    select ch, kd, encode(sha256(convert_to(ch || ':' || kd || ':' || (i ->> 'id'), 'UTF8')), 'hex'), right(i ->> 'id', 4),
      channel_clean(i ->> 'category', 20), channel_clean(i ->> 'product', 80), channel_clean(i ->> 'title', 80),
      i ->> 'status', (i ->> 'opened_at')::timestamptz, (i ->> 'due_on')::date, (i ->> 'closed_at')::timestamptz, p_run
    from jsonb_array_elements(s -> 'items') i;
    get diagnostics n = row_count;
    insert into channel_texts (channel, kind, ext_key, body, answer)
    select ch, kd, encode(sha256(convert_to(ch || ':' || kd || ':' || (i ->> 'id'), 'UTF8')), 'hex'), channel_clean_body(i ->> 'body', 4000), channel_clean_body(i ->> 'answer', 4000)
    from jsonb_array_elements(s -> 'items') i where kd = 'inquiry' and coalesce(channel_clean_body(i ->> 'body', 4000), channel_clean_body(i ->> 'answer', 4000)) is not null;
    insert into channel_state (channel, kind, code, message, count, ran_at, last_ok_at, range_from, range_to) values (ch, kd, 'ok', null, n, p_run, p_run, r_from, r_to)
    on conflict (channel, kind) do update set code = 'ok', message = null, count = excluded.count, ran_at = excluded.ran_at, last_ok_at = excluded.last_ok_at, range_from = excluded.range_from, range_to = excluded.range_to;
    return jsonb_build_object('channel', ch, 'kind', kd, 'result', 'replaced', 'count', n);
  exception when others then
    -- 이 구역에서 한 일은 모두 되돌려지고(기존 목록 유지), 실패했다는 사실만 남깁니다.
    msg := left(sqlerrm, 200);
    insert into channel_state (channel, kind, code, message, ran_at) values (ch, kd, 'invalid', msg, p_run)
    on conflict (channel, kind) do update set code = 'invalid', message = excluded.message, ran_at = excluded.ran_at;
    return jsonb_build_object('channel', ch, 'kind', kd, 'result', 'rejected', 'message', msg);
  end;
end $$;

-- 수집 결과를 받는 입구. 로그인한 등록 계정만 부를 수 있습니다.
create or replace function ingest_channels(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_run timestamptz; s jsonb; outp jsonb := '[]'::jsonb; bad text; n int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception '형식 오류: 맨 바깥은 객체여야 합니다.'; end if;
  if octet_length(p::text) > 2000000 then raise exception '형식 오류: 한 번에 받는 크기를 넘었습니다.'; end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(p) k where k not in ('version', 'run_at', 'sections');
  if bad is not null then raise exception '형식 오류: 받지 않는 항목 %', bad; end if;
  if p ->> 'version' is distinct from '1' then raise exception '형식 오류: version은 1이어야 합니다.'; end if;
  if coalesce(p ->> 'run_at', '') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$' then raise exception '형식 오류: run_at은 시간대가 붙은 시각이어야 합니다.'; end if;
  v_run := (p ->> 'run_at')::timestamptz;
  if v_run > now() + interval '5 minutes' or v_run < now() - interval '60 minutes' then raise exception '형식 오류: run_at이 지금과 너무 다릅니다. 한 시간 안에 읽은 결과만 받습니다.'; end if;
  if jsonb_typeof(p -> 'sections') is distinct from 'array' or jsonb_array_length(p -> 'sections') not between 1 and 4 then raise exception '형식 오류: sections는 1개에서 4개여야 합니다.'; end if;
  select count(*) into n from jsonb_array_elements(p -> 'sections') x where jsonb_typeof(x) is distinct from 'object'
    or x ->> 'channel' is null or x ->> 'channel' not in ('naverpay', 'talkcheckout') or x ->> 'kind' is null or x ->> 'kind' not in ('inquiry', 'delay');
  if n > 0 then raise exception '형식 오류: channel은 naverpay 또는 talkcheckout, kind는 inquiry 또는 delay여야 합니다.'; end if;
  select count(*) - count(distinct (x ->> 'channel') || ':' || (x ->> 'kind')) into n from jsonb_array_elements(p -> 'sections') x;
  if n > 0 then raise exception '형식 오류: 같은 채널과 종류가 두 번 들어 있습니다.'; end if;

  perform pg_advisory_xact_lock(hashtext('channel_feed'));
  -- 보존 기간(마지막 성공 수집 후 7일)이 지난 본문은 어느 채널 것이든 지웁니다.
  delete from channel_texts t using channel_items i where i.channel = t.channel and i.kind = t.kind and i.ext_key = t.ext_key and i.synced_at <= now() - interval '7 days';
  for s in select * from jsonb_array_elements(p -> 'sections') loop
    outp := outp || channel_ingest_section(s, v_run);
  end loop;
  return jsonb_build_object('run_at', v_run, 'sections', outp);
end $$;

-- 저장된 문의 본문과 답변 본문을 지금 모두 지웁니다(목록과 건수는 남김). 등록된 계정만 부를 수 있습니다.
create or replace function channel_forget() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_member() then raise exception 'permission denied'; end if;
  delete from channel_texts where true;
  get diagnostics n = row_count;
  return n;
end $$;

drop function if exists channel_status();
-- 화면에 보여 줄 채널별 상태. 한 번도 받은 적이 없으면 never, 성공했지만 90분이 지났으면 stale입니다.
create or replace function channel_status()
returns table (channel text, kind text, state text, count int, ran_at timestamptz, last_ok_at timestamptz, message text, range_from date, range_to date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  return query select c.c, k.k,
    case when t.code is null then 'never' when t.code = 'ok' and t.ran_at < now() - interval '90 minutes' then 'stale' else t.code end,
    t.count, t.ran_at, t.last_ok_at, t.message, t.range_from, t.range_to
  from (values ('naverpay'), ('talkcheckout')) c(c) cross join (values ('inquiry'), ('delay')) k(k)
  left join channel_state t on t.channel = c.c and t.kind = k.k order by 1, 2 desc;
end $$;

revoke all on function ingest_channels(jsonb), channel_status(), channel_ingest_section(jsonb, timestamptz), channel_clean(text, int), channel_clean_body(text, int), channel_forget() from public, anon, authenticated;
grant execute on function ingest_channels(jsonb), channel_status(), channel_forget() to authenticated;
revoke all on channel_items, channel_state, channel_texts from anon, authenticated;
grant select on channel_items, channel_texts to authenticated;
grant all on channel_items, channel_state, channel_texts to service_role;
