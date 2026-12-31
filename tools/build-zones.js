#!/usr/bin/env node
/* build-zones.js — the time zone map inside hours.js (between the ZONES markers).
 *
 *   npm i --no-save geo-tz && node tools/build-zones.js
 *
 * A place's hours are in its own local time, and no record carries a time zone. The state isn't enough
 * (14 states are split, and a few records carry the wrong one), so this goes by position: a quarter-degree
 * grid over the US, from geo-tz's boundaries (OpenStreetMap, ODbL). Zones that keep the same clock are
 * one zone here (Detroit is New_York). A square with a boundary running through it is left out: there the
 * app falls back to the phone's clock if the phone is near, and says nothing if it isn't.
 * Boundaries change every few years; run this again if one does. Not part of any nightly job. */
const fs = require('fs'), path = require('path');
const { find } = require('geo-tz');
const G = 0.25, LAT0 = 17, LAT1 = 72, LNG0 = -180, LNG1 = -64, N = 6;
const PREFER = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'America/Adak', 'Pacific/Honolulu', 'America/Puerto_Rico'];
const sig = {};
const sign = (z) => sig[z] || (sig[z] = Array.from({ length: 24 }, (_, i) => new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'longOffset' }).formatToParts(new Date(Date.UTC(2026, 9 + i, 15, 12))).find((p) => p.type === 'timeZoneName').value).join());
const of = {}; PREFER.forEach((z) => { of[sign(z)] = z; });
const zones = [], idx = (z) => { let i = zones.indexOf(z); if (i < 0) { zones.push(z); i = zones.length - 1; } return i; };
const rows = []; let mixed = 0;
for (let r = 0; r < (LAT1 - LAT0) / G; r++) {
  let out = '', prev = '', run = 0;
  const flush = () => { if (run) out += prev + run.toString(36) + '.'; };
  for (let c = 0; c < (LNG1 - LNG0) / G; c++) {
    const seen = new Set();
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (const z of find(LAT0 + (r + i / N) * G, Math.max(-179.999, LNG0 + (c + j / N) * G))) if (!z.startsWith('Etc/')) seen.add(of[sign(z)] || (of[sign(z)] = z));
    let ch;
    if (!seen.size) ch = prev || '-';                       // open water: same as its neighbour, which keeps the rows short
    else if (seen.size > 1) { ch = '-'; mixed++; }
    else ch = String.fromCharCode(97 + idx([...seen][0]));
    if (ch === prev) run++; else { flush(); prev = ch; run = 1; }
  }
  flush(); rows.push(out.slice(0, -1));
}
const F = path.join(__dirname, '..', 'hours.js'), s = fs.readFileSync(F, 'utf8');
const body = `/*ZONES*/ var GRID = ${JSON.stringify({ g: G, lat: LAT0, lng: LNG0, zones, rows })}; /*END*/`;
fs.writeFileSync(F, s.replace(/\/\*ZONES\*\/[\s\S]*?\/\*END\*\//, () => body));
console.log(`${zones.length} zones, ${mixed} squares on a boundary, ${(body.length / 1024).toFixed(1)} KB`);
