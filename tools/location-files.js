#!/usr/bin/env node
/* location-files.js — the one place that reads and writes *-locations.js files.
 *
 * Two shapes exist:
 *   store files    window.wawaLocations = [ {…}, … ];
 *   region files   (window.usPublicLocations = window.usPublicLocations || []).push( {…}, … );
 *                  the ten public-*-locations.js files, which share one global.
 *
 * bake-overrides.js, bake-hours.js, bake-confirmed.js and prune-overrides.js each had their own
 * reader that knew only the first shape. They called the ten region files "not a data file" and
 * skipped them, so until Dec 29 2026 no admin fix, verified hours or visitor answer could ever
 * reach those 56,000 restrooms, and the nightly run stayed green.
 *
 *   node tools/location-files.js --check       every file survives a read and write unchanged
 *   node tools/location-files.js --manifest    rebuild public-toilets-manifest.js from the files
 */
'use strict';
const fs = require('fs');
const path = require('path');

const PLAIN_RE = /^\s*window\.([A-Za-z_$][\w$]*)\s*=\s*\[/m;
const APPEND_RE = /^\s*\(window\.([A-Za-z_$][\w$]*) = window\.\1 \|\| \[\]\)\.push\(/;
const MANIFEST = 'public-toilets-manifest.js';

/** { varName, append, records, head }, or null when the file is not data (compact-locations.js is a script). */
function load(file){
  const src = fs.readFileSync(file, 'utf8');
  if(/^\s*#!/.test(src)) return null;
  const append = APPEND_RE.test(src);
  const m = append ? src.match(APPEND_RE) : src.match(PLAIN_RE);
  if(!m) return null;
  const w = {};
  new Function('window', src)(w);
  // Comments above the data say where a hand-made file came from; keep them.
  const head = src.slice(0, m.index) + m[0].match(/^\s*/)[0];
  return { varName: m[1], append, records: w[m[1]], head };
}

/* One record per line: a third smaller than pretty-printed, and git diffs stay readable. */
function serialize({ varName, append, records, head = '' }){
  const body = records.map(r => JSON.stringify(r)).join(',\n');
  return head + (append ? `(window.${varName} = window.${varName} || []).push(\n${body}\n);\n`
                : `window.${varName} = [\n${body}\n];\n`);
}

const list = dir => fs.readdirSync(dir).filter(f => /-locations\.js$/.test(f)).sort();

/* The app fetches a region file only when the map touches one of these cells, so a pin that is
 * added or moved into a new cell is invisible until the manifest lists it.
 * Quarter degree is measured, not guessed: see build-public-toilets.js. */
const GRID = 0.25, LAT_OFF = Math.ceil(90 / GRID), LNG_OFF = Math.ceil(180 / GRID), STRIDE = Math.round(360 / GRID) + 2;
function manifestEntry(region, label, file, records, bytes){
  const cells = new Set();
  let s = 90, w = 180, n = -90, e = -180;
  for(const r of records){
    cells.add((Math.floor(r.lat / GRID) + LAT_OFF) * STRIDE + (Math.floor(r.lng / GRID) + LNG_OFF));
    if(r.lat < s) s = r.lat; if(r.lat > n) n = r.lat;
    if(r.lng < w) w = r.lng; if(r.lng > e) e = r.lng;
  }
  return { region, label, file, count: records.length, bytes,
    bbox: [s, w, n, e].map(x => Number(x.toFixed(4))), grid: GRID, cells: [...cells].sort((a, b) => a - b) };
}
const manifestSource = entries => 'window.publicToiletManifest = [\n' + entries.map(m => JSON.stringify(m)).join(',\n') + '\n];\n';
function refreshManifest(dir){
  const p = path.join(dir, MANIFEST), w = {};
  const before = fs.readFileSync(p, 'utf8');
  new Function('window', before)(w);
  const after = manifestSource(w.publicToiletManifest.map(m => {
    const f = path.join(dir, m.file), src = fs.readFileSync(f, 'utf8');
    return manifestEntry(m.region, m.label, m.file, load(f).records, src.length);
  }));
  if(after !== before) fs.writeFileSync(p, after);
  return after !== before;
}

module.exports = { load, serialize, list, manifestEntry, manifestSource, refreshManifest };

if(require.main === module){
  if(process.argv.includes('--manifest')) console.log(refreshManifest('.') ? MANIFEST + ' updated' : MANIFEST + ' already right');
  else if(process.argv.includes('--check')){
    const bad = [], skipped = [];
    let n = 0, recs = 0;
    for(const f of list('.')){
      const d = load(f);
      if(!d){ skipped.push(f); continue; }
      n++; recs += d.records.length;
      if(serialize(d) !== fs.readFileSync(f, 'utf8')) bad.push(f);
    }
    if(skipped.join() !== 'compact-locations.js') bad.push('unreadable: ' + skipped.join(', '));
    console.log(`${n} location files, ${recs} records read`);
    if(bad.length){ bad.forEach(b => console.error('::error::location-files: ' + b)); process.exit(1); }
    console.log('every file reads and writes back unchanged');
  }
}
