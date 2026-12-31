#!/usr/bin/env node
/* Regression test: Bathroom Now must never recommend a restroom reported out of order.
 *
 * Dec 2026: only the 4 closest places were checked, and when all 4 were flagged the same 4 were
 * put back. Now every candidate is checked, closest first in batches of 10 (pickWorkingCandidates
 * in app.js). This drives runBathroomNowFor from Albany with the out-of-order lookup stubbed, so
 * it reads nothing and writes nothing:
 *   - no flags: the answer is from the first batch, no note
 *   - the 4 closest flagged / the 5 closest flagged: the answer is none of them, the card says so
 *   - all 10 of the first batch flagged: the second batch is checked and used
 *   - the closest 30 all flagged: the card says so and shows the next place
 *   - the lookup throws / never answers: still an answer, with a "couldn't check" note
 *   - restroom access checked in person (access-checks.js, or the admin's live override) wins
 *     within 0.3 mi, not beyond; clearing it on the card stops it counting; assumed hours read
 *     "Store likely open"
 * Routing and night mode are stubbed off in those cases so the order is straight-line distance.
 *
 * Then the routed answer, with the real getRoutedOptions and a pretend router. Until Dec 29 2026
 * nothing here let routing succeed, so nobody saw that most good routes were thrown away (since
 * v2.77.3) and that a place no road reaches came back as "0.0 mi".
 *
 *   node tools/test-bathroom-now.mjs   (same env vars as test-deeplinks.mjs)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

let chromium;
try{ ({ chromium } = await import('playwright')); }
catch(e){ ({ chromium } = await import('playwright-core')); }

const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { standingOoo } = createRequire(import.meta.url)(path.join(ROOT, 'functions/derived.js'));
const TYPES = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.webmanifest':'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if(p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if(!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()){ res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;


const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath });
let failed = 0;
const ok = (m) => console.log('  ok    ' + m);
const bad = (m) => { failed++; console.log('  FAIL  ' + m); };
const check = (cond, m) => cond ? ok(m) : bad(m);

/* Answers like OSRM's table service: road distance = 1.3 x straight line, 30 mph. */
/* name: the road the distance table reports; road: what a route from there says, or null for a plain street. */
const router = { mode: 'ok', calls: 0, name: 'State Street', road: null, asked: [] };
function pretendRouter(route, u){
  router.calls++;
  router.asked.push(u.pathname.split('/')[1] + u.search);
  if(router.mode === 'down') return route.fulfill({ status: 503, body: '' });
  if(u.pathname.startsWith('/route/')){
    const r = router.road;
    if(r === 'down') return route.fulfill({ status: 503, body: '' });
    const steps = [{ ref: (r || {}).ref || '', name: (r || {}).name || 'State Street', maneuver: { type: 'depart', bearing_after: (r || {}).bearing || 0 } },
      { ref: '', name: '', maneuver: { type: r && !r.street ? 'off ramp' : 'turn' }, ...(r && r.exit ? { exits: r.exit } : {}) }];
    return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ code: 'Ok', waypoints: [{ distance: (r || {}).snap || 5 }], routes: [{ legs: [{ steps }] }] }) });
  }
  const pts = u.pathname.split('/').pop().split(';').map(p => p.split(',').map(Number));
  const [x0, y0] = pts[0], rad = Math.PI / 180;
  const metres = pts.map(([x, y]) => Math.hypot((y - y0) * 111320, (x - x0) * 111320 * Math.cos(y0 * rad)) * 1.3);
  const cut = (i) => i > 0 && (router.mode === 'none' || (router.mode === 'first-cut' && i === 1) || (router.mode === 'island' && router.calls === 1));
  // How far each place is from the nearest road the router knows.
  const snap = (i) => i === 1 && router.gap ? router.gap : 5;
  return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ code: 'Ok', sources: [{ name: router.name }], destinations: metres.map((m, i) => ({ distance: snap(i) })),
      distances: [metres.map((m, i) => cut(i) ? null : m)], durations: [metres.map((m, i) => cut(i) ? null : m / 13.4)] }) });
}

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' });
await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
await ctx.route('**/*', async (route) => {
  const u = new URL(route.request().url());
  if(u.origin === BASE) return route.continue();
  if(u.hostname === 'router.project-osrm.org') return pretendRouter(route, u);
  return route.abort();   // Firebase, analytics, tiles: nothing leaves the test
});
const page = await ctx.newPage();
/* A fixed weekday noon in New York. "Open now" decides which places can be recommended, so at
 * night the checked-access cases found no open place nearby and the test failed by the clock
 * (Dec 17, 11:24 PM). Time still runs from there, so the lookup time limit is real. */
await page.clock.install({ time: new Date('2026-12-16T12:00:00-05:00') });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(`${BASE}/`);
await page.waitForFunction(() => typeof runBathroomNowFor === 'function' && typeof markers !== 'undefined');

await page.evaluate(() => {
  window.isNightNow = () => false;
  window.__realOooIds = window.oooHardIds;
  window.__realRoute = window.getRoutedOptions;
  window.getRoutedOptions = async () => { throw new Error('routing off in test'); };
  window.noteVisitCheck = () => {};
  const orig = window.showBathroomNowResult;
  window.showBathroomNowResult = (r, f) => { window.__picked = r.loc.id; return orig(r, f); };
  /* mode: { flag: [ids] } | 'throw' | 'hang' */
  window.__run = async (mode) => {
    window.__picked = null; window.__calls = [];
    window.oooHardIds = async (ids) => {
      window.__calls.push(ids.slice());
      if(mode === 'throw') throw new Error('lookup failed (test)');
      if(mode === 'hang') return new Promise(() => {});
      return new Set(ids.filter(id => mode.flag.includes(id)));
    };
    await runBathroomNowFor({ lat: 42.6526, lng: -73.7562 });   // downtown Albany
    return { picked: window.__picked, calls: window.__calls, card: document.getElementById('nearestInfo').textContent };
  };
});
const run = (mode) => page.evaluate(m => window.__run(m), mode);

console.log('bathroom now: out-of-order');
const base = await run({ flag: [] });
const B0 = base.calls[0] || [];
check(B0.length === 10, `checks the 10 closest in one lookup (got ${B0.length})`);
check(base.picked && B0.includes(base.picked) && !/out of order/i.test(base.card), 'no flags: answer from the closest batch, no note');

const r4 = await run({ flag: B0.slice(0, 4) });
check(r4.picked && !B0.slice(0, 4).includes(r4.picked), 'the 4 closest flagged: none of them is recommended');
check(/Skipped 4 closer places reported out of order/.test(r4.card), 'the card says 4 were skipped');

const r5 = await run({ flag: B0.slice(0, 5) });
check(r5.picked && !B0.slice(0, 5).includes(r5.picked), 'the 5 closest flagged (a flagged fifth): none of them is recommended');

const r10 = await run({ flag: B0 });
const B1 = r10.calls[1] || [];
check(r10.calls.length === 2 && B1.length === 10 && !B1.some(id => B0.includes(id)), 'first batch all flagged: the next 10 are checked');
check(r10.picked && B1.includes(r10.picked), 'and the answer comes from them');

