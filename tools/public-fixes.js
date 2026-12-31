#!/usr/bin/env node
/* public-fixes.js — what people corrected about the public restrooms, so a rebuild can't undo it.
 *
 * build-public-toilets.js writes the ten public-*-locations.js files from scratch out of OpenStreetMap.
 * The nightly bake puts FlushPanel's fixes back by id, but that left a day with the wrong map, and it
 * could not follow a restroom whose id changed: mappers redraw a point as a building, and a restroom
 * someone had removed came back for good under its new number.
 *
 * tools/data/public-fixes.json remembers each fix with WHERE it was made:
 *   { fixes: { <id>: { do: 'remove' | 'change' | 'add', at: [lat, lng], set?: {...}, rec?: {...}, now?: <its id since a rebuild> } },
 *     byHand: { ...same shape, for fixes not made in FlushPanel; never touched by the bake } }
 * bake-overrides.js keeps `fixes` the same as FlushPanel's every night (remember). The rebuild runs
 * every record through applyFixes before anything is written, and stops if one did not hold.
 *
 *   node tools/public-fixes.js --check     every fix holds in the files as they are; exits 1 if not
 */
'use strict';
const fs = require('fs'), path = require('path');
const FILE = path.join('tools', 'data', 'public-fixes.json');
const NEAR_M = 20;          // a restroom redrawn by a mapper stays within its own building
const FIELDS = { hrs: 'hrs', hours: 'hours', addr: 'addr', city: 'city', state: 'state', zipCode: 'zipCode', phone: 'phone', lat: 'lat', lng: 'lng', locName: 'n' };   // bake-overrides.js FIELD_MAP

const read = (dir) => { try { const d = JSON.parse(fs.readFileSync(path.join(dir || '.', FILE), 'utf8')); return { fixes: d.fixes || {}, byHand: d.byHand || {} }; } catch (e) { if (e.code === 'ENOENT') return { fixes: {}, byHand: {} }; throw e; } };
function write(dir, d) {
  const sort = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  const f = path.join(dir || '.', FILE), body = JSON.stringify({ fixes: sort(d.fixes), byHand: sort(d.byHand) }, null, 1) + '\n';
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === body) return false;
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return true;
}
const rad = (d) => d * Math.PI / 180;
const metres = (a, b) => { const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), y = rad(b[0] - a[0]); return Math.hypot(x, y) * 6371000; };
const pos = (r) => [Number(r.lat), Number(r.lng)];
const OSM_ID = /^(node|way|relation)__\d+$/;

/* Nightly, from bake-overrides.js, BEFORE it changes the records: overrides, and how to find a public
 * restroom's record by id. A fix taken back in FlushPanel (its record deleted) is forgotten here too. */
function remember(dir, overrides, publicRecord) {
  const old = read(dir), fixes = {};
  for (const [id, ov] of Object.entries(overrides)) {
    if (!ov) continue;
    const rec = publicRecord(id), was = old.fixes[id];
    if (!rec && !was && !(OSM_ID.test(id) && ov.chain === 'usPublic') && !(ov.chain === 'usPublic' && ov.lat != null)) continue;     // a store
    const at = (was && was.at) || (rec ? pos(rec) : ov.lat != null && ov.lng != null ? [Number(ov.lat), Number(ov.lng)] : null);
    const cur = rec && rec.id !== id ? rec.id : was && was.now, now = cur ? { now: cur } : {};
    if (ov.remove === true) { fixes[id] = { do: 'remove', ...(at ? { at } : {}) }; continue; }
    const set = {}; for (const k of Object.keys(FIELDS)) if (k in ov) set[k] = ov[k];
    if (!OSM_ID.test(id)) fixes[id] = { do: 'add', ...(at ? { at } : {}), ...now, set };
    else if (Object.keys(set).length) fixes[id] = { do: 'change', ...(at ? { at } : {}), ...now, set };
  }
  return write(dir, { fixes, byHand: old.byHand });
}

function setFields(rec, set) {
  for (const [k, f] of Object.entries(FIELDS)) {
    if (!(k in set)) continue;
    const v = set[k];
    if ((k === 'hrs' && v === '') || (k === 'hours' && v && !Object.keys(v).length)) delete rec[f]; else rec[f] = v;
  }
}
const idsOf = (r) => [r.id, ...((r.meta && r.meta.mergedSrcIds) || []).map((s) => String(s).replace('/', '__'))];

