{
const M = window.DashModel, CFG = window.DASH_CONFIG || {}, LIVE = !!(CFG.supabaseUrl && CFG.supabaseKey);
const LEAD = 21;            // 주문 후 도착까지 걸리는 날 수 (3주)
let cover = 30;             // 확보해 둘 재고 기간 (1달)
const $ = s => document.querySelector(s);
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => Math.round(n || 0).toLocaleString('ko-KR');
const won1 = n => (+n).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
let sb = null, user = null, m = null, Q = [], FD = M.feed([], [], new Date()), T = [], TR = [], TS = null, DU = [], DK = [], DE = false, touched = 0, shown = 50, info = {}, qi = {}, pend = null, find = '', TX = {};
const done = new Set();
const F = { orders: '전체', claims: '전체', ask: '전체', ch: '전체', todo: '전체', stock: '전체', sales: 14, ads: 7 };
const V = { today: '오늘', sales: '매출', ads: '광고', money: '자금', loan: '대출금', deposit: '입금확인', ask: '고객문의', orders: '주문·배송', claims: '취소, 반품, 교환', stock: '재고', china: '중국 구매', todo: '할 일', setup: '설정' };
const CS = ['접수', '수거 중', '검수', '환불'], GS = ['신청', '구매 완료', '중국 창고 입고', '출고·통관', '국내 배송'], GK = ['신청', '중국 내 배송', '중국 창고 검수', '한국으로 출고', '한국 입고'];
const cur = () => V[location.hash.slice(1)] ? location.hash.slice(1) : 'today';
const live = (a, f) => a.filter(x => !done.has(f(x)));
const nm = p => m.P[p].name;
const num = v => v == null ? '<span class="sub">-</span>' : v;
const etaT = d => d ? `${+d.slice(5, 7)}.${+d.slice(8)} (${'일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()]})` : '미정';
// 중국 구매: 직접 적은 건(GS)과 GTK에서 읽어 온 건(GK, 도착일은 추정 구간)을 같이 보여 줍니다.
let GT = null;   // GTK 마지막 수집 상태
let DS = null;   // 통장 입금(페이액션 실패 건) 마지막 수집 상태
let FN = null, AD = null;   // 자금, 메타 광고. 읽지 못하면 null이고 금액을 쓰지 않습니다
let MM = null, LN = null, LP = [], CO = null, memoT = '';   // 메모, 대출금, 갚은 내역, 법인 정보. 읽지 못하면 null
const setLoan = (rows, pays) => { LN = rows && M.loans(rows, m.now); LP = pays || []; };
const setFin = rows => { FN = rows && M.funds(rows, m.now); AD = rows && M.ads(rows.find(r => r.source === 'meta'), FN.shinhan.list[0], m.now); };
const depBad = () => !DS?.last_ok_at ? '통장 입금 내역을 아직 받지 못함' : !DS.ok ? `통장 입금 수집 실패: ${DS.message || '사유 없음'} (${M.fmt(DS.last_ok_at)} 내용)` : Date.now() - Date.parse(DS.last_ok_at) > 20 * 36e5 ? `통장 입금 내역이 ${M.fmt(DS.last_ok_at)} 이후 갱신되지 않음` : '';
const dS = d => `${+d.slice(5, 7)}.${+d.slice(8)}`;
const etaG = g => !g.eta ? '미정' : g.eta1 && g.eta1 !== g.eta ? `${dS(g.eta1)}~${dS(g.eta)}` : etaT(g.eta);
const gSt = g => g.unpaid ? '결제 대기' : g.paid && !g.step ? '결제 완료' : (g.gtk ? GK : GS)[g.step], gBar = g => steps(g.gtk ? GK : GS, g.step);
const gQ = g => g.gtk ? `${g.sure ? '양품' : '예상 양품'} ${g.q}개` : `${g.q}개`;
const gWarn = g => !g.gtk ? '' : g.late ? (g.step === 3 ? '출고됐지만 입고 미확인' : `예상(${dS(g.due)})보다 늦음`) : g.lost ? 'GTK 목록에서 사라짐' : m.P[g.p].stock == null ? '재고 연결 필요' : '';
const runT = p => { const r = m.runout(p); if (!r) return ''; if (!r.gap || !r.gap[1]) return ''; return r.gap[0] === r.gap[1] ? `도착 전 약 ${r.gap[1]}일 품절` : `도착 전 ${r.gap[0]}~${r.gap[1]}일 품절`; };
const outT = p => { const r = m.runout(p); return !r ? num(null) : (m.left(p) <= 0 ? '<span class="hot">품절</span>' : r.n < 1 ? '<span class="hot">오늘</span>' : dS(r.day)) + (runT(p) ? `<small class="hot">${runT(p)}</small>` : ''); };
const gtkBad = () => GT && !GT.ok ? `GTK 수집 실패: ${GT.message || '사유 없음'}${GT.last_ok_at ? ` (${M.fmt(GT.last_ok_at)} 내용)` : ''}` : GT && Date.now() - Date.parse(GT.last_ok_at) > 3 * 864e5 ? `GTK 내역이 ${M.fmt(GT.last_ok_at)} 이후 갱신되지 않았습니다` : '';
const QSRC = '카페24 Q&A', QDAYS = 30;
const qOpen = () => LIVE ? Q.filter(q => q.status === 'N').reverse() : live(Q, q => q.id);
const qNote = () => !LIVE || qi.connected ? '' : qi.last_ok_at
  ? `최신 문의를 확인할 수 없습니다. 마지막 수집 ${M.fmt(qi.last_ok_at)} 기준입니다.`
  : '카페24 상품 Q&A 수집 상태를 확인할 수 없습니다.';
const qSub = q => q.kind ? `${q.kind}문의${q.who ? ', ' + q.who : ''}` : [q.product && '상품 #' + q.product, M.fmt(q.at)].filter(Boolean).join(' · ');
function qPage() {
  const title = top_('고객문의', '카페24 상품 Q&A, 최근 ' + QDAYS + '일' + (qi.connected && qi.last_ok_at ? ', ' + M.fmt(qi.last_ok_at) + ' 수집' : ''));
  const note = qNote() ? '<p class="note">' + e(qNote()) + '</p>' : '';
  if (!qi.connected && !Q.length) return title + note;
  const filters = [['전체', Q.length], ...Object.values(M.replyLabels).map(label => [label, Q.filter(q => q.label === label).length])];
  const items = Q.filter(q => F.ask === '전체' || F.ask === q.label);
  const empty = !Q.length ? '최근 30일 동안 등록된 상품 문의가 없습니다.' : '이 상태에 해당하는 문의가 없습니다.';
  return title + note + '<div class="head q-tabs">' + tabs('ask', filters) + '</div>' +
    table(['상태', '문의', '상품 번호', '#작성'], items.map(q => [
      `<span class="q-status q-${q.status}">${q.label}</span>`, open_(q.id, '#' + q.no) + (q.secret ? ' <span class="sub">비공개</span>' : ''),
      q.product ? '#' + e(q.product) : '-', M.fmt(q.at)
    ]), empty) + '<p class="sub note">제목과 본문은 카페24 관리자에서 확인해 주세요.</p>';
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
  if (!LIVE) { const s = window.DASH_SAMPLE(new Date()); m = M.build(s.raw); m.X = M.deposits(s.deposits, m.D, m.now); DS = { ok: true, last_ok_at: m.now.toISOString() }; GT = s.gtkState || null; FD = M.feed(s.feed.items, s.feed.states, m.now); TX = s.feed.texts; TR = s.todos; DU = s.extra.duties; setT(); TS = { ok: true, last_ok_at: m.now.toISOString() }; setFin(s.finance); MM = MM || s.extra.memos; setLoan(s.extra.loans, s.extra.pays); CO = s.extra.corps; return; }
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
  // 주문과 자동으로 맞춰지지 않은 통장 입금. 읽지 못하면 0건이 아니라 확인 불가로 둡니다.
  m.X = [];
  try { const [rows, ds] = await Promise.all([all(() => sb.from('deposits').select('*').order('id')), one(sb.from('deposit_state').select('*'))]); m.X = M.deposits(rows, m.D, m.now); DS = ds[0] || null; } catch { DS = null; }
  try { setFin(await one(sb.from('finance').select('*'))); } catch { setFin(null); }
  try { MM = await one(sb.from('memos').select('*').order('created_at', { ascending: false }).order('id', { ascending: false })); } catch { MM = null; }
  try { const [rows, pays] = await Promise.all([one(sb.from('loans').select('*')), one(sb.from('loan_pays').select('*').order('paid_on', { ascending: false }))]); setLoan(rows, pays); } catch { setLoan(null); }
  try { CO = await one(sb.from('corps').select('*').order('sort')); } catch { CO = null; }
  try { [DU, DK] = await Promise.all([one(sb.from('duties').select('*')), one(sb.from('duty_marks').select('*').eq('ym', M.dayKey(m.now).slice(0, 7)))]); DE = false; } catch { DU = []; DK = []; DE = true; }
  // 슬랙 할 일. 끝난 것은 최근 2주만 읽습니다. 읽지 못하면 0건이 아니라 확인 불가로 둡니다.
  try { const [rows, ts] = await Promise.all([all(() => sb.from('todos').select('*').or('done_at.is.null,done_at.gte.' + new Date(Date.now() - 14 * 864e5).toISOString()).order('id')), one(sb.from('todo_state').select('*'))]); TR = rows; setT(); TS = ts[0] || null; }
  catch { TR = []; setT(); TS = { ok: false, message: '할 일을 불러오지 못함' }; }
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
const coverSel = short => `<label class="cover sub" title="추가주문 = 확보 기간과 도착 3주 동안 팔릴 양 - 남은 재고 - 오는 중"><select id="cover" aria-label="확보 기간">${[14, 21, 30, 45].map(n => `<option value="${n}"${n === cover ? ' selected' : ''}>${n}일분</option>`).join('')}</select> ${short ? '확보 기준' : '확보 기준으로 계산'}</label>`;
// 할 일: 슬랙이 원본. 여기서 누른 완료와 되돌리기는 다음 수집 때 슬랙에도 반영됩니다.
const SLACK = 'https://app.slack.com/client/T0C6T6JKU77/to-dos';
// 매달 업무는 슬랙과 따로 두고, 해당 기간에만 맨 위에 붙입니다.
const setT = () => { T = [...M.duties(DU, DK, m.now), ...M.todos(TR, m.now)]; };
const todoL = () => T.filter(x => !x.done), todoOld = () => TS?.ok && Date.now() - Date.parse(TS.last_ok_at) > 90 * 6e4;
const TST = { wait: '대기', doing: '진행중', hold: '보류', done: '완료' };
const todoWhen = x => !x.due ? '마감일 지정' : x.st === 'done' || x.due > M.dayKey(m.now) ? etaT(x.due) : x.due === M.dayKey(m.now) ? '오늘' : `${dS(x.due)} 지남`;
const todoScope = () => DE ? '<small class="scope hot">매달 업무를 불러오지 못함</small>' : TS && !TS.ok ? `<small class="scope hot" title="${e(TS.message || '')}">수집 실패${TS.last_ok_at ? `, ${M.fmt(TS.last_ok_at)} 내용` : ''}</small>` : todoOld() ? `<small class="scope">${M.dayKey(TS.last_ok_at) === M.dayKey(m.now) ? M.fmt(TS.last_ok_at).split(' ')[1] : M.fmt(TS.last_ok_at)} 기준</small>` : '';
// 마감일은 글자를 누르면 달력이 열리고, 상태는 바로 고릅니다. 둘 다 고르는 즉시 저장합니다.
const CAL = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2.5 4.5a1.5 1.5 0 011.5-1.5h8a1.5 1.5 0 011.5 1.5v7a1.5 1.5 0 01-1.5 1.5H4a1.5 1.5 0 01-1.5-1.5zM2.5 6.5h11M5.5 1.8v2.4M10.5 1.8v2.4"/></svg>';
const dueBox = (x, full) => x.duty ? `<span class="due fix${x.hot ? ' hot' : ''}" title="${e(x.when)}">${x.left}</span>` : `<span class="due ${x.hot ? 'hot' : x.due ? '' : 'sub'}"><span>${x.due || full ? todoWhen(x) : CAL}</span><input type="date" data-due="${e(x.id)}" value="${x.due || ''}" aria-label="${e(x.title)} 마감일" title="${x.due ? '마감일 바꾸기' : '마감일 정하기'}"></span>`;
const stSel = x => `<select class="sts s-${x.st}" data-sts="${e(x.id)}" aria-label="${e(x.title)} 상태">${Object.entries(TST).filter(([k]) => !x.duty || k === 'wait' || k === 'done').map(([k, v]) => `<option value="${k}"${k === x.st ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
// 저장이 끝난 줄만 화면에 반영합니다. 실패하면 원래 값으로 다시 그립니다.
async function setTodo(id, fn, args, patch, msg) {
  const dt = T.find(y => y.id === id && y.duty); if (dt) return setDuty(dt, args.p_done ?? args.p_status === 'done');
  const r = TR.find(y => y.id === id), dlg = $('#dlg'); if (!r) return;
  try { if (LIVE) { const { error } = await sb.rpc(fn, { p_id: id, ...args }); if (error) throw error; } }
  catch (err) { draw(1); if (dlg.open) detail('t' + id); throw err; }
  Object.assign(r, patch(r)); setT();
  if (dlg.open && r.done_at) dlg.close();
  draw(1); if (dlg.open) detail('t' + id);
  toast(msg);
  if (r.done_at && 'done_at' in patch(r)) { const b = document.createElement('button'); b.dataset.todo = id; b.dataset.on = ''; b.textContent = '되돌리기'; $('#toast').append(b); }
}
async function setDuty(x, on) {
  const key = { duty_id: x.duty, ym: x.ym }; let mk = { ...key, done_at: new Date().toISOString() };
  try { if (LIVE) { const { data, error } = on ? await sb.from('duty_marks').upsert(key, { onConflict: 'duty_id,ym', ignoreDuplicates: true }).select() : await sb.from('duty_marks').delete().match(key).select(); if (error) throw error; if (on && data[0]) mk = data[0]; } }
  catch (err) { draw(1); throw err; }
  DK = DK.filter(k => !(k.duty_id === x.duty && k.ym === x.ym)); if (on) DK.push(mk);
  setT(); if ($('#dlg').open) $('#dlg').close(); draw(1);
  toast(on ? '완료했습니다. 다음 달에 다시 뜹니다.' : '다시 할 일로 옮겼습니다.');
  if (on) { const b = document.createElement('button'); b.dataset.todo = x.id; b.dataset.on = ''; b.textContent = '되돌리기'; $('#toast').append(b); }
}
const markDone = on => r => on ? { done_at: new Date().toISOString(), done_by: 'dash', want: 'done' } : { done_at: null, done_by: null, want: 'open' };
// 최근 7일 판매가 많은 순. 판매가 없는 상품은 숨기고(all이면 포함), 재고 화면에서 검색하면 나온다.
const prods = all => Object.keys(m.P).filter(p => all || m.P[p].week > 0).sort((a, b) => m.P[b].week - m.P[a].week || (m.left(a) ?? 1e9) - (m.left(b) ?? 1e9));
const lateRows = () => live(m.O.filter(o => o.late), o => 'o' + o.id);
const depRows = () => live(m.X, d => 'd' + d.id), claimRows = () => live(m.C, c => 'c' + c.id);
const askRows = () => live(FD.rows.filter(r => r.here && r.kind === 'inquiry' && r.status === 'waiting'), r => r.id), chLate = () => live(FD.rows.filter(r => r.here && r.kind === 'delay'), r => r.id);
const pendRows = () => FD.rows.filter(r => r.here && r.kind === 'pending').sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : 0), soonRows = () => live(pendRows().filter(FD.soon), r => r.id);
const fRows = k => k === 'inquiry' ? askRows() : k === 'delay' ? chLate() : k === 'pending' ? pendRows() : [];
const fN = s => fRows(s.kind).filter(r => r.channel === s.channel).length;
const fName = r => r.product || r.title || r.cat || '제목 없음';
// 구매금액 / 입금액
const payT = d => `${d.amt == null ? '-' : won(d.amt)} / ${won(d.got)}`;
const whyT = d => d.kind === 'name' ? `이름이 다름, 입금자 ${d.by}` : d.why;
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
const fState = k => `<div class="fnote">${FD.of(k).map(s => `<p><strong>${s.ch}</strong> <span${FD.bad(s) && s.state !== 'stale' ? ' class="hot"' : ''}>${e(FD.label(s, fN(s)))}</span>${s.at ? `, ${s.rf ? `${dS(s.rf)}~${dS(s.rt)} 조회, ` : ''}${M.fmt(s.at)} 확인${s.msg ? ', ' + e(s.msg) : ''}` : '. 아직 받은 적이 없습니다. 0건이라는 뜻이 아닙니다.'}</p>`).join('')}</div>`;
const badge = { deposit: () => depRows().length, ...Object.fromEntries(['ask', 'orders', 'claims'].map(k => [k, () => actSum(actRows().find(x => x[0] === k)[2])])),
  stock: () => prods().filter(p => m.urgent(p, cover, LEAD)).length, todo: () => todoL().length };
const ACT = ['deposit', 'ask', 'orders', 'claims', 'stock'];   // 바로 확인할 일. 메뉴에서 건수를 빨갛게 표시

// 수집 범위나 한계처럼 가끔만 필요한 설명은 접어 둡니다.
const why = (t, html) => `<details class="why"><summary>${t}</summary><div>${html}</div></details>`;
function chAsk(sub) { const l = askRows().filter(q => F.ch === '전체' || q.ch === F.ch), inq = FD.rows.filter(r => r.kind === 'inquiry' && (F.ch === '전체' || r.ch === F.ch)), ans = inq.filter(r => r.here && r.status === 'answered').reverse(), gone = inq.filter(r => !r.here).reverse();
  const row = (q, right, btn = '') => `<div class="row"><span class="sub kind">${e(q.cat)}</span><button class="open" data-open="${q.id}"><strong>${tag(q.ch)}${e(fName(q))}</strong><small>${e([q.product && q.title, M.fmt(q.at)].filter(Boolean).join(', '))}</small></button>${right}${btn}</div>`;
  const aR = FD.of('inquiry').filter(s => s.af).map(s => `${s.ch} ${etaT(s.af)}부터 ${etaT(s.at2)}`).join(', ');
  return (sub ? `<section><div class="head"><h2>네이버 · 카카오 <small>답변 전 문의, 최근 약 2주</small></h2>` : top_('고객문의', '네이버 · 카카오의 답변 전 문의, 최근 약 2주') + '<section><div class="head">') +
  tabs('ch', [['전체', fTotal('inquiry')], ...FD.of('inquiry').map(s => [s.ch, s.okAt ? fN(s) : null])]) + '</div>' +
  (l.length ? `<div class="box">${l.map(q => row(q, `<span class="age ${m.now - new Date(q.at) > 864e5 ? 'hot' : 'sub'}">${M.age(q.at, m.now)}</span>`, `<button class="btn" data-done="${q.id}">처리함</button>`)).join('')}</div>`
    : `<p class="empty">${FD.of('inquiry').filter(s => F.ch === '전체' || s.ch === F.ch).some(s => s.okAt) ? '답변할 문의가 없습니다.' : '연결되지 않아 건수를 알 수 없습니다.'}</p>`) + fState('inquiry') +
  (ans.length ? why(`답변 완료 ${ans.length}건`, `<div class="box">${ans.map(q => row(q, `<span class="age sub">${q.closed ? '답변 ' + M.fmt(q.closed).split(' ')[0] : ''}</span>`)).join('')}</div>`) : '') +
  (gone.length ? why(`최근 수집 목록에 없는 글 ${gone.length}건`, `<p class="sub">전에는 읽혔지만 마지막 수집에는 없던 글입니다. 답변됐거나 조회 기간을 벗어났을 수 있고, 수집이 빠뜨렸을 수도 있습니다. 위 건수에는 넣지 않았습니다.</p><div class="box">${gone.map(q => row(q, `<span class="age sub">${q.status === 'waiting' ? '답변 전이었음' : '답변 완료였음'}</span>`)).join('')}</div>`) : '') +
  why('수집 기준', `<p>약 2주보다 오래된 문의는 읽지 않습니다. 여기에 없어도 관리자 화면에는 있을 수 있습니다.</p><p>답변 완료 목록은 그 기간의 답변 전부가 아닐 수 있습니다. 접수일 기준인지 답변일 기준인지 아직 확인하지 못했습니다.${aR ? ` 실제 조회: ${aR}.` : ''}</p><p>고객 이름과 연락처는 받지 않습니다. 본문은 항목을 열 때만 불러옵니다.</p><p>${sub ? '카페24 상품 Q&A와는 따로 셉니다. 같은 고객의 글이 양쪽에 있어도 합치지 않습니다.' : '카페24 게시판 글은 들어 있지 않습니다.'}</p>`) + '</section>'; }

const man = v => v >= 1e4 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만' : won(v);
const GO = '<svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3.5 10.5l7-7M5 3.5h5.5V9"/></svg>';
// 매출 막대: 오늘은 가장 진한 색, 지난주 같은 요일은 빗금, 점선은 오늘을 뺀 하루 평균
const chart = n => { const a = m.days.slice(-n), mx = Math.max(1, ...a.map(d => d.t)), av = a.slice(0, -1).reduce((s, d) => s + d.t, 0) / Math.max(1, n - 1), pk = a.findIndex(d => d.t === mx), gap = n > 14 ? 5 : n > 7 ? 2 : 1;
  return `<div class="chart"><div class="bars">${a.map((d, i) => `<button class="${[i === n - 1 && 'now', i === n - 8 && 'wk', i === pk && 'pk', i < 2 && 'l', i > n - 3 && 'r'].filter(Boolean).join(' ')}" aria-label="${d.l} ${d.w}요일 ${won(d.t)}원"><i style="height:${(d.t / mx * 100).toFixed(1)}%"></i>${i === pk && d.t ? `<b>${man(d.t)}</b>` : ''}<em>${d.l} (${d.w}) ${won(d.t)}원</em></button>`).join('')}<span class="avg" style="bottom:calc((100% - 26px)*${(av / mx).toFixed(3)})"></span></div>
<div class="xs" aria-hidden="true">${a.map((d, i) => `<span${i === n - 1 ? ' class="on"' : ''}>${i === n - 1 ? '오늘' : (n - 1 - i) % gap ? '' : i === 0 || d.k.endsWith('-01') || i < gap ? d.l : d.k.slice(8).replace(/^0/, '')}</span>`).join('')}</div>
<p class="key"><span><i class="k-now"></i>오늘</span>${n > 7 ? '<span><i class="k-wk"></i>지난주 같은 요일</span>' : ''}<span><i class="k-av"></i>하루 평균 ${man(av)}원</span></p></div>`; };
// 재고 막대: 전체 길이 = 확보 기간 + 도착 3주 동안 팔릴 양. 검정은 남은 재고, 빗금은 오는 중, 빈 곳이 더 주문할 양, 세로선은 지금 주문하면 도착하는 때
const meter = p => { if (!m.P[p].week && !m.incq(p)) return '<span class="sub">최근 판매 없음</span>'; const w = m.P[p].week / 7, l = Math.max(0, m.left(p) ?? 0), c = m.incq(p), all = Math.max(1, Math.ceil(w * (cover + LEAD)), l + c), pc = v => (v / all * 100).toFixed(1);
  return `<span class="meter" role="img" aria-label="남은 재고 ${l}개, 오는 중 ${c}개, 필요한 재고 ${all}개"><span class="mb"><i style="width:${pc(l)}%"></i><i class="in" style="width:${pc(c)}%"></i></span>${w ? `<b style="left:${pc(w * LEAD)}%"></b>` : ''}</span>`; };
const meterKey = '<span><i class="k-ink"></i>남은 재고</span><span><i class="k-in"></i>오는 중</span><span><i class="k-no"></i>더 주문할 양</span><span><i class="k-ld"></i>지금 주문하면 도착</span>';
const leftT = p => { const l = m.left(p), w = m.P[p].week / 7; return l == null ? '재고 모름' : l < 0 ? `<span class="hot">${-l}개 부족</span>` : l === 0 ? '<span class="hot">품절</span>' : `${l}개${w ? `, ${Math.floor(l / w)}일치` : ''}`; };
const addT = p => { const v = m.more(p, cover, LEAD); return v == null ? num(v) : v ? `<span class="pill${m.urgent(p, cover, LEAD) ? ' hot' : ''}">+${v}</span>` : '<span class="sub">0</span>'; };
// 도착 일정: 가로축이 날짜, 막대가 도착 예상 기간. 검정은 한국으로 출고된 것, 흰색은 아직 중국에 있어 추정인 것
function arrivals(list, skip, one) {
  const day = k => Math.round((Date.parse(k) - Date.parse(M.dayKey(m.now))) / 864e5), span = Math.max(14, ...list.map(g => g.eta ? day(g.eta) + 2 : 0)), st = Math.ceil(span / 5), pc = v => (v / span * 100).toFixed(2);
  const lab = i => dS(M.dayKey(+m.now + i * 864e5));
  return `<div class="tl ax sub" aria-hidden="true"><span></span><span class="tk">${Array.from({ length: Math.ceil(span / st) }, (_, i) => i * st).filter(i => i / span < .9).map(i => `<em style="left:${pc(i)}%"${i ? '' : ' class="on"'}>${i ? lab(i) : '오늘'}</em>`).join('')}</span></div>` +
  list.map(g => { const a = g.eta ? Math.max(0, day(g.eta1 || g.eta)) : 0, b = g.eta ? Math.max(a, day(g.eta)) + 1 : 0, w = gWarn(g) || (skip.has(g.p) ? '' : runT(g.p));
    return `<button class="tl" data-open="${e(g.id)}" title="${e(nm(g.p))}, ${e(w || gSt(g))}"><span class="tn"><strong>${e(nm(g.p))}</strong><small>${one && gWarn(g) ? `<span class="hot">${e(gWarn(g))}</span>` : `${g.gtk && !g.sure ? '약 ' : ''}${g.q}개`}${one ? '' : `, ${w ? `<span class="hot">${e(w)}</span>` : e(gSt(g))}`}</small></span><span class="tk" style="--t:${pc(st)}%">${g.eta ? `<i class="${g.step >= 3 ? '' : 'in'}" style="${b / span > .75 ? `right:${pc(span - b)}%` : `left:min(${pc(a)}%, 100% - 96px)`};width:${pc(b - a)}%">${etaG(g)}</i>` : `<i class="no" style="left:0">${g.late ? '늦어짐' : '도착일 미정'}</i>`}</span></button>`; }).join('');
}
const badgeSt = o => `<span class="bd ${{ 입금전: 'b-wait', 배송준비: 'b-ready', 배송중: 'b-go' }[o.g] || 'b-end'}">${e(o.st)}</span>`;
// 주문 처리표와 메뉴 건수가 같이 쓰는 채널별 건수. 네이버·카카오로 결제된 카페24 주문은 해당 채널에서만 셉니다.
function actRows() {
  const own = l => l.filter(o => !['네이버', '카카오'].includes(o.ch)), ol = own(lateRows()), oc = own(claimRows()), warn = orderAlert() ? '수집 실패' : '', tip = '카페24 관리자 열기';
  return [
    ['ask', '고객문의', [...(LIVE ? [{ ch: '카페24', n: qNote() ? null : qOpen().length, warn: qNote() ? '확인 불가' : '', url: 'https://foundmare.cafe24.com/admin/php/shop1/b/board_admin_bulletin_l.php?board_no=6', tip: qNote() || '카페24 상품 Q&A 열기' }] : []), ...FD.of('inquiry').map(chCount)]],
    ['orders', '발송지연', [{ ch: '카페24', n: ol.length, warn, url: c24Ready(ol), tip }, ...FD.of('delay').map(chCount)]],
    ['claims', '취소, 반품, 교환', [{ ch: '카페24', n: oc.length, warn, url: c24Claim(oc[0]?.g), tip }, ...FD.of('claims').map(chCount)]]];
}
const actSum = l => l.reduce((s, c) => s + (c.n || 0), 0);
// ---- 자금과 광고
const FUND = {
  ibk: ['기업은행 통장', '법인마다 마지막으로 확인한 잔액입니다. 확인한 시각이 서로 다를 수 있습니다.'],
  coupang_fast: ['쿠팡 빠른인출가능금액', '셀러월렛의 빠른정산 잔액입니다. 셀러월렛 화면에 나오는 인출 가능 금액과 같은지는 아직 대조하지 못했습니다. 인출하면 바로 줄어들어, 확인한 지 3일이 지나면 홈에는 금액을 쓰지 않습니다.'],
  coupang_due: ['쿠팡 정산예정금액', '앞으로 정산일에 들어올 금액입니다. 빠른정산으로 먼저 지급된 금액은 빠져 있습니다.'],
  shinhan: ['신한카드 충전금', '메타 광고비가 결제되는 카드입니다. 신한카드 법인 홈페이지의 잔여한도를 그대로 보여 줍니다.'] };
const at_ = v => { const [d, t] = M.fmt(v).split(' '); return M.dayKey(v) === M.dayKey(m.now) ? t : dS(M.dayKey(v)); };
const won_ = v => v == null ? '<span class="sub">-</span>' : `${won(v)}<i>원</i>`;
const pay_ = () => AD?.left == null ? '' : `<span${AD.days != null && AD.days < 1 ? ' class="hot"' : ''}>결제 뒤 ${won(AD.left)}</span>`;
// 금액 옆에 붙는 짧은 설명. 모르는 금액은 왜 모르는지를 씁니다.
function fundNote(k) {
  if (!FN) return '불러오지 못함';
  const f = FN[k];
  if (f.miss.length) return f.miss.length === f.list.length ? '확인 전' : `${f.miss.map(x => x.key).join(', ')} 확인 전`;
  if (f.show == null) return `${at_(f.at)} 이후 확인 전`;
  const t = `${at_(f.at)} 기준`;
  return f.old || f.fail.length ? `<span class="hot">${t}</span>` : t;
}
const bar_ = (v, all) => `<span class="pb"><i style="width:${v == null || !all ? 0 : Math.min(100, v / all * 100).toFixed(1)}%"></i></span>`;
const n2 = v => v == null ? '<span class="sub">-</span>' : v.toFixed(2);
const poas_ = v => v != null && v < 1 ? `<span class="hot">${v.toFixed(2)}</span>` : n2(v);
const adWhen = () => !AD ? '' : `${AD.ok ? '' : '최근 수집 실패, '}${at_(AD.at)} 기준`;
const kpi = (t, v, body = '') => `<section class="card"><small>${t}</small><p class="v">${v}</p>${body}</section>`;
// ---- 메모, 대출금, 법인 정보
const X_ = '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.500 2.500l7 7M9.500 2.500l-7 7"/></svg>';
const memoCard = () => `<section class="card pan c-memo" aria-label="메모"><h2>메모${MM?.length ? `<span class="cnt">${MM.length}</span>` : ''}</h2><form id="memo"><textarea id="memo-t" rows="1" maxlength="2000" aria-label="새 메모" placeholder="메모를 적고 Enter">${e(memoT)}</textarea><button class="btn main">추가</button></form>
<div class="list">${!MM ? '<p class="none hot">메모를 불러오지 못했습니다.</p>' : MM.map(x => `<div class="me"><p>${e(x.body)}</p><small>${dS(M.dayKey(x.created_at))}</small><button data-memodel="${x.id}" aria-label="메모 삭제: ${e(x.body.slice(0, 40))}" title="삭제">${X_}</button></div>`).join('') || '<p class="none">적어 둔 메모가 없습니다.</p>'}</div></section>`;
const loanRow = (t, l, note, cls = '') => `<a class="lr${cls}" href="#loan"><strong>${e(t)}</strong>${note ? `<small class="hot">${e(note)}</small>` : '<span></span>'}<b>${won(l.left)}</b><b>${won(l.due)}</b></a>`;
const loanCard = () => `<section class="card pan c-loan" aria-label="대출금"><h2><a href="#loan">대출금</a>${LN ? `<small class="scope">연 12%, ${dS(LN.today)}까지</small>` : ''}<a class="go" href="#loan" aria-label="대출금 자세히">${GO}</a></h2>${!LN ? '<p class="none hot">대출금을 불러오지 못했습니다.</p>' : !LN.list.length ? '<p class="none">등록된 대출금이 없습니다.</p>' :
  `<div class="lr h sub"><span></span><span></span><span>남은 원금</span><span>쌓인 이자</span></div><div class="list">${LN.list.map(l => loanRow(l.who, l, l.unsure ? '확인 필요' : '')).join('')}${loanRow('합계', LN.sum, LN.ask.left ? '확인 필요 제외' : '', ' tot')}</div>`}</section>`;
const copy_ = (v, what, wide) => v ? `<button class="cp${wide ? ' wide' : ''}" data-copy="${e(v)}" title="${e(what)} 복사">${e(v)}</button>` : '<span class="sub">확인 전</span>';
const corpT = () => !CO ? '<p class="none hot">법인 정보를 불러오지 못했습니다.</p>' : !CO.length ? '<p class="none">등록된 법인이 없습니다.</p>' : `<div class="co">${CO.map(c => `<div><strong>${e(c.name)}</strong>${[['사업자번호', c.biz_no], ['법인등록번호', c.corp_no], ['기업은행 계좌', c.account], ['이메일', c.email], ['주소', c.address, 1]].map(([t, v, w]) => `<p><small>${t}</small>${copy_(v, `${c.name} ${t}`, w)}</p>`).join('')}</div>`).join('')}</div>`;
const corpCard = () => `<section class="card pan c-corp" aria-label="법인 정보"><h2>법인 정보<small class="scope">누르면 복사</small></h2>${corpT()}</section>`;
const S = {
// 오늘: 위는 매출과 바로 처리할 일, 아래 왼쪽은 재고와 입고 계획, 오른쪽은 할 일. 요약만 두고 상세는 각 메뉴에 둡니다.
today() {
  const card = (k, t, body, { cls = '', n = '', x = '' } = {}) => `<section class="card pan c-${k}${cls}" aria-label="${t}"><h2><a href="#${k}">${t}</a>${n === '' ? '' : `<span class="cnt">${n}</span>`}${x}<a class="go" href="#${k}" aria-label="${t} 자세히">${GO}</a></h2>${body}</section>`;
  const none = t => `<p class="none">${t}</p>`;
  const d = depRows(), sold = prods(), ps = prods(true).filter(p => m.more(p, cover, LEAD) > 0), unk = sold.filter(p => m.more(p, cover, LEAD) == null).length, low = badge.stock(), tl = todoL();
  const CH = ['카페24', '네이버', '카카오'], act = actRows();
  const cells = act.flatMap(x => x[2]), miss = cells.filter(c => c.n == null || c.warn).length + unk + (!TS?.last_ok_at || TS.ok === false ? 1 : 0) + (depBad() ? 1 : 0) + (Object.keys(m.P).length ? 0 : 1);
  const old = cells.filter(c => c.old && c.at).map(c => c.at).sort()[0], since = old && (M.dayKey(old) === M.dayKey(m.now) ? M.fmt(old).split(' ')[1] : M.fmt(old));
  // 첫 줄 요약: 지금 확인할 일만 셉니다. 읽지 못한 곳이 있으면 없다고 말하지 않습니다.
  const todo = [['deposit', '입금 오류', d.length], ...act.map(([k, t, l]) => [k, t, actSum(l)]), ['stock', '지금 주문할 재고', low], ['todo', '오늘까지 할 일', tl.filter(x => x.hot).length]].filter(x => x[2]), all = todo.reduce((s, x) => s + x[2], 0);
  const dt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' }).format(m.now);
  const cell = c => !c ? '<span class="sub">-</span>' : `<a href="${e(c.url)}" target="_blank" rel="noopener" title="${e(c.tip)}"${c.n ? ' class="on"' : ''}>${c.warn && !c.n ? `<small class="hot">${c.warn}</small>` : c.n == null ? '-' : c.n}</a>`;
  const td = m.days[29], lw = m.days[22], stat = k => m.O.filter(o => o.g === k).length, pct = lw.t ? Math.round(td.t / lw.t * 100) : null;
  const few = (l, max, k, row) => l.slice(0, max).map(row).join('') + (l.length > max ? `<a class="more" href="#${k}">외 ${l.length - max}건 더 보기</a>` : '');
  const fund = k => `<button class="mr" data-open="m${k}" title="${FUND[k][0]} 자세히"><span><strong>${FUND[k][0]}</strong><small>${k === 'shinhan' && pay_() ? pay_() : fundNote(k)}</small></span><b>${won_(FN?.[k].show)}</b></button>`;
  const adBox = (t, v, all, tip) => `<div title="${tip}"><small>${t}</small><p class="v">${v == null ? '<span class="sub">-</span>' : won(v)}${all ? `<i>/ ${won(all)}</i>` : ''}</p>${bar_(v, all)}</div>`;
  const adRow = s => `<a class="ar" href="#ads" title="${e(s.full)}, 오늘 ${won(s[0].sp)}원${s.b ? ` / 예산 ${won(s.b)}원` : ''}"><strong>${e(s.n)}</strong><span>${n2(s[7].roas)}</span><span>${poas_(s[7].poas)}</span><span>${s[7].cpa == null ? '-' : won(s[7].cpa)}</span><span>${s[7].p}</span></a>`;
  const stk = p => { const hot = runT(p) && m.left(p) > 0 ? '도착 전 품절' : /class="hot"/.test(leftT(p)) ? leftT(p) : ''; return `<button class="sk" data-open="p${e(p)}" title="${e(nm(p))}, ${e(leftT(p).replace(/<[^>]+>/g, ''))}${runT(p) ? ', ' + e(runT(p)) : ''}"><span class="tn"><strong>${e(nm(p))}</strong>${hot ? `<small class="hot">${hot}</small>` : ''}</span>${meter(p)}${addT(p)}</button>`; };
  return `<header class="hi"><h1>${all ? `지금 확인할 일 ${all}건` : miss ? '확인하지 못한 항목이 있습니다' : '지금 급한 일이 없습니다'}</h1><p class="sub">${dt}</p><p class="say">${todo.map(([k, t, n]) => `<a href="#${k}">${t} <b>${n}</b></a>`).join('')}${miss ? `<span class="hot">확인 못 한 항목 ${miss}</span>` : ''}</p></header>
${d.length ? '<div class="home solo">' + card('deposit', '입금확인', `<div class="list">${few(d, 4, 'deposit', x => `<div class="dep"><button class="open" data-open="d${e(x.id)}" title="${e(x.names.map(nm).join(', '))}"><strong>${e(x.who)}</strong><span>${payT(x)}</span><small class="hot">${e(whyT(x))}</small></button>${okBtn('d' + x.id, x.who)}</div>`)}</div>`, { n: d.length, x: '<small class="scope">구매금액 / 입금액</small>' }) + '</div>' : ''}
<div class="home">
<section class="card hero c-sales" aria-label="오늘 매출"><h2><a href="#sales">오늘 매출</a><a class="go" href="#sales" aria-label="매출 자세히">${GO}</a></h2><div class="now-v"><p class="big">${won(td.t)}<i>원</i></p><p class="sub">결제 ${m.paidToday}건</p>${pct == null ? '' : `<p class="vs">지난주 ${lw.w}요일의 <b>${pct}%</b></p>`}</div>${chart(14)}</section>
${card('orders', '주문 처리', `<div class="flow">${['배송준비', '배송중'].map(k => `<a href="${e(statUrl[k]())}" target="_blank" rel="noopener" title="카페24 ${k} 주문 열기"><small>${k}</small><strong>${stat(k)}</strong></a>`).join('')}</div>
<div class="mx"><div class="mh sub"><span></span>${CH.map(c => `<span>${c}</span>`).join('')}</div>${act.map(([k, t, l]) => `<div><a class="mt" href="#${k}">${t}</a>${CH.map(c => cell(l.find(x => x.ch === c))).join('')}</div>`).join('')}</div>`, { x: since ? `<small class="scope">채널 ${since} 기준</small>` : '' })}
${memoCard()}
${card('todo', '할 일', `<div class="list">${few(tl, 12, 'todo', x => `<div class="td"><button class="open" data-open="t${e(x.id)}" title="${e(x.title)}"><strong${x.st === 'hold' ? ' class="sub"' : ''}>${e(x.short)}</strong></button>${dueBox(x)}${stSel(x)}</div>`) || none(TS?.last_ok_at ? '남은 할 일이 없습니다.' : '아직 슬랙에서 받은 적이 없습니다.')}</div>`, { n: TS?.last_ok_at ? tl.length : '', x: todoScope() })}
${card('ads', '광고', AD ? `<div class="g2">${adBox('오늘 지출', AD.spend, AD.bud, '오늘 쓴 광고비 / 하루 예산')}${adBox('결제예정', AD.due, AD.lim, '아직 청구되지 않은 광고비 / 최근 카드 결제액')}</div><div class="ar h sub"><span></span><span>ROAS</span><span>POAS*</span><span>건당비용</span><span>전환</span></div><div class="list">${few(AD.sets, 8, 'ads', adRow) || none('집행 중인 광고세트가 없습니다.')}</div>` : none(FN ? '아직 광고 자료를 받은 적이 없습니다.' : '광고 자료를 불러오지 못했습니다.'), { n: AD ? AD.sets.length : '', x: AD ? `<small class="scope${!AD.ok || AD.old ? ' hot' : ''}" title="${adWhen()}">${!AD.ok || AD.old ? adWhen() : '최근 7일, *추정'}</small>` : '' })}
${card('stock', '재고 주문', `<div class="list">${few(ps, 8, 'stock', stk) || none(!Object.keys(m.P).length ? '설정에서 재고 파일을 올려 주세요.' : unk ? `재고를 몰라 계산하지 못한 상품 ${unk}개` : '더 주문할 상품이 없습니다.')}${ps.length && unk ? none(`재고를 몰라 계산하지 못한 상품 ${unk}개`) : ''}</div>`, { x: coverSel(1) })}
${card('china', '중국에서 오는 중', `<div class="list">${m.G.length ? arrivals(m.G.slice(0, 8), new Set(ps), 1) + few(m.G.slice(8), 0, 'china', () => '') : none('입고 예정이 없습니다.')}</div>`, { n: m.G.length, x: gtkBad() ? `<small class="scope hot" title="${e(gtkBad())}">${e(gtkBad())}</small>` : '' })}
${card('money', '자금', `<div class="list">${Object.keys(FUND).map(fund).join('')}</div>`)}
${loanCard()}
${corpCard()}
</div>`; },
sales() {
  const n = F.sales, a = m.days.slice(-n), pv = m.days.slice(-2 * n, -n), t = a.reduce((s, d) => s + d.t, 0), pt = pv.length === n ? pv.reduce((s, d) => s + d.t, 0) : 0, df = pt ? Math.round((t / pt - 1) * 100) : null;
  const c = m.chans.map(x => [x, a.reduce((s, d) => s + (d.by[x] || 0), 0)]).filter(x => x[1]).sort((x, y) => y[1] - x[1]);
  const top = Object.values(m.P).filter(p => p.week).sort((x, y) => y.week - x.week).slice(0, 5), tm = Math.max(1, ...top.map(p => p.week));
  return top_('매출', '결제금액 기준, 환불 차감 전', tabs('sales', [[7, null, '7일'], [14, null, '14일'], [30, null, '30일']])) +
`<div class="card sales"><div><p class="sub">최근 ${n}일</p><p class="big">${won(t)}<i>원</i></p><p>${df == null ? '' : `<span class="pill">${df > 0 ? '+' : ''}${df}%</span> <span class="sub">직전 ${n}일 대비</span>`}</p><p class="sub">하루 평균 ${won(t / n)}원</p></div>${chart(n)}</div>
<div class="two"><section class="card"><h2>결제 경로 <small>최근 ${n}일</small></h2>${t ? `<div class="share" role="img" aria-label="${c.map(([x, v]) => `${x} ${Math.round(v / t * 100)}%`).join(', ')}">${c.map(([, v]) => `<i style="width:${v / t * 100}%"></i>`).join('')}</div>${c.map(([x, v]) => `<p class="sh"><i></i><span>${e(x)}</span><span class="sub">${won(v)}원</span><b>${Math.round(v / t * 100)}%</b></p>`).join('')}` : '<p class="none">이 기간의 매출이 없습니다.</p>'}</section>
<section class="card"><h2>많이 팔린 상품 <small>최근 7일</small></h2>${top.map(p => `<div class="hbar"><span>${e(p.name)}</span><i style="width:${p.week / tm * 100}%"></i><b>${p.week}개</b></div>`).join('') || '<p class="none">최근 7일 판매가 없습니다.</p>'}</section></div>
<section><div class="head"><h2>일별 매출</h2></div>${table(['날짜', ...m.chans.map(x => '#' + x), '#합계'], [...a].reverse().map(d => [`<strong>${d.l} (${d.w})</strong>`, ...m.chans.map(x => d.by[x] ? won(d.by[x]) : '<span class="sub">0</span>'), `<strong>${won(d.t)}</strong>`]))}</section>`; },
ads() {
  if (!AD) return top_('광고', '파운드마레 메타 광고') + `<p class="empty">${FN ? '아직 광고 자료를 받은 적이 없습니다.' : '광고 자료를 불러오지 못했습니다.'}</p>`;
  const n = F.ads, a = AD, card = FN.shinhan.list[0], sum = a.sets.reduce((t, s) => [t[0] + s[n].sp, t[1] + s[n].p, t[2] + (s[n].roas || 0) * s[n].sp], [0, 0, 0]);
  return top_('광고', `파운드마레 메타 광고, ${M.fmt(a.at)} 수집`) + (!a.ok || a.old ? `<p class="note hot">${a.ok ? `${M.fmt(a.at)} 이후 갱신되지 않았습니다.` : `최근 수집 실패: ${e(a.msg)}. ${M.fmt(a.at)} 내용입니다.`}</p>` : '') +
`<div class="k4">${kpi('오늘 지출', won_(a.spend), bar_(a.spend, a.bud) + `<small>하루 예산 ${won(a.bud)}원${a.spend == null ? '' : `의 ${Math.round(a.spend / a.bud * 100)}%`}</small>`)}
${kpi('결제예정 광고비', won_(a.due), bar_(a.due, a.lim) + `<small>${a.lim ? `최근 카드 결제액 ${won(a.lim)}원` : '아직 청구되지 않은 광고비'}</small>`)}
${kpi('신한카드 충전금', won_(card.v), `<small>${card.v == null ? '확인 전' : `<span${card.old ? ' class="hot"' : ''}>${M.fmt(card.at)} 확인</span>`}</small>`)}
${kpi('결제 뒤 남는 충전금 (예상)', won_(a.left), `<small>${a.days == null ? '카드 금액을 확인하면 계산합니다' : `${a.paid ? `확인 뒤 결제된 ${won(a.paid)}원도 뺌, ` : ''}<span${a.days < 1 ? ' class="hot"' : ''}>지금 예산으로 약 ${Math.max(0, a.days).toFixed(1)}일치</span>`}</small>`)}</div>
<section><div class="head"><h2>광고세트별 성과</h2>${tabs('ads', [[0, null, '오늘'], [1, null, '어제'], [7, null, '7일'], [14, null, '14일']])}</div>` +
  table(['광고세트', '#지출', '#하루 예산', '#ROAS', '#POAS (추정)', '#전환당 비용', '#전환수'], [...a.sets.map(s => [`<strong title="${e(s.full)}">${e(s.n)}</strong>`, won(s[n].sp), s.b ? won(s.b) : num(null), n2(s[n].roas), poas_(s[n].poas), s[n].cpa == null ? num(null) : won(s[n].cpa), s[n].p]),
    ...(a.sets.length > 1 ? [['<strong>합계</strong>', won(sum[0]), won(a.bud), `<strong>${n2(sum[0] ? sum[2] / sum[0] : null)}</strong>`, '', sum[1] ? won(sum[0] / sum[1]) : num(null), `<strong>${sum[1]}</strong>`]] : [])], '집행 중인 광고세트가 없습니다.') +
  `<p class="sub">${n ? '오늘은 뺀 기간입니다. ' : ''}전환은 광고를 누르고 7일 안에 산 것만 셉니다. 최근 며칠은 전환이 나중에 더 잡힐 수 있습니다.</p>` +
  why('계산 방법', `<p><b>POAS</b> 광고비를 빼기 전 이익을 광고비로 나눈 값의 추정입니다. 1보다 작으면 손해입니다. <b>전환수 × 주문 1건 이익 ÷ 광고비</b>로 계산합니다. 주문 1건 이익${[...new Set(a.sets.map(s => s.ppo).filter(v => v != null))].map(x => ' ' + won(x) + '원').join(',')}은 최근 30일 자사몰 주문의 매출(부가세 제외, 받은 배송비 포함)에서 도착원가와 창고 출고비를 뺀 평균이고, 취소와 반품도 반영합니다. 결제수수료는 빼지 않았습니다. 메타는 전환된 주문이 무엇인지 알려주지 않아 평균을 씁니다.</p><p><b>원화 환산</b> 지출과 예산은 자사몰 장부 환율 ${won1(a.rs)}원, 결제예정 광고비는 ${a.rcAt ? dS(a.rcAt) + ' ' : ''}카드 결제 환율 ${won1(a.rc)}원을 썼습니다. 실제 청구액은 결제하는 날의 환율에 따라 다릅니다.</p><p><b>결제예정 광고비</b> 메타가 아직 청구하지 않은 금액입니다. 함께 적은 금액은 최근 카드 결제 5건 중 가장 큰 금액입니다. 보통 이 정도 쌓이면 결제되지만, 메타가 기준을 바꿀 수 있습니다.</p>`) + '</section>'; },
money() {
  if (!FN) return top_('자금', '통장, 쿠팡 정산, 카드') + '<p class="empty">자금 자료를 불러오지 못했습니다.</p>';
  const f = FN, chk = x => x.v == null ? '<span class="sub">확인 전</span>' : `<span class="${x.old || x.fail ? 'hot' : 'sub'}"${x.fail ? ` title="${e(x.fail)}"` : ''}>${M.fmt(x.at)}</span>`, get = (k, key) => f[k].list.find(x => x.key === key);
  const sum = k => f[k].sum == null ? num(null) : `<strong>${won(f[k].sum)}</strong>`;
  return top_('자금', '통장, 쿠팡 정산, 카드에 있는 돈. 서로 더하지 않습니다') +
`<div class="k4">${Object.keys(FUND).map(k => kpi(FUND[k][0], won_(f[k].show), `<small>${[k === 'shinhan' ? pay_() : '', fundNote(k)].filter(Boolean).join(', ')}</small>`)).join('')}</div>
<div class="two"><section class="card"><h2>기업은행 통장</h2>${table(['법인', '#잔액', '#확인한 시각'], [...f.ibk.list.map(x => [`<strong>${x.key}</strong>`, x.v == null ? num(null) : won(x.v), chk(x)]), ['<strong>합계</strong>', sum('ibk'), '']])}</section>
<section class="card"><h2>쿠팡에서 받을 돈</h2>${table(['계정', '#빠른인출가능금액', '#확인한 시각', '#정산예정금액', '#확인한 시각'], [...f.coupang_due.list.map(x => { const q = get('coupang_fast', x.key); return [`<strong>${x.key}</strong>`, !q || q.v == null ? num(null) : won(q.v), q ? chk(q) : '<span class="sub">셀러월렛 안 씀</span>', x.v == null ? num(null) : won(x.v), chk(x)]; }), ['<strong>합계</strong>', sum('coupang_fast'), '', sum('coupang_due'), '']])}</section></div>
<section><div class="head"><h2>정산 들어오는 날</h2></div>${table(['정산일', '계정', '판매 기간', '#들어올 금액'], f.pay.map(r => [`<strong>${etaT(r.d)}</strong>`, r.key, r.f ? `${r.f === r.t ? dS(r.f) : `${dS(r.f)}~${dS(r.t)}`}${r.r && r.r < 100 ? ` <span class="sub">판매금의 ${r.r}%</span>` : ''}` : '판매자배송', won(r.a)]), f.coupang_due.miss.length === f.coupang_due.list.length ? '아직 쿠팡 정산 자료를 받은 적이 없습니다.' : '들어올 정산금이 없습니다.')}</section>` +
  why('금액 기준', Object.values(FUND).map(([t, d]) => `<p><b>${t}</b>${d}</p>`).join('')); },
loan() {
  if (!LN) return top_('대출금', '연 12% 기준') + '<p class="empty">대출금을 불러오지 못했습니다.</p>';
  const s = LN.sum, d_ = d => `${d.slice(2, 4)}.${+d.slice(5, 7)}.${+d.slice(8)}`;
  return top_('대출금', `연 12% 기준, ${etaT(LN.today)}까지 쌓인 이자입니다. 매일 0시가 지나면 하루치가 더해집니다`) +
`<div class="k4">${kpi('남은 원금', won_(s.left), LN.ask.left ? `<small>확인 필요 ${won(LN.ask.left)}원은 뺐습니다</small>` : '')}${kpi('오늘까지 이자', won_(s.due), LN.ask.left ? `<small>확인 필요 ${won(LN.ask.due)}원은 뺐습니다</small>` : '')}${kpi('원금과 이자', won_(s.left + s.due))}${kpi('하루에 늘어나는 이자', won_(s.day), `<small>30일이면 ${won(s.day * 30)}원</small>`)}</div>` +
  LN.list.map(l => `<section><div class="head"><h2>${e(l.who)}${l.unsure ? ` <span class="bd b-hot">확인 필요</span>` : ''}</h2><p class="sub">남은 원금 <b>${won(l.left)}원</b>, 오늘까지 이자 <b>${won(l.due)}원</b></p></div>${l.unsure ? `<p class="note hot">${e(l.unsure)}</p>` : ''}` +
    table(['입금일', '입금자', '받은 법인', '#입금액', '#남은 원금', '이자 계산', '#오늘까지 이자'], l.list.map(x => [`<strong>${d_(x.paid_on)}</strong>`, e(x.payer), e(x.company), won(x.amount), x.open ? won(x.left) : `<span class="sub">${d_(x.closed_on)} 상환</span>`, x.open ? `${d_(x.from_on)}부터 ${x.days}일${x.note ? `<small>${e(x.note)}</small>` : ''}` : `<span class="sub">${e(x.note || '끝남')}</span>`, x.open ? `<strong>${won(x.due)}</strong>` : num(null)])) + '</section>').join('') +
`<section><div class="head"><h2>갚거나 이자를 준 내역</h2></div>${table(['날짜', '받은 사람', '#원금', '#이자', '내용'], LP.map(p => [`<strong>${d_(p.paid_on)}</strong>`, e(p.lender), p.principal ? won(p.principal) : num(null), p.interest ? won(p.interest) : num(null), e(p.note)]), '아직 갚거나 이자를 준 내역이 없습니다.')}</section>` +
  why('계산 기준', '<p>남은 원금 × 연 12% ÷ 365 × 지난 날 수입니다. 이자에 이자를 붙이지 않습니다. 입금한 날은 세지 않습니다.</p><p>이미 이자를 준 건은 그 이자가 덮는 마지막 날 다음부터 셉니다. 원금 일부가 빠진 건은 빠진 날부터 남은 원금으로 셉니다.</p><p>날짜가 바뀌면 이자는 저절로 늘어나지만, 새 입금과 상환은 통장에서 자동으로 가져오지 않습니다.</p>'); },
deposit() { const w = m.D.length; return top_('입금확인', `이름이나 금액이 맞지 않아 자동으로 확인되지 않은 입금만 보여 줍니다${DS?.last_ok_at ? `, ${M.fmt(DS.last_ok_at)} 확인` : ''}`) + (depBad() ? `<p class="note hot">${e(depBad())}</p>` : '') +
  table(['주문자', '입금자', '상품', '#구매금액 / 입금액', '확인할 것', '#입금 시각', ''], depRows().map(d => [open_('d' + d.id, d.who), d.kind === 'name' ? `<strong class="hot">${e(d.by)}</strong>` : e(d.by), e(d.names.map(nm).join(', ')), payT(d), `<span class="hot">${e(d.why)}</span>`, M.fmt(d.paid), `<button class="btn" data-done="d${e(d.id)}">처리함</button>`]), depBad() ? '확인된 입금 오류는 없지만 최신 내역이 아닙니다.' : '맞지 않는 입금이 없습니다.') +
  (w ? `<p class="sub">아직 입금하지 않은 무통장 주문은 여기에 나오지 않습니다. <button class="link" data-to="orders" data-v="입금전">주문·배송에서 보기</button></p>` : '') +
  why('확인 기준', '<p>페이액션이 통장 입금을 주문과 자동으로 맞춥니다. 맞추지 못했다고 알린 입금만 골라 입금 전 주문과 비교합니다.</p><p>이름은 같은데 금액이 다르거나, 금액은 같은데 이름이 다를 때만 나옵니다. 이름과 금액이 모두 맞으면 나오지 않습니다. 카페24에서 입금 처리되면 자동으로 사라집니다.</p><p>포인트, 캐시백, 정산금처럼 고객 입금이 아닌 것은 뺍니다. 매일 09시~19시, 30분마다 확인합니다.</p>'); },
ask() { return LIVE ? qPage() + chAsk(1) : chAsk(0); },
orders() { const st = ['입금전', '배송준비', '배송중', '배송완료'], n = k => m.O.filter(o => o.g === k).length;
  const l = m.O.filter(o => (F.orders === '전체' || (F.orders === '발송지연' ? o.late : o.g === F.orders)) && hit(o.oid, o.who, nm(o.p), o.ch));
  const short = o => ['배송준비', '입금전'].includes(o.g) && m.P[o.p].stock != null && m.P[o.p].stock < o.q;
  return top_('주문·배송', '최근 45일', search('주문번호, 이름, 상품')) +
  `<div class="head">${tabs('orders', [['전체', m.O.length], ['발송지연', m.O.filter(o => o.late).length], ...st.map(s => [s, n(s)])])}</div>` +
  table(['주문자', '상품', '채널', '상태', '#금액', '#주문 시각'], l.slice(0, shown).map(o => [open_('o' + o.id, o.who || o.oid), `${e(nm(o.p))}${o.q > 1 ? ` <strong>${o.q}개</strong>` : ''}${short(o) ? ` <span class="hot">재고 ${m.P[o.p].stock}개</span>` : ''}`, e(o.ch), o.late ? `<span class="bd b-hot">발송지연 ${o.late}영업일</span>` : badgeSt(o), won(o.sum), M.fmt(o.at)])) + (l.length > shown ? `<p class="mid-btn"><button class="btn" data-shown>${l.length - shown}건 더 보기</button></p>` : '') +
  (['전체', '발송지연'].includes(F.orders) ? `<section><div class="head"><h2>네이버 · 카카오 발송지연</h2></div>` + table(['상품', '채널', '#결제', '#발송기한', ''], chLate().map(x => [open_(x.id, fName(x)), e(x.ch), M.fmt(x.at), x.due ? etaT(x.due) : '-', `<button class="btn" data-done="${x.id}">처리함</button>`]), !FD.of('delay').some(s => s.okAt) ? '연결되지 않아 건수를 알 수 없습니다.' : FD.of('delay').some(s => s.okAt && s.ver === false) ? '읽어 온 지연 주문은 없습니다. 지연 필터가 걸렸는지 확인하지 못해 0건으로 확정할 수는 없습니다.' : '발송지연 주문이 없습니다.') + fState('delay') +
  why('발송지연 기준', '<p>위쪽 주문 목록은 결제 후 2영업일이 지난 주문을 지연으로 셉니다.</p><p>네이버와 카카오는 각 관리자 화면이 지연으로 표시한 주문만 가져옵니다. 위 목록과 같은 주문일 수 있지만 합치지 않습니다.</p>') + '</section>' : '') +
  (F.orders === '전체' ? `<section><div class="head"><h2>네이버 · 카카오 미발송 <small>기한이 가까운 순</small></h2></div>` + table(['상품', '채널', '#결제', '#발송기한', '#남은 기간'], pendRows().map(x => [open_(x.id, fName(x)), e(x.ch), M.fmt(x.at), etaT(x.due), FD.soon(x) ? `<strong class="hot">${FD.dueText(x.due)}</strong>` : FD.dueText(x.due)]), FD.of('pending').some(s => s.okAt) ? '미발송 주문이 없습니다.' : '연결되지 않아 건수를 알 수 없습니다.') + fState('pending') + '</section>' : ''); },
claims() { const l = m.C.filter(c => F.claims === '전체' || c.g === F.claims); return top_('취소, 반품, 교환', '아직 끝나지 않은 건') +
  `<div class="head">${tabs('claims', [['전체', m.C.length], ...['취소', '반품', '교환'].map(t => [t, m.C.filter(c => c.g === t).length])])}</div>` +
  table(['고객', '구분', '상품', '사유', '진행', '다음 할 일', '#접수'], l.map(c => [open_('c' + c.id, c.who || c.oid), `${c.g} <span class="sub">${e(c.ch)}</span>`, e(nm(c.p)), e(c.reason), e(c.st) + (c.g === '반품' ? steps(CS, c.step) : ''), done.has('c' + c.id) ? '처리함' : c.act ? `<strong>${c.next}</strong>` : c.next, M.fmt(c.at)]), '진행 중인 취소, 반품, 교환이 없습니다.') +
  `<section><div class="head"><h2>네이버 · 카카오 <small>관리자 화면의 진행 중 건수</small></h2></div>${fState('claims')}<p class="sub">건수만 가져옵니다. 위 목록과 같은 주문일 수 있습니다.</p></section>`; },
stock() { const all = prods(), low = all.filter(p => m.urgent(p, cover, LEAD)); const l = (F.stock === '전체' ? (find ? prods(true) : all) : low).filter(p => hit(m.P[p].code, nm(p)));
  return top_('재고', '많이 팔린 순. 최근 7일 판매가 없는 상품은 검색하면 나옵니다', search('상품명, 상품코드')) +
  `<div class="head">${tabs('stock', [['전체', all.length], ['지금 주문', low.length]])}${coverSel()}</div>` +
  table(['상품', '#남은 재고', '#7일 판매', '재고 상태', '#품절 예상', '#오는 중', '#추가주문'], l.map(p => [open_('p' + p, nm(p)), `${m.left(p) < 0 ? `<span class="hot">${m.left(p)}</span>` : `<strong>${num(m.left(p))}</strong>`}${m.need(p) && m.P[p].stock != null ? `<small>재고 ${m.P[p].stock}, 주문 ${m.need(p)}</small>` : ''}`, m.P[p].week, m.left(p) == null ? '<span class="sub">재고 모름</span>' : meter(p), outT(p), m.inc(p) ? `${m.incq(p)}<small>${m.inc(p).late ? '<span class="hot">늦어짐</span>' : etaG(m.inc(p))}</small>` : num(null), addT(p) + (m.orderBy(p, cover, LEAD) ? `<small>${m.orderBy(p, cover, LEAD) <= M.dayKey(m.now) ? '<span class="hot">지금 주문</span>' : dS(m.orderBy(p, cover, LEAD)) + '까지'}</small>` : '')]), find ? '검색 결과가 없습니다.' : '설정에서 재고 파일을 올리면 여기에 나옵니다.') +
  `<p class="key">${meterKey}</p>` +
  why('계산 방법', `<p><b>남은 재고</b> 현재 재고에서 아직 발송하지 않은 주문을 뺀 수량</p><p><b>추가주문</b> ${cover}일과 도착 3주 동안 팔릴 양에서 남은 재고와 오는 중을 뺀 수량</p><p><b>오는 중</b> 검수 전이면 그 상품의 지난 양품률로 셈한 예상 수량, 도착일은 지난 GTK 기록으로 셈한 추정</p><p><b>품절 예상</b> 최근 7일 판매 속도가 이어질 때 남은 재고가 떨어지는 날</p>`); },
china() { const k = m.G.filter(g => g.gtk), h = m.G.filter(g => !g.gtk);
  return top_('중국 구매', `글로벌TOPK(GTK)에 신청한 상품${GT?.last_ok_at ? `, ${M.fmt(GT.last_ok_at)} 수집` : ''}`) + (gtkBad() ? `<p class="note hot">${e(gtkBad())}</p>` : '') +
  (m.G.length ? `<section class="card"><h2>도착 일정 <small>채운 막대는 한국으로 출고, 빈 막대는 추정</small></h2>${arrivals(m.G, new Set())}</section>` : '') +
  table(['상품', '#들어올 수량', '진행', '#한국 도착', '확인할 것', ''], k.map(g => [open_(g.id, nm(g.p)), `<strong>${g.q}</strong><small>신청 ${g.ordered}${g.sure ? (g.bad ? `, 불량 ${g.bad}` : '') : g.rate ? `, 양품률 ${Math.round(g.rate * 100)}% 예상` : ', 검수 전'}</small>`, gSt(g) + gBar(g), g.eta ? etaG(g) : num(null), [gWarn(g), runT(g.p)].filter(Boolean).map(x => `<span class="hot">${e(x)}</span>`).join('<br>') || '<span class="sub">없음</span>', LIVE ? `<button class="btn" data-gact="${g.step === 3 ? 'received' : 'exclude'}" data-it="${g.it}">${g.step === 3 ? '입고 확인' : '계산에서 빼기'}</button>` : '']), GT ? 'GTK에서 오는 중인 파운드마레 상품이 없습니다.' : '아직 GTK 내역을 받은 적이 없습니다.') +
  (h.length ? `<section><div class="head"><h2>직접 적은 입고 예정</h2></div>${table(['상품', '#수량', '진행', '메모', '#도착 예정', ''], h.map(g => [open_(g.id, nm(g.p)), g.q, GS[g.step] + steps(GS, g.step), e(g.note), etaT(g.eta), LIVE ? `<button class="btn" data-next="${g.rid}" data-step="${g.step}">${g.step < 4 ? '다음 단계' : '입고 완료'}</button>` : '']))}</section>` : '') +
  (m.GR.length ? why(`입고 완료 ${Math.min(20, m.GR.length)}건`, table(['상품', '#입고 수량', '#신청일', '#출고일', '#입고 확인', ''], m.GR.slice(0, 20).map(g => [open_(g.id, nm(g.p)), `${g.q}<small>신청 ${g.ordered}</small>`, dS(M.dayKey(g.applied)), g.ship ? dS(g.ship) : num(null), `${dS(M.dayKey(g.got))}<small>${g.by === 'manual' ? '직접 확인' : '재고로 확인'}</small>`, LIVE ? `<button class="btn" data-gact="undo" data-it="${g.it}">되돌리기</button>` : '']))) : '') +
  (LIVE ? why('입고 예정 직접 추가', `<p>GTK를 거치지 않는 물량만 적어 주세요.</p><form id="inc" class="form"><label>상품<input id="inc-name" list="plist" required placeholder="상품명"></label><datalist id="plist">${Object.values(m.P).map(p => `<option value="${e(p.name)}">`).join('')}</datalist><label>수량<input id="inc-qty" type="number" min="1" required></label><label>도착 예정일<input id="inc-eta" type="date"></label><label>메모<input id="inc-note"></label><button class="btn main">추가</button></form>`) : '') +
  why('수집 기준', '<p>매일 09시~19시, 약 2시간마다 GTK 신청내역을 읽습니다. 반품 신청한 수량은 뺍니다.</p><p>출고된 물량은 이지어드민 재고가 실제로 늘면 자동으로 입고 처리됩니다. 확인되지 않으면 여기에 남습니다.</p>'); },
todo() { const open = todoL(), fin = T.filter(x => x.done).sort((a, b) => new Date(b.done) - new Date(a.done)), by = k => open.filter(x => x.st === k), k = Object.keys(TST).find(y => TST[y] === F.todo), l = (k === 'done' ? fin : k ? by(k) : open).filter(x => hit(x.body));
  return top_('할 일', '슬랙 할 일은 완료하면 슬랙에도 반영됩니다. 매달 업무는 해당 기간에만 맨 위에 뜹니다', search('할 일 검색')) +
  `<div class="head">${tabs('todo', [['전체', open.length], ['대기', by('wait').length], ['진행중', by('doing').length], ['보류', by('hold').length], ['완료', fin.length, '완료 (최근 2주)']])}<a class="btn" href="${SLACK}" target="_blank" rel="noopener">슬랙에서 열기</a></div>` +
  (k === 'done' ? table(['할 일', '마감일', '완료', '상태'], l.map(x => [open_('t' + x.id, x.short), x.due ? etaT(x.due) : num(null), `${M.fmt(x.done)}<small>${x.by === 'dash' ? '대시보드에서' + (x.wait ? ', 슬랙 반영 대기' : '') : '슬랙에서'}</small>`, stSel(x)]), find ? '검색 결과가 없습니다.' : '최근 2주 동안 완료한 할 일이 없습니다.')
    : table(['할 일', '마감일', '상태'], l.map(x => [open_('t' + x.id, x.short), dueBox(x, 1), stSel(x)]), find ? '검색 결과가 없습니다.' : k ? `${F.todo} 상태인 할 일이 없습니다.` : TS?.last_ok_at ? '남은 할 일이 없습니다.' : '아직 슬랙에서 받은 적이 없습니다. 할 일이 없다는 뜻이 아닙니다.')) +
  `<p class="sub">${TS?.last_ok_at ? `${M.fmt(TS.last_ok_at)} 수집. 매일 09시~19시, 30분마다` : ''}${TS && !TS.ok ? ` <span class="hot">최근 수집 실패: ${e(TS.message || '사유 없음')}</span>` : ''}</p>`; },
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
<section><div class="head"><h2>네이버페이센터, 톡체크아웃</h2></div>${fState('inquiry').replace(/<\/strong>/g, ' 문의</strong>')}${fState('delay').replace(/<\/strong>/g, ' 발송지연</strong>')}${fState('pending').replace(/<\/strong>/g, ' 미발송 주문</strong>')}${fState('claims').replace(/<\/strong>/g, ' 취소, 반품, 교환</strong>')}
<p class="sub">두 관리자 화면에서 읽은 결과를 정해진 형식으로 아래 칸에 붙여 넣으면 저장합니다. 고객 이름, 아이디, 연락처, 주소가 들어 있으면 받지 않습니다. 문의와 답변 본문은 등록된 계정만 볼 수 있는 곳에 둡니다. 보존 정책이 정해지기 전이라 자동으로도, 화면에서도 지우지 않습니다. 형식은 저장소의 docs/channel-feed.md에 있습니다.</p>
<textarea id="cfeed" rows="4" placeholder='{"version":1,"run_at":"…","sections":[…]}' aria-label="채널 수집 결과"></textarea>
<div class="acts"><button class="btn" data-cfeed>수집 결과 넣기</button></div><div id="cres" class="sub" role="status"></div></section>
<section><div class="head"><h2>중국 구매(GTK)</h2><span class="sub">${GT?.last_ok_at ? `마지막 수집 ${M.fmt(GT.last_ok_at)}, 파운드마레 ${GT.count}줄` : '아직 받은 적이 없습니다'}</span></div>
${gtkBad() ? `<p class="hot">${e(gtkBad())}</p>` : ''}<p class="sub">수집 루틴이 GTK 신청내역을 약 2시간마다 읽어 아래 칸에 넣습니다. 직접 넣을 일은 없습니다.</p>
<textarea id="gfeed" rows="2" data-got="${[...m.GR, ...m.G.filter(g => g.by === 'undo')].map(g => g.it).join(',')}" placeholder='{"version":1,"run_at":"…","items":[…]}' aria-label="GTK 수집 결과"></textarea>
<div class="acts"><button class="btn" data-gfeed>GTK 결과 넣기</button></div><div id="gres" class="sub" role="status"></div></section>
<section><div class="head"><h2>통장 입금</h2><span class="sub">${DS?.last_ok_at ? `마지막 수집 ${M.fmt(DS.last_ok_at)}, 자동으로 맞지 않은 입금 ${DS.count}건` : '아직 받은 적이 없습니다'}</span></div>
${depBad() ? `<p class="hot">${e(depBad())}</p>` : ''}<p class="sub">수집 루틴이 페이액션의 자동매칭 실패 알림을 읽어 아래 칸에 넣습니다. 직접 넣을 일은 없습니다.</p>
<textarea id="pfeed" rows="2" placeholder='{"version":1,"run_at":"…","items":[…]}' aria-label="통장 입금 수집 결과"></textarea>
<div class="acts"><button class="btn" data-pfeed>통장 입금 넣기</button></div><div id="pres" class="sub" role="status"></div></section>
<section><div class="head"><h2>자금, 광고</h2><span class="sub">${AD ? `광고 ${M.fmt(AD.at)} 수집` : '광고는 아직 받은 적이 없습니다'}</span></div>
${!FN ? '<p class="hot">자금 자료를 불러오지 못했습니다.</p>' : Object.keys(FUND).filter(k => FN[k].fail.length || FN[k].miss.length).map(k => `<p class="sub">${FUND[k][0]}: ${[...FN[k].fail.map(x => `<span class="hot">${x.key} 확인 실패(${e(x.fail)})</span>`), ...FN[k].miss.filter(x => !x.fail).map(x => x.key + ' 확인 전')].join(', ')}</p>`).join('')}<p class="sub">수집 루틴이 메타 광고, 쿠팡 정산, 통장과 카드 금액을 아래 칸에 넣습니다. 직접 넣을 일은 없습니다.</p>
<textarea id="mfeed" rows="2" placeholder='{"version":1,"run_at":"…","rows":[…]}' aria-label="자금과 광고 수집 결과"></textarea>
<div class="acts"><button class="btn" data-mfeed>자금, 광고 넣기</button></div><div id="mres" class="sub" role="status"></div></section>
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
  const z = tall ? Math.min(2.4, Math.max(1, Math.min(w / 1000, h / 1660))) : w < 1120 ? 1 : Math.min(2, Math.max(.88, Math.min(w / 1560, h / 990)));
  R.setProperty('--z', z.toFixed(3));
}
function draw(keep) {
  const v = cur(); $('#app').hidden = false; $('#login').hidden = true;
  $('#nav').innerHTML = '<b class="logo">업무 대시보드</b><div class="menu">' + Object.entries(V).map(([k, n]) => { const c = badge[k]?.(); return `<a href="#${k}" title="${n}"${k === v ? ' aria-current="page"' : ''}><span>${n}</span>${c ? `<em${ACT.includes(k) ? ' class="act"' : ''}>${c}</em>` : ''}</a>`; }).join('') +
    `</div><time><span>${LIVE ? '' : '예시, '}${M.fmt(m.now).split(' ')[1]} 기준</span><button class="ic" data-open="corp" title="법인 정보" aria-label="법인 정보"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13.500V3h6.500v10.500M9.500 6.500H13v7M2 13.500h12M5.200 5.500h2M5.200 8h2M5.200 10.500h2"/></svg></button><button class="ic" data-re title="새로고침" aria-label="새로고침"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" aria-hidden="true"><path d="M13 8a5 5 0 11-1.500-3.500M13 2.500v2.700h-2.700"/></svg></button></time>`;
  showSyncAlert();
  $('#view').className = v === 'today' ? 'now' : 'v-' + v;
  $('#view').innerHTML = S[v]() + (LIVE ? '' : '<p class="sample">주문, 금액, 이름, 재고, 광고는 모두 예시입니다.</p>');
  fit();
  if (!keep) { scrollTo(0, 0); $('#nav [aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' }); }
}
function detail(id) {
  if (id === 'corp') { $('#dlg').innerHTML = `<header><h2 id="dt">법인 정보</h2><button class="btn" data-close>닫기</button></header>${corpT()}<p class="sub">값을 누르면 복사됩니다.</p>`; if (!$('#dlg').open) $('#dlg').showModal(); return; }
  let t, b = '', rows = [], to = '', k = id[0], key = id.slice(1), fin = true, later = null, acts = '', foot = '';
  const pRows = p => [['재고', m.P[p].stock == null ? '재고 파일에 없는 상품' : `${m.P[p].stock}개, 발송할 주문 ${m.need(p)}개`], ...(m.inc(p) ? [['입고 예정', `${etaG(m.inc(p))} ${m.incq(p)}개`]] : [])];
  const oRows = o => [['주문번호', o.oid], ['상품', `${nm(o.p)} ${o.q}개`], ['금액', `${won(o.sum)}원`], ['채널', o.ch], ...pRows(o.p)];
  if (k === 'd') { const d = m.X.find(x => x.id === key); if (!d) return; t = `${d.who} 입금확인`; to = '카페24'; rows = [['확인할 것', whyT(d)], ['주문번호', d.oid], ['구매금액', d.amt == null ? '아직 받지 못함' : won(d.amt) + '원'], ...d.hits.map(h => ['입금', `${h.name} ${won(h.amount)}원, ${M.fmt(h.at)}`]), ['주문자', d.who], ['주문서 입금자명', d.dep || '없음'], ['상품', d.names.map(nm).join(', ')], ['주문일시', M.fmt(d.at)]]; acts = `<a class="btn" href="${e(statUrl.입금전())}" target="_blank" rel="noopener">카페24에서 열기</a>`; }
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
  else if (k === 'm') { const f = FN?.[key]; if (!f) return; const one = f.list.length === 1; t = FUND[key][0]; fin = false; foot = FUND[key][1];
    rows = [...f.list.map(x => [x.key, { html: `<strong class="amt">${x.v == null ? '확인 전' : won(x.v) + '원'}</strong>${x.at ? `<small class="${x.old ? 'hot' : 'sub'}">${M.fmt(x.at)} 확인</small>` : ''}${x.fail ? `<small class="hot">최근 확인 실패: ${e(x.fail)}</small>` : ''}` }]), ...(one ? [] : [['합계', { html: `<strong class="amt">${f.sum == null ? '-' : won(f.sum) + '원'}</strong>${f.sum == null ? '<small class="sub">확인 전인 곳이 있어 더하지 않았습니다</small>' : ''}` }]]),
      ...(key === 'shinhan' && AD?.left != null ? [['결제예정', won(AD.due) + '원'], ...(AD.paid ? [['확인 뒤 결제', won(AD.paid) + '원']] : []), ['결제 뒤', { html: pay_().replace('결제 뒤 ', '') + '원' }]] : [])];
    acts = `<a class="btn" href="#money">자금 화면에서 보기</a>`; }
  else if (k === 't' && T.find(y => y.id === key)?.duty) { const x = T.find(y => y.id === key); t = x.title; b = x.body === x.title ? '' : x.body; fin = false; foot = `${x.when}에만 할 일 맨 위에 뜹니다. 완료하면 이번 달에는 사라지고 다음 달에 다시 뜹니다. 슬랙과는 관계없습니다.`;
    rows = [['상태', TST[x.st]], ['기간', `${x.when} (${x.left})`]]; acts = `<button class="btn${x.done ? '' : ' main'}" data-todo="${e(x.id)}" data-on="${x.done ? '' : 1}">${x.done ? '되돌리기' : '완료'}</button>`; }
  else if (k === 't') { const x = T.find(y => y.id === key); if (!x) return; t = x.title; b = x.body === x.title ? '' : x.body; to = '슬랙'; fin = false; foot = '완료하면 여기서 바로 빠지고, 다음 수집 때 슬랙에서도 완료됩니다. 마감일과 나머지 상태는 이 대시보드에만 저장됩니다.';
    rows = [['상태', { html: stSel(x) }], ['마감일', { html: dueBox(x, 1) + (x.due ? '<button class="link" data-nodue="' + e(x.id) + '">지우기</button>' : '') }], ['등록', M.fmt(x.at)], ...(x.done ? [['완료', `${M.fmt(x.done)}, ${x.by === 'dash' ? '대시보드' : '슬랙'}에서`]] : [])];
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
// 저장이 끝난 메모만 목록에 넣습니다.
async function addMemo(body, at) {
  let x = { id: 'n' + Date.now(), body, created_at: at || new Date().toISOString() };
  if (LIVE) { const { data, error } = await sb.from('memos').insert(at ? { body, created_at: at } : { body }).select().single(); if (error) throw error; x = data; }
  MM = [x, ...(MM || [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); draw(1);
}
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
    else if (d.copy) { await navigator.clipboard.writeText(d.copy); const o = b.textContent; b.textContent = '복사했습니다'; setTimeout(() => { b.textContent = o; }, 1200); }
    else if (d.memodel) { const x = MM.find(y => String(y.id) === d.memodel); if (!x) return; b.disabled = true;
      if (LIVE) { const { data, error } = await sb.from('memos').delete().eq('id', x.id).select('id'); if (error) throw error; if (!data.length) toast('이미 지워진 메모입니다.'); }
      MM = MM.filter(y => y !== x); draw(1); toast('메모를 지웠습니다.');
      const u = document.createElement('button'); u.textContent = '되돌리기'; u.onclick = () => { $('#toast').hidden = true; addMemo(x.body, x.created_at).catch(fail); }; $('#toast').append(u); }
    else if (d.to) { F[d.to] = d.v; location.hash = d.to; }
    else if (d.f) { shown = 50; F[d.f] = ['sales', 'ads'].includes(d.f) ? +d.v : d.v; draw(1); }
    else if ('close' in d) $('#dlg').close();
    else if ('re' in d) { await reload(1); toast(LIVE ? '새로 불러왔습니다.' : '예시 데이터라 바뀌는 내용이 없습니다.'); }
    else if ('shown' in d) { shown += 100; draw(1); }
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
      const RT = { replaced: '반영', kept: '기존 목록 유지', rejected: '받지 않음', skipped: '건너뜀' }, KT = { inquiry: '문의', delay: '발송지연', pending: '미발송 주문', claims: '취소, 반품, 교환' };
      const txt = data.sections.map(x => `${FD.CH[x.channel][1]} ${KT[x.kind]}: ${RT[x.result]}${x.count != null ? ' ' + x.count + '건' : ''}${x.message ? ' (' + ({ reauth: '재인증 필요로 보고됨', error: '읽기 실패로 보고됨', partial: '끝까지 읽지 못했다고 보고됨' }[x.message] || x.message) + ')' : ''}`).join(' / ');
      await reload(1); $('#cres').textContent = txt; toast(data.sections.every(x => x.result === 'replaced') ? '수집 결과를 반영했습니다.' : '일부는 반영하지 않았습니다. 아래 결과를 확인해 주세요.'); }
    else if ('gfeed' in d) { let p; try { p = JSON.parse($('#gfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_gtk', { p }); if (error) throw error;
      await reload(1); $('#gres').textContent = data.result === 'ok' ? `GTK 파운드마레 ${data.items}줄 저장, 오는 중 ${m.G.filter(g => g.gtk).length}건, 새로 입고 확인 ${data.received}건${data.gone ? `, 목록에서 사라진 ${data.gone}건` : ''}` : 'GTK 수집 실패로 기록했습니다.'; }
    else if (d.todo) { const on = !!d.on; b.disabled = true; await setTodo(d.todo, 'todo_mark', { p_done: on }, markDone(on), on ? '완료했습니다. 슬랙에는 다음 수집 때 반영됩니다.' : '다시 할 일로 옮겼습니다.'); }
    else if (d.nodue) await setTodo(d.nodue, 'todo_due', { p_due: null }, () => ({ due_on: null, due_set: true }), '마감일을 지웠습니다.');
    else if ('pfeed' in d) { let p; try { p = JSON.parse($('#pfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_deposits', { p }); if (error) throw error;
      await reload(1); $('#pres').textContent = data.result === 'ok' ? `통장 입금 ${data.items}건 저장, 확인할 입금 ${m.X.length}건` : '통장 입금 수집 실패로 기록했습니다.'; }
    else if ('mfeed' in d) { let p; try { p = JSON.parse($('#mfeed').value); } catch { throw new Error('붙여 넣은 내용이 정해진 형식(JSON)이 아닙니다.'); }
      if (!LIVE) throw new Error('예시 화면에서는 저장하지 않습니다.');
      const { data, error } = await sb.rpc('ingest_finance', { p }); if (error) throw error;
      await reload(1); $('#mres').textContent = `자금, 광고 ${data.saved}건 저장${data.failed ? `, 실패로 기록 ${data.failed}건` : ''}${data.older ? `, 더 최근 값이 있어 그대로 둔 것 ${data.older}건` : ''}`; }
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
// 메모는 Enter로 넣고 Shift+Enter로 줄을 바꿉니다. 한글을 조합하는 중의 Enter는 넘깁니다.
document.addEventListener('keydown', ev => { if (ev.target.id === 'memo-t' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); ev.target.form.requestSubmit(); } });
document.addEventListener('input', ev => { const t = ev.target;
  if (t.id === 'memo-t') { memoT = t.value; return; }
  if (t.id === 'find') { find = t.value; draw(1); const f = $('#find'); f.focus(); f.setSelectionRange(find.length, find.length); }
  else if (t.id === 'spaste' && t.value.trim()) gotRows(t.value.split(/\r?\n/).map(l => l.split('\t'))); });
document.addEventListener('submit', async ev => { ev.preventDefault();
  try {
    if (ev.target.id === 'memo') { const v = $('#memo-t').value.trim(), b = ev.target.querySelector('button'); if (b.disabled) return; if (!v) { $('#memo-t').value = memoT = ''; return $('#memo-t').focus(); } b.disabled = true;
      try { await addMemo(v); memoT = ''; draw(1); } finally { b.disabled = false; } $('#memo-t')?.focus({ preventScroll: true }); }
    else if (ev.target.id === 'inc') { const name = $('#inc-name').value.trim(), p = Object.values(m.P).find(x => x.name === name);
      const { error } = await sb.from('incoming').insert({ code: p?.code || null, name, qty: +$('#inc-qty').value, eta: $('#inc-eta').value || null, note: $('#inc-note').value.trim() }); if (error) throw error; await reload(1); toast('입고 예정을 추가했습니다.'); }
    else if (ev.target.id === 'lform') { $('#lmsg').textContent = '확인 중'; const { error } = await sb.auth.signInWithPassword({ email: $('#lemail').value.trim(), password: $('#lpass').value }); if (error) $('#lmsg').textContent = '이메일이나 비밀번호가 맞지 않습니다.'; }
  } catch (err) { fail(err); } });
addEventListener('hashchange', () => { find = ''; shown = 50; if ($('#dlg').open) $('#dlg').close(); if (m) draw(); });
addEventListener('resize', () => { fit(); }); fit();

// ---- 시작
async function start() {
  if (!LIVE) { await load(); return draw(); }
  if (!window.supabase) { $('#login').hidden = false; $('#lmsg').textContent = '서버 연결 도구를 불러오지 못했습니다. 새로고침해 주세요.'; return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const enter = async s => {
    user = s?.user || null;
    if (!user) { lastSuccess = savedAt = m = null; MM = LN = CO = null; LP = []; memoT = ''; $('#view').innerHTML = ''; if ($('#dlg').open) $('#dlg').close(); $('#dlg').innerHTML = ''; connectError = ''; $('#app').hidden = true; $('#login').hidden = false; return; }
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
      info = next; showSyncAlert(); fit();
    }
  }
  setInterval(refresh, 5 * 6e4);
  document.addEventListener('visibilitychange', () => {
    if (m && Date.now() - m.now >= 5 * 6e4) refresh();
  });
}
start();
}
