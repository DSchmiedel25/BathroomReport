#!/usr/bin/env node
/* Offline after an update, with a real service worker (nothing simulated but the server going away).
 *
 *   1 open the map online   2 let its region save   3 a newer version installs   4 no connection
 *   5 reopen the app        6 nearby places, the Closest list and Bathroom Now still work
 *
 * The step that used to fail was 3 to 6: every update threw the saved places away. Also here: an update
 * that loses its connection half way leaves the old version whole; places saved by the old layout (in the
 * app cache) move over; an area never opened says it isn't saved instead of "no bathrooms".
 *
 *   node tools/test-offline.mjs         (same env vars as test-deeplinks.mjs)
 *   LEGACY_ROOT=<an older checkout>     also: update from that real version to this one
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let chromium;
try{ ({ chromium } = await import('playwright')); }
catch(e){ ({ chromium } = await import('playwright-core')); }
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.webmanifest':'application/manifest+json' };
let failed = 0; const check = (c, m) => { console.log((c ? '  ok    ' : '  FAIL  ') + m); if(!c) failed++; };

/* A server that can publish a new version, drop files, and go away. */
async function serve(){
  const st = { root: ROOT, version: 9001, up: true, drop: null };
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if(p.endsWith('/')) p += 'index.html';
    if(!st.up || (st.drop && st.drop.test(p))) return req.socket.destroy();
    const f = path.join(st.root, p);
    if(!f.startsWith(st.root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()){ res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(f);
    if(p === '/sw.js') body = String(body).replace(/bathroomreport-v\d+/, 'bathroomreport-v' + st.version);
    if(p === '/app.js') body = String(body).replace(/BUILD = '[^']*'/, `BUILD = 'v${st.version}'`);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  st.base = `http://localhost:${srv.address().port}`; st.stop = () => { srv.closeAllConnections(); srv.close(); };
  return st;
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ALBANY = { latitude: 42.6526, longitude: -73.7562 }, DENVER = { latitude: 39.7392, longitude: -104.9903 };
async function phone(st){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', permissions: ['geolocation'], geolocation: ALBANY });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await ctx.route(u => !u.href.startsWith(st.base), r => r.abort());
  return ctx;
}
async function open(ctx, st){
  const page = await ctx.newPage(); page.errs = []; page.on('pageerror', e => page.errs.push(String(e)));
  await page.goto(st.base + '/', { timeout: 30000 }).catch(e => page.errs.push('open: ' + e.message.split('\n')[0]));
  await page.waitForFunction(() => typeof seedLocations !== 'undefined', null, { timeout: 15000 }).catch(() => {});
  return page;
}
const saved = page => page.evaluate(async () => { const out = {}; for(const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname); return out; });
async function onlineVisit(ctx, st){
  const page = await open(ctx, st);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
  await page.evaluate(() => ensureRegionsNear(42.6526, -73.7562, 25, 20000));
  await page.waitForFunction(() => seedLocations.length > 1000, null, { timeout: 30000 });
  await page.evaluate(() => warmOfflineCache()); await page.waitForTimeout(1500);
  return page;
}
async function update(ctx, st, page, to){
  st.version = to;
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update().catch(() => {}); });
  await page.waitForFunction(async v => (await caches.keys()).join().includes('v' + v), to, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2500);
}
async function useOffline(ctx, st, where, label){
  st.up = false; await ctx.setOffline(true);
  if(where) await ctx.setGeolocation(where);
  const page = await open(ctx, st);
  const r = await page.evaluate(async () => {
    if(typeof seedLocations === 'undefined') return { dead: true };
    await new Promise(r => setTimeout(r, 3000));
    const near = seedLocations.filter(l => milesBetween(42.6526, -73.7562, l.lat, l.lng) < 5).length;
    locateBtn.click(); await new Promise(r => setTimeout(r, 14000));
    const card = document.getElementById('nearestInfo').innerText; nearestInfo.style.display = 'none';
    _listTab = 'near'; await buildListView();
    return { build: typeof BUILD !== 'undefined' ? BUILD : '', near, card, list: document.querySelectorAll('#listViewItems .list-item').length, listText: document.getElementById('listViewItems').innerText.slice(0, 200), bar: !document.getElementById('offlineBar').hidden && document.getElementById('offlineBar').innerText, pins: document.querySelectorAll('.leaflet-marker-icon').length };
  });
  r.errs = page.errs; await page.close(); return r;
}
const works = r => !r.dead && r.near > 50 && /Directions/.test(r.card) && r.list > 3 && r.pins > 0;

console.log('the six steps');
{
  const st = await serve(), ctx = await phone(st);
  let page = await onlineVisit(ctx, st);
  const before = await saved(page);
  check((before['bathroomreport-data-v1'] || []).includes('/regions/stores-midatlantic.js'), '1-2 the region around you is saved after one visit');
  await update(ctx, st, page, 9002);
  const after = await saved(page);
  check(!!after['bathroomreport-v9002'] && !after['bathroomreport-v9001'], '3 a newer version is installed and the old one is gone');
  check((after['bathroomreport-data-v1'] || []).includes('/regions/stores-midatlantic.js'), '3 the saved places are still there');
  await page.close();
  const r = await useOffline(ctx, st);
  check(r.build === 'v9002', '4-5 no connection: the app opens, on the new version (' + r.build + ')');
  check(works(r), `6 ${r.near} places within 5 miles, ${r.pins} pins, ${r.list} in the Closest list, and Bathroom Now answers: ${(r.card || '').split('\n').slice(1, 5).join(' / ')}`);
  check(/Offline/.test(r.bar || ''), 'the bar says so: ' + r.bar);
  check(!r.errs.length, 'no page errors ' + r.errs.slice(0, 2));
  const far = await useOffline(ctx, st, DENVER);
  check(/offline/i.test(far.card) && /saved on this phone/.test(far.card) && !/No open bathrooms/.test(far.card), 'somewhere never opened: ' + (far.card || '').split('\n')[0]);
  await ctx.close(); st.stop();
}
console.log('an update that loses its connection');
{
  const st = await serve(), ctx = await phone(st), page = await onlineVisit(ctx, st);
  st.drop = /^\/(app|hours)\.js$/; await update(ctx, st, page, 9003);
  const now = await saved(page); await page.close(); st.drop = null;
  check((now['bathroomreport-v9001'] || []).includes('/app.js'), 'the version that was there is still whole');
  const r = await useOffline(ctx, st); check(works(r) && r.build === 'v9001', 'and still works offline (' + r.build + ')');
  await ctx.close(); st.stop();
}
if(process.env.LEGACY_ROOT){
  console.log('from a real older version (' + process.env.LEGACY_ROOT + ')');
  const st = await serve(), ctx = await phone(st); st.root = path.resolve(process.env.LEGACY_ROOT);
  const page = await onlineVisit(ctx, st), before = await saved(page);
  check((before['bathroomreport-v9001'] || []).includes('/regions/stores-midatlantic.js'), 'it kept its places in the app cache');
  st.root = ROOT; await update(ctx, st, page, 9004); await page.close();
  const r = await useOffline(ctx, st); check(works(r) && r.build === 'v9004', `after updating to this one, offline: ${r.near} places nearby, Bathroom Now answers (${r.build})`);
  await ctx.close(); st.stop();
}
await browser.close();
console.log(failed ? `\n${failed} failed` : '\nall offline checks passed'); process.exit(failed ? 1 : 0);
