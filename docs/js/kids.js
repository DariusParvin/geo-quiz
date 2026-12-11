// Map Ninja: the kids' edition. Shares the country data, map drawing and quiz helpers with the
// main game, and has its own screens: big tappable bricks, picture questions, streaks, stars,
// belts, a sticker book, sounds and a mascot. Every question is multiple choice or a map tap.
import * as GeoMap from './map.js';
import * as store from './store.js';
import { LEVELS, makeOptions, shuffle, sample } from './quiz.js';
import { esc } from './format.js';

const app = document.getElementById('app');
const DASH_MS = 90000;         // Ninja Dash: as many as you can in 90 seconds
const TRAIN_N = 10;            // Dojo Training: ten questions, no clock
const SHOW_RIGHT = 1100;       // how long a right answer shows before moving on
const SHOW_WRONG_DASH = 2200;  // a wrong answer in a Dash (Training waits for "Next")
const HELP_MS = 6000;          // the help button appears after this long on a question
const flagSrc = code => `flags/${code.toLowerCase()}.svg`;

let COUNTRIES = [], BY = new Map(), POOL = [], FACTS = {}, PICS = {};
let G = null;          // the game in progress
let timer = 0, moveTimer = 0;

// ---------------------------------------------------------------- profile, belts, stickers
const PROFILE_KEY = 'kids:profile';
const blankProfile = () => ({ stars: 0, games: 0, flags: 0, maps: 0, pics: 0, continents: [], bestStreak: 0, best: {}, stickers: {} });
const profile = () => ({ ...blankProfile(), ...store.get(PROFILE_KEY, {}) });
const saveProfile = p => store.set(PROFILE_KEY, p);

const BELTS = [
  [0, 'White', '#f2f2f2'], [20, 'Yellow', '#ffd23f'], [50, 'Orange', '#ff8c1a'], [90, 'Green', '#2bb24c'],
  [140, 'Blue', '#1e88e5'], [200, 'Purple', '#8e44ad'], [280, 'Brown', '#8b5a2b'], [380, 'Black', '#1a1a1a'],
];
function beltOf(stars) {
  let i = 0;
  while (i + 1 < BELTS.length && stars >= BELTS[i + 1][0]) i++;
  const [, name, colour] = BELTS[i];
  const next = BELTS[i + 1];
  return { i, name, colour, next: next && { name: next[1], need: next[0] - stars, pct: (stars - BELTS[i][0]) / (next[0] - BELTS[i][0]) } };
}

// g: the game just finished ({ mode, right, bestStreak }), p: the profile after it.
const STICKERS = [
  { id: 'first', icon: '🥋', name: 'First Mission', how: 'Finish your first game', got: p => p.games >= 1 },
  { id: 'fire', icon: '🔥', name: 'Fire Combo', how: 'Get 5 right in a row', got: p => p.bestStreak >= 5 },
  { id: 'dragon', icon: '🐉', name: 'Dragon Combo', how: 'Get 10 right in a row', got: p => p.bestStreak >= 10 },
  { id: 'bolt', icon: '⚡', name: 'Lightning Fast', how: 'Get 10 right in one Ninja Dash', got: (p, g) => g && g.mode === 'dash' && g.right >= 10 },
  { id: 'storm', icon: '🌪️', name: 'Storm Ninja', how: 'Get 20 right in one Ninja Dash', got: (p, g) => g && g.mode === 'dash' && g.right >= 20 },
  { id: 'perfect', icon: '🌟', name: 'Perfect Training', how: 'Get all 10 right in Dojo Training', got: (p, g) => g && g.mode === 'train' && g.right === TRAIN_N },
  { id: 'flags', icon: '🚩', name: 'Flag Master', how: 'Get 15 flag questions right', got: p => p.flags >= 15 },
  { id: 'maps', icon: '🗺️', name: 'Map Master', how: 'Get 15 map questions right', got: p => p.maps >= 15 },
  { id: 'pics', icon: '🐼', name: 'Picture Detective', how: 'Get 15 picture questions right', got: p => p.pics >= 15 },
  { id: 'world', icon: '🌍', name: 'World Traveller', how: 'Get a country right on every continent', got: p => p.continents.length >= 6 },
  { id: 'regular', icon: '🏯', name: 'Dojo Regular', how: 'Play 10 games', got: p => p.games >= 10 },
  { id: 'black', icon: '🥷', name: 'Black Belt', how: 'Collect 380 stars', got: p => p.stars >= 380 },
];

