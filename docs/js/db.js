// Leaderboard storage: Supabase's REST API (PostgREST), called with plain fetch.
// The key is the project's public "publishable" key. It is meant to be in the page:
// the database's grants and Row Level Security decide what it may do (read, and add scores).

const BASE = 'https://pahauitywzgqagoqvxji.supabase.co/rest/v1/scores';
const KEY = 'sb_publishable_xlm7oPetyZEU4aRRbQ9M9w_m15pIOpF';
const TIMEOUT_MS = 8000;

async function api(query, { method = 'GET', body, prefer } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const headers = { apikey: KEY };
    if (body) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(BASE + query, { method, headers, body: body && JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Leaderboard error ${res.status}`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** Save a finished run. Returns the saved row (with id and created_at). */
export async function saveScore(row) {
  const res = await api('', { method: 'POST', body: row, prefer: 'return=representation' });
  return (await res.json())[0];
}

// Within one setup: more right first time wins, then the faster time, then fewer answers
// (only timed runs differ there: the same score with fewer misses ranks higher).
const RANK_ORDER = 'order=correct.desc,time_ms.asc,total.asc,created_at.asc';

/** Best runs for one exact setup. */
export async function topForSetup(setup, limit = 10) {
  const res = await api(`?setup=eq.${encodeURIComponent(setup)}&${RANK_ORDER}&limit=${limit}`);
  return res.json();
}

/** Position of a run within its setup (1 = best), and how many runs that setup has. */
export async function rankOf(row) {
  const s = `setup=eq.${encodeURIComponent(row.setup)}`;
  const c = `correct.eq.${row.correct}`;
  const better = `or=(correct.gt.${row.correct},and(${c},time_ms.lt.${row.time_ms}),and(${c},time_ms.eq.${row.time_ms},total.lt.${row.total}))`;
  const [above, all] = await Promise.all([
    api(`?select=id&${s}&${better}`, { method: 'HEAD', prefer: 'count=exact' }),
    api(`?select=id&${s}`, { method: 'HEAD', prefer: 'count=exact' }),
  ]);
  const count = r => Number((r.headers.get('Content-Range') || '').split('/')[1]) || 0;
  return { rank: count(above) + 1, of: count(all) };
}

/**
 * Browse all runs. filters: { quiz, answer, setup, name }.
 * sort: 'recent' (newest first), 'fastest' (perfect runs by time per question) or 'rank' (within a setup).
 * Returns { rows, more } where more says whether another page exists.
 */
export async function listScores({ quiz, answer, setup, name, sort = 'recent', limit = 25, offset = 0 } = {}) {
  const q = [];
  if (quiz) q.push(`quiz=eq.${quiz}`);
  if (answer) q.push(`answer=eq.${answer}`);
  if (setup) q.push(`setup=eq.${encodeURIComponent(setup)}`);
  const clean = (name || '').replace(/[*,()"\\%_]/g, '').trim();   // characters with a meaning in the filter
  if (clean) q.push(`nickname=ilike.*${encodeURIComponent(clean)}*`);
  // Pace only means something for custom runs: a timed run always lasts a minute.
  q.push(sort === 'fastest' ? 'mode=eq.custom&perfect=is.true&order=ms_per_q.asc,created_at.asc'
       : sort === 'rank' ? RANK_ORDER
       : 'order=created_at.desc');
  q.push(`limit=${limit + 1}`, `offset=${offset}`);
  const rows = await (await api('?' + q.join('&'))).json();
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}
