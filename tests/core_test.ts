import { accessToken, authorizeUrl, fetchOrders, type InquiryRow, kst, mapArticle, mapOrder, Reauth, type Store, sync, qnaSince, QNA_DAYS, syncInquiries, type Token, windows } from '../supabase/functions/_shared/core.ts';
import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';

const cfg = { mallId: 'shop', clientId: 'cid', clientSecret: 'sec', redirectUri: 'https://x.supabase.co/functions/v1/cafe24-auth', scope: 'mall.read_order' };
const now = new Date('2026-12-30T06:00:00Z');
// deno-lint-ignore no-explicit-any
const mem = (t: Token | null) => { const s: any = { t, orders: [], items: [], logs: [], inq: [], qstate: null, replaced: null, dbFail: false }; const store: Store = { getToken: () => Promise.resolve(s.t), saveToken: (n) => { s.t = n; return Promise.resolve(); }, upsert: (o, i) => { s.orders.push(...o); s.items.push(...i); return Promise.resolve(); }, log: (ok, m, n) => { s.logs.push([ok, m, n]); return Promise.resolve(); },
  replaceInquiries: (rows, at) => { if (s.dbFail) return Promise.reject(new Error('db down')); s.inq = [...rows]; s.replaced = at; s.qstate = [true, '', rows.length]; return Promise.resolve(true); },
  inquiryState: (ok, m, n) => { s.qstate = [ok, m, n]; return Promise.resolve(); } }; return { s, store }; };
const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const order = (n: number) => ({ order_id: `20261230-${String(n).padStart(7, '0')}`, order_date: '2026-12-30T14:22:00+09:00', payment_date: '2026-12-30T14:23:00+09:00', paid: 'T', canceled: 'F', payment_amount: '42800.00', billing_name: '홍길동', payment_method_name: ['카드'], order_place_id: 'NCHECKOUT', order_place_name: '네이버페이',
  items: [{ order_item_code: `20261230-${String(n).padStart(7, '0')}-01`, product_code: 'P0000BA', custom_variant_code: '19124', product_name: '노엘 숄더백', option_value: '색상=와인', quantity: 1, product_price: '42800.00', option_price: '0.00', order_status: 'N10', status_text: '상품준비중' }] });

