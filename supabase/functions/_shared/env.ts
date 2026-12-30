import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { Cfg, InquiryRow, ItemRow, OrderRow, QnaCfg, Store, Token } from './core.ts';

const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} 값이 설정되지 않았습니다.`); return v; };
export const admin = () => createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
export const cfg = (): Cfg => ({
  mallId: need('CAFE24_MALL_ID'), clientId: need('CAFE24_CLIENT_ID'), clientSecret: need('CAFE24_CLIENT_SECRET'),
  redirectUri: `${need('SUPABASE_URL')}/functions/v1/cafe24-auth`, scope: Deno.env.get('CAFE24_SCOPE') || 'mall.read_order',
});
export const qna = (): QnaCfg => ({
  boards: (Deno.env.get('CAFE24_QNA_BOARDS') || '').split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0),
  since: Deno.env.get('CAFE24_QNA_SINCE') || '2010-01-01',
});
export const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// 로그인한 사람이 허용 목록에 있는지 확인합니다.
export async function member(db: SupabaseClient, req: Request): Promise<boolean> {
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt) return false;
  const { data } = await db.auth.getUser(jwt);
  const email = data.user?.email;
  if (!email) return false;
  const { data: row } = await db.from('app_users').select('email').ilike('email', email.replace(/[%_\\]/g, '\\$&')).maybeSingle();
  return !!row;
}
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
export const store = (db: SupabaseClient): Store => ({
  async getToken() { return ok(await db.from('cafe24_token').select('access_token, refresh_token, expires_at, refresh_expires_at').eq('id', 1).maybeSingle()) as Token | null; },
  async saveToken(t: Token) { ok(await db.from('cafe24_token').upsert({ id: 1, ...t, updated_at: new Date().toISOString() })); },
  async upsert(orders: OrderRow[], items: ItemRow[]) {
    for (let i = 0; i < orders.length; i += 500) ok(await db.from('orders').upsert(orders.slice(i, i + 500)));
    for (let i = 0; i < items.length; i += 500) ok(await db.from('order_items').upsert(items.slice(i, i + 500)));
  },
  async replaceInquiries(rows: InquiryRow[], boards: number[], runAt: string) {
    for (let i = 0; i < rows.length; i += 500) ok(await db.from('inquiries').upsert(rows.slice(i, i + 500)));
    ok(await db.from('inquiries').delete().in('board_no', boards).lt('synced_at', runAt));
    ok(await db.from('inquiries').delete().not('board_no', 'in', `(${boards.join(',')})`));
  },
  async inquiryState(good: boolean, message: string, count: number, at: string) {
    // 실패했을 때는 마지막 성공 시각과 건수를 그대로 둡니다.
    ok(await db.from('inquiry_state').upsert(good ? { id: 1, ok: true, message: '', count, ran_at: at, last_ok_at: at } : { id: 1, ok: false, message: message.slice(0, 300), ran_at: at }));
  },
  async log(good: boolean, message: string, n: number) { await db.from('sync_log').insert({ ok: good, message: message.slice(0, 500), orders: n }); },
});
