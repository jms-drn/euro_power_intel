// Germany Generation: Thermal and Records.
// Thermal: lignite, hard coal and gas against the German day-ahead price,
// hour by hour (data/de/hourly), including output in negative-price hours.
// Records: highest and lowest daily averages since 2015 (data/de/daily/mix).
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card, periodHtml } from "./market-common.js";
import { addDays, dateKey, fmtFromTo, fmtLongDate, fmtNumber, fmtPct, fmtPeriod, heroHtml, parisMidnight, todayParis, writeHash } from "./util.js";
import { BOTH, DE_FUELS, PRICE_FIRST, SMARD, getHourly, getMixDaily } from "./de-data.js";
import { GW, Base, EUR, cards, headlineBlock, meanOf, pct, wireHeadline } from "./es-common.js";
import { fuelName, groupVal, shareOf } from "./de-generation.js";

const cap = s => s.at(0).toUpperCase() + s.slice(1);
const THERMAL = DE_FUELS.filter(f => ["lignite", "hard_coal", "gas"].includes(f.value));
const thermalOf = r => (r.lignite || 0) + (r.hard_coal || 0) + (r.gas || 0);
const BANDS = [[-Infinity, 0, "Below 0"], [0, 50, "0–50"], [50, 100, "50–100"], [100, 150, "100–150"], [150, 200, "150–200"], [200, 300, "200–300"], [300, Infinity, "300 and above"]];

