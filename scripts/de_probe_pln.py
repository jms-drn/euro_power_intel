"""Read-only probe: which currency ENTSO-E uses for Polish day-ahead prices,
when it changes, and whether the ECB's PLN reference rates can be read.

1. The ECB data API: daily PLN per EUR rates since 2015.
2. Poland, the 15th of every month 2015-2020 and of every third month
   2021-2026: currency code of each price series, points and mean price,
   and the mean converted at that day's ECB rate.
3. Every other price zone the site uses, 15 June each year: currency code.
Reuses de_probe.py's request code. Writes probe/out/de_probe_pln_report.md
only. Never touches data/.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
import csv
import io
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from pathlib import Path

print("Polish currency probe starting", flush=True)

import de_probe as d  # noqa: E402

ECB = "https://data-api.ecb.europa.eu/service/data/EXR/D.PLN.EUR.SP00.A?startPeriod=2015-01-01&format=csvdata"
OUT = Path("probe") / "out"
REPORT = []
RATES = {}
OTHERS = ("DE", "FR", "NL", "AT", "CZ", "DK1", "CH")


def add(line):
    REPORT.append(line)
    print(line, flush=True)


def ecb():
    add("## 1. ECB PLN reference rates")
    add("")
    add("Address: " + ECB)
    try:
        req = urllib.request.Request(ECB, headers={"User-Agent": "euro-power-intel-probe"})
        with urllib.request.urlopen(req, timeout=120) as r:
            body = r.read().decode("utf-8", "replace")
    except Exception as error:  # noqa: BLE001
        add("Failed: " + str(error)[0:200])
        return
    rows = list(csv.DictReader(io.StringIO(body)))
    head = body.splitlines()[0:1]
    add("Header: " + (head.pop() if head else "none"))
    for r in rows:
        t = r.get("TIME_PERIOD")
        v = r.get("OBS_VALUE")
        if t and v:
            RATES[t] = float(v)
    days = sorted(RATES)
    if not days:
        add("No rates read. First lines: " + " / ".join(body.splitlines()[0:3]))
        return
    first = days[0]
    last = days[-1]
    add("Rates: " + str(len(days)) + " days, " + first + " (" + str(RATES.get(first)) + ") to "
        + last + " (" + str(RATES.get(last)) + ").")


def rate_on(day):
    for k in range(0, 8):
        v = RATES.get((day - timedelta(days=k)).isoformat())
        if v:
            return v
    return None


def series(xml):
    out = []
    for ts in ET.fromstring(xml).iter():
        if d.tag(ts) != "TimeSeries":
            continue
        cur = sorted(set(c.text.strip() for c in ts.iter() if "currency" in d.tag(c).lower() and c.text))
        vals = [float(p.text) for p in ts.iter() if d.tag(p) == "price.amount" and p.text]
        out.append((", ".join(cur) or "none", len(vals), sum(vals) / len(vals) if vals else None))
    return out


def ask(code, day):
    a, b = d.window(day)
    status, body = d.fetch({"documentType": "A44", "in_Domain": code, "out_Domain": code,
                            "contract_MarketAgreement.type": "A01",
                            "periodStart": a.strftime("%Y%m%d%H%M"), "periodEnd": b.strftime("%Y%m%d%H%M")})
    if status != "ok":
        return status + ": " + body.replace("|", "/")[0:80], []
    return "", series(body)


def poland():
    add("## 2. Poland")
    add("")
    add("| Day | Currency | Points | Mean | ECB PLN per EUR | Mean in EUR if PLN |")
    add("|---|---|---|---|---|---|")
    days = [date(y, m, 15) for y in range(2015, 2021) for m in range(1, 13)]
    days += [date(y, m, 15) for y in range(2021, 2027) for m in (2, 5, 8, 11)]
    today = datetime.now(d.BERLIN).date()
    for day in days:
        if day > today:
            continue
        note, found = ask(d.NEIGHBOURS.get("PL"), day)
        if note:
            add("| " + day.isoformat() + " | " + note + " | | | | |")
            continue
        rate = rate_on(day)
        for cur, n, mean in found:
            conv = d.fmt(mean / rate) if mean is not None and rate and "PLN" in cur else ""
            add("| " + day.isoformat() + " | " + cur + " | " + str(n) + " | " + (d.fmt(mean) if mean is not None else "")
                + " | " + (str(rate) if rate else "") + " | " + conv + " |")


def others():
    add("")
    add("## 3. Other zones, 15 June each year")
    add("")
    add("| Zone | " + " | ".join(str(y) for y in range(2015, 2027)) + " |")
    add("|---" + "".join("|---" for y in range(2015, 2027)) + "|")
    for z in OTHERS:
        cells = []
        for y in range(2015, 2027):
            day = date(y, 6, 15)
            if z == "AT" and y < 2019:
                cells.append("–")
                continue
            code = (d.DE_AT_LU if y < 2019 else d.DE_LU) if z == "DE" else d.NEIGHBOURS.get(z)
            note, found = ask(code, day)
            cells.append("no data" if note else ", ".join(sorted(set(f[0] for f in found))))
        add("| " + z + " | " + " | ".join(cells) + " |")


def main():
    add("# Polish currency probe report")
    add("")
    add("Run " + datetime.now(d.UTC).strftime("%Y-%m-%d %H:%M UTC") + ". Read-only; nothing in data/ was touched.")
    add("")
    ecb()
    add("")
    if not d.token():
        add("No ENTSO-E token found, so ENTSO-E was not probed.")
    else:
        for name, part in (("Poland", poland), ("other zones", others)):
            try:
                part()
            except Exception as error:  # noqa: BLE001
                add("")
                add("Section " + name + " failed: " + str(error))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "de_probe_pln_report.md").write_text("\n".join(REPORT) + "\n", encoding="utf-8")
    print("Report written to probe/out/de_probe_pln_report.md", flush=True)


main()
