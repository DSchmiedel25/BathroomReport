#!/usr/bin/env node
/* mark-highway-restrooms.js — flag public restrooms that sit inside a highway service area or
 * rest area (meta.hwyOnly = true), so Bathroom Now treats them like rest areas: reachable from
 * the highway only, and not offered to someone on the road beside it.
 *
 *   node tools/mark-highway-restrooms.js query                     print the Overpass query
 *   node tools/mark-highway-restrooms.js mark <overpass.json> [--write]
 *
 * The Overpass answer is every amenity=toilets node/way/relation inside a highway=services or
 * highway=rest_area area in the US (OSM ids only). Records are matched by meta.srcId
 * ("node/123"), which the public restroom files already carry. Nothing else is changed, and a
 * flag is never removed here — the area-membership test is the only evidence used.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [, , cmd, jsonPath] = process.argv;
const WRITE = process.argv.includes('--write');

if(cmd === 'query'){
  console.log('[out:json][timeout:900];area["ISO3166-1"="US"][admin_level=2]->.us;' +
    '(way["highway"~"^(services|rest_area)$"](area.us);relation["highway"~"^(services|rest_area)$"](area.us);)->.s;' +
    // Areas with their bounding boxes, then the restrooms inside any of them with a position, so
    // each restroom can be tied to the smallest area around it and that area's size checked: a
    // mis-tagged polygon the size of a city must not flag every restroom inside it. (A per-area
    // foreach was exact but too slow for Overpass across the whole country.)
    '.s out ids bb;.s map_to_area->.sa;nwr["amenity"="toilets"](area.sa);out ids center;');
  process.exit(0);
}
if(cmd !== 'mark' || !jsonPath){ console.error('usage: mark-highway-restrooms.js query | mark <overpass.json> [--write]'); process.exit(1); }

/* Areas come with "bounds"; restrooms with a position (lat/lon, or center for ways). Each
 * restroom is tied to the smallest area box around it; areas wider than MAX_AREA_KM across are
 * not trusted — a real service plaza or rest area is a few hundred metres, anything bigger is a
 * mapping mistake or a whole park tagged rest_area. */
const MAX_AREA_KM = 2;
const ids = new Set();
const areas = [], rooms = [];
for(const e of (JSON.parse(fs.readFileSync(jsonPath, 'utf8')).elements || [])){
  if(e.bounds){
    const b = e.bounds, k = Math.cos((b.minlat + b.maxlat) / 2 * Math.PI / 180);
    areas.push({ id: `${e.type}/${e.id}`, b, km: Math.hypot((b.maxlat - b.minlat) * 111.32, (b.maxlon - b.minlon) * 111.32 * k), n: 0 });
  } else {
    const lat = e.lat ?? (e.center && e.center.lat), lon = e.lon ?? (e.center && e.center.lon);
    if(lat != null) rooms.push({ id: `${e.type}/${e.id}`, lat, lon });
  }
}
const PAD = 0.0005;   // ~50 m, for a restroom drawn on the area's edge
const CELL = 0.1, grid = new Map();
for(const a of areas){
  for(let x = Math.floor(a.b.minlon / CELL); x <= Math.floor(a.b.maxlon / CELL) && x - Math.floor(a.b.minlon / CELL) < 50; x++)
    for(let y = Math.floor(a.b.minlat / CELL); y <= Math.floor(a.b.maxlat / CELL) && y - Math.floor(a.b.minlat / CELL) < 50; y++){
      const k = x + ',' + y; if(!grid.has(k)) grid.set(k, []); grid.get(k).push(a);
    }
}
let unplaced = 0;
for(const r of rooms){
  const cand = (grid.get(Math.floor(r.lon / CELL) + ',' + Math.floor(r.lat / CELL)) || [])
    .filter(a => r.lat >= a.b.minlat - PAD && r.lat <= a.b.maxlat + PAD && r.lon >= a.b.minlon - PAD && r.lon <= a.b.maxlon + PAD)
    .sort((x, y) => x.km - y.km);
  if(!cand.length){ unplaced++; continue; }
  cand[0].n++;
  if(cand[0].km <= MAX_AREA_KM) ids.add(r.id);
}
console.log(`OSM restrooms inside highway service/rest areas: ${ids.size}`);
if(unplaced) console.log(`  ${unplaced} restrooms not inside any area box (skipped)`);
areas.filter(a => a.n && a.km > MAX_AREA_KM).sort((a, b) => b.n - a.n).slice(0, 10)
  .forEach(a => console.log(`  skipped oversized area ${a.id}: ${a.km.toFixed(1)} km across, ${a.n} restrooms inside`));
const files = fs.readdirSync(ROOT).filter(f => /^(public-[a-z]+|ny-public|nyc-public|bos-public)-locations\.js$/.test(f));
let total = 0;
for(const f of files){
  const p = path.join(ROOT, f);
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  let n = 0;
  const examples = [];
  for(let i = 0; i < lines.length; i++){
    const lead = lines[i].match(/^\s*/)[0], body = lines[i].trim();
    if(!body.startsWith('{')) continue;
    const comma = body.endsWith(',');
    let r; try{ r = JSON.parse(comma ? body.slice(0, -1) : body); }catch{ continue; }
    const src = r.meta && r.meta.srcId;
    if(!src || !ids.has(src) || r.meta.hwyOnly) continue;
    r.meta.hwyOnly = true;
    lines[i] = lead + JSON.stringify(r) + (comma ? ',' : '');
    n++;
    if(examples.length < 3) examples.push(`${src} @ ${r.lat},${r.lng}`);
  }
  if(n){ console.log(`  ${f}: ${n} flagged  e.g. ${examples.join('  ')}`); total += n; }
  if(f === 'ny-public-locations.js') console.log(`  check: Thruway New Baltimore plaza node/10312586099 ${ids.has('node/10312586099') ? 'is' : 'is NOT'} inside a service area`);
  if(WRITE && n) fs.writeFileSync(p, lines.join('\n'));
}
console.log(`flagged ${total}${WRITE ? ' (written)' : ' (dry run)'}`);
