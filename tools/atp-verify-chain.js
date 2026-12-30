#!/usr/bin/env node
/* atp-verify-chain.js — check a chain's pins against the chain's own store list (All the Places).
 *
 *   node tools/atp-verify-chain.js <spider.geojson> <ourfile.js> [--write]
 *
 * A pin with no official store within MATCH_M is flagged meta.notOnChainList (with the date):
 * it may have closed, changed brands, or been mislabeled where it came from (often
 * OpenStreetMap). It is never deleted here — the app shows a note and ranks it last. A pin that
 * matches again later has the flag removed. Also reports official stores we have no pin for.
 * Refuses to write if the official list looks broken (fewer than half as many stores as pins).
 */
'use strict';
const fs = require('fs');
const [, , geoFile, ourFile] = process.argv;
const WRITE = process.argv.includes('--write');
const MATCH_M = 200;
if(!geoFile || !ourFile){ console.error('usage: atp-verify-chain.js <spider.geojson> <ourfile.js> [--write]'); process.exit(1); }

const raw = fs.readFileSync(geoFile, 'utf8');
let feats;
try{ const j = JSON.parse(raw); feats = j.features || []; }
catch{ feats = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)); }
const off = feats.map(f => {
  const c = (f.geometry || {}).coordinates || [], p = f.properties || {};
  return { lat: +c[1], lng: +c[0], ref: String(p.ref || ''), state: p['addr:state'] || '', addr: p['addr:street_address'] || [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' '), city: p['addr:city'] || '' };
}).filter(o => isFinite(o.lat) && isFinite(o.lng) && !(o.lat === 0 && o.lng === 0));

const m = (a, b, c, d) => { const R = 6371000, t = x => x * Math.PI / 180;
  const s = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };
const CELL = 0.02, grid = new Map();
off.forEach(o => { const k = Math.floor(o.lat / CELL) + ',' + Math.floor(o.lng / CELL); if(!grid.has(k)) grid.set(k, []); grid.get(k).push(o); });
const nearest = (lat, lng) => {
  let best = null; const a = Math.floor(lat / CELL), b = Math.floor(lng / CELL);
  for(let i = -1; i <= 1; i++) for(let j = -1; j <= 1; j++) for(const o of grid.get((a + i) + ',' + (b + j)) || []){
    const d = m(lat, lng, o.lat, o.lng); if(!best || d < best.d) best = { o, d };
  }
  return best;
};

if(!off.length){ console.error('The official list is empty — nothing to compare against.'); process.exit(1); }
/* Street-address key: house number + first street word, abbreviations folded ("Rd"/"Road"). */
const ABBR = { street:'st', avenue:'ave', road:'rd', drive:'dr', boulevard:'blvd', highway:'hwy', lane:'ln', parkway:'pkwy',
  north:'n', south:'s', east:'e', west:'w', route:'rt', rte:'rt', state:'st', us:'us', expressway:'expy', court:'ct', place:'pl' };
const addrKey = (a) => {
  const t = String(a || '').toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map(w => ABBR[w] || w);
  const i = t.findIndex(w => /^\d+[a-z]?$/.test(w)); if(i < 0) return '';
  const rest = t.slice(i + 1).filter(w => !['n','s','e','w','ne','nw','se','sw'].includes(w));
  return rest.length ? t[i] + ' ' + rest[0] : '';
};
const ADDR_M = 2000;
/* Street name alone (no house number): the same store often carries a slightly different number
 * on the chain's list than on our pin (Pilot, 4607 vs 4610 S Harding St, 213 m apart). Same
 * street within STREET_M counts as the same store. */
const STREET_M = 500;
const streetKey = (a) => {
  const t = String(a || '').toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map(w => ABBR[w] || w);
  const i = t.findIndex(w => /^\d+[a-z]?$/.test(w));
  const rest = t.slice(i + 1).filter(w => !['n','s','e','w','ne','nw','se','sw','st','ave','rd','dr','blvd','hwy','ln','pkwy','ct','pl'].includes(w));
  return i >= 0 && rest.length ? rest.slice(0, 2).join(' ') : '';
};
const streetMatch = (r, lat, lng) => {
  const k = streetKey(String(r.addr || '').split(',')[0]); if(!k) return null;
  const a = Math.floor(lat / CELL), b = Math.floor(lng / CELL);
  let best = null;
  for(let i = -1; i <= 1; i++) for(let j = -1; j <= 1; j++) for(const o of grid.get((a + i) + ',' + (b + j)) || []){
    if(used.has(o) || streetKey(o.addr) !== k) continue;
    const d = m(lat, lng, o.lat, o.lng); if(d <= STREET_M && (!best || d < best.d)) best = { o, d };
  }
  return best && best.o;
};
const addrMatch = (r, lat, lng) => {
  const k = addrKey(String(r.addr || '').split(',')[0]); if(!k) return null;
  const a = Math.floor(lat / CELL), b = Math.floor(lng / CELL), span = Math.ceil(ADDR_M / 111000 / CELL);
  for(let i = -span; i <= span; i++) for(let j = -span; j <= span; j++) for(const o of grid.get((a + i) + ',' + (b + j)) || [])
    if(!used.has(o) && addrKey(o.addr) === k && m(lat, lng, o.lat, o.lng) <= ADDR_M) return o;
  return null;
};
/* Same store number: still on the list even when the two map spots disagree (Dunkin', Dec 2026: 39
 * real stores flagged because the list had moved them, up to 385 miles). The number alone isn't
 * proof, since other sources number stores their own way, so the state must agree too, and either
 * the street address or a spot within ADDR_M. Such pins are reported: one of the spots is wrong. */
