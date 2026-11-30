"""Notable events for Germany, shown in the site's bell on the Germany pages.

Writes data/de/alerts.json in the same form as Spain's: a list of
{id, date, level, title, detail, link}. Levels as Spain: "record",
"since" (highest or lowest for at least 7 days for prices, 30 days for
demand and generation) or "event". Links start with "de/".
Spread entries also carry fields the bell uses to apply each reader's own
thresholds:
  partner  FR, NL, AT, CZ, PL, DK1 or CH
  rule     "dod"    day-on-day change in the base spread
           "drift"  7-day average spread minus 30-day average spread
  move     size of the change or gap, EUR/MWh (signed)
  prev     drift only: the gap the day before (the bell shows a drift
           alert only on the day it crosses the reader's threshold)
Spread entries are written from FLOOR (5 EUR/MWh) up; the bell's defaults
are 20 (day on day) and 15 (drift). Spread = DE minus partner.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import json
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import market_store as ms
from de_store import DAILY_DIR, DE_DIR, read_rows

UTC = timezone.utc
BERLIN = ZoneInfo("Europe/Berlin")
OUT = DE_DIR / "alerts.json"
SPREADS = DE_DIR / "spreads" / "daily.csv"
PARTNERS = ("FR", "NL", "AT", "CZ", "PL", "DK1", "CH")
FLOOR = 5.0
MINUS = "\u2212"


def num(v):
    return None if v in (None, "") else float(v)


def nice(d):
    return d.strftime("%d %b %Y").lstrip("0")


def signed(x):
    return ("+" if x >= 0 else MINUS) + format(abs(x), ".2f")


def rows_of(path):
    return read_rows(path) if path.exists() else []


def series(rows, get):
    out = []
    for r in rows:
        try:
            v = get(r)
        except (TypeError, ValueError):
            v = None
        if v is not None:
            out.append((date.fromisoformat(r.get("date")), v))
    return out


def extreme(points, i, higher, min_days):
    """(level, detail) when point i is the highest or lowest for at least
    min_days, else None. Same rule as Spain."""
    d, v = points[i]
    for j in range(i - 1, -1, -1):
        dj, w = points[j]
        if (w >= v) if higher else (w <= v):
            if (d - dj).days < min_days:
                return None
            return "since", ("highest" if higher else "lowest") + " since " + nice(dj)
    start = points[0] if points else None
    begin = start[0] if start else None
    if begin and (d - begin).days >= 365:
        return "record", ("highest" if higher else "lowest") + " since records began on " + nice(begin)
    return None


def spread_alerts(rows, first, today, alerts):
    for zone in PARTNERS:
        p = zone.lower()
        prev = None
        prev_gap = None
        for r in rows:
            d = date.fromisoformat(r.get("date"))
            s = num(r.get(p + "_spread"))
            r7 = num(r.get(p + "_r7"))
            r30 = num(r.get(p + "_r30"))
            gap = r7 - r30 if r7 is not None and r30 is not None else None
            when = " tomorrow" if d > today else ""
            if d >= first and s is not None and prev is not None and abs(s - prev) >= FLOOR:
                move = s - prev
                alerts.append({
                    "id": "de-sp-dod-" + p + "-" + d.isoformat(), "date": d.isoformat(), "level": "event",
                    "title": "DE" + MINUS + zone + " base spread " + ("widened" if abs(s) > abs(prev) else "narrowed")
                             + " " + format(abs(move), ".2f") + " €/MWh" + when,
                    "detail": nice(d) + ": spread " + signed(s) + " €/MWh (DE " + r.get("de_base") + ", " + zone + " "
                              + r.get(p + "_base") + "), from " + signed(prev) + " the day before.",
                    "link": "de/prices/drift", "partner": zone, "rule": "dod", "move": round(move, 2),
                })
            if d >= first and gap is not None and abs(gap) >= FLOOR:
                alerts.append({
                    "id": "de-sp-drift-" + p + "-" + d.isoformat(), "date": d.isoformat(), "level": "event",
                    "title": "DE" + MINUS + zone + " spread drifting: 7-day average " + format(abs(gap), ".2f") + " €/MWh "
                             + ("above" if gap > 0 else "below") + " its 30-day average",
                    "detail": nice(d) + ": 7-day average " + signed(r7) + " €/MWh, 30-day " + signed(r30) + " €/MWh (DE minus " + zone + ").",
                    "link": "de/prices/drift", "partner": zone, "rule": "drift", "move": round(gap, 2),
                    "prev": round(prev_gap, 2) if prev_gap is not None else None,
                })
            if s is not None:
                prev = s
            prev_gap = gap


def negative_alerts(first, today, alerts):
    """Hours with a negative German hourly price (15-minute prices averaged
    to the hour), from the stored DE price files for the days checked."""
    hours = defaultdict(dict)
    months = set()
    d = first
    while d <= today + timedelta(days=1):
        months.add(ms.month_path(ms.PRICES_DIR / "DE", ms.paris_midnight(d)))
        d += timedelta(days=1)
    sums = defaultdict(list)
    for path in months:
        for row in ms.read_rows(path):
            eur = (row.get("eur") or "").strip()
            if eur:
                t = ms.parse_ts(row.get("start_utc")).replace(minute=0)
                sums[t].append(float(eur))
    for t, vals in sums.items():
        bucket = hours[t.astimezone(BERLIN).date()]
        bucket[t] = sum(vals) / len(vals)
    for day in sorted(hours):
        if day < first:
            continue
        vals = list(hours.get(day).values())
        neg = [v for v in vals if v < 0]
        if not neg:
            continue
        when = "tomorrow" if day > today else "today" if day == today else nice(day)
        alerts.append({
            "id": "de-neg-" + day.isoformat(), "date": day.isoformat(), "level": "event",
            "title": "Negative German prices " + when,
            "detail": str(len(neg)) + " hours below zero, lowest " + format(min(neg), ".2f").replace("-", MINUS) + " €/MWh.",
            "link": "de/prices/negative",
        })


def build():
    today = datetime.now(BERLIN).date()
    first = today - timedelta(days=4)
    yesterday = today - timedelta(days=1)
    spreads = rows_of(SPREADS)
    demand = rows_of(DAILY_DIR / "demand.csv")
    mix = rows_of(DAILY_DIR / "mix.csv")
    alerts = []

    def scan(points, kind, label, unit, fmt, link, min_days, which=(True, False), last=None):
        for i, (d, v) in enumerate(points):
            if d < first or (last and d > last):
                continue
            for higher in which:
                hit = extreme(points, i, higher, min_days)
                if hit:
                    level, detail = hit
                    alerts.append({
                        "id": "de-" + kind + "-" + ("hi" if higher else "lo") + "-" + d.isoformat(),
                        "date": d.isoformat(), "level": level,
                        "title": label + " " + fmt(v) + " " + unit + (" tomorrow" if d > today else ""),
                        "detail": nice(d) + ": " + detail + ".", "link": link,
                    })

    gw = lambda v: format(v / 1000, ".1f")
    scan(series(spreads, lambda r: num(r.get("de_base"))), "base", "German baseload", "€/MWh",
         lambda v: format(v, ".2f"), "de/prices/explorer", 7)
    scan(series(demand, lambda r: num(r.get("peak")) if (num(r.get("hours")) or 0) >= 23 else None),
         "peak", "German demand peak", "GW", gw, "de/demand/explorer", 30, (True,), yesterday)

    def wind(r):
        a = num(r.get("wind_onshore"))
        b = num(r.get("wind_offshore"))
        return a + b if a is not None and b is not None else None
    scan(series(mix, wind), "wind", "German wind output averaged", "GW", gw, "de/generation/explorer", 30, (True, False), yesterday)
    scan(series(mix, lambda r: num(r.get("solar"))), "solar", "German solar output averaged", "GW", gw,
         "de/generation/explorer", 30, (True,), yesterday)
    spread_alerts(spreads, first, today, alerts)
    negative_alerts(first, today, alerts)
    alerts.sort(key=lambda a: a.get("date"), reverse=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"generated_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%MZ"), "alerts": alerts},
                              indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Germany alerts: " + str(len(alerts)))
    return len(alerts)


if Path(sys.argv[0]).name == "de_alerts.py":
    build()
