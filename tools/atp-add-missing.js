#!/usr/bin/env node
/**
 * atp-add-missing.js — ADD the chain's official stores that have no pin of ours to an existing
 * *-locations.js. Add-only: never edits, moves or removes an existing record, and never reuses an
 * id (ratings, tips and links key on ids forever).
 *
 *   node tools/atp-add-missing.js <spider.geojson> <hours.json from atp-to-hours.js> <ourfile.js> <chainKey> [--write]
 *
 * "No pin of ours" uses the same three tests as atp-verify-chain.js, against EVERY existing pin
 * (flagged ones too): within 200 m; same house number + street within 2 km; same street within
 * 500 m. Anything that passes any test is treated as already on the map.
 *
 * New records copy the file's own conventions, so they look like their neighbours to every tool:
 *   - the label: a constant one ("Dunkin'") when nearly every record shares it, else "Street, City"
 *   - numbers vs strings for lat/lng, whichever the file uses
 *   - fields nearly every record carries with the same value (e.g. Dunkin's metroInfo.access =
 *     "customer", QuikTrip's meta.chain), copied as they are — chain policy, not a guess
 * Records the supplier itself marks as not real ("DO NOT USE THIS STORE"), and the ids listed in
 * tools/supplier-warnings.js, are quarantined: listed in the report, never added.
 *
 * meta.locatorDate is the day the store finder listed the store. It says nothing about the restroom:
 * a restroom check is only ever recorded in access-checks.js, by someone who went.
 * Nothing is invented: hours that atp-to-hours.js could not convert stay unknown; a missing
 * street, city or phone stays missing.
 */
'use strict';
const fs = require('fs');
const { QUARANTINE, supplierWarning } = require('./supplier-warnings.js');
const [, , geoFile, hoursFile, ourFile, chainKey] = process.argv;
const WRITE = process.argv.includes('--write');
// --nofuel: leave out entries the chain lists as fuel only (shop missing or fuel), the gas side of a store we already have.
const NOFUEL = process.argv.includes('--nofuel');
if (!geoFile || !hoursFile || !ourFile || !chainKey) {
  console.error('usage: atp-add-missing.js <spider.geojson> <hours.json> <ourfile.js> <chainKey> [--write]');
  process.exit(1);
}
const RUN = process.env.ATP_RUN || '';
const today = new Date().toISOString().slice(0, 10);

/* ---- official stores -------------------------------------------------- */
const raw = fs.readFileSync(geoFile, 'utf8');
let feats;
try { const j = JSON.parse(raw); feats = j.features || (Array.isArray(j) ? j : []); }
catch { feats = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
const hrsList = JSON.parse(fs.readFileSync(hoursFile, 'utf8'));
const hkey = (ref, lat, lng) => `${ref}|${Number(lat).toFixed(5)}|${Number(lng).toFixed(5)}`;
const hrsBy = new Map(hrsList.map((h) => [hkey(h.id, h.lat, h.lng), h]));

/* ---- our file, line by line (one record per line) ---------------------- */
const lines = fs.readFileSync(ourFile, 'utf8').split('\n');
const ours = [];
for (const line of lines) {
  const b = line.trim(); if (!b.startsWith('{')) continue;
  try { ours.push(JSON.parse(b.endsWith(',') ? b.slice(0, -1) : b)); } catch { /* not a record line */ }
}
if (!ours.length) { console.error(`${ourFile}: no records found`); process.exit(1); }
const ids = new Set(ours.map((r) => String(r.id)));

/* ---- matching (same rules as atp-verify-chain.js) ---------------------- */
const dist = (a, b, c, d) => { const R = 6371000, t = (x) => x * Math.PI / 180;
  const s = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };
const ABBR = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', boulevard: 'blvd', highway: 'hwy', lane: 'ln', parkway: 'pkwy',
  north: 'n', south: 's', east: 'e', west: 'w', route: 'rt', rte: 'rt', state: 'st', expressway: 'expy', court: 'ct', place: 'pl' };
