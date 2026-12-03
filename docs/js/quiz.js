// Pure quiz logic: filtering, sampling, multiple-choice options, labels.

export const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'];
export const POP_STEPS = [0, 1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8];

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
  return basePool(countries, cfg).filter(c => c.population >= cfg.minPop);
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

/** Lowest population a wrong option may have: the population step just below the filter. */
export function optionFloor(minPop) {
  const i = POP_STEPS.indexOf(minPop);
  return i > 0 ? POP_STEPS[i - 1] : 0;
}

/** Four options: the target plus three plausible wrong answers, shuffled. */
export function makeOptions(target, countries, cfg) {
  const flagType = cfg.dir === 'flag-country' || cfg.dir === 'country-flag';
  const look = new Set(LOOKALIKES.filter(g => g.includes(target.code)).flat());
  const all = countries.filter(c =>
    c.code !== target.code && (!cfg.sovereign || c.sovereign) && (!needsCapital(cfg.dir) || c.capital.length));
  // With a population filter, wrong options come from the filter's bracket and the one below it,
  // so a tiny country can't be ruled out just for being too small.
  const floor = optionFloor(cfg.minPop);
  const inRange = all.filter(c => c.population >= floor);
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
  return [cfg.dir, [...cfg.regions].sort().join('+') || 'all', cfg.minPop, cfg.sovereign ? 'sov' : 'any',
    TAP_ONLY.has(cfg.dir) ? 'tap' : cfg.mode, cfg.length || 'all'].join('|');
}
