# QR card print run: proof checklist

Goal: every printed card can be told apart in analytics, and each design is judged by
**directions opened per 100 cards handed out**.

Status: nothing below is verified yet. Every row is **pending** until you check it and write it in
`card-print-runs.json`.

## What's already in place (don't rebuild)

- **Link builder** (analytics.html → Link builder): keeps `utm_campaign=card_v2` and adds
  one `utm_content` per design. It lowercases and cleans the values for you.
- **Dashboard** (analytics.html → "By campaign and card"): shows sessions per design.
  New on branch `review/dec16-fixes`:
  - a Directions column (the nightly pull now counts `directions_open` per campaign and design);
  - Cards out and Directions per 100 cards, read from `card-print-runs.json`.
- **Why tags matter:** 43 card_v2 sessions so far have no design tag (`(not set)`). They came
  from a card printed without `utm_content`. They can't be credited to a design, so keep them
  out of the comparison.

## 1. Before printing (per design)

- [ ] Pick a short tag, such as `card_v2` + `fold_teal` or `card_v2` + `sticker_round`.
      Lowercase, underscores, no spaces.
- [ ] Build the link in the Link builder:
      - Source: `card`
      - Medium: `print`
      - Campaign: `card_v2`
      - Content: the tag
- [ ] Download that design's QR. Never reuse one QR across two designs.
- [ ] Add a row to `card-print-runs.json`:
      - `campaign`: `card_v2`
      - `content`: the tag
      - `design`: a name you'll recognise
      - `printed`: the count you ordered

## 2. Physical proof (per design, before the full run)

Do this on a real iPhone, scanning the printed proof (not the screen).

- [ ] Open the Camera app, point it at the card and tap the banner.
- [ ] **The page opens on bathroomreport.app.** Before the app tidies the address, the full link
      should show `utm_campaign=card_v2&utm_content=<tag>`. A screenshot of the banner shows the
      whole link.
- [ ] Scan again in dim light, at arm's length. Also scan a card with a bent corner.
- [ ] Record the result in `proofScan`:
      - `date`
      - `device`, such as "iPhone 15, iOS 18"
      - `landedTagged`: true or false

## 3. Check the tag reached analytics

- [ ] GA4 → Realtime, within a few minutes of the proof scan: you should see the visit with
      campaign `card_v2` and content `<tag>`.
- [ ] The next day, after the 5 AM pull, the dashboard's "By campaign and card" table should show
      a row for `card_v2` / `<tag>`.
- [ ] Set `proofScan.seenInAnalytics` to true. If it doesn't show after 48 hours, don't print
      the run. Check the link first.

## 4. Handing cards out

- [ ] Set `cardsDistributed` to cards actually handed out, not printed. Update it as you go.
      Leave it null for a design that isn't out yet. The dashboard shows it as pending.
- [ ] Note where each batch went in `design` or a new field (for example, "Stewart's Rt 9W
      counter, 50").

## 5. Comparing designs

**Directions per 100 cards = directions_open ÷ cardsDistributed × 100**, per design.

- [ ] Wait until each design has at least 100 cards out and two weeks on the street.
- [ ] Compare designs with the same campaign only (`card_v2`).
- [ ] Ignore `(not set)`. Those scans came from an untagged card.

## Limits to keep in mind

- Ad blockers and declined consent hide some visits and directions. Treat the rate as a
  comparison between designs, not an exact count.
- On the current live version, directions opened through a web map link (mostly desktop) aren't
  counted. The branch fixes this: both paths now send `directions_open`.
- The `directions_open` count per design starts with the first nightly pull after the branch
  ships. Earlier days stay blank.

## Pending (can't be verified from the code)

| Item | Status |
|---|---|
| Each design's tag lands on a real iPhone scan | pending: needs a printed proof |
| Tag visible in GA4 Realtime / dashboard | pending: needs a proof scan |
| Cards handed out per design | pending: fill `card-print-runs.json` |
| Directions per 100 cards | pending: needs the branch shipped, a nightly pull and the counts above |
