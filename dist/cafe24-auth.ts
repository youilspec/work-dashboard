// cafe24-auth: Supabase 화면에 그대로 붙여 넣는 한 파일 버전입니다. 원본은 supabase/functions 폴더에 있습니다.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
// 카페24와 주고받는 부분. 네트워크와 저장소를 밖에서 넣어 주므로 테스트할 수 있습니다.
interface Cfg { mallId: string; clientId: string; clientSecret: string; redirectUri: string; scope: string }
interface Token { access_token: string; refresh_token: string; expires_at: string; refresh_expires_at: string }
interface OrderRow { order_id: string; order_date: string; payment_date: string | null; paid: boolean; canceled: boolean; payment_amount: number; buyer_name: string; depositor: string; pay_method: string; place_id: string; place_name: string; synced_at: string }
interface ItemRow { item_code: string; order_id: string; product_code: string; sku: string; product_name: string; option_value: string; quantity: number; price: number; status: string; status_text: string; carrier: string; tracking_no: string; claim_reason: string }
interface Store {
  getToken(): Promise<Token | null>;
  saveToken(t: Token): Promise<void>;
  upsert(orders: OrderRow[], items: ItemRow[]): Promise<void>;
  log(ok: boolean, message: string, orders: number): Promise<void>;
}
type F = typeof fetch;
class Reauth extends Error {}

const base = (c: Cfg) => `https://${c.mallId}.cafe24api.com/api/v2`;
// 카페24는 시간대 없는 한국 시각을 줄 때가 있습니다.
const kst = (s: unknown): string | null => {
  if (!s) return null;
  const t = String(s).trim().replace(' ', 'T');
  const d = new Date(/([zZ]|[+-]\d\d:?\d\d)$/.test(t) ? t : t + '+09:00');
  return isNaN(+d) ? null : d.toISOString();
};
const ymd = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const str = (v: unknown) => v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v);

function authorizeUrl(c: Cfg, state: string) {
  const q = new URLSearchParams({ response_type: 'code', client_id: c.clientId, state, redirect_uri: c.redirectUri, scope: c.scope });
  return `${base(c)}/oauth/authorize?${q}`;
}
async function tokenCall(c: Cfg, body: Record<string, string>, f: F): Promise<Token> {
  const r = await f(`${base(c)}/oauth/token`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${c.clientId}:${c.clientSecret}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const why = `카페24 인증 실패 (${r.status}) ${j.error_description || j.error || ''}`.trim();
    throw r.status === 400 || r.status === 401 ? new Reauth(why) : new Error(why);
  }
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: kst(j.expires_at)!, refresh_expires_at: kst(j.refresh_token_expires_at)! };
}
const exchangeCode = (c: Cfg, code: string, f: F = fetch) => tokenCall(c, { grant_type: 'authorization_code', code, redirect_uri: c.redirectUri }, f);

async function accessToken(s: Store, c: Cfg, f: F = fetch, now = new Date()): Promise<string> {
  const t = await s.getToken();
  if (!t) throw new Reauth('카페24가 아직 연결되지 않았습니다.');
  if (+new Date(t.expires_at) - +now > 5 * 6e4) return t.access_token;
  if (+new Date(t.refresh_expires_at) <= +now) throw new Reauth('카페24 연결이 만료되었습니다. 설정에서 다시 연결해 주세요.');
  // 갱신하면 이전 갱신 토큰은 못 쓰게 되므로 받자마자 저장합니다.
  const n = await tokenCall(c, { grant_type: 'refresh_token', refresh_token: t.refresh_token }, f);
  await s.saveToken(n);
  return n.access_token;
}

