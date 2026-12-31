#!/usr/bin/env node
/*
 * BathroomReport — nightly analytics pull
 * ------------------------------------------------------------
 * Reads GA4 and Microsoft Clarity, merges the results into
 * analytics-data.json, and leaves it for the workflow to commit.
 * analytics.html reads that file. No credential ever reaches a browser.
 *
 * Pure Node, no dependencies — same as generate-static-pages.js. The service
 * account JWT is signed with the built-in crypto module rather than pulling in
 * googleapis, which is ~50 MB of transitive dependencies for two HTTP calls.
 *
 * Env:
 *   GA4_PROPERTY_ID    numeric property id (NOT the G- measurement id)
 *   GA4_SA_KEY         the service account JSON key, whole file, as a string
 *   CLARITY_TOKEN      Clarity Settings -> Data Export -> API token
 *
 * WHY THE FILE ACCUMULATES: Clarity's API only serves the previous 1-3 days and
 * there is no way to ask for anything older. Whatever is not captured within
 * three days is gone permanently. So this MERGES into the existing file and
 * never rewrites history. GA4 has no such limit and is re-fetched each run.
 * ------------------------------------------------------------
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");

const OUT = path.join(process.cwd(), "analytics-data.json");
const GA4_LOOKBACK_DAYS = 90;   // GA4 backfills freely; re-pull a wide window each run.

/* ============================================================
 * HTTP (promisified, tiny)
 * ==========================================================*/
function request(url, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method, headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, body: data }));
      }
    );
    req.on("error", reject);
    req.setTimeout(30000, () => req.destroy(new Error("request timed out")));
    if (body) req.write(body);
    req.end();
  });
}

/* ============================================================
 * GOOGLE AUTH — service account JWT -> access token
 * ==========================================================*/
const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function googleAccessToken(keyJson, scope = "https://www.googleapis.com/auth/analytics.readonly") {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: keyJson.client_email,
    scope,
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  }));
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const sig = b64url(signer.sign(keyJson.private_key));
  const assertion = `${header}.${claim}.${sig}`;

  const res = await request("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (res.status !== 200) throw new Error(`token exchange failed (${res.status}): ${res.body.slice(0, 300)}`);
  return JSON.parse(res.body).access_token;
}

/* ============================================================
 * GA4 DATA API
 * ==========================================================*/
async function runReport(token, propertyId, spec) {
  const res = await request(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(spec),
    }
  );
  if (res.status !== 200) throw new Error(`runReport ${res.status}: ${res.body.slice(0, 400)}`);
  return JSON.parse(res.body);
}

// GA4 returns every value as a string; rows are positional against the requested headers.
const rows = (r) => (r.rows || []).map((row) => ({
  dims: (row.dimensionValues || []).map((d) => d.value),
  mets: (row.metricValues || []).map((m) => Number(m.value) || 0),
}));
const dateRange = (days) => [{ startDate: `${days}daysAgo`, endDate: "today" }];

/* Each of these is one API request. Standard properties get 200,000 tokens a day and most
 * requests cost under 10, so a nightly run of seven is roughly 0.03% of the quota. */
