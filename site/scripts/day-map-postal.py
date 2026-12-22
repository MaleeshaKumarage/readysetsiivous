"""Builds public/day-map/postal-codes.json: Finnish postal code -> [lat, lon], plus a town -> [lat, lon] fallback.

Source: GeoNames postal codes for Finland (CC BY 4.0), as zipcodes.fi.json from
https://raw.githubusercontent.com/zauberware/postal-codes-json-xml-csv/master/data/FI.zip
Usage: python3 scripts/day-map-postal.py zipcodes.fi.json public/day-map/postal-codes.json
"""
import json, sys
from collections import defaultdict

rows = json.load(open(sys.argv[1], encoding='utf-8'))
codes, towns = {}, defaultdict(list)
for r in rows:
    lat, lon = round(float(r['latitude']), 4), round(float(r['longitude']), 4)
    codes[r['zipcode']] = [lat, lon]
    for name in {r.get('place'), r.get('community')}:
        if name: towns[name.strip().lower()].append((lat, lon))
town_points = {k: [round(sum(p[0] for p in v) / len(v), 4), round(sum(p[1] for p in v) / len(v), 4)] for k, v in towns.items()}
json.dump({'source': 'GeoNames postal codes (CC BY 4.0)', 'codes': codes, 'towns': town_points},
          open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(codes), 'codes,', len(town_points), 'towns')
