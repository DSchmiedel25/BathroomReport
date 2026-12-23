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
    if(window.gtag) gtag('event','guide_cta_click',{chain:chain,page_type:pageType});
    if(window.clarity){
      clarity('set','chain',chain);
      clarity('set','page_type',pageType);
      clarity('event','guide_cta_click');
    }
  });
(function(){
var DAYS=['mon','tue','wed','thu','fri','sat','sun'];
function t12(v){var h=Math.floor(v/100)%24,m=v%100;return (h%12||12)+':'+(m<10?'0':'')+m+' '+(h<12?'AM':'PM');}
function nowIn(tz){
  try{
    var p=new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
    var o={};p.forEach(function(x){o[x.type]=x.value;});
    var d=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(o.weekday);
    if(d<0)return null;
    return {day:d,mins:(parseInt(o.hour,10)%24)*100+parseInt(o.minute,10)};
  }catch(e){return null;}
}
function span(c){var m=/^(\d{4})-(\d{4})$/.exec(c||'');return m?{o:+m[1],c:+m[2]}:null;}
/* -> {open:true|false|null, until:'', next:''} */
function verdict(h,tz){
  if(!h)return {open:null};
  var codes=h.indexOf(',')>=0?h.split(','):null;
  if(!codes&&h==='24')return {open:true,allDay:true};
  if(!tz)return {open:null};
  var n=nowIn(tz);if(!n)return {open:null};
  var today=codes?codes[n.day]:h, yest=codes?codes[(n.day+6)%7]:h;
  var ys=span(yest);
  if(ys&&ys.c<ys.o&&n.mins<ys.c)return {open:true,until:t12(ys.c)};
  if(today==='24')return {open:true,allDay:true};
  if(today==='closed')return {open:false,todayClosed:true};
  var ts=span(today);
  if(!ts)return {open:null};
  if(ts.c>ts.o){
    if(n.mins>=ts.o&&n.mins<ts.c)return {open:true,until:t12(ts.c)};
    return {open:false,next:n.mins<ts.o?t12(ts.o):''};
  }
  if(n.mins>=ts.o)return {open:true,until:t12(ts.c)};
  return {open:false,next:t12(ts.o)};
}
function todayText(h,tz){
  if(h.indexOf(',')<0)return '';
  var n=tz?nowIn(tz):null;if(!n)return '';
  var c=h.split(',')[n.day];
  if(!c)return 'Hours unknown today';
  if(c==='24')return 'Open 24 hours today';
  if(c==='closed')return 'Closed today';
  var s=span(c);return s?'Today '+t12(s.o)+' \u2013 '+t12(s.c):'';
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
  var data={title:document.title,url:location.href.split('?')[0].split('#')[0]};
  if(navigator.share){navigator.share(data).catch(function(){});}
  else if(navigator.clipboard){navigator.clipboard.writeText(data.url).then(function(){sh.textContent='Link copied';setTimeout(function(){sh.textContent='Share';},2000);});}
  if(window.gtag)gtag('event','share',{source:'guide',page_type:'location'});
});
})();
