// Static map rendering with d3-geo (globals `d3`, `topojson` from /vendor).
// Each question draws a fixed orthographic view: either around the target country
// (name it) or around its continent (find it). No pinch-zoom.

export const W = 600, H = 440;
const NAME_TO_CODE = { 'Kosovo': 'XK', 'Somaliland': 'SO', 'N. Cyprus': 'CY' };
const RING_AREA = 150;     // countries smaller than this (viewBox px²) get a ring marker
const RING_R = 9;
const TAP_SLOP = 20;       // how close (viewBox px) a tap must be to a ring

// Views for "find it": centre [lon, lat] and radius in degrees.
export const CONTINENT_VIEWS = {
  'Africa': { center: [18, 2], radius: 40 },
  'Asia': { center: [92, 28], radius: 46 },
  'Europe': { center: [15, 52], radius: 21 },
  'North America': { center: [-92, 34], radius: 40 },
  'South America': { center: [-60, -20], radius: 34 },
  'Oceania': { center: [158, -14], radius: 40 },
};

/** Continent view, widened if needed so the whole target country is inside it. */
export function continentView(continent, code) {
  const v = CONTINENT_VIEWS[continent];
  const inf = M.info.get(code);
  const d = d3.geoDistance(v.center, inf.center) * 180 / Math.PI + Math.min(inf.radius, 15) + 2;
  return { center: v.center, radius: Math.min(75, Math.max(v.radius, d)) };
}

let M = null;

export async function load(countries) {
  if (M) return M;
  const world = await fetch('data/countries-50m.json').then(r => {
    if (!r.ok) throw new Error('map data ' + r.status);
    return r.json();
  });
  const obj = world.objects.countries;
  const byNum = new Map(countries.filter(c => c.ccn3).map(c => [c.ccn3, c.code]));
  const features = topojson.feature(world, obj).features;
  for (const f of features) f.code = byNum.get(f.id) || NAME_TO_CODE[f.properties.name] || null;

  const info = new Map();
  for (const c of countries) {
    const fs = features.filter(f => f.code === c.code);
    let center = [c.latlng[1], c.latlng[0]];
    let radius = 0.3;
    const polys = [];
    for (const f of fs) {
      const g = f.geometry;
      if (!g) continue;
      const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const p of list) polys.push({ type: 'Polygon', coordinates: p });
    }
    if (polys.length) {
      let main = polys[0], best = -1;
      for (const p of polys) {
        const a = d3.geoArea(p);
        if (a > best) { best = a; main = p; }
      }
      center = d3.geoCentroid(main);
      // Extent: every part within 30° of the main landmass (skips far-off overseas territories).
      let maxD = 0;
      for (const p of polys) {
        const ring = p.coordinates[0];
        if (d3.geoDistance(center, d3.geoCentroid(p)) * 180 / Math.PI > 30) continue;
        for (const pt of ring) maxD = Math.max(maxD, d3.geoDistance(center, pt));
      }
      radius = maxD * 180 / Math.PI;
    }
    info.set(c.code, { fs, center, radius });
  }
  M = { features, info, mesh: topojson.mesh(world, obj), graticule: d3.geoGraticule10() };
  return M;
}

/**
 * View for "find it": zoomed in so the target is a fair size, but not centred on it. The view
 * is shifted a random way off the target and widened until it holds at least six other
 * countries from `others`, so neither the middle of the map nor a lone island gives it away.
 */
export function findView(code, others) {
  const inf = M.info.get(code);
  const angle = Math.random() * 2 * Math.PI;
  const shiftFrac = 0.2 + Math.random() * 0.3;
  let radius = Math.min(75, Math.max(7, inf.radius * 3));
  for (;;) {
    // Keep the whole target inside the view however far it is shifted.
    const shift = Math.max(0, Math.min(shiftFrac, 0.85 - inf.radius / radius)) * radius;
    const lat = Math.max(-80, Math.min(80, inf.center[1] + shift * Math.cos(angle)));
    const lon = inf.center[0] + shift * Math.sin(angle) / Math.max(0.2, Math.cos(lat * Math.PI / 180));
    const center = [lon, lat];
    const near = others.filter(o => {
      const i = o !== code && M.info.get(o);
      return i && d3.geoDistance(i.center, center) * 180 / Math.PI < radius * 0.85;
    }).length;
    if (near >= 6 || radius >= 75) return { center, radius };
    radius = Math.min(75, radius * 1.3);
  }
}

/** View showing two countries (the right answer and a wrong pick), or just the first. */
/**
 * A neighbour to steer by for a find-it hint: one of the three nearest countries that is at least
 * easy to spot (not a speck of an island) and inside the view, and which way to look from it, e.g. { code: 'ET', dir: 'north' }.
 */