const r30a = await run({ flag: [...B0, ...B1] });
const B2 = r30a.calls[2] || [];
const r30 = await run({ flag: [...B0, ...B1, ...B2] });
const flagged30 = new Set([...B0, ...B1, ...B2]);
check(r30.calls.length === 3, 'stops after 3 lookups');
check(r30.picked && !flagged30.has(r30.picked), 'closest 30 all flagged: shows the next place, not a flagged one');
check(/closest places are all reported out of order/.test(r30.card), 'and says the closest are all reported out of order');

const rt = await run('throw');
check(rt.picked && B0.includes(rt.picked), 'lookup fails: still answers with the closest');
check(/Couldn.t check for out-of-order reports/.test(rt.card), 'and says it could not check');

const t0 = Date.now();
const rh = await run('hang');
check(rh.picked && /Couldn.t check/.test(rh.card) && Date.now() - t0 < 8000, `lookup never answers: answers after the time limit (${((Date.now()-t0)/1000).toFixed(1)}s)`);

console.log('out of order: two people to skip a place');
await page.evaluate(src => { window.__standing = rows => eval('(' + src + ')')(rows, Date.now()); }, `(rows, now) => { const OOO_MS = 24 * 3600e3; ${standingOoo.toString()}; return standingOoo(rows, now); }`);
const two = await page.evaluate(async () => {
  const now = Date.now(), H = 3600000, realFb = window.fb, realIds = window.__realOooIds;
  const rows = {}; const rep = (who, h, cleared) => ({ reporterId: who, ts: now - h * H, cleared: !!cleared });
  // The app's own lookup over public/ooo, written the way the server writes it (standingOoo, functions/derived.js).
  const summary = () => Object.fromEntries(Object.entries(rows).map(([id, r]) => [fsId(id), window.__standing(r)]).filter(([, t]) => t.length));
  window.fb = async () => ({ db: 0, doc: (db, ...p) => p.join('/'), getDoc: async p => ({ exists: () => p === 'public/ooo', data: () => ({ l: summary() }) }) });
  window.oooHardIds = realIds;
  const u = { lat: 42.6526, lng: -73.7562 }, go = async () => { window.__picked = null; await oooSummary(true); await runBathroomNowFor(u); return { id: window.__picked, card: document.getElementById('nearestInfo').innerText, next: !!document.getElementById('bathroom-now-next') }; };
  const base = await go(), id = base.id;
  rows[id] = [rep('a', 2)]; const one = await go();
  rows[id] = [rep('a', 2), rep('a', 1), rep('a', 0.1)]; const sameMan = await go();
  rows[id] = [rep('a', 2), rep('b', 1)]; const both = await go();
  rows[id] = [rep('a', 20), rep('b', 18)]; const both18 = await go();
  rows[id] = [rep('a', 30), rep('b', 1)]; const stale = await go();
  rows[id] = [rep('a', 2), rep('b', 1), rep('b', 0.5, true)]; const took = await go();
  rows[id] = [rep('a', 2), rep('c', 1, true)]; const works = await go();
  const loc = locationsById[id];
  const popup = r => { oooCache[id] = window.__standing(r); const h = ratingSectionInnerHtml(loc, emptyAgg(), emptyVote()); return { stars: /rate-stack/.test(h), still: h.includes('ooo-stillbroken-'), works: h.includes('ooo-working-'), text: h.replace(/<[^>]+>/g, ' ') }; };
  const top = r => { oooCache[id] = window.__standing(r); const h = popupHtml(loc, emptyAgg(), emptyVote()); return (h.match(/data-ooo-top[^>]*>(.*?)<\/div>/s) || [])[1].replace(/<[^>]+>/g, '').trim(); };
  const t = [top([]), top([rep('a', 2)]), top([rep('a', 2), rep('b', 1)])];
  const p0 = popup([]), p1 = popup([rep('a', 2)]), p2 = popup([rep('a', 2), rep('b', 1)]);
  delete oooCache[id]; window.fb = realFb; window.oooHardIds = async () => new Set();
  return { id, base, one, sameMan, both, both18, stale, took, works, p0, p1, p2, t };
});
const NOTE = /Someone reported this out of order/;
check(!NOTE.test(two.base.card) && two.base.next, 'no reports: no note');
check(two.one.id === two.id && /Someone reported this out of order 2 hours ago\. Not sure\? Tap Next option\./.test(two.one.card) && !/Skipped/.test(two.one.card), 'one report: still the answer, with a note');
check(two.sameMan.id === two.id && NOTE.test(two.sameMan.card), 'one person reporting three times is still one report');
check(two.both.id !== two.id && /Skipped 1 closer place reported out of order/.test(two.both.card), 'two people: skipped');
check(two.both18.id !== two.id, 'and it stays skipped all day');
check(two.stale.id === two.id && NOTE.test(two.stale.card), 'a report from yesterday does not count toward two');
check(two.took.id === two.id && !NOTE.test(two.took.card), 'one of the two later says it works: that ends it');
check(two.works.id === two.id && !NOTE.test(two.works.card), "someone says it's working: the note goes");
check(two.p1.stars && two.p1.still && two.p1.works && !/Report out of order/.test(two.p1.text), 'place card, one report: stars stay, with Working and Still broken');
check(two.t[0] === '' && /^Someone reported this out of order 2 hours ago\.$/.test(two.t[1]) && /^2 people reported/.test(two.t[2]), 'place card says so at the top, by the hours');
check(!two.p2.stars && /2 people/.test(two.p2.text) && two.p0.stars && /Report out of order/.test(two.p0.text), 'place card, two people: rating hidden; none: the usual link');

console.log('bathroom now: checked restroom access');
const pv = await page.evaluate(async () => {
  window.oooHardIds = async () => new Set();
  const u = { lat: 42.8142, lng: -73.9396 };   // downtown Schenectady
  await runBathroomNowFor(u); const plain = window.__picked;
  const top = locationsById[plain];
  // The next-closest pilot candidate within 0.3 mi of the plain answer, and one well beyond it.
  const d = l => milesBetween(u.lat, u.lng, l.lat, l.lng);
  const others = seedLocations.filter(l => l.id !== plain && isLocationOpenNow(l) !== false && accessState(l) !== 'unknown').sort((a, b) => d(a) - d(b));
  const near = others.find(l => d(l) - d(top) <= 0.25);
  const far = others.find(l => d(l) - d(top) > 0.6 && d(l) - d(top) < 3);
  const setChecks = (o) => { for(const k of Object.keys(ACCESS_CHECKS)) delete ACCESS_CHECKS[k]; Object.assign(ACCESS_CHECKS, o); };
  setChecks({ [fsId(near.id)]: { state: 'customers', date: '2026-12-18' } });
  await runBathroomNowFor(u); const withNear = window.__picked; const card = document.getElementById('nearestInfo').textContent;
  setChecks({ [fsId(far.id)]: { state: 'open', date: '2026-12-18' } });
  await runBathroomNowFor(u); const withFar = window.__picked;
  // An admin clears the check on the card: the live override beats last night's copy.
  setChecks({ [fsId(near.id)]: { state: 'customers', date: '2026-12-18' } });
  amenityOverrideCache[near.id] = { access: '' };
  await runBathroomNowFor(u); const cleared = window.__picked;
  // An admin sets it on the card today: counts on this device before the bake.
  setChecks({});
  amenityOverrideCache[near.id] = { access: 'key' };
  await runBathroomNowFor(u); const liveSet = window.__picked;
  delete amenityOverrideCache[near.id];
  const pl = seedLocations.find(l => (l.meta || {}).hours_source === 'chain_default' && isLocationOpenNow(l) === true);
  return { plain, near: near.id, withNear, card, far: far.id, withFar, cleared, liveSet, row: pl ? listRowHtml(pl, 1) : '' };
});
check(pv.withNear === pv.near, 'a checked place up to 0.3 mi further wins over an unchecked closer one');
check(/Restroom access checked: Customers only/.test(pv.card) && /hasn.t had its restroom checked/.test(pv.card), 'and the card says why');
check(pv.withFar === pv.plain, 'a checked place well over 0.3 mi further does not');
check(pv.cleared === pv.plain, 'a check cleared on the card stops counting at once');
check(pv.liveSet === pv.near, 'a check set on the card counts at once on that device');
check(!pv.row || /Store likely open · restroom access unverified/.test(pv.row), 'chain-default hours read "Store likely open · restroom access unverified"');