async function pullGA4(token, propertyId) {
  const out = {};

  // 1. Daily headline numbers. activeUsers is the unique-people number; newUsers is
  //    first-ever visits, which is NOT the same as accounts created (see sign_up below).
  const daily = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [
      { name: "activeUsers" }, { name: "newUsers" },
      { name: "sessions" }, { name: "screenPageViews" },
      { name: "userEngagementDuration" },
    ],
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 400,
  });
  out.daily = {};
  for (const r of rows(daily)) {
    out.daily[isoDate(r.dims[0])] = {
      activeUsers: r.mets[0], newUsers: r.mets[1],
      sessions: r.mets[2], pageViews: r.mets[3],
      engagementSec: r.mets[4],   // seconds the app was in the foreground; ÷ sessions = time per visit
    };
  }

  // 2. Accounts created per day. Counts the sign_up event app.js fires after the Firebase
  //    account actually exists — so abandoned and failed signups are not in here.
  const signups = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "sign_up" } } },
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 400,
  });
  out.signupsByDate = {};
  for (const r of rows(signups)) out.signupsByDate[isoDate(r.dims[0])] = r.mets[0];

  // 3. Where traffic came from. Source/medium rather than GA4's Default Channel Group on
  //    purpose: print media like the cards and the shirt land in "Unassigned" under the
  //    channel grouping, which hides exactly the thing we want to see.
  const sources = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "sessionSource" }, { name: "sessionMedium" }],
    metrics: [{ name: "sessions" }, { name: "activeUsers" }],
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: 50,
  });
  out.sources = rows(sources).map((r) => ({
    source: r.dims[0], medium: r.dims[1], sessions: r.mets[0], users: r.mets[1],
  }));

  /* 3b. The same split, one row per day, for the dashboard's last day / 3 / 7 day columns.
   *     A separate short report rather than adding `date` to the 90-day one: per-day rows over
   *     90 days would run to thousands and bury the file. 15 days covers the 7-day window, the
   *     7 days before it for comparison, and today's partial day the page leaves out.
   *     Sessions only — users can't be summed across days without double-counting. */
  const sourcesByDay = await runReport(token, propertyId, {
    dateRanges: dateRange(15),
    dimensions: [{ name: "date" }, { name: "sessionSource" }, { name: "sessionMedium" }],
    metrics: [{ name: "sessions" }],
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 2000,
  });
  out.sourcesDaily = rows(sourcesByDay)
    .filter((r) => r.mets[0] > 0)
    .map((r) => ({
      date: isoDate(r.dims[0]), source: r.dims[1], medium: r.dims[2], sessions: r.mets[0],
    }));

  // 4. Campaign + content. utm_content is per card design, so this is which artwork
  //    actually gets scanned off a table.
  const campaigns = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "sessionCampaignName" }, { name: "sessionManualAdContent" }],
    metrics: [{ name: "sessions" }],
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: 50,
  });
  out.campaigns = rows(campaigns)
    .filter((r) => r.dims[0] && r.dims[0] !== "(not set)")
    .map((r) => ({ campaign: r.dims[0], content: r.dims[1] || "", sessions: r.mets[0] }));

  // 4b. Directions opened per campaign + card design: the outcome a printed card is for. The
  //     dashboard divides it by the cards handed out (card-print-runs.json) for a per-100 rate.
  const dirByContent = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "sessionCampaignName" }, { name: "sessionManualAdContent" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "directions_open" } } },
    limit: 100,
  });
  const dirKey = (c, k) => `${c}|${k || ""}`;
  const dirs = {};
  for (const r of rows(dirByContent)) dirs[dirKey(r.dims[0], r.dims[1])] = r.mets[0];
  for (const c of out.campaigns) c.directions = dirs[dirKey(c.campaign, c.content)] || 0;

  // 5. Events we deliberately fire: sign_up, login, share, shop_click, guide_cta_click,
  //    deeplink_open, rating_submit, bathroom_now.
  const events = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "eventName" }],
    metrics: [{ name: "eventCount" }],
    orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
    limit: 60,
  });
  // v2.66: install_prompt (shown/dismissed/accepted/installed), page_404 (dead URLs still
  // being visited), list_range and my_reports — so the growth changes can be judged.
  const KEEP = new Set(["sign_up", "login", "share", "shop_click", "guide_cta_click",
    "deeplink_open", "rating_submit", "bathroom_now", "visit_check", "rate_signin",
    "install_prompt", "page_404", "list_range", "my_reports", "cant_wait", "anon_rating", "where_inside",
    "directions_open", "google_reviews", "guide_closest", "guide_open_now", "guide_filter",
    "got_in", "correction", "trip_plan"]);
  out.events = {};
  for (const r of rows(events)) if (KEEP.has(r.dims[0])) out.events[r.dims[0]] = r.mets[0];

  /* 5a. Taps in the app per day — the events app.js and the guide pages fire when someone
   *     presses something. Arrivals (deeplink_open, page_404) and prompts the app shows on its
   *     own (install_prompt) are left out, so this counts people doing things, not visits. */
  const TAPS = ["bathroom_now", "directions_open", "share", "rating_submit", "visit_check",
    "list_range", "cant_wait", "where_inside", "shop_click", "guide_cta_click", "login",
    "sign_up", "rate_signin", "my_reports", "anon_rating", "guide_open_now", "guide_filter"];
  // guide_closest is left out: it also fires by itself for someone who already shares location.
  const taps = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: TAPS } } },
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 400,
  });
  out.tapsByDate = {};
  for (const r of rows(taps)) out.tapsByDate[isoDate(r.dims[0])] = r.mets[0];

  /* 5b. Ratings per day — the conversion the whole project runs on, and the only number here
   *     that says the app is working rather than just being visited. */
  const ratings = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "rating_submit" } } },
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 400,
  });
  out.ratingsByDate = {};
  for (const r of rows(ratings)) out.ratingsByDate[isoDate(r.dims[0])] = r.mets[0];

  /* 5c. The Bathroom Now funnel, split by outcome. Needs the `outcome` custom dimension
   *     registered; without it this is just a total with no breakdown, so it fails soft. */
  try {
    const bn = await runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: [{ name: "customEvent:outcome" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "bathroom_now" } } },
      limit: 10,
    });
    out.bathroomNow = {};
    for (const r of rows(bn)) out.bathroomNow[r.dims[0]] = r.mets[0];
  } catch (e) {
    console.warn("  ! bathroom_now outcome breakdown unavailable — register `outcome` under Admin → Custom definitions");
    out.bathroomNow = null;
  }

  /* 5c2. What happened at the restroom, as told by people who were there: the "Did you get in?" question
   *      (visit_check after directions, got_in on the card) and corrections sent. Opening directions is
   *      not an answer, so it is never counted here. */
  try {
    const an = await runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: [{ name: "eventName" }, { name: "customEvent:action" }, { name: "customEvent:outcome" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["visit_check", "got_in", "correction"] } } },
      limit: 200,
    });
    out.answers = rows(an).map((r) => ({ event: r.dims[0], action: r.dims[1], outcome: r.dims[2], count: r.mets[0] }));
  } catch (e) {
    console.warn("  ! answers breakdown unavailable — register `action` and `outcome` under Admin → Custom definitions");
    out.answers = null;
  }

  /* 5d. Where Bathroom Now came up empty: the "nothing nearby" and "all nearby out of order"
   *     outcomes by city (GA's city, from the visitor's network, not their location; the app
   *     sends no coordinates). FlushPanel's "Couldn't find" tab reads this. Needs the same
   *     `outcome` dimension as 5c, and fails soft the same way. */
  try {
    const nf = await runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: [{ name: "customEvent:outcome" }, { name: "city" }, { name: "region" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [
        { filter: { fieldName: "eventName", stringFilter: { value: "bathroom_now" } } },
        { filter: { fieldName: "customEvent:outcome", inListFilter: { values: ["none_found", "all_out_of_order"] } } },
      ] } },
      limit: 200,
    });
    out.noneFound = rows(nf).map(r => ({ outcome: r.dims[0], city: r.dims[1], state: r.dims[2], count: r.mets[0] }))
      .sort((a, b) => b.count - a.count);
  } catch (e) {
    console.warn("  ! no-result-by-city unavailable — register `outcome` under Admin → Custom definitions");
    out.noneFound = null;
  }

  /* 5e. Coming back. app.js and the guide pages send return_visit on a visitor's 2nd+ visit,
   *     counted on their phone (GA loses Safari IDs after 7 days, so its new/returning split
   *     undercounts returns). Per day needs no custom dimension; the gap breakdown needs `gap`. */
  const rv = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "return_visit" } } },
    limit: 400,
  });
  out.returnsByDate = {};
  for (const r of rows(rv)) out.returnsByDate[isoDate(r.dims[0])] = r.mets[0];
  try {
    const rg = await runReport(token, propertyId, {
      dateRanges: dateRange(28),
      dimensions: [{ name: "customEvent:gap" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "return_visit" } } },
      limit: 20,
    });
    out.returnGaps = {};
    for (const r of rows(rg)) out.returnGaps[r.dims[0]] = r.mets[0];
  } catch (e) {
    console.warn("  ! return gap breakdown unavailable — register `gap` under Admin → Custom definitions");
    out.returnGaps = null;
  }

  /* 5f. The home-screen funnel (install_prompt): shown → installed / dismissed, 28 days, split by
   *     where it was offered. Needs the `action` and `reason` custom dimensions. */
  try {
    const ip = await runReport(token, propertyId, {
      dateRanges: dateRange(28),
      dimensions: [{ name: "customEvent:action" }, { name: "customEvent:reason" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "install_prompt" } } },
      limit: 50,
    });
    out.installFunnel = rows(ip).map(r => ({ action: r.dims[0], reason: r.dims[1], count: r.mets[0] }));
    // The guide's "Found it? Send it" prompt, which takes turns with the home-screen bar.
    const sp = await runReport(token, propertyId, {
      dateRanges: dateRange(28),
      dimensions: [{ name: "customEvent:action" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "share_prompt" } } },
      limit: 20,
    });
    out.sharePrompt = {};
    for (const r of rows(sp)) out.sharePrompt[r.dims[0]] = r.mets[0];
  } catch (e) {
    console.warn("  ! home-screen funnel unavailable — register `action` and `reason` under Admin → Custom definitions");
    out.installFunnel = null;
  }

  // 6. Guide landing pages — which SEO pages Google actually sends people to.
  const landing = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "landingPage" }],
    metrics: [{ name: "sessions" }],
    dimensionFilter: {
      filter: { fieldName: "landingPage", stringFilter: { matchType: "CONTAINS", value: "/guide/" } },
    },
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: 25,
  });
  out.guidePages = rows(landing).map((r) => ({ page: r.dims[0], sessions: r.mets[0] }));

  /* 6b. What people did after landing on a guide page: visits, pages seen, and how many visits
   *     went on into the app (guide_cta_click) or to directions (directions_open). Joined on the
   *     analytics page with Search Console's search -> page rows. Last 28 days, to match. */
  const guideFilter = { filter: { fieldName: "landingPage", stringFilter: { matchType: "BEGINS_WITH", value: "/guide/" } } };
  const gNext = await runReport(token, propertyId, {
    dateRanges: dateRange(28),
    dimensions: [{ name: "landingPage" }],
    metrics: [{ name: "sessions" }, { name: "screenPageViews" }],
    dimensionFilter: guideFilter,
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: 500,
  });
  const gEv = await runReport(token, propertyId, {
    dateRanges: dateRange(28),
    dimensions: [{ name: "landingPage" }, { name: "eventName" }],
    metrics: [{ name: "sessions" }],
    dimensionFilter: { andGroup: { expressions: [guideFilter, {
      filter: { fieldName: "eventName", inListFilter: { values: ["guide_cta_click", "directions_open"] } } }] } },
    limit: 1000,
  });
  const next = {};
  for (const r of rows(gNext)) next[r.dims[0]] = { sessions: r.mets[0], views: r.mets[1], toApp: 0, directions: 0 };
  for (const r of rows(gEv)) {
    const e = next[r.dims[0]] || (next[r.dims[0]] = { sessions: 0, views: 0, toApp: 0, directions: 0 });
    if (r.dims[1] === "guide_cta_click") e.toApp = r.mets[0]; else e.directions = r.mets[0];
  }
  out.guideNext = next;

  /* 6c. The same question by KIND of guide page and by day, so a change to one kind can be judged
   *     before and after, with the others as the comparison (city pages changed Dec 30, 2026).
   *     Asked by day rather than by page, because the per-page list above stops at 500 pages.
   *     Every number is VISITS, so "any" is not app + directions: one visit can do both. */
  try {
    const land = (re) => ({ filter: { fieldName: "landingPage", stringFilter: { matchType: "FULL_REGEXP", value: re } } });
    const did = (names) => ({ filter: { fieldName: "eventName", inListFilter: { values: names } } });
    const KINDS = {
      city: [land("/guide/places/[^/]+/[^/]+/?")],
      store: [land("/guide/[^/]+/[^/]+/?"), { notExpression: land("/guide/(places|highways|showers)/.*") }],
      highway: [land("/guide/highways/.+")],
      showers: [land("/guide/showers(/.*)?")],
    };
    const FIELD = { guide_cta_click: "app", directions_open: "dir", guide_closest: "near", guide_open_now: "open", guide_filter: "filter" };
    const ask = (dims, expressions) => runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: dims.map((name) => ({ name })),
      metrics: [{ name: "sessions" }],
      dimensionFilter: { andGroup: { expressions } },
      limit: 2000,
    });
    const kinds = {};
    for (const [kind, where] of Object.entries(KINDS)) {
      const days = kinds[kind] = {};
      const at = (d) => { const k = isoDate(d); return days[k] || (days[k] = { visits: 0, any: 0 }); };
      for (const r of rows(await ask(["date"], where))) at(r.dims[0]).visits = r.mets[0];
      for (const r of rows(await ask(["date"], [...where, did(["guide_cta_click", "directions_open"])]))) at(r.dims[0]).any = r.mets[0];
      for (const r of rows(await ask(["date", "eventName"], [...where, did(Object.keys(FIELD))]))) at(r.dims[0])[FIELD[r.dims[1]]] = r.mets[0];
    }
    out.guideKinds = kinds;
  } catch (e) {
    console.warn("  ! guide page kinds unavailable: " + e.message);
    out.guideKinds = null;
  }
  /* How Closest went on city pages: found / auto (already allowed) / denied / failed, 28 days. */
  try {
    const gc = await runReport(token, propertyId, {
      dateRanges: dateRange(28),
      dimensions: [{ name: "customEvent:outcome" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "guide_closest" } } },
      limit: 10,
    });
    out.guideClosest = {};
    for (const r of rows(gc)) out.guideClosest[r.dims[0]] = r.mets[0];
  } catch (e) {
    out.guideClosest = null;
  }

  /* 7. Where people are, by state. This is the one that tells you whether the map is only
   *    useful in the Northeast — coverage is densest where the chains you enriched operate, so
   *    a state with traffic and thin data is the next enrichment target. */
  const states = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "region" }, { name: "country" }],
    metrics: [{ name: "activeUsers" }, { name: "sessions" }],
    orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
    limit: 60,
  });
  out.states = rows(states)
    .filter((r) => r.dims[0] && r.dims[0] !== "(not set)")
    .map((r) => ({ state: r.dims[0], country: r.dims[1], users: r.mets[0], sessions: r.mets[1] }));

  // 8. City level. Same data one notch finer — useful for spotting whether a state's traffic is
  //    one metro or genuinely spread out.
  const cities = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "city" }, { name: "region" }],
    metrics: [{ name: "activeUsers" }],
    orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
    limit: 40,
  });
  out.cities = rows(cities)
    .filter((r) => r.dims[0] && r.dims[0] !== "(not set)")
    .map((r) => ({ city: r.dims[0], state: r.dims[1], users: r.mets[0] }));

  /* 9. Stale /guide/ URLs. `resolved` is a custom event parameter, and GA4 will reject the
   *    query outright until it is registered under Admin -> Custom definitions. That is a
   *    setup step, not a failure, so this one is allowed to come back empty without taking
   *    the whole run down with it. */
  try {
    const stale = await runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: [{ name: "customEvent:resolved" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "deeplink_open" } } },
      limit: 10,
    });
    out.deeplinkResolved = {};
    for (const r of rows(stale)) out.deeplinkResolved[r.dims[0]] = r.mets[0];
  } catch (e) {
    console.warn("  ! deeplink resolved breakdown unavailable — register `resolved` under Admin → Custom definitions");
    out.deeplinkResolved = null;
  }

  return out;
}

