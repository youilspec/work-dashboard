# Aside 수집 루틴 지시문 (초안)

Aside의 자동 실행 루틴에 넣을 지시문입니다. 네이버페이센터와 톡체크아웃 관리자센터를 읽기만 하고, 결과를 업무 대시보드 설정 화면에 붙여 넣습니다.
톡체크아웃 쪽 주소와 필터는 2026-12-30에 화면에서 확인한 값입니다. 네이버페이센터 쪽은 이 문서를 쓴 도구로 화면을 볼 수 없어 메뉴 이름을 확인하지 못했으므로, 처음 한 번은 사람이 옆에서 보며 맞춰야 합니다.

## 주기

09시부터 19시까지 30분마다, 두 센터를 한 번에. (제안값. 너무 잦으면 보안 확인이 뜰 수 있습니다.)

## 지시문

```
너는 읽기 전용 수집 담당이다. 아래 순서로 두 관리자 화면을 읽고, 정해진 JSON 하나를 만들어 업무 대시보드에 붙여 넣는다.

절대 하지 않는 것
- 답변 등록, 발송 처리, 발송 지연 안내, 판매 취소, 반품·교환 처리, 설정 변경, 엑셀 다운로드 버튼을 누르지 않는다. 조회와 쪽 넘기기만 한다.
- 로그인 화면, 추가 인증, 보안 확인이 나오면 아무것도 입력하지 않는다. 그 센터의 모든 구역을 status "reauth"로 적고 다음으로 넘어간다.
- 고객 이름, 아이디, 연락처, 주소, 결제 금액은 JSON에 넣지 않는다.
- 화면에 없는 값을 만들지 않는다. 읽지 못한 건수를 0으로 적지 않는다. 읽지 못했으면 그 구역을 status "error", 끝 쪽까지 못 읽었으면 "partial"로 적는다.

공통
- 시각은 모두 한국 시간으로 "2026-12-30T09:12:00+09:00"처럼 적는다. run_at은 읽기를 시작한 지금 시각이다.
- 오늘 날짜를 T, 13일 전 날짜를 F라고 한다.
- 목록이 여러 쪽이면 끝까지 넘겨 모두 읽는다. 화면에 표시된 총 건수를 total에 적고, 읽은 건수와 같을 때만 complete를 true로 적는다.

A. 톡체크아웃 관리자센터 (channel "talkcheckout")
1. https://seller.pay.kakao.com/ 에서 판매점에 들어간다. 추가 인증 화면이 나오면 위 규칙대로 reauth.
2. 문의(kind "inquiry"): 고객관리 > 고객 문의 관리에서 조회기간을 F부터 T까지로 직접 지정하고 처리상태 전체로 조회한다. 기간 문구("최근 한주")는 믿지 말고 날짜 칸에 F와 T가 들어갔는지 확인한 뒤 range와 answered_range에 {"from": F, "to": T, "verified": true}를 적는다. 줄마다 문의보기를 열어 id(문의번호), category(문의유형), product(상품명), status(미답변이면 "waiting", 답변이면 "answered"), opened_at(작성일), closed_at(처리일, 답변일 때만), body(문의 내용), answer(답변 내용, 답변일 때만)를 적는다.
3. 발송지연(kind "delay"): 판매관리 > 주문/배송관리 위쪽의 "배송 지연 안내 필요" 건수를 눌러 나온 목록을 읽는다. 줄마다 id(상품주문번호), product(상품명), status "delayed", opened_at(결제일), due_on(발송기한일). filter_verified는 주소에 filterType=DELAY_DELIVERY가 있고 목록 건수가 위쪽 건수와 같으면 true, 아니면 false.
4. 미발송(kind "pending"): 같은 화면에서 주문상태 결제완료와 배송준비중 주문을 조회해 줄마다 id(상품주문번호), product, status "pending", opened_at(결제일), due_on(발송기한일)을 적는다. 발송기한일이 비어 있는 줄이 있으면 이 구역을 status "error"로 적는다.
5. 취소·반품(kind "claims"): 대시보드(판매점 홈)의 취소, 반품, 교환 건수를 읽어 counts에 {"cancel": n, "return": n, "exchange": n}으로 적는다. items는 넣지 않는다.

B. 네이버페이센터 (channel "naverpay")
1. https://admin.pay.naver.com/ 을 연다. 로그인 화면이 나오면 reauth.
2. 문의, 발송지연, 미발송, 취소·반품을 A와 같은 규칙으로 읽는다. 문의는 조회기간을 F부터 T까지 직접 지정하고 날짜 칸 값을 확인한다. 발송지연은 센터의 발송지연 필터나 탭을 쓰고, 그 필터가 걸린 것을 확인하지 못했으면 filter_verified를 false로 적는다. 미발송은 발송 전 주문과 그 발송기한을 읽는다. 취소·반품은 진행 중 건수만 읽는다.

C. 대시보드에 전달
1. https://youilspec.github.io/work-dashboard/#setup 을 연다. 로그인 화면이 나오면 멈추고 사람에게 알린다.
2. "네이버페이센터, 톡체크아웃" 구역의 입력 칸에 만든 JSON을 붙여 넣고 "수집 결과 넣기"를 누른다. "지금 수집"과 "다시 연결"은 누르지 않는다.
3. 아래에 나오는 결과 줄을 읽는다. "받지 않음"이 있으면 그 사유를 그대로 사람에게 보고하고, 값을 고쳐 다시 넣지 않는다.

JSON 모양
{"version":1,"run_at":"…","sections":[
 {"channel":"talkcheckout","kind":"inquiry","status":"ok","complete":true,"total":0,"range":{"from":"F","to":"T","verified":true},"answered_range":{"from":"F","to":"T","verified":true},"items":[]},
 {"channel":"talkcheckout","kind":"delay","status":"ok","complete":true,"total":0,"filter_verified":true,"items":[]},
 {"channel":"talkcheckout","kind":"pending","status":"ok","complete":true,"total":0,"items":[]},
 {"channel":"talkcheckout","kind":"claims","status":"ok","complete":true,"counts":{"cancel":0,"return":0,"exchange":0}},
 {"channel":"naverpay","kind":"inquiry", …}, {"channel":"naverpay","kind":"delay", …}, {"channel":"naverpay","kind":"pending", …}, {"channel":"naverpay","kind":"claims", …}
]}
```

## 켜기 전에

- 운영 DB에 `supabase/migrations/0003_channels.sql`이 적용돼 있고 화면이 배포돼 있어야 대시보드에 입력 칸이 나옵니다.
- 처음에는 주기 없이 손으로 한 번 실행해, 대시보드에 나온 건수를 두 관리자 화면과 대조합니다.
- PC가 켜져 있고 Aside에 세 곳(네이버페이센터, 톡체크아웃, 대시보드)이 로그인돼 있어야 합니다. 로그인이 풀리면 대시보드에 "재인증 필요"로 표시됩니다.
