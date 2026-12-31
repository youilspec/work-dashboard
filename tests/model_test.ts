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
    o('dep', '2026-12-29T03:00:00Z', 'N00', { depositor: '김영희', payment_amount: 0, amount_due: 37000 }), o('ret', '2026-12-28T03:00:00Z', 'R30', {}, { claim_reason: '변심' }),
    o('can', '2026-12-28T04:00:00Z', 'C40'), o('old', '2026-12-10T03:00:00Z', 'N40'), o('gone', '2026-12-30T02:00:00Z', 'N10', { canceled: true })] });
  const late = m.O.filter((r: { late: number }) => r.late);
  assertEquals(late.map((r: { oid: string; late: number }) => [r.oid, r.late]), [['late', 4]]);
  assertEquals(m.D.map((d: { id: string; dep: string; amt: number | null; got: number }) => [d.id, d.dep, d.amt, d.got]), [['dep', '김영희', 37000, 0]]);
  // 구매금액을 아직 받지 못한 주문은 0원이 아니라 비워 둔다
  assertEquals(M.build({ now, orders: [o('x', '2026-12-29T03:00:00Z', 'N00', { payment_amount: 0 })] }).D[0].amt, null);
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

const run = { connected: true, last_run: now.toISOString(), last_ok: false };
Deno.test('인증 실패는 연결 플래그가 참이어도 로그인과 허용 IP 확인을 안내한다', () => {
  for (const message of ['카페24가 인증을 거절했습니다. 설정에서 다시 연결해 주세요.', '카페24 연결이 만료되었습니다.',
    '카페24 인증 실패 (400) invalid_grant', '카페24 로그인 실패', '카페24 조회 실패 (403) IP not allowed',
    '카페24 조회 실패 (401)', '2차 인증 필요']) {
    const a = M.syncAlert({ ...run, last_message: message + ' SENSITIVE' }, +now);
    assertEquals(a.kind, 'login', message);
    assertEquals(a.title.includes('로그인 실패'), true);
    assertEquals(a.help.includes('허용 IP'), true);
    assertEquals(JSON.stringify(a).includes('SENSITIVE'), false);
  }
});
Deno.test('접근 거부와 권한, 서버 장애는 IP 변경이나 로그인 실패로 단정하지 않는다', () => {
  for (const [last_message, kind] of [
    ['카페24 조회 실패 (403) insufficient_scope', 'scope'], ['카페24 조회 실패 (403)', 'access'],
    ['카페24 인증 실패 (500)', 'other'], ['카페24 인증 실패 (429)', 'other'], ['network failed', 'other'],
    ['The+scope+added+by+Cafe24+Developers+is+invalid.', 'scope']
  ]) assertEquals(M.syncAlert({ ...run, last_message }, +now).kind, kind);
});
Deno.test('정상 수집 후 경고를 해제하고 미연결 및 30분 이상 지연은 별도로 표시한다', () => {
  const ok = { ...run, last_ok: true, last_message: '카페24 로그인 실패', last_orders: 0 };
  assertEquals(M.syncAlert(ok, +now + 30 * 60000 - 1), null);
  assertEquals(M.syncAlert(ok, +now + 30 * 60000).kind, 'late');
  assertEquals(M.syncAlert({ ...ok, connected: false }, +now).kind, 'offline');
  assertEquals(M.syncAlert({ connected: true, last_ok: null, last_run: null }, +now), null);
});

Deno.test('최근 30일 문의를 제목 없이 표시하고 답변 완료와 처리중은 미답변 수에서 뺀다', () => {
  const dates = ['2026-11-30T14:59:59Z','2026-11-30T15:00:00Z','2026-12-29T05:00:00Z','2026-12-30T01:00:00Z','2026-12-30T15:00:00Z'];
  const rows = dates.map((created_at,i) => ({ board_no:6, article_no:i, title:'SENSITIVE', created_at, reply_status:['N','N','P','C','N'][i] }));
  const list = M.inquiries(rows,now);
  assertEquals(list.map((q: {label:string})=>q.label),['답변 완료','처리중','미답변']);
  assertEquals(list.filter((q:{status:string})=>q.status==='N').length,1);
  assertEquals(JSON.stringify(list).includes('SENSITIVE'),false);
});

