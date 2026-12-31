#!/usr/bin/env node
/*
 * BathroomReport — static SEO page generator  (v2)
 * ------------------------------------------------------------
 * Reads your *-locations.js files directly (the same globals the
 * PWA loads), and emits crawlable HTML pages, sitemap.xml and
 * robots.txt. Runs in a GitHub Action so you never touch a terminal.
 *
 * SAFETY: everything it generates lives under /guide/ (plus root
 * sitemap.xml + robots.txt). It never writes your index.html or
 * styles.css, so your live app is untouched.
 *
 * Pure Node, no dependencies:  node generate-static-pages.js
 * ------------------------------------------------------------
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

/* ============================================================
 * 1. CONFIG
 * ==========================================================*/
const CONFIG = {
  baseUrl: process.env.BASE_URL || "https://bathroomreport.app",
  appUrl: "https://bathroomreport.app",
  // Folder holding your *-locations.js files (repo root by default):
  locationsDir: process.env.LOCATIONS_DIR || ".",
  // Where output is written. In the Action this is the repo root (".").
  outDir: process.env.OUT_DIR || "./dist",
  // All generated SEO pages live under this path so nothing collides
  // with your live app at the repo root:
  sectionPath: "guide",
  // GA4 measurement ID — same property as the app, so guide→app is one funnel.
  // Set to "" to omit GA4 from generated pages.
  ga4Id: process.env.GA4_ID || "G-P30WFPVB80",
  // Microsoft Clarity project id — session recordings and heatmaps for the
  // guide pages. Set to "" to omit Clarity from generated pages.
  clarityProjectId: process.env.CLARITY_PROJECT_ID || "xrq6arvfpv",
  // Deep link into the live map, tagged so GA4 attributes the session to the
  // guide page it came from. The app reads ?loc= and zooms to that pin; &at= is the place's area,
  // so the app fetches that one region instead of looking through the whole country.
  appLink: (loc) => `${CONFIG.appUrl}/?loc=${encodeURIComponent(loc.id)}` +
    (loc.lat && loc.lng ? `&at=${Number(loc.lat).toFixed(2)},${Number(loc.lng).toFixed(2)}` : ""),
  appDeepLink: (loc) =>
    CONFIG.appLink(loc) +
    `&utm_source=guide&utm_medium=organic&utm_campaign=location_page` +
    `&utm_content=${encodeURIComponent(chainSlug(loc))}`,
  siteName: "BathroomReport",
  siteTagline: "Find and rate clean bathrooms at the stops on your route.",
  // Pretty display names where the filename can't produce them:
  chainNameOverrides: {
    quiktrip: "QuikTrip", "pilot-flying-j": "Pilot Flying J", quikchek: "QuickChek",
    alltownfresh: "AllTownFresh", "cumberland-farms": "Cumberland Farms",
    pilot: "Pilot Flying J", loves: "Love's", maverik: "Maverik",
    speedway: "Speedway", bucees: "Buc-ee's", caseys: "Casey's",
    "byrne-dairy": "Byrne Dairy", fastrac: "Fastrac",
  },
};

/* ============================================================
 * 2. READ *-locations.js  (auto-detect, no pasting needed)
 * Each file is executed in a sandbox; any global array that looks
 * like locations is harvested. const/let/var and window.* all work.
 * ==========================================================*/
/* Display names come from the app's own CHAIN_REGISTRY (app.js), matched via the
 * dataVar each locations file defines (window.kwikTripLocations -> kwikTrip ->
 * "Kwik Trip"). The registry is the single source of truth the app renders from,
 * so titles can never drift from what users see on the map again. Overrides and
 * the filename prettifier remain as fallbacks for files the registry doesn't know. */
