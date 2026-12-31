#!/usr/bin/env node
/* hours.js: past midnight, other time zones, clock changes, unknown hours; and that the guide pages run
 * the same rules as the app. node tools/test-hours.js */
const path = require('path'), fs = require('fs');
const H = require('../hours.js'), O = require('../hours-osm.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok    ' : '  FAIL  ') + m); if (!c) bad++; };
const D = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// open? for a store at a position, at a UTC moment, the way app.js asks (placeVerdict)
const open = (h, lat, lng, utc) => { const at = H.clock(H.zoneAt(lat, lng), Date.parse(utc)); return H.verdict((off) => (typeof h === 'string' || h == null ? h : h[D[(at.day + 7 + off) % 7]]), at); };
const NY = [42.65, -73.75], LA = [34.05, -118.24], PHX = [33.45, -112.07], CHI = [41.88, -87.63], HNL = [21.31, -157.86], PENS = [30.42, -87.22], ELP = [31.76, -106.49], ANC = [61.2, -149.9];

console.log('time zones');
const z = (p) => H.zoneAt(...p);
ok(z(NY) === 'America/New_York' && z(CHI) === 'America/Chicago' && z(LA) === 'America/Los_Angeles' && z(HNL) === 'Pacific/Honolulu' && z(ANC) === 'America/Anchorage' && z(PHX) === 'America/Phoenix', 'the obvious ones');
ok(z(PENS) === 'America/Chicago' && z(ELP) === 'America/Denver', 'split states: Pensacola is Central, El Paso is Mountain');
ok(H.zoneAt(51.5, -0.1) === '' && H.zoneAt(NaN, 1) === '' && H.zoneAt('42.65', '-73.75') === 'America/New_York', 'London and nonsense have none; positions stored as text work');
ok(open('0800-1700', ...NY, '2026-12-31T14:00Z').open === true && open('0800-1700', ...LA, '2026-12-31T14:00Z').open === false, '9 AM in Albany is 6 AM in Los Angeles: one open, one not');

console.log('past midnight');
const wk = { sun: '0800-2000', mon: '0800-2000', tue: '0800-2000', wed: '0800-2000', thu: '0800-2000', fri: '1800-0200', sat: '1000-2300' };
let v = open(wk, ...NY, '2027-01-02T06:00Z');                    // Saturday 1 AM
ok(v.open === true && v.until === 200 && v.code === '1800-0200', 'Friday 6 PM to 2 AM, at 1 AM Saturday: open until 2, showing Friday\u2019s hours');
ok(open(wk, ...NY, '2027-01-02T07:30Z').open === false, 'at 2:30 AM: closed');
ok(open(wk, ...NY, '2027-01-01T06:00Z').open === false, 'at 1 AM Friday (Thursday closes at 8 PM): closed, though Friday\u2019s hours run past midnight');
ok(open({ ...wk, sat: 'closed' }, ...NY, '2027-01-02T06:00Z').open === true, 'closed on Saturday, still open at 1 AM from Friday');
ok(open('2200-0600', ...NY, '2027-01-02T04:00Z').open === true && open('2200-0600', ...NY, '2027-01-02T10:00Z').open === true && open('2200-0600', ...NY, '2027-01-02T12:00Z').open === false, 'the same overnight window every day');
ok(open('0600-0000', ...NY, '2027-01-02T04:30Z').open === true && open('0600-2400', ...NY, '2027-01-02T04:30Z').open === true && open('0600-0000', ...NY, '2027-01-02T05:30Z').open === false, '"until 0000" is midnight tonight');

console.log('clock changes');
ok(open('0300-0500', ...NY, '2027-03-14T07:30Z').open === true && open('0100-0300', ...NY, '2027-03-14T06:59Z').open === true && open('0100-0300', ...NY, '2027-03-14T07:00Z').open === false, 'spring: 2 AM does not exist, 3 AM comes at once');
ok(open('0100-0200', ...NY, '2026-11-01T05:30Z').open === true && open('0100-0200', ...NY, '2026-11-01T06:30Z').open === true && open('0100-0200', ...NY, '2026-11-01T07:00Z').open === false, 'autumn: 1 AM happens twice, open for both');
ok(open('0900-1700', ...PHX, '2026-07-01T16:30Z').open === true && open('0900-1700', ...[39.74, -104.99], '2026-07-01T15:30Z').open === true && open('0900-1700', ...PHX, '2026-07-01T15:30Z').open === false, 'Arizona does not change its clocks: an hour behind Denver in July');

console.log('unknown stays unknown');
for (const h of [null, undefined, '', 'call ahead', '9-5', {}]) ok(open(h && typeof h === 'object' ? { mon: '24' } : h, ...NY, '2027-01-02T15:00Z').open === null, JSON.stringify(h) + ': neither open nor closed');
ok(open('24', ...LA, '2027-01-02T15:00Z').open === true && open('closed', ...LA, '2027-01-02T15:00Z').open === false, '"24" and "closed" need no clock');

console.log('sunrise and sunset, from another time zone');
const sun = (p, y, m, d) => O.todayDetail('sunrise-sunset', { date: new Date(y, m - 1, d, 12), lat: p[0], lng: p[1], solarOk: true, clock: (ms) => H.clock(H.zoneAt(...p), ms) }).value;
const near = (a, b) => Math.abs(Math.floor(a / 100) * 60 + a % 100 - Math.floor(b / 100) * 60 - b % 100) <= 6;
let [r, s] = sun(LA, 2026, 6, 21).split('-').map(Number); ok(near(r, 542) && near(s, 2008), `Los Angeles, June 21: ${r}-${s}`);
[r, s] = sun(NY, 2026, 12, 21).split('-').map(Number); ok(near(r, 721) && near(s, 1625), `Albany, December 21: ${r}-${s}`);

console.log('one set of rules');
const gen = fs.readFileSync(path.join(__dirname, '../generate-static-pages.js'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), core = fs.readFileSync(path.join(__dirname, '../hours.js'), 'utf8');
ok(/BRHours\.verdict\(/.test(gen) && /HOURS_JS \+ GUIDE_JS/.test(gen), 'the guide pages use hours.js');
ok((app.match(/getHours\(\) \* 100/g) || []).length === 0 && /BRH\.verdict\(/.test(app), 'the app has no second copy');
ok(core.length > 5000 && /var GRID = \{/.test(core), 'the time zone map is in it');
console.log(bad ? `\n${bad} failed` : '\nall hours checks passed'); process.exit(bad ? 1 : 0);
