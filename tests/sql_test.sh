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
insert into inquiries (board_no, article_no, title, created_at) values (6, 1, '문의', now());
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
[[ $ok == 1 ]] && echo "SQL 확인 모두 통과" || { echo "SQL 확인 실패"; exit 1; }
