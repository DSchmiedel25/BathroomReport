/* Tiles live apart from the app cache and are NOT versioned with it. Bumping CACHE_NAME on a
 * nightly bake would otherwise discard every tile the person had accumulated — the one thing
 * here that is expensive to reacquire and never goes stale.
 *
 * The cap is a rough guard, not a budget: roughly 3,000 tiles is a few hundred MB at most and
 * covers a lot of driving, and browsers evict the whole origin long before that becomes a
 * problem. Without any cap a cross-country trip would grow it without limit. */
const TILE_CACHE = 'bathroomreport-tiles-v1';
const TILE_MAX = 3000;
let _trimQueued = false;
function trimTiles(){
  /* Debounced: a single pan fires dozens of tile requests and counting keys on every one would
   * be more expensive than the caching it guards. */
  if(_trimQueued) return;
  _trimQueued = true;
  setTimeout(() => {
    _trimQueued = false;
    caches.open(TILE_CACHE).then(cache => cache.keys().then(keys => {
      if(keys.length <= TILE_MAX) return;
      /* Oldest first — cache.keys() returns insertion order, so the front of the list is the
       * least recently ADDED. Not true LRU, but a tile you cached a thousand tiles ago is a
       * fair thing to drop and this costs one pass. */
      return Promise.all(keys.slice(0, keys.length - TILE_MAX).map(k => cache.delete(k)));
    })).catch(() => {});
  }, 5000);
}

/* The places themselves (region files). Their own cache, not tied to the app version: they used to live
 * in the app cache, which is thrown away on every update, and the app updates most nights. Someone who
 * drove into a dead zone the next morning opened an empty map. Now an update leaves them alone, and a
 * region once downloaded stays until a newer copy replaces it.
 *   newer than FRESH    used as is
 *   newer than RECENT   used at once, and a newer copy is fetched for next time
 *   older               the network is asked first; the saved copy is used if it doesn't answer in 4 s
 *   KEEP_DAYS unused    dropped
 * '/__at/<path>' beside each one says when it was fetched. */
const DATA_CACHE = 'bathroomreport-data-v1';
const DATA_RE = /^\/(regions\/(stores|cafe)-[a-z]+\.js|public-[a-z]+-locations\.js)$/;
const HOUR = 3600e3, FRESH = 6 * HOUR, RECENT = 72 * HOUR, KEEP_DAYS = 120;
const atKey = path => '/__at' + path;
async function dataAge(cache, path){
  const r = await cache.match(atKey(path));
  return r ? Date.now() - Number(await r.text()) : Infinity;
}
/* Saving must never cost anyone their answer: a full phone just means this copy isn't kept. Old map
 * pictures go first, because they are the biggest thing here and the least needed. */
async function keepData(cache, path, response){
  const put = async () => { await cache.put(path, response.clone()); await cache.put(atKey(path), new Response(String(Date.now()))); };
  try{ await put(); }
  catch(e){
    try{
      const tiles = await caches.open(TILE_CACHE), keys = await tiles.keys();
      await Promise.all(keys.slice(0, Math.ceil(keys.length / 2)).map(k => tiles.delete(k)));
      await put();
    }catch(e2){ console.warn('sw: no room to keep', path); }
  }
}
async function dataResponse(event, path){
  const cache = await caches.open(DATA_CACHE);
  const [saved, age] = await Promise.all([cache.match(path), dataAge(cache, path)]);
  const load = () => fetch(event.request).then(r => {
    if(r && r.status === 200) event.waitUntil(keepData(cache, path, r.clone()));
    return r;
  });
  if(!saved) return load();
  if(age < RECENT){
    if(age > FRESH) event.waitUntil(load().catch(() => {}));
    return saved;
  }
  const net = load().then(r => r && r.ok ? r : saved);
  return raceNetwork(net, async () => saved.clone(), 4000).catch(() => saved);
}
/* When a new version takes over: bring the regions out of the old app caches (from before they had their
 * own), and drop what nobody has used in a long time. */