// ---- 네이버페이센터, 톡체크아웃 수신 결과
const fi = (channel: string, kind: string, n: number, x: Record<string, unknown> = {}) => ({ channel, kind, ext_key: `${channel}${kind}${n}`.padEnd(24, '0'), tail: '000' + n, status: kind === 'delay' ? 'delayed' : 'waiting', product: '가방', opened_at: '2026-12-30T01:00:00Z', ...x });
const fs = (channel: string, kind: string, state: string, x: Record<string, unknown> = {}) => ({ channel, kind, state, count: 0, ran_at: '2026-12-30T05:50:00Z', last_ok_at: state === 'ok' ? '2026-12-30T05:50:00Z' : null, message: '', ...x });
Deno.test('받은 적 없는 채널은 0건이 아니라 미연결이다', () => {
  const f = M.feed([], [], now);
  assertEquals(Object.values(f.st).map((s: any) => [s.channel, s.kind, s.state, s.count, f.label(s, 0)]), ['naverpay', 'talkcheckout'].flatMap(c => ['inquiry', 'delay', 'pending', 'claims'].map(k => [c, k, 'never', null, '미연결'])));
  assertEquals(f.rows, []);
});
Deno.test('연결된 채널의 0건과 미연결을 구분하고, 상태별 표현에 건수 기준 시각을 붙인다', () => {
  const f = M.feed([fi('naverpay', 'inquiry', 1), fi('talkcheckout', 'delay', 2), fi('talkcheckout', 'inquiry', 3)],
    [fs('naverpay', 'inquiry', 'ok', { count: 1 }), fs('naverpay', 'delay', 'ok'), fs('talkcheckout', 'delay', 'reauth', { last_ok_at: '2026-12-30T01:00:00Z', message: '추가 인증' }), fs('talkcheckout', 'inquiry', 'error')], now);
  const L = (k: string, n: number) => f.label(f.st[k], n);
  assertEquals([L('naverpay:inquiry', 1), L('naverpay:delay', 0), L('talkcheckout:delay', 1), L('talkcheckout:inquiry', 0)], ['1건', '0건', '재인증 필요 (12.30 10:00 기준 1건)', '수집 실패']);
  assertEquals(L('naverpay:inquiry', 3).includes('전 기준'), false);
  assertEquals(M.feed([], [fs('naverpay', 'inquiry', 'stale', { last_ok_at: '2026-12-30T03:00:00Z' })], now).label({ state: 'stale', okAt: '2026-12-30T03:00:00Z' }, 2), '2건 (3시간 전 기준)');
  // 성공한 적 없는 칸(수집 실패)의 줄은 보여 주지 않고, 재인증 전 마지막으로 성공한 목록은 남긴다
  assertEquals(f.rows.map((r: any) => [r.ch, r.kind, r.tail]), [['네이버', 'inquiry', '0001'], ['카카오', 'delay', '0002']]);
  assertEquals([f.bad(f.st['naverpay:delay']), f.bad(f.st['talkcheckout:delay']), f.bad(f.st['talkcheckout:inquiry'])], [false, true, true]);
});
Deno.test('채널은 받은 값 그대로 나누고, 같은 상품과 제목이어도 합치지 않는다', () => {
  const f = M.feed([fi('naverpay', 'inquiry', 1, { title: '같은 제목' }), fi('talkcheckout', 'inquiry', 1, { title: '같은 제목' }), fi('naverpay', 'inquiry', 2, { title: '같은 제목' }), fi('coupang', 'inquiry', 9)],
    [fs('naverpay', 'inquiry', 'ok'), fs('talkcheckout', 'inquiry', 'ok')], now);
  assertEquals(f.rows.length, 3);
  assertEquals(new Set(f.rows.map((r: any) => r.id)).size, 3);
  assertEquals(f.rows.map((r: any) => r.ch).sort(), ['네이버', '네이버', '카카오']);
});
Deno.test('실제 조회 기간은 따로 담기고 채널 이름을 덮어쓰지 않는다', () => {
  const f = M.feed([], [fs('talkcheckout', 'inquiry', 'ok', { range_from: '2026-12-16', range_to: '2026-12-30' })], now);
  assertEquals([f.st['talkcheckout:inquiry'].to, f.st['talkcheckout:inquiry'].rf, f.st['talkcheckout:inquiry'].rt, f.st['naverpay:inquiry'].rf], ['톡체크아웃 관리자', '2026-12-16', '2026-12-30', null]);
});
Deno.test('지연 필터를 확인하지 못한 발송지연은 0건이어도 0건이라고 하지 않는다', () => {
  const f = M.feed([], [fs('naverpay', 'delay', 'ok', { verified: false }), fs('talkcheckout', 'delay', 'ok', { verified: true })], now);
  assertEquals([f.label(f.st['naverpay:delay'], 0), f.label(f.st['naverpay:delay'], 2), f.label(f.st['talkcheckout:delay'], 0)], ['미확정, 필터 미검증', '2건, 필터 미검증', '0건']);
  assertEquals([f.sure(f.st['naverpay:delay']), f.sure(f.st['talkcheckout:delay'])], [false, true]);
});
Deno.test('마지막 수집 목록에 없는 글은 지우지 않고 따로 표시한다', () => {
  const f = M.feed([fi('naverpay', 'inquiry', 1), fi('naverpay', 'inquiry', 2, { present: false })], [fs('naverpay', 'inquiry', 'ok', { count: 1, answered_from: '2026-12-17', answered_to: '2026-12-30' })], now);
  assertEquals(f.rows.map((r: any) => r.here), [true, false]);
  assertEquals([f.st['naverpay:inquiry'].af, f.st['naverpay:inquiry'].at2], ['2026-12-17', '2026-12-30']);
});

