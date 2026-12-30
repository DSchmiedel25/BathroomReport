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
    out[t + 'Recent'] = out[t + 'Recent'].slice(0, RECENT_MAX);
  }
  return out;
}

exports.recomputeBathroomAggregate = onWrite('votes/{voteId}', async (event) => {
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after  = event.data.after.exists  ? event.data.after.data()  : null;
  const locId  = (after && after.locId) || (before && before.locId);
  if (!locId) return;

  const ref = db.doc(`aggregates/${fsId(locId)}`);
  let pinTotals = null, pinChanged = false;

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
    const votesSnap = await tx.get(db.collection('votes').where('locId', '==', locId));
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
    if (changed || !curSnap.exists) patch.lastUpdated = Date.now();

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
    pinTotals = totals; pinChanged = changed || !curSnap.exists;
    const next = { ...cur, ...patch, amen: totals.amen || {} };
    /* A full set cannot carry a delete sentinel — an absent value simply must not be present. */
    if (!next.lastRatedAt) delete next.lastRatedAt;
    if (!next.lastRatedBy) delete next.lastRatedBy;
    tx.set(ref, next);
  });

  /* The map summary (public/pins) and the leaderboard. Both outside the transaction and both
   * non-fatal: they are derived views, and the aggregate above is the record that matters.
   * A failure here is repaired by the next vote at that place, or by tools/rebuild-derived.js. */
  if (pinTotals && pinChanged) {
    try {
      const entry = derived.pinEntry(pinTotals);
      /* update() at this place's own path, so its entry is REPLACED. A merge walks into the entry and
       * keeps whatever the new one lacks: a withdrawn rating left its stars on the map for as long as
       * anyone's answer about the door kept the entry alive. (Same trap as amen, above.) */
      const pins = db.doc('public/pins'), at = new FieldPath('l', fsId(locId));
      try {
        await pins.update(at, entry || FieldValue.delete(), 'updatedAt', Date.now());
      } catch (e) {
        if (e.code !== 5) throw e;                         // 5: no summary yet, so make one
        if (entry) await pins.set({ l: { [fsId(locId)]: entry }, updatedAt: Date.now() }, { merge: true });
      }
    } catch (e) {
      console.warn('pins summary update failed (non-fatal)', locId, e && e.message);
    }
  }
  /* Only a change to the overall rating moves a count. Answering an amenity question writes a
   * vote too, and recounting someone's ratings for that would be wasted reads. */
  const bBefore = before ? (before.bathroom || 0) : 0;
  const bAfter  = after  ? (after.bathroom  || 0) : 0;
  const rater = (after && after.clientId) || (before && before.clientId);
  if (rater && ((bBefore > 0) !== (bAfter > 0))) {
    try { await updateRaterStats(rater); }
    catch (e) { console.warn('leaderboard update failed (non-fatal)', rater, e && e.message); }
  }

  /* When a vote is DELETED, remove the activity entries it backed.
   *
   * The recap used to verify each activity entry by reading the vote behind it, which meant the
   * client had to be able to read OTHER people's votes — and a vote document carries the raw uid,
   * the location and the timestamp, so a public `votes` collection let anyone reconstruct where a
   * named person had been. Closing that read is only safe if something else keeps the activity
   * log honest, so the cleanup moves here where it belongs: the server owns derived state.
   *
   * Best-effort and deliberately non-fatal. A stale activity entry is cosmetic; failing the
   * aggregate write over one would not be. */
  if (!event.data.after.exists) {
    try {
      const stale = await db.collection('activity')
        .where('sourceId', '==', event.params.voteId).get();
      await Promise.all(stale.docs.map((d) => d.ref.delete()));
      if (stale.size) console.log(`removed ${stale.size} activity entr(ies) for deleted vote ${event.params.voteId}`);
    } catch (e) {
      console.warn('activity cleanup failed (non-fatal)', event.params.voteId, e && e.message);
    }
  }
});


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
  } catch(e){ /* ignore */ }
  try {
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
  } catch(e){ /* ignore */ }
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
  try { const d = await db.doc('admins/' + uid).get(); return d.exists && d.data().enabled === true; }
  catch(e){ return false; }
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
    Promise.all(uids.map((u) => isAdminUid(u).catch(() => false))),
    Promise.all(uids.map((u) => eligible(u).catch(() => false))),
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
  const now = Date.now();
  const keep = prev.verified === true && prev.email;
  await ref.set({
    pendingEmail: email,
    // With no confirmed address to protect, show the new one as the address, not yet confirmed.
    ...(keep ? {} : {email, verified: false}),
    tokenHash: hashToken(token),
    tokenExpires: now + VERIFY_TTL_MS,
    lastSentAt: now,
    updatedAt: now,
  }, {merge: true});

  // No name in the mail: whoever types the address chose that name, and this may reach a stranger.
  const link = `${SITE}/verify.html?uid=${encodeURIComponent(uid)}&t=${token}`;
  await sendMail(RESEND_API_KEY.value(), email, 'Confirm your Bathroom Report recovery email', `
    <p>Hi,</p>
    <p>Confirm this address so you can recover your Bathroom Report account if you ever forget your password.</p>
    <p><a href="${link}">Confirm my email</a></p>
    <p>This link expires in 24 hours. If you didn't ask for this, ignore it — nothing changes until the link is used.</p>
  `);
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
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That link is no longer valid.');
  const d = snap.data() || {};

  // timingSafeEqual over the hashes, so a wrong token cannot be narrowed by how long the
  // comparison takes. Both sides are fixed-length hex, so the lengths always match.
  const expected = Buffer.from(String(d.tokenHash || ''), 'utf8');
  const got = Buffer.from(hashToken(token), 'utf8');
  const match = expected.length === got.length && crypto.timingSafeEqual(expected, got);
  if (!match || !d.tokenExpires || d.tokenExpires < Date.now()) {
    throw new HttpsError('permission-denied', 'That link has expired or already been used.');
  }

  // Token cleared on use: single-use, so an old mail in an inbox is inert.
  const email = d.pendingEmail || d.email;       // no pendingEmail: a link sent before Dec 29 2026
  const old = d.verified === true && d.email && d.email !== email ? d.email : null;
  await ref.set({
    email,
    pendingEmail: FieldValue.delete(),
    verified: true,
    verifiedAt: Date.now(),
    tokenHash: FieldValue.delete(),
    tokenExpires: FieldValue.delete(),
  }, {merge: true});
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
    await ref.delete().catch(() => {});   // already absent is the desired end state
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
  const after = event.data.after.exists ? event.data.after.data() : null;

  let winners = [];
  if (after && after.verified === true && after.value !== undefined && after.value !== null) {
    /* Re-read the submissions rather than trusting a list passed along: this trigger can fire
     * long after the status was computed, and the submissions are the source of truth. */
    const target = JSON.stringify(after.value);
    const subs = await db.collection('hourReports/' + storeId + '/submissions').get();
    const seen = new Set();
    for (const doc of subs.docs) {
      const s = doc.data();
      const canon = canonicalize(s.value, s.kind);
      if (!canon || !s.uid) continue;
      if (JSON.stringify(canon.value) !== target) continue;
      if (seen.has(s.uid)) continue;
      seen.add(s.uid);
      winners.push(s.uid);
    }
  }

  const ledgerRef = db.doc('hourCredits/' + storeId);
  const ledger = await ledgerRef.get();
  const previous = (ledger.exists && Array.isArray(ledger.data().uids)) ? ledger.data().uids : [];

  const nowSet = new Set(winners);
  const wasSet = new Set(previous);
  const creditId = CREDIT_TYPES.HOURS + '_' + storeId;

  /* Diffed rather than rewritten so an unchanged verification does no writes at all. A store
   * whose hours are re-confirmed weekly would otherwise churn every contributor's credit. */
  const toGrant = winners.filter((u) => !wasSet.has(u));
  const toRevoke = previous.filter((u) => !nowSet.has(u));
  if (!toGrant.length && !toRevoke.length) return;

  await Promise.all([
    ...toGrant.map((u) => setCredit(u, creditId, true, { type: CREDIT_TYPES.HOURS, storeId })),
    ...toRevoke.map((u) => setCredit(u, creditId, false)),
  ]);
  await ledgerRef.set({ uids: winners, updatedAt: Date.now() }, { merge: true });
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
  const snap = await supRef.get();
  const cur = snap.exists ? snap.data() : {};
  const patch = {until: Math.max(until, cur.until || 0), tier: d.tier_name || cur.tier || null, lastPaidAt: paidAt,
    firstPaidAt: cur.firstPaidAt || paidAt};

  if (cur.claimedUid) {
    await supRef.set(patch, {merge: true});
    const name = await usernameForUid(cur.claimedUid);
    if (name) await setPublicSupporter(name, patch.until, patch.firstPaidAt);
    return;
  }

  // Not linked to an app account yet: (re)send the one-tap link, at most once a week.
  const lastMail = cur.claimMailedAt || 0;
  if (Date.now() - lastMail > 7 * 24 * 60 * 60 * 1000) {
    const token = crypto.randomBytes(24).toString('base64url');
    patch.claimHash = hashToken(token);
    patch.claimExpires = Date.now() + CLAIM_TTL_MS;
    await supRef.set(patch, {merge: true});
    const name = escapeHtml(String(d.from_name || 'there').slice(0, 60));
    const link = `${SITE}/?supporter=${encodeURIComponent(token)}`;
    await sendMail(RESEND_API_KEY.value(), email, 'Thanks for keeping Bathroom Report free',
      `<p>Hi ${name},</p>
         <p>Thank you for becoming a monthly supporter. It goes straight into checking addresses and keeping the map right.</p>
         <p>Want the supporter badge next to your name in the app? Open this link on the phone you use Bathroom Report on, signed in to your account:</p>
         <p><a href="${link}">${link}</a></p>
         <p>The link works for 30 days. The badge stays as long as your membership does.</p>
         <p>— Dave, Bathroom Report</p>`);
    // Only now: written before the send, a mail that failed was not tried again until next month.
    await supRef.set({claimMailedAt: Date.now()}, {merge: true});
  } else {
    await supRef.set(patch, {merge: true});
  }
}

