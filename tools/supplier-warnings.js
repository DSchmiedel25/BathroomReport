/* supplier-warnings.js — records a chain's own store finder marks as not real, or a map source names
 * as closed. Shared by the importers (atp-add-missing.js, atp-new-chain.js, build-public-toilets.js)
 * and by tools/audit-ui.js, which fails Checks if one is ever published.
 *
 * Dec 29 2026: a Dunkin' import added two stores in False Pass, Alaska whose street lines read "DO NOT
 * USE THIS STORE". The importer looked for "permanently closed" in the name only, so they went live
 * as restrooms, with guide pages. Suppliers put such notes in whatever field is handy, so every text
 * field is read, except web addresses.
 */
'use strict';

/* Known bad records by our id, kept out even if the supplier later tidies the wording away. */
const QUARANTINE = {
  'dunkin-358735': 'store finder address says "DO NOT USE THIS STORE" (False Pass, AK)',
  'dunkin-359053': 'store finder address says "DO NOT USE THIS STORE" (False Pass, AK)',
};

/* Each needs words that only a note about the record would use: "Test Drive" and "Brake Test Rest
 * Area" are real places, and "TBD" on a second address line is a missing suite number. */
const WARNINGS = [
  /\bdo\s*n[o'’]?t\s+(use|publish|display|list|visit|show)\b/i,
  /\b(test|dummy|fake|sample|training|demo)\s+(store|location|record|restaurant|site|entry|address)\b/i,
  /\b(invalid|duplicate|not\s+a\s+(real|valid))\s+(store|location|record|restaurant|site|entry|address)\b/i,
  /\b(permanently\s+closed|closed\s+permanently|store\s+(is\s+)?closed|coming\s+soon|not\s+yet\s+open|to\s+be\s+deleted)\b/i,
];
const isUrl = (s) => /^\s*(https?:|www\.)/i.test(s);

/* The words that gave it away, or ''. Takes any object: a store finder's properties or our record. */
function supplierWarning(obj) {
  for (const v of Object.values(obj || {})) {
    if (v && typeof v === 'object') { const w = supplierWarning(v); if (w) return w; continue; }
    if (typeof v !== 'string' || isUrl(v)) continue;
    for (const re of WARNINGS) { const m = v.match(re); if (m) return m[0]; }
  }
  return '';
}
/* A place whose own name says it is closed: "Silver Lake Rest Area (closed)", "Restroom. Temporary
 * closed". Such a record stays (it may reopen, and ratings key on its id) but its hours must say so. */
const namedClosed = (name) => /\((temporarily |temporary |permanently )?closed\)\s*$|[-–.]\s*(temporarily |temporary |permanently )?closed\s*$/i.test(String(name || ''));

module.exports = { QUARANTINE, supplierWarning, namedClosed };