Deno.test('미발송 주문은 발송기한이 오늘·내일이거나 지났을 때만 임박이고, 취소·반품은 건수만 글로 보여 준다', () => {
  const d = (n: number) => M.dayKey(+now + n * 864e5);
  const f = M.feed([fi('naverpay', 'pending', 1, { status: 'pending', due_on: d(-1) }), fi('naverpay', 'pending', 2, { status: 'pending', due_on: d(1) }), fi('naverpay', 'pending', 3, { status: 'pending', due_on: d(2) })],
    [fs('naverpay', 'pending', 'ok', { count: 3 }), fs('naverpay', 'claims', 'ok', { count: 2, counts: { cancel: 0, return: 2 } }), fs('talkcheckout', 'claims', 'reauth', { counts: { cancel: 1, return: 0, exchange: 3 } })], now);
  assertEquals(f.rows.map((r: any) => f.soon(r)), [true, true, false]);
  assertEquals(f.rows.map((r: any) => f.dueText(r.due)), ['기한 1일 지남', '내일까지', '2일 남음']);
  assertEquals(f.label(f.st['naverpay:claims'], 0), '취소 0 · 반품 2');
  assertEquals(f.label(f.st['talkcheckout:claims'], 0).startsWith('재인증 필요'), true);
  assertEquals(f.label(f.st['talkcheckout:pending'], 0), '미연결');
});

