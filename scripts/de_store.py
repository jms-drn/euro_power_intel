"""Germany data store (v6). SMARD hourly demand and generation.

Raw storage (times in UTC, files split by Berlin month):
  data/de/demand/YYYY/YYYY-MM.csv  start_utc,min,load,residual,load_50hertz,
                                   load_amprion,load_tennet,load_transnetbw (MW)
  data/de/mix/YYYY/YYYY-MM.csv     start_utc,min, one column per fuel (MW)
Daily summaries for the website (one row per Berlin day):
  data/de/daily/demand.csv  date,mean,peak,minimum,energy_gwh,residual_mean,
                            mean_50hertz,mean_amprion,mean_tennet,mean_transnetbw,hours
  data/de/daily/mix.csv     date, mean MW of each fuel
Also data/de/coverage.json (first and last hour of every column) and
data/de/state.json (when each regular job last ran).
Load is Germany's control area (SMARD grid load); the four TSO areas add
up to it (checked by the probe). Residual load is SMARD's: load minus
wind and solar. Pumped-storage consumption is stored as a positive number.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import csv
import json
import os
from collections import defaultdict
from datetime import datetime, timezone
from operator import mul
from zoneinfo import ZoneInfo

import de_smard as smard
from store import DATA_DIR

UTC = timezone.utc
BERLIN = ZoneInfo("Europe/Berlin")
DE_DIR = DATA_DIR / "de"
DAILY_DIR = DE_DIR / "daily"
STATE_PATH = DE_DIR / "state.json"
COVERAGE_PATH = DE_DIR / "coverage.json"
DIRS = {"demand": DE_DIR / "demand", "mix": DE_DIR / "mix"}
TIME_FMT = "%Y-%m-%dT%H:%MZ"
MIN_HOURS = 20
TSO_COLS = ("load_50hertz", "load_amprion", "load_tennet", "load_transnetbw")


def columns(dataset):
    return list(smard.DATASETS.get(dataset).values())


def fmt_t(t):
    return t.astimezone(UTC).strftime(TIME_FMT)


def parse_t(text):
    return datetime.strptime(text.strip(), TIME_FMT).replace(tzinfo=UTC)


def month_file(base, t):
    local = t.astimezone(BERLIN)
    return base / local.strftime("%Y") / (local.strftime("%Y-%m") + ".csv")


def read_rows(path):
    """Rows of a CSV as dicts; copes with Windows line endings and quotes."""
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8-sig") as f:
        return [dict(r) for r in csv.DictReader(f)]


def write_rows(path, cols, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow(r)
    os.replace(tmp, path)


def upsert(dataset, recs):
    """Merge {UTC datetime: {col: text}} into the monthly files, column by
    column, so a series that failed this time keeps its stored values.
    Returns the number of rows added or changed."""
    base = DIRS.get(dataset)
    cols = ["start_utc", "min"] + columns(dataset)
    by_file = defaultdict(dict)
    for t, values in recs.items():
        bucket = by_file[month_file(base, t)]
        bucket[fmt_t(t)] = values
    changed = 0
    for path, new in by_file.items():
        rows = {r.get("start_utc"): r for r in read_rows(path)}
        for key, values in new.items():
            row = rows.setdefault(key, {"start_utc": key, "min": "60"})
            before = dict(row)
            for c, v in values.items():
                if v not in (None, ""):
                    row[c] = v
            if row != before:
                changed += 1
        write_rows(path, cols, [rows.get(k) for k in sorted(rows)])
    return changed


def fetch_weeks(dataset, weeks, indexes, errors):
    """Records for the given weekly chunk start times (ms). indexes maps
    (filter, region) to that series' chunk list; a missing week is skipped."""
    recs = {}
    for key, col in smard.DATASETS.get(dataset).items():
        filt, region = key
        have = indexes.get(key) or []
        for ts in weeks:
            if ts not in have:
                continue
            try:
                for t, v in smard.chunk(filt, region, ts).items():
                    recs.setdefault(t, {"min": "60"})[col] = str(round(v))
            except Exception as error:  # noqa: BLE001
                errors.append(dataset + " " + col + " week " + str(ts) + ": " + str(error)[0:160])
    return recs