/* fresh: { region: [records] } straight from the build. before: the records on the map now.
 * moved: { old id: id of the pin that took its place } (regions/moved-ids.json).
 * Changes `fresh`; returns { log, lost } where lost is every fix that could not be put back. */
function applyFixes(fresh, before, moved, dir) {
  const mem = read(dir), all = { ...mem.fixes, ...mem.byHand }, log = [], lost = [];
  const was = new Map(before.map((r) => [r.id, r]));
  const wasAny = new Set(before.flatMap(idsOf));
  const removed = new Set(Object.keys(all).filter((k) => all[k].do === 'remove'));
  const removedAt = Object.entries(all).filter(([, f]) => f.do === 'remove' && f.at);

  // 1. Out: removed restrooms, and doubles that were merged into another pin.
  for (const region of Object.keys(fresh)) {
    fresh[region] = fresh[region].filter((r) => {
      const ids = idsOf(r);
      const hit = ids.find((i) => removed.has(i));
      if (hit) {
        // It was removed as a double of a pin that is still wanted: keep that one's id.
        const keep = ids.find((i) => !removed.has(i) && was.has(i));
        if (!keep) { log.push(`removed again: ${r.id}${hit === r.id ? '' : ' (was ' + hit + ')'}`); return false; }
        if (keep !== r.id) rename(r, keep);
        return true;
      }
      if (moved[r.id] && moved[r.id] !== r.id && !was.has(r.id)) { log.push(`still merged into ${moved[r.id]}: ${r.id}`); return false; }
      // A number never seen before, in the same spot as one that was removed: the same restroom, redrawn.
      if (!ids.some((i) => wasAny.has(i))) {
        const near = removedAt.find(([, f]) => metres(f.at, pos(r)) <= NEAR_M);
        if (near) { log.push(`removed again under a new id: ${r.id} is where ${near[0]} was`); return false; }
      }
      return true;
    });
  }

  // 2. Same restroom, new number: it keeps its place in links, saved places and ratings (mergedFrom).
  const index = () => { const m = new Map(); for (const [region, list] of Object.entries(fresh)) for (const r of list) for (const i of idsOf(r)) if (!m.has(i)) m.set(i, { region, r }); return m; };
  let by = index();
  const grid = new Map(), cell = (la, ln) => Math.round(la * 2000) + '_' + Math.round(ln * 2000);
  for (const [region, list] of Object.entries(fresh)) for (const r of list) { const k = cell(...pos(r)); (grid.get(k) || grid.set(k, []).get(k)).push({ region, r }); }
  const nearest = (at) => { let best = null, d = NEAR_M; const a = Math.round(at[0] * 2000), b = Math.round(at[1] * 2000);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const x of grid.get((a + i) + '_' + (b + j)) || []) { const m = metres(at, pos(x.r)); if (m <= d && !was.has(x.r.id)) { d = m; best = x; } } return best; };
  let renumbered = 0;
  for (const old of before) {
    const hit = by.get(old.id);
    if (hit && hit.r.id === old.id) { carry(old, hit.r); continue; }
    // Two OpenStreetMap points for one restroom and the other one won this time: keep the id people know.
    if (hit && !was.has(hit.r.id)) { rename(hit.r, old.id); carry(old, hit.r); continue; }
    const now = hit || nearest((all[old.id] && all[old.id].at) || pos(old));
    if (!now) continue;
    now.r.meta.mergedFrom = [...new Set([...(now.r.meta.mergedFrom || []), old.id])];
    renumbered++; carry(old, now.r); by.set(old.id, now);
  }
  by = index();
  for (const [region, list] of Object.entries(fresh)) for (const r of list) for (const i of [].concat(r.meta.mergedFrom || [])) if (!by.has(i)) by.set(i, { region, r });
  if (renumbered) log.push(`${renumbered} restroom(s) have a new id; their old one leads to it`);

  // 3. Back in: changes and additions.
  const regionNear = (at) => { let best = Object.keys(fresh)[0], d = Infinity; for (const [region, list] of Object.entries(fresh)) for (const r of list) { const m = (r.lat - at[0]) ** 2 + (r.lng - at[1]) ** 2; if (m < d) { d = m; best = region; } } return best; };
  for (const [id, f] of Object.entries(all)) {
    if (f.now && removed.has(f.now)) continue;                 // fixed, then renumbered, then removed
    if (f.do === 'remove') { if (by.get(id) && by.get(id).r.id === id && fresh[by.get(id).region].includes(by.get(id).r)) lost.push(id); continue; }
    let hit = by.get(id) || (f.at && nearest(f.at));
    if (hit && f.do === 'add' && hit.r.id !== id) {            // OpenStreetMap has it now too: one pin, ours
      fresh[hit.region] = fresh[hit.region].filter((r) => r !== hit.r); log.push(`added by hand, now also in OpenStreetMap: kept ${id}, not ${hit.r.id}`); hit = null;
    }
    if (hit) { setFields(hit.r, f.set || {}); if (f.do === 'change') log.push(`fixed again: ${id}`); continue; }
    // Gone from OpenStreetMap, but someone here checked it: keep what the map has.
    const old = was.get(id) || f.rec;
    if (!old) { lost.push(id); continue; }
    const rec = JSON.parse(JSON.stringify(old)); setFields(rec, f.set || {});
    fresh[regionNear(pos(rec))].push(rec); log.push(`${f.do === 'add' ? 'added by hand' : 'fixed by hand, no longer in OpenStreetMap'}: kept ${id}`);
  }
  return { log, lost };
}
function rename(r, id) {
  const m = r.meta, merged = new Set(m.mergedSrcIds || []); merged.add(m.srcId); merged.delete(id.replace('__', '/'));
  r.id = id; m.srcId = id.replace('__', '/'); m.mergedSrcIds = [...merged];
}
/* What the map knows about this restroom that OpenStreetMap's tags don't say: visitors' confirmed answers,
 * hours people verified, and the highway-only mark. The nightly bake and mark-highway-restrooms.js work
 * these out again; this is so nothing is wrong in between, or if one of them fails. */