let REGISTRY_NAME_BY_DATAVAR = null;
// dataVar -> { color, textColor }: the same badge colours the app's place card uses.
const REGISTRY_COLOR_BY_DATAVAR = {};
function registryNames() {
  if (REGISTRY_NAME_BY_DATAVAR) return REGISTRY_NAME_BY_DATAVAR;
  REGISTRY_NAME_BY_DATAVAR = {};
  try {
    const appSrc = fs.readFileSync(path.join(CONFIG.locationsDir, "app.js"), "utf8");
    const seg = appSrc.slice(appSrc.indexOf("CHAIN_REGISTRY"), appSrc.indexOf("DEFAULT_CHAIN_KEY"));
    // Entries mix quote styles (name: "Stewart's Shops" vs name: 'Wawa'), so anchor on
    // dataVar and read the name from the same entry with either quoting.
    const re = /name:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")[^}]*?dataVar:\s*['"]([\w$]+)['"]/g;
    let m;
    while ((m = re.exec(seg))) {
      const nm = (m[1] ?? m[2]).replace(/\\(['"])/g, "$1");
      REGISTRY_NAME_BY_DATAVAR[m[3]] = nm;
      const entry = m[0];
      const col = entry.match(/\bcolor:\s*['"](#[0-9a-fA-F]{3,8})['"]/);
      const txt = entry.match(/\btextColor:\s*['"](#[0-9a-fA-F]{3,8})['"]/);
      if (col) REGISTRY_COLOR_BY_DATAVAR[m[3]] = { color: col[1], textColor: txt ? txt[1] : "#ffffff" };
    }
    console.log(`  registry: ${Object.keys(REGISTRY_NAME_BY_DATAVAR).length} chain names loaded from app.js`);
  } catch (e) {
    console.warn("  ! could not read CHAIN_REGISTRY from app.js — falling back to overrides/filenames: " + e.message);
  }
  return REGISTRY_NAME_BY_DATAVAR;
}
function chainFromFilename(file, code) {
  // 1. the registry name for whatever global this file defines
  const dv = code && code.match(/window\.([A-Za-z_$][\w$]*)\s*=/);
  if (dv) {
    const names = registryNames();
    if (names[dv[1]]) return names[dv[1]];
  }
  // 2. hand overrides, 3. prettified filename
  const stem = path.basename(file).replace(/-locations\.js$/i, "");
  if (CONFIG.chainNameOverrides[stem]) return CONFIG.chainNameOverrides[stem];
  return stem.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
function looksLikeLocations(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return false;
  const keys = ["lat", "latitude", "lng", "lon", "longitude", "coords", "geo", "address", "street", "city"];
  const sample = arr.slice(0, Math.min(5, arr.length));
  const hits = sample.filter((el) => el && typeof el === "object" && keys.some((k) => k in el)).length;
  return hits >= Math.ceil(sample.length / 2);
}
function harvest(code) {
  // Rewrite top-level (column-0) declarations onto the sandbox global.
  const transformed = code.replace(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm, "globalThis.$1 =");
  const noop = new Proxy(function () {}, { get: () => noop, apply: () => noop, construct: () => ({}) });
  const sandbox = {};
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.document = noop; sandbox.L = noop; sandbox.firebase = noop; sandbox.firestore = noop;
  sandbox.console = { log() {}, warn() {}, error() {} };
  const reserved = new Set(["window", "self", "globalThis", "document", "L", "firebase", "firestore", "console"]);
  vm.createContext(sandbox);
  vm.runInContext(transformed, sandbox, { timeout: 5000 });
  const out = [];
  for (const k of Object.keys(sandbox)) {
    if (reserved.has(k)) continue;
    if (looksLikeLocations(sandbox[k])) out.push(...sandbox[k]);
  }
  return out;
}
function readAllLocationFiles() {
  const files = fs.readdirSync(CONFIG.locationsDir)
    .filter((f) => /-locations\.js$/i.test(f)).sort();
  const all = [];
  for (const f of files) {
    const full = path.join(CONFIG.locationsDir, f);
    let recs = [], fileChain;
    try {
      const code = fs.readFileSync(full, "utf8");
      fileChain = chainFromFilename(f, code);
      recs = harvest(code);
    } catch (e) {
      console.warn(`  ! skipped ${f}: ${e.message}`);
      continue;
    }
    let fileColor = null;
    try {
      const dv = fs.readFileSync(full, "utf8").match(/window\.([A-Za-z_$][\w$]*)\s*=/);
      registryNames();
      if (dv && REGISTRY_COLOR_BY_DATAVAR[dv[1]]) fileColor = REGISTRY_COLOR_BY_DATAVAR[dv[1]];
    } catch (e) { /* colour is cosmetic; the neutral default is used */ }
    let stem = path.basename(f).replace(/-locations\.js$/i, "");
    // The already-published /guide/ URLs for these two used name-derived slugs
    // (from the old generator). The published URL always wins — never move it.
    const SLUG_PIN = { bucees: "buc-ees", pilot: "pilot-flying-j" };
    stem = SLUG_PIN[stem] || stem;
    recs.forEach((r) => { r.__fileChain = fileChain; r.__fileSlug = stem; r.__fileColor = fileColor; });
    all.push(...recs);
    console.log(`  ${f}: ${recs.length} records  (chain: ${fileChain})`);
  }
  return all;
}

/* ============================================================
 * 3. NORMALIZE  (defensive — nested or flat both work)
 * ==========================================================*/
/* Restrooms an admin checked in person: { id: { state, date } }. */
const ACCESS_CHECKS = (() => {
  try {
    const w = {}; vm.runInNewContext(fs.readFileSync(path.join(CONFIG.locationsDir, "access-checks.js"), "utf8"), { window: w });
    return w.ACCESS_CHECKS || {};
  } catch (e) { return {}; }
})();
function normalize(raw) {
  const meta = raw.meta || {};                    // your real records nest here
  const addr = raw.address || {};                 // keep older nested shape working too
  const geo = raw.geo || raw.coordinates || {};
  const hrs = raw.hours_full || meta.hours_full || (String(raw.hrs) === "24" ? "24/7" : "");
  // Some records store the whole address in one string ("123 Main St, Ada, OK 74820")
  // and leave city/state empty. Split it so those pages get real titles and headings.
  const rawStreet = raw.addr || raw.street || addr.street || addr.line1 || "";
  const parsed = parseCombinedAddress(rawStreet);
  return {
    id: String(raw.id ?? raw.placeId ?? raw._id ?? meta.osm_id ?? ""),
    // The source FILE decides the chain. Per-record chain fields are inconsistent
    // across imports (some records carry none), which used to split one chain
    // across two folders — e.g. /guide/pilot/ and /guide/pilot-flying-j/.
    chain: raw.__fileChain || raw.chain || meta.chain || raw.brand || "Unknown",
    // URL folder — pinned to the source FILENAME forever. Display names may be
    // corrected freely (they come from CHAIN_REGISTRY now), but the slug moving
    // would 404 every already-published /guide/ URL: GitHub Pages cannot redirect,
    // and bos-dunkin + nyc-dunkin would collapse into one colliding folder.
    chainSlug: raw.__fileSlug ? slugify(raw.__fileSlug) : null,
    street: parsed.street || rawStreet,
    city: raw.city || meta.city || addr.city || parsed.city || "",
    state: raw.state || meta.state || addr.state || addr.region || parsed.state || "",
    zip: raw.zip || meta.zip || raw.postalCode || addr.zip || addr.postalCode || parsed.zip || "",
    lat: num(raw.lat ?? raw.latitude ?? geo.lat ?? geo.latitude),
    lng: num(raw.lng ?? raw.lon ?? raw.longitude ?? geo.lng ?? geo.longitude),
    rating: num(raw.rating ?? raw.avgRating ?? raw.score),
    ratingCount: int(raw.ratingCount ?? raw.reviewCount ?? raw.votes ?? 0),
    amenities: coerceAmenities(raw.amenities ?? meta.amenities),
    hours: hrs,
    // Listed access, for the search snippet. Only what the data says: customers-only or public.
    accessListed: raw.metroInfo && raw.metroInfo.access === "customer" ? "customer" : raw.metroInfo && raw.metroInfo.access === "public" ? "public" : "",
    accessRaw: String((raw.metroInfo && raw.metroInfo.access) || "").toLowerCase(),
    portable: Boolean(raw.metroInfo && raw.metroInfo.disposal) || (raw.meta || {}).facility === "portable",
    // On a chain's store "customer" is our rule for the whole chain, not a fact about that store.
    accessFromChain: Boolean(raw.metroInfo && raw.metroInfo.access === "customer" && !/(^|-)public(-|$)/.test(raw.__fileSlug || "")),
    outOfOrder: Boolean(raw.outOfOrder),
    // Same test as the app's Showers filter: the chain's own store data, OpenStreetMap or visitors.
    shower: Boolean((raw.osm && raw.osm.shower) || (raw.conf && raw.conf.shower)),
    name: raw.n || "",                               // rest areas: their own name ("Cactus City Eastbound Rest Area")
    hrsRaw: raw.hrs || (raw.hours && typeof raw.hours === "object" ? "perday" : ""),
    // For the "What we know" block: the structured hours and the facts with where they came from.
    hrsCode: raw.hrs == null ? "" : String(raw.hrs),
    perDay: raw.hours && typeof raw.hours === "object" && !Array.isArray(raw.hours) ? raw.hours : null,
    seasonal: Boolean(raw.seasonal),
    stepFree: (raw.conf && raw.conf.accessible) ? "community"
      : ((raw.osm && raw.osm.accessible) || raw.wheelchair === "yes" || raw.wheelchair === "designated") ? "yes"
      : ((raw.osm && raw.osm.accessibleLimited) || raw.wheelchair === "limited") ? "limited"
      : ((raw.osm && raw.osm.accessibleNo) || raw.wheelchair === "no") ? "no" : "",
    // Badge colour from the app's CHAIN_REGISTRY; neutral grey when the registry has none.
    color: (raw.__fileColor && raw.__fileColor.color) || "#6b7280",
    textColor: (raw.__fileColor && raw.__fileColor.textColor) || "#ffffff",
    // Same rule as the app's hoursAssumed(): usual hours, not read for this place. An "open"
    // verdict from these says "Store likely open", never "Open now".
    hoursAssumed: meta.hrsSrc === "assumed_24_7" || meta.hours_source === "chain_default",
    dataSource: meta.dataSource || "",
    // The day the source listed this place (locatorDate on newer store-finder imports, lastVerified on
    // the rest). Not a visit: restroom checks come only from access-checks.js, below.
    sourceDate: meta.locatorDate || meta.lastVerified || "",
    accessChecked: ACCESS_CHECKS[String(raw.id ?? "").replace(/\//g, "__")] || null,
    updated: raw.lastUpdated || raw.updated || meta.updated || null,
  };
}
// A record earns an indexable page only if it has real location context.
// Coords-only records (addr_complete:false) would make thin, near-duplicate
// pages that hurt the whole section's ranking, so we hold them back.
function hasLocationContext(l) {
  // A bare brand name in the address field ("Pilot Travel Center") is not an
  // address — publishing those makes thin, near-duplicate pages. Require either
  // a real street (starts with a house number) or a city+state pair.
  const realStreet = /^\s*\d/.test(String(l.street || ""));
  return Boolean(realStreet || (l.city && l.state));
}
// "5725 Highway 58, Boron, CA 93516" -> {street, city, state, zip}
// Returns empty fields when the string isn't in that shape, so callers can fall back.
function parseCombinedAddress(s) {
  const str = String(s || "").trim();
  if (!str || !str.includes(",")) return { street: "", city: "", state: "", zip: "" };
  const m = str.match(/^(.*?),\s*([^,]+?),\s*([A-Z]{2})(?:\s+(\d{5})(?:-\d{4})?)?\s*$/);
  if (!m) return { street: "", city: "", state: "", zip: "" };
  return { street: m[1].trim(), city: m[2].trim(), state: m[3], zip: m[4] || "" };
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const int = (v) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : 0);
function coerceAmenities(a) {
  if (!a) return [];
  if (Array.isArray(a)) return a.map(humanize);
  return Object.entries(a)
    .filter(([, v]) => v === true || v === "yes" || v === "confirmed" || (v && v.confirmed))
    .map(([k]) => humanize(k));
}
const humanize = (k) => String(k).replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")
  .replace(/\b\w/g, (c) => c.toUpperCase()).trim();

/* ============================================================
 * 4. HELPERS
 * ==========================================================*/
const slugify = (...p) => p.filter(Boolean).join(" ").toLowerCase().normalize("NFKD")
  .replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 80);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/* JSON for inside a <script> element. JSON.stringify alone leaves "</script>" as it is, so a place
 * name holding one would end the block and the rest would run as part of the page. Place names come
 * partly from OpenStreetMap, which anyone can edit. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
// Accepts a location record (preferred: uses the pinned filename slug) or a bare
// chain-name string (fallback for grouping keys with no record in hand).
const chainSlug = (c) => (c && typeof c === "object" ? (c.chainSlug || slugify(c.chain)) : slugify(c));
/* Precomputed by assignLocationSlugs(). The raw form below is only the STARTING point — it
 * ends in id.slice(-4), and four characters is not enough: 135 locations collided across the
 * dataset because OSM ids routinely share their last four digits, and each collision meant one
 * page silently overwrote another. Those locations had no page at all. */
const rawLocSlug = (l) => slugify(l.street || l.city, l.city, l.id.slice(-4));
const locSlug = (l) => l.__slug || rawLocSlug(l);

/* Resolve collisions ONCE, deterministically, before anything is written.
 *
 * The first record for a given slug keeps it, so every URL already published and indexed stays
 * exactly where it is. Later records get progressively more of their id appended until unique.
 * Ordering is by id so the same record wins on every run — otherwise a rebuild could swap two
 * pages' URLs and break inbound links. */
function assignLocationSlugs(locations) {
  const taken = new Map();          // "chain/slug" -> id that owns it
  let resolved = 0;
  for (const l of [...locations].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const chain = chainSlug(l);
    const base = rawLocSlug(l);
    let slug = base;
    // Widen the id fragment until unique: 4 chars, then 6, 8, 10, then the whole id.
    for (const n of [4, 6, 8, 10, 999]) {
      slug = n === 4 ? base : slugify(l.street || l.city, l.city, String(l.id).slice(-n));
      if (!taken.has(chain + "/" + slug)) break;
    }
    if (taken.has(chain + "/" + slug)) {
      // Two records with the same address AND the same full id can't happen (ids are unique),
      // so reaching here means something upstream is wrong. Fail rather than overwrite a page.
      console.error(`FATAL: unresolvable slug collision ${chain}/${slug} (${taken.get(chain + "/" + slug)} vs ${l.id})`);
      process.exit(1);
    }
    if (slug !== base) resolved++;
    taken.set(chain + "/" + slug, l.id);
    l.__slug = slug;
  }
  if (resolved) console.log(`Resolved ${resolved} slug collision(s) by widening the id fragment.`);
  return locations;
}
const fullAddress = (l) => [l.street, l.city, [l.state, l.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
const ratingLabel = (r) => (r == null ? "Not yet rated" : r >= 4 ? "Clean" : r >= 3 ? "Okay" : "Rough");
const groupBy = (arr, fn) => arr.reduce((m, x) => ((m[fn(x)] ??= []).push(x), m), {});
const S = () => `${CONFIG.baseUrl}/${CONFIG.sectionPath}`;
const locUrl = (l) => `${S()}/${chainSlug(l)}/${locSlug(l)}/`;
const chainUrl = (c) => `${S()}/${chainSlug(c)}/`;
const homeUrl = () => `${S()}/`;

/* ============================================================
 * 5. STRUCTURED DATA
 * ==========================================================*/
/* schema.org type by what the place actually IS.
 *
 * Every page was emitted as ConvenienceStore, including rest areas, municipal restrooms and
 * cafes — structured data contradicting its own page. Search engines can discount an entire
 * JSON-LD block on that basis, so a wrong type is worse than a generic one. Keyed off the source
 * FILENAME slug, which is already pinned and never changes.
 *
 * Rest areas are TouristInformationCenter: schema.org has no RestArea, and that is the type
 * highway authorities' own sites use. Municipal restrooms are CivicStructure. */
function schemaTypeFor(loc) {
  const s = loc.chainSlug || "";
  if (s === "restarea") return "TouristInformationCenter";
  if (/(^|-)public$/.test(s)) return "CivicStructure";
  if (/starbucks|dunkin|tatte|nero|flour|pavement|gregorys/.test(s)) return "CafeOrCoffeeShop";
  return "ConvenienceStore";
}

function jsonLd(loc, url) {
  const d = { "@context": "https://schema.org", "@type": schemaTypeFor(loc),
    name: `${loc.chain}${loc.city ? " — " + loc.city : ""}`, url,
    address: { "@type": "PostalAddress", streetAddress: loc.street || undefined,
      addressLocality: loc.city || undefined, addressRegion: loc.state || undefined,
      postalCode: loc.zip || undefined, addressCountry: "US" } };
  if (loc.lat != null && loc.lng != null)
    d.geo = { "@type": "GeoCoordinates", latitude: loc.lat, longitude: loc.lng };
  if (loc.rating != null && loc.ratingCount > 0)
    // ratingCount, not reviewCount: these are star ratings, not written reviews.
    d.aggregateRating = { "@type": "AggregateRating", ratingValue: loc.rating.toFixed(1),
      ratingCount: loc.ratingCount, bestRating: 5, worstRating: 1 };
  if (loc.amenities.length)
    d.amenityFeature = loc.amenities.map((a) => ({ "@type": "LocationFeatureSpecification", name: a, value: true }));
  if (known24(loc)) d.openingHours = "Mo-Su 00:00-23:59";   // never from usual hours: search shows it as fact
  return scriptJson(d);
}

/* ============================================================
 * 6. STYLES  — the app's own look (shell.css / styles.css tokens), not a separate site
 *
 * Same teal, navy ink, Fredoka badges and Overpass body as bathroomreport.app, the same chain
 * badge colours (CHAIN_REGISTRY), the same Open / Bathroom strip and status-dot line as the
 * place card, and the same "Find me the closest bathroom" bar. Light by default; dark when the
 * visitor picked dark in the app (same origin, so its saved theme is readable here).
 * ==========================================================*/
const STYLES = `
:root{--accent:#2ea1aa;--accent-deep:#26828a;--accent-ink:#04211f;--accent-text:#1b6a71;
--bg:#eef3f5;--card:#ffffff;--card2:#f6f9fa;--ink:#0b192a;--muted:#5a6b7a;--line:#dfe6ea;
--dir:#0d47a1;--dir-ink:#ffffff;--good:#1b6e2f;--bad:#b3261e;--warn:#8a5a00;--unk:#8795a1;
--shadow:0 1px 2px rgba(11,25,42,.06),0 6px 20px rgba(11,25,42,.07);--radius:16px;
--font-body:'Overpass',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
--font-display:'Fredoka',-apple-system,BlinkMacSystemFont,sans-serif;color-scheme:light}
html[data-theme="dark"]{--accent-text:#62c9d0;--bg:#0e0f12;--card:#141619;--card2:#1b1e23;--ink:#f6f8fa;
--muted:#9aa3ad;--line:rgba(255,255,255,.09);--dir:#2f6fd6;--good:#6fcf7f;--bad:#f08a86;--warn:#f0c36a;--unk:#7d8893;
--shadow:0 10px 30px rgba(0,0,0,.35);color-scheme:dark}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font-body);line-height:1.5;-webkit-font-smoothing:antialiased;
padding-bottom:calc(env(safe-area-inset-bottom) + 96px)}
body[data-pagetype="location"]{padding-bottom:calc(env(safe-area-inset-bottom) + 32px)}
a{color:var(--accent-text)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:6px}
.wrap{max-width:720px;margin:0 auto;padding:0 max(16px,env(safe-area-inset-right)) 0 max(16px,env(safe-area-inset-left))}
@media (min-width:900px){body:not([data-pagetype="location"]) .wrap{max-width:1080px}}

/* Header — the app's: logo, BATHROOM REPORT wordmark, one teal pill */
.bar{position:sticky;top:0;z-index:20;background:var(--card);border-bottom:1px solid var(--line);
padding-top:env(safe-area-inset-top)}
.bar .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px}
.brand{display:flex;align-items:center;gap:8px;text-decoration:none;color:var(--ink);min-height:44px}
.brand img{width:30px;height:30px;object-fit:contain}
.brand b{font-family:var(--font-display);font-weight:700;font-size:clamp(15px,4.4vw,19px);letter-spacing:.02em;white-space:nowrap}
.brand b i{font-style:normal;color:var(--accent)}
.bar-pill{flex:none;display:inline-flex;align-items:center;min-height:44px;padding:6px 14px;border:1.5px solid var(--accent);border-radius:999px;
color:var(--accent-text);font-weight:800;font-size:13px;text-decoration:none;white-space:nowrap}
.bar-pill:hover{background:var(--accent);color:var(--accent-ink)}
.brand{min-width:0}.brand b{overflow:hidden;text-overflow:clip}
@media (max-width:359px){.brand img{width:26px;height:26px}.brand b{font-size:14px;letter-spacing:0}.bar-pill{padding:6px 11px;font-size:12px}}

/* Breadcrumb + headings */
.crumbs{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:18px 0 8px}
.crumbs a{color:var(--muted);text-decoration:none}.crumbs a:hover{color:var(--accent-text);text-decoration:underline}
h1{font-family:var(--font-display);font-weight:700;font-size:clamp(1.55rem,6vw,2.1rem);line-height:1.12;margin:0 0 6px;letter-spacing:.005em}
.lede{color:var(--muted);margin:0 0 16px;font-size:1rem}
.section-label{display:flex;align-items:center;gap:10px;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;
color:var(--accent-text);margin:30px 0 10px}
.section-label::after{content:"";flex:1;height:1px;background:var(--line)}
.section-label[id]{scroll-margin-top:72px}

/* The place card — mirrors the app's popup */
.place{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:18px;margin-top:14px}
.place-title{margin:0 0 12px;display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;font-size:1rem}
.chain-badge{display:inline-block;background:var(--c,#6b7280);color:var(--ct,#fff);font-family:var(--font-display);font-weight:600;
font-size:clamp(18px,5.4vw,22px);letter-spacing:.01em;line-height:1.15;padding:7px 12px;border-radius:9px}
.place-kicker{font-family:var(--font-body);font-weight:700;font-size:.95rem;color:var(--muted)}
.strip{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--card)}
.strip>div{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:10px 4px;min-height:58px}
.strip>div+div{border-left:1px solid var(--line)}
.strip .v{font-weight:800;font-size:1.05rem;line-height:1.15}
.strip .k{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-top:3px}
.strip .blank{background:repeating-linear-gradient(135deg,transparent 0 6px,color-mix(in srgb,var(--line) 70%,transparent) 6px 7px)}
.strip .blank .v{color:var(--unk)}
.v.good{color:var(--good)}.v.bad{color:var(--bad)}.v.warn{color:var(--warn)}
.place-addr{font-weight:800;font-size:1.12rem;line-height:1.3;margin:14px 0 6px}
.status{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:4px 0 8px;font-size:.95rem}
.status::before{content:"";width:10px;height:10px;border-radius:50%;background:var(--unk);flex:none}
.status .word{font-weight:800}
.status .hrs{color:var(--muted)}
.status.is-open::before{background:var(--good)}.status.is-open .word{color:var(--good)}
.status.is-shut::before{background:var(--bad)}.status.is-shut .word{color:var(--bad)}
.status.is-likely::before{background:var(--warn)}.status.is-likely .word{color:var(--warn)}
.facts{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:6px}
.facts li{display:flex;gap:8px;align-items:flex-start;font-size:.93rem;line-height:1.4}
.facts li .i{flex:none;width:1.3em;text-align:center}
.facts li.unknown{color:var(--muted)}
.facts b{font-weight:700}
.warnbox{background:color-mix(in srgb,var(--bad) 10%,var(--card));border:1px solid color-mix(in srgb,var(--bad) 35%,transparent);color:var(--bad);
border-radius:10px;padding:8px 12px;font-weight:700;font-size:.9rem;margin:10px 0 0}
.actions{display:grid;gap:10px;margin-top:16px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:12px 16px;border-radius:12px;font-weight:800;
font-size:1rem;text-decoration:none;cursor:pointer;border:0;font-family:inherit;line-height:1.1}
.btn-dir{background:var(--dir);color:var(--dir-ink)}
.btn-dir:hover{filter:brightness(1.1)}
.btn-sub{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.btn-ghost{background:transparent;color:var(--ink);border:1px solid var(--line);min-height:46px;font-size:.92rem;font-weight:700}
.btn-ghost:hover{border-color:var(--accent);color:var(--accent-text)}
.note{color:var(--muted);font-size:.84rem;margin:12px 0 0}
.rate-nudge{display:flex;align-items:center;gap:12px;margin-top:14px;padding:14px;border-radius:14px;
background:color-mix(in srgb,var(--accent) 12%,var(--card));border:1px solid color-mix(in srgb,var(--accent) 35%,transparent)}
.rate-nudge p{margin:0;font-size:.93rem;flex:1}.rate-nudge b{display:block;font-size:1rem}
.rate-nudge a{flex:none;font-weight:800;color:var(--accent-text);text-decoration:none;padding:10px 4px;min-height:44px;display:flex;align-items:center}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.chips li{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:.86rem;font-weight:700}

/* Lists — the app's list view rows */
.rows{list-style:none;margin:0;padding:0;display:grid;gap:8px}
@media (min-width:900px){body:not([data-pagetype="location"]) .rows{grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}}
.rows li{display:flex}
.row{flex:1;display:flex;align-items:center;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;
padding:12px 14px;min-height:64px;color:var(--ink);text-decoration:none}
.row:hover{border-color:var(--accent)}
.rows li:has(.row-dir){gap:8px}
.row-dir{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:56px;min-height:64px;
border-radius:14px;background:var(--dir);color:var(--dir-ink);text-decoration:none;font-size:1.25rem;line-height:1}
.row-dir small{font-size:.72rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
.row-dir:hover{filter:brightness(1.1)}
.row-dir:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.row-dot{display:block;flex:none;width:12px;height:12px;border-radius:50%;background:var(--c,#6b7280);box-shadow:0 0 0 3px color-mix(in srgb,var(--c,#6b7280) 22%,transparent)}
.row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.row-main b{font-weight:800;font-size:.98rem;line-height:1.25}
.row-main small{color:var(--muted);font-size:.85rem;line-height:1.3;overflow:hidden;text-overflow:ellipsis}
.row-main .status{margin:2px 0 0;font-size:.82rem}
.row-main .status::before{width:8px;height:8px}
.row-side{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:3px;text-align:right}
.row-side small{color:var(--muted);font-size:.8rem;font-weight:700}
.pill{display:inline-block;font-weight:800;font-size:.82rem;padding:3px 9px;border-radius:999px;background:var(--card2);border:1px solid var(--line);white-space:nowrap}
.pill.clean{background:color-mix(in srgb,var(--good) 14%,var(--card));border-color:color-mix(in srgb,var(--good) 40%,transparent);color:var(--good)}
.pill.rough{background:color-mix(in srgb,var(--bad) 12%,var(--card));border-color:color-mix(in srgb,var(--bad) 35%,transparent);color:var(--bad)}
.pill.none{color:var(--muted);font-weight:700}
.row-plain .row-main b{font-size:1rem}

/* City/state hero tiles */
.tiles{list-style:none;margin:6px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
.tiles a{display:flex;flex-direction:column;gap:2px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;
min-height:72px;color:var(--muted);text-decoration:none;font-size:.85rem;line-height:1.3}
.tiles a:hover{border-color:var(--accent)}
.tiles b{font-family:var(--font-display);font-size:1.7rem;font-weight:700;color:var(--accent-text);line-height:1}
.sources{color:var(--muted);font-size:.8rem;margin:10px 0 0}
.towns{border-bottom:1px solid var(--line)}
.towns summary{cursor:pointer;padding:13px 2px;min-height:44px;box-sizing:border-box}
.towns summary small{color:var(--muted)}
.towns ul{list-style:none;margin:0;padding:0 0 12px;columns:2;column-gap:18px}
.towns li{break-inside:avoid;padding:7px 0;color:var(--muted);font-size:.9rem}

/* Open now filter — the app's control */
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.chip-btn{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:8px 14px;border-radius:999px;border:1px solid var(--line);
background:var(--card);color:var(--ink);font:inherit;font-weight:800;font-size:.9rem;cursor:pointer}
.chip-btn[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.chip-btn .n{font-weight:700;opacity:.8}
.rows li[hidden]{display:none}
.empty{color:var(--muted);font-size:.92rem;padding:10px 2px}

/* The bar at the bottom — the app's #locateBtn */
.now-bar{position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 14px);z-index:30;display:flex;align-items:center;
justify-content:center;max-width:696px;margin:0 auto;background:var(--accent);color:var(--accent-ink);border-radius:18px;
padding:19px 18px 15px;font-weight:800;font-size:16px;letter-spacing:.06em;text-transform:uppercase;text-decoration:none;text-align:center;
box-shadow:0 8px 26px color-mix(in srgb,var(--accent) 45%,transparent)}
.now-bar:hover,.now-bar:active{background:var(--accent-deep);color:#fff}

/* Desktop "get it on your phone" */
.phone-aside{display:none}
@media (min-width:900px){.phone-aside{display:flex;gap:20px;align-items:center;background:var(--card);border:1px solid var(--line);
border-radius:var(--radius);padding:18px 22px;margin-top:32px;box-shadow:var(--shadow)}
.phone-aside img{flex:none;border-radius:8px;background:#fff;padding:4px}
.phone-aside p{margin:0 0 6px}.phone-aside .phone-how{color:var(--muted);font-size:.86rem;margin:0}
.phone-aside .section-label{margin:0 0 6px}.phone-aside .section-label::after{display:none}}

.foot{margin:36px 0 0;padding:18px 0 8px;border-top:1px solid var(--line);color:var(--muted);font-size:.85rem;line-height:1.7}
.foot a{color:var(--muted)}.foot a:hover{color:var(--accent-text)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
/* Home-screen bar: after someone comes back from Directions (guide.js). Same snooze and limits as
 * the app's install banner, sharing its saved keys. */
.a2hs{position:fixed;left:10px;right:10px;bottom:calc(env(safe-area-inset-bottom) + 10px);z-index:40;display:flex;align-items:center;gap:12px;
background:#0f2a2e;color:#fff;border:2px solid #f5b93b;border-radius:16px;padding:10px 6px 10px 14px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-size:.95rem;line-height:1.35}
.a2hs[hidden]{display:none}
.a2hs .a2hs-ico{font-size:1.7rem;flex:none}
.a2hs .a2hs-msg{flex:1}
.a2hs b{color:#f5b93b}
.a2hs .a2hs-msg b+br+span b{color:#fff}
.a2hs button{flex:none;min-width:44px;min-height:44px;border:0;border-radius:12px;font:inherit;font-weight:800;cursor:pointer}
.a2hs .a2hs-go{background:#f5b93b;color:#1a1a1a;padding:0 14px}
.a2hs .a2hs-x{background:none;color:#bbb;font-size:1.3rem}
.a2hs button:focus-visible{outline:3px solid #fff;outline-offset:2px}
body.has-a2hs .now-bar{display:none}
@media (prefers-reduced-motion:no-preference){.a2hs{animation:a2hsIn .25s ease-out}@keyframes a2hsIn{from{transform:translateY(20px);opacity:0}}}
.live-note{margin:10px 2px 0;font-size:.85rem;color:var(--muted);line-height:1.4}
.share-trip{width:100%;margin:4px 0 14px;display:flex;align-items:center;justify-content:center;gap:8px}
.a2hs .a2hs-go.share{padding:0 16px}
/* Star row on store pages: each star opens the map with ?rate=N, where the nearby check runs. */
.rate-row{margin-top:14px;padding:14px;border-radius:14px;background:var(--card);border:1px solid var(--line);text-align:center}
.rate-row .rate-q{margin:0 0 4px;font-size:.93rem}.rate-row .rate-q b{display:block;font-size:1.05rem}
.rate-stars{display:flex;justify-content:center;gap:2px}
.rate-stars a{min-width:48px;min-height:48px;display:flex;align-items:center;justify-content:center;font-size:2rem;color:#c9ced6;text-decoration:none;border-radius:10px}
.rate-stars:hover a{color:#f5b93b}.rate-stars a:hover~a{color:#c9ced6}
.rate-stars a:focus-visible{outline:3px solid var(--accent);outline-offset:1px}
.rate-row .rate-note{margin:4px 0 0;font-size:.8rem;color:var(--muted)}
`;

/* ============================================================
 * 7. TEMPLATES
 * ==========================================================*/
/* Analytics for the static guide pages: GA4 for the aggregate/trend numbers,
 * Clarity for recordings and heatmaps. Both use the SAME ids as the app, so a
 * visitor who lands on a guide page and taps through to the map is one session,
 * not two. Either can be disabled independently by setting its CONFIG id to "".
 *
 * The shared click handler fires `guide_cta_click` to whichever tools are loaded
 * before navigation, so you can see which chains and pages actually drive people
 * into the app. */
function analyticsSnippet() {
  const ga = CONFIG.ga4Id, cl = CONFIG.clarityProjectId;
  if (!ga && !cl) return "";
  let out = "";
  if (ga) {
    out += `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(ga)}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', '${esc(ga)}');
</script>`;
  }
  if (cl) {
    out += `<script type="text/javascript">
  (function(c,l,a,r,i,t,y){
    c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
    t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
    y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
  })(window, document, "clarity", "script", "${esc(cl)}");
</script>`;
  }
  return out;
}

/* Link-preview card for a store page: og/<chain folder>-<rating band>.jpg, made by
 * tools/build_og_cards.py. Bands, not one image per page — 47k images would blow past GitHub
 * Pages' 1 GB site limit. Missing file (a chain added since the cards were built) -> og.png. */
const OG_DIR = path.join(CONFIG.outDir, "og");
const ogBand = (l) => (l.rating == null || !(l.ratingCount > 0) ? "unrated" : l.rating >= 4 ? "clean" : l.rating >= 3 ? "okay" : "rough");
function ogImageFor(loc) {
  const file = `${chainSlug(loc)}-${ogBand(loc)}.jpg`;
  return fs.existsSync(path.join(OG_DIR, file))
    ? { url: `${CONFIG.baseUrl}/og/${file}`, alt: `${loc.chain} — ${ogBand(loc) === "unrated" ? "not rated yet" : "bathroom rated " + ratingLabel(loc.rating)}` }
    : null;
}

/* The page frame. `nowBar` is the app's bottom "Find me the closest bathroom" bar, pointed at the
 * app with this page's area (?view=) so the map opens here. Store pages leave it off, as the app
 * hides its own bar while a place card is open: Directions is the one obvious action there. */
function shell({ title, desc, canonical, body, jsonLdStr, chain, locId, pageType, ogImage, nowBar, noindex }) {
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<script>try{document.documentElement.setAttribute('data-theme',localStorage.getItem('theme')==='dark'?'dark':'light');}catch(e){}</script>
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">${noindex ? '\n<meta name="robots" content="noindex,follow">' : ""}
<meta name="theme-color" content="#2ea1aa">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:site_name" content="${esc(CONFIG.siteName)}">
<meta property="og:image" content="${esc(ogImage ? ogImage.url : CONFIG.baseUrl + "/og.png")}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(ogImage ? ogImage.alt : CONFIG.siteName)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(ogImage ? ogImage.url : CONFIG.baseUrl + "/og.png")}">
<link rel="icon" href="${esc(CONFIG.appUrl)}/icon-512.png">
<link rel="apple-touch-icon" href="${esc(CONFIG.appUrl)}/apple-touch-icon.png">
<link rel="manifest" href="${esc(CONFIG.appUrl)}/manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="BathroomReport">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@600;700&family=Overpass:wght@400;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${esc(S())}/styles.css?v=${GUIDE_ASSET_VERSION}">
${jsonLdStr ? `<script type="application/ld+json">${jsonLdStr}</script>` : ""}
${analyticsSnippet()}
<script defer src="${esc(S())}/guide.js?v=${GUIDE_ASSET_VERSION}"></script>
</head>
<body data-chain="${esc(chain || "")}" data-locid="${esc(locId || "")}" data-pagetype="${esc(pageType || "")}">
<header class="bar"><div class="wrap">
<a class="brand" href="${esc(homeUrl())}" aria-label="${esc(CONFIG.siteName)} guide home"><img src="${esc(CONFIG.appUrl)}/logo.png" width="30" height="30" alt=""><b>BATHROOM <i>REPORT</i></b></a>
<a class="bar-pill" href="${esc(CONFIG.appUrl)}/?utm_source=guide&utm_medium=organic&utm_campaign=guide_header">Open the map</a>
</div></header>
<main class="wrap">
${withPhoneAside(body)}
<p class="sources">Some places and details are from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL). <a href="/data.html">Where our information comes from</a>.</p>
</main>
${nowBar ? `<a class="cta now-bar" href="${esc(nowBar)}">Find me the closest bathroom</a>` : ""}
</body>
</html>`;
}
// Bumped whenever STYLES or GUIDE_JS change, so phones holding the old file in cache get the new one.
const GUIDE_ASSET_VERSION = "9";

/* ============================================================
 * HOURS ON THE PAGE — the open/closed verdict is worked out in the visitor's browser (guide.js),
 * never baked into the HTML: pages are rebuilt nightly, so a baked "Open now" would be wrong
 * most of the day. The HTML carries the hours and the place's time zone; with no time zone the
 * page shows the hours and gives no verdict, except "24 hours", which holds everywhere.
 *
 * The rules and the time zone come from hours.js, the same file the app uses: the zone is worked out
 * here from the place's position, and the open/closed part is copied into guide.js. Right beside a zone
 * boundary there is no zone, so no timed verdict rather than a guessed one.
 * ==========================================================*/
const BRHours = require("./hours.js");
const HOURS_JS = fs.readFileSync(path.join(__dirname, "hours.js"), "utf8").replace(/\/\*ZONES\*\/[\s\S]*?\/\*END\*\//, "var GRID = null;").replace(/^\/\*[\s\S]*?\*\/\n/, "/* The rules below are hours.js, shared with the app. */\n");
const tzFor = (l) => BRHours.zoneAt(l.lat, l.lng);
// "24" | "closed" | "HHMM-HHMM" | "solar" for one code; per-day as seven comma-separated codes Mon..Sun.
function hoursAttr(l) {
  if (l.perDay) return DAY_ORDER.map((d) => (l.perDay[d] == null ? "" : String(l.perDay[d]))).join(",");
  if (l.hrsCode) return l.hrsCode;
  return l.hours === "24/7" ? "24" : "";
}
/* is24 says what the hours field reads; known24 says it was read for this store. 1,191 stores carry
 * their chain's usual 24 hours, and told Google "Open 24 hours" while the page said "not confirmed". */
const known24 = (l) => Boolean(is24(l)) && !l.hoursAssumed;
const is24 = (l) => l.hours === "24/7" || l.hrsCode === "24" || (l.perDay && DAY_ORDER.every((d) => l.perDay[d] === "24"));
// The status line, as the HTML ships it: hours only, neutral dot. guide.js fills in the verdict.
function statusHtml(l, { short } = {}) {
  const txt = is24(l) ? "Open 24 hours" : (hoursKnownText(l) || "Hours unknown");
  const word = is24(l) && !l.hoursAssumed ? "Open 24 hours" : "";
  const shown = short && l.perDay ? "" : txt;
  return `<span class="status${word ? " is-open" : ""}" data-h="${esc(hoursAttr(l))}" data-z="${esc(tzFor(l))}"${l.hoursAssumed ? ' data-a="1"' : ""}>` +
    `<span class="word">${esc(word)}</span><span class="hrs">${esc(word ? (l.hoursAssumed ? "unconfirmed" : "") : shown)}</span></span>`;
}
function ratingPill(l) {
  if (l.rating != null && l.ratingCount > 0) {
    const band = l.rating >= 4 ? "clean" : l.rating < 3 ? "rough" : "";
    return `<span class="pill ${band}" aria-label="Bathroom rated ${l.rating.toFixed(1)} out of 5, ${ratingLabel(l.rating)}">${l.rating.toFixed(1)}★</span>`;
  }
  return `<span class="pill none">Unrated</span>`;
}
const colorVars = (l) => `--c:${esc(l.color || "#6b7280")};--ct:${esc(l.textColor || "#ffffff")}`;
/* One list row, the app's list-view shape: chain dot, name, address, live status, rating. */
function rowHtml(l, { href, title, sub, side, status = true, dir = false, pill = true, nofollow = false, note = "" } = {}) {
  /* dir: a Directions button beside the row, so a list on a city or highway page is one tap from
   * Google to navigating. A sibling of the row link, never inside it (no nested links). */
  const geo = dir && Number.isFinite(l.lat) && Number.isFinite(l.lng);
  return `<li><a class="row"${nofollow ? ' rel="nofollow"' : ""} href="${esc(href || locUrl(l))}"><i class="row-dot" style="--c:${esc(l.color || "#6b7280")}"></i>` +
    `<span class="row-main"><b>${esc(title || l.chain)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}${status ? statusHtml(l, { short: true }) : ""}${note ? `<small>${esc(note)}</small>` : ""}</span>` +
    (pill || l.ratingCount > 0 || side ? `<span class="row-side">${pill || l.ratingCount > 0 ? ratingPill(l) : ""}${side ? `<small>${esc(side)}</small>` : ""}</span>` : "") + `</a>` +
    (geo ? `<a class="row-dir cta-dir" data-lat="${l.lat}" data-lng="${l.lng}" data-chain="${esc(l.chain)}" href="${esc(`https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}`)}" aria-label="${esc(`Directions to ${title || l.chain}${sub ? ", " + sub : ""}`)}"><span aria-hidden="true">🧭</span><small>Go</small></a>` : "") +
    `</li>`;
}

/* Runs on every guide page (guide/guide.js). Fills each .status with the verdict for the place's
 * own time zone, wires the "Open now" filter on lists and the Share button on store pages.
 * Same rules as the app: unknown hours are never shown as open or closed and are never hidden by
 * Open now; usual-hours-only places say "Store likely open"; overnight hours count from the day
 * they start, so 10 PM - 2 AM on Friday is still open at 1 AM Saturday. */
const GUIDE_JS = `  /* Directions on a store page open the same maps app the app itself would: the one the visitor
   * picked in the app (same site, so its saved choice is readable here), else Apple Maps on Apple
   * devices and Google Maps elsewhere. The href is a Google Maps link for anyone without JS. */
  document.addEventListener('click', function(e){
    var d = e.target.closest && e.target.closest('a.cta-dir');
    if(!d) return;
    var lat = d.dataset.lat, lng = d.dataset.lng, app = '';
    try { app = localStorage.getItem('preferredNavApp') || ''; } catch(err) {}
    if(!app){
      var ua = navigator.userAgent || '';
      app = (/iPhone|iPad|iPod|Macintosh/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)) ? 'apple' : 'google';
    }
    var url = app === 'waze' ? 'https://www.waze.com/ul?ll=' + lat + ',' + lng + '&navigate=yes'
      : app === 'apple' ? 'https://maps.apple.com/?daddr=' + lat + ',' + lng
      : 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng;
    d.href = url;
    var chain = d.dataset.chain || document.body.dataset.chain || '';
    var where = d.classList.contains('row-dir') ? 'list' : 'page';
    if(window.gtag) gtag('event','directions_open',{chain:chain,page_type:document.body.dataset.pagetype || 'location',nav_app:app,source:'guide',placement:where});
    if(window.clarity) clarity('event','guide_directions');
  });
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a.cta');
    if(!a) return;
    var chain = document.body.dataset.chain || '';
    var pageType = document.body.dataset.pagetype || '';
    if(window.gtag) gtag('event','guide_cta_click',{chain:chain,page_type:pageType,cta:a.dataset.cta||(a.classList.contains('now-bar')?'now_bar':'')});
    if(window.clarity){
      clarity('set','chain',chain);
      clarity('set','page_type',pageType);
      clarity('event','guide_cta_click');
    }
  });
(function(){
function t12(v){var h=Math.floor(v/100)%24,m=v%100;return (h%12||12)+':'+(m<10?'0':'')+m+' '+(h<12?'AM':'PM');}
/* h is one code, or seven for Mon..Sun; the date and time are the place's own. */
function codeAt(h,at,off){return h.indexOf(',')<0?h:h.split(',')[(at.day+13+off)%7];}
function verdict(h,tz){
  if(!h)return {open:null};
  if(h==='24')return {open:true,allDay:true};
  if(!tz)return {open:null};
  var at=BRHours.clock(tz,Date.now()),v=BRHours.verdict(function(off){return codeAt(h,at,off);},at);
  if(v.open===true)return {open:true,allDay:v.code==='24',until:v.until!=null?t12(v.until):''};
  if(v.open===false)return {open:false,todayClosed:v.code==='closed',next:v.opens!=null?t12(v.opens):''};
  return {open:null};
}
function todayText(h,tz){
  if(h.indexOf(',')<0)return '';
  if(!tz)return '';
  var c=codeAt(h,BRHours.clock(tz,Date.now()),0);
  if(!c)return 'Hours unknown today';
  if(c==='24')return 'Open 24 hours today';
  if(c==='closed')return 'Closed today';
  var s=BRHours.span(c);return s?'Today '+t12(s.o)+' \\u2013 '+t12(s.c):'';
}
var counts={open:0};
document.querySelectorAll('.status[data-h]').forEach(function(el){
  var h=el.getAttribute('data-h')||'',tz=el.getAttribute('data-z')||'',assumed=el.getAttribute('data-a')==='1';
  var v=verdict(h,tz),w=el.querySelector('.word'),hr=el.querySelector('.hrs');
  el.classList.remove('is-open','is-shut','is-likely');
  var li=el.closest('li');
  if(v.open===true){
    el.classList.add(assumed?'is-likely':'is-open');
    w.textContent=assumed?'Store likely open':(v.allDay?'Open 24 hours':'Open now');
    hr.textContent=assumed?'hours unconfirmed':(v.until?'until '+v.until:'');
    counts.open++;
    if(li)li.setAttribute('data-open','1');
  }else if(v.open===false){
    el.classList.add('is-shut');w.textContent='Closed now';
    hr.textContent=v.todayClosed?'closed today':(v.next?'opens '+v.next:'');
    if(li)li.setAttribute('data-open','0');
  }else{
    var tt=todayText(h,tz);
    if(tt&&hr)hr.textContent=tt;
    if(!hr.textContent)hr.textContent=h?'Hours listed':'Hours unknown';
    if(li)li.setAttribute('data-open','?');
  }
  var cell=document.getElementById('open-cell');
  if(cell&&el.closest('.place')){
    var cv=cell.querySelector('.v');cell.classList.remove('blank');
    if(v.open===true){cv.textContent=assumed?'Likely':(v.allDay?'24 hrs':'Open');cv.className='v '+(assumed?'warn':'good');}
    else if(v.open===false){cv.textContent='Closed';cv.className='v bad';}
    else{cv.textContent='\\u2014';cv.className='v';cell.classList.add('blank');}
  }
});
/* Open now: hides what is known to be closed. Unknown hours stay, as in the app. */
document.querySelectorAll('[data-filter-open]').forEach(function(btn){
  var list=document.getElementById(btn.getAttribute('data-filter-open'));if(!list)return;
  var items=list.querySelectorAll('li');var n=0;items.forEach(function(li){if(li.getAttribute('data-open')==='1')n++;});
  var c=btn.querySelector('.n');if(c)c.textContent='('+n+')';
  btn.hidden=false;
  btn.addEventListener('click',function(){
    var on=btn.getAttribute('aria-pressed')!=='true';btn.setAttribute('aria-pressed',on?'true':'false');
    var shown=0;items.forEach(function(li){var hide=on&&li.getAttribute('data-open')==='0';li.hidden=hide;if(!hide)shown++;});
    var e=document.getElementById(btn.getAttribute('data-filter-open')+'-empty');if(e)e.hidden=!(on&&shown===0);
    if(window.gtag)gtag('event','guide_open_now',{on:on,page_type:document.body.dataset.pagetype||''});
  });
});
var sh=document.getElementById('share-btn');
if(sh)sh.addEventListener('click',function(){
  var url=location.href.split('?')[0].split('#')[0];
  var data={title:sh.dataset.shareTitle||document.title,text:sh.dataset.shareText||'',url:url};
  var label=sh.innerHTML;
  if(navigator.share){navigator.share(data).catch(function(){});}
  else if(navigator.clipboard){navigator.clipboard.writeText((data.text?data.text+' ':'')+url).then(function(){sh.textContent='Link copied';setTimeout(function(){sh.innerHTML=label;},2000);});}
  if(window.gtag)gtag('event','share',{source:'guide',page_type:document.body.dataset.pagetype||'location'});
});
})();
/* Visits and the home-screen bar. Shares the app's localStorage keys (same site), so a visitor
 * from Google who later opens the app is one person, and the bar never shows more often than
 * the app's own: ✕ snoozes it 14 days, three ✕ and it stops for good, once per visit at most,
 * and only after a Directions tap has just worked. */
(function(){
  function get(k){ try { return localStorage.getItem(k); } catch(e) { return null; } }
  function set(k, v){ try { localStorage.setItem(k, v); } catch(e) {} }
  function ev(n, p){ if(window.gtag) gtag('event', n, p); }
  var standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  /* Opened from a home-screen icon saved on a guide page (iPhone keeps the page's own address):
   * go to the map, which is what the icon is for. A guide page reached by a link is left alone. */
  if(standalone && !document.referrer && history.length <= 1){ location.replace('/?utm_source=homescreen&utm_medium=guide_icon'); return; }
  try {
    if(!sessionStorage.getItem('br_visit_counted')){
      sessionStorage.setItem('br_visit_counted', '1');
      var visits = Number(get('br_visits') || 0) + 1; set('br_visits', String(visits));
      var now = Date.now(), last = Number(get('br_last_seen') || 0);
      if(!get('br_first_seen')) set('br_first_seen', String(now));
      set('br_last_seen', String(now));
      if(visits >= 2){
        var d = last ? (now - last) / 864e5 : -1;
        var gap = d < 0 ? 'unknown' : d < 1 ? 'same day' : d < 2 ? '1 day' : d < 8 ? '2-7 days' : d < 31 ? '8-30 days' : '31+ days';
        ev('return_visit', { gap: gap, visit_n: visits >= 10 ? '10+' : String(visits), where: 'guide', installed: standalone ? 'yes' : 'no' });
      }
    }
  } catch(e) {}

  var deferred = null;
  window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', function(){ set('br_install_done', '1'); ev('install_prompt', { action: 'installed', reason: 'guide_after_directions' }); });
  function blocked(){
    return standalone || get('br_install_done') === '1' || Number(get('br_install_dismissals') || 0) >= 3
      || Date.now() < Number(get('br_install_snooze_until') || 0);
  }
  var pendingAt = 0, shown = false, picked = null;
  /* Remember what they went to: on a store page, the page itself; from a list row, that row's
   * store page. That's what "send it" shares. */
  document.addEventListener('click', function(e){
    var d = e.target.closest && e.target.closest('a.cta-dir');
    if(!d) return;
    pendingAt = Date.now();
    var row = d.parentNode && d.parentNode.querySelector && d.parentNode.querySelector('a.row');
    var sb = document.getElementById('share-btn');
    var nm = row && row.querySelector('b'), sub = row && row.querySelector('small');
    picked = row ? { url: row.href, title: 'Bathroom: ' + (nm ? nm.textContent : '') + (sub ? ', ' + sub.textContent : '') }
      : { url: location.href.split('?')[0].split('#')[0], title: (sb && document.body.dataset.pagetype === 'location' && sb.dataset.shareTitle) || document.title };
  }, true);
  /* One prompt per visit after Directions: "send it" or "home screen", never both. They take
   * turns by visit; whichever is snoozed or done steps aside for the other. */
  var canShare = !!(navigator.share || navigator.clipboard);
  function shareBlocked(){ return !canShare || Date.now() < Number(get('br_share_prompt_snooze_until') || 0); }
  function showShare(){
    var bar = document.createElement('div');
    bar.className = 'a2hs'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Send this to someone');
    bar.innerHTML = '<span class="a2hs-ico" aria-hidden="true">\ud83d\udce4</span>'
      + '<span class="a2hs-msg"><b>Found it?</b><br><span>Send it to whoever\u2019s with you.</span></span>'
      + '<button type="button" class="a2hs-go share">Send</button>'
      + '<button type="button" class="a2hs-x" aria-label="Not now">\u2715</button>';
    document.body.appendChild(bar); document.body.classList.add('has-a2hs');
    var pt = document.body.dataset.pagetype || '';
    ev('share_prompt', { action: 'shown', page_type: pt });
    function close(){ bar.remove(); document.body.classList.remove('has-a2hs'); }
    bar.querySelector('.a2hs-go').addEventListener('click', function(){
      var p = picked || { url: location.href.split('?')[0], title: document.title };
      var data = { title: p.title, text: p.title + ' \u2014 directions, hours and the nearest backups:', url: p.url };
      close();
      if(navigator.share){
        navigator.share(data).then(function(){ ev('share_prompt', { action: 'shared', page_type: pt }); }, function(){ ev('share_prompt', { action: 'cancelled', page_type: pt }); });
      } else {
        navigator.clipboard.writeText(data.text + ' ' + data.url).then(function(){ ev('share_prompt', { action: 'copied', page_type: pt }); });
      }
      ev('share', { source: 'guide_prompt', page_type: pt });
    });
    bar.querySelector('.a2hs-x').addEventListener('click', function(){
      close(); set('br_share_prompt_snooze_until', String(Date.now() + 14 * 864e5));
      ev('share_prompt', { action: 'dismissed', page_type: pt });
    });
  }
  function show(){
    if(shown) return;
    if(!(window.matchMedia && matchMedia('(pointer: coarse)').matches)) return; // phones and tablets only
    var inst = !blocked(), shr = !shareBlocked();
    if(!inst && !shr) return;
    shown = true;
    var turn = Number(get('br_visits') || 1) % 2 === 0 ? 'share' : 'install';
    if(shr && (!inst || turn === 'share')){ showShare(); return; }
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    var bar = document.createElement('div');
    bar.className = 'a2hs'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Add to home screen');
    var msg = deferred ? 'Keep the map on your home screen.'
      : ios ? 'Tap <b>Share</b> \u2b06\ufe0f, then <b>Add to Home Screen</b>.'
      : 'In the browser menu \u22ee, choose <b>Add to Home screen</b> or <b>Install app</b>.';
    bar.innerHTML = '<span class="a2hs-ico" aria-hidden="true">\ud83d\udebb</span>'
      + '<span class="a2hs-msg"><b>Next time, one tap.</b><br><span>' + msg + '</span></span>'
      + (deferred ? '<button type="button" class="a2hs-go">Install</button>' : '')
      + '<button type="button" class="a2hs-x" aria-label="Not now">\u2715</button>';
    document.body.appendChild(bar); document.body.classList.add('has-a2hs');
    ev('install_prompt', { action: 'shown', reason: 'guide_after_directions', page_type: document.body.dataset.pagetype || '' });
    function close(){ bar.remove(); document.body.classList.remove('has-a2hs'); }
    var go = bar.querySelector('.a2hs-go');
    if(go) go.addEventListener('click', function(){
      var p = deferred; deferred = null; close();
      p.prompt(); p.userChoice.then(function(c){
        var ok = c && c.outcome === 'accepted'; if(ok) set('br_install_done', '1');
        ev('install_prompt', { action: ok ? 'accepted' : 'native_dismissed', reason: 'guide_after_directions' });
      });
    });
    bar.querySelector('.a2hs-x').addEventListener('click', function(){
      close();
      var n = Number(get('br_install_dismissals') || 0) + 1;
      set('br_install_dismissals', String(n)); set('br_install_snooze_until', String(Date.now() + 14 * 864e5));
      ev('install_prompt', { action: 'dismissed', reason: 'guide_after_directions', times: n });
    });
  }
  function back(){
    if(document.visibilityState !== 'visible' || !pendingAt) return;
    if(Date.now() - pendingAt < 3 * 3600e3){ pendingAt = 0; setTimeout(show, 1200); }
  }
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', function(e){ if(e.persisted) back(); });
})();
`;

/* Shown on computers only (CSS hides it under 900px): someone who found a page at home or work
 * gets the app onto their phone. The QR is a static file copied in from qr-guide.svg. */
const PHONE_ASIDE = () => `<aside class="phone-aside" aria-label="Get it on your phone">
<img src="${esc(S())}/qr.svg" width="120" height="120" alt="QR code that opens bathroomreport.app on your phone" loading="lazy">
<div><p class="section-label">Best on your phone</p>
<p>Scan to open ${esc(CONFIG.siteName)} on your phone, then add it to your home screen. Free, no app store, no account.</p>
<p class="phone-how"><b>iPhone:</b> Safari &rarr; Share &rarr; Add to Home Screen. <b>Android:</b> Chrome &rarr; &#8942; &rarr; Add to Home screen.</p></div>
</aside>`;

/* The top of guide.js: what used to sit in every page (see slim). Analytics first, so everything below
 * can report; skipped when a page saved in the browser still carries its own copy. */
function guideStartJs() {
  const ga = CONFIG.ga4Id, cl = CONFIG.clarityProjectId;
  let js = `try{if(localStorage.getItem('brNoStats')==='1')window['ga-disable-'+${scriptJson(ga || "")}]=window.brNoStats=true}catch(e){}   // our own devices (FlushPanel sets it)
`;
  if (ga) js += `if(!window.gtag){
  window.dataLayer=window.dataLayer||[];
  window.gtag=function(){dataLayer.push(arguments);};
  gtag('js',new Date());gtag('config',${scriptJson(ga)});
  (function(s){s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id='+${scriptJson(ga)};document.head.appendChild(s);})(document.createElement('script'));
}
`;
  if (cl) js += `if(!window.clarity&&!window.brNoStats){
  window.clarity=function(){(window.clarity.q=window.clarity.q||[]).push(arguments);};
  (function(s){s.async=true;s.src='https://www.clarity.ms/tag/'+${scriptJson(cl)};document.head.appendChild(s);})(document.createElement('script'));
}
`;
  js += `if(window.matchMedia&&matchMedia('(min-width:900px)').matches&&!document.querySelector('.phone-aside')){
  var feet=document.querySelectorAll('main .foot'),foot=feet[feet.length-1],main=document.querySelector('main');
  if(foot)foot.insertAdjacentHTML('beforebegin',${scriptJson(PHONE_ASIDE().split(CONFIG.baseUrl + "/").join("/"))});
  else if(main)main.insertAdjacentHTML('beforeend',${scriptJson(PHONE_ASIDE().split(CONFIG.baseUrl + "/").join("/"))});
}
`;
  return js;
}
/* The whole site against GitHub Pages' limit (1 GB published; counted here as 1,000 MB). Written to
 * guide/size.json for the numbers dashboard. Past the stop the run fails before anything is committed,
 * and GitHub emails the owner: better a day-old guide than a site that will not publish. */
const SIZE_WARN_MB = 850, SIZE_STOP_MB = 950, SIZE_LIMIT_MB = 1000;
function checkSiteSize(root) {
  let bytes = 0, files = 0, guide = 0;
  let left = new Set();   // in the repository, not on the site
  try { left = new Set(fs.readFileSync(path.join(__dirname, "tools", "not-published.txt"), "utf8").split("\n").filter((l) => l && l[0] !== "#")); } catch (e) { /* count everything */ }
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const p = path.join(dir, e.name);
      if (left.has(path.relative(root, p).split(path.sep).join("/"))) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { const n = fs.statSync(p).size; bytes += n; files++; if (path.relative(root, p).startsWith(CONFIG.sectionPath + path.sep)) guide += n; }
    }
  };
  walk(root);
  const mb = Math.round(bytes / 1e6);
  writeFile(path.join(CONFIG.sectionPath, "size.json"), JSON.stringify({ mb, guideMb: Math.round(guide / 1e6), files, warn: SIZE_WARN_MB, stop: SIZE_STOP_MB, limit: SIZE_LIMIT_MB }));
  console.log(`Site size: ${mb} MB of ${SIZE_LIMIT_MB} (${files} files, guide ${Math.round(guide / 1e6)} MB)`);
  if (mb >= SIZE_STOP_MB) { console.error(`::error::Site is ${mb} MB; GitHub Pages allows ${SIZE_LIMIT_MB}. Nothing was published. Trim the guide or move it before adding more.`); return false; }
  if (mb >= SIZE_WARN_MB) console.warn(`::warning::Site is ${mb} MB of GitHub Pages' ${SIZE_LIMIT_MB}. Publishing stops at ${SIZE_STOP_MB}.`);
  return true;
}

// Just above the page's footer links, or at the end when a page has none.
function withPhoneAside(body) {
  const i = body.lastIndexOf('<div class="foot"');
  return i < 0 ? body + PHONE_ASIDE() : body.slice(0, i) + PHONE_ASIDE() + "\n" + body.slice(i);
}

/* ============================================================
 * NEARBY  — the other bathrooms around each page
 *
 * A search visitor who lands on one store page and finds it closed, unrated or out of the way
 * had nowhere to go but back to Google. Each page now lists the closest other places that have
 * pages (any chain), with distance and rating. Two jobs: the visitor gets a next option, and
 * every page links to its neighbours, which is how a crawler finds the 18k+ pages that the
 * chain index alone buries several clicks deep.
 *
 * Built once per run with a quarter-degree grid, so 75k pages cost a few seconds, not O(n²).
 * ==========================================================*/
const NEARBY_COUNT = 6;
const NEARBY_MAX_MI = 15;
let NEARBY_GRID = null;
function milesBetween(a, b) {
  const R = 3958.8, toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const gridKey = (la, ln) => la + "," + ln;
function buildNearbyGrid(locations) {
  NEARBY_GRID = new Map();
  for (const l of locations) {
    const k = gridKey(Math.floor(l.lat * 4), Math.floor(l.lng * 4));
    (NEARBY_GRID.get(k) || NEARBY_GRID.set(k, []).get(k)).push(l);
  }
}
function nearbyFor(loc) {
  if (!NEARBY_GRID) return [];
  const la = Math.floor(loc.lat * 4), ln = Math.floor(loc.lng * 4);
  const out = [];
  // 15 miles is under one cell (17 mi) of latitude; two cells each way also covers longitude
  // up to ~45°N, and the distance cap below keeps the answer exact either way.
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    for (const o of NEARBY_GRID.get(gridKey(la + i, ln + j)) || []) {
      if (o.id === loc.id) continue;
      const d = milesBetween(loc, o);
      if (d <= NEARBY_MAX_MI) out.push({ o, d });
    }
  }
  return out.sort((a, b) => a.d - b.d).slice(0, NEARBY_COUNT);
}
function nearbyHtml(loc) {
  const near = nearbyFor(loc);
  if (!near.length) return "";
  const items = near.map(({ o, d }) => rowHtml(o, {
    sub: o.street ? streetDisplay(o.street) : (o.city || ""),
    side: d < 0.1 ? "next door" : d.toFixed(1) + " mi", dir: true,
  })).join("");
  return `<h2 class="section-label">Other bathrooms nearby</h2><ul class="rows">${items}</ul>`;
}

/* ============================================================
 * CHAIN SCORES — how a chain's bathrooms rate across all its rated locations
 *
 * Most store pages are unrated. Chains are consistent, so an unrated page can honestly say how
 * the chain rates elsewhere — always as the CHAIN's number, never this store's. Weighted by each
 * store's rating count; a chain needs CHAIN_MIN_RATINGS across CHAIN_MIN_PLACES stores first.
 * The same numbers, per state, make the "Best-rated chains in <state>" list on state pages.
 * Public restrooms are not a chain and are left out.
 * ==========================================================*/
const CHAIN_MIN_RATINGS = 10, CHAIN_MIN_PLACES = 3;
const STATE_MIN_RATINGS = 5, STATE_MIN_PLACES = 2;
let CHAIN_SCORES = null;   // chainSlug -> { avg, count, places, name }
let STATE_CHAIN_SCORES = null;   // state -> chainSlug -> { avg, count, places, name }
const isPublicSlug = (slug) => /(^|-)public(-|$)/.test(slug || "") || slug === "restarea";
const CHAIN_COLOR = {};   // chainSlug -> badge colour, for lists that name a chain without a record
function buildChainScores(locations) {
  for (const l of locations) if (!CHAIN_COLOR[chainSlug(l)]) CHAIN_COLOR[chainSlug(l)] = l.color;
  const all = {}, byState = {};
  const add = (m, k, l) => { const a = m[k] || (m[k] = { sum: 0, count: 0, places: 0, name: l.chain }); a.sum += l.rating * l.ratingCount; a.count += l.ratingCount; a.places += 1; };
  for (const l of locations) {
    if (l.rating == null || !(l.ratingCount > 0)) continue;
    const slug = chainSlug(l);
    if (isPublicSlug(slug)) continue;
    add(all, slug, l);
    const st = placeState(l);
    if (STATE_NAMES[st]) add(byState[st] || (byState[st] = {}), slug, l);
  }
  const finish = (m, minR, minP) => Object.fromEntries(Object.entries(m)
    .filter(([, a]) => a.count >= minR && a.places >= minP)
    .map(([k, a]) => [k, { avg: a.sum / a.count, count: a.count, places: a.places, name: a.name }]));
  CHAIN_SCORES = finish(all, CHAIN_MIN_RATINGS, CHAIN_MIN_PLACES);
  STATE_CHAIN_SCORES = Object.fromEntries(Object.entries(byState).map(([st, m]) => [st, finish(m, STATE_MIN_RATINGS, STATE_MIN_PLACES)]));
  console.log(`Chain scores: ${Object.keys(CHAIN_SCORES).length} chains with enough ratings`);
}
const chainScoreFor = (loc) => (CHAIN_SCORES && CHAIN_SCORES[chainSlug(loc)]) || null;

/* "What we know" on each page: hours, step-free access and whether a key is needed, each stated
 * as known (with where it came from) or plainly as unknown. Unknown is never shown as yes or no. */
const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAME = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
function clock12(hhmm) {
  const h = parseInt(hhmm.slice(0, 2), 10), m = hhmm.slice(2, 4);
  if (h === 24 || h === 0) return `12:${m} AM`;
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
function spanText(v) {
  if (v === "24") return "Open 24 hours";
  if (v === "closed") return "Closed";
  const m = /^(\d{4})-(\d{4})$/.exec(String(v || ""));
  return m ? `${clock12(m[1])} – ${clock12(m[2])}` : "";
}
function hoursKnownText(loc) {
  if (loc.perDay) {
    const parts = [];
    let i = 0;
    while (i < 7) {
      const v = loc.perDay[DAY_ORDER[i]];
      let j = i;
      while (j + 1 < 7 && loc.perDay[DAY_ORDER[j + 1]] === v) j++;
      const t = v == null ? "unknown" : (spanText(v) || "");
      if (!t) return "";   // a value we can't read: say unknown rather than half a week
      parts.push(`${DAY_NAME[DAY_ORDER[i]]}${j > i ? "–" + DAY_NAME[DAY_ORDER[j]] : ""} ${t}`);
      i = j + 1;
    }
    return parts.length === 1 ? parts[0].replace(/^Mon–Sun /, "Every day: ") : parts.join("; ");
  }
  if (loc.hrsCode === "24") return "Open 24 hours";
  if (/^\d{4}-\d{4}$/.test(loc.hrsCode)) return `Every day: ${spanText(loc.hrsCode)}`;
  if (loc.hrsCode === "solar") return "Sunrise to sunset";
  return "";
}
const SOURCE_NAME = { alltheplaces: "the chain's store finder", "alltheplaces (chain store locator)": "the chain's store finder", openstreetmap_overpass: "OpenStreetMap", nyc_opendata: "NYC Open Data" };
function factDate(d) {
  const t = Date.parse(d);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
}
/* "What we know" as the place card's fact rows: hours, step-free access and getting in, each
 * stated as known (with where it came from) or plainly as unknown. Unknown is never yes or no. */
function knownFactsHtml(loc) {
  const rows = [];
  const hrs = is24(loc) ? "Open 24 hours" : hoursKnownText(loc);
  rows.push(hrs
    ? `<li><span class="i" aria-hidden="true">🕒</span><span><b>Hours</b> ${esc(hrs)}${loc.hoursAssumed ? " · usual hours, not confirmed here" : ""}${loc.seasonal ? " · seasonal, may be closed in winter" : ""}</span></li>`
    : `<li class="unknown"><span class="i" aria-hidden="true">🕒</span><span>Hours unknown${loc.seasonal ? " · seasonal" : ""}</span></li>`);
  const sf = { community: "Wheelchair accessible — confirmed by visitors", reported: "Wheelchair accessible — reported by visitors",
    yes: "Wheelchair accessible — per OpenStreetMap", limited: "Limited step-free access — per OpenStreetMap",
    no: "Not step-free — per OpenStreetMap" }[loc.stepFree];
  rows.push(sf ? `<li><span class="i" aria-hidden="true">♿</span><span>${esc(sf)}</span></li>`
    : `<li class="unknown"><span class="i" aria-hidden="true">♿</span><span>Step-free access unverified</span></li>`);
  rows.push(loc.entryReported
    ? `<li><span class="i" aria-hidden="true">🔑</span><span><b>Getting in</b> ${esc(PIN_FACT_CHIPS.access[loc.entryReported])} — reported by visitors</span></li>`
    : `<li class="unknown"><span class="i" aria-hidden="true">🔑</span><span>Key requirement unknown</span></li>`);
  if (loc.accessListed === "customer") rows.push(`<li><span class="i" aria-hidden="true">🛒</span><span>${loc.accessFromChain ? "Restroom usually for customers · not confirmed here" : "Listed as for customers"}</span></li>`);
  else if (loc.accessListed === "public") rows.push(`<li><span class="i" aria-hidden="true">🚻</span><span>Public restroom</span></li>`);
  return `<ul class="facts">${rows.join("")}</ul>`;
}
function factsNote(loc) {
  const when = factDate(loc.sourceDate);
  const src = SOURCE_NAME[loc.dataSource] || "";
  /* Two dates that used to read as one: when the source listed the place, and when somebody checked
   * the restroom. "Store details checked Dec 29" sat on stores nobody had been to. */
  const checked = loc.accessChecked && factDate(loc.accessChecked.date);
  const note = (when ? `Listed by ${src || "the source"} as of ${when}. ` : "") +
    (checked ? `Restroom access checked in person ${checked}. ` : loc.entryReported ? "" : "Nobody has confirmed restroom access here yet. ");
  return `<p class="note">${esc(note)}Unknown means nobody has confirmed it yet, not yes or no.</p>`;
}

/* A store page that knows nothing about the restroom or when the store is open: an address and buttons.
 * 3,800 of these (Dec 2026) asked Google to judge the whole guide by its emptiest pages, so they carry
 * noindex and stay out of the sitemap. They still work for anyone with the link, their links are
 * still followed, and the first hours, access fact, answer or rating puts a page back. */
const isThin = (l) => !(l.ratingCount > 0) && !l.amenities.length && !l.accessListed && !l.stepFree && !l.entryReported &&
  !l.accessChecked && !l.noRestroomReported && !is24(l) && !hoursKnownText(l);

function locationPage(loc) {
  const url = locUrl(loc);
  const addr = fullAddress(loc);
  /* Titles match what people type (Search Console, Dec 2026): a street address, or the store and
   * "bathroom". "Speedway, 351 Southern Blvd, Albany NY: bathroom, hours & access". */
  const place = [loc.street, [loc.city, loc.state].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const title = `${loc.chain}${place ? ", " + place : ""}: bathroom, hours & access`;
  /* The description leads with the answers: hours, who can use it, a real rating, then what the
   * page gives you. Search Console (Dec 2026): 30K impressions a day at ~0.2% clicks, and the old
   * text ended "Restroom access not confirmed. No ratings yet." — two non-answers. Unknown hours
   * still say so (never guessed); unknown access and a missing rating are left out, not shown as
   * yes or no, and their room goes to what the page does offer. */
  const hoursBit = known24(loc) ? "Open 24 hours" : is24(loc) ? "Usually open 24 hours, not confirmed here" : loc.hoursAssumed && hoursKnownText(loc) ? `Usual hours: ${hoursKnownText(loc)}, not confirmed here` : (hoursKnownText(loc) ? `Hours: ${hoursKnownText(loc)}` : "Hours not confirmed");
  const accessBit = loc.accessListed === "customer" ? (loc.accessFromChain ? "Restroom usually for customers. " : "Restroom for customers. ") : loc.accessListed === "public" ? "Public restroom. " : "";
  const rateBit = loc.rating != null && loc.ratingCount > 0
    ? `Bathroom rated ${loc.rating.toFixed(1)}/5 from ${loc.ratingCount} ${loc.ratingCount === 1 ? "report" : "reports"}. `
    : (() => { const cs = chainScoreFor(loc); return cs ? `${loc.chain} bathrooms average ${cs.avg.toFixed(1)}/5. ` : ""; })();
  const desc = `${loc.chain}${addr ? " at " + addr : ""}. ${hoursBit}. ${accessBit}${rateBit}One-tap directions, open-now status and the nearest backup bathrooms.`;
  const rated = loc.rating != null && loc.ratingCount > 0;
  const cs = !rated ? chainScoreFor(loc) : null;
  const open24 = known24(loc);
  /* "Live map + 3 nearby": the other places within 2 miles, the reason to open the map instead of
   * stopping at this page. Share carries the answer in the text itself, so a link sent to a group
   * chat says what it is before anyone taps it. */
  const backups = nearbyFor(loc).filter((x) => x.d <= 2).length;
  const shareTitle = `Bathroom: ${loc.chain}${loc.street ? ", " + loc.street : ""}${loc.city ? ", " + cityDisplay(loc.city) : ""}`;
  const shareText = `${shareTitle}. ${hoursBit}. Directions and the nearest backups:`;
  /* The app's answer strip: Open | Bathroom | Reports (or the chain's average when unrated). The
   * Open cell ships blank and guide.js fills it for the visitor's moment, except 24 hours. */
  const strip = `<div class="strip" role="group" aria-label="At a glance">
<div id="open-cell"${open24 ? "" : ' class="blank"'}><span class="v${open24 ? " good" : ""}">${open24 ? "24 hrs" : "—"}</span><span class="k">Open</span></div>
<div${rated ? "" : ' class="blank"'}><span class="v${rated ? (loc.rating >= 4 ? " good" : loc.rating < 3 ? " bad" : "") : ""}">${rated ? `${loc.rating.toFixed(1)}★` : "—"}</span><span class="k">${rated ? esc(ratingLabel(loc.rating)) : "Bathroom"}</span></div>
${rated ? `<div><span class="v">${loc.ratingCount}</span><span class="k">${loc.ratingCount === 1 ? "Report" : "Reports"}</span></div>`
  : cs ? `<div><span class="v">${cs.avg.toFixed(1)}★</span><span class="k">Chain avg</span></div>`
  : `<div class="blank"><span class="v">0</span><span class="k">Reports</span></div>`}
</div>`;
  const hasGeo = Number.isFinite(loc.lat) && Number.isFinite(loc.lng);
  const hub = cityHubFor(loc);
  const body = `
<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · <a href="${esc(`${S()}/${chainSlug(loc)}/`)}">${esc(loc.chain)}</a>${hub ? ` · <a href="${esc(hub.url)}">${esc(hub.name)}</a>` : ""}</nav>
<article class="place">
  <h1 class="place-title"><span class="chain-badge" style="${colorVars(loc)}">${esc(loc.chain)}</span><span class="place-kicker">Bathroom${loc.city ? " in " + esc(cityDisplay(loc.city)) : ""}</span></h1>
  ${strip}
  <p class="place-addr">${esc(addr || "Address on file")}</p>
  ${statusHtml(loc)}
  ${loc.outOfOrder ? `<p class="warnbox">⚠ Recently reported out of order</p>` : ""}
  ${loc.noRestroomReported ? `<p class="warnbox">Visitors report there may be no public restroom here. Check the live map before you go.</p>` : ""}
  <div class="actions">
    ${hasGeo ? `<a class="btn btn-dir cta-dir" data-lat="${loc.lat}" data-lng="${loc.lng}" href="${esc(`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`)}"><span aria-hidden="true">🧭</span> Directions</a>` : ""}
    <div class="btn-sub">
      <a class="btn btn-ghost cta" data-cta="store_live" href="${esc(CONFIG.appDeepLink(loc))}">${backups ? `Live map + ${backups} nearby` : "See it on the live map"}</a>
      <button class="btn btn-ghost" id="share-btn" type="button" data-share-title="${esc(shareTitle)}" data-share-text="${esc(shareText)}">Share</button>
    </div>
  </div>
  <p class="live-note">On the live map: out-of-order alerts, ratings, and the closest open one in one tap.</p>
  ${knownFactsHtml(loc)}
  ${factsNote(loc)}
</article>
<div class="rate-row">
  <p class="rate-q"><b>${rated ? "Been here? Rate it" : "Be the first to rate it"}</b>${!rated && cs ? `${esc(loc.chain)} bathrooms average ${cs.avg.toFixed(1)} out of 5 across ${cs.count} reports.` : ""}</p>
  <div class="rate-stars" role="group" aria-label="Rate this bathroom">${[1, 2, 3, 4, 5].map((n) => `<a class="cta" data-cta="rate" href="${esc(CONFIG.appDeepLink(loc) + "&rate=" + n)}" aria-label="${n} star${n > 1 ? "s" : ""}"><span aria-hidden="true">★</span></a>`).join("")}</div>
  <p class="rate-note">No account needed. It opens the map and checks you&rsquo;re there, so ratings stay honest.</p>
</div>
${loc.amenities.length ? `<h2 class="section-label">Reported here</h2><ul class="chips">${loc.amenities.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
${nearbyHtml(loc)}
<div class="foot">${loc.updated ? `${rated ? "Last rated" : "Last updated"} ${esc(String(loc.updated))}. ` : ""}Data is community-contributed and may change.<br>
  ${hub ? `<a href="${esc(hub.url)}">All restrooms in ${esc(hub.name)}</a> &middot; ` : ""}<a href="${esc(`${S()}/${chainSlug(loc)}/`)}">More ${esc(loc.chain)} locations</a> &middot;
  <a href="https://bathroomreport.app/support.html">Keep this map free</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, jsonLdStr: jsonLd(loc, url), chain: loc.chain, locId: loc.id, pageType: "location", ogImage: ogImageFor(loc), noindex: isThin(loc) }) };
}

const CHAIN_LIST_ALL = 150;   // up to this many stores, the chain page lists each one
/* "Does Dunkin' have a public bathroom?", in words we can stand behind. A chain is only on the map if its
 * stores usually have a restroom (DATA-SOURCES.txt); who may use it is the store's call. */
function chainAnswer(chain, locs) {
  if (locs.filter((l) => l.accessListed === "customer").length > locs.length / 2)
    return `Usually yes, for customers. Most ${chain} locations have a restroom, but each one sets its own rules, so you may need to buy something or ask for a key. We haven\u2019t confirmed every location.`;
  return `Usually yes. ${chain} is on this map because its locations usually have a restroom, but each one sets its own rules, and some may ask you to buy something or use a key. We haven\u2019t confirmed every location.`;
}
// What the records say, counted. Nothing here is an estimate.
function chainFacts(chain, locs) {
  const N = (n) => n.toLocaleString("en-US"), c = (f) => locs.filter(f).length, out = [];
  const known = c((l) => is24(l) || hoursKnownText(l)), all = c((l) => is24(l) && !l.hoursAssumed);
  if (all) out.push(`<b>${N(all)}</b> list 24-hour service, out of ${N(known)} with known hours`);
  const step = c((l) => l.stepFree === "yes" || l.stepFree === "community");
  if (step) out.push(`<b>${N(step)}</b> are listed as wheelchair accessible. That can mean the building, not the restroom`);
  const sh = c((l) => l.shower);
  if (sh) out.push(`<b>${N(sh)}</b> list showers`);
  const said = c((l) => l.entryReported);
  if (said) out.push(`Visitors have told us how they got in at <b>${N(said)}</b>`);
  return out.length ? `<ul class="facts">${out.map((t) => `<li><span class="i" aria-hidden="true">\u2022</span><span>${t}.</span></li>`).join("")}</ul>` : "";
}

function chainPage(chainKey, locs) {
  const chain = locs[0].chain;                       // display name from the registry
  const url = `${S()}/${chainKey}/`;                 // URL from the pinned slug
  // Answers the question people search: "does Speedway have a bathroom".
  const N = (n) => n.toLocaleString("en-US");
  const isPublic = locs.every(isPublicSite);
  const title = isPublic ? `${chain}: ${N(locs.length)} public restrooms, by town` : `Does ${chain} have a public bathroom? ${N(locs.length)} locations`;
  const ratedLocs = locs.filter((l) => l.ratingCount > 0), rated = ratedLocs.length;
  const answer = isPublic ? "" : chainAnswer(chain, locs);
  const desc = isPublic ? `${chain} at ${N(locs.length)} places, by town, with hours where known and directions. Find the closest open one.`
    : `${answer.split(". ")[0]}. ${N(locs.length)} ${chain} locations by town, with hours and directions${rated ? `, ${N(rated)} rated by visitors` : ""}.`;
  const byState = groupBy(locs, (l) => l.state || "Other");
  let sections = "";
  if (locs.length > CHAIN_LIST_ALL) {
    /* A big chain: towns, not stores. Listing every Dunkin' made one page of 3 MB that phones struggled
     * with. Each town links to its own page, which has every store there; a town too small for a page
     * links straight to its store, so nothing loses its link. */
    if (rated) sections += `<h2 class="section-label">Rated by people who stopped</h2><ul class="rows">${ratedLocs.sort((a, b) => b.ratingCount - a.ratingCount || b.rating - a.rating).slice(0, 20).map((l) =>
      rowHtml(l, { title: l.street ? streetDisplay(l.street) : l.chain, sub: `${cityDisplay(l.city || "")}${l.state ? ", " + l.state : ""}`, status: false })).join("")}</ul>`;
    const states = Object.keys(byState).sort((a, b) => (STATE_NAMES[a] || "~" + a).localeCompare(STATE_NAMES[b] || "~" + b));
    sections += `<h2 class="section-label">Pick a state</h2>` + states.map((st) => {
      const cities = PLACES && PLACES.get(st), towns = groupBy(byState[st], (l) => slugify(l.city || "") || "other");
      const links = Object.keys(towns).sort().map((k) => {
        const here = towns[k], c = cities && !here.some((l) => l.otherTown) && cities.get(k), name = here[0].city ? cityDisplay(here[0].city) : "Other";
        if (c) return `<li><a href="${esc(placesCityUrl(st, c.name))}">${esc(c.name)}</a>${here.length > 1 ? ` ${here.length}` : ""}</li>`;
        return here.map((l) => `<li><a href="${esc(locUrl(l))}">${esc(name)}${here.length > 1 && l.street ? ", " + esc(streetDisplay(l.street)) : ""}</a></li>`).join("");
      }).join("");
      return `<details class="towns"><summary><b>${esc(STATE_NAMES[st] || st)}</b> <small>${N(byState[st].length)}</small></summary><ul>${links}</ul></details>`;
    }).join("");
  } else for (const st of Object.keys(byState).sort()) {
    const byCity = groupBy(byState[st], (l) => l.city || "Other");
    sections += Object.keys(byCity).sort().map((city) => {
      // No live status here: the biggest chain pages list thousands of stores, and the city
      // pages are where the Open now view lives.
      const links = byCity[city].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1)).map((l) =>
        rowHtml(l, { title: l.street ? streetDisplay(l.street) : l.chain, sub: `${cityDisplay(city)}${l.state ? ", " + l.state : ""}`, status: false })).join("");
      return `<h2 class="section-label">${esc(cityDisplay(city))}${st !== "Other" ? ", " + esc(st) : ""}</h2><ul class="rows">${links}</ul>`;
    }).join("");
  }
  const sc = CHAIN_SCORES && CHAIN_SCORES[chainKey];
  const tilesHtml = `<ul class="tiles">
<li><a href="#list"><b>${N(locs.length)}</b> locations mapped</a></li>
${sc ? `<li><a href="#list"><b>${sc.avg.toFixed(1)}★</b> average bathroom, ${sc.count} reports</a></li>` : ""}
${rated ? `<li><a href="#list"><b>${rated}</b> rated by people who stopped</a></li>` : ""}
</ul>`;
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · Chains</nav>
<h1 class="place-title"><span class="chain-badge" style="${colorVars(locs[0])}">${esc(chain)}</span><span class="place-kicker">${isPublic ? "By town" : "Does it have a public bathroom?"}</span></h1>
<p class="lede">${isPublic ? `Every one we have mapped in ${esc(chain)}, by town.` : esc(answer)}</p>
${tilesHtml}
${chainFacts(chain, locs)}
<span id="list"></span>
${sections}<div class="foot"><a href="${esc(homeUrl())}">← All chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, chain, pageType: "chain", nowBar: `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=chain_page&utm_content=${encodeURIComponent(chainKey)}` }) };
}

/* ============================================================
 * PLACES  — city and state hubs: /guide/places/ny/ and /guide/places/ny/schenectady/
 *
 * People search "public restrooms in Schenectady", not "Stewart's Shops bathroom 81 State Rte
 * 3". The per-store pages answer a question almost nobody types; a city page answers the one
 * they do, with every chain in town on one page. It is also the page most worth linking to:
 * each store page links up to its city, each city to its state, the guide home to every state.
 *
 * A city gets a page only with PLACES_MIN_PER_CITY or more places, so no hub is a one-line page.
 * The "places" folder can't collide with a chain: chain folders come from *-locations.js names.
 * ==========================================================*/
const PLACES_MIN_PER_CITY = 2, SAME_TOWN_MI = 35;
const STATE_NAMES = {AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",
  DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",
  IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",
  MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",
  NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",
  OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",
  UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
// "SCHENECTADY" and "schenectady" are the same town; show it the way a person writes it.
const cityDisplay = (c) => /[a-z]/.test(c) && /[A-Z]/.test(c) ? c.trim() : c.trim().toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
const placeState = (l) => String(l.state || "").trim().toUpperCase();
const placesStateUrl = (st) => `${S()}/places/${st.toLowerCase()}/`;
const placesCityUrl = (st, city) => `${S()}/places/${st.toLowerCase()}/${slugify(city)}/`;
let PLACES = null;   // state -> Map(citySlug -> { name, locs })
const milesApart = (a, b) => 69 * Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180));
const isPublicSite = (l) => l.accessListed === "public" || /public|rest area|park/i.test(l.chain);
function buildPlaces(locations) {
  const byState = new Map();
  for (const l of locations) {
    const st = placeState(l);
    if (!STATE_NAMES[st] || !l.city) continue;
    const key = slugify(l.city);
    if (!key) continue;
    if (!byState.has(st)) byState.set(st, new Map());
    const cities = byState.get(st);
    if (!cities.has(key)) cities.set(key, { name: cityDisplay(l.city), locs: [] });
    cities.get(key).locs.push(l);
  }
  /* Two towns in one state can share a name (Springfield and Milton do). The page is for the one with most of
   * the stores: a store SAME_TOWN_MI or more from the middle of them is in the other town, and keeps its own page. */
  const mid = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  for (const cities of byState.values()) for (const c of cities.values()) {
    if (c.locs.length < 2) continue;
    const at = { lat: mid(c.locs.map((l) => l.lat)), lng: mid(c.locs.map((l) => l.lng)) };
    c.locs = c.locs.filter((l) => !(l.otherTown = milesApart(l, at) > SAME_TOWN_MI));
  }
  for (const cities of byState.values())
    for (const [k, c] of cities) if (c.locs.length < PLACES_MIN_PER_CITY) cities.delete(k);
  for (const [st, cities] of byState) if (!cities.size) byState.delete(st);
  // A centre for each town (mean of its places), so its page can link the towns nearest it.
  for (const cities of byState.values())
    for (const c of cities.values()) {
      const pts = c.locs.filter((l) => Number.isFinite(l.lat) && Number.isFinite(l.lng));
      c.center = pts.length ? { lat: pts.reduce((a, l) => a + l.lat, 0) / pts.length, lng: pts.reduce((a, l) => a + l.lng, 0) / pts.length } : null;
    }
  PLACES = byState;
}
/* PUBLIC SITES ON CITY PAGES. 60,000 parks, rest areas and town restrooms have a pin but no address, so
 * they get no page of their own, and "Public restrooms in Chicago" listed coffee shops. Each is placed
 * in the town its nearest listed stores belong to (up to five within SITE_NEAR_MI, closer ones counting
 * more, same state), the way a person would say where it is. It is "in and around" the town: these are
 * not city limits. */
const SITE_NEAR_MI = 3, SITE_SHOW = 10, SITE_APART_MI = 0.15, SITE_BY_STORE_MI = 0.25;
const townCount = (c) => c.locs.length + (c.sites ? c.sites.length : 0);   // what every page says a town has
const isSite = (l) => /(^|-)public(-|$)|^restarea$/.test(l.chainSlug || "");
// KEEP IN STEP WITH ACCESS_RESTRICTED in app.js: dorms, staff rooms, hotel guests' restrooms.
const SITE_RESTRICTED = /^(private|no)$|resident|student|employee|staff|faculty|guest|member|passenger|school|restricted/;
const GENERIC_NAME = /^\W*(public|men'?s|women'?s|family|unisex)?\W*(restrooms?|toilets?|bathrooms?|washrooms?|\d+)\W*$/i;
let SITE_TOWNS = {};
try { SITE_TOWNS = JSON.parse(fs.readFileSync(path.join(__dirname, "tools", "data", "site-towns.json"), "utf8")); } catch (e) { /* nearest stores only */ }
function assignSites(held) {
  const grid = new Map(), CELL = 0.05, key = (a, b) => `${a},${b}`;
  for (const [st, cities] of PLACES) for (const c of cities.values()) {
    c.sites = [];
    for (const l of c.locs) {
      const k = key(Math.floor(l.lat / CELL), Math.floor(l.lng / CELL));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ l, c, st });
    }
  }
  let placed = 0, byLine = 0;
  for (const p of held) {
    if (!isSite(p) || SITE_RESTRICTED.test(p.accessRaw) || p.hrsCode === "closed" || p.noRestroomReported) continue;
    const y = Math.floor(p.lat / CELL), x = Math.floor(p.lng / CELL), near = [];
    for (let i = -1; i <= 1; i++) for (let j = -2; j <= 2; j++) for (const e of grid.get(key(y + i, x + j)) || []) {
      if (placeState(p) && e.st !== placeState(p)) continue;
      const d = milesApart(p, e.l);
      if (d <= SITE_NEAR_MI) near.push({ d, ...e });
    }
    if (!near.length) continue;
    near.sort((a, b) => a.d - b.d);
    const votes = new Map();
    for (const e of near.slice(0, 5)) votes.set(e.c, (votes.get(e.c) || 0) + 1 / (e.d + 0.1));
    let town = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    /* The nearest stores can be over the line in the next town. Where the official boundary says so and
     * that town has a page, the restroom goes there (tools/build-site-towns.py). */
    const inTown = SITE_TOWNS[p.id] && PLACES.get(placeState(p) || near[0].st) && PLACES.get(placeState(p) || near[0].st).get(SITE_TOWNS[p.id]);
    if (inTown && inTown !== town) { town = inTown; byLine++; }
    const by = near.find((e) => e.l.street) || near[0];
    town.sites.push({ l: p, by: by.l, byD: by.d, d: milesApart(p, town.center) });
    placed++;
  }
  console.log(`Public sites on city pages: ${placed} of ${held.filter(isSite).length} placed, in ${[...PLACES.values()].reduce((n, m) => n + [...m.values()].filter((c) => c.sites.length).length, 0)} towns; ${byLine} moved to the town whose limits they are in`);
}
/* The few to list: open to the public on record, named, or with known hours first; then closest in. At
 * least SITE_APART_MI apart, or one park's ten buildings would be the whole list. */
