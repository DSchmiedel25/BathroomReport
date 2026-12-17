/* Restroom access pilot (Albany & Schenectady), Dec 2026.
 *
 * Twelve stops whose restroom access is being checked IN PERSON. `stops` is the pilot list;
 * `checked` holds only what someone actually found at the door, with the date. Nothing goes in
 * `checked` that was not seen: an empty entry is the honest state for an unvisited stop.
 *
 *   state: 'open'      walk right in
 *          'customers' customers only
 *          'key'       ask for a key
 *          'code'      door code, ask staff
 *          'no'        no restroom for the public (Bathroom Now skips it)
 *   date:  'YYYY-MM-DD' of the visit
 *
 * A checked stop is labelled "Restroom access checked" and Bathroom Now prefers it over an
 * unchecked place up to 0.3 mi or 2 min further away (app.js: preferVerifiedAccess).
 */
window.PILOT_ACCESS = {
  stops: [
    // Albany
    'dunkin-352901',              // Dunkin', 170 State St
    'dunkin-307866',              // Dunkin', 39 N Pearl St
    'dunkin-331817',              // Dunkin', One Commerce Plaza
    'albany-henryjohnson',        // Stewart's, 204 Henry Johnson Blvd
    'stewarts-osm-ny-albany-3',   // Stewart's, 10 New Scotland Ave
    'dunkin-346688',              // Dunkin', 43 New Scotland Ave (24 h)
    // Schenectady
    'schdy-nottterrace',          // Stewart's, 120 Nott Terrace
    'schdy-erie',                 // Stewart's, 1033 Erie Blvd
    'afresh-schenectady',         // Alltown Fresh, 1424 Erie Blvd
    'dunkin-356619',              // Dunkin', 2 Rush St
    'node__9427177648',           // Speedway, 229 S Brandywine Ave
    'way-126453437',              // Cumberland Farms, 1001 Crane St
  ],
  checked: {
    // 'schdy-erie': { state: 'customers', date: '2026-12-18' },
  },
};
