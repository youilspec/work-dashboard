-- 네이버페이센터와 톡체크아웃 관리자 화면에서 읽어 온 문의, 발송지연, 미발송 주문의 발송기한, 취소·반품 건수를 받아 두는 자리입니다.
-- 0001_init.sql 다음에 실행합니다. 카페24 Q&A 초안(0002)과는 서로 독립이라 어느 쪽만 적용해도 됩니다.
-- 고객 이름, 아이디, 연락처, 주소는 받지도 저장하지도 않습니다. 문의 본문과 답변 본문은 별도 표(channel_texts)에 두고 등록된 계정만, 보존 기간 안에서만 읽습니다.

create table if not exists channel_items (
  channel text not null check (channel in ('naverpay', 'talkcheckout')),
  kind text not null check (kind in ('inquiry', 'delay', 'pending')),  -- pending: 아직 발송하지 않은 주문 (발송기한이 가까운지 보려고 받음)
  ext_key text not null,                 -- 채널의 문의번호나 주문번호를 한 방향으로 바꾼 값. 원래 번호는 저장하지 않습니다.
  tail text not null,                    -- 원래 번호의 끝 4자리 (관리자 화면에서 찾을 때 대조용)
  category text,                         -- 문의 유형 (배송, 상품, 교환 등)
  product text,                          -- 상품명
  title text,                            -- 문의 제목 (있을 때만, 80자까지)
  status text not null check (status in ('waiting', 'answered', 'delayed', 'pending')),
  opened_at timestamptz not null,        -- 문의: 접수 시각, 발송지연과 미발송: 결제 시각
  due_on date,                           -- 발송지연과 미발송: 관리자 화면에 적힌 발송기한
  closed_at timestamptz,                 -- 문의: 답변한 시각
  synced_at timestamptz not null,
  primary key (channel, kind, ext_key),
  check ((kind = 'delay') = (status = 'delayed')),
  check ((kind = 'pending') = (status = 'pending' and due_on is not null)),
  check ((status = 'answered') = (closed_at is not null))
);

-- 채널과 종류마다 마지막 수집 결과 한 줄. 정책을 만들지 않으므로 channel_status() 함수로만 읽습니다.
create table if not exists channel_state (
  channel text not null check (channel in ('naverpay', 'talkcheckout')),
  kind text not null check (kind in ('inquiry', 'delay', 'pending', 'claims')),  -- claims: 취소·반품·교환 건수만 (목록 없음)
  code text not null check (code in ('ok', 'reauth', 'error', 'partial', 'invalid')),
  message text,
  count int,                             -- 마지막으로 성공했을 때의 건수
  ran_at timestamptz not null,           -- 마지막 실행 시각 (성공이든 실패든)
  last_ok_at timestamptz,                -- 마지막으로 성공한 시각
  primary key (channel, kind)
);

alter table channel_items add column if not exists present boolean not null default true;  -- 마지막 성공 수집의 목록에 있었는가. 목록에서 빠져도 지우지 않고 false로만 바꿉니다.
alter table channel_state add column if not exists answered_from date;  -- 답변 완료 건을 조회한 실제 시작일 (임시 범위)
alter table channel_state add column if not exists answered_to date;
alter table channel_state add column if not exists verified boolean;     -- 발송지연: 지연 필터가 실제로 걸린 것을 확인했는가
alter table channel_state add column if not exists range_from date;   -- 문의: 마지막 성공 때 관리자 화면에 실제로 지정돼 있던 조회 시작일
alter table channel_state add column if not exists range_to date;     -- 문의: 조회 끝일
alter table channel_state add column if not exists counts jsonb;      -- claims: 마지막 성공 때의 취소, 반품, 교환 건수

