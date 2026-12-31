#!/usr/bin/env node
/*
 * build-regions.js — split the store files into region files the app downloads as it needs them.
 *
 *   node tools/build-regions.js            # writes regions/*.js + cafe- and store-regions-manifest.js
 *   node tools/build-regions.js --check    # exits 1 if the committed region files are stale
 *
 * WHY
 * First pins took 13-14 s on slow 4G because the page downloaded every store in the country, about
 * 2 MB, before it could draw one (measured Dec 29 2026). Someone in Albany never needs a Circle K in
 * Phoenix. Two layers, because the app treats them differently:
 *   cafe     Dunkin' and Starbucks. Only drawn at street zoom, fetched only where someone looks.
 *   stores   every other store, rest area and city file. The regions around the person or the map
 *            come first; the app fetches the rest in the background once pins are up.
 *
 * WHAT STAYS THE SAME
 * The *-locations.js files remain the SOURCE OF TRUTH. The bakes, FlushPanel and the guide generator
 * keep reading and writing them as before. index.html loads none of them; this script derives the
 * region files, and every workflow that changes a store file runs it (audit-ui.js checks that).
 *
 * A NEW CHAIN needs its <chain>-locations.js and its CHAIN_REGISTRY entry in app.js. Nothing in
 * index.html: this script picks up every store file by itself and refuses one app.js doesn't know.
 *
 * Region files live in regions/ and are NOT named *-locations.js on purpose: every tool that
 * globs ./*-locations.js (bake, checks, SEO) would otherwise process each record twice.
 *
 * Fields the app never reads (where a record came from, import notes) are left out of the region
 * files; see DROP_META. They stay in the source files.
 *
 * Regions are the same ten Census divisions the public-restroom layer uses, and the manifests
 * carry occupied quarter-degree cells for the same reason it does there: a state is not a
 * rectangle (see build-public-toilets.js).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { load } = require('./location-files.js');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'regions');
const CHECK = process.argv.includes('--check');

const CAFE_FILES = ['dunkin-locations.js', 'starbucks-locations.js'];
const LAYERS = [
  { key: 'cafe', manifestFile: 'cafe-regions-manifest.js', manifestVar: 'cafeRegionManifest', files: CAFE_FILES },
  { key: 'stores', manifestFile: 'store-regions-manifest.js', manifestVar: 'storeRegionManifest',
    files: fs.readdirSync(ROOT).filter(f => /-locations\.js$/.test(f) && !/^public-/.test(f)
      && f !== 'compact-locations.js' && !CAFE_FILES.includes(f)).sort() },
];

/* Kept in the source files, never read by the app. audit-ui.js fails if app.js starts to use one. */
const DROP_META = new Set(['dataSource', 'lastVerified', 'osm_id', 'zip', 'accessBasis', 'locatorDate', 'website',
  'hours_full', 'osm_tags', 'store_ref', 'merged_roles', 'addr_complete', 'address_status', 'missing', 'country',
  'google_place_id', 'addedFromAtp', 'merged_from', 'brand_wikidata', 'operator', 'pin_offset_m', 'mergedNote', 'diesel',
  'places_id', 'official_name', 'mergedFrom', 'opening_hours_osm', 'source_geometry', 'unverified', 'evidence', 'brand_note',
  'branch', 'sourceTimestamp', 'addr_osm', 'nearestSameBrandM', 'geometry_source', 'osm_check_date', 'willBecome',
  'merged_features', 'compressed_air', 'amenity_tier', 'bathroomEvidence', 'hoursOmitted', 'brand_variant', 'needsEnrichment',
  'addrSrc', 'hoursSource', 'coord_prev', 'coord_corrected', 'coord_source', 'coordSource', 'spider', 'amenitySrc', 'prevHrsSrc',
  'prevHrs', 'addressSource', 'bathroomSource', 'addr_status', 'coordFixedFrom', 'coordFixed']);
const DROP_TOP = new Set(['sourceMetadata', 'schemaVersion', 'hrs_raw', 'merged_from', 'noAddr']);
const slim = rec => {
  const out = {};
  for (const k in rec) if (!DROP_TOP.has(k)) out[k] = rec[k];
  if (rec.meta) {
    const m = {};
    for (const k in rec.meta) if (!DROP_META.has(k)) m[k] = rec.meta[k];
    if (Object.keys(m).length) out.meta = m; else delete out.meta;
  }
  return out;
};

