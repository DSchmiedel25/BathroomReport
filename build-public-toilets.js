#!/usr/bin/env node
/*
 * build-public-toilets.js — Overpass `amenity=toilets` exports → regional location files.
 *
 * WHY REGIONS
 * A single nationwide file would be the largest asset in the repo by a wide margin, and
 * index.html eager-loads every *-locations.js with <script defer>, so it would land on every
 * visitor before the map draws whether or not they ever turn the layer on. Splitting by census
 * division gives nine files that can be fetched on demand, and it also keeps each Overpass
 * query small enough that the public instance will actually answer it.
 *
 * Every region file appends to ONE global array rather than declaring its own:
 *
 *   (window.usPublicLocations = window.usPublicLocations || []).push(...)
 *
 * so the chain registry needs a single `usPublic` entry with dataVar 'usPublicLocations',
 * not nine near-identical ones that would each show up as their own "Public restroom" row in
 * the chain filter.
 *
 * INPUT   osm-data/public-toilets-<ST>.json   (raw Overpass JSON, one file per state)
 * OUTPUT  public-<region>-locations.js        (nine files)
 *         public-toilets-manifest.js          (region -> file, bbox, count)
 *
 * USAGE   node build-public-toilets.js [--keep-pit] [--keep-seasonal] [--dry]
 */
'use strict';
const fs = require('fs');
const path = require('path');
// Bakes the raw opening_hours into hrs/hours so Open now and Bathroom Now can use them.
const { bakeWeek } = require('./osm-week.js');

const OSM_DIR = 'osm-data';
const ARGS = new Set(process.argv.slice(2));
const KEEP_PIT      = ARGS.has('--keep-pit');
const KEEP_SEASONAL = ARGS.has('--keep-seasonal');
const DRY           = ARGS.has('--dry');

/* US Census divisions, with ONE deliberate departure: California is its own region.
 *
 * Straight census divisions put CA in Pacific alongside AK, HI, OR and WA, which measured at
 * 3.0 MB with only Alaska and California counted — Oregon, Washington and Hawaii would have
 * pushed it past 5 MB, making it larger than the next three regions combined. California alone
 * is 14.6% of every toilet node in the country, a mix of a very active OSM community and a lot
 * of state and federal park land.
 *
 * Splitting it costs one extra file and buys two evenly-sized ones. Nothing downstream cares
 * how many regions there are — the manifest is generated, and the loader reads it. */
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

/* Already-shipped public sets. A nationwide pull re-includes every node in them, so these are
 * excluded by OSM id — exact, and cheaper than the spatial match the chain data needs. */
const EXISTING_FILES = ['ny-public-locations.js', 'nyc-public-locations.js', 'bos-public-locations.js'];

function loadWindowFile(file) {
  const sandbox = { window: {} };
  new Function('window', fs.readFileSync(file, 'utf8'))(sandbox.window);
  const varName = Object.keys(sandbox.window)[0];
  return sandbox.window[varName] || [];
}

function existingSrcIds() {
  const seen = new Set();
  for (const f of EXISTING_FILES) {
    if (!fs.existsSync(f)) { console.warn(`  ! ${f} not found — its nodes may duplicate`); continue; }
    for (const rec of loadWindowFile(f)) {
      const s = rec && rec.meta && rec.meta.srcId;
      if (s) seen.add(s);
    }
  }
  return seen;
}

/* Reject reasons are counted rather than silently dropped: an export that is 80% rejected is
 * usually a bad query, not a clean region, and the tally is the only way to notice. */
const DROP = {
  noCoords: 0, access: 0, pit: 0, seasonal: 0, duplicateExisting: 0, duplicateInternal: 0, unknownState: 0,
};

function accessAllowed(tags) {
  const a = (tags.access || '').toLowerCase();
  // permissive and yes are open to the public; blank is unknown and kept, since most nodes
  // carry no access tag at all and dropping them would discard the bulk of the data.
  if (a && a.split(';').every(x => ['private', 'customers', 'permit', 'no'].includes(x.trim()))) return false;   // "customers;private" too
  // Free text: dorms, staff rooms and hotel guests' restrooms. KEEP IN STEP WITH ACCESS_RESTRICTED in app.js.
  return !/resident|student|employee|staff|faculty|guest|member|passenger|school|restricted/.test(a);
}

