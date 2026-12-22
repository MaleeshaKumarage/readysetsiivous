"""Builds public/day-map/finland.json for the admin Day map: Finland outline, neighbours, lakes, main roads and towns,
projected to kilometres around 64.5N 25.5E and simplified. Source: Natural Earth 10m (public domain) GeoJSON from
https://github.com/nvkelso/natural-earth-vector/tree/master/geojson (countries, roads, lakes, populated_places_simple).
Usage: python3 scripts/day-map-geo.py <folder with the four .geojson files> public/day-map/finland.json  (needs shapely)
"""
import json, math, sys
from shapely.geometry import shape, mapping
from shapely.ops import unary_union
d = sys.argv[1]
L0, P0 = 25.5, 64.5
K = 111.32
def proj(lon, lat): return ((lon - L0) * K * math.cos(math.radians(P0)), (lat - P0) * K)
from shapely.ops import transform
def pj(g): return transform(lambda x, y, z=None: proj(x, y), g)
countries = json.load(open(f'{d}/ne_10m_admin_0_countries.geojson'))
fin = next(f for f in countries['features'] if f['properties']['ADM0_A3'] == 'FIN')
finp = shape(fin['geometry'])
# mainland + larger islands (drop Åland tiny islets under ~20 km²)
polys = [p for p in finp.geoms] if finp.geom_type == 'MultiPolygon' else [finp]
land = []
for p in polys:
    q = pj(p)
    if q.area > 30: land.append([[round(x,1), round(y,1)] for x, y in q.simplify(1.2).exterior.coords])
neigh = []
for f in countries['features']:
    if f['properties']['ADM0_A3'] in ('SWE', 'NOR', 'RUS', 'EST'):
        g = shape(f['geometry']).intersection(shape({'type':'Polygon','coordinates':[[[15,57.5],[36,57.5],[36,71],[15,71],[15,57.5]]]}))
        gs = g.geoms if hasattr(g, 'geoms') else [g]
        for p in gs:
            if p.geom_type != 'Polygon': continue
            q = pj(p).simplify(3)
            if q.area > 200: neigh.append([[round(x), round(y)] for x, y in q.exterior.coords])
buf = finp.buffer(0.02)
lakes = []
for f in json.load(open(f'{d}/ne_10m_lakes.geojson'))['features']:
    g = shape(f['geometry'])
    if not g.intersects(finp): continue
    gs = g.geoms if hasattr(g, 'geoms') else [g]
    for p in gs:
        q = pj(p).simplify(0.8)
        if q.area > 8: lakes.append([[round(x,1), round(y,1)] for x, y in q.exterior.coords])
roads = []
for f in json.load(open(f'{d}/ne_10m_roads.geojson'))['features']:
    g = shape(f['geometry'])
    if not g.intersects(buf): continue
    g = g.intersection(buf)
    gs = g.geoms if hasattr(g, 'geoms') else [g]
    major = f['properties'].get('type') == 'Major Highway' or f['properties'].get('scalerank', 9) <= 6
    for ls in gs:
        if ls.geom_type != 'LineString': continue
        q = pj(ls).simplify(0.6)
        roads.append({'m': 1 if major else 0, 'p': [[round(x,1), round(y,1)] for x, y in q.coords]})
towns = []
for f in json.load(open(f'{d}/ne_10m_populated_places_simple.geojson'))['features']:
    p = f['properties']
    if p.get('adm0_a3') == 'FIN' and p.get('pop_max', 0) >= 45000:
        x, y = proj(p['longitude'], p['latitude'])
        towns.append({'n': p['name'], 'x': round(x,1), 'y': round(y,1), 'pop': p['pop_max']})
out = {'land': land, 'neigh': neigh, 'lakes': lakes, 'roads': roads, 'towns': sorted(towns, key=lambda t: -t['pop'])}
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(land), len(neigh), len(lakes), len(roads), [t['n'] for t in towns])
