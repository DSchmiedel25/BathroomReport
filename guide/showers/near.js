(function(){
var b=document.getElementById('shower-near'),say=document.getElementById('shower-say'),list=document.getElementById('shower-list');
if(!b||!navigator.geolocation||!window.fetch)return;
b.hidden=false;
function ev(o){if(window.gtag)gtag('event','guide_closest',{outcome:o,page_type:'showers'});}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x)e.textContent=x;return e;}
b.addEventListener('click',function(){
  b.disabled=true;say.textContent='Finding you\u2026';
  navigator.geolocation.getCurrentPosition(function(p){
    var la=p.coords.latitude,ln=p.coords.longitude,q=Math.PI/180;
    fetch('/guide/showers/near.json').then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(d){
      d.forEach(function(r){var x=(r[3]-ln)*q*Math.cos((r[2]+la)/2*q),y=(r[2]-la)*q;r.mi=3958.8*Math.sqrt(x*x+y*y);});
      d.sort(function(a,z){return a.mi-z.mi;});
      list.textContent='';
      d.slice(0,10).forEach(function(r){
        var li=el('li'),a=el('a','row');a.href=r[4];
        var i=el('i','row-dot');i.style.setProperty('--c',r[5]);a.appendChild(i);
        var m=el('span','row-main');m.appendChild(el('b','',r[0]));m.appendChild(el('small','',r[1]));
        m.appendChild(el('small','',r[6]?'Open 24 hours':'Tap for hours'));a.appendChild(m);
        var s=el('span','row-side');s.appendChild(el('small','mi',(r.mi<10?r.mi.toFixed(1):Math.round(r.mi))+' mi'));a.appendChild(s);li.appendChild(a);
        var g=el('a','row-dir cta-dir');g.href='https://www.google.com/maps/dir/?api=1&destination='+r[2]+','+r[3];
        g.dataset.lat=r[2];g.dataset.lng=r[3];g.dataset.chain=r[0];g.setAttribute('aria-label','Directions to '+r[0]+', '+r[1]);
        var c=el('span','','\ud83e\udded');c.setAttribute('aria-hidden','true');g.appendChild(c);g.appendChild(el('small','','Go'));li.appendChild(g);
        list.appendChild(li);
      });
      say.textContent='The 10 closest, straight-line distance.';b.disabled=false;ev('found');
    }).catch(function(){say.textContent='Couldn\u2019t load the list. Check your connection and try again.';b.disabled=false;ev('failed');});
  },function(e){
    b.disabled=false;
    say.textContent=e.code===1?'Location is off for this site. Turn it on in your browser settings, or pick your state below.':'Couldn\u2019t get your location. Try again, or pick your state below.';
    ev(e.code===1?'denied':'failed');
  },{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
});
})();
