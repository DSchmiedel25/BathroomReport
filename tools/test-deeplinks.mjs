#!/usr/bin/env node
/* Regression test: /guide/ "Open in BathroomReport" links must open the place's card.
 *
 * Dec 2026: Dunkin' 339 Southern Blvd moved the map but never opened its card, while the
 * Speedway at 351 did. Cause: the link was tapped at 1 AM, Dunkin' was closed, and closed places
 * are hidden by default. zoomToMarker drew the pin, the filter pass started by the zoom took it
 * off again, and the deferred openPopup then did nothing. The 24-hour Speedway always passed.
 *
 * Checks both links with each place served as closed right now and as open 24 hours (the test
 * rewrites that one record's hours in the data it serves; real clock, real timers, because a
 * faked clock changes the timer order and hides the race), plus the fallback message for a link
 * whose place can't be found.
 *
 * Reads only. Firebase, analytics and every other outside host are blocked, so nothing reaches
 * production. Leaflet is served from vendor/, like the live site: no CDN is let through.
 *
 *   npm i --no-save playwright@1.49.1 && npx playwright install --with-deps chromium
 *   node tools/test-deeplinks.mjs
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


const CASES = [
  { name: "Dunkin' 339 Southern Blvd", id: 'dunkin-357999', text: '339 Southern Blvd' },
  { name: 'Speedway 351 Southern Blvd', id: 'way__1185407902', text: '351 Southern Blvd' },
  // Reported by an outside review, Dec 16: also moved the map with no card.
  { name: "Stewart's 470 Delaware Ave", id: 'albany-delawareave', text: '470 Delaware' },
  { name: "Dunkin' 39 N Pearl St", id: 'dunkin-307866', text: '39 N Pearl' },
];
const STATES = ['closed now', 'open 24 hours'];
const DAYS = ['sun','mon','tue','wed','thu','fri','sat'];

// Rewrite one record's hours inside a served data file. Records are JSON objects in the file.
function withHours(body, id, state){
  const at = body.indexOf(`"id":"${id}"`);
  if(at < 0) return body;
  let start = at, depth = 0;
  for(; start >= 0; start--){
    const ch = body[start];
    if(ch === '}') depth++;
    else if(ch === '{'){ if(depth === 0) break; depth--; }
  }
  let end = start; depth = 0;
  for(; end < body.length; end++){
    const ch = body[end];
    if(ch === '{') depth++;
    else if(ch === '}'){ depth--; if(depth === 0) break; }
  }
  const rec = JSON.parse(body.slice(start, end + 1));
  if(state === 'closed now'){ rec.hrs = 'closed'; rec.hours = Object.fromEntries(DAYS.map(d => [d, 'closed'])); }
  else { rec.hrs = '24'; delete rec.hours; }
  return body.slice(0, start) + JSON.stringify(rec) + body.slice(end + 1);
}

const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath });
let failed = 0;
const ok = (m) => console.log('  ok    ' + m);
const bad = (m) => { failed++; console.log('  FAIL  ' + m); };
const check = (cond, m) => cond ? ok(m) : bad(m);

async function openApp(query, rewrite, seen, block){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin === BASE){
      if(seen) seen.push(u.pathname);
      if(block && block.test(u.pathname)) return route.abort();
      if(rewrite && u.pathname.endsWith('.js')){
        let resp, body;
        try{ resp = await route.fetch(); body = await resp.text(); }catch(e){ return; }   // the page closed while a region was still loading

        if(body.includes(`"id":"${rewrite.id}"`)){
          return route.fulfill({ response: resp, body: withHours(body, rewrite.id, rewrite.state) });
        }
        return route.fulfill({ response: resp, body });
      }
      return route.continue();
    }
    return route.abort();   // Firebase, analytics, map tiles: nothing leaves the test
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${BASE}/${query}`);
  return { ctx, page, errors };
}

console.log('link to a removed duplicate pin');
{
  const { ctx, page, errors } = await openApp('?loc=pilot-osm-608&utm_source=guide', null);
  const opened = await page.waitForFunction(() => { const m = markers['pilot-atp-93']; return !!(m && m.isPopupOpen && m.isPopupOpen()); }, null, { timeout: 25000 }).then(() => true, () => false);
  check(opened, 'opens the pin that was kept');
  // Coffee shops and public restrooms load by region, so theirs are checked by opening one, below.
  const left = await page.evaluate(() => Object.entries(MERGED_PINS).filter(([o, k]) => locationsById[o] || (!locationsById[k] && !mayBeUnloaded(k))).map(x => x.join(' -> ')));
  check(!left.length, 'every removed pin is gone and its replacement exists ' + left.join(', '));
  check(!errors.length, 'no page errors ' + errors.join());
  await ctx.close();
  const other = await openApp('?loc=circlek-alexandria-50thavew&utm_source=guide', null);
  check(await other.page.waitForFunction(() => { const m = markers['holiday-node-3187764587']; return !!(m && m.isPopupOpen && m.isPopupOpen()); }, null, { timeout: 25000 }).then(() => true, () => false), 'and when the store was showing under two chain names');
  await other.ctx.close();
  const cafe = await openApp('?loc=dunkin-367451&utm_source=guide', null);
  check(await cafe.page.waitForFunction(() => { const m = markers['dunkin-366278']; return !!(m && m.isPopupOpen && m.isPopupOpen()); }, null, { timeout: 25000 }).then(() => true, () => false), 'and for a coffee shop, whose region loads first');
  await cafe.ctx.close();
}

console.log('guide deep links');
for(const c of CASES){
  for(const label of STATES){
    const { ctx, page, errors } = await openApp(`?loc=${encodeURIComponent(c.id)}&utm_source=guide&utm_medium=organic&utm_campaign=location_page`, { id: c.id, state: label });
    let opened = false;
    try{
      await page.waitForFunction(id => {
        const m = typeof markers !== 'undefined' && markers[id];
        return !!(m && m.isPopupOpen && m.isPopupOpen());
      }, c.id, { timeout: 25000 });
      // Still open a few seconds later: region loads and filter passes must not close it.
      await page.waitForTimeout(3000);
      opened = await page.evaluate(id => markers[id].isPopupOpen(), c.id);
    }catch(e){ opened = false; }
    const card = opened ? await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText || '') : '';
    if(opened && card.includes(c.text)) ok(`${c.name}, ${label}: card open`);
    else bad(`${c.name}, ${label}: card ${opened ? 'open but missing "' + c.text + '"' : 'did not open'}`);
    if(errors.length) bad(`${c.name}, ${label}: page errors: ${errors.slice(0, 2).join(' / ')}`);
    await ctx.close();
  }
}

/* Nationwide public restrooms load by region, and the map opens on Albany. Until v2.90.2 a link to
 * one anywhere else ended at "Couldn't load that listing", which was 95% of them. */
