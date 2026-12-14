#!/usr/bin/env node
/*
 * deploy-rules.js — publish firestore.rules to the live project with the Admin SDK.
 *
 *   node tools/deploy-rules.js            (needs serviceAccountKey.json, like the bake scripts)
 *
 * Run by .github/workflows/deploy-rules.yml ONLY after tests/rules.test.js has passed on the
 * emulator. It publishes the rules file from the commit being built — not a working directory —
 * which is the failure `firebase deploy` from the Mac kept hitting (it ships whatever is on disk).
 *
 * Same effect as `firebase deploy --only firestore:rules`; either may be used.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');
// firebase-admin 12+ dropped the admin.securityRules() namespace; the module entry point is it.
const { getSecurityRules } = require('firebase-admin/security-rules');

const KEY = path.join(__dirname, '..', 'serviceAccountKey.json');
const RULES = path.join(__dirname, '..', 'firestore.rules');

async function main() {
  const app = admin.initializeApp({ credential: admin.cert(require(KEY)) });
  const source = fs.readFileSync(RULES, 'utf8');
  const ruleset = await getSecurityRules(app).releaseFirestoreRulesetFromSource(source);
  console.log(`✓ Firestore rules released: ${ruleset.name} (${source.length} bytes)`);
}
main().catch((e) => { console.error('✗ rules deploy failed:', e.message || e); process.exit(1); });
