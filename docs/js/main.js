import {
  CONTINENTS, POP_STEPS, DIRS, TAP_ONLY, basePool, pool, sample, shuffle,
  makeOptions, answerLabel, accepted, fullAnswer, bestKey, popOk, TIMED_MS, LEVELS, timedKey, TIMED_DIRS, needsCapital,
} from './quiz.js';
import { matches } from './match.js';
import * as GeoMap from './map.js';
import * as store from './store.js';
import * as db from './db.js';
import { esc, fmt, fmtPop, SHORT } from './format.js';

const app = document.getElementById('app');
let COUNTRIES = [];
const BY = new Map();
let FACTS = {};        // code → { f: flag, c: capital, p: place }, sovereign countries only
let mapPromise = null;

const DEFAULT = { subject: 'flags', dir: 'flag-country', regions: [], popDir: 'over', popLimit: 0, sovereign: true, mode: 'choice', length: 20 };
let cfg = sanitize({ ...DEFAULT, ...store.get('config', {}) });

let level = LEVELS[store.get('level')] ? store.get('level') : 'easy';   // timed mode difficulty
const TIMED_BEST = 'timedBestMixed';   // personal bests per level (the flags-only version used 'timedBest')

let S = null;          // current quiz session
let paused = false;
const REVEAL_MS = 1500;   // timed mode: how long an answer stays on screen (the clock keeps running)
const HINT_MS = 8000;     // "Want a hint?" appears after this long on one question
let revealTimer = null;

// ---------------------------------------------------------------- helpers
const flagSrc = code => `flags/${code.toLowerCase()}.svg`;
const SUBJECTS = [['flags', '⚑', 'Flags'], ['capitals', '⌂', 'Capitals'], ['map', '◎', 'Map']];
/** A fact to show after a wrong answer: about the flag, the capital, or the place, to match the question. */
function factText(c, dir) {
  const f = FACTS[c.code] || {};
  if (dir === 'flag-country' || dir === 'country-flag') return f.f || '';
  if (needsCapital(dir)) return f.c || '';
  return f.p || '';
}
function factLine(c, dir) {
  const t = factText(c, dir);
  return t ? `<p class="fact">${esc(t)}</p>` : '';
}
function roman(n) {
  const t = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  for (const [v, s] of t) while (n >= v) { out += s; n -= v; }
  return out;
}
function sanitize(c) {
  if (!DIRS[c.subject]) c.subject = 'flags';
  if (!DIRS[c.subject].some(([v]) => v === c.dir)) c.dir = DIRS[c.subject][0][0];
  if (!Array.isArray(c.regions)) c.regions = [];
  c.regions = c.regions.filter(r => CONTINENTS.includes(r));
  if (c.popLimit === undefined && c.minPop !== undefined) c.popLimit = c.minPop;   // older saved config
  delete c.minPop;
  if (!POP_STEPS[c.popDir]) c.popDir = 'over';
  if (!POP_STEPS[c.popDir].includes(c.popLimit)) c.popLimit = c.popDir === 'under' ? 1e6 : 0;
  if (![10, 20, 0].includes(c.length)) c.length = 20;
  if (!['choice', 'type'].includes(c.mode)) c.mode = 'choice';
  c.sovereign = c.sovereign !== false;
  return c;
}
function saveCfg() { store.set('config', cfg); }
function isMap(dir) { return dir === 'map-name' || dir === 'map-find'; }
function ensureMap() {
  if (!mapPromise) mapPromise = GeoMap.load(COUNTRIES);
  return mapPromise;
}

// Stopwatch for the current round.
const watch = {
  acc: 0, t0: null,
  start() { if (this.t0 == null) this.t0 = performance.now(); },
  stop() { if (this.t0 != null) { this.acc += performance.now() - this.t0; this.t0 = null; } },
  reset() { this.acc = 0; this.t0 = null; },
  get ms() { return this.acc + (this.t0 != null ? performance.now() - this.t0 : 0); },
};
const totalMs = () => (S ? S.total : 0) + watch.ms;

// Timed mode counts down without stopping, reveals included (only a pause stops it).
const timeLeft = () => Math.max(0, TIMED_MS - watch.ms);
const countdown = () => fmt(Math.ceil(timeLeft() / 1000) * 1000);
const clockText = () => '⏱ ' + (S.timed ? countdown() : fmt(totalMs()));

setInterval(() => {
  if (!S || !S.inRound) return;
  const t = clockText();
  document.querySelectorAll('.timer').forEach(el => {
    el.textContent = t;
    if (S.timed) el.classList.toggle('low', timeLeft() <= 10000);
  });
  if (S.q && !S.q.answered && !S.q.hinted && !paused && watch.ms - S.q.t0 >= HINT_MS) offerHint();
  if (!S.timed) return;
  const pct = Math.min(100, watch.ms / TIMED_MS * 100);
  app.querySelectorAll('.route b').forEach(el => { el.style.width = pct + '%'; });
  app.querySelectorAll('.route i').forEach(el => { el.style.left = pct + '%'; });
  if (!timeLeft() && !paused && !S.lastCall) lastCall();
}, 100);

/**
 * After HINT_MS on a question, a "Want a hint?" button. Hints are picked at random from those
 * that suit the question: a clue about the place (never the fact shown for a miss), the region,
 * the first letter, a 50:50, or for find-it a neighbour to look near.
 */
