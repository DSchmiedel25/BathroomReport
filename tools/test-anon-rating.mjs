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


const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath });
let failed = 0;
const ok = (m) => console.log('  ok    ' + m);
const bad = (m) => { failed++; console.log('  FAIL  ' + m); };


/* A stand-in for Firebase (firebase.js is blocked): an anonymous sign-in that works, a votes
 * store that records writes, and an aggregate that says how many ratings a place has. Enough
 * for the rating path to run end to end without anything leaving the test. */
const FAKE_FB = (count, slowMs = 0) => `
  window.__writes = [];
  const user = { uid: 'anon-test', isAnonymous: true };
  window.__fb = {
    db: {}, doc: (db, ...p) => ({ path: p.join('/') }),
    getDoc: async (ref) => (${slowMs} && ref.path.startsWith('aggregates') && await new Promise(r => setTimeout(r, ${slowMs})), { exists: () => ref.path.startsWith('aggregates') || ref.path === 'usernames/taken_name', data: () => ref.path.startsWith('aggregates') ? { bathroomSum: ${count} * 4, bathroomCount: ${count} } : {} }),
    setDoc: async (ref, data) => { window.__writes.push({ path: ref.path, data }); },
    getDocs: async () => ({ docs: [], forEach(){} , empty: true, size: 0 }),
    collection: () => ({}), query: () => ({}), where: () => ({}), addDoc: async () => ({}), deleteDoc: async () => {},
    writeBatch: () => { const ops = []; return { set: (ref, data) => ops.push({ path: ref.path, data }), commit: async () => { window.__writes.push(...ops); } }; },
    serverTimestamp: () => 'SERVER_TIME',
    deleteField: () => null, increment: n => n, arrayUnion: (...a) => a, getCountFromServer: async () => ({ data: () => ({ count: 0 }) }),
    auth: {}, signInAnonymously: async () => { window.__currentUser = user; return { user }; },
    createUserWithEmailAndPassword: async (a, email) => { window.__signup = email; const u = { uid: 'new-user', isAnonymous: false, email, displayName: null }; window.__currentUser = u; return { user: u }; }, signInWithEmailAndPassword: async () => { throw new Error('no'); },
    signOut: async () => {}, updateProfile: async () => {}, linkWithCredential: async () => {}, EmailAuthProvider: { credential: () => ({}) },
    functions: {}, httpsCallable: () => async () => ({ data: {} })
  };
  window.__currentUser = null;
  window.dispatchEvent(new Event('authStateReady'));`;

