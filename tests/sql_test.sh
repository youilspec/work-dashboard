#!/bin/bash
# 로컬 PostgreSQL에서 스키마와 접근 권한을 확인합니다. 사용법: tests/sql_test.sh <psql 접속 인자...>
set -euo pipefail
cd "$(dirname "$0")/.."
Q() { psql "$@" -v ON_ERROR_STOP=1 -qAt; }
P=("$@")
# Supabase가 미리 만들어 두는 역할과 auth.jwt()를 흉내 냅니다.
Q "${P[@]}" <<'SQL'
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists auth;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated; grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
SQL
Q "${P[@]}" -f supabase/migrations/0001_init.sql
Q "${P[@]}" -f supabase/migrations/0001_init.sql   # 두 번 실행해도 괜찮아야 합니다
Q "${P[@]}" -f supabase/migrations/0002_inquiries.sql
Q "${P[@]}" -f supabase/migrations/0002_inquiries.sql
Q "${P[@]}" <<'SQL'
insert into app_users values ('Owner@Example.com');
insert into orders (order_id, order_date, paid, payment_amount, buyer_name) values ('o1', now(), true, 42800, '홍길동');
insert into order_items (item_code, order_id, quantity) values ('o1-01', 'o1', 1);
insert into stock (code, name, qty) values ('old', '옛 재고', 1);
insert into cafe24_token values (1, 'a', 'r', now() + interval '1 hour', now() + interval '14 days');
insert into sync_log (ok, message, orders) values (true, '', 1);
insert into inquiries (board_no, article_no, title, created_at, secret) values (6, 1, '문의', now(), false);
insert into inquiry_state values (1, true, '', 1, now(), now());
SQL
as() { echo "set role $1; set request.jwt.claims = '$2'; $3" | psql "${P[@]}" -qAt 2>&1 || true; }
MEM='{"email":"owner@example.com"}'; OUT='{"email":"stranger@example.com"}'
ok=1; t() { if [[ "$2" == $3 ]]; then echo "  통과  $1"; else echo "  실패  $1: [$2]"; ok=0; fi; }
t "허용된 계정은 주문을 읽는다"            "$(as authenticated "$MEM" "select count(*) from orders join order_items using (order_id)")" "1"
t "다른 계정은 주문을 못 읽는다"            "$(as authenticated "$OUT" "select count(*) from orders")" "0"
t "로그인하지 않으면 주문을 못 읽는다"      "$(as anon '{}' "select count(*) from orders")" "0"
t "허용된 계정도 토큰은 못 읽는다"          "$(as authenticated "$MEM" "select count(*) from cafe24_token")" "0"
t "허용된 계정도 주문은 못 고친다"          "$(as authenticated "$MEM" "update orders set paid = false returning 1")" ""
t "다른 계정은 처리 표시를 못 남긴다"       "$(as authenticated "$OUT" "insert into done_marks (key) values ('x')")" "*row-level security*"
t "허용된 계정은 처리 표시를 남긴다"        "$(as authenticated "$MEM" "insert into done_marks (key) values ('x') returning key")" "x"
t "허용된 계정은 입고 예정을 추가한다"      "$(as authenticated "$MEM" "insert into incoming (name, qty) values ('가방', 3) returning step")" "0"
t "재고를 통째로 바꾼다"                    "$(as authenticated "$MEM" "select replace_stock('[{\"code\":\"1\",\"barcode\":\"\",\"name\":\"A\",\"qty\":5},{\"code\":\"2\",\"barcode\":\"B2\",\"name\":\"B\",\"qty\":0}]'); select string_agg(code || ':' || qty || ':' || coalesce(barcode, '-'), ',' order by code) from stock")" $'2\n1:5:-,2:0:B2'
t "다른 계정은 재고를 못 바꾼다"            "$(as authenticated "$OUT" "select replace_stock('[]')")" "*permission denied*"
t "로그인하지 않으면 재고 함수를 못 부른다" "$(as anon '{}' "select replace_stock('[]')")" "*permission denied*"
t "연결 상태는 토큰 없이 요약만 준다"       "$(as authenticated "$MEM" "select connected, last_ok, last_orders, stock_at is not null from dashboard_status()")" "t|t|1|t"
t "다른 계정은 연결 상태를 못 본다"         "$(as authenticated "$OUT" "select * from dashboard_status()")" "*permission denied*"
t "허용된 계정은 미답변 문의를 읽는다"        "$(as authenticated "$MEM" "select count(*) from inquiries")" "1"
t "다른 계정은 미답변 문의를 못 읽는다"      "$(as authenticated "$OUT" "select count(*) from inquiries")" "0"
t "허용된 계정도 문의를 넣거나 지우지 못한다" "$(as authenticated "$MEM" "delete from inquiries returning 1")" ""
t "문의 연결 상태를 요약으로 본다"            "$(as authenticated "$MEM" "select connected, message from inquiry_status()")" "t|"
t "다른 계정은 문의 연결 상태를 못 본다"      "$(as authenticated "$OUT" "select * from inquiry_status()")" "*permission denied*"

