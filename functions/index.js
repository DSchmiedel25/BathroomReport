// Bathroom Report — server-side rating aggregation.
//
// Rating totals in aggregates/{locId} are derived ONLY here, from writes to the votes
// collection, so no client can forge or tamper with them. We apply an exact delta computed
// from the before/after snapshots of the changed vote — zero extra reads.
const {onDocumentWritten} = require('firebase-functions/v2/firestore');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore, FieldValue, FieldPath} = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();
const derived = require('./derived');

/* Firestore treats '/' as a path separator, so aggregates/node/123 is a three-segment path and
 * db.doc() throws. 6,595 location ids were OSM-derived and contained a slash, so this trigger
 * failed server-side for a quarter of the map — the same defect the client had. The data files
 * now carry the safe form, but locId is read out of a vote DOCUMENT here, and vote docs written
 * before the rename still hold the raw value, so normalise on read. Matches fsId() in app.js
 * and flushpanel.html. */
function fsId(id) {
  return String(id == null ? '' : id).replace(/\//g, '__');
}

/* A trigger that fails is run again by Google, with growing pauses, instead of being dropped: before this a
 * rating whose tally failed stayed missing until someone else rated that place. Safe because each of
 * these works its answer out from what is stored, so running twice gives the same result. After six
 * hours it is not a hiccup, so stop. */
const RETRY_FOR_MS = 6 * 60 * 60 * 1000;
const onWrite = (document, handler) => onDocumentWritten({ document, retry: true }, async (event) => {
  if (Date.now() - Date.parse(event.time) > RETRY_FOR_MS) { console.error('gave up after 6 hours of retries', event.type, event.document); return; }
  return handler(event);
});

/* Amenity and store-feature answer tallies.
 *
 * The client has always read aggregates/{locId}.amen and the comment here claimed this function
 * maintained it — it did not. It returned early on any amenity-only change, so `amen` was never
 * written by anything and amenityCache was permanently all-zeros. Every live community
 * confirmation was inert: the accessibility badge, restroom-setup answers, and the hasRestroom
 * hide. The only working path was the nightly export-votes -> bake-confirmed bake, and that was
 * crashing until 2026-07-30. So this feature had never reached a user by either route.
 *
 * Keys are not enumerated here on purpose: whatever keys appear in a vote's amenities /
 * storeFeatures maps get tallied, so adding an amenity in app.js needs no function redeploy.
 * Values are compared as strings; see COUNTED_ANSWERS below for the ones that move a counter. */
/* The amenity and store-feature keys this function will tally, kept DISJOINT.
 *
 * They used to be one flat set checked against both maps, so a vote carrying accessible:'yes' in
 * BOTH amenities and storeFeatures contributed two confirmations from one person. The app writes
 * bathroom answers to `amenities` and store answers to `storeFeatures`, and nothing legitimate
 * puts a key in both — so the split is the contract, not a convenience.
 *
 * Mirrors BATHROOM_AMENITIES and STORE_FEATURES in app.js. tools/audit-ui.js check 15 fails the
 * build if these drift from the rules or the client. */
const AMENITY_KEYS_BY_FIELD = {
  amenities:     new Set(['restroomType', 'genderSplit', 'access', 'accessible', 'changing', 'hasRestroom']),
  storeFeatures: new Set(['evCharging', 'airPump', 'shower', 'indoorSeating', 'wifi', 'grabAndGo', 'hotFood']),
};
const AMENITY_KEYS = new Set([
  ...AMENITY_KEYS_BY_FIELD.amenities,
  ...AMENITY_KEYS_BY_FIELD.storeFeatures,
]);

/* Answer values that move a counter.
 *
 * This used to be a literal `sv !== 'yes' && sv !== 'no'` test, which silently discarded every
 * restroomType answer — that amenity is multi-state ('single' / 'multiple'), not boolean. The key
 * was allowlisted above and the votes were being written and stored correctly, but nothing ever
 * reached aggregates/{locId}.amen, so the client's tally stayed {yes:0,no:0} forever. Downstream
 * that meant the setup answer could never confirm, never render a badge, and never retire from
 * the question rotation, so it was re-asked to everyone on every visit indefinitely.
 *
 * Multi-state counts live on the SAME cell as yes/no ({yes,no,single,multiple}), so readers that
 * only know about yes/no are unaffected. This list is bounded on purpose: `cell[sv]` is a
 * client-influenced key, and an open-ended set would let a vote grow the aggregate document.
 * It must stay in sync with the value allowlist in firestore.rules and the `states` arrays in
 * app.js. 'unknown' and '' are excluded — they are not answers (the app deliberately does not
 * persist "Not sure"; it only bumps that person's local not-sure counter). */
/* multiPrivate was missing here, so every "several private rooms" answer since that option was
 * added was stored but never counted — the layout could not confirm that way. Added with the
 * access question's four values. */
const COUNTED_ANSWERS = new Set(['yes', 'no', 'single', 'multiple', 'multiPrivate', 'open', 'customers', 'key', 'code']);

/* Reduce every vote for one location into the exact aggregate.
 *
 * NOT a delta. Deltas cannot survive Cloud Functions delivery semantics: an event may arrive
 * more than once, and two rapid edits may arrive out of order. A delta scheme double-counts on
 * the first and produces a lasting wrong total on the second — and clamping at zero, which the
 * previous version did, hides the negative while leaving the count wrong.
 *
 * Recomputing from the votes themselves is idempotent by construction: running it once, twice,
 * or out of order gives the same answer, because the answer is a function of stored state rather
 * than of the event that woke us up. It costs one query per vote write, which at this app's
 * volume is the right trade for a total that cannot drift. */
/* The three rating dimensions. `bathroom` is the original overall score and keeps its field
 * names exactly — every existing aggregate, every baked file and the whole client read
 * bathroomSum/bathroomCount, and renaming it would orphan all of it.
 *
 * safe is new. Both dimensions carry a recent-observation window as well as a running total,
 * because a sum cannot be un-summed and an average with no age attached is the specific way a
 * rating lies: "4.2 stars" reads as current whether the last vote was Tuesday or two years ago.
 * The window is what lets the client say WHEN. */
const RATING_TYPES = ['bathroom', 'safe'];
/* Bounded on purpose. Ten entries is enough for any recency weighting to be stable, and it caps
 * the document: without a limit a busy location would grow an unbounded array inside an
 * aggregate every client reads on every popup. */
const RECENT_MAX = 10;

function reduceVotes(docs) {
  const out = { bathroomSum: 0, bathroomCount: 0, amen: {}, lastRatedAt: 0, lastRatedBy: null };
  for (const t of RATING_TYPES) {
    if (t !== 'bathroom') { out[t + 'Sum'] = 0; out[t + 'Count'] = 0; }
    out[t + 'Recent'] = [];     // {v, t} pairs, newest last, trimmed below
  }
  for (const v of docs) {
    if (!v) continue;
    const votedAt = typeof v.ratedAt === 'number' ? v.ratedAt
                  : (typeof v.lastUpdated === 'number' ? v.lastUpdated : 0);
    /* safe uses the same shape and the same validation as the overall score — an integer 1..5 —
     * so one loop covers both and a future dimension is one array entry. */
    for (const t of RATING_TYPES) {
      const val = v[t];
      if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 5) continue;
      out[t + 'Sum'] += val;
      out[t + 'Count'] += 1;
      if (votedAt) out[t + 'Recent'].push({ v: val, t: votedAt });
    }
    if (typeof v.bathroom === 'number' && v.bathroom > 0 && Number.isInteger(v.bathroom) && v.bathroom <= 5) {
      const t = votedAt;
      if (t > out.lastRatedAt) {
        out.lastRatedAt = t;
        out.lastRatedBy = (typeof v.username === 'string' && v.username) ? v.username.slice(0, 40) : null;
      }
    }
    // Each key is read from ITS OWN field only, so one vote can never contribute twice.
    for (const field of ['amenities', 'storeFeatures']) {
      const m = v[field];
      if (!m || typeof m !== 'object') continue;
      for (const [key, val] of Object.entries(m)) {
        if (!AMENITY_KEYS_BY_FIELD[field].has(key)) continue;
        const sv = String(val);
        if (!COUNTED_ANSWERS.has(sv)) continue;
        const cell = (out.amen[key] = out.amen[key] || { yes: 0, no: 0 });
        cell[sv] = (cell[sv] || 0) + 1;
      }
    }
  }
  /* Newest first, capped. Sorting here rather than trusting document order: reduceVotes reads
   * an unordered query, so "recent" would otherwise mean "whatever Firestore returned first". */
  for (const t of RATING_TYPES) {
    out[t + 'Recent'].sort((a, b) => b.t - a.t);
    out[t + 'Recent'] = out[t + 'Recent'].slice(0, RECENT_MAX).map((x) => ({ v: x.v, t: derived.dayStart(x.t) }));
  }
  // Totals are public, so they say which day, not what time (derived.dayStart).
  if (out.lastRatedAt) out.lastRatedAt = derived.dayStart(out.lastRatedAt);
  return out;
}

