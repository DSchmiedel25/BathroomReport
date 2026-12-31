#!/usr/bin/env node
/* csp-hash.js — keep FlushPanel's Content-Security-Policy in step with its own scripts.
 *
 * FlushPanel shows text strangers send, signed in as an admin. Everything it shows is escaped; the policy
 * is the second lock: the browser runs only the two scripts written in the page (by their SHA-256), the
 * site's own files, and Google's Firebase and reCAPTCHA. A script that got in through a tip or a report
 * would not run, and the page can only talk to the addresses listed.
 *
 *   node tools/csp-hash.js          rewrite the hashes after editing flushpanel.html
 *   node tools/csp-hash.js --check  exits 1 when they are stale (the page would not start). Runs in Checks.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FILE = path.join(__dirname, '..', 'flushpanel.html');
const s = fs.readFileSync(FILE, 'utf8');
const hashes = [...s.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
const TAG = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/;
if (!TAG.test(s) || !hashes.length) { console.error('✗ flushpanel.html has no policy or no scripts'); process.exit(1); }
const want = s.replace(TAG, (t) => t.replace(/script-src [^;"]*/, `script-src 'self' https://www.gstatic.com https://www.google.com/recaptcha/ ${hashes.join(' ')}`));
if (/\son[a-z]+\s*=\s*["'][^"']/i.test(s.replace(/<script[\s\S]*?<\/script>/g, ''))) { console.error('✗ flushpanel.html has an inline handler (onclick="…"); the policy blocks it. Use addEventListener.'); process.exit(1); }
if (want === s) { console.log(`✓ FlushPanel's security policy matches its ${hashes.length} scripts`); process.exit(0); }
if (process.argv.includes('--check')) { console.error('✗ flushpanel.html changed but its security policy did not, so the page would not start. Run: node tools/csp-hash.js'); process.exit(1); }
fs.writeFileSync(FILE, want); console.log('policy updated');