/* ============================================================
 * SHOP — the Fourthwall store's own GA4 property
 * ------------------------------------------------------------
 * Fourthwall created this property itself (account "Fourthwall shops") and locks the
 * measurement ID in its dashboard, so the store can't report into the app's property.
 * Same service account, second property: it only needs Viewer on this one too.
 * Fourthwall fires the standard ecommerce events on its own — page_view, view_item,
 * add_to_cart, begin_checkout, purchase — so this is the funnel after shop_click.
 * ==========================================================*/
const SHOP_EVENTS = ["page_view", "view_item", "add_to_cart", "begin_checkout", "purchase"];

async function pullShop(token, propertyId) {
  const out = {};

  // 1. Daily visits, so the dashboard can show 7-day numbers next to the app's.
  const daily = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "date" }],
    metrics: [{ name: "activeUsers" }, { name: "sessions" }],
    orderBys: [{ dimension: { dimensionName: "date" } }],
    limit: 400,
  });
  out.daily = {};
  for (const r of rows(daily)) {
    out.daily[isoDate(r.dims[0])] = { activeUsers: r.mets[0], sessions: r.mets[1] };
  }

  // 2. The funnel, as event totals over 90 days.
  const funnel = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "eventName" }],
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: SHOP_EVENTS } } },
    limit: 20,
  });
  out.funnel = {};
  for (const e of SHOP_EVENTS) out.funnel[e] = 0;
  for (const r of rows(funnel)) out.funnel[r.dims[0]] = r.mets[0];

  // 3. Where shop visitors came from. utm_source=bathroomreport.app marks the app's own links.
  const sources = await runReport(token, propertyId, {
    dateRanges: dateRange(GA4_LOOKBACK_DAYS),
    dimensions: [{ name: "sessionSource" }, { name: "sessionMedium" }, { name: "sessionCampaignName" }],
    metrics: [{ name: "sessions" }],
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: 25,
  });
  out.sources = rows(sources).map((r) => ({
    source: r.dims[0], medium: r.dims[1], campaign: r.dims[2], sessions: r.mets[0],
  }));

  // 4. Which products get looked at. Item-scoped; fails soft if Fourthwall sends no item data.
  try {
    const items = await runReport(token, propertyId, {
      dateRanges: dateRange(GA4_LOOKBACK_DAYS),
      dimensions: [{ name: "itemName" }],
      metrics: [{ name: "itemsViewed" }, { name: "itemsAddedToCart" }, { name: "itemsPurchased" }],
      orderBys: [{ metric: { metricName: "itemsViewed" }, desc: true }],
      limit: 15,
    });
    out.items = rows(items)
      .filter((r) => r.dims[0] && r.dims[0] !== "(not set)")
      .map((r) => ({ name: r.dims[0], viewed: r.mets[0], carted: r.mets[1], bought: r.mets[2] }));
  } catch (e) {
    console.warn("  ! shop item breakdown unavailable —", e.message.slice(0, 120));
    out.items = null;
  }

  return out;
}