async function moveInData(oldCaches){
  const data = await caches.open(DATA_CACHE);
  for(const name of oldCaches){
    const old = await caches.open(name);
    for(const req of await old.keys()){
      const path = new URL(req.url).pathname;
      if(!DATA_RE.test(path) || await data.match(path)) continue;
      const r = await old.match(req);
      if(r) try{ await data.put(path, r); await data.put(atKey(path), new Response(String(Date.now() - RECENT))); }catch(e){ return; }
    }
  }
  for(const req of await data.keys()){
    const path = new URL(req.url).pathname;
    if(DATA_RE.test(path) && await dataAge(data, path) > KEEP_DAYS * 24 * HOUR){ await data.delete(path); await data.delete(atKey(path)); }
  }
}

const CACHE_NAME = 'bathroomreport-v465';

// The app itself, not the places: those are 20 MB for the whole country and are kept as they are used
// (DATA_CACHE above).
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './shell.css',
  './vice.css',
  './highway.css',
  './skins.css',
  './logo-sm.webp',   // logo.png (1.4 MB) is only for the share picture, fetched when one is made
  './icon-x.png',
  './icon-cashapp.png',
  './firebase.js',
  './pilot-access.js',
  './access-checks.js',
  './store-regions-manifest.js',    // which region files exist; without them the app finds no stores
  './cafe-regions-manifest.js',
  './public-toilets-manifest.js',
  './app.js',
  './hours.js',
  './hours-osm.js',
  // Vendored map plugins. Same-origin now, so they can be precached — as unpkg URLs they were
  // cross-origin and the shell could never be genuinely offline-capable.
  './vendor/leaflet-1.9.4/leaflet.css',
  './vendor/leaflet-1.9.4/leaflet.js',
  './vendor/markercluster-1.5.3/MarkerCluster.css',
  './vendor/markercluster-1.5.3/MarkerCluster.Default.css',
  './vendor/markercluster-1.5.3/leaflet.markercluster.js',
  './leaflet-doubletapdrag.js',
  './leaflet-doubletapdragzoom.js',
  './manifest.webmanifest'
];

/* Without these there is no app offline. If the connection drops while they download, this update waits:
 * the version already here keeps working, complete, and the browser tries again later. A file that is
 * merely missing (404) is only a warning, so one renamed file can't stop every future update. */
const CORE = /^\.\/(index\.html|app\.js|hours\.js|hours-osm\.js|styles\.css|shell\.css|firebase\.js|.*-manifest\.js|vendor\/.*)$/;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(APP_SHELL.map(async url => {
      let r;
      // no-cache: check with the server, so files from two versions can't end up in one cache.
      try{ r = await fetch(new Request(url, { cache: 'no-cache' })); }
      catch(e){ if(CORE.test(url)) throw e; console.warn('sw precache skipped (not fatal):', url); return; }
      if(r.status === 200) await cache.put(url, r); else console.warn('sw precache skipped (not fatal):', url, r.status);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Everything but the app shell of this version, the places and the map pictures belongs to an old version.
    const old = (await caches.keys()).filter(key => key !== CACHE_NAME && key !== TILE_CACHE && key !== DATA_CACHE);
    try{ await moveInData(old.filter(k => /^bathroomreport-v\d+$/.test(k)).reverse()); }catch(e){ console.warn('sw: data move', e); }
    await Promise.all(old.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

/* The network answer if it comes within `ms`; otherwise the cached copy, if there is one.
 * With no cached copy it keeps waiting for the network — nothing better to offer. */
function raceNetwork(networkPromise, cachedFn, ms){
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      cachedFn().then(c => { if(c && !done){ done = true; resolve(c); } }).catch(() => {});
    }, ms);
    networkPromise.then(r => { clearTimeout(timer); if(!done){ done = true; resolve(r); } })
      .catch(e => { clearTimeout(timer); if(!done){ done = true; reject(e); } });
  });
}

