# Regional café expansion — audit log

Source: BathroomReport-Claude-Handoff.zip (2026-12-16). Branch: `review/regional-cafes` (from main c2377fa1fd).
Rule for going live: every live record needs store-specific restroom evidence (official visitor
guide, OSM `toilets:access`, or a dated visitor report). `toilets=yes` alone = existence only →
inventory, not the map. Unknown access never goes live (the app only deprioritizes unknowns).

## Duplicate screen (handoff `check-duplicates.py`, run against this checkout)
68 files, 123,560 records parsed. Only `compact-locations.js` unparsed (it's a tool, not data).
3 flags, all in staged rows of chains not yet done:
- 7 Leaves, 18547 S Western Ave, Torrance — same address as Starbucks 1017590 (likely same plaza; review)
- 7 Leaves (same row) — also in regions/cafe-california.js
- Variety, 1269 Lexington Ave — 26.9 m from NYC Starbucks node 5090743953 (different businesses)
`confirmed-cafes-queued.json`: 385 queued OSM cafés; overlaps with this expansion: 7 Leaves (3),
Philz (3), Better Buzz (1), La Colombe (1). Remove from the queue when those chains are added.

## Dogwood Coffee — DONE (live-eligible 4 of 4)
Official roster: 4 cafes (dogwoodcoffee.com/pages/locations, checked 2026-12-16). None closed or coming soon.

| Cafe | Access | Evidence | Coordinates |
|---|---|---|---|
| St. Paul, 2700 University Ave W | customer | OSM toilets:access=customers, wheelchair, changing table (check_date 2026-12-05). The handoff's "public, ask for code" could not be reopened and is older than this survey. | OSM node 4054971392 |
| Grand, 53 Cleveland Ave S | customer | Official guide: bathroom shared with Davanni's. OSM toilets=yes, changing tables (2026-10-18). | OSM node 14180861183 (identity confirmed by phone; its street tag says Grand Ave) |
| Northeast, 1209 Tyler St NE | customer | Official guide: single-use restrooms; accessible one with changing table | third-party; Census match 60 m away — approximate |
| East Lake, 4021 E Lake St | customer | Official guide: one single-use restroom with changing table | third-party; Census match 48 m away — approximate |

Hours: official, stored as per-day `hours` plus `metroInfo.hoursRaw`. Official guide page for Grand gives ZIP 55108; roster and OSM give 55105 (used).
Integration: `msp-dogwood-locations.js`, registry `mspDogwood` (metro, customer, Twin Cities), script tags in index.html and flushpanel.html, FlushPanel CHAIN_TABLE.

## Remaining chains — not started
Think, Joe, Variety, Case Study, Tala (official page lists 3 cafes but no addresses), Houndstooth,
Coffee Commissary, Jaho, Panther, then the larger rosters. Held/dropped chains unchanged.
