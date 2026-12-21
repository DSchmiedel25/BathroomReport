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
  // guide page it came from. The app reads ?loc= and zooms to that pin.
  appDeepLink: (loc) =>
    `${CONFIG.appUrl}/?loc=${encodeURIComponent(loc.id)}` +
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
    let stem = path.basename(f).replace(/-locations\.js$/i, "");
    // The already-published /guide/ URLs for these two used name-derived slugs
    // (from the old generator). The published URL always wins — never move it.
    const SLUG_PIN = { bucees: "buc-ees", pilot: "pilot-flying-j" };
    stem = SLUG_PIN[stem] || stem;
    recs.forEach((r) => { r.__fileChain = fileChain; r.__fileSlug = stem; });
    all.push(...recs);
    console.log(`  ${f}: ${recs.length} records  (chain: ${fileChain})`);
  }
  return all;
}

/* ============================================================
 * 3. NORMALIZE  (defensive — nested or flat both work)
 * ==========================================================*/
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
    outOfOrder: Boolean(raw.outOfOrder),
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
    dataSource: meta.dataSource || "",
    lastVerified: meta.lastVerified || "",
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
  if (loc.hours === "24/7") d.openingHours = "Mo-Su 00:00-23:59";
  return JSON.stringify(d);
}

/* ============================================================
 * 6. STYLES  (rest-area guide-sign look; system fonts for speed)
 * ==========================================================*/
const STYLES = `
:root{--sign:#0B4F9E;--sign-dark:#073B78;--ink:#14181F;--muted:#5A6472;--paper:#FBFAF7;
--card:#FFFFFF;--line:#E7E4DC;--low:#B23A2E;--radius:14px;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);line-height:1.55;-webkit-font-smoothing:antialiased}
a{color:var(--sign);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:720px;margin:0 auto;padding:20px max(20px,env(safe-area-inset-right)) 64px max(20px,env(safe-area-inset-left))}
@media (min-width:900px){.wrap{max-width:1080px;padding-left:32px;padding-right:32px}.card.facts,.addr{max-width:760px}}
.topbar{background:var(--sign);color:#fff}
.topbar .wrap{padding-top:14px;padding-bottom:14px}
.topbar a{color:#fff;font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:.82rem}
.eyebrow{font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);margin:22px 0 6px;font-weight:700}
h1{font-size:1.7rem;line-height:1.15;margin:0 0 4px;letter-spacing:-.01em}
.addr{color:var(--muted);margin:0 0 20px}
.plaque{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;background:var(--sign);
color:#fff;border-radius:12px;padding:12px 20px;min-width:104px;border:3px solid #fff;box-shadow:0 0 0 2px var(--sign)}
.plaque .num{font-size:2.3rem;font-weight:800;line-height:1}
.plaque .of{font-size:.7rem;opacity:.85;letter-spacing:.1em;text-transform:uppercase;margin-top:2px}
.plaque .word{font-size:.78rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;margin-top:6px;
padding-top:6px;border-top:1px solid rgba(255,255,255,.35);width:100%;text-align:center}
.head{display:flex;gap:20px;align-items:center;flex-wrap:wrap}
.head .meta{flex:1;min-width:200px}
.votes{color:var(--muted);font-size:.9rem;margin-top:6px}
.ooo{display:inline-block;background:#FCEBE9;color:var(--low);border:1px solid #F1C4bf;border-radius:8px;
padding:6px 12px;font-weight:700;font-size:.85rem;margin:14px 0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 0;padding:0;list-style:none}
.chips li{background:#EEF3FA;border:1px solid #D8E4F2;color:var(--sign-dark);border-radius:999px;
padding:5px 13px;font-size:.86rem;font-weight:600}
.cta{display:inline-block;background:var(--sign);color:#fff;font-weight:700;padding:13px 22px;border-radius:12px;margin:26px 0 8px}
.cta:hover{background:var(--sign-dark);text-decoration:none}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:22px;margin-top:22px}
.facts-list{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:8px}
.facts-list li{line-height:1.4}.facts-list b{display:inline-block;min-width:6.5em;color:var(--sign-dark)}
.facts-list li.unknown{color:var(--muted)}
.facts-note{color:var(--muted);font-size:.85rem;margin:12px 0 0}
.foot{margin-top:40px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:.85rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:10px;margin:0;padding:0;list-style:none}
.grid li{display:flex}.grid li>a{flex:1}
.grid a{display:block;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;color:var(--ink);font-weight:600}
.grid a:hover{border-color:var(--sign);text-decoration:none}
.grid small{display:block;color:var(--muted);font-weight:400}
.cityhdr{margin:26px 0 8px;font-size:.78rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:700}
.phone-aside{display:none}
@media (min-width:900px){.phone-aside{display:flex;gap:20px;align-items:center;background:var(--card);border:1px solid var(--line);
border-radius:var(--radius);padding:18px 22px;margin-top:32px;max-width:760px}
.phone-aside img{flex:none;border-radius:8px;border:1px solid var(--line)}
.phone-aside p{margin:0 0 6px}.phone-aside .phone-how{color:var(--muted);font-size:.86rem;margin:0}}
.glance{grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px}
.glance li{display:flex;flex-direction:column;line-height:1.25;color:var(--muted);font-size:.88rem}
.glance li b{min-width:0;font-size:1.6rem;color:var(--sign-dark)}
.glance li a{display:flex;flex-direction:column;color:inherit;position:relative;padding-right:18px;border-radius:8px}
.glance li a:hover{text-decoration:none}.glance li a:hover b{text-decoration:underline}
.glance-go{position:absolute;right:0;top:4px;color:var(--sign);font-weight:700}
.cityhdr[id]{scroll-margin-top:12px}
html{scroll-behavior:smooth}@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.cta-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:26px 0 8px}
.cta-row .cta{margin:0}
.cta-dir{display:inline-block;background:#fff;color:var(--sign-dark);border:2px solid var(--sign);font-weight:700;padding:11px 20px;border-radius:12px;min-height:44px;box-sizing:border-box}
.cta-dir:hover{background:var(--sign);color:#fff;text-decoration:none}
@media (max-width:560px){h1{font-size:1.45rem}}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto}}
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
  out += `<script>
  /* Directions on a store page open the same maps app the app itself would: the one the visitor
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
    var chain = document.body.dataset.chain || '';
    if(window.gtag) gtag('event','directions_open',{chain:chain,page_type:'location',nav_app:app,source:'guide'});
    if(window.clarity) clarity('event','guide_directions');
  });
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a.cta');
    if(!a) return;
    var chain = document.body.dataset.chain || '';
    var pageType = document.body.dataset.pagetype || '';
    if(window.gtag) gtag('event','guide_cta_click',{chain:chain,page_type:pageType});
    if(window.clarity){
      clarity('set','chain',chain);
      clarity('set','page_type',pageType);
      clarity('event','guide_cta_click');
    }
  });
</script>`;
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

function shell({ title, desc, canonical, body, jsonLdStr, chain, locId, pageType, ogImage }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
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
<link rel="stylesheet" href="${esc(S())}/styles.css">
${jsonLdStr ? `<script type="application/ld+json">${jsonLdStr}</script>` : ""}
${analyticsSnippet()}
</head>
<body data-chain="${esc(chain || "")}" data-locid="${esc(locId || "")}" data-pagetype="${esc(pageType || "")}">
<header class="topbar"><div class="wrap"><a href="${esc(homeUrl())}">▸ ${esc(CONFIG.siteName)}</a></div></header>
<main class="wrap">
${withPhoneAside(body)}
</main>
</body>
</html>`;
}

/* Shown on computers only (CSS hides it under 900px): someone who found a page at home or work
 * gets the app onto their phone. The QR is a static file copied in from qr-guide.svg. */