self.addEventListener('fetch', event => {
  if(event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  /* MAP TILES — cache-first, in their own bucket.
   *
   * Tiles are cross-origin so the same-origin guard below would skip them, which is why the map
   * went grey with no signal even though the pins and the app shell survived. A tile never
   * changes once rendered, so cache-first is correct and there is nothing to revalidate.
   *
   * This is the FREE half of offline maps: wherever you have already looked keeps working. It
   * does not let you download a region before leaving — that needs a UI, a size estimate and
   * storage management, and is a separate feature.
   *
   * Separate cache name so the nightly app-cache bump does not throw away tiles that are still
   * perfectly good, and so the cap below can evict tiles without touching the shell. */
  if(/^https:\/\/[abc]\.tile\.openstreetmap\.org\//.test(url.href)){
    event.respondWith(
      caches.open(TILE_CACHE).then(cache =>
        cache.match(event.request).then(hit => {
          if(hit) return hit;
          return fetch(event.request).then(res => {
            /* Opaque responses (status 0) are cached deliberately: tiles are served without
             * CORS headers, so this is the only form they come in. They cost more quota than
             * they should, which is what the cap is for. */
            if(res && (res.status === 200 || res.type === 'opaque')){
              cache.put(event.request, res.clone());
              trimTiles();
            }
            return res;
          }).catch(() => hit || Response.error());
        })
      )
    );
    return;
  }

  if(url.origin !== self.location.origin) return;

  const path = url.pathname;

  if(DATA_RE.test(path)){ event.respondWith(dataResponse(event, path)); return; }

  // CODE + SHELL → network-first. The app's own code (app.js, the stylesheets, firebase.js)
  // and every navigation always try the network first, so a new deploy takes effect on the
  // very next load instead of waiting for a cache cycle. Falls back to cache when offline.
  // This is what prevents stale old code (e.g. a removed bulk read) from lingering.
  const isCodeShell = event.request.mode === 'navigate'
    || path === '/'
    || /\/(index\.html|app\.js|shell\.css|styles\.css|firebase\.js|hours\.js|hours-osm\.js)$/.test(path);

  if(isCodeShell){
    event.respondWith(
      caches.open(CACHE_NAME).then(cache =>
        /* Weak signal, not just no signal: network-first used to wait for the network however
         * long it took, so one bar in a dead zone meant a blank screen for 30 seconds or more.
         * If the network has not answered in 4 seconds and a cached copy exists, use the cache;
         * the network answer still lands in the cache for next time. */
        raceNetwork(fetch(event.request)
          .then(response => {
            if(response && response.status === 200) cache.put(event.request, response.clone());
            return response;
          }), () => cache.match(event.request), 4000)
          .catch(() => cache.match(event.request).then(c => {
            if(c) return c;
            // Only a NAVIGATION may fall back to the shell. Serving index.html in answer to a
            // failed app.js or shell.css request produced an HTTP 200 full of HTML, so the
            // browser reported success and then failed to parse it — a blank or half-built page
            // with no useful error. A real network error is the honest answer, and the caller
            // (or the user's reload) can act on it.
            if(event.request.mode === 'navigate') return cache.match('./index.html');
            return Response.error();
          }))
      )
    );
    return;
  }

  // EVERYTHING ELSE (images, manifests, icons) → stale-while-revalidate: serve the
  // cached copy instantly so repeat visits don't re-download ~1 MB of data, and refresh it in
  // the background for next time.
  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(event.request).then(cached => {
        const networkFetch = fetch(event.request)
          .then(response => {
            if(response && response.status === 200) cache.put(event.request, response.clone());
            return response;
          })
          /* Do NOT fall back to the app shell here. This branch serves data files, images and the
           * manifest — handing any of them index.html produces an HTTP 200 full of HTML that the
           * browser reports as a success and then fails to parse, and cache poisoning behaviour
           * on top. A real network error is the honest answer.
           *
           * I fixed the code-shell branch above for exactly this and reported PWA-01 done while
           * leaving this one, which is the branch that actually serves the 40 location datasets. */
          .catch(() => cached || Response.error());
        return cached || networkFetch;
      })
    )
  );
});