// ---------------------------------------------------------------- sound (made in the browser, no files)
const Sound = (() => {
  let ctx = null;
  const on = () => store.get('kids:sound', true);
  function play(notes) {
    if (!on()) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
      const t = ctx.currentTime;
      for (const [freq, at, dur, type = 'triangle', vol = 0.2] of notes) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type;
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t + at);
        g.gain.exponentialRampToValueAtTime(vol, t + at + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t + at);
        o.stop(t + at + dur + 0.05);
      }
    } catch (e) { /* no audio: carry on silently */ }
  }
  return {
    on,
    toggle: () => store.set('kids:sound', !on()),
    tap: () => play([[520, 0, 0.06, 'sine', 0.12]]),
    right: () => play([[660, 0, 0.12], [990, 0.09, 0.25]]),
    wrong: () => play([[200, 0, 0.18, 'sawtooth', 0.08], [150, 0.15, 0.3, 'sawtooth', 0.08]]),
    combo: () => play([[523, 0, 0.1], [659, 0.08, 0.1], [784, 0.16, 0.1], [1047, 0.24, 0.35]]),
    gong: () => play([[110, 0, 1.4, 'sine', 0.3], [220, 0, 1.0, 'sine', 0.12], [331, 0.01, 0.8, 'sine', 0.06]]),
    win: () => play([[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.14], [1047, 0.42, 0.5], [784, 0.62, 0.12], [1047, 0.74, 0.6]]),
    sticker: () => play([[1319, 0, 0.1, 'sine'], [1760, 0.1, 0.3, 'sine']]),
  };
})();

// ---------------------------------------------------------------- the mascot: Kip, a blocky ninja
function mascot(mood = 'idle', belt = '#f2f2f2') {
  const eyes = mood === 'happy'
    ? '<path d="M35 42 q6 -7 12 0 M53 42 q6 -7 12 0" stroke="#222" stroke-width="3.5" fill="none" stroke-linecap="round"/>'
    : mood === 'sad'
    ? '<path d="M35 38 l12 4 M65 38 l-12 4" stroke="#222" stroke-width="3" stroke-linecap="round"/><circle cx="41" cy="45" r="3.5" fill="#222"/><circle cx="59" cy="45" r="3.5" fill="#222"/>'
    : mood === 'wow'
    ? '<circle cx="41" cy="42" r="5.5" fill="#222"/><circle cx="59" cy="42" r="5.5" fill="#222"/><circle cx="43" cy="40" r="1.8" fill="#fff"/><circle cx="61" cy="40" r="1.8" fill="#fff"/>'
    : '<path d="M34 35 l12 3 M66 35 l-12 3" stroke="#222" stroke-width="3" stroke-linecap="round"/><circle cx="41" cy="43" r="4.5" fill="#222"/><circle cx="59" cy="43" r="4.5" fill="#222"/><circle cx="42.5" cy="41.5" r="1.5" fill="#fff"/><circle cx="60.5" cy="41.5" r="1.5" fill="#fff"/>';
  return `<svg class="kip ${mood}" viewBox="0 0 100 124" aria-hidden="true">
    <rect x="36" y="2" width="28" height="10" rx="3" fill="#1d7a46"/>
    <rect x="18" y="10" width="64" height="58" rx="12" fill="#23a05a"/>
    <path d="M82 26 q14 -2 16 -12 q-2 14 -14 18 z M82 34 q12 4 14 14 q-6 -10 -14 -8 z" fill="#1d7a46"/>
    <rect x="24" y="30" width="52" height="24" rx="7" fill="#f6c99b"/>
    ${eyes}
    <rect x="22" y="70" width="56" height="40" rx="8" fill="#23a05a"/>
    <rect x="22" y="86" width="56" height="9" fill="${belt}" stroke="rgba(0,0,0,.25)"/>
    <rect x="44" y="84" width="12" height="13" rx="2" fill="${belt}" stroke="rgba(0,0,0,.3)"/>
    <rect x="8" y="${mood === 'happy' ? 58 : 74}" width="14" height="30" rx="6" fill="#1d7a46" class="arm l"/>
    <rect x="78" y="${mood === 'happy' ? 58 : 74}" width="14" height="30" rx="6" fill="#1d7a46" class="arm r"/>
    <rect x="28" y="108" width="18" height="14" rx="3" fill="#174f30"/><rect x="54" y="108" width="18" height="14" rx="3" fill="#174f30"/>
  </svg>`;
}
const CHEERS = ['Hi-yah!', 'Awesome!', 'Ninja skills!', 'Boom!', 'You got it!', 'Super!', 'Brilliant!', 'Nailed it!'];
const OOPS = ['So close!', 'Ninjas never give up!', 'Next one is yours!', 'Shake it off!', 'Keep going!'];
const pick = a => a[Math.floor(Math.random() * a.length)];

