# 업무 대시보드

카페24 주문, 입금확인, 발송지연, 취소·반품, 재고, 중국 구매 입고 예정을 한 화면에서 보는 페이지입니다.

- 화면: 이 저장소의 `index.html` (GitHub Pages로 엽니다). 비밀 값은 들어 있지 않습니다.
- 데이터와 비밀 값: Supabase (로그인, 데이터베이스, 카페24 수집 함수)

`config.js`가 비어 있으면 가짜 데이터로 화면만 보여 주는 예시 모드로 열립니다.

## 지금 되는 것과 아직 안 되는 것

| 항목 | 상태 |
|---|---|
| 카페24 주문, 매출, 입금전, 발송지연, 취소·반품 | 10분마다 자동 수집 |
| 이지어드민 재고 | 설정 화면에서 재고 엑셀을 올리거나 표를 붙여 넣기 |
| 중국 구매 (GlobalTopK) | 평일 13시·19시 재고 동기화 뒤 신청내역을 읽어 반영. GTK 밖의 물량은 직접 추가 |
| 네이버페이센터·톡체크아웃 문의, 발송지연 | 초안. 관리자 화면에서 읽은 결과를 받는 자리만 준비, 운영 미적용 (`docs/channel-feed.md`) |
| 할 일 (슬랙 해야 할 일) | 수집 루틴이 30분마다 읽어 반영. 대시보드에서 완료한 것은 다음 수집 때 슬랙에도 반영. 마감일과 대기·진행중·보류는 대시보드에만 저장 |

카페24에서 네이버페이, 카카오로 들어온 주문은 카페24 주문 목록에 함께 잡히므로 채널 표시와 함께 보입니다.

## 설치 순서

비밀번호와 키는 아래에 적힌 자리에만 직접 넣고, 저장소나 채팅에는 적지 않습니다.

### 1. Supabase 프로젝트

1. supabase.com에서 프로젝트를 만듭니다 (지역은 Seoul).
2. SQL Editor에 `supabase/migrations/0001_init.sql` 내용을 붙여 넣고 실행합니다. 이어서 `0005_amount_due.sql`을 실행하고, 중국 구매 자동 수집을 쓰면 `0004_gtk.sql`, 슬랙 할 일을 쓰면 `0006_todos.sql`과 `0007_todo_status.sql`도 실행합니다. 메모, 대출금, 법인 정보 영역은 `0010_memo_loan_corp.sql`과 `0011_corp_contact.sql`을, 매달 업무는 `0012_duties.sql`을 실행한 뒤 실제 자료를 데이터베이스에만 직접 넣습니다.
3. Authentication > Users에서 본인 계정을 만들고, Authentication 설정에서 새 가입(sign up)을 끕니다.
4. SQL Editor에서 볼 수 있는 사람을 등록합니다: `insert into app_users values ('본인 이메일');`

### 2. 카페24 앱

1. 카페24 개발자센터(developers.cafe24.com)에서 앱을 만듭니다.
2. 권한은 "주문 읽기"(mall.read_order) 하나만 고릅니다.
3. Redirect URI에 `https://<프로젝트 주소>.supabase.co/functions/v1/cafe24-auth` 를 넣습니다.
4. Client ID와 Client Secret을 확인합니다.

### 3. 수집 함수 올리기

Supabase CLI로 올립니다.

```
supabase login
supabase link --project-ref <프로젝트 주소>
supabase secrets set CAFE24_MALL_ID=<쇼핑몰 아이디> CAFE24_CLIENT_ID=<값> CAFE24_CLIENT_SECRET=<값> CRON_SECRET=<직접 정한 긴 임의 문자열> SITE_URL=<대시보드 주소>
supabase functions deploy cafe24-auth cafe24-sync
```

그다음 `supabase/cron.example.sql`의 두 자리를 채워 SQL Editor에서 실행하면 10분마다 수집합니다. 값을 채운 내용은 저장소에 올리지 않습니다.

### 4. 화면 연결

1. `config.js`에 Supabase의 Project URL과 공개용 키(anon 또는 publishable)를 넣습니다. 이 두 값은 공개되어도 되는 값이고, 로그인한 등록 계정만 데이터를 읽습니다. `service_role` 키와 카페24 Secret은 절대 넣지 않습니다.
2. 저장소 Settings > Pages에서 `main` 브랜치를 게시합니다.
3. 대시보드에 로그인해 설정 > "카페24 연결"을 누르고, 쇼핑몰 대표 운영자 계정으로 동의합니다.
4. "지금 수집"을 눌러 주문이 들어오는지 확인합니다.
5. 설정에서 이지어드민 재고 엑셀을 올립니다. 상품코드, 상품명, 재고 수량 열을 자동으로 찾고, 틀리면 고를 수 있습니다.

## 알아 둘 점

- 카페24 연결은 수집이 2주 넘게 멈추면 끊깁니다. 설정 화면에 끊기는 날짜가 보이고, "다시 연결"로 복구합니다.
- 주문 상품과 재고는 자체 품목코드(이지어드민 상품코드 또는 바코드), 그다음 상품명+옵션 순서로 잇습니다. 카페24 품목의 자체 품목코드에 이지어드민 상품코드를 넣어 두면 가장 정확합니다.
- 발송지연은 결제 후 영업일 2일이 지난 배송 전 주문입니다. 공휴일은 계산하지 않습니다.
- 추가주문 = 올림(7일 판매 ÷ 7 × (확보 일수 + 도착 21일)) − 남은재고 − 입고 예정.
- 처리 표시(체크)는 이 대시보드 안의 표시일 뿐, 카페24의 주문 상태를 바꾸지 않습니다.
- 카페24의 실제 응답으로는 아직 확인하지 못했습니다. 필드 이름이 다르면 `supabase/functions/_shared/core.ts`의 `mapOrder`만 고치면 됩니다.

## 테스트

```
deno test --allow-read tests/          # 수집 로직과 화면 계산
tests/sql_test.sh -h <호스트> -U postgres <빈 데이터베이스>   # 접근 권한 (로컬 PostgreSQL)
```