// ---- 글로벌TOPK(GTK) 중국 구매
const gt = (n: number, code: string, x: Record<string, unknown> = {}) => ({ it_code: 'IT' + String(2612000000000 + n), gr_code: 'GR' + n, barcode: 'BA3A' + code, name: '몰리 우븐 토트백 블랙', ordered: 100, qty: 100, bad: null, status: '입고대기', returned: false, excluded: false, present: true, applied_at: '2026-12-28T20:59:29+09:00', ...x });
const bag = (n: number) => Array.from({ length: n }, (_, i) => o('G' + i, '2026-12-28T03:00:00Z', 'N30', {}, { product_name: '몰리 우븐 토트백' }));
Deno.test('GTK 물량은 검수 전에는 지난 양품률로, 검수 뒤에는 확정 수량으로 세고 반품·제외·입고분은 뺀다', () => {
  const m = M.build({ now, stock: [{ code: '19220', name: '몰리 우븐 토트백 블랙', qty: 74 }], orders: bag(51), gtk: [
    gt(1, '19220', { ordered: 120, qty: 120, tracking: '1' }),
    gt(2, '19220', { qty: 80, bad: 20, status: '출고완료', shipped_on: '2026-12-18', received_at: '2026-12-21T04:00:00Z' }),
    gt(3, '19220', { returned: true }), gt(4, '19220', { excluded: true }),
    gt(5, '19246', { name: '새 상품', qty: 100, bad: 10, status: '검수완료', wh_in_at: '2026-12-29T01:00:00Z' })] });
  assertEquals(m.G.map((g: any) => [g.p, g.q, g.sure, g.step]).sort(), [['19220', 96, false, 1], ['x:새상품', 90, true, 2]]);
  assertEquals(m.GR.length, 1);
  assertEquals([m.incq('19220'), m.left('19220'), m.lasts('19220')], [96, 74, 23]);
  assertEquals(m.more('19220', 30, 21), Math.ceil(51 / 7 * 51) - 74 - 96);
  // 12/28 신청: 9~14일 뒤 출고, 출고 다음 날까지. 74개는 10일 뒤 떨어져 늦게 오면 약 3일 빈다
  const g = m.inc('19220'); assertEquals([g.eta1, g.eta], ['2027-01-06', '2027-01-12']);
  assertEquals(m.runout('19220'), { n: 10, day: '2027-01-09', gap: [0, 3] });
  assertEquals(m.orderBy('19220', 30, 21), '2027-01-01');
});
Deno.test('GTK 도착 예상은 주말을 넘기고, 예상일이 지나면 도착일을 말하지 않는다', () => {
  assertEquals(M.gtkEta({ shipped_on: '2027-01-08' }), ['2027-01-08', '2027-01-11']);
  const m = M.build({ now, stock: [], orders: [], gtk: [gt(1, '19220', { status: '출고완료', shipped_on: '2026-12-24', bad: 0 }), gt(2, '19220', { present: false })] });
  assertEquals(m.G.map((g: any) => [g.late, g.lost, g.eta]), [[false, true, '2027-01-12'], [true, false, null]]);
});