console.log('bathroom now: an admin answering "How do you get in?"');
const ad = await page.evaluate(async () => {
  const loc = locationsById['schdy-erie'];
  const saved = [];
  window.saveMyVote = async () => true;
  window.saveAmenityOverride = async (id, key, val) => { saved.push([id, key, val]); return true; };
  window.refreshCommunityBlock = () => {}; window.refreshVoteViews = () => {};
  myVoteCache[loc.id] = emptyVote();
  delete amenityOverrideCache[loc.id];
  window.isMapAdmin = () => false;
  await recordAccessAnswer(loc, 'customers');
  const asUser = { saved: saved.length, checked: !!verifiedAccess(loc) };
  window.isMapAdmin = () => true;
  await recordAccessAnswer(loc, 'key');
  const asAdmin = { saved: JSON.stringify(saved), checked: JSON.stringify(verifiedAccess(loc)) };
  await removeMyAnswer(loc, 'access'); await new Promise(r => setTimeout(r, 50));
  const removed = { last: JSON.stringify(saved[saved.length - 1]), checked: !!verifiedAccess(loc) };
  return { asUser, asAdmin, removed };
});
check(ad.asUser.saved === 0 && !ad.asUser.checked, "a regular user's answer stays a vote");
check(/schdy-erie","access","key"/.test(ad.asAdmin.saved) && /"state":"key"/.test(ad.asAdmin.checked), "an admin's answer counts as checked at once");
check(/"access",""/.test(ad.removed.last) && !ad.removed.checked, "removing it clears the check");

console.log('bathroom now: the driving route');
const drive = async (mode, at) => {
  router.mode = mode; router.calls = 0;
  const r = await page.evaluate(async (u) => {
    window.oooHardIds = async () => new Set();
    window.getRoutedOptions = window.__realRoute;
    const box = document.getElementById('nearestInfo'); box.innerHTML = ''; window.__picked = null; window.__sent = null;
    const inner = window.getRoutedOptions;
    window.getRoutedOptions = async (user, c) => { window.__sent = c.map(l => l.id); return inner(user, c); };
    await runBathroomNowFor(u);
    return { picked: window.__picked, sent: window.__sent, card: box.textContent, search: !!document.getElementById('nowSearchInstead'),
      button: document.getElementById('locateBtn')?.disabled };
  }, at);
  return { ...r, calls: router.calls };
};
const ALBANY = { lat: 42.6526, lng: -73.7562 };
const CITIES = { Albany: ALBANY, Schenectady: { lat: 42.8142, lng: -73.9396 }, Denver: { lat: 39.7392, lng: -104.9903 }, Columbus: { lat: 39.9612, lng: -82.9988 }, Omaha: { lat: 41.2565, lng: -95.9345 } };
for(const [name, at] of Object.entries(CITIES)){
  const r = await drive('ok', at);
  check(r.picked && r.calls === 1 && /Closest (open )?bathroom|Best bathroom/.test(r.card) && /\d mi · \d+ min drive/.test(r.card) && !/straight-line/.test(r.card), `${name}: a good route is used, with miles and minutes`);
}
const cut = await drive('first-cut', ALBANY);
check(cut.picked && cut.picked !== cut.sent[0] && !/\b0\.0 mi · 0 min/.test(cut.card), 'a place no road reaches is never the answer at "0.0 mi"');
const none = await drive('none', ALBANY);
check(none.picked && /in a straight line. We found no road to it/.test(none.card) && !/min drive/.test(none.card), 'no road to any of them: one within a mile is shown, saying there is no road to it');
const island = await drive('island', ALBANY);
check(island.picked && island.calls === 2 && /min drive/.test(island.card), 'no road to the ten closest, but one to the next: that one is the answer');
const bay = await drive('none', { lat: 42.70, lng: -73.42 });
check(!bay.picked || /in a straight line/.test(bay.card), 'no road and more than a mile off: not offered as a drive');
router.gap = 400; const trail = await drive('ok', ALBANY); router.gap = 1500; const far = await drive('ok', ALBANY); router.gap = 0;
const plain = await drive('ok', ALBANY);
check(far.picked !== far.sent[0] && plain.picked === far.sent[0], 'the road stops nearly a mile short of the closest: another one is the answer');
check(!!trail.picked, 'and 400 m on foot from the road just counts as part of the way');
const sea = await drive('none', { lat: 41.9, lng: -69.3 });   // off Cape Cod
check(!sea.picked && /reach by road/.test(sea.card) && sea.search && sea.button === false, 'no road and nothing close: says so and offers a search');
const london = await drive('ok', { lat: 51.5072, lng: -0.1276 });
check(!london.picked && london.calls === 0 && /within 100 miles/.test(london.card) && london.search && london.button === false, 'nothing within 100 miles: says so, offers a search, asks no router');
const down = await drive('down', ALBANY);
check(down.picked && /straight-line/.test(down.card), 'router down: straight-line answer, marked as such');
const order = await page.evaluate(() => {
  const real = window.isLocationOpenNow; window.isLocationOpenNow = l => l.o;
  const o = (id, distanceMiles, o) => ({ loc: { id, o }, distanceMiles });
  const ids = (l) => openFirst(l).map(x => x.loc.id).join('');
  const out = { city: ids([o('u', .1, null), o('a', .6, true)]), cityFar: ids([o('u', .05, null), o('a', 1, true)]),
    rural: ids([o('u', 2, null), o('a', 4, true)]), ruralFar: ids([o('u', 8, null), o('a', 14, true)]),
    many: ids([o('c', .05, false), o('b', 2.4, true), o('u', 1, null), o('a', 2, true), o('v', 8, null), o('d', 6, true)]), open: ids([o('b', 40, true), o('a', 30, true)]) };
  const hr = window.hourAt; window.hourAt = () => 6; out.dawn = ids([o('u', .05, null), o('a', 1.9, true)]); out.dawnFar = ids([o('u', .05, null), o('a', 3, true)]);
  window.hourAt = hr;
  window.isLocationOpenNow = real; return out;
});
check(order.city === 'au' && order.rural === 'au', 'a known-open place goes ahead of unknown hours for a sensible detour');
check(order.cityFar === 'ua', 'but not a mile away when the other is right there');
check(order.ruralFar === 'ua', 'and never for more than 5 extra miles');
check(order.dawn === 'au' && order.dawnFar === 'ua', 'early and late, an open place up to about 2 miles off wins over unknown hours');
check(order.many === 'abudvc' && order.open === 'ab', 'the rest stay closest first, closed last');

/* Who may use it. Until v2.90.3 any access word the app didn't know counted as public, so dorms and
 * staff rooms were offered, and the answer card never said "customers only". */
/* On an interstate. The table gives most interstates no name, so until Dec 29 2026 a driver on I-80 at
 * Cozad, NE was sent to a Casey's 9.5 mi off instead of the rest area 4 mi ahead. */
console.log('bathroom now: on the highway');
{
  // I-40 near Kingman, AZ: the westbound Haviland Rest Area 2 mi ahead, a 24-hour Pilot 3.6 mi off, both open.
  const I40 = { lat: 34.8195, lng: -114.1107 }, west = { ref: 'I 40;US 66 Hist', bearing: 290 };
  await page.evaluate(() => Promise.all(storeRegionsNear(34.82, -114.11, 25).map(loadStoreRegion)));
  const on = async (set, at) => { Object.assign(router, { name: '', road: null, asked: [] }, set); const r = await drive(set.mode || 'ok', at || I40);
    r.asked = router.asked; r.rest = await page.evaluate(id => !!id && isRestArea(locationsById[id]), r.picked); return r; };
  const a = await on({ road: west });
  check(a.rest && /Rest area ahead of you on I-40/.test(a.card), 'no speed, no road name: the router is asked, and the answer is the rest area ahead');
  const b = await on({ road: null });
  check(b.picked && !b.rest && !/ahead of you/.test(b.card), 'the same spot on a plain street: the store, not the rest area it cannot reach');
  const c = await on({ name: 'Plum Creek Parkway' });
  check(c.picked && !c.rest, 'a street called Parkway is not a highway');
  const c2 = await on({ road: { ...west, snap: 80 } });
  check(c2.picked && !c2.rest, 'nor is a parking lot 80 m from one');
  const c3 = await on({ road: { ref: 'I 40 Business', bearing: 290, street: true } });
  check(c3.picked && !c3.rest && !/I-40/.test(c3.card), 'nor "I 40 Business", a town street');
  const d = await on({ road: 'down' });
  check(d.picked && /min drive/.test(d.card), 'the road lookup fails: still a routed answer');
  const e = await on({ road: west }, { ...I40, speed: 30, heading: 290 });
  check(e.rest && e.asked.some(x => /^table.*bearings=290,60;/.test(x)), 'with a heading, the router starts from the right side of the road');
  const f = await on({ road: { ...west, bearing: 125 } }, { ...I40, speed: 30, heading: 125 });
  const wrongWay = await page.evaluate(id => /westbound/i.test((locationsById[id] || {}).n || ''), f.picked);
  check(f.picked && !wrongWay, 'heading east: not the westbound rest area');
  const g = await on({ mode: 'down', road: west }, { ...I40, speed: 30, heading: 290 });
  check(g.rest && /straight-line/.test(g.card), 'no signal, heading known: the rest area ahead, marked straight-line');
  const h = await on({ road: { ref: 'I 90', bearing: 100, exit: '5' } }, { lat: 42.6805, lng: -73.7790 });
  const exit = await page.waitForFunction(() => /Take exit 5 from I-90/.test((document.getElementById('now-road') || {}).textContent || ''), null, { timeout: 5000 }).then(() => true, () => false);
  check(h.picked && !h.rest && exit, 'a stop off the highway says which exit to take');
  await page.evaluate(() => { window.__mode = travelMode; travelMode = 'foot'; });
  await on({ road: west }, I40); const foot = router.asked.filter(x => x.startsWith('route')).length;
  await page.evaluate(() => { travelMode = window.__mode; });
  check(foot === 0, 'on foot nobody asks about highways');
  const w = await page.evaluate(async () => {
    const real = navigator.geolocation, at = Date.now(), fix = (lat, ms) => ({ timestamp: at + ms, coords: { latitude: lat, longitude: -99, accuracy: 8, heading: null, speed: null } });
    const fake = list => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { clearWatch(){}, watchPosition: ok => { list.forEach(([p, ms]) => setTimeout(() => ok(p), ms)); return 1; } } });
    const user = { lat: 40, lng: -99, fix: { at, accuracy: 8 } };
    fake([[fix(40.0001, 500), 20], [fix(39.9994, 2200), 60]]); const moving = await watchHeading(user, 800);
    fake([[fix(40.00005, 500), 20]]); const parked = await watchHeading(user, 300);
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: real });
    return { moving, parked };
  });
  check(w.moving && Math.abs(w.moving.heading - 180) < 1 && w.moving.speed > 20, 'a moving car with no heading is watched for a moment: south, at highway speed');
  check(w.parked === null, 'and a parked one has none');
  Object.assign(router, { name: 'State Street', road: null, mode: 'ok' });
}

