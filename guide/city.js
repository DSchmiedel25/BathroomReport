(function(){
var list=document.getElementById('every-list'),say=document.getElementById('city-sort'),empty=document.getElementById('every-list-empty');
if(!list||!say)return;
var far=+list.getAttribute('data-far')||25;
var rows=[].slice.call(list.children).map(function(li,i){
  var g=li.querySelector('.row-dir'),s=li.querySelector('.status'),o=li.getAttribute('data-open');
  return {li:li,i:i,k:li.getAttribute('data-k')||'',lat:g?+g.dataset.lat:null,lng:g?+g.dataset.lng:null,mi:null,
    rank:o==='1'?(s&&s.classList.contains('is-likely')?1:0):o==='0'?3:2};
});
var on={near:false,open:false,p:false,d:false},busy=false,btn={};
function ev(n,p){if(window.gtag)gtag('event',n,Object.assign({page_type:document.body.dataset.pagetype||'city'},p));}
function draw(msg){
  rows.sort(function(a,b){
    if(on.near)return (a.rank===3)-(b.rank===3)||(a.mi===null)-(b.mi===null)||a.mi-b.mi||a.i-b.i;
    return a.rank-b.rank||a.i-b.i;
  });
  var shown=0;
  rows.forEach(function(r){
    var hide=(on.open&&r.rank===3)||(on.p&&r.k.indexOf('p')<0)||(on.d&&r.k.indexOf('d')<0);
    r.li.hidden=hide;if(!hide)shown++;
    var t=r.li.querySelector('.mi');
    if(on.near&&r.mi!==null){
      if(!t){
        var side=r.li.querySelector('.row-side');
        if(!side){side=document.createElement('span');side.className='row-side';r.li.querySelector('.row').appendChild(side);}
        t=document.createElement('small');t.className='mi';side.insertBefore(t,side.firstChild);
      }
      t.textContent=(r.mi<0.1?'< 0.1':r.mi<10?r.mi.toFixed(1):Math.round(r.mi))+' mi';
    }else if(t)t.remove();
    list.appendChild(r.li);
  });
  if(empty)empty.hidden=shown>0;
  Object.keys(btn).forEach(function(k){btn[k].setAttribute('aria-pressed',on[k]?'true':'false');});
  var shut=rows.some(function(r){return r.rank===3&&!r.li.hidden;});
  say.textContent=msg||(on.near?'Closest first':rows.some(function(r){return r.rank<2;})?'Open places first':'Nothing here has confirmed hours showing it open right now')+(shut?', closed ones last.':'.')+(on.open&&rows.some(function(r){return r.rank===2&&!r.li.hidden;})?' Places with unknown hours stay listed.':'');
}
function place(lat,lng){
  rows.forEach(function(r){
    if(r.lat===null)return;
    var q=Math.PI/180,x=(r.lng-lng)*q*Math.cos((r.lat+lat)/2*q),y=(r.lat-lat)*q;
    r.mi=3958.8*Math.sqrt(x*x+y*y);
  });
  return Math.min.apply(null,rows.map(function(r){return r.mi===null?1e9:r.mi;}));
}
function locate(tapped){
  if(busy)return;
  if(!navigator.geolocation){if(tapped)draw('This browser can\u2019t share a location.');return;}
  busy=true;if(tapped)say.textContent='Finding you\u2026';
  navigator.geolocation.getCurrentPosition(function(p){
    busy=false;var d=place(p.coords.latitude,p.coords.longitude);
    if(!tapped&&d>far)return;
    on.near=true;draw(d>far?'Closest first. You look about '+Math.round(d)+' miles from here.':'');
    ev('guide_closest',{outcome:tapped?'found':'auto'});
  },function(e){
    busy=false;if(!tapped)return;
    draw(e.code===1?'Location is off for this site. Turn it on in your browser settings to sort by distance.':'Couldn\u2019t get your location. Try again in a moment.');
    ev('guide_closest',{outcome:e.code===1?'denied':'failed'});
  },{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
}
[].slice.call(document.querySelectorAll('[data-city]')).forEach(function(b){
  var k=b.getAttribute('data-city');btn[k]=b;
  if(k==='open')b.querySelector('.n').textContent=rows.filter(function(r){return r.rank<2;}).length;
  b.hidden=false;
  b.addEventListener('click',function(){
    if(k==='near'){if(on.near){on.near=false;draw();}else locate(true);return;}
    on[k]=!on[k];draw();
    ev(k==='open'?'guide_open_now':'guide_filter',{on:on[k],filter:k==='p'?'public':k==='d'?'24h':'open'});
  });
});
draw();
if(navigator.permissions&&navigator.permissions.query)navigator.permissions.query({name:'geolocation'}).then(function(s){if(s.state==='granted')locate(false);},function(){});
})();
