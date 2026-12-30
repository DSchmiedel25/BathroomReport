/* watch.js — is Bathroom Report working for visitors? Run every 10 minutes by watchSite (index.js).
 *
 * It looks from outside, the way a phone does: the page, the app file, the stores, the guide, sign-in and
 * the ratings database. Something that fails is tried again 40 seconds later, and only what fails twice is
 * down. One mail when something breaks, one when it is back, a reminder every few hours in between.
 *
 * It runs at Google on purpose. The site is at GitHub, so when GitHub is what broke, this still works.
 * The other way round (Google's functions down) nothing is mailed; the nightly job on GitHub notices when
 * the last check is old and goes red (see "Is the watcher alive" in bake.yml).
 *
 * public/status   what FlushPanel shows: { at, down: {key: since}, jobsAt }. No personal data.
 * monitor/site    server only: what was mailed and when. */
const SITE = 'https://bathroomreport.app';
const API_KEY = 'AIzaSyDMu-9NYeqvBD4Mbp2jctoAF89raE7p8UM';      // the public web key, same as firebase.js
const REPO = 'https://api.github.com/repos/DSchmiedel25/BathroomReport/actions/workflows/';
const HOUR = 3600e3, AGAIN_MS = 40e3, MAX_MAILS_A_DAY = 12;

const page = async (f, path, ok, method) => {
  const r = await f(SITE + path, { method: method || 'GET', headers: { 'Cache-Control': 'no-cache' } });
  if (r.status !== 200) throw new Error('answered ' + r.status);
  if (ok && !ok(await r.text())) throw new Error('opened, but the content is wrong');
};
const CHECKS = {
  site: { name: 'The site won\u2019t open', means: 'Visitors see an error instead of the map.', look: 'https://www.githubstatus.com',
    run: (f) => page(f, '/', (t) => t.includes('id="locateBtn"')) },
  app: { name: 'The app file is missing or broken', means: 'The page opens but the map and the Find button don\u2019t work.', look: 'https://www.githubstatus.com',
    run: (f) => page(f, '/app.js', (t) => t.length > 300000 && t.includes('CHAIN_REGISTRY')) },
  stores: { name: 'The stores aren\u2019t loading', means: 'The map has no pins, or few.', look: 'https://www.githubstatus.com',
    run: async (f) => { await page(f, '/store-regions-manifest.js', (t) => t.includes('regions/stores-')); await page(f, '/regions/stores-midatlantic.js', null, 'HEAD'); } },
  guide: { name: 'The guide pages won\u2019t open', means: 'People coming from Google see an error.', look: 'https://www.githubstatus.com',
    run: (f) => page(f, '/guide/', (t) => t.includes('</html>')) },
  signin: { name: 'Sign-in isn\u2019t working', means: 'People can\u2019t log in or sign up. Finding a bathroom still works.', look: 'https://status.firebase.google.com',
    run: async (f) => {
      const r = await f('https://identitytoolkit.googleapis.com/v1/projects?key=' + API_KEY, { headers: { Referer: SITE + '/' } });
      if (r.status !== 200) throw new Error('answered ' + r.status);
      if (!((await r.json()).authorizedDomains || []).includes('bathroomreport.app')) throw new Error('bathroomreport.app is no longer allowed to sign people in');
    } },
  data: { name: 'Ratings aren\u2019t loading', means: 'Star ratings and out-of-order reports don\u2019t show. Finding a bathroom still works.', look: 'https://status.firebase.google.com',
    run: async (f) => {
      const r = await f('https://firestore.googleapis.com/v1/projects/stewarts-map/databases/(default)/documents/public/pins?mask.fieldPaths=updatedAt&key=' + API_KEY, { headers: { Referer: SITE + '/' } });
      if (r.status !== 200) throw new Error('answered ' + r.status);
    } },
};
/* Looked at once an hour: things that need attention but don't stop a visitor. A check that can't tell
 * (GitHub limits questions from a shared address) returns null, and nothing changes. */
const JOBS = {
  nightly: { name: 'The nightly update failed', means: 'The site works, but corrections aren\u2019t reaching the map.', run: (f, db, now) => job(f, now, 'bake.yml', 50) },
  guidejob: { name: 'The guide pages aren\u2019t updating', means: 'The site works, but guide pages are getting old.', run: (f, db, now) => job(f, now, 'seo-pages.yml', 50) },
  held: { name: 'An update is being held back', means: 'A safety check failed, so visitors still have the last good version.', run: async (f, db, now) => {
    const r = await job(f, now, 'checks.yml', 0, 3); return r; } },
  supporter: { name: 'A Ko-fi supporter may not have their badge', means: 'The payment is recorded, but adding the badge or sending the badge email failed. Ko-fi shows who paid.', run: async (f, db, now) => {
    const q = await db.collection('kofiPayments').where('done', '==', false).limit(20).get();
    return q.docs.some((d) => now - (d.get('seenAt') || 0) > HOUR) ? 'since ' + when(Math.min(...q.docs.map((d) => d.get('seenAt') || now))) : ''; } },
};
async function job(f, now, file, staleHours, graceHours) {
  const r = await f(REPO + file + '/runs?branch=main&status=completed&per_page=10', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'bathroomreport-watch' } });
  if (r.status !== 200) return null;
  const runs = ((await r.json()).workflow_runs || []).filter((x) => x.conclusion === 'success' || x.conclusion === 'failure' || x.conclusion === 'timed_out');
  if (!runs.length) return null;
  const at = Date.parse(runs[0].updated_at);
  if (runs[0].conclusion !== 'success') return now - at > (graceHours || 0) * HOUR ? 'last try ' + when(at) : '';
  return staleHours && now - at > staleHours * HOUR ? 'hasn\u2019t run since ' + when(at) : '';
}
const when = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const lasted = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 90 ? m + ' minutes' : m < 2880 ? Math.round(m / 60) + ' hours' : Math.round(m / 1440) + ' days'; };
const describe = (k) => CHECKS[k] || JOBS[k];