/* A place's totals, from its votes. Safe to run any number of times. */
async function recomputeTotals(locId) {
  const ref = db.doc(`aggregates/${fsId(locId)}`);
  /* One transaction that READS every vote for this location and writes the exact totals.
   *
   * The previous version computed a delta from this single event and incremented. That is atomic
   * but neither idempotent nor order-safe, and Firestore guarantees neither exactly-once nor
   * ordered delivery. A retried event double-counted a rating; two fast amenity edits delivered
   * out of order left a permanently wrong tally that the zero-clamp made look plausible.
   *
   * Reading the votes makes the aggregate a pure function of stored state, so any number of
   * deliveries in any order converge on the same answer. It also removes the need for the clamp:
   * a computed count cannot go negative. */
  await db.runTransaction(async (tx) => {
    // Votes from before the ids were cleaned up hold the slash form of the same id.
    const votesSnap = await tx.get(db.collection('votes').where('locId', 'in', [...new Set([locId, fsId(locId), fsId(locId).replace(/__/g, '/')])]));
    const totals = reduceVotes(votesSnap.docs.map((d) => d.data()));
    const curSnap = await tx.get(ref);
    const cur = curSnap.exists ? (curSnap.data() || {}) : {};

    const patch = {
      schemaVersion:  2,
      bathroomSum:    totals.bathroomSum,
      bathroomCount:  totals.bathroomCount,
      amen:           totals.amen,
    };
    /* The two new dimensions and all three recency windows. Written unconditionally, including
     * as empty, so a location whose last safety rating is deleted has the field zeroed rather
     * than keeping a stale total — the same reason lastRatedAt is deleted rather than omitted
     * a few lines down. */
    for (const t of RATING_TYPES) {
      if (t !== 'bathroom') {
        patch[t + 'Sum'] = totals[t + 'Sum'];
        patch[t + 'Count'] = totals[t + 'Count'];
      }
      patch[t + 'Recent'] = totals[t + 'Recent'];
    }

    /* lastRatedAt/By come from the votes too, so they no longer depend on which event fired.
     *
     * These MUST be deleted rather than merely omitted. The write below merges, and a merge
     * leaves an omitted field exactly as it was — so when a location's last rating was deleted
     * the count correctly fell to zero while the name and timestamp of the deleted rating stayed
     * on the document. bathroomCount === 0 hid it in the popup, but FlushPanel and anything else
     * reading the aggregate still saw a rater who no longer exists. */
    /* Plain values here, removed from `next` below. This used FieldValue.delete() and then tried
     * to strip the sentinel by checking `_methodName` — a property firebase-admin 12 does not
     * have (it is a `methodName` getter). The sentinel survived into tx.set() without merge,
     * which the SDK rejects, so the whole transaction threw and the aggregate was never written
     * for any location whose votes held no named overall rating. */
    patch.lastRatedAt = totals.lastRatedAt || null;
    patch.lastRatedBy = totals.lastRatedBy || null;

    /* lastUpdated used to be set on every execution, which made it "when this function last ran"
     * rather than "when this aggregate last changed" — and since delivery is at-least-once, a
     * duplicate event moved it while nothing about the totals differed. Compare against what is
     * already stored and leave the timestamp alone when the recomputation agrees with it. */
    const changed = cur.bathroomSum !== totals.bathroomSum
      || cur.bathroomCount !== totals.bathroomCount
      /* The new dimension must be part of this or lastUpdated stops moving when only a safety
       * rating changes — and anything downstream keyed on it would go stale silently. */
      || RATING_TYPES.some(t => (t !== 'bathroom' && (cur[t + 'Sum'] !== totals[t + 'Sum'] || cur[t + 'Count'] !== totals[t + 'Count']))
           || JSON.stringify(cur[t + 'Recent'] || []) !== JSON.stringify(totals[t + 'Recent'] || []))
      || (cur.lastRatedAt || 0) !== (totals.lastRatedAt || 0)
      || (cur.lastRatedBy || null) !== (totals.lastRatedBy || null)
      || JSON.stringify(cur.amen || {}) !== JSON.stringify(totals.amen || {});
    if (changed || !curSnap.exists) patch.lastUpdated = derived.dayStart(Date.now());

    /* The whole document is written, NOT merged.
     *
     * The previous line claimed amen was "written whole" while calling set with { merge: true },
     * and a merge walks INTO nested maps: amen.restroomType survived every recomputation that no
     * longer contained it. Withdraw the only vote for a layout and the badge kept showing
     * "Multi-stall restroom · 1 report" forever, sourced from a vote that no longer existed.
     * The same applies one level deeper — a state count falling from 2 to 0 was merged as "leave
     * it at 2".
     *
     * So the next document is composed explicitly: everything currently on it, then the fields
     * this function owns, with amen replaced outright. Fields written by anything else are
     * preserved by the spread rather than by merge semantics, which is the same guarantee stated
     * out loud instead of assumed. */
    const next = { ...cur, ...patch, amen: totals.amen || {} };
    /* A full set cannot carry a delete sentinel — an absent value simply must not be present. */
    if (!next.lastRatedAt) delete next.lastRatedAt;
    if (!next.lastRatedBy) delete next.lastRatedBy;
    tx.set(ref, next);
  });
}

/* This place's entry in the map summary (public/pins), from its stored totals.
 *
 * Read and written in one transaction, so of two ratings a moment apart the later totals always win.
 * update() names this one entry, so it is REPLACED: a merge walks into the entry and keeps
 * whatever the new one lacks, which left a withdrawn rating's stars on the map. Also why a failure can
 * be retried: it works from what is stored, not from whether this run changed anything. */
async function writePin(locId) {
  const id = fsId(locId);
  const known = await placeKnown(id);
  const pins = db.doc('public/pins');
  const write = () => db.runTransaction(async (tx) => {
    const agg = await tx.get(db.doc('aggregates/' + id));
    const entry = known ? derived.pinEntry(agg.exists ? agg.data() : null) : null;
    tx.update(pins, new FieldPath('l', id), entry || FieldValue.delete(), 'updatedAt', derived.dayStart(Date.now()));
  });
  try { await write(); } catch (e) {
    if (e.code !== 5) throw e;                                   // 5: no summary yet, so make one
    await pins.set({ l: {} }, { merge: true });
    await write();
  }
}

/* Is there such a place? A vote names a place by id, and rules can't look one up, so a script could
 * rate thousands of made-up ids and swell the summary every visitor downloads. Those never reach it now.
 * place-ids.bin is published with the site (tools/build-regions.js): sorted 32-bit FNV-1a hashes of
 * every id. An id that isn't there sends us back for a fresh copy, so a new store works at once. If the
 * list can't be read the rating counts: a hiccup must not lose a real one. */
let _places = null, _placesAt = 0;
function placeHash(id) { let h = 0x811c9dc5; for (const b of Buffer.from(id, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; }
async function loadPlaces() {
  _placesAt = Date.now();
  const r = await fetch(SITE + '/regions/place-ids.bin', { signal: AbortSignal.timeout(8000) });
  if (r.status !== 200) throw new Error('place list answered ' + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 4 * 50000) throw new Error('place list is too short');
  const set = new Set(); for (let i = 0; i + 4 <= b.length; i += 4) set.add(b.readUInt32LE(i));
  _places = set;
}
async function placeKnown(id) {
  const has = () => !_places || _places.has(placeHash(id));
  try {
    if (!_places) { if (Date.now() - _placesAt > 60000) await loadPlaces(); }
    else if (!has() && Date.now() - _placesAt > 5 * 60000) await loadPlaces();
  } catch (e) { console.warn('place list unavailable', e && e.message); if (!_places) return true; }
  return has();
}

exports.recomputeBathroomAggregate = onWrite('votes/{voteId}', async (event) => {
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after  = event.data.after.exists  ? event.data.after.data()  : null;
  const locId  = (after && after.locId) || (before && before.locId);
  if (!locId) return;
  const failed = [];          // steps that did not finish; thrown at the end so Google runs this again
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.error(name + ' failed, will retry', locId, e && e.message); failed.push(name); } };

  await recomputeTotals(locId);
  await step('map summary', () => writePin(locId));

  /* Only a change to the overall rating moves a count. Answering an amenity question writes a
   * vote too, and recounting someone's ratings for that would be wasted reads. */
  const bBefore = before ? (before.bathroom || 0) : 0;
  const bAfter  = after  ? (after.bathroom  || 0) : 0;
  const rater = (after && after.clientId) || (before && before.clientId);
  if (rater && ((bBefore > 0) !== (bAfter > 0))) {
    await step('leaderboard', () => updateRaterStats(rater));
  }

  /* When a vote is DELETED, remove the activity entries it backed.
   *
   * The recap used to verify each activity entry by reading the vote behind it, which meant the
   * client had to be able to read OTHER people's votes — and a vote document carries the raw uid,
   * the location and the timestamp, so a public `votes` collection let anyone reconstruct where a
   * named person had been. Closing that read is only safe if something else keeps the activity
   * log honest, so the cleanup moves here where it belongs: the server owns derived state.
   *
   * Runs after the totals are saved, so a failure here only means this runs again. */
  if (!event.data.after.exists) {
    await step('activity cleanup', async () => {
      const stale = await db.collection('activity').where('sourceId', '==', event.params.voteId).get();
      await Promise.all(stale.docs.map((d) => d.ref.delete()));
    });
  }
  if (failed.length) throw new Error('not finished: ' + failed.join(', '));
});


// ============================================================
//  What the public sees of the community records
// ============================================================
/* What the app shows of activity, tips and out-of-order reports, without account ids or times of day:
 *
 *   public/recent   { items: [{l: place, n: name, d: day}], days: {'2026-12-31': {r, t, o}}, totals: {r, t, o}, v }
 *                   the newest ten ratings and daily counts (header line, weekly recap, analytics page)
 *   tips/{place}    { list: ['text', ...] }        the newest eight tips, no author and no date
 *   public/ooo      { l: {place: [times]} }        reports still standing, to ten minutes, no reporter
 *
 * v is BACKEND below. The release check compares it with what app.js needs, so an app that depends on
 * these can't go live before they are running. */
const BACKEND = 2;
const RECENT_DOC = 'public/recent';
const cnt = async (q) => (await q.count().get()).data().count;