/* OSM disposal values arrive misspelled often enough to matter: the six states sampled carried
 * `valut`, `vaut` and a capitalised `Composting` alongside the correct spellings. Those slip
 * past an exact-match filter, so a vault toilet typed by someone in a hurry survives a filter
 * written to exclude vault toilets. Normalise before comparing. */
const DISPOSAL_ALIASES = { valut: 'vault', vaut: 'vault', composting: 'composting' };
function disposalOf(tags) {
  const raw = String(tags['toilets:disposal'] || '').toLowerCase().trim();
  return DISPOSAL_ALIASES[raw] || raw;
}

/* Backcountry facility types — a pit, vault, composting or bucket toilet at a trailhead is a
 * real toilet and a terrible search result for someone in a car in a city, which is the exact
 * failure the rest-area hedging already guards against. */
const BACKCOUNTRY = new Set(['pitlatrine', 'vault', 'composting', 'bucket']);

function toRecord(el, state) {
  const tags = el.tags || {};
  const lat = el.lat != null ? el.lat : (el.center && el.center.lat);
  const lng = el.lon != null ? el.lon : (el.center && el.center.lon);
  if (lat == null || lng == null) { DROP.noCoords++; return null; }
  if (!accessAllowed(tags)) { DROP.access++; return null; }
  if (require('./tools/supplier-warnings.js').namedClosed(tags.name)) { DROP.access++; return null; }   // "Restroom. Temporary closed"

  const disposal = disposalOf(tags);
  if (!KEEP_PIT && BACKCOUNTRY.has(disposal)) { DROP.pit++; return null; }
  if (!KEEP_SEASONAL && (tags.seasonal || '').toLowerCase() === 'yes') { DROP.seasonal++; return null; }

  const srcId = `${el.type}/${el.id}`;
  const fee = (tags.fee || '').toLowerCase();

  /* meta.facility mirrors the hedging already used for rest areas: a node with no building and
   * no disposal tag may be a locked seasonal vault, so the popup says "unconfirmed" rather than
   * promising a restroom. */
  const facility = (disposal === 'chemical' || disposal === 'bucket') ? 'portable'
                 : (el.type !== 'node' ? 'polygon' : '');

  const week = bakeWeek(tags.opening_hours || '', lat, lng);
  return {
    n: tags.name || 'Public restroom',
    lat: Number(lat.toFixed(7)),
    lng: Number(lng.toFixed(7)),
    addr: '',
    id: srcId.replace('/', '__'),
    hrs: week ? week.hrs : '',
    ...(week && week.hours ? { hours: week.hours } : {}),
    chain: 'usPublic',
    metroInfo: {
      access: (tags.access || ''),
      hoursRaw: tags.opening_hours || '',
      ...(fee === 'no' ? { fee: 'free' } : fee === 'yes' ? { fee: 'paid' } : {}),
      ...(facility === 'portable' ? { disposal: true } : {}),
    },
    /* Only keys osmVerifiedBadges can render as a plain yes-badge. restroomType and genderSplit
     * are deliberately NOT set from OSM: that function renders `icon + a.label` with no state,
     * so a multi-state key would surface as a badge reading "Restroom setup" — true of every
     * location and informative about none. Those two stay community-only. */
    osm: {
      ...(String(tags.wheelchair).toLowerCase() === 'yes' ? { accessible: 1 } : {}),
      ...(String(tags.changing_table).toLowerCase() === 'yes' ? { changing: 1 } : {}),
    },
    meta: {
      ...(week ? { hrsSrc: 'osm' } : {}),
      srcId,
      state,
      facility,
      /* Carried but NOT yet displayed. OSM answers the men's/women's question for about 14% of
       * nodes — unisex=yes is "one shared restroom", male=yes AND female=yes is "separate" —
       * which would seed genderSplit on thousands of locations instead of waiting for three
       * votes each. Displaying it needs osmVerifiedBadges to handle multi-state amenities,
       * which it cannot: it renders `icon + label` with no state, so a multi-state key would
       * surface as a badge reading "Restroom rooms" — true everywhere, informative nowhere.
       * That is a change to how EVERY osm badge renders on every chain, so it ships on its own.
       * Storing the answer now costs a few bytes and means no re-import when it does. */
      ...(String(tags.unisex).toLowerCase() === 'yes' ? { osmGender: 'single' }
        : (String(tags.male).toLowerCase() === 'yes' && String(tags.female).toLowerCase() === 'yes') ? { osmGender: 'multiple' }
        : {}),
      dataSource: 'openstreetmap_overpass',
      lastVerified: new Date().toISOString().slice(0, 10),
    },
  };
}