Deno.test('시간대 없는 카페24 시각은 한국 시각으로 읽는다', () => {
  assertEquals(kst('2026-12-30T14:00:00.000'), '2026-12-30T05:00:00.000Z');
  assertEquals(kst('2026-12-30T14:00:00+09:00'), '2026-12-30T05:00:00.000Z');
  assertEquals(kst(null), null); assertEquals(kst('없음'), null);
});
Deno.test('동의 화면 주소', () => {
  const u = new URL(authorizeUrl(cfg, 'st'));
  assertEquals(u.origin + u.pathname, 'https://shop.cafe24api.com/api/v2/oauth/authorize');
  assertEquals([u.searchParams.get('response_type'), u.searchParams.get('client_id'), u.searchParams.get('state'), u.searchParams.get('scope')], ['code', 'cid', 'st', 'mall.read_order']);
});
Deno.test('유효한 토큰은 그대로 쓰고, 만료가 가까우면 갱신해 저장한다', async () => {
  const fresh = mem({ access_token: 'a1', refresh_token: 'r1', expires_at: '2026-12-30T07:00:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
  assertEquals(await accessToken(fresh.store, cfg, () => { throw new Error('호출하면 안 됨'); }, now), 'a1');
  const old = mem({ access_token: 'a1', refresh_token: 'r1', expires_at: '2026-12-30T06:02:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
  let sent = '', auth = '';
  const f = ((u: string, init: RequestInit) => { assertEquals(u, 'https://shop.cafe24api.com/api/v2/oauth/token'); sent = String(init.body); auth = (init.headers as Record<string, string>).Authorization; return Promise.resolve(res({ access_token: 'a2', refresh_token: 'r2', expires_at: '2026-12-30T17:00:00.000', refresh_token_expires_at: '2027-01-13T15:00:00.000' })); }) as typeof fetch;
  assertEquals(await accessToken(old.store, cfg, f, now), 'a2');
  assertEquals(sent, 'grant_type=refresh_token&refresh_token=r1'); assertEquals(auth, 'Basic ' + btoa('cid:sec'));
  assertEquals(old.s.t, { access_token: 'a2', refresh_token: 'r2', expires_at: '2026-12-30T08:00:00.000Z', refresh_expires_at: '2027-01-13T06:00:00.000Z' });
});
Deno.test('연결이 없거나 만료됐거나 거절되면 다시 연결하라고 알린다', async () => {
  await assertRejects(() => accessToken(mem(null).store, cfg, fetch, now), Reauth);
  const dead = mem({ access_token: 'a', refresh_token: 'r', expires_at: '2026-12-01T00:00:00Z', refresh_expires_at: '2026-12-15T00:00:00Z' });
  await assertRejects(() => accessToken(dead.store, cfg, fetch, now), Reauth);
  const bad = mem({ access_token: 'a', refresh_token: 'r', expires_at: '2026-12-30T06:01:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
  await assertRejects(() => accessToken(bad.store, cfg, (() => Promise.resolve(res({ error: 'invalid_grant' }, 400))) as typeof fetch, now), Reauth);
  assertEquals(bad.s.t.refresh_token, 'r');
});
Deno.test('주문은 100건씩 끝까지 가져오고, 요청 제한에 걸리면 기다렸다 다시 한다', async () => {
  const urls: string[] = []; let limited = 0, waited = 0;
  const f = ((u: string, init: RequestInit) => {
    assertEquals((init.headers as Record<string, string>).Authorization, 'Bearer tok');
    const q = new URL(u).searchParams, off = +q.get('offset')!;
    if (off === 100 && !limited++) return Promise.resolve(res({}, 429));
    urls.push(u);
    return Promise.resolve(res({ orders: Array.from({ length: off < 200 ? 100 : 37 }, (_, i) => order(off + i)) }));
  }) as typeof fetch;
  const got = await fetchOrders(cfg, 'tok', new Date(+now - 45 * 864e5), now, f, () => { waited++; return Promise.resolve(); });
  assertEquals(got.length, 237); assertEquals(urls.length, 3); assertEquals(waited, 1);
  const q = new URL(urls[0]).searchParams;
  assertEquals([q.get('start_date'), q.get('end_date'), q.get('embed'), q.get('limit')], ['2026-11-15', '2026-12-30', 'items', '100']);
});
Deno.test('주문 한 건을 표의 줄로 바꾼다', () => {
  const { order: o, items } = mapOrder(order(31), now);
  assertEquals(o, { order_id: '20261230-0000031', order_date: '2026-12-30T05:22:00.000Z', payment_date: '2026-12-30T05:23:00.000Z', paid: true, canceled: false, payment_amount: 42800, buyer_name: '홍길동', depositor: '홍길동', pay_method: '카드', place_id: 'NCHECKOUT', place_name: '네이버페이', synced_at: now.toISOString() });
  assertEquals(items, [{ item_code: '20261230-0000031-01', order_id: '20261230-0000031', product_code: 'P0000BA', sku: '19124', product_name: '노엘 숄더백', option_value: '색상=와인', quantity: 1, price: 42800, status: 'N10', status_text: '상품준비중', carrier: '', tracking_no: '', claim_reason: '' }]);
  const bare = mapOrder({ order_id: 1, items: [{ order_item_code: 'x' }] }, now);
  assertEquals([bare.order.paid, bare.order.payment_amount, bare.order.payment_date, bare.items[0].quantity, bare.items[0].price], [false, 0, null, 1, 0]);
});
Deno.test('수집 전체: 저장하고 기록을 남기며, 실패도 기록한다', async () => {
  const a = mem({ access_token: 'a1', refresh_token: 'r1', expires_at: '2026-12-30T07:00:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
  assertEquals(await sync(a.store, cfg, (() => Promise.resolve(res({ orders: [order(1), order(2)] }))) as typeof fetch, now), 2);
  assertEquals([a.s.orders.length, a.s.items.length], [2, 2]); assertEquals(a.s.logs, [[true, '', 2]]);
  const b = mem({ access_token: 'a1', refresh_token: 'r1', expires_at: '2026-12-30T07:00:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
  await assertRejects(() => sync(b.store, cfg, (() => Promise.resolve(res({ error: { message: 'boom' } }, 500))) as typeof fetch, now), Error, 'boom');
  assert(b.s.logs[0][0] === false && b.s.orders.length === 0);
  await assertRejects(() => sync(b.store, cfg, (() => Promise.resolve(res({}, 401))) as typeof fetch, now), Reauth);
});

// ---- 미답변 Q&A
const qcfg = { ...cfg, scope: 'mall.read_order,mall.read_community' };
const live = () => mem({ access_token: 'a1', refresh_token: 'r1', expires_at: '2026-12-30T07:00:00Z', refresh_expires_at: '2027-01-10T00:00:00Z' });
const art = (n: number, date: string, x: Record<string, unknown> = {}) => ({ article_no: n, board_no: 6, title: `문의 ${n}`, created_date: `${date}T10:00:00+09:00`, product_no: 25, secret: 'F', notice: 'F', deleted: 'F', reply_depth: 0, reply_status: 'N',
  content: '본문 내용', writer: '홍길동', writer_email: 'hong@example.com', member_id: 'hong1', client_ip: '1.2.3.4', order_id: '20261230-0000001', nick_name: '길동', ...x });
// 가짜 카페24 게시판: 날짜 범위와 offset, limit을 실제처럼 적용합니다.
// deno-lint-ignore no-explicit-any
const board = (all: any[], calls: URL[] = [], fail?: (u: URL) => Response | undefined) => ((u: string) => {
  const url = new URL(u); calls.push(url); const bad = fail?.(url); if (bad) return Promise.resolve(bad);
  const q = url.searchParams, from = q.get('start_date')!, to = q.get('end_date')!, off = +q.get('offset')!, lim = +q.get('limit')!;
  const hit = all.filter((a) => a.created_date.slice(0, 10) >= from && a.created_date.slice(0, 10) <= to && String(a.board_no) === url.pathname.split('/').at(-2));
  return Promise.resolve(res({ articles: hit.slice(off, off + lim) }));
}) as typeof fetch;
const nowait = () => Promise.resolve();

Deno.test('전체 기간을 1년 이하 구간으로 빈틈없이 나누고, 이웃한 구간은 경계 날짜 하루를 함께 가진다', () => {
  const w = windows('2023-01-01', now);
  assertEquals(w[0][0], '2023-01-01'); assertEquals(w.at(-1)![1], '2026-12-30');
  for (let i = 0; i < w.length; i++) {
    const days = (+new Date(w[i][1]) - +new Date(w[i][0])) / 864e5 + 1;
    assert(days >= 1 && days <= 360);
    if (i) assertEquals(w[i][0], w[i - 1][1]);
  }
  assertEquals(windows('2026-12-30', now), [['2026-12-30', '2026-12-30']]);
  assertEquals(windows('2027-01-05', now), []);
  assertEquals(windows('2026-12-29', now), [['2026-12-29', '2026-12-30']]);
  assertThrows(() => windows('2026/01/01', now), Error, '날짜 형식');
});
Deno.test('글 한 건: 제목과 최소 정보만 남기고 개인정보는 버린다', () => {
  const r = mapArticle(art(7, '2026-12-01', { title: '가'.repeat(200), secret: 'T' }), 6, now)!;
  assertEquals(Object.keys(r).sort(), ['article_no', 'board_no', 'created_at', 'product_no', 'secret', 'synced_at', 'title']);
  assertEquals([r.title.length, r.secret, r.product_no, r.created_at], [80, true, 25, '2026-12-01T01:00:00.000Z']);
  assert(!/홍길동|hong|1\.2\.3\.4|본문|20261230-0000001|길동/.test(JSON.stringify(r)));
  assertEquals([mapArticle(art(1, '2026-12-01', { notice: 'T' }), 6, now), mapArticle(art(1, '2026-12-01', { reply_depth: 1 }), 6, now), mapArticle(art(1, '2026-12-01', { deleted: 'T' }), 6, now), mapArticle(art(1, '2026-12-01', { reply_status: 'C' }), 6, now)], [null, null, null, null]);
  assertEquals(mapArticle({ article_no: '9', created_date: '2026-12-01 10:00:00' }, 6, now)!.article_no, 9);
});
Deno.test('글 번호나 작성 시각을 읽지 못하면 건너뛰거나 지어내지 않고 오류를 낸다', () => {
  for (const bad of [undefined, null, '', 'abc', '12a', 0, -3, 1.5, NaN, {}, [], true]) assertThrows(() => mapArticle(art(1, '2026-12-01', { article_no: bad }), 6, now), Error, '글 번호');
  assertThrows(() => mapArticle({ title: 'x' }, 6, now), Error, '글 번호');
  for (const bad of [undefined, null, '', '없음', '2026-13-45']) assertThrows(() => mapArticle(art(1, '2026-12-01', { created_date: bad }), 6, now), Error, '작성 시각');
});
Deno.test('잘못된 글이 하나라도 섞이면 수집 전체가 실패하고 기존 목록이 남는다', async () => {
  const old = [{ board_no: 6, article_no: 5, title: '기존 글', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];
  const good = Array.from({ length: 120 }, (_, i) => art(i + 1, '2026-12-10'));
  for (const [bad, why] of [[art(500, '2026-12-11', { article_no: null }), '글 번호'], [{ ...art(501, '2026-12-11'), created_date: undefined }, '작성 시각'], [art(502, '2026-12-11', { article_no: 'x9' }), '글 번호'], [art(503, '2026-12-11', { board_no: 7 }), '다른 게시판']] as const) {
    const a = live(); a.s.inq = [...old];
    // deno-lint-ignore no-explicit-any
    const f = ((u: string) => { const o = +new URL(u).searchParams.get('offset')!; const all: any[] = [...good, bad]; return Promise.resolve(res({ articles: all.slice(o, o + 100) })); }) as typeof fetch;
    assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), null);
    assertEquals(a.s.inq, old); assertEquals(a.s.replaced, null); assertEquals(a.s.qstate[0], false); assert(a.s.qstate[1].includes(why), a.s.qstate[1]);
  }
});
Deno.test('데이터베이스 교체가 실패하면 실패로 기록하고 성공으로 표시하지 않는다', async () => {
  const a = live(); a.s.dbFail = true; a.s.inq = [{ board_no: 6, article_no: 5 }];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, board([art(1, '2026-12-10')]), now, nowait), null);
  assertEquals(a.s.inq, [{ board_no: 6, article_no: 5 }]); assertEquals(a.s.qstate, [false, 'db down', 0]);
});
Deno.test('오래된 글까지 모든 구간과 페이지를 읽고, 답변된 글은 목록에서 빠진다', async () => {
  const all = [art(1, '2019-03-02'), art(2, '2022-07-15'), ...Array.from({ length: 230 }, (_, i) => art(100 + i, '2026-12-10')), art(900, '2026-12-30'), art(901, '2026-12-29', { notice: 'T' })];
  const a = live(), calls: URL[] = [];
  a.s.inq = [{ board_no: 6, article_no: 5, title: '이미 답변된 글', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2018-01-01' }, board(all, calls), now, nowait), 233);
  assertEquals(a.s.inq.length, 233); assert(!a.s.inq.some((r: InquiryRow) => r.article_no === 5 || r.article_no === 901));
  assert(a.s.inq.some((r: InquiryRow) => r.article_no === 1) && a.s.inq.some((r: InquiryRow) => r.article_no === 329));
  assertEquals(a.s.qstate, [true, '', 233]);
  assert(calls.every((u) => u.searchParams.get('reply_status') === 'N' && u.searchParams.get('limit') === '100' && u.pathname.endsWith('/admin/boards/6/articles')));
  assert(calls.every((u) => (+new Date(u.searchParams.get('end_date')!) - +new Date(u.searchParams.get('start_date')!)) / 864e5 < 365));
  assertEquals(calls.filter((u) => u.searchParams.get('end_date') === '2026-12-30').map((u) => u.searchParams.get('offset')), ['0', '99', '198']);
  assert(!/홍길동|hong@|본문/.test(JSON.stringify(a.s.inq)));
});
Deno.test('한 구간에 글이 아주 많으면 자르지 않고 구간을 나눠 끝까지 읽는다', async () => {
  const all = Array.from({ length: 9000 }, (_, i) => art(i + 1, `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`));
  const a = live();
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-01-01' }, board(all), now, nowait), 9000);
  assertEquals(new Set(a.s.inq.map((r: InquiryRow) => r.article_no)).size, 9000);
});
Deno.test('중간에 실패하거나 권한이 없으면 기존 목록을 지우지 않고 미연결로 남긴다', async () => {
  const old = [{ board_no: 6, article_no: 5, title: '기존 글', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];
  const all = Array.from({ length: 150 }, (_, i) => art(i + 1, '2026-12-10'));
  // 두 번째 페이지에서 서버 오류
  const a = live(); a.s.inq = [...old];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-01-01' }, board(all, [], (u) => u.searchParams.get('offset') === '99' ? res({ error: { message: 'boom' } }, 500) : undefined), now, nowait), null);
  assertEquals(a.s.inq, old); assertEquals(a.s.replaced, null); assertEquals(a.s.qstate[0], false); assert(a.s.qstate[1].includes('boom'));
  // 토큰에 게시판 권한이 없어 카페24가 거절
  const b = live(); b.s.inq = [...old];
  assertEquals(await syncInquiries(b.store, qcfg, { boards: [6], since: '2026-01-01' }, (() => Promise.resolve(res({ error: { message: 'insufficient_scope' } }, 403))) as typeof fetch, now, nowait), null);
  assertEquals(b.s.inq, old); assert(b.s.qstate[1].includes('403'));
  // 설정에 권한이나 게시판 번호가 없으면 카페24를 부르지 않는다
  const c = live(); c.s.inq = [...old]; const never = (() => { throw new Error('호출하면 안 됨'); }) as typeof fetch;
  assertEquals(await syncInquiries(c.store, cfg, { boards: [6], since: '2026-01-01' }, never, now, nowait), null);
  assertEquals(c.s.qstate, [false, '게시판 읽기 권한이 아직 없습니다.', 0]);
  assertEquals(await syncInquiries(c.store, qcfg, { boards: [], since: '2026-01-01' }, never, now, nowait), null);
  assertEquals(c.s.inq, old);
  // 응답 모양이 다르면 빈 목록으로 오해하지 않는다
  const d = live(); d.s.inq = [...old];
  assertEquals(await syncInquiries(d.store, qcfg, { boards: [6], since: '2026-12-01' }, (() => Promise.resolve(res({ something: [] }))) as typeof fetch, now, nowait), null);
  assertEquals(d.s.inq, old);
});
Deno.test('미답변 글이 하나도 없으면 목록을 비우고, 여러 게시판을 함께 읽는다', async () => {
  const a = live(); a.s.inq = [{ board_no: 6, article_no: 5, title: 'x', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-01-01' }, board([]), now, nowait), 0);
  assertEquals(a.s.inq, []);
  const b = live();
  assertEquals(await syncInquiries(b.store, qcfg, { boards: [6, 9], since: '2026-01-01' }, board([art(1, '2026-12-01'), art(1, '2026-12-02', { board_no: 9 })]), now, nowait), 2);
});

// ---- 문서 값과의 대조, 읽는 도중 목록이 바뀌는 경우
Deno.test('문서 값: limit 100, offset은 8000을 넘지 않고, reply_status=N만 요청하며 P와 C는 받아도 버린다', async () => {
  const all = [...Array.from({ length: 9000 }, (_, i) => art(i + 1, `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`)), art(20001, '2026-12-05', { reply_status: 'P' }), art(20002, '2026-12-05', { reply_status: 'C' })];
  const a = live(), calls: URL[] = [];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-01-01' }, board(all, calls), now, nowait), 9000);
  assert(calls.every((u) => +u.searchParams.get('offset')! >= 0 && +u.searchParams.get('offset')! <= 8000 && u.searchParams.get('limit') === '100' && u.searchParams.get('reply_status') === 'N'));
  assert(calls.some((u) => +u.searchParams.get('offset')! > 7900), '한도 근처까지 읽는 경우가 시험에 포함돼야 함');
  assert(!a.s.inq.some((r: InquiryRow) => r.article_no > 20000));
});
// 호출이 일어날 때마다 목록을 바꿀 수 있는 가짜 게시판. 순서는 최신 글이 먼저입니다.
// deno-lint-ignore no-explicit-any
const moving = (list: any[], onCall: (n: number, list: any[]) => void, calls: URL[] = []) => ((u: string) => {
  const url = new URL(u), q = url.searchParams, off = +q.get('offset')!; calls.push(url); onCall(calls.length, list);
  const hit = list.filter((a) => a.created_date.slice(0, 10) >= q.get('start_date')! && a.created_date.slice(0, 10) <= q.get('end_date')!);
  return Promise.resolve(res({ articles: hit.slice(off, off + 100) }));
}) as typeof fetch;
const many = (n: number) => Array.from({ length: n }, (_, i) => art(1000 - i, '2026-12-10'));
const oldList = [{ board_no: 6, article_no: 5, title: '기존 글', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];

Deno.test('읽는 도중 앞쪽 글이 답변돼 한 칸 밀리면 알아채고 그 구간을 다시 읽어 빠진 글 없이 끝낸다', async () => {
  const a = live(), list = many(250), calls: URL[] = [];
  // 첫 페이지를 준 직후, 이미 읽은 글 하나가 답변되어 목록에서 빠진다
  const f = moving(list, (n, l) => { if (n === 2) l.splice(3, 1); }, calls);
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), 249);
  assertEquals(new Set(a.s.inq.map((r: InquiryRow) => r.article_no)), new Set(list.map((x) => x.article_no)));
  assertEquals(calls.map((u) => u.searchParams.get('offset')), ['0', '99', '0', '99', '198']);
});
Deno.test('겹쳐 읽지 않았다면 빠졌을 글: 밀림을 무시하면 한 건이 사라진다는 것을 확인', () => {
  const list = many(250), p1 = list.slice(0, 100); list.splice(3, 1); const p2 = list.slice(100, 200), p3 = list.slice(200, 300);
  const got = new Set([...p1, ...p2, ...p3].map((x) => x.article_no));
  assertEquals(list.filter((x) => !got.has(x.article_no)).length, 1); // 겹침 없이 100씩 읽으면 답변 전 글 하나를 놓친다
});
Deno.test('읽는 도중 새 글이 맨 앞에 올라와 밀려도 알아챈다', async () => {
  const a = live(), list = many(250), calls: URL[] = [];
  const f = moving(list, (n, l) => { if (n === 2) l.unshift(art(5000, '2026-12-10')); }, calls);
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), 251);
  assert(a.s.inq.some((r: InquiryRow) => r.article_no === 5000)); assert(calls.length > 3);
});
Deno.test('목록이 계속 바뀌어 세 번 다시 읽어도 안 되면 실패로 처리하고 기존 목록을 남긴다', async () => {
  const a = live(); a.s.inq = [...oldList]; const list = many(400);
  const f = moving(list, (n, l) => { if (n % 2 === 0) l.splice(0, 1); });
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), null);
  assertEquals(a.s.inq, oldList); assertEquals(a.s.replaced, null); assert(a.s.qstate[1].includes('계속 바뀌어'), a.s.qstate[1]);
});
Deno.test('마지막 글이 답변돼 다음 페이지가 비어도 정상 종료로 오해하지 않는다', async () => {
  const a = live(); a.s.inq = [...oldList]; const list = many(100);
  // 정확히 100건이라 다음 페이지를 겹쳐 확인하는데, 그 사이 계속 글이 빠져 겹친 줄이 사라진다
  const f = moving(list, (n, l) => { if (n % 2 === 0) l.pop(); });
  const r = await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait);
  assert(r === null ? a.s.inq === a.s.inq && a.s.replaced === null : a.s.inq.length === list.length);
});
Deno.test('한 구간 안에서 같은 글이 두 번 오면 실패로 처리한다', async () => {
  const a = live(); a.s.inq = [...oldList];
  const f = (() => Promise.resolve(res({ articles: [art(1, '2026-12-10'), art(2, '2026-12-10'), art(1, '2026-12-10')] }))) as typeof fetch;
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), null);
  assertEquals(a.s.inq, oldList);
});
Deno.test('날짜 조건이 무시돼 기간 밖의 글이 오면 실패로 처리한다', async () => {
  const a = live(); a.s.inq = [...oldList];
  const f = (() => Promise.resolve(res({ articles: [art(1, '2026-12-10'), art(2, '2021-03-01')] }))) as typeof fetch;
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), null);
  assertEquals(a.s.inq, oldList); assert(a.s.qstate[1].includes('기간'), a.s.qstate[1]);
});
Deno.test('한 번에 100건보다 많이 오면 실패로 처리한다', async () => {
  const a = live(); a.s.inq = [...oldList];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, (() => Promise.resolve(res({ articles: many(101) }))) as typeof fetch, now, nowait), null);
  assertEquals(a.s.inq, oldList);
});
Deno.test('구간 경계: 끝 날짜를 포함하지 않는 서버여도 경계 날짜의 글이 빠지지 않고, 포함하는 서버여도 두 번 세지 않는다', async () => {
  const w = windows('2025-01-01', now); assert(w.length >= 3); const edge = w[0][1], edge2 = w[1][1];
  const all = [art(1, edge), art(2, edge2), art(3, '2025-01-01'), art(4, '2026-12-29')];
  // deno-lint-ignore no-explicit-any
  const server = (inclusive: boolean) => ((u: string) => { const q = new URL(u).searchParams, off = +q.get('offset')!; const hit = all.filter((x: any) => x.created_date.slice(0, 10) >= q.get('start_date')! && (inclusive ? x.created_date.slice(0, 10) <= q.get('end_date')! : x.created_date.slice(0, 10) < q.get('end_date')!)); return Promise.resolve(res({ articles: hit.slice(off, off + 100) })); }) as typeof fetch;
  for (const inc of [true, false]) {
    const a = live();
    assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2025-01-01' }, server(inc), now, nowait), 4);
    assertEquals(a.s.inq.map((r: InquiryRow) => r.article_no).sort(), [1, 2, 3, 4]);
  }
});
Deno.test('알려진 한계: 이미 읽은 범위에서 한 건이 빠지고 한 건이 끼어들어 자리가 그대로면 알아채지 못한다 (다음 수집에서 잡힌다)', async () => {
  const a = live(), list = many(250);
  // 2번째 호출 전에: 3번째 글이 답변돼 빠지고, 50번째 자리에 새 글이 끼어든다. 99번째 줄의 자리는 그대로다
  const f = moving(list, (n, l) => { if (n === 2) { l.splice(3, 1); l.splice(50, 0, art(7000, '2026-12-10')); } });
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: '2026-12-01' }, f, now, nowait), 250);
  assert(!a.s.inq.some((r: InquiryRow) => r.article_no === 7000)); // 새 글은 이번에는 빠진다
  assert(a.s.inq.some((r: InquiryRow) => r.article_no === 997));   // 방금 답변된 글은 이번에는 남는다
  const b = live(); assertEquals(await syncInquiries(b.store, qcfg, { boards: [6], since: '2026-12-01' }, moving(list, () => {}), now, nowait), 250);
  assert(b.s.inq.some((r: InquiryRow) => r.article_no === 7000) && !b.s.inq.some((r: InquiryRow) => r.article_no === 997));
});

