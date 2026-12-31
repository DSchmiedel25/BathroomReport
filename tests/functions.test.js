/* functions.test.js — the Cloud Functions themselves, against the Firestore and Auth emulators.
 *
 *   npx firebase emulators:exec --only firestore,auth --project bathroomreport-rules-test 'npx jest tests/functions.test.js'
 *
 * Mail never leaves: the call to Resend is replaced and every message is kept in `sent`. */
const path = require('path');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('run inside the emulators');
process.env.RESEND_API_KEY = 'test'; process.env.GCLOUD_PROJECT = 'bathroomreport-rules-test';
const fns = require('../functions/index.js');
const F = path.join(__dirname, '../functions');
const { getFirestore } = require(require.resolve('firebase-admin/firestore', { paths: [F] }));
const { getAuth } = require(require.resolve('firebase-admin/auth', { paths: [F] }));
const db = getFirestore();

jest.setTimeout(30000);      // the first call wakes the emulators
const sent = []; let mailUp = true, placeList = null, moved = {}; const realFetch = global.fetch;
beforeAll(() => { global.fetch = async (url, o) => {
  if (String(url).endsWith('/regions/place-ids.bin')) return placeList ? { status: 200, arrayBuffer: async () => placeList } : { status: 404 };
  if (String(url).endsWith('/regions/moved-ids.json')) return { status: 200, json: async () => moved };
  if (!String(url).includes('api.resend.com')) return realFetch(url, o);
  if (!mailUp) return { ok: false, status: 500, text: async () => 'down' };
  sent.push(JSON.parse(o.body)); return { ok: true, status: 200, text: async () => '' };
}; });
beforeEach(async () => {
  sent.length = 0; mailUp = true;
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
  const { users } = await getAuth().listUsers(); if (users.length) await getAuth().deleteUsers(users.map(u => u.uid));
});
const person = (name) => getAuth().createUser({ email: `${name}@stewarts-map.local`, password: 'pw123456', displayName: name }).then(u => u.uid);
const set = (uid, email, token = {}) => fns.setRecoveryEmail.run({ auth: { uid, token }, data: { email } });
const confirm = (m) => { const u = new URL(m.html.match(/href="([^"]+)"/)[1]); return fns.confirmRecoveryEmail.run({ data: { uid: u.searchParams.get('uid'), token: u.searchParams.get('t') } }); };
const rec = async (uid) => (await db.doc('recovery/' + uid).get()).data();
const wait = (uid) => db.doc('recovery/' + uid).set({ lastSentAt: 0, lastResetAt: 0 }, { merge: true });   // past the one-minute gap
const reset = (username) => fns.requestPasswordReset.run({ data: { username } });

describe('recovery email', () => {
  test('first address: waits for its link, then works', async () => {
    const u = await person('ann');
    await set(u, 'Ann@Example.com');
    expect(await rec(u)).toMatchObject({ email: 'ann@example.com', pendingEmail: 'ann@example.com', verified: false });
    await reset('ann'); expect(sent).toHaveLength(1);           // not confirmed yet: no reset mail
    await confirm(sent[0]);
    const d = await rec(u); expect(d).toMatchObject({ email: 'ann@example.com', verified: true });
    expect(d.pendingEmail).toBeUndefined(); expect(d.tokenHash).toBeUndefined();
    await reset('ann'); expect(sent[1].to).toBe('ann@example.com');
  });
  test('a typo or a failed send does not cost you the address that works', async () => {
    const u = await person('bob'); await set(u, 'bob@real.com'); await confirm(sent[0]); await wait(u);
    await set(u, 'bob@typo.com');
    expect(await rec(u)).toMatchObject({ email: 'bob@real.com', verified: true, pendingEmail: 'bob@typo.com' });
    await reset('bob'); expect(sent[sent.length - 1]).toMatchObject({ to: 'bob@real.com' });
    await wait(u); mailUp = false;
    await expect(set(u, 'bob@other.com')).rejects.toThrow();
    expect(await rec(u)).toMatchObject({ email: 'bob@real.com', verified: true });
  });
  test('confirming a new address swaps it in and tells the old one', async () => {
    const u = await person('cat'); await set(u, 'cat@old.com'); await confirm(sent[0]); await wait(u);
    await set(u, 'cat@new.com'); const link = sent[1]; await confirm(link);
    expect(await rec(u)).toMatchObject({ email: 'cat@new.com', verified: true });
    expect(sent[2]).toMatchObject({ to: 'cat@old.com' }); expect(sent[2].html).not.toMatch(/cat@new/);
    await expect(confirm(link)).rejects.toMatchObject({ code: 'permission-denied' });   // one use
  });
  test('a link sent before this change still works', async () => {
    const u = await person('old');
    const t = 'a'.repeat(64), h = require('crypto').createHash('sha256').update(t).digest('hex');
    await db.doc('recovery/' + u).set({ email: 'old@x.com', verified: false, tokenHash: h, tokenExpires: Date.now() + 1e6 });
    await fns.confirmRecoveryEmail.run({ data: { uid: u, token: t } });
    expect(await rec(u)).toMatchObject({ email: 'old@x.com', verified: true });
  });
  test('throwaway users cannot send mail; a just-upgraded account can', async () => {
    const anon = (await getAuth().createUser({})).uid;
    await expect(set(anon, 'victim@x.com')).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(set('nobody', 'victim@x.com')).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(sent).toHaveLength(0);
    await set(await person('new'), 'new@x.com', { firebase: { sign_in_provider: 'anonymous' } });
    expect(sent).toHaveLength(1);
  });
  test('the mail carries nothing the sender chose', async () => {
    await set(await person('evil'), 'victim@x.com', { name: 'You won! Visit bad.example' });
    expect(sent[0].html).not.toMatch(/won|evil/);
  });
  test('three a day per account, and per address across accounts', async () => {
    const u = await person('eve');
    for (let i = 0; i < 3; i++) { await set(u, `e${i}@x.com`); await wait(u); }
    await expect(set(u, 'e9@x.com')).rejects.toMatchObject({ code: 'resource-exhausted', details: { limit: 'day' } });
    for (let i = 0; i < 3; i++) await set(await person('p' + i), 'victim@x.com');
    await expect(set(await person('p9'), 'victim@x.com')).rejects.toMatchObject({ code: 'resource-exhausted' });
    expect(sent).toHaveLength(6);
    const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);      // tomorrow it starts over
    for (const d of (await db.collection('mailLimits').get()).docs) await d.ref.update({ day });
    await set(u, 'e9@x.com'); expect(sent).toHaveLength(7);
  });
  test('resets stop at five a day and never say so; stored limits hold no address', async () => {
    const u = await person('fay'); await set(u, 'fay@x.com'); await confirm(sent[0]); sent.length = 0;
    for (let i = 0; i < 7; i++) { expect(await reset('fay')).toEqual({ ok: true }); await wait(u); }
    expect(sent).toHaveLength(5);
    expect(await reset('no_such_person')).toEqual({ ok: true });
    expect((await db.collection('mailLimits').get()).docs.map(d => d.id + JSON.stringify(d.data())).join()).not.toMatch(/fay@/);
  });
});

