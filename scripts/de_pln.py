"""Polish day-ahead prices with the currency checked (v6.1).

ENTSO-E publishes some Polish day-ahead prices in złoty: the Polish
currency probe (8 Dec 2026) found PLN from Mar 2017 to Nov 2019 and EUR
before and after. Every price series carries a currency code, so this
reads it for each series and converts złoty to euros at the ECB reference
rate for the delivery day (Berlin date), or the last published rate before
it on weekends and holidays. A złoty series with no rate within 7 days is
skipped, never stored as euros.
  save(a, b)   fetch Poland for UTC times a to b and store it in
               data/prices/PL/YYYY/YYYY-MM.csv (start_utc,eur,min), the same
               files and format as every other zone. Returns
               (periods stored, periods converted from złoty).
Every converted day is recorded in data/de/pln_converted.json (first and
last date, number of days) for the site's notes.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import csv
import io
import json
import time
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import timedelta, timezone
from operator import mul
from zoneinfo import ZoneInfo

import de_entsoe as e
import market_store as ms

UTC = timezone.utc
BERLIN = ZoneInfo("Europe/Berlin")
PL = "10YPL-AREA-----S"
ECB = "https://data-api.ecb.europa.eu/service/data/EXR/D.PLN.EUR.SP00.A?startPeriod=2015-01-01&format=csvdata"
RECORD = ms.DATA_DIR / "de" / "pln_converted.json"
COLS = ["start_utc", "eur", "min"]
RATES = {}


def rates():
    """{YYYY-MM-DD: PLN per EUR} from the ECB, read once per run."""
    if RATES:
        return RATES
    for attempt in range(1, 4):
        try:
            req = urllib.request.Request(ECB, headers={"User-Agent": "euro-power-intel"})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read().decode("utf-8", "replace")
            for row in csv.DictReader(io.StringIO(body)):
                d = row.get("TIME_PERIOD")
                v = row.get("OBS_VALUE")
                if d and v:
                    RATES[d] = float(v)
            if RATES:
                print("ECB PLN rates: " + str(len(RATES)) + " days", flush=True)
                return RATES
        except Exception as error:  # noqa: BLE001
            print("ECB rates attempt " + str(attempt) + " failed: " + str(error)[0:160], flush=True)
        time.sleep(mul(10, attempt))
    raise RuntimeError("ECB PLN rates could not be read")


def rate_on(day):
    table = rates()
    for k in range(0, 8):
        v = table.get((day - timedelta(days=k)).isoformat())
        if v:
            return v
    return None


def currency(ts):
    for c in ts.iter():
        if "currency" in e.tag(c).lower() and c.text:
            return c.text.strip().upper()
    return ""


def parse(xml):
    """({UTC start: (price, minutes, currency)}) from every TimeSeries."""
    out = {}
    if not xml:
        return out
    root = ET.fromstring(xml)
    for ts in (x for x in root.iter() if e.tag(x) == "TimeSeries"):
        cur = currency(ts) or "EUR"
        wrapper = ET.Element("Doc")
        wrapper.append(ts)
        for t, pair in e.points(ET.tostring(wrapper, encoding="unicode")).items():
            out[t] = (pair[0], pair[1], cur)
    return out


def remember(days):
    if not days:
        return
    rec = {}
    if RECORD.exists():
        rec = json.loads(RECORD.read_text(encoding="utf-8"))
    seen = set(rec.get("dates") or [])
    seen.update(days)
    dates = sorted(seen)
    rec = {"first": dates[0], "last": dates[-1], "days": len(dates), "dates": dates,
           "note": "Polish prices published by ENTSO-E in zloty, converted at the ECB reference rate for the delivery day"}
    RECORD.parent.mkdir(parents=True, exist_ok=True)
    RECORD.write_text(json.dumps(rec, indent=1) + "\n", encoding="utf-8")


def save(a, b):
    xml, note = e.fetch({"documentType": "A44", "in_Domain": PL, "out_Domain": PL,
                         "contract_MarketAgreement.type": "A01", "periodStart": e.stamp(a), "periodEnd": e.stamp(b)})
    pts = parse(xml)
    by_file = defaultdict(dict)
    converted = 0
    skipped = 0
    days = set()
    for t, trio in pts.items():
        price, minutes, cur = trio
        day = t.astimezone(BERLIN).date()
        if cur == "PLN":
            rate = rate_on(day)
            if not rate:
                skipped += 1
                continue
            price = price / rate
            converted += 1
            days.add(day.isoformat())
        elif cur != "EUR":
            skipped += 1
            continue
        key = t.astimezone(UTC).strftime("%Y-%m-%dT%H:%MZ")
        bucket = by_file[ms.month_path(ms.PRICES_DIR / "PL", t)]
        bucket[key] = {"start_utc": key, "eur": format(price, ".2f"), "min": str(minutes)}
    for path, new in by_file.items():
        rows = {r.get("start_utc"): r for r in ms.read_rows(path)}
        rows.update(new)
        path.parent.mkdir(parents=True, exist_ok=True)
        ms.write_rows(path, COLS, [rows.get(k) for k in sorted(rows)])
    remember(days)
    if skipped:
        print("  PL: " + str(skipped) + " periods skipped (no ECB rate or unknown currency)", flush=True)
    return sum(len(v) for v in by_file.values()), converted
