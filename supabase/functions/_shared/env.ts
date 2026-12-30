import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { type Cfg, type InquiryRow, type ItemRow, type OrderRow, type QnaCfg, qnaSince, type Store, type Token } from './core.ts';

const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`${k} 값이 설정되지 않았습니다.`); return v; };
export const admin = () => createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
export const cfg = (): Cfg => ({
  mallId: need('CAFE24_MALL_ID'), clientId: need('CAFE24_CLIENT_ID'), clientSecret: need('CAFE24_CLIENT_SECRET'),
  redirectUri: `${need('SUPABASE_URL')}/functions/v1/cafe24-auth`, scope: Deno.env.get('CAFE24_SCOPE') || 'mall.read_order',
});
export const qna = (): QnaCfg => ({
  boards: (Deno.env.get('CAFE24_QNA_BOARDS') || '').split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0),
  since: qnaSince(new Date()),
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
