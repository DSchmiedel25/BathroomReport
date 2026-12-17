/* Restroom access pilot, Capital Region (Albany, Schenectady, Troy, Saratoga Springs and around),
 * Dec 2026.
 *
 * Admins check restroom access in person by answering "How do you get in?" on the place card;
 * an admin's answer counts as checked at once. Any place counts; there is no fixed list. The checks
 * reach the app through access-checks.js, written by the nightly bake.
 *
 * `area` is the pilot region, used only to tag answers and checks there in analytics (pilot: true).
 */
window.PILOT_ACCESS = {
  area: { lat: 42.80, lng: -73.80, miles: 25 },
};
