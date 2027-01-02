'use strict';
{
const $ = s => document.querySelector(s), CFG = window.PG_CONFIG;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 1,000 rather than 1000, with pennies only when there are some
const C0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }), C2 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = c => (c % 100 ? C2 : C0).format(c / 100), usd = c => (c < 0 ? '−' : '') + '£' + money(Math.abs(c));
// Chips on the table can be shown as big blinds instead. Buying in, scores and paying up always stay in pounds
const BBF = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }), inBB = () => pref.money === 'bb' && S && S.game.bb > 0;
const chips = c => inBB() ? BBF.format(c / S.game.bb) + ' BB' : usd(c), both = c => inBB() ? `${usd(c)} <i>${chips(c)}</i>` : usd(c);
const cents = v => { const x = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isFinite(x) ? Math.round(x * 100) : null; };
const RK = '23456789TJQKA', SU = '♣♦♥♠';
const card = (c, cls = '') => c == null ? `<span class="c back ${cls}" aria-label="Hidden card"></span>` : `<span class="c ${c % 4 === 1 || c % 4 === 2 ? 'r' : ''} s${c % 4} ${cls}">${RK[c >> 2] === 'T' ? '10' : RK[c >> 2]}<i>${SU[c % 4]}\uFE0E</i></span>`;

/* The ledger and the table share a site address, so one personal link signs you in to both */
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
const qk = new URLSearchParams(location.search).get('k');
if (qk) { store('pgKey', qk); history.replaceState(null, '', location.pathname); }
// The spectators' link only lasts for this tab, and never replaces a player's own sign-in
const qw = new URLSearchParams(location.search).get('watch'); let watchKey = null;
try { if (qw) { sessionStorage.setItem('watchKey', qw); history.replaceState(null, '', location.pathname); } if (qk) sessionStorage.removeItem('watchKey'); watchKey = qw || sessionStorage.getItem('watchKey'); } catch { watchKey = qw; }
const KEY = qk || watchKey || store('pgKey');
// A screen left open picks up new versions by itself: it looks every few minutes, and swaps over once you've folded or nothing is going on
const VER = +(document.currentScript?.src.match(/v=(\d+)/)?.[1] || 0); let newer = 0, updated = false;
try { if (new URLSearchParams(location.search).has('new')) { history.replaceState(null, '', location.pathname); updated = true; } } catch {}
async function lookForUpdate() { try { const v = +((await (await fetch(`./?look=${Date.now()}`, { cache: 'no-store' })).text()).match(/app\.js\?v=(\d+)/)?.[1] || 0); if (v > VER) newer = v; } catch {} }
function swapOver() {
  if (!newer || !S || busy || document.hidden || $('#dlg').open || !$('#rx').hidden || $('#chatIn').value || document.activeElement?.matches?.('input')) return;
  const g = S.game, m = S.seats.find(s => s.pid === S.me.pid), free = g.phase === 'idle' || (g.phase !== 'done' && (!m || !m.in_hand || m.folded)); if (!free || S.rit) return;
  try { if (sessionStorage.getItem('swapped') === String(newer)) return; sessionStorage.setItem('swapped', newer); } catch { return; }   // one try for each version, so it can never go round in circles
  location.replace(`${location.pathname}?new=${newer}`);
}
if (VER) { setInterval(lookForUpdate, 180000); setInterval(swapOver, 4000); document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForUpdate(); }); }
let S = null, skew = 0, busy = false, wheel = 0, sndWait = 0, guard = 0, showing = 0, showTimer = null, raise = null, betKey = '', lastTurn = '', touched = false, warned = '', wonHand = null, shownBoard = '', dlg = null, dlgSig = '', ask = null, fails = 0, actx = null;

