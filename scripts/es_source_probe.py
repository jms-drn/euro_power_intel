"""Read-only probe: find a Spain solar PV series without self-consumption,
and check CCGT, against REE REData monthly totals (mainland).
Report sections:
  A  dashboard (ESIOS) solar PV and CCGT vs REData, month by month, 2025 and 2026
  B  ENTSO-E actual generation, solar (B16), vs REData, month by month
  C  ESIOS indicators whose names mention solar, photovoltaic or self-consumption,
     tested in Nov 2025 (before the change) and Jul 2026 (after it)
Writes probe/out/es_source_probe.txt. Never touches data/.
Code note: no asterisks, double underscores or format codes inside f-strings.
"""
import json
import time
import unicodedata
import urllib.request
from datetime import datetime, timezone
from operator import mul
from pathlib import Path

import es_store
from market_store import entsoe_get, entsoe_param, parse_series, read_rows
from store import PARIS, parse_ts

UTC = timezone.utc
OUT = Path("probe") / "out" / "es_source_probe.txt"
YEARS = (2025, 2026)
REDATA_URL = "https://apidatos.ree.es/es/datos/generacion/estructura-generacion"
KEYWORDS = ("autoconsumo", "fotovolt", "solar")
SKIP = ("precio", "previs", "prevista")
MAX_TESTS = 30
TEST_MONTHS = ((2025, 11), (2026, 7))
LINES = list()


def say(text):
    print(text)
    LINES.append(text)


def fmt(x):
    if x is None:
        return "n/a"
    return format(x, ".0f")


def ratio(a, b):
    if a is None or not b:
        return "n/a"
    return format(a / b, ".2f")


def plain(text):
    norm = unicodedata.normalize("NFKD", str(text or ""))
    return "".join(c for c in norm if not unicodedata.combining(c)).lower()


