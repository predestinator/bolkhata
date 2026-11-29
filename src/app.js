// BolKhata UI: dashboard, customers, entry, registration, customer ledger, calendar, reminders, settings.
// One pipeline for every input: mic (Wispr Flow or browser speech), the search bar, and the test hook all call handleText().
import { interpret } from './commands.js';
import { parseUtterance } from './parser.js';
import * as K from './ledger.js';
import { CATEGORIES, CAT, categorize, catLabel } from './categories.js';
import { icon } from './icons.js';
import { t, LANGS, STT_TAG, EXAMPLES } from './i18n.js';
import { groupByDay, monthGrid, weekDays, sameDay } from './calendar.js';
import { translit, hasDevanagari } from './translit.js';
import * as STT from './stt.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = 'bolkhata.v2';

function load() {
  try { const s = JSON.parse(localStorage.getItem(LS)); if (s?.customers) return s.v === 2 ? s : K.migrate(s); } catch {}
  try { const o = JSON.parse(localStorage.getItem('bolkhata.v1')); if (o?.customers) return K.migrate(o); } catch {}
  return K.freshState();
}
let st = load();
const save = () => localStorage.setItem(LS, JSON.stringify(st));
save();
const L = () => st.settings.lang || 'hi';
const tt = (k) => t(k, L());
const LOCALE = { hi: 'hi-IN', mr: 'mr-IN', en: 'en-IN' };
let pending = null;          // { kind: 'entry' | 'register', draft }
let draft = null;            // the form currently on screen
const undoStack = [];
let lastVia = 'tap';
let cfg = { wispr: false, server: false };
const cust = (id) => st.customers.find((c) => c.id === id);
const bal = (id) => K.balanceOf(st.entries, id);
const nameOf = (c) => (L() === 'en' || !c.nameDev ? c.name : c.nameDev);
const altName = (c) => (L() === 'en' || !c.nameDev ? c.nameDev || '' : c.name);

const catBadge = (id, cls = '') => { const c = CAT[id] || CAT.other; return `<span class="cat ${cls}" style="background:${c.color}" title="${esc(catLabel(c.id, L()))}">${icon(c.icon)}</span>`; };
const amtCls = (b) => (b > 0 ? 'red' : b < 0 ? 'green' : '');
function when(iso) {
  const d = new Date(iso), now = new Date();
  const tm = d.toLocaleTimeString(LOCALE[L()], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, now)) return `${tt('today')} ${tm}`;
  return d.toLocaleDateString(LOCALE[L()], { day: 'numeric', month: 'short' }) + ' · ' + tm;
}
function customerRow(c) {
  const b = bal(c.id);
  return `<button class="row" data-cust="${c.id}"><span class="no">${c.no}</span><span class="main"><div class="nm">${esc(nameOf(c))}</div><div class="sub">${esc([altName(c), c.phone].filter(Boolean).join(' · '))}</div></span>
    <span class="amt ${amtCls(b)}">${b === 0 ? '✓' : K.inr(Math.abs(b))}</span></button>`;
}
function entryRow(e, showCust = true) {
  const c = cust(e.customerId) || { no: '?', name: '?' };
  const title = showCust ? `${esc(nameOf(c))}` : esc(e.note || catLabel(e.cat, L()));
  const sub = [showCust ? e.note || catLabel(e.cat, L()) : '', when(e.at)].filter(Boolean).join(' · ');
  return `<button class="row" data-cust="${c.id || ''}">${catBadge(e.cat || categorize(e))}${showCust ? `<span class="no" style="min-width:48px;height:48px;font-size:22px">${c.no}</span>` : ''}
    <span class="main"><div class="nm">${title}</div><div class="sub">${esc(sub)}</div></span>
    <span class="amt ${e.type === 'credit' ? 'red' : 'green'}">${e.type === 'credit' ? '' : '−'}${K.inr(e.amount)}<div class="sub" style="font-size:14px;text-align:right">${tt(e.type === 'credit' ? 'creditShort' : 'paymentShort')}</div></span></button>`;
}
function toast(msg, ms = 2400) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => (el.hidden = true), ms); }
function bubble(heard, reply) {
  const b = $('#bubble'); if (heard != null) $('#heard').textContent = heard; if (reply != null) $('#reply').textContent = reply;
  b.hidden = !($('#heard').textContent || $('#reply').textContent);
  const onForm = ['entry', 'register'].includes(route().name);
  clearTimeout(bubble.h); bubble.h = setTimeout(() => { if (!listening) b.hidden = true; }, onForm ? 3000 : 5000);
}

const spokenLog = (window.__spoken = []);
function speak(text, lang = L()) {
  const tag = LOCALE[lang] || 'hi-IN';
  spokenLog.push({ text, lang: tag });
  bubble(null, text);
  return new Promise((done) => {
    if (!st.settings.speak || !('speechSynthesis' in window)) return done();
    const u = new SpeechSynthesisUtterance(text.replace(/₹/g, '₹ '));
    u.lang = tag; u.rate = 0.95;
    const vs = speechSynthesis.getVoices();
    u.voice = vs.find((v) => v.lang === tag) || vs.find((v) => v.lang?.startsWith(tag.slice(0, 2))) || (tag === 'mr-IN' ? vs.find((v) => v.lang === 'hi-IN') : null) || null;
    u.onend = u.onerror = () => done();
    speechSynthesis.cancel(); speechSynthesis.speak(u);
    setTimeout(done, 9000);
  });
}
async function ask(text, lang) { // a question that wants a spoken answer
  await speak(text, lang);
  if (lastVia === 'voice' && st.settings.autoListen && pending && !listening) startListening();
}