exports.claimSupporter = onCall({cors: true}, async (req) => {
  const uid = req.auth && req.auth.uid;
  if (!uid || req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'Sign in first');
  }
  const token = req.data && typeof req.data.token === 'string' ? req.data.token : '';
  if (!token || token.length > 100) throw new HttpsError('invalid-argument', 'Bad link');
  const q = await db.collection('kofiSupporters').where('claimHash', '==', hashToken(token)).limit(1).get();
  if (q.empty) throw new HttpsError('not-found', 'This link has already been used or is not valid');
  const ref = q.docs[0].ref;
  const sup = q.docs[0].data();
  if (!(sup.claimExpires > Date.now())) throw new HttpsError('deadline-exceeded', 'This link has expired');
  await ref.set({claimedUid: uid, claimedAt: Date.now()}, {merge: true});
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
  const snap = await db.collection('votes').where('clientId', '==', uid)
    .select('bathroom', 'ratedAt', 'lastUpdated', 'username').get();
  const stats = derived.countRatings(snap.docs.map(d => d.data()), Date.now());
  let name = null;
  try { const u = await db.doc('users/' + uid).get(); if (u.exists && u.get('username')) name = String(u.get('username')).slice(0, 40); }
  catch (e) { /* fall back below */ }
  name = name || stats.voteName;
  if (!name) return;   // nothing public to show
  const statsRef = db.doc('userStats/' + uid);
  const boardRef = db.doc('leaderboard/top');
  await db.runTransaction(async (tx) => {
    const [prevSnap, boardSnap] = await Promise.all([tx.get(statsRef), tx.get(boardRef)]);
    const prevName = prevSnap.exists ? prevSnap.get('username') : null;
    const board = boardSnap.exists ? (boardSnap.data() || {}) : {};
    let all = board.all || [];
    let month = (board.month && board.month.key === stats.month) ? (board.month.list || []) : [];
    if (prevName && String(prevName).toLowerCase() !== name.toLowerCase()) {
      all = derived.placeInList(all, prevName, 0);
      month = derived.placeInList(month, prevName, 0);
    }
    all = derived.placeInList(all, name, stats.count);
    month = derived.placeInList(month, name, stats.monthCount);
    tx.set(statsRef, { username: name, count: stats.count, month: stats.month, monthCount: stats.monthCount, updatedAt: Date.now() });
    tx.set(boardRef, { all, month: { key: stats.month, list: month }, updatedAt: Date.now() });
  });
}

/* Admin-only: rebuild public/pins and the leaderboard from scratch. For the first run after
 * this ships (everything rated before it is missing from both) and as a repair button. The same
 * work can be done from Cloud Shell with tools/rebuild-derived.js. */
exports.rebuildDerived = onCall({ cors: true, timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  if (!req.auth || !(await isAdminUid(req.auth.uid))) throw new HttpsError('permission-denied', 'Admins only.');
  return await derived.rebuildAll(db);
});

/* Is the site up? Every 10 minutes; mails Dave when something stops working (watch.js). */
const {onSchedule} = require('firebase-functions/v2/scheduler');
const ALERT_TO = 'dave@bathroomreport.app';
exports.watchSite = onSchedule({schedule: 'every 10 minutes', timeZone: 'America/New_York', secrets: [RESEND_API_KEY],
  maxInstances: 1, timeoutSeconds: 180, memory: '256MiB'}, async () => {
  await require('./watch').watch({db, fetch, mail: (subject, html) => sendMail(RESEND_API_KEY.value(), ALERT_TO, subject, html)});
});
