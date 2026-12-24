"""Read-only probe: is Spain's stored solar PV right?
Month by month for 2025 and 2026 (to now), it compares:
  esios_raw     raw ESIOS indicator 1295 (solar PV, real time), mean MW
  esios_stored  the same months as the pipeline would store them now (quarter-hour means), mean MW
  repo          what is stored in data/es/mix (column solar_pv), mean MW
  redata        REE REData monthly peninsular solar PV generation, turned into mean MW
It also reports which areas (geo names) ESIOS returns and how many points.
Writes probe/out/es_solar_probe.txt. Never touches data/.
Code note: no asterisks, double underscores or format codes inside f-strings.
"""
import json
import urllib.request
from datetime import datetime, timezone
from operator import mul
from pathlib import Path

import es_store
from market_store import read_rows
from store import PARIS, parse_ts

UTC = timezone.utc
OUT = Path("probe") / "out" / "es_solar_probe.txt"
YEARS = (2025, 2026)
REDATA_URL = "https://apidatos.ree.es/es/datos/generacion/estructura-generacion"
LINES = []


def say(text):
    print(text)
    LINES.append(text)


def fmt(x):
    if x is None:
        return "n/a"
    return format(x, ".0f")


def month_bounds(y, m, now):
    a = datetime(y, m, 1, tzinfo=PARIS).astimezone(UTC)
    y2 = y + m // 12
    m2 = m % 12 + 1
    b = datetime(y2, m2, 1, tzinfo=PARIS).astimezone(UTC)
    return a, min(b, now)


def raw_esios(a, b):
    payload = es_store.esios_get("/indicators/1295", {
        "start_date": a.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end_date": b.strftime("%Y-%m-%dT%H:%M:%SZ"),
    })
    values = ((payload or {}).get("indicator") or {}).get("values") or []
    by_geo = {}
    for v in values:
        if v.get("value") is None:
            continue
        geo = str(v.get("geo_name") or "")
        by_geo.setdefault(geo, []).append(float(v.get("value")))
    return by_geo


def stored_esios(a, b):
    q = es_store.esios_quarters(1295, a, b)
    if not q:
        return None
    vals = list(q.values())
    return sum(vals) / len(vals)


def repo_mean(y, m, a, b):
    path = es_store.MIX_DIR / str(y) / (str(y) + "-" + str(m).zfill(2) + ".csv")
    if not path.exists():
        return None
    total = 0.0
    hours = 0.0
    for row in read_rows(path):
        v = row.get("solar_pv")
        if v in (None, ""):
            continue
        t = parse_ts(row.get("start_utc"))
        if not (a <= t < b):
            continue
        h = int(row.get("min") or 15) / 60
        total += mul(float(v), h)
        hours += h
    if hours == 0:
        return None
    return total / hours


def redata(year, titles):
    url = (REDATA_URL + "?start_date=" + str(year) + "-01-01T00:00&end_date=" + str(year)
           + "-12-31T23:59&time_trunc=month&geo_limit=peninsular&geo_ids=8741")
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        payload = json.loads(r.read().decode("utf-8", "replace"))
    out = {}
    items = payload.get("included") or list()
    for item in items:
        attrs = item.get("attributes") or {}
        title = str(attrs.get("title") or "")
        titles.add(title)
        if title.lower() != "solar fotovoltaica":
            continue
        series = attrs.get("values") or list()
        for v in series:
            stamp = str(v.get("datetime") or "")
            out[stamp[0:7]] = float(v.get("value") or 0)
    return out


def main():
    now = datetime.now(UTC)
    say("Spain solar PV probe, run " + now.strftime("%Y-%m-%d %H:%M") + " UTC")
    say("All figures are mean MW over the month (December 2026 to the time of the run).")
    say("REData values are assumed to be MWh per month; check the ratio column looks sensible.")
    say("")
    for year in YEARS:
        titles = set()
        try:
            red = redata(year, titles)
        except Exception as error:  # noqa: BLE001
            red = {}
            say("REData " + str(year) + " failed: " + str(error)[0:200])
        if titles and not red:
            say("REData " + str(year) + ": no 'Solar fotovoltaica' series. Titles seen: " + ", ".join(sorted(titles)))
        say("== " + str(year))
        say("month    esios_raw  esios_stored  repo  redata  repo/redata  geos and points")
        sums = {"raw": [0.0, 0.0], "sto": [0.0, 0.0], "repo": [0.0, 0.0], "red": [0.0, 0.0]}
        for m in range(1, 13):
            a, b = month_bounds(year, m, now)
            if a >= now:
                break
            hours = (b - a).total_seconds() / 3600
            label = str(year) + "-" + str(m).zfill(2)
            raw = None
            geo_text = ""
            sto = None
            try:
                by_geo = raw_esios(a, b)
                parts = []
                for geo, vals in sorted(by_geo.items()):
                    parts.append(geo + " " + str(len(vals)))
                geo_text = "; ".join(parts)
                pen = by_geo.get(es_store.PENINSULA)
                if pen is None and len(by_geo) == 1:
                    pen = list(by_geo.values())[0]
                if pen:
                    raw = sum(pen) / len(pen)
                sto = stored_esios(a, b)
            except Exception as error:  # noqa: BLE001
                geo_text = "ESIOS failed: " + str(error)[0:120]
            rep = repo_mean(year, m, a, b)
            red_mwh = red.get(label)
            red_mw = red_mwh / hours if red_mwh is not None and hours > 0 else None
            ratio = format(rep / red_mw, ".2f") if rep is not None and red_mw else "n/a"
            say(label + "  " + fmt(raw).rjust(9) + "  " + fmt(sto).rjust(12) + "  " + fmt(rep).rjust(5)
                + "  " + fmt(red_mw).rjust(6) + "  " + ratio.rjust(11) + "  " + geo_text)
            for key, val in (("raw", raw), ("sto", sto), ("repo", rep), ("red", red_mw)):
                if val is not None:
                    sums.get(key)[0] += mul(val, hours)
                    sums.get(key)[1] += hours
        avg = {}
        for key, pair in sums.items():
            avg[key] = pair[0] / pair[1] if pair[1] else None
        say("Year so far: esios_raw " + fmt(avg.get("raw")) + ", esios_stored " + fmt(avg.get("sto"))
            + ", repo " + fmt(avg.get("repo")) + ", redata " + fmt(avg.get("red")) + " MW")
        say("")
    say("How to read this:")
    say("- repo about equal to esios_raw: the pipeline stores ESIOS faithfully; any gap is ESIOS vs REData.")
    say("- repo above esios_raw: something in our storage or averaging inflates the data.")
    say("- one geo name per month expected (Peninsula). Several names or a change between years matters.")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(LINES) + "\n", encoding="utf-8")
    print("Report written to " + str(OUT))


main()