console.log('bathroom now: who may use it');
const who = await page.evaluate(async () => {
  const mk = (access, extra) => ({ id: 't-' + access, n: 'Test', lat: 42.6527, lng: -73.7563, chain: 'usPublic', metroInfo: { access }, osm: {}, meta: {}, hrs: '24', ...extra });
  const states = {};
  for(const a of ['', 'yes', 'permissive', 'public', 'customer', 'customers', 'residents', 'students;employees', 'students and faculty', 'staff', 'employees', 'guests', 'members', 'passengers', 'school', 'restricted', 'private', 'no', 'key', 'code', 'Text or scan QR CODE', 'destination', 'seasonal', 'visitors', 'something new'])
    states[a] = accessState(mk(a));
  states.store = accessState({ id: 's', chain: 'stewarts' });
  const run = async (loc) => { seedLocations.push(loc); locationsById[loc.id] = loc; addMarker(loc); window.__picked = null;
    window.oooHardIds = async () => new Set(); window.getRoutedOptions = async () => { throw new Error('off'); };
    await runBathroomNowFor({ lat: 42.6527, lng: -73.7563 });
    const out = { picked: window.__picked === loc.id, card: document.getElementById('nearestInfo').textContent, row: listRowHtml(loc, .1), badge: accessBadge(loc, true), hidden: isConfirmedNoRestroom(loc) };
    seedLocations.splice(seedLocations.indexOf(loc), 1); return out; };
  const dorm = mk('residents'), shop = mk('customer', { chain: 'dunkin' }), keyed = mk('key'), open = mk('yes');
  const r = { states, dorm: await run(dorm), shop: await run(shop), keyed: await run(keyed), open: await run(open), park: await run(mk('customer', { id: 't-park' })) };
  const lead = window.communityLeading; window.communityLeading = (l, k) => k === 'access' ? ['customers', 3] : lead(l, k); r.told = entryNoteText(shop); window.communityLeading = lead;
  amenityOverrideCache[dorm.id] = { access: 'open' };       // an admin went and it is open to anyone
  r.dormChecked = isConfirmedNoRestroom(dorm); delete amenityOverrideCache[dorm.id];
  r.real = seedLocations.filter(l => l.metroInfo && /resident|student|employee|staff|guest|passenger|member/.test(l.metroInfo.access || '')).length;
  return r;
});
const S = who.states;
check(['yes', 'permissive', 'public', 'store'].every(k => S[k] === 'public'), 'only words that mean open to anyone count as public');
check(['residents', 'students;employees', 'students and faculty', 'staff', 'employees', 'guests', 'members', 'passengers', 'school', 'restricted', 'private', 'no'].every(k => S[k] === 'restricted'), 'residents, students, staff, guests and the like are restricted');
check(S.customer === 'customer' && S.customers === 'customer' && S.key === 'key' && S.code === 'key' && S['Text or scan QR CODE'] === 'key', 'customers, key and code are read as such');
check(['', 'destination', 'seasonal', 'visitors', 'something new'].every(k => S[k] === 'unknown'), 'a word it does not know is unknown, never public');
check(!who.dorm.picked && who.dorm.hidden && /Not open to the public/.test(who.dorm.badge) && /residents/.test(who.dorm.badge), 'a dorm bathroom is never the answer, is off the map, and its card says why');
check(who.dormChecked === false, 'unless someone checked and it is open');
check(who.shop.picked && /Usually customers only\. Not confirmed at this one/.test(who.shop.card) && /Usually customers only/.test(who.shop.row) && /not confirmed here/.test(who.shop.badge), 'a chain store: usually customers only, and not confirmed there (card, list, details)');
check(who.park.picked && /Listed as customers only\. You may need to buy something/.test(who.park.card) && /Listed as customers only/.test(who.park.badge) && !/Usually/.test(who.park.row + who.park.card), 'a public restroom whose own record says customers: listed as such');
check(who.told === 'Customers only, visitors say. You may need to buy something.', 'once visitors have said so, it says that instead');
check(who.keyed.picked && /key or code/i.test(who.keyed.card) && /Key or code needed/.test(who.keyed.row), 'so does a key or code');
check(who.open.picked && !/customers only|key or code/i.test(who.open.card + who.open.row), 'an open public restroom gets no such line');

