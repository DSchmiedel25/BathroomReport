#!/usr/bin/env node
/* Regression test: stores load by region, nearest first, and nothing that needs a far one breaks.
 *
 * Until Dec 29 2026 the page downloaded every store before its first pin (13-14 s on slow 4G). Now it
 * starts with the area on screen and the area around the person, and fetches the rest once pins are up.
 * What could go wrong is quiet: a wrong "nothing near you", a link that opens no card, a rating missing
 * from the passport, a total that counts only what has arrived. Each case here is one of those.
 *
 *   node tools/test-regions.mjs   (same env vars as test-deeplinks.mjs)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
try{ ({ chromium } = await import('playwright')); }
catch(e){ ({ chromium } = await import('playwright-core')); }

const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
const w = {};
new Function('window', fs.readFileSync(path.join(ROOT, 'store-regions-manifest.js'), 'utf8'))(w);
const MAN = w.storeRegionManifest, TOTAL = MAN.reduce((n, e) => n + e.count, 0);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let failed = 0;
const check = (cond, m) => { if(cond) console.log('  ok    ' + m); else { failed++; console.log('  FAIL  ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* opts: at [lat, lng] the phone's position; hold(pathname) -> ms to delay, or 'fail'; init page script */
async function open({ query = '', at, hold, init, saver } = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block',
    ...(at ? { geolocation: { latitude: at[0], longitude: at[1] }, permissions: ['geolocation'] } : {}) });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  if(saver) await ctx.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } }));
  if(init) await ctx.addInitScript(init);
  const seen = [], errors = [];
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if(u.origin !== BASE) return route.abort();   // Firebase, analytics, tiles, routing: nothing leaves the test
    seen.push(u.pathname);
    const h = hold && hold(u.pathname);
    if(h === 'fail') return route.abort();
    if(h) await sleep(h);
    return route.continue().catch(() => {});
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${BASE}/${query}`, { waitUntil: 'commit' });
  return { ctx, page, errors, stores: () => [...new Set(seen.filter(u => /regions\/stores-/.test(u)).map(u => u.match(/stores-(\w+)/)[1]))] };
}
const ready = page => page.waitForFunction(() => typeof runBathroomNowFor === 'function' && typeof markers !== 'undefined' && !(window.__earlyTap || {}).tapped, null, { timeout: 30000 });
const answer = async page => { await page.waitForFunction(() => /Get Directions|didn't load|No open bathrooms/.test(document.getElementById('nearestInfo')?.textContent || ''), null, { timeout: 40000 }); return page.evaluate(() => document.getElementById('nearestInfo').textContent); };
const cardOpen = (page, id) => page.waitForFunction(i => { const m = typeof markers !== 'undefined' && markers[i]; return !!(m && m.isPopupOpen && m.isPopupOpen()); }, id, { timeout: 30000 }).then(() => true, () => false);

console.log('the first pins');
{
  const t = await open({ hold: p => /regions\/stores-(?!midatlantic)/.test(p) ? 60000 : 0 });
  await ready(t.page);
  await t.page.waitForFunction(() => document.querySelectorAll('.leaflet-marker-icon').length > 0, null, { timeout: 15000 }).catch(() => {});
  check(await t.page.evaluate(() => document.querySelectorAll('.leaflet-marker-icon').length) > 0, 'pins are up while every other region is still on its way');
  const total = await t.page.evaluate(() => document.getElementById('drawerLocCount').textContent);
  check(parseInt(total.replace(/,/g, ''), 10) > 100000, `the menu still counts the whole map (${total.match(/^[\d,]+/)[0]})`);
  check(await t.page.evaluate(() => chainHasData('maverik') && mappedCount(['maverik'])) > 900, 'a chain with no store here is still listed, with its full count');
  check(!t.errors.length, 'no page errors' + (t.errors[0] ? ': ' + t.errors[0] : ''));
  await t.ctx.close();
}

console.log('the rest of the country follows');
{
  const t = await open();
  await t.page.waitForFunction(() => typeof storesPending === 'function' && !storesPending(), null, { timeout: 60000 }).catch(() => {});
  const r = await t.page.evaluate(() => { const st = seedLocations.filter(l => isStoreChain(l.chain)); return { n: st.length, uniq: new Set(st.map(l => l.id)).size, pins: st.filter(l => markers[l.id]).length }; });
  check(r.n === TOTAL && r.uniq === TOTAL && r.pins === TOTAL, `all ${TOTAL.toLocaleString()} stores arrive once each, with a pin (${r.n})`);
  await t.ctx.close();
}
{
  const t = await open({ saver: true });
  await ready(t.page); await sleep(6000);
  check(t.stores().length <= 2, `on data saver only the area on screen is fetched (${t.stores().join(', ')})`);
  await t.ctx.close();
}

console.log('Bathroom Now, first visit, far from where the map opens');
{
  // The tap lands before app.js, and the person's region is slow: still an answer near them.
  const t = await open({ at: [39.7392, -104.9903], hold: p => p === '/app.js' ? 1500 : /stores-mountain/.test(p) ? 6000 : 0 });
  await t.page.waitForSelector('#locateBtn');
  await t.page.evaluate(() => document.getElementById('locateBtn').click());
  const waiting = await t.page.evaluate(() => document.getElementById('locateBtn').textContent);
  check(/Getting ready/.test(waiting), `a tap before the app has loaded is acknowledged ("${waiting}")`);
  const a = await answer(t.page);
  check(/, CO|Denver/.test(a), 'and carried out: a place in Denver, though its stores took 6 seconds');
  check(await t.page.evaluate(() => localStorage.getItem('brRegion')) === 'mountain', 'the phone remembers the region (by name only)');
  check(!t.errors.length, 'no page errors' + (t.errors[0] ? ': ' + t.errors[0] : ''));
  await t.ctx.close();
}
{
  const t = await open({ init: () => localStorage.setItem('brRegion', 'mountain'), hold: p => p === '/app.js' ? 1200 : 0 });
  await sleep(1000);
  check(t.stores().includes('mountain'), 'the next visit starts with that region before app.js arrives');
  await t.ctx.close();
}
{
  // No store within 25 miles (Jordan, MT): look further instead of saying there is nothing.
  const t = await open({ at: [47.3208, -106.9101] });
  await ready(t.page);
  await t.page.evaluate(() => { document.getElementById('locateBtn').click(); });
  const got = await t.page.waitForFunction(() => _storeRegionState.mountain === 'loaded', null, { timeout: 20000 }).then(() => true, () => false);
  check(got, 'where nothing is within 25 miles, the region further out is fetched');
  await t.ctx.close();
}
{
  let broken = true;
  const t = await open({ at: [39.7392, -104.9903], hold: p => broken && /stores-mountain|public-|cafe-mountain/.test(p) ? 'fail' : 0 });
  await ready(t.page);
  await t.page.evaluate(() => document.getElementById('locateBtn').click());
  const a = await answer(t.page);
  check(/didn't load/.test(a), `the region can't be fetched: says so, not "no bathrooms" ("${a.slice(0, 60)}")`);
  broken = false;
  await t.page.evaluate(() => { document.getElementById('nearestInfo').textContent = ''; document.getElementById('locateBtn').click(); });
  check(/, CO|Denver/.test(await answer(t.page)), 'and the next tap tries again and answers');
  await t.ctx.close();
}