function offerHint() {
  const q = S.q;
  q.hinted = true;
  const el = app.querySelector('#qhint');
  if (!el || !hintKinds(q).length) return;
  el.innerHTML = '<button type="button" class="hintbtn" id="hintbtn">Want a hint?</button>';
  el.classList.add('on');
  el.querySelector('#hintbtn').onclick = giveHint;
}

function hintKinds(q) {
  const { c, dir } = q, k = [];
  const namesCountry = dir === 'flag-country' || dir === 'capital-country' || dir === 'map-name';
  if (namesCountry && (FACTS[c.code] || {}).h) k.push('clue', 'clue');
  if (dir === 'flag-country' || dir === 'capital-country') k.push('region');
  if (dir !== 'country-flag' && dir !== 'map-find') k.push('letter');
  if (q.options) k.push('fifty');
  if (dir === 'map-find') k.push('near', 'near', 'region');
  return k;
}

function giveHint() {
  const q = S.q, el = app.querySelector('#qhint');
  if (!el || q.answered || q.hintGiven) return;
  q.hintGiven = true;
  let text = '';
  for (const kind of shuffle(hintKinds(q))) {
    if (kind === 'clue') text = esc(FACTS[q.c.code].h);
    else if (kind === 'region') text = `It's in ${esc(q.c.sub || q.c.continents[0])}.`;
    else if (kind === 'letter') text = `It begins with <b>${esc(answerLabel(q.dir, q.c).charAt(0))}</b>.`;
    else if (kind === 'fifty') {
      const wrong = shuffle([...app.querySelectorAll('[data-opt]')].filter(b => b.dataset.opt !== q.c.code && !b.disabled)).slice(0, 2);
      wrong.forEach(b => { b.classList.add('dim'); b.disabled = true; });
      text = 'Two wrong answers removed.';
    } else if (kind === 'near') {
      const n = GeoMap.nearHint(q.c.code, ringCodes(), S.q.view);
      if (n) text = `Look ${n.dir} of ${esc(BY.get(n.code).name)}.`;
    }
    if (text) break;
  }
  el.innerHTML = `<span class="hinttext">Hint: ${text}</span>`;
}

/** Leave any quiz in progress. */
function stopSession() {
  clearTimeout(revealTimer);
  watch.stop();
  watch.reset();
  S = null;
  paused = false;
}

// The landing page is the timed quiz; the full setup screen lives at #custom.
function home() {
  stopSession();
  if (location.hash === '#custom') renderSetup();
  else renderHome();
}
window.addEventListener('hashchange', home);

const timedPool = lv => pool(COUNTRIES, { regions: [], sovereign: true, dir: 'flag-country', only: LEVELS[lv].only });

// ---------------------------------------------------------------- landing screen (timed)
function renderHome() {
  app.innerHTML = `
  <section class="setup home">
    <h1>The Atlas Quiz</h1>
    <div class="sub">flags · capitals · maps · one minute</div>
    <div class="grow"></div>
    <div class="lbl">difficulty</div>
    <div class="levels">${Object.entries(LEVELS).map(([k, L]) => `
      <button type="button" class="level ${k === level ? 'on' : ''}" data-level="${k}">
        <b>${L.label}</b><span>${L.blurb(timedPool(k).length)}</span>
      </button>`).join('')}</div>
    <p class="hint rules">A mix of flag, capital and map questions: pick the answer, or tap the country on the map. Get as many right as you can before the clock runs out.</p>
    <div class="grow"></div>
    <button type="button" class="btn" id="go">Start · 1 minute</button>
    <a class="toboard" href="leaderboard.html?setup=${encodeURIComponent(timedKey(level))}">${LEVELS[level].label} leaderboard →</a>
    <a class="custom" href="#custom">Custom mode</a>
    <a class="custom" href="kids/">Kids' version: Map Ninja 🥷</a>
  </section>`;
  app.querySelectorAll('[data-level]').forEach(b => b.onclick = () => {
    level = b.dataset.level;
    store.set('level', level);
    renderHome();
  });
  app.querySelector('#go').onclick = () => startTimed(level);
}

