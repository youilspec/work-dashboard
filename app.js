{
const M = window.DashModel, CFG = window.DASH_CONFIG || {}, LIVE = !!(CFG.supabaseUrl && CFG.supabaseKey);
const LEAD = 21;            // 주문 후 도착까지 걸리는 날 수 (3주)
let cover = 30;             // 확보해 둘 재고 기간 (1달)
const $ = s => document.querySelector(s);
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => Math.round(n || 0).toLocaleString('ko-KR');
let sb = null, user = null, m = null, Q = [], FD = M.feed([], [], new Date()), T = [], TR = [], TS = null, touched = 0, info = {}, qi = {}, pend = null, find = '', TX = {};
const done = new Set();
const F = { orders: '전체', claims: '전체', ask: '전체', ch: '전체', todo: '전체', stock: '전체', sales: 14 };
const V = { today: '오늘', sales: '매출', deposit: '입금확인', ask: '고객문의', orders: '주문·배송', claims: '취소·반품', stock: '재고', china: '중국 구매', todo: '할 일', setup: '설정' };
const CS = ['접수', '수거 중', '검수', '환불'], GS = ['신청', '구매 완료', '중국 창고 입고', '출고·통관', '국내 배송'], GK = ['신청', '중국 내 배송', '중국 창고 검수', '한국으로 출고', '한국 입고'];
const cur = () => V[location.hash.slice(1)] ? location.hash.slice(1) : 'today';
const live = (a, f) => a.filter(x => !done.has(f(x)));
const nm = p => m.P[p].name;
const num = v => v == null ? '<span class="sub">-</span>' : v;
const etaT = d => d ? `${+d.slice(5, 7)}.${+d.slice(8)} (${'일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()]})` : '미정';
// 중국 구매: 직접 적은 건(GS)과 GTK에서 읽어 온 건(GK, 도착일은 추정 구간)을 같이 보여 줍니다.
let GT = null;   // GTK 마지막 수집 상태
const dS = d => `${+d.slice(5, 7)}.${+d.slice(8)}`;
const etaG = g => !g.eta ? '미정' : g.eta1 && g.eta1 !== g.eta ? `${dS(g.eta1)}~${dS(g.eta)}` : etaT(g.eta);
const gSt = g => (g.gtk ? GK : GS)[g.step], gBar = g => steps(g.gtk ? GK : GS, g.step);
const gQ = g => g.gtk ? `${g.sure ? '양품' : '예상 양품'} ${g.q}개` : `${g.q}개`;
const gWarn = g => !g.gtk ? '' : g.late ? (g.step === 3 ? '출고됐지만 입고 미확인' : `예상(${dS(g.due)})보다 늦음`) : g.lost ? 'GTK 목록에서 사라짐' : m.P[g.p].stock == null ? '재고 연결 필요' : '';
const runT = p => { const r = m.runout(p); if (!r) return ''; if (!r.gap || !r.gap[1]) return ''; return r.gap[0] === r.gap[1] ? `도착 전 약 ${r.gap[1]}일 품절` : `도착 전 ${r.gap[0]}~${r.gap[1]}일 품절`; };
const outT = p => { const r = m.runout(p); return !r ? num(null) : (m.left(p) <= 0 ? '<span class="hot">품절</span>' : r.n < 1 ? '<span class="hot">오늘</span>' : dS(r.day)) + (runT(p) ? `<small class="hot">${runT(p)}</small>` : ''); };
const byT = p => { const d = m.orderBy(p, cover, LEAD); return !d ? num(null) : d <= M.dayKey(m.now) ? '<span class="hot">지금</span>' : dS(d); };
const comeT = p => { const l = m.G.filter(g => g.p === p); if (!l.length) return num(null); const o = l.reduce((s, g) => s + (g.gtk && !g.sure ? g.ordered : 0), 0); return m.incq(p) + (o ? `<small>신청 ${o}</small>` : ''); };
const gtkBad = () => GT && !GT.ok ? `GTK 수집 실패: ${GT.message || '사유 없음'}${GT.last_ok_at ? ` (${M.fmt(GT.last_ok_at)} 내용)` : ''}` : GT && Date.now() - Date.parse(GT.last_ok_at) > 3 * 864e5 ? `GTK 내역이 ${M.fmt(GT.last_ok_at)} 이후 갱신되지 않았습니다` : '';
const QSRC = '카페24 Q&A', QDAYS = 30;
const qOpen = () => LIVE ? Q.filter(q => q.status === 'N').reverse() : live(Q, q => q.id);
const qNote = () => !LIVE || qi.connected ? '' : qi.last_ok_at
  ? `최신 문의를 확인할 수 없습니다. 마지막 수집 ${M.fmt(qi.last_ok_at)} 기준입니다.`
  : '카페24 상품 Q&A 수집 상태를 확인할 수 없습니다.';
const qSub = q => q.kind ? `${q.kind}문의${q.who ? ', ' + q.who : ''}` : [q.product && '상품 #' + q.product, M.fmt(q.at)].filter(Boolean).join(' · ');
function qPage() {
  const range = M.dayKey(+m.now - (QDAYS-1)*864e5) + ' ~ ' + M.dayKey(m.now);
  const title = top_('고객문의', '카페24 상품 Q&A · 최근 30일 · ' + range + ' (한국 시간)',
    qi.connected && qi.last_ok_at ? '<span class="sub">마지막 수집 ' + M.fmt(qi.last_ok_at) + '</span>' : '');
  const note = qNote() ? '<p class="note">' + e(qNote()) + '</p>' : '';
  if (!qi.connected && !Q.length) return title + note;
  const filters = [['전체', Q.length], ...Object.values(M.replyLabels).map(label => [label, Q.filter(q => q.label === label).length])];
  const items = Q.filter(q => F.ask === '전체' || F.ask === q.label);
  const empty = !Q.length ? '최근 30일 동안 등록된 상품 문의가 없습니다.' : '이 상태에 해당하는 문의가 없습니다.';
  return title + note + '<div class="head q-tabs">' + tabs('ask', filters) + '</div>' +
    table(['답변 상태','문의 번호','상품 번호','작성 시각','공개 여부'], items.map(q => [
      `<span class="q-status q-${q.status}">${q.label}</span>`, open_(q.id, '#' + q.no),
      q.product ? '#' + e(q.product) : '–', M.fmt(q.at), q.secret ? '비공개' : '공개'
    ]), empty) + '<p class="note">카페24 상품 Q&A에 등록된 원글만 표시합니다. 다른 채널은 따로 집계하지 않습니다. 제목과 본문은 카페24 관리자에서 확인해 주세요.</p>';
}

// 최신 실행 시각은 실패한 시각일 수도 있다. 성공 기록을 모르면 주문에 실제로 저장된 시각만 표시한다.
let lastSuccess = null, savedAt = null, connectError = '';
function orderAlert() {
  const alert = M.syncAlert(info);
  if (!alert) return null;
  const times = [];
  if (info.last_ok === false && info.last_run) times.push('수집 실패 ' + M.fmt(info.last_run));
  if (lastSuccess && (!savedAt || Date.parse(lastSuccess) >= savedAt)) times.push('마지막 성공 ' + M.fmt(lastSuccess));
  else if (savedAt) times.push('최근 주문 저장 ' + M.fmt(savedAt));
  else times.push('마지막 성공 시각 미확인');
  return { ...alert, time: times.join('  ·  ') };
}
function showSyncAlert() {
  const box = $('#sync-alert');
  const notices = LIVE ? [orderAlert(), inquiryAlert()].filter(Boolean) : [];
  if (LIVE && connectError && !notices.length) notices.push({ title: connectError, help: '설정에서 연결 상태를 확인해 주세요.' });
  const html = notices.map(x => '<strong>' + e(x.title) + '</strong><p>' + e(x.help) + '</p>' +
    (x.time ? '<small>' + e(x.time) + '</small>' : '')).join('');
  const text = $('#sync-text');
  if (text.innerHTML !== html) text.innerHTML = html;
  box.hidden = !notices.length;
  $('#sync-settings').hidden = cur() === 'setup';
}
function inquiryAlert() {
  if (qi.connected || !qi.message) return null;
  const issue = M.cafe24Issue(qi.message);
  if (!['login', 'access', 'scope'].includes(issue) || (issue === 'login' && M.syncAlert(info)?.kind === 'login')) return null;
  const time = [qi.ran_at && '수집 실패 ' + M.fmt(qi.ran_at), qi.last_ok_at && '마지막 성공 ' + M.fmt(qi.last_ok_at)].filter(Boolean).join('  ·  ');
  if (issue === 'scope') return {
    title: '카페24 게시판 읽기 권한이 없어 상품 Q&A를 수집하지 못했습니다.',
    help: '현재 문의 건수는 확인할 수 없습니다. 카페24 앱의 게시판 읽기 권한과 연결 동의를 확인해 주세요.',
    time
  };
  const login = issue === 'login';
  return {
    title: login ? '카페24 로그인 실패로 상품 Q&A를 수집하지 못했습니다.' : '카페24 상품 Q&A 접근 권한을 확인해 주세요.',
    help: login ? '카페24에 직접 로그인하고 허용 IP와 2차 인증을 확인해 주세요.' : '게시판 읽기 권한과 허용 IP를 확인해 주세요.',
    time
  };
}

// ---- 데이터 불러오기
async function load() {
  if (!LIVE) { const s = window.DASH_SAMPLE(new Date()); m = M.build(s.raw); GT = s.gtkState || null; FD = M.feed(s.feed.items, s.feed.states, m.now); TX = s.feed.texts; TR = s.todos; T = M.todos(TR, m.now); TS = { ok: true, last_ok_at: m.now.toISOString() }; return; }
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const all = async q => { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return out; } };
  const one = async q => { const { data, error } = await q; if (error) throw error; return data; };
  const [orders, stock, incoming, marks, st] = await Promise.all([
    all(() => sb.from('orders').select('*, order_items(*)').gte('order_date', since).order('order_date')),
    all(() => sb.from('stock').select('*').order('code')), one(sb.from('incoming').select('*')),
    one(sb.from('done_marks').select('key')), one(sb.rpc('dashboard_status'))]);
  done.clear(); for (const r of marks) done.add(r.key);
  info = (Array.isArray(st) ? st[0] : st) || {};
  if (info.last_ok && info.last_run) lastSuccess = info.last_run;
  savedAt = orders.reduce((at, o) => Math.max(at, Date.parse(o.synced_at) || 0), 0);
  // GTK 자리를 읽지 못하면 직접 적은 입고 예정만 씁니다.
  let gtk = []; GT = null;
  try { const [items, gs] = await Promise.all([all(() => sb.from('gtk_items').select('*').order('it_code')), one(sb.from('gtk_state').select('*'))]); gtk = items; GT = gs[0] || null; } catch { GT = { ok: false, message: 'GTK 내역을 불러오지 못함' }; }
  m = M.build({ now: new Date(), orders, stock, incoming, gtk });
  // 슬랙 할 일. 끝난 것은 최근 2주만 읽습니다. 읽지 못하면 0건이 아니라 확인 불가로 둡니다.
  try { const [rows, ts] = await Promise.all([all(() => sb.from('todos').select('*').or('done_at.is.null,done_at.gte.' + new Date(Date.now() - 14 * 864e5).toISOString()).order('id')), one(sb.from('todo_state').select('*'))]); TR = rows; T = M.todos(TR, m.now); TS = ts[0] || null; }
  catch { T = TR = []; TS = { ok: false, message: '할 일을 불러오지 못함' }; }
  // 카페24 상품 Q&A. 표나 권한이 아직 없으면 주문 화면은 그대로 두고 이 칸만 미연결로 둡니다.
  try {
    const [rows, qs] = await Promise.all([all(() => sb.from('inquiries').select('board_no, article_no, reply_status, created_at, product_no, secret, synced_at').order('created_at').order('board_no').order('article_no')), one(sb.rpc('inquiry_status'))]);
    qi = (Array.isArray(qs) ? qs[0] : qs) || {};
    if (rows.length !== (qi.total ?? 0) || rows.some(r => Date.parse(r.synced_at) !== Date.parse(qi.last_ok_at))) {
      throw Error('문의 목록과 수집 시각이 일치하지 않습니다.');
    }
    Q = M.inquiries(rows, m.now).map(q => ({ ...q, ch: QSRC }));
  } catch (err) { Q = []; qi = { connected: false, message: '' }; }
  // 채널 수신 자리를 읽지 못하면(아직 만들지 않았거나 오류) 주문은 그대로 두고, 채널은 0건이 아니라 미연결로 둡니다.
  try { const [items, cs] = await Promise.all([all(() => sb.from('channel_items').select('*').order('opened_at')), one(sb.rpc('channel_status'))]); FD = M.feed(items, cs, m.now); }
  catch { FD = M.feed([], [], m.now); }
}
async function mark(id, on) {
  on ? done.add(id) : done.delete(id);
  if (!LIVE) return;
  const { error } = on ? await sb.from('done_marks').upsert({ key: id, done_by: user.email }) : await sb.from('done_marks').delete().eq('key', id);
  if (error) toast('저장하지 못했습니다: ' + error.message);
}