console.log('links to a store far from where the map opens');
const far = JSON.parse(fs.readFileSync(path.join(ROOT, 'regions/stores-mountain.js'), 'utf8').match(/^\{.*"id":"maverik-.*\}/m)[0]);
const area = `${Number(far.lat).toFixed(2)},${Number(far.lng).toFixed(2)}`;
for(const [name, q, max] of [['with its area', `?loc=${encodeURIComponent(far.id)}&at=${area}&utm_source=guide`, 2], ['older link, id only', `?loc=${encodeURIComponent(far.id)}&utm_source=guide`, 10]]){
  // Everything the link does not need is slow, so a card that waits for it would be late.
  const t = await open({ query: q, hold: p => max === 2 && /stores-(?!mountain|pacific|westnorth)/.test(p) ? 60000 : 0 });
  const ok = await cardOpen(t.page, far.id);
  check(ok, `${name}: card open (${t.stores().length} region${t.stores().length === 1 ? '' : 's'} asked for)`);
  if(max === 2) check(!t.stores().includes('midatlantic'), "and it doesn't fetch Albany's stores first");
  await t.ctx.close();
}

console.log('things that name a store from anywhere');
{
  const t = await open({ hold: p => /regions\/stores-(?!midatlantic)/.test(p) ? 60000 : 0 });
  await ready(t.page);
  // Two ratings, one of them on a store that hasn't arrived: the passport counts both.
  const n = await t.page.evaluate(async id => {
    const none = { exists: () => false, data: () => ({}) }, votes = [{ locId: 'albany-delawareave', bathroom: 4, ratedAt: 1 }, { locId: id, bathroom: 5, ratedAt: 2 }];
    window.__currentUser = { uid: 'x', isAnonymous: true };   // the rules only show ratings to the person who left them
    window.fb = async () => ({ db: {}, collection: () => ({}), query: () => ({}), where: () => ({}), doc: () => ({}), getDoc: async () => none, setDoc: async () => {},
      getDocs: async () => { const docs = votes.map(v => ({ id: v.locId + '_x', data: () => v })); return { docs, empty: false, size: 2, forEach: f => docs.forEach(f) }; } });
    await loadAllRatings();
    return (await computeAchievementStats()).bathroomRatedCount;
  }, far.id);
  check(n === 2, `a rating on a store that hasn't arrived still counts (${n} of 2)`);
  const url = await t.page.evaluate(() => mapLinkFor(locationsById['albany-delawareave']));
  check(/&at=42\.\d+,-73\.\d+$/.test(url), 'shared links carry the area');
  await t.ctx.close();
}

await browser.close();
server.close();
console.log(failed ? `\n${failed} region check(s) failed` : '\nall region checks passed');
process.exit(failed ? 1 : 0);
