#!/usr/bin/env node
/* City guide pages: open places first, closest first once a position is known, closed ones last.
 *
 * Build the guide, then point this at it:
 *   OUT_DIR=/tmp/seo node generate-static-pages.js && GUIDE_ROOT=/tmp/seo node tools/test-guide-city.mjs
 * Reads only. Every outside host is blocked. SHOTS=dir saves phone screenshots. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
let chromium;
try{ ({ chromium } = await import('playwright')); }catch(e){ ({ chromium } = await import('playwright-core')); }
const ROOT = path.resolve(process.env.GUIDE_ROOT || 'dist'), PAGE = process.env.CITY || 'places/ma/plymouth';
const T = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.svg':'image/svg+xml' };
const server = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if(p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p); if(!f.startsWith(ROOT) || !fs.existsSync(f)){ r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let failed = 0; const check = (c, m) => { if(!c) failed++; console.log((c ? '  ok    ' : '  FAIL  ') + m); };
const NOON = '2026-12-30T17:00:00Z', NIGHT = '2026-12-30T07:30:00Z';   // noon and 2:30 AM Eastern
async function open({ at = NOON, geo, allow, js = true, width = 390 } = {}){
  const ctx = await browser.newContext({ viewport: { width, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, javaScriptEnabled: js, geolocation: geo, permissions: allow ? ['geolocation'] : [] });
  await ctx.route('**/*', r => new URL(r.request().url()).origin === BASE ? r.continue() : r.abort());
  const page = await ctx.newPage(); page.errs = []; page.on('pageerror', e => page.errs.push(String(e)));
  await page.clock.setFixedTime(new Date(at));
  await page.goto(`${BASE}/guide/${PAGE}/`, { waitUntil: 'load' }); await page.waitForTimeout(400);
  return { ctx, page };
}
const rows = page => page.evaluate(() => [...document.querySelectorAll('#every-list li')].filter(l => !l.hidden).map(l => ({ open: l.dataset.open || '?', k: l.dataset.k || '', mi: l.querySelector('.mi') ? parseFloat(l.querySelector('.mi').textContent.replace('< 0.1', '0')) : null, t: l.querySelector('b').textContent })));
const say = page => page.textContent('#city-sort');
const shot = async (page, n) => { if(process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
const rank = o => o === '1' ? 0 : o === '0' ? 2 : 1, sorted = a => a.every((x, i) => !i || a[i - 1] <= x);
let total, spot;
{ const { ctx, page } = await open({ js: false });
  total = await page.locator('#every-list li').count();
  check(total > 5 && !(await page.isVisible('.city-chips .chip-btn')), `no JavaScript: all ${total} places listed, no dead buttons`); await ctx.close(); }
{ const { ctx, page } = await open();
  const r = await rows(page);
  check(r.length === total && r[0].open === '1' && sorted(r.map(x => rank(x.open))), `noon: open, then unknown, then closed (${r.map(x => x.open).join('')})`);
  const top = await page.evaluate(() => document.querySelector('#every-list li').getBoundingClientRect().bottom), bar = await page.evaluate(() => document.querySelector('.now-bar').getBoundingClientRect().top);
  check(top < bar, `the first place is on the first screen, above the button (${Math.round(top)} < ${Math.round(bar)})`);
  check(/Open places first/.test(await say(page)), `says "${await say(page)}"`);
  const small = await page.evaluate(() => [...document.querySelectorAll('.city-chips .chip-btn')].filter(b => b.getBoundingClientRect().height < 44).length);
  check(!small && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'buttons are 44px tall and the page does not scroll sideways');
  await shot(page, 'noon');
  await page.click('[data-city="p"]'); let f = await rows(page);
  check(f.length && f.every(x => x.k.includes('p')) && f.length === Number(await page.textContent('[data-city="p"] .n')), `Public keeps ${f.length}, as its number says`);
  await page.click('[data-city="p"]'); await page.click('[data-city="d"]'); f = await rows(page);
  check(f.length && f.every(x => x.k.includes('d')) && f.length === Number(await page.textContent('[data-city="d"] .n')), `24 hours keeps ${f.length}, as its number says`);
  await page.click('[data-city="d"]'); check((await rows(page)).length === total, 'tapping again brings them all back');
  spot = await page.evaluate(() => { const g = document.querySelector('#every-list li:last-child .row-dir'); return { latitude: +g.dataset.lat, longitude: +g.dataset.lng }; });
  check(!page.errs.length, 'no page errors' + page.errs.join()); await ctx.close(); }
{ const { ctx, page } = await open({ at: NIGHT });
  const r = await rows(page), n = r.filter(x => x.open === '1').length;
  check(sorted(r.map(x => rank(x.open))) && r.some(x => x.open === '0'), `2:30 AM: ${n} open on top, closed at the bottom`);
  check(/closed ones last/.test(await say(page)), `says "${await say(page)}"`);
  await page.click('[data-city="open"]'); const f = await rows(page);
  check(f.every(x => x.open !== '0') && f.length < total, `Open now hides the closed ones, keeps unknown (${f.length} left)`);
  check(/unknown hours stay/.test(await say(page)), `and says why: "${await say(page)}"`);
  await shot(page, 'night'); await ctx.close(); }
{ const { ctx, page } = await open({ geo: spot, allow: true });
  await page.waitForFunction(() => /Closest first/.test(document.getElementById('city-sort').textContent), null, { timeout: 5000 }).catch(() => {});
  const r = await rows(page), up = r.filter(x => x.open !== '0');
  check(/Closest first/.test(await say(page)) && sorted(up.map(x => x.mi)) && up[0].mi < 0.1, `location already allowed, in town: closest first by itself (${up.slice(0, 3).map(x => x.mi).join(', ')} mi)`);
  check(r.slice(up.length).every(x => x.open === '0'), 'closed ones still last'); await shot(page, 'closest');
  await page.click('[data-city="near"]'); check((await rows(page)).every(x => x.mi === null) && /Open places first/.test(await say(page)), 'tapping Closest again goes back to open first'); await ctx.close(); }
{ const { ctx, page } = await open({ geo: { latitude: 21.3069, longitude: -157.8583 }, allow: true });
  await page.waitForTimeout(500); check(/Open places first/.test(await say(page)), 'location allowed but far away: left as open first');
  await page.click('[data-city="near"]'); await page.waitForTimeout(500);
  check(/miles from here/.test(await say(page)), `tapped anyway: "${await say(page)}"`); await ctx.close(); }
{ const { ctx, page } = await open();
  await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (ok, no) => no({ code: 1 }); });
  await page.click('[data-city="near"]');
  check(/Location is off/.test(await say(page)) && (await rows(page)).length === total && await page.getAttribute('[data-city="near"]', 'aria-pressed') === 'false', `refused: "${await say(page)}"`);
  await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (ok, no) => no({ code: 3 }); });
  await page.click('[data-city="near"]'); check(/Try again/.test(await say(page)), `timed out: "${await say(page)}"`); await ctx.close(); }
await browser.close(); server.close();
console.log(failed ? `\n${failed} city page check(s) failed` : '\nall city page checks passed'); process.exit(failed ? 1 : 0);