function pickSites(sites, max) {
  const score = ({ l, d }) => (/^(yes|permissive|public)$/.test(l.accessRaw) || l.chainSlug === "restarea" ? 3 : 0) + (l.name && !GENERIC_NAME.test(l.name) ? 2 : 0) +
    (l.hrsCode || l.perDay ? 2 : 0) + (l.stepFree === "yes" || l.stepFree === "community" ? 1 : 0) + (l.ratingCount > 0 ? 4 : 0) - (l.portable ? 3 : 0) - d * 0.5;
  const out = [];
  for (const s of [...sites].sort((a, b) => score(b) - score(a) || String(a.l.id).localeCompare(String(b.l.id)))) {
    if (out.length >= max) break;
    if (out.every((o) => milesApart(o.l, s.l) >= SITE_APART_MI)) out.push(s);
  }
  return out.sort((a, b) => a.d - b.d);
}
const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
/* Said from the nearest store, a real thing with a sign, not from "the center": our center is only the
 * middle of the stores we list, which nobody could find. */
function siteWhere({ l, by, byD }) {
  const store = `${by.chain}${by.street ? ", " + streetDisplay(by.street) : ""}`;
  if (byD <= SITE_BY_STORE_MI) return `Near ${store}`;
  const a = Math.atan2((l.lng - by.lng) * Math.cos(l.lat * Math.PI / 180), l.lat - by.lat) * 180 / Math.PI;
  return `${byD.toFixed(1)} mi ${COMPASS[Math.round(((a + 360) % 360) / 45) % 8]} of ${store}`;
}
function siteRow(s) {
  const l = s.l, hours = Boolean(is24(l) || hoursKnownText(l)), open = /^(yes|permissive|public)$/.test(l.accessRaw) || l.chainSlug === "restarea";
  return rowHtml(l, { href: `${CONFIG.appLink(l)}&utm_source=guide&utm_medium=organic&utm_campaign=city_public`, nofollow: true,
    title: l.name && !GENERIC_NAME.test(l.name) ? l.name : l.portable ? "Portable restroom" : "Public restroom", sub: siteWhere(s),
    // Most have no hours: one line for both facts, instead of a status row that only says "unknown".
    status: hours, note: hours ? (open ? "Listed as public" : "Access not confirmed") : open ? "Listed as public. Hours unknown" : "Hours and access not confirmed", pill: false, dir: true });
}
// The towns nearest a town (any state, 30 miles), for "Nearby towns" links between city pages.
function nearbyTowns(st, city, max) {
  if (!city.center) return [];
  const out = [];
  for (const [st2, cities] of PLACES)
    for (const c of cities.values()) {
      if (c === city || !c.center) continue;
      const d = milesApart(city.center, c.center);
      if (d <= 30) out.push({ st: st2, c, d });
    }
  return out.sort((a, b) => a.d - b.d).slice(0, max || 8);
}
// The city hub a store page should link up to, if its city has one.
function cityHubFor(loc) {
  if (loc.otherTown) return null;                    // same name, different town
  const st = placeState(loc);
  const c = PLACES && PLACES.get(st) && PLACES.get(st).get(slugify(loc.city || ""));
  return c ? { url: placesCityUrl(st, c.name), name: c.name, st } : null;
}
const byRatingThenName = (a, b) =>
  ((b.ratingCount > 0 ? b.rating : -1) - (a.ratingCount > 0 ? a.rating : -1)) ||
  String(a.chain).localeCompare(String(b.chain)) || String(a.street).localeCompare(String(b.street));