// ---------------------------------------------------------------- effects
function burst(el, icons = ['⭐', '✨', '💥', '⭐']) {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  for (let i = 0; i < 14; i++) {
    const s = document.createElement('span');
    s.className = 'spark';
    s.textContent = pick(icons);
    const a = Math.random() * Math.PI * 2, d = 60 + Math.random() * 90;
    s.style.cssText = `left:${x}px;top:${y}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d - 40}px;--rot:${Math.random() * 360}deg`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 900);
  }
}
function banner(html, cls = '') {
  const b = document.createElement('div');
  b.className = `banner ${cls}`;
  b.innerHTML = html;
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 1600);
}
function say(text, mood) {
  const bud = app.querySelector('.buddy');
  if (!bud) return;
  bud.innerHTML = `${mascot(mood, beltOf(profile().stars).colour)}<div class="bubble">${esc(text)}</div>`;
}

// ---------------------------------------------------------------- home
function renderHome() {
  stopGame();
  const p = profile();
  const belt = beltOf(p.stars);
  const got = STICKERS.filter(s => p.stickers[s.id]).length;
  const hello = p.games ? pick(['Ready for a mission?', 'Welcome back, ninja!', 'Let\'s train!', 'The world awaits!']) : 'Hi! I\'m Kip. Let\'s learn the world, ninja style!';
  app.innerHTML = `
  <section class="home">
    <header class="topbar">
      <button type="button" class="round" id="sound" aria-label="Sound on or off">${Sound.on() ? '🔊' : '🔇'}</button>
      <a class="grown" href="./">Grown-up version →</a>
    </header>
    <h1 class="title"><span class="t1">Map</span><span class="t2">Ninja</span></h1>
    <div class="hero">${mascot('idle', belt.colour)}<div class="bubble">${esc(hello)}</div></div>
    <div class="belt">
      <div class="beltname"><i style="background:${belt.colour}"></i>${belt.name} belt · ⭐ ${p.stars}</div>
      ${belt.next ? `<div class="beltbar"><b style="width:${Math.round(belt.next.pct * 100)}%;background:${BELTS[belt.i + 1][2]}"></b></div>
      <div class="small">${belt.next.need} more ⭐ to ${belt.next.name} belt</div>` : '<div class="small">You are a true Map Ninja master!</div>'}
    </div>
    <button type="button" class="brick fire" id="dash">⚡ Ninja Dash<small>90 seconds · get as many as you can${p.best.dash ? ` · best ${p.best.dash}` : ''}</small></button>
    <button type="button" class="brick ice" id="train">🥋 Dojo Training<small>10 questions · no clock · fun facts${p.best.train != null ? ` · best ${p.best.train}/10` : ''}</small></button>
    <button type="button" class="brick gold" id="book">📒 Sticker Book<small>${got} of ${STICKERS.length} stickers collected</small></button>
  </section>`;
  app.querySelector('#sound').onclick = () => { Sound.toggle(); Sound.tap(); renderHome(); };
  app.querySelector('#dash').onclick = () => { Sound.tap(); startGame('dash'); };
  app.querySelector('#train').onclick = () => { Sound.tap(); startGame('train'); };
  app.querySelector('#book').onclick = () => { Sound.tap(); renderBook(); };
}

function renderBook() {
  const p = profile();
  app.innerHTML = `
  <section class="book">
    <header class="topbar"><button type="button" class="round" id="back" aria-label="Back">←</button><h2>Sticker Book</h2><span></span></header>
    <div class="stickers">${STICKERS.map(s => p.stickers[s.id]
      ? `<div class="sticker got"><span class="icon">${s.icon}</span><b>${esc(s.name)}</b><small>${esc(s.how)}</small></div>`
      : `<div class="sticker"><span class="icon">❓</span><b>???</b><small>${esc(s.how)}</small></div>`).join('')}</div>
  </section>`;
  app.querySelector('#back').onclick = () => { Sound.tap(); renderHome(); };
}