// ---------- Thermal ----------
export class DeThermal extends Base {
  constructor(root) {
    super(root, "generation/thermal", { preset: "last90" });
    root.innerHTML = `
      ${heroHtml("German thermal plants", "and prices.", "Lignite, hard-coal and gas output against the German day-ahead price, hour by hour, including how much still ran when prices fell below zero.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.dayPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Thermal output", size: "tall", overview: true, source: BOTH });
    this.bandPanel = new ChartPanel(root.querySelector("[data-b]"), { title: "By price band", size: "short", source: BOTH });
    this.panels = [this.dayPanel, this.bandPanel];
  }

  async render(id) {
    const s = this.state;
    const from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    const got = await Promise.all([getHourly(from, s.to), getHourly(addDays(from, -364), addDays(s.to, -364))]);
    if (id !== this.renderId) return;
    const ok = r => r.de != null && r.lignite != null && r.gas != null;
    const rows = got.at(0).filter(ok);
    const ly = got.at(1).filter(ok);
    if (rows.length < 24) throw new Error("not enough hourly data in this period yet");
    const avg = (list, k) => meanOf(list.map(r => r[k]));
    const neg = rows.filter(r => r.de < 0);
    const sorted = [...rows].sort((a, b) => a.de - b.de);
    const dear = sorted.slice(-Math.max(1, Math.round(rows.length / 10)));
    const fuelCard = f => {
      const a = avg(rows, f.value);
      const b = ly.length ? avg(ly, f.value) : null;
      return card(f.label, GW(a), b ? `${fmtPct(pct(a - b, b), 0)} on the same dates last year` : "Average output");
    };
    const thNow = meanOf(rows.map(thermalOf));
    const thLy = ly.length ? meanOf(ly.map(thermalOf)) : null;
    this.root.querySelector("[data-cards]").innerHTML = cards([
      ...THERMAL.map(fuelCard),
      card("In negative-price hours", neg.length ? GW(meanOf(neg.map(thermalOf))) : "–", `${fmtNumber(neg.length, 0)} hours · lignite ${neg.length ? GW(avg(neg, "lignite")) : "–"}`, " accent"),
      card("In the dearest tenth of hours", GW(meanOf(dear.map(thermalOf))), `Average price ${EUR(avg(dear, "de"))}`)
    ]);
    let text = `German lignite, hard-coal and gas plants together averaged ${GW(thNow)} ${fmtFromTo(from, s.to)}`;
    if (thLy) text += `, ${fmtNumber(Math.abs(pct(thNow - thLy, thLy)), 0)}% ${thNow >= thLy ? "more" : "less"} than on the same dates last year`;
    text += ".";
    if (neg.length) text += ` In the ${fmtNumber(neg.length, 0)} hours when day-ahead prices were below zero they still ran at ${GW(meanOf(neg.map(thermalOf)))}, ${GW(avg(neg, "lignite"))} of it lignite.`;
    this.headline.textContent = text;
    const days = new Map();
    for (const r of rows) {
      const d = dateKey(r.t);
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(r);
    }
    const keys = [...days.keys()].sort();
    this.dayPanel.setTitle("Daily thermal output and baseload price", `${fmtPeriod(from, s.to)} · GW, stacked (left); €/MWh (right)`);
    this.dayPanel.render({
      xType: "time", xLabel: x => fmtLongDate(dateKey(x)), xHeader: "Date", yName: "GW", source: BOTH,
      yAxis2: { name: "€/MWh", format: v => fmtNumber(v, 0) },
      series: [
        ...THERMAL.map(f => ({ name: f.label, colour: f.colour, type: "line", stack: "th", width: 0.6, areaOpacity: 0.8, symbols: false, unit: "GW", decimals: 2, data: keys.map(d => [parisMidnight(d), avg(days.get(d), f.value) / 1000]) })),
        { name: "Baseload price", colour: "--s-actual", type: "line", yAxis: 1, width: 1.6, symbols: false, unit: "€/MWh", decimals: 2, data: keys.map(d => [parisMidnight(d), avg(days.get(d), "de")]) }
      ],
      notes: ["Daily averages of hourly SMARD output; the price is the daily average of hourly day-ahead prices."]
    });
    const bands = BANDS.map(b => ({ label: b.at(2), list: rows.filter(r => r.de >= b.at(0) && r.de < b.at(1)) })).filter(b => b.list.length);
    this.bandPanel.setTitle("Average thermal output by price band", `${fmtPeriod(from, s.to)} · GW, stacked; line = share of hours (right)`);
    this.bandPanel.render({
      xType: "category", categories: bands.map(b => b.label + " €/MWh"), xLabel: x => x, xHeader: "Price band", yName: "GW", source: BOTH,
      yAxis2: { name: "% of hours", format: v => fmtNumber(v, 0) },
      series: [
        ...THERMAL.map(f => ({ name: f.label, colour: f.colour, type: "bar", stack: "th", unit: "GW", decimals: 2, avg: false, data: bands.map((b, i) => [i, avg(b.list, f.value) / 1000]) })),
        { name: "Share of hours", colour: "--s-ly", type: "line", yAxis: 1, width: 1.6, unit: "%", decimals: 1, avg: false, data: bands.map((b, i) => [i, pct(b.list.length, rows.length)]) }
      ],
      notes: ["Thermal plants that keep running below zero are usually lignite units with high restart costs, combined heat and power plants and units providing grid services."]
    });
  }
}

// ---------- Records ----------
const ITEMS = [
  ["wind", "gw"], ["wind_onshore", "gw"], ["wind_offshore", "gw"], ["solar", "gw"], ["vre", "share"], ["ren", "share"],
  ["lignite", "gw"], ["hard_coal", "gw"], ["gas", "gw"], ["total", "gw"]
];
const REC_CSS = `
  .rec-table{width:100%;border-collapse:collapse;font-size:13px;margin:4px 0 18px;font-variant-numeric:tabular-nums}
  .rec-table th{font-size:12px;font-weight:500;color:var(--muted);text-align:right;padding:6px 10px;border-bottom:1px solid var(--grid, rgba(148,163,184,.25));white-space:nowrap}
  .rec-table td{text-align:right;padding:7px 10px;border-bottom:1px solid var(--grid, rgba(148,163,184,.15));white-space:nowrap}
  .rec-table th:first-child,.rec-table td:first-child{text-align:left}
  .rec-table td.new{color:var(--s-actual, #60a5fa);font-weight:600}`;

export class DeGenRecords {
  constructor(root) {
    this.root = root;
    this.writesHash = true;
    this.state = { fuel: "wind" };
    root.innerHTML = `
      ${heroHtml("German generation", "records.", "The highest and lowest daily averages for each fuel since 2015, and this year's, from SMARD's hourly data. Shares are of total generation.")}
      ${headlineBlock()}
      <div data-table></div>
      <div class="toolbar"><label class="field"><span>Yearly chart</span><select data-fuel>${ITEMS.map(i => `<option value="${i.at(0)}">${fuelName(i.at(0)).replace(" (onshore and offshore)", "")}${i.at(1) === "share" ? " (share)" : ""}</option>`).join("")}</select></label></div>
      <div data-chart></div>`;
    this.headline = wireHeadline(root);
    root.querySelector("[data-fuel]").addEventListener("change", e => { this.state.fuel = e.target.value; this.activate(); });
    this.panel = new ChartPanel(root.querySelector("[data-chart]"), { title: "By year", size: "short", source: SMARD });
    if (!document.getElementById("rec-table-css")) {
      const el = document.createElement("style");
      el.id = "rec-table-css";
      el.textContent = REC_CSS;
      document.head.appendChild(el);
    }
  }

  setParams(p) { if (p.has("fuel")) this.state.fuel = p.get("fuel"); }

  async activate() {
    writeHash("generation/records", this.state);
    this.root.querySelector("[data-fuel]").value = this.state.fuel;
    try {
      const table = await getMixDaily();
      const rows = table.rows.filter(r => r.wind_onshore != null);
      if (!rows.length) throw new Error("no generation data yet");
      const year = todayParis().slice(0, 4);
      const valOf = (r, k, kind) => (kind === "share" ? shareOf(r, k) : groupVal(r, k));
      const fmt = (v, kind) => (v == null ? "–" : kind === "share" ? fmtNumber(v, 1) + "%" : GW(v));
      const ext = (list, k, kind, hi) => list.reduce((m, r) => { const v = valOf(r, k, kind); return v == null || (m && (hi ? v <= m.v : v >= m.v)) ? m : { v, d: r.date }; }, null);
      const stats = ITEMS.map(([k, kind]) => {
        const thisYear = rows.filter(r => r.date.startsWith(year));
        return { k, kind, hi: ext(rows, k, kind, true), lo: ext(rows, k, kind, false), yhi: ext(thisYear, k, kind, true), ylo: ext(thisYear, k, kind, false) };
      });
      const cell = (x, kind, isNew) => `<td${isNew ? ' class="new"' : ""}>${x ? fmt(x.v, kind) + ` <span class="muted">${fmtLongDate(x.d)}</span>` : "–"}</td>`;
      this.root.querySelector("[data-table]").innerHTML = `<table class="rec-table">
        <thead><tr><th>Daily average</th><th>Highest since 2015</th><th>Highest in ${year}</th><th>Lowest since 2015</th><th>Lowest in ${year}</th></tr></thead>
        <tbody>${stats.map(x => `<tr><td>${fuelName(x.k).replace(" (onshore and offshore)", "")}${x.kind === "share" ? " (share)" : ""}</td>${cell(x.hi, x.kind)}${cell(x.yhi, x.kind, x.yhi && x.hi && x.yhi.d === x.hi.d)}${cell(x.lo, x.kind)}${cell(x.ylo, x.kind, x.ylo && x.lo && x.ylo.d === x.lo.d)}</tr>`).join("")}</tbody></table>
        <p class="muted" style="font-size:12px;margin:-8px 0 16px">Highlighted: this year's figure is also the record since 2015. Days need at least 20 hours of data. Nuclear is left out (closed 15 Apr 2023).</p>`;
      const fresh = stats.filter(x => x.yhi && x.hi && x.yhi.d === x.hi.d);
      const w = stats.find(x => x.k === "wind");
      let text = `German wind output's highest daily average in ${year} was ${fmt(w.yhi?.v, "gw")} on ${w.yhi ? fmtLongDate(w.yhi.d) : "–"}; the record since 2015 is ${fmt(w.hi.v, "gw")} on ${fmtLongDate(w.hi.d)}.`;
      if (fresh.length) text += ` New highs this year: ${fresh.map(x => fuelName(x.k).replace(" (onshore and offshore)", "").toLowerCase() + (x.kind === "share" ? " share" : "")).join(", ")}.`;
      this.headline.textContent = text;
      const item = ITEMS.find(i => i.at(0) === this.state.fuel) || ITEMS.at(0);
      const kind = item.at(1);
      const years = [...new Set(rows.map(r => r.date.slice(0, 4)))].sort();
      const yearly = years.map(y => meanOf(rows.filter(r => r.date.startsWith(y)).map(r => valOf(r, item.at(0), kind))));
      this.panel.setTitle(`${fuelName(item.at(0)).replace(" (onshore and offshore)", "")}${kind === "share" ? " share of generation" : " output"}, average by year`, `${years.at(0)}–${year} · ${kind === "share" ? "%" : "GW"}; ${year} is the year so far`);
      this.panel.render({
        xType: "category", categories: years, xLabel: x => x, xHeader: "Year", yName: kind === "share" ? "%" : "GW", yMin: 0, source: SMARD,
        series: [{ name: "Average", colour: "--s-actual", type: "bar", barWidth: 22, unit: kind === "share" ? "%" : "GW", decimals: kind === "share" ? 1 : 2, avg: false, data: yearly.map((v, i) => [i, v == null ? null : kind === "share" ? v : v / 1000]) }]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `Generation data could not be loaded (${error.message}).`;
    }
  }

  refreshTheme() { this.panel.refreshTheme(); }
}