// ---------------------------------------------------------------- setup screen (custom mode)
function renderSetup() {
  stopSession();
  const base = basePool(COUNTRIES, cfg);
  const matching = base.filter(c => popOk(c, cfg)).length;
  const n = cfg.length ? Math.min(cfg.length, matching) : matching;
  const tapOnly = TAP_ONLY.has(cfg.dir);
  const best = store.getBest(bestKey(cfg));
  const seg = (name, opts, cur, disabled) => opts.map(([v, l]) =>
    `<button type="button" class="${String(v) === String(cur) ? 'on' : ''}" data-${name}="${v}" ${disabled ? 'disabled' : ''}>${l}</button>`).join('');

  app.innerHTML = `
  <section class="setup">
    <a class="back" href="#">← Timed quiz</a>
    <h1>The Atlas Quiz</h1>
    <div class="sub">custom mode</div>

    <div class="lbl">subject</div>
    <div class="tiles">${SUBJECTS.map(([v, icon, l]) =>
      `<button type="button" class="tile ${cfg.subject === v ? 'on' : ''}" data-subject="${v}"><b>${icon}</b>${l}</button>`).join('')}</div>
    <div class="select"><select id="dir" aria-label="Quiz direction">${DIRS[cfg.subject].map(([v, l]) =>
      `<option value="${v}" ${v === cfg.dir ? 'selected' : ''}>${l}</option>`).join('')}</select></div>

    <div class="lbl">regions</div>
    <div class="chips">
      <button type="button" class="chip ${cfg.regions.length ? '' : 'on'}" data-region="all">All</button>
      ${CONTINENTS.map(c => `<button type="button" class="chip ${cfg.regions.includes(c) ? 'on' : ''}" data-region="${c}">${SHORT[c] || c}</button>`).join('')}
    </div>

    <div class="lbl">population</div>
    <div class="poprow">
      <div class="seg">${seg('popdir', [['over', 'Over'], ['under', 'Under']], cfg.popDir)}</div>
      <div class="select"><select id="pop" aria-label="Population limit">${POP_STEPS[cfg.popDir].map(t =>
        `<option value="${t}" ${t === cfg.popLimit ? 'selected' : ''}>${t ? fmtPop(t) : 'All countries'}  ·  ${
          base.filter(c => popOk(c, { popDir: cfg.popDir, popLimit: t })).length}</option>`).join('')}</select></div>
    </div>
    <label class="check"><input type="checkbox" id="sov" ${cfg.sovereign ? 'checked' : ''}> <span>Sovereign countries only</span></label>

    <div class="lbl">answer by</div>
    <div class="seg ${tapOnly ? 'disabled' : ''}">${seg('mode', [['choice', 'Choosing'], ['type', 'Writing']], tapOnly ? 'choice' : cfg.mode, tapOnly)}</div>
    ${tapOnly ? '<div class="hint">This quiz is answered by tapping.</div>' : ''}

    <div class="lbl">questions</div>
    <div class="seg">${seg('length', [[10, '10'], [20, '20'], [0, 'All']], cfg.length)}</div>

    <div class="grow"></div>
    ${best ? `<div class="best">best for this setup · ${fmt(best)}</div>` : ''}
    <button type="button" class="btn" id="go" ${n ? '' : 'disabled'}>${
      !n ? 'No countries match' : n < matching ? `Begin · ${n} of ${matching} countries` : `Begin · ${n} ${n === 1 ? 'country' : 'countries'}`}</button>
    <a class="toboard" href="leaderboard.html">View the leaderboard →</a>
  </section>`;

  app.querySelectorAll('[data-subject]').forEach(b => b.onclick = () => {
    cfg.subject = b.dataset.subject;
    cfg.dir = DIRS[cfg.subject][0][0];
    update();
  });
  app.querySelector('#dir').onchange = e => { cfg.dir = e.target.value; update(); };
  app.querySelectorAll('[data-region]').forEach(b => b.onclick = () => {
    const r = b.dataset.region;
    if (r === 'all') cfg.regions = [];
    else cfg.regions = cfg.regions.includes(r) ? cfg.regions.filter(x => x !== r) : [...cfg.regions, r];
    if (cfg.regions.length === CONTINENTS.length) cfg.regions = [];
    update();
  });
  app.querySelectorAll('[data-popdir]').forEach(b => b.onclick = () => { cfg.popDir = b.dataset.popdir; sanitize(cfg); update(); });
  app.querySelector('#pop').onchange = e => { cfg.popLimit = Number(e.target.value); update(); };
  app.querySelector('#sov').onchange = e => { cfg.sovereign = e.target.checked; update(); };
  app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { cfg.mode = b.dataset.mode; update(); });
  app.querySelectorAll('[data-length]').forEach(b => b.onclick = () => { cfg.length = Number(b.dataset.length); update(); });
  app.querySelector('#go').onclick = () => start();

  function update() { saveCfg(); renderSetup(); }
}

// ---------------------------------------------------------------- quiz flow
async function start() {
  const qcfg = { ...cfg, regions: [...cfg.regions], mode: TAP_ONLY.has(cfg.dir) ? 'choice' : cfg.mode };
  const items = sample(pool(COUNTRIES, qcfg), qcfg.length).map(c => c.code);
  if (!items.length) return;
  if (isMap(qcfg.dir)) {
    app.innerHTML = '<p class="loading">Unrolling the map…</p>';
    try { await ensureMap(); } catch (e) { return showError(e); }
  }
  S = { cfg: qcfg, items, rounds: [], attempts: {}, total: 0, gaveUp: false, inRound: false };
  newRound(items);
}

// Timed mode is one endless round: when every country in the level has come up, they come round
// again. Each question picks its own type (flag, capital or map).
async function startTimed(lv) {
  stopSession();
  app.innerHTML = '<p class="loading">Unrolling the map…</p>';
  try { await ensureMap(); } catch (e) { return showError(e); }
  const qcfg = { dir: 'mixed', regions: [], sovereign: true, mode: 'choice', only: LEVELS[lv].only };
  const items = timedPool(lv).map(c => c.code);
  S = { timed: true, level: lv, cfg: qcfg, items, rounds: [], attempts: {}, total: 0, gaveUp: false, inRound: false, lastDir: null };
  newRound(items);
}

/** A question type for this country, not the same as the last one. */
function pickDir(c) {
  const ok = TIMED_DIRS.filter(d => d !== S.lastDir && (!needsCapital(d) || c.capital.length));
  S.lastDir = ok[Math.floor(Math.random() * ok.length)];
  return S.lastDir;
}

function newRound(codes) {
  S.round = { codes: shuffle(codes.slice()), i: 0, results: [], time: 0 };
  S.rounds.push(S.round);
  S.inRound = true;
  paused = false;
  watch.reset();
  renderQuestion();
}