async function publishRecent(times) {
  const act = db.collection('activity');
  const [r, t] = await Promise.all([cnt(act.where('type', '==', 'rating')), cnt(act.where('type', '==', 'tip'))]);
  await db.runTransaction(async (tx) => {
    const newest = await tx.get(act.orderBy('ts', 'desc').limit(40));
    const days = {};
    for (const ms of times) {
      const q = await tx.get(act.where('ts', '>=', derived.dayStart(ms)).where('ts', '<', derived.dayEnd(ms)));
      const c = { r: 0, t: 0 };
      q.forEach((d) => { const a = d.data(); if (a.deleted === true) return; if (a.type === 'rating') c.r++; else if (a.type === 'tip') c.t++; });
      days[derived.dayKey(ms)] = c;
    }
    tx.set(db.doc(RECENT_DOC), { items: derived.recentItems(newest.docs.map((d) => d.data())), days, totals: { r, t }, v: BACKEND }, { merge: true });
  });
}
const goodTime = (ms) => typeof ms === 'number' && ms > 1.7e12 && ms < Date.now() + 864e5;
const bothTimes = (event) => [event.data.before, event.data.after].map((s) => (s.exists ? s.get('ts') : null)).filter(goodTime);

exports.publishActivity = onWrite('activity/{id}', async (event) => {
  const times = bothTimes(event);
  await publishRecent(times.filter((t, i) => times.findIndex((x) => derived.dayKey(x) === derived.dayKey(t)) === i));
});

async function publishTips(locId) {
  const ref = db.doc('tips/' + locId);
  await db.runTransaction(async (tx) => {
    const list = derived.tipList((await tx.get(ref.collection('entries'))).docs.map((d) => d.data()));
    const cur = await tx.get(ref);
    if (list.length) tx.set(ref, { list }, { merge: true });
    else if (cur.exists && Object.keys(cur.data()).every((k) => k === 'list')) tx.delete(ref);   // nothing left, and no old-style tips either
    else if (cur.exists) tx.update(ref, { list: FieldValue.delete() });
  });
}
exports.publishTip = onWrite('tips/{locId}/entries/{id}', (event) => publishTips(event.params.locId));

const OOO_PLACES_MAX = 3000;
async function publishOooPlace(locId) {
  const ref = db.doc('public/ooo'), now = Date.now(), id = fsId(locId);
  await db.runTransaction(async (tx) => {
    const rows = await tx.get(db.collection('outOfOrder').where('locId', '==', locId));
    const cur = await tx.get(ref), l = {};
    for (const [k, v] of Object.entries((cur.exists && cur.get('l')) || {})) {
      const live = (Array.isArray(v) ? v : []).filter((t) => now - t < 24 * 3600e3);
      if (live.length && k !== id) l[k] = live;
    }
    const mine = derived.standingOoo(rows.docs.map((d) => d.data()), now);
    if (mine.length && Object.keys(l).length < OOO_PLACES_MAX) l[id] = mine;
    tx.set(ref, { l });
  });
}
async function publishOooDay(times) {
  const col = db.collection('outOfOrder'), days = {};
  for (const ms of times) days[derived.dayKey(ms)] = { o: await cnt(col.where('ts', '>=', derived.dayStart(ms)).where('ts', '<', derived.dayEnd(ms))) };
  await db.doc(RECENT_DOC).set({ days, totals: { o: await cnt(col) }, v: BACKEND }, { merge: true });
}
exports.publishOutOfOrder = onWrite('outOfOrder/{id}', async (event) => {
  const d = event.data.after.exists ? event.data.after.data() : event.data.before.data();
  if (d && typeof d.locId === 'string' && d.locId) await publishOooPlace(d.locId);
  await publishOooDay(bothTimes(event));
});

/* All three from scratch: the first run, and part of the repair below. */
const RECENT_DAYS = 75;
async function publishAll() {
  const now = Date.now(), since = derived.dayStart(now - RECENT_DAYS * 864e5);
  const act = db.collection('activity'), days = {};
  const day = (ms) => (days[derived.dayKey(ms)] = days[derived.dayKey(ms)] || { r: 0, t: 0, o: 0 });
  (await act.where('ts', '>=', since).get()).forEach((d) => { const a = d.data(); if (a.deleted === true || !goodTime(a.ts)) return; if (a.type === 'rating') day(a.ts).r++; else if (a.type === 'tip') day(a.ts).t++; });
  const ooo = await db.collection('outOfOrder').where('ts', '>=', since).get();
  const live = new Set();
  ooo.forEach((d) => { const o = d.data(); if (!goodTime(o.ts)) return; day(o.ts).o++; if (now - o.ts < 24 * 3600e3 && o.locId) live.add(o.locId); });
  const newest = await act.orderBy('ts', 'desc').limit(40).get();
  await db.doc(RECENT_DOC).set({ items: derived.recentItems(newest.docs.map((d) => d.data())), days, v: BACKEND,
    totals: { r: await cnt(act.where('type', '==', 'rating')), t: await cnt(act.where('type', '==', 'tip')), o: await cnt(db.collection('outOfOrder')) } });
  await db.doc('public/ooo').set({ l: {} });
  for (const id of live) await publishOooPlace(id);
  const places = new Set((await db.collectionGroup('entries').select().get()).docs.map((d) => d.ref.parent.parent && d.ref.parent.parent.path).filter((p) => p && p.startsWith('tips/')));
  (await db.collection('tips').select('list').get()).forEach((d) => { if (d.get('list')) places.add('tips/' + d.id); });
  for (const p of places) await publishTips(p.slice(5));
}


// ============================================================
//  Community hours consensus — recomputeHourStatus
// ============================================================
// Derives hourStatus/{storeId} from the submissions under hourReports/{storeId}. Runs on every
// submission write. Fully idempotent: recomputes from scratch, so verification can rise OR fall.
// The verified value is whatever >=2 distinct ELIGIBLE users currently agree on. Admin overrides
// win until cleared. All writes to hourStatus happen in a transaction (compare-and-set on revision)
// so concurrent recomputes can't clobber newer state. NOTE: test in the Firestore emulator before
// deploying — see 2-cloud-function.md.
const {getAuth} = require('firebase-admin/auth');

// --- canonical hours (defensive; the picker should already emit canonical values) ---
function canonOne(s){
  if(typeof s !== 'string') return null;
  s = s.trim();
  if(/^(24|24\/7|24h)$/i.test(s)) return '24';
  const m = s.match(/^(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})$/);
  if(!m) return null;
  let o = String(+m[1]).padStart(2,'0') + m[2];
  let c = String(+m[3]).padStart(2,'0') + m[4];
  /* Valid clock times only. The old pattern ([01]\d|2[0-4])[0-5]\d also accepted 2401-2459,
   * which are not times — 2400 is the single legal "24" value and means midnight. A community
   * report of "24:30" would have canonicalised cleanly and then been compared against a real
   * clock by isLocationOpenNow, which reads the first two digits as the hour: 24:30 parses as
   * 2430, so a store would have looked closed from 23:59 until the following midnight. */
  const VALID_HHMM = /^(([01]\d|2[0-3])[0-5]\d|2400)$/;
  if(!VALID_HHMM.test(o) || !VALID_HHMM.test(c)) return null;
  if(c === '0000') c = '2400';
  if(o === '0000' && c === '2400') return '24';   // full midnight-to-midnight span
  return o === c ? '24' : o + '-' + c;   // overnight (c<o) stays a single entry by design
}
const DAYS = ['sun','mon','tue','wed','thu','fri','sat'];
// Returns {key, value, kind} or null. `key` is a stable grouping string.
function canonicalize(value, kind){
  if(kind === 'single'){ const v = canonOne(value); return v ? {key:v, value:v, kind:'single'} : null; }
  if(kind === 'perday' && value && typeof value === 'object'){
    const out = {};
    for(const d of DAYS){ if(value[d] != null){ const v = canonOne(value[d]); if(!v) return null; out[d] = v; } }
    if(!Object.keys(out).length) return null;
    return {key:'P:' + DAYS.map(d => d + ':' + (out[d]||'')).join('|'), value:out, kind:'perday'};
  }
  return null;
}

// Eligibility: >=7-day account OR >=10 ratings. (Check-ins retired.) Evaluated live, so a report
// made while ineligible starts counting once the user qualifies.
async function eligible(uid){
  try {
    const u = await getAuth().getUser(uid);
    if (u.metadata && u.metadata.creationTime &&
        Date.now() - new Date(u.metadata.creationTime).getTime() >= 7*24*3600*1000) return true;
  } catch(e){ if (e.code !== 'auth/user-not-found') throw e; return false; }   // a hiccup is not "not eligible": retry
  {
    /* Count RATINGS, not vote documents.
     *
     * count() counted every vote doc for this uid — but a vote document exists as soon as someone
     * answers an amenity question, with bathroom still 0. So answering amenity prompts at ten
     * locations granted hours-consensus eligibility without ever rating a bathroom, which is not
     * what the comment above promises.
     *
     * select('bathroom') fetches one field per doc rather than the whole vote, and avoids the
     * composite index a where('bathroom','>',0) count would need. */
    const snap = await db.collection('votes').where('clientId','==',uid).select('bathroom').get();
    let ratings = 0;
    for (const d of snap.docs) {
      const b = d.get('bathroom');
      if (typeof b === 'number' && b > 0) ratings++;
    }
    if (ratings >= 10) return true;
  }
  return false;
}

/* Admin is an EXPLICIT opt-in, and this must agree with firestore.rules.
 *
 * Phase 2a tightened the rules from `enabled != false` to `enabled == true` and left this server
 * check untouched. The two then disagreed: a missing, null or mistyped `enabled` field made an
 * account non-admin to every client path and rules check, while STILL granting it admin authority
 * inside the hours consensus, which runs with Admin SDK privileges and bypasses rules entirely.
 * Two sources of truth for who is an administrator is worse than either answer alone. */
