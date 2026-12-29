#!/usr/bin/env node
/* rebuild-derived.js — rebuild the map summary (public/pins) and the leaderboard from scratch.
 *
 * Needed once after v2.61.0 ships, because everything rated before then is missing from both;
 * after that the rating trigger keeps them current. Safe to run again any time — it rebuilds,
 * it does not add.
 *
 * Cloud Shell (signed in as the project owner):
 *   cd functions && npm ci && node ../tools/rebuild-derived.js
 * Or from FlushPanel ▸ Supporters ▸ "Rebuild map dots & leaderboard". */
const path = require('path');
const fs = require('fs');
const admin = require(path.resolve(__dirname, '../functions/node_modules/firebase-admin'));
const derived = require('../functions/derived');
const KEY = path.resolve('serviceAccountKey.json');
admin.initializeApp(fs.existsSync(KEY)
  ? { credential: admin.credential.cert(require(KEY)) }
  : { credential: admin.credential.applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT || 'stewarts-map' });
derived.rebuildAll(admin.firestore())
  .then(r => { console.log('rebuilt:', JSON.stringify(r)); process.exit(0); })
  .catch(e => { console.error('rebuild failed:', e && e.message); process.exit(1); });
