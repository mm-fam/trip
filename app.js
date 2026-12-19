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
  $('loading').hidden = true; $('shell').hidden = true; $('gate').hidden = false;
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
    store.set('tripToken', r.token);
    if (r.content) opened(r); else start();
  }, err => { gateBusy(''); $('gateerr').textContent = err.message; });
});
$('lock').addEventListener('click', () => { store.del('tripToken'); store.del('tripPoster'); location.hash = ''; showGate(''); });

/* ---------- state ---------- */
let C = null, U = {}, NAME = {}, ALL = [], S = { votes: {}, ticks: {} };
let me = 'all';
const forMe = w => me === 'all' || w.includes(me);
function whoTxt(w) {
  if (w.length === ALL.length) return 'Everyone';
  if (w.join() === 'dad,mom') return 'Mom and Dad';
  if (w.join() === 'cecilia,gianna') return 'Cecilia and Gianna';
  return w.map(x => NAME[x] || '').join(' and ');
}
function note(t) { $('savemode').textContent = t; }
function applyState(st) { if (st && st.votes && st.ticks) { S = { votes: st.votes, ticks: st.ticks }; } }
function handleErr(err) { if (err.auth) { store.del('tripToken'); showGate('Please enter the passcode again.'); } else note(err.message + ' Your last change may not have saved.'); }
function setVote(poll, person, choice) {
  S.votes[poll + '|' + person] = choice || undefined; rerender();
  api('vote', { poll, person, choice: choice || '' }).then(r => { applyState(r.state); note('Saved for the family.'); rerender(); }, handleErr);
}
function setTick(k, done) {
  if (done) S.ticks[k] = true; else delete S.ticks[k]; rerender();
  api('tick', { key: k, done: !!done }).then(r => { applyState(r.state); note('Saved for the family.'); rerender(); }, handleErr);
}

/* ---------- people ---------- */
function drawPeople() {
  $('people').innerHTML = [['all', 'Everyone']].concat(C.people)
    .map(([k, n]) => `<button type="button" data-me="${esc(k)}" aria-pressed="${me === k}">${esc(n)}</button>`).join('');
}
$('people').addEventListener('click', e => {
  const b = e.target.closest('button[data-me]'); if (!b) return;
  me = b.dataset.me; store.set('tripMe', me); drawPeople(); render();
});