// GA4 hands back dates as "20260803".
const isoDate = (yyyymmdd) =>
  `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;

/* ============================================================
 * CLARITY
 * ==========================================================*/
/* The API allows 10 requests per project per day and serves at most the trailing 3 days. What it
 * will NOT do is break a multi-day window down by day: ask for 3 days and you get one lump total
 * covering all three. So the normal run asks for 1 day, which is unambiguously yesterday.
 *
 * That makes a missed night permanent — and GitHub drops scheduled runs under load, so it will
 * happen. The way back in is arithmetic: a 2-day total minus the day already on file leaves the
 * day that is missing. Same for 3. One extra request per recovered day, out of a budget where
 * nine go unused every night.
 *
 * Beyond 3 days there is no recovering anything, by design of the API. */
async function clarityRequest(numOfDays) {
  const res = await request(
    `https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=${numOfDays}`,
    { headers: { Authorization: `Bearer ${process.env.CLARITY_TOKEN}`, "Content-Type": "application/json" } }
  );
  if (res.status === 429) throw new Error("Clarity rate limit hit (10/project/day)");
  if (res.status !== 200) throw new Error(`Clarity ${res.status}: ${res.body.slice(0, 300)}`);

  const payload = JSON.parse(res.body);
  // Response is an array of { metricName, information: [ {...} ] }. With no dimension
  // requested each metric has a single totals row.
  const flat = {};
  for (const m of Array.isArray(payload) ? payload : []) {
    const info = (m.information && m.information[0]) || {};
    for (const [k, v] of Object.entries(info)) {
      const n = Number(v);
      flat[`${m.metricName}.${k}`] = Number.isFinite(n) ? n : v;
    }
  }
  return flat;
}

/* Only counts survive subtraction.
 *
 * A 3-day window reports averages and percentages across the whole window — average scroll
 * depth, sessions-with-metric percentage, pages per session. Subtracting two of those produces
 * a number that looks plausible and means nothing. Reconstructed days therefore carry the
 * additive metrics only, and say so.
 *
 * A key also has to be present in EVERY known day before it can be subtracted. Miss that and a
 * day lacking the key contributes zero to the sum, so the whole window's total lands on the
 * reconstructed day — a wrong number with nothing marking it as wrong. This is what makes it
 * safe to build on an earlier reconstruction: those carry only additive keys, so the
 * intersection is exactly the set that subtracts correctly. */
const isAdditive = (key) => !/percentage|average|avg|rate/i.test(key);

function subtractDays(total, known) {
  const out = {}, dropped = [];
  for (const [k, v] of Object.entries(total)) {
    if (typeof v !== "number") continue;
    if (!isAdditive(k)) { dropped.push(k); continue; }
    if (!known.every(day => typeof day[k] === "number")) { dropped.push(k); continue; }
    const sum = known.reduce((t, day) => t + day[k], 0);
    // Clamp: bot reclassification can shift a total slightly after the fact, and a negative
    // count is more misleading than a zero.
    out[k] = Math.max(0, v - sum);
  }
  out._recovered = true;
  out._droppedMetrics = dropped.length;
  return out;
}

const isoOffset = (daysAgo) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
};

/* Returns { day: snapshot } for whatever it managed to get, plus how many requests it spent. */
async function pullClarity(existingDaily) {
  const got = {};
  let calls = 0;

  // Day 1 — yesterday. Always the first ask: it is the only window that needs no arithmetic.
  const d1 = isoOffset(1);
  if (existingDaily[d1]) {
    console.log(`Clarity: ${d1} already captured — left alone`);
  } else {
    got[d1] = await clarityRequest(1); calls++;
    console.log(`Clarity: ok — captured ${d1}`);
  }

  /* Backfill 2 and 3 days ago if they are missing AND everything more recent is on file,
   * because the subtraction needs every other day in the window to be known. */
  for (const back of [2, 3]) {
    const day = isoOffset(back);
    if (existingDaily[day] || got[day]) continue;

    const newer = [];
    for (let i = 1; i < back; i++) {
      const k = isoOffset(i);
      const snap = got[k] || existingDaily[k];
      if (snap) newer.push(snap);
    }
    if (newer.length !== back - 1) {
      console.warn(`Clarity: can't reconstruct ${day} — a more recent day is also missing`);
      continue;
    }
    try {
      const total = await clarityRequest(back); calls++;
      got[day] = subtractDays(total, newer);
      console.log(`Clarity: reconstructed ${day} from the ${back}-day total (counts only)`);
    } catch (e) {
      console.warn(`Clarity: reconstruction of ${day} failed — ${e.message}`);
      break;   // out of budget or the API is unhappy; stop asking
    }
  }

  return { days: got, calls };
}

