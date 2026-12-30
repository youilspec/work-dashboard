// 카페24 연결. POST: 로그인한 사람에게 카페24 동의 화면 주소를 줍니다. GET: 카페24가 돌려보낸 코드를 토큰으로 바꿔 저장합니다.
import { authorizeUrl, exchangeCode } from '../_shared/core.ts';
import { admin, cfg, cors, json, member, store } from '../_shared/env.ts';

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