// ---- 할 일(슬랙)
Deno.test('할 일은 첫 줄을 제목으로, (~1/3)을 기한으로 읽고 해를 넘겨도 맞춘다', () => {
  const l = M.todos([
    { id: 'Sa01', body: '날짜 회신', created_at: '2026-12-29T03:00:00Z' },
    { id: 'Sa02', body: '세금계산서 2건(A-1) 승인 (~1/3) (메일 링크)', links: [{ text: '메일 링크', url: 'https://mail.google.com/x' }, { text: '나쁜 링크', url: 'javascript:alert(1)' }], created_at: '2026-12-29T04:00:00Z' },
    { id: 'Sa03', body: '송금 필요\n청구키: PM1', created_at: '2026-12-30T01:00:00Z' },
    { id: 'Sa04', body: '급여 확정 (~12/30)', created_at: '2026-12-24T01:00:00Z' },
    { id: 'Sa05', body: '지난 일 (~12/1)', created_at: '2026-12-02T01:00:00Z', done_at: '2026-12-29T01:00:00Z', done_by: 'dash', want: 'done' }], now);
  assertEquals(l.map((x: any) => [x.id, x.title, x.due, x.hot]), [['Sa05', '지난 일', '2026-12-01', false], ['Sa04', '급여 확정', '2026-12-30', true], ['Sa02', '세금계산서 2건(A-1) 승인', '2027-01-03', false], ['Sa03', '송금 필요', null, false], ['Sa01', '날짜 회신', null, false]]);
  assertEquals(l[2].links.map((x: any) => x.url), ['https://mail.google.com/x']);
  assertEquals([l[0].by, l[0].wait], ['dash', 'done']);
});
Deno.test('할 일은 대시보드에서 정한 마감일이 먼저이고 지운 마감일은 문구로 되살리지 않는다', () => {
  const at = '2026-12-29T03:00:00Z', l = M.todos([
    { id: 'a', body: '문구 기한 (~1/3)', created_at: at }, { id: 'b', body: '직접 정함 (~1/3)', due_set: true, due_on: '2027-01-02', slack_due: '2027-01-09', created_at: at },
    { id: 'c', body: '지움 (~1/3)', due_set: true, due_on: null, slack_due: '2027-01-09', created_at: at }, { id: 'd', body: '슬랙 날짜', slack_due: '2027-01-04', created_at: at }], now);
  assertEquals(l.map((x: any) => [x.id, x.due]), [['b', '2027-01-02'], ['a', '2027-01-03'], ['d', '2027-01-04'], ['c', null]]);
});
Deno.test('할 일은 보류를 맨 뒤로, 마감일이 같으면 진행중을 먼저 둔다', () => {
  const at = '2026-12-29T03:00:00Z', l = M.todos([
    { id: 'hold', body: 'ㄱ', status: 'hold', due_set: true, due_on: '2026-12-01', created_at: at }, { id: 'wait', body: 'ㄴ', status: 'wait', created_at: '2026-12-30T01:00:00Z' },
    { id: 'doing', body: 'ㄷ', status: 'doing', created_at: at }, { id: 'odd', body: 'ㄹ', status: '이상한 값', due_set: true, due_on: '2026-12-30', created_at: at }, { id: 'done', body: 'ㅁ', status: 'doing', done_at: at, due_set: true, due_on: '2026-12-01', created_at: at }], now);
  assertEquals(l.map((x: any) => [x.id, x.st, x.hot]), [['done', 'done', false], ['odd', 'wait', true], ['doing', 'doing', false], ['wait', 'wait', false], ['hold', 'hold', false]]);
});
Deno.test('입금확인은 이름이나 금액이 어긋난 입금만 사유와 함께 보인다', () => {
  const d = (id: string, who: string, amt: number | null, x = {}) => ({ id, who, dep: who, amt, got: 0, method: '무통장입금', at: '2026-12-29T00:00:00Z', names: [], ...x });
  const r = (id: string, name: string, amount: number, paid_at = '2026-12-29T03:00:00Z') => ({ id, name, amount, paid_at });
  const run = (rows: unknown[], D: unknown[]) => M.deposits(rows, D, now).map((x: any) => [x.oid, x.kind, x.why]);
  assertEquals(run([], [d('A', '김가나', 37000)]), []);                                                        // 아직 입금 전이면 나오지 않는다
  assertEquals(run([r('1', '김가나', 35000)], [d('A', '김가나', 37000)]), [['A', 'amount', '금액이 다름, 2,000원 부족']]);
  assertEquals(run([r('1', '박다라', 37000)], [d('A', '김가나', 37000), d('B', '이마바', 50000)]), [['A', 'name', '이름이 다름']]);
  assertEquals(run([r('1', '김가나', 19900), r('2', '김가나', 3000)], [d('A', '김가나', 22900)]), []);   // 나눠 냈지만 합계가 맞음
  assertEquals(run([r('1', '김가나', 37000)], [d('A', '김가나', 37000)]), []);                                     // 이름과 금액이 모두 맞음
  assertEquals(run([r('1', '김가나', 37000)], [d('A', '김가나', 50000), d('B', '김가나', 37000)]), []);              // 같은 손님의 다른 주문에 오류로 잡지 않는다
  assertEquals(run([r('1', '김가나', 35000)], [d('A', '김가나', null)]), []);                                      // 구매금액을 모르면 단정하지 않는다
  assertEquals(run([r('1', '이마바', 37000)], [d('A', '김가나', 37000), d('B', '김사아', 50000, { dep: '이마바' })]), [['B', 'amount', '금액이 다름, 13,000원 부족']]);  // 이름이 맞는 주문이 우선
  assertEquals(run([r('1', '법인포인트', 37000), r('2', '김가나', 35000, '2026-12-20T00:00:00Z'), r('3', '박다라', 12000)], [d('A', '김가나', 37000)]), []);   // 고객 입금 아님, 주문 전 입금, 관련 없는 입금
  assertEquals(run([r('1', '김가나', 35000)], [d('A', '김가나', 37000, { method: '가상계좌' })]), []);
});
Deno.test('자금은 하나라도 받지 못했으면 합계를 내지 않고, 오래된 인출가능금액은 홈에 쓰지 않는다', () => {
  const r = (source: string, key: string, amount: number, h = 1, x = {}) => ({ source, key, ok: true, as_of: new Date(+now - h * 36e5).toISOString(), data: { amount, ...x } });
  assertEquals(M.funds([], now).ibk.sum, null);
  assertEquals(M.funds([r('ibk', '세종무역', 10), r('ibk', '보다기획', 5)], now).ibk.miss.map((x: any) => x.key), ['유일기획']);
  const f = M.funds([r('ibk', '세종무역', 10), r('ibk', '보다기획', 5, 90), r('ibk', '유일기획', 0), r('coupang_fast', '세종무역', 9, 100), r('coupang_fast', '넥스트컴퍼니', 1), r('coupang_fast', '보다기획', 0)], now);
  assertEquals([f.ibk.sum, f.ibk.show, f.ibk.old], [15, 15, true]);
  assertEquals([f.coupang_fast.sum, f.coupang_fast.show], [10, null]);
  const bad = M.funds([{ source: 'shinhan', key: '보다기획', ok: false, message: '로그인 필요', as_of: null, data: null }], now).shinhan;
  assertEquals([bad.sum, bad.fail.length], [null, 1]);
});
Deno.test('정산 들어오는 날은 지난 것과 0원을 빼고 가까운 순으로 보인다', () => {
  const day = (n: number) => M.dayKey(+now + n * 864e5), as_of = now.toISOString();
  const f = M.funds([{ source: 'coupang_due', key: '세종무역', ok: true, as_of, data: { amount: 3, rows: [{ d: day(5), a: 2 }, { d: day(-3), a: 9 }, { d: day(1), a: 0 }, { d: day(2), a: 1 }] } }], now);
  assertEquals(f.pay.map((x: any) => [x.d, x.a, x.key]), [[day(2), 1, '세종무역'], [day(5), 2, '세종무역']]);
});
Deno.test('광고 성과는 오늘을 뺀 7일로 세고, 카드 확인 뒤 결제된 광고비도 뺀다', () => {
  const day = M.dayKey(now), k = (n: number) => M.dayKey(+now - n * 864e5);
  const row = { ok: true, as_of: now.toISOString(), data: { day, rs: 1000, rc: 1000, bal: 100, lim: 340, tot: { [day]: 7 }, tx: [{ t: k(0) + 'T00:00:00Z', a: 50 }, { t: k(5) + 'T00:00:00Z', a: 340 }], sets: [{ id: '1', n: '몰리_24_베이지_여성25-64_7일', b: 20, ppo: 20000, d: { [day]: [5, 1, 9], [k(1)]: [10, 2, 40], [k(7)]: [10, 0, 20], [k(8)]: [10, 1, 0] } }] } };
  const a = M.ads(row, { v: 500000, at: k(1) + 'T00:00:00Z' }, now), s = a.sets[0];
  assertEquals([s.n, s[7].sp, s[7].p, s[7].roas, s[7].poas, s[7].cpa, s[14].sp], ['몰리 24 베이지', 20000, 2, 3, 2, 10000, 30000]);
  assertEquals([a.spend, a.due, a.paid, a.left], [7000, 100000, 50000, 350000]);
  const old = M.ads({ ...row, data: { ...row.data, day: k(1) } }, null, now);
  assertEquals([old.spend, old.left], [null, null]);   // 어제 자료로 오늘 지출을 말하지 않는다
  assertEquals(M.ads(null, null, now), null);
});