const words = (a) => String(a || '').toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map((w) => ABBR[w] || w);
const addrKey = (a) => { const t = words(a), i = t.findIndex((w) => /^\d+[a-z]?$/.test(w)); if (i < 0) return '';
  const rest = t.slice(i + 1).filter((w) => !['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].includes(w)); return rest.length ? t[i] + ' ' + rest[0] : ''; };
const streetKey = (a) => { const t = words(a), i = t.findIndex((w) => /^\d+[a-z]?$/.test(w)); if (i < 0) return '';
  const rest = t.slice(i + 1).filter((w) => !['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'st', 'ave', 'rd', 'dr', 'blvd', 'hwy', 'ln', 'pkwy', 'ct', 'pl'].includes(w));
  return rest.length ? rest.slice(0, 2).join(' ') : ''; };
const CELL = 0.02, grid = new Map();
for (const r of ours) {
  const lat = +r.lat, lng = +r.lng; if (!isFinite(lat) || !isFinite(lng)) continue;
  const k = Math.floor(lat / CELL) + ',' + Math.floor(lng / CELL); if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push({ lat, lng, a: addrKey(String(r.addr || '').split(',')[0]), s: streetKey(String(r.addr || '').split(',')[0]) });
}
const onMap = (lat, lng, street) => {
  const a = addrKey(street), s = streetKey(street), ci = Math.floor(lat / CELL), cj = Math.floor(lng / CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of grid.get((ci + i) + ',' + (cj + j)) || []) {
    const d = dist(lat, lng, o.lat, o.lng);
    if (d <= 200 || (s && o.s === s && d <= 500)) return true;
  }
  if (a) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const o of grid.get((ci + i) + ',' + (cj + j)) || [])
    if (o.a === a && dist(lat, lng, o.lat, o.lng) <= 2000) return true;
  return false;
};

/* The same store at another spot: a chain that corrects a store's position looks like a new store to
 * the distance tests above (Dec 29 2026: 50 Dunkin' and 55 Circle K were added twice). Same store
 * number on the same street, or same street address in the same town, is one store however far apart. */
const town = (addr) => { const p = String(addr || '').split(',').map((x) => x.trim()).filter(Boolean); return (p.length > 2 ? p[p.length - 2] : p[1] || '').toLowerCase(); };
const whole = (street) => words(String(street || '').split(',')[0]).filter((w) => w !== 'us').join(' ');
const elsewhere = new Map();
for (const r of ours) {
  const m = r.meta || {}, num = String(m.store_ref || m.storeNumber || '');
  if (num) elsewhere.set('#' + num, r.id);
  if (/\d/.test(whole(r.addr)) && town(r.addr)) elsewhere.set(whole(r.addr) + '|' + town(r.addr), r.id);
}
const movedStores = [];

/* The same building under another chain's name. Circle K's owner bought Holiday and GetGo and lists
 * them all as Circle K while the signs change market by market (Dec 31 2026: 163 of 434 "missing"
 * stores were already on the map that way, and 136 older ones were showing twice). */
const others = new Map(), elsewhereChain = [];
{ const LF = require('./location-files.js'), me = require('path').basename(ourFile);
  for (const f of fs.readdirSync('.').filter((x) => /-locations\.js$/.test(x) && x !== me && !/^compact|public|restarea|starbucks|dunkin|tatte|gregorys|nero|flour|pavement|dogwood|wafflehouse/.test(x)))
    for (const r of LF.load(f).records) { const lat = +r.lat, lng = +r.lng; if (!isFinite(lat) || !isFinite(lng)) continue;
      const k = Math.floor(lat / CELL) + ',' + Math.floor(lng / CELL); if (!others.has(k)) others.set(k, []);
      others.get(k).push({ lat, lng, f, id: r.id, num: (String(r.addr || '').match(/^(\d+)/) || [])[1] }); } }
const otherChainHas = (lat, lng, street) => { const num = (String(street || '').match(/^(\d+)/) || [])[1], ci = Math.floor(lat / CELL), cj = Math.floor(lng / CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of others.get((ci + i) + ',' + (cj + j)) || []) {
    const d = dist(lat, lng, o.lat, o.lng); if (d < 60 || (num && o.num === num && d < 800)) return o; }
  return null; };

/* ---- the file's conventions -------------------------------------------- */
const share = (fn) => { const c = new Map(); for (const r of ours) { const v = fn(r); if (v === undefined) continue; const k = JSON.stringify(v); c.set(k, (c.get(k) || 0) + 1); }
  let best = null; for (const [k, n] of c) if (!best || n > best[1]) best = [k, n]; return best && best[1] / ours.length >= 0.9 ? JSON.parse(best[0]) : undefined; };
const constLabel = share((r) => r.n);
const numeric = ours.filter((r) => typeof r.lat === 'number').length > ours.length / 2;
const chainField = share((r) => r.chain);
const refKey = ours.filter((r) => r.meta && 'store_ref' in r.meta).length > ours.filter((r) => r.meta && 'storeNumber' in r.meta).length ? 'store_ref' : 'storeNumber';
const SKIP_TOP = new Set(['n', 'lat', 'lng', 'addr', 'id', 'hrs', 'hours', 'phone', 'state', 'meta', 'chain', 'osm', 'osm_id', 'src', 'num']);
const SKIP_META = new Set(['city', 'state', 'zip', 'store_ref', 'storeNumber', 'dataSource', 'lastVerified', 'locatorDate', 'addedFromAtp', 'notOnChainList', 'osm_id',
  'hours_full', 'hours_source', 'website', 'google_place_id', 'google_rating', 'google_rating_count', 'pin_offset_m', 'address_status',
  'addr_complete', 'missing', 'coord_corrected', 'coord_prev', 'coord_source', 'prevHrs', 'prevHrsSrc', 'hrsSrc', 'mergedFrom', 'source', 'opened']);
// Constant nested fields: copy only the sub-keys that are the same on nearly every record.
const inherit = {};
const topKeys = new Set(); ours.forEach((r) => Object.keys(r).forEach((k) => topKeys.add(k)));
for (const k of topKeys) {
  if (SKIP_TOP.has(k)) continue;
  const v = share((r) => r[k]);
  if (v !== undefined && (typeof v !== 'object' || v === null)) { inherit[k] = v; continue; }
  if (ours.filter((r) => r[k] && typeof r[k] === 'object').length / ours.length < 0.9) continue;
  const sub = {}; const subKeys = new Set(); ours.forEach((r) => r[k] && typeof r[k] === 'object' && Object.keys(r[k]).forEach((s) => subKeys.add(s)));
  for (const s of subKeys) { const sv = share((r) => r[k] && r[k][s]); if (sv !== undefined && typeof sv !== 'object') sub[s] = sv; }
  if (Object.keys(sub).length) inherit[k] = sub;
}
const metaInherit = {};
{ const mk = new Set(); ours.forEach((r) => r.meta && Object.keys(r.meta).forEach((k) => mk.add(k)));
  for (const k of mk) { if (SKIP_META.has(k)) continue; const v = share((r) => r.meta && r.meta[k]); if (v !== undefined && typeof v !== 'object') metaInherit[k] = v; } }

/* ---- build the additions ----------------------------------------------- */
const tidy = (t) => (t && ((t === t.toUpperCase() && /[A-Z]{2}/.test(t)) || (t === t.toLowerCase() && /[a-z]{2}/.test(t))))
  ? t.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Us|Sr|Hwy)\b/g, (m) => (m.length === 2 ? m.toUpperCase() : m))
  : t;
const routeCaps = (t) => t && t.replace(/\b(Pa|Il|Ny|Oh|In|Ky|Tn|Fl|Us|Sr|Nj|Md|Va|Wv|Mi|Wi|Mo|Ia)-(\d)/g, (m, a, b) => a.toUpperCase() + '-' + b);
const STATE = /^[A-Z]{2}$/;
const add = [], seen = new Set(), diag = [];
const quarantined = [];
const skip = { matched: 0, outsideUS: 0, closed: 0, noAddr: 0, twin: 0, dupe: 0, fuelOnly: 0, moved: 0, noRestroom: 0 };
for (const f of feats) {
  const p = f.properties || {}, c = (f.geometry || {}).coordinates;
  if (!Array.isArray(c)) continue;
  const lng = Number(c[0]), lat = Number(c[1]);
  if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) continue;
  const h = hrsBy.get(hkey(p.ref || f.id || '', lat, lng));
  if (!h) { skip.twin++; continue; }                     // fuel/carwash twin atp-to-hours dropped
  if (NOFUEL && !p.shop && p.amenity === 'fuel') { skip.fuelOnly++; continue; }
  if (p.toilets === 'no') { skip.noRestroom++; continue; }   // the chain itself says there is no restroom
  const warned = supplierWarning(p), known = QUARANTINE[`${chainKey}-${String(p.ref || '').replace(/[^A-Za-z0-9_-]/g, '')}`];
  if (warned || known) { quarantined.push(`${p.ref || '(no ref)'}: ${warned ? '"' + warned + '"' : known} — ${p['addr:street_address'] || p.name || ''}`); continue; }
  const country = p['addr:country'] || p.country || '';
  if (country && country !== 'US') { skip.outsideUS++; continue; }
  if (/permanently closed|closed permanently|coming soon/i.test(String(p.name || '') + ' ' + String(p.disused || '') + ' ' + String(p.opening_date || ''))) { skip.closed++; continue; }
  if (p.opening_date && /^\d{4}-\d{2}(-\d{2})?$/.test(String(p.opening_date)) && String(p.opening_date) > today) { skip.closed++; continue; } // not open yet
  const street = routeCaps(tidy(p['addr:street_address'] || [p['addr:housenumber'], p['addr:street']].filter(Boolean).join(' ')));
  if (onMap(lat, lng, street)) { skip.matched++; continue; }
  const city = tidy(p['addr:city'] || '');
  const state = String(p['addr:state'] || '').toUpperCase();
  if (!street || !city) { skip.noAddr++; continue; }      // a pin nobody can find or check
  const oc = otherChainHas(lat, lng, street);
  if (oc) { elsewhereChain.push(`${street}, ${city}: ${oc.id} (${oc.f})`); continue; }
  const twinId = elsewhere.get('#' + String(p.ref || '')) || elsewhere.get(whole(street) + '|' + city.toLowerCase());
  if (twinId) { skip.moved++; movedStores.push(`${twinId}: the chain now lists ${street}, ${city} at ${lat.toFixed(5)},${lng.toFixed(5)}`); continue; }
  const dk = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (seen.has(dk)) { skip.dupe++; continue; }
  seen.add(dk);
  const zip = String(p['addr:postcode'] || '').slice(0, 5);
  const tail = [city, [STATE.test(state) ? state : '', zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  // a ref that is a web address (".../locations/123#AutomotiveBusiness") becomes its store number
  const rawRef = String(p.ref || '');
  const ref = (/^https?:/i.test(rawRef) ? ((rawRef.match(/(\d{2,})(?!.*\d{2,})/) || [])[1] || '') : rawRef).replace(/[^A-Za-z0-9_-]/g, '');
  let id = ref ? `${chainKey}-${ref}` : `${chainKey}-atp-${dk.replace(/[.,-]/g, '')}`;
  if (ids.has(id)) id = `${chainKey}-atp-${ref || dk.replace(/[.,-]/g, '')}`;
  if (ids.has(id)) { skip.dupe++; continue; }             // never reuse an id
  ids.add(id);
  const rec = {
    n: constLabel !== undefined ? constLabel : `${routeCaps(tidy(String(p['addr:street'] || street))).replace(/^\d+\s+/, '')}, ${city}`,
    lat: numeric ? +lat.toFixed(7) : lat.toFixed(6), lng: numeric ? +lng.toFixed(7) : lng.toFixed(6),
    addr: [street, tail].filter(Boolean).join(', '), id,
  };
  if (h.days) { rec.hours = h.days; rec.hrs = ''; } else rec.hrs = h.hours || '';
  if (chainField !== undefined) rec.chain = chainField;
  for (const [k, v] of Object.entries(inherit)) rec[k] = typeof v === 'object' ? { ...v } : v;
  if (p.phone) rec.phone = String(p.phone).split(';')[0].trim();
  if (STATE.test(state)) rec.state = state;
  rec.meta = { ...metaInherit, city, state: STATE.test(state) ? state : '', zip, [refKey]: ref,
    dataSource: 'alltheplaces (chain store locator)', locatorDate: today, addedFromAtp: RUN || today };
  add.push(rec); diag.push(p);
}

/* ---- report ------------------------------------------------------------- */
if (quarantined.length) console.log(`  quarantined, never added: ${quarantined.length}\n` + quarantined.map((q) => '    ' + q).join('\n'));
if (movedStores.length) console.log(`  already ours at another spot, not added (check which spot is right): ${movedStores.length}\n` + movedStores.map((q) => '    ' + q).join('\n'));
if (elsewhereChain.length) console.log(`  on the map under another chain's name, not added: ${elsewhereChain.length}\n` + elsewhereChain.slice(0, 40).map((q) => '    ' + q).join('\n'));
const byState = {}; add.forEach((r) => { byState[r.state || '??'] = (byState[r.state || '??'] || 0) + 1; });
const withHours = add.filter((r) => r.hours || r.hrs).length;
console.log(`${chainKey}: ${feats.length} official features; ${ours.length} pins of ours; adding ${add.length}` +
  ` (${withHours} with hours) — skipped: ${skip.matched} already on the map, ${skip.noAddr} without street+city, ` +
  `${skip.outsideUS} outside US, ${skip.closed} closed/coming soon, ${skip.twin} fuel/carwash twins, ${skip.dupe} duplicates, ${skip.noRestroom} without a restroom${NOFUEL ? `, ${skip.fuelOnly} fuel-only` : ''}`);
console.log('  by state: ' + Object.entries(byState).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(', '));
console.log('  copied from the file: label ' + JSON.stringify(constLabel ?? 'street, city') + ', ' + (numeric ? 'numeric' : 'string') + ' coords' +
  (Object.keys(inherit).length ? ', ' + JSON.stringify(inherit) : '') + (Object.keys(metaInherit).length ? ', meta ' + JSON.stringify(metaInherit) : ''));
add.filter((_, i) => i % Math.max(1, Math.floor(add.length / 8)) === 0).slice(0, 8)
  .forEach((r) => console.log('    ' + JSON.stringify(r).slice(0, 260)));

if (WRITE && add.length) {
  // Append after the last record line, keeping one record per line.
  let last = -1; for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim().startsWith('{')) { last = i; break; }
  if (last < 0) { console.error('no record line to append after'); process.exit(1); }
  const lead = lines[last].match(/^\s*/)[0];
  if (!lines[last].trimEnd().endsWith(',')) lines[last] = lines[last].trimEnd() + ',';
  const extra = add.map((r, i) => lead + JSON.stringify(r) + (i < add.length - 1 ? ',' : ''));
  lines.splice(last + 1, 0, ...extra);
  fs.writeFileSync(ourFile, lines.join('\n'));
  console.log(`wrote ${ourFile} (+${add.length})`);
}

/* ---- what kind of places are being added (to spot non-store entries) ---- */
{ const tally = (fn) => { const m = {}; diag.forEach((p) => { const v = fn(p); if (v) m[v] = (m[v] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} ${n}`).join(', '); };
  console.log('  names: ' + tally((p) => p.name || p.brand));
  console.log('  kinds: ' + tally((p) => p.shop || p.amenity || p['@type'] || ''));
  console.log('  ref shapes: ' + tally((p) => String(p.ref || '').replace(/\d+/g, '#').slice(0, 60)));
  console.log('  opening dates: ' + (tally((p) => p.opening_date ? String(p.opening_date).slice(0, 7) : '') || 'none'));
  diag.slice(0, 12).forEach((p, i) => console.log('  sample: ' + add[i].addr + ' | ' + (p.website || '') )); }