function carry(old, r) {
  for (const k of ['conf', 'confNo']) if (old[k]) r[k] = old[k];
  const a = old.meta || {}, b = r.meta;
  if (a.hwyOnly && !b.hwyOnly) b.hwyOnly = a.hwyOnly;
  if (a.mergedFrom) b.mergedFrom = [...new Set([...(b.mergedFrom || []), ...a.mergedFrom])];
  if (a.hrsSrc === 'community_verified' || a.hrsSrc === 'admin_override') {
    b.prevHrs = r.hrs !== undefined ? r.hrs : ''; if (r.hours !== undefined) b.prevHours = r.hours; b.prevHrsSrc = b.hrsSrc || '';
    if (old.hours) { r.hours = old.hours; delete r.hrs; } else { r.hrs = old.hrs; delete r.hours; }
    b.hrsSrc = a.hrsSrc;
  }
}

/* Does every remembered fix hold in the files as they are? */
function check(dir) {
  const { load, list } = require('./location-files.js');
  const byId = new Map(); for (const f of list(dir)) { if (!/^public-/.test(f)) continue; for (const r of load(path.join(dir, f)).records) { for (const i of [r.id, ...((r.meta && r.meta.mergedFrom) || [])]) byId.set(i, r); } }
  const mem = read(dir), all = { ...mem.fixes, ...mem.byHand }, bad = [];
  for (const [id, f] of Object.entries(all)) {
    const r = byId.get(id);
    if (f.now && all[f.now] && all[f.now].do === 'remove') continue;
    if (f.do === 'remove') { if (r && r.id === id) bad.push(`${id} was removed but is on the map`); continue; }
    if (!r) { bad.push(`${id} was ${f.do === 'add' ? 'added' : 'fixed'} but is not on the map`); continue; }
    const want = JSON.parse(JSON.stringify(r)); setFields(want, f.set || {});
    if (JSON.stringify(want) !== JSON.stringify(r)) bad.push(`${id}: the fix is not in the file`);
  }
  return { n: Object.keys(all).length, bad };
}
module.exports = { FILE, NEAR_M, read, write, remember, applyFixes, check };

if (require.main === module) {
  const { n, bad } = check('.');
  bad.forEach((b) => console.error('  ✗ ' + b));
  if (bad.length) { console.error(`✗ ${bad.length} of ${n} fix(es) to public restrooms did not hold`); process.exit(1); }
  console.log(`✓ ${n} fix(es) to public restrooms, all in place`);
}