const REGIONS = {
  newengland:   { label: 'New England',        states: ['CT','ME','MA','NH','RI','VT'] },
  midatlantic:  { label: 'Mid-Atlantic',       states: ['NJ','NY','PA'] },
  eastnorth:    { label: 'East North Central', states: ['IL','IN','MI','OH','WI'] },
  westnorth:    { label: 'West North Central', states: ['IA','KS','MN','MO','NE','ND','SD'] },
  southatlantic:{ label: 'South Atlantic',     states: ['DE','DC','FL','GA','MD','NC','SC','VA','WV'] },
  eastsouth:    { label: 'East South Central', states: ['AL','KY','MS','TN'] },
  westsouth:    { label: 'West South Central', states: ['AR','LA','OK','TX'] },
  mountain:     { label: 'Mountain',           states: ['AZ','CO','ID','MT','NV','NM','UT','WY'] },
  california:   { label: 'California',         states: ['CA'] },
  pacific:      { label: 'Pacific',            states: ['AK','HI','OR','WA'] },
};
const REGION_OF = {};
for (const [key, r] of Object.entries(REGIONS)) for (const st of r.states) REGION_OF[st] = key;

// Same packing as build-public-toilets.js, so app.js can share one cell function.
const GRID = 0.25;
const LAT_OFF = Math.ceil(90 / GRID), LNG_OFF = Math.ceil(180 / GRID);
const STRIDE = Math.round(360 / GRID) + 2;
const cellOf = (lat, lng) => (Math.floor(lat / GRID) + LAT_OFF) * STRIDE + (Math.floor(lng / GRID) + LNG_OFF);

const STATE_NAMES = { 'New York': 'NY', 'New Jersey': 'NJ', 'Pennsylvania': 'PA', 'Vermont': 'VT', 'Massachusetts': 'MA' };
function stateOf(rec) {
  const s = rec.state || (rec.meta && rec.meta.state) || '';
  if (REGION_OF[s]) return s;
  if (STATE_NAMES[s]) return STATE_NAMES[s];
  const m = String(rec.addr || '').match(/,\s*([A-Z]{2})(?:[\s,]+\d{5}(?:-\d{4})?)?\s*$/);
  return m && REGION_OF[m[1]] ? m[1] : '';
}

