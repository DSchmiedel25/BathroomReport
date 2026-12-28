#!/usr/bin/env node
/* Continue with Google, end to end against a stand-in Firebase (firebase.js is faked; every
 * outside host is blocked, so nothing reaches production).
 *
 * Checks: a new Google account never shows or writes its Google name or Gmail address, gets the
 * username step, can't take a listed name, and claims a free one in the register; a returning
 * account skips the step; a closed popup says nothing and a blocked one says why.
 *
 *   APP_ROOT=. LEAFLET_DIR=... CHROMIUM_PATH=... node tools/test-google.mjs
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

const LEAFLET_DIR = process.env.LEAFLET_DIR;
const LEAFLET_FILES = {
  'leaflet.markercluster.js': 'leaflet.markercluster/dist/leaflet.markercluster.js',
  'leaflet.js': 'leaflet/dist/leaflet.js',
  'leaflet.css': 'leaflet/dist/leaflet.css',
  'MarkerCluster.css': 'leaflet.markercluster/dist/MarkerCluster.css',
  'MarkerCluster.Default.css': 'leaflet.markercluster/dist/MarkerCluster.Default.css',
};
const CDN_OK = /(^|\.)(unpkg\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)$/;

const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath });
let failed = 0;
const ok = (m) => console.log('  ok    ' + m);
const bad = (m) => { failed++; console.log('  FAIL  ' + m); };



const FAKE_FB = (opts) => `
  window.__writes = []; window.__profile = [];
  window.__owned = ${opts.owned ? JSON.stringify(opts.owned) : 'null'};
  const gUser = { uid: 'g1', isAnonymous: false, email: 'someone@gmail.com', displayName: 'Real Person', photoURL: 'https://x/p.jpg', providerData: [{ providerId: 'google.com' }] };
  const daveUser = { uid: 'u-dave', isAnonymous: false, email: 'dave@stewarts-map.local', displayName: 'Dave', photoURL: null,
    providerData: [{ providerId: 'password' }${opts.linked ? ", { providerId: 'google.com' }" : ''}] };
  class GoogleAuthProvider { setCustomParameters(){} static credentialFromError(){ return {}; } }
  window.__fb = {
    db: {}, doc: (db, ...p) => ({ path: p.join('/') }),
    getDoc: async (ref) => {
      if(ref.path === 'usernameOwners/g1') return { exists: () => !!window.__owned, data: () => ({ name: window.__owned && window.__owned.toLowerCase() }) };
      if(ref.path.startsWith('usernames/')){
        const n = ref.path.split('/')[1];
        const has = n === 'taken_name' || (window.__owned && n === window.__owned.toLowerCase());
        return { exists: () => has, data: () => ({ name: n === 'taken_name' ? 'Taken_Name' : window.__owned }) };
      }
      return { exists: () => false, data: () => ({}) };
    },
    setDoc: async (ref, data) => { window.__writes.push({ path: ref.path, data }); },
    getDocs: async () => ({ docs: [], forEach(){}, empty: true, size: 0 }),
    collection: () => ({}), query: () => ({}), where: () => ({}), addDoc: async (c, data) => { window.__writes.push({ path: 'add', data }); return {}; }, deleteDoc: async () => {},
    writeBatch: () => { const ops = []; return { set: (ref, data) => ops.push({ path: ref.path, data }), commit: async () => { window.__writes.push(...ops); const o = ops.find(x => x.path === 'usernameOwners/g1'); const u = ops.find(x => x.path.startsWith('usernames/')); if(o && u) window.__owned = u.data.name; } }; },
    serverTimestamp: () => 'SERVER_TIME',
    deleteField: () => null, increment: n => n, arrayUnion: (...a) => a, getCountFromServer: async () => ({ data: () => ({ count: 0 }) }),
    auth: { currentUser: null }, signInAnonymously: async () => { throw new Error('unused'); },
    createUserWithEmailAndPassword: async () => { throw new Error('unused'); }, signInWithEmailAndPassword: async () => { throw new Error('unused'); },
    signOut: async () => {}, linkWithCredential: async () => {}, EmailAuthProvider: { credential: () => ({}) },
    updateProfile: async (u, p) => { window.__profile.push(p); Object.assign(u, p); },
    GoogleAuthProvider,
    signInWithPopup: async () => {
      ${opts.popupError ? `throw Object.assign(new Error('x'), { code: '${opts.popupError}' });` : ''}
      const who = ${opts.linked ? 'daveUser' : 'gUser'};
      window.__fb.auth.currentUser = who; window.__currentUser = who;
      setTimeout(() => window.dispatchEvent(new Event('authStateReady')), 0);
      return { user: who };
    },
    linkWithPopup: async (u) => {
      ${opts.linkError ? `throw Object.assign(new Error('x'), { code: '${opts.linkError}' });` : ''}
      u.providerData.push({ providerId: 'google.com' }); u.displayName = 'Real Person'; u.photoURL = 'https://x/p.jpg';
      return { user: u };
    }, signInWithCredential: async () => { throw new Error('unused'); },
    getAdditionalUserInfo: () => ({ isNewUser: ${opts.owned ? 'false' : 'true'} }),
    functions: {}, httpsCallable: () => async () => ({ data: {} })
  };
  window.__currentUser = ${opts.startDave ? 'daveUser' : 'null'};
  window.__fb.auth.currentUser = window.__currentUser;
  window.dispatchEvent(new Event('authStateReady'));`;

async function openApp(opts = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin === BASE){
      if(u.pathname.endsWith('/firebase.js')) return route.fulfill({ body: FAKE_FB(opts), headers: { 'Content-Type': 'application/javascript' } });
      return route.continue();
    }
    const leaf = Object.keys(LEAFLET_FILES).find(k => u.pathname.replace('.min.', '.').endsWith('/' + k));
    if(leaf && LEAFLET_DIR) return route.fulfill({ path: path.join(LEAFLET_DIR, LEAFLET_FILES[leaf]), headers: { 'Content-Type': leaf.endsWith('.css') ? 'text/css' : 'application/javascript', 'Access-Control-Allow-Origin': '*' } });
    if(leaf && CDN_OK.test(u.hostname)) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => typeof openAccountPanel === 'function' && window.__fb, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  await page.evaluate(() => openAccountPanel('account'));
  if(!opts.startDave) await page.waitForSelector('#authGoogleBtn', { state: 'visible', timeout: 10000 });
  return { ctx, page, errors };
}
const leak = (t) => /Real Person|someone/i.test(t);

console.log('new Google account');
{
  const { ctx, page, errors } = await openApp();
  await page.click('#authGoogleBtn');
  await page.waitForSelector('#pickNameCard:not([hidden])', { timeout: 10000 }).then(() => ok('username step shown'), () => bad('no username step'));
  const prof = await page.evaluate(() => window.__profile);
  (prof.some(p => p.displayName === null) ? ok : bad)('Google name cleared from the profile');
  const btn = await page.textContent('#accountToggle');
  (!leak(btn) ? ok : bad)(`account button has no Google name or Gmail: "${btn.trim()}"`);
  const hidden = await page.evaluate(() => ['acctEmailRow', 'acctPasswordRow'].every(id => document.getElementById(id).hidden));
  (hidden ? ok : bad)('password and recovery-email rows hidden');
  await page.fill('#pickNameInput', 'Taken_Name');
  await page.click('#pickNameBtn');
  await page.waitForFunction(() => /taken/.test(document.getElementById('pickNameNote').textContent), null, { timeout: 8000 }).then(() => ok('a listed name is refused'), () => bad('taken name not refused'));
  await page.fill('#pickNameInput', 'Road_Tripper');
  await page.click('#pickNameBtn');
  await page.waitForSelector('#pickNameCard[hidden]', { state: 'attached', timeout: 8000 }).then(() => ok('username step closes'), () => bad('username step stayed open'));
  const w = await page.evaluate(() => window.__writes.filter(x => /^username/.test(x.path)).map(x => x.path + '=' + x.data.name));
  (w.includes('usernames/road_tripper=Road_Tripper') && w.includes('usernameOwners/g1=road_tripper') ? ok : bad)('claimed in the register: ' + w.join(', '));
  const btn2 = await page.textContent('#accountToggle');
  (/Road_Tripper/.test(btn2) ? ok : bad)(`account button shows the username: "${btn2.trim()}"`);
  const all = JSON.stringify(await page.evaluate(() => window.__writes));
  (!leak(all) ? ok : bad)('no write carries the Google name or Gmail address');
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
console.log('returning Google account');
{
  const { ctx, page, errors } = await openApp({ owned: 'Road_Tripper' });
  await page.click('#authGoogleBtn');
  await page.waitForFunction(() => /Road_Tripper/.test(document.getElementById('accountToggle').textContent), null, { timeout: 8000 }).then(() => ok('signed in under its username'), () => bad('name not loaded'));
  (await page.evaluate(() => document.getElementById('pickNameCard').hidden) ? ok : bad)('no username step');
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
console.log('rate a recent stop from the passport');
{
  const { ctx, page, errors } = await openApp({ owned: 'Road_Tripper' });
  await page.click('#authGoogleBtn');
  await page.waitForFunction(() => /Road_Tripper/.test(document.getElementById('accountToggle').textContent), null, { timeout: 8000 });
  const id = await page.evaluate(() => Object.keys(markers)[0]);
  await page.evaluate(() => openAccountPanel('account'));
  await page.evaluate((id) => openStop(id), id);
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => ({ panel: document.getElementById('accountPanel').classList.contains('show'), card: !!document.querySelector('.leaflet-popup') }));
  (!st.panel && st.card ? ok : bad)(`Rate closes the passport and opens the card (panel open: ${st.panel}, card: ${st.card})`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
console.log('link Google to a username account');
{
  const { ctx, page, errors } = await openApp({ startDave: true });
  await page.waitForSelector('#acctGoogleRow', { state: 'attached' });
  const vis = await page.evaluate(() => !document.getElementById('acctGoogleRow').hidden);
  (vis ? ok : bad)('Settings offers "Sign in with Google too" to a username account');
  await page.evaluate(() => document.getElementById('acctGoogleRow').click());
  await page.waitForFunction(() => /Google added/.test(document.getElementById('acctGoogleNote').textContent), null, { timeout: 8000 })
    .then(() => ok('linked'), () => bad('link did not finish'));
  const st = await page.evaluate(() => ({ dn: window.__currentUser.displayName, photo: window.__currentUser.photoURL,
    chip: document.getElementById('acctGoogleChip').style.display !== 'none', btn: document.getElementById('accountToggle').textContent }));
  (st.dn === 'Dave' && !st.photo ? ok : bad)(`username kept after linking (displayName "${st.dn}")`);
  (st.chip && /Dave/.test(st.btn) ? ok : bad)(`shows Linked; top button "${st.btn.trim()}"`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
{
  const { ctx, page } = await openApp({ startDave: true, linkError: 'auth/credential-already-in-use' });
  await page.waitForSelector('#acctGoogleRow', { state: 'attached' });
  await page.evaluate(() => document.getElementById('acctGoogleRow').click());
  await page.waitForTimeout(600);
  const t = await page.textContent('#acctGoogleNote');
  (/already has its own/.test(t) ? ok : bad)(`a Google account with its own account is refused: "${t.trim()}"`);
  await ctx.close();
}
{
  const { ctx, page, errors } = await openApp({ linked: true });
  await page.click('#authGoogleBtn');
  await page.waitForFunction(() => /Dave/.test(document.getElementById('accountToggle').textContent), null, { timeout: 8000 })
    .then(() => ok('Continue with Google logs in to the linked username account as Dave'), () => bad('linked sign-in lost the name'));
  const st = await page.evaluate(() => ({ prof: window.__profile, pick: document.getElementById('pickNameCard').hidden }));
  (!st.prof.length && st.pick ? ok : bad)(`profile untouched, no username step (${JSON.stringify(st.prof)})`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
console.log('popup problems');
for(const [code, expect] of [['auth/popup-closed-by-user', null], ['auth/popup-blocked', /blocked/]]){
  const { ctx, page } = await openApp({ popupError: code });
  await page.click('#authGoogleBtn');
  await page.waitForTimeout(600);
  const shown = await page.evaluate(() => { const n = document.getElementById('authGoogleNote'); return n.hidden ? '' : n.textContent; });
  ((expect ? expect.test(shown) : shown === '') ? ok : bad)(`${code}: ${shown ? '"' + shown + '"' : 'nothing shown'}`);
  await ctx.close();
}

await browser.close(); server.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