/* Each player's own look and sound, kept on this device */
const OPTS = {
  theme: ['Theme', [['blue', 'Midnight', '#3b7bff'], ['green', 'Classic green', '#1b9a5e'], ['red', 'Burgundy', '#d63a4c'], ['purple', 'Purple', '#8a5cf0'], ['black', 'Black', '#7c808c']]],
  bg: ['Background', [['black', 'Black'], ['sunset', 'Sunset drive'], ['grid', 'Neon grid'], ['city', 'City lights'], ['ocean', 'Pink ocean'], ['space', 'Deep space'], ['haze', 'Soft haze'], ['snow', 'Snowy peaks'], ['lake', 'Alpine lake'], ['north', 'Northern lights'], ['mist', 'Misty forest'], ['autumn', 'Autumn peaks'], ['charcoal', 'Charcoal', '#24262d'], ['slate', 'Slate', '#3a4354'], ['navy', 'Navy', '#101f47'], ['teal', 'Teal', '#0c414a'], ['forest', 'Forest', '#103a2a'], ['wine', 'Wine', '#4b1026'], ['coffee', 'Coffee', '#3a2519'], ['plum', 'Plum', '#34165f'], ['vapour', 'Vapour', 'linear-gradient(160deg,#ff5fb5,#8a4be0,#25c8dc)'], ['dusk', 'Dusk', 'linear-gradient(180deg,#2a1a6e,#b5407f,#ff9357)'], ['candy', 'Candy', 'linear-gradient(160deg,#ff8ac4,#7a3fd6)'], ['aurora', 'Aurora', 'linear-gradient(160deg,#0b2a3c,#14936f,#5a2c9e)'], ['ember', 'Ember', 'linear-gradient(180deg,#16070a,#7c1620,#f0662b)'], ['lagoon', 'Lagoon', 'linear-gradient(180deg,#07223f,#0f7f8c,#7fe0c0)'], ['royal', 'Royal', 'linear-gradient(160deg,#0b0b26,#3b1f8f,#c03fa0)'], ['smoke', 'Smoke', 'linear-gradient(180deg,#0b0c0f,#4a4e5a)'], ['own', 'Your own']]],
  size: ['Card size', [['.76', 'Small'], ['.88', 'Normal'], ['1', 'Large'], ['1.12', 'Extra large']]],
  face: ['Card font', [['modern', 'Modern'], ['classic', 'Classic'], ['tall', 'Tall'], ['rounded', 'Rounded']]],
  back: ['Card backs', [['match', 'Automatic'], ['blue', 'Blue', '#3b7bff'], ['red', 'Red', '#d9485a'], ['black', 'Black', '#3a3c45']]],
  deck: ['Suit colours', [['two', 'Red and black'], ['four', 'Four colours']]],
  vol: ['Sound', [['0', 'Off'], ['.4', 'Quiet'], ['1', 'Normal'], ['2', 'Loud']]],
  pack: ['Which sounds', [['casino', 'All of them'], ['min', 'Only the important ones']]],
  money: ['Chips on the table', [['gbp', 'Pounds'], ['bb', 'Big blinds']]],
  hand: ['Show what I have', [['on', 'On'], ['off', 'Off']]],
  chat: ['Chat', [['on', 'Show'], ['off', 'Hide']]],
  react: ['Emoji reactions', [['on', 'Show'], ['off', 'Hide']]],
  anim: ['Animations', [['on', 'On'], ['off', 'Off']]],
};
const DEF = { theme: 'blue', bg: 'black', own: '#5b2a86', size: '.88', back: 'match', face: 'modern', deck: 'two', vol: store('tableSound') === 'off' ? '0' : '1', pack: 'casino', money: 'gbp', hand: 'on', chat: 'on', react: 'on', anim: 'on' };
let pref = { ...DEF }; try { const p = JSON.parse(store('tablePrefs') || '{}'); for (const k in OPTS) if (OPTS[k][1].some(o => o[0] === p[k])) pref[k] = p[k]; if (p.v !== 2) pref.hand = 'on'; if (/^#[0-9a-f]{6}$/i.test(p.own)) pref.own = p.own; } catch {}
function applyPrefs() { const r = document.documentElement; for (const k of ['theme', 'bg', 'face', 'back', 'deck', 'anim']) r.dataset[k] = pref[k]; r.style.setProperty('--cs', pref.size); const c = pref.bg === 'own' ? pref.own : OPTS.bg[1].find(o => o[0] === pref.bg)[2]; r.classList.toggle('paint', !!c); r.style.setProperty('--paint', c || 'none'); }
// Backgrounds come in groups: pictures, plain colours, gradients, and any colour you like
const bgGroups = () => { const os = OPTS.bg[1], b = ([v, l, c]) => `<button data-set="bg" data-v="${v}" aria-pressed="${pref.bg === v}"><span class="scn s-${v}" aria-hidden="true"${c || v === 'own' ? ` style="background:${c || pref.own}"` : ''}></span>${l}</button>`, n = os.findIndex(o => o[0] === 'charcoal'), m = os.findIndex(o => o[0] === 'vapour');
  return [['Pictures', os.slice(1, n), ''], ['Solid colours', [os[0], ...os.slice(n, m)], 'few'], ['Gradients', os.slice(m, -1), 'few']].map(([t, x, c]) => `<h4>${t}</h4><div class="ch ${c}">${x.map(b).join('')}</div>`).join('') + `<h4>Your own colour</h4><div class="ch few">${b(os.at(-1))}<label class="pick">Choose a colour<input type="color" id="ownCol" value="${pref.own}"></label></div>`; };
applyPrefs();

// A request that hangs (a wifi blip) is dropped and tried again rather than freezing the table
async function rpc(fn, args) {
  const r = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, { signal: AbortSignal.timeout ? AbortSignal.timeout(fn === 'table_poll' ? 5000 : 9000) : undefined, method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(j && ['P0001', '28000'].includes(j.code) ? j.message : 'That didn’t work. Check what you typed and try again.'); e.signin = j && j.code === '28000'; e.http = r.status; throw e; }
  return j;
}
function sync(t, warn) { $('#sync').textContent = t; $('#sync').className = warn ? 'warn' : ''; }
let tT; function toast(m) { const t = $('#toast'); ($('#dlg').open ? $('#dlg') : document.body).append(t); t.textContent = m; t.classList.add('on'); clearTimeout(tT); tT = setTimeout(() => t.classList.remove('on'), 4000); }
// The hand history only comes when it has changed. hh is its fingerprint, and if ours ever doesn't match we ask for the lot again
let whole = false;
function take(v) {
  if (!v || (S && v.rev < S.rev)) return;
  if (!v.hands) { if (!S || S.hh !== v.hh) { whole = true; return; } v.hands = S.hands; } else if (v.hh == null && S && S.hh && JSON.stringify(v.hands) === JSON.stringify(S.hands)) v.hh = S.hh;
  whole = false; const wait = S ? events(S, v) : 0; const over = S && v.sent && v.sent !== S.sent; S = v; skew = v.now - Date.now(); sndWait = wait; draw(); sndWait = 0;
  if (over) showRecap();   // the game has just been sent to the ledger, so everyone gets the report
}
function noLink(changed) { S = null; $('#felt').hidden = true; $('#bar').innerHTML = `<h2>${changed ? 'That link has changed' : 'Open your personal link first'}</h2><p class="hint">It’s the same link you use for the ledger. Open it once on this device, or ask the host for your current one.</p>`; sync('Not signed in', 1); }
// Browsers slow a hidden tab's timers to as little as once a minute, which would miss your turn while you're in Discord. A worker's timer isn't slowed.
let ticker = null, wakeUp = null;
try { ticker = new Worker('tick.js'); ticker.onmessage = () => wakeUp?.(); ticker.onerror = () => { ticker = null; wakeUp?.(); }; } catch {}
const rest = ms => new Promise(go => { wakeUp = go; if (ticker) ticker.postMessage(ms); else setTimeout(go, ms); });
for (const ev of ['online', 'focus']) addEventListener(ev, () => wakeUp?.()); document.addEventListener('visibilitychange', () => { if (!document.hidden) wakeUp?.(); });
// A tab left open on a quiet table eases off after ten minutes, and picks straight up again when you touch it or something happens
let stir = Date.now(), stirRev = 0; const quiet = () => Date.now() - stir > 600000;
for (const ev of ['pointerdown', 'pointermove', 'keydown', 'focus']) addEventListener(ev, () => { const q = quiet(); stir = Date.now(); if (q) wakeUp?.(); }, { passive: true });
async function loop() {
  if (!KEY) return noLink(false);
  let wait = 1000;
  if (!busy) try { const v = await rpc('table_poll', { k: KEY, seen: S && !whole ? S.rev : 0, rx: rxLast, hh: S && !whole && S.hh || '' }), first = !S; if (v && v.rev != null) take(v); if (v && v.rx) caught(v.rx, first); fails = 0; sync('Live'); }
  catch (e) { if (e.signin) return noLink(true); if (++fails > 1) sync('Reconnecting…', 1); wait = Math.min(8000, 1000 * fails); }
  const g = S && S.game; if (S && S.rev !== stirRev) { stirRev = S.rev; stir = Date.now(); }
  // quickest while a hand is on and you're in the game; slower when nothing can happen
  if (fails) wait = Math.min(8000, 1000 * fails); else if (document.hidden && !(S && S.me.seat)) wait = 8000; else if (g && g.phase === 'idle' && quiet()) wait = S.me.seat ? 5000 : 15000; else if (g && !g.running && g.phase === 'idle') wait = 2500; else if (g && S.me.seat && g.phase !== 'idle') wait = 450;
  await rest(wait); loop();
}
async function send(a) {
  if (busy) return false; busy = true; bar();
  try { const v = await rpc('table_act', { k: KEY, a }); busy = false; take(v); return true; }
  catch (e) { busy = false; if (e.signin) { noLink(true); return false; } toast(e.http ? e.message : 'Can’t reach the table. Check your connection.'); bar(); return false; }
}

/* ---------- table ---------- */
// Nine places clockwise from the bottom, as x/y % of the felt: seat, bet, dealer button
const WIDE = [[50, 86], [24, 84], [8, 51], [8, 26], [28, 12], [50, 11], [72, 12], [92, 26], [92, 51]];
// Shorter windows: the side seats move up to stay clear of the controls
const SHORT = [[50, 86], [24, 84], [8, 45], [8, 20], [28, 12], [50, 11], [72, 12], [92, 20], [92, 45]];
const TALL = [[50, 84], [15, 84], [14, 61], [14, 27], [31, 12], [69, 12], [86, 27], [86, 61], [85, 84]];
// Nobody at the bottom to make room for, so everything is even
const WATCH = [[50, 82], [27, 82], [9, 62], [10, 33], [31, 12], [69, 12], [90, 33], [91, 62], [73, 82]];
const tall = () => { const f = $('#felt'); return f.clientWidth < 760 && f.clientHeight > f.clientWidth * .72; };
const seatOf = n => S.seats.find(s => s.seat === n), mine = () => S.seats.find(s => s.pid === S.me.pid && s.seat === S.me.seat);
const inPlay = () => !['idle', 'done'].includes(S.game.phase);
const sevenSay = x => `<b>7-2 bonus!</b> ${esc(x.name)} gets ${usd(x.got)} (${usd(x.each)} each)`;
function draw() {
  $('#felt').hidden = false;
  const g = S.game, T = tall() ? TALL : S.me.seat ? ($('#felt').clientHeight < 720 ? SHORT : WIDE) : WATCH, base = S.me.seat || 1, won = {}, wonWith = {};
  $('#bHost').hidden = !S.me.mod; $('#ledger').hidden = S.me.watch; $('#watching').hidden = !S.me.watch;
  if (g.result) for (const w of g.result.wins) { won[w.seat] = (won[w.seat] || 0) + w.amt; if (!wonWith[w.seat]) wonWith[w.seat] = w.hand; }
  const freshWin = g.phase === 'done' && wonHand !== g.no, wins = g.phase === 'done' ? g.result.wins : [];
  if (freshWin) { wonHand = g.no; showing = 0; clearInterval(showTimer); if (wins.length > 1) { const no = g.no; showTimer = setInterval(() => { if (!S || S.game.no !== no || S.game.phase !== 'done') return clearInterval(showTimer); showing++; draw(); }, Math.max(1500, (g.bomb || g.twice ? 3500 : (8300 + 2000 * Math.min(2, g.result.pots.length - 1)) / wins.length))); } }
  const done_ = g.phase === 'done', potNow = done_ ? g.result.pots.reduce((a, p) => a + p.amt, 0) : 0, huge = done_ && potNow >= BIG * g.bb, beat = done_ ? badBeat(S) : null;
  // with several winners, take turns showing each one's five cards
  const act = wins.length ? wins[showing % wins.length] : null, actSeat = act && act.hand ? seatOf(act.seat) : null, used = actSeat && actSeat.cards ? bestFive([...actSeat.cards, ...(act.board === 2 ? g.board2 : g.board)]) : null;
  // with two boards, each one shows its own winner at the same time instead of taking turns
  const pair = wins.length && (g.bomb || g.twice) && g.result.showdown ? [1, 2].map(n => { const ws = wins.filter(w => w.board === n), w = ws[showing % (ws.length || 1)], s = w && w.hand && seatOf(w.seat); return { ws, seat: w && w.seat, five: s && s.cards ? bestFive([...s.cards, ...(n === 2 ? g.board2 : g.board)]) : null }; }) : null;
  $('#felt').classList.toggle('watch', !S.me.seat);
  const luck = g.runout ? chances() : {}, topLuck = Math.max(...Object.values(luck), 0);
  let h = '';
  for (let n = 1; n <= 9; n++) {
    const i = (n - base + 9) % 9, [x, y] = S.me.seat || i || !tall() ? T[i] : [50, 84], s = seatOf(n), at = `left:${x}%;top:${y}%`;
    if (!s) { h += `<div class="seat" style="${at}"><div class="hole"></div>${!S.me.seat && S.me.pid ? `<button class="empty" data-sit="${n}" aria-label="Sit in seat ${n}">Sit</button>` : (S.me.seat || S.me.watch ? '<span class="gap">Empty</span>' : '<span class="empty">Open</span>')}</div>`; continue; }
    const me = n === S.me.seat, open_ = (s.shown || !!s.peek) && g.phase === 'done', has = s.in_hand && (!s.folded || me || open_), turn = g.turn === n;
    const cards = has ? (s.cards && s.cards.length ? s.cards : s.peek || [null, null]) : [];
    const f = flash[s.pid], fl = f && f.no === g.no && f.until > Date.now() && !won[n] ? f.t : '';
    const shows = open_ && !(g.result && g.result.showdown && !s.folded);
    const pc = luck[n] == null ? '' : `<span class="pct n ${luck[n] === topLuck ? 'lead' : ''}">${pcs(luck[n])}</span>`;
    const unlucky = beat && beat.seat === n;
    const note = unlucky ? 'Bad beat' : shows && !won[n] ? (s.shown ? 'Shows' : 'Shows one') : S.rit && s.in_hand && !s.folded ? (S.rit.yes.includes(s.pid) ? 'Said twice' : 'Choosing…') : fl ? fl : won[n] ? `Won ${chips(won[n])}` : s.leaving ? 'Leaving' : s.gone ? 'Connection lost' : s.away ? 'Away' : s.in_hand && s.stack === 0 && inPlay() ? 'All in' : s.pending ? `+${usd(s.pending)} next hand` : inPlay() && s.last ? s.last : '';
    const b = buyFx[s.pid], chip = chipOn(b, g) ? `<span class="buyin n ${b.fresh ? 'fresh' : ''}">+${usd(b.amt)}</span>` : ''; if (b) b.fresh = false;
    const made = pair && !me ? '' : wonWith[n] || (me ? (pref.hand === 'on' ? holding(s) : '') : s.shown ? theirs(s) : '');
    h += `<div data-seat="${n}" class="seat ${me ? 'me' : ''} ${cards.length ? 'cards' : ''} ${turn ? 'turn' : ''} ${won[n] ? 'won' : ''} ${won[n] && freshWin ? 'pop' : ''} ${open_ ? '' : (s.in_hand && s.folded) || s.away || (!s.in_hand && inPlay()) ? 'out' : ''}" style="${at}"><div class="hole">${cards.map(c => card(c, pair ? (won[n] ? (pair.some(b => b.seat === n && b.five && b.five.includes(c)) ? 'hit' : 'dim') : '') : used && act.seat === n ? (used.includes(c) ? 'hit' : 'dim') : '')).join('')}</div>${pc}${me && g.phase === 'done' && s.in_hand && !s.shown ? `<div class="showme" role="group" aria-label="Show your cards">${s.peek ? '<span>Show</span>' + s.cards.filter((c, i) => s.peek[i] == null).map(c => `<button data-show="${c}">the other</button>`).join('') : `<span>Show</span>${s.cards.map(c => `<button data-show="${c}" class="${c % 4 === 1 || c % 4 === 2 ? 'r' : ''}" aria-label="Show only this card">${RK[c >> 2] === 'T' ? '10' : RK[c >> 2]}${SU[c % 4]}\uFE0E</button>`).join('')}<button data-show="all">Both</button>`}</div>` : ''}${me && pref.react === 'on' ? `<button class="rxb" data-rx aria-expanded="${rxOn}" aria-label="Send a reaction" title="Throw an emoji">😀</button>` : ''}<div class="plate">${chip}<span class="nm">${g.squid && g.marks.includes(s.pid) ? '<span class="sq" title="Still has a marker" aria-label="Still has a marker">🦑</span> ' : ''}${esc(s.name)}</span><span class="st n">${chips(s.stack)}</span>${made ? `<span class="has">${esc(made)}</span>` : ''}${turn ? '<div class="time"><i></i></div><span class="secs n" hidden></span>' : ''}${g.button === n && g.no ? '<span class="btnD" title="Dealer">D</span>' : ''}</div>${note ? `<span class="tag ${won[n] ? 'w' : ''} ${s.gone && note === 'Connection lost' ? 'lost' : unlucky ? 'bb' : fl || shows ? 'fl' : ''}">${esc(note)}</span>` : ''}</div>`;
    const cx = 50, cy = 46, k = tall() ? ($('#felt').clientHeight < 440 ? .43 : .36) : .33, lift = i === 0 ? .5 : k;
    if (s.bet && inPlay()) h += `<span class="bet n" style="left:${x + (cx - x) * lift}%;top:${y + (cy - y) * lift}%">${chips(s.bet)}</span>`;
  }
  $('#seats').innerHTML = h;
  const pot = g.phase === 'done' ? g.result.pots.reduce((a, p) => a + p.amt, 0) : S.seats.reduce((a, s) => a + (s.in_hand ? s.total : 0), 0);
  const old = shownBoard.startsWith(g.no + ':') ? shownBoard.split(':')[1].split(',').filter(Boolean).length : 0;
  let msg = '';
  const sides = g.phase === 'done' && g.result.showdown && g.result.pots.length > 1 && g.result.pots.every(p => p.win), lay = inPlay() ? layers() : [];
  const potsHTML = sides && !pair ? `<div class="pots won">${potWins(1).map(w => `<div class="${act && w.seats.includes(act.seat) ? 'now' : ''}">${w.html}</div>`).join('')}</div>` : lay.length > 1 ? `<div class="pots">${lay.map((p, i) => `<div><i>${potName(i, lay.length)}</i> <b class="n">${chips(p.amt)}</b> <em>${esc(people(p.who))}</em></div>`).join('')}</div>` : '';
  if (pair || (sides && act)) msg = ''; else if (act && !g.result.showdown) msg = `${act.name} wins ${chips(wins.reduce((a, w) => a + w.amt, 0))}`;
  else if (act) msg = `${act.name} wins ${chips(act.amt)}${act.board ? half(act.board, g.twice) : ''}${act.hand ? ' with ' + act.hand.toLowerCase() : ''}${wins.length > 1 ? ` (${showing % wins.length + 1} of ${wins.length})` : ''}`;
  else if (S.rit) { const w = S.seats.filter(s => s.in_hand && !s.folded && !S.rit.yes.includes(s.pid)).map(s => s.seat === S.me.seat ? 'you' : s.name); msg = $('#felt').clientWidth < 760 ? (w.length > 1 ? `Run it twice? Waiting for ${w.length}` : w[0] === 'you' ? 'Run it twice? Up to you' : `Run it twice? Up to ${w[0]}`) : `Run it twice? Waiting for ${w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w.at(-1) : w[0]} to choose`; }
  else if (g.runout) { const no = g.acts.findLast?.(m => m.no === g.no && m.t === 'Once'), who = no && S.seats.find(s => s.pid === no.pid); msg = g.twice ? 'Everyone said yes' : who ? `${who.seat === S.me.seat ? 'You' : who.name} chose to run it once` : 'All in'; }
  else if (!S.me.seat && S.me.pid && S.seats.length < 9) msg = S.back > 0 ? `Welcome back. Take any seat to get your ${usd(S.back)} back` : 'Take an open seat to join';
  else if (g.phase === 'idle') msg = g.running ? 'Waiting for at least two players' : S.seats.length > 1 ? 'The host starts the game' : 'Take a seat to get going';
  else if (!g.running) msg = 'Pausing after this hand';
  else if (g.bomb_next) msg = 'Next hand is a bomb pot';
  const row = (cs, n) => `<div class="board">${[0, 1, 2, 3, 4].map(i => cs[i] == null ? '<span class="c slot"></span>' : card(cs[i], (i >= old ? 'new ' : '') + (pair ? (pair[n - 1].five ? (pair[n - 1].five.includes(cs[i]) ? 'hit' : 'dim') : '') : used ? (n === (act.board || 1) && used.includes(cs[i]) ? 'hit' : 'dim') : ''))).join('')}</div>`, cap = n => pair ? `<div class="cap b${n}">${sides ? potWins(n).map(w => `<span>${w.html}</span>`).join('') : shares(pair[n - 1].ws)}</div>` : '', sq = g.phase === 'done' && g.result.squid;
  $('#mid').classList.toggle('two', !!(g.bomb || g.twice));
  $('#mid').innerHTML = `<div class="potrow">${huge ? '<span class="boom bigpot">Big pot</span>' : ''}${g.bomb ? '<span class="boom">Bomb pot</span>' : g.twice ? '<span class="boom twice">Running it twice</span>' : ''}${pot ? `<span class="pot n">${chips(pot)}</span>` : ''}</div>${sides ? '' : potsHTML}${row(g.board, 1)}${cap(1)}${g.bomb || g.twice ? row(g.board2, 2) + cap(2) : ''}${sides ? potsHTML : ''}<div class="msg ${S.rit ? 'ask' : ''} ${g.phase === 'done' ? 'win' : ''} ${freshWin ? 'pop' : ''}">${esc(msg)}</div>${S.me.mod && g.phase === 'idle' && !g.no && !g.shuffled && S.seats.length > 1 ? '<button class="shuf" data-shuffle title="Works once, before the first hand">Shuffle seats</button>' : ''}${beat ? `<div class="sqmsg beat"><b>Bad beat!</b> ${esc(beat.name)} ${beat.say}</div>` : ''}${(done_ && g.result.seven || []).map(x => `<div class="sqmsg sev">${sevenSay(x)}</div>`).join('')}${sq ? `<div class="sqmsg">🦑 ${esc(sq.name)} had the last marker and pays ${sq.to > 1 ? 'the table ' : ''}${usd(sq.owe)}${sq.short ? ` (${usd(sq.short)} added as a buy-in)` : ''}</div>` : ''}${used && !pair ? `<div class="used" aria-label="Winning five cards">${used.map(c => card(c)).join('')}</div>` : ''}`;
  shownBoard = `${g.no}:${g.board.join(',')}`;
  const tk = S.me.seat && g.turn === S.me.seat ? `${g.no}${g.phase}${g.cur_bet}` : '';
  // buttons wait half a second, so a double tap can't also play your next turn
  if (tk && tk !== lastTurn) { if (!plan) { guard = Date.now() + 500; setTimeout(bar, 520); sfx('turn', sndWait); } } lastTurn = tk; const ask2 = S.rit && S.rit.ask ? g.no : 0; if (ask2 && ask2 !== ritHeard) { ritHeard = ask2; sfx('turn', sndWait); }
  document.title = tk ? '● Your turn' : ask2 ? '● Run it twice?' : 'Poker table';
  if (freshWin && Object.keys(won).length) { sfx(won[S.me.seat] ? 'win' : 'other', sndWait); if (huge) { sfx('big', sndWait + .25); confetti(); } if (beat) sfx('beat', sndWait + (huge ? 1.9 : .7)); flyChips(Object.keys(won)); }
  chatFit(); bar(); clock(); gameClock(); openRx(); if (dlg) openDlg(dlg, true); if (tip) showTip(tip);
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
// Real recordings of chips, cards and a knock on wood (see sounds/LICENSE.txt). Lists are takes to choose between, so repeats don't sound identical
const TAKES = { check: ['check1', 'check2'], call: ['chip1', 'chip2', 'chip3'], raise: ['raise1', 'raise2', 'raise3'], allin: ['allin3'], fold: ['fold1', 'fold2'], deal: ['deal1', 'deal2'], flip: ['flip1', 'flip2'],
  buy: ['buy1'], bomb: ['planted2'], squid: ['squid2'], turn: ['turn'], low: ['low'], blinds: ['blinds'], win: ['pot'], other: ['pot'], big: ['big'], beat: ['beat'], seven: ['seven'] };
const LOUD = { other: .5 }, QUIET = ['deal', 'flip', 'fold', 'other', 'buy', 'call', 'raise'];
const clips = {}, lastTake = {}; let spare = false;
// Only the window you used last makes sound, so two open tabs can't play everything twice
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('table-sound') : null, claim = () => { spare = false; tabs?.postMessage(1); };
if (tabs) tabs.onmessage = () => { spare = true; };
function wake() { try { actx ??= new AudioContext(); if (actx.state === 'suspended') actx.resume(); Object.values(TAKES).flat().forEach(clip); } catch {} }
const clip = n => clips[n] ??= fetch(`sounds/${n}.mp3`).then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)).catch(() => { delete clips[n]; });
addEventListener('pointerdown', () => { claim(); wake(); }); addEventListener('keydown', () => { claim(); wake(); }); addEventListener('focus', claim);
async function sfx(n, d = 0, test) {
  const vol = +pref.vol * (LOUD[n] || 1);
  if (!vol || !actx || (!test && (spare || (pref.pack === 'min' && QUIET.includes(n))))) return;
  const due = actx.currentTime + d, set = TAKES[n], k = set.length > 1 ? (lastTake[n] = ((lastTake[n] ?? -1) + 1 + Math.floor(Math.random() * (set.length - 1))) % set.length) : 0, b = await clip(set[k]);
  if (!b || actx.state !== 'running') return; const s = actx.createBufferSource(), v = actx.createGain(); s.buffer = b; s.playbackRate.value = n === 'turn' || n === 'low' ? 1 : .97 + Math.random() * .06; v.gain.value = vol; s.connect(v).connect(actx.destination); s.start(Math.max(due, actx.currentTime));
}
// Splits what's in the middle into the main pot and side pots, once somebody is all in for less than the others
function layers() {
  const P = S.seats.filter(s => s.in_hand), live = P.filter(s => !s.folded), lv = [...new Set(live.filter(s => !s.stack).map(s => s.total))].sort((a, b) => a - b), out = []; let prev = 0;
  for (const l of [...lv, Infinity]) { const amt = P.reduce((a, s) => a + Math.max(0, Math.min(s.total, l) - prev), 0), who = live.filter(s => s.stack || s.total > prev); prev = l; if (amt && who.length > 1) out.push({ amt, who }); }
  return out;
}
const potName = (i, n) => i ? n > 2 ? `Side pot ${i}` : 'Side pot' : 'Main pot';
const people = a => { const n = a.map(s => s.seat === S.me.seat ? 'you' : s.name); return n.length > 3 ? `${n.length} players` : n.join(', '); };
// Who took each pot on a board, once there's more than one. Pots with the same winner share a line
function potWins(b) {
  const { pots, wins } = S.game.result, by = [];
  pots.forEach((p, i) => { const part = p.win.length > 1 ? (b === 1 ? p.amt - (p.amt >> 1) : p.amt >> 1) : p.amt, k = (p.win[b - 1] || []).join(), x = by.find(q => q.k === k); if (!part) return; if (x) { x.amt += part; x.is.push(i); } else by.push({ k, amt: part, is: [i], seats: p.win[b - 1] }); });
  return by.map(x => { const ws = x.seats.map(n => wins.find(w => w.seat === n && (w.board || 1) === b)).filter(Boolean), all = x.is.length === pots.length;
    return { seats: x.seats, html: `<i>${all ? (all && pots.length === 2 ? 'Both pots' : 'All pots') : x.is.map(i => potName(i, pots.length)).join(' + ')}</i> <b class="n">${chips(x.amt)}</b> <b>${ws.map(w => esc(w.name)).join(' & ')}</b>${ws.length > 1 ? ' split it' : ''}${ws[0]?.hand ? `<em>${esc(ws[0].hand.toLowerCase())}</em>` : ''}` }; });
}
// Who won one board. People who tied share a line
function shares(ws) {
  const by = []; for (const w of ws) { const x = by.find(q => q.hand === w.hand && Math.abs(q.amt - w.amt) < 2); if (x) x.who.push(w.name); else by.push({ hand: w.hand, amt: w.amt, who: [w.name] }); }
  return by.map(x => `<span><b>${x.who.map(esc).join(' & ')}</b> <b class="n">${chips(x.amt)}</b>${x.who.length > 1 ? ' each' : ''} ${esc((x.hand || '').toLowerCase())}</span>`).join('');
}
// Works out what has happened since the last update, for the sounds and the buy-in chips
const buyFx = {}, flash = {};
// a buy-in chip stays for 10 seconds or until the next hand, whichever is longer
const chipOn = (b, g) => b && (b.until > Date.now() || b.no === g.no);
function events(a, b) {
  const ga = a.game, gb = b.game, out = [], same = ga.no === gb.no && ga.phase !== 'done' && ga.phase !== 'idle';
  for (const y of b.session) { const x = a.session.find(q => q.pid === y.pid), d = y.bought - (x ? x.bought : 0); if (d > 0) { buyFx[y.pid] = { amt: d + (chipOn(buyFx[y.pid], ga) ? buyFx[y.pid].amt : 0), until: Date.now() + 10000, no: gb.no, fresh: true }; out.push('buy'); setTimeout(() => S && draw(), 10100); } }
  const seen = ga.acts.at(-1)?.i || 0;
  for (const m of gb.acts) if (m.i > seen) { flash[m.pid] = { t: ({ Twice: 'Said twice', Once: 'Said once' }[m.t] || m.t) + (m.auto ? ' (away)' : ''), no: m.no, until: Date.now() + 2600 }; if (!['Time bank', 'Extra time', 'Twice', 'Once'].includes(m.t)) out.push({ Fold: 'fold', Check: 'check', Call: 'call', 'All in': 'allin' }[m.t] || 'raise'); }
  if (gb.acts.length && gb.acts.at(-1).i > seen) setTimeout(() => S && draw(), 2650);
  if (gb.shuffled && !ga.shuffled) { out.push('deal'); banner('Seats shuffled', b.me.seat ? `You’re now in seat ${b.me.seat}` : '', null, 4000, 'plain'); }
  if (gb.bb !== ga.bb || gb.sb !== ga.sb) setTimeout(() => banner(`Blinds are now ${usd(gb.sb)}/${usd(gb.bb)}`, gb.up_mins > 0 && gb.up_how !== 'alert' ? `Next rise in ${gb.up_mins} minutes` : ''), 300);
  if (gb.no > ga.no && gb.phase !== 'done') { out.push(gb.bomb ? 'bomb' : 'deal'); if (gb.bomb) banner('💣 Bomb pot', 'Two boards. Best hand on each wins half', null, 3600); }
  if (gb.phase === 'done' && gb.result.seven && !(ga.no === gb.no && ga.phase === 'done')) { const no = gb.no; setTimeout(() => { if (!S || S.game.no !== no) return; sfx('seven'); for (const x of S.game.result.seven || []) payUp(x.seat); }, badBeat(b) ? 2700 : 1900); }   // once the pot has landed
  if (gb.phase === 'done' && gb.result.squid && !(ga.no === gb.no && ga.phase === 'done')) { const t = gb.result.seven ? 4600 : badBeat(b) ? 3900 : 1500, no = gb.no, pid = gb.result.squid.pid; setTimeout(() => S && S.game.no === no && inkSquid(pid), t - 650); setTimeout(() => sfx('squid'), t); }   // after the bad beat sound, if there is one
  if (same && gb.board.length > ga.board.length) out.push('flip');
  // an all in is a longer sound, so whatever comes next waits for it to land
  const heard = [...new Set(out)].slice(0, 3); let at = 0; for (const n of heard) { sfx(n, at); at += n === 'allin' ? 1.5 : n === 'bomb' ? 2 : .28; }
  return at;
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
  if (S.hand2) return `${S.game.twice ? '1st' : 'Top'}: ${S.hand}\n${S.game.twice ? '2nd' : 'Bottom'}: ${S.hand2}`;
  return S.hand || twoCards(s);
}
// Anyone whose cards are face up
const theirs = s => !s.cards || s.cards.length < 2 ? '' : s.has2 ? `${S.game.twice ? '1st' : 'Top'}: ${s.has}\n${S.game.twice ? '2nd' : 'Bottom'}: ${s.has2}` : s.has || twoCards(s);
function twoCards(s) {
  const W = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'], [a, b] = [...s.cards].sort((x, y) => (y >> 2) - (x >> 2)), cap = t => t[0].toUpperCase() + t.slice(1);
  return a >> 2 === b >> 2 ? `Pair of ${W[a >> 2]}${W[a >> 2] === 'six' ? 'es' : 's'}` : `${cap(W[a >> 2])} ${W[b >> 2]}${a % 4 === b % 4 ? ', suited' : ''}`;
}

/* ---------- the night so far ---------- */
let track = [], trackKey = '', open = null, tip = null, pinned = false;
const hm = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
async function loadTrack() {
  if (!S) return; const key = `${S.game.started}:${S.game.phase === 'done' ? S.game.no : S.game.no - 1}`; if (key === trackKey) return;
  trackKey = key; try { track = await rpc('table_track', { k: KEY }); } catch { trackKey = ''; return; }
  if (tip) showTip(tip); if (dlg === 'scores') openDlg('scores', true);
}
// One player's chips after every hand, with what they'd bought in for as a dashed line
/* ---------- big pots and bad beats ---------- */
const BIG = 100, BEAT = 20, FAV = .8;   // a big pot is 100 big blinds; a bad beat needs a 20 blind pot and an 80% favourite who lost
// Best hand from up to seven cards as one number, quick enough to try every possible board
function power(cs) {
  const n = new Array(13).fill(0), su = [0, 0, 0, 0], sm = [0, 0, 0, 0]; let all = 0;
  for (const c of cs) { const r = c >> 2, s = c & 3; n[r]++; su[s]++; sm[s] |= 1 << r; all |= 1 << r; }
  const run = m => { for (let h = 12; h >= 4; h--) if ((m >> (h - 4) & 31) === 31) return h + 1; return (m & 4111) === 4111 ? 4 : 0; };
  const top = (m, k) => { let v = 0; for (let r = 12; r >= 0 && k; r--) if (m >> r & 1) { v = v * 13 + r; k--; } while (k--) v *= 13; return v; };
  const mk = (t, v) => t * 1e6 + v, f = su.findIndex(x => x > 4); if (f >= 0) { const s = run(sm[f]); if (s) return mk(8, s); }
  const four = n.lastIndexOf(4), three = n.lastIndexOf(3); let p1 = -1, p2 = -1; for (let r = 12; r >= 0; r--) if (n[r] >= 2 && r !== three) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  if (four >= 0) return mk(7, four * 13 + top(all & ~(1 << four), 1)); if (three >= 0 && p1 >= 0) return mk(6, three * 13 + p1);
  if (f >= 0) return mk(5, top(sm[f], 5)); const s = run(all); if (s) return mk(4, s); if (three >= 0) return mk(3, three * 169 + top(all & ~(1 << three), 2));
  if (p2 >= 0) return mk(2, p1 * 169 + p2 * 13 + top(all & ~(1 << p1) & ~(1 << p2), 1)); if (p1 >= 0) return mk(1, p1 * 2197 + top(all & ~(1 << p1), 3)); return top(all, 5);
}
// Each player's share of the pot on average, over every way the board could finish
function odds(hands, board, gone = [], seed = 1, tries = 12000) {
  const used = new Set([...board, ...gone, ...hands.flat()]), deck = []; for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const eq = hands.map(() => 0); let runs = 0;
  const go = b => { const v = hands.map(h => power([...h, ...b])), m = Math.max(...v), k = v.filter(x => x === m).length; v.forEach((x, i) => { if (x === m) eq[i] += 1 / k; }); runs++; };
  if (board.length < 3) {                                       // too many boards to try them all, so sample; the seed gives everyone the same answer
    let r = seed * 2654435761 >>> 0; const rnd = n => { r = r + 0x6D2B79F5 >>> 0; let t = Math.imul(r ^ r >>> 15, 1 | r); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % n; };
    for (let k = 0; k < tries; k++) { for (let i = 0; i < 5; i++) { const j = i + rnd(deck.length - i), t = deck[i]; deck[i] = deck[j]; deck[j] = t; } go(deck.slice(0, 5)); }
  } else if (board.length === 5) go(board); else if (board.length === 4) for (const c of deck) go([...board, c]); else for (let i = 0; i < deck.length; i++) for (let j = i + 1; j < deck.length; j++) go([...board, deck[i], deck[j]]);
  return eq.map(x => x / runs);
}
// Everyone's chance of winning while the all-in cards run out. With two boards it's the average share of the pot
let pctKey = '', pctNow = {};
function chances() {
  const g = S.game, P = S.seats.filter(s => s.in_hand && !s.folded && s.shown && s.cards && s.cards.length === 2); if (!g.runout || P.length < 2) return {};
  const key = `${g.no}|${g.board}|${g.board2}|${g.twice}|${P.map(s => s.cards)}`; if (key === pctKey) return pctNow; pctKey = key; const hs = P.map(s => s.cards);
  const a = odds(hs, g.board, g.board2.filter(c => !g.board.includes(c)), g.no), b = g.bomb || (g.twice && g.board.length > 2) ? odds(hs, g.board2, g.board.filter(c => !g.board2.includes(c)), g.no) : a;
  return pctNow = Object.fromEntries(P.map((s, i) => [s.seat, (a[i] + b[i]) / 2]));
}
const pcs = q => q > 0 && q < .01 ? '<1%' : q < 1 && q > .99 ? '>99%' : Math.round(q * 100) + '%';
const half = (b, twice) => twice ? ` on the ${b === 1 ? 'first' : 'second'} run` : ` on the ${b === 1 ? 'top' : 'bottom'} board`;
let beats = {}, beatsFor = null;
function badBeat(v, own) {
  const g = v.game; if (!own && beatsFor !== g.started) { beatsFor = g.started; beats = {}; } const memo = own || beats;
  if (memo[g.no] !== undefined) return memo[g.no]; memo[g.no] = null;
  const pot = g.result.pots.reduce((a, p) => a + p.amt, 0), P = v.seats.filter(s => s.in_hand && !s.folded && s.cards && s.cards.length === 2);
  if (!g.result.showdown || g.bomb || g.twice || g.board.length < 5 || P.length < 2 || pot < BEAT * g.bb) return null;
  let best = null; const lost = P.map(s => !g.result.wins.some(w => w.seat === s.seat));
  for (const [n, name] of [[4, 'turn'], [3, 'flop']]) odds(P.map(s => s.cards), g.board.slice(0, n)).forEach((q, i) => { if (lost[i] && q >= FAV && (!best || q > best.q)) best = { q, seat: P[i].seat, name: P[i].name, say: `was ${Math.min(99, Math.round(q * 100))}% to win on the ${name}` }; });
  if (!best) P.forEach((s, i) => { const k = power([...s.cards, ...g.board]); if (lost[i] && k >= 6e6 && (!best || k > best.k)) best = { k, seat: s.seat, name: s.name, say: `lost with ${k >= 8e6 ? 'a straight flush' : k >= 7e6 ? 'four of a kind' : 'a full house'}` }; });
  return memo[g.no] = best;
}
// The squid pops up, takes aim and covers whoever lost in ink, in time with its sound. Only things the browser can move without redrawing the table
const SQUID = `<svg viewBox="0 0 200 250" aria-hidden="true"><g class="legs" fill="none" stroke="#e8467c" stroke-width="15" stroke-linecap="round"><path d="M58 158C40 186 62 204 42 236"/><path d="M78 168C68 196 88 212 74 244"/><path d="M122 168C132 196 112 212 126 244"/><path d="M142 158C160 186 138 204 158 236"/><path d="M46 146C14 158 26 196 6 206" stroke="#f46a98" stroke-width="12"/><path d="M154 146C186 158 174 196 194 206" stroke="#f46a98" stroke-width="12"/></g><path d="M100 6C128 30 152 58 158 92L188 84C192 108 176 128 158 130C156 160 134 178 100 178C66 178 44 160 42 130C24 128 8 108 12 84L42 92C48 58 72 30 100 6Z" fill="#f2557f"/><path d="M100 6C72 30 48 58 42 92V130C44 160 66 178 100 178C74 160 64 130 66 96C68 60 82 30 100 6Z" fill="#ff86a6" opacity=".65"/><circle cx="92" cy="44" r="6" fill="#ffc2d2"/><circle cx="116" cy="58" r="8" fill="#ffc2d2"/><circle cx="90" cy="70" r="5" fill="#ffc2d2"/><ellipse cx="76" cy="116" rx="19" ry="21" fill="#fff"/><ellipse cx="124" cy="116" rx="19" ry="21" fill="#fff"/><circle cx="79" cy="120" r="10" fill="#180c1e"/><circle cx="121" cy="120" r="10" fill="#180c1e"/><circle cx="83" cy="115" r="3.6" fill="#fff"/><circle cx="125" cy="115" r="3.6" fill="#fff"/><path d="M54 92L92 106M146 92L108 106" stroke="#8d1f48" stroke-width="8" stroke-linecap="round"/><g class="mouth"><ellipse cx="100" cy="152" rx="15" ry="12" fill="#8d1f48"/><ellipse cx="100" cy="153" rx="8" ry="6" fill="#180c1e"/></g></svg>`;
// A blot with a rough edge and a few drips, different every time
function blot(drips) {
  const n = 22, p = []; for (let i = 0; i < n; i++) { const a = i / n * 6.283, q = i % 2 ? 27 + Math.random() * 8 : 37 + Math.random() * 12; p.push([60 + Math.cos(a) * q, 52 + Math.sin(a) * q * .86]); }
  const mid = (a, b) => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`; let d = `M${mid(p[n - 1], p[0])}`; p.forEach((q, i) => { d += `Q${q[0].toFixed(1)} ${q[1].toFixed(1)} ${mid(q, p[(i + 1) % n])}`; });
  const dots = Array.from({ length: 8 }, () => { const a = Math.random() * 6.283, q = 50 + Math.random() * 9; return `<circle cx="${(60 + Math.cos(a) * q).toFixed(1)}" cy="${(54 + Math.sin(a) * q * .8).toFixed(1)}" r="${(1.5 + Math.random() * 4).toFixed(1)}"/>`; }).join('');
  const run = drips ? [34, 53, 70, 86].map(x => `<rect class="drip" x="${x}" y="66" width="${(5 + Math.random() * 4).toFixed(1)}" height="${(26 + Math.random() * 26).toFixed(0)}" rx="4"/>`).join('') : '';
  return `<svg viewBox="0 0 120 120" aria-hidden="true"><g fill="#3f1c86" stroke="#a77bf5" stroke-width="2.2" stroke-linejoin="round" paint-order="stroke">${run}<path d="${d}Z"/>${dots}</g><ellipse cx="46" cy="38" rx="12" ry="5" fill="#fff" opacity=".38" transform="rotate(-24 46 38)"/></svg>`;
}
function inkSquid(pid) {
  if (pref.anim === 'off' || document.hidden) return;
  // phones set to reduce motion get the same picture, but it fades in and out instead of moving
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, fade = (e, from, ms, top) => e.animate([{ opacity: 0 }, { opacity: top, offset: .12 }, { opacity: top, offset: .8 }, { opacity: 0 }], { duration: ms, delay: from, fill: 'both' });
  const fx = $('#fx'), F = fx.getBoundingClientRect(), x = S.seats.find(s => s.pid === pid), el = x && $(`[data-seat="${x.seat}"] .plate`), R = el?.getBoundingClientRect(), size = Math.max(110, Math.min(210, F.width * .24, F.height * .42)), cx = F.width / 2, M = $('#mid .sqmsg')?.getBoundingClientRect(), cy = Math.max(size * .55, Math.min(F.height * .46, M ? M.y - F.y - size * .6 : 9999));   // above the message, so you can read who it was
  const put = (cls, html, css, life) => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; e.style.cssText = css; if (calm) e.style.transform = 'translate(-50%,-50%)'; fx.append(e); if (calm) cls === 'squid' ? fade(e, 0, 2900, 1) : fade(e, 850, 3700, .94); setTimeout(() => e.remove(), life); return e; };
  fx.querySelectorAll('.squid,.ink,.jet').forEach(e => e.remove());
  const tx = R ? R.x + R.width / 2 - F.x : cx, ty = R ? R.y + R.height / 2 - F.y : cy, mx = cx, my = cy + size * .13, dx = tx - mx, dy = ty - my, lean = R ? Math.max(-22, Math.min(22, dx / F.width * 60)) : 0;
  put('squid', SQUID, `left:${cx}px;top:${cy}px;width:${size}px;--lean:${lean}deg;--kx:${R ? -Math.sign(dx) * 12 : 0}px`, 3000);
  if (!R) return;
  // the jet: blobs leave its mouth one after another, and land on the seat
  if (!calm) for (let i = 0; i < 14; i++) put('jet', '', `left:${mx}px;top:${my}px;--s:${(size * (.06 + Math.random() * .09)).toFixed(0)}px;--x:${(dx + (Math.random() - .5) * R.width * .7).toFixed(0)}px;--y:${(dy + (Math.random() - .5) * R.height * .8).toFixed(0)}px;--hx:${(dx * .5).toFixed(0)}px;--hy:${(dy * .5 - size * .22).toFixed(0)}px;animation-delay:${650 + i * 26}ms`, 1700);
  const mineToo = pid === S.me.pid, w = mineToo ? R.width * .95 : Math.max(R.width * 1.25, 120), low = mineToo ? w * .36 : 0;   // your own sits lower, clear of the buttons for showing your cards
  put('ink', blot(true), `left:${tx}px;top:${ty + low}px;width:${w}px;animation-delay:900ms`, 4700);
  for (let i = 0; i < 3; i++) put('ink', blot(false), `left:${tx + (Math.random() - .5) * R.width * 1.5}px;top:${ty + (mineToo ? Math.random() * .8 + .3 : (Math.random() - .5) * 2) * R.height}px;width:${w * (.25 + Math.random() * .2)}px;animation-delay:${940 + i * 60}ms`, 4700);
  // if it's you, some of it gets on your screen, kept to the edges so you can still see the cards
  if (mineToo) for (const [l, t, k] of [[.1, .2, .2], [.9, .16, .24], [.17, .7, .16], [.84, .62, .17]]) put('ink', blot(true), `left:${F.width * l}px;top:${F.height * t}px;width:${Math.max(90, F.width * k)}px;--a:.9;animation-delay:${930 + Math.random() * 160}ms`, 4700);
}
// The 7-2 bonus: a few chips from everyone who was dealt in
function payUp(to) {
  if (pref.anim === 'off' || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fx = $('#fx'), F = fx.getBoundingClientRect(), at = n => { const r = $(`[data-seat="${n}"] .plate`)?.getBoundingClientRect(); return r && [r.x + r.width / 2 - F.x, r.y + r.height / 2 - F.y]; }, b = at(to); if (!b) return;
  for (const s of S.seats) { const a = s.in_hand && s.seat !== to && at(s.seat); if (!a) continue;
    for (let i = 0; i < 4; i++) { const c = document.createElement('i'); c.style.left = a[0] + 'px'; c.style.top = a[1] + 'px'; fx.append(c); const dx = b[0] - a[0] + (i % 2 ? 9 : -9), dy = b[1] - a[1] + (i - 1.5) * 6;
      c.animate([{ transform: 'translate(-50%,-50%) scale(.5)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1, offset: .15 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px))`, opacity: 1, offset: .88 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.7)`, opacity: 0 }], { duration: 850, delay: i * 80, easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'both' }).onfinish = () => c.remove(); } }
}
function confetti() {
  if (pref.anim === 'off' || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const fx = $('#fx'), cols = ['#ffc247', '#e8a21c', '#fff', '#d8384a', '#2fbf71', '#c79f58'];
  for (let i = 0; i < 46; i++) {
    const e = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 120 + Math.random() * Math.min(520, fx.clientWidth * .45), c = cols[i % 6], x = Math.cos(a) * d, y = Math.sin(a) * d * .6; e.className = 'conf'; e.style.cssText = `left:50%;top:42%;background:${c};box-shadow:0 0 0 2px ${c}`; fx.append(e);
    e.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 }, { transform: `translate(${x}px,${y - 60}px) rotate(${Math.random() * 720}deg) scale(1)`, opacity: 1, offset: .55 }, { transform: `translate(${x * 1.15}px,${y + 170}px) rotate(${Math.random() * 1200}deg) scale(.7)`, opacity: 0 }], { duration: 1500 + Math.random() * 1100, easing: 'cubic-bezier(.15,.7,.4,1)' }).onfinish = () => e.remove();
  }
}
function style(pid) {
  const st = S.stats[pid] || {}, now = st.now || [0, 0, 0, 0, 0], all = st.all ? st.all.map((x, i) => x + now[i]) : null, pc = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
  const row = (l, x) => `<tr><th>${l}</th><td>${pc(x[1], x[0])}</td><td>${pc(x[2], x[0])}</td><td>${x[3] ? `${pc(x[4], x[3])} <small>${x[4]} of ${x[3]}</small>` : '–'}</td><td>${x[0]}</td></tr>`;
  return `<table class="sty n"><tr><th></th><th title="Put money in before the flop by choice">VPIP</th><th title="Raised before the flop">PFR</th><th title="Re-raised before the flop, out of the times they faced one raise and could">3-bet</th><th>Hands</th></tr>${row('Tonight', now)}${all ? row('All time', all) : ''}</table>`;
}
function graph(pid) {
  const x = S.session.find(q => q.pid === pid); if (!x) return '';
  const pts = track.filter(r => r.s[pid]).map(r => [r.t, r.s[pid][0], r.s[pid][1]]), now = Date.now() + skew;
  const end = pts.length ? pts.at(-1)[2] : x.buys[0] || 0, t0 = pts.length ? Math.min(S.game.started || pts[0][0], pts[0][0]) : now - 60000;
  pts.unshift([t0, pts.length ? Math.min(pts[0][2], x.buys[0] || pts[0][2]) : end, pts.length ? Math.min(pts[0][2], x.buys[0] || pts[0][2]) : end]);
  if (S.game.phase !== 'idle' || x.bought !== end || pts.at(-1)[1] !== x.now) pts.push([Math.max(now, pts.at(-1)[0]), x.now, x.bought]);
  const W = 300, H = 120, L = 8, R = 8, T = 14, B = 20, t1 = pts.at(-1)[0], hi = Math.max(1, ...pts.map(p => Math.max(p[1], p[2]))), X = t => L + (W - L - R) * (t1 > t0 ? (t - t0) / (t1 - t0) : 1), Y = v => T + (H - T - B) * (1 - v / hi);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(''), step = pts.map((p, i) => i ? `H${X(p[0]).toFixed(1)}V${Y(p[2]).toFixed(1)}` : `M${X(p[0]).toFixed(1)} ${Y(p[2]).toFixed(1)}`).join('');
  const d = x.now - x.bought, last = pts.at(-1), best = Math.max(...pts.map(p => p[1]));
  return `<div class="gr"><div class="grh"><b>${esc(x.name)}</b><span class="n">${usd(x.now)}</span><span class="n ${d > 0 ? 'up' : d < 0 ? 'dn' : ''}">${d > 0 ? '+' : ''}${usd(d)}</span></div>
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(x.name)}: ${usd(x.now)} now, ${usd(best)} at most, bought in for ${usd(x.bought)}"><path d="M${L} ${Y(0)}H${W - R}" class="ax"/><path d="${line}V${Y(0)}H${X(pts[0][0]).toFixed(1)}Z" class="fill"/><path d="${step}" class="inl"/><path d="${line}" class="ln"/><circle cx="${X(last[0])}" cy="${Y(last[1])}" r="4" class="dot"/><text x="${L}" y="${H - 5}">${hm(t0)}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${hm(t1)}</text></svg>
  <div class="grk"><span>Most <b class="n">${usd(best)}</b></span><span class="key">Bought in <b class="n">${usd(x.bought)}</b></span></div>${style(pid)}</div>`;
}
function showTip(pid) {
  const seat = S && S.seats.find(s => s.pid === pid), el = seat && $(`[data-seat="${seat.seat}"] .plate`), t = $('#tip'); if (!el || dlg) return hideTip();
  tip = pid; t.innerHTML = graph(pid); t.hidden = false; loadTrack();
  const r = el.getBoundingClientRect(), w = t.offsetWidth, hh = t.offsetHeight; t.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  t.style.top = Math.max(8, r.top + r.height / 2 > innerHeight / 2 ? r.top - hh - 10 : r.bottom + 10) + 'px';
}
function hideTip() { tip = null; pinned = false; $('#tip').hidden = true; }
const plateAt = e => { const p = e.target.closest?.('.plate'), n = p && +p.closest('[data-seat]').dataset.seat, s = n && S && seatOf(n); return s ? s.pid : null; };
document.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || pinned) return; const p = plateAt(e); if (p !== tip) p ? showTip(p) : hideTip(); });
// Click an amount on the table to swap between pounds and big blinds. Right-click does the same, in place of the browser's menu
const onMoney = e => S && e.target.closest?.('.st,.bet,.pot,.pots');
function swapMoney() { pref.money = pref.money === 'bb' ? 'gbp' : 'bb'; store('tablePrefs', JSON.stringify({ ...pref, v: 2 })); barHTML = ''; draw(); toast(pref.money === 'bb' ? 'Showing big blinds' : 'Showing pounds'); }
document.addEventListener('contextmenu', e => { if (S && e.target.closest?.('.plate,.bet,.pot,.pots')) { e.preventDefault(); swapMoney(); } });
document.addEventListener('click', e => {
  if (onMoney(e) && $('#rx').hidden) { if (pinned) hideTip(); return swapMoney(); }   // with the emoji tray open, a click on a player aims at them instead
  if (e.target.closest?.('.me .has')) return openDlg('ranks');   // tapping what you've got shows where it ranks
  const p = plateAt(e);
  if (e.target.closest?.('#rx,[data-rx]')) return;
  if (p && !$('#rx').hidden) { if (mine() && p !== mine().pid && !potIn(mine())) return toast('You’re not in this pot, so you can’t throw at others.'); rxTo = p; return openRx(); }          // with the tray open, tapping a player aims at them
  if (p && !(pinned && tip === p)) { showTip(p); pinned = true; } else if (tip) hideTip(); });
let alertT, told = '';
function banner(big, small, snd = 'blinds', ms = 7000, look = '') {
  const el = $('#alert'); el.classList.toggle('bomb', !snd && !look); el.innerHTML = `<b>${esc(big)}</b>${small ? `<span>${esc(small)}</span>` : ''}`; ($('#dlg').open ? $('#dlg') : document.body).append(el); el.hidden = false; el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
  clearTimeout(alertT); alertT = setTimeout(() => { el.hidden = true; }, ms); if (snd) sfx(snd);
}
// The countdown beside the blinds, and the warnings
function blindClock() {
  const g = S.game, pair = (a, b) => `${usd(a)}/${usd(b)}`, on = g.up_mins > 0 && g.up_at, left = on ? g.up_at - Date.now() - skew : 0, alone = g.up_how === 'alert';
  const m = Math.max(0, Math.ceil(left / 1000)), el = $('#info');
  el.textContent = `Blinds ${pair(g.sb, g.bb)}${on ? (left > 0 ? ` · up in ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : alone ? ' · time to put them up' : ' · up next hand') : ''}`; el.classList.toggle('soon', !!on && left <= 60000);
  if (!on || !g.running) return; const k = left <= 0 ? 'now' : left <= 60000 && g.up_mins > 1 ? 'soon' : ''; if (!k || told === g.up_at + k) return;
  const stale = left < -15000; told = g.up_at + k; if (stale) return;
  if (k === 'soon') banner('Blinds go up in 1 minute', alone ? '' : `To ${pair(...g.up_next)}`); else if (alone) banner('Time to put the blinds up', S.me.mod ? 'Pause, then change them in Host' : 'The host will change them');
}
function gameClock() {
  if (S) blindClock();
  const t = S && S.game.started, el = $('#clock'); el.hidden = !t; if (!t) return;
  const s = Math.max(0, Math.floor((Date.now() + skew - t) / 1000)); el.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
setInterval(gameClock, 1000);

/* ---------- emoji reactions ---------- */
const EMO = [['😂', 'Laughing'], ['👏', 'Clap'], ['🔥', 'Fire'], ['😭', 'Crying'], ['😡', 'Angry'], ['🤡', 'Clown'], ['🍅', 'Tomato'], ['💩', 'Poo'], ['🐟', 'Fish'], ['❤️', 'Heart'], ['🍀', 'Good luck'], ['👋', 'Wave']], SPLAT = ['🍅', '💩'];
let rxLast = 0, rxTo = null, rxHTML = '', rxWait = 0, rxOn = false; const rxMine = new Set(), rxSent = [];
// Only people still in the hand can throw at others. Between games anyone can
const potIn = me => S.game.phase === 'idle' || (me.in_hand && !me.folded);
function openRx() {
  const me = S && mine(), el = $('#rx'); if (!rxOn || !me || dlg || pref.react === 'off') { el.hidden = true; return; }
  const inPot = potIn(me); if (!inPot || !S.seats.some(s => s.pid === rxTo)) rxTo = me.pid;
  const thin = $('#felt').clientWidth < 760 || innerHeight < 481, pick = (p, l) => `<button data-to="${esc(p)}" aria-pressed="${rxTo === p}">${esc(l)}${thin ? ' ▸' : ''}</button>`;
  const h = `<div class="rxw">${pick(me.pid, thin ? 'On me' : 'Over my name')}${inPot ? S.seats.filter(s => s !== me).map(s => pick(s.pid, 'At ' + s.name)).join('') : thin ? '' : '<span class="rxn">You’re not in this pot, so you can’t throw at others</span>'}</div><div class="rxe">${EMO.map(([e, l]) => `<button data-e="${e}" aria-label="${l}">${e}</button>`).join('')}</div><button class="rxx" data-x aria-label="Close reactions">×</button>`;
  if (h !== rxHTML) { const at = $('.rxe')?.scrollLeft || 0; rxHTML = h; el.innerHTML = h; $('.rxe').scrollLeft = at; } el.hidden = false;
  // just above your own cards, clear of the controls on either side
  const F = $('#felt').getBoundingClientRect(), m = $('.seat.me .hole')?.getBoundingClientRect(); if (!m) return;
  const box = q => { const r = $(q).getBoundingClientRect(); return r.width ? r : null; }, foot = m.top - 6; el.classList.toggle('thin', thin);
  let l = F.left + 8, r = F.right - 8; const u = box('#util'), b = box('#bar'), c = mini ? null : box('#chat'); if (!thin) { if (c && c.top < foot) l = Math.max(l, c.right + 10); if (u && u.top < foot) l = Math.max(l, u.right + 10); if (b && b.top < foot) r = Math.min(r, b.left - 10); }
  el.style.maxWidth = r - l + 'px'; el.style.bottom = innerHeight - foot + 'px'; el.style.left = Math.max(l, Math.min(m.left + m.width / 2 - el.offsetWidth / 2, r - el.offsetWidth)) + 'px';
}
function shutRx() { rxOn = false; $('[data-rx]')?.setAttribute('aria-expanded', false); openRx(); }
$('#rx').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; if ('x' in b.dataset) return shutRx(); if (b.dataset.e) return react(b.dataset.e);
  // on a phone only the current pick shows, so tapping it moves on to the next player
  if (!potIn(mine())) return toast('You’re not in this pot, so you can’t throw at others.');
  const all = [mine().pid, ...S.seats.filter(s => s !== mine()).map(s => s.pid)]; rxTo = $('#rx').classList.contains('thin') ? all[(all.indexOf(rxTo) + 1) % all.length] : b.dataset.to; openRx();
});
addEventListener('keydown', e => { if (e.key === 'Escape' && !dlg && rxOn) { shutRx(); $('[data-rx]')?.focus(); } });
// Your own shows straight away; everyone else gets it with their next update
async function react(e) {
  const me = mine(), now = Date.now(); if (!me || now - rxWait < 190) return; rxWait = now;
  // ten in any ten seconds, the same as the server allows
  while (rxSent.length && now - rxSent[0] > 10200) rxSent.shift(); if (rxSent.length >= 10) return toast(`Slow down. You can react again in ${Math.ceil((10200 - now + rxSent[0]) / 1000)} s.`);
  if (rxTo !== me.pid && !potIn(me)) rxTo = me.pid; rxSent.push(now);
  const to = rxTo, tag = now.toString(36) + Math.random().toString(36).slice(2, 8); rxMine.add(tag); toss(e, me.pid, to);
  try { await rpc('table_react', { k: KEY, a: { e, to, tag } }); } catch (x) { toast(x.http ? x.message : 'Can’t reach the table. Check your connection.'); }
}
function caught(list, first) {
  let n = 0; for (const r of list) { if (r.id <= rxLast) continue; rxLast = r.id; if (r.m != null) { said(r, first); continue; } if (first || rxMine.delete(r.tag) || pref.react === 'off' || document.hidden) continue; setTimeout(() => S && toss(r.e, r.from, r.to), n++ * Math.min(90, 420 / list.length)); }   // a burst arrives together, so spread it out
}
function toss(e, from, to) {
  const fx = $('#fx'), F = fx.getBoundingClientRect(), spot = pid => { const s = S.seats.find(x => x.pid === pid), el = s && $(`[data-seat="${s.seat}"] .plate`); if (!el) return null; const r = el.getBoundingClientRect(); return [r.x + r.width / 2 - F.x, r.y + r.height / 2 - F.y, r.height]; };
  const b = spot(to), a = spot(from) || b; if (!b || !EMO.some(x => x[0] === e) || fx.querySelectorAll('.emo').length > 45) return;
  const el = document.createElement('span'), still = pref.anim === 'off' || matchMedia('(prefers-reduced-motion:reduce)').matches; el.className = 'emo'; el.textContent = e; el.setAttribute('aria-hidden', 'true'); fx.append(el);
  const at = (x, y, s = 1, r = 0, sx = s, sy = s) => `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%) rotate(${r}deg) scale(${sx},${sy})`, K = []; let ms;
  const j = (Math.random() - .5) * 26, X = b[0] + j;
  if (from === to || still) {                                       // floats up over the name
    const top = Math.max(26, b[1] - b[2] * .5 - 30); ms = 2000;
    if (still) K.push({ transform: at(X, top), opacity: 1 }, { transform: at(X, top), opacity: 1 });
    else K.push({ transform: at(X, b[1], .3), opacity: 0 }, { transform: at(X, top, 1.35), opacity: 1, offset: .16 }, { transform: at(X, top + 4, 1), opacity: 1, offset: .26 }, { transform: at(X, top, 1.05, -8), opacity: 1, offset: .5 }, { transform: at(X, top - 4, 1, 8), opacity: 1, offset: .76 }, { transform: at(X, top - 22, .9), opacity: 0 });
  } else {                                                         // or flies in an arc and lands on them
    const d = Math.hypot(X - a[0], b[1] - a[1]), up = Math.min(150, 40 + d * .22), fly = 520 + Math.min(380, d * .45), spin = (X < a[0] ? -1 : 1) * 360; ms = fly + 1300;
    for (let i = 0; i <= 12; i++) { const t = i / 12; K.push({ transform: at(a[0] + (X - a[0]) * t, Math.max(20, a[1] + (b[1] - a[1]) * t - up * 4 * t * (1 - t)), .7 + .5 * t, spin * t), opacity: i ? 1 : 0, offset: t * fly / ms }); }
    const o = q => (fly + 1300 * q) / ms, sp = SPLAT.includes(e), y = b[1];
    if (sp) K.push({ transform: at(X, y, 1, spin, 1.9, .75), opacity: 1, offset: o(.07) }, { transform: at(X, y + 2, 1, spin, 1.6, 1), opacity: 1, offset: o(.16) }, { transform: at(X, y + 20, 1, spin, 1.45, 1.15), opacity: 1, offset: o(.72) }, { transform: at(X, y + 32, 1, spin, 1.35, 1.2), opacity: 0 });
    else K.push({ transform: at(X, y - 26, 1.3, spin), opacity: 1, offset: o(.14) }, { transform: at(X, y - 6, 1.1, spin), opacity: 1, offset: o(.28) }, { transform: at(X, y - 12, 1.1, spin), opacity: 1, offset: o(.72) }, { transform: at(X, y - 34, .9, spin), opacity: 0 });
  }
  el.animate(K, { duration: ms, easing: 'linear', fill: 'both' }).onfinish = () => el.remove();
}