export function nearHint(code, others, view) {
  const A = M.info.get(code);
  const inView = i => !view || d3.geoDistance(i.center, view.center) * 180 / Math.PI < view.radius * 0.8;
  const near = others
    .map(o => ({ o, i: o !== code && M.info.get(o) }))
    .filter(x => x.i && x.i.radius >= 2.5 && inView(x.i))
    .map(x => ({ ...x, d: d3.geoDistance(A.center, x.i.center) }))
    .sort((a, b) => a.d - b.d).slice(0, 3);
  if (!near.length) return null;
  const B = near[Math.floor(Math.random() * near.length)];
  const lon = ((A.center[0] - B.i.center[0] + 540) % 360) - 180;
  const dx = lon * Math.cos(A.center[1] * Math.PI / 180), dy = A.center[1] - B.i.center[1];
  const ns = dy > 0 ? 'north' : 'south', ew = dx > 0 ? 'east' : 'west';
  const dir = Math.abs(dx) > 2 * Math.abs(dy) ? ew : Math.abs(dy) > 2 * Math.abs(dx) ? ns : ns + '-' + ew;
  return { code: B.o, dir };
}

export function pairView(a, b) {
  const A = M.info.get(a), B = b && M.info.get(b);
  if (!B) return countryView(a);
  const center = d3.geoInterpolate(A.center, B.center)(0.5);
  const half = d3.geoDistance(A.center, B.center) * 90 / Math.PI;
  return { center, radius: Math.min(75, Math.max(9, half + Math.max(A.radius, B.radius) + 3)) };
}

/** View centred on one country, showing its neighbours. */
export function countryView(code) {
  const inf = M.info.get(code);
  return { center: inf.center, radius: Math.min(60, Math.max(9, inf.radius * 1.6 + 5)) };
}

/**
 * Draw the map into an <svg>.
 * opts: { center, radius, height (viewBox, default 440), marks: {code: 'hl'|'ok'|'bad'}, ringCodes: [codes eligible for rings], pin: [x, y] }
 */
export function render(svg, opts) {
  const marks = opts.marks || {};
  const hgt = opts.height || H;
  const proj = d3.geoOrthographic()
    .rotate([-opts.center[0], -opts.center[1]])
    .clipAngle(90)
    .precision(0.3)
    .fitExtent([[8, 8], [W - 8, hgt - 8]], d3.geoCircle().center(opts.center).radius(opts.radius)());
  const path = d3.geoPath(proj);

  let h = `<rect class="sea" width="${W}" height="${hgt}"/>`;
  h += `<path class="grat" d="${path(M.graticule) || ''}"/>`;
  for (const f of M.features) {
    const d = path(f);
    if (d) h += `<path class="land ${(f.code && marks[f.code]) || ''}" d="${d}"/>`;
  }
  h += `<path class="border" d="${path(M.mesh) || ''}"/>`;
  for (const code of Object.keys(marks)) {
    for (const f of (M.info.get(code) || { fs: [] }).fs) {
      const d = path(f);
      if (d) h += `<path class="outline ${marks[code]}" d="${d}"/>`;
    }
  }

  // Rings for countries too small to see or tap.
  const rings = [];
  const ringSet = new Set([...(opts.ringCodes || []), ...Object.keys(marks)]);
  for (const code of ringSet) {
    const inf = M.info.get(code);
    if (!inf) continue;
    const area = inf.fs.reduce((s, f) => s + (path(f) ? path.area(f) : 0), 0);
    if (inf.fs.length && area > RING_AREA) continue;
    if (d3.geoDistance(inf.center, opts.center) > Math.PI / 2 * 0.95) continue;
    const p = proj(inf.center);
    if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > hgt) continue;
    rings.push({ code, x: p[0], y: p[1] });
    h += `<circle class="ring ${marks[code] || ''}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${RING_R}"/>`;
  }
  h += '<g class="pin"></g>';

  svg.setAttribute('viewBox', `0 0 ${W} ${hgt}`);
  svg.innerHTML = h;
  svg.__map = { proj, rings, center: opts.center };
  if (opts.pin) setPin(svg, opts.pin);
}

/** Which country is at a click/tap? Returns { code|null, xy }. */
export function hitTest(svg, clientX, clientY) {
  const pt = svg.createSVGPoint();
  pt.x = clientX; pt.y = clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  const xy = [p.x, p.y];
  const { proj, rings, center } = svg.__map;

  let best = null, bd = TAP_SLOP;
  for (const r of rings) {
    const d = Math.hypot(r.x - p.x, r.y - p.y);
    if (d < bd) { bd = d; best = r.code; }
  }
  if (best) return { code: best, xy };

  const ll = proj.invert(xy);
  if (!ll || d3.geoDistance(ll, center) > Math.PI / 2) return { code: null, xy };
  for (const f of M.features) {
    if (f.code && d3.geoContains(f, ll)) return { code: f.code, xy };
  }
  return { code: null, xy };
}

export function setPin(svg, [x, y]) {
  const g = svg.querySelector('g.pin');
  if (!g) return;
  g.innerHTML = `<path d="M${x},${y} l-8,-19 a9,9 0 1 1 16,0 z"/><circle cx="${x}" cy="${y - 22}" r="3"/>`;
}