let memory = null;      // the last state, for when the database is what is down

/* deps: { db, fetch, mail(subject, html), now(), sleep(ms) } so a test can run it without a network. */
async function watch({ db, fetch, mail, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const f = async (url, o) => fetch(url, { ...o, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const attempt = async (keys) => {
    const bad = {};
    await Promise.all(keys.map(async (k) => { try { await CHECKS[k].run(f); } catch (e) { bad[k] = String((e && e.message) || e).slice(0, 120); } }));
    return bad;
  };
  let bad = await attempt(Object.keys(CHECKS));
  if (Object.keys(bad).length) { await sleep(AGAIN_MS); bad = await attempt(Object.keys(bad)); }

  const ref = db.doc('monitor/site');
  let state = null, first = false;
  try { const s = await ref.get(); state = s.exists ? s.data() : {}; first = !s.exists; } catch (e) { state = memory || {}; }
  const t = now(), down = { ...(state.down || {}) }, told = { ...(state.told || {}) };
  const news = [], back = [];
  const note = (k, detail) => {                     // detail: '' fine, text broken, null can't tell
    if (detail === null) return;
    if (detail) { down[k] = down[k] || t; news.push([k, detail]); }
    else if (down[k]) { if (told[k]) back.push([k, down[k]]); delete down[k]; delete told[k]; }
  };
  for (const k of Object.keys(CHECKS)) note(k, bad[k] || '');
  let jobsAt = state.jobsAt || 0;
  if (t - jobsAt >= HOUR - 60e3) {
    jobsAt = t;
    for (const k of Object.keys(JOBS)) { let r = null; try { r = await JOBS[k].run(f, db, t); } catch (e) { /* can't tell */ } note(k, r); }
  }

  // Tell about what is new, and again after 6 hours (an outage) or a day (a job).
  const due = news.filter(([k]) => !told[k] || t - told[k] > (CHECKS[k] ? 6 : 24) * HOUR);
  const day = new Date(t).toISOString().slice(0, 10), mails = state.mails && state.mails.day === day ? state.mails.n : 0;
  let sentNow = 0;
  const send = async (subject, html) => {
    if (mails + sentNow >= MAX_MAILS_A_DAY) { console.error('watch: mail limit reached', subject); return false; }
    try { await mail(subject, html); sentNow++; return true; } catch (e) { console.error('watch: could not send', subject); return false; }
  };
  if (first) await send('Bathroom Report alerts are on', `<p>Hi Dave,</p><p>Your site is now checked every 10 minutes: the page, the app, the stores, the guide, sign-in and ratings.</p>
    <p>You\u2019ll get an email like this one if something stops working, and another when it\u2019s back. If all is well, you won\u2019t hear from it.</p>`);
  if (due.length) {
    const one = describe(due[0][0]).name;
    const ok = await send('Bathroom Report: ' + one.charAt(0).toLowerCase() + one.slice(1) + (due.length > 1 ? ` (and ${due.length - 1} more)` : ''),
      due.map(([k, detail]) => { const d = describe(k); return `<p><b>${d.name}</b> since ${when(down[k])}.<br>${d.means}<br><small>Detail: ${detail.replace(/[<>&]/g, '')}</small>${d.look ? `<br>Is it them? <a href="${d.look}">${d.look.replace('https://', '')}</a>` : ''}</p>`; }).join('')
      + '<p>If their status page is green, paste this email into your Claude chat and ask what\u2019s wrong. You\u2019ll get another email when it\u2019s fixed.</p>');
    if (ok) due.forEach(([k]) => { told[k] = t; });
  }
  if (back.length) await send('Bathroom Report: back to normal', back.map(([k, since]) => `<p>Fixed: <b>${describe(k).name}</b>. It lasted about ${lasted(t - since)}.</p>`).join(''));

  memory = { down, told, jobsAt, mails: { day, n: mails + sentNow } };
  try {
    await ref.set({ ...memory, at: t });
    await db.doc('public/status').set({ at: t, down });
  } catch (e) { console.error('watch: state not saved', e && e.message); }
  return { down, mailed: sentNow };
}
module.exports = { watch, CHECKS, JOBS, _reset: () => { memory = null; } };