/* City pages only, in a file of its own: bumping guide.js would give all 47,000 guide pages a new date.
 * Runs after guide.js, which has already marked each row open (1), closed (0) or unknown (?).
 * Order: open now, likely open, unknown, closed. With a position: closest first, closed still last.
 * The position is asked for only on a tap of Closest; it's used by itself only when this site already
 * has permission and they're near this town. It never leaves the page. */
const CITY_JS_VERSION = "2";
const CITY_TAIL = () => `
<style>.city-chips{flex-wrap:nowrap;overflow-x:auto;margin:0 calc(-1*max(16px,env(safe-area-inset-right))) 6px 0;padding:3px 16px 3px 0;scrollbar-width:none}.city-chips::-webkit-scrollbar{display:none}
.city-chips .chip-btn{flex:none;min-height:44px;white-space:nowrap}.city-chips .chip-btn[hidden]{display:none}#city-sort{margin:0;min-height:1.5em}#city-sort+.section-label{margin-top:10px}.row-side .mi{color:var(--ink)}</style>
<script defer src="${esc(S())}/city.js?v=${CITY_JS_VERSION}"></script>`;
const CITY_JS = `(function(){
var list=document.getElementById('every-list'),say=document.getElementById('city-sort'),empty=document.getElementById('every-list-empty');
if(!list||!say)return;
var far=+list.getAttribute('data-far')||25;
var rows=[].slice.call(list.children).map(function(li,i){
  var g=li.querySelector('.row-dir'),s=li.querySelector('.status'),o=li.getAttribute('data-open');
  return {li:li,i:i,k:li.getAttribute('data-k')||'',lat:g?+g.dataset.lat:null,lng:g?+g.dataset.lng:null,mi:null,
    rank:o==='1'?(s&&s.classList.contains('is-likely')?1:0):o==='0'?3:2};
});
var on={near:false,open:false,p:false,d:false},busy=false,btn={};
function ev(n,p){if(window.gtag)gtag('event',n,Object.assign({page_type:document.body.dataset.pagetype||'city'},p));}
function draw(msg){
  rows.sort(function(a,b){
    if(on.near)return (a.rank===3)-(b.rank===3)||(a.mi===null)-(b.mi===null)||a.mi-b.mi||a.i-b.i;
    return a.rank-b.rank||a.i-b.i;
  });
  var shown=0;
  rows.forEach(function(r){
    var hide=(on.open&&r.rank===3)||(on.p&&r.k.indexOf('p')<0)||(on.d&&r.k.indexOf('d')<0);
    r.li.hidden=hide;if(!hide)shown++;
    var t=r.li.querySelector('.mi');
    if(on.near&&r.mi!==null){
      if(!t){
        var side=r.li.querySelector('.row-side');
        if(!side){side=document.createElement('span');side.className='row-side';r.li.querySelector('.row').appendChild(side);}
        t=document.createElement('small');t.className='mi';side.insertBefore(t,side.firstChild);
      }
      t.textContent=(r.mi<0.1?'< 0.1':r.mi<10?r.mi.toFixed(1):Math.round(r.mi))+' mi';
    }else if(t)t.remove();
    list.appendChild(r.li);
  });
  if(empty)empty.hidden=shown>0;
  Object.keys(btn).forEach(function(k){btn[k].setAttribute('aria-pressed',on[k]?'true':'false');});
  var shut=rows.some(function(r){return r.rank===3&&!r.li.hidden;});
  say.textContent=msg||(on.near?'Closest first':rows.some(function(r){return r.rank<2;})?'Open places first':'Nothing here has confirmed hours showing it open right now')+(shut?', closed ones last.':'.')+(on.open&&rows.some(function(r){return r.rank===2&&!r.li.hidden;})?' Places with unknown hours stay listed.':'');
}
function place(lat,lng){
  rows.forEach(function(r){
    if(r.lat===null)return;
    var q=Math.PI/180,x=(r.lng-lng)*q*Math.cos((r.lat+lat)/2*q),y=(r.lat-lat)*q;
    r.mi=3958.8*Math.sqrt(x*x+y*y);
  });
  return Math.min.apply(null,rows.map(function(r){return r.mi===null?1e9:r.mi;}));
}
function locate(tapped){
  if(busy)return;
  if(!navigator.geolocation){if(tapped)draw('This browser can\\u2019t share a location.');return;}
  busy=true;if(tapped)say.textContent='Finding you\\u2026';
  navigator.geolocation.getCurrentPosition(function(p){
    busy=false;var d=place(p.coords.latitude,p.coords.longitude);
    if(!tapped&&d>far)return;
    on.near=true;draw(d>far?'Closest first. You look about '+Math.round(d)+' miles from here.':'');
    ev('guide_closest',{outcome:tapped?'found':'auto'});
  },function(e){
    busy=false;if(!tapped)return;
    draw(e.code===1?'Location is off for this site. Turn it on in your browser settings to sort by distance.':'Couldn\\u2019t get your location. Try again in a moment.');
    ev('guide_closest',{outcome:e.code===1?'denied':'failed'});
  },{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
}
[].slice.call(document.querySelectorAll('[data-city]')).forEach(function(b){
  var k=b.getAttribute('data-city');btn[k]=b;
  if(k==='open')b.querySelector('.n').textContent=rows.filter(function(r){return r.rank<2;}).length;
  b.hidden=false;
  b.addEventListener('click',function(){
    if(k==='near'){if(on.near){on.near=false;draw();}else locate(true);return;}
    on[k]=!on[k];draw();
    ev(k==='open'?'guide_open_now':'guide_filter',{on:on[k],filter:k==='p'?'public':k==='d'?'24h':'open'});
  });
});
draw();
if(navigator.permissions&&navigator.permissions.query)navigator.permissions.query({name:'geolocation'}).then(function(s){if(s.state==='granted')locate(false);},function(){});
})();
`;
function cityPage(st, city) {
  const url = placesCityUrl(st, city.name);
  const locs = [...city.locs].sort(byRatingThenName);
  const rated = locs.filter((l) => l.ratingCount > 0);
  const chains = [...new Set(locs.map((l) => l.chain))].sort();
  const where = `${city.name}, ${st}`;
  /* What a person deciding where to go wants first, counted from this town's own data. Each
   * town's page differs in its numbers and its lists, not just its name. */
  const all24 = locs.filter(known24);
  const pub = locs.filter(isPublicSite);
  const sites = city.sites || [], pubN = pub.length + sites.length, total = locs.length + sites.length;
  const cust = locs.filter((l) => l.accessListed === "customer").length;
  /* "Restrooms", because that is the word people type (Dec 2026: "public restroom near me" and its
   * spellings brought most clicks); "bathroom" stays in the description. The 24-hour count goes in when
   * there is one and it still fits before Google cuts the line. */
  const t24 = `Public Restrooms in ${where}: ${total} places, ${all24.length} open 24 hours`;
  const title = all24.length && t24.length <= 65 ? t24 : `Public Restrooms in ${where}: ${total} places, hours & access`;
  /* Leads with the job people search for (find one now), then the counts. */
  const desc = `Find the closest bathroom in ${where}: ${total} place${total === 1 ? "" : "s"}` +
    (all24.length ? `, ${all24.length} open 24 hours` : "") + (pubN ? `, ${pubN} public restroom${pubN === 1 ? "" : "s"}` : "") +
    `. ${chains.slice(0, 3).join(", ")}${chains.length > 3 ? " and more" : ""}, with hours and one-tap directions.`;
  /* Where this town's listings come from and when they were last checked, like the store pages'
   * "What we know" note. Grouped by source; the date is the newest check in that group. Places
   * with no recorded source or date are counted as such, never given one. */
  const bySrc = {};
  for (const l of [...locs, ...sites.map((s) => s.l)]) {
    const k = SOURCE_NAME[l.dataSource] || "";
    const g = bySrc[k] = bySrc[k] || { n: 0, latest: 0, chains: {} };
    g.n++;
    g.chains[l.chain] = (g.chains[l.chain] || 0) + 1;
    const t = Date.parse(l.sourceDate);
    if (Number.isFinite(t) && t > g.latest) g.latest = t;
  }
  const srcParts = Object.entries(bySrc).sort((a, b) => b[1].n - a[1].n).map(([k, g]) => {
    const when = g.latest ? `, as of ${factDate(new Date(g.latest).toISOString())}` : "";
    if (k) return `${g.n} from ${k}${when}`;
    const names = Object.entries(g.chains).sort((a, b) => b[1] - a[1]).map(([c]) => c);
    return `${g.n} others (${names.slice(0, 3).join(", ")}${names.length > 3 ? " and more" : ""})${when || ", date not recorded"}`;
  });
  const sourcesNote = `<p class="sources">Where this comes from: ${esc(srcParts.join("; "))}. Ratings and how-to-get-in answers come from people who stopped.</p>`;
  const nameOf = (l) => (l.name && isPublicSite(l) ? l.name : l.chain);
  const subOf = (l) => (l.street ? streetDisplay(l.street) : where);
  const near = nearbyTowns(st, city, 8);
  const nearHtml = near.length ? `<h2 class="section-label">Nearby towns</h2><ul class="rows">${near.map(({ st: s2, c, d }) =>
    `<li><a class="row row-plain" href="${esc(placesCityUrl(s2, c.name))}"><span class="row-main"><b>${esc(c.name)}, ${esc(s2)}</b><small>${townCount(c)} places</small></span><span class="row-side"><small>${Math.round(d)} mi</small></span></a></li>`).join("")}</ul>` : "";
  const nowBar = `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=city_page&utm_content=${encodeURIComponent(st.toLowerCase() + "-" + slugify(city.name))}${viewParam(locs)}`;
  /* One list (Dec 2026). The page used to open with five number boxes, a public list and a 24-hour
   * list, so on a phone the first bathroom started under the bottom button. As shipped the order is
   * parks and town restrooms, then stores; city.js puts what's open now on top, or what's closest.
   * data-k marks what the Public (p) and 24 hours (d) buttons keep. */
  const row = (l, html) => html.replace("<li>", `<li${isPublicSite(l) || l.chainSlug === "restarea" ? (known24(l) ? ' data-k="pd"' : ' data-k="p"') : known24(l) ? ' data-k="d"' : ""}>`);
  const shownSites = pickSites(sites, Math.max(0, SITE_SHOW - pub.length));
  const storeRow = (l) => row(l, rowHtml(l, { title: nameOf(l), sub: subOf(l), dir: true }));
  const items = pub.map(storeRow).join("") + shownSites.map((s) => siteRow(s).replace("<li>", `<li data-k="${known24(s.l) ? "pd" : "p"}">`)).join("") +
    locs.filter((l) => !isPublicSite(l)).map(storeRow).join("");
  const showerN = locs.filter((l) => l.shower).length;
  const showerNote = showerN && SHOWERS.has(st) ? `<p class="sources">${showerN === 1 ? "One place here lists" : `${showerN} places here list`} showers. <a href="${esc(showersUrl(st))}">Showers in ${esc(STATE_NAMES[st])}</a>.</p>` : "";
  const stores = locs.length - pub.length, shownPub = pub.length + shownSites.length, shown24 = all24.length + shownSites.filter((s) => known24(s.l)).length;
  const more = shownPub < pubN ? `${pubN - shownPub} more public restroom${pubN - shownPub === 1 ? " is" : "s are"} <a href="${esc(nowBar.replace("utm_campaign=city_page", "utm_campaign=city_public"))}">on the map</a>. ` : "";
  const publicNote = shownSites.length || more ? `<p class="sources">${more}Most public restrooms here come from OpenStreetMap and haven&rsquo;t been confirmed by a visitor, so have a backup in mind.</p>` : "";
  const lede = (pubN ? `${pubN} public restroom${pubN === 1 ? "" : "s"}${stores ? ` and ${stores} store${stores === 1 ? "" : "s"}` : ""}` : `${stores} store${stores === 1 ? "" : "s"} and stops with a restroom`) +
    (all24.length ? `, ${all24.length} open 24 hours` : "") + "." + (cust * 2 > stores ? ` ${stores === 1 ? "The store expects" : "Most stores expect"} you to be a customer.` : "");
  const chip = (key, label, n) => `<button class="chip-btn" type="button" aria-pressed="false" data-city="${key}" hidden>${label}${n === undefined ? "" : ` <span class="n">${n}</span>`}</button>`;
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · <a href="${esc(placesStateUrl(st))}">${esc(STATE_NAMES[st])}</a></nav>
<h1>Public Restrooms in ${esc(where)}</h1>
<p class="lede">${lede}</p>
<div class="filters city-chips" role="group" aria-label="Sort and filter">${chip("near", "Closest")}${chip("open", "Open now", "")}${shownPub && stores ? chip("p", "Public", shownPub) : ""}${shown24 ? chip("d", "24 hours", shown24) : ""}</div>
<p class="sources" id="city-sort" aria-live="polite"></p>
<h2 class="section-label" id="every">Restrooms in ${esc(city.name)}</h2>
<ul class="rows" id="every-list">${items}</ul>
<p class="empty" id="every-list-empty" hidden>Nothing here matches. Tap a button again to clear it.</p>
${publicNote}
${showerNote}
${sourcesNote}
${nearHtml}
<div class="foot"><a href="${esc(placesStateUrl(st))}">More cities in ${esc(STATE_NAMES[st])}</a> &middot; <a href="${esc(homeUrl())}">All chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body: body + CITY_TAIL(), pageType: "city", nowBar }) };
}
// "Best-rated chain bathrooms in <state>": the GasBuddy-style ranking, from this site's own reports.
function bestChainsHtml(st) {
  const m = STATE_CHAIN_SCORES && STATE_CHAIN_SCORES[st];
  if (!m) return "";
  const top = Object.entries(m).sort((a, b) => b[1].avg - a[1].avg || b[1].count - a[1].count).slice(0, 8);
  if (top.length < 2) return "";
  const items = top.map(([slug, a], i) => {
    const band = a.avg >= 4 ? "clean" : a.avg < 3 ? "rough" : "";
    return `<li><a class="row" href="${esc(`${S()}/${slug}/`)}"><span class="row-dot" style="--c:${esc(CHAIN_COLOR[slug] || "#6b7280")}" aria-hidden="true"></span><span class="row-main"><b>${i + 1}. ${esc(a.name)}</b><small>${a.count} reports at ${a.places} locations</small></span><span class="row-side"><span class="pill ${band}">${a.avg.toFixed(1)}★</span><small>${esc(ratingLabel(a.avg))}</small></span></a></li>`;
  }).join("");
  return `<h2 class="section-label">Best-rated chain bathrooms in ${esc(STATE_NAMES[st])}</h2><ul class="rows">${items}</ul>
<p class="sources">Ranked by average community bathroom rating. Chains need ${STATE_MIN_RATINGS}+ reports at ${STATE_MIN_PLACES}+ locations in the state to be listed.</p>`;
}
function statePage(st, cities) {
  const url = placesStateUrl(st);
  const list = [...cities.values()].sort((a, b) => townCount(b) - townCount(a) || a.name.localeCompare(b.name));
  const total = list.reduce((n, c) => n + townCount(c), 0);
  const title = `Public Restrooms in ${STATE_NAMES[st]} by City | ${CONFIG.siteName}`;
  const desc = `Clean public restrooms in ${list.length} ${STATE_NAMES[st]} cities and towns: ${total.toLocaleString("en-US")} parks, rest areas, stores and stops, with hours and directions.`;
  const items = list.sort((a, b) => a.name.localeCompare(b.name)).map((c) =>
    `<li><a class="row row-plain" href="${esc(placesCityUrl(st, c.name))}"><span class="row-main"><b>${esc(c.name)}</b></span><span class="row-side"><small>${townCount(c)} places</small></span></a></li>`).join("");
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · ${esc(STATE_NAMES[st])}</nav>
<h1>Public Restrooms in ${esc(STATE_NAMES[st])}</h1>
<p class="lede">${total.toLocaleString("en-US")} places in ${list.length} cities and towns. Pick a town to see every restroom there, best-rated first.</p>
${bestChainsHtml(st)}
<h2 class="section-label">Cities and towns</h2>
<ul class="rows">${items}</ul>
<div class="foot">${SHOWERS.has(st) ? `<a href="${esc(showersUrl(st))}">Showers in ${esc(STATE_NAMES[st])}</a> &middot; ` : ""}<a href="${esc(homeUrl())}">← All states and chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "state", nowBar: `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=state_page&utm_content=${encodeURIComponent(st.toLowerCase())}` }) };
}

