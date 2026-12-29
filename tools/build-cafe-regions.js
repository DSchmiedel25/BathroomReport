#!/usr/bin/env node
/*
 * build-cafe-regions.js — split the national Dunkin' and Starbucks files into region files
 * that the app downloads on demand, plus a small manifest that loads with the page.
 *
 *   node tools/build-cafe-regions.js            # writes regions/cafe-*.js + cafe-regions-manifest.js
 *   node tools/build-cafe-regions.js --check    # exits 1 if the committed region files are stale
 *
 * WHY
 * The two national files are 8.6 MB raw / ~1 MB gzipped — 44% of every location byte the app
 * downloaded before the map could draw, for pins that only appear at street zoom (METRO_MIN_ZOOM).
 * Someone in Albany never needs a Starbucks in Phoenix.
 *
 * WHAT STAYS THE SAME
 * dunkin-locations.js and starbucks-locations.js remain the SOURCE OF TRUTH. The nightly bake,
 * bake-confirmed.js, the overrides bake and the SEO generator all keep reading and writing them
 * exactly as before. index.html just stops loading them; this script derives the region files
 * from them, and bake.sh / bake.yml run it after every bake so the two can't drift.
 *
 * Region files live in regions/ and are NOT named *-locations.js on purpose: every tool that
 * globs ./*-locations.js (bake, checks, SEO) would otherwise process each record twice.
 *
 * Regions are the same ten Census divisions the public-restroom layer uses, and the manifest
 * carries occupied quarter-degree cells for the same reason it does there: a state is not a
 * rectangle (see build-public-toilets.js).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'regions');
const MANIFEST = path.join(ROOT, 'cafe-regions-manifest.js');
const CHECK = process.argv.includes('--check');

// Source file -> the global it defines. The region files push onto the SAME global, so the
// chain registry in app.js needs no change.
const SOURCES = [
  { file: 'dunkin-locations.js', dataVar: 'dunkinLocations', chain: 'dunkin' },
  { file: 'starbucks-locations.js', dataVar: 'starbucksLocations', chain: 'starbucks' },
];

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

function stateOf(rec) {
  if (rec.state) return rec.state;
  if (rec.meta && rec.meta.state) return rec.meta.state;
  const m = String(rec.addr || '').match(/,\s*([A-Z]{2})\s+\d{5}/);
  return m ? m[1] : '';
}

// ---- read the sources ----
const byRegion = {};   // region -> { dataVar -> [records] }
const problems = [];
for (const src of SOURCES) {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, src.file), 'utf8'), ctx, { filename: src.file });
  const list = ctx.window[src.dataVar];
  if (!Array.isArray(list) || !list.length) {
    console.error(`✗ ${src.file} did not define a non-empty window.${src.dataVar}`);
    process.exit(1);
  }
  for (const rec of list) {
    const lat = Number(rec.lat), lng = Number(rec.lng);
    const region = REGION_OF[stateOf(rec)];
    if (!region || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      problems.push(`${src.file} ${rec.id}: state "${stateOf(rec)}" lat ${rec.lat} lng ${rec.lng}`);
      continue;
    }
    ((byRegion[region] = byRegion[region] || {})[src.dataVar] = byRegion[region][src.dataVar] || []).push(rec);
  }
}
// A record that can't be placed would silently vanish from the map. Refuse instead.
if (problems.length) {
  console.error(`✗ ${problems.length} record(s) have no usable state or coordinates:`);
  problems.slice(0, 20).forEach(p => console.error('   ' + p));
  process.exit(1);
}

// ---- build files in memory ----
const files = {};      // relative path -> body
const manifest = [];
for (const [key, meta] of Object.entries(REGIONS)) {
  const groups = byRegion[key];
  if (!groups) continue;
  const cellSet = new Set();
  const counts = {};
  let body = '';
  for (const src of SOURCES) {
    const recs = groups[src.dataVar] || [];
    counts[src.chain] = recs.length;
    if (!recs.length) continue;
    for (const r of recs) cellSet.add(cellOf(Number(r.lat), Number(r.lng)));
    body += `(window.${src.dataVar} = window.${src.dataVar} || []).push(\n`
      + recs.map(r => JSON.stringify(r)).join(',\n')
      + '\n);\n';
  }
  const rel = `regions/cafe-${key}.js`;
  files[rel] = body;
  manifest.push({
    region: key, label: meta.label, file: rel,
    counts,
    count: Object.values(counts).reduce((a, b) => a + b, 0),
    bytes: Buffer.byteLength(body),
    grid: GRID,
    cells: [...cellSet].sort((a, b) => a - b),
  });
}
const manifestBody =
  '/* Generated by tools/build-cafe-regions.js from dunkin-locations.js and starbucks-locations.js.\n'
  + ' * Do not edit by hand — edit the source files and re-run the script. */\n'
  + 'window.cafeRegionManifest = [\n'
  + manifest.map(m => JSON.stringify(m)).join(',\n')
  + '\n];\n';
files['cafe-regions-manifest.js'] = manifestBody;

// ---- check mode: compare, write nothing ----
if (CHECK) {
  const stale = Object.entries(files).filter(([rel, body]) => {
    const p = path.join(ROOT, rel);
    return !fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== body;
  }).map(([rel]) => rel);
  if (stale.length) {
    console.error('✗ region files are out of date with the source files: ' + stale.join(', '));
    console.error('  run: node tools/build-cafe-regions.js');
    process.exit(1);
  }
  console.log('✓ cafe region files match dunkin-locations.js and starbucks-locations.js');
  process.exit(0);
}

// ---- write ----
fs.mkdirSync(OUT_DIR, { recursive: true });
// Remove region files for regions that no longer have records, so a stale file can't linger.
const keep = new Set(Object.keys(files).filter(r => r.startsWith('regions/')).map(r => path.basename(r)));
for (const f of fs.readdirSync(OUT_DIR)) {
  if (/^cafe-.*\.js$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(OUT_DIR, f));
}
for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(ROOT, rel), body);

let total = 0;
console.log('cafe regions');
for (const m of manifest) {
  total += m.count;
  const parts = Object.entries(m.counts).map(([c, n]) => `${c} ${n}`).join(', ');
  console.log(`  ${m.region.padEnd(14)} ${String(m.count).padStart(5)}  ${(m.bytes / 1048576).toFixed(2)} MB  ${m.cells.length} cells  (${parts})`);
}
console.log(`  total          ${String(total).padStart(5)}  manifest ${(Buffer.byteLength(manifestBody) / 1024).toFixed(1)} KB`);