/* ---------- chat ---------- */
const talk = []; let small = store('chatSmall') === '1', mini = false, chatOn = false, unread = 0, peekT, fitSig = '';
// The chat fills the corner between your seat's neighbours. Where there isn't room it folds into a button beside your other ones
function chatFit() {
  const el = $('#chat'), me = S.me, sig = [innerWidth, innerHeight, me.seat, !!me.mod, me.watch, pref.chat, chatOn, small, S.seats.length < 9].join(); if (sig === fitSig) return; fitSig = sig;
  const F = $('#felt').getBoundingClientRect(), C = [...document.querySelectorAll('#seats>.seat')].map(s => { const r = s.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width]; }), mid = F.left + F.width / 2;
  const low = C.filter(c => c[1] > F.top + F.height * .7 && c[0] < mid - 60), W = Math.min(300, (low.length ? Math.min(...low.map(c => c[0] - c[2] / 2)) : mid) - 24), rows = me.watch ? 0 : me.seat ? 2 : me.mod ? 1 : 0;
  const side = C.filter(c => c[1] <= F.top + F.height * .7 && c[0] - c[2] / 2 < 14 + W), foot = 14 + rows * 46, H = Math.min(300, innerHeight - foot - 8 - Math.max(F.top, ...side.map(c => c[1] + 84)));
  mini = innerWidth < 761 || innerHeight < 481 || W < 140 || H < 110; document.body.classList.toggle('mini', mini);
  document.body.style.setProperty('--lw', mini ? '' : W + 'px'); el.style.cssText = mini ? '' : `width:${W}px;height:${small ? 98 : H}px;bottom:${foot}px`; el.classList.toggle('small', small && !mini);
  const b = $('#chatMin'); b.textContent = small ? '▴' : '▾'; b.title = small ? 'Expand chat' : 'Minimise chat'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-expanded', !small);
  el.hidden = pref.chat === 'off' || (mini && !chatOn); $('#chatForm').hidden = !me.pid; if (mini && chatOn) chatSit(); toEnd();
}
const toEnd = () => { const l = $('#chatLog'); l.scrollTop = l.scrollHeight; };
// On a phone the open chat drops down from the top, so your cards, the board and the keyboard all stay clear of it
function chatSit() {
  if (!mini || !chatOn) return; const v = window.visualViewport, F = $('#felt').getBoundingClientRect(), up = v ? v.offsetTop : 0, top = Math.max($('header').getBoundingClientRect().bottom + 6, up + 6), b = $('#mid .board')?.getBoundingClientRect();
  $('#chat').style.cssText = `top:${top}px;height:${Math.max(112, Math.min(innerWidth < 761 ? 260 : F.height, b ? b.top - top - 6 : 200, (v ? v.height + up : innerHeight) - top - 8))}px`; toEnd();
}
if (window.visualViewport) visualViewport.addEventListener('resize', chatSit);
function chatOpen(on) { chatOn = on; unread = 0; $('#peek').hidden = true; if (S) { chatFit(); bar(); if (on) chatSit(); } }
const line = r => `<p class="${r.from === S.me.pid ? 'own' : ''} ${r.bad ? 'bad' : ''}" title="${hm(r.t)}"><b>${esc(r.name)}</b> ${esc(r.m)}${r.bad ? ' <em>Not sent</em>' : ''}</p>`;
function chatDraw() { const l = $('#chatLog'), end = l.scrollHeight - l.scrollTop - l.clientHeight < 40; l.innerHTML = talk.map(line).join('') || '<p class="none">No messages yet. Everyone at the table can read this.</p>'; if (end) toEnd(); }
function said(r, first) {
  const own = talk.find(x => x.tag && x.tag === r.tag); if (own) { own.bad = false; own.t = r.t; return chatDraw(); }   // your own is already on screen
  talk.push(r); if (talk.length > 100) talk.shift(); chatDraw();
  if (first || !mini || chatOn || pref.chat === 'off' || r.from === S.me.pid) return; unread++; bar();
  const p = $('#peek'); p.innerHTML = `<b>${esc(r.name)}</b> ${esc(r.m)}`; p.hidden = !!dlg; clearTimeout(peekT); peekT = setTimeout(() => { p.hidden = true; }, 4500);
}
// Minimised, it shows the last few lines and no typing box. It's remembered on this device
function chatSmall(on) { small = on; store('chatSmall', on ? '1' : '0'); if (S) chatFit(); }
$('#chatMin').onclick = () => { chatSmall(!small); $('#chatMin').blur(); };
$('#mid').addEventListener('click', e => { const b = e.target.closest('[data-shuffle]'); if (b) { b.disabled = true; send({ type: 'shuffle' }).finally(() => { b.disabled = false; }); } });
$('#peek').onclick = () => chatOpen(true); $('#chatX').onclick = () => chatOpen(false); $('#chatIn').addEventListener('focus', () => setTimeout(chatSit, 300)); $('#chatIn').addEventListener('blur', () => setTimeout(chatSit, 100));
$('#chatForm').addEventListener('submit', async e => {
  e.preventDefault(); const i = $('#chatIn'), m = i.value.replace(/\s+/g, ' ').trim(); if (!m || !S || !S.me.pid) return; i.value = '';
  const r = { from: S.me.pid, name: S.me.name || 'You', m, tag: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), t: Date.now() + skew }; talk.push(r); chatDraw(); toEnd();
  try { await rpc('table_chat', { k: KEY, a: { m, tag: r.tag } }); } catch (x) { if (/^Slow down/.test(x.message)) talk.splice(talk.indexOf(r), 1); else r.bad = true; chatDraw(); toast(x.http ? x.message : 'Can’t reach the table. Your message wasn’t sent.'); if (!i.value) i.value = m; }
});
// Enter jumps to the chat, Esc jumps back out
addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === document.body && !dlg && S && S.me.pid && pref.chat === 'on') { e.preventDefault(); if (mini) chatOpen(true); else if (small) chatSmall(false); $('#chatIn').focus(); } else if (e.key === 'Escape' && e.target.id === 'chatIn') { e.target.blur(); if (mini) chatOpen(false); } });
chatDraw();