function statesHtml() {
  if (!PLACES || !PLACES.size) return "";
  const items = [...PLACES.keys()].sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b])).map((st) => {
    const n = [...PLACES.get(st).values()].reduce((k, c) => k + townCount(c), 0);
    return `<li><a class="row row-plain" href="${esc(placesStateUrl(st))}"><span class="row-main"><b>${esc(STATE_NAMES[st])}</b></span><span class="row-side"><small>${n.toLocaleString("en-US")} places</small></span></a></li>`;
  }).join("");
  return `<h2 class="section-label">By state</h2><ul class="rows">${items}</ul>`;
}
function homePage(counts) {
  const url = homeUrl();
  const title = `${CONFIG.siteName} — ${CONFIG.siteTagline}`;
  const desc = CONFIG.siteTagline + " Community ratings, amenities and out-of-order alerts across major chains.";
  const links = counts.map((c) =>
    `<li><a class="row" href="${esc(`${S()}/${c.slug}/`)}"><span class="row-dot" style="--c:${esc(c.color || "#6b7280")}" aria-hidden="true"></span><span class="row-main"><b>${esc(c.name)}</b></span><span class="row-side"><small>${c.count.toLocaleString("en-US")}</small></span></a></li>`).join("");
  const hwyCount = HWY && HWY.size ? new Set([...HWY.values()].map((h) => h.num)).size : 0;
  const body = `<h1 style="margin-top:22px">${esc(CONFIG.siteTagline)}</h1>
<p class="lede">Convenience stores, travel stops, rest areas and public restrooms, with their hours, who can get in, and how clean people say they are. Free, no account.</p>
${hwyCount ? `<ul class="tiles"><li><a href="${esc(hwyHubUrl())}"><b>${hwyCount}</b> interstates: rest areas and 24-hour stops</a></li></ul>` : ""}
${SHOWERS.size ? `<ul class="rows"><li><a class="row row-plain" href="${esc(showersUrl())}"><span class="row-main"><b>Truck stop showers</b></span><span class="row-side"><small>${showerTotal().toLocaleString("en-US")} places</small></span></a></li></ul>` : ""}
${statesHtml()}
<h2 class="section-label">Chains</h2><ul class="rows">${links}</ul>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "home", nowBar: `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=guide_home` }) };
}

/* ============================================================
 * 7b. HIGHWAY PAGES — "Bathrooms along I-90 in New York"
 *
 * People search by the road they are on. A place is "along" an interstate when it is within
 * HWY_NEAR_M of the interstate's line in tools/data/us-interstates.json (Natural Earth 1:10m,
 * public domain; accurate to a few hundred metres, so the pages say "within about a mile").
 * Listed: rest areas, and stores and travel stops — not cafés or city restrooms, which near an
 * urban interstate would bury the stops a driver actually means. Ordered along the road:
 * west to east or south to north, whichever way the road runs in that state (h.eastWest).
 * ==========================================================*/
const HWY_NEAR_M = 1000, HWY_REST_NEAR_M = 2500, HWY_MIN_PLACES = 3, HWY_CELL = 0.05;
const HWY_SKIP = /^(starbucks|dunkin|bos-|nyc-|ny-public|public-)/;
let HWY = null;   // "90|NY" -> { num, st, items: [{ l, kind }] }
function buildHighways(locations, allGeo) {
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(__dirname, "tools", "data", "us-interstates.json"), "utf8")).interstates; }
  catch (e) { console.warn("Highway pages skipped: tools/data/us-interstates.json not readable"); HWY = new Map(); return; }
  const grid = new Map();   // cell -> [[num, ax, ay, bx, by]]
  const cell = (x, y) => `${Math.floor(x / HWY_CELL)},${Math.floor(y / HWY_CELL)}`;
  for (const [num, lines] of Object.entries(data)) for (const L of lines) for (let i = 1; i < L.length; i++) {
    const [ax, ay] = L[i - 1], [bx, by] = L[i];
    const pad = 0.03;
    for (let x = Math.floor((Math.min(ax, bx) - pad) / HWY_CELL); x <= Math.floor((Math.max(ax, bx) + pad) / HWY_CELL); x++)
      for (let y = Math.floor((Math.min(ay, by) - pad) / HWY_CELL); y <= Math.floor((Math.max(ay, by) + pad) / HWY_CELL); y++) {
        const k = `${x},${y}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([num, ax, ay, bx, by]);
      }
  }
  const M_PER_DEG = 111320;
  const near = (lat, lng) => {   // num -> metres, for every interstate in this point's cell
    const segs = grid.get(cell(lng, lat)); if (!segs) return null;
    const k = Math.cos(lat * Math.PI / 180), out = {};
    for (const [num, ax, ay, bx, by] of segs) {
      const px = (ax - lng) * k, py = ay - lat, qx = (bx - lng) * k, qy = by - lat, dx = qx - px, dy = qy - py;
      const L2 = dx * dx + dy * dy; let u = L2 ? -(px * dx + py * dy) / L2 : 0; u = Math.max(0, Math.min(1, u));
      const d = Math.hypot(px + u * dx, py + u * dy) * M_PER_DEG;
      if (out[num] == null || d < out[num]) out[num] = d;
    }
    return out;
  };
  HWY = new Map();
  const add = (l, kind, maxM) => {
    const st = placeState(l); if (!STATE_NAMES[st]) return;
    const d = near(l.lat, l.lng); if (!d) return;
    for (const [num, m] of Object.entries(d)) if (m <= maxM) {
      const key = `${num}|${st}`;
      if (!HWY.has(key)) HWY.set(key, { num, st, items: [] });
      HWY.get(key).items.push({ l, kind });
    }
  };
  for (const l of locations) {
    const slug = l.chainSlug || slugify(l.chain);
    if (HWY_SKIP.test(slug) || slug === "restarea") continue;
    add(l, "store", HWY_NEAR_M);
  }
  for (const l of allGeo) if ((l.chainSlug || "") === "restarea") add(l, "rest", HWY_REST_NEAR_M);
  for (const [k, h] of HWY) if (h.items.length < HWY_MIN_PLACES) HWY.delete(k);
  /* Which way to list a road. Even numbers run east-west by rule, but not everywhere: I-495 on Long
   * Island is odd and runs west to east, I-540 in Arkansas is even and runs south to north. When the
   * stops themselves spread clearly more the other way (half again as far), go by the stops. */
  let turned = 0;
  for (const h of HWY.values()) {
    const spread = (f) => { const a = h.items.map(({ l }) => f(l)), m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
    const k = Math.cos(h.items[0].l.lat * Math.PI / 180);      // one scale for the whole road, or lat leaks into ew
    const ew = spread((l) => l.lng) * k, ns = spread((l) => l.lat), even = Number.parseInt(h.num, 10) % 2 === 0;
    h.eastWest = even ? ns <= ew * 1.5 : ew > ns * 1.5;
    if (h.eastWest !== even) turned++;
  }
  console.log(`Highways listed by how the road really runs, against its number: ${turned}`);
}
/* The area a city or highway page covers, as ?view=south,west,north,east for the app, so
 * "Find the closest one open now" opens the map there instead of on the app's default (Albany).
 * Five decimals is about a metre; a little padding keeps edge pins off the screen edge. */
