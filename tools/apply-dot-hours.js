#!/usr/bin/env node
/* apply-dot-hours.js — rest areas whose hours come from their state DOT's own published rule.
 *
 *   NODE_PATH=<dir with us-atlas, topojson-client, @turf/boolean-point-in-polygon> \
 *     node tools/apply-dot-hours.js [--write]
 *
 * Each state below publishes, on its own transportation (or turnpike) site, that its rest areas
 * are open 24 hours. For those states, a rest area that is really the state's — a highway rest
 * area from OpenStreetMap (the import's "assumed 24/7" ones), or one named as a rest area,
 * welcome center or travel information center — gets hrs "24" with meta.hrsSrc "state_dot" and
 * the source, and the app shows "per <State> DOT" instead of "Unconfirmed".
 *
 * Not touched: hours from any other source; service plazas, truck stops, picnic areas, pull-offs
 * and unnamed entries (the DOT's rule does not cover them); and every exception the DOT itself
 * lists (seasonal closures, a welcome center with daytime hours), matched by name below. States
 * with no clear published rule are left as they were.
 *
 * Sources checked December 2026. The state of each rest area comes from its coordinates (US
 * state boundaries, us-atlas), because most records carry no state.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'restarea-locations.js');
const WRITE = process.argv.includes('--write');

/* A "welcome center" that is not also named a rest area may be a town or tourism visitor center
 * with daytime hours, which these states' rest-area rule does not cover. */
const NOT_A_REST_AREA_WELCOME = /^(?!.*rest area).*welcome/i;

/* state: [label, source url, names to exclude (the DOT's own listed exceptions), scope] */
const STATES = {
  'Michigan':       ['Michigan DOT', 'https://www.michigan.gov/mdot/travel/tourists/rest-areas',
                     /st\.? ignace|ludington|topinabee|hebron|\bhart\b|welcome/i],          // 5 close in winter; welcome-center restroom hours vary
  'California':     ['Caltrans', 'https://dot.ca.gov/programs/design/lap-landscape-architecture-and-community-livability/lap-liv-h-safety-roadside-rest-areas', null],
  'Texas':          ['TxDOT', 'https://www.txdot.gov/driver/travel/rest-areas.html', /wichita falls/i],   // that TIC: restrooms during operating hours only
  'Florida':        ['FDOT', 'https://www.fdot.gov/maintenance/RestAreaQA.shtm', /taylor/i],             // Taylor County: 7 AM-7 PM
  'Arizona':        ['ADOT', 'https://azdot.gov/tags/rest-areas', /ehrenberg|parks|christensen/i],       // temporary / closed sites
  'Illinois':       ['IDOT', 'https://idot.illinois.gov/travel-information/roadway-information/rest-areas-and-welcome-centers.html', null],
  'Oregon':         ['Oregon DOT', 'https://www.oregon.gov/odot/Safety/Documents/2023-10-11_OTSC_Meeting_Minutes_Edited_DRAFT.pdf', NOT_A_REST_AREA_WELCOME],
  'North Carolina': ['NCDOT', 'https://www.ncdot.gov/travel-maps/traffic-travel/rest-areas/', /welcome|sampson/i], // welcome centers 8-5; Sampson seasonal
  'Georgia':        ['Georgia DOT', 'https://www.dot.ga.gov/GDOT/Pages/restareaswelcomecenters.aspx', null],
  'Iowa':           ['Iowa DOT', 'https://iowadot.gov/media/3284/download', /loveland|^(?!.*rest area).*welcome/i], // Loveland Overlook is seasonal
  'Pennsylvania':   ['PennDOT', 'https://www.pa.gov/en/agencies/penndot/traveling-in-pa/welcome-centers.html', /welcome/i], // welcome centers keep day hours
  'Virginia':       ['VDOT', 'https://improve81.vdot.virginia.gov/news/statewide/rest-areas-a-convenient-place-to-stop-on-your-travels.html', NOT_A_REST_AREA_WELCOME],
  /* "most": the state says most, not all, of its rest areas are open 24 hours. Applied with a
   * visible "most are 24/7" note rather than as a plain 24 hours. */
  'Washington':     ['WSDOT', 'https://lawfilesext.leg.wa.gov/biennium/2021-22/Htm/Bill%20Reports/Senate/1655-S%20SBA%20TRAN%2022.htm', null, 'most'],
  'Tennessee':      ['TDOT', 'https://www.tn.gov/tdot/central-services/welcome-centers---rest-areas.html', /shelby|memphis|riverside/i], // that welcome center closes nightly
};
// Operators whose own site says their rest/service areas are open 24 hours (any state).
const OPERATORS = [
  [/new york state thruway/i, 'NYS Thruway', 'https://www.thruway.ny.gov/travelers/travelplazas/restareas.html'],
];

