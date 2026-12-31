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
  // Circle K's stand-alone car washes (Rainstorm, Clean Freak, WetGo): no store, no services, daytime hours only.
  'circle-k-2707254': 'car wash, not a store (Wesley Chapel, FL)',
  'circle-k-2707298': 'car wash, not a store (Parrish, FL)',
  'circle-k-2707304': 'car wash, not a store (Wesley Chapel, FL)',
  'circle-k-2707344': 'car wash, not a store (San Antonio, FL)',
  'circle-k-2708914': 'car wash, not a store (Riverview, FL)',
  'circle-k-2709012': 'car wash, not a store (Queen Creek, AZ)',
  'circle-k-2709013': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709014': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709015': 'car wash, not a store (Chandler, AZ)',
  'circle-k-2709016': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709017': 'car wash, not a store (Glendale, AZ)',
  'circle-k-2709018': 'car wash, not a store (Mesa, AZ)',
  'circle-k-2709019': 'car wash, not a store (Tucson, AZ)',
  'circle-k-2709020': 'car wash, not a store (Chandler, AZ)',
  'circle-k-2709021': 'car wash, not a store (Casa Grande, AZ)',
  'circle-k-2709022': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709023': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709024': 'car wash, not a store (Casa Grande, AZ)',
  'circle-k-2709025': 'car wash, not a store (Scottsdale, AZ)',
  'circle-k-2709026': 'car wash, not a store (Flagstaff, AZ)',
  'circle-k-2709027': 'car wash, not a store (SunCity, AZ)',
  'circle-k-2709028': 'car wash, not a store (Phoenix, AZ)',
  'circle-k-2709029': 'car wash, not a store (Yuma, AZ)',
  'circle-k-2709030': 'car wash, not a store (Tucson, AZ)',
  'circle-k-2709031': 'car wash, not a store (Scottsdale, AZ)',
  'circle-k-2709032': 'car wash, not a store (Tucson, AZ)',
  'circle-k-2709033': 'car wash, not a store (Chandler, AZ)',
  'circle-k-2709034': 'car wash, not a store (Tempe, AZ)',
  'circle-k-2709035': 'car wash, not a store (San Luis, AZ)',
  'circle-k-2709036': 'car wash, not a store (Tucson, AZ)',
  'circle-k-2709037': 'car wash, not a store (Tucson, AZ)',
  'circle-k-2709038': 'car wash, not a store (Carrollton, TX)',
  'circle-k-2709039': 'car wash, not a store (Dallas, TX)',
  'circle-k-2709053': 'car wash, not a store (Prosper, TX)',
  'circle-k-2709244': 'car wash, not a store (Taylor, AZ)',
  'circle-k-2709579': 'car wash, not a store (Bullhead City, AZ)',
  'circle-k-2709581': 'car wash, not a store (Marana, AZ)',
  'circle-k-2709582': 'car wash, not a store (Glendale, AZ)',
  'circle-k-2709597': 'car wash, not a store (Green Valley, AZ)',
  'circle-k-2743020': 'car wash, not a store (Pittsburgh, PA)',
  'circle-k-2743026': 'car wash, not a store (North Versailles, PA)',
  'circle-k-2743046': 'car wash, not a store (Sewickley, PA)',
  'circle-k-2746900': 'car wash, not a store (Brooklyn Park, MN)',
  'circle-k-4701808': 'car wash, not a store (Decatur, IL)',
  'circle-k-4701809': 'car wash, not a store (Decatur, IL)',
  'circle-k-4701810': 'car wash, not a store (Champaign, IL)',
  'circle-k-4701811': 'car wash, not a store (Bloomington, IL)',
  'circle-k-4701812': 'car wash, not a store (Springfield, IL)',
  'circle-k-4701813': 'car wash, not a store (Bloomington, IL)',
  'circle-k-4701814': 'car wash, not a store (Champaign, IL)',
  'circle-k-4701815': 'car wash, not a store (Springfield, IL)',
  'circle-k-4701816': 'car wash, not a store (Normal, IL)',
  'circle-k-4701817': 'car wash, not a store (Bolingbrook, IL)',
  'circle-k-4701818': 'car wash, not a store (Bourbonnais, IL)',
  'circle-k-4701819': 'car wash, not a store (Peoria, IL)',
  'circle-k-4701820': 'car wash, not a store (Markham, IL)',
  'circle-k-4701821': 'car wash, not a store (Peoria, IL)',
  'circle-k-4701822': 'car wash, not a store (Normal, IL)',
  'circle-k-4701823': 'car wash, not a store (Creve Coeur, IL)',
  'circle-k-4701824': 'car wash, not a store (Effingham, IL)',
  'circle-k-4701825': 'car wash, not a store (Springfield, IL)',
  'circle-k-4701826': 'car wash, not a store (O’Fallon, IL)',
  'circle-k-4701827': 'car wash, not a store (Belleville, IL)',
  'circle-k-4701828': 'car wash, not a store (East Dundee, IL)',
  'circle-k-4701829': 'car wash, not a store (Chicago Ridge, IL)',
  'circle-k-4701830': 'car wash, not a store (Elgin, IL)',
  'circle-k-4701831': 'car wash, not a store (Loves Park, IL)',
  'circle-k-4701832': 'car wash, not a store (Moline, IL)',
  'circle-k-4701833': 'car wash, not a store (Rockford, IL)',
  'circle-k-4701834': 'car wash, not a store (South Holland, IL)',
  'circle-k-4701835': 'car wash, not a store (St. Charles, IL)',
  'circle-k-4701836': 'car wash, not a store (Romeoville, IL)',
  'circle-k-4701837': 'car wash, not a store (Lemont, IL)',
  'circle-k-4701838': 'car wash, not a store (Brookfield, IL)',
  'circle-k-4701839': 'car wash, not a store (Palatine, IL)',
  'circle-k-4701840': 'car wash, not a store (Schaumburg, IL)',
  'circle-k-4701841': 'car wash, not a store (Chicago, IL)',
  'circle-k-4702458': 'car wash, not a store (Dyer, IN)',
  'circle-k-4702459': 'car wash, not a store (Hammond, IN)',
  'circle-k-4702460': 'car wash, not a store (Hobart, IN)',
  'circle-k-4702461': 'car wash, not a store (Valparaiso, IN)',
  // Circle K's store finder also lists its own offices and warehouses (no services, no fuel, no phone):
  'circle-k-2790014': 'company office or warehouse, not a store (Tampa, FL)',
  'circle-k-2790016': 'company office or warehouse, not a store (Cary, NC)',
  'circle-k-2790018': 'company office or warehouse, not a store (Irving, TX)',
  'circle-k-2790173': 'company office or warehouse, not a store (San Antonio, TX)',
  'circle-k-2790331': 'company office or warehouse, not a store (Irving, TX)',
  'circle-k-2790333': 'company office or warehouse, not a store (Tampa, FL)',
  'circle-k-2790337': 'company office or warehouse, not a store (Cary, NC)',
  'circle-k-2790475': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-2790478': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-2790483': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-2791450': 'company office or warehouse, not a store (Sarasota, FL)',
  'circle-k-2791600': 'company office or warehouse, not a store (Cary, NC)',
  'circle-k-2793512': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-2793513': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-2794112': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-2794113': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-2794212': 'company office or warehouse, not a store (Lockbourne, OH)',
  'circle-k-2799051': 'company office or warehouse, not a store (Pittsburgh, PA)',
  'circle-k-2799052': 'company office or warehouse, not a store (Pittsburgh, PA)',
  'circle-k-2799053': 'company office or warehouse, not a store (Pittsburgh, PA)',
  'circle-k-2799054': 'company office or warehouse, not a store (Lockbourne, OH)',
  'circle-k-2799055': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-2799056': 'company office or warehouse, not a store (Pittsburgh, PA)',
  'circle-k-2799087': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-2799088': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-2799089': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-4790045': 'company office or warehouse, not a store (Columbus, IN)',
  'circle-k-4790440': 'company office or warehouse, not a store (Akron, OH)',
  'circle-k-4790471': 'company office or warehouse, not a store (Tempe, AZ)',
  'circle-k-4794107': 'company office or warehouse, not a store (Columbus, IN)',
  'circle-k-4794113': 'company office or warehouse, not a store (Hazelwood, MO)',
  'circle-k-4794205': 'company office or warehouse, not a store (Akron, OH)',
  'circle-k-4794207': 'company office or warehouse, not a store (Akron, OH)',
};

/* Each needs words that only a note about the record would use: "Test Drive" and "Brake Test Rest
 * Area" are real places, and "TBD" on a second address line is a missing suite number. */
const WARNINGS = [
  /^\s*P\.?\s?O\.?\s+Box\s+\d+\s*(,|$)/i,   // a whole address that is only a PO box; "8361 Hwy 31 N/PO Box 135" is a real store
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
