// 서버를 연결하기 전에 화면을 볼 수 있게 하는 예시 데이터입니다. 실제 주문이 아닙니다.
window.DASH_SAMPLE = function (now) {
  const t = +now, ago = (d, h = 0) => new Date(t - d * 864e5 - h * 36e5).toISOString();
  const cat = [['19124', '노엘 숄더백', '와인', 42800, 2], ['19125', '노엘 숄더백', '그레이', 42800, 14], ['19126', '노엘 숄더백', '다크브라운', 42800, 7],
    ['19127', '노엘 숄더백', '블랙', 42800, 0], ['19128', '루나 하프문백', '블랙', 36800, 11], ['19129', '루나 하프문백', '브라운', 36800, 5], ['19130', '루나 하프문백', '레오파드', 36800, 1]];
  const stock = cat.map(c => ({ code: c[0], barcode: 'BA3A' + c[0], name: `${c[1]} ${c[2]}`, qty: c[4] }));
  const place = { 카페24: ['self', '쇼핑몰'], 네이버: ['NCHECKOUT', '네이버페이'], 카카오: ['kakao', '카카오톡 체크아웃'] };
  const orders = []; let n = 0;
  const add = (d, h, who, ci, q, ch, status, x = {}) => {
    const c = cat[ci], id = `S${String(++n).padStart(4, '0')}`, paid = status !== 'N00';
    orders.push({ order_id: id, order_date: ago(d, h), payment_date: paid ? ago(d, h - .1) : null, paid, canceled: false, payment_amount: paid ? c[3] * q : 0, amount_due: paid ? 0 : c[3] * q,
      buyer_name: who, depositor: x.dep ?? who, pay_method: paid ? '카드' : '무통장입금', place_id: place[ch][0], place_name: place[ch][1],
      order_items: [{ item_code: id + '-01', order_id: id, product_code: 'P' + c[0], sku: '', product_name: c[1], option_value: '색상=' + c[2], quantity: q, price: c[3],
        status, status_text: x.text || '', carrier: x.carrier || '', tracking_no: x.no || '', claim_reason: x.why || '' }] });
  };
  add(0, .5, '김*영', 0, 1, '네이버', 'N10'); add(0, 1, '박*진', 4, 1, '카페24', 'N10'); add(0, 1.7, '이*희', 6, 1, '카카오', 'N10');
  add(0, 2.2, '정*아', 1, 1, '카페24', 'N00', { dep: '김*자' }); add(0, 3.3, '최*선', 3, 1, '네이버', 'N10'); add(0, 4, '한*경', 2, 2, '카페24', 'N10');
  add(0, 5, '오*미', 0, 1, '카페24', 'N00'); add(0, 6.3, '윤*숙', 5, 1, '네이버', 'N20'); add(1, 2, '서*정', 6, 1, '네이버', 'N20');
  add(1, 6, '강*은', 0, 1, '카카오', 'N30', { carrier: 'CJ대한통운', no: '5550001' }); add(1, 8, '문*라', 4, 1, '카페24', 'N00');
  add(2, 5, '임*주', 2, 1, '네이버', 'N30', { carrier: 'CJ대한통운', no: '5550002' });
  add(7, 1, '조*연', 3, 1, '네이버', 'N20'); add(7, 4, '신*혜', 3, 1, '카카오', 'N20'); add(8, 2, '배*순', 3, 1, '카페24', 'N20');
  add(3, 3, '유*란', 4, 1, '네이버', 'R31', { text: '반품처리중 - 수거완료', why: '생각보다 작음' }); add(4, 2, '홍*기', 0, 1, '카페24', 'R30', { text: '반품처리중 - 수거전', why: '색상이 화면과 다름' });
  add(1, 7, '권*하', 3, 1, '네이버', 'C00', { text: '취소신청', why: '배송 지연' }); add(0, 3, '송*지', 6, 1, '카페24', 'C00', { text: '취소신청', why: '다른 색으로 재주문' });
  add(7, 6, '안*옥', 2, 1, '카카오', 'R34', { text: '반품처리중 - 환불전', why: '단순 변심' });
  let s = 7; const rnd = m => (s = (s * 16807) % 2147483647) % m;
  for (let d = 1; d < 30; d++) for (let i = 0, k = 2 + rnd(4); i < k; i++) add(d, 9 + rnd(12), '예*시', rnd(7), 1, ['카페24', '네이버', '네이버', '카카오'][rnd(4)], 'N40');
  const deposits = [{ id: 'ex1', name: '문*라', amount: 33800, paid_at: ago(1, 6) }, { id: 'ex2', name: '박*수', amount: 42800, paid_at: ago(0, 3.5) }, { id: 'ex3', name: '법인포인트', amount: 42800, paid_at: ago(0, 1) }];
  const eta = d => new Date(t + d * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const incoming = [{ id: 1, code: '19127', name: '노엘 숄더백 블랙', qty: 40, eta: eta(3), step: 3, note: '인천 통관 중' },
    { id: 2, code: '19130', name: '루나 하프문백 레오파드', qty: 20, eta: eta(7), step: 2, note: '이우 창고 도착, 출고 신청 필요' },
    { id: 3, code: '19124', name: '노엘 숄더백 와인', qty: 30, eta: eta(10), step: 1, note: '판매자 발송 대기' },
    { id: 4, code: '19128', name: '루나 하프문백 블랙', qty: 20, eta: eta(1), step: 4, note: '국내 택배 이동 중' }];
  // 채널 관리자 화면에서 받아 오는 값의 예시. 이름, 연락처, 문의 내용은 받지 않으므로 예시에도 없습니다.
  const fi = (channel, kind, n, x) => ({ channel, kind, ext_key: `${channel}${kind}${n}`.padEnd(24, '0'), tail: String(4100 + n * 37), status: kind === 'delay' ? 'delayed' : 'waiting', ...x });
  const feed = { items: [
    fi('naverpay', 'inquiry', 1, { category: '배송', product: '노엘 숄더백 블랙', title: '배송 일정 문의', opened_at: ago(1, 6) }),
    fi('talkcheckout', 'inquiry', 2, { category: '배송', product: '노엘 숄더백 블랙', opened_at: ago(0, 4) }),
    fi('naverpay', 'inquiry', 3, { category: '상품', product: '노엘 숄더백 와인', title: '수납 크기 문의', opened_at: ago(0, 3) }),
    fi('talkcheckout', 'inquiry', 4, { category: '교환', product: '노엘 숄더백 와인', opened_at: ago(0, 2) }),
    fi('naverpay', 'inquiry', 5, { category: '상품', product: '루나 하프문백 브라운', title: '끈 길이 문의', opened_at: ago(0, .7) }),
    fi('naverpay', 'inquiry', 6, { category: '배송', product: '루나 하프문백 블랙', status: 'answered', opened_at: ago(2, 3), closed_at: ago(1, 20) }),
    fi('naverpay', 'delay', 7, { product: '노엘 숄더백 블랙', opened_at: ago(7, 1), due_on: ago(3).slice(0, 10) }),
    fi('talkcheckout', 'delay', 8, { product: '노엘 숄더백 블랙', opened_at: ago(7, 4), due_on: ago(3).slice(0, 10) }),
    fi('naverpay', 'pending', 9, { status: 'pending', product: '노엘 숄더백 와인', opened_at: ago(2, 3), due_on: ago(-1).slice(0, 10) }), fi('naverpay', 'pending', 10, { status: 'pending', product: '루나 하프문백 블랙', opened_at: ago(0, 6), due_on: ago(-3).slice(0, 10) })],
    texts: { [fi('naverpay', 'inquiry', 1).ext_key]: { body: '예시 문의 본문입니다. 주문한 지 일주일인데 언제 출발하나요?', answer: null }, [fi('naverpay', 'inquiry', 6).ext_key]: { body: '예시 문의 본문입니다.', answer: '예시 답변입니다. 오늘 출고 예정입니다.' } },
    states: [{ channel: 'naverpay', kind: 'inquiry', state: 'ok', count: 4, range_from: ago(13).slice(0, 10), range_to: ago(0).slice(0, 10), answered_from: ago(13).slice(0, 10), answered_to: ago(0).slice(0, 10), ran_at: ago(0, .2), last_ok_at: ago(0, .2) }, { channel: 'naverpay', kind: 'delay', state: 'ok', count: 1, verified: false, ran_at: ago(0, .2), last_ok_at: ago(0, .2) },
      { channel: 'talkcheckout', kind: 'inquiry', state: 'ok', count: 2, range_from: ago(14).slice(0, 10), range_to: ago(0).slice(0, 10), ran_at: ago(0, .2), last_ok_at: ago(0, .2) }, { channel: 'talkcheckout', kind: 'delay', state: 'reauth', count: 1, ran_at: ago(0, .2), last_ok_at: ago(0, 5), message: '추가 인증 화면이 나와 읽지 못함' },
      { channel: 'naverpay', kind: 'pending', state: 'ok', count: 2, ran_at: ago(0, .2), last_ok_at: ago(0, .2) }, { channel: 'naverpay', kind: 'claims', state: 'ok', count: 2, counts: { cancel: 0, return: 2, exchange: 0 }, ran_at: ago(0, .2), last_ok_at: ago(0, .2) },
      { channel: 'talkcheckout', kind: 'claims', state: 'ok', count: 1, counts: { cancel: 1, return: 0 }, ran_at: ago(0, .2), last_ok_at: ago(0, .2) }] };
  const todos = [{ id: 'Sa01', body: '예시 거래처 세금계산서 2건 승인 (~' + (+ago(-3).slice(5, 7)) + '/' + (+ago(-3).slice(8, 10)) + ') (메일 링크)', links: [{ text: '메일 링크', url: 'https://example.com/' }], created_at: ago(1) },
    { id: 'Sa02', status: 'doing', body: '촬영 스튜디오에 날짜 회신', created_at: ago(0, 5) }, { id: 'Sa03', body: '노엘 블랙 추가 생산 수량 결정\n열흘 뒤부터 생산 가능', status: 'hold', created_at: ago(2) },
    { id: 'Sa04', body: '수입 통관비 송금', created_at: ago(4), done_at: ago(1), done_by: 'slack' }];
  const gk = (n, c, name, x) => ({ it_code: 'IT' + String(2600000000000 + n), gr_code: 'GR' + String(2600000000000 + n), barcode: 'BA3A' + c, name, returned: false, excluded: false, present: true, ...x });
  const gtk = [gk(1, '19126', '노엘 숄더백 다크브라운', { ordered: 60, qty: 60, status: '입고대기', tracking: '예시', applied_at: ago(4) }), gk(2, '19129', '루나 하프문백 브라운', { ordered: 50, qty: 44, bad: 6, status: '검수완료', wh_in_at: ago(3), applied_at: ago(9) }),
    gk(3, '19126', '노엘 숄더백 다크브라운', { ordered: 40, qty: 34, bad: 6, status: '출고완료', applied_at: ago(30), wh_in_at: ago(24), shipped_on: ago(19).slice(0, 10), received_at: ago(18), received_by: 'auto' })];
  const fin = (source, key, h, data) => ({ source, key, ok: true, ran_at: ago(0, h), as_of: ago(0, h), data }), day = n => new Date(t + 9 * 36e5 - n * 864e5).toISOString().slice(0, 10);
  const set = (i, n, b, k) => ({ id: 's' + i, n, b, ppo: 20000, d: Object.fromEntries(Array.from({ length: 15 }, (_, j) => [day(j), [j ? b * (.9 + (i + j) % 3 / 10) : b * .3, (i + j) % 3 ? k : 0, (i + j) % 3 ? k * 28 : 0]])) });
  const sets = [set(1, '노엘_베스트_여성25-54_예시', 40, 4), set(2, '루나_소재1_여성25-54_예시', 15, 1), set(3, '루나_소재2_여성25-54_예시', 15, 2)];
  const finance = [fin('ibk', '세종무역', 1, { amount: 12000000 }), fin('ibk', '보다기획', 2, { amount: 8500000 }), fin('ibk', '유일기획', 30, { amount: 3400000 }),
    fin('coupang_fast', '세종무역', 3, { amount: 2100000 }), fin('coupang_fast', '넥스트컴퍼니', 3, { amount: 900000 }), fin('coupang_fast', '보다기획', 3, { amount: 0 }),
    fin('coupang_due', '세종무역', 3, { amount: 1800000, rows: [{ d: day(-4), f: day(30), t: day(24), r: 70, a: 1100000 }, { d: day(-20), f: day(6), t: day(0), r: 70, a: 700000 }] }), fin('coupang_due', '넥스트컴퍼니', 3, { amount: 400000, rows: [{ d: day(-5), f: day(30), t: day(24), r: 70, a: 400000 }] }), fin('coupang_due', '보다기획', 3, { amount: 0, rows: [] }), fin('coupang_due', '모아몰', 3, { amount: 0, rows: [] }),
    fin('shinhan', '보다기획', 1, { amount: 700000 }), fin('meta', 'foundmare', .1, { day: day(0), rs: 1400, rc: 1400, rcAt: ago(3), bal: 180, lim: 300, sets, tx: [], tot: { [day(0)]: 21 } })];
  const loan = (id, lender, n, amount, x = {}) => ({ id, lender, company: '유일기획', payer: lender, paid_on: day(n), from_on: day(n), amount, rate: .12, closed_on: null, cuts: [], unsure: null, note: '', ...x });
  const extra = { duties: [{ id: 'rent', title: '예시 관리비 납부', from_day: 1, to_day: 31, sort: 1 }], memos: [{ id: 2, body: '샘플 촬영 일정 확인', created_at: ago(1) }, { id: 1, body: '포장 박스 200개 주문\n크기는 지난번과 같게', created_at: ago(4) }],
    loans: [loan('l1', '김대여', 400, 10000000), loan('l2', '김대여', 90, 5000000), loan('l3', '이차입', 300, 8000000, { from_on: day(100) }), loan('l4', '이차입', 700, 3000000, { closed_on: day(500) }), loan('l5', '박투자', 200, 4000000, { cuts: [{ on: day(50), amount: 1000000 }] }), loan('l6', '최확인', 150, 2000000, { unsure: '대출인지 확인 필요' })],
    pays: [{ id: 'p1', lender: '이차입', paid_on: day(500), principal: 3000000, interest: 197260, note: '원금과 이자' }, { id: 'p2', lender: '이차입', paid_on: day(100), principal: 0, interest: 526027, note: '이자만' }],
    corps: [{ name: '유일기획', sort: 1, biz_no: '000-00-00001', corp_no: '000000-0000001', account: '000-000000-00-001', email: 'one@example.com', address: '서울특별시 예시구 예시대로 100, 101호(예시동, 예시타워)' }, { name: '보다기획', sort: 2, biz_no: '000-00-00002', corp_no: '000000-0000002', account: '000-000000-00-002', email: 'two@example.com', address: '경기도 예시시 예시로 20, 2층 202호(예시동)' }, { name: '세종무역', sort: 3, biz_no: '000-00-00003', corp_no: '000000-0000003', account: null }] };
  return { extra, deposits, finance, raw: { now, orders, stock, incoming, gtk }, gtkState: { ok: true, last_ok_at: ago(0, 1), count: 3 }, feed, todos };
};
