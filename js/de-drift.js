// Germany Prices: Spread drift. How Germany's day-ahead spread to each
// neighbour (Germany minus neighbour; positive = Germany dearer) has moved
// over a chosen period against a comparison period, how often the prices
// converged, the long-run rolling spread and a weekly heat strip.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { periodHtml } from "./market-common.js";
import { addDays, dateRange, fmtDate, fmtFromTo, fmtNumber, fmtPeriod, heroHtml, parisMidnight, todayParis, weekStart } from "./util.js";
import { ENTSOE, PARTNERS, PRICE_FIRST, getSpreadsDaily } from "./de-data.js";
import { Base, eur, headlineBlock, meanOf, mul, pct, quantile, selectHtml, signed } from "./es-common.js";

const low = z => z.toLowerCase();
const gap = v => signed(v, x => "€" + fmtNumber(x, 2));
const ppText = v => signed(v, x => fmtNumber(x, 1) + " pp");
const HEAT = ["#2563eb", "#93c5fd", "#64748b", "#fca5a5", "#dc2626"];
const TABLE_CSS = `
  .drift-table{width:100%;border-collapse:collapse;font-size:13px;margin:4px 0 18px;font-variant-numeric:tabular-nums}
  .drift-table th{font-size:12px;font-weight:500;color:var(--muted);text-align:right;padding:6px 10px;border-bottom:1px solid var(--grid, rgba(148,163,184,.25));white-space:nowrap}
  .drift-table td{text-align:right;padding:7px 10px;border-bottom:1px solid var(--grid, rgba(148,163,184,.15));white-space:nowrap}
  .drift-table th:first-child,.drift-table td:first-child{text-align:left}
  .drift-table td.up{color:var(--down, #f87171)} .drift-table td.dn{color:var(--up, #60a5fa)}
  .drift-table svg{display:block;margin-left:auto}`;
