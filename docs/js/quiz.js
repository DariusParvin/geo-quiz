// Pure quiz logic: filtering, sampling, multiple-choice options, labels.

export const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'];
// Population limits offered in the setup dropdown: "over X" or "under X".
export const POP_STEPS = {
  over: [0, 1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8],
  under: [1e5, 1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8],
};

// Timed mode: a minute of mixed questions (flags, capitals, map). Easy is a hand-picked list of
// countries a school leaver should mostly know; Medium and Hard split the rest by population.
// Wrong options come from the same level.
export const TIMED_MS = 60000;
const EASY = new Set([
  'US', 'CA', 'MX', 'CU', 'JM', 'BR', 'AR', 'CL', 'CO', 'PE',
  'GB', 'IE', 'FR', 'DE', 'IT', 'ES', 'PT', 'NL', 'BE', 'CH', 'AT', 'SE', 'NO', 'DK', 'FI', 'PL', 'GR', 'RU', 'UA',
  'CN', 'JP', 'KR', 'IN', 'TH', 'VN', 'ID', 'PH', 'SA', 'IR', 'IQ', 'IL', 'TR',
  'EG', 'ZA', 'NG', 'KE', 'MA', 'AU', 'NZ',
]);
export const LEVELS = {
  easy:   { label: 'Easy',   only: c => EASY.has(c.code),                        blurb: n => `${n} of the best-known countries` },
  medium: { label: 'Medium', only: c => !EASY.has(c.code) && c.population >= 5e6, blurb: n => `${n} more countries · over 5 million people` },
  hard:   { label: 'Hard',   only: c => !EASY.has(c.code) && c.population < 5e6,  blurb: n => `the ${n} smallest countries · under 5 million` },
};
export const timedKey = level => `timed|mixed|${level}`;
// Question types a timed run mixes. (Finding a country on the map needs a tap and a confirm, too slow here.)
export const TIMED_DIRS = ['flag-country', 'country-flag', 'country-capital', 'capital-country', 'map-name'];

/** Does a country pass the population filter? (A timed level sets `only` instead.) */
export function popOk(c, cfg) {
  if (cfg.only) return cfg.only(c);
  return cfg.popDir === 'under' ? c.population < cfg.popLimit : c.population >= cfg.popLimit;
}

export const DIRS = {
  flags: [['flag-country', 'Flag → Country'], ['country-flag', 'Country → Flag']],
  capitals: [['country-capital', 'Country → Capital'], ['capital-country', 'Capital → Country']],
  map: [['map-name', 'Name the shaded country'], ['map-find', 'Find the country on the map']],
};

// Quiz directions that are always answered by tapping (no typing mode).
export const TAP_ONLY = new Set(['country-flag', 'map-find']);

// Flags that are easy to confuse; used to pick harder wrong options.
const LOOKALIKES = [
  ['TD', 'RO', 'AD', 'MD'], ['ID', 'MC', 'PL', 'SG'], ['AU', 'NZ'], ['NL', 'LU', 'FR', 'HR'],
  ['IE', 'CI', 'IT', 'MX'], ['SN', 'ML', 'GN', 'CM'], ['NO', 'IS', 'DK', 'FI', 'SE'],
  ['CO', 'EC', 'VE'], ['SI', 'SK', 'RU', 'RS'], ['NI', 'HN', 'SV', 'GT'], ['JO', 'PS', 'SD', 'KW', 'AE'],
  ['EG', 'IQ', 'SY', 'YE'], ['BE', 'DE'], ['AT', 'LV', 'LB'], ['QA', 'BH'], ['NE', 'IN'],
  ['GH', 'BO', 'LT', 'ET'], ['CU', 'PR', 'UY', 'GR'], ['TN', 'TR'], ['KP', 'KR'], ['TT', 'PG'],
  ['LR', 'US', 'MY'], ['GA', 'RW', 'SL'], ['BJ', 'GW', 'TG'], ['ZM', 'ZW', 'MW'],
];

