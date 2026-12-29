#!/usr/bin/env node
/* restore-nyc-public.js — put back the NYC public restroom details lost in commit 623f0ebd12.
 *
 * WHAT HAPPENED. On Jul 29 2026 b22005631f uploaded nyc-public-locations.js enriched from NYC Open
 * Data (hours, seasonal, closed, changing tables, ADA level). The same day 623f0ebd12 replaced the
 * file with one built outside the repo on an OLDER copy (the Jul 28 file from 02732186fe): its 747
 * shared records are identical to Jul 28 outside metroInfo/wheelchair/n, so every enrichment was
 * lost, and its own "0 live records altered" check compared against that stale copy.
 *
 *   node tools/restore-nyc-public.js --old <b22005631f file> --opendata <i7jb-7jku.json>
 *        [--asof YYYY-MM-DD] [--overrides <public/overrides REST json>] [--write]
 *
 * Precedence for each record, per field:
 *   1. hours an admin or the community set (meta.hrsSrc admin/community/override, or an hours
 *      override in Firestore public/overrides) are never touched;
 *   2. the current NYC Open Data row matched to the record (newest source);
 *   3. hours already in the file from a later bake (meta.hrsSrc "osm") are kept;
 *   4. the Jul 29 enriched record (b22005631f), matched by meta.srcId, else by position.
 * Nothing is invented: hours that can't be read exactly are left empty with the city's text kept
 * in metroInfo.hoursRaw, so the card shows "Hours unknown · listed as …".
 */
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const WRITE = args.includes('--write');
const FILE = path.join(__dirname, '..', 'nyc-public-locations.js');
const OLD = opt('--old'), OD = opt('--opendata'), OVR = opt('--overrides');
const ASOF = opt('--asof') || new Date().toISOString().slice(0, 10);
if(!OLD || !OD){ console.error('usage: --old <file> --opendata <json> [--asof date] [--overrides json] [--write]'); process.exit(1); }

const loadJs = p => { const w = {}; new Function('window', fs.readFileSync(p, 'utf8'))(w); return Object.values(w)[0]; };
const cur = loadJs(FILE), old = loadJs(OLD);
const od = JSON.parse(fs.readFileSync(OD, 'utf8'));
if(!Array.isArray(od) || od.length < 500) { console.error(`Open Data looks incomplete (${od.length} rows) — stopping.`); process.exit(1); }

/* Firestore REST shape: fields.l.mapValue.fields.<id>.mapValue.fields.{hrs,hours} */
const overrideHours = new Set();
if(OVR){
  try{
    const doc = JSON.parse(fs.readFileSync(OVR, 'utf8'));
    const l = (((doc.fields || {}).l || {}).mapValue || {}).fields || {};
    for(const [id, v] of Object.entries(l)){
      const f = ((v.mapValue || {}).fields) || {};
      if(f.hrs || f.hours) overrideHours.add(id);
    }
  }catch(e){ console.error('overrides unreadable: ' + e.message); process.exit(1); }
}
const PROTECTED_SRC = /^(admin|community|override|hourReports|consensus)/i;
const hoursProtected = r => overrideHours.has(String(r.id)) || PROTECTED_SRC.test(String((r.meta && r.meta.hrsSrc) || ''));

const R = 6371000, rad = x => x * Math.PI / 180;
const meters = (a, b, c, d) => { const s = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };

/* ---------- hours from the city's text ---------- */
function t12(s){
  s = s.trim().toLowerCase().replace(/\./g, '');
  if(s === 'midnight' || s === '12 midnight') return '2400';
  if(s === 'noon' || s === '12 noon') return '1200';
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if(!m) return null;
  let h = +m[1]; if(h > 12) return null;
  if(m[3] === 'pm' && h < 12) h += 12;
  if(m[3] === 'am' && h === 12) h = 0;
  return String(h).padStart(2, '0') + (m[2] || '00');
}
function range(s){
  const p = s.split(/\s*(?:-|–|to)\s*/i);
  if(p.length !== 2) return null;
  const a = t12(p[0]), b = t12(p[1]);
  if(!a || !b) return null;
  return a + '-' + (b === '0000' ? '2400' : b);
}
const DAYS = { sunday:'sun', monday:'mon', tuesday:'tue', wednesday:'wed', thursday:'thu', friday:'fri', saturday:'sat' };
/* Returns { hrs } or { hours } or null. Only exact readings: one range every day, "24 Hours", or a
 * full seven-day list (the library format). "8am-4pm, Open later seasonally" is the Parks
 * standard and reads as 8–4, as the Jul 29 file did; the seasonal part is the "seasonal" flag. */