// ---------------------------------------------------------------- a game
const elapsed = () => G.acc + (G.since ? performance.now() - G.since : 0);
const timeLeft = () => Math.max(0, DASH_MS - elapsed());
function clockGo() { if (!G.since) G.since = performance.now(); }
function clockStop() { if (G.since) { G.acc += performance.now() - G.since; G.since = 0; } }

async function startGame(mode) {
  app.innerHTML = `<section class="loading">${mascot('wow')}<p>Unrolling the map…</p></section>`;
  let mapOk = true;
  try { await GeoMap.load(COUNTRIES); } catch (e) { mapOk = false; }   // without the map, map questions are skipped
  G = { mode, results: [], streak: 0, bestStreak: 0, acc: 0, since: 0, lastType: null, lastCall: false, mapOk,
    deck: mode === 'train' ? sample(POOL, TRAIN_N) : shuffle(POOL.slice()) };
  nextQuestion();
  timer = setInterval(tick, 100);
}

function stopGame() {
  clearInterval(timer);
  clearTimeout(moveTimer);
  G = null;
}

function tick() {
  if (!G || G.paused) return;
  const q = G.q;
  if (G.mode === 'dash') {
    const left = timeLeft();
    const c = app.querySelector('.clock');
    if (c) { c.textContent = Math.ceil(left / 1000) + 's'; c.classList.toggle('low', left <= 10000); }
    const bar = app.querySelector('.timebar b');
    if (bar) bar.style.width = (left / DASH_MS * 100) + '%';
    if (!left && !G.lastCall) {
      G.lastCall = true;
      clockStop();
      Sound.gong();
      if (q && !q.answered) banner('⏰ Time\'s up!<br><small>Last one!</small>', 'last');
    }
  }
  if (q && !q.answered && !q.helpShown && performance.now() - q.shownAt > HELP_MS) {
    q.helpShown = true;
    const h = app.querySelector('#help');
    if (h) {
      h.innerHTML = '<button type="button" class="helpbtn" id="helpbtn">🐉 Need a hint?</button>';
      h.querySelector('#helpbtn').onclick = giveHelp;
    }
  }
}

function pickType(c) {
  let types = ['pic', 'pic', 'flag-country', 'flag-country', 'country-flag', 'map-name', 'map-find'];
  if (!PICS[c.code]) types = types.filter(t => t !== 'pic');
  if (!G.mapOk) types = types.filter(t => !t.startsWith('map'));
  const fresh = types.filter(t => t !== G.lastType);
  return pick(fresh.length ? fresh : types);
}

function nextQuestion() {
  clearTimeout(moveTimer);
  if (G.mode === 'train' && G.results.length >= TRAIN_N) return endGame();
  if (G.mode === 'dash' && (G.lastCall || !timeLeft())) return endGame();
  if (!G.deck.length) G.deck = shuffle(POOL.slice());
  const c = G.deck.pop();
  const type = pickType(c);
  G.lastType = type;
  const optDir = type === 'country-flag' ? 'country-flag' : type === 'flag-country' ? 'flag-country' : 'map-name';
  G.q = { c, type, answered: false, shownAt: performance.now(), helpShown: false,
    options: type === 'map-find' ? null : makeOptions(c, COUNTRIES, { dir: optDir, sovereign: true, only: LEVELS.easy.only, regions: [] }) };
  renderQuestion();
  if (G.mode === 'dash') clockGo();
}