// Is this uid an admin? admins/{uid} with enabled == true. Admin SDK bypasses rules.
async function isAdminUid(uid){
  const d = await db.doc('admins/' + uid).get();
  return d.exists && d.data().enabled === true;
}

exports.recomputeHourStatus = onWrite('hourReports/{storeId}/submissions/{uid}', async (event) => {
  const storeId = event.params.storeId;
  // storeId comes from the hourReports path, which app.js already sanitises — normalise anyway
  // so a document written by any other path cannot produce an odd-segment path here.
  const statusRef = db.doc('hourStatus/' + fsId(storeId));

  // Admin authority is derived from CURRENT admin submissions on every recompute (below), so there
  // is no sticky override state to guard here — an admin editing or deleting their report re-derives
  // the result cleanly.

  /* Everything from here is inside ONE transaction, because the submissions read and the
   * hourStatus write have to be serialized TOGETHER.
   *
   * This query used to run outside the transaction below. The transaction then made the write
   * atomic, but it never proved the computation was based on the newest submissions — so a slow
   * invocation could compute "pending" from an old snapshot, and land it AFTER a newer
   * invocation had written "verified". revision++ cannot reject that: the stale write reads the
   * newer revision and simply increments past it, so it looks like the most recent answer while
   * being derived from stale input. Firestore does not guarantee trigger ordering, so the only
   * fix is to read the inputs under the same transaction that writes the output. */
  await db.runTransaction(async (tx) => {
  // Load all submissions, keep valid + eligible, group by canonical key.
  const subs = await tx.get(db.collection('hourReports/' + storeId + '/submissions'));
  const groups = {};
  const adminSubs = [];
  const valid = [];        // parsed submissions, before per-uid resolution
  for (const doc of subs.docs){
    const s = doc.data();
    const canon = canonicalize(s.value, s.kind);
    if (!canon) continue;
    valid.push({ uid: s.uid, canon, at: (typeof s.submittedAt === 'number' ? s.submittedAt : 0) });
  }

  /* Resolve each DISTINCT uid once, in parallel.
   *
   * This used to call isAdminUid() and eligible() inside the loop, sequentially, for every
   * submission — so N submissions meant up to 2N round trips awaited one after another, and the
   * same person submitting at several stores was re-checked every time. eligible() alone reads
   * Auth plus a votes query. */
  const uids = [...new Set(valid.map((v) => v.uid).filter(Boolean))];
  const [adminFlags, eligibleFlags] = await Promise.all([
    Promise.all(uids.map((u) => isAdminUid(u))),
    Promise.all(uids.map((u) => eligible(u))),
  ]);
  const isAdminBy = new Map(uids.map((u, i) => [u, adminFlags[i]]));
  const isEligibleBy = new Map(uids.map((u, i) => [u, eligibleFlags[i]]));

  for (const v of valid){
    // Admin reports are authoritative — they bypass the community tally entirely.
    if (isAdminBy.get(v.uid)){ adminSubs.push({ canon: v.canon, at: v.at }); continue; }
    if (!isEligibleBy.get(v.uid)) continue;
    const g = groups[v.canon.key] || (groups[v.canon.key] = {uids:new Set(), canon: v.canon});
    g.uids.add(v.uid);
  }
  let top = null, second = null;
  for (const k in groups){
    const n = groups[k].uids.size;
    if (!top || n > top.n){ second = top; top = {n, canon:groups[k].canon}; }
    else if (!second || n > second.n){ second = {n}; }
  }

  // Decide next state (recompute from scratch). Admin authority wins outright.
  let next;
  if (adminSubs.length){
    adminSubs.sort((a, b) => b.at - a.at);   // most recent admin report wins
    const win = adminSubs[0].canon;
    next = {verified:true, state:'admin_override', value:win.value, kind:win.kind,
            agreeCount:adminSubs.length, source:'admin_override'};
  } else if (top && top.n >= 2 && (!second || second.n < top.n)){
    next = {verified:true, state:'verified', value:top.canon.value, kind:top.canon.kind,
            agreeCount:top.n, source:'community_verified'};
  } else if (top && second && top.n >= 2 && second.n >= 2 && top.n === second.n){
    next = {verified:false, state:'conflict', agreeCount:top.n};
  } else {
    next = {verified:false, state:'pending', agreeCount: top ? top.n : 0};
  }

    // Same transaction — the compare-and-set on revision still applies, but now the `next` it
    // is comparing was derived from submissions read under this very transaction.
    const snap = await tx.get(statusRef);
    const p = snap.exists ? snap.data() : {};

    /* A doc that is no longer verified must not keep claiming it was. This used to carry the old
     * source forward, so a conflict or pending doc still read source:'community_verified' with a
     * confirmedAt date and the previously-verified value in `value` — indistinguishable from a
     * live verified record to anything that forgot to check the `verified` flag. bake-hours.js
     * does check it, but FlushPanel's conflict rows were rendering the stale value as if it were
     * the value in dispute. */
    const nextSource = next.source || (next.verified ? 'community_verified' : null);
    // Compare against whichever field currently holds the live value: `value` when the previous
    // state was verified, otherwise nothing was live and any new value is a change.
    const prevLive = p.verified ? p.value : undefined;
    const prevLiveKind = p.verified ? (p.kind || null) : null;
    const valueChanged = JSON.stringify(prevLive) !== JSON.stringify(next.value) || prevLiveKind !== (next.kind||null);
    const anyChanged =
      (!!p.verified) !== next.verified ||
      (p.state||null) !== next.state ||
      (p.agreeCount||0) !== (next.agreeCount||0) ||
      valueChanged ||
      (p.source||null) !== nextSource ||
      (p.schemaVersion||1) !== 2;
    if (snap.exists && !anyChanged) return;   // nothing to write

    const out = {
      verified: next.verified,
      state: next.state,
      agreeCount: next.agreeCount || 0,
      source: nextSource,
      // 2: an unverified doc no longer carries a stale value/source; the previous one moves to
      // prevValue/prevKind/prevConfirmedAt.
      schemaVersion: 2,
      bakedRevision: p.bakedRevision || 0,
      revision: (p.revision || 0) + 1,
    };
    if (next.verified){
      out.value = next.value; out.kind = next.kind;
      // value change resets the clock; otherwise just refresh lastConfirmedAt
      out.confirmedAt = valueChanged || !p.verified ? Date.now() : (p.confirmedAt || Date.now());
      out.lastConfirmedAt = Date.now();
    } else {
      // Not verified: the previous value is history, not current state. Keep it under prev* so
      // an admin can still see what it used to say, and leave `value` null so nothing can read
      // a stale window as though it were confirmed.
      out.value = null; out.kind = null;
      out.confirmedAt = null; out.lastConfirmedAt = null;
      out.prevValue = (p.verified ? p.value : p.prevValue) ?? null;
      out.prevKind  = (p.verified ? p.kind  : p.prevKind)  ?? null;
      out.prevConfirmedAt = (p.verified ? p.lastConfirmedAt : p.prevConfirmedAt) ?? null;
    }
    tx.set(statusRef, out, {merge:true});
  });
});


/* ============================================================================
 *  Account recovery
 *
 *  Accounts are username + password. The address Firebase Auth holds is
 *  usernameToEmail() — <username>@stewarts-map.local — which is a lookup key, not a
 *  mailbox: nothing is ever delivered there. So Firebase's own password-reset mail has
 *  nowhere to go, and until now a forgotten password meant the account and everything in
 *  its Passport were gone permanently, with no recourse for the person OR the admin.
 *
 *  These two functions add a real address alongside, without disturbing username login:
 *  the person stores an email, proves they own it, and a reset link for the internal
 *  address is delivered to the real one.
 *
 *  Everything lives server-side because each step handles something a client must not be
 *  trusted with — the verification token, the mapping from username to account, and the
 *  reset link itself.
 * ========================================================================== */

const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {defineSecret} = require('firebase-functions/params');
const crypto = require('crypto');

// Set with: firebase functions:secrets:set RESEND_API_KEY
// Never in the repo, and never in the client — this key can send mail as the domain.
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');

const MAIL_FROM = 'Bathroom Report <noreply@bathroomreport.app>';
const SITE = 'https://bathroomreport.app';
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;   // a day is long enough to find the mail, short enough to matter

async function sendMail(apiKey, to, subject, html){
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({from: MAIL_FROM, to, subject, html}),
  });
  if (!res.ok) {
    // Log the provider's reason, never the address or the link.
    console.error('resend send failed', res.status, await res.text().catch(() => ''));
    throw new Error('send failed');
  }
}

/* Tokens are stored as a SHA-256 hash, never in the clear.
 * recovery/{uid} is readable by its owner, so a plaintext token sitting in the document
 * would let anyone who could read it verify an address they do not control — which is the
 * one thing this whole flow is meant to prevent. */
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

/* Basic shape check only. Deliverability is not decidable from a regex — that is what the
 * verification link is for. This exists to catch a typo before a mail is wasted on it. */
const looksLikeEmail = (e) =>
  typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/* How much mail this will send in a day. The sending account is shared, and a password reset must
 * still get through when someone is playing with sign-ups, so each kind has its own share. */
const MAIL_LIMITS = { verifyPerAccount: 3, verifyPerAddress: 3, verifyPerDay: 60, resetPerAccount: 5, resetPerDay: 30 };

/* Count one mail against every limit it falls under, or refuse it, in one transaction so parallel
 * calls cannot all see room. keys: [docId, max]. mailLimits/ is closed to every client (the
 * catch-all in firestore.rules); addresses appear there only as hashes. */