// The chain key each data file belongs to, from the registry the app itself uses.
const registry = (fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').match(/const CHAIN_REGISTRY = \{([\s\S]*?)\n\};/) || [])[1] || '';
const CHAIN_OF = {};
for (const m of registry.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^\s*(\w+):\s*\{[^\n]*?dataVar:\s*['"](\w+)['"]/gm)) CHAIN_OF[m[2]] = m[1];

// ---- read the sources ----
const problems = [];
for (const layer of LAYERS) {
  layer.sources = [];
  for (const file of layer.files) {
    const d = load(path.join(ROOT, file));
    if (!d || !d.records.length) { problems.push(`${file} has no places`); continue; }
    if (!CHAIN_OF[d.varName]) { problems.push(`${file} defines ${d.varName}, which no chain in app.js uses`); continue; }
    layer.sources.push({ file, dataVar: d.varName, chain: CHAIN_OF[d.varName], records: d.records });
  }
  // Region of each place: its state, else (no state written down) the region of the nearest place that has one.
  const GRID_DEG = 1, near = new Map(), later = [];
  layer.placed = [];
  for (const src of layer.sources) for (const rec of src.records) {
    const lat = Number(rec.lat), lng = Number(rec.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { problems.push(`${src.file} ${rec.id}: lat ${rec.lat} lng ${rec.lng}`); continue; }
    const p = { src, rec, lat, lng, region: REGION_OF[stateOf(rec)] };
    layer.placed.push(p);
    if (!p.region) { later.push(p); continue; }
    const k = Math.floor(lat / GRID_DEG) + ',' + Math.floor(lng / GRID_DEG);
    if (!near.has(k)) near.set(k, []);
    near.get(k).push(p);
  }
  for (const p of later) {
    let best = null, bestD = Infinity;
    for (let r = 1; r <= 8 && !best; r++) {
      const a = Math.floor(p.lat / GRID_DEG), b = Math.floor(p.lng / GRID_DEG);
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const q of near.get((a + i) + ',' + (b + j)) || []) {
        const d = (q.lat - p.lat) ** 2 + ((q.lng - p.lng) * Math.cos(p.lat * Math.PI / 180)) ** 2;
        if (d < bestD) { bestD = d; best = q; }
      }
    }
    if (best) p.region = best.region; else problems.push(`${p.src.file} ${p.rec.id}: no state, and nothing nearby has one`);
  }
}
// A record that can't be placed would silently vanish from the map. Refuse instead.
if (problems.length) {
  console.error(`✗ ${problems.length} problem(s) in the store files:`);
  problems.slice(0, 20).forEach(p => console.error('   ' + p));
  process.exit(1);
}

// ---- build files in memory ----
const files = {};      // relative path -> body
for (const layer of LAYERS) {
  layer.manifest = [];
  for (const [key, meta] of Object.entries(REGIONS)) {
    const cellSet = new Set(), counts = {};
    let body = '';
    for (const src of layer.sources) {
      const recs = layer.placed.filter(p => p.src === src && p.region === key);
      if (!recs.length) continue;
      counts[src.chain] = recs.length;
      for (const p of recs) cellSet.add(cellOf(p.lat, p.lng));
      body += `(window.${src.dataVar} = window.${src.dataVar} || []).push(\n`
        + recs.map(p => JSON.stringify(slim(p.rec))).join(',\n')
        + '\n);\n';
    }
    if (!body) continue;
    const rel = `regions/${layer.key}-${key}.js`;
    files[rel] = body;
    layer.manifest.push({
      region: key, label: meta.label, file: rel,
      counts,
      count: Object.values(counts).reduce((a, b) => a + b, 0),
      bytes: Buffer.byteLength(body),
      grid: GRID,
      cells: [...cellSet].sort((a, b) => a - b),
    });
  }
  const total = layer.manifest.reduce((n, m) => n + m.count, 0), read = layer.sources.reduce((n, s) => n + s.records.length, 0);
  if (total !== read) { console.error(`✗ ${layer.key}: ${read} places read but ${total} written`); process.exit(1); }
  files[layer.manifestFile] =
    '/* Generated by tools/build-regions.js from the *-locations.js files.\n'
    + ' * Do not edit by hand — edit the source files and re-run the script. */\n'
    + `window.${layer.manifestVar} = [\n`
    + layer.manifest.map(m => JSON.stringify(m)).join(',\n')
    + '\n];\n';
}

/* regions/place-ids.bin: a 32-bit FNV-1a hash of every place id on the map, sorted. The rating function
 * reads it (placeKnown in functions/index.js) so a rating for a made-up id never reaches the summary
 * every visitor downloads. Same hash there; the id is written the way the database keys it (/ is __). */
{
  const hash = id => { let h = 0x811c9dc5; for (const b of Buffer.from(id, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
  const ids = new Set();
  for (const layer of LAYERS) for (const p of layer.placed) ids.add(hash(String(p.rec.id).replace(/\//g, '__')));
  for (const f of fs.readdirSync(ROOT).filter(f => /^public-.*-locations\.js$/.test(f))) for (const r of load(path.join(ROOT, f)).records) ids.add(hash(String(r.id).replace(/\//g, '__')));
  const buf = Buffer.alloc(ids.size * 4);
  [...ids].sort((a, b) => a - b).forEach((h, i) => buf.writeUInt32LE(h, i * 4));
  files['regions/place-ids.bin'] = buf;

  /* regions/moved-ids.json: {old id: id of the pin that took its place}. When two pins for one store are
   * merged, the one dropped is noted on the survivor (mergedFrom). Shared links and saved places that use
   * the old id open the survivor (app.js), and ratings left on it move over (repairAll). Merges that
   * weren't noted on the record go in tools/data/moved-ids.json. */
  const all = [], moved = {}, now = new Set();
  for (const layer of LAYERS) for (const p of layer.placed) all.push(p.rec);
  for (const f of fs.readdirSync(ROOT).filter(f => /^public-.*-locations\.js$/.test(f))) all.push(...load(path.join(ROOT, f)).records);
  for (const r of all) now.add(String(r.id));
  const add = (from, to) => { if (typeof from === 'string' && /^[\w.:+/-]{1,200}$/.test(from) && !now.has(from) && now.has(to)) moved[from] = to; };
  for (const r of all) for (const v of [r.mergedFrom, r.merged_from, r.meta && r.meta.mergedFrom, r.meta && r.meta.merged_from]) for (const x of [].concat(v || [])) add(x && typeof x === 'object' ? x.id : x, String(r.id));
  // Written down by hand: MERGED_PINS in app.js (opens at once, no download) and tools/data/moved-ids.json.
  const listed = (fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').match(/MERGED_PINS = \{([\s\S]*?)\n\};/) || [])[1] || '';
  for (const m of listed.matchAll(/'([^']+)'\s*:\s*'([^']+)'/g)) add(m[1], m[2]);
  for (const [from, to] of Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/data/moved-ids.json'), 'utf8')))) add(from, to);
  files['regions/moved-ids.json'] = JSON.stringify(Object.fromEntries(Object.entries(moved).sort()), null, 0).replace(/","/g, '",\n"') + '\n';
}

/* What hours most of a chain's stores keep ("0500-2300", "24"), for the hint on a store with none listed.
 * Counted here over every store: the app used to count the ones it had loaded, so the hint depended on
 * which part of the country came first. Hours that were assumed don't count, and a store whose hours vary
 * by day counts against any single answer. */
{
  const MIN_KNOWN = 20, MIN_SHARE = 0.9, out = {}, by = {};
  for (const layer of LAYERS) for (const { src, rec } of layer.placed) {
    const m = rec.meta || {};
    if (src.chain === 'restarea' || /public/i.test(src.chain) || m.hrsSrc === 'assumed_24_7' || m.hours_source === 'chain_default') continue;
    const t = by[src.chain] || (by[src.chain] = { known: 0, n: {} });
    if (rec.hours && typeof rec.hours === 'object' && Object.keys(rec.hours).length) { t.known++; continue; }
    const v = rec.hrs == null ? '' : String(rec.hrs);
    if (!v) continue;
    t.known++;
    if (v === '24' || /^\d{4}-\d{4}$/.test(v)) t.n[v] = (t.n[v] || 0) + 1;
  }
  for (const [chain, t] of Object.entries(by)) {
    const top = Object.entries(t.n).sort((a, b) => b[1] - a[1])[0];
    if (t.known >= MIN_KNOWN && top && top[1] / t.known >= MIN_SHARE) out[chain] = top[0];
  }
  files['store-regions-manifest.js'] += `window.chainUsualHoursData = ${JSON.stringify(out)};\n`;
}

// ---- check mode: compare, write nothing ----
if (CHECK) {
  const stale = Object.entries(files).filter(([rel, body]) => {
    const p = path.join(ROOT, rel);
    return !fs.existsSync(p) || !fs.readFileSync(p).equals(Buffer.from(body));
  }).map(([rel]) => rel);
  if (stale.length) {
    console.error('✗ region files are out of date with the source files: ' + stale.join(', '));
    console.error('  run: node tools/build-regions.js');
    process.exit(1);
  }
  console.log(`✓ ${Object.keys(files).length} region files match the store files`);
  process.exit(0);
}

// ---- write ----
fs.mkdirSync(OUT_DIR, { recursive: true });
// Remove region files for regions that no longer have records, so a stale file can't linger.
const keep = new Set(Object.keys(files).filter(r => r.startsWith('regions/')).map(r => path.basename(r)));
for (const f of fs.readdirSync(OUT_DIR)) {
  if (/^(cafe|stores)-.*\.js$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(OUT_DIR, f));
}
for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(ROOT, rel), body);

for (const layer of LAYERS) {
  console.log(layer.key + ' regions');
  for (const m of layer.manifest)
    console.log(`  ${m.region.padEnd(14)} ${String(m.count).padStart(5)}  ${(m.bytes / 1048576).toFixed(2)} MB  ${m.cells.length} cells`);
  console.log(`  total          ${String(layer.manifest.reduce((n, m) => n + m.count, 0)).padStart(5)}  manifest ${(Buffer.byteLength(files[layer.manifestFile]) / 1024).toFixed(1)} KB`);
}
module.exports = { DROP_META, DROP_TOP };
