#!/usr/bin/env node
/**
 * atp-new-chain.js — build a NEW chain's *-locations.js from an All the Places spider, and report
 * how complete each field is so a chain is only added when it carries what the app needs.
 *
 *   node tools/atp-new-chain.js <spider.geojson> <hours.json from atp-to-hours.js> <chainKey> <varName> [out.js]
 *
 * Without out.js it only reports. Records keep the app's existing shape (n, lat, lng, addr, id,
 * chain, hrs or hours, phone, state, meta). Nothing is invented: a field the locator lacks stays
 * out, and hours that atp-to-hours.js could not convert stay unknown.
 */
const fs = require('fs');
const { QUARANTINE, supplierWarning } = require('./supplier-warnings.js');
const [, , geoFile, hoursFile, chainKey, varName, outFile] = process.argv;
if (!geoFile || !hoursFile || !chainKey || !varName) {
  console.error('usage: atp-new-chain.js <spider.geojson> <hours.json> <chainKey> <varName> [out.js]');
  process.exit(1);
}

const raw = fs.readFileSync(geoFile, 'utf8');
let feats;
try { const j = JSON.parse(raw); feats = j.features || (Array.isArray(j) ? j : []); }
catch { feats = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)); }

// atp-to-hours.js already dropped fuel/carwash twins and converted hours; key its output by ref + position.
const hrsList = JSON.parse(fs.readFileSync(hoursFile, 'utf8'));
const key = (ref, lat, lng) => `${ref}|${Number(lat).toFixed(5)}|${Number(lng).toFixed(5)}`;
const hrsBy = new Map(hrsList.map(h => [key(h.id, h.lat, h.lng), h]));

// Some locators shout ("739 N. LAKE STREET, MUNDELEIN"); title-case only text that is ALL caps.
const tidy = t => (t && t === t.toUpperCase() && /[A-Z]{2}/.test(t))
  ? t.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Us|Sr|Hwy)\b/g, m => m.length === 2 ? m.toUpperCase() : m)
  : t;
// Title-casing turns "IL-120" into "Il-120": put state and US route prefixes back in capitals.
const routeCaps = t => t && t.replace(/\b(Pa|Il|Ny|Oh|In|Ky|Tn|Fl|Us|Sr|Nj|Md|Va|Wv|Mi|Wi|Mo|Ia)-(\d)/g, (m, a, b) => a.toUpperCase() + '-' + b);
const today = new Date().toISOString().slice(0, 10);
const STATE = /^[A-Z]{2}$/;
const out = [], seen = new Set();
const stats = { features: feats.length, usable: 0, addr: 0, city: 0, state: 0, zip: 0, phone: 0, hours: 0, h24: 0, perDay: 0,
  outsideUS: 0, dupes: 0, closed: 0, quarantined: 0 };

for (const f of feats) {
  const p = f.properties || {};
  const c = (f.geometry || {}).coordinates;
  if (!Array.isArray(c)) continue;
  const lng = Number(c[0]), lat = Number(c[1]);
  if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) continue;
  const h = hrsBy.get(key(p.ref || f.id || '', lat, lng));
  if (!h) continue;                                   // a fuel/carwash twin atp-to-hours dropped
  const warned = supplierWarning(p) || QUARANTINE[`${chainKey}-${String(p.ref || '').replace(/[^A-Za-z0-9_-]/g, '')}`];
  if (warned) { stats.quarantined++; console.log(`  quarantined: ${p.ref || ''} "${warned}" ${p['addr:street_address'] || p.name || ''}`); continue; }
  const country = p['addr:country'] || p.country || '';
  if (country && country !== 'US') { stats.outsideUS++; continue; }
  if (/permanently closed|closed permanently/i.test(String(p.name || '') + String(p.disused || ''))) { stats.closed++; continue; }
  const dk = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (seen.has(dk)) { stats.dupes++; continue; }
  seen.add(dk);

  const street = routeCaps(tidy(p['addr:street_address'] || [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')));
  const city = tidy(p['addr:city'] || '');
  const state = String(p['addr:state'] || '').toUpperCase();
  const zip = String(p['addr:postcode'] || '').slice(0, 5);
  const addrFull = p['addr:full'] || '';
  const tail = [city, [STATE.test(state) ? state : '', zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const addr = street ? [street, tail].filter(Boolean).join(', ') : addrFull;

  const rec = {
    n: street && city ? `${routeCaps(tidy(String(p['addr:street'] || street))).replace(/^\d+\s+/, '')}, ${city}` : (p.branch || p.name || ''),
    lat: lat.toFixed(6), lng: lng.toFixed(6),  // ATP gives full precision; trailing zeros only where it does
    addr, id: `${chainKey}-${String(p.ref || f.id || dk).replace(/[^A-Za-z0-9_-]/g, '').replace(new RegExp('^' + chainKey + '-', 'i'), '')}`, chain: chainKey,
  };
  if (h.days) { rec.hours = h.days; stats.perDay++; stats.hours++; }
  else if (h.hours) { rec.hrs = h.hours; stats.hours++; if (h.hours === '24') stats.h24++; }
  if (p.phone) { rec.phone = String(p.phone).split(';')[0].trim(); stats.phone++; }
  if (STATE.test(state)) { rec.state = state; stats.state++; }
  rec.meta = { city, state: STATE.test(state) ? state : '', zip, storeNumber: String(p.ref || ''),
    dataSource: 'alltheplaces (chain store locator)', locatorDate: today };   // the day the store finder listed it, not a restroom check
  if (street) stats.addr++;
  if (city) stats.city++;
  if (zip) stats.zip++;
  stats.usable++;
  out.push(rec);
}

const pct = n => stats.usable ? `${Math.round(100 * n / stats.usable)}%` : '-';
console.log(`${chainKey}: ${stats.features} features -> ${stats.usable} stores` +
  `  (dropped: ${stats.dupes} duplicate pins, ${stats.outsideUS} outside US, ${stats.closed} closed, ${stats.quarantined} quarantined)`);
console.log(`  street ${pct(stats.addr)}  city ${pct(stats.city)}  state ${pct(stats.state)}  zip ${pct(stats.zip)}` +
  `  phone ${pct(stats.phone)}  hours ${pct(stats.hours)} (24/7 ${stats.h24}, per-day ${stats.perDay})`);
const byState = {};
out.forEach(r => { byState[r.state || '??'] = (byState[r.state || '??'] || 0) + 1; });
console.log('  states: ' + Object.entries(byState).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(', '));
out.filter((_, i) => i % Math.max(1, Math.floor(out.length / 5)) === 0).slice(0, 5)
  .forEach(r => console.log('    ' + JSON.stringify(r).slice(0, 230)));

if (outFile) {
  fs.writeFileSync(outFile, `window.${varName} = [\n` + out.map(r => '  ' + JSON.stringify(r)).join(',\n') + '\n];\n');
  console.log(`wrote ${outFile} (${out.length})`);
}
