// localStorage helpers. Storage can be unavailable (private mode), so every call is guarded.
const P = 'geoquiz:';

export function get(key, fallback) {
  try {
    const v = localStorage.getItem(P + key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) {
    return fallback;
  }
}

export function set(key, value) {
  try {
    localStorage.setItem(P + key, JSON.stringify(value));
  } catch (e) { /* ignore */ }
}

export function getBest(key) {
  return get('best', {})[key] || null;
}

export function setBest(key, ms) {
  const all = get('best', {});
  all[key] = ms;
  set('best', all);
}