describe('map summary', () => {
  /* The live database stores pinEntry's [stars, day] pairs (an array in an array); the emulator
   * refuses them. Flatten that one field here. */
  const derived = require('../functions/derived.js'), real = derived.pinEntry;
  beforeAll(() => { derived.pinEntry = (t) => { const e = real(t); if (e && e.h) e.h = e.h.map(String); return e; }; });
  afterAll(() => { derived.pinEntry = real; });
  const vote = async (id, v) => {
    const ref = db.doc('votes/' + id), before = await ref.get();
    if (v) await ref.set(v); else await ref.delete();
    await fns.recomputeBathroomAggregate.run({ params: { voteId: id }, data: { before, after: await ref.get() } });
  };
  const pin = async (id) => (await db.doc('public/pins').get()).get('l')?.[id];
  const base = { locId: 'node/1', clientId: 'a', username: 'ann', ratedAt: Date.now(), lastUpdated: Date.now() };
  test('a withdrawn rating leaves the map even when an answer stays', async () => {
    await vote('other', { ...base, locId: 'zz.z', bathroom: 3 });
    await vote('v1', { ...base, bathroom: 5, amenities: { access: 'key' } });
    expect(await pin('node__1')).toMatchObject({ r: 5, c: 1, f: { access: ['key', 1] } });
    await vote('v1', { ...base, bathroom: 0, amenities: { access: 'key' } });
    expect(await pin('node__1')).toEqual({ f: { access: ['key', 1] } });
    await vote('v1', { ...base, bathroom: 4, amenities: {} });
    const p = await pin('node__1'); expect(p.r).toBe(4); expect(p.f).toBeUndefined();
    await vote('v1', null);
    expect(await pin('node__1')).toBeUndefined();
    expect((await pin('zz.z')).r).toBe(3);                       // everyone else's entry is untouched
  });
});