/* ---------- pieces ---------- */
const steps = a => `<ol class="steps">${a.map(([t, s]) => `<li><span class="t">${esc(t)}</span><span>${esc(s)}</span></li>`).join('')}</ol>`;
function pollHTML(id, showDay) {
  const p = C.polls[id]; const day = C.days.find(d => d.id === p.day);
  const counts = {};
  ALL.forEach(x => { const c = S.votes[id + '|' + x]; if (c) (counts[c] = counts[c] || []).push(x); });
  const total = Object.values(counts).reduce((a, b) => a + b.length, 0);
  const mine = me !== 'all' ? S.votes[id + '|' + me] : null;
  return `<div class="poll" data-poll="${esc(id)}"><h3>${esc(p.q)}</h3><div class="when">${showDay ? `<a href="#day-${day.id}">${day.dow} ${day.d} · ${esc(day.title)}</a> · ` : ''}${total} of ${ALL.length} voted</div>
  ${p.opts.map(([k, l, s]) => { const v = counts[k] || []; return `<button type="button" class="opt" data-opt="${esc(k)}" aria-pressed="${mine === k}"><i class="bar2" style="width:${total ? 100 * v.length / ALL.length : 0}%"></i><span>${esc(l)}${s ? `<small>${esc(s)}</small>` : ''}${v.length ? `<span class="voters">${v.map(x => esc(NAME[x])).join(', ')}</span>` : ''}</span><span class="n">${v.length || ''}</span></button>`; }).join('')}
  <div class="status">${me === 'all' ? 'Tap your name at the top to vote.' : `Voting as ${esc(NAME[me])}. Tap your pick again to take it back.`}</div></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('.opt'); if (!b) return;
  const id = b.closest('[data-poll]').dataset.poll;
  if (me === 'all') { b.closest('.poll').querySelector('.status').textContent = 'Pick who you are at the top first, then vote.'; return; }
  const k = b.dataset.opt; setVote(id, me, S.votes[id + '|' + me] === k ? null : k);
});
function checkList(title, items, keyFn) {
  const vis = items.filter(it => forMe(it.w)); if (!vis.length) return '';
  const done = vis.filter(it => S.ticks[keyFn(it)]).length;
  return `<div class="panel">${title ? `<h3>${esc(title)}</h3>` : ''}<div class="prog"><i style="width:${100 * done / vis.length}%"></i></div><ul class="check">${vis.map(it => {
    const k = keyFn(it); const dis = k === null;
    return `<li><label><input type="checkbox" data-k="${dis ? '' : esc(k)}" ${!dis && S.ticks[k] ? 'checked' : ''} ${dis ? 'disabled' : ''}><span>${esc(it.txt)}<span class="tagline">${esc(whoTxt(it.w))}${it.due ? ` · <span class="due">${esc(it.due)}</span>` : ''}</span></span></label></li>`;
  }).join('')}</ul></div>`;
}
document.addEventListener('change', e => { const c = e.target.closest('.check input'); if (!c || !c.dataset.k) return; setTick(c.dataset.k, c.checked); });

/* ---------- views ---------- */
const app = $('app');
function lights() {
  return `<svg class="lights" viewBox="0 0 1200 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 6 Q150 30 300 6 T600 6 T900 6 T1200 6" stroke="#2c3a66" stroke-width="2" fill="none"/>${Array.from({ length: 24 }, (_, i) => { const x = 25 + i * 48.6; const y = 6 + 18 * Math.sin(Math.PI * ((x % 300) / 300)); const c = ['#ff4d5e', '#3fbf7f', '#ffffff'][i % 3]; return `<ellipse cx="${x.toFixed(0)}" cy="${(y + 6).toFixed(0)}" rx="5" ry="7" fill="${c}"/>`; }).join('')}</svg>`;
}
function fireworks() {
  return `<svg class="fw" viewBox="0 0 800 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${[[90, 70, '#ffffff', 34], [300, 40, '#ff4d5e', 24], [200, 330, '#3fbf7f', 22]].map(([x, y, c, r]) => Array.from({ length: 14 }, (_, i) => { const a = i * Math.PI / 7; return `<line x1="${x + Math.cos(a) * r * .3}" y1="${y + Math.sin(a) * r * .3}" x2="${x + Math.cos(a) * r}" y2="${y + Math.sin(a) * r}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`; }).join('')).join('')}</svg>`;
}
function home() {
  const vOpen = d => (d.polls || []).filter(p => me === 'all' || !S.votes[p + '|' + me]).length;
  const poster = store.get('tripPoster');
  return `<header class="hero">${lights()}
  ${poster ? `<button type="button" class="art" id="art" aria-label="Open our family poster"><img src="${poster}" alt=""></button>` : ''}
  ${fireworks()}
  <div class="wrap"><div class="copy">
   <div class="kicker">${esc(U.kicker)}</div>
   <h1>${esc(U.title)}</h1>
   <p class="lede">${esc(U.lede)}</p>
   <div class="count"><div><b id="cd">–</b><span>days</span></div><div><b id="ch">–</b><span>hours</span></div><div><b id="cm">–</b><span>minutes</span></div></div>
   <p class="small" id="cnote">${esc(U.cnote)}</p>
   ${poster ? '<button type="button" class="seeposter" id="seeposter">See our family poster</button>' : ''}
  </div></div></header>
  <section><div class="wrap">
   <h2>${esc(U.daysHeading)}</h2>
   <div class="cal">${C.days.map(d => { const n = vOpen(d); return `<a class="tile k-${esc(d.k)}" href="#day-${esc(d.id)}"><span class="dt"><b>${esc(d.d.split(' ')[1])}</b>${esc(d.dow)} · ${esc(d.d.split(' ')[0])}</span><h3>${esc(d.title)}</h3><span class="sub">${esc(d.sub)}</span><span class="chips">${n ? `<span class="chip vote">${n} vote${n > 1 ? 's' : ''} open</span>` : ''}${d.k === 'port' ? '<span class="chip">Port</span>' : d.k === 'sea' || d.k === 'nye' ? '<span class="chip">Sea day</span>' : '<span class="chip">Travel</span>'}</span></a>`; }).join('')}</div>
  </div></section>
  <section style="padding-top:0"><div class="wrap">
   <h2>Everything else</h2>
   <div class="more">
    <a href="#todo"><b>Before we go</b><span>${me === 'all' ? "Everyone's to-dos" : `${esc(NAME[me])}'s to-dos`}</span></a>
    ${U.more.map(([h, t, sub]) => `<a href="#${esc(h)}"><b>${esc(t)}</b><span>${esc(sub)}</span></a>`).join('')}
   </div>
  </div></section>`;
}
const vhead = (title, sub, c) => `<div class="vhead" style="--c:${c || 'var(--red)'}"><div class="wrap"><a class="back" href="#trip">← All days</a><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
const COLORS = { fly: 'var(--red)', embark: 'var(--gold)', sea: 'var(--sea)', port: 'var(--green)', nye: '#b8c4cc', home: 'var(--red)' };
function dayView(id) {
  const i = C.days.findIndex(d => d.id === id); if (i < 0) return home();
  const d = C.days[i], pr = C.days[i - 1], nx = C.days[i + 1];
  const todos = C.todo.filter(t => forMe(t.w) && (d.todoDue ? t.due.indexOf(d.todoDue) >= 0 : false));
  const polls = d.polls || [];
  return vhead(`${esc(d.dow)} ${esc(d.d)}: ${esc(d.title)}`, esc(d.sub), COLORS[d.k]) + `<section><div class="wrap">
  ${polls.length ? `<details class="acc" open><summary>Family vote</summary><div class="in">${polls.map(p => pollHTML(p)).join('')}</div></details>` : ''}
  ${d.secs.map((s, j) => `<details class="acc" ${j === 0 || !polls.length ? 'open' : ''}><summary>${esc(s.h)}</summary><div class="in">${s.steps ? steps(s.steps) : s.html}</div></details>`).join('')}
  ${todos.length ? `<details class="acc" open><summary>To-dos today</summary><div class="in">${checkList('', todos, t => 'todo|' + t.id)}</div></details>` : ''}
  ${d.k !== 'fly' && d.k !== 'home' ? `<p class="note">${esc(U.dayNote)} <a href="#menus">See the menus</a> · <a href="#food">Where to eat anytime</a></p>` : ''}
  <div class="pager">${pr ? `<a href="#day-${pr.id}">← ${esc(pr.dow)} ${esc(pr.d)}</a>` : '<span></span>'}${nx ? `<a href="#day-${nx.id}">${esc(nx.dow)} ${esc(nx.d)} →</a>` : '<span></span>'}</div>
  </div></section>`;
}
function todoView() {
  const body = U.todoGroups.map(h => checkList(h, C.todo.filter(t => t.group === h), t => 'todo|' + t.id)).join('');
  return vhead('Before we go', me === 'all' ? "Everyone's to-dos. Tap your name at the top to see just yours." : `Showing ${esc(NAME[me])}'s to-dos. Tap Everyone to see them all.`) + `<section><div class="wrap"><div class="lists">${body || '<p>Nothing on your list.</p>'}</div></div></section>`;
}
function packView() {
  const p = me === 'all' ? null : me;
  return vhead('Packing', p ? `${esc(NAME[p])}'s list.` : 'Tap your name at the top to tick off your own list.', 'var(--green)') + `<section><div class="wrap">
  <p>${esc(U.packIntro)}</p>
  <div class="lists">${C.pack.map(g => checkList(g.h, g.items.map(([txt, w], i) => ({ txt, w, due: '', i })), it => p ? `pack|${p}|${g.h.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12)}-${it.i}` : null)).join('')}</div></div></section>`;
}
function votesView() { return vhead('Family votes', me === 'all' ? 'Tap your name at the top, then vote.' : `Voting as ${esc(NAME[me])}.`, 'var(--red)') + `<section><div class="wrap">${Object.keys(C.polls).map(p => pollHTML(p, true)).join('')}</div></section>`; }
function menusView() {
  return vhead('Dinner menus', esc(U.menusSub), 'var(--red)') + `<section><div class="wrap">
  ${C.menus.map((r, i) => `<details class="acc" ${i === 0 ? 'open' : ''}><summary>${esc(r.name)}</summary><div class="in"><p>${esc(r.about)}</p>${r.nights.map(n => `<div class="menu panel" style="margin-bottom:10px"><h3>${esc(n.n)}</h3><h4>Starters</h4><p>${esc(n.apps)}</p><h4>Soups and salads</h4><p>${esc(n.soup)}</p><h4>Mains</h4><p>${esc(n.mains)}</p>${n.dess ? `<h4>Desserts</h4><p>${esc(n.dess)}</p>` : ''}<h4>Kids' menu</h4><p>${esc(n.kids)}</p></div>`).join('')}</div></details>`).join('')}
  <p class="note">${esc(U.menusNote)}</p></div></section>`;
}
function foodView() { return vhead('Hungry?', 'Where to get food anytime, without waiting for dinner.', 'var(--green)') + `<section><div class="wrap"><div class="lists">${C.food.map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div></div></section>`; }
function openView() { return vhead('Still open', "What we're still waiting on.", 'var(--sea)') + `<section><div class="wrap"><div class="lists">${C.open.map(([h, t]) => `<div class="panel"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}</div></div></section>`; }

function render() {
  const h = (location.hash || '#trip').slice(1);
  let html;
  if (h.startsWith('day-')) html = dayView(h.slice(4));
  else html = ({ todo: todoView, pack: packView, votes: votesView, menus: menusView, food: foodView, open: openView }[h] || home)();
  app.innerHTML = html; tick();
}
function rerender() {
  const y = scrollY; const open = [...document.querySelectorAll('details.acc')].map(d => d.open);
  render(); document.querySelectorAll('details.acc').forEach((d, i) => { if (open[i] !== undefined) d.open = open[i]; }); scrollTo(0, y);
}
addEventListener('hashchange', () => { if (C) { render(); scrollTo(0, 0); } });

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
  Object.entries(C.polls).forEach(([id, p]) => { const d = C.days.find(x => x.id === p.day); IDX.push({ t: 'Vote: ' + p.q, s: `${d.dow} ${d.d}`, h: '#day-' + d.id, x: p.q + ' ' + p.opts.flat().join(' ') }); });
  C.todo.forEach(t => IDX.push({ t: t.txt, s: 'Before we go · ' + whoTxt(t.w), h: '#todo', x: t.txt + ' ' + whoTxt(t.w) }));
  C.pack.forEach(g => g.items.forEach(([t]) => IDX.push({ t, s: 'Packing · ' + g.h, h: '#pack', x: t + ' ' + g.h })));
  C.menus.forEach(r => r.nights.forEach(n => IDX.push({ t: `${r.name}: ${n.n}`, s: 'Dinner menu', h: '#menus', x: [r.name, r.about, n.n, n.apps, n.soup, n.mains, n.dess, n.kids].join(' ') })));
  C.food.forEach(([h, t]) => IDX.push({ t: h, s: 'Where to eat', h: '#food', x: h + ' ' + t }));
  C.open.forEach(([h, t]) => IDX.push({ t: h, s: 'Still open', h: '#open', x: h + ' ' + t }));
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
  if ($('gate').hidden) $('loading').hidden = false; else gateBusy('Opening the trip…');
  api('load', null, 45000).then(opened, err => {
    gateBusy('');
    if (err.auth) { store.del('tripToken'); showGate('Please enter the passcode again.'); return; }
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
    gateBusy(''); $('gate').hidden = true; $('loading').hidden = true; $('shell').hidden = false;
    scrollTo(0, 0);
    buildIndex(); drawPeople(); render(); note('Votes and ticks are shared with the family.');
    if (!store.get('tripPoster')) api('poster').then(p => { if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.poster)) { store.set('tripPoster', p.poster); if ((location.hash || '#trip') === '#trip') rerender(); } }, () => {});
  }
}
setInterval(() => {
  if (!C || document.hidden || document.querySelector('input:focus')) return;
  api('state').then(r => { applyState(r.state); rerender(); }, () => {});
}, 60000);
start();
})();