function viewParam(points) {
  const pts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!pts.length) return "";
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
  const pad = 0.01;
  return `&view=${[s - pad, w - pad, n + pad, e + pad].map((v) => v.toFixed(5)).join(",")}`;
}
const hwyUrl = (num, st) => `${S()}/highways/i-${String(num).toLowerCase()}/${st.toLowerCase()}/`;
const hwyHubUrl = () => `${S()}/highways/`;
// "5325 SUMMER AVE" / "1071 wayne ave" read as shouting or typos on a list; written normally here only.
const streetDisplay = (t) => (/[a-z]/.test(t) && /[A-Z]/.test(t)) ? t : String(t).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
  .replace(/\b(Us|Sr|Nw|Ne|Sw|Se)\b/g, (m) => m.toUpperCase());
function hwyHoursLabel(l) {
  if (known24(l)) return "Open 24 hours";
  if (l.hoursAssumed) return is24(l) ? "Usually open 24 hours" : "Usual hours only";
  if (l.hrsRaw) return "Hours listed";
  return "Hours unknown";
}
function highwayPage(h) {
  const url = hwyUrl(h.num, h.st);
  const road = `I-${h.num}`, where = STATE_NAMES[h.st];
  const eastWest = h.eastWest;
  const items = [...h.items].sort((a, b) => eastWest ? a.l.lng - b.l.lng : a.l.lat - b.l.lat);
  const rest = items.filter((x) => x.kind === "rest").length;
  const h24 = items.filter((x) => x.kind === "store" && hwyHoursLabel(x.l) === "Open 24 hours").length;
  const title = `Bathrooms Along ${road} in ${where} — Rest Areas, Travel Stops & 24-Hour Stores | ${CONFIG.siteName}`;
  const desc = `${items.length} places to stop along ${road} in ${where}` +
    `${rest ? `: ${rest} rest area${rest === 1 ? "" : "s"}` : ""}${h24 ? `${rest ? "," : ":"} ${h24} open 24 hours` : ""}. ` +
    `Listed ${eastWest ? "west to east" : "south to north"}, with hours and community ratings.`;
  const li = items.map(({ l, kind }) => {
    const label = kind === "rest" ? (l.name || "Rest area") : `${l.chain}`;
    const sub = kind === "rest" ? "Rest area" : `${l.street ? streetDisplay(l.street) + ", " : ""}${cityDisplay(l.city || "")}`;
    const href = kind === "rest" ? CONFIG.appLink(l) : locUrl(l);
    return rowHtml(l, { href, title: label, sub, dir: true, nofollow: kind === "rest" });
  }).join("");
  const others = [...HWY.values()].filter((x) => x.num === h.num && x.st !== h.st).sort((a, b) => STATE_NAMES[a.st].localeCompare(STATE_NAMES[b.st]));
  const otherLinks = others.length ? `<h2 class="section-label">${esc(road)} in other states</h2><ul class="rows">${others.map((x) =>
    `<li><a class="row row-plain" href="${esc(hwyUrl(x.num, x.st))}"><span class="row-main"><b>${esc(STATE_NAMES[x.st])}</b></span><span class="row-side"><small>${x.items.length} places</small></span></a></li>`).join("")}</ul>` : "";
  const nowBar = `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=highway_page&utm_content=${encodeURIComponent("i-" + h.num + "-" + h.st.toLowerCase())}${viewParam(items.map((x) => x.l))}`;
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · <a href="${esc(hwyHubUrl())}">Highways</a> · ${esc(road)}</nav>
<h1>Bathrooms Along ${esc(road)} in ${esc(where)}</h1>
<p class="lede">${items.length} places within about a mile of ${esc(road)}, ${eastWest ? "west to east" : "south to north"}. Rest areas are right on the highway; stores and travel stops are near an exit.</p>
<button class="btn btn-ghost share-trip" id="share-btn" type="button" data-share-title="${esc(`Bathroom stops along ${road} in ${where}`)}" data-share-text="${esc(`${items.length} bathroom stops along ${road} in ${where}, in order, with hours:`)}"><span aria-hidden="true">📤</span> Send these stops to your group</button>
<div class="filters"><button class="chip-btn" type="button" aria-pressed="false" data-filter-open="hwy-list" hidden>Open now <span class="n"></span></button></div>
<ul class="rows" id="hwy-list">${li}</ul>
<p class="empty" id="hwy-list-empty" hidden>Nothing here is known to be open right now. Places with unknown hours stay listed.</p>
${otherLinks}
<div class="foot"><a href="${esc(hwyHubUrl())}">All highways</a> &middot; <a href="${esc(placesStateUrl(h.st))}">${esc(where)} by city</a> &middot; <a href="${esc(homeUrl())}">Guide home</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "highway", nowBar }) };
}
function highwayHubPage() {
  const url = hwyHubUrl();
  const byNum = groupBy([...HWY.values()], (h) => h.num);
  const nums = Object.keys(byNum).sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b));
  const sections = nums.map((n) => `<h2 class="section-label">I-${esc(n)}</h2><ul class="rows">${byNum[n]
    .sort((a, b) => STATE_NAMES[a.st].localeCompare(STATE_NAMES[b.st]))
    .map((h) => `<li><a class="row row-plain" href="${esc(hwyUrl(h.num, h.st))}"><span class="row-main"><b>${esc(STATE_NAMES[h.st])}</b></span><span class="row-side"><small>${h.items.length} places</small></span></a></li>`).join("")}</ul>`).join("");
  const title = `Bathrooms Along Interstate Highways — Rest Areas & 24-Hour Stops by State | ${CONFIG.siteName}`;
  const desc = `Rest areas, travel stops and 24-hour stores along ${nums.length} US interstates, state by state.`;
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · Highways</nav>
<h1>Bathrooms Along the Interstates</h1>
<p class="lede">Pick your interstate and state to see every rest area, travel stop and store within about a mile of the road, in order.</p>
${sections}
<div class="foot"><a href="${esc(homeUrl())}">← Guide home</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "highways", nowBar: `${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=highway_hub` }) };
}

/* ============================================================
 * SHOWERS  — /guide/showers/ and one page per state (Dec 2026)
 * People were already searching "public showers near me" and landing on city pages that never
 * mention one. Listed only where the chain's own store data (or OpenStreetMap, or visitors) says that
 * store has showers. TravelCenters/Petro are absent on purpose: their site prints the same shower
 * sentence on every store page, which says nothing about any one store.
 * Price and who can use them, from the chains' own pages, Dec 30 2026:
 *   loves.com "Your Love's shower questions answered"; pilotflyingj.com/showers-faq
 * ==========================================================*/
