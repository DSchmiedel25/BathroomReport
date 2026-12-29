#!/usr/bin/env node
/* test-bakes.js — a fix saved in FlushPanel reaches the map, for every kind of location file.
 *
 *   node tools/test-bakes.js
 *
 * Runs the real nightly scripts on a small throwaway folder. Until Dec 29 2026 they skipped the
 * ten public-*-locations.js files, so none of these worked for 56,000 public restrooms.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), { load, serialize, refreshManifest, manifestEntry, manifestSource } = require('./location-files.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bakes-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
let failed = 0;
const check = (ok, m) => { console.log((ok ? '  ok    ' : '  FAIL  ') + m); if(!ok) failed++; };
const at = f => path.join(dir, f);
const get = (f, id) => load(at(f)).records.find(r => r.id === id);
const run = (script, ...args) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, APPLIED_OUT: at('applied.json') } });
const json = (f, v) => { fs.writeFileSync(at(f), JSON.stringify(v)); return f; };

const pub = (id, lat, lng) => ({ n: 'Public restroom', lat, lng, addr: '', id, hrs: '', chain: 'usPublic', metroInfo: { access: '', hoursRaw: '' }, osm: {}, meta: { srcId: id.replace('__', '/') } });
const EAST = 'public-newengland-locations.js', WEST = 'public-pacific-locations.js', STORE = 'wawa-locations.js';
const put = (f, d) => fs.writeFileSync(at(f), serialize(d));
put(EAST, { varName: 'usPublicLocations', append: true, records: [pub('node__1', 42.36, -71.05), pub('node__2', 42.37, -71.06), pub('node__3', 41.8, -71.4)] });
put(WEST, { varName: 'usPublicLocations', append: true, records: [pub('node__9', 45.5, -122.6)] });
put(STORE, { varName: 'wawaLocations', append: false, head: '// where this came from\n', records: [{ n: 'Wawa', lat: 40, lng: -75, addr: 'old', id: 'w1', hrs: '24' }, { n: 'Wawa', lat: 40.1, lng: -75, addr: '', id: 'w2', hrs: '24' }] });
fs.writeFileSync(at('compact-locations.js'), '#!/usr/bin/env node\nconsole.log(1)\n');
fs.writeFileSync(at('public-toilets-manifest.js'), manifestSource([EAST, WEST].map(f => manifestEntry(f, f, f, load(at(f)).records, 1))));
const FILES = [EAST, WEST, STORE, 'compact-locations.js'];

console.log('fixes from FlushPanel');
let r = run('bake-overrides.js', json('ov.json', {
  node__1: { remove: true }, node__2: { locName: 'City Hall', addr: '1 Main St', lat: 42.9, lng: -71.9 },
  w1: { addr: 'new' }, w2: { remove: true }, gone: { remove: true },
  custom1: { chain: 'usPublic', locName: 'New park', lat: 45.6, lng: -122.7, state: 'OR' },
}), '.', 'baked');
fs.readdirSync(at('baked')).forEach(f => fs.copyFileSync(at('baked/' + f), at(f)));
check(r.status === 0, 'runs clean when every fix lands (a removed place that is already gone is fine)');
check(!get(EAST, 'node__1') && get(EAST, 'node__3'), 'a removed public restroom is off the map, its neighbors stay');
check(get(EAST, 'node__2').n === 'City Hall' && get(EAST, 'node__2').lat === 42.9, 'a public restroom takes a new name and position');
check(get(STORE, 'w1').addr === 'new' && !get(STORE, 'w2'), 'stores still work');
check(get(WEST, 'custom1') && !get(EAST, 'custom1') && get(WEST, 'custom1').metroInfo, 'an added public restroom goes to the nearest region file');
check(fs.readFileSync(at(EAST), 'utf8').startsWith('(window.usPublicLocations = window.usPublicLocations || []).push(') && fs.readFileSync(at(STORE), 'utf8').startsWith('// where'), 'file shape and notes are kept');
const w = {}; [EAST, WEST].forEach(f => new Function('window', fs.readFileSync(at(f), 'utf8'))(w));
check(w.usPublicLocations.length === 4, 'both region files still load into one list');
check(refreshManifest(dir) && !refreshManifest(dir), 'the manifest follows a moved pin, once');
r = run('bake-overrides.js', json('ov.json', { nowhere: { addr: 'x' }, node__3: { addr: 'y' } }), '.', 'baked2');
check(r.status === 2 && /did not reach the map.*nowhere/.test(r.stderr) && load(at('baked2/' + EAST)).records.find(x => x.id === 'node__3').addr === 'y', 'a fix with no such place fails the run, and the others are still written');

console.log('verified hours');
const st = { node__3: { verified: true, kind: 'single', value: '0800-1700', source: 'community' }, w1: { verified: true, kind: 'perday', value: { mon: '0900-1700' }, source: 'admin_override' }, lost: { verified: true, kind: 'single', value: '24' } };
r = run('bake-hours.js', json('st.json', st), ...FILES);
const landed = JSON.parse(fs.readFileSync(at('applied.json'), 'utf8'));
check(get(EAST, 'node__3').hrs === '0800-1700' && get(EAST, 'node__3').meta.hrsSrc === 'community_verified' && get(STORE, 'w1').hours.mon, 'reach public restrooms and stores');
check(landed.applied.sort().join() === 'node__3,w1' && landed.missed.join() === 'lost', 'only hours that landed are reported as done');
run('bake-hours.js', json('st.json', { w1: st.w1 }), ...FILES);
check(get(EAST, 'node__3').hrs === '', 'hours that lose their verification go back to what they were');

console.log('visitor answers');
const ans = { locations: { node__3: { amenities: { accessible: { yes: 5, no: 0 }, changing: { yes: 0, no: 4 } }, storeFeatures: {} }, w1: { amenities: { accessible: { yes: 2, no: 0 } } } } };
run('bake-confirmed.js', json('votes.json', ans), ...FILES);
check(get(EAST, 'node__3').conf.accessible === 1 && get(EAST, 'node__3').confNo.changing === 1 && !get(STORE, 'w1').conf, 'confirmed answers reach public restrooms; two votes are still not enough');
const before = FILES.map(f => fs.readFileSync(at(f), 'utf8')).join();
run('bake-confirmed.js', 'votes.json', ...FILES);
check(FILES.map(f => fs.readFileSync(at(f), 'utf8')).join() === before, 'a second run changes nothing');

console.log(failed ? failed + ' FAILED' : 'all bake tests passed');
process.exit(failed ? 1 : 0);
