#!/usr/bin/env node
/* hucks-hours.js — refresh Huck's hours from each store's own page on hucks.com.
 *
 *   node tools/hucks-hours.js            report only
 *   node tools/hucks-hours.js --write    update hucks-locations.js
 *
 * The page for a store is https://hucks.com/locations/<meta.storeNumber>/ and carries
 * `<strong>Hours: </strong>…`. A store is updated only when its page loads, its street number
 * matches our pin's, and its hours parse into something exact. Anything else keeps what it had
 * (including no hours). Stores whose wording can't be read exactly — e.g. "Weekdays … Fri & Sat"
 * with no Sunday — stay unknown rather than being guessed. Runs monthly (hucks-hours.yml).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'hucks-locations.js');
const WRITE = process.argv.includes('--write');
const UA = 'BathroomReport/1.0 (+https://bathroomreport.app)';

function time(s){
  s = s.trim().toLowerCase().replace(/\./g, '');
  if(s === 'midnight') return '2400';
  if(s === 'noon') return '1200';
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if(!m) return null;
  let h = +m[1];
  if(m[3] === 'pm' && h < 12) h += 12;
  if(m[3] === 'am' && h === 12) h = 0;
  return String(h).padStart(2, '0') + (m[2] || '00');
}
function range(s){
  const p = s.split(/\s*(?:-|–|to)\s*/i);
  if(p.length !== 2) return null;
  const a = time(p[0]), b = time(p[1]);
  if(!a || !b) return null;
  return a + '-' + (b === '0000' ? '2400' : b);
}
const DAY = { sun:'sun', mon:'mon', tue:'tue', tues:'tue', wed:'wed', thu:'thu', thur:'thu', thurs:'thu', fri:'fri', sat:'sat' };
const ORDER = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function dayList(s){
  s = s.toLowerCase().replace(/\./g, '').trim();
  const r = s.match(/^([a-z]+)\s*-\s*([a-z]+)$/);
  if(r && DAY[r[1]] && DAY[r[2]]){
    const out = []; let i = ORDER.indexOf(DAY[r[1]]); const end = ORDER.indexOf(DAY[r[2]]);
    for(let k = 0; k < 7; k++){ out.push(ORDER[i]); if(i === end) return out; i = (i + 1) % 7; }
    return null;
  }
  const parts = s.split(/\s*(?:&|and|,)\s*/);
  if(parts.every(p => DAY[p])) return parts.map(p => DAY[p]);
  return null;
}
/* "24 Hours" | "5 a.m. - 11 p.m." | "6:00am-1:00am Mon-Thurs/6:00am-2:00am Fri-Sat/6:00am-10:00pm Sun" */
function parse(raw){
  const t = raw.replace(/\s*\(temporary hours\)/i, '').trim();
  if(/^24(\s*hours|\s*hrs|hrs)?$/i.test(t)) return { hrs: '24' };
  const one = range(t);
  if(one) return { hrs: one };
  const segs = t.split(/\s*[\/;]\s*/);
  const days = {};
  for(const seg of segs){
    const m = seg.match(/^(.+?\d\s*(?:a\.?m\.?|p\.?m\.?|midnight))\s+([A-Za-z].*)$/i);
    if(!m) return null;
    const r = range(m[1]), ds = dayList(m[2]);
    if(!r || !ds) return null;
    ds.forEach(d => { days[d] = r; });
  }
  return ORDER.every(d => days[d]) ? { hours: days } : null;   // a missing day stays unknown
}

async function fetchPage(slug){
  const url = `https://hucks.com/locations/${encodeURIComponent(slug)}/`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if(!res.ok) return { status: res.status };
  const html = await res.text();
  const h = html.match(/<strong>Hours:\s*<\/strong>([^<]*)</i);
  const a = html.match(/location-address">([^<]*)</);
  return { status: 200, hours: h ? h[1].trim() : null, street: a ? a[1].trim() : null, url };
}

(async () => {
  const lines = fs.readFileSync(FILE, 'utf8').split('\n');
  const today = new Date().toISOString().slice(0, 10);
  let checked = 0, changed = 0, same = 0;
  const notes = [];
  for(let i = 0; i < lines.length; i++){
    const body = lines[i].trim();
    if(!body.startsWith('{')) continue;
    const comma = body.endsWith(',');
    const rec = JSON.parse(comma ? body.slice(0, -1) : body);
    const slug = rec.meta && rec.meta.storeNumber;
    if(!slug) continue;
    let page;
    try{ page = await fetchPage(slug); }catch(e){ notes.push(`${slug}: fetch failed`); continue; }
    await new Promise(r => setTimeout(r, 400));
    checked++;
    if(page.status !== 200 || !page.hours){ notes.push(`${slug}: page ${page.status}${page.hours === null ? ', no hours' : ''}`); continue; }
    const ourNum = (rec.addr.match(/^\d+/) || [''])[0], theirNum = (page.street && page.street.match(/^\d+/) || [''])[0];
    if(ourNum && theirNum && ourNum !== theirNum){ notes.push(`${slug}: address differs (ours "${rec.addr}", page "${page.street}")`); continue; }
    const p = parse(page.hours);
    if(!p){ notes.push(`${slug}: left as is, can't read "${page.hours}"`); continue; }
    const before = JSON.stringify([rec.hrs || null, rec.hours || null]);
    delete rec.hrs; delete rec.hours;
    if(p.hrs) rec.hrs = p.hrs; else rec.hours = p.hours;
    const after = JSON.stringify([rec.hrs || null, rec.hours || null]);
    rec.meta = { ...rec.meta, hrsSrc: 'chain_site', hrsSrcName: "Huck's store page", hrsSrcUrl: page.url,
      hoursRaw: page.hours, lastVerified: today };
    if(/temporary/i.test(page.hours)) rec.meta.hoursTemporary = true; else delete rec.meta.hoursTemporary;
    if(before === after) same++; else { changed++; notes.push(`${slug}: ${before} -> ${after} ("${page.hours}")`); }
    lines[i] = '  ' + JSON.stringify(rec) + (comma ? ',' : '');
  }
  console.log(`Huck's: checked ${checked}, hours changed ${changed}, unchanged ${same}`);
  notes.forEach(n => console.log('  ' + n));
  if(WRITE){ fs.writeFileSync(FILE, lines.join('\n')); console.log('wrote hucks-locations.js'); }
})();
