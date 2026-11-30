"""One-off download of Germany's history, run by
.github/workflows/backfill-de.yml.
  demand  SMARD hourly grid load, residual load and the four TSO areas
  mix     SMARD hourly generation by fuel
SMARD history starts 29 Dec 2014. One request per series and week: about
12,000 requests, spaced out, so it takes one to two hours. Saves as it
goes, so a failed week loses only that week. Safe to re-run: stored rows
are merged. Type none as the dataset to rebuild the summaries only.
At the end it writes data/de/coverage.json and the daily summaries.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import argparse
import time
from datetime import datetime, timezone
from operator import mul

import de_store

UTC = timezone.utc


def backfill(dataset, first_ms, failures):
    idx = de_store.load_indexes(dataset, failures)
    weeks = sorted(set(ts for stamps in idx.values() for ts in stamps if ts >= first_ms))
    print("== " + dataset + ": " + str(len(weeks)) + " weeks")
    total = 0
    for n, ts in enumerate(weeks, start=1):
        errors = []
        recs = de_store.fetch_weeks(dataset, [ts], idx, errors)
        total += de_store.upsert(dataset, recs)
        failures.extend(errors)
        if n % 25 == 0 or n == len(weeks):
            label = datetime.fromtimestamp(ts / 1000, UTC).strftime("%Y-%m-%d")
            print("  " + dataset + " week of " + label + ": " + str(n) + " of " + str(len(weeks)) + " done")
        time.sleep(0.2)
    print(dataset + ": " + str(total) + " rows added or changed")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--datasets", default="demand,mix")
    parser.add_argument("--first-year", type=int, default=2015)
    args = parser.parse_args()
    wanted = [d.strip() for d in args.datasets.split(",") if d.strip() and d.strip() != "none"]
    first = datetime(args.first_year - 1, 12, 25, tzinfo=UTC)
    first_ms = int(mul(first.timestamp(), 1000))
    failures = []
    for name in wanted:
        if name not in de_store.DIRS:
            print("Unknown dataset: " + name)
            continue
        try:
            backfill(name, first_ms, failures)
        except Exception as error:  # noqa: BLE001
            failures.append(name + ": " + str(error))
    print("== coverage (first and last hour, UTC)")
    for dataset, cols in de_store.coverage().items():
        for col, span in cols.items():
            print("  " + dataset + "." + col + ": " + (span.get("first") or "no data") + " to " + span.get("last"))
    de_store.summarise()
    if failures:
        print(str(len(failures)) + " problems:")
        shown = failures[0:60]
        for f in shown:
            print("  - " + f)


main()