const PHONE_ASIDE = () => `<aside class="phone-aside" aria-label="Get it on your phone">
<img src="${esc(S())}/qr.svg" width="120" height="120" alt="QR code that opens bathroomreport.app on your phone" loading="lazy">
<div><p class="eyebrow" style="margin-top:0">Best on your phone</p>
<p>Scan to open ${esc(CONFIG.siteName)} on your phone, then add it to your home screen. Free, no app store, no account.</p>
<p class="phone-how"><b>iPhone:</b> Safari &rarr; Share &rarr; Add to Home Screen. <b>Android:</b> Chrome &rarr; &#8942; &rarr; Add to Home screen.</p></div>
</aside>`;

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
  const items = near.map(({ o, d }) => {
    const r = o.rating != null && o.ratingCount > 0 ? `${o.rating.toFixed(1)}★ ${ratingLabel(o.rating)}` : "Not yet rated";
    const where = o.street || o.city || "";
    return `<li><a href="${esc(locUrl(o))}">${esc(o.chain)}<small>${esc(where)} · ${d < 0.1 ? "next door" : d.toFixed(1) + " mi"} · ${esc(r)}</small></a></li>`;
  }).join("");
  return `<h2 class="cityhdr">Other bathrooms nearby</h2><ul class="grid">${items}</ul>`;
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
function buildChainScores(locations) {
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
const SOURCE_NAME = { alltheplaces: "the chain's store listings", openstreetmap_overpass: "OpenStreetMap", nyc_opendata: "NYC Open Data" };
function factDate(d) {
  const t = Date.parse(d);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
}
function knownFactsHtml(loc) {
  const rows = [];
  const hrs = hoursKnownText(loc);
  rows.push(hrs
    ? `<li><b>Hours</b> ${esc(hrs)}${loc.seasonal ? " · seasonal, may be closed in winter" : ""}</li>`
    : `<li class="unknown"><b>Hours</b> Hours unknown${loc.seasonal ? " · seasonal" : ""}</li>`);
  const sf = { community: "Wheelchair accessible — confirmed by visitors", reported: "Wheelchair accessible — reported by visitors",
    yes: "Wheelchair accessible — per OpenStreetMap", limited: "Limited step-free access — per OpenStreetMap",
    no: "Not step-free — per OpenStreetMap" }[loc.stepFree];
  rows.push(sf ? `<li><b>Access</b> ${esc(sf)}</li>` : `<li class="unknown"><b>Access</b> Step-free access unverified</li>`);
  rows.push(loc.entryReported
    ? `<li><b>Getting in</b> ${esc(PIN_FACT_CHIPS.access[loc.entryReported])} — reported by visitors</li>`
    : `<li class="unknown"><b>Getting in</b> Key requirement unknown</li>`);
  const when = factDate(loc.lastVerified);
  const src = SOURCE_NAME[loc.dataSource] || "";
  const note = src && when ? `Store details from ${src}, checked ${when}.` : when ? `Store details checked ${when}.` : "";
  return `<div class="card facts"><p class="eyebrow" style="margin-top:0">What we know</p><ul class="facts-list">${rows.join("")}</ul>` +
    `${note ? `<p class="facts-note">${esc(note)} Unknown means nobody has confirmed it yet, not yes or no.</p>` : `<p class="facts-note">Unknown means nobody has confirmed it yet, not yes or no.</p>`}</div>`;
}

function locationPage(loc) {
  const url = locUrl(loc);
  const addr = fullAddress(loc);
  /* Titles match what people type (Search Console, Dec 2026): a street address, or the store and
   * "bathroom". "Speedway, 351 Southern Blvd, Albany NY: bathroom, hours & access". */
  const place = [loc.street, [loc.city, loc.state].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const title = `${loc.chain}${place ? ", " + place : ""}: bathroom, hours & access`;
  /* The description leads with the answers: hours, who can use it, then the rating. Unknowns say
   * so; nothing is guessed. */
  const hoursBit = loc.hours === "24/7" ? "Open 24 hours" : (hoursKnownText(loc) ? `Hours: ${hoursKnownText(loc)}` : "Hours not confirmed");
  const accessBit = loc.accessListed === "customer" ? "Restroom for customers" : loc.accessListed === "public" ? "Public restroom" : "Restroom access not confirmed";
  const rateBit = loc.rating != null && loc.ratingCount > 0
    ? `Rated ${loc.rating.toFixed(1)}/5 from ${loc.ratingCount} ${loc.ratingCount === 1 ? "report" : "reports"}.`
    : (() => { const cs = chainScoreFor(loc); return cs ? `${loc.chain} bathrooms average ${cs.avg.toFixed(1)}/5 from ${cs.count} reports.` : "No ratings yet."; })();
  const desc = `${loc.chain}${addr ? " at " + addr : ""}. ${hoursBit}. ${accessBit}. ${rateBit}`;
  const plaque = loc.rating != null
    ? `<div class="plaque"><span class="num">${loc.rating.toFixed(1)}</span><span class="of">out of 5</span><span class="word">${ratingLabel(loc.rating)}</span></div>`
    : `<div class="plaque"><span class="num">–</span><span class="of">no ratings</span><span class="word">Be first</span></div>`;
  const body = `
<p class="eyebrow">${esc(loc.chain)} · Bathroom report</p>
<div class="head">
  ${plaque}
  <div class="meta">
    <h1>${esc(loc.chain)} Bathroom${loc.city ? " in " + esc(loc.city) : ""}</h1>
    <p class="addr">${esc(addr || "Address on file")}</p>
    ${loc.hours ? `<div class="votes">Open ${esc(loc.hours === "24/7" ? "24 hours" : loc.hours)}</div>` : ""}
    ${loc.ratingCount > 0 ? `<div class="votes">Based on ${loc.ratingCount} community ${loc.ratingCount === 1 ? "report" : "reports"}.</div>` : ""}
    ${!(loc.ratingCount > 0) && chainScoreFor(loc) ? (() => { const cs = chainScoreFor(loc); return `<div class="votes">Not rated here yet. ${esc(loc.chain)} bathrooms average <b>${cs.avg.toFixed(1)} out of 5</b> across ${cs.count} community reports at ${cs.places} locations.</div>`; })() : ""}
  </div>
</div>
${loc.outOfOrder ? `<div class="ooo">⚠ Recently reported out of order</div>` : ""}
${loc.noRestroomReported ? `<div class="ooo">Visitors report there may be no public restroom here — check the live map.</div>` : ""}
${knownFactsHtml(loc)}
${loc.amenities.length ? `<div class="card"><p class="eyebrow" style="margin-top:0">Amenities reported here</p>
  <ul class="chips">${loc.amenities.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div>` : ""}
<div class="cta-row">${Number.isFinite(loc.lat) && Number.isFinite(loc.lng) ? `<a class="cta-dir" data-lat="${loc.lat}" data-lng="${loc.lng}" href="${esc(`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`)}">🧭 Directions</a>` : ""}<a class="cta" href="${esc(CONFIG.appDeepLink(loc))}">Open in ${esc(CONFIG.siteName)} →</a></div>
<p style="color:var(--muted);font-size:.9rem;margin-top:4px">See it on the live map, add a rating, or report the current status.</p>
${nearbyHtml(loc)}
<div class="foot">${loc.updated ? `${loc.ratingCount > 0 ? "Last rated" : "Last updated"} ${esc(String(loc.updated))}. ` : ""}Data is community-contributed and may change. ·
  ${(() => { const h = cityHubFor(loc); return h ? `<a href="${esc(h.url)}">All restrooms in ${esc(h.name)}</a> &middot; ` : ""; })()}<a href="${esc(`${S()}/${chainSlug(loc)}/`)}">More ${esc(loc.chain)} locations</a> &middot;
  <a href="https://bathroomreport.app/support.html">Keep this map free</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, jsonLdStr: jsonLd(loc, url), chain: loc.chain, locId: loc.id, pageType: "location", ogImage: ogImageFor(loc) }) };
}

function chainPage(chainKey, locs) {
  const chain = locs[0].chain;                       // display name from the registry
  const url = `${S()}/${chainKey}/`;                 // URL from the pinned slug
  // Answers the question people search: "does Speedway have a bathroom".
  const title = `Does ${chain} have a public bathroom? Ratings at ${locs.length.toLocaleString("en-US")} locations`;
  const rated = locs.filter((l) => l.ratingCount > 0).length;
  const desc = `${chain} bathrooms at ${locs.length.toLocaleString("en-US")} locations: hours, who can use them and community ratings${rated ? ` (${rated} rated so far)` : ""}. Find the closest open one.`;
  const byState = groupBy(locs, (l) => l.state || "Other");
  let sections = "";
  for (const st of Object.keys(byState).sort()) {
    const byCity = groupBy(byState[st], (l) => l.city || "Other");
    sections += Object.keys(byCity).sort().map((city) => {
      const links = byCity[city].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1)).map((l) => {
        const r = l.rating != null ? `${l.rating.toFixed(1)}★` : "unrated";
        return `<li><a href="${esc(locUrl(l))}">${esc(l.street || l.chain)}<small>${esc(city)}${l.state ? ", " + esc(l.state) : ""} · ${r}</small></a></li>`;
      }).join("");
      return `<h2 class="cityhdr">${esc(city)}${st !== "Other" ? ", " + esc(st) : ""}</h2><ul class="grid">${links}</ul>`;
    }).join("");
  }
  const body = `<p class="eyebrow">Chain overview</p><h1>${esc(chain)} Bathroom Ratings</h1>
<p class="addr">${locs.length} locations mapped · sorted by rating within each city.</p>
${CHAIN_SCORES && CHAIN_SCORES[chainKey] ? `<p class="votes">${esc(chain)} bathrooms average <b>${CHAIN_SCORES[chainKey].avg.toFixed(1)} out of 5</b> across ${CHAIN_SCORES[chainKey].count} community reports at ${CHAIN_SCORES[chainKey].places} locations.</p>` : ""}
${sections}<div class="foot"><a href="${esc(homeUrl())}">← All chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, chain, pageType: "chain" }) };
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
const PLACES_MIN_PER_CITY = 2;
const STATE_NAMES = {AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",
  DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",
  IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",
  MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",
  NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",
  OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",
  UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
// "SCHENECTADY" and "schenectady" are the same town; show it the way a person writes it.
const cityDisplay = (c) => /[a-z]/.test(c) ? c.trim() : c.trim().toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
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
  const st = placeState(loc);
  const c = PLACES && PLACES.get(st) && PLACES.get(st).get(slugify(loc.city || ""));
  return c ? { url: placesCityUrl(st, c.name), name: c.name, st } : null;
}
const byRatingThenName = (a, b) =>
  ((b.ratingCount > 0 ? b.rating : -1) - (a.ratingCount > 0 ? a.rating : -1)) ||
  String(a.chain).localeCompare(String(b.chain)) || String(a.street).localeCompare(String(b.street));
function cityPage(st, city) {
  const url = placesCityUrl(st, city.name);
  const locs = [...city.locs].sort(byRatingThenName);
  const rated = locs.filter((l) => l.ratingCount > 0);
  const chains = [...new Set(locs.map((l) => l.chain))].sort();
  const where = `${city.name}, ${st}`;
  /* What a person deciding where to go wants first, counted from this town's own data. Each
   * town's page differs in its numbers and its lists, not just its name. */
  const all24 = locs.filter((l) => l.hours === "24/7" || l.hrsCode === "24");
  const withHours = locs.filter((l) => l.hours === "24/7" || hoursKnownText(l)).length;
  const pub = locs.filter(isPublicSite);
  const cust = locs.filter((l) => l.accessListed === "customer").length;
  const title = `Public bathrooms in ${where}: ${locs.length} places, hours & access`;
  const desc = `${locs.length} places with restrooms in ${where}` +
    (all24.length ? `, ${all24.length} open 24 hours` : "") + (pub.length ? `, ${pub.length} public restroom${pub.length === 1 ? "" : "s"}` : "") +
    `. ${chains.slice(0, 3).join(", ")}${chains.length > 3 ? " and more" : ""}. Hours and who can use each one.`;
  /* Each "At a glance" number is a jump link to the list it counts (Clarity showed people
   * tapping these tiles and getting nothing). The 24-hour and public lists show only 6, so
   * their tiles jump there; the rest go to the full list. */
  const tile = (target, html) => `<li><a href="#${target}">${html}<span class="glance-go" aria-hidden="true">↓</span></a>`;
  const facts = [
    tile("every", `<b>${locs.length}</b> places with a restroom`),
    all24.length ? tile("open-24", `<b>${all24.length}</b> open 24 hours`) : "",
    pub.length ? tile("public", `<b>${pub.length}</b> public restroom${pub.length === 1 ? "" : "s"} (parks, rest areas, city sites)`) : "",
    cust ? tile("every", `<b>${cust}</b> for customers`) : "",
    tile("every", `<b>${withHours}</b> with hours on file${withHours < locs.length ? `; ${locs.length - withHours} unknown` : ""}`),
    rated.length ? tile("every", `<b>${rated.length}</b> rated by people who stopped`) : "",
  ].filter(Boolean).join("</li>") + "</li>";
  /* Where this town's listings come from and when they were last checked, like the store pages'
   * "What we know" note. Grouped by source; the date is the newest check in that group. Places
   * with no recorded source or date are counted as such, never given one. */
  const bySrc = {};
  for (const l of locs) {
    const k = SOURCE_NAME[l.dataSource] || "";
    const g = bySrc[k] = bySrc[k] || { n: 0, latest: 0, chains: {} };
    g.n++;
    g.chains[l.chain] = (g.chains[l.chain] || 0) + 1;
    const t = Date.parse(l.lastVerified);
    if (Number.isFinite(t) && t > g.latest) g.latest = t;
  }
  const srcParts = Object.entries(bySrc).sort((a, b) => b[1].n - a[1].n).map(([k, g]) => {
    const when = g.latest ? `, last checked ${factDate(new Date(g.latest).toISOString())}` : "";
    if (k) return `${g.n} from ${k}${when}`;
    const names = Object.entries(g.chains).sort((a, b) => b[1] - a[1]).map(([c]) => c);
    return `${g.n} others (${names.slice(0, 3).join(", ")}${names.length > 3 ? " and more" : ""})${when || ", check date not recorded"}`;
  });
  const sourcesNote = `<p class="facts-note">Where this comes from: ${esc(srcParts.join("; "))}. Ratings and how-to-get-in answers come from people who stopped.</p>`;
  const short = (list) => list.slice(0, 6).map((l) => `<li><a href="${esc(locUrl(l))}">${esc(l.name && isPublicSite(l) ? l.name : l.chain)}<small>${esc(l.street || where)}</small></a></li>`).join("");
  const lateNight = all24.length ? `<h2 class="cityhdr" id="open-24">Open 24 hours</h2><ul class="grid">${short(all24)}</ul>` : "";
  const publicList = pub.length ? `<h2 class="cityhdr" id="public">Public restrooms</h2><ul class="grid">${short(pub)}</ul>` : "";
  const near = nearbyTowns(st, city, 8);
  const nearHtml = near.length ? `<h2 class="cityhdr">Nearby towns</h2><ul class="grid">${near.map(({ st: s2, c, d }) =>
    `<li><a href="${esc(placesCityUrl(s2, c.name))}">${esc(c.name)}, ${esc(s2)}<small>${c.locs.length} places · ${Math.round(d)} mi</small></a></li>`).join("")}</ul>` : "";
  const items = locs.map((l) => {
    const r = l.ratingCount > 0 ? `${l.rating.toFixed(1)}★ ${ratingLabel(l.rating)}` : "Not yet rated";
    return `<li><a href="${esc(locUrl(l))}">${esc(l.chain)}<small>${esc(l.street || where)} · ${esc(r)}</small></a></li>`;
  }).join("");
  const body = `<p class="eyebrow"><a href="${esc(placesStateUrl(st))}">${esc(STATE_NAMES[st])}</a> · Public restrooms</p>
<h1>Public Restrooms in ${esc(where)}</h1>
<div class="card facts"><p class="eyebrow" style="margin-top:0">At a glance</p><ul class="facts-list glance">${facts}</ul>${sourcesNote}</div>
<a class="cta" href="${esc(`${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=city_page&utm_content=${encodeURIComponent(st.toLowerCase() + "-" + slugify(city.name))}${viewParam(locs)}`)}">Find the closest one open now →</a>
${lateNight}
${publicList}
<h2 class="cityhdr" id="every">Every place in ${esc(city.name)}</h2>
<p class="addr" style="font-size:.9rem">${chains.length > 1 ? `${chains.length} chains and public sites. ` : ""}Best-rated first.</p>
<ul class="grid">${items}</ul>
${nearHtml}
<div class="foot"><a href="${esc(placesStateUrl(st))}">More cities in ${esc(STATE_NAMES[st])}</a> &middot; <a href="${esc(homeUrl())}">All chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "city" }) };
}
// "Best-rated chain bathrooms in <state>": the GasBuddy-style ranking, from this site's own reports.
function bestChainsHtml(st) {
  const m = STATE_CHAIN_SCORES && STATE_CHAIN_SCORES[st];
  if (!m) return "";
  const top = Object.entries(m).sort((a, b) => b[1].avg - a[1].avg || b[1].count - a[1].count).slice(0, 8);
  if (top.length < 2) return "";
  const items = top.map(([slug, a], i) =>
    `<li><a href="${esc(`${S()}/${slug}/`)}">${i + 1}. ${esc(a.name)}<small>${a.avg.toFixed(1)}★ ${esc(ratingLabel(a.avg))} · ${a.count} reports at ${a.places} locations</small></a></li>`).join("");
  return `<h2 class="cityhdr">Best-rated chain bathrooms in ${esc(STATE_NAMES[st])}</h2><ul class="grid">${items}</ul>
<p class="addr" style="font-size:.85rem">Ranked by average community bathroom rating. Chains need ${STATE_MIN_RATINGS}+ reports at ${STATE_MIN_PLACES}+ locations in the state to be listed.</p>`;
}
function statePage(st, cities) {
  const url = placesStateUrl(st);
  const list = [...cities.values()].sort((a, b) => b.locs.length - a.locs.length || a.name.localeCompare(b.name));
  const total = list.reduce((n, c) => n + c.locs.length, 0);
  const title = `Public Restrooms in ${STATE_NAMES[st]} by City | ${CONFIG.siteName}`;
  const desc = `Clean public restrooms in ${list.length} ${STATE_NAMES[st]} cities and towns — ${total} places rated and mapped by travelers.`;
  const items = list.sort((a, b) => a.name.localeCompare(b.name)).map((c) =>
    `<li><a href="${esc(placesCityUrl(st, c.name))}">${esc(c.name)}<small>${c.locs.length} places</small></a></li>`).join("");
  const body = `<p class="eyebrow"><a href="${esc(homeUrl())}">Guide</a> · ${esc(STATE_NAMES[st])}</p>
<h1>Public Restrooms in ${esc(STATE_NAMES[st])}</h1>
<p class="addr">${total} places in ${list.length} cities and towns. Pick a town to see every restroom there, best-rated first.</p>
${bestChainsHtml(st)}
<h2 class="cityhdr">Cities and towns</h2>
<ul class="grid">${items}</ul>
<div class="foot"><a href="${esc(homeUrl())}">← All states and chains</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "state" }) };
}

