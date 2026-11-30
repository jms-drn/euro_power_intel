"""Germany's day-ahead spreads to its neighbours (v6), from the stored prices.

Spread = DE minus partner, so positive means Germany is dearer. Every price
is first averaged to the hour (15-minute prices from Oct 2025, hourly
before), so every year is measured the same way. An hour counts as
converged when the two hourly prices are within 0.01 EUR/MWh.
DE is DE-AT-LU until 30 Sep 2018 and DE-LU after (data/prices/DE). AT is
left out before 1 Oct 2018, when it shared Germany's price.
Writes data/de/spreads/daily.csv, one row per Berlin day:
  date, de_base, de_peak, then for each partner P:
  P_base     partner's average price (EUR/MWh)
  P_spread   average hourly spread, all hours
  P_peak     average hourly spread, Mon-Fri 08:00-20:00 Berlin
  P_conv     hours converged
  P_hours    hours with both prices
  P_r7       7-day average spread (needs 5 of the 7 days)
  P_r30      30-day average spread (needs 21 of the 30 days)
Partners: FR, NL, AT, CZ, PL, DK1, CH.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import market_store as ms

UTC = timezone.utc
BERLIN = ZoneInfo("Europe/Berlin")
PARTNERS = ("FR", "NL", "AT", "CZ", "PL", "DK1", "CH")
AT_FROM = datetime(2018, 9, 30, 22, tzinfo=UTC)
OUT = ms.DATA_DIR / "de" / "spreads" / "daily.csv"
CONV = 0.01


def hourly(zone):
    """{UTC hour start: mean price} from every stored file of a zone."""
    base = ms.PRICES_DIR / zone
    sums = defaultdict(float)
    counts = defaultdict(int)
    if not base.exists():
        return {}
    for ydir in sorted(base.iterdir()):
        if not ydir.is_dir():
            continue
        for path in sorted(p for p in ydir.iterdir() if p.suffix == ".csv"):
            for row in ms.read_rows(path):
                eur = (row.get("eur") or "").strip()
                if not eur:
                    continue
                t = ms.parse_ts(row.get("start_utc"))
                h = t.replace(minute=0, second=0, microsecond=0)
                sums[h] += float(eur)
                counts[h] += 1
    return {h: sums.get(h) / counts.get(h) for h in sums}


def is_peak(h):
    local = h.astimezone(BERLIN)
    return local.weekday() < 5 and 8 <= local.hour < 20


def r2(x):
    return "" if x is None else format(x, ".2f")


def rolling(days, values, n, need):
    out = {}
    for i, d in enumerate(days):
        lo = d - timedelta(days=n - 1)
        got = [values.get(lo + timedelta(days=k)) for k in range(n)]
        got = [g for g in got if g is not None]
        out[d] = sum(got) / len(got) if len(got) >= need else None
    return out


def build():
    de = hourly("DE")
    if not de:
        print("Spreads: no German prices stored")
        return 0
    days = defaultdict(lambda: defaultdict(list))
    for h, p in de.items():
        a = days[h.astimezone(BERLIN).date()]
        a["de"].append(p)
        if is_peak(h):
            a["de_pk"].append(p)
    for zone in PARTNERS:
        other = hourly(zone)
        for h, p in other.items():
            if zone == "AT" and h < AT_FROM:
                continue
            d = de.get(h)
            if d is None:
                continue
            a = days[h.astimezone(BERLIN).date()]
            a[zone].append(p)
            a[zone + "_s"].append(d - p)
            if is_peak(h):
                a[zone + "_pk"].append(d - p)
            if abs(d - p) <= CONV:
                a[zone + "_c"].append(1)
    order = sorted(days)
    mean = lambda xs: sum(xs) / len(xs) if xs else None
    roll = {}
    for zone in PARTNERS:
        daily = {d: mean(days.get(d).get(zone + "_s", [])) for d in order}
        daily = {d: v for d, v in daily.items() if v is not None}
        roll[zone] = (rolling(order, daily, 7, 5), rolling(order, daily, 30, 21))
    cols = ["date", "de_base", "de_peak"]
    for zone in PARTNERS:
        p = zone.lower()
        cols.extend([p + "_base", p + "_spread", p + "_peak", p + "_conv", p + "_hours", p + "_r7", p + "_r30"])
    rows = []
    for d in order:
        a = days.get(d)
        row = {"date": d.isoformat(), "de_base": r2(mean(a.get("de", []))), "de_peak": r2(mean(a.get("de_pk", [])))}
        for zone in PARTNERS:
            p = zone.lower()
            s = a.get(zone + "_s", [])
            if not s:
                continue
            r7, r30 = roll.get(zone)
            row.update({p + "_base": r2(mean(a.get(zone, []))), p + "_spread": r2(mean(s)),
                        p + "_peak": r2(mean(a.get(zone + "_pk", []))), p + "_conv": str(len(a.get(zone + "_c", []))),
                        p + "_hours": str(len(s)), p + "_r7": r2(r7.get(d)), p + "_r30": r2(r30.get(d))})
        rows.append(row)
    ms.write_rows(OUT, cols, rows)
    print("Spreads: " + str(len(rows)) + " days written")
    return len(rows)


if Path(sys.argv[0]).name == "de_spreads.py":
    build()
