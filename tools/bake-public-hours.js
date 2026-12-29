#!/usr/bin/env node
/* bake-public-hours.js — turn the OpenStreetMap hours public restrooms and rest areas already
 * carry (as raw text) into the hours the app can compute "Open now" from.
 *
 *   node tools/bake-public-hours.js            dry run: counts + samples
 *   node tools/bake-public-hours.js --write    write the files
 *
 * The raw text (metroInfo.hoursRaw, or meta.opening_hours on rest areas) was only ever printed on
 * the card, so a park restroom tagged "Mo-Su 06:00-22:00" still counted as hours-unknown in Open
 * now, the list and Bathroom Now. Baking uses osm-week.js: full weeks only, no seasonal values,
 * no sunrise/sunset. Records that already have hours are never touched.
 *
 * Files are edited one record line at a time, so the diff shows exactly the records that changed.
 * build-public-toilets.js applies the same step on every rebuild.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { bakeWeek } = require('../osm-week.js');

const ROOT = path.join(__dirname, '..');
const WRITE = process.argv.includes('--write');
const FILES = fs.readdirSync(ROOT).filter(f =>
  /^(public-.*|ny-public|nyc-public|bos-public|restarea)-locations\.js$/.test(f));

let total = 0, baked = 0, rawSeen = 0;
const samples = [];
for(const f of FILES){
  const file = path.join(ROOT, f);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let changed = 0;
  for(let i = 0; i < lines.length; i++){
    const line = lines[i];
    if(!line.startsWith('{')) continue;
    const comma = line.endsWith(',');
    let rec;
    try{ rec = JSON.parse(comma ? line.slice(0, -1) : line); }catch{ continue; }
    total++;
    if((rec.hrs && String(rec.hrs).trim()) || rec.hours) continue;
    const raw = (rec.metroInfo && rec.metroInfo.hoursRaw) || (rec.meta && rec.meta.opening_hours) || '';
    if(!raw) continue;
    rawSeen++;
    const w = bakeWeek(raw, Number(rec.lat), Number(rec.lng));
    if(!w) continue;
    rec.hrs = w.hrs;
    if(w.hours) rec.hours = w.hours;
    rec.meta = { ...(rec.meta || {}), hrsSrc: 'osm' };
    lines[i] = JSON.stringify(rec) + (comma ? ',' : '');
    changed++; baked++;
    if(samples.length < 15 && (samples.length < 5 || w.hours)) samples.push(`${f}: "${raw}" -> ${w.hours ? JSON.stringify(w.hours) : w.hrs}`);
  }
  if(changed){
    console.log(`${f}: ${changed} baked`);
    if(WRITE) fs.writeFileSync(file, lines.join('\n'));
  }
}
console.log(`\nrecords: ${total}  with raw hours and no baked hours: ${rawSeen}  baked: ${baked}`);
samples.forEach(s => console.log('  ' + s));
if(!WRITE) console.log('\nDRY RUN — nothing written. Add --write.');