function statesHtml() {
  if (!PLACES || !PLACES.size) return "";
  const items = [...PLACES.keys()].sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b])).map((st) => {
    const n = [...PLACES.get(st).values()].reduce((k, c) => k + c.locs.length, 0);
    return `<li><a href="${esc(placesStateUrl(st))}">${esc(STATE_NAMES[st])}<small>${n} places</small></a></li>`;
  }).join("");
  return `<h2 class="cityhdr">By state</h2><ul class="grid">${items}</ul>`;
}
function homePage(counts) {
  const url = homeUrl();
  const title = `${CONFIG.siteName} — ${CONFIG.siteTagline}`;
  const desc = CONFIG.siteTagline + " Community ratings, amenities and out-of-order alerts across major chains.";
  const links = counts.map((c) =>
    `<li><a href="${esc(`${S()}/${c.slug}/`)}">${esc(c.name)}<small>${c.count} locations</small></a></li>`).join("");
  const body = `<p class="eyebrow">${esc(CONFIG.siteName)}</p><h1>${esc(CONFIG.siteTagline)}</h1>
<p class="addr">Browse by chain, or open the live map to find the nearest clean stop.</p>
<a class="cta" href="${esc(CONFIG.appUrl)}/">Open the live map →</a>
<h2 class="cityhdr">Chains</h2><ul class="grid">${links}</ul>${statesHtml()}${HWY && HWY.size ? `<h2 class="cityhdr">By highway</h2><p class="addr"><a href="${esc(hwyHubUrl())}">Rest areas, travel stops and 24-hour stores along ${new Set([...HWY.values()].map((h) => h.num)).size} interstates →</a></p>` : ""}`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "home" }) };
}