/* ============================================================================
 * Spatial dedup — added after a full-corpus overlap scan of the first build.
 *
 * Exact-srcId dedup was never going to be enough, for three reasons the scan
 * quantified:
 *   - OSM maps facilities PER ROOM: a men's node and a women's node two metres
 *     apart (sometimes at identical coordinates) are one building wearing two
 *     pins. 3,819 self-pairs sat under five metres.
 *   - 1,458 records were the toilets AT rest areas the restarea dataset already
 *     covers — the fetch cannot know that, only a cross-file check can.
 *   - 143 matched the hand-built NYC/Boston/NY sets under different OSM ids,
 *     and a few dozen were toilet nodes inside gas stations another chain pin
 *     already represents.
 * ==========================================================================*/
const EARTH = 6371000, rad = d => d * Math.PI / 180;
function metres(a, b) {
  const dLa = rad(b.lat - a.lat), dLo = rad(b.lng - a.lng);
  const h = Math.sin(dLa/2)**2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLo/2)**2;
  return 2 * EARTH * Math.asin(Math.sqrt(h));
}
/* ~110m buckets so neighbour checks stay O(n) over 90k records. */
function gridOf(recs) {
  const g = new Map();
  recs.forEach((r, i) => {
    const k = Math.round(r.lat * 1000) + '_' + Math.round(r.lng * 1000);
    (g.get(k) || g.set(k, []).get(k)).push(i);
  });
  return (r) => {
    const la = Math.round(r.lat * 1000), lo = Math.round(r.lng * 1000), out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const c = g.get((la+a) + '_' + (lo+b)); if (c) out.push(...c);
    }
    return out;
  };
}

/* Cross-file exclusion zones, read from the location files sitting in the same
 * directory. Thresholds come from the measured distance distributions, not
 * guesswork:
 *   restarea 120m — rest areas are LARGE; the scan found overlaps spread
 *     evenly out to 120m (511 under 30m, 532 at 30-60m, 415 at 60-120m) and
 *     then falling off a cliff, which is the facility's physical footprint
 *     ending. The restarea record already implies toilets.
 *   legacy public 30m — same restroom, different survey.
 *   stores 25m — inside-the-building nodes; wider would start eating genuine
 *     main-street public toilets that happen to neighbour a store. */
const EXCLUDE_ZONES = [
  { label: 'restarea',      files: ['restarea-locations.js'],                                             radius: 120 },
  { label: 'legacyPublic',  files: ['ny-public-locations.js','nyc-public-locations.js','bos-public-locations.js'], radius: 30 },
];
const STORE_RADIUS = 25;

function loadExclusionPoints() {
  const zones = [];
  for (const z of EXCLUDE_ZONES) {
    const pts = [];
    for (const f of z.files) if (fs.existsSync(f)) pts.push(...loadWindowFile(f));
    zones.push({ ...z, pts, near: gridOf(pts) });
  }
  // every other chain's file = a store; skip our own outputs and the exclusion files above
  const own = new Set(['public-toilets-manifest.js', ...Object.keys(REGIONS).map(k => `public-${k}-locations.js`)]);
  const excl = new Set(EXCLUDE_ZONES.flatMap(z => z.files));
  const storePts = [];
  for (const f of fs.readdirSync('.')) {
    if (!/-locations\.js$/.test(f) || f === 'compact-locations.js') continue;
    if (own.has(f) || excl.has(f)) continue;
    try { storePts.push(...loadWindowFile(f)); } catch (e) { /* tool scripts etc. */ }
  }
  zones.push({ label: 'insideStore', pts: storePts, near: gridOf(storePts), radius: STORE_RADIUS });
  return zones;
}