/* Ko-fi. Before Dec 29 2026 a payment was counted first and a retry then skipped, so any hiccup in the badge
 * part cost a paying member their badge; a mail that failed was marked as sent. */
describe('Ko-fi supporters', () => {
  const pay = async (id, extra = {}) => {
    const out = {}; const res = { status: (c) => { out.code = c; return res; }, send: (t) => { out.text = t; return res; } };
    await fns.kofiWebhook({ method: 'POST', headers: {}, body: { data: JSON.stringify({ verification_token: 'kofi-token', message_id: id, timestamp: new Date().toISOString(),
      type: 'Subscription', is_subscription_payment: true, amount: '3.00', currency: 'USD', email: 'Sam@x.com', from_name: 'Sam', is_public: true, ...extra }) }, on() {}, get() {} }, Object.assign(res, { on() {}, setHeader() {}, getHeader() {} }));
    return out;
  };
  const month = async () => (await db.collection('supportStats').get()).docs[0]?.data() || {};
  const payment = async (id) => (await db.doc('kofiPayments/' + id).get()).data();
  const claim = (uid, m) => fns.claimSupporter.run({ auth: { uid, token: {} }, data: { token: new URL(m.html.match(/href="([^"]+)"/)[1]).searchParams.get('supporter') } });
  const names = async () => ((await db.doc('public/supporters').get()).data() || {}).names || {};
  beforeEach(() => db.doc('config/kofi').set({ token: 'kofi-token' }));

  test('the mail fails: Ko-fi is asked to retry, and the retry sends it, counting the money once', async () => {
    mailUp = false;
    expect((await pay('m1')).code).toBe(500); expect(await payment('m1')).toMatchObject({ done: false });
    mailUp = true;
    expect((await pay('m1')).code).toBe(200); expect(sent).toHaveLength(1); expect(await payment('m1')).toMatchObject({ done: true });
    expect((await pay('m1')).code).toBe(200); expect(sent).toHaveLength(1);          // a stray third delivery
    expect(await month()).toMatchObject({ kofiCents: 300, count: 1 });
  });
  test('the link gives the badge, once', async () => {
    const u = await person('sam'); await pay('m1'); await claim(u, sent[0]);
    expect((await names()).sam).toBeGreaterThan(Date.now() + 30 * 864e5);
    await expect(claim(u, sent[0])).rejects.toMatchObject({ code: 'not-found' });
    await pay('m2'); expect(sent).toHaveLength(1);                                    // next month: badge extended, no mail
  });
  test('tips, other currencies, old records and wrong tokens', async () => {
    expect((await pay('t1', { type: 'Donation', is_subscription_payment: false, amount: '5' })).code).toBe(200);
    expect((await pay('t2', { type: 'Donation', is_subscription_payment: false, amount: '900', currency: 'JPY' })).code).toBe(200);
    expect(await month()).toMatchObject({ kofiCents: 500, count: 2 });
    await db.doc('kofiPayments/old').set({ at: 1, cents: 300, sub: true });            // from before `done`
    expect((await pay('old')).code).toBe(200); expect(sent).toHaveLength(0);
    expect((await pay('x', { verification_token: 'nope' })).code).toBe(401);
  });
});

/* The site watcher, with a pretend internet. */
describe('watchSite', () => {
  const W = require('../functions/watch.js'); const H = 3600e3;
  const TEXT = { '/': '<button id="locateBtn">', '/app.js': 'CHAIN_REGISTRY' + 'x'.repeat(300001), '/store-regions-manifest.js': 'regions/stores-x.js', '/guide/': '</html>' };
  let t, broken, mails, mailOk, jobs;
  const fetch = async (url) => {
    const u = new URL(url), hit = Object.keys(broken).find((k) => url.includes(k));
    if (hit) { const b = broken[hit]; if (b === 'once') delete broken[hit]; if (b === 'hang') throw new Error('timed out'); return { status: 503, text: async () => '', json: async () => ({}) }; }
    if (u.host === 'api.github.com') { const j = jobs[u.pathname.split('/')[6]]; return j === 403 ? { status: 403 } : { status: 200, json: async () => ({ workflow_runs: [{ conclusion: 'cancelled', updated_at: new Date(t).toISOString() }, { conclusion: j || 'success', updated_at: new Date(t - 5 * H).toISOString() }] }) }; }
    if (u.host.startsWith('identity')) return { status: 200, json: async () => ({ authorizedDomains: ['bathroomreport.app'] }) };
    return { status: 200, text: async () => TEXT[u.pathname] || '' };
  };
  const run = (mins = 10) => { t += mins * 60e3; return W.watch({ db, fetch, now: () => t, sleep: async () => {}, mail: async (s, h) => { if (!mailOk) throw new Error('no'); mails.push([s, h]); } }); };
  beforeEach(async () => { W._reset(); t = Date.parse('2026-12-29T17:00:00Z'); broken = {}; mails = []; mailOk = true; jobs = {}; await run(); });

  test('first run says it is on, then it is quiet; the status is there to read', async () => {
    expect(mails.map((m) => m[0])).toEqual(['Bathroom Report alerts are on']);
    for (let i = 0; i < 8; i++) await run();
    expect(mails).toHaveLength(1);
    expect((await db.doc('public/status').get()).data()).toEqual({ at: t, down: {} });
  });
  test('one hiccup is not an outage; a real one is one mail, a reminder after 6 hours, and one when it is back', async () => {
    broken = { 'bathroomreport.app/app.js': 'once' }; await run(); expect(mails).toHaveLength(1);
    broken = { 'bathroomreport.app/app.js': 'hang' }; await run(); await run(); await run();
    expect(mails).toHaveLength(2); expect(mails[1][0]).toBe('Bathroom Report: the app file is missing or broken');
    await run(6 * 60 + 1); expect(mails).toHaveLength(3);
    broken = {}; await run(); await run();
    expect(mails).toHaveLength(4); expect(mails[3][0]).toMatch(/back to normal/); expect(mails[3][1]).toMatch(/7 hours/);
  });
  test('everything down is one mail, and a mail that fails is tried again', async () => {
    broken = { 'https://bathroomreport.app': 1, identitytoolkit: 1 }; mailOk = false; await run(); mailOk = true; await run();
    expect(mails).toHaveLength(2); expect(mails[1][0]).toMatch(/site won.t open \(and 4 more\)/); expect(mails[1][1]).toMatch(/Sign-in isn/);
  });
  test('the database down: still one mail, not one every 10 minutes', async () => {
    const down = { doc: () => ({ get: async () => { throw new Error('x'); }, set: async () => { throw new Error('x'); } }), collection: () => { throw new Error('x'); } };
    broken = { 'firestore.googleapis': 1 };
    const go = () => { t += 600e3; return W.watch({ db: down, fetch, now: () => t, sleep: async () => {}, mail: async (s, h) => mails.push([s, h]) }); };
    await go(); await go(); await go(); expect(mails).toHaveLength(2); expect(mails[1][0]).toMatch(/ratings aren.t loading/);
  });
  test('a failed nightly job, a held update and a stuck supporter are told once a day; "can\u2019t tell" changes nothing', async () => {
    jobs = { 'bake.yml': 'failure', 'checks.yml': 'failure' };
    await db.doc('kofiPayments/s').set({ done: false, seenAt: t - 5 * H });
    await run(60); expect(mails).toHaveLength(2); for (const w of [/nightly update failed/, /held back/, /Ko-fi supporter/]) expect(mails[1][1]).toMatch(w);
    jobs = { 'bake.yml': 403, 'checks.yml': 403 }; await run(60); expect(mails).toHaveLength(2);
    expect(Object.keys((await db.doc('public/status').get()).data().down).sort()).toEqual(['held', 'nightly', 'supporter']);
    jobs = {}; await db.doc('kofiPayments/s').update({ done: true }); await run(60); expect(mails[2][0]).toMatch(/back to normal/);
  });
});

/* The public summaries of activity, tips and out-of-order reports. */
describe('what the public sees', () => {
  const derived = require('../functions/derived.js'), real = derived.pinEntry, H = 3600e3;
  beforeAll(() => { derived.pinEntry = (t) => { const e = real(t); if (e && e.h) e.h = e.h.map(String); return e; }; });
  afterAll(() => { derived.pinEntry = real; });
  // Write a record and run its trigger, as Google would.
  const put = async (fn, path, v, params) => {
    const ref = db.doc(path), before = await ref.get();
    if (v) await ref.set(v); else await ref.delete();
    return fns[fn].run({ params, data: { before, after: await ref.get() } });
  };
  const get = async (p) => (await db.doc(p).get()).data();
  const act = (id, v) => put('publishActivity', 'activity/' + id, v && { type: 'rating', locId: 'p1', sourceId: 'p1_' + SECRET, ts: Date.now(), username: 'ann', ...v }, { id });
  const SECRET = 'uidSECRET', now = Date.now();
  const everything = async () => JSON.stringify([await get('public/recent'), await get('public/ooo'), await get('tips/p1'), await get('aggregates/p1'), await get('public/pins'), await get('leaderboard/top')]);

  test('recent: names, places and days, never an account id or a time; counts follow a deletion', async () => {
    await act('a', { ts: now - 50 * H, locId: 'p2' }); await act('b', {}); await act('c', { locId: 'p3', username: 'bob' }); await act('t', { type: 'tip', text: 'hi' });
    let r = await get('public/recent');
    expect(r.items.map((i) => i.l).sort()).toEqual(['p1', 'p2', 'p3']); expect(r.items[2].l).toBe('p2');
    expect(r.days[derived.dayKey(now)]).toMatchObject({ r: 2, t: 1 }); expect(r.totals).toMatchObject({ r: 3, t: 1 }); expect(r.v).toBeGreaterThan(1);
    for (const i of r.items) expect(i.d).toBe(derived.dayStart(i.d));
    await act('b', null); r = await get('public/recent');
    expect(r.items.map((i) => i.l)).toEqual(['p3', 'p2']); expect(r.days[derived.dayKey(now)]).toMatchObject({ r: 1, t: 1 });
    expect(await everything()).not.toMatch(SECRET);
  });
  test('tips: text only; old-style tips survive; the record goes when the last tip does', async () => {
    const tip = (id, v) => put('publishTip', 'tips/p1/entries/' + id, v && { uid: SECRET, ts: now, ...v }, { locId: 'p1', id });
    await tip('a', { text: 'second' }); await tip('b', { text: 'first', ts: now - 1000 });
    expect(await get('tips/p1')).toEqual({ list: ['first', 'second'] });
    await tip('a', null); await tip('b', null); expect(await get('tips/p1')).toBeUndefined();
    await db.doc('tips/p1').set({ tips: ['old one'] }); await tip('c', { text: 'x' }); await tip('c', null);
    expect(await get('tips/p1')).toEqual({ tips: ['old one'] });
  });
  test('out of order: who counts and who can undo it, without saying who', async () => {
    let n = 0; const ooo = (who, v = {}) => put('publishOutOfOrder', 'outOfOrder/o' + n++, { locId: 'node/9', reporterId: who, ts: Date.now(), cleared: false, ...v }, { id: 'x' });
    const live = async () => ((await get('public/ooo')).l['node__9'] || []).length;
    await ooo('u1'); await ooo('u1'); expect(await live()).toBe(1);               // the same person twice is one
    await ooo('u2'); expect(await live()).toBe(2);
    await ooo('u3', { cleared: true }); expect(await live()).toBe(2);             // one person can't overrule two
    await ooo('u1', { cleared: true }); expect(await live()).toBe(0);             // u1 takes theirs back; u1 and u3 outweigh u2
    await ooo('u4'); expect(await live()).toBe(1);
    await ooo('adm', { cleared: true, adminClear: true }); expect(await live()).toBe(0);
    await put('publishOutOfOrder', 'outOfOrder/old', { locId: 'p8', reporterId: 'u5', ts: now - 25 * H, cleared: false }, { id: 'old' });
    expect((await get('public/ooo')).l.p8).toBeUndefined();
    expect(JSON.stringify(await get('public/ooo'))).not.toMatch(/u\d/); expect((await get('public/recent')).totals.o).toBe(n + 1);
  });
  test('day starts are New York midnights, clock changes included', () => {
    for (const [t, want] of [['2026-07-04T12:00:00Z', '2026-07-04T04:00:00Z'], ['2026-01-02T03:00:00Z', '2026-01-01T05:00:00Z'], ['2026-03-08T23:00:00Z', '2026-03-08T05:00:00Z'], ['2026-11-01T23:30:00Z', '2026-11-01T04:00:00Z'], ['2026-11-01T05:30:00Z', '2026-11-01T04:00:00Z'], ['2026-03-08T07:30:00Z', '2026-03-08T05:00:00Z']])
      expect(new Date(derived.dayStart(Date.parse(t))).toISOString()).toBe(new Date(want).toISOString());
    expect(derived.dayEnd(Date.parse('2026-11-01T12:00:00Z'))).toBe(Date.parse('2026-11-02T05:00:00Z'));
  });

  const vote = (id, v) => put('recomputeBathroomAggregate', 'votes/' + id, v && { locId: 'p1', clientId: 'a', username: 'ann', ratedAt: Date.now(), lastUpdated: Date.now(), bathroom: 4, ...v }, { voteId: id });
  test('two ratings at the same moment both count, everywhere', async () => {
    await Promise.all([1, 2, 3, 4, 5].map((i) => vote('p1_u' + i, { clientId: 'u' + i, username: 'n' + i, bathroom: i })));
    expect(await get('aggregates/p1')).toMatchObject({ bathroomSum: 15, bathroomCount: 5 });
    expect((await get('public/pins')).l.p1).toMatchObject({ r: 3, c: 5 });
    expect((await get('leaderboard/top')).all.map((x) => x.n).sort()).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
    const a = await get('aggregates/p1'); for (const t of [a.lastRatedAt, a.lastUpdated, ...a.bathroomRecent.map((x) => x.t)]) expect(t).toBe(derived.dayStart(t));
  });
  test('a map summary that fails is an error, so Google retries, and the retry repairs it', async () => {
    const keep = derived.pinEntry; derived.pinEntry = () => { throw new Error('boom'); };
    await expect(vote('p1_a', {})).rejects.toThrow(/map summary/);
    derived.pinEntry = keep;
    expect((await get('aggregates/p1')).bathroomCount).toBe(1);                   // the total is safe either way
    await vote('p1_a', {}); expect((await get('public/pins')).l.p1.c).toBe(1);    // nothing changed since, and it is still repaired
  });
  test('a made-up place never reaches the map summary; a real one does; no list means no blocking', async () => {
    const h = (id) => { let x = 0x811c9dc5; for (const b of Buffer.from(id)) { x ^= b; x = Math.imul(x, 0x01000193) >>> 0; } return x; };
    placeList = Buffer.alloc(4 * 60000); ['p1', 'node__7'].forEach((id, i) => placeList.writeUInt32LE(h(id), i * 4));
    await vote('p1_a', {}); expect((await get('public/pins')).l.p1).toBeDefined();      // list not loaded yet or loaded: real either way
    const cut = Date.now; Date.now = () => cut() + 7 * 60000;                            // past the wait between downloads
    try { await vote('p1_a', { bathroom: 5 }); await vote('fake_a', { locId: 'fake' }); await vote('n_a', { locId: 'node/7' }); } finally { Date.now = cut; }
    const l = (await get('public/pins')).l; expect(Object.keys(l).sort()).toEqual(['node__7', 'p1']);
    placeList = Buffer.alloc(4 * 60000); ['p1', 'p2', 'p3', 'zz.z', 'node__1', 'node__7', 'new1', 'fake'].forEach((id, i) => placeList.writeUInt32LE(h(id), i * 4));
    Date.now = () => cut() + 20 * 60000;
    try { await vote('new1_a', { locId: 'new1' }); } finally { Date.now = cut; }
    expect((await get('public/pins')).l.new1).toBeDefined();                             // a store added since: the list is fetched again
  });
  test('repair puts everything right from the records, and ratings on a merged pin follow it', async () => {
    await getAuth().createUser({ uid: 'boss' }); await db.doc('admins/boss').set({ enabled: true });
    await db.doc('votes/p1_a').set({ locId: 'p1', clientId: 'a', username: 'ann', ratedAt: now, lastUpdated: now, bathroom: 4 });
    await db.doc('votes/oldpin_a').set({ locId: 'oldpin', clientId: 'a', username: 'ann', ratedAt: now, lastUpdated: now, bathroom: 2 });
    await db.doc('votes/oldpin_b').set({ locId: 'oldpin', clientId: 'b', username: 'bob', ratedAt: now, lastUpdated: now - 5, bathroom: 1 });
    await db.doc('votes/p2_b').set({ locId: 'p2', clientId: 'b', username: 'bob', ratedAt: now, lastUpdated: now, bathroom: 5 });
    await db.doc('aggregates/p3').set({ bathroomSum: 5, bathroomCount: 1 });      // its vote is gone
    await db.doc('activity/x').set({ type: 'rating', locId: 'p1', sourceId: 'p1_a', ts: now, username: 'ann' });
    await db.doc('tips/p2/entries/t').set({ text: 'round the back', uid: 'a', ts: now });
    await db.doc('outOfOrder/o').set({ locId: 'p2', reporterId: 'a', ts: now, cleared: false });
    moved = { oldpin: 'p2' };
    await expect(fns.rebuildDerived.run({ auth: { uid: 'a' }, data: {} })).rejects.toMatchObject({ code: 'permission-denied' });
    try { await fns.rebuildDerived.run({ auth: { uid: 'boss' }, data: {} }); } finally { moved = {}; }
    expect((await get('public/pins')).l).toMatchObject({ p1: { r: 4, c: 1 }, p2: { r: 3.5, c: 2 } });
    expect((await get('public/pins')).l.p3).toBeUndefined(); expect((await get('aggregates/p3')).bathroomCount).toBe(0);
    expect((await db.collection('votes').get()).docs.map((d) => d.id).sort()).toEqual(['p1_a', 'p2_a', 'p2_b']);
    expect(await get('tips/p2')).toEqual({ list: ['round the back'] }); expect((await get('public/ooo')).l.p2).toHaveLength(1);
    expect((await get('public/recent')).items).toHaveLength(1);
  });

  test('deleting an account removes every trace of it, and nobody else\'s', async () => {
    const me = await person('ann'), other = await person('bob');
    const rec2 = async (u, n) => {
      await db.doc(`votes/p1_${u}`).set({ locId: 'p1', clientId: u, username: n, bathroom: 4, ratedAt: now, lastUpdated: now });
      await db.doc(`activity/r${n}`).set({ type: 'rating', locId: 'p1', sourceId: `p1_${u}`, ts: now, username: n });
      await db.doc(`activity/w${n}`).set({ type: 'rating', locId: 'p7', sourceId: 'gone', ts: now, username: n });
      await db.doc(`tips/p1/entries/t${n}`).set({ text: 'tip ' + n, uid: u, ts: now });
      await db.doc(`activity/t${n}`).set({ type: 'tip', locId: 'p1', text: 'tip ' + n, ts: now });
      await db.doc(`outOfOrder/${n}`).set({ locId: 'p1', reporterId: u, ts: now, cleared: false });
      await db.doc(`hourReports/p1/submissions/${u}`).set({ uid: u, value: '24', kind: 'single', submittedAt: now });
      for (const [c, f] of [['reports', 'reporterId'], ['reportHistory', 'reporterId'], ['missingReports', 'uid'], ['partnerClaims', 'uid']]) await db.doc(`${c}/${n}`).set({ [f]: u });
      for (const c of ['users', 'settings', 'achievements', 'recovery', 'reporters']) await db.doc(`${c}/${u}`).set({ username: n });
      await db.doc(`userStats/${u}`).set({ username: n, count: 1 }); await db.doc(`userStats/${u}/credits/c1`).set({ type: 'report' });
      await db.doc(`usernames/${n}`).set({ name: n }); await db.doc(`usernameOwners/${u}`).set({ name: n });
      await db.doc(`kofiSupporters/k${n}`).set({ claimedUid: u, until: now + 1e9 });
    };
    await rec2(me, 'ann'); await rec2(other, 'bob');
    await db.doc('hourCredits/p1').set({ uids: [me, other] });
    await db.doc('public/supporters').set({ names: { ann: now + 1e9, bob: now + 1e9 }, since: { ann: 1, bob: 1 } });
    await db.doc('leaderboard/top').set({ all: [{ n: 'ann', c: 1 }, { n: 'bob', c: 1 }] });
    const del = (over = {}, data = { confirm: 'DELETE' }) => fns.deleteMyAccount.run({ auth: { uid: me, token: { auth_time: Date.now() / 1000 - 10, ...over } }, data });
    await expect(fns.deleteMyAccount.run({ data: { confirm: 'DELETE', username: 'ann' } })).rejects.toMatchObject({ code: 'unauthenticated' });   // a name proves nothing
    await expect(del({ auth_time: Date.now() / 1000 - 400 })).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(del({ firebase: { sign_in_provider: 'anonymous' } })).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(del({}, {})).rejects.toMatchObject({ code: 'invalid-argument' });
    expect((await db.doc('votes/p1_' + me).get()).exists).toBe(true);
    await del();
    const left = []; const walk = async (cols) => { for (const c of cols) for (const d of await c.listDocuments()) { const s = await d.get(); if (JSON.stringify([d.path, s.data() || {}]).match(new RegExp(me + '|\\bann\\b'))) left.push(d.path); await walk(await d.listCollections()); } };
    await walk(await db.listCollections()); expect(left).toEqual([]);
    expect(await get('kofiSupporters/kann')).toEqual({ until: now + 1e9 });
    await expect(getAuth().getUser(me)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    for (const p of ['votes/p1_' + other, 'activity/rbob', 'activity/wbob', 'activity/tbob', 'tips/p1/entries/tbob', 'outOfOrder/bob', 'reports/bob', 'users/' + other, 'usernames/bob', `userStats/${other}/credits/c1`, `hourReports/p1/submissions/${other}`]) expect([p, (await db.doc(p).get()).exists]).toEqual([p, true]);
    expect((await get('hourCredits/p1')).uids).toEqual([other]); expect((await get('leaderboard/top')).all).toEqual([{ n: 'bob', c: 1 }]);
    expect((await getAuth().getUser(other)).uid).toBe(other);
  });
});

describe('two at once', () => {
  test('a recovery link tapped twice works once; a link can\'t confirm a later address', async () => {
    const u = await person('ann'); await set(u, 'a@x.com');
    const r = await Promise.allSettled([confirm(sent[0]), confirm(sent[0]), confirm(sent[0])]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await wait(u); await set(u, 'b@x.com'); await wait(u); await set(u, 'c@x.com');
    await expect(confirm(sent[1])).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await rec(u)).toMatchObject({ email: 'a@x.com', verified: true, pendingEmail: 'c@x.com' });
  });
  test('confirming while a new address is being set never loses the confirmed one', async () => {
    for (let i = 0; i < 4; i++) {
      const u = await person('q' + i); await set(u, `q${i}@x.com`); await wait(u);
      const link = sent[sent.length - 1];
      const [c, s2] = await Promise.allSettled([confirm(link), set(u, `z${i}@x.com`)]);
      const d = await rec(u);
      if (c.status === 'fulfilled') expect(d).toMatchObject({ email: `q${i}@x.com`, verified: true });
      if (s2.status === 'fulfilled') { await confirm(sent[sent.length - 1]); expect(await rec(u)).toMatchObject({ email: `z${i}@x.com`, verified: true }); }
    }
  });
  test('a mail that fails can be asked for again right away', async () => {
    const u = await person('ann'); mailUp = false; await expect(set(u, 'a@x.com')).rejects.toMatchObject({ code: 'unavailable' });
    mailUp = true; await set(u, 'a@x.com'); expect(sent).toHaveLength(1);
  });
  test('one supporter link opened by two accounts gives one badge', async () => {
    const [a, b] = [await person('ann'), await person('bob')], token = 'tok', h = require('crypto').createHash('sha256').update(token).digest('hex');
    await db.doc('kofiSupporters/s').set({ claimHash: h, claimExpires: Date.now() + 1e6, until: Date.now() + 1e9, lastPaidAt: 1 });
    const go = (uid) => fns.claimSupporter.run({ auth: { uid, token: {} }, data: { token } });
    const r = await Promise.allSettled([go(a), go(b)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(Object.keys((await db.doc('public/supporters').get()).get('names'))).toHaveLength(1);
  });
  test('hours credits follow what is stored now, whatever order the news arrives in', async () => {
    await db.doc('hourReports/s/submissions/u1').set({ uid: 'u1', value: '0500-2300', kind: 'single' });
    await db.doc('hourStatus/s').set({ verified: true, value: '0500-2300' });
    const run = (after) => fns.creditVerifiedHours.run({ params: { storeId: 's' }, data: { before: { exists: false }, after: { exists: true, data: () => after } } });
    await run({ verified: false }); expect((await db.doc('userStats/u1/credits/hours_s').get()).exists).toBe(true);      // old news
    await db.doc('hourStatus/s').set({ verified: false }); await run({ verified: true, value: '0500-2300' });
    expect((await db.doc('userStats/u1/credits/hours_s').get()).exists).toBe(false);
  });
});

test('a tally that keeps failing is retried for six hours, then dropped', async () => {
  const snap = { exists: true, data: () => { throw new Error('ran'); } }, ev = (h) => ({ time: new Date(Date.now() - h * 3600e3).toISOString(), params: { voteId: 'v' }, data: { before: snap, after: snap } });
  await expect(fns.recomputeBathroomAggregate.run(ev(1))).rejects.toThrow('ran');
  await expect(fns.recomputeBathroomAggregate.run(ev(7))).resolves.toBeUndefined();
  expect(fns.recomputeBathroomAggregate.__endpoint.eventTrigger.retry).toBe(true);
});
