// Leaderboard page: browse every saved run, newest first by default.
// Filters live in the URL (?sort=&quiz=&answer=&q=&setup=) so a view can be bookmarked or shared.
import { DIRS, LEVELS, timedKey } from './quiz.js';
import * as db from './db.js';
import { esc, fmt, fmtSecs, ago, quizLabel, setupDetails } from './format.js';

const PAGE = 25;
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const state = {
  setup: params.get('setup') || '',
  sort: params.get('sort') || (params.get('setup') ? 'rank' : 'recent'),
  quiz: params.get('quiz') || '',
  answer: params.get('answer') || '',
  q: params.get('q') || '',
};
let rows = [], more = false, loading = false, failed = false, request = 0;

function sorts() {
  return state.setup ? [['rank', 'Best'], ['recent', 'Recent']] : [['recent', 'Recent'], ['fastest', 'Fastest']];
}

function syncUrl() {
  const p = new URLSearchParams();
  for (const k of ['setup', 'sort', 'quiz', 'answer', 'q']) if (state[k]) p.set(k, state[k]);
  history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
}

function render() {
  const seg = sorts().map(([v, l]) =>
    `<button type="button" class="${state.sort === v ? 'on' : ''}" data-sort="${v}">${l}</button>`).join('');
  // Each timed level is one setup, so picking it opens that setup's ranking.
  const timedOpts = Object.entries(LEVELS).map(([k, L]) =>
    `<option value="setup:${timedKey(k)}">Timed · ${L.label}</option>`).join('');
  const quizOpts = `<optgroup label="Timed · 1 minute">${timedOpts}</optgroup><optgroup label="Custom">${
    Object.values(DIRS).flat().map(([v, l]) =>
      `<option value="${v}" ${state.quiz === v ? 'selected' : ''}>${l}</option>`).join('')}</optgroup>`;
  const answerOpts = [['choice', 'Choosing'], ['type', 'Writing'], ['tap', 'Tapping']].map(([v, l]) =>
    `<option value="${v}" ${state.answer === v ? 'selected' : ''}>${l}</option>`).join('');

  app.innerHTML = `
  <section class="boardpage">
    <a class="back" href="./">← Back to the quiz</a>
    <h1>The Atlas Quiz</h1>
    <div class="sub">leaderboard</div>

    ${state.setup ? `<div class="onesetup"><span id="setupname">One setup</span>
      <button type="button" class="link" id="allsetups">Show all setups</button></div>` : ''}

    <div class="filters">
      <div class="seg">${seg}</div>
      ${state.setup ? '' : `<div class="frow">
        <div class="select"><select id="quiz" aria-label="Quiz"><option value="">All quizzes</option>${quizOpts}</select></div>
        <div class="select"><select id="answer" aria-label="Answer mode"><option value="">Any answer mode</option>${answerOpts}</select></div>
      </div>`}
      <input id="q" type="search" placeholder="Search names…" aria-label="Search names" value="${esc(state.q)}"
        autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
    </div>
    <p class="hint sortnote">${state.sort === 'fastest' ? 'Runs with every answer right first time, by average time per question.'
      : state.sort === 'rank' ? 'Most answers right first time, then fastest.' : 'Newest runs first.'}</p>

    <div class="records" id="records"></div>
    <div id="more"></div>
  </section>`;

  app.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { state.sort = b.dataset.sort; reload(true); });
  const quiz = app.querySelector('#quiz'), answer = app.querySelector('#answer');
  if (quiz) quiz.onchange = () => {
    if (quiz.value.startsWith('setup:')) {
      Object.assign(state, { setup: quiz.value.slice(6), quiz: '', answer: '', sort: 'rank' });
      reload(true);
    } else { state.quiz = quiz.value; reload(); }
  };
  if (answer) answer.onchange = () => { state.answer = answer.value; reload(); };
  let t;
  app.querySelector('#q').oninput = e => {
    clearTimeout(t);
    t = setTimeout(() => { state.q = e.target.value.trim(); reload(); }, 300);
  };
  const all = app.querySelector('#allsetups');
  if (all) all.onclick = () => { state.setup = ''; state.sort = 'recent'; reload(true); };
  renderList();
}

function recordHTML(r, i) {
  const rank = state.sort === 'recent' ? '' : `<b class="rk">${i + 1}</b>`;
  const score = state.sort === 'fastest' ? `${fmtSecs(r.ms_per_q)} <i>per q</i>`
    : r.mode === 'timed' ? `${r.correct} right <i>of ${r.total}</i>`
    : `${r.correct}/${r.total} · ${fmt(r.time_ms)}`;
  return `<div class="rec">
    ${rank}<div class="who"><span class="nm">${esc(r.nickname)}</span>
      <span class="what">${esc(quizLabel(r.quiz))} · ${esc(setupDetails(r))}</span></div>
    <div class="res"><span>${score}</span><small>${ago(r.created_at)}</small></div>
  </div>`;
}

function renderList() {
  const list = app.querySelector('#records'), foot = app.querySelector('#more');
  if (failed) {
    list.innerHTML = '<p class="hint center">Couldn\'t reach the leaderboard. Check your connection and try again.</p>';
    foot.innerHTML = '<button type="button" class="btn ghost" id="retry">Try again</button>';
    foot.querySelector('#retry').onclick = () => reload();
    return;
  }
  if (!rows.length) {
    list.innerHTML = `<p class="hint center">${loading ? 'Loading…' : 'No runs match.'}</p>`;
    foot.innerHTML = '';
    return;
  }
  list.innerHTML = rows.map(recordHTML).join('');
  if (state.setup && rows[0]) app.querySelector('#setupname').textContent = `${quizLabel(rows[0].quiz)} · ${setupDetails(rows[0])}`;
  foot.innerHTML = more ? `<button type="button" class="btn ghost" id="loadmore" ${loading ? 'disabled' : ''}>${
    loading ? 'Loading…' : 'Load more'}</button>` : '';
  if (more) foot.querySelector('#loadmore').onclick = () => load(rows.length);
}

async function load(offset) {
  const id = ++request;
  loading = true; failed = false;
  renderList();
  try {
    const res = await db.listScores({ ...state, name: state.q, limit: PAGE, offset });
    if (id !== request) return;   // a newer filter change replaced this request
    rows = offset ? rows.concat(res.rows) : res.rows;
    more = res.more;
  } catch (e) {
    if (id !== request) return;
    console.error(e);
    failed = true;
  }
  loading = false;
  renderList();
}

function reload(rerender) {
  rows = []; more = false;
  syncUrl();
  if (rerender) render();
  load(0);
}

render();
load(0);