/* ---------- which hands beat which ---------- */
// Best first: name, an example with the cards that matter counted, what it is, and how often you finish with one using all seven cards
const RANKS = [
  ['Royal flush', 'As Ks Qs Js Ts', 5, 'Ten to ace, all one suit', '1 in 31,000'], ['Straight flush', '9h 8h 7h 6h 5h', 5, 'Five in a row, all one suit', '1 in 3,600'], ['Four of a kind', 'Qs Qh Qd Qc 7h', 4, 'All four of one card', '1 in 600'],
  ['Full house', 'Ks Kh Kd 8c 8h', 5, 'Three of a kind and a pair', '1 in 39'], ['Flush', 'Ad Jd 8d 6d 2d', 5, 'Any five of one suit', '1 in 33'], ['Straight', 'Ts 9h 8d 7c 6h', 5, 'Five in a row, any suits', '1 in 22'],
  ['Three of a kind', '7s 7h 7d Kc 4h', 3, 'Three of one card', '1 in 21'], ['Two pair', 'Js Jh 5d 5c Ah', 4, 'Two different pairs', '1 in 4'], ['Pair', 'As Ah 9d 6c 3h', 2, 'Two of one card', '4 in 10'], ['High card', 'Ks Jh 8d 5c 2h', 1, 'No pair, so your highest card plays', '1 in 6']];
