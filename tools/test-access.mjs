#!/usr/bin/env node
/* Using the app without a mouse or without seeing it, and without an account.
 *
 * Checks: every pin and bubble has a spoken name; the Closest list opens a place from the keyboard, focus
 * goes to the card, Escape closes it and focus comes back; the answer card and searches are announced;
 * Tab stays inside a window that covers the app; dark mode, the open-now and wheelchair filters work
 * signed out; nothing important is cut off on a small phone, sideways, or with text at twice the size.
 *
 *   APP_ROOT=. CHROMIUM_PATH=... node tools/test-access.mjs         AXE=<axe.min.js> adds axe-core's checks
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


const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath });
let failed = 0;
const ok = (m) => console.log('  ok    ' + m);
const bad = (m) => { failed++; console.log('  FAIL  ' + m); };

const check = (c, m) => (c ? ok : bad)(m);
const FAKE = (o) => `
  window.__reads = []; window.__calls = []; window.__writes = [];
  const user = { uid: 'u-dave', isAnonymous: false, email: 'dave@stewarts-map.local', displayName: 'Dave', providerData: [{ providerId: 'password' }], getIdToken: async () => 't' };
  const DOCS = () => Object.assign({
    'public/recent': ${JSON.stringify(o.recent || recent)}, 'public/ooo': { l: {} }, 'public/pins': { l: {} },
    'tips/stewarts-201': { tips: ['old one'], list: ['Round the back'] },
    'aggregates/stewarts-201': { bathroomSum: 4, bathroomCount: 1, amen: {}, lastRatedAt: Date.now() - 864e5, lastRatedBy: 'bob', bathroomRecent: [] },
    'settings/u-dave': { savedSpots: ['watervliet-2ndN'] },
  }, window.__docs || {});
  const RAW = /^(activity|outOfOrder|overrides|checkins|votes|tips\\/[^/]+\\/entries)$/;
  window.__fb = {
    db: {}, doc: (db, ...p) => ({ path: p.join('/') }),
    getDoc: async (r) => { window.__reads.push(r.path); const d = DOCS()[r.path]; return { exists: () => !!d, data: () => d }; },
    setDoc: async (r, d) => { window.__writes.push([r.path, d]); }, addDoc: async (c, d) => { window.__writes.push([c.path, d]); return { id: 'x' }; }, deleteDoc: async () => {},
    collection: (db, ...p) => ({ path: p.join('/') }), query: (c) => c, where: () => 0, orderBy: () => 0, limit: () => 0,
    getDocs: async (q) => { window.__reads.push('LIST ' + q.path); if(RAW.test(q.path) && q.path !== 'votes') throw Object.assign(new Error('denied'), { code: 'permission-denied' }); return { docs: [], forEach(){}, empty: true, size: 0 }; },
    getCountFromServer: async () => ({ data: () => ({ count: 0 }) }), writeBatch: () => ({ set(){}, commit: async () => {} }),
    serverTimestamp: () => 0, deleteField: () => null, increment: n => n, arrayUnion: (...a) => a,
    auth: { currentUser: ${o.signedIn ? 'user' : 'null'} }, signOut: async () => { window.__calls.push('signOut'); }, updateProfile: async () => {},
    EmailAuthProvider: { credential: (e, p) => ({ e, p }) }, GoogleAuthProvider: class { setCustomParameters(){} },
    reauthenticateWithCredential: async (u, c) => { window.__calls.push('reauth'); if(c.p !== 'right') throw Object.assign(new Error('x'), { code: 'auth/invalid-credential' }); },
    reauthenticateWithPopup: async () => {},
    functions: {}, httpsCallable: (f, name) => async (data) => { window.__calls.push(name + ' ' + JSON.stringify(data)); if(name === 'deleteMyAccount' && window.__failDelete) throw Object.assign(new Error('x'), { code: 'functions/internal' }); return { data: { ok: true } }; }
  };
  window.__currentUser = window.__fb.auth.currentUser;
  window.dispatchEvent(new Event('authStateReady'));`;
const recent = { v: 2, items: [], days: {}, totals: {} };
async function open(o = {}){
  const ctx = await browser.newContext({ viewport: o.view || { width: 390, height: 844 }, isMobile: !o.desk, hasTouch: !o.desk, serviceWorkers: 'block', timezoneId: 'America/New_York', permissions: ['geolocation'], geolocation: { latitude: 42.6526, longitude: -73.7562 } });
  await ctx.addInitScript((seen) => { try{ if(seen) localStorage.setItem('onboardingSeen', '1'); localStorage.setItem('deskWelcomeSeen', '1'); }catch(e){} }, !o.first);
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin !== BASE) return route.abort();
    if(u.pathname.endsWith('/firebase.js')) return route.fulfill({ body: FAKE(o), headers: { 'Content-Type': 'application/javascript' } });
    return route.continue();
  });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE + '/'); await page.waitForFunction(() => typeof say === 'function' && window.__fb && document.querySelectorAll('.leaflet-marker-icon').length > 2, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  if(o.scale) await page.addStyleTag({ content: `html{ -webkit-text-size-adjust:${o.scale}%; text-size-adjust:${o.scale}% }` });
  return { ctx, page, errors };
}
const focus = page => page.evaluate(() => { const a = document.activeElement; return { id: a.id, cls: String(a.className), text: (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 90), inCard: !!a.closest('.leaflet-popup') }; });
const axe = async (page, name) => { if(!process.env.AXE) return; await page.addScriptTag({ path: process.env.AXE });
  const v = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, eg: v.nodes.slice(0, 6).map(n => n.target.join(' ') + ' ' + (n.any[0] ? n.any[0].message.slice(0, 110) : '')) })));
  console.log('  axe ' + name + ': ' + (v.length ? '' : 'nothing')); v.forEach(x => console.log(`      ${x.impact} ${x.id} x${x.n}\n         ` + x.eg.join('\n         '))); };

console.log('names');
{
  const { ctx, page, errors } = await open();
  const pins = await page.evaluate(() => { map.setView([42.6526, -73.7562], 15, { animate: false }); return new Promise(r => setTimeout(() => r([...document.querySelectorAll('.leaflet-marker-icon')].map(x => x.getAttribute('aria-label') || '')), 1500)); });
  check(pins.length > 3 && pins.every(Boolean), `all ${pins.length} pins and bubbles have a name, like "${pins.find(p => /,/.test(p))}"`);
  await axe(page, 'map');
  console.log('the Closest list, from the keyboard');
  await page.evaluate(() => { lastKnownPos = { lat: 42.6526, lng: -73.7562, ts: Date.now() }; });
  await page.focus('#listViewToggle'); await page.keyboard.press('Enter'); await page.waitForSelector('#listViewItems .list-item', { timeout: 20000 });
  await page.waitForTimeout(300);
  check(/bathrooms listed, closest/.test(await page.evaluate(() => document.getElementById('srStatus').textContent)), 'says how many are listed');
  await axe(page, 'list');
  await page.focus('#listViewItems .list-item:nth-of-type(1)'); const row = await focus(page);
  await page.keyboard.press('Enter'); await page.waitForSelector('.leaflet-popup', { timeout: 8000 }); await page.waitForTimeout(900);
  let f = await focus(page); check(f.inCard && f.text.length > 5, `Enter opens the place and focus goes to its card ("${f.text}")`);
  await axe(page, 'place card');
  await page.keyboard.press('Tab'); f = await focus(page); check(f.inCard, 'the next Tab is inside the card');
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  f = await focus(page); check(!(await page.$('.leaflet-popup')) && f.id === 'listViewToggle', 'Escape closes it and focus goes back to the list button');
  await page.evaluate(() => { const p = [...document.querySelectorAll('.br-pin')].map(x => x.closest('.leaflet-marker-icon')).find(Boolean); p.focus(); }); const pin = await focus(page);
  await page.keyboard.press('Enter'); await page.waitForTimeout(1200); f = await focus(page);
  check(f.inCard && !!pin.text, 'a pin opens the same way');
  await page.keyboard.press('Escape'); await page.waitForTimeout(500); f = await focus(page); check(f.text === pin.text || f.id === 'listViewToggle', 'and gets focus back');
  console.log('Bathroom Now'); 
  await page.focus('#locateBtn'); await page.keyboard.press('Enter'); await page.waitForSelector('#bathroom-now-directions', { timeout: 30000 }); await page.waitForTimeout(400);
  const spoken = await page.evaluate(() => document.getElementById('srStatus').textContent); f = await focus(page);
  check(/mile/.test(spoken) && /(Open now|likely open|Hours unknown)/.test(spoken), 'the answer is announced: ' + spoken);
  check(/bathroom-now-card/.test(f.cls), 'and focus is on the card'); await axe(page, 'answer card');
  await page.keyboard.press('Escape'); f = await focus(page); check(f.id === 'locateBtn', 'Escape closes it, back to the button');
  console.log('windows');
  for(const [btn, id] of [['#accountToggle', 'accountPanel'], ['#menuBtn', 'settingsSheet']]){
    if(!(await page.isVisible(btn))) { check(false, btn + ' is there'); continue; }
    await page.focus(btn); await page.keyboard.press('Enter'); await page.waitForTimeout(700);
    let inside = 0; for(let i = 0; i < 45; i++){ await page.keyboard.press('Tab'); if(await page.evaluate(id => document.getElementById(id).contains(document.activeElement), id)) inside++; }
    check(inside === 45, `${id}: 45 Tabs, all inside (${inside})`); await axe(page, id);
    await page.keyboard.press('Escape'); await page.waitForTimeout(600); f = await focus(page);
    check(!(await page.isVisible('#' + id)) && '#' + f.id === btn, `${id}: Escape closes it, back to its button (${f.id})`);
  }
  check(!errors.length, 'no page errors ' + errors.slice(0, 2)); await ctx.close();
}
console.log('without an account');
{
  const { ctx, page } = await open();
  const r = await page.evaluate(async () => { openSettingsSheet(); const out = {}; const t = id => document.getElementById(id);
    const was = document.documentElement.dataset.theme; t('themeToggle').click(); out.theme = was !== document.documentElement.dataset.theme && localStorage.getItem('theme') === document.documentElement.dataset.theme;
    t('accessibleToggle').click(); out.steps = hideInaccessible === true; t('openNowToggle').click(); out.closed = showAllLocations === true; t('openNowToggle').click();
    renderMustHaves(); out.chips = [...document.querySelectorAll('.mh-chip')].filter(b => !b.hidden).map(b => b.dataset.must).join(); document.querySelector('[data-must=open]').click(); out.only = activeMustHaves().join();
    applyAuthVisibility(); out.stays = hideInaccessible; return out; });
  check(r.theme, 'dark mode works, and is remembered'); check(r.steps && r.closed && r.stays, 'Hide step-only and Hide closed work'); check(r.chips === 'open,wheelchair,changing,showers' && r.only === 'open', 'Filter offers Open now, Wheelchair, Changing table and Showers'); await ctx.close();
}
console.log('nothing sits on the Find button');
for(const [name, o] of [['phone', {}], ['small phone', { view: { width: 320, height: 568 } }], ['computer', { desk: true, view: { width: 1280, height: 800 } }]]){
  const { ctx, page } = await open(o);
  const r = await page.evaluate(async () => { const b = document.getElementById('installBanner'); b.classList.add('show'); await new Promise(r => setTimeout(r, 300)); const q = locateBtn.getBoundingClientRect();
    const clear = [.1, .3, .5, .7, .9].every(x => [.15, .5, .85].every(y => locateBtn.contains(document.elementFromPoint(q.left + q.width * x, q.top + q.height * y)))); const c = b.querySelector('.closeBtn').getBoundingClientRect(), h = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2); return { seen: b.offsetHeight > 0, clear, close: !!h && !!h.closest('.closeBtn') }; });
  if(process.env.SHOTS && name === 'phone') await page.screenshot({ path: process.env.SHOTS + '/install.png' });
  check(r.seen && r.clear && r.close, `${name}: with the Add to Home Screen note showing, the whole button can still be tapped`); await ctx.close();
}
console.log('sizes');
for(const [name, o] of [['small phone', { view: { width: 320, height: 568 } }], ['small phone, text at 150%', { view: { width: 320, height: 568 }, scale: 150 }], ['phone, text at 200%', { view: { width: 390, height: 844 }, scale: 200 }], ['phone on its side', { view: { width: 740, height: 360 } }], ['tablet on its side', { view: { width: 1180, height: 820 } }]]){
  const { ctx, page } = await open(o);
  await page.evaluate(async () => { await runBathroomNowFor({ lat: 42.6526, lng: -73.7562 }); }); await page.waitForTimeout(500);
  const r = await page.evaluate(() => { const b = document.getElementById('bathroom-now-directions'); if(!b) return null; b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(), hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); const x = document.getElementById('bathroom-now-close').getBoundingClientRect();
    return { hit: b === hit || b.contains(hit), h: Math.round(q.height), right: Math.round(q.right) <= innerWidth + 1, x: Math.round(Math.min(x.width, x.height)), sideways: document.documentElement.scrollWidth > innerWidth + 1, desk: isComputer() }; });
  if(process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replace(/\W+/g, '-')}.png` });
  check(r && r.hit && r.h >= 44 && r.right && !r.sideways, `${name}: Get Directions is on screen, ${r && r.h}px tall, nothing runs off the side`);
  if(/tablet/.test(name)) check(r && !r.desk, 'a tablet on its side is not taken for a computer'); 
  await ctx.close();
}
{
  const { ctx, page } = await open({ first: true, view: { width: 320, height: 568 } });
  const r = await page.evaluate(() => { const b = document.getElementById('onboardingClose'); if(!b || !b.getClientRects().length) return 'none'; b.scrollIntoView({ block: 'nearest' }); const q = b.getBoundingClientRect(), h = document.elementFromPoint(q.left + 20, q.top + q.height / 2); return b === h || b.contains(h); });
  check(r === true || r === 'none', 'first visit on a small phone: "just show the map" can be reached'); await ctx.close();
}
console.log('a browser that blocks all storage');
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 42.6526, longitude: -73.7562 } });
  await ctx.addInitScript(() => { for(const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { configurable: true, get(){ throw new DOMException('denied', 'SecurityError'); } }); });
  await ctx.route('**/*', (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE + '/');
  const up = await page.waitForFunction(() => typeof BUILD !== 'undefined' && document.querySelectorAll('.leaflet-marker-icon').length > 2, null, { timeout: 30000 }).then(() => true, () => false);
  check(up && !errors.length, 'the map still loads' + (errors.length ? ': ' + errors[0] : ''));
  if(up){ await page.evaluate(async () => { await runBathroomNowFor({ lat: 42.6526, lng: -73.7562 }); }); check(await page.locator('#bathroom-now-directions').count() > 0, 'and finds the closest bathroom'); }
  await ctx.close();
}
await browser.close(); server.close();
console.log(failed ? `\n${failed} failed` : '\nall access checks passed'); process.exit(failed ? 1 : 0);