const byRef = new Map(); off.forEach(o => { if(o.ref) byRef.set(o.ref, o); });
const refMatch = (r, lat, lng) => {
  const ref = r.meta && r.meta.store_ref, o = ref && byRef.get(String(ref)); if(!o || used.has(o)) return null;
  if(o.state && r.state && o.state !== r.state) return null;
  const street = String(r.addr || '').split(',')[0], k = addrKey(street), d = m(lat, lng, o.lat, o.lng);
  if(!(k && addrKey(o.addr) === k) && d > ADDR_M) return null;
  if(d > MATCH_M) spotDiffers.push(`${r.addr}: ${Math.round(d)} m apart`);
  return o;
};
const spotDiffers = [];
let addrMatched = 0;
const lines = fs.readFileSync(ourFile, 'utf8').split('\n');
const today = new Date().toISOString().slice(0, 10);
let pins = 0, matched = 0, flagged = 0, cleared = 0;
const used = new Set(), flaggedList = [];
for(let i = 0; i < lines.length; i++){
  const lead = lines[i].match(/^\s*/)[0], body = lines[i].trim();
  if(!body.startsWith('{')) continue;
  const comma = body.endsWith(',');
  let r; try{ r = JSON.parse(comma ? body.slice(0, -1) : body); }catch{ continue; }
  pins++;
  const n = nearest(+r.lat, +r.lng);
  const before = JSON.stringify(r);
  // A pin whose street address matches an official store within ADDR_M is the same store with a
  // loose pin (Circle K, Dec 2026: hundreds 200-400 m off at the identical address).
  const am = refMatch(r, +r.lat, +r.lng) || (n && n.d > MATCH_M ? (addrMatch(r, +r.lat, +r.lng) || streetMatch(r, +r.lat, +r.lng)) : null);
  if(am){ matched++; used.add(am); if(r.meta && r.meta.notOnChainList){ delete r.meta.notOnChainList; cleared++; } addrMatched++; }
  else if(n && n.d <= MATCH_M){
    matched++; used.add(n.o);
    if(r.meta && r.meta.notOnChainList){ delete r.meta.notOnChainList; cleared++; }
  } else {
    r.meta = { ...(r.meta || {}), notOnChainList: today };
    flagged++; flaggedList.push(`${r.addr}${n ? ` (nearest official ${Math.round(n.d)} m: ${n.o.addr}, ${n.o.city})` : ''}`);
  }
  if(JSON.stringify(r) !== before) lines[i] = lead + JSON.stringify(r) + (comma ? ',' : '');
}
const missing = off.filter(o => !used.has(o));
console.log(`official stores ${off.length}; our pins ${pins}: matched ${matched} (${addrMatched} by store number or street address), not on the official list ${flagged}, flags cleared ${cleared}`);
/* By state: a state where most pins are unlisted usually means the official list is missing
 * that region, not that the stores closed. */
const byState = {};
for(const line of lines){ const b = line.trim(); if(!b.startsWith('{')) continue; let r; try{ r = JSON.parse(b.endsWith(',') ? b.slice(0, -1) : b); }catch{ continue; }
  const st = (r.state || (r.meta || {}).state || '?'); const e = byState[st] || (byState[st] = { pins: 0, flagged: 0 }); e.pins++; if(r.meta && r.meta.notOnChainList === today) e.flagged++; }
console.log('  states where over half the pins are unlisted: ' + (Object.entries(byState).filter(([, e]) => e.pins >= 10 && e.flagged / e.pins > 0.5).map(([s, e]) => `${s} ${e.flagged}/${e.pins}`).join(', ') || 'none'));
console.log(`official stores with no pin of ours: ${missing.length}`);
if(spotDiffers.length){ console.log(`same store, map spots over ${MATCH_M} m apart (one is wrong): ${spotDiffers.length}`); spotDiffers.slice(0, 60).forEach(s => console.log('  check spot: ' + s)); }
flaggedList.slice(0, 40).forEach(s => console.log('  not listed: ' + s));
if(flaggedList.length > 40) console.log(`  … and ${flaggedList.length - 40} more`);
missing.slice(0, 15).forEach(o => console.log(`  missing: ${o.addr}, ${o.city}`));
if(WRITE){
  if(off.length < pins / 2){ console.error('Official list looks incomplete — not writing.'); process.exit(1); }
  fs.writeFileSync(ourFile, lines.join('\n')); console.log('wrote ' + ourFile);
}
