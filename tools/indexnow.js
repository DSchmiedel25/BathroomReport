#!/usr/bin/env node
/*
 * indexnow.js — tell Bing (and the other IndexNow engines: Yandex, Seznam, Naver) which guide
 * pages changed, so they recrawl them in days instead of whenever they next wander by.
 *
 *   node tools/indexnow.js changed-urls.txt     # what a rebuild changed
 *   node tools/indexnow.js --sitemaps           # every URL in guide/sitemap*.xml (first run,
 *                                               #   or after a big change, via workflow_dispatch)
 *
 * Run by seo-pages.yml right after it pushes a rebuild, with the URLs of every guide page that
 * rebuild added, changed or deleted (a deleted URL is how an engine learns to drop it).
 *
 * The key below is not a secret: IndexNow proves ownership by fetching
 * https://bathroomreport.app/<key>.txt and checking it contains the key. That file is in the
 * repo root. Change both together or submissions are rejected (HTTP 403).
 *
 * Never fails the workflow — a refused submission just means the engine crawls on its own
 * schedule, as before.
 */
'use strict';
const fs = require('fs');

const KEY = '40d720d5d852f464afb47c03c87a44bb';
const HOST = 'bathroomreport.app';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const BATCH = 10000;            // the protocol's per-request maximum

/* The engine checks the key by fetching it from the live site. Right after a push that adds or
 * changes the key file, GitHub Pages may not have published it yet — the first run here got
 * HTTP 403 for exactly that reason. Wait (up to ~4 minutes) until the live file matches. */
async function keyIsLive() {
  for (let i = 0; i < 16; i++) {
    try {
      const r = await fetch(`https://${HOST}/${KEY}.txt?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (r.ok && (await r.text()).trim() === KEY) return true;
    } catch (e) { /* not yet */ }
    await new Promise(res => setTimeout(res, 15000));
  }
  return false;
}

async function main() {
  const arg = process.argv[2];
  let lines;
  if (arg === '--sitemaps') {
    const dir = 'guide';
    lines = fs.readdirSync(dir).filter(f => /^sitemap.*\.xml$/.test(f))
      .flatMap(f => [...fs.readFileSync(`${dir}/${f}`, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));
  } else {
    if (!arg || !fs.existsSync(arg)) { console.log('IndexNow: no changed-URL list — nothing to submit.'); return; }
    lines = fs.readFileSync(arg, 'utf8').split('\n');
  }
  const urls = [...new Set(lines.map(s => s.trim()).filter(Boolean))];
  if (!urls.length) { console.log('IndexNow: no changed guide pages.'); return; }
  if (!(await keyIsLive())) { console.log('IndexNow: key file is not live on the site yet — skipping this run.'); return; }
  console.log(`IndexNow: submitting ${urls.length} URL(s)`);
  for (let i = 0; i < urls.length; i += BATCH) {
    const urlList = urls.slice(i, i + BATCH);
    // The first request after a key change can be refused while the engine verifies the key
    // (seen live: batch 1 -> 403, batches 2-5 -> 200 seconds later). Retry a refused batch.
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
          signal: AbortSignal.timeout(30000),
        });
        // 200 = accepted, 202 = accepted pending key check. Anything else is logged, not fatal.
        console.log(`  batch ${i / BATCH + 1}: ${urlList.length} URLs -> HTTP ${res.status}${attempt > 1 ? ` (attempt ${attempt})` : ''}`);
        if (res.status === 200 || res.status === 202) break;
      } catch (e) {
        console.log(`  batch ${i / BATCH + 1}: failed (${e.message})`);
      }
      if (attempt < 3) await new Promise(res => setTimeout(res, 20000));
    }
  }
}
main().catch(e => { console.log('IndexNow: ' + e.message); });