async function get(url: string, token: string, f: F, wait: (ms: number) => Promise<void>) {
  for (let i = 0; ; i++) {
    const r = await f(url, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    if (r.status === 429 && i < 4) { await wait(1500 * (i + 1)); continue; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Reauth('카페24가 인증을 거절했습니다. 설정에서 다시 연결해 주세요.');
    if (!r.ok) throw new Error(`카페24 주문 조회 실패 (${r.status}) ${j.error?.message || ''}`.trim());
    return j;
  }
}
// deno-lint-ignore no-explicit-any
async function fetchOrders(c: Cfg, token: string, from: Date, to: Date, f: F = fetch, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<any[]> {
  const out = [], limit = 100;
  for (let offset = 0; offset <= 15000; offset += limit) {
    const q = new URLSearchParams({ start_date: ymd(from), end_date: ymd(to), embed: 'items', limit: String(limit), offset: String(offset) });
    const j = await get(`${base(c)}/admin/orders?${q}`, token, f, wait);
    const page = j.orders || [];
    out.push(...page);
    if (page.length < limit) break;
  }
  return out;
}
// deno-lint-ignore no-explicit-any
function mapOrder(o: any, now: Date): { order: OrderRow; items: ItemRow[] } {
  const order: OrderRow = {
    order_id: String(o.order_id), order_date: kst(o.order_date) ?? now.toISOString(), payment_date: kst(o.payment_date),
    paid: o.paid === 'T' || o.paid === true, canceled: o.canceled === 'T' || o.canceled === true,
    payment_amount: Number(o.payment_amount ?? o.actual_order_amount?.payment_amount ?? 0) || 0,
    buyer_name: str(o.buyer?.name ?? o.billing_name), depositor: str(o.billing_name),
    pay_method: str(o.payment_method_name ?? o.payment_method), place_id: str(o.order_place_id || o.market_id), place_name: str(o.order_place_name),
    synced_at: now.toISOString(),
  };
  // deno-lint-ignore no-explicit-any
  const items: ItemRow[] = (o.items || []).map((i: any) => ({
    item_code: String(i.order_item_code), order_id: order.order_id, product_code: str(i.product_code),
    sku: str(i.custom_variant_code || i.custom_product_code), product_name: str(i.product_name), option_value: str(i.option_value),
    quantity: Number(i.quantity) || 1, price: Number(i.product_price ?? 0) + Number(i.option_price ?? 0) || 0,
    status: str(i.order_status), status_text: str(i.status_text), carrier: str(i.shipping_company_name), tracking_no: str(i.tracking_no), claim_reason: str(i.claim_reason),
  }));
  return { order, items };
}
async function sync(s: Store, c: Cfg, f: F = fetch, now = new Date(), days = 45, wait?: (ms: number) => Promise<void>): Promise<number> {
  try {
    const token = await accessToken(s, c, f, now);
    const raw = await fetchOrders(c, token, new Date(+now - days * 864e5), now, f, wait);
    const orders: OrderRow[] = [], items: ItemRow[] = [];
    for (const o of raw) { const m = mapOrder(o, now); orders.push(m.order); items.push(...m.items); }
    await s.upsert(orders, items);
    await s.log(true, '', orders.length);
    return orders.length;
  } catch (e) {
    await s.log(false, (e as Error).message, 0);
    throw e;
  }
}


const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} 값이 설정되지 않았습니다.`); return v; };
const admin = () => createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const cfg = (): Cfg => ({
  mallId: need('CAFE24_MALL_ID'), clientId: need('CAFE24_CLIENT_ID'), clientSecret: need('CAFE24_CLIENT_SECRET'),
  redirectUri: `${need('SUPABASE_URL')}/functions/v1/cafe24-auth`, scope: Deno.env.get('CAFE24_SCOPE') || 'mall.read_order',
});
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// 로그인한 사람이 허용 목록에 있는지 확인합니다.
async function member(db: SupabaseClient, req: Request): Promise<boolean> {
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt) return false;
  const { data } = await db.auth.getUser(jwt);
  const email = data.user?.email;
  if (!email) return false;
  const { data: row } = await db.from('app_users').select('email').ilike('email', email.replace(/[%_\\]/g, '\\$&')).maybeSingle();
  return !!row;
}
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
const store = (db: SupabaseClient): Store => ({
  async getToken() { return ok(await db.from('cafe24_token').select('access_token, refresh_token, expires_at, refresh_expires_at').eq('id', 1).maybeSingle()) as Token | null; },
  async saveToken(t: Token) { ok(await db.from('cafe24_token').upsert({ id: 1, ...t, updated_at: new Date().toISOString() })); },
  async upsert(orders: OrderRow[], items: ItemRow[]) {
    for (let i = 0; i < orders.length; i += 500) ok(await db.from('orders').upsert(orders.slice(i, i + 500)));
    for (let i = 0; i < items.length; i += 500) ok(await db.from('order_items').upsert(items.slice(i, i + 500)));
  },
  async log(good: boolean, message: string, n: number) { await db.from('sync_log').insert({ ok: good, message: message.slice(0, 500), orders: n }); },
});

// 카페24 연결. POST: 로그인한 사람에게 카페24 동의 화면 주소를 줍니다. GET: 카페24가 돌려보낸 코드를 토큰으로 바꿔 저장합니다.

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const site = Deno.env.get('SITE_URL') || '';
  const back = (v: string) => site ? Response.redirect(`${site}${site.includes('?') ? '&' : '?'}cafe24=${encodeURIComponent(v)}`, 302) : new Response(v === 'ok' ? '연결했습니다. 대시보드로 돌아가 주세요.' : v);
  try {
    const db = admin();
    if (req.method === 'POST') {
      if (!(await member(db, req))) return json({ error: '권한이 없습니다.' }, 401);
      const state = crypto.randomUUID();
      const { error } = await db.from('oauth_state').insert({ state });
      if (error) throw new Error(error.message);
      return json({ url: authorizeUrl(cfg(), state) });
    }
    const q = new URL(req.url).searchParams, state = q.get('state') || '', code = q.get('code') || '';
    if (q.get('error')) return back(q.get('error_description') || q.get('error')!);
    // 우리가 방금 만든 요청에 대한 응답인지 확인하고, 한 번 쓴 값은 지웁니다.
    const { data } = await db.from('oauth_state').delete().eq('state', state).gte('created_at', new Date(Date.now() - 10 * 6e4).toISOString()).select('state');
    if (!code || !data?.length) return back('연결 요청이 만료되었습니다. 다시 시도해 주세요.');
    await store(db).saveToken(await exchangeCode(cfg(), code));
    await db.from('oauth_state').delete().lt('created_at', new Date(Date.now() - 864e5).toISOString());
    return back('ok');
  } catch (e) {
    return req.method === 'POST' ? json({ error: (e as Error).message }, 500) : back((e as Error).message);
  }
});
