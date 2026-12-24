'use strict';
{
const $ = s => document.querySelector(s), CFG = window.PG_CONFIG;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = c => (c < 0 ? '−' : '') + '$' + (Math.abs(c) % 100 ? (Math.abs(c) / 100).toFixed(2) : Math.abs(c) / 100);
const cents = v => { const x = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isFinite(x) ? Math.round(x * 100) : null; };
const RK = '23456789TJQKA', SU = '♣♦♥♠';
const card = (c, cls = '') => c == null ? `<span class="c back ${cls}" aria-label="Hidden card"></span>` : `<span class="c ${c % 4 === 1 || c % 4 === 2 ? 'r' : ''} s${c % 4} ${cls}">${RK[c >> 2] === 'T' ? '10' : RK[c >> 2]}<i>${SU[c % 4]}\uFE0E</i></span>`;

/* The ledger and the table share a site address, so one personal link signs you in to both */
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
const qk = new URLSearchParams(location.search).get('k');
if (qk) { store('pgKey', qk); history.replaceState(null, '', location.pathname); }
const KEY = qk || store('pgKey');
let S = null, skew = 0, busy = false, wheel = 0, sndWait = 0, guard = 0, showing = 0, showTimer = null, raise = null, betKey = '', lastTurn = '', touched = false, warned = '', wonHand = null, shownBoard = '', dlg = null, dlgSig = '', ask = null, fails = 0, actx = null;

/* Each player's own look and sound, kept on this device */
const OPTS = {
  theme: ['Theme', [['blue', 'Midnight', '#3b7bff'], ['green', 'Classic green', '#1b9a5e'], ['red', 'Burgundy', '#d63a4c'], ['purple', 'Purple', '#8a5cf0'], ['black', 'Black', '#7c808c']]],
  size: ['Card size', [['.76', 'Small'], ['.88', 'Normal'], ['1', 'Large'], ['1.12', 'Extra large']]],
  back: ['Card backs', [['match', 'Automatic'], ['blue', 'Blue', '#3b7bff'], ['red', 'Red', '#d9485a'], ['black', 'Black', '#3a3c45']]],
  deck: ['Suit colours', [['two', 'Red and black'], ['four', 'Four colours']]],
  vol: ['Sound', [['0', 'Off'], ['.4', 'Quiet'], ['1', 'Normal'], ['2', 'Loud']]],
  pack: ['Sound theme', [['casino', 'Casino'], ['arcade', 'Arcade'], ['soft', 'Soft']]],
  hand: ['Show what I have', [['on', 'On'], ['off', 'Off']]],
  anim: ['Animations', [['on', 'On'], ['off', 'Off']]],
};
const DEF = { theme: 'blue', size: '.88', back: 'match', deck: 'two', vol: store('tableSound') === 'off' ? '0' : '1', pack: 'casino', hand: 'on', anim: 'on' };
let pref = { ...DEF }; try { const p = JSON.parse(store('tablePrefs') || '{}'); for (const k in OPTS) if (OPTS[k][1].some(o => o[0] === p[k])) pref[k] = p[k]; if (p.v !== 2) pref.hand = 'on'; } catch {}
function applyPrefs() { const r = document.documentElement; for (const k of ['theme', 'back', 'deck', 'anim']) r.dataset[k] = pref[k]; r.style.setProperty('--cs', pref.size); }
applyPrefs();

async function rpc(fn, args) {
  const r = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((j && j.message) || 'That didn’t work.'); e.signin = j && j.code === '28000'; e.http = r.status; throw e; }
  return j;
}
function sync(t, warn) { $('#sync').textContent = t; $('#sync').className = warn ? 'warn' : ''; }
let tT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tT); tT = setTimeout(() => t.classList.remove('on'), 4000); }
function take(v) { if (!v || (S && v.rev < S.rev)) return; const wait = S ? events(S, v) : 0; S = v; skew = v.now - Date.now(); sndWait = wait; draw(); sndWait = 0; }
function noLink(changed) { S = null; $('#felt').hidden = true; $('#bar').innerHTML = `<h2>${changed ? 'That link has changed' : 'Open your personal link first'}</h2><p class="hint">It’s the same link you use for the ledger. Open it once on this device, or ask the host for your current one.</p>`; sync('Not signed in', 1); }
async function loop() {
  if (!KEY) return noLink(false);
  let wait = 1000;
  if (!busy) try { take(await rpc('table_poll', { k: KEY, seen: S ? S.rev : 0 })); fails = 0; sync('Live'); }
  catch (e) { if (e.signin) return noLink(true); if (++fails > 1) sync('Reconnecting…', 1); wait = Math.min(8000, 1000 * fails); }
  const g = S && S.game;
  if (document.hidden && !(S && S.me.seat)) wait = 8000; else if (g && !g.running && g.phase === 'idle') wait = Math.max(wait, 2500);
  setTimeout(loop, wait);
}
async function send(a) {
  if (busy) return false; busy = true; bar();
  try { const v = await rpc('table_act', { k: KEY, a }); busy = false; take(v); return true; }
  catch (e) { busy = false; if (e.signin) { noLink(true); return false; } toast(e.http ? e.message : 'Can’t reach the table. Check your connection.'); bar(); return false; }
}

