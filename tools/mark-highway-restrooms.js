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
    // One area at a time, so each restroom is tied to the area it is in and that area's size is
    // known: a mis-tagged polygon the size of a city must not flag every restroom inside it.
    'foreach .s->.a(.a out ids bb;.a map_to_area->.x;nwr["amenity"="toilets"](area.x);out ids;);');
  process.exit(0);
}
if(cmd !== 'mark' || !jsonPath){ console.error('usage: mark-highway-restrooms.js query | mark <overpass.json> [--write]'); process.exit(1); }

/* The answer is a sequence: an area (with "bounds"), then the restrooms inside it, then the next
 * area. Areas wider than MAX_AREA_KM across are skipped — a real service plaza or rest area is a
 * few hundred metres; anything bigger is a mapping mistake (or a whole park tagged rest_area). */
const MAX_AREA_KM = 2;
const ids = new Set();
const big = [];
let cur = null;
for(const e of (JSON.parse(fs.readFileSync(jsonPath, 'utf8')).elements || [])){
  if(e.bounds){
    const b = e.bounds, k = Math.cos((b.minlat + b.maxlat) / 2 * Math.PI / 180);
    const km = Math.hypot((b.maxlat - b.minlat) * 111.32, (b.maxlon - b.minlon) * 111.32 * k);
    cur = { id: `${e.type}/${e.id}`, km, ok: km <= MAX_AREA_KM, n: 0 };
    if(!cur.ok) big.push(cur);
    continue;
  }
  if(!cur) continue;
  cur.n++;
  if(cur.ok) ids.add(`${e.type}/${e.id}`);
}
console.log(`OSM restrooms inside highway service/rest areas: ${ids.size}`);
big.filter(a => a.n).sort((a, b) => b.n - a.n).slice(0, 10)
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
