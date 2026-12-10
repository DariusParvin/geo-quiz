// Text formatting shared by the quiz and the leaderboard page.
import { DIRS, LEVELS } from './quiz.js';

export const esc = s => String(s).replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export const SHORT = { 'North America': 'N. America', 'South America': 'S. America' };

/** Stopwatch time: "0:42", "12:05", "1:02:05". */
export function fmt(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + String(r).padStart(2, '0');
}

/** Short time with tenths, for per-question pace: "2.4s". */
export function fmtSecs(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Population limit as shown in the setup dropdown: "10 million", "100,000". */
export function fmtPop(n) {
  return n >= 1e6 ? `${n / 1e6} million` : n.toLocaleString();
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) { const d = Math.floor(s / 86400); return `${d} ${d === 1 ? 'day' : 'days'} ago`; }
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const DIR_LABEL = { ...Object.fromEntries(Object.values(DIRS).flat()), mixed: 'Mixed quiz' };
const ANSWER_LABEL = { choice: 'choosing', type: 'writing', tap: 'tapping' };

export const quizLabel = quiz => DIR_LABEL[quiz] || quiz;
export const answerModeLabel = a => ANSWER_LABEL[a] || a;

/** One line describing a saved run's setup: "Europe · over 10 million · choosing · 10 questions". */
export function setupDetails(row) {
  if (row.mode === 'timed') return `timed · 1 minute · ${LEVELS[row.level] ? LEVELS[row.level].label : row.level}`;
  const regions = row.regions === 'all' ? 'all regions' : row.regions.split('+').map(r => SHORT[r] || r).join(', ');
  const pop = row.pop_dir === 'over' && !row.pop_limit ? null : `${row.pop_dir} ${fmtPop(row.pop_limit)}`;
  return [regions, pop, row.sovereign ? null : 'incl. territories', answerModeLabel(row.answer),
    `${row.total} ${row.total === 1 ? 'question' : 'questions'}`].filter(Boolean).join(' · ');
}
