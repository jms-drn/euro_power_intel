"""Second read-only probe for the Germany section (v6).

Checks only the gaps left by de_probe.py:
  1. Generation per unit (A73): asked by DE-LU, the Germany control area
     and each TSO area, on days 7 and 30 back.
  2. 2015 physical flows on CH, DK1, DK2 and SE4: asked with the DE-AT-LU
     code and each TSO area instead of the control area.
  3. Polish day-ahead price coverage: one day a year, 2015 to 2020.
Reuses the request and parsing code in de_probe.py. Writes
probe/out/de_probe2_report.md only. Never touches data/.
Usage: python scripts/de_probe2.py
Runs straight away when started (nothing imports this file), and prints a
line first so an empty log always means the file did not run at all.
Code note: no asterisks, double underscores or format codes inside
f-strings (chat formatting strips them).
"""
from datetime import date, datetime, timedelta
from pathlib import Path

print("Germany probe 2 starting", flush=True)

import de_probe as d  # noqa: E402

OUT = Path("probe") / "out"
REPORT = []
FLOW_BORDERS = ("CH", "DK1", "DK2", "SE4")


def add(line):
    REPORT.append(line)
    print(line, flush=True)


def units_section():
    add("## 1. Generation per unit (A73)")
    add("")
    today = datetime.now(d.BERLIN).date()
    days = (("7 days back", today - timedelta(days=7)), ("30 days back", today - timedelta(days=30)))
    areas = [("DE-LU", d.DE_LU), ("Germany control area", d.DE_CTA)]
    areas.extend(d.TSOS.items())
    add("| Day | Asked with | Result |")
    add("|---|---|---|")
    best = None
    for label, day in days:
        for name, code in areas:
            status, note, found = d.ask({"documentType": "A73", "processType": "A16", "in_Domain": code}, day)
            add("| " + label + " " + day.isoformat() + " | " + name + " | " + d.brief(status, note, found) + " |")
            if status == "ok" and found and best is None:
                best = (label, name, found)
    if best is None:
        add("")
        add("No unit data from any area on either day.")
        return
    label, name, found = best
    counts = {}
    for s in found:
        counts[s.get("psr")] = counts.get(s.get("psr"), 0) + 1
    add("")
    add("### First answer: " + name + ", " + label)
    add("")
    add("Units by type: " + ", ".join(d.PSR.get(k, k) + " " + str(v) for k, v in sorted(counts.items())) + ".")
    add("Sum of unit means: " + d.fmt(sum(s.get("mean") for s in found)) + " MW.")
    add("")
    add("| Unit | Code | Type | Resolution | Mean MW |")
    add("|---|---|---|---|---|")
    ranked = sorted(found, key=lambda s: s.get("mean"), reverse=True)
    top = ranked[0:25]
    for s in top:
        add("| " + s.get("unit") + " | " + s.get("rid") + " | " + d.PSR.get(s.get("psr"), s.get("psr"))
            + " | " + s.get("res") + " | " + d.fmt(s.get("mean")) + " |")


def flows_section():
    add("")
    add("## 2. Physical flows on 2015-01-05 (A11), mean MW")
    add("")
    add("| Border | Asked with | Into Germany | Out of Germany |")
    add("|---|---|---|---|")
    day = date(2015, 1, 5)
    codes = [("DE-AT-LU", d.DE_AT_LU)]
    codes.extend(d.TSOS.items())
    for z in FLOW_BORDERS:
        other = d.NEIGHBOURS.get(z)
        for name, de in codes:
            st_in, note_in, f_in = d.ask({"documentType": "A11", "in_Domain": de, "out_Domain": other}, day)
            st_out, note_out, f_out = d.ask({"documentType": "A11", "in_Domain": other, "out_Domain": de}, day)
            a = d.fmt(d.avg(f_in)) if st_in == "ok" else st_in
            b = d.fmt(d.avg(f_out)) if st_out == "ok" else st_out
            add("| DE-" + z + " | " + name + " | " + a + " | " + b + " |")


def poland_section():
    add("")
    add("## 3. Polish day-ahead price coverage (A44), 15 June each year")
    add("")
    add("| Day | Result |")
    add("|---|---|")
    code = d.NEIGHBOURS.get("PL")
    for year in range(2015, 2021):
        day = date(year, 6, 15)
        status, note, found = d.ask({"documentType": "A44", "in_Domain": code, "out_Domain": code,
                                     "contract_MarketAgreement.type": "A01"}, day)
        add("| " + day.isoformat() + " | " + d.brief(status, note, found).replace(" MW", " EUR/MWh") + " |")


def main():
    add("# Germany probe 2 report")
    add("")
    add("Run " + datetime.now(d.UTC).strftime("%Y-%m-%d %H:%M UTC") + ". Berlin days. Read-only; nothing in data/ was touched.")
    add("")
    if not d.token():
        add("No ENTSO-E token found, so nothing was probed.")
    else:
        for name, part in (("units", units_section), ("flows", flows_section), ("Poland", poland_section)):
            try:
                part()
            except Exception as error:  # noqa: BLE001
                add("")
                add("Section " + name + " failed: " + str(error))
            add("")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "de_probe2_report.md").write_text("\n".join(REPORT) + "\n", encoding="utf-8")
    print("Report written to probe/out/de_probe2_report.md", flush=True)


main()