const SHOWERS = new Map();   // state -> locations
const showersUrl = (st) => `${S()}/showers/${st ? st.toLowerCase() + "/" : ""}`;
const showerTotal = () => [...SHOWERS.values()].reduce((n, l) => n + l.length, 0);
function buildShowers(locations) {
  for (const l of locations) {
    const st = l.shower && !l.noRestroomReported && placeState(l);
    if (!st || !STATE_NAMES[st]) continue;
    if (!SHOWERS.has(st)) SHOWERS.set(st, []);
    SHOWERS.get(st).push(l);
  }
}
const showerSub = (l) => [l.street ? streetDisplay(l.street) : "", l.city ? cityDisplay(l.city) : ""].filter(Boolean).join(", ");
const showerChains = (list) => Object.entries(groupBy(list, (l) => l.chain)).sort((a, b) => b[1].length - a[1].length).map(([c]) => c);
const listAnd = (a) => a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`;
const SHOWER_HOWTO = () => `<h2 class="section-label">How it works</h2>
<ul class="facts">
<li><span class="i" aria-hidden="true">🚿</span><span><b>You don&rsquo;t have to drive a truck.</b> Love&rsquo;s and Pilot Flying J both sell showers to anyone. Ask at the counter or use their app.</span></li>
<li><span class="i" aria-hidden="true">💵</span><span><b>They cost money.</b> Pilot Flying J says about $12, and it varies by store. Truckers often shower free with fuel points.</span></li>
<li><span class="i" aria-hidden="true">📞</span><span><b>Call before a long detour.</b> The chain lists showers here, but nobody has told us if they&rsquo;re working today.</span></li>
</ul>`;
function showersStatePage(st) {
  const url = showersUrl(st), name = STATE_NAMES[st];
  const list = [...SHOWERS.get(st)].sort((a, b) => String(a.city).localeCompare(String(b.city)) || String(a.street).localeCompare(String(b.street)));
  const n = list.length, n24 = list.filter(known24).length, one = n === 1;
  // Only these two chains say, in so many words, that anyone can buy one.
  const big = listAnd(showerChains(list).filter((c) => /love|pilot/i.test(c)));
  const title = `Truck Stop Showers in ${name}: ${n} place${one ? "" : "s"}${n24 ? `, ${n24} open 24 hours` : ""}`;
  const desc = `Find a shower on the road in ${name}: ${n} travel stop${one ? "" : "s"} with showers${n24 ? `, ${n24} open 24 hours` : ""}. ${listAnd(showerChains(list).slice(0, 3))}, with addresses, hours and one-tap directions.${big ? ` ${big} sell showers to anyone.` : ""}`;
  const row = (l) => rowHtml(l, { title: l.chain, sub: showerSub(l), dir: true, pill: false }).replace("<li>", `<li${known24(l) ? ' data-k="d"' : ""}>`);
  const chip = (key, label, k) => `<button class="chip-btn" type="button" aria-pressed="false" data-city="${key}" hidden>${label}${k === undefined ? "" : ` <span class="n">${k}</span>`}</button>`;
  const others = [...SHOWERS.keys()].filter((x) => x !== st).sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b]));
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · <a href="${esc(showersUrl())}">Showers</a></nav>
<h1>Truck Stop Showers in ${esc(name)}</h1>
<p class="lede">${n} travel stop${one ? "" : "s"} with showers${n24 ? `, ${n24 === n && !one ? "all" : n24} open 24 hours` : ""}.${big ? ` At ${esc(big)}, anyone can pay for one. You don&rsquo;t need a truck.` : ""}</p>
<div class="filters city-chips" role="group" aria-label="Sort and filter">${chip("near", "Closest")}${chip("open", "Open now", "")}${n24 && n24 < n ? chip("d", "24 hours", n24) : ""}</div>
<p class="sources" id="city-sort" aria-live="polite"></p>
<h2 class="section-label" id="every">Showers in ${esc(name)}</h2>
<ul class="rows" id="every-list" data-far="150">${list.map(row).join("")}</ul>
<p class="empty" id="every-list-empty" hidden>Nothing here matches. Tap a button again to clear it.</p>
${SHOWER_HOWTO()}
<h2 class="section-label">Showers in other states</h2>
<ul class="rows">${others.map((x) => `<li><a class="row row-plain" href="${esc(showersUrl(x))}"><span class="row-main"><b>${esc(STATE_NAMES[x])}</b></span><span class="row-side"><small>${SHOWERS.get(x).length}</small></span></a></li>`).join("")}</ul>
<div class="foot"><a href="${esc(showersUrl())}">All showers</a> &middot; ${PLACES.has(st) ? `<a href="${esc(placesStateUrl(st))}">Restrooms in ${esc(name)}</a> &middot; ` : ""}<a href="${esc(homeUrl())}">Guide home</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body: body + CITY_TAIL(), pageType: "showers", nowBar: "" }) };
}
/* The national page: states to pick from, and a button that lists the nearest ten. Those come from
 * near.json, fetched only on the tap, so the page itself stays small. */
function showersHubPage() {
  const url = showersUrl(), total = showerTotal(), all = [...SHOWERS.values()].flat();
  const T = total.toLocaleString("en-US"), chains = showerChains(all);
  const title = `Public Showers Near You: ${T} truck stops with showers`;
  const desc = `Find a public shower on the road: ${T} truck stops and travel centers in ${SHOWERS.size} states. Love\u2019s and Pilot sell them to anyone. See the closest to you, with hours and one-tap directions.`;
  const states = [...SHOWERS.keys()].sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b]));
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(homeUrl())}">Guide</a> · Showers</nav>
<h1>Public Showers at Truck Stops</h1>
<p class="lede">${T} travel stops with showers in ${SHOWERS.size} states, mostly ${esc(listAnd(chains.slice(0, 2)))}, where anyone can pay for one. You don&rsquo;t need a truck.</p>
<button class="btn btn-dir" id="shower-near" type="button" style="width:100%" hidden>Find the closest showers</button>
<p class="sources" id="shower-say" aria-live="polite"></p>
<ul class="rows" id="shower-list"></ul>
<h2 class="section-label">By state</h2>
<ul class="rows">${states.map((x) => `<li><a class="row row-plain" href="${esc(showersUrl(x))}"><span class="row-main"><b>${esc(STATE_NAMES[x])}</b></span><span class="row-side"><small>${SHOWERS.get(x).length} place${SHOWERS.get(x).length === 1 ? "" : "s"}</small></span></a></li>`).join("")}</ul>
${SHOWER_HOWTO()}
<div class="foot"><a href="${esc(homeUrl())}">Guide home</a></div>
<style>#shower-near[hidden]{display:none}#shower-list{margin-top:8px}</style>
<script defer src="${esc(S())}/showers/near.js?v=1"></script>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "showers", nowBar: "" }) };
}
const showersJson = () => JSON.stringify([...SHOWERS.values()].flat().map((l) => [l.chain, showerSub(l) + ", " + placeState(l), +l.lat.toFixed(5), +l.lng.toFixed(5), locUrl(l).replace(CONFIG.baseUrl, ""), l.color, known24(l) ? 1 : 0]));
const SHOWERS_JS = `(function(){
var b=document.getElementById('shower-near'),say=document.getElementById('shower-say'),list=document.getElementById('shower-list');
if(!b||!navigator.geolocation||!window.fetch)return;
b.hidden=false;
function ev(o){if(window.gtag)gtag('event','guide_closest',{outcome:o,page_type:'showers'});}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x)e.textContent=x;return e;}
b.addEventListener('click',function(){
  b.disabled=true;say.textContent='Finding you\\u2026';
  navigator.geolocation.getCurrentPosition(function(p){
    var la=p.coords.latitude,ln=p.coords.longitude,q=Math.PI/180;
    fetch('/guide/showers/near.json').then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(d){
      d.forEach(function(r){var x=(r[3]-ln)*q*Math.cos((r[2]+la)/2*q),y=(r[2]-la)*q;r.mi=3958.8*Math.sqrt(x*x+y*y);});
      d.sort(function(a,z){return a.mi-z.mi;});
      list.textContent='';
      d.slice(0,10).forEach(function(r){
        var li=el('li'),a=el('a','row');a.href=r[4];
        var i=el('i','row-dot');i.style.setProperty('--c',r[5]);a.appendChild(i);
        var m=el('span','row-main');m.appendChild(el('b','',r[0]));m.appendChild(el('small','',r[1]));
        m.appendChild(el('small','',r[6]?'Open 24 hours':'Tap for hours'));a.appendChild(m);
        var s=el('span','row-side');s.appendChild(el('small','mi',(r.mi<10?r.mi.toFixed(1):Math.round(r.mi))+' mi'));a.appendChild(s);li.appendChild(a);
        var g=el('a','row-dir cta-dir');g.href='https://www.google.com/maps/dir/?api=1&destination='+r[2]+','+r[3];
        g.dataset.lat=r[2];g.dataset.lng=r[3];g.dataset.chain=r[0];g.setAttribute('aria-label','Directions to '+r[0]+', '+r[1]);
        var c=el('span','','\\ud83e\\udded');c.setAttribute('aria-hidden','true');g.appendChild(c);g.appendChild(el('small','','Go'));li.appendChild(g);
        list.appendChild(li);
      });
      say.textContent='The 10 closest, straight-line distance.';b.disabled=false;ev('found');
    }).catch(function(){say.textContent='Couldn\\u2019t load the list. Check your connection and try again.';b.disabled=false;ev('failed');});
  },function(e){
    b.disabled=false;
    say.textContent=e.code===1?'Location is off for this site. Turn it on in your browser settings, or pick your state below.':'Couldn\\u2019t get your location. Try again, or pick your state below.';
    ev(e.code===1?'denied':'failed');
  },{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
});
})();
`;

/* ============================================================
 * 8. BUILD  (never removes anything outside /guide/)
 * ==========================================================*/
function writeFile(rel, contents) {
  const full = path.join(CONFIG.outDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
}
const relFromUrl = (url) => url.replace(CONFIG.baseUrl + "/", "").replace(/\/$/, "");
/* LASTMOD — each sitemap entry says when that page's content last changed, so Google crawls what
 * changed first. Pages are deterministic, so a content hash tells real changes from rebuilds:
 * guide/lastmod.json keeps url-path -> [hash, date]; a page whose hash moved gets today's date. */
const PAGE_HASH = new Map();
let PREV_LASTMOD = {};
let PREV_MOVED = {};
/* MOVED PAGES — GitHub Pages cannot send a real redirect, and the guide folder is rebuilt from
 * scratch every night, so any page whose address changes (a city spelling fixed, a store renumbered,
 * a chain folder renamed) would leave its old URL a 404 that Google keeps asking for. Instead, every
 * address the guide has ever published that no longer has a page gets a tiny stub that forwards to
 * the same store's new page (matched on street number + street + city words), or to the chain's
 * page when the store is gone. An instant meta refresh plus a canonical is treated by Google as a
 * permanent redirect. guide/moved.json carries the old -> new list from one build to the next. */
const ADDR_ABBR = { street:"st", avenue:"ave", av:"ave", road:"rd", drive:"dr", boulevard:"blvd", lane:"ln",
  highway:"hwy", parkway:"pkwy", place:"pl", court:"ct", north:"n", south:"s", east:"e", west:"w",
  route:"rt", rte:"rt", turnpike:"tpke", square:"sq", terrace:"ter", circle:"cir", expressway:"expy",
  one:"1", plaza:"plz", center:"ctr", mount:"mt", saint:"st", fort:"ft" };
// Chain folders that were merged or renamed; their old store URLs look for a match in the new folder.
const FOLDER_ALIAS = { "nyc-dunkin": ["dunkin"], "bos-dunkin": ["dunkin"], "travel-centers-of-america": ["travelcenters"], "pilot": ["pilot-flying-j"] };
/* Pages whose old address was cut off or wrong ("1100", "485 4855"), so the word match below cannot
 * find the store. Old page folder -> store id. */
const MOVED_BY_ID = {
  "pilot-flying-j/2930-lenwood-road-barstow-92311-614": "pilot-osm-614",
  "loves/1100-5800": "loves-way-226285800",
  "loves/1262-2840": "loves-way-1222942840",
  "loves/485-4855-3821": "loves-node-8522473821",
  "loves/747-747-lee-road-36877-0317": "loves-node-10134120317",
  "pilot-flying-j/8221-south-us-highway-287-rhome-0351": "pilot-atp-29",
  "pilot-flying-j/7530-tn-222-stanton-0090": "pilot-atp-20",
  // These four carried the address of the Pilot across the road, so the word match would pick that one.
  "pilot-flying-j/3624-roy-messer-highway-white-pine-0111": "pilot-0111",
  "pilot-flying-j/650-carrollton-street-temple-0026": "pilot-0026",
  "pilot-flying-j/7735-oh-37-sunbury-0047": "pilot-0047",
  "pilot-flying-j/11-old-highway-70-lordsburg-0162": "pilot-0162",
  // Dec 30 2026: two pins merged into one, or a wrong address corrected.
  "buc-ees/165-state-highway-77-hillsboro-p-13": "bucees-tx-hillsboro",
  "buc-ees/170-buc-ees-boulevard-37764-m-45": "bucees-atp-45",
  "buc-ees/170-buc-ees-boulevard-37764-s-45": "bucees-atp-45",
  "dunkin/10392-fremont-pike-wm4479-perrysburg-7451": "dunkin-366278",
  "loves/1188-south-oak-street-van-2065": "loves-way-594832065",
  "loves/179-turner-turnpike-stroud-0850": "loves-atp-169",
  "maverik/3289-s-fork-bld-idaho-falls-7816": "maverik-0185",
  "maverik/509-n-2000-w-marriott-slaterville-0145": "maverik-0145",
  "nyc-starbucks/1411-6th-avenue-10019-8658": "node__12513048658",
  "sheetz/airport-road-hollymead-3340": "sheetz-atp-728",
  "sheetz/busey-road-northwest-canal-winchester-9367": "sheetz-atp-813",
  "sheetz/lackawanna-river-heritage-trail-carbondale-township-7358": "sheetz-atp-748",
  "sheetz/mclearen-road-sully-square-5351": "sheetz-atp-726",
  "sheetz/south-friendship-drive-new-concord-8225": "sheetz-774",
  "speedway/300-broadway-st-ne-minneapolis-0883": "way__131280883",
  "speedway/3201-richard-gordon-hatcher-blvd-gary-5749": "way__1037865750",
  "speedway/389-shepherdsville-6040": "node__9363968308",
  "speedway/6700-gateway-blvd-e-el-paso-8520": "way__307769114",
  "speedway/7805-brookville-rd-indianapolis-7437": "node__6277177437",
  "speedway/corporate-parkway-belvidere-7353": "way__682577349",
  "travel-centers-of-america/700-west-interstate-20-big-spring-1326": "ta-way-229301328",
  "travel-centers-of-america/8836-north-clinton-landing-road-lake-point-4879": "ta-way-38847076",
  "travelcenters/4403-tx-42-kilgore-p-39": "ta-way-378595182",
  "travelcenters/700-west-interstate-20-big-spring-1326": "ta-way-229301328",
  "travelcenters/8836-north-clinton-landing-road-lake-point-4879": "ta-way-38847076",
  "travelcenters/975-state-route-173-bloomsbury-0378": "ta-way-220547359",
  "wawa/26508-hwy-19-n-clearwater-p-32": "way-775315667",
  "stewarts/2-wellness-wy-latham-ness": "latham-loudonN",
  // Dec 31 2026: one store shown under two chain names.
  "circle-k/1016-us-hwy-15-hutchinson-wy15": "holiday-way-1507143451",
  "circle-k/102-opportunity-blvd-n-cambridge-lvdn": "holiday-way-769569591",
  "circle-k/1035-cr-e-east-vadnais-heights-east": "holiday-way-1236624627",
  "circle-k/1062-hwy-95-bullhead-city-95-2": "circlek-bullheadcity-hwy95-2",
  "circle-k/1065-diffley-rd-eagan-rd-2": "holiday-way-529038290",
  "circle-k/1077-hartman-ln-ofallon-anln": "circlek-shiloh-thouvenotln",
  "circle-k/1215-larpenteur-ave-west-roseville-west": "holiday-way-1363870802",
  "circle-k/123-7th-st-w-monticello-hstw": "holiday-way-429652313",
  "circle-k/12880-central-ave-ne-minneapolis-ne-2": "holiday-way-1230490765",
  "circle-k/1301-1st-ave-ne-little-falls-vene": "holiday-way-1102564327",
  "circle-k/13028-main-st-rogers-inst": "holiday-way-560226981",
  "circle-k/1306-cr-e-arden-hills-cre": "holiday-way-165796933",
  "circle-k/13128-balm-riverview-rd-riverview-8914": "circle-k-2707232",
  "circle-k/1325-e-wayzata-blvd-wayzata-blvd": "holiday-way-88160595",
  "circle-k/13303-bass-lake-rd-maple-grove-kerd": "holiday-way-317995635",
  "circle-k/1345-marshall-ave-saint-paul-lave": "holiday-way-307757186",
  "circle-k/137-hwy-2-w-devils-lake-wy2w": "holiday-way-1230581470",
  "circle-k/1381-greenwood-ct-shakopee-odct": "holiday-way-227034867",
  "circle-k/1408-bridge-st-s-charlevoix-ests": "holiday-node-7805320595",
  "circle-k/1428-3rd-st-nw-great-falls-stnw": "holiday-node-11209004824",
  "circle-k/14740-165th-ave-becker-have": "holiday-way-689315894",
  "circle-k/1490-w-chandler-blvd-chandler-vd-4": "circlek-chandler-wchandlerblvd-6",
  "circle-k/1502-s-12th-ave-w-virginia-avew": "holiday-node-4368642730",
  "circle-k/15066-chippendale-ave-rosemount-eave": "holiday-way-504404781",
  "circle-k/1523-s-stephenson-iron-mountain-nson": "holiday-node-7774560011",
  "circle-k/1550-w-4th-st-rush-city-thst": "holiday-way-1259558570",
  "circle-k/1569-woodlane-dr-woodbury-nedr": "holiday-way-507860906",
  "circle-k/1579-cliff-rd-eagan-ffrd": "holiday-way-528933355",
  "circle-k/1601-fox-farm-rd-great-falls-rmrd": "holiday-node-9269429408",
  "circle-k/1601-w-main-st-normal-inst": "circlek-normal-nmain-2",
  "circle-k/1617-broadway-st-ne-minneapolis-stne": "holiday-way-118402696",
  "circle-k/16255-ipava-ave-n-lakeville-aven": "holiday-way-528002425",
  "circle-k/16350-96th-ave-n-maple-grove-aven": "holiday-way-312981991",
  "circle-k/1650-diffley-rd-eagan-eyrd": "holiday-way-515404696",
  "circle-k/1715-2nd-ave-n-sauk-rapids-aven": "holiday-way-771705093",
  "circle-k/17280-kenyon-ave-lakeville-3852": "holiday-way-201711955",
  "circle-k/1800-e-county-rd-f-white-bear-lake-yrdf": "holiday-way-126856796",
  "circle-k/1846-eglin-st-rapid-city-inst": "holiday-way-780622711",
  "circle-k/1901-adams-st-mankato-msst": "holiday-way-630686589",
  "circle-k/200-57th-ave-ne-fridley-vene": "holiday-way-219848978",
  "circle-k/200-s-boundary-ave-duluth-yave": "holiday-way-1038153064",
  "circle-k/200-wabasha-st-s-saint-paul-asts": "holiday-way-168883202",
  "circle-k/2098-hwy-64-new-richmond-wy64": "holiday-way-508199343",
  "circle-k/210-n-9th-st-gladstone-thst": "holiday-way-372419031",
  "circle-k/210-s-second-st-hudson-ndst": "holiday-way-264216804",
  "circle-k/2102-como-ave-saint-paul-oave": "holiday-way-154248409",
  "circle-k/21100-kenrich-ave-lakeville-have": "holiday-way-530959633",
  "circle-k/2138-e-florence-blvd-casa-grande-vd-2": "circlek-casagrande-eflorenceblvd-3",
  "circle-k/21451-s-diamond-lake-rd-rogers-kerd": "holiday-way-102923852",
  "circle-k/215-manning-ave-n-lake-elmo-aven": "holiday-way-1043303487",
  "circle-k/2195-1st-st-s-willmar-tsts": "holiday-way-332624194",
  "circle-k/2230-birch-st-eau-claire-chst": "holiday-node-5764329947",
  "circle-k/226-s-railroad-st-eagle-river-adst": "holiday-way-331959286",
  "circle-k/2322-n-washington-ave-minneapolis-nave": "holiday-way-199807568",
  "circle-k/236-broad-st-n-prescott-dstn": "holiday-node-6087060185",
  "circle-k/2438-margaret-st-n-north-saint-paul-tstn": "holiday-way-508026535",
  "circle-k/255-e-courtney-st-rhinelander-eyst": "holiday-node-6174205019",
  "circle-k/255-triangle-ln-jordan-leln": "holiday-way-277652434",
  "circle-k/26125-hwy-169-zimmerman-y169": "holiday-way-867154875",
  "circle-k/2720-w-glendale-ave-phoenix-eave": "circlek-phoenix-wglendaleave-3",
  "circle-k/2725-campus-dr-plymouth-usdr": "holiday-way-602298969",
  "circle-k/280-mcknight-rd-s-maplewood-trds": "holiday-way-967135532",
  "circle-k/280-st-croix-trl-s-lakeland-trls": "holiday-way-264708874",
  "circle-k/2905-adlai-stevenson-dr-springfield-ondr": "circlek-springfield-stevensondr-2",
  "circle-k/2920-craig-rd-eau-claire-igrd": "holiday-way-964896404",
  "circle-k/300-11th-ave-s-hopkins-aves": "holiday-way-79873396",
  "circle-k/304-n-college-ave-saint-joseph-eave": "holiday-way-697179867",
  "circle-k/3044-holiday-ln-eagan-ayln": "holiday-way-451291450",
  "circle-k/305-s-union-ave-fergus-falls-nave": "holiday-way-996354754",
  "circle-k/3060-s-gilbert-road-chandler-road": "circlek-chandler-sgilbertrd",
  "circle-k/308-rum-river-dr-s-princeton-rdrs": "holiday-node-6530774375",
  "circle-k/311-w-haycraft-ave-coeur-dalene-tave": "holiday-way-1097424553",
  "circle-k/31373-wesley-chapel-blvd-wesley-chapel-7254": "circle-k-2707253",
  "circle-k/3175-e-union-hills-drive-phoenix-rive": "circlek-phoenix-eunionhillsdr-2",
  "circle-k/3216-e-hwy-44-rapid-city-wy44": "holiday-node-11201000469",
  "circle-k/32359-overpass-rd-wesley-chapel-7304": "circlek-wesleychapel-curleyrd",
  "circle-k/32539-mccabe-road-san-antonio-7344": "circle-k-2707343",
  "circle-k/3450-32nd-ave-s-grand-forks-aves": "holiday-way-188829558",
  "circle-k/3475-28th-ave-s-moorhead-aves": "holiday-way-599979285",
  "circle-k/35-omaha-st-rapid-city-hast": "holiday-node-11203984018",
  "circle-k/3550-cedar-ave-s-minneapolis-aves": "holiday-way-111293750",
  "circle-k/3901-eagle-creek-blvd-shakopee-blvd": "holiday-way-42963535",
  "circle-k/4005-s-washington-st-grand-forks-st-2": "holiday-node-11191693500",
  "circle-k/4200-larabee-ave-ne-saint-michael-vene": "holiday-way-553839916",
  "circle-k/435-e-main-st-rice-inst": "holiday-node-1025273500",
  "circle-k/4540-centerville-rd-white-bear-lake-lerd": "holiday-way-102923635",
  "circle-k/4595-nicols-rd-eagan-lsrd": "holiday-node-2395272480",
  "circle-k/4827-e-2nd-st-superior-ndst": "holiday-way-48488138",
  "circle-k/5101-edina-industrial-blvd-edina-blvd": "holiday-way-145292450",
  "circle-k/5317-36th-ave-n-crystal-aven": "holiday-way-761308074",
  "circle-k/5401-w-old-shakopee-rd-bloomington-eerd": "holiday-way-89060784",
  "circle-k/5651-36th-ave-s-fargo-aves": "holiday-node-11184756892",
  "circle-k/5695-hackmann-ave-ne-fridley-vene": "holiday-way-933658846",
  "circle-k/5842-st-croix-trl-north-branch-rl-2": "holiday-way-1115736498",
  "circle-k/589-northtown-dr-blaine-wndr": "holiday-node-2621544156",
  "circle-k/5901-w-bell-rd-glendale-llrd": "circlek-glendale-wbellrd-2",
  "circle-k/5945-main-st-north-branch-inst": "holiday-way-1203413805",
  "circle-k/5970-n-hwy-61-white-bear-lake-wy61": "holiday-way-694095726",
  "circle-k/5980-149th-st-apple-valley-thst": "holiday-way-528261605",
  "circle-k/600-boone-ave-n-golden-valley-aven": "holiday-way-747140203",
  "circle-k/601-coon-rapids-blvd-nw-coon-rapids-vdnw": "holiday-way-102924000",
  "circle-k/601-nw-bypass-great-falls-pass": "holiday-node-11209075893",
  "circle-k/6213-dell-rd-eden-prairie-llrd": "holiday-node-5627517140",
  "circle-k/635-main-st-s-cambridge-nsts": "holiday-way-770991793",
  "circle-k/6380-e-concord-blvd-inver-grove-heights-blvd": "holiday-way-451490070",
  "circle-k/650-50th-ave-w-alexandria-avew": "holiday-node-3187764587",
  "circle-k/6735-e-mcdowell-road-mesa-road": "circlek-mesa-npowerrd-2",
  "circle-k/700-s-hwy-65-mora-wy65": "holiday-way-578653709",
  "circle-k/7000-w-lake-st-saint-louis-park-kest": "holiday-way-509547421",
  "circle-k/7033-jorgensen-ln-s-cottage-grove-nlns": "holiday-way-1206734798",
  "circle-k/7090-21st-ave-s-lino-lakes-aves": "holiday-node-8081796484",
  "circle-k/745-grand-ave-billings-dave": "holiday-way-640310289",
  "circle-k/7461-egan-dr-savage-andr": "holiday-way-42741192",
  "circle-k/785-n-nokomis-ne-alexandria-isne": "holiday-way-1131990360",
  "circle-k/7925-wayzata-blvd-golden-valley-blvd": "holiday-way-411529916",
  "circle-k/8051-flying-cloud-dr-eden-prairie-uddr": "holiday-way-114351304",
  "circle-k/8225-moccasin-wallow-rd-parrish-7298": "circle-k-2707297",
  "circle-k/8331-normandale-blvd-bloomington-blvd": "holiday-way-228832189",
  "circle-k/8500-edinburgh-center-dr-brooklyn-park-erdr": "holiday-way-874719304",
  "circle-k/8517-jefferson-ln-n-brooklyn-park-nlnn": "holiday-way-764285128",
  "circle-k/915-s-kniss-ave-luverne-save": "holiday-way-546161826",
  "circle-k/924-us-hwy-2-w-saint-ignace-wy2w": "holiday-node-11149289634",
  "circle-k/928-n-railroad-st-eagle-river-adst": "holiday-way-328899142",
  "circle-k/9314-w-skyline-pkwy-proctor-pkwy": "holiday-way-264339180",
  "circle-k/936-e-brundage-ln-sheridan-geln": "holiday-way-208007272",
  "circle-k/9399-w-broadway-brooklyn-park-dway": "holiday-way-763960972",
  "circle-k/9444-lake-dr-columbus-kedr": "holiday-way-1315604845",
  "circle-k/965-sibley-memorial-hwy-lilydale-lhwy": "holiday-way-531594233",
  "circle-k/9933-ulysses-st-ne-blaine-stne": "holiday-way-351202067",
  "cumberland-farms/1150-paterson-hamburg-turnpike-wayne-nj-07470-1632": "circlek-wayne-hamburgtpke",
  "holiday/101-n-university-dr-fargo-6124": "circlek-fargo-nuniversitydr",
  "holiday/1106-paul-bunyan-dr-s-bemidji-6104": "circlek-bemidji-paulbunyandrs",
  "holiday/1185-s-main-sauk-centre-6447": "circlek-saukcentre-smain",
  "holiday/12290-nicollet-ave-burnsville-6412": "circlek-burnsville-nicolletave",
  "holiday/15052-dellwood-drive-north-baxter-6062": "circlek-baxter-dellwooddrn",
  "holiday/1617-northeast-broadway-street-2696": "holiday-way-118402696",
  "holiday/203-state-ave-ne-warroad-6235": "circlek-warroad-stateavene",
  "holiday/208-main-avenue-east-deer-river-0042": "circlek-deerriver-mainavee",
  "holiday/208-us-hwy-10-royalton-6463": "circlek-royalton-ushwy10",
  "holiday/300-front-street-4857": "circlek-pineriver-frontst",
  "holiday/456-w-main-st-ellsworth-6481": "circlek-ellsworth-wmainst",
  "holiday/4917-cr-77-nisswa-6166": "circlek-nisswa-cr77",
  "holiday/5310-highway-29-south-alexandria-56308-alexandria-0126": "circlek-alexandria-hwy29s",
  "holiday/5699-miller-trunk-hwy-duluth-6409": "circlek-duluth-millertrunkhwy",
  "holiday/600-boone-avenue-north-55427-0203": "holiday-way-747140203",
  "holiday/7502-state-hwy-m123-newberry-6203": "circlek-newberry-statehwym123",
  "holiday/7509-lake-dr-lino-lakes-6376": "circlek-linolakes-lakedr",
  "holiday/w274-us-highway-2-west-saint-ignace-9634": "holiday-node-11149289634",
  "mapco/1644-central-avenue-columbus-5336": "circlek-columbus-centralave",
  "quiktrip/21212-north-john-wayne-parkway-maricopa-0415": "circlek-maricopa-njohnwaynepkwy-2",
  "quiktrip/8020-east-indian-school-road-scottsdale-dale": "circlek-scottsdale-nhaydenrd-2",
  "speedway/1341-187th-lane-northeast-east-bethel-4861": "circlek-eastbethel-187thlanene",
  "speedway/2s540-illinois-route-59-warrenville-4567": "circlek-warrenville-s600rt59",
  "speedway/973-park-east-boulevard-lafayette-9755": "circlek-lafayette-parkeastblvd",
  "circle-k/17280-kenyon-ave-lakeville-nave": "holiday-way-201711955",
  "speedway/1341-187th-lane-northeast-east-bethel-4839": "circlek-eastbethel-187thlanene",
  // Dec 31 2026: one store shown under two chain names.
  "circle-k/5511-hwy-93-eau-claire-wy93": "kwiktrip-1956",
  "mapco/973-rome-road-calhoun-9241": "circlek-calhoun-hwy53eastse",
  "plaid-pantry/portland-or-portland-2225": "plaidpantry-node-3721215312",
  "racetrac/jimmy-lee-smith-parkway-hiram-0275": "racetrac-4597-jimmy-lee-smith-parkway-hiram-ga-30141",
  "speedway/5951-willow-brook-road-roscoe-9526": "way__832389513",
  // Dec 31 2026: one store shown under two chain names.
  "caseys/1552-east-jackson-street-macomb-5423": "caseys-way-558035423",
  "caseys/5795-osage-beach-parkway-osage-beach-9517": "caseys-way-570570409",
  "speedway/311-queen-city-ave-manchester-8497": "way__834208571",
  "speedway/7881-connelly-pkwy-savage-8385": "node__12478743033",
};
const slugTokens = (slug) => slug.replace(/-[^-]+$/, "").split("-").filter(Boolean).map((t) => ADDR_ABBR[t] || t);
function writeMovedStubs(locations) {
  const section = CONFIG.sectionPath;
  const live = (rel) => fs.existsSync(path.join(CONFIG.outDir, rel, "index.html")) && !STUBS.has(rel);
  // Index the store pages that exist now: folder + first address word (usually the street number).
  const idx = new Map();
  for (const u of PAGE_HASH.keys()) {
    const rel = relFromUrl(u), parts = rel.split("/");
    if (parts.length !== 3 || parts[0] !== section) continue;
    const t = slugTokens(parts[2]);
    const k = parts[1] + "|" + (t[0] || "");
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push([rel, t]);
  }
  const homeFor = (folder) => [folder, ...(FOLDER_ALIAS[folder] || [])].map((f) => `${section}/${f}`).find(live) || section;
  const match = (rel) => {
    const parts = rel.split("/");
    if (parts.length !== 3) return null;
    const t = slugTokens(parts[2]);
    if (!t.length) return null;
    let best = null;
    for (const f of [parts[1], ...(FOLDER_ALIAS[parts[1]] || [])]) {
      for (const [cand, ct] of idx.get(f + "|" + t[0]) || []) {
        const a = new Set(t), b = new Set(ct);
        const inter = [...a].filter((x) => b.has(x)).length;
        // "oaklawn" vs "oak-lawn": the same words with a dash moved count as a full match.
        const score = t.join("") === ct.join("") ? 1 : inter / new Set([...a, ...b]).size;
        if (score >= 0.6 && (!best || score > best[0])) best = [score, cand];
      }
    }
    return best && best[1];
  };
  const old = new Set([...Object.keys(PREV_MOVED), ...Object.keys(PREV_LASTMOD)]);
  const next = {};
  const byHand = new Map(Object.entries(MOVED_BY_ID).map(([from, id]) => {
    const l = locations.find((x) => x.id === id);
    return [`${section}/${from}`, l ? relFromUrl(locUrl(l)) : null];
  }));
  let toStore = 0, toChain = 0;
  for (const rel of [...old].sort()) {
    if (!rel.startsWith(section + "/") || live(rel)) continue;   // still a real page: nothing to do
    const prevTarget = PREV_MOVED[rel];
    const hand = byHand.get(rel);
    let target = hand && live(hand) ? hand : prevTarget && live(prevTarget) && prevTarget.split("/").length === 3 ? prevTarget : match(rel);
    if (target) toStore++; else { target = homeFor(rel.split("/")[1]); toChain++; }
    next[rel] = target;
  }
  for (const [rel, target] of Object.entries(next)) {
    const to = `${CONFIG.baseUrl}/${target}/`;
    writeFile(path.join(rel, "index.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>This page has moved — Bathroom Report</title>
<link rel="canonical" href="${esc(to)}">
<meta http-equiv="refresh" content="0; url=${esc(to)}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>location.replace(${scriptJson(to)});</script>
</head><body><p>This page has moved: <a href="${esc(to)}">${esc(to)}</a></p></body></html>
`);
    STUBS.add(rel);
  }
  writeFile(path.join(section, "moved.json"), JSON.stringify(next, null, 0));
  console.log(`  + ${Object.keys(next).length} moved-page forwards (${toStore} to the same store's new page, ${toChain} to a chain page)`);
}
const STUBS = new Set();
/* What every page repeated, taken out before it is written (Dec 29 2026: 47,000 store pages were 627 of
 * the site's 836 MB, against GitHub's 1 GB limit). Three things, about 2 KB a page:
 *   - our own address in links and files on this site ("/guide/..." says the same). The canonical link,
 *     share tags and structured data keep the full address.
 *   - the analytics snippets and the computer-only "Best on your phone" box, now in guide.js.
 *   - the full-size logo and icon (1.6 MB on a phone), swapped for 11 KB ones.
 * The page is built whole first and its hash taken from that, so a change here never makes 47,000
 * unchanged pages look new to search engines. The "s" on the version marks the slim guide.js. */
