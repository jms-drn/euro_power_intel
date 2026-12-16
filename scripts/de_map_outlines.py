"""One-off: country outlines for the Germany flows map (v6.1).

Downloads Natural Earth's 1:50m country outlines (public domain) and keeps
Germany and its neighbours, rounded to 3 decimal places like
data/europe-fr.json. Writes data/de/map/europe-de.json, a GeoJSON
FeatureCollection whose features carry properties.name (English name) and
properties.code (FR, NL, BE, LU, AT, CH, CZ, PL, DK, SE, NO, DE).
Denmark, Sweden and Norway are whole countries: the map draws the DK1,
DK2, SE4 and NO2 arrows onto them. Prints what it kept.
Run by .github/workflows/map-de.yml. Touches only data/de/map/.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import json
import sys
import urllib.request
from pathlib import Path

URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
OUT = Path("data") / "de" / "map" / "europe-de.json"
KEEP = {"DEU": "DE", "FRA": "FR", "NLD": "NL", "BEL": "BE", "LUX": "LU", "AUT": "AT", "CHE": "CH",
        "CZE": "CZ", "POL": "PL", "DNK": "DK", "SWE": "SE", "NOR": "NO"}
# Keep only land inside this box (lon, lat), so French overseas departments
# and Norway's Svalbard drop out.
BOX = (-6.0, 41.0, 26.0, 63.0)


def inside(ring):
    lon = [p[0] for p in ring]
    lat = [p[1] for p in ring]
    return min(lon) >= BOX[0] and max(lon) <= BOX[2] and min(lat) >= BOX[1] and max(lat) <= BOX[3]


def tidy(ring):
    out = []
    for p in ring:
        q = [round(p[0], 3), round(p[1], 3)]
        if not out or out[-1] != q:
            out.append(q)
    return out


def main():
    print("Downloading " + URL, flush=True)
    req = urllib.request.Request(URL, headers={"User-Agent": "euro-power-intel"})
    with urllib.request.urlopen(req, timeout=180) as r:
        world = json.loads(r.read().decode("utf-8"))
    features = []
    found = world.get("features") or list()
    for f in found:
        props = f.get("properties") or {}
        iso = props.get("ADM0_A3") or props.get("ISO_A3") or ""
        code = KEEP.get(iso)
        if not code:
            continue
        geom = f.get("geometry") or {}
        polys = geom.get("coordinates") or []
        if geom.get("type") == "Polygon":
            polys = [polys]
        kept = []
        for poly in polys:
            outer = poly[0] if poly else []
            if outer and inside(outer):
                kept.append([tidy(ring) for ring in poly])
        if not kept:
            continue
        name = props.get("NAME_EN") or props.get("NAME") or code
        features.append({"type": "Feature", "properties": {"name": name, "code": code},
                         "geometry": {"type": "MultiPolygon", "coordinates": kept}})
        print("  kept " + code + " " + name + ": " + str(len(kept)) + " polygons", flush=True)
    missing = sorted(set(KEEP.values()) - set(x.get("properties").get("code") for x in features))
    if missing:
        print("Missing: " + ", ".join(missing))
        sys.exit(1)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")) + "\n", encoding="utf-8")
    print("Wrote " + str(OUT) + ", " + str(OUT.stat().st_size // 1024) + " KB", flush=True)


main()