function renderQuestion() {
  watch.start();
  const r = S.round;
  const c = BY.get(r.codes[r.i]);
  const dir = S.timed ? pickDir(c) : S.cfg.dir;
  const choosing = S.cfg.mode === 'choice' && dir !== 'map-find';
  S.q = { c, dir, answered: false, hinted: false, t0: watch.ms,
    options: choosing ? makeOptions(c, COUNTRIES, { ...S.cfg, dir }) : null, tapped: null };
  const T = S.timed;
  const pct = T ? Math.min(100, watch.ms / TIMED_MS * 100) : (r.i / r.codes.length) * 100;
  const roundTag = S.rounds.length > 1 ? ` · round ${roman(S.rounds.length)}` : '';
  const misses = r.results.filter(x => !x.correct);
  const right = r.results.length - misses.length;
  const best = T ? store.get(TIMED_BEST, {})[S.level] : store.getBest(bestKey(S.cfg));
  const low = T && timeLeft() <= 10000 ? 'low' : '';

  app.innerHTML = `
  <section class="quiz ${dir} ${S.cfg.mode}">
    <aside class="side">
      <h1>The Atlas Quiz</h1>
      ${T ? `<div class="lbl">score · ${LEVELS[S.level].label.toLowerCase()}</div>
      <div class="big">${right} <small>right of ${r.results.length}</small></div>`
      : `<div class="lbl">progress${roundTag ? ' · round ' + roman(S.rounds.length) : ''}</div>
      <div class="big">plate ${r.i + 1} <small>of ${r.codes.length}</small></div>`}
      <div class="route"><b style="width:${pct}%"></b><i style="left:${pct}%"></i></div>
      <div class="lbl">${T ? 'time left' : 'time'}</div>
      <div class="big timer ${low}">${clockText()}</div>
      ${best ? `<div class="hint">${T ? `best on ${LEVELS[S.level].label} · ${best}` : `best for this setup ${fmt(best)}`}</div>` : ''}
      <div class="lbl">${T ? 'missed' : 'to be revisited'}</div>
      <div class="missed">${misses.length ? misses.map(m => missRow(m, false)).join('') : '<div class="hint">none yet</div>'}</div>
    </aside>
    <div class="stage">
      <header class="bar">
        <span>${T ? `${right} right · ${LEVELS[S.level].label.toLowerCase()}` : `plate ${r.i + 1} of ${r.codes.length}${roundTag}`}</span>
        <span class="timer ${low}">${clockText()}</span>
        <span class="tools"><button type="button" id="pause" aria-label="Pause">❚❚</button><button type="button" id="quit" aria-label="Quit">✕</button></span>
      </header>
      <div class="route"><b style="width:${pct}%"></b><i style="left:${pct}%"></i></div>
      <div class="prompt">${promptHTML(c, dir)}</div>
      <div class="answer">${answerHTML(c, dir)}</div>
      <div class="qhint" id="qhint" aria-live="polite"></div>
      <div class="feedback" id="fb" aria-live="polite"></div>
    </div>
    <div class="paused" id="pausedov" hidden><div>Paused<small>tap anywhere to resume</small></div></div>
  </section>`;

  app.querySelector('#pause').onclick = pause;
  app.querySelector('#quit').onclick = () => {
    if (confirm('Leave this quiz? Your progress will be lost.')) home();
  };
  app.querySelector('#pausedov').onclick = resume;

  if (dir === 'map-name') {
    GeoMap.render(app.querySelector('svg.map'), { ...GeoMap.countryView(c.code), marks: { [c.code]: 'hl' } });
  } else if (dir === 'map-find') {
    const svg = app.querySelector('svg.map');
    GeoMap.render(svg, { ...findView(c), ringCodes: ringCodes() });
    svg.addEventListener('click', e => onMapTap(svg, e));
    app.querySelector('#confirm').onclick = onConfirm;
  }

  if (S.q.options) {
    app.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => onChoose(b.dataset.opt));
  } else if (dir !== 'map-find') {
    const form = app.querySelector('#typer');
    const input = app.querySelector('#ans');
    form.onsubmit = e => { e.preventDefault(); S.q.answered ? next() : onType(input.value); };
    app.querySelector('#skip').onclick = () => { if (!S.q.answered) onType(null); };
    input.focus({ preventScroll: true });
  }
}

function promptHTML(c, dir) {
  switch (dir) {
    case 'flag-country':
      return `<figure class="flagframe"><img src="${flagSrc(c.code)}" alt="A country's flag"></figure><h2 class="q">Whose flag is this?</h2>`;
    case 'country-flag':
      return `<div class="ask">find the flag of<b>${esc(c.name)}</b></div>`;
    case 'country-capital':
      return `<div class="ask">the capital of<b>${esc(c.name)}</b><img class="miniflag" src="${flagSrc(c.code)}" alt=""></div>`;
    case 'capital-country':
      return `<div class="ask"><b>${esc(c.capital[0])}</b>is the capital of which country?</div>`;
    case 'map-name':
      return `<div class="ask">which country is shaded?</div><div class="mapframe"><span class="compass">✦ n</span><svg class="map" role="img" aria-label="Map with one country shaded"></svg></div>`;
    case 'map-find':
      return `<div class="ask">tap to locate<b>${esc(c.name)}</b></div><div class="mapframe tall"><span class="compass">✦ n</span><svg class="map tappable" role="img" aria-label="Map: tap a country"></svg></div>`;
  }
  return '';
}

