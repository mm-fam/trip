// The family trip page. Trip details load from the private backend only after the family passcode.
(function () {
'use strict';
const API_URL = (window.TRIP_CONFIG || {}).API_URL;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Falls back to memory when a browser blocks storage, so signing in still works for this visit.
const mem = {};
const store = {
  get: k => { try { const v = localStorage.getItem(k); return v === null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } },
  set: (k, v) => { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} },
  del: k => { delete mem[k]; try { localStorage.removeItem(k); } catch (e) {} }
};

function api(action, body, waitMs) {
  if (!API_URL) return Promise.reject(new Error('The page is not connected to its backend yet.'));
  const ctrl = window.AbortController ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), waitMs || 30000) : null;
  return fetch(API_URL, {
    signal: ctrl ? ctrl.signal : undefined,
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ action: action, token: store.get('tripToken') || '' }, body || {})),
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
  }).then(r => r.json().catch(() => { throw new Error('The trip server sent back something unexpected. Try again in a minute.'); }),
    e => { throw new Error(e && e.name === 'AbortError' ? 'The trip server is taking too long. Try again in a minute.' : 'Could not connect. Check your signal and try again.'); })
    .then(j => {
      if (timer) clearTimeout(timer);
      if (!j || !j.ok) { const e = new Error((j && j.error) || 'Something went wrong.'); e.auth = !!(j && j.auth); throw e; }
      return j;
    });
}

/* ---------- passcode gate ---------- */
(function () {
  const g = $('gatebulbs'); if (!g) return;
  const ns = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < 12; i++) {
    const x = 16 + i * 33, y = 6 + 18 * Math.sin(Math.PI * ((x % 100) / 100));
    const e = document.createElementNS(ns, 'ellipse');
    e.setAttribute('cx', x.toFixed(0)); e.setAttribute('cy', (y + 6).toFixed(0)); e.setAttribute('rx', '5'); e.setAttribute('ry', '7');
    e.setAttribute('fill', ['#ff4d5e', '#3fbf7f', '#ffffff'][i % 3]); g.appendChild(e);
  }
})();
function showGate(msg) {
  $('loading').hidden = true; $('shell').hidden = true; $('who').hidden = true; $('gate').hidden = false;
  $('gateerr').textContent = msg || ''; $('pass').value = ''; $('pass').focus();
}
function gateBusy(msg) {
  const f = $('gateform'), b = f.querySelector('button');
  f.classList.toggle('busy', !!msg); b.textContent = msg || 'Open';
}
$('gateform').addEventListener('submit', e => {
  e.preventDefault();
  if (!$('pass').value.trim()) { $('gateerr').textContent = 'Type the family passcode first.'; return; }
  $('gateerr').textContent = ''; gateBusy('Checking…');
  api('login', { passcode: $('pass').value }, 45000).then(r => {
    OFFLINE = false;
    store.set('tripToken', r.token); store.del('tripMe');
    if (r.content) opened(r); else start();
  }, err => { gateBusy(''); $('gateerr').textContent = err.message; });
});
$('lock').addEventListener('click', () => { store.del('tripToken'); store.del('tripPoster'); store.del('tripMe'); store.del('tripCopy'); location.hash = ''; showGate(''); });

/* ---------- state ---------- */
let C = null, U = {}, NAME = {}, ALL = [], S = { votes: {}, ticks: {}, ideas: [] };
const DRAFT = { kind: 'vote', q: '', o: ['', '', '', ''] };
const PARENT = () => me === 'dad' || me === 'mom';
function POLLS() {
  const all = Object.assign({}, C.polls);
  (S.ideas || []).forEach(i => { if (i.kind === 'vote' && i.status === 'live' && i.opts.length >= 2) all['u' + i.id] = { q: i.q, by: i.person, opts: i.opts.map((o, n) => ['o' + (n + 1), o, '']) }; });
  return all;
}
let me = 'all';
let OFFLINE = false;
// Trip mode: once we're traveling, the site leads with today and tomorrow and puts packing away.
const TRIP = () => !!(U && U.mode === 'trip');
const nyDay = () => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date());
function todayIdx() {
  const i = C.days.findIndex(d => d.d === nyDay()); if (i >= 0) return i;
  return Date.now() < Date.parse(C.takeoffUtc) ? 0 : C.days.length - 1;
}
function pollActive(id) {
  if (!TRIP()) return true;
  const p = POLLS()[id]; if (!p || !p.day) return true;
  return C.days.findIndex(d => d.id === p.day) >= todayIdx();
}
const forMe = w => me === 'all' || w.includes(me);
// Shared to-dos (and one-person ones) are ticked once; everything else is ticked per person.
const todoKey = t => (t.shared || t.w.length === 1 || me === 'all') ? 'todo|' + t.id : 'todo|' + me + '|' + t.id;
function whoTxt(w) {
  if (w.length === ALL.length) return 'Everyone';
  if (w.join() === 'dad,mom') return 'Mom and Dad';
  if (w.join() === 'cecilia,gianna') return 'Cecilia and Gianna';
  return w.map(x => NAME[x] || '').join(' and ');
}
function note(t) { $('savemode').textContent = t; }
function applyState(st) { if (st && st.votes && st.ticks) { S = { votes: st.votes, ticks: st.ticks, ideas: Array.isArray(st.ideas) ? st.ideas : [] }; saveCopy(); } }
// Keep a copy on this phone after sign-in, so the trip opens at sea without internet. Lock this phone removes it.
function saveCopy() { if (C && store.get('tripToken')) store.set('tripCopy', JSON.stringify({ content: C, state: S, at: Date.now() })); }
function savedCopy() { try { const c = JSON.parse(store.get('tripCopy') || 'null'); return c && c.content && c.state ? c : null; } catch (e) { return null; } }
const offlineMsg = 'No internet right now, so this is the copy saved on this phone. Votes and ticks will work again once you are online.';
function handleErr(err) { if (err.auth) { store.del('tripToken'); showGate('Please enter the passcode again.'); } else note(err.message + ' Your last change may not have saved.'); }
function setVote(poll, person, choice) {
  if (OFFLINE) { note(offlineMsg); rerender(); return; }
  S.votes[poll + '|' + person] = choice || undefined; rerender();
  api('vote', { poll, person, choice: choice || '' }).then(r => { applyState(r.state); note('Saved for the family.'); rerender(); }, handleErr);
}
function setTick(k, done) {
  if (OFFLINE) { note(offlineMsg); rerender(); return; }
  if (done) S.ticks[k] = true; else delete S.ticks[k]; rerender();
  api('tick', { key: k, done: !!done }).then(r => { applyState(r.state); note('Saved for the family.'); rerender(); }, handleErr);
}