def month_bounds(y, m, now):
    a = datetime(y, m, 1, tzinfo=PARIS).astimezone(UTC)
    b = datetime(y + m // 12, m % 12 + 1, 1, tzinfo=PARIS).astimezone(UTC)
    return a, min(b, now)


def months(now):
    out = list()
    for y in YEARS:
        for m in range(1, 13):
            a, b = month_bounds(y, m, now)
            if a < now:
                out.append((y, m, a, b))
    return out


def label(y, m):
    return str(y) + "-" + str(m).zfill(2)


def redata(year):
    """{(title lower): {YYYY-MM: MWh}} for the year."""
    url = (REDATA_URL + "?start_date=" + str(year) + "-01-01T00:00&end_date=" + str(year)
           + "-12-31T23:59&time_trunc=month&geo_limit=peninsular&geo_ids=8741")
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        payload = json.loads(r.read().decode("utf-8", "replace"))
    out = dict()
    items = payload.get("included") or list()
    for item in items:
        attrs = item.get("attributes") or dict()
        series = dict()
        values = attrs.get("values") or list()
        for v in values:
            stamp = str(v.get("datetime") or "")
            series[stamp[0:7]] = float(v.get("value") or 0)
        out[plain(attrs.get("title"))] = series
    return out


def repo_mean(col, y, m, a, b):
    path = es_store.MIX_DIR / str(y) / (label(y, m) + ".csv")
    if not path.exists():
        return None
    total = 0.0
    hours = 0.0
    for row in read_rows(path):
        v = row.get(col)
        if v in (None, ""):
            continue
        t = parse_ts(row.get("start_utc"))
        if not (a <= t < b):
            continue
        h = int(row.get("min") or 15) / 60
        total += mul(float(v), h)
        hours += h
    return total / hours if hours else None


def entsoe_solar(a, b):
    xml = entsoe_get({"documentType": "A75", "processType": "A16", "in_Domain": es_store.ES_EIC,
                      "psrType": "B16", "periodStart": entsoe_param(a), "periodEnd": entsoe_param(b)})
    points = parse_series(xml, "quantity")
    total = 0.0
    mins = 0.0
    for t, pair in points.items():
        if not (a <= t < b):
            continue
        total += mul(float(pair[0]), float(pair[1]))
        mins += float(pair[1])
    return total / mins if mins else None


def esios_month(ind_id, a, b):
    """(mean of the main area, area summary, units) for one indicator and window."""
    payload = es_store.esios_get("/indicators/" + str(ind_id), {
        "start_date": a.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end_date": b.strftime("%Y-%m-%dT%H:%M:%SZ"),
    })
    ind = (payload or dict()).get("indicator") or dict()
    units = ", ".join(str(u.get("name") or "") for u in (ind.get("magnitud") or list()))
    by_geo = dict()
    values = ind.get("values") or list()
    for v in values:
        if v.get("value") is None:
            continue
        by_geo.setdefault(str(v.get("geo_name") or ""), list()).append(float(v.get("value")))
    summary = "; ".join(g + " " + str(len(vals)) for g, vals in sorted(by_geo.items()))
    main = by_geo.get(es_store.PENINSULA)
    if main is None and by_geo:
        main = list(by_geo.values()).pop(0)
    mean = sum(main) / len(main) if main else None
    return mean, summary, units


def main():
    now = datetime.now(UTC)
    say("Spain source probe, run " + now.strftime("%Y-%m-%d %H:%M") + " UTC. Mean MW per month (Dec 2026 to the run).")
    say("REData values assumed MWh per month and divided by the hours in the window.")
    red = dict()
    for year in YEARS:
        try:
            red.update({(year, k): v for k, v in redata(year).items()})
        except Exception as error:  # noqa: BLE001
            say("REData " + str(year) + " failed: " + str(error)[0:200])
    titles = sorted({k for (y, k) in red})
    say("REData series seen: " + ", ".join(titles))
    say("")

    def red_mw(y, m, title, a, b):
        series = red.get((y, title)) or dict()
        mwh = series.get(label(y, m))
        hours = (b - a).total_seconds() / 3600
        return mwh / hours if mwh is not None and hours else None

    say("== A  Dashboard (ESIOS) vs REData")
    say("month    pv_repo  pv_redata  ratio   ccgt_repo  ccgt_redata  ratio")
    for y, m, a, b in months(now):
        pv = repo_mean("solar_pv", y, m, a, b)
        pv_r = red_mw(y, m, "solar fotovoltaica", a, b)
        cc = repo_mean("ccgt", y, m, a, b)
        cc_r = red_mw(y, m, "ciclo combinado", a, b)
        say(label(y, m) + "  " + fmt(pv).rjust(7) + "  " + fmt(pv_r).rjust(9) + "  " + ratio(pv, pv_r).rjust(5)
            + "   " + fmt(cc).rjust(9) + "  " + fmt(cc_r).rjust(11) + "  " + ratio(cc, cc_r).rjust(5))
    say("")

    say("== B  ENTSO-E solar (A75, B16) vs REData")
    say("month    entsoe  redata  ratio")
    for y, m, a, b in months(now):
        try:
            en = entsoe_solar(a, b)
        except Exception as error:  # noqa: BLE001
            en = None
            say(label(y, m) + "  ENTSO-E failed: " + str(error)[0:150])
            continue
        pv_r = red_mw(y, m, "solar fotovoltaica", a, b)
        say(label(y, m) + "  " + fmt(en).rjust(6) + "  " + fmt(pv_r).rjust(6) + "  " + ratio(en, pv_r).rjust(5))
        time.sleep(1)
    say("")

    say("== C  ESIOS indicators with solar or self-consumption in the name")
    try:
        cat = es_store.esios_get("/indicators", dict()) or dict()
        found = cat.get("indicators") or list()
    except Exception as error:  # noqa: BLE001
        found = list()
        say("ESIOS catalogue failed: " + str(error)[0:200])
    matches = list()
    for ind in found:
        name = plain(ind.get("name"))
        if any(k in name for k in KEYWORDS):
            matches.append((ind.get("id"), str(ind.get("name") or ""), any(s in name for s in SKIP)))
    say(str(len(found)) + " indicators in the catalogue; " + str(len(matches)) + " match. Skipped (prices, forecasts) are listed but not tested.")
    tested = 0
    windows = list()
    for y, m in TEST_MONTHS:
        a, b = month_bounds(y, m, now)
        windows.append((y, m, a, b, red_mw(y, m, "solar fotovoltaica", a, b)))
    say("Reference REData solar PV: " + ", ".join(label(y, m) + " " + fmt(r) + " MW" for y, m, a, b, r in windows))
    say("id     Nov-25 mean  ratio   Jul-26 mean  ratio   units | areas | name")
    for ind_id, name, skip in matches:
        if skip or tested >= MAX_TESTS:
            say(str(ind_id).ljust(6) + " (not tested) " + name)
            continue
        tested += 1
        cells = list()
        units = ""
        areas = ""
        for y, m, a, b, r in windows:
            try:
                mean, areas, units = esios_month(ind_id, a, b)
            except Exception as error:  # noqa: BLE001
                mean = None
                areas = "failed: " + str(error)[0:80]
            cells.append(fmt(mean).rjust(11) + "  " + ratio(mean, r).rjust(5))
            time.sleep(0.3)
        say(str(ind_id).ljust(6) + " " + "   ".join(cells) + "   " + units + " | " + areas + " | " + name)
    say("")
    say("How to read this:")
    say("- A: ratio near 1.00 means the dashboard matches REE. Solar jumps from Dec 2025; check whether CCGT does too.")
    say("- B: ENTSO-E ratio near 1.00 in both years means it is a clean hourly replacement.")
    say("- C: a ratio near 1.00 in both months is a grid-only solar series. A self-consumption series")
    say("  would show roughly the gap: about 2,200 MW in Jul 2026 and little or nothing in Nov 2025.")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(LINES) + "\n", encoding="utf-8")
    print("Report written to " + str(OUT))


main()
