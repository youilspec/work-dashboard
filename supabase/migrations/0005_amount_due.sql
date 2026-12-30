-- 입금 전 주문의 결제예정금액(상품 + 배송비 - 할인). 입금확인의 구매금액에 씁니다. 기존 줄은 비워 두고 다음 수집 때 채웁니다.
alter table orders add column if not exists amount_due numeric;
notify pgrst, 'reload schema';
