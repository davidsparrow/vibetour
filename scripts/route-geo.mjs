// Writes the real road geometry of a Journey Pack's route into its manifest
// (`geo.route`), for worlds that drive real roads (the Map Drive, the street
// photo drive). The route is fetched once from the public OSRM router through
// the pack's waypoints, which need `lon` and `lat`, then simplified to about
// six metres so a manifest stays small.
//
//   node scripts/route-geo.mjs california-coast
//   node scripts/route-geo.mjs tokyo-night --geocode   # look up waypoints that have no lon/lat first (Nominatim)
//
// This is a build-time tool: nothing in the extension or the display calls OSRM or Nominatim.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const id = process.argv[2];
if (!id) {
  console.error('usage: node scripts/route-geo.mjs <pack-id>');
  process.exit(2);
}
const file = join(root, 'packs', id, 'manifest.json');
const pack = JSON.parse(await readFile(file, 'utf8'));
if (pack.type === 'fantasy') {
  console.error(`${id}: a fantasy journey has no real road`);
  process.exit(1);
}

if (process.argv.includes('--geocode')) {
  // Nominatim (OpenStreetMap): one request a second, a descriptive user agent, and the result is stored in the manifest so it runs once.
  for (const w of pack.route.waypoints) {
    if (typeof w.lon === 'number' && typeof w.lat === 'number') continue;
    // The region first (it disambiguates small places), then the country alone when the region name isn't one Nominatim knows.
    let hit;
    let q = '';
    for (const query of [`${w.name}, ${pack.region}, ${pack.country}`, `${w.name}, ${pack.country}`]) {
      q = query;
      const u = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: 'json', limit: '1' })}`;
      const r = await fetch(u, { headers: { 'user-agent': 'vibetour-route-geo/0.1 (journey pack build tool)', accept: 'application/json' } });
      if (!r.ok) throw new Error(`Nominatim ${r.status} for ${q}`);
      hit = (await r.json())[0];
      await new Promise((res) => setTimeout(res, 1100));
      if (hit) break;
    }
    if (!hit) {
      console.warn(`  no match for "${q}"; add lon/lat by hand`);
    } else {
      w.lon = Number(Number(hit.lon).toFixed(5));
      w.lat = Number(Number(hit.lat).toFixed(5));
      console.log(`  ${w.name} → ${w.lat}, ${w.lon}  (${hit.display_name.slice(0, 70)})`);
    }
  }
}
const wps = pack.route.waypoints.filter((w) => typeof w.lon === 'number' && typeof w.lat === 'number');
if (wps.length < 2) {
  console.error(`${id}: at least two waypoints need lon and lat`);
  process.exit(1);
}
const coords = wps.map((w) => `${w.lon},${w.lat}`).join(';');
const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
const res = await fetch(url, { headers: { 'user-agent': 'vibetour-route-geo/0.1' } });
if (!res.ok) throw new Error(`OSRM ${res.status}`);
const data = await res.json();
if (data.code !== 'Ok') throw new Error(`OSRM: ${data.code} ${data.message ?? ''}`);
const route = data.routes[0];
const points = route.geometry.coordinates;

// Douglas-Peucker in a locally scaled plane; tolerance about six metres.
const midLat = points.reduce((s, p) => s + p[1], 0) / points.length;
const cos = Math.cos((midLat * Math.PI) / 180);
const eps = 6 / 111320;
function simplify(pts) {
  if (pts.length < 3) return pts;
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  let dmax = 0;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    let d;
    if (x1 === x2 && y1 === y2) d = Math.hypot(x0 - x1, y0 - y1);
    else {
      const t = Math.max(0, Math.min(1, ((x0 - x1) * (x2 - x1) + (y0 - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
      d = Math.hypot(x0 - (x1 + t * (x2 - x1)), y0 - (y1 + t * (y2 - y1)));
    }
    if (d > dmax) {
      dmax = d;
      idx = i;
    }
  }
  if (dmax > eps) return [...simplify(pts.slice(0, idx + 1)).slice(0, -1), ...simplify(pts.slice(idx))];
  return [pts[0], pts[pts.length - 1]];
}
const scaled = points.map(([x, y]) => [x * cos, y]);
const simple = simplify(scaled).map(([x, y]) => [Number((x / cos).toFixed(5)), Number(y.toFixed(5))]);

pack.geo = {
  ...(pack.geo ?? {}),
  route: simple,
  distanceM: Math.round(route.distance),
  source: 'OSRM public router over OpenStreetMap data (ODbL)',
  fetchedAt: new Date().toISOString().slice(0, 10),
};
await writeFile(file, JSON.stringify(pack, null, 2) + '\n');
console.log(`${id}: ${points.length} → ${simple.length} points, ${Math.round(route.distance / 1000)} km`);