/* Same-facility merge: union-find over pairs under 10m. Ten metres is the knee
 * in the measured distribution — under it live the per-room pairs and
 * node-inside-building double-mappings; above it, campgrounds genuinely have
 * two toilet blocks and both deserve pins. The survivor is the record carrying
 * the most information, and the others do not vanish: their srcIds ride along
 * in meta.mergedSrcIds, their yes-flags fold in, and a male-room + female-room
 * pair becomes the one thing the pair PROVES — meta.osmGender = 'multiple',
 * seeding the exact question the app just learned to ask. */
const MERGE_RADIUS = 10;
function richness(r) {
  let n = 0;
  if (r.n && r.n !== 'Public restroom') n += 4;
  if (r.metroInfo && r.metroInfo.hoursRaw) n += 3;
  if (r.osm && r.osm.accessible) n += 2;
  if (r.osm && r.osm.changing) n += 2;
  if (r.metroInfo && r.metroInfo.fee) n += 1;
  if (r.meta.srcId.startsWith('way/')) n += 1;   // a drawn building beats a bare node
  return n;
}
function mergeSameFacility(recs, rawTagsBySrc) {
  const near = gridOf(recs);
  const parent = recs.map((_, i) => i);
  const find = x => parent[x] === x ? x : (parent[x] = find(parent[x]));
  for (let i = 0; i < recs.length; i++)
    for (const j of near(recs[i]))
      if (j > i && metres(recs[i], recs[j]) < MERGE_RADIUS) parent[find(i)] = find(j);
  const clusters = new Map();
  recs.forEach((r, i) => { const root = find(i); (clusters.get(root) || clusters.set(root, []).get(root)).push(r); });
  const out = [];
  let merged = 0, genderSeeded = 0;
  for (const members of clusters.values()) {
    if (members.length === 1) { out.push(members[0]); continue; }
    members.sort((a, b) => richness(b) - richness(a));
    const keep = members[0];
    let male = false, female = false, unisex = false;
    for (const m of members) {
      const t = rawTagsBySrc.get(m.meta.srcId) || {};
      if (String(t.male).toLowerCase() === 'yes') male = true;
      if (String(t.female).toLowerCase() === 'yes') female = true;
      if (String(t.unisex).toLowerCase() === 'yes') unisex = true;
      if (m === keep) continue;
      if (m.osm.accessible) keep.osm.accessible = 1;
      if (m.osm.changing) keep.osm.changing = 1;
      if (!keep.metroInfo.hoursRaw && m.metroInfo.hoursRaw) keep.metroInfo.hoursRaw = m.metroInfo.hoursRaw;
      merged++;
    }
    if (male && female) { if (keep.meta.osmGender !== 'multiple') genderSeeded++; keep.meta.osmGender = 'multiple'; }
    else if (unisex && !keep.meta.osmGender) keep.meta.osmGender = 'single';
    keep.meta.mergedSrcIds = members.filter(m => m !== keep).map(m => m.meta.srcId);
    out.push(keep);
  }
  return { out, merged, genderSeeded };
}

