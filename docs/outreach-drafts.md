# Outreach drafts (Dec 2026)

Rules of thumb: post as yourself, say you built it, ask for feedback rather than promote, and
read each group's self-promotion rule first. For support groups, message a moderator before
posting. Every link carries UTM tags so the dashboard shows which post worked.

## 1. Gig and delivery drivers (r/doordash_drivers, r/UberEatsDrivers, r/InstacartShoppers, local driver Facebook groups)

Link: `https://bathroomreport.app/?utm_source=reddit&utm_medium=social&utm_campaign=drivers`

**Title:** Built a free map of bathrooms you can actually use between orders. Looking for driver feedback.

I got tired of guessing which gas station or coffee shop will let me in, so I built Bathroom
Report. It's a free web app, with no account and no ads. Tap "Bathroom Now" and it sends you to
the closest place that's open, with directions in whatever maps app you use. It covers about
100k spots: Wawa, Sheetz, QuikTrip, Love's, Pilot, Buc-ee's, rest areas, public restrooms and more.
It shows hours and whether a place is customers-only.

What would make this useful on a shift? I'm especially interested in places that turned you away,
or ones that are always open late.

## 2. IBD / Crohn's / colitis (contact moderators first: r/CrohnsDisease, r/UlcerativeColitis, Crohn's & Colitis Foundation local chapters)

Link: `https://bathroomreport.app/?utm_source=reddit&utm_medium=social&utm_campaign=ibd`

**Message to moderators:** Hi, I built a free bathroom finder (no ads, no account, no data sold).
It shows the nearest restroom that's open right now, with hours, whether it's customers-only and
step-free access where known. Would it be OK to share it with the group, or would you prefer to
look at it first? Happy to add anything your members would find useful.

**Post (if approved):** For the "I can't wait" moments: Bathroom Report is a free map of
restrooms that are open now. One tap, "Bathroom Now", picks the closest one and opens directions.
It says when hours or access aren't confirmed instead of guessing. Feedback welcome, especially
places that should be on it.

## 3. Road trips and truckers (r/roadtrip, r/Truckers, RV Facebook groups)

Link: `https://bathroomreport.app/guide/highways/?utm_source=reddit&utm_medium=social&utm_campaign=roadtrip`

**Title:** Free interstate bathroom guide: rest areas, travel centers and 24-hour stops by highway.

There's a page for each interstate listing rest areas, travel centers and convenience stores
within a mile of the road, with hours. On the road, "Bathroom Now" in the app ranks rest areas on
your side of the highway first. No account, no ads. What's the worst stretch you know for
finding one? I'm using that to decide what to add next.

## Google / Bing (needs Dave once)

- A `site:bathroomreport.app` search returned no pages from the site, even though the
  sitemaps list about 49,000 guide pages. Check the Search Console Coverage report.
- Google Search Console: add the property, submit `https://bathroomreport.app/sitemap-index.xml`,
  then use URL Inspection → "Request indexing" on the home page, /guide/ and /guide/highways/.
- Bing Webmaster Tools: import from Search Console. This also feeds ChatGPT search, Copilot and
  DuckDuckGo.
- Possible follow-up: IndexNow (one key file on the site plus a nightly ping of changed URLs),
  so Bing and others pick up new pages without a sign-in.