/* The Filter row. Until v2.90.4 the button and the list ignored it, so with "Only: Wheelchair" on the
 * screen the answer could be a place nobody had confirmed, or one known to have steps. */
console.log('bathroom now: the Filter row counts');
const flt = await page.evaluate(async () => {
  window.oooHardIds = async () => new Set(); window.getRoutedOptions = async () => { throw new Error('off'); };
  const at = { lat: 36.5, lng: -40 };       // open ocean: only the places made here are near
  const mk = (id, dLat, x) => ({ id, n: id, addr: id, lat: at.lat + dLat / 69, lng: at.lng, chain: 'usPublic', metroInfo: { access: 'yes' }, osm: {}, meta: {}, ...x });
  const go = async (locs, on, opt = {}) => {
    locs.forEach(l => { seedLocations.push(l); locationsById[l.id] = l; });
    mustHaves.clear(); on.forEach(k => mustHaves.add(k)); renderMustHaves();
    window.__picked = null; await runBathroomNowFor(at);
    const out = { picked: window.__picked, card: document.getElementById('nearestInfo').textContent };
    currentListPosition = { ...at, ts: Date.now() }; _listTab = 'near'; if(opt.range) setListRange(opt.range);
    await buildListView(); setListRange(0);
    const box = document.getElementById('listViewItems');
    out.rows = [...box.querySelectorAll('.list-item')].map(r => r.dataset.locid); out.list = box.textContent;
    locs.forEach(l => { seedLocations.splice(seedLocations.indexOf(l), 1); delete locationsById[l.id]; });
    return out;
  };
  const U = mk('unknown', .2), N = mk('steps', .1, { osm: { accessibleNo: true } }), Y = mk('yes', 1, { osm: { accessible: true } });
  const far = mk('far', 40, { osm: { accessible: true } }), lim = mk('limited', .15, { osm: { accessibleLimited: true } });
  const r = {};
  r.off = await go([U, N, Y], []);
  r.wheel = await go([U, N, Y], ['wheelchair']);
  r.maybe = await go([U, N, far], ['wheelchair']);
  r.farOnly = await go([N, far], ['wheelchair']);
  r.noOnly = await go([N], ['wheelchair']);
  r.limited = await go([lim, U, N], ['wheelchair']);
  r.changing = await go([U, mk('table', 2, { osm: { changing: true } })], ['changing']);
  r.showers = await go([U, mk('truck', 3, { conf: { shower: true } })], ['showers']);
  r.both = await go([U, Y, mk('two', 4, { osm: { accessible: true, changing: true } })], ['wheelchair', 'changing']);
  r.gated = await go([U, Y], ['good']);          // needs an account; signed out it must not apply
  r.chain = await (async () => { activeChains.delete('usPublic'); const x = await go([Y], ['wheelchair']); activeChains.add('usPublic'); return x; })();
  r.range = await go([U, far], ['wheelchair'], { range: 5 });
  // Changing a filter while an answer is up closes it, and an open list rebuilds.
  seedLocations.push(U, Y); locationsById[U.id] = U; locationsById[Y.id] = Y;
  mustHaves.clear(); renderMustHaves(); await runBathroomNowFor(at);
  document.getElementById('listViewPanel').classList.add('show'); await buildListView();
  const before = document.querySelectorAll('#listViewItems .list-item').length, up = document.getElementById('nearestInfo').style.display;
  document.querySelector('.mh-chip[data-must="wheelchair"]').click(); await new Promise(r => setTimeout(r, 300));
  r.toggle = { before, up, after: document.querySelectorAll('#listViewItems .list-item').length, card: document.getElementById('nearestInfo').style.display };
  document.querySelector('[data-clear-filters]').click(); await new Promise(r => setTimeout(r, 300));
  r.cleared = { rows: document.querySelectorAll('#listViewItems .list-item').length, on: mustHaves.size, saved: localStorage.getItem('brMust') };
  document.getElementById('listViewPanel').classList.remove('show');
  seedLocations.splice(seedLocations.indexOf(U), 1); seedLocations.splice(seedLocations.indexOf(Y), 1);
  // The "hide places that aren't accessible" switch in Preferences.
  hideInaccessible = true; r.hide = await go([N, U], []); hideInaccessible = false; currentListPosition = null;
  return r;
});
check(flt.off.picked === 'steps' && !/filter|confirmed/i.test(flt.off.card) && flt.off.rows.slice(0, 3).join() === 'steps,unknown,yes' && !/Only:/.test(flt.off.list), 'no filter: the closest place, as before');
check(flt.wheel.picked === 'yes' && /Matches your filter: .*Wheelchair/.test(flt.wheel.card) && /1 closer place isn.t confirmed/.test(flt.wheel.card), 'Wheelchair: the closest confirmed place, and how many closer ones are not');
check(flt.wheel.rows.join() === 'yes' && /Only: .*Wheelchair/.test(flt.wheel.list), 'and the list shows only confirmed ones, named at the top');
check(flt.maybe.picked === 'unknown' && /Not confirmed: .*Wheelchair/.test(flt.maybe.card) && /check before you count on it/.test(flt.maybe.card) && /about 40 miles away/.test(flt.maybe.card), 'none within reach: the closest unconfirmed place, said plainly, and how far the confirmed one is');
check(flt.farOnly.picked === 'far' && /Matches your filter/.test(flt.farOnly.card), 'a confirmed place 40 miles off beats one known to have steps');
check(flt.noOnly.picked === 'steps' && /listed as not having that/.test(flt.noOnly.card), 'nothing else at all: the one with steps, marked as such');
check(flt.noOnly.rows.length === 0 && /nobody has said so/.test(flt.noOnly.list), 'and the list says nothing is confirmed instead of staying blank');
check(flt.limited.picked === 'limited' && /limited step-free access/.test(flt.limited.card) && !/Matches your filter/.test(flt.limited.card), 'limited access is never called a match');
check(flt.changing.picked === 'table' && flt.showers.picked === 'truck' && flt.changing.rows.join() === 'table' && flt.showers.rows.join() === 'truck', 'Changing table and Showers work the same way');
check(flt.both.picked === 'two' && flt.both.rows.join() === 'two', 'two filters: a place needs both');
check(flt.gated.picked === 'unknown' && !/filter/i.test(flt.gated.card), 'signed out, a filter that needs an account does not apply');
check(flt.chain.picked === 'yes' && /selected chains matches your filter/.test(flt.chain.card), 'a match outside the selected chains is used, and says so');
check(!flt.range.rows.length && /Nothing within 5 mi is confirmed for this. The closest is 40/.test(flt.range.list), 'a mile range with no match says how far the closest one is');
check(flt.toggle.up === 'block' && flt.toggle.card === 'none' && flt.toggle.before > 1 && flt.toggle.after < flt.toggle.before, 'changing a filter closes the old answer and rebuilds an open list');
check(flt.cleared.on === 0 && flt.cleared.saved === '[]' && flt.cleared.rows === flt.toggle.before, 'Clear on the list turns the filters off');
check(flt.hide.picked === 'unknown' && !flt.hide.rows.includes('steps'), 'the Preferences switch counts too');

