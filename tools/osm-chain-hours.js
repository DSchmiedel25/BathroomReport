#!/usr/bin/env node
/* osm-chain-hours.js — fill MISSING store hours for a chain from OpenStreetMap opening_hours.
 *
 *   node tools/osm-chain-hours.js query <chainKey>                print the Overpass query
 *   node tools/osm-chain-hours.js fill <chainKey> <overpass.json> [--write]
 *
 * Only records with no hrs and no per-day hours are touched; hours from the chain's own locator
 * are never overwritten. A store is matched to the one OSM convenience store / fuel station of
 * that brand within MATCH_M metres; if two candidates are about equally close it is skipped.
 * Values go through osm-week.js (the same baking as public restrooms); anything it can't express
 * as a full week, plus sunrise/sunset and seasonal values (not credible for a store), stays
 * unknown. Filled records get meta.hrsSrc "osm" so they can be audited or rolled back.
 * Records are edited one line at a time so the diff shows exactly what changed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { bakeWeek } = require('../osm-week.js');

const CHAINS = {
  thorntons: { file: 'thorntons-locations.js', re: "^Thorntons" },
  hucks:     { file: 'hucks-locations.js',     re: "^Huck'?s" },
  kwikfill:  { file: 'kwikfill-locations.js',  re: "^(Kwik Fill|Red Apple)" },
  speedway:  { file: 'speedway-locations.js',  re: "^Speedway$" },
};
const MATCH_M = 120;

const [, , cmd, key, jsonPath] = process.argv;
const WRITE = process.argv.includes('--write');
const chain = CHAINS[key];
if (!chain || !['query', 'fill'].includes(cmd)) {
  console.error('usage: osm-chain-hours.js query|fill <' + Object.keys(CHAINS).join('|') + '> [overpass.json] [--write]');
  process.exit(1);
}

if (cmd === 'query') {
  const r = chain.re;
  console.log(`[out:json][timeout:180];area["ISO3166-1"="US"][admin_level=2]->.us;(` +
    `nwr["shop"="convenience"]["brand"~"${r}",i](area.us);nwr["shop"="convenience"]["name"~"${r}",i](area.us);` +
    `nwr["amenity"="fuel"]["brand"~"${r}",i](area.us);nwr["amenity"="fuel"]["name"~"${r}",i](area.us););out center tags;`);
  process.exit(0);
}

const osm = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).elements || [];
const pts = [];
for (const e of osm) {
  const t = e.tags || {};
  const lat = e.lat ?? (e.center && e.center.lat), lng = e.lon ?? (e.center && e.center.lon);
  if (lat == null || lng == null) continue;
  pts.push({ lat, lng, oh: t.opening_hours || '', shop: t.shop === 'convenience' });
}
const withHours = pts.filter(p => p.oh);
console.log(`${key}: OSM features ${pts.length}, with opening_hours ${withHours.length}`);

function meters(a, b, c, d) {
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(c - a), dLng = toR(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a)) * Math.cos(toR(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

const file = path.join(__dirname, '..', chain.file);
const lines = fs.readFileSync(file, 'utf8').split('\n');
let missing = 0, filled = 0, noMatch = 0, ambiguous = 0, unparsed = 0, noTag = 0;
const samples = [], unparsedSamples = [];
for (let i = 0; i < lines.length; i++) {
  const lead = lines[i].match(/^\s*/)[0], body = lines[i].trim();
  if (!body.startsWith('{')) continue;
  const comma = body.endsWith(',');
  let rec;
  try { rec = JSON.parse(comma ? body.slice(0, -1) : body); } catch { continue; }
  if ((rec.hrs && String(rec.hrs).trim()) || rec.hours) continue;
  missing++;
  const lat = Number(rec.lat), lng = Number(rec.lng);
  // Nearest brand feature of any kind first: a store whose OSM twin lacks hours is "no tag", not
  // a reason to borrow hours from a different store nearby.
  const near = pts.map(p => ({ p, d: meters(lat, lng, p.lat, p.lng) })).filter(x => x.d <= MATCH_M)
    .sort((a, b) => a.d - b.d);
  if (!near.length) { noMatch++; continue; }
  // Fuel canopy + shop of the same store are separate OSM features; prefer the shop, and only call
  // it ambiguous when two candidates disagree on hours at nearly the same distance.
  const best = near.find(x => x.p.shop && x.p.oh) || near.find(x => x.p.oh);
  if (!best) { noTag++; continue; }
  const rival = near.find(x => x !== best && x.p.oh && x.p.oh !== best.p.oh && x.d < best.d * 1.5 + 15);
  if (rival) { ambiguous++; continue; }
  // Two common spellings osm-week.js leaves unknown: "Mo-Su 00:00-00:00" is OSM's 24-hour day, and
  // a leading "PH," only says holidays follow the same hours.
  const oh = best.p.oh.trim().replace(/^PH\s*,\s*/i, '').replace(/^(Mo-Su),PH\b/i, '$1').replace(/^Mo-Su 00:00-(00:00|24:00)$/, '24/7');
  const w = bakeWeek(oh, lat, lng);
  const vals = w ? (w.hours ? Object.values(w.hours) : [w.hrs]) : [];
  if (!w || vals.some(v => v === 'solar' || v === 'season')) {
    unparsed++; if (unparsedSamples.length < 6) unparsedSamples.push(best.p.oh); continue;
  }
  rec.hrs = w.hrs;
  if (w.hours) rec.hours = w.hours;
  rec.meta = { ...(rec.meta || {}), hrsSrc: 'osm', opening_hours: best.p.oh };
  lines[i] = lead + JSON.stringify(rec) + (comma ? ',' : '');
  filled++;
  if (samples.length < 8) samples.push(`${rec.addr}: "${best.p.oh}" -> ${w.hours ? JSON.stringify(w.hours) : w.hrs}`);
}
console.log(`  stores without hours ${missing}: filled ${filled}, no OSM match ${noMatch}, OSM has no hours ${noTag}, ` +
  `ambiguous ${ambiguous}, not expressible ${unparsed}`);
samples.forEach(s => console.log('    ' + s));
if (unparsedSamples.length) console.log('  left unknown, e.g.: ' + unparsedSamples.map(s => JSON.stringify(s)).join('  '));
if (WRITE && filled) { fs.writeFileSync(file, lines.join('\n')); console.log(`  wrote ${chain.file}`); }
else if (!WRITE) console.log('  dry run');
