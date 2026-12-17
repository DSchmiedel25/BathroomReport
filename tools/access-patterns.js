#!/usr/bin/env node
'use strict';
/* access-patterns.js — look for patterns in the restroom answers, by chain and by state.
 *
 * Reads the answers people give on the place card ("How do you get in?", the room layout and
 * "Open to") from the `votes` collection, plus admins' in-person access checks
 * (amenityOverrides.access), and writes access-patterns.json: aggregate counts only, no user
 * identifiers. analytics.html shows it.
 *
 * Each place gets ONE answer per question: an admin check if there is one, otherwise the most
 * common answer there (a tie gives none). A chain or state shows a PATTERN for a question when at
 * least MIN_PLACES places have an answer and at least PATTERN_SHARE of them agree.
 *
 * A pattern is a lead to check, never data: nothing here changes what the app says about any
 * place. Unknown stays unknown until someone answers for that place.
 *
 *   node tools/access-patterns.js   (needs serviceAccountKey.json; runs in the nightly bake)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'access-patterns.json');
const MIN_PLACES = 5, PATTERN_SHARE = 0.8;
const QUESTIONS = {
  access:       ['open', 'customers', 'key', 'code'],
  restroomType: ['single', 'multiPrivate', 'multiple'],
  genderSplit:  ['single', 'multiple'],
};

/* id -> { chain, state } from the app's registry (dataVar -> chain name) and the data files. */
function loadPlaces(){
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const chainOf = {};
  for(const m of app.matchAll(/name:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')[^}\n]*?dataVar:\s*'(\w+)'/g)){
    chainOf[m[2]] = JSON.parse(m[1][0] === '"' ? m[1] : '"' + m[1].slice(1, -1).replace(/"/g, '\\"') + '"');
  }
  const places = {};
  for(const f of fs.readdirSync(ROOT).filter(f => /-locations\.js$/.test(f))){
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if(/^\s*#!/.test(src)) continue;
    const ctx = { window: {} }; vm.createContext(ctx);
    try{ vm.runInContext(src, ctx); }catch(e){ continue; }
    for(const [v, arr] of Object.entries(ctx.window)){
      if(!Array.isArray(arr)) continue;
      const chain = chainOf[v] || v.replace(/Locations$/, '');
      for(const l of arr){
        if(!l || !l.id) continue;
        const st = l.state || ((String(l.addr || '').match(/,\s*([A-Z]{2})\b[^,]*$/) || [])[1]) || '';
        places[String(l.id).replace(/\//g, '__')] = { chain, state: st };
      }
    }
  }
  return places;
}

/* votes: [{ locId, amenities }]; checks: { id: state }; places: from loadPlaces. */
function aggregate(votes, checks, places){
  const tally = {};   // id -> q -> value -> n
  for(const v of votes){
    const id = String(v.locId || '').replace(/\//g, '__');
    if(!id) continue;
    const am = v.amenities || {};
    for(const [q, vals] of Object.entries(QUESTIONS)){
      if(!vals.includes(am[q])) continue;
      ((tally[id] = tally[id] || {})[q] = tally[id][q] || {})[am[q]] = ((tally[id][q] || {})[am[q]] || 0) + 1;
    }
  }
  const answerOf = (id, q) => {
    if(q === 'access' && checks[id] && QUESTIONS.access.includes(checks[id])) return checks[id];
    const t = (tally[id] || {})[q]; if(!t) return null;
    const best = Object.entries(t).sort((a, b) => b[1] - a[1]);
    return (best.length > 1 && best[0][1] === best[1][1]) ? null : best[0][0];
  };
  const ids = new Set([...Object.keys(tally), ...Object.keys(checks)]);
  const groups = { chain: {}, state: {} };
  let answers = 0;
  for(const v of votes) for(const q of Object.keys(QUESTIONS)) if(QUESTIONS[q].includes((v.amenities || {})[q])) answers++;
  for(const id of ids){
    const p = places[id] || { chain: 'Unknown place', state: '' };
    for(const [kind, key] of [['chain', p.chain], ['state', p.state || '—']]){
      const g = groups[kind][key] = groups[kind][key] || { name: key, places: 0, checked: 0, q: {} };
      g.places++;
      if(checks[id]) g.checked++;
      for(const q of Object.keys(QUESTIONS)){
        const a = answerOf(id, q); if(!a) continue;
        (g.q[q] = g.q[q] || {})[a] = (g.q[q][a] || 0) + 1;
      }
    }
  }
  const finish = (g) => {
    const out = { name: g.name, places: g.places, checked: g.checked, questions: {} };
    for(const [q, counts] of Object.entries(g.q)){
      const total = Object.values(counts).reduce((s, n) => s + n, 0);
      const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      out.questions[q] = { counts, total, pattern: (total >= MIN_PLACES && n / total >= PATTERN_SHARE) ? top : null };
    }
    return out;
  };
  const list = (o) => Object.values(o).map(finish).sort((a, b) => b.places - a.places || a.name.localeCompare(b.name));
  return {
    rules: { minPlaces: MIN_PLACES, share: PATTERN_SHARE },
    totals: { answers, places: ids.size, adminChecked: Object.keys(checks).length },
    byChain: list(groups.chain), byState: list(groups.state),
  };
}

async function main(){
  const KEY_FILE = path.join(ROOT, 'serviceAccountKey.json');
  if(!fs.existsSync(KEY_FILE)){ console.error('serviceAccountKey.json not found'); process.exit(1); }
  const admin = require('firebase-admin');
  admin.initializeApp({ credential: admin.cert(require(KEY_FILE)) });
  const db = require('firebase-admin/firestore').getFirestore();
  const votes = [];
  (await db.collection('votes').get()).forEach(d => { const v = d.data() || {}; votes.push({ locId: v.locId, amenities: v.amenities || {} }); });
  const checks = {};
  (await db.collection('amenityOverrides').where('access', 'in', QUESTIONS.access).get())
    .forEach(d => { checks[d.id] = (d.data() || {}).access; });
  const agg = aggregate(votes, checks, loadPlaces());
  // Rewritten only when the answers changed, so a quiet night commits nothing (generatedAt alone
  // would otherwise make the bake commit, and bump the app cache, every night).
  let prev = null; try{ prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); }catch(e){}
  if(prev){ const { generatedAt, ...rest } = prev; if(JSON.stringify(rest) === JSON.stringify(agg)){ console.log('access-patterns.json unchanged.'); return; } }
  const out = { generatedAt: new Date().toISOString(), ...agg };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`access-patterns.json: ${out.totals.answers} answers at ${out.totals.places} places, ${out.totals.adminChecked} admin checks.`);
}
if(require.main === module) main().catch(e => { console.error('access-patterns failed:', e.message || e); process.exit(1); });
module.exports = { aggregate, loadPlaces, QUESTIONS };