async function takeMailSlot(keys) {
  const day = new Date().toISOString().slice(0, 10);
  const refs = keys.map(([k]) => db.doc('mailLimits/' + k));
  return db.runTransaction(async (tx) => {
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const used = snaps.map((s) => (s.exists && s.get('day') === day ? s.get('n') || 0 : 0));
    if (used.some((n, i) => n >= keys[i][1])) return false;
    refs.forEach((r, i) => tx.set(r, { day, n: used[i] + 1 }));
    return true;
  });
}

/* ---------------------------------------------------------------------------
 *  setRecoveryEmail — store an address and send a verification link.
 *  Callable, so it requires a signed-in caller and the uid comes from the verified
 *  token rather than the request body.
 *
 *  A new address waits in pendingEmail until its link is used. It used to replace the working
 *  one at once, so a typo, or a mail that never arrived, left the account with no way back in.
 * ------------------------------------------------------------------------- */
exports.setRecoveryEmail = onCall({secrets: [RESEND_API_KEY], cors: true}, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = req.auth.uid;
  const email = String(req.data && req.data.email || '').trim().toLowerCase();
  if (!looksLikeEmail(email)) throw new HttpsError('invalid-argument', "That doesn't look like an email address.");

  /* A throwaway anonymous user (rate without an account) has nothing to recover, and could be made
   * again and again to mail strangers. Asked of Auth, not the token: right after sign-up the token
   * can still say "anonymous" for an account that no longer is. */
  const user = await getAuth().getUser(uid).catch(() => null);
  if (!user || !user.providerData.length) throw new HttpsError('unauthenticated', 'Sign in first.');

  const ref = db.collection('recovery').doc(uid);
  const snap = await ref.get();
  const prev = snap.exists ? snap.data() : {};

  /* Rate limit. Each send costs quota and lands in somebody's inbox, and an unauthenticated
   * attacker is not the threat here — a signed-in account looping this is. */
  if (prev.lastSentAt && Date.now() - prev.lastSentAt < 60000) {
    throw new HttpsError('resource-exhausted', 'Just sent one — give it a minute.', {limit: 'minute'});
  }
  const ok = await takeMailSlot([
    ['verify-u-' + uid, MAIL_LIMITS.verifyPerAccount],
    ['verify-a-' + hashToken(email).slice(0, 32), MAIL_LIMITS.verifyPerAddress],
    ['verify-all', MAIL_LIMITS.verifyPerDay],
  ]);
  if (!ok) {
    console.warn('recovery email: daily limit reached');
    throw new HttpsError('resource-exhausted', "That's the limit for today. Try again tomorrow.", {limit: 'day'});
  }

  const token = crypto.randomBytes(32).toString('hex');
  /* Read again inside the transaction: a link tapped a moment ago may have just confirmed an address,
   * and deciding from the earlier copy would mark it unconfirmed again. The new address and its token
   * are always written together, so a link can only ever confirm the address it was mailed to. */
  await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() || {}, now = Date.now();
    if (cur.lastSentAt && now - cur.lastSentAt < 60000) throw new HttpsError('resource-exhausted', 'Just sent one — give it a minute.', {limit: 'minute'});
    const keep = cur.verified === true && cur.email;
    tx.set(ref, {
      pendingEmail: email,
      // With no confirmed address to protect, show the new one as the address, not yet confirmed.
      ...(keep ? {} : {email, verified: false}),
      tokenHash: hashToken(token),
      tokenExpires: now + VERIFY_TTL_MS,
      lastSentAt: now,
      updatedAt: now,
    }, {merge: true});
  });

  // No name in the mail: whoever types the address chose that name, and this may reach a stranger.
  const link = `${SITE}/verify.html?uid=${encodeURIComponent(uid)}&t=${token}`;
  try { await sendMail(RESEND_API_KEY.value(), email, 'Confirm your Bathroom Report recovery email', `
    <p>Hi,</p>
    <p>Confirm this address so you can recover your Bathroom Report account if you ever forget your password.</p>
    <p><a href="${link}">Confirm my email</a></p>
    <p>This link expires in 24 hours. If you didn't ask for this, ignore it — nothing changes until the link is used.</p>
  `); } catch (e) {
    await ref.set({lastSentAt: 0}, {merge: true}).catch(() => {});      // nothing went out, so no need to wait a minute
    throw new HttpsError('unavailable', 'Could not send the mail.');
  }
  return {ok: true};
});

/* ---------------------------------------------------------------------------
 *  confirmRecoveryEmail — check the token from the emailed link.
 *  Deliberately NOT auth-gated: the link may be opened in a different browser from the
 *  one that is signed in. Possession of the token is the proof.
 * ------------------------------------------------------------------------- */
exports.confirmRecoveryEmail = onCall({secrets: [RESEND_API_KEY], cors: true}, async (req) => {
  const uid = String(req.data && req.data.uid || '');
  const token = String(req.data && req.data.token || '');
  if (!uid || !token) throw new HttpsError('invalid-argument', 'Bad link.');

  const ref = db.collection('recovery').doc(uid);
  const got = Buffer.from(hashToken(token), 'utf8');
  /* One transaction: the token is checked and used up together, so two taps can't both use it, and an
   * address changed in between can't be confirmed by the link for the previous one. */
  const old = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'That link is no longer valid.');
    const d = snap.data() || {};
    // timingSafeEqual over the hashes, so a wrong token cannot be narrowed by how long the
    // comparison takes. Both sides are fixed-length hex, so the lengths always match.
    const expected = Buffer.from(String(d.tokenHash || ''), 'utf8');
    const match = expected.length === got.length && crypto.timingSafeEqual(expected, got);
    if (!match || !d.tokenExpires || d.tokenExpires < Date.now()) {
      throw new HttpsError('permission-denied', 'That link has expired or already been used.');
    }
    const email = d.pendingEmail || d.email;       // no pendingEmail: a link sent before Dec 29 2026
    tx.update(ref, {
      email,
      pendingEmail: FieldValue.delete(),
      verified: true,
      verifiedAt: Date.now(),
      tokenHash: FieldValue.delete(),
      tokenExpires: FieldValue.delete(),
    });
    return d.verified === true && d.email && d.email !== email ? d.email : null;
  });
  /* Tell the address that was replaced. If someone else got into the account, this is the one
   * place the owner would hear about it. Never fails the confirmation. */
  if (old) {
    try {
      await sendMail(RESEND_API_KEY.value(), old, 'Your Bathroom Report recovery email was changed', `
        <p>Hi,</p>
        <p>The recovery email for your Bathroom Report account was just changed to a different address, so password resets will go there from now on.</p>
        <p>If that was you, there's nothing to do. If it wasn't, email dave@bathroomreport.app.</p>
      `);
    } catch (e) { console.error('change notice failed', e && e.message); }
  }
  return {ok: true};
});

/* ---------------------------------------------------------------------------
 *  requestPasswordReset — username in, reset link to the verified address.
 *
 *  ALWAYS returns {ok:true}. No username, no recovery record, an unverified address, a
 *  rate limit — all identical from outside. Anything else turns this into a way to test
 *  whether a username exists, and usernames are shown publicly on ratings and the
 *  leaderboard, so confirming one is tied to a live account is a real leak.
 *
 *  Failures are logged for the admin instead.
 * ------------------------------------------------------------------------- */
exports.requestPasswordReset = onCall({secrets: [RESEND_API_KEY], cors: true}, async (req) => {
  const username = String(req.data && req.data.username || '').trim().toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
  if (!username) return {ok: true};

  try {
    // Same construction as usernameToEmail() in app.js. If that ever changes, this must too.
    const authEmail = `${username}@stewarts-map.local`;
    const user = await getAuth().getUserByEmail(authEmail).catch(() => null);
    if (!user) { console.log('reset: no such account'); return {ok: true}; }

    const snap = await db.collection('recovery').doc(user.uid).get();
    const d = snap.exists ? snap.data() : null;
    if (!d || d.verified !== true || !d.email) {
      console.log('reset: account has no verified recovery address');
      return {ok: true};
    }
    if (d.lastResetAt && Date.now() - d.lastResetAt < 60000) {
      console.log('reset: rate limited');
      return {ok: true};
    }
    // Usernames are public, so anyone can ask for anyone's reset: a few a day, then silence.
    if (!await takeMailSlot([['reset-u-' + user.uid, MAIL_LIMITS.resetPerAccount], ['reset-all', MAIL_LIMITS.resetPerDay]])) {
      console.warn('reset: daily limit reached');
      return {ok: true};
    }

    /* generatePasswordResetLink builds a link for the INTERNAL address — the one Firebase
     * Auth actually knows about. Firebase never delivers it anywhere; we deliver it to the
     * real mailbox instead. That is the whole trick, and why username login is untouched. */
    const link = await getAuth().generatePasswordResetLink(authEmail);
    await db.collection('recovery').doc(user.uid).set({lastResetAt: Date.now()}, {merge: true});

    await sendMail(RESEND_API_KEY.value(), d.email, 'Reset your Bathroom Report password', `
      <p>Someone asked to reset the password for <b>${escapeHtml(user.displayName || username)}</b>.</p>
      <p><a href="${link}">Choose a new password</a></p>
      <p>If that wasn't you, ignore this — your password stays as it is.</p>
    `);
  } catch (e) {
    // Still {ok:true}: a send failure must not reveal that the account exists.
    console.error('requestPasswordReset failed', e && e.message);
  }
  return {ok: true};
});