function renderQuestion() {
  const { c, type, options } = G.q;
  const right = G.results.filter(r => r.correct).length;
  const dash = G.mode === 'dash';
  const done = G.results.length;
  app.innerHTML = `
  <section class="quiz ${type}">
    <header class="qbar">
      <button type="button" class="round" id="quit" aria-label="Stop playing">✕</button>
      <span class="score">⭐ ${right}</span>
      <span class="streak ${G.streak >= 3 ? 'hot' : ''}">🔥 ${G.streak}</span>
      ${dash ? `<span class="clock">${Math.ceil(timeLeft() / 1000)}s</span>` : `<span class="count">${done + 1}/${TRAIN_N}</span>`}
    </header>
    ${dash ? `<div class="timebar"><b style="width:${timeLeft() / DASH_MS * 100}%"></b></div>`
      : `<div class="dots">${Array.from({ length: TRAIN_N }, (_, i) => `<i class="${i < done ? (G.results[i].correct ? 'ok' : 'no') : i === done ? 'now' : ''}"></i>`).join('')}</div>`}
    <div class="prompt">${promptHTML(c, type)}</div>
    <div class="answer">${type === 'map-find'
      ? '<button type="button" class="brick fire strike" id="strike" disabled>Tap the map!</button>'
      : `<div class="opts ${type === 'country-flag' ? 'flags' : ''}">${options.map((o, i) => `
        <button type="button" class="brick opt ${['fire', 'ice', 'energy', 'gold'][i]}" data-opt="${o.code}">${type === 'country-flag'
          ? `<img src="${flagSrc(o.code)}" alt="Flag ${i + 1}">` : esc(o.name)}</button>`).join('')}</div>`}</div>
    <div class="help" id="help"></div>
    <div class="fb" id="fb" aria-live="polite"></div>
    <div class="buddy">${mascot('idle', beltOf(profile().stars).colour)}</div>
  </section>`;
  app.querySelector('#quit').onclick = () => {
    clockStop();
    if (confirm('Stop this game?')) renderHome(); else if (G && G.mode === 'dash' && !G.lastCall) clockGo();
  };
  if (type === 'map-name') {
    GeoMap.render(app.querySelector('svg.map'), { ...GeoMap.countryView(c.code), marks: { [c.code]: 'hl' } });
  } else if (type === 'map-find') {
    const svg = app.querySelector('svg.map');
    G.q.view = { ...GeoMap.findView(c.code, ringCodes()), height: 520 };
    GeoMap.render(svg, { ...G.q.view, ringCodes: ringCodes() });
    svg.addEventListener('click', e => onMapTap(svg, e));
    app.querySelector('#strike').onclick = onStrike;
  }
  app.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => onChoose(b));
}

function promptHTML(c, type) {
  switch (type) {
    case 'pic': {
      const p = PICS[c.code];
      return `<div class="pics">${p.map(([e]) => `<span>${e}</span>`).join('')}</div>
        <h2>Which country is famous for ${esc(p[0][1])} and ${esc(p[1][1])}?</h2>`;
    }
    case 'flag-country':
      return `<figure class="flag"><img src="${flagSrc(c.code)}" alt="A country's flag"></figure><h2>Whose flag is this?</h2>`;
    case 'country-flag':
      return `<h2>Find the flag of <b>${esc(c.name)}</b></h2>`;
    case 'map-name':
      return `<h2>Which country is glowing?</h2><div class="mapbox"><svg class="map" role="img" aria-label="Map with one country lit up"></svg></div>`;
    case 'map-find':
      return `<h2>Tap on <b>${esc(c.name)}</b>!</h2><div class="mapbox"><svg class="map tappable" role="img" aria-label="Map: tap a country"></svg></div>`;
  }
  return '';
}

const ringCodes = () => COUNTRIES.filter(c => c.sovereign).map(c => c.code);

function giveHelp() {
  const q = G.q, h = app.querySelector('#help');
  if (!h || q.answered) return;
  Sound.tap();
  q.helped = true;
  if (q.type === 'map-find') {
    const n = GeoMap.nearHint(q.c.code, ringCodes(), q.view);
    h.innerHTML = `<p class="hinttext">🐉 ${n ? `Look ${n.dir} of ${esc(BY.get(n.code).name)}.` : `It's in ${esc(q.c.continents[0])}.`}</p>`;
    return;
  }
  const wrong = shuffle([...app.querySelectorAll('[data-opt]')].filter(b => b.dataset.opt !== q.c.code)).slice(0, 2);
  wrong.forEach(b => { b.classList.add('gone'); b.disabled = true; });
  h.innerHTML = '<p class="hinttext">🐉 Poof! Two wrong answers vanished.</p>';
}

function onChoose(btn) {
  const q = G.q;
  if (q.answered) return;
  const code = btn.dataset.opt;
  const correct = code === q.c.code;
  app.querySelectorAll('[data-opt]').forEach(b => {
    b.disabled = true;
    if (b.dataset.opt === q.c.code) b.classList.add('ok');
    else if (b === btn) b.classList.add('no');
    else b.classList.add('dim');
    if (q.type === 'country-flag') b.insertAdjacentHTML('beforeend', `<span class="who">${esc(BY.get(b.dataset.opt).name)}</span>`);
  });
  answered(correct, correct ? btn : app.querySelector('.opt.ok'), code);
}