# ---- 미답변 글 목록 교체: 전부 되거나 전혀 안 되어야 합니다
SU() { psql "${P[@]}" -qAt -v ON_ERROR_STOP=1 "$@" 2>&1 || true; }
LIST="select coalesce(string_agg(article_no::text, ',' order by article_no), '') from inquiries"
# ROWS 시작 끝 [깨뜨릴 방법]: 가짜 글 목록을 JSON으로 만듭니다
ROWS() { python3 - "$1" "$2" "${3:-}" <<'PY'
import json, sys
a, b, bad = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
r = [{'board_no': 6, 'article_no': i, 'title': 't%d' % i, 'created_at': '2026-12-01T00:00:00Z', 'product_no': None, 'secret': False} for i in range(a, b)]
if bad == 'nodate': r[1500]['created_at'] = None
if bad == 'dup': r[1999]['article_no'] = r[0]['article_no']
if bad == 'badno': r[700]['article_no'] = 'abc'
if bad == 'nosecret': del r[1200]['secret']
print(json.dumps(r))
PY
}
SU -c "truncate inquiries, inquiry_state" >/dev/null
t "새 목록으로 바꾼다"                         "$(SU -c "select replace_inquiries('$(ROWS 1 4)', '2026-12-30T01:00:00Z'); $LIST; select ok, count from inquiry_state")" $'t\n1,2,3\nt|3'
t "로그인 계정은 교체 함수를 부를 수 없다"     "$(as authenticated "$MEM" "select replace_inquiries('[]', now())")" "*permission denied*"
t "로그인 계정은 실패 기록 함수도 못 부른다"   "$(as authenticated "$MEM" "select inquiry_failed('x', now())")" "*permission denied*"
# 도중 실패: 2,000건을 넣는 중간에 오류가 나는 목록들
for B in nodate dup badno nosecret; do
  echo "select replace_inquiries('$(ROWS 10 2010 $B)', '2026-12-30T02:00:00Z')" > /tmp/bad.sql
  t "도중 실패($B): 오류가 난다"               "$(SU -f /tmp/bad.sql | head -1)" "*ERROR*"
  t "도중 실패($B): 이전 목록과 상태가 그대로" "$(SU -c "$LIST; select ok, count, ran_at = '2026-12-30T01:00:00Z' from inquiry_state")" $'1,2,3\nt|3|t'