function answerHTML(c, dir) {
  if (dir === 'map-find') return '<button type="button" class="btn" id="confirm" disabled>Tap the map, then confirm</button>';
  if (S.q.options) {
    const flags = dir === 'country-flag';
    return `<div class="opts ${flags ? 'flagopts' : ''}">${S.q.options.map((o, i) =>
      `<button type="button" class="opt" data-opt="${o.code}"><span class="k">${i + 1}</span>${
        flags ? `<img src="${flagSrc(o.code)}" alt="Flag option ${i + 1}">` : esc(answerLabel(dir, o))}</button>`).join('')}</div>`;
  }
  const what = dir === 'country-capital' ? 'Capital' : 'Country';
  return `<form class="typer" id="typer" autocomplete="off">
      <input id="ans" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="${what}…" aria-label="${what}">
      <button type="submit" class="go" aria-label="Submit">⏎</button>
    </form>
    <div class="hint">Exact spelling · accents optional · <button type="button" class="link" id="skip">skip</button></div>`;
}

/** The "find it" view for this question: picked once (it's random), then kept for the reveal. */
function findView(c) {
  if (!S.q.view) S.q.view = { ...GeoMap.findView(c.code, ringCodes()), height: 600 };
  return S.q.view;
}
function ringCodes() {
  return COUNTRIES.filter(c => !S.cfg.sovereign || c.sovereign).map(c => c.code);
}

function record(correct, given, picked) {
  const q = S.q;
  q.answered = true;
  if (!S.timed) watch.stop();
  S.attempts[q.c.code] = (S.attempts[q.c.code] || 0) + 1;
  // picked: the country chosen instead, so a map miss can be drawn on the results screen.
  S.round.results.push({ code: q.c.code, dir: q.dir, correct, given, picked: picked || null });
  const h = app.querySelector('#qhint');
  if (h) h.classList.remove('on');
}

// Custom mode stops the clock on an answer and waits for a Next button, with a fact about any
// miss. Timed mode keeps the clock running and moves on by itself after REVEAL_MS, too quick to
// read a fact, so its misses get their facts on the results screen.
function feedback(html, wrongFact) {
  const fb = app.querySelector('#fb');
  if (S.timed) {
    fb.innerHTML = html + '<div class="revealbar"></div>';
    armReveal();
    return;
  }
  fb.innerHTML = html + (wrongFact || '') + '<button type="button" class="btn" id="cont">Next →</button>';
  const b = fb.querySelector('#cont');
  b.onclick = next;
  b.focus({ preventScroll: true });
}

/** (Re)start the timed reveal: its countdown bar and the move to the next question. */
function armReveal() {
  clearTimeout(revealTimer);
  revealTimer = setTimeout(next, REVEAL_MS);
  const bar = app.querySelector('.revealbar');
  if (bar) bar.replaceWith(bar.cloneNode());   // restarts its CSS animation
}

function onChoose(code) {
  const q = S.q, dir = q.dir;
  if (q.answered) { next(); return; }   // tapping an option again also moves on
  const correct = code === q.c.code;
  const picked = BY.get(code);
  record(correct, dir === 'country-flag' ? `${picked.name}'s flag` : answerLabel(dir, picked), code);
  app.querySelectorAll('[data-opt]').forEach(b => {
    if (b.dataset.opt === q.c.code) b.classList.add('ok');
    else if (b.dataset.opt === code) b.classList.add('no');
    else b.classList.add('dim');
    // Where the options are flags or capitals, name each option's country so a wrong pick still teaches something.
    if (dir === 'country-flag' || dir === 'country-capital') {
      b.insertAdjacentHTML('beforeend', `<span class="who">${esc(BY.get(b.dataset.opt).name)}</span>`);
    }
  });
  if (correct) {
    feedback('<p class="good">Correct.</p>');
  } else {
    const ans = dir === 'country-flag' ? `${q.c.name}'s flag is shown in green` : `It's ${esc(fullAnswer(dir, q.c))}`;
    feedback(`<p class="bad"><b>Not quite.</b> ${ans}.${S.timed ? '' : ' It will return next round.'}</p>`, factLine(q.c, dir));
  }
}

function onType(value) {
  const q = S.q, dir = q.dir;
  if (value !== null && !value.trim()) return;
  const input = app.querySelector('#ans');
  const correct = value !== null && matches(value, accepted(dir, q.c));
  record(correct, value === null ? null : value.trim());
  input.readOnly = true;
  if (correct) {
    input.classList.add('ok');
    feedback(`<p class="good">Correct${dir === 'country-capital' && q.c.capital.length > 1 ? ` (${esc(fullAnswer(dir, q.c))})` : ''}.</p>`);
  } else {
    if (value !== null) input.classList.add('bad');
    const lead = value === null ? 'the answer is' : 'not quite. the answer is';
    feedback(`<div class="note"><span>${lead}</span><b>${esc(fullAnswer(dir, q.c))}</b></div>`, factLine(q.c, dir));
  }
}

function onMapTap(svg, e) {
  if (S.q.answered || paused) return;
  const hit = GeoMap.hitTest(svg, e.clientX, e.clientY);
  S.q.tapped = hit;
  GeoMap.setPin(svg, hit.xy);
  const b = app.querySelector('#confirm');
  b.disabled = false;
  b.textContent = 'Confirm';
}

