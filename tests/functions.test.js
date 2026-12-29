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

const sent = []; let mailUp = true; const realFetch = global.fetch;
beforeAll(() => { global.fetch = async (url, o) => {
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
