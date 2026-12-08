"""Germany's cross-border physical flows (ENTSO-E A11), v6.1.

Stores, by Berlin month, hourly mean MW (15-minute values averaged):
  data/de/flows/YYYY/YYYY-MM.csv  start_utc, then for each border Z:
                                  z_exp (Germany to Z) and z_imp (Z to Germany)
and data/de/daily/flows.csv, one row per Berlin day: date, exp, imp, net
(all borders with data that day), then z_net, z_exp, z_imp for each border.
Net = exports minus imports: positive means power left Germany. A border
counts on a day with at least 20 hours of both directions.
German side of each request (from the Germany probes):
  from 1 Oct 2018  DE-LU for every border
  before           Germany control area (FR, NL, AT, CZ, PL; BE and NO2
                   had no interconnector yet); DE-AT-LU for DK1, DK2 and
                   SE4 (Austria borders none of them); Amprion plus
                   TransnetBW for CH (DE-AT-LU there includes Austria's flow)
  update(state, errors)   two days back to now, at most every 30 minutes
  python scripts/de_flows.py --first-year 2015 [--borders FR,CH] [--summary-only]
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import argparse
import sys
import time
import traceback
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

import de_entsoe as e
import de_store

UTC = timezone.utc
BERLIN = de_store.BERLIN
BORDERS = ["FR", "NL", "BE", "AT", "CH", "CZ", "PL", "DK1", "DK2", "SE4", "NO2"]
FLOW_COLS = [z.lower() + s for z in BORDERS for s in ("_exp", "_imp")]
COLS = ["start_utc"] + FLOW_COLS
FLOW_DIR = de_store.DE_DIR / "flows"
DAILY = de_store.DAILY_DIR / "flows.csv"
MIN_HOURS = 20


def sides(z, a):
    if a >= e.SPLIT:
        return [e.DE_LU]
    if z == "CH":
        return [e.AMPRION, e.TRANSNETBW]
    if z in ("DK1", "DK2", "SE4"):
        return [e.DE_AT_LU]
    return [e.DE_CTA]


def hourly(pts):
    acc = defaultdict(list)
    for t, pair in pts.items():
        acc[t.replace(minute=0)].append(pair[0])
    return {h: sum(v) / len(v) for h, v in acc.items()}


def one_way(inn, out, a, b):
    xml, note = e.fetch({"documentType": "A11", "in_Domain": inn, "out_Domain": out,
                         "periodStart": e.stamp(a), "periodEnd": e.stamp(b)})
    time.sleep(0.5)
    return hourly(e.points(xml))


def add_up(parts):
    """Hour by hour sum of the parts, only where every part has a value."""
    if not parts:
        return {}
    first = parts[0]
    rest = parts[1:]
    return {h: v + sum(p.get(h) for p in rest) for h, v in first.items() if all(h in p for p in rest)}


def border(z, a, b):
    """{hour: {z_exp, z_imp}} for one border and window (no window crosses SPLIT)."""
    other = e.ZONES.get(z)
    codes = sides(z, a)
    exp = add_up([one_way(other, de, a, b) for de in codes])
    imp = add_up([one_way(de, other, a, b) for de in codes])
    p = z.lower()
    recs = defaultdict(dict)
    for h, v in exp.items():
        rec = recs[h]
        rec[p + "_exp"] = str(round(v))
    for h, v in imp.items():
        rec = recs[h]
        rec[p + "_imp"] = str(round(v))
    return recs


def upsert(recs):
    by_file = defaultdict(dict)
    for t, values in recs.items():
        bucket = by_file[de_store.month_file(FLOW_DIR, t)]
        bucket[de_store.fmt_t(t)] = values
    for path, new in by_file.items():
        rows = {r.get("start_utc"): r for r in de_store.read_rows(path)}
        for key, values in new.items():
            row = rows.setdefault(key, {"start_utc": key})
            row.update(values)
        de_store.write_rows(path, COLS, [rows.get(k) for k in sorted(rows)])
    return len(recs)


def summarise():
    acc = defaultdict(lambda: defaultdict(list))
    if FLOW_DIR.exists():
        for ydir in sorted(FLOW_DIR.iterdir()):
            if not ydir.is_dir():
                continue
            for path in sorted(p for p in ydir.iterdir() if p.suffix == ".csv"):
                for row in de_store.read_rows(path):
                    d = de_store.parse_t(row.get("start_utc")).astimezone(BERLIN).date()
                    day = acc[d]
                    for c in FLOW_COLS:
                        v = row.get(c)
                        if v not in (None, ""):
                            day[c].append(float(v))
    cols = ["date", "exp", "imp", "net"] + [z.lower() + s for z in BORDERS for s in ("_net", "_exp", "_imp")]
    out = []
    for d in sorted(acc):
        a = acc.get(d)
        row = {"date": d.isoformat()}
        te = 0.0
        ti = 0.0
        n = 0
        for z in BORDERS:
            p = z.lower()
            x = a.get(p + "_exp", [])
            m = a.get(p + "_imp", [])
            if len(x) < MIN_HOURS or len(m) < MIN_HOURS:
                continue
            ex = sum(x) / len(x)
            im = sum(m) / len(m)
            row.update({p + "_exp": str(round(ex)), p + "_imp": str(round(im)), p + "_net": str(round(ex - im))})
            te += ex
            ti += im
            n += 1
        if n:
            row.update(exp=str(round(te)), imp=str(round(ti)), net=str(round(te - ti)))
            out.append(row)
    de_store.write_rows(DAILY, cols, out)
    print("Germany flows: " + str(len(out)) + " days summarised")


def update(state, errors):
    last = state.get("de_flows_utc")
    now = datetime.now(UTC)
    if last and now - de_store.parse_t(last) < timedelta(minutes=30):
        print("Germany flows: not due")
        return
    today = now.astimezone(BERLIN).date()
    a = datetime(today.year, today.month, today.day, tzinfo=BERLIN).astimezone(UTC) - timedelta(days=2)
    b = (now + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
    recs = defaultdict(dict)
    for z in BORDERS:
        try:
            for h, v in border(z, a, b).items():
                recs[h].update(v)
        except Exception as error:  # noqa: BLE001
            traceback.print_exc()
            errors.append("flows " + z + ": " + str(error)[0:200])
    print("Germany flows: " + str(upsert(recs)) + " hours updated")
    summarise()
    state["de_flows_utc"] = de_store.fmt_t(now)


def windows(first_year, end):
    out = []
    y = first_year
    while True:
        a = datetime(y, 1, 1, tzinfo=BERLIN).astimezone(UTC)
        if a >= end:
            return out
        b = min(datetime(y + 1, 1, 1, tzinfo=BERLIN).astimezone(UTC), end)
        if a < e.SPLIT < b:
            out.extend([(a, e.SPLIT), (e.SPLIT, b)])
        else:
            out.append((a, b))
        y += 1


def quarters(a, b):
    """Three-month pieces of a window (used when a whole window fails)."""
    out = []
    start = a
    while start < b:
        local = start.astimezone(BERLIN)
        m = local.month + 2
        nxt = datetime(local.year + m // 12, m % 12 + 1, 1, tzinfo=BERLIN).astimezone(UTC)
        stop = min(nxt, b)
        out.append((start, stop))
        start = stop
    return out


def backfill(first_year, borders):
    end = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    report = []
    failures = []
    for z in borders:
        years = defaultdict(int)
        for a, b in windows(first_year, end):
            pieces = [(a, b)]
            try:
                recs = border(z, a, b)
                pieces = []
            except Exception as error:  # noqa: BLE001
                print("  " + z + " " + de_store.fmt_t(a) + ": window failed (" + str(error)[0:120] + "); trying quarters")
                recs = {}
                pieces = quarters(a, b)
            for x, y in pieces:
                try:
                    recs.update(border(z, x, y))
                except Exception as error:  # noqa: BLE001
                    failures.append(z + " " + de_store.fmt_t(x) + ": " + str(error)[0:160])
            upsert(recs)
            p = z.lower()
            for h, v in recs.items():
                if p + "_exp" in v and p + "_imp" in v:
                    years[h.astimezone(BERLIN).year] += 1
        line = "  flows DE-" + z + ": " + ", ".join(str(y) + " " + str(n) + " h" for y, n in sorted(years.items()))
        print(line, flush=True)
        report.append(line if years else "  flows DE-" + z + ": no data")
    summarise()
    print("== coverage by border and year (hours with both directions)")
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
    parser.add_argument("--borders", default=",".join(BORDERS))
    parser.add_argument("--summary-only", action="store_true")
    args = parser.parse_args()
    if args.summary_only:
        summarise()
        return
    wanted = [z.strip().upper() for z in args.borders.split(",") if z.strip().upper() in BORDERS]
    backfill(args.first_year, wanted)


if Path(sys.argv[0]).name == "de_flows.py":
    main()
