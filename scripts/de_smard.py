"""SMARD (Bundesnetzagentur) client for the Germany section.

SMARD serves each series as weekly JSON chunks (checked by the Germany
probe, 27 Nov 2026):
  chart_data/FILTER/REGION/index_hour.json   start times of every weekly chunk
  chart_data/FILTER/REGION/FILTER_REGION_hour_TS.json   pairs of time, value
Times are milliseconds since 1970 (UTC). Values are MWh per hour, which is
the same number as the mean MW over that hour. The newest chunk ends in
empty values, which are skipped. No key is needed.
Licence: CC BY 4.0, credit "Bundesnetzagentur | SMARD.de". SMARD's own
wholesale prices are not used (their licence is under review); prices come
from ENTSO-E.
Hourly data is used throughout: it was checked against ENTSO-E (load,
wind, lignite and gas within 1.1%) and runs from 29 Dec 2014.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import json
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from operator import mul

BASE = "https://www.smard.de/app/chart_data"
RES = "hour"
UTC = timezone.utc

# (filter, region): stored column. Filter numbers confirmed by the probe.
DEMAND = {
    ("410", "DE"): "load",
    ("4359", "DE"): "residual",
    ("410", "50Hertz"): "load_50hertz",
    ("410", "Amprion"): "load_amprion",
    ("410", "TenneT"): "load_tennet",
    ("410", "TransnetBW"): "load_transnetbw",
}
MIX = {
    ("1223", "DE"): "lignite",
    ("4069", "DE"): "hard_coal",
    ("4071", "DE"): "gas",
    ("1224", "DE"): "nuclear",
    ("4067", "DE"): "wind_onshore",
    ("1225", "DE"): "wind_offshore",
    ("4068", "DE"): "solar",
    ("4066", "DE"): "biomass",
    ("1226", "DE"): "hydro",
    ("4070", "DE"): "pump_gen",
    ("4387", "DE"): "pump_load",
    ("1227", "DE"): "other_conventional",
    ("1228", "DE"): "other_renewable",
}
DATASETS = {"demand": DEMAND, "mix": MIX}


def get(path, attempts=4):
    """JSON from SMARD, or None if the file does not exist."""
    url = BASE + "/" + path
    last = ""
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "euro-power-intel"})
            with urllib.request.urlopen(req, timeout=60) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            last = "HTTP " + str(error.code)
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            last = str(error)
        time.sleep(mul(5, attempt))
    raise RuntimeError("SMARD " + path + ": " + last)


def index(filt, region):
    """Sorted start times (ms) of every weekly chunk of a series."""
    data = get(filt + "/" + region + "/index_" + RES + ".json") or {}
    return sorted(data.get("timestamps") or [])


def chunk(filt, region, ts):
    """One week of a series: {UTC datetime: MW}."""
    name = filt + "_" + region + "_" + RES + "_" + str(ts) + ".json"
    data = get(filt + "/" + region + "/" + name) or {}
    out = {}
    pairs = data.get("series") or list()
    for pair in pairs:
        if len(pair) != 2:
            continue
        ms, value = pair
        if value is None:
            continue
        out[datetime.fromtimestamp(ms / 1000, UTC)] = float(value)
    return out


def now_ms():
    return int(mul(datetime.now(UTC).timestamp(), 1000))