function go(name, params = {}) { const h = '#/' + [name, ...Object.values(params)].join('/'); if (location.hash === h) render(); else location.hash = h; }
function route() { const [name = 'home', a, b, c] = location.hash.replace(/^#\/?/, '').split('/'); return { name: name || 'home', a, b, c }; }
window.addEventListener('hashchange', render);

function render() {
  const r = route();
  if (render.last !== location.hash) { window.scrollTo(0, 0); render.last = location.hash; }
  if (!['entry', 'register'].includes(r.name)) { if (pending) pending = null; draft = null; }
  $$('.dock .nav').forEach((b) => { if (b.dataset.go === r.name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const v = $('#view');
  if (r.name === 'customers') v.innerHTML = viewCustomers(r.a || 'no');
  else if (r.name === 'customer') v.innerHTML = viewCustomer(r.a);
  else if (r.name === 'calendar') v.innerHTML = viewCalendar(r.a || 'month', r.b, r.c);
  else if (r.name === 'entry') v.innerHTML = viewEntry();
  else if (r.name === 'register') v.innerHTML = viewRegister();
  else v.innerHTML = viewHome();
  wire(r);
  paintIcons(v);
}
function paintIcons(root = document) { $$('[data-ic]', root).forEach((el) => { el.innerHTML = icon(el.dataset.ic); el.removeAttribute('data-ic'); }); }

function viewHome() {
  const r = K.periodRange('today'), td = K.totals(st.entries, r.from, r.to), dl = K.dues(st.customers, st.entries);
  const due = dl.reduce((s, x) => s + x.bal, 0);
  const recent = [...st.entries].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  return `<button class="enginechip" id="engineChip" data-settings>${esc(engineLabel())}</button>
  <div class="tiles">
    <button class="tile red" data-go-cal="today"><span class="lbl"><span data-ic="arrow-up-right"></span>${tt('todayCredit')}</span><span class="val" id="tCredit">${K.inr(td.credit)}</span></button>
    <button class="tile green" data-go-cal="today"><span class="lbl"><span data-ic="arrow-down-left"></span>${tt('todayPaid')}</span><span class="val" id="tPaid">${K.inr(td.payment)}</span></button>
    <button class="tile amber" data-goto="customers/due"><span class="lbl"><span data-ic="wallet"></span>${tt('totalDue')} · ${dl.length} ${tt('customers')}</span><span class="val" id="tDue">${K.inr(due)}</span></button>
  </div>
  <h2><span data-ic="mic"></span>${tt('trySay')}</h2>
  <div class="chips">${EXAMPLES[L()].map((x) => `<button class="chip" data-say="${esc(x)}">"${esc(x)}"</button>`).join('')}</div>
  <h2><span data-ic="bell"></span>${tt('topDues')}</h2>
  <div class="list" id="topDues">${dl.slice(0, 4).map((x) => customerRow(x.c)).join('') || `<div class="empty">${tt('clear')}</div>`}</div>
  <h2><span data-ic="receipt"></span>${tt('recent')}</h2>
  <div class="list" id="recent">${recent.map((e) => entryRow(e)).join('') || `<div class="empty">${tt('noEntries')}</div>`}</div>`;
}
function viewCustomers(sort) {
  const list = sort === 'due' ? [...st.customers].sort((a, b) => bal(b.id) - bal(a.id)) : [...st.customers].sort((a, b) => a.no - b.no);
  return `<h2><span data-ic="users"></span>${tt('customers')} · ${st.customers.length}</h2>
  <div class="seg" style="margin-bottom:12px"><button data-goto="customers/no" aria-pressed="${sort !== 'due'}"><span data-ic="hash"></span>${tt('sortNo')}</button><button data-goto="customers/due" aria-pressed="${sort === 'due'}"><span data-ic="wallet"></span>${tt('sortDue')}</button></div>
  <div class="list" id="custList">${list.map(customerRow).join('')}</div>
  <button class="btn brand" style="margin-top:14px" data-goto="register"><span data-ic="user-plus"></span>${tt('register')}</button>`;
}
function viewCustomer(id) {
  const c = cust(id); if (!c) return `<div class="empty">?</div>`;
  const b = bal(c.id);
  const es = st.entries.filter((e) => e.customerId === c.id).sort((a, b2) => b2.at.localeCompare(a.at));
  let lastDay = '', rows = '';
  for (const e of es) { const d = new Date(e.at).toLocaleDateString(LOCALE[L()], { weekday: 'short', day: 'numeric', month: 'long' }); if (d !== lastDay) { rows += `<div class="daysep">${d}</div>`; lastDay = d; } rows += entryRow(e, false); }
  return `<div class="hero" id="custHero"><span class="no big">${c.no}</span><div><div class="nm">${esc(nameOf(c))}</div><div class="sub">${esc(altName(c))}</div><div class="sub">${c.phone ? '📞 ' + esc(c.phone) : ''}</div></div></div>
  <div class="balbig ${b > 0 ? 'red' : 'green'}" id="custBal"><span>${b > 0 ? tt('balance') : b < 0 ? tt('advance') : tt('clear')}</span><b>${K.inr(Math.abs(b))}</b></div>
  <div class="acts">
    <button class="a-red" data-new-entry="credit" data-c="${c.id}"><span data-ic="arrow-up-right"></span>${tt('creditShort')}</button>
    <button class="a-green" data-new-entry="payment" data-c="${c.id}"><span data-ic="arrow-down-left"></span>${tt('paymentShort')}</button>
    <button class="a-amber" id="remBtn" data-remind="${c.id}"><span data-ic="bell"></span>${tt('remind')}</button>
    ${c.phone ? `<a class="a-blue" href="tel:${esc(c.phone)}"><span data-ic="phone"></span>${tt('call')}</a>` : `<button disabled><span data-ic="phone"></span>${tt('call')}</button>`}
  </div>
  <h2><span data-ic="notebook-pen"></span>${es.length} ${tt('entries')}</h2>
  <div class="list" id="ledger">${rows || `<div class="empty">${tt('noEntries')}</div>`}</div>`;
}
function viewCalendar(mode, refStr, selStr) {
  const ref = refStr ? new Date(refStr + 'T12:00:00') : new Date();
  const sel = selStr ? new Date(selStr + 'T12:00:00') : null;
  const by = groupByDay(st.entries);
  const loc = LOCALE[L()];
  const dowNames = weekDays(new Date(2026, 10, 23)).map((d) => d.toLocaleDateString(loc, { weekday: 'short' }));
  let body = '', title = '', from, to;
  if (mode === 'week') {
    const days = weekDays(ref); from = days[0]; to = new Date(days[6].getTime() + 864e5);
    title = `${days[0].toLocaleDateString(loc, { day: 'numeric', month: 'short' })} - ${days[6].toLocaleDateString(loc, { day: 'numeric', month: 'short' })}`;
    const max = Math.max(1, ...days.map((d) => { const g = by.get(K.dayKey(d)); return g ? Math.max(g.credit, g.payment) : 0; }));
    body = `<div class="week" id="calWeek">${days.map((d) => {
      const g = by.get(K.dayKey(d)) || { credit: 0, payment: 0, list: [] };
      const cats = [...new Set(g.list.map((e) => e.cat))].slice(0, 5);
      return `<button class="wrow ${sameDay(d, new Date()) ? 'today' : ''} ${sel && sameDay(d, sel) ? 'sel' : ''}" data-day="${K.dayKey(d)}">
        <span class="wd">${d.getDate()}<small>${d.toLocaleDateString(loc, { weekday: 'short' })}</small></span>
        <span class="bars">${g.credit ? `<span class="bar r" style="width:${(g.credit / max) * 100}%"></span>` : ''}${g.payment ? `<span class="bar g" style="width:${(g.payment / max) * 100}%"></span>` : ''}<span class="icons">${cats.map((c) => catBadge(c)).join('')}</span></span>
        <span class="sums"><div class="amt red" style="font-size:19px">${g.credit ? K.inr(g.credit) : ''}</div><div class="amt green" style="font-size:19px">${g.payment ? '−' + K.inr(g.payment) : ''}</div></span></button>`;
    }).join('')}</div>`;
  } else {
    const grid = monthGrid(ref); from = new Date(ref.getFullYear(), ref.getMonth(), 1); to = new Date(ref.getFullYear(), ref.getMonth() + 1, 1);
    title = ref.toLocaleDateString(loc, { month: 'long', year: 'numeric' });
    body = `<div class="dow">${dowNames.map((n) => `<span>${n}</span>`).join('')}</div><div class="month" id="calMonth">${grid.map((d) => {
      const g = by.get(K.dayKey(d));
      const cats = g ? [...new Set(g.list.map((e) => e.cat))].slice(0, 4) : [];
      return `<button class="day ${d.getMonth() !== ref.getMonth() ? 'out' : ''} ${sameDay(d, new Date()) ? 'today' : ''} ${sel && sameDay(d, sel) ? 'sel' : ''}" data-day="${K.dayKey(d)}">
        <span class="d">${d.getDate()}</span>${g?.credit ? `<span class="cr">${short(g.credit)}</span>` : ''}${g?.payment ? `<span class="pm">−${short(g.payment)}</span>` : ''}
        <span class="dots">${cats.map((c) => `<i style="background:${CAT[c]?.color}"></i>`).join('')}</span></button>`;
    }).join('')}</div>`;
  }
  const sum = K.totals(st.entries, from, to);
  const prev = mode === 'week' ? new Date(ref.getTime() - 7 * 864e5) : new Date(ref.getFullYear(), ref.getMonth() - 1, 15);
  const next = mode === 'week' ? new Date(ref.getTime() + 7 * 864e5) : new Date(ref.getFullYear(), ref.getMonth() + 1, 15);
  let dayList = '';
  if (sel) {
    const g = by.get(K.dayKey(sel));
    dayList = `<h2 id="dayTitle"><span data-ic="calendar-days"></span>${sel.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
      <div class="list" id="dayList">${g ? g.list.map((e) => entryRow(e)).join('') : `<div class="empty">${tt('noEntries')}</div>`}</div>`;
  }
  return `<div class="seg" style="margin-top:6px"><button data-goto="calendar/week/${K.dayKey(ref)}" aria-pressed="${mode === 'week'}" id="calWeekBtn"><span data-ic="calendar-range"></span>${tt('week')}</button><button data-goto="calendar/month/${K.dayKey(ref)}" aria-pressed="${mode !== 'week'}" id="calMonthBtn"><span data-ic="calendar-days"></span>${tt('month')}</button></div>
  <div class="calhead"><button data-goto="calendar/${mode}/${K.dayKey(prev)}" aria-label="prev"><span data-ic="chevron-left"></span></button><h3 id="calTitle">${title}</h3><button data-goto="calendar/${mode}/${K.dayKey(next)}" aria-label="next"><span data-ic="chevron-right"></span></button></div>
  <div class="sumline" id="calSum"><div class="r">${tt('creditShort')}<b>${K.inr(sum.credit)}</b></div><div class="g">${tt('paymentShort')}<b>${K.inr(sum.payment)}</b></div></div>
  ${body}${dayList}`;
}
const short = (n) => (n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : String(n));

function viewEntry() {
  const d = draft || (draft = { type: 'credit', amount: '', note: '', cat: 'other', catManual: false, custText: '', customerId: null, items: [], raw: '' });
  const c = d.customerId && cust(d.customerId);
  return `<h2><span data-ic="receipt"></span>${tt('newEntry')}</h2>
  ${pending?.kind === 'entry' ? `<div class="ask" id="askBox"><span data-ic="volume-2"></span>${tt('isRight')}</div>` : ''}
  <div class="form" id="entryForm">
    <div class="field"><label>${tt('customer')}</label>
      <div class="custpick"><span class="no ${c ? '' : 'ghost'}" id="eNo">${c ? c.no : d.newName ? K.nextNumber(st.customers) : '?'}</span><input id="eCust" value="${esc(c ? nameOf(c) : d.newName || d.custText || '')}" autocomplete="off"></div>
      <div class="note" id="eCustHint">${!c && d.newName ? '⊕ ' + tt('newWillBe') : ''}</div></div>
    <div class="seg typeseg"><button data-type="credit" aria-pressed="${d.type === 'credit'}"><span data-ic="arrow-up-right"></span>${tt('credit')}</button><button data-type="payment" aria-pressed="${d.type === 'payment'}"><span data-ic="arrow-down-left"></span>${tt('payment')}</button></div>
    <div class="field"><label>${tt('amount')}</label><div class="amountbox"><span>₹</span><input id="eAmt" inputmode="decimal" value="${d.amount ?? ''}" placeholder="0"></div></div>
    <div class="quick">${[10, 50, 100, 500].map((n) => `<button data-add="${n}">+${n}</button>`).join('')}</div>
    <div class="field"><label>${tt('item')}</label><input id="eNote" value="${esc(d.note)}" autocomplete="off"></div>
    <div class="catpick"><span id="eCatIc">${catBadge(d.cat)}</span><span class="nm" id="eCatNm">${esc(catLabel(d.cat, L()))}</span><button class="chip" id="eCatBtn">${tt('change')}</button></div>
    <div class="catgrid" id="eCatGrid" hidden>${CATEGORIES.map((k) => `<button data-cat="${k.id}" aria-pressed="${k.id === d.cat}">${catBadge(k.id, 'sm')}${esc(k.label[L()])}</button>`).join('')}</div>
    <div class="btns"><button class="btn sec" id="eCancel"><span data-ic="x"></span>${tt('cancel')}</button><button class="btn pri" id="okBtn"><span data-ic="check"></span>${tt('save')}</button></div>
  </div>`;
}
function viewRegister() {
  const d = draft || (draft = { name: '', nameDev: null, phone: '', lang: L() === 'en' ? 'en' : L() });
  return `<h2><span data-ic="user-plus"></span>${tt('register')}</h2>
  ${pending?.kind === 'register' ? `<div class="ask" id="askBox"><span data-ic="volume-2"></span>${tt('isRight')}</div>` : ''}
  <div class="form" id="regForm">
    <div style="display:flex;align-items:center;gap:16px"><span class="no big" id="rNo">${K.nextNumber(st.customers) ?? ''}</span><div style="font-weight:800;font-size:22px;color:var(--mute)">${tt('willGet')}</div></div>
    <div class="field"><label>${tt('name')}</label><input id="rName" value="${esc(d.nameDev || d.name)}" autocomplete="off"></div>
    <div class="field"><label>${tt('phone')}</label><input id="rPhone" type="tel" inputmode="tel" value="${esc(d.phone)}" autocomplete="off"></div>
    <div class="field"><label>${tt('replyLang')}</label><select id="rLang">${Object.entries({ hi: 'हिंदी', mr: 'मराठी', en: 'English' }).map(([k, v]) => `<option value="${k}" ${d.lang === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="btns"><button class="btn sec" id="rCancel"><span data-ic="x"></span>${tt('cancel')}</button><button class="btn pri" id="rOk"><span data-ic="check"></span>${tt('save')}</button></div>
  </div>`;
}

function wire(r) {
  const v = $('#view');
  $$('[data-cust]', v).forEach((b) => b.dataset.cust && (b.onclick = () => go('customer', { id: b.dataset.cust })));
  $$('[data-goto]', v).forEach((b) => (b.onclick = () => (location.hash = '#/' + b.dataset.goto)));
  $$('[data-go-cal]', v).forEach((b) => (b.onclick = () => go('calendar', { m: 'week', r: K.dayKey(new Date()), s: K.dayKey(new Date()) })));
  $$('[data-say]', v).forEach((b) => (b.onclick = () => handleText(b.dataset.say, 'tap')));
  $$('[data-day]', v).forEach((b) => (b.onclick = () => go('calendar', { m: r.a || 'month', r: r.b || K.dayKey(new Date()), s: b.dataset.day })));
  $$('[data-new-entry]', v).forEach((b) => (b.onclick = () => { draft = { type: b.dataset.newEntry, amount: '', note: '', cat: b.dataset.newEntry === 'payment' ? 'payment' : 'other', catManual: false, customerId: b.dataset.c, items: [], raw: '' }; go('entry'); setTimeout(() => $('#eAmt')?.focus(), 50); }));
  $$('[data-settings]', v).forEach((b) => (b.onclick = openSettings));
  $$('[data-remind]', v).forEach((b) => (b.onclick = () => openReminder(cust(b.dataset.remind))));
  if (r.name === 'entry') wireEntry();
  if (r.name === 'register') wireRegister();
}
function wireEntry() {
  const d = draft;
  const syncCust = () => {
    const txt = $('#eCust').value.trim(); d.custText = txt;
    const c = resolveCustomerText(txt);
    d.customerId = c?.id || null; d.newName = !c && txt && !/^\d+$/.test(txt) ? txt : null;
    $('#eNo').textContent = c ? c.no : d.newName ? K.nextNumber(st.customers) : '?';
    $('#eNo').classList.toggle('ghost', !c);
    $('#eCustHint').textContent = c ? `${nameOf(c)} · ${tt('balance')} ${K.inr(bal(c.id))}` : d.newName ? '⊕ ' + tt('newWillBe') : '';
  };
  const syncCat = () => { if (!d.catManual) d.cat = categorize({ type: d.type, items: d.items, note: d.note }); $('#eCatIc').innerHTML = catBadge(d.cat); $('#eCatNm').textContent = catLabel(d.cat, L()); $$('#eCatGrid button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cat === d.cat)); };
  $('#eCust').oninput = syncCust;
  $('#eAmt').oninput = () => (d.amount = $('#eAmt').value.replace(/[^\d.]/g, ''));
  $('#eNote').oninput = () => { d.note = $('#eNote').value; d.items = []; syncCat(); };
  $$('.typeseg button').forEach((b) => (b.onclick = () => { d.type = b.dataset.type; $$('.typeseg button').forEach((x) => x.setAttribute('aria-pressed', x === b)); syncCat(); }));
  $$('[data-add]').forEach((b) => (b.onclick = () => { d.amount = String((Number(d.amount) || 0) + Number(b.dataset.add)); $('#eAmt').value = d.amount; }));
  $('#eCatBtn').onclick = () => ($('#eCatGrid').hidden = !$('#eCatGrid').hidden);
  $$('#eCatGrid button').forEach((b) => (b.onclick = () => { d.cat = b.dataset.cat; d.catManual = true; syncCat(); $('#eCatGrid').hidden = true; }));
  $('#okBtn').onclick = () => commitEntry(d, L());
  $('#eCancel').onclick = () => cancelPending(L(), true);
  if (d.custText && !d.customerId && !d.newName) syncCust();
}
function wireRegister() {
  const d = draft;
  $('#rName').oninput = () => { const v = $('#rName').value.trim(); if (hasDevanagari(v)) { d.nameDev = v; d.name = latinName(v); } else { d.name = v; d.nameDev = null; } };
  $('#rPhone').oninput = () => (d.phone = $('#rPhone').value);
  $('#rLang').onchange = () => (d.lang = $('#rLang').value);
  $('#rOk').onclick = () => commitRegister(d, L());
  $('#rCancel').onclick = () => cancelPending(L(), true);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const latinName = (dev) => dev.split(/\s+/).map((w) => cap(translit(w))).join(' ');
function resolveCustomerText(txt) {
  if (!txt) return null;
  if (/^\d+$/.test(txt)) return K.byNumber(st.customers, txt);
  const exact = st.customers.find((c) => [c.name, c.nameDev].some((n) => n && n.toLowerCase() === txt.toLowerCase()));
  if (exact) return exact;
  const p = parseUtterance(txt, st.customers);
  return p.customer && !p.customer.isNew ? cust(p.customer.id) : null;
}

function searchCustomers(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  if (/^\d+$/.test(q)) return st.customers.filter((c) => String(c.no).startsWith(q) || (q.length >= 4 && c.phone?.includes(q))).sort((a, b) => a.no - b.no);
  const lat = hasDevanagari(q) ? translit(q) : q;
  return st.customers.filter((c) => [c.name, c.nameDev].some((n) => n && n.toLowerCase().includes(q)) || c.name.toLowerCase().replace(/[aeiou]/g, '').includes(lat.replace(/[aeiou]/g, '')) || c.name.toLowerCase().includes(lat));
}
function showResults() {
  const q = $('#q').value, res = searchCustomers(q).slice(0, 6), box = $('#results');
  box.innerHTML = res.map(customerRow).join('');
  box.hidden = !res.length;
  $$('[data-cust]', box).forEach((b) => (b.onclick = () => { clearSearch(); go('customer', { id: b.dataset.cust }); }));
}
function clearSearch() { $('#q').value = ''; $('#results').hidden = true; $('#q').blur(); }
function submitSearch() {
  const q = $('#q').value.trim(); if (!q) return;
  const first = searchCustomers(q)[0];
  clearSearch();
  handleText(q, 'type', first);
}

export async function handleText(text, via = 'type', searchHit = null) {
  lastVia = via;
  bubble(text, '');
  // A pending form that is missing a field accepts a bare answer ("120", "Ramesh", "7").
  if (pending?.kind === 'entry') {
    const bare = text.trim();
    const p = parseUtterance(bare, st.customers);
    if (!draft.amount && p.amount != null && !p.customer && p.intent !== 'confirm' && p.intent !== 'cancel') { draft.amount = String(p.amount); return reviewEntry(p.lang); }
    if (!draft.customerId && !draft.newName && p.intent !== 'confirm' && p.intent !== 'cancel') {
      const c = /^\d+$/.test(bare) ? K.byNumber(st.customers, bare) : p.customer && !p.customer.isNew ? cust(p.customer.id) : null;
      if (c) { draft.customerId = c.id; return reviewEntry(p.lang); }
    }
  }
  const cmd = interpret(text, st.customers, { uiLang: L() });
  const lang = cmd.lang;
  if (cmd.intent === 'confirm') return pending ? confirmPending(lang) : speak(K.notUnderstood(lang), lang);
  if (cmd.intent === 'cancel') return pending ? cancelPending(lang) : null;
  const c = cmd.customer && (cust(cmd.customer.id) || cmd.customer);
  switch (cmd.intent) {
    case 'entry': {
      draft = { type: cmd.type, amount: cmd.amount != null ? String(cmd.amount) : '', items: cmd.items || [], note: '', raw: text, customerId: c?.id || null, newName: !c ? cmd.guessName : null, catManual: false };
      draft.note = (cmd.items || []).map((i) => [i.qty, i.unit && i.unit !== 'pc' ? i.unit : null, i.name].filter((x) => x != null).join(' ')).join(', ');
      draft.cat = categorize({ type: draft.type, items: draft.items, note: draft.note, raw: text });
      pending = { kind: 'entry' };
      return reviewEntry(lang);
    }
    case 'register': {
      draft = { name: cmd.name || '', nameDev: cmd.nameDev, phone: cmd.phone || '', lang: cmd.lang, entry: cmd.entry || null };
      pending = cmd.name ? { kind: 'register' } : null;
      go('register');
      if (!cmd.name) { setTimeout(() => $('#rName')?.focus(), 50); return speak(t('name', lang) + '?', lang); }
      return ask(K.registerQuestion(cmd.nameDev || cmd.name, K.nextNumber(st.customers), lang), lang);
    }
    case 'balance':
      if (c) { go('customer', { id: c.id }); return speak(K.balanceReply(c, bal(c.id), lang), lang); }
      return offerRegister(cmd, lang);
    case 'open':
      if (c) { go('customer', { id: c.id }); return speak(K.openReply(c, bal(c.id), lang), lang); }
      return offerRegister(cmd, lang);
    case 'remind':
      if (c) { go('customer', { id: c.id }); const b = bal(c.id); if (b <= 0) return speak(K.balanceReply(c, b, lang), lang); openReminder(c); return speak(K.remindReply(c, b, lang), lang); }
      return offerRegister(cmd, lang);
    case 'undo': return doUndo(lang);
    case 'period': {
      const r = K.periodRange(cmd.period), tot = K.totals(st.entries, r.from, r.to);
      if (cmd.period === 'today') go('home'); else go('calendar', { m: cmd.period, r: K.dayKey(new Date()), s: K.dayKey(new Date()) });
      return speak(K.periodReply(cmd.period, tot, lang), lang);
    }
    case 'calendar': go('calendar', { m: 'month', r: K.dayKey(new Date()) }); return;
    case 'dues': go('customers', { s: 'due' }); return speak(K.duesReply(K.dues(st.customers, st.entries), lang), lang);
    case 'home': go('home'); return;
    case 'help': return speak(K.helpReply(lang), lang);
    case 'notfound': return speak(K.notFoundReply(cmd.no, lang), lang);
    default:
      if (searchHit) { go('customer', { id: searchHit.id }); return; }
      return speak(K.notUnderstood(lang), lang);
  }
}
function offerRegister(cmd, lang) {
  if (cmd.guessName) {
    draft = { name: cmd.guessDev ? latinName(cmd.guessDev) : cmd.guessName, nameDev: cmd.guessDev || null, phone: '', lang };
    pending = { kind: 'register' };
    go('register');
    return ask(K.unknownNameReply(cmd.guessDev || cmd.guessName, K.nextNumber(st.customers), lang), lang);
  }
  return speak(K.askCustomer(lang), lang);
}
function reviewEntry(lang) {
  go('entry');
  const d = draft, c = d.customerId && cust(d.customerId);
  if (!c && !d.newName) { setTimeout(() => $('#eCust')?.focus(), 50); return ask(K.askCustomer(lang), lang); }
  if (!d.amount) { setTimeout(() => $('#eAmt')?.focus(), 50); return ask(K.askAmount(lang), lang); }
  const who = c || { name: d.newName, nameDev: hasDevanagari(d.newName) ? d.newName : null, no: K.nextNumber(st.customers) };
  return ask(K.entryQuestion({ type: d.type, amount: Number(d.amount) }, who, !c, lang), lang);
}
function confirmPending(lang) {
  if (pending?.kind === 'entry') return commitEntry(draft, lang);
  if (pending?.kind === 'register') return commitRegister(draft, lang);
}
function cancelPending(lang, quiet = false) {
  pending = null; draft = null; go('home');
  if (!quiet) speak(K.cancelledReply(lang), lang); else toast(K.cancelledReply(lang));
}
function commitEntry(d, lang) {
  const amount = Number(d.amount);
  let c = d.customerId && cust(d.customerId);
  if (!c && !d.newName) return ask(K.askCustomer(lang), lang);
  if (!(amount > 0)) return ask(K.askAmount(lang), lang);
  const undo = { entryIds: [], customerId: null };
  if (!c) {
    const dev = hasDevanagari(d.newName);
    try { c = K.makeCustomer({ name: dev ? latinName(d.newName) : d.newName, nameDev: dev ? d.newName : null, lang }, st.customers); }
    catch (e) { return toast(e.message); }
    st.customers.push(c); undo.customerId = c.id;
  }
  const e = K.makeEntry({ type: d.type, amount, items: d.items || [], raw: d.raw || '', note: d.note || '' }, c.id);
  e.cat = d.catManual ? d.cat : e.cat;
  st.entries.push(e); undo.entryIds.push(e.id); undoStack.push(undo); save();
  pending = null; draft = null;
  go('customer', { id: c.id });
  return speak(K.savedReply(e, c, lang) + ' ' + K.nowDueReply(bal(c.id), lang), lang);
}
function commitRegister(d, lang) {
  if (!d.name && !d.nameDev) { $('#rName')?.focus(); return speak(t('name', lang) + '?', lang); }
  let c;
  try { c = K.makeCustomer({ name: d.name || d.nameDev, nameDev: d.nameDev, phone: d.phone, lang: d.lang || lang }, st.customers); } catch (e) { return toast(e.message); }
  st.customers.push(c);
  const undo = { entryIds: [], customerId: c.id };
  let extra = '';
  if (d.entry) { const e = K.makeEntry(d.entry, c.id); st.entries.push(e); undo.entryIds.push(e.id); extra = ' ' + K.savedReply(e, c, lang); }
  undoStack.push(undo); save();
  pending = null; draft = null;
  go('customer', { id: c.id });
  return speak(K.registeredReply(c, lang) + extra, lang);
}
function doUndo(lang) {
  const u = undoStack.pop() || lastEntryUndo();
  if (!u) return speak(K.undoReply(false, lang), lang);
  st.entries = st.entries.filter((e) => !u.entryIds.includes(e.id));
  if (u.customerId) st.customers = st.customers.filter((c) => c.id !== u.customerId);
  save(); render(); toast('↶ ' + tt('undo'));
  return speak(K.undoReply(true, lang), lang);
}
function lastEntryUndo() { // after a reload the stack is empty: undo the newest non-seed entry made today
  const e = [...st.entries].filter((x) => !x.id.startsWith('seed') && sameDay(x.at, new Date())).sort((a, b) => b.at.localeCompare(a.at))[0];
  return e ? { entryIds: [e.id], customerId: null } : null;
}

function openReminder(c) {
  if (!c) return;
  const b = bal(c.id), shop = st.settings.shop, link = K.upiLink({ vpa: st.settings.vpa, payee: shop, amount: Math.max(b, 0) });
  const text = K.reminderText(c, b, shop, link);
  sheet(`<h2 style="margin-top:0"><span data-ic="bell"></span><span class="no" style="min-width:48px;height:48px;font-size:24px">${c.no}</span>${esc(nameOf(c))}</h2>
    <div class="balbig red" style="margin-top:0"><span>${tt('balance')}</span><b>${K.inr(b)}</b></div>
    <p class="msg" id="remText">${esc(text)}</p><p class="note" style="overflow-wrap:anywhere">UPI: <code id="upiLink">${esc(link)}</code></p>
    <div class="btns"><a class="btn pri" id="remWa" href="${esc(K.whatsappLink(c.phone, text))}" target="_blank" rel="noopener"><span data-ic="message-circle"></span>${tt('whatsapp')}</a>
    <a class="btn brand" href="sms:${esc(c.phone || '')}?body=${encodeURIComponent(text)}"><span data-ic="send"></span>${tt('sms')}</a>
    <button class="btn sec" id="remCopy"><span data-ic="copy"></span>${tt('copy')}</button><button class="btn sec" id="remPlay"><span data-ic="volume-2"></span>${tt('play')}</button></div>
    <button class="btn sec" style="margin-top:12px" data-close><span data-ic="x"></span>${tt('close')}</button>`);
  $('#remCopy').onclick = async () => { try { await navigator.clipboard.writeText(text); } catch {} toast(tt('copied')); };
  $('#remPlay').onclick = () => speak(text, c.lang || 'hi');
}
function sheet(html) {
  const d = $('#sheet'); $('#sheetBody').innerHTML = html; paintIcons(d);
  $$('[data-close]', d).forEach((b) => (b.onclick = () => d.close()));
  if (!d.open) d.showModal();
}

function engineLabel() {
  const s = st.settings.stt || 'auto';
  if (s === 'browser') return '🎙 ' + tt('fallback');
  if (STT.wisprReady(cfg)) return '🎙 Wispr Flow';
  return `🎙 ${tt('fallback')} · ${tt('keyNotSet')}`;
}
function paintEngine() { const el = $('#engineChip'); if (el) el.textContent = engineLabel(); }
function openSettings() {
  const s = st.settings, keyState = cfg.wispr ? `<span class="keystate ok">✓ server key set (WISPR_API_KEY)</span>` : STT.browserKey() ? `<span class="keystate ok">✓ key saved in this browser</span>` : `<span class="keystate no">${tt('keyNotSet')}</span>`;
  sheet(`<div class="set"><h2 style="margin-top:0"><span data-ic="settings"></span>${tt('settings')}</h2>
    <div class="field"><label>${tt('shop')}</label><input id="sShop" value="${esc(s.shop)}"></div>
    <div class="field"><label>${tt('upi')}</label><input id="sVpa" value="${esc(s.vpa)}"></div>
    <div class="field"><label>${tt('voiceEngine')}</label><div class="radio">
      <label><input type="radio" name="stt" value="auto" ${(s.stt || 'auto') === 'auto' ? 'checked' : ''}> Auto: Wispr Flow if a key is set, else browser</label>
      <label><input type="radio" name="stt" value="wispr" ${s.stt === 'wispr' ? 'checked' : ''}> Wispr Flow API</label>
      <label><input type="radio" name="stt" value="browser" ${s.stt === 'browser' ? 'checked' : ''}> ${tt('fallback')}</label></div></div>
    <div class="field"><label>Wispr Flow API key · ${keyState}</label><input id="sKey" type="password" autocomplete="off" placeholder="${STT.browserKey() ? '•••••••• (saved)' : 'fl-…'}">
      <p class="note">Optional. Stored only in this browser (localStorage) and sent only to platform-api.wisprflow.ai. Or set WISPR_API_KEY in .env for the server proxy. Without a key, browser speech is used.</p>
      <button class="chip" id="sKeyClear">Remove key</button></div>
    <label class="toggle"><input type="checkbox" id="sSpeak" ${s.speak ? 'checked' : ''}> ${tt('speakBack')}</label>
    <label class="toggle"><input type="checkbox" id="sAuto" ${s.autoListen ? 'checked' : ''}> ${tt('autoListen')}</label>
    <div class="btns"><button class="btn sec" id="sExport"><span data-ic="download"></span>${tt('export')}</button><button class="btn sec" id="sReset"><span data-ic="refresh-ccw"></span>${tt('reset')}</button></div>
    <button class="btn sec" style="margin-top:12px;color:var(--red)" id="sWipe"><span data-ic="trash-2"></span>${tt('wipe')}</button>
    <button class="btn brand" style="margin-top:12px" id="sDone"><span data-ic="check"></span>${tt('close')}</button></div>`);
  $('#sDone').onclick = () => {
    s.shop = $('#sShop').value.trim() || s.shop; s.vpa = $('#sVpa').value.trim() || s.vpa;
    s.stt = $$('input[name=stt]').find((x) => x.checked)?.value || 'auto';
    s.speak = $('#sSpeak').checked; s.autoListen = $('#sAuto').checked;
    const k = $('#sKey').value.trim(); if (k) STT.setBrowserKey(k);
    save(); $('#sheet').close(); paintChrome(); render();
  };
  $('#sKeyClear').onclick = () => { STT.setBrowserKey(''); toast(tt('keyNotSet')); $('#sheet').close(); paintChrome(); };
  $('#sReset').onclick = () => { const keep = st.settings; st = K.freshState(); st.settings = { ...st.settings, lang: keep.lang }; undoStack.length = 0; save(); $('#sheet').close(); paintChrome(); go('home'); };
  $('#sWipe').onclick = () => { if (!confirm('Erase all customers and entries?')) return; st.customers = []; st.entries = []; undoStack.length = 0; save(); $('#sheet').close(); go('home'); };
  $('#sExport').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' })); a.download = `bolkhata-backup-${K.dayKey(new Date())}.json`; a.click(); };
}

let listening = false, provider = null;
function setMic(state) { const m = $('#mic'); m.classList.toggle('live', state === 'live'); m.classList.toggle('busy', state === 'busy'); $('#micLbl').textContent = state === 'live' ? tt('listening') : tt('speak'); }
function startListening(force) {
  if (listening) { provider?.stop(); return; }
  provider = force || STT.pickProvider(st.settings.stt || 'auto', cfg);
  if (provider.id === 'browser' && !STT.browserSupported()) { toast(tt('noMic'), 4000); $('#q').focus(); return; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  listening = true; setMic('live'); bubble(tt('listening'), '');
  const hints = st.customers.flatMap((c) => [c.name, c.nameDev].filter(Boolean));
  provider.start({
    lang: STT_TAG[L()], hints,
    onInterim: (txt) => bubble(txt || tt('listening'), ''),
    onFinal: (txt) => handleText(txt, 'voice'),
    onError: (e) => {
      if (e === 'key not set') { toast(`${tt('keyNotSet')} · ${tt('fallback')}`); listening = false; return setTimeout(() => startListening(STT.browserProvider()), 50); }
      toast('🎙 ' + e, 3500);
    },
    onEnd: () => { listening = false; setMic('idle'); },
  });
}

function paintChrome() {
  document.documentElement.lang = L();
  $('#shopName').textContent = st.settings.shop;
  $('#langs').innerHTML = Object.entries(LANGS).map(([k, v]) => `<button data-lang="${k}" aria-pressed="${k === L()}">${v}</button>`).join('');
  $$('#langs button').forEach((b) => (b.onclick = () => { st.settings.lang = b.dataset.lang; save(); paintChrome(); render(); }));
  $('#setBtn').innerHTML = icon('settings'); $('#sIc').innerHTML = icon('search'); $('#qGo').innerHTML = icon('chevron-right');
  $('#q').placeholder = tt('search');
  $$('[data-t]').forEach((el) => (el.textContent = tt(el.dataset.t)));
  paintIcons(); setMic(listening ? 'live' : 'idle'); paintEngine();
}
function init() {
  paintChrome();
  $('#brand').onclick = () => go('home');
  $('#setBtn').onclick = openSettings;
  $$('.dock .nav').forEach((b) => (b.onclick = () => { if (b.dataset.go === 'register') { draft = null; pending = null; } go(b.dataset.go); }));
  $('#mic').onclick = () => startListening();
  $('#q').addEventListener('input', showResults);
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitSearch(); } if (e.key === 'Escape') clearSearch(); });
  $('#qGo').onclick = submitSearch;
  document.addEventListener('click', (e) => { if (!e.target.closest('.searchwrap')) $('#results').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.target.closest('input,textarea,select,button,dialog')) { e.preventDefault(); startListening(); } });
  render();
  STT.serverConfig().then((c) => { cfg = c; paintEngine(); });
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  // "Open the app and start talking": if the mic is already allowed, start listening right away.
  if (st.settings.autoListen && navigator.permissions?.query && !navigator.webdriver) navigator.permissions.query({ name: 'microphone' }).then((p) => { if (p.state === 'granted' && STT.browserSupported()) startListening(); }).catch(() => {});
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
init();

// Test and demo hook: sends text through the same pipeline as the mic.
window.bolkhata = { hear: (txt) => handleText(txt, 'sim'), state: () => st, go, interpret: (x) => interpret(x, st.customers, { uiLang: L() }) };