/* ============================================================================
 *  Contribution credits — one document per APPROVED contribution
 *
 *  WHY THIS EXISTS
 *  The Fixer / Caretaker / Hours Hero badges counted contributions the moment they were
 *  SUBMITTED. Two things were wrong with that. Submissions are unreviewed, so filing ten
 *  pieces of nonsense earned the same badge as ten real corrections. And the client counted
 *  them out of the live `reports` collection — which only ever holds PENDING items, because
 *  FlushPanel archives to reportHistory and deletes the original on resolve. So the count
 *  went DOWN as the queue was worked through: doing the moderation destroyed the number.
 *
 *  Credit is now granted here, on approval, and nowhere else.
 *
 *  WHY A DOCUMENT PER CREDIT RATHER THAN A COUNTER
 *  An incremented counter drifts the first time a trigger retries, and Firestore triggers are
 *  at-least-once — a redelivery would silently double somebody's total with no way to tell
 *  afterwards which totals were wrong. Each credit is instead a document whose ID is derived
 *  from the thing it credits, so a replay writes the same document twice and the count is
 *  unchanged. The total is derived by counting, never stored.
 *
 *  WHY THE CLIENT CANNOT WRITE THESE
 *  Cloud Functions use the Admin SDK, which bypasses security rules entirely. userStats keeps
 *  `allow write: if false` for every client including admins, and these still work.
 * ========================================================================== */

const CREDIT_TYPES = { REPORT: 'report', PLACE: 'place', HOURS: 'hours' };

/* Grant or revoke a single credit. Revocation matters: a report resolved by mistake and then
 * dismissed has to give the credit back, or the badge rewards the error. */
async function setCredit(uid, creditId, granted, payload) {
  if (!uid || !creditId) return;
  const ref = db.doc('userStats/' + uid + '/credits/' + creditId);
  if (granted) {
    await ref.set({ ...payload, grantedAt: Date.now() }, { merge: true });
  } else {
    await ref.delete();   // deleting one that isn't there is not an error
  }
}

/* A problem report becomes a credit when it is RESOLVED. Dismissed reports credit nothing —
 * that is the entire point: the badge should mean "corrections that turned out to be real",
 * not "times I pressed the flag button".
 *
 * Triggered on reportHistory rather than reports because resolving MOVES the document: the
 * live collection holds only pending items. */
exports.creditResolvedReport = onWrite('reportHistory/{id}', async (event) => {
  const after = event.data.after.exists ? event.data.after.data() : null;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const uid = (after && after.reporterId) || (before && before.reporterId);
  if (!uid) return;                       // pre-uid history, or an anonymous artefact
  const granted = !!after && after.status === 'resolved';
  await setCredit(uid, CREDIT_TYPES.REPORT + '_' + event.params.id, granted, {
    type: CREDIT_TYPES.REPORT,
    locId: (after && after.locId) || null,
  });
});

/* A submitted place becomes a credit when an admin marks it resolved. Unlike reports these are
 * never archived, so the status lives on the original document.
 *
 * Only submissions carrying a uid can ever be credited. Anything sent before that field existed,
 * or sent by someone with no account, has nothing tying it to a person and never will. */
exports.creditResolvedPlace = onWrite('missingReports/{id}', async (event) => {
  const after = event.data.after.exists ? event.data.after.data() : null;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const uid = (after && after.uid) || (before && before.uid);
  if (!uid) return;
  const granted = !!after && after.status === 'resolved';
  await setCredit(uid, CREDIT_TYPES.PLACE + '_' + event.params.id, granted, {
    type: CREDIT_TYPES.PLACE,
  });
});

/* Hours have no admin approval step — recomputeHourStatus derives consensus instead, and two
 * agreeing eligible people make a store verified. So "approved" here means the submission became
 * part of verified data, which is the honest analogue.
 *
 * Credit goes to everyone whose reported value MATCHES the verified one. Somebody who reported
 * different hours and was outvoted contributed to the tally but not to the answer, and crediting
 * them would make the badge mean "submitted hours" again.
 *
 * Who was credited is recorded in hourCredits/{storeId}, NOT on the hourStatus document. Writing
 * it back to hourStatus would re-fire this very trigger — an infinite loop that costs money until
 * somebody notices. */
exports.creditVerifiedHours = onWrite('hourStatus/{storeId}', async (event) => {
  const storeId = event.params.storeId;
  /* Everything is read as it is NOW, in one transaction, not from the event: two changes a moment
   * apart can arrive in either order, and the older one must not hand out (or take back) credits. */
  const ledgerRef = db.doc('hourCredits/' + storeId);
  await db.runTransaction(async (tx) => {
    const status = await tx.get(db.doc('hourStatus/' + storeId));
    const ledger = await tx.get(ledgerRef);
    const cur = status.exists ? status.data() : null;
    let winners = [];
    if (cur && cur.verified === true && cur.value !== undefined && cur.value !== null) {
      const target = JSON.stringify(cur.value);
      const subs = await tx.get(db.collection('hourReports/' + storeId + '/submissions'));
      winners = [...new Set(subs.docs.map((d) => d.data()).filter((s) => {
        const canon = s.uid && canonicalize(s.value, s.kind);
        return canon && JSON.stringify(canon.value) === target;
      }).map((s) => s.uid))];
    }
    const previous = (ledger.exists && Array.isArray(ledger.data().uids)) ? ledger.data().uids : [];
    const credit = (u) => db.doc('userStats/' + u + '/credits/' + CREDIT_TYPES.HOURS + '_' + storeId);
    /* Diffed rather than rewritten so an unchanged verification does no writes at all. */
    const toGrant = winners.filter((u) => !previous.includes(u));
    const toRevoke = previous.filter((u) => !winners.includes(u));
    if (!toGrant.length && !toRevoke.length) return;
    toGrant.forEach((u) => tx.set(credit(u), { type: CREDIT_TYPES.HOURS, storeId, grantedAt: Date.now() }, { merge: true }));
    toRevoke.forEach((u) => tx.delete(credit(u)));
    tx.set(ledgerRef, { uids: winners, updatedAt: Date.now() }, { merge: true });
  });
});

/* ===========================================================================
 *  SUPPORTERS — Ko-fi payments feed the "Keep this free" meter and the supporter badge.
 *
 *  kofiWebhook   Ko-fi POSTs here on every tip, membership payment and shop order. It
 *                  1. adds the amount to supportStats/{YYYY-MM}, which the support page and the
 *                     in-app ask read to draw "this month: $X of $Y covered";
 *                  2. for a MEMBERSHIP payment, extends that member's supporter status to 35
 *                     days from the payment. Ko-fi only reports payments, never cancellations, so
 *                     the badge lapses on its own a few days after a missed month.
 *                  3. the first time it sees a member (or while they have not claimed yet), it
 *                     emails them a one-tap link that attaches the badge to their app account.
 *                     App accounts are usernames, not emails, so the email Ko-fi has cannot be
 *                     matched to an account any other way — and the link proves the person
 *                     tapping it reads that inbox.
 *  claimSupporter  The app calls this with the token from that link while signed in.
 *
 *  Data:
 *    supportStats/{YYYY-MM}  public read. kofiCents, count, and manualCents (set by hand in the
 *                            console for shirt profit or Cash App, which Ko-fi never sees).
 *    kofiSupporters/{hash}   server only. Keyed by sha256 of the lower-cased email, so the
 *                            address itself is never stored.
 *    kofiPayments/{msgId}    server only. Dedupe: Ko-fi retries with the same message_id. done:
 *                            false until the badge part is finished, so a retry picks it up.
 *    public/supporters       public read. {names: {usernameLower: untilMillis}} — the one small
 *                            document the app reads to put a badge beside a supporter's name.
 *
 *  The Ko-fi verification token lives in config/kofi, pasted in FlushPanel ▸ Supporters. Clients
 *  can write it (admin only) but nothing on the client can read it back. Keeping it out of Secret
 *  Manager means changing it never needs a redeploy.
 * ========================================================================= */
const {onRequest} = require('firebase-functions/v2/https');
let _kofiToken = null, _kofiTokenAt = 0;
async function kofiToken(){
  if (_kofiToken && Date.now() - _kofiTokenAt < 5 * 60 * 1000) return _kofiToken;
  const s = await db.doc('config/kofi').get();
  _kofiToken = (s.exists && typeof s.data().token === 'string') ? s.data().token : null;
  _kofiTokenAt = Date.now();
  return _kofiToken;
}
const SUPPORTER_GRACE_MS = 35 * 24 * 60 * 60 * 1000;
const CLAIM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const monthKey = (ms) => {
  const d = new Date(ms);
  // Eastern time, so "this month" flips when it does for the person running the app.
  const s = d.toLocaleString('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit'});
  return s.slice(0, 7);   // "2026-12"
};

function parseKofi(req) {
  const b = req.body || {};
  let raw = typeof b.data === 'string' ? b.data : null;
  if (!raw && typeof b === 'string') {
    try { raw = new URLSearchParams(b).get('data'); } catch (e) { raw = null; }
  }
  if (raw) { try { return JSON.parse(raw); } catch (e) { return null; } }
  return (b && typeof b === 'object' && b.verification_token) ? b : null;
}

/* Who is a supporter right now, by username. Expired entries are dropped whenever the list is
 * rewritten, so it stays the size of the current supporter count. */
async function setPublicSupporter(username, until, since) {
  const ref = db.doc('public/supporters');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const names = (snap.exists && snap.data().names) || {};
    // since: when each supporter's membership began — the app's Supporter stamp counts months from it.
    const sinceMap = (snap.exists && snap.data().since) || {};
    const now = Date.now();
    for (const [k, v] of Object.entries(names)) if (!(v > now)) { delete names[k]; delete sinceMap[k]; }
    for (const k of Object.keys(sinceMap)) if (!(k in names)) delete sinceMap[k];
    if (username) {
      const key = String(username).toLowerCase().slice(0, 40);
      names[key] = until;
      if (since) sinceMap[key] = sinceMap[key] && sinceMap[key] < since ? sinceMap[key] : since;
    }
    tx.set(ref, {names, since: sinceMap, updatedAt: now});
  });
}

