#!/usr/bin/env node
/* test-rebuild.js — rebuilding the public restrooms from OpenStreetMap keeps every correction.
 *
 *   node tools/test-rebuild.js
 *
 * The real nightly script and the real rebuild, on a small throwaway map.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), { load, serialize } = require('./location-files.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebuild-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
let failed = 0;
const check = (ok, m) => { console.log((ok ? '  ok    ' : '  FAIL  ') + m); if (!ok) failed++; };
const at = (f) => path.join(dir, f), json = (f, v) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), JSON.stringify(v)); return f; };
const run = (script, ...args) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: dir, encoding: 'utf8' });
const NE = 'public-newengland-locations.js', PAC = 'public-pacific-locations.js';
const all = () => [NE, PAC].flatMap((f) => (fs.existsSync(at(f)) ? load(at(f)).records : []));
const get = (id) => all().find((r) => r.id === id);
const osm = (ma, or) => { json('osm-data/public-toilets-MA.json', { elements: ma }); json('osm-data/public-toilets-OR.json', { elements: or }); };
const el = (id, lat, lon, tags) => (id.startsWith('way') ? { type: 'way', id: +id.split('/')[1], center: { lat, lon }, tags } : { type: 'node', id: +id.split('/')[1], lat, lon, tags });

const MA = [
  el('node/1', 42.10, -71.10, { name: 'Bad one' }), el('node/2', 42.11, -71.11, { name: 'Wrong name' }), el('node/3', 42.12, -71.12, {}), el('node/4', 42.13, -71.13, { name: 'Moved' }),
  el('node/5', 42.14, -71.14, {}), el('node/6', 42.15, -71.15, { name: 'Checked by hand' }), el('node/7', 42.16, -71.16, {}),
  ...Array.from({ length: 30 }, (_, i) => el('node/' + (100 + i), 42.3 + i / 100, -71.5, {})),
];
const OR = [el('node/50', 45.5, -122.6, {})];
fs.mkdirSync(at('tools/data'), { recursive: true });
osm(MA, OR);
let r = run('build-public-toilets.js');
check(r.status === 0 && all().length === 38, 'a first build with nothing to put back');

console.log('corrections, then a rebuild');
const FIX = {
  node__1: { remove: true, chain: 'usPublic' }, node__2: { locName: 'City Hall', addr: '1 Main St' }, node__4: { lat: 42.135, lng: -71.135 }, node__6: { hrs: '0800-1700' },
  park1: { chain: 'usPublic', locName: 'New park', lat: 45.6, lng: -122.7, state: 'OR' },
  'w1': { addr: 'a store, not ours' , chain: 'wawa' },
};
const bake = (ov) => { const x = run('bake-overrides.js', json('ov.json', ov), '.', 'baked'); fs.readdirSync(at('baked')).forEach((f) => fs.copyFileSync(at('baked/' + f), at(f))); return x; };
bake(FIX);
const mem = JSON.parse(fs.readFileSync(at('tools/data/public-fixes.json'), 'utf8')).fixes;
check(Object.keys(mem).join() === 'node__1,node__2,node__4,node__6,park1', 'the nightly update writes down every public restroom fix, and no store');
check(mem.node__4.at[0] === 42.13, 'with where the restroom was before it was moved');
// What the nightly bakes and the highway tool add.
{ const d = load(at(NE)); const x = d.records.find((q) => q.id === 'node__3'); x.conf = { accessible: 1 }; x.meta.hwyOnly = true;
  const y = d.records.find((q) => q.id === 'node__5'); y.meta.prevHrs = ''; y.hrs = '0900-1800'; y.meta.hrsSrc = 'community_verified'; fs.writeFileSync(at(NE), serialize(d)); }
r = run('build-public-toilets.js');
check(r.status === 0 && !get('node__1'), 'a removed restroom stays off');
check(get('node__2').n === 'City Hall' && get('node__2').addr === '1 Main St', 'a new name and address stay');
check(get('node__4').lat === 42.135 && get('node__6').hrs === '0800-1700', 'a moved pin and fixed hours stay');
check(get('park1') && load(at(PAC)).records.some((x) => x.id === 'park1'), 'an added restroom stays, in its region');
check(get('node__3').conf.accessible === 1 && get('node__3').meta.hwyOnly === true && get('node__5').hrs === '0900-1800' && get('node__5').meta.prevHrs === '', "visitors' answers, verified hours and the highway mark stay");
check(run('tools/public-fixes.js', '--check').status === 0, 'the check agrees');
const snap = all().map((x) => JSON.stringify(x)).sort().join();
run('build-public-toilets.js');
check(all().map((x) => JSON.stringify(x)).sort().join() === snap, 'a second rebuild changes nothing');

console.log('OpenStreetMap changed in the meantime');
osm([
  el('way/901', 42.10005, -71.10005, { name: 'Bad one' }),                                  // 1: redrawn as a building
  el('way/902', 42.11005, -71.11, { name: 'Wrong name' }),                                  // 2: same
  ...MA.filter((e) => ![1, 2, 6, 4, 7].includes(e.id)),                                    // 6: deleted
  el('way/904', 42.13005, -71.13, { name: 'Moved' }),                                       // 4: moved here by hand, redrawn there
  el('node/7', 42.16, -71.16, {}), el('way/907', 42.16003, -71.16, { name: 'Better drawn', wheelchair: 'yes' }),   // 7: mapped twice, the new one is richer
], [...OR, el('node/51', 45.60005, -122.7, { name: 'New park, mapped' })]);
r = run('build-public-toilets.js');
check(r.status === 0 && !all().some((x) => /Bad one/.test(x.n)), 'the removed one does not come back under a new id');
check(get('way__902') && get('way__902').n === 'City Hall' && get('way__902').meta.mergedFrom.join() === 'node__2', 'a fixed one keeps its fix under a new id, and its old link leads there');
check(get('way__904') && get('way__904').lat === 42.135, 'a moved pin is found by where it used to be');
check(get('node__6') && get('node__6').hrs === '0800-1700', 'one that was fixed by hand is kept when OpenStreetMap drops it');
check(get('node__7') && get('node__7').n === 'Better drawn' && !get('way__907'), 'the id people know wins when a restroom is mapped twice');
check(get('park1') && !get('node__51'), 'an added one that is now in OpenStreetMap too stays one pin');
check(run('tools/public-fixes.js', '--check').status === 0, 'the check agrees');
const again = all().map((x) => JSON.stringify(x)).sort().join();
run('build-public-toilets.js');
check(all().map((x) => JSON.stringify(x)).sort().join() === again, 'and it stays that way on the next rebuild');
const n = all().length; r = bake({ ...FIX, node__2: { ...FIX.node__2, addr: '2 Main St', chain: 'usPublic', lat: 42.11, lng: -71.11 } });
check(get('way__902').addr === '2 Main St' && all().length === n && !/node__/.test(r.stderr), 'the nightly update finds it under its new id, and adds no second pin');
json('st.json', { node__2: { verified: true, kind: 'single', value: '0700-1900' } });
run('bake-hours.js', 'st.json', NE, PAC);
check(get('way__902').hrs === '0700-1900', 'verified hours do too');
bake({ ...FIX, node__2: { ...FIX.node__2, chain: 'usPublic', lat: 42.11, lng: -71.11 }, way__902: { remove: true } });
r = bake({ ...FIX, node__2: { ...FIX.node__2, chain: 'usPublic', lat: 42.11, lng: -71.11 }, way__902: { remove: true } });
check(!all().some((x) => x.n === 'City Hall') && !/node__2/.test(r.stderr) && run('build-public-toilets.js').status === 0 && !all().some((x) => x.n === 'City Hall'), 'removed under its new id, it stays off');

console.log('taking a fix back, and bad downloads');
bake(Object.fromEntries(Object.entries(FIX).filter(([k]) => k !== 'node__1')));
run('build-public-toilets.js');
check(all().some((x) => x.id === 'way__901'), 'undo a removal in FlushPanel and the next rebuild brings it back');
const files = [NE, PAC].map((f) => fs.readFileSync(at(f), 'utf8')).join();
fs.unlinkSync(at('osm-data/public-toilets-MA.json'));
r = run('build-public-toilets.js');
check(r.status === 1 && /far fewer restrooms than now in MA/.test(r.stderr) && [NE, PAC].map((f) => fs.readFileSync(at(f), 'utf8')).join() === files, 'a state that did not download stops the rebuild, nothing is written');

console.log(failed ? failed + ' FAILED' : 'all rebuild tests passed');
process.exit(failed ? 1 : 0);