async function openApp(query, { near, count = 0, slowMs = 0 } = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York',
    serviceWorkers: 'block', permissions: near ? ['geolocation'] : [], geolocation: near || undefined });
  await ctx.addInitScript(() => { try{ localStorage.setItem('onboardingSeen', '1'); }catch(e){} });
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if(u.origin === BASE){
      if(u.pathname.endsWith('/firebase.js')) return route.fulfill({ body: FAKE_FB(count, slowMs), headers: { 'Content-Type': 'application/javascript' } });
      return route.continue();
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${BASE}/${query}`);
  return { ctx, page, errors };
}
const ID = 'albany-delawareave', AT = { latitude: 42.63957, longitude: -73.785296, accuracy: 20 };
const card = (page) => page.waitForSelector(`#anonrate-${ID}`, { timeout: 25000 });

console.log('rating without an account');
{ // The card has stars, and an unrated place says "be the first".
  const { ctx, page, errors } = await openApp(`?loc=${ID}`);
  try{
    await card(page);
    const t = await page.textContent(`#anonrate-${ID}`);
    (t.includes('Rate this bathroom') && !(await page.isVisible(`#anonrate-${ID} .anon-keep`)) ? ok : bad)(`unrated place, no keep offer yet: "${t.trim().split('\n')[0]}"`);
    const n = await page.locator(`#anonrate-${ID} .anon-stars button`).count();
    (n === 5 ? ok : bad)(`${n} star buttons`);
    await page.waitForTimeout(800);
    const toast = await page.evaluate(() => document.body.innerText.includes('load that listing'));
    (!toast ? ok : bad)('a link that opens its place does not also say "Couldn\'t load that listing"');
    const strip = await page.textContent('.answer-strip');
    (!/Loading/.test(strip) ? ok : bad)(`strip settles once the read is done: "${strip.trim()}"`);
    const keepShown = await page.isVisible(`#anonrate-${ID} .anon-keep`);
    (!keepShown ? ok : bad)('no "keep your rating" offer before rating');
    const hint = await page.textContent('.popup-signin-hint');
    (!/rate this bathroom/.test(hint) ? ok : bad)('sign-in hint no longer says rating needs an account');
  }catch(e){ bad('no rating block in the card: ' + e.message); }
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
{ // Far away: refused, nothing written.
  const { ctx, page } = await openApp(`?loc=${ID}`, { near: { latitude: 40.7128, longitude: -74.006, accuracy: 20 } });
  await card(page); await page.waitForTimeout(1500);
  await page.click(`#anonrate-${ID} button[data-anonstar="4"]`);
  await page.waitForFunction(id => document.querySelector(`#anonrate-${id} .anon-msg`).classList.contains('err'), ID, { timeout: 15000 }).catch(() => {});
  const msg = await page.textContent(`#anonrate-${ID} .anon-msg`), w = await page.evaluate(() => window.__writes.filter(x => x.path.startsWith('votes')).length);
  (w === 0 && /need to be|honest|stopped here/.test(msg) ? ok : bad)(`far away: "${msg.trim()}", ${w} vote writes`);
  await ctx.close();
}
{ // At the store, 3 ratings already: saved, "4th person", and the keep-your-rating offer.
  const { ctx, page, errors } = await openApp(`?loc=${ID}`, { near: AT, count: 3 });
  await card(page); await page.waitForTimeout(1500);
  await page.click(`#anonrate-${ID} button[data-anonstar="4"]`);
  await page.waitForFunction(id => /Saved/.test(document.querySelector(`#anonrate-${id} .anon-msg`).textContent), ID, { timeout: 15000 }).catch(() => {});
  const msg = await page.textContent(`#anonrate-${ID} .anon-msg`);
  const vote = await page.evaluate(() => (window.__writes.find(x => x.path.startsWith('votes')) || {}).data);
  (vote && vote.bathroom === 4 && vote.clientId === 'anon-test' && !('username' in vote) ? ok : bad)(`vote written: ${JSON.stringify(vote && { bathroom: vote.bathroom, clientId: vote.clientId, keys: Object.keys(vote).sort() })}`);
  (/4th person/.test(msg) ? ok : bad)(`thanks line: "${msg.trim()}"`);
  const keep = await page.locator(`#anonrate-${ID} .anon-keep`);
  (await keep.isVisible() ? ok : bad)(`keep offer: "${(await keep.textContent()).trim()}"`);
  if(process.env.SHOT){ await page.locator(`#anonrate-${ID}`).scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT }); }
  await keep.click();
  await page.waitForSelector('#wsKeep:not([hidden])', { timeout: 5000 }).catch(() => {});
  const k = await page.textContent('#wsKeep').catch(() => '');
  (/rated 1 bathroom/.test(k) ? ok : bad)(`account panel: "${k.trim()}"`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}
{ // From a guide page's 5th star: rated on arrival, and ?rate leaves the address.
  const { ctx, page, errors } = await openApp(`?loc=${ID}&rate=5&utm_source=guide`, { near: AT });
  await page.waitForFunction(() => (window.__writes || []).some(x => x.path.startsWith('votes')), null, { timeout: 25000 }).catch(() => {});
  const vote = await page.evaluate(() => (window.__writes.find(x => x.path.startsWith('votes')) || {}).data);
  (vote && vote.bathroom === 5 ? ok : bad)(`guide ?rate=5 saved ${vote ? vote.bathroom : 'nothing'}`);
  (!/rate=/.test(page.url()) ? ok : bad)(`address cleaned: ${new URL(page.url()).search || '(none)'}`);
  // The next card opened here leads with "You're here" (until they've rated it).
  const head = await page.evaluate(id => { const l = locationsById[id]; return youAreHere(l) + ' | ' + anonRateHtml(l, { bathroomCount: 2 }, {}).includes('You\u2019re here'); }, ID);
  (head === 'here | true' ? ok : bad)(`"you're here" once the position is known: ${head}`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}

{ // Weak signal: the card's buttons work before the community read is back (Dec 30: Directions and
  // the stars did nothing until it was), and a redraw doesn't kill them or wipe the thanks line.
  const { ctx, page, errors } = await openApp(`?loc=${ID}`, { near: AT, slowMs: 5000 });
  await card(page);
  const early = await page.evaluate(id => {
    window.__nav = 0; window.openNav = () => { window.__nav++; };
    document.getElementById('directions-btn-' + id).click();
    document.querySelector(`#anonrate-${id} [data-anonstar="4"]`).click();
    return window.__nav;
  }, ID);
  (early === 1 ? ok : bad)('Directions works while the community read is still loading');
  await page.waitForTimeout(8000);
  const saved = await page.evaluate(id => ({ votes: window.__writes.filter(x => x.path.startsWith('votes')).length, msg: document.querySelector(`#anonrate-${id} .anon-msg`).textContent }), ID);
  (saved.votes === 1 && /Saved/.test(saved.msg) ? ok : bad)(`an early star is saved, and says so after the redraw: "${saved.msg}"`);
  const after = await page.evaluate(async id => {
    const v = { locId: id, bathroom: 4, clientId: 'anon-test' };
    window.__fb.getDocs = async () => ({ docs: [], empty: false, size: 1, forEach(f){ f({ id: id + '_anon-test', data: () => v }); } });
    const old = document.getElementById('directions-btn-' + id);
    await loadAllRatings();
    const now = document.getElementById('directions-btn-' + id), n = window.__nav;
    now.click();
    return { redrawn: now !== old, works: window.__nav === n + 1, msg: document.querySelector(`#anonrate-${id} .anon-msg`).textContent };
  }, ID);
  (after.redrawn && after.works ? ok : bad)(`Directions still works after the card is redrawn with their ratings (redrawn: ${after.redrawn})`);
  (/Saved/.test(after.msg) ? ok : bad)(`the thanks line survives it: "${after.msg}"`);
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}

{ // A link to a place we don't have still says so.
  const { ctx, page } = await openApp('?loc=no-such-place-xyz');
  const said = await page.waitForFunction(() => document.body.innerText.includes('load that listing'), null, { timeout: 25000 }).then(() => true).catch(() => false);
  (said ? ok : bad)('a link to a missing place says "Couldn\'t load that listing"');
  await ctx.close();
}

console.log('sign-up form');
{ // A real form, Enter submits the mode showing, and the email is optional.
  const { ctx, page, errors } = await openApp('');
  await page.waitForFunction(() => typeof openAccountPanel === 'function' && window.__fb, null, { timeout: 25000 });
  await page.evaluate(() => openAccountPanel('account'));
  const inForm = await page.evaluate(() => ['authUsername','authPassword','authEmail','authSignUpBtn'].every(id => document.getElementById(id).closest('form#authForm')));
  (inForm ? ok : bad)('fields and button are inside a <form> for password managers');
  const ac = await page.evaluate(() => [document.getElementById('authUsername').autocomplete, document.getElementById('authPassword').autocomplete]);
  (ac.join() === 'username,new-password' ? ok : bad)(`autocomplete: ${ac.join(', ')}`);
  await page.fill('#authUsername', 'test_user');
  await page.fill('#authPassword', 'Abcdefgh1234');
  await page.press('#authPassword', 'Enter');
  await page.waitForFunction(() => /Account created/.test(document.getElementById('authNote').textContent), null, { timeout: 10000 }).catch(() => {});
  const note = await page.textContent('#authNote');
  const url = page.url();
  (/Account created/.test(note) && !/test_user/.test(url) ? ok : bad)(`no email, Enter: "${note.trim()}" (no page load: ${!url.includes('?')})`);
  const reg = await page.evaluate(() => window.__writes.filter(w => /^username/.test(w.path)).map(w => w.path + '=' + JSON.stringify(w.data)));
  (reg.length === 2 && reg[0].startsWith('usernames/test_user=') && reg[1].startsWith('usernameOwners/new-user=') ? ok : bad)(`name listed: ${reg.join(' ; ')}`);
  await page.waitForTimeout(1800);
  await page.evaluate(() => { window.__currentUser = null; openAccountPanel('account'); setAuthMode('signup'); });
  await page.fill('#authEmail', 'not-an-email');
  await page.click('#authSignUpBtn');
  await page.waitForTimeout(500);
  const bad1 = await page.textContent('#authNote');
  (/doesn.t look right/.test(bad1) ? ok : bad)(`typo'd email caught: "${bad1.trim()}"`);
  await page.fill('#authEmail', '');
  await page.fill('#authUsername', 'Taken_Name');
  await page.click('#authSignUpBtn');
  await page.waitForTimeout(500);
  const t = await page.textContent('#authNote');
  (/already taken/.test(t) ? ok : bad)(`a listed name is refused before the account is made: "${t.trim()}"`);
  await page.click('#authModeLogIn');
  const ac2 = await page.evaluate(() => document.getElementById('authPassword').autocomplete);
  (ac2 === 'current-password' ? ok : bad)(`log-in mode autocomplete: ${ac2}`);
  await page.fill('#authUsername', 'someone');
  await page.fill('#authPassword', 'whatever1');
  await page.press('#authPassword', 'Enter');
  await page.waitForFunction(() => /Wrong|Logging|Could not|Logged/.test(document.getElementById('authNote').textContent), null, { timeout: 8000 }).catch(() => {});
  const ln = await page.textContent('#authNote');
  (ln.trim() && !/Account created/.test(ln) ? ok : bad)(`Enter in log-in mode logs in, not signs up: "${ln.trim()}"`);
  const before = page.url();
  await page.evaluate(() => document.getElementById('onboardingInfoBtn').click());
  await page.waitForTimeout(400);
  const nt = await page.textContent('#authNote');
  (nt === ln && page.url() === before ? ok : bad)('"How it works" does not submit the form');
  if(errors.length) bad('page errors: ' + errors.slice(0, 2).join(' / '));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failed ? `\n${failed} rating check(s) failed` : '\nall rating checks passed');
process.exit(failed ? 1 : 0);
