#!/usr/bin/env node
/* sync-override-summary.js — rebuild public/overrides from the overrides collection.
 *
 * The app reads public/overrides (one document) instead of every override document. FlushPanel
 * updates the summary on each fix, but that write is best-effort, and the weekly prune deletes
 * overrides without touching it. This puts the summary back in exact step with the collection.
 * Runs in the nightly bake and after a prune.
 *
 *   node tools/sync-override-summary.js            rebuild and write
 *   node tools/sync-override-summary.js --dry-run  report only
 *
 * Needs serviceAccountKey.json at the repo root (the workflows restore it from a secret).
 */
const fs = require('fs');
const path = require('path');

const KEY_FILE = path.join(__dirname, '..', 'serviceAccountKey.json');
const DRY = process.argv.includes('--dry-run');
// Firestore's document limit is 1 MiB; stop well short so a growing backlog fails loudly here
// instead of the write being rejected.
const MAX_BYTES = 900 * 1024;

async function main(){
  if(!fs.existsSync(KEY_FILE)){ console.error('✗ serviceAccountKey.json not found'); process.exit(1); }
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  initializeApp({ credential: cert(require(KEY_FILE)) });
  const db = getFirestore();

  const snap = await db.collection('overrides').get();
  const l = {};
  snap.forEach(d => { l[d.id] = d.data(); });

  const before = await db.doc('public/overrides').get();
  const had = before.exists ? Object.keys((before.data() || {}).l || {}).length : 0;
  const bytes = Buffer.byteLength(JSON.stringify(l));
  console.log(`overrides: ${snap.size}  summary had: ${had}  size: ${(bytes / 1024).toFixed(1)} KiB`);

  if(bytes > MAX_BYTES){
    // Too big for one document. Remove the summary so the app falls back to reading the
    // collection, rather than leaving a stale one it would trust.
    console.error('✗ summary would exceed the safe size — removing it so the app reads the collection. Prune baked overrides (Prune overrides workflow).');
    if(!DRY && before.exists) await db.doc('public/overrides').delete();
    process.exit(1);
  }
  if(DRY){ console.log('dry run — nothing written'); return; }
  await db.doc('public/overrides').set({ l, updatedAt: Date.now() });
  console.log('✓ public/overrides rebuilt');
}

main().catch(e => { console.error('✗', e && (e.stack || e.message || e)); process.exit(1); });
