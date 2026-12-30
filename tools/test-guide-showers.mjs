#!/usr/bin/env node
/* Shower pages: the nearest ten on a tap, and the state pages' sorting. Reads only; every outside host is blocked.
 *   OUT_DIR=/tmp/seo node generate-static-pages.js && GUIDE_ROOT=/tmp/seo node tools/test-guide-showers.mjs */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
let chromium;
try{ ({ chromium } = await import('playwright')); }catch(e){ ({ chromium } = await import('playwright-core')); }
const ROOT = path.resolve(process.env.GUIDE_ROOT || 'dist');
const T = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json' };
const server = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if(p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p); if(!f.startsWith(ROOT) || !fs.existsSync(f)){ r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let failed = 0; const check = (c, m) => { if(!c) failed++; console.log((c ? '  ok    ' : '  FAIL  ') + m); };
const shot = async (page, n) => { if(process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
async function open(p, { js = true } = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, javaScriptEnabled: js, permissions: js ? ['geolocation'] : [], geolocation: { latitude: 32.7767, longitude: -96.797, accuracy: 30 } });
  await ctx.route('**/*', r => new URL(r.request().url()).origin === BASE ? r.continue() : r.abort());
  const page = await ctx.newPage(); page.errs = []; page.on('pageerror', e => page.errs.push(String(e)));
  await page.goto(`${BASE}/guide/showers/${p}`, { waitUntil: 'load' }); await page.waitForTimeout(400); return { ctx, page };
}
{ const { ctx, page } = await open('', { js: false });
  check(await page.locator('a[href*="/guide/showers/tx/"]').count() === 1 && !(await page.isVisible('#shower-near')), 'no JavaScript: states listed, no dead button'); await ctx.close(); }
{ const { ctx, page } = await open('');
  const links = await page.evaluate(() => [...document.querySelectorAll('.rows a.row')].map(a => new URL(a.href).pathname));
  check(links.length > 30 && links.every(l => fs.existsSync(path.join(ROOT, l, 'index.html'))), `all ${links.length} state links have a page`);
  await shot(page, 'hub'); await page.click('#shower-near'); await page.waitForSelector('#shower-list li', { timeout: 8000 }).catch(() => {});
  const near = await page.evaluate(() => [...document.querySelectorAll('#shower-list li')].map(l => ({ mi: parseFloat(l.querySelector('.mi').textContent), page: new URL(l.querySelector('.row').href).pathname, go: l.querySelector('.cta-dir').textContent, t: l.querySelector('.row-main').textContent })));
  check(near.length === 10 && near[0].mi < 30 && near.every((x, i) => !i || near[i - 1].mi <= x.mi), `Dallas: ten, nearest first (${near.map(x => x.mi).join(', ')} mi)`);
  check(near.every(x => /, [A-Z]{2}/.test(x.t) && fs.existsSync(path.join(ROOT, x.page, 'index.html'))), `each has an address and its own page: "${near[0] && near[0].t}"`);
  check(near.every(x => x.go === '\u{1F9ED}Go'), 'each has a Go button'); check(!page.errs.length, 'no page errors ' + page.errs.join()); await shot(page, 'near'); await ctx.close(); }
{ const { ctx, page } = await open('');
  await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (ok, no) => no({ code: 1 }); }); await page.click('#shower-near');
  check(/pick your state/.test(await page.textContent('#shower-say')) && await page.isEnabled('#shower-near'), `refused: "${await page.textContent('#shower-say')}"`); await ctx.close(); }
{ const { ctx, page } = await open('tx/'); await page.waitForTimeout(400);
  const mi = await page.evaluate(() => [...document.querySelectorAll('#every-list li')].filter(l => l.dataset.open !== '0').map(l => parseFloat((l.querySelector('.mi') || { textContent: 'x' }).textContent.replace('< 0.1', '0'))));
  check(mi.length > 50 && mi.every((x, i) => !i || mi[i - 1] <= x), `Texas from Dallas: closest first by itself (${mi.slice(0, 3).join(', ')} … of ${mi.length})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll'); check(!page.errs.length, 'no page errors ' + page.errs.join()); await shot(page, 'tx'); await ctx.close(); }
await browser.close(); server.close();
console.log(failed ? `\n${failed} shower page check(s) failed` : '\nall shower page checks passed'); process.exit(failed ? 1 : 0);