/* ============================================================
 * SEARCH CONSOLE
 * ==========================================================*/
/* Google leaves rare searches out of any report that asks for the words, to protect whoever typed them.
 * Up to Dec 31, 2026 the only report here asked for search + page + device together, so the rows added up
 * to about 1% of the times we were shown and page totals built from them were far too low. Now:
 *   totals  the whole site, no breakdown           true
 *   pages   by page only                           true per page; Google keeps the top rows only
 *   kinds   by kind of page, each its own filter   true per kind
 *   queries by search only                         named searches; queryShare says how much that covers
 *   rows    search + page + device                 examples to show under a page, never to be added up  */
const GUIDE_KINDS = {
  city: "/guide/places/[^/]+/[^/]+/?$",
  state: "/guide/places/[^/]+/?$",
  showers: "/guide/showers(/.*)?$",
  highway: "/guide/highways(/.*)?$",
  chain: "/guide/[^/]+/?$",
  store: "/guide/[^/]+/[^/]+/?$",
};
function guideKind(p) {
  if (!p.startsWith("/guide/")) return "app";
  if (/^\/guide\/((places|index.html)\/?)?$/.test(p)) return "guide home";
  for (const [k, re] of Object.entries(GUIDE_KINDS)) if (new RegExp("^" + re).test(p)) return k;
  return "other";
}
async function pullSearchConsole(token, site, day, prev) {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  // One report, every page of it: 25,000 rows a request until a short one comes back.
  const ask = async (dimensions, from, to, extra = {}, max = 100000) => {
    const all = [];
    for (let startRow = 0; startRow < max; startRow += 25000) {
      const res = await request(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ startDate: from, endDate: to, dimensions, rowLimit: 25000, startRow, ...extra }),
      });
      if (res.status !== 200) throw new Error(`${res.status}: ${res.body.slice(0, 300)}`);
      const got = JSON.parse(res.body).rows || [];
      all.push(...got);
      if (got.length < 25000) break;
    }
    return all;
  };
  const from = day(30), to = day(2), short = (u) => u.replace(/^https?:\/\/[^/]+/, "");
  const nums = (r) => ({ clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 10) / 10 });
  const add = (list) => { const t = list.reduce((a, r) => (a.clicks += r.clicks, a.impressions += r.impressions, a.w += r.position * r.impressions, a), { clicks: 0, impressions: 0, w: 0 });
    return { clicks: t.clicks, impressions: t.impressions, position: t.impressions ? Math.round(t.w / t.impressions * 10) / 10 : 0 }; };
  const whole = await ask([], from, to);
  const totals = whole[0] ? nums(whole[0]) : { clicks: 0, impressions: 0, position: 0 };
  const pages = (await ask(["page"], from, to)).map((r) => ({ page: short(r.keys[0]), ...nums(r) }));
  const queries = (await ask(["query"], from, to)).map((r) => ({ query: r.keys[0], ...nums(r) }));
  const joined = (await ask(["query", "page", "device"], from, to, {}, 25000)).map((r) => ({ query: r.keys[0], page: short(r.keys[1]), device: r.keys[2], ...nums(r) }));
  const daily = {};
  for (const r of await ask(["date"], day(92), to)) daily[r.keys[0]] = { clicks: r.clicks, impressions: r.impressions };
  const kinds = {};
  for (const p of pages) { const k = kinds[guideKind(p.page)] || (kinds[guideKind(p.page)] = []); k.push(p); }
  for (const k of Object.keys(kinds)) kinds[k] = { pages: kinds[k].length, ...add(kinds[k]) };
  /* By day for each kind of guide page, 90 days: before and after a change, with the others to compare.
   * "store" also matches the pages the other kinds own, so those are taken away again. */
  const NOT_STORE = "/guide/(places|highways|showers)/";
  const kindDaily = {};
  for (const k of ["city", "showers", "highway", "chain", "store"]) {
    const filters = [{ dimension: "page", operator: "includingRegex", expression: "^https?://[^/]+" + GUIDE_KINDS[k] }];
    if (k === "store") filters.push({ dimension: "page", operator: "excludingRegex", expression: NOT_STORE });
    if (k === "chain") filters.push({ dimension: "page", operator: "excludingRegex", expression: "/guide/(places|highways|showers)/?$" });
    kindDaily[k] = {};
    for (const r of await ask(["date"], day(92), to, { dimensionFilterGroups: [{ filters }] })) kindDaily[k][r.keys[0]] = [r.clicks, r.impressions];
  }
  const by = (a, b) => b.clicks - a.clicks || b.impressions - a.impressions;
  const named = queries.reduce((a, r) => a + r.impressions, 0);
  const topPages = pages.slice().sort(by).slice(0, 400), keep = new Set(topPages.slice(0, 60).map((p) => p.page));
  return { site, from, to, totals, kinds, kindDaily,
    pageCount: pages.length, pages: topPages,
    queryCount: queries.length, queryShare: totals.impressions ? Math.round(named / totals.impressions * 1000) / 1000 : 0,
    queries: queries.sort(by).slice(0, 300),
    rows: joined.filter((r) => keep.has(r.page)).sort(by).slice(0, 1000),
    daily: Object.keys(daily).length ? daily : (prev && prev.daily) || {} };
}