let styled = false;
function addStyles() {
  if (styled || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.textContent = TABLE_CSS;
  document.head.appendChild(el);
  styled = true;
}

// Same calendar date k years earlier (29 Feb becomes 28 Feb).
const yearsBack = (d, k) => String(Number(d.slice(0, 4)) - k) + (d.slice(4) === "-02-29" ? "-02-28" : d.slice(4));

// Small line of daily values, with a zero line when the values cross zero.
function sparkline(values) {
  const pts = values.map((v, i) => [i, v]).filter(p => p.at(1) != null);
  if (pts.length < 2) return "";
  const vs = pts.map(p => p.at(1));
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const span = hi - lo || 1;
  const w = 120;
  const h = 24;
  const r1 = v => String(Math.round(mul(v, 10)) / 10);
  const x = i => r1(mul(i, w / Math.max(1, values.length - 1)));
  const y = v => r1(h - 2 - mul((v - lo) / span, h - 4));
  const zero = lo < 0 && hi > 0 ? `<line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" stroke-opacity=".25" stroke-dasharray="2 2"/>` : "";
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${zero}<polyline fill="none" stroke="var(--s-actual, #60a5fa)" stroke-width="1.4" points="${pts.map(p => x(p.at(0)) + "," + y(p.at(1))).join(" ")}"/></svg>`;
}

export class DeSpreadDrift extends Base {
  constructor(root) {
    super(root, "prices/drift", { preset: "last30", cmp: "prev", measure: "base", roll: "30" });
    root.innerHTML = `
      ${heroHtml("Spread drift:", "Germany against its neighbours.", "How far Germany's day-ahead spread to each neighbour has moved over a chosen period, and how often the prices converged. Spreads are Germany minus the neighbour, so positive means Germany was dearer.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}
        ${selectHtml("cmp", "Compare with", [["prev", "Previous period of the same length"], ["ly", "Same dates last year"], ["avg5", "5-year average, same dates"]])}
        ${selectHtml("measure", "Price", [["base", "Baseload"], ["peak", "Peak"]])}</div>
      ${headlineBlock()}
      <div data-table></div>
      <div class="toolbar">${selectHtml("roll", "Rolling average", [["30", "30 days"], ["7", "7 days"]])}</div>
      <div data-roll></div><div data-heat></div>`;
    this.wire();
    this.rollPanel = new ChartPanel(root.querySelector("[data-roll]"), { title: "Rolling spread", size: "tall", overview: true, source: ENTSOE });
    this.heatPanel = new ChartPanel(root.querySelector("[data-heat]"), { title: "Weekly spread", size: "short", source: ENTSOE });
    this.panels = [this.rollPanel, this.heatPanel];
  }

  async render(id) {
    addStyles();
    const s = this.state;
    const daily = await getSpreadsDaily();
    if (id !== this.renderId) return;
    const lastDay = daily.rows.at(-1)?.date || todayParis();
    const from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    const to = s.to > lastDay ? lastDay : s.to;
    const dates = dateRange(from, to);
    if (!dates.length) throw new Error("no prices in this period");
    const col = z => low(z) + (s.measure === "peak" ? "_peak" : "_spread");
    const val = (z, d) => daily.byDate.get(d)?.[col(z)] ?? null;
    const conv = (z, ds) => {
      let c = 0;
      let h = 0;
      for (const d of ds) {
        const r = daily.byDate.get(d);
        const hh = r?.[low(z) + "_hours"];
        if (hh) { c += r[low(z) + "_conv"] || 0; h += hh; }
      }
      return h ? pct(c, h) : null;
    };
    const n = dates.length;
    const groups = s.cmp === "prev" ? [dateRange(addDays(from, -n), addDays(from, -1))]
      : s.cmp === "ly" ? [dates.map(d => yearsBack(d, 1))]
      : [1, 2, 3, 4, 5].map(k => dates.map(d => yearsBack(d, k)));
    const y0 = Number(to.slice(0, 4));
    const cmpLabel = s.cmp === "prev" ? `the previous ${n} days` : s.cmp === "ly" ? "the same dates last year" : `the ${y0 - 5}–${String(y0 - 1).slice(2)} average for the same dates`;
    const cmpHead = s.cmp === "prev" ? "Previous period" : s.cmp === "ly" ? "Last year" : "5-year average";
    const rows = PARTNERS.map(p => {
      const now = meanOf(dates.map(d => val(p.z, d)));
      const ref = meanOf(groups.map(g => meanOf(g.map(d => val(p.z, d)))));
      const cNow = conv(p.z, dates);
      const cRef = meanOf(groups.map(g => conv(p.z, g)));
      return { ...p, now, ref, move: now != null && ref != null ? now - ref : null, cNow, cRef, line: dates.map(d => val(p.z, d)) };
    }).filter(r => r.now != null);
    if (!rows.length) throw new Error("no spreads in this period");
    rows.sort((a, b) => Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0));
    const label = s.measure === "peak" ? "peak" : "base";
    const top = rows.at(0);
    let text = `The DE–${top.z} ${label} spread averaged ${gap(top.now)}/MWh ${fmtFromTo(from, to)}`;
    if (top.move != null) text += `, ${eur(Math.abs(top.move))}/MWh ${Math.abs(top.now) >= Math.abs(top.ref) ? "wider" : "narrower"} than ${cmpLabel} (${gap(top.ref)}/MWh)`;
    text += ".";
    const drop = rows.filter(r => r.cNow != null && r.cRef != null).sort((a, b) => (a.cNow - a.cRef) - (b.cNow - b.cRef)).at(0);
    if (drop && drop.cRef - drop.cNow >= 5) text += ` Prices converged with ${drop.name}'s in ${fmtNumber(drop.cNow, 1)}% of hours, down from ${fmtNumber(drop.cRef, 1)}%.`;
    this.headline.textContent = text;
    const cell = (v, cls = "") => `<td${cls ? ` class="${cls}"` : ""}>${v}</td>`;
    this.root.querySelector("[data-table]").innerHTML = `<table class="drift-table">
      <thead><tr><th>Neighbour</th><th>Spread now (€/MWh)</th><th>${cmpHead} (€/MWh)</th><th>Change (€/MWh)</th><th>Daily spread, ${fmtPeriod(from, to)}</th><th>Hours converged</th><th>Change (pp)</th></tr></thead>
      <tbody>${rows.map(r => `<tr>${cell(r.name)}${cell(gap(r.now))}${cell(gap(r.ref))}${cell(gap(r.move), r.move > 0 ? "up" : r.move < 0 ? "dn" : "")}${cell(sparkline(r.line))}${cell(r.cNow == null ? "–" : fmtNumber(r.cNow, 1) + "%")}${cell(r.cNow != null && r.cRef != null ? ppText(r.cNow - r.cRef) : "–")}</tr>`).join("")}</tbody></table>
      <p class="muted" style="font-size:12px;margin:-8px 0 16px">Sorted by the size of the change. Change in € is the period's average spread minus the comparison's: positive means Germany moved dearer relative to the neighbour. Converged: the two hourly prices within €0.01/MWh. Polish prices from 2018, Austrian from Oct 2018.</p>`;
    // Rolling spread over the whole history, ending at the period's end.
    const win = Number(s.roll);
    const need = win === 7 ? 5 : 21;
    const all = dateRange(PRICE_FIRST, to);
    this.rollPanel.setTitle(`${win}-day rolling ${label} spread, Germany minus each neighbour`, `${fmtPeriod(PRICE_FIRST, to)} · €/MWh · positive = Germany dearer`);
    this.rollPanel.render({
      xType: "time", xLabel: fmtDate, xHeader: "Date", yName: "€/MWh", zeroLine: true, source: ENTSOE,
      markAreas: [{ from: parisMidnight(from), to: parisMidnight(addDays(to, 1)), label: "Period", colour: "--today" }],
      series: PARTNERS.map(p => {
        const data = [];
        const vals = all.map(d => val(p.z, d));
        for (let i = win - 1; i < all.length; i++) {
          const w = vals.slice(i - win + 1, i + 1).filter(v => v != null);
          if (w.length >= need) data.push([parisMidnight(all.at(i)), meanOf(w)]);
        }
        return { name: p.name, colour: p.colour, type: "line", width: p.z === top.z ? 2.2 : 1.2, symbols: false, unit: "€/MWh", decimals: 2, data };
      }).filter(x => x.data.length),
      notes: [`Each point averages the daily spreads over the ${win} days to that date (needs ${need} days with prices). Click a legend entry to hide a neighbour; drag the bar below the chart to zoom.`]
    });
    // Heat strip: the 52 weeks to the period's end.
    const wkFrom = weekStart(addDays(to, -363));
    const weeks = [];
    for (let w = wkFrom; w <= to; w = addDays(w, 7)) weeks.push(w);
    const values = PARTNERS.map(p => weeks.map(w => meanOf(dateRange(w, addDays(w, 6)).filter(d => d <= to).map(d => val(p.z, d)))));
    const abs = values.flat().filter(v => v != null).map(Math.abs).sort((a, b) => a - b);
    const lim = Math.max(1, Math.round(quantile(abs, 0.95) || 1));
    const spec = {
      rows: PARTNERS.map(p => p.name), cols: weeks.map(w => fmtDate(parisMidnight(w))), values,
      label: `Average ${label} spread`, fmt: v => gap(v) + "/MWh", source: ENTSOE, colours: HEAT
    };
    const heat = this.heatSpec(spec, lim);
    this.heatPanel.setTitle(`Weekly ${label} spread, Germany minus each neighbour`, `52 weeks to ${fmtDate(parisMidnight(to))} · €/MWh · red = Germany dearer, blue = Germany cheaper`);
    this.heatPanel.render(heat);
  }

  // heatSpec from es-common with a scale centred on zero, capped at the
  // 95th percentile of the absolute weekly spread so one week cannot wash
  // out the rest.
  heatSpec(spec, lim) {
    const flat = [];
    spec.values.forEach((r, i) => r.forEach((v, j) => { if (v != null) flat.push([j, i, Math.max(-lim, Math.min(lim, v)), v]); }));
    return {
      source: spec.source,
      notes: [`Colours are capped at ±€${lim}/MWh; the tooltip shows the true value. Each cell is the average of the daily spreads in a week starting Monday.`],
      custom: {
        legend: [],
        table: () => ({ headers: ["", ...spec.cols], rows: spec.rows.map((r, i) => [r, ...spec.values.at(i).map(v => (v == null ? "" : Math.round(mul(v, 100)) / 100))]) }),
        option: t => ({
          animation: false,
          grid: { left: 110, right: 24, top: 12, bottom: 78 },
          tooltip: { backgroundColor: t.tooltip, borderColor: t.border, textStyle: { color: t.text },
            formatter: p => `${spec.rows.at(p.value.at(1))}, week of ${spec.cols.at(p.value.at(0))}<br>${spec.label}: ${spec.fmt(p.value.at(3))}` },
          xAxis: { type: "category", data: spec.cols, axisLabel: { color: t.muted, interval: 7 } },
          yAxis: { type: "category", data: spec.rows, axisLabel: { color: t.muted } },
          visualMap: { min: -lim, max: lim, dimension: 2, calculable: true, orient: "horizontal", left: "center", bottom: 4, itemHeight: 160,
            text: ["Germany dearer", "Germany cheaper"], textStyle: { color: t.muted }, inRange: { color: spec.colours } },
          series: [{ type: "heatmap", data: flat, itemStyle: { borderColor: t.bg || "rgba(0,0,0,0)", borderWidth: 1 } }]
        })
      }
    };
  }
}
