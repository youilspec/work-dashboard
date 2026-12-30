import { accessToken, authorizeUrl, fetchOrders, kst, mapOrder, Reauth, type Store, sync, type Token } from '../supabase/functions/_shared/core.ts';
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';

const cfg = { mallId: 'shop', clientId: 'cid', clientSecret: 'sec', redirectUri: 'https://x.supabase.co/functions/v1/cafe24-auth', scope: 'mall.read_order' };
const now = new Date('2026-12-30T06:00:00Z');
// deno-lint-ignore no-explicit-any
const mem = (t: Token | null) => { const s: any = { t, orders: [], items: [], logs: [] }; const store: Store = { getToken: () => Promise.resolve(s.t), saveToken: (n) => { s.t = n; return Promise.resolve(); }, upsert: (o, i) => { s.orders.push(...o); s.items.push(...i); return Promise.resolve(); }, log: (ok, m, n) => { s.logs.push([ok, m, n]); return Promise.resolve(); } }; return { s, store }; };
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
  assertEquals(o, { order_id: '20261230-0000031', order_date: '2026-12-30T05:22:00.000Z', payment_date: '2026-12-30T05:23:00.000Z', paid: true, canceled: false, payment_amount: 42800, amount_due: null, buyer_name: '홍길동', depositor: '홍길동', pay_method: '카드', place_id: 'NCHECKOUT', place_name: '네이버페이', synced_at: now.toISOString() });
  assertEquals(items, [{ item_code: '20261230-0000031-01', order_id: '20261230-0000031', product_code: 'P0000BA', sku: '19124', product_name: '노엘 숄더백', option_value: '색상=와인', quantity: 1, price: 42800, status: 'N10', status_text: '상품준비중', carrier: '', tracking_no: '', claim_reason: '' }]);
  const due = (v: unknown) => mapOrder({ order_id: 1, payment_amount: '0.00', actual_order_amount: { total_amount_due: v } }, now).order.amount_due;
  assertEquals([due('37000.00'), due('0.00'), due(null), due('?')], [37000, 0, null, null]);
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
