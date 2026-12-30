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
  // 끝까지 성공한 수집 결과로 미답변 글 목록 전체를 한 번에 바꾸고 성공 상태를 함께 기록합니다.
  // 전부 되거나 전혀 안 되어야 합니다. 더 새로운 수집이 이미 반영돼 있으면 바꾸지 않고 false를 돌려줍니다.
  replaceInquiries(rows: InquiryRow[], runAt: string): Promise<boolean>;
  inquiryState(ok: boolean, message: string, count: number, at: string): Promise<void>;
}
// 저장하는 것은 이것뿐입니다. 본문, 이메일, 회원 아이디, IP, 주문번호, 작성자 이름은 받아도 버립니다.
interface InquiryRow { board_no: number; article_no: number; title: string; created_at: string; product_no: number | null; secret: boolean; synced_at: string }
interface QnaCfg { boards: number[]; since: string }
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
    if (!r.ok) throw new Error(`카페24 조회 실패 (${r.status}) ${j.error?.message || ''}`.trim());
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

// ---- 미답변 Q&A (게시판 글). 주문 수집과 따로 돌고, 실패해도 주문 수집에는 영향을 주지 않습니다.
// 공식 문서(2026-12-01) 기준: limit 1~100, offset 0~8000, reply_status N=답변 전 / P=처리중 / C=답변 완료.
const DAY = 864e5, PAGE = 100, MAX_OFFSET = 8000, SPAN = 360, TRIES = 3;
const dkey = (d: Date) => d.toISOString().slice(0, 10);
const dnum = (k: string) => +new Date(k + 'T00:00:00Z');
// 날짜 검색은 한 번에 1년까지라서 전체 기간을 360일 이하 구간으로 나눕니다.
// 이웃한 구간은 경계 날짜 하루를 함께 포함합니다. 끝 날짜를 서버가 포함하든 안 하든 경계의 글이 빠지지 않게 하려는 것이고,
// 두 번 읽힌 글은 글 번호로 하나로 합칩니다.
function windows(since: string, now: Date, span = SPAN): [string, string][] {
  const out: [string, string][] = [], end = ymd(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || isNaN(dnum(since))) throw new Error('CAFE24_QNA_SINCE 날짜 형식이 잘못되었습니다 (예: 2015-01-01).');
  for (let a = since; a <= end;) {
    const b = dkey(new Date(dnum(a) + (span - 1) * DAY)), to = b > end ? end : b;
    out.push([a, to]);
    if (to === end) break;
    a = to;
  }
  return out;
}
// 수집 범위: 게시판마다 매번 "최근 30일"만 읽습니다. 그보다 오래된 답변 전 글은 대상이 아닙니다.
// 최근 30일 = 한국 날짜로 오늘과 그 앞의 29일, 양 끝을 포함해 달력 날짜 30개입니다.
// 시각이 아니라 한국 달력 날짜끼리 계산하므로 자정, 월말, 윤년에도 항상 30개입니다.
const QNA_DAYS = 30;
const qnaSince = (now: Date) => dkey(new Date(dnum(ymd(now)) - (QNA_DAYS - 1) * DAY));
class Shifted extends Error {}
// 한 구간을 끝까지 읽습니다. 읽는 도중 글이 답변되거나 새로 올라와 순서가 밀리면 글이 빠질 수 있어서, 아래 세 가지로 알아챕니다.
//  1) 다음 페이지를 한 줄 겹쳐서 요청해, 앞 페이지의 마지막 글이 다음 페이지의 첫 글과 같은지 봅니다.
//  2) 같은 글이 한 구간 안에서 두 번 나오면 밀린 것으로 봅니다.
//  3) 요청한 기간과 하루 넘게 어긋난 글이 오면 날짜 조건이 먹지 않은 것으로 봅니다.
// deno-lint-ignore no-explicit-any
async function readWindow(c: Cfg, token: string, board: number, from: string, to: string, f: F, wait: (ms: number) => Promise<void>): Promise<any[] | 'split'> {
  const out = [], ids = new Set<string>(), id = (a: unknown) => String((a as { article_no?: unknown })?.article_no);
  for (let offset = 0; ; offset += PAGE - 1) {
    if (offset > MAX_OFFSET) return 'split';
    const q = new URLSearchParams({ reply_status: 'N', start_date: from, end_date: to, limit: String(PAGE), offset: String(offset) });
    const j = await get(`${base(c)}/admin/boards/${board}/articles?${q}`, token, f, wait);
    if (!Array.isArray(j.articles)) throw new Error('카페24 게시판 응답 형식이 예상과 다릅니다.');
    if (j.articles.length > PAGE) throw new Error('카페24가 요청한 것보다 많은 글을 한 번에 보냈습니다.');
    let page = j.articles;
    if (offset > 0) {
      if (!page.length || id(page[0]) !== id(out[out.length - 1])) throw new Shifted();
      page = page.slice(1);
    }
    for (const a of page) {
      if (ids.has(id(a))) throw new Shifted();
      ids.add(id(a));
      const d = kst(a?.created_date);
      if (d) { const k = dnum(ymd(new Date(d))); if (k < dnum(from) - DAY || k > dnum(to) + DAY) throw new Error(`요청한 기간(${from}~${to}) 밖의 글이 왔습니다. 날짜 조건이 적용되지 않은 것 같습니다.`); }
      out.push(a);
    }
    if (j.articles.length < PAGE) return out;
  }
}
// deno-lint-ignore no-explicit-any
async function articles(c: Cfg, token: string, board: number, from: string, to: string, f: F, wait: (ms: number) => Promise<void>): Promise<any[]> {
  for (let i = 1; ; i++) {
    try {
      const r = await readWindow(c, token, board, from, to, f, wait);
      if (r !== 'split') return r;
      break;
    } catch (e) {
      if (!(e instanceof Shifted)) throw e;
      // 밀림을 알아채면 그 구간을 처음부터 다시 읽고, 계속 밀리면 수집 전체를 실패로 돌립니다.
      if (i >= TRIES) throw new Error(`게시판 ${board}의 ${from}~${to} 구간을 읽는 동안 목록이 계속 바뀌어 끝까지 읽지 못했습니다.`);
      await wait(500 * i);
    }
  }
  // offset 한도(8000)를 넘는 구간은 자르지 않고 반으로 나눠 다시 읽습니다. 나눈 두 구간도 경계 날짜를 함께 포함합니다.
  if (from === to) throw new Error(`${from} 하루의 글이 너무 많아 끝까지 읽지 못했습니다.`);
  const days = Math.round((dnum(to) - dnum(from)) / DAY), mid = dkey(new Date(dnum(from) + Math.floor(days / 2) * DAY));
  const second = days === 1 ? to : mid;
  return [...await articles(c, token, board, from, mid, f, wait), ...await articles(c, token, board, second, to, f, wait)];
}
const yes = (v: unknown) => v === 'T' || v === true;
// deno-lint-ignore no-explicit-any
function mapArticle(a: any, board: number, now: Date): InquiryRow | null {
  // 글 번호나 작성 시각을 읽지 못하면 그 글만 빼거나 값을 지어내지 않고 수집 전체를 실패로 돌립니다.
  // 응답 모양이 예상과 다르다는 뜻이라, 그대로 진행하면 글이 조용히 빠질 수 있기 때문입니다.
  const raw = a?.article_no, no = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(no) || no <= 0) throw new Error(`게시판 ${board}의 글 번호를 읽지 못했습니다.`);
  // 공지, 답글, 지워진 글, 이미 답변된 글은 뺍니다. 필드가 없으면 빼지 않습니다.
  if (yes(a.notice) || yes(a.deleted) || Number(a.reply_depth) > 0 || (a.reply_status != null && a.reply_status !== 'N')) return null;
  const created = kst(a.created_date);
  if (!created) throw new Error(`게시판 ${board} 글 ${no}의 작성 시각을 읽지 못했습니다.`);
  const pn = Number(a.product_no);
  return { board_no: board, article_no: no, title: str(a.title).trim().slice(0, 80), created_at: created,
    product_no: Number.isFinite(pn) && pn > 0 ? pn : null, secret: yes(a.secret), synced_at: now.toISOString() };
}
// 돌려주는 값: 미답변 글 수. 연결되지 않았거나 중간에 실패하면 null이고, 그때는 기존 목록을 건드리지 않습니다.
async function syncInquiries(s: Store, c: Cfg, q: QnaCfg, f: F = fetch, now = new Date(), wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<number | null> {
  const at = now.toISOString();
  try {
    if (!c.scope.split(/[,\s]+/).includes('mall.read_community')) throw new Error('게시판 읽기 권한이 아직 없습니다.');
    if (!q.boards.length) throw new Error('Q&A 게시판 번호가 설정되지 않았습니다.');
    const token = await accessToken(s, c, f, now), seen = new Map<string, InquiryRow>(), today = ymd(now);
    for (const board of q.boards) for (const [from, to] of windows(q.since, now)) {
      for (const a of await articles(c, token, board, from, to, f, wait)) {
        // 응답에 게시판 번호가 있는데 요청한 것과 다르면 엉뚱한 글이 섞인 것이므로 멈춥니다.
        if (a?.board_no != null && Number(a.board_no) !== board) throw new Error(`게시판 ${board}를 요청했는데 다른 게시판의 글이 왔습니다.`);
        const r = mapArticle(a, board, now); if (!r) continue;
        // 범위는 작성 시각의 한국 날짜로 판단합니다. 서버가 날짜를 다른 시간대로 해석해 하루 어긋난 글을 주더라도 정의한 범위 밖이면 넣지 않습니다.
        const day = ymd(new Date(r.created_at)); if (day < q.since || day > today) continue;
        // 같은 게시판의 같은 글 번호가 구간 경계에서 두 번 읽힌 경우에만 하나로 칩니다. 서로 다른 글을 합치지 않습니다.
        seen.set(`${board}:${r.article_no}`, r);
      }
    }
    // 여기까지 왔으면 모든 게시판, 모든 구간, 모든 페이지를 읽은 것입니다.
    // 목록 교체와 성공 기록은 데이터베이스 안에서 한 번에 처리됩니다.
    await s.replaceInquiries([...seen.values()], at);
    return seen.size;
  } catch (e) {
    await s.inquiryState(false, (e as Error).message, 0, at).catch(() => {});
    return null;
  }
}


const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} 값이 설정되지 않았습니다.`); return v; };
const admin = () => createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const cfg = (): Cfg => ({
  mallId: need('CAFE24_MALL_ID'), clientId: need('CAFE24_CLIENT_ID'), clientSecret: need('CAFE24_CLIENT_SECRET'),
  redirectUri: `${need('SUPABASE_URL')}/functions/v1/cafe24-auth`, scope: Deno.env.get('CAFE24_SCOPE') || 'mall.read_order',
});
const qna = (): QnaCfg => ({
  boards: (Deno.env.get('CAFE24_QNA_BOARDS') || '').split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0),
  since: qnaSince(new Date()),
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
  async replaceInquiries(rows: InquiryRow[], runAt: string) {
    // 한 번의 호출 = 한 트랜잭션. 지우기와 넣기, 성공 기록이 함께 되거나 함께 취소됩니다.
    return ok(await db.rpc('replace_inquiries', { p_rows: rows, p_run_at: runAt })) as boolean;
  },
  async inquiryState(_good: boolean, message: string, _count: number, at: string) {
    // 실패 기록 전용입니다 (성공은 replace_inquiries가 기록). 더 새로운 기록이 있으면 덮지 않고, 마지막 성공 시각과 건수는 그대로 둡니다.
    ok(await db.rpc('inquiry_failed', { p_message: message.slice(0, 300), p_run_at: at }));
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
