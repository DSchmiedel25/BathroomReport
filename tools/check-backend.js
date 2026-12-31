#!/usr/bin/env node
/* check-backend.js — is the server side this app version needs running yet?
 *
 * The app and the Cloud Functions are published separately: the app by the "live" job in checks.yml, the
 * functions by hand (Deploy functions). An app that reads a summary no function writes yet would show
 * nothing and say nothing. So app.js says which version it needs (BACKEND_NEEDED), the functions write
 * theirs into public/recent (BACKEND in functions/index.js), and the live job runs this first.
 *
 *   node tools/check-backend.js            exits 1 when the live functions are older than the app needs
 *   node tools/check-backend.js --source   only checks that this commit's functions are new enough
 */
const fs = require('fs'), path = require('path');
const num = (f, name) => Number((fs.readFileSync(path.join(__dirname, '..', f), 'utf8').match(new RegExp('const ' + name + ' = (\\d+)')) || [])[1]);
const need = num('app.js', 'BACKEND_NEEDED'), here = num('functions/index.js', 'BACKEND');
if (!need || !here) { console.error('✗ BACKEND_NEEDED (app.js) or BACKEND (functions/index.js) is missing'); process.exit(1); }
if (here < need) { console.error(`✗ the app needs server version ${need} but functions/index.js is ${here}`); process.exit(1); }
if (process.argv.includes('--source')) { console.log(`✓ the app needs server version ${need}, this commit has ${here}`); process.exit(0); }
(async () => {
  const url = 'https://firestore.googleapis.com/v1/projects/stewarts-map/databases/(default)/documents/public/';
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const get = async (d) => { const r = await fetch(url + d); if (r.status !== 200) throw new Error(d + ' answered ' + r.status); return r.json(); };
      const v = Number(((await get('recent')).fields.v || {}).integerValue || 0);
      await get('ooo');
      if (v >= need) { console.log(`✓ live server version ${v}, the app needs ${need}`); return; }
      last = `live server version is ${v}, the app needs ${need}`;
    } catch (e) { last = e.message; }
    if (i < 3) await new Promise((r) => setTimeout(r, 5000));
  }
  console.error(`✗ Not published: ${last}.`);
  console.error('  Run Deploy functions first (with rebuildDerived, then press Rebuild in FlushPanel), then re-run this. Visitors keep the last good version.');
  process.exit(1);
})();
