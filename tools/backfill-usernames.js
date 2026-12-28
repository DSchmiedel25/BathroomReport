#!/usr/bin/env node
/*
 * backfill-usernames.js — put every existing username account into the taken-names register.
 *
 *   node tools/backfill-usernames.js           report only: what would be written, and any clash
 *   node tools/backfill-usernames.js --write   write it
 *
 * Username accounts log in as <name>@stewarts-map.local, so Firebase Auth already keeps their
 * names unique. The register (public usernames/{name}, private usernameOwners/{uid}; see firestore.rules) is
 * what keeps a Google sign-in from picking one of those names. This walks every Auth user and
 * writes the pair for each username account that isn't in the register yet. Add-only: an entry
 * that exists is never changed, and a clash (the name held by a different uid) is reported, not
 * overwritten.
 *
 * Needs serviceAccountKey.json, like the bake scripts. Safe to run again.
 */
'use strict';
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const WRITE = process.argv.includes('--write');
const KEY = path.join(__dirname, '..', 'serviceAccountKey.json');
const DOMAIN = '@stewarts-map.local';

async function main() {
  initializeApp({ credential: cert(require(KEY)) });
  const db = getFirestore();
  let token, seen = 0, accounts = 0, already = 0, added = 0, clashes = 0, odd = 0;
  do {
    const page = await getAuth().listUsers(1000, token);
    token = page.pageToken;
    for (const u of page.users) {
      seen++;
      const email = String(u.email || '').toLowerCase();
      if (!email.endsWith(DOMAIN)) continue;
      accounts++;
      const name = email.slice(0, -DOMAIN.length);
      if (!/^[a-z0-9_]{3,20}$/.test(name)) { odd++; console.log(`  skip (not a valid name): ${name}`); continue; }
      const display = (u.displayName && u.displayName.toLowerCase() === name) ? u.displayName : name;
      const [held, owns] = await Promise.all([db.doc(`usernames/${name}`).get(), db.doc(`usernameOwners/${u.uid}`).get()]);
      if (owns.exists && owns.data().name === name && held.exists) { already++; continue; }
      if (held.exists) { clashes++; console.log(`  CLASH: ${name} is already listed for another account`); continue; }
      if (owns.exists) { clashes++; console.log(`  CLASH: an account already holds ${owns.data().name}, its login name is ${name}`); continue; }
      added++;
      if (WRITE) {
        const b = db.batch();
        const at = FieldValue.serverTimestamp();
        b.create(db.doc(`usernames/${name}`), { name: display, at });
        b.create(db.doc(`usernameOwners/${u.uid}`), { name, at });
        await b.commit();
      }
    }
  } while (token);
  console.log(`${seen} Auth users, ${accounts} username accounts: ${already} already listed, ` +
              `${added} ${WRITE ? 'added' : 'to add'}, ${clashes} clashes, ${odd} skipped.`);
  if (!WRITE && added) console.log('Report only. Run with --write to add them.');
}
main().catch((e) => { console.error('✗ backfill failed:', e.message || e); process.exit(1); });
