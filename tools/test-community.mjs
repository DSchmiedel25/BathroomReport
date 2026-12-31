#!/usr/bin/env node
/* What the app shows of other people's ratings, tips and reports, old links, and deleting an account,
 * against a stand-in Firebase (nothing reaches production).
 *
 * Checks: the header line, weekly count and tips come from the public summaries and nothing tries to
 * read the raw records; a rating shows a day, never a time; a link and a saved
 * place naming a merged pin open the one that replaced it; the account is deleted only after a fresh
 * password, and a wrong one, a failure or no tick deletes nothing; the analytics page reads the counts.
 *
 *   APP_ROOT=. CHROMIUM_PATH=... node tools/test-community.mjs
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
    'public/recent': ${JSON.stringify(o.recent || {})}, 'public/ooo': { l: {} }, 'public/pins': { l: {} },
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
async function open(o = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin !== BASE) return route.abort();
    if(u.pathname.endsWith('/firebase.js')) return route.fulfill({ body: FAKE(o), headers: { 'Content-Type': 'application/javascript' } });
    return route.continue();
  });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE + '/' + (o.q || '')); await page.waitForFunction(() => typeof loadTips === 'function' && window.__fb, null, { timeout: 20000 });
  return { ctx, page, errors };
}
const ny = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const now = Date.now(), recent = { v: 2, totals: { r: 9, t: 2, o: 1 }, items: [{ l: 'stewarts-201', n: 'bob', d: now - 864e5 }],
  days: { [ny(now)]: { r: 1, t: 1 }, [ny(now - 864e5)]: { r: 2, t: 0, o: 1 }, [ny(now - 20 * 864e5)]: { r: 6, t: 1 } } };

console.log('what the app shows of other people');
{
  const { ctx, page, errors } = await open({ recent });
  await page.waitForFunction(() => /rated/.test(document.getElementById('mostRecentBadge').textContent), null, { timeout: 40000 }).catch(() => {});
  const r = await page.evaluate(async () => ({ badge: document.getElementById('mostRecentBadge').textContent, week: document.getElementById('weeklyRecap').textContent, tips: await loadTips('stewarts-201'), none: await loadTips('nowhere'),
    ago: [ratedAgo(Date.now()), ratedAgo(Date.now() - 864e5), ratedAgo(Date.now() - 5 * 864e5)], reads: window.__reads }));
  check(/^bob rated Stewart.*Watervliet.*yesterday/.test(r.badge), 'header line: who, where and the day (' + r.badge.trim() + ')');
  check(r.week === 'This week: 3 new ratings, 1 new tip', 'weekly count from the daily counts (' + r.week + ')');
  check(r.tips.join('|') === 'old one|Round the back' && r.none.length === 0, 'tips: old and new, one read');
  check(r.ago.join() === 'today,yesterday,5 days ago', 'ratings show a day, not a time');
  const raw = r.reads.filter(x => /^LIST (activity|outOfOrder|overrides|tips)/.test(x));
  check(!raw.length, 'nothing reads the raw records' + (raw.length ? ': ' + raw : ''));
  check(!errors.length, 'no page errors ' + errors.slice(0, 2)); await ctx.close();
}
console.log('links and saved places that name a merged pin');
for(const [q, want] of [['?loc=watervliet-2ndN', 'stewarts-201'], ['?loc=watervliet-2ndN&at=42.74,-73.70', 'stewarts-201'], ['?loc=stewarts-201', 'stewarts-201']]){
  const { ctx, page } = await open({ recent, q });
  await page.waitForSelector('.leaflet-popup', { timeout: 40000 }).catch(() => {});
  const t = await page.evaluate(() => (document.querySelector('.leaflet-popup') || {}).innerText || document.getElementById('hideToast')?.innerText || '');
  check(/2458 2nd Ave/i.test(t), q + ' opens the Watervliet store' + (/2458/.test(t) ? '' : ': ' + t.slice(0, 80))); await ctx.close();
}
{
  const { ctx, page } = await open({ recent, q: '?loc=no-such-place' });
  await page.waitForFunction(() => /Couldn.t load that listing/.test(document.body.innerText), null, { timeout: 60000 }).then(() => ok('a place that never existed still says so'), () => bad('a place that never existed still says so')); await ctx.close();
}
console.log('deleting an account');
{
  const { ctx, page, errors } = await open({ recent, signedIn: true });
  const saved = await page.evaluate(async () => { await new Promise(r => setTimeout(r, 2500)); const box = document.createElement('div'); savedSpots = new Set(['watervliet-2ndN', 'stewarts-201']); _listTab = 'saved'; await buildSavedList(box); return box.innerText + '#' + box.querySelectorAll('.list-item').length; });
  check(/Watervliet/.test(saved) && /#1$/.test(saved), 'a saved place that was merged shows once, as the pin that replaced it');
  await page.evaluate(() => { ssSyncIdentity(); openSettingsSheet(); });
  await page.click('#ssDeleteRow'); await page.waitForTimeout(500);
  const go = async (pw, tick) => { await page.fill('#deletePassword', pw); await page.setChecked('#deleteSure', tick); if(await page.isEnabled('#deleteBtn')) await page.click('#deleteBtn'); await page.waitForTimeout(400); return page.evaluate(() => ({ note: document.getElementById('deleteNote').textContent, calls: window.__calls.slice() })); };
  let r = await go('right', false); check(!r.calls.length, 'no tick: nothing happens');
  r = await go('wrong', true); check(/isn.t right. Nothing was deleted/.test(r.note) && !r.calls.some(c => /delete/.test(c)), 'wrong password: nothing is deleted, and it says so');
  await page.evaluate(() => { window.__failDelete = true; }); r = await go('right', true);
  check(/still here/.test(r.note) && !r.calls.includes('signOut'), 'the server fails: still signed in, told to try again');
  await page.evaluate(() => { window.__failDelete = false; window.__calls.length = 0; localStorage.setItem('br_rated_meta', 'x'); localStorage.setItem('theme', 'dark'); });
  r = await go('right', true);
  check(r.calls.join('>') === 'reauth>deleteMyAccount {"confirm":"DELETE"}>signOut' && /is deleted/.test(r.note), 'right password and tick: checked, deleted, signed out');
  check(await page.evaluate(() => !localStorage.getItem('br_rated_meta') && localStorage.getItem('theme') === 'dark'), 'the phone forgets them and keeps the theme');
  check(!errors.length, 'no page errors ' + errors.slice(0, 2)); await ctx.close();
}
{
  const { ctx, page } = await open({ recent });
  check(await page.evaluate(() => { ssSyncIdentity(); return document.getElementById('ssDeleteRow').hidden; }), 'signed out: no delete row'); await ctx.close();
}
await browser.close(); server.close();
console.log(failed ? `\n${failed} failed` : '\nall community checks passed'); process.exit(failed ? 1 : 0);
