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
    '.s map_to_area->.sa;nwr["amenity"="toilets"](area.sa);out ids;');
  process.exit(0);
}
if(cmd !== 'mark' || !jsonPath){ console.error('usage: mark-highway-restrooms.js query | mark <overpass.json> [--write]'); process.exit(1); }

const ids = new Set((JSON.parse(fs.readFileSync(jsonPath, 'utf8')).elements || []).map(e => `${e.type}/${e.id}`));
console.log(`OSM restrooms inside highway service/rest areas: ${ids.size}`);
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
  if(WRITE && n) fs.writeFileSync(p, lines.join('\n'));
}
console.log(`flagged ${total}${WRITE ? ' (written)' : ' (dry run)'}`);