Deno.test('대출금: 연 12% 단리, 원금이 준 날부터 남은 원금으로 세고 확인 필요는 합계에서 뺀다', () => {
  const r = (id: string, lender: string, paid_on: string, amount: number, x = {}) => ({ id, lender, paid_on, from_on: paid_on, amount, rate: .12, closed_on: null, cuts: [], unsure: null, ...x });
  const l = M.loans([r('a', '가', '2025-12-30', 10000000), r('b', '가', '2026-01-01', 5000000, { closed_on: '2026-02-01' }), r('c', '나', '2025-12-30', 10000000, { from_on: '2026-12-20', cuts: [{ on: '2026-12-25', amount: 5000000 }] }), r('d', '다', '2026-12-30', 1000000, { unsure: '확인' })], now);
  assertEquals([l.today, l.list[0].left, l.list[0].due, l.list[0].list[1].due], ['2026-12-30', 10000000, 1200000, 0]);
  assertEquals([l.list[1].left, l.list[1].due], [5000000, 24658]);   // 5일 1,000만 + 5일 500만
  assertEquals([l.list[2].due, l.sum.left, l.ask.left], [0, 15000000, 1000000]);
  // 한국 시각으로 날짜가 바뀌면 하루치가 늘어난다
  assertEquals(M.loans([r('a', '가', '2025-12-30', 10000000)], new Date('2026-12-30T15:00:00Z')).sum.due, 1203288);
});

