#!/usr/bin/env node
// Usage: node tools/find-city-typos.js .   (lists, changes nothing; review before fixing)
// Find likely city-name typos: a rare city spelling one edit away from a common city in the same
// state, with its pins close to that city's pins.
const fs=require('fs'),path=require('path');const dir=process.argv[2];
global.window=global;
const recs=[];
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('-locations.js'))){
  const vm=require('vm');const ctx={window:{}};ctx.self=ctx.window;vm.createContext(ctx);
  let src=fs.readFileSync(path.join(dir,f),'utf8').replace(/^\s*(const|let)\s+(\w+)\s*=/mg,'var $2 =');
  try{vm.runInContext(src,ctx)}catch(e){continue}
  const vals=[...Object.values(ctx),...Object.values(ctx.window)];
  for(const v of vals){ if(!Array.isArray(v))continue;
    for(const r of v){ if(!r||typeof r!=='object')continue;
      let city=r.city||(r.meta&&r.meta.city)||'',state=r.state||(r.meta&&r.meta.state)||'';
      const m=String(r.addr||r.address||'').match(/^(.*?),\s*([^,]+?),\s*([A-Z]{2})(?:\s+(\d{5}))?\s*$/);
      if(m){city=city||m[2].trim();state=state||m[3]}
      const lat=+r.lat,lng=+r.lng; if(!city||!state||!isFinite(lat))continue;
      recs.push({f,id:r.id,city:city.trim(),state,lat,lng,addr:r.addr||''});}}
}
const norm=s=>s.toLowerCase().replace(/[^a-z]/g,'');
const lev=(a,b)=>{const d=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){let p=d[0];d[0]=i;for(let j=1;j<=b.length;j++){const t=d[j];d[j]=Math.min(d[j]+1,d[j-1]+1,p+(a[i-1]===b[j-1]?0:1));p=t}}return d[b.length]};
const groups={};for(const r of recs){const k=r.state+'|'+norm(r.city);(groups[k]=groups[k]||[]).push(r)}
const byState={};for(const [k,g] of Object.entries(groups)){const st=k.split('|')[0];(byState[st]=byState[st]||[]).push({k,n:norm(g[0].city),g})}
const km=(a,b)=>{const R=6371,dl=(b.lat-a.lat)*Math.PI/180,dn=(b.lng-a.lng)*Math.PI/180;const x=Math.sin(dl/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(x))};
const out=[];
for(const [st,list] of Object.entries(byState)){
  for(const rare of list){ if(rare.g.length>2||rare.n.length<5)continue;
    let best=null;
    for(const com of list){ if(com===rare||com.g.length<3)continue; if(Math.abs(com.n.length-rare.n.length)>1)continue;
      if(lev(rare.n,com.n)!==1)continue;
      const dist=Math.min(...rare.g.flatMap(a=>com.g.map(b=>km(a,b))));
      if(dist>15)continue;
      if(!best||com.g.length>best.com.g.length)best={com,dist}}
    if(best)out.push({st,from:rare.g[0].city,to:best.com.g[0].city,nFrom:rare.g.length,nTo:best.com.g.length,km:best.dist.toFixed(1),ids:rare.g.map(r=>r.f+':'+r.id)})}}
out.sort((a,b)=>a.st.localeCompare(b.st));
console.log(out.length);for(const o of out)console.log(`${o.st} | ${o.from} (${o.nFrom}) -> ${o.to} (${o.nTo}) | ${o.km} km | ${o.ids.join(' ')}`);