const eg = t => RK.indexOf(t[0]) * 4 + 'cdhs'.indexOf(t[1]);
const place = cs => { const v = power(cs), t = Math.floor(v / 1e6); return t === 8 ? (v % 1e6 >= 13 ? 0 : 1) : 9 - t; };
function yours() {
  const s = S && mine(), g = S && S.game; if (!s || pref.hand !== 'on' || !s.in_hand || s.folded || !s.cards || s.cards.length < 2) return {};
  const o = {}, two = g.bomb || (g.twice && g.board2.length), add = (b, l) => { const i = place([...s.cards, ...b]); o[i] = o[i] ? 'You have this' + (two ? ' on both' : '') : l; };
  add(g.board, two ? `You have this ${g.twice ? '1st run' : 'on top'}` : 'You have this'); if (two) add(g.board2, `You have this ${g.twice ? '2nd run' : 'on the bottom'}`); return o;
}

/* ---------- end of night recap ---------- */
let recap = null;
async function showRecap() { recap = null; openDlg('recap'); try { recap = await rpc('table_recap', { k: KEY }) || false; } catch { recap = false; } if (dlg === 'recap') openDlg('recap'); }
const gbp = p => (p < 0 ? '−' : '') + '£' + money(Math.abs(p)), sgn = p => (p > 0 ? '+' : '') + gbp(p);
// The same settling up as the ledger, so the two always agree
function settle(rs, mode, banker) {
  const out = []; if (mode === 'bank' && rs.some(r => r.name === banker)) { for (const r of rs) if (r.name !== banker && r.p) out.push(r.p < 0 ? { from: r.name, to: banker, amt: -r.p } : { from: banker, to: r.name, amt: r.p }); return out; }
  const cr = rs.filter(r => r.p > 0).map(r => ({ n: r.name, a: r.p })), dr = rs.filter(r => r.p < 0).map(r => ({ n: r.name, a: -r.p }));
  for (const d of dr) { const c = cr.find(c => c.a > 0 && c.a === d.a); if (c) { out.push({ from: d.n, to: c.n, amt: d.a }); c.a = 0; d.a = 0; } }
  const D = dr.filter(x => x.a).sort((a, b) => b.a - a.a), C = cr.filter(x => x.a).sort((a, b) => b.a - a.a); let i = 0, j = 0;
  while (i < D.length && j < C.length) { const a = Math.min(D[i].a, C[j].a); out.push({ from: D[i].n, to: C[j].n, amt: a }); D[i].a -= a; C[j].a -= a; if (!D[i].a) i++; if (!C[j].a) j++; }
  return out;
}
// Changing chips into pounds can leave a stray penny or two. The biggest amounts take it, so what's owed always matches what's won
function even(rs) {
  let d = rs.reduce((a, r) => a + r.p, 0); const by = [...rs].sort((a, b) => Math.abs(b.p) - Math.abs(a.p) || (a.name < b.name ? -1 : 1));
  for (let i = 0; d && by.length; i = (i + 1) % by.length) { const s = Math.sign(d); by[i].p -= s; d -= s; } return rs;
}
// How the cards fell, from hands that went to a showdown, since those are the only ones where everyone's cards are known.
// Each time a card is dealt, everyone's share of what's in the pot at that moment moves up or down. That movement is luck: nobody
// can do anything about it, and it adds up to nothing across the table. What's left when it's taken away is EV
const FAVE = .75;   // a bad beat here is losing after being at least a 75% favourite on the flop or turn
function streetPots(tot, live) {                                      // main pot and side pots, from what each seat had in
  const all = Object.values(tot), lv = [...new Set(live.map(s => tot[s] || 0))].filter(Boolean).sort((a, b) => a - b); let prev = 0;
  return lv.map((l, k) => { const amt = all.reduce((a, t) => a + Math.max(0, (k === lv.length - 1 ? t : Math.min(t, l)) - prev), 0); prev = l; return { amt, elig: live.filter(s => (tot[s] || 0) >= l) }; });
}
function luck(r) {
  const P = {}, at = n => P[n] ||= { name: n, gain: 0, river: 0, beats: 0, lost: 0, seen: 0, won: 0 };
  for (const h of r.hands) {
    const Q = h.seats; if (!Q || Q.length < 2 || !h.result.showdown) continue;
    const boards = (h.two ? h.board2 ? [h.board, h.board2] : [] : [h.board]).filter(b => b && b.length === 5); if (!boards.length) continue;
    const beat = new Set(), took = new Set(), hs = Q.map(s => s.cards), live = Q.map(s => s.seat);
    for (const b of boards) {
      const early = h.fell ? Object.values(h.fell[0]).reduce((x, y) => x + y, 0) / (h.result.bb || r.bb || 1) : 0;   // before the flop is a sample, bigger for bigger pots
      const memo = {}, share = (E, n) => memo[E + '|' + n] ||= odds(E.map(i => hs[i]), b.slice(0, n), [], h.no, Math.round(Math.min(6000, Math.max(300, early * 30))));
      const move = (pots, from, to) => { for (const p of pots) { const E = Q.map((s, i) => i).filter(i => p.elig.includes(live[i])); if (E.length < 2 || E.length !== p.elig.length) continue;
        const f = share(E, from), e = share(E, to); E.forEach((i, k) => { at(Q[i].name).gain += p.amt / boards.length * (e[k] - f[k]); }); } };
      const every = Q.map((s, i) => i), fl = share(every, 3), tu = share(every, 4), end = share(every, 5), was = hs.map(c => power([...c, ...b.slice(0, 4)])), top = Math.max(...was);
      Q.forEach((s, i) => { if (end[i]) took.add(i); if (end[i] === 1 && was[i] < top) at(s.name).river++; if (!end[i] && Math.max(fl[i], tu[i]) >= FAVE) beat.add(i); });
      if (h.fell) [[0, 3], [3, 4], [4, 5]].forEach(([from, to], k) => move(streetPots(h.fell[k], live), from, to));
      else move(h.result.pots, 3, 5);                             // hands from before this was recorded: the final pot against the flop
    }
    Q.forEach((s, i) => { const x = at(s.name); x.seen++; if (took.has(i)) x.won++; if (beat.has(i)) { x.beats++; x.lost += s.in; } });
  }
  return Object.values(P);
}
function digest(r) {
  if (r.digest) return r.digest; const nm = Object.fromEntries(r.session.map(x => [x.pid, x.name])), store = {}, won = {}; let big = null, beat = null;
  const rs = r.session.map(x => ({ pid: x.pid, name: x.name, p: Math.round(x.now * r.rate) - Math.round(x.bought * r.rate) })); even(rs).sort((a, b) => b.p - a.p);
  for (const h of r.hands) {
    const pot = h.result.pots.reduce((a, p) => a + p.amt, 0); if (!big || pot > big.pot) big = { pot, h };
    for (const w of new Set(h.result.wins.map(w => w.name))) won[w] = (won[w] || 0) + 1;
    const b = h.seats && badBeat({ game: { no: h.no, result: h.result, board: h.board, bomb: h.two, bb: h.result.bb || r.bb }, seats: h.seats.map(s => ({ ...s, in_hand: true })) }, store); if (b && (!beat || (b.q || .5) > (beat.q || .5))) beat = { ...b, pot };
  }
  const st = Object.entries(r.stats).filter(([p, s]) => nm[p] && s[0] >= 10).map(([p, s]) => ({ name: nm[p], v: s[1] / s[0], f: s[2] / s[0] })), top = (k, d) => [...st].sort((a, b) => d * (b[k] - a[k]))[0], most = Object.entries(won).sort((a, b) => b[1] - a[1])[0];
  const mins = r.started && r.ended ? Math.max(1, Math.round((r.ended - r.started) / 60000)) : 0, L = [], pc = x => Math.round(x * 100) + '%';
  if (big && big.pot) { const W = big.h.result.wins; L.push(['🏆', 'Biggest pot', `${[...new Set(W.map(w => w.name))].join(' and ')}, ${gbp(Math.round(big.pot * r.rate))}${W.length === 1 && W[0].hand ? ' with ' + W[0].hand.toLowerCase() : ''}`]); }
  if (beat) L.push(['💔', 'Worst beat', `${beat.name} ${beat.say} and lost a ${gbp(Math.round(beat.pot * r.rate))} pot`]);
  const lk = luck(r); for (const x of rs) { const l = lk.find(y => y.name === x.name); x.luck = l ? Math.round(l.gain * r.rate) : 0; }
  const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
  const lucky = lk.slice().sort((a, b) => b.gain - a.gain)[0], sad = lk.filter(x => x.beats).sort((a, b) => b.beats - a.beats || b.lost - a.lost)[0];
  if (lucky && Math.round(lucky.gain * r.rate) > 0) L.push(['🍀', 'Luckiest', `${lucky.name}, won ${gbp(Math.round(lucky.gain * r.rate))} more than the odds said${lucky.river ? `, coming from behind on the river ${times(lucky.river)}` : ''}. Had the best hand in ${lucky.won} of ${lucky.seen} showdown${lucky.seen === 1 ? "" : "s"}`]);
  if (sad) L.push(['😭', 'Most bad beats', `${sad.name}, lost ${times(sad.beats)} as a big favourite`]);
  if (most) L.push(['🔥', 'Most hands won', `${most[0]} (${most[1]})`]);
  if (st.length > 1) { const a = top('v', 1), b = top('v', -1), c = top('f', 1); L.push(['🎲', 'Loosest', `${a.name}, played ${pc(a.v)} of hands`], ['🧊', 'Tightest', `${b.name}, played ${pc(b.v)}`], ['⚔️', 'Most aggressive', `${c.name}, raised ${pc(c.f)}`]); }
  return r.digest = { rs, L, ev: lk.length > 0, pays: settle(rs, r.mode, r.banker), hands: r.hands.length ? r.hands.at(-1).no : 0, time: mins ? `${mins >= 60 ? Math.floor(mins / 60) + 'h ' : ''}${mins % 60}m` : '', pot: r.session.reduce((a, x) => a + Math.round(x.bought * r.rate), 0), date: new Date(r.started || r.ended || Date.now()).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' }) };
}
const headline = d => [`${d.hands} hand${d.hands === 1 ? '' : 's'}`, d.time, `${gbp(d.pot)} bought in`].filter(Boolean).join(' · ');
function recapText(r) {
  const d = digest(r), md = s => s.replace(/([\\*_~|>`])/g, '\\$1').replace(/@/g, '@\u200b'), n = x => x.name.replace(/`/g, "'").slice(0, 14), w = Math.max(4, ...d.rs.map(x => n(x).length)), code = '```';
  return [`**♠ Poker night · ${d.date}**`, headline(d), code, ...(d.ev ? [''.padEnd(w + 1) + 'Result'.padStart(10) + 'Luck'.padStart(10)] : []), ...d.rs.map(x => n(x).padEnd(w + 1) + sgn(x.p).padStart(10) + (d.ev ? sgn(x.luck).padStart(10) : '')), code, ...d.L.map(([i, t, x]) => `${i} **${t}:** ${md(x)}`), '', ...(d.pays.length ? ['**Settle up**', ...d.pays.map(p => `${md(p.from)} → ${md(p.to)}  **${gbp(p.amt)}**`)] : ['Everyone broke even. Nothing to pay.'])].join('\n');
}
function recapHTML() {
  if (recap === null) return '<p class="mut">Adding it all up…</p>'; if (!recap || !recap.session || !recap.session.length) return '<p class="mut">Nothing to recap yet. Play a few hands first.</p>';
  const d = digest(recap);
  return `<p class="mut">${esc(d.date)} · ${headline(d)}</p><table class="evt">${d.ev ? '<tr><th>Player</th><th>Result</th><th>Luck</th><th>EV</th></tr>' : ''}${d.rs.map(x => `<tr><td>${esc(x.name)}</td>${(d.ev ? [x.p, x.luck, x.p - x.luck] : [x.p]).map(v => `<td class="n ${v > 0 ? 'up' : v < 0 ? 'dn' : ''}">${sgn(v)}</td>`).join('')}</tr>`).join('')}</table>${d.ev ? '<p class="mut">Luck is how much better or worse the cards fell than the odds. EV is the result with that taken out. Only hands that went to a showdown count.</p>' : ''}
  <ul class="rcl">${d.L.map(([i, t, x]) => `<li><span>${i}</span><div><b>${t}</b>${esc(x)}</div></li>`).join('')}</ul>
  <h3>Settle up</h3>${d.pays.length ? `<ul class="pays">${d.pays.map(p => `<li>${esc(p.from)} → ${esc(p.to)} <b class="n">${gbp(p.amt)}</b></li>`).join('')}</ul>` : '<p class="mut">Everyone broke even. Nothing to pay.</p>'}
  <div class="ch"><button class="pri" data-copy="1">Copy for Discord</button>${S.me.watch ? '' : `<a class="btnlink" target="_blank" rel="noopener" href="${esc($('#ledger').href)}#tonight">Open the ledger</a>`}</div>`;
}

/* ---------- your controls ---------- */
const lims = () => { const g = S.game, s = mine(), max = s.bet + s.stack; return { min: Math.min(max, g.cur_bet + g.min_raise), max }; };
let ritHeard = 0, ritT = null, barHTML = '', utilHTML = '', plan = null;
function setBar(h) { if (h !== barHTML || !$('#bar').firstChild) { barHTML = h; $('#bar').innerHTML = h; } }
const canPlan = () => { const g = S.game, s = mine(); return !!s && inPlay() && !g.runout && s.in_hand && !s.folded && s.stack > 0 && !s.away && !s.leaving && g.turn != null; };
const canRaise = () => { const g = S.game, s = mine(); return g.turn === s.seat ? S.can_raise : s.bet + s.stack > g.cur_bet && S.seats.some(x => x !== s && x.in_hand && !x.folded && x.stack > 0); };
function bar() {
  if (!S) return; const g = S.game, s = mine(), yours = !!s && g.turn === s.seat, dis = busy || (yours && Date.now() < guard) ? 'disabled' : '';
  const go = S.me.mod && S.me.pid ? (g.running ? '<button data-a="pause" class="uyel">Pause</button>' : `<button class="${S.seats.filter(x => x.stack > 0 && !x.away).length > 1 ? 'pri' : ''}" data-a="start">${g.no ? 'Carry on' : 'Start'}</button>`) : '';
  const u = (mini && pref.chat === 'on' ? `<button data-a="chat" class="cbt" aria-label="Chat${unread ? `, ${unread} new` : ''}">💬${unread ? `<b>${unread > 9 ? '9+' : unread}</b>` : ''}</button>` : '') + (s ? `<button data-a="buy" class="ugo">${s.stack || s.pending ? 'Add chips' : 'Rebuy'}</button><button data-a="${s.away ? 'back' : 'away'}" class="${s.away ? 'pri' : ''}">${s.away ? 'I’m back' : 'Sit out'}</button><button data-a="leave" class="ured">Leave</button>` : '') + go;
  if (u !== utilHTML) { utilHTML = u; $('#util').innerHTML = u; }
  if (S.me.host && !S.me.pid) { $('#bar').className = 'ask'; return setBar(`<p class="hint">Which player are you? The host link can sit as any one player.</p><div class="row"><select id="iam" style="width:auto" aria-label="Your player">${S.roster.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select><button class="pri" data-a="iam">That’s me</button></div>`); }
  if (!s) { $('#bar').className = 'idle'; return setBar(S.seats.length >= 9 ? '<p class="hint">The table is full.</p>' : ''); }
  const live = canPlan(), off = live ? dis : 'disabled', call = live ? Math.min(Math.max(0, g.cur_bet - s.bet), s.stack) : 0, { min, max } = lims(), key = live ? `${g.no}${g.phase}${g.cur_bet}` : '';
  if (S.rit && s.in_hand && !s.folded) {                          // everyone all in chooses; one no is enough to run it once
    const need = S.seats.filter(x => x.in_hand && !x.folded), left = Math.max(0, Math.ceil((S.rit.until - Date.now() - skew) / 1000)), names = need.filter(x => !S.rit.yes.includes(x.pid)).map(x => esc(x.name)).join(' and ');
    $('#bar').className = 'mine act ritbar'; clearTimeout(ritT); ritT = setTimeout(bar, 500);
    $('#bar').classList.toggle('ask2', !!S.rit.ask); return setBar(`<div class="ttlrow"><b>Run it twice?</b>${left <= 30 ? `<span class="n">${left}s</span>` : ''}</div>${S.rit.ask ? `<p class="hint">Two run-outs, half the pot on each. Everyone has to say yes.</p><div class="mvs"><button class="mv once" data-rit="0" ${busy ? 'disabled' : ''}>Once</button><button class="mv ok" data-rit="1" ${busy ? 'disabled' : ''}>Twice</button></div>` : `<p class="hint">You said yes. Waiting for ${names}.</p>`}`);
  }
  if (betKey !== key) { betKey = key; raise = min; touched = false; }
  if (plan && (!live || plan.key !== `${g.no}${g.phase}`)) plan = null;
  // a check, call or raise is only kept while the bet you saw stays the same
  if (plan && plan.bet !== g.cur_bet && plan.m !== 'fold') { plan = null; toast('The bet changed, so your move was cleared.'); }
  $('#bar').className = 'mine' + (yours ? ' act' : ' wait') + (live ? '' : ' off') + (touched ? ' raising' : '');
  const pot = S.seats.reduce((a, x) => a + (x.in_hand ? x.total : 0), 0), pre = f => Math.max(min, Math.min(max, g.cur_bet + Math.round((pot + call) * f)));
  const first = g.phase !== 'preflop' && !S.seats.some(x => x.in_hand && x.last === 'Check'), who = g.turn != null && seatOf(g.turn), sizes = live && canRaise() && max > min, lock = sizes ? off : 'disabled';
  const title = yours ? 'Your turn' : s.away ? 'You’re sitting out' : !s.stack && !s.pending && !s.in_hand ? 'You’re out of chips' : !inPlay() ? (g.phase === 'done' ? 'Next hand soon' : 'Waiting to start') : !s.in_hand ? 'You’re in next hand' : s.folded ? 'You folded' : !s.stack ? 'You’re all in' : who ? `Waiting for ${esc(who.name)}` : 'Waiting';
  const side = call > 0 ? `<span>${chips(call)} to call</span>` : yours && first ? `<span>You’re first on the ${g.phase}</span>` : live && !yours ? '<span>Pick your move early</span>' : '';
  const on = m => plan && plan.m === m ? 'set' : '', tick = m => on(m) ? '✓ ' : '', verb = raise >= max && live ? 'All in' : g.cur_bet ? 'Raise to' : 'Bet';
  setBar(`<div class="ttlrow"><b>${title}</b>${side}${yours && S.banks ? `<button class="sm tbank" data-a="time" ${busy ? 'disabled' : ''} title="30 more seconds">+30s <span class="n">(${S.banks} left)</span></button>` : ''}</div>
  <div class="size"><input type="range" id="rng" min="${min}" max="${Math.max(max, min + 1)}" step="1" value="${raise}" aria-label="Bet size" ${lock}><input class="amt n" id="amt" inputmode="decimal" value="${C2.format(raise / 100)}" aria-label="Bet size in pounds" ${lock}></div><div class="pre"><button data-p="${pre(.5)}" ${lock}>½ pot</button><button data-p="${pre(.75)}" ${lock}>¾ pot</button><button data-p="${pre(1)}" ${lock}>Pot</button><button data-p="${max}" ${lock}>All in</button></div>
  <div class="mvs">${call > 0 || !yours ? `<button class="mv fold ${on('fold')}" data-m="fold" ${off}>${tick('fold')}${call > 0 || !live ? 'Fold' : 'Check or fold'}</button>` : ''}${call > 0 ? `<button class="mv ok ${on('call')}" data-m="call" ${off}>${tick('call')}${call === s.stack ? 'All in' : 'Call'}<small>${both(call)}</small></button>` : `<button class="mv ok ${on('check')}" data-m="check" ${off}>${tick('check')}Check</button>`}<button class="mv go ${on('raise')}" id="go" data-m="raise" ${live && canRaise() ? off : 'disabled'}>${tick('raise')}${verb}<small>${both(raise)}</small></button></div>`);
  if (yours && plan && !plan.sent) { plan.sent = true; setTimeout(playPlan, 450); }
}
// Your turn has come and you'd already chosen: play it, as long as nothing has changed
function playPlan() {
  const p = plan, g = S && S.game, s = S && mine(); plan = null; if (!p || !s || g.turn !== s.seat || p.key !== `${g.no}${g.phase}`) return bar();
  if (p.m !== 'fold' && p.bet !== g.cur_bet) return bar();
  guard = 0; if (p.m === 'raise') { if (!S.can_raise) return bar(); raise = p.amt; }
  move(p.m === 'fold' && g.cur_bet <= s.bet ? 'check' : p.m);
}
function setRaise(v, from) {
  const { min, max } = lims(); raise = Math.max(min, Math.min(max, v || min)); touched = !((from === 'rng' || from === 'wheel') && raise === min); $('#bar').classList.toggle('raising', touched);
  if (from !== 'rng' && $('#rng')) $('#rng').value = raise; if (from !== 'amt' && $('#amt')) $('#amt').value = C2.format(raise / 100);
  if (plan && plan.m === 'raise') { plan.amt = raise; }
  $('#go').innerHTML = `${plan && plan.m === 'raise' ? '✓ ' : ''}${raise >= max ? 'All in' : S.game.cur_bet ? 'Raise to' : 'Bet'}<small>${both(raise)}</small>`; barHTML = '';
}
function move(m) {
  const g = S.game; if (!S.me.seat || busy) return;
  if (g.turn !== S.me.seat) { if (!canPlan()) return; plan = plan && plan.m === m ? null : { m, key: `${g.no}${g.phase}`, bet: g.cur_bet, amt: raise }; return bar(); }
  if (Date.now() < guard) return; plan = null;
  // a typed amount below the minimum is raised to it, so check the button shows what will be bet
  send({ type: m, no: g.no, phase: g.phase, ...(m === 'raise' ? { amt: raise } : {}), ...(m === 'call' ? { to: g.cur_bet } : {}) });
}
$('#bar').addEventListener('input', e => { if (e.target.id === 'rng') { let v = +e.target.value; const { min, max } = lims(), st = S.game.sb; if (v > min && v < max) v = Math.round(v / st) * st; setRaise(v, 'rng'); } if (e.target.id === 'amt') setRaise(cents(e.target.value), 'amt'); });
$('#bar').addEventListener('change', e => { if (e.target.id === 'amt') $('#amt').value = C2.format(raise / 100); });
const press = e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const a = b.dataset.a;
  if (b.dataset.rit) return send({ type: 'rit', yes: b.dataset.rit === '1' });
  if (a === 'time') warned = ''; if (a === 'chat') return chatOpen(!chatOn);
  if (b.dataset.p) return setRaise(+b.dataset.p); if (b.dataset.m) return move(b.dataset.m);
  if (a === 'iam') send({ type: 'iam', pid: $('#iam').value }); else if (a === 'buy') openDlg('buy'); else if (a === 'away') send({ type: 'away', on: true }); else if (a === 'back') send({ type: 'away', on: false }); else if (a === 'leave') openDlg('leave'); else if (a) send({ type: a });
};
// on press rather than click, because the seat is redrawn whenever something changes
const reveal = e => { if (e.target.closest?.('[data-rx]')) { rxOn = !rxOn; $('[data-rx]')?.setAttribute('aria-expanded', rxOn); return openRx(); } const b = e.target.closest?.('[data-show]'); if (b && !b.disabled) { b.parentNode.querySelectorAll('button').forEach(x => x.disabled = true); send({ type: 'show', ...(b.dataset.show === 'all' ? {} : { card: +b.dataset.show }) }); } };
$('#seats').addEventListener('pointerdown', reveal); $('#seats').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { if (e.target.closest?.('[data-show],[data-rx]')) e.preventDefault(); reveal(e); } });
$('#bar').addEventListener('click', press); $('#util').addEventListener('click', press);
$('#seats').addEventListener('click', e => { const b = e.target.closest('[data-sit]'); if (b) { ask = +b.dataset.sit; openDlg('sit'); } });
addEventListener('keydown', e => { if (e.target.matches('input,select') || dlg || !S || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return; if (!canPlan()) return; const s = mine(), call = S.game.cur_bet > s.bet; if (e.key === 'c' && !touched) move(call ? 'call' : 'check'); if (e.key === 'f' && call) move('fold'); });

// Scroll anywhere to change the bet, one big blind per notch (five with Shift)
addEventListener('wheel', e => {
  if (dlg || !S || busy || e.target.closest?.('#chat') || !canPlan() || !canRaise() || !$('#rng') || $('#rng').disabled) return;
  e.preventDefault(); const d = e.deltaY || e.deltaX; if (!d) return;
  if (d * wheel < 0) wheel = 0; wheel += e.deltaMode ? d * 34 : d;
  const n = Math.trunc(wheel / 60); if (!n) return; wheel = Math.abs(d) >= 60 || e.deltaMode ? 0 : wheel - n * 60;
  setRaise(raise - Math.sign(n) * (Math.abs(d) >= 60 || e.deltaMode ? 1 : Math.abs(n)) * S.game.bb * (e.shiftKey ? 5 : 1), 'wheel');
}, { passive: false });

/* ---------- pop-ups ---------- */
for (const ev of ['input', 'change']) document.addEventListener(ev, e => { if (e.target.id !== 'ownCol') return; pref.own = e.target.value; pref.bg = 'own'; applyPrefs(); const b = $('.s-own'); b.style.background = pref.own; for (const x of document.querySelectorAll('[data-set=bg]')) x.setAttribute('aria-pressed', x.dataset.v === 'own'); if (ev === 'change') store('tablePrefs', JSON.stringify({ ...pref, v: 2 })); });
const usual = () => S.room == null ? S.game.buy_in : Math.min(S.game.buy_in, S.room), most = () => S.room == null ? '' : `<p>Match the stack: the most you can add is <b>${usd(S.room)}</b>.</p>`;
// Every bet in a hand, street by street, from the short record the table keeps
function action(h) {
  if (!h.log) return ''; const nm = Object.fromEntries((h.seats || []).map(s => [s.seat, s.name])), st = [[], [], [], []], at = []; let pot = 0, street = -1, put = {}, top = 0;
  for (const x of h.log.split(' ')) {
    const m = /^(\d)(\d)([a-z])(\d*)(!?)$/.exec(x); if (!m) continue; const k = +m[1], who = m[2], t = m[3], amt = +m[4] || 0;
    if (k !== street) { street = k; put = {}; top = 0; at[k] = pot; } const add = t === 'f' || t === 'k' ? 0 : amt - (put[who] || 0); if (add) put[who] = amt; pot += add;
    st[k].push(`<b>${esc(nm[who] || 'Seat ' + who)}</b> ${t === 'f' ? 'folds' : t === 'k' ? 'checks' : t === 'c' ? `calls ${usd(add)}` : t === 'r' ? (top ? `raises to ${usd(amt)}` : `bets ${usd(amt)}`) : t === 'a' ? `antes ${usd(amt)}` : `${t === 's' ? 'small' : 'big'} blind ${usd(amt)}`}${m[5] ? ' (all in)' : ''}`); top = Math.max(top, amt);
  }
  return `<dl class="act">${st.map((l, k) => l.length ? `<dt>${['Before the flop', 'Flop', 'Turn', 'River'][k]}${k && at[k] ? ` <span class="n">${usd(at[k])} in the pot</span>` : ''}</dt><dd>${l.join(', ')}</dd>` : '').join('')}</dl>`;
}
const VIEWS = {
  sit: () => S.back > 0 ? `<h2>Welcome back</h2><form data-f="sit"><p>You left with <b>${usd(S.back)}</b>. Sit down and you’ll have it back on your stack. It isn’t a new buy-in.</p><div class="close"><button class="pri">Sit down with ${usd(S.back)}</button></div></form>` : `<h2>Take seat ${ask}</h2><form data-f="sit"><p class="mut">${S.link ? 'This goes into the ledger against your name.' : 'This isn’t linked to the ledger, so nothing goes in until the host sends it.'}</p>${most()}<label>Buy-in<input id="fAmt" inputmode="decimal" value="${(usual() / 100).toFixed(2)}"></label><div class="close"><button class="pri">Sit down</button></div></form>`,
  buy: () => S.room != null && S.room < S.game.bb ? '<h2>Add chips</h2><p>You already have as much as the biggest stack, so you can’t add any more right now.</p>' : `<h2>Add chips</h2><form data-f="add"><p class="mut">${inPlay() && mine()?.in_hand ? 'You’re in a hand, so these arrive when it ends.' : 'These go straight on your stack.'}</p>${most()}<label>Amount<input id="fAmt" inputmode="decimal" value="${(usual() / 100).toFixed(2)}"></label><div class="close"><button class="pri">Add chips</button></div></form>`,
  prefs: () => `<h2>Settings</h2><p class="mut">These only change your own screen, and are remembered on this device.</p>${Object.entries(OPTS).map(([k, [t, os]]) => `<fieldset class="opt o-${k}"><legend>${t}</legend>${k === 'bg' ? bgGroups() : `<div class="ch">${os.map(([v, l, c]) => `<button data-set="${k}" data-v="${v}" aria-pressed="${pref[k] === v}">${c ? `<span class="sw" style="background:${c}"></span>` : ''}${k === 'face' ? `<span class="smp f-${v}" aria-hidden="true">A 10</span>` : ''}${l}</button>`).join('')}</div>`}</fieldset>`).join('')}<p class="mut">Shortcuts on your turn: scroll to change your bet (hold Shift for bigger steps), <b>C</b> to check or call, <b>F</b> to fold. <b>Enter</b> to chat. <b>Click or tap an amount</b> on the table to swap between pounds and big blinds.</p><div class="opt"><b>Listen</b><div class="ch" style="margin-top:8px">${[['check', 'Check'], ['call', 'Call'], ['raise', 'Raise'], ['allin', 'All in'], ['fold', 'Fold'], ['deal', 'Deal'], ['turn', 'Your turn'], ['low', 'Low time'], ['blinds', 'Blinds up'], ['bomb', 'Bomb pot'], ['win', 'Win'], ['buy', 'Buy-in'], ['big', 'Big pot'], ['beat', 'Bad beat'], ['squid', 'Squid loser'], ['seven', '7-2 bonus']].map(([n, l]) => `<button data-hear="${n}">${l}</button>`).join('')}</div></div><button data-set="reset">Reset to default</button>`,
  leave: () => `<h2>Leave the table?</h2><p>${mine()?.in_hand && inPlay() ? 'You’ll fold at your next turn if there’s a bet, then leave with what’s left. Sit down again any time tonight and you’ll get it back.' : 'Your chips are kept for you. Sit down again any time tonight and you’ll get the same amount back.'}</p><div class="close"><button class="danger" data-d="leave">Leave the table</button></div>`,
  scores: () => { const r = [...S.session].sort((a, b) => (b.now - b.bought) - (a.now - a.bought)), sum = k => r.reduce((a, x) => a + x[k], 0), n = r.reduce((a, x) => a + x.buys.length, 0);
    return `<h2>Scores</h2>${r.length ? `<table class="scores"><tr><th>Player</th><th>Bought in</th><th>Has now</th><th>Up or down</th></tr>${r.map(x => { const d = x.now - x.bought; return `<tr><td><button class="lnk" data-graph="${esc(x.pid)}" aria-expanded="${open === x.pid}">${esc(x.name)}</button></td><td class="n">${usd(x.bought)}</td><td class="n">${usd(x.now)}</td><td class="n ${d > 0 ? 'up' : d < 0 ? 'dn' : ''}">${d > 0 ? '+' : ''}${usd(d)}</td></tr><tr class="br"><td colspan="4"><div class="buys n">${x.buys.map(b => `<span>${usd(b)}</span>`).join('')}</div></td></tr>${open === x.pid ? `<tr><td colspan="4">${graph(x.pid)}</td></tr>` : ''}`; }).join('')}<tr class="tot"><td>Total <span class="mut">${n} buy-in${n === 1 ? '' : 's'}</span></td><td class="n">${usd(sum('bought'))}</td><td class="n">${usd(sum('now'))}</td><td class="n">${sum('now') === sum('bought') ? '✓ Adds up' : usd(sum('now') - sum('bought'))}</td></tr></table><p class="mut" style="margin-top:12px">Each chip under a name is one buy-in. Tap a name for their graph. Bets in the current hand count as yours until it ends.</p>` : '<p class="mut">Nobody has bought in yet.</p>'}<button data-d="recap">${S.hands.length ? 'Tonight’s recap' : 'Last session’s recap'}</button>`; },
  ranks: () => { const o = yours(); return `<h2>Hand rankings</h2><p class="mut">Best at the top. You make the best five cards you can from your two and the five on the table.</p><ol class="rk">${RANKS.map(([n, c, k, d, f], i) => `<li class="${o[i] ? 'on' : ''}"><div class="rkc" aria-hidden="true">${c.split(' ').map((x, j) => card(eg(x), j < k ? '' : 'dim')).join('')}</div><div class="rkt"><b>${i + 1}. ${n}</b>${o[i] ? `<em>${o[i]}</em>` : ''}<span>${d}</span></div><span class="rkf n">${f}</span></li>`).join('')}</ol><p class="mut">The figure on the right is how often you’d finish with that hand if you saw all seven cards. If two people have the same hand, the higher cards win. If those match too, the pot is split. Suits never break a tie.</p>${S.game.seven_bb ? `<p><b>7-2 bonus:</b> win a pot with a 7 and a 2, and everyone else dealt in pays you ${usd(S.game.seven_bb * S.game.bb)}.</p>` : ''}`; },
  recap: () => `<h2>Recap</h2>${recapHTML()}`,
  hands: () => `<h2>Last hands</h2>${S.hands.map(h => { const w = h.result.wins.filter(x => x.pid ? x.pid === S.me.pid : x.name === S.me.name).reduce((a, x) => a + x.amt, 0); return [h, w]; }).map(([h, mineWon]) => `<div class="hh ${mineWon ? 'won-me' : ''}"><b>Hand ${h.no}</b>${beats[h.no] ? ` <span class="wtag bbt">Bad beat: ${esc(beats[h.no].name)} ${beats[h.no].say}</span>` : ''}${mineWon ? ` <span class="wtag n">You won ${usd(mineWon)}</span>` : ''}${h.board2 && h.board2.length ? (h.result.twice ? ' <span class="boom twice">Run twice</span>' : ' <span class="boom">Bomb pot</span>') : ''} · ${h.result.wins.map(w => `${esc(w.name)} won ${usd(w.amt)}${w.board ? half(w.board, h.result.twice) : ''}${w.hand ? ` with ${esc(w.hand.toLowerCase())}` : ''}`).join(', ')}${(h.result.seven || []).map(x => `<div>${sevenSay(x)}</div>`).join('')}${h.result.squid ? `<div>🦑 ${esc(h.result.squid.name)} had the last marker and paid ${usd(h.result.squid.owe)}</div>` : ''}<div class="row">${h.board.map(c => card(c)).join('') || '<span class="mut">Ended before the flop</span>'}</div>${h.board2 && h.board2.length ? `<div class="row">${h.board2.map(c => card(c)).join('')} <span class="mut">${h.result.twice ? 'second run' : 'bottom board'}</span></div>` : ''}${h.seats.filter(s => s.cards || s.peek).map(s => { const ws = h.result.showdown ? h.result.wins.filter(x => x.seat === s.seat) : []; return `<div class="row">${(s.cards || s.peek).map(c => card(c)).join('')} <span>${esc(s.name)}</span>${ws.map(w => `<span class="wonw"><span class="mut">won with</span>${bestFive([...s.cards, ...(w.board === 2 ? h.board2 : h.board)]).map(c => card(c)).join('')}</span>`).join('')}</div>`; }).join('')}${action(h)}</div>`).join('') || '<p class="mut">No hands played yet.</p>'}`,
  host: () => { const g = S.game, d = v => (v / 100).toFixed(2), boss = S.me.host; return `<h2>Host controls</h2>${boss ? '' : '<p class="mut">The host has trusted you to run the table. Player links, the ledger link and clearing the table stay with them.</p>'}<form data-f="config"><div class="g2"><label>Small blind<input id="cSb" inputmode="decimal" value="${d(g.sb)}"></label><label>Big blind<input id="cBb" inputmode="decimal" value="${d(g.bb)}"></label><label>Usual buy-in<input id="cBuy" inputmode="decimal" value="${d(g.buy_in)}"></label><label>Most per player (0 = no limit)<input id="cCap" inputmode="decimal" value="${d(g.cap)}"></label><label>Seconds per turn<input id="cSec" inputmode="numeric" value="${g.turn_secs}"></label><label>Match the stack<select id="cMatch"><option value="1">On: up to the biggest stack</option><option value="0" ${g.match ? '' : 'selected'}>Off</option></select></label><label>Time banks each (30s)<input id="cBank" inputmode="numeric" value="${g.bank_n}"></label><label>Run it twice<select id="cRit"><option value="1">Ask when everyone’s all in</option><option value="0" ${g.rit ? '' : 'selected'}>Never</option></select></label></div><button class="pri">Save settings</button></form>
    <h3>Blinds going up</h3><form data-f="blinds"><p class="mut">Everyone sees a countdown next to the blinds, and gets an alert one minute before and again when they change. A rise starts with the next hand.</p>
    <div class="g2"><label>Every (minutes, 0 = never)<input id="uMins" inputmode="numeric" value="${g.up_mins}"></label><label>What happens<select id="uHow"><option value="double">Blinds double</option><option value="half" ${g.up_how === 'half' ? 'selected' : ''}>Up by half</option><option value="alert" ${g.up_how === 'alert' ? 'selected' : ''}>Just alert us, I’ll change them</option></select></label></div>
    <button class="pri">Save blind timer</button></form>
    <h3>Bomb pots</h3><form data-f="extras"><p class="mut">Everyone puts in the ante, there’s no betting before the flop, and two boards are dealt. The best hand on each board wins half.</p>
    <div class="g2"><label>Chance per hand (%)<input id="xPct" inputmode="numeric" value="${g.bomb_pct}"></label><label>Ante (big blinds)<input id="xAnte" inputmode="numeric" value="${g.bomb_ante}"></label></div>
    <button type="button" data-d="bomb" class="sm">${g.bomb_next ? 'Cancel the next bomb pot' : 'Make the next hand a bomb pot'}</button>
    <h3>Squid game</h3><p class="mut">Everyone dealt in gets a 🦑 marker and loses it when they win a pot outright. Splitting a pot, or winning only one of two boards, doesn’t count. The last one holding a marker pays, then a new round starts. Leaving doesn’t get you out of it, and if you’re short, the rest is added as a buy-in.</p>
    <div class="g2"><label>Squid game<select id="xSq"><option value="0">Off</option><option value="1" ${g.squid ? 'selected' : ''}>On</option></select></label><label>Loser pays (big blinds)<input id="xBb" inputmode="numeric" value="${g.squid_bb}"></label><label>Who gets it<select id="xEach"><option value="0">Shared between the others</option><option value="1" ${g.squid_each ? 'selected' : ''}>That much to each player</option></select></label></div>
    <h3>7-2 bonus</h3><p class="mut">Win a pot outright with a 7 and a 2, suited or not, and everyone else who was dealt in pays you. It’s paid by itself and your cards are turned over, even if everyone folded. Nobody pays more than they have on the table.</p>
    <div class="g2"><label>Each player pays (big blinds, 0 for off)<input id="xSev" inputmode="numeric" value="${g.seven_bb}"></label></div>
    <button class="pri">Save bomb pots, squid game and 7-2 bonus</button></form>
    <h3>Players</h3>${S.seats.map(s => `<div class="pl"><b>${esc(s.name)}</b><button class="sm" data-d="undo_buy" data-pid="${esc(s.pid)}">Undo last buy-in</button><button class="sm" data-d="sitout" data-pid="${esc(s.pid)}">Sit out</button><button class="sm" data-d="kick" data-pid="${esc(s.pid)}">Remove</button></div>`).join('') || '<p class="mut">Nobody is sitting down.</p>'}
    ${!boss ? '' : `<h3>Co-hosts</h3><p class="mut">Someone you trust to run things if you drop out. From their own link they can start and pause, change the settings, sit people out and send the final stacks. They can’t see anyone’s links or clear the table.</p>
    ${S.roster.filter(p => S.cohosts.includes(p.id)).map(p => `<div class="pl"><b>${esc(p.name)}</b><button class="sm" data-d="cohost" data-on="0" data-pid="${esc(p.id)}">Remove</button></div>`).join('')}
    <div class="ch"><select id="coPick" style="width:auto" aria-label="Player to make co-host">${S.roster.filter(p => p.id !== S.me.pid && !S.cohosts.includes(p.id)).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select><button type="button" class="sm" data-d="cohost" data-on="1">Make co-host</button></div>
    <h3>Ledger link</h3><p class="mut">${S.link_on && !S.link ? 'This session started before linking was added, so it’s being kept out of the ledger. Clear the table below and the next one links by itself.' : S.linked === 'done' ? 'This game has been saved in the ledger. Clear the table to start a new one.' : S.link && !S.linked && S.session.length ? 'Waiting. The ledger still has another game open, so tonight’s buy-ins will go in by themselves once that one is saved or discarded.' : S.link ? 'On. Every buy-in at the table goes into tonight’s ledger game against that player’s name. For anyone who sits here, the table’s buy-ins replace whatever the ledger had, and chips can’t be changed over there until you send the final stacks.' : 'Off. Nothing goes into the ledger until you send the results.'}</p>
    <button type="button" class="sm" data-d="link">${S.link_on ? 'Turn the ledger link off' : 'Turn the ledger link on'}</button>
    <h3>Spectator link</h3><p class="mut">Anyone with this can watch, but they only see cards everyone can see, and they can’t sit down or change anything.</p>
    <div class="ch"><button type="button" class="sm" data-link="watch">Copy spectator link</button><button type="button" class="sm" data-d="watch_link">Make a new one</button></div>
    <h3>Player links</h3><p class="mut">Everyone has their own link, tied to their name in the ledger. The same link works every week, and opening it once signs that device in to both the table and the ledger. Send each person only their own.</p>
    ${S.roster.map(p => `<div class="pl"><b>${esc(p.name)}</b><button class="sm" data-link="${esc(p.id)}">Copy table link</button></div>`).join('') || '<p class="mut">Add players in the ledger’s Setup page first.</p>'}`}
    <h3>End the session</h3><p class="mut">Pause first and let the hand finish. Sending puts everyone’s final stacks in the ledger, works out who pays who and saves the game there. ${boss ? 'You can reopen it in the ledger' : 'The host can reopen it in the ledger'} if anything needs changing. ${boss ? 'Both options empty' : 'It empties'} this table.</p>
    <div class="row">${ask === 'to_ledger' || ask === 'clear' ? `<span>${ask === 'clear' ? (S.linked === 'live' ? 'Clear this game and take its buy-ins out of the ledger? Nobody’s result is recorded.' : S.session.length ? 'Clear this game? Nobody’s result is recorded.' : 'Clear the table?') : 'Send everyone’s final stacks to the ledger and save the game?'}</span><button class="danger" data-d="${ask}">${ask === 'clear' ? 'Clear' : 'Send'}</button><button data-d="no">Cancel</button>` : `<button data-ask="to_ledger" ${S.ledger_live ? 'disabled' : ''}>Send to ledger</button>${boss ? '<button data-ask="clear">Clear without sending</button>' : ''}`}</div>${S.ledger_live ? '<p class="mut" style="margin-top:10px">The ledger already has a game running. Save or discard it there before sending this one.</p>' : ''}
    ${boss && S.cleared && S.cleared.length ? `<h3>Cleared games</h3><p class="mut">A copy is kept when you clear a game without sending it. Bringing one back puts its scores and buy-ins back on the table. People can sit down with the chips they had, or you can send it to the ledger. The last ten are kept.</p>
    ${S.cleared.map(c => `<div class="pl"><div class="clr"><b>${new Date(c.t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${hm(c.t)}</b><span>${esc(c.who)}</span><span>${c.hands} hand${c.hands === 1 ? '' : 's'}, ${usd(c.pot)} bought in</span></div><button type="button" class="sm" data-d="bring_back" data-id="${c.id}">Bring back</button></div>`).join('')}` : ''}`; },
};
function openDlg(n, redraw) {
  hideTip(); $('#rx').hidden = true;
  const typing = $('#dlgIn').contains(document.activeElement) && document.activeElement.matches('input,select');
  if (redraw && (typing || n === 'sit' || n === 'buy' || n === 'prefs' || n === 'recap')) return;
  let html = VIEWS[n]();   // a question gets Cancel beside its button; anything else gets Close
  html = html.includes('<div class="close">') ? html.replace('<div class="close">', '<div class="close"><button type="button" data-d="x">Cancel</button>') : html + '<div class="close"><button data-d="x">Close</button></div>';
  if (redraw && html === dlgSig) return;
  const fresh = dlg !== n; dlg = n; dlgSig = html; $('#dlgIn').innerHTML = html; if (!$('#dlg').open) $('#dlg').showModal(); if (fresh) $('#dlg').scrollTop = 0;
}
const shut = () => $('#dlg').close(); $('#dlg').addEventListener('close', () => { document.body.append($('#toast'), $('#alert')); dlg = null; ask = null; openRx(); });
$('#dlg').addEventListener('click', async e => {
  if (e.target.id === 'dlg') return shut(); const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.hear) return void sfx(b.dataset.hear, 0, true);
  if (b.dataset.set) {
    const k = b.dataset.set, v = b.dataset.v, at = $('#dlg').scrollTop;
    if (k === 'reset') pref = { ...DEF, vol: '1' }; else pref[k] = v;
    store('tablePrefs', JSON.stringify({ ...pref, v: 2 })); applyPrefs(); if (S) draw(); openDlg('prefs'); $('#dlg').scrollTop = at;
    (k === 'reset' ? $('[data-set=reset]') : $(`[data-set="${k}"][data-v="${v}"]`))?.focus({ preventScroll: true }); if (k === 'vol') sfx('turn'); if (k === 'pack') sfx('raise', 0, true); return;
  }
  if (b.dataset.link) {
    const w = b.dataset.link === 'watch', p = w ? { name: 'the spectator' } : S.roster.find(x => x.id === b.dataset.link), url = `${location.origin}${location.pathname}?${w ? 'watch=' + S.watch_key : 'k=' + encodeURIComponent(p.key)}`, say = w ? 'the spectator link' : `${p.name}’s link`;
    try { await navigator.clipboard.writeText(url); toast(`Copied ${say}.`); } catch { prompt(`${say}:`, url); } return;
  }
  if (b.dataset.graph) { open = open === b.dataset.graph ? null : b.dataset.graph; openDlg('scores'); return loadTrack(); }
  if (b.dataset.ask) { ask = b.dataset.ask; return openDlg('host'); }
  if (b.dataset.copy) { try { await navigator.clipboard.writeText(recapText(recap)); toast('Copied. Paste it into Discord.'); } catch { toast('Your browser blocked copying.'); } return; }
  const d = b.dataset.d; if (!d) return; if (d === 'x') return shut(); if (d === 'recap') return showRecap(); if (d === 'no') { ask = null; return openDlg('host'); }
  // sending also saves the game over there, so it takes along who pays who
  let pays, report; if (d === 'to_ledger') { b.disabled = true; try { const r = await rpc('table_recap', { k: KEY }); if (r) { const g = digest(r); pays = g.pays; report = { head: headline(g), lines: g.L, luck: g.ev ? Object.fromEntries(g.rs.map(x => [x.pid, x.luck])) : null }; } } catch {} }
  const ok = await send(d === 'to_ledger' ? { type: d, pays, report } : d === 'cohost' ? { type: 'cohost', on: b.dataset.on === '1', pid: b.dataset.pid || $('#coPick').value } : d === 'link' ? { type: 'link', on: !S.link_on } : d === 'bomb' ? { type: 'bomb', on: !S.game.bomb_next } : d === 'bring_back' ? { type: d, id: +b.dataset.id } : { type: d, pid: b.dataset.pid }); if (!ok) return;
  if (d === 'to_ledger') { toast(S.saved ? 'Sent to the ledger and saved.' : 'Sent to the ledger. Check it and save it over there.'); if (dlg !== 'recap') showRecap(); } else if (d === 'leave') shut(); else if (d === 'clear') { shut(); toast('Table cleared. A copy is in Host if you need it back.'); } else if (d === 'bring_back') { ask = null; openDlg('host'); toast('Game brought back.'); } else toast(d === 'bomb' ? (S.game.bomb_next ? 'The next hand is a bomb pot.' : 'Bomb pot cancelled.') : d === 'link' ? (S.link ? 'Linked to the ledger.' : 'The ledger link is off.') : d === 'watch_link' ? 'New spectator link made. The old one has stopped working.' : 'Done.');
});
// One ticket per buy-in window: if the reply gets lost and you press again, the server knows it's the same buy-in
const ticket = f => f.dataset.req ??= Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
$('#dlg').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target.dataset.f, v = id => cents($(id).value), num = id => parseInt($(id).value, 10);
  const a = f === 'sit' ? { type: 'sit', seat: ask, amt: $('#fAmt') ? v('#fAmt') : 0, req: ticket(e.target) } : f === 'add' ? { type: 'add', amt: v('#fAmt'), req: ticket(e.target) } : f === 'blinds' ? { type: 'blinds', mins: num('#uMins'), how: $('#uHow').value } : f === 'extras' ? { type: 'extras', bomb_pct: num('#xPct'), bomb_ante: num('#xAnte'), squid: $('#xSq').value === '1', squid_bb: num('#xBb'), squid_each: $('#xEach').value === '1', seven_bb: num('#xSev') } : { type: 'config', sb: v('#cSb'), bb: v('#cBb'), buy_in: v('#cBuy'), cap: v('#cCap'), turn_secs: parseInt($('#cSec').value, 10), match: $('#cMatch').value === '1', bank_n: num('#cBank'), rit: $('#cRit').value === '1' };
  if (Object.values(a).some(x => x == null || Number.isNaN(x))) return toast('Fill in every box.');
  if (await send(a)) { shut(); if (f === 'config' || f === 'extras' || f === 'blinds') toast('Settings saved.'); }
});
$('#bRanks').onclick = () => openDlg('ranks'); $('#bHands').onclick = () => S && openDlg('hands'); $('#bScores').onclick = () => S && openDlg('scores'); $('#bPrefs').onclick = () => openDlg('prefs'); $('#bHost').onclick = () => S && openDlg('host');
if (updated) setTimeout(() => toast('Table updated. Tap anywhere to keep the sound on'), 900);
loop();
}