function onConfirm() {
  const q = S.q;
  if (q.answered) { next(); return; }
  if (!q.tapped) return;
  const hit = q.tapped;
  const correct = hit.code === q.c.code;
  const tappedName = hit.code ? (BY.get(hit.code) || {}).name : null;
  record(correct, hit.code ? `tapped ${tappedName}` : 'tapped the sea', hit.code);
  const marks = { [q.c.code]: 'ok' };
  if (!correct && hit.code) marks[hit.code] = 'bad';
  GeoMap.render(app.querySelector('svg.map'), { ...findView(q.c), ringCodes: ringCodes(), marks, pin: hit.xy });
  const b = app.querySelector('#confirm');
  if (correct) {
    b.remove();
    feedback(`<p class="good">Correct, that's ${esc(q.c.name)}.</p>`);
  } else {
    b.remove();
    const where = hit.code ? `That's ${esc(tappedName)}.` : "That's not a country.";
    feedback(`<p class="bad"><b>Not quite.</b> ${where} ${esc(q.c.name)} is shown in green.</p>`, factLine(q.c, q.dir));
  }
}

function next() {
  clearTimeout(revealTimer);
  if (!S || !S.inRound || paused) return;
  if (S.timed) {
    if (S.lastCall || !timeLeft()) { endTimed(); return; }
    S.round.i++;
    if (S.round.i >= S.round.codes.length) {
      // Every country has come up: go round again, without repeating the last one straight away.
      const again = shuffle(S.items.slice());
      const last = S.round.codes[S.round.codes.length - 1];
      if (again.length > 1 && again[0] === last) again.push(again.shift());
      S.round.codes.push(...again);
    }
    renderQuestion();
    return;
  }
  S.round.i++;
  if (S.round.i < S.round.codes.length) renderQuestion();
  else endRound();
}

function endRound() {
  watch.stop();
  S.round.time = watch.ms;
  S.total += S.round.time;
  watch.reset();
  S.inRound = false;
  const misses = S.round.results.filter(x => !x.correct);
  if (misses.length) renderSummary(misses);
  else renderFinal();
}

/**
 * Time's up, but not abruptly: the clock stops at 0:00 and the question on screen becomes the
 * last one. It still counts; answering it (or a reveal already showing) leads to the results.
 */
function lastCall() {
  S.lastCall = true;
  watch.stop();
  if (S.q && S.q.answered) return;   // mid-reveal: the reveal ends the run
  const bar = app.querySelector('.stage .bar');
  if (bar) bar.insertAdjacentHTML('afterend', '<div class="lastcall" role="status">Time\'s up! Last question</div>');
}

function endTimed() {
  clearTimeout(revealTimer);
  watch.stop();
  S.inRound = false;
  renderTimedFinal();
}

function pause() {
  if (!S || !S.inRound || paused) return;
  paused = true;
  clearTimeout(revealTimer);
  watch.stop();
  const ov = app.querySelector('#pausedov');
  if (ov) ov.hidden = false;
}
function resume() {
  if (!paused) return;
  paused = false;
  // Custom mode's clock stays stopped on a reveal; timed mode's always runs, until its last call.
  if (S.timed ? !S.lastCall : !(S.q && S.q.answered)) watch.start();
  if (S.timed && S.q && S.q.answered) armReveal();
  const ov = app.querySelector('#pausedov');
  if (ov) ov.hidden = true;
}

// ---------------------------------------------------------------- results
function missRow(m, withGiven, withFact) {
  const c = BY.get(m.code), dir = m.dir || S.cfg.dir;
  let label = esc(c.name);
  if (dir === 'country-capital') label = `${esc(c.name)} · <i>${esc(fullAnswer(dir, c))}</i>`;
  if (dir === 'capital-country') label = `${esc(c.capital[0])} · <i>${esc(c.name)}</i>`;
  const given = withGiven ? `<small>${m.given ? (m.given.startsWith('tapped') ? 'you ' + esc(m.given) : 'you said ' + esc(m.given)) : 'skipped'}</small>` : '';
  // In a review, a map miss gets a small map: the right country in green, the one picked in red.
  const map = withFact && isMap(dir) ? `<figure class="missmap"><svg class="map" data-ok="${c.code}" data-bad="${m.picked || ''}"
      role="img" aria-label="Map showing ${esc(c.name)}"></svg><figcaption><b class="k-ok">■</b> ${esc(c.name)}${
      m.picked && BY.get(m.picked) ? ` · <b class="k-bad">■</b> your answer, ${esc(BY.get(m.picked).name)}` : ''}</figcaption></figure>` : '';
  return `<div><img class="thumb" src="${flagSrc(c.code)}" alt=""> <span>${label}</span>${given}${withFact ? factLine(c, dir) : ''}${map}</div>`;
}

/** Draw the small maps that missRow left in the page. */
function drawMissMaps() {
  app.querySelectorAll('.missmap svg').forEach(svg => {
    const ok = svg.dataset.ok, bad = svg.dataset.bad;
    const marks = { [ok]: 'ok' };
    if (bad) marks[bad] = 'bad';
    GeoMap.render(svg, { ...GeoMap.pairView(ok, bad), marks });
  });
}