const NAME_RE = /rest area|rest stop|safety rest|welcome center|travel information center|tourist information center/i;

let pip, fc;
try{
  const topo = require('topojson-client');
  pip = require('@turf/boolean-point-in-polygon').default;
  const us = require('us-atlas/states-10m.json');
  fc = topo.feature(us, us.objects.states).features;
}catch(e){
  console.error('Needs us-atlas, topojson-client and @turf/boolean-point-in-polygon on NODE_PATH.');
  process.exit(1);
}
const stateOf = (lat, lng) => {
  const pt = { type: 'Point', coordinates: [Number(lng), Number(lat)] };
  const f = fc.find(f => pip(pt, f));
  return f ? f.properties.name : null;
};

const lines = fs.readFileSync(FILE, 'utf8').split('\n');
const tally = {};
let changed = 0;
for(let i = 0; i < lines.length; i++){
  const line = lines[i];
  if(!line.startsWith('{')) continue;
  const comma = line.endsWith(',');
  let r; try{ r = JSON.parse(comma ? line.slice(0, -1) : line); }catch{ continue; }
  const m = r.meta || {};
  const src = m.hrsSrc || '';
  if(src !== 'assumed_24_7' && !(src === 'unknown' && !(r.hrs || r.hours))) continue;
  const name = r.n || '';
  let rule = null;
  const op = OPERATORS.find(([re]) => re.test(m.operator || ''));
  if(op) rule = { label: op[1], url: op[2] };
  else{
    // Only the DOT's own kinds of facility: the OSM highway rest areas the import assumed, or a
    // record named as one. Service plazas, truck stops, picnic areas and pull-offs are left out.
    const isRestArea = src === 'assumed_24_7' || (!m.facility || m.facility === 'rest_area' || m.facility === 'welcome_info') && NAME_RE.test(name);
    if(!isRestArea) continue;
    const st = stateOf(r.lat, r.lng);
    const s = st && STATES[st];
    if(!s) continue;
    if(s[2] && s[2].test(name)){ tally[st + ' (listed exception, skipped)'] = (tally[st + ' (listed exception, skipped)'] || 0) + 1; continue; }
    rule = { label: s[0], url: s[1], state: st, scope: s[3] || '' };
  }
  r.hrs = '24';
  delete r.hours;
  r.meta = { ...m, hrsSrc: 'state_dot', hrsSrcName: rule.label, hrsSrcUrl: rule.url, ...(rule.scope ? { hrsSrcScope: rule.scope } : {}) };
  lines[i] = JSON.stringify(r) + (comma ? ',' : '');
  changed++;
  const k = rule.state || rule.label;
  tally[k] = (tally[k] || 0) + 1;
}
Object.entries(tally).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(String(v).padStart(5), k));
console.log(`\n${changed} rest areas ${WRITE ? 'updated' : 'would be updated'}.`);
if(WRITE) fs.writeFileSync(FILE, lines.join('\n'));
else console.log('DRY RUN — add --write.');
