// 화면과 무관한 계산만 모은 파일입니다. 브라우저와 테스트에서 같이 씁니다.
(function (g) {
  const KST = 'Asia/Seoul', DAY = 864e5;
  const LATE = 2;   // 결제 후 이 영업일 수를 넘기면 발송지연
  const dayKey = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: KST });
  const kstMidnight = k => new Date(k + 'T00:00:00+09:00');
  const weekday = k => new Date(kstMidnight(k).getTime() + 9 * 36e5).getUTCDay();

  // from 다음 날부터 to 당일까지의 평일 수 (공휴일은 반영하지 않음)
  function bizDays(from, to) {
    let k = dayKey(from), n = 0; const end = dayKey(to);
    while (k < end) { k = dayKey(kstMidnight(k).getTime() + DAY + 36e5); const w = weekday(k); if (w !== 0 && w !== 6) n++; }
    return n;
  }
  function age(from, now) {
    const m = Math.max(0, Math.floor((new Date(now) - new Date(from)) / 6e4));
    return m < 60 ? m + '분' : m < 1440 ? Math.floor(m / 60) + '시간' : Math.floor(m / 1440) + '일';
  }
  function fmt(d) {
    const p = {}; for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: KST, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(d))) p[x.type] = x.value;
    return `${+p.month}.${+p.day} ${p.hour}:${p.minute}`;
  }
  // 연결 토큰이 남아 있어도 실제 수집은 실패할 수 있다. 오류 원문은 화면에 노출하지 않는다.
  function cafe24Issue(message) {
    const s = String(message || '').replace(/\+/g, ' ');
    if (/invalid[_ ]scope|insufficient[_ ]scope|scope.+invalid|권한(이|이 아직)? (없|부족)/i.test(s)) return 'scope';
    if (/로그인.{0,8}실패|인증.{0,8}(거절|실패|만료|필요)|연결이 만료|invalid[_ ](?:token|grant)|unauthorized|\(401\)|2차\s*인증|허용.{0,8}IP|IP.{0,16}(차단|불가|허용|denied|blocked|not allowed)/i.test(s)
        && !/\(5\d\d\)|\(429\)/.test(s)) return 'login';
    if (/\(403\)|forbidden/i.test(s)) return 'access';
    return 'other';
  }
  function syncAlert(status, now = Date.now()) {
    const { connected, last_ok, last_run, last_message } = status;
    if (last_ok === false) {
      const issue = cafe24Issue(last_message);
      if (issue === 'login') return { kind: issue, title: '카페24 로그인 실패로 주문 데이터를 수집하지 못했습니다.',
        help: '이전 주문만 표시됩니다. 카페24에 직접 로그인하고, IP가 바뀌었다면 허용 IP와 2차 인증을 확인해 주세요.' };
      if (issue === 'scope') return { kind: issue, title: '카페24 조회 권한이 부족해 주문을 수집하지 못했습니다.',
        help: '카페24 앱의 주문 읽기 권한을 확인해 주세요.' };
      if (issue === 'access') return { kind: issue, title: '카페24가 접근을 거부해 주문을 수집하지 못했습니다.',
        help: '카페24 로그인 상태와 허용 IP, 앱 권한을 확인해 주세요.' };
      if (connected !== false) return { kind: 'other', title: '카페24 주문 수집에 실패했습니다.',
        help: '저장된 주문만 표시합니다. 설정에서 수집 상태를 확인해 주세요.' };
    }
    if (connected === false) return { kind: 'offline', title: '카페24 연결이 끊겨 주문을 수집할 수 없습니다.',
      help: '설정에서 카페24 연결을 확인해 주세요.' };
    if (last_run && now - Date.parse(last_run) >= 30 * 60000) return { kind: 'late',
      title: '카페24 주문 수집 기록이 30분 이상 갱신되지 않았습니다.', help: '저장된 주문만 표시합니다. 자동 수집 상태를 확인해 주세요.' };
    return null;
  }
  function channel(id, name, market) {
    const s = [id, name, market].join(' ').toLowerCase();
    if (/naver|ncheckout|네이버/.test(s)) return '네이버';
    if (/kakao|카카오/.test(s)) return '카카오';
    const i = String(id || '').toLowerCase();
    if (!i || ['cafe24', 'self', 'pc', 'mobile', 'mobile_d', 'mobile_web'].includes(i)) return '카페24';
    return name || id;
  }
  // 카페24 주문상태 코드: N 정상, C 취소, R 반품, E 교환
  function group(code) {
    const c = String(code || '');
    if (c[0] === 'C') return '취소'; if (c[0] === 'R') return '반품'; if (c[0] === 'E') return '교환';
    if (c === 'N00') return '입금전'; if (c === 'N30') return '배송중'; if (c === 'N40' || c === 'N50') return '배송완료';
    return '배송준비';
  }
  function claim(code) {
    const t = code[0], n = +code.slice(1);
    const fin = n === 40 || (t === 'C' && n >= 47);
    const step = n <= 12 ? 0 : n === 30 ? 1 : (n === 13 || n === 31) ? 2 : 3;
    const next = t === 'C' ? (n <= 12 ? '취소 승인' : '환불 처리')
      : n <= 12 ? '접수 확인' : n === 30 ? '수거 대기' : step === 2 ? '입고 확인' : t === 'E' ? '교환 발송' : '환불 처리';
    return { fin, step, next, act: n !== 30 };
  }
  const norm = s => String(s || '').toLowerCase().replace(/[\s\-_/()[\],.=:·]/g, '');
  const optVals = v => String(v || '').split(/[,;]\s*/).map(x => x.includes('=') ? x.split('=').slice(1).join('=') : x).filter(Boolean).join(' ');

  // 글로벌TOPK 신청이 한국에 도착하는 때. 2026-10-31~12-30 유일기획 신청 79건의 신청→출고는 가운데 절반이 9~14일(중앙값 11일),
  // 중국 창고에 들어온 품목 185개의 입고→출고는 4~8일이었다. 출고 당일이나 다음 날 한국 창고 재고에 잡힌다. 주말은 다음 월요일로 민다.
  // 통장 입금 중 주문과 자동으로 맞춰지지 않은 것(페이액션 실패 건)을 입금 전 주문과 견줍니다.
  // 이름이 같은데 금액이 다르거나, 금액이 같은데 이름이 다른 주문만 돌려줍니다. 아직 입금하지 않은 주문은 넣지 않습니다.
  const NOT_BUYER = /포인트|캐시백|정산\d*$|토스|toss|비바리퍼블리카|네이버페이|카카오페이|보다기획|유일기획|세종무역|결산이자/i;
  function deposits(rows, D, now) {
    const nk = s => String(s || '').replace(/\s+/g, '').toLowerCase(), won = v => Number(v).toLocaleString('ko-KR') + '원';
    // 은행은 긴 이름을 잘라 보내므로 5자 이상이면 앞부분만 같아도 같은 이름으로 본다
    const same = (a, b) => !!a && !!b && (a === b || Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));
    const L = (rows || []).filter(r => !NOT_BUYER.test(r.name)).map(r => ({ id: r.id, name: r.name, amount: +r.amount, at: r.paid_at, k: nk(r.name), t: Date.parse(r.paid_at) })).sort((a, b) => a.t - b.t);
    const open = (D || []).filter(d => !/가상|icash/i.test(d.method)), after = (r, d) => r.t >= Date.parse(d.at) - 36e5;
    const mine = open.map(d => L.filter(r => after(r, d) && [d.who, d.dep].some(n => same(nk(n), r.k)))), total = l => l.reduce((s, r) => s + r.amount, 0);
    // 이름과 금액이 모두 맞는 입금(나눠 낸 합계 포함)은 오류가 아니다. 먼저 짝지어 빼 두어 같은 손님의 다른 주문에 오류로 잡히지 않게 한다.
    const used = new Set(), ok = new Set(), free = i => mine[i].filter(r => !used.has(r.id)), pair = (i, l) => { l.forEach(r => used.add(r.id)); ok.add(i); };
    open.forEach((d, i) => { const r = free(i).find(r => r.amount === d.amt); if (r) pair(i, [r]); });
    open.forEach((d, i) => { const l = free(i); if (!ok.has(i) && l.length && total(l) === d.amt) pair(i, l); });
    const taken = new Set(mine.flat().map(r => r.id));
    return open.map((d, i) => {
      if (ok.has(i) || d.amt == null) return null;
      let hits = free(i), kind = 'amount', sum = total(hits), why;
      if (hits.length) why = `금액이 다름, ${won(Math.abs(sum - d.amt))} ${sum < d.amt ? '부족' : '초과'}`;
      else {
        hits = L.filter(r => !taken.has(r.id) && r.amount === d.amt && after(r, d));
        if (!hits.length) return null;
        kind = 'name'; sum = d.amt; why = '이름이 다름';
      }
      return { ...d, oid: d.id, id: `${d.id}~${hits.map(r => r.id).join('_')}`, got: sum, kind, why, by: [...new Set(hits.map(r => r.name))].join(', '), hits: hits.map(({ name, amount, at }) => ({ name, amount, at })), paid: hits[hits.length - 1].at };
    }).filter(Boolean).sort((a, b) => new Date(b.paid) - new Date(a.paid));
  }

  const GTK_APPLY = [9, 14], GTK_WH = [4, 8];
  const addDays = (k, n) => { k = dayKey(kstMidnight(k).getTime() + n * DAY + 36e5); while ([0, 6].includes(weekday(k))) k = dayKey(kstMidnight(k).getTime() + DAY + 36e5); return k; };
  function gtkEta(r) {
    if (r.shipped_on) return [addDays(r.shipped_on, 0), addDays(r.shipped_on, 1)];
    const [from, w] = r.wh_in_at ? [r.wh_in_at, GTK_WH] : [r.applied_at, GTK_APPLY];
    return [addDays(dayKey(from), w[0]), addDays(dayKey(from), w[1] + 1)];
  }
  // 0 신청, 1 중국 내 배송, 2 중국 창고 검수, 3 한국으로 출고
  const gtkStep = r => r.shipped_on || r.status === '출고완료' ? 3 : r.wh_in_at || /입고완료|검수완료|출고대기/.test(r.status) ? 2 : r.tracking ? 1 : 0;
  // 검수가 끝나 수량이 확정됐는지. 불량이 적혔거나 검수완료, 출고완료일 때만 확정으로 본다.
  const gtkSure = r => r.bad != null || /검수완료|출고완료/.test(r.status);
  const gtkGood = r => Math.max(0, r.bad != null ? Math.min(r.qty, r.ordered - r.bad) : r.qty);

  function build(raw) {
    const now = new Date(raw.now || Date.now());
    const P = {}, byBar = {}, byName = {};
    for (const s of raw.stock || []) {
      P[s.code] = { code: s.code, name: s.name, stock: s.qty, week: 0 };
      if (s.barcode) byBar[s.barcode] = s.code;
      byName[norm(s.name)] = s.code;
    }
    // 주문 상품을 재고 상품에 잇는 순서: 자체상품코드, 바코드, 상품명+옵션
    const keyOf = (codes, name, opt) => {
      for (const c of codes) if (c) { if (P[c] && P[c].stock != null) return c; if (byBar[c]) return byBar[c]; }
      const full = (name + ' ' + optVals(opt)).trim(), n = norm(full);
      if (byName[n]) return byName[n];
      const k = 'x:' + n; if (!P[k]) P[k] = { code: '', name: full, stock: null, week: 0 }; return k;
    };
    const O = [], D = [], sales = {};
    for (const o of raw.orders || []) {
      const ch = channel(o.place_id, o.place_name, '');
      const items = o.order_items || [];
      if (o.paid && !o.canceled) { const k = dayKey(o.order_date); (sales[k] = sales[k] || {})[ch] = (sales[k][ch] || 0) + (+o.payment_amount || 0); }
      for (const it of items) {
        const g0 = group(it.status), g = o.canceled && !['취소', '반품', '교환'].includes(g0) ? '취소' : g0, p = keyOf([it.sku, it.product_code], it.product_name || '', it.option_value);
        const b = g === '배송준비' && o.payment_date ? bizDays(o.payment_date, now) : 0;
        if (o.paid && !['취소', '입금전'].includes(g) && now - new Date(o.order_date) < 7 * DAY) P[p].week += it.quantity;
        O.push({ id: it.item_code, oid: o.order_id, at: o.order_date, pay: o.payment_date, who: o.buyer_name || '', p, q: it.quantity, ch, g,
          code: it.status, st: it.status_text || g, ship: [it.carrier, it.tracking_no].filter(Boolean).join(' '), late: b > LATE ? b : 0,
          sum: (+it.price || 0) * it.quantity, reason: it.claim_reason || '' });
      }
      // amt 구매금액(상품 + 배송비 - 할인), got 입금액. 구매금액을 아직 받지 못했으면 지어내지 않고 비워 둔다.
      if (!o.paid && !o.canceled && items.some(it => it.status === 'N00'))
        D.push({ id: o.order_id, who: o.buyer_name || '', dep: o.depositor || '', amt: o.amount_due == null ? null : (+o.amount_due || 0) + (+o.payment_amount || 0), got: +o.payment_amount || 0, method: o.pay_method || '', at: o.order_date,
          names: items.map(it => keyOf([it.sku, it.product_code], it.product_name || '', it.option_value)) });
    }
    O.sort((a, b) => new Date(b.at) - new Date(a.at)); D.sort((a, b) => new Date(a.at) - new Date(b.at));
    const C = O.filter(o => ['취소', '반품', '교환'].includes(o.g)).filter(o => /^[CRE]/.test(o.code || '')).map(o => ({ ...o, ...claim(o.code) })).filter(c => !c.fin);
    // GTK 물량: 반품 신청, 제외, 이미 입고된 것은 오는 중에서 뺀다. 상품코드는 바코드 BA3A 뒤 숫자.
    const T = (raw.gtk || []).filter(r => !r.returned && !r.excluded), yields = {}, today0 = dayKey(now);
    for (const r of T) if (gtkSure(r) && r.ordered > 0) { const y = yields[r.barcode] = yields[r.barcode] || { q: 0, o: 0 }; y.q += gtkGood(r); y.o += r.ordered; }
    const gtk = r => {
      const sure = gtkSure(r), y = yields[r.barcode], rate = sure || !y ? 1 : Math.min(1, y.q / y.o), [e1, e2] = gtkEta(r), step = gtkStep(r), late = e2 < today0;
      const code = r.barcode.slice(4);
      return { id: 'g' + r.it_code, it: r.it_code, gtk: true, p: P[code] ? code : keyOf([code, r.barcode], r.name, ''), q: sure ? gtkGood(r) : Math.round(gtkGood(r) * rate), ordered: r.ordered, bad: r.bad, sure, rate: sure || !y ? null : rate,
        eta1: late ? null : e1 < today0 ? today0 : e1, eta: late ? null : e2, due: e2, late, step, unpaid: r.status === '결제대기', paid: r.status === '결제완료', lost: r.present === false, gr: r.gr_code, order: r.order_no, applied: r.applied_at, wh: r.wh_in_at, ship: r.shipped_on, got: r.received_at, by: r.received_by, note: '' };
    };
    const GR = T.filter(r => r.received_at).map(gtk).sort((a, b) => new Date(b.got) - new Date(a.got));
    const G = T.filter(r => !r.received_at).map(gtk).concat((raw.incoming || []).map(r => ({ id: 'g' + r.id, rid: r.id, p: r.code && P[r.code] ? r.code : keyOf([r.code], r.name, ''), q: r.qty, eta: r.eta, step: r.step || 0, note: r.note || '' })))
      .sort((a, b) => String(a.eta || '9').localeCompare(String(b.eta || '9')));
    const chans = ['카페24', '네이버', '카카오']; for (const k in sales) for (const c in sales[k]) if (!chans.includes(c)) chans.push(c);
    const days = []; const today = dayKey(now);
    for (let i = 29; i >= 0; i--) {
      const k = dayKey(kstMidnight(today).getTime() - i * DAY + 36e5), by = sales[k] || {};
      days.push({ k, l: `${+k.slice(5, 7)}.${+k.slice(8)}`, w: '일월화수목금토'[weekday(k)], by, t: chans.reduce((s, c) => s + (by[c] || 0), 0) });
    }
    const need = p => O.reduce((s, o) => s + (o.p === p && o.g === '배송준비' ? o.q : 0), 0);
    const left = p => P[p].stock == null ? null : P[p].stock - need(p);
    const inc = p => G.find(x => x.p === p);
    const incq = p => G.reduce((s, x) => s + (x.p === p ? x.q : 0), 0);
    const perDay = p => P[p].week / 7;
    // 추가주문 = (확보 기간 + 도착까지 걸리는 기간) 동안의 예상 판매 - 남은재고 - 입고 예정
    const more = (p, cover, lead) => left(p) == null ? null : Math.max(0, Math.ceil(perDay(p) * (cover + lead) - 1e-9) - left(p) - incq(p));
    const lasts = p => left(p) == null || !perDay(p) ? null : Math.max(0, Math.floor((left(p) + incq(p)) / perDay(p) + 1e-9));
    const urgent = (p, cover, lead) => more(p, cover, lead) > 0 && lasts(p) != null && lasts(p) <= lead;
    // 늦어도 이날까지 주문해야 입고 예정분까지 다 팔리기 전에 다음 물량이 도착한다. 오늘이거나 지났으면 오늘을 돌려준다.
    const orderBy = (p, cover, lead) => more(p, cover, lead) > 0 && lasts(p) != null ? dayKey(kstMidnight(today).getTime() + Math.max(0, lasts(p) - lead) * DAY + 36e5) : null;
    // 지금 재고가 떨어지는 날과, 입고 예정분이 이르게/늦게 올 때 도착 전까지 비는 날 수
    const runout = p => {
      const l = left(p), d = perDay(p); if (l == null || !d) return null;
      const gap = f => { let t = 0, have = l, g = 0; for (const x of G.filter(x => x.p === p && x.eta).sort((a, b) => (f(a) < f(b) ? -1 : 1))) {
        const at = Math.max(t, Math.round((Date.parse(f(x)) - Date.parse(today)) / DAY)), end = t + Math.max(0, have) / d; g += Math.max(0, at - end); have = Math.max(have, 0) - Math.min(Math.max(have, 0), (at - t) * d) + Math.min(have, 0) + x.q; t = at; } return Math.round(g); };
      const n = Math.max(0, Math.floor(l / d + 1e-9));
      return { n, day: dayKey(kstMidnight(today).getTime() + n * DAY + 36e5), gap: G.some(x => x.p === p && x.eta) ? [gap(x => x.eta1 || x.eta), gap(x => x.eta)] : null };
    };
    const paidToday = (raw.orders || []).filter(o => o.paid && !o.canceled && dayKey(o.order_date) === today).length;
    return { now, P, O, D, C, G, GR, orderBy, runout, days, chans, paidToday, need, left, inc, incq, more, lasts, urgent };
  }

  // 이지어드민 재고 파일(엑셀이나 붙여넣은 표)에서 열을 찾아 재고 목록으로 바꿉니다.
  function guessStock(rows) {
    const h = rows.findIndex(r => r.some(c => /상품명|품명/.test(String(c))));
    if (h < 0) return null;
    const head = rows[h].map(c => String(c || '').replace(/\s/g, ''));
    const find = (...res) => { for (const re of res) { const i = head.findIndex(c => re.test(c)); if (i >= 0) return i; } return -1; };
    return { head: h, cols: { code: find(/^상품코드$/, /상품코드|품목코드|코드/), barcode: find(/바코드/), name: find(/^상품명$/, /상품명|품명/), qty: find(/^(현재고|정상재고|가용재고|재고)$/, /현재고|정상재고|가용재고/, /재고/) } };
  }
  function stockRows(rows, head, cols) {
    const out = [], seen = new Set();
    for (const r of rows.slice(head + 1)) {
      const name = String(r[cols.name] ?? '').trim(); if (!name) continue;
      const code = String((cols.code >= 0 ? r[cols.code] : '') ?? '').trim() || name;
      const qty = parseInt(String(r[cols.qty] ?? '').replace(/[,\s]/g, ''), 10);
      if (!Number.isFinite(qty) || seen.has(code)) continue; seen.add(code);
      out.push({ code, barcode: cols.barcode >= 0 ? String(r[cols.barcode] ?? '').trim() : '', name, qty });
    }
    return out;
  }
  const replyLabels = { N: '미답변', P: '처리중', C: '답변 완료' };
  function inquiries(rows, now) {
    const first = dayKey(+now - 29 * DAY), last = dayKey(now);
    const ids = new Set(), list = [];
    for (const r of rows) {
      const id = 'q' + r.board_no + '-' + r.article_no;
      if (ids.has(id) || !Object.hasOwn(replyLabels, r.reply_status) || !Number.isFinite(Date.parse(r.created_at))) throw Error('문의 상태 확인 필요');
      ids.add(id);
      const date = dayKey(r.created_at);
      if (date < first || date > last) continue;
      list.push({ id, status: r.reply_status, label: replyLabels[r.reply_status], no: r.article_no,
        secret: r.secret, product: r.product_no, txt: '문의 #' + r.article_no, at: r.created_at,
        age: age(r.created_at, now), hot: r.reply_status === 'N' && now - new Date(r.created_at) > DAY });
    }
    return list.sort((a,b) => Date.parse(b.at) - Date.parse(a.at) || b.no - a.no);
  }
  // 네이버페이센터와 톡체크아웃에서 받아 온 문의와 발송지연. 채널을 추정하지 않고 받은 그대로 나누며, 받은 적 없는 칸은 0건이 아니라 미연결입니다.
  const CH = { naverpay: ['네이버', '네이버페이센터'], talkcheckout: ['카카오', '톡체크아웃 관리자'] }, KINDS = ['inquiry', 'delay', 'pending', 'claims'];
  function feed(items, states, now) {
    const st = {};
    for (const c in CH) for (const k of KINDS) st[c + ':' + k] = { channel: c, kind: k, ch: CH[c][0], to: CH[c][1], state: 'never', count: null, at: null, okAt: null, msg: '', rf: null, rt: null, af: null, at2: null, ver: null, counts: null };
    for (const s of states || []) { const x = st[s.channel + ':' + s.kind]; if (x) Object.assign(x, { state: s.state, count: s.count ?? null, at: s.ran_at || null, okAt: s.last_ok_at || null, msg: s.message || '', rf: s.range_from || null, rt: s.range_to || null, af: s.answered_from || null, at2: s.answered_to || null, ver: s.verified ?? null, counts: s.counts || null }); }
    const rows = (items || []).filter(i => st[i.channel + ':' + i.kind]?.okAt).map(i => ({ id: 'n' + i.channel[0] + i.kind[0] + String(i.ext_key).slice(0, 20), key: i.ext_key, here: i.present !== false, channel: i.channel, kind: i.kind, ch: CH[i.channel][0], to: CH[i.channel][1],
      cat: i.category || '', product: i.product || '', title: i.title || '', tail: i.tail || '', status: i.status, at: i.opened_at, due: i.due_on || null, closed: i.closed_at || null }))
      .sort((a, b) => new Date(a.at) - new Date(b.at));
    // 상태를 글로: n은 그 칸에서 지금 보여 주는 건수. 성공한 적이 없으면 건수를 말하지 않습니다.
    // 발송지연은 지연 필터가 실제로 걸렸는지 확인되기 전에는 0건이어도 0건이라고 하지 않습니다.
    // 취소·반품은 목록 없이 건수만 받습니다.
    const cl = s => s.counts ? [['cancel', '취소'], ['return', '반품'], ['exchange', '교환']].filter(([k]) => s.counts[k] != null).map(([k, t]) => `${t} ${s.counts[k]}`).join(' · ') : '건수 없음';
    const cnt = (s, n) => s.kind === 'claims' ? cl(s) : s.kind === 'delay' && s.ver === false ? (n ? `${n}건, 필터 미검증` : '미확정, 필터 미검증') : `${n}건`;
    const label = (s, n) => s.state === 'never' ? '미연결' : s.state === 'ok' ? cnt(s, n) : s.state === 'stale' ? `${cnt(s, n)} (${age(s.okAt, now)} 전 기준)`
      : (s.state === 'reauth' ? '재인증 필요' : '수집 실패') + (s.okAt ? ` (${fmt(s.okAt)} 기준 ${s.kind === 'claims' ? cl(s) : n + '건'})` : '');
    const bad = s => !['ok', 'never'].includes(s.state);
    const sure = s => s.state === 'ok' && !(s.kind === 'delay' && s.ver === false);
    const of = k => Object.values(st).filter(s => s.kind === k);
    // 미발송 주문의 발송기한: 관리자 화면에 적힌 날짜를 오늘(한국 날짜)과 비교만 합니다. 오늘이나 내일까지, 또는 이미 지난 것을 임박으로 봅니다.
    const left = due => Math.round((Date.parse(due) - Date.parse(dayKey(now))) / DAY);
    const soon = r => r.kind === 'pending' && !!r.due && left(r.due) <= 1;
    const dueText = due => { const n = left(due); return n < 0 ? `기한 ${-n}일 지남` : n === 0 ? '오늘까지' : n === 1 ? '내일까지' : `${n}일 남음`; };
    return { st, rows, label, bad, sure, of, CH, soon, dueText };
  }
  // 슬랙 '해야 할 일'. 첫 줄을 제목으로 쓰고, 문구 끝의 "(~1/3)"은 기한으로 읽습니다. 대시보드에서 정한 마감일이 먼저이고, 없으면 슬랙에 지정된 날짜, 그다음이 문구입니다.
  // 보류는 맨 뒤, 나머지는 마감일이 가까운 순, 같으면 진행중 먼저, 그다음 최근에 적은 순입니다.
  function todos(rows, now) {
    const today = dayKey(now);
    return (rows || []).map(r => {
      const body = String(r.body || '').replace(/\s*\((메일 )?링크\)/g, '').replace(/[ \t]+/g, ' ').trim(), day = dayKey(r.created_at);
      const f = body.match(/\(~\s*(\d{1,2})\/(\d{1,2})[^)]*\)/); let due = null;
      if (f && +f[1] >= 1 && +f[1] <= 12 && +f[2] >= 1 && +f[2] <= 31) {
        const mk = y => `${y}-${f[1].padStart(2, '0')}-${f[2].padStart(2, '0')}`, y = +day.slice(0, 4);
        due = Date.parse(mk(y)) < Date.parse(day) - 90 * DAY ? mk(y + 1) : mk(y);
      }
      due = r.due_set ? r.due_on || null : r.slack_due || due;
      const st = r.done_at ? 'done' : ['doing', 'hold'].includes(r.status) ? r.status : 'wait';
      const first = body.split('\n').map(x => x.trim()).find(Boolean) || '내용 없음';
      const title = (f ? first.replace(f[0], '') : first).replace(/\s+/g, ' ').trim() || first;
      // 목록에는 괄호 속 번호와 부연을 뺀 짧은 제목을 쓴다. 맨 앞 괄호(미정 등)는 상태를 뜻하므로 남기고, 전체 문구는 눌러서 본다.
      const cutT = title.replace(/(?!^)\s*(\([^()]*\)|\[[^\[\]]*\])/g, x => /\d\s*(원|만|CNY|위안)|[¥₩$]\s*\d/.test(x) ? x : '').replace(/\s+/g, ' ').trim(), short = cutT.length >= 6 ? cutT : title;
      return { id: r.id, short, title, body, due, st, at: r.created_at, done: r.done_at || null, by: r.done_by || null, wait: r.want || null,
        links: (Array.isArray(r.links) ? r.links : []).filter(l => /^https:\/\//.test(l?.url || '')), hot: !!due && due <= today && !['done', 'hold'].includes(st) };
    }).sort((a, b) => (a.st === 'hold') - (b.st === 'hold') || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0) || (b.st === 'doing') - (a.st === 'doing') || new Date(b.at) - new Date(a.at));
  }
  // 매달 업무: 시작일부터 할 일 맨 위에 두고, 완료를 누를 때까지 남깁니다. 마감이 지나면 며칠 지났는지 적고, 달이 바뀌면 몇 월분인지 붙입니다.
  // to_day가 그 달보다 길면 말일까지로 봅니다. since(등록일)보다 먼저 끝난 달은 세지 않습니다. 완료는 달마다 따로 기록하고, 누른 날까지만 되돌리도록 보여 줍니다.
  function duties(rows, marks, now) {
    const today = dayKey(now), cur = today.slice(0, 7), out = [], next = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 1)).toISOString().slice(0, 7);
    for (const r of rows || []) {
      if (r.active === false) continue;
      const since = r.since || cur + '-01', one = r.from_day === r.to_day;
      for (let ym = since.slice(0, 7), i = 0; ym <= cur && i < 1200; ym = next(ym), i++) {
        const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate(), end = Math.min(r.to_day, last), day = n => `${ym}-${String(n).padStart(2, '0')}`, due = day(end);
        const k = (marks || []).find(x => x.duty_id === r.id && x.ym === ym), late = Math.round((Date.parse(today) - Date.parse(due)) / DAY);
        if (due < since || today < day(r.from_day) || (k && late > 0 && dayKey(k.done_at) !== today)) continue;
        const title = (ym === cur ? '' : `${+ym.slice(5)}월분 `) + r.title;
        out.push({ id: `r-${r.id}-${ym}`, duty: r.id, ym, short: title, title, body: r.note || title, due, st: k ? 'done' : 'wait', at: null, done: k ? k.done_at : null, by: k ? 'dash' : null, wait: null, links: [], hot: !k && late >= 0, sort: r.sort || 0,
          when: one ? `매달 ${r.from_day}일` : `매달 ${r.from_day}일~${r.to_day >= 31 ? '말일' : r.to_day + '일'}`, left: late > 0 ? `${late}일 지남` : late === 0 ? (one ? '오늘' : '오늘까지') : `${end}일까지` });
      }
    }
    return out.sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : a.sort - b.sort);
  }
  // 자금: 출처마다 있어야 할 계정이 정해져 있고, 하나라도 받지 못했으면 합계를 내지 않습니다. 셀러월렛은 인출하면 바로 달라지므로 오래되면 홈에 금액을 쓰지 않습니다.
  const FUND = { ibk: [['세종무역', '보다기획', '유일기획'], 3], coupang_fast: [['세종무역', '넥스트컴퍼니', '보다기획'], 3, true], coupang_due: [['세종무역', '넥스트컴퍼니', '보다기획', '모아몰'], 2], shinhan: [['보다기획'], 2] };
  function funds(rows, now) {
    const out = {};
    for (const k in FUND) {
      const [keys, days, hide] = FUND[k];
      const list = keys.map(key => { const r = (rows || []).find(x => x.source === k && x.key === key), v = r?.as_of && typeof r.data?.amount === 'number' ? r.data.amount : null; return { key, v, at: v == null ? null : r.as_of, old: v != null && now - new Date(r.as_of) > days * DAY, fail: r && !r.ok ? r.message || '수집 실패' : '', data: (v != null && r.data) || {} }; });
      const miss = list.filter(x => x.v == null), at = list.filter(x => x.at).map(x => x.at).sort((a, b) => new Date(a) - new Date(b))[0] || null, old = list.some(x => x.old);
      out[k] = { list, miss, at, old, fail: list.filter(x => x.fail), sum: miss.length ? null : list.reduce((s, x) => s + x.v, 0) };
      out[k].show = hide && old ? null : out[k].sum;
    }
    // 정산 들어오는 날: 오늘 이후이고 금액이 있는 것만
    out.pay = out.coupang_due.list.flatMap(x => (x.data.rows || []).map(r => ({ ...r, key: x.key }))).filter(r => r.a > 0 && r.d >= dayKey(now)).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : b.a - a.a);
    return out;
  }
  // 메타 광고. 지출과 구매액은 달러로 받아 ROAS는 그대로, 원화 금액은 환율을 곱해 씁니다.
  // POAS = 전환수 × 주문 1건 이익(ppo) ÷ 광고비. ppo는 매출(부가세 제외)에서 도착원가와 창고 출고비를 뺀 상품별 최근 30일 평균입니다.
  function ads(row, card, now) {
    if (!row?.data || !row.as_of) return null;
    const d = row.data, today = dayKey(now), fresh = d.day === today, back = n => dayKey(kstMidnight(d.day).getTime() - n * DAY + 36e5);
    const span = { 0: [d.day], 1: [back(1)], 7: Array.from({ length: 7 }, (_, i) => back(i + 1)), 14: Array.from({ length: 14 }, (_, i) => back(i + 1)) };
    const stat = (s, n) => { const [u, p, v] = span[n].reduce((t, k) => (s.d[k] || []).map((x, i) => t[i] + x).concat(t).slice(0, 3), [0, 0, 0]), roas = u ? v / u : null; return { sp: u * d.rs, p, roas, cpa: p ? u * d.rs / p : null, poas: u && s.ppo != null ? p * s.ppo / (u * d.rs) : null }; };
    const sets = (d.sets || []).map(s => ({ id: s.id, n: String(s.n).replace(/_/g, ' ').replace(/ (여성|남성)\d.*$/, ''), full: s.n, b: s.b * d.rs, ppo: s.ppo ?? null, 0: stat(s, 0), 1: stat(s, 1), 7: stat(s, 7), 14: stat(s, 14) })).sort((a, b) => b[7].sp - a[7].sp || b.b - a.b);
    const due = d.bal == null ? null : d.bal * d.rc, lim = d.lim ? d.lim * d.rc : null, bud = d.bud != null ? d.bud * d.rs : sets.reduce((t, s) => t + s.b, 0);   // 캠페인 예산을 세트마다 겹쳐 더하지 않는다
    // 카드 잔액을 확인한 뒤에 결제된 광고비까지 빼야 실제로 남는 돈이 됩니다
    const paid = card?.at ? (d.tx || []).filter(t => new Date(t.t) > new Date(card.at)).reduce((s, t) => s + t.a * d.rc, 0) : 0, left = card?.v == null || due == null ? null : card.v - paid - due;
    return { at: row.as_of, ok: row.ok, msg: row.message || '', fresh, day: d.day, sets, spend: fresh ? (d.tot?.[d.day] || 0) * d.rs : null, bud, due, lim, left, paid, days: left == null || !bud ? null : left / bud, rs: d.rs, rc: d.rc, rcAt: d.rcAt || null, old: now - new Date(row.as_of) > 3 * 36e5 };
  }
  // 대출금: 연이율 ÷ 365 × 지난 날 수(단리). 입금한 날은 세지 않습니다. 원금이 줄어든 날부터는 남은 원금으로 셉니다.
  const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  function loans(rows, now) {
    const today = dayKey(now), out = [];
    for (const r of [...rows].sort((a, b) => a.paid_on < b.paid_on ? -1 : a.paid_on > b.paid_on ? 1 : b.amount - a.amount)) {
      let left = +r.amount, from = r.from_on, sum = 0; const rate = +r.rate, open = !r.closed_on;
      if (open) {
        for (const c of [...(r.cuts || [])].sort((a, b) => a.on < b.on ? -1 : 1)) { if (c.on > today) break; if (c.on > from) { sum += left * rate * gap(from, c.on) / 365; from = c.on; } left -= +c.amount; }
        sum += left * rate * Math.max(0, gap(from, today)) / 365;
      } else left = 0;
      const x = { ...r, amount: +r.amount, open, left, days: open ? Math.max(0, gap(r.from_on, today)) : 0, due: Math.round(sum), day: left * rate / 365 };
      let l = out.find(y => y.who === r.lender); if (!l) out.push(l = { who: r.lender, list: [], left: 0, due: 0, day: 0, unsure: '' });
      l.list.push(x); l.left += x.left; l.due += x.due; l.day += x.day; if (open && r.unsure) l.unsure = r.unsure;
    }
    out.sort((a, b) => !!a.unsure - !!b.unsure || b.left - a.left);
    const add = l => l.reduce((t, x) => ({ left: t.left + x.left, due: t.due + x.due, day: t.day + x.day }), { left: 0, due: 0, day: 0 });
    return { today, list: out, sum: add(out.filter(l => !l.unsure)), ask: add(out.filter(l => l.unsure)) };   // 확인이 필요한 사람은 합계에 섞지 않는다
  }
  g.DashModel = { duties, loans, funds, ads, deposits, todos, gtkEta, gtkStep, replyLabels, inquiries, feed, build, bizDays, age, fmt, cafe24Issue, syncAlert, channel, group, claim, norm, optVals, dayKey, guessStock, stockRows, LATE };
})(globalThis);