const kstNoon = (d: string) => new Date(d + 'T03:00:00Z'); // 한국 시각 낮 12시
const count = (from: string, to: string) => (+new Date(to) - +new Date(from)) / 864e5 + 1;
Deno.test('최근 30일은 한국 날짜로 오늘과 이전 29일, 양 끝 포함 달력 날짜 30개다', () => {
  assertEquals(QNA_DAYS, 30);
  const cases: [string, string][] = [
    ['2026-12-30', '2026-12-01'], ['2026-12-31', '2026-12-02'], ['2026-03-01', '2026-01-31'], ['2026-03-30', '2026-03-01'], ['2026-03-31', '2026-03-02'],
    ['2027-01-01', '2026-12-03'], ['2027-01-29', '2026-12-31'], ['2027-01-30', '2027-01-01'],
    ['2027-03-01', '2027-01-31'], ['2028-02-29', '2028-01-31'], ['2028-03-01', '2028-02-01'], ['2028-03-29', '2028-02-29'], ['2028-03-30', '2028-03-01'],
  ];
  for (const [today, since] of cases) {
    const n = kstNoon(today);
    assertEquals(qnaSince(n), since, today);
    assertEquals(windows(qnaSince(n), n), [[since, today]]);
    assertEquals(count(since, today), 30, today);
  }
});
Deno.test('자정 경계: 한국 시각 자정이 지나는 순간 범위가 하루씩 옮겨 가고, 하루 중 어느 시각이든 같은 범위다', () => {
  // 한국 12월 30일 00:00:00 ~ 23:59:59 (UTC로는 29일 15:00 ~ 30일 14:59:59)
  for (const t of ['2026-12-29T15:00:00Z', '2026-12-29T15:00:01Z', '2026-12-30T03:00:00Z', '2026-12-30T14:59:59Z', '2026-12-30T14:59:59.999Z']) assertEquals([qnaSince(new Date(t)), windows(qnaSince(new Date(t)), new Date(t))], ['2026-12-01', [['2026-12-01', '2026-12-30']]], t);
  assertEquals(qnaSince(new Date('2026-12-29T14:59:59.999Z')), '2026-11-30'); // 아직 한국 29일
  assertEquals(qnaSince(new Date('2026-12-30T15:00:00Z')), '2026-12-02');     // 한국 31일 0시
  // 해가 바뀌는 자정
  assertEquals([qnaSince(new Date('2026-12-31T14:59:59Z')), qnaSince(new Date('2026-12-31T15:00:00Z'))], ['2026-12-02', '2026-12-03']);
});
Deno.test('수집은 그 30개 날짜 한 구간만 요청하고, 범위 밖의 글은 서버가 주더라도 넣지 않는다', async () => {
  const a = live(), calls: URL[] = [];
  a.s.inq = [{ board_no: 6, article_no: 1, title: '어제까지는 범위 안이던 글', created_at: 'x', product_no: null, secret: false, synced_at: 'old' }];
  const all = [art(1, '2026-11-30'), art(2, '2026-12-01'), art(3, '2026-12-30'), art(4, '2019-01-01')];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6, 9], since: qnaSince(now) }, board(all, calls), now, nowait), 2);
  assertEquals(a.s.inq.map((r: InquiryRow) => r.article_no).sort(), [2, 3]);
  assertEquals(calls.map((u) => [u.pathname.split('/').at(-2), u.searchParams.get('start_date'), u.searchParams.get('end_date')]), [['6', '2026-12-01', '2026-12-30'], ['9', '2026-12-01', '2026-12-30']]);
  // 서버가 날짜를 다른 시간대로 해석해 하루 앞뒤의 글을 함께 준 경우: 한국 날짜 기준으로 범위 안의 글만 남는다
  const b = live(), edge = [art(10, '2026-11-30', { created_date: '2026-11-30T23:59:59+09:00' }), art(11, '2026-12-01', { created_date: '2026-12-01T00:00:00+09:00' }), art(12, '2026-12-30', { created_date: '2026-12-30T23:59:59+09:00' }), art(13, '2026-12-31', { created_date: '2026-12-31T00:00:00+09:00' }), art(14, '2026-12-01', { created_date: '2026-11-30T15:00:00Z' })];
  assertEquals(await syncInquiries(b.store, qcfg, { boards: [6], since: qnaSince(now) }, (() => Promise.resolve(res({ articles: edge }))) as typeof fetch, now, nowait), 3);
  assertEquals(b.s.inq.map((r: InquiryRow) => r.article_no).sort(), [11, 12, 14]);
});
Deno.test('미확인 사항 기록: 서버가 끝 날짜를 포함하지 않으면 오늘 쓴 글은 코드로 알아챌 수 없이 빠진다 (실제 API로 확인 필요)', async () => {
  const all = [art(1, '2026-12-29'), art(2, '2026-12-30')];
  // deno-lint-ignore no-explicit-any
  const exclusive = ((u: string) => { const q = new URL(u).searchParams; return Promise.resolve(res({ articles: all.filter((x: any) => x.created_date.slice(0, 10) >= q.get('start_date')! && x.created_date.slice(0, 10) < q.get('end_date')!) })); }) as typeof fetch;
  const a = live();
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6], since: qnaSince(now) }, exclusive, now, nowait), 1);
  assertEquals(a.s.inq.map((r: InquiryRow) => r.article_no), [1]); // 오늘(12.30) 쓴 2번 글이 빠진 채 성공으로 끝난다
});
Deno.test('글 번호가 같아도 게시판이 다르면 서로 다른 글로 두고, 제목이 같다고 합치지 않는다', async () => {
  const a = live(), all = [art(1, '2026-12-10', { title: '같은 제목' }), art(2, '2026-12-10', { title: '같은 제목' }), art(1, '2026-12-11', { board_no: 9, title: '같은 제목' })];
  assertEquals(await syncInquiries(a.store, qcfg, { boards: [6, 9], since: qnaSince(now) }, board(all), now, nowait), 3);
});
