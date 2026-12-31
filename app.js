// ---- Perf instrumentation (Pass A) ----------------------------------------
// Only active with ?debug=1 in the URL — zero cost for normal users. Logs timing
// marks to the console so real devices can report where startup time goes.
const PERF_DEBUG = (() => { try{ return new URLSearchParams(location.search).has('debug'); }catch(e){ return false; } })();

/* One place every GA4 event goes through.
 *
 * gtag is loaded from index.html, but it is the first thing an ad blocker removes and it is
 * absent entirely on any page that forgot the snippet. Every call site would otherwise need its
 * own `typeof gtag === 'function'` guard — the deeplink_open block had one, which is why it
 * failed silently for months rather than throwing something anybody would have noticed. This
 * wrapper carries the guard once, and mirrors the same event into Clarity so a session recording
 * can be filtered by what the person actually did, not just where they went.
 *
 * Fire-and-forget by design: analytics must never be able to break a signup or a share. */
function track(name, params){
  const p = params || {};
  try{ if(typeof gtag === 'function') gtag('event', name, p); }catch(e){}
  try{
    if(typeof window.clarity === 'function'){
      window.clarity('event', name);
      // Clarity tags are strings and are what its recording filters search on.
      Object.keys(p).forEach(k => {
        const v = p[k];
        if(v !== undefined && v !== null && v !== '') window.clarity('set', k, String(v));
      });
    }
  }catch(e){}
}

/* Outbound clicks to the Fourthwall shop. GA4 cannot follow anyone across to another domain,
 * so a shirt sale is never attributable here — but "how many people left for the shop, and from
 * which entry point" is, and that is the number that says whether the merch links are worth the
 * space they take up. Delegated so it covers the settings sheet, the support page, and anything
 * added later without another listener. */
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[href*="fourthwall.com"]');
  if(!a) return;
  let campaign = '';
  try{ campaign = new URL(a.href).searchParams.get('utm_campaign') || ''; }catch(err){}
  track('shop_click', { link_url: a.href, placement: campaign || 'unknown' });
}, true);

function perfMark(label){
  if(!PERF_DEBUG) return;
  try{ console.log('[perf] ' + label + ' @ ' + Math.round(performance.now()) + 'ms'); }catch(e){}
}
perfMark('app.js execute start');

// Location data is loaded from one file per chain (e.g. stewarts-locations.js),
// each of which sets a single global array — window.stewartsLocations, etc.
// Nothing in those files needs to say which chain it belongs to; the file
// itself is the chain. This registry is what ties a chain's data file to its
// display name and brand color, and merges everything into one seedLocations
// list the rest of the app already knows how to use.
//
// TO ADD A NEW CHAIN:
//   1. Create <chain>-locations.js with `window.<chain>Locations = [...]`
//      (same shape as stewarts-locations.js — n/lat/lng/addr/id/hrs).
//   2. Add one entry below with the chain's real brand color.
//   3. Run `node tools/build-regions.js`: it splits every store file into the region
//      files the app downloads. Nothing goes in index.html.
/* Colours are the real brand colour wherever it works. Four are shifted because they collided
 * with a chain that operates in the same places (measured in CIE Lab, co-visibility computed
 * from the actual location data, not guessed):
 *   sheetz   brand red was 10.8 from Circle K's, both PA/OH/VA — Circle K is co-visible with
 *            38 chains and had nowhere to move, so Sheetz took the shift
 *   speedway was 8.2 from Sheetz red, same states
 *   parkers  brand blue was 7.1 from interstate rest-area blue; the brand also uses orange
 *   *Public  civic restrooms are grey — not a brand, shouldn't look like one
 * Colour is never the only cue: every row and popup carries the name. */
const CHAIN_REGISTRY = {
  stewarts: { name: "Stewart's Shops", color: '#581E1C', textColor: '#ffffff', dataVar: 'stewartsLocations' },
  cumberlandFarms: { name: "Cumberland Farms", color: '#8DBB39', textColor: '#1c1c1e', dataVar: 'cumberlandFarmsLocations' },
  wawa: { name: "Wawa", color: '#BD2C34', textColor: '#ffffff', dataVar: 'wawaLocations' },
  fastrac: { name: "Fastrac", color: '#D72E20', textColor: '#ffffff', dataVar: 'fastracLocations' },
  alltownFresh: { name: "Alltown Fresh", color: '#215056', textColor: '#ffffff', dataVar: 'alltownFreshLocations' },
  byrneDairy: { name: "Byrne Dairy", color: '#34191B', textColor: '#ffffff', dataVar: 'byrneDairyLocations' },
  parkers: { name: "Parker's", color: '#285DA5', textColor: '#ffffff', dataVar: 'parkersLocations' },
  sheetz: { name: "Sheetz", color: '#CB3135', textColor: '#ffffff', dataVar: 'sheetzLocations' },
  racetrac: { name: "RaceTrac", color: '#D03A2B', textColor: '#ffffff', dataVar: 'racetracLocations' },
  pilotFlyingJ: { name: "Pilot Flying J", color: '#BE2B34', textColor: '#ffffff', dataVar: 'pilotLocations' },
  maverik: { name: "Maverik", color: '#B82B35', textColor: '#ffffff', dataVar: 'maverikLocations' },
  quiktrip: { name: "QuikTrip", color: '#D43139', textColor: '#ffffff', dataVar: 'quiktripLocations' },
  loves: { name: "Love's", color: '#FAE14C', textColor: '#1c1c1e', dataVar: 'lovesLocations' },
  bucees: { name: "Buc-ee's", color: '#FCF254', textColor: '#1c1c1e', dataVar: 'buceesLocations' },
  caseys: { name: "Casey's", color: '#EA3624', textColor: '#ffffff', dataVar: 'caseysLocations' },
  kwiktrip: { name: "Kwik Trip", color: '#BF3538', textColor: '#ffffff', dataVar: 'kwiktripLocations' },
  royalFarms: { name: "Royal Farms", color: '#163C9F', textColor: '#ffffff', dataVar: 'royalFarmsLocations' },
  rutters: { name: "Rutter's", color: '#DDD64F', textColor: '#1c1c1e', dataVar: 'ruttersLocations' },
  speedway: { name: "Speedway", color: '#D83234', textColor: '#ffffff', dataVar: 'speedwayLocations' },
  // National / regional expansion chains. These stay hidden from the legend and Pit Stops
  // filter until their matching data file is uploaded (see chainHasData below), so a chain
  // "turns on" automatically the moment window.<dataVar> is populated — no code change needed.
  // Each file must set the exact global named in dataVar (e.g. circle-k-locations.js -> window.circleKLocations).
  circleK: { name: "Circle K", color: '#DB4233', textColor: '#ffffff', dataVar: 'circleKLocations' },
  travelCentersOfAmerica: { name: "TravelCenters of America", color: '#2B65A5', textColor: '#ffffff', dataVar: 'travelCentersOfAmericaLocations' },
  holiday: { name: "Holiday", color: '#DB4433', textColor: '#ffffff', dataVar: 'holidayLocations' },
  jacksons: { name: "Jacksons", color: '#C32D2A', textColor: '#ffffff', dataVar: 'jacksonsLocations' },
  plaidPantry: { name: "Plaid Pantry", color: '#B7294A', textColor: '#ffffff', dataVar: 'plaidPantryLocations' },
  getgo: { name: "GetGo", color: '#071C4F', textColor: '#ffffff', dataVar: 'getgoLocations' },
  quickChek: { name: "QuickChek", color: '#003da5', textColor: '#ffffff', dataVar: 'quickChekLocations' },
  townPump: { name: "Town Pump", color: '#8a1f2b', textColor: '#ffffff', dataVar: 'townPumpLocations' },
  thorntons: { name: "Thorntons", color: '#E31837', textColor: '#ffffff', dataVar: 'thorntonsLocations' },
  kwikfill: { name: "Kwik Fill", color: '#C8202F', textColor: '#ffffff', dataVar: 'kwikfillLocations' },
  hucks: { name: "Huck's", color: '#D52B1E', textColor: '#ffffff', dataVar: 'hucksLocations' },
  familyexpress: { name: "Family Express", color: '#0B4EA2', textColor: '#ffffff', dataVar: 'familyexpressLocations' },
  allsupsyesway: { name: "Allsup's / Yesway", color: '#C41E3A', textColor: '#ffffff', dataVar: 'allsupsyeswayLocations' },
  mapco: { name: "MAPCO", color: '#D52B1E', textColor: '#ffffff', dataVar: 'mapcoLocations' },
  // Highway-exit diners, mostly 24 hours; fills the thin South (Dec 2026 coverage check). Restroom for customers.
  wafflehouse: { name: "Waffle House", color: '#f2c200', textColor: '#1a1a1a', dataVar: 'waffleHouseLocations', layer: 'customer' },
  stinker: { name: "Stinker", color: '#1F7A3A', textColor: '#ffffff', dataVar: 'stinkerLocations' },
  restarea: { name: "Rest Area", color: '#1976d2', textColor: '#ffffff', dataVar: 'restareaLocations' },
  /* Dunkin' is national (9,587 stores), which is why it carries no metro: key — that field is
   * unread and the two city-scoped Dunkin' entries it used to sit on were retired into this one.
   * It DOES keep group:'metro', because that flag buys three things this chain needs: the
   * restroom-only popup and question list (a customer restroom, not a destination), and the
   * zoom-12 gate, without which nine thousand pins would render at national zoom. */
  dunkin: { name: "Dunkin'", color: '#ff6e0c', textColor: '#1c1c1e', dataVar: 'dunkinLocations', group: 'metro', layer: 'customer' },
  /* National Starbucks, company-operated stores only (build-starbucks.js). Same treatment as
   * Dunkin' above. The NYC and Boston sets below stay alongside it — their records keep their ids
   * (ratings and /guide/ pages key on them) and the national file leaves those stores out, so
   * nothing is pinned twice. All three share the display name, so they merge into one filter row. */
  starbucks: { name: 'Starbucks', color: '#00704a', textColor: '#ffffff', dataVar: 'starbucksLocations', group: 'metro', layer: 'customer' },
  nycStarbucks: { name: 'Starbucks', color: '#00704a', textColor: '#ffffff', dataVar: 'nycStarbucksLocations', group: 'metro', metro: 'NYC', layer: 'customer' },
  nycGregorys: { name: 'Gregorys Coffee', color: '#1a1a1a', textColor: '#ffffff', dataVar: 'nycGregorysLocations', group: 'metro', metro: 'NYC', layer: 'customer' },
  /* All four public-restroom sets are configured IDENTICALLY — no group, layer:'public', same
   * name — so they share one filter row, one bucket, one zoom gate, one popup, and one question
   * list. nycPublic and bosPublic used to carry group:'metro', a flag that means "city café
   * layer" and was applied only because those two cities were where public restrooms happened
   * to exist first. That accident split identical places across two drawer switches, two zoom
   * gates and two popups the moment restrooms went nationwide. */
  nycPublic: { name: 'Public restroom', color: '#6b7280', textColor: '#ffffff', dataVar: 'nycPublicLocations', layer: 'public', shape: 'diamond' },
  bosTatte: { name: 'Tatte Bakery', color: '#b5651d', textColor: '#ffffff', dataVar: 'bosTatteLocations', group: 'metro', metro: 'Boston', layer: 'customer' },
  bosStarbucks: { name: 'Starbucks', color: '#00704a', textColor: '#ffffff', dataVar: 'bosStarbucksLocations', group: 'metro', metro: 'Boston', layer: 'customer' },
  bosPavement: { name: 'Pavement Coffeehouse', color: '#00695c', textColor: '#ffffff', dataVar: 'bosPavementLocations', group: 'metro', metro: 'Boston', layer: 'customer' },
  bosFlour: { name: 'Flour Bakery', color: '#c8506e', textColor: '#ffffff', dataVar: 'bosFlourLocations', group: 'metro', metro: 'Boston', layer: 'customer' },
  bosNero: { name: 'Caffè Nero', color: '#3e2723', textColor: '#ffffff', dataVar: 'bosNeroLocations', group: 'metro', metro: 'Boston', layer: 'customer' },
  // Regional café expansion (Dec 2026 handoff): only chains whose every live record has
  // store-specific restroom evidence. Inventory without that stays out of the app.
  mspDogwood: { name: 'Dogwood Coffee', color: '#3e5641', textColor: '#ffffff', dataVar: 'mspDogwoodLocations', group: 'metro', metro: 'Twin Cities', layer: 'customer' },
  bosPublic: { name: 'Public restroom', color: '#6b7280', textColor: '#ffffff', dataVar: 'bosPublicLocations', layer: 'public', shape: 'diamond' },
  // Statewide public restrooms (parks, trailheads, small towns). Same treatment as the
  // city sets, but NOT group:'metro' — 60% of these are rural, so tying them to a metro
  // would hide most of them behind the city zoom/jump behaviour.
  nyPublic: { name: 'Public restroom', color: '#6b7280', textColor: '#ffffff', dataVar: 'nyPublicLocations', layer: 'public', shape: 'diamond' },
  /* Nationwide public restrooms — parks, plazas, trailheads, municipal facilities. ONE registry
   * entry for all ten region files, because every region file appends to the same global array
   * rather than declaring its own. Ten entries would put ten identical "Public restroom" rows in
   * the chain filter, each covering a part of the country the reader cannot see and has no way
   * to reason about.
   *
   * Deliberately NOT group:'metro'. Most of these are outside the covered cities, and the metro
   * group ties a chain to the foot-mode city layer, which would hide them everywhere else. */
  usPublic: { name: 'Public restroom', color: '#6b7280', textColor: '#ffffff', dataVar: 'usPublicLocations', layer: 'public', shape: 'diamond' }
};
const DEFAULT_CHAIN_KEY = 'stewarts';

// A registered chain only counts as "live" once its data file has loaded and has at least one
// location. Registry entries can therefore be pre-wired ahead of their data; they stay invisible
// in the legend and Pit Stops filter until window.<dataVar> is a non-empty array.
function chainHasData(key){
  const dv = CHAIN_REGISTRY[key] && CHAIN_REGISTRY[key].dataVar;
  if(!dv) return false;
  if(Array.isArray(window[dv]) && window[dv].length > 0) return true;
  /* Dunkin' and Starbucks arrive in region files on demand (see "Coffee chains — on-demand
   * region loading"). Before the first region lands their array is empty, but the chain is
   * real and nationwide; without this its legend and filter rows would vanish until a pan. The
   * other stores arrive by region too. */
  return isLazyCafeChain(key) || isStoreChain(key);
}

/* ============================================================================
 *  Coffee chains — on-demand region loading
 * ============================================================================
 * National Dunkin' and Starbucks are ~19,500 records, 8.6 MB raw / ~1 MB gzipped: 44% of every
 * location byte the page used to download before the map could draw, for pins that only show
 * at street zoom (METRO_MIN_ZOOM). tools/build-regions.js splits them into ten region
 * files under regions/, and only cafe-regions-manifest.js (~7 KB gzipped) loads with the page.
 *
 * A region is fetched when something needs it:
 *   - the map is at street zoom over it (maybeLoadCafeRegions, on moveend)
 *   - Bathroom Now, the Closest list, a location fix: the regions around that point
 *   - a trip plan: the regions the route crosses
 *   - a ?loc= link, Saved places or a restored trip naming a Dunkin'/Starbucks id that isn't
 *     loaded: all regions (rare, and no more than every visit used to cost)
 *
 * State lives in `var`s declared up here on purpose. chainHasData (above) runs during startup
 * rendering, before the bottom of the file has evaluated, and a `const` declared further down
 * would throw in the temporal dead zone — the trap documented at maybeLoadPublicRegions. */
var _cafeRegionState = {};      // region -> 'loading' | 'loaded' | 'failed'
var _cafeRegionPromise = {};    // region -> Promise that settles when the region is ingested
var _cafeLazyChains = null;     // Set of registry keys delivered by region files

function cafeManifest(){
  const m = window.cafeRegionManifest;
  return Array.isArray(m) ? m : [];
}
function isLazyCafeChain(key){
  if(!_cafeLazyChains){
    _cafeLazyChains = new Set();
    cafeManifest().forEach(e => Object.keys(e.counts || {}).forEach(k => { if(e.counts[k] > 0) _cafeLazyChains.add(k); }));
  }
  return _cafeLazyChains.has(key);
}
// Ids in the national files are "<chain>-<store ref>" (build-dunkin.js, build-starbucks.js), so
// a lazy id is recognisable without downloading anything. The NYC/Boston Starbucks sets use
// OSM/Places ids and still load with the page.
function isLazyCafeId(id){
  const s = String(id || '');
  const dash = s.indexOf('-');
  return dash > 0 && isLazyCafeChain(s.slice(0, dash));
}
// Records counted in the manifest but not downloaded yet, for the coverage numbers.
function pendingCafeCount(){
  return cafeManifest().reduce((n, e) => n + (_cafeRegionState[e.region] === 'loaded' ? 0 : (e.count || 0)), 0);
}

function loadCafeRegion(entry, retryFailed){
  const st = _cafeRegionState[entry.region];
  if(st === 'loaded' || st === 'loading') return _cafeRegionPromise[entry.region];
  // A failed region is retried only by an explicit need (Bathroom Now, a deep link), never by
  // panning — the same reasoning as loadPublicRegion: one bad fetch must not become a retry
  // on every pan.
  if(st === 'failed' && !retryFailed) return Promise.resolve(false);
  _cafeRegionState[entry.region] = 'loading';
  _cafeRegionPromise[entry.region] = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = entry.file;
    s.async = true;
    s.onload = () => {
      _cafeRegionState[entry.region] = 'loaded';
      try{ ingestCafeRecords(entry); }catch(e){ console.error('cafe region ingest failed', entry.region, e); }
      resolve(true);
    };
    s.onerror = () => {
      _cafeRegionState[entry.region] = 'failed';
      console.warn('cafe region failed to load:', entry.file);
      resolve(false);
    };
    document.head.appendChild(s);
  });
  return _cafeRegionPromise[entry.region];
}

/* Merge arrived records into the structures built at startup — the same job ingestPublicRegion
 * does for the public layer. Every region file pushes onto the chain's ONE global array, so this
 * walks only what is past the high-water mark for that array. */
var _cafeIngested = {};         // dataVar -> how many records of that array are already indexed
function ingestCafeRecords(entry){
  const added = [];
  Object.keys(entry.counts || {}).forEach(chainKey => {
    const reg = CHAIN_REGISTRY[chainKey];
    if(!reg) return;
    const source = window[reg.dataVar] || [];
    for(let i = _cafeIngested[reg.dataVar] || 0; i < source.length; i++){
      const loc = source[i];
      if(!loc || locationsById[loc.id]) continue;
      if(!loc.chain) loc.chain = chainKey;
      locationsById[loc.id] = loc;
      seedLocations.push(loc);
      added.push(loc);
    }
    _cafeIngested[reg.dataVar] = source.length;
  });
  if(!added.length) return;
  added.forEach(loc => addMarker(loc));
  // applyFilters decides what is drawn, and batches viewport-first, so a few thousand new pins
  // fill in progressively rather than freezing the map.
  applyFilters();
  renderChainKey();
  updateDrawerLocCount();
  perfMark(`${entry.file} ingested (${added.length} locations)`);
}

/* ============================================================================
 *  Every other store — the area around you first, the rest in the background
 * ============================================================================
 * The page used to download all 32,000 of them, about 1.6 MB, before it could draw one pin: 13-14
 * seconds on slow 4G. Now tools/build-regions.js splits them like the coffee shops, and:
 *   - index.html starts the download of the likely region before this script has even arrived
 *     (window.__storeFirst), so the first pins don't wait for a second round trip
 *   - the map loads the regions it shows, at any zoom
 *   - Bathroom Now, the Closest list, trips and links wait for the regions they need
 *   - once pins are up, the rest of the country follows in the background, one region at a time.
 *     The passport, saved places and the counts want every store, and it keeps a road trip
 *     working with no signal. Not on data saver or 2G: there only what is needed is fetched. */
var _storeRegionState = {};     // region -> 'loading' | 'loaded' | 'failed'
var _storeRegionPromise = {};   // region -> Promise that settles when the region is ingested
var _storeChains = null;        // Set of registry keys delivered by the store regions
var _storeFailedAt = {};       // region -> when it last failed, so panning with no signal doesn't hammer it
var _storesAllDone = null;      // Promise: the background load has been through every region
function storeManifest(){
  const m = window.storeRegionManifest;
  return Array.isArray(m) ? m : [];
}
function isStoreChain(key){
  if(!_storeChains){
    _storeChains = new Set();
    storeManifest().forEach(e => Object.keys(e.counts || {}).forEach(k => _storeChains.add(k)));
  }
  return _storeChains.has(key);
}
// Places listed in the manifest but not here yet, for the coverage numbers. `keep` picks chains.
function pendingStoreCount(keep){
  return storeManifest().reduce((n, e) => _storeRegionState[e.region] === 'loaded' ? n
    : n + Object.keys(e.counts || {}).reduce((a, k) => a + (!keep || keep(k) ? e.counts[k] : 0), 0), 0);
}
function storesPending(){ return storeManifest().some(e => _storeRegionState[e.region] !== 'loaded'); }
function loadStoreRegion(entry){
  const st = _storeRegionState[entry.region];
  if(st === 'loaded' || st === 'loading') return _storeRegionPromise[entry.region];
  _storeRegionState[entry.region] = 'loading';
  _storeRegionPromise[entry.region] = new Promise(resolve => {
    const done = () => {
      _storeRegionState[entry.region] = 'loaded';
      try{ ingestCafeRecords(entry); }catch(e){ console.error('store region ingest failed', entry.region, e); }
      resolve(true);
    };
    const failed = () => {
      _storeRegionState[entry.region] = 'failed';   // the next need, a later pan or coming back online tries again
      _storeFailedAt[entry.region] = Date.now();
      console.warn('store region failed to load:', entry.file);
      resolve(false);
    };
    // Started by index.html: wait for that download instead of starting a second one.
    const first = (window.__storeFirst || {})[entry.region];
    if(first && first.state !== 'failed'){
      delete window.__storeFirst[entry.region];
      if(first.state === 'loaded') done(); else { first.done = done; first.failed = failed; }
      return;
    }
    const s = document.createElement('script');
    s.src = entry.file;
    s.async = true;
    s.onload = done;
    s.onerror = failed;
    document.head.appendChild(s);
  });
  return _storeRegionPromise[entry.region];
}
/* The store regions around a point. Where nothing is mapped within `miles` (rural West), look
 * further out: the nearest store may be in the next region, and "no bathrooms" would be wrong. */
function storeRegionsNear(lat, lng, miles){
  const manifest = storeManifest();
  if(!manifest.length || !isFinite(lat) || !isFinite(lng)) return [];
  for(const reach of [miles || 25, 60, 150]){
    const cells = cafeCellsAround(Number(lat), Number(lng), reach, manifest[0].grid);
    const hit = manifest.filter(e => e.cells.some(c => cells.has(c)));
    if(hit.length) return hit;
  }
  return [];
}
function maybeLoadStoreRegions(){
  const manifest = storeManifest();
  if(!manifest.length || typeof map === 'undefined' || !map.getBounds) return;
  if(manifest.every(e => _storeRegionState[e.region] === 'loaded')) return;
  const cells = viewportCells(manifest[0].grid);       // null: zoomed out over much of the country
  for(const e of manifest){
    if(Date.now() - (_storeFailedAt[e.region] || 0) < 20000) continue;
    if(!cells || e.cells.some(c => cells.has(c))) loadStoreRegion(e);
  }
}
/* The rest of the country, one region at a time so the phone stays responsive between them. */
function loadRemainingStores(){
  if(_storesAllDone) return _storesAllDone;
  const rest = () => storeManifest().filter(e => _storeRegionState[e.region] !== 'loaded');
  _storesAllDone = (async () => {
    for(let round = 0; round < 2 && rest().length; round++){
      if(round) await new Promise(r => setTimeout(r, 8000));   // a failed one gets a second chance
      for(const e of rest()){
        await loadStoreRegion(e);
        await new Promise(r => window.requestIdleCallback ? requestIdleCallback(r, { timeout: 1500 }) : setTimeout(r, 250));
      }
    }
    if(rest().length){ _storesAllDone = null; return; }
    try{ window.dispatchEvent(new Event('allStoresLoaded')); }catch(e){}
    perfMark('all stores loaded');
  })();
  return _storesAllDone;
}
/* Waits for the background load, for things that name a store from anywhere (the latest rating).
 * On data saver nothing is downloading, so it doesn't start 1.6 MB for a line of text. */
function whenStoresLoaded(ms){
  if(!storesPending() || connectionIsConstrained()) return Promise.resolve();
  return Promise.race([new Promise(r => window.addEventListener('allStoresLoaded', r, { once: true })), new Promise(r => setTimeout(r, ms))]);
}
/* Remembers which region someone uses the app in, by name only and only on this phone, so the next
 * visit starts with it. */
function rememberStoreRegion(lat, lng){
  const near = storeRegionsNear(lat, lng, 1)[0];
  if(near) try{ localStorage.setItem('brRegion', near.region); }catch(e){}
}

// Every grid cell within `miles` of a point. Same packing as viewportCells and the build script.
function cafeCellsAround(lat, lng, miles, g){
  const latOff = Math.ceil(90 / g), lngOff = Math.ceil(180 / g), stride = Math.round(360 / g) + 2;
  const dLat = miles / 69;
  const dLng = miles / Math.max(1, 69 * Math.cos(lat * Math.PI / 180));
  const out = new Set();
  for(let la = Math.floor((lat - dLat) / g); la <= Math.floor((lat + dLat) / g); la++)
    for(let ln = Math.floor((lng - dLng) / g); ln <= Math.floor((lng + dLng) / g); ln++)
      out.add((la + latOff) * stride + (ln + lngOff));
  return out;
}

// Settles when every given load has finished, or after `ms`, whichever is first — an answer a
// little less complete beats a Bathroom Now button that hangs on a slow connection.
function cafeWait(promises, ms){
  if(!promises.length) return Promise.resolve();
  return Promise.race([Promise.all(promises), new Promise(r => setTimeout(r, ms))]);
}

// Load every region with a store within `miles` of the point.
function ensureCafeRegionsNear(lat, lng, miles, ms){
  const manifest = cafeManifest();
  if(!manifest.length || !isFinite(lat) || !isFinite(lng)) return Promise.resolve();
  const cells = cafeCellsAround(Number(lat), Number(lng), miles || 25, manifest[0].grid);
  const loads = manifest
    .filter(e => e.cells.some(c => cells.has(c)))
    .map(e => loadCafeRegion(e, true));
  return cafeWait(loads, ms || 4000);
}

/* Load the regions a set of points touches (a trip route, resampled): stores, coffee shops and, unless
 * they are switched off or the connection is on data saver, public restrooms. */
function ensureStopRegionsForPoints(points, ms){
  if(!points.length) return Promise.resolve();
  const loads = [];
  [[cafeManifest(), e => loadCafeRegion(e, true)], [storeManifest(), loadStoreRegion]].forEach(([manifest, fetchIt]) => {
    if(!manifest.length) return;
    const cells = new Set();
    points.forEach(p => cafeCellsAround(p.lat, p.lng, 3, manifest[0].grid).forEach(c => cells.add(c)));
    manifest.filter(e => e.cells.some(c => cells.has(c))).forEach(e => loads.push(fetchIt(e)));
  });
  if(!disabledChains.has('usPublic') && !connectionIsConstrained()) points.forEach(p => publicRegionsNear(p.lat, p.lng, 3).forEach(e => loads.push(loadPublicRegion(e, true))));
  return cafeWait(loads, ms || 8000);
}

function ensureAllCafeRegions(ms){
  return cafeWait(cafeManifest().map(e => loadCafeRegion(e, true)), ms || 10000);
}

/* ---- All the layers together ----
 * Anything that asks "what is near this point?" needs the public restrooms as well as the coffee
 * shops. Bathroom Now and the Closest list used to wait only for the coffee shops, and the map
 * opens on Albany, so the first tap anywhere else left the public restrooms out (Moab was sent
 * 0.5 mi with one 0.1 mi away). `var`s for the same reason as the cafe state above: a ?loc= link
 * reads them during startup. */
var publicRegionState = {};      // region -> 'loading' | 'loaded' | 'failed'
var _publicRegionPromise = {};   // region -> Promise that settles when the region is ingested
function publicManifest(){
  const m = window.publicToiletManifest;
  return Array.isArray(m) ? m : [];
}
function publicRegionsNear(lat, lng, miles){
  const manifest = publicManifest();
  if(!manifest.length || !isFinite(lat) || !isFinite(lng)) return [];
  const cells = cafeCellsAround(Number(lat), Number(lng), miles || 25, manifest[0].grid);
  return manifest.filter(e => e.cells.some(c => cells.has(c)));
}
/* The regions around a point, every layer at once, so the slowest is the wait and not the sum. The
 * coffee shops and public restrooms get `ms`; the stores get longer, because an answer without them
 * is not a slightly less complete answer, it is a wrong one. A person who switched public restrooms off doesn't download them,
 * except to open a link to one. A tap is an explicit ask, so data-saver is no reason to skip it. */
function ensureRegionsNear(lat, lng, miles, ms, force){
  const loads = [ensureCafeRegionsNear(lat, lng, miles, ms),
    cafeWait(storeRegionsNear(lat, lng, miles).map(loadStoreRegion), Math.max(ms || 0, STORE_WAIT_MS))];
  if(force || !disabledChains.has('usPublic'))
    loads.push(cafeWait(publicRegionsNear(lat, lng, miles).map(e => loadPublicRegion(e, true)), ms || 4000));
  return Promise.all(loads);
}
var STORE_WAIT_MS = 20000;
/* What is missing from the picture around a point, or along a list of points: which layers have a
 * region there that isn't here, and whether it is still coming or didn't make it. null when everything
 * that should count is loaded. An answer built on less than everything always says so (gapNoteHtml),
 * because "closest" quietly means "closest of what loaded". */
function regionGaps(points, miles){
  const need = { stores: new Set(), coffee: new Set(), public: new Set() };
  for(const p of [].concat(points)){
    (miles < 25 ? regionsTouching(storeManifest(), p, miles) : storeRegionsNear(p.lat, p.lng, miles)).forEach(e => need.stores.add(e.region));
    regionsTouching(cafeManifest(), p, miles).forEach(e => need.coffee.add(e.region));
    if(!disabledChains.has('usPublic')) publicRegionsNear(p.lat, p.lng, miles).forEach(e => need.public.add(e.region));
  }
  const state = { stores: _storeRegionState, coffee: _cafeRegionState, public: publicRegionState };
  const out = { failed: [], loading: [] };
  for(const k in need){
    const left = [...need[k]].filter(r => state[k][r] !== 'loaded');
    if(left.length) out[left.some(r => state[k][r] === 'loading') ? 'loading' : 'failed'].push(k);
  }
  return out.failed.length || out.loading.length ? out : null;
}
function regionsTouching(manifest, p, miles){
  if(!manifest.length || !isFinite(p.lat) || !isFinite(p.lng)) return [];
  const cells = cafeCellsAround(Number(p.lat), Number(p.lng), miles, manifest[0].grid);
  return manifest.filter(e => e.cells.some(c => cells.has(c)));
}
const GAP_WORDS = { stores: 'stores', coffee: 'coffee shops', public: 'public restrooms' };
function gapText(gaps, where){
  const list = k => { const w = gaps[k].map(x => GAP_WORDS[x]); return w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] : w[0]; };
  const cap = t => t[0].toUpperCase() + t.slice(1);
  if(gaps.failed.length) return isOffline() ? `You\u2019re offline, and the ${list('failed')} ${where} aren\u2019t saved on this phone. There may be somewhere closer.`
    : `${cap(list('failed'))} ${where} didn\u2019t load. There may be somewhere closer.`;
  return `${cap(list('loading'))} ${where} are still loading.`;
}
function gapNoteHtml(gaps, where, button){
  return gaps ? `<div class="nearest-alert"><span>${escapeHtml(gapText(gaps, where))} ${button}</span></div>` : '';
}
/* Ids alone. A coffee-shop id names its chain. Any other id may be a store that hasn't arrived, and
 * an OpenStreetMap id may also be a nationwide public restroom. */
function maybePublicId(id){ return /^(node|way|relation)__/.test(String(id || '')); }
function mayBeUnloaded(id){
  if(locationsById[id]) return false;
  if(isLazyCafeId(id)) return pendingCafeCount() > 0;
  if(storesPending()) return true;
  return maybePublicId(id) && publicManifest().some(e => publicRegionState[e.region] !== 'loaded');
}
/* Load until these ids are found. The id doesn't say where a place is. The store regions are small, so
 * all are fetched at once; the public ones are big and go one at a time. Both stop as soon as every id
 * is in hand. Links shared since
 * v2.90.2 carry the area (&at=) and never need this. */
async function ensurePlacesLoaded(ids, ms){
  const until = Date.now() + (ms || 10000);
  if(ids.some(id => !locationsById[id] && isLazyCafeId(id))) await ensureAllCafeRegions(ms || 10000);
  const lost = () => ids.some(id => !locationsById[id] && !isLazyCafeId(id));
  if(lost() && storesPending()){
    await new Promise(resolve => {
      const loads = storeManifest().map(loadStoreRegion);
      loads.forEach(p => p.then(() => { if(!lost()) resolve(); }));
      cafeWait(loads, until - Date.now()).then(resolve);
    });
  }
  for(const e of publicManifest()){
    if(!ids.some(id => !locationsById[id] && maybePublicId(id) && !isLazyCafeId(id))) return;
    const left = until - Date.now();
    if(left <= 0) return;
    if(publicRegionState[e.region] !== 'loaded') await cafeWait([loadPublicRegion(e, true)], left);
  }
}
/* Two pins for one store get merged, and links, saved places and guide pages can still name the one that
 * went. regions/moved-ids.json ({old id: new id}, tools/build-regions.js) is fetched only when an id
 * isn't found. */
let _movedP = null;
/* The map link for a place. It carries the place's area, to about half a mile, so whoever opens it
 * fetches that one region. It is the place's position, never the sender's. */
function movedIds(){
  return _movedP || (_movedP = fetch('regions/moved-ids.json').then(r => r.ok ? r.json() : {}).catch(() => { _movedP = null; return {}; }));
}
function mapLinkFor(loc){
  const at = loc.lat && loc.lng && isFinite(loc.lat) && isFinite(loc.lng) ? `&at=${Number(loc.lat).toFixed(2)},${Number(loc.lng).toFixed(2)}` : '';
  return `${location.origin}${location.pathname}?loc=${encodeURIComponent(loc.id)}${at}`;
}

// Map-driven loading: only at street zoom, where these pins are allowed to draw at all.
function maybeLoadCafeRegions(){
  const manifest = cafeManifest();
  if(!manifest.length) return;
  if(typeof map === 'undefined' || !map.getBounds) return;
  if(map.getZoom() < METRO_MIN_ZOOM - 1) return;
  if(![..._cafeLazyChainsOrInit()].some(k => !disabledChains.has(k))) return;   // all switched off
  if(connectionIsConstrained()) return;
  if(manifest.every(e => _cafeRegionState[e.region])) return;
  const cells = viewportCells(manifest[0].grid);
  if(!cells) return;
  for(const e of manifest){
    if(!_cafeRegionState[e.region] && e.cells.some(c => cells.has(c))) loadCafeRegion(e, false);
  }
}
function _cafeLazyChainsOrInit(){ isLazyCafeChain(''); return _cafeLazyChains; }

/* THE public-restroom predicate. Every behaviour that treats a public restroom differently from
 * a store routes through this one test, so the four data sets (NYC, Boston, NY state,
 * nationwide) cannot drift apart again: popup choice, question list, drawer bucket, zoom gate
 * and foot-mode visibility all ask the same question of the same flag. */
function isPublicRestroomChain(key){
  return !!(CHAIN_REGISTRY[key] && CHAIN_REGISTRY[key].layer === 'public');
}

function chainFor(loc){
  return CHAIN_REGISTRY[(loc && loc.chain) || DEFAULT_CHAIN_KEY] || CHAIN_REGISTRY[DEFAULT_CHAIN_KEY];
}

// Merge every chain's data file into one flat list, stamping each location
// with its chain key (unless a location already sets its own — lets one file
// hold a mixed bag later on if that's ever useful).
let seedLocations = [];
Object.keys(CHAIN_REGISTRY).forEach(chainKey => {
  const source = window[CHAIN_REGISTRY[chainKey].dataVar] || [];
  source.forEach(loc => { if(!loc.chain) loc.chain = chainKey; });
  seedLocations = seedLocations.concat(source);
});

const locationsById = {};
seedLocations.forEach(loc => { locationsById[loc.id] = loc; });
perfMark('location data merged (' + seedLocations.length + ' locations)');

/* A chain's usual hours, for a HINT on its stores that have no hours of their own: "Hours unknown ·
 * most Speedway stores are open 24/7". Display only: the store's own hours stay unknown, so it never
 * counts as open. Counted over every store in the country by tools/build-regions.js, which has the rule. */
function chainUsualHours(chainKey){ return (window.chainUsualHoursData || {})[chainKey] || null; }
/* "most Speedway stores are open 24/7", or null. Only for a place with no hours at all. */
function usualHoursHint(loc){
  if(!loc || todayHrsString(loc) || hasPerDayHours(loc)) return null;
  const v = chainUsualHours(loc.chain);
  if(!v) return null;
  const name = (CHAIN_REGISTRY[loc.chain] && CHAIN_REGISTRY[loc.chain].name) || 'chain';
  if(v === '24') return `most ${name} stores are open 24/7`;
  const q = v.split('-').map(n => parseInt(n, 10));
  return `most ${name} stores are open ${formatTime12h(q[0])} – ${formatTime12h(q[1])}`;
}

// Total location count shown in the menu (hamburger) drawer footer, above the version.
/* A FUNCTION now, for two reasons that arrived together with the nationwide data:
 *
 * 1. "Pit stops" was everything-not-metro, which was true while non-metro meant gas stations.
 *    With 61,788 public restrooms outside the metro group, that line would have read
 *    "Pit stops: 90,000" — off by a factor of three, in the one place the app states its own
 *    coverage. Public restrooms get their own line, counted by the same bucket the drawer's
 *    group switches use, so the numbers and the switches can never describe different worlds.
 *
 * 2. Region files arrive AFTER startup. A count computed once at parse time goes stale the
 *    moment the first region loads, so ingestPublicRegion re-calls this. The per-metro café
 *    lines survive via each chain's metro tag — public restrooms no longer carry one. */
function updateDrawerLocCount(){
  const el = document.getElementById('drawerLocCount');
  if(!el) return;
  /* Three lines, no per-city breakdown. The NYC/Boston lines earned their place while those
   * cities held the app's only public restrooms; with restrooms moved to their own line, the
   * city numbers shrank to café counts — trivia in the one place the app states its coverage,
   * and an implicit claim that two cities are special in a nationwide app. City cafés roll into
   * one line; the registry's per-chain metro tags stay, so a breakdown can return if metro
   * coverage ever becomes a story worth telling again. */
  /* Regions are fetched on demand, so seedLocations holds only what has been panned near. The
   * footer is the one place the app states its coverage, and stating "28,074 locations mapped"
   * when the data files ship 84,079 is simply wrong — it describes this session's download
   * history rather than the map.
   *
   * The manifest already carries a per-region count, written by build-public-toilets.js, so the
   * unloaded remainder is knowable without fetching anything. */
  let pit = 0, pub = 0, cafe = 0;
  seedLocations.forEach(l => {
    const key = l.chain || DEFAULT_CHAIN_KEY;
    const bucket = chainBucket(key);
    if(bucket === 'public'){ pub++; return; }
    if(bucket === 'city'){ cafe++; return; }
    pit++;
  });
  pub += pendingPublicCount();
  cafe += pendingCafeCount() + pendingStoreCount(k => chainBucket(k) === 'city');
  pub += pendingStoreCount(k => chainBucket(k) === 'public');
  pit += pendingStoreCount(k => !['city', 'public'].includes(chainBucket(k)));
  const total = pit + pub + cafe;
  const lines = [`Pit stops: ${pit.toLocaleString()}`,
    `Public restrooms: ${pub.toLocaleString()}`,
    `Coffee shops: ${cafe.toLocaleString()}`];
  el.innerHTML = `${total.toLocaleString()} locations mapped` +
    `<span class="d-count-breakdown">${lines.join('<br>')}</span>`;
}
/* Records in regions that have not been downloaded in this session. Counted from the manifest
 * rather than fetched — 18 MB of location files to make a footer accurate would be an absurd
 * trade, and the number is baked at build time precisely so it can be read cheaply.
 *
 * A region already loaded is excluded, or its records would be counted twice: once in
 * seedLocations and once here. */
function pendingPublicCount(){
  try{
    const manifest = window.publicToiletManifest;
    if(!Array.isArray(manifest)) return 0;
    return manifest.reduce((n, e) =>
      n + ((publicRegionState[e.region] === 'loaded') ? 0 : (e.count || 0)), 0);
  }catch(e){ return 0; }
}

/* Deferred to the next tick ON PURPOSE. chainBucket reads TRAVEL_CENTER_KEYS, a `const`
 * declared a few hundred lines below — function declarations hoist but consts do not, so a
 * synchronous call here dies in the temporal dead zone and takes the whole script with it.
 * setTimeout(0) runs after the full script has evaluated, when every const exists. */
setTimeout(updateDrawerLocCount, 0);

// Theme: defaults to the phone's system light/dark setting, but a manual toggle overrides it
function applyTheme(theme){
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('themeToggle');
  if(btn){
    /* The row reads "Dark mode", so the switch is ON when the theme IS dark. It previously said
     * "Appearance" and lit up for LIGHT — a switch whose label named a category rather than a
     * state, so there was no way to tell what "on" meant without flipping it. Naming the state
     * is what makes the switch answerable at a glance.
     *
     * Note the polarity: this is deliberately the inverse of what it used to be. */
    const isDark = theme !== 'light';
    btn.classList.toggle('on', isDark);
    btn.setAttribute('aria-pressed', String(isDark));
  }
  if(typeof setMapTilesForTheme === 'function') setMapTilesForTheme(theme);
  /* The second theme control (the account sheet's Light/Dark pair) is gone — one setting, one
   * switch, nothing to mirror. */
}
document.getElementById('themeToggle').addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'light' ? 'dark' : 'light';
  localStorage.setItem('theme', next);
  applyTheme(next);
});

// Looks — Settings ▸ App preferences ▸ Looks. Purely cosmetic and saved per device, next to
// Dark mode, and every look has a light and a dark version that follow that switch. The <head>
// script already applied the saved choice before first paint (keep its allow-list in step with
// SKINS); this block renders the rows, syncs the switches and flips them. One look at a time.
//
// Three kinds:
//   always    — open to every signed-in person ('vice' is TEMPORARY, see the top of vice.css)
//   unlock    — earned from the passport stats. checkAndUnlockAchievements() feeds the live
//               stats in through updateSkinUnlocks(); an unlock is remembered in localStorage
//               so it never re-locks while stats are loading, offline, or on a later visit.
//   seasonal  — open to everyone during its months, hidden outside them. If it is on when the
//               season ends, the <head> script quietly drops back to Classic.
const TILE_ICONS = {
  vice:      '<path d="M5 15a7 7 0 0114 0" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 15h18M6 18.5h12M9 21.5h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  highway:   '<rect x="3" y="4" width="18" height="11" rx="2" stroke="currentColor" stroke-width="2"/><path d="M12 12.5V7m0 0l-2.4 2.4M12 7l2.4 2.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  diner:     '<path d="M6 10h12l-1.2 9.2a1.6 1.6 0 01-1.6 1.4H8.8a1.6 1.6 0 01-1.6-1.4L6 10z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M5 10h14M13 10l2-7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  truckstop: '<path d="M2.5 6h11v9h-11zM13.5 9h4l3 3.2V15h-7" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="6.5" cy="17.2" r="1.8" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="17.2" r="1.8" stroke="currentColor" stroke-width="1.8"/>',
  /* A calendar with a star: the look is about the date, not any one season. */
  frost:     '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5" stroke="currentColor" stroke-width="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 11.8l1.1 2.2 2.4.35-1.75 1.7.42 2.4L12 17.3l-2.17 1.15.42-2.4-1.75-1.7 2.4-.35z" fill="currentColor"/>',
};
const SKINS = [
  { id:'vice',      name:'Neon sunset', blurb:'Night drive, sunset glow', kind:'always' },
  { id:'highway',   name:'Rest stop',   blurb:'Interstate green',         kind:'unlock',
    stat:'bathroomRatedCount', need:10, goal:n => `Rate ${n} bathroom${n === 1 ? '' : 's'}`, emoji:'\u{1F6E3}️' },
  { id:'diner',     name:'Retro diner', blurb:'Cherry red and checkerboard', kind:'unlock',
    stat:'chainCount', need:5, goal:n => `Rate at ${n} different chain${n === 1 ? '' : 's'}`, emoji:'\u{1F354}' },
  { id:'truckstop', name:'Truck stop',  blurb:'Amber dash lights',         kind:'unlock',
    stat:'stateCount', need:3, goal:n => `Rate in ${n} state${n === 1 ? '' : 's'}`, emoji:'\u{1F69A}' },
  /* Year-round now. The look itself follows the calendar — winter / spring / summer / fall and
   * the holidays — from data-season and data-holiday, which the <head> script sets from the
   * date. The id stays 'frost' so anyone who already had it on keeps it. */
  { id:'frost',     name:'Seasonal', blurb:'Changes with the seasons and holidays', kind:'always' },
];
let _skinStats = null;    // latest passport stats, for the locked rows' progress counters
function loadSkinUnlocks(){ try{ return JSON.parse(localStorage.getItem('skinUnlocks') || '{}') || {}; }catch(e){ return {}; } }
function saveSkinUnlocks(u){ try{ localStorage.setItem('skinUnlocks', JSON.stringify(u)); }catch(e){} }
function skinInSeason(sk){ return sk.kind !== 'seasonal' || sk.months.includes(new Date().getMonth()); }
function skinAvailable(sk){
  if(sk.kind === 'always') return true;
  if(sk.kind === 'seasonal') return skinInSeason(sk);
  return !!loadSkinUnlocks()[sk.id];
}
function setSkin(name){
  if(name) document.documentElement.setAttribute('data-skin', name);
  else document.documentElement.removeAttribute('data-skin');
  try{ localStorage.setItem('skin', name || 'classic'); }catch(e){}
  renderLooks();
}
function renderLooks(){
  const list = document.getElementById('looksList');
  if(!list) return;
  const cur = document.documentElement.getAttribute('data-skin');
  const curLabel = document.getElementById('looksCurrent');
  if(curLabel){
    const curSk = SKINS.find(s => s.id === cur);
    curLabel.textContent = curSk ? curSk.name : 'Classic';
  }
  list.innerHTML = SKINS.filter(skinInSeason).map(sk => {
    const open = skinAvailable(sk);
    const on = open && cur === sk.id;
    let desc = sk.blurb, lock = '';
    if(!open){
      const have = (_skinStats && _skinStats[sk.stat]) || 0;
      desc = `${sk.goal(sk.need)} to unlock`;
      lock = `<span class="skin-lock"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2" stroke="currentColor" stroke-width="1.6"/></svg>${Math.min(have, sk.need)}/${sk.need}</span>`;
    }else if(sk.kind === 'unlock'){
      desc = `Unlocked — ${sk.blurb.charAt(0).toLowerCase()}${sk.blurb.slice(1)}`;
    }
    return `<button type="button" class="ss-row look-row${open ? '' : ' is-locked'}${on ? ' on' : ''}" data-skin-id="${sk.id}"
        aria-pressed="${on}" aria-disabled="${!open}">
      <span class="ss-tile" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none">${TILE_ICONS[sk.id] || ''}</svg></span>
      <span class="ss-main"><span class="ss-lab">${sk.name}</span><span class="ss-desc">${desc}</span></span>
      ${lock}<span class="d-switch"><b></b></span>
    </button>`;
  }).join('');
}
(function(){
  const list = document.getElementById('looksList');
  if(!list) return;
  // Settings ▸ App preferences ▸ Looks opens and closes like a drop-down.
  const toggle = document.getElementById('looksToggle');
  const section = document.getElementById('looksSection');
  if(toggle && section){
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      section.hidden = !open;
    });
  }
  list.addEventListener('click', e => {
    const row = e.target.closest('.look-row');
    if(!row) return;
    const sk = SKINS.find(s => s.id === row.dataset.skinId);
    if(!sk) return;
    if(!skinAvailable(sk)){
      // Locked: a nudge rather than a dead button.
      const n = Math.max(0, sk.need - ((_skinStats && _skinStats[sk.stat]) || 0));
      showAchievementToast({ icon: '\u{1F512}', title: `${sk.name} look`, name: `${sk.goal(n)} more to unlock it` });
      return;
    }
    setSkin(document.documentElement.getAttribute('data-skin') === sk.id ? null : sk.id);
  });
  renderLooks();
})();

/* Called with the achievement stats every time they are recomputed. Unlocks once, celebrates
 * once per look, and never takes an unlock away. */
function updateSkinUnlocks(stats){
  _skinStats = stats || null;
  const u = loadSkinUnlocks();
  let changed = false;
  SKINS.forEach(sk => {
    if(sk.kind !== 'unlock' || u[sk.id]) return;
    if(((stats && stats[sk.stat]) || 0) >= sk.need){
      u[sk.id] = Date.now();
      changed = true;
      showAchievementToast({ icon: sk.emoji, title: 'New look unlocked!',
        name: `${sk.name} — turn it on in Settings › Looks` });
      try{ if(typeof gtag === 'function') gtag('event', 'skin_unlock', { skin: sk.id }); }catch(e){}
    }
  });
  if(changed) saveSkinUnlocks(u);
  renderLooks();
}

// (The old always-rendered legend was replaced by the chain key — see the Chain key module
// further down, which renders the same swatches as tappable filter rows.)

const map = L.map('map', {
  zoomControl: false,
  maxZoom: 19,
  // One-handed zoom (double-tap + drag up/down, Google Maps style) via the DoubleTapDragZoom
  // plugin. The option is simply ignored if the plugin script failed to load, so the map still
  // works normally without it.
  doubleTapDragZoom: 'center',
  doubleTapDragZoomOptions: { reverse: true }   // drag DOWN = zoom in (Google Maps direction)
}).setView([42.65123, -73.75176], 12);
// Zoom buttons removed — pinch and double-tap-drag cover zooming, and the rail stays clear.

// Marker clustering (re-added, Option A: clustering owns all markers; the old viewport
// add/remove culling was removed so the two systems can't fight — that conflict was the likely
// cause of the earlier Android races). Guardrails against the bugs seen last time:
//  - maxZoom set explicitly to match the map/tile maxZoom (fixes the old "maxZoom error")
//  - disableClusteringAtZoom: at close zoom pins render individually, skipping the spiderfy /
//    zoomToShowLayer code paths that caused races
//  - spiderfy disabled and animations off for stability on older devices
/* A name for every pin and every bubble. Leaflet makes them focusable buttons but leaves them unnamed, so a
 * screen reader said "button, button, button". Set as each one is drawn, since a redraw makes a new
 * element. The spoken line is the one a sighted person gets: what, where, open or not, how it rates. */
function markerLabel(m){
  if(typeof m.getChildCount === 'function'){ const n = m.getChildCount(); return `${n} bathrooms here. Zoom in`; }
  const loc = m.locationData;
  if(!loc) return m._brLabel || '';
  const chain = (CHAIN_REGISTRY[loc.chain] || {}).name || '', name = loc.n && loc.n !== chain && !(loc.addr || '').startsWith(loc.n.split(',')[0]) ? loc.n : '';
  const state = pinOpenState(loc), sc = pinScore(loc.id);
  return [chain || 'Bathroom', name, loc.addr, state === 'closed' ? 'closed now' : state === 'unknown' ? 'hours unknown' : hoursAssumed(loc) ? 'likely open' : isLocationOpenNow(loc) === true ? 'open now' : '',
    sc ? `rated ${sc.r.toFixed(1)} of 5` : ''].filter(Boolean).join(', ');
}
{
  const draw = L.Marker.prototype._initIcon;
  L.Marker.include({ _initIcon(){
    draw.call(this);
    const el = this._icon;
    if(!el || !this.options.keyboard) return;
    let t = ''; try{ t = markerLabel(this); }catch(e){}       // the first pins are drawn before all of this file has run
    if(t) el.setAttribute('aria-label', t);
    else el.addEventListener('focus', () => { try{ el.setAttribute('aria-label', markerLabel(this) || 'Bathroom'); }catch(e){} });
  } });
}
const markerCluster = L.markerClusterGroup({
  maxClusterRadius: 55,
  disableClusteringAtZoom: 16,
  spiderfyOnMaxZoom: false,
  showCoverageOnHover: false,
  zoomToBoundsOnClick: true,
  animate: true,              // clusters expand/collapse with a modern animation
  animateAddingMarkers: false, // ...but don't animate bulk marker adds (that part is heavy)
  removeOutsideVisibleBounds: true,   // the plugin does its own viewport culling internally
  maxZoom: 19
});
map.addLayer(markerCluster);

/* Centre the open CARD on screen (Dave, Dec 2026), not the pin.
 *
 * The visible area is what lies between the header (and weekly recap pill) and the bottom of the
 * screen or the bottom button. The card's scroll area is capped so the whole card — tip
 * included — fits in that area, then the map pans so the card's middle sits at the area's
 * middle. The pin stays under the card's tip, so it ends up below centre by half the card.
 * Called on open and again after the card re-renders with its data, since its height changes. */
function positionSelectedMarker(marker, animate = false){
  if(!marker || !marker.isPopupOpen || !marker.isPopupOpen()){
    if(marker) requestAnimationFrame(() => { if(marker.isPopupOpen && marker.isPopupOpen()) positionSelectedMarker(marker, animate); });
    return;
  }
  const { top, bottom } = visibleMapBand();
  const MARGIN = 10;
  const pp = document.querySelector('.leaflet-popup');
  const inner = pp && pp.querySelector('.popup-inner');
  if(!pp || !inner) return;

  // 1. Cap the card so it fits: everything that is not the scroll area (padding, tip, the pin
  //    below the tip) is measured, and the scroll area gets the rest.
  const markerPx = map.latLngToContainerPoint(marker.getLatLng()).y + map.getContainer().getBoundingClientRect().top;
  const pr = pp.getBoundingClientRect(), ir = inner.getBoundingClientRect();
  const chrome = (markerPx - pr.top) - ir.height;          // card padding + tip + gap to the pin
  const room = (bottom - top) - 2 * MARGIN - chrome;
  document.documentElement.style.setProperty('--popup-room', Math.max(140, Math.round(room)) + 'px');

  // 2. Re-measure after the cap applies, then pan the card's middle to the band's middle.
  requestAnimationFrame(() => {
    const p2 = document.querySelector('.leaflet-popup');
    if(!p2) return;
    const r = p2.getBoundingClientRect();
    const pinY = map.latLngToContainerPoint(marker.getLatLng()).y + map.getContainer().getBoundingClientRect().top;
    const blockMid = (r.top + Math.max(r.bottom, pinY)) / 2;
    const dx = (r.left + r.right) / 2 - window.innerWidth / 2;
    const dy = blockMid - (top + bottom) / 2;
    if(Math.abs(dx) > 1 || Math.abs(dy) > 1) map.panBy([dx, dy], { animate });
  });
}

/* The strip of screen the map is actually visible in: below the header, above the bottom of
 * the visual viewport (and above the bottom button when it is showing). */
function visibleMapBand(){
  const mapRect = map.getContainer().getBoundingClientRect();
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  let bottom = Math.min(mapRect.bottom, vh);
  const btn = document.getElementById('locateBtn');
  if(btn){
    const br = btn.getBoundingClientRect();
    if(br.height > 0 && getComputedStyle(btn).display !== 'none' && br.top < bottom) bottom = br.top;
  }
  return { top: Math.max(mapRect.top, mapTopObstruction()), bottom };
}

/* Lowest on-screen bottom edge of whatever covers the top of the map: the header and, when
 * it is showing, the weekly recap pill. */
function mapTopObstruction(){
  let bottom = 0;
  ['#header', '#weeklyRecap'].forEach(sel => {
    const el = document.querySelector(sel);
    if(!el) return;
    const r = el.getBoundingClientRect();
    if(r.height > 0 && r.bottom > bottom && getComputedStyle(el).visibility !== 'hidden') bottom = r.bottom;
  });
  return bottom;
}


/* The pin the app was just asked to open (a /guide/ or shared link, Bathroom Now's "View pin",
 * a list row). It stays drawn whatever the filters say until its card closes. Without this, a
 * place that is closed right now (hidden by default) was added, then taken off again by the
 * filter pass the zoom kicks off, before its card could open: the map moved and no card showed
 * (Dunkin' 339 Southern Blvd at 1 AM; the 24-hour Speedway next door was fine). */
var _pinnedMarker = null;
map.on('popupclose', (e) => {
  if(!_pinnedMarker || (e.popup && e.popup._source !== _pinnedMarker)) return;
  _pinnedMarker = null;
  setTimeout(applyFilters, 0);   // let the normal filters have it back
});
function zoomToMarker(marker){
  if(!marker) return;
  _pinnedMarker = marker;

  // The marker's chain may currently be hidden by the Places filter (e.g. Bathroom Now
  // or a search result pointing at a location outside the selected chains). Force it
  // visible for this one lookup rather than silently failing to open — the normal filter
  // reasserts itself next time applyFilters() runs (e.g. any checkbox change).
  if(!markerCluster.hasLayer(marker)) markerCluster.addLayer(marker);

  // With clustering, a marker may be inside a cluster bubble at the current zoom — opening its
  // popup then would show nothing (the old "popup closes immediately" symptom). disableClustering-
  // AtZoom is 16, so we zoom to 16 FIRST (which declusters this marker), then open the popup once
  // it's individually on the map. Using the map's own 'moveend' (one-shot) avoids the plugin's
  // zoomToShowLayer race that caused trouble before.
  const openWhenReady = () => {
    if(!markerCluster.hasLayer(marker)) markerCluster.addLayer(marker);   // belt and braces, see _pinnedMarker
    marker.openPopup();
    positionSelectedMarker(marker, false);
  };
  map.setView(marker.getLatLng(), 16, { animate: false });
  // setView fires moveend synchronously here; open on the next tick so the cluster has settled.
  setTimeout(openWhenReady, 0);
}

/* ---------- Keyboard and screen reader ---------- */
/* One polite line for things that change without focus moving: a search under way, a list that filled in. */
function say(text){
  const el = document.getElementById('srStatus');
  if(!el) return;
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 60);       // the same words twice in a row are still news
}
/* The place card. Opened from the keyboard it takes focus, so the next Tab is inside it, and closing it
 * goes back to the pin or list it came from. Opened by touch nothing moves. */
var _focusCardFrom = null, _lastKeyAt = 0;
document.addEventListener('keydown', () => { _lastKeyAt = Date.now(); }, true);
document.addEventListener('pointerdown', () => { _lastKeyAt = 0; }, true);
map.on('popupopen', e => {
  const box = e.popup.getElement(), src = e.popup._source;
  if(!box || !src || !src.locationData) return;
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', markerLabel(src)); box.tabIndex = -1;
  if(!_focusCardFrom && Date.now() - _lastKeyAt < 1500) _focusCardFrom = document.activeElement === src._icon ? src : document.activeElement;
  if(_focusCardFrom) setTimeout(() => box.isConnected && box.focus({ preventScroll: true }), 60);
});
map.on('popupclose', e => {
  const back = _focusCardFrom; _focusCardFrom = null;
  if(!back) return;
  setTimeout(() => {
    const at = document.activeElement;
    if(at && at !== document.body && at.isConnected && !at.closest('.leaflet-popup')) return;     // they went somewhere themselves
    const el = back._icon || (back.isConnected ? back : null);
    (el && el.offsetParent !== null ? el : document.getElementById('listViewToggle')).focus({ preventScroll: true });
  }, 0);
});
/* Windows that cover the app: Tab stays inside, Escape closes, and focus goes in on opening and back on
 * closing. The settings sheet has its own (ssTrapTab), older than this. */
const MODALS = { accountPanel: '#accountClose', phoneCard: '#phoneClose', claimOverlay: '#claimClose', onboardingCard: '#onboardingClose', cardDropPrompt: null };
const shown = el => !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const tabbable = el => [...el.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter(x => !x.disabled && x.tabIndex >= 0 && shown(x) && !x.closest('[inert]'));
for(const id of Object.keys(MODALS)){
  const el = document.getElementById(id); if(!el) continue;
  let open = shown(el), from = null;
  const watch = new MutationObserver(() => {
    const now = shown(el);
    if(now === open) return;
    open = now;
    if(now){
      from = document.activeElement;
      setTimeout(() => { if(shown(el) && !el.contains(document.activeElement)){ el.tabIndex = -1; el.focus({ preventScroll: true }); } }, 80);
    } else if(from && from.isConnected && (document.activeElement === document.body || el.contains(document.activeElement))) from.focus({ preventScroll: true });
  });
  // The card itself, or the backdrop around it: either one can be what is shown and hidden.
  for(const x of [el, el.parentElement]) if(x && x !== document.body) watch.observe(x, { attributes: true, attributeFilter: ['class', 'hidden', 'style', 'aria-hidden'] });
}
document.addEventListener('keydown', e => {
  if(e.defaultPrevented || (e.key !== 'Tab' && e.key !== 'Escape')) return;
  const sheet = document.getElementById('settingsSheet');
  if(shown(sheet) || shown(document.getElementById('cantWait'))) return;
  const id = Object.keys(MODALS).reverse().find(k => shown(document.getElementById(k)));
  if(id){
    const el = document.getElementById(id);
    if(e.key === 'Escape'){ const x = MODALS[id] && el.querySelector(MODALS[id]); if(x){ e.preventDefault(); x.click(); } return; }
    const list = tabbable(el); if(!list.length) return;
    const first = list[0], last = list[list.length - 1], at = document.activeElement;
    if(e.shiftKey ? at === first || at === el || !el.contains(at) : at === last || !el.contains(at)){ e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    return;
  }
  if(e.key !== 'Escape' || /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) return;
  // What is on top, one at a time: the place card, the answer card, the list.
  if(document.querySelector('.leaflet-popup')){ map.closePopup(); return; }
  const now = document.getElementById('bathroom-now-close');
  if(shown(now)){ now.click(); return; }
  if(document.body.classList.contains('list-open')){ document.getElementById('listViewClose').click(); document.getElementById('listViewToggle').focus({ preventScroll: true }); }
});

// Register the service worker — required by Android/Chrome for "Add to Home Screen" to
// actually offer full app-like installation (not just a bookmark shortcut)
if('serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => {
      console.error('Service worker registration failed (site still works fine without it):', e);
    });
    setTimeout(warmOfflineCache, 8000);
    window.addEventListener('allStoresLoaded', () => setTimeout(warmOfflineCache, 2000));
  });
}

/* First visit, then no signal: the place data loaded on the first visit was fetched BEFORE the
 * service worker took control, so it never went into the offline cache — the app opened with
 * an empty map in a dead zone until the person had made a second visit online. A few seconds
 * after load, copy every same-origin data script this page already loaded into the app cache if
 * it is not there yet. Mostly served from the browser's HTTP cache, so it costs little. */
async function warmOfflineCache(){
  try{
    if(!window.caches || !navigator.serviceWorker || !navigator.serviceWorker.controller) {
      // Not controlled yet (very first load): try once more later.
      if(!warmOfflineCache._retried){ warmOfflineCache._retried = true; setTimeout(warmOfflineCache, 15000); }
      return;
    }
    const name = (await caches.keys()).filter(k => /^bathroomreport-v\d+$/.test(k)).sort((a, b) => parseInt(b.split('-v')[1], 10) - parseInt(a.split('-v')[1], 10))[0];
    if(!name) return;
    const cache = await caches.open(name), data = await caches.open('bathroomreport-data-v1');   // DATA_CACHE in sw.js
    const urls = [...new Set(performance.getEntriesByType('resource').map(e => e.name)
      .filter(u => u.startsWith(location.origin) && /(-locations\.js|\/regions\/[^/]+\.js|-(regions|toilets)-manifest\.js|hours(-osm)?\.js)(\?|$)/.test(u)))];
    for(const u of urls){
      const path = new URL(u).pathname, isData = /-manifest\.js$|hours/.test(path) === false;
      const box = isData ? data : cache;
      if(await box.match(isData ? path : u)) continue;
      try{
        const r = await fetch(u);
        if(r.status !== 200) continue;
        await box.put(isData ? path : u, r);
        if(isData) await box.put('/__at' + path, new Response(String(Date.now())));
      }catch(e){ /* offline, gone, or the phone is full: next visit */ }
    }
  }catch(e){ /* best effort */ }
}

// Safety net: recalculate map size whenever the viewport or layout might have changed
window.addEventListener('resize', () => map.invalidateSize());
window.addEventListener('orientationchange', () => setTimeout(() => map.invalidateSize(), 200));
setTimeout(() => map.invalidateSize(), 300); // catch any late layout shifts right after load

// Hide the floating buttons while a popup is open so they never overlap its content
map.on('popupopen', () => {
  document.body.classList.add('popup-open');   // CSS hides the right rail and bottom button (their own rules use !important)
  document.getElementById('locateBtn').style.display = 'none';
  document.getElementById('nearestInfo').style.display = 'none';
  document.getElementById('missingBtn').style.display = 'none';
  document.getElementById('missingPanel').classList.remove('show');
  document.getElementById('topLeftControls').style.display = 'none';
  document.getElementById('openNowToggle').style.display = 'none';
  document.getElementById('listViewToggle').style.display = 'none';
  /* The passport entry is a sheet row now, not a drawer button. Guarded because these
   * hide/show routines chain several unguarded lookups — one null throws and silently abandons
   * every line after it. */
  document.getElementById('ssPassportRow')?.style.setProperty('display', 'none');
  document.getElementById('whereAmIBtn').style.display = 'none';
});
map.on('popupclose', () => {
  document.body.classList.remove('popup-open');
  // Clear per-visit question state so reopening any pin computes a fresh visit (a new set of
  // up-to-4, including "not sure" trickle-back). Only one popup is open at a time, so clearing
  // all of it here is safe.
  for(const k in visitQuestions) delete visitQuestions[k];
  for(const k in visitCursor) delete visitCursor[k];
  document.getElementById('locateBtn').style.display = '';
  document.getElementById('missingBtn').style.display = '';
  document.getElementById('topLeftControls').style.display = '';
  document.getElementById('openNowToggle').style.display = '';
  document.getElementById('listViewToggle').style.display = '';
  document.getElementById('ssPassportRow')?.style.removeProperty('display');
  document.getElementById('whereAmIBtn').style.display = '';
});

// Two tile sources now: satellite imagery for light mode, street map (with a CSS invert
// trick) for dark mode. OpenStreetMap doesn't offer imagery itself, so satellite comes from
// Esri's free, no-API-key World Imagery service — long-established and widely used, though
// it is a second external dependency worth keeping in mind if tiles ever fail to load.
// Single tile source (the one we know reliably works) — dark mode is done with a CSS
// color-invert trick on the tile layer itself, rather than depending on a second external
// tile server. (We tried Esri satellite imagery for light mode, but it turned out to have
// the same reliability problem as the CARTO dark tiles did earlier — Esri increasingly
// requires a developer account/API key for consistent free access.)
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap contributors</a>',
  maxZoom: 19
}).on('tileerror', () => { if(isOffline() && !_tilesMissing){ _tilesMissing = true; syncOfflineBar(); } }).addTo(map);

function setMapTilesForTheme(theme){
  const mapEl = document.getElementById('map');
  if(theme === 'light'){
    mapEl.classList.remove('dark-map-tiles');
  } else {
    mapEl.classList.add('dark-map-tiles');
  }
}

// Now that map + tiles exist, apply the actual initial theme (this triggers the right tile set too)
(function(){
  const saved = localStorage.getItem('theme');
  applyTheme(saved || 'light');   // Light mode is the default for first-time visitors
})();

let ratingsCache = {};
/* Declared up here, not with the code that uses them: pins are drawn (makeIcon) and the map
 * filtered (applyFilters) during startup, long before that code is reached — a `let` there
 * would be in its temporal dead zone and stop the whole script. See "Map summary" below. */
let _pins = {};
const SCORE_STALE_MS = 180 * 864e5;
try{ const c = JSON.parse(localStorage.getItem('brPins') || 'null'); if(c && c.l && typeof c.l === 'object') _pins = c.l; }catch(e){}
const MUST_HAVES = [
  { key:'open',       label:'Open now' },
  { key:'walkin',     label:'Walk right in' },
  { key:'wheelchair', label:'\u267F Wheelchair' },
  { key:'changing',   label:'Changing table' },
  /* Showers — for truck stops. Set only where the chain's own store data lists them
   * (tools/atp-amenity.js), or where visitors or OpenStreetMap say so. */
  { key:'showers',    label:'Showers' },
  { key:'good',       label:'4\u2605 and up' },
];
let mustHaves = new Set();
/* These work signed out: they are needs. The rest of the row comes with an account. */
const MUST_HAVES_PUBLIC = new Set(['open', 'wheelchair', 'changing', 'showers']);
function activeMustHaves(){
  if(isLoggedIn()) return [...mustHaves];
  return [...mustHaves].filter(k => MUST_HAVES_PUBLIC.has(k));
}
try{ const a = JSON.parse(localStorage.getItem('brMust') || '[]'); if(Array.isArray(a)) a.forEach(k => { if(MUST_HAVES.some(m => m.key === k)) mustHaves.add(k); }); }catch(e){}
const MUST_HAVE_TESTS = {
  open: loc => isLocationOpenNow(loc) === true,
  walkin: loc => {
    const lead = communityLeading(loc, 'access');
    if(lead) return lead[0] === 'open';
    // Public restrooms and rest areas are walk-in by nature until somebody says otherwise.
    return (isPublicRestroomChain(loc.chain) || loc.chain === 'restarea') && !['customer', 'key', 'restricted'].includes(accessState(loc));
  },
  wheelchair: loc => yesFrom(loc, 'accessible',
    (loc.conf && loc.conf.accessible) || (loc.osm && loc.osm.accessible) || loc.wheelchair === 'yes' || loc.wheelchair === 'designated'),
  changing: loc => yesFrom(loc, 'changing', (loc.conf && loc.conf.changing) || (loc.osm && loc.osm.changing)),
  showers: loc => yesFrom(loc, 'shower', (loc.conf && loc.conf.shower) || (loc.osm && loc.osm.shower)),
  good: loc => { const sc = pinScore(loc.id); return !!sc && sc.r >= 4; },
};

function starsHtml(id, type, current){
  let s = '<span class="stars" data-id="'+id+'" data-type="'+type+'">';
  for(let i=1;i<=5;i++){
    s += '<span class="'+(i<=current?'filled':'')+'" data-val="'+i+'">★</span>';
  }
  s += '</span>';
  return s;
}

// Color the dot itself by the bathroom average, matching star-rating tiers 1-5
// Marker size scales with zoom level so pins are easy to see and tap whether zoomed out or in
function sizesForZoom(zoom){
  if(zoom >= 15) return {unrated:22, rated:30};
  if(zoom >= 13) return {unrated:18, rated:25};
  if(zoom >= 11) return {unrated:15, rated:20};
  if(zoom >= 9)  return {unrated:12, rated:15};
  return {unrated:9, rated:11};
}

// Icon descriptors are shared, not per-marker: a pin's look depends only on its chain
// (color + shape) and the current zoom size bucket, so ~20 chains x 5 size buckets covers
// every marker on the map. Previously every makeIcon() call built a fresh L.divIcon —
// ~9,000 identical allocations per zoom change — which was a main contributor to memory
// churn / iOS Safari reloads. Leaflet builds a separate DOM element per marker from the
// shared descriptor, so in-place tweaks like resizeOpenMarkerIcon stay safe.
// NOTE: if pins ever encode per-location state again (e.g. the v2 rating-colored centers),
// add that state to the cache key (e.g. a rating bucket) — do NOT go back to per-id icons.
const _iconCache = {};

/* What a pin says about opening hours. Colour and shape stay the chain's; this only picks one
 * of three treatments on top (styles in shell.css, .br-pin--*):
 *   'open'    — open now, or a timed window the app won't judge (no time zone, and the phone is over
 *               OPEN_NOW_CONFIDENT_MILES away). Solid, exactly as before. The far case is solid
 *               on purpose: fading it would read as "no hours" for every pin in another state.
 *   'unknown' — no usable hours for today. Faded, dashed ring.
 *   'closed'  — closed now. Dimmed with a slash; normally filtered off by "Hide confirmed closed".
 * Never colour alone: the dashed ring and the slash carry the meaning for colour-blind users.
 *
 * The first pins are built while app.js is still running top to bottom, before the hours code
 * further down (HRS_DAY_KEYS, OPEN_NOW_CONFIDENT_MILES) exists — touching it then throws and
 * stops the whole script. So every pin starts solid, and once that code is defined the flag
 * flips and refreshPinOpenStates() applies the real states. */
var _pinStatesReady = false;
function pinOpenState(loc){
  if(!_pinStatesReady) return 'open';
  const open = isLocationOpenNow(loc);
  if(open === true) return 'open';
  if(open === false) return 'closed';
  const hrs = todayHrsString(loc);
  if(hrs && /^\d{4}-\d{4}$/.test(hrs) && !openNowConfident(loc)) return 'open';
  return 'unknown';
}

/* Has this person rated this place? Bathroom or store stars both count. Reads myVoteCache, which
 * the startup vote load already fills (and refills on sign-in/out, re-icon-ing every pin whose
 * vote changed), so the tick costs no reads or writes of its own. */
function isRatedByMe(id){
  const v = (typeof myVoteCache !== 'undefined') ? myVoteCache[id] : null;
  return !!(v && ((v.bathroom || 0) > 0 || (v.store || 0) > 0));
}

function makeIcon(id){
  const loc = locationsById[id];
  const chainKey = (loc && loc.chain) || DEFAULT_CHAIN_KEY;
  const chain = chainFor(loc);
  const size = sizesForZoom(map.getZoom()).rated; // one uniform size per zoom level
  const state = loc ? pinOpenState(loc) : 'open';
  /* The ✓ for places this person has rated. Hidden below 20px, where it would be too small to
   * read and would crowd the pin. A SIBLING of the pin, not a child: diamond pins are a rotated
   * square, and the faded hours states set opacity on the pin — the tick should be neither. */
  const mine = isRatedByMe(id) && size >= 20;
  /* Score dot, top right: green 4★+, amber 3★+, red below — faded when nobody has rated it in
   * six months. Same size rule as the tick. */
  const score = size >= 20 ? scoreClass(id) : '';
  const marker = markers[id];
  if(marker){ marker._brPinState = state; marker._brMine = isRatedByMe(id); }
  // Two tick states x three hour states x chains x five size buckets — still a small fixed set.
  const partner = size >= 16 && isPartner(id);
  const cacheKey = chainKey + '|' + size + '|' + state + (mine ? '|mine' : '') + (score ? '|' + score : '') + (partner ? '|partner' : '');
  let icon = _iconCache[cacheKey];
  if(!icon){
    const cls = 'br-pin br-pin--' + state + (chain.shape === 'diamond' ? ' br-pin--diamond' : '');
    icon = L.divIcon({
      className:'',
      // Partner: a gold ring around the pin (labeled "Partner" on the card — see Partners).
      html:(partner ? '<span class="br-partner-ring" aria-hidden="true"></span>' : '') +
           `<div class="${cls}" style="${pinShapeStyle(chain, size)}"></div>` +
           (mine ? '<span class="br-tick" aria-hidden="true">\u2713</span>' : '') +
           (score ? `<span class="br-score br-score--${score.replace(' ', ' br-score--')}" aria-hidden="true"></span>` : ''),
      iconSize:[size, size],
      iconAnchor:[size/2, size/2]
    });
    _iconCache[cacheKey] = icon;
  }
  return icon;
}

// Pin shape is the between-layer axis: color still tells you the brand, shape tells you the
// kind of place. circle = pit stop (default), diamond = metro/public, square = customer chain.
// A registry entry with no `shape` renders as a circle, so existing chains are unchanged.
// circle/square/diamond keep the white ring + drop shadow; triangle uses clip-path, which
// clips a normal border/box-shadow, so it swaps to a shape-following drop-shadow and no ring.
function pinShapeStyle(chain, size){
  const base = `background:${chain.color};width:${size}px;height:${size}px;`;
  const ring = 'border:2px solid #fff;box-shadow:0 0 3px rgba(0,0,0,.6);';
  switch(chain.shape){
    case 'square':   return base + ring + 'border-radius:3px;';
    case 'diamond':  return base + ring + 'border-radius:3px;transform:rotate(45deg);';
    case 'triangle': return base + 'clip-path:polygon(50% 0,100% 100%,0 100%);filter:drop-shadow(0 1px 2px rgba(0,0,0,.5));';
    default:         return base + ring + 'border-radius:50%;';
  }
}

function emptyAgg(){ return {bathroomSum:0, bathroomCount:0}; }
/* What a pin holds until its aggregate has been read. Looks empty to everything else; the
 * answer strip uses the flag to say "Loading" instead of "Nothing reported yet — be the first",
 * which on a slow first load told people a rated place had never been rated (Dec 28). The flag
 * isn't enumerable, so any real data spread over it drops it. */
function pendingAgg(){ return Object.defineProperty(emptyAgg(), '_pending', { value: true }); }
/* safe joins bathroom as a rating. Zero means unanswered, exactly as it does for the other,
 * so nothing downstream needs a new "unset" convention. */
function emptyVote(){ return {store:0, bathroom:0, safe:0, amenities:{}, storeFeatures:{}, amenityMeta:{}}; }
// Resize a marker whose popup is OPEN without calling setIcon(): swapping the icon element
// out from under an open popup can break/close it on some mobile browsers, so instead we
// mutate the existing icon element's size in place. Keeps the selected pin in sync with the
// zoom level (otherwise it stays frozen at whatever size it was when the popup opened).
function resizeOpenMarkerIcon(marker){
  const el = marker && marker._icon;
  if(!el) return;
  const size = sizesForZoom(map.getZoom()).rated;
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.marginLeft = (-size / 2) + 'px';
  el.style.marginTop = (-size / 2) + 'px';
  const dot = el.firstElementChild;
  if(dot){ dot.style.width = size + 'px'; dot.style.height = size + 'px'; }
}
function avgStr(sum, count){ return count > 0 ? (sum/count).toFixed(1) : '—'; }
function ratingConfidenceHtml(count){
  if(!count) return '<span class="rating-confidence">Not yet rated</span>';
  const label = `${count} ${count === 1 ? 'rating' : 'ratings'}`;
  return count < 5
    ? `<span class="rating-confidence">${label}</span> <span class="early-score">Early score</span>`
    : `<span class="rating-confidence">${label}</span>`;
}

// A community feature is "confirmed" when at least CONFIRM_THRESHOLD different people voted yes
// AND yes outnumber no. The same bar applies symmetrically to "confirmed no". One constant so the
// threshold is tuned in a single place (badges, filters, priority engine, and the bake tool all
// use it). Raised to 3 in v2.6 for stronger trust.
/* Single source of truth for "when was the data last updated".
 *
 * This used to be typed by hand in three places — the version stamp in the drawer, the
 * onboarding panel, and the FAQ — which is exactly why they drifted apart (July 14 / July 21 /
 * actually July 30). Set this ONE value on each release; everything that shows a date reads it.
 * Format is YYYY-MM-DD so it sorts and can't be misread. */
const BUILD_DATE = '2026-12-29';

// "2026-07-30" -> "July 30, 2026" for prose. Parsed as UTC parts rather than new Date(str) so it
// can't shift a day backwards for users west of GMT.
function buildDateLong(){
  const [y, m, d] = BUILD_DATE.split('-').map(Number);
  const MONTHS = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  return MONTHS[m - 1] + ' ' + d + ', ' + y;
}

// Fill every element that displays the data date, so none can go stale independently.
function stampBuildDate(){
  const long = buildDateLong();
  document.querySelectorAll('.onboardingUpdated').forEach(el => {
    el.textContent = 'Location data updated: ' + long;
  });
  document.querySelectorAll('.hiw-updated').forEach(el => {
    el.textContent = 'Location data last updated: ' + long;
  });
  const v = document.querySelector('.d-version');
  if(v && v.dataset.version) v.textContent = v.dataset.version + ' \u00b7 ' + BUILD_DATE;
}

/* ============================================================
 * Firestore document ids
 * ============================================================
 * Firestore treats '/' as a path separator, so doc(db,'votes','node/123_uid') resolves to the
 * three-segment path votes/node/123_uid and THROWS — doc() requires an even segment count.
 * 6,595 location ids (23.5% of the map) were OSM-derived and contained a slash, so every
 * rating, aggregate read, tip and admin override silently failed for them: Speedway entirely,
 * plus every metro and public-restroom chain. Each call site was wrapped in try/catch returning
 * an empty value, so nothing surfaced to the user or the console.
 *
 * The data files now carry the safe form and preserve the original in meta.srcId. This helper
 * stays as the boundary guard anyway, because:
 *   - previously shared links still carry the raw form (?loc=node%2F123)
 *   - reports / outOfOrder / missingReports / activity store locId as a FIELD, with slashes,
 *     and those writes succeeded (auto-id addDoc), so old docs must stay resolvable
 *   - a future import can reintroduce slashed ids
 *
 * There is deliberately NO inverse. It cannot be written correctly: 39 ids contain two slashes
 * (merged records like node/A+node/B) and one contains a genuine double underscore
 * (gp/ChIJTzsjNj5744kRK__m7xpIOck), so no single replace rule reconstructs both. Use
 * meta.srcId, which is exact. */
/* The interstate travel-center chains. ONE definition, shared by chainBucket() and the Truck
 * Stop Hero achievement. Three separate lists used to exist with three different contents:
 * the achievement's omitted travelCentersOfAmerica, and a third (since removed) still named
 * 'pilot', which has never been a CHAIN_REGISTRY key. Keys here must exist in CHAIN_REGISTRY —
 * tools/audit-ui.js enforces that. */
const TRAVEL_CENTER_KEYS = new Set(['pilotFlyingJ', 'loves', 'bucees', 'travelCentersOfAmerica']);

function fsId(id){
  return String(id == null ? '' : id).replace(/\//g, '__');
}

const CONFIRM_THRESHOLD = 3;
function isConfirmedYes(x){ return !!x && x.yes >= CONFIRM_THRESHOLD && x.yes > x.no; }
function isConfirmedNo(x){  return !!x && x.no  >= CONFIRM_THRESHOLD && x.no  > x.yes; }

/* ---------- Reported, but not yet confirmed ----------
 * A third state between "nobody knows" and "the community agrees".
 *
 * Until now an answer was invisible until three people gave the same one. At a location with a
 * single rating that means the first person's answer is stored, correct, and shown to nobody —
 * possibly for years. The question also keeps being asked, which is right, but the asker gets
 * no sign their answer landed.
 *
 * So one vote is enough to DISPLAY, and three is still what it takes to be CONFIRMED. The
 * badge says which it is, because "one person said so" and "several people agree" are
 * different claims and the reader deserves to know which they are looking at.
 *
 * Deliberately NOT a change to amenitySettled: the question keeps being served until the real
 * threshold, so showing early costs no data. */
function isReportedYes(x){ return !!x && x.yes >= 1 && x.yes > x.no && !isConfirmedYes(x); }
function isReportedNo(x){  return !!x && x.no  >= 1 && x.no  > x.yes && !isConfirmedNo(x); }

/* The leading state for a multi-state amenity that has votes but has not confirmed. Same tie
 * rule as confirmedState — a 1-1 split is not a report, it is a disagreement. */
function reportedState(a, x){
  if(!isMultiState(a) || !x) return null;
  if(confirmedState(a, x)) return null;
  let best = null, bestN = 0, tied = false;
  for(const st of a.states){
    if(st === 'unknown') continue;
    const n = x[st] || 0;
    if(n > bestN){ best = st; bestN = n; tied = false; }
    else if(n === bestN && n > 0){ tied = true; }
  }
  return (!tied && bestN >= 1) ? best : null;
}

/* ---------- Multi-state amenities ----------
 * Most amenities answer yes/no. restroomType answers single/multiple instead, and every
 * confirmation path here was written against {yes,no} only — so its votes tallied to nothing,
 * isConfirmedYes could never fire, and the question never displayed and never retired.
 * Multi-state counts now sit on the same cell ({yes:0,no:0,single:5,multiple:1}), so nothing
 * boolean changes; these two helpers are the only readers that look past yes/no. */
function isMultiState(a){ return !!(a && a.states && !a.states.includes('yes')); }

// The winning state, or null if nothing has confirmed yet. Same bar as isConfirmedYes: at
// threshold AND strictly ahead of every sibling, so a genuine 5-5 split stays unconfirmed
// rather than silently resolving to whichever state was declared first.
function confirmedState(a, x){
  if(!isMultiState(a) || !x) return null;
  let best = null, bestN = 0, tied = false;
  for(const s of a.states){
    if(s === 'unknown') continue;
    const n = x[s] || 0;
    if(n > bestN){ best = s; bestN = n; tied = false; }
    else if(n === bestN && n > 0){ tied = true; }
  }
  return (!tied && bestN >= CONFIRM_THRESHOLD) ? best : null;
}

// ---------- Voting priority engine (v2.6) ----------
// Usefulness tiers drive which unconfirmed questions surface first. Higher number = higher
// priority. gas is intentionally absent (OSM-known, never asked). Anything not listed defaults
// to LOW.
const AMENITY_TIER = {
  hasRestroom: 4,                                               // CRITICAL — asked first where doubted
  /* Access is HIGH: being sent to a locked door is the commonest complaint about restroom
   * finders, and it is the one thing you cannot find out without being there. */
  access: 3, accessible: 3, changing: 3,                        // HIGH
  indoorSeating: 2, wifi: 2, restroomType: 2, grabAndGo: 2, hotFood: 2, evCharging: 2, // MEDIUM
  /* Below restroomType on purpose. Stall count is what tells someone whether they can lock the
   * door behind them; gendered signage is useful context but rarely changes the decision, and
   * only four questions are served per visit — a second MEDIUM here would crowd out changing
   * tables or accessibility. */
  airPump: 1, shower: 1, genderSplit: 1                         // LOW
};
const QUESTIONS_PER_VISIT = 4;

// Combined bathroom+store definition for a key.
function amenityDefFor(key){
  return BATHROOM_AMENITIES.find(a => a.key === key) || STORE_FEATURES.find(a => a.key === key);
}
function isBathroomKey(key){ return BATHROOM_AMENITIES.some(a => a.key === key); }

// Is this amenity already settled for this location (so we never ask it)?
//  - community-confirmed (live votes >= threshold, or baked conf) → settled
//  - gas that OSM knows → settled (the gas exception: trusted, never asked)
// OSM-verified NON-gas amenities are NOT settled — they stay askable so visitors can promote
// them from teal (verified, no star) to a starred green/red answer badge (confirmed by visitors).
function amenitySettled(loc, key, summary){
  const conf = (loc && loc.conf) || {};
  const osm  = (loc && loc.osm) || {};
  const ov = amenityOverrideCache[loc && loc.id];
  if(ov && ov[key] && ov[key] !== 'unknown') return true;  // admin set it — authoritative
  if(key === 'gas') return true;                      // never asked
  if(conf[key]) return true;                          // baked community confirmation
  // Multi-state settles on its own rule — isConfirmedYes/No below can never fire for it, which
  // is why this question was re-served to everyone on every visit no matter how many answered.
  const def = amenityDefFor(key);
  if(isMultiState(def)) return confirmedState(def, summary && summary[key]) !== null;
  if(isConfirmedYes(summary && summary[key])) return true;  // live community confirmation
  if(isConfirmedNo(summary && summary[key])) return true;   // community-confirmed absent — stop asking
  return false;
}

// Score an unconfirmed amenity: base tier + near-threshold boost (at exactly 2 yes, one vote from
// confirming, bump up one tier).
function amenityPriority(key, summary){
  let score = AMENITY_TIER[key] || 1;
  const x = summary && summary[key];
  if(x && x.yes === (CONFIRM_THRESHOLD - 1) && x.yes > x.no) score += 1;  // near-threshold boost
  return score;
}

// Build this visit's question list from the combined pool. Three groups, driven by this person's
// per-amenity not-sure history (amenityMeta[key].notSure):
//   • retired  (notSure >= 2)      → never shown again to this person
//   • resurface (notSure === 1)    → eligible, but AT MOST ONE comes back per visit
//   • fresh    (notSure 0/absent)  → normal
// A question is also excluded if it's settled (confirmed / gas) or the person already gave a real
// yes/no answer. Result: up to 1 resurfaced + fill to QUESTIONS_PER_VISIT with fresh, ranked by
// priority. (1 resurface max even when no fresh remain.)
const NOT_SURE_RETIRE = 2;
/* Keys the person has asked to answer again, per location, for this session only.
 *
 * Declared HERE rather than beside its click handler because pickVisitQuestions reads it and
 * runs first — a `const` read before its declaration throws, and that is the exact bug that
 * broke every popup in v2.38. Module state goes above the first thing that touches it. */

/* Questions whose answer the card already has, or that another answer makes obvious. Asking
 * them makes people repeat what the map says — Dave's call (Dec 2026): ask only what we don't
 * know.
 *   • Imported data already states it (OpenStreetMap or store data): accessible, changing table,
 *     showers, etc., and "who can use it" where OSM tags it. This used to stay askable so visitors
 *     could promote a teal "verified" badge to a starred one — not worth anyone's tap.
 *   • Grab & go snacks at a convenience store or travel center: they all sell snacks.
 *   • "Who can use it?" once the layout is a single private room — one room is for anyone.
 * Only skips asking. Nothing already answered is removed, and the badges are unchanged. */
function answerAlreadyKnown(loc, key, summary, mine){
  const osm = (loc && loc.osm) || {};
  if(osm[key]) return true;
  if(key === 'accessible' && (loc.wheelchair === 'yes' || loc.wheelchair === 'designated' || isAccessLimited(loc))) return true;
  if(key === 'genderSplit'){
    const seed = loc.meta && loc.meta.osmGender;
    if(seed === 'single' || seed === 'multiple') return true;
    if(mine.restroomType === 'single') return true;
    const def = amenityDefFor('restroomType');
    const x = summary.restroomType;
    if((confirmedState(def, x) || reportedState(def, x)) === 'single') return true;
  }
  if(key === 'grabAndGo' && !(chainFor(loc).group === 'metro' || isPublicRestroomChain(loc.chain))) return true;
  return false;
}

function pickVisitQuestions(loc, myVote){
  const summary = { ...(amenityCache[loc.id] || {}), ...(storeFeatureCache[loc.id] || {}) };
  const mine = { ...(myVote.amenities || {}), ...(myVote.storeFeatures || {}) };
  const meta = myVote.amenityMeta || {};
  // Metro locations (Dunkin, Starbucks, public restrooms, …) get bathroom questions only —
  // store/gas-station features (EV charging, air pump, showers, …) are never asked there.
  /* Bathroom-only questions anywhere there is no store: the metro cafés AND every public
   * restroom set. Before this, the test was metro-only, so a visitor at a NY-state or
   * nationwide public restroom was asked about EV charging and hot food at a park toilet
   * block — questions that can never have a true answer there. */
  const restroomOnly = chainFor(loc).group === 'metro' || isPublicRestroomChain(loc.chain);
  const allKeys = (restroomOnly ? BATHROOM_AMENITIES : [...BATHROOM_AMENITIES, ...STORE_FEATURES]).map(a => a.key);

  const eligible = allKeys.filter(key => {
    // "Is there a public restroom?" is targeted, not universal — see restroomDoubted.
    if(key === 'hasRestroom' && !restroomDoubted(loc)) return false;
    if(amenitySettled(loc, key, summary)) return false;                 // confirmed / gas
    if(answerAlreadyKnown(loc, key, summary, mine)) return false;       // data or another answer says it
    /* No reopen flag any more. Removing an answer deletes the stored value outright, so the key
     * becomes eligible here by the ordinary rule — there is no longer a state where you have
     * answered AND want asking again. */
    const ans = mine[key];
    if(ans === 'yes' || ans === 'no' || (ans && ans !== 'unknown')) return false; // answered for real
    const ns = (meta[key] && meta[key].notSure) || 0;
    if(ns >= NOT_SURE_RETIRE) return false;                             // retired for this person
    return true;
  });

  const byPriority = (a, b) => amenityPriority(b, summary) - amenityPriority(a, summary);
  const fresh     = eligible.filter(k => !((meta[k] && meta[k].notSure) >= 1)).sort(byPriority);
  const resurface = eligible.filter(k =>  ((meta[k] && meta[k].notSure) >= 1)).sort(byPriority);

  const list = [];
  if(resurface.length) list.push(resurface[0]);          // at most one previously-not-sure'd
  for(const k of fresh){ if(list.length >= QUESTIONS_PER_VISIT) break; list.push(k); }
  return list.slice(0, QUESTIONS_PER_VISIT);
}

const BATHROOM_AMENITIES = [
  /* Two questions, because "single vs multiple" was silently answering two of them at once.
   * Stall count and gendered separation are independent: a place can be one unisex room with
   * one toilet, one unisex room with stalls, two single-occupancy rooms marked Men and Women,
   * or two multi-stall rooms. The old states ('Single' / "Men's & women's") straddled both
   * axes, so two of those four layouts had no correct answer, and a reader learned nothing
   * about the thing that actually matters for washing up: whether you can lock the door.
   *
   * restroomType keeps its key and its stored values, so no migration — 'single' meant one
   * lockable room under either wording. It now asks ONLY about stalls. genderSplit is new and
   * deliberately boolean, which means its values ('yes'/'no') are already inside the value
   * enum in firestore.rules and COUNTED_ANSWERS in functions/index.js — only the key
   * allowlists needed touching, in the three places check 15 enforces. */
  /* Layout — what you walk into.
   *
   * This used to ask "one toilet, or multiple stalls?", which had no correct answer at the
   * commonest convenience-store layout in the country: two separate one-holers. Each room has
   * one toilet, so "single stall" is wrong; there is no shared room with partitions, so
   * "multiple stalls" is wrong too. The question conflated PRIVACY with COUNT.
   *
   * Three states separate them. Both stored values keep their exact meaning — 'single' always
   * meant one lockable toilet and 'multiple' always meant partitions in a shared room — so
   * every existing answer survives and only the third value is new. 'multiPrivate' is spelled
   * out rather than reusing 'multiple' precisely so the two cannot be confused in stored data.
   *
   * Ordered by how often you meet them, not by logic: most convenience stores are a single
   * private room, and the first option should be the one most people are about to tap. */
  {key:'restroomType', label:'Restroom layout',
    question:'What is the setup?',
    states:['unknown','single','multiPrivate','multiple'],
    stateLabels:{
      unknown:'Not sure',
      single:'Single private restroom',
      multiPrivate:'Multiple private restrooms',
      multiple:'Multi-stall restroom'
    },
    stateHints:{
      single:'One toilet, locking door',
      multiPrivate:'Separate locking rooms',
      multiple:'Shared room with stalls'
    }},
  /* The label is what a reader sees on the badge, so it has to state the FACT rather than name
   * the question. "Restroom rooms" described neither — it was a leftover from when this asked
   * how many rooms there were, which is now the layout question's job. */
  {key:'genderSplit', label:'Open to',
    question:"Who can use it?",
    /* Multi-state rather than boolean, because a boolean only DISPLAYS in the affirmative:
     * communityConfirmedBadges returns '' unless isConfirmedYes fires, so a confirmed NO — one
     * shared unisex restroom — would render nothing and look identical to "nobody has answered
     * yet". That is the answer most worth surfacing, since a single shared room is the one you
     * can lock behind you.
     *
     * The values are 'single' and 'multiple', reused deliberately rather than inventing
     * 'shared'/'split': those two are already in the value enum in firestore.rules and in
     * COUNTED_ANSWERS in functions/index.js, so this stays a client-only change. Read as a room
     * count the words are literal — one room, or more than one. */
    states:['unknown','single','multiple'],
    stateLabels:{
      unknown:'Not sure',
      single:'Anyone',
      multiple:"Men's & women's"
    }},
  /* How you get in. The commonest complaint about restroom finders is being sent to a door that
   * turns out to be locked, so this answers it before anyone drives over. Codes themselves are
   * deliberately NOT collected: they change, they belong to the store, and publishing them would
   * turn the stores this map depends on against it. "There's a code — ask staff" is the useful
   * fact. Multi-state like the layout question, so a confirmed answer names itself on the badge. */
  {key:'access', label:'Getting in',
    question:'How do you get in?',
    states:['unknown','open','customers','key','code'],
    stateLabels:{
      unknown:'Not sure',
      open:'Walk right in',
      customers:'Customers only',
      key:'Ask for a key',
      code:'Door code (ask staff)'
    },
    stateHints:{
      open:'No purchase, no asking',
      customers:'Buy something first',
      key:'Key from the counter',
      code:'Keypad on the door'
    },
    stateIcons:{
      open:'<svg class="ico" aria-hidden="true"><use href="#i-door"></use></svg>',
      customers:'<svg class="ico" aria-hidden="true"><use href="#i-bag"></use></svg>',
      key:'<svg class="ico" aria-hidden="true"><use href="#i-key"></use></svg>',
      code:'<svg class="ico" aria-hidden="true"><use href="#i-keypad"></use></svg>'
    }},
  {key:'accessible', label:'Wheelchair accessible', stateIcons:{yes:'♿️'}},
  /* The one amenity whose ABSENCE is worth a badge — see showNegative in
   * communityConfirmedBadges. Add the flag to another key only if a reader would otherwise
   * assume the thing is there. */
  {key:'changing', label:'Changing table', showNegative:true, stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-changing"></use></svg>'}},
  /* Asked ONLY where the operator's own data doesn't list a public restroom (see
   * restroomDoubted). This is the one question that can prune the map: every other amenity adds
   * detail to a pin already assumed valid, while this one lets people tell us a pin shouldn't
   * exist. Confirmed-no hides it, at the same CONFIRM_THRESHOLD as everything else. */
  {key:'hasRestroom', label:'Public restroom', question:'Is there a public restroom here?',
    stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-restroom"></use></svg>'}}
];
const amenityCache = {};

// Store-level features — separate from bathroom features (myVote.storeFeatures vs
// myVote.amenities), tucked inside the already-collapsed Store rating section so the
// bathroom-first flow stays exactly as quick as it was.
const STORE_FEATURES = [
  {key:'evCharging', label:'EV Charging', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-ev"></use></svg>'}},
  {key:'airPump', label:'Air pump', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-air"></use></svg>'}},
  {key:'shower', label:'Showers', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-shower"></use></svg>'}},
  {key:'indoorSeating', label:'Indoor seating', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-seating"></use></svg>'}},
  {key:'wifi', label:'WiFi', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-wifi"></use></svg>'}},
  {key:'grabAndGo', label:'Grab & go snacks', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-grabgo"></use></svg>'}},
  {key:'hotFood', label:'Hot food', stateIcons:{yes:'<svg class="ico" aria-hidden="true"><use href="#i-hotfood"></use></svg>'}}
];
const storeFeatureCache = {};

// Cycles through whichever states this amenity defines (most are Not sure/Yes/No, but
// Restroom type instead cycles Not sure/Single-person/Multiple stalls)
function amenityStateLabel(a, val){
  const labels = a.stateLabels || {unknown:'Not sure', yes:'Yes', no:'No'};
  return labels[val] || 'Not sure';
}

// Icons for each possible answer value across all amenities (both yes/no and the
// restroom-type single/multiple states)
/* Answer marks, drawn rather than emoji so they sit at the same weight as everything else on
 * the card. 'unknown' is the same help mark used wherever the app says it does not know. */
const AMENITY_ANSWER_ICONS = {
  yes: `<svg class="ico" aria-hidden="true"><use href="#i-check"></use></svg>`,
  no: `<svg class="ico" aria-hidden="true"><use href="#i-ban"></use></svg>`,
  unknown: `<svg class="ico" aria-hidden="true"><use href="#i-help"></use></svg>`,
  single: `<svg class="ico" aria-hidden="true"><use href="#i-lock"></use></svg>`,
  multiple: `<svg class="ico" aria-hidden="true"><use href="#i-restroom"></use></svg>`,
  /* Added with the third layout state. Without it amenityButtonIcon fell through to its '•'
   * fallback, so the new option rendered a bare bullet next to two properly iconed ones — which
   * reads as a rendering fault rather than a choice. Two locks side by side: the same lock as
   * "single private", twice, which is exactly what the option means. */
  multiPrivate: `<svg class="ico" aria-hidden="true"><use href="#i-locks"></use></svg>`,
  /* The access question's answers. Buttons are drawn from this map by VALUE, so the four must
   * live here as well as in the definition's stateIcons. */
  open: `<svg class="ico" aria-hidden="true"><use href="#i-door"></use></svg>`,
  customers: `<svg class="ico" aria-hidden="true"><use href="#i-bag"></use></svg>`,
  key: `<svg class="ico" aria-hidden="true"><use href="#i-key"></use></svg>`,
  code: `<svg class="ico" aria-hidden="true"><use href="#i-keypad"></use></svg>`
};

function amenityAnswerIcon(a, val){
  if(a.stateIcons && a.stateIcons[val]) return a.stateIcons[val];
  return AMENITY_ANSWER_ICONS[val] || '•';
}

/* The ANSWER BUTTONS deliberately ignore stateIcons and always use the generic mark.
 *
 * amenityAnswerIcon prefers the amenity's own glyph, which is right on a badge — "♿ Wheelchair
 * accessible ⭐" names the feature. On a Yes/No button it is wrong: the row asked "Wheelchair
 * accessible?" and then labelled the affirmative with a wheelchair, so both buttons showed a
 * subject glyph and neither showed an answer. A check and a circle-slash read as yes and no
 * without being read at all, which is the point of a three-tap flow.
 *
 * Multi-state answers ('single' / 'multiple') are unaffected — they have no stateIcons and were
 * already falling through to this same set. */
/* A rejected write and a dropped connection produced the same sentence, and they are not the
 * same problem: one needs a rules deploy and the other needs a signal. saveMyVote already logs
 * the Firestore error code — this surfaces the part that changes what you should do about it.
 *
 * Written for the person holding the phone, not the person who wrote the rules: "this answer
 * was not accepted" is actionable (report it, try a different answer), "check your connection"
 * is actionable, and "try again" is not. */
function saveFailureNote(err){
  const e = err || lastSaveError;
  const code = e && (e.code || e.message || '');
  if(/permission-denied|PERMISSION_DENIED/.test(code)) return 'That answer was not accepted — please report it.';
  if(/unavailable|network|offline|deadline/i.test(code))  return 'Could not save — check your connection.';
  return 'Could not save — nothing was recorded.';
}

function amenityButtonIcon(val){
  return AMENITY_ANSWER_ICONS[val] || '•';
}

// Renders whichever single question comes next (the first one this person hasn't answered
// yet), or a friendly completion message once every feature has an answer on record.
// Per-popup visit state: the ordered list of question keys chosen for this visit (computed once
// on open so it stays stable as the person answers), and how far through it they are.
const visitQuestions = {};
const visitCursor = {};

// ===================== ADMIN-AUTHORITATIVE AMENITIES =====================
// admins/{uid} can set a store's amenities directly; the answer is authoritative and shows live
// for everyone. Stored in amenityOverrides/{storeId}; positive answers are merged into loc.conf at
// read time so every existing "confirmed" display path shows them with no extra plumbing.
const amenityOverrideCache = {};   // locId -> { accessible:'yes', changing:'no', ... }
const ADMIN_AMENITY_KEYS = ['accessible','changing','evCharging','airPump','shower','indoorSeating','wifi','grabAndGo','hotFood'];

async function loadAmenityOverride(loc){
  try{
    const {db, doc, getDoc} = await fb();
    const safeId = fsId(loc.id);
    const snap = await getDoc(doc(db, 'amenityOverrides', safeId));
    const ov = snap.exists() ? (snap.data() || {}) : {};
    amenityOverrideCache[loc.id] = ov;
    loc.conf = loc.conf || {};
    for(const k in ov){ if(ov[k] === 'yes') loc.conf[k] = true; }  // positive → shows as confirmed
    return ov;
  }catch(e){ amenityOverrideCache[loc.id] = amenityOverrideCache[loc.id] || {}; return {}; }
}

async function saveAmenityOverride(locId, key, val){
  if(!isMapAdmin()) return false;
  try{
    const {db, doc, setDoc} = await fb();
    const safeId = fsId(locId);
    await setDoc(doc(db, 'amenityOverrides', safeId), { [key]: val }, { merge: true });
    return true;
  }catch(e){ return false; }
}

/* An admin's answer to "How do you get in?" is an in-person check, not one vote of three: the
 * same question everyone sees, and for admins it also sets amenityOverrides/{id}.access, which
 * counts as checked at once (verifiedAccess) and reaches Bathroom Now through the nightly bake.
 * Removing the answer clears it. Everyone else's answer stays a vote. A failed override save
 * leaves the vote in place and says nothing: the vote was what they asked to save. */
async function adminAccessCheck(loc, value){
  if(!isMapAdmin() || !loc) return;
  const state = ACCESS_USABLE.has(value) ? value : '';
  const ok = await saveAmenityOverride(loc.id, 'access', state);
  if(!ok) return;
  amenityOverrideCache[loc.id] = { ...(amenityOverrideCache[loc.id] || {}), access: state };
  track('access_checked', { state: state || 'cleared', pilot: isPilotStop(loc) });
}

// Admin-only panel: each feature with Yes / No / — (clear). Only rendered when isMapAdmin().
function adminAmenityPanelHtml(loc){
  const ov = amenityOverrideCache[loc.id] || {};
  /* Multi-state amenities are excluded because this panel only emits yes/no/clear, which cannot
   * express 'single' or 'multiple' — tested with isMultiState rather than by naming keys, so a
   * future multi-state amenity can't quietly appear here with two buttons that mean nothing.
   * hasRestroom is excluded for a different reason: its job is the confirmed-NO case that prunes
   * a pin off the map, and that belongs to the report queue in FlushPanel, where the claim
   * arrives with a reporter attached and a moderation trail. It was also never in
   * ADMIN_AMENITY_KEYS, so the panel was rendering a control the rest of the admin path did not
   * recognise. */
  const feats = [...BATHROOM_AMENITIES.filter(a => !isMultiState(a) && a.key !== 'hasRestroom'), ...STORE_FEATURES];
  const rows = feats.map(a => {
    const cur = ov[a.key] || '';
    const btn = (val, label) => `<button type="button" class="admin-am-btn" data-key="${a.key}" data-val="${val}" style="padding:3px 9px;margin-left:4px;border-radius:6px;border:1px solid ${cur===val?'#2ea1aa':'#2a2e35'};background:${cur===val?'#0e2f33':'#1b1e23'};color:#f6f8fa;font-size:12px;cursor:pointer;">${label}</button>`;
    return `<div style="display:flex;align-items:center;justify-content:space-between;margin:4px 0;font-size:13px;color:#f6f8fa;"><span>${a.question || a.label}</span><span>${btn('yes','Yes')}${btn('no','No')}${btn('unknown','—')}</span></div>`;
  }).join('');
  // Collapsible so a long popup isn't dominated by admin controls. Open by default, and the
  // choice is remembered — mid-audit it stays open, otherwise it tucks away.
  const collapsed = localStorage.getItem('adminAmCollapsed') === '1';
  return `<div class="admin-amenity-panel" id="admin-am-${loc.id}" style="margin:8px 0;border:1px solid #2a2e35;border-radius:10px;background:#141619;overflow:hidden;">
    <button type="button" id="admin-am-head-${loc.id}" aria-expanded="${!collapsed}"
      style="display:flex;align-items:center;justify-content:space-between;width:100%;padding:10px;background:transparent;border:0;font-weight:600;font-size:13px;color:#2ea1aa;cursor:pointer;text-align:left;">
      <span>Set amenities (admin) — applied live</span><span id="admin-am-arrow-${loc.id}">${collapsed ? '▸' : '▾'}</span>
    </button>
    <div id="admin-am-body-${loc.id}" style="padding:0 10px 10px;${collapsed ? 'display:none;' : ''}">
      ${rows}
      <div class="save-note" id="admin-am-note-${loc.id}" style="font-size:12px;margin-top:4px;"></div>
    </div>
  </div>`;
}

function attachAdminAmenityHandlers(loc){
  if(!isMapAdmin()) return;
  const panel = document.getElementById('admin-am-' + loc.id);
  if(!panel) return;
  const head = document.getElementById('admin-am-head-' + loc.id);
  const body = document.getElementById('admin-am-body-' + loc.id);
  const arrow = document.getElementById('admin-am-arrow-' + loc.id);
  if(head && body){
    head.addEventListener('click', () => {
      const collapse = body.style.display !== 'none';
      body.style.display = collapse ? 'none' : '';
      if(arrow) arrow.textContent = collapse ? '▸' : '▾';
      head.setAttribute('aria-expanded', String(!collapse));
      localStorage.setItem('adminAmCollapsed', collapse ? '1' : '0');
    });
  }
  panel.querySelectorAll('.admin-am-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.key, val = btn.dataset.val;
      const note = document.getElementById('admin-am-note-' + loc.id);
      if(note){ note.textContent = 'Saving…'; note.style.color = ''; }
      const ok = await saveAmenityOverride(loc.id, key, val);
      if(!ok){ if(note){ note.textContent = "Couldn't save — try again."; note.style.color = '#e53935'; } return; }
      amenityOverrideCache[loc.id] = { ...(amenityOverrideCache[loc.id] || {}), [key]: val };
      loc.conf = loc.conf || {};
      if(val === 'yes') loc.conf[key] = true; else delete loc.conf[key];
      // highlight the chosen button in this row
      panel.querySelectorAll(`.admin-am-btn[data-key="${key}"]`).forEach(b => {
        const on = b.dataset.val === val;
        b.style.borderColor = on ? '#2ea1aa' : '#2a2e35';
        b.style.background  = on ? '#0e2f33' : '#1b1e23';
      });
      if(typeof refreshCommunityBlock === 'function') refreshCommunityBlock(loc);  // badge appears/disappears now
      if(note){ note.textContent = '✓ Saved — live on the map'; note.style.color = '#2e7d32'; }
    });
  });
}

function renderAmenityStepHtml(myVote, locId){
  // Compute the visit's question list once, on first render for this popup instance.
  if(locId != null && !visitQuestions[locId]){
    const loc = locationsById[locId];
    visitQuestions[locId] = loc ? pickVisitQuestions(loc, myVote) : [];
    visitCursor[locId] = 0;
  }
  const list = (locId != null && visitQuestions[locId]) || [];
  const cursor = (locId != null && visitCursor[locId]) || 0;

  if(cursor >= list.length){
    return `<div class="amenity-complete">${ico('check')} That's everything — thanks for the intel!</div>`;
  }
  const a = amenityDefFor(list[cursor]);
  if(!a){ return `<div class="amenity-complete">${ico('check')} That's everything — thanks for the intel!</div>`; }
  const states = a.states || ['unknown', 'yes', 'no'];
  const buttons = states.map(s =>
    /* Three layout options are hard to tell apart from their names alone — "Multiple private
     * restrooms" and "Multi-stall restroom" are one word different and mean opposite things.
     * The hint is what makes them distinguishable at a glance while someone is standing in the
     * doorway. Only rendered where a hint exists, so the yes/no amenities are unaffected. */
    `<button type="button" class="amenity-answer-btn ans-${s}${(a.stateHints && a.stateHints[s]) ? ' has-hint' : ''}" data-key="${a.key}" data-value="${s}">`
      + `<span class="aab-main">${amenityButtonIcon(s)} ${amenityStateLabel(a, s)}</span>`
      + ((a.stateHints && a.stateHints[s]) ? `<span class="aab-hint">${escapeHtml(a.stateHints[s])}</span>` : '')
      + `</button>`
  ).join('');
  return `<div class="amenity-progress">Question ${cursor + 1} of ${list.length}</div>
    <div class="amenity-question-label">${a.question || a.label}</div>
    <div class="amenity-answer-row">${buttons}</div>`;
}

/* ---------- Your own answers, and a way to take them back ----------
 *
 * Answering an amenity used to be a one-way door. pickVisitQuestions filters out anything you
 * have personally answered, so the question never came back — and until three people agreed,
 * your answer was not displayed either. A mistaken tap was permanent and invisible, fixable
 * only in the Firestore console.
 *
 * This closes the gap: what you said, shown back to you, with a way to withdraw it. */
function myAnswersHtml(loc, myVote){
  const mine = (myVote && myVote.amenities) || {};
  const mineStore = (myVote && myVote.storeFeatures) || {};
  const rows = [];
  const add = (defs, source) => defs.forEach(a => {
    const val = source[a.key];
    if(!val || val === 'unknown') return;          // "not sure" is not an answer to show back
    /* Every row names its own question.
     *
     * Multi-state rows used to print the bare answer — "Single private restroom" with nothing
     * saying what it answered — while yes/no rows printed "Wheelchair accessible: Yes". Two
     * formats in one list, and the terse one is unreadable out of context.
     *
     * The label also has to survive a value this build doesn't recognise. amenityStateLabel
     * falls back to "Not sure" for anything outside stateLabels, and 'shared'/'split' are still
     * in the Firestore enum from an earlier scheme — so a stored legacy value rendered as a row
     * reading "Not sure", which looks like no answer at all and told you nothing about which
     * question was stuck. Those now say so plainly and can be cleared like anything else. */
    const known = isMultiState(a) ? !!(a.stateLabels && a.stateLabels[val]) : (val === 'yes' || val === 'no');
    const answer = !known ? 'an old answer' :
      (isMultiState(a) ? amenityStateLabel(a, val) : (val === 'yes' ? 'Yes' : 'No'));
    rows.push(`<div class="my-answer${known ? '' : ' is-legacy'}" data-akey="${a.key}">
      <span class="ma-what"><b>${escapeHtml(a.label)}</b>${escapeHtml(': ' + answer)}</span>
      <button type="button" class="ma-change" data-reopen="${a.key}" data-locid="${loc.id}"
        aria-label="Remove your answer to ${escapeHtml(a.label)}">remove</button>
    </div>`);
  });
  add(BATHROOM_AMENITIES, mine);
  add(STORE_FEATURES, mineStore);
  if(!rows.length) return '';
  return `<div class="my-answers">
    <div class="ma-head">You said</div>
    <div class="ma-rows">${rows.join('')}</div>
    <div class="ma-foot">Removing takes your answer off the map right away. You can answer again
      next time you're there.</div>
  </div>`;
}

/* Removing is NOT geofenced, and it really does delete.
 *
 * The earlier version only marked the question askable again and left the stored value alone,
 * to avoid clearing an answer you couldn't replace until you drove back. That protected the
 * wrong thing. If you realise you got one wrong, the useful action is to pull it down NOW —
 * leaving bad data live on the map until you happen to return is the worse outcome, and it also
 * left legacy values permanently stuck, because replacing them required being on site.
 *
 * So: removal is a correction and needs no proof of presence. ADDING an answer still does —
 * that geofence is what makes an answer mean "I was there", and none of this touches it.
 *
 * Undo holds the old value in memory only. Refresh and it's gone, which is correct: the removal
 * is already committed server-side by then. */
const removedAnswers = {};   // "locId:key" -> { value, bathroom }

async function removeMyAnswer(loc, key){
  const myVote = myVoteCache[loc.id] || emptyVote();
  const bathroom = isBathroomKey(key);
  const source = bathroom ? (myVote.amenities || {}) : (myVote.storeFeatures || {});
  const value = source[key];
  if(!value) return false;

  const updated = { ...myVote };
  const next = { ...source };
  delete next[key];
  if(bathroom) updated.amenities = next; else updated.storeFeatures = next;

  // Mirror the optimistic tally the answer path keeps, so the confirmed-by-visitors block
  // drops the vote immediately instead of waiting on the Cloud Function.
  const cache = bathroom ? amenityCache : storeFeatureCache;
  const prevCache = JSON.parse(JSON.stringify(cache[loc.id] || {}));
  const cell = (cache[loc.id] = cache[loc.id] || {})[key];
  if(cell && cell[value] > 0) cell[value]--;

  const prevVote = myVoteCache[loc.id];
  myVoteCache[loc.id] = updated;

  const ok = await saveMyVote(loc.id, updated, { field: bathroom ? 'amenities' : 'storeFeatures', key });
  if(!ok){
    if(prevVote === undefined) delete myVoteCache[loc.id]; else myVoteCache[loc.id] = prevVote;
    cache[loc.id] = prevCache;
    return false;
  }
  removedAnswers[loc.id + ':' + key] = { value, bathroom };
  if(key === 'access') adminAccessCheck(loc, '');
  return true;
}

async function undoRemoveAnswer(loc, key){
  const stash = removedAnswers[loc.id + ':' + key];
  if(!stash) return false;
  const myVote = myVoteCache[loc.id] || emptyVote();
  const updated = { ...myVote };
  if(stash.bathroom) updated.amenities = { ...(myVote.amenities || {}), [key]: stash.value };
  else updated.storeFeatures = { ...(myVote.storeFeatures || {}), [key]: stash.value };
  const prevVote = myVoteCache[loc.id];
  myVoteCache[loc.id] = updated;
  const ok = await saveMyVote(loc.id, updated);
  if(!ok){ myVoteCache[loc.id] = prevVote; return false; }
  const cache = stash.bathroom ? amenityCache : storeFeatureCache;
  const cell = (cache[loc.id] = cache[loc.id] || {})[key];
  if(cell) cell[stash.value] = (cell[stash.value] || 0) + 1;
  delete removedAnswers[loc.id + ':' + key];
  if(key === 'access') adminAccessCheck(loc, stash.value);
  return true;
}

document.addEventListener('click', async (e) => {
  const undoBtn = e.target.closest && e.target.closest('[data-undo-answer]');
  if(undoBtn){
    const loc = locationsById[undoBtn.dataset.locid];
    if(!loc) return;
    undoBtn.disabled = true;
    const ok = await undoRemoveAnswer(loc, undoBtn.dataset.undoAnswer);
    if(!ok){ undoBtn.disabled = false; undoBtn.textContent = 'try again'; return; }
    delete visitQuestions[loc.id]; delete visitCursor[loc.id];
    refreshVoteViews(loc);
    refreshCommunityBlock(loc);
    return;
  }

  const btn = e.target.closest && e.target.closest('[data-reopen]');
  if(!btn) return;
  const loc = locationsById[btn.dataset.locid];
  if(!loc) return;
  const key = btn.dataset.reopen;

  /* Swap the row for its own undo line before awaiting, so the tap registers instantly even on
   * a slow connection. The write below is what actually commits it. */
  const row = btn.closest('.my-answer');
  btn.disabled = true;
  const ok = await removeMyAnswer(loc, key);
  if(!ok){
    btn.disabled = false;
    btn.textContent = 'try again';
    return;
  }
  if(row){
    row.classList.add('is-removed');
    row.innerHTML = `<span class="ma-what">Removed</span>
      <button type="button" class="ma-change" data-undo-answer="${key}" data-locid="${loc.id}">undo</button>`;
  }
  /* The question is eligible again the moment the stored value is gone, so no reopen flag is
   * needed — but the cached visit list still holds the old pick and has to be rebuilt. */
  delete visitQuestions[loc.id]; delete visitCursor[loc.id];
  const step = document.getElementById('amenity-step-' + loc.id);
  if(step) step.innerHTML = renderAmenityStepHtml(myVoteCache[loc.id] || emptyVote(), loc.id);
  refreshCommunityBlock(loc);
});

/* Every view that reads myVoteCache, redrawn together.
 *
 * There are three of them and they were being updated in three different places, which is how
 * the question and the YOU SAID list came to disagree. Adding a fourth reader means adding it
 * here, once. */
function refreshVoteViews(loc){
  if(!loc || !loc.id) return;
  const myVote = myVoteCache[loc.id] || emptyVote();
  const step = document.getElementById('amenity-step-' + loc.id);
  if(step) step.innerHTML = renderAmenityStepHtml(myVote, loc.id);
  const mine = document.getElementById('my-answers-' + loc.id);
  if(mine) mine.innerHTML = myAnswersHtml(loc, myVote);
}

function amenityEditorHtml(locId, myVote){
  return `<div class="amenities-editor">
    ${plate('Help out')}
    <div class="amenity-step" id="amenity-step-${locId}">${renderAmenityStepHtml(myVote, locId)}</div>
    <div class="save-note" id="amenities-note-${locId}"></div>
    <div id="my-answers-${locId}">${myAnswersHtml(locationsById[locId] || {id:locId}, myVote)}</div>
  </div>`;
}

// Badges for features OSM verifies but the community hasn't confirmed yet. `skip` lets the
// caller exclude a key that's already shown elsewhere (e.g. accessible has its own big badge).
function osmVerifiedBadges(loc, featureDefs, communitySummary, skip){
  const osm = (loc && loc.osm) || {};
  const conf = (loc && loc.conf) || {};
  return featureDefs.filter(a => {
    if(skip && skip.includes(a.key)) return false;
    if(!osm[a.key]) return false;
    if(conf[a.key]) return false;   // community-baked confirmation wins (shown green elsewhere)
    const x = communitySummary && communitySummary[a.key];
    const communityConfirmed = isConfirmedYes(x);   // don't duplicate a confirmed badge
    return !communityConfirmed;
  }).map(a => `<span class="feature-badge verified">${amenityAnswerIcon(a, 'yes')} ${a.label}</span>`).join('');
}

// Community-confirmed badges for a given feature list (amber ⭐). Excludes any keys in `skip`.
// Refresh the unified "What visitors say" block and collapse it when empty. Call after any
// vote save or summary load, since a new confirmation may have just crossed the threshold.
function refreshCommunityBlock(loc){
  const el = document.getElementById('community-summary-' + loc.id);
  if(!el) return;
  el.innerHTML = communitySummaryHtml(loc);
  const section = document.getElementById('community-section-' + loc.id);
  if(section) section.classList.toggle('is-empty', !communitySectionHasContent(loc));
  refreshBathroomFacts(loc);
}

function communityConfirmedBadges(loc, featureDefs, summary, skip){
  const conf = (loc && loc.conf) || {};
  return featureDefs.map(a => {
    if(skip && skip.includes(a.key)) return '';
    const x = (summary && summary[a.key]) || {yes:0,no:0};
    if(isMultiState(a)){
      // Multi-state badges name the ANSWER ("Single"), not the amenity — "Restroom setup ⭐"
      // would tell the reader nothing about which setup was confirmed. loc.conf is not consulted
      // here: it stores key -> 1 and cannot carry a state, and the offline bake deliberately
      // skips this amenity, so live votes are the only source.
      const st = confirmedState(a, x);
      if(st) return `<span class="feature-badge community">${amenityAnswerIcon(a, st)} ${escapeHtml(amenityStateLabel(a, st))} <svg class="ico ico-fill" aria-hidden="true"><use href="#i-star"></use></svg></span>`;
      /* Reported: shown, but marked as one person's word rather than a confirmation. The count
       * is included because "1 report" and "2 reports" are meaningfully different levels of
       * confidence and hiding the difference would flatten them. */
      const rep = reportedState(a, x);
      if(rep){
        const n = x[rep] || 0;
        return `<span class="feature-badge reported">${amenityAnswerIcon(a, rep)} ${escapeHtml(amenityStateLabel(a, rep))} <em>${n} report${n === 1 ? '' : 's'}</em></span>`;
      }
      return '';
    }
    if(!(isConfirmedYes(x) || conf[a.key])){
      /* A confirmed NO is a real answer and was being thrown away here — three people agreeing
       * there is no changing table produced exactly the same empty string as nobody having
       * answered at all. For a parent, "confirmed: no changing table" is the whole point of
       * checking before driving over, and the same holds for showers at a truck stop.
       *
       * Ordered after the positive checks on purpose: an admin override or a baked confirmation
       * (conf[a.key]) is authoritative and wins over community votes, so a negative can never
       * contradict one. accessible and hasRestroom never reach this branch — both are in the
       * caller's `skip` list, the first because it has its own prominent badge and the second
       * because a confirmed no prunes the pin entirely, which makes a badge on it a
       * contradiction. */
      /* A confirmed NO is only worth a badge for amenities someone would otherwise ASSUME are
       * there, or would drive over specifically hoping for. That is a short list, so it is
       * opt-in via showNegative rather than blanket.
       *
       * Showers are the case that makes the rule: almost no convenience store has them, so
       * "Showers: No" states the reader's own default assumption back at them and pushes the
       * badges that carry information further down. The same goes for EV charging and air
       * pumps. A changing table is the opposite — plausible anywhere, and a parent checks
       * before leaving rather than after arriving, which is the whole reason the negative is
       * worth as much as the positive.
       *
       * Known trade-off: at a truck stop, where showers ARE expected, a confirmed no genuinely
       * informs. Making that chain-dependent means threading the chain group through here for
       * one amenity, which is not worth it yet — revisit if truck-stop traffic warrants it. */
      if(isConfirmedNo(x) && a.showNegative){
        return `<span class="feature-badge community-no">${AMENITY_ANSWER_ICONS.no} ${escapeHtml(a.label)}: No <svg class="ico ico-fill" aria-hidden="true"><use href="#i-star"></use></svg></span>`;
      }
      /* Reported but not confirmed. Same rule as the multi-state branch above: one vote is
       * enough to show, three is still what "confirmed" means, and the badge says which.
       * Negatives follow showNegative here too — an unconfirmed "no changing table" from one
       * person is exactly the kind of claim that should be visible AND clearly provisional. */
      if(isReportedYes(x)){
        const n = x.yes || 0;
        return `<span class="feature-badge reported">${amenityAnswerIcon(a, 'yes')} ${escapeHtml(a.label)} <em>${n} report${n === 1 ? '' : 's'}</em></span>`;
      }
      if(isReportedNo(x) && a.showNegative){
        const n = x.no || 0;
        return `<span class="feature-badge reported reported-no">${AMENITY_ANSWER_ICONS.no} ${escapeHtml(a.label)}: No <em>${n} report${n === 1 ? '' : 's'}</em></span>`;
      }
      return '';
    }
    return `<span class="feature-badge community">${amenityAnswerIcon(a, 'yes')} ${a.label} <svg class="ico ico-fill" aria-hidden="true"><use href="#i-star"></use></svg></span>`;
  }).join('');
}

/* The unified "✅ Confirmed by visitors" block: bathroom + store community confirmations together
 * in one flat row (icons distinguish them; no internal split). Empty → returns '' so the whole
 * block collapses.
 *
 * Two exclusions, for different reasons:
 *   accessible  — has its own prominent badge higher up; a second one is duplication.
 *   hasRestroom — asymmetric by design. Its job is the confirmed-NO case, which prunes the pin
 *                 from the map. Confirmed YES already does its work by removing the "not listed
 *                 as having a public restroom" doubt line; a "Public restroom ⭐" badge on top of
 *                 that says nothing, since every pin here is a bathroom to begin with. */
function communitySummaryHtml(loc){
  const bSummary = amenityCache[loc.id];
  const sSummary = storeFeatureCache[loc.id];
  return communityConfirmedBadges(loc, BATHROOM_AMENITIES, bSummary, ['accessible', 'hasRestroom', ...FACT_KEYS])
       + communityConfirmedBadges(loc, STORE_FEATURES, sSummary);
}
function communitySectionHasContent(loc){ return communitySummaryHtml(loc) !== ''; }

/* The two READ-ONLY feature blocks, extracted so both the signed-in and signed-out popup
 * branches can render the identical markup (same element ids, so attachAmenityHandlers
 * refreshes them either way).
 *
 * These were inside the isLoggedIn() branch, which meant a logged-out visitor saw only the
 * sign-in hint — no "What visitors say", no OSM bathroom features. Since the pitch is
 * "no account needed", that is what most first-time visitors saw: changing tables and
 * restroom type were in the data and confirmed, and simply never rendered for them.
 * aggregates/ and amenityOverrides/ are both `allow read: if true`, and fetchCommunityDoc()
 * on popupopen was never auth-gated, so the data was already arriving — only the markup
 * was withheld. Writing still requires sign-in; nothing below is a write path. */
function communityBlockHtml(loc){
  return `<div class="community-section${communitySectionHasContent(loc) ? '' : ' is-empty'}" id="community-section-${loc.id}">
      ${plate('What visitors say')}
      <div class="feature-badges" id="community-summary-${loc.id}">${communitySummaryHtml(loc)}</div>
    </div>`;
}
function osmFeatureBlockHtml(loc){
  return `<div class="feature-summary osm-bathroom-section${osmBathroomHasContent(loc) ? '' : ' is-empty'}">${plate('Bathroom features')}<div class="feature-badges" id="feature-summary-${loc.id}">${amenitySummaryHtml(amenityCache[loc.id], loc)}</div></div>`;
}
/* Tips are `allow read: if true` as well. Logged-out visitors get the list without the
 * compose row — "need a key, buzzer required" is exactly the kind of thing worth seeing
 * before you drive somewhere, and it costs nothing to show. */
/* "Where is it inside?" — one tap, posted as an ordinary tip.
 *
 * Finding the door once you're in the building is a real complaint (users of the IBD apps praise
 * exactly this), and other apps show the floor. It rides on tips rather than a new vote field on
 * purpose: tips are already public, moderated in FlushPanel and allowed by the rules, so this
 * needs no rules or Cloud Function change. The fixed wording keeps them consistent and easy to
 * moderate. The chips hide once anyone has said where it is. */
const WHERE_INSIDE = [
  { key: 'back',      label: 'In the back',         text: 'Restroom is in the back of the store' },
  { key: 'entrance',  label: 'By the entrance',     text: 'Restroom is by the entrance' },
  { key: 'registers', label: 'Past the registers',  text: 'Restroom is past the registers' },
  { key: 'upstairs',  label: 'Upstairs',            text: 'Restroom is upstairs' },
  { key: 'downstairs',label: 'Downstairs',          text: 'Restroom is downstairs' },
  { key: 'outside',   label: 'Outside the building',text: 'Restroom is outside, around the building' },
];
const tipSaysWhere = (t) => /^restroom is /i.test(String((t && (t.text || t)) || ''));
function tipsSectionHtml(loc, canWrite){
  return `<div class="tips-section">
      ${plate('Tips')}
      <ul class="tips-list" id="tips-list-${loc.id}"><li style="color:#999;">Loading…</li></ul>
      ${canWrite ? `<div class="where-inside" id="where-inside-${loc.id}" hidden>
        <div class="where-q">Where is the restroom inside?</div>
        <div class="where-chips">${WHERE_INSIDE.map(w => `<button type="button" class="where-chip" data-where="${w.key}">${escapeHtml(w.label)}</button>`).join('')}</div>
      </div>
      <div class="tip-input-row">
        <input type="text" class="tip-input" id="tip-input-${loc.id}" maxlength="${MAX_TIP_LENGTH}" placeholder="e.g. need a key, buzzer required" />
        <button class="btn btn-amber tip-submit" id="tip-submit-${loc.id}">Add</button>
      </div>` : ''}
    </div>`;
}

function amenitySummaryHtml(summary, loc){
  // OSM-verified bathroom badges only — community confirmations now live in the unified
  // "What visitors say" block above. Same two exclusions as that block: 'accessible' has its
  // own prominent badge, and 'hasRestroom' says nothing useful in the affirmative.
  const verified = osmVerifiedBadges(loc, BATHROOM_AMENITIES, summary, ['accessible', 'hasRestroom', ...FACT_KEYS]);
  if(!summary && !verified) return '<span class="feature-badge unconfirmed">Loading features…</span>';
  if(!verified) return '<span class="feature-badge unconfirmed">Nothing verified yet</span>';
  return verified;
}

// Same "confirmed" rule as the summary badges (at least 2 yes-votes, and more yes than no),
// specifically for wheelchair accessibility — used both for the prominent popup badge and for
// filtering the list view.
function isConfirmedAccessible(summary){
  if(!summary || !summary.accessible) return false;
  const x = summary.accessible;
  return isConfirmedYes(x);
}

// Compact head-row ♿ indicator (sits next to the chain badge / gas icon so accessibility is
// visible at a glance without scrolling to the feature badges). Mirrors accessibleBadgeHtml's
// signal priority: community confirmation (green) outranks an OSM listing (teal). Empty when unknown.
function accessIndicatorHtml(locId){
  const loc = locationsById[locId];
  if(!loc) return '';
  const summary = amenityCache[locId];
  const communityYes = (summary && isConfirmedAccessible(summary)) || (loc.conf && loc.conf.accessible);
  const osmYes = (loc.osm && loc.osm.accessible) || loc.wheelchair === 'yes' || loc.wheelchair === 'designated';
  // OSM wheelchair=limited: partially step-free (tight turns, assistance may be needed).
  // Deliberately NOT folded into "accessible" — someone who needs step-free access and finds
  // a door they can't use is worse off than someone who was told it was uncertain.
  const limited = isAccessLimited(loc);
  if(!communityYes && !osmYes && !limited) return '';
  if(!communityYes && !osmYes && limited){
    const t = ACCESS_LISTED.limited;
    return `<span class="access-indicator limited" title="${t}" aria-label="${t}">♿</span>`;
  }
  const cls = communityYes ? 'access-indicator community' : 'access-indicator verified';
  const title = communityYes ? 'Wheelchair accessible — confirmed by visitors' : ACCESS_LISTED.yes;
  return `<span class="${cls}" title="${title}" aria-label="${title}">♿</span>`;
}

// Some public restrooms (park comfort stations especially) only open for part of the year.
// Sources flag them as seasonal but almost never say WHICH months, so this is shown as a
// caveat and deliberately does NOT drive open/closed — inventing a season would be a guess.
/* US holidays when stores and parks often keep other hours, by the phone's date. No listing carries
 * holiday hours, so on these days the cards say so instead of sounding sure. */
function usHoliday(d){
  const m = d.getMonth() + 1, day = d.getDate(), dow = d.getDay(), y = d.getFullYear();
  const fixed = { '1-1': 'New Year\u2019s Day', '7-4': 'July 4th', '12-24': 'Christmas Eve', '12-25': 'Christmas Day', '12-31': 'New Year\u2019s Eve' }[m + '-' + day];
  if(fixed) return fixed;
  if(m === 5 && dow === 1 && day > 24) return 'Memorial Day';
  if(m === 9 && dow === 1 && day < 8) return 'Labor Day';
  if(m === 11 && dow === 4 && day > 21 && day < 29) return 'Thanksgiving';
  if(dow === 0 && (m === 3 || m === 4)){          // Easter (Gregorian computus)
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, e = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - e - (c % 4)) % 7, k = Math.floor((a + 11 * e + 22 * l) / 451), n = e + l - 7 * k + 114;
    if(m === Math.floor(n / 31) && day === (n % 31) + 1) return 'Easter';
  }
  return '';
}
function holidayNoteHtml(cls){
  const h = usHoliday(new Date());
  return h ? `<div class="${cls || 'hours-line'} holiday-note">${ico('warning')} <span>It\u2019s ${h}. Hours may differ today.</span></div>` : '';
}
function seasonalNoteHtml(loc){
  return (loc && loc.seasonal)
    ? '<div class="hours-line seasonal-note">⚠️ Seasonal — may be closed in winter</div>'
    : '';
}

/* Access is ONE three-state answer for every location: public, customer, or unknown.
 *
 * PUBLIC is the default and carries no flag. A convenience store, a travel plaza, a rest area —
 * you walk in. Assuming otherwise would bury 27,000 usable restrooms behind a caveat nobody
 * needs.
 *
 * CUSTOMER and UNKNOWN are the exceptions, and only those are worth surfacing:
 *   customer  the operator's data says so (metro cafes, where you buy something first)
 *   unknown   the source described this place and did NOT evidence a restroom — 353 Circle K
 *             stores whose own API lists air and ATM but omits the restroom it lists for the
 *             other 5,950, and 651 rest-area polygons and bare points with no facility tags.
 *             Those are not "we forgot to look", they are "we looked and found nothing".
 *
 * Read from wherever the source put it. metroInfo.access came from the metro imports and
 * osm.restroomUnconfirmed from the chain ones; unifying them in the DATA would mean rewriting
 * thousands of records to say what this function can derive. One reader, no migration. */
/* Attribution for the most recent rating.
 *
 * Free: lastRatedBy is written by the aggregate Cloud Function into a document the popup already
 * fetches, so no extra read. Absent on every aggregate written before that function ships, and on
 * ratings from before usernames existed — so this renders nothing rather than "by undefined".
 * Escaped because it is user-chosen text. */
function ratedByHtml(agg){
  const who = agg && typeof agg.lastRatedBy === 'string' ? agg.lastRatedBy.trim() : '';
  return who ? ` by ${escapeHtml(who.slice(0, 40))}${supporterBadge(who)}` : '';
}

/* What the source lists: 'public' | 'customer' | 'key' | 'restricted' | 'unknown'.
 *
 * Only words that mean "open to anyone" count as public. The tag is free text in OpenStreetMap, and
 * anything unrecognised used to fall through to 'public', so dorm bathrooms tagged "residents" and
 * staff rooms tagged "employees" (51 places) were offered as public restrooms. A word this doesn't
 * know is now 'unknown'. build-public-toilets.js drops the restricted ones on the next rebuild. */
const ACCESS_RESTRICTED = /^(private|no)$|resident|student|employee|staff|faculty|guest|member|passenger|school|restricted/;
function accessState(loc){
  const mi = (loc && loc.metroInfo) || null;
  if(mi){
    const a = String(mi.access || '').trim().toLowerCase();
    if(!a) return 'unknown';                              // import with the tag absent
    if(a === 'customer' || a === 'customers') return 'customer';
    if(a === 'public' || a === 'yes' || a === 'permissive') return 'public';
    if(ACCESS_RESTRICTED.test(a)) return 'restricted';
    if(/^(key|code)$|qr code/.test(a)) return 'key';
    return 'unknown';
  }
  if(loc && loc.osm && loc.osm.restroomUnconfirmed) return 'unknown';
  return 'public';
}
/* "Customer" on a chain's store is our rule for the whole chain (every Dunkin', Starbucks and Waffle
 * House record carries it), not something anyone listed or checked for that one store. On a public
 * restroom it is the source's own tag for that place. The wording keeps the two apart. */
function accessFromChainRule(loc){
  return accessState(loc) === 'customer' && !isPublicRestroomChain(loc.chain);
}
/* How you get in, from the best evidence there is: an in-person or confirmed check, then what most
 * visitors say, then what the source lists. { state: 'open'|'customers'|'key'|'code', by }, or null
 * when nobody says. */
function entryState(loc){
  const v = verifiedAccess(loc);
  if(v) return { state: v.state, by: 'checked' };
  const lead = communityLeading(loc, 'access');
  if(lead && ACCESS_USABLE.has(lead[0])) return { state: lead[0], by: 'visitors' };
  const a = accessState(loc);
  if(a === 'customer') return { state: 'customers', by: accessFromChainRule(loc) ? 'chain' : 'listed' };
  if(a === 'key') return { state: 'key', by: 'listed' };
  return null;
}
// Listed for a closed group, and nobody who has been there says otherwise.
function isRestrictedPlace(loc){ return accessState(loc) === 'restricted' && !entryState(loc); }
/* The line people need before they set off, for the Bathroom Now card. Nothing for "walk right in"
 * or for a checked place, which has its own line. "Listed as" because it is the chain's or the
 * map's word, not a visit. */
function entryNoteText(loc){
  const e = entryState(loc);
  if(!e || e.by === 'checked') return '';
  const who = e.by === 'visitors' ? ', visitors say' : '';
  if(e.by === 'chain') return 'Usually customers only. Not confirmed at this one, so you may need to buy something.';
  return e.state === 'customers' ? (who ? 'Customers only' + who : 'Listed as customers only') + '. You may need to buy something.'
    : e.state === 'key' ? (who ? 'Ask for a key' + who : 'Listed as needing a key or code') + '.'
    : e.state === 'code' ? 'Door code, ask staff' + who + '.' : '';
}
// The same fact, short, for a list row.
function entryChipHtml(loc){
  const e = entryState(loc);
  const t = e && { customers: e.by === 'chain' ? 'Usually customers only' : 'Customers only', key: 'Key or code needed', code: 'Key or code needed' }[e.state];
  return t ? `<span class="list-fact">${ico('lock')} ${t}</span>` : '';
}

// Kept as a thin wrapper: Bathroom Now deprioritises unknowns rather than dropping them. The
// asymmetry matters — getting hours wrong costs a locked door, but sending someone somewhere
// they aren't welcome is worse for exactly the people who rely on this most.
function accessKnown(loc){
  return accessState(loc) !== 'unknown';
}

/* Is this a location where "is there even a restroom?" is worth asking?
 *
 * Only where the operator's own data describes the store and doesn't list a public restroom.
 * Asking it everywhere would be noise and would train people to dismiss it. Scoped to
 * osm.restroomUnconfirmed — 320 Circle K stores at present.
 *
 * Note this is a different question from access-unknown: for the OSM statewide sets a human
 * already confirmed a toilet exists, and what's missing is who may use it. */
function restroomDoubted(loc){
  if(!(loc && loc.osm && loc.osm.restroomUnconfirmed)) return false;
  /* Never ask a question the data already answers. amenitySettled() covers admin overrides and
   * community votes, but it knows nothing about the SOURCE data — so a positive claim there has
   * to be checked here. No record carries both signals today (verified: 1,032 doubted, 0 of them
   * claiming a toilet), but that is a property of the current imports rather than a rule, and the
   * next import could set both on one record. */
  if(loc.osm.restroomConfirmed) return false;                 // the operator's own data says yes
  if((loc.meta || {}).toilets === 'yes') return false;        // OSM survey says yes
  return true;
}

/* The community has said, at CONFIRM_THRESHOLD strength, that there is no public restroom here.
 * Hidden from the map and from Bathroom Now — but the record stays, so nothing is destroyed and
 * a future re-import can't resurrect it. Same shape as a confirmed-closed location. */
function isConfirmedNoRestroom(loc){
  if(!loc) return false;
  // Listed for residents, students, staff or guests: not a restroom for the public.
  if(isRestrictedPlace(loc)) return true;
  const s = amenityCache[loc.id];
  // A live confirmed YES wins over everything, so a stale baked "no" can be overturned by the
  // community without waiting for the next bake.
  if(s && isConfirmedYes(s.hasRestroom)) return false;
  if(s && isConfirmedNo(s.hasRestroom)) return true;
  // Otherwise fall back to the BAKED value. bake-confirmed.js writes loc.confNo from the vote
  // export, so this works on page load for every pin. The live cache is only populated for
  // locations whose popup has been opened — relying on it alone (the v2.6.0 bug) meant the hide
  // silently did nothing until you tapped the pin, which is the one moment it doesn't matter.
  return !!(loc.confNo && loc.confNo.hasRestroom);
}

/* Does the operator actually say there's a public restroom here?
 *
 * Circle K's API lists a services array per store, and NA_PUBLIC_RESTROOMS appears on 4,583 of
 * them and not on 320 others that DO list other services. That variation is what makes it
 * trustworthy — a flag present on every record would be a template, not a fact.
 *
 * Absence still isn't proof of absence, so `restroomUnconfirmed` never hides a pin or claims
 * there's no toilet. It only tells Bathroom Now to prefer somewhere the operator vouches for. */
function restroomUnconfirmed(loc){
  return !!(loc && loc.osm && loc.osm.restroomUnconfirmed);
}

// A location is a confident Bathroom Now recommendation when we know who may use it AND
// nobody has told us the restroom might not be there.
function goodRecommendation(loc){
  return accessKnown(loc) && !restroomUnconfirmed(loc);
}

// True when the only accessibility signal is OSM's "limited" — partial step-free access.
/* What the map data says about step-free access, worded as a listing. These come from OpenStreetMap
 * tags, sometimes about the store's door and not the restroom, so they never say "verified": someone
 * may plan a trip around it. Only visitors' answers read as confirmed. */
const ACCESS_LISTED = {
  yes: 'Listed as wheelchair accessible. Not confirmed by a visitor',
  limited: 'Listed as limited step-free access. Not confirmed by a visitor',
  no: 'Listed as not step-free. Not confirmed by a visitor',
};
function isAccessLimited(loc){
  return !!(loc && ((loc.osm && loc.osm.accessibleLimited) || loc.wheelchair === 'limited'));
}

function accessibleBadgeHtml(locId){
  // Community confirmations are the strongest signal and win when present.
  const summary = amenityCache[locId];
  if(summary && isConfirmedAccessible(summary)){
    return `<div class="accessible-badge">♿ Wheelchair accessible — confirmed by visitors</div>`;
  }
  const loc = locationsById[locId];
  // Baked community confirmation (from a prior votes bake) also counts as visitor-confirmed.
  if(loc && loc.conf && loc.conf.accessible){
    return `<div class="accessible-badge">♿ Wheelchair accessible — confirmed by visitors</div>`;
  }
  // Fall back to accessibility data baked into the location files (sourced from
  // OpenStreetMap wheelchair / toilets:wheelchair tags at bake time).
  const osmAccessible = loc && ((loc.osm && loc.osm.accessible) || loc.wheelchair === 'yes' || loc.wheelchair === 'designated');
  if(osmAccessible){
    return `<div class="accessible-badge">♿ ${ACCESS_LISTED.yes}</div>`;
  }
  if(isAccessLimited(loc)){
    return `<div class="accessible-badge access-limited">♿ ${ACCESS_LISTED.limited}</div>`;
  }
  return '';
}

/* What nobody has confirmed yet, said plainly (Dec 2026). A blank used to read as "no" to some
 * and "probably fine" to others. Unknown stays unknown: never yes, never no. A listed "not
 * step-free" says who it came from. Hours unknown is already the hours line's job. */
const ENTRY_KNOWN = new Set(['open', 'customers', 'key', 'code']);
function factsUnknownHtml(locId){
  const loc = locationsById[locId];
  if(!loc) return '';
  const out = [];
  const summary = amenityCache[locId];
  const stepFreeKnown = (summary && isConfirmedAccessible(summary)) || (loc.conf && loc.conf.accessible)
    || (loc.osm && loc.osm.accessible) || loc.wheelchair === 'yes' || loc.wheelchair === 'designated' || isAccessLimited(loc);
  if(!stepFreeKnown){
    out.push(isConfirmedNotAccessible(loc)
      ? `<span class="fact-known-no">♿ ${loc.confNo && loc.confNo.accessible ? 'Not step-free — confirmed by visitors' : ACCESS_LISTED.no}</span>`
      : '<span>♿ Step-free access unverified</span>');
  }
  const lead = communityLeading(loc, 'access');
  if(!(lead && ENTRY_KNOWN.has(lead[0])) && !['key', 'restricted'].includes(accessState(loc))) out.push('<span>🔑 Key requirement unknown</span>');
  return out.length ? `<div class="fact-unknowns">${out.join('')}</div>` : '';
}

// Community data now comes from ONE aggregate-doc read per popup open (the Cloud Function
// maintains per-amenity answer tallies in aggregates/{locId}.amen). Constant cost regardless of
// how many people voted — replaces the old scan of every vote doc at the location (2 queries).
// A short TTL lets the popup's separate sub-loads (ratings, amenities, store features) share a
// single fetch; post-vote refreshes within the TTL render the optimistic local bump instead.
const communityFetchCache = {};   // locId -> { ts, promise }
const COMMUNITY_TTL_MS = 15000;
const communityFetchFailed = new Set();   // locIds whose last aggregate read errored
function fetchCommunityDoc(locId){
  const hit = communityFetchCache[locId];
  const now = Date.now();
  if(hit && now - hit.ts < COMMUNITY_TTL_MS) return hit.promise;
  const promise = (async () => {
    let data = {};
    try{
      const {db, doc, getDoc} = await fb();
      const snap = await getDoc(doc(db, 'aggregates', fsId(locId)));
      data = snap.exists() ? (snap.data() || {}) : {};
    }catch(e){
      console.error('community doc load failed', e);
      /* Don't let a failed read sit in the cache looking like an empty location — on a weak
       * signal that rendered as "No ratings yet" on a place that has ratings. Drop it so the
       * popup's retry (and the next open) reads again. */
      communityFetchFailed.add(locId);
      setTimeout(() => { if(communityFetchCache[locId] && communityFetchCache[locId].ts === now) delete communityFetchCache[locId]; }, 0);
      return data;
    }
    communityFetchFailed.delete(locId);
    const amen = data.amen || {};
    const build = defs => {
      const s = {};
      defs.forEach(a => {
        const c = amen[a.key] || {};
        const cell = { yes: c.yes > 0 ? c.yes : 0, no: c.no > 0 ? c.no : 0 };
        // Multi-state amenities carry per-state counts alongside yes/no on the same cell.
        // Dropping them here was the second half of the bug: even once the function started
        // writing them, the client would have thrown them away on read.
        if(isMultiState(a)) a.states.forEach(st => {
          if(st !== 'unknown') cell[st] = c[st] > 0 ? c[st] : 0;
        });
        s[a.key] = cell;
      });
      return s;
    };
    amenityCache[locId] = build(BATHROOM_AMENITIES);
    storeFeatureCache[locId] = build(STORE_FEATURES);
    return data;
  })();
  communityFetchCache[locId] = { ts: now, promise };
  return promise;
}

async function loadAmenitySummary(locId){
  try{
    await fetchCommunityDoc(locId);
    return amenityCache[locId];
  }catch(e){ console.error('loadAmenitySummary failed', e); return null; }
}

// ---- Store features: asked through the shared question pool (pickVisitQuestions); stored in myVote.storeFeatures ----


// Store features render as a compact icon row in the popup head (beside the store name) rather
// than a labelled section. Gas in particular was never votable — OSM-known, display-only — so a
// whole section for it read as clutter. Selection rule is unchanged: OSM-verified only, since
// community-confirmed features already appear in the "What visitors say" block.
// Every icon carries title + aria-label — an icon must never be the only cue.
function storeFeatureIconsHtml(loc, summary){
  const osm = (loc && loc.osm) || {};
  const conf = (loc && loc.conf) || {};
  const pill = (glyph, label) =>
    `<span class="store-icon" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" role="img">${glyph}</span>`;
  const out = [];
  if(osm.gas) out.push(pill(ico('fuel'), 'Gas station'));
  STORE_FEATURES.forEach(a => {
    if(!osm[a.key]) return;
    if(conf[a.key]) return;
    if(isConfirmedYes(summary && summary[a.key])) return;
    out.push(pill(amenityAnswerIcon(a, 'yes'), a.label + ' — verified'));
  });
  return out.join('');
}

function refreshStoreIcons(loc){
  const el = document.getElementById('store-icons-' + loc.id);
  if(el) el.innerHTML = storeFeatureIconsHtml(loc, storeFeatureCache[loc.id]);
}
// Same, for the OSM bathroom-features section. The exclusions must match amenitySummaryHtml
// exactly, or the section reports content it will not render and shows up empty.
function osmBathroomHasContent(loc){
  return osmVerifiedBadges(loc, BATHROOM_AMENITIES, amenityCache[loc.id], ['accessible', 'hasRestroom', ...FACT_KEYS]) !== '';
}

async function loadStoreFeatureSummary(locId){
  try{
    await fetchCommunityDoc(locId);
    return storeFeatureCache[locId];
  }catch(e){ console.error('loadStoreFeatureSummary failed', e); return null; }
}


// Funny captions for each star level
const storeQuips = {
  1: ["Regret.", "Bold choice.", "Lost Cause.", "Keep driving.", "Ain't it."],
  2: ["It's open.", "Not their best work.", "Needs Improvement.", "Quick stop.", "Mid."],
  3: ["It'll do.", "Exactly as expected.", "Reliable Stop.", "Solid rest stop.", "Respectable."],
  4: ["Nice surprise.", "Pretty good.", "Local Favorite.", "One of the good ones.", "Certified good."],
  5: ["I'd come back.", "Nailed it.", "Legendary.", "Destination Stop.", "No notes."]
};
const bathroomQuips = {
  1: ["Thoughts and prayers.", "Character building.", "Hazard Zone.", "Use the woods.", "Absolutely not."],
  2: ["Proceed carefully.", "I've seen worse.", "Brave Soul.", "Bring sanitizer.", "Risky."],
  3: ["No complaints.", "Serviceable.", "Job Done.", "It'll work.", "We survived."],
  4: ["Surprisingly civilized.", "I'd recommend it.", "First Class.", "Surprisingly clean.", "Certified clean."],
  5: ["A modern masterpiece.", "Hall of Fame.", "Royal Flush.", "Worth the stop.", "Peak restroom."]
};
/* Safety reads differently from the other two: the low end is somebody telling the next person
 * not to stop, so it stays plain rather than playful. "Thoughts and prayers" is funny about a
 * dirty toilet and not about feeling unsafe. */
const safeQuips = {
  1: ["Trust your instincts.", "Time to leave.", "Didn't feel safe.", "Keep driving.", "Hard pass."],
  2: ["Stay alert.", "A little sketchy.", "Watch your surroundings.", "Not very comfortable.", "Better in daylight."],
  3: ["Felt okay.", "Average vibes.", "Nothing unusual.", "No major concerns.", "About what you'd expect."],
  4: ["Felt safe.", "Comfortable stop.", "Well maintained.", "I'd stop again.", "Good atmosphere."],
  5: ["Safe and welcoming.", "Peace of mind.", "Couldn't ask for better.", "Top-tier stop.", "Exceptionally comfortable."]
};
const QUIP_SETS = { store: storeQuips, bathroom: bathroomQuips, safe: safeQuips };
function quipFor(type, val){
  if(!val) return 'Tap to rate';
  const set = QUIP_SETS[type];
  const options = set && set[val];
  if(!options) return '';
  return options[Math.floor(Math.random() * options.length)];
}

/* ---------- Connectivity ----------
 *
 * navigator.onLine cannot be trusted on its own. It reports whether a network INTERFACE exists,
 * not whether anything answers — and on iOS it commonly stays true in airplane mode, which is
 * exactly the case this app cares about. Every offline behaviour hung off that flag and so none
 * of them fired.
 *
 * What is trustworthy is what actually happened. So connectivity is tracked from OUTCOMES: a
 * request that completed means online, a request that failed to reach the network means offline.
 * navigator.onLine is still used, but only in the direction it is reliable — when it says false
 * it is telling the truth.
 *
 * A probe runs on demand rather than on a timer, because polling a server every few seconds to
 * discover something the next real request will tell you is a battery cost for no information —
 * and battery is not free to someone stopped in a dead zone.
 */
let _netOk = true;
let _netProbeAt = 0;

function isOffline(){ return _netOk === false; }

function markNet(ok){
  if(_netOk === ok) return;
  _netOk = ok;
  syncOfflineBar();
}

/* A tiny same-origin request. HEAD on a file the service worker will not answer from cache, with
 * a cache-buster, so a success genuinely means the network replied rather than the cache did. */
async function probeNet(){
  if(navigator.onLine === false){ markNet(false); return false; }
  const now = Date.now();
  if(now - _netProbeAt < 10000) return _netOk;     // do not hammer it
  _netProbeAt = now;
  try{
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    await fetch('./manifest.webmanifest?probe=' + now, { method:'HEAD', cache:'no-store', signal: ctl.signal });
    clearTimeout(t);
    markNet(true);
    return true;
  }catch(e){ markNet(false); return false; }
}

/* Map pictures are kept only where someone has looked. Where there are none the map is a plain background
 * with pins on it, which looks broken unless something says what still works. */
var _tilesMissing = false;
function syncOfflineBar(){
  const bar = document.getElementById('offlineBar');
  if(!bar) return;
  bar.hidden = !isOffline();
  if(!isOffline()) _tilesMissing = false;
  const t = bar.querySelector('.ob-text');
  if(t) t.textContent = _tilesMissing
    ? 'Offline \u2014 no map pictures saved here, but the pins, Closest list and Bathroom Now still work.'
    : 'Offline \u2014 showing what you\u2019ve already loaded. Ratings and tips will upload when you\u2019re back.';
}

/* The events are still worth listening to — 'offline' is reliable when it fires, and 'online'
 * is a good moment to check whether it is actually true. */
window.addEventListener('offline', () => markNet(false));
window.addEventListener('online', () => probeNet());
/* Coming back to the app is the other moment worth re-checking: a phone that was in a dead zone
 * has usually moved by the time it is unlocked again. */
document.addEventListener('visibilitychange', () => { if(!document.hidden) probeNet(); });
probeNet();

// Wait for the Firebase module script (loaded separately) to finish initializing
async function fb(){
  while(!window.__fb){
    await new Promise(r => setTimeout(r, 20));
  }
  return window.__fb;
}

// A per-browser anonymous ID so "your" vote can be found again on this device
function getClientId(){
  let id = localStorage.getItem('stewarts_client_id');
  if(!id){
    id = 'c_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('stewarts_client_id', id);
  }
  return id;
}

// The "effective" identity used everywhere data gets saved: your logged-in account if you're
// logged in, otherwise the same anonymous per-device ID as before. This is what lets logging
// in make your ratings/name follow you across devices instead of being stuck to one phone.
function getEffectiveId(){
  return (window.__currentUser && window.__currentUser.uid) || getClientId();
}
/* Has a real account. An anonymous Firebase user (created only by "Rate without an account")
 * is NOT logged in: no passport, no account screen, no leaderboard, no tips or reports — the
 * whole app treats them as signed out. isAnonUser() is the one place that tells them apart. */
function isLoggedIn(){
  const u = window.__currentUser;
  return !!(u && u.uid && !u.isAnonymous);
}
function isAnonUser(){
  const u = window.__currentUser;
  return !!(u && u.uid && u.isAnonymous);
}

// Turns a plain username into the fake email Firebase's login system needs internally —
// nobody ever sees this, it's just how we get "username + password" out of a system built
// around email addresses.
/* The name to show for the signed-in user.
 *
 * usernameToEmail() LOWERCASES what you typed to build the synthetic auth address, and every
 * reader recovered the name from that address — so "Dave" was stored as dave@stewarts-map.local
 * and came back as "dave", with the account panel then shouting it as "DAVE". Three
 * presentations, none of them what anyone chose.
 *
 * Firebase Auth has displayName for exactly this. It is set at sign-up with the original casing
 * and preferred everywhere. The email local part remains the fallback for accounts created before
 * this existed — including the first one. */
function displayNameFor(user){
  const u = user || window.__currentUser;
  if(!u) return '';
  /* A Google account's displayName and email are the person's real name and Gmail address.
   * Neither is ever shown or written: its public name is the username it picked from the
   * register, and until it picks one it has no name at all (ratings carry none). */
  if(isGoogleUser(u)) return googleNameFor(u.uid);
  const dn = typeof u.displayName === 'string' ? u.displayName.trim() : '';
  if(dn) return dn.slice(0, 40);
  return u.email ? String(u.email).split('@')[0].slice(0, 40) : '';
}

function usernameToEmail(username){
  const clean = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  return clean + '@stewarts-map.local';
}

/* Basic shape check, mirroring looksLikeEmail() in functions/index.js. Whether an address is
 * DELIVERABLE cannot be decided here — that is what the confirmation link is for. This only
 * catches a typo before the account is created around it. */
function looksLikeEmail(e){
  return typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

/* Store a recovery address and send its confirmation link.
 *
 * Shared by signup and the account panel. Returns a reason rather than throwing, because both
 * callers show it inline. */
async function saveRecoveryEmail(email){
  try{
    const {functions, httpsCallable} = await fb();
    await httpsCallable(functions, 'setRecoveryEmail')({ email });
    return { ok: true };
  }catch(e){
    const code = (e && e.code) || '';
    if(code.includes('resource-exhausted')) return { ok: false, reason: e.details && e.details.limit === 'day' ? "That's the limit for today. Try again tomorrow." : 'Just sent one — give it a minute.' };
    if(code.includes('invalid-argument')) return { ok: false, reason: "That doesn't look like an email address." };
    console.error('saveRecoveryEmail failed', code, e);
    return { ok: false, reason: "Couldn't send the confirmation email — try again later." };
  }
}

/* The taken-usernames register (firestore.rules: usernames/ + usernameOwners/). Username
 * logins are unique in Firebase Auth already; the register is what will stop a sign-in with
 * another kind of login (Google) from picking a name someone has. Both calls are best-effort:
 * a failure here never fails a sign-up or a log-in, because for username accounts Auth is still
 * the real guarantee. */
async function usernameTaken(name){
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'usernames', String(name).toLowerCase()));
    return snap.exists();
  }catch(e){ return false; }      // can't tell (offline, or the rules aren't live yet): let Auth decide
}
async function claimUsername(name, who){
  const lower = String(name || '').trim().toLowerCase();
  const user = who || window.__currentUser;
  if(!user || user.isAnonymous || !/^[a-z0-9_]{3,20}$/.test(lower)) return false;
  try{
    const {db, doc, writeBatch, serverTimestamp} = await fb();
    const b = writeBatch(db);
    b.set(doc(db, 'usernames', lower), { name: String(name).trim(), at: serverTimestamp() });   // no uid: see firestore.rules
    b.set(doc(db, 'usernameOwners', user.uid), { name: lower, at: serverTimestamp() });
    await b.commit();
    try{ localStorage.setItem('br_name_claimed', user.uid); }catch(e){}
    return true;
  }catch(e){
    console.warn('username register: not claimed', e && e.code);   // usually: already listed
    return false;
  }
}
/* An account made before the register existed (and missed by the backfill) lists itself the
 * next time it logs in or opens the app. Once it's listed, once per account per device. */
function claimOwnUsernameOnce(who){
  const u = who || window.__currentUser;
  if(!u || u.isAnonymous || !u.email || !/@stewarts-map\.local$/.test(u.email)) return;
  try{ if(localStorage.getItem('br_name_claimed') === u.uid) return; }catch(e){}
  (async () => {
    try{
      const {db, doc, getDoc} = await fb();
      if((await getDoc(doc(db, 'usernameOwners', u.uid))).exists()){ localStorage.setItem('br_name_claimed', u.uid); return; }
    }catch(e){ return; }     // rules not live yet, or offline: try another day
    // The login name is what the rules accept; the display name only supplies its casing.
    const login = u.email.split('@')[0];
    const dn = displayNameFor(u);
    if(!/^[a-z0-9_]{3,20}$/.test(login)){ try{ localStorage.setItem('br_name_claimed', u.uid); }catch(e){} return; }   // an old name outside today's rules: nothing to list
    claimUsername(dn.toLowerCase() === login ? dn : login, u);
  })();
}
// Covers people who stay signed in and never see the log-in form again.
window.addEventListener('authStateReady', () => setTimeout(() => claimOwnUsernameOnce(), 4000));

/* ---------- Continue with Google ----------
 * A Google account keeps its uid on every device, so its ratings and passport follow it. Its
 * public name comes only from the taken-names register: usernameOwners/{uid} says which name,
 * usernames/{name} gives the casing it was picked with. The rules already accept that, and
 * refuse any other name on its ratings, so the real Google name can't leak through a write. */
function isGoogleUser(u){
  u = u || window.__currentUser;
  if(!u || u.isAnonymous) return false;
  if(u.email && /@stewarts-map\.local$/.test(u.email)) return false;   // a username account
  return (u.providerData || []).some(p => p && p.providerId === 'google.com');
}
const _googleNames = {};
function googleNameFor(uid){
  if(_googleNames[uid] !== undefined) return _googleNames[uid];
  try{
    const c = JSON.parse(localStorage.getItem('br_gname') || 'null');
    if(c && c.uid === uid && typeof c.name === 'string') return (_googleNames[uid] = c.name);
  }catch(e){}
  return '';
}
function rememberGoogleName(uid, name){
  _googleNames[uid] = name || '';
  try{ localStorage.setItem('br_gname', JSON.stringify({ uid, name: name || '' })); }catch(e){}
}
/* One read (two once picked), when a Google account signs in or opens the app. A failed read
 * keeps whatever this device knew; it never invents a name. */
async function loadGoogleName(u){
  u = u || window.__currentUser;
  if(!isGoogleUser(u)) return '';
  try{
    const {db, doc, getDoc} = await fb();
    const own = await getDoc(doc(db, 'usernameOwners', u.uid));
    if(!own.exists()){ rememberGoogleName(u.uid, ''); return ''; }
    const lower = String(own.data().name || '');
    let name = lower;
    try{
      const pub = await getDoc(doc(db, 'usernames', lower));
      const n = pub.exists() && pub.data().name;
      if(typeof n === 'string' && n.toLowerCase() === lower) name = n;
    }catch(e){}
    rememberGoogleName(u.uid, name);
    return name;
  }catch(e){ return googleNameFor(u.uid); }
}
window.addEventListener('authStateReady', async () => {
  const u = window.__currentUser;
  if(!isGoogleUser(u)) return;
  await loadGoogleName(u);
  updateAccountUI();
});

function googleErrorText(e){
  const code = (e && e.code) || '';
  if(code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return '';
  if(code === 'auth/popup-blocked') return 'Your browser blocked the Google window. Allow pop-ups for bathroomreport.app, or use a username below.';
  if(code === 'auth/network-request-failed') return 'No connection — try again.';
  if(code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/web-storage-unsupported')
    return "Google sign-in doesn't work in this browser. Open bathroomreport.app in Safari or Chrome, or use a username below.";
  if(code === 'auth/operation-not-allowed') return "Google sign-in isn't available right now. Use a username below.";
  console.error('googleSignIn failed', code, e);
  return "Couldn't sign in with Google — try again, or use a username below.";
}

/* Must be reached straight from the tap: Safari only opens the Google window inside the
 * gesture, so Firebase is loaded before the panel shows (openAccountPanel) and used directly. */
async function googleSignIn(){
  const api = window.__fb || await fb();
  const {auth, GoogleAuthProvider, signInWithPopup, linkWithPopup, signInWithCredential, updateProfile} = api;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const oldAnonId = getClientId();
  const wasAnon = !!(auth.currentUser && auth.currentUser.isAnonymous);
  let cred, linked = false;
  try{
    if(wasAnon){
      /* Someone who rated without an account: upgrade that same user, so those ratings stay
       * theirs. If the Google account already exists, sign in to it instead; the anonymous
       * ratings stay counted, just not credited, the same as a username log-in. */
      try{ cred = await linkWithPopup(auth.currentUser, provider); linked = true; }
      catch(e){
        if(e && e.code === 'auth/credential-already-in-use'){
          const c = GoogleAuthProvider.credentialFromError(e);
          if(!c) throw e;
          cred = await signInWithCredential(auth, c);
        } else throw e;
      }
    } else {
      cred = await signInWithPopup(auth, provider);
    }
  }catch(e){
    return { ok: false, reason: googleErrorText(e) };
  }
  const user = cred.user;
  const googleOnly = isGoogleUser(user);
  // A username account that linked Google keeps its username; nothing below touches its profile.
  const name = googleOnly ? await loadGoogleName(user) : displayNameFor(user);
  if(googleOnly && !name){
    /* No username yet: wipe the Google name and photo from the profile so nothing (here or in
     * the Cloud Functions that fall back to displayName) can show them. Non-fatal. */
    try{ if(user.displayName || user.photoURL) await updateProfile(user, { displayName: null, photoURL: null }); }catch(e){}
  }
  window.__currentUser = user;
  if(linked) window.dispatchEvent(new Event('authStateReady'));   // linking doesn't fire onAuthStateChanged
  await migrateAnonymousDataToAccount(oldAnonId, user.uid, name);
  let created = linked;
  try{ if(!created && api.getAdditionalUserInfo) created = !!(api.getAdditionalUserInfo(cred) || {}).isNewUser; }catch(e){}
  track(created ? 'sign_up' : 'login', { method: 'google' });
  if(linked) track('anon_rating', { action: 'account_created' });
  if(!googleOnly) claimOwnUsernameOnce(user);
  return { ok: true, needsName: googleOnly && !name };
}

function hasGoogleLinked(u){
  u = u || window.__currentUser;
  return !!(u && (u.providerData || []).some(p => p && p.providerId === 'google.com'));
}
/* Settings: add Google as a second way into a username account. The account, uid, ratings and
 * name are unchanged; only the login methods grow. */
async function linkGoogleToAccount(){
  const api = window.__fb || await fb();
  const {auth, GoogleAuthProvider, linkWithPopup, updateProfile} = api;
  const user = auth.currentUser;
  if(!user || user.isAnonymous || isGoogleUser(user)) return { ok: false, reason: 'Log in with your username first.' };
  const keepName = displayNameFor(user);   // before linking, in case Google tries to fill it in
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try{
    const cred = await linkWithPopup(user, provider);
    try{
      if((cred.user.displayName || '') !== keepName || cred.user.photoURL)
        await updateProfile(cred.user, { displayName: keepName || null, photoURL: null });
    }catch(e){}
    window.__currentUser = cred.user;
    track('google_linked', {});
    return { ok: true };
  }catch(e){
    const code = (e && e.code) || '';
    if(code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use')
      return { ok: false, reason: 'That Google account already has its own Bathroom Report account, so it can’t be added here. Pick a different Google account.' };
    if(code === 'auth/provider-already-linked') return { ok: true };
    return { ok: false, reason: googleErrorText(e) };
  }
}

/* The username step for a Google account. Same shape as a username sign-up's name. */
async function pickGoogleName(raw){
  const u = window.__currentUser;
  if(!isGoogleUser(u)) return { ok: false, reason: 'Sign in with Google first.' };
  const clean = String(raw || '').trim();
  if(clean.length < 3) return { ok: false, reason: 'Username needs to be at least 3 characters.' };
  if(clean.length > 20) return { ok: false, reason: 'Username can be at most 20 characters.' };
  if(!/^[a-zA-Z0-9_]+$/.test(clean)) return { ok: false, reason: 'Letters, numbers, and underscores only.' };
  if(await usernameTaken(clean)) return { ok: false, reason: 'That username is already taken.' };
  const ok = await claimUsername(clean, u);
  if(!ok){
    // Taken in the moment since, or this account already has one (one name per account).
    const have = await loadGoogleName(u);
    if(have) return { ok: true, name: have };
    return { ok: false, reason: "Couldn't save that one — it may have just been taken. Try another." };
  }
  rememberGoogleName(u.uid, clean);
  try{
    const {updateProfile} = await fb();
    await updateProfile(u, { displayName: clean, photoURL: null });
  }catch(e){ console.warn('could not set display name (non-fatal)', e && e.code); }
  adoptAnonRatings();     // put the new name on ratings made before it existed
  leaderboardDirty();
  return { ok: true, name: clean };
}
async function signUpAccount(username, password, email){
  const clean = username.trim();
  if(clean.length < 3) return { ok: false, reason: 'Username needs to be at least 3 characters.' };
  /* The input carries maxlength=20, but that is client-side and bypassable, and the votes rule
   * caps username at 40. A longer one would make EVERY rating that account ever writes fail the
   * rules with nothing shown to the user — the same silent-rejection shape as the wasHiddenGem
   * bug. Enforce it here, where it can say so. */
  if(clean.length > 20) return { ok: false, reason: 'Username can be at most 20 characters.' };
  if(!/^[a-zA-Z0-9_]+$/.test(clean)) return { ok: false, reason: 'Letters, numbers, and underscores only.' };
  if(password.length < 6) return { ok: false, reason: 'Password needs to be at least 6 characters.' };
  // Optional since Dec 28 (shorter sign-up); a typo is still caught before it's saved.
  const hasEmail = String(email || '').trim() !== '';
  if(hasEmail && !looksLikeEmail(String(email).trim())) return { ok: false, reason: "That email doesn't look right. Fix it, or leave it blank and add one later." };
  if(await usernameTaken(clean)) return { ok: false, reason: 'That username is already taken.' };
  try{
    const {auth, createUserWithEmailAndPassword, updateProfile, db, doc, setDoc,
           linkWithCredential, EmailAuthProvider} = await fb();
    const oldAnonId = getClientId(); // capture before login changes what getEffectiveId() returns
    /* Someone who rated without an account is holding an anonymous Firebase user. Upgrade THAT
     * user in place instead of creating a new one: the uid stays the same, so the ratings they
     * already left are theirs from now on. A fresh visitor gets a new account as before. */
    const wasAnon = !!(auth.currentUser && auth.currentUser.isAnonymous);
    const cred = wasAnon
      ? await linkWithCredential(auth.currentUser, EmailAuthProvider.credential(usernameToEmail(clean), password))
      : await createUserWithEmailAndPassword(auth, usernameToEmail(clean), password);
    /* Preserve the casing the person actually typed. The auth address is lowercased by
     * usernameToEmail because it has to be a stable lookup key; displayName is what gets shown.
     *
     * onAuthStateChanged has already fired by this point and cached the user object with a null
     * displayName. The SDK mutates that same object, so the cache SHOULD pick it up — but the
     * first vote or activity entry a new account writes happens seconds later, and if the cache
     * were stale that entry would be stamped with the lowercase fallback and keep it forever,
     * because the name is copied at write time. Reassigning explicitly costs one line and
     * removes the question.
     *
     * Non-fatal: an account without a displayName falls back to the address, which is the old
     * behaviour rather than a broken one. */
    try{
      await updateProfile(cred.user, { displayName: clean });
      window.__currentUser = cred.user;
    }catch(e){ console.warn('could not set display name (non-fatal)', e && e.code); }
    if(wasAnon){
      /* Linking keeps the same user, so onAuthStateChanged does not fire again — announce the
       * change ourselves or the app would stay in its signed-out state. Then put their name on
       * the ratings they left anonymously, which the leaderboard credits by. */
      window.__currentUser = cred.user;
      window.dispatchEvent(new Event('authStateReady'));
      adoptAnonRatings();
      track('anon_rating', { action: 'account_created' });
    }
    await migrateAnonymousDataToAccount(oldAnonId, cred.user.uid, clean);
    claimUsername(clean, cred.user);      // best-effort, see usernameTaken/claimUsername

    /* Recovery email last, and non-fatal. The account exists and is usable by this point; a
     * send failure means an unconfirmed address, not a failed signup. Telling somebody their
     * signup failed after it actually succeeded would be the worse outcome. */
    const rec = hasEmail ? await saveRecoveryEmail(String(email).trim().toLowerCase()) : { ok: false, skipped: true };
    /* Counted here rather than at form submit, so a failed or abandoned signup never inflates it.
     * This is the growth number the analytics board reports a daily and weekly delta on. It will
     * always sit slightly under the true total in the Firebase console — blockers and consent
     * refusals eat some — so treat it as a trend, not a headcount. */
    track('sign_up', { method: 'username', recovery_email_sent: rec.ok, recovery_email_skipped: !!rec.skipped });
    return { ok: true, emailSent: rec.ok, emailSkipped: !!rec.skipped, emailReason: rec.reason };
  }catch(e){
    if(e.code === 'auth/email-already-in-use') return { ok: false, reason: 'That username is already taken.' };
    console.error('signUpAccount failed', e);
    return { ok: false, reason: 'Something went wrong — try again.' };
  }
}

async function logInAccount(username, password){
  const clean = username.trim();
  try{
    const {auth, signInWithEmailAndPassword} = await fb();
    const oldAnonId = getClientId();
    const cred = await signInWithEmailAndPassword(auth, usernameToEmail(clean), password);
    await migrateAnonymousDataToAccount(oldAnonId, cred.user.uid, clean);
    claimOwnUsernameOnce(cred.user);
    // Returning logins vs. new signups is the difference between an audience and a churn rate.
    track('login', { method: 'username' });
    return { ok: true };
  }catch(e){
    if(e.code === 'auth/invalid-credential' || e.code === 'auth/user-not-found' || e.code === 'auth/wrong-password'){
      return { ok: false, reason: 'Wrong username or password.' };
    }
    console.error('logInAccount failed', e);
    return { ok: false, reason: 'Something went wrong — try again.' };
  }
}

/* Ask for a reset link.
 *
 * ALWAYS resolves ok, whatever happened server-side — no such username, no recovery address, an
 * unverified one, rate limited. Usernames appear publicly on ratings and the leaderboard, so a
 * response that distinguished "no such account" from "sent" would turn this into a way to test
 * which of those names has a live account behind it. The message below says "if" for that
 * reason, and it is not a hedge. */
async function requestPasswordReset(username){
  try{
    const {functions, httpsCallable} = await fb();
    await httpsCallable(functions, 'requestPasswordReset')({ username });
  }catch(e){
    console.error('requestPasswordReset failed', e && e.code);
  }
  return { ok: true };
}

/* What the account panel shows about recovery: none / unverified / verified.
 * One read of the person's own document, only when the panel is opened. */
async function recoveryStatus(){
  try{
    const u = window.__currentUser; if(!u) return null;
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'recovery', u.uid));
    if(!snap.exists()) return { email: null, verified: false };
    const d = snap.data() || {};
    // pending: a new address waiting for its link, while the confirmed one keeps working.
    const pending = d.pendingEmail && d.pendingEmail !== d.email ? d.pendingEmail : null;
    return { email: d.email || null, verified: d.verified === true, pending };
  }catch(e){ return null; }
}

async function logOutAccount(){
  const {auth, signOut} = await fb();
  await signOut(auth);
}

// One-time migration: folds this device's existing anonymous ratings/name into the new
// account, so signing up doesn't wipe out history you already built up on this device.
async function migrateAnonymousDataToAccount(oldAnonId, newUid, username){
  if(oldAnonId === newUid) return; // nothing to migrate (shouldn't normally happen)
  // The votes phase is isolated: a failure here must never abort the rest of the sign-in.
  // Previously a single try/catch wrapped everything, and two writes that the security
  // rules always deny — deleting old anonymous vote docs (their clientId can't match the
  // new uid) and the retired checkins collection (all writes blocked) — threw on the first
  // legacy doc and silently cancelled the achievements transfer too.
  let fbApi;
  try{ fbApi = await fb(); }catch(e){ console.error('migrate: firebase unavailable', e); return; }
  const {db, doc, setDoc, deleteDoc, collection, query, where, getDocs} = fbApi;

  /* Copy each vote this device made over to the new account, then REMOVE the original so the
   * aggregate trigger counts one physical rating once. Leaving both docs in place inflated the
   * public average permanently — one rating became two the moment someone signed up.
   *
   * In practice this loop finds nothing today: the votes rule requires signedIn() via
   * ownedByCaller() AND pins the doc id to request.auth.uid, so a vote keyed to a device id can
   * never have been created. The copy-and-delete is here so that if anonymous rating is ever
   * enabled, the migration is correct from the first day rather than quietly double-counting.
   *
   * Delete only AFTER a confirmed copy, and only per-document, so a failure can never destroy a
   * rating it did not successfully move. A delete denied by rules (the caller is now the new uid,
   * while the old doc's clientId is the device id) is logged and skipped, not treated as fatal. */
  try{
    const votesSnap = await getDocs(query(collection(db, 'votes'), where('clientId', '==', oldAnonId)));
    let copied = 0, removed = 0;
    for(const voteDoc of votesSnap.docs){
      try{
        const data = voteDoc.data();
        const locId = data.locId;
        if(!locId) continue;
        await setDoc(doc(db, 'votes', fsId(locId) + '_' + newUid), { ...data, clientId: newUid }, { merge: true });
        copied++;
        try{
          await deleteDoc(voteDoc.ref);
          removed++;
        }catch(delErr){
          // The copy succeeded, so no rating is lost — but both docs now exist and the trigger
          // will count both. Surfaced loudly because it is the exact double-count this guards.
          console.warn('migrate: original vote could not be removed — aggregate may double-count',
                       voteDoc.id, delErr && delErr.code);
        }
      }catch(e){ console.warn('migrate: vote copy skipped', voteDoc.id, e && e.code); }
    }
    if(copied) console.log('migrate: ' + copied + ' vote(s) copied, ' + removed + ' original(s) removed');
  }catch(e){
    /* Expected now, and not an error. `votes` reads are owner-scoped, and this query filters by a
     * DEVICE id rather than the caller's uid, so it is not provably within the rule and Firestore
     * denies the list. That is fine: the create rule requires signedIn() and pins the doc id to
     * request.auth.uid, so a vote keyed to a device id cannot exist to be migrated. Logged at
     * debug volume so it does not read as a failure on every signup. */
    if(e && e.code === 'permission-denied') console.log('migrate: no device-scoped votes to migrate (expected)');
    else console.error('migrate: votes phase failed (continuing)', e);
  }

  // (The old check-ins migration was removed: the checkins collection is retired and its
  // rules block all writes, so the copy could never succeed — it only threw and aborted.)

  /* (The achievements phase was removed: only an account can create an achievements record and only
   * its owner can read it, so there is never one under a device id to carry over. The passport works
   * progress out from the ratings themselves.) */
}

// Checked once per page load — if a moderator blocked this device in FlushPanel, further ratings/tips are refused
let deviceIsBlocked = false;
async function checkIfBlocked(){
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'blockedDevices', getEffectiveId()));
    deviceIsBlocked = snap.exists();
  }catch(e){
    deviceIsBlocked = false; // fail open — don't block anyone due to a network hiccup
  }
}
checkIfBlocked();
// Firebase Auth resolves whether you're logged in asynchronously — if it turns out you WERE
// logged in (session remembered from before), re-check/reload anything identity-dependent
// that may have already run against the wrong (anonymous) fallback ID.
// Admin-awareness for the map. admins/{uid} is readable ONLY by admins (per the rules), so a
// successful read means you're an admin; a denied read (thrown) means you're not. This lets the
// map show admin-only affordances. Authority itself is still enforced server-side, never here.
window.__isAdmin = false;
async function refreshAdminFlag(){
  window.__isAdmin = false;
  const u = window.__currentUser;
  if(!u || !u.uid || u.isAnonymous) return;
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'admins', u.uid));
    window.__isAdmin = snap.exists() && snap.data().enabled !== false;
  }catch(e){ window.__isAdmin = false; }
}
function isMapAdmin(){ return !!window.__isAdmin; }

window.addEventListener('authStateReady', () => {
  checkIfBlocked();
  // The flag read is async; re-sync the admin rows once it lands so a sheet that was already
  // open when you signed in picks them up instead of waiting for a close/reopen.
  refreshAdminFlag().then(() => {
    if(typeof ssSyncAdminTools === 'function') ssSyncAdminTools();
  });
  if(typeof loadAllRatings === 'function') loadAllRatings();
  if(typeof updateAccountUI === 'function') updateAccountUI();
  if(typeof loadTravelModeFromAccount === 'function') loadTravelModeFromAccount();
  // Same moment, same precedence: a synced preference wins over whatever this device had.
  if(typeof loadStripPicksFromAccount === 'function') loadStripPicksFromAccount();
  // Also runs on sign-out (this event fires on every auth change), which is what clears the list.
  if(typeof loadHiddenSpotsFromAccount === 'function') loadHiddenSpotsFromAccount();
});

// Shared (public) aggregate — visible to everyone who opens this map
async function loadAggregate(id){
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'aggregates', fsId(id)));
    if(!snap.exists()) return emptyAgg();
    return { ...emptyAgg(), ...snap.data() };
  }catch(e){
    console.error('load agg failed', e);
    return emptyAgg();
  }
}

// Atomically nudge the shared counters by a delta — safe even if others are rating at the same time
// Personal record of your own vote (per-account if logged in, per-device otherwise)
async function loadMyVote(id){
  if(!window.__currentUser) return emptyVote();   // the rules only let people read their own
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'votes', fsId(id) + '_' + getEffectiveId()));
    if(!snap.exists()) return emptyVote();
    return { ...emptyVote(), ...snap.data() };
  }catch(e){
    // The rules read the vote's owner, so a place this person never rated is refused, not "missing".
    if(!(e && e.code === 'permission-denied')) console.error('loadMyVote failed', id, e && (e.code || e.message));
    return emptyVote();
  }
}
/* What the users/{uid} mirror actually needs to store.
 *
 * The mirror existed to make loadAllRatings one read instead of a query. It was storing the WHOLE
 * vote payload, which repeats four fields in every single entry:
 *   clientId     identical in all of them — it is the document owner
 *   locId        it IS the map key
 *   username     identical in all of them
 *   lastUpdated  no reader ever looks at it
 *
 * Dropping them cuts an entry by about 36%, and the document is rewritten WHOLE on every rating,
 * so this reduces the write cost of every future rating too — not just the eventual ceiling.
 *
 * Consumers, checked: loadAllRatings spreads the entry over emptyVote() and so needs store,
 * bathroom, amenities, storeFeatures and amenityMeta; computeAchievementStats reads ratedAt and
 * wasHiddenGem. Nothing reads the four dropped fields from here. */
function mirrorEntry(payload){
  const { clientId, locId, username, lastUpdated, ...keep } = payload || {};
  return keep;
}

/* Past this many rated locations, stop mirroring rather than fail.
 *
 * A Firestore document is capped at 1 MiB. At the trimmed size that is roughly 3,900 locations —
 * far off for one person, but the failure mode matters: the write starts throwing, the catch
 * swallows it, and the mirror silently stops updating while still being READ, so it would serve
 * a stale ratings map forever. Stopping deliberately falls back to the per-vote query, which is
 * slower and correct. */
const MIRROR_MAX_LOCATIONS = 2500;

let lastSaveError = null;   // set by saveMyVote on failure; read by saveFailureNote
/* `removed` ({ field: 'amenities' | 'storeFeatures', key }) is for removeMyAnswer only.
 * Both writes below merge, and a merge combines nested maps key by key: leaving a key out of
 * the object keeps the server's copy. So a removal has to name the key with deleteField(), or
 * the answer disappears on screen, stays in Firestore, keeps counting in the aggregate, and
 * comes back on the next load. */
async function saveMyVote(id, data, removed){
  lastSaveError = null;
  try{
    const {db, doc, setDoc, deleteField} = await fb();
    const clientId = getEffectiveId();
    const existing = myVoteCache[id] || {};
    const payload = { ...data, clientId, locId: id, lastUpdated: Date.now() };
    if(removed && removed.field && removed.key){
      payload[removed.field] = { ...(payload[removed.field] || {}), [removed.key]: deleteField() };
    }
    // Username on the vote lets the leaderboard Cloud Function credit ratings to a display name
    // without a separate lookup. Only logged-in users can rate, so this is always present.
    // Sliced to 40 to match the votes rule. An account created before the length check above
    // could otherwise have every rating rejected, silently.
    const uname = displayNameFor();
    if(uname) payload.username = uname;
    // First bathroom rating gets an immutable ratedAt — drives the time-based achievements.
    if(data.bathroom > 0 && !existing.ratedAt){
      payload.ratedAt = Date.now();
      if(myVoteCache[id]) myVoteCache[id].ratedAt = payload.ratedAt;
    }
    // An anonymous rater may write only these (firestore.rules: anonVoteKeysOk).
    if(isAnonUser()){
      const ANON_KEYS = ['bathroom','clientId','locId','lastUpdated','ratedAt','wasHiddenGem','wasFirst','wasChanged'];
      for(const k of Object.keys(payload)) if(!ANON_KEYS.includes(k)) delete payload[k];
    }
    markNet(true);   // it landed, so the connection is real
    await setDoc(doc(db, 'votes', fsId(id) + '_' + clientId), payload, { merge: true });
    // Mirror this rating into the user's OWN profile doc (users/{uid}) so the Passport and the
    // whole "my ratings" load cost ONE read no matter how many ratings they have. The votes doc
    // above stays the source of truth for the aggregate Cloud Function. Logged-in only (the rules
    // require it, and only logged-in users can rate). Non-critical: if this write is ever denied
    // (e.g. rules not deployed yet) the app just falls back to the per-vote query on load.
    if(isLoggedIn()){
      try{
        await setDoc(doc(db, 'users', clientId),
          { uid: clientId, username: uname || '', lastUpdated: Date.now(),
            ratings: { [id]: mirrorEntry(payload) } },
          { merge: true });
      }catch(e){ /* non-critical */ }
    }
    return true;
  }catch(e){
    /* Log it. This catch used to discard the error, which is why a rules rejection was invisible:
     * the UI said "Save failed" and the console said nothing. wasHiddenGem was missing from the
     * votes allowlist for weeks and every first-ever rating at a fresh location was being denied
     * with a permission-denied nobody could see. A rejected write is not routine. */
    console.error('saveMyVote failed', id, e && (e.code || e.message), e);
    /* A write that could not reach Firestore is the most reliable offline signal there is —
     * better than any probe, because it is the actual thing the person was trying to do.
     * 'unavailable' is Firestore's code for "no connection"; a rules rejection is not. */
    if(e && /unavailable|deadline|network/i.test(e.code || e.message || '')) markNet(false);
    else if(e && e.code === 'permission-denied') markNet(true);   // reached the server, was refused
    /* Kept so the caller can say WHY. saveMyVote returns a boolean by design — every call site
     * only cares whether to roll back — but the popup message should distinguish "the server
     * refused this value" from "you are offline", and those are the same boolean. */
    lastSaveError = e;
    return false;
  }
}

// Short community tips ("need a key", "buzzer required", etc.) — shared, max 50 chars each
const MAX_TIP_LENGTH = 50;
/* Tips live in tips/{locId}/entries/{entryId}, one document per tip, owned by its author.
 *
 * They used to be a single shared `tips` string array per location, which could not be secured:
 * Firestore rules cannot iterate a list, so append-only was approximated by comparing SIZE, and
 * any signed-in user could rewrite or reorder every existing tip as long as the array did not
 * shrink. Per-document ownership makes that impossible.
 *
 * Reads cover BOTH shapes so tips written under the old one keep showing without a migration
 * step. The legacy array is now admin-write-only, so it can only shrink from here; once it is
 * confirmed empty the legacy read below can go, saving one read per popup. */
async function loadTips(id){
  /* One read: tips/{place} holds the public list ({list: ['text', …]}, kept by the publishTip
   * function) and, where they still exist, tips from the old shared array. The tips themselves carry
   * their author's account id, so only the author and an admin can read those. */
  let shown = [];
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'tips', fsId(id)));
    const d = snap.exists() ? (snap.data() || {}) : {};
    shown = [...(Array.isArray(d.tips) ? d.tips : []), ...(Array.isArray(d.list) ? d.list : [])].filter(t => typeof t === 'string' && t);
  }catch(e){ console.error('loadTips failed', id, e && (e.code || e.message)); }
  // Yours shows at once; the public list catches up a few seconds later.
  for(const t of _myNewTips[id] || []) if(!shown.includes(t)) shown.push(t);
  return shown.slice(-8);
}
const _myNewTips = {};
async function addTip(id, text){
  try{
    const {db, collection, addDoc} = await fb();
    const uid = (window.__currentUser && window.__currentUser.uid) || null;
    if(!uid) return false;                 // the rules require an owner; fail rather than 403
    await addDoc(collection(db, 'tips', fsId(id), 'entries'), {
      text, uid, ts: Date.now()
    });
    (_myNewTips[id] = _myNewTips[id] || []).push(text);
    logActivity('tip', { locId: id, text });
    track('correction', { action:'tip', outcome:'saved' });
    markTipWritten(id);
    return true;
  }catch(e){
    console.error('addTip failed', id, e && (e.code || e.message));
    return false;
  }
}

// ---- Community hours reporting -------------------------------------------------
// Reduce a user-entered window to the app's canonical form ("24" or "HHMM-HHMM"). Mirrors the
// server-side canonOne in the recomputeHourStatus Cloud Function so honest reports agree exactly.
// Overnight (close earlier than open) stays a single entry, e.g. "2200-0200".
function canonHrsOne(str){
  if(typeof str !== 'string') return null;
  const t = str.trim();
  if(/^(24|24\/7|24h)$/i.test(t)) return '24';
  const m = t.match(/^(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})$/);
  if(!m) return null;
  let o = String(+m[1]).padStart(2,'0') + m[2];
  let c = String(+m[3]).padStart(2,'0') + m[4];
  /* Valid clock times only. The old pattern ([01]\d|2[0-4])[0-5]\d also accepted 2401-2459,
   * which are not times — 2400 is the single legal "24" value and means midnight. A community
   * report of "24:30" would have canonicalised cleanly and then been compared against a real
   * clock by isLocationOpenNow, which reads the first two digits as the hour: 24:30 parses as
   * 2430, so a store would have looked closed from 23:59 until the following midnight. */
  const VALID_HHMM = /^(([01]\d|2[0-3])[0-5]\d|2400)$/;
  if(!VALID_HHMM.test(o) || !VALID_HHMM.test(c)) return null;
  if(c === '0000') c = '2400';
  if(o === '0000' && c === '2400') return '24';   // full midnight-to-midnight span
  return o === c ? '24' : o + '-' + c;
}
// Write the caller's own hours report. Doc id = uid enforces one report per user per store; the
// recomputeHourStatus Cloud Function turns two agreeing eligible reports into verified hours.
// Fields are exactly the five the security rules allow — nothing else.
// Half-hour dropdown options (00 and 30 only) — reliable on iOS where <input type=time step>
// is ignored. value is 24h "HH:MM" so canonHrsOne parses it unchanged; label is 12-hour.
function halfHourOptions(sel){
  let out = '<option value="">--</option>';
  for(let mins = 0; mins < 24*60; mins += 30){
    const h = Math.floor(mins/60), m = mins%60;
    const val = String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0');
    const h12 = ((h + 11) % 12) + 1, period = h < 12 ? 'AM' : 'PM';
    const label = h12 + ':' + String(m).padStart(2,'0') + ' ' + period;
    out += `<option value="${val}"${val === sel ? ' selected' : ''}>${label}</option>`;
  }
  return out;
}
async function saveHoursReport(locId, value, kind){
  if(!isLoggedIn()) return false;
  try{
    const {db, doc, setDoc} = await fb();
    const uid = window.__currentUser.uid;
    // Location ids can contain '/' (OSM ids like way/123) which is illegal in a Firestore doc
    // path, so slug it to '__' here. fetch-and-bake-hours reverses it when matching records.
    const safeId = fsId(locId);
    await setDoc(doc(db, 'hourReports', safeId, 'submissions', uid),
      { uid, value, kind, submittedAt: Date.now(), schemaVersion: 1 });
    track('correction', { action:'hours', outcome:'saved' });
    markHoursReported(locId);
    invalidateServerImprovements();   // this account's contribution set just changed
    return true;
  }catch(e){ return false; }
}
// Track the distinct stores this device has reported hours for — feeds the Hours Hero achievement
// (client-trusted, like the other achievement stats).
/* Tips you have written, kept the same way hours reported already are: a local set of location
 * ids, deduped so writing three tips at one stop counts once.
 *
 * Local rather than a Firestore query on purpose — the alternative is reading every tip entry
 * you own across 84,000 locations to display one number in a footer, and the tips collection has
 * no per-user index. This mirrors how every other contribution stat in the app is derived, which
 * also means it carries the same caveat: it is per-device until an account syncs it. */
function markTipWritten(locId){
  try{
    const k = 'br_tips_written';
    const set = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
    set.add(locId);
    localStorage.setItem(k, JSON.stringify([...set]));
  }catch(e){}
}
function countTipsWritten(){
  try{ return new Set(JSON.parse(localStorage.getItem('br_tips_written') || '[]')).size; }
  catch(e){ return 0; }
}

/* Everything you have done to FIX the map, as one running total: hours reported, problems
 * flagged, and locations added. Three separate stores because each was built for its own
 * purpose; summed here because to a reader they are one thing — corrections made. */
/* Contributions this ACCOUNT has been CREDITED for, read back from the credit ledger.
 *
 * Two problems with the version this replaces. It counted contributions at submission time, so
 * ten pieces of nonsense earned the same badge as ten real corrections. And it counted problem
 * reports out of the live `reports` collection — which holds only PENDING items, because
 * FlushPanel archives to reportHistory and deletes the original on resolve. The count therefore
 * FELL as the queue was worked through: moderating the reports destroyed the number they fed.
 *
 * Credit is now granted server-side on approval (see functions/index.js) as one document per
 * approved contribution, under userStats/{uid}/credits. Nothing here can grant it, which is the
 * point — the badge means somebody reviewed the work and kept it.
 *
 * Two aggregation queries instead of the three document-fetching ones this replaces. Aggregation
 * is billed one read per 1,000 index entries matched, so this is effectively 2 reads no matter
 * how much a person has contributed — the previous version was O(lifetime contributions) on
 * every page load and would only ever have got worse.
 *
 * Cached per uid for the session; Passport and the footer creed both call this.
 */
let serverImprovementsCache = null;

function invalidateServerImprovements(){ serverImprovementsCache = null; }

async function loadServerImprovements(){
  if(!isLoggedIn()) return null;
  const uid = window.__currentUser.uid;
  if(serverImprovementsCache && serverImprovementsCache.uid === uid) return serverImprovementsCache;

  const out = { uid, approved: 0, hours: 0, failed: [] };
  const { db, collection, query, where, getCountFromServer } = await fb();
  const credits = collection(db, 'userStats', uid, 'credits');

  /* Total approved contributions — drives Fixer and Caretaker. */
  try{
    out.approved = (await getCountFromServer(credits)).data().count;
  }catch(e){
    out.failed.push('credits');
    console.warn('improvements: credit count failed —',
      ((e && e.code) || 'unknown') + ': ' + ((e && e.message) || e));
  }

  /* Verified-hours credits only — drives Hours Hero, which is a distinct badge and must not
   * count a resolved report toward it. */
  try{
    out.hours = (await getCountFromServer(query(credits, where('type', '==', 'hours')))).data().count;
  }catch(e){
    out.failed.push('hours');
    console.warn('improvements: hours credit count failed —',
      ((e && e.code) || 'unknown') + ': ' + ((e && e.message) || e));
  }

  serverImprovementsCache = out;
  return out;
}

/* Distinct stores credited for verified hours.
 *
 * Signed in, this is the server count ALONE — deliberately not merged with the local set. The
 * device knows what it submitted; it cannot know what was approved, so folding it in would
 * re-admit exactly the unreviewed submissions the credit ledger exists to exclude.
 *
 * Signed out there is no ledger to read, so the local tally still stands. Behaviour for a
 * signed-out visitor is unchanged. */
function countHoursReported(server){
  if(server) return server.hours;
  try{
    return new Set(JSON.parse(localStorage.getItem('br_hours_reported') || '[]')).size;
  }catch(e){ return 0; }
}

function countImprovements(server){
  const size = (key) => { try{ return new Set(JSON.parse(localStorage.getItem(key) || '[]')).size; }catch(e){ return 0; } };
  /* br_reports_made, not reportedLocations. The latter is the open-report UI hint and now
   * expires after 30 days; reading it here would make the footer's IMPROVE total shrink over
   * time for someone who had done nothing at all.
   *
   * Anyone upgrading has a populated reportedLocations and an empty lifetime store, so the
   * lifetime store is seeded from it once rather than starting everyone back at zero. */
  seedLifetimeReports();
  if(server) return server.approved;
  return size('br_hours_reported') + size('br_reports_made') + size('br_locations_added');
}

/* One-time migration for anyone who reported before the lifetime store existed. Keyed like the
 * schema purge above so it runs once, not on every load. */
function seedLifetimeReports(){
  try{
    if(localStorage.getItem('br_reports_seeded') === '1') return;
    const raw = JSON.parse(localStorage.getItem(REPORTED_KEY) || '{}');
    const ids = Array.isArray(raw) ? raw : Object.keys(raw);
    if(ids.length){
      const set = new Set(JSON.parse(localStorage.getItem('br_reports_made') || '[]'));
      ids.forEach(id => set.add(id));
      localStorage.setItem('br_reports_made', JSON.stringify([...set]));
    }
    localStorage.setItem('br_reports_seeded', '1');
  }catch(e){}
}

function markLocationAdded(locId){
  try{
    const k = 'br_locations_added';
    const set = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
    set.add(locId || ('pending-' + Date.now()));
    localStorage.setItem(k, JSON.stringify([...set]));
  }catch(e){}
}

function markHoursReported(locId){
  try{
    const k = 'br_hours_reported';
    const set = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
    set.add(locId);
    localStorage.setItem(k, JSON.stringify([...set]));
  }catch(e){}
}

// Weekly recap — lightweight activity log, just enough to show "X new this week"
/* The activity log carries the rater's handle so the header ticker can credit them without a
 * second read. It is the same chosen handle the vote carries, not an email — sign-up converts a
 * handle to a synthetic @stewarts-map.local address purely because Firebase Auth wants an email
 * format. Optional: an entry written without one still validates and simply goes uncredited. */
async function logActivity(type, extra){
  try{
    const {db, collection, addDoc} = await fb();
    const uname = displayNameFor();
    await addDoc(collection(db, 'activity'), {
      type, ts: Date.now(), ...(extra || {}), ...(uname ? { username: uname } : {})
    });
  }catch(e){
    // non-critical — recap will just undercount slightly if this fails
  }
}

/* public/recent: the newest ratings (place, name, day) and how many of everything per day, kept by the
 * publishActivity function. Read once, shared by the weekly line and the header ticker. */
const BACKEND_NEEDED = 2;        // the server version this app relies on; tools/check-backend.js holds a release back until it is running
let _recentP = null;
function communityRecent(){
  return _recentP || (_recentP = (async () => {
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'public', 'recent'));
    return snap.exists() ? (snap.data() || {}) : {};
  })().catch(e => { _recentP = null; throw e; }));
}
async function loadWeeklyRecap(){
  try{
    const days = (await communityRecent()).days || {};
    let ratings = 0, tips = 0;
    for(let i = 0; i < 7; i++){
      const d = days[nyDay(Date.now() - i * 864e5)];
      if(d){ ratings += d.r || 0; tips += d.t || 0; }
    }

    const el = document.getElementById('weeklyRecap');
    if(el){
      if(ratings === 0 && tips === 0){
        el.textContent = '';
      } else {
        el.textContent = `This week: ${ratings} new rating${ratings===1?'':'s'}, ${tips} new tip${tips===1?'':'s'}`;
      }
      refreshStatTicker();
    }
  }catch(e){
    // silently skip — recap is a nice-to-have, not critical
  }
  map.invalidateSize(); // header height may have just changed
}

// The rating section content. In the OOO HARD phase the star rating is suppressed entirely and
// replaced by the ⚠️ status + "It's working now" button. In soft/none phases the normal rating
// shows; a quiet "Report out of order" link sits under the stars (soft phase also shows an FYI).
/* ============================================================================
 *  Rating dimensions — one control, asked one at a time
 * ============================================================================
 * Three separate star rows would be three things to ignore. Instead the existing rating block
 * cycles: it asks whichever dimension this person has not answered here yet, with Skip to move
 * on. Someone who stops three times answers all three and never sees a form.
 *
 * There is deliberately no separate cleanliness question. The overall bathroom rating already
 * IS the cleanliness signal — its own quips say "Bring sanitizer" and "Certified clean" — so a
 * second question would collect the same judgement twice and make both weaker by splitting the
 * votes between them.
 *
 * What a split would have bought is decay: overall never goes stale, cleanliness does. That is
 * solved instead by giving the overall rating an AGE, using the bathroomRecent window the
 * aggregate already writes. Same honesty, one fewer thing to ask.
 *
 * Order: overall first because it is the number the app has always collected and the one most
 * people will give; safe second because it changes slowly and one answer lasts.
 */
const RATING_DIMS = [
  { key:'bathroom', plate:'Rate this bathroom', q:'How would you rate it overall?' },
  { key:'safe',     plate:'Did you feel safe?', q:'Lighting, the walk to it, who else was around.' },
];

/* Which question to show. The first unanswered one, or — once all three are answered — the
 * overall row as it has always looked, because at that point there is nothing to ask and a
 * cycling control with nothing left to cycle to is just confusing. */
/* Which question is on screen, per location, for this session.
 *
 * This used to be derived — "the first one you have not answered" — which is right for the
 * first look and wrong the moment someone wants to go BACK. Swiping between the two questions
 * only makes sense if the block remembers where you are, so the view is now explicit state and
 * the derivation is just its starting value. */
const ratingView = {};
function ratingDimIndex(loc, myVote){
  if(ratingView[loc.id] != null) return ratingView[loc.id];
  const skipped = ratingSkips[loc.id] || {};
  const i = RATING_DIMS.findIndex(d => !myVote[d.key] && !skipped[d.key]);
  return i < 0 ? 0 : i;
}
function ratingDimFor(loc, myVote){ return RATING_DIMS[ratingDimIndex(loc, myVote)]; }

/* Move to another question. Wraps, because with two of them "next" and "previous" are the same
 * gesture and stopping at an end would make the second swipe feel broken. */
function ratingGoTo(loc, i){
  const n = RATING_DIMS.length;
  ratingView[loc.id] = ((i % n) + n) % n;
  refreshRatingSection(loc);
}

/* Skips are per-location and per-session only, never persisted: someone who skips "did you feel
 * safe" today should be asked again next month, because the answer may have changed and because
 * a permanent skip is a decision nobody knowingly made. */
const ratingSkips = {};

function ratingSectionInnerHtml(loc, agg, myVote){
  const status = oooStatus(oooCache[loc.id]);
  if(status.phase === 'hard'){
    return oooHardHtml(loc, status);
  }
  const softNote = status.phase === 'soft'
    ? `<div class="ooo-soft">
        <div class="ooo-soft-note">${ico('warning')} Someone reported this out of order ${relativeTimeFromNow(status.since)}. If you're here, which is it?</div>
        <div class="ooo-soft-btns"><button type="button" class="btn" id="ooo-working-${loc.id}">✓ It's working</button><button type="button" class="btn" id="ooo-stillbroken-${loc.id}">Still broken</button></div>
      </div>`
    : '';
  const dim = ratingDimFor(loc, myVote);
  const k = dim.key;
  const answered = RATING_DIMS.filter(d => myVote[d.key]).length;
  /* The score line only makes sense for a dimension that HAS a score. Overall always does;
   * clean and safe show their own average once anyone has answered, and their count, so the
   * number on screen is never detached from how many people stand behind it. */
  const sum = agg[k + 'Sum'] || 0, count = agg[k + 'Count'] || 0;
  /* "No ratings yet" is only true if nobody has rated — including you.
   *
   * Offline, your own vote comes from Firestore's cache while the community aggregate often does
   * not, so the card claimed nobody had rated while showing your four filled stars directly
   * underneath. Saying the count is unknown is honest; saying it is zero is not. */
  const mineHere = myVote[k] > 0;
  const scoreLine = count
    ? `<div class="rating-score-line"><span class="rating-score">${avgStr(sum, count)}★</span> ${ratingConfidenceHtml(count)}</div>`
    : `<div class="rating-score-line rating-score-none">${
        mineHere ? 'Your rating' + (isOffline() ? ' \u00b7 totals unavailable offline' : '')
                 : (k === 'bathroom' ? 'No ratings yet' : 'Nobody has answered this yet')}</div>` +
      // Unrated here: say how the chain rates elsewhere (see Chain scores). Overall score only.
      (k === 'bathroom' && !mineHere ? chainScoreLineHtml(loc) + googleReviewsHtml(loc, agg, myVote) : '');
  /* Skip is only offered while there is somewhere to skip TO. On the last unanswered dimension
   * it would be a button that appears to do nothing. */
  const remaining = RATING_DIMS.filter(d => !myVote[d.key] && !(ratingSkips[loc.id] || {})[d.key]).length;
  /* Declared BEFORE anything that reads it.
   *
   * This sat four lines below the skip button that uses it, and `const` has a temporal dead
   * zone — so ratingSectionInnerHtml threw on every single call, which meant every popup on the
   * map failed to render. `node --check` cannot see it (the syntax is valid) and neither can a
   * grep for the right patterns, because every pattern WAS right; only the order was wrong. */
  const idx = ratingDimIndex(loc, myVote);
  /* Shown whenever there is another question to move to, answered or not — it is now a
   * navigation control, not an escape hatch, so hiding it once everything is answered would
   * strand someone on whichever question they happened to land on. */
  const skipBtn = RATING_DIMS.length > 1
    ? `<button type="button" class="rate-skip" data-rate-go="${idx + 1}" data-locid="${loc.id}">${
        myVote[k] ? RATING_DIMS[(idx + 1) % RATING_DIMS.length].plate : 'Skip'} &rsaquo;</button>`
    : '';
  /* The dots do three jobs: show how many questions there are, show which one you are on, and
   * act as the discoverable version of the swipe. A gesture with no visible control is a
   * feature only the person who built it knows about. */
  const progress = `<span class="rate-progress">${
    RATING_DIMS.map((d, i) => `<button type="button" class="${i === idx ? 'here' : ''}${myVote[d.key] ? ' on' : ''}"`
      + ` data-rate-go="${i}" data-locid="${loc.id}"`
      + ` aria-label="${escapeHtml(d.plate)}${myVote[d.key] ? ', answered' : ''}"`
      + ` aria-current="${i === idx}"></button>`).join('')}</span>`;

  return `${plate(dim.plate)}
      <div class="rate-head">${progress}${skipBtn}</div>
      ${scoreLine}
      <div class="rate-stack" id="ratestack-${k}-${loc.id}" data-rate-swipe="${loc.id}">
        ${starsHtml(loc.id, k, myVote[k])}
        <div class="star-quip" id="quip-${k}-${loc.id}">${myVote[k] ? quipFor(k, myVote[k]) : escapeHtml(dim.q)}</div>
        <div class="rate-flash" id="flash-${k}-${loc.id}" aria-live="polite"></div>
      </div>
      <div class="save-note" id="note-${k}-${loc.id}"></div>
      ${softNote || `<button type="button" class="ooo-report-link" id="ooo-report-${loc.id}">${ico('warning')} Report out of order</button>`}`;
}

// The hard-phase readout: no stars, a clear notice, and an "It's working now" clear button. A
// re-report ("still broken") button is offered too (GPS-gated) so persistent outages escalate.
function oooHardHtml(loc, status){
  return `<div class="ooo-hard">
      <div class="ooo-hard-title">${ico('warning')} Reported out of order</div>
      <div class="ooo-hard-sub">${status.reportCount} people, latest ${relativeTimeFromNow(status.since)}. Rating hidden until it's confirmed working.</div>
      <button type="button" class="btn btn-primary ooo-working-btn" id="ooo-working-${loc.id}">✓ It's working now</button>
      <button type="button" class="ooo-report-link" id="ooo-stillbroken-${loc.id}">Still broken — report again</button>
      <div class="save-note" id="ooo-note-${loc.id}"></div>
    </div>`;
}

/* The "can I actually use this?" answer.
 *
 * Only the exceptions get a badge. Public is the default for every location, and stamping
 * "✅ Public restroom" on 27,000 pins would turn the one line that matters into wallpaper —
 * a badge everything carries tells you nothing.
 *
 * `force` keeps the metro popup's existing behaviour, where access leads the card and the
 * positive case is worth stating because those chains vary. */
function accessBadge(loc, force){
  const a = accessState(loc);
  if(a === 'customer') return `<div class="access-badge access-customer">${ico('lock')} ${accessFromChainRule(loc) ? 'Usually customers only &mdash; not confirmed here' : 'Listed as customers only'}</div>`;
  if(a === 'key') return `<div class="access-badge access-customer">${ico('lock')} Key or code needed</div>`;
  if(a === 'restricted'){
    const who = String(loc.metroInfo.access).split(';').map(x => x.trim()).filter(Boolean).join(' and ');
    return `<div class="access-badge access-unknown">${ico('lock')} Not open to the public${/^(private|no|restricted)$/i.test(who) ? '' : ' &mdash; listed for ' + escapeHtml(who)}</div>`;
  }
  if(a === 'unknown'){
    /* THREE unknowns, and wording them the same would misinform in two directions.
     *
     * 1. Metro entry with no access tag — a human confirmed a toilet EXISTS; what's missing is
     *    who may use it. Calling that "unconfirmed" would be wrong about a demonstrably real
     *    civic toilet.
     *
     * 2. A STORE the source described without listing a restroom — 353 Circle Ks whose own API
     *    lists air and ATM but omits the restroom it lists for the other 5,950. A staffed
     *    convenience store almost certainly has one, so lead optimistic and let a visitor settle
     *    it. "Probably" is honest here.
     *
     * 3. A rest area that is a bare OSM point, an untagged polygon, or a picnic area — 671 of
     *    them. "Probably" would be a lie: plenty are a pull-off with a bench and a bin. Someone
     *    leaving the interstate on that promise is the exact failure this app exists to prevent,
     *    so this one stays hedged. */
    /* Facility hedge FIRST — the metroInfo early-return below it made this dead code for the
     * nationwide set, whose records all carry metroInfo.
     *
     * Scoped to REST AREAS, because 'polygon' means opposite things in the two datasets that
     * use it. For a rest area it marks an untagged polygon that may be a pull-off with a bench
     * — doubt. For a nationwide public restroom it marks a drawn toilet BUILDING — a way tagged
     * amenity=toilets, which is stronger evidence than a bare node, not weaker. Hedging those
     * 30,000 records with "may be a pull-off only" would have cast doubt on exactly the
     * best-mapped entries. 'portable' is honest for any dataset: a chemical unit is a chemical
     * unit wherever it stands. */
    const facility = (loc && loc.meta && loc.meta.facility) || '';
    if(loc && loc.chain === 'restarea'
       && (facility === 'bare' || facility === 'polygon' || facility === 'picnic'))
      return `<div class="access-badge access-unknown">${ico('help')} Unconfirmed — may be a pull-off only</div>`;
    if(facility === 'portable')
      return `<div class="access-badge access-unknown">${ico('help')} Portable unit — basic facilities</div>`;
    if(loc && loc.metroInfo)
      return `<div class="access-badge access-unknown">${ico('help')} Access unknown</div>`;
    return `<div class="access-badge access-unknown">${ico('help')} Probably — nobody's confirmed yet</div>`;
  }
  return force ? `<div class="access-badge access-public">${ico('check')} Public restroom</div>` : '';
}
function metroAccessBadge(loc){ return accessBadge(loc, true); }

// Metro (city) popup — for non-gas-station locations. Leads with access, shows accessibility and
// hours (hours are DISPLAYED as text, never computed into an open/closed status, since OSM hours
// aren't in our parseable format). Reuses the same element IDs as the pit-stop popup so the shared
// directions / share / report / rating / tip handlers attach unchanged. Store-amenity sections are
// omitted (there's no convenience store); their attach handlers no-op safely via safeAttach().
/* ============================================================================
 *  Answer strip — the facts that decide the stop, above the scroll line
 * ============================================================================
 * Everything that answers "should I stop here" used to sit below the fold of a popup that gives
 * no indication there is anything to scroll to. Adding more sections made that worse. This is
 * one pinned row directly under the name: someone who never scrolls still gets an answer.
 *
 * ONE KIND OF FACT PER CELL, and every cell names its own dimension. An earlier draft mixed a
 * rating, a count and a yes/no in one row with the labels carrying recency instead of the
 * subject — "OK" with nothing to attach it to. The label is the dimension; the value is the
 * answer; anything else goes in the badge rows below.
 *
 * Cleanliness and Feels safe are deliberately absent: they do not exist yet as vote fields, and
 * a cell that can never populate is worse than one fewer cell. They slot in here when they do.
 */
const STRIP_FACTS = {
  overall: {
    label: 'Overall',
    read(loc, agg){
      if(!agg || !agg.bathroomCount) return null;
      return { v: avgStr(agg.bathroomSum, agg.bathroomCount) + '\u2605',
               meta: String(agg.bathroomCount), tone: '' };
    }
  },
  safe: {
    label: 'Feels safe',
    read(loc, agg){
      /* Its own count, not the overall one. Somebody who has rated a place four times overall
       * and answered the safety question once should see "1" here — a number borrowed from a
       * different question would overstate how much anyone actually knows about this. */
      const sum = (agg && agg.safeSum) || 0, count = (agg && agg.safeCount) || 0;
      if(!count) return null;
      const avg = sum / count;
      /* Tone at the low end only. A 4.6 does not need colouring — the number says it — but
       * somebody scanning for a reason NOT to stop should not have to read the digits to find
       * one, and that is the whole job of this row. */
      return { v: avgStr(sum, count) + '\u2605', meta: String(count),
               tone: avg <= 2.5 ? 'bad' : (avg >= 4 ? 'ok' : '') };
    }
  },
  stalls: {
    /* Community-only, permanently. OSM records no usable stall count: capacity appears on 76 of
     * 74,456 imported records and toilets:num_chambers on 15, and toilets:position describes
     * seated-vs-urinal rather than how many. Useful once voted — it is the privacy question,
     * whether you can lock the door behind you — but it can never be seeded, so it is available
     * and never a default. */
    /* "Stalls: 1" was the label naming one possible answer and the value contradicting it — a
     * place with a single toilet has no stalls at all. "Toilets: One" states the thing being
     * counted and answers it in the same words the question uses. */
    label: 'Layout',
    read(loc){
      const def = BATHROOM_AMENITIES.find(a => a.key === 'restroomType');
      const votes = (amenityCache[loc.id] || {}).restroomType;
      /* Three layouts, three answers. "Several" for two private rooms and "Stalls" for a shared
       * room are different facts, and collapsing them back into one word here would undo the
       * whole point of splitting the question. */
      const short = { single:'Private', multiPrivate:'Several', multiple:'Stalls' };
      const st = confirmedState(def, votes);
      if(st) return { v: short[st] || '—', meta: '\u2605', tone: '' };
      const rep = reportedState(def, votes);
      if(rep) return { v: short[rep] || '—', meta: String((votes || {})[rep] || 1), tone: '' };
      return null;
    }
  },
  rooms: {
    label: 'Who',
    read(loc){
      /* Community answer first — three people who were there outrank a tag. */
      const def = BATHROOM_AMENITIES.find(a => a.key === 'genderSplit');
      const votes = (amenityCache[loc.id] || {}).genderSplit;
      const st = confirmedState(def, votes);
      if(st) return { v: st === 'single' ? 'Anyone' : "M/W", meta: '\u2605', tone: '' };
      /* Reported outranks the OSM seed: one person who was actually there beats a tag. */
      const rep = reportedState(def, votes);
      if(rep) return { v: rep === 'single' ? 'Anyone' : "M/W", meta: String((votes || {})[rep] || 1), tone: '' };
      /* Then the OSM seed. meta.osmGender was written by build-public-toilets.js from unisex=yes
       * (shared) and male=yes AND female=yes (separate), and stores the same 'single'/'multiple'
       * values genderSplit votes do — 7,782 answers that shipped with the data and were read
       * nowhere. Marked 'osm' rather than with a star, because the star means people confirmed
       * it and this did not. A lone male=yes or female=yes is deliberately NOT seeded: 5,168
       * records have exactly one, which usually means the other room simply was not mapped, and
       * guessing "separate" from half a pair would be inventing an answer. */
      const seed = loc.meta && loc.meta.osmGender;
      if(seed === 'single' || seed === 'multiple'){
        return { v: seed === 'single' ? 'Anyone' : "M/W", meta: 'osm', tone: '' };
      }
      return null;
    }
  },
  /* How you get in, from the access question. Short words so it fits a strip cell. */
  entry: {
    label: 'Entry',
    read(loc){
      const def = BATHROOM_AMENITIES.find(a => a.key === 'access');
      const votes = (amenityCache[loc.id] || {}).access;
      const short = { open:'Open', customers:'Buy first', key:'Key', code:'Code' };
      const st = confirmedState(def, votes);
      if(st) return { v: short[st] || '—', meta: '\u2605', tone: st === 'open' ? 'ok' : '' };
      const rep = reportedState(def, votes);
      if(rep) return { v: short[rep] || '—', meta: String((votes || {})[rep] || 1), tone: '' };
      return null;
    }
  },
  changing: { label: 'Changing', read: (loc) => stripYesNo(loc, 'changing') },
  accessible: {
    label: 'Accessible',
    read(loc){
      /* isConfirmedAccessible takes a SUMMARY; isConfirmedNotAccessible takes a LOC. Passing a
       * loc to the first silently returns false for every location — it would have read
       * summary.accessible off the wrong object and found nothing, so this cell would have shown
       * "No" or blank and never "Yes". Mirrors the existing badge's priority: a community
       * confirmation or a baked/OSM positive all count as yes. */
      if(isConfirmedNotAccessible(loc)) return { v: 'No', meta: '\u2605', tone: 'bad' };
      const yes = isConfirmedAccessible(amenityCache[loc.id])
        || (loc.conf && loc.conf.accessible)
        || (loc.osm && loc.osm.accessible)
        || loc.wheelchair === 'yes' || loc.wheelchair === 'designated';
      if(yes) return { v: 'Yes', meta: '\u2605', tone: 'ok' };
      return null;
    }
  },
  showers: { label: 'Showers', read: (loc) => stripYesNo(loc, 'shower', 'storeFeatures') },
  hours: {
    label: 'Open',
    read(loc){
      const open = isLocationOpenNow(loc);
      if(open === null) return null;
      const txt = formatHrsDisplay(loc);
      return { v: open ? (txt === 'Open 24 hours' ? '24h' : 'Open') : 'Closed',
               meta: '', tone: open ? 'ok' : 'bad' };
    }
  },
  fee: {
    /* "Fee: Free" says there is a fee and then says there is not. The label is the question —
     * what does it cost — and the value answers it. */
    label: 'Cost',
    read(loc){
      const f = loc.metroInfo && loc.metroInfo.fee;
      if(!f) return null;
      return { v: f === 'free' ? 'Free' : 'Paid', meta: '', tone: f === 'free' ? 'ok' : '' };
    }
  },
};

/* Shared reader for the plain yes/no amenities. Returns null rather than "unknown" — an
 * unanswered fact has no business taking a cell from one that IS answered. */
function stripYesNo(loc, key, field){
  const summary = (field === 'storeFeatures' ? storeFeatureCache : amenityCache)[loc.id] || {};
  const x = summary[key] || { yes:0, no:0 };
  const conf = (loc.conf || {});
  if(isConfirmedYes(x) || conf[key]) return { v: 'Yes', meta: '\u2605', tone: 'ok' };
  if(isConfirmedNo(x))               return { v: 'No',  meta: '\u2605', tone: 'bad' };
  /* Same three tiers as the badges below. A card that shows "Changing table · 1 report" in the
   * badge row and a blank cell in the strip above it is contradicting itself about the same
   * fact. The star is reserved for confirmed; a report says how many. */
  if(isReportedYes(x)) return { v: 'Yes', meta: x.yes + '', tone: '' };
  if(isReportedNo(x))  return { v: 'No',  meta: x.no + '',  tone: '' };
  return null;
}

/* The person's three, or a sensible default.
 * Defaults are the three most decision-relevant facts that ACTUALLY EXIST today. Unknown keys
 * are dropped rather than rendered blank, so a stored preference naming a fact that was later
 * removed degrades to a shorter strip instead of an empty cell. */
/* Chosen by measured coverage, not by what sounds most useful.
 *
 * The first draft was overall / stalls / changing, and two of those three are the emptiest
 * fields on the map: Overall needs a rating (community-only), Stalls needs three people to
 * agree on a multi-state question that OSM has no tag for at all — capacity appears on 76 of
 * 74,456 imported records. A new visitor would have opened a random location and seen one
 * populated cell at best, which teaches that the strip is broken rather than that the data is
 * thin.
 *
 * Coverage across all 84,079 locations today:
 *      Open        19,577  23.3%   baked hours
 *      Accessible   7,792   9.3%   conf + osm + legacy wheelchair
 *      Rooms        7,782   9.3%   osm seed
 *      Fee          5,365   6.4%   imported
 *      Changing     1,405   1.7%
 *      Overall / Stalls / Showers  0%  — no source but votes
 *
 * Open and Accessible lead because they populate. Overall keeps the third slot despite being
 * vote-only: it is the number people came for, and a strip with no rating on it reads as a
 * different app. Stalls stays available and never default. */
/* Safety replaces Accessible in the default three. Accessible is better covered today (9.3% vs
 * nothing, since safety starts empty), but it is also already stated by its own badge lower on
 * the card, whereas a safety score appears nowhere else. Overall and Open stay: Open is the
 * best-covered fact on the map at 23%, and Overall is the number people came for. */
const STRIP_DEFAULT = ['hours', 'overall', 'safe'];
function stripPicks(){
  try{
    const raw = JSON.parse(localStorage.getItem('br_strip_picks') || 'null');
    if(Array.isArray(raw) && raw.length){
      const clean = raw.filter(k => STRIP_FACTS[k]).slice(0, 3);
      if(clean.length) return clean;
    }
  }catch(e){}
  return STRIP_DEFAULT;
}

/* Save + sync, mirroring travelMode exactly: localStorage is the source of truth so the strip
 * works signed out, and the account copy follows you across devices when signed in.
 *
 * The account write is best-effort and silent on failure — which matters right now, because the
 * DEPLOYED rules still cap settings/{uid} to travelMode alone. Until firestore.rules is pushed,
 * this write is rejected and the local pref carries on working. That is the correct failure:
 * the feature degrades to per-device rather than breaking. */
function saveStripPicks(picks){
  const clean = (picks || []).filter(k => STRIP_FACTS[k]).slice(0, 3);
  try{ localStorage.setItem('br_strip_picks', JSON.stringify(clean)); }catch(e){}
  saveStripPicksToAccount(clean);
  return clean;
}
async function saveStripPicksToAccount(picks){
  if(!isLoggedIn()) return;
  try{
    const {db, doc, setDoc} = await fb();
    await setDoc(doc(db, 'settings', getEffectiveId()), { stripPicks: picks }, { merge: true });
  }catch(e){ /* ignore — local pref is already saved */ }
}
async function loadStripPicksFromAccount(){
  if(!isLoggedIn()) return;
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'settings', getEffectiveId()));
    if(!snap.exists()) return;
    const raw = snap.data().stripPicks;
    if(!Array.isArray(raw) || !raw.length) return;
    const clean = raw.filter(k => STRIP_FACTS[k]).slice(0, 3);
    if(!clean.length) return;
    // The synced choice wins on login, then is mirrored locally — same precedence as travelMode.
    try{ localStorage.setItem('br_strip_picks', JSON.stringify(clean)); }catch(e){}
    if(typeof applyFilters === 'function') refreshOpenPopupStrip();
  }catch(e){}
}

/* An open popup shows a strip built from the OLD picks until it is reopened. Rebuilding just
 * that node is cheaper and less disruptive than closing and reopening the popup under someone. */
function refreshOpenPopupStrip(){
  document.querySelectorAll('.popup-inner[data-locid]').forEach(inner => {
    const id = inner.dataset.locid;
    const loc = locationsById[id];
    const old = inner.querySelector('.answer-strip');
    if(!loc || !old) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = stripHtml(loc, ratingsCache[id], { popup: true });
    const fresh = tmp.firstElementChild;
    if(fresh) old.replaceWith(fresh);
  });
}

/* ---------- Hide this spot ----------
 * A private "never show me this one again" for a bathroom someone had a bad time at. Signed-in
 * only, like the chain filter: the list lives in settings/{uid}.hiddenSpots, so it follows the
 * account across devices and nobody else ever sees it. It is not a rating and changes nothing for
 * anyone else — a bad experience that SHOULD reach other people is what Report and the ratings
 * are for.
 *
 * A hidden spot is left out of the map, the List and Bathroom Now. It can still be opened on
 * purpose — a shared link, or "Details" — because zoomToMarker forces the pin on, and that card
 * then offers Unhide. Settings -> Places on the map lists everything hidden.
 *
 * `var`, not `let`: applyFilters can run before this line is reached during startup, and a `let`
 * read before its line throws and stops the whole script (the v2.50.0 pin bug, same cause). */
var hiddenSpots = new Set();
const HIDDEN_SPOTS_MAX = 500;   // matches the cap in firestore.rules
/* Saved places: the other half of the same idea — your own short list of places you go to.
 * Stored beside hiddenSpots in settings/{uid}, private to you, read in the same one read. */
var savedSpots = new Set();
const SAVED_SPOTS_MAX = 200;    // matches the cap in firestore.rules
function isSavedSpot(id){ return !!(savedSpots && savedSpots.size && savedSpots.has(String(id)) && isLoggedIn()); }

function isHiddenSpot(loc){
  return !!(loc && hiddenSpots && hiddenSpots.size && hiddenSpots.has(loc.id) && isLoggedIn());
}

async function loadHiddenSpotsFromAccount(){
  if(!isLoggedIn()){
    if(hiddenSpots.size){ hiddenSpots = new Set(); applyFilters(); }
    savedSpots = new Set();
    ssRenderHiddenSpots();
    return;
  }
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'settings', getEffectiveId()));
    const raw = snap.exists() ? snap.data().hiddenSpots : null;
    hiddenSpots = new Set(Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : []);
    const rawSaved = snap.exists() ? snap.data().savedSpots : null;
    savedSpots = new Set(Array.isArray(rawSaved) ? rawSaved.filter(x => typeof x === 'string') : []);
    if(hiddenSpots.size) applyFilters();
  }catch(e){ console.error('loading hidden spots failed', e && (e.code || e.message)); }
  ssRenderHiddenSpots();
}

/* Optimistic: the pin goes at once, and comes back (with a message) if the save is refused.
 * A Set keeps insertion order, so re-adding moves an id to the end and the oldest falls off
 * first when the cap is reached. */
async function setSpotHidden(loc, hide){
  if(!loc || !isLoggedIn()) return false;
  const before = new Set(hiddenSpots);
  hiddenSpots.delete(loc.id);
  if(hide){
    hiddenSpots.add(loc.id);
    while(hiddenSpots.size > HIDDEN_SPOTS_MAX) hiddenSpots.delete(hiddenSpots.values().next().value);
  }
  applyFilters();
  ssRenderHiddenSpots();
  try{
    const {db, doc, setDoc} = await fb();
    await setDoc(doc(db, 'settings', getEffectiveId()), { hiddenSpots: [...hiddenSpots] }, { merge: true });
    track(hide ? 'spot_hidden' : 'spot_unhidden', { chain: loc.chain || DEFAULT_CHAIN_KEY });
    return true;
  }catch(e){
    console.error('saving hidden spots failed', e && (e.code || e.message));
    hiddenSpots = before;
    applyFilters();
    ssRenderHiddenSpots();
    return false;
  }
}

/* ---------- Partners (Clean Restroom Partner program) ----------
 *
 * Built and switched OFF. PARTNERS_LIVE stays false until Dave approves the program; until then
 * everything below shows only on a device that opened the app with ?partners=preview (and goes
 * away with ?partners=off). Nothing here changes a rating, a score or any ordering.
 *
 *   • Partner places get a gold ring on their pin and a "Partner" label on their card, plus a
 *     one-line note from the business. Paid, so labeled — always.
 *   • The Clean Restroom seal is earned, not bought, by any place: at least 3 ratings in the last
 *     90 days averaging 4.0 or more (same rule as functions/derived.js hasSeal). It shows on the
 *     card with its rule one tap away.
 *   • "Own or manage this place?" on store cards sends a claim to FlushPanel ▸ Partners.
 *
 * public/partners is one small document, read once per visit — only while partners are on. */
const PARTNERS_LIVE = false;
const SEAL_MIN = 3, SEAL_AVG = 4.0, SEAL_DAYS = 90;
var _partners = null, _partnersDemo = null;
function partnersOn(){
  if(PARTNERS_LIVE) return true;
  try{
    const q = new URLSearchParams(location.search).get('partners');
    if(q === 'preview') sessionStorage.setItem('brPartnersPreview', '1');
    if(q === 'off') sessionStorage.removeItem('brPartnersPreview');
    return sessionStorage.getItem('brPartnersPreview') === '1';
  }catch(e){ return false; }
}
function partnerInfo(id){
  if(!partnersOn()) return null;
  const k = fsId(id);
  if(_partners && _partners[k]) return _partners[k];
  return (_partnersDemo && _partnersDemo.id === String(id)) ? _partnersDemo : null;
}
function isPartner(id){ return !!partnerInfo(id); }
/* [stars, day] pairs: from the live aggregate if this session loaded it, else the map summary. */
function recentRatingDays(id){
  const a = ratingsCache[id];
  if(a && Array.isArray(a.bathroomRecent)) return a.bathroomRecent.filter(x => x && x.t).map(x => [x.v, Math.floor(x.t / 864e5)]);
  const p = pinInfo(id);
  return (p && Array.isArray(p.h)) ? p.h : [];
}
function hasCleanSeal(id){
  if(!partnersOn()) return false;
  if(_partnersDemo && _partnersDemo.id === String(id)) return true;   // preview shows it on the demo place
  const today = Math.floor(Date.now() / 864e5);
  const recent = recentRatingDays(id).filter(x => today - x[1] <= SEAL_DAYS);
  return recent.length >= SEAL_MIN && recent.reduce((a, x) => a + x[0], 0) / recent.length >= SEAL_AVG;
}
async function loadPartners(){
  if(!partnersOn()) return;
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'public', 'partners'));
    _partners = (snap.exists() && snap.data().l) || {};
  }catch(e){ _partners = _partners || {}; }
  // Preview with no real partners yet: one demo partner so the whole thing can be looked over.
  if(!PARTNERS_LIVE && !Object.keys(_partners).length){
    let id = null;
    try{ id = new URLSearchParams(location.search).get('loc'); }catch(e){}
    if(!id || !locationsById[id]) id = locationsById['albany-newkarner'] ? 'albany-newkarner' : null;
    if(id) _partnersDemo = { id: String(id), since: Date.now() - 40 * 864e5, note: 'Ask at the register for the restroom code.', demo: true };
  }
  const ids = new Set(Object.keys(_partners).map(k => k.replace(/__/g, '/')));
  if(_partnersDemo) ids.add(_partnersDemo.id);
  // A pin whose card is open can't swap its icon (it would close the card), so it gets the
  // ring as soon as the card closes. A ?loc= link opens that place's card on arrival.
  ids.forEach(id => {
    const m = markers[id];
    if(!m) return;
    if(m.isPopupOpen && m.isPopupOpen()) _partnerPending.add(id);
    else m.setIcon(makeIcon(id));
  });
}
var _partnerPending = new Set();
map.on('popupclose', () => setTimeout(() => {
  _partnerPending.forEach(id => {
    const m = markers[id];
    if(!m){ _partnerPending.delete(id); return; }
    if(!m.isPopupOpen()){ m.setIcon(makeIcon(id)); _partnerPending.delete(id); }
  });
}, 0));
setTimeout(loadPartners, 1300);
function partnerCardHtml(loc){
  if(!partnersOn()) return '';
  const p = partnerInfo(loc.id), seal = hasCleanSeal(loc.id);
  if(!p && !seal) return '';
  const since = p && p.since ? new Date(p.since).toLocaleDateString(undefined, { month:'short', year:'numeric' }) : '';
  return `<div class="partner-row">` +
      (seal ? `<button type="button" class="clean-seal" data-seal-info aria-expanded="false">${ico('check')} Rated clean by visitors</button>` : '') +
      (p ? `<span class="partner-tag">Partner${since ? ' since ' + escapeHtml(since) : ''}</span>` : '') +
    `</div>` +
    (seal ? `<div class="seal-info" hidden>The Clean Restroom seal is earned: at least ${SEAL_MIN} visitor ratings in the last ${SEAL_DAYS} days, averaging ${SEAL_AVG.toFixed(1)} stars or more. It can't be bought, and it goes away by itself if ratings drop.</div>` : '') +
    (p && p.note ? `<div class="partner-note"><b>From the business:</b> ${escapeHtml(String(p.note).slice(0, 140))}</div>` : '') +
    (p ? `<div class="partner-disclosure">Partners pay to manage their listing. Ratings come only from visitors.</div>` : '') +
    (p && p.demo ? `<div class="partner-demo">Preview only &mdash; a pretend partner so you can see how it looks.</div>` : '');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-seal-info]');
  if(!b) return;
  const info = b.closest('.popup-inner')?.querySelector('.seal-info');
  if(!info) return;
  info.hidden = !info.hidden;
  b.setAttribute('aria-expanded', String(!info.hidden));
});

/* "Own or manage this place?" — the claim. Signed-in accounts only (the claim names a person to
 * call back, and partnerClaims takes no anonymous writes). Dave confirms by calling the store's
 * own public number, so a claim alone changes nothing on the map. */
function claimLinkHtml(loc){
  if(!partnersOn() || !isLoggedIn() || isPartner(loc.id)) return '';
  return `<button type="button" class="claim-link" data-claim="${escapeHtml(String(loc.id))}">Own or manage this place?</button>`;
}
function openClaimForm(loc){
  const ov = document.getElementById('claimOverlay');
  if(!ov) return;
  const ch = CHAIN_REGISTRY[loc.chain || ''];
  ov.dataset.loc = String(loc.id);
  ov.querySelector('#claimPlace').textContent = `${ch ? ch.name + ' · ' : ''}${loc.addr || loc.n || ''}`;
  ov.querySelector('form').reset();
  ov.querySelector('.claim-msg').textContent = '';
  ov.querySelector('.claim-msg').classList.remove('err');
  ov.querySelector('form').hidden = false;
  ov.querySelector('.claim-done').hidden = true;
  ov.classList.add('show'); ov.setAttribute('aria-hidden', 'false');
  track('partner_claim', { action:'open' });
  setTimeout(() => ov.querySelector('#claimName')?.focus(), 50);
}
function closeClaimForm(){
  const ov = document.getElementById('claimOverlay');
  if(ov){ ov.classList.remove('show'); ov.setAttribute('aria-hidden', 'true'); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-claim]');
  if(b){ const loc = locationsById[b.dataset.claim]; if(loc) openClaimForm(loc); return; }
  if(e.target.closest && e.target.closest('#claimClose, #claimDoneClose')) closeClaimForm();
  if(e.target.id === 'claimOverlay') closeClaimForm();
});
document.getElementById('claimForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const ov = document.getElementById('claimOverlay');
  const loc = locationsById[ov.dataset.loc];
  const msg = ov.querySelector('.claim-msg');
  const name = ov.querySelector('#claimName').value.trim().slice(0, 80);
  const role = ov.querySelector('#claimRole').value.slice(0, 60);
  const contact = ov.querySelector('#claimContact').value.trim().slice(0, 120);
  const note = ov.querySelector('#claimNote').value.trim().slice(0, 500);
  msg.classList.remove('err');
  if(!loc || !name || contact.length < 4){ msg.classList.add('err'); msg.textContent = 'Add your name and a phone number or email.'; return; }
  const btn = ov.querySelector('button[type="submit"]'); btn.disabled = true; msg.textContent = 'Sending…';
  try{
    const {db, collection, addDoc} = await fb();
    const ch = CHAIN_REGISTRY[loc.chain || ''];
    const data = { locId: String(loc.id), locName: `${ch ? ch.name + ' · ' : ''}${loc.addr || loc.n || ''}`.slice(0, 160),
                   name, role, contact, uid: getEffectiveId(), createdAt: Date.now(), status: 'new' };
    if(note) data.note = note;
    await addDoc(collection(db, 'partnerClaims'), data);
    ov.querySelector('form').hidden = true;
    ov.querySelector('.claim-done').hidden = false;
    track('partner_claim', { action:'sent' });
  }catch(err){
    msg.classList.add('err'); msg.textContent = "Couldn't send that. Check your connection and try again.";
  }
  btn.disabled = false;
});

function saveSpotButtonHtml(loc){
  if(!isLoggedIn()) return '';
  const on = isSavedSpot(loc.id);
  return `<button type="button" class="save-spot-btn${on ? ' on' : ''}" data-save-spot="${escapeHtml(String(loc.id))}" aria-pressed="${on}"` +
         ` aria-label="${on ? 'Saved. Tap to remove from your saved places' : 'Save this place'}">${ico('star')} ${on ? 'Saved' : 'Save'}</button>`;
}
async function setSpotSaved(loc, save){
  if(!loc || !isLoggedIn()) return false;
  const before = new Set(savedSpots);
  savedSpots.delete(String(loc.id));
  if(save){
    savedSpots.add(String(loc.id));
    while(savedSpots.size > SAVED_SPOTS_MAX) savedSpots.delete(savedSpots.values().next().value);
  }
  try{
    const {db, doc, setDoc} = await fb();
    await setDoc(doc(db, 'settings', getEffectiveId()), { savedSpots: [...savedSpots] }, { merge: true });
    track(save ? 'spot_saved' : 'spot_unsaved', { chain: loc.chain || DEFAULT_CHAIN_KEY });
    return true;
  }catch(e){
    console.error('saving saved places failed', e && (e.code || e.message));
    savedSpots = before;
    return false;
  }
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest && e.target.closest('[data-save-spot]');
  if(!btn) return;
  const id = btn.dataset.saveSpot;
  const loc = locationsById[id] || { id, n: '' };
  const save = !isSavedSpot(id);
  btn.disabled = true;
  const ok = await setSpotSaved(loc, save);
  btn.disabled = false;
  if(!ok){ showHideToast(save ? "Couldn't save that place. Try again." : "Couldn't remove it. Try again."); return; }
  const refresh = () => document.querySelectorAll(`[data-save-spot="${CSS.escape(String(id))}"]`).forEach(b => { b.outerHTML = saveSpotButtonHtml(loc); });
  refresh();
  if(navigator.vibrate) navigator.vibrate(8);
  if(save) showHideToast('Saved. Find it under Saved in the list.', () => setSpotSaved(loc, false).then(() => {
    refresh(); if(_listTab === 'saved') buildListView();
  }));
  if(_listTab === 'saved' && document.getElementById('listViewPanel').classList.contains('show')) buildListView();
});

function hideSpotButtonHtml(loc){
  if(!isLoggedIn()) return '';
  return isHiddenSpot(loc)
    ? `<button type="button" class="hide-spot-btn" data-unhide-spot="${loc.id}" aria-label="Unhide this spot, so it shows on your map again">${ico('eye')} Unhide</button>`
    : `<button type="button" class="hide-spot-btn" data-hide-spot="${loc.id}" aria-label="Hide this spot from your map. Only you see this.">${ico('eye-off')} Hide</button>`;
}

/* One short-lived bar with Undo, built once. role=status so a screen reader hears it. */
let _hideToastTimer = null;
function showHideToast(text, undo, actionLabel){
  let el = document.getElementById('hideToast');
  if(!el){
    el = document.createElement('div');
    el.id = 'hideToast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.innerHTML = `<span class="ht-text"></span>${undo ? '<button type="button" class="ht-undo"></button>' : ''}`;
  el.querySelector('.ht-text').textContent = text;
  if(undo) el.querySelector('.ht-undo').textContent = actionLabel || 'Undo';
  if(undo) el.querySelector('.ht-undo').onclick = () => { hideHideToast(); undo(); };
  el.classList.add('show');
  clearTimeout(_hideToastTimer);
  _hideToastTimer = setTimeout(hideHideToast, 6000);
}
function hideHideToast(){
  const el = document.getElementById('hideToast');
  if(el) el.classList.remove('show');
}

document.addEventListener('click', async (e) => {
  const hideBtn = e.target.closest && e.target.closest('[data-hide-spot]');
  const unhideBtn = !hideBtn && e.target.closest && e.target.closest('[data-unhide-spot]');
  if(!hideBtn && !unhideBtn) return;
  const id = (hideBtn || unhideBtn).dataset[hideBtn ? 'hideSpot' : 'unhideSpot'];
  const loc = locationsById[id] || { id, n: '' };
  const inCard = !!(hideBtn || unhideBtn).closest('.leaflet-popup');
  if(hideBtn){
    // Close first: applyFilters keeps any pin whose popup is open.
    if(inCard) map.closePopup();
    const ok = await setSpotHidden(loc, true);
    if(ok) showHideToast('Hidden from your map', () => setSpotHidden(loc, false));
    else showHideToast("Couldn't hide that spot. Check your connection and try again.");
  } else {
    const ok = await setSpotHidden(loc, false);
    if(!ok){ showHideToast("Couldn't unhide that spot. Try again."); return; }
    if(inCard){
      const btn = document.querySelector(`.leaflet-popup [data-unhide-spot="${id}"]`);
      if(btn) btn.outerHTML = hideSpotButtonHtml(loc);
    } else {
      showHideToast('Back on your map');
    }
  }
});

/* Settings -> Places on the map -> Hidden spots. Newest first. Ids for places that aren't loaded
 * yet (the public-restroom regions load as you pan) still get a row, so they can be unhidden. */
function ssRenderHiddenSpots(){
  const sec = document.getElementById('ssHiddenSec');
  const hint = document.getElementById('ssHiddenHint');
  const list = document.getElementById('ssHiddenList');
  if(!sec || !hint || !list) return;
  const on = isLoggedIn();
  sec.hidden = hint.hidden = list.hidden = !on;
  if(!on){ list.innerHTML = ''; return; }
  const ids = [...hiddenSpots].reverse();
  hint.textContent = ids.length
    ? 'Only you see these. They stay off your map, your list and Bathroom Now.'
    : 'Nothing hidden. Tap Hide on any location card to keep that spot off your map.';
  list.hidden = !ids.length;
  list.innerHTML = ids.map(id => {
    const loc = locationsById[id];
    const name = loc ? (loc.n || 'Location') : 'Hidden spot';
    const addr = loc ? (loc.addr || '') : "Details show once you're near it";
    return `<div class="ss-row ss-hidden-row"><span class="ss-main"><span class="ss-lab">${escapeHtml(name)}</span>` +
      `<span class="ss-desc">${escapeHtml(addr)}</span></span>` +
      `<button type="button" class="ss-unhide" data-unhide-spot="${escapeHtml(id)}">Unhide</button></div>`;
  }).join('');
}

function stripHtml(loc, agg, opts){
  const picks = stripPicks();
  const cells = picks.map(k => {
    const def = STRIP_FACTS[k];
    if(!def) return null;
    let got = null;
    try{ got = def.read(loc, agg); }catch(e){ got = null; }
    return { k, label: def.label, got };
  }).filter(Boolean);

  /* Nothing known at all -> the strip stops being three empty cells and becomes the ask. This
   * is most of the 84,000 locations on day one, so it has to read as an invitation rather than
   * a broken row. */
  if(!cells.some(c => c.got)){
    if(opts && opts.popup && agg && agg._pending) return `<div class="answer-strip is-empty is-loading" aria-busy="true"><span>Loading ratings\u2026</span></div>`;
    return `<div class="answer-strip is-empty"><span>Nothing reported yet \u2014 be the first</span></div>`;
  }
  return `<div class="answer-strip">` + cells.map(c => {
    const g = c.got;
    const v = g ? escapeHtml(g.v) : '\u2014';
    const meta = g && g.meta ? ' \u00b7 ' + escapeHtml(g.meta) : '';
    return `<div class="as-cell${g ? '' : ' as-blank'}">`
      + `<span class="as-v${g && g.tone ? ' as-' + g.tone : ''}">${v}</span>`
      + `<span class="as-k">${escapeHtml(c.label)}${meta}</span></div>`;
  }).join('') + `</div>`;
}

/* ---------- Bathroom facts row ----------
 * The four facts people check before driving over: layout (can I lock the door), who it is
 * for, how you get in, and whether there is a changing table. Always shown, known or not.
 *
 * These were already collected and already displayed — but only once somebody had answered, as
 * badges far down the card. A car-living commenter on Reddit asked for exactly "single stall vs
 * multi-stall" and "changing tables", went looking, and found nothing: an unanswered fact
 * rendered as no markup at all, so the app looked like it did not track them. A "?" says "we
 * ask this, nobody has answered yet", which is both honest and the prompt to answer it.
 *
 * Each fact keeps its confidence mark: a star when three people agree, a report count before
 * that, "mapped" for OpenStreetMap or store data. The same readers as the answer strip, so the
 * two can never disagree about the same fact. */
var BATHROOM_FACTS = [
  { key:'restroomType', label:'Layout', icon:'lock',
    read(loc){
      const g = STRIP_FACTS.stalls.read(loc);
      if(!g) return null;
      const long = { Private:'Private room', Several:'Separate rooms', Stalls:'Stalls' };
      return { ...g, v: long[g.v] || g.v };
    } },
  { key:'genderSplit', label:'Open to', icon:'restroom',
    read(loc){
      const g = STRIP_FACTS.rooms.read(loc);
      if(!g) return null;
      return { ...g, v: g.v === 'M/W' ? 'Men’s & women’s' : g.v };
    } },
  { key:'access', label:'Getting in', icon:'door',
    read(loc){
      const g = STRIP_FACTS.entry.read(loc);
      if(g){
        const long = { Open:'Walk right in', 'Buy first':'Customers only', Key:'Ask for key', Code:'Door code' };
        return { ...g, v: long[g.v] || g.v };
      }
      // Listed "customers only" is already the card's access badge; a second row said it twice.
      return null;
    } },
  { key:'changing', label:'Changing table', icon:'changing',
    read(loc){
      const g = stripYesNo(loc, 'changing');
      if(g) return g;
      if(loc.osm && loc.osm.changing) return { v:'Yes', meta:'mapped', tone:'ok' };
      return null;
    } },
];
var FACT_KEYS = BATHROOM_FACTS.map(f => f.key);

function factMetaHtml(meta){
  if(!meta) return '';
  if(meta === '★') return ` <span class="bf-meta" aria-label="confirmed by visitors"><svg class="ico ico-fill" aria-hidden="true"><use href="#i-star"></use></svg></span>`;
  if(meta === 'osm' || meta === 'mapped') return ` <span class="bf-meta">mapped</span>`;
  if(meta === 'listed') return ` <span class="bf-meta">listed</span>`;
  const n = Number(meta);
  if(n > 0) return ` <span class="bf-meta">${n} report${n === 1 ? '' : 's'}</span>`;
  return '';
}

/* Answered facts as short phrases, shared by the card line and the list row. */
function factPhrases(loc){
  const out = [];
  for(const f of BATHROOM_FACTS){
    let g = null;
    try{ g = f.read(loc); }catch(e){ g = null; }
    if(!g) continue;
    let t = g.v;
    if(f.key === 'genderSplit') t = g.v === 'Anyone' ? 'Open to anyone' : g.v;
    if(f.key === 'changing') t = g.v === 'Yes' ? 'Changing table' : 'No changing table';
    out.push({ f, g, t });
  }
  return out;
}
/* One line under the hours, not a grid: it must not push rating and tips down the card.
 * Only answered facts are listed; with none answered the line is empty and hidden. */
function bathroomFactsInnerHtml(loc){
  const got = factPhrases(loc);
  if(!got.length) return '';   // nothing answered -> nothing shown
  return ico('restroom') + ' ' + got.map(({ g, t }) => `<span class="bf-item${g.tone === 'bad' ? ' bf-bad' : ''}">${escapeHtml(t)}${factMetaHtml(g.meta)}</span>`)
    .join('<span class="bf-sep" aria-hidden="true"> · </span>');
}
function bathroomFactsHtml(loc){
  return `<div class="bathroom-facts" id="bathroom-facts-${loc.id}">${bathroomFactsInnerHtml(loc)}</div>`;
}
function refreshBathroomFacts(loc){
  const el = document.getElementById('bathroom-facts-' + loc.id);
  if(el) el.innerHTML = bathroomFactsInnerHtml(loc);
}

/* "Lately": the average of the last 90 days' ratings, shown only when it tells a different story
 * from the all-time average — at least two recent ratings, at least half a star apart. The
 * all-time number stays as it is (the pins and the list use it); this says when it has gone
 * stale in either direction: "Lately 2.5★ from 3 ratings in the last 90 days". */
const LATELY_DAYS = 90;
function latelyLineHtml(agg){
  if(!agg || !Array.isArray(agg.bathroomRecent) || !agg.bathroomCount) return '';
  const cutoff = Date.now() - LATELY_DAYS * 864e5;
  const recent = agg.bathroomRecent.filter(x => x && typeof x.v === 'number' && x.t >= cutoff);
  if(recent.length < 2) return '';
  const lately = recent.reduce((a, x) => a + x.v, 0) / recent.length;
  const overall = agg.bathroomSum / agg.bathroomCount;
  if(Math.abs(lately - overall) < 0.5) return '';
  const dir = lately > overall ? 'better' : 'worse';
  return `<div class="hours-line lately-line lately-${dir}">${ico('star')} Lately ${lately.toFixed(1)}★ from ${recent.length} ratings in the last ${LATELY_DAYS} days — ${dir} than its ${overall.toFixed(1)}★ overall</div>`;
}

function metroPopupHtml(loc, agg, myVote){
  const shareUrl = escapeHtml(mapLinkFor(loc));
  const chain = chainFor(loc);
  const raw = (loc.metroInfo && loc.metroInfo.hoursRaw) || '';
  /* Hours read the way the store card reads them: the open status leads, then today's hours.
   * This used to print OpenStreetMap's own text ("Mo-Su 08:00-16:00") with no status, and said
   * "Hours unknown" for restrooms whose hours an admin had set, because it only looked at the raw
   * tag. formatHrsDisplay covers baked, admin-set, solar and seasonal hours alike. Raw text that
   * could not be read is still shown, labelled for what it is; nothing is guessed from it. */
  const shown = formatHrsDisplay(loc);
  let hoursLine;
  if(shown){
    const openStatus = isLocationOpenNow(loc);
    const cls = openStatus === true ? 'status-open' : openStatus === false ? 'status-shut' : 'status-maybe';
    const word = openWord(loc, openStatus);
    const prefix = (hasPerDayHours(loc) && shown !== 'Open 24 hours') ? 'Today ' : '';
    hoursLine = `<div class="status-line ${cls}">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="status-word">${word}</span>
      <span class="status-hours">${prefix}${escapeHtml(shown)}${hoursAssumed(loc) ? ' ' + UNCONFIRMED_HOURS_HTML : hoursSourceHtml(loc)}</span>
    </div>${likelyOpenOnly(loc, openStatus) && !verifiedAccess(loc) ? `<div class="status-sub">${ACCESS_UNVERIFIED_HTML}</div>` : ''}${verifiedAccessHtml(loc)}`;
  } else if(raw){
    hoursLine = `<div class="hours-line">${ico('clock')} Hours unknown · listed as &ldquo;${escapeHtml(raw)}&rdquo;</div>`;
  } else {
    const usual = usualHoursHint(loc);
    hoursLine = `<div class="hours-line">${ico('clock')} Hours unknown${usual ? ' · ' + escapeHtml(usual) : ''}${isLoggedIn() ? ' — Know them? Report hours below.' : ''}</div>`;
  }
  /* The same community hours flow the pit-stop popup has, not the old "tap Report below"
   * detour into the problem-report form. Hours sent that way arrived as free text in a
   * moderation queue; this path feeds the hourReports pipeline, where two travelers agreeing
   * makes it official with no admin in the loop. The handler already attaches by element id
   * for every popup, so sharing the markup is the entire change. */
  const hoursReport = hoursReportBlockHtml(loc, shown || raw);
  const recency = agg ? ratedAgo(agg.lastRatedAt || agg.lastUpdated) : '';
  const recencyLine = (recency ? `<div class="hours-line">${ico('pencil')} Last rated ${recency}${ratedByHtml(agg)}</div>` : '') + latelyLineHtml(agg);
  const seasonalLine = seasonalNoteHtml(loc) + holidayNoteHtml() + oooTopHtml(loc);
  // A doubted store shows the caveat until the community settles it either way.
  // The access badge above now carries this — one statement per fact, not two lines saying the
  // same thing in different words.
  const restroomDoubtLine = '';
  return `<div class="popup-inner" data-locid="${loc.id}">
    <div class="popup-head-row">
      <div class="chain-badge" style="background:${chain.color};color:${chain.textColor};">${isRestrictedPlace(loc) && isPublicRestroomChain(loc.chain) ? 'Restroom' : escapeHtml(chain.name)}</div>
    </div>
    ${stripHtml(loc, agg, { popup: true })}
    <div class="addr addr-title">${escapeHtml(loc.addr || '')}</div>
    ${metroAccessBadge(loc)}
    ${bathroomFactsHtml(loc)}
    ${(loc.metroInfo && loc.metroInfo.fee) ? `<div class="hours-line">${loc.metroInfo.fee === 'free' ? `${ico('check')} Free to use` : `${ico('help')} Paid / fee`}</div>` : ''}
    ${(loc.metroInfo && loc.metroInfo.disposal) ? `<div class="hours-line">${ico('restroom')} Basic facilities (portable / chemical unit)</div>` : ''}
    ${hoursLine}
    ${hoursReport}
    ${justHereHtml(loc, raw)}
    ${seasonalLine}
    ${restroomDoubtLine}
    ${recencyLine}
    <div id="accessible-badge-${loc.id}">${accessibleBadgeHtml(loc.id)}${factsUnknownHtml(loc.id)}</div>
    <div class="popup-actions">
      <button class="btn btn-primary directions-btn" id="directions-btn-${loc.id}" data-lat="${loc.lat}" data-lng="${loc.lng}">${ico('compass','ico-lg')} Directions</button>
    </div>
    <!-- Metro was left on the old three-abreast row. Its share button was icon-only, so the new
         "Copied" feedback would have overflowed a control sized for one glyph, and Report — now a
         labelled pill — sat in a row built for icons. -->
    <div class="popup-subactions">
      <button class="share-btn" data-shareurl="${shareUrl}" data-sharename="${(loc.n||'').replace(/"/g,'&quot;')}">${ico('link')} Share</button>
      ${saveSpotButtonHtml(loc)}
      ${reportButtonHtml(loc)}
      ${hideSpotButtonHtml(loc)}
    </div>
    <div class="report-section" id="report-section-${loc.id}" style="display:none;">
      <div class="report-heading">Report a problem with this listing</div>
      <div class="report-cats" id="report-cats-${loc.id}">
        <button type="button" class="report-cat-btn" data-reason="Permanently closed">${ico('ban')} Permanently closed</button>
        <button type="button" class="report-cat-btn" data-reason="Wrong address / location">${ico('pin')} Wrong address</button>
        <button type="button" class="report-cat-btn" data-reason="Wrong hours">${ico('clock')} Wrong hours</button>
        <button type="button" class="report-cat-btn" data-reason="Not a real location">${ico('help')} Not a real location</button>
        <button type="button" class="report-cat-btn" data-reason="__other__">${ico('pencil')} Other</button>
      </div>
      <!-- Picking a category only selects it; Send files it (Dec 2026 — a stray tap used to send). -->
      <div class="report-other-row report-detail" id="report-other-row-${loc.id}" style="display:none;">
        <input type="text" class="tip-input report-hours-input" id="report-hours-${loc.id}" maxlength="80" placeholder="Correct hours (optional), e.g. Mon–Fri 6 AM–10 PM" aria-label="Correct hours, optional" style="display:none;" />
        <input type="text" class="tip-input" id="report-input-${loc.id}" maxlength="80" placeholder="Briefly describe the problem" aria-label="Describe the problem" />
        <button class="btn btn-amber tip-submit" id="report-submit-${loc.id}">Send</button>
      </div>
      <div class="save-note" id="report-note-${loc.id}"></div>
    </div>
    ${isLoggedIn() ? `<div class="rating-col single-rating" id="rating-section-${loc.id}">
      ${ratingSectionInnerHtml(loc, agg, myVote)}
    </div>
    ${communityBlockHtml(loc)}
    ${tipsSectionHtml(loc, true)}
    ${amenityEditorHtml(loc.id, myVote)}
    ${osmFeatureBlockHtml(loc)}` : `${anonRateHtml(loc, agg, myVote)}
    ${communityBlockHtml(loc)}
    ${osmFeatureBlockHtml(loc)}
    ${tipsSectionHtml(loc, false)}
    <div class="popup-signin-hint">${ico('lock')} Sign in to report wrong hours or other problems, add tips, or hide spots you don't want to see.</div>`}
  </div>`;
}

/* Reference into the sprite in index.html. Every icon in one place, so a shape can be redrawn
 * once and every use follows. */
/* Build-consistency check.
 *
 * app.js, index.html and the stylesheets have to be uploaded together, and when they are not the
 * result is silent: the icon helper emits <use href="#i-compass"> against a sprite that is not in
 * an older index.html, so every icon renders as empty space with no console error and no layout
 * break. A popup looks subtly wrong rather than obviously broken, and the only visible symptom is
 * a version stamp nobody thinks to check.
 *
 * BUILD is bumped alongside the stamp in index.html. If they disagree, or the sprite is missing,
 * say so where it will actually be seen instead of leaving it to be discovered by eye. */
const BUILD = 'v2.99.0';
(function checkBuild(){
  try{
    const stamped = document.querySelector('.d-version')?.dataset.version || '(none)';
    const sprite = !!document.querySelector('#i-compass');
    if(stamped === BUILD && sprite) return;
    const why = [];
    if(stamped !== BUILD) why.push(`index.html is ${stamped}, app.js is ${BUILD}`);
    if(!sprite) why.push('the icon sprite is missing from index.html, so icons will render blank');
    console.error('[BathroomReport] Files are out of step — ' + why.join('; ') +
      '. Upload index.html, app.js, styles.css, shell.css and sw.js together.');
    // Visible to an admin on the page itself, not only in a console nobody has open on a phone.
    window.addEventListener('DOMContentLoaded', () => {
      const bar = document.createElement('div');
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#c62828;' +
        'color:#fff;font:600 12px/1.4 system-ui,sans-serif;padding:8px 12px;text-align:center;' +
        'padding-bottom:calc(8px + env(safe-area-inset-bottom));';
      bar.textContent = 'Build mismatch: ' + why.join('; ') + '. Tap to dismiss.';
      bar.addEventListener('click', () => bar.remove());
      document.body.appendChild(bar);
    });
  }catch(e){ /* a diagnostic must never be the thing that breaks the page */ }
})();

function ico(name, cls){
  return `<svg class="ico${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}
// A section heading. Structure carried by type, not by a picture.
function plate(label){
  return `<div class="plate"><span>${label}</span><i></i></div>`;
}

/* The community hours-report flow, shared by BOTH popups.
 *
 * It lived inline in the pit-stop popup only, which meant routing public restrooms to the
 * restroom popup would have removed the one crowdsourcing flow they need most — a park
 * restroom's hours are exactly the blank this exists to fill, and the screenshot that
 * prompted this work showed it doing that job at a NY public restroom. Offered only where
 * hours are unknown; correcting wrong hours stays in Report-a-problem. */
function hoursReportBlockHtml(loc, hoursText, hideToggle){
  if(hoursText || !isLoggedIn()) return '';
  return `
    <button type="button" class="btn btn-secondary hours-report-toggle" id="hours-report-toggle-${loc.id}" style="margin:6px 0;width:100%;${hideToggle ? 'display:none;' : ''}">${ico('clock')} Report hours</button>
    <div class="hours-report-section" id="hours-report-section-${loc.id}" style="display:none;background:#141619;border:1px solid #2a2e35;border-radius:10px;padding:10px;margin-bottom:6px;">
      <div style="font-weight:600;font-size:14px;margin-bottom:8px;color:#f6f8fa;">${isMapAdmin() ? "You're an admin — the hours you set are applied to the map right away." : "What hours is this store open? Two travelers agreeing makes it official."}</div>
      <div id="hours-mode-${loc.id}">
        <button type="button" data-mode="24" style="display:block;width:100%;text-align:left;padding:10px 12px;margin:4px 0;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:8px;font-size:14px;cursor:pointer;">${ico('clock')} Open 24 hours</button>
        <button type="button" data-mode="same" style="display:block;width:100%;text-align:left;padding:10px 12px;margin:4px 0;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:8px;font-size:14px;cursor:pointer;">${ico('clock')} Same hours every day</button>
        <button type="button" data-mode="sunday" style="display:block;width:100%;text-align:left;padding:10px 12px;margin:4px 0;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:8px;font-size:14px;cursor:pointer;">${ico('calendar')} Sunday is different</button>
      </div>
      <div id="hours-same-${loc.id}" style="display:none;margin-top:8px;align-items:center;gap:10px;color:#f6f8fa;font-size:13px;">
        <label>Open <select id="hr-open-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select></label>
        <label>Close <select id="hr-close-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select></label>
      </div>
      <div id="hours-sunday-${loc.id}" style="display:none;margin-top:8px;color:#f6f8fa;font-size:13px;">
        <div style="display:flex;align-items:center;gap:6px;margin:4px 0;"><span style="width:60px;">Mon–Sat</span><select id="hr-ms-o-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select> – <select id="hr-ms-c-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select></div>
        <div style="display:flex;align-items:center;gap:6px;margin:4px 0;"><span style="width:60px;">Sunday</span><select id="hr-su-o-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select> – <select id="hr-su-c-${loc.id}" style="font-size:16px;background:#1b1e23;color:#f6f8fa;border:1px solid #2a2e35;border-radius:6px;padding:4px 6px;">${halfHourOptions()}</select></div>
      </div>
      <button type="button" class="btn btn-amber hours-submit" id="hours-submit-${loc.id}" style="display:none;margin-top:8px;">Send hours</button>
      <div class="save-note" id="hours-note-${loc.id}" style="margin-top:6px;"></div>
    </div>`;
}

/* ---- "Still right?" — keeping known hours fresh ----
 *
 * Hours are the fact that goes stale fastest, and nothing in the location files says when they
 * were last checked. So the person best placed to check — someone the app saw at this place in
 * the last three hours (a stop, see "Rate it later") — is asked once: are these hours still right?
 *
 *   Yes → sent as an hours report of exactly what is listed. That is the existing hourReports
 *         pipeline: two travelers agreeing makes hours verified, so confirmations count toward
 *         the same thing corrections do, and a later bake has nothing to change.
 *   No  → the hours form opens right there to enter what they actually are.
 *
 * Asked at most once per place every 120 days per person, never if they already reported hours
 * there, and only for hours the report format can express (per-day hours with a closed day,
 * for instance, are skipped rather than confirmed wrongly). */
const STILL_RIGHT_WINDOW_MS = 3 * 3600 * 1000;
const STILL_RIGHT_EVERY_MS = 120 * 864e5;
function hoursConfirmValue(loc){
  if(hasPerDayHours(loc)){
    const out = {};
    for(const d of HRS_DAY_KEYS){
      const v = loc.hours[d];
      if(v == null) continue;
      const c = canonHrsOne(String(v));
      if(!c) return null;
      out[d] = c;
    }
    return Object.keys(out).length ? { value: out, kind: 'perday' } : null;
  }
  const c = loc.hrs ? canonHrsOne(String(loc.hrs)) : null;
  return c ? { value: c, kind: 'single' } : null;
}
function stillRightAsked(id){
  try{ const m = JSON.parse(localStorage.getItem('brHoursAsked') || '{}'); return (Date.now() - (m[id] || 0)) < STILL_RIGHT_EVERY_MS; }
  catch(e){ return false; }
}
function markStillRightAsked(id){
  try{
    const m = JSON.parse(localStorage.getItem('brHoursAsked') || '{}');
    const now = Date.now();
    for(const k of Object.keys(m)) if(now - m[k] > STILL_RIGHT_EVERY_MS) delete m[k];
    m[id] = now; localStorage.setItem('brHoursAsked', JSON.stringify(m));
  }catch(e){}
}
function hoursAlreadyReported(id){
  try{ return new Set(JSON.parse(localStorage.getItem('br_hours_reported') || '[]')).has(id); }catch(e){ return false; }
}
/* "You were just here" — one question on the place's own card, only when the app saw the person
 * at this place in the last 3 hours (a recorded stop) and they're signed in. This replaces the
 * "Did you get in?" pop-up that appeared on coming back to the app (removed Dec 17). How they got
 * in comes first; the hours question waits until that's answered or dismissed. */
function justHereHtml(loc, hoursText){
  return gotInHtml(loc) || stillRightHtml(loc, hoursText);
}
function gotInHtml(loc){
  if(!isLoggedIn()) return '';
  const id = String(loc.id);
  if(!recentStopFor(id, VISIT_CHECK_MAX_MS) || visitCheckAskedToday(id)) return '';
  const mine = myVoteCache[id] && myVoteCache[id].amenities && myVoteCache[id].amenities.access;
  if(mine && mine !== 'unknown') return '';
  return `<div class="still-right got-in" data-gi-loc="${escapeHtml(id)}">
      <div class="sr-q">${ico('door')} You were just here &mdash; how did you get in?</div>
      <div class="gi-grid">
        <button type="button" data-gi="open">Walked right in</button>
        <button type="button" data-gi="customers">Bought something first</button>
        <button type="button" data-gi="key">Needed a key</button>
        <button type="button" data-gi="code">Door code</button>
        <button type="button" data-gi="closed">It was closed</button>
        <button type="button" data-gi="ooo">Out of order</button>
      </div>
      <button type="button" class="gi-skip" data-gi="skip">I didn&rsquo;t go</button>
      <div class="sr-note" aria-live="polite"></div>
    </div>`;
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest && e.target.closest('.got-in [data-gi]');
  if(!btn) return;
  const box = btn.closest('.got-in');
  const loc = locationsById[box.dataset.giLoc];
  const note = box.querySelector('.sr-note');
  if(!loc) return;
  const what = btn.dataset.gi;
  markVisitCheckAsked(loc.id);                     // answered or dismissed: not asked again today
  if(what === 'skip'){ track('got_in', { action:'skip' }); box.remove(); return; }
  const btns = [...box.querySelectorAll('button[data-gi]')];
  btns.forEach(b => b.disabled = true);
  note.classList.remove('err'); note.textContent = nearbyWaitNote();
  const v = await verifyNearby(loc, { allowAdmin: true, recentStopMs: VISIT_CHECK_MAX_MS });
  if(!v.ok){
    note.classList.add('err');
    note.textContent = "Couldn't confirm you were here, so this wasn't saved.";
    btns.forEach(b => b.disabled = false);
    track('got_in', { action: what, outcome:'too_far' });
    return;
  }
  let ok = true;
  try{
    if(['open','customers','key','code'].includes(what)) ok = await recordAccessAnswer(loc, what);
    else if(what === 'ooo'){ await reportOutOfOrder(loc); try{ await loadOoo(loc.id); }catch(_){} }
    else if(what === 'closed'){ const r = await logReport(loc, 'Wrong hours'); ok = r === true || r === 'duplicate'; }
  }catch(err){ ok = false; }
  track('got_in', { action: what, outcome: ok ? 'saved' : 'failed' });
  if(!ok){ note.classList.add('err'); note.textContent = 'Could not save — try again.'; btns.forEach(b => b.disabled = false); return; }
  box.querySelector('.gi-grid')?.remove(); box.querySelector('.gi-skip')?.remove();
  note.textContent = what === 'open' ? 'Thanks — marked as walk right in.'
    : what === 'ooo' ? 'Thanks — others will be warned.'
    : what === 'closed' ? 'Thanks — the hours will get a second look.'
    : 'Thanks — saved.';
});
function stillRightHtml(loc, hoursText){
  if(!isLoggedIn()) return '';
  const id = String(loc.id);
  /* Unknown hours: the same moment (signed in, here in the last three hours) asks the one
   * question most of these stores answer — is it open 24 hours? Yes is a normal hours report of
   * "24" (two travelers agreeing makes it official); No opens the hours form that is already on
   * the card; Not sure just stops asking for 120 days. */
  if(!hoursText){
    if(!recentStopFor(id, STILL_RIGHT_WINDOW_MS) || stillRightAsked(id) || hoursAlreadyReported(id)) return '';
    return `<div class="still-right" id="still-right-${loc.id}" data-sr-loc="${escapeHtml(id)}" data-sr-kind="24">
      <div class="sr-q">${ico('clock')} You were just here &mdash; is it open 24 hours?</div>
      <div class="sr-btns"><button type="button" data-sr="yes">Yes, 24 hours</button><button type="button" data-sr="no">No</button><button type="button" data-sr="unsure">Not sure</button></div>
      <div class="sr-note" aria-live="polite"></div>
    </div>`;
  }
  if(!recentStopFor(id, STILL_RIGHT_WINDOW_MS) || stillRightAsked(id) || hoursAlreadyReported(id) || !hoursConfirmValue(loc)) return '';
  return `<div class="still-right" id="still-right-${loc.id}" data-sr-loc="${escapeHtml(id)}">
      <div class="sr-q">${ico('clock')} You were just here &mdash; are these hours still right?</div>
      <div class="sr-btns"><button type="button" data-sr="yes">Yes</button><button type="button" data-sr="no">No, they changed</button></div>
      <div class="sr-note" aria-live="polite"></div>
    </div>` + hoursReportBlockHtml(loc, '', true);
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest && e.target.closest('.still-right [data-sr]');
  if(!btn) return;
  const box = btn.closest('.still-right');
  const id = box.dataset.srLoc;
  const loc = locationsById[id];
  const note = box.querySelector('.sr-note');
  if(!loc) return;
  const is24Ask = box.dataset.srKind === '24';
  if(btn.dataset.sr === 'unsure'){
    markStillRightAsked(id);
    track('hours_24_ask', { answer:'unsure' });
    box.hidden = true;
    return;
  }
  if(btn.dataset.sr === 'no'){
    markStillRightAsked(id);
    track(is24Ask ? 'hours_24_ask' : 'hours_still_right', { answer:'no' });
    box.querySelector('.sr-btns').hidden = true;
    box.querySelector('.sr-q').textContent = is24Ask ? 'What are its hours?' : 'What are the hours now?';
    const section = document.getElementById('hours-report-section-' + loc.id);
    if(section) section.style.display = 'block';
    return;
  }
  box.querySelectorAll('button').forEach(b => { b.disabled = true; });
  note.classList.remove('err'); note.textContent = 'Saving…';
  const v = await verifyNearby(loc, { recentStopMs: STILL_RIGHT_WINDOW_MS });
  const c = is24Ask ? { value: '24', kind: 'single' } : hoursConfirmValue(loc);
  const ok = v.ok && c ? await saveHoursReport(loc.id, c.value, c.kind) : false;
  if(ok){
    markStillRightAsked(id);
    track(is24Ask ? 'hours_24_ask' : 'hours_still_right', { answer:'yes' });
    box.querySelector('.sr-btns').hidden = true;
    note.textContent = is24Ask ? '✓ Thanks — one more traveler agreeing makes it official.' : '✓ Thanks — counted toward confirming these hours.';
  } else {
    box.querySelectorAll('button').forEach(b => { b.disabled = false; });
    note.classList.add('err');
    note.textContent = v.ok ? "Couldn't save — check your connection and try again." : "You're not near it any more, so this can't be counted.";
  }
});

function popupHtml(loc, agg, myVote){
  /* The "metro" popup is really the RESTROOM popup: leads with access, shows hours as text,
   * omits the store sections. It is the right popup for every public restroom, not only the two
   * metro sets — before this test widened, a park restroom in Albany or Denver rendered the
   * pit-stop popup, complete with store-feature framing built for gas stations. */
  if(chainFor(loc).group === 'metro' || isPublicRestroomChain(loc.chain)) return metroPopupHtml(loc, agg, myVote);
  const shareUrl = escapeHtml(mapLinkFor(loc));
  const hoursText = formatHrsDisplay(loc);
  const openStatus = isLocationOpenNow(loc);
  // "Today" only where the week actually varies — on a single all-week window it's noise.
  const hoursPrefix = (hasPerDayHours(loc) && hoursText !== 'Open 24 hours') ? 'Today ' : '';
  /* Open status leads.
   *
   * It was a small coloured word trailing the hours, at the same weight as the address and the
   * last-rated note. It is the single most important fact on the card — somebody standing outside
   * at 11pm needs it before anything else — so it gets its own line and the loudest type in the
   * block. Three channels carry it (dot, colour, word), so it survives greyscale and colour
   * blindness alike.
   *
   * Unknown stays visibly unknown, and is never rendered as closed. */
  let hoursLine = '';
  if(hoursText){
    const cls = openStatus === true ? 'status-open' : openStatus === false ? 'status-shut' : 'status-maybe';
    const word = openWord(loc, openStatus);
    hoursLine = `<div class="status-line ${cls}">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="status-word">${word}</span>
      <span class="status-hours">${hoursPrefix}${hoursText}${hoursAssumed(loc) ? ' ' + UNCONFIRMED_HOURS_HTML : hoursSourceHtml(loc)}</span>
    </div>${likelyOpenOnly(loc, openStatus) && !verifiedAccess(loc) ? `<div class="status-sub">${ACCESS_UNVERIFIED_HTML}</div>` : ''}${verifiedAccessHtml(loc)}`;
  } else {
    hoursLine = `<div class="status-line status-maybe">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="status-word">Hours unknown</span>
      ${usualHoursHint(loc) ? `<span class="status-hours">${escapeHtml(usualHoursHint(loc).replace(/^m/, 'M'))}</span>` : ''}
      ${isLoggedIn() ? '<span class="status-hours">Know them? Report hours below.</span>' : ''}
    </div>`;
  }
  const recency = ratedAgo(agg.lastRatedAt || agg.lastUpdated);
  const recencyLine = (recency ? `<div class="hours-line">${ico('pencil')} Last rated ${recency}${ratedByHtml(agg)}</div>` : '') + latelyLineHtml(agg);
  hoursLine += seasonalNoteHtml(loc) + holidayNoteHtml() + oooTopHtml(loc);
  if(restroomDoubted(loc) && !(loc.conf && loc.conf.hasRestroom)
     && !isConfirmedYes((amenityCache[loc.id]||{}).hasRestroom)){
    hoursLine += `<div class="hours-line restroom-doubt">${ico('help')} Not listed as having a public restroom — can you confirm?</div>`;
  }
  const chain = chainFor(loc);
  // Report hours is offered ONLY where hours are unknown — it fills blanks. Correcting wrong
  // hours stays in the Report-a-problem flow ("Wrong hours").
  const hoursReportHtml = hoursReportBlockHtml(loc, hoursText);
  return `<div class="popup-inner" data-locid="${loc.id}">
    <div class="popup-head-row">
      <div class="chain-badge" style="background:${chain.color};color:${chain.textColor};">${chain.name}</div>
      <span class="store-icons" id="store-icons-${loc.id}">${storeFeatureIconsHtml(loc, storeFeatureCache[loc.id])}</span>
    </div>
    ${stripHtml(loc, agg, { popup: true })}
    <div class="addr addr-title">${escapeHtml(loc.addr)}${loc.num ? ' &middot; Shop #' + escapeHtml(loc.num) : ''}</div>
    ${partnerCardHtml(loc)}
    ${noStoreNoteHtml(loc)}
    ${accessBadge(loc)}
    ${hoursLine}
    <div id="accessible-badge-${loc.id}">${accessibleBadgeHtml(loc.id)}${factsUnknownHtml(loc.id)}</div>
    ${bathroomFactsHtml(loc)}
    ${recencyLine}
    ${hoursReportHtml}
    ${justHereHtml(loc, hoursText)}
    ${isMapAdmin() ? adminAmenityPanelHtml(loc) : ''}
    <div class="popup-actions">
      <button class="btn btn-primary directions-btn" id="directions-btn-${loc.id}" data-lat="${loc.lat}" data-lng="${loc.lng}">${ico('compass','ico-lg')} Directions</button>
    </div>
    <!-- Directions is what most people opened this card for, so it stands alone. Share and Report
         sat beside it at equal weight, turning one obvious choice and two occasional ones into
         three co-equal ones. -->
    <div class="popup-subactions">
      <button class="share-btn" data-shareurl="${shareUrl}" data-sharename="${loc.n.replace(/"/g,'&quot;')}">${ico('link')} Share</button>
      ${saveSpotButtonHtml(loc)}
      ${reportButtonHtml(loc)}
      ${hideSpotButtonHtml(loc)}
    </div>
    ${claimLinkHtml(loc)}
    <div class="report-section" id="report-section-${loc.id}" style="display:none;">
      <div class="report-heading">Report a problem with this listing</div>
      <div class="report-cats" id="report-cats-${loc.id}">
        <button type="button" class="report-cat-btn" data-reason="Permanently closed">${ico('ban')} Permanently closed</button>
        <button type="button" class="report-cat-btn" data-reason="Wrong address / location">${ico('pin')} Wrong address</button>
        <button type="button" class="report-cat-btn" data-reason="Wrong hours">${ico('clock')} Wrong hours</button>
        <button type="button" class="report-cat-btn" data-reason="Not a real location">${ico('help')} Not a real location</button>
        <button type="button" class="report-cat-btn" data-reason="__other__">${ico('pencil')} Other</button>
      </div>
      <!-- Picking a category only selects it; Send files it (Dec 2026 — a stray tap used to send). -->
      <div class="report-other-row report-detail" id="report-other-row-${loc.id}" style="display:none;">
        <input type="text" class="tip-input report-hours-input" id="report-hours-${loc.id}" maxlength="80" placeholder="Correct hours (optional), e.g. Mon–Fri 6 AM–10 PM" aria-label="Correct hours, optional" style="display:none;" />
        <input type="text" class="tip-input" id="report-input-${loc.id}" maxlength="80" placeholder="Briefly describe the problem" aria-label="Describe the problem" />
        <button class="btn btn-amber tip-submit" id="report-submit-${loc.id}">Send</button>
      </div>
      <div class="save-note" id="report-note-${loc.id}"></div>
    </div>
    ${isLoggedIn() ? `<div class="rating-col single-rating" id="rating-section-${loc.id}">
      ${ratingSectionInnerHtml(loc, agg, myVote)}
    </div>
    ${communityBlockHtml(loc)}
    ${tipsSectionHtml(loc, true)}
    ${amenityEditorHtml(loc.id, myVote)}
    ${osmFeatureBlockHtml(loc)}
` : `${anonRateHtml(loc, agg, myVote)}
    ${communityBlockHtml(loc)}
    ${osmFeatureBlockHtml(loc)}
    ${tipsSectionHtml(loc, false)}
    <div class="popup-signin-hint">${ico('lock')} Sign in to report wrong hours or other problems, add tips, or hide spots you don't want to see.</div>`}
  </div>`;
}

/* A card's buttons, connected the moment its HTML is on the page.
 *
 * Dec 2026: they were connected only after the community read came back, so on weak signal a tap on
 * Directions or a star did nothing for as long as that took. And when a person's own ratings landed
 * while a card was open, the redraw reconnected the stars alone: Directions, Share and Report stayed
 * dead until the card was reopened. Every setPopupContent on an open card must be followed by
 * wireCard(); it runs once per drawn card, so calling it twice is harmless. */
function runCardStep(fn, loc){
  // Each runs independently: a thrown error in one must not stop the rest.
  try{
    const r = fn(loc);
    if(r && r.catch) r.catch(e => console.error(`${fn.name} failed for ${loc.id}:`, e));
  }catch(e){ console.error(`${fn.name} failed for ${loc.id}:`, e); }
}
function wireCard(loc){
  const el = document.querySelector(`.popup-inner[data-locid="${loc.id}"]`);
  if(!el || el.dataset.wired) return;
  el.dataset.wired = '1';
  [attachStarHandlers, attachAnonRateHandlers, attachDirectionsHandler, attachShareHandler,
   attachReportHandler, attachHoursReportHandler, attachAdminAmenityHandlers].forEach(fn => runCardStep(fn, loc));
}
// The parts that read from Firestore (tips, amenities, out-of-order) and fill themselves in.
function loadCardParts(loc){
  [attachTipHandlers, attachAmenityHandlers, attachStoreFeatureHandlers, attachOooHandlers].forEach(fn => runCardStep(fn, loc));
}

const markers = {};
// Keep a separate list of every marker. The ID-keyed `markers` object is useful for lookups,
// but it can only retain one marker per ID. Filtering the complete list guarantees that
// every pin is removed when its chain is disabled, even if bad imported data ever contains
// a duplicate ID.
const allLocationMarkers = [];
const myVoteCache = {};
const loadedIds = new Set();

function addMarker(loc){
  // Start every pin with placeholder (unrated-looking) data — colors/rings fill in as real data arrives
  ratingsCache[loc.id] = ratingsCache[loc.id] || pendingAgg();
  myVoteCache[loc.id] = myVoteCache[loc.id] || emptyVote();
  const marker = L.marker([loc.lat, loc.lng], {icon: makeIcon(loc.id)});
  marker.locId = loc.id; // used by the cluster icon function to compute the cluster's average rating
  marker.chainKey = loc.chain || DEFAULT_CHAIN_KEY;
  marker.locationData = loc;
  marker._brPinState = pinOpenState(loc); // makeIcon ran before markers[id] existed
  allLocationMarkers.push(marker);
  // Not added to the map here on purpose: applyFilters() is the single authority on which
  // pins are on the map. It renders only markers within the current viewport (plus the
  // chain and open-now filters), so the ~3,000 off-screen pins stay out of the DOM. This
  // is the main win for load speed and map responsiveness as the dataset grows nationally.
  // Lazy content: Leaflet accepts a function evaluated on open. Building the full popup HTML
  // for all 5,500+ locations at startup cost real CPU and ~megabytes of strings; now each
  // popup renders only when its pin is actually tapped (popupopen refreshes it again anyway).
  marker.bindPopup(() => popupHtml(loc, ratingsCache[loc.id], myVoteCache[loc.id]), {
    maxWidth: Math.min(280, window.innerWidth - 40),
    maxHeight: window.innerHeight * 0.6,
    autoPan: false,
    keepInView: false
  });
  marker.on('popupopen', async () => {
    // Keep the selected pin centered horizontally and near the bottom of the
    // visible map. The popup then grows upward with maximum available room.
    requestAnimationFrame(() => positionSelectedMarker(marker, false));
    delete _anonNote[loc.id];   // a fresh open starts clean
    wireCard(loc);

    // On-demand: load just THIS location's aggregate (replaces the old bulk read of every
    // aggregate). One getDoc per opened popup, then refresh the popup content once.
    try{
      // Shared fetch: ratings + amenity tallies + store-feature tallies all come from this one
      // aggregate-doc read (fetchCommunityDoc also fills amenityCache/storeFeatureCache).
      const [data] = await Promise.all([ fetchCommunityDoc(loc.id), loadAmenityOverride(loc) ]);
      let fresh = data;
      /* One retry on a failed read, not on an empty one: an empty aggregate is a real answer. */
      if(communityFetchFailed.has(loc.id)){
        await new Promise(r => setTimeout(r, 1500));
        if(marker.isPopupOpen()) fresh = await fetchCommunityDoc(loc.id);
      }
      if(fresh && Object.keys(fresh).length){
        ratingsCache[loc.id] = { ...emptyAgg(), ...fresh };
        if(marker.isPopupOpen()){ marker.setPopupContent(popupHtml(loc, ratingsCache[loc.id], myVoteCache[loc.id])); wireCard(loc); requestAnimationFrame(() => positionSelectedMarker(marker, false)); }
      }
    }catch(e){ /* non-fatal — popup shows the placeholder rating until next open */ }
    // Read finished with nothing to show (no aggregate yet, or the read failed): from here on
    // it really is "nothing reported", so stop saying "Loading".
    if(ratingsCache[loc.id] && ratingsCache[loc.id]._pending){
      ratingsCache[loc.id] = emptyAgg();
      if(marker.isPopupOpen()){ marker.setPopupContent(popupHtml(loc, ratingsCache[loc.id], myVoteCache[loc.id])); wireCard(loc); }
    }

    wireCard(loc);
    loadCardParts(loc);
  });
  markers[loc.id] = marker;
}

// Directions — remembers the user's preferred nav app after they pick once.
// "On foot" requests walking directions where the nav app's URL supports it:
// Apple (dirflg=w) and Google (travelmode=walking). Waze is driving-only — no walking
// mode exists in its URL scheme, so foot mode there still opens a drive route.
function buildNavUrl(app, lat, lng){
  const walking = travelMode === 'foot';
  if(app === 'waze') return `https://www.waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  if(app === 'apple') return `https://maps.apple.com/?daddr=${lat},${lng}${walking ? '&dirflg=w' : ''}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}${walking ? '&travelmode=walking' : ''}`;
}

/* Open directions straight in the maps app.
 *
 * window.open(https://maps.apple.com/…) from the installed app (iOS home-screen PWA) opens an
 * in-app browser sheet, which then hands off to Maps — and the blank white sheet is still sitting
 * there when you come back. Each maps app has its own link that opens the app itself with no
 * browser step: maps:// (Apple Maps, always present on iOS), comgooglemaps:// and waze:// on iOS,
 * google.navigation: on Android. Those are used on phones; if one isn't installed (the page never
 * goes to the background), the ordinary web link opens after a moment as before. Desktop keeps the
 * web link in a new tab. */
function openNav(app, lat, lng, locId){
  if(locId) noteVisitCheck(locId);
  window.__navOpenedAt = Date.now();   // the install suggestion waits for them to come back
  const walking = travelMode === 'foot';
  const web = buildNavUrl(app, lat, lng);
  const ua = navigator.userAgent || '';
  const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const android = /Android/i.test(ua);
  let scheme = null, sure = false;
  if(iOS){
    if(app === 'apple'){ scheme = `maps://?daddr=${lat},${lng}${walking ? '&dirflg=w' : ''}`; sure = true; }
    else if(app === 'google') scheme = `comgooglemaps://?daddr=${lat},${lng}&directionsmode=${walking ? 'walking' : 'driving'}`;
    else if(app === 'waze') scheme = `waze://?ll=${lat},${lng}&navigate=yes`;
  } else if(android){
    if(app === 'google') scheme = `google.navigation:q=${lat},${lng}${walking ? '&mode=w' : ''}`;
    else if(app === 'waze') scheme = `waze://?ll=${lat},${lng}&navigate=yes`;
  }
  // Counted on both paths: the web-link path (desktop, iPhone Waze/Google not chosen, etc.) used
  // to go uncounted, which undercounts directions per printed card.
  /* Sent as a beacon: switching to the maps app suspends this page at once, and GA's normal
   * queued send never left (0 directions_open in GA4 to Dec 17 against 168 Bathroom Now taps).
   * A beacon is handed to the browser to deliver even as the page goes to the background. */
  const navTrack = (via) => { try{ track('directions_open', { app, via, transport_type:'beacon' }); }catch(e){} };
  if(!scheme){ navTrack('web'); window.open(web, '_blank', 'noopener'); return; }
  navTrack('app');
  // A short pause before handing over to the maps app gives the beacon time to queue.
  if(sure){ setTimeout(() => { location.href = scheme; }, 150); return; }
  // Fall back to the web link only if the app didn't take over the screen.
  let left = false;
  const onHide = () => { if(document.visibilityState === 'hidden') left = true; };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
  setTimeout(() => { location.href = scheme; }, 150);
  setTimeout(() => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onHide);
    if(!left && document.visibilityState === 'visible') window.open(web, '_blank', 'noopener');
  }, 1400);
}

// Best default when the user hasn't explicitly chosen: Apple Maps on Apple hardware
// (iPhone/iPad/Mac — iPadOS 13+ reports as "Macintosh", so also check touch points),
// Google Maps everywhere else. Lets logged-out users get the right app with zero setup.
function deviceDefaultNavApp(){
  const ua = navigator.userAgent || '';
  const isApple = /iPhone|iPad|iPod/.test(ua)
    || /Macintosh/.test(ua)
    || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  return isApple ? 'apple' : 'google';
}
// The nav app to actually open: an explicit saved preference wins; otherwise the device default.
function resolveNavApp(){
  return localStorage.getItem('preferredNavApp') || deviceDefaultNavApp();
}

function attachDirectionsHandler(loc){
  const btnOrig = document.getElementById('directions-btn-' + loc.id);
  if(!btnOrig) return;

  const btn = btnOrig.cloneNode(true);
  btnOrig.parentNode.replaceChild(btn, btnOrig);

  btn.addEventListener('click', () => {
    // Opens with the user's saved maps-app preference (set in the drawer), else the device
    // default (Apple on Apple hardware, Google elsewhere). The per-popup gear picker was removed.
    openNav(resolveNavApp(), btn.dataset.lat, btn.dataset.lng, loc.id);
  });
}

/* ---- Share your rating ----
 *
 * After an overall rating saves, a notice at the bottom offers "Share": a portrait image
 * (1080×1350 — fits a text, a story or a feed) of the place, your stars and the app's address.
 *
 * The image is drawn the moment the rating saves, not when the button is tapped: iOS only
 * opens the share sheet straight from a tap, and drawing first would use that moment up. */
let _ratingCard = null;   // { locId, file }
const CARD_INK = '#04211F', CARD_TEAL = '#2EA1AA', CARD_DEEP = '#0C4E59', CARD_CREAM = '#F6F8FA', CARD_GOLD = '#F5B301';
function cardFont(weight, px){
  return `${weight} ${px}px Overpass, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
}
function cardWrap(ctx, text, maxW, maxLines){
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for(const w of words){
    const t = cur ? cur + ' ' + w : w;
    if(ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
  }
  if(cur) lines.push(cur);
  if(lines.length > maxLines){
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while(last.length && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = last + '…';
    return kept;
  }
  return lines;
}
function cardStar(ctx, cx, cy, r, fill){
  ctx.beginPath();
  for(let i = 0; i < 10; i++){
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
}
async function buildRatingCard(loc, stars){
  const W = 1080, H = 1350;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  try{ if(document.fonts && document.fonts.ready) await document.fonts.ready; }catch(e){}
  // Background: deep teal with a lighter band, the travel-poster palette of the cards.
  ctx.fillStyle = CARD_DEEP; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = CARD_TEAL; ctx.fillRect(0, H - 260, W, 260);
  // The ticket.
  const x = 70, y = 190, w = W - 140, h = 820, r = 40;
  ctx.fillStyle = CARD_CREAM;
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
  // Logo + wordmark.
  try{
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'logo.png'; });
    ctx.drawImage(img, W / 2 - 55, 60, 110, 112);
  }catch(e){}
  ctx.textAlign = 'center';
  ctx.fillStyle = CARD_INK;
  ctx.font = cardFont(800, 40); ctx.fillText('I RATED', W / 2, y + 110);
  const ch = CHAIN_REGISTRY[loc.chain || ''];
  const chain = ch ? ch.name : '';
  const place = loc.addr || loc.n || '';
  ctx.font = cardFont(900, 76);
  const nameLines = cardWrap(ctx, chain || place || 'this bathroom', w - 100, 2);
  nameLines.forEach((ln, i) => ctx.fillText(ln, W / 2, y + 215 + i * 84));
  let yy = y + 215 + (nameLines.length - 1) * 84;
  if(chain && place && place !== chain){
    ctx.font = cardFont(600, 40); ctx.fillStyle = '#3d5a57';
    cardWrap(ctx, place, w - 120, 2).forEach((ln, i) => ctx.fillText(ln, W / 2, yy + 70 + i * 48));
    yy += 70 + 48;
  }
  // Stars.
  const sy = Math.max(yy + 150, y + 470), sr = 62, gap = 150;
  for(let i = 0; i < 5; i++) cardStar(ctx, W / 2 + (i - 2) * gap, sy, sr, i < stars ? CARD_GOLD : '#d5dcdb');
  ctx.fillStyle = CARD_INK; ctx.font = cardFont(800, 46);
  ctx.fillText(['', 'Rough.', 'Not great.', 'It did the job.', 'Pretty good!', 'Spotless!'][stars] || '', W / 2, sy + 130);
  // Footer.
  ctx.fillStyle = '#ffffff'; ctx.font = cardFont(900, 64);
  ctx.fillText('BATHROOM REPORT', W / 2, H - 150);
  ctx.font = cardFont(700, 40); ctx.fillStyle = CARD_INK;
  ctx.fillText('bathroomreport.app · find one near you', W / 2, H - 85);
  const blob = await new Promise(res => c.toBlob(res, 'image/png'));
  if(!blob) return null;
  return new File([blob], 'bathroom-report-rating.png', { type:'image/png' });
}
/* Offered in the bottom notice, not under the stars: the card moves on to the next question a
 * moment after a rating saves and redraws that area, which took a link placed there with it. */
async function offerRatingShare(loc, stars){
  _ratingCard = null;
  let file = null;
  try{ file = await buildRatingCard(loc, stars); }catch(e){ file = null; }
  if(!file) return;
  _ratingCard = { locId: String(loc.id), file, stars, name: loc.n || '' };
  showHideToast(`Rated ${stars}\u2605 \u2014 share it?`, shareRatingCard, 'Share');
}
async function shareRatingCard(){
  if(!_ratingCard) return;
  const card = _ratingCard;
  const url = `${mapLinkFor(locationsById[card.locId] || { id: card.locId })}&utm_source=share&utm_medium=rating_card`;
  const data = { files: [card.file], title: 'My Bathroom Report', text: `I gave this bathroom ${card.stars}★ on Bathroom Report. ${url}` };
  if(navigator.canShare && navigator.canShare({ files: data.files })){
    try{ await navigator.share(data); track('share', { method:'rating_card', chain: card.name, loc_id: card.locId }); }
    catch(err){ /* backed out of the sheet */ }
    return;
  }
  // No file sharing (most desktops): save the image instead.
  const a = document.createElement('a');
  a.href = URL.createObjectURL(card.file); a.download = card.file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  track('share', { method:'rating_card_download', chain: card.name, loc_id: card.locId });
}

/* ---------- Share: send the place's guide page, not the bare map link ----------
 * A ?loc= link previews in Messages/WhatsApp as the generic site card. The place's /guide/ page
 * carries its own og: title and description ("Stewart's Shops Bathroom — Harrisville, NY",
 * rating, amenities), so that is what gets shared when the place has one. The page's
 * "Open in Bathroom Report" button takes the friend to the pin.
 *
 * The page path can't be computed here (slug collisions are resolved over the whole dataset),
 * so generate-static-pages.js publishes guide/share/NN.json: id -> path, in 64 shards. The shard
 * is fetched when the popup opens, so it's already in hand when Share is tapped — iOS cancels a
 * share sheet opened after an await on the network. No page (public restrooms, new places) or
 * shard not loaded yet: the map link, exactly as before.
 *
 * Every shared link carries utm_source=share, so shares show up as their own source in GA4
 * instead of being folded into "(direct)". */
const GUIDE_SHARE_SHARDS = 64;
const _guideShareShards = {};   // shard number -> { map } once loaded, or a pending Promise
// KEEP IN STEP WITH shareShard() IN generate-static-pages.js.
function guideShareShard(id){
  let h = 0;
  for(const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % GUIDE_SHARE_SHARDS;
}
function prefetchGuideShare(id){
  const n = guideShareShard(id);
  if(_guideShareShards[n]) return;
  _guideShareShards[n] = fetch(`guide/share/${String(n).padStart(2, '0')}.json`)
    .then(r => r.ok ? r.json() : {})
    .catch(() => ({}))
    .then(map => { _guideShareShards[n] = { map }; });
}
function guidePathFor(id){
  const entry = _guideShareShards[guideShareShard(id)];
  return entry && entry.map ? entry.map[id] || null : null;
}
function shareLinkFor(loc){
  const path = guidePathFor(loc.id);
  const tag = 'utm_source=share&utm_medium=app_share';
  return path
    ? { url: `${location.origin}/guide/${path}/?${tag}`, kind: 'guide' }
    : { url: `${mapLinkFor(loc)}&${tag}`, kind: 'map' };
}
// One line a person would actually send: what it is, where, and the one fact that matters.
function shareTextFor(loc){
  // The chain's name, not loc.n — for most stores loc.n is the branch ("Albany Shaker Rd").
  const chain = CHAIN_REGISTRY[loc.chain] && CHAIN_REGISTRY[loc.chain].name;
  const name = chain || loc.n || 'a public restroom';
  const street = loc.addr ? String(loc.addr).split(',')[0] : (loc.n && loc.n !== name ? loc.n : '');
  const where = street ? `, ${street}` : '';
  const agg = ratingsCache[loc.id];
  const rated = agg && agg.bathroomCount > 0 ? ` — bathroom rated ${(agg.bathroomSum / agg.bathroomCount).toFixed(1)}/5` : '';
  return `Bathroom at ${name}${where}${rated}`;
}

function attachShareHandler(loc){
  const btn = document.querySelector(`.popup-inner[data-locid="${loc.id}"] .share-btn`);
  if(!btn) return;
  prefetchGuideShare(loc.id);
  const newBtn = btn.cloneNode(true); // avoid stacking duplicate listeners across reopens
  btn.parentNode.replaceChild(newBtn, btn);
  newBtn.addEventListener('click', async () => {
    const name = newBtn.dataset.sharename;
    const { url, kind } = shareLinkFor(loc);
    if(navigator.share){
      try{
        await navigator.share({ title: 'Bathroom Report', text: shareTextFor(loc), url });
        /* Only after the sheet resolves. A rejected promise means they backed out, and counting
         * that as a share would make the number meaningless. iOS does not tell us which app they
         * picked, so `method` is as granular as this can get. */
        track('share', { method: 'native', chain: name, loc_id: loc.id, link: kind });
      }catch(e){ /* user cancelled the share sheet — no action needed */ }
    } else if(navigator.clipboard){
      try{
        await navigator.clipboard.writeText(url);
        track('share', { method: 'clipboard', chain: name, loc_id: loc.id, link: kind });
        /* innerHTML, not textContent: the button now holds an <svg> and a label, and assigning
         * textContent would delete both and leave a bare glyph where the control had been. */
        const restore = newBtn.innerHTML;
        newBtn.innerHTML = `${ico('check')} Copied`;
        setTimeout(() => { newBtn.innerHTML = restore; }, 2000);
      }catch(e){ /* clipboard blocked — nothing we can do silently */ }
    }
  });
}

/* One live report per person per location.
 *
 * The popup used to hide the category buttons after a send, which lasted exactly as long as the
 * popup stayed open — reopening it gave the buttons back, and addDoc() happily wrote another
 * document. Nothing server-side objected, so one person could fill the queue with the same
 * complaint about the same store.
 *
 * The id is now derived from the location and the reporter, and the write is a create, which
 * Firestore refuses when the document already exists. The rules require that shape too, so the
 * limit holds whatever the client does. Resolving or dismissing in FlushPanel archives the
 * report and deletes the live doc, which is what frees the slot for a fresh one. */
function reportDocId(locId, uid){ return fsId(locId) + '_' + uid; }

/* The flag button, or the pending state where this person already has a live report here.
 * Both popups render it through this so the two stay in step. */
function reportPendingHtml(loc){
  return `<span class="report-pending" id="report-pending-${loc.id}" title="Your report is with a moderator" role="status">${ico('flag')} Reported</span>`;
}
function reportButtonHtml(loc){
  if(!isLoggedIn()) return '';
  if(hasReportedLocally(loc.id)) return reportPendingHtml(loc);
  /* Sits in the quiet sub-action row now, so it inherits that styling rather than btn-danger —
   * reporting a problem is a normal, welcome thing to do, not a destructive action. */
  return `<button class="report-toggle-btn" aria-label="Report a problem with this location" id="report-toggle-${loc.id}">${ico('flag')} Report</button>`;
}

/* Local memory of what this person has already reported. UI hint only — it decides whether the
 * popup offers the flag button or says "under review", and it is deliberately NOT the thing that
 * enforces the limit. Clearing site data resets it; the create then fails on the server and the
 * popup corrects itself. */
const REPORTED_KEY = 'reportedLocations';

/* One-time purge of entries written by a broken build.
 *
 * v2.15.1 and earlier treated EVERY permission-denied as "you already reported this", and marked
 * the location locally on the way out. Reports were being refused for an unrelated reason (the
 * rules require numeric coordinates; 19 of the 40 chain files store them as strings), so people
 * ended up with locations flagged as reported that Firestore had never accepted — the popup
 * showed "🚩 Reported" over nothing, and there was no way to clear it from a phone.
 *
 * The flag is a UI hint with no authority — the server decides whether a report exists — so
 * discarding it costs nothing. Anyone with a genuine open report sees the pending state return
 * the next time they open that popup and the create is refused as a real duplicate.
 *
 * Keyed by schema version rather than app version so it runs exactly once, not on every release. */
/* Bumped to 3 to clear flags written before the TTL existed. Those entries have no expiry
 * recorded against them in any meaningful sense — they were written by a build that intended
 * them to be permanent — so ageing them out individually would keep them for another 30 days
 * from whenever they happened to be written. One purge is cleaner, and the seed above preserves
 * them in the lifetime count first. */
const REPORTED_SCHEMA = 3;
(function purgeStaleReportFlags(){
  try{
    if(Number(localStorage.getItem('reportedLocationsSchema')) === REPORTED_SCHEMA) return;
    // Preserve the contribution history before discarding the open-report hints.
    if(typeof seedLifetimeReports === 'function') seedLifetimeReports();
    localStorage.removeItem(REPORTED_KEY);
    localStorage.setItem('reportedLocationsSchema', String(REPORTED_SCHEMA));
  }catch(e){ /* private mode — nothing was stored to begin with */ }
})();

function reportedLocal(){
  try{ return JSON.parse(localStorage.getItem(REPORTED_KEY) || '{}') || {}; }catch(e){ return {}; }
}
/* Reports go stale. The flag answers "do I have an OPEN report here", and nothing ever cleared
 * it — so a location reported once said "Reported" forever, and the person could never flag it
 * again when the problem came back. The timestamp was already being written and never read.
 *
 * Thirty days: long enough that a report still in the queue keeps its state, short enough that
 * a location whose problem returned months later can be reported again. The flag has no
 * authority either way — if a duplicate really is open, the server refuses the create and the
 * popup puts the pending state back, which is what the purge comment above already relies on. */
const REPORT_FLAG_TTL = 30 * 24 * 60 * 60 * 1000;
function hasReportedLocally(locId){
  const at = reportedLocal()[locId];
  if(!at) return false;
  if(typeof at === 'number' && Date.now() - at > REPORT_FLAG_TTL){
    markReportedLocally(locId, false);      // expire lazily, on the read that noticed
    return false;
  }
  return true;
}
function markReportedLocally(locId, on){
  try{
    const m = reportedLocal();
    if(on) m[locId] = Date.now(); else delete m[locId];
    localStorage.setItem(REPORTED_KEY, JSON.stringify(m));
    /* Counted separately and permanently. The store above is "what is open right now" and has to
     * expire; the creed's IMPROVE number is "what have I ever contributed" and must not. Reusing
     * one store for both meant the footer total would quietly fall as flags aged out — someone
     * would watch their contribution count go DOWN for doing nothing. */
    if(on) bumpLifetimeReports(locId);
    if(on) rememberMyReport(locId);
  }catch(e){ /* private mode / quota — the server limit still holds, so this is cosmetic */ }
}
function bumpLifetimeReports(locId){
  try{
    const k = 'br_reports_made';
    const set = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
    set.add(locId);
    localStorage.setItem(k, JSON.stringify([...set]));
  }catch(e){}
}

/* Is this person muted from reporting right now?
 *
 * Read at SUBMIT time, never on page load. Almost nobody reports in a given session, and a
 * per-load check would spend a document read on every visitor to catch the rare muted one.
 * reporters/{uid} only exists for people who have been marked for spam or muted by hand, so for
 * everyone else this is a miss on a document that was never created.
 *
 * Fails OPEN. A network blip must not silently discard a good report; the worst case is one
 * report from a muted person landing in a queue that is being reviewed by hand anyway. */
async function reportMuteState(uid){
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'reporters', uid));
    if(!snap.exists()) return { muted: false };
    const d = snap.data() || {};
    const until = typeof d.mutedUntil === 'number' ? d.mutedUntil : 0;
    // 0 with a mute on record means indefinite; otherwise it is an expiry.
    const muted = d.muted === true ? (until === 0 || until > Date.now()) : false;
    return { muted, until };
  }catch(e){ return { muted: false }; }
}

/* Count an attempt made while muted.
 *
 * Client-written, so treat it as a signal rather than evidence: it counts the person who keeps
 * tapping the button, not one who bypasses the app. The rules let an owner increment this single
 * field and nothing else on their own record. Best-effort — a failure here must not change what
 * the reporter sees, since the whole point is that a muted submit looks identical to a real one. */
async function countBlockedAttempt(uid){
  try{
    const {db, doc, setDoc, increment} = await fb();
    await setDoc(doc(db, 'reporters', uid), { blockedAttempts: increment(1) }, { merge: true });
  }catch(e){ /* deliberately silent */ }
}

// Report a wrong/closed/incorrect pin — logs to Firestore (visible in FlushPanel) AND opens an email
async function logReport(loc, reason){
  try{
    const uid = (window.__currentUser && window.__currentUser.uid) || '';
    if(!uid) return false;   // the flag button only renders for signed-in people

    /* A muted person sees exactly what a successful reporter sees. Telling them would teach a
     * spammer to make a fresh account; the cost is that a false positive is invisible to them,
     * which is why blockedAttempts is surfaced in FlushPanel for you to notice instead. */
    const mute = await reportMuteState(uid);
    if(mute.muted){
      await countBlockedAttempt(uid);
      markReportedLocally(loc.id, true);   // keep the fiction consistent when the popup reopens
      return true;
    }

    const {db, doc, setDoc} = await fb();
    const chainKey = loc.chain || DEFAULT_CHAIN_KEY;
    // Capture enough to identify and fix the exact stop from FlushPanel — including
    // coordinates, which pin down the location even when the street address is blank
    // (many imported stops have no address yet). None of these are moderator-only
    // fields, so the write still satisfies the reports create rules.
    /* Coordinates are coerced, not passed through.
     *
     * 19 of the 40 chain data files store lat/lng as STRINGS ("42.702557") and 21 as numbers —
     * an artifact of the different sources they were imported from. The rules validate the range,
     * which requires a number, so sending the raw value refused every report from those 19 chains
     * with permission-denied.
     *
     * Number() on a decimal string is exact — no precision is invented or lost. Anything that
     * does not parse to a real point on Earth is omitted entirely rather than sent as NaN, since
     * the rules accept a report with no coordinates but not one with nonsense in them. */
    const nLat = Number(loc.lat), nLng = Number(loc.lng);
    const coordsOk = Number.isFinite(nLat) && Number.isFinite(nLng)
      && Math.abs(nLat) <= 90 && Math.abs(nLng) <= 180;

    /* reporterName is denormalised on purpose. FlushPanel shows who reported without a lookup per
     * card, and it is the handle the person chose to be known by — the raw uid stays on the doc
     * for identity, but a moderator should be reading a name.
     *
     * Named reportDoc rather than payload: tools/audit-ui.js finds every field written onto a
     * VOTE by scanning for `payload.<field> =`, so a second variable of that name here made
     * lat/lng look like vote fields the rules reject.
     *
     * Built up rather than declared in one literal because the rules distinguish ABSENT from
     * null: `boundedStrOrAbsent` passes when a key is missing and fails when it is present
     * holding null, so an optional field with no value has to be left out, not set to null. */
    const reportDoc = {
      locId: loc.id,
      locName: loc.n,
      chainKey: chainKey,
      chain: (CHAIN_REGISTRY[chainKey] || {}).name || chainKey,
      reporterId: uid,
      reason: reason,
      ts: Date.now()
    };
    const addIf = (k, v) => { if(v !== null && v !== undefined && v !== '') reportDoc[k] = v; };
    addIf('addr', loc.addr);
    addIf('storeNumber', loc.storeNumber ?? loc.num);
    addIf('city', loc.city ?? (loc.address && loc.address.city));
    addIf('state', loc.state ?? (loc.address && loc.address.state));
    addIf('reporterName', displayNameFor());
    if(coordsOk){ reportDoc.lat = nLat; reportDoc.lng = nLng; }

    await setDoc(doc(db, 'reports', reportDocId(loc.id, uid)), reportDoc, { merge: false });
    markReportedLocally(loc.id, true);
    invalidateServerImprovements();   // this account's contribution set just changed
    track('correction', { action:'report', outcome:'saved' });
    return true;
  }catch(e){
    /* A rules rejection is NOT necessarily a duplicate.
     *
     * This used to map every permission-denied to "you've already reported this one", which is
     * only one of the reasons Firestore refuses a create — a field the allowlist does not accept,
     * a document id the rules reconstruct differently, a mute, a rules version older than the
     * client all produce the identical code. Reporting them all as a duplicate hid genuine
     * breakage behind a reassuring message.
     *
     * A duplicate is now established by looking: if a report from this person really does exist
     * at this location, say so. Otherwise surface the code, because a rejection nobody can see is
     * a rejection nobody can fix. */
    const code = (e && e.code) || 'unknown';
    if(code === 'permission-denied'){
      try{
        const {db, doc, getDoc} = await fb();
        const uid2 = (window.__currentUser && window.__currentUser.uid) || '';
        const existing = await getDoc(doc(db, 'reports', reportDocId(loc.id, uid2)));
        if(existing.exists()){
          markReportedLocally(loc.id, true);
          return 'duplicate';
        }
      }catch(e2){ /* can't read it either — fall through and report the original refusal */ }
    }
    console.error('logReport rejected:', code, e);
    return { error: code, message: (e && e.message) || '' };
  }
}

async function logMissingLocation(description, coords){
  try{
    const {db, collection, addDoc} = await fb();
    const docData = { description, ts: Date.now() };
    if(coords){ docData.lat = coords.lat; docData.lng = coords.lng; }
    /* Attached only when there is an account to attach. Submitting without one still works and
     * still reaches moderation — the uid is what lets the submission count toward Fixer and
     * Caretaker later, not what makes it acceptable. The rules check it against the token, so a
     * forged value is refused rather than credited to someone else. */
    if(isLoggedIn()) docData.uid = window.__currentUser.uid;
    const ref = await addDoc(collection(db, 'missingReports'), docData);
    track('correction', { action:'missing_place', outcome:'saved' });
    invalidateServerImprovements();   // this account's contribution set just changed
    if(isLoggedIn()) rememberMyPlace(ref.id, description);
    return ref.id;
  }catch(e){
    console.error('logMissingLocation failed:', e);
    return false;
  }
}

function attachStoreToggleHandler(loc){
  const toggleOrig = document.getElementById('store-toggle-' + loc.id);
  if(!toggleOrig) return;
  const toggle = toggleOrig.cloneNode(true);
  toggleOrig.parentNode.replaceChild(toggle, toggleOrig);
  toggle.addEventListener('click', () => {
    const section = document.getElementById('store-section-' + loc.id);
    const arrow = document.getElementById('store-arrow-' + loc.id);
    if(!section || !arrow) return;
    const collapsed = section.classList.toggle('collapsed');
    arrow.textContent = collapsed ? '▾' : '▸';
    if(!collapsed){
      // The popup scrolls internally (max-height:56vh) and this toggle sits near the
      // bottom — without this, the revealed content lands below the visible area and
      // looks like the tap did nothing.
      requestAnimationFrame(() => section.scrollIntoView({block:'nearest', behavior:'smooth'}));
    }
  });
}

function attachReportHandler(loc){
  const toggleBtn = document.getElementById('report-toggle-' + loc.id);
  const section = document.getElementById('report-section-' + loc.id);
  const cats = document.getElementById('report-cats-' + loc.id);
  const otherRow = document.getElementById('report-other-row-' + loc.id);
  const input = document.getElementById('report-input-' + loc.id);
  const submitBtn = document.getElementById('report-submit-' + loc.id);
  const note = document.getElementById('report-note-' + loc.id);
  if(!toggleBtn || !section || !cats) return;

  // Clone to avoid stacking duplicate listeners on reopen
  const newToggle = toggleBtn.cloneNode(true);
  toggleBtn.parentNode.replaceChild(newToggle, toggleBtn);
  newToggle.addEventListener('click', () => {
    section.style.display = section.style.display === 'none' ? 'block' : 'none';
  });

  const send = async (reason) => {
    if(note){ note.style.color=''; note.textContent = 'Sending…'; }
    // true = filed, 'duplicate' = one is already open here, {error} = refused, with the reason.
    const sent = await logReport(loc, reason);
    const ok = sent === true || sent === 'duplicate';
    if(note){
      note.style.color = ok ? '#2f6b3c' : '#c62828';
      if(sent === 'duplicate'){
        note.textContent = "You've already reported this one — it's still being reviewed.";
      } else if(sent === true){
        note.textContent = 'Report sent — thank you!';
      } else if(sent && sent.error === 'permission-denied'){
        /* Named plainly rather than dressed up as a connection problem. This is a server-side
         * refusal, and sending the reader to check their wifi is the wrong place to look. */
        note.textContent = "Couldn't send — the server refused this write (permission-denied). Not a connection problem.";
      } else if(sent && sent.error === 'unavailable'){
        note.textContent = "Couldn't send — you appear to be offline. Try again in a moment.";
      } else {
        note.textContent = "Couldn't send" + (sent && sent.error ? " (" + sent.error + ")" : "") + " — please try again.";
      }
    }
    if(ok){
      newCats.style.display='none';
      if(otherRow) otherRow.style.display='none';
      // Replace the flag button with the pending state, so closing and reopening the popup shows
      // the same thing rather than re-offering a report that cannot be filed.
      const flag = document.getElementById('report-toggle-' + loc.id);
      if(flag) flag.outerHTML = reportPendingHtml(loc);
    }
  };

  /* Choosing a category only selects it; the Send button files it. A tap used to send at once,
   * so a slip on "Permanently closed" filed a report nobody meant. "Wrong hours" also takes the
   * right hours and a note, both optional; "Other" needs a few words. The extra text rides in the
   * existing reason field (200 characters in the rules), so no rules or FlushPanel change. */
  const hoursInput = document.getElementById('report-hours-' + loc.id);
  let picked = null;
  const newCats = cats.cloneNode(true);
  cats.parentNode.replaceChild(newCats, cats);
  newCats.addEventListener('click', (e) => {
    const btn = e.target.closest('.report-cat-btn');
    if(!btn) return;
    picked = btn.dataset.reason;
    newCats.querySelectorAll('.report-cat-btn').forEach(b => {
      const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    if(note){ note.style.color = ''; note.textContent = ''; }
    if(!otherRow) return;
    otherRow.style.display = 'flex';
    const isHours = picked === 'Wrong hours', isOther = picked === '__other__';
    if(hoursInput) hoursInput.style.display = isHours ? '' : 'none';
    if(input){
      input.placeholder = isOther ? 'Briefly describe the problem' : 'Add a note (optional)';
      input.setAttribute('aria-label', isOther ? 'Describe the problem' : 'Note, optional');
    }
    const first = isHours ? hoursInput : (isOther ? input : null);
    if(first) first.focus();
  });

  if(submitBtn){
    const newSubmit = submitBtn.cloneNode(true);
    submitBtn.parentNode.replaceChild(newSubmit, submitBtn);
    newSubmit.addEventListener('click', async () => {
      if(!picked) return;
      const text = ((input && input.value) || '').trim().slice(0, 80);
      const hrs = ((hoursInput && picked === 'Wrong hours' && hoursInput.value) || '').trim().slice(0, 80);
      if(picked === '__other__' && !text){ if(note){ note.style.color = '#c62828'; note.textContent = 'Briefly describe the problem first.'; } return; }
      const reason = (picked === '__other__' ? text
        : [picked, hrs ? 'should be: ' + hrs : '', text ? 'note: ' + text : ''].filter(Boolean).join(' — ')).slice(0, 200);
      newSubmit.disabled = true; newSubmit.textContent = 'Sending…';
      await send(reason);
      if(input) input.value = '';
      if(hoursInput) hoursInput.value = '';
      newSubmit.disabled = false; newSubmit.textContent = 'Send';
    });
  }
}

// Community hours picker: toggle open, pick a mode, submit a canonical value. Logged-in only;
// anonymous taps get a sign-in nudge. Mirrors the report-section clone-to-avoid-dupes pattern.
function attachHoursReportHandler(loc){
  const toggle  = document.getElementById('hours-report-toggle-' + loc.id);
  const section = document.getElementById('hours-report-section-' + loc.id);
  if(!toggle || !section) return;
  const modeRow   = document.getElementById('hours-mode-' + loc.id);
  const sameRow   = document.getElementById('hours-same-' + loc.id);
  const sundayRow = document.getElementById('hours-sunday-' + loc.id);
  const submit    = document.getElementById('hours-submit-' + loc.id);
  const note      = document.getElementById('hours-note-' + loc.id);
  let mode = null;
  const setNote = (msg, err) => { if(note){ note.style.color = err ? '#c62828' : '#2f6b3c'; note.textContent = msg || ''; } };

  const newToggle = toggle.cloneNode(true);
  toggle.parentNode.replaceChild(newToggle, toggle);
  newToggle.addEventListener('click', () => {
    if(!isLoggedIn()){
      section.style.display = 'block';
      if(modeRow) modeRow.style.display = 'none';
      setNote('Sign in to report hours — it keeps reports honest (two travelers must agree).', false);
      if(note) note.style.color = '';
      return;
    }
    section.style.display = section.style.display === 'none' ? 'block' : 'none';
  });

  // Clone the Send button FIRST and keep a reference to the element that's actually in the DOM.
  // (The old bug: the mode handler flipped display on the pre-clone node, so the visible clone
  // never un-hid — Send appeared to be missing.)
  let ns = null;
  if(submit){ ns = submit.cloneNode(true); submit.parentNode.replaceChild(ns, submit); }

  // Shared submit path — used by the Send button AND by tapping "Open 24 hours".
  const doSubmit = async (value, kind) => {
    if(ns){ ns.disabled = true; ns.style.display = 'block'; ns.style.width = '100%'; ns.textContent = 'Sending…'; }
    setNote('Sending…', false); if(note) note.style.color = '';
    const ok = await saveHoursReport(loc.id, value, kind);
    if(ns) ns.disabled = false;
    if(ok){
      if(ns){ ns.textContent = '✓ Submitted!'; ns.style.background = '#2e7d32'; ns.style.borderColor = '#2e7d32'; ns.style.color = '#fff'; }
      setNote("Thanks — we'll confirm once another traveler agrees.", false);
      setTimeout(() => {
        if(section) section.style.display = 'none';
        if(ns){ ns.textContent = 'Send hours'; ns.style.background = ''; ns.style.borderColor = ''; ns.style.color = ''; ns.style.display = 'none'; }
        if(newToggle){ newToggle.textContent = '✓ Hours submitted'; newToggle.disabled = true; }
      }, 1500);
    } else {
      if(ns) ns.textContent = 'Send hours';
      setNote("Couldn't send — check your connection and try again.", true);
    }
  };

  if(modeRow){
    const nm = modeRow.cloneNode(true);
    modeRow.parentNode.replaceChild(nm, modeRow);
    nm.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]'); if(!b) return;
      mode = b.dataset.mode;
      setNote('');
      // highlight the chosen mode
      nm.querySelectorAll('[data-mode]').forEach(x => { const on = x === b;
        x.style.background = on ? '#0e2f33' : '#1b1e23'; x.style.borderColor = on ? '#2ea1aa' : '#2a2e35'; });
      if(mode === '24'){
        // Unambiguous — submit immediately, no second tap needed.
        if(sameRow) sameRow.style.display = 'none';
        if(sundayRow) sundayRow.style.display = 'none';
        doSubmit('24', 'single');
        return;
      }
      if(sameRow) sameRow.style.display = (mode === 'same') ? 'flex' : 'none';
      if(sundayRow) sundayRow.style.display = (mode === 'sunday') ? 'block' : 'none';
      if(ns){ ns.style.display = 'block'; ns.style.width = '100%'; }   // reveal the REAL in-DOM button
    });
  }

  if(ns){
    ns.addEventListener('click', () => {
      let value = null, kind = null;
      if(mode === 'same'){
        const o = (document.getElementById('hr-open-'  + loc.id) || {}).value;
        const c = (document.getElementById('hr-close-' + loc.id) || {}).value;
        if(!o || !c){ setNote('Pick both an open and a close time.', true); return; }
        value = canonHrsOne(o + '-' + c); kind = 'single';
        if(!value){ setNote("Those times didn't look right.", true); return; }
      } else if(mode === 'sunday'){
        const mo = (document.getElementById('hr-ms-o-' + loc.id) || {}).value;
        const mc = (document.getElementById('hr-ms-c-' + loc.id) || {}).value;
        const so = (document.getElementById('hr-su-o-' + loc.id) || {}).value;
        const sc = (document.getElementById('hr-su-c-' + loc.id) || {}).value;
        if(!mo || !mc || !so || !sc){ setNote('Pick open & close for both Mon–Sat and Sunday.', true); return; }
        const ms = canonHrsOne(mo + '-' + mc), su = canonHrsOne(so + '-' + sc);
        if(!ms || !su){ setNote("Those times didn't look right.", true); return; }
        value = { mon:ms, tue:ms, wed:ms, thu:ms, fri:ms, sat:ms, sun:su }; kind = 'perday';
      } else { setNote('Pick how the hours work first.', true); return; }
      doSubmit(value, kind);
    });
  }
}

// Out-of-order: reads status on open and re-renders the rating section, then wires the report /
// "it's working" / re-report actions. All three are GPS-gated (verifyNearby); the report action
// also confirms first so it isn't tapped casually.
async function attachOooHandlers(loc){
  await loadOoo(loc.id);
  const section = document.getElementById('rating-section-' + loc.id);
  if(section){
    section.innerHTML = ratingSectionInnerHtml(loc, ratingsCache[loc.id] || emptyAgg(), myVoteCache[loc.id] || emptyVote());
    // Stars were re-rendered — re-bind their handlers (unless suppressed in the hard phase).
    if(oooStatus(oooCache[loc.id]).phase !== 'hard') safeAttachStar(loc);
  }
  wireOoo(loc);
}

// Best-effort re-bind of star handlers after a rating-section re-render.
function safeAttachStar(loc){ try{ attachStarHandlers(loc); }catch(e){} }

function wireOoo(loc){
  const noteId = 'ooo-note-' + loc.id;
  const setNote = (msg, err) => { const n = document.getElementById(noteId) || document.getElementById('note-bathroom-' + loc.id); if(n){ n.style.color = err ? '#c62828' : ''; n.textContent = msg || ''; } };
  const gatedWrite = async (writeFn, confirmMsg) => {
    if(confirmMsg && !window.confirm(confirmMsg)) return;
    setNote(nearbyWaitNote());
    const v = await verifyNearby(loc, { allowAdmin: true });
    if(!v.ok){ setNote(verifyFailMessage(v), true); return; }
    try{ await writeFn(); }catch(e){ setNote('Could not save — try again.', true); return; }
    await loadOoo(loc.id);
    const section = document.getElementById('rating-section-' + loc.id);
    if(section){
      section.innerHTML = ratingSectionInnerHtml(loc, ratingsCache[loc.id] || emptyAgg(), myVoteCache[loc.id] || emptyVote());
      if(oooStatus(oooCache[loc.id]).phase !== 'hard') safeAttachStar(loc);
      wireOoo(loc);   // re-bind after the swap
    }
    if(navigator.vibrate) navigator.vibrate(10);
  };

  const reportBtn = document.getElementById('ooo-report-' + loc.id);
  if(reportBtn) reportBtn.addEventListener('click', () =>
    gatedWrite(() => reportOutOfOrder(loc), 'Report this bathroom as out of order? Other visitors will see a warning. If a second person reports it too, the app stops sending people here.'));

  const stillBtn = document.getElementById('ooo-stillbroken-' + loc.id);
  if(stillBtn) stillBtn.addEventListener('click', () =>
    gatedWrite(() => reportOutOfOrder(loc), 'Report that this bathroom is still out of order?'));

  const workingBtn = document.getElementById('ooo-working-' + loc.id);
  if(workingBtn) workingBtn.addEventListener('click', () =>
    gatedWrite(() => clearOutOfOrder(loc), null));
}

// Fetch every pin's real ratings in the background so the map colors itself in at a glance —
// Firebase's free tier handles this fine, unlike the old sandboxed rate limit.

async function attachAmenityHandlers(loc){
  const summaryEl=document.getElementById('feature-summary-'+loc.id);
  const summary=await loadAmenitySummary(loc.id);
  if(summaryEl) summaryEl.innerHTML=amenitySummaryHtml(summary, loc);
  refreshCommunityBlock(loc);
  const osmB = document.querySelector(`.popup-inner[data-locid="${loc.id}"] .osm-bathroom-section`);
  if(osmB) osmB.classList.toggle('is-empty', !osmBathroomHasContent(loc));
  const badgeEl = document.getElementById('accessible-badge-' + loc.id);
  if(badgeEl) badgeEl.innerHTML = accessibleBadgeHtml(loc.id) + factsUnknownHtml(loc.id);

  // Make sure THIS person's saved answers are loaded before we compute the visit's question list,
  // so we never re-ask something they've already answered (e.g. right after a page refresh, before
  // the bulk vote load has landed). Recompute the visit list against the fresh vote.
  try{
    const saved = await loadMyVote(loc.id);
    if(saved){
      myVoteCache[loc.id] = { ...emptyVote(), ...saved };
      delete visitQuestions[loc.id]; delete visitCursor[loc.id];   // force a fresh, correct pick
      /* BOTH halves, or they contradict each other.
       *
       * This refreshed the vote from the server and redrew only the question. The YOU SAID list
       * kept whatever was rendered when the popup was built, so a card could show "What is the
       * setup?" and "Multi-stall restroom" at the same time — the question saying the answer is
       * unknown and the list saying it is known, from the same object, one of them minutes out
       * of date. Anything that replaces myVoteCache has to redraw everything reading it. */
      refreshVoteViews(loc);
    }
  }catch(e){ /* non-fatal — fall back to whatever's cached */ }

  const stepOrig = document.getElementById('amenity-step-' + loc.id);
  if(!stepOrig) return;
  const stepEl = stepOrig.cloneNode(true);
  stepOrig.parentNode.replaceChild(stepEl, stepOrig);

  // One delegated listener handles every step — since we only ever update stepEl's
  // innerHTML (never replace stepEl itself), this same listener keeps working as the
  // question changes underneath it.
  stepEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.amenity-answer-btn');
    if(!btn) return;
    const key = btn.dataset.key;
    const value = btn.dataset.value;
    const note = document.getElementById('amenities-note-' + loc.id);
    const allBtns = stepEl.querySelectorAll('.amenity-answer-btn');

    allBtns.forEach(b => b.disabled = true);
    if(note){ note.style.color=''; note.textContent = nearbyWaitNote(); }

    const verification = await verifyNearby(loc, { allowAdmin: true, recentStopMs: STOP_RATE_WINDOW_MS });
    if(!verification.ok){
      if(note){ note.style.color = '#c62828'; note.textContent = verifyFailMessage(verification); }
      allBtns.forEach(b => b.disabled = false);
      return;
    }

    const myVote = myVoteCache[loc.id] || emptyVote();
    const bathroom = isBathroomKey(key);
    const updatedVote = { ...myVote };
    const meta = { ...(myVote.amenityMeta || {}) };

    if(value === 'unknown'){
      // "Not sure" — do NOT persist an answer (the amenity stays unconfirmed and askable). Bump
      // this person's consecutive not-sure counter; at NOT_SURE_RETIRE it's retired for them.
      const prev = (meta[key] && meta[key].notSure) || 0;
      meta[key] = { notSure: prev + 1 };
      updatedVote.amenityMeta = meta;
    } else {
      // A real answer — record it in the right field and reset the not-sure counter (the "2 must
      // be consecutive" rule: a real answer breaks the streak).
      if(bathroom){
        updatedVote.amenities = { ...(myVote.amenities || {}), [key]: value };
      } else {
        updatedVote.storeFeatures = { ...(myVote.storeFeatures || {}), [key]: value };
      }
      if(meta[key]){ meta[key] = { notSure: 0 }; updatedVote.amenityMeta = meta; }
      // Optimistic local tally: the server-side aggregate updates a beat later (Cloud Function),
      // so bump the cached counts now so this answer shows in the confirmed block immediately.
      const cache = bathroom ? amenityCache : storeFeatureCache;
      const s = cache[loc.id] = cache[loc.id] || {};
      const cell = s[key] = s[key] || { yes: 0, no: 0 };
      const prevAns = bathroom ? (myVote.amenities || {})[key] : (myVote.storeFeatures || {})[key];
      // Keyed by the answer value rather than hardcoding yes/no, so changing 'single' to
      // 'multiple' moves the count the same way changing 'yes' to 'no' always has.
      if(prevAns && cell[prevAns] > 0) cell[prevAns]--;
      if(value) cell[value] = (cell[value] || 0) + 1;
    }
    /* Snapshot before committing optimistically. The cached vote and the local tally bump above
     * were applied before the write and never undone on failure, so a rejected answer left the
     * confirmed-by-visitors block showing a count the server never accepted — and the next write
     * for this location would carry the phantom answer along with it. */
    const prevVote = myVoteCache[loc.id];
    const prevCache = JSON.parse(JSON.stringify(bathroom ? (amenityCache[loc.id] || {}) : (storeFeatureCache[loc.id] || {})));
    myVoteCache[loc.id] = updatedVote;

    const ok = await saveMyVote(loc.id, updatedVote);
    if(!ok){
      if(prevVote === undefined) delete myVoteCache[loc.id];
      else myVoteCache[loc.id] = prevVote;
      if(bathroom) amenityCache[loc.id] = prevCache;
      else storeFeatureCache[loc.id] = prevCache;
      if(note){ note.style.color = '#c62828'; note.textContent = saveFailureNote(); }
      allBtns.forEach(b => b.disabled = false);
      return;
    }

    if(note) note.textContent = '';
    if(navigator.vibrate) navigator.vibrate(10);
    if(key === 'access' && value && value !== 'unknown') adminAccessCheck(loc, value);

    // Advance through this visit's question list, then re-render (next question or the thanks note).
    if(visitCursor[loc.id] != null) visitCursor[loc.id] += 1;
    stepEl.innerHTML = renderAmenityStepHtml(updatedVote, loc.id);

    // Refresh whichever summary this answer could affect.
    if(bathroom){
      const fresh = await loadAmenitySummary(loc.id);
      if(summaryEl) summaryEl.innerHTML = amenitySummaryHtml(fresh, loc);
    } else {
      await loadStoreFeatureSummary(loc.id);
      refreshStoreIcons(loc);
    }
    refreshCommunityBlock(loc);   // a just-cast vote may have crossed the confirm threshold
  });
}

async function attachStoreFeatureHandlers(loc){
  await loadStoreFeatureSummary(loc.id);
  refreshStoreIcons(loc);
  refreshCommunityBlock(loc);

}

let _appliedVoteLocIds = new Set();

let _ratingsRunToken = 0;
async function loadAllRatings(){
  // Loads only THIS user's own votes (a handful of docs). Community ratings are NOT bulk-read
  // anymore — that was thousands of reads on every load and after every auth change. Each
  // location's aggregate now loads on demand when its popup opens (one getDoc per open).
  // Run token: several paths trigger this near-simultaneously (authStateReady fires alongside
  // the explicit calls in the login/signup/logout handlers). Only the NEWEST run applies its
  // results to markers/badges; superseded runs stop after their reads. Prevents the double
  // full-application pass the perf baseline showed at startup.
  const _runToken = ++_ratingsRunToken;
  const {db, collection, getDocs, query, where, doc, getDoc, setDoc} = await fb();

  const voteByLoc = {};
  const uid = getEffectiveId();
  try{
    let usedProfileDoc = false;
    // Fast path: ONE read of the user's own profile doc returns all their ratings at once.
    if(isLoggedIn()){
      const uSnap = await getDoc(doc(db, 'users', uid));
      if(uSnap.exists() && uSnap.data().ratings){
        const ratings = uSnap.data().ratings;
        Object.keys(ratings).forEach(locId => { voteByLoc[locId] = { ...emptyVote(), ...ratings[locId] }; });
        usedProfileDoc = true;
      }
    }
    // Fallback: users who rated before the profile doc existed. Read the per-vote docs once, then
    // backfill the profile doc so their NEXT load is a single read.
    // Nobody signed in means nothing of theirs to find, and the rules refuse the read anyway.
    if(!usedProfileDoc && window.__currentUser){
      const mineSnap = await getDocs(query(collection(db, 'votes'), where('clientId', '==', uid)));
      const ratings = {};
      mineSnap.forEach(d => {
        const v = d.data();
        const locId = v.locId || d.id.split('_')[0];
        voteByLoc[locId] = { ...emptyVote(), ...v };
        ratings[locId] = v;
      });
      if(isLoggedIn() && Object.keys(ratings).length){
        // Capped to 40 like every other username write — the users rule bounds it the same way,
        // and this one is swallowed by its own catch, so an over-long name would silently drop
        // the whole one-read backfill and quietly cost a query on every load.
        const uname = displayNameFor();
        // Trim every entry, and skip the mirror entirely past the cap — a document that cannot be
        // written would otherwise keep serving whatever it last held.
        const trimmed = {};
        for(const k of Object.keys(ratings)) trimmed[k] = mirrorEntry(ratings[k]);
        if(Object.keys(trimmed).length <= MIRROR_MAX_LOCATIONS){
          try{ await setDoc(doc(db, 'users', uid), { uid, username: uname, lastUpdated: Date.now(), ratings: trimmed }, { merge: true }); }catch(e){}
        }
      }
    }
  }catch(e){ console.error('my ratings load failed', e); }

  if(_runToken !== _ratingsRunToken) return; // a newer auth state superseded this run

  // Only touch markers whose personal rating state actually changed. The old version rewrote
  // popup HTML and icons for every location after authentication (13,000+ marker mutations),
  // which could exhaust Mobile Safari and make iOS reload the page. Include IDs from the prior
  // identity so logging out or switching accounts correctly clears the old user's rated pins.
  const currentVoteIds = new Set(Object.keys(voteByLoc));
  const changedVoteIds = new Set([..._appliedVoteLocIds, ...currentVoteIds]);
  changedVoteIds.forEach(id => {
    const loc = locationsById[id];
    const myVote = voteByLoc[id] || emptyVote();
    /* Kept even when the place hasn't arrived yet: addMarker reads it when it does, and the passport
     * counts ratings, not downloads. It used to be dropped here, so ratings on public restrooms and
     * coffee shops outside the current area were missing from the count. */
    myVoteCache[id] = myVote;
    if(!loc) return;
    const agg = ratingsCache[id] || emptyAgg();
    ratingsCache[id] = agg;
    loadedIds.add(id);
    const marker = markers[id];
    if(marker){
      if(!marker.isPopupOpen()) marker.setIcon(makeIcon(id));
      marker.setPopupContent(popupHtml(loc, agg, myVote));
      if(marker.isPopupOpen()){ wireCard(loc); loadCardParts(loc); }
    }
  });
  _appliedVoteLocIds = currentVoteIds;
  updateMostRecentBadge();
  updateMyProgressBadge();
  checkAndUnlockAchievements();
  maybeShowSupportPrompt();
  try{ window.dispatchEvent(new Event('myRatingsLoaded')); }catch(e){}
  map.invalidateSize(); // header height just changed (badges filled in) — tell Leaflet to recalculate
  perfMark('my ratings applied');
}

// ============================================================
// Achievements & Bathroom Passport
// ============================================================
// Lighthearted, no XP, levels, or streaks — just simple unlockable badges computed
// from data we already have (ratings + check-ins). Unlock records are stored per-identity
// (account UID if logged in, else this device's anonymous ID — consistent with how the rest
// of the app already treats identity) in a new 'achievements' Firestore collection, so this
// works immediately even signed-out, and syncs across devices once you log in.

// Tiered ("leveled") achievement progress: one rolling bar through ascending milestones.
// Reveals after the first milestone, rolls toward the next unreached one, "done" at the top.
function tierProgress(count, tiers){
  const top = tiers[tiers.length - 1];
  let total = top;
  for(const t of tiers){ if(count < t){ total = t; break; } }
  return { done: count >= top, current: Math.min(count, total), total, revealed: count >= tiers[0] };
}
/* ============================================================================
 *  Achievements
 * ============================================================================
 * Rebuilt. Three things were wrong with the previous set and none of them were "too easy":
 *
 *   1. Sixteen of thirty-five stamps paid for the same behaviour — rating volume.
 *   2. Ten paid for a PARTICULAR ANSWER: six for five-star ratings, four for one-star. An
 *      achievement that names a rating value as its goal will change how people rate, and
 *      "give twenty-five 1-star ratings" is a bounty on bad reviews in an app whose entire
 *      value is honest ones. All ten are gone, replaced by Full Range, which can only be
 *      earned by rating across the whole spectrum.
 *   3. Tips, corrections and safety answers — three of the four verbs in the app's own
 *      tagline — had no stamps at all, despite being tracked.
 *
 * RETIRED stamps stay in this list with `retired:true`. Anyone holding one keeps it, dated,
 * and nobody new can earn it. Deleting them would silently take a trophy off a passport for
 * something the holder did nothing wrong to earn.
 */
/* How many stamps a person can actually still get. Retired ones are excluded from every
 * denominator: "4 / 47" would count ten trophies nobody can earn. */
const ACHIEVEMENT_DEFS = [
  // ---------- Rate: volume ----------
  { key:'firstFlush', icon:'🚽', name:'First Flush', desc:'Rate your first bathroom',
    calc:s=>({done:s.bathroomRatedCount>=1,current:Math.min(s.bathroomRatedCount,1),total:1})},
  { key:'gettingStarted', icon:'🧻', name:'Getting Started', desc:'Rate 10 bathrooms',
    calc:s=>({done:s.bathroomRatedCount>=10,current:Math.min(s.bathroomRatedCount,10),total:10})},
  { key:'regular', icon:'🚻', name:'Regular', desc:'Rate 50 bathrooms',
    calc:s=>({done:s.bathroomRatedCount>=50,current:Math.min(s.bathroomRatedCount,50),total:50})},
  { key:'centuryClub', icon:'💯', name:'Century Club', desc:'Rate 100 bathrooms',
    calc:s=>({done:s.bathroomRatedCount>=100,current:Math.min(s.bathroomRatedCount,100),total:100})},
  { key:'hallOfFame', icon:'🏛️', name:'Hall of Fame', desc:'Rate 500 bathrooms',
    calc:s=>({done:s.bathroomRatedCount>=500,current:Math.min(s.bathroomRatedCount,500),total:500})},

  // ---------- Rate: honesty ----------
  { key:'fullRange', icon:'🎚️', name:'Full Range', desc:'Give a rating at every level, 1 star through 5',
    calc:s=>({done:s.starLevels>=5,current:Math.min(s.starLevels||0,5),total:5})},
  { key:'secondLook', icon:'🔁', name:'Second Look', desc:'Change a rating you left before',
    calc:s=>({done:s.changedCount>=1,current:Math.min(s.changedCount||0,1),total:1})},

  // ---------- Share: tips ----------
  { key:'firstWord', icon:'💬', name:'First Word', desc:'Write your first tip',
    calc:s=>({done:s.tipsWrittenCount>=1,current:Math.min(s.tipsWrittenCount||0,1),total:1})},
  { key:'localGuide', icon:'🗒️', name:'Local Guide', desc:'Write 10 tips',
    calc:s=>({done:s.tipsWrittenCount>=10,current:Math.min(s.tipsWrittenCount||0,10),total:10})},
  { key:'storyteller', icon:'📖', name:'Storyteller', desc:'Write 50 tips',
    calc:s=>({done:s.tipsWrittenCount>=50,current:Math.min(s.tipsWrittenCount||0,50),total:50})},

  // ---------- Improve: fixing the map ----------
  { key:'fixer', icon:'🔧', name:'Fixer', desc:'Make your first correction — hours, a report, or a new place',
    calc:s=>({done:s.improvementCount>=1,current:Math.min(s.improvementCount||0,1),total:1})},
  { key:'caretaker', icon:'🧰', name:'Caretaker', desc:'Make 10 corrections',
    calc:s=>({done:s.improvementCount>=10,current:Math.min(s.improvementCount||0,10),total:10})},
  { key:'accessibilityScout', icon:'♿', name:'Accessibility Scout', desc:'Answer the accessibility question at 10 stops',
    calc:s=>({done:s.accessibleAnsweredCount>=10,current:Math.min(s.accessibleAnsweredCount,10),total:10})},
  { key:'hoursHero', icon:'🕰️', name:'Hours Hero', desc:'Report hours at stores to help other travelers',
    hidden:true, tiers:[1,5,10,25,50,100],
    calc:s=>tierProgress(s.hoursAddedCount||0, [1,5,10,25,50,100])},

  // ---------- Safety ----------
  { key:'lookout', icon:'👀', name:'Lookout', desc:'Answer “did you feel safe” at 10 stops',
    calc:s=>({done:s.safeAnsweredCount>=10,current:Math.min(s.safeAnsweredCount||0,10),total:10})},
  { key:'guardian', icon:'🛡️', name:'Guardian', desc:'Answer “did you feel safe” at 50 stops',
    calc:s=>({done:s.safeAnsweredCount>=50,current:Math.min(s.safeAnsweredCount||0,50),total:50})},

  // ---------- Find: geography ----------
  { key:'cityHopper', icon:'🏙️', name:'City Hopper', desc:'Rate bathrooms in 15 different cities',
    calc:s=>({done:s.cityCount>=15,current:Math.min(s.cityCount,15),total:15})},
  { key:'roadWarrior', icon:'🛣️', name:'Road Warrior', desc:'Rate bathrooms in 10 different states',
    calc:s=>({done:s.stateCount>=10,current:Math.min(s.stateCount,10),total:10})},
  { key:'nationwide', icon:'🗺️', name:'Nationwide', desc:'Rate bathrooms in 25 different states',
    calc:s=>({done:s.stateCount>=25,current:Math.min(s.stateCount,25),total:25})},
  { key:'crossCountry', icon:'✈️', name:'Cross-Country', desc:'Rate two bathrooms 1,000+ miles apart',
    calc:s=>({done:s.maxMilesApart>=1000,current:Math.min(Math.round(s.maxMilesApart),1000),total:1000})},
  { key:'transcontinental', icon:'🌎', name:'Transcontinental', desc:'Rate two bathrooms 2,500+ miles apart',
    calc:s=>({done:s.maxMilesApart>=2500,current:Math.min(Math.round(s.maxMilesApart),2500),total:2500})},
  { key:'vacationMode', icon:'🧳', name:'Vacation Mode', desc:'Rate bathrooms in 5 states within one week',
    hidden:true, calc:s=>({done:s.maxStatesIn7Days>=5,current:Math.min(s.maxStatesIn7Days,5),total:5})},

  // ---------- Find: chains ----------
  { key:'chainExplorer', icon:'🧭', name:'Chain Explorer', desc:'Rate at least one location at 15 different chains',
    calc:s=>({done:s.chainCount>=15,current:Math.min(s.chainCount,15),total:15})},
  { key:'brandLoyalist', icon:'🏷️', name:'Brand Loyalist', desc:'Rate 10 locations of a single chain',
    calc:s=>({done:s.maxOneChain>=10,current:Math.min(s.maxOneChain,10),total:10})},
  { key:'brandDevotee', icon:'💛', name:'Brand Devotee', desc:'Rate 25 locations of a single chain',
    calc:s=>({done:s.maxOneChain>=25,current:Math.min(s.maxOneChain,25),total:25})},
  { key:'truckStopHero', icon:'🚛', name:'Truck Stop Hero', desc:'Rate 25 travel plazas',
    calc:s=>({done:s.travelPlazaCount>=25,current:Math.min(s.travelPlazaCount,25),total:25})},

  // ---------- Discovery ----------
  { key:'trailblazer', icon:'💎', name:'Trailblazer', desc:'Be the first person ever to rate a location',
    calc:s=>({done:s.firstEverCount>=1,current:Math.min(s.firstEverCount||0,1),total:1})},
  { key:'pathfinder', icon:'🧩', name:'Pathfinder', desc:'Be the first to rate 25 locations',
    calc:s=>({done:s.firstEverCount>=25,current:Math.min(s.firstEverCount||0,25),total:25})},

  // ---------- Cadence ----------
  { key:'marathon', icon:'🏃', name:'Marathon', desc:'Rate 5 bathrooms in a single day',
    calc:s=>({done:s.maxInOneDay>=5,current:Math.min(s.maxInOneDay,5),total:5})},
  { key:'streak', icon:'🔥', name:'Streak', desc:'Rate 3 days in a row',
    calc:s=>({done:s.maxStreak>=3,current:Math.min(s.maxStreak,3),total:3})},
  { key:'onFire', icon:'🌋', name:'On Fire', desc:'Rate 7 days in a row',
    calc:s=>({done:s.maxStreak>=7,current:Math.min(s.maxStreak,7),total:7})},
  { key:'weekendWarrior', icon:'📅', name:'Weekend Warrior', desc:'Rate on 5 weekend days',
    calc:s=>({done:s.weekendCount>=5,current:Math.min(s.weekendCount,5),total:5})},

  // ---------- Seasonal ----------
  { key:'winterWarrior', icon:'❄️', name:'Winter Warrior', desc:'Rate 10 bathrooms in December–February',
    hidden:true, calc:s=>({done:s.winterCount>=10,current:Math.min(s.winterCount||0,10),total:10})},
  { key:'summerRoadTrip', icon:'🌞', name:'Summer Road Trip', desc:'Rate 10 bathrooms in June–August',
    hidden:true, calc:s=>({done:s.summerCount>=10,current:Math.min(s.summerCount||0,10),total:10})},

  // ---------- Flavour ----------
  { key:'earlyBird', icon:'🌅', name:'Early Bird', desc:'Rate before 5:00 AM',
    calc:s=>({done:s.hasEarlyBird,current:s.hasEarlyBird?1:0,total:1})},
  { key:'nightOwl', icon:'🦉', name:'Night Owl', desc:'Rate between midnight and 4:00 AM',
    calc:s=>({done:s.hasNightOwl,current:s.hasNightOwl?1:0,total:1})},
  { key:'fourSeasons', icon:'🍂', name:'Four Seasons', desc:'Rate in all four seasons — takes a year',
    hidden:true, calc:s=>({done:s.seasonCount>=4,current:Math.min(s.seasonCount||0,4),total:4})},

  /* ---------- Retired ----------
   * No longer obtainable. Kept so holders keep them: the passport reads stored unlocks, so a
   * deleted definition would quietly erase an earned stamp. `retired` hides them from "still to
   * earn" without hiding them from the people who have them. */
  { key:'halfCentury', icon:'🎯', name:'Half Century', desc:'Rate 50 bathrooms', retired:true,
    calc:s=>({done:false,current:0,total:50})},
  { key:'explorerElite', icon:'🎓', name:'Explorer Elite', desc:'Rate 250 bathrooms', retired:true,
    calc:s=>({done:false,current:0,total:250})},
  { key:'bathroomLegend', icon:'👑', name:'Bathroom Legend', desc:'Rate 500 bathrooms', retired:true,
    calc:s=>({done:false,current:0,total:500})},
  { key:'critic', icon:'⭐', name:'Critic', desc:'Give a 5-star rating', retired:true,
    calc:s=>({done:false,current:0,total:1})},
  { key:'perfectionist', icon:'✨', name:'Perfectionist', desc:'Give ten 5-star ratings', retired:true,
    calc:s=>({done:false,current:0,total:10})},
  { key:'cleanFreak', icon:'🧼', name:'Clean Freak', desc:'Give twenty-five 5-star ratings', retired:true,
    calc:s=>({done:false,current:0,total:25})},
  { key:'toughCrowd', icon:'💢', name:'Tough Crowd', desc:'Give a 1-star rating', retired:true,
    calc:s=>({done:false,current:0,total:1})},
  { key:'ironStomach', icon:'🤢', name:'Iron Stomach', desc:'Give twenty-five 1-star ratings', retired:true,
    calc:s=>({done:false,current:0,total:25})},
  { key:'hiddenGemHunter', icon:'💠', name:'Hidden Gem Hunter', desc:'Rate a spot that had fewer than 5 reviews', retired:true,
    calc:s=>({done:false,current:0,total:1})},
  { key:'gemCollector', icon:'🔷', name:'Gem Collector', desc:'Rate 5 hidden gems', retired:true,
    calc:s=>({done:false,current:0,total:5})},
];

/* The back of a stamp.
 *
 * An earned stamp showed icon, name and date, and put its criterion in a `title` attribute —
 * a hover tooltip, which does nothing at all on a phone. So the moment you earned something,
 * the app stopped telling you what you had done for it.
 *
 * A tile is about 78px across, which at legible size is roughly 50 characters. Several
 * descriptions run past that ("Make your first correction — hours, a report, or a new place"
 * is 60), so the back gets its own terse line rather than a truncated one. Kept as a map
 * rather than a field on each def so the definitions stay about the RULES. */
const STAMP_SHORT = {
  firstFlush:'1 rating', gettingStarted:'10 ratings', regular:'50 ratings',
  centuryClub:'100 ratings', hallOfFame:'500 ratings',
  fullRange:'Every star, 1–5', secondLook:'Changed a rating',
  firstWord:'1 tip', localGuide:'10 tips', storyteller:'50 tips',
  fixer:'1 correction', caretaker:'10 corrections',
  accessibilityScout:'Access at 10 stops', hoursHero:'Hours reported',
  lookout:'Safety at 10 stops', guardian:'Safety at 50 stops',
  cityHopper:'15 cities', roadWarrior:'10 states', nationwide:'25 states',
  crossCountry:'1,000 mi apart', transcontinental:'2,500 mi apart',
  vacationMode:'5 states in a week',
  chainExplorer:'15 chains', brandLoyalist:'10 of one chain',
  brandDevotee:'25 of one chain', truckStopHero:'25 travel plazas',
  trailblazer:'First ever to rate', pathfinder:'First at 25 places',
  marathon:'5 in one day', streak:'3 days running', onFire:'7 days running',
  weekendWarrior:'5 weekend days',
  winterWarrior:'10 in winter', summerRoadTrip:'10 in summer',
  earlyBird:'Before 5 AM', nightOwl:'After midnight', fourSeasons:'All four seasons',
  // retired
  halfCentury:'50 ratings', explorerElite:'250 ratings', bathroomLegend:'500 ratings',
  critic:'A 5-star rating', perfectionist:'Ten 5-stars', cleanFreak:'Twenty-five 5-stars',
  toughCrowd:'A 1-star rating', ironStomach:'Twenty-five 1-stars',
  hiddenGemHunter:'Under 5 reviews', gemCollector:'5 hidden gems',
};
function stampShort(def){ return STAMP_SHORT[def.key] || def.desc; }

/* Tap a stamp to turn it over.
 *
 * Delegated from the document because the grid is rebuilt on every passport render, so binding
 * per tile would leak listeners and miss any stamp earned since the last bind.
 *
 * Only one is face-down at a time. A wall of turned-over stamps is a wall of text with no
 * trophies left in it, and the front is the thing worth looking at. */
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('[data-stamp]');
  if(!btn) return;
  const wasOpen = btn.getAttribute('aria-pressed') === 'true';
  document.querySelectorAll('[data-stamp][aria-pressed="true"]')
    .forEach(el => el.setAttribute('aria-pressed', 'false'));
  btn.setAttribute('aria-pressed', String(!wasOpen));
  if(!wasOpen && navigator.vibrate) navigator.vibrate(8);
});


/* The four verbs from the lockup — FIND. RATE. SHARE. IMPROVE. — used as the structure of the
 * passport, the same way they label the numbers in the settings footer.
 *
 * Thirty-seven stamps in one flat grid is a wall, and nothing in it tells you what any of them
 * are FOR. Grouped, the passport answers a question it could not answer before: which kind of
 * contributor are you, and where are the gaps.
 *
 * RATE holds sixteen of the thirty-seven, which is lopsided but true — rating is the core act
 * and everything about volume, honesty, cadence and timing belongs to it. The alternative was
 * inventing groups to even the columns out, which would be a nicer chart and a worse map of
 * what the app is.
 *
 * Safety sits under SHARE rather than RATE: you are telling the next person whether to stop,
 * which is the same job a tip does. */
const STAMP_GROUPS = [
  { id:'find',    label:'Find',    blurb:'Places you have been' },
  { id:'rate',    label:'Rate',    blurb:'Bathrooms you have judged' },
  { id:'share',   label:'Share',   blurb:'What you have told others' },
  { id:'improve', label:'Improve', blurb:'The map you have fixed' },
];
const STAMP_GROUP_OF = {
  cityHopper:'find', roadWarrior:'find', nationwide:'find', crossCountry:'find',
  transcontinental:'find', vacationMode:'find', chainExplorer:'find', brandLoyalist:'find',
  brandDevotee:'find', truckStopHero:'find', trailblazer:'find', pathfinder:'find',

  firstFlush:'rate', gettingStarted:'rate', regular:'rate', centuryClub:'rate', hallOfFame:'rate',
  fullRange:'rate', secondLook:'rate', marathon:'rate', streak:'rate', onFire:'rate',
  weekendWarrior:'rate', winterWarrior:'rate', summerRoadTrip:'rate', earlyBird:'rate',
  nightOwl:'rate', fourSeasons:'rate',

  firstWord:'share', localGuide:'share', storyteller:'share', lookout:'share', guardian:'share',

  fixer:'improve', caretaker:'improve', accessibilityScout:'improve', hoursHero:'improve',

  /* Retired stamps keep a group so they sit with their own kind rather than in a bin at the
   * bottom — a Clean Freak stamp is still a rating stamp. */
  halfCentury:'rate', explorerElite:'rate', bathroomLegend:'rate', critic:'rate',
  perfectionist:'rate', cleanFreak:'rate', toughCrowd:'rate', ironStomach:'rate',
  hiddenGemHunter:'find', gemCollector:'find',
};
function stampGroup(def){ return STAMP_GROUP_OF[def.key] || 'rate'; }

const OBTAINABLE_COUNT = ACHIEVEMENT_DEFS.filter(d => !d.retired).length;

// We don't have real county data in locations.js, only addresses — so "County Collector"
// uses the city pulled from each address as a rough stand-in for "different areas visited"
// rather than an actual county. Swap this out if/when real county data gets added.
function getCityFromAddress(addr){
  if(!addr) return 'Unknown';
  const parts = addr.split(',').map(p => p.trim());
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

/* Prefer the state the data already carries.
 *
 * stateFromAddr parses "…, Albany, NY 12205" out of an address string, which works for the
 * chain datasets and fails completely for public restrooms: all 56,005 of them have an EMPTY
 * address, because OSM toilet nodes rarely carry one. What they do have is meta.state, written
 * by build-public-toilets.js from the state file each record came out of — 100% populated, and
 * read nowhere until now.
 *
 * So every geography achievement silently ignored two thirds of the map. Not because a region
 * had not downloaded — because the parser was looking in the only field these records leave
 * blank. */
/* A tiny local record of WHERE each rated location was.
 *
 * A vote stores only a locId. Resolving that to a state or a chain needs the location record,
 * and public restrooms live in region files that load on demand — so opening your passport
 * after driving somewhere else silently dropped every rating outside the loaded regions from
 * the geography and chain achievements.
 *
 * The fix is that at the moment of rating, the record IS loaded: you tapped its pin. So the two
 * fields those achievements need get copied then, keyed by locId, and the achievements read
 * this when the location itself is unavailable. No server change, no rules change, and no
 * 18 MB download to count your own history.
 *
 * Older ratings backfill themselves the next time their region happens to load. */
const RATED_META_KEY = 'br_rated_meta';
function ratedMeta(){
  try{ return JSON.parse(localStorage.getItem(RATED_META_KEY) || '{}') || {}; }catch(e){ return {}; }
}
function rememberRatedMeta(loc){
  if(!loc || !loc.id) return;
  try{
    const m = ratedMeta();
    const st = stateOf(loc);
    const entry = {};
    if(st) entry.s = st;
    if(loc.chain) entry.c = loc.chain;
    if(typeof loc.lat === 'number' && typeof loc.lng === 'number'){ entry.y = loc.lat; entry.x = loc.lng; }
    const city = (typeof getCityFromAddress === 'function') ? getCityFromAddress(loc.addr) : '';
    if(city) entry.t = city;
    if(!Object.keys(entry).length) return;
    m[loc.id] = entry;
    localStorage.setItem(RATED_META_KEY, JSON.stringify(m));
  }catch(e){ /* private mode — achievements degrade to loaded-only, as before */ }
}

function stateOf(loc){
  if(!loc) return null;
  if(loc.meta && loc.meta.state) return loc.meta.state;
  return stateFromAddr(loc.addr);
}
function stateFromAddr(addr){
  if(!addr) return null;
  let m = addr.match(/\b([A-Z]{2})\b\s*\d{5}/);
  if(m) return m[1];
  const parts = addr.split(',').map(p=>p.trim());
  m = (parts[parts.length-1]||'').match(/\b([A-Z]{2})\b/);
  return m ? m[1] : null;
}
function longestConsecutiveDayStreak(dayKeySet){
  const days = [...dayKeySet].map(x=>{const d=new Date(x);d.setHours(0,0,0,0);return d.getTime();}).sort((a,b)=>a-b);
  if(!days.length) return 0;
  let best=1, run=1;
  for(let i=1;i<days.length;i++){
    const diff = Math.round((days[i]-days[i-1])/864e5);
    if(diff===1){ run++; best=Math.max(best,run); }
    else if(diff>1){ run=1; }
  }
  return best;
}
// Achievements derive entirely from your own votes (already in myVoteCache) joined with the
// bundled location data — states, chains, cities, coordinates, and each rating's ratedAt.
// No check-in reads, and the only extra queries are the three contribution lookups below.
async function computeAchievementStats(){
  /* The IMPROVE badges are the one group that cannot be answered from votes: corrections live in
   * reports, missingReports and hourReports, keyed by author rather than by rating. Fetched once
   * and cached for the session; null when signed out, which leaves every count on the local
   * device tally exactly as it behaved before. */
  const serverImprovements = await loadServerImprovements().catch(() => null);

  /* TWO lists, because a rating and the place it was left have different availability.
   *
   * `rated` used to be the only one, and it dropped any vote whose location was not in
   * seedLocations — which holds only what has been DOWNLOADED this session. Public restrooms
   * load region by region, so someone who rated eleven places and came back without panning to
   * those regions saw a passport claiming one rating. Their own history, hidden by a caching
   * detail.
   *
   * The vote itself carries everything a COUNT needs. Only the geographic and per-chain
   * achievements need the location record, and those degrade honestly: an unloaded region
   * cannot contribute a state or a chain, but it can no longer erase the rating as well.
   *
   * locationsById rather than seedLocations.find — the latter is a linear scan of 84,000
   * records run once per vote. */
  const meta = ratedMeta();
  const ratedAll = [];      // every rating
  const rated = [];         // every rating we can place on a map, loaded or remembered
  Object.keys(myVoteCache).forEach(id => {
    const v = myVoteCache[id];
    if(!v || !(v.bathroom > 0)) return;
    const entry = { bathroom: v.bathroom, ratedAt: v.ratedAt || null, wasHiddenGem: !!v.wasHiddenGem,
                    wasFirst: !!v.wasFirst, wasChanged: !!v.wasChanged, safe: v.safe || 0 };
    ratedAll.push(entry);
    /* The live record if its region is loaded; otherwise the snapshot taken when it was rated.
     * The snapshot carries only what the achievements need, which is why it can be kept for
     * every rating without becoming a second copy of the map. */
    const live = locationsById[id];
    const m = meta[id];
    if(live) rated.push({ ...entry, loc: live });
    else if(m) rated.push({ ...entry, loc: {
      id, addr: '', chain: m.c, lat: m.y, lng: m.x,
      meta: m.s ? { state: m.s } : {}, _city: m.t } });
  });

  const bathroomRatedCount = ratedAll.length;
  const fiveStarCount = ratedAll.filter(r => r.bathroom === 5).length;
  const oneStarCount  = ratedAll.filter(r => r.bathroom === 1).length;
  const hiddenGemCount = ratedAll.filter(r => r.wasHiddenGem).length;
  const firstEverCount = ratedAll.filter(r => r.wasFirst).length;
  const changedCount   = ratedAll.filter(r => r.wasChanged).length;
  /* Full Range: how many of the five star levels you have ever used. Rewards rating across the
   * spectrum, which is the opposite of what a "give 25 one-star ratings" stamp rewards. */
  const starLevels = new Set(ratedAll.map(r => r.bathroom).filter(n => n >= 1 && n <= 5)).size;
  /* Safety answers, counted from the votes rather than a local store so they survive a new
   * device the same way ratings do. */
  const safeAnsweredCount = Object.values(myVoteCache).filter(v => v && v.safe > 0).length;

  const states = new Set(), cities = new Set(), chainCounts = {};
  rated.forEach(r => {
    const st = stateOf(r.loc); if(st) states.add(st);
    /* _city is the remembered value for a location whose record is not loaded; the parser
     * would return nothing from the empty address on a snapshot. */
    const city = r.loc._city || getCityFromAddress(r.loc.addr);
    if(city) cities.add(city);
    const ck = r.loc.chain || DEFAULT_CHAIN_KEY;
    chainCounts[ck] = (chainCounts[ck] || 0) + 1;
  });
  const maxOneChain = Object.values(chainCounts).reduce((m,n)=>Math.max(m,n), 0);

  let hasEarlyBird=false, hasNightOwl=false, hasWinter=false, hasSummer=false;
  let winterCount=0, summerCount=0;
  const seasons = new Set();
  const weekendDays = new Set(), dayCounts = {}, dayKeys = new Set();
  rated.forEach(r => {
    if(!r.ratedAt) return;                       // time-based stats need a ratedAt timestamp
    const d = new Date(r.ratedAt), h = d.getHours(), dow = d.getDay(), key = d.toDateString(), mo = d.getMonth();
    if(h < 5) hasEarlyBird = true;
    if(h >= 0 && h < 4) hasNightOwl = true;
    seasons.add(mo <= 1 || mo === 11 ? 'w' : mo <= 4 ? 'sp' : mo <= 7 ? 'su' : 'f');
    if(mo === 11 || mo === 0 || mo === 1){ hasWinter = true; winterCount++; }   // Dec–Feb
    if(mo >= 5 && mo <= 7){ hasSummer = true; summerCount++; }   // Jun–Aug
    if(dow === 0 || dow === 6) weekendDays.add(key);
    dayCounts[key] = (dayCounts[key] || 0) + 1;
    dayKeys.add(key);
  });
  const maxInOneDay = Object.values(dayCounts).reduce((m,n)=>Math.max(m,n), 0);

  let maxMilesApart = 0;                          // farthest-apart pair (n = your own ratings)
  for(let i=0;i<rated.length;i++)
    for(let j=i+1;j<rated.length;j++){
      const d = milesBetween(rated[i].loc.lat, rated[i].loc.lng, rated[j].loc.lat, rated[j].loc.lng);
      if(d > maxMilesApart) maxMilesApart = d;
    }

  // How many of your ratings include a definitive accessibility answer (yes/no) — powers the
  // Accessibility Scout badge, which nudges people at the app's biggest data gap.
  const accessibleAnsweredCount = Object.values(myVoteCache).filter(v =>
    v && v.amenities && (v.amenities.accessible === 'yes' || v.amenities.accessible === 'no')
  ).length;

  // Truck Stop Hero — ratings at the big interstate travel-center chains. Uses the single
  // canonical set; the local copy this replaced omitted travelCentersOfAmerica, so rating a TA
  // never counted toward the achievement.
  const travelPlazaCount = rated.filter(r => TRAVEL_CENTER_KEYS.has(r.loc.chain)).length;

  // Vacation Mode — most distinct states rated within any single 7-day window.
  const stateDated = rated
    .filter(r => r.ratedAt && stateOf(r.loc))
    .map(r => ({ t: r.ratedAt, st: stateOf(r.loc) }))
    .sort((a, b) => a.t - b.t);
  let maxStatesIn7Days = 0;
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  for(let i = 0; i < stateDated.length; i++){
    const w = new Set();
    for(let j = i; j < stateDated.length && stateDated[j].t - stateDated[i].t <= WEEK_MS; j++) w.add(stateDated[j].st);
    if(w.size > maxStatesIn7Days) maxStatesIn7Days = w.size;
  }

  return {
    bathroomRatedCount, fiveStarCount, oneStarCount, hiddenGemCount, accessibleAnsweredCount,
    stateCount: states.size, cityCount: cities.size,
    chainCount: Object.keys(chainCounts).length, maxOneChain,
    totalChains: Object.keys(CHAIN_REGISTRY).length,
    hasEarlyBird, hasNightOwl, hasWinter, hasSummer, weekendCount: weekendDays.size,
    winterCount, summerCount, seasonCount: seasons.size,
    firstEverCount, changedCount, starLevels, safeAnsweredCount,
    travelPlazaCount, maxStatesIn7Days,
    maxInOneDay, maxStreak: longestConsecutiveDayStreak(dayKeys), maxMilesApart,
    visitedCount: bathroomRatedCount, totalLocations: seedLocations.length,
    // Hours Hero: distinct stores reported, this device's set merged with this account's.
    // Populated by markHoursReported() locally and by loadServerImprovements() from
    // hourReports/{storeId}/submissions/{uid}.
    hoursAddedCount: countHoursReported(serverImprovements),
    // SHARE and IMPROVE in the footer creed. Derived here so the footer, the passport and any
    // future achievement all read the same number rather than each computing its own.
    tipsWrittenCount: countTipsWritten(),
    improvementCount: countImprovements(serverImprovements)
  };
}

async function loadStoredAchievements(){
  if(!isLoggedIn()) return {};   // only an account has a record, and only its owner may read it
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'achievements', getEffectiveId()));
    return snap.exists() ? (snap.data().achievements || {}) : {};
  }catch(e){
    console.error('loadStoredAchievements failed (non-fatal)', e);
    return {};
  }
}

async function saveStoredAchievements(achievements){
  if(!isLoggedIn()) return;
  try{
    const {db, doc, setDoc} = await fb();
    await setDoc(doc(db, 'achievements', getEffectiveId()), { achievements }, { merge: true });
  }catch(e){
    console.error('saveStoredAchievements failed (non-fatal)', e);
  }
}

// ---- Leaderboard ("Top raters") ---------------------------------------------------------
/* Two reads at most, once per session: leaderboard/top (both lists, kept by the rating trigger)
 * and, only if you are not on the list you are looking at, your own userStats doc.
 *
 * This existed once before and never worked: the reader shipped in July 2026, but nothing on
 * the server ever wrote the board, so it could only say "No ratings yet" and the section was
 * taken out. The counting now lives in recomputeBathroomAggregate (updateRaterStats).
 *
 * Counts are bathrooms rated, which already requires an account and being at the place, so
 * the board cannot be climbed from a couch. "This month" is New York time and starts empty
 * on the 1st, which gives a newcomer a real shot every month. */
let _lbData = null, _lbMe = undefined, _lbTab = 'month', _lbLoading = false;
function lbMonthKey(){
  const parts = new Intl.DateTimeFormat('en-US', { timeZone:'America/New_York', year:'numeric', month:'2-digit' }).formatToParts(new Date());
  return parts.find(p => p.type === 'year').value + '-' + parts.find(p => p.type === 'month').value;
}
async function loadLeaderboard(){
  const sec = document.getElementById('leaderboardSection');
  if(!sec) return;
  sec.hidden = !isLoggedIn();
  if(!isLoggedIn()) return;
  if(!_lbData && !_lbLoading){
    _lbLoading = true;
    try{
      const {db, doc, getDoc} = await fb();
      const snap = await getDoc(doc(db, 'leaderboard', 'top'));
      _lbData = snap.exists() ? (snap.data() || {}) : {};
    }catch(e){ _lbData = null; }
    _lbLoading = false;
  }
  renderLeaderboard();
}
function lbList(tab){
  if(!_lbData) return null;
  if(tab === 'all') return Array.isArray(_lbData.all) ? _lbData.all : [];
  const m = _lbData.month;
  return (m && m.key === lbMonthKey() && Array.isArray(m.list)) ? m.list : [];
}
async function renderLeaderboard(){
  const listEl = document.getElementById('leaderboardList');
  const youEl = document.getElementById('leaderboardYou');
  if(!listEl) return;
  document.querySelectorAll('#leaderboardSection [data-lb]').forEach(b => {
    const on = b.dataset.lb === _lbTab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
  });
  const list = lbList(_lbTab);
  if(list === null){ listEl.innerHTML = '<div class="lb-empty">The leaderboard is unavailable right now.</div>'; if(youEl) youEl.innerHTML = ''; return; }
  const me = (displayNameFor() || '').toLowerCase();
  const word = n => n === 1 ? '1 rating' : `${n} ratings`;
  const rank = i => i < 3 ? `<span class="lb-medal lb-medal-${i + 1}">${i + 1}</span>` : `<span class="lb-rank">${i + 1}</span>`;
  listEl.innerHTML = list.length
    ? list.slice(0, 10).map((e, i) => {
        const mine = String(e.n || '').toLowerCase() === me;
        return `<div class="lb-row${mine ? ' lb-mine' : ''}">${rank(i)}<span class="lb-name">${escapeHtml(e.n || '')}${typeof supporterBadge === 'function' ? supporterBadge(e.n) : ''}</span><span class="lb-count">${word(e.c)}</span></div>`;
      }).join('')
    : `<div class="lb-empty">${_lbTab === 'month' ? 'Nobody has rated a bathroom yet this month. The first one to rate tops the board.' : 'No ratings yet.'}</div>`;
  if(!youEl) return;
  youEl.innerHTML = '';
  if(list.slice(0, 10).some(e => String(e.n || '').toLowerCase() === me)) return;
  if(_lbMe === undefined){
    _lbMe = null;
    try{
      const {db, doc, getDoc} = await fb();
      const snap = await getDoc(doc(db, 'userStats', getEffectiveId()));
      _lbMe = snap.exists() ? snap.data() : null;
    }catch(e){ _lbMe = null; }
  }
  const n = !_lbMe ? 0 : _lbTab === 'all' ? (_lbMe.count || 0) : (_lbMe.month === lbMonthKey() ? (_lbMe.monthCount || 0) : 0);
  const pos = list.findIndex(e => String(e.n || '').toLowerCase() === me);
  youEl.innerHTML = `<div class="lb-row lb-mine lb-you"><span class="lb-rank">${pos >= 0 ? pos + 1 : '&ndash;'}</span><span class="lb-name">You</span><span class="lb-count">${word(n)}</span></div>` +
    (n === 0 ? `<div class="lb-hint">Rate a bathroom you've used to get on the board.</div>` : '');
}
document.getElementById('leaderboardSection')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-lb]');
  if(!b || b.dataset.lb === _lbTab) return;
  _lbTab = b.dataset.lb;
  track('leaderboard_tab', { tab: _lbTab });
  renderLeaderboard();
});
/* A new rating changes your own numbers, so the next look re-reads them (still once). */
function leaderboardDirty(){ _lbData = null; _lbMe = undefined; }

function showAchievementToast(def){
  const toast = document.createElement('div');
  toast.className = 'achievement-toast';
  toast.innerHTML = `<div class="achievement-toast-icon">${def.icon}</div><div><div class="achievement-toast-title">${def.title || 'Achievement unlocked!'}</div><div class="achievement-toast-name">${def.name}</div></div>`;
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 400);
  }, 3500);
}

async function checkAndUnlockAchievements(){
  const stats = await computeAchievementStats();
  const stored = await loadStoredAchievements();
  let changed = false;
  const results = {};

  ACHIEVEMENT_DEFS.forEach(def => {
    const calc = def.calc(stats);
    const prior = stored[def.key];
    const wasUnlocked = !!(prior && prior.unlocked);
    let unlockedAt = prior && prior.unlockedAt;

    if(calc.done && !wasUnlocked){
      unlockedAt = Date.now();
      stored[def.key] = { unlocked: true, unlockedAt };
      changed = true;
      showAchievementToast(def);
    } else if(!stored[def.key]){
      stored[def.key] = { unlocked: calc.done };
    }

    results[def.key] = { ...def, unlocked: calc.done, unlockedAt: calc.done ? unlockedAt : null, current: calc.current, total: calc.total, revealed: calc.revealed };
  });

  if(changed) await saveStoredAchievements(stored);
  renderBathroomPassport(stats, results);
  try{ updateSkinUnlocks(stats); }catch(e){ console.warn('skin unlock check failed', e); }
  return { results, stats };
}

function renderBathroomPassport(stats, results){
  const container = document.getElementById('bathroomPassportBody');
  if(!container) return;
  const pct = stats.totalLocations > 0 ? ((stats.visitedCount / stats.totalLocations) * 100).toFixed(1) : '0.0';
  const unlockedCount = Object.values(results).filter(r => r.unlocked).length;
  /* Published for the settings sheet's header chip. Computed here anyway, and reaching into this
   * function's locals from outside would be worse than handing the number over deliberately. */
  ssStampCount = unlockedCount;
  ssCreedStats = {
    rated: stats.bathroomRatedCount,
    tips:  stats.tipsWrittenCount,
    fixes: stats.improvementCount,
  };
  /* The card's reverse. Filled from the same stats object the front and the achievements use,
   * so the two faces can never disagree about the same number. */
  const setBack = (id, v) => { const el = document.getElementById(id); if(el) el.textContent = v; };
  setBack('pbRated',  stats.bathroomRatedCount);
  setBack('pbStates', stats.stateCount);
  setBack('pbCities', stats.cityCount);
  setBack('pbChains', stats.chainCount);
  setBack('pbStreak', stats.maxStreak);
  setBack('pbMiles',  Math.round(stats.maxMilesApart));
  const note = document.getElementById('pbNote');
  if(note){
    /* One line that reads like a sentence rather than a seventh tile — and it says nothing at
     * all until there is something true to say, since "0 states, 0 miles" is a worse greeting
     * for a new account than silence. */
    note.textContent = stats.bathroomRatedCount === 0
      ? 'Rate your first bathroom and it will show up here.'
      : `${unlockedCount} of ${OBTAINABLE_COUNT} stamps collected.`;
  }
  if(typeof ssSyncIdentity === 'function' && !document.getElementById('settingsSheet')?.hidden) ssSyncIdentity();

  /* Progress is stamps collected, not percent of the map.
   *
   * It used to show visited/totalLocations, which is a share of 28,074 — that reads "0.0%
   * complete" after three ratings and will keep reading 0.0% for years. Technically true, and a
   * discouraging first thing to see in your own passport. Stamps are finite and finishable, so
   * they are the number worth putting at the top; the map count stays below as context. */
  const stampPct = OBTAINABLE_COUNT ? (unlockedCount / OBTAINABLE_COUNT) * 100 : 0;
  const issued = (() => {
    const u = window.__currentUser;
    const t = u && u.metadata && u.metadata.creationTime ? new Date(u.metadata.creationTime) : null;
    return t && !isNaN(t) ? t.toLocaleDateString(undefined, { month:'short', year:'numeric' }) : '—';
  })();

  const setTxt = (id, v) => { const e = document.getElementById(id); if(e) e.textContent = v; };
  setTxt('dpName', displayNameFor() || 'You');
  if(typeof applyOwnSupporterBadge === 'function') applyOwnSupporterBadge();
  setTxt('dpIssued', issued);
  setTxt('dpStamps', `${unlockedCount} / ${OBTAINABLE_COUNT}`);
  setTxt('dpRated', stats.bathroomRatedCount);

  /* The bar is a seam on the card, above the flip strip — progress belongs to the document, not
   * to a block floating between the card and the stamps. What used to sit here repeated STAMPS
   * 4/35 from the card immediately below it, and reintroduced "places visited · 0.0%" — the
   * number dropped from the headline for being discouraging — as a footnote. */
  const bar = document.getElementById('dpProgress');
  const fill = document.getElementById('dpProgressFill');
  if(fill) fill.style.width = Math.min(100, stampPct) + '%';
  if(bar){
    bar.setAttribute('aria-valuenow', String(Math.round(stampPct)));
    // Screen readers get the counts, since the bar alone conveys nothing to them.
    bar.setAttribute('aria-valuetext', `${unlockedCount} of ${OBTAINABLE_COUNT} stamps collected`);
  }
  /* Stamps inked on the passport card itself — the newest first, up to seven, each slightly
   * rotated like a real passport stamp, with "+N" for the rest. The full wall with dates and how
   * each was earned stays below; this is the card saying where you have been at a glance. */
  const strip = document.getElementById('dpStampStrip');
  if(strip){
    const earned = ACHIEVEMENT_DEFS.filter(d => results[d.key] && results[d.key].unlocked)
      .sort((a, b) => (results[b.key].unlockedAt || 0) - (results[a.key].unlockedAt || 0));
    const MAX = 7, tilts = [-8, 5, -3, 7, -6, 3, -4];
    strip.innerHTML = earned.slice(0, MAX).map((d, i) =>
      `<span class="dp-stamp" role="listitem" style="--tilt:${tilts[i % tilts.length]}deg" title="${escapeHtml(d.name || '')}" aria-label="${escapeHtml(d.name || 'Stamp')}">${d.icon}</span>`).join('')
      + (earned.length > MAX ? `<span class="dp-stamp dp-stamp-more" role="listitem" aria-label="${earned.length - MAX} more stamps">+${earned.length - MAX}</span>` : '');
    strip.hidden = !earned.length;
  }
  container.innerHTML = '';
  try{ renderRecentStops(); }catch(e){}

  const listEl = document.getElementById('achievementsList');
  if(listEl){
    /* Order: earned first, in the order you earned them, then the ones you are closest to.
     *
     * The list was in a fixed thematic order — milestones, chains, geography, dedication,
     * data-help, hidden. That order tells you how the set was DESIGNED, which is of no use to
     * someone opening their own passport: what they earned last is buried in the middle, and the
     * one they are two ratings away from is indistinguishable from the one needing five hundred.
     *
     *   1. unlocked, oldest first — reads as a history of what you have done
     *   2. locked, by how close you are — the next one to chase is at the top of what is left
     *   3. still-hidden trophies last, since a masked card sorts on nothing meaningful
     *
     * Achievements unlocked before unlockedAt was recorded have no date. They sort as oldest,
     * which is true: they were earned before we started keeping track. */
    const ordered = ACHIEVEMENT_DEFS.slice().sort((a, b) => {
      const ra = results[a.key], rb = results[b.key];
      const tiered = (d, r) => Array.isArray(d.tiers) && r.revealed;
      const secretA = a.hidden && !ra.unlocked && !tiered(a, ra);
      const secretB = b.hidden && !rb.unlocked && !tiered(b, rb);

      const rank = (r, secret) => r.unlocked ? 0 : (secret ? 2 : 1);
      const diff = rank(ra, secretA) - rank(rb, secretB);
      if(diff !== 0) return diff;

      if(ra.unlocked && rb.unlocked) return (ra.unlockedAt || 0) - (rb.unlockedAt || 0);

      if(!secretA && !secretB){
        // Fraction complete, descending. total can be 1 for a binary achievement, which lands at
        // 0 and sorts below anything with real partial progress — correct: you have not started.
        const frac = (r) => (r.total > 0 ? (r.current || 0) / r.total : 0);
        const f = frac(rb) - frac(ra);
        if(f !== 0) return f;
      }
      // Stable tail: fall back to the designed order so the list never reshuffles arbitrarily.
      return ACHIEVEMENT_DEFS.indexOf(a) - ACHIEVEMENT_DEFS.indexOf(b);
    });

    /* Earned achievements render as STAMPS, locked ones stay as rows.
     *
     * The two are not the same kind of thing. An earned one is a trophy — you already know what
     * it was for, and what you want is to see it. A locked one is an instruction: a stamp reading
     * "GEM COLLECTOR" tells you nothing about how to get it, and the description is the entire
     * point of showing it at all.
     *
     * Eight stamps fit where three rows did, so the earned ones stop being a scroll. The order
     * computed above still holds within each group. */
    const earned = ordered.filter(d => results[d.key].unlocked);
    const rest   = ordered.filter(d => !results[d.key].unlocked);

    // Deterministic tilt from the key, not the index: a stamp must not jump to a new angle
    // because an earlier one was unlocked. Real stamps land where they land and stay.
    const tilt = (key) => {
      let h = 0;
      for(let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) & 0xffff;
      return (((h % 100) / 100) * 5 - 2.5).toFixed(2);   // -2.5deg … +2.5deg
    };

    const stampHtml = (def) => {
      const r = results[def.key];
      const d = r.unlockedAt ? new Date(r.unlockedAt) : null;
      // Short date in a document hand: "22 JUL 26", not "7/22/2026".
      const dateStr = d ? d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'2-digit' }).toUpperCase() : '';
      /* A button, not a div: it is tappable, so it has to be reachable by keyboard and
       * announced as a control. aria-label carries the whole thing for a screen reader, which
       * never sees the flip at all. */
      return `<button type="button" class="stamp${def.retired ? ' stamp-retired' : ''}" style="--tilt:${tilt(def.key)}deg"
        data-stamp="${def.key}" aria-pressed="false"
        aria-label="${escapeHtml(def.name)} — ${escapeHtml(stampShort(def))}${dateStr ? ', earned ' + dateStr : ''}${def.retired ? ', retired' : ''}">
        <span class="stamp-face stamp-front">
          <span class="stamp-ico" aria-hidden="true">${def.icon}</span>
          <span class="stamp-name">${escapeHtml(def.name)}</span>
          ${dateStr ? `<span class="stamp-date">${dateStr}</span>` : ''}
        </span>
        <span class="stamp-face stamp-back">
          <span class="stamp-how">${escapeHtml(stampShort(def))}</span>
          ${def.retired ? '<span class="stamp-tag">retired</span>' : ''}
        </span>
      </button>`;
    };

    /* Retired stamps are unobtainable, so listing them under "Still to earn" would be an
     * instruction nobody can follow. They still render as earned for anyone holding one. */
    const rowHtml = (def) => {
      const r = results[def.key];
      // A tiered achievement (Hours Hero) reveals after its first milestone and then shows a
      // rolling bar, unlike binary hidden trophies which stay masked until fully earned.
      const tiered = Array.isArray(def.tiers);
      const secret = def.hidden && !(tiered && r.revealed);
      const icon = secret ? '❓' : def.icon;
      const name = secret ? 'Hidden Trophy' : def.name;
      const desc = secret ? 'Keep exploring to reveal this one.' : def.desc;
      const progressStr = (!secret && r.total > 1) ? `${r.current} / ${r.total}` : '';
      return `<div class="achievement-card locked${secret ? ' hidden-trophy' : ''}">
        <div class="achievement-icon">${icon}</div>
        <div class="achievement-info">
          <div class="achievement-name">${escapeHtml(name)}</div>
          <div class="achievement-desc">${escapeHtml(desc)}</div>
          ${progressStr ? `<div class="achievement-progress">${progressStr}</div>` : ''}
        </div>
      </div>`;
    };

    /* The stamps you hold stay together, directly under the card.
     *
     * An earlier pass split them into the four verb sections, which put the collection in four
     * piles and buried the reward under the roadmap. A passport is a page of stamps; that IS
     * the thing worth looking at, and it should read as one wall.
     *
     * The verbs group what is LEFT, which is where grouping actually helps — it turns a list of
     * thirty-odd unearned trophies into "you have done nothing under SHARE", which is a far
     * more useful thing to learn than the alphabetical order they used to sit in. */
    const todoCount = rest.filter(d => !d.retired).length;
    const sections = STAMP_GROUPS.map(g => {
      const mine = earned.filter(d => stampGroup(d) === g.id);
      const left = rest.filter(d => stampGroup(d) === g.id && !d.retired);
      if(!left.length) return '';
      /* The count still reports the whole group, earned included — "1/12" is the useful number
       * even in a section that only lists the eleven you have not got. */
      return `<div class="stamp-group">
        <div class="sg-head">
          <span class="sg-verb">${g.label}</span>
          <span class="sg-blurb">${escapeHtml(g.blurb)}</span>
          <span class="sg-count">${mine.length}/${mine.length + left.length}</span>
        </div>
        <div class="sg-left">${left.map(rowHtml).join('')}</div>
      </div>`;
    }).join('');

    listEl.innerHTML =
      (earned.length ? `<div class="stamp-grid">${earned.map(stampHtml).join('')}</div>` : '')
      /* Not-yet-earned stamps fold away. They used to be listed in full under the earned ones —
       * a long scroll of locked rows between someone and the bottom of their own passport.
       * Closed by default; opening it is remembered on this device. */
      + (sections ? `<details class="stamp-todo-wrap"${(() => { try{ return localStorage.getItem('brTodoOpen') === '1' ? ' open' : ''; }catch(e){ return ''; } })()}>` +
          `<summary class="plate stamp-todo"><span>${earned.length ? 'Still to earn' : 'Collect your first'} <b class="todo-count">${todoCount}</b></span><i></i><svg class="todo-chev" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></summary>` +
          `${sections}</details>` : '');
    listEl.querySelector('.stamp-todo-wrap')?.addEventListener('toggle', (e) => {
      try{ localStorage.setItem('brTodoOpen', e.target.open ? '1' : '0'); }catch(_){}
    });
    if(typeof applyOwnSupporterBadge === 'function') applyOwnSupporterBadge();
  }
}

// Simple personal progress — how many of the total locations you've rated, no tiers/gamification
function updateMyProgressBadge(){
  const el = document.getElementById('myProgressBadge');
  if(!el) return;
  let count = 0;
  for(const id in myVoteCache){
    const v = myVoteCache[id];
    if(v && (v.store > 0 || v.bathroom > 0)) count++;
  }
  const total = seedLocations.length;
  const remaining = total - count;
  el.textContent = count === 0
    ? `📍 0 of ${total} Shops rated — ${total} to go`
    : `📍 ${count} of ${total} Shops rated — ${remaining} to go`;
  refreshStatTicker();
}

// Auto-rotating ticker — cycles through whichever stat pills currently have content, one at
// a time, instead of requiring a manual horizontal swipe to see them all.
let statTickerIndex = 0;
let statTickerInterval = null;
function refreshStatTicker(){
  const pills = ['myProgressBadge', 'weeklyRecap', 'mostRecentBadge']
    .map(id => document.getElementById(id))
    .filter(el => el && el.textContent.trim() !== '');
  pills.forEach(el => el.classList.remove('ticker-active'));
  const row = document.getElementById('statPillRow');
  // Tells the CSS to show one at a time. Set here rather than in the markup so a failure to run
  // this leaves every pill visible instead of hiding the lot.
  if(row) row.classList.toggle('ticking', pills.length > 0);
  if(pills.length === 0) return;
  if(statTickerIndex >= pills.length) statTickerIndex = 0;
  pills[statTickerIndex].classList.add('ticker-active');

  if(statTickerInterval) clearInterval(statTickerInterval);
  if(pills.length > 1){
    statTickerInterval = setInterval(() => {
      const activePills = ['myProgressBadge', 'weeklyRecap', 'mostRecentBadge']
        .map(id => document.getElementById(id))
        .filter(el => el && el.textContent.trim() !== '');
      if(activePills.length === 0) return;
      activePills.forEach(el => el.classList.remove('ticker-active'));
      statTickerIndex = (statTickerIndex + 1) % activePills.length;
      activePills[statTickerIndex].classList.add('ticker-active');
    }, 4000);
  }
}

// Highlights whichever location was rated most recently, anywhere on the map
// Shows the genuinely most-recently-rated location ANYWHERE (not just pins loaded this session).
// One cheap query — the newest ten activity entries — so it reflects real
// site-wide activity on page load and signals the app is alive. Cached for the session.
let _mostRecentLoaded = false;
async function updateMostRecentBadge(){
  const el = document.getElementById('mostRecentBadge');
  if(!el || _mostRecentLoaded) return;
  try{
    const {db, doc, getDoc} = await fb();
    const candidates = (await communityRecent()).items || [];
    /* Only credit a rating the location actually shows.
     *
     * The recent list comes from a side record, written by the client after the vote. If the vote is
     * later gone, or the aggregate never picked it up, the entry lingers — and the ticker said
     * "amanda rated Stewart's Shops · Selkirk" while that very card said "No ratings yet". One
     * public aggregate read per candidate (at most five, usually one) makes the two agree: an
     * entry whose location has no counted overall rating is skipped for the next newest. */
    let rec = null;
    for(const c of candidates){
      if(!c || !c.l) continue;
      try{
        const a = await getDoc(doc(db, 'aggregates', fsId(c.l)));
        if(a.exists() && (a.data().bathroomCount || 0) > 0){ rec = { locId: c.l, username: c.n, ts: c.d }; break; }
      }catch(e){ /* unreadable — treat as unverified and keep looking */ }
    }
    if(!rec || !rec.locId){ el.textContent = ''; refreshStatTicker(); return; }
    if(!locationsById[rec.locId] && !isLazyCafeId(rec.locId)) await whenStoresLoaded(30000);
    const loc = locationsById[rec.locId];
    /* Brand and town, not the street.
     *
     * This read the location NAME, which for most records is a street — "Watervliet Shaker Rd,
     * Colonie" tells a stranger nothing. A chain they recognise in a town they know does, and it
     * is the pairing that says whether this is worth a tap. City/state come from the record where
     * present, otherwise from the address, which is formatted "123 Main St, Albany, NY 12205". */
    const chainName = loc && CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : null;
    const place = (() => {
      if(!loc) return '';
      const city = loc.city ?? (loc.address && loc.address.city);
      const st = loc.state ?? (loc.address && loc.address.state);
      if(city && st) return `${city}, ${st}`;
      const parts = String(loc.addr || '').split(',').map(x => x.trim()).filter(Boolean);
      // "…, Albany, NY 12205" -> "Albany, NY". Drop any trailing ZIP.
      if(parts.length >= 3) return `${parts[parts.length - 2]}, ${parts[parts.length - 1].replace(/\s*\d{5}(-\d{4})?$/, '')}`;
      return '';
    })();
    const headline = [chainName || (loc && loc.n) || 'a bathroom', place].filter(Boolean).join(' · ');
    /* innerHTML, so the arrow can be an svg. The arrow appears ONLY when the tap actually goes
     * somewhere — the marker has to be on the map for zoomToMarker to work — so it is a promise
     * rather than decoration. escapeHtml because a location name is data, not markup. */
    const tappable = !!(loc && markers[loc.id]);
    /* Credit the rater. logActivity has always written `username` onto the entry — its own
     * comment says it does so "so the header ticker can credit them without a second read" —
     * but nothing here ever read it back, so every rating in the ticker was anonymous while the
     * handle sat unused on the document.
     *
     * Optional by design: entries written before sign-in existed, or by someone who never chose
     * a handle, carry no username and simply read as they did before rather than showing a
     * placeholder. */
    const who = rec.username ? String(rec.username).slice(0, 40) : '';
    try{ await supportersReady; }catch(e){}
    const credit = who ? `${escapeHtml(who)}${supporterBadge(who)} rated` : 'Just rated:';
    el.innerHTML = `${credit} ${escapeHtml(headline)} — ${ratedAgo(rec.ts)}`
      + (tappable ? ` ${ico('arrow')}` : '');
    el.classList.toggle('is-tappable', tappable);
    _mostRecentLoaded = true;   // lock only after a real, successful write
    if(loc && markers[loc.id]) el.onclick = () => zoomToMarker(markers[loc.id]);
    refreshStatTicker();
  }catch(e){
    // If the query fails, leave the badge empty rather than break the ticker.
    _mostRecentLoaded = false;   // allow a retry next call
    el.textContent = '';
    refreshStatTicker();
  }
}

/* Verified visit — you must be at a location to rate it.
 *
 * This used to be one flat 0.3 miles with no recorded reason. Measured against the real dataset,
 * 0.3 leaves 26.6% of locations with at least one OTHER pin inside the radius (37 others at the
 * worst spot in Manhattan), so a quarter of the map could be rated from across the street. But
 * tightening it blindly is worse: GPS indoors is bad, and a 100m error standing inside a store
 * with a metal roof is ordinary, so a tight fixed radius tells someone they are not at a place
 * they are visibly standing in.
 *
 * So scale it to how good the fix actually is. The browser already reports accuracy in metres —
 * it costs nothing to read, and it is the difference between "we know where you are" and "we
 * think you are somewhere in this neighbourhood".
 *
 *   accuracy <= 107m   ->  0.1 mi (161m), tight enough to tell neighbouring stores apart
 *   107m to 322m       ->  accuracy x 1.5, scaling with how uncertain the fix is
 *   worse, or absent   ->  0.3 mi (483m), exactly the previous behaviour
 *
 * 107m is where accuracy x 1.5 first exceeds the 0.1 mi floor; 322m is where it hits the 0.3
 * ceiling. Neither is a chosen number — they fall out of the floor, the ceiling and the
 * multiplier, which are the three things actually worth arguing about.
 *
 * The ceiling stays at 0.3 deliberately: beyond that the geofence stops meaning anything, and
 * "your GPS is too poor to confirm you are here" is a more honest answer than a rating attached
 * to the wrong building. */
const VERIFY_RADIUS_MILES = 0.3;          // ceiling, and the fallback when accuracy is unknown
const VERIFY_RADIUS_MIN_MILES = 0.1;      // floor for a good fix
const METRES_PER_MILE = 1609.34;

function verifyRadiusMiles(accuracyMetres){
  if(typeof accuracyMetres !== 'number' || !isFinite(accuracyMetres) || accuracyMetres <= 0)
    return VERIFY_RADIUS_MILES;
  const scaled = (accuracyMetres * 1.5) / METRES_PER_MILE;
  return Math.min(VERIFY_RADIUS_MILES, Math.max(VERIFY_RADIUS_MIN_MILES, scaled));
}

// ---------- Out of order — two-phase lifecycle (v2.6) ----------
// State is DERIVED from the out-of-order report timestamps for a location, so it decays on its own
// with no server cron. Given the list of report timestamps (ms) within the current cycle:
//   • Soft phase (one person): a note on both cards. Rating stays, Bathroom Now still offers it.
//   • Hard phase (OOO_CONFIRM people): rating suppressed, ⚠️ marker, Bathroom Now skips.
//   • Cleared: past 24h from the newest report.
// One report used to be enough to hide a place for 12 hours, so a single mistaken tap, or one
// account going down a street, could steer everyone away from restrooms that work (Dec 29 2026).
// The server keeps one entry per person, so reporting twice never confirms yourself.
const OOO_CONFIRM  = 2;
const OOO_TOTAL_MS = 24 * 3600 * 1000;

// reports: one entry per person, {ts} or ms numbers. Returns {phase:'hard'|'soft'|'none', since, reportCount}.
function oooStatus(reports, now){
  now = now || Date.now();
  const ts = (reports || []).map(r => (typeof r === 'number' ? r : r.ts)).filter(Boolean);
  if(!ts.length) return { phase: 'none', reportCount: 0 };
  // Only reports within the total window count toward the current cycle.
  const active = ts.filter(t => now - t < OOO_TOTAL_MS).sort((a, b) => b - a);
  if(!active.length) return { phase: 'none', reportCount: 0 };
  return { phase: active.length >= OOO_CONFIRM ? 'hard' : 'soft', since: active[0], reportCount: active.length };
}

/* Which reports still stand is worked out on the server now (standingOoo in functions/derived.js: one
 * per person, your own "it works" takes yours back, someone else's needs as many people as reported it,
 * an admin's ends them all). public/ooo is one
 * small document for the whole map, {l: {place: [times]}}, times to ten minutes and no names, shared by
 * the place card and Bathroom Now. */
const oooCache = {};
const OOO_FRESH_MS = 60000;
let _oooDoc = null;
async function oooSummary(fresh){
  if(!fresh && _oooDoc && Date.now() - _oooDoc.at < OOO_FRESH_MS) return _oooDoc.l;
  if(isOffline()) throw new Error('offline');
  const {db, doc, getDoc} = await fb();
  const snap = await getDoc(doc(db, 'public', 'ooo'));
  if(!snap.exists()) throw new Error('no out-of-order summary');       // can't tell, which is not the same as none
  _oooDoc = { l: snap.data().l || {}, at: Date.now() };
  return _oooDoc.l;
}
const oooTimes = (l, id) => (Array.isArray(l[fsId(id)]) ? l[fsId(id)] : []).filter(t => typeof t === 'number' && t <= Date.now() + 60000);
async function loadOoo(locId){
  try{
    oooCache[locId] = oooTimes(await oooSummary(), locId);
    refreshOooTop({ id: locId });
    return oooCache[locId];
  }catch(e){ console.error('loadOoo failed', e); return []; }
}
/* After your own report or "it works": the summary follows within a few seconds, so look again a few
 * times. If it is slow, a report still counts here at once. */
async function settleOoo(locId, reported){
  const before = JSON.stringify(oooCache[locId] || []);
  for(let i = 0; i < 5; i++){
    await new Promise(r => setTimeout(r, i ? 1200 : 700));
    try{ await oooSummary(true); }catch(e){ continue; }
    if(JSON.stringify(oooTimes(_oooDoc.l, locId)) !== before) return;
  }
  if(reported && _oooDoc && !oooTimes(_oooDoc.l, locId).length) _oooDoc.l[fsId(locId)] = [Date.now()];
}

async function reportOutOfOrder(loc){
  const {db, collection, addDoc} = await fb();
  await addDoc(collection(db, 'outOfOrder'), {
    locId: loc.id, locName: loc.n, lat: loc.lat, lng: loc.lng,
    reporterId: (window.__currentUser && window.__currentUser.uid) || getClientId(),
    ts: Date.now(), cleared: false
  });
  track('correction', { action:'out_of_order', outcome:'saved' });
  await settleOoo(loc.id, true);
}

async function clearOutOfOrder(loc){
  const {db, collection, addDoc} = await fb();
  await addDoc(collection(db, 'outOfOrder'), {
    locId: loc.id, reporterId: (window.__currentUser && window.__currentUser.uid) || getClientId(),
    ts: Date.now(), cleared: true
  });
  track('correction', { action:'working_again', outcome:'saved' });
  await settleOoo(loc.id, false);
}
let lastKnownPos = null; // cached briefly so every star tap doesn't re-prompt GPS

/* What to say while the position is being taken.
 *
 * Offline this can take half a minute, because there is no network assistance to speed up a GPS
 * fix. "Checking you're nearby…" with no further explanation reads as a hang, and someone in a
 * dead zone with 19% battery will assume the app is broken and close it — losing the answer
 * they were about to give. Naming the wait costs nothing and buys the patience it needs. */
function nearbyWaitNote(){
  return isOffline()
    ? "Checking you're nearby… this takes longer with no signal"
    : "Checking you're nearby…";
}

function getVerifiedPosition(){
  const now = Date.now();
  if(lastKnownPos && (now - lastKnownPos.ts) < 5 * 60 * 1000){
    return Promise.resolve(lastKnownPos);
  }
  return new Promise((resolve) => {
    if(!navigator.geolocation){ resolve(null); return; }
    const onOk = (pos) => {
      // accuracy is metres, 68% confidence, and the browser gives it for free. Keeping it lets
      // verifyNearby scale the geofence to how good the fix actually is.
      lastKnownPos = { lat: pos.coords.latitude, lng: pos.coords.longitude,
                       accuracy: (typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null),
                       ts: Date.now() };
      resolve(lastKnownPos);
    };
    /* Offline needs longer, and needs a second attempt.
     *
     * GPS itself works fine with no signal — satellites do not care. What disappears is the
     * network assistance that normally makes a fix nearly instant, so a cold start can take
     * thirty seconds or more. A 10-second high-accuracy timeout therefore fails almost every
     * time in a dead zone, and the failure blocks the write before the offline queue can ever
     * hold it. The queue was useless behind a gate that could not open.
     *
     * So: offline gets a longer window, and a high-accuracy miss falls back to a coarse fix
     * rather than giving up. A coarse fix is enough — verifyNearby already widens the radius to
     * match the accuracy it is given, so a poor position is handled honestly rather than
     * treated as no position at all. */
    const offline = isOffline();
    navigator.geolocation.getCurrentPosition(
      onOk,
      () => {
        if(!offline){ resolve(null); return; }
        navigator.geolocation.getCurrentPosition(onOk, () => resolve(null),
          { enableHighAccuracy: false, timeout: 20000, maximumAge: 15 * 60 * 1000 });
      },
      { enableHighAccuracy: true, timeout: offline ? 30000 : 10000 }
    );
  });
}

/* Why the check failed, in the user's terms.
 *
 * "You need to be at this stop" is wrong and infuriating when someone is standing inside the
 * building — which happens, because GPS indoors is bad. If the fix is too coarse to place them,
 * say THAT instead: the remedy is stepping outside, not walking closer. Your tester hit this at
 * a Cumberland Farms and there was no way to tell the two cases apart. */
function verifyFailMessage(v){
  if(!v || v.reason === 'no-location')
    return '📍 Turn on location to confirm you are here.';
  if(typeof v.accuracy === 'number' && v.accuracy > 150 && v.distance <= 0.5)
    return '📍 Your location is only accurate to about ' + Math.round(v.accuracy) +
           'm right now — step outside and try again.';
  return '📍 You need to be at this stop to do that.';
}

async function verifyNearby(loc, opts){
  opts = opts || {};
  /* Admins answer from anywhere.
   *
   * The geofence exists so a rating means "I was there", and that reasoning does not change for
   * an admin — what changes is that an admin correcting bad data already knows the place and
   * cannot always drive back to prove it. The alternative was the amenityOverrides path, which
   * writes to a different collection, does not trigger the aggregate recompute, and renders no
   * badge at all. One narrow exemption is less machinery and less to go wrong than a parallel
   * authority system.
   *
   * OPT-IN PER CALLER, and deliberately not granted to the star rating. Correcting "this has two
   * private restrooms" is stating a fact you know; giving it four stars from ninety miles away
   * is inventing an opinion about a visit that did not happen. The exemption covers facts —
   * amenities, hours, out-of-order — and stops there.
   *
   * The vote is otherwise completely ordinary: same document, same rules, same recompute, and it
   * counts as ONE report like anyone else's until other people agree. No special badge, because
   * an admin who was there last week is exactly as reliable as anyone else who was.
   *
   * Worth being clear that this is a CLIENT-side gate and always was — the rules never checked
   * position, so anyone determined could already bypass it. This does not weaken a defence; it
   * makes an existing one skippable for the account that maintains the data. */
  if(opts.allowAdmin && window.__isAdmin) return { ok: true, admin: true, distance: 0, radius: 0, accuracy: 0 };
  /* opts.recentStopMs: the caller accepts a recent stop here instead of being here now (see
   * "Rate it later"). Checked only after the live check fails, so someone who IS there is
   * recorded as being there again rather than coasting on an old stop. */
  const viaStop = (res) => {
    const s = opts.recentStopMs ? recentStopFor(loc.id, opts.recentStopMs) : null;
    return s ? { ...res, ok: true, viaStop: true, stopAt: s.last } : res;
  };
  const pos = await getVerifiedPosition();
  if(!pos) return viaStop({ ok: false, reason: 'no-location' });
  const dist = milesBetween(pos.lat, pos.lng, loc.lat, loc.lng);
  const radius = verifyRadiusMiles(pos.accuracy);
  // `radius` and `accuracy` come back so the caller can say WHICH failure this was: too far, or
  // a fix too poor to tell. Those need different wording — one is "go closer", the other is
  // "step outside".
  const res = { ok: dist <= radius, distance: dist, radius, accuracy: pos.accuracy };
  if(res.ok){ try{ recordStop(loc.id, 'did'); }catch(e){} return res; }
  return viaStop(res);
}

// Transient rating messages (checking / distance errors) are shown OVER the star row via a
// .rate-flash overlay, so the popup card never changes height. Error messages auto-fade back
// to the stars after a few seconds.
const _rateFlashTimers = {};
function showFlash(locId, type, msg, autohideMs, isError){
  const el = document.getElementById('flash-' + type + '-' + locId);
  if(!el) return;
  clearTimeout(_rateFlashTimers[type + locId]);
  el.textContent = msg;
  el.classList.toggle('err', !!isError);
  el.classList.add('show');
  if(autohideMs > 0){
    _rateFlashTimers[type + locId] = setTimeout(() => el.classList.remove('show'), autohideMs);
  }
}
function hideFlash(locId, type){
  const el = document.getElementById('flash-' + type + '-' + locId);
  if(!el) return;
  clearTimeout(_rateFlashTimers[type + locId]);
  el.classList.remove('show');
}

/* Redraw the rating block in place and rebind, so answering one dimension advances to the next
 * without closing and reopening the popup under someone. Only this block is replaced — the rest
 * of the card, including anything the person has scrolled to, stays exactly where it was. */
function refreshRatingSection(loc){
  const host = document.getElementById('rating-section-' + loc.id);
  if(!host) return;
  const agg = ratingsCache[loc.id] || { bathroomSum:0, bathroomCount:0 };
  const myVote = myVoteCache[loc.id] || emptyVote();
  host.innerHTML = ratingSectionInnerHtml(loc, agg, myVote);
  attachStarHandlers(loc);
  if(typeof wireOoo === 'function') wireOoo(loc);
  /* The strip carries the overall score, so it has to follow a rating too — otherwise the
   * number at the top of the card disagrees with the one just given. */
  if(typeof refreshOpenPopupStrip === 'function') refreshOpenPopupStrip();
}

/* Moving between questions never records anything — there is deliberately no "no opinion" vote,
 * because declining to answer is an absence of data, not data. */
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-rate-go]');
  if(!btn) return;
  const loc = locationsById[btn.dataset.locid];
  if(!loc) return;
  ratingGoTo(loc, Number(btn.dataset.rateGo));
});

/* Swipe between the questions.
 *
 * The hard part is that this element is FULL of tap targets — five stars, and a tap must not be
 * read as a tiny swipe. So: a movement threshold before anything counts, an axis lock so the
 * popup can still be scrolled vertically through this block, and the whole thing is passive
 * until the axis is known, which keeps the scroll smooth.
 *
 * The stars are left entirely alone. Their click handler fires on click, and a click only
 * happens when the pointer did not travel far, so the two cannot both trigger. */
(function(){
  const MIN = 40;                 // px before a drag is a swipe rather than a wobbly tap
  let id = null, x0 = 0, y0 = 0, axis = null;

  document.addEventListener('touchstart', (e) => {
    const host = e.target.closest && e.target.closest('[data-rate-swipe]');
    if(!host){ id = null; return; }
    id = host.dataset.rateSwipe;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; axis = null;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if(!id) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if(axis === null){
      if(Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    // Vertical: hand it back to the popup's own scrolling and stop watching.
    if(axis === 'y'){ id = null; return; }
    if(e.cancelable) e.preventDefault();
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if(!id || axis !== 'x') { id = null; return; }
    const loc = locationsById[id];
    const dx = (e.changedTouches[0] || {}).clientX - x0;
    id = null; axis = null;
    if(!loc || Math.abs(dx) < MIN) return;
    // Left goes forward, matching every other pager on a phone.
    ratingGoTo(loc, ratingDimIndex(loc, myVoteCache[loc.id] || emptyVote()) + (dx < 0 ? 1 : -1));
  });
})();

function attachStarHandlers(loc){
  const popupEl = document.querySelector(`.popup-inner[data-locid="${loc.id}"]`);
  if(!popupEl) return;
  popupEl.querySelectorAll('.stars').forEach(starGroup => {
    const type = starGroup.dataset.type;
    starGroup.querySelectorAll('span').forEach(starEl => {
      starEl.addEventListener('click', async () => {
        const val = parseInt(starEl.dataset.val);
        if(navigator.vibrate) navigator.vibrate(15);
        const note = document.getElementById('note-' + type + '-' + loc.id);

        if(deviceIsBlocked){
          showFlash(loc.id, type, 'This device is no longer able to submit ratings.', 4000, true);
          return;
        }

        showFlash(loc.id, type, 'Checking you\'re nearby…', 0, false);

        /* No admin bypass here on purpose: a star rating is a claim about a visit, and an admin
         * ninety miles away has not made one. Facts get the exemption; opinions do not. */
        const verification = await verifyNearby(loc, { recentStopMs: STOP_RATE_WINDOW_MS });
        if(!verification.ok){
          /* Three outcomes, not two. Telling someone standing inside the building that they are
           * "0.1 mi away" is both wrong and unhelpful; if the fix is that coarse, the remedy is
           * stepping outside. Distance is still shown when it IS the reason, because knowing you
           * are 4 miles off is actionable. */
          const poorFix = typeof verification.accuracy === 'number'
            && verification.accuracy > 150 && verification.distance <= 0.5;
          const msg = verification.reason === 'no-location'
            ? '📍 Enable location to verify you\'re at this Bathroom before rating.'
            : poorFix
              ? `📍 Your location is only accurate to about ${Math.round(verification.accuracy)}m right now — step outside and try again.`
              : `📍 You need to be at this Bathroom to rate it (you're ${verification.distance.toFixed(1)} mi away).`;
          showFlash(loc.id, type, msg, 4000, true);
          return;
        }
        hideFlash(loc.id, type);
        if(note){ note.style.color = ''; note.textContent = verification.viaStop ? `Saving — from your stop ${stopWhen(verification.stopAt)}…` : 'Saving…'; }

        const agg = ratingsCache[loc.id] || emptyAgg();
        const myVote = myVoteCache[loc.id] || emptyVote();
        const prevVal = myVote[type];

        const sumKey = type + 'Sum';
        const countKey = type + 'Count';
        const sumDelta = val - prevVal;
        const countDelta = prevVal > 0 ? 0 : 1;

        // Hidden Gem Hunter achievement — capture at the moment of first rating whether the
        // community bathroom count was still under 5, since that fact can't be reconstructed
        // later once more reviews come in.
        /* Trailblazer needs FIRST-EVER, not "fewer than five". Almost every location on the map
         * has zero ratings, so the old test fired on essentially every rating and made Hidden
         * Gem Hunter a duplicate of First Flush. wasFirst is captured alongside rather than
         * replacing wasHiddenGem, so anyone already holding the old stamp keeps it. */
        if(type === 'bathroom' && prevVal === 0 && (agg.bathroomCount || 0) === 0){
          myVote.wasFirst = true;
        }
        /* Second Look: this rating replaced one you had already left. Only true on a genuine
         * change of mind — re-submitting the same number does not count. */
        if(type === 'bathroom' && prevVal > 0 && prevVal !== val){
          myVote.wasChanged = true;
        }
        if(type === 'bathroom' && prevVal === 0 && (agg.bathroomCount || 0) < 5){
          myVote.wasHiddenGem = true;
        }

        /* Snapshot before the optimistic update so a rejected write can be undone.
         *
         * The bump below is applied BEFORE the write and used to have no rollback: a rejected
         * rating left the new average on screen, the stars filled, and myVoteCache holding a
         * value that was never stored — which then fed the achievement counters. The user saw
         * "Save failed" next to a rating that looked saved. */
        const rollback = {
          sum: agg[sumKey], count: agg[countKey],
          vote: myVote[type], hiddenGem: myVote.wasHiddenGem,
        };

        // Update local view optimistically so it feels instant
        agg[sumKey] += sumDelta;
        agg[countKey] += countDelta;
        myVote[type] = val;
        ratingsCache[loc.id] = agg;
        myVoteCache[loc.id] = myVote;

        // repaint stars immediately
        starGroup.querySelectorAll('span').forEach((s,i) => {
          s.classList.toggle('filled', (i+1) <= val);
        });

        // update the funny caption immediately
        const quipEl = document.getElementById('quip-' + type + '-' + loc.id);
        if(quipEl) quipEl.textContent = quipFor(type, val);

        // Aggregate totals are recomputed server-side by the recomputeBathroomAggregate Cloud
        // Function, which reacts to this vote write — the client only writes the vote. The
        // on-screen average was already updated optimistically above.
        const okVote = await saveMyVote(loc.id, myVote);
        if(!okVote){
          // Undo the optimistic update. Leaving it would show an average and a star row that no
          // server ever accepted, and wasHiddenGem would persist into the achievement stats.
          agg[sumKey] = rollback.sum;
          agg[countKey] = rollback.count;
          myVote[type] = rollback.vote;
          if(rollback.hiddenGem === undefined) delete myVote.wasHiddenGem;
          else myVote.wasHiddenGem = rollback.hiddenGem;
          ratingsCache[loc.id] = agg;
          myVoteCache[loc.id] = myVote;
          starGroup.querySelectorAll('span').forEach((s,i) => {
            s.classList.toggle('filled', (i+1) <= (rollback.vote || 0));
          });
          const qEl = document.getElementById('quip-' + type + '-' + loc.id);
          if(qEl) qEl.textContent = quipFor(type, rollback.vote);
        }
        /* Only the overall score is an "activity": the recap and the header ticker count
         * ratings, and logging clean and safe there would treble the numbers a person sees for
         * what was, to them, one visit. */
        /* Captured here because this is the one moment the location is guaranteed loaded. */
        if(okVote) rememberRatedMeta(loc);
        // Tapping the same stars again is not a new rating (it was counted as one, twice, in the recap).
        if(okVote && type === 'bathroom' && rollback.vote !== myVote.bathroom) logActivity('rating', { sourceId: loc.id + '_' + getEffectiveId(), locId: loc.id });
        if(okVote && type === 'bathroom' && !(rollback.vote > 0)) leaderboardDirty();
        /* The conversion that matters. Everything else on the analytics board measures people
         * arriving; this measures the app doing its job. Fired only after the write is confirmed,
         * so a rejected vote never counts.
         *
         * `is_change` separates a first rating from someone revising one — a rising total made up
         * entirely of edits is a very different signal from new coverage, and without this they
         * are indistinguishable. */
        if(okVote) track('rating_submit', {
          rating_type: type,
          value: val,
          chain: loc.chain || DEFAULT_CHAIN_KEY,
          is_change: rollback.vote > 0
        });
        if(note) note.textContent = okVote ? 'Saved ✓ — visible to everyone' : 'Save failed — nothing was recorded';
        if(okVote && type === 'bathroom') offerRatingShare(loc, val);
        if(okVote) maybeShowSupportPrompt(type);
        /* Advance to the next question, after a beat so the tick and the saved note are seen.
         * Redrawing instantly would make a successful save look like the control had reset. */
        if(okVote && RATING_DIMS.some(d => d.key === type)){
          /* Move to whatever is still unanswered, or stay put if nothing is. Advancing blindly
           * would bounce someone off a question they had just deliberately swiped back to. */
          setTimeout(() => {
            const v = myVoteCache[loc.id] || emptyVote();
            const next = RATING_DIMS.findIndex(d => !v[d.key]);
            if(next >= 0) ratingGoTo(loc, next); else refreshRatingSection(loc);
          }, 900);
        }

        // refresh the label text with new average
        const labelEl = starGroup.parentElement.querySelector('.rating-label');
        if(labelEl){
          const sum = agg[sumKey], count = agg[countKey];
          const niceType = type === 'store' ? 'Store' : '🚻 Bathroom';
          labelEl.innerHTML = `${niceType} — ${avgStr(sum,count)}★ ${ratingConfidenceHtml(count)}`;
        }

        if(markers[loc.id]) markers[loc.id].setIcon(makeIcon(loc.id));
        updateMyProgressBadge();
        checkAndUnlockAchievements();
      });
    });
  });
}

function renderTipsList(loc, tips){
  const listEl = document.getElementById('tips-list-' + loc.id);
  if(!listEl) return;
  if(!tips || tips.length === 0){
    // "Be the first" is an invitation to do something a signed-out visitor has no control for.
    listEl.innerHTML = isLoggedIn()
      ? '<li style="color:#999;">No tips yet — be the first!</li>'
      : '<li style="color:#999;">No tips yet.</li>';
    return;
  }
  // "Where is it inside?" answers first: it's the tip someone standing in the store needs.
  const ordered = [...tips.filter(tipSaysWhere), ...tips.filter(t => !tipSaysWhere(t))];
  listEl.innerHTML = ordered.map(t => `<li><svg class="ico" aria-hidden="true"><use href="#i-bulb"></use></svg> ${escapeHtml(t)}</li>`).join('');
}

/* Escape for BOTH text content and attribute values.
 *
 * The old implementation set textContent and read innerHTML back, which escapes < > and & but
 * leaves quotes alone, because quotes are not special in text content. That made it unsafe the
 * moment anyone used it inside an attribute — and two records in the current data carry a double
 * quote ("John \"Chuck\" Erreca Northbound Rest Area"), so it was one refactor away from
 * mattering. Explicit replacement covers every context.
 *
 * Names and addresses come from OSM and ATP, where they are user-editable, so this is escaping
 * untrusted input even though today's data happens to contain no markup. */
function escapeHtml(str){
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function attachTipHandlers(loc){
  const listEl = document.getElementById('tips-list-' + loc.id);
  const inputEl = document.getElementById('tip-input-' + loc.id);
  const submitEl = document.getElementById('tip-submit-' + loc.id);
  /* Only the LIST is required now. Logged-out popups render the tips list without the compose
   * row, so requiring the input and button here would have left them stuck on "Loading…" —
   * the same withheld-read problem as the feature blocks, one layer down. */
  if(!listEl) return;

  // Load existing tips fresh each time the popup opens
  const tips = await loadTips(loc.id);
  renderTipsList(loc, tips);

  if(!inputEl || !submitEl) return;   // read-only (signed-out) popup — nothing to bind

  // Where is it inside? — offered only until somebody has answered it.
  const whereEl = document.getElementById('where-inside-' + loc.id);
  if(whereEl && !(tips || []).some(tipSaysWhere)){
    whereEl.hidden = false;
    if(whereEl.dataset.bound !== '1'){
      whereEl.dataset.bound = '1';
      whereEl.addEventListener('click', async (e) => {
        const b = e.target.closest('button[data-where]');
        if(!b || deviceIsBlocked) return;
        const w = WHERE_INSIDE.find(x => x.key === b.dataset.where);
        if(!w) return;
        whereEl.querySelectorAll('button').forEach(x => x.disabled = true);
        const ok = await addTip(loc.id, w.text);
        if(ok){
          renderTipsList(loc, await loadTips(loc.id));
          whereEl.hidden = true;
          track('where_inside', { where: w.key });
        }else{
          whereEl.querySelectorAll('button').forEach(x => x.disabled = false);
        }
      });
    }
  }

  // Avoid stacking duplicate listeners if the popup is reopened
  if(submitEl.dataset.bound === '1') return;
  submitEl.dataset.bound = '1';

  const submit = async () => {
    const text = inputEl.value.trim().slice(0, MAX_TIP_LENGTH);
    if(!text) return;
    if(deviceIsBlocked) return; // silently no-op — blocked devices don't get an explanation here
    submitEl.disabled = true;
    submitEl.textContent = '...';
    const ok = await addTip(loc.id, text);
    if(ok){
      const current = await loadTips(loc.id);
      renderTipsList(loc, current);
      inputEl.value = '';
    }
    submitEl.disabled = false;
    submitEl.textContent = 'Add';
  };

  submitEl.addEventListener('click', submit);
  inputEl.addEventListener('keydown', (e) => {
    if(e.key === 'Enter') submit();
  });
}

// Load all seed locations — this is now instant since no storage calls happen until a pin is tapped
seedLocations.forEach(loc => addMarker(loc));
perfMark('markers created (' + allLocationMarkers.length + ')');
stampBuildDate();   // keeps the drawer stamp, onboarding, and FAQ dates identical
// This direct call is a RACE SAFETY NET, not redundancy: firebase.js (a module, early in
// index.html) can finish auth init and fire 'authStateReady' during the ~half second the
// browser spends parsing the location data files BEFORE app.js runs and registers its
// listener — a missed event would mean ratings never load this session. When both paths do
// run, the run token in loadAllRatings makes only the newest apply, so there's no double
// application (the waste the old code had) — just one spare read in the rare overlap.
loadAllRatings();
// loadOverrides();  // DISABLED to cut Firestore reads — admin fixes are now baked into the
//                   *-locations.js files (weekly, via fetch-and-bake.js) instead of read live
//                   from the overrides collection on every load. Re-enable this call to
//                   restore instant live overrides.
/* Re-enabled. It was disabled for read cost, and that cost is gone: it used to run one query for
 * the week and then a document read PER ENTRY to verify each one. Both verifications are now
 * handled where the deletion happens, so this is a single query. */
loadWeeklyRecap();

/* ===========================================================================
 *  SUPPORT — the ask, the monthly meter, and the supporter badge.
 *
 *  The old one-time prompt fired after five rated places, but its overlay had dropped out of
 *  index.html, so it opened nothing and nobody was ever asked. It is replaced by a small card
 *  that appears at the moments the app has just been useful:
 *    - a rating has saved, or
 *    - someone comes BACK to the app after "Find me the closest bathroom" found them one. Never
 *      on top of the result itself: in that moment they need directions, not a request.
 *  It waits for the third useful moment, then shows at most once every 45 days. "Not now"
 *  respects the 45 days; "Don't ask again" ends it. Supporters are never asked.
 *
 *  The meter reads supportStats/{YYYY-MM}, kept by the kofiWebhook Cloud Function. It is only
 *  drawn when that month's document exists, so the app never shows "$0" because the webhook
 *  is not set up rather than because nobody gave.
 * ========================================================================= */
const SUPPORT_GOAL_CENTS = 3500;   // ≈ $30 to check the next 1,000 places + hosting + domain
const SUPPORT_ASK_COOLDOWN_MS = 45 * 24 * 60 * 60 * 1000;
const SUPPORT_ASK_MIN_WINS = 3;
const SUPPORT_PAGE = 'support.html?utm_source=bathroomreport.app&utm_medium=app&utm_campaign=support_ask';

function supportMonthKey(){
  try{ return new Date().toLocaleString('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit' }).slice(0, 7); }
  catch(e){ const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
}

let _supportStatsP = null;
function getSupportStats(){
  if(!_supportStatsP) _supportStatsP = (async () => {
    try{
      const {db, doc, getDoc} = await fb();
      const s = await getDoc(doc(db, 'supportStats', supportMonthKey()));
      if(!s.exists()) return null;
      const d = s.data() || {};
      const cents = (Number(d.kofiCents) || 0) + (Number(d.manualCents) || 0);
      const goal = Number(d.goalCents) > 0 ? Number(d.goalCents) : SUPPORT_GOAL_CENTS;
      return { cents, goal };
    }catch(e){ return null; }
  })();
  return _supportStatsP;
}

/* ---- Supporter badge -------------------------------------------------- */
let _supporterNames = null;   // Map lower-cased username -> until (ms)
let _supporterSince = new Map();   // lower-cased username -> when their membership began (ms)
const supportersReady = (async () => {
  try{
    const {db, doc, getDoc} = await fb();
    const s = await getDoc(doc(db, 'public', 'supporters'));
    const names = (s.exists() && s.data().names) || {};
    _supporterNames = new Map(Object.entries(names).map(([k, v]) => [String(k).toLowerCase(), Number(v) || 0]));
    const since = (s.exists() && s.data().since) || {};
    _supporterSince = new Map(Object.entries(since).map(([k, v]) => [String(k).toLowerCase(), Number(v) || 0]));
  }catch(e){ _supporterNames = new Map(); }
})();
/* The person who built the app. Matched by username, the only thing other people's screens
 * know about a rater, and usernames are unique. Gets a CREATOR mark wherever a supporter would
 * get a SUPPORTER one, in its own colour so the two never read as the same thing. */
const CREATOR_NAMES = new Set(['dave']);
const CREATOR_SINCE = '2025';
function isCreator(name){ return !!name && CREATOR_NAMES.has(String(name).trim().toLowerCase()); }
function isSupporter(name){
  if(!name || !_supporterNames) return false;
  const until = _supporterNames.get(String(name).trim().toLowerCase());
  return !!until && until > Date.now();
}
const ROLL_G = '<g transform="translate(5.4 6.2) scale(0.55)"><path d="M8 3h9a5 8.5 0 0 1 0 17H8z" fill="#FAC775"/><path d="M15.5 20h6.5v2.4h-6.5z" fill="#FAC775"/><ellipse cx="8" cy="11.5" rx="5" ry="8.5" fill="#EF9F27"/><ellipse cx="8" cy="11.5" rx="2" ry="3.4" fill="#633806"/></g>';
function supporterBadge(name){
  if(isCreator(name)) return `<span class="sup-badge creator-badge" role="img" title="Creator of Bathroom Report" aria-label="Creator"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 5.6l1.9 3.9 4.3.6-3.1 3 .7 4.3L12 15.4l-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#EF9F27"/></svg></span>`;
  return isSupporter(name)
    ? `<span class="sup-badge" role="img" title="Monthly supporter — keeps the lights on" aria-label="Monthly supporter"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.6" fill="none" stroke="currentColor" stroke-width="2.2"/>${ROLL_G}</svg></span>`
    : '';
}
/* The signed-in person's own mark. In Settings it is the small seal beside the name, like
 * everywhere else. On the passport it is the full stamp: the data page's seal turns into an inked
 * SUPPORTER stamp — big there, because the passport is where stamps belong. */
function applyOwnSupporterBadge(){
  const me = isLoggedIn() ? displayNameFor() : '';
  const creator = !!(me && isCreator(me));
  const on = creator || !!(me && isSupporter(me));
  const ss = document.getElementById('ssName');
  if(ss){
    ss.querySelectorAll('.sup-badge').forEach(b => b.remove());
    if(on) ss.insertAdjacentHTML('beforeend', supporterBadge(me));
  }
  const dp = document.getElementById('dpName');
  if(dp) dp.querySelectorAll('.sup-badge').forEach(b => b.remove());
  const seal = document.querySelector('.passport-datapage .dp-seal');
  if(seal){
    if(!seal.dataset.plain) seal.dataset.plain = seal.innerHTML;
    seal.classList.toggle('dp-seal-supporter', on);
    seal.innerHTML = on ? (creator ? 'Creator' : 'Supporter') : seal.dataset.plain;
    seal.classList.toggle('dp-seal-creator', creator);
    seal.setAttribute('aria-hidden', on ? 'false' : 'true');
    if(on) seal.setAttribute('aria-label', creator ? 'Creator' : 'Monthly supporter'); else seal.removeAttribute('aria-label');
  }
  applySupporterStamp(on ? me : '', creator);
}

/* The Supporter stamp: first on the passport's stamp wall, with the month it began and how many
 * months it has run. It is added here rather than in ACHIEVEMENT_DEFS because it is not earned by
 * using the app and must not count toward "x / 37", and it goes away when the membership lapses. */
const ROLL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h9a5 8.5 0 0 1 0 17H8z" fill="#FAC775"/><path d="M15.5 20h6.5v2.4h-6.5z" fill="#FAC775"/><ellipse cx="8" cy="11.5" rx="5" ry="8.5" fill="#EF9F27"/><ellipse cx="8" cy="11.5" rx="2" ry="3.4" fill="#633806"/></svg>';
function applySupporterStamp(me, creator){
  const list = document.getElementById('achievementsList');
  if(!list) return;
  list.querySelectorAll('.stamp-supporter').forEach(el => el.remove());
  if(!me) { const g = list.querySelector('.stamp-grid'); if(g && !g.children.length) g.remove(); return; }
  if(creator){
    const html = `<button type="button" class="stamp stamp-supporter stamp-creator" style="--tilt:-3deg" data-stamp="creator" aria-pressed="false"
        aria-label="Creator — built Bathroom Report, est. ${CREATOR_SINCE}">
        <span class="stamp-face stamp-front">
          <span class="stamp-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.6l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.1l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z" fill="#EF9F27" stroke="#9a6206" stroke-width=".8"/></svg></span>
          <span class="stamp-name">Creator</span>
          <span class="stamp-date">EST. ${CREATOR_SINCE}</span>
        </span>
        <span class="stamp-face stamp-back"><span class="stamp-how">Built Bathroom Report. Every pin, every stamp, every roll.</span></span>
      </button>`;
    let grid = list.querySelector('.stamp-grid');
    if(!grid){ list.insertAdjacentHTML('afterbegin', '<div class="stamp-grid"></div>'); grid = list.querySelector('.stamp-grid'); }
    grid.insertAdjacentHTML('afterbegin', html);
    return;
  }
  const since = _supporterSince.get(me.toLowerCase()) || 0;
  const months = since ? Math.max(1, Math.floor((Date.now() - since) / (30.44 * 864e5)) + 1) : 0;
  const sinceStr = since ? new Date(since).toLocaleDateString('en-US', { month:'short', year:'2-digit' }).toUpperCase().replace(' ', " '") : '';
  const monthsStr = months ? (months === 1 ? '1st month' : months + ' months') : 'Monthly';
  const back = months
    ? `${months === 1 ? 'First month' : months + ' months'} keeping the map checked and free${sinceStr ? ' — since ' + sinceStr : ''}. Thank you.`
    : 'Keeping the map checked and free. Thank you.';
  const html = `<button type="button" class="stamp stamp-supporter" style="--tilt:-2deg" data-stamp="supporter" aria-pressed="false"
      aria-label="Supporter — ${escapeHtml(monthsStr)}${sinceStr ? ', since ' + sinceStr : ''}">
      <span class="stamp-face stamp-front">
        <span class="stamp-ico" aria-hidden="true">${ROLL_SVG}</span>
        <span class="stamp-name">Supporter</span>
        <span class="stamp-date">${escapeHtml(monthsStr)}${sinceStr ? ' · ' + sinceStr : ''}</span>
      </span>
      <span class="stamp-face stamp-back"><span class="stamp-how">${escapeHtml(back)}</span></span>
    </button>`;
  let grid = list.querySelector('.stamp-grid');
  if(!grid){ list.insertAdjacentHTML('afterbegin', '<div class="stamp-grid"></div>'); grid = list.querySelector('.stamp-grid'); }
  grid.insertAdjacentHTML('afterbegin', html);
}
supportersReady.then(applyOwnSupporterBadge);

/* ---- Claiming a badge from the Ko-fi thank-you email ------------------- */
/* index.html already took the code out of the address, before analytics could record it. This is
 * the backstop for a phone holding an older cached page. */
(function captureSupporterClaim(){
  try{
    const u = new URL(location.href);
    const t = u.searchParams.get('supporter');
    if(!t) return;
    localStorage.setItem('brSupporterClaim', t.slice(0, 100));
    u.searchParams.delete('supporter');
    history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
  }catch(e){}
})();
let _claimBusy = false, _claimNudged = false;
async function trySupporterClaim(){
  let token = null;
  try{ token = localStorage.getItem('brSupporterClaim'); }catch(e){}
  if(!token || _claimBusy) return;
  if(!isLoggedIn()){
    if(!_claimNudged){ _claimNudged = true; showHideToast('Sign in to add your supporter badge — then open the link again or reload.'); }
    return;
  }
  _claimBusy = true;
  try{
    const {functions, httpsCallable} = await fb();
    await httpsCallable(functions, 'claimSupporter')({ token });
    try{ localStorage.removeItem('brSupporterClaim'); }catch(e){}
    const me = displayNameFor();
    if(me){ if(!_supporterNames) _supporterNames = new Map(); _supporterNames.set(me.toLowerCase(), Date.now() + 35 * 864e5); }
    applyOwnSupporterBadge();
    track('supporter_claim', { outcome:'ok' });
    showHideToast('Thank you! Your supporter badge is on.');
  }catch(e){
    const code = (e && e.code) || '';
    const msg = code.includes('unauthenticated') ? 'Sign in to add your supporter badge.'
      : code.includes('not-found') ? 'That supporter link was already used or is not valid.'
      : code.includes('deadline') ? 'That supporter link has expired. Email dave@bathroomreport.app and I’ll sort it.'
      : 'Couldn’t add the supporter badge right now. Try the link again in a bit.';
    if(!code.includes('unauthenticated') && !code.includes('unavailable') && !code.includes('internal')){
      try{ localStorage.removeItem('brSupporterClaim'); }catch(_){}
    }
    track('supporter_claim', { outcome: code || 'error' });
    showHideToast(msg);
  }finally{ _claimBusy = false; }
}
window.addEventListener('authStateReady', () => { trySupporterClaim(); supportersReady.then(applyOwnSupporterBadge); });
if(window.__currentUser) trySupporterClaim();

/* ---- The ask ---------------------------------------------------------- */
function supportAskAllowed(){
  try{
    if(localStorage.getItem('brSupportAskOff') === '1') return false;
    if(Date.now() - (Number(localStorage.getItem('brSupportAskAt')) || 0) < SUPPORT_ASK_COOLDOWN_MS) return false;
    if((Number(localStorage.getItem('brSupportWins')) || 0) < SUPPORT_ASK_MIN_WINS) return false;
  }catch(e){ return false; }
  if(isLoggedIn() && (isSupporter(displayNameFor()) || isCreator(displayNameFor()))) return false;
  if(document.querySelector('.overlay.show, #onboardingOverlay.show')) return false;
  return true;
}
function noteSupportWin(){
  try{ localStorage.setItem('brSupportWins', String((Number(localStorage.getItem('brSupportWins')) || 0) + 1)); }catch(e){}
}
function closeSupportAsk(){
  const el = document.getElementById('supportAsk');
  if(el){ el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
}
async function showSupportAsk(reason){
  if(!supportAskAllowed()) return;
  const el = document.getElementById('supportAsk');
  if(!el) return;
  try{ localStorage.setItem('brSupportAskAt', String(Date.now())); }catch(e){}
  const title = el.querySelector('.sa-title');
  if(title) title.textContent = reason === 'rating' ? 'Thanks for rating.' : 'Glad it found you one.';
  const meter = el.querySelector('.sa-meter');
  if(meter) meter.hidden = true;
  el.classList.add('show');
  el.setAttribute('aria-hidden', 'false');
  track('support_ask', { action:'shown', reason });
  const st = await getSupportStats();
  if(st && meter){
    const pct = Math.max(0, Math.min(100, Math.round(st.cents / st.goal * 100)));
    meter.querySelector('.sa-fill').style.width = pct + '%';
    meter.querySelector('.sa-meter-text').textContent =
      `This month: $${Math.round(st.cents / 100)} of $${Math.round(st.goal / 100)} covered`;
    meter.hidden = false;
  }
}
/* Kept by name: the rating flow calls this after every confirmed save. Only an overall
 * (bathroom) rating counts as a useful moment, so one place rated on four questions is one win,
 * and the card waits until the place card is closed rather than covering the next question. */
let _askAfterPopup = false;
function maybeShowSupportPrompt(type){
  if(type !== 'bathroom') return;
  noteSupportWin();
  _askAfterPopup = true;
}
try{
  map.on('popupclose', () => {
    if(!_askAfterPopup) return;
    _askAfterPopup = false;
    setTimeout(() => showSupportAsk('rating'), 700);
  });
}catch(e){}
/* After a find: count it, and ask the next time they come back to the app — not now. */
function noteBathroomFound(){
  noteSupportWin();
  try{ sessionStorage.setItem('brAskOnReturn', String(Date.now())); }catch(e){}
}
/* ---- "Did you get in?" -----------------------------------------------------------------
 *
 * Being sent to a locked or broken bathroom is the commonest complaint about apps like this one,
 * and the only people who can tell us are the ones who just went. So: tap Directions (or get a
 * "closest bathroom" result), come back to the app a few minutes later, and one card asks how it
 * went. Every answer lands in data the app already keeps — the access question, the
 * out-of-order report, or a "Wrong hours" report — so nothing new needs reviewing.
 *
 * Signed-in people only, because every one of those writes needs an account. Asked at most once
 * per place per day, and never sooner than 3 minutes (a quick app switch is not a visit) nor
 * later than 3 hours (by then nobody remembers). */
const VISIT_CHECK_MIN_MS = 3 * 60 * 1000;
const VISIT_CHECK_MAX_MS = 3 * 60 * 60 * 1000;
/* Only for a result from where the person actually is, or a Directions tap. A result for a
 * searched city or ZIP is someone looking, not going: asking "how was it?" a few minutes later
 * (Clarity recording, Dec 17: a Google visitor who searched a city and browsed) just gets in
 * the way. */
function noteVisitCheck(locId){
  noteHeadedTo(locId);
  // The follow-up card is off (Dec 17, Dave: "Remove that pop up completely. It's broken").
  try{ sessionStorage.removeItem('brVisitCheck'); }catch(e){}
  // A Directions tap is a find too: the guest sign-up ask / support ask can follow on return.
  try{ if(!sessionStorage.getItem('brAskOnReturn')) sessionStorage.setItem('brAskOnReturn', String(Date.now())); }catch(e){}
}
function pendingVisitCheck(){
  try{
    const v = JSON.parse(sessionStorage.getItem('brVisitCheck') || 'null');
    if(!v || !v.id) return null;
    const age = Date.now() - (v.at || 0);
    if(age < VISIT_CHECK_MIN_MS) return null;
    if(age > VISIT_CHECK_MAX_MS){ sessionStorage.removeItem('brVisitCheck'); return null; }
    return v;
  }catch(e){ return null; }
}
function visitCheckAskedToday(id){
  try{
    const m = JSON.parse(localStorage.getItem('brVisitAsked') || '{}');
    return (Date.now() - (m[id] || 0)) < 20 * 3600 * 1000;
  }catch(e){ return false; }
}
function markVisitCheckAsked(id){
  try{
    const m = JSON.parse(localStorage.getItem('brVisitAsked') || '{}');
    const now = Date.now();
    for(const k of Object.keys(m)) if(now - m[k] > 7 * 864e5) delete m[k];
    m[id] = now; localStorage.setItem('brVisitAsked', JSON.stringify(m));
  }catch(e){}
}
let _visitCheckLoc = null;   // _afterCard (declared with the rate-later card) runs when it closes
function closeVisitCheck(){
  const el = document.getElementById('visitCheck');
  if(el){ el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
  _visitCheckLoc = null;
  const next = _afterCard; _afterCard = null;
  if(next) setTimeout(next, 900);
}
function showVisitCheck(loc){
  const el = document.getElementById('visitCheck');
  if(!el || !loc) return false;
  _visitCheckLoc = loc;
  markVisitCheckAsked(loc.id);
  // Chain name first ("Stewart's Shops"), the street second, as the place card does.
  const chain = CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : '';
  const where = chain ? `${chain}${loc.n ? ' (' + loc.n + ')' : ''}` : (loc.n || 'that bathroom');
  el.querySelector('.sa-title').textContent = `Did you get in at ${where}?`;
  const msg = el.querySelector('.vc-msg'); msg.textContent = ''; msg.classList.remove('err');
  el.querySelectorAll('button[data-vc]').forEach(b => b.disabled = false);
  const rate = el.querySelector('.vc-rate');
  if(rate){ rate.hidden = true; rate.querySelectorAll('button').forEach(b => { b.disabled = false; b.classList.remove('on'); }); }
  el.querySelector('.vc-grid')?.removeAttribute('hidden');
  const off = el.querySelector('.sa-off'); if(off) off.textContent = 'I didn\u2019t go';
  el.classList.add('show'); el.setAttribute('aria-hidden', 'false');
  track('visit_check', { action:'shown' });
  return true;
}
/* Record an access answer the same way the place card does: verify the person is there, update
 * their vote, bump the local tally so the badge moves at once, and roll back if the save fails. */
async function recordAccessAnswer(loc, value){
  if(!myVoteCache[loc.id]) myVoteCache[loc.id] = await loadMyVote(loc.id);
  const myVote = myVoteCache[loc.id] || emptyVote();
  const prevAns = (myVote.amenities || {}).access;
  const updated = { ...myVote, amenities: { ...(myVote.amenities || {}), access: value } };
  const prevCache = JSON.parse(JSON.stringify(amenityCache[loc.id] || {}));
  const s = amenityCache[loc.id] = amenityCache[loc.id] || {};
  const cell = s.access = s.access || { yes: 0, no: 0 };
  if(prevAns && cell[prevAns] > 0) cell[prevAns]--;
  cell[value] = (cell[value] || 0) + 1;
  const prevVote = myVote;
  myVoteCache[loc.id] = updated;
  const ok = await saveMyVote(loc.id, updated);
  if(!ok){ myVoteCache[loc.id] = prevVote; amenityCache[loc.id] = prevCache; }
  else { await adminAccessCheck(loc, value); try{ refreshCommunityBlock(loc); refreshVoteViews(loc); }catch(e){} }
  return ok;
}
document.getElementById('visitCheck')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-vc]');
  if(!btn || !_visitCheckLoc) return;
  const loc = _visitCheckLoc;
  const what = btn.dataset.vc;
  const el = document.getElementById('visitCheck');
  const msg = el.querySelector('.vc-msg');
  if(what === 'skip'){ track('visit_check', { action:'skip' }); closeVisitCheck(); return; }
  el.querySelectorAll('button[data-vc]').forEach(b => b.disabled = true);
  msg.classList.remove('err'); msg.textContent = nearbyWaitNote();
  const v = await verifyNearby(loc, { allowAdmin: true, recentStopMs: VISIT_CHECK_MAX_MS });
  if(!v.ok){
    msg.classList.add('err');
    msg.textContent = "You're not near it any more, so this can't be saved — answer from the place's card next time you're there.";
    el.querySelectorAll('button[data-vc]').forEach(b => b.disabled = false);
    track('visit_check', { action: what, outcome:'too_far' });
    return;
  }
  let ok = true;
  try{
    if(['open','customers','key','code'].includes(what)) ok = await recordAccessAnswer(loc, what);
    else if(what === 'ooo'){ await reportOutOfOrder(loc); try{ await loadOoo(loc.id); }catch(_){} }
    else if(what === 'closed'){ const r = await logReport(loc, 'Wrong hours'); ok = r === true || r === 'duplicate'; }
  }catch(err){ ok = false; }
  track('visit_check', { action: what, outcome: ok ? 'saved' : 'failed' });
  if(!ok){
    msg.classList.add('err'); msg.textContent = 'Could not save — try again.';
    el.querySelectorAll('button[data-vc]').forEach(b => b.disabled = false);
    return;
  }
  if(navigator.vibrate) navigator.vibrate(10);
  msg.textContent = what === 'open' ? 'Thanks — marked as walk right in.'
    : what === 'ooo' ? 'Thanks — others will be warned.'
    : what === 'closed' ? 'Thanks — the hours will get a second look.'
    : 'Thanks — saved.';
  /* They got in, so they can say how it was. A star rating is a claim about a visit, so it is
   * offered only when the nearby check passed for real — never on the admin bypass. */
  const gotIn = ['open','customers','key','code'].includes(what);
  if(gotIn && !v.admin && !deviceIsBlocked){
    el.querySelector('.vc-grid')?.setAttribute('hidden', '');
    el.querySelector('.vc-rate').hidden = false;
    el.querySelector('.sa-off').textContent = 'Skip rating';
    fetchCommunityDoc(loc.id).then(d => { if(d && Object.keys(d).length) ratingsCache[loc.id] = { ...emptyAgg(), ...d }; }).catch(() => {});
    setTimeout(() => el.querySelector('.vc-stars button')?.focus(), 50);
    return;
  }
  setTimeout(closeVisitCheck, 1300);
});

/* ---- Quick rating — one tap from the "Did you get in?" card --------------------------------
 *
 * Ratings were the app's slowest number (about fifty a month across 100k places) because the
 * only way to leave one was to reopen the place's card and find the stars. The moment someone
 * has just answered "did you get in?" is the moment they know — so step 2 of that card is the
 * five stars, one tap. Same vote, same server-side aggregate, same achievement stamps as the
 * popup (see attachStarHandlers); the nearby check already passed in step 1. */
async function quickRateBathroom(loc, val){
  if(!myVoteCache[loc.id]) myVoteCache[loc.id] = await loadMyVote(loc.id);
  const myVote = myVoteCache[loc.id] || emptyVote();
  const agg = ratingsCache[loc.id] || emptyAgg();
  const prev = myVote.bathroom || 0;
  const before = { vote: prev, sum: agg.bathroomSum || 0, count: agg.bathroomCount || 0,
                   first: myVote.wasFirst, gem: myVote.wasHiddenGem, changed: myVote.wasChanged };
  // The same stamps the popup sets — only when the community count is actually known.
  if(ratingsCache[loc.id]){
    if(prev === 0 && (agg.bathroomCount || 0) === 0) myVote.wasFirst = true;
    if(prev === 0 && (agg.bathroomCount || 0) < 5) myVote.wasHiddenGem = true;
  }
  if(prev > 0 && prev !== val) myVote.wasChanged = true;
  agg.bathroomSum = before.sum + val - prev;
  agg.bathroomCount = before.count + (prev > 0 ? 0 : 1);
  myVote.bathroom = val;
  ratingsCache[loc.id] = agg;
  myVoteCache[loc.id] = myVote;
  const ok = await saveMyVote(loc.id, myVote);
  if(!ok){
    agg.bathroomSum = before.sum; agg.bathroomCount = before.count; myVote.bathroom = prev;
    const restore = (k, v) => { if(v === undefined) delete myVote[k]; else myVote[k] = v; };
    restore('wasFirst', before.first); restore('wasHiddenGem', before.gem); restore('wasChanged', before.changed);
    return false;
  }
  rememberRatedMeta(loc);
  // The activity feed and leaderboard are account features; an anonymous rating joins them when
  // the person signs up (adoptAnonRatings).
  if(!isAnonUser() && prev !== val){
    logActivity('rating', { sourceId: loc.id + '_' + getEffectiveId(), locId: loc.id });
    if(!(prev > 0)) leaderboardDirty();
  }
  track('rating_submit', { rating_type: 'bathroom', value: val, chain: loc.chain || DEFAULT_CHAIN_KEY, is_change: prev > 0,
                           source: isAnonUser() ? 'anon_after_directions' : 'visit_check' });
  try{ refreshVoteViews(loc); }catch(e){}
  if(markers[loc.id] && !markers[loc.id].isPopupOpen()) try{ markers[loc.id].setIcon(makeIcon(loc.id)); }catch(e){}
  return true;
}
/* ---- Rate without an account, right in the place card -------------------------------------
 *
 * Signed-out visitors saw no stars at all — only "Sign in to … rate this bathroom" — so the
 * only ratings came from the few people with accounts (about fifty a month). The anonymous path
 * already existed end to end (anonymous Firebase user, the votes rules' anonVoteKeysOk, and
 * adoptAnonRatings when that user later signs up); its only door was the follow-up card that
 * was removed on Dec 17. This puts the same five stars in the card itself.
 *
 * Same honesty as every other rating: verifyNearby, with the recent-stop window, so a rating
 * still means "I was there". Nothing pops up; the card simply has stars, and says "You're
 * here" when the last position fix puts them at the place. */
function anonRatedCount(){
  try{ return Object.keys(JSON.parse(localStorage.getItem('br_anon_rated') || '{}') || {}).length; }catch(e){ return 0; }
}
function youAreHere(loc){
  const p = lastKnownPos;
  if(p && Date.now() - p.ts < 10 * 60 * 1000
     && milesBetween(p.lat, p.lng, loc.lat, loc.lng) <= verifyRadiusMiles(p.accuracy)) return 'here';
  try{ if(recentStopFor(loc.id, STOP_RATE_WINDOW_MS)) return 'stop'; }catch(e){}
  return '';
}
/* "See Google reviews of this store": a link, on stores nobody has rated here yet. Google's own rating
 * can't be shown: its terms keep Places content off non-Google maps and out of storage, and it scores
 * the whole store, not the bathroom. Searched by name and address, so nothing of Google's is kept. */
function googleReviewsHtml(loc, agg, myVote){
  if(!agg || agg._pending || agg.bathroomCount > 0 || (myVote && myVote.bathroom > 0)) return '';
  if(isPublicRestroomChain(loc.chain) || isRestArea(loc) || !/^\s*\d/.test(loc.addr || '')) return '';
  const name = (CHAIN_REGISTRY[loc.chain] && CHAIN_REGISTRY[loc.chain].name) || '';
  if(!name) return '';
  return `<div class="g-reviews">No bathroom ratings yet. <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ', ' + loc.addr)}" target="_blank" rel="noopener" data-greviews="${escapeHtml(loc.chain || '')}">See Google reviews of this store</a></div>`;
}
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[data-greviews]');
  if(a) track('google_reviews', { chain: a.dataset.greviews });
});
function anonRateHtml(loc, agg, myVote){
  if(deviceIsBlocked) return '';
  const id = escapeHtml(String(loc.id));
  const count = (agg && agg.bathroomCount) || 0;
  const mine = (myVote && myVote.bathroom) || 0;
  if(_anonRatingOff) return '';
  const here = youAreHere(loc);
  const head = mine ? 'Your rating'
    : here === 'here' ? 'You\u2019re here \u2014 how was it?'
    : here === 'stop' ? 'You stopped here \u2014 how was it?'
    : 'Rate this bathroom';     // "be the first" already shows above, in the ratings summary
  let stars = '';
  for(let i = 1; i <= 5; i++)
    stars += `<button type="button" data-anonstar="${i}" class="${i <= mine ? 'on' : ''}" aria-label="${i} star${i > 1 ? 's' : ''}">\u2605</button>`;
  const n = anonRatedCount();
  return `<div class="anon-rate${here ? ' is-here' : ''}${count === 0 ? ' is-first' : ''}" id="anonrate-${id}" data-locid="${id}">
      ${plate(head)}
      <div class="anon-stars" role="group" aria-label="Rate the bathroom, 1 to 5 stars">${stars}</div>
      <div class="anon-msg" aria-live="polite">${mine ? `You rated it ${mine}/5. Tap to change.` : 'No account needed. We check you\u2019re here so ratings stay honest.'}</div>
      <button type="button" class="btn btn-secondary anon-keep"${mine && isAnonUser() ? '' : ' hidden'}>${keepLabel(n)}</button>
      ${googleReviewsHtml(loc, agg, myVote)}
    </div>`;
}
// Shown only on a card they've rated (here or before), so it never reads as "keep" a rating
// they haven't given. Dec 28: it showed on every card once any anonymous rating existed.
function keepLabel(n){
  return n > 1 ? `Keep your ${n} ratings \u2014 free account` : 'Keep your rating \u2014 free account';
}
// The "nth person" line uses the real count after this rating, never an estimate.
function ordinal(n){
  const s = ['th','st','nd','rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
/* What the no-account stars are saying right now, kept outside the card: the card is redrawn when
 * its data lands, which used to wipe "Saved, thanks" the moment it appeared. */
const _anonNote = {};
function paintAnonNote(id){
  const box = document.getElementById('anonrate-' + id), n = _anonNote[id];
  if(!box || !n) return;
  const msg = box.querySelector('.anon-msg');
  msg.classList.toggle('err', !!n.err); msg.textContent = n.text;
  box.querySelectorAll('.anon-stars button').forEach((b, i) => { b.classList.toggle('on', i < n.val); b.disabled = !!n.busy; });
}
function attachAnonRateHandlers(loc){
  const box = document.getElementById('anonrate-' + loc.id);
  if(!box || box.dataset.bound) return;
  box.dataset.bound = '1';
  box.querySelector('.anon-keep')?.addEventListener('click', () => {
    track('anon_rating', { action: 'keep_tap', ratings: anonRatedCount() });
    openAccountPanel('account');
    try{ setAuthMode('signup'); }catch(e){}
  });
  // An anonymous rater reopening a place: show the rating they left, not empty stars.
  if(isAnonUser() && !myVoteCache[loc.id]){
    loadMyVote(loc.id).then(v => {
      if(!v || !(v.bathroom > 0)) return;
      myVoteCache[loc.id] = v;
      box.querySelectorAll('.anon-stars button').forEach((b, i) => b.classList.toggle('on', i < v.bathroom));
      const m = box.querySelector('.anon-msg'); if(m) m.textContent = `You rated it ${v.bathroom}/5. Tap to change.`;
      const k = box.querySelector('.anon-keep'); if(k){ k.textContent = keepLabel(anonRatedCount()); k.hidden = false; }
    }).catch(() => {});
  }
  box.querySelector('.anon-stars')?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-anonstar]');
    if(b) anonRate(loc, Number(b.dataset.anonstar), 'card');
  });
  paintAnonNote(loc.id);
}
function rateWhenCardReady(loc, val){
  const started = Date.now();
  (function wait(){
    const anon = document.getElementById('anonrate-' + loc.id);
    const signed = document.querySelector(`.popup-inner[data-locid="${loc.id}"] .stars[data-type="bathroom"] span[data-val="${val}"]`);
    if(anon && anon.dataset.bound){ track('anon_rating', { action: 'from_guide', value: val }); anonRate(loc, val, 'guide'); return; }
    if(signed && isLoggedIn()){ signed.click(); return; }
    if(Date.now() - started < 8000) setTimeout(wait, 250);
  })();
}
async function anonRate(loc, val, source){
  if(!document.getElementById('anonrate-' + loc.id)) return false;
  const say = (text, { err = false, stars = 0, busy = false } = {}) => {
    _anonNote[loc.id] = { text, err, val: stars, busy };
    paintAnonNote(loc.id);
  };
  say(nearbyWaitNote(), { stars: val, busy: true });
  try{
    await ensureRaterUser();
  }catch(err){
    const code = err && err.code || '';
    console.warn('anonymous sign-in unavailable', code);
    if(code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation'){
      _anonRatingOff = true;
      try{ sessionStorage.setItem('br_anon_off', '1'); }catch(e2){}
      track('anon_rating', { action: 'unavailable' });
      say('Rating without an account isn\u2019t available right now \u2014 sign in to rate.', { err: true, stars: val, busy: true });
      return false;
    }
    say('Could not save \u2014 check your connection and try again.', { err: true, stars: val });
    return false;
  }
  if(!((myVoteCache[loc.id] || {}).bathroom > 0)) try{ myVoteCache[loc.id] = await loadMyVote(loc.id); }catch(e){}
  const mineBefore = ((myVoteCache[loc.id] || {}).bathroom) || 0;
  const v = await verifyNearby(loc, { recentStopMs: STOP_RATE_WINDOW_MS });
  if(!v.ok){
    say(verifyFailMessage(v) + ' Ratings only count from people who stopped here.', { err: true, stars: mineBefore });
    track('anon_rating', { action: v.reason === 'no-location' ? 'no_location' : 'too_far', source });
    return false;
  }
  const before = ((ratingsCache[loc.id] || {}).bathroomCount) || 0;
  const hadMine = mineBefore > 0;
  const ok = await quickRateBathroom(loc, val);
  if(!ok){
    say('Could not save \u2014 try again.', { err: true, stars: mineBefore });
    return false;
  }
  if(isAnonUser()) rememberAnonRating(loc.id);
  if(navigator.vibrate) navigator.vibrate(10);
  const nth = before + (hadMine ? 0 : 1);
  say(hadMine ? `Changed to ${val}/5. Thanks.`
    : nth === 1 ? `Saved \u2014 you\u2019re the first to rate it. Thanks, that helps the next person.`
    : `Saved \u2014 you\u2019re the ${ordinal(nth)} person to rate it. Thanks.`, { stars: val });
  const box = document.getElementById('anonrate-' + loc.id);
  box?.querySelector('.g-reviews')?.remove();   // it has a rating now
  const keep = box?.querySelector('.anon-keep');
  if(keep && isAnonUser()){ keep.textContent = keepLabel(anonRatedCount()); keep.hidden = false; }
  track('anon_rating', { action: 'saved', value: val, source, first: nth === 1, here: youAreHere(loc) || 'no' });
  if(val >= 4) try{ offerRatingShare(loc, val); }catch(err){}
  return true;
}

document.querySelector('#visitCheck .vc-stars')?.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-vcstar]');
  const loc = _visitCheckLoc;
  if(!b || !loc) return;
  const val = Number(b.dataset.vcstar);
  const el = document.getElementById('visitCheck');
  const msg = el.querySelector('.vc-msg');
  const stars = [...el.querySelectorAll('.vc-stars button')];
  stars.forEach((s, i) => { s.classList.toggle('on', i < val); s.disabled = true; });
  msg.classList.remove('err'); msg.textContent = 'Saving…';
  const ok = await quickRateBathroom(loc, val);
  if(!ok){
    msg.classList.add('err'); msg.textContent = 'Could not save — try again.';
    stars.forEach(s => s.disabled = false);
    return;
  }
  if(navigator.vibrate) navigator.vibrate(10);
  msg.textContent = `Rated ${val}/5 — thanks, that helps the next person.`;
  if(val >= 4) try{ offerRatingShare(loc, val); }catch(err){}
  setTimeout(closeVisitCheck, 1400);
});

/* ---- Can't wait card ----------------------------------------------------------------------
 *
 * People with Crohn's, colitis, IBS, pregnancy or bladder conditions often need a restroom that
 * is "customers only" or staff-only, right now. Patient organizations issue cards for exactly
 * this; many people don't have one on them. This is a screen to turn toward a clerk: large,
 * plain, black on white.
 *
 * Abuse is handled by what it DOESN'T claim, not by a check: it is a polite request ("May I
 * please use your restroom?"), says staff decide, names no law, copies no organization's card
 * and carries no logo. Faking it gets nobody more than simply asking would. Nothing is stored —
 * no account, no condition, no record of who opened it; only a count of opens (cant_wait).
 * Two ways in: the menu, and "Show staff a card" on an answer that is usually customers only. */
const CANT_WAIT_TEXT = {
  en: { big: 'I need a restroom urgently.',
        text: 'I have a medical condition that means I can’t wait. May I please use your restroom?',
        thanks: 'Thank you for understanding.', other: 'Español', otherLabel: 'Show this in Spanish' },
  es: { big: 'Necesito un baño urgentemente.',
        text: 'Tengo una condición médica y no puedo esperar. ¿Podría usar su baño, por favor?',
        thanks: 'Gracias por su comprensión.', other: 'English', otherLabel: 'Show this in English' },
};
let _cantWaitLang = 'en';
let _cantWaitReturn = null;
function setCantWaitLang(lang){
  const t = CANT_WAIT_TEXT[lang] || CANT_WAIT_TEXT.en;
  _cantWaitLang = lang;
  const el = document.getElementById('cantWait');
  el.setAttribute('lang', lang);
  el.querySelector('.cw-big').textContent = t.big;
  el.querySelector('.cw-text').textContent = t.text;
  el.querySelector('.cw-thanks').textContent = t.thanks;
  const b = document.getElementById('cwLang');
  b.textContent = t.other; b.setAttribute('aria-label', t.otherLabel);
}
function openCantWait(){
  const el = document.getElementById('cantWait');
  if(!el) return;
  _cantWaitReturn = document.activeElement;
  setCantWaitLang('en');
  el.classList.add('show'); el.setAttribute('aria-hidden', 'false');
  setTimeout(() => document.getElementById('cwClose')?.focus(), 30);
  /* Google Analytics only, and only that it was opened: no language, no place, no way in. Clarity gets
   * nothing (its terms bar health-related content) and the card's text is masked in its recordings. */
  try{ if(typeof gtag === 'function') gtag('event', 'cant_wait'); }catch(e){}
}
function closeCantWait(){
  const el = document.getElementById('cantWait');
  if(!el) return;
  el.classList.remove('show'); el.setAttribute('aria-hidden', 'true');
  try{ _cantWaitReturn && _cantWaitReturn.focus(); }catch(e){}
}
/* "Plan a trip" in the menu: the same trip planner as the Plan a trip tab in search, which was
 * the only way in and easy to miss behind the magnifier. */
document.getElementById('planTripRow')?.addEventListener('click', () => {
  if(!isLoggedIn()){ closeSettingsSheet(() => openAccountPanel('account')); return; }
  closeSettingsSheet(() => { setAddressSearchOpen(true, true); setSearchMode('trip'); });
});
document.getElementById('cantWaitRow')?.addEventListener('click', () => {
  closeSettingsSheet(() => openCantWait());
});
document.getElementById('cwClose')?.addEventListener('click', closeCantWait);
document.getElementById('cwLang')?.addEventListener('click', () => {
  setCantWaitLang(_cantWaitLang === 'en' ? 'es' : 'en');
});
document.addEventListener('keydown', (e) => {
  if(!document.getElementById('cantWait')?.classList.contains('show')) return;
  if(e.key === 'Escape'){ closeCantWait(); return; }
  // aria-modal promises focus stays here: Tab cycles between its two buttons.
  if(e.key === 'Tab'){
    const a = document.getElementById('cwLang'), b = document.getElementById('cwClose');
    e.preventDefault();
    (document.activeElement === a ? b : a).focus();
  }
});

/* ---- Rate without an account --------------------------------------------------------------
 *
 * Rating needs a Firebase user (votes are owned by a uid — firestore.rules). Most people use the
 * app signed out, so they came back from directions and nothing asked them anything. Now:
 *
 *   1. Back from directions, signed out: "How was Stewart's Shops?" + five stars. No sign-up.
 *   2. A star tap signs them in ANONYMOUSLY (a throwaway Firebase user), checks they're near the
 *      place — the same check every rating has — and saves a bathroom-only vote under it.
 *   3. Then: "Saved. Create a free account to keep your ratings." Signing up links the anonymous
 *      user to the new account (same uid), so the rating is theirs; adoptAnonRatings() then puts
 *      their name on it for the leaderboard.
 *
 * The anonymous user is NOT "logged in" anywhere in the app (isLoggedIn() excludes it), and the
 * rules let it write only its own bathroom score (anonVoteKeysOk) — no tips, reports, amenity
 * answers or anything else signed-in.
 *
 * If anonymous sign-in is switched off in the Firebase console, step 2 fails with
 * auth/operation-not-allowed or auth/admin-restricted-operation; the card then falls back to the
 * old "Sign in to rate" ask and remembers that for this session.
 *
 * Asked at most once a day per place (the visit-check stamp); after RATE_SIGNIN_MAX "I didn't go"
 * or ✕ it stops on this device. */
const RATE_SIGNIN_MAX = 3;
let _rateSigninLoc = null;
let _anonRatingOff = (() => { try{ return sessionStorage.getItem('br_anon_off') === '1'; }catch(e){ return false; } })();
function rateSigninBlocked(){
  try{ return Number(localStorage.getItem('br_rate_signin_no') || 0) >= RATE_SIGNIN_MAX; }catch(e){ return false; }
}
function rateSigninSetMode(el, mode){
  const stars = el.querySelector('.rs-stars');
  const body = el.querySelector('.sa-body');
  const go = el.querySelector('[data-rs="signin"]');
  const off = el.querySelector('.sa-off');
  const msg = el.querySelector('.rs-msg');
  if(mode === 'rate'){
    stars.hidden = false; go.hidden = true;
    body.textContent = 'Tap to rate the bathroom — no account needed.';
    off.textContent = 'I didn’t go';
    msg.textContent = ''; msg.classList.remove('err');
    stars.querySelectorAll('button').forEach(b => { b.disabled = false; b.classList.remove('on'); });
  }else if(mode === 'saved'){
    stars.hidden = true; go.hidden = false;
    go.textContent = 'Create a free account';
    body.textContent = 'Create a free account to keep your ratings, earn badges and see your stops. Takes 10 seconds.';
    off.textContent = 'No thanks';
  }else{   // 'signin' — anonymous rating unavailable
    stars.hidden = true; go.hidden = false;
    go.textContent = 'Sign in to rate';
    body.textContent = 'Rate the bathroom so the next person knows. It takes a free account — no app to install.';
    off.textContent = 'Not now';
    msg.textContent = ''; msg.classList.remove('err');
  }
  el.dataset.mode = mode;
}
function showRateSignin(loc){
  const el = document.getElementById('rateSignin');
  if(!el || !loc || rateSigninBlocked()) return false;
  _rateSigninLoc = loc;
  markVisitCheckAsked(loc.id);
  const chain = CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : (loc.n || 'there');
  el.querySelector('.sa-title').textContent = `How was ${chain}?`;
  rateSigninSetMode(el, _anonRatingOff ? 'signin' : 'rate');
  el.classList.add('show'); el.setAttribute('aria-hidden', 'false');
  track('rate_signin', { action: 'shown', mode: el.dataset.mode });
  return true;
}
function closeRateSignin(){
  const el = document.getElementById('rateSignin');
  if(el){ el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
}
// A Firebase user for this rating: the existing one, or a new anonymous one.
async function ensureRaterUser(){
  if(window.__currentUser && window.__currentUser.uid) return window.__currentUser;
  const { auth, signInAnonymously } = await fb();
  /* A saved sign-in may still be loading. Asking for an anonymous user before it lands would
   * replace a real account, so wait for it and use whoever it turns out to be. */
  if(auth.authStateReady) await auth.authStateReady();
  if(auth.currentUser) return (window.__currentUser = auth.currentUser);
  const cred = await signInAnonymously(auth);
  window.__currentUser = cred.user;   // don't wait for onAuthStateChanged — the write is next
  return cred.user;
}
function rememberAnonRating(locId){
  try{
    const m = JSON.parse(localStorage.getItem('br_anon_rated') || '{}') || {};
    m[String(locId)] = Date.now();
    localStorage.setItem('br_anon_rated', JSON.stringify(m));
  }catch(e){}
}
/* After signing up from an anonymous user: re-save each rating they left so it carries their
 * name (votes are credited on the leaderboard by username) and lands in their profile mirror. */
async function adoptAnonRatings(){
  let m = {};
  try{ m = JSON.parse(localStorage.getItem('br_anon_rated') || '{}') || {}; }catch(e){}
  const ids = Object.keys(m);
  try{ localStorage.removeItem('br_anon_rated'); }catch(e){}
  for(const id of ids){
    try{
      const v = await loadMyVote(id);
      if(v && v.bathroom > 0){ myVoteCache[id] = v; await saveMyVote(id, v); }
    }catch(e){ /* best-effort: the rating itself is already saved and counted */ }
  }
  if(ids.length) leaderboardDirty();
}
document.querySelector('#rateSignin .rs-stars')?.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-rsstar]');
  const loc = _rateSigninLoc;
  if(!b || !loc) return;
  const el = document.getElementById('rateSignin');
  const msg = el.querySelector('.rs-msg');
  const stars = [...el.querySelectorAll('.rs-stars button')];
  const val = Number(b.dataset.rsstar);
  stars.forEach((s, i) => { s.classList.toggle('on', i < val); s.disabled = true; });
  msg.classList.remove('err'); msg.textContent = nearbyWaitNote();
  try{
    await ensureRaterUser();
  }catch(err){
    const code = err && err.code || '';
    console.warn('anonymous sign-in unavailable', code);
    if(code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation'){
      _anonRatingOff = true;
      try{ sessionStorage.setItem('br_anon_off', '1'); }catch(e2){}
      track('anon_rating', { action: 'unavailable' });
      rateSigninSetMode(el, 'signin');
      return;
    }
    msg.classList.add('err'); msg.textContent = 'Could not save — check your connection and try again.';
    stars.forEach(s => s.disabled = false);
    return;
  }
  const v = await verifyNearby(loc, { recentStopMs: VISIT_CHECK_MAX_MS });
  if(!v.ok){
    msg.classList.add('err');
    msg.textContent = v.reason === 'no-location'
      ? 'Turn on location so we can check you were there — that’s what keeps ratings honest.'
      : 'You’re not near it any more, so this can’t be saved — rate it next time you stop.';
    stars.forEach(s => s.disabled = false);
    track('anon_rating', { action: 'too_far' });
    return;
  }
  const ok = await quickRateBathroom(loc, val);
  if(!ok){
    msg.classList.add('err'); msg.textContent = 'Could not save — try again.';
    stars.forEach(s => s.disabled = false);
    return;
  }
  if(isAnonUser()) rememberAnonRating(loc.id);
  if(navigator.vibrate) navigator.vibrate(10);
  msg.textContent = `Saved — rated ${val}/5. Thanks, that helps the next person.`;
  track('anon_rating', { action: 'saved', value: val });
  rateSigninSetMode(el, 'saved');
});
document.getElementById('rateSignin')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-rs]');
  if(!b) return;
  const el = document.getElementById('rateSignin');
  const mode = el.dataset.mode;
  const loc = _rateSigninLoc;
  closeRateSignin();
  if(b.dataset.rs === 'signin'){
    if(mode === 'signin' && loc){
      // Old path: sign in first, then the visit check opens for this place.
      try{ sessionStorage.setItem('brRateAfterLogin', JSON.stringify({ id: String(loc.id), at: Date.now() })); }catch(err){}
    }
    track('rate_signin', { action: 'signin', mode });
    openAccountPanel('account');
    // An anonymous rater is upgraded by SIGN-UP (linking keeps their rating); open on that tab.
    if(mode === 'saved' && typeof setAuthMode === 'function') try{ setAuthMode('signup'); }catch(err){}
  }else if(mode !== 'saved'){
    // Declined the card itself. Declining the account offer after rating is not a "no" to rating.
    try{ localStorage.setItem('br_rate_signin_no', String(Number(localStorage.getItem('br_rate_signin_no') || 0) + 1)); }catch(err){}
    track('rate_signin', { action: 'dismissed', mode });
  }else{
    track('rate_signin', { action: 'no_account', mode });
  }
});
// Signed in after the old-style ask: pick up where they left off, if still within the visit window.
window.addEventListener('authStateReady', () => {
  if(!isLoggedIn()) return;
  let p = null;
  try{ p = JSON.parse(sessionStorage.getItem('brRateAfterLogin') || 'null'); sessionStorage.removeItem('brRateAfterLogin'); }catch(e){}
  if(!p || Date.now() - (p.at || 0) > VISIT_CHECK_MAX_MS) return;
  // Give the account sheet a moment to close and the auth UI to settle.
  const settled = new Promise(r => setTimeout(r, 1200));
  (mayBeUnloaded(p.id) ? ensurePlacesLoaded([p.id], 15000) : Promise.resolve()).then(() => settled).then(() => {
    const loc = locationsById[p.id];
    if(!loc) return;
    track('rate_signin', { action: 'signed_in' });
    document.getElementById('accountPanel')?.classList.remove('show');
    showVisitCheck(loc);
  });
});

/* ---- Rate it later ---------------------------------------------------------------------
 *
 * A star rating means "I was there", which is why it is gated on being near the place. But the
 * moment you are there is often the worst moment to rate: no signal in the back of a gas
 * station, or you are just getting on with your day. Tapping the stars from the couch an hour
 * later then said "you need to be at this Bathroom", and the rating was lost.
 *
 * So the app keeps a short list of STOPS — places it saw you at — on this device only (a place
 * id and two times; never coordinates, never sent anywhere). For three days after a stop you can
 * rate that place from anywhere. The rule is still "you were there"; it just no longer has to be
 * "you are there right now". Places the app never saw you at stay exactly as gated as before.
 *
 * A stop is recorded when:
 *   • any check of the geofence passes (you answered something or rated there) — 'did'
 *   • the app gets a location fix while open and you are within the geofence of a place —
 *     'seen', nearest place only. Checked on open, on coming back to the app, and every few
 *     minutes while it is open, ONLY if location permission is already granted (never prompts)
 *     and only when signed in, since only accounts can rate.
 *
 * A reminder ("You stopped at … yesterday. How was it?") is shown at most once per stop, never
 * within 20 minutes of the stop (you may still be there), and only for stops that look like a
 * visit rather than driving past: something done there, Directions to it, or two fixes there at
 * least two minutes apart. Unrated stops are also listed in the passport until they expire. */
const STOP_RATE_WINDOW_MS = 3 * 864e5;
const STOP_REMIND_MIN_MS = 20 * 60 * 1000;
const STOP_DWELL_MS = 2 * 60 * 1000;
const STOP_MAX = 40;
function loadStops(){
  try{
    const m = JSON.parse(localStorage.getItem('brStops') || '{}');
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  }catch(e){ return {}; }
}
function saveStops(m){
  const now = Date.now();
  for(const k of Object.keys(m)) if(!m[k] || now - (m[k].last || 0) > STOP_RATE_WINDOW_MS) delete m[k];
  Object.keys(m).sort((a, b) => m[b].last - m[a].last).slice(STOP_MAX).forEach(k => delete m[k]);
  try{ localStorage.setItem('brStops', JSON.stringify(m)); }catch(e){}
}
function headedTo(id){
  try{
    const h = JSON.parse(localStorage.getItem('brHeaded') || '{}');
    return (Date.now() - (h[id] || 0)) < 6 * 3600 * 1000;
  }catch(e){ return false; }
}
function noteHeadedTo(id){
  try{
    const h = JSON.parse(localStorage.getItem('brHeaded') || '{}');
    const now = Date.now();
    for(const k of Object.keys(h)) if(now - h[k] > 864e5) delete h[k];
    h[String(id)] = now; localStorage.setItem('brHeaded', JSON.stringify(h));
  }catch(e){}
}
function recordStop(locId, how){
  if(locId === undefined || locId === null || locId === '') return;
  const id = String(locId);
  const m = loadStops();
  const now = Date.now();
  const s = m[id] || { first: now, last: now, how: 'seen' };
  /* A gap of more than six hours is a new visit, not the same one continuing — the dwell test
   * and the reminder should be about this visit, not one from two days ago. */
  if(now - (s.last || 0) > 6 * 3600 * 1000){ s.first = now; s.reminded = false; s.dismissed = false; s.how = 'seen'; s.headed = false; }
  s.last = now;
  if(how === 'did') s.how = 'did';
  if(headedTo(id)) s.headed = true;
  m[id] = s;
  saveStops(m);
  try{ renderRecentStops(); }catch(e){}
}
function recentStopFor(locId, maxAgeMs){
  const s = loadStops()[String(locId)];
  if(!s) return null;
  return (Date.now() - (s.last || 0)) <= (maxAgeMs || STOP_RATE_WINDOW_MS) ? s : null;
}
function stopLooksLikeVisit(s){
  return !!s && (s.how === 'did' || s.headed || ((s.last || 0) - (s.first || 0)) >= STOP_DWELL_MS);
}
function hasRatedHere(id){ const v = myVoteCache[id]; return !!(v && v.bathroom > 0); }
/* "earlier today" / "yesterday" / "on Tuesday" — by calendar day, which is how people remember. */
function stopWhen(ts){
  const d = new Date(ts), now = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);
  if(diff <= 0) return 'earlier today';
  if(diff === 1) return 'yesterday';
  return 'on ' + d.toLocaleDateString(undefined, { weekday:'long' });
}
function stopDaysLeft(s){
  return Math.max(1, Math.ceil((s.last + STOP_RATE_WINDOW_MS - Date.now()) / 864e5));
}
function stopPlaceName(loc){
  const chain = CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : '';
  return chain ? `${chain}${loc.n ? ' (' + loc.n + ')' : ''}` : (loc.n || 'that bathroom');
}

/* The place a fix puts you at, if any: the nearest one inside the geofence that a rating there
 * would use. A fix too coarse to tell places apart records nothing. */
function noteFixForStops(lat, lng, accuracy){
  if(typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng)) return;
  // Background only: a public restroom, Dunkin' or Starbucks they are standing in can't be noticed
  // until its region has arrived. Repeated fixes cost nothing once the region is loaded.
  ensureRegionsNear(lat, lng, 2, 0);
  if(typeof accuracy === 'number' && accuracy > 150) return;
  const radius = verifyRadiusMiles(accuracy);
  const dLat = radius / 69 + 0.001;
  let best = null, bestD = Infinity;
  // Coordinates are strings in most of the location files, hence the unary plus.
  for(const loc of seedLocations){
    if(!loc) continue;
    const la = +loc.lat;
    if(!(Math.abs(la - lat) <= dLat)) continue;
    const d = milesBetween(lat, lng, la, +loc.lng);
    if(d <= radius && d < bestD){ best = loc; bestD = d; }
  }
  if(best) recordStop(best.id, 'seen');
}
let _presenceBusy = false, _presenceAt = 0;
async function presenceCheck(){
  if(_presenceBusy || document.visibilityState !== 'visible' || !navigator.geolocation || !isLoggedIn()) return;
  if(Date.now() - _presenceAt < 60 * 1000) return;
  try{
    if(!navigator.permissions || !navigator.permissions.query) return;
    const st = await navigator.permissions.query({ name: 'geolocation' });
    if(!st || st.state !== 'granted') return;   // never cause a permission prompt
  }catch(e){ return; }
  _presenceBusy = true; _presenceAt = Date.now();
  navigator.geolocation.getCurrentPosition(pos => {
    _presenceBusy = false;
    const acc = typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null;
    lastKnownPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: acc, ts: Date.now() };
    noteFixForStops(pos.coords.latitude, pos.coords.longitude, acc);
  }, () => { _presenceBusy = false; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}
setInterval(presenceCheck, 3 * 60 * 1000);
window.addEventListener('authStateReady', () => setTimeout(presenceCheck, 3000));

/* ---- The reminder card ---- */
let _rateLaterId = null, _afterCard = null, _myRatingsLoaded = false;
function rateLaterCandidate(){
  if(!isLoggedIn() || !_myRatingsLoaded) return null;
  const now = Date.now();
  // One reminder per half hour at most, however many stops are waiting: switching apps a few
  // times should not turn into a queue of cards.
  try{ if(now - (Number(localStorage.getItem('brRateLaterAt')) || 0) < 30 * 60 * 1000) return null; }catch(e){ return null; }
  const m = loadStops();
  const ids = Object.keys(m).sort((a, b) => m[b].last - m[a].last);
  for(const id of ids){
    const s = m[id];
    if(s.reminded || s.dismissed || !stopLooksLikeVisit(s)) continue;
    const age = now - s.last;
    if(age < STOP_REMIND_MIN_MS || age > STOP_RATE_WINDOW_MS) continue;
    if(!locationsById[id] || hasRatedHere(id)) continue;
    return id;
  }
  return null;
}
function otherCardShowing(){
  return !!document.querySelector('#visitCheck.show, #supportAsk.show, #rateLater.show, #rateSignin.show, .overlay.show, #onboardingOverlay.show, .leaflet-popup');
}
function showRateLater(id){
  const el = document.getElementById('rateLater');
  const loc = locationsById[id];
  const m = loadStops(), s = m[id];
  if(!el || !loc || !s || otherCardShowing()) return false;
  s.reminded = true; m[id] = s; saveStops(m);
  try{ localStorage.setItem('brRateLaterAt', String(Date.now())); }catch(e){}
  _rateLaterId = id;
  el.querySelector('.sa-title').textContent = `How was ${stopPlaceName(loc)}?`;
  const left = stopDaysLeft(s);
  el.querySelector('.sa-body').textContent =
    `You stopped there ${stopWhen(s.last)}. You can still rate it from anywhere for ${left === 1 ? 'another day' : left + ' more days'}.`;
  el.classList.add('show'); el.setAttribute('aria-hidden', 'false');
  track('rate_later', { action:'shown' });
  return true;
}
/* Returns true if a reminder is going to show, so the caller can queue the support ask behind it. */
function maybeShowRateLater(delay){
  const id = rateLaterCandidate();
  if(!id || otherCardShowing()) return false;
  setTimeout(() => { if(!showRateLater(id)){ const next = _afterCard; _afterCard = null; if(next) next(); } }, delay || 0);
  return true;
}
function closeRateLater(runNext){
  const el = document.getElementById('rateLater');
  if(el){ el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
  _rateLaterId = null;
  const next = _afterCard; _afterCard = null;
  if(next && runNext !== false) setTimeout(next, 900);
}
function openStop(id){
  const loc = locationsById[id];
  if(!loc) return;
  const panel = document.getElementById('accountPanel');
  /* Was `panel.offsetParent !== null`, which is always null for this position:fixed panel, so the
   * panel never closed: Rate in Recent stops opened the card hidden behind it (Dec 28). */
  if(panel && panel.classList.contains('show')) document.getElementById('accountClose')?.click();
  if(markers[id]) zoomToMarker(markers[id]);
  else { try{ map.setView([loc.lat, loc.lng], 16); }catch(e){} }
}
document.getElementById('rateLater')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-rl]');
  if(!btn) return;
  const id = _rateLaterId;
  const what = btn.dataset.rl;
  track('rate_later', { action: what });
  if(what === 'rate'){ closeRateLater(false); if(id) openStop(id); return; }
  if(what === 'no' && id){
    const m = loadStops(); if(m[id]){ m[id].dismissed = true; saveStops(m); }
    try{ renderRecentStops(); }catch(_){}
  }
  closeRateLater();
});

/* ============================================================================
 *  Your reports — what happened to the problems you flagged
 * ============================================================================
 * Shown in the passport for signed-in people. Built ONLY from reads the rules already allow, so
 * nothing about the moderation queue opens up (tests/rules.test.js holds that shut on purpose):
 *
 *   Fixed     a report credit in userStats/{uid}/credits (owner-readable). FlushPanel resolving
 *             a report is what creates it — see creditResolvedReport in functions/index.js.
 *   Waiting   reports/{locId}_{uid} still exists. `get` on your own report is allowed; listing
 *             is not, which is why the ids come from this device's own record below.
 *   Reviewed  you reported it, it is no longer waiting, and there is no credit: a moderator
 *             looked and either dismissed it or archived it without a change. The archive
 *             (reportHistory) stays admin-only, so the two can't be told apart from here and
 *             the label doesn't pretend to.
 *
 * Which places to check comes from a per-account list kept on this device. Reports made on
 * another phone show up once they are Fixed (the credits are per account) but not while they
 * are waiting — the honest limit of not opening a list read on the queue.
 *
 * Cost: one query on the credit ledger plus one get per waiting report, at most MY_REPORTS_MAX,
 * once per session (cleared when a new report is sent). */
const MY_REPORTS_MAX = 20;
let _myReportsCache = null;      // { uid, rows }

function myReportsKey(uid){ return 'br_my_reports_' + uid; }
/* Suggested places ("Suggest a place") are tracked the same way: the request id and what they
 * typed, per account, on this device. missingReports allows the sender a get by id (rules). */
function myPlacesKey(uid){ return 'br_my_places_' + uid; }
function rememberMyPlace(id, description){
  if(!isLoggedIn() || !id) return;
  try{
    const k = myPlacesKey(window.__currentUser.uid);
    const m = JSON.parse(localStorage.getItem(k) || '{}') || {};
    m[id] = { at: Date.now(), d: String(description || '').slice(0, 120) };
    const keep = Object.keys(m).sort((a, b) => m[b].at - m[a].at).slice(0, 30);
    localStorage.setItem(k, JSON.stringify(Object.fromEntries(keep.map(x => [x, m[x]]))));
  }catch(e){}
  _myReportsCache = null;
}
function rememberMyReport(locId){
  if(!isLoggedIn()) return;
  try{
    const k = myReportsKey(window.__currentUser.uid);
    const m = JSON.parse(localStorage.getItem(k) || '{}') || {};
    m[locId] = Date.now();
    // Keep the newest few dozen; older ones are long since handled and shown via credits anyway.
    const keep = Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 60);
    localStorage.setItem(k, JSON.stringify(Object.fromEntries(keep.map(id => [id, m[id]]))));
  }catch(e){}
  _myReportsCache = null;
}

async function fetchMyReports(){
  const uid = window.__currentUser.uid;
  if(_myReportsCache && _myReportsCache.uid === uid) return _myReportsCache.rows;
  const { db, doc, getDoc, collection, getDocs, query, where } = await fb();

  const rows = new Map();          // locId -> { locId, status, when, reason, name }
  let creditsOk = true;
  try{
    const snap = await getDocs(query(collection(db, 'userStats', uid, 'credits'), where('type', '==', 'report')));
    snap.forEach(d => {
      const c = d.data() || {};
      if(c.locId) rows.set(c.locId, { locId: c.locId, status: 'fixed', when: c.grantedAt || 0 });
    });
  }catch(e){ creditsOk = false; console.warn('your reports: credits read failed', e && e.code); }

  let mine = {};
  try{ mine = JSON.parse(localStorage.getItem(myReportsKey(uid)) || '{}') || {}; }catch(e){}
  const toCheck = Object.keys(mine).filter(id => !rows.has(id))
    .sort((a, b) => mine[b] - mine[a]).slice(0, MY_REPORTS_MAX);
  await Promise.all(toCheck.map(async locId => {
    try{
      const snap = await getDoc(doc(db, 'reports', reportDocId(locId, uid)));
      if(snap.exists()){
        const r = snap.data() || {};
        rows.set(locId, { locId, status: 'waiting', when: r.ts || mine[locId], reason: r.reason || '', name: r.locName || '' });
      }else if(creditsOk){
        // Not waiting, not credited. Only claimed when the credit read worked — otherwise a
        // fixed report would be mislabelled "Reviewed" by a failed read.
        rows.set(locId, { locId, status: 'reviewed', when: mine[locId] });
      }
    }catch(e){ /* unreadable — leave it out rather than guess its state */ }
  }));

  /* Suggested places. Credited ones (type 'place', id place_<requestId>) are "Added" from any
   * device; the ones this device sent are looked up by id for their current status. */
  const placeRows = new Map();   // requestId -> row
  try{
    const snap = await getDocs(query(collection(db, 'userStats', uid, 'credits'), where('type', '==', 'place')));
    snap.forEach(d => {
      const rid = d.id.replace(/^place_/, '');
      placeRows.set(rid, { kind: 'place', rid, status: 'fixed', when: (d.data() || {}).grantedAt || 0, name: '' });
    });
  }catch(e){ /* places just won't show as Added from other devices */ }
  let places = {};
  try{ places = JSON.parse(localStorage.getItem(myPlacesKey(uid)) || '{}') || {}; }catch(e){}
  const placeIds = [...new Set([...Object.keys(places), ...placeRows.keys()])]
    .sort((a, b) => ((places[b] || {}).at || 0) - ((places[a] || {}).at || 0)).slice(0, MY_REPORTS_MAX);
  await Promise.all(placeIds.map(async rid => {
    try{
      const snap = await getDoc(doc(db, 'missingReports', rid));
      if(!snap.exists()){
        // Requests handled before v2.70 were deleted; a credit still says it was added.
        if(placeRows.has(rid)) placeRows.get(rid).name = (places[rid] || {}).d || '';
        return;
      }
      const r = snap.data() || {};
      const status = r.status === 'resolved' ? 'fixed' : r.status === 'dismissed' ? 'reviewed' : 'waiting';
      placeRows.set(rid, { kind: 'place', rid, status, when: r.ts || (places[rid] || {}).at || 0, name: r.description || (places[rid] || {}).d || '' });
    }catch(e){ /* unreadable — leave it as the credit says, or out */ }
  }));
  placeRows.forEach(r => rows.set('place:' + r.rid, r));

  const order = { waiting: 0, fixed: 1, reviewed: 2 };
  const list = [...rows.values()]
    .sort((a, b) => order[a.status] - order[b.status] || (b.when || 0) - (a.when || 0))
    .slice(0, MY_REPORTS_MAX);
  _myReportsCache = { uid, rows: list };
  return list;
}

async function loadMyReports(){
  const sec = document.getElementById('myReportsSection');
  const box = document.getElementById('myReportsList');
  if(!sec || !box) return;
  if(!isLoggedIn()){ sec.hidden = true; box.innerHTML = ''; return; }
  let rows;
  try{ rows = await fetchMyReports(); }
  catch(e){ sec.hidden = false; box.innerHTML = '<div class="mr-empty">Your reports couldn’t load right now.</div>'; return; }
  if(!isLoggedIn()) return;          // signed out while it loaded
  // A place you reported may sit in a region this session hasn't loaded; its name would
  // otherwise read as a bare id.
  if(rows.some(r => mayBeUnloaded(r.locId))) await ensurePlacesLoaded(rows.map(r => r.locId), 8000);
  if(!rows.length){ sec.hidden = true; box.innerHTML = ''; return; }
  const LABEL = {
    waiting:  { text: 'Waiting for review', cls: 'mr-wait' },
    fixed:    { text: 'Fixed — thank you', cls: 'mr-fixed' },
    reviewed: { text: 'Reviewed', cls: 'mr-seen' },
  };
  box.innerHTML = rows.map(r => {
    if(r.kind === 'place'){
      const when = r.when ? relativeTimeFromNow(r.when) : '';
      const lab = r.status === 'fixed' ? { text: 'Added — thank you', cls: 'mr-fixed' } : LABEL[r.status];
      return `<div class="mr-row"><span class="mr-name"><b>${escapeHtml(r.name || 'A place you added')}</b>` +
        `<small>${escapeHtml(['Add a place', when].filter(Boolean).join(' · '))}</small></span>` +
        `<span class="mr-status ${lab.cls}">${lab.text}</span></div>`;
    }
    const loc = locationsById[r.locId];
    const chain = loc && CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : '';
    const main = (loc && (loc.addr || loc.n)) || r.name || 'A place you reported';
    const when = r.when ? relativeTimeFromNow(r.when) : '';
    const sub = [chain, r.status === 'waiting' && r.reason ? r.reason : '', when].filter(Boolean).join(' · ');
    const lab = LABEL[r.status];
    const tag = loc ? 'button type="button"' : 'div';
    return `<${tag} class="mr-row"${loc ? ` data-mr="${escapeHtml(String(r.locId))}"` : ''}>` +
      `<span class="mr-name"><b>${escapeHtml(main)}</b><small>${escapeHtml(sub)}</small></span>` +
      `<span class="mr-status ${lab.cls}">${lab.text}</span></${loc ? 'button' : 'div'}>`;
  }).join('') +
  '<div class="mr-note">Reports and suggestions sent from another device show here once they’re fixed or added.</div>';
  sec.hidden = false;
}
document.getElementById('myReportsSection')?.addEventListener('click', (e) => {
  const row = e.target.closest('[data-mr]');
  if(!row) return;
  track('my_reports', { action: 'open_place' });
  openStop(row.dataset.mr);
});

/* ---- In the passport: stops not rated yet ---- */
function renderRecentStops(){
  const box = document.getElementById('recentStops');
  if(!box) return;
  const m = loadStops(), now = Date.now();
  const ids = !isLoggedIn() ? [] : Object.keys(m)
    .filter(id => !m[id].dismissed && now - m[id].last <= STOP_RATE_WINDOW_MS && locationsById[id] && !hasRatedHere(id))
    .sort((a, b) => m[b].last - m[a].last).slice(0, 5);
  if(!ids.length){ box.hidden = true; box.innerHTML = ''; return; }
  const esc = (typeof escapeHtml === 'function') ? escapeHtml : (t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  box.innerHTML = '<div class="rs-title">Recent stops <span>Rate them within 3 days</span></div>' +
    ids.map(id => {
      const loc = locationsById[id];
      // Street first: the chain is the same on most rows and the street is what tells them apart.
      const chain = CHAIN_REGISTRY[loc.chain] ? CHAIN_REGISTRY[loc.chain].name : '';
      const main = loc.n || chain || 'Bathroom';
      const sub = [chain && chain !== main ? chain : '', stopWhen(m[id].last)].filter(Boolean).join(' · ');
      return `<button type="button" class="rs-row" data-stop="${esc(id)}"><span class="rs-name"><b>${esc(main)}</b>` +
             `<small>${esc(sub)}</small></span><span class="rs-go">Rate</span></button>`;
    }).join('');
  box.hidden = false;
}
document.getElementById('recentStops')?.addEventListener('click', (e) => {
  const row = e.target.closest('.rs-row');
  if(!row) return;
  track('rate_later', { action:'passport' });
  openStop(row.dataset.stop);
});
window.addEventListener('myRatingsLoaded', () => {
  const first = !_myRatingsLoaded;
  _myRatingsLoaded = true;
  try{ renderRecentStops(); }catch(e){}
  if(first) setTimeout(() => maybeShowRateLater(0), 2500);
});

document.addEventListener('visibilitychange', () => {
  if(document.visibilityState !== 'visible') return;
  presenceCheck();
  // 1) How did it go? Takes precedence; then a stop waiting for a rating; the support ask (if
  //    due) waits until whichever card showed is closed.
  // "Did you get in?" / "How was it?" no longer show on return (removed Dec 17).
  let showedCard = maybeShowRateLater(700);
  // 2) After a find: guests are asked to sign up (JOIN ASK), everyone else gets the support ask.
  let at = 0;
  try{ at = Number(sessionStorage.getItem('brAskOnReturn')) || 0; }catch(e){}
  if(!at || Date.now() - at < 2 * 60 * 1000) return;
  try{ sessionStorage.removeItem('brAskOnReturn'); }catch(e){}
  const ask = (!isLoggedIn() && joinAskDue()) ? showJoinAsk : () => showSupportAsk('find');
  if(showedCard) _afterCard = ask;
  else setTimeout(ask, 900);
});

/* ---- JOIN ASK — "Found one? Keep track for next time." ---------------------------------------
 * The sign-up prompt for guests, replacing the removed "How was it?" card. Shown on coming back
 * to the app at least 2 minutes after Bathroom Now found a place or Directions opened, at most
 * once a week, never again after "Don't ask again". All its text is static HTML. */
const JOIN_ASK_EVERY_MS = 7 * 864e5;
function joinAskDue(){
  try{
    if(localStorage.getItem('brJoinAskOff') === '1') return false;
    return Date.now() - (Number(localStorage.getItem('brJoinAskAt')) || 0) > JOIN_ASK_EVERY_MS;
  }catch(e){ return false; }
}
function showJoinAsk(){
  const el = document.getElementById('joinAsk');
  if(!el || isLoggedIn() || !joinAskDue()) return false;
  try{ localStorage.setItem('brJoinAskAt', String(Date.now())); }catch(e){}
  el.classList.add('show'); el.setAttribute('aria-hidden', 'false');
  track('join_ask', { action:'shown' });
  return true;
}
function closeJoinAsk(){
  const el = document.getElementById('joinAsk');
  if(el){ el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
}
document.getElementById('joinAsk')?.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ja]');
  if(!b) return;
  const what = b.dataset.ja;
  track('join_ask', { action: what });
  if(what === 'off'){ try{ localStorage.setItem('brJoinAskOff', '1'); }catch(_){} }
  closeJoinAsk();
  if(what === 'signup') openAccountPanel('account');
});

document.getElementById('supportAskGo')?.addEventListener('click', () => { track('support_ask', { action:'go' }); closeSupportAsk(); });
document.getElementById('supportAskLater')?.addEventListener('click', () => { track('support_ask', { action:'later' }); closeSupportAsk(); });
document.getElementById('supportAskOff')?.addEventListener('click', () => {
  try{ localStorage.setItem('brSupportAskOff', '1'); }catch(e){}
  track('support_ask', { action:'off' });
  closeSupportAsk();
});

/* Onboarding — one screen whose only job is the location prompt.
 *
 * Asking for location HERE rather than on first use of Bathroom Now matters: a permission
 * dialog that appears the instant you tap a button feels like an interruption, and browsers
 * remember a denial. Asked once, with a sentence saying why, it is a question rather than an
 * ambush — and if the answer is no, the map still works.
 *
 * The travel-mode choice moved to Settings. It was being asked before anyone had tapped a pin,
 * about a feature they had not met, and it already existed in two places. */
function openOnboarding(){
  const ov = document.getElementById('onboardingOverlay');
  if(ov) ov.classList.add('show');
}
function closeOnboarding(){
  localStorage.setItem('onboardingSeen', '1');
  document.getElementById('onboardingOverlay')?.classList.remove('show');
}

/* Someone arriving from a link to one place (a /guide/ page, a shared pin) came to see that card,
 * so the location prompt would only cover it. Skip it this visit without marking it seen; the next
 * ordinary visit still asks. Runs before the deep-link code strips ?loc from the address. */
/* Someone who scanned a printed QR code (the shirt, a card) has never heard of this site. Every such
 * scan opens the location prompt with a short "what this is" on top, even for a returning visitor;
 * the desktop "Get it on your phone" QR is left out, because that person just saw the site.
 * sessionStorage keeps a reload of the same tab from showing it twice. */
function qrScanSource(){
  try{
    const q = new URLSearchParams(location.search);
    const src = (q.get('utm_source') || '').toLowerCase(), med = (q.get('utm_medium') || '').toLowerCase();
    if(src === 'desktop') return '';
    if(src === 'shirt' || med === 'print') return 'shirt';
    if(src === 'qr' || med === 'physical_card') return 'card';
  }catch(e){}
  return '';
}
function maybeQrIntro(){
  const kind = qrScanSource();
  if(!kind) return false;
  try{ if(sessionStorage.getItem('qrIntroShown') === '1') return false; sessionStorage.setItem('qrIntroShown', '1'); }catch(e){}
  const card = document.getElementById('onboardingCard');
  const title = document.getElementById('onboardingTitle'), sub = document.getElementById('onboardingSub');
  const pts = document.getElementById('obQrPoints');
  if(!card || !title || !sub || !pts) return false;
  card.classList.add('ob-qr');
  title.textContent = 'You scanned Bathroom Report';
  sub.textContent = 'A free map of clean public bathrooms. No account, no ads.';
  pts.hidden = false;
  openOnboarding();
  track('qr_intro', { kind });
  return true;
}
const _arrivedForOnePlace = (() => { try{ return !!new URLSearchParams(location.search).get('loc'); }catch(e){ return false; } })();
if(!_arrivedForOnePlace && !isComputer() && maybeQrIntro()){ /* the QR intro is the prompt this visit */ }
else if(!_arrivedForOnePlace){
  /* A first visit on a computer gets the desktop welcome (what this is, and how to put it on a
   * phone) instead of the location prompt. */
  if(isComputer()){ if(localStorage.getItem('deskWelcomeSeen') !== '1') openPhoneCard('welcome'); }
  else if(localStorage.getItem('onboardingSeen') !== '1') openOnboarding();
}
document.getElementById('onboardingInfoBtn')?.addEventListener('click', openOnboarding);
document.getElementById('onboardingClose')?.addEventListener('click', closeOnboarding);
document.getElementById('onboardingSearch')?.addEventListener('click', () => { closeOnboarding(); openGuestSearch('onboarding'); });

document.getElementById('onboardingLocate')?.addEventListener('click', () => {
  const btn = document.getElementById('onboardingLocate');
  const sub = document.getElementById('onboardingSub');
  if(!navigator.geolocation){
    /* No API at all — nothing to prompt for, so do not pretend. Straight to the map. */
    closeOnboarding();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Waiting for permission\u2026';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      /* Centre on them before dismissing. Closing first would show the default view for a beat
       * and then jump, which reads as the app losing its place. */
      try{ map.setView([pos.coords.latitude, pos.coords.longitude], 14, { animate:false }); }catch(e){}
      if(typeof setUserLocationMarker === 'function'){
        try{ setUserLocationMarker(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy); }catch(e){}
      }
      closeOnboarding();
    },
    (err) => {
      /* A denial is a real answer, not a failure. Say what it means, change the button into the
       * way out, and never re-prompt — the browser would refuse a second ask anyway, so a retry
       * button would be a control that does nothing. */
      btn.disabled = false;
      btn.textContent = 'Show me the map';
      btn.classList.add('ob-go-secondary');
      btn.onclick = closeOnboarding;
      if(sub) sub.textContent = err && err.code === 1
        ? 'No problem \u2014 the map works without it. You can turn location on later in your browser settings.'
        : 'Could not get your location just now. The map still works; pan to where you are.';
      document.getElementById('onboardingClose')?.classList.add('is-gone');
      track('guest_search_offer', { from:'location_denied' });
    },
    { enableHighAccuracy:true, timeout:10000, maximumAge:60000 }
  );
});

// ("How it works" opens the info page — wired in index.html's chrome script)

/* A /guide/ city or highway page's "Find the closest one open now" link carries the area that page
 * covers (?view=south,west,north,east), so the map opens on that town or stretch of road rather
 * than the default view. A ?loc= link (one place) wins. Anything malformed or outside the US
 * area the app covers is ignored and the map opens as usual. */
(function(){
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('view');
  if(!raw || params.get('loc')) return;
  const v = raw.split(',').map(Number);
  const ok = v.length === 4 && v.every(Number.isFinite)
    && v[0] < v[2] && v[1] < v[3]
    && v[0] >= 17 && v[2] <= 72 && v[1] >= -180 && v[3] <= -60
    && (v[2] - v[0]) <= 15 && (v[3] - v[1]) <= 20;
  if(ok){
    try{ map.fitBounds([[v[0], v[1]], [v[2], v[3]]], { maxZoom: 14, animate: false }); }catch(e){}
    track('guide_view_open', { campaign: params.get('utm_campaign') || '' });
  }
  // Drop it from the address bar along with the utm_* tags (stripped by the block below, or here
  // when there is no ?loc), so a refresh or a share does not keep pinning the map there.
  params.delete('view');
  if(!params.get('loc')){
    const keep = new URLSearchParams();
    params.forEach((val, k) => { if(!k.startsWith('utm_')) keep.append(k, val); });
    const qs = keep.toString();
    history.replaceState({}, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  }
})();

// If this page was opened via a shared link or a /guide/ SEO page (?loc=xyz),
// jump straight to that pin. We also report the arrival to GA4 and then scrub the
// tracking params out of the URL, so a refresh or a re-share doesn't carry UTMs
// around and the address bar stays clean.
/* Pins removed because the store had two (Dec 2026): a link to the old one opens the one kept. */
const MERGED_PINS = {
  'pilot-osm-608':'pilot-atp-93', 'pilot-atp-98':'pilot-0155', 'pilot-0133':'pilot-atp-89',
  'pilot-0236':'pilot-osm-200', 'pilot-osm-381':'pilot-osm-3440811173986',
  'pilot-osm-3481721188867':'pilot-atp-101', 'pilot-0129':'pilot-osm-1328', 'pilot-osm-91':'pilot-atp-105',
  'pilot-atp-90':'pilot-0042', 'pilot-osm-575':'pilot-0177', 'pilot-osm-913':'pilot-atp-76',
  'pilot-0204':'pilot-osm-313', 'pilot-osm-653':'pilot-0054', 'pilot-osm-650':'pilot-0050',
  'pilot-0188':'pilot-atp-68', 'pilot-osm-304':'pilot-atp-14', 'pilot-0215':'pilot-osm-222',
  'pilot-osm-666':'pilot-0282', 'pilot-osm-21':'pilot-0284', 'pilot-osm-895':'pilot-atp-16',
  'pilot-osm-678':'pilot-678', 'pilot-osm-902':'pilot-atp-86', 'pilot-osm-nm-tucumcari':'pilot-atp-46',
  'pilot-0036':'pilot-osm-340', 'pilot-osm-341':'pilot-0313', 'pilot-osm-697':'pilot-atp-13',
  'pilot-osm-705':'pilot-atp-15', 'pilot-osm-934':'pilot-atp-17', 'pilot-0159':'pilot-0327',
  'pilot-0090':'pilot-atp-20', 'pilot-osm-436':'pilot-0332', 'pilot-osm-477':'pilot-atp-35',
  'pilot-osm-1054':'pilot-atp-34', 'pilot-osm-554':'pilot-atp-32', 'pilot-osm-330':'pilot-atp-30',
  'pilot-0351':'pilot-atp-29', 'pilot-osm-1083':'pilot-atp-28', 'bucees-osm-297790958461':'bucees-40',
  'bucees-atp-6':'bucees-42', 'bucees-45':'bucees-atp-45', 'bucees-34':'bucees-atp-8',
  'bucees-atp-3':'bucees-ky-richmond', 'bucees-atp-13':'bucees-tx-hillsboro',
  'bucees-atp-1':'bucees-va-mountcrawford', 'caseys-way-794164597':'caseys-atp-273',
  'caseys-node-9948633629':'caseys-atp-282', 'caseys-way582007930':'caseys-atp-333',
  'caseys-node-11048684908':'caseys-node-11048684907', 'caseys-way-317967579':'caseys-way-317967584',
  'caseys-way-386390784':'caseys-way-574835519', 'caseys-way-292500464':'caseys-way-860289268',
  'dunkin-367451':'dunkin-366278', 'loves-way-159180850':'loves-atp-169',
  'loves-new-wilmington-il':'loves-atp-425', 'loves-way-1255421843':'loves-way-1067719938',
  'loves-node-13999452269':'loves-way-1212472212', 'maverik-0009':'maverik-0008',
  'maverik-osm-4382741117775':'maverik-0018', 'maverik-osm-3504081106956':'maverik-0025',
  'maverik-0036':'maverik-0035', 'maverik-4382741117776':'maverik-0068', 'maverik-0105':'maverik-0104',
  'maverik-4382741117816':'maverik-0185', 'maverik-4382741117785':'maverik-0389',
  'maverik-osm-4037411118645':'maverik-0445', 'maverik-atp-1':'maverik-0506',
  'maverik-4382741117938':'maverik-kg-35', 'maverik-4382741117917':'maverik-kg-50',
  'node__1428427554':'node__11157819678', 'node__1383954690':'node__12513048658',
  'node__12548048547':'node__13019781379', 'node__2797917337':'node__1383935410',
  'node__4850230829':'node__2186614190', 'node__3938479922':'node__2821326392',
  'node__1427273332':'node__8551468902', 'node__1427285902':'node__8551468902',
  'node__11399352963':'node__8872982377', 'qt-0282':'quiktrip-2023729928', 'qt-1020':'quiktrip-23007588',
  'royalfarms-4':'royalfarms-108', 'royalfarms-146':'royalfarms-145', 'royalfarms-216':'royalfarms-179',
  'royalfarms-7':'royalfarms-194', 'royalfarms-226':'royalfarms-227', 'royalfarms-11':'royalfarms-367',
  'royalfarms-159':'royalfarms-452', 'rutters-68':'rutters-67', 'sheetz-atp-672':'sheetz-672',
  'sheetz-atp-698':'sheetz-698', 'sheetz-atp-757':'sheetz-757', 'sheetz-way-1234978225':'sheetz-774',
  'sheetz-way-1319375351':'sheetz-atp-726', 'sheetz-node-10214823340':'sheetz-atp-728',
  'sheetz-way-1301227358':'sheetz-atp-748',
  'sheetz-439-richmond-street-painesville-ohio-44077':'sheetz-atp-786',
  'sheetz-way-1502709367':'sheetz-atp-813', 'sheetz-4900-west-gate-city-boulevard':'sheetz-atp-899',
  'node__9414336762':'node__3481938971', 'node__9416800970':'node__3501161248',
  'way__1229646040':'node__9363968308', 'way__1016635353':'speedway-atp-129',
  'way__144058666':'speedway-atp-51', 'way__1037865749':'way__1037865750', 'node__6298353994':'way__1041553391',
  'way__1052089324':'way__1052089326', 'way__901712603':'way__1189774363', 'way__1456109772':'way__1456109771',
  'way__183504329':'node__1938901069', 'way__831558520':'way__307769114', 'node__9710002469':'way__324606984',
  'way__682577353':'way__682577349', 'way__836094224':'way__836094225', 'way__904181138':'way__904181137',
  'way__987246463':'way__987246461', 'stewarts-osm-448304745113':'brushton-washingtonst',
  'stewarts-osm-436009732635':'fairhaven-dutton', 'stewarts-osm-433650737007':'lakegeorge-us9S',
  'stewarts-atp-9':'oxford-ncanalst', 'ta-way-225353603':'ta-node-11410928766',
  'ta-way-229451785':'ta-node-11691514720', 'ta-way-236740463':'ta-node-13908234772',
  'ta-node-2380499668':'ta-node-2295351549', 'travelcenters-atp-96':'ta-way-1033418543',
  'ta-way-1085893816':'ta-way-1085893815', 'ta-way-1085893823':'ta-way-1085893815',
  'ta-way-220520577':'ta-way-1109748368', 'ta-way-226826724':'ta-way-1131525972',
  'ta-way-226826723':'ta-way-1131525972', 'ta-way-1292774381':'ta-way-1172923860',
  'ta-node-4240022906':'ta-way-1329758601', 'ta-way-164863961':'ta-way-1329758601',
  'ta-node-13908279067':'ta-way-1331883118', 'travelcenters-atp-85':'ta-way-1372919675',
  'ta-way-226885455':'ta-way-1416276171', 'ta-node-12305191074':'ta-way-217563906',
  'ta-node-2086293852':'ta-way-217811570', 'ta-way-220525336':'ta-way-220525339',
  'ta-node-12323260378':'ta-way-220547359', 'ta-node-1657015262':'ta-way-220646271',
  'ta-way-220734028':'ta-way-220734030', 'ta-node-10713319255':'ta-way-220781614',
  'ta-way-220781615':'ta-way-220781614', 'ta-node-4607519638':'ta-way-220797568',
  'ta-way-221391766':'ta-way-221391765', 'ta-way-225353624':'ta-way-225353622',
  'ta-way-226825758':'ta-way-226825760', 'ta-way-189582919':'ta-way-226826520',
  'ta-node-2604505366':'ta-way-226879591', 'ta-way-226929751':'ta-way-226929752',
  'ta-way-226931517':'ta-way-226931520', 'ta-way-1312085700':'ta-way-229301328',
  'ta-way-229301326':'ta-way-229301328', 'ta-way-1075813608':'ta-way-229597965',
  'ta-node-5380992621':'ta-way-27726749', 'travelcenters-atp-39':'ta-way-378595182',
  'ta-way-229594879':'ta-way-38847076', 'ta-way-449496089':'ta-way-408875112',
  'ta-node-10121730014':'ta-way-408882659', 'ta-node-10088156758':'ta-way-99616308',
  'ta-way-1023361440':'travelcenters-atp-113', 'ta-way-1330191609':'travelcenters-atp-118',
  'ta-way-99624697':'travelcenters-atp-125', 'ta-way-229305022':'travelcenters-atp-40',
  'ta-way-220511735':'travelcenters-atp-65', 'ta-way-568530035':'travelcenters-atp-78',
  'ta-way-229347705':'travelcenters-atp-83', 'ta-way-217812360':'travelcenters-atp-84',
  'wawa-atp-42':'node-4635115802', 'wawa-osm-402230742676':'wawa-atp-146',
  'wawa-osm-279386823110':'wawa-atp-74', 'wawa-osm-5440':'wawa-atp-8', 'wawa-atp-166':'way-1300119640',
  'wawa-atp-38':'way-250979944', 'wawa-atp-32':'way-775315667', 'wawa-atp-39':'way-98965836',
  'latham-wellness':'latham-loudonN', 'circlek-boardman-frontst':'circlek-boardman-mainst',
  'circlek-alexandria-50thavew':'holiday-node-3187764587',
  'holiday-node-3187970126':'circlek-alexandria-hwy29s',
  'circlek-alexandria-nnokomisne':'holiday-way-1131990360',
  'circlek-applevalley-149thst':'holiday-way-528261605', 'circlek-ardenhills-cre':'holiday-way-165796933',
  'holiday-node-9195856062':'circlek-baxter-dellwooddrn', 'circlek-becker-165thave':'holiday-way-689315894',
  'holiday-ck-2746104':'circlek-bemidji-paulbunyandrs', 'holiday-node-4358578239':'circlek-billings-6thaven',
  'holiday-way-705857880':'circlek-billings-emberln', 'circlek-billings-grandave':'holiday-way-640310289',
  'holiday-node-10068129401':'circlek-billings-grandave-3',
  'circlek-blaine-northtowndr':'holiday-node-2621544156', 'circlek-blaine-ulyssesstne':'holiday-way-351202067',
  'circlek-bloomington-normandaleblvd':'holiday-way-228832189',
  'circlek-bloomington-woldshakopeerd':'holiday-way-89060784',
  'circlek-brooklynpark-edinburghcenterdr':'holiday-way-874719304',
  'circlek-brooklynpark-jeffersonlnn':'holiday-way-764285128',
  'circlek-brooklynpark-wbroadway':'holiday-way-763960972',
  'holiday-ck-2746412':'circlek-burnsville-nicolletave', 'circlek-cambridge-mainsts':'holiday-way-770991793',
  'circlek-cambridge-opportunityblvdn':'holiday-way-769569591',
  'circlek-charlevoix-bridgests':'holiday-node-7805320595', 'holiday-way-546613160':'circlek-chino-grandave',
  'circlek-coeurdalene-whaycraftave':'holiday-way-1097424553',
  'circlek-columbus-lakedr':'holiday-way-1315604845',
  'circlek-coonrapids-coonrapidsblvdnw':'holiday-way-102924000',
  'circlek-cottagegrove-jorgensenlns':'holiday-way-1206734798',
  'circlek-crystal-36thaven':'holiday-way-761308074', 'holiday-way-706530042':'circlek-deerriver-mainavee',
  'circlek-devilslake-hwy2w':'holiday-way-1230581470', 'holiday-ck-2746409':'circlek-duluth-millertrunkhwy',
  'circlek-duluth-sboundaryave':'holiday-way-1038153064', 'circlek-eagan-cliffrd':'holiday-way-528933355',
  'circlek-eagan-diffleyrd':'holiday-way-515404696', 'circlek-eagan-diffleyrd-2':'holiday-way-529038290',
  'circlek-eagan-holidayln':'holiday-way-451291450', 'circlek-eagan-nicolsrd':'holiday-node-2395272480',
  'circlek-eagleriver-nrailroadst':'holiday-way-328899142',
  'circlek-eagleriver-srailroadst':'holiday-way-331959286',
  'circlek-eauclaire-birchst':'holiday-node-5764329947', 'circlek-eauclaire-craigrd':'holiday-way-964896404',
  'holiday-way-102923838':'circlek-eauclaire-nclairemontave',
  'circlek-edenprairie-dellrd':'holiday-node-5627517140',
  'circlek-edenprairie-flyingclouddr':'holiday-way-114351304',
  'circlek-edina-edinaindustrialblvd':'holiday-way-145292450',
  'holiday-way-827846049':'circlek-elkriver-businesscenterdr', 'holiday-ck-2746481':'circlek-ellsworth-wmainst',
  'circlek-fargo-36thaves':'holiday-node-11184756892', 'holiday-ck-2746124':'circlek-fargo-nuniversitydr',
  'circlek-fergusfalls-sunionave':'holiday-way-996354754', 'circlek-fridley-57thavene':'holiday-way-219848978',
  'circlek-fridley-hackmannavene':'holiday-way-933658846', 'circlek-gladstone-n9thst':'holiday-way-372419031',
  'circlek-goldenvalley-booneaven':'holiday-way-747140203',
  'circlek-goldenvalley-wayzatablvd':'holiday-way-411529916',
  'circlek-grandforks-32ndaves':'holiday-way-188829558',
  'circlek-grandforks-swashingtonst-2':'holiday-node-11191693500',
  'circlek-greatfalls-3rdstnw':'holiday-node-11209004824',
  'circlek-greatfalls-foxfarmrd':'holiday-node-9269429408',
  'circlek-greatfalls-nwbypass':'holiday-node-11209075893', 'circlek-hopkins-11thaves':'holiday-way-79873396',
  'circlek-hudson-ssecondst':'holiday-way-264216804', 'circlek-hutchinson-ushwy15':'holiday-way-1507143451',
  'circlek-invergroveheights-econcordblvd':'holiday-way-451490070',
  'circlek-ironmountain-sstephenson':'holiday-node-7774560011',
  'circlek-jordan-triangleln':'holiday-way-277652434', 'circlek-lakeelmo-manningaven':'holiday-way-1043303487',
  'circlek-lakeland-stcroixtrls':'holiday-way-264708874', 'circlek-lakeville-ipavaaven':'holiday-way-528002425',
  'circlek-lakeville-kenrichave':'holiday-way-530959633',
  'circlek-lilydale-sibleymemorialhwy':'holiday-way-531594233',
  'circlek-linolakes-21staves':'holiday-node-8081796484', 'holiday-ck-2746376':'circlek-linolakes-lakedr',
  'circlek-littlefalls-1stavene':'holiday-way-1102564327', 'circlek-luverne-sknissave':'holiday-way-546161826',
  'circlek-mankato-adamsst':'holiday-way-630686589', 'circlek-maplegrove-96thaven':'holiday-way-312981991',
  'circlek-maplegrove-basslakerd':'holiday-way-317995635',
  'circlek-maplewood-mcknightrds':'holiday-way-967135532',
  'circlek-minneapolis-broadwaystne':'holiday-way-118402696',
  'circlek-minneapolis-cedaraves':'holiday-way-111293750',
  'circlek-minneapolis-centralavene-2':'holiday-way-1230490765',
  'circlek-minneapolis-nwashingtonave':'holiday-way-199807568',
  'circlek-monticello-7thstw':'holiday-way-429652313', 'holiday-way-1027060063':'circlek-monticello-oakwooddr',
  'circlek-moorhead-28thaves':'holiday-way-599979285', 'circlek-mora-shwy65':'holiday-way-578653709',
  'holiday-ck-2746203':'circlek-newberry-statehwym123', 'circlek-newrichmond-hwy64':'holiday-way-508199343',
  'holiday-ck-2746166':'circlek-nisswa-cr77', 'circlek-northbranch-mainst':'holiday-way-1203413805',
  'circlek-northbranch-stcroixtrl-2':'holiday-way-1115736498',
  'circlek-northsaintpaul-margaretstn':'holiday-way-508026535',
  'holiday-way-1229144857':'circlek-pineriver-frontst', 'circlek-plymouth-campusdr':'holiday-way-602298969',
  'circlek-prescott-broadstn':'holiday-node-6087060185',
  'circlek-princeton-rumriverdrs':'holiday-node-6530774375',
  'circlek-proctor-wskylinepkwy':'holiday-way-264339180', 'circlek-rapidcity-eglinst':'holiday-way-780622711',
  'circlek-rapidcity-ehwy44':'holiday-node-11201000469', 'circlek-rapidcity-omahast':'holiday-node-11203984018',
  'circlek-rhinelander-ecourtneyst':'holiday-node-6174205019', 'circlek-rice-emainst':'holiday-node-1025273500',
  'circlek-rogers-mainst':'holiday-way-560226981', 'circlek-rogers-sdiamondlakerd':'holiday-way-102923852',
  'circlek-rosemount-chippendaleave':'holiday-way-504404781',
  'circlek-roseville-larpenteuravewest':'holiday-way-1363870802',
  'holiday-ck-2746463':'circlek-royalton-ushwy10', 'circlek-rushcity-w4thst':'holiday-way-1259558570',
  'circlek-saintignace-ushwy2w':'holiday-node-11149289634',
  'circlek-saintjoseph-ncollegeave':'holiday-way-697179867',
  'circlek-saintlouispark-wlakest':'holiday-way-509547421',
  'circlek-saintmichael-larabeeavene':'holiday-way-553839916',
  'circlek-saintpaul-comoave':'holiday-way-154248409', 'circlek-saintpaul-marshallave':'holiday-way-307757186',
  'circlek-saintpaul-wabashasts':'holiday-way-168883202', 'holiday-ck-2746447':'circlek-saukcentre-smain',
  'circlek-saukrapids-2ndaven':'holiday-way-771705093', 'circlek-savage-egandr':'holiday-way-42741192',
  'circlek-shakopee-eaglecreekblvd':'holiday-way-42963535',
  'circlek-shakopee-greenwoodct':'holiday-way-227034867',
  'circlek-sheridan-ebrundageln':'holiday-way-208007272', 'holiday-way-675551580':'circlek-spokane-ndivision',
  'circlek-superior-e2ndst':'holiday-way-48488138', 'circlek-vadnaisheights-creeast':'holiday-way-1236624627',
  'circlek-virginia-s12thavew':'holiday-node-4368642730', 'holiday-ck-2746235':'circlek-warroad-stateavene',
  'circlek-wayzata-ewayzatablvd':'holiday-way-88160595',
  'circlek-whitebearlake-centervillerd':'holiday-way-102923635',
  'circlek-whitebearlake-ecountyrdf':'holiday-way-126856796',
  'circlek-whitebearlake-nhwy61':'holiday-way-694095726', 'circlek-willmar-1ststs':'holiday-way-332624194',
  'circlek-woodbury-woodlanedr':'holiday-way-507860906', 'circlek-zimmerman-hwy169':'holiday-way-867154875',
  'circle-k-2653852':'holiday-way-201711955', 'kwiktrip-1212':'circlek-chippewafalls-commercialblvd',
  'mapco-35545336':'circlek-columbus-centralave', 'node__7209914861':'circlek-eastbethel-187thlanene',
  'way__992529755':'circlek-lafayette-parkeastblvd', 'way__155934567':'circlek-warrenville-s600rt59',
  'qt-0415':'circlek-maricopa-njohnwaynepkwy-2', 'quiktrip-osm-az-scottsdale':'circlek-scottsdale-nhaydenrd-2',
  'node-5621221632':'circlek-wayne-hamburgtpke',
  'circlek-casagrande-eflorenceblvd-2':'circlek-casagrande-eflorenceblvd-3',
  'circlek-chandler-sgilbertroad':'circlek-chandler-sgilbertrd',
  'circlek-chandler-wchandlerblvd-4':'circlek-chandler-wchandlerblvd-6',
  'circlek-glendale-wbellrd':'circlek-glendale-wbellrd-2',
  'circlek-mesa-emcdowellroad':'circlek-mesa-npowerrd-2', 'circlek-normal-wmainst':'circlek-normal-nmain-2',
  'circlek-ofallon-hartmanln':'circlek-shiloh-thouvenotln',
  'circlek-phoenix-eunionhillsdrive':'circlek-phoenix-eunionhillsdr-2',
  'circlek-phoenix-wglendaleave':'circlek-phoenix-wglendaleave-3',
  'circlek-springfield-adlaistevensondr':'circlek-springfield-stevensondr-2',
  'circle-k-2708914':'circle-k-2707232', 'circle-k-2707344':'circle-k-2707343',
  'circle-k-2707304':'circlek-wesleychapel-curleyrd', 'circle-k-2707254':'circle-k-2707253',
  'circle-k-2707298':'circle-k-2707297', 'node__3748099538':'way__994103323', 'way__832389526':'way__832389513',
  'quickchek-atp-33':'quickchek-way-406489775', 'quickchek-node-13156786008':'quickchek-atp-22',
  'racetrac-33-890323-84-750275':'racetrac-4597-jimmy-lee-smith-parkway-hiram-ga-30141',
  'racetrac-osm-292048821828':'racetrac-atp-2509', 'caseys-way-1122445904':'caseys-way-704230377',
  'plaidpantry-node-13485342225':'plaidpantry-node-3721215312', 'node__2623014627':'way__266879142',
  'node__9173283016':'node__2623014636', 'mapco-31449241':'circlek-calhoun-hwy53eastse',
  'circlek-eauclaire-hwy93':'kwiktrip-1956',
  'way__770418497':'way__834208571'
};
(function(){
  const params = new URLSearchParams(window.location.search);
  // A link shared before the id rename carries the raw form (?loc=node%2F123). Normalise it so
  // those links keep resolving; meta.srcId holds the original if it is ever needed.
  const rawTarget = params.get('loc');
  const asked = rawTarget ? fsId(rawTarget) : rawTarget;
  let targetId = Object.hasOwn(MERGED_PINS, asked || '') ? MERGED_PINS[asked] : asked;
  if(!targetId) return;

  // Attribution: where did this deep link come from? ("guide" = an SEO page,
  // absent = a link someone shared directly.)
  const source = params.get('utm_source') || 'direct_share';
  const campaign = params.get('utm_campaign') || '';
  const open = (retry) => {
    const target = locationsById[targetId];
    const found = Boolean(target && markers[targetId]);
    if(found){
      zoomToMarker(markers[targetId]);
      /* ?rate=N from a guide page's star row: they tapped N stars there, so carry it through the
       * same nearby check as a tap here — once the card is open and its handlers are attached.
       * Kept inside this branch: v2.87.0 put it between `if(found)` and the `else` chain below,
       * so every link that DID open its place also said "Couldn't load that listing". */
      const rateVal = Number(params.get('rate'));
      if(rateVal >= 1 && rateVal <= 5 && Number.isInteger(rateVal)) rateWhenCardReady(target, rateVal);
    }
    /* Never leave someone who tapped "Open in BathroomReport" looking at a map with no card and
     * no word why. A cafe region that didn't download gets one retry; anything else is said. */
    else if(!retry && mayBeUnloaded(targetId)) showHideToast('Still loading that place\u2026', () => find(20000).then(() => open(true)), 'Try again');
    else showHideToast("Couldn\u2019t load that listing. It may have moved or closed \u2014 the map still works from here.");
    track('deeplink_open', {
      loc_id: targetId,
      chain: (target && target.n) || '',
      source: source,
      campaign: campaign,
      // false = the link pointed at a pin we no longer have (renamed/removed id),
      // which is the signal that a stale /guide/ page is still in Google's index.
      resolved: found
    });
  };
  /* A public restroom, Dunkin' or Starbucks link names a place whose region is not downloaded yet.
   * With &at= (see mapLinkFor) the map goes to that area at once and one region is fetched.
   * Without it (older links, /guide/ pages) the id alone doesn't say where the place is, so the
   * regions are searched. Every link to a public restroom outside the starting view used to end
   * at "Couldn't load that listing". */
  const at = (params.get('at') || '').split(',').map(Number);
  const hasAt = at.length === 2 && at.every(Number.isFinite) && at[0] >= 17 && at[0] <= 72 && at[1] >= -180 && at[1] <= -60;
  const find = async (ms) => {
    if(hasAt) await ensureRegionsNear(at[0], at[1], 3, ms, true);
    if(!locationsById[targetId]) await followMove();
    if(!locationsById[targetId]) await ensurePlacesLoaded([targetId], ms);
  };
  const followMove = async () => { const to = (await movedIds())[targetId]; if(typeof to === 'string') targetId = to; };
  if(locationsById[targetId]) open();
  else if(!mayBeUnloaded(targetId)) followMove().then(() => mayBeUnloaded(targetId) ? find(15000) : null).then(() => open(false));
  else {
    if(hasAt) try{ map.setView(at, 14, { animate: false }); }catch(e){}
    showHideToast('Finding that place\u2026');
    find(15000).then(() => { hideHideToast(); open(false); });
  }

  // Strip loc + any utm_* so the URL is shareable and refresh-safe. GA4 has already
  // captured them by this point. replaceState leaves no extra history entry.
  const keep = new URLSearchParams();
  params.forEach((v, k) => {
    if(k !== 'loc' && k !== 'at' && k !== 'view' && k !== 'rate' && !k.startsWith('utm_')) keep.append(k, v);
  });
  const qs = keep.toString();
  history.replaceState({}, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
})();

/* Pins show open / unknown / closed, and that changes with the clock. Once a minute (and when
 * the app comes back to the foreground) recompute the state of the pins near the viewport and
 * swap the icon only where it changed. Pins with an open popup are left alone, the same rule
 * as the zoom handler. If anything changed, applyFilters() re-runs so a place that just closed
 * leaves the map when "Hide confirmed closed" is on. */
function refreshPinOpenStates(){
  if(document.hidden) return;
  const area = map.getBounds().pad(0.5);
  let changed = false;
  for(const id in markers){
    const m = markers[id];
    const loc = m.locationData || locationsById[id];
    if(!loc || !area.contains(m.getLatLng())) continue;
    if(pinOpenState(loc) === m._brPinState && isRatedByMe(id) === !!m._brMine) continue;
    changed = true;
    if(!m.isPopupOpen()) m.setIcon(makeIcon(id));
  }
  if(changed) applyFilters();
}
setInterval(refreshPinOpenStates, 60000);
/* A rating made with the card open can't add its ✓ then — swapping the icon under an open popup
 * closes it on some phones. So check again the moment the card closes. Next tick, because
 * isPopupOpen() is still true while popupclose handlers run. */
map.on('popupclose', () => setTimeout(refreshPinOpenStates, 0));
document.addEventListener('visibilitychange', refreshPinOpenStates);
map.on('moveend', () => { clearTimeout(refreshPinOpenStates._t); refreshPinOpenStates._t = setTimeout(refreshPinOpenStates, 400); });

// Resize every pin whenever the zoom level changes
let lastMetroZoomOk = null;
let lastRestZoomOk = null;
let _lastIconSize = sizesForZoom(map.getZoom()).rated; // markers were just built at this bucket
map.on('zoomend', () => {
  // Icons only change when the zoom crosses a size bucket (sizesForZoom has 5 buckets).
  // Zooming within a bucket used to re-set the icon on all ~9,000 markers for no visual
  // change at all; now the whole loop is skipped unless the bucket actually changed.
  const iconSize = sizesForZoom(map.getZoom()).rated;
  if(iconSize !== _lastIconSize){
    _lastIconSize = iconSize;
    seedLocations.forEach(loc => {
      const m = markers[loc.id];
      if(!m) return;
      if(m.isPopupOpen()) resizeOpenMarkerIcon(m); // resize in place; never swap icon on an open popup
      else m.setIcon(makeIcon(loc.id));
    });
  }
  // Metro + rest-area zoom gates: only re-run the membership filter when crossing a threshold, not
  // on every zoom step — applyFilters iterates all markers, so this keeps zooming cheap.
  const metroZoomOk = map.getZoom() >= METRO_MIN_ZOOM;
  const restZoomOk = map.getZoom() >= REST_MIN_ZOOM;
  if(metroZoomOk !== lastMetroZoomOk || restZoomOk !== lastRestZoomOk){
    lastMetroZoomOk = metroZoomOk;
    lastRestZoomOk = restZoomOk;
    applyFilters();
  }
});

// Day keys aligned to Date.getDay() (0=Sunday). A location may carry per-day hours
// (loc.hours, set by an admin correction) which take precedence over the single
// loc.hrs window. Each day's value is "24", "HHMM-HHMM", "closed", or missing (unknown).
const HRS_DAY_KEYS = ['sun','mon','tue','wed','thu','fri','sat'];
// A location may carry per-day hours (loc.hours) which take precedence over the single
// loc.hrs window. Each day's value is "24", "HHMM-HHMM", "closed", or missing (unknown).
/* What is open is worked out in one place, hours.js, on the PLACE's clock: its time zone comes from where
 * it is. Beside a zone boundary the zone isn't known; there this phone's clock stands in, if the phone is
 * near enough for that to be fair (openNowConfident). */
const BRH = window.BRHours || { zoneAt: () => '', clock: () => ({ y: 2000, m: 1, d: 1, day: 0, hm: 0 }), verdict: () => ({ open: null, code: null }) };
function placeZone(loc){ return loc._zone === undefined ? (loc._zone = BRH.zoneAt(loc.lat, loc.lng)) : loc._zone; }
// Noon on the place's own date, `days` from today: a date whose day, month and year are the place's.
function placeDate(loc, ms, days){ const c = BRH.clock(placeZone(loc), ms === undefined ? Date.now() : ms); return new Date(c.y, c.m - 1, c.d + (days || 0), 12); }
// A place's hours code for one date: per-day hours win over the single window.
function hrsCodeOn(loc, date){
  let v = loc.hrs;
  if(loc.hours && typeof loc.hours === 'object' && Object.keys(loc.hours).length) v = loc.hours[HRS_DAY_KEYS[date.getDay()]];
  if(v === 'solar') return solarHrs(loc, date).value;
  if(v === 'season') return seasonHrs(loc, date).value;
  return v === undefined || v === null ? null : v;
}
function placeVerdict(loc, ms){
  if(!loc) return { open: null, code: null };
  if(!hasPerDayHours(loc) && (loc.hrs === '24' || loc.hrs === 'closed' || !loc.hrs)) return { open: loc.hrs ? loc.hrs === '24' : null, code: loc.hrs || null };   // most places; no clock needed
  const at = BRH.clock(placeZone(loc), ms);
  return BRH.verdict(days => hrsCodeOn(loc, new Date(at.y, at.m - 1, at.d + days, 12)), at);
}
// The hours that count right now: today's, or last night's while they still run (10 PM to 2 AM, at 1 AM).
function todayHrsString(loc){ return placeVerdict(loc, Date.now()).code || null; }

/* Sunrise-to-sunset style hours (hrs "solar", from OpenStreetMap text like "sunrise-sunset" or
 * "08:00-sunset"). The times move every day, so they are worked out for the date and the place's
 * latitude by hours-osm.js — the same parser the bake uses — and then behave like any other
 * "HHMM-HHMM" window. Cached per place per day. { value, label } or { value:null } if unavailable. */
/* Seasonal hours (hrs "season"): read from the OpenStreetMap text for the actual date. A date no
 * rule covers is closed (the bake only marks values the parser fully understands — osm-week.js),
 * so out of season this returns "closed" with the date it reopens. */
function seasonHrs(loc, date){
  const r = solarHrs(loc, date);
  if(r.value) return r;
  return { value: 'closed', label: null, outOfSeason: true };
}
function seasonReopens(loc){
  const d = placeDate(loc);
  for(let i = 1; i <= 366; i++){
    d.setDate(d.getDate() + 1);
    const v = solarHrs(loc, d).value;
    if(v && v !== 'closed') return { days: i, label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
  }
  return null;
}
const _solarCache = new Map();
function isSolarToday(loc){
  if(loc && loc.hours && typeof loc.hours === 'object' && Object.keys(loc.hours).length)
    return loc.hours[HRS_DAY_KEYS[placeDate(loc).getDay()]] === 'solar';
  return !!loc && loc.hrs === 'solar';
}
function solarHrs(loc, date){
  const raw = (loc.metroInfo && loc.metroInfo.hoursRaw) || (loc.meta && loc.meta.opening_hours) || '';
  if(!raw || !window.OsmHours) return { value: null, label: null };
  const key = loc.id + '|' + date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate();
  let r = _solarCache.get(key);
  if(!r){
    try{ r = window.OsmHours.todayDetail(raw, { date, lat: Number(loc.lat), lng: Number(loc.lng), solarOk: true, clock: ms => BRH.clock(placeZone(loc), ms) }); }
    catch(e){ r = null; }
    r = r && r.value ? r : { value: null, label: null };
    if(_solarCache.size > 2000) _solarCache.clear();
    _solarCache.set(key, r);
  }
  return r;
}

/* Only for the 1 place in 80 beside a time zone boundary, where the zone isn't known (placeZone). Within
 * this distance the phone's clock is a fair stand-in, at worst an hour off; past it, say nothing. */
const OPEN_NOW_CONFIDENT_MILES = 150;
// Everything isLocationOpenNow() reads is defined from here on; see pinOpenState().
_pinStatesReady = true;
setTimeout(refreshPinOpenStates, 0);

// Do we know what time it is there? With no position fix the device clock is the best guess available.
function openNowConfident(loc){
  if(placeZone(loc) || !lastKnownPos) return true;
  return milesBetween(lastKnownPos.lat, lastKnownPos.lng, Number(loc.lat), Number(loc.lng))
         <= OPEN_NOW_CONFIDENT_MILES;
}

// true, false, or null for unknown. Unknown is never hidden by the open-now filter.
function isLocationOpenNow(loc){ return isLocationOpenAt(loc, Date.now()); }
function isLocationOpenAt(loc, when){
  const v = placeVerdict(loc, +when);
  // 'closed' and '24' hold in every time zone; only a window depends on the clock.
  return v.open === null || v.code === '24' || v.code === 'closed' || openNowConfident(loc) ? v.open : null;
}

// Turns "0430-2400" into "4:30 AM – 12:00 AM", or "24" into "Open 24 hours"
function formatTime12h(hhmm){
  if(hhmm === 2400) hhmm = 0; // midnight, displayed as 12:00 AM
  const h = Math.floor(hhmm / 100);
  const m = hhmm % 100;
  const period = h >= 12 ? 'PM' : 'AM';
  let h12 = h % 12;
  if(h12 === 0) h12 = 12;
  return `${h12}:${String(m).padStart(2,'0')} ${period}`;
}

// True when a location carries a per-day schedule rather than one all-week window.
// Callers use this to label the displayed hours as TODAY's — without that label the same
// line silently means something different depending on the day it's read, which is
// misleading for anyone planning ahead rather than going right now.
function hasPerDayHours(loc){
  return !!(loc && loc.hours && typeof loc.hours === 'object' && Object.keys(loc.hours).length);
}

/* Hours that were ASSUMED, not read from a source for this place: rest areas the import took as
 * 24/7 (meta.hrsSrc "assumed_24_7") and stores given their chain's usual hours
 * (meta.hours_source "chain_default"). They still count for Open now — they are usually right —
 * but the card and the list say "unconfirmed". An admin fix in FlushPanel clears it. */
function hoursAssumed(loc){
  if(!loc || loc._hoursConfirmed) return false;
  const m = loc.meta || {};
  return m.hrsSrc === 'assumed_24_7' || m.hours_source === 'chain_default';
}
/* Hours taken from a state DOT's (or turnpike's) published rule for its rest areas — say whose
 * rule it is, with the source one tap away (tools/apply-dot-hours.js). */
function hoursSourceHtml(loc){
  const m = (loc && loc.meta) || {};
  if(loc._hoursConfirmed || m.hrsSrc !== 'state_dot' || !m.hrsSrcName) return '';
  const name = escapeHtml(m.hrsSrcName);
  // "most": the state says most, not all, of its rest areas are 24/7 — say exactly that.
  const text = m.hrsSrcScope === 'most' ? `most ${name} rest areas are 24/7, not all` : `per ${name}`;
  const url = /^https:\/\//.test(m.hrsSrcUrl || '') ? m.hrsSrcUrl : '';
  return url
    ? ` <a class="hours-source" href="${escapeHtml(url)}" target="_blank" rel="noopener">${text}</a>`
    : ` <span class="hours-source">${text}</span>`;
}
const UNCONFIRMED_HOURS_HTML = '<span class="hours-unconfirmed" title="Usual hours for this kind of place, not confirmed for this one">Unconfirmed</span>';

/* ---------- Store hours are not restroom access ----------
 * "Open now" from a chain's usual hours (hoursAssumed) says the STORE is probably open, nothing
 * about whether its restroom can be used. Those places stay on the map and in Bathroom Now, but
 * read "Store likely open · restroom access unverified" until someone checks.
 *
 * Verified access comes from two places only:
 *   1. An admin's in-person check: their answer to "How do you get in?" on the place card
 *      (adminAccessCheck), stored as amenityOverrides/{id}.access. The nightly bake copies these into
 *      access-checks.js (window.ACCESS_CHECKS) with the date, so Bathroom Now can rank on them
 *      without a read per place; a card that has loaded its override sees it at once.
 *   2. A community answer to "How do you get in?" that has reached the confirmation bar. */
const PILOT_ACCESS = (window.PILOT_ACCESS && typeof window.PILOT_ACCESS === 'object') ? window.PILOT_ACCESS : {};
const ACCESS_CHECKS = (window.ACCESS_CHECKS && typeof window.ACCESS_CHECKS === 'object') ? window.ACCESS_CHECKS : {};
const ACCESS_USABLE = new Set(['open', 'customers', 'key', 'code']);
function verifiedAccess(loc){
  if(!loc) return null;
  const baked = ACCESS_CHECKS[fsId(loc.id)] || null;
  const ov = amenityOverrideCache[loc.id];
  if(ov && 'access' in ov){
    // The live override wins over last night's copy, including a cleared one.
    if(ACCESS_USABLE.has(ov.access)) return { state: ov.access, date: (baked && baked.state === ov.access) ? baked.date : '', source: 'checked' };
  } else if(baked && ACCESS_USABLE.has(baked.state)){
    return { state: baked.state, date: baked.date || '', source: 'checked' };
  }
  const s = amenityCache[loc.id];
  const st = s ? confirmedState(amenityDefFor('access'), s.access) : null;
  if(st && ACCESS_USABLE.has(st)) return { state: st, date: '', source: 'visitors' };
  return null;
}
// In the pilot area (pilot-access.js `area`): any place there counts, there is no fixed list.
function isPilotStop(loc){
  const a = PILOT_ACCESS.area;
  return !!(loc && a && milesBetween(a.lat, a.lng, loc.lat, loc.lng) <= a.miles);
}
/* "Open now" said honestly: true only means the store when its hours were assumed. */
function likelyOpenOnly(loc, open){ return open === true && hoursAssumed(loc); }
function openWord(loc, open){
  if(open === true) return hoursAssumed(loc) ? 'Store likely open' : 'Open now';
  return open === false ? 'Closed now' : 'Hours listed';
}
const ACCESS_UNVERIFIED_HTML = '<span class="access-unverified">restroom access unverified</span>';
function verifiedAccessHtml(loc){
  const v = verifiedAccess(loc);
  if(!v) return '';
  const label = escapeHtml((amenityDefFor('access').stateLabels || {})[v.state] || v.state);
  const when = v.date ? ' · checked ' + escapeHtml(v.date) : (v.source === 'visitors' ? ' · confirmed by visitors' : ' · checked in person');
  return `<div class="access-verified">${ico('check')} Restroom access checked: ${label}${when}</div>`;
}

function formatHrsDisplay(loc){
  const hrs = todayHrsString(loc);
  if(!hrs) return null;
  // "Sunrise to sunset · today 7:18 AM – 4:22 PM": the rule, then what it means today.
  if(loc.hrs === 'season'){
    const t = seasonHrs(loc, placeDate(loc));
    if(t.value === 'closed'){
      // Closed for more than a week ahead (out of season, or an explicit "Oct-May off") reads as a season.
      const back = seasonReopens(loc);
      if(t.outOfSeason || !back || back.days > 7) return 'Closed for the season' + (back ? ' · reopens ' + back.label : '');
      return 'Closed today · seasonal hours';
    }
    if(t.value === '24') return 'Open 24 hours · seasonal hours';
    if(t.label && !openNowConfident(loc)) return t.label + ' · seasonal hours';
    const q = String(t.value).split('-').map(n => parseInt(n, 10));
    return `${t.label ? t.label + ' · today ' : ''}${formatTime12h(q[0])} – ${formatTime12h(q[1])} · seasonal hours`;
  }
  if(isSolarToday(loc)){
    const d = solarHrs(loc, placeDate(loc)), p = String(d.value).split('-').map(n => parseInt(n, 10));
    if(!openNowConfident(loc)) return d.label || 'Daylight hours';   // no time zone, and the phone is far away
    return `${d.label || 'Daylight hours'} · today ${formatTime12h(p[0])} – ${formatTime12h(p[1])}`;
  }
  if(hrs === 'closed') return 'Closed today';
  if(hrs === '24') return 'Open 24 hours';
  const parts = hrs.split('-');
  if(parts.length !== 2) return null;
  const open = parseInt(parts[0], 10);
  const close = parseInt(parts[1], 10);
  if(isNaN(open) || isNaN(close)) return null;
  return `${formatTime12h(open)} – ${formatTime12h(close)}${otherClock(loc) ? ' local time' : ''}`;
}
// Is it a different time there than on this phone?
function otherClock(loc){
  const z = placeZone(loc), now = Date.now();
  return !!z && BRH.clock(z, now).hm !== BRH.clock('', now).hm;
}

// Admin corrections (hours, address, coordinates, phone) live in the Firestore
// `overrides` collection and are merged over the built-in location data at load, so a
// fix made in FlushPanel shows up without a redeploy. Best-effort: if this fails, the
// static data still works. Reads are public per the security rules.
/* One read: public/overrides holds every live override in one map (FlushPanel keeps it in step;
 * tools/sync-override-summary.js rebuilds it nightly). Reading the collection cost one read per
 * override per visit, and says which admin made each one, so only admins can read it. */
async function loadOverrides(){
  try{
    const {db, doc, getDoc} = await fb();
    const entries = [];
    const sum = await getDoc(doc(db, 'public', 'overrides'));
    const l = sum.exists() && sum.data().l;
    if(l && typeof l === 'object') for(const [id, data] of Object.entries(l)) entries.push([id, data]);
    let coordsMoved = false;
    entries.forEach(([id, data]) => {
      const loc = locationsById[id];
      if(!loc) return; // an override for a location we don't ship — ignore safely
      if(applyOverrideToLocation(loc, data || {})) coordsMoved = true;
    });
    // If any pin moved, re-evaluate which markers are in view.
    if(coordsMoved && typeof applyFilters === 'function') applyFilters();
  }catch(e){ /* overrides are optional; keep the static data */ }
}

// Merge one override document onto its location record (in place) and refresh its
// marker/popup. Returns true if the coordinates changed (so the pin was moved).
function applyOverrideToLocation(loc, data){
  // Permanent removal flag (bad data / not-a-real-location / permanently closed). If live
  // overrides are enabled, this pulls the marker off the map immediately; the bake step deletes
  // the record for good.
  if(data.remove === true || data.hidden === true){
    loc._removed = true;
    const m = markers[loc.id];
    if(m){ try{ markerCluster.removeLayer(m); }catch(e){} delete markers[loc.id]; }
    return false;
  }
  ['hrs','addr','city','state','zipCode','phone'].forEach(f => {
    if(data[f] !== undefined) loc[f] = data[f];
  });
  if(data.hours !== undefined) loc.hours = data.hours;   // per-day hours map ({} clears it)
  if(data.hrs !== undefined || data.hours !== undefined) loc._hoursConfirmed = true;   // an admin set them
  if(data.locName !== undefined) loc.n = data.locName;   // corrected display name
  let coordsMoved = false;
  if(typeof data.lat === 'number' && typeof data.lng === 'number'){
    coordsMoved = (data.lat !== loc.lat || data.lng !== loc.lng);
    loc.lat = data.lat; loc.lng = data.lng; loc._zone = undefined;
  }
  const marker = markers[loc.id];
  if(marker){
    if(coordsMoved) marker.setLatLng([loc.lat, loc.lng]);
    if(marker.getPopup()) marker.setPopupContent(popupHtml(loc, ratingsCache[loc.id], myVoteCache[loc.id]));
    if(marker.isPopupOpen()){ wireCard(loc); loadCardParts(loc); }
  }
  return coordsMoved;
}

// "2 days ago" style formatting for showing when a location was last rated
/* The day in New York, as '2026-12-31'. The server publishes which day a rating was made, not the time
 * (a name, a place and a time together say where someone was), counted in this zone. */
const _nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
function nyDay(ts){ return _nyDay.format(new Date(ts)); }
function ratedAgo(ts){
  if(!ts) return null;
  const days = Math.max(0, Math.round((Date.parse(nyDay(Date.now())) - Date.parse(nyDay(ts))) / 864e5));
  if(days === 0) return 'today';
  if(days === 1) return 'yesterday';
  return days < 30 ? `${days} days ago` : relativeTimeFromNow(ts);
}
function relativeTimeFromNow(ts){
  if(!ts) return null;
  const diffMs = Date.now() - ts;
  if(diffMs < 0) return 'just now';
  const mins = Math.floor(diffMs / 60000);
  if(mins < 1) return 'just now';
  if(mins < 60) return `${mins} minute${mins===1?'':'s'} ago`;
  const hours = Math.floor(mins / 60);
  if(hours < 24) return `${hours} hour${hours===1?'':'s'} ago`;
  const days = Math.floor(hours / 24);
  if(days < 30) return `${days} day${days===1?'':'s'} ago`;
  const months = Math.floor(days / 30);
  if(months < 12) return `${months} month${months===1?'':'s'} ago`;
  const years = Math.floor(months / 12);
  return `${years} year${years===1?'':'s'} ago`;
}

let showAllLocations = false; // map hides confirmed-closed by default; the ☰ "Show all" toggle flips this
let hideInaccessible = false;  // opt-in: when true, hide only pins CONFIRMED not wheelchair-accessible

/* ---------- Map summary: score dots and the facts the filters need ----------
 *
 * public/pins is one document, maintained by the rating trigger, listing every place with a
 * rating or a community answer: { r: average, c: count, t: last rated, f: leading answers }.
 * One read per visit, cached on the device so the dots appear instantly next time and offline.
 * Before this the map knew a place's score only once its card had been opened. */
function pinInfo(id){ return _pins[fsId(id)] || null; }
/* The best score we have: the live aggregate if this session loaded it (fresher — it includes a
 * rating made a moment ago), otherwise the summary. */
function pinScore(id){
  const a = ratingsCache[id];
  if(a && a.bathroomCount > 0) return { r: a.bathroomSum / a.bathroomCount, c: a.bathroomCount, t: a.lastRatedAt || a.lastUpdated || 0 };
  const p = pinInfo(id);
  return (p && p.c > 0) ? { r: p.r, c: p.c, t: p.t || 0 } : null;
}
function scoreClass(id){
  const sc = pinScore(id);
  if(!sc) return '';
  const tone = sc.r >= 4 ? 'good' : sc.r >= 3 ? 'ok' : 'poor';
  return tone + ((sc.t && Date.now() - sc.t > SCORE_STALE_MS) ? ' stale' : '');
}
/* The leading community answer for one question: the live tally when this session has it,
 * otherwise the summary's. [state, count] or null. */
function communityLeading(loc, key){
  const live = amenityCache[loc.id] && amenityCache[loc.id][key];
  if(live){
    let best = null, bestN = 0, tied = false;
    for(const [k, n] of Object.entries(live)){
      if(!(n > 0)) continue;
      if(n > bestN){ best = k; bestN = n; tied = false; } else if(n === bestN) tied = true;
    }
    if(best && !tied) return [best, bestN];
    if(bestN > 0) return null;   // a live tie is an answer too: nobody is sure
  }
  const p = pinInfo(loc.id);
  return (p && p.f && Array.isArray(p.f[key])) ? p.f[key] : null;
}
async function loadPinSummary(){
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'public', 'pins'));
    _pins = (snap.exists() && snap.data().l) || {};
    try{ localStorage.setItem('brPins', JSON.stringify({ l: _pins, at: Date.now() })); }catch(e){}
  }catch(e){ return; }   // offline: keep the cached copy
  // Redraw only pins the summary mentions; the rest look exactly as they did.
  for(const k of Object.keys(_pins)){
    const id = k.replace(/__/g, '/');
    const m = markers[id] || markers[k];
    if(m && !(m.isPopupOpen && m.isPopupOpen())) m.setIcon(makeIcon(m.locationData ? m.locationData.id : id));
  }
  if(mustHaves.size) applyFilters();
}
setTimeout(loadPinSummary, 1200);

/* ---------- Chain scores ----------
 *
 * Most places have no rating yet, and a blank says nothing. But chains are consistent — that is
 * what GasBuddy's chain rankings rest on — so an unrated Stewart's can honestly say how Stewart's
 * bathrooms rate ELSEWHERE: "Stewart's Shops average 4.2★ across 85 ratings". Always labelled as
 * the chain's average, never shown as this place's score, and never drawn as a score dot.
 *
 * Built from the map summary (public/pins), weighted by each place's rating count. A chain needs
 * CHAIN_SCORE_MIN_RATINGS ratings across CHAIN_SCORE_MIN_PLACES places before it gets a line, so
 * one enthusiastic visitor can't speak for a chain. Public restrooms are not a chain and get none.
 * Recomputed only when the summary or the loaded places change. */
const CHAIN_SCORE_MIN_RATINGS = 10;
const CHAIN_SCORE_MIN_PLACES = 3;
let _chainScores = null, _chainScoresKey = '';
function chainScore(chainKey){
  if(!chainKey || isPublicRestroomChain(chainKey)) return null;
  const key = Object.keys(_pins).length + ':' + seedLocations.length;
  if(!_chainScores || _chainScoresKey !== key){
    _chainScores = {};
    for(const [k, p] of Object.entries(_pins)){
      if(!p || !(p.c > 0) || typeof p.r !== 'number') continue;
      const loc = locationsById[k] || locationsById[k.replace(/__/g, '/')];
      if(!loc) continue;
      const ch = loc.chain || DEFAULT_CHAIN_KEY;
      const a = _chainScores[ch] || (_chainScores[ch] = { sum: 0, count: 0, places: 0 });
      a.sum += p.r * p.c; a.count += p.c; a.places += 1;
    }
    _chainScoresKey = key;
  }
  const a = _chainScores[chainKey];
  if(!a || a.count < CHAIN_SCORE_MIN_RATINGS || a.places < CHAIN_SCORE_MIN_PLACES) return null;
  return { avg: a.sum / a.count, count: a.count, places: a.places };
}
function chainScoreLineHtml(loc){
  const cs = chainScore(loc.chain || DEFAULT_CHAIN_KEY);
  if(!cs) return '';
  const name = (CHAIN_REGISTRY[loc.chain] && CHAIN_REGISTRY[loc.chain].name) || 'This chain';
  return `<div class="chain-score-line">${escapeHtml(name)} bathrooms average <b>${cs.avg.toFixed(1)}\u2605</b> ` +
    `<span>across ${cs.count.toLocaleString()} ratings at ${cs.places.toLocaleString()} locations</span></div>`;
}

/* ---------- Must have: feature filters ----------
 *
 * Strict filters: turn one on and only places that match stay on the map. Unknown does not
 * match — "Wheelchair" means somebody has said it is accessible, not that nobody said it isn't
 * (the drawer's accessibility switch is the lenient version: hide only confirmed no).
 *
 * Signed in, all of them. Signed out, the ones in MUST_HAVES_PUBLIC;
 * the others are hidden and simply do not apply, so a visitor is never left with a filter
 * they cannot see or clear. */
function yesFrom(loc, key, staticYes){
  const lead = communityLeading(loc, key);
  if(lead) return lead[0] === 'yes';      // what visitors say wins over imported data
  return !!staticYes;
}
function passesMustHaves(loc){
  if(!mustHaves.size) return true;
  const keys = isLoggedIn() ? mustHaves : [...mustHaves].filter(k => MUST_HAVES_PUBLIC.has(k));
  for(const k of keys){ const t = MUST_HAVE_TESTS[k]; if(!t || !t(loc)) return false; }
  return true;
}
/* The three answers a filter can have about a place: 'yes', 'no' (somebody said so, or the data
 * does) or 'unknown'. The map and the list keep only 'yes'. Bathroom Now needs the difference: when
 * nothing nearby is a 'yes' it may offer an 'unknown', said plainly, but not a 'no'. */
const MUST_HAVE_AMENITY = { wheelchair: 'accessible', changing: 'changing', showers: 'shower' };
function mustHaveState(loc, k){
  if(MUST_HAVE_TESTS[k](loc)) return 'yes';
  const a = MUST_HAVE_AMENITY[k];
  if(a){
    const lead = communityLeading(loc, a);
    if(lead) return lead[0] === 'no' ? 'no' : 'unknown';
    if(k === 'wheelchair') return isConfirmedNotAccessible(loc) ? 'no' : 'unknown';
    return loc.confNo && loc.confNo[a] ? 'no' : 'unknown';
  }
  if(k === 'open') return isLocationOpenNow(loc) === false ? 'no' : 'unknown';
  if(k === 'good') return pinScore(loc.id) ? 'no' : 'unknown';
  if(k === 'walkin') return communityLeading(loc, 'access') || ['customer', 'key', 'restricted'].includes(accessState(loc)) ? 'no' : 'unknown';
  return 'unknown';
}
function mustHaveLabels(keys){ return MUST_HAVES.filter(m => keys.includes(m.key)).map(m => m.label).join(' \u00b7 '); }
/* A changed filter makes an open answer card or list wrong: close the card, rebuild the list. Called
 * from renderMustHaves, so signing in or out (which changes which filters apply) counts too. */
var _mustSig = null;
function noteMustHaveChange(){
  const sig = activeMustHaves().join();
  const was = _mustSig; _mustSig = sig;
  if(was === null || was === sig) return;
  if(document.querySelector('#nearestInfo .bathroom-now-card')) document.getElementById('nearestInfo').style.display = 'none';
  if(_listTab === 'near' && (isDesktop() || document.getElementById('listViewPanel').classList.contains('show'))) buildListView();
}
function clearMustHaves(){
  mustHaves.clear(); saveMustHaves(); renderMustHaves(); applyFilters();
  track('must_have', { key:'clear' });
}
function saveMustHaves(){ try{ localStorage.setItem('brMust', JSON.stringify([...mustHaves])); }catch(e){} }
function renderMustHaves(){
  const list = document.getElementById('mustHaveList');
  if(list && !list.childElementCount){
    list.innerHTML = MUST_HAVES.map(m =>
      `<button type="button" class="mh-chip" data-must="${m.key}" aria-pressed="false">${m.label}</button>`).join('');
  }
  const signedIn = isLoggedIn();
  list && list.querySelectorAll('.mh-chip').forEach(b => {
    const on = mustHaves.has(b.dataset.must);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.hidden = !signedIn && !MUST_HAVES_PUBLIC.has(b.dataset.must);
  });
  const active = activeMustHaves();
  const n = active.length;
  const badge = document.getElementById('mustBadge');
  if(badge){ badge.hidden = !n; badge.textContent = n ? String(n) : ''; }
  const bar = document.getElementById('mustBar');
  if(bar){
    const labels = MUST_HAVES.filter(m => active.includes(m.key)).map(m => m.label);
    bar.hidden = !n;
    bar.querySelector('.mb-text').textContent = n ? 'Only: ' + labels.join(' \u00b7 ') : '';
  }
  noteMustHaveChange();
}
document.getElementById('mustHaveList')?.addEventListener('click', (e) => {
  const b = e.target.closest('.mh-chip');
  if(!b) return;
  const k = b.dataset.must;
  if(mustHaves.has(k)) mustHaves.delete(k); else mustHaves.add(k);
  saveMustHaves(); renderMustHaves(); applyFilters();
  track('must_have', { key: k, on: mustHaves.has(k) });
  if(navigator.vibrate) navigator.vibrate(5);
});
document.getElementById('mustBarClear')?.addEventListener('click', clearMustHaves);
setTimeout(renderMustHaves, 0);

// A location counts as "confirmed not accessible" only when there's a negative signal AND no
// positive one. Unknown/untagged locations are never hidden — absence of data is not evidence of
// inaccessibility. All signals are baked (zero Firestore reads), so this is safe to run over every
// visible pin in applyFilters.
function isConfirmedNotAccessible(loc){
  const yes = (loc.conf && loc.conf.accessible)
    || (loc.osm && loc.osm.accessible)
    || loc.wheelchair === 'yes' || loc.wheelchair === 'designated';
  if(yes) return false;                                   // any positive confirmation keeps it visible
  // "limited" is not a confirmed no — hiding it would remove an option that may well work,
  // so it survives the filter while never being labelled fully accessible.
  if(isAccessLimited(loc)) return false;
  const no = (loc.confNo && loc.confNo.accessible)        // community-confirmed no
    || (loc.osm && loc.osm.accessibleNo)                  // OSM wheelchair=no
    || loc.wheelchair === 'no';                           // legacy baked no
  return !!no;
}

// How far beyond the visible map edges to still render pins, as a fraction of the
// viewport, so a small pan doesn't leave blank areas while new pins load in.
const MARKER_VIEWPORT_PAD = 0.3;

let _filterRunToken = 0;
function applyFilters(){
  // Process marker membership in small animation-frame batches. Authentication can change many
  // saved chain filters at once; doing thousands of MarkerCluster add/remove operations in one
  // synchronous burst can trigger iOS Safari's page-reload/crash behavior.
  const runToken = ++_filterRunToken;
  /* Time-budgeted batching instead of a fixed count.
   *
   * A fixed 350 meant 27,307 markers took 78 animation frames — roughly 1.25s of pure frame
   * scheduling before counting any actual work, and the number went stale as the dataset grew.
   * Working to a time budget adapts: a fast phone does thousands per frame, a slow one does
   * fewer and stays responsive, and it never needs retuning when more locations land.
   *
   * BATCH_CAP still bounds each frame. The original 350 existed because thousands of
   * synchronous MarkerCluster add/remove calls could trigger iOS Safari's reload behaviour;
   * the cap keeps that protection while letting capable devices go faster. */
  const FRAME_BUDGET_MS = 8;     // leaves room in a 16ms frame for rendering
  const BATCH_CAP = 2000;        // hard ceiling per frame, iOS safety
  const BATCH_MIN = 200;         // always make progress even on a slow frame

  // Viewport-first ordering: at ~23,000 locations a full pass takes 65+ animation frames
  // (2+ seconds), and in file order the user's own area could be processed LAST. Partition
  // the indices so markers in (or within half a screen of) the current view are handled in
  // the first batches — nearby pins appear near-instantly and the rest fill in behind.
  // Raw lat/lng compares, no allocations per marker. If the map isn't ready, natural order.
  let order = null;
  let nearCount = null;              // how many markers are in or near the viewport
  try{
    const b = map.getBounds();
    const latPad = (b.getNorth() - b.getSouth()) * 0.5;
    const lngPad = (b.getEast() - b.getWest()) * 0.5;
    const south = b.getSouth() - latPad, north = b.getNorth() + latPad;
    const west  = b.getWest()  - lngPad, east  = b.getEast()  + lngPad;
    const near = [], far = [];
    for(let i = 0; i < allLocationMarkers.length; i++){
      const loc = allLocationMarkers[i].locationData;
      if(loc && loc.lat >= south && loc.lat <= north && loc.lng >= west && loc.lng <= east) near.push(i);
      else far.push(i);
    }
    order = near.concat(far);
    nearCount = near.length;
  }catch(e){ /* map not ready — natural order is still correct, just not prioritized */ }

  let index = 0;

  function processBatch(){
    if(runToken !== _filterRunToken) return; // a newer filter pass superseded this one
    const started = (performance && performance.now) ? performance.now() : Date.now();
    const hardStop = Math.min(index + BATCH_CAP, allLocationMarkers.length);
    const softStop = Math.min(index + BATCH_MIN, allLocationMarkers.length);
    for(; index < hardStop; index++){
      // Yield once the frame budget is spent, but never before BATCH_MIN so a slow frame
      // can't stall progress entirely.
      if(index >= softStop && ((performance && performance.now) ? performance.now() : Date.now()) - started > FRAME_BUDGET_MS) break;
      const m = allLocationMarkers[order ? order[index] : index];
      if(!m) continue; // marker added after this pass's order snapshot — next pass covers it
      const loc = m.locationData;
      if(!loc) continue;
      const openOk = showAllLocations || isLocationOpenNow(loc) !== false;
      // Community said at full threshold there's no public restroom here. Hidden like a
      // confirmed-closed location: the record survives, the pin doesn't.
      const restroomOk = showAllLocations || !isConfirmedNoRestroom(loc);
      const accessOk = !hideInaccessible || !isConfirmedNotAccessible(loc);
      const chainOk = activeChains.has(m.chainKey || DEFAULT_CHAIN_KEY);
      const isMetroLoc = groupOf(m.chainKey || DEFAULT_CHAIN_KEY) === 'metro';
      const isRestLoc = (m.chainKey || DEFAULT_CHAIN_KEY) === 'restarea';
      const zoomOk = (!isMetroLoc || map.getZoom() >= METRO_MIN_ZOOM)
                  && (!isRestLoc || map.getZoom() >= REST_MIN_ZOOM);
      const popupOpen = m.isPopupOpen && m.isPopupOpen();
      const notHidden = !isHiddenSpot(loc);   // "Hide this spot" — this person's own list
      const mustOk = passesMustHaves(loc);
      if((openOk && restroomOk && accessOk && chainOk && zoomOk && notHidden && mustOk) || popupOpen || m === _pinnedMarker){
        if(!markerCluster.hasLayer(m)) markerCluster.addLayer(m);
      } else if(markerCluster.hasLayer(m)){
        markerCluster.removeLayer(m);
      }
    }
    // Report interactivity when the pins the user can actually SEE are placed, not when the
    // whole country has been processed. Viewport-first ordering puts those in the first frames;
    // the old mark fired ~1.9s later while filling in states nobody is looking at, which
    // measured completion and called it interactivity.
    if(!_mapInteractiveMarked && nearCount != null && index >= nearCount){
      _mapInteractiveMarked = true;
      perfMark('map interactive (' + nearCount + ' pins in view)');
    }
    if(index < allLocationMarkers.length){ requestAnimationFrame(processBatch); }
    else {
      if(!_mapInteractiveMarked){ _mapInteractiveMarked = true; perfMark('map interactive'); }
      if(!_firstFilterPassDone){ _firstFilterPassDone = true; perfMark('all ' + allLocationMarkers.length + ' markers filtered'); }
    }
  }

  requestAnimationFrame(processBatch);
}
let _firstFilterPassDone = false;
let _mapInteractiveMarked = false;

// Clustering now handles which pins render as you pan/zoom (removeOutsideVisibleBounds), so
// applyFilters no longer needs to run on every map move — it runs only when a FILTER changes
// (chain checkboxes, open-now, accessible). This is a big win: no more iterating every marker on
// each pan, and it removes the applyFilters-on-popup-open path that contributed to the earlier
// "popup closes immediately" race.


// Chain filter — lets people show/hide pins per chain when more than one is registered.
// Selection persists across visits via localStorage, stored as a DENY-list (which chains
// are turned off) rather than an allow-list. That way, a chain added later (like Wawa)
// defaults to visible even if someone had already saved a preference before it existed —
// an allow-list would silently hide any chain missing from an old saved selection.
let disabledChains = new Set();
(function(){
  const saved = localStorage.getItem('disabledChains');
  if(!saved) return;
  try{
    const savedArr = JSON.parse(saved);
    if(Array.isArray(savedArr)) disabledChains = new Set(savedArr);
  }catch(e){ /* malformed saved value — keep default of nothing disabled */ }
})();

// Travel mode — the one layer control shown to EVERYONE (logged in or not). It is the core
// "on the road vs on foot" choice, not a personalization. 'road' shows pit stops only (clean
// highway view); 'foot' adds the city/metro restrooms on top. State is set by the onboarding
// preset + current-metro detection (a later step) and can be changed here. Stored for everyone.
let travelMode = 'road';
(function(){ const s = localStorage.getItem('travelMode'); if(s === 'road' || s === 'foot') travelMode = s; })();
function saveTravelMode(){ localStorage.setItem('travelMode', travelMode); }
// A registry entry with group:'metro' belongs to the city layer; anything else is a pit stop.
function groupOf(key){ return (CHAIN_REGISTRY[key] && CHAIN_REGISTRY[key].group) || 'pitstop'; }
function metroKeys(){ return Object.keys(CHAIN_REGISTRY).filter(k => CHAIN_REGISTRY[k].group === 'metro'); }

/* selectedMetro / METRO_BOUNDS / metroAt / insideAnyMetro / maybeAutoSetTravelMode /
 * metroCenter and the city-jump pills were removed together: the Metros tree they fed is long
 * gone, auto mode-switching had already been removed, and two covered-city buttons in a
 * nationwide app advertised NYC and Boston as though they were the coverage. The stored
 * selectedMetro localStorage key is left in place — one entry, clearing it tells nobody
 * anything. */

// Account sync for travel mode (3c). Signed-in users get their choice persisted to their own
// settings doc so it follows them across devices. Signed-out users keep the localStorage value.
// Reads/writes are owner-only (see the settings/{uid} rule); failures fall back to the local pref.
async function loadTravelModeFromAccount(){
  if(!isLoggedIn()) return;
  try{
    const {db, doc, getDoc} = await fb();
    const snap = await getDoc(doc(db, 'settings', getEffectiveId()));
    if(snap.exists()){
      const m = snap.data().travelMode;
      if(m === 'road' || m === 'foot'){
        travelMode = m;                              // the synced choice wins on login
        saveTravelMode();                            // mirror locally
        localStorage.setItem('travelModeChosen', '1'); // it's an explicit choice — auto-detect defers
        renderLayers();
        applyFilters();
      }
    }
  }catch(e){ /* offline or denied — keep the local pref */ }
}
async function saveTravelModeToAccount(){
  if(!isLoggedIn()) return;
  try{
    const {db, doc, setDoc} = await fb();
    await setDoc(doc(db, 'settings', getEffectiveId()), { travelMode }, { merge: true });
  }catch(e){ /* ignore — local pref is already saved */ }
}

// Metro pins only render at city-level zoom or closer. Below this (highway/regional view),
// the map stays pit-stops-only regardless of mode — keeps the road-trip view clean and avoids
// dumping ~1,400 dense city pins into a zoomed-out map.
const METRO_MIN_ZOOM = 12;
// Rest areas are highway features: gate them like metro pins, but at a lower zoom so they appear
// at regional/route level (not on the whole-country view, where ~1,400 pins would be clutter).
const REST_MIN_ZOOM = 8;

// Travel mode is a DIRECTIONS preference only — it picks driving vs walking in the handoff
// to the maps app (see buildNavUrl). It deliberately does NOT filter which locations show:
// hiding every gas station because someone is on foot removed options they might still want,
// and the chain/group toggles are the right tool for choosing what appears.
function modeAllows(loc){
  return true;
}

function getActiveChains(){
  // Chain filtering is PUBLIC (part of the core restroom-finding experience — the map key
  // is the filter). The deny-list persists locally for everyone, signed in or not.
  return new Set(Object.keys(CHAIN_REGISTRY).filter(k => !disabledChains.has(k)));
}
let activeChains = getActiveChains();

// Re-apply chain visibility whenever auth state changes: recompute the active set, refresh the
// filter checkboxes, show the control only when signed in, and repaint the map. Called from
// updateAccountUI() (which fires on every login/logout).
function syncChainFilterToAuth(){
  activeChains = getActiveChains();
  renderLayers();
  if(typeof renderChainKey === 'function') renderChainKey();
  if(typeof renderNavPref === 'function') renderNavPref();
  applyFilters();
}

function saveDisabledChains(){
  localStorage.setItem('disabledChains', JSON.stringify(Array.from(disabledChains)));
}

// (The road-bucket drawer filter was removed — the chain key on the map is now the single
// filter surface, with per-chain rows for everything currently renderable. The TRAVEL_KEYS
// constant that lived here went with it; it had drifted to contain 'pilot', which is not a
// CHAIN_REGISTRY key — the canonical key is 'pilotFlyingJ'. Use TRAVEL_CENTER_KEYS.)


// ---- Travel mode toggle (on the road / on foot) ------------------------------------------
// The one open control: shown to everyone, but only once a metro layer actually exists in the
// registry (group:'metro'). Until then the drawer is unchanged. 'road' = pit stops only; 'foot'
// = pit stops + city restrooms. The per-chain and per-city checkboxes below it stay a signed-in
// refinement (gated), same as the chain filter has always been.
function renderLayers(){
  const metros = metroKeys();
  const hasMetros = metros.length > 0;
  const modePref = document.getElementById('travelModePref');
  if(modePref) modePref.style.display = hasMetros ? '' : 'none';
  if(!hasMetros) return;

  const sel = document.getElementById('travelModeSelect');
  if(sel && sel.value !== travelMode) sel.value = travelMode;

  /* The "Covered — tap to jump" pills are gone: two buttons, NYC and Boston, presented as the
   * app's coverage — no longer true with public restrooms in all 51 jurisdictions. On foot now
   * means walkable restrooms anywhere. (The per-city Metros tree went earlier for the same
   * underlying reason.) */
}

// Mode dropdown — everyone. Road ⟷ foot picks DRIVING vs WALKING directions, nothing else;
// the map shows the same pins either way. A manual pick syncs to the account.
document.getElementById('travelModeSelect')?.addEventListener('change', (e) => {
  travelMode = (e.target.value === 'foot') ? 'foot' : 'road';
  localStorage.setItem('travelModeChosen', '1');
  saveTravelMode(); saveTravelModeToAccount(); renderLayers(); applyFilters();
});

// ============================================================
// Chain key — the map key IS the chain filter
// ============================================================
// A pill at the top-left expands into a panel: the hide-closed toggle on top, then one
// tappable row per chain with at least one location in (or within half a screen of) the
// current view, then a nested "All chains" drawer for everything else. Tapping a row
// toggles that chain through the same disabledChains deny-list the map has always used,
// so selections persist across visits and across map movement — a chain deselected here
// stays deselected while you pan away, and reappears still-deselected when you pan back.
// Public to everyone: finding (or hiding) a chain is core restroom-finding, not a perk.

// Is this chain drawable on the map RIGHT NOW (zoom gates + travel mode + data loaded)?
// The in-area list only offers chains the map could actually show, so the key never
// contradicts the map.
function chainRenderableNow(key){
  if(!chainHasData(key)) return false;
  const g = groupOf(key);
  /* Travel mode does NOT filter the map. It briefly did — On foot hid every drive-to chain —
   * but hiding real open restrooms from someone because of how they arrived is the app working
   * against its one job: a person walking past a Casey's still needs to know its bathroom is
   * there. Mode now does exactly what its name says and nothing else: buildNavUrl requests
   * walking or driving directions. (An older comment already stated this design; the filtering
   * here contradicted it.) Zoom gates are density control and stay. */
  if(g === 'metro' && map.getZoom() < METRO_MIN_ZOOM) return false;
  if((key === 'restarea' || isPublicRestroomChain(key)) && map.getZoom() < REST_MIN_ZOOM) return false;
  return true;
}

// Which chains have at least one location within the padded viewport? One flat pass over
// seedLocations (~23k raw compares, well under a frame) with an early skip per found chain.
function chainsInViewport(){
  let south, north, west, east;
  try{
    const b = map.getBounds();
    const latPad = (b.getNorth() - b.getSouth()) * 0.5;
    const lngPad = (b.getEast() - b.getWest()) * 0.5;
    south = b.getSouth() - latPad; north = b.getNorth() + latPad;
    west  = b.getWest()  - lngPad; east  = b.getEast()  + lngPad;
  }catch(e){ return null; } // map not ready yet
  const found = new Set();
  for(let i = 0; i < seedLocations.length; i++){
    const loc = seedLocations[i];
    const k = loc.chain || DEFAULT_CHAIN_KEY;
    if(found.has(k)) continue;
    if(loc.lat >= south && loc.lat <= north && loc.lng >= west && loc.lng <= east) found.add(k);
  }
  return found;
}

// Two renderings of the same row. Signed in: a real switch you can tap. Signed out: a plain
// legend entry — not a button, no checkmark, nothing that invites a tap it can't honour.
// (Deliberately no toast/popup on tap; a single quiet line at the panel foot does the telling.)
/* One row per DISPLAY NAME, not per registry key.
 *
 * Several chains exist once per metro — nycStarbucks + bosStarbucks, nycPublic + bosPublic —
 * and each pair shares a display name, so the list showed
 * "Public restroom" twice with no way to tell them apart. A user doesn't care that the data
 * is split by city; they want one switch.
 *
 * Grouping by name rather than de-duplicating by hand means a chain added to a third city
 * can never reintroduce the problem: the renderer resolves it instead of relying on someone
 * remembering to keep names unique. */
function groupKeysByName(keys){
  const byName = new Map();
  for(const k of keys){
    const nm = (CHAIN_REGISTRY[k] || {}).name || k;
    if(!byName.has(nm)) byName.set(nm, []);
    byName.get(nm).push(k);
  }
  if(window.__brDebug){
    for(const [nm, ks] of byName) if(ks.length > 1)
      console.warn('[chain key] display name "' + nm + '" shared by: ' + ks.join(', ') + ' — merged into one row');
  }
  return byName;
}

// A merged row is "on" unless every chain behind it is off, so a half-on state reads as on
// rather than silently hiding pins the user thinks are showing.
function chainKeyRowHtml(keys, readOnly){
  const list = Array.isArray(keys) ? keys : [keys];
  const c = CHAIN_REGISTRY[list[0]];
  if(!c) return '';
  const off = list.every(k => disabledChains.has(k));
  const dot = `<span class="ck-dot" style="background:${c.color}"></span>`;
  const name = `<span class="ck-name">${escapeHtml(c.name)}</span>`;
  if(readOnly){
    return `<div class="ck-row ck-legend">${dot}${name}</div>`;
  }
  return `<button type="button" class="ck-row${off ? ' ck-off' : ''}" data-chain="${list.join(',')}" role="switch" aria-checked="${!off}">${dot}${name}<span class="ck-mark" aria-hidden="true">✓</span></button>`;
}

// Which of the four All-chains groups a chain belongs to. Registry-driven where the registry
// already knows (group:'metro' = city layer); only the travel/public sets are hand-kept.
// (TRAVEL_CENTER_KEYS is defined once, near CHAIN_REGISTRY, and shared with the achievements.)
function chainBucket(key){
  if(groupOf(key) === 'metro') return 'city';
  /* layer:'public' rather than a hand-kept key list — nycPublic and bosPublic were reachable
   * only via their metro group before, so dropping that group from them without this change
   * would have silently filed 2,500 public restrooms under "Gas & convenience". */
  if(key === 'restarea' || isPublicRestroomChain(key)) return 'public';
  if(TRAVEL_CENTER_KEYS.has(key)) return 'travel';
  return 'gas';
}
/* icon and text are separate so the drawer can render the icon inside the same fixed-width
   .d-ico slot the static rows use — emoji advance widths differ, so an inline "emoji label"
   would start its text at a different x than Passport / FAQ / Preferences above it. */
/* No icons: these rows are rendered INTO the drawer, which is text-only, and a picture beside
 * "Gas & convenience" says nothing the label doesn't. */
const CK_GROUPS = [
  { id: 'gas',    label: 'Gas & convenience' },
  { id: 'travel', label: 'Travel centers' },
  { id: 'public', label: 'Public restrooms' },
  /* "Coffee shops", not "City & metro". The group holds exactly seven things — Dunkin',
   * Starbucks, Caffè Nero, Tatte, Pavement, Flour and Gregorys — and every one of them is a
   * coffee shop or a bakery-café. "City & metro" described the internal reason they were
   * grouped (they came from the two metro datasets) rather than what they ARE, which is the
   * only thing the person reading the row cares about. */
  { id: 'city',   label: 'Coffee shops' }
];

// Rebuilds are cheap but not free — skip the DOM write when nothing changed (same chains,
// same on/off states). The signature covers both lists plus the count in the pill.
let _chainKeySig = '';
function renderChainKey(){
  const areaList = document.getElementById('chainKeyAreaList');
  const allList = document.getElementById('chainKeyAllList');
  const countEl = document.getElementById('chainKeyCount');
  if(!areaList || !allList) return;

  const readOnly = !isLoggedIn();
  const inView = chainsInViewport();
  const areaKeys = Object.keys(CHAIN_REGISTRY)
    .filter(k => chainRenderableNow(k) && inView && inView.has(k))
    .sort((a, b) => CHAIN_REGISTRY[a].name.localeCompare(CHAIN_REGISTRY[b].name));
  const allKeys = Object.keys(CHAIN_REGISTRY)
    .filter(k => chainHasData(k))
    .sort((a, b) => CHAIN_REGISTRY[a].name.localeCompare(CHAIN_REGISTRY[b].name));

  // Login state is part of the signature: signing in must flip legend → switches immediately.
  // Zoom and travel mode change the empty-state wording, so they belong in the signature —
  // otherwise the advice goes stale while the user zooms.
  // Zoom still shapes the empty-state advice; travel mode no longer changes what renders.
  const emptyCtx = areaKeys.length ? '' : ('|z' + map.getZoom());
  const sig = areaKeys.join(',') + '|' + allKeys.join(',') + '|' +
              [...disabledChains].sort().join(',') + '|' + (readOnly ? 'ro' : 'rw') + emptyCtx;
  if(sig === _chainKeySig) return;
  _chainKeySig = sig;

  areaList.innerHTML = areaKeys.length
    ? [...groupKeysByName(areaKeys).values()].map(ks => chainKeyRowHtml(ks, readOnly)).join('')
    : chainKeyEmptyHtml(inView);

  // The drawer holds four GROUP toggles, not individual places. Coarse control lives here;
  // the map key does per-place. Turning a group ON clears every disabled chain inside it,
  // which makes the drawer the recovery path when a place you switched off is no longer in
  // your viewport (switch off Sheetz in PA, drive to NY, and it's not in the key to find).
  allList.innerHTML = CK_GROUPS.map(g => {
    const keys = allKeys.filter(k => chainBucket(k) === g.id);
    if(!keys.length) return '';
    const on = !keys.every(k => disabledChains.has(k));

    if(readOnly){
      const mappedRO = mappedCount(keys);
      const shownRO = groupKeysByName(keys).size;
      return `<div class="d-toggle ck-grouprow d-gated">` +
             `<span class="ss-main"><span class="ss-lab">${escapeHtml(g.label)}</span>` +
             `<span class="ss-desc">${mappedRO.toLocaleString()} mapped &middot; ${shownRO} chain${shownRO === 1 ? '' : 's'}</span></span>` +
             `<span class="d-switch"><b></b></span></div>`;
    }
    /* Reuses the settings switch rather than the map key's checkmark: a checkmark reads as
     * "selected", and the question here is shown or hidden.
     *
     * The count is the point of the row. "Gas & convenience" alone says nothing about what
     * turning it off costs you; "20,380 mapped · 23 chains" does, and it is the difference
     * between a switch you can reason about and one you flip to find out. */
    const mapped = mappedCount(keys);
    /* Count what the next screen actually LISTS, which is names, not registry keys.
     *
     * groupKeysByName merges chains sharing a display name — the NYC and Boston copies of
     * Starbucks are separate keys, and the four public-restroom sets all render as
     * "Public restroom". So the row promised 9 chains and opened onto 7 rows, and 5 onto 2.
     * A count that disagrees with the list one tap away is worse than no count. */
    const shown = groupKeysByName(keys).size;
    const sub = `${mapped.toLocaleString()} mapped &middot; ${shown} chain${shown === 1 ? '' : 's'}`;
    /* TWO hit areas in one row, the way a phone's own settings do it: the switch turns the whole
     * group on or off, and anything else opens the list of chains inside it. A row that only
     * navigated would bury the common action one level down; a row that only toggled would
     * leave no way to reach an individual chain. */
    return `<div class="d-toggle ck-grouprow${on ? ' on' : ''}" data-groupkeys="${keys.join(',')}" data-group="${g.id}">` +
      `<button type="button" class="ck-groupopen" data-ss-chains="${g.id}" data-group-label="${escapeHtml(g.label)}">` +
        `<span class="ss-main"><span class="ss-lab">${escapeHtml(g.label)}</span>` +
        `<span class="ss-desc">${sub}</span></span>` +
        `<svg class="ss-chev" viewBox="0 0 8 14" fill="none" aria-hidden="true"><path d="M1 1l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>` +
      `</button>` +
      `<button type="button" class="ck-groupsw" data-groupkeys="${keys.join(',')}" role="switch" aria-checked="${on}"` +
        ` aria-label="${escapeHtml(g.label)}, all ${keys.length} on the map"><span class="d-switch"><b></b></span></button>` +
      `</div>`;
  }).join('');

  /* The pill used to show how many chains are in view ("Filter 10"), which read as "10 filters on".
   * The only number on the pill now is #mustBadge: how many must-haves are switched on. */
  if(countEl) countEl.textContent = '';
  const note = document.getElementById('chainKeySigninNote');
  if(note) note.hidden = !readOnly;
  updateChainKeyScrollHint();
}

// An empty list has three very different causes, and the advice for each is the opposite of
// the others. Telling someone to zoom OUT when the pins are hidden by a zoom-IN gate (the
// old blanket message) sends them further from what they're looking for.
function chainKeyEmptyHtml(inView){
  const msg = (text) => `<div class="ck-empty">${text}</div>`;
  const present = inView ? [...inView].filter(k => chainHasData(k)) : [];
  if(!present.length){
    // Genuinely nothing mapped nearby — here zooming out is the right advice.
    return msg('No mapped places in this area yet — try zooming out, or ' + (isLoggedIn() ? 'tap Add a place.' : 'sign in to add a place.'));
  }

  const z = map.getZoom();
  const zoomBlocked = [];
  // The metro group holds only the city café chains now that public restrooms left it.
  if(present.some(k => groupOf(k) === 'metro') && z < METRO_MIN_ZOOM) zoomBlocked.push('city caf\u00e9s');
  if(present.some(k => chainBucket(k) === 'public') && z < REST_MIN_ZOOM) zoomBlocked.push('public restrooms');
  if(zoomBlocked.length){
    return msg('🔍 Zoom in to see ' + zoomBlocked.join(' and ') + ' around here.');
  }

  return msg('Nothing mapped at this zoom yet — try zooming out, or ' + (isLoggedIn() ? 'tap Add a place.' : 'sign in to add a place.'));
}

// Fade + half-cut row only when the in-area list actually overflows — an affordance that lies
// when there's nothing to scroll is worse than none.
function updateChainKeyScrollHint(){
  const wrap = document.getElementById('chainKeyScrollWrap');
  const list = document.getElementById('chainKeyAreaList');
  if(!wrap || !list) return;
  wrap.classList.toggle('has-more', list.scrollHeight > list.clientHeight + 2);
}

/* Drawer group toggle. Returns false when it handled the tap.
 *
 * Turning a group ON clears every disabled chain inside it rather than merely un-disabling
 * the group, which makes it a reset for that category. That is deliberate: it's the only way
 * back for a place you switched off somewhere you're no longer standing, since the map key
 * only lists what's currently around you. The cost is that turning a group on discards
 * per-place choices within it, which is what "turn this whole category on" should mean. */
function onChainKeyGroupTap(e){
  if(!isLoggedIn()) return true;               // signed out these are a legend, not controls
  /* Only the switch half toggles. Without this the whole row still fired, so opening the chain
   * list would ALSO flip the entire group off on the way in — a destructive side effect of a
   * navigation tap. */
  const sw = e.target.closest('.ck-groupsw');
  if(!sw) return true;
  const row = sw;
  if(!row) return true;
  const keys = String(row.dataset.groupkeys || '').split(',').filter(k => CHAIN_REGISTRY[k]);
  if(!keys.length) return false;
  const before = new Set(disabledChains);
  const turningOff = !keys.every(k => disabledChains.has(k));
  keys.forEach(k => turningOff ? disabledChains.add(k) : disabledChains.delete(k));
  activeChains = getActiveChains();
  if(activeChains.size === 0){                 // never blank the whole map
    disabledChains = before;
    activeChains = getActiveChains();
  }
  saveDisabledChains();
  renderChainKey();
  applyFilters();
  /* The row on the previous screen states the count, so it has to follow a group toggle —
   * otherwise backing out shows a number that contradicts the switches just changed. */
  if(typeof ssSyncValues === 'function') ssSyncValues();
  // Turning the public-restroom layer on is the trigger for its first download — without this
  // nothing would arrive until the next pan, so the toggle would look broken for a moment.
  if(typeof maybeLoadPublicRegions === 'function') maybeLoadPublicRegions();
  // Same for a coffee chain switched back on at street zoom.
  if(typeof maybeLoadCafeRegions === 'function') maybeLoadCafeRegions();
  if(navigator.vibrate) navigator.vibrate(5);
  return false;
}

// Places on the map for these chains, counting the ones that are still on their way.
function mappedCount(keys){
  return keys.reduce((n, k) => n + ((window[CHAIN_REGISTRY[k].dataVar] || []).length), 0)
    + pendingStoreCount(k => keys.includes(k))
    + cafeManifest().reduce((n, e) => _cafeRegionState[e.region] === 'loaded' ? n : n + keys.reduce((a, k) => a + ((e.counts || {})[k] || 0), 0), 0);
}

function onChainKeyRowTap(e){
  if(!isLoggedIn()) return;              // signed out the rows are a legend, not controls
  const row = e.target.closest('.ck-row');
  if(!row) return;
  // A row can stand for several registry keys (same display name in different metros).
  const keys = String(row.dataset.chain || '').split(',').filter(k => CHAIN_REGISTRY[k]);
  if(!keys.length) return;
  const before = new Set(disabledChains);
  // Turning the row off means all of them off; on means all on — never leave a mixed state,
  // which would show as "on" while some pins stayed hidden.
  const turningOff = !keys.every(k => disabledChains.has(k));
  keys.forEach(k => turningOff ? disabledChains.add(k) : disabledChains.delete(k));
  activeChains = getActiveChains();
  // Never allow the whole map to blank out — if nothing is left active, revert this toggle.
  if(activeChains.size === 0){
    disabledChains = before;
    activeChains = getActiveChains();
  }
  saveDisabledChains();
  renderChainKey();
  applyFilters();
  /* The row on the previous screen states the count, so it has to follow a group toggle —
   * otherwise backing out shows a number that contradicts the switches just changed. */
  if(typeof ssSyncValues === 'function') ssSyncValues();
  // Turning the public-restroom layer on is the trigger for its first download — without this
  // nothing would arrive until the next pan, so the toggle would look broken for a moment.
  if(typeof maybeLoadPublicRegions === 'function') maybeLoadPublicRegions();
  // Same for a coffee chain switched back on at street zoom.
  if(typeof maybeLoadCafeRegions === 'function') maybeLoadCafeRegions();
  if(navigator.vibrate) navigator.vibrate(5);
}

function setChainKeyOpen(open){
  const pill = document.getElementById('chainKeyPill');
  const panel = document.getElementById('chainKeyPanel');
  if(!pill || !panel) return;
  panel.classList.toggle('open', open);
  pill.setAttribute('aria-expanded', String(open));
  const arrow = document.getElementById('chainKeyArrow');
  if(arrow) arrow.textContent = open ? '▴' : '▾';
  if(open) renderChainKey(); // fresh list the moment it opens
}

(function(){
  const pill = document.getElementById('chainKeyPill');
  const panel = document.getElementById('chainKeyPanel');
  const allList = document.getElementById('chainKeyAllList');
  if(!pill || !panel) return;

  pill.addEventListener('click', () => setChainKeyOpen(!panel.classList.contains('open')));
  /* It closes the way a dropdown should: a tap anywhere outside it, Escape, or opening the
   * address search (the two used to sit on top of each other). */
  document.addEventListener('pointerdown', (e) => {
    if(panel.classList.contains('open') && !e.target.closest('#chainKey')) setChainKeyOpen(false);
  }, true);
  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && panel.classList.contains('open')){ setChainKeyOpen(false); pill.focus(); }
  });

  document.getElementById('chainKeyAreaList')?.addEventListener('click', onChainKeyRowTap);
  // The full list now lives in the hamburger drawer ("All chains") but shares the same rows,
  // state and handler — it's the safety net for a chain that's off or outside the viewport.
  // Group headers collapse; chain rows toggle.
  allList?.addEventListener('click', (e) => {
    if(onChainKeyGroupTap(e) !== false) onChainKeyRowTap(e);
  });

  // The in-area list follows the map. moveend fires once per settled pan/zoom (zooms end
  // with a moveend too), never continuously during a drag — the performance contract.
  map.on('moveend', renderChainKey);
  map.on('moveend', maybeLoadPublicRegions);
  map.on('moveend', maybeLoadCafeRegions);
  setTimeout(maybeLoadCafeRegions, 0);
  map.on('moveend', maybeLoadStoreRegions);
  window.addEventListener('online', () => { _storeFailedAt = {}; maybeLoadStoreRegions(); });
  /* Stores first, before anything else asks for the network. Then, once the ones on screen are in,
   * the rest. A saved place, a trip or the passport may name a store from anywhere. */
  setTimeout(() => {
    storeManifest().forEach(e => { if((window.__storeFirst || {})[e.region]) loadStoreRegion(e); });   // index.html's head start
    maybeLoadStoreRegions();
    cafeWait(Object.values(_storeRegionPromise), 15000).then(() => {
      if(!connectionIsConstrained()) setTimeout(loadRemainingStores, 2500);
    });
  }, 0);
  /* Deferred, NOT called synchronously — the same temporal-dead-zone trap as the drawer count.
   * maybeLoadPublicRegions read publicRegionState, then a `const` declared a few lines below this
   * IIFE; the function itself hoists but the const does not, so a synchronous call here threw
   * ReferenceError, halted top-level execution, and took out everything declared after it —
   * the All-places drawer toggle stopped binding, and since the const then never initialized,
   * every subsequent moveend threw too and no region ever loaded. setTimeout(0) runs after the
   * whole script has evaluated, when every const exists. */
  setTimeout(maybeLoadPublicRegions, 0);
})();


/* ============================================================================
 *  Nationwide public restrooms — on-demand region loading
 * ============================================================================
 * 61,788 records in ten files, 18 MB in total. None of it is in index.html, and that is the
 * whole design: eager-loading even one region would more than double what every visitor
 * downloads before the map draws, for a layer most of them never turn on.
 *
 * Only public-toilets-manifest.js ships up front (46 KB). It carries, per region, the file
 * name, the record count, the byte size, and the set of occupied quarter-degree grid cells.
 * Cells rather than a bounding box because a box cannot describe a state that is not a
 * rectangle — California's bounds reach far enough east to contain Las Vegas, so a bbox test
 * had a Nevada viewport pulling 2.9 MB from the wrong side of the border.
 */
// publicRegionState lives up beside the cafe state: a ?loc= link needs it during startup.

/* Every cell the current viewport touches, padded by half a screen so a region starts loading
 * just before it is needed rather than the instant a pin should already be visible.
 *
 * Takes the grid size directly: all ten regions are built at the same resolution, so this is
 * computed ONCE per pan and tested against each region, not rebuilt ten times. */
function viewportCells(g){
  const latOff = Math.ceil(90 / g), lngOff = Math.ceil(180 / g), stride = Math.round(360 / g) + 2;
  const b = map.getBounds();
  const latPad = (b.getNorth() - b.getSouth()) * 0.5;
  const lngPad = (b.getEast() - b.getWest()) * 0.5;
  const south = b.getSouth() - latPad, north = b.getNorth() + latPad;
  const west = b.getWest() - lngPad,  east = b.getEast() + lngPad;
  /* A zoomed-out view can span the continent, and walking every quarter-degree cell in it would
   * be tens of thousands of iterations on every pan, so wide views bail.
   *
   * The cap is 2,500 because it must clear REST_MIN_ZOOM on every screen. The layer renders
   * from zoom 8, so the loader has to be willing to load there too — and a desktop window at
   * zoom 8 is 2,172 padded cells. The original cap of 400 opened a dead band (zoom 8 anywhere,
   * 8–9 on desktop) where pins were permitted but data was silently never fetched: Tampa and
   * LA at metro zoom showed nothing, with no error and no request. Measured cells by zoom,
   * desktop/phone: z8 2172/612 · z9 568/166 · z10 155/49. Above the cap now means genuinely
   * continental (z7 desktop is ~8,700), where the zoom gate hides the layer anyway. 2,500 Set
   * inserts per settled pan is trivial. */
  const cellSpan = ((north - south) / g + 1) * ((east - west) / g + 1);
  if(cellSpan > 2500) return null;
  const out = new Set();
  for(let la = Math.floor(south / g); la <= Math.floor(north / g); la++)
    for(let ln = Math.floor(west / g); ln <= Math.floor(east / g); ln++)
      out.add((la + latOff) * stride + (ln + lngOff));
  return out;
}

/* Metered and slow connections get a deliberate opt-out. The layer being on is consent to the
 * feature, not to a multi-megabyte download on a capped plan in the middle of a road trip —
 * which is exactly the situation this app exists for. */
function connectionIsConstrained(){
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if(!c) return false;
  return c.saveData === true || ['slow-2g', '2g'].includes(c.effectiveType);
}

function loadPublicRegion(entry, retryFailed){
  const st = publicRegionState[entry.region];
  if(st === 'loaded' || st === 'loading') return _publicRegionPromise[entry.region];
  // A failed region is retried only by an explicit need (a tap, a link), so a flaky connection
  // can't turn one bad fetch into a retry on every single pan.
  if(st === 'failed' && !retryFailed) return Promise.resolve(false);
  publicRegionState[entry.region] = 'loading';
  /* A plain <script> tag, not fetch+eval: the region files are executable JS that push onto a
   * global, the browser streams and parses them off the main thread far better than a manual
   * eval would, and the service worker can cache them like any other asset. */
  _publicRegionPromise[entry.region] = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = entry.file;
    s.async = true;
    s.onload = () => {
      publicRegionState[entry.region] = 'loaded';
      try{ ingestPublicRegion(entry); }catch(e){ console.error('public region ingest failed', entry.region, e); }
      resolve(true);
    };
    s.onerror = () => {
      publicRegionState[entry.region] = 'failed';
      console.warn('public region failed to load:', entry.file);
      resolve(false);
    };
    document.head.appendChild(s);
  });
  return _publicRegionPromise[entry.region];
}

/* Merge newly-arrived records into the structures built at startup.
 *
 * seedLocations and locationsById are populated once, synchronously, at script parse time —
 * anything arriving later is invisible to the app without this: no marker, no search result, no
 * count. Only the records this file added are walked, using the marker array's length as the
 * high-water mark, so a second region does not re-index the first. */
function ingestPublicRegion(entry){
  const source = window.usPublicLocations || [];
  const added = [];
  for(const loc of source){
    if(locationsById[loc.id]) continue;      // already indexed by an earlier region or the seed
    if(!loc.chain) loc.chain = 'usPublic';
    locationsById[loc.id] = loc;
    seedLocations.push(loc);
    added.push(loc);
  }
  if(!added.length) return;
  added.forEach(loc => addMarker(loc));
  // addMarker deliberately does not touch the map; applyFilters is the single authority on what
  // is rendered, and it already batches across frames with viewport-first ordering, so several
  // thousand new pins fill in progressively instead of freezing the map.
  applyFilters();
  renderChainKey();
  updateDrawerLocCount();   // the footer count claims coverage — keep it true as regions land
  perfMark(`public region ${entry.region} ingested (${added.length} locations)`);
}

function maybeLoadPublicRegions(){
  const manifest = window.publicToiletManifest;
  if(!Array.isArray(manifest) || !manifest.length) return;
  if(disabledChains.has('usPublic')) return;        // layer is off — download nothing
  if(connectionIsConstrained()) return;
  if(typeof map === 'undefined' || !map.getBounds) return;
  // Nothing left to consider once every region has been tried — skip the geometry entirely.
  if(manifest.every(e => publicRegionState[e.region])) return;

  const cells = viewportCells(manifest[0].grid);
  if(!cells) return;                                // zoomed too far out to mean anything
  for(const entry of manifest){
    if(publicRegionState[entry.region]) continue;
    if(entry.cells.some(c => cells.has(c))) loadPublicRegion(entry);
  }
}

/* The Preferences collapse is gone. Three switches behind a disclosure — one of them Appearance,
 * which is the single thing most people open this drawer to change — cost a tap for no benefit
 * once the SETTINGS heading says what they are. The stored prefsCollapsed key is simply left; it
 * is one localStorage entry and removing it would break nothing but tell nobody anything. */

// Drawer "All chains" — holds the grouped full list moved out of the map key.
(function(){
  const toggle = document.getElementById('allChainsToggle');
  const body = document.getElementById('chainKeyAllList');
  const arrow = document.getElementById('allChainsArrow');
  if(!toggle || !body || !arrow) return;
  const setCollapsed = (collapsed) => {
    body.classList.toggle('collapsed', collapsed);
    arrow.style.transform = collapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
    // It is a real <button> now, so its state has to be announced, not just drawn.
    toggle.setAttribute('aria-expanded', String(!collapsed));
    localStorage.setItem('allChainsCollapsed', collapsed ? '1' : '0');
  };
  const saved = localStorage.getItem('allChainsCollapsed');
  setCollapsed(saved === null ? true : saved === '1');
  toggle.addEventListener('click', () => setCollapsed(!body.classList.contains('collapsed')));
})();

applyAuthVisibility();
renderChainKey();
renderLayers();
applyFilters();


// Directions-app preference (drawer, signed-in only). The highlighted button reflects the app
// that will actually open — the explicit saved choice, or the device default when none is set.
function renderNavPref(){
  const sel = document.getElementById('navAppSelect');
  if(!sel) return;
  sel.value = resolveNavApp();   // reflect the active app (explicit choice or device default)
}
document.getElementById('navAppSelect')?.addEventListener('change', (e) => {
  localStorage.setItem('preferredNavApp', e.target.value);
  renderNavPref();
});
renderNavPref();

// Closed-locations filter — a left pill on the map. On by default → the map hides
// confirmed-closed spots (open + unknown-hours stay visible). Tapping it off shows
// everything, including confirmed-closed. Drives the same `showAllLocations` state.
// The label itself changes with the state so on/off is unambiguous.
// Hide-closed now lives in the drawer's Preferences as a switch, matching the accessibility
// toggle beside it. Same `showAllLocations` state; on = confirmed-closed hidden (the default).
(function(){
  const t = document.getElementById('openNowToggle');
  if(!t) return;
  const sync = () => {
    const filtering = !showAllLocations;
    t.classList.toggle('on', filtering);
    t.setAttribute('aria-pressed', String(filtering));
  };
  sync();
  window.syncOpenNowToggle = sync;
  t.addEventListener('click', () => {
    showAllLocations = !showAllLocations;
    sync();
    applyFilters();
  });
})();

// Accessibility filter — a drawer switch. Off by default. When on, hides ONLY pins confirmed
// not wheelchair-accessible (community-confirmed no, OSM wheelchair=no, or legacy baked no).
// Locations with unknown accessibility always stay visible, since they may well be accessible.
(function(){
  const t = document.getElementById('accessibleToggle');
  if(!t) return;
  const sync = () => {
    t.classList.toggle('on', hideInaccessible);
    t.setAttribute('aria-pressed', String(hideInaccessible));
  };
  sync();
  window.syncAccessibleToggle = sync;
  t.addEventListener('click', () => {
    hideInaccessible = !hideInaccessible;
    sync();
    applyFilters();
  });
})();

// List view — sortable without adding a permanent map search bar
let currentListPosition = null;
// (accessible-scan removed — the List is distance-only and reads nothing)

const NEAREST_COUNT = 10; // List shows only the closest few — a quick launcher into the map
/* Two tabs: Closest (the original list) and Saved. `var` so the save button's handler can read
 * it even if a card is opened before this line has run. */
var _listTab = 'near';
function syncListTabs(){
  const tabs = document.getElementById('listTabs');
  if(!tabs) return;
  if(!isLoggedIn() && _listTab === 'saved') _listTab = 'near';
  // Only Closest and Saved are tabs; the trip's stops open on their own from the trip bar.
  tabs.hidden = !isLoggedIn() || _listTab === 'trip';
  tabs.querySelectorAll('button[data-tab]').forEach(b => {
    const on = b.dataset.tab === _listTab;
    b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
  });
  const n = document.getElementById('listSavedCount');
  if(n) n.textContent = savedSpots.size ? String(savedSpots.size) : '';
}
/* ---------- List distance ----------
 * The Closest tab used to be exactly ten rows. That is the right launcher for "where's the
 * nearest", and the wrong one for "what's within walking distance" or "what's on this side of
 * town" — ten rows can be 0.3 miles or 40. The range turns it into a radius: every place inside
 * it, nearest first, capped so a dense city can't build a 900-row list.
 *
 * 0 means the original behaviour (closest ten, any distance) and stays the default. The choice
 * is remembered on this device. Everyone gets it — finding a restroom is not a signed-in perk. */
const LIST_RANGES = [0, 1, 5, 25];
const LIST_RANGE_CAP = 60;
function listRange(){
  try{ const v = Number(localStorage.getItem('br_list_range')); return LIST_RANGES.includes(v) ? v : 0; }
  catch(e){ return 0; }
}
function setListRange(v){
  try{ localStorage.setItem('br_list_range', String(v)); }catch(e){}
}
function syncListRange(){
  const row = document.getElementById('listRange');
  if(!row) return;
  row.hidden = _listTab !== 'near';
  const cur = listRange();
  row.querySelectorAll('button[data-range]').forEach(b => {
    const on = Number(b.dataset.range) === cur;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}
document.getElementById('listRange')?.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-range]');
  if(!b) return;
  const v = Number(b.dataset.range);
  if(v === listRange()) return;
  setListRange(v);
  track('list_range', { miles: v });
  buildListView();
});
// Radio-group arrow keys, so keyboard users move between ranges the way the role promises.
document.getElementById('listRange')?.addEventListener('keydown', (e) => {
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const i = LIST_RANGES.indexOf(listRange());
  const step = (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1;
  const v = LIST_RANGES[(i + step + LIST_RANGES.length) % LIST_RANGES.length];
  setListRange(v);
  buildListView();
  setTimeout(() => document.querySelector(`#listRange button[data-range="${v}"]`)?.focus(), 0);
});

document.getElementById('listTabs')?.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if(!b || b.dataset.tab === _listTab) return;
  _listTab = b.dataset.tab;
  track('list_tab', { tab: _listTab });
  buildListView();
});
/* ---------- Trip: bathrooms along your route ----------
 *
 * Type a destination; the app asks the same free routing service Bathroom Now uses (OSRM) for
 * the driving route, draws it, and lists every place within a mile of the road in trip order:
 * how far in, roughly when you'd get there, whether it will be open then, and its score.
 *
 * "Suggested stops" picks one good place about every 90 minutes (60 with kids). Good means, in
 * order: not closed when you arrive, a solid score, easy to get into, close to the road.
 *
 * Nothing leaves the device but the two endpoints (to the geocoder and the router), and nothing
 * is stored. Only loaded places can be listed — the chain files are all loaded up front, so
 * this covers everything except public restrooms in regions you haven't panned to yet. */
const TRIP_CORRIDOR_MI = 1;
const TRIP_SAMPLE_MI = 0.25;
var _trip = null;          // { to, from, miles, mins, startAt, stops:[...], picks:[...], layer }
var _tripKids = false, _tripBusy = false, _tripShowAll = false;
function tripClockText(ms){
  return new Date(ms).toLocaleTimeString(undefined, { hour:'numeric', minute:'2-digit' });
}
function tripDurText(min){
  min = Math.round(min);
  if(min < 60) return min + ' min';
  const h = Math.floor(min / 60), m = min % 60;
  return h + ' hr' + (m ? ' ' + m + ' min' : '');
}
function tripStopScore(st){
  let sc = 0;
  if(st.open === true) sc += 3; else if(st.open === null) sc += 1; else sc -= 10;
  const p = pinScore(st.loc.id);
  if(p) sc += (p.r - 3) * 1.2 + Math.min(p.c, 5) * 0.1;
  const lead = communityLeading(st.loc, 'access');
  if(lead && lead[0] === 'open') sc += 1;
  if(lead && lead[0] !== 'open') sc -= 0.5;
  if(isPublicRestroomChain(st.loc.chain) || st.loc.chain === 'restarea') sc += 0.8;
  if(isConfirmedNoRestroom(st.loc)) sc -= 10;
  sc -= st.off * 2;   // a mile off the road is a real detour
  return sc;
}
function tripPickStops(stops, totalMin, everyMin){
  const picks = [];
  if(totalMin < everyMin * 0.9) return picks;
  for(let target = everyMin; target < totalMin - 15; target += everyMin){
    let best = null, bestSc = -Infinity;
    for(const widen of [20, 35]){
      for(const st of stops){
        if(Math.abs(st.atMin - target) > widen) continue;
        if(picks.some(p => p.loc.id === st.loc.id)) continue;
        const sc = tripStopScore(st) - Math.abs(st.atMin - target) / 30;
        if(sc > bestSc){ best = st; bestSc = sc; }
      }
      if(best && bestSc > -5) break;
    }
    if(best && bestSc > -5) picks.push(best);
  }
  return picks;
}
function clearTrip(){
  if(_trip && _trip.layer){ try{ map.removeLayer(_trip.layer); }catch(e){} }
  _trip = null; _tripShowAll = false;
  try{ localStorage.removeItem('brTrip'); }catch(e){}
  renderTripBar();
}
/* ---- Keeping the trip ----
 * iOS throws a backgrounded web app away often, and a road trip is exactly when the app spends
 * time in the background (behind Maps) and when signal drops. The plan is kept on the phone —
 * route, the places along it, when you'd reach them — and put back on the map at launch, for a
 * day. Nothing is re-fetched to restore it, so it works with no signal at all. */
const TRIP_KEEP_MS = 24 * 3600 * 1000;
function saveTrip(){
  const t = _trip;
  if(!t) return;
  // Thin the line to ~1500 points: plenty to draw, and keeps this well under 100 KB.
  const step = Math.max(1, Math.ceil(t.coords.length / 1500));
  const coords = t.coords.filter((c, i) => i % step === 0 || i === t.coords.length - 1)
    .map(c => [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5]);
  const data = {
    v: 1, savedAt: Date.now(), to: t.to, miles: t.miles, mins: t.mins, startAt: t.startAt, kids: _tripKids,
    coords, stops: t.stops.map(st => [String(st.loc.id), Math.round(st.atMi * 10) / 10, Math.round(st.atMin), Math.round(st.off * 100) / 100]),
  };
  try{ localStorage.setItem('brTrip', JSON.stringify(data)); }catch(e){}
}
function drawTripLine(coords){
  const ll = coords.map(c => [c[1], c[0]]);
  const line = L.polyline(ll, { color:'#2ea1aa', weight:6, opacity:.85, interactive:false });
  const casing = L.polyline(ll, { color:'#ffffff', weight:10, opacity:.7, interactive:false });
  return { line, layer: L.layerGroup([casing, line]).addTo(map) };
}
async function restoreTrip(){
  if(_trip) return;
  let d = null;
  try{ d = JSON.parse(localStorage.getItem('brTrip') || 'null'); }catch(e){}
  if(!d || d.v !== 1 || !Array.isArray(d.coords) || d.coords.length < 2) return;
  if(Date.now() - (d.savedAt || 0) > TRIP_KEEP_MS){ try{ localStorage.removeItem('brTrip'); }catch(e){} return; }
  // Public and coffee-chain stops on the saved trip would be silently dropped if their region isn't here yet.
  if((d.stops || []).some(([id]) => mayBeUnloaded(id))){
    const pts = d.coords.filter((_, i) => i % 25 === 0 || i === d.coords.length - 1).map(c => ({ lat: c[1], lng: c[0] }));
    await Promise.all([ensureStopRegionsForPoints(pts, 10000),
      cafeWait([...new Set(pts.flatMap(p => publicRegionsNear(p.lat, p.lng, 3)))].map(e => loadPublicRegion(e, true)), 10000)]);
    if(_trip) return;              // a new trip was planned while it loaded
  }
  const stops = (d.stops || []).map(([id, atMi, atMin, off]) => {
    const loc = locationsById[id];
    if(!loc) return null;
    const arrive = d.startAt + atMin * 60000;
    return { loc, atMi, atMin, off, arrive, open: isLocationOpenAt(loc, new Date(arrive)) };
  }).filter(Boolean);
  const { line, layer } = drawTripLine(d.coords);
  _tripKids = !!d.kids;
  _trip = { to: d.to, from: null, miles: d.miles, mins: d.mins, startAt: d.startAt, stops, picks: [], layer, line, coords: d.coords };
  tripRepick();
  track('trip_plan', { outcome:'restored' });
}
setTimeout(restoreTrip, 1500);
/* The bar on the map while a trip is active: what the trip is, and the way to its stops. */
function renderTripBar(){
  const bar = document.getElementById('tripBar');
  if(!bar) return;
  const t = _trip;
  bar.hidden = !t;
  if(!t) return;
  bar.querySelector('.tb-main').textContent = `${Math.round(t.miles)} mi \u00b7 ${tripDurText(t.mins)} to ${t.to.label}`;
  const n = t.picks.length;
  bar.querySelector('.tb-sub').textContent = (n ? `${n} suggested stop${n === 1 ? '' : 's'} \u00b7 ` : '') + `${t.stops.length} along the way`;
}
function openTripList(){
  if(!_trip) return;
  _listTab = 'trip';
  buildListView();
  document.getElementById('listViewPanel').classList.add('show');
  document.body.classList.add('list-open');
}
/* Started from the header search in "Plan a trip" mode. Reports progress through `status`
 * (the search's own status line) and resolves true once the route is on the map. */
async function planTrip(query, status){
  if(_tripBusy) return false;
  _tripBusy = true;
  status = status || (() => {});
  let ok = false;
  try{
    status('Finding where you are…');
    const from = (lastKnownPos && Date.now() - lastKnownPos.ts < 10 * 60 * 1000) ? lastKnownPos : await getVerifiedPosition();
    if(!from){ status('Turn on location so the trip can start from where you are.', true); track('trip_plan', { outcome:'no_location' }); return; }
    status('Looking up ' + query + '…');
    const gRes = await fetchWithTimeout('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us,ca&q=' + encodeURIComponent(query), 9000);
    const g = gRes.ok ? await gRes.json() : [];
    if(!Array.isArray(g) || !g.length){ status("Couldn't find that place. Try a city and state, like \"Albany, NY\".", true); track('trip_plan', { outcome:'not_found' }); return; }
    const to = { lat: parseFloat(g[0].lat), lng: parseFloat(g[0].lon), label: ((g[0].display_name || query).split(',').slice(0, 2).join(',')).trim() };
    status('Getting the route…');
    const rRes = await fetchWithTimeout(`https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`, 15000);
    const r = rRes.ok ? await rRes.json() : null;
    const route = r && r.routes && r.routes[0];
    if(!route || !route.geometry || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2){
      status("Couldn't get a driving route there right now. Try again in a minute.", true); track('trip_plan', { outcome:'no_route' }); return;
    }
    status('Finding bathrooms along the way…');
    const coords = route.geometry.coordinates;          // [lng, lat]
    const totalMi = route.distance / 1609.344, totalMin = route.duration / 60;
    // Resample to a point every quarter mile, each knowing how far into the trip it is.
    const samples = [];
    let cum = 0, nextAt = 0;
    for(let i = 0; i < coords.length; i++){
      if(i > 0) cum += milesBetween(coords[i-1][1], coords[i-1][0], coords[i][1], coords[i][0]);
      if(cum >= nextAt || i === coords.length - 1){ samples.push({ lat: coords[i][1], lng: coords[i][0], mi: cum }); nextAt = cum + TRIP_SAMPLE_MI; }
    }
    const scale = cum > 0 ? totalMi / cum : 1;          // geometry length vs router's own distance
    // Stops along the way can sit in regions this session never looked at.
    // One sample every ~5 miles is plenty for region lookup (cells are ~17 miles across).
    const along = samples.filter((_, i) => i % 20 === 0 || i === samples.length - 1);
    await ensureStopRegionsForPoints(along, 12000);
    const gaps = regionGaps(along, 3);
    const CELL = 0.05;
    const grid = new Map();
    const key = (la, ln) => Math.floor(la / CELL) + ':' + Math.floor(ln / CELL);
    let minLa = 90, maxLa = -90, minLn = 180, maxLn = -180;
    for(const sp of samples){
      const k = key(sp.lat, sp.lng); if(!grid.has(k)) grid.set(k, []); grid.get(k).push(sp);
      minLa = Math.min(minLa, sp.lat); maxLa = Math.max(maxLa, sp.lat); minLn = Math.min(minLn, sp.lng); maxLn = Math.max(maxLn, sp.lng);
    }
    const pad = 0.03;
    const startAt = Date.now();
    const stops = [];
    for(const loc of seedLocations){
      if(!loc) continue;
      const la = +loc.lat, ln = +loc.lng;
      if(!(la >= minLa - pad && la <= maxLa + pad && ln >= minLn - pad && ln <= maxLn + pad)) continue;
      if(isHiddenSpot(loc) || isConfirmedNoRestroom(loc) || !activeChains.has(loc.chain || DEFAULT_CHAIN_KEY) || !passesMustHaves(loc) || (hideInaccessible && isConfirmedNotAccessible(loc))) continue;
      const gi = Math.floor(la / CELL), gj = Math.floor(ln / CELL);
      let best = null, bestD = Infinity;
      for(let a = -1; a <= 1; a++) for(let b = -1; b <= 1; b++){
        const cell = grid.get((gi + a) + ':' + (gj + b)); if(!cell) continue;
        for(const sp of cell){ const d = milesBetween(la, ln, sp.lat, sp.lng); if(d < bestD){ bestD = d; best = sp; } }
      }
      if(!best || bestD > TRIP_CORRIDOR_MI) continue;
      const atMi = best.mi * scale;
      const atMin = totalMi > 0 ? totalMin * (atMi / totalMi) : 0;
      const arrive = startAt + atMin * 60000;
      stops.push({ loc, atMi, atMin, off: bestD, arrive, open: isLocationOpenAt(loc, new Date(arrive)) });
    }
    stops.sort((a, b) => a.atMi - b.atMi);
    clearTrip();
    const { line, layer } = drawTripLine(coords);
    _trip = { to, from, miles: totalMi, mins: totalMin, startAt, stops, picks: [], layer, line, coords, gaps };
    tripRepick();
    saveTrip();
    track('trip_plan', { outcome:'ok', miles: Math.round(totalMi), stops: stops.length });
    ok = true;
  }catch(e){
    status("Couldn't plan that trip right now. Check your connection and try again.", true);
    track('trip_plan', { outcome:'error' });
  }finally{
    _tripBusy = false;
  }
  return ok;
}
function tripRepick(){
  if(!_trip) return;
  _trip.picks = tripPickStops(_trip.stops, _trip.mins, _tripKids ? 60 : 90);
  renderTripBar();
  // Numbered markers for the picks, on top of the route.
  _trip.layer.eachLayer(l => { if(l._brTripPick) _trip.layer.removeLayer(l); });
  _trip.picks.forEach((st, i) => {
    const m = L.marker([+st.loc.lat, +st.loc.lng], {
      icon: L.divIcon({ className:'', html:`<div class="trip-pick-pin"><span style="transform:rotate(45deg)">${i + 1}</span></div>`, iconSize:[24, 24], iconAnchor:[12, 30] }),
      zIndexOffset: 1000, keyboard:false,
    });
    m._brTripPick = true;
    m.on('click', () => { if(markers[st.loc.id]) zoomToMarker(markers[st.loc.id]); });
    _trip.layer.addLayer(m);
  });
}
function tripRowHtml(st, n){
  const loc = st.loc;
  const ch = CHAIN_REGISTRY[loc.chain || ''];
  const chip = ch ? `<span class="list-item-chain" style="background:${ch.color};color:${ch.textColor};">${escapeHtml(ch.name)}</span>` : '';
  const sc = pinScore(loc.id);
  const score = sc ? `<span class="trip-score trip-score--${sc.r >= 4 ? 'good' : sc.r >= 3 ? 'ok' : 'poor'}">${sc.r.toFixed(1)}★</span>` : '';
  const open = st.open === true ? '<span class="trip-open">Open then</span>' : st.open === false ? '<span class="trip-shut">Closed then</span>' : '<span>Hours unknown</span>';
  const off = st.off < 0.15 ? 'on the route' : `${st.off.toFixed(1)} mi off`;
  return `<div class="list-item trip-item" role="button" tabindex="0" data-locid="${escapeHtml(String(loc.id))}">` +
    (n ? `<span class="trip-num">${n}</span>` : '') + chip +
    `<div class="list-item-name">${escapeHtml(loc.addr || (ch && loc.n === ch.name ? '' : (loc.n || '')))}</div>` +
    `<div class="list-item-meta"><span>Mile ${Math.round(st.atMi)}</span><span>~${tripClockText(st.arrive)}</span>${open}${score}<span>${off}</span></div></div>`;
}
function renderTripTab(container){
  document.getElementById('listViewHeader').querySelector('span').textContent = 'Bathrooms along your route';
  const t = _trip;
  if(!t){
    container.innerHTML = `<div class="list-empty">No trip planned. Tap the search icon, choose <b>Plan a trip</b>, and enter where you're going.</div>`;
    return;
  }
  const picks = t.picks;
  const shown = _tripShowAll ? t.stops.slice(0, 300) : [];
  container.innerHTML =
    (t.gaps ? `<div class="nearest-alert"><span>${escapeHtml(gapText(t.gaps, 'on part of this route').replace('There may be somewhere closer.', 'Some stops may be missing.'))} Plan the trip again to include them.</span></div>` : '') +
    `<div class="trip-summary"><b>${Math.round(t.miles)} mi &middot; ${tripDurText(t.mins)}</b> to ${escapeHtml(t.to.label)}<br>${t.stops.length} place${t.stops.length === 1 ? '' : 's'} within a mile of the road</div>` +
    `<label class="trip-kids"><input type="checkbox" id="tripKids"${_tripKids ? ' checked' : ''}> Stopping more often (kids, pets) &mdash; every hour instead of 90 min</label>` +
    (picks.length
      ? `<div class="trip-head">Suggested stops</div>` + picks.map((st, i) => tripRowHtml(st, i + 1)).join('')
      : `<div class="list-empty">${t.mins < 80 ? 'A short trip, so no planned stops. Everything along the way is below.' : 'No good stops found at the usual spacing. Everything along the way is below.'}</div>`) +
    `<button type="button" class="trip-all-btn" id="tripAll">${_tripShowAll ? 'Hide' : 'Show'} all ${t.stops.length} along the way</button>` +
    shown.map(st => tripRowHtml(st, 0)).join('') +
    (_tripShowAll && t.stops.length > 300 ? `<div class="list-empty">Showing the first 300.</div>` : '') +
    `<div class="trip-foot">Times are estimates from the route. Open or closed is for when you'd get there.</div>` +
    `<button type="button" class="trip-all-btn" id="tripChange">Change destination</button>` +
    `<button type="button" class="trip-clear" id="tripClear">Clear trip</button>`;
}
document.getElementById('tripBarStops')?.addEventListener('click', () => { track('trip_plan', { outcome:'bar_stops' }); openTripList(); });
document.getElementById('tripBarList')?.addEventListener('click', () => { track('trip_plan', { outcome:'bar_stops' }); openTripList(); });
document.getElementById('tripBarClear')?.addEventListener('click', () => { clearTrip(); track('trip_plan', { outcome:'cleared' }); });
document.getElementById('listViewItems')?.addEventListener('change', (e) => {
  if(e.target.id !== 'tripKids') return;
  _tripKids = e.target.checked;
  tripRepick();
  saveTrip();
  renderTripTab(document.getElementById('listViewItems'));
});
document.getElementById('listViewItems')?.addEventListener('click', (e) => {
  if(e.target.closest('#tripAll')){ _tripShowAll = !_tripShowAll; renderTripTab(document.getElementById('listViewItems')); return; }
  if(e.target.closest('#tripClear')){ clearTrip(); track('trip_plan', { outcome:'cleared' }); closeListPanel(); return; }
  if(e.target.closest('#tripChange')){ closeListPanel(); setSearchMode('trip'); setAddressSearchOpen(true, true); }
});

async function buildSavedList(container){
  let ids = [...savedSpots].reverse();   // newest first until we know where you are
  document.getElementById('listViewHeader').querySelector('span').textContent = 'Saved places';
  if(!ids.length){
    container.innerHTML = `<div class="list-empty">Nothing saved yet. Open a place and tap <b>${ico('star')} Save</b> to keep it here &mdash; handy for the stops you use every week.</div>`;
    return;
  }
  // A saved public restroom, Dunkin' or Starbucks may be in a region this session hasn't downloaded.
  if(ids.some(id => !locationsById[id])){
    const moved = await movedIds();
    ids.forEach((id, i) => { if(!locationsById[id] && typeof moved[id] === 'string') ids[i] = moved[id]; });
    if(_listTab !== 'saved') return;
  }
  if(ids.some(mayBeUnloaded)){
    container.innerHTML = '<div style="padding:16px;color:#999;">Loading your saved places…</div>';
    await ensurePlacesLoaded(ids, 10000);
    if(_listTab !== 'saved') return;
  }
  const pos = (lastKnownPos && Date.now() - lastKnownPos.ts < 15 * 60 * 1000) ? lastKnownPos
            : (currentListPosition && !currentListPosition.mapCenter ? currentListPosition : null);
  ids = [...new Set(ids)];
  let rows = ids.map(id => locationsById[id]).filter(Boolean).map(loc => ({ loc, dist: pos ? milesBetween(pos.lat, pos.lng, loc.lat, loc.lng) : null }));
  if(pos) rows.sort((a, b) => a.dist - b.dist);
  const missing = ids.length - rows.length;
  container.innerHTML = rows.map(({loc, dist}) => listRowHtml(loc, dist)).join('') +
    (missing ? `<div class="list-empty">${missing} saved place${missing === 1 ? ' is' : 's are'} in an area that hasn't loaded yet &mdash; pan the map there and it will show.</div>` : '');
}
function searchedListPosition(){
  const a = addressSearchOverridePos;
  return { lat: a.lat, lng: a.lng, ts: Date.now(), searched: a.label };
}
async function buildListView(){
  const container = document.getElementById('listViewItems');
  syncListTabs();
  syncListRange();
  if(_listTab === 'saved'){ await buildSavedList(container); return; }
  if(_listTab === 'trip'){ renderTripTab(container); return; }
  container.innerHTML = '<div style="padding:16px;color:#999;">Finding your location…</div>';

  /* A searched city or ZIP wins, as it does for the big button. It used to lose to a GPS fix from
   * the last five minutes, so the map showed Denver and the list still showed home. */
  if(addressSearchOverridePos) currentListPosition = searchedListPosition();
  /* On a computer the list is always on screen, so it never asks for location by itself (a
   * laptop's fix is often miles off anyway). Without a recent fix or a searched place it lists
   * what is closest to the middle of the map, and follows the map as it moves. */
  if(isDesktop() && (!currentListPosition || currentListPosition.mapCenter)){
    if(lastKnownPos && (Date.now()-lastKnownPos.ts) < 5*60*1000) currentListPosition = lastKnownPos;
    else { const c = map.getCenter(); currentListPosition = { lat: c.lat, lng: c.lng, ts: Date.now(), searched: 'the middle of the map', mapCenter: true }; }
  }
  // Nearest-first, so it needs the user's location. Reuse a recent fix, else request one.
  if(!currentListPosition){
    if(lastKnownPos && (Date.now()-lastKnownPos.ts) < 5*60*1000) currentListPosition = lastKnownPos;
    else currentListPosition = await getVerifiedPosition();
  }
  /* The location lookup can take seconds. If the person switched to Saved or Trip meanwhile,
   * writing the Closest list now would replace that tab's content (it wiped the Trip form). */
  if(_listTab !== 'near') return;
  if(!currentListPosition){
    container.innerHTML = '<div class="list-no-loc" style="padding:22px 18px;color:var(--muted);text-align:center;line-height:1.5;">📍 Turn on location to see the bathrooms closest to you.'
      + '<button type="button" class="btn btn-secondary list-search-btn" id="listSearchInstead" style="display:block;margin:12px auto 0;">Search city or ZIP instead</button></div>';
    document.getElementById('listSearchInstead')?.addEventListener('click', () => { closeListPanel(); openGuestSearch('list'); });
    return;
  }
  if(!currentListPosition.mapCenter && !currentListPosition.searched) setUserLocationMarker(currentListPosition.lat, currentListPosition.lng);
  await ensureRegionsNear(currentListPosition.lat, currentListPosition.lng, 25, 4000);
  if(_listTab !== 'near') return;   // they may have switched tabs while it loaded

  // Distance-only + capped: no ratings, no reads to build. Details load when a pin is opened.
  const range = listRange();
  // The same filters as the map (Wheelchair, Changing table...). Said at the top, because on a
  // phone the list covers the map's own "Only:" bar.
  const needs = activeMustHaves();
  const backNote = addressSearchOverridePos && !isDesktop() ? '<div class="list-filter-note"><span>Measured from your search</span><button type="button" data-my-location>Use my location</button></div>' : '';
  const needsNote = backNote + (needs.length ? `<div class="list-filter-note"><span>Only: ${mustHaveLabels(needs)}</span><button type="button" data-clear-filters>Clear</button></div>` : '');
  const sorted = seedLocations
    .filter(loc => modeAllows(loc) && !isConfirmedNoRestroom(loc) && !isHiddenSpot(loc)
                && activeChains.has(loc.chain || DEFAULT_CHAIN_KEY)
                && passesMustHaves(loc) && !(hideInaccessible && isConfirmedNotAccessible(loc)))
    .map(loc => ({ loc, dist: milesBetween(currentListPosition.lat, currentListPosition.lng, loc.lat, loc.lng) }))
    .filter(x => !needs.length || x.dist <= MAX_NOW_MILES)
    .sort((a,b) => a.dist - b.dist);
  const nearest = range
    ? sorted.filter(x => x.dist <= range).slice(0, LIST_RANGE_CAP)
    : sorted.slice(0, NEAREST_COUNT);

  const header = document.getElementById('listViewHeader').querySelector('span');
  if(!range){
    // Say where the distances are measured from when it isn't the person's own location.
    header.textContent = currentListPosition.searched ? `Closest to ${currentListPosition.searched}` : 'Closest bathrooms';
  }else{
    const more = sorted.length > nearest.length && sorted[nearest.length] && sorted[nearest.length].dist <= range;
    header.textContent = `Within ${range} mi` + (nearest.length ? ` \u00b7 ${nearest.length}${more ? '+' : ''}` : '');
  }
  const gapNote = gapNoteHtml(regionGaps(currentListPosition, 25), 'around here', '<button type="button" class="now-again" data-list-again>Try again</button>');
  if(range && !nearest.length){
    // An empty radius is still an answer: say how far the nearest one is and offer it.
    const first = sorted[0];
    container.innerHTML = needsNote + gapNote + `<div class="list-empty">Nothing within ${range} mi${needs.length ? ' is confirmed for this' : ''}` +
      (first ? `. The closest is ${first.dist.toFixed(1)} mi away.<br><button type="button" class="list-widen" data-range-reset>Show the closest</button>` : '.') +
      `</div>`;
    return;
  }
  if(needs.length && !nearest.length){
    container.innerHTML = needsNote + gapNote + `<div class="list-empty">Nothing within ${MAX_NOW_MILES} miles is confirmed for this yet. Some places may have it, but nobody has said so.</div>`;
    return;
  }
  container.innerHTML = needsNote + gapNote + nearest.map(({loc,dist}) => listRowHtml(loc, dist)).join('');
  if(document.body.classList.contains('list-open')) say(`${nearest.length} bathroom${nearest.length === 1 ? '' : 's'} listed${nearest.length ? `, closest ${nearest[0].dist.toFixed(1)} miles` : ''}`);
}
document.getElementById('listViewItems')?.addEventListener('click', (e) => {
  if(e.target.closest('[data-list-again]')) buildListView();
  if(e.target.closest('[data-clear-filters]')) clearMustHaves();
  if(e.target.closest('[data-my-location]')){ addressSearchOverridePos = null; currentListPosition = null; track('list_my_location'); buildListView(); }
});
document.getElementById('listViewItems')?.addEventListener('click', (e) => {
  if(!e.target.closest('[data-range-reset]')) return;
  setListRange(0);
  track('list_range', { miles: 0, via: 'empty' });
  buildListView();
});
/* Known bathroom facts on a list row — only the ones somebody has answered or the data states,
 * since a row of "not reported" on every result would bury the distance and open status. */
function listFactsHtml(loc){
  const got = factPhrases(loc).filter(({ f, g }) => !(f.key === 'changing' && g.v !== 'Yes'));
  const out = got.map(({ f, t }) => `<span class="list-fact">${ico(f.icon)} ${escapeHtml(t)}</span>`);
  // Visitors' answer is among the facts already; what the source lists is not, and leads the row.
  if(!got.some(({ f }) => f.key === 'access')){ const chip = entryChipHtml(loc); if(chip) out.unshift(chip); }
  return out.length ? `<div class="list-facts">${out.join('')}</div>` : '';
}
function listRowHtml(loc, dist){
    const open = isLocationOpenNow(loc);
    /* null covers two different things and they must not read the same. Either we have no hours
     * at all, or we have hours but the location is too far away for the device clock to judge
     * them (see OPEN_NOW_CONFIDENT_MILES). Saying "Hours unavailable" when the hours are right
     * there would be a worse answer than the one this change removes. */
    const status = (likelyOpenOnly(loc, open) ? '🟡 Store likely open' + (verifiedAccess(loc) ? '' : ' · restroom access unverified')
      : open===true ? '🟢 Open'
      : open===false ? '🔴 Closed'
      : (todayHrsString(loc) ? '🕐 ' + formatHrsDisplay(loc) : '⚪ Hours unknown' + (usualHoursHint(loc) ? ' · ' + escapeHtml(usualHoursHint(loc)) : '')))
      + (open === false && hoursAssumed(loc) ? ' (unconfirmed)' : '')
      + (verifiedAccess(loc) ? ' · ✓ access checked' : '');
    /* The chain, which the list never showed.
     *
     * Rows rendered loc.n only — the LOCATION name ("Watervliet Shaker Rd, Colonie"). "Stewart's
     * Shops" and "Cumberland Farms" appeared purely because that happens to be the name field on
     * those records, so the list looked inconsistent when it was actually uniform. Scanning for a
     * brand you trust is half of what this list is for.
     *
     * Same brand-coloured chip the popup uses. Omitted entirely where there is no chain — public
     * restrooms and metro entries — rather than shown empty. */
    const ch = CHAIN_REGISTRY[loc.chain || ''];
    const chainChip = ch
      ? `<span class="list-item-chain" style="background:${ch.color};color:${ch.textColor};">${escapeHtml(ch.name)}</span>`
      : '';
    /* Chain, then address. The location NAME is dropped: for most records loc.n is a street
     * ("Watervliet Shaker Rd, Colonie") and loc.addr is the same street with a number on it, so
     * the row said the same thing twice and pushed the distance further down.
     *
     * The address is the primary line now — it is the part that tells two nearby Stewart's apart,
     * which is the only job the name was doing. Where a record has no address, the name is the
     * fallback rather than leaving the row with nothing but a chip. */
    const primary = loc.addr || loc.n || '';
    const facts = listFactsHtml(loc);
    return `<div class="list-item" role="button" tabindex="0" data-locid="${escapeHtml(String(loc.id))}">${chainChip}<div class="list-item-name">${escapeHtml(primary)}</div><div class="list-item-meta">${dist == null ? '' : `<span>📍 ${dist.toFixed(1)} mi</span>`}${isSavedSpot(loc.id) ? `<span class="list-saved">${ico('star')} Saved</span>` : ''}<span>${status}</span></div>${facts}</div>`;
}

function closeListPanel(){
  if(isDesktop()) return;   // on a computer the list is a fixed side panel, never closed
  document.getElementById('listViewPanel').classList.remove('show');
  document.body.classList.remove('list-open');
}
document.getElementById('listViewToggle').addEventListener('click',()=>{if(_listTab==='trip')_listTab='near';buildListView();document.getElementById('listViewPanel').classList.add('show');document.body.classList.add('list-open');});
document.getElementById('listViewClose').addEventListener('click',()=>{document.getElementById('listViewPanel').classList.remove('show');document.body.classList.remove('list-open');suppressNextLocateClick=true;setTimeout(()=>{suppressNextLocateClick=false;},400);});

// Account panel
/* accountPanelMode is gone. It tracked which of two views the shared panel was showing; there is
 * one view now, and which FACE is showing lives on the .flipped class where the CSS can see it. */

// Signed-out shaping of the drawer + key, in one place so every auth change agrees:
//  • Passport is a signed-in feature — hide the entry rather than teasing it.
//  • Preferences are gated; anonymous users keep the defaults (confirmed-closed hidden).
//  • The chain key re-renders as a read-only legend.
function applyAuthVisibility(){
  const loggedIn = isLoggedIn();

  // NB: a class, not style.display — the row's own rule sets display:flex, which an inline
  // style cannot beat. The .is-hidden rule carries !important to match.
  const passport = document.getElementById('ssPassportRow');
  if(passport) passport.classList.toggle('is-hidden', !loggedIn);

  /* Two map controls that do nothing useful signed out.
   *
   * "Add a place" opens a form whose submit requires an account, so it was an invitation to
   * fill something in and then be told no. The Filter pill was worse: signed out its rows are
   * a legend rather than switches — by its own comment, "a legend, not controls" — so it looked
   * like a filter, opened like a filter, and could not filter.
   *
   * Both are hidden rather than disabled. A disabled control still occupies the corner of a map
   * and still asks to be understood; the honest version of a control you cannot use is its
   * absence, and the onboarding already says an account unlocks filtering. */
  const addPlace = document.getElementById('missingBtn');
  if(addPlace) addPlace.classList.toggle('is-gone', !loggedIn);
  /* Address search and Plan a trip are signed-in features (Dave, Dec 2026): signed out, the app is
   * Bathroom Now and the map around you. The magnifier goes, like Add a place above; the menu row
   * stays as the one place that says trip planning exists, and leads to sign-in. */
  /* The magnifier shows for everyone (Dave, Dec 17: "I can't search when signed out"). Signed out
   * it opens the city/ZIP search (openGuestSearch); trip planning stays signed in. */
  const searchBtn = document.getElementById('addressSearchToggle');
  if(searchBtn) searchBtn.classList.remove('is-gone');
  // By id, not the addressSearchForm const: this can run before that const is initialised.
  const sForm = document.getElementById('addressSearchForm');
  if(!loggedIn && sForm && sForm.classList.contains('open') && !document.body.classList.contains('guest-search')) setTimeout(() => setAddressSearchOpen(false), 0);
  const tripDesc = document.querySelector('#planTripRow .ss-desc');
  if(tripDesc) tripDesc.textContent = loggedIn ? 'Bathrooms along your route, spaced out' : 'Sign in to plan a trip';
  /* The Filter pill stays visible signed out now: Wheelchair and Changing table work for
   * everyone (they are needs, not perks — see MUST_HAVES_PUBLIC). The chain rows are still a
   * legend signed out, with the existing "Sign in to filter by place" note. */
  const filterPill = document.getElementById('chainKey');
  if(filterPill) filterPill.classList.remove('is-gone');

  /* Dark mode, Hide confirmed closed and Hide confirmed step-only are for everyone: they decide whether
   * someone can read the map and get through the door, so they are not a reason to make an account. */

  renderChainKey();
  // Must-have filters follow the same gate: they apply, and show, only when signed in.
  if(typeof renderMustHaves === 'function'){ renderMustHaves(); if(mustHaves.size) applyFilters(); }
}

/* Signed out, the first screen is the map and Bathroom Now — nothing else asking for attention.
 * The "community powered / sign in" banner waits until the person has used Bathroom Now once
 * (it has earned the ask by then), and a dismissal is remembered instead of returning next visit.
 * The activity pills above the map are hidden signed out in shell.css (body:not(.logged-in)). */
function syncCommunityBanner(){
  const cb = document.getElementById('communityBanner');
  if(!cb) return;
  let used = false, dismissed = false;
  try{ used = !!localStorage.getItem('brUsedNow'); dismissed = !!localStorage.getItem('brCbDismissed'); }catch(e){}
  cb.style.display = (!isLoggedIn() && used && !dismissed) ? '' : 'none';
}

function updateAccountUI(){
  const loggedIn = isLoggedIn();
  applyAuthVisibility();
  document.getElementById('loggedOutView').style.display = loggedIn ? 'none' : 'block';
  document.getElementById('loggedInView').style.display = loggedIn ? 'block' : 'none';
  syncCommunityBanner();
  document.body.classList.toggle('logged-in', loggedIn);   // gates signed-in-only UI (theme toggle, etc.)
  syncChainFilterToAuth();                                  // logged-out shows all chains; logged-in restores the filter
  const accountBtn = document.getElementById('accountToggle');
  if(loggedIn){
    // Show the name as chosen. This used to uppercase it, which turned "Dave" into "DAVE" —
    // a third rendering of the same name. Never shows the raw address or uid.
    if(accountBtn) accountBtn.textContent = '👤 ' + (displayNameFor() || 'Account');   // a Google account before it picks a username
  } else if(accountBtn){
    accountBtn.textContent = '👤 Log In';
  }
  const syncNote = document.getElementById('passportSyncNote');
  if(syncNote) syncNote.style.display = loggedIn ? 'none' : 'block';
  // A Google account has no password or recovery email here; Google handles both.
  const google = loggedIn && isGoogleUser();
  ['acctEmailRow', 'acctEmailNote', 'acctPasswordRow', 'acctPasswordNote'].forEach(id => {
    const n = document.getElementById(id); if(n) n.hidden = google;
  });
  const pick = document.getElementById('pickNameCard');
  if(pick) pick.hidden = !(google && !displayNameFor());
  // Link Google: offered to username accounts; shows "Linked" once added.
  const gRow = document.getElementById('acctGoogleRow');
  if(gRow){
    gRow.hidden = !loggedIn || google;
    const linked = loggedIn && !google && hasGoogleLinked();
    gRow.disabled = linked;
    const chip = document.getElementById('acctGoogleChip'); if(chip) chip.style.display = linked ? '' : 'none';
    const d = document.getElementById('acctGoogleDesc');
    if(d) d.textContent = linked ? 'You can log in with Google or your username.' : 'Log in to this account with Google. Your username stays the same.';
  }
}

/* One panel. Account and Passport were two modes of the same element, switched between; they are
 * now one view whose card flips. `mode` no longer picks a view — it only decides which FACE is
 * showing when the panel opens, so the drawer's Passport row lands on the passport and the avatar
 * lands wherever you left it.
 *
 * Always opens on the front for the passport route: arriving on the back of a card you asked to
 * see the front of would be disorienting. */
function openAccountPanel(mode){
  const panel = document.getElementById('accountPanel');
  panel.classList.add('show');
  updateAccountUI();
  /* The installed iPhone app can't always open Google's window. Say so up front rather than
   * leaving a button that does nothing. */
  const gNote = document.getElementById('authGoogleNote');
  if(gNote && window.navigator.standalone === true && gNote.hidden){
    gNote.textContent = "On the home-screen app, Google may not open. If it doesn't, use a username below.";
    gNote.hidden = false;
  }

  const title = document.getElementById('accountHeaderTitle');
  if(title) title.textContent = isLoggedIn() ? 'Bathroom Passport' : 'Account';

  if(isLoggedIn()){
    renderAccountSheet();
    loadLeaderboard();
    loadMyReports();
    /* Always open on the front. Without this the card keeps whichever face it was left on, so
     * reopening the passport could land you on the stats reverse with no explanation. No height
     * call any more — the grid sizes both faces on its own. */
    flipCardTo(false);
  }else{
    // Same reasoning as the flip above: the panel should not reopen halfway through a job the
    // person abandoned. setAuthMode is declared below but hoists, so this is safe here.
    setAuthMode('signup');
    renderAcctPreview();
  }
}

/* Signed out: show what an account gets before asking for one. The ratings they left without
 * one (and that signing up keeps, via linking + adoptAnonRatings), and this month's real top
 * raters with how many ratings it takes to join them. Nothing here is estimated: if the
 * leaderboard can't be read, the block stays hidden. */
async function renderAcctPreview(){
  const keep = document.getElementById('wsKeep');
  const n = isAnonUser() ? anonRatedCount() : 0;
  if(keep){
    keep.hidden = !n;
    keep.textContent = n ? `You’ve rated ${n === 1 ? '1 bathroom' : n + ' bathrooms'} without an account. Sign up and ${n === 1 ? 'it moves' : 'they move'} to your Passport and onto the leaderboard.` : '';
  }
  const box = document.getElementById('wsBoard');
  if(!box) return;
  if(!_lbData && !_lbLoading){
    _lbLoading = true;
    try{
      const {db, doc, getDoc} = await fb();
      const snap = await getDoc(doc(db, 'leaderboard', 'top'));
      _lbData = snap.exists() ? (snap.data() || {}) : {};
    }catch(e){ _lbData = null; }
    _lbLoading = false;
  }
  const list = lbList('month');
  if(!list){ box.hidden = true; return; }
  const word = c => c === 1 ? '1 rating' : `${c} ratings`;
  document.getElementById('wsBoardList').innerHTML = list.slice(0, 3).map((e, i) =>
    `<div class="lb-row"><span class="lb-medal lb-medal-${i + 1}">${i + 1}</span><span class="lb-name">${escapeHtml(e.n || '')}</span><span class="lb-count">${word(e.c)}</span></div>`).join('');
  const tenth = list.length >= 10 ? list[9].c : 0;
  document.getElementById('wsBoardNote').textContent = !list.length
    ? 'Nobody has rated this month yet — your first rating tops the board.'
    : tenth ? `${word(tenth + 1)} this month puts you in the top 10.` : 'One rating this month puts you on the board.';
  box.hidden = false;
  track('acct_preview', { action: 'shown', anon_ratings: n, board: list.length });
}

/* ssMoveControls is gone. It reparented the map and preference controls out of the drawer on
 * startup; with the drawer deleted there was nothing to move, and the function would have
 * quietly succeeded at moving nothing. Those controls are authored directly into the sheet's
 * markup now — same ids, same classes, same handlers.
 */

/* ssSetTab is gone with the tabs. The sheet is one scroll now — see the ordering note in
 * index.html — so there is no pane to show or hide and no selected state to track. */

/* ---------- Admin: record a card drop ----------
 *
 * Quick capture for the printed cards, so recording a drop while standing at the counter does
 * not mean loading a second page. cardmap.html is still where drops get managed — moved,
 * annotated over time, marked gone. This only creates them.
 *
 * Position comes from GPS, never the map centre. "I am standing here" is the whole point, and
 * the map centre could be a hundred miles from you after a pan — a wrong pin is worse than no
 * pin, because nothing about it looks wrong later. If there is no fix, the save is refused and
 * says so rather than guessing.
 *
 * The payload matches the cardDrops create rule exactly: those ten keys, nothing else. `notes`
 * is the log cardmap reads; `note` mirrors its newest entry so markerTitle and the older
 * readers keep working, which is the same contract cardmap itself honours.
 */
const CARD_NOTE_MAX = 200;
let cardDropPos = null;   // the fix this prompt will save; null until we have one

function cardDropClose(){
  document.getElementById('cardDropPrompt').hidden = true;
  document.getElementById('cardDropScrim').hidden = true;
  document.getElementById('cardDropNote').value = '';
  cardDropPos = null;
  document.getElementById('cardDropBtn')?.focus({ preventScroll:true });
}

function cardDropSetWhere(text, ok){
  const el = document.getElementById('cardDropWhere');
  el.textContent = text;
  // Save stays disabled until there is a real position to attach the drop to.
  document.getElementById('cardDropSave').disabled = !ok;
}

async function cardDropOpen(){
  if(!isMapAdmin()) return;
  document.getElementById('cardDropScrim').hidden = false;
  document.getElementById('cardDropPrompt').hidden = false;
  cardDropPos = null;
  cardDropSetWhere('Locating\u2026', false);
  document.getElementById('cardDropNote').focus();

  /* A fix from the last two minutes is good enough for "which shop am I in" and avoids a second
   * GPS prompt on a phone that just used Where Am I?. Older than that and we ask again. */
  if(lastKnownPos && lastKnownPos.ts && (Date.now() - lastKnownPos.ts) < 120000){
    cardDropPos = { lat: lastKnownPos.lat, lng: lastKnownPos.lng };
    cardDropSetWhere(cardDropPos.lat.toFixed(6) + ', ' + cardDropPos.lng.toFixed(6), true);
    return;
  }
  if(!navigator.geolocation){
    cardDropSetWhere('This device has no location support \u2014 use the Card Map to place it by hand.', false);
    return;
  }
  navigator.geolocation.getCurrentPosition(
    pos => {
      cardDropPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      lastKnownPos = { ...cardDropPos, ts: Date.now() };
      cardDropSetWhere(cardDropPos.lat.toFixed(6) + ', ' + cardDropPos.lng.toFixed(6), true);
    },
    err => {
      // Each failure gets its own wording; "location failed" tells you nothing about what to do.
      const msg = err.code === err.PERMISSION_DENIED
          ? 'Location permission denied \u2014 place this one in the Card Map instead.'
        : err.code === err.POSITION_UNAVAILABLE
          ? 'Location unavailable right now \u2014 try again or use the Card Map.'
        : err.code === err.TIMEOUT
          ? 'Location timed out \u2014 try again or use the Card Map.'
          : 'Could not get your location.';
      cardDropSetWhere(msg, false);
    },
    { enableHighAccuracy:true, timeout:12000, maximumAge:15000 }
  );
}

async function cardDropSave(){
  if(!isMapAdmin() || !cardDropPos) return;
  const user = window.__currentUser;
  if(!user || !user.uid){ cardDropSetWhere('Sign in again \u2014 your session expired.', false); return; }

  const btn = document.getElementById('cardDropSave');
  btn.disabled = true; btn.textContent = 'Saving\u2026';
  try{
    const { db, collection, addDoc } = await fb();
    const now = Date.now();
    const text = document.getElementById('cardDropNote').value.trim().slice(0, CARD_NOTE_MAX);
    await addDoc(collection(db, 'cardDrops'), {
      lat: cardDropPos.lat,
      lng: cardDropPos.lng,
      note: text,
      notes: text ? [{ text, ts: now }] : [],
      status: 'active',
      placedAt: now,
      createdBy: user.uid,
      // Bounded to 40 to match the rule; a longer address would be rejected outright.
      createdByName: String(user.email || '').slice(0, 40)
    });
    /* Confirm in the dialog and close on a short delay rather than firing a toast: there is no
     * general toast helper in this app (showAchievementToast is its own thing), and a silent
     * close leaves you unsure whether a tap in a noisy shop actually saved. */
    cardDropSetWhere('Saved.', false);
    setTimeout(cardDropClose, 900);
  }catch(e){
    console.error('card drop save failed', e && e.code);
    cardDropSetWhere('Save failed: ' + ((e && e.code) || 'unknown'), true);
  }finally{
    btn.textContent = 'Save drop';
    btn.disabled = false;
  }
}

document.getElementById('cardDropBtn')?.addEventListener('click', cardDropOpen);
document.getElementById('cardDropCancel')?.addEventListener('click', cardDropClose);
document.getElementById('cardDropScrim')?.addEventListener('click', cardDropClose);
document.getElementById('cardDropSave')?.addEventListener('click', cardDropSave);
document.addEventListener('keydown', e => {
  if(e.key === 'Escape' && !document.getElementById('cardDropPrompt')?.hidden) cardDropClose();
});

/* Admin tools in the settings sheet.
 *
 * The rows are authored hidden and revealed here rather than the other way round. __isAdmin is
 * false until refreshAdminFlag()'s admins/{uid} read returns, so a row that started visible
 * would appear for every signed-out visitor for a moment and then be yanked away. Hiding is
 * cosmetic either way: cardmap.html verifies admin on its own, and the Firestore rules are
 * what actually stop anyone reading a card drop. */
function ssSyncAdminTools(){
  const on = typeof isMapAdmin === 'function' && isMapAdmin();
  document.querySelectorAll('.ss-admin-only').forEach(el => { el.hidden = !on; });
}

function ssSyncIdentity(){
  const name = document.getElementById('ssName'), sub = document.getElementById('ssSub');
  const av = document.getElementById('ssAvatar'), stamp = document.getElementById('ssStamp');
  const signOut = document.getElementById('ssSignOut'), signIn = document.getElementById('ssSignIn');
  const inA = isLoggedIn();
  const who = inA ? displayNameFor() : '';
  if(name) name.textContent = inA ? who : 'Not signed in';
  if(typeof applyOwnSupporterBadge === 'function') applyOwnSupporterBadge();
  if(sub)  sub.textContent  = inA ? 'Synced across your devices' : 'Sign in to sync across devices';
  if(av)   av.textContent   = inA ? (who.trim()[0] || '·').toUpperCase() : '·';
  if(signOut) signOut.hidden = !inA;
  if(signIn)  signIn.hidden  = inA;
  document.getElementById('ssDeleteRow')?.toggleAttribute('hidden', !inA);
  /* Signed out, the account tab offered a passport with no stamps, a recovery email for no
   * account, and a password change for a password that does not exist — three rows that can
   * only disappoint, above the one row that actually helps. They and their headings now travel
   * with the session. */
  /* ssPlateYou / ssPlateSecurity / ssPlateSession are gone from the markup: the first because
   * the identity row absorbed the passport, the other two because they were empty headings
   * padding a gap above About. Left in this list they would be harmless (the loop guards on
   * null) but misleading — a reader would look for sections that no longer exist. */
  ['ssPlateRecovery','acctEmailRow','acctEmailNote',
   'acctPasswordRow','acctPasswordNote'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.hidden = !inA;
  });
  /* The real gate note travelled in with the switches it explains, so there is one message, not
   * a copy in each place that could drift from the other. */
  /* FIND. RATE. SHARE. IMPROVE. — the tagline labelling the numbers that were already in this
   * footer. Rendered here rather than authored in markup because three of the four are the
   * person's own totals and change as they use the app. */
  const creed = document.getElementById('ssCreed');
  if(creed){
    const n = (x) => (x == null ? '—' : Number(x).toLocaleString());
    const rows = [
      /* Same correction as the footer: what the app HOLDS, not what this session downloaded. */
      [n(seedLocations.length + pendingPublicCount() + pendingCafeCount() + pendingStoreCount()), 'Find', 'on the map'],
      [n(ssCreedStats.rated),   'Rate',    'you rated'],
      [n(ssCreedStats.tips),    'Share',   'tips shared'],   // SHARE covers tips (see How it works); "written" read as unrelated
      [n(ssCreedStats.fixes),   'Improve', 'reports made'],
    ];
    creed.innerHTML = rows.map(([v, w, d]) =>
      `<div class="ss-creed-item"><b>${v}</b><span>${w}</span><em>${d}</em></div>`).join('');
  }
  const v = document.getElementById('ssVersion');
  /* Name only. The version and date live in the .d-version span beside this one — which the
   * build-consistency audit reads — and the location count is already the headline of the block
   * directly above. Setting all three here printed the version twice and the count twice in a
   * single line. */
  if(v) v.textContent = 'Bathroom Report';
  /* Only shown once the passport has actually been rendered and reported a count — the sheet
   * can be opened before that has ever happened, and an invented zero would read as "you have
   * earned nothing" rather than "not counted yet". */
  /* The stamp count now rides on the passport row as its value, rather than as a chip in a
   * header that no longer exists. Same element id, same guard: hidden until the passport has
   * actually rendered and reported a count, because an invented zero reads as "you have earned
   * nothing" rather than "not counted yet". */
  if(stamp){
    if(inA && ssStampCount != null){ stamp.hidden = false; stamp.textContent = ssStampCount + ' stamps'; }
    else stamp.hidden = true;
  }
}

/* Open and close are asymmetric on purpose.
 *
 * Opening: unhide FIRST, then add .ss-in on the next frame. Both in one go and the browser
 * computes only the final state — the element goes from display:none straight to its resting
 * transform with nothing to interpolate, and the sheet blinks into place exactly as if there
 * were no animation at all. The frame gap is what gives the transition a starting point.
 *
 * Closing: drop .ss-in, then hide only once the transition has finished, so the panel is seen
 * travelling back to the edge it came from instead of vanishing mid-air. */
/* ---- settings sheet state ----
 * Declared here, together, because all three were previously introduced inside a block that was
 * later deleted, leaving them as implicit globals. Two of the three still appeared to work;
 * ssCloseToken did not, and failed in a way nothing would have reported: ++undefined is NaN, and
 * NaN never equals itself, so the close guard `token !== ssCloseToken` was true on every call and
 * the teardown returned early every single time. The sheet would have opened and never closed.
 */
let ssCloseToken = 0;                                  // invalidates in-flight teardowns
let ssStampCount = null;                               // set by renderBathroomPassport
let ssCreedStats = { rated:null, tips:null, fixes:null };  // ditto; null so an unrendered menu shows —

/* aria-modal="true" is a PROMISE that focus cannot leave the sheet. Declaring it without
 * trapping is worse than not declaring it: a screen reader tells the user the rest of the page
 * is inert, and then Tab walks them straight out onto a map they were told was unavailable.
 * The drawer this replaced made no such claim, so this is a defect introduced with the dialog
 * role, not a pre-existing one. */
const SS_FOCUSABLE = 'a[href],button:not([disabled]),select,input,[tabindex]:not([tabindex="-1"])';
let ssLastFocus = null;

function ssTrapTab(e){
  if(e.key !== 'Tab') return;
  const sheet = document.getElementById('settingsSheet');
  if(!sheet || sheet.hidden) return;
  const items = [...sheet.querySelectorAll(SS_FOCUSABLE)]
    .filter(el => shown(el) && el.tabIndex >= 0 && !el.closest('[inert]'));
  if(!items.length) return;
  const first = items[0], last = items[items.length - 1];
  // Wrap at both ends, and catch the case where focus has escaped already.
  if(e.shiftKey && (document.activeElement === first || !sheet.contains(document.activeElement))){
    e.preventDefault(); last.focus();
  } else if(!e.shiftKey && document.activeElement === last){
    e.preventDefault(); first.focus();
  }
}

function openSettingsSheet(){
  const sheet = document.getElementById('settingsSheet');
  if(!sheet) return;
  /* Fill the email row.
   *
   * renderAccountRecovery was only ever called by renderAccountSheet, which runs when the
   * PASSPORT panel opens. The email row moved into settings and its filler did not follow, so
   * the row sat at its "Loading…" placeholder forever — a spinner for a request nobody had
   * made. Safe to call on every open: it is idempotent, it bails when the elements are absent,
   * and it does nothing at all when signed out. */
  if(isLoggedIn() && typeof renderAccountRecovery === 'function') renderAccountRecovery();
  ssCloseToken++;                            // invalidate any in-flight teardown
  ssLastFocus = document.activeElement;      // so Escape returns you where you were
  document.addEventListener('keydown', ssTrapTab, true);
  /* The map behind keeps scrolling under the sheet on iOS without this, which reads as the
   * page coming apart underneath your thumb. */
  document.body.style.overflow = 'hidden';
  ssSyncIdentity();
  ssSyncAdminTools();
  ssSyncValues();
  sheet.hidden = false;
  sheet.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => sheet.classList.add('ss-in'));
  document.getElementById('ssClose')?.focus({ preventScroll:true });
}
/* `after` runs once the panel is actually hidden, not when the close is requested.
 *
 * The passport is a bottom sheet at z-index 1500 covering only the lower part of the screen,
 * and this panel takes 300ms to leave. Opening one immediately after asking the other to close
 * put both on screen at once, with settings visible above and behind the passport — two panels
 * arguing about which one you are looking at. */
function closeSettingsSheet(after){
  /* The X and the scrim are wired straight to this as click listeners, so `after` arrives as the
   * click event — and calling it threw "after is not a function" on every close. Only a real
   * callback counts. */
  if(typeof after !== 'function') after = null;
  const sheet = document.getElementById('settingsSheet');
  if(!sheet || sheet.hidden){ if(after) after(); return; }
  const panel = sheet.querySelector('.ss-panel');
  sheet.classList.remove('ss-in');
  sheet.setAttribute('aria-hidden', 'true');
  panel.style.transform = '';          // clear any drag offset so the class drives the exit
  /* Generation counter, because the teardown is asynchronous and the user is not.
   *
   * Close, then reopen inside 400ms, and the previous close's backstop timer still fires and
   * hides the sheet the user just reopened — it looks like the app slamming the panel shut for
   * no reason, and it is reachable with an ordinary double-tap. Every open bumps the token, and
   * a teardown only acts if it still owns the current one. */
  /* Unwind the stack first. Closing the sheet from a sub-screen would otherwise leave that
   * screen flagged open, so the next visit would land on it instead of the root. */
  while(ssStack.length){
    const id = ssStack.pop();
    const el = document.getElementById(id);
    if(el){ el.classList.remove('in'); el.hidden = true; }
  }
  document.removeEventListener('keydown', ssTrapTab, true);
  document.body.style.overflow = '';
  /* Focus goes back to whatever opened the sheet — almost always the hamburger. Leaving it on a
   * button that just slid off screen strands keyboard and screen-reader users at the top of the
   * document with no idea where they are. */
  if(ssLastFocus && document.contains(ssLastFocus)) ssLastFocus.focus({ preventScroll:true });
  ssLastFocus = null;
  const token = ++ssCloseToken;
  let ran = false;
  const done = () => {
    if(token !== ssCloseToken) return;      // superseded by a reopen
    if(ran) return;                          // transitionend AND the backstop both fire
    ran = true;
    sheet.hidden = true;
    panel.removeEventListener('transitionend', done);
    if(after) after();
  };
  panel.addEventListener('transitionend', done);
  /* A backstop, because transitionend never fires if the transition was suppressed — reduced
   * motion, or a browser that skips animations on a hidden tab. Without it the sheet would
   * stay open forever in exactly the setups least able to report it. */
  setTimeout(done, 400);
}

/* Swipe LEFT to dismiss, matching the edge the panel arrives from. This was a downward drag on
 * the grabber when the panel was a bottom sheet; leaving it vertical would mean the panel came
 * from one edge and was pushed back toward another.
 *
 * The whole panel drags rather than a handle, because a left-edge panel has no grabber to aim
 * at — and a horizontal drag cannot be confused with the vertical scroll of the list inside it,
 * which is what made a handle necessary before. */
(function(){
  const sheet = document.getElementById('settingsSheet');
  if(!sheet) return;
  const panel = sheet.querySelector('.ss-panel');
  if(!panel) return;
  let startX = null, startY = null, dx = 0, axis = null;

  const start = e => {
    const t = e.touches ? e.touches[0] : e;
    startX = t.clientX; startY = t.clientY; dx = 0; axis = null;
  };
  const move = e => {
    if(startX == null) return;
    const t = e.touches ? e.touches[0] : e;
    const mx = t.clientX - startX, my = t.clientY - startY;
    /* Decide the axis once, on the first meaningful movement, and stick to it. Without this a
     * mostly-vertical scroll with a little sideways drift would start dragging the panel and
     * fight the list underneath. */
    if(axis === null){
      if(Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
      if(axis === 'x') sheet.classList.add('ss-drag');
    }
    if(axis !== 'x') return;                 // vertical: leave the scroll alone
    dx = Math.min(0, mx);                    // leftward only; it has nowhere to go right
    panel.style.transform = `translateX(${dx}px)`;
    if(e.cancelable) e.preventDefault();
  };
  const end = () => {
    if(startX == null) return;
    const wasX = axis === 'x';
    sheet.classList.remove('ss-drag');
    startX = null; startY = null; axis = null;
    if(!wasX) return;
    /* Past a quarter of the panel's width it closes; short of that it springs back. Scaled
     * rather than a fixed pixel count so it feels the same on a small phone and a tablet. */
    if(Math.abs(dx) > Math.min(140, panel.offsetWidth * 0.25)){ closeSettingsSheet(); }
    else { panel.style.transform = ''; }
  };

  panel.addEventListener('touchstart', start, {passive:true});
  panel.addEventListener('touchmove', move, {passive:false});
  panel.addEventListener('touchend', end);
  panel.addEventListener('touchcancel', end);
})();

/* The drawer closes itself: 'openSettings' is in the NAVIGATES allowlist in index.html, which is
 * where that decision belongs — a control that takes you somewhere opts IN to closing. */
/* Runs after the document has parsed, so both the source controls and the sheet's slots exist.
 * Deferred by a tick rather than called inline for the same reason the drawer count is: this
 * file is one long script and the elements below it are not there yet when this line runs. */
/* #openSettings was a drawer row and went with the drawer. The hamburger opens the sheet now,
 * wired in the inline block in index.html. */
/* ============================================================================
 *  Settings navigation stack
 * ============================================================================
 * Push/pop with a real history entry per screen, so the phone's own back gesture and the
 * browser back button both pop — a settings stack that ignores them is the fastest way to
 * strand someone on a sub-screen with no way out but a force-quit.
 *
 * The two choice screens drive the ORIGINAL <select> elements rather than replacing them: a
 * pick sets .value and dispatches a real 'change' event, so every handler already bound in this
 * file runs untouched, including the account sync. There is no second code path to keep in step.
 */
let ssStack = [];

function ssShowScreen(id){
  const el = document.getElementById(id);
  if(!el) return;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('in'));   // a frame, or there is nothing to animate from
  ssStack.push(id);
  ssSyncScreen(id);
  history.pushState({ ss:id }, '');
  const back = el.querySelector('[data-ss-back]');
  if(back) back.focus({ preventScroll:true });
}

function ssPopScreen(){
  const id = ssStack.pop();
  if(!id) return;
  const el = document.getElementById(id);
  if(!el) return;
  el.classList.remove('in');
  const done = () => { if(!el.classList.contains('in')) el.hidden = true; };
  el.addEventListener('transitionend', done, { once:true });
  setTimeout(done, 400);          // transitions can be suppressed; never leave it half-open
}

/* ---------- Location card screen ----------
 * Order matters here in a way it does not on the other screens, so this is a LIST with a drag
 * handle rather than a set of chips. Pointer events, not HTML5 drag-and-drop: dragstart never
 * fires on touch, so the native API would work on a laptop and be dead on a phone.
 *
 * The list does not re-render mid-drag — rows are translated and the array commits once on
 * release. Re-rendering on every move rebuilds the node under the finger and drops the pointer
 * capture, which is how drag lists come apart on mobile.
 */
const SS_GRIP = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4.5h12M2 8h12M2 11.5h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
let ssLayoutPicks = null;      // working copy while the screen is open

/* A representative location so the preview shows real shapes rather than every cell blank.
 * Prefers one the person can actually see — a strip previewed from a location with no data at
 * all would teach nothing about the choice being made. */
function ssPreviewLoc(){
  const best = seedLocations.find(l => ratingsCache[l.id] && ratingsCache[l.id].bathroomCount)
    || seedLocations[0];
  return best || null;
}

function ssRenderLayout(){
  const prev = document.getElementById('ssLayoutPreview');
  const list = document.getElementById('ssLayoutPicked');
  const pool = document.getElementById('ssLayoutPool');
  if(!prev || !list || !pool) return;
  if(!ssLayoutPicks) ssLayoutPicks = stripPicks().slice();

  const loc = ssPreviewLoc();
  prev.innerHTML = loc
    ? stripHtml(loc, ratingsCache[loc.id])
    : '<div class="answer-strip is-empty"><span>No locations loaded yet</span></div>';

  list.innerHTML = ssLayoutPicks.map((k, i) =>
    `<div class="ss-row ss-drag-row" data-ss-row="${k}">
       <span class="ss-ord">${i + 1}</span>
       <span class="ss-main"><span class="ss-lab">${escapeHtml(STRIP_FACTS[k].label)}</span></span>
       <button class="ss-grip" data-ss-grip="${k}" aria-label="Reorder ${escapeHtml(STRIP_FACTS[k].label)}, position ${i + 1} of ${ssLayoutPicks.length}. Use arrow keys to move.">${SS_GRIP}</button>
       <button class="ss-rm" data-ss-rm="${k}" aria-label="Remove ${escapeHtml(STRIP_FACTS[k].label)}">&minus;</button>
     </div>`).join('')
    || '<div class="ss-row"><span class="ss-main"><span class="ss-lab ss-muted">Nothing selected yet</span></span></div>';

  pool.innerHTML = Object.keys(STRIP_FACTS).filter(k => ssLayoutPicks.indexOf(k) < 0).map(k =>
    `<div class="ss-row">
       <span class="ss-main"><span class="ss-lab">${escapeHtml(STRIP_FACTS[k].label)}</span></span>
       <button class="ss-add" data-ss-add="${k}" aria-label="Add ${escapeHtml(STRIP_FACTS[k].label)}">+</button>
     </div>`).join('')
    || '<div class="ss-row"><span class="ss-main"><span class="ss-lab ss-muted">All of them are showing</span></span></div>';
}

/* Committed on every change rather than on leaving the screen: there is no Save button, so
 * "back" must not be the thing that persists — someone who swipes away or closes the app
 * mid-edit should keep what they chose, not lose it. */
function ssCommitLayout(){
  ssLayoutPicks = saveStripPicks(ssLayoutPicks);
  ssRenderLayout();
  ssSyncValues();
  refreshOpenPopupStrip();
}

/* ---------- Chains within a group ----------
 * Reuses chainKeyRowHtml, so the rows here are the same element, same data-chain attribute and
 * same handler the map key uses. A parallel implementation would be a second place for the
 * on/off state to be read and written, and those two drift. */
let ssChainsGroup = null;

function ssRenderChains(){
  const list = document.getElementById('ssChainsList');
  const title = document.getElementById('ssChainsTitle');
  const hint = document.getElementById('ssChainsHint');
  if(!list || !ssChainsGroup) return;
  const g = CK_GROUPS.find(x => x.id === ssChainsGroup);
  const keys = Object.keys(CHAIN_REGISTRY)
    .filter(k => chainHasData(k) && chainBucket(k) === ssChainsGroup)
    .sort((a, b) => CHAIN_REGISTRY[a].name.localeCompare(CHAIN_REGISTRY[b].name));
  if(title) title.textContent = g ? g.label : 'Chains';
  const on = keys.filter(k => !disabledChains.has(k)).length;
  if(hint) hint.textContent = keys.length
    ? `${on} of ${keys.length} showing. Turning the group off on the previous screen turns off all of them.`
    : 'Nothing in this group yet.';
  const readOnly = !isLoggedIn();
  /* groupKeysByName so chains sharing a display name — the NYC and Boston copies of Dunkin,
   * and the four public-restroom sets — appear once, exactly as they do in the map key. */
  list.innerHTML = keys.length
    ? [...groupKeysByName(keys).values()].map(ks => chainKeyRowHtml(ks, readOnly)).join('')
    : '<div class="ss-row"><span class="ss-main"><span class="ss-lab ss-muted">Nothing here</span></span></div>';
}

/* Every sub-screen reflects live state on entry, because it can be opened at any time and the
 * value may have changed since it was last seen — from another device, or from the map. */
function ssSyncScreen(id){
  if(id === 'ssScreenAround' || id === 'ssScreenNav'){
    const selId = id === 'ssScreenAround' ? 'travelModeSelect' : 'navAppSelect';
    const sel = document.getElementById(selId);
    if(!sel) return;
    document.querySelectorAll('[data-ss-set="' + selId + '"]').forEach(btn => {
      btn.classList.toggle('sel', btn.dataset.ssVal === sel.value);
    });
  }
  if(id === 'ssScreenPlaces' && typeof renderChainKey === 'function') renderChainKey();
  if(id === 'ssScreenPlaces') ssRenderHiddenSpots();
  if(id === 'ssScreenLayout'){ ssLayoutPicks = stripPicks().slice(); ssRenderLayout(); }
  if(id === 'ssScreenChains') ssRenderChains();
  if(id === 'ssScreenDelete') resetDeleteForm();
}

/* The root rows carry the current value, so you can read every setting without opening one. */
function ssSyncValues(){
  const t = document.getElementById('travelModeSelect');
  const tv = document.getElementById('ssAroundVal');
  if(t && tv) tv.textContent = t.options[t.selectedIndex] ? t.options[t.selectedIndex].text : '';
  const n = document.getElementById('navAppSelect');
  const nv = document.getElementById('ssNavVal');
  if(n && nv) nv.textContent = n.options[n.selectedIndex] ? n.options[n.selectedIndex].text : '';
  const lv = document.getElementById('ssLayoutVal');
  if(lv) lv.textContent = stripPicks().map(k => STRIP_FACTS[k] ? STRIP_FACTS[k].label : '').filter(Boolean).join(' · ');
  const pv = document.getElementById('ssPlacesVal');
  if(pv){
    /* Every chain that has data, everywhere — not the four types, and not what happens to be in
     * the viewport. This row answers "how much of the map am I showing", and the honest unit is
     * the thing you can actually switch off: a chain. Turning a whole type off moves this by
     * however many chains it held, which is the point.
     *
     * The bug was never the unit. It was that nothing recomputed this after a toggle, so the
     * number stayed at whatever it read when the panel opened. */
    const all = Object.keys(CHAIN_REGISTRY).filter(chainHasData);
    const on = all.filter(k => !disabledChains.has(k));
    pv.textContent = on.length === all.length ? 'All ' + all.length : on.length + ' of ' + all.length;
  }
}

document.addEventListener('click', (e) => {
  const chains = e.target.closest('[data-ss-chains]');
  if(chains){ ssChainsGroup = chains.dataset.ssChains; ssShowScreen('ssScreenChains'); return; }
  const go = e.target.closest('[data-ss-go]');
  if(go){ ssShowScreen(go.dataset.ssGo); return; }
  if(e.target.closest('[data-ss-back]')){ history.back(); return; }
  const set = e.target.closest('[data-ss-set]');
  if(set){
    const sel = document.getElementById(set.dataset.ssSet);
    if(sel && sel.value !== set.dataset.ssVal){
      sel.value = set.dataset.ssVal;
      // A real event, not a direct call — this is what keeps the existing handler the only one.
      sel.dispatchEvent(new Event('change', { bubbles:true }));
    }
    ssSyncScreen(ssStack[ssStack.length - 1]);
    ssSyncValues();
    /* Chosen means done. Making someone then press back is a second step for a decision they
     * have already made — but leave the tick visible for a beat so the choice registers. */
    setTimeout(() => { if(ssStack.length) history.back(); }, 180);
  }
});

/* Add / remove / drag for the Location card screen. Delegated from the screen node so the rows
 * can be re-rendered freely without rebinding anything. */
(function(){
  const list = () => document.getElementById('ssLayoutPicked');
  let rows = [], el = null, from = 0, to = 0, startY = 0, rowH = 0;

  document.addEventListener('click', (e) => {
    const add = e.target.closest('[data-ss-add]');
    const rm  = e.target.closest('[data-ss-rm]');
    const note = document.getElementById('ssLayoutNote');
    if(add){
      if(!ssLayoutPicks) ssLayoutPicks = stripPicks().slice();
      if(ssLayoutPicks.length === 3){
        const gone = ssLayoutPicks.pop();          // the bottom one, which is what the hint promises
        if(note) note.textContent = 'Replaced ' + STRIP_FACTS[gone].label + ' — three is the limit.';
      } else if(note){ note.textContent = 'Tap to add. Adding a fourth replaces the one at the bottom.'; }
      ssLayoutPicks.push(add.dataset.ssAdd);
      ssCommitLayout();
      return;
    }
    if(rm){
      if(!ssLayoutPicks) ssLayoutPicks = stripPicks().slice();
      ssLayoutPicks = ssLayoutPicks.filter(k => k !== rm.dataset.ssRm);
      ssCommitLayout();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-ss-grip]');
    if(!g || !list()) return;
    e.preventDefault();                              // or the screen scrolls with the finger
    rows = [...list().querySelectorAll('.ss-drag-row')];
    el = rows.find(r => r.dataset.ssRow === g.dataset.ssGrip);
    if(!el) return;
    from = to = rows.indexOf(el);
    rowH = el.offsetHeight; startY = e.clientY;
    list().classList.add('is-dragging');
    el.classList.add('is-drag');
    if(g.setPointerCapture) g.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if(!el) return;
    e.preventDefault();
    const dy = e.clientY - startY;
    el.style.transform = 'translateY(' + dy + 'px)';
    /* Rounding at the midpoint swaps as the boundary is crossed, rather than waiting until the
     * neighbouring row is fully cleared. */
    const next = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / rowH)));
    if(next !== to){
      to = next;
      rows.forEach((r, i) => {
        if(r === el) return;
        let shift = 0;
        if(from < to && i > from && i <= to) shift = -rowH;
        else if(from > to && i >= to && i < from) shift = rowH;
        r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
      });
    }
  });
  const endDrag = () => {
    if(!el) return;
    if(list()) list().classList.remove('is-dragging');
    rows.forEach(r => { r.style.transform = ''; r.classList.remove('is-drag'); });
    if(to !== from && ssLayoutPicks){
      const [moved] = ssLayoutPicks.splice(from, 1);
      ssLayoutPicks.splice(to, 0, moved);
    }
    el = null;
    ssCommitLayout();                                // commit once, at the end
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  /* Keyboard equivalent. A handle you can focus but not use is worse than no handle, and this
   * is the one list in settings where order is the whole point. */
  document.addEventListener('keydown', (e) => {
    const g = e.target.closest && e.target.closest('[data-ss-grip]');
    if(!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    if(!ssLayoutPicks) ssLayoutPicks = stripPicks().slice();
    const i = ssLayoutPicks.indexOf(g.dataset.ssGrip);
    const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
    if(i < 0 || j < 0 || j >= ssLayoutPicks.length) return;
    const t = ssLayoutPicks[i]; ssLayoutPicks[i] = ssLayoutPicks[j]; ssLayoutPicks[j] = t;
    ssCommitLayout();
    // Focus follows the row, or the next press moves whatever landed here instead.
    const moved = document.querySelector('[data-ss-grip="' + g.dataset.ssGrip + '"]');
    if(moved) moved.focus();
  });
})();

/* The chain rows are the map key's own rows, so they get the map key's own handler. After it
 * runs, both this screen and the Places screen behind it are re-rendered — the group switch and
 * the "N of M showing" line are derived from the same state that just changed. */
document.getElementById('ssChainsList')?.addEventListener('click', (e) => {
  if(!e.target.closest('.ck-row')) return;
  onChainKeyRowTap(e);
  ssRenderChains();
  if(typeof renderChainKey === 'function') renderChainKey();
  ssSyncValues();
});

window.addEventListener('popstate', () => {
  if(ssStack.length) ssPopScreen();
});

document.getElementById('ssClose')?.addEventListener('click', closeSettingsSheet);
document.getElementById('ssScrim')?.addEventListener('click', closeSettingsSheet);
document.addEventListener('keydown', e => {
  if(e.key === 'Escape' && !document.getElementById('settingsSheet')?.hidden) closeSettingsSheet();
});
/* The identity block and the passport row were merged: both opened the passport, so there was
 * no reason for two. The single row is wired below. */
document.getElementById('ssPassportRow')?.addEventListener('click', () => {
  closeSettingsSheet(() => openAccountPanel('passport'));
});
/* Rows that take you somewhere close the sheet behind them — the same rule the drawer's
 * NAVIGATES allowlist encoded. Switches and disclosures deliberately do not, so toggling a
 * filter or opening All places leaves you where you are. */
document.getElementById('infoBtn')?.addEventListener('click', () => closeSettingsSheet());
document.getElementById('ssSignIn')?.addEventListener('click', () => {
  closeSettingsSheet(() => openAccountPanel('account'));
});
/* Delegates to the existing logOutBtn rather than calling logOutAccount() directly: that handler
 * also resets the leaderboard cache, refreshes the account UI and reloads ratings. A second
 * sign-out path that did only half of it would look identical and quietly leave stale state. */
/* ---------- Delete my account ----------
 * deleteAccount: proves it's them (password, or the Google window), then calls deleteMyAccount, which
 * does the deleting on the server and refuses a sign-in more than five minutes old. A public username
 * is never enough. If it stops half way the account still exists, and pressing it again finishes. */
function resetDeleteForm(){
  const google = isGoogleUser(window.__currentUser);
  const el = id => document.getElementById(id);
  el('deletePassword').value = ''; el('deleteSure').checked = false; el('deleteBtn').disabled = true; el('deleteBtn').textContent = 'Delete my account';
  el('deletePassword').hidden = el('deletePwLabel').hidden = google; el('deleteGoogleHint').hidden = !google;
  el('deleteUser').value = google ? '' : displayNameFor(); el('deleteNote').textContent = '';
}
async function deleteAccount(password){
  const {auth, functions, httpsCallable, EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, signOut} = await fb();
  const user = auth.currentUser;
  if(!user || user.isAnonymous) return { ok: false, reason: 'Sign in first.' };
  try{
    if(isGoogleUser(user)) await reauthenticateWithPopup(user, new GoogleAuthProvider());
    else await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  }catch(e){
    const code = (e && e.code) || '';
    if(/wrong-password|invalid-credential|missing-password/.test(code)) return { ok: false, reason: 'That password isn\u2019t right. Nothing was deleted.' };
    if(/user-mismatch/.test(code)) return { ok: false, reason: 'That\u2019s a different Google account. Nothing was deleted.' };
    return { ok: false, reason: /popup-closed|cancelled/.test(code) ? 'Nothing was deleted.' : 'Couldn\u2019t check it\u2019s you. Nothing was deleted. Try again.' };
  }
  try{ await httpsCallable(functions, 'deleteMyAccount', { timeout: 120000 })({ confirm: 'DELETE' }); }
  catch(e){
    console.error('deleteMyAccount failed', e && e.code);
    return { ok: false, reason: 'That didn\u2019t finish, so your account is still here. Try again, or email dave@bathroomreport.app.' };
  }
  try{ await signOut(auth); }catch(e){}
  // What this phone kept about them. The theme and the map's own caches stay.
  try{
    for(const k of ['br_gname', 'br_name_claimed', 'br_reports_made', 'br_reports_seeded', 'br_hours_reported', 'br_anon_rated', RATED_META_KEY, REPORTED_KEY,
      'reportedLocationsSchema', 'brStops', 'brHeaded', 'brVisitAsked', 'brHoursAsked', 'brTrip', 'brSupporterClaim', 'stewarts_client_id']) localStorage.removeItem(k);
    for(const k of Object.keys(localStorage)) if(/^br_tips/.test(k)) localStorage.removeItem(k);
  }catch(e){}
  return { ok: true };
}
document.getElementById('deleteSure')?.addEventListener('change', e => { document.getElementById('deleteBtn').disabled = !e.target.checked; });
document.getElementById('deleteForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = document.getElementById('deleteBtn'), note = document.getElementById('deleteNote'), pw = document.getElementById('deletePassword');
  if(btn.disabled) return;
  if(!isGoogleUser(window.__currentUser) && !pw.value){ note.textContent = 'Enter your password first.'; pw.focus(); return; }
  btn.disabled = true; btn.textContent = 'Deleting\u2026'; note.textContent = '';
  const r = await deleteAccount(pw.value);
  pw.value = '';
  if(!r.ok){ btn.disabled = false; btn.textContent = 'Delete my account'; note.textContent = r.reason; return; }
  note.textContent = 'Your account is deleted.';
  setTimeout(() => location.reload(), 1800);        // a clean, signed-out app
});

document.getElementById('ssSignOut')?.addEventListener('click', () => {
  closeSettingsSheet();
  document.getElementById('logOutBtn')?.click();
});

/* The drawer's Passport button is gone; the sheet's row carries the same job and is wired
 * above, alongside the other rows that navigate. */

/* The Sign Up / Log In switch.
 *
 * The segmented control's markup shipped without this, so nothing ever toggled it: the panel
 * stayed in the state index.html hardcodes — Create Account showing, Log In and Forgot password
 * both display:none. The Log In button's own click handler worked the whole time; it was simply
 * never visible, which left existing users no way to sign in and no way to reach a password
 * reset. Everything below is show/hide plus aria state — no auth logic lives here.
 */
function setAuthMode(mode){
  const signUp = mode !== 'login';
  const el = id => document.getElementById(id);
  const show = (id, on) => { const n = el(id); if(n) n.style.display = on ? '' : 'none'; };

  // aria-pressed is the accessible name for which half is active, and the CSS selects on it,
  // so this is the state, not a mirror of it.
  const tabSignUp = el('authModeSignUp'), tabLogIn = el('authModeLogIn');
  if(tabSignUp) tabSignUp.setAttribute('aria-pressed', String(signUp));
  if(tabLogIn)  tabLogIn.setAttribute('aria-pressed', String(!signUp));

  show('authNameHint', signUp);
  show('authEmailBlock', signUp);   // sign-up asks for an (optional) recovery email; logging in does not
  show('authSignUpBtn',  signUp);
  show('authLogInBtn',  !signUp);
  show('authForgotBtn', !signUp);   // reset is only reachable from the log-in side

  /* Tells the password manager which job this is. Left on new-password, iOS offers to invent a
   * password when someone is trying to type one they already have. */
  const pw = el('authPassword');
  if(pw) pw.setAttribute('autocomplete', signUp ? 'new-password' : 'current-password');

  // A message about the other mode ("username taken") is noise once you have switched away.
  const note = el('authNote');
  if(note) note.textContent = '';
}

/* The form exists for password managers; it never loads a page. Enter (or Go on a phone
 * keyboard) presses whichever button the mode is showing. */
document.getElementById('authForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const signUp = document.getElementById('authModeSignUp')?.getAttribute('aria-pressed') === 'true';
  const btn = document.getElementById(signUp ? 'authSignUpBtn' : 'authLogInBtn');
  if(btn && !btn.disabled) btn.dispatchEvent(new Event('run'));
});
document.getElementById('authModeSignUp')?.addEventListener('click', () => setAuthMode('signup'));
document.getElementById('authModeLogIn')?.addEventListener('click', () => setAuthMode('login'));

document.getElementById('accountToggle').addEventListener('click', () => openAccountPanel('account'));

document.getElementById('accountClose').addEventListener('click', () => {
  document.getElementById('accountPanel').classList.remove('show');
  suppressNextLocateClick = true;
  setTimeout(() => { suppressNextLocateClick = false; }, 400);
});

document.getElementById('authForgotBtn').addEventListener('click', async () => {
  const username = document.getElementById('authUsername').value.trim();
  const note = document.getElementById('authNote');
  const btn = document.getElementById('authForgotBtn');
  if(!username){
    note.style.color = '#e57373';
    note.textContent = 'Type your username above first.';
    return;
  }
  btn.disabled = true;
  note.style.color = '#999';
  note.textContent = 'Checking…';
  await requestPasswordReset(username);
  /* Deliberately says "if". The server cannot distinguish outcomes here without revealing
   * whether that username has an account behind it — usernames are public on ratings and the
   * leaderboard, so that would be a real leak. Wording matches what the server actually knows. */
  note.style.color = '#4caf50';
  note.textContent = 'If that account has a confirmed email, a reset link is on its way.';
  btn.disabled = false;
});

document.getElementById('authSignUpBtn').addEventListener('run', async () => {
  const username = document.getElementById('authUsername').value;
  const password = document.getElementById('authPassword').value;
  const note = document.getElementById('authNote');
  const btn = document.getElementById('authSignUpBtn');
  btn.disabled = true;
  note.style.color = '#999';
  note.textContent = 'Creating your account...';
  const email = document.getElementById('authEmail').value;
  const result = await signUpAccount(username, password, email);
  if(result.ok){
    /* The account exists either way — the recovery email is sent after it is created and is
     * deliberately non-fatal. Saying "created" and nothing else would leave somebody quietly
     * unrecoverable behind a success message, so a failed send is named and points somewhere. */
    note.style.color = result.emailSent || result.emailSkipped ? '#4caf50' : '#f59e0b';
    note.textContent = result.emailSent
      ? "Account created — check your email to confirm it."
      : result.emailSkipped
        ? "Account created. Add a recovery email any time in Account settings."
        : "Account created, but " + (result.emailReason || "the confirmation email didn't send.")
          + " You can add it from Account settings.";
    updateAccountUI();
    loadAllRatings();
    // Close the panel so the map is usable immediately — but ONLY on a clean run. If the
    // confirmation mail failed there is something to read and act on, and closing over it would
    // leave the account quietly unrecoverable behind a success message.
    // Guarded: if the user opened Passport in the meantime, leave their panel alone.
    if(result.emailSent || result.emailSkipped) setTimeout(() => {
      document.getElementById('accountPanel')?.classList.remove('show');
      note.textContent = '';
    }, 1600);
  } else {
    note.style.color = '#e57373';
    note.textContent = result.reason;
  }
  btn.disabled = false;
});

document.getElementById('authGoogleBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('authGoogleBtn');
  const note = document.getElementById('authGoogleNote');
  btn.disabled = true;
  note.hidden = true;
  const result = await googleSignIn();
  btn.disabled = false;
  if(!result.ok){
    if(result.reason){ note.textContent = result.reason; note.hidden = false; }
    return;
  }
  _leaderboardLoaded = false;
  updateAccountUI();
  loadAllRatings();
  if(result.needsName){
    // Stay open on the username step; the account works meanwhile, just without a name.
    openAccountPanel('account');
    setTimeout(() => document.getElementById('pickNameInput')?.focus(), 300);
  } else {
    setTimeout(() => document.getElementById('accountPanel')?.classList.remove('show'), 600);
  }
});

document.getElementById('acctGoogleRow')?.addEventListener('click', async () => {
  const row = document.getElementById('acctGoogleRow');
  const note = document.getElementById('acctGoogleNote');
  if(row.disabled) return;
  row.disabled = true;
  note.style.color = '#999'; note.textContent = '';
  const r = await linkGoogleToAccount();
  row.disabled = false;
  if(r.ok){ note.style.color = '#4caf50'; note.textContent = 'Google added. Next time, Continue with Google logs you in here.'; }
  else if(r.reason){ note.style.color = '#e57373'; note.textContent = r.reason; }
  updateAccountUI();
});

document.getElementById('pickNameForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('pickNameBtn');
  const note = document.getElementById('pickNameNote');
  btn.disabled = true;
  note.style.color = '#999';
  note.textContent = 'Saving…';
  const result = await pickGoogleName(document.getElementById('pickNameInput').value);
  btn.disabled = false;
  if(!result.ok){
    note.style.color = '#e57373';
    note.textContent = result.reason;
    return;
  }
  note.textContent = '';
  updateAccountUI();
  renderAccountSheet();
});

document.getElementById('authLogInBtn').addEventListener('run', async () => {
  const username = document.getElementById('authUsername').value;
  const password = document.getElementById('authPassword').value;
  const note = document.getElementById('authNote');
  const btn = document.getElementById('authLogInBtn');
  btn.disabled = true;
  note.style.color = '#999';
  note.textContent = 'Logging in...';
  const result = await logInAccount(username, password);
  if(result.ok){
    note.style.color = '#4caf50';
    note.textContent = 'Logged in!';
    _leaderboardLoaded = false;   // re-fetch so the board reflects the logged-in user
    updateAccountUI();
    loadAllRatings();
    // Success needs no further reading — close the panel so the map is usable immediately.
    // Guarded: if the user opened Passport in the meantime, leave their panel alone.
    setTimeout(() => {
      document.getElementById('accountPanel')?.classList.remove('show');
      note.textContent = '';
    }, 900);
  } else {
    note.style.color = '#e57373';
    note.textContent = result.reason;
  }
  btn.disabled = false;
});

/* ---------- Account sheet ----------
 * Everything here reads from state the app already holds — the ratings loaded at sign-in, the
 * auth user object, one document for the recovery address. Opening the sheet costs a single
 * Firestore read, and only when signed in. */

/* renderAccountIdentity and renderAccountStats are gone with the elements they filled.
 *
 * The avatar/name/member-since block and the three-number stats strip both duplicated the front
 * of the card, which now carries the holder name, the issue date, the stamp count and the rating
 * count in larger type. acctInitials went with the avatar. Anything still wanting those numbers
 * reads them from checkAndUnlockAchievements, which is what fills the data page. */

/* Recovery address: value plus a state that is never colour alone — the chip's word says it too.
 * Three real states, and "not set" is the one that matters, because that account cannot be
 * recovered at all. */
async function renderAccountRecovery(){
  if(isGoogleUser()) return;       // rows hidden; nothing to recover
  const valEl = document.getElementById('acctEmailValue');
  const chipEl = document.getElementById('acctEmailChip');
  if(!valEl || !chipEl) return;
  const st = await recoveryStatus();
  chipEl.className = 'acct-chip';
  if(!st){
    valEl.textContent = "Couldn't load";
    chipEl.classList.add('none'); chipEl.textContent = 'Unknown';
  } else if(!st.email){
    valEl.textContent = 'Add one so you can reset your password';
    chipEl.classList.add('none'); chipEl.textContent = 'Not set';
  } else if(st.verified){
    valEl.textContent = st.pending ? st.email + '. Waiting for you to confirm ' + st.pending : st.email;
    chipEl.classList.add('ok'); chipEl.textContent = '✓ Confirmed';
  } else {
    valEl.textContent = st.email;
    chipEl.classList.add('wait'); chipEl.textContent = 'Check inbox';
  }
}

function renderAccountSheet(){
  if(!isLoggedIn()) return;
  /* checkAndUnlockAchievements computes the stats AND calls renderBathroomPassport, which is
   * what fills the data page on the front of the card. One call covers the whole front face. */
  checkAndUnlockAchievements();
  renderAccountRecovery();   // async; the chip shows its loading state meanwhile
}

/* The passport flip.
 *
 * What the back holds has changed: it used to be Email / Change password / Theme, which meant
 * real settings were hidden behind a gesture most people never perform. Those moved to the
 * settings sheet, and the reverse now carries the card's own record — rated, states, towns,
 * chains, streak, distance. Nothing on the back is a control, so the turn hides nothing anyone
 * needs to find.
 *
 * No height measuring any more. The old version wrote a pixel height onto the scene on every
 * open and every turn, which is why removing that code once made the card collapse to a sliver.
 * Both faces now share a CSS grid cell, so the scene is as tall as the taller face for free.
 *
 * The hidden face is still made INERT: backface-visibility hides it visually but leaves it in
 * the tab order and the accessibility tree, so a screen reader would read both sides. */
const flipScene = document.getElementById('flipScene');
const flipFront = document.getElementById('flipFront');
const flipBack  = document.getElementById('flipBack');

function flipShowingBack(){ return !!flipScene && flipScene.classList.contains('flipped'); }

function flipSync(){
  if(!flipScene || !flipFront || !flipBack) return;
  const back = flipShowingBack();
  const hidden = back ? flipFront : flipBack;
  const shown  = back ? flipBack : flipFront;
  hidden.setAttribute('inert', ''); hidden.setAttribute('aria-hidden', 'true');
  shown.removeAttribute('inert'); shown.removeAttribute('aria-hidden');
  const toBack = document.getElementById('flipToBack');
  if(toBack) toBack.setAttribute('aria-expanded', String(back));
  const title = document.getElementById('accountHeaderTitle');
  if(title && isLoggedIn()) title.textContent = back ? 'Your record' : 'Bathroom Passport';
}

function flipCardTo(back){
  if(!flipScene) return;
  flipScene.classList.toggle('flipped', back);
  flipSync();
}

function toggleFlip(){
  const next = !flipShowingBack();
  flipCardTo(next);
  // Focus follows the face, or it stays on a button that just turned away.
  const t = document.getElementById(next ? 'flipToFront' : 'flipToBack');
  if(t) t.focus({ preventScroll:true });
}

document.getElementById('flipToBack')?.addEventListener('click', e => { e.stopPropagation(); toggleFlip(); });
document.getElementById('flipToFront')?.addEventListener('click', e => { e.stopPropagation(); toggleFlip(); });
/* Tapping the card turns it too — the bar is the signpost, not the only way in. The back holds
 * no controls now, so there is nothing to exclude from this. */
document.getElementById('flipCard')?.addEventListener('click', () => toggleFlip());
flipSync();

/* Add or change the recovery address. A prompt rather than an inline form: this is a rare,
 * one-line action, and a field that sits in the sheet permanently would be visual weight spent
 * on something most people touch once. */
document.getElementById('acctEmailRow')?.addEventListener('click', async () => {
  const note = document.getElementById('acctEmailNote');
  const st = await recoveryStatus();
  const entered = window.prompt(
    st && st.email ? 'Change your recovery email:' : 'Email address for password resets:',
    (st && st.email) || ''
  );
  if(entered === null) return;                       // cancelled
  const email = entered.trim();
  if(!email) return;
  if(st && st.email === email.toLowerCase() && st.verified){
    note.style.color = 'var(--muted)';
    note.textContent = "That address is already confirmed.";
    return;
  }
  note.style.color = 'var(--muted)';
  note.textContent = 'Sending…';
  const res = await saveRecoveryEmail(email.toLowerCase());
  note.style.color = res.ok ? '#4ad07a' : '#f08a86';
  note.textContent = res.ok ? (st && st.verified ? 'Confirmation sent. Your old email keeps working until you tap the link in it.' : 'Confirmation sent — check your inbox.') : res.reason;
  if(res.ok) renderAccountRecovery();
});

/* Change password reuses the reset flow rather than asking for a new one in the sheet. The link
 * goes to the confirmed address, which means a stolen phone with an unlocked session still
 * cannot change the password — worth the extra step. */
document.getElementById('acctPasswordRow')?.addEventListener('click', async () => {
  const note = document.getElementById('acctPasswordNote');
  const st = await recoveryStatus();
  if(!st || !st.email || !st.verified){
    note.style.color = '#f0a93a';
    note.textContent = 'Confirm a recovery email first — that is where the link goes.';
    return;
  }
  note.style.color = 'var(--muted)';
  note.textContent = 'Sending…';
  await requestPasswordReset(displayNameFor() || '');
  note.style.color = '#4ad07a';
  note.textContent = 'Link sent to ' + st.email + '.';
});

/* The Light/Dark segmented pair is gone with the flip-back. There is now exactly ONE theme
 * control — the themeToggle switch, moved into the settings sheet — which removes the older
 * problem of two controls for one setting having to keep each other in step. */

document.getElementById('logOutBtn').addEventListener('click', async () => {
  await logOutAccount();
  _leaderboardLoaded = false;   // re-fetch; drops the "you" row
  updateAccountUI();
  loadAllRatings();
  document.getElementById('authNote').textContent = '';
  document.getElementById('authUsername').value = '';
  document.getElementById('authPassword').value = '';
});

// The rows work from the keyboard like the buttons they are.
document.getElementById('listViewItems').addEventListener('keydown', (e) => {
  if((e.key !== 'Enter' && e.key !== ' ') || !e.target.classList.contains('list-item')) return;
  e.preventDefault();
  _focusCardFrom = document.getElementById('listViewToggle');
  e.target.click();
});
document.getElementById('listViewItems').addEventListener('click', (e) => {
  const item = e.target.closest('.list-item');
  if(!item) return;
  e.preventDefault();
  const locId = item.dataset.locid;
  const marker = markers[locId];
  // Delay hiding the panel until after this click event fully finishes — hiding it
  // synchronously here can cause Android Chrome to "ghost click" through to whatever
  // sits underneath at the same screen coordinates (e.g. the Where am I? button).
  if(isDesktop()){ if(marker) zoomToMarker(marker); return; }
  setTimeout(() => {
    document.getElementById('listViewPanel').classList.remove('show');
    document.body.classList.remove('list-open');
    suppressNextLocateClick = true;
    setTimeout(() => { suppressNextLocateClick = false; }, 400);
    if(marker) zoomToMarker(marker);
  }, 50);
});

// Bathroom Now — choose the best nearby open option by routed distance (walking or driving, per mode)
function milesBetween(lat1,lng1,lat2,lng2){const toRad=d=>d*Math.PI/180,R=3958.8,dLat=toRad(lat2-lat1),dLng=toRad(lng2-lng1),a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)**2;return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));}
function fetchWithTimeout(url,ms=9000){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),ms);return fetch(url,{signal:controller.signal}).finally(()=>clearTimeout(timer));}
/* Mode-aware routing. On foot the CAR profile is wrong twice over: the minutes shown are drive
 * minutes, and the route itself obeys one-ways and highway ramps a walker can ignore while
 * missing the footpaths a walker would take — the ranking can genuinely pick the wrong
 * "closest".
 *
 * Two servers because the OSRM demo instance only hosts the car graph — putting /walking/ in
 * its URL still routes by car, silently. FOSSGIS runs true per-profile instances (the same ones
 * openstreetmap.org's own directions use), so foot mode goes there. Road mode stays on the
 * proven demo server rather than moving both, so a FOSSGIS outage cannot take down the common
 * case. The path's /driving/ segment on the foot instance is OSRM URL convention: the INSTANCE
 * fixes the profile and the segment is ignored. */
const ROAD_GAP_MAX_M = 800;
async function getRoutedOptions(user,candidates){
  const walking = travelMode === 'foot';
  const base = walking
    ? 'https://routing.openstreetmap.de/routed-foot'
    : 'https://router.project-osrm.org';
  const coords=[`${user.lng},${user.lat}`,...candidates.map(x=>`${x.lng},${x.lat}`)].join(';');
  const url=`${base}/table/v1/driving/${coords}?sources=0&annotations=distance,duration`;      // the answer carries how far each point is from its road (destinations)
  // No connection: skip the router straight away and fall back to straight-line distance.
  if(navigator.onLine === false) throw new Error('Offline');
  /* On a highway the two directions are separate roads a few metres apart, and the router starts from
   * whichever is nearer the fix. The heading settles it; without one it is left to the router. */
  const facing = !walking && Number.isFinite(user.heading) && looksOnHighway(user)
    ? `&bearings=${Math.round(user.heading) % 360},60${';'.repeat(candidates.length)}` : '';
  let response=await fetchWithTimeout(url+facing,6000);
  if(!response.ok && facing) response=await fetchWithTimeout(url,6000);   // no road there runs that way
  if(!response.ok) throw new Error('Routing unavailable');
  const data=await response.json();
  // The road the router put the person on — read by restAreaFirstOk to tell a highway from a local road.
  user.roadName = (data.sources && data.sources[0] && data.sources[0].name) || '';
  const metres = data.distances && data.distances[0], secs = data.durations && data.durations[0];
  if(!Array.isArray(metres)) throw new Error('Routing gave no distances');
  /* The router answers null for a place no road reaches (another island). null / 1609.344 is 0, so
   * those used to come back as "0.0 mi · 0 min" and rank first: Honolulu was sent to Maui. Only a
   * real number counts, and a list that comes back empty means nothing here can be reached. */
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : null;
  return candidates.map((loc,i)=>{
    const m = num(metres[i+1]), t = num(secs && secs[i+1]);
    if(m === null) return null;
    /* The router measures to the nearest road it knows, which for a trailhead or a beach can be a long way
     * short of the place. The rest is on foot, so it counts; past half a mile the road doesn't go there. */
    const gap = num(data.destinations && data.destinations[i+1] && data.destinations[i+1].distance) || 0;
    if(gap > ROAD_GAP_MAX_M) return null;
    return { loc, distanceMiles: (m + gap)/1609.344, durationMinutes: t === null ? null : (t + gap/1.3)/60 };
  }).filter(Boolean);
}

/* Rest areas are reached from the highway only, but their pins often sit right beside a local road,
 * and the router will happily snap one onto that road and call it a two-minute drive. So unless the
 * person looks like they are on the highway (moving at highway speed, or the router put them on an
 * interstate, thruway, turnpike, expressway or parkway), a rest area goes behind any other usable
 * bathroom within REST_AREA_DETOUR_MILES. If nothing else is that close, the rest area stays as the
 * answer, because a bathroom off the next exit still beats nothing. */
const REST_AREA_DETOUR_MILES = 10;
const HIGHWAY_ROAD_RE = /\b(I-?\s?\d+|Interstate|Thruway|Turnpike|Tpke|Expressway|Expwy|Freeway|Fwy|Parkway|Pkwy|Tollway|Motorway|Northway)\b/i;
function looksOnHighway(user){
  if(Number.isFinite(user.speed) && user.speed >= 18) return true; // about 40 mph
  if(user.road) return user.road.highway;                          // the router was asked (askRoad)
  return !!(user.roadName && HIGHWAY_ROAD_RE.test(user.roadName));
}
/* Which road is this? The distance call above only returns a road's NAME, and most interstates have
 * none, just a number ("I 80"), so about 98% of interstate miles did not look like a highway and a
 * driver on I-80 was sent to a store 9.5 mi off instead of the rest area 4 mi ahead. A route from the
 * same spot does say the number, and which way that side of the road runs. Asked only when the first
 * answer leaves room for doubt: no name, or a highway-ish one ("Plum Creek Parkway" is a street). */
const INTERSTATE_REF_RE = /(?:^|;)\s*I[- ]?(\d+[A-Z]?)\s*(?=;|$|Express|Toll)/;     // not "I 80 Business", a town street
const TOLL_REF_RE = /(?:^|;)\s*(NJTP|GSP)\s*(?:;|$)/;
const ROAD_SNAP_M = 25;       // further than this from the road, the fix is beside the highway, not on it
function roadInDoubt(user){
  if(travelMode === 'foot' || addressSearchOverridePos || navigator.onLine === false) return false;
  if(Number.isFinite(user.speed) && user.speed >= 18) return true;
  return typeof user.roadName === 'string' && (!user.roadName || HIGHWAY_ROAD_RE.test(user.roadName) || /\b(high?way|hwy|memorial)\b/i.test(user.roadName));
}
async function routeSteps(user, loc, ms){
  const facing = Number.isFinite(user.heading) ? `&bearings=${Math.round(user.heading) % 360},60;` : '';
  const r = await fetchWithTimeout(`https://router.project-osrm.org/route/v1/driving/${user.lng},${user.lat};${loc.lng},${loc.lat}?steps=true&overview=false${facing}`, ms);
  if(!r.ok) throw new Error('No route');
  const d = await r.json();
  return { steps: d.routes[0].legs[0].steps, snap: d.waypoints[0].distance };
}
async function askRoad(user, loc){
  try{
    const { steps, snap } = await routeSteps(user, loc, 3000), here = steps[0];
    const ref = String(here.ref || ''), name = String(here.name || '');
    const num = ref.match(INTERSTATE_REF_RE), toll = ref.match(TOLL_REF_RE);
    // A state or US route counts when the first thing on the way is an exit ramp: that is a freeway.
    const ramp = steps[1] && steps[1].maneuver && steps[1].maneuver.type === 'off ramp';
    const highway = snap <= ROAD_SNAP_M && !!(num || toll || ramp);
    return { highway, bearing: here.maneuver.bearing_after,
      label: !highway ? '' : num ? 'I-' + num[1] : toll ? { NJTP: 'the NJ Turnpike', GSP: 'the Garden State Parkway' }[toll[1]] : name || ref.split(';')[0].trim() };
  }catch(e){ return null; }
}
/* Which way is a moving car going, when the phone gave one fix and no heading: watch it for a moment.
 * At 65 mph it covers 40 m in under a second and a half. Null when it isn't moving. */
function watchHeading(user, ms){
  if(!user.fix || !navigator.geolocation) return Promise.resolve(null);
  return new Promise(resolve => {
    let id = null;
    const end = v => { clearTimeout(t); if(id !== null) navigator.geolocation.clearWatch(id); resolve(v); };
    const t = setTimeout(() => end(null), ms);
    id = navigator.geolocation.watchPosition(pos => {
      const c = pos.coords;
      if(Number.isFinite(c.heading) && c.speed > 3) return end({ heading: c.heading, speed: c.speed });
      const m = milesBetween(user.lat, user.lng, c.latitude, c.longitude) * 1609.344;
      if(m >= 40 && (c.accuracy || 0) <= 30 && (user.fix.accuracy || 0) <= 30)
        end({ heading: bearingTo(user, { lat: c.latitude, lng: c.longitude }), speed: m / Math.max(1, (pos.timestamp - user.fix.at) / 1000) });
    }, () => end(null), { enableHighAccuracy: true, maximumAge: 0, timeout: ms });
  });
}
function bearingTo(a, b){
  const r = x => x * Math.PI / 180, la1 = r(+a.lat), la2 = r(+b.lat), dl = r(b.lng - a.lng);
  return (Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl)) * 180 / Math.PI + 360) % 360;
}
const turnBetween = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
/* Ahead of a moving car: within a wide cone, because roads bend. Null without a heading. */
function isAhead(user, loc){ return Number.isFinite(user.heading) ? turnBetween(user.heading, bearingTo(user, loc)) <= 80 : null; }
/* The closest places as the crow flies are often in the town just passed. On a highway, also look at the
 * next few rest areas and stops up the road; the router then says which is really closest. */
const HWY_LOOK_MI = 45;
function placesAhead(user, sorted, have){
  if(!looksOnHighway(user) || !Number.isFinite(user.heading)) return [];
  const got = new Set(have.map(l => l.id)), rest = [], stops = [];
  for(const loc of sorted){                                     // nearest first
    if(rest.length >= 5 && stops.length >= 5) break;
    if(milesBetween(user.lat, user.lng, loc.lat, loc.lng) > HWY_LOOK_MI) break;
    if(got.has(loc.id) || !isAhead(user, loc)) continue;
    if(isRestArea(loc)){
      const b = restAreaBearing(loc);
      if(rest.length < 5 && !(b != null && turnBetween(user.heading, b) > 100)) rest.push(loc);
    } else if(stops.length < 5) stops.push(loc);
  }
  return [...rest, ...stops];
}
async function withoutBroken(list){
  if(!list.length) return list;
  try{
    const hard = await Promise.race([window.oooHardIds(list.map(l => l.id)), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), OOO_LOOKUP_MS))]);
    return list.filter(l => !hard.has(l.id));
  }catch(e){ return []; }        // can't vouch for them, and the closest ones are already in hand
}
/* No route to go by (a dead zone), but the car's direction is known. Going back to a place behind means
 * the next exit and a turn: about 8 miles more on average at 45 interstate spots measured by road. So
 * a place behind counts as that much further, rather than being ruled out: back 1 mile still beats 25
 * ahead. Applied within what `list` already prefers (open before unknown). */
const TURN_BACK_MI = 8;
function aheadFirst(user, list){
  if(!looksOnHighway(user) || !Number.isFinite(user.heading) || list.length < 2) return list;
  const cost = x => x.distanceMiles + (x.distanceMiles > 0.3 && turnBetween(user.heading, bearingTo(user, x.loc)) > 100 ? TURN_BACK_MI : 0);
  const state = x => isLocationOpenNow(x.loc) === true ? 0 : isLocationOpenNow(x.loc) === null ? 1 : 2, top = state(list[0]);
  return [...list].sort((a, b) => Math.max(0, state(a) - top) - Math.max(0, state(b) - top) || cost(a) - cost(b));
}
var _bnRoad = null;   // the highway the last answer was worked out for, read by bathroomNowCard
function roadNoteHtml(result){
  if(!_bnRoad) return '';
  const { user, label } = _bnRoad, on = label ? ' on ' + escapeHtml(label) : '';
  const t = isRestArea(result.loc) && isAhead(user, result.loc) ? `Rest area ahead of you${on}` : result.exit ? `Take exit ${escapeHtml(result.exit)}${on ? ' from ' + escapeHtml(label) : ''}` : '';
  return `<div class="now-road" id="now-road"${t ? '' : ' hidden'}>${t}</div>`;
}
/* The exit number for a stop off the highway, from the route itself. Filled in after the card is up. */
async function fillExit(result){
  if(!_bnRoad || isRestArea(result.loc) || result.exit !== undefined) return;
  const road = _bnRoad; result.exit = '';
  try{
    const { steps } = await routeSteps(road.user, result.loc, 4000);
    const off = steps.find(x => x.maneuver && x.maneuver.type === 'off ramp');
    if(off && off.exits) result.exit = String(off.exits).split(';')[0].trim();
  }catch(e){ return; }
  const el = document.getElementById('now-road');
  if(result.exit && el && _bnRoad === road && _bnRun && _bnRun.list[_bnRun.i] === result) el.outerHTML = roadNoteHtml(result);
}
/* Which way the person is travelling, in degrees (0 = north), or null. The phone's own heading
 * when it gives one while moving; otherwise the bearing from the last fix if that was recent and
 * far enough away to mean something (a one-shot fix usually carries no heading). */
function travelHeading(pos, prev){
  const c = pos.coords;
  if(Number.isFinite(c.heading) && Number.isFinite(c.speed) && c.speed > 3) return c.heading;
  if(prev && prev.ts && Date.now() - prev.ts < 3 * 60000){
    const moved = milesBetween(prev.lat, prev.lng, c.latitude, c.longitude) * 1609.344;
    if(moved >= 150) return bearingTo(prev, { lat: c.latitude, lng: c.longitude });
  }
  return null;
}
/* A rest area's direction from its name ("Cactus City Eastbound Rest Area", "I-84 WB"), or null
 * for one that serves both sides or doesn't say. About a fifth of rest areas say. */
const REST_DIR = { north:0, east:90, south:180, west:270, n:0, e:90, s:180, w:270 };
function restAreaBearing(loc){
  const m = String(loc.n || '').match(/\b(north|south|east|west)bound\b|\b([NSEW])\/?B\b/i);
  if(!m) return null;
  return REST_DIR[(m[1] || m[2]).toLowerCase()];
}
/* On the highway, a rest area for the other direction is across the median: reachable only by
 * the next exit and back. It goes behind everything else rather than off the list, because the
 * heading can be wrong (a ramp, a bend) and a name can be wrong too. */
function demoteWrongWayRestAreas(user, list){
  if(!Number.isFinite(user.heading) || !looksOnHighway(user)) return list;
  const wrong = x => {
    const loc = x.loc || x;
    if(!isRestArea(loc)) return false;
    const b = restAreaBearing(loc);
    if(b == null) return false;
    return turnBetween(user.heading, b) > 100;
  };
  const bad = list.filter(wrong);
  return bad.length ? [...list.filter(x => !wrong(x)), ...bad] : list;
}
/* Gas-only stations: the chain's own locator lists no convenience store there (meta.noStore,
 * set by a data pass with its source in meta.noStoreSrc). Flagged, never removed — a kiosk
 * may still let you in, and the locator can be wrong. */
/* Also ranked last: a pin that is not on the chain's own store list (meta.notOnChainList, set by
 * tools/atp-verify-chain.js) — usually an OpenStreetMap label for a store that closed or changed
 * brands. Kept and shown with a note, because the chain's list can lag too. */
function isNoStore(loc){ return !!(loc && loc.meta && (loc.meta.noStore || loc.meta.notOnChainList)); }
function noStoreNoteHtml(loc){
  if(!loc || !loc.meta) return '';
  if(loc.meta.noStore) return `<div class="no-store-note">${ico('help')} Gas only &mdash; no store listed here, so there may be no restroom</div>`;
  if(loc.meta.notOnChainList){
    const brand = (CHAIN_REGISTRY[loc.chain] && CHAIN_REGISTRY[loc.chain].name) || 'the chain';
    return `<div class="no-store-note">${ico('help')} Not on ${escapeHtml(brand)}&rsquo;s store list &mdash; it may have closed or changed names</div>`;
  }
  return '';
}
function demoteNoStore(list, distOf){
  if(!list.some(x => isNoStore(x.loc || x))) return list;
  const ok = list.filter(x => !isNoStore(x.loc || x));
  if(!ok.some(x => distOf(x) <= REST_AREA_DETOUR_MILES)) return list;
  return [...ok, ...list.filter(x => isNoStore(x.loc || x))];
}
/* Reached from the highway only: rest areas, and any restroom OpenStreetMap places inside a
 * highway service area or rest area (meta.hwyOnly, set by tools/mark-highway-restrooms.js) —
 * Thruway travel plazas and turnpike service plazas are mapped that way, as public restrooms
 * rather than as rest areas, and were being offered to people on the road beside them. */
function isRestArea(loc){
  return (loc.chain || (loc.meta && loc.meta.chain)) === 'restarea' || !!(loc.meta && loc.meta.hwyOnly);
}
function demoteRestAreasOffHighway(user, list, distOf){
  if(looksOnHighway(user) || !list.some(x => isRestArea(x.loc || x))) return list;
  const rest = [], other = [];
  list.forEach(x => (isRestArea(x.loc || x) ? rest : other).push(x));
  const nearOther = other.filter(x => distOf(x) <= REST_AREA_DETOUR_MILES);
  if(!nearOther.length) return list;
  return [...nearOther, ...rest, ...other.filter(x => distOf(x) > REST_AREA_DETOUR_MILES)];
}
// Compact "3 days ago" style relative time for the Bathroom Now card — shares
// relativeTimeFromNow with the pin popup so both surfaces always agree.
/* The answer card, top to bottom in the order someone in a hurry needs it: is it open, what and
 * where, how far, who may use it, then the buttons. Notes that change the answer (a searched place,
 * a filter, skipped places) sit above it. Lines with nothing to say are left out: an unrated place
 * used to read "–★ · 0 ratings". */
function nowStatusHtml(loc, open){
  const hours = todayHrsString(loc) ? formatHrsDisplay(loc) : null;
  const more = t => t ? ` <span class="now-more">· ${escapeHtml(t)}</span>` : '';
  if(open === false) return '🔴 <b>Closed now</b>' + more(hours);
  if(likelyOpenOnly(loc, open)) return `🟡 <b>${isRestArea(loc) ? 'Rest area' : 'Store'} likely open</b>`;
  if(open === true) return hours === 'Open 24 hours' ? '🟢 <b>Open 24 hours</b>' : '🟢 <b>Open now</b>' + more(hours);
  /* No verdict: hours we have but the phone's clock is too far away to judge, hours the source
   * wrote in words we can't read as times, or none at all. */
  if(hours) return '🕐 <b>' + escapeHtml(hours) + '</b>';
  const raw = String((loc.metroInfo && loc.metroInfo.hoursRaw) || '').trim();
  if(raw) return '⚪ <b>Hours unknown</b>' + more('listed as “' + (raw.length > 90 ? raw.slice(0, 88) + '…' : raw) + '”');
  return '⚪ <b>Hours unknown</b>' + more(usualHoursHint(loc));
}
// One line on who may use it: what was checked in person, else what is listed, else the doubt.
function nowAccessHtml(loc, open){
  const mi = loc.metroInfo;
  const line = (icon, t) => `<div class="now-access">${ico(icon)}<span>${t}</span></div>`;
  const fee = mi && mi.fee && mi.fee !== 'free' ? line('help', 'There may be a fee.') : '';
  const checked = verifiedAccessHtml(loc), entry = entryNoteText(loc);
  if(checked) return checked + fee;
  /* The moment the Can't wait card is for: a place that may turn you away. */
  const ask = entry && entryState(loc).state === 'customers'
    ? '<button type="button" class="now-ask" id="bathroom-now-ask" data-clarity-mask="true">Can&rsquo;t wait? Show staff a card</button>' : '';
  if(entry) return line('lock', entry) + ask + fee;
  if(!accessKnown(loc)) return line('help', "We can't confirm this one is open to the public.") + fee;
  if(restroomUnconfirmed(loc)) return line('help', "This store doesn't list a public restroom.") + fee;
  if(mi && accessState(loc) === 'public') return line('check', 'Listed as open to the public.') + fee;
  if(likelyOpenOnly(loc, open)) return line('help', 'Restroom access not checked.') + fee;
  return fee;
}
function nowPlaceHtml(loc){
  const chain = CHAIN_REGISTRY[loc.chain] || {};
  const badge = chain.name ? `<span class="now-chain-badge" style="background:${chain.color};color:${chain.textColor};">${escapeHtml(chain.name)}</span>` : '';
  /* A chain store's own name is its street, or just the brand again ("Dunkin' Dunkin'"), so its
   * address stands alone. A public restroom or rest area can have a real name, shown with it. */
  const same = String(loc.n || '').trim().toLowerCase() === String(chain.name || '').trim().toLowerCase();
  const named = !same && loc.n && (isPublicRestroomChain(loc.chain) || isRestArea(loc) || !loc.addr);
  const lines = [named ? loc.n : '', loc.addr || ''].filter(Boolean);
  return badge + lines.map((t, i) => `<span class="${i ? 'now-addr' : 'now-name'}">${escapeHtml(t)}</span>`).join('');
}
function bathroomNowCard(result,fallback=false){
  const loc = result.loc, agg=ratingsCache[loc.id]||emptyAgg(), open=isLocationOpenNow(loc);
  const run = _bnRun && _bnRun.list[_bnRun.i] === result ? _bnRun : null;
  const first = !run || run.i === 0;
  // Driving distance is trustworthy; the straight-line fallback is not (5 mi as-the-crow can be 40 by road),
  // so in fallback mode we label it plainly and drop the false precision instead of showing it like a road distance.
  const mi = result.distanceMiles, near = Number.isFinite(mi) && mi < 0.1 ? 'Under 0.1 mi' : Number.isFinite(mi) ? mi.toFixed(1) + ' mi' : '';
  const distance = !near ? 'Distance unavailable'
    : result.noRoad ? near + ' in a straight line. We found no road to it, so it may be on foot only, or across water'
    : fallback ? (mi < 0.1 ? near : '~' + near) + ' straight-line, not by road'
    : near + (Number.isFinite(result.durationMinutes) ? ` · ${Math.max(1, Math.round(result.durationMinutes))} min ${travelMode === 'foot' ? 'walk' : 'drive'}` : ` by ${travelMode === 'foot' ? 'foot' : 'road'}`);
  // "Last rated" shows only when the aggregate actually carries a timestamp — no field, no line (never fabricated).
  const ratedWhen = agg.bathroomCount>0 ? ratedAgo(agg.lastRatedAt || agg.lastUpdated) : '';
  const rating = agg.bathroomCount > 0 ? `<div class="now-rating">${avgStr(agg.bathroomSum,agg.bathroomCount)}★ · ${agg.bathroomCount} rating${agg.bathroomCount===1?'':'s'}${ratedWhen ? ` · rated ${ratedWhen}` : ''}</div>` : '';
  const outsideSelection=!activeChains.has(loc.chain || DEFAULT_CHAIN_KEY);
  const chainNote=outsideSelection?`<div class="nearest-alert">Nothing close by in your selected chains${_bnNeeds && _bnNeeds.state === 'yes' ? ' matches your filter' : ''}, so this ${escapeHtml((CHAIN_REGISTRY[loc.chain]||{}).name||'nearby')} location is shown instead.</div>`:'';
  // When Bathroom Now is running off a searched address rather than the device's real position,
  // say so right on the result — otherwise "closest" silently means "closest to that address",
  // which someone who forgot the search was still active would have no way to know.
  const searchOriginNote = addressSearchOverridePos
    ? `<div class="nearest-alert">📍 Searching near ${escapeHtml(addressSearchOverridePos.label)}</div>`
    : '';
  // Hidden spots that are closer than this answer (see runBathroomNowFor).
  let hiddenNote = '';
  if(first && _bnHiddenNearby && _bnHiddenNearby.list.length){
    const u = _bnHiddenNearby.user;
    const here = milesBetween(u.lat, u.lng, loc.lat, loc.lng);
    const closer = _bnHiddenNearby.list.filter(l => milesBetween(u.lat, u.lng, l.lat, l.lng) < here).length;
    if(closer) hiddenNote = `<div class="nearest-alert">${closer === 1 ? '1 spot you hid is' : closer + ' spots you hid are'} closer.</div>`;
  }
  const partial = first ? gapNoteHtml(_bnPartial, 'near here', '<button type="button" class="now-again" id="bathroom-now-again">Try again</button>') : '';
  /* An open place can go ahead of a closer one with unknown hours (openFirst), so the title says
   * "open" when that is what was looked for. */
  const title = !first ? `Option ${run.i + 1} of ${run.list.length}`
    : _bnPreferred ? 'Best bathroom nearby'
    : open === true && !likelyOpenOnly(loc, open) ? 'Closest open bathroom' : 'Closest bathroom';
  const last = run && run.i === run.list.length - 1;
  const next = run && run.list.length > 1 ? `<button type="button" class="btn btn-secondary" id="bathroom-now-next">${last ? 'Back to the first' : 'Next option'}</button>` : '';
  return `<div class="bathroom-now-card" tabindex="-1" role="group" aria-labelledby="bathroom-now-title">` +
    `<button type="button" class="bathroom-now-close" id="bathroom-now-close" aria-label="Close">✕</button>` +
    `<div class="now-title" id="bathroom-now-title">${title}</div>` +
    searchOriginNote + (first ? oooNoteHtml() : '') + needsNoteHtml(loc) + chainNote + hiddenNote + partial +
    `<div class="now-status">${nowStatusHtml(loc, open)}</div>` + oooOneNoteHtml(loc, !!next && !last) + holidayNoteHtml('now-access') +
    `<button type="button" class="now-place" id="bathroom-now-place" aria-label="Open details for ${escapeHtml(loc.n)}">${nowPlaceHtml(loc)}</button>` +
    `<div class="now-dist">${distance}</div>` + roadNoteHtml(result) +
    nowAccessHtml(loc, open) + noStoreNoteHtml(loc) + rating + (first ? preferredNoteHtml() + nightNoteHtml(loc, open) : '') +
    `<div class="now-actions"><button type="button" class="btn btn-primary" id="bathroom-now-directions">🧭 Get Directions</button>${next}<button type="button" class="btn btn-secondary" id="bathroom-now-view">Details</button></div></div>`;
}
/* ---------- Bathroom Now: never send someone to a restroom reported broken ----------
 *
 * Every place Bathroom Now could recommend is checked for a HARD out-of-order state: two people
 * reported it. One report does not skip a place; the card shows it instead (oooOneNoteHtml). This used to check only the 4 closest, and when all 4
 * were flagged it put those same 4 back, so the answer could be a bathroom people had just said
 * was broken.
 *
 * Closest first, in batches of 10, up to OOO_MAX_BATCHES. The
 * first batch with a working place wins. Returns { list, status, skipped }:
 *   status 'ok'          list = the unflagged places of the first batch that has any
 *   status 'unchecked'   the lookup failed or timed out; list = the batch it could not check,
 *                        shown with a note saying it wasn't checked (fails open: an answer beats none)
 *   status 'all_flagged' every place checked was flagged; list = the next places past them,
 *                        unchecked, or empty when there are none
 * skipped = how many flagged places were passed over, for the card's note. */
const OOO_BATCH = 10, OOO_MAX_BATCHES = 3, OOO_LOOKUP_MS = 2500;
async function oooHardIds(ids){
  const l = await oooSummary();
  const hard = new Set();
  for(const id of ids){
    oooCache[id] = oooTimes(l, id);      // kept for the note on the answer card
    if(oooStatus(oooCache[id]).phase === 'hard') hard.add(id);
  }
  return hard;
}
async function pickWorkingCandidates(sorted){
  let skipped = 0;
  for(let b = 0; b < OOO_MAX_BATCHES; b++){
    const batch = sorted.slice(b * OOO_BATCH, (b + 1) * OOO_BATCH);
    if(!batch.length) break;
    let hard;
    try{
      hard = await Promise.race([
        window.oooHardIds(batch.map(l => l.id)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), OOO_LOOKUP_MS)),
      ]);
    }catch(e){
      console.error('out-of-order check failed', e);
      return { list: batch, status: 'unchecked', skipped };
    }
    const kept = batch.filter(l => !hard.has(l.id));
    skipped += batch.length - kept.length;
    if(kept.length) return { list: kept, status: 'ok', skipped };
  }
  const next = sorted.slice(OOO_MAX_BATCHES * OOO_BATCH, (OOO_MAX_BATCHES + 1) * OOO_BATCH);
  return { list: next, status: 'all_flagged', skipped };
}
var _bnOoo = null;   // { status, skipped } from the last Bathroom Now run, read by bathroomNowCard
function oooNoteHtml(){
  if(!_bnOoo) return '';
  if(_bnOoo.status === 'unchecked')
    return `<div class="nearest-alert">Couldn't check for out-of-order reports just now.</div>`;
  if(_bnOoo.status === 'all_flagged')
    return `<div class="nearest-alert">${ico('warning')} The ${_bnOoo.skipped} closest places are all reported out of order. This is the next closest, not checked.</div>`;
  if(_bnOoo.skipped)
    return `<div class="nearest-alert">${ico('warning')} Skipped ${_bnOoo.skipped === 1 ? '1 closer place' : _bnOoo.skipped + ' closer places'} reported out of order.</div>`;
  return '';
}
/* The same warning at the top of the place card, by the hours: the rating section that carries the
 * buttons is below the fold. Reports load after the card opens, so loadOoo fills this in. */
function oooTopInner(loc){
  const st = oooStatus(oooCache[loc.id]);
  return st.phase === 'none' ? '' : `${ico('warning')} <span>${st.phase === 'hard' ? st.reportCount + ' people' : 'Someone'} reported this out of order ${relativeTimeFromNow(st.since)}.</span>`;
}
function oooTopHtml(loc){ return `<div class="hours-line ooo-top" data-ooo-top="${escapeHtml(loc.id)}" role="status">${oooTopInner(loc)}</div>`; }
function refreshOooTop(loc){ document.querySelectorAll('.ooo-top').forEach(el => { if(el.dataset.oooTop === loc.id) el.innerHTML = oooTopInner(loc); }); }
/* One person says it's broken: still an answer, but say so before anyone drives there. */
function oooOneNoteHtml(loc, hasNext){
  const st = oooStatus(oooCache[loc.id]);
  if(st.phase !== 'soft') return '';
  return `<div class="now-access now-ooo">${ico('warning')} <span>Someone reported this out of order ${relativeTimeFromNow(st.since)}.${hasNext ? ' Not sure? Tap Next option.' : ''}</span></div>`;
}
function needsNoteHtml(loc){
  if(!_bnNeeds) return '';
  const { keys, user, reach, nearest } = _bnNeeds, what = mustHaveLabels(keys);
  if(passesMustHaves(loc)){
    const d = milesBetween(user.lat, user.lng, loc.lat, loc.lng);
    const closer = seedLocations.filter(l => Math.abs(l.lat - user.lat) < 1 && milesBetween(user.lat, user.lng, l.lat, l.lng) < d
      && isLocationOpenNow(l) !== false && !isConfirmedNoRestroom(l) && !isHiddenSpot(l) && activeChains.has(l.chain || DEFAULT_CHAIN_KEY)
      && !passesMustHaves(l) && keys.every(k => mustHaveState(l, k) !== 'no')).length;
    return `<div class="now-needs">\u2713 Matches your filter: ${what}` +
      (closer ? `<small>${closer === 1 ? "1 closer place isn't" : closer + " closer places aren't"} confirmed for this.</small>` : '') + `</div>`;
  }
  const no = keys.some(k => mustHaveState(loc, k) === 'no');
  const limited = keys.includes('wheelchair') && isAccessLimited(loc) ? ' It is listed with limited step-free access.' : '';
  return `<div class="nearest-alert"><span>Not confirmed: ${what}. No place we know of within ${reach} miles is. ` +
    (no ? `This is the closest bathroom, but it's listed as not having that.` : `This is the closest bathroom nobody has ruled out, so check before you count on it.`) + limited +
    (nearest <= MAX_NOW_MILES ? ` The closest confirmed one is about ${Math.round(nearest)} miles away.` : '') + `</span></div>`;
}
let userMarker=null;
const whereAmIBtn=document.getElementById('whereAmIBtn');
const locateBtn=document.getElementById('locateBtn'),nearestInfo=document.getElementById('nearestInfo');
/* The button's resting label, in one place. It is reset after every outcome — success, denial,
 * timeout, error — and each of those reset it to its own hardcoded string, so changing the markup
 * silently lasted until the first tap. */
const LOCATE_LABEL = 'Find me the closest bathroom';
/* Sticky address-search override for Bathroom Now. Set when an address search succeeds, cleared
 * when a fresh GPS fix comes in from Where Am I? (a real position always wins over a typed one).
 * Deliberately NOT the same slot as lastKnownPos/currentListPosition — those feed the List,
 * distance-based rating flows, and the admin Card Drop tool, and all of those must keep meaning
 * "where the device actually is". Only Bathroom Now reads this override.
 *
 * The button's own label stays fixed rather than growing to fit the searched address — an
 * address can run much longer than "Find me the closest bathroom", and this button sits with
 * little headroom below nearestInfo, so wrapping to two lines risked the two overlapping on a
 * narrow phone. bathroomNowCard() below surfaces the searched address instead, inside a card
 * that already has room to grow without crowding anything. */
let addressSearchOverridePos = null;

function setUserLocationMarker(lat, lng){
  if(userMarker) map.removeLayer(userMarker);
  userMarker=L.marker([lat,lng],{
    icon:L.divIcon({
      className:'',
      html:'<div class="user-location-dot"><span></span></div>',
      iconSize:[26,26],
      iconAnchor:[13,13]
    }),
    zIndexOffset:1000, keyboard:false, interactive:false
  }).addTo(map);
  return userMarker;
}

/* No location is not a dead end: each of these comes with "Search city or ZIP instead". */
const LOC_BLOCKED = "Your location is blocked for this site. Search a city or ZIP, or allow location in your browser's settings and tap again.";
const LOC_FAILED = "We couldn't get your location. Tap again, or search a city or ZIP.";
const LOC_UNSUPPORTED = "Your browser can't share your location. Search a city or ZIP to find the closest bathroom.";
whereAmIBtn.addEventListener('click',()=>{
  if(!navigator.geolocation){
    showNowNothing(LOC_UNSUPPORTED,'where_no_location');
    return;
  }
  const original=whereAmIBtn.innerHTML;
  whereAmIBtn.disabled=true;
  whereAmIBtn.innerHTML='<span class="location-spinner" aria-hidden="true"></span><span>Locating…</span>';
  navigator.geolocation.getCurrentPosition(pos=>{
    const lat=pos.coords.latitude, lng=pos.coords.longitude;
    lastKnownPos={lat,lng,ts:Date.now()};
    rememberStoreRegion(lat,lng);
    if(isLoggedIn()) noteFixForStops(lat,lng,pos.coords.accuracy);
    currentListPosition=lastKnownPos;
    setUserLocationMarker(lat,lng);
    map.setView([lat,lng],16,{animate:true});
    // A real GPS fix always wins over a typed address — this is the "no, really, where I am"
    // button, so any sticky address-search override for Bathroom Now clears here.
    addressSearchOverridePos=null;
    whereAmIBtn.disabled=false;
    whereAmIBtn.innerHTML=original;
  },err=>{
    whereAmIBtn.disabled=false;
    whereAmIBtn.innerHTML=original;
    showNowNothing(err.code===1?LOC_BLOCKED:LOC_FAILED,err.code===1?'where_denied':'where_no_location');
  },{enableHighAccuracy:true,timeout:10000,maximumAge:30000});
});

/* Address search — recenters the map on a typed place, the same "look here" move whereAmIBtn
 * does for GPS, but for anywhere the user isn't standing. Geocoded through OSM's Nominatim
 * (no API key, matches the OSM tile layer and OSM-based routing already in use). Submit-only:
 * one request per search rather than one per keystroke, so this stays well inside Nominatim's
 * usage policy even on a busy day.
 *
 * addressSearchMarker is kept separate from userMarker (the blue GPS dot) — they mean different
 * things and must never look alike or share state, so searching an address never disturbs a
 * live "you are here" marker and vice versa. */
let addressSearchMarker=null;
let addressSearchAbort=null;
const addressSearchToggle=document.getElementById('addressSearchToggle');
const addressSearchForm=document.getElementById('addressSearchForm');
const addressSearchInput=document.getElementById('addressSearchInput');
const addressSearchClear=document.getElementById('addressSearchClear');
const addressSearchSubmit=document.getElementById('addressSearchSubmit');
const addressSearchStatus=document.getElementById('addressSearchStatus');
const ADDRESS_SEARCH_ICON='<svg class="ico" aria-hidden="true"><use href="#i-search"></use></svg>';

function setAddressSearchStatus(msg, isError){
  if(!msg){ addressSearchStatus.hidden=true; addressSearchStatus.textContent=''; addressSearchStatus.classList.remove('err'); return; }
  addressSearchStatus.hidden=false;
  addressSearchStatus.textContent=msg;
  addressSearchStatus.classList.toggle('err', !!isError);
}

/* Icon toggles into the search field and back — the same button both opens and closes it, so
 * the header never carries more than one control for this. Closing (by tap, Escape, or after a
 * successful search) clears the field itself; it's a fresh search next time it opens, not a
 * reopened one. */
/* Two jobs share the search box: find a place (the original) or plan a trip to it. The switch
 * under the box picks one; it starts on "Find a place" each time the search opens, unless it
 * was opened on purpose for a trip (Change destination). */
var _searchMode = 'place';
function setSearchMode(mode){
  _searchMode = mode === 'trip' ? 'trip' : 'place';
  document.querySelectorAll('#searchModes [data-smode]').forEach(b => {
    const on = b.dataset.smode === _searchMode; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
  });
  const ph = _searchMode === 'trip' ? 'Where to? City or address' : (isLoggedIn() ? 'Search an address or city' : 'Search a city or ZIP');
  addressSearchInput.placeholder = ph; addressSearchInput.setAttribute('aria-label', ph);
  addressSearchSubmit.setAttribute('aria-label', _searchMode === 'trip' ? 'Plan trip' : 'Search');
  setAddressSearchStatus(null);
}
document.getElementById('searchModes')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-smode]');
  if(!b) return;
  if(b.dataset.smode === 'trip' && !isLoggedIn()) return;   // trip planning stays signed-in
  setSearchMode(b.dataset.smode);
  addressSearchInput.focus();
});
/* Search a city or ZIP without GPS or an account. Signed out the magnifier is hidden (search is
 * a signed-in feature), so this opens the same box on purpose from the location prompt or the
 * empty Closest list. Guests get "Find a place" only — no trip switch, trip planning stays
 * sign-in. The ✕ shows while it is open so the box can be closed. */
/* thenFind: the search was opened because the big button couldn't answer, so finding the place
 * answers it — no second tap. Cleared when the search closes, so a later search only moves the map. */
var _searchThenFind = false;
function openGuestSearch(from, thenFind){
  if(!isLoggedIn()) document.body.classList.add('guest-search');
  track('guest_search_open', { from: from || 'other' });
  setAddressSearchOpen(true);
  _searchThenFind = !!thenFind;
}
function setAddressSearchOpen(open, keepMode){
  _searchThenFind = false;
  if(open && !keepMode) setSearchMode('place');
  if(!open) document.body.classList.remove('guest-search');
  if(open) setChainKeyOpen(false);
  addressSearchForm.classList.toggle('open', open);
  addressSearchToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  addressSearchToggle.setAttribute('aria-label', open ? 'Close address search' : 'Search an address');
  addressSearchToggle.innerHTML = open ? '&#10005;' : ADDRESS_SEARCH_ICON;
  if(open){
    requestAnimationFrame(()=>addressSearchInput.focus());
  }else{
    if(addressSearchAbort) addressSearchAbort.abort();
    addressSearchInput.blur();   // CSS alone hiding a focused field doesn't reliably drop the iOS keyboard
    addressSearchInput.value='';
    addressSearchClear.hidden=true;
    setAddressSearchStatus(null);
  }
}

addressSearchToggle.addEventListener('click',()=>{
  // Signed out: the city/ZIP search.
  if(!isLoggedIn() && !addressSearchForm.classList.contains('open')){ openGuestSearch('header'); return; }
  setAddressSearchOpen(!addressSearchForm.classList.contains('open'));
});

addressSearchInput.addEventListener('keydown',(e)=>{
  if(e.key==='Escape') setAddressSearchOpen(false);
});

addressSearchInput.addEventListener('input',()=>{
  addressSearchClear.hidden = addressSearchInput.value.length===0;
});

addressSearchClear.addEventListener('click',()=>{
  addressSearchInput.value='';
  addressSearchClear.hidden=true;
  setAddressSearchStatus(null);
  addressSearchInput.focus();
});

addressSearchForm.addEventListener('submit', async (e)=>{
  e.preventDefault();
  const query=addressSearchInput.value.trim();
  if(!query){ addressSearchInput.focus(); return; }

  /* Plan a trip: route from here to there, then straight back to the map with the route drawn
   * and the trip bar showing. The search stays open (with the reason) only if something failed. */
  if(_searchMode === 'trip' && !isLoggedIn()){ setSearchMode('place'); }
  if(_searchMode === 'trip'){
    addressSearchSubmit.disabled = true;
    addressSearchInput.blur();
    const ok = await planTrip(query, (msg, err) => setAddressSearchStatus(msg, err));
    addressSearchSubmit.disabled = false;
    if(!ok) return;
    setAddressSearchOpen(false);
    closeListPanel();
    try{ map.closePopup(); map.fitBounds(_trip.line.getBounds(), { padding:[40, 40], maxZoom: 13 }); }catch(_){}
    return;
  }

  track('address_search',{outcome:'submit'});

  // A second search fired before the first returns (fast typer + fast tap) should replace it,
  // not race it — otherwise a slower first response can land after a faster second one and
  // silently snap the map back to the wrong place.
  if(addressSearchAbort) addressSearchAbort.abort();
  addressSearchAbort = (typeof AbortController!=='undefined') ? new AbortController() : null;

  addressSearchSubmit.disabled=true;
  setAddressSearchStatus('Searching…', false);

  try{
    // US only: a bare "12306" or "Albany" should not land in another country.
    const url='https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&addressdetails=0&q='+encodeURIComponent(query);
    const res = await fetch(url, addressSearchAbort ? {signal:addressSearchAbort.signal} : {});
    if(!res.ok) throw new Error('bad_status');
    const results = await res.json();
    if(!Array.isArray(results) || results.length===0){
      setAddressSearchStatus("No results found for that address.", true);
      track('address_search',{outcome:'not_found'});
      return;
    }
    const lat=parseFloat(results[0].lat), lng=parseFloat(results[0].lon);
    if(!isFinite(lat) || !isFinite(lng)){
      setAddressSearchStatus("No results found for that address.", true);
      track('address_search',{outcome:'not_found'});
      return;
    }
    if(addressSearchMarker) map.removeLayer(addressSearchMarker);
    addressSearchMarker=L.marker([lat,lng],{
      icon:L.divIcon({
        className:'',
        html:'<div class="address-search-pin"><svg class="ico ico-fill" aria-hidden="true"><use href="#i-pin"></use></svg></div>',
        iconSize:[26,26],
        iconAnchor:[13,26]
      }),
      zIndexOffset:900
    }).addTo(map);
    // A city or ZIP gets a wider view than a street address, so the pins around it show.
    const wide = /^(city|town|village|hamlet|postcode|county|state|municipality|suburb|borough|administrative)$/.test(results[0].addresstype || results[0].type || '') || /^\d{5}(-\d{4})?$/.test(query);
    map.setView([lat,lng], wide ? 13 : 16, {animate:true});
    // Bathroom Now searches from here instead of the device's GPS, until a real GPS fix
    // (Where Am I?) or another address search replaces it. The resolved place name reads better
    // in the result card than the raw query ("123 Main St" instead of whatever the person typed).
    const shortLabel = ((results[0].display_name || query).split(',')[0] || query).trim() || query;
    addressSearchOverridePos = {lat, lng, label: shortLabel};
    // The Closest list follows the searched place, as the button does, until Where Am I?
    currentListPosition = searchedListPosition();
    track('address_search',{outcome:'found', guest: !isLoggedIn()});
    const findNow = _searchThenFind;
    // Close the search back down to the icon — the point of collapsing it was to get the map
    // clear again once someone's done with it, and "done" here means it found something.
    setAddressSearchOpen(false);
    if(findNow) locateBtn.click();   // answers from the searched place (addressSearchOverridePos)
  }catch(err){
    if(err && err.name==='AbortError') return;   // superseded by a newer search — not a failure
    setAddressSearchStatus("Couldn't reach the search service. Check your connection and try again.", true);
    track('address_search',{outcome:'error'});
  }finally{
    addressSearchSubmit.disabled=false;
  }
});

let suppressNextLocateClick=false;
function showBathroomNowResult(result,fallback=false){
  try{ if(!localStorage.getItem('brUsedNow')){ localStorage.setItem('brUsedNow', '1'); setTimeout(syncCommunityBanner, 4000); } }catch(e){}
  nearestInfo.style.display='block'; nearestInfo.innerHTML=bathroomNowCard(result,fallback);
  const card = nearestInfo.firstElementChild;
  /* The big button is hidden while the card shows, so focus moves to the card (a screen reader then
   * reads its title) and back to the button when it closes. */
  if([document.body, null, locateBtn].includes(document.activeElement)) card.focus({ preventScroll: true });
  document.getElementById('bathroom-now-close').onclick=()=>{ nearestInfo.style.display='none'; syncNowOpen(); locateBtn.focus({ preventScroll: true }); };
  document.getElementById('bathroom-now-ask')?.addEventListener('click', openCantWait);
  { const l = result.loc, o = isLocationOpenNow(l), mi = result.distanceMiles;
    say(`${(CHAIN_REGISTRY[l.chain] || {}).name || 'Bathroom'}${l.addr ? ', ' + l.addr : l.n ? ', ' + l.n : ''}. ${Number.isFinite(mi) ? (mi < 0.1 ? 'Less than a tenth of a mile' : mi.toFixed(1) + ' miles') + '. ' : ''}${o === true ? openWord(l, true) : o === false ? 'Closed now' : 'Hours unknown'}.`); }
  const again = document.getElementById('bathroom-now-again');
  if(again) again.onclick = () => locateBtn.click();
  const next = document.getElementById('bathroom-now-next');
  if(next) next.onclick = () => {
    _bnRun.i = (_bnRun.i + 1) % _bnRun.list.length;
    track('now_next', { option: _bnRun.i + 1 });
    showBathroomNowResult(_bnRun.list[_bnRun.i], _bnRun.fallback);
    (document.getElementById('bathroom-now-next') || nearestInfo.firstElementChild).focus({ preventScroll: true });
  };
  const openNowDetails=()=>{
    nearestInfo.style.display='none';                 // dismiss the overlay first, or the pin's popup opens hidden behind it
    const m=markers[result.loc.id];
    if(m) zoomToMarker(m);
    else map.setView([result.loc.lat,result.loc.lng],16,{animate:false});  // marker not built yet — center the map anyway
  };
  document.getElementById('bathroom-now-view').onclick=openNowDetails;
  if(!fallback) fillExit(result);
  /* The place's name and chain badge open details too. A Clarity recording (Dec 17) showed a
   * visitor tapping "Dunkin'" on this card several times with nothing happening before finding
   * the Details button. */
  document.getElementById('bathroom-now-place').onclick=()=>{ track('now_place_tap'); openNowDetails(); };
  document.getElementById('bathroom-now-directions').onclick=()=>{openNav(resolveNavApp(),result.loc.lat,result.loc.lng,result.loc.id);};
  // Center the map on the result, but DON'T auto-open its pin popup — the Bathroom Now card is the
  // primary readout (it carries the "nothing selected nearby" callout). Opening the popup on top
  // duplicated the info and buried the card. "View pin" still opens the full popup on demand.
  map.setView([result.loc.lat, result.loc.lng], 16, { animate: false });
  // Centered in the part of the map the card leaves free, or a short phone shows no pin at all.
  map.panBy([0, Math.round(nearestInfo.offsetHeight / 2)], { animate: false });
}
/* While the answer card shows, the big button steps aside (body.now-open, shell.css). Watched here
 * rather than set at each of the dozen places that open, close or replace what is in the box. */
function syncNowOpen(){
  document.body.classList.toggle('now-open', nearestInfo.style.display === 'block' && !!nearestInfo.querySelector('.bathroom-now-card'));
}
new MutationObserver(syncNowOpen).observe(nearestInfo, { attributes: true, attributeFilter: ['style'], childList: true });
/* What sits above the button (messages, the community banner) follows its real height: the label
 * wraps to two lines on a narrow phone or with large text, and used to cover them. */
try{
  new ResizeObserver(() => { const h = locateBtn.offsetHeight; if(h) document.documentElement.style.setProperty('--locate-h', h + 'px'); }).observe(locateBtn);
}catch(e){}
locateBtn.addEventListener('click',()=>{
  if(suppressNextLocateClick)return;

  // A sticky address search takes over Bathroom Now entirely — no GPS prompt needed, since the
  // whole point is finding the closest bathroom to somewhere other than the device's real
  // location. Cleared by a fresh Where Am I? fix or a new address search (see their handlers).
  if(addressSearchOverridePos){
    track('bathroom_now',{outcome:'tap',source:'address_override'});
    locateBtn.disabled=true;locateBtn.textContent='Finding the closest…';nearestInfo.style.display='none';
    runBathroomNowFor({lat:addressSearchOverridePos.lat,lng:addressSearchOverridePos.lng});
    return;
  }

  /* On a computer, location is often off by miles, so without a fresh fix the big button asks for
   * a city or ZIP. Where Am I? still uses the computer's location for anyone who wants that. */
  if(isComputer() && !(lastKnownPos && (Date.now()-lastKnownPos.ts) < 5*60*1000)){
    track('bathroom_now',{outcome:'desktop_search'});
    openGuestSearch('desktop_find', true);
    return;
  }
  if(!navigator.geolocation){showNowNothing(LOC_UNSUPPORTED,'now_no_location');track('bathroom_now',{outcome:'unsupported'});return;}
  /* The primary action of the whole app, tracked by OUTCOME rather than as one undifferentiated
   * tap. A tap that ends in a denied permission prompt, one that finds nothing in range, and one
   * that routes someone to a bathroom are three completely different events for the person, and
   * counting them together hides the only two that represent a broken experience. */
  track('bathroom_now',{outcome:'tap'});
  locateBtn.disabled=true;locateBtn.textContent='Finding the closest…';nearestInfo.style.display='none';
  navigator.geolocation.getCurrentPosition(async pos=>{
    const prevFix = lastKnownPos;
    const user={lat:pos.coords.latitude,lng:pos.coords.longitude};lastKnownPos={...user,ts:Date.now()};currentListPosition=lastKnownPos;
    user.heading = travelHeading(pos, prevFix);
    user.fix = { at: pos.timestamp || Date.now(), accuracy: pos.coords.accuracy };   // this device, just now: see watchHeading
    // Speed (m/s, often null on a one-shot fix) is one of the two signs that someone is on the highway.
    if(Number.isFinite(pos.coords.speed)) user.speed = pos.coords.speed;
    rememberStoreRegion(user.lat,user.lng);
    if(isLoggedIn()) noteFixForStops(user.lat,user.lng,pos.coords.accuracy);
    setUserLocationMarker(user.lat,user.lng);
    await runBathroomNowFor(user);
  },err=>{locateBtn.disabled=false;locateBtn.textContent=LOCATE_LABEL;showNowNothing(err.code===1?LOC_BLOCKED:LOC_FAILED,err.code===1?'now_denied':'now_no_location');
    /* Permission denial is the single biggest thing standing between a visitor and the app
     * working at all, and nothing in the funnel showed it before. If this is a large share of
     * taps, the fix is a priming step explaining why location is needed BEFORE the browser
     * prompt — you only get one prompt per visitor, and a reflexive Deny is permanent. */
    track('bathroom_now',{outcome:err.code===1?'permission_denied':'location_failed'});},{enableHighAccuracy:true,timeout:10000});
});

/* Get a head start for someone who already allows location: load the regions around them while the
 * page settles, so the first tap has nothing left to wait for. The map opens on Albany, so
 * without this a returning visitor anywhere else downloads their area only after tapping. Never
 * causes a permission prompt; the position is used here and not kept. */
async function warmNearbyRegions(){
  if(_arrivedForOnePlace || !navigator.geolocation || connectionIsConstrained()) return;
  try{
    const st = navigator.permissions && navigator.permissions.query && await navigator.permissions.query({ name: 'geolocation' });
    if(!st || st.state !== 'granted') return;
  }catch(e){ return; }
  navigator.geolocation.getCurrentPosition(
    pos => { rememberStoreRegion(pos.coords.latitude, pos.coords.longitude); ensureRegionsNear(pos.coords.latitude, pos.coords.longitude, 25); },
    () => {}, { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60 * 1000 });
}
setTimeout(warmNearbyRegions, 1500);

/* The actual "find the closest open bathroom" search, given a position — GPS or a searched
 * address, either way. Extracted so both callers (real geolocation and the address override
 * above) share one implementation instead of two copies drifting apart. */
var _bnHiddenNearby = null;   // set by runBathroomNowFor, read by bathroomNowCard
/* The ranked answers of the last run, so "Next option" can step through them without asking the
 * router again. { list: [{loc, distanceMiles, durationMinutes}], i, fallback } */
var _bnRun = null;
var _bnNeeds = null;          // the filters that were on, and whether the answer matches them
var _bnPartial = null;        // what hadn't arrived nearby when it answered (regionGaps)
/* ---------- Bathroom Now at night ---------- */
let _bnNightPick = false;
function nightNoteHtml(loc, open){
  if(!_bnNightPick) return '';
  const bits = [];
  if(open === true && !likelyOpenOnly(loc, open)) bits.push('open now');
  if(ratingsCache[loc.id] && ratingsCache[loc.id].safeCount >= 2 && !feltUnsafe(loc)) bits.push('rated as feeling safe');
  return `<div class="now-night">🌙 Night pick${bits.length ? ': ' + bits.join(', ') : ''} — places rated unsafe or with unknown hours are moved down.</div>`;
}
// The hour where the search is, which for a searched city isn't the phone's.
function hourAt(at){ return Math.floor(BRH.clock(at ? BRH.zoneAt(at.lat, at.lng) : '', Date.now()).hm / 100); }
function isNightNow(at){ const h = hourAt(at); return h >= 22 || h < 5; }
// Felt unsafe: an average under 3 on "Did you feel safe?" from at least two people.
function feltUnsafe(loc){
  const a = ratingsCache[loc.id];
  return !!(a && a.safeCount >= 2 && (a.safeSum / a.safeCount) < 3);
}
async function loadNightSafety(locs){
  const todo = locs.filter(l => !ratingsCache[l.id]);
  if(!todo.length) return;
  await Promise.race([
    Promise.all(todo.map(l => fetchCommunityDoc(l.id).then(d => {
      if(d && Object.keys(d).length) ratingsCache[l.id] = { ...emptyAgg(), ...d };
    }).catch(() => {}))),
    new Promise(r => setTimeout(r, 2500)),
  ]);
}
function nightCompare(a, b){
  // Effective distance: unknown hours count double, felt-unsafe counts triple, closed is last.
  const eff = x => {
    const open = isLocationOpenNow(x.loc);
    if(open === false) return Infinity;
    return x.distanceMiles * (open === null ? 2 : 1) * (feltUnsafe(x.loc) ? 3 : 1);
  };
  return eff(a) - eff(b);
}

/* Daytime order: a place known to be open goes ahead of a closer one with unknown hours, but only
 * for a detour that makes sense: up to twice as far plus half a mile, and never more than 5 miles
 * extra. So an open store a mile off does not displace a place right beside you, while on a rural
 * road an open store at 4 miles still beats a question mark at 2. Before 8 AM and after 8 PM the
 * half mile becomes 2: most places without hours are park and town restrooms, which are often
 * locked then. (10 PM to 5 AM has its own order, nightCompare.) Closed places are last. Used for road distances and for the straight-line fallback, so both give the
 * same kind of answer. Returns a new list. */
const OPEN_DETOUR_BASE_MI = 0.5, OPEN_DETOUR_EARLY_LATE_MI = 2, OPEN_DETOUR_MAX_MI = 5;
function openFirst(options){
  const by = (a, b) => a.distanceMiles - b.distanceMiles;
  const state = x => isLocationOpenNow(x.loc);
  const unknown = options.filter(x => state(x) === null).sort(by);
  const u = unknown.length ? unknown[0].distanceMiles : Infinity;
  const h = hourAt(options[0] && options[0].loc);
  const base = h >= 8 && h < 20 ? OPEN_DETOUR_BASE_MI : OPEN_DETOUR_EARLY_LATE_MI;
  const limit = u + Math.min(u + base, OPEN_DETOUR_MAX_MI);
  const lead = options.filter(x => state(x) === true && x.distanceMiles <= limit).sort(by);
  const rest = options.filter(x => !lead.includes(x) && state(x) !== false).sort(by);
  return [...lead, ...rest, ...options.filter(x => state(x) === false).sort(by)];
}

/* Nothing further than this is "the closest bathroom". Past it, say so and offer a search. */
const MAX_NOW_MILES = 100;
/* When no road or path reaches any of them, only a place someone could walk to is still worth showing,
 * and the card says there is no road (result.noRoad). It used to be five miles, shown like any other
 * answer: across a bay that is no answer at all. */
const NO_ROUTE_NEAR_MI = 1;
// A plain sentence where the answer card goes, with a way to look somewhere else.
function showNowNothing(text, from){
  say(text);
  nearestInfo.style.display = 'block';
  nearestInfo.innerHTML = `<div>${escapeHtml(text)}</div><button type="button" class="btn btn-secondary" id="nowSearchInstead" style="margin-top:10px;">Search city or ZIP instead</button>`;
  document.getElementById('nowSearchInstead').onclick = () => { nearestInfo.style.display = 'none'; openGuestSearch(from || 'now_empty', true); };
}

/* Prefer a place whose restroom access has been checked over a closer one nobody has checked,
 * when the detour is small: up to 0.3 mi further, or 2 min by road when both have a drive time.
 * Only an open-or-unknown place can win this way, never a closed one, and only against an
 * unchecked first pick. Works on [{loc, distanceMiles, durationMinutes}], keeps the rest in order. */
const VERIFIED_DETOUR_MI = 0.3, VERIFIED_DETOUR_MIN = 2;
let _bnPreferred = null;   // { over: loc } when a checked place was moved ahead, for the card's note
function preferVerifiedAccess(options){
  _bnPreferred = null;
  if(!options || options.length < 2) return options;
  const top = options[0];
  if(verifiedAccess(top.loc)) return options;
  const small = (x) => {
    if(Number.isFinite(x.durationMinutes) && Number.isFinite(top.durationMinutes))
      return x.durationMinutes - top.durationMinutes <= VERIFIED_DETOUR_MIN;
    return x.distanceMiles - top.distanceMiles <= VERIFIED_DETOUR_MI;
  };
  const i = options.findIndex((x, k) => k > 0 && verifiedAccess(x.loc) && isLocationOpenNow(x.loc) !== false && small(x));
  if(i < 0) return options;
  _bnPreferred = { over: top.loc };
  const out = options.slice();
  const [win] = out.splice(i, 1);
  out.unshift(win);
  return out;
}
function preferredNoteHtml(){
  if(!_bnPreferred) return '';
  return `<div class="now-preferred">Picked over ${escapeHtml(_bnPreferred.over.n || 'a closer place')}, which is a little closer but hasn't had its restroom checked.</div>`;
}
async function runBathroomNowFor(user){
  say('Finding the closest bathroom');
  /* The nearest open bathroom may be a public restroom, a Dunkin' or a Starbucks whose region
   * hasn't downloaded yet. Wait for the regions around this person (cached after the first time),
   * capped so a slow connection gets a slightly less complete answer rather than a button that
   * hangs. When that happens the card says so. */
  await ensureRegionsNear(user.lat, user.lng, 25, 4000);
  _bnPartial = regionGaps(user, 25);
  const storesMissing = !!_bnPartial;
  // Prefer the selected chains, but don't strand someone far from their nearest pick —
  // if nothing selected is within reasonable reach, widen to every chain (still open-only)
  // so the closest real option wins instead. On foot the leash is much shorter: widening to
  // an unselected chain 20 miles away is a rescue by car and an insult on foot — past a
  // mile and a half, showing a farther option from the chains they DID pick is the honest
  // answer, and the card's access notes do the rest.
  const CHAIN_FALLBACK_MILES = travelMode === 'foot' ? 1.5 : 20;
  // Bathroom Now ignores travel mode on purpose: it's the emergency button, so the closest
  // usable bathroom wins even if it's a city/metro spot (e.g. a Dunkin) while in road mode.
  const usable = (loc) => isLocationOpenNow(loc) !== false && !isConfirmedNoRestroom(loc);
  /* Hidden spots are skipped, but not silently: if one the person hid is closer than the answer,
   * the card says so. In an emergency "the closest one is the place you hated" is still worth
   * knowing — they can decide. Kept to the open, usable ones within a few miles. */
  _bnHiddenNearby = hiddenSpots.size
    ? { user, list: seedLocations.filter(loc => isHiddenSpot(loc) && usable(loc)
          && milesBetween(user.lat, user.lng, loc.lat, loc.lng) < 5) }
    : null;
  const notClosed = (loc) => usable(loc) && !isHiddenSpot(loc) && !(hideInaccessible && isConfirmedNotAccessible(loc));
  const inSelection = (loc) => activeChains.has(loc.chain || DEFAULT_CHAIN_KEY);
  const nearestMiles = (list) => list.reduce((min,loc) => {
    const d = milesBetween(user.lat, user.lng, loc.lat, loc.lng);
    return d < min ? d : min;
  }, Infinity);
  // Relax one constraint at a time, and only when nothing acceptable is within reach.
  // Access-unknown spots come before abandoning the user's chain selection, because an
  // untagged public toilet nearby beats a chain they didn't pick 30 miles away.
  const pool = (want) => {
    let list = seedLocations.filter(loc => inSelection(loc) && notClosed(loc) && goodRecommendation(loc) && want(loc));
    if(nearestMiles(list) > CHAIN_FALLBACK_MILES) list = seedLocations.filter(loc => inSelection(loc) && notClosed(loc) && want(loc));
    if(nearestMiles(list) > CHAIN_FALLBACK_MILES) list = seedLocations.filter(loc => notClosed(loc) && goodRecommendation(loc) && want(loc));
    if(nearestMiles(list) > CHAIN_FALLBACK_MILES) list = seedLocations.filter(loc => notClosed(loc) && want(loc));
    return list;
  };
  /* The Filter row counts here too (until v2.90.4 the button ignored it while the map said "Only:
   * Wheelchair"). A place that matches wins over any chain choice. If none is within reach, offer the
   * closest one nobody has ruled out, and say it isn't confirmed; a place known not to match is
   * offered only when there is nothing else at all. */
  const needs = activeMustHaves();
  _bnNeeds = null;
  let eligible;
  if(!needs.length) eligible = pool(() => true);
  else{
    eligible = pool(passesMustHaves);
    const miles = nearestMiles(eligible);
    _bnNeeds = { keys: needs, user, state: 'yes', reach: CHAIN_FALLBACK_MILES, nearest: miles };
    if(miles > CHAIN_FALLBACK_MILES){
      const maybe = pool(loc => needs.every(k => mustHaveState(loc, k) !== 'no'));
      const near = nearestMiles(maybe);
      if(near <= CHAIN_FALLBACK_MILES || (miles > MAX_NOW_MILES && near <= MAX_NOW_MILES)){ eligible = maybe; _bnNeeds.state = 'unknown'; }
      else if(miles > MAX_NOW_MILES){ eligible = pool(() => true); _bnNeeds.state = 'no'; }
    }
  }
  const sortedEligible=eligible.map(loc=>({loc,d:milesBetween(user.lat,user.lng,loc.lat,loc.lng)})).filter(x=>x.d<=MAX_NOW_MILES).sort((a,b)=>a.d-b.d).map(x=>x.loc);
  let candidates=sortedEligible.slice(0,OOO_BATCH);
  _bnOoo = null; _bnPreferred = null;
  if(!candidates.length){
    locateBtn.disabled=false;locateBtn.textContent=LOCATE_LABEL;
    showNowNothing(storesMissing ? (isOffline() ? "You're offline, and the places around here aren't saved on this phone. Try again when you have a signal."
        : "The places near you didn't load. Check your signal and tap the button again.")
      : `No open bathrooms on our map within ${MAX_NOW_MILES} miles of here.`);
    // A coverage hole, and the one outcome the person can do nothing about. If this climbs,
    // it names the places that need data before anything else does.
    track('bathroom_now',{outcome: storesMissing ? 'not_loaded' : 'none_found'});
    return;
  }
  // Don't route someone to a bathroom that's reported out of order (see pickWorkingCandidates).
  const picked = await pickWorkingCandidates(sortedEligible);
  candidates = picked.list;
  _bnOoo = { status: picked.status, skipped: picked.skipped };
  if(!candidates.length){
    locateBtn.disabled=false;locateBtn.textContent=LOCATE_LABEL;
    nearestInfo.style.display='block';
    nearestInfo.textContent = picked.status === 'all_flagged'
      ? 'Every open bathroom nearby is reported out of order right now.'
      : 'No open bathrooms found nearby right now.';
    // A coverage hole, and the one outcome the person can do nothing about. If this climbs,
    // it names the places that need data before anything else does.
    track('bathroom_now',{outcome: picked.status === 'all_flagged' ? 'all_out_of_order' : 'none_found'});
    return;
  }
  /* Night mode (10 PM–5 AM on the phone's clock): read the safety ratings of the closest few
   * before choosing (one read each, 2.5 seconds at most), so a place people rated as feeling
   * unsafe drops behind one nearby that is not. Known-open already outranks hours-unknown at any
   * hour; at night the gap matters more, so a known-open place wins unless the unknown one is
   * less than half the distance. */
  const night = isNightNow(user);
  _bnNightPick = false;
  if(night){
    await loadNightSafety(candidates.slice(0, 5));
    // The straight-line fallback below takes candidates[0]; order them the night way too.
    candidates = candidates.map(loc => ({ loc, distanceMiles: milesBetween(user.lat, user.lng, loc.lat, loc.lng) }))
      .sort(nightCompare).map(x => x.loc);
    _bnNightPick = true;
  }
  try{
    const rank = (list) => preferVerifiedAccess(demoteNoStore(demoteWrongWayRestAreas(user,
      demoteRestAreasOffHighway(user, night ? [...list].sort(nightCompare) : openFirst(list), x => x.distanceMiles)), x => x.distanceMiles));
    /* Only the routing call may fail quietly. The ranking used to sit inside the same try and
     * emptied its own list ("options.length = 0" on the array it was about to copy from), so most
     * answers threw away a good route and fell back to straight-line without anyone noticing. */
    let options = null;
    _bnRoad = null;
    // Known to be moving at highway speed: look up the road ahead from the start.
    candidates = [...candidates, ...await withoutBroken(placesAhead(user, sortedEligible, candidates))];
    try{
      const early = roadInDoubt(user) ? askRoad(user, candidates[0]) : null;
      options = await getRoutedOptions(user, candidates);
      const road = await (early || (roadInDoubt(user) ? askRoad(user, candidates[0]) : null));
      if(road) user.road = road;
      if(road && road.highway){
        const facing = user.heading;
        if(!Number.isFinite(user.heading)){
          const m = await watchHeading(user, 2500);
          if(m){ user.heading = m.heading; user.speed = m.speed; }
          else user.heading = road.bearing;          // not moving, or can't tell: the side of the road they are on
        }
        const more = await withoutBroken(placesAhead(user, sortedEligible, candidates));
        // Ask again only if there is something new to ask: more places, or the car is on the other side.
        if(more.length || (!Number.isFinite(facing) && turnBetween(user.heading, road.bearing) > 90)){
          const all = [...candidates, ...more];
          try{ options = await getRoutedOptions(user, all); candidates = all; }catch(e){ /* keep the first answer */ }
        }
      }
      if(looksOnHighway(user)) _bnRoad = { user, label: road ? road.label : '' };
    }
    catch(e){ console.warn('Bathroom Now: no route, using straight-line distance', e && e.message); }
    /* The router answered, and no road reaches the ten closest: across a river, on the next island. Ask
     * about the next ones out before giving up. */
    for(let from = OOO_BATCH; options && !options.length && from < sortedEligible.length && from < OOO_BATCH + 50; from += 25){
      try{
        const more = await withoutBroken(sortedEligible.slice(from, from + 25).filter(l => !candidates.includes(l)));
        if(more.length) options = await getRoutedOptions(user, more);
      }catch(e){ break; }
    }
    const routed = !!(options && options.length);
    const noRoad = !!options && !routed;
    if(!routed){
      options = candidates.map(loc => ({ loc, distanceMiles: milesBetween(user.lat, user.lng, loc.lat, loc.lng), durationMinutes: null }))
        .filter(x => !noRoad || x.distanceMiles <= NO_ROUTE_NEAR_MI);
      if(!options.length){
        showNowNothing(travelMode === 'foot' ? "Our map has no open bathroom you can walk to from here." : "Our map has no open bathroom you can reach by road from here.");
        track('bathroom_now',{outcome:'none_found',no_route:true});
        return;
      }
    }
    const ranked = routed ? rank(options) : aheadFirst(user, rank(options)), best = ranked[0];
    if(noRoad) ranked.forEach(x => { x.noRoad = true; });
    _bnRun = { list: [best, ...ranked.slice(1).filter(x => isLocationOpenNow(x.loc) !== false)], i: 0, fallback: !routed };
    showBathroomNowResult(best, !routed);
    // routed:false is still a result, but straight-line: the routing service failed or was offline.
    /* The chain, not the store: its street plus the miles to it would tell analytics where they are. */
    track('bathroom_now',{outcome:'found',chain:best.loc.chain||DEFAULT_CHAIN_KEY,miles:Math.round(best.distanceMiles*10)/10,routed,access_checked:!!verifiedAccess(best.loc),no_road:noRoad,on_highway:!!_bnRoad,pilot:isPilotStop(best.loc),preferred:!!_bnPreferred});
    noteBathroomFound(); if(!addressSearchOverridePos) noteVisitCheck(best.loc.id);
  }finally{locateBtn.disabled=false;locateBtn.textContent=LOCATE_LABEL;}
}

// Missing-location reporting — logs straight to Firestore (visible in FlushPanel), no email needed
const missingBtn = document.getElementById('missingBtn');
const missingPanel = document.getElementById('missingPanel');
const missingInput = document.getElementById('missingInput');
const missingSubmit = document.getElementById('missingSubmit');
const missingNote = document.getElementById('missingNote');
const missingUseLocationBtn = document.getElementById('missingUseLocationBtn');
// The panel had no dismiss of its own — only the button that opened it, which is one control
// doing two jobs and reads as stuck.
document.getElementById('missingClose')?.addEventListener('click', () => {
  document.getElementById('missingPanel')?.classList.remove('show');
});
let capturedMissingCoords = null;

missingBtn.addEventListener('click', () => {
  missingPanel.classList.toggle('show');
  if(missingPanel.classList.contains('show')) missingInput.focus();
});

missingUseLocationBtn.addEventListener('click', () => {
  if(!navigator.geolocation){
    missingNote.style.color = '#c62828';
    missingNote.textContent = "Your browser doesn't support location.";
    return;
  }
  missingUseLocationBtn.disabled = true;
  missingUseLocationBtn.innerHTML = `${ico('locate')} Getting your location…`;
  navigator.geolocation.getCurrentPosition((pos) => {
    capturedMissingCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    missingUseLocationBtn.innerHTML = `${ico('check')} Location attached`;
    missingInput.placeholder = 'Optional — add a note (e.g. "behind the gas pumps")';
    missingUseLocationBtn.disabled = false;
  }, () => {
    missingUseLocationBtn.innerHTML = `${ico('locate')} Use my current location`;
    missingUseLocationBtn.disabled = false;
    missingNote.style.color = '#c62828';
    missingNote.textContent = 'Could not get your location — check permissions.';
  }, { enableHighAccuracy: true, timeout: 10000 });
});

async function submitMissingLocation(){
  const description = missingInput.value.trim();
  if(!description && !capturedMissingCoords){
    missingNote.style.color = '#c62828';
    missingNote.textContent = 'Type an address, or use your current location.';
    return;
  }
  missingSubmit.disabled = true;
  missingSubmit.innerHTML = 'Sending…';
  const finalDescription = description || '(no description — location only)';
  const ok = await logMissingLocation(finalDescription, capturedMissingCoords);
  missingNote.style.color = ok ? '#2f6b3c' : '#c62828';
  missingNote.textContent = ok ? 'Thanks — sent!' : 'Something went wrong, try again.';
  if(ok){
    /* Counted only on a confirmed write, never on the attempt — the footer's IMPROVE number is a
     * record of what you actually contributed, and a failed submit that still incremented it
     * would quietly inflate every total from then on. */
    /* Keyed by the new document's id, which is what the server-side count returns too, so a
     * submission made while signed in is one contribution rather than two. Entries written
     * before this change are keyed by description text and cannot be matched to a document;
     * they are left in place rather than cleared, so the worst case is an old submission
     * counting twice instead of an old submission disappearing. */
    markLocationAdded(ok);
    missingInput.value = '';
    missingInput.placeholder = 'Address or cross streets';
    capturedMissingCoords = null;
    missingUseLocationBtn.innerHTML = `${ico('locate')} Use my current location`;
    setTimeout(() => {
      missingPanel.classList.remove('show');
      missingNote.textContent = '';
    }, 1500);
  }
  missingSubmit.disabled = false;
  missingSubmit.innerHTML = `${ico('send')} Send it in`;
}

missingSubmit.addEventListener('click', submitMissingLocation);
missingInput.addEventListener('keydown', (e) => {
  if(e.key === 'Enter') submitMissingLocation();
});

// "Add to Home Screen" suggestion — one-tap install where the browser allows it,
// platform instructions where it doesn't (iOS has no install API).
/* WHEN it appears is the whole game. It used to slide up 1.5 s into every first visit — before
 * the person had found anything — and a single tap on ✕ hid it forever. Asking for a home-screen
 * spot before the app has earned one gets a reflexive no, and that no was permanent.
 *
 * Now it waits for a moment the app just proved itself:
 *   - back in the app after opening directions (they went; it worked)
 *   - on load, from the second visit on (they came back on their own)
 * ✕ snoozes it for INSTALL_SNOOZE_DAYS; after INSTALL_MAX_DISMISSALS it never shows again.
 * Never more than once per visit. Each step is tracked (install_prompt) so the funnel shows
 * whether the moment converts. */
/* How long since the last visit, in buckets that survive as a GA4 dimension (gap). */
function returnGap(last, now){
  if(!last) return 'unknown';
  const d = (now - last) / 864e5;
  return d < 1 ? 'same day' : d < 2 ? '1 day' : d < 8 ? '2-7 days' : d < 31 ? '8-30 days' : '31+ days';
}
var maybeShowInstall = function(){};
(function(){
  const isStandalone = window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
  const INSTALL_SNOOZE_DAYS = 14;
  const INSTALL_MAX_DISMISSALS = 3;
  const get = (k) => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const set = (k, v) => { try{ localStorage.setItem(k, v); }catch(e){} };

  // Old builds stored a permanent dismissal; honour it as one dismissal, not a lifetime ban.
  if(get('hideInstallBanner') === '1' && !get('br_install_dismissals')){
    set('br_install_dismissals', '1');
    set('br_install_snooze_until', String(Date.now() + INSTALL_SNOOZE_DAYS * 864e5));
  }
  const installed = () => get('br_install_done') === '1';
  const blocked = () => isStandalone || installed()
    || Number(get('br_install_dismissals') || 0) >= INSTALL_MAX_DISMISSALS
    || Date.now() < Number(get('br_install_snooze_until') || 0);

  // Count visits once per browser session, for the "came back on their own" trigger.
  /* The same count runs on the guide pages (generate-static-pages.js, guideScript), sharing these
   * keys, so someone who lands from Google and later opens the app is one person, not two. A
   * return also sends return_visit with how long they were away: Google Analytics loses Safari
   * visitors' IDs after 7 days, so its "new users" overstates how many never come back. All of
   * this stays on the phone; nothing identifies the person. */
  let visits = Number(get('br_visits') || 0);
  try{
    if(!sessionStorage.getItem('br_visit_counted')){
      sessionStorage.setItem('br_visit_counted', '1');
      visits += 1;
      set('br_visits', String(visits));
      const now = Date.now(), last = Number(get('br_last_seen') || 0);
      if(!get('br_first_seen')) set('br_first_seen', String(now));
      set('br_last_seen', String(now));
      if(visits >= 2) track('return_visit', { gap: returnGap(last, now), visit_n: visits >= 10 ? '10+' : String(visits), where: 'app', installed: isStandalone ? 'yes' : 'no' });
    }
  }catch(e){}

  // Capture the browser's install offer — Chrome fires beforeinstallprompt exactly once, early,
  // and only over HTTPS with a valid manifest+SW. Holding it lets our Install button open the
  // native dialog on tap.
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();                       // keep Chrome's mini-infobar from double-prompting
    deferredInstall = e;
    const btn = document.getElementById('installNow');
    const msgEl = document.getElementById('installMsg');
    if(btn){
      btn.hidden = false;
      if(msgEl) msgEl.innerHTML = 'Keep <b>Bathroom Report</b> one tap away — install it, no app store.';
    }
  });
  window.addEventListener('appinstalled', () => {
    set('br_install_done', '1');
    document.getElementById('installBanner')?.classList.remove('show');
    track('install_prompt', { action: 'installed' });
  });

  if(isStandalone) return;

  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS
  const isAndroid = /Android/.test(ua);
  const msgEl = document.getElementById('installMsg');
  if(msgEl){
    if(isIOS){
      msgEl.innerHTML = 'Keep this one tap away: tap the Share icon (⬆️ box with arrow) in Safari, then <b>"Add to Home Screen."</b>';
    } else if(isAndroid){
      msgEl.innerHTML = 'Keep this one tap away: tap the ⋮ menu in Chrome, then <b>"Add to Home screen"</b> or <b>"Install app."</b>';
    } else {
      msgEl.innerHTML = 'On your phone, choose <b>"Add to Home Screen"</b> or <b>"Install"</b> in the browser menu for one-tap access next time.';
    }
  }

  let shownThisVisit = false;
  let currentReason = '';
  maybeShowInstall = function(reason, tries){
    if(shownThisVisit || blocked()) return;
    /* Never on top of something the person is dealing with — the first-visit location card, the
     * list sheet (it sits where the banner does), the visit/rate/support prompts. Wait and try
     * again a few times; if they're still busy, the next good moment will come. */
    if(document.querySelector('#onboardingOverlay.show, .overlay.show, #visitCheck.show, #supportAsk.show, #rateLater.show, #rateSignin.show')
       || document.getElementById('listViewPanel')?.classList.contains('show')){
      if((tries || 0) < 3) setTimeout(() => maybeShowInstall(reason, (tries || 0) + 1), 6000);
      return;
    }
    shownThisVisit = true;
    currentReason = reason;
    document.getElementById('installBanner')?.classList.add('show');
    track('install_prompt', { action: 'shown', reason });
  };

  // Came back on their own: offer it once the map has settled.
  if(visits >= 2) setTimeout(() => maybeShowInstall('return_visit'), 4000);

  // Back from the maps app after directions.
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState !== 'visible') return;
    const at = Number(window.__navOpenedAt || 0);
    if(at && Date.now() - at < 3 * 3600e3){
      window.__navOpenedAt = 0;
      setTimeout(() => maybeShowInstall('after_directions'), 1200);
    }
  });

  document.getElementById('installNow')?.addEventListener('click', async () => {
    if(!deferredInstall) return;
    deferredInstall.prompt();                 // the native install dialog
    const choice = await deferredInstall.userChoice;
    deferredInstall = null;                   // the event is single-use
    document.getElementById('installBanner').classList.remove('show');
    track('install_prompt', { action: choice && choice.outcome === 'accepted' ? 'accepted' : 'native_dismissed', reason: currentReason });
    if(choice && choice.outcome === 'accepted') set('br_install_done', '1');
  });

  document.getElementById('installClose')?.addEventListener('click', () => {
    document.getElementById('installBanner').classList.remove('show');
    const n = Number(get('br_install_dismissals') || 0) + 1;
    set('br_install_dismissals', String(n));
    set('br_install_snooze_until', String(Date.now() + INSTALL_SNOOZE_DAYS * 864e5));
    track('install_prompt', { action: 'dismissed', reason: currentReason, times: n });
  });
})();


/* ============================================================
 * DESKTOP LAYOUT and "Get it on your phone"
 * One media query decides it; body.desktop carries it to the CSS (shell.css: DESKTOP LAYOUT).
 * ============================================================ */
/* A wide screen gets the desktop layout; that says nothing about whether it knows where it is. A tablet on
 * its side is as wide as a laptop and has the GPS a laptop lacks, so what the app does about location goes
 * by the device, not the shape of the window. */
function isTablet(){
  const ua = navigator.userAgent || '';
  return /Android|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    || (navigator.maxTouchPoints > 0 && !!window.matchMedia && !matchMedia('(any-hover:hover)').matches);
}
function isComputer(){ return isDesktop() && !isTablet(); }
function isDesktop(){
  try{ return window.matchMedia('(min-width:1024px) and (min-height:560px)').matches; }catch(e){ return false; }
}
let _desktopOn = null, _deskListTimer = 0;
function refreshDesktopList(){
  if(!isDesktop() || _listTab !== 'near') return;
  if(currentListPosition && currentListPosition.mapCenter) currentListPosition = null;
  buildListView();
}
function applyDesktopLayout(){
  const on = isDesktop();
  if(on === _desktopOn) return;
  _desktopOn = on;
  document.body.classList.toggle('desktop', on);
  const panel = document.getElementById('listViewPanel');
  document.body.classList.remove('list-open');
  if(on){ panel.classList.add('show'); if(_listTab === 'trip') _listTab = 'near'; refreshDesktopList(); }
  else panel.classList.remove('show');
  setTimeout(() => map.invalidateSize(), 0);
}
try{ window.matchMedia('(min-width:1024px) and (min-height:560px)').addEventListener('change', applyDesktopLayout); }catch(e){}
map.on('moveend', () => {
  if(!isDesktop()) return;
  clearTimeout(_deskListTimer);
  _deskListTimer = setTimeout(refreshDesktopList, 350);
});

function openPhoneCard(mode){
  const card = document.getElementById('phoneCard');
  if(!card) return;
  card.classList.toggle('phone-only', mode !== 'welcome');
  card.classList.add('show');
  card.dataset.mode = mode;
  track('phone_card_open', { via: mode });
  requestAnimationFrame(() => document.getElementById(mode === 'welcome' ? 'phoneSearch' : 'phoneClose')?.focus());
}
function closePhoneCard(){
  const card = document.getElementById('phoneCard');
  if(!card || !card.classList.contains('show')) return;
  card.classList.remove('show');
  if(card.dataset.mode === 'welcome') try{ localStorage.setItem('deskWelcomeSeen', '1'); }catch(e){}
}
document.getElementById('getPhoneBtn')?.addEventListener('click', () => openPhoneCard('header'));
document.getElementById('phoneClose')?.addEventListener('click', closePhoneCard);
document.getElementById('phoneMap')?.addEventListener('click', closePhoneCard);
document.getElementById('phoneSearch')?.addEventListener('click', () => { closePhoneCard(); openGuestSearch('desktop_welcome'); });
document.getElementById('phoneCard')?.addEventListener('click', (e) => { if(e.target.id === 'phoneCard') closePhoneCard(); });
document.addEventListener('keydown', (e) => { if(e.key === 'Escape') closePhoneCard(); });
applyDesktopLayout();

/* A tap on "Find me the closest bathroom" before this file had arrived used to do nothing. index.html
 * remembers it; now that the button works, carry it out. */
setTimeout(() => {
  const early = window.__earlyTap;
  if(!early) return;
  early.off();
  if(early.tapped){ locateBtn.textContent = LOCATE_LABEL; locateBtn.click(); }
}, 0);