/* ---------- table ---------- */
// Nine places clockwise from the bottom, as x/y % of the felt: seat, bet, dealer button
const WIDE = [[46, 86], [22, 84], [8, 60], [8, 32], [22, 12], [46, 11], [70, 12], [92, 20], [92, 45]];
const TALL = [[50, 86], [15, 84], [14, 61], [14, 27], [31, 12], [69, 12], [86, 27], [86, 61], [85, 84]];
// Nobody at the bottom to make room for, so everything is even
const WATCH = [[50, 82], [27, 82], [9, 62], [10, 33], [31, 12], [69, 12], [90, 33], [91, 62], [73, 82]];
const tall = () => { const f = $('#felt'); return f.clientWidth < 760; };
const seatOf = n => S.seats.find(s => s.seat === n), mine = () => S.seats.find(s => s.pid === S.me.pid && s.seat === S.me.seat);
const inPlay = () => !['idle', 'done'].includes(S.game.phase);
function draw() {
  $('#felt').hidden = false;
  const g = S.game, T = tall() ? TALL : S.me.seat ? WIDE : WATCH, base = S.me.seat || 1, won = {}, wonWith = {};
  $('#info').textContent = `Blinds ${usd(g.sb)}/${usd(g.bb)}`; $('#bHost').hidden = !S.me.host;
  if (g.result) for (const w of g.result.wins) { won[w.seat] = w.amt; wonWith[w.seat] = w.hand; }
  const freshWin = g.phase === 'done' && wonHand !== g.no, wins = g.phase === 'done' ? g.result.wins : [];
  if (freshWin) { wonHand = g.no; showing = 0; clearInterval(showTimer); if (wins.length > 1) { const no = g.no; showTimer = setInterval(() => { if (!S || S.game.no !== no || S.game.phase !== 'done') return clearInterval(showTimer); showing++; draw(); }, Math.max(1500, 6300 / wins.length)); } }
  // with several winners, take turns showing each one's five cards
  const act = wins.length ? wins[showing % wins.length] : null, actSeat = act && act.hand ? seatOf(act.seat) : null, used = actSeat && actSeat.cards ? bestFive([...actSeat.cards, ...g.board]) : null;
  $('#felt').classList.toggle('watch', !S.me.seat);
  let h = '';
  for (let n = 1; n <= 9; n++) {
    const i = (n - base + 9) % 9, [x, y] = S.me.seat || i || !tall() ? T[i] : [50, 84], s = seatOf(n), at = `left:${x}%;top:${y}%`;
    if (!s) { h += `<div class="seat" style="${at}"><div class="hole"></div>${!S.me.seat && S.me.pid ? `<button class="empty" data-sit="${n}" aria-label="Sit in seat ${n}">Sit</button>` : (S.me.seat ? '<span class="gap">Empty</span>' : '<span class="empty">Open</span>')}</div>`; continue; }
    const me = n === S.me.seat, has = s.in_hand && (!s.folded || me), turn = g.turn === n;
    const cards = has ? (s.cards && s.cards.length ? s.cards : [null, null]) : [];
    const f = flash[s.pid], fl = f && f.no === g.no && f.until > Date.now() && !won[n] ? f.t : '';
    const note = fl ? fl : won[n] ? `Won ${usd(won[n])}` : s.leaving ? 'Leaving' : s.away ? 'Away' : s.in_hand && s.stack === 0 && inPlay() ? 'All in' : s.pending ? `+${usd(s.pending)} next hand` : inPlay() && s.last ? s.last : '';
    const b = buyFx[s.pid], chip = b && b.until > Date.now() ? `<span class="buyin n ${b.fresh ? 'fresh' : ''}">+${usd(b.amt)}</span>` : ''; if (b) b.fresh = false;
    const made = wonWith[n] || (me && pref.hand === 'on' ? holding(s) : '');
    h += `<div data-seat="${n}" class="seat ${me ? 'me' : ''} ${turn ? 'turn' : ''} ${won[n] ? 'won' : ''} ${won[n] && freshWin ? 'pop' : ''} ${(s.in_hand && s.folded) || s.away || (!s.in_hand && inPlay()) ? 'out' : ''}" style="${at}"><div class="hole">${cards.map(c => card(c, used && act.seat === n ? (used.includes(c) ? 'hit' : 'dim') : '')).join('')}</div><div class="plate">${chip}<span class="nm">${esc(s.name)}</span><span class="st n">${usd(s.stack)}</span>${made ? `<span class="has">${esc(made)}</span>` : ''}${turn ? '<div class="time"><i></i></div><span class="secs n" hidden></span>' : ''}${g.button === n && g.no ? '<span class="btnD" title="Dealer">D</span>' : ''}</div>${note ? `<span class="tag ${won[n] ? 'w' : ''} ${fl ? 'fl' : ''}">${esc(note)}</span>` : ''}</div>`;
    const cx = tall() || !S.me.seat ? 50 : 46, cy = 46, k = tall() ? .36 : .33, lift = i === 0 ? .5 : k;
    if (s.bet && inPlay()) h += `<span class="bet n" style="left:${x + (cx - x) * lift}%;top:${y + (cy - y) * lift}%">${usd(s.bet)}</span>`;
  }
  $('#seats').innerHTML = h;
  const pot = g.phase === 'done' ? g.result.pots.reduce((a, p) => a + p.amt, 0) : S.seats.reduce((a, s) => a + (s.in_hand ? s.total : 0), 0);
  const old = shownBoard.startsWith(g.no + ':') ? shownBoard.split(':')[1].split(',').filter(Boolean).length : 0;
  let msg = '';
  if (act) msg = `${act.name} wins ${usd(act.amt)}${act.hand ? ' with ' + act.hand.toLowerCase() : ''}${wins.length > 1 ? ` (${showing % wins.length + 1} of ${wins.length})` : ''}`;
  else if (g.runout) msg = 'All in';
  else if (!S.me.seat && S.me.pid && S.seats.length < 9) msg = S.back > 0 ? `Welcome back. Take any seat to get your ${usd(S.back)} back` : 'Take an open seat to join';
  else if (g.phase === 'idle') msg = g.running ? 'Waiting for at least two players' : S.seats.length > 1 ? 'The host starts the game' : 'Take a seat to get going';
  else if (!g.running) msg = 'Pausing after this hand';
  $('#mid').innerHTML = `${pot ? `<span class="pot n">${usd(pot)}</span>` : ''}<div class="board">${[0, 1, 2, 3, 4].map(i => g.board[i] == null ? '<span class="c slot"></span>' : card(g.board[i], (i >= old ? 'new ' : '') + (used ? (used.includes(g.board[i]) ? 'hit' : 'dim') : ''))).join('')}</div><div class="msg ${g.phase === 'done' ? 'win' : ''} ${freshWin ? 'pop' : ''}">${esc(msg)}</div>${used ? `<div class="used" aria-label="Winning five cards">${used.map(c => card(c)).join('')}</div>` : ''}`;
  shownBoard = `${g.no}:${g.board.join(',')}`;
  const tk = S.me.seat && g.turn === S.me.seat ? `${g.no}${g.phase}${g.cur_bet}` : '';
  // buttons wait half a second, so a double tap can't also play your next turn
  if (tk && tk !== lastTurn) { guard = Date.now() + 500; setTimeout(bar, 520); sfx('turn', sndWait); } lastTurn = tk; document.title = tk ? '● Your turn' : 'Poker table';
  if (freshWin && Object.keys(won).length) { sfx(won[S.me.seat] ? 'win' : 'other', sndWait); flyChips(Object.keys(won)); }
  bar(); clock(); if (dlg) openDlg(dlg, true);
}
function clock() {
  if (!S || S.game.turn == null) return; const el = $('.time'); if (!el) return;
  const left = Math.max(0, S.game.deadline - Date.now() - skew), f = Math.min(1, left / (S.game.turn_secs * 1000));
  el.firstElementChild.style.width = f * 100 + '%'; const low = left <= 10000, sec = $('.secs'); el.classList.toggle('low', low); el.closest('.seat').classList.toggle('hurry', low);
  if (sec) { sec.hidden = !low; sec.textContent = Math.ceil(left / 1000); }
  if (low && left > 0 && S.game.turn === S.me.seat && warned !== lastTurn) { warned = lastTurn; sfx('low'); }
}
setInterval(clock, 250);
addEventListener('resize', () => S && draw());
// [frequency, start, length] in Hz and seconds
function play(notes, vol = .12, type = 'sine') {
  vol *= +pref.vol; if (!vol) return;
  try {
    actx ??= new AudioContext(); if (actx.state === 'suspended') actx.resume();
    for (const [f, at, len] of notes) { const o = actx.createOscillator(), v = actx.createGain(), t = actx.currentTime + at; o.type = type; o.frequency.value = f; v.gain.setValueAtTime(vol, t); v.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(v).connect(actx.destination); o.start(t); o.stop(t + len + .02); }
  } catch {}
}
addEventListener('pointerdown', () => { if (actx && actx.state === 'suspended') actx.resume(); });
// A short burst of filtered noise: cards, chips and knocks
function hiss(list, vol = .3) {
  vol *= +pref.vol; if (!vol) return;
  try {
    actx ??= new AudioContext(); if (actx.state === 'suspended') actx.resume();
    if (!hiss.buf) { hiss.buf = actx.createBuffer(1, actx.sampleRate / 2, actx.sampleRate); const d = hiss.buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    for (const [f, at, len, q = 1, k = 1] of list) { const s = actx.createBufferSource(), b = actx.createBiquadFilter(), v = actx.createGain(), t = actx.currentTime + at; s.buffer = hiss.buf; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; v.gain.setValueAtTime(vol * k, t); v.gain.exponentialRampToValueAtTime(.001, t + len); s.connect(b).connect(v).connect(actx.destination); s.start(t); s.stop(t + len + .02); }
  } catch {}
}
const clink = (n, at = 0, gap = .055) => Array.from({ length: n }, (_, i) => [3600 + (i * 977) % 1900, at + i * gap, .05, 9, 2.4]);
// Every event in each sound theme. d is a delay in seconds, so a run of actions doesn't play all at once
const SFX = {
  casino: {
    fold: d => hiss([[900, d, .16, .7, .8], [500, d + .05, .16, .7, .6]]), check: d => { play([[170, d, .07], [150, d + .13, .08]], .5); hiss([[700, d, .03, 1], [700, d + .13, .03, 1]]); },
    call: d => hiss(clink(3, d)), raise: d => { hiss(clink(6, d, .045)); play([[520, d + .2, .16]], .06); }, allin: d => { hiss(clink(16, d, .04)); play([[196, d + .1, .5], [294, d + .3, .6]], .16, 'triangle'); },
    deal: d => hiss([0, 1, 2, 3].map(i => [2200, d + i * .09, .06, .8, .7])), flip: d => hiss([[2600, d, .05, .8, 1], [1300, d + .04, .06, .8, .8]]), buy: d => { hiss(clink(9, d, .05)); play([[880, d + .3, .2], [1175, d + .42, .35]], .09, 'triangle'); },
    turn: d => play([[660, d, .2], [880, d + .12, .3]]), low: d => play([[988, d, .12], [988, d + .18, .12], [988, d + .36, .2]], .16, 'triangle'),
    win: d => { hiss(clink(12, d + .1, .06), .2); play([[523, d, .25], [659, d + .11, .25], [784, d + .22, .25], [1047, d + .33, .6]], .16, 'triangle'); }, other: d => { hiss(clink(6, d, .06), .15); play([[523, d, .2], [659, d + .12, .35]], .07, 'triangle'); },
  },
  arcade: {
    fold: d => play([[330, d, .08], [220, d + .08, .14]], .05, 'square'), check: d => play([[440, d, .05], [440, d + .09, .05]], .05, 'square'), call: d => play([[523, d, .06], [659, d + .06, .09]], .05, 'square'),
    raise: d => play([[523, d, .05], [659, d + .05, .05], [784, d + .1, .05], [1047, d + .15, .12]], .055, 'square'), allin: d => play([0, 1, 2, 3, 4, 5, 6, 7].map(i => [262 * 2 ** (i / 4), d + i * .06, .08]), .065, 'square'),
    deal: d => play([0, 1, 2, 3].map(i => [900 + i * 60, d + i * .06, .03]), .03, 'square'), flip: d => play([[1200, d, .04]], .04, 'square'), buy: d => play([[988, d, .08], [1319, d + .08, .35]], .06, 'square'),
    turn: d => play([[784, d, .08], [1175, d + .1, .16]], .055, 'square'), low: d => play([0, 1, 2, 3].map(i => [1400, d + i * .12, .06]), .065, 'square'),
    win: d => play([[523, d, .1], [523, d + .12, .1], [523, d + .24, .1], [698, d + .36, .2], [880, d + .56, .2], [1047, d + .76, .5]], .065, 'square'), other: d => play([[392, d, .1], [523, d + .1, .2]], .04, 'square'),
  },
  soft: {
    fold: d => play([[294, d, .25]], .09), check: d => play([[392, d, .15]], .09), call: d => play([[440, d, .15], [523, d + .08, .2]], .08), raise: d => play([[523, d, .2], [698, d + .1, .3]], .1), allin: d => play([[349, d, .5], [440, d + .12, .5], [523, d + .24, .7]], .11),
    deal: d => play([[620, d, .08], [700, d + .1, .08]], .04), flip: d => play([[760, d, .1]], .05), buy: d => play([[587, d, .25], [880, d + .14, .45]], .09), turn: d => play([[587, d, .25], [784, d + .15, .4]], .1), low: d => play([[740, d, .2], [740, d + .3, .3]], .14),
    win: d => play([[523, d, .4], [659, d + .14, .4], [784, d + .28, .8]], .12), other: d => play([[440, d, .3], [554, d + .14, .4]], .06),
  },
};
const sfx = (n, d = 0) => SFX[pref.pack][n](d);
// Works out what has happened since the last update, for the sounds and the buy-in chips
const buyFx = {}, flash = {};
function events(a, b) {
  const ga = a.game, gb = b.game, out = [], same = ga.no === gb.no && ga.phase !== 'done' && ga.phase !== 'idle';
  for (const y of b.session) { const x = a.session.find(q => q.pid === y.pid), d = y.bought - (x ? x.bought : 0); if (d > 0) { buyFx[y.pid] = { amt: d, until: Date.now() + 6000, fresh: true }; out.push('buy'); setTimeout(() => S && draw(), 6100); } }
  const seen = ga.acts.at(-1)?.i || 0;
  for (const m of gb.acts) if (m.i > seen) { flash[m.pid] = { t: m.t + (m.auto ? ' (away)' : ''), no: m.no, until: Date.now() + 2600 }; out.push({ Fold: 'fold', Check: 'check', Call: 'call', 'All in': 'allin' }[m.t] || 'raise'); }
  if (gb.acts.length && gb.acts.at(-1).i > seen) setTimeout(() => S && draw(), 2650);
  if (gb.no > ga.no && gb.phase !== 'done') out.push('deal');
  if (same && gb.board.length > ga.board.length) out.push('flip');
  out.slice(0, 5).forEach((n, i) => sfx(n, i * .22));
  return out.length * .22;
}
const five = c => { const r = c.map(x => (x >> 2) + 2).sort((a, b) => b - a), g = {}; r.forEach(x => g[x] = (g[x] || 0) + 1); const e = Object.entries(g).map(([k, v]) => [v, +k]).sort((a, b) => b[0] - a[0] || b[1] - a[1]), sh = e.map(x => x[0]).join(''), fl = c.every(x => x % 4 === c[0] % 4), st = e.length < 5 ? 0 : r[0] - r[4] === 4 ? r[0] : r.join() === '14,5,4,3,2' ? 5 : 0, k = e.map(x => x[1]);
  return st && fl ? [8, st] : sh === '41' ? [7, ...k] : sh === '32' ? [6, ...k] : fl ? [5, ...k] : st ? [4, st] : [{ 311: 3, 221: 2, 2111: 1 }[sh] || 0, ...k]; };
// The five cards that make someone's best hand, strongest groups first
function bestFive(cs) {
  let best = null, pick = []; const n = cs.length;
  for (let m = 0; m < 1 << n; m++) { const c = cs.filter((_, i) => m >> i & 1); if (c.length !== 5) continue; const v = five(c); let d = best ? 0 : 1; for (let i = 0; best && i < 6 && !d; i++) d = (v[i] || 0) - (best[i] || 0); if (d > 0) { best = v; pick = c; } }
  const cnt = c => pick.filter(x => x >> 2 === c >> 2).length; return pick.sort((a, b) => cnt(b) - cnt(a) || (b >> 2) - (a >> 2));
}
// Chips slide from the pot to whoever won
function flyChips(seats) {
  if (pref.anim === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fx = $('#fx'), F = $('#felt').getBoundingClientRect(), P = $('#mid .pot')?.getBoundingClientRect(); if (!P) return;
  for (const n of seats) {
    const el = document.querySelector(`[data-seat="${n}"] .plate`); if (!el) continue; const r = el.getBoundingClientRect();
    for (let i = 0; i < 9; i++) {
      const c = document.createElement('i'); c.style.left = P.x - F.x + P.width / 2 + 'px'; c.style.top = P.y - F.y + P.height / 2 + 'px'; fx.append(c);
      const dx = r.x + r.width / 2 - P.x - P.width / 2 + (i % 3 - 1) * 20, dy = r.y + r.height / 2 - P.y - P.height / 2 + ((i / 3 | 0) - 1) * 9;
      c.animate([{ transform: 'translate(-50%,-50%) scale(.5)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1, offset: .15 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(1)`, opacity: 1, offset: .85 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.7)`, opacity: 0 }], { duration: 950, delay: i * 65, easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'both' }).finished.finally(() => c.remove());
    }
  }
}
// What you're holding: before the flop from your two cards, after it from the database's own ranking
function holding(s) {
  if (!s || !s.in_hand || s.folded || !s.cards || s.cards.length < 2) return '';
  if (S.hand) return S.hand;
  const W = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'], [a, b] = [...s.cards].sort((x, y) => (y >> 2) - (x >> 2)), cap = t => t[0].toUpperCase() + t.slice(1);
  return a >> 2 === b >> 2 ? `Pair of ${W[a >> 2]}${W[a >> 2] === 'six' ? 'es' : 's'}` : `${cap(W[a >> 2])} ${W[b >> 2]}${a % 4 === b % 4 ? ', suited' : ''}`;
}

/* ---------- your controls ---------- */
const lims = () => { const g = S.game, s = mine(), max = s.bet + s.stack; return { min: Math.min(max, g.cur_bet + g.min_raise), max }; };
let barHTML = '';
function setBar(h) { if (h !== barHTML || !$('#bar').firstChild) { barHTML = h; $('#bar').innerHTML = h; } }
function bar() {
  if (!S) return; const g = S.game, s = mine(), dis = busy || Date.now() < guard ? 'disabled' : '';
  if (S.me.host && !S.me.pid) return setBar(`<p class="hint">Which player are you? The host link can sit as any one player.</p><div class="row"><select id="iam" style="width:auto" aria-label="Your player">${S.roster.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select><button class="pri" data-a="iam">That’s me</button></div>`);
  const host = S.me.host && !g.running ? `<button class="${S.seats.filter(x => x.stack > 0 && !x.away).length > 1 ? 'pri' : ''}" data-a="start" ${dis}>${g.no ? 'Carry on dealing' : 'Start dealing'}</button>` : S.me.host ? `<button class="sm" data-a="pause" ${dis}>Pause after this hand</button>` : '';
  if (!s) { $('#bar').className = 'idle'; return setBar(`${S.seats.length >= 9 ? '<p class="hint">The table is full.</p>' : ''}<div class="row">${host}</div>`); }
  const util = `<div class="row"><button class="sm" data-a="buy">${s.stack ? 'Add chips' : 'Rebuy'}</button><button class="sm" data-a="${s.away ? 'back' : 'away'}">${s.away ? 'I’m back' : 'Sit out'}</button><button class="sm" data-a="leave">Leave</button>${host}</div>`;
  if (g.turn !== s.seat) {
    raise = null; betKey = ''; touched = false; $('#bar').className = '';
    const show = g.phase === 'done' && s.in_hand && !s.shown ? '<button class="sm" data-a="show">Show my cards</button>' : '';
    const m = s.away ? 'You’re sitting out. You won’t be dealt in until you come back.' : !s.stack && !s.pending && !s.in_hand ? 'You’re out of chips.'  : !s.in_hand && inPlay() ? 'You’ll be dealt in next hand.' : '';
    return setBar(`${m || show ? `<p class="hint">${m} ${show}</p>` : ''}${util}`);
  }
  const call = Math.min(g.cur_bet - s.bet, s.stack), { min, max } = lims(), key = `${g.no}${g.phase}${g.cur_bet}`;
  if (betKey !== key) { betKey = key; raise = min; touched = false; }
  const first = g.phase !== 'preflop' && !S.seats.some(x => x.in_hand && x.last === 'Check');
  $('#bar').className = 'mine' + (touched ? ' raising' : '');
  const pot = S.seats.reduce((a, x) => a + (x.in_hand ? x.total : 0), 0), pre = f => Math.max(min, Math.min(max, g.cur_bet + Math.round((pot + call) * f)));
  const verb = g.cur_bet ? 'Raise to' : 'Bet', all = raise >= max;
  setBar(`<div class="ttlrow"><b>Your turn</b>${call > 0 ? `<span>${usd(call)} to call</span>` : first ? `<span>You’re first on the ${g.phase}</span>` : ''}</div>
  ${S.can_raise && max > min ? `<div class="size"><input type="range" id="rng" min="${min}" max="${max}" step="1" value="${raise}" aria-label="Bet size"><input class="amt n" id="amt" inputmode="decimal" value="${(raise / 100).toFixed(2)}" aria-label="Bet size in dollars"></div><div class="pre"><button data-p="${pre(.5)}">½ pot</button><button data-p="${pre(.75)}">¾ pot</button><button data-p="${pre(1)}">Pot</button><button data-p="${max}">All in</button></div>` : ''}
  <div class="mvs">${call > 0 ? `<button class="mv fold" data-m="fold" ${dis}>Fold</button><button class="mv ok" data-m="call" ${dis}>${call === s.stack ? 'All in' : 'Call'}<small>${usd(call)}</small></button>` : `<button class="mv ok" data-m="check" ${dis}>Check</button>`}${S.can_raise ? `<button class="mv go" id="go" data-m="raise" ${dis}>${all ? 'All in' : verb}<small>${usd(raise)}</small></button>` : ''}</div>`);
}
function setRaise(v, from) {
  const { min, max } = lims(); raise = Math.max(min, Math.min(max, v || min)); touched = !((from === 'rng' || from === 'wheel') && raise === min); $('#bar').classList.toggle('raising', touched);
  if (from !== 'rng' && $('#rng')) $('#rng').value = raise; if (from !== 'amt' && $('#amt')) $('#amt').value = (raise / 100).toFixed(2);
  $('#go').innerHTML = `${raise >= max ? 'All in' : S.game.cur_bet ? 'Raise to' : 'Bet'}<small>${usd(raise)}</small>`; barHTML = '';
}
function move(m) {
  const g = S.game; if (!S.me.seat || g.turn !== S.me.seat || busy || Date.now() < guard) return;
  // a typed amount below the minimum is raised to it, so check the button shows what will be bet
  send({ type: m, no: g.no, phase: g.phase, ...(m === 'raise' ? { amt: raise } : {}), ...(m === 'call' ? { to: g.cur_bet } : {}) });
}
$('#bar').addEventListener('input', e => { if (e.target.id === 'rng') { let v = +e.target.value; const { min, max } = lims(), st = S.game.sb; if (v > min && v < max) v = Math.round(v / st) * st; setRaise(v, 'rng'); } if (e.target.id === 'amt') setRaise(cents(e.target.value), 'amt'); });
$('#bar').addEventListener('change', e => { if (e.target.id === 'amt') $('#amt').value = (raise / 100).toFixed(2); });
$('#bar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const a = b.dataset.a;
  if (b.dataset.p) return setRaise(+b.dataset.p); if (b.dataset.m) return move(b.dataset.m);
  if (a === 'iam') send({ type: 'iam', pid: $('#iam').value }); else if (a === 'buy') openDlg('buy'); else if (a === 'away') send({ type: 'away', on: true }); else if (a === 'back') send({ type: 'away', on: false }); else if (a === 'leave') openDlg('leave'); else if (a) send({ type: a });
});
$('#seats').addEventListener('click', e => { const b = e.target.closest('[data-sit]'); if (b) { ask = +b.dataset.sit; openDlg('sit'); } });
addEventListener('keydown', e => { if (e.target.matches('input,select') || dlg || !S || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return; const s = mine(); if (!s || S.game.turn !== s.seat) return; const call = S.game.cur_bet > s.bet; if (e.key === 'c' && !touched) move(call ? 'call' : 'check'); if (e.key === 'f' && call) move('fold'); });

// Scroll anywhere to change the bet, one big blind per notch (five with Shift)
addEventListener('wheel', e => {
  if (dlg || !S || busy || !S.can_raise || !S.me.seat || S.game.turn !== S.me.seat || !$('#rng')) return;
  e.preventDefault(); const d = e.deltaY || e.deltaX; if (!d) return;
  if (d * wheel < 0) wheel = 0; wheel += e.deltaMode ? d * 34 : d;
  const n = Math.trunc(wheel / 60); if (!n) return; wheel = Math.abs(d) >= 60 || e.deltaMode ? 0 : wheel - n * 60;
  setRaise(raise - Math.sign(n) * (Math.abs(d) >= 60 || e.deltaMode ? 1 : Math.abs(n)) * S.game.bb * (e.shiftKey ? 5 : 1), 'wheel');
}, { passive: false });

/* ---------- pop-ups ---------- */
const VIEWS = {
  sit: () => S.back > 0 ? `<h2>Welcome back</h2><form data-f="sit"><p>You left with <b>${usd(S.back)}</b>. Sit down and you’ll have it back on your stack. It isn’t a new buy-in.</p><div class="close"><button class="pri">Sit down with ${usd(S.back)}</button></div></form>` : `<h2>Take seat ${ask}</h2><form data-f="sit"><p class="mut">Practice chips only. Nothing here touches the ledger unless the host sends it.</p><label>Buy-in<input id="fAmt" inputmode="decimal" value="${(S.game.buy_in / 100).toFixed(2)}"></label><div class="close"><button class="pri">Sit down</button></div></form>`,
  buy: () => `<h2>Add chips</h2><form data-f="add"><p class="mut">${inPlay() && mine()?.in_hand ? 'You’re in a hand, so these arrive when it ends.' : 'These go straight on your stack.'}</p><label>Amount<input id="fAmt" inputmode="decimal" value="${(S.game.buy_in / 100).toFixed(2)}"></label><div class="close"><button class="pri">Add chips</button></div></form>`,
  prefs: () => `<h2>Settings</h2><p class="mut">These only change your own screen, and are remembered on this device.</p>${Object.entries(OPTS).map(([k, [t, os]]) => `<fieldset class="opt"><legend>${t}</legend><div class="ch">${os.map(([v, l, c]) => `<button data-set="${k}" data-v="${v}" aria-pressed="${pref[k] === v}">${c ? `<span class="sw" style="background:${c}"></span>` : ''}${l}</button>`).join('')}</div></fieldset>`).join('')}<p class="mut">Shortcuts on your turn: scroll to change your bet (hold Shift for bigger steps), <b>C</b> to check or call, <b>F</b> to fold.</p><button data-set="reset">Reset to default</button>`,
  leave: () => `<h2>Leave the table?</h2><p>${mine()?.in_hand && inPlay() ? 'You’ll fold at your next turn if there’s a bet, then leave with what’s left. Sit down again any time tonight and you’ll get it back.' : 'Your chips are kept for you. Sit down again any time tonight and you’ll get the same amount back.'}</p><div class="row"><button class="danger" data-d="leave">Leave</button></div>`,
  scores: () => { const r = [...S.session].sort((a, b) => (b.now - b.bought) - (a.now - a.bought)); return `<h2>Scores</h2>${r.length ? `<table><tr><th>Player</th><th>Bought in</th><th>Has now</th><th>Up or down</th></tr>${r.map(x => { const d = x.now - x.bought; return `<tr><td>${esc(x.name)}</td><td class="n">${usd(x.bought)}</td><td class="n">${usd(x.now)}</td><td class="n ${d > 0 ? 'up' : d < 0 ? 'dn' : ''}">${d > 0 ? '+' : ''}${usd(d)}</td></tr>`; }).join('')}</table><p class="mut" style="margin-top:12px">Bets in the current hand count as yours until it ends.</p>` : '<p class="mut">Nobody has bought in yet.</p>'}`; },
  hands: () => `<h2>Last hands</h2>${S.hands.map(h => `<div class="hh"><b>Hand ${h.no}</b> · ${h.result.wins.map(w => `${esc(w.name)} won ${usd(w.amt)}${w.hand ? ` with ${esc(w.hand.toLowerCase())}` : ''}`).join(', ')}<div class="row">${h.board.map(c => card(c)).join('') || '<span class="mut">Ended before the flop</span>'}</div>${h.seats.filter(s => s.cards).map(s => { const w = h.result.showdown && h.result.wins.find(x => x.seat === s.seat); return `<div class="row">${s.cards.map(c => card(c)).join('')} <span>${esc(s.name)}</span>${w ? `<span class="wonw"><span class="mut">won with</span>${bestFive([...s.cards, ...h.board]).map(c => card(c)).join('')}</span>` : ''}</div>`; }).join('')}</div>`).join('') || '<p class="mut">No hands played yet.</p>'}`,
  host: () => { const g = S.game, d = v => (v / 100).toFixed(2); return `<h2>Host controls</h2><form data-f="config"><div class="g2"><label>Small blind<input id="cSb" inputmode="decimal" value="${d(g.sb)}"></label><label>Big blind<input id="cBb" inputmode="decimal" value="${d(g.bb)}"></label><label>Usual buy-in<input id="cBuy" inputmode="decimal" value="${d(g.buy_in)}"></label><label>Most per player (0 = no limit)<input id="cCap" inputmode="decimal" value="${d(g.cap)}"></label><label>Seconds per turn<input id="cSec" inputmode="numeric" value="${g.turn_secs}"></label></div><button class="pri">Save settings</button></form>
    <h3>Players</h3>${S.seats.map(s => `<div class="pl"><b>${esc(s.name)}</b><button class="sm" data-d="undo_buy" data-pid="${esc(s.pid)}">Undo last buy-in</button><button class="sm" data-d="sitout" data-pid="${esc(s.pid)}">Sit out</button><button class="sm" data-d="kick" data-pid="${esc(s.pid)}">Remove</button></div>`).join('') || '<p class="mut">Nobody is sitting down.</p>'}
    <h3>End the session</h3><p class="mut">Pause first and let the hand finish. Sending creates a game in the ledger with everyone’s buy-ins and final stacks, ready for you to check, save or discard. Both options empty this table.</p>
    <div class="row">${ask === 'to_ledger' || ask === 'clear' ? `<span>${ask === 'clear' ? 'Wipe these scores?' : 'Send these results to the real ledger?'}</span><button class="danger" data-d="${ask}">${ask === 'clear' ? 'Wipe' : 'Send'}</button><button data-d="no">Cancel</button>` : `<button data-ask="to_ledger" ${S.ledger_live ? 'disabled' : ''}>Send to ledger</button><button data-ask="clear">Clear without sending</button>`}</div>${S.ledger_live ? '<p class="mut" style="margin-top:10px">The ledger already has a game running. Save or discard it there before sending this one.</p>' : ''}`; },
};
function openDlg(n, redraw) {
  const typing = $('#dlgIn').contains(document.activeElement) && document.activeElement.matches('input');
  if (redraw && (typing || n === 'sit' || n === 'buy' || n === 'prefs')) return;
  const html = VIEWS[n]() + '<div class="close"><button data-d="x">Close</button></div>';
  if (redraw && html === dlgSig) return;
  dlg = n; dlgSig = html; $('#dlgIn').innerHTML = html; if (!$('#dlg').open) $('#dlg').showModal();
}
const shut = () => $('#dlg').close(); $('#dlg').addEventListener('close', () => { dlg = null; ask = null; });
$('#dlg').addEventListener('click', async e => {
  if (e.target.id === 'dlg') return shut(); const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.set) {
    const k = b.dataset.set, v = b.dataset.v, at = $('#dlg').scrollTop;
    if (k === 'reset') pref = { ...DEF, vol: '1' }; else pref[k] = v;
    store('tablePrefs', JSON.stringify({ ...pref, v: 2 })); applyPrefs(); if (S) draw(); openDlg('prefs'); $('#dlg').scrollTop = at;
    (k === 'reset' ? $('[data-set=reset]') : $(`[data-set="${k}"][data-v="${v}"]`))?.focus({ preventScroll: true }); if (k === 'vol') sfx('turn'); if (k === 'pack') { sfx('check'); sfx('raise', .45); sfx('win', 1); } return;
  }
  if (b.dataset.ask) { ask = b.dataset.ask; return openDlg('host'); }
  const d = b.dataset.d; if (!d) return; if (d === 'x') return shut(); if (d === 'no') { ask = null; return openDlg('host'); }
  const ok = await send({ type: d, pid: b.dataset.pid }); if (!ok) return;
  if (d === 'to_ledger') { shut(); toast('Sent. Opening the ledger…'); setTimeout(() => location.href = $('#ledger').href + '#tonight', 900); } else if (d === 'leave' || d === 'clear') shut(); else toast('Done.');
});
$('#dlg').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target.dataset.f, v = id => cents($(id).value);
  const a = f === 'sit' ? { type: 'sit', seat: ask, amt: $('#fAmt') ? v('#fAmt') : 0 } : f === 'add' ? { type: 'add', amt: v('#fAmt') } : { type: 'config', sb: v('#cSb'), bb: v('#cBb'), buy_in: v('#cBuy'), cap: v('#cCap'), turn_secs: parseInt($('#cSec').value, 10) };
  if (Object.values(a).some(x => x == null || Number.isNaN(x))) return toast('Fill in every box.');
  if (await send(a)) { shut(); if (f === 'config') toast('Settings saved.'); }
});
$('#bHands').onclick = () => S && openDlg('hands'); $('#bScores').onclick = () => S && openDlg('scores'); $('#bPrefs').onclick = () => openDlg('prefs'); $('#bHost').onclick = () => S && openDlg('host');
loop();
}
