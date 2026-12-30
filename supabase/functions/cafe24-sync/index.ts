// 카페24 주문을 가져와 데이터베이스에 넣습니다. 10분마다 자동으로, 또는 설정 화면의 "지금 수집"으로 실행됩니다.
import { Reauth, sync } from '../_shared/core.ts';
import { admin, cfg, cors, json, member, store } from '../_shared/env.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST만 받습니다.' }, 405);
  try {
    const db = admin();
    const secret = Deno.env.get('CRON_SECRET');
    const cron = !!secret && req.headers.get('x-cron-secret') === secret;
    if (!cron && !(await member(db, req))) return json({ error: '권한이 없습니다.' }, 401);
    return json({ orders: await sync(store(db), cfg()) });
  } catch (e) {
    return json({ error: (e as Error).message }, e instanceof Reauth ? 409 : 500);
  }
});