function renderSummary(misses) {
  const r = S.round;
  const right = r.results.length - misses.length;
  app.innerHTML = `
  <section class="summary">
    <div class="bar"><span>round ${roman(S.rounds.length)} complete</span><span>total ⏱ ${fmt(S.total)}</span></div>
    <div class="stamp"><b>${right}/${r.results.length}</b><span>in ${fmt(r.time)}</span></div>
    <div class="lbl">to be revisited</div>
    <div class="missed">${misses.map(m => missRow(m, true, true)).join('')}</div>
    <div class="grow"></div>
    <button type="button" class="btn" id="again">Revisit ${misses.length} missed →</button>
    <button type="button" class="btn ghost" id="giveup">Give up &amp; finish</button>
  </section>`;
  drawMissMaps();
  app.querySelector('#again').onclick = () => newRound(misses.map(m => m.code));
  app.querySelector('#giveup').onclick = () => { S.gaveUp = true; S.remaining = misses; renderFinal(); };
  app.querySelector('#again').focus({ preventScroll: true });
}

function renderFinal() {
  const key = bestKey(S.cfg);
  const prev = store.getBest(key);
  const isBest = !S.gaveUp && (!prev || S.total < prev);
  if (isBest) store.setBest(key, S.total);
  const first = S.rounds[0];
  const firstRight = first.results.filter(x => x.correct).length;
  const stubborn = Object.entries(S.attempts).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 3);

  app.innerHTML = `
  <section class="final">
    <div class="bar"><span>${S.gaveUp ? 'expedition ended' : 'expedition complete'}</span><span></span></div>
    <div class="bigtime">${fmt(S.total)}</div>
    ${isBest ? '<div class="best">✦ a new personal best ✦</div>' : prev && !S.gaveUp ? `<div class="best muted">best for this setup ${fmt(prev)}</div>` : ''}
    <div class="lbl">ledger</div>
    <div class="ledger">
      ${S.rounds.map((r, i) => `<div><span>Round ${roman(i + 1)} · ${r.codes.length} ${r.codes.length === 1 ? 'country' : 'countries'}</span><span>${r.results.filter(x => x.correct).length} ✓ · ${fmt(r.time)}</span></div>`).join('')}
      <div class="tot"><span>Total</span><span>${S.rounds.length} ${S.rounds.length === 1 ? 'round' : 'rounds'} · ${fmt(S.total)}</span></div>
    </div>
    <div class="lbl">right first time</div>
    <div class="firsttime">${firstRight} / ${first.codes.length} <i>(${Math.round(firstRight / first.codes.length * 100)}%)</i></div>
    ${stubborn.length ? `<div class="lbl">most stubborn</div><div class="missed">${stubborn.map(([code, n]) =>
      `<div><img class="thumb" src="${flagSrc(code)}" alt=""> <span>${esc(BY.get(code).name)}</span><small>${n} attempts</small></div>`).join('')}</div>` : ''}
    ${S.gaveUp ? `<div class="lbl">still to learn</div><div class="missed">${S.remaining.map(m => missRow(m, false)).join('')}</div>` : ''}
    ${S.gaveUp ? '' : `<div class="lbl">leaderboard · this setup</div>
    <form class="savebox" id="savebox" autocomplete="off">
      <input id="nick" type="text" maxlength="20" placeholder="Your name" aria-label="Your name" value="${esc(store.get('nickname', ''))}"
        autocomplete="nickname" autocapitalize="words" spellcheck="false" enterkeyhint="done">
      <button type="submit" class="btn">Save score</button>
    </form>
    <div class="board" id="board" aria-live="polite"><p class="hint">Loading…</p></div>`}
    <a class="toboard" href="leaderboard.html${S.gaveUp ? '' : '?setup=' + encodeURIComponent(bestKey(S.cfg))}">${
      S.gaveUp ? 'View the leaderboard' : 'All records for this setup'} →</a>
    <div class="grow"></div>
    <button type="button" class="btn" id="again">Another expedition</button>
    <button type="button" class="btn ghost" id="setup">Change setup</button>
  </section>`;
  app.querySelector('#again').onclick = () => start();
  app.querySelector('#setup').onclick = renderSetup;
  if (!S.gaveUp) setupLeaderboard();
}

function renderTimedFinal() {
  const res = S.round.results;
  const right = res.filter(x => x.correct).length;
  const misses = res.filter(x => !x.correct);
  const L = LEVELS[S.level];
  const bests = store.get(TIMED_BEST, {});
  const prev = bests[S.level];
  const isBest = right > 0 && (!prev || right > prev);
  if (isBest) { bests[S.level] = right; store.set(TIMED_BEST, bests); }
  const canSave = res.length > 0;

  app.innerHTML = `
  <section class="final">
    <div class="bar"><span>time's up · ${L.label.toLowerCase()}</span><span></span></div>
    <div class="bigtime">${right}</div>
    <div class="firsttime"><i>right, of ${res.length} answered in a minute</i></div>
    ${isBest ? '<div class="best">✦ a new personal best ✦</div>' : prev ? `<div class="best muted">best on ${L.label} · ${prev}</div>` : ''}
    ${misses.length ? `<div class="lbl">missed</div><div class="missed">${misses.map(m => missRow(m, true, true)).join('')}</div>` : ''}
    ${canSave ? `<div class="lbl">leaderboard · ${L.label.toLowerCase()}</div>
    <form class="savebox" id="savebox" autocomplete="off">
      <input id="nick" type="text" maxlength="20" placeholder="Your name" aria-label="Your name" value="${esc(store.get('nickname', ''))}"
        autocomplete="nickname" autocapitalize="words" spellcheck="false" enterkeyhint="done">
      <button type="submit" class="btn">Save score</button>
    </form>
    <div class="board" id="board" aria-live="polite"><p class="hint">Loading…</p></div>` : ''}
    <a class="toboard" href="leaderboard.html?setup=${encodeURIComponent(timedKey(S.level))}">All records for ${L.label} →</a>
    <div class="grow"></div>
    <button type="button" class="btn" id="again">Play again</button>
    <button type="button" class="btn ghost" id="setup">Change difficulty</button>
  </section>`;
  const lv = S.level;
  app.querySelector('#again').onclick = () => startTimed(lv);
  app.querySelector('#setup').onclick = home;
  drawMissMaps();
  if (canSave) setupLeaderboard();
}