function main() {
  if (!fs.existsSync(OSM_DIR)) { console.error(`missing ${OSM_DIR}/`); process.exit(1); }

  console.log('loading already-shipped public sets…');
  const shipped = existingSrcIds();
  console.log(`  ${shipped.size} node id(s) already on the map\n`);

  const files = fs.readdirSync(OSM_DIR).filter(f => /^public-toilets-[A-Z]{2}\.json$/.test(f));
  if (!files.length) {
    console.error(`no public-toilets-<ST>.json in ${OSM_DIR}/ — fetch them first`);
    process.exit(1);
  }

  const byRegion = {};
  const seenGlobal = new Set();
  /* Raw tags kept per srcId so the merge step can read male/female/unisex — the compact record
   * deliberately drops tags it has no field for, and the merge is the one consumer that needs
   * them back. */
  const rawTagsBySrc = new Map();

  for (const f of files.sort()) {
    const state = f.slice(-7, -5);
    const region = REGION_OF[state];
    if (!region) { DROP.unknownState++; console.warn(`  ? ${state} maps to no region — skipped`); continue; }

    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(OSM_DIR, f), 'utf8')); }
    catch (e) { console.warn(`  ! ${f} is not valid JSON — skipped (${e.message})`); continue; }

    let kept = 0;
    for (const el of (json.elements || [])) {
      const rec = toRecord(el, state);
      if (!rec) continue;
      if (shipped.has(rec.meta.srcId)) { DROP.duplicateExisting++; continue; }
      if (seenGlobal.has(rec.meta.srcId)) { DROP.duplicateInternal++; continue; }
      seenGlobal.add(rec.meta.srcId);
      rawTagsBySrc.set(rec.meta.srcId, el.tags || {});
      (byRegion[region] = byRegion[region] || []).push(rec);
      kept++;
    }
    console.log(`  ${state}  ${String(kept).padStart(6)} kept  → ${region}`);
  }

  /* ---- spatial pass: cross-file exclusion, then same-facility merge ---- */
  const zones = loadExclusionPoints();
  console.log('\nspatial dedup');
  for (const z of zones) console.log(`  ${z.label.padEnd(13)} ${String(z.pts.length).padStart(6)} exclusion point(s), radius ${z.radius}m`);
  DROP.nearRestarea = 0; DROP.nearLegacyPublic = 0; DROP.insideStore = 0; DROP.mergedSameFacility = 0;
  let genderSeededTotal = 0;
  for (const key of Object.keys(byRegion)) {
    let recs = byRegion[key];
    recs = recs.filter(r => {
      for (const z of zones) {
        for (const idx of z.near(r)) {
          if (metres(r, z.pts[idx]) < z.radius) {
            if (z.label === 'restarea') DROP.nearRestarea++;
            else if (z.label === 'legacyPublic') DROP.nearLegacyPublic++;
            else DROP.insideStore++;
            return false;
          }
        }
      }
      return true;
    });
    const m = mergeSameFacility(recs, rawTagsBySrc);
    DROP.mergedSameFacility += m.merged;
    genderSeededTotal += m.genderSeeded;
    byRegion[key] = m.out;
  }
  /* ---- what people corrected ---- (tools/public-fixes.js) */
  const before = Object.keys(REGIONS).map(k => `public-${k}-locations.js`).filter(f => fs.existsSync(f)).flatMap(loadWindowFile);
  const movedFile = path.join('regions', 'moved-ids.json');
  const fixes = require('./tools/public-fixes.js').applyFixes(byRegion, before, fs.existsSync(movedFile) ? JSON.parse(fs.readFileSync(movedFile, 'utf8')) : {}, '.');
  console.log('\ncorrections');
  const kinds = {}; for (const l of fixes.log) { const k = l.split(':')[0]; (kinds[k] = kinds[k] || []).push(l); }
  for (const list of Object.values(kinds)) { list.slice(0, 15).forEach(l => console.log('  ' + l)); if (list.length > 15) console.log(`  … and ${list.length - 15} more like that`); }
  if (!fixes.log.length) console.log('  none to put back');
  /* A state that didn't download, or came back cut short, must not wipe its restrooms off the map. */
  const perState = (list) => { const c = {}; for (const r of list) { const s = r.meta && r.meta.state; if (s) c[s] = (c[s] || 0) + 1; } return c; };
  const had = perState(before), have = perState(Object.values(byRegion).flat());
  const short = Object.keys(had).filter(s => (have[s] || 0) < had[s] * 0.8 && had[s] - (have[s] || 0) >= 10);
  if (short.length) {
    console.error(`\n::error::far fewer restrooms than now in ${short.map(s => `${s} (${had[s]} -> ${have[s] || 0})`).join(', ')}, so nothing was written. Usually a download that failed: fetch those states again.`);
    process.exit(1);
  }
  if (fixes.lost.length) {
    console.error(`\n::error::${fixes.lost.length} correction(s) could not be put back, so nothing was written: ${fixes.lost.join(', ')}`);
    process.exit(1);
  }
  console.log(`  merged same-facility duplicates: ${DROP.mergedSameFacility}` );
  console.log(`  gender answers seeded by male+female room pairs: ${genderSeededTotal}`);

  console.log('\nregion files');
  const manifest = [];
  for (const [key, meta] of Object.entries(REGIONS)) {
    const recs = byRegion[key] || [];
    if (!recs.length) { console.log(`  ${key.padEnd(14)} (empty — no file written)`); continue; }

    /* Occupied GRID CELLS, not rectangles.
     *
     * Rectangles cannot describe a state that is not a rectangle. California's box reaches
     * 114.15W because of its southeast corner, so it swallowed Las Vegas — a Nevada viewport
     * matched California and pulled 2.9 MB from the wrong side of the border. Per-state boxes
     * fixed the worst case (Reno matching Pacific across the ocean) but not that one, because
     * the box is a true bound of the data; it is the SHAPE that is wrong.
     *
     * A cell is listed only if the file holds a record inside it, so a match means data is
     * genuinely there, never merely nearby.
     *
     * Quarter degree is measured, not guessed. Across twelve city viewports:
     *      1°     1004 cells    6 KB   2.61 MB avg   1.33 regions matched
     *      0.5°   2842 cells   19 KB   2.38 MB avg   1.17
     *      0.25°  6474 cells   44 KB   2.16 MB avg   1.08   <-- chosen
     *      0.1°  13902 cells  109 KB   2.16 MB avg   1.08
     * Below a quarter degree the match rate stops improving and only the manifest grows. Above
     * it, cells straddle borders: at 1° an Albany viewport matched New England and a Boise one
     * matched Pacific, each pulling a whole extra region for records a state away. */
    const GRID = 0.25;
    // Resolution-general packing: offset both axes positive, then fold into one integer. The
    // row stride must be derived from GRID, not hardcoded, or a finer grid silently collides.
    const LAT_OFF = Math.ceil(90 / GRID), LNG_OFF = Math.ceil(180 / GRID);
    const STRIDE = Math.round(360 / GRID) + 2;
    const cellSet = new Set();
    for (const r of recs) {
      cellSet.add((Math.floor(r.lat / GRID) + LAT_OFF) * STRIDE + (Math.floor(r.lng / GRID) + LNG_OFF));
    }
    const cells = [...cellSet].sort((a, b) => a - b);

    // Region-wide extent kept for display and debugging only — the loader uses `cells`.
    let s = 90, w = 180, n = -90, e = -180;
    for (const r of recs) {
      if (r.lat < s) s = r.lat; if (r.lat > n) n = r.lat;
      if (r.lng < w) w = r.lng; if (r.lng > e) e = r.lng;
    }

    const file = `public-${key}-locations.js`;
    const body = '(window.usPublicLocations = window.usPublicLocations || []).push(\n'
      + recs.map(r => JSON.stringify(r)).join(',\n')
      + '\n);\n';
    if (!DRY) fs.writeFileSync(file, body);

    manifest.push({
      region: key, label: meta.label, file,
      count: recs.length,
      bytes: body.length,
      bbox: [Number(s.toFixed(4)), Number(w.toFixed(4)), Number(n.toFixed(4)), Number(e.toFixed(4))],
      grid: GRID,
      cells,
    });
    console.log(`  ${key.padEnd(14)} ${String(recs.length).padStart(6)} records  ${(body.length / 1048576).toFixed(2)} MB  ${cells.length} cell(s)`);
  }

  if (!DRY) {
    /* One region per line rather than JSON.stringify(x, null, 2). Pretty-printing puts every
     * cell integer on its own line, which doubled the manifest from 46 KB to 91 KB — and this
     * is the one file that loads on EVERY page view, whether or not anyone opens the layer.
     * Per-line keeps it diffable without paying for it. */
    fs.writeFileSync('public-toilets-manifest.js',
      'window.publicToiletManifest = [\n'
      + manifest.map(m => JSON.stringify(m)).join(',\n')
      + '\n];\n');
  }

  const total = manifest.reduce((a, m) => a + m.count, 0);
  console.log(`\n${total} record(s) across ${manifest.length} region file(s)`);
  console.log('dropped:', Object.entries(DROP).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('  ') || 'nothing');
  if (DRY) console.log('\n--dry: nothing written');
}

main();
