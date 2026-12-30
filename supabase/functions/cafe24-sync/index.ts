// 카페24 주문을 가져와 데이터베이스에 넣습니다. 10분마다 자동으로, 또는 설정 화면의 "지금 수집"으로 실행됩니다.
import { Reauth, sync, syncInquiries } from '../_shared/core.ts';
import { admin, cfg, cors, json, member, qna, store } from '../_shared/env.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST만 받습니다.' }, 405);
  try {
    const db = admin();
    const secret = Deno.env.get('CRON_SECRET');
    const cron = !!secret && req.headers.get('x-cron-secret') === secret;
    if (!cron && !(await member(db, req))) return json({ error: '권한이 없습니다.' }, 401);
    const st = store(db), orders = await sync(st, cfg());
    // 주문 수집이 끝난 뒤에 따로 돕니다. 실패하면 null이고 주문 결과는 그대로 돌려줍니다.
    return json({ orders, inquiries: await syncInquiries(st, cfg(), qna()) });
  } catch (e) {
    return json({ error: (e as Error).message }, e instanceof Reauth ? 409 : 500);
  }
});
