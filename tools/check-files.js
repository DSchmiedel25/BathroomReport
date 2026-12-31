#!/usr/bin/env node
/* check-files.js — every file we ship parses, and nothing the app loads is missing.
 *
 *   node tools/check-files.js
 *
 *   1. SYNTAX      every .js/.mjs in the repo, every inline script in every page, every JSON file.
 *                  The old list named nine files, so firebase.js or access-checks.js could ship broken.
 *   2. REFERENCES  every local file index.html, sw.js and the three region manifests point at exists.
 *   3. CHAINS      every chain in app.js has places, from a file the app really loads. Delete a store
 *                  file and the chain is gone from the map with no error.
 *
 * guide/ is left out: it is generated, and the generator's own run checks it.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync, spawnSync } = require('child_process');

const problems = [];
const bad = (file, msg) => problems.push(`${file}: ${msg}`);
const read = f => fs.readFileSync(f, 'utf8');
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':!guide', ':!og'], { encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n').filter(f => f && fs.existsSync(f));

/* 1. Syntax */
/* A module goes through a temporary .mjs: `node --check` says nothing about a syntax error in a .js
 * file that uses import/export, which is exactly what firebase.js is. */
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'check-files-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const syntaxError = (src, isModule) => {
  const f = path.join(tmp, isModule ? 'x.mjs' : 'x.cjs');
  fs.writeFileSync(f, src);
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  return r.status === 0 ? '' : (r.stderr.match(/^\w*Error: .*/m) || ['syntax error'])[0];
};
const js = tracked.filter(f => /\.m?js$/.test(f));
for(const f of js){
  const src = read(f), err = syntaxError(src, /\.mjs$/.test(f) || /^\s*(import\s*[\w{*"']|export\s)/m.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
  if(err) bad(f, err);
}
let inline = 0;
const pages = tracked.filter(f => /^[^/]+\.html$/.test(f));
for(const f of pages){
  for(const m of read(f).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    const type = (m[1].match(/\btype=["']?([^"'\s>]+)/i) || [])[1] || '';
    if(/\bsrc=/i.test(m[1]) || !m[2].trim()) continue;
    inline++;
    if(/json/i.test(type)){ try{ JSON.parse(m[2]); }catch(e){ bad(f, 'inline JSON: ' + e.message); } continue; }
    if(type === 'module'){
      const err = syntaxError(m[2], true);
      if(err) bad(f, 'inline module: ' + err);
      continue;
    }
    if(type && !/javascript/i.test(type)) continue;
    try{ new vm.Script(m[2], { filename: f }); }catch(e){ bad(f, 'inline script: ' + e.message); }
  }
}
const json = tracked.filter(f => /\.(json|webmanifest)$/.test(f));
for(const f of json){ try{ JSON.parse(read(f)); }catch(e){ bad(f, 'not valid JSON: ' + e.message); } }

/* 2. References */
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const local = u => u && !/^(https?:|\/\/|data:|mailto:|tel:|sms:|#|javascript:)/i.test(u);
const loaded = new Set();
const need = (from, u) => {
  const f = u.replace(/[?#].*$/, '').replace(/^\.?\//, '') || 'index.html';
  loaded.add(f);
  if(!fs.existsSync(f)) bad(from, `points at ${f}, which is not there`);
};
for(const m of html.matchAll(/<(?:script|img|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) if(local(m[1])) need('index.html', m[1]);
const shell = (read('sw.js').match(/const APP_SHELL = \[([\s\S]*?)\n\];/) || [])[1] || '';
const shellFiles = [...shell.replace(/\/\/.*/g, '').matchAll(/'([^']+)'/g)].map(m => m[1]);
if(shellFiles.length < 5) bad('sw.js', 'could not read APP_SHELL');
shellFiles.forEach(u => need('sw.js', u));
const w = {};
const run = f => { try{ new Function('window', read(f))(w); return true; }catch(e){ bad(f, 'does not load: ' + e.message); return false; } };
for(const [f, v] of [['public-toilets-manifest.js', 'publicToiletManifest'], ['cafe-regions-manifest.js', 'cafeRegionManifest'], ['store-regions-manifest.js', 'storeRegionManifest']]){
  if(!fs.existsSync(f) || !run(f) || !Array.isArray(w[v]) || !w[v].length){ bad(f, 'missing or empty'); continue; }
  w[v].forEach(e => need(f, e.file));
}

/* Nothing on the site may ask for a file that is left out of it (tools/not-published.txt). Comments don't count. */
const left = read('tools/not-published.txt').split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#');
const code = src => src.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const siteFiles = tracked.filter(f => /\.(html|m?js|css|webmanifest)$/.test(f) && !/-locations\.js$/.test(f) && !left.some(l => f === l || f.startsWith(l + '/')));
for(const l of left){
  if(!fs.existsSync(l)){ bad('tools/not-published.txt', `lists ${l}, which is not there`); continue; }
  const esc = l.replace(/[.]/g, '\\.'), dir = fs.statSync(l).isDirectory();
  const asks = new RegExp(dir ? `["'\`(](?:\\./|/)?${esc}/` : `["'\`(/]${esc}["'\`)?#]`);
  for(const f of siteFiles) if(asks.test(code(read(f)))) bad(f, `points at ${l}, which is left out of the site (tools/not-published.txt)`);
}
for(const f of loaded) if(left.some(l => f === l || f.startsWith(l + '/'))) bad('the app', `loads ${f}, which is left out of the site`);

/* 3. Chains: only files the app loads count, so an orphaned file does not hide a lost chain. */
const dataFiles = [...loaded].filter(f => (/-locations\.js$/.test(f) || /^regions\/.+\.js$/.test(f)) && fs.existsSync(f));
dataFiles.forEach(run);
const app = read('app.js');
const reg = (app.match(/const CHAIN_REGISTRY = \{([\s\S]*?)\n\};/) || [])[1] || '';
const vars = [...new Set([...reg.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/dataVar:\s*['"](\w+)['"]/g)].map(m => m[1]))];
if(vars.length < 20) bad('app.js', `found only ${vars.length} chains in CHAIN_REGISTRY`);
for(const v of vars) if(!Array.isArray(w[v]) || !w[v].length) bad('app.js', `chain data "${v}" has no places in any file the app loads`);

console.log(`${js.length} scripts, ${inline} inline scripts in ${pages.length} pages, ${json.length} JSON files parse`);
console.log(`${loaded.size} files the app points at, ${vars.length} chains with places`);
if(problems.length){ problems.forEach(p => console.error('::error::' + p)); console.log(problems.length + ' FAILURE(S)'); process.exit(1); }
console.log('all file checks passed');