/* ============================================================
 * 7b. HIGHWAY PAGES — "Bathrooms along I-90 in New York"
 *
 * People search by the road they are on. A place is "along" an interstate when it is within
 * HWY_NEAR_M of the interstate's line in tools/data/us-interstates.json (Natural Earth 1:10m,
 * public domain; accurate to a few hundred metres, so the pages say "within about a mile").
 * Listed: rest areas, and stores and travel stops — not cafés or city restrooms, which near an
 * urban interstate would bury the stops a driver actually means. Ordered along the road:
 * even-numbered interstates west to east, odd ones south to north.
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
  if (l.hours === "24/7" || String(l.hrsRaw) === "24") return "Open 24 hours";
  if (l.hrsRaw) return "Hours listed";
  return "Hours unknown";
}
function highwayPage(h) {
  const url = hwyUrl(h.num, h.st);
  const road = `I-${h.num}`, where = STATE_NAMES[h.st];
  const eastWest = Number.parseInt(h.num, 10) % 2 === 0;
  const items = [...h.items].sort((a, b) => eastWest ? a.l.lng - b.l.lng : a.l.lat - b.l.lat);
  const rest = items.filter((x) => x.kind === "rest").length;
  const h24 = items.filter((x) => x.kind === "store" && hwyHoursLabel(x.l) === "Open 24 hours").length;
  const title = `Bathrooms Along ${road} in ${where} — Rest Areas, Travel Stops & 24-Hour Stores | ${CONFIG.siteName}`;
  const desc = `${items.length} places to stop along ${road} in ${where}` +
    `${rest ? `: ${rest} rest area${rest === 1 ? "" : "s"}` : ""}${h24 ? `${rest ? "," : ":"} ${h24} open 24 hours` : ""}. ` +
    `Listed ${eastWest ? "west to east" : "south to north"}, with hours and community ratings.`;
  const li = items.map(({ l, kind }) => {
    const label = kind === "rest" ? (l.name || "Rest area") : `${l.chain}`;
    const sub = kind === "rest" ? `Rest area · ${hwyHoursLabel(l)}`
      : `${l.street ? streetDisplay(l.street) + ", " : ""}${cityDisplay(l.city || "")} · ${hwyHoursLabel(l)}${l.ratingCount > 0 ? ` · ${l.rating.toFixed(1)}★` : ""}`;
    const href = kind === "rest" ? `${CONFIG.appUrl}/?loc=${encodeURIComponent(l.id)}` : locUrl(l);
    return `<li><a href="${esc(href)}">${esc(label)}<small>${esc(sub)}</small></a></li>`;
  }).join("");
  const others = [...HWY.values()].filter((x) => x.num === h.num && x.st !== h.st).sort((a, b) => STATE_NAMES[a.st].localeCompare(STATE_NAMES[b.st]));
  const otherLinks = others.length ? `<h2 class="cityhdr">${esc(road)} in other states</h2><ul class="grid">${others.map((x) =>
    `<li><a href="${esc(hwyUrl(x.num, x.st))}">${esc(STATE_NAMES[x.st])}<small>${x.items.length} places</small></a></li>`).join("")}</ul>` : "";
  const body = `<p class="eyebrow"><a href="${esc(hwyHubUrl())}">Highways</a> · ${esc(road)}</p>
<h1>Bathrooms Along ${esc(road)} in ${esc(where)}</h1>
<p class="addr">${items.length} places within about a mile of ${esc(road)}, ${eastWest ? "west to east" : "south to north"}. Rest areas are right on the highway; stores and travel stops are near an exit.</p>
<a class="cta" href="${esc(`${CONFIG.appUrl}/?utm_source=guide&utm_medium=organic&utm_campaign=highway_page&utm_content=${encodeURIComponent("i-" + h.num + "-" + h.st.toLowerCase())}${viewParam(items.map((x) => x.l))}`)}">Find the closest one open now →</a>
<ul class="grid">${li}</ul>
${otherLinks}
<div class="foot"><a href="${esc(hwyHubUrl())}">All highways</a> &middot; <a href="${esc(placesStateUrl(h.st))}">${esc(where)} by city</a> &middot; <a href="${esc(homeUrl())}">Guide home</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "highway" }) };
}
function highwayHubPage() {
  const url = hwyHubUrl();
  const byNum = groupBy([...HWY.values()], (h) => h.num);
  const nums = Object.keys(byNum).sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b));
  const sections = nums.map((n) => `<h2 class="cityhdr">I-${esc(n)}</h2><ul class="grid">${byNum[n]
    .sort((a, b) => STATE_NAMES[a.st].localeCompare(STATE_NAMES[b.st]))
    .map((h) => `<li><a href="${esc(hwyUrl(h.num, h.st))}">${esc(STATE_NAMES[h.st])}<small>${h.items.length} places</small></a></li>`).join("")}</ul>`).join("");
  const title = `Bathrooms Along Interstate Highways — Rest Areas & 24-Hour Stops by State | ${CONFIG.siteName}`;
  const desc = `Rest areas, travel stops and 24-hour stores along ${nums.length} US interstates, state by state.`;
  const body = `<p class="eyebrow"><a href="${esc(homeUrl())}">Guide</a> · Highways</p>
<h1>Bathrooms Along the Interstates</h1>
<p class="addr">Pick your interstate and state to see every rest area, travel stop and store within about a mile of the road, in order.</p>
${sections}
<div class="foot"><a href="${esc(homeUrl())}">← Guide home</a></div>`;
  return { url, html: shell({ title, desc, canonical: url, body, pageType: "highways" }) };
}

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
const slugTokens = (slug) => slug.replace(/-[^-]+$/, "").split("-").filter(Boolean).map((t) => ADDR_ABBR[t] || t);
function writeMovedStubs() {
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
  let toStore = 0, toChain = 0;
  for (const rel of [...old].sort()) {
    if (!rel.startsWith(section + "/") || live(rel)) continue;   // still a real page: nothing to do
    const prevTarget = PREV_MOVED[rel];
    let target = prevTarget && live(prevTarget) && prevTarget.split("/").length === 3 ? prevTarget : match(rel);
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
<script>location.replace(${JSON.stringify(to)});</script>
</head><body><p>This page has moved: <a href="${esc(to)}">${esc(to)}</a></p></body></html>
`);
    STUBS.add(rel);
  }
  writeFile(path.join(section, "moved.json"), JSON.stringify(next, null, 0));
  console.log(`  + ${Object.keys(next).length} moved-page forwards (${toStore} to the same store's new page, ${toChain} to a chain page)`);
}
const STUBS = new Set();
function writePage(url, html) {
  writeFile(path.join(relFromUrl(url), "index.html"), html);
  PAGE_HASH.set(url, require("crypto").createHash("sha1").update(html).digest("hex").slice(0, 12));
}

/* ============================================================
 * COMMUNITY DATA  (public/pins — the app's map summary)
 *
 * The same one document the app reads for its score dots: every place with a rating or a
 * community answer. It is public (firestore.rules), so this needs no key — a plain HTTPS GET.
 * Kept current by the rating trigger, so a nightly run of this workflow puts each new rating
 * on its guide page the next morning.
 *
 * Never fatal: if the fetch fails the pages build exactly as before, without ratings.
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
  try {
    const res = await fetch(PINS_URL, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) { console.warn(`Community data: HTTP ${res.status} — building without ratings`); return {}; }
    const doc = await res.json();
    const l = fsValue((doc.fields || {}).l) || {};
    console.log(`Community data: ${Object.keys(l).length} places with ratings or answers`);
    return l;
  } catch (e) {
    console.warn(`Community data unavailable (${e.message}) — building without ratings`);
    return {};
  }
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
  buildChainScores(locations);
  buildHighways(locations, geoOk);

  const urls = [];
  for (const loc of locations) {
    const { url, html } = locationPage(loc);
    writePage(url, html);
    urls.push(url);
  }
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
  // slug -> {slug, name, count}, sorted by display name for the home page list
  const counts = Object.entries(byChain)
    .map(([slugKey, l]) => ({ slug: slugKey, name: l[0].chain, count: l.length }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const home = homePage(counts);
  writePage(home.url, home.html);
  urls.push(home.url);
  writeFile(path.join(CONFIG.sectionPath, "styles.css"), STYLES);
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

  const today = today0;
  writeFile(path.join(CONFIG.sectionPath, "lastmod.json"), JSON.stringify(nextMod));
  writeMovedStubs();
  writeFile("sitemap-index.xml", `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${esc(CONFIG.baseUrl)}/sitemap.xml</loc></sitemap>
${sitemapFiles.map((f) => `  <sitemap><loc>${esc(S())}/${f}</loc><lastmod>${today}</lastmod></sitemap>`).join("\n")}
</sitemapindex>`);

  writeFile("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${CONFIG.baseUrl}/sitemap-index.xml\n`);

  console.log(`Wrote ${urls.length} pages under /${CONFIG.sectionPath}/`);
  console.log(`  + /${CONFIG.sectionPath}/sitemap.xml (guide URLs)`);
  console.log(`  + /sitemap-index.xml (points at your existing sitemap.xml AND the guide one)`);
  console.log(`  Analytics on generated pages: ${[CONFIG.ga4Id && "GA4", CONFIG.clarityProjectId && "Clarity"].filter(Boolean).join(" + ") || "none"}`);
  console.log(`  + /robots.txt`);
  console.log(`  Your existing sitemap.xml was NOT modified.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