// ---- 화면 조각
const tabs = (key, list) => `<div class="tabs" role="group" aria-label="구분">${list.map(([n, c, l]) => `<button data-f="${key}" data-v="${e(n)}" aria-pressed="${String(F[key]) === String(n)}">${e(l || n)}${c == null ? '' : `<em>${c}</em>`}</button>`).join('')}</div>`;
const top_ = (t, s, x = '') => `<div class="top"><div><h1>${t}</h1><p class="sub">${s}</p></div>${x}</div>`;
const table = (h, rows, none = '해당하는 항목이 없습니다.') => rows.length ? `<div class="wrap"><table><thead><tr>${h.map(x => `<th${x[0] === '#' ? ' class="n"' : ''}>${x.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td data-l="${h[i].replace('#', '')}" class="${i ? '' : 'lead'}${h[i][0] === '#' ? ' n' : ''}"><div>${c}</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="empty">${none}</p>`;
const open_ = (id, t) => `<button class="t" data-open="${e(id)}">${e(t)}</button>`;
const search = ph => `<input type="search" id="find" aria-label="${ph}" placeholder="${ph}" value="${e(find)}">`;
const hit = (...a) => !find || a.join(' ').toLowerCase().includes(find.toLowerCase());
const tag = c => c ? `<em class="ch">${e(c)}</em>` : '';
const steps = (a, n) => `<div class="steps" role="img" aria-label="${a.length}단계 중 ${n + 1}단계">${a.map((_, i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>`;
const okBtn = (id, t) => `<button class="ok" data-done="${e(id)}" aria-label="${e(t)} 처리함" title="처리함"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7"/></svg></button>`;
const chart = n => { const a = m.days.slice(-n), mx = Math.max(1, ...a.map(d => d.t)); return `<div><div class="chart">${a.map(d => `<button data-day="${d.l} (${d.w}) ${won(d.t)}원" aria-label="${d.l} ${won(d.t)}원"><i style="height:${Math.round(d.t / mx * 100)}%"></i></button>`).join('')}</div><div class="cap"><span>${a[0].l}</span><span id="day">최고 ${won(mx)}원</span><span>오늘</span></div></div>`; };
const moreT = p => { const v = m.more(p, cover, LEAD); return v == null ? num(v) : m.urgent(p, cover, LEAD) ? `<span class="hot">${v}</span>` : v; };
const coverSel = short => `<label class="cover sub" title="추가주문 = 도착까지 3주와 확보 기간 동안의 예상 판매량에서 남은재고와 입고 예정 수량을 뺀 값. 빨간 숫자는 지금 주문해야 하는 상품">${short ? '' : '추가주문: '}<select id="cover" aria-label="확보 기간">${[14, 21, 30, 45].map(n => `<option value="${n}"${n === cover ? ' selected' : ''}>${n}일분</option>`).join('')}</select> + 도착 3주${short ? '' : ', 입고 예정 수량 제외. 빨간 숫자는 지금 주문'}</label>`;
// 할 일: 슬랙이 원본. 여기서 누른 완료와 되돌리기는 다음 수집 때 슬랙에도 반영됩니다.
const SLACK = 'https://app.slack.com/client/T0C6T6JKU77/to-dos';
const todoL = () => T.filter(x => !x.done), todoOld = () => TS?.ok && Date.now() - Date.parse(TS.last_ok_at) > 90 * 6e4;
const TST = { wait: '대기', doing: '진행중', hold: '보류', done: '완료' };
const todoWhen = x => !x.due ? '마감일 지정' : x.st === 'done' || x.due > M.dayKey(m.now) ? etaT(x.due) : x.due === M.dayKey(m.now) ? '오늘' : `${dS(x.due)} 지남`;
const todoScope = () => TS && !TS.ok ? `<small class="scope hot" title="${e(TS.message || '')}">수집 실패${TS.last_ok_at ? `, ${M.fmt(TS.last_ok_at)} 내용` : ''}</small>` : todoOld() ? `<small class="scope">${M.dayKey(TS.last_ok_at) === M.dayKey(m.now) ? M.fmt(TS.last_ok_at).split(' ')[1] : M.fmt(TS.last_ok_at)} 기준</small>` : '';
// 마감일은 글자를 누르면 달력이 열리고, 상태는 바로 고릅니다. 둘 다 고르는 즉시 저장합니다.
const dueBox = x => `<span class="due ${x.hot ? 'hot' : x.due ? '' : 'sub'}"><span>${todoWhen(x)}</span><input type="date" data-due="${e(x.id)}" value="${x.due || ''}" aria-label="${e(x.title)} 마감일" title="마감일 고르기"></span>`;
const stSel = x => `<select class="sts s-${x.st}" data-sts="${e(x.id)}" aria-label="${e(x.title)} 상태">${Object.entries(TST).map(([k, v]) => `<option value="${k}"${k === x.st ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
// 저장이 끝난 줄만 화면에 반영합니다. 실패하면 원래 값으로 다시 그립니다.
async function setTodo(id, fn, args, patch, msg) {
  const r = TR.find(y => y.id === id), dlg = $('#dlg'); if (!r) return;
  try { if (LIVE) { const { error } = await sb.rpc(fn, { p_id: id, ...args }); if (error) throw error; } }
  catch (err) { draw(1); if (dlg.open) detail('t' + id); throw err; }
  Object.assign(r, patch(r)); T = M.todos(TR, m.now);
  if (dlg.open && r.done_at) dlg.close();
  draw(1); if (dlg.open) detail('t' + id);
  toast(msg);
  if (r.done_at && 'done_at' in patch(r)) { const b = document.createElement('button'); b.dataset.todo = id; b.dataset.on = ''; b.textContent = '되돌리기'; $('#toast').append(b); }
}
const markDone = on => r => on ? { done_at: new Date().toISOString(), done_by: 'dash', want: 'done' } : { done_at: null, done_by: null, want: 'open' };
// 최근 7일 판매가 많은 순. 판매가 없는 상품은 숨기고(all이면 포함), 재고 화면에서 검색하면 나온다.
const prods = all => Object.keys(m.P).filter(p => all || m.P[p].week > 0).sort((a, b) => m.P[b].week - m.P[a].week || (m.left(a) ?? 1e9) - (m.left(b) ?? 1e9));
const lateRows = () => live(m.O.filter(o => o.late), o => 'o' + o.id);
const depRows = () => live(m.D, d => 'd' + d.id), claimRows = () => live(m.C, c => 'c' + c.id);
const askRows = () => live(FD.rows.filter(r => r.here && r.kind === 'inquiry' && r.status === 'waiting'), r => r.id), chLate = () => live(FD.rows.filter(r => r.here && r.kind === 'delay'), r => r.id);
const pendRows = () => FD.rows.filter(r => r.here && r.kind === 'pending').sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : 0), soonRows = () => live(pendRows().filter(FD.soon), r => r.id);
const fRows = k => k === 'inquiry' ? askRows() : k === 'delay' ? chLate() : k === 'pending' ? pendRows() : [];
const fN = s => fRows(s.kind).filter(r => r.channel === s.channel).length;
const fName = r => r.product || r.title || r.cat || '제목 없음';
// 구매금액 / 입금액
const payT = d => `${d.amt == null ? '-' : won(d.amt)} / ${won(d.got)}`;
// 건수를 누르면 열리는 채널 관리자 화면. 네이버·카카오 주문도 카페24에 모이므로 상태별 전체 건수는 카페24로 연결합니다.
const ago = n => M.dayKey(+m.now - n * 864e5);
const c24 = (path, by = 'order_date', x = '') => { const [a, b] = [ago(44), ago(0)], [p, q] = [a.split('-'), b.split('-')];
  return `https://foundmare.cafe24.com/admin/php/shop1/${path}.php?rows=20&btnDate=9999&searchSorting=order_desc&memberType=1&shop_no_order=1&incoming=T&realclick=T&date_type=${by}${x}&year1=${p[0]}&month1=${p[1]}&day1=${p[2]}&year2=${q[0]}&month2=${q[1]}&day2=${q[2]}&start_date=${a}&end_date=${b}&start_time=00:00&end_time=23:59`; };
const c24Ready = l => c24(l.filter(o => o.code === 'N10').length * 2 >= l.length ? 's_new/product_prepare_list_ord_num' : 's_new/shipped_begin_list');
const c24Claim = g => c24(g === '반품' ? 's_new/order_returns' : g === '교환' ? 's/order_change' : 's/order_cancel', 'set_timestamp', '&tabStatus=request');
const statUrl = { 입금전: () => c24('s/payment_list'), 배송준비: () => c24Ready(m.O.filter(o => o.g === '배송준비')), 배송중: () => c24('s/shipped_end_list', 'shipbegin_date'), 배송완료: () => c24('s_new/shipped_complete_list_ord_num') };
const claimKind = s => s.counts?.return ? 'return' : s.counts?.exchange ? 'exchange' : 'cancel';
const chUrl = {
  naverpay: { inquiry: () => 'https://admin.pay.naver.com/front/m/v2/customer/inquiry?fromUnanswered=true', delay: () => 'https://admin.pay.naver.com/o/v3/n/sale/delivery', claims: s => 'https://admin.pay.naver.com/o/v3/claim/' + claimKind(s) },
  talkcheckout: { inquiry: () => `https://seller.pay.kakao.com/customer/question?count=10&page=1&startDate=${ago(13)}&endDate=${ago(0)}&status=WAIT&category=ALL&orderBy=DESC`, delay: () => 'https://seller.pay.kakao.com/sales/order?filterType=DELAY_DELIVERY', claims: s => 'https://seller.pay.kakao.com/sales/' + claimKind(s) } };
// 채널 한 칸의 건수. 모르는 건수는 0으로 쓰지 않고 '-'로 둡니다.
// 발송지연은 지연 필터를 확인하지 못했어도, 미발송 주문의 발송기한을 모두 읽었으면 기한이 지난 주문 수로 셉니다.
function chCount(s) {
  const pend = FD.st[s.channel + ':pending'], over = s.kind === 'delay' ? live(pendRows().filter(r => r.channel === s.channel && r.due < M.dayKey(m.now)), r => r.id).length : 0;
  const by = s.kind === 'delay' && s.ver === false ? pend : s, n = !s.okAt || !by.okAt ? null : s.kind === 'claims' ? (s.counts ? Object.values(s.counts).reduce((a, v) => a + (v || 0), 0) : null) : Math.max(fN(s), over);
  const st = FD.bad(s) ? s : by;
  return { ch: s.ch, n, url: chUrl[s.channel][s.kind](s), warn: st.state === 'reauth' ? '재로그인' : FD.bad(st) && st.state !== 'stale' ? '수집 실패' : '', old: st.state === 'stale', at: st.okAt,
    tip: `${s.to} 열기. ${st.okAt ? `${M.fmt(st.okAt)} 기준` : '아직 받은 적이 없습니다'}${s.kind === 'claims' && s.counts ? ', ' + FD.label(s, 0) : ''}` };
}
const fTotal = k => FD.of(k).some(s => s.okAt) ? fRows(k).length : '';
const fState = k => `<div class="fnote">${FD.of(k).map(s => `<p><strong>${s.to}</strong> <span${FD.bad(s) ? ' class="hot"' : ''}>${e(FD.label(s, fN(s)))}</span>${s.at ? ` <span class="sub">${s.rf ? `조회 기간 ${etaT(s.rf)}부터 ${etaT(s.rt)}, ` : ''}마지막 확인 ${M.fmt(s.at)}${s.msg ? ', ' + e(s.msg) : ''}</span>` : ' <span class="sub">아직 받은 적이 없습니다. 0건이라는 뜻이 아닙니다.</span>'}</p>`).join('')}</div>`;
const badge = { deposit: () => depRows().length, ask: () => (qNote() ? 0 : qOpen().length) + askRows().length, orders: () => lateRows().length, claims: () => claimRows().filter(c => c.act).length,
  stock: () => prods().filter(p => m.urgent(p, cover, LEAD)).length, todo: () => todoL().length };
badge.today = () => ['deposit', 'ask', 'orders', 'claims', 'stock'].reduce((s, k) => s + badge[k](), 0);

function chAsk(sub) { const l = askRows(), inq = FD.rows.filter(r => r.kind === 'inquiry' && (F.ch === '전체' || r.ch === F.ch)), ans = inq.filter(r => r.here && r.status === 'answered').reverse(), gone = inq.filter(r => !r.here).reverse();
  const mini = (rows, right) => rows.map(q => `<div class="row"><span class="sub kind">${e(q.cat)}</span><button class="open" data-open="${q.id}"><strong>${tag(q.ch)}${e(fName(q))}</strong><small>${e([q.product && q.title, '끝번호 ' + q.tail, '접수 ' + M.fmt(q.at)].filter(Boolean).join(', '))}</small></button><span class="age sub">${right(q)}</span><span></span></div>`).join('');
  const aR = FD.of('inquiry').filter(s => s.af).map(s => `${s.ch} ${etaT(s.af)}부터 ${etaT(s.at2)}`).join(', ');
  return (sub ? `<section><div class="head"><h2>네이버페이센터 · 톡체크아웃 <small>관리자 화면에서 읽어 온 답변 전 문의, 채널마다 약 2주</small></h2></div>` : top_('고객문의', '네이버페이센터와 톡체크아웃 관리자 화면에서 읽어 온 답변 전 문의. 채널마다 약 2주, 실제 조회 기간은 아래에 표시')) + fState('inquiry') +
  `<div class="head">${tabs('ch', [['전체', fTotal('inquiry')], ...FD.of('inquiry').map(s => [s.ch, s.okAt ? fN(s) : null])])}</div>` +
  (l.filter(q => F.ch === '전체' || q.ch === F.ch).map(q => `<div class="row"><span class="sub kind">${e(q.cat)}</span><button class="open" data-open="${q.id}"><strong>${tag(q.ch)}${e(fName(q))}</strong><small>${e([q.product && q.title, '끝번호 ' + q.tail, '접수 ' + M.fmt(q.at)].filter(Boolean).join(', '))}</small></button><span class="age ${m.now - new Date(q.at) > 864e5 ? 'hot' : 'sub'}">${M.age(q.at, m.now)}</span><button class="btn" data-done="${q.id}">처리함</button></div>`).join('')
    || `<p class="empty">${FD.of('inquiry').filter(s => F.ch === '전체' || s.ch === F.ch).some(s => s.okAt) ? '답변할 문의가 없습니다.' : '연결되지 않아 건수를 알 수 없습니다.'}</p>`) +
  `<section><div class="head"><h2>답변 완료 <small>${ans.length}건, 임시 범위 약 2주${aR ? ` (실제 조회: ${aR})` : ''}</small></h2></div><p class="sub">답변 완료 조회가 접수일 기준인지 답변일 기준인지, 양 끝 날짜가 포함되는지는 아직 검증하지 못했습니다. 그래서 이 목록이 그 기간의 답변 전부라고 볼 수 없습니다.</p>${mini(ans, q => q.closed ? '답변 ' + M.fmt(q.closed).split(' ')[0] : '') || '<p class="empty">받은 답변 완료 건이 없습니다. 없다는 뜻이 아닐 수 있습니다.</p>'}</section>` +
  (gone.length ? `<section><div class="head"><h2>최근 수집 목록에 없는 글 <small>${gone.length}건</small></h2></div><p class="sub">전에는 읽혔지만 마지막 수집 목록에는 없던 글입니다. 답변됐거나 조회 기간에서 벗어났을 수 있고, 수집이 빠뜨렸을 수도 있습니다. 확인되지 않았으므로 지우지 않고 그대로 둡니다. 위의 답변 전 건수에는 넣지 않았습니다.</p>${mini(gone, q => q.status === 'waiting' ? '답변 전이었음' : '답변 완료였음')}</section>` : '') +
  `<p class="sample">조회 기간보다 오래된 답변 전 문의는 조회하지 않으므로 여기에 없습니다. 없다는 뜻이 아니라 알 수 없다는 뜻이니 관리자 화면에서 따로 확인해 주세요. 기간 양 끝 날짜의 글이 포함되는지는 아직 확인되지 않았습니다. 문의와 답변 본문은 항목을 열 때만 불러오며 등록된 계정만 볼 수 있습니다. 보존 정책이 정해지기 전이라 자동으로도, 화면에서도 지우지 않습니다. 고객 이름과 연락처는 받지 않고, 원래 문의번호 대신 끝 4자리만 보입니다. ${sub ? '위의 카페24 상품 Q&A와는 따로 세고, 같은 고객의 글이 양쪽에 있어도 합치지 않습니다.' : '카페24 게시판 글은 여기에 들어 있지 않으므로 이 건수는 전체 문의 건수가 아닙니다.'}</p>` + (sub ? '</section>' : ''); }
const S = {
today() {
  const pan = (k, t, n, body, hot, x = '', none = '남은 일이 없습니다.') => `<section class="pan" aria-label="${t}"><h2><a href="#${k}">${t}</a>${x}<span${hot ? ' class="hot"' : ''}>${n}</span></h2><div class="list">${body || `<p class="none">${none}</p>`}</div></section>`;
  const it = (id, t, sub, r, hot, ok, ch) => `<div class="it"><button class="open" data-open="${e(id)}" title="${e(t)}"><span class="l1"><strong>${tag(ch)}${e(t)}</strong><span class="${hot ? 'hot' : 'sub'}">${e(r)}</span></span><small>${e(sub)}</small></button>${ok ? okBtn(id, t) : ''}</div>`;
  const d = depRows(), sold = prods(), ps = prods(true).filter(p => m.more(p, cover, LEAD) > 0), unk = sold.filter(p => m.more(p, cover, LEAD) == null).length, low = badge.stock(), tl = todoL();
  // 플랫폼별 건수만 보여 주는 칸. 숫자를 누르면 그 채널 관리자 화면이 새 탭으로 열립니다.
  const tile = (k, t, list) => { const old = list.filter(c => c.old && c.at).map(c => c.at).sort()[0], since = old && (M.dayKey(old) === M.dayKey(m.now) ? M.fmt(old).split(' ')[1] : M.fmt(old)), v = c => c.n == null || (!c.n && c.warn) ? '-' : c.n;
    return `<section class="pan" aria-label="${t}"><h2><a href="#${k}">${t}</a>${old ? `<small class="scope">${since} 기준</small>` : ''}</h2><div class="chs">${list.map(c => `<a href="${e(c.url)}" target="_blank" rel="noopener" title="${e(c.tip)}"><strong class="${c.n ? 'hot' : 'zero'}">${v(c)}</strong><small${c.warn ? ' class="hot"' : ''}>${c.ch}${c.warn ? ' ' + c.warn : ''}</small></a>`).join('')}</div></section>`; };
  const own = l => l.filter(o => !['네이버', '카카오'].includes(o.ch)), ol = own(lateRows()), oc = own(claimRows()), bad24 = orderAlert() ? '수집 실패' : '', tip24 = '카페24 관리자 열기';
  const td = m.days[29], lw = m.days[22];
  const stat = k => m.O.filter(o => o.g === k).length;
  return `<h1 class="vh">오늘</h1><div class="strip"><div><p class="sub">오늘 매출, 결제 ${m.paidToday}건</p><p class="big">${won(td.t)}<i>원</i>${lw.t ? ` <small title="지난주 ${lw.w}요일 하루 매출과 비교">지난주 ${lw.w} ${Math.round(td.t / lw.t * 100)}%</small>` : ''}</p></div>${chart(14)}
<div class="stat">${['입금전', '배송준비', '배송중', '배송완료'].map(k => `<a href="${e(statUrl[k]())}" target="_blank" rel="noopener" title="카페24 ${k} 주문 열기"><strong>${stat(k)}</strong><small>${k}</small></a>`).join('')}</div></div>
<div class="band">
<section class="pan" aria-label="입금확인"><h2><a href="#deposit">입금확인</a><small class="scope">구매금액 / 입금액</small><a class="cnt" href="${e(statUrl.입금전())}" target="_blank" rel="noopener" title="카페24 입금전 주문 열기">${d.length}</a></h2><div class="list">${d.map(x => `<div class="dep"><button class="open" data-open="d${e(x.id)}" title="${e(x.names.map(nm).join(', '))}"><strong>${e(x.who)}</strong><small>${e(x.dep && x.dep !== x.who ? '입금자명 ' + x.dep : x.names.map(nm).join(', '))}</small><span>${payT(x)}</span><span class="sub">${M.age(x.at, m.now)}</span></button>${okBtn('d' + x.id, x.who)}</div>`).join('') || '<p class="none">입금을 기다리는 주문이 없습니다.</p>'}</div></section>
${tile('ask', '고객문의', [...(LIVE ? [{ ch: '카페24', n: qNote() ? null : qOpen().length, warn: qNote() ? '확인 불가' : '', url: 'https://foundmare.cafe24.com/admin/php/shop1/b/board_admin_bulletin_l.php?board_no=6', tip: qNote() || '카페24 상품 Q&A 열기' }] : []), ...FD.of('inquiry').map(chCount)])}
${tile('orders', '발송지연', [{ ch: '카페24', n: ol.length, warn: bad24, url: c24Ready(ol), tip: tip24 }, ...FD.of('delay').map(chCount)])}
${tile('claims', '취소·반품', [{ ch: '카페24', n: oc.length, warn: bad24, url: c24Claim(oc[0]?.g), tip: tip24 }, ...FD.of('claims').map(chCount)])}
</div>
<div class="grid">
${pan('stock', '재고', low ? `지금 주문 ${low}` : ps.length ? `추가주문 ${ps.length}` : '', ps.length ? `<div class="st sub"><span>상품</span><span>현재<br>재고</span><span>현재<br>주문</span><span>남은<br>재고</span><span>7일<br>판매</span><span>추가<br>주문</span></div>` + ps.map(p => `<button class="st" data-open="p${e(p)}"><strong>${e(nm(p))}</strong><span>${num(m.P[p].stock)}</span><span>${m.need(p)}</span><span class="${m.left(p) < 0 ? 'hot' : ''}">${num(m.left(p))}</span><span>${m.P[p].week}</span><span>${moreT(p)}</span></button>`).join('') + (unk ? `<p class="none">재고를 몰라 계산하지 못한 상품 ${unk}개</p>` : '') : '', low, coverSel(1), !Object.keys(m.P).length ? '설정에서 재고 파일을 올려 주세요.' : unk ? `재고를 몰라 계산하지 못한 상품 ${unk}개` : '추가주문이 필요한 상품이 없습니다.')}
${pan('china', '중국 구매', m.G.length, [...m.G].sort((a, b) => (runT(b.p) || gWarn(b) ? 1 : 0) - (runT(a.p) || gWarn(a) ? 1 : 0)).map(g => it(g.id, `${nm(g.p)} ${g.q}개`, [gWarn(g) || runT(g.p), gSt(g), g.note].filter(Boolean).join(', '), etaG(g), runT(g.p) || g.late) + gBar(g)).join(''), 0, gtkBad() ? `<small class="scope hot">${e(gtkBad())}</small>` : '', '입고 예정이 없습니다.')}
${pan('todo', '할 일', TS?.last_ok_at ? tl.length : '', tl.map(x => `<div class="it td"><button class="open" data-open="t${e(x.id)}" title="${e(x.title)}"><strong${x.st === 'hold' ? ' class="sub"' : ''}>${e(x.title)}</strong></button>${dueBox(x)}${stSel(x)}</div>`).join(''), 0, todoScope(), TS?.last_ok_at ? '남은 할 일이 없습니다.' : '아직 슬랙에서 받은 적이 없습니다.')}
</div>`; },
sales() {
  const a = m.days.slice(-F.sales), t = a.reduce((s, d) => s + d.t, 0), c = m.chans.map(n => [n, a.reduce((s, d) => s + (d.by[n] || 0), 0)]), cm = Math.max(1, ...c.map(x => x[1]));
  const top = Object.values(m.P).filter(p => p.week).sort((x, y) => y.week - x.week).slice(0, 5), tm = Math.max(1, ...top.map(p => p.week));
  return top_('매출', '결제금액 기준, 환불 차감 전', tabs('sales', [[7, null, '7일'], [14, null, '14일'], [30, null, '30일']])) +
`<div class="sales"><div><p class="sub">최근 ${F.sales}일</p><p class="big">${won(t)}<i>원</i></p><p class="sub">하루 평균 ${won(t / F.sales)}원</p></div>${chart(F.sales)}</div>
<section class="two"><div><div class="head"><h2>결제 경로</h2></div>${c.map(([n, v]) => `<div class="hbar"><span>${e(n)}</span><i style="width:${v / cm * 100}%"></i><span>${won(v)}</span></div>`).join('')}</div>
<div><div class="head"><h2>많이 팔린 상품 <small>최근 7일</small></h2></div>${top.map(p => `<div class="hbar" style="grid-template-columns:minmax(0,150px) minmax(0,1fr) 44px"><span>${e(p.name)}</span><i style="width:${p.week / tm * 100}%"></i><span>${p.week}개</span></div>`).join('') || '<p class="none">최근 7일 판매가 없습니다.</p>'}</div></section>
<section><div class="head"><h2>일별</h2></div>${table(['날짜', ...m.chans.map(x => '#' + x), '#합계'], [...a].reverse().map(d => [`<strong>${d.l} (${d.w})</strong>`, ...m.chans.map(x => won(d.by[x])), `<strong>${won(d.t)}</strong>`]))}</section>`; },
deposit() { return top_('입금확인', '주문 후 아직 입금이 확인되지 않은 건입니다. 은행 입금 내역과 비교해 처리해 주세요') +
  table(['주문', '상품', '#구매금액 / 입금액', '입금자명', '결제수단', '#경과', ''], depRows().map(d => [open_('d' + d.id, d.who) + `<small>${M.fmt(d.at)}</small>`, e(d.names.map(nm).join(', ')), payT(d), d.dep && d.dep !== d.who ? `<strong>${e(d.dep)}</strong>` : e(d.dep), e(d.method), M.age(d.at, m.now), `<button class="btn" data-done="d${e(d.id)}">처리함</button>`]), '입금을 기다리는 주문이 없습니다.'); },
ask() { return LIVE ? qPage() + chAsk(1) : chAsk(0); },
orders() { const st = ['입금전', '배송준비', '배송중', '배송완료'], n = k => m.O.filter(o => o.g === k).length;
  const l = m.O.filter(o => (F.orders === '전체' || (F.orders === '발송지연' ? o.late : o.g === F.orders)) && hit(o.oid, o.who, nm(o.p), o.ch));
  return top_('주문·배송', '최근 45일 주문에 현재 재고를 붙여 봅니다', search('주문번호, 이름, 상품')) +
  `<div class="head">${tabs('orders', [['전체', m.O.length], ['발송지연', m.O.filter(o => o.late).length], ...st.map(s => [s, n(s)])])}</div>` +
  table(['주문', '상품', '채널', '상태', '#금액', '#재고'], l.slice(0, 300).map(o => [open_('o' + o.id, o.who || o.oid) + `<small>${M.fmt(o.at)}</small>`, `${e(nm(o.p))}${o.q > 1 ? ` ${o.q}개` : ''}`, e(o.ch), o.late ? `<span class="hot">발송지연 ${o.late}영업일</span>` : e(o.st) + (o.ship ? `<small>${e(o.ship)}</small>` : ''), won(o.sum), ['배송준비', '입금전'].includes(o.g) ? (m.P[o.p].stock != null && m.P[o.p].stock < o.q ? `<span class="hot">${m.P[o.p].stock}</span>` : num(m.P[o.p].stock)) : ''])) + (l.length > 300 ? `<p class="sample">${l.length}건 중 최근 300건만 보입니다. 검색으로 좁혀 주세요.</p>` : '') +
  (['전체', '발송지연'].includes(F.orders) ? `<section><div class="head"><h2>채널 관리자 화면의 발송지연</h2></div>${fState('delay')}` + table(['상품', '채널', '#결제', '#발송기한', '#끝번호', ''], chLate().map(x => [open_(x.id, fName(x)), e(x.ch), M.fmt(x.at), x.due ? etaT(x.due) : '-', e(x.tail), `<button class="btn" data-done="${x.id}">처리함</button>`]), !FD.of('delay').some(s => s.okAt) ? '연결되지 않아 건수를 알 수 없습니다.' : FD.of('delay').some(s => s.okAt && s.ver === false) ? '읽어 온 줄은 없지만 지연 필터가 실제로 걸렸는지 확인하지 못해 0건으로 확정할 수 없습니다.' : '관리자 화면에 발송지연으로 표시된 주문이 없습니다.') +
  `<p class="sample">두 채널의 공개 도움말에 따르면 기본 발송기한은 결제완료 후 3영업일이고, 카카오는 지연 안내를 하면 기한이 달라질 수 있습니다. 여기서는 기한을 계산하지 않고 관리자 화면이 지연으로 표시한 줄만 받습니다. 위 표의 카페24 발송지연과 같은 주문일 수 있습니다. 주문번호를 저장하지 않아 서로 맞춰 보지 않으며, 합치지 않고 따로 보여 줍니다.</p></section>` : '') +
  (F.orders === '전체' ? `<section><div class="head"><h2>아직 발송하지 않은 채널 주문 <small>발송기한이 가까운 순</small></h2></div>${fState('pending')}` + table(['상품', '채널', '#결제', '#발송기한', '#남은 기간', '#끝번호'], pendRows().map(x => [open_(x.id, fName(x)), e(x.ch), M.fmt(x.at), etaT(x.due), FD.soon(x) ? `<strong class="hot">${FD.dueText(x.due)}</strong>` : FD.dueText(x.due), e(x.tail)]), FD.of('pending').some(s => s.okAt) ? '관리자 화면에 미발송 주문이 없습니다.' : '연결되지 않아 건수를 알 수 없습니다.') +
  `<p class="sample">발송기한은 계산하지 않고 각 관리자 화면에 적힌 날짜를 그대로 보여 줍니다. 오늘이나 내일까지이거나 이미 지난 주문을 임박으로 표시합니다. 연결되지 않은 채널은 임박 주문이 없다는 뜻이 아닙니다.</p></section>` : ''); },
claims() { const l = m.C.filter(c => F.claims === '전체' || c.g === F.claims); return top_('취소·반품', '끝나지 않은 취소, 반품, 교환') +
  `<div class="head">${tabs('claims', [['전체', m.C.length], ...['취소', '반품', '교환'].map(t => [t, m.C.filter(c => c.g === t).length])])}</div>` +
  table(['고객', '상품', '사유', '진행', '다음 할 일', '#접수'], l.map(c => [open_('c' + c.id, c.who || c.oid) + `<small>${c.g}, ${e(c.ch)}</small>`, e(nm(c.p)), e(c.reason), e(c.st) + (c.g === '반품' ? steps(CS, c.step) : ''), done.has('c' + c.id) ? '처리함' : c.act ? `<strong>${c.next}</strong>` : c.next, M.fmt(c.at)])) +
  `<section><div class="head"><h2>채널 관리자 화면의 취소·반품 건수</h2></div>${fState('claims')}<p class="sample">네이버페이센터와 톡체크아웃은 진행 중인 건수만 받습니다. 어떤 주문인지는 각 관리자 화면에서 확인해 주세요. 위 카페24 목록과 같은 주문일 수 있고, 합치지 않습니다.</p></section>`; },
stock() { const all = prods(), low = all.filter(p => m.urgent(p, cover, LEAD)); const l = (F.stock === '전체' ? (find ? prods(true) : all) : low).filter(p => hit(m.P[p].code, nm(p)));
  return top_('재고', '최근 7일 판매가 많은 순입니다. 판매가 없는 상품은 숨기며 검색하면 나옵니다. 남은재고는 현재고에서 아직 발송하지 않은 주문을 뺀 수량입니다', search('상품명, 상품코드')) +
  `<div class="head">${tabs('stock', [['전체', all.length], ['지금 주문', low.length]])}${coverSel()}</div>` +
  table(['상품', '#현재고', '#현주문', '#남은재고', '#7일 판매', '#오는 중', '#한국 도착', '#품절 예상', '#발주 마감', '#추가주문'], l.map(p => [open_('p' + p, nm(p)) + `<small>${e(m.P[p].code) || '재고 파일에 없는 상품'}</small>`, num(m.P[p].stock), m.need(p), m.left(p) < 0 ? `<span class="hot">${m.left(p)}</span>` : `<strong>${num(m.left(p))}</strong>`, m.P[p].week, comeT(p), m.inc(p) ? (m.inc(p).late ? '<span class="hot">늦어짐</span>' : etaG(m.inc(p))) : num(null), outT(p), byT(p), moreT(p)]), '설정에서 재고 파일을 올리면 여기에 나옵니다.') +
  `<p class="sample">오는 중은 중국 구매 화면의 물량이며, 검수 전에는 그 상품의 지난 검수 결과로 셈한 예상 양품입니다. 한국 도착은 지난 GTK 신청 기록으로 셈한 추정입니다. 품절 예상은 최근 7일 판매 속도가 이어질 때 지금 남은재고가 떨어지는 날이고, 발주 마감은 오는 중인 물량까지 다 팔리기 ${LEAD}일 전입니다.</p>`; },
china() { const k = m.G.filter(g => g.gtk), h = m.G.filter(g => !g.gtk);
  return top_('중국 구매', '글로벌TOPK(GTK)에 신청한 파운드마레 상품입니다. 재고의 오는 중과 추가주문 계산에 들어갑니다', GT?.last_ok_at ? `<span class="sub">마지막 수집 ${M.fmt(GT.last_ok_at)}</span>` : '') + (gtkBad() ? `<p class="note hot">${e(gtkBad())}</p>` : '') +
  table(['상품', '#신청', '#들어올 수량', '진행', '#한국 도착', '확인할 것', ''], k.map(g => [open_(g.id, nm(g.p)) + `<small>현재 재고 ${m.P[g.p].stock ?? '미연결'}</small>`, g.ordered, `<strong>${g.q}</strong><small>${g.sure ? '검수 끝' + (g.bad ? `, 불량 ${g.bad}` : '') : g.rate ? `예상, 지난 양품률 ${Math.round(g.rate * 100)}%` : '검수 전, 지난 기록 없음'}</small>`, gSt(g) + gBar(g), g.eta ? etaG(g) + '<small>추정</small>' : num(null), [gWarn(g), runT(g.p)].filter(Boolean).map(x => `<span class="hot">${e(x)}</span>`).join('<br>'), LIVE ? `<button class="btn" data-gact="${g.step === 3 ? 'received' : 'exclude'}" data-it="${g.it}">${g.step === 3 ? '입고 확인' : '계산에서 빼기'}</button>` : '']), GT ? 'GTK에서 오는 중인 파운드마레 상품이 없습니다.' : '아직 GTK 내역을 받은 적이 없습니다.') +
  `<p class="sample">평일 13시와 19시 재고 동기화 뒤에 GTK 신청내역을 읽습니다. 바코드가 BA3A로 시작하는 상품만 가져오고 반품 신청한 수량은 뺍니다. 출고된 물량은 이지어드민 재고가 실제로 늘어난 것을 확인하면 자동으로 입고 처리되고, 확인되지 않으면 여기에 남습니다.</p>` +
  (m.GR.length ? `<section><div class="head"><h2>입고 완료 <small>최근 ${Math.min(20, m.GR.length)}건</small></h2></div>${table(['상품', '#신청', '#입고 수량', '#신청일', '#출고일', '#입고 확인', ''], m.GR.slice(0, 20).map(g => [open_(g.id, nm(g.p)), g.ordered, g.q, dS(M.dayKey(g.applied)), g.ship ? dS(g.ship) : num(null), `${dS(M.dayKey(g.got))}<small>${g.by === 'manual' ? '직접 확인' : '재고로 확인'}</small>`, LIVE ? `<button class="btn" data-gact="undo" data-it="${g.it}">되돌리기</button>` : '']))}</section>` : '') +
  (h.length ? `<section><div class="head"><h2>직접 적은 입고 예정</h2></div>${table(['상품', '#수량', '진행', '메모', '#도착 예정', ''], h.map(g => [open_(g.id, nm(g.p)) + `<small>현재 재고 ${m.P[g.p].stock ?? '미연결'}</small>`, g.q, GS[g.step] + steps(GS, g.step), e(g.note), etaT(g.eta), LIVE ? `<button class="btn" data-next="${g.rid}" data-step="${g.step}">${g.step < 4 ? '다음 단계' : '입고 완료'}</button>` : '']))}</section>` : '') +
  (LIVE ? `<section><div class="head"><h2>입고 예정 직접 추가 <small>GTK를 거치지 않는 물량만</small></h2></div><form id="inc" class="form"><label>상품<input id="inc-name" list="plist" required placeholder="상품명"></label><datalist id="plist">${Object.values(m.P).map(p => `<option value="${e(p.name)}">`).join('')}</datalist><label>수량<input id="inc-qty" type="number" min="1" required></label><label>도착 예정일<input id="inc-eta" type="date"></label><label>메모<input id="inc-note"></label><button class="btn main">추가</button></form></section>` : ''); },
todo() { const open = todoL(), fin = T.filter(x => x.done).sort((a, b) => new Date(b.done) - new Date(a.done)), by = k => open.filter(x => x.st === k), k = Object.keys(TST).find(y => TST[y] === F.todo), l = (k === 'done' ? fin : k ? by(k) : open).filter(x => hit(x.body));
  return top_('할 일', '슬랙의 해야 할 일 탭과 이어져 있습니다. 완료는 다음 수집 때 슬랙에도 반영되고, 마감일과 나머지 상태는 이 대시보드에만 저장됩니다', search('할 일 검색')) +
  `<div class="head">${tabs('todo', [['전체', open.length], ['대기', by('wait').length], ['진행중', by('doing').length], ['보류', by('hold').length], ['완료', fin.length, '완료 (최근 2주)']])}<a class="btn" href="${SLACK}" target="_blank" rel="noopener">슬랙에서 열기</a></div><p class="sub">${TS?.last_ok_at ? `마지막 수집 ${M.fmt(TS.last_ok_at)}, 매일 09시부터 19시까지 30분마다` : '아직 슬랙에서 받은 적이 없습니다. 할 일이 없다는 뜻이 아닙니다.'}${TS && !TS.ok ? ` <span class="hot">최근 수집 실패: ${e(TS.message || '사유 없음')}</span>` : ''}</p>` +
  (k === 'done' ? table(['할 일', '마감일', '완료', '상태'], l.map(x => [open_('t' + x.id, x.title), x.due ? etaT(x.due) : num(null), `${M.fmt(x.done)}<small>${x.by === 'dash' ? '대시보드에서' + (x.wait ? ', 슬랙 반영 대기' : '') : '슬랙에서'}</small>`, stSel(x)]), find ? '검색 결과가 없습니다.' : '최근 2주 동안 완료한 할 일이 없습니다.')
    : table(['할 일', '마감일', '상태'], l.map(x => [open_('t' + x.id, x.title), dueBox(x), stSel(x)]), find ? '검색 결과가 없습니다.' : k ? `${F.todo} 상태인 할 일이 없습니다.` : '남은 할 일이 없습니다.')); },
setup() {
  if (!LIVE) return top_('설정', '아직 서버를 연결하지 않아 예시 데이터로 보여 주고 있습니다') + `<p class="empty">config.js에 Supabase 주소와 공개 키를 넣으면 로그인 화면과 실제 데이터로 바뀝니다. 순서는 저장소의 README.md에 있습니다.</p>`;
  const alert = orderAlert();
  const expiry = !alert && info.refresh_expires_at ? '<br><small>현재 연결 만료 예정 ' + M.fmt(info.refresh_expires_at) + ' · 주문 수집 중 자동 갱신</small>' : '';
  const status = alert ? '<span class="hot">' + e(alert.title) + '</span><br><small>' + e(alert.time) + '</small>'
    : info.last_run ? '마지막 수집 ' + M.fmt(info.last_run) + ', 주문 ' + info.last_orders + '건' : '아직 주문 수집 기록이 없습니다.';
  return top_('설정', e(user.email), `<button class="btn" data-out>로그아웃</button>`) +
`<section><div class="head"><h2>카페24</h2></div><p>${status}${expiry}</p>
<p class="sub">주문은 10분마다 수집합니다. 로그인에 실패했다면 카페24에 직접 로그인한 뒤 필요할 때만 다시 연결하고 수집 결과를 확인해 주세요.</p>
<p class="sub">${qi.connected ? `${QSRC} 연결됨 (최근 30일 전체 상태)${qi.last_ok_at ? `, 마지막 수집 ${M.fmt(qi.last_ok_at)}` : ''}` : e(qNote() + (qi.message ? ' ' + qi.message : ''))}</p>
<div class="acts"><button class="btn${info.connected ? '' : ' main'}" data-c24>${info.connected ? '다시 연결' : '카페24 연결'}</button>${info.connected ? '<button class="btn main" data-sync>지금 수집</button>' : ''}</div></section>
<section><div class="head"><h2>네이버페이센터, 톡체크아웃</h2></div>${fState('inquiry').replace(/<\/strong>/g, ' 문의</strong>')}${fState('delay').replace(/<\/strong>/g, ' 발송지연</strong>')}${fState('pending').replace(/<\/strong>/g, ' 미발송 주문</strong>')}${fState('claims').replace(/<\/strong>/g, ' 취소·반품</strong>')}
<p class="sub">두 관리자 화면에서 읽은 결과를 정해진 형식으로 아래 칸에 붙여 넣으면 저장합니다. 고객 이름, 아이디, 연락처, 주소가 들어 있으면 받지 않습니다. 문의와 답변 본문은 등록된 계정만 볼 수 있는 곳에 둡니다. 보존 정책이 정해지기 전이라 자동으로도, 화면에서도 지우지 않습니다. 형식은 저장소의 docs/channel-feed.md에 있습니다.</p>
<textarea id="cfeed" rows="4" placeholder='{"version":1,"run_at":"…","sections":[…]}' aria-label="채널 수집 결과"></textarea>
<div class="acts"><button class="btn" data-cfeed>수집 결과 넣기</button></div><div id="cres" class="sub" role="status"></div></section>
<section><div class="head"><h2>중국 구매(GTK)</h2><span class="sub">${GT?.last_ok_at ? `마지막 수집 ${M.fmt(GT.last_ok_at)}, 파운드마레 ${GT.count}줄` : '아직 받은 적이 없습니다'}</span></div>
${gtkBad() ? `<p class="hot">${e(gtkBad())}</p>` : ''}<p class="sub">재고 동기화 루틴이 GTK 신청내역을 읽어 아래 칸에 넣습니다. 직접 넣을 일은 없습니다.</p>
<textarea id="gfeed" rows="2" data-got="${[...m.GR, ...m.G.filter(g => g.by === 'undo')].map(g => g.it).join(',')}" placeholder='{"version":1,"run_at":"…","items":[…]}' aria-label="GTK 수집 결과"></textarea>
<div class="acts"><button class="btn" data-gfeed>GTK 결과 넣기</button></div><div id="gres" class="sub" role="status"></div></section>
<section><div class="head"><h2>할 일(슬랙)</h2><span class="sub">${TS?.last_ok_at ? `마지막 수집 ${M.fmt(TS.last_ok_at)}, ${TS.count}건` : '아직 받은 적이 없습니다'}</span></div>
${TS && !TS.ok ? `<p class="hot">최근 수집 실패: ${e(TS.message || '사유 없음')}</p>` : ''}<p class="sub">수집 루틴이 슬랙의 해야 할 일 목록을 읽어 아래 칸에 넣습니다. 직접 넣을 일은 없습니다.</p>
<textarea id="tfeed" rows="2" data-want="${e(JSON.stringify(T.filter(x => x.wait).map(x => ({ id: x.id, want: x.wait }))))}" placeholder='{"version":1,"run_at":"…","items":[…]}' aria-label="할 일 수집 결과"></textarea>
<div class="acts"><button class="btn" data-tfeed>할 일 넣기</button></div><div id="tres" class="sub" role="status"></div></section>
<section><div class="head"><h2>이지어드민 재고</h2><span class="sub">${info.stock_at ? `마지막으로 올린 때 ${M.fmt(info.stock_at)}, ${Object.values(m.P).filter(p => p.stock != null).length}개 상품` : '아직 올린 적이 없습니다'}</span></div>
<p class="sub">이지어드민에서 내려받은 재고 엑셀을 고르거나, 표를 복사해 아래 칸에 붙여 넣으세요. 올리면 이전 재고를 모두 바꿉니다.</p>
<div class="form"><label>엑셀 파일<input type="file" id="sfile" accept=".xlsx,.xls,.csv,.htm,.html"></label></div>
<label class="sub" for="spaste">또는 붙여넣기</label><textarea id="spaste" rows="4" placeholder="상품코드, 상품명, 재고 열이 있는 표를 붙여 넣으세요"></textarea>
<div id="sprev">${pend ? preview() : ''}</div></section>`; }
};
function preview() {
  const { rows, head, cols } = pend, names = rows[head].map((c, i) => String(c || `${i + 1}번째 열`));
  const sel = (k, l, opt) => `<label>${l}<select data-col="${k}">${opt ? '<option value="-1">없음</option>' : ''}${names.map((n, i) => `<option value="${i}"${cols[k] === i ? ' selected' : ''}>${e(n)}</option>`).join('')}</select></label>`;
  const out = cols.name >= 0 && cols.qty >= 0 ? M.stockRows(rows, head, cols) : [];
  return `<div class="form">${sel('code', '상품코드', 1)}${sel('barcode', '바코드', 1)}${sel('name', '상품명')}${sel('qty', '재고 수량')}</div>` +
    table(['상품코드', '바코드', '상품명', '#재고'], out.slice(0, 5).map(r => [e(r.code), e(r.barcode), e(r.name), r.qty]), '상품명과 재고 수량 열을 골라 주세요.') +
    `<div class="acts"><button class="btn main" data-ssave ${out.length ? '' : 'disabled'}>${out.length}개 상품 재고로 저장</button><button class="btn" data-scancel>취소</button></div>`;
}
function gotRows(rows) {
  rows = rows.filter(r => r && r.some(c => String(c ?? '').trim()));
  const g = M.guessStock(rows);
  if (!g) return toast('상품명 열을 찾지 못했습니다. 첫 줄에 열 이름이 있는 표인지 확인해 주세요.');
  pend = { rows, ...g }; draw(1);
}

// ---- 그리기
function fit() {
  const w = innerWidth, h = innerHeight, tall = h > w && w > 700 && h >= 1400, R = document.documentElement.style;
  const z = tall ? Math.min(2.4, Math.max(1, Math.min(w / 1000, h / 1660))) : w < 1120 ? 1 : Math.min(2, Math.max(.88, Math.min(w / 1560, h / 800)));
  R.setProperty('--z', z.toFixed(3));
  const n = $('#mast'); if (n && n.offsetHeight) R.setProperty('--nav', n.offsetHeight + 'px');
}
// 칸 높이에 다 들어가지 않는 목록은 줄 중간에서 자르지 않고, 들어가는 만큼만 보여 준 뒤 나머지 건수를 적습니다.
function trim() {
  document.querySelectorAll('main.now .pan').forEach(p => {
    const l = p.querySelector('.list'); p.querySelector('.more')?.remove(); if (!l) return;
    const kids = [...l.children]; kids.forEach(k => k.hidden = false);
    if (l.scrollHeight <= l.clientHeight + 1) return;
    const more = document.createElement('a'); more.className = 'more'; more.href = p.querySelector('h2 a')?.getAttribute('href') || '#today'; more.textContent = '외 0건 더 보기'; p.append(more);
    const bar = k => k?.classList.contains('steps'); let n = 0, i = kids.length - 1;
    for (; i > 0 && l.scrollHeight > l.clientHeight + 1; i--) { kids[i].hidden = true; if (!bar(kids[i])) n++; }
    if (i > 0 && bar(kids[i + 1])) { kids[i].hidden = true; n++; }
    more.textContent = `외 ${n}건 더 보기`;
  });
}
function draw(keep) {
  const v = cur(); $('#app').hidden = false; $('#login').hidden = true;
  const d = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' }).format(m.now);
  $('#nav').innerHTML = '<b>업무 대시보드</b>' + Object.entries(V).map(([k, n]) => { const c = badge[k]?.(); return `<a href="#${k}"${k === v ? ' aria-current="page"' : ''}>${n}${c ? `<span>${c}</span>` : ''}</a>`; }).join('') +
    `<time>${LIVE ? '' : '예시 데이터, '}${d} ${M.fmt(m.now).split(' ')[1]} <button class="link" data-re>새로고침</button></time>`;
  showSyncAlert();
  $('#view').className = v === 'today' ? 'now' : '';
  $('#view').innerHTML = S[v]() + (LIVE ? '' : '<p class="sample">주문, 금액, 이름, 재고는 모두 예시입니다.</p>');
  fit(); trim();
  if (!keep) { scrollTo(0, 0); $('#nav [aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' }); }
}
function detail(id) {
  let t, b = '', rows = [], to = '', k = id[0], key = id.slice(1), fin = true, later = null, acts = '', foot = '';
  const pRows = p => [['재고', m.P[p].stock == null ? '재고 파일에 없는 상품' : `${m.P[p].stock}개, 발송할 주문 ${m.need(p)}개`], ...(m.inc(p) ? [['입고 예정', `${etaG(m.inc(p))} ${m.incq(p)}개`]] : [])];
  const oRows = o => [['주문번호', o.oid], ['상품', `${nm(o.p)} ${o.q}개`], ['금액', `${won(o.sum)}원`], ['채널', o.ch], ...pRows(o.p)];
  if (k === 'd') { const d = m.D.find(x => x.id === key); if (!d) return; t = `${d.who} 입금확인`; to = '카페24'; rows = [['주문번호', d.id], ['구매금액', d.amt == null ? '아직 받지 못함' : won(d.amt) + '원'], ['입금액', won(d.got) + '원'], ['입금자명', d.dep || '없음'], ['결제수단', d.method], ['상품', d.names.map(nm).join(', ')], ['주문일시', M.fmt(d.at)]]; }
  else if (k === 'q') {
    const q = Q.find(x => x.id === id); if (!q) return;
    if (LIVE) {
      t = q.txt; fin = false;
      rows = [['출처', QSRC], ['상태', q.label], ['상품 번호', q.product || '–'], ['작성', M.fmt(q.at)], ['공개 여부', q.secret ? '비공개' : '공개']];
    } else {
      t = `${q.who} ${q.kind}문의`.trim(); b = q.txt; to = q.ch === '네이버' ? '네이버페이센터' : '톡체크아웃 관리자';
      rows = [['채널', q.ch], ['경과', q.age]];
    }
  }
  else if (k === 'n') { const q = FD.rows.find(x => x.id === id); if (!q) return; const dl = q.kind !== 'inquiry', pd = q.kind === 'pending'; t = `${fName(q)} ${pd ? '미발송 주문' : dl ? '발송지연' : (q.cat || '') + '문의'}`; to = q.to; fin = q.here && (dl || q.status === 'waiting'); if (!dl) later = () => texts(q);
    rows = [['채널', q.ch], ['출처', q.to + ' 화면'], ['상태', (pd ? `미발송, ${FD.dueText(q.due)}` : dl ? '발송지연' : q.status === 'waiting' ? '답변 전' : '답변 완료') + (q.here ? '' : ' (마지막 수집 목록에는 없음, 현재 상태 미확인)')], ...(dl ? [] : [['조회 범위', FD.st[q.channel + ':inquiry'].rf ? `${etaT(FD.st[q.channel + ':inquiry'].rf)}부터 ${etaT(FD.st[q.channel + ':inquiry'].rt)}. 그보다 오래된 문의는 조회하지 않음` : '약 2주']]), ...(q.title && q.product ? [['제목', q.title]] : []), [dl ? '결제' : '접수', `${M.fmt(q.at)} (${M.age(q.at, m.now)} 전)`], ...(q.due ? [['발송기한', etaT(q.due)]] : []), ...(q.closed ? [['답변', M.fmt(q.closed)]] : []), ['번호 끝 4자리', q.tail]]; }
  else if (k === 'o' || k === 'c') { const o = (k === 'c' ? m.C : m.O).find(x => x.id === key); if (!o) return; t = `${o.who || o.oid} ${k === 'c' ? o.g : '주문'}`; to = '카페24';
    rows = [['상태', o.late ? `발송지연 ${o.late}영업일` : o.st], ...(k === 'c' ? [['다음 할 일', o.next], ['사유', o.reason || '없음']] : []), ['주문일시', M.fmt(o.at)], ...(o.ship ? [['배송', o.ship]] : []), ...oRows(o)]; fin = k === 'c' ? o.act : !!o.late; }
  else if (k === 'p') { if (!m.P[key]) return; const os = m.O.filter(o => o.p === key && o.g === '배송준비'), mo = m.more(key, cover, LEAD); t = nm(key); to = '이지어드민'; fin = false;
    rows = [['상품코드', m.P[key].code || '없음'], ['현재고', m.P[key].stock == null ? '재고 파일에 없는 상품' : m.P[key].stock + '개'], ['현주문', m.need(key) + '개' + (os.length ? `: ${os.map(o => o.who).join(', ')}` : '')], ['남은재고', m.left(key) == null ? '-' : m.left(key) + '개'], ['7일 판매', m.P[key].week + '개'],
      ['추가주문', mo == null ? '-' : mo ? `${mo}개${m.urgent(key, cover, LEAD) ? ', 지금 주문' : ''}` : '필요 없음'], ['소진 예상', m.lasts(key) == null ? '-' : `${m.lasts(key)}일 뒤, 입고 예정 포함`], ['품절 예상', !m.runout(key) ? '-' : `${m.left(key) <= 0 ? '이미 품절' : etaT(m.runout(key).day)}${runT(key) ? ', ' + runT(key) : ''}`], ['발주 마감', m.orderBy(key, cover, LEAD) ? etaT(m.orderBy(key, cover, LEAD)) : '-'],
      ...(m.G.some(g => g.p === key) ? m.G.filter(g => g.p === key).map(g => ['오는 중', `${gQ(g)}, ${gSt(g)}, 한국 도착 ${etaG(g)}`]) : [['오는 중', '없음']])]; }
  else if (k === 'g') { const g = [...m.G, ...m.GR].find(x => x.id === id); if (!g) return; t = `${nm(g.p)} ${g.q}개`; to = 'GlobalTopK'; fin = false; const kd = v => v ? etaT(M.dayKey(v)) : '-';
    rows = g.gtk ? [['진행', g.got ? '한국 입고 확인' : gSt(g)], ...(gWarn(g) && !g.got ? [['확인할 것', gWarn(g)]] : []), ['신청 수량', g.ordered + '개'], ['들어올 수량', `${gQ(g)}${g.bad ? `, 불량 ${g.bad}개` : ''}`], ['신청일', kd(g.applied)], ['중국 창고 입고', kd(g.wh)], ['GTK 출고', kd(g.ship)], g.got ? ['한국 입고 확인', kd(g.got)] : ['한국 도착', g.eta ? etaG(g) + ' (추정)' : '예상일이 지남'], ['GTK 신청번호', g.gr], ['1688 주문번호', g.order || '-'], ...pRows(g.p)] : [['진행', GS[g.step]], ['메모', g.note || '없음'], ['도착 예정', etaT(g.eta)], ...pRows(g.p)]; }
  else if (k === 't') { const x = T.find(y => y.id === key); if (!x) return; t = x.title; b = x.body === x.title ? '' : x.body; to = '슬랙'; fin = false; foot = '완료하면 여기서 바로 빠지고, 다음 수집 때 슬랙에서도 완료됩니다. 마감일과 나머지 상태는 이 대시보드에만 저장됩니다.';
    rows = [['상태', { html: stSel(x) }], ['마감일', { html: dueBox(x) + (x.due ? '<button class="link" data-nodue="' + e(x.id) + '">지우기</button>' : '') }], ['등록', M.fmt(x.at)], ...(x.done ? [['완료', `${M.fmt(x.done)}, ${x.by === 'dash' ? '대시보드' : '슬랙'}에서`]] : [])];
    acts = `<button class="btn${x.done ? '' : ' main'}" data-todo="${e(x.id)}" data-on="${x.done ? '' : 1}">${x.done ? '되돌리기' : '완료'}</button>` + x.links.map(q => `<a class="btn" href="${e(q.url)}" target="_blank" rel="noopener">${e(q.text || '링크 열기')}</a>`).join('') + `<a class="btn" href="${SLACK}" target="_blank" rel="noopener">슬랙에서 열기</a>`; }
  else return;
  if (done.has(id)) fin = false;
  $('#dlg').innerHTML = `<header><h2 id="dt">${e(t)}</h2><button class="btn" data-close>닫기</button></header>${b ? `<blockquote>${e(b)}</blockquote>` : ''}${later ? '<div id="qtext"><p class="sub">본문을 불러오는 중</p></div>' : ''}<dl>${rows.map(([a, c]) => `<dt>${a}</dt><dd>${c?.html ?? e(c)}</dd>`).join('')}</dl><div class="acts">${fin ? `<button class="btn main" data-done="${e(id)}">처리함</button>` : ''}${acts}</div><p class="sub">${foot ? foot : LIVE && k === 'q' ? '답변 상태는 카페24와 동기화됩니다. 제목과 본문은 카페24 관리자에서 확인해 주세요.' : e(to) + '에서 처리한 뒤 여기서 "처리함"을 누르면 목록에서 사라집니다.'}</p>`;
  if (!$('#dlg').open) $('#dlg').showModal();
  later?.();
}
// 문의와 답변 본문은 목록과 따로, 항목을 열 때 한 건만 불러옵니다. 화면 밖에 저장하지 않습니다.
async function texts(q) {
  let x = null, bad = '';
  try { if (LIVE) { const { data, error } = await sb.from('channel_texts').select('body, answer, body_len, answer_len').eq('channel', q.channel).eq('kind', q.kind).eq('ext_key', q.key).maybeSingle(); if (error) throw error; x = data; } else x = TX[q.key] || null; }
  catch (err) { bad = '본문을 불러오지 못했습니다: ' + (err.message || err); }
  const box = $('#qtext'); if (!box || !$('#dlg').open) return;
  const part = (l, v, n) => `<p class="sub">${l}</p><blockquote style="white-space:pre-wrap">${e(v)}</blockquote>${n > v.length ? `<p class="hot">잘림: 원문 ${n.toLocaleString('ko-KR')}자 중 앞 ${v.length.toLocaleString('ko-KR')}자만 저장돼 있습니다. 전체는 ${q.to}에서 확인해 주세요.</p>` : ''}`;
  box.innerHTML = bad ? `<p class="hot">${e(bad)}</p>` : !x || (!x.body && !x.answer) ? `<p class="sub">저장된 본문이 없습니다. 본문 없이 받은 글입니다. ${q.to}에서 확인해 주세요.</p>`
    : (x.body ? part('문의', x.body, x.body_len) : '') + (x.answer ? part('답변', x.answer, x.answer_len) : q.status === 'answered' ? '<p class="sub">답변 본문은 받지 않았습니다.</p>' : '');
}
let timer;
function toast(t, undo) { const x = $('#toast'); x.innerHTML = `<span>${e(t)}</span>${undo ? `<button data-undo="${e(undo)}">되돌리기</button>` : ''}`; x.hidden = false; clearTimeout(timer); timer = setTimeout(() => x.hidden = true, 7000); }
const fail = err => toast('문제가 생겼습니다: ' + (err?.message || err));
async function reload(keep) { try { await load(); draw(keep); } catch (err) { fail(err); } }
async function fnErr(error) { try { const j = await error.context.json(); return j.error || error.message; } catch { return error.message; } }
async function readFile(f) {
  if (/\.csv$/i.test(f.name)) return (await f.text()).split(/\r?\n/).map(l => l.split(','));
  if (!window.XLSX) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'; s.onload = ok; s.onerror = () => no(new Error('엑셀을 읽는 도구를 불러오지 못했습니다. 표를 복사해 붙여 넣어 주세요.')); document.head.append(s); });
  const wb = XLSX.read(await f.arrayBuffer()); return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
}

// ---- 누르는 것
document.addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (ev.target === $('#dlg')) return $('#dlg').close(); if (!b) return; const d = b.dataset;
  try {
    if (d.done) { await mark(d.done, true); $('#dlg').close(); draw(1); toast('처리한 것으로 표시했습니다.', d.done); }
    else if (d.undo) { await mark(d.undo, false); $('#toast').hidden = true; draw(1); }
    else if (d.open) detail(d.open);
    else if (d.to) { F[d.to] = d.v; location.hash = d.to; }
    else if (d.f) { F[d.f] = d.f === 'sales' ? +d.v : d.v; draw(1); }
    else if ('close' in d) $('#dlg').close();
    else if ('re' in d) { await reload(1); toast(LIVE ? '새로 불러왔습니다.' : '예시 데이터라 바뀌는 내용이 없습니다.'); }
    else if (d.day) $('#day').textContent = d.day;
    else if ('out' in d) { await sb.auth.signOut(); location.reload(); }
    else if ('c24' in d) { const { data, error } = await sb.functions.invoke('cafe24-auth', { method: 'POST', body: {} }); if (error) throw new Error(await fnErr(error)); location.href = data.url; }
    else if ('sync' in d) {
      b.disabled = true; b.textContent = '수집 중';
      try {
        const { data, error } = await sb.functions.invoke('cafe24-sync', { method: 'POST', body: {} });
        if (error) {
          // 실패 기록도 즉시 읽는다. 대시보드 세션 자체의 401은 카페24 로그인 실패가 아니다.
          const reason = await fnErr(error);
          await reload(1);
          if (error.context?.status === 409 && !M.syncAlert(info)) {
            info = { ...info, last_ok: false, last_run: new Date().toISOString(), last_message: reason };
            draw(1);
          }
          toast(M.syncAlert(info)?.title || '수집 요청에 실패했습니다. 설정에서 상태를 확인해 주세요.');
          return;
        }
        await reload(1);
        toast(`주문 ${data.orders}건${data.inquiries != null ? `, 최근 ${QDAYS}일 상품 문의 ${data.inquiries}건` : ''}을 수집했습니다.`);
      } finally { b.disabled = false; b.textContent = '지금 수집'; }
    }
    else if ('cfeed' in d) { let p; try { p = JSON.parse($('#cfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_channels', { p }); if (error) throw error;
      const RT = { replaced: '반영', kept: '기존 목록 유지', rejected: '받지 않음', skipped: '건너뜀' }, KT = { inquiry: '문의', delay: '발송지연', pending: '미발송 주문', claims: '취소·반품' };
      const txt = data.sections.map(x => `${FD.CH[x.channel][1]} ${KT[x.kind]}: ${RT[x.result]}${x.count != null ? ' ' + x.count + '건' : ''}${x.message ? ' (' + ({ reauth: '재인증 필요로 보고됨', error: '읽기 실패로 보고됨', partial: '끝까지 읽지 못했다고 보고됨' }[x.message] || x.message) + ')' : ''}`).join(' / ');
      await reload(1); $('#cres').textContent = txt; toast(data.sections.every(x => x.result === 'replaced') ? '수집 결과를 반영했습니다.' : '일부는 반영하지 않았습니다. 아래 결과를 확인해 주세요.'); }
    else if ('gfeed' in d) { let p; try { p = JSON.parse($('#gfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_gtk', { p }); if (error) throw error;
      await reload(1); $('#gres').textContent = data.result === 'ok' ? `GTK 파운드마레 ${data.items}줄 저장, 오는 중 ${m.G.filter(g => g.gtk).length}건, 새로 입고 확인 ${data.received}건${data.gone ? `, 목록에서 사라진 ${data.gone}건` : ''}` : 'GTK 수집 실패로 기록했습니다.'; }
    else if (d.todo) { const on = !!d.on; b.disabled = true; await setTodo(d.todo, 'todo_mark', { p_done: on }, markDone(on), on ? '완료했습니다. 슬랙에는 다음 수집 때 반영됩니다.' : '다시 할 일로 옮겼습니다.'); }
    else if (d.nodue) await setTodo(d.nodue, 'todo_due', { p_due: null }, () => ({ due_on: null, due_set: true }), '마감일을 지웠습니다.');
    else if ('tfeed' in d) { let p; try { p = JSON.parse($('#tfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_todos', { p }); if (error) throw error;
      await reload(1); $('#tres').textContent = data.result === 'ok' ? `할 일 ${data.items}건 저장, 슬랙에서 완료됨 ${data.done}건, 슬랙 반영 대기 ${data.waiting}건` : '할 일 수집 실패로 기록했습니다.'; }
    else if (d.gact) { const { error } = await sb.rpc('gtk_mark', { p_it: d.it, p_act: d.gact }); if (error) throw error; await reload(1);
      toast({ received: '입고 완료로 옮겼습니다. 재고 수량은 다음 동기화 때 반영됩니다.', undo: '오는 중으로 되돌렸습니다.', exclude: '계산에서 뺐습니다.' }[d.gact]);
      if (d.gact === 'exclude') { const x = $('#toast'), b2 = document.createElement('button'); b2.dataset.gact = 'undo'; b2.dataset.it = d.it; b2.textContent = '되돌리기'; x.append(b2); } }
    else if ('ssave' in d) { const rows = M.stockRows(pend.rows, pend.head, pend.cols); const { error } = await sb.rpc('replace_stock', { rows }); if (error) throw error; pend = null; await reload(1); toast(`${rows.length}개 상품의 재고를 저장했습니다.`); }
    else if ('scancel' in d) { pend = null; draw(1); }
    else if (d.next) { const s = +d.step; const { error } = s < 4 ? await sb.from('incoming').update({ step: s + 1 }).eq('id', d.next) : await sb.from('incoming').delete().eq('id', d.next); if (error) throw error; await reload(1); toast(s < 4 ? '다음 단계로 옮겼습니다.' : '입고 완료로 지웠습니다. 재고 파일도 새로 올려 주세요.'); }
  } catch (err) { fail(err); b.disabled = false; }
});
document.addEventListener('mouseover', ev => { const b = ev.target.closest('[data-day]'); if (b && $('#day')) $('#day').textContent = b.dataset.day; });
// 다시 그린 뒤에도 고르던 칸에 초점을 남깁니다.
const back = (k, id) => [...($('#dlg').open ? $('#dlg') : document).querySelectorAll(`[data-${k}]`)].find(x => x.dataset[k] === id)?.focus({ preventScroll: true });
for (const n of ['pointerdown', 'keydown']) document.addEventListener(n, () => touched = Date.now(), true);
document.addEventListener('click', ev => { if (ev.target.dataset?.due) ev.target.showPicker?.(); });
// 마감일 칸은 글자만 보이므로 키보드로는 Enter나 스페이스로 달력을 엽니다.
document.addEventListener('keydown', ev => { if (!ev.target.dataset?.due || ['Tab', 'Escape', 'Shift'].includes(ev.key)) return; ev.preventDefault(); if (['Enter', ' ', 'ArrowDown'].includes(ev.key)) ev.target.showPicker?.(); });
document.addEventListener('change', async ev => { const t = ev.target;
  try {
    if (t.id === 'cover') { cover = +t.value; draw(1); $('#cover').focus(); }
    else if (t.id === 'sfile' && t.files[0]) gotRows(await readFile(t.files[0]));
    else if (t.dataset.sts) { const id = t.dataset.sts, v = t.value; t.disabled = true;
      await setTodo(id, 'todo_status', { p_status: v }, r => v === 'done' ? markDone(true)(r) : { status: v, ...(r.done_at ? markDone(false)(r) : {}) }, v === 'done' ? '완료했습니다. 슬랙에는 다음 수집 때 반영됩니다.' : `${TST[v]}${v === 'doing' ? '으로' : '로'} 바꿨습니다.`); back('sts', id); }
    else if (t.dataset.due) { const id = t.dataset.due, v = t.value || null; if (v && !/^20[2-9]\d-/.test(v)) return;
      await setTodo(id, 'todo_due', { p_due: v }, () => ({ due_on: v, due_set: true }), v ? `마감일을 ${etaT(v)}로 정했습니다.` : '마감일을 지웠습니다.'); back('due', id); }
    else if (t.dataset.col) { pend.cols[t.dataset.col] = +t.value; $('#sprev').innerHTML = preview(); }
  } catch (err) { fail(err); } });
document.addEventListener('input', ev => { const t = ev.target;
  if (t.id === 'find') { find = t.value; draw(1); const f = $('#find'); f.focus(); f.setSelectionRange(find.length, find.length); }
  else if (t.id === 'spaste' && t.value.trim()) gotRows(t.value.split(/\r?\n/).map(l => l.split('\t'))); });
document.addEventListener('submit', async ev => { ev.preventDefault();
  try {
    if (ev.target.id === 'inc') { const name = $('#inc-name').value.trim(), p = Object.values(m.P).find(x => x.name === name);
      const { error } = await sb.from('incoming').insert({ code: p?.code || null, name, qty: +$('#inc-qty').value, eta: $('#inc-eta').value || null, note: $('#inc-note').value.trim() }); if (error) throw error; await reload(1); toast('입고 예정을 추가했습니다.'); }
    else if (ev.target.id === 'lform') { $('#lmsg').textContent = '확인 중'; const { error } = await sb.auth.signInWithPassword({ email: $('#lemail').value.trim(), password: $('#lpass').value }); if (error) $('#lmsg').textContent = '이메일이나 비밀번호가 맞지 않습니다.'; }
  } catch (err) { fail(err); } });
addEventListener('hashchange', () => { find = ''; if (m) draw(); });
addEventListener('resize', () => { fit(); trim(); }); fit();

// ---- 시작
async function start() {
  if (!LIVE) { await load(); return draw(); }
  if (!window.supabase) { $('#login').hidden = false; $('#lmsg').textContent = '서버 연결 도구를 불러오지 못했습니다. 새로고침해 주세요.'; return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const enter = async s => {
    user = s?.user || null;
    if (!user) { lastSuccess = savedAt = m = null; connectError = ''; $('#app').hidden = true; $('#login').hidden = false; return; }
    try {
      await load();
      const h = new URLSearchParams(location.search).get('cafe24');
      if (h) {
        history.replaceState(null, '', location.pathname + '#setup');
        if (h === 'ok') toast('카페24를 연결했습니다. "지금 수집"을 눌러 주세요.');
        else connectError = M.cafe24Issue(h) === 'scope' ? '카페24가 요청한 앱 권한을 거부했습니다.' : '카페24 연결에 실패했습니다.';
      }
      draw();
    }
    catch (err) { $('#app').hidden = true; $('#login').hidden = false; const no = /permission|denied|JWT/i.test(err.message || ''); if (no) sb.auth.signOut().catch(() => {}); $('#lmsg').textContent = no ? '이 계정은 볼 수 있는 권한이 없습니다. (' + (err.message || '') + ')' : '불러오지 못했습니다: ' + (err.message || err); }
  };
  let last; sb.auth.onAuthStateChange((_, s) => { const id = s?.user?.id || ''; if (id !== last) { last = id; setTimeout(() => enter(s), 0); } });
  // 입력 중에는 본문을 바꾸지 않고 실패 상태만 확인한다. 복구 표시는 데이터를 다시 읽은 후 해제한다.
  // 고르는 칸은 초점만 남아 있을 수 있어 1분 동안 손대지 않았으면 새로 읽습니다.
  const busy = () => { const a = document.activeElement; return !!a?.matches('input,textarea,select') && !(a.matches('select,[data-due]') && Date.now() - touched > 6e4); };
  async function refresh() {
    if (!user || document.hidden || !m) return;
    if (!$('#dlg').open && !pend && !busy()) return reload(1);
    const { data, error } = await sb.rpc('dashboard_status');
    const next = Array.isArray(data) ? data[0] : data;
    if (!error && next && M.syncAlert(next) && user) {
      info = next; showSyncAlert(); fit(); trim();
    }
  }
  setInterval(refresh, 5 * 6e4);
  document.addEventListener('visibilitychange', () => {
    if (m && Date.now() - m.now >= 5 * 6e4) refresh();
  });
}
start();
}