export const needsCapital = dir => dir === 'country-capital' || dir === 'capital-country';

/** Countries matching everything except the population threshold. */
export function basePool(countries, cfg) {
  return countries.filter(c =>
    (!cfg.sovereign || c.sovereign) &&
    (cfg.regions.length === 0 || c.continents.some(x => cfg.regions.includes(x))) &&
    (!needsCapital(cfg.dir) || c.capital.length > 0));
}

export function pool(countries, cfg) {
  return basePool(countries, cfg).filter(c => popOk(c, cfg));
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function sample(arr, n) {
  return shuffle(arr.slice()).slice(0, n || arr.length);
}

/** Text of an answer option / correct answer for a quiz direction. */
export function answerLabel(dir, c) {
  return dir === 'country-capital' ? c.capital[0] : c.name;
}

/** All spellings accepted when typing. */
export function accepted(dir, c) {
  return dir === 'country-capital' ? c.capitalNames : c.names;
}

/** Correct answer as shown in feedback, e.g. "Pretoria (also Cape Town, Bloemfontein)". */
export function fullAnswer(dir, c) {
  if (dir === 'country-capital' && c.capital.length > 1) {
    return `${c.capital[0]} (also ${c.capital.slice(1).join(', ')})`;
  }
  return answerLabel(dir, c);
}

/**
 * Population range [lo, hi) that wrong options may come from: the filter's bracket plus the
 * next one out. "Over 10 million" allows 5 million and up; "under 1 million" allows up to 5 million.
 */
export function optionRange(cfg) {
  const steps = POP_STEPS.over.concat(POP_STEPS.under).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const i = steps.indexOf(cfg.popLimit);
  if (cfg.popDir === 'under') return [0, i >= 0 && i < steps.length - 1 ? steps[i + 1] : Infinity];
  return [i > 0 ? steps[i - 1] : 0, Infinity];
}

/** Four options: the target plus three plausible wrong answers, shuffled. */
export function makeOptions(target, countries, cfg) {
  const flagType = cfg.dir === 'flag-country' || cfg.dir === 'country-flag';
  const look = new Set(LOOKALIKES.filter(g => g.includes(target.code)).flat());
  const all = countries.filter(c =>
    c.code !== target.code && (!cfg.sovereign || c.sovereign) && (!needsCapital(cfg.dir) || c.capital.length));
  // With a population filter, wrong options stay near the filter's bracket, so an answer
  // can't be ruled out just for being far too small (or too big) to be in the quiz.
  // A timed level draws wrong options from the same level.
  const [lo, hi] = optionRange(cfg);
  const inRange = cfg.only ? all.filter(cfg.only) : all.filter(c => c.population >= lo && c.population < hi);
  const cands = inRange.length >= 3 ? inRange : all;
  const scored = cands.map(c => ({
    c,
    s: (flagType && look.has(c.code) ? 4 : 0) +
       (c.sub && c.sub === target.sub ? 2 : 0) +
       (c.continents.some(x => target.continents.includes(x)) ? 1 : 0) +
       Math.random() * 1.5,
  }));
  scored.sort((a, b) => b.s - a.s);
  const seen = new Set([answerLabel(cfg.dir, target)]);
  const out = [];
  for (const { c } of scored) {
    const l = answerLabel(cfg.dir, c);
    if (seen.has(l)) continue;
    seen.add(l);
    out.push(c);
    if (out.length === 3) break;
  }
  return shuffle([target, ...out]);
}

/** Key for storing a personal best for an exact setup. */
export function bestKey(cfg) {
  return [cfg.dir, [...cfg.regions].sort().join('+') || 'all', (cfg.popDir === 'under' ? 'under' : '') + cfg.popLimit, cfg.sovereign ? 'sov' : 'any',
    TAP_ONLY.has(cfg.dir) ? 'tap' : cfg.mode, cfg.length || 'all'].join('|');
}