Deno.test('매달 업무는 시작일부터 완료할 때까지 남고 완료는 달마다 따로다', () => {
  const rows = [{ id: 'a', title: '가', from_day: 25, to_day: 31, since: '2027-01-01' }, { id: 'b', title: '나', from_day: 15, to_day: 15, since: '2027-01-16' }];
  const run = (t: string, marks: unknown[] = []) => DashModel.duties(rows, marks, new Date(t)).map((x: { duty: string; ym: string; title: string; left: string; hot: boolean; st: string }) => [x.duty, x.ym, x.title, x.left, x.hot, x.st]);
  assertEquals(run('2027-01-24T23:59:00+09:00'), []);   // 등록일보다 먼저 끝난 b의 1월분은 놓친 것으로 세지 않는다
  assertEquals(run('2027-01-25T00:00:00+09:00'), [['a', '2027-01', '가', '31일까지', false, 'wait']]);
  assertEquals(run('2027-01-31T23:59:00+09:00'), [['a', '2027-01', '가', '오늘까지', true, 'wait']]);
  // 완료하지 않으면 달이 바뀌어도 남고, 새 달 것과 따로 보인다
  assertEquals(run('2027-02-01T00:00:00+09:00'), [['a', '2027-01', '1월분 가', '1일 지남', true, 'wait']]);
  assertEquals(run('2027-02-28T09:00:00+09:00'), [['a', '2027-01', '1월분 가', '28일 지남', true, 'wait'], ['b', '2027-02', '나', '13일 지남', true, 'wait'], ['a', '2027-02', '가', '오늘까지', true, 'wait']]);
  // 늦게 완료하면 그날까지만 완료로 보이고(되돌리기), 다음 날부터 사라진다
  const late = [{ duty_id: 'a', ym: '2027-01', done_at: '2027-02-03T01:00:00Z' }];
  assertEquals(run('2027-02-03T20:00:00+09:00', late), [['a', '2027-01', '1월분 가', '3일 지남', false, 'done']]);
  assertEquals(run('2027-02-04T00:00:00+09:00', late), []);
  assertEquals(run('2027-02-15T09:00:00+09:00', late), [['b', '2027-02', '나', '오늘', true, 'wait']]);
  // 해가 바뀌어도 이어지고, 윤년 2월은 29일까지다
  assertEquals(DashModel.duties([{ id: 'c', title: '다', from_day: 25, to_day: 31, since: '2027-12-31' }], [], new Date('2028-02-29T09:00:00+09:00')).map((x: { ym: string; left: string }) => [x.ym, x.left]), [['2027-12', '60일 지남'], ['2028-01', '29일 지남'], ['2028-02', '오늘까지']]);
});
