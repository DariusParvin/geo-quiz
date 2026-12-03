import {
  CONTINENTS, POP_STEPS, DIRS, TAP_ONLY, basePool, pool, sample, shuffle,
  makeOptions, answerLabel, accepted, fullAnswer, bestKey, popOk,
} from './quiz.js';
import { matches } from './match.js';
import * as GeoMap from './map.js';
import * as store from './store.js';
import * as db from './db.js';
import { esc, fmt, fmtPop, SHORT } from './format.js';

const app = document.getElementById('app');
let COUNTRIES = [];
const BY = new Map();
let mapPromise = null;

const DEFAULT = { subject: 'flags', dir: 'flag-country', regions: [], popDir: 'over', popLimit: 0, sovereign: true, mode: 'choice', length: 20 };
let cfg = sanitize({ ...DEFAULT, ...store.get('config', {}) });

let S = null;          // current quiz session
let paused = false;

// ---------------------------------------------------------------- helpers
const flagSrc = code => `flags/${code.toLowerCase()}.svg`;
const SUBJECTS = [['flags', '⚑', 'Flags'], ['capitals', '⌂', 'Capitals'], ['map', '◎', 'Map']];
/** Rounded population for reveals: "1.43 billion", "47.3 million", "523,000", "800". */
function fmtPeople(n) {
  if (n >= 1e9) return `${+(n / 1e9).toPrecision(3)} billion`;
  if (n >= 1e6) return `${+(n / 1e6).toPrecision(3)} million`;
  if (n >= 1e4) return (Math.round(n / 1000) * 1000).toLocaleString();
  return n.toLocaleString();
}
function popLine(c) {
  return `<p class="pop">${esc(c.name)} · population ${fmtPeople(c.population)}</p>`;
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

setInterval(() => {
  if (!S || !S.inRound) return;
  const t = fmt(totalMs());
  document.querySelectorAll('.timer').forEach(el => { el.textContent = '⏱ ' + t; });
}, 250);

// ---------------------------------------------------------------- setup screen
function renderSetup() {
  S = null;
  const base = basePool(COUNTRIES, cfg);
  const matching = base.filter(c => popOk(c, cfg)).length;
  const n = cfg.length ? Math.min(cfg.length, matching) : matching;
  const tapOnly = TAP_ONLY.has(cfg.dir);
  const best = store.getBest(bestKey(cfg));
  const seg = (name, opts, cur, disabled) => opts.map(([v, l]) =>
    `<button type="button" class="${String(v) === String(cur) ? 'on' : ''}" data-${name}="${v}" ${disabled ? 'disabled' : ''}>${l}</button>`).join('');

  app.innerHTML = `
  <section class="setup">
    <h1>The Atlas Quiz</h1>
    <div class="sub">flags · capitals · places</div>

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
  const r = S.round, dir = S.cfg.dir;
  const c = BY.get(r.codes[r.i]);
  const choosing = S.cfg.mode === 'choice' && dir !== 'map-find';
  S.q = { c, answered: false, options: choosing ? makeOptions(c, COUNTRIES, S.cfg) : null, tapped: null };
  const pct = (r.i / r.codes.length) * 100;
  const roundTag = S.rounds.length > 1 ? ` · round ${roman(S.rounds.length)}` : '';
  const misses = r.results.filter(x => !x.correct);
  const best = store.getBest(bestKey(S.cfg));

  app.innerHTML = `
  <section class="quiz ${dir} ${S.cfg.mode}">
    <aside class="side">
      <h1>The Atlas Quiz</h1>
      <div class="lbl">progress${roundTag ? ' · round ' + roman(S.rounds.length) : ''}</div>
      <div class="big">plate ${r.i + 1} <small>of ${r.codes.length}</small></div>
      <div class="route"><b style="width:${pct}%"></b><i style="left:${pct}%"></i></div>
      <div class="lbl">time</div>
      <div class="big timer">⏱ ${fmt(totalMs())}</div>
      ${best ? `<div class="hint">best for this setup ${fmt(best)}</div>` : ''}
      <div class="lbl">to be revisited</div>
      <div class="missed">${misses.length ? misses.map(m => missRow(m, false)).join('') : '<div class="hint">none yet</div>'}</div>
    </aside>
    <div class="stage">
      <header class="bar">
        <span>plate ${r.i + 1} of ${r.codes.length}${roundTag}</span>
        <span class="timer">⏱ ${fmt(totalMs())}</span>
        <span class="tools"><button type="button" id="pause" aria-label="Pause">❚❚</button><button type="button" id="quit" aria-label="Quit">✕</button></span>
      </header>
      <div class="route"><b style="width:${pct}%"></b><i style="left:${pct}%"></i></div>
      <div class="prompt">${promptHTML(c, dir)}</div>
      <div class="answer">${answerHTML(c, dir)}</div>
      <div class="feedback" id="fb" aria-live="polite"></div>
    </div>
    <div class="paused" id="pausedov" hidden><div>Paused<small>tap anywhere to resume</small></div></div>
  </section>`;

  app.querySelector('#pause').onclick = pause;
  app.querySelector('#quit').onclick = () => {
    if (confirm('Leave this quiz? Your progress will be lost.')) { watch.stop(); renderSetup(); }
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

function findView(c) {
  const regions = S.cfg.regions;
  const cont = c.continents.find(x => !regions.length || regions.includes(x)) || c.continents[0];
  return { ...GeoMap.continentView(cont, c.code), height: 600 };
}
function ringCodes() {
  return COUNTRIES.filter(c => !S.cfg.sovereign || c.sovereign).map(c => c.code);
}

function record(correct, given) {
  const q = S.q;
  q.answered = true;
  watch.stop();
  S.attempts[q.c.code] = (S.attempts[q.c.code] || 0) + 1;
  S.round.results.push({ code: q.c.code, correct, given });
}

// After an answer the clock stops and a Next button waits, so reading the reveal is free.
function feedback(html) {
  const fb = app.querySelector('#fb');
  fb.innerHTML = html + '<button type="button" class="btn" id="cont">Next →</button>';
  const b = fb.querySelector('#cont');
  b.onclick = next;
  b.focus({ preventScroll: true });
}

function onChoose(code) {
  const q = S.q, dir = S.cfg.dir;
  if (q.answered) { next(); return; }   // tapping an option again also moves on
  const correct = code === q.c.code;
  const picked = BY.get(code);
  record(correct, dir === 'country-flag' ? `${picked.name}'s flag` : answerLabel(dir, picked));
  app.querySelectorAll('[data-opt]').forEach(b => {
    if (b.dataset.opt === q.c.code) b.classList.add('ok');
    else if (b.dataset.opt === code) b.classList.add('no');
    else b.classList.add('dim');
    const o = BY.get(b.dataset.opt);
    const who = dir === 'country-flag' || dir === 'country-capital' ? `${esc(o.name)} · ` : '';
    b.insertAdjacentHTML('beforeend', `<span class="popc">${who}${fmtPeople(o.population)}</span>`);
  });
  if (correct) {
    feedback('<p class="good">Correct.</p>');
  } else {
    const ans = dir === 'country-flag' ? `${q.c.name}'s flag is shown in green` : `It's ${esc(fullAnswer(dir, q.c))}`;
    feedback(`<p class="bad"><b>Not quite.</b> ${ans}. It will return next round.</p>`);
  }
}

function onType(value) {
  const q = S.q, dir = S.cfg.dir;
  if (value !== null && !value.trim()) return;
  const input = app.querySelector('#ans');
  const correct = value !== null && matches(value, accepted(dir, q.c));
  record(correct, value === null ? null : value.trim());
  input.readOnly = true;
  if (correct) {
    input.classList.add('ok');
    feedback(`<p class="good">Correct${dir === 'country-capital' && q.c.capital.length > 1 ? ` (${esc(fullAnswer(dir, q.c))})` : ''}.</p>${popLine(q.c)}`);
  } else {
    if (value !== null) input.classList.add('bad');
    const lead = value === null ? 'the answer is' : 'not quite. the answer is';
    feedback(`<div class="note"><span>${lead}</span><b>${esc(fullAnswer(dir, q.c))}</b></div>${popLine(q.c)}`);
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
  record(correct, hit.code ? `tapped ${tappedName}` : 'tapped the sea');
  const marks = { [q.c.code]: 'ok' };
  if (!correct && hit.code) marks[hit.code] = 'bad';
  GeoMap.render(app.querySelector('svg.map'), { ...findView(q.c), ringCodes: ringCodes(), marks, pin: hit.xy });
  const b = app.querySelector('#confirm');
  if (correct) {
    b.remove();
    feedback(`<p class="good">Correct, that's ${esc(q.c.name)}.</p>${popLine(q.c)}`);
  } else {
    b.remove();
    const where = hit.code ? `That's ${esc(tappedName)}.` : "That's not a country.";
    feedback(`<p class="bad"><b>Not quite.</b> ${where} ${esc(q.c.name)} is shown in green.</p>${popLine(q.c)}`);
  }
}

function next() {
  if (!S || !S.inRound) return;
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

function pause() {
  if (!S || !S.inRound || paused) return;
  paused = true;
  watch.stop();
  const ov = app.querySelector('#pausedov');
  if (ov) ov.hidden = false;
}
function resume() {
  if (!paused) return;
  paused = false;
  if (!(S.q && S.q.answered)) watch.start();   // the clock stays stopped on a reveal
  const ov = app.querySelector('#pausedov');
  if (ov) ov.hidden = true;
}

// ---------------------------------------------------------------- results
function missRow(m, withGiven) {
  const c = BY.get(m.code), dir = S.cfg.dir;
  let label = esc(c.name);
  if (dir === 'country-capital') label = `${esc(c.name)} · <i>${esc(fullAnswer(dir, c))}</i>`;
  if (dir === 'capital-country') label = `${esc(c.capital[0])} · <i>${esc(c.name)}</i>`;
  const given = withGiven ? `<small>${m.given ? (m.given.startsWith('tapped') ? 'you ' + esc(m.given) : 'you said ' + esc(m.given)) : 'skipped'}</small>` : '';
  return `<div><img class="thumb" src="${flagSrc(c.code)}" alt=""> <span>${label}</span>${given}</div>`;
}

function renderSummary(misses) {
  const r = S.round;
  const right = r.results.length - misses.length;
  app.innerHTML = `
  <section class="summary">
    <div class="bar"><span>round ${roman(S.rounds.length)} complete</span><span>total ⏱ ${fmt(S.total)}</span></div>
    <div class="stamp"><b>${right}/${r.results.length}</b><span>in ${fmt(r.time)}</span></div>
    <div class="lbl">to be revisited</div>
    <div class="missed">${misses.map(m => missRow(m, true)).join('')}</div>
    <div class="grow"></div>
    <button type="button" class="btn" id="again">Revisit ${misses.length} missed →</button>
    <button type="button" class="btn ghost" id="giveup">Give up &amp; finish</button>
  </section>`;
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

// ---------------------------------------------------------------- leaderboard (Supabase)
/** The finished run as a row for the scores table. */
function scoreRow() {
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
    <small>${r.correct}/${r.total} · ${fmt(r.time_ms)}</small></div>`;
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
  if (S.q.options && !S.q.answered && /^[1-4]$/.test(e.key)) {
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
    renderSetup();
    // Warm up the map in the background so map quizzes start instantly.
    setTimeout(() => ensureMap().catch(() => { mapPromise = null; }), 1500);
  } catch (e) {
    showError(e);
  }
}
init();
