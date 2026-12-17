/* Restroom access pilot, Capital Region (Albany, Schenectady, Troy, Saratoga Springs and around),
 * Dec 2026.
 *
 * Any place in the area can be checked: there is no fixed list. `checked` holds only what someone
 * actually found at the door, with the date of the visit. Nothing goes in that was not seen.
 *
 *   state: 'open'      walk right in
 *          'customers' customers only
 *          'key'       ask for a key
 *          'code'      door code, ask staff
 *          'no'        no restroom for the public (Bathroom Now skips it)
 *   date:  'YYYY-MM-DD' of the visit
 *
 * A checked place is labelled "Restroom access checked" and Bathroom Now prefers it over an
 * unchecked place up to 0.3 mi or 2 min closer (app.js: preferVerifiedAccess). `area` is the
 * pilot region, used only to tag Bathroom Now answers there in analytics (pilot: true).
 */
window.PILOT_ACCESS = {
  area: { lat: 42.80, lng: -73.80, miles: 25 },
  checked: {
    // 'schdy-erie': { state: 'customers', date: '2026-12-18' },
  },
};