async function usernameForUid(uid) {
  try {
    const u = await db.doc(`users/${uid}`).get();
    const n = u.exists && u.data().username;
    if (typeof n === 'string' && n.trim()) return n.trim();
  } catch (e) { /* fall through */ }
  // The taken-names register: the only public name a Google account has.
  try {
    const own = await db.doc(`usernameOwners/${uid}`).get();
    const lower = own.exists && own.data().name;
    if (typeof lower === 'string' && lower) {
      const pub = await db.doc(`usernames/${lower}`).get();
      const n = pub.exists && pub.data().name;
      return typeof n === 'string' && n.toLowerCase() === lower ? n : lower;
    }
  } catch (e) { /* fall through */ }
  /* Auth fallbacks are for username accounts only. A Google account's displayName and email are
   * the person's real name and Gmail address, which must never be published. */
  try {
    const {getAuth} = require('firebase-admin/auth');
    const rec = await getAuth().getUser(uid);
    if (!rec.email || !/@stewarts-map\.local$/.test(rec.email)) return null;
    if (rec.displayName) return rec.displayName;
    return rec.email.split('@')[0];
  } catch (e) { /* none */ }
  return null;
}


/* The thank-you list on support.html: members paying $10/month or more, by the name they gave
 * Ko-fi, unless they ticked Ko-fi's "make this private". Same 35-day lapse as the badge, and an
 * admin can remove a name from FlushPanel. public/thanks = {names: {key: {n, until}}}. */
const THANKS_MIN_CENTS = 1000;
async function setPublicThanks(key, name, until, sinceFallback) {
  const ref = db.doc('public/thanks');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const names = (snap.exists && snap.data().names) || {};
    const now = Date.now();
    // `since` survives renewals and name changes: it is what "supporting for N months" counts from.
    // Read it before expired entries are swept, so a renewal that lands a day late keeps its streak.
    const prev = names[key];
    const since = prev && prev.since ? prev.since : sinceFallback;
    for (const [k, v] of Object.entries(names)) if (!(v && v.until > now)) delete names[k];
    names[key] = {n: String(name).trim().slice(0, 40), until, since};
    tx.set(ref, {names, updatedAt: now});
  });
}

exports.kofiWebhook = onRequest({secrets: [RESEND_API_KEY]}, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('POST only'); return; }
  const d = parseKofi(req);
  const expected = await kofiToken();
  if (!d || !expected || d.verification_token !== expected) { res.status(401).send('bad token'); return; }

  const msgId = String(d.message_id || d.kofi_transaction_id || '').slice(0, 120);
  if (!msgId) { res.status(400).send('no id'); return; }
  const payRef = db.doc(`kofiPayments/${fsId(msgId)}`);

  const paidAt = Date.parse(d.timestamp) || Date.now();
  const cents = Math.max(0, Math.round(parseFloat(d.amount) * 100) || 0);
  const isSub = d.is_subscription_payment === true || d.is_subscription_payment === 'true' || d.type === 'Subscription';

  /* Count each Ko-fi message exactly once, however often it is retried. The badge part below is
   * separate: it used to be skipped on a retry because the payment was already counted, so one
   * hiccup after this line cost a paying member their badge. The meter is in dollars, so a payment in
   * another currency is counted as a payment but not added to it. */
  const usd = !d.currency || /^usd$/i.test(String(d.currency));
  const finished = await db.runTransaction(async (tx) => {
    const seen = await tx.get(payRef);
    if (seen.exists) return seen.get('done') !== false;     // records from before `done` existed count as finished
    tx.set(payRef, {at: paidAt, seenAt: Date.now(), cents, currency: d.currency || null, type: d.type || null, sub: isSub, done: !isSub});
    tx.set(db.doc(`supportStats/${monthKey(paidAt)}`), {
      kofiCents: FieldValue.increment(usd ? cents : 0),
      count: FieldValue.increment(1),
      updatedAt: Date.now(),
    }, {merge: true});
    return !isSub;
  });
  if (finished) { res.status(200).send('ok'); return; }
  try {
    await recordMember(d, paidAt, cents);
    await payRef.update({done: true});
    res.status(200).send('ok');
  } catch (e) {
    // Anything but 200 makes Ko-fi send it again. If it never works, watchSite tells Dave.
    console.error('kofi: supporter not finished, asking Ko-fi to retry', e && e.message);
    res.status(500).send('try again');
  }
});

/* One membership payment: the thank-you list, then the badge, or the mail with the link that claims it.
 * Throws when any of it fails, and is safe to run again. */
async function recordMember(d, paidAt, cents) {
  const email = typeof d.email === 'string' ? d.email.trim().toLowerCase() : '';
  const until = paidAt + SUPPORTER_GRACE_MS;
  const isPublic = !(d.is_public === false || d.is_public === 'false');
  const shownName = typeof d.from_name === 'string' ? d.from_name.trim() : '';
  if (cents >= THANKS_MIN_CENTS && isPublic && shownName) {
    await setPublicThanks(hashToken(email || shownName.toLowerCase()).slice(0, 16), shownName, until, paidAt);
  }
  if (!looksLikeEmail(email)) return;
  const supRef = db.doc(`kofiSupporters/${hashToken(email)}`);
  const token = crypto.randomBytes(24).toString('base64url');
  /* What to do is decided and written in one transaction, so the same payment delivered twice at once
   * can't send two mails, the second of which would kill the first one's link. */
  const todo = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(supRef)).data() || {}, now = Date.now();
    const patch = {until: Math.max(until, cur.until || 0), tier: d.tier_name || cur.tier || null, lastPaidAt: Math.max(paidAt, cur.lastPaidAt || 0),
      firstPaidAt: Math.min(paidAt, cur.firstPaidAt || paidAt)};
    // Not linked to an app account yet: (re)send the one-tap link, at most once a week.
    const mail = !cur.claimedUid && now - (cur.claimMailedAt || 0) > 7 * 24 * 60 * 60 * 1000;
    if (mail && now - (cur.claimMailingAt || 0) < 2 * 60000) throw new Error('another delivery is sending this mail');
    if (mail) Object.assign(patch, {claimHash: hashToken(token), claimExpires: now + CLAIM_TTL_MS, claimMailingAt: now});
    tx.set(supRef, patch, {merge: true});
    return {mail, uid: cur.claimedUid || null, until: patch.until, since: patch.firstPaidAt};
  });
  if (todo.uid) {
    const name = await usernameForUid(todo.uid);
    if (name) await setPublicSupporter(name, todo.until, todo.since);
    return;
  }
  if (!todo.mail) return;
  const name = escapeHtml(String(d.from_name || 'there').slice(0, 60));
  const link = `${SITE}/?supporter=${encodeURIComponent(token)}`;
  try {
    await sendMail(RESEND_API_KEY.value(), email, 'Thanks for keeping Bathroom Report free',
      `<p>Hi ${name},</p>
         <p>Thank you for becoming a monthly supporter. It goes straight into checking addresses and keeping the map right.</p>
         <p>Want the supporter badge next to your name in the app? Open this link on the phone you use Bathroom Report on, signed in to your account:</p>
         <p><a href="${link}">${link}</a></p>
         <p>The link works for 30 days. The badge stays as long as your membership does.</p>
         <p>— Dave, Bathroom Report</p>`);
  } catch (e) {
    await supRef.set({claimMailingAt: 0}, {merge: true});      // so Ko-fi's next try can send it
    throw e;
  }
  // Only now: written before the send, a mail that failed was not tried again until next month.
  await supRef.set({claimMailedAt: Date.now()}, {merge: true});
}

exports.claimSupporter = onCall({cors: true}, async (req) => {
  const uid = req.auth && req.auth.uid;
  if (!uid || req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Sign in first');
  }
  const token = req.data && typeof req.data.token === 'string' ? req.data.token : '';
  if (!token || token.length > 100) throw new HttpsError('invalid-argument', 'Bad link');
  /* Taken in one transaction: of two accounts opening the same link at once, the first gets it. The
   * same account may open it again, which finishes a claim that failed half way. */
  const {ref, sup} = await db.runTransaction(async (tx) => {
    const q = await tx.get(db.collection('kofiSupporters').where('claimHash', '==', hashToken(token)).limit(1));
    const cur = q.empty ? null : q.docs[0].data();
    if (!cur || (cur.claimedUid && cur.claimedUid !== uid)) throw new HttpsError('not-found', 'This link has already been used or is not valid');
    if (!(cur.claimExpires > Date.now())) throw new HttpsError('deadline-exceeded', 'This link has expired');
    tx.update(q.docs[0].ref, {claimedUid: uid, claimedAt: Date.now()});
    return {ref: q.docs[0].ref, sup: cur};
  });
  const name = await usernameForUid(uid);
  if (name && sup.until > Date.now()) await setPublicSupporter(name, sup.until, sup.firstPaidAt || sup.lastPaidAt || Date.now());
  // The link is used up last: if showing the badge failed, opening it again finishes the job.
  await ref.set({claimHash: FieldValue.delete(), claimExpires: FieldValue.delete()}, {merge: true});
  return {ok: true, until: sup.until || 0};
});


// ============================================================
//  Leaderboard — userStats/{uid} and leaderboard/top
// ============================================================
/* Recounts one person's ratings from their votes and moves them on the board. Runs only when
 * a vote gains or loses an overall rating, so it costs one query per new rating, not per tap.
 *
 * The name comes from users/{uid} (what they are called now), falling back to the name on the
 * vote. A board entry is keyed by that name; if someone renames, their old entry is dropped
 * when the name on file no longer matches (see placeInList's caller below). */