/* The first tap of a visit, far from Albany where the map opens. Until v2.90.2 it waited for the
 * coffee shops nearby but not the public restrooms, so those were missing from the first answer. */
console.log('bathroom now: the first tap, far from Albany');
const fresh = async (at, delay) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  await c.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await c.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin === BASE){ if(delay && /public-mountain/.test(u.pathname)) await new Promise(r => setTimeout(r, delay)); return route.continue().catch(() => {}); }
    if(u.hostname === 'router.project-osrm.org'){ router.mode = 'ok'; return pretendRouter(route, u); }
    return route.abort();
  });
  const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
  await p.clock.install({ time: new Date('2026-12-16T13:00:00-05:00') });
  await p.goto(`${BASE}/`);
  await p.waitForFunction(() => typeof runBathroomNowFor === 'function' && typeof markers !== 'undefined');
  const r = await p.evaluate(async (u) => {
    window.isNightNow = () => false; window.noteVisitCheck = () => {}; window.oooHardIds = async () => new Set();
    const before = Object.keys(publicRegionState), inner = window.getRoutedOptions, t0 = Date.now(); let sent = [];
    window.getRoutedOptions = async (user, list) => { sent = list; return inner(user, list); };
    await runBathroomNowFor(u);
    return { before, ms: Date.now() - t0, pub: sent.filter(l => l.chain === 'usPublic').length, sent: sent.length, card: document.getElementById('nearestInfo').textContent };
  }, at);
  let again = null;
  if(delay){ await p.waitForFunction(() => publicRegionState.mountain === 'loaded', null, { timeout: 20000 });
    again = await p.evaluate(async (u) => { await runBathroomNowFor(u); return document.getElementById('nearestInfo').textContent; }, at); }
  await c.close();
  return { ...r, again };
};
const MOAB = { lat: 38.5733, lng: -109.5498 };
const first = await fresh(MOAB);
check(!first.before.includes('mountain'), 'the area is not loaded before the tap');
check(first.pub > 0 && first.sent > 0, `the first answer weighs public restrooms (${first.pub} of ${first.sent})`);
check(!/still loading/.test(first.card), 'and has nothing left to wait for');
const slow = await fresh(MOAB, 9000);
check(slow.ms < 6500 && /Public restrooms near here are still loading/.test(slow.card), `slow connection: answers in ${(slow.ms / 1000).toFixed(1)}s and says they are still loading`);
check(slow.again && !/still loading/.test(slow.again), 'a second tap once they arrive is complete');

/* Part of the map doesn't arrive: whatever it is, the answer says so. Only slow public restrooms used to. */
console.log('nearby data that does not load');
const missing = async (block) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  await c.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  let on = true;
  await c.route('**/*', async (route) => { const u = new URL(route.request().url());
    if(u.origin === BASE) return on && block && block.test(u.pathname) ? route.abort() : route.continue().catch(() => {});
    if(u.hostname === 'router.project-osrm.org'){ router.mode = 'ok'; return pretendRouter(route, u); }
    return route.abort(); });
  const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
  await p.clock.install({ time: new Date('2026-12-16T13:00:00-05:00') }); await p.goto(`${BASE}/`);
  await p.waitForFunction(() => typeof runBathroomNowFor === 'function' && typeof markers !== 'undefined');
  const go = () => p.evaluate(async (u) => { window.isNightNow = () => false; window.noteVisitCheck = () => {}; window.oooHardIds = async () => new Set();
    await runBathroomNowFor(u); const card = document.getElementById('nearestInfo').textContent;
    _listTab = 'near'; addressSearchOverridePos = { ...u, label: 'Denver, CO' }; currentListPosition = null; await buildListView(); addressSearchOverridePos = null;
    return { card, list: document.getElementById('listViewItems').textContent.slice(0, 200), rows: document.querySelectorAll('#listViewItems .list-item').length, all: document.getElementById('listViewItems').textContent }; }, { lat: 39.7392, lng: -104.9903 });
  const a = await go(); on = false; const b = await go(); await c.close(); return { a, b };
};
for(const [name, re, word] of [['public restrooms', /public-mountain/, /Public restrooms/], ['coffee shops', /cafe-mountain/, /Coffee shops/]]){
  const m = await missing(re), say = new RegExp(word.source + ' (near|around) here didn.t load. There may be somewhere closer');
  check(/Directions/.test(m.a.card) && say.test(m.a.card) && say.test(m.a.list) && m.a.rows > 0, name + ' fail: still an answer and a list, and both say so');
  check(!/didn.t load/.test(m.b.card) && !/didn.t load/.test(m.b.list), name + ': trying again gets them, and the note goes');
}
const all = await missing(null);
check(!/didn.t load|still loading/.test(all.a.card + all.a.list), 'everything there: no note');
check(/local time/.test(all.a.card + all.a.all) && /🟢 Open|🔴 Closed/.test(all.a.all) && !/🕐/.test(all.a.all), 'Denver from a phone in New York: open or closed by Denver time, and the hours say local time');

