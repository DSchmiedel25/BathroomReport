#!/usr/bin/env node
/*
 * enable-anon-auth.js — make sure Anonymous sign-in is ON for the project (idempotent).
 *
 * "Rate without an account" (app.js) needs it. It must only be switched on AFTER the rules that
 * confine anonymous users to their own bathroom rating are live — the old rules treated any
 * signed-in user as an account — which is why .github/workflows/deploy-rules.yml runs this only
 * after deploy-rules.js succeeded.
 *
 * Uses the Identity Toolkit admin API with the same service account as the bake.
 */
'use strict';
const path = require('path');
const admin = require('firebase-admin');

const KEY = path.join(__dirname, '..', 'serviceAccountKey.json');

async function main() {
  const sa = require(KEY);
  const app = admin.initializeApp({ credential: admin.cert(sa) }, 'anon-auth');
  const { access_token } = await app.options.credential.getAccessToken();
  const base = `https://identitytoolkit.googleapis.com/admin/v2/projects/${sa.project_id}/config`;
  const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

  const cur = await fetch(base, { headers });
  if (!cur.ok) throw new Error(`read config: HTTP ${cur.status} ${await cur.text()}`);
  const cfg = await cur.json();
  if (cfg.signIn && cfg.signIn.anonymous && cfg.signIn.anonymous.enabled) {
    console.log('✓ Anonymous sign-in already enabled');
    return;
  }
  const res = await fetch(`${base}?updateMask=signIn.anonymous.enabled`, {
    method: 'PATCH', headers, body: JSON.stringify({ signIn: { anonymous: { enabled: true } } }),
  });
  if (!res.ok) throw new Error(`enable: HTTP ${res.status} ${await res.text()}`);
  console.log('✓ Anonymous sign-in enabled');
}
main().catch((e) => { console.error('✗', e.message || e); process.exit(1); });