function slim(html) {
  const own = new RegExp(`(<(?!link rel="canonical")[^<>]*?\\s(?:href|src)=")${CONFIG.baseUrl.replace(/[.]/g, "\\.")}/`, "g");
  return html.replace(analyticsSnippet() + "\n", "").replace(PHONE_ASIDE() + "\n", "").replace(PHONE_ASIDE(), "")
    .replace(own, "$1/").replace('src="/logo.png"', 'src="/logo-sm.webp"').replace('rel="icon" href="/icon-512.png"', 'rel="icon" href="/icon-96.png"').split(`?v=${GUIDE_ASSET_VERSION}"`).join(`?v=${GUIDE_ASSET_VERSION}s"`);
}
function writePage(url, html) {
  writeFile(path.join(relFromUrl(url), "index.html"), slim(html));
  // The area in an app link is plumbing, not content: it must not give a page a new date.
  PAGE_HASH.set(url, require("crypto").createHash("sha1").update(html.replace(/(&amp;|&)at=-?[\d.]+,-?[\d.]+/g, "")).digest("hex").slice(0, 12));
}

/* ============================================================
 * COMMUNITY DATA  (public/pins — the app's map summary)
 *
 * The same one document the app reads for its score dots: every place with a rating or a
 * community answer. It is public (firestore.rules), so this needs no key — a plain HTTPS GET.
 * Kept current by the rating trigger, so a nightly run of this workflow puts each new rating
 * on its guide page the next morning.
 *
 * In the nightly rebuild (REQUIRE_RATINGS=1) no ratings means no rebuild. It used to carry on, and
 * one failed request would have stripped every rating from the guide until the next night.
 * Elsewhere (the dry run in Checks) it builds without them.
 * ==========================================================*/
const PINS_URL = process.env.PINS_URL ||
  "https://firestore.googleapis.com/v1/projects/stewarts-map/databases/(default)/documents/public/pins";
function fsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsValue);
  if ("mapValue" in v) {
    const o = {};
    for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = fsValue(x);
    return o;
  }
  return null;
}
async function fetchPins() {
  let why = "";
  const wait = Number(process.env.PINS_RETRY_MS || 5000);
  for (let i = 1; i <= 4; i++) {
    try {
      const res = await fetch(PINS_URL, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = await res.json();
      const l = fsValue((doc.fields || {}).l) || {};
      // The map has had ratings since 2026; an empty answer is a fault, not news.
      if (!Object.keys(l).length) throw new Error("the summary came back empty");
      console.log(`Community data: ${Object.keys(l).length} places with ratings or answers`);
      return l;
    } catch (e) {
      why = e.message;
      console.warn(`Community data: try ${i} of 4 failed (${why})`);
      if (i < 4) await new Promise((r) => setTimeout(r, wait * i));
    }
  }
  if (process.env.REQUIRE_RATINGS === "1") {
    console.error(`::error::Ratings could not be read (${why}). Nothing was rebuilt; the guide keeps the pages it has.`);
    process.exit(1);
  }
  console.warn("Community data unavailable — building without ratings");
  return {};
}
/* What visitors said, as amenity chips. Only answers that lead; the app needs three agreeing
 * to call one "confirmed", and these chips say "reported", which is what they are. */
const PIN_FACT_CHIPS = {
  access: { open: "Walk right in", customers: "Customers only", key: "Ask for a key", code: "Door code (ask staff)" },
  accessible: { yes: "Wheelchair accessible" },
  changing: { yes: "Changing table" },
};
function mergePins(loc, pins) {
  const p = pins[String(loc.id).replace(/\//g, "__")];
  if (!p) return loc;
  const out = { ...loc };
  if (typeof p.c === "number" && p.c > 0 && typeof p.r === "number") {
    out.rating = p.r;
    out.ratingCount = p.c;
    if (p.t) out.updated = new Date(p.t).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  }
  if (p.f && typeof p.f === "object") {
    const chips = [];
    for (const [key, map] of Object.entries(PIN_FACT_CHIPS)) {
      const lead = p.f[key];
      if (Array.isArray(lead) && map[lead[0]]) chips.push(map[lead[0]]);
    }
    if (p.f.hasRestroom && p.f.hasRestroom[0] === "no") out.noRestroomReported = true;
    if (Array.isArray(p.f.access) && PIN_FACT_CHIPS.access[p.f.access[0]]) out.entryReported = p.f.access[0];
    if (Array.isArray(p.f.accessible) && p.f.accessible[0] === "yes" && !out.stepFree) out.stepFree = "reported";
    out.amenities = [...new Set([...(out.amenities || []), ...chips])];
  }
  return out;
}

async function main() {
  console.log("Reading *-locations.js files...");
  const pins = await fetchPins();
  const geoOk = readAllLocationFiles().map(normalize).map((l) => mergePins(l, pins))
    .filter((l) => l.id && l.lat != null && l.lng != null);

  // Hold back coords-only records so we don't publish thin pages.
  const locations = assignLocationSlugs(geoOk.filter(hasLocationContext));
  const held = geoOk.filter((l) => !hasLocationContext(l));
  console.log(`\nUsable (has address/city): ${locations.length}`);
  if (held.length) {
    const byChainHeld = groupBy(held, (l) => l.chain);
    console.log(`Held back (coords only, no address): ${held.length}`);
    for (const c of Object.keys(byChainHeld).sort())
      console.log(`   ${c}: ${byChainHeld[c].length} need addresses before they get pages`);
  }
  if (!locations.length) { console.error("\nNo indexable locations — all records lack an address. Enrich them first."); process.exit(1); }

  // Clean ONLY our own section; never touch the rest of the repo.
  // Read the page dates before the folder is cleared (see LASTMOD).
  try { PREV_LASTMOD = JSON.parse(fs.readFileSync(path.join(CONFIG.outDir, CONFIG.sectionPath, "lastmod.json"), "utf8")); } catch (e) { PREV_LASTMOD = {}; }
  try { PREV_MOVED = JSON.parse(fs.readFileSync(path.join(CONFIG.outDir, CONFIG.sectionPath, "moved.json"), "utf8")); } catch (e) { PREV_MOVED = {}; }
  fs.rmSync(path.join(CONFIG.outDir, CONFIG.sectionPath), { recursive: true, force: true });
  buildNearbyGrid(locations);
  buildPlaces(locations);
  assignSites(held);
  buildChainScores(locations);
  buildHighways(locations, geoOk);
  buildShowers(locations);

  const urls = [], thinUrls = [];
  for (const loc of locations) {
    const { url, html } = locationPage(loc);
    writePage(url, html);
    (isThin(loc) ? thinUrls : urls).push(url);
  }
  console.log(`Store pages kept out of search for now (no hours, access or rating yet): ${thinUrls.length}`);
  const byChain = groupBy(locations, (l) => l.chainSlug || slugify(l.chain));
  for (const chain of Object.keys(byChain)) {
    const { url, html } = chainPage(chain, byChain[chain]);
    writePage(url, html);
    urls.push(url);
  }
  const placesUrls = [];   // own sitemap, so Search Console reports their indexing separately
  let cityPages = 0;
  for (const [st, cities] of PLACES) {
    const sp = statePage(st, cities);
    writePage(sp.url, sp.html);
    placesUrls.push(sp.url);
    for (const c of cities.values()) {
      const cp = cityPage(st, c);
      writePage(cp.url, cp.html);
      placesUrls.push(cp.url);
      cityPages++;
    }
  }
  console.log(`Places: ${PLACES.size} state pages, ${cityPages} city pages`);
  const hwyUrls = [];
  for (const h of HWY.values()) {
    const hp = highwayPage(h);
    writePage(hp.url, hp.html);
    hwyUrls.push(hp.url);
  }
  if (HWY.size) {
    const hub = highwayHubPage();
    writePage(hub.url, hub.html);
    hwyUrls.unshift(hub.url);
  }
  console.log(`Highways: ${HWY.size} interstate-by-state pages`);
  const showerUrls = [];
  if (SHOWERS.size) {
    for (const pg of [showersHubPage(), ...[...SHOWERS.keys()].map(showersStatePage)]) { writePage(pg.url, pg.html); showerUrls.push(pg.url); }
    writeFile(path.join(CONFIG.sectionPath, "showers", "near.json"), showersJson());
    writeFile(path.join(CONFIG.sectionPath, "showers", "near.js"), SHOWERS_JS);
  }
  console.log(`Showers: ${showerTotal()} places, ${SHOWERS.size} state pages`);
  // slug -> {slug, name, count}, sorted by display name for the home page list
  const counts = Object.entries(byChain)
    .map(([slugKey, l]) => ({ slug: slugKey, name: l[0].chain, count: l.length, color: l[0].color }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const home = homePage(counts);
  writePage(home.url, home.html);
  urls.push(home.url);
  writeFile(path.join(CONFIG.sectionPath, "styles.css"), STYLES);
  writeFile(path.join(CONFIG.sectionPath, "guide.js"), guideStartJs() + HOURS_JS + GUIDE_JS);
  writeFile(path.join(CONFIG.sectionPath, "city.js"), CITY_JS);
  writeFile(path.join(CONFIG.sectionPath, "qr.svg"), fs.readFileSync(path.join(__dirname, "qr-guide.svg"), "utf8"));

  /* SHARE INDEX — id -> page path, so the app's Share button can send a guide URL.
   *
   * A shared ?loc= link previews as the generic site card in Messages; a guide page previews
   * with the place's own name, town and rating (its og: tags). The app can't work the slug out
   * itself — collisions are resolved against the whole dataset (assignLocationSlugs) — so it is
   * looked up here. Sharded by a tiny hash of the id so the app fetches ~1/64th (a few KB
   * gzipped) when a place is opened, never the whole map. KEEP shareShard() IN STEP WITH
   * guideShareShard() IN app.js. */
  const SHARE_SHARDS = 64;
  const shareShard = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % SHARE_SHARDS; };
  const shards = Array.from({ length: SHARE_SHARDS }, () => ({}));
  for (const l of locations) shards[shareShard(l.id)][l.id] = `${chainSlug(l)}/${locSlug(l)}`;
  shards.forEach((m, i) => writeFile(`${CONFIG.sectionPath}/share/${String(i).padStart(2, "0")}.json`, JSON.stringify(m)));

  // The guide's own sitemap lives in its own file. We deliberately do NOT write
  // the root sitemap.xml — the app already ships one (the homepage entry), and
  // overwriting it would drop that. Instead we publish a sitemap INDEX that points
  // at both, which is the supported way to combine them.
  /* A sitemap file may hold at most 50,000 URLs. The guide passed 41k and keeps growing, so
   * store and chain pages are written in chunks of SITEMAP_CHUNK (guide/sitemap.xml keeps its
   * published name for the first), and the city/state hubs get guide/sitemap-places.xml of their
   * own. Split this way, Search Console shows indexing for hubs and store pages separately —
   * which is exactly the number that says whether the guide is working. */
  const SITEMAP_CHUNK = 40000;
  const today0 = new Date().toISOString().slice(0, 10);
  const prevMod = PREV_LASTMOD;
  const nextMod = {};
  const lastmodFor = (u) => {
    const k = relFromUrl(u), h = PAGE_HASH.get(u);
    const prev = prevMod[k];
    const date = prev && prev[0] === h ? prev[1] : today0;
    nextMod[k] = [h, date];
    return date;
  };
  const urlset = (list) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${list.map((u) => `  <url><loc>${esc(u)}</loc><lastmod>${lastmodFor(u)}</lastmod></url>`).join("\n")}
</urlset>`;
  const sitemapFiles = [];
  for (let i = 0; i * SITEMAP_CHUNK < urls.length; i++) {
    const name = i === 0 ? "sitemap.xml" : `sitemap-${i + 1}.xml`;
    writeFile(`${CONFIG.sectionPath}/${name}`, urlset(urls.slice(i * SITEMAP_CHUNK, (i + 1) * SITEMAP_CHUNK)));
    sitemapFiles.push(name);
  }
  writeFile(`${CONFIG.sectionPath}/sitemap-places.xml`, urlset(placesUrls));
  sitemapFiles.push("sitemap-places.xml");
  if (hwyUrls.length) {
    writeFile(`${CONFIG.sectionPath}/sitemap-highways.xml`, urlset(hwyUrls));
    sitemapFiles.push("sitemap-highways.xml");
  }
  if (showerUrls.length) {
    writeFile(`${CONFIG.sectionPath}/sitemap-showers.xml`, urlset(showerUrls));
    sitemapFiles.push("sitemap-showers.xml");
  }

  for (const u of thinUrls) lastmodFor(u);      // not in a sitemap, but still pages: their dates and addresses are remembered

  const today = today0;
  writeFile(path.join(CONFIG.sectionPath, "lastmod.json"), JSON.stringify(nextMod));
  writeMovedStubs(locations);
  writeFile("sitemap-index.xml", `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${esc(CONFIG.baseUrl)}/sitemap.xml</loc></sitemap>
${sitemapFiles.map((f) => `  <sitemap><loc>${esc(S())}/${f}</loc><lastmod>${today}</lastmod></sitemap>`).join("\n")}
</sitemapindex>`);

  writeFile("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${CONFIG.baseUrl}/sitemap-index.xml\n`);

  console.log(`Wrote ${urls.length + thinUrls.length} pages under /${CONFIG.sectionPath}/`);
  console.log(`  + /${CONFIG.sectionPath}/sitemap.xml (guide URLs)`);
  console.log(`  + /sitemap-index.xml (points at your existing sitemap.xml AND the guide one)`);
  if (!checkSiteSize(CONFIG.outDir)) process.exitCode = 1;
  console.log(`  Analytics on generated pages: ${[CONFIG.ga4Id && "GA4", CONFIG.clarityProjectId && "Clarity"].filter(Boolean).join(" + ") || "none"}`);
  console.log(`  + /robots.txt`);
  console.log(`  Your existing sitemap.xml was NOT modified.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
