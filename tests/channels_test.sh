#!/bin/bash
# 로컬 PostgreSQL에서 채널 수신 함수와 접근 권한을 가짜 데이터로 확인합니다. 빈 데이터베이스에서 실행합니다.
# 사용법: tests/channels_test.sh <psql 접속 인자...>
set -euo pipefail
cd "$(dirname "$0")/.."
Q() { psql "$@" -v ON_ERROR_STOP=1 -qAt; }
P=("$@")
Q "${P[@]}" <<'SQL'
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists auth;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated; grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
SQL
Q "${P[@]}" -f supabase/migrations/0001_init.sql
Q "${P[@]}" -f supabase/migrations/0003_channels.sql
Q "${P[@]}" -f supabase/migrations/0003_channels.sql   # 두 번 실행해도 괜찮아야 합니다
Q "${P[@]}" <<'SQL'
insert into app_users values ('owner@example.com');
-- 가짜 데이터를 만드는 도우미. 시각은 모두 지금을 기준으로 합니다.
create schema tt; grant usage on schema tt to authenticated, anon;
create function tt.ts(h numeric) returns text language sql as $$ select to_char((now() - h * interval '1 hour') at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS') || '+09:00' $$;
create function tt.day(d int) returns text language sql as $$ select ((now() at time zone 'Asia/Seoul')::date - d)::text $$;
create function tt.q(id text, h numeric, x jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('id', id, 'category', '배송', 'product', '노엘 숄더백 와인', 'status', 'waiting', 'opened_at', tt.ts(h)) || x $$;
create function tt.d(id text, h numeric, x jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('id', id, 'product', '루나 하프문백 블랙', 'status', 'delayed', 'opened_at', tt.ts(h), 'due_on', tt.day(1)) || x $$;
create function tt.sec(ch text, kd text, items jsonb, x jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', ch, 'kind', kd, 'status', 'ok', 'complete', true, 'total', jsonb_array_length(items), 'items', items)
    || case when kd = 'inquiry' then jsonb_build_object('range', jsonb_build_object('from', tt.day(13), 'to', tt.day(0), 'verified', true)) else '{}' end || x $$;
create function tt.pay(secs jsonb, ago numeric default 0) returns jsonb language sql as $$ select jsonb_build_object('version', 1, 'run_at', tt.ts(ago), 'sections', secs) $$;
create function tt.snap() returns text language sql as $$ select coalesce(string_agg(left(channel, 1) || left(kind, 1) || tail || ':' || status, ',' order by channel, kind, tail), '') from channel_items $$;
create function tt.st(ch text, kd text) returns text language sql security definer as $$ select code || '/' || coalesce(count::text, '-') || '/' || (last_ok_at is not null) from channel_state where channel = ch and kind = kd $$;
grant execute on all functions in schema tt to authenticated, anon;
SQL
as() { echo "set role $1; set request.jwt.claims = '$2'; $3" | psql "${P[@]}" -qAt 2>&1 || true; }
MEM='{"email":"owner@example.com"}'; OUT='{"email":"stranger@example.com"}'
m() { as authenticated "$MEM" "$1"; }
ok=1; n=0; t() { n=$((n+1)); if [[ "$2" == $3 ]]; then echo "  통과  $1"; else echo "  실패  $1: [$2]"; ok=0; fi; }
RES="select string_agg((x->>'channel') || '/' || (x->>'kind') || '=' || (x->>'result'), ' ') from jsonb_array_elements(r->'sections') x"
ing() { m "with a as (select ingest_channels($1) r) select ($RES) from a"; }
why() { m "with a as (select ingest_channels($1) r) select r #>> '{sections,0,message}' from a"; }

echo "[접근 제어]"
t "로그인하지 않으면 넣지 못한다"            "$(as anon '{}' "select ingest_channels(tt.pay('[]'))")" "*permission denied*"
t "등록되지 않은 계정은 넣지 못한다"          "$(as authenticated "$OUT" "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('naverpay','inquiry','[]'))))")" "*permission denied*"
t "등록되지 않은 계정은 상태를 못 본다"       "$(as authenticated "$OUT" "select * from channel_status()")" "*permission denied*"
t "내부 함수는 로그인한 계정도 직접 못 부른다" "$(m "select channel_ingest_section('{}', now())")" "*permission denied*"
t "받은 적이 없으면 네 칸 모두 never (0건이 아님)" "$(m "select string_agg(channel || '/' || kind || '=' || state || '/' || coalesce(count::text, '없음'), ' ') from channel_status()")" "naverpay/inquiry=never/없음 naverpay/delay=never/없음 talkcheckout/inquiry=never/없음 talkcheckout/delay=never/없음"

echo "[정상 수신]"
A="tt.pay(jsonb_build_array(tt.sec('naverpay','inquiry', jsonb_build_array(tt.q('NQ-0001', 5), tt.q('NQ-0002', 30, '{\"status\":\"answered\"}'::jsonb || jsonb_build_object('closed_at', tt.ts(2))))), tt.sec('naverpay','delay', jsonb_build_array(tt.d('2026122912345671', 60))), tt.sec('talkcheckout','inquiry','[]')), 0.2)"
t "세 구역을 받아 통째로 바꾼다"              "$(ing "$A")" "naverpay/inquiry=replaced naverpay/delay=replaced talkcheckout/inquiry=replaced"
t "저장된 목록"                               "$(m "select tt.snap()")" "nd5671:delayed,ni0001:waiting,ni0002:answered"
t "상태: 받은 구역은 ok, 0건도 연결된 0건, 안 받은 구역은 never" "$(m "select string_agg(left(channel,1) || left(kind,1) || '=' || state || '/' || coalesce(count::text, '없음'), ' ') from channel_status()")" "ni=ok/2 nd=ok/1 ti=ok/0 td=never/없음"
t "원래 번호는 저장하지 않는다"               "$(m "select count(*) from channel_items where ext_key ~ '2026122912345671|NQ-' or ext_key !~ '^[0-9a-f]{64}$'")" "0"
t "등록되지 않은 계정은 목록을 못 읽는다"     "$(as authenticated "$OUT" "select count(*) from channel_items")" "0"
t "로그인하지 않으면 목록을 못 읽는다"        "$(as anon '{}' "select count(*) from channel_items")" "*permission denied*"
t "등록 계정도 목록을 직접 고치지 못한다"     "$(m "delete from channel_items returning 1")" "*permission denied*"
t "등록 계정도 상태 표를 직접 못 읽는다"      "$(m "select count(*) from channel_state")" "*permission denied*"
t "이메일, 전화번호, 긴 숫자는 가리고 80자로 자른다" "$(psql "${P[@]}" -qAt -c "select channel_clean(E'문의 a.b@ex.com 010-1234-5678\n주문 2026122912345671 ' || repeat('가', 100), 80) ~ '^문의 \[가림\] \[가림\] 주문 \[가림\] 가+$', length(channel_clean(repeat('가', 100), 80))")" "t|80"

echo "[실패와 재인증: 기존 목록 보존]"
t "재인증 필요가 오면 목록은 그대로, 상태만 reauth" "$(ing "tt.pay(jsonb_build_array(jsonb_build_object('channel','naverpay','kind','inquiry','status','reauth','message','로그인 화면으로 이동됨')), 0.1)"); $(m "select tt.snap(), tt.st('naverpay','inquiry')")" "naverpay/inquiry=kept; nd5671:delayed,ni0001:waiting,ni0002:answered|reauth/2/true"
t "한 번도 성공한 적 없는 채널의 재인증은 건수 없이 남는다" "$(ing "tt.pay(jsonb_build_array(jsonb_build_object('channel','talkcheckout','kind','delay','status','reauth')), 0.09)"); $(m "select tt.st('talkcheckout','delay')")" "talkcheckout/delay=kept; reauth/-/false"
B() { echo "tt.pay(jsonb_build_array(tt.sec('naverpay','delay', $1 ${2:+, $2})), ${3:-0.05})"; }
keep="nd5671:delayed,ni0001:waiting,ni0002:answered"
rej() { t "$1" "$(ing "$2") $(m "select tt.snap()")" "naverpay/delay=rejected $keep"; }
rej "끝까지 못 읽은 결과(complete 없음)는 받지 않는다"  "$(B "jsonb_build_array(tt.d('A-1001', 3))" "'{\"complete\":false}'")"
rej "화면 건수(total)와 읽은 건수가 다르면 받지 않는다" "$(B "jsonb_build_array(tt.d('A-1001', 3))" "'{\"total\":5}'" 0.04)"
rej "같은 번호가 두 번이면 합치지 않고 받지 않는다"     "$(B "jsonb_build_array(tt.d('A-1001', 3), tt.d('A-1001', 4))" "" 0.03)"
rej "이름 같은 받지 않는 항목이 있으면 받지 않는다"     "$(B "jsonb_build_array(tt.d('A-1001', 3, '{\"buyer_name\":\"홍길동\"}'))" "" 0.02)"
t "거절 사유에 고객 값은 없고 항목 이름만 남는다"       "$(m "select message from channel_status() where channel = 'naverpay' and kind = 'delay'")" "받지 않는 항목이 들어 있습니다: buyer_name.*"
rej "시간대 없는 시각은 받지 않는다"                    "$(B "jsonb_build_array(tt.d('A-1001', 3, '{\"opened_at\":\"2026-12-30 10:00:00\"}'))" "" 0.015)"
rej "없는 날짜(13월)는 받지 않는다"                     "$(B "jsonb_build_array(tt.d('A-1001', 3, '{\"due_on\":\"2026-13-40\"}'))" "" 0.012)"
rej "90일보다 오래된 결제 건은 받지 않는다"             "$(B "jsonb_build_array(tt.d('A-1001', 24 * 91))" "" 0.011)"
rej "발송지연 구역에 문의 상태가 섞이면 받지 않는다"    "$(B "jsonb_build_array(tt.d('A-1001', 3, '{\"status\":\"waiting\"}'))" "" 0.010)"
rej "501건은 받지 않는다"                               "$(B "(select jsonb_agg(tt.d('A-' || g, 3)) from generate_series(1000, 1500) g)" "" 0.009)"
t "거절된 뒤 상태는 invalid이고 마지막 성공 건수는 남는다" "$(m "select tt.st('naverpay','delay')")" "invalid/1/true"
C() { echo "tt.pay(jsonb_build_array(tt.sec('talkcheckout','inquiry', $1 ${2:+, $2})), ${3:-0.05})"; }
R() { echo "jsonb_build_object('range', jsonb_build_object('from', tt.day($1), 'to', tt.day($2), 'verified', ${3:-true}))"; }
t "기간 오차 허용: 시작일 15일 전, 11일 전, 끝일 어제는 받는다" "$(ing "$(C "'[]'" "$(R 15 0)" 0.0500)") $(ing "$(C "'[]'" "$(R 11 0)" 0.0495)") $(ing "$(C "'[]'" "$(R 13 1)" 0.0490)")" "talkcheckout/inquiry=replaced talkcheckout/inquiry=replaced talkcheckout/inquiry=replaced"
t "실제로 지정된 기간을 상태에 남긴다"                  "$(m "select range_from = tt.day(13)::date, range_to = tt.day(1)::date from channel_status() where channel = 'talkcheckout' and kind = 'inquiry'")" "t|t"
t "시작일이 16일 전이거나 10일 전이면 받지 않는다"      "$(ing "$(C "'[]'" "$(R 16 0)" 0.0480)") $(ing "$(C "'[]'" "$(R 10 0)" 0.0475)")" "talkcheckout/inquiry=rejected talkcheckout/inquiry=rejected"
t "최근 1주로 남은 기간(6일 전부터)은 받지 않는다"      "$(ing "$(C "'[]'" "$(R 6 0)" 0.0470)")" "talkcheckout/inquiry=rejected"
t "끝일이 그저께면 받지 않는다"                         "$(ing "$(C "'[]'" "$(R 13 2)" 0.0465)")" "talkcheckout/inquiry=rejected"
t "날짜 칸의 실제 값을 확인했다는 표시가 없으면 받지 않는다" "$(ing "$(C "'[]'" "$(R 13 0 false)" 0.0460)") $(m "select message from channel_status() where channel = 'talkcheckout' and kind = 'inquiry'")" "talkcheckout/inquiry=rejected *range.verified*"
t "지정 기간보다 이틀 넘게 오래된 문의가 섞여 오면 조용히 버리지 않고 받지 않는다" "$(ing "$(C "jsonb_build_array(tt.q('K-0001', 24 * 16))" "" 0.04)")" "talkcheckout/inquiry=rejected"
t "경계: 양 끝 시간 포함 여부가 미확인이라 시작일 하루 전 글까지는 받고, 이틀 전 글은 받지 않는다" "$(ing "$(C "jsonb_build_array(tt.q('K-0001', 0, jsonb_build_object('opened_at', tt.day(14) || 'T00:00:00+09:00')))" "" 0.036)") $(ing "$(C "jsonb_build_array(tt.q('K-0001', 0, jsonb_build_object('opened_at', tt.day(15) || 'T23:59:59+09:00')))" "" 0.034)")" "talkcheckout/inquiry=replaced talkcheckout/inquiry=rejected"
t "답변 완료인데 답변 시각이 없으면 받지 않는다"        "$(ing "$(C "jsonb_build_array(tt.q('K-0001', 3, '{\"status\":\"answered\"}'))" "" 0.03)")" "talkcheckout/inquiry=rejected"
t "거절돼도 이전에 성공한 목록은 지워지지 않고 상태만 바뀐다" "$(m "select tt.st('talkcheckout','inquiry')")" "invalid/1/true"
t "한 구역이 거절돼도 다른 구역은 정상 반영된다" "$(ing "tt.pay(jsonb_build_array(tt.sec('talkcheckout','inquiry', jsonb_build_array(tt.q('K-0009', 2))), tt.sec('naverpay','delay', jsonb_build_array(tt.d('A-1001', 3)), '{\"total\":9}')), 0.008)") $(m "select tt.snap()")" "talkcheckout/inquiry=replaced naverpay/delay=rejected nd5671:delayed,ni0001:waiting,ni0002:answered,ti0009:waiting"

t "예전 기간(이전 29일)으로 읽은 결과는 받지 않는다" "$(ing "$(C "'[]'" "$(R 29 0)" 0.006)")" "talkcheckout/inquiry=rejected"
echo "[순서, 형식, 동시 실행]"
t "더 오래된 실행 결과는 넣지 않는다"         "$(ing "tt.pay(jsonb_build_array(tt.sec('talkcheckout','inquiry','[]')), 0.5)") $(m "select tt.snap() ~ 'ti0009'")" "talkcheckout/inquiry=skipped t"
t "한 시간보다 오래된 결과는 통째로 거절"     "$(m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('talkcheckout','inquiry','[]')), 2))")" "*run_at*"
t "미래 시각의 결과는 통째로 거절"            "$(m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('talkcheckout','inquiry','[]')), -1))")" "*run_at*"
t "모르는 채널은 통째로 거절"                 "$(m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('coupang','inquiry','[]'))))")" "*channel*"
t "같은 채널과 종류가 두 번이면 통째로 거절"  "$(m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('naverpay','delay','[]'), tt.sec('naverpay','delay','[]'))))")" "*두 번*"
t "바깥에 받지 않는 항목이 있으면 통째로 거절" "$(m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('naverpay','delay','[]'))) || '{\"cookie\":\"x\"}')")" "*받지 않는 항목*"
t "통째로 거절된 뒤에도 목록은 그대로"        "$(m "select tt.snap()")" "nd5671:delayed,ni0001:waiting,ni0002:answered,ti0009:waiting"
# 서로 다른 목록 두 개를 동시에 넣는다: 어느 한쪽의 완전한 목록만 남아야 한다
( m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('naverpay','delay', (select jsonb_agg(tt.d('X-' || g, 3)) from generate_series(1001, 1300) g))), 0.002))" >/dev/null ) &
( m "select ingest_channels(tt.pay(jsonb_build_array(tt.sec('naverpay','delay', (select jsonb_agg(tt.d('Y-' || g, 3)) from generate_series(1001, 1200) g))), 0.001))" >/dev/null ) &
wait
t "동시에 두 번 넣어도 한쪽의 완전한 목록만 남는다" "$(m "select count(*) in (200, 300), count(*) = (select count from channel_status() where channel = 'naverpay' and kind = 'delay') from channel_items where channel = 'naverpay' and kind = 'delay'")" "t|t"
psql "${P[@]}" -qAt -c "update channel_state set code = 'ok', ran_at = now() - interval '2 hours', last_ok_at = now() - interval '2 hours' where channel = 'talkcheckout' and kind = 'inquiry'"
t "성공 후 90분이 지나면 stale로 바뀐다 (건수는 마지막 성공 기준)" "$(m "select state || '/' || count from channel_status() where channel = 'talkcheckout' and kind = 'inquiry'")" "stale/1"
echo "[문의 본문과 답변: 비공개 저장, 보존, 삭제]"
N() { echo "tt.pay(jsonb_build_array(tt.sec('naverpay','$1', $2)), $3)"; }
ANS="jsonb_build_object('status', 'answered', 'closed_at', tt.ts(2), 'answer', '가짜 답변입니다.')"
TX="jsonb_build_array(tt.q('NQ-0001', 5, jsonb_build_object('body', E'가짜 문의 본문입니다.\\n연락처 010-1234-5678, 메일 a@b.co')), tt.q('NQ-0002', 30, $ANS || '{\"body\":\"가짜 문의 둘\"}'), tt.q('NQ-0003', 4))"
t "본문과 답변이 든 문의를 받는다"                     "$(sleep 1.1; ing "$(N inquiry "$TX" 0)")" "naverpay/inquiry=replaced"
t "등록 계정은 본문과 답변을 읽고, 연락처와 메일은 가려져 있다" "$(m "select count(*), bool_or(body ~ '010|@'), bool_or(body like '%[가림]%'), count(answer) from channel_texts")" "2|f|t|1"
t "목록 표에는 본문 칸이 없다"                         "$(psql "${P[@]}" -qAt -c "select count(*) from information_schema.columns where table_name = 'channel_items' and column_name in ('body', 'answer')")" "0"
t "등록되지 않은 계정은 본문을 못 읽는다"              "$(as authenticated "$OUT" "select count(*) from channel_texts")" "0"
t "로그인하지 않으면 본문을 못 읽는다"                 "$(as anon '{}' "select count(*) from channel_texts")" "*permission denied*"
t "등록 계정도 본문을 직접 고치지 못한다"              "$(m "update channel_texts set body = 'x' returning 1")" "*permission denied*"
t "답변 전인데 답변 본문이 있으면 받지 않는다"         "$(sleep 1.1; ing "$(N inquiry "jsonb_build_array(tt.q('NQ-0001', 5, '{\"answer\":\"x\"}'))" 0)")" "naverpay/inquiry=rejected"
t "발송지연에 본문이 있으면 받지 않는다"               "$(sleep 1.1; ing "$(N delay "jsonb_build_array(tt.d('A-1001', 3, '{\"body\":\"x\"}'))" 0)")" "naverpay/delay=rejected"
t "본문을 받아도 이름이나 아이디는 여전히 받지 않는다" "$(sleep 1.1; ing "$(N inquiry "jsonb_build_array(tt.q('NQ-0001', 5, '{\"body\":\"x\",\"buyer_id\":\"abc\"}'))" 0)")" "naverpay/inquiry=rejected"
t "거절된 뒤에도 본문은 그대로"                        "$(m "select count(*) from channel_texts")" "2"
t "4000자를 넘는 본문은 잘라서 둔다"                   "$(sleep 1.1; ing "$(N inquiry "jsonb_build_array(tt.q('NQ-0001', 5, jsonb_build_object('body', repeat('가', 5000))), tt.q('NQ-0002', 30, $ANS))" 0)") $(m "select max(length(body)) from channel_texts")" "naverpay/inquiry=replaced 4000"
t "목록에서 빠진 글의 본문은 함께 지워진다"            "$(sleep 1.1; ing "$(N inquiry "jsonb_build_array(tt.q('NQ-0002', 30, $ANS))" 0)") $(m "select count(*), count(body), count(answer) from channel_texts")" "naverpay/inquiry=replaced 1|0|1"
psql "${P[@]}" -qAt -c "update channel_items set synced_at = now() - interval '8 days' where channel = 'naverpay' and kind = 'inquiry'"
t "마지막 성공 수집 후 7일이 지나면 본문이 읽히지 않는다" "$(m "select count(*) from channel_texts")" "0"
t "다른 구역 결과만 들어와도 기한 지난 본문은 지워진다" "$(sleep 1.1; ing "$(N delay "'[]'" 0)") $(psql "${P[@]}" -qAt -c "select count(*) from channel_texts")" "naverpay/delay=replaced 0"
t "본문 모두 삭제: 등록 계정만 할 수 있고 목록은 남는다" "$(sleep 1.1; ing "$(N inquiry "$TX" 0)") $(as authenticated "$OUT" "select channel_forget()" | grep -o 'permission denied') $(m "select channel_forget()") $(psql "${P[@]}" -qAt -c "select (select count(*) from channel_texts), (select count(*) from channel_items where channel = 'naverpay' and kind = 'inquiry')")" "naverpay/inquiry=replaced permission denied 2 0|3"
echo "$n개 확인"; [[ $ok == 1 ]] && echo "채널 수신 확인 모두 통과" || { echo "채널 수신 확인 실패"; exit 1; }