def load_indexes(dataset, errors):
    out = {}
    for key, col in smard.DATASETS.get(dataset).items():
        filt, region = key
        try:
            out[key] = smard.index(filt, region)
        except Exception as error:  # noqa: BLE001
            errors.append(dataset + " " + col + " index: " + str(error)[0:160])
    return out


def monthly_files(base):
    if not base.exists():
        return []
    files = []
    for ydir in sorted(base.iterdir()):
        if ydir.is_dir() and ydir.name.isdigit():
            files.extend(p for p in sorted(ydir.iterdir()) if p.suffix == ".csv")
    return files


def daily_acc(dataset, extra=None):
    """Per Berlin day: sum of MW times hours, and hours, for every column."""
    acc = defaultdict(lambda: defaultdict(float))
    cols = columns(dataset)
    for path in monthly_files(DIRS.get(dataset)):
        for row in read_rows(path):
            t = parse_t(row.get("start_utc"))
            h = int(row.get("min") or 60) / 60
            a = acc[t.astimezone(BERLIN).date()]
            for c in cols:
                v = row.get(c)
                if v in (None, ""):
                    continue
                a[c] += mul(float(v), h)
                a[c + "_h"] += h
            if extra:
                extra(a, row)
    return acc


def mean_of(a, c):
    if a.get(c + "_h", 0) < MIN_HOURS:
        return None
    return round(a.get(c) / a.get(c + "_h"))


def summarise_demand():
    def extra(a, row):
        v = row.get("load")
        if v in (None, ""):
            return
        v = float(v)
        a["peak"] = max(a.get("peak", v), v)
        a["low"] = min(a.get("low", v), v)
    acc = daily_acc("demand", extra)
    rows = []
    for d in sorted(acc):
        a = acc.get(d)
        row = {"date": d.isoformat()}
        if mean_of(a, "load") is not None:
            row.update(mean=mean_of(a, "load"), peak=round(a.get("peak")), minimum=round(a.get("low")),
                       energy_gwh=round(a.get("load") / 1000, 1), hours=round(a.get("load_h"), 2))
        if mean_of(a, "residual") is not None:
            row["residual_mean"] = mean_of(a, "residual")
        for c in TSO_COLS:
            if mean_of(a, c) is not None:
                row["mean_" + c.replace("load_", "")] = mean_of(a, c)
        if len(row) > 1:
            rows.append(row)
    cols = ["date", "mean", "peak", "minimum", "energy_gwh", "residual_mean"]
    cols.extend("mean_" + c.replace("load_", "") for c in TSO_COLS)
    cols.append("hours")
    write_rows(DAILY_DIR / "demand.csv", cols, rows)
    return len(rows)


def summarise_mix():
    acc = daily_acc("mix")
    cols = columns("mix")
    rows = []
    for d in sorted(acc):
        a = acc.get(d)
        row = {"date": d.isoformat()}
        for c in cols:
            m = mean_of(a, c)
            if m is not None:
                row[c] = m
        if len(row) > 1:
            rows.append(row)
    write_rows(DAILY_DIR / "mix.csv", ["date"] + cols, rows)
    return len(rows)


def summarise():
    n = summarise_demand()
    m = summarise_mix()
    print("Germany daily summaries: demand " + str(n) + ", mix " + str(m) + " days")


def coverage():
    out = {}
    for dataset in DIRS:
        first = {}
        last = {}
        for path in monthly_files(DIRS.get(dataset)):
            for row in read_rows(path):
                for c in columns(dataset):
                    if row.get(c) not in (None, ""):
                        first.setdefault(c, row.get("start_utc"))
                        last[c] = row.get("start_utc")
        out[dataset] = {c: {"first": first.get(c, ""), "last": last.get(c, "")} for c in columns(dataset)}
    COVERAGE_PATH.parent.mkdir(parents=True, exist_ok=True)
    COVERAGE_PATH.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    return out


def load_state():
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {}


def save_state(state):
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(json.dumps(state, indent=1, sort_keys=True) + "\n", encoding="utf-8")
