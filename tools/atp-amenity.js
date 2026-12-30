#!/usr/bin/env node
/* atp-amenity.js — mark an amenity that the chain's OWN store data says a store has.
 *
 *   node tools/atp-amenity.js <spider.geojson> <chain-locations.js> <atpTag> <ourKey> [--write]
 *   e.g. node tools/atp-amenity.js atp/loves_us.geojson loves-locations.js shower shower --write
 *
 * All the Places copies each chain's store-locator flags into OSM-style tags (Love's
 * "privateshowers" -> shower=yes). This sets loc.osm[ourKey] = 1 on the matching pin, which the
 * app already shows as a verified badge and uses in filters.
 *
 * Only "yes" is ever written: a missing flag is not a "no". Matching follows match-hours.js —
 * within 120 m, and skipped when two locator stores are about equally close. Nothing already set
 * is changed. Default is a dry run.
 */
const fs = require('fs');
const [, , geoFile, locFile, atpTag, ourKey, ...flags] = process.argv;
if(!geoFile || !locFile || !atpTag || !ourKey){
  console.error('usage: node tools/atp-amenity.js <spider.geojson> <chain-locations.js> <atpTag> <ourKey> [--write]');
  process.exit(1);
}
const WRITE = flags.includes('--write');
const RADIUS = 120;

const raw = fs.readFileSync(locFile, 'utf8');
const start = raw.indexOf('['), end = raw.lastIndexOf(']');
const header = raw.slice(0, start), footer = raw.slice(end + 1);
const locs = JSON.parse(raw.slice(start, end + 1));

const text = fs.readFileSync(geoFile, 'utf8');
let feats;
try{ const j = JSON.parse(text); feats = j.features || []; }
catch{ feats = text.split('\n').filter(Boolean).map(l => JSON.parse(l)); }

const pts = [];
for(const f of feats){
  const c = f.geometry && f.geometry.coordinates;
  if(!Array.isArray(c)) continue;
  const yes = String(((f.properties || {})[atpTag]) || '').toLowerCase() === 'yes';
  pts.push({ la: Number(c[1]), ln: Number(c[0]), yes });
}
const rad = d => d * Math.PI / 180;
const metres = (a, b, c, d) => {
  const x = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
};
const CELL = 0.02, grid = new Map();
for(const p of pts){
  if(!isFinite(p.la) || !isFinite(p.ln)) continue;
  const k = Math.round(p.la / CELL) + ':' + Math.round(p.ln / CELL);
  if(!grid.has(k)) grid.set(k, []);
  grid.get(k).push(p);
}

let set = 0, already = 0, sourceNo = 0, ambiguous = 0, none = 0;
const sample = [];
for(const loc of locs){
  const la = Number(loc.lat), ln = Number(loc.lng);
  const gy = Math.round(la / CELL), gx = Math.round(ln / CELL);
  const near = [];
  for(let dy = -1; dy <= 1; dy++) for(let dx = -1; dx <= 1; dx++){
    for(const p of grid.get((gy + dy) + ':' + (gx + dx)) || []){
      const d = metres(la, ln, p.la, p.ln);
      if(d <= RADIUS) near.push({ ...p, d });
    }
  }
  near.sort((a, b) => a.d - b.d);
  if(!near.length){ none++; continue; }
  if(near.length > 1 && near[1].d - near[0].d < 40){ ambiguous++; continue; }
  if(!near[0].yes){ sourceNo++; continue; }
  if(loc.osm && loc.osm[ourKey]){ already++; continue; }
  loc.osm = { ...(loc.osm || {}), [ourKey]: 1 };
  set++;
  if(sample.length < 10) sample.push(loc.addr || loc.n || loc.id);
}

console.log(`${locFile}: ${locs.length} pins, ${pts.length} locator stores (${pts.filter(p => p.yes).length} with ${atpTag}=yes)`);
console.log(`  SET ${ourKey}        : ${set}`);
console.log(`  already set        : ${already}`);
console.log(`  matched, not listed: ${sourceNo}`);
console.log(`  ambiguous (skipped): ${ambiguous}`);
console.log(`  no match in range  : ${none}`);
if(sample.length) console.log('  sample: ' + sample.join(' | '));
if(!WRITE){ console.log('DRY RUN — nothing written.'); process.exit(0); }
// In the repo's own format, or the file check fails and the diff touches every line.
const LF = require('./location-files.js'), file = LF.load(locFile);
fs.writeFileSync(locFile, LF.serialize({ ...file, records: locs }));
console.log('written.');
