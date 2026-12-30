import '../model.js';
import { assertEquals } from 'jsr:@std/assert@1';
// deno-lint-ignore no-explicit-any
const M = (globalThis as any).DashModel;
const now = new Date('2026-12-30T06:00:00Z'); // 한국 시각 12월 30일 수요일 15시
const o = (id: string, at: string, status: string, x: Record<string, unknown> = {}, ix: Record<string, unknown> = {}) => ({ order_id: id, order_date: at, payment_date: status === 'N00' ? null : at, paid: status !== 'N00', canceled: false, payment_amount: 42800, buyer_name: '홍길동', depositor: '홍길동', pay_method: '카드', place_id: 'self', place_name: '', ...x,
  order_items: [{ item_code: id + '-01', product_code: 'P1', sku: '', product_name: '노엘 숄더백', option_value: '색상=블랙', quantity: 1, price: 42800, status, status_text: '', ...ix }] });

Deno.test('영업일은 주말을 빼고 센다', () => {
  assertEquals(M.bizDays('2026-12-25T04:00:00Z', now), 3);              // 금 → 수: 월, 화, 수
  assertEquals(M.bizDays('2026-12-29T16:00:00Z', now), 0);              // 한국 시각으로는 같은 수요일
  assertEquals(M.bizDays('2026-12-26T03:00:00Z', '2026-12-28T03:00:00Z'), 1); // 토 → 월
});
Deno.test('채널과 상태 묶음', () => {
  assertEquals([M.channel('NCHECKOUT', '네이버페이'), M.channel('kakao', ''), M.channel('self', ''), M.channel('', ''), M.channel('coupang', '쿠팡')], ['네이버', '카카오', '카페24', '카페24', '쿠팡']);
  assertEquals(['N00', 'N10', 'N22', 'N30', 'N40', 'C00', 'R30', 'E10'].map(M.group), ['입금전', '배송준비', '배송준비', '배송중', '배송완료', '취소', '반품', '교환']);
  assertEquals([M.claim('C40').fin, M.claim('C48').fin, M.claim('R30').act, M.claim('R34').next, M.claim('C00').next], [true, true, false, '환불 처리', '취소 승인']);
});
Deno.test('주문 상품을 재고에 잇는다: 자체코드, 바코드, 상품명+옵션 순서', () => {
  const stock = [{ code: '19127', barcode: 'BA3A19127', name: '노엘 숄더백 블랙', qty: 3 }, { code: '19124', barcode: 'BA3A19124', name: '노엘 숄더백 와인', qty: 2 }];
  const m = M.build({ now, stock, orders: [
    o('A', '2026-12-30T01:00:00Z', 'N10'),                                                   // 이름으로
    o('B', '2026-12-30T02:00:00Z', 'N10', {}, { sku: 'BA3A19124', product_name: '다른 이름', option_value: '' }), // 바코드로
    o('C', '2026-12-30T03:00:00Z', 'N10', {}, { sku: '19124', quantity: 2 }),                 // 코드로
    o('D', '2026-12-30T04:00:00Z', 'N10', {}, { product_name: '처음 보는 가방', option_value: '' })] });
  assertEquals(m.O.map((r: { p: string }) => r.p), ['x:처음보는가방', '19124', '19124', '19127']);
  assertEquals([m.need('19127'), m.left('19127'), m.need('19124'), m.left('19124'), m.left('x:처음보는가방')], [1, 2, 3, -1, null]);
  assertEquals(m.more('x:처음보는가방', 30, 21), null);
});
Deno.test('발송지연, 입금확인, 취소·반품, 매출, 추가주문', () => {
  const m = M.build({ now, stock: [{ code: '19127', barcode: '', name: '노엘 숄더백 블랙', qty: 1 }], incoming: [{ id: 7, code: '19127', name: '노엘 숄더백 블랙', qty: 5, eta: '2027-01-02', step: 3 }], orders: [
    o('late', '2026-12-24T03:00:00Z', 'N20'), o('new', '2026-12-30T03:00:00Z', 'N10', { place_id: 'NCHECKOUT' }),
    o('dep', '2026-12-29T03:00:00Z', 'N00', { depositor: '김영희' }), o('ret', '2026-12-28T03:00:00Z', 'R30', {}, { claim_reason: '변심' }),
    o('can', '2026-12-28T04:00:00Z', 'C40'), o('old', '2026-12-10T03:00:00Z', 'N40'), o('gone', '2026-12-30T02:00:00Z', 'N10', { canceled: true })] });
  const late = m.O.filter((r: { late: number }) => r.late);
  assertEquals(late.map((r: { oid: string; late: number }) => [r.oid, r.late]), [['late', 4]]);
  assertEquals(m.D.map((d: { id: string; dep: string; amt: number }) => [d.id, d.dep, d.amt]), [['dep', '김영희', 42800]]);
  assertEquals(m.C.map((c: { oid: string; next: string; act: boolean }) => [c.oid, c.next, c.act]), [['ret', '수거 대기', false]]);
  const today = m.days[29];
  assertEquals([today.k, today.w, today.t, today.by['네이버'], m.paidToday], ['2026-12-30', '수', 42800, 42800, 1]);
  assertEquals(m.days.find((d: { k: string }) => d.k === '2026-12-24').t, 42800);
  // 7일 판매 3개(late, new, ret. 취소된 주문 gone은 세지 않는다), 배송준비 2개
  assertEquals([m.P['19127'].week, m.need('19127'), m.left('19127'), m.incq('19127')], [3, 2, -1, 5]);
  assertEquals(m.more('19127', 30, 21), Math.ceil(3 / 7 * 51) + 1 - 5);
  assertEquals([m.lasts('19127'), m.urgent('19127', 30, 21)], [9, true]);
});
Deno.test('재고 파일에서 열을 찾아 읽는다', () => {
  const rows = [['이지어드민 재고현황'], ['상품코드', '바코드', '상품명', '옵션', '정상재고', '불량재고'], ['19124', 'BA3A19124', '노엘 숄더백 와인', '', '2', '0'], ['19127', 'BA3A19127', '노엘 숄더백 블랙', '', '1,204', '1'], ['', '', '', '', '', ''], ['19124', 'x', '중복', '', '9', '0'], ['19130', '', '루나', '', '없음', '']];
  const g = M.guessStock(rows);
  assertEquals(g, { head: 1, cols: { code: 0, barcode: 1, name: 2, qty: 4 } });
  assertEquals(M.stockRows(rows, g.head, g.cols), [{ code: '19124', barcode: 'BA3A19124', name: '노엘 숄더백 와인', qty: 2 }, { code: '19127', barcode: 'BA3A19127', name: '노엘 숄더백 블랙', qty: 1204 }]);
  assertEquals(M.guessStock([['a', 'b']]), null);
});
