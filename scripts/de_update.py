"""Regular Germany update, run by .github/workflows/update-rte.yml after
France and Spain (every 15 minutes through the refresh service).
- SMARD hourly demand, TSO areas and generation mix: the newest weekly
  chunk every run, and the newest two once every 6 hours to pick up later
  corrections. Series with no new chunk for 60 days (nuclear) are skipped.
- Partner day-ahead prices (NL, AT, CZ, PL, DK1; ENTSO-E) through
  de_prices.py, at most every 55 minutes (more often around the auction).
- Cross-border physical flows on 11 borders (ENTSO-E) through de_flows.py,
  two days back to now, at most every 30 minutes.
Then Germany's daily summaries, spreads, hourly market file and capture
prices (de_hourly.py: this year, or every year when files are missing) and
bell alerts are rebuilt.
Never stops the workflow: errors are printed and the run carries on, so the
France and Spain data are always saved.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import os
import traceback
from datetime import datetime, timedelta, timezone
from operator import mul

import de_smard as smard
import de_store

UTC = timezone.utc
STALE_MS = mul(mul(60, 86400), 1000)


def due(state, key, minutes):
    last = state.get(key)
    if not last:
        return True
    return datetime.now(UTC) - de_store.parse_t(last) >= timedelta(minutes=minutes)


def smard_part(state, errors):
    now = datetime.now(UTC)
    deep = due(state, "smard_deep", 360)
    count = 2 if deep else 1
    failed = len(errors)
    for dataset in ("demand", "mix"):
        try:
            idx = de_store.load_indexes(dataset, errors)
            weeks = set()
            for key in list(idx):
                stamps = idx.get(key) or []
                if not stamps or smard.now_ms() - max(stamps) > STALE_MS:
                    idx.pop(key)
                    continue
                weeks.update(stamps[-count:])
            recs = de_store.fetch_weeks(dataset, sorted(weeks), idx, errors)
            print("Germany " + dataset + ": " + str(de_store.upsert(dataset, recs)) + " rows changed")
        except Exception as error:  # noqa: BLE001
            traceback.print_exc()
            errors.append(dataset + ": " + str(error))
    if deep and len(errors) == failed:
        state["smard_deep"] = de_store.fmt_t(now)


def prices_part(state, errors):
    if not os.environ.get("ENTSOE_API_KEY"):
        errors.append("partner prices and flows: ENTSOE_API_KEY is not set")
        return
    import de_prices
    de_prices.update(state, errors)


def flows_part(state, errors):
    if not os.environ.get("ENTSOE_API_KEY"):
        return
    import de_flows
    de_flows.update(state, errors)


def rebuild(name, errors):
    try:
        if name == "summaries":
            de_store.summarise()
        elif name == "spreads":
            import de_spreads
            de_spreads.build()
        elif name == "hourly":
            import de_hourly
            de_hourly.update()
        elif name == "alerts":
            import de_alerts
            de_alerts.build()
    except Exception as error:  # noqa: BLE001
        traceback.print_exc()
        errors.append(name + ": " + str(error))


def run():
    state = de_store.load_state()
    errors = []
    for name, part in (("SMARD", smard_part), ("prices", prices_part), ("flows", flows_part)):
        try:
            part(state, errors)
        except Exception as error:  # noqa: BLE001
            traceback.print_exc()
            errors.append(name + ": " + str(error))
    for name in ("summaries", "spreads", "hourly", "alerts"):
        rebuild(name, errors)
    de_store.save_state(state)
    if errors:
        print("Germany update finished with " + str(len(errors)) + " problem(s):")
        for e in errors:
            print("  - " + e)
    else:
        print("Germany update finished.")


try:
    run()
except Exception:  # noqa: BLE001
    traceback.print_exc()
    print("Germany update failed; the France and Spain data are still saved.")
