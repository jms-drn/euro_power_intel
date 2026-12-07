"""Germany hourly market file and daily capture prices (v6), for the Prices
tabs Mix & Price, Negative Prices, Capture Prices and Residual Demand.

Pairs the German day-ahead price (data/prices/DE, 15-minute from Oct 2025,
averaged to the hour) with SMARD's hourly demand and generation
(data/de/demand and data/de/mix). Writes, by Berlin year:
  data/de/hourly/YYYY.csv  start_utc, de (hourly average price, EUR/MWh),
                           de_neg, de_zero (hours with prices below zero or
                           at zero, counted every 15 minutes from Oct 2025),
                           load, residual and every SMARD fuel (MW)
and one row per Berlin day in data/de/daily/capture.csv:
  date, base (average price), hours, res_mean, res_min, res_max (MW), then
  for each technology T: cap_T (output-weighted price, EUR/MWh) and gen_T
  (average output, MW). T: solar, wind (onshore plus offshore),
  wind_onshore, wind_offshore, lignite, hard_coal, gas, biomass.
A day needs 20 hours with a price.
  build(years)                    rebuild those years (de_update.py does the
                                  current year, and every year when files are
                                  missing)
  python scripts/de_hourly.py     rebuild every year from 2015
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import sys
from collections import defaultdict
from datetime import date, datetime, timezone
from operator import mul
from pathlib import Path

import market_store as ms
import de_store
from de_smard import MIX

UTC = timezone.utc
BERLIN = de_store.BERLIN
HOURLY_DIR = de_store.DE_DIR / "hourly"
CAPTURE = de_store.DAILY_DIR / "capture.csv"
FIRST_YEAR = 2015
FUELS = list(MIX.values())
TECHS = {"solar": ("solar",), "wind": ("wind_onshore", "wind_offshore"), "wind_onshore": ("wind_onshore",),
         "wind_offshore": ("wind_offshore",), "lignite": ("lignite",), "hard_coal": ("hard_coal",),
         "gas": ("gas",), "biomass": ("biomass",)}
HOUR_COLS = ["start_utc", "de", "de_neg", "de_zero", "load", "residual"] + FUELS
DAY_COLS = ["date", "base", "hours", "res_mean", "res_min", "res_max"]
for _t in TECHS:
    DAY_COLS.extend(["cap_" + _t, "gen_" + _t])


def num(v):
    return None if v in (None, "") else float(v)


def r2(x):
    return "" if x is None else format(x, ".2f")


def r0(x):
    return "" if x is None else str(round(x))


def year_files(base, year):
    """Monthly files that can hold hours of a Berlin year (with a month either side)."""
    out = []
    for y in (year - 1, year, year + 1):
        ydir = base / str(y)
        if ydir.is_dir():
            out.extend(p for p in sorted(ydir.iterdir()) if p.suffix == ".csv")
    return out


def in_year(t, year):
    return t.astimezone(BERLIN).year == year


def prices(year):
    """{UTC hour: [average price, hours below zero, hours at zero]}."""
    acc = defaultdict(lambda: [0.0, 0, 0.0, 0.0])
    for path in year_files(ms.PRICES_DIR / "DE", year):
        for row in ms.read_rows(path):
            eur = num(row.get("eur"))
            if eur is None:
                continue
            t = ms.parse_ts(row.get("start_utc"))
            if not in_year(t, year):
                continue
            h = int(row.get("min") or 60) / 60
            a = acc[t.replace(minute=0)]
            a[0] += eur
            a[1] += 1
            if eur < 0:
                a[2] += h
            elif eur == 0:
                a[3] += h
    out = {}
    for t, a in acc.items():
        out[t] = (a[0] / a[1], a[2], a[3])
    return out


def smard(year):
    """{UTC hour: {column: MW}} from the stored SMARD demand and mix files."""
    out = defaultdict(dict)
    for dataset, cols in (("demand", ("load", "residual")), ("mix", FUELS)):
        for path in year_files(de_store.DIRS.get(dataset), year):
            for row in de_store.read_rows(path):
                t = de_store.parse_t(row.get("start_utc"))
                if not in_year(t, year):
                    continue
                rec = out[t]
                for c in cols:
                    v = num(row.get(c))
                    if v is not None:
                        rec[c] = v
    return out


def build_year(year):
    price = prices(year)
    gen = smard(year)
    hours = sorted(set(price) | set(gen))
    rows = []
    days = defaultdict(list)
    for t in hours:
        p = price.get(t)
        g = gen.get(t, {})
        row = {"start_utc": de_store.fmt_t(t), "de": r2(p[0]) if p else "",
               "de_neg": r2(p[1]) if p else "", "de_zero": r2(p[2]) if p else ""}
        for c in ["load", "residual"] + FUELS:
            row[c] = r0(g.get(c))
        rows.append(row)
        days[t.astimezone(BERLIN).date()].append((p[0] if p else None, g))
    if rows:
        de_store.write_rows(HOURLY_DIR / (str(year) + ".csv"), HOUR_COLS, rows)
    return {d: day_row(d, items) for d, items in days.items()}


def day_row(d, items):
    priced = [(p, g) for p, g in items if p is not None]
    row = {"date": d.isoformat(), "hours": str(len(priced))}
    res = [g.get("residual") for p, g in items if g.get("residual") is not None]
    if len(res) >= 20:
        row.update(res_mean=r0(sum(res) / len(res)), res_min=r0(min(res)), res_max=r0(max(res)))
    if len(priced) < 20:
        return row
    row["base"] = r2(sum(p for p, g in priced) / len(priced))
    for tech, cols in TECHS.items():
        w = 0.0
        s = 0.0
        n = 0
        for p, g in priced:
            vals = [g.get(c) for c in cols]
            if any(v is None for v in vals):
                continue
            out = sum(vals)
            n += 1
            if out > 0:
                w += out
                s += mul(p, out)
        if n >= 20:
            row["gen_" + tech] = r0(w / n)
            row["cap_" + tech] = r2(s / w) if w else ""
    return row


def build(years):
    kept = {}
    for r in de_store.read_rows(CAPTURE):
        kept[r.get("date")] = r
    years = sorted(set(years))
    for y in years:
        kept = {k: v for k, v in kept.items() if not k.startswith(str(y) + "-")}
        for d, row in build_year(y).items():
            kept[d.isoformat()] = row
        print("Germany hourly file " + str(y) + " rebuilt")
    de_store.write_rows(CAPTURE, DAY_COLS, [kept.get(k) for k in sorted(kept)])
    return len(kept)


def missing_years():
    now = datetime.now(BERLIN).year
    return [y for y in range(FIRST_YEAR, now + 1) if not (HOURLY_DIR / (str(y) + ".csv")).exists()]


def update():
    """Current Berlin year (and last year in the first days of January), plus
    any year whose file is missing."""
    today = datetime.now(BERLIN).date()
    years = set(missing_years())
    years.add(today.year)
    if today <= date(today.year, 1, 7):
        years.add(today.year - 1)
    n = build(years)
    print("Germany capture days: " + str(n))


if Path(sys.argv[0]).name == "de_hourly.py":
    n = build(range(FIRST_YEAR, datetime.now(BERLIN).year + 1))
    print("Germany capture days: " + str(n))
