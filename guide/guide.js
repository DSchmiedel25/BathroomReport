try{if(localStorage.getItem('brNoStats')==='1')window['ga-disable-'+"G-P30WFPVB80"]=window.brNoStats=true}catch(e){}   // our own devices (FlushPanel sets it)
if(!window.gtag){
  window.dataLayer=window.dataLayer||[];
  window.gtag=function(){dataLayer.push(arguments);};
  gtag('js',new Date());gtag('config',"G-P30WFPVB80");
  (function(s){s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id='+"G-P30WFPVB80";document.head.appendChild(s);})(document.createElement('script'));
}
if(!window.clarity&&!window.brNoStats){
  window.clarity=function(){(window.clarity.q=window.clarity.q||[]).push(arguments);};
  (function(s){s.async=true;s.src='https://www.clarity.ms/tag/'+"xrq6arvfpv";document.head.appendChild(s);})(document.createElement('script'));
}
if(window.matchMedia&&matchMedia('(min-width:900px)').matches&&!document.querySelector('.phone-aside')){
  var feet=document.querySelectorAll('main .foot'),foot=feet[feet.length-1],main=document.querySelector('main');
  if(foot)foot.insertAdjacentHTML('beforebegin',"\u003caside class=\"phone-aside\" aria-label=\"Get it on your phone\">\n\u003cimg src=\"/guide/qr.svg\" width=\"120\" height=\"120\" alt=\"QR code that opens bathroomreport.app on your phone\" loading=\"lazy\">\n\u003cdiv>\u003cp class=\"section-label\">Best on your phone\u003c/p>\n\u003cp>Scan to open BathroomReport on your phone, then add it to your home screen. Free, no app store, no account.\u003c/p>\n\u003cp class=\"phone-how\">\u003cb>iPhone:\u003c/b> Safari &rarr; Share &rarr; Add to Home Screen. \u003cb>Android:\u003c/b> Chrome &rarr; &#8942; &rarr; Add to Home screen.\u003c/p>\u003c/div>\n\u003c/aside>");
  else if(main)main.insertAdjacentHTML('beforeend',"\u003caside class=\"phone-aside\" aria-label=\"Get it on your phone\">\n\u003cimg src=\"/guide/qr.svg\" width=\"120\" height=\"120\" alt=\"QR code that opens bathroomreport.app on your phone\" loading=\"lazy\">\n\u003cdiv>\u003cp class=\"section-label\">Best on your phone\u003c/p>\n\u003cp>Scan to open BathroomReport on your phone, then add it to your home screen. Free, no app store, no account.\u003c/p>\n\u003cp class=\"phone-how\">\u003cb>iPhone:\u003c/b> Safari &rarr; Share &rarr; Add to Home Screen. \u003cb>Android:\u003c/b> Chrome &rarr; &#8942; &rarr; Add to Home screen.\u003c/p>\u003c/div>\n\u003c/aside>");
}
/* The rules below are hours.js, shared with the app. */
(function (root) {
  'use strict';
  var GRID = null;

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
  /* Directions on a store page open the same maps app the app itself would: the one the visitor
   * picked in the app (same site, so its saved choice is readable here), else Apple Maps on Apple
   * devices and Google Maps elsewhere. The href is a Google Maps link for anyone without JS. */
  document.addEventListener('click', function(e){
    var d = e.target.closest && e.target.closest('a.cta-dir');
    if(!d) return;
    var lat = d.dataset.lat, lng = d.dataset.lng, app = '';
    try { app = localStorage.getItem('preferredNavApp') || ''; } catch(err) {}
    if(!app){
      var ua = navigator.userAgent || '';
      app = (/iPhone|iPad|iPod|Macintosh/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)) ? 'apple' : 'google';
    }
    var url = app === 'waze' ? 'https://www.waze.com/ul?ll=' + lat + ',' + lng + '&navigate=yes'
      : app === 'apple' ? 'https://maps.apple.com/?daddr=' + lat + ',' + lng
      : 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng;
    d.href = url;
    var chain = d.dataset.chain || document.body.dataset.chain || '';
    var where = d.classList.contains('row-dir') ? 'list' : 'page';
    if(window.gtag) gtag('event','directions_open',{chain:chain,page_type:document.body.dataset.pagetype || 'location',nav_app:app,source:'guide',placement:where});
    if(window.clarity) clarity('event','guide_directions');
  });
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a.cta');
    if(!a) return;
    var chain = document.body.dataset.chain || '';
    var pageType = document.body.dataset.pagetype || '';
    if(window.gtag) gtag('event','guide_cta_click',{chain:chain,page_type:pageType,cta:a.dataset.cta||(a.classList.contains('now-bar')?'now_bar':'')});
    if(window.clarity){
      clarity('set','chain',chain);
      clarity('set','page_type',pageType);
      clarity('event','guide_cta_click');
    }
  });
(function(){
function t12(v){var h=Math.floor(v/100)%24,m=v%100;return (h%12||12)+':'+(m<10?'0':'')+m+' '+(h<12?'AM':'PM');}
/* h is one code, or seven for Mon..Sun; the date and time are the place's own. */
function codeAt(h,at,off){return h.indexOf(',')<0?h:h.split(',')[(at.day+13+off)%7];}
function verdict(h,tz){
  if(!h)return {open:null};
  if(h==='24')return {open:true,allDay:true};
  if(!tz)return {open:null};
  var at=BRHours.clock(tz,Date.now()),v=BRHours.verdict(function(off){return codeAt(h,at,off);},at);
  if(v.open===true)return {open:true,allDay:v.code==='24',until:v.until!=null?t12(v.until):''};
  if(v.open===false)return {open:false,todayClosed:v.code==='closed',next:v.opens!=null?t12(v.opens):''};
  return {open:null};
}
function todayText(h,tz){
  if(h.indexOf(',')<0)return '';
  if(!tz)return '';
  var c=codeAt(h,BRHours.clock(tz,Date.now()),0);
  if(!c)return 'Hours unknown today';
  if(c==='24')return 'Open 24 hours today';
  if(c==='closed')return 'Closed today';
  var s=BRHours.span(c);return s?'Today '+t12(s.o)+' \u2013 '+t12(s.c):'';
}
var counts={open:0};
document.querySelectorAll('.status[data-h]').forEach(function(el){
  var h=el.getAttribute('data-h')||'',tz=el.getAttribute('data-z')||'',assumed=el.getAttribute('data-a')==='1';
  var v=verdict(h,tz),w=el.querySelector('.word'),hr=el.querySelector('.hrs');
  el.classList.remove('is-open','is-shut','is-likely');
  var li=el.closest('li');
  if(v.open===true){
    el.classList.add(assumed?'is-likely':'is-open');
    w.textContent=assumed?'Store likely open':(v.allDay?'Open 24 hours':'Open now');
    hr.textContent=assumed?'hours unconfirmed':(v.until?'until '+v.until:'');
    counts.open++;
    if(li)li.setAttribute('data-open','1');
  }else if(v.open===false){
    el.classList.add('is-shut');w.textContent='Closed now';
    hr.textContent=v.todayClosed?'closed today':(v.next?'opens '+v.next:'');
    if(li)li.setAttribute('data-open','0');
  }else{
    var tt=todayText(h,tz);
    if(tt&&hr)hr.textContent=tt;
    if(!hr.textContent)hr.textContent=h?'Hours listed':'Hours unknown';
    if(li)li.setAttribute('data-open','?');
  }
  var cell=document.getElementById('open-cell');
  if(cell&&el.closest('.place')){
    var cv=cell.querySelector('.v');cell.classList.remove('blank');
    if(v.open===true){cv.textContent=assumed?'Likely':(v.allDay?'24 hrs':'Open');cv.className='v '+(assumed?'warn':'good');}
    else if(v.open===false){cv.textContent='Closed';cv.className='v bad';}
    else{cv.textContent='\u2014';cv.className='v';cell.classList.add('blank');}
  }
});
/* Open now: hides what is known to be closed. Unknown hours stay, as in the app. */
document.querySelectorAll('[data-filter-open]').forEach(function(btn){
  var list=document.getElementById(btn.getAttribute('data-filter-open'));if(!list)return;
  var items=list.querySelectorAll('li');var n=0;items.forEach(function(li){if(li.getAttribute('data-open')==='1')n++;});
  var c=btn.querySelector('.n');if(c)c.textContent='('+n+')';
  btn.hidden=false;
  btn.addEventListener('click',function(){
    var on=btn.getAttribute('aria-pressed')!=='true';btn.setAttribute('aria-pressed',on?'true':'false');
    var shown=0;items.forEach(function(li){var hide=on&&li.getAttribute('data-open')==='0';li.hidden=hide;if(!hide)shown++;});
    var e=document.getElementById(btn.getAttribute('data-filter-open')+'-empty');if(e)e.hidden=!(on&&shown===0);
    if(window.gtag)gtag('event','guide_open_now',{on:on,page_type:document.body.dataset.pagetype||''});
  });
});
var sh=document.getElementById('share-btn');
if(sh)sh.addEventListener('click',function(){
  var url=location.href.split('?')[0].split('#')[0];
  var data={title:sh.dataset.shareTitle||document.title,text:sh.dataset.shareText||'',url:url};
  var label=sh.innerHTML;
  if(navigator.share){navigator.share(data).catch(function(){});}
  else if(navigator.clipboard){navigator.clipboard.writeText((data.text?data.text+' ':'')+url).then(function(){sh.textContent='Link copied';setTimeout(function(){sh.innerHTML=label;},2000);});}
  if(window.gtag)gtag('event','share',{source:'guide',page_type:document.body.dataset.pagetype||'location'});
});
})();
/* Visits and the home-screen bar. Shares the app's localStorage keys (same site), so a visitor
 * from Google who later opens the app is one person, and the bar never shows more often than
 * the app's own: ✕ snoozes it 14 days, three ✕ and it stops for good, once per visit at most,
 * and only after a Directions tap has just worked. */
(function(){
  function get(k){ try { return localStorage.getItem(k); } catch(e) { return null; } }
  function set(k, v){ try { localStorage.setItem(k, v); } catch(e) {} }
  function ev(n, p){ if(window.gtag) gtag('event', n, p); }
  var standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  /* Opened from a home-screen icon saved on a guide page (iPhone keeps the page's own address):
   * go to the map, which is what the icon is for. A guide page reached by a link is left alone. */
  if(standalone && !document.referrer && history.length <= 1){ location.replace('/?utm_source=homescreen&utm_medium=guide_icon'); return; }
  try {
    if(!sessionStorage.getItem('br_visit_counted')){
      sessionStorage.setItem('br_visit_counted', '1');
      var visits = Number(get('br_visits') || 0) + 1; set('br_visits', String(visits));
      var now = Date.now(), last = Number(get('br_last_seen') || 0);
      if(!get('br_first_seen')) set('br_first_seen', String(now));
      set('br_last_seen', String(now));
      if(visits >= 2){
        var d = last ? (now - last) / 864e5 : -1;
        var gap = d < 0 ? 'unknown' : d < 1 ? 'same day' : d < 2 ? '1 day' : d < 8 ? '2-7 days' : d < 31 ? '8-30 days' : '31+ days';
        ev('return_visit', { gap: gap, visit_n: visits >= 10 ? '10+' : String(visits), where: 'guide', installed: standalone ? 'yes' : 'no' });
      }
    }
  } catch(e) {}

  var deferred = null;
  window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', function(){ set('br_install_done', '1'); ev('install_prompt', { action: 'installed', reason: 'guide_after_directions' }); });
  function blocked(){
    return standalone || get('br_install_done') === '1' || Number(get('br_install_dismissals') || 0) >= 3
      || Date.now() < Number(get('br_install_snooze_until') || 0);
  }
  var pendingAt = 0, shown = false, picked = null;
  /* Remember what they went to: on a store page, the page itself; from a list row, that row's
   * store page. That's what "send it" shares. */
  document.addEventListener('click', function(e){
    var d = e.target.closest && e.target.closest('a.cta-dir');
    if(!d) return;
    pendingAt = Date.now();
    var row = d.parentNode && d.parentNode.querySelector && d.parentNode.querySelector('a.row');
    var sb = document.getElementById('share-btn');
    var nm = row && row.querySelector('b'), sub = row && row.querySelector('small');
    picked = row ? { url: row.href, title: 'Bathroom: ' + (nm ? nm.textContent : '') + (sub ? ', ' + sub.textContent : '') }
      : { url: location.href.split('?')[0].split('#')[0], title: (sb && document.body.dataset.pagetype === 'location' && sb.dataset.shareTitle) || document.title };
  }, true);
  /* One prompt per visit after Directions: "send it" or "home screen", never both. They take
   * turns by visit; whichever is snoozed or done steps aside for the other. */
  var canShare = !!(navigator.share || navigator.clipboard);
  function shareBlocked(){ return !canShare || Date.now() < Number(get('br_share_prompt_snooze_until') || 0); }
  function showShare(){
    var bar = document.createElement('div');
    bar.className = 'a2hs'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Send this to someone');
    bar.innerHTML = '<span class="a2hs-ico" aria-hidden="true">📤</span>'
      + '<span class="a2hs-msg"><b>Found it?</b><br><span>Send it to whoever’s with you.</span></span>'
      + '<button type="button" class="a2hs-go share">Send</button>'
      + '<button type="button" class="a2hs-x" aria-label="Not now">✕</button>';
    document.body.appendChild(bar); document.body.classList.add('has-a2hs');
    var pt = document.body.dataset.pagetype || '';
    ev('share_prompt', { action: 'shown', page_type: pt });
    function close(){ bar.remove(); document.body.classList.remove('has-a2hs'); }
    bar.querySelector('.a2hs-go').addEventListener('click', function(){
      var p = picked || { url: location.href.split('?')[0], title: document.title };
      var data = { title: p.title, text: p.title + ' — directions, hours and the nearest backups:', url: p.url };
      close();
      if(navigator.share){
        navigator.share(data).then(function(){ ev('share_prompt', { action: 'shared', page_type: pt }); }, function(){ ev('share_prompt', { action: 'cancelled', page_type: pt }); });
      } else {
        navigator.clipboard.writeText(data.text + ' ' + data.url).then(function(){ ev('share_prompt', { action: 'copied', page_type: pt }); });
      }
      ev('share', { source: 'guide_prompt', page_type: pt });
    });
    bar.querySelector('.a2hs-x').addEventListener('click', function(){
      close(); set('br_share_prompt_snooze_until', String(Date.now() + 14 * 864e5));
      ev('share_prompt', { action: 'dismissed', page_type: pt });
    });
  }
  function show(){
    if(shown) return;
    if(!(window.matchMedia && matchMedia('(pointer: coarse)').matches)) return; // phones and tablets only
    var inst = !blocked(), shr = !shareBlocked();
    if(!inst && !shr) return;
    shown = true;
    var turn = Number(get('br_visits') || 1) % 2 === 0 ? 'share' : 'install';
    if(shr && (!inst || turn === 'share')){ showShare(); return; }
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    var bar = document.createElement('div');
    bar.className = 'a2hs'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Add to home screen');
    var msg = deferred ? 'Keep the map on your home screen.'
      : ios ? 'Tap <b>Share</b> ⬆️, then <b>Add to Home Screen</b>.'
      : 'In the browser menu ⋮, choose <b>Add to Home screen</b> or <b>Install app</b>.';
    bar.innerHTML = '<span class="a2hs-ico" aria-hidden="true">🚻</span>'
      + '<span class="a2hs-msg"><b>Next time, one tap.</b><br><span>' + msg + '</span></span>'
      + (deferred ? '<button type="button" class="a2hs-go">Install</button>' : '')
      + '<button type="button" class="a2hs-x" aria-label="Not now">✕</button>';
    document.body.appendChild(bar); document.body.classList.add('has-a2hs');
    ev('install_prompt', { action: 'shown', reason: 'guide_after_directions', page_type: document.body.dataset.pagetype || '' });
    function close(){ bar.remove(); document.body.classList.remove('has-a2hs'); }
    var go = bar.querySelector('.a2hs-go');
    if(go) go.addEventListener('click', function(){
      var p = deferred; deferred = null; close();
      p.prompt(); p.userChoice.then(function(c){
        var ok = c && c.outcome === 'accepted'; if(ok) set('br_install_done', '1');
        ev('install_prompt', { action: ok ? 'accepted' : 'native_dismissed', reason: 'guide_after_directions' });
      });
    });
    bar.querySelector('.a2hs-x').addEventListener('click', function(){
      close();
      var n = Number(get('br_install_dismissals') || 0) + 1;
      set('br_install_dismissals', String(n)); set('br_install_snooze_until', String(Date.now() + 14 * 864e5));
      ev('install_prompt', { action: 'dismissed', reason: 'guide_after_directions', times: n });
    });
  }
  function back(){
    if(document.visibilityState !== 'visible' || !pendingAt) return;
    if(Date.now() - pendingAt < 3 * 3600e3){ pendingAt = 0; setTimeout(show, 1200); }
  }
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', function(e){ if(e.persisted) back(); });
})();
