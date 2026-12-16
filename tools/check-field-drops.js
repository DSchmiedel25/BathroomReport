#!/usr/bin/env node
/* check-field-drops.js — fail when a location file quietly loses details.
 *
 *   node tools/check-field-drops.js [--base <git ref>] [--staged]
 *
 * Compares every *-locations.js against the same file at --base (default HEAD, i.e. the working
 * tree vs the last commit; in Checks it is HEAD vs HEAD~1). For each file it counts records with
 * hours, a seasonal flag, a closed mark and a changing table, and fails if any count falls by
 * more than DROP_SHARE and by at least DROP_MIN records.
 *
 * Why: on Jul 29 2026 a rebuilt nyc-public-locations.js (made outside the repo on an older copy)
 * replaced the enriched one. Record count went UP (747 -> 983) so nothing looked wrong, while
 * hours fell 503 -> 0, seasonal 101 -> 0, closed 40 -> 0, changing tables 413 -> 37. Every
 * existing check passed. This is the check that would have stopped it.
 *
 * A deliberate drop (data that was wrong) can be pushed with "[allow-field-drop]" in the
 * commit message; Checks reads that, the bake never sets it.
 */
'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const baseIdx = args.indexOf('--base');
const BASE = baseIdx >= 0 ? args[baseIdx + 1] : 'HEAD';
const DROP_SHARE = 0.2, DROP_MIN = 10;

function load(src){
  const w = {};
  try{ new Function('window', src)(w); }catch(e){ return null; }
  const out = [];
  for(const v of Object.values(w)) if(Array.isArray(v)) out.push(...v);
  return out;
}
function counts(arr){
  return {
    hours: arr.filter(l => (l.hrs && l.hrs !== 'closed') || (l.hours && typeof l.hours === 'object')).length,
    seasonal: arr.filter(l => l.seasonal || l.hrs === 'season').length,
    closed: arr.filter(l => l.hrs === 'closed').length,
    changing: arr.filter(l => l.osm && l.osm.changing).length,
  };
}

const files = fs.readdirSync('.').filter(f => f.endsWith('-locations.js') && f !== 'compact-locations.js').sort();
const problems = [];
let compared = 0;
for(const f of files){
  let oldSrc;
  try{ oldSrc = execFileSync('git', ['show', `${BASE}:${f}`], { encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch(e){ continue; }   // new file: nothing to compare
  const before = load(oldSrc), after = load(fs.readFileSync(f, 'utf8'));
  if(!before || !after) continue;   // a file that doesn't load is the "data files load" check's job
  compared++;
  const b = counts(before), a = counts(after);
  for(const k of Object.keys(b)){
    const lost = b[k] - a[k];
    if(lost >= DROP_MIN && lost > b[k] * DROP_SHARE)
      problems.push(`${f}: ${k} ${b[k]} -> ${a[k]} (records ${before.length} -> ${after.length})`);
  }
}
console.log(`field-drop check: ${compared} files compared against ${BASE}`);
if(problems.length){
  problems.forEach(p => console.error('::error::Details dropped sharply — ' + p));
  console.error('If this is intended, say so with [allow-field-drop] in the commit message.');
  process.exit(1);
}
console.log('no sharp drops in hours, seasonal, closed or changing-table counts');