done
t "배열이 아닌 값은 거절하고 목록을 지우지 않는다" "$(SU -c "select replace_inquiries('{}', now())" | head -1; SU -c "$LIST")" $'*ERROR*\n1,2,3'
t "실패 기록은 목록과 마지막 성공을 남긴다"    "$(SU -c "select inquiry_failed('boom', '2026-12-30T03:00:00Z'); $LIST; select ok, message, count, last_ok_at = '2026-12-30T01:00:00Z' from inquiry_state")" $'t\n1,2,3\nf|boom|3|t'
t "더 오래된 수집 결과로는 덮어쓰지 않는다"    "$(SU -c "select replace_inquiries('$(ROWS 50 52)', '2026-12-30T02:30:00Z'); $LIST")" $'f\n1,2,3'
t "더 오래된 실패 기록도 덮어쓰지 않는다"      "$(SU -c "select inquiry_failed('old', '2026-12-30T02:30:00Z'); select message from inquiry_state")" $'f\nboom'
t "빈 목록으로 바꾸면 모두 비운다"             "$(SU -c "select replace_inquiries('[]', '2026-12-30T04:00:00Z'); $LIST; select ok, count from inquiry_state")" $'t\n\nt|0'
# 동시 실행: A가 3,000건으로 바꾸는 트랜잭션을 열어 둔 채 멈춰 있는 동안, 읽는 쪽과 두 번째 수집 B가 들어옵니다
SU -c "select replace_inquiries('$(ROWS 1 4)', '2026-12-30T05:00:00Z')" >/dev/null
echo "begin; select replace_inquiries('$(ROWS 1000 4000)', '2026-12-30T06:00:00Z'); select pg_sleep(3); commit;" > /tmp/a.sql
echo "select replace_inquiries('$(ROWS 5000 5500)', '2026-12-30T07:00:00Z')" > /tmp/b.sql
SU -f /tmp/a.sql >/dev/null & sleep 1
t "A가 진행 중일 때 읽으면 이전 목록 전체가 보인다" "$(SU -c "select count(*), min(article_no), max(article_no) from inquiries")" "3|1|3"
S=$(date +%s%N); SU -f /tmp/b.sql >/tmp/b.out & sleep 0.5
t "B는 A가 끝날 때까지 기다린다"               "$(SU -c "select count(*) from pg_locks where locktype = 'advisory' and not granted")" "1"
wait
t "B는 A가 끝난 뒤에 반영됐다"                 "$(( ($(date +%s%N) - S) / 1000000 > 1500 )) $(cat /tmp/b.out)" "1 t"
t "끝난 뒤에는 B의 목록만 온전히 남는다"       "$(SU -c "select count(*), min(article_no), max(article_no) from inquiries; select count, ran_at = '2026-12-30T07:00:00Z' from inquiry_state")" $'500|5000|5499\n500|t'
# 순서가 뒤집힌 경우: 더 새로운 수집이 먼저 잡고 있고, 더 오래된 수집이 뒤에 들어오면 버려집니다
echo "begin; select replace_inquiries('$(ROWS 7000 7100)', '2026-12-30T09:00:00Z'); select pg_sleep(2); commit;" > /tmp/a.sql
echo "select replace_inquiries('$(ROWS 8000 8050)', '2026-12-30T08:00:00Z')" > /tmp/b.sql
SU -f /tmp/a.sql >/dev/null & sleep 0.7; SU -f /tmp/b.sql >/tmp/b.out; wait
t "늦게 도착한 오래된 수집은 버린다"           "$(cat /tmp/b.out) $(SU -c "select count(*), min(article_no) from inquiries")" "f 100|7000"
# 여러 수집이 한꺼번에 몰려도 섞이지 않습니다 (k번째 수집은 k만 번대 글 200×k건)
for k in 1 2 3 4 5 6; do echo "select replace_inquiries('$(ROWS $((k*10000)) $((k*10000+200*k)))', '2026-12-30T1$k:00:00Z')" > /tmp/c$k.sql; done
for k in 3 6 1 5 2 4; do SU -f /tmp/c$k.sql >/dev/null & done; wait
t "여섯 개가 동시에 돌아도 가장 새로운 수집의 목록만 온전히 남는다" "$(SU -c "select count(distinct article_no / 10000), min(article_no / 10000), count(*) from inquiries")" "1|6|1200"
[[ $ok == 1 ]] && echo "SQL 확인 모두 통과" || { echo "SQL 확인 실패"; exit 1; }