/* The card itself (rebuilt in v2.91.0). */
console.log('bathroom now: the answer card');
const face = await page.evaluate(async () => {
  window.oooHardIds = async () => new Set(); window.getRoutedOptions = async (u, list) => list.map(loc => ({ loc, distanceMiles: milesBetween(u.lat, u.lng, loc.lat, loc.lng), durationMinutes: 3 }));
  mustHaves.clear(); renderMustHaves(); _bnHiddenNearby = null;
  const at = { lat: 36.5, lng: -40 }, el = id => document.getElementById(id), seen = id => { const e = el(id); return !!e && getComputedStyle(e).display !== 'none' && e.offsetHeight > 0; };
  const mk = (id, d, x) => ({ id, n: id, addr: '', lat: at.lat + d / 69, lng: at.lng, chain: 'usPublic', metroInfo: { access: 'yes' }, osm: {}, meta: {}, ...x });
  const go = async (locs) => { locs.forEach(l => { seedLocations.push(l); locationsById[l.id] = l; }); await runBathroomNowFor(at); await new Promise(r => setTimeout(r, 30));
    locs.forEach(l => { seedLocations.splice(seedLocations.indexOf(l), 1); }); return el('nearestInfo').textContent; };
  const r = {};
  el('locateBtn').focus();
  r.one = await go([mk('Mill Park restroom', .02, { hrs: '24', addr: '1 Mill Rd' })]);
  r.one1 = { next: !!el('bathroom-now-next'), main: seen('locateBtn'), focus: document.activeElement.className, dir: el('bathroom-now-directions').offsetHeight, close: el('bathroom-now-close').offsetHeight, w: el('bathroom-now-directions').offsetWidth / el('nearestInfo').offsetWidth };
  el('bathroom-now-close').click(); await new Promise(r => setTimeout(r, 30)); r.closed = { main: seen('locateBtn'), focus: document.activeElement.id };
  r.shop = await go([mk("Dunkin'", .5, { chain: 'dunkin', metroInfo: { access: 'customer' } })]);
  const sent = []; const g0 = window.gtag, c0 = window.clarity; window.gtag = (...a) => sent.push(['ga', ...a]); window.clarity = (...a) => sent.push(['clarity', ...a]);
  r.ask = !!el('bathroom-now-ask'); el('bathroom-now-ask').focus(); el('bathroom-now-ask').click(); await new Promise(r => setTimeout(r, 60));
  r.askOpen = el('cantWait').classList.contains('show'); el('cwLang').click(); el('cwClose').click(); r.askBack = document.activeElement.id; r.sent = JSON.stringify(sent);
  sent.length = 0; await go([mk('3 Elm St, Smalltown', .5, { chain: 'stewarts', metroInfo: undefined })]); r.found = JSON.stringify(sent); r.noAsk = !el('bathroom-now-ask'); window.gtag = g0; window.clarity = c0;
  r.masked = ['cantWait', 'cantWaitRow', 'accountPanel', 'accountToggle'].every(i => el(i).dataset.clarityMask === 'true');
  r.words = await go([mk('a', .5, { metroInfo: { access: '', hoursRaw: 'Lock at 9pm <b>' } })]);
  ratingsCache['rated'] = { ...emptyAgg(), bathroomSum: 9, bathroomCount: 2 }; r.rated = await go([mk('rated', .5)]); delete ratingsCache['rated'];
  const three = [mk('A', .2), mk('B', .4), mk('C', .6)]; r.t = [await go(three)];
  for(let i = 0; i < 3; i++){ el('bathroom-now-next').click(); r.t.push(el('nearestInfo').textContent); }
  r.nextFocus = document.activeElement.id;
  el('bathroom-now-next').click(); r.link = _bnRun.list[_bnRun.i].loc.id;
  const nav = window.openNav; window.openNav = (a, la, ln, id) => { r.nav = id; }; el('bathroom-now-directions').click(); window.openNav = nav;
  el('nearestInfo').style.display = 'none'; showNowNothing('x'); await new Promise(r => setTimeout(r, 30)); r.msgMain = seen('locateBtn');
  el('nearestInfo').style.display = 'none'; return r;
});
check(/Closest open bathroom/.test(face.one) && /Open 24 hours/.test(face.one) && /Mill Park restroom/.test(face.one) && /1 Mill Rd/.test(face.one) && /Under 0\.1 mi/.test(face.one) && /Listed as open to the public/.test(face.one), 'open, name, address, distance and who may use it');
check(!/0 ratings|—★/.test(face.one) && /4\.5★ · 2 ratings/.test(face.rated), 'ratings show only when there are some');
check((face.shop.match(/Dunkin'/g) || []).length === 1, 'a brand is named once, not twice');
check(face.ask && face.askOpen && face.askBack === 'bathroom-now-ask' && face.noAsk, 'usually customers only: offers the Can\'t wait card, and only then');
check(face.sent === '[["ga","event","cant_wait"]]', 'opening it is one count in Google Analytics, nothing about it, nothing to Clarity');
check(/"outcome":"found","chain":"stewarts"/.test(face.found) && !/Elm St|Smalltown/.test(face.found), 'analytics get the chain of the answer, never its street');
check(face.masked, 'that card and the account screens are masked in Clarity recordings');
check(/Hours unknown · listed as “Lock at 9pm <b>”/.test(face.words), 'hours the app cannot read as times are quoted, as text');
check(!face.one1.main && face.closed.main && face.msgMain, 'the big button steps aside for the card, and is back when it closes or for a message');
check(/bathroom-now-card/.test(face.one1.focus) && face.closed.focus === 'locateBtn', 'focus goes to the card, and back to the button');
check(face.one1.dir >= 48 && face.one1.close >= 44 && face.one1.w > .85, 'Directions is full width and tall; Close is a full-size target');
check(!face.one1.next, 'one place only: no Next option');
check(/Closest/.test(face.t[0]) && /Option 2 of 3/.test(face.t[1]) && /Option 3 of 3/.test(face.t[2]) && /Back to the first/.test(face.t[2]) && /Closest/.test(face.t[3]) && face.nextFocus === 'bathroom-now-next', 'Next option steps through the rest and comes back round');
check(face.link === 'B' && face.nav === 'B', 'Get Directions goes to the place on the card');

/* The list used to show home for five minutes after a GPS fix, even with another city searched. */
console.log('list: a searched city');
const city = await page.evaluate(async () => {
  const el = id => document.getElementById(id), first = () => locationsById[document.querySelector('#listViewItems .list-item').dataset.locid];
  lastKnownPos = { lat: 42.6526, lng: -73.7562, ts: Date.now() }; currentListPosition = lastKnownPos; _listTab = 'near'; addressSearchOverridePos = null;
  await buildListView(); const home = first(), dot = userMarker && userMarker.getLatLng().lat;
  addressSearchOverridePos = { lat: 42.8142, lng: -73.9396, label: 'Schenectady' };
  await buildListView(); const there = first(), head = el('listViewHeader').textContent, dot2 = userMarker.getLatLng().lat;
  document.querySelector('[data-my-location]').click(); await new Promise(r => setTimeout(r, 400)); const back = first();
  const out = { home: milesBetween(42.6526, -73.7562, home.lat, home.lng), there: milesBetween(42.8142, -73.9396, there.lat, there.lng), head, same: dot === dot2, back: back.id === home.id, off: !document.querySelector('[data-my-location]') };
  currentListPosition = null; lastKnownPos = null; return out;
});
check(city.home < 2 && city.there < 2 && /Closest to Schenectady/.test(city.head), 'the list follows the city, even right after a GPS fix');
check(city.same, 'the "you are here" dot does not move to the searched city');
check(city.back && city.off, 'Use my location brings the list home');

console.log('holidays');
const hol = await page.evaluate(() => {
  const on = (...d) => usHoliday(new Date(...d)), D = Date;
  const days = [on(2027, 0, 1), on(2026, 11, 31), on(2027, 2, 28), on(2026, 3, 5), on(2027, 4, 31), on(2027, 8, 6), on(2026, 10, 26), on(2027, 6, 4), on(2026, 11, 25)].join('|');
  const plain = [on(2026, 11, 29), on(2027, 2, 21), on(2027, 4, 24), on(2027, 8, 13), on(2026, 10, 19), on(2027, 0, 2)].join('');
  const real = window.usHoliday, st = seedLocations.find(l => l.chain === 'stewarts'), pub = { id: 'h1', n: 'Park', chain: 'usPublic', lat: 42, lng: -73, metroInfo: { access: 'yes' }, osm: {}, meta: {} };
  const views = () => [popupHtml(st, emptyAgg(), emptyVote()), popupHtml(pub, emptyAgg(), emptyVote()), bathroomNowCard({ loc: st, distanceMiles: 1, durationMinutes: 2 })].map(h => /New Year.s Day\. Hours may differ today/.test(h)).join();
  window.usHoliday = () => ''; const off = views(); window.usHoliday = () => 'New Year\u2019s Day'; const onDay = views(); window.usHoliday = real;
  return { days, plain, off, onDay };
});
check(hol.days === 'New Year\u2019s Day|New Year\u2019s Eve|Easter|Easter|Memorial Day|Labor Day|Thanksgiving|July 4th|Christmas Day' && hol.plain === '', 'knows the days hours change, and no others');
check(hol.onDay === 'true,true,true' && hol.off === 'false,false,false', 'both cards say hours may differ, on the holiday only');

console.log('wheelchair wording');
const wc = await page.evaluate(() => {
  const mk = (id, x) => { const l = { id, n: 'P', chain: 'usPublic', lat: 42, lng: -73, osm: {}, meta: {}, ...x }; locationsById[id] = l; const h = popupHtml(l, emptyAgg(), emptyVote()) + accessibleBadgeHtml(id) + accessIndicatorHtml(id) + factsUnknownHtml(id); delete locationsById[id]; return h; };
  return { yes: mk('wy', { osm: { accessible: true } }), lim: mk('wl', { wheelchair: 'limited' }), no: mk('wn', { osm: { accessibleNo: true } }), conf: mk('wc', { conf: { accessible: true } }), confNo: mk('wx', { confNo: { accessible: true } }) };
});
check(/Listed as wheelchair accessible\. Not confirmed by a visitor/.test(wc.yes) && /Listed as limited step-free/.test(wc.lim) && /Listed as not step-free/.test(wc.no) && !/(accessible|step-free|access) — verified/i.test(wc.yes + wc.lim + wc.no), 'map data about step-free access is never called verified');
check(/Wheelchair accessible — confirmed by visitors/.test(wc.conf) && /Not step-free — confirmed by visitors/.test(wc.confNo), "visitors' answers still read as confirmed");

console.log('details card: Google reviews link');
const gr = await page.evaluate(() => {
  const st = { id: 'g1', n: 'Main St, Albany', addr: '1 Main St & Elm, Albany, NY 12205', chain: 'stewarts', lat: 1, lng: 1, meta: {} }, un = emptyAgg();
  const box = document.createElement('div'); box.innerHTML = googleReviewsHtml(st, un, emptyVote()); const a = box.querySelector('a');
  return { text: box.textContent, href: a && a.href, rel: a && a.rel, inAnon: /g-reviews/.test(anonRateHtml(st, un, emptyVote())), inSigned: /g-reviews/.test(ratingSectionInnerHtml(st, un, emptyVote())),
    none: [googleReviewsHtml(st, { bathroomSum: 4, bathroomCount: 1 }, emptyVote()), googleReviewsHtml(st, un, { ...emptyVote(), bathroom: 5 }), googleReviewsHtml(st, pendingAgg(), emptyVote()),
      googleReviewsHtml({ ...st, chain: 'usPublic' }, un), googleReviewsHtml({ ...st, chain: 'restarea' }, un), googleReviewsHtml({ ...st, addr: '' }, un)].join('') };
});
check(/No bathroom ratings yet\. See Google reviews of this store/.test(gr.text) && gr.inAnon && gr.inSigned, 'an unrated store offers it, signed in or out');
check(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Stewart/.test(gr.href) && /1%20Main%20St%20%26%20Elm/.test(gr.href) && gr.rel === 'noopener', 'it searches Google Maps for the store by name and address');
check(gr.none === '', 'not once it is rated, while ratings load, or on public restrooms and rest areas');

/* Location blocked, failed or not there at all. Until v2.90.6 the button only said so, and the person
 * had to find the search by themselves. Now the message carries it, and finding the place answers. */
console.log('bathroom now: no location');
const noLoc = async (how, tap) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  await c.addInitScript((how) => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){}
    if(how === 'none') Object.defineProperty(Navigator.prototype, 'geolocation', { get: () => undefined, configurable: true });
    else navigator.geolocation.getCurrentPosition = (ok, no) => setTimeout(() => no({ code: how === 'denied' ? 1 : 3 }), 20); }, how);
  await c.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin === BASE) return route.continue();
    if(u.hostname === 'router.project-osrm.org'){ router.mode = 'ok'; return pretendRouter(route, u); }
    if(u.hostname === 'nominatim.openstreetmap.org') return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: /nowhere/.test(u.search) ? '[]' : JSON.stringify([{ lat: '42.8142', lon: '-73.9396', display_name: 'Schenectady, New York', addresstype: 'city' }]) });
    return route.abort();
  });
  const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e)));
  await p.clock.install({ time: new Date('2026-12-16T13:00:00-05:00') });
  await p.goto(`${BASE}/`);
  await p.waitForFunction(() => typeof runBathroomNowFor === 'function' && typeof markers !== 'undefined');
  await p.evaluate(() => { window.isNightNow = () => false; window.noteVisitCheck = () => {}; window.oooHardIds = async () => new Set(); });
  await p.click(tap || '#locateBtn');
  const offered = await p.waitForSelector('#nowSearchInstead', { timeout: 5000 }).then(() => true, () => false);
  return { c, p, offered, text: await p.textContent('#nearestInfo'), button: await p.textContent('#locateBtn'), stuck: await p.isDisabled('#locateBtn') };
};
const search = async (p, words) => { await p.fill('#addressSearchInput', words); await p.press('#addressSearchInput', 'Enter'); };
const den = await noLoc('denied');
check(den.offered && /blocked for this site/.test(den.text) && !den.stuck && /Find me the closest/.test(den.button), 'blocked: says so, offers a city or ZIP search, and the button is ready again');
if(den.offered){
  await den.p.click('#nowSearchInstead');
  check(await den.p.isVisible('#addressSearchInput') && !(await den.p.isVisible('#nearestInfo')), 'the offer opens the search');
  await search(den.p, 'nowhere at all'); await den.p.waitForTimeout(600);
  await search(den.p, '12306');
  const got = await den.p.waitForSelector('#bathroom-now-directions', { timeout: 15000 }).then(() => true, () => false);
  const t = await den.p.textContent('#nearestInfo');
  check(got && /Searching near Schenectady/.test(t) && /mi · \d+ min/.test(t), 'finding the place (even on a second try) gives the answer with no extra tap');
  await den.p.evaluate(() => { document.getElementById('nearestInfo').style.display = 'none'; openGuestSearch('header'); });
  await search(den.p, '12306'); await den.p.waitForTimeout(1500);
  check(!(await den.p.isVisible('#nearestInfo')), 'a search opened from the magnifier only moves the map, as before');
}
await den.c.close();
const slowFix = await noLoc('timeout'); check(slowFix.offered && /couldn.t get your location/.test(slowFix.text), 'location timed out: same offer'); await slowFix.c.close();
const noGeo = await noLoc('none'); check(noGeo.offered && /can.t share your location/.test(noGeo.text) && !noGeo.stuck, 'a browser with no location at all: same offer'); await noGeo.c.close();
const where = await noLoc('denied', '#whereAmIBtn'); check(where.offered && /blocked for this site/.test(where.text), 'Where Am I? offers it too'); await where.c.close();

check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall bathroom-now checks passed');
process.exit(failed ? 1 : 0);
