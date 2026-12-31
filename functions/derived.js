/* derived.js — public summaries built from votes, shared by the Cloud Functions (index.js) and
 * the one-off rebuild tool (tools/rebuild-derived.js), so both always build them the same way.
 *
 * 1. public/pins — one document listing every place that has a rating or a community answer:
 *      l: { <fsId>: { r: 4.2, c: 7, t: lastRatedAt, f: { access: ['open', 2], ... } } }
 *    The map reads it ONCE per visit to draw score dots on pins and to power the feature filters
 *    (Walk right in, Wheelchair, Changing table). Without it the map knows a place's rating only
 *    after its card has been opened, which is too late to filter on.
 *    Only places with something to say are listed, so it grows with ratings, not with the map.
 *    Firestore documents cap at 1 MiB; at ~60 bytes an entry that is room for well over ten
 *    thousand rated places. Past that, shard by the first character of the id.
 *
 * 2. leaderboard/top + userStats/{uid} — rating counts per person, all time and this month.
 *    Counted from the votes themselves, so the numbers cannot drift from what is stored.
 *    Only usernames are published, never uids (usernames are public on ratings already). */

const PIN_KEYS = ['access', 'accessible', 'changing', 'hasRestroom'];
const BOARD_SIZE = 25;

function fsId(id) {
  return String(id == null ? '' : id).replace(/\//g, '__');
}

/* The leading answer for one question and how many gave it, or null when nobody answered or
 * the top answers are tied. The app decides what count is enough for each use (a filter takes
 * the leading answer; a "confirmed" badge still needs three). */
function leadingState(cell) {
  let best = null, bestN = 0, tied = false;
  for (const [k, n] of Object.entries(cell || {})) {
    if (typeof n !== 'number' || n <= 0) continue;
    if (n > bestN) { best = k; bestN = n; tied = false; }
    else if (n === bestN) tied = true;
  }
  return (!tied && best) ? [best, bestN] : null;
}

/* One place's entry from its aggregate (or from reduceVotes' totals — same field names). */
function pinEntry(t) {
  if (!t) return null;
  const e = {};
  const count = Number(t.bathroomCount) || 0;
  if (count > 0) {
    e.r = Math.round((Number(t.bathroomSum) || 0) / count * 10) / 10;
    e.c = count;
    if (t.lastRatedAt) e.t = t.lastRatedAt;
    /* The latest ratings (up to 10) as [stars, day number] pairs, so the Clean Restroom seal —
     * "at least 3 ratings in the last 90 days, averaging 4.0 or more" — can be worked out by
     * whoever reads this, at the moment they read it, instead of going stale here. */
    const h = (Array.isArray(t.bathroomRecent) ? t.bathroomRecent : [])
      .filter(x => x && typeof x.v === 'number' && typeof x.t === 'number')
      .map(x => [x.v, Math.floor(x.t / 864e5)]);
    if (h.length) e.h = h;
  }
  const f = {};
  for (const k of PIN_KEYS) {
    const ls = leadingState(t.amen && t.amen[k]);
    if (ls) f[k] = ls;
  }
  if (Object.keys(f).length) e.f = f;
  return Object.keys(e).length ? e : null;
}

/* Anything published says which DAY, never what time: a name, a place and a time together are a
 * record of where someone was. The start of that day in New York, in ms. */
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function nyParts(ms) { const o = {}; for (const p of NY.formatToParts(new Date(ms))) o[p.type] = p.value; return o; }
function dayKey(ms) { const p = nyParts(ms); return `${p.year}-${p.month}-${p.day}`; }
function dayStart(ms) {
  const key = dayKey(ms), p = nyParts(ms);
  let t = ms - ((+p.hour) * 3600 + (+p.minute) * 60 + (+p.second)) * 1000 - (((ms % 1000) + 1000) % 1000);
  // A clock change earlier that day leaves this an hour off either way.
  if (dayKey(t) !== key) t += 3600e3;
  else if (dayKey(t - 3600e3) === key) t -= 3600e3;
  return t;
}
function dayEnd(ms) { return dayStart(dayStart(ms) + 30 * 3600e3); }

/* Out-of-order reports still standing at one place: one time per person. Same rule as
 * resolveOooReports in app.js used to apply to the raw reports; it runs here now so the app never
 * needs to see who reported. Your own clear withdraws your report; someone else's takes as many
 * different people as there are reports standing; an admin's clear ends them all. */
const OOO_MS = 24 * 3600e3;
function standingOoo(rows, now) {
  const ok = (r) => r && typeof r.ts === 'number' && r.ts <= now + 60000;
  const reports = new Map(), clears = new Map(); let adminClear = 0;
  for (const r of rows) if (ok(r) && r.cleared && r.adminClear === true && r.ts > adminClear) adminClear = r.ts;
  for (const r of rows) {
    if (!ok(r) || (!r.cleared && r.ts <= adminClear)) continue;
    const who = r.reporterId || '(anon)', m = r.cleared ? clears : reports;
    if (!m.has(who) || r.ts > m.get(who)) m.set(who, r.ts);
  }
  const mine = (who, ts) => clears.has(who) && clears.get(who) >= ts;
  const outstanding = [...reports].filter(([w, t]) => !mine(w, t)).length;
  const live = [];
  for (const [who, ts] of reports) {
    if (mine(who, ts) || now - ts >= OOO_MS) continue;
    if ([...clears].filter(([k, t]) => k !== who && t >= ts).length >= outstanding) continue;
    live.push(Math.floor(ts / 6e5) * 6e5);          // to ten minutes: enough for "3 hours ago"
  }
  return live.sort((a, b) => b - a);
}

/* The newest ratings for the header line: place, name, day. No ids, no times. */
const RECENT_ITEMS = 10;
function recentItems(rows) {
  const out = [], seen = new Set();
  for (const a of rows) {
    if (!a || a.type !== 'rating' || a.deleted === true || typeof a.locId !== 'string' || typeof a.ts !== 'number' || seen.has(a.locId)) continue;
    seen.add(a.locId);
    out.push({ l: a.locId, d: dayStart(a.ts), ...(a.username ? { n: String(a.username).slice(0, 40) } : {}) });
    if (out.length === RECENT_ITEMS) break;
  }
  return out;
}

/* The place's public tips, oldest first, newest eight. Text only. */
function tipList(rows) {
  return rows.filter(r => r && typeof r.text === 'string' && r.text).sort((a, b) => (a.ts || 0) - (b.ts || 0)).slice(-8).map(r => r.text);
}

function monthKey(ms) {
  // New York time, so a month turns over at local midnight for the app's home region rather
  // than at 7pm on the last day.
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' })
    .formatToParts(d);
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  return `${y}-${m}`;
}

/* Count one person's ratings from their vote documents. */
function countRatings(voteDocs, nowMs) {
  const mk = monthKey(nowMs);
  let count = 0, monthCount = 0, voteName = null;
  for (const v of voteDocs) {
    if (!v) continue;
    const b = v.bathroom;
    if (!(typeof b === 'number' && Number.isInteger(b) && b >= 1 && b <= 5)) continue;
    count++;
    const at = typeof v.ratedAt === 'number' ? v.ratedAt : (typeof v.lastUpdated === 'number' ? v.lastUpdated : 0);
    if (at && monthKey(at) === mk) monthCount++;
    if (typeof v.username === 'string' && v.username) voteName = v.username.slice(0, 40);
  }
  return { count, monthCount, month: mk, voteName };
}

/* Insert/replace/remove one person in a ranked list. Ties: whoever is already ahead stays
 * ahead (stable sort), which rewards getting there first. */
function placeInList(list, name, count) {
  const key = String(name).toLowerCase();
  const out = (Array.isArray(list) ? list : []).filter(e => e && String(e.n).toLowerCase() !== key);
  if (count > 0) out.push({ n: name, c: count });
  out.sort((a, b) => b.c - a.c);
  return out.slice(0, BOARD_SIZE);
}

/* Rebuild public/pins and the leaderboard from scratch (admin callable and Cloud Shell tool). */
async function rebuildAll(dbh, opts = {}) {
  const now = Date.now();
  // With recompute given, every place's totals first, from the votes themselves: a place that has votes
  // or has a total. This is what repairs one whose trigger never finished.
  if (opts.recompute) {
    const ids = new Set();
    (await dbh.collection('votes').select('locId').get()).forEach(d => { const l = d.get('locId'); if (l) ids.add(fsId(l)); });
    (await dbh.collection('aggregates').select().get()).forEach(d => ids.add(d.id));
    const list = [...ids];
    for (let i = 0; i < list.length; i += 10) await Promise.all(list.slice(i, i + 10).map(opts.recompute));
  }
  // Map summary from the aggregates (already exact — the trigger recomputes them from votes).
  const aggs = await dbh.collection('aggregates').get();
  const l = {};
  aggs.forEach(d => { const e = module.exports.pinEntry(d.data()); if (e && (!opts.known || opts.known(d.id))) l[d.id] = e; });
  await dbh.doc('public/pins').set({ l, updatedAt: dayStart(now), rebuiltAt: now });
  // Leaderboard from every vote.
  const votes = await dbh.collection('votes').select('clientId', 'bathroom', 'ratedAt', 'lastUpdated', 'username').get();
  const byUid = {};
  votes.forEach(d => { const v = d.data(); if (v && v.clientId) (byUid[v.clientId] = byUid[v.clientId] || []).push(v); });
  let all = [], month = [], people = 0;
  const mk = monthKey(now);
  const writes = [];
  for (const [uid, list] of Object.entries(byUid)) {
    const st = countRatings(list, now);
    if (!st.count) continue;
    let name = null;
    try { const u = await dbh.doc('users/' + uid).get(); if (u.exists && u.get('username')) name = String(u.get('username')).slice(0, 40); } catch (e) {}
    name = name || st.voteName;
    if (!name) continue;
    people++;
    all = placeInList(all, name, st.count);
    month = placeInList(month, name, st.monthCount);
    writes.push(dbh.doc('userStats/' + uid).set({ username: name, count: st.count, month: st.month, monthCount: st.monthCount, updatedAt: now }));
  }
  await Promise.all(writes);
  await dbh.doc('leaderboard/top').set({ all, month: { key: mk, list: month }, updatedAt: dayStart(now), rebuiltAt: now });
  if (opts.community) await opts.community();
  return { places: Object.keys(l).length, people };
}

/* The seal rule, in one place for the server side (the app and generate-static-pages.js carry
 * the same few lines). */
const SEAL_MIN = 3, SEAL_AVG = 4.0, SEAL_DAYS = 90;
function hasSeal(entry, nowMs) {
  if (!entry || !Array.isArray(entry.h)) return false;
  const today = Math.floor(nowMs / 864e5);
  const recent = entry.h.filter(x => today - x[1] <= SEAL_DAYS);
  if (recent.length < SEAL_MIN) return false;
  return recent.reduce((a, x) => a + x[0], 0) / recent.length >= SEAL_AVG;
}

module.exports = { dayKey, dayStart, dayEnd, standingOoo, recentItems, tipList, SEAL_MIN, SEAL_AVG, SEAL_DAYS, hasSeal, PIN_KEYS, BOARD_SIZE, fsId, leadingState, pinEntry, monthKey, countRatings, placeInList, rebuildAll };