/* ============================================================
 * MAIN
 * ==========================================================*/
function loadExisting() {
  try { return JSON.parse(fs.readFileSync(OUT, "utf8")); }
  catch (e) { return { ga4: {}, clarity: { daily: {} } }; }
}

async function main() {
  const prev = loadExisting();
  const next = {
    generated: new Date().toISOString(),
    ga4: prev.ga4 || {},
    clarity: prev.clarity && prev.clarity.daily ? prev.clarity : { daily: {} },
    errors: [],
  };

  // ---- GA4 -------------------------------------------------
  const propertyId = process.env.GA4_PROPERTY_ID;
  const rawKey = process.env.GA4_SA_KEY;
  if (propertyId && rawKey) {
    try {
      const token = await googleAccessToken(JSON.parse(rawKey));
      next.ga4 = await pullGA4(token, propertyId);
      const days = Object.keys(next.ga4.daily || {}).length;
      console.log(`GA4: ok — ${days} days, ${next.ga4.sources.length} sources, ` +
        `${next.ga4.campaigns.length} campaigns, ${(next.ga4.states || []).length} states`);
    } catch (e) {
      // Keep last night's GA4 data rather than blanking the dashboard over one bad night.
      console.error("GA4 failed:", e.message);
      next.errors.push(`ga4: ${e.message}`);
    }
  } else {
    console.warn("GA4 skipped — GA4_PROPERTY_ID / GA4_SA_KEY not set");
    next.errors.push("ga4: credentials not configured");
  }

  // ---- Search Console ----------------------------------------
  /* What people typed into Google, the guide page it showed, and the clicks it got — 28 days.
   * Needs the same service account added as a user on the Search Console property (Settings ->
   * Users and permissions, Restricted is enough). A failure keeps last night's rows. */
  next.searchConsole = prev.searchConsole || null;
  if (rawKey) {
    try {
      const token = await googleAccessToken(JSON.parse(rawKey), "https://www.googleapis.com/auth/webmasters.readonly");
      const site = process.env.GSC_SITE || "sc-domain:bathroomreport.app";
      const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
      next.searchConsole = await pullSearchConsole(token, site, day, prev.searchConsole);
      const t = next.searchConsole.totals;
      console.log(`Search Console: ok — ${t.clicks} clicks, ${t.impressions} shown; ${next.searchConsole.pageCount} pages, ` +
        `${next.searchConsole.queryCount} searches (${Math.round(next.searchConsole.queryShare * 100)}% of times shown have the search named)`);
    } catch (e) {
      console.error("Search Console failed:", e.message);
      next.errors.push(/\b403\b|PERMISSION_DENIED|forbidden/i.test(e.message)
        ? "searchConsole: the service account isn't a user on the Search Console property yet — add it under Settings → Users and permissions (Restricted)"
        : `searchConsole: ${e.message}`);
    }
  }

  // ---- Shop (separate GA4 property) -------------------------
  // A failure here keeps last night's shop numbers and never touches the app's.
  next.shop = prev.shop || null;
  const shopId = process.env.GA4_SHOP_PROPERTY_ID;
  if (shopId && rawKey) {
    try {
      const token = await googleAccessToken(JSON.parse(rawKey));
      next.shop = await pullShop(token, shopId);
      next.shop.propertyId = shopId;
      console.log(`Shop: ok — ${Object.keys(next.shop.daily).length} days, ` +
        `${next.shop.funnel.view_item} product views, ${next.shop.funnel.purchase} purchases`);
    } catch (e) {
      console.error("Shop failed:", e.message);
      next.errors.push(/\b403\b|PERMISSION_DENIED/.test(e.message)
        ? `shop: the service account can't read property ${shopId} — add it as a Viewer under Admin → Property access management in the "Fourthwall shops" account`
        : `shop: ${e.message}`);
    }
  }

  // ---- Clarity ---------------------------------------------
  if (process.env.CLARITY_TOKEN) {
    try {
      const { days, calls } = await pullClarity(next.clarity.daily);
      /* Never overwrite a day already captured. A re-run would otherwise replace a good
       * snapshot with whatever the API feels like returning, and there is no way to get the
       * original back. */
      for (const [day, snap] of Object.entries(days)) {
        if (!next.clarity.daily[day]) next.clarity.daily[day] = snap;
      }
      if (calls) console.log(`Clarity: used ${calls} of 10 requests today`);
    } catch (e) {
      console.error("Clarity failed:", e.message);
      next.errors.push(`clarity: ${e.message}`);
    }
  } else {
    console.warn("Clarity skipped — CLARITY_TOKEN not set");
    next.errors.push("clarity: token not configured");
  }

  // Trim Clarity history to two years so the committed file cannot grow without bound.
  const keys = Object.keys(next.clarity.daily).sort();
  if (keys.length > 730) {
    for (const k of keys.slice(0, keys.length - 730)) delete next.clarity.daily[k];
  }

  fs.writeFileSync(OUT, JSON.stringify(next, null, 2) + "\n");
  console.log(`Wrote ${OUT} (${Object.keys(next.clarity.daily).length} Clarity days retained)`);

  /* Exit 0 even on partial failure. A non-zero exit would fail the workflow and skip the
   * commit, which would throw away whatever DID come back — and for Clarity that day is then
   * unrecoverable. The errors array carries the problem through to the dashboard instead. */
}

main().catch((e) => { console.error("fatal:", e); process.exit(1); });
