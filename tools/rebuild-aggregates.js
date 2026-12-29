#!/usr/bin/env node
/* rebuild-aggregates.js — recompute every aggregates/{locId} from the votes collection.
 *
 * WHY THIS EXISTS
 * The amenity tallies in aggregates/{locId}.amen only started being written when
 * recomputeBathroomAggregate learned to write them. Every amenity answer cast before that is
 * absent from the counters. The trigger now CLAMPS at zero, so a stale decrement can no longer
 * drive a count negative — but the counts are still an undercount until this runs once.
 *
 * Undercount is safe: an amenity simply takes longer to reach CONFIRM_THRESHOLD. Negative was
 * not safe, which is why the clamp shipped first and this is optional.
 *
 * Rating totals (bathroomSum / bathroomCount) have been maintained since day one, so they are
 * recomputed here too as a consistency check rather than a repair — if this changes them, the
 * trigger has been dropping writes and that is worth knowing.
 *
 * USAGE
 *   node tools/rebuild-aggregates.js            # report only, writes nothing
 *   node tools/rebuild-aggregates.js --write    # apply
 *
 * Needs serviceAccountKey.json in the repo root, same as the bake scripts. NEVER commit that.
 */
const admin = require('firebase-admin');
const path  = require('path');

const WRITE = process.argv.includes('--write');

/* Must match AMENITY_KEYS_BY_FIELD in functions/index.js and the rules. The two sets are
 * DISJOINT: reading a key from the wrong field would let one vote be counted twice, which is
 * exactly the double-count the split exists to prevent. */
const COUNTED_ANSWERS = new Set(['yes', 'no', 'single', 'multiple', 'multiPrivate', 'open', 'customers', 'key', 'code']);
const AMENITY_KEYS_BY_FIELD = {
  amenities:     new Set(['restroomType', 'genderSplit', 'access', 'accessible', 'changing', 'hasRestroom']),
  storeFeatures: new Set(['evCharging', 'airPump', 'shower', 'indoorSeating', 'wifi', 'grabAndGo', 'hotFood']),
};

// Same normalisation the app and functions use: '/' is a Firestore path separator.
const fsId = (id) => String(id == null ? '' : id).replace(/\//g, '__');

/* serviceAccountKey.json when it's there (laptop). Without it — e.g. in Google Cloud Shell from a
 * phone, already signed in as the project owner — fall back to the environment's default
 * credentials, so no key file has to be downloaded and moved around. */
const fs = require('fs');
const KEY = path.resolve('serviceAccountKey.json');
admin.initializeApp(fs.existsSync(KEY)
  ? { credential: admin.credential.cert(require(KEY)) }
  : { credential: admin.credential.applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT || 'stewarts-map' });
const db = admin.firestore();

(async () => {
  console.log(WRITE ? 'REBUILDING aggregates from votes...' : 'DRY RUN — reporting only, nothing will be written\n');

  const votes = await db.collection('votes').get();
  console.log(`read ${votes.size} vote document(s)`);

  const agg = {};   // locId -> { sum, count, amen: { key: {yes,no} }, lastRatedAt, lastRatedBy }
  let skipped = 0;
  votes.forEach((doc) => {
    const v = doc.data() || {};
    const locId = v.locId;
    if (!locId) { skipped++; return; }
    const a = (agg[locId] = agg[locId] || { sum: 0, count: 0, amen: {}, lastRatedAt: 0, lastRatedBy: null });

    if (typeof v.bathroom === 'number' && v.bathroom > 0) {
      a.sum += v.bathroom;
      a.count += 1;
      const t = typeof v.ratedAt === 'number' ? v.ratedAt : (typeof v.lastUpdated === 'number' ? v.lastUpdated : 0);
      if (t > a.lastRatedAt) {
        a.lastRatedAt = t;
        a.lastRatedBy = typeof v.username === 'string' && v.username ? v.username.slice(0, 40) : null;
      }
    }
    for (const field of ['amenities', 'storeFeatures']) {
      const m = v[field];
      if (!m || typeof m !== 'object') continue;
      for (const [key, val] of Object.entries(m)) {
        if (!AMENITY_KEYS_BY_FIELD[field].has(key)) continue;   // key must come from ITS OWN field
        const s = String(val);
        // Same answer set as COUNTED_ANSWERS in functions/index.js. This used to count only
        // yes/no, so a rebuild would have wiped every layout, "who can use it" and access answer.
        if (!COUNTED_ANSWERS.has(s)) continue;
        const cell = (a.amen[key] = a.amen[key] || { yes: 0, no: 0 });
        cell[s] = (cell[s] || 0) + 1;
      }
    }
  });
  if (skipped) console.log(`  ${skipped} vote(s) had no locId and were ignored`);
  console.log(`computed totals for ${Object.keys(agg).length} location(s)\n`);

  // Compare against what is stored, so a dry run tells you whether anything is actually wrong.
  let ratingDrift = 0, amenDrift = 0, negatives = 0, created = 0;
  const batchLimit = 400;
  let batch = db.batch(), inBatch = 0, written = 0;

  for (const [locId, a] of Object.entries(agg)) {
    const ref = db.doc(`aggregates/${fsId(locId)}`);
    const snap = await ref.get();
    const cur = snap.exists ? (snap.data() || {}) : {};
    if (!snap.exists) created++;

    if ((cur.bathroomSum || 0) !== a.sum || (cur.bathroomCount || 0) !== a.count) {
      ratingDrift++;
      console.log(`  rating drift ${locId}: stored ${cur.bathroomSum || 0}/${cur.bathroomCount || 0} -> computed ${a.sum}/${a.count}`);
    }
    const curAmen = (cur.amen && typeof cur.amen === 'object') ? cur.amen : {};
    for (const [k, cell] of Object.entries(a.amen)) {
      const c = curAmen[k] || {};
      if ((c.yes || 0) !== cell.yes || (c.no || 0) !== cell.no) amenDrift++;
    }
    for (const cell of Object.values(curAmen)) {
      if ((cell && cell.yes < 0) || (cell && cell.no < 0)) negatives++;
    }

    if (WRITE) {
      batch.set(ref, {
        schemaVersion: 2,
        bathroomSum: a.sum,
        bathroomCount: a.count,
        amen: a.amen,
        lastUpdated: Date.now(),
        ...(a.lastRatedAt ? { lastRatedAt: a.lastRatedAt } : {}),
        ...(a.lastRatedBy ? { lastRatedBy: a.lastRatedBy } : {}),
      }, { merge: true });
      if (++inBatch >= batchLimit) { await batch.commit(); written += inBatch; batch = db.batch(); inBatch = 0; }
    }
  }
  if (WRITE && inBatch) { await batch.commit(); written += inBatch; }

  console.log('');
  console.log(`  aggregates that do not exist yet : ${created}`);
  console.log(`  rating totals disagreeing        : ${ratingDrift}   (should be 0 — the trigger has always maintained these)`);
  console.log(`  amenity counters disagreeing     : ${amenDrift}   (expected > 0 before the first run)`);
  console.log(`  NEGATIVE counters found          : ${negatives}   (the trigger now clamps, so this only shows pre-existing damage)`);
  console.log('');
  console.log(WRITE ? `WROTE ${written} aggregate document(s).` : 'Dry run complete. Re-run with --write to apply.');
  process.exit(0);
})().catch((e) => { console.error('rebuild failed:', e); process.exit(1); });
