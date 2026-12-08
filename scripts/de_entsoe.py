"""Small ENTSO-E Transparency Platform client for the Germany scripts (v6.1).

fetch(params)  one request; returns (xml, note). xml is None when ENTSO-E
               has no data (the note says why). Retries network errors.
points(xml)    {UTC start: (value, minutes)} from every TimeSeries in a
               reply; curve type A03 (values repeated until the next point)
               is filled in.
Zone codes confirmed by the Germany probes (27 Nov and 7 Dec 2026).
Needs the secret ENTSOE_API_KEY.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from operator import mul

API = "https://web-api.tp.entsoe.eu/api"
UTC = timezone.utc
DE_LU = "10Y1001A1001A82H"
DE_AT_LU = "10Y1001A1001A63L"
DE_CTA = "10Y1001A1001A83F"
AMPRION = "10YDE-RWENET---I"
TRANSNETBW = "10YDE-ENBW-----N"
# 1 Oct 2018 00:00 Berlin: Germany-Luxembourg leaves the zone shared with Austria.
SPLIT = datetime(2018, 9, 30, 22, tzinfo=UTC)
ZONES = {"FR": "10YFR-RTE------C", "NL": "10YNL----------L", "BE": "10YBE----------2",
         "AT": "10YAT-APG------L", "CH": "10YCH-SWISSGRIDZ", "CZ": "10YCZ-CEPS-----N",
         "PL": "10YPL-AREA-----S", "DK1": "10YDK-1--------W", "DK2": "10YDK-2--------M",
         "SE4": "10Y1001A1001A47J", "NO2": "10YNO-2--------T"}
RES = {"PT15M": 15, "PT30M": 30, "PT60M": 60}


def token():
    return os.environ.get("ENTSOE_API_KEY") or os.environ.get("ENTSOE_TOKEN") or ""


def stamp(t):
    return t.astimezone(UTC).strftime("%Y%m%d%H%M")


def tag(el):
    return el.tag.split("}").pop()


def text(el, name):
    for c in el.iter():
        if tag(c) == name and c.text:
            return c.text.strip()
    return ""


def reason(body):
    try:
        found = text(ET.fromstring(body), "text")
        if found:
            return found[0:160]
    except ET.ParseError:
        pass
    return body.strip()[0:160]


def fetch(params):
    q = dict(params)
    q["securityToken"] = token()
    url = API + "?" + urllib.parse.urlencode(q)
    last = ""
    for attempt in range(1, 5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "euro-power-intel"})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read().decode("utf-8", "replace")
            if "Acknowledgement_MarketDocument" in body:
                return None, reason(body)
            return body, ""
        except urllib.error.HTTPError as error:
            body = error.read().decode("utf-8", "replace")
            if error.code == 400 or "No matching data" in body:
                return None, reason(body)
            last = "HTTP " + str(error.code) + " " + reason(body)
            if error.code == 429:
                time.sleep(60)
        except (urllib.error.URLError, TimeoutError) as error:
            last = str(error)
        time.sleep(mul(10, attempt))
    raise RuntimeError("ENTSO-E: " + last)


def when(s):
    return datetime.strptime(s, "%Y-%m-%dT%H:%MZ").replace(tzinfo=UTC)


def points(xml):
    out = {}
    if not xml:
        return out
    root = ET.fromstring(xml)
    for ts in (e for e in root.iter() if tag(e) == "TimeSeries"):
        curve = text(ts, "curveType") or "A01"
        for period in (e for e in ts.iter() if tag(e) == "Period"):
            res = RES.get(text(period, "resolution"))
            start = text(period, "start")
            end = text(period, "end")
            if not res or not start:
                continue
            a = when(start)
            vals = {}
            for p in (e for e in period.iter() if tag(e) == "Point"):
                pos = text(p, "position")
                v = text(p, "quantity") or text(p, "price.amount")
                if pos and v:
                    vals[int(pos)] = float(v)
            if not vals:
                continue
            slots = int((when(end) - a).total_seconds() / 60 / res) if end else max(vals)
            last = None
            for i in range(1, slots + 1):
                if i in vals:
                    last = vals.get(i)
                elif curve != "A03":
                    continue
                if last is None:
                    continue
                out[a + timedelta(minutes=mul(res, i - 1))] = (last, res)
    return out
