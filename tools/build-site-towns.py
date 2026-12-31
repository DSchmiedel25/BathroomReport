#!/usr/bin/env python3
"""Which town is each public restroom really in?

City guide pages place a public restroom by the listed stores nearest it. Near a border those stores can
be in the next town. This checks every public restroom and rest area against the official boundaries and
writes tools/data/site-towns.json, {restroom id: town slug}, for the ones where the two disagree.
generate-static-pages.js moves those to the right town's page, if that town has one.

  pip install shapely pyshp
  curl -O https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_place_500k.zip      (cities, towns, villages)
  curl -O https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_cousub_500k.zip     (New England and NY/NJ/PA towns)
  unzip both, then:  python3 tools/build-site-towns.py <place.shp> <cousub.shp>

Run it again after the public restrooms are rebuilt; an id that isn't listed just uses the nearest stores.

The stores' own addresses are kept as they are. "Van Nuys" is inside the city of Los Angeles and Flushing is
inside New York, and people there say Van Nuys and Flushing: so a restroom only moves when the stores that
placed it are themselves outside the town it is in.
"""
import json, math, re, subprocess, sys
import shapefile
from shapely.geometry import shape, Point
from shapely.strtree import STRtree

STRONG_TOWNS = {'CT', 'MA', 'ME', 'NH', 'RI', 'VT', 'NY', 'NJ', 'PA', 'MI', 'MN', 'WI'}   # townships/towns that people name

def slug(s):
    return re.sub(r'(^-|-$)', '', re.sub(r'[^a-z0-9]+', '-', s.lower().replace("'", '').replace('\u2019', '')))

def layer(path, keep):
    r = shapefile.Reader(path, encoding='utf-8')
    f = [x[0] for x in r.fields[1:]]
    geoms, names = [], []
    for sr in r.iterShapeRecords():
        d = dict(zip(f, sr.record))
        if not keep(d) or not sr.shape.points:
            continue
        geoms.append(shape(sr.shape.__geo_interface__).buffer(0)); names.append((d['STUSPS'], d['NAME']))
    return STRtree(geoms), geoms, names

places = layer(sys.argv[1], lambda d: True)
towns = layer(sys.argv[2], lambda d: d['STUSPS'] in STRONG_TOWNS and d.get('LSAD') != '00')

def where(lng, lat):
    p, out = Point(lng, lat), []
    for tree, geoms, names in (places, towns):
        for i in tree.query(p):
            if geoms[i].contains(p):
                out.append(names[i])
    return out                       # most exact first: the city or village, then the town around it

# Every place as the generator sees it: id, position, state, town, and whether it is a public site.
js = r"""
const L=require('./tools/location-files.js');const out=[];
for(const f of L.list('.')){const d=L.load(f);if(!d)continue;const site=/^(public-|ny-public|nyc-public|bos-public|restarea)/.test(f);
 for(const r of d.records){const m=r.meta||{};const p=String(r.addr||'').split(',').map(x=>x.trim());
  const city=r.city||m.city||(p.length>=3?p[p.length-2]:'');out.push([r.id,+r.lat,+r.lng,site?1:0,city])}}
console.log(JSON.stringify(out))"""
rows = json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True).stdout)
stores = [r for r in rows if not r[3] and r[4]]
sites = [r for r in rows if r[3]]
CELL = 0.05; grid = {}
for s in stores:
    grid.setdefault((math.floor(s[1] / CELL), math.floor(s[2] / CELL)), []).append(s)
cache = {}
def store_in(s):
    if s[0] not in cache: cache[s[0]] = where(s[2], s[1])
    return cache[s[0]]

out = {}
for id_, lat, lng, _, _c in sites:
    y, x, near = math.floor(lat / CELL), math.floor(lng / CELL), []
    for i in (-1, 0, 1):
        for j in (-2, -1, 0, 1, 2):
            for s in grid.get((y + i, x + j), []):
                d = 69 * math.hypot(lat - s[1], (lng - s[2]) * math.cos(math.radians(lat)))
                if d <= 3: near.append((d, s))
    if not near: continue
    here = where(lng, lat)
    if not here: continue
    near.sort(key=lambda e: e[0])
    votes = {}
    for d, s in near[:5]: votes[slug(s[4])] = votes.get(slug(s[4]), 0) + 1 / (d + 0.1)
    pick = max(votes, key=votes.get)
    slugs = [slug(n) for _, n in here]
    if pick in slugs: continue
    # Are the stores that placed it inside the same town? Then its page name is a neighborhood's: leave it.
    voters = [s for d, s in near[:5] if slug(s[4]) == pick]
    if any(set(h) & set(here) for h in [store_in(s) for s in voters]): continue
    out[id_] = slugs[0]
json.dump(dict(sorted(out.items())), open('tools/data/site-towns.json', 'w'), indent=0, separators=(',', ':'))
print(len(sites), 'public restrooms and rest areas checked;', len(out), 'are in a different town than the stores nearest them')
