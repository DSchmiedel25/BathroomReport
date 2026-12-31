/* hours.js — is this place open? The one answer, used by the app and the guide pages.
 *
 * There were three versions: the app's "open now", its trip planner's "open then", and the guide pages'.
 * They disagreed after midnight and in other time zones. This is the only one now; the guide generator
 * copies this file into guide/guide.js, and tools/test-hours.js checks it.
 *
 * A place's hours are codes in ITS local time:
 *   "24"         open all day             "0500-2300"  open to close
 *   "closed"     closed all day           "2200-0200"  past midnight: belongs to the day it starts on
 *   null / ""    unknown: never open, never closed
 *
 *   BRHours.zoneAt(lat, lng)              "America/Chicago", or "" where a zone boundary runs close by
 *   BRHours.clock(zone, ms)               the date and time there: { y, m, d, day, hm }
 *   BRHours.verdict(codeOn, at)           { open: true|false|null, code, until, opens }
 *       codeOn(0) and codeOn(-1) give the codes for that place's today and yesterday
 */
(function (root) {
  'use strict';
  /*ZONES*/ var GRID = {"g":0.25,"lat":17,"lng":-180,"zones":["America/Mexico_City","America/Jamaica","America/Puerto_Rico","America/New_York","America/Phoenix","Pacific/Honolulu","America/Havana","America/Chicago","Pacific/Pago_Pago","America/Los_Angeles","America/Denver","Atlantic/Bermuda","America/Adak","America/Anchorage","Asia/Anadyr"],"rows":["-8q.a2k.b1m","-8o.a2m.bq.cw","-8m.a2n.br.cw","-8j.a1k.-2.a14.bi.d9.-1.cv","-78.e19.a1m.-3.a1.-12.be.dd.-2.cu","-78.e18.a1n.-1.b1.-3.b1f.dd.-2.cu","-2o.f4k.e17.a1o.-1.b1j.dc.-3.cu","-2n.f4v.eu.a1r.-1.b1l.db.-2.cu","-2n.f4v.et.a1s.-1.b1q.d6.-2.cu","-2n.f50.en.a1t.-1.b1p.d7.-2.cu","-2m.f52.el.a1t.-3.b17.gh.d7.-2.cu","-2m.f5n.a1u.-2.b16.gc.-1.g5.d6.-2.cv","-2n.f5l.a1w.-3.b13.gj.d6.cx","-2k.f5o.a1y.-3.bz.gn.d5.cw","-2j.f5p.a6.-2.a1s.-2.bx.gl.d9.cv","-2i.f5q.a2.-6.a1t.-1.bv.gl.dc.-2.cs","-2e.f5r.e4.-2.e1.-2.e1.-2.a1s.-1.bi.gv.-1.df.-2.cr","-25.f5z.ec.-2.a1r.-1.bf.gw.-1.dj.cr","-24.f60.ec.-1.a1s.-1.b9.gz.-1.d1d","-25.f5z.ea.-3.a1t.b9.gw.-2.d1f","-26.f61.e7.-1.a24.gu.-3.d1g","-28.f60.e5.-2.a25.gs.-2.d1i","-7r.ek.-3.a26.gq.-3.d1j","-1z.f5r.ek.-3.a29.gl.-4.d1l","-1z.f5r.ej.-2.a2d.gi.-2.d1o","-1i.f67.ej.-2.a2i.ga.-3.d1r","-1h.f67.ek.-1.a2s.d1v","-1h.f65.em.-1.a2s.d1v","-1i.f62.en.-2.a2s.d1v","-7i.en.-3.a2j.d25","-7h.en.-2.a2l.d25","-1b.f5t.ez.-2.a11.-1l.d25","-1b.f5t.ez.-1.a11.-2.h1q.d1z","-10.f6i.el.-1.ax.-5.h1s.d1y","-w.f6m.el.-2.aw.-1.h1u.d20","-n.f6u.el.-2.aw.-2.h1t.d21","-n.f6t.ek.-3.aw.-3.h1t.d21","-n.f6r.em.-1.ax.-2.h1u.d22","-7c.en.-2.aw.-2.h1u.d23","-79.eo.-1.e1.-1.ai.-3.aa.-3.h1v.d23","-79.eo.-3.ah.-2.h1.-4.a6.-3.h1v.d24","-77.eq.-1.aj.-2.h3.-3.a5.-1.h1x.d24","-f.f6r.eq.-2.ak.-1.h4.-1.a6.-1.h1w.d25","-a.i5.f6q.j1.-2.e3.-6.ee.-2.ak.-2.h3.-2.a3.-4.h1w.d25","-5.ia.f6p.j3.-2.e1.-8.ed.-1.al.-2.h3.-1.a3.-2.h1z.d25","-5.i6z.jd.-1.ed.-4.ai.-2.h3.-1.a2.-3.h1z.d25","-5.i6p.jn.-1.ef.-1.af.-5.h3.-2.a1.-2.h22.d24","-6t.jn.-2.ef.-1.ad.-4.h6.-4.h21.d26","-6t.jn.-1.ef.-2.ad.-2.h9.-2.h22.d26","-6t.jn.-1.ef.-2.ac.-2.h26.-1.d2d","-73.jc.-2.eg.-1.aa.-3.h27.-2.d2c","-73.jb.-2.eh.-1.aa.-1.h29.-2.d2c","-73.ja.-2.ei.-1.aa.-2.h28.-2.d2c","-72.ja.-2.ej.-3.a9.-4.h26.-2.d2b","-72.j9.-2.ej.-2.k1.-3.a7.-1.k1.-2.h27.-1.d2b","-71.ja.-1.ek.-1.k3.-4.a3.-3.k2.-1.h26.-2.d2b","-71.j9.-2.ek.-2.k5.-5.k4.-1.h26.-1.d2c","-70.j9.-2.ek.-2.kf.-1.h26.-1.d2c","-6z.ja.-1.el.-1.kg.-1.h26.-1.d2c","-6z.j9.-2.el.-1.kg.-1.h2.-1.h23.-1.d2c","-6y.j9.-2.em.-1.kg.-8.h1z.-2.d26.l5","-6x.ja.-2.em.-1.kn.-1.h1z.-2.d26.l5","-6t.jf.-2.el.-1.kn.-1.h1z.-1.d28.l4","-6s.jh.-2.ek.-1.kn.-1.h1y.-2.d2c","-6o.jl.-2.ek.-1.kn.-1.h1y.-2.d2c","-6o.jl.-1.el.-1.kn.-1.h1y.-1.d2d","-6m.jn.-2.ek.-1.kn.-1.h1y.-1.d2d","-6l.jo.-2.ek.-1.kn.-1.h1y.-1.d2d","-6k.jq.-2.ej.-1.kn.-1.h1y.-1.d2d","-6k.jq.-2.ej.-1.kn.-1.h1x.-2.d2d","-6k.jp.-2.ek.-1.kn.-1.h1x.-1.d2e","-6k.jp.-1.ej.-3.kn.-1.h1x.-2.d2d","-6j.jq.-1.ed.-8.ko.-1.h1y.-1.d2d","-6i.jr.-1.ed.-1.kv.-1.h1y.-2.d2c","-6h.js.-1.eb.-7.kr.-1.h1z.-2.d2b","-6g.jt.-1.eb.-3.e2.-3.kq.-1.h20.-2.d2a","-6f.jt.-4.e8.-4.e1.-2.ks.-1.h20.-2.d2a","-6f.jw.-1.e8.-1.k2.-4.ks.-1.h20.-2.d2a","-6f.jw.-1.e8.-2.kx.-1.h1z.-3.d2a","-6d.jy.-4.e6.-2.kw.-5.h1v.-2.d2b","-6d.jy.-c.k10.-1.h1u.-3.d2b","-6b.j10.-1.k1b.-1.h1r.-5.d2c","-6a.j11.-1.k1b.-3.h1o.-2.d2g","-6a.j11.-1.k1d.-1.h1o.-2.d2g","-6a.j11.-1.k1d.-1.h1k.-5.d2h","-69.j12.-1.k1d.-1.h1i.-3.d2.-1.d2i","-68.j13.-1.k1d.-2.h1i.-1.d2m","-67.j14.-1.k1e.-1.h1i.-1.d2m","-67.j14.-1.k1e.-1.h1i.-1.d2m","-67.j14.-1.k1e.-1.h1i.-1.d2m","-67.j14.-1.k1b.-4.h1i.-1.d2m","-66.j15.-1.k1b.-1.h1l.-1.d2m","-65.j16.-1.k1b.-4.h1i.-1.d2m","-65.j16.-1.k1e.-1.h1i.-1.d2m","-65.j16.-1.k1e.-2.h1h.-3.d2k","-65.j16.-1.k1e.-2.h1j.-2.d2j","-66.j15.-1.k1e.-1.h1l.-3.d2h","-66.j15.-1.k1e.-1.h1m.-2.d2h","-65.j16.-1.k1e.-3.h1k.-2.d2h","-65.ju.-d.k1g.-1.h1i.-3.d2i","-65.ju.-1.k1s.-1.h1i.-1.d2k","-64.jr.-5.k1s.-1.h1i.-1.d2k","-64.jr.-1.k1w.-1.h1i.-1.d2k","-64.jr.-1.k1v.-2.h1i.-1.d2k","-64.jr.-1.k1v.-1.h1j.-1.d2b.l9","-65.jq.-1.k1v.-1.h1j.-1.d2a.la","-65.jq.-1.k1v.-1.h1j.-1.d2a.la","-66.jp.-1.k1v.-1.h1j.-1.d2a.la","-66.jp.-1.k1v.-4.h1g.-2.d28.lb","-66.jp.-5.k1t.-2.h1h.-1.d25.-2.lc","-66.jt.-1.k1t.-1.h1i.-2.d25.-2.lb","-66.jt.-2.k1s.-2.h1i.-1.d25.-2.lb","-66.ju.-2.k1s.-1.h1i.-2.d23.-2.lc","-66.jv.-9.k1k.-1.h1g.-4.d23.-1.ld","-66.jv.-2.j3.-5.k1j.-1.h1f.-2.d24.-3.ld","-66.ju.-3.j6.-2.k1f.-5.h1e.-2.d25.-1.lf","-66.jv.-1.j7.-2.k1f.-2.h1f.-3.d26.-1.lf","-66.j14.-1.k1f.-2.h1a.-6.d28.-1.lf","-66.j12.-3.k1c.-4.h17.-5.d2d.-1.lf","-66.j11.-2.k1e.-1.h1a.-3.d2f.-1.lf","-65.j11.-2.k1f.-1.h1b.-2.d2a.-3.d1.-2.lf","-65.j10.-2.k1g.-1.h1c.-1.d2a.-5.lg","-64.j10.-2.k1a.-8.h1c.-2.d2c.-1.lh","-63.j10.-2.k1a.-2.h1j.-3.d2b.-7.l3.-5.l3","-63.j6.-2.js.-1.k1b.-1.h1a.-1.h1.-b.d2h.-5.d3.-4","-6c.jr.-1.k1b.-1.h19.-4.b2.-1.d2z.-1","-61.e3.-1.e5.-2.jr.-1.k1b.-1.h11.-9.b5.-1.d30","-5y.ec.-2.j4.-3.j4.-2.j9.-6.k2.-3.k2.-j.k1.-8.k1.-x.ha.-5.h1.-1.bd.-1.d30","-5w.ee.-7.e1.-h.e3.-5.a1.-4.ah.-3.a6.-3.al.-1.b9.-c.b3.-3.bd.-2.d2.-2.d2v","-5v.e16.-3.a1m.-1.bo.-2.bf.-5.d2v","-5u.e17.-2.a1n.-1.b18.-2.d2v","-5r.e1a.-2.a1n.-1.b18.-2.d2v","-5q.e1b.-2.a1n.-1.b18.-2.d2v","-5p.e1c.-1.a1o.-1.b18.-2.d2v","-5m.e1e.-2.a1n.-2.b18.-2.d2v","-5k.e1f.-2.a1o.-1.b19.-2.d2v","-2.m5g.e1g.-2.a1p.-1.b19.-2.d2v","-2.m5f.e1f.-3.a1q.-1.b19.-2.d2v","-2.m5d.e1g.-2.a1s.-1.b1a.-1.d2q.-4.d1","m5d.e1h.-2.a1t.-1.b19.-2.d2o.-6.d1","m5c.e1h.-2.a1u.-1.b19.-2.d2l.-5.l3.-2","-e.m4x.e1i.-3.a1t.-1.b19.-2.d2l.-2.l7.-1","-l.ml.-1.n42.e1l.-1.a1u.-1.b19.-6.d2f.-1.d1.-1.l8.-1","-y.m8.-1.n41.e1l.-2.a1u.-1.b19.-6.d2d.-5.l9","-12.m4.-1.n40.e1j.-4.a1v.-1.b1d.-3.d2c.-3.l1.-1.l9","-14.m3.n3z.e1i.-3.a1y.-1.b1f.-2.d2c.-2.lb","-19.n3x.e1i.-2.a1y.-2.b1f.-2.d2a.-4.lb","-1a.n3v.e1i.-2.a1z.-1.b1a.-7.d2a.-3.ld","-1a.n3v.e1i.-1.a1z.-2.b1a.-6.d2b.-2.le","-1i.n3o.e2.-5.e1a.-1.a1x.-3.b1c.-1.d2f.-4.lc","-1m.n3l.-b.e15.-1.a1x.-1.b1e.-1.d2g.-3.l1.-1.l3.-2.l1.-4","-1n.n3u.-3.e13.-1.a1x.-2.b1d.-1.d2h.-d.d1","-1o.n3v.-1.e13.-1.a1y.-3.b1b.-1.d2h.-5.d9","-1s.n3r.-2.e12.-1.a20.-1.b1b.-1.dg.-4.d1z.-2.da","-1t.n3q.-1.e13.-1.a20.-1.b1b.-1.dd.-4.h2.-1.d2b","-1x.n3m.-1.e13.-1.a1z.-2.b1b.-1.d9.-5.h5.-1.d2b","-1z.n3i.-3.e13.-1.a1z.-1.b1c.-1.d7.-3.h9.-1.d2a.-1","-13.n4b.-4.e15.-1.a1z.-1.b1c.-2.d5.-2.hb.-1.d2a.-1","-13.n49.-3.e18.-1.a1z.-1.b1d.-3.d1.-3.hc.-1.d2a.-1","-10.n4b.-2.e1a.-1.a1z.-1.b11.-1.ba.-6.he.-1.d2a.-1","-10.n4a.-2.e1b.-1.a1z.-1.b11.-c.hj.-1.d2b","-10.n49.-2.e1c.-1.a1z.-1.b12.-1.h4.-2.hn.-1.d2b","-2e.n2u.-2.e1d.-1.a1z.-1.b11.-2.ht.-1.d2b","-2f.n2s.-2.e1e.-1.a1z.-1.b10.-2.ht.-2.d2a.-1","-2a.n2w.-2.e1f.-1.a1z.-1.b10.-1.hu.-1.d2a.-2","-1y.n37.-2.e1g.-1.a1z.-1.bz.-2.hu.-1.d2b.-1","-1x.n37.-2.e1h.-1.a1z.-1.bu.-1.b3.-2.hv.-1.d2b.-1","-1x.n2s.-2.nb.-3.e1i.-1.a1z.-1.bt.-7.hv.-1.d28.-4","-1y.n2r.-6.n6.-2.e1k.-1.a1z.-1.bs.-2.h11.-1.d28.-3.l1","-1r.n2w.-3.e4.-1.n4.-3.e1l.-1.a1z.-1.bs.-2.h11.-1.d28.-3.l1","-1f.n36.-3.e6.-6.e1n.-1.a1z.-1.bs.-1.h12.-1.d28.-3.l1","-s.n3r.-3.eb.-2.e1o.-1.a1z.-u.h12.-1.d28.-2.l2","-r.n3m.-4.n2.-1.e1n.-h.a1z.-1.h1v.-1.d28.-2.l2","-q.n3l.-9.e1m.-2.a2f.-1.h1v.-3.d26.-4","-p.n3m.-1.e1t.-2.a2g.-1.h1v.-1.b1.-3.d28","-q.n3l.-1.e1k.-b.a2g.-1.h1v.-1.b3.-3.d26","-1i.n2t.-1.e1j.-2.a2q.-1.h1v.-1.b5.-3.d24","-1h.n2u.-1.e1j.-2.a2q.-1.h1v.-1.b7.-3.d22","-1h.n2u.-1.e1h.-3.a2r.-1.h1v.-1.b9.-3.d20","-1h.n2u.-1.e1f.-3.a2t.-1.h1v.-1.bb.-3.d1y","-1i.n2t.-1.e1a.-7.a2u.-1.h1v.-1.bd.-2.d1x","-1j.n2s.-1.e1a.-2.a2z.-1.h1v.-1.be.-3.d1v","o14.n37.-1.e19.-3.a2z.-1.h1v.-1.bg.-3.d1t","o12.n39.-1.e18.-2.a31.-1.h1s.-4.bi.-2.d1s","-v.n3g.-1.e17.-3.a31.-1.h1q.-3.bm.-1.d1s","-u.n3h.-1.e17.-2.a32.-1.h1m.-5.bo.-1.d1s","-u.n3h.-1.e16.-3.a32.-1.h1m.-1.bs.-1.d1s","-v.n3g.-1.e14.-4.a33.-1.h1m.-2.br.-1.d1s","-n.o10.n2o.-1.e14.-1.a36.-1.h1n.-2.bo.-3.d1s","-l.ow.n2u.-1.e10.-5.a2w.-b.h1o.-1.bn.-2.d1u","o1g.n2v.-1.ey.-4.a2m.-e.k9.-1.h1o.-2.bk.-3.d1v","o19.n32.-1.ex.-2.a2i.-8.km.-1.h1p.-1.bj.-2.d1x","o19.n32.-1.ex.-2.a2g.-3.kt.-1.h1p.-2.bg.-3.d1y","o17.-2.n32.-1.ex.-2.a2e.-3.kv.-1.h1q.-1.b8.-9.d20","o18.-1.n32.-1.ey.-2.a23.-b.kx.-1.h1q.-2.b6.-2.d28","o18.-1.n32.-1.et.-2.e1.-3.a21.-4.k17.-1.h1r.-4.b2.-2.d29","o1c.n2z.-1.et.-5.a1z.-4.k1a.-1.h1u.-4.d2a","o1g.n2v.-1.es.-2.a20.-4.k1d.-1.h1v.-1.d2c","o1j.n2s.-1.er.-3.a1x.-4.k1g.-1.h1v.-1.d2c","o1p.n2m.-1.ej.-a.a1u.-5.k1j.-1i.he.-1.d2c","o1q.n2l.-1.ej.-a.a1r.-4.k1n.-1i.he.-1.d2c","o1p.n2m.-1.ej.-1.a1w.-5.k36.-2.he.-1.d2c","o1m.n2p.-1.ei.-2.a1t.-4.k3a.-2.he.-1.d2c","o1i.n2t.-1.ei.-1.a1q.-5.k3d.-2.he.-1.d2c","o1e.n2x.-1.ei.-1.a1q.-1.k3h.-2.he.-1.d2c","o1e.n2x.-1.ei.-1.a1q.-1.k3h.-2.he.-1.d2c","o1f.n2w.-1.ei.-1.a1q.-1.k3h.-2.he.-1.d2c","o1g.n2v.-1.ei.-1.a1q.-1.k3h.-2.he.-1.d2c","o1h.n2u.-1.eh.-2.a1q.-1.k3h.-2.he.-1.d2c","o1r.n2k.-1.eh.-1.a1r.-1.k3h.-2.he.-1.d2c","-1t.n2i.-2.eh.a1r.-h.k30.-2.hf.-1.d2c","-1t.n2i.-2.ej.a23.-2.kf.-3.k2i.-2.hg.-1.d2c","-1u.n3g.a1p.-t.k28.-2.hh.-1.d2c","-1w.n3i.a2d.-1.k26.-3.hi.-1.d2c","o1z.n3l.a27.-1.k25.-2.hk.-1.d2c","o25.n3j.a23.-1.k24.-2.hl.-1.d2c","o28.n3i.a21.-1.k22.-3.hm.-1.d2c","o2h.n3b.a1z.-1.k21.-2.ho.-1.d2c","o2j.n3a.a1y.-1.k20.-2.hp.-1.d2c","o5v.a1w.-1.k1x.-4.hq.-1.d2c"]}; /*END*/

  var cells = null;
  function zoneAt(lat, lng) {
    lat = Number(lat); lng = Number(lng);
    if (!isFinite(lat) || !isFinite(lng) || !GRID) return '';
    if (!cells) {
      cells = GRID.rows.map(function (r) {
        var out = [];
        r.split('.').forEach(function (p) { for (var n = parseInt(p.slice(1), 36), k = p.charCodeAt(0) - 97; n > 0; n--) out.push(k); });
        return out;
      });
    }
    var row = cells[Math.floor((lat - GRID.lat) / GRID.g)], k = row && row[Math.floor((lng - GRID.lng) / GRID.g)];
    return k >= 0 ? GRID.zones[k] : '';
  }

  /* The date and time in a zone, kept for the minute: the map asks for thousands of places at once.
   * No zone: this device's own clock. */
  var fmt = {}, kept = {};
  var DAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  function clock(zone, ms) {
    var min = Math.floor(ms / 60000), key = zone || 'device', c = kept[key];
    if (c && c.min === min) return c.v;
    var v;
    if (!zone) {
      var t = new Date(ms);
      v = { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate(), day: t.getDay(), hm: t.getHours() * 100 + t.getMinutes() };
    } else {
      var f = fmt[zone] || (fmt[zone] = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
      var o = {}; f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
      v = { y: +o.year, m: +o.month, d: +o.day, day: DAY[o.weekday], hm: (+o.hour % 24) * 100 + +o.minute };
    }
    kept[key] = { min: min, v: v };
    return v;
  }

  function span(code) {
    var m = /^(\d{4})-(\d{4})$/.exec(code == null ? '' : String(code));
    if (!m) return null;
    var o = +m[1], c = +m[2];
    return { o: o, c: c === 0 ? 2400 : c };          // "to 0000" is midnight tonight
  }

  function verdict(codeOn, at) {
    var was = span(codeOn(-1));
    // Still inside last night's hours: Friday 10 PM to 2 AM, at 1 AM on Saturday.
    if (was && was.c < was.o && at.hm < was.c) return { open: true, code: codeOn(-1), until: was.c, late: true };
    var code = codeOn(0);
    if (code == null || code === '') return { open: null, code: null };
    if (code === '24') return { open: true, code: code };
    if (code === 'closed') return { open: false, code: code };
    var s = span(code);
    if (!s) return { open: null, code: code };
    if (s.o === s.c) return { open: true, code: code };           // the same time twice: all day
    if (at.hm >= s.o && (s.c < s.o || at.hm < s.c)) return { open: true, code: code, until: s.c };
    return { open: false, code: code, opens: at.hm < s.o ? s.o : null };
  }

  var api = { zoneAt: zoneAt, clock: clock, verdict: verdict, span: span };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BRHours = api;
})(typeof window !== 'undefined' ? window : globalThis);