/* ---------- people ---------- */
function drawPeople() {
  $('people').innerHTML = '<span class="who-label">Who is using this phone?</span>' + C.people
    .map(([k, n]) => `<button type="button" data-me="${esc(k)}" aria-pressed="${me === k}">${esc(n)}</button>`).join('');
}
$('people').addEventListener('click', e => {
  const b = e.target.closest('button[data-me]'); if (!b) return;
  me = b.dataset.me; store.set('tripMe', me); drawPeople(); $('people').hidden = true; render();
});
$('mebtn').addEventListener('click', () => { $('people').hidden = !$('people').hidden; });

/* ---------- pieces ---------- */
const steps = a => `<ol class="steps">${a.map(([t, s]) => `<li><span class="t">${esc(t)}</span><span>${esc(s)}</span></li>`).join('')}</ol>`;
function pollHTML(id, showDay) {
  const p = POLLS()[id]; if (!p) return ''; const day = C.days.find(d => d.id === p.day);
  const counts = {};
  ALL.forEach(x => { const c = S.votes[id + '|' + x]; if (c) (counts[c] = counts[c] || []).push(x); });
  const total = Object.values(counts).reduce((a, b) => a + b.length, 0);
  const mine = me !== 'all' ? S.votes[id + '|' + me] : null;
  const show = !!mine;
  return `<div class="poll" data-poll="${esc(id)}"><h3>${esc(p.q)}</h3><div class="when">${showDay ? (day ? `<a href="#day-${day.id}">${day.dow} ${day.d} · ${esc(day.title)}</a> · ` : p.by ? `Suggested by ${esc(NAME[p.by] || '')} · ` : 'Any day · ') : ''}${total} of ${ALL.length} voted</div>
  ${p.opts.map(([k, l, s]) => { const v = show ? (counts[k] || []) : []; return `<button type="button" class="opt" data-opt="${esc(k)}" aria-pressed="${mine === k}"><i class="bar2" style="width:${show && total ? 100 * v.length / ALL.length : 0}%"></i><span>${esc(l)}${s ? `<small>${esc(s)}</small>` : ''}${v.length ? `<span class="voters">${v.map(x => esc(NAME[x])).join(', ')}</span>` : ''}</span><span class="n">${v.length || ''}</span></button>`; }).join('')}
  <div class="status">${me === 'all' ? 'Tap your name at the top to vote.' : show ? `Voting as ${esc(NAME[me])}. Tap your pick again to take it back.` : 'Results stay hidden until you vote. No peeking!'}</div></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('.opt'); if (!b) return;
  const id = b.closest('[data-poll]').dataset.poll;
  if (me === 'all') { b.closest('.poll').querySelector('.status').textContent = 'Pick who you are at the top first, then vote.'; return; }
  const k = b.dataset.opt; setVote(id, me, S.votes[id + '|' + me] === k ? null : k);
});
function checkList(title, items, keyFn) {
  const vis = items.filter(it => forMe(it.w)); if (!vis.length) return '';
  const isDone = it => { const k = keyFn(it); return k !== null && !!S.ticks[k]; };
  const open = vis.filter(it => !isDone(it)), done = vis.filter(isDone);
  const row = it => {
    const k = keyFn(it); const dis = k === null;
    return `<li><label><input type="checkbox" data-k="${dis ? '' : esc(k)}" ${!dis && S.ticks[k] ? 'checked' : ''} ${dis ? 'disabled' : ''}><span>${esc(it.txt)}<span class="tagline">${esc(whoTxt(it.w))}${it.shared ? ' · one tick for both' : ''}${it.due ? ` · <span class="due">${esc(it.due)}</span>` : ''}</span></span></label></li>`;
  };
  // A stable id per list, so a Done section you opened stays open when the page refreshes.
  const id = 'done-' + (title || keyFn(vis[0]) || 'list').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `<div class="panel">${title ? `<h3>${esc(title)}</h3>` : ''}<div class="prog"><i style="width:${100 * done.length / vis.length}%"></i></div>`
    + (open.length ? `<ul class="check">${open.map(row).join('')}</ul>` : '<p class="small alldone">All done!</p>')
    + (done.length ? `<details class="acc donebox" id="${esc(id)}"><summary>Done (${done.length})</summary><div class="in"><ul class="check">${done.map(row).join('')}</ul><p class="small">Untick anything to move it back.</p></div></details>` : '')
    + '</div>';
}
document.addEventListener('change', e => { const c = e.target.closest('.check input'); if (!c || !c.dataset.k) return; setTick(c.dataset.k, c.checked); });

/* ---------- views ---------- */
const app = $('app');
function lights() {
  return `<svg class="lights" viewBox="0 0 1200 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 6 Q150 30 300 6 T600 6 T900 6 T1200 6" stroke="#1d5a40" stroke-width="2" fill="none"/>${Array.from({ length: 24 }, (_, i) => { const x = 25 + i * 48.6; const y = 6 + 18 * Math.sin(Math.PI * ((x % 300) / 300)); const c = ['#ff4d5e', '#3fbf7f', '#ffffff'][i % 3]; return `<ellipse cx="${x.toFixed(0)}" cy="${(y + 6).toFixed(0)}" rx="5" ry="7" fill="${c}"/>`; }).join('')}</svg>`;
}
const packKey = (g, i) => `pack|${me}|${g.h.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12)}-${i}`;
function myStats() {
  const todos = C.todo.filter(t => forMe(t.w)), tDone = todos.filter(t => S.ticks[todoKey(t)]).length;
  let pAll = 0, pDone = 0;
  if (me !== 'all') C.pack.forEach(g => g.items.forEach(([txt, w], i) => { if (w.includes(me)) { pAll++; if (S.ticks[packKey(g, i)]) pDone++; } }));
  const polls = Object.keys(POLLS()).filter(pollActive), vOpen = me === 'all' ? polls.length : polls.filter(p => !S.votes[p + '|' + me]).length;
  return { todos, tDone, pAll, pDone, vOpen, vAll: polls.length };
}
const bar = (n, d) => `<div class="prog"><i style="width:${d ? 100 * n / d : 0}%"></i></div>`;
function picker(title) {
  return `<div class="picker"><h2>${esc(title)}</h2><div class="pick">${C.people.map(([k, n]) => `<button type="button" data-me="${esc(k)}">${esc(n)}</button>`).join('')}</div><p class="small">This phone remembers who you are. Change it anytime from the name at the top.</p></div>`;
}
function dayCard(d, label) {
  return `<a class="panel daycard k-${esc(d.k)}" href="#day-${esc(d.id)}"><span class="tagline">${esc(label)} · ${esc(d.dow)} ${esc(d.d)}</span><h2>${esc(d.title)}</h2><p>${esc(d.sub)}</p><span class="go">Open the plan →</span></a>`;
}
function tripHome(st) {
  const i = todayIdx(), today = C.days[i], next = C.days[i + 1];
  const onTrip = C.todo.filter(t => t.group === 'On the trip' && forMe(t.w));
  return `<div class="lists">${dayCard(today, 'Today')}${next ? dayCard(next, 'Tomorrow') : ''}</div>
   ${st.vOpen ? `<p class="note mt"><a href="#votes">You have ${st.vOpen} ${st.vOpen === 1 ? 'vote' : 'votes'} still open for the days ahead.</a></p>` : ''}
   ${onTrip.length ? `<h2 class="mt">On the trip</h2>${checkList('', onTrip, t => todoKey(t))}` : ''}
   <h2 class="mt">Handy</h2>
   <div class="more">
    <a href="#menus"><b>Dinner menus</b><span>All three restaurants</span></a>
    <a href="#food"><b>Food, coffee and treats</b><span>What's included and what costs extra</span></a>
    <a href="#explore"><b>Ports</b><span>What a port day is like</span></a>
   </div>`;
}
function home() {
  const st = myStats();
  const poster = store.get('tripPoster');
  const next = st.todos.filter(t => !S.ticks[todoKey(t)]).slice(0, 3);
  return `<header class="hero">${lights()}
  ${poster ? `<button type="button" class="art" id="art" aria-label="Open our family poster"><img src="${poster}" alt=""></button>` : ''}
  <div class="wrap"><div class="copy">
   <div class="kicker">${esc(U.kicker)}</div>
   <h1>${me === 'all' ? esc(U.title) : `Hi, ${esc(NAME[me])}!`}</h1>
   <p class="lede">${esc(U.lede)}</p>
   <div class="count"><div><b id="cd">–</b><span>days</span></div><div><b id="ch">–</b><span>hours</span></div><div><b id="cm">–</b><span>minutes</span></div></div>
   <p class="small" id="cnote">${esc(U.cnote)}</p>
   ${poster ? '<button type="button" class="seeposter" id="seeposter">See our family poster</button>' : ''}
  </div></div></header>
  <section><div class="wrap">
  ${me === 'all' ? picker('Who are you?') : TRIP() ? tripHome(st) : `
   <div class="cards3">
    <a class="stat" href="#votes"><b>${st.vOpen}</b><span>${st.vOpen === 1 ? 'vote' : 'votes'} waiting for you</span>${bar(st.vAll - st.vOpen, st.vAll)}</a>
    <a class="stat" href="#pack"><b>${st.pDone}/${st.pAll}</b><span>packed</span>${bar(st.pDone, st.pAll)}</a>
    <a class="stat" href="#pack"><b>${st.tDone}/${st.todos.length}</b><span>to-dos done</span>${bar(st.tDone, st.todos.length)}</a>
   </div>
   ${next.length ? `<h2 class="mt">Up next for you</h2>${checkList('', next, t => todoKey(t))}` : '<p class="note">All your to-dos are done. Nice work!</p>'}`}
   <h2 class="mt">What's new</h2>
   <div class="lists">${(U.news || []).map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div>
  </div></section>`;
}
const vhead = (title, sub, c, back) => `<div class="vhead" style="--c:${c || 'var(--red)'}"><div class="wrap">${back ? `<a class="back" href="${back[0]}">← ${back[1]}</a>` : ''}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
const COLORS = { fly: 'var(--red)', embark: 'var(--gold)', sea: 'var(--sea)', port: 'var(--green)', nye: '#b8c4cc', home: 'var(--red)' };
function daysView() {
  const vOpen = d => (d.polls || []).filter(p => me === 'all' || !S.votes[p + '|' + me]).length;
  return vhead(esc(U.daysHeading), 'Tap a day for the plan, times and that day\'s vote.', 'var(--green)') + `<section><div class="wrap">
   <div class="cal">${C.days.map(d => { const n = vOpen(d); return `<a class="tile k-${esc(d.k)}" href="#day-${esc(d.id)}"><span class="dt"><b>${esc(d.d.split(' ')[1])}</b>${esc(d.dow)} · ${esc(d.d.split(' ')[0])}</span><h3>${esc(d.title)}</h3><span class="sub">${esc(d.sub)}</span><span class="chips">${n ? `<span class="chip vote">${n} vote${n > 1 ? 's' : ''} open</span>` : ''}${d.k === 'port' ? '<span class="chip">Port</span>' : d.k === 'sea' || d.k === 'nye' ? '<span class="chip">Sea day</span>' : '<span class="chip">Travel</span>'}</span></a>`; }).join('')}</div>
  </div></section>`;
}
function dayView(id) {
  const i = C.days.findIndex(d => d.id === id); if (i < 0) return daysView();
  const d = C.days[i], pr = C.days[i - 1], nx = C.days[i + 1];
  const todos = C.todo.filter(t => forMe(t.w) && (d.todoDue ? t.due.indexOf(d.todoDue) >= 0 : false));
  const polls = d.polls || [];
  return vhead(`${esc(d.dow)} ${esc(d.d)}: ${esc(d.title)}`, esc(d.sub), COLORS[d.k], ['#days', 'All days']) + `<section><div class="wrap">
  ${polls.length ? `<details class="acc" open><summary>Family vote</summary><div class="in">${polls.map(p => pollHTML(p)).join('')}</div></details>` : ''}
  ${d.secs.map((s, j) => `<details class="acc" ${j === 0 || !polls.length ? 'open' : ''}><summary>${esc(s.h)}</summary><div class="in">${s.steps ? steps(s.steps) : s.html}</div></details>`).join('')}
  ${todos.length ? `<details class="acc" open><summary>To-dos today</summary><div class="in">${checkList('', todos, t => todoKey(t))}</div></details>` : ''}
  ${d.k !== 'fly' && d.k !== 'home' ? `<p class="note">${esc(U.dayNote)} <a href="#menus">See the menus</a> · <a href="#food">Food, coffee and treats</a>${d.k === 'port' && U.portGuide ? ' · <a href="#explore">What a port day is like</a>' : ''}</p>` : ''}
  <div class="pager">${pr ? `<a href="#day-${pr.id}">← ${esc(pr.dow)} ${esc(pr.d)}</a>` : '<span></span>'}${nx ? `<a href="#day-${nx.id}">${esc(nx.dow)} ${esc(nx.d)} →</a>` : '<span></span>'}</div>
  </div></section>`;
}
function packView() {
  const st = myStats();
  const todoLists = U.todoGroups.map(h => checkList(h, C.todo.filter(t => t.group === h), t => todoKey(t))).join('');
  const packing = me === 'all' ? picker('Whose packing list?')
    : `<div class="lists">${C.pack.map(g => checkList(g.h, g.items.map(([txt, w], i) => ({ txt, w, due: '', i })), it => packKey(g, it.i))).join('')}</div>`;
  return vhead('Pack and prep', me === 'all' ? "Everyone's to-dos. Pick your name for your own packing list." : `${esc(NAME[me])}: ${st.pDone} of ${st.pAll} packed, ${st.tDone} of ${st.todos.length} to-dos done.`, 'var(--green)') + `<section><div class="wrap">
  <h2>To-dos</h2><div class="lists">${todoLists || '<p>Nothing on your list.</p>'}</div>
  <h2 class="mt">Packing</h2><p>${esc(U.packIntro)}</p>
  ${(U.shipHas || []).length ? `<details class="acc" id="shiphas"><summary>Already in our room</summary><div class="in"><ul class="dots">${U.shipHas.map(([h, t]) => `<li><b>${esc(h)}:</b> ${esc(t)}</li>`).join('')}</ul></div></details>` : ''}
  ${(U.leaveHome || []).length ? `<details class="acc" id="leavehome"><summary>Leave these at home</summary><div class="in"><ul class="dots">${U.leaveHome.map(([h, t]) => `<li><b>${esc(h)}:</b> ${esc(t)}</li>`).join('')}</ul></div></details>` : ''}
  ${packing}
  ${U.packSources ? `<p class="note">${esc(U.packSources)}</p>` : ''}
  </div></section>`;
}
function votesView() {
  const st = myStats();
  return vhead('Family votes', me === 'all' ? 'Pick your name at the top, then vote.' : (st.vOpen ? `${esc(NAME[me])}, you have ${st.vOpen} of ${st.vAll} left to vote on.` : `${esc(NAME[me])}, you've voted on everything. Change a vote anytime.`), 'var(--red)') + votesBody() + suggestBox() + '</div></section>';
}
function votesBody() {
  const ids = Object.keys(POLLS());
  if (me === 'all') return '<section><div class="wrap">' + ids.map(p => pollHTML(p, true)).join('');
  const open = ids.filter(p => pollActive(p) && !S.votes[p + '|' + me]), done = ids.filter(p => !pollActive(p) || S.votes[p + '|' + me]);
  return '<section><div class="wrap">' + (open.length ? open.map(p => pollHTML(p, true)).join('') : '<p class="note">Nothing left to vote on. New votes may show up, so check back.</p>')
    + (done.length ? `<details class="acc mt" id="voted"><summary>${TRIP() ? 'Voted or already past' : 'Already voted'} (${done.length})</summary><div class="in">${done.map(p => pollHTML(p, true)).join('')}</div></details>` : '');
}
function exploreView() {
  const ports = C.days.filter(d => d.k === 'port');
  return vhead('Explore', 'The ship, the food, the ports and the dinner menus.', 'var(--gold)') + `<section><div class="wrap">
  <div class="more">
   <a href="#menus"><b>Dinner menus</b><span>Plaza de Coco, Worlds of Marvel, 1923</span></a>
   <a href="#food"><b>Food, coffee and treats</b><span>What's included and what costs extra</span></a>
   <a href="#open"><b>Still open</b><span>What we're waiting on</span></a>
   ${TRIP() ? '<a href="#pack"><b>Packing lists</b><span>Done, but here if you need them</span></a>' : ''}
  </div>
  <h2 class="mt">On the ship</h2>
  <div class="lists">${(U.ship || []).map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div>
  <h2 class="mt" id="ports">Ports</h2>
  ${U.portGuide ? `<details class="acc" id="portguide" open><summary>What a port day is like</summary><div class="in"><p>${esc(U.portGuide.intro)}</p><ul class="dots">${U.portGuide.items.map(([h, t]) => `<li><b>${esc(h)}:</b> ${esc(t)}</li>`).join('')}</ul></div></details>` : ''}
  <div class="cal">${ports.map(d => `<a class="tile k-port" href="#day-${esc(d.id)}"><span class="dt"><b>${esc(d.d.split(' ')[1])}</b>${esc(d.dow)} · ${esc(d.d.split(' ')[0])}</span><h3>${esc(d.title)}</h3><span class="sub">${esc(d.sub)}</span></a>`).join('')}</div>
  </div></section>`;
}
const BACK_EX = ['#explore', 'Explore'];
// One dish per line. Older content sent each course as one comma-separated line.
const dishes = v => `<ul class="dots dishes">${(Array.isArray(v) ? v : String(v || '').split(', ')).filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
function menusView() {
  return vhead('Dinner menus', esc(U.menusSub), 'var(--red)', BACK_EX) + `<section><div class="wrap">
  ${C.menus.map((r, i) => `<details class="acc" ${i === 0 ? 'open' : ''}><summary>${esc(r.name)}</summary><div class="in"><p>${esc(r.about)}</p>${r.nights.map(n => `<div class="menu panel" style="margin-bottom:10px"><h3>${esc(n.n)}</h3><h4>Starters</h4>${dishes(n.apps)}<h4>Soups and salads</h4>${dishes(n.soup)}<h4>Mains</h4>${dishes(n.mains)}${(n.dess && n.dess.length) ? `<h4>Desserts</h4>${dishes(n.dess)}` : ''}<h4>Kids' menu</h4>${dishes(n.kids)}</div>`).join('')}</div></details>`).join('')}
  <p class="note">${esc(U.menusNote)}</p></div></section>`;
}
function foodView() {
  if (!C.spots) return vhead('Hungry?', 'Where to get food anytime, without waiting for dinner.', 'var(--green)', BACK_EX) + `<section><div class="wrap"><div class="lists">${C.food.map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div></div></section>`;
  const card = x => `<div class="panel spot"><span class="tag ${x.c === 'inc' ? 'inc' : 'extra'}">${x.c === 'inc' ? 'Included' : 'Extra cost'}</span><h3>${esc(x.n)}</h3><p>${esc(x.t)}</p></div>`;
  return vhead('Food, coffee and treats', 'What\'s included and what costs extra.', 'var(--green)', BACK_EX) + `<section><div class="wrap">
  <h2>Included</h2><div class="lists">${C.spots.filter(x => x.c === 'inc').map(card).join('')}</div>
  <h2 class="mt">Costs extra</h2><div class="lists">${C.spots.filter(x => x.c !== 'inc').map(card).join('')}</div>
  ${U.spotsNote ? `<p class="note mt">${esc(U.spotsNote)}</p>` : ''}</div></section>`;
}
function openView() { return vhead('Still open', "What we're still waiting on.", 'var(--sea)', BACK_EX) + `<section><div class="wrap"><div class="lists">${C.open.map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div></div></section>`; }

const TAB_OF = { today: 'pack', trip: 'trip', votes: 'votes', pack: 'pack', todo: 'pack', days: 'days', explore: 'explore', menus: 'explore', food: 'explore', open: 'explore' };
function render() {
  const h = (location.hash || '#trip').slice(1);
  let html, tab;
  if (h === 'today' && C) { html = dayView(C.days[todayIdx()].id); tab = 'pack'; }
  else if (h.startsWith('day-')) { html = dayView(h.slice(4)); tab = 'days'; }
  else { html = ({ votes: votesView, pack: packView, todo: packView, days: daysView, explore: exploreView, menus: menusView, food: foodView, open: openView }[h] || home)(); tab = TAB_OF[h] || 'trip'; }
  app.innerHTML = (OFFLINE ? `<p class="offline">${esc(offlineMsg)}</p>` : '') + html;
  const pt = document.querySelector('#tabs [data-tab=pack]');
  if (pt) { pt.setAttribute('href', TRIP() ? '#today' : '#pack'); pt.querySelector('span').textContent = TRIP() ? 'Today' : 'Pack'; }
  document.querySelectorAll('#tabs a').forEach(x => x.setAttribute('aria-current', x.dataset.tab === tab ? 'page' : 'false'));
  const vb = document.querySelector('#tabs [data-tab=votes] .badge'); const n = C ? myStats().vOpen + (PARENT() ? (S.ideas || []).filter(i => i.status === 'new').length : 0) : 0;
  if (vb) { vb.textContent = me !== 'all' && n ? String(n) : ''; vb.hidden = !(me !== 'all' && n); }
  $('mebtn').textContent = me === 'all' ? 'Who are you?' : NAME[me];
  tick();
}
function rerender() {
  const y = scrollY; const open = {}; document.querySelectorAll('details.acc').forEach((d, i) => { open[d.id || i] = d.open; });
  render(); document.querySelectorAll('details.acc').forEach((d, i) => { const k = d.id || i; if (open[k] !== undefined) d.open = open[k]; }); scrollTo(0, y);
}
addEventListener('hashchange', () => { if (C) { render(); scrollTo(0, 0); } });
document.addEventListener('click', e => {
  const b = e.target.closest('.pick button[data-me]'); if (!b) return;
  me = b.dataset.me; store.set('tripMe', me); drawPeople(); rerender();
});

function askWho() {
  $('shell').hidden = true; $('who').hidden = false;
  $('whopick').innerHTML = C.people.map(([k, n]) => `<button type="button" data-who="${esc(k)}">${esc(n)}</button>`).join('');
}
$('whopick').addEventListener('click', e => {
  const b = e.target.closest('button[data-who]'); if (!b || !NAME[b.dataset.who]) return;
  me = b.dataset.who; store.set('tripMe', me); drawPeople();
  $('who').hidden = true; $('shell').hidden = false; location.hash = ''; render(); scrollTo(0, 0);
});

/* ---------- suggestions ---------- */
const IDEA_STATUS = { new: 'Waiting for Mom or Dad', live: 'Now a family vote', done: 'Seen by Mom or Dad' };
function suggestBox() {
  const mine = (S.ideas || []).filter(i => i.person === me).slice().reverse();
  const toReview = PARENT() ? (S.ideas || []).filter(i => i.status === 'new') : [];
  const d = DRAFT, isVote = d.kind === 'vote';
  return `${toReview.length ? `<div class="panel mt" id="review"><h2>Suggestions to look at (${toReview.length})</h2>${toReview.map(i => `<div class="idea"><b>${esc(i.q)}</b>${i.opts.length ? `<ul class="dots">${i.opts.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}<span class="tagline">${i.kind === 'vote' ? 'Vote' : 'Idea'} from ${esc(NAME[i.person] || '')}</span><div class="row">${i.kind === 'vote' ? `<button type="button" class="btn" data-review="${esc(i.id)}" data-d="live">Make it a vote</button>` : ''}<button type="button" class="btn ghost" data-review="${esc(i.id)}" data-d="done">${i.kind === 'vote' ? 'Not this time' : 'Got it'}</button></div></div>`).join('')}</div>` : ''}
  <details class="acc mt" id="suggest"><summary>Suggest a vote or an idea</summary><div class="in">
   <form id="sugform" autocomplete="off">
    <div class="seg" role="radiogroup" aria-label="What kind"><label><input type="radio" name="kind" value="vote" ${isVote ? 'checked' : ''}> A family vote</label><label><input type="radio" name="kind" value="idea" ${isVote ? '' : 'checked'}> An idea for the trip</label></div>
    <label class="fld">${isVote ? 'Your question' : 'Your idea'}<input name="q" maxlength="${isVote ? 120 : 300}" value="${esc(d.q)}" placeholder="${isVote ? 'Which pool first on Sunday?' : 'Can we go to the top deck at night?'}"></label>
    ${isVote ? d.o.map((v, n) => `<label class="fld">Choice ${n + 1}${n > 1 ? ' (if you want)' : ''}<input name="o${n}" maxlength="60" value="${esc(v)}"></label>`).join('') : ''}
    <button type="submit" class="btn">Send to the family</button>
    <p class="small">${isVote ? 'Mom or Dad turns it into a vote for everyone.' : 'Mom and Dad will see it.'}</p>
    <p class="status" id="sugmsg" role="status"></p>
   </form>
   ${mine.length ? `<h3 class="mt">Your suggestions</h3><ul class="check">${mine.map(i => `<li><label><span>${esc(i.q)}<span class="tagline">${IDEA_STATUS[i.status]}</span></span></label></li>`).join('')}</ul>` : ''}
  </div></details>`;
}
document.addEventListener('input', e => {
  const f = e.target.closest('#sugform'); if (!f) return;
  const n = e.target.name;
  if (n === 'q') DRAFT.q = e.target.value; else if (/^o[0-3]$/.test(n)) DRAFT.o[+n[1]] = e.target.value;
});
document.addEventListener('change', e => {
  if (e.target.closest('#sugform') && e.target.name === 'kind') { DRAFT.kind = e.target.value; rerender(); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('#sugform'); if (!f) return;
  e.preventDefault();
  const msg = $('sugmsg'), b = f.querySelector('button[type=submit]');
  if (me === 'all') { msg.textContent = 'Pick who you are at the top first.'; return; }
  const q = DRAFT.q.trim(), opts = DRAFT.kind === 'vote' ? DRAFT.o.map(x => x.trim()).filter(Boolean) : [];
  if (q.length < 3) { msg.textContent = 'Type a little more first.'; return; }
  if (DRAFT.kind === 'vote' && opts.length < 2) { msg.textContent = 'Add at least two choices.'; return; }
  b.disabled = true; msg.textContent = 'Sending…';
  api('suggest', { person: me, kind: DRAFT.kind, q, opts }).then(r => {
    DRAFT.q = ''; DRAFT.o = ['', '', '', '']; applyState(r.state); rerender();
    const m = $('sugmsg'); if (m) m.textContent = 'Sent! You can see it under Your suggestions.';
  }, err => { b.disabled = false; if (err.auth) handleErr(err); else msg.textContent = err.message; });
});
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-review]'); if (!b || !PARENT()) return;
  b.disabled = true;
  api('review', { person: me, id: b.dataset.review, decision: b.dataset.d }).then(r => { applyState(r.state); rerender(); note(b.dataset.d === 'live' ? 'It is now a family vote.' : 'Saved.'); }, err => { b.disabled = false; handleErr(err); });
});

/* ---------- poster lightbox ---------- */
document.addEventListener('click', e => {
  if (!e.target.closest('#art, #seeposter')) return;
  const p = store.get('tripPoster'); if (!p) return;
  $('lbimg').src = p; const d = $('lb');
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
});
$('lbclose').addEventListener('click', () => $('lb').close ? $('lb').close() : $('lb').removeAttribute('open'));
$('lb').addEventListener('click', e => { if (e.target === $('lb')) $('lb').close(); });

/* ---------- countdown ---------- */
function tick() {
  const cd = $('cd'); if (!cd || !C) return;
  const ms = Date.parse(C.takeoffUtc) - Date.now();
  if (ms <= 0) { document.querySelector('.count').innerHTML = "<div><b>Bon voyage!</b><span>We're on our way</span></div>"; $('cnote').textContent = ''; return; }
  cd.textContent = Math.floor(ms / 864e5); $('ch').textContent = Math.floor(ms % 864e5 / 36e5); $('cm').textContent = Math.floor(ms % 36e5 / 6e4);
}
setInterval(tick, 30000);

/* ---------- search ---------- */
const strip = s => String(s).replace(/<[^>]+>/g, ' ');
let IDX = [];
function buildIndex() {
  IDX = [];
  C.days.forEach(d => {
    IDX.push({ t: `${d.dow} ${d.d}: ${d.title}`, s: d.sub, h: '#day-' + d.id, x: d.title + ' ' + d.sub });
    d.secs.forEach(s => IDX.push({ t: s.h, s: `${d.dow} ${d.d}`, h: '#day-' + d.id, x: s.h + ' ' + (s.steps ? s.steps.flat().join(' ') : strip(s.html)) }));
  });
  Object.entries(C.polls).forEach(([id, p]) => { const d = C.days.find(x => x.id === p.day); IDX.push({ t: 'Vote: ' + p.q, s: d ? `${d.dow} ${d.d}` : 'Family vote', h: d ? '#day-' + d.id : '#votes', x: p.q + ' ' + p.opts.flat().join(' ') }); });
  C.todo.forEach(t => IDX.push({ t: t.txt, s: 'Before we go · ' + whoTxt(t.w), h: '#todo', x: t.txt + ' ' + whoTxt(t.w) }));
  C.pack.forEach(g => g.items.forEach(([t]) => IDX.push({ t, s: 'Packing · ' + g.h, h: '#pack', x: t + ' ' + g.h })));
  C.menus.forEach(r => r.nights.forEach(n => IDX.push({ t: `${r.name}: ${n.n}`, s: 'Dinner menu', h: '#menus', x: [r.name, r.about, n.n, n.apps, n.soup, n.mains, n.dess, n.kids].flat().join(' ') })));
  C.food.forEach(([h, t]) => IDX.push({ t: h, s: 'Where to eat', h: '#food', x: h + ' ' + t }));
  (C.spots || []).forEach(x => IDX.push({ t: x.n, s: x.c === 'inc' ? 'Included' : 'Costs extra', h: '#food', x: x.n + ' ' + x.t + (x.c === 'inc' ? ' included free' : ' extra cost coffee drinks') }));
  C.open.forEach(([h, t]) => IDX.push({ t: h, s: 'Still open', h: '#open', x: h + ' ' + t }));
  (U.ship || []).forEach(([h, t]) => IDX.push({ t: h, s: 'On the ship', h: '#explore', x: h + ' ' + t }));
  if (U.portGuide) { IDX.push({ t: 'What a port day is like', s: 'Ports', h: '#explore', x: 'port day what to expect getting off ship tender taxi ' + U.portGuide.intro }); U.portGuide.items.forEach(([h, t]) => IDX.push({ t: 'Port day: ' + h, s: 'Ports', h: '#explore', x: h + ' ' + t })); }
  (U.extraSearch || []).forEach(e => IDX.push(e));
}
const q = $('q'), res = $('results');
q.addEventListener('input', () => {
  const w = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!w.length) { res.classList.remove('on'); res.innerHTML = ''; return; }
  const hits = IDX.filter(it => { const x = it.x.toLowerCase(); return w.every(t => x.includes(t)); }).slice(0, 12);
  res.innerHTML = hits.length ? hits.map(it => `<a href="${it.h}">${esc(it.t)}<small>${esc(it.s)}</small></a>`).join('') : '<p>Nothing found. Try another word.</p>';
  res.classList.add('on');
});
res.addEventListener('click', e => { if (e.target.closest('a')) { q.value = ''; res.classList.remove('on'); } });
addEventListener('click', e => { if (!e.target.closest('.srch')) res.classList.remove('on'); });
q.addEventListener('keydown', e => {
  if (e.key === 'Escape') { q.value = ''; res.classList.remove('on'); }
  if (e.key === 'Enter') { const a = res.querySelector('a'); if (a) { location.hash = a.getAttribute('href'); q.value = ''; res.classList.remove('on'); } }
});

/* ---------- start ---------- */
function start() {
  if (!store.get('tripToken')) { showGate(''); return; }
  const copy = savedCopy();
  const useCopy = () => { OFFLINE = true; opened(copy); note(offlineMsg); };
  if (copy && navigator.onLine === false) { useCopy(); return; }
  if ($('gate').hidden) $('loading').hidden = false; else gateBusy('Opening the trip…');
  api('load', null, copy ? 15000 : 45000).then(r => { OFFLINE = false; opened(r); }, err => {
    gateBusy('');
    if (err.auth) { store.del('tripToken'); store.del('tripCopy'); showGate('Please enter the passcode again.'); return; }
    if (copy) { useCopy(); return; }
    if (!$('gate').hidden) { $('gateerr').textContent = err.message; return; }
    showGate(err.message);
  });
}
function opened(r) {
  {
    C = r.content; U = C.ui; applyState(r.state);
    document.querySelector('.home').innerHTML = esc(U.brand[0]) + ' <i>' + esc(U.brand[1]) + '</i>';
    $('footnote').textContent = U.footer;
    NAME = Object.fromEntries(C.people); ALL = C.people.map(p => p[0]);
    const m = store.get('tripMe'); me = NAME[m] ? m : 'all';
    gateBusy(''); $('gate').hidden = true; $('loading').hidden = true;
    scrollTo(0, 0);
    buildIndex(); drawPeople();
    saveCopy();
    if (me === 'all') askWho(); else { $('who').hidden = true; $('shell').hidden = false; render(); }
    note(OFFLINE ? offlineMsg : 'Votes and ticks are shared with the family. This phone keeps a copy for when there is no internet.');
    if (!store.get('tripPoster')) api('poster').then(p => { if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.poster)) { store.set('tripPoster', p.poster); if ((location.hash || '#trip') === '#trip') rerender(); } }, () => {});
  }
}
setInterval(() => {
  if (!C || document.hidden || document.querySelector('input:focus')) return;
  api('state').then(r => { const was = OFFLINE; OFFLINE = false; applyState(r.state); if (was) note('Back online.'); rerender(); }, () => {});
}, 60000);
start();
// Keep the page itself on this phone too, so it opens without internet.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