function onMapTap(svg, e) {
  const q = G.q;
  if (q.answered) return;
  const hit = GeoMap.hitTest(svg, e.clientX, e.clientY);
  q.tapped = hit;
  Sound.tap();
  GeoMap.render(svg, { ...q.view, ringCodes: ringCodes(), marks: hit.code ? { [hit.code]: 'pick' } : {}, pin: hit.xy });
  const b = app.querySelector('#strike');
  b.disabled = false;
  b.textContent = hit.code ? `⚔️ Strike! (${BY.get(hit.code)?.name || '?'})` : '⚔️ Strike!';
}

function onStrike() {
  const q = G.q;
  if (q.answered || !q.tapped) return;
  const hit = q.tapped, correct = hit.code === q.c.code;
  const marks = { [q.c.code]: 'ok' };
  if (!correct && hit.code) marks[hit.code] = 'bad';
  GeoMap.render(app.querySelector('svg.map'), { ...q.view, ringCodes: ringCodes(), marks, pin: hit.xy });
  app.querySelector('#strike').remove();
  answered(correct, app.querySelector('.mapbox'), hit.code);
}

function answered(correct, el, picked) {
  const q = G.q;
  q.answered = true;
  const h = app.querySelector('#help');
  if (h) h.innerHTML = '';
  G.results.push({ code: q.c.code, type: q.type, correct, picked });
  const fb = app.querySelector('#fb');
  if (correct) {
    G.streak++;
    G.bestStreak = Math.max(G.bestStreak, G.streak);
    Sound.right();
    if (el) burst(el);
    say(pick(CHEERS), 'happy');
    const combo = { 3: '🔥 Fire Combo!', 5: '⚡ Lightning Combo!', 8: '❄️ Ice Storm Combo!', 10: '🐉 Dragon Combo!', 15: '🌪️ Ultimate Combo!', 20: '👑 Legendary Combo!' }[G.streak];
    if (combo) { setTimeout(Sound.combo, 150); banner(`${combo}<br><small>${G.streak} in a row!</small>`, 'combo'); }
    fb.innerHTML = `<p class="good">+1 ⭐ ${q.type === 'map-find' ? `That's ${esc(q.c.name)}!` : ''}</p>`;
  } else {
    G.streak = 0;
    Sound.wrong();
    say(pick(OOPS), 'sad');
    const what = q.type === 'country-flag' ? `${esc(q.c.name)}'s flag is the green one.`
      : q.type === 'map-find' ? `${picked ? `That's ${esc(BY.get(picked)?.name || 'somewhere else')}. ` : ''}${esc(q.c.name)} is the green one.`
      : `It's <b>${esc(q.c.name)}</b>.`;
    fb.innerHTML = `<p class="bad">${what}</p>${G.mode === 'train' ? factHTML(q) : ''}`;
  }
  const scoreEl = app.querySelector('.score'), streakEl = app.querySelector('.streak');
  if (scoreEl) scoreEl.textContent = `⭐ ${G.results.filter(r => r.correct).length}`;
  if (streakEl) { streakEl.textContent = `🔥 ${G.streak}`; streakEl.classList.toggle('hot', G.streak >= 3); }

  if (G.mode === 'train' && !correct) {
    fb.insertAdjacentHTML('beforeend', '<button type="button" class="brick energy next" id="next">Next ➜</button>');
    fb.querySelector('#next').onclick = () => { Sound.tap(); nextQuestion(); };
    return;
  }
  moveTimer = setTimeout(nextQuestion, correct ? SHOW_RIGHT : SHOW_WRONG_DASH);
}

/** A fun fact for a miss: about the flag for flag questions, about the place otherwise. */
function factText(q) {
  const f = FACTS[q.c.code] || {};
  return (q.type === 'flag-country' || q.type === 'country-flag') ? f.f : f.p;
}
const factHTML = q => factText(q) ? `<p class="fact">💡 ${esc(factText(q))}</p>` : '';