function parseHours(raw){
  if(!raw) return null;
  const t = String(raw).trim();
  if(/^24\s*hours?$/i.test(t) || /^open 24 hours$/i.test(t)) return { hrs: '24' };
  const simple = t.replace(/,\s*open later seasonally$/i, '').replace(/\s+daily$/i, '').trim();
  const one = range(simple);
  if(one) return { hrs: one };
  const lines = t.split(/\n/).map(x => x.trim()).filter(Boolean);
  if(lines.length === 7){
    const out = {};
    for(const ln of lines){
      const m = ln.match(/^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*[:\t ]\s*(.+)$/i);
      if(!m) return null;
      const v = m[2].trim();
      if(/^closed$/i.test(v)){ out[DAYS[m[1].toLowerCase()]] = 'closed'; continue; }
      const r = range(v);
      if(!r) return null;
      out[DAYS[m[1].toLowerCase()]] = r;
    }
    if(Object.keys(out).length !== 7) return null;
    const vals = new Set(Object.values(out));
    return vals.size === 1 && !vals.has('closed') ? { hrs: [...vals][0] } : { hours: out };
  }
  return null;
}
const isOperational = row => String(row.status || '').trim().toLowerCase() === 'operational';
const changingFrom = row => {
  const c = String(row.changing_stations || '').replace(/"/g, '').trim().toLowerCase();
  if(c.startsWith('yes')) return 1;
  if(c === 'no') return 0;
  return null;   // blank or "N/A, restrooms closed": unknown
};
const accessFrom = row => {
  const a = String(row.accessibility || '').trim().toLowerCase();
  if(a === 'fully accessible') return 'accessible';
  if(a === 'not accessible') return 'accessibleNo';
  if(a === 'partially accessible' || a === 'limited accessibility') return 'accessibleLimited';
  return null;
};

/* ---------- match current records to Open Data rows ---------- */
const ODMATCH_M = 80;
const odRows = od.map((r, i) => ({ r, i, lat: +r.latitude, lng: +r.longitude })).filter(x => isFinite(x.lat) && isFinite(x.lng));
const pairs = [];
cur.forEach((c, ci) => {
  for(const o of odRows){
    if(Math.abs(o.lat - c.lat) > 0.002 || Math.abs(o.lng - c.lng) > 0.003) continue;
    const d = meters(c.lat, c.lng, o.lat, o.lng);
    if(d <= ODMATCH_M) pairs.push({ ci, oi: o.i, d });
  }
});
pairs.sort((a, b) => a.d - b.d);
const odFor = new Map(), odUsed = new Set();
for(const p of pairs){ if(odFor.has(p.ci) || odUsed.has(p.oi)) continue; odFor.set(p.ci, { row: od[p.oi], d: p.d }); odUsed.add(p.oi); }

/* ---------- match current records to the Jul 29 records ---------- */
const oldById = new Map(old.map(o => [String(o.id), o]));
const oldFor = new Map(), oldUsed = new Set();
cur.forEach((c, ci) => {
  const o = oldById.get(String((c.meta && c.meta.srcId) || ''));
  if(o){ oldFor.set(ci, o); oldUsed.add(o); }
});
cur.forEach((c, ci) => {   // fallback: position, within 15 m, for anything the id didn't catch
  if(oldFor.has(ci)) return;
  let best = null;
  for(const o of old){ if(oldUsed.has(o)) continue; const d = meters(c.lat, c.lng, o.lat, o.lng); if(d <= 15 && (!best || d < best.d)) best = { o, d }; }
  if(best){ oldFor.set(ci, best.o); oldUsed.add(best.o); }
});

/* ---------- counts ---------- */
const count = arr => ({
  records: arr.length,
  hours: arr.filter(l => (l.hrs && l.hrs !== 'closed') || l.hours).length,
  seasonal: arr.filter(l => l.seasonal).length,
  closed: arr.filter(l => l.hrs === 'closed').length,
  changing: arr.filter(l => l.osm && l.osm.changing).length,
  accessible: arr.filter(l => l.osm && l.osm.accessible).length,
  accessibleNo: arr.filter(l => l.osm && l.osm.accessibleNo).length,
  accessibleLimited: arr.filter(l => l.osm && l.osm.accessibleLimited).length,
});
const before = count(cur);

/* ---------- apply ---------- */
const stat = { fromOpenData: 0, fromJul29: 0, hoursKeptProtected: 0, hoursKeptOsm: 0, hoursRawOnly: 0, neither: 0 };
const setAccess = (r, key) => {
  r.osm = r.osm || {};
  delete r.osm.accessible; delete r.osm.accessibleNo; delete r.osm.accessibleLimited;
  if(key) r.osm[key] = 1;
};
cur.forEach((r, ci) => {
  const m = odFor.get(ci), o = oldFor.get(ci);
  const prot = hoursProtected(r);
  if(m){
    const row = m.row;
    stat.fromOpenData++;
    r.meta = { ...(r.meta || {}), dataSource: 'NYC Open Data (Public Restrooms, i7jb-7jku)', lastVerified: ASOF,
      nycName: row.facility_name || undefined };
    // open / closed / hours
    if(!prot){
      if(!isOperational(row)){
        delete r.hours; r.hrs = 'closed'; r.meta.hrsSrc = 'nyc_opendata'; r.meta.nycStatus = row.status;
      } else {
        delete r.meta.nycStatus;
        const p = parseHours(row.hours_of_operation);
        if(p){
          delete r.hours; r.hrs = p.hrs || '';
          if(p.hours) r.hours = p.hours;
          r.meta.hrsSrc = 'nyc_opendata';
        } else if(r.hrs === 'closed'){
          r.hrs = '';   // operational now: the old closed mark no longer holds
        } else if((r.hrs || r.hours) && r.meta.hrsSrc === 'osm'){
          stat.hoursKeptOsm++;
        } else if(row.hours_of_operation){
          stat.hoursRawOnly++;
        }
      }
      if(row.hours_of_operation){ r.metroInfo = { ...(r.metroInfo || {}), hoursRaw: String(row.hours_of_operation).trim() }; }
    } else stat.hoursKeptProtected++;
    // seasonal
    if(row.open === 'Seasonal') r.seasonal = true; else if(row.open === 'Year Round') delete r.seasonal;
    // changing table
    const ch = changingFrom(row);
    if(ch === 1){ r.osm = r.osm || {}; r.osm.changing = 1; }
    else if(ch === 0 && r.osm){ delete r.osm.changing; }
    // accessibility
    const ac = accessFrom(row);
    if(ac) setAccess(r, ac);
  } else if(o){
    stat.fromJul29++;
    if(!prot){
      const hasNow = (r.hrs && r.hrs !== '') || r.hours;
      if(o.hrs === 'closed' && !(hasNow && r.meta && r.meta.hrsSrc === 'osm')){ r.hrs = 'closed'; delete r.hours; r.meta = { ...(r.meta || {}), hrsSrc: 'nyc_opendata_jul2026' }; }
      else if(o.hrs && !hasNow){ r.hrs = o.hrs; r.meta = { ...(r.meta || {}), hrsSrc: 'nyc_opendata_jul2026' }; }
      else if(hasNow) stat.hoursKeptOsm++;
      if(o.metroInfo && o.metroInfo.hoursRaw && !(r.metroInfo && r.metroInfo.hoursRaw)) r.metroInfo = { ...(r.metroInfo || {}), hoursRaw: o.metroInfo.hoursRaw };
    } else stat.hoursKeptProtected++;
    if(o.seasonal) r.seasonal = true;
    if(o.osm && o.osm.changing){ r.osm = r.osm || {}; r.osm.changing = 1; }
    const ok = o.osm && (o.osm.accessible ? 'accessible' : o.osm.accessibleNo ? 'accessibleNo' : o.osm.accessibleLimited ? 'accessibleLimited' : null);
    if(ok) setAccess(r, ok);
    r.meta = { ...(r.meta || {}), dataSource: r.meta && r.meta.dataSource || 'NYC Open Data via Jul 2026 import', lastVerified: r.meta && r.meta.lastVerified || '2026-07-29' };
  } else stat.neither++;
  if(r.osm && !Object.keys(r.osm).length) delete r.osm;
  if(r.meta && r.meta.nycName === undefined) delete r.meta.nycName;
});
const after = count(cur);

/* ---------- report ---------- */
console.log(`NYC Open Data rows ${od.length}; matched to our records ${odFor.size} (within ${ODMATCH_M} m, one-to-one)`);
console.log(`Jul 29 records ${old.length}; matched ${oldUsed.size} (by srcId or within 15 m)`);
console.log('per record:', JSON.stringify(stat));
console.log('field            before  after');
for(const k of Object.keys(before)) console.log(`  ${k.padEnd(16)} ${String(before[k]).padStart(5)}  ${String(after[k]).padStart(5)}`);
const unmatchedOld = old.filter(o => !oldUsed.has(o));
console.log(`Jul 29 records with no current match: ${unmatchedOld.length}`);
unmatchedOld.slice(0, 30).forEach(o => console.log(`  ${o.id} @ ${o.lat},${o.lng}`));
const none = cur.filter((r, ci) => !odFor.has(ci) && !oldFor.has(ci));
console.log(`current records with neither source: ${none.length} (left as they are)`);
none.slice(0, 15).forEach(r => console.log(`  ${r.id} @ ${r.lat},${r.lng}`));
// Agreement check: where both sources exist, how often does today's city hours equal July's?
let both = 0, agree = 0;
cur.forEach((r, ci) => { const m = odFor.get(ci), o = oldFor.get(ci); if(!m || !o || !o.hrs || o.hrs === 'closed') return;
  const p = parseHours(m.row.hours_of_operation); if(!p || !p.hrs) return; both++; if(p.hrs === o.hrs) agree++; });
console.log(`sanity: July hours vs today's city hours on the same restroom — ${agree}/${both} identical`);

if(WRITE){
  const head = 'window.nycPublicLocations = [\n';
  fs.writeFileSync(FILE, head + cur.map(r => JSON.stringify(r)).join(',\n') + '\n];\n');
  console.log('wrote nyc-public-locations.js');
}