async function updateRaterStats(uid) {
  const statsRef = db.doc('userStats/' + uid);
  const boardRef = db.doc('leaderboard/top');
  // The votes are read inside the transaction: counted outside it, the slower of two runs could put an
  // older count back.
  await db.runTransaction(async (tx) => {
    const votes = await tx.get(db.collection('votes').where('clientId', '==', uid).select('bathroom', 'ratedAt', 'lastUpdated', 'username'));
    const [user, prevSnap, boardSnap] = await Promise.all([tx.get(db.doc('users/' + uid)), tx.get(statsRef), tx.get(boardRef)]);
    const stats = derived.countRatings(votes.docs.map((d) => d.data()), Date.now());
    const prevName = prevSnap.exists ? prevSnap.get('username') : null;
    // prevName last: a deleted account has no profile and no votes left, and must still come off the board.
    const name = (user.exists && user.get('username') && String(user.get('username')).slice(0, 40)) || stats.voteName || prevName;
    if (!name) return;   // nothing public to show
    const board = boardSnap.exists ? (boardSnap.data() || {}) : {};
    let all = board.all || [];
    let month = (board.month && board.month.key === stats.month) ? (board.month.list || []) : [];
    if (prevName && String(prevName).toLowerCase() !== name.toLowerCase()) {
      all = derived.placeInList(all, prevName, 0);
      month = derived.placeInList(month, prevName, 0);
    }
    all = derived.placeInList(all, name, stats.count);
    month = derived.placeInList(month, name, stats.monthCount);
    if (stats.count) tx.set(statsRef, { username: name, count: stats.count, month: stats.month, monthCount: stats.monthCount, updatedAt: Date.now() });
    else tx.delete(statsRef);
    tx.set(boardRef, { all, month: { key: stats.month, list: month }, updatedAt: derived.dayStart(Date.now()) });
  });
}

/* Admin-only: rebuild public/pins and the leaderboard from scratch. For the first run after
 * this ships (everything rated before it is missing from both) and as a repair button. The same
 * work can be done from Cloud Shell with tools/rebuild-derived.js. */
exports.rebuildDerived = onCall({ cors: true, timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  if (!req.auth || !(await isAdminUid(req.auth.uid))) throw new HttpsError('permission-denied', 'Admins only.');
  return await repairAll();
});

/* Everything the public sees that is worked out from other records: totals, map summary, leaderboard,
 * recent list, tips, out-of-order. Each is rebuilt from the records themselves, so whatever a failed
 * trigger left wrong is right again afterwards. FlushPanel's button, and nightly below. */
async function repairAll() {
  await placeKnown('');                      // loads the list of real places, if it can be read
  await moveVotes();
  return derived.rebuildAll(db, { recompute: recomputeTotals, known: (id) => !_places || _places.has(placeHash(id)), community: publishAll });
}

/* Ratings left on a pin that was merged into another one follow it. regions/moved-ids.json says where
 * each old id went. Someone who rated both keeps the newer rating. */
async function moveVotes() {
  let moved;
  try {
    const r = await fetch(SITE + '/regions/moved-ids.json', { signal: AbortSignal.timeout(8000) });
    if (r.status !== 200) return;
    moved = await r.json();
  } catch (e) { console.warn('moved ids unavailable', e && e.message); return; }
  const to = {}; for (const [a, b] of Object.entries(moved)) to[fsId(a)] = b;
  const votes = await db.collection('votes').select('locId').get();
  for (const d of votes.docs) {
    const next = to[fsId(d.get('locId'))];
    if (!next) continue;
    await db.runTransaction(async (tx) => {
      const old = await tx.get(d.ref); if (!old.exists) return;
      const v = old.data(), ref = db.doc('votes/' + fsId(next) + '_' + v.clientId), there = await tx.get(ref);
      if (!there.exists || (there.get('lastUpdated') || 0) < (v.lastUpdated || 0)) tx.set(ref, { ...v, locId: next });
      tx.delete(d.ref);
    });
    console.log('moved a rating', d.get('locId'), '->', next);
  }
}

/* ---------------------------------------------------------------------------
 *  deleteMyAccount — everything tied to the caller, then the account itself.
 *
 *  Proof is a sign-in within the last five minutes (the app asks for the password, or Google, right
 *  before calling), so a phone left unlocked isn't enough, and neither is knowing a public username.
 *  The account goes LAST: if a step fails the person is still signed in and can press it again, and every
 *  step is safe to repeat. Totals, leaderboard, recent list and tips follow through their triggers.
 *
 *  Kept: payment records, with their link to the account cut. They hold a scrambled email and an amount.
 * ------------------------------------------------------------------------- */
const FRESH_SIGN_IN_S = 5 * 60;
exports.deleteMyAccount = onCall({cors: true, timeoutSeconds: 120, memory: '512MiB'}, async (req) => {
  const uid = req.auth && req.auth.uid;
  if (!uid || req.auth.token.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!(Date.now() / 1000 - (req.auth.token.auth_time || 0) < FRESH_SIGN_IN_S)) throw new HttpsError('failed-precondition', 'Confirm your password first.');
  if (!req.data || req.data.confirm !== 'DELETE') throw new HttpsError('invalid-argument', 'Not confirmed.');

  const gone = async (q) => {            // in pages, so a prolific account can't hit the batch limit
    for (;;) {
      const s = await q.limit(300).get(); if (s.empty) return;
      const b = db.batch(); s.docs.forEach((d) => b.delete(d.ref)); await b.commit();
      if (s.size < 300) return;
    }
  };
  const owner = await db.doc('usernameOwners/' + uid).get();
  const name = (owner.exists && owner.get('name')) || String(await usernameForUid(uid) || '').toLowerCase();

  // Visits: each rating, and the activity entry made with it. sourceId is <place>_<uid>.
  const votes = await db.collection('votes').where('clientId', '==', uid).select().get();
  for (const v of votes.docs) await gone(db.collection('activity').where('sourceId', '==', v.id));
  // Tips carry the uid; the activity entry beside each one does not, only place, text and name.
  const tips = (await db.collectionGroup('entries').select('uid', 'text').get()).docs.filter((d) => d.get('uid') === uid && d.ref.path.startsWith('tips/'));
  for (const t of tips) {
    const acts = await db.collection('activity').where('locId', 'in', [t.ref.parent.parent.id, t.ref.parent.parent.id.replace(/__/g, '/')]).get();
    await Promise.all(acts.docs.filter((a) => a.get('type') === 'tip' && a.get('text') === t.get('text')).map((a) => a.ref.delete()));
    await t.ref.delete();
  }
  if (name) {                            // entries left by ratings that were withdrawn since
    const acts = await db.collection('activity').select('username').get();
    await Promise.all(acts.docs.filter((a) => String(a.get('username') || '').toLowerCase() === name).map((a) => a.ref.delete()));
  }
  await gone(db.collection('votes').where('clientId', '==', uid));
  await gone(db.collection('outOfOrder').where('reporterId', '==', uid));
  await gone(db.collection('reports').where('reporterId', '==', uid));
  await gone(db.collection('reportHistory').where('reporterId', '==', uid));
  await gone(db.collection('missingReports').where('uid', '==', uid));
  await gone(db.collection('partnerClaims').where('uid', '==', uid));
  const hours = (await db.collectionGroup('submissions').select('uid').get()).docs.filter((d) => d.get('uid') === uid || d.id === uid);
  await Promise.all(hours.map((d) => d.ref.delete()));
  for (const h of (await db.collection('hourCredits').where('uids', 'array-contains', uid).get()).docs) await h.ref.update({uids: FieldValue.arrayRemove(uid)});

  for (const s of (await db.collection('kofiSupporters').where('claimedUid', '==', uid).get()).docs) await s.ref.update({claimedUid: FieldValue.delete(), claimedAt: FieldValue.delete()});
  if (name) {
    await db.runTransaction(async (tx) => {
      const ref = db.doc('public/supporters'), s = await tx.get(ref);
      if (s.exists && s.get('names') && name in s.get('names')) tx.update(ref, new FieldPath('names', name), FieldValue.delete(), new FieldPath('since', name), FieldValue.delete());
    });
  }
  await updateRaterStats(uid);           // no votes left: comes off the leaderboard
  await Promise.all(['users', 'settings', 'achievements', 'recovery', 'reporters'].map((c) => db.doc(c + '/' + uid).delete()));
  await db.recursiveDelete(db.doc('userStats/' + uid));
  await Promise.all(['verify-u-', 'reset-u-'].map((k) => db.doc('mailLimits/' + k + uid).delete()));
  if (owner.exists) { await db.doc('usernames/' + owner.get('name')).delete(); await owner.ref.delete(); }
  await getAuth().deleteUser(uid).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
  console.log('account deleted by its owner');
  return {ok: true};
});

/* Is the site up? Every 10 minutes; mails Dave when something stops working (watch.js). */
/* Google refuses a whole deploy when any function in the code runs on a schedule and Cloud Scheduler is
 * off, even if that function isn't the one being deployed. So the deploy workflow leaves a `no-schedule`
 * file beside this one unless a scheduled function was asked for, and then they aren't offered at all. */
const scheduled = !require('fs').existsSync(__dirname + '/no-schedule');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const ALERT_TO = 'dave@bathroomreport.app';
if (scheduled) exports.watchSite = onSchedule({schedule: 'every 10 minutes', timeZone: 'America/New_York', secrets: [RESEND_API_KEY],
  maxInstances: 1, timeoutSeconds: 180, memory: '256MiB'}, async () => {
  await require('./watch').watch({db, fetch, mail: (subject, html) => sendMail(RESEND_API_KEY.value(), ALERT_TO, subject, html)});
});

/* Rebuild the public summaries every night, so a trigger that never finished can't leave the map or
 * the leaderboard wrong for longer than a day. */
if (scheduled) exports.repairNightly = onSchedule({schedule: '20 4 * * *', timeZone: 'America/New_York', maxInstances: 1, timeoutSeconds: 540, memory: '512MiB', retryCount: 2}, async () => {
  console.log('nightly repair', JSON.stringify(await repairAll()));
});