// ---------------------------------------------------------------- leaderboard (Supabase)
/** The finished run as a row for the scores table. */
function scoreRow() {
  if (S.timed) {
    const res = S.round.results;
    return {
      mode: 'timed', level: S.level,
      quiz: 'mixed', answer: 'choice', regions: 'all',
      pop_dir: 'over', pop_limit: 0, sovereign: true, length: 0,
      setup: timedKey(S.level),
      total: res.length,
      correct: res.filter(x => x.correct).length,
      rounds: 1,
      time_ms: TIMED_MS,
    };
  }
  const c = S.cfg, first = S.rounds[0];
  return {
    quiz: c.dir,
    answer: TAP_ONLY.has(c.dir) ? 'tap' : c.mode,
    regions: [...c.regions].sort().join('+') || 'all',
    pop_dir: c.popDir,
    pop_limit: c.popLimit,
    sovereign: c.sovereign,
    length: c.length,
    setup: bestKey(c),
    total: first.codes.length,
    correct: first.results.filter(x => x.correct).length,
    rounds: S.rounds.length,
    time_ms: Math.floor(S.total),   // floor, like the stopwatch display
  };
}

function boardRowHTML(r, rank, mine) {
  return `<div class="${mine ? 'mine' : ''}"><b>${rank}</b><span>${esc(r.nickname)}</span>
    <small>${r.mode === 'timed' ? `${r.correct} right of ${r.total}` : `${r.correct}/${r.total} · ${fmt(r.time_ms)}`}</small></div>`;
}

function setupLeaderboard() {
  const sess = S, row = scoreRow();
  const form = app.querySelector('#savebox'), board = app.querySelector('#board');
  const unavailable = () => {
    if (S !== sess) return;
    form.hidden = true;
    board.innerHTML = '<p class="hint">The leaderboard is unavailable right now. Your personal best is still saved on this device.</p>';
  };

  async function show(saved) {
    const [top, place] = await Promise.all([db.topForSetup(row.setup, 5), saved ? db.rankOf(saved) : null]);
    if (S !== sess) return;   // the player already moved on
    let html = top.length ? top.map((r, i) => boardRowHTML(r, i + 1, saved && r.id === saved.id)).join('')
      : '<p class="hint">No scores for this setup yet. Be the first.</p>';
    if (saved && !top.some(r => r.id === saved.id)) html += `<div class="gap">⋯</div>${boardRowHTML(saved, place.rank, true)}`;
    if (place) html = `<p class="placed">You're <b>#${place.rank}</b> of ${place.of} for this setup.</p>` + html;
    board.innerHTML = html;
  }

  form.onsubmit = async e => {
    e.preventDefault();
    const input = form.querySelector('#nick'), btn = form.querySelector('button');
    const nickname = input.value.trim().replace(/\s+/g, ' ');
    if (!nickname) { input.focus(); return; }
    store.set('nickname', nickname);
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const saved = await db.saveScore({ nickname, ...row });
      form.hidden = true;
      await show(saved);
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      btn.textContent = 'Try again';
    }
  };

  show(null).catch(err => { console.error(err); unavailable(); });
}

function showError(e) {
  console.error(e);
  app.innerHTML = `<section class="error"><h1>The Atlas Quiz</h1>
    <p>Couldn't load the atlas data. Check your connection and reload.</p>
    <p class="hint">Running locally? Serve the folder instead of opening the file directly, e.g. <code>python3 -m http.server -d docs</code></p></section>`;
}

// ---------------------------------------------------------------- global keys & lifecycle
document.addEventListener('keydown', e => {
  if (!S || !S.inRound || !S.q) return;
  if (paused) { resume(); return; }
  if (e.target.tagName === 'INPUT') return;
  if (!S.q.answered && (e.key === 'h' || e.key === 'H') && app.querySelector('#hintbtn')) {
    giveHint();
  } else if (S.q.options && !S.q.answered && /^[1-4]$/.test(e.key)) {
    const b = app.querySelectorAll('[data-opt]')[Number(e.key) - 1];
    if (b) b.click();
  } else if (S.q.answered && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) {
    e.preventDefault();
    next();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

async function init() {
  try {
    const data = await fetch('data/countries.json').then(r => {
      if (!r.ok) throw new Error('countries ' + r.status);
      return r.json();
    });
    COUNTRIES = data.sort((a, b) => a.name.localeCompare(b.name));
    COUNTRIES.forEach(c => BY.set(c.code, c));
    // Facts are a nice extra: the quiz works without them.
    fetch('data/facts.json').then(r => (r.ok ? r.json() : {})).then(f => { FACTS = f; }).catch(() => {});
    home();
    // Warm up the map in the background so map quizzes start instantly.
    setTimeout(() => ensureMap().catch(() => { mapPromise = null; }), 1500);
  } catch (e) {
    showError(e);
  }
}
init();