// ---------------------------------------------------------------- results
function endGame() {
  clearInterval(timer);
  clearTimeout(moveTimer);
  clockStop();
  const g = G;
  const right = g.results.filter(r => r.correct).length;
  const p = profile();
  const beltBefore = beltOf(p.stars);
  const oldBest = p.best[g.mode];
  p.stars += right;
  p.games++;
  p.bestStreak = Math.max(p.bestStreak, g.bestStreak);
  for (const r of g.results) {
    if (!r.correct) continue;
    if (r.type === 'pic') p.pics++;
    else if (r.type.startsWith('map')) p.maps++;
    else p.flags++;
    const cont = BY.get(r.code).continents[0];
    if (!p.continents.includes(cont)) p.continents.push(cont);
  }
  const newBest = oldBest == null || right > oldBest;
  if (newBest) p.best[g.mode] = right;
  const summary = { mode: g.mode, right, bestStreak: g.bestStreak };
  const fresh = STICKERS.filter(s => !p.stickers[s.id] && s.got(p, summary));
  fresh.forEach(s => { p.stickers[s.id] = new Date().toISOString().slice(0, 10); });
  saveProfile(p);
  const beltAfter = beltOf(p.stars);

  const cut = g.mode === 'dash' ? [4, 9, 14] : [4, 7, 9];
  const stars = cut.filter(n => right >= n).length;
  const misses = g.results.filter(r => !r.correct);
  const headline = stars === 3 ? 'Legendary ninja!' : stars === 2 ? 'Great mission!' : stars === 1 ? 'Nice work, ninja!' : 'Good training!';
  G = null;

  app.innerHTML = `
  <section class="end">
    <h1 class="title small">${headline}</h1>
    <div class="hero">${mascot(stars ? 'happy' : 'idle', beltAfter.colour)}</div>
    <div class="bigstars">${[0, 1, 2].map(i => `<span class="${i < stars ? 'lit' : ''}" style="animation-delay:${0.3 + i * 0.35}s">★</span>`).join('')}</div>
    <div class="result"><b>${right}</b> right${g.mode === 'train' ? ` out of ${TRAIN_N}` : ` in 90 seconds`}</div>
    ${newBest && right ? '<div class="pill">🏆 New personal best!</div>' : oldBest != null ? `<div class="small">Your best: ${oldBest}</div>` : ''}
    ${g.bestStreak >= 3 ? `<div class="small">Longest streak: 🔥 ${g.bestStreak}</div>` : ''}
    ${beltAfter.i > beltBefore.i ? `<div class="beltup"><i style="background:${beltAfter.colour}"></i><span>You earned your <b>${beltAfter.name} belt</b>!</span></div>` : ''}
    ${fresh.length ? `<div class="lbl">New stickers!</div><div class="stickers fresh">${fresh.map(s =>
      `<div class="sticker got"><span class="icon">${s.icon}</span><b>${esc(s.name)}</b></div>`).join('')}</div>` : ''}
    ${misses.length ? `<div class="lbl">Ninja notes: learn these!</div><div class="misses">${misses.map(r => {
      const c = BY.get(r.code);
      return `<div class="miss"><img src="${flagSrc(c.code)}" alt=""><div><b>${esc(c.name)}</b><small>${esc(factText({ c, type: r.type }) || '')}</small></div></div>`;
    }).join('')}</div>` : ''}
    <button type="button" class="brick fire" id="again">${g.mode === 'dash' ? '⚡ Dash again' : '🥋 Train again'}</button>
    <button type="button" class="brick ice" id="home">🏯 Home</button>
  </section>`;
  Sound.win();
  if (fresh.length) setTimeout(Sound.sticker, 1200);
  if (stars) setTimeout(() => { const s = app.querySelector('.bigstars'); if (s) burst(s, ['⭐', '🌟', '✨']); }, 400 + stars * 350);
  app.querySelector('#again').onclick = () => { Sound.tap(); startGame(g.mode); };
  app.querySelector('#home').onclick = () => { Sound.tap(); renderHome(); };
}

// Pause the clock while the page is hidden, so a Dash isn't lost to a phone call.
document.addEventListener('visibilitychange', () => {
  if (!G || G.mode !== 'dash' || G.lastCall) return;
  if (document.hidden) { G.paused = true; clockStop(); }
  else if (G.paused) { G.paused = false; clockGo(); }
});

async function init() {
  try {
    const [countries, facts, pics] = await Promise.all([
      fetch('data/countries.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch('data/facts.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch('data/kids.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    COUNTRIES = countries;
    BY = new Map(countries.map(c => [c.code, c]));
    POOL = countries.filter(c => c.sovereign && LEVELS.easy.only(c));
    FACTS = facts;
    PICS = pics;
    renderHome();
  } catch (e) {
    app.innerHTML = '<section class="loading"><p>Oops, the map wouldn\'t load. Try refreshing the page.</p></section>';
  }
}
init();
