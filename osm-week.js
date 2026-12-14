/* osm-week.js — an OpenStreetMap opening_hours value baked into a fixed week.
 *
 *   const { bakeWeek } = require('./osm-week.js');
 *   bakeWeek('Mo-Fr 08:00-17:00', lat, lng)
 *     -> { hrs: '', hours: { mon:'0800-1700', ..., sat:'closed', sun:'closed' }, ... }
 *
 * The same rules build-dunkin.js and build-starbucks.js use (they keep their own copies), with
 * one difference for public restrooms: a SEASONAL value is not baked to one week (those builders
 * bake mid-March and note it — a park bathroom would show March's answer all year). It comes back
 * as hrs "season" and the app reads it for the real date; see seasonalYear().
 *
 * Sunrise/sunset values are not baked to a fixed clock time (it would be wrong for half the
 * year); they come back as hrs "solar" and the app works out each day's times. A day a rule names but the parser cannot express stays unknown, never closed.
 */
'use strict';
const OsmHours = require('./hours-osm.js');

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const OSM_DAYS = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 };
const REF_SUNDAY = new Date(Date.UTC(2026, 2, 15, 12, 0, 0)); // Sun 2026-03-15

function isSeasonal(raw){
  return /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|winter|summer|spring|fall|autumn|season(al)?)\b/i.test(raw)
    || /\bPH\b|\bSH\b/.test(raw);   // public / school holidays: rule changes on dates we don't model
}

// Weekdays the value's rules name; null when the day selectors can't be read.
function coveredDays(raw){
  const covered = new Set();
  for(const rule of String(raw).split(';').map(s => s.trim()).filter(Boolean)){
    const m = rule.match(/^([A-Za-z][A-Za-z,\- ]*?)\s+(?=\d|off|closed|sunrise|sunset|dawn|dusk)/i);
    if(!m){
      if(/^\d/.test(rule) || /^24\/7$/.test(rule)){ for(let d = 0; d < 7; d++) covered.add(d); continue; }
      return null;
    }
    for(const part of m[1].split(',').map(s => s.trim().toLowerCase())){
      const range = part.split('-').map(s => s.trim());
      if(!range.every(t => t in OSM_DAYS)) return null;
      if(range.length === 1){ covered.add(OSM_DAYS[range[0]]); continue; }
      if(range.length !== 2) return null;
      for(let d = OSM_DAYS[range[0]], i = 0; i < 7; d = (d + 1) % 7, i++){
        covered.add(d);
        if(d === OSM_DAYS[range[1]]) break;
      }
    }
  }
  return covered;
}

/* Returns null unless every day of the week comes out known (a time window, "24" or "closed").
 * A partly-known week is left alone: the card already shows the raw text, and a status built on
 * half a week is the kind of guess the app promises not to make. */
function bakeWeek(raw, lat, lng){
  raw = String(raw || '').trim();
  if(!raw) return null;
  if(isSeasonal(raw)) return seasonalYear(raw, lat, lng);
  const covered = coveredDays(raw);
  /* Per day: a fixed value if the parser gives one without sun times; "solar" if it needs
   * sunrise/sunset/dawn/dusk (the app works those out each day for the place's latitude, with
   * hours-osm.js); "closed" for a day no rule names; otherwise the whole value stays unknown. */
  const out = {};
  for(let i = 0; i < 7; i++){
    const d = new Date(REF_SUNDAY.getTime() + i * 86400000);
    const fixed = OsmHours.todayDetail(raw, { date: d, lat, lng, solarOk: false }).value;
    if(fixed !== null && fixed !== undefined){ out[DAY_KEYS[i]] = fixed; continue; }
    const sun = OsmHours.todayDetail(raw, { date: d, lat, lng, solarOk: true }).value;
    if(sun){ out[DAY_KEYS[i]] = 'solar'; continue; }
    if(covered && !covered.has(i)){ out[DAY_KEYS[i]] = 'closed'; continue; }
    return null;                                  // a named day we can't express -> leave unknown
  }
  const vals = DAY_KEYS.map(k => out[k]);
  if(vals.every(v => v === 'closed')) return null;   // "closed" alone is usually a stale tag
  const uniform = vals.every(v => v === vals[0]);
  return uniform ? { hrs: vals[0], hours: null } : { hrs: '', hours: out };
}

/* Seasonal values ("Apr-Oct 08:00-20:00", "Mo-Su 08:00-20:00; Nov-Mar off").
 *
 * Nothing fixed is stored: hrs "season" tells the app to read the raw text for the actual date
 * (hours-osm.js). In OpenStreetMap's opening_hours a date no rule covers is CLOSED, so out of
 * season the app says "Closed for the season" and when it reopens.
 *
 * That reading is only safe when the parser understands the value completely, because the parser
 * also returns "nothing" for a day it could not express. So it is used only when:
 *   - the value has no split windows ("08:00-12:00,13:00-17:00") — the main cause of a day the
 *     parser can name but not express;
 *   - no free text, holidays (PH/SH) or "unknown";
 *   - and at least one day of the year comes out open.
 * Otherwise the place stays unknown. */
function seasonalYear(raw, lat, lng){
  if(/"|\bPH\b|\bSH\b|unknown|\d\s*,\s*\d|-\d{1,2}:\d{2}\s*,/i.test(raw)) return null;
  let open = 0;
  for(let i = 0; i < 365; i += 3){
    const d = new Date(Date.UTC(2026, 0, 1, 12) + i * 86400000);
    const v = OsmHours.todayDetail(raw, { date: d, lat, lng, solarOk: true }).value;
    if(v && v !== 'closed') open++;
  }
  return open ? { hrs: 'season', hours: null } : null;
}

module.exports = { bakeWeek, isSeasonal, coveredDays };