-- 문의 본문과 답변 본문. 목록과 따로 두어 상세를 열 때만 한 건씩 읽습니다.
-- 자동 삭제는 없습니다. 보존 정책과 완전 수집 여부가 정해지기 전까지 목록에서 빠지거나 오래돼도 그대로 두고, 로그인한 계정이 지울 수 있는 기능도 없습니다.
-- 길이 제한(10000자)을 넘으면 앞부분만 두되, 원래 길이를 body_len, answer_len에 남겨 잘렸다는 것을 알 수 있게 합니다.
create table if not exists channel_texts (
  channel text not null,
  kind text not null,
  ext_key text not null,
  body text,
  answer text,
  body_len int,
  answer_len int,
  primary key (channel, kind, ext_key),
  foreign key (channel, kind, ext_key) references channel_items on delete cascade
);
alter table channel_texts add column if not exists body_len int;
alter table channel_texts add column if not exists answer_len int;
alter table channel_texts enable row level security;
drop policy if exists read_channel_texts on channel_texts;
create policy read_channel_texts on channel_texts for select to authenticated using (is_member());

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
  prev_ran timestamptz; today date := (p_run at time zone 'Asia/Seoul')::date; r_from date; r_to date; a_from date; a_to date; fv boolean; cap int := 10000;
  bad text; n int; msg text; cj jsonb;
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
    select string_agg(k, ', ') into bad from jsonb_object_keys(s) k where k not in ('channel', 'kind', 'status', 'message', 'range', 'answered_range', 'filter_verified', 'total', 'complete', 'items', 'counts');
    if bad is not null then raise exception '구역에 받지 않는 항목이 있습니다: %', bad; end if;
    if st is distinct from 'ok' then raise exception 'status는 ok, reauth, error, partial 중 하나여야 합니다.'; end if;
    if s -> 'complete' is distinct from 'true'::jsonb then raise exception '끝까지 읽었다는 표시(complete: true)가 없습니다.'; end if;
    if kd = 'claims' then
      -- 취소·반품·교환은 관리자 화면에 표시된 진행 중 건수만 받습니다. 주문이나 고객 정보는 받지 않습니다.
      cj := s -> 'counts';
      if s ? 'items' or s ? 'total' or s ? 'range' or s ? 'answered_range' or s ? 'filter_verified' then raise exception '취소·반품 구역에는 counts만 넣습니다.'; end if;
      if jsonb_typeof(cj) is distinct from 'object' then raise exception '취소·반품 건수(counts)가 없습니다.'; end if;
      select string_agg(k, ', ') into bad from jsonb_object_keys(cj) k where k not in ('cancel', 'return', 'exchange');
      if bad is not null then raise exception 'counts에 받지 않는 항목이 있습니다: %', bad; end if;
      if not (cj ? 'cancel' and cj ? 'return') then raise exception 'counts에는 cancel과 return이 꼭 있어야 합니다. 읽지 못했으면 0으로 채우지 말고 status를 error로 보냅니다.'; end if;
      if exists (select 1 from jsonb_each(cj) e where jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^\d{1,6}$') then raise exception 'counts의 값은 0 이상의 정수여야 합니다.'; end if;
      select sum(e.value::text::int) into n from jsonb_each(cj) e;
      insert into channel_state (channel, kind, code, message, count, ran_at, last_ok_at, counts) values (ch, kd, 'ok', null, n, p_run, p_run, cj)
      on conflict (channel, kind) do update set code = 'ok', message = null, count = excluded.count, ran_at = excluded.ran_at, last_ok_at = excluded.last_ok_at, counts = excluded.counts;
      return jsonb_build_object('channel', ch, 'kind', kd, 'result', 'replaced', 'count', n);
    end if;
    if s ? 'counts' then raise exception 'counts는 취소·반품 구역에만 넣습니다.'; end if;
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
      -- 답변 완료 건: 임시로 같은 약 2주(오차 허용). 답변 완료 건이 하나라도 있으면 실제로 조회한 기간을 answered_range로 따로 밝혀야 합니다.
      if s ? 'answered_range' then
        if coalesce(s #>> '{answered_range,from}', '') !~ '^\d{4}-\d\d-\d\d$' or coalesce(s #>> '{answered_range,to}', '') !~ '^\d{4}-\d\d-\d\d$' then raise exception '답변 완료 조회 기간(answered_range)이 날짜가 아닙니다.'; end if;
        if s #> '{answered_range,verified}' is distinct from 'true'::jsonb then raise exception '답변 완료 조회의 날짜 칸 실제 값을 확인했다는 표시(answered_range.verified)가 없습니다.'; end if;
        a_from := (s #>> '{answered_range,from}')::date; a_to := (s #>> '{answered_range,to}')::date;
        if a_to not between today - 1 and today or a_from not between today - 15 and today - 11 then
          raise exception '답변 완료 조회 기간이 약 2주가 아닙니다. (받은 값 %부터 %)', a_from, a_to; end if;
      elsif exists (select 1 from jsonb_array_elements(s -> 'items') i where i ->> 'status' = 'answered') then
        raise exception '답변 완료 건이 있는데 그 조회 기간(answered_range)이 없습니다.';
      end if;
      if s ? 'filter_verified' then raise exception '문의 구역에는 filter_verified를 넣지 않습니다.'; end if;
    elsif kd = 'pending' then
      -- 아직 발송하지 않은 주문 전체와 관리자 화면에 적힌 발송기한. 기한을 계산하지 않고 화면 값을 그대로 받습니다.
      if s ? 'range' or s ? 'answered_range' or s ? 'filter_verified' then raise exception '미발송 주문 구역에는 range와 filter_verified를 넣지 않습니다.'; end if;
    else
      if s ? 'range' or s ? 'answered_range' then raise exception '발송지연은 현재 목록 전체를 받으므로 range를 넣지 않습니다.'; end if;
      -- 지연 필터가 실제로 걸렸는지 확인했는가. 확인하지 못했으면 false로 보내고, 화면은 0건이어도 0건으로 확정하지 않습니다.
      if jsonb_typeof(s -> 'filter_verified') is distinct from 'boolean' then raise exception '발송지연 구역에는 지연 필터를 확인했는지(filter_verified: true 또는 false)를 꼭 적습니다.'; end if;
      fv := (s ->> 'filter_verified')::boolean;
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
      or (kd = 'pending' and (i ->> 'status' is distinct from 'pending' or i ->> 'due_on' is null))
      or ((i ->> 'status' = 'answered') <> (i ->> 'closed_at' is not null))
      or (i ? 'body' and jsonb_typeof(i -> 'body') not in ('string', 'null')) or (i ? 'answer' and jsonb_typeof(i -> 'answer') not in ('string', 'null'))
      or (i ->> 'answer' is not null and i ->> 'status' is distinct from 'answered')
      or (kd in ('delay', 'pending') and channel_clean(i ->> 'product', 80) is null)
      or (kd = 'inquiry' and coalesce(channel_clean(i ->> 'category', 20), channel_clean(i ->> 'product', 80), channel_clean(i ->> 'title', 80)) is null);
    if n is not null then raise exception '%번째 항목의 형식이 맞지 않습니다.', n; end if;

    select min(o) into n from jsonb_array_elements(s -> 'items') with ordinality x(i, o) where
      (i ->> 'opened_at')::timestamptz > p_run + interval '5 minutes'
      or (i ->> 'closed_at')::timestamptz < (i ->> 'opened_at')::timestamptz
      or (i ->> 'closed_at')::timestamptz > p_run + interval '5 minutes'
      or (kd = 'inquiry' and i ->> 'status' = 'waiting' and ((i ->> 'opened_at')::timestamptz at time zone 'Asia/Seoul')::date not between r_from - 1 and r_to + 1)
      -- 답변 완료 조회가 접수일 기준인지 답변일 기준인지 미확인이라, 둘 중 하나가 기간(앞뒤 하루 여유) 안이면 받습니다.
      or (kd = 'inquiry' and i ->> 'status' = 'answered' and ((i ->> 'opened_at')::timestamptz at time zone 'Asia/Seoul')::date not between a_from - 1 and a_to + 1
          and ((i ->> 'closed_at')::timestamptz at time zone 'Asia/Seoul')::date not between a_from - 1 and a_to + 1)
      or (kd in ('delay', 'pending') and (i ->> 'opened_at')::timestamptz < p_run - interval '90 days')
      or (kd = 'pending' and (i ->> 'due_on')::date not between ((i ->> 'opened_at')::timestamptz at time zone 'Asia/Seoul')::date and today + 60);
    if n is not null then raise exception '%번째 항목의 날짜가 받는 범위 밖입니다.', n; end if;

    select count(*) - count(distinct i ->> 'id') into n from jsonb_array_elements(s -> 'items') i;
    if n > 0 then raise exception '같은 번호가 두 번 들어 있습니다. 임의로 합치지 않고 받지 않습니다. (%건)', n; end if;

    -- 이번 목록에 없는 글은 지우지 않고 "목록에 없음"으로만 표시합니다. 본문도 그대로 둡니다.
    update channel_items c set present = false where c.channel = ch and c.kind = kd and c.present
      and not exists (select 1 from jsonb_array_elements(s -> 'items') i where c.ext_key = encode(sha256(convert_to(ch || ':' || kd || ':' || (i ->> 'id'), 'UTF8')), 'hex'));
    insert into channel_items (channel, kind, ext_key, tail, category, product, title, status, opened_at, due_on, closed_at, synced_at, present)
    select ch, kd, encode(sha256(convert_to(ch || ':' || kd || ':' || (i ->> 'id'), 'UTF8')), 'hex'), right(i ->> 'id', 4),
      channel_clean(i ->> 'category', 20), channel_clean(i ->> 'product', 80), channel_clean(i ->> 'title', 80),
      i ->> 'status', (i ->> 'opened_at')::timestamptz, (i ->> 'due_on')::date, (i ->> 'closed_at')::timestamptz, p_run, true
    from jsonb_array_elements(s -> 'items') i
    on conflict (channel, kind, ext_key) do update set tail = excluded.tail, category = excluded.category, product = excluded.product, title = excluded.title, status = excluded.status,
      opened_at = excluded.opened_at, due_on = excluded.due_on, closed_at = excluded.closed_at, synced_at = excluded.synced_at, present = true;
    get diagnostics n = row_count;
    -- 본문: 새로 온 값이 있으면 바꾸고, 이번에 오지 않은 칸은 이전 값을 그대로 둡니다.
    insert into channel_texts (channel, kind, ext_key, body, answer, body_len, answer_len)
    select ch, kd, encode(sha256(convert_to(ch || ':' || kd || ':' || (i ->> 'id'), 'UTF8')), 'hex'), channel_clean_body(i ->> 'body', cap), channel_clean_body(i ->> 'answer', cap),
      length(channel_clean_body(i ->> 'body', 1000000)), length(channel_clean_body(i ->> 'answer', 1000000))
    from jsonb_array_elements(s -> 'items') i where kd = 'inquiry' and coalesce(channel_clean_body(i ->> 'body', cap), channel_clean_body(i ->> 'answer', cap)) is not null
    on conflict (channel, kind, ext_key) do update set body = coalesce(excluded.body, channel_texts.body), body_len = case when excluded.body is null then channel_texts.body_len else excluded.body_len end,
      answer = coalesce(excluded.answer, channel_texts.answer), answer_len = case when excluded.answer is null then channel_texts.answer_len else excluded.answer_len end;
    insert into channel_state (channel, kind, code, message, count, ran_at, last_ok_at, range_from, range_to, answered_from, answered_to, verified) values (ch, kd, 'ok', null, n, p_run, p_run, r_from, r_to, a_from, a_to, fv)
    on conflict (channel, kind) do update set code = 'ok', message = null, count = excluded.count, ran_at = excluded.ran_at, last_ok_at = excluded.last_ok_at, range_from = excluded.range_from, range_to = excluded.range_to,
      answered_from = excluded.answered_from, answered_to = excluded.answered_to, verified = excluded.verified;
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
  if jsonb_typeof(p -> 'sections') is distinct from 'array' or jsonb_array_length(p -> 'sections') not between 1 and 8 then raise exception '형식 오류: sections는 1개에서 8개여야 합니다.'; end if;
  select count(*) into n from jsonb_array_elements(p -> 'sections') x where jsonb_typeof(x) is distinct from 'object'
    or x ->> 'channel' is null or x ->> 'channel' not in ('naverpay', 'talkcheckout') or x ->> 'kind' is null or x ->> 'kind' not in ('inquiry', 'delay', 'pending', 'claims');
  if n > 0 then raise exception '형식 오류: channel은 naverpay 또는 talkcheckout, kind는 inquiry, delay, pending, claims 중 하나여야 합니다.'; end if;
  select count(*) - count(distinct (x ->> 'channel') || ':' || (x ->> 'kind')) into n from jsonb_array_elements(p -> 'sections') x;
  if n > 0 then raise exception '형식 오류: 같은 채널과 종류가 두 번 들어 있습니다.'; end if;

  perform pg_advisory_xact_lock(hashtext('channel_feed'));
  for s in select * from jsonb_array_elements(p -> 'sections') loop
    outp := outp || channel_ingest_section(s, v_run);
  end loop;
  return jsonb_build_object('run_at', v_run, 'sections', outp);
end $$;

-- 삭제 함수는 두지 않습니다. 보존·복구 정책이 정해지기 전에는 로그인한 계정이 화면이나 API로 본문을 지울 길이 없어야 합니다.
-- (이전 초안의 channel_forget()은 등록 계정이면 누구나 모든 본문을 지울 수 있어 뺐습니다. 정리가 필요하면 프로젝트 소유자가 SQL Editor에서 직접 합니다.)
drop function if exists channel_forget();

drop function if exists channel_status();
-- 화면에 보여 줄 채널별 상태. 한 번도 받은 적이 없으면 never, 성공했지만 90분이 지났으면 stale입니다.
create or replace function channel_status()
returns table (channel text, kind text, state text, count int, ran_at timestamptz, last_ok_at timestamptz, message text, range_from date, range_to date, answered_from date, answered_to date, verified boolean, counts jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member() then raise exception 'permission denied'; end if;
  return query select c.c, k.k,
    case when t.code is null then 'never' when t.code = 'ok' and t.ran_at < now() - interval '90 minutes' then 'stale' else t.code end,
    t.count, t.ran_at, t.last_ok_at, t.message, t.range_from, t.range_to, t.answered_from, t.answered_to, t.verified, t.counts
  from (values ('naverpay'), ('talkcheckout')) c(c) cross join (values ('inquiry'), ('delay'), ('pending'), ('claims')) k(k)
  left join channel_state t on t.channel = c.c and t.kind = k.k order by 1, 2 desc;
end $$;

revoke all on function ingest_channels(jsonb), channel_status(), channel_ingest_section(jsonb, timestamptz), channel_clean(text, int), channel_clean_body(text, int) from public, anon, authenticated;
grant execute on function ingest_channels(jsonb), channel_status() to authenticated;
revoke all on channel_items, channel_state, channel_texts from anon, authenticated;
grant select on channel_items, channel_texts to authenticated;
grant all on channel_items, channel_state, channel_texts to service_role;