console.log('links to public restrooms');
const PUB_AT = '47.61,-122.33';
const PUB = { seattle: ['node__7684336148'] };
for(const [name, q, max] of [
  ['shared link, with its area', `?loc=${PUB.seattle[0]}&at=${PUB_AT}`, 2],
  ['older link, id only', `?loc=${PUB.seattle[0]}`, 11],
  ['raw id form', `?loc=${encodeURIComponent('node/7684336148')}`, 11],
]){
  const seen = [];
  const { ctx, page, errors } = await openApp(q, null, seen);
  let opened = false;
  try{
    await page.waitForFunction(id => { const m = typeof markers !== 'undefined' && markers[id]; return !!(m && m.isPopupOpen && m.isPopupOpen()); }, PUB.seattle[0], { timeout: 30000 });
    await page.waitForTimeout(2500);
    opened = await page.evaluate(id => markers[id].isPopupOpen() && !/Couldn.t load/.test((document.querySelector('#hideToast.show') || {}).textContent || ''), PUB.seattle[0]);
  }catch(e){}
  const n = new Set(seen.filter(u => /public-\w+-locations/.test(u))).size;
  check(opened && n <= max, `${name}: card open (${n} public region file${n === 1 ? '' : 's'} fetched)`);
  const url = page.url();
  check(!/loc=|at=/.test(url), `${name}: address bar cleaned`);
  if(name.startsWith('shared')){
    const made = await page.evaluate(id => [mapLinkFor(locationsById[id]), mapLinkFor(locationsById['albany-delawareave'])], PUB.seattle[0]);
    check(made[0].endsWith(`&at=${PUB_AT}`), `Share writes the area into the link (${made[0].split('?')[1]})`);
    check(/&at=42\.\d\d,-73\.\d\d$/.test(made[1]), 'and for a store, so its link opens without looking through the country');
  }
  if(errors.length) bad(`${name}: page errors: ${errors.slice(0, 2).join(' / ')}`);
  await ctx.close();
}
{
  // The one region it needs never arrives: say so and offer another try, never a silent Albany map.
  const { ctx, page } = await openApp(`?loc=${PUB.seattle[0]}&at=${PUB_AT}`, null, [], /public-\w+-locations/);
  try{
    await page.waitForFunction(() => /Still loading that place/.test((document.querySelector('#hideToast.show') || {}).textContent || ''), null, { timeout: 30000 });
    ok('region files fail: says so and offers "Try again"');
  }catch(e){ bad('region files fail: no message shown'); }
  await ctx.close();
}

console.log('deep link fallback');
for(const [name, id] of [['missing coffee-shop id', 'dunkin-000000001'], ['missing id', 'way__1']]){
  const { ctx, page } = await openApp(`?loc=${id}&utm_source=guide`, null);
  try{
    await page.waitForFunction(() => {
      const t = document.getElementById('hideToast');
      return t && t.classList.contains('show') && t.textContent.length > 0;
    }, null, { timeout: 25000 });
    ok(`${name}: says why: "${(await page.textContent('#hideToast')).trim()}"`);
  }catch(e){ bad(`${name}: no message shown`); }
  await ctx.close();
}

await browser.close();
server.close();
console.log(failed ? `\n${failed} deep-link check(s) failed` : '\nall deep-link checks passed');
process.exit(failed ? 1 : 0);
