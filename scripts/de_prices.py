"""Day-ahead prices for Germany's spread partners (ENTSO-E), v6.1.

Adds NL, AT, CZ, PL and DK1 to the site's price store, in the same files
and format as every other zone:
  data/prices/ZONE/YYYY/YYYY-MM.csv   start_utc,eur,min
NL, AT, CZ and DK1 use the France price code in market_store.py unchanged.
Poland goes through de_pln.py, which reads each series' currency and
converts złoty (Mar 2017 to Nov 2019 on ENTSO-E) at the ECB daily rate.
DE (DE-LU, DE-AT-LU before Oct 2018), FR and CH are already fetched by
market_update.py, so they are not fetched again here.
Austria shared Germany's zone until 30 Sep 2018, so AT starts 1 Oct 2018.
  update(state, errors)  called by de_update.py: yesterday to 3 days ahead,
                         at most every 55 minutes (every run 12:00-15:00
                         while tomorrow is missing)
  python scripts/de_prices.py --first-year 2015 [--zones PL]
                         one-off history, run by backfill-de-prices.yml;
                         prints the periods found per zone and year
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import argparse
import sys
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path

import market_store as ms
from store import PARIS

UTC = timezone.utc
NEW = {"NL": "10YNL----------L", "AT": "10YAT-APG------L", "CZ": "10YCZ-CEPS-----N",
       "PL": "10YPL-AREA-----S", "DK1": "10YDK-1--------W"}
ms.EIC.update(NEW)
ZONES = list(NEW)
AT_FROM = ms.DE_SPLIT


def save(zone, a, b):
    """Fetch and store one zone for UTC times a to b. Returns (periods, converted)."""
    if zone == "AT":
        a = max(a, AT_FROM)
        if a >= b:
            return 0, 0
    if zone == "PL":
        import de_pln
        return de_pln.save(a, b)
    pts = ms.fetch_prices(zone, a, b)
    ms.store_prices(zone, pts)
    return len(pts), 0


def has_day(zone, day):
    start = ms.paris_midnight(day).astimezone(UTC)
    end = ms.paris_midnight(day + timedelta(days=1)).astimezone(UTC)
    rows = ms.read_rows(ms.month_path(ms.PRICES_DIR / zone, start))
    lo = start.strftime("%Y-%m-%dT%H:%MZ")
    hi = end.strftime("%Y-%m-%dT%H:%MZ")
    minutes = sum(int(r.get("min") or 60) for r in rows if lo <= r.get("start_utc") < hi)
    return minutes >= (end - start).total_seconds() / 60 - 1


def due(state, minutes):
    last = state.get("de_prices_utc")
    if not last:
        return True
    return datetime.now(UTC) - ms.parse_ts(last) >= timedelta(minutes=minutes)


def update(state, errors):
    now = datetime.now(UTC)
    local = now.astimezone(PARIS)
    today = local.date()
    missing = not all(has_day(z, today + timedelta(days=1)) for z in ZONES)
    window = 12 <= local.hour < 15 or (local.hour >= 15 and missing)
    if not (due(state, 55) or (window and missing)):
        print("Partner prices: not due")
        return
    a = ms.paris_midnight(today - timedelta(days=1)).astimezone(UTC)
    b = ms.paris_midnight(today + timedelta(days=3)).astimezone(UTC)
    done = 0
    for zone in ZONES:
        try:
            done += save(zone, a, b)[0]
        except Exception as error:  # noqa: BLE001
            traceback.print_exc()
            errors.append("prices " + zone + ": " + str(error)[0:200])
    print("Partner prices: " + str(done) + " periods added or changed")
    state["de_prices_utc"] = now.strftime("%Y-%m-%dT%H:%MZ")


def windows(first_year, end):
    out = []
    y = first_year
    while True:
        a = datetime(y, 1, 1, tzinfo=PARIS).astimezone(UTC)
        if a >= end:
            return out
        out.append((a, min(datetime(y + 1, 1, 1, tzinfo=PARIS).astimezone(UTC), end)))
        y += 1


def quarter_chunks(a, b):
    out = []
    start = a.astimezone(PARIS)
    while start.astimezone(UTC) < b:
        m = start.month + 2
        nxt = datetime(start.year + m // 12, m % 12 + 1, 1, tzinfo=PARIS)
        out.append((start.astimezone(UTC), min(nxt.astimezone(UTC), b)))
        start = nxt
    return out


def backfill(first_year, zones):
    end = ms.paris_midnight(datetime.now(PARIS).date() + timedelta(days=2)).astimezone(UTC)
    failures = []
    report = []
    for zone in zones:
        for a, b in windows(first_year, end):
            year = a.astimezone(PARIS).strftime("%Y")
            n = 0
            conv = 0
            pieces = []
            try:
                n, conv = save(zone, a, b)
            except Exception as error:  # noqa: BLE001
                print("  " + zone + " " + year + ": whole year failed (" + str(error)[0:120] + "); trying quarters")
                pieces = quarter_chunks(a, b)
            for x, y in pieces:
                try:
                    got = save(zone, x, y)
                    n += got[0]
                    conv += got[1]
                except Exception as error:  # noqa: BLE001
                    failures.append(zone + " " + x.astimezone(PARIS).strftime("%Y-%m") + ": " + str(error)[0:160])
                time.sleep(2)
            line = "  prices " + zone + " " + year + ": " + str(n) + " periods"
            if conv:
                line += ", " + str(conv) + " converted from PLN"
            print(line, flush=True)
            report.append(line)
            time.sleep(1)
    print("== coverage by zone and year")
    for line in report:
        print(line)
    if failures:
        print(str(len(failures)) + " windows failed:")
        shown = failures[0:40]
        for f in shown:
            print("  - " + f)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--first-year", type=int, default=2015)
    parser.add_argument("--zones", default=",".join(ZONES))
    args = parser.parse_args()
    zones = [z.strip() for z in args.zones.split(",") if z.strip() in NEW]
    backfill(args.first_year, zones)


if Path(sys.argv[0]).name == "de_prices.py":
    main()
