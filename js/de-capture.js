// Germany Prices: Capture Prices and Residual Demand.
// Capture price: the day-ahead price weighted by a technology's hourly
// output (data/de/daily/capture.csv, built by scripts/de_hourly.py).
// Capture rate: capture price as a share of the baseload price.
// Residual demand: demand minus wind and solar (SMARD).
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card, periodHtml } from "./market-common.js";
import { addDays, dateRange, fmtDate, fmtFromTo, fmtMonth, fmtNumber, fmtPeriod, heroHtml, parisMidnight, todayParis, weekStart } from "./util.js";
import { BOTH, PRICE_FIRST, getCaptureDaily, getHourly } from "./de-data.js";
import { Base, EUR, cards, headlineBlock, meanOf, mul, pct, selectHtml } from "./es-common.js";

const cap = s => s.at(0).toUpperCase() + s.slice(1);
const GWs = v => (v == null ? "–" : fmtNumber(v / 1000, 1) + " GW");
const TECHS = [
  { k: "solar", label: "Solar", colour: "--de-solar" },
  { k: "wind_onshore", label: "Wind onshore", colour: "--de-wind-on" },
  { k: "wind_offshore", label: "Wind offshore", colour: "--de-wind-off" },
  { k: "wind", label: "Wind (all)", colour: "--s-d1" },
  { k: "lignite", label: "Lignite", colour: "--de-lignite" },
  { k: "hard_coal", label: "Hard coal", colour: "--de-coal" },
  { k: "gas", label: "Gas", colour: "--de-gas" },
  { k: "biomass", label: "Biomass", colour: "--de-bio" }
];

// Output-weighted capture price and average baseload over a list of days.
function captureOf(rows, k) {
  let s = 0;
  let w = 0;
  for (const r of rows) {
    const c = r["cap_" + k];
    const g = r["gen_" + k];
    if (c == null || !g) continue;
    s += mul(c, g);
    w += g;
  }
  return w ? s / w : null;
}
const baseOf = rows => meanOf(rows.map(r => r.base));
const rateOf = (rows, k) => { const c = captureOf(rows, k); const b = baseOf(rows); return c != null && b > 0 ? pct(c, b) : null; };

// ---------- Capture Prices ----------
export class DeCapture extends Base {
  constructor(root) {
    const today = todayParis();
    super(root, "prices/capture", { preset: "custom", from: String(Number(today.slice(0, 4)) - 2) + "-01-01", to: today, res: "1M" });
    root.innerHTML = `
      ${heroHtml("German capture prices:", "what each technology earned.", "The day-ahead price weighted by each technology's hourly output, and its capture rate: the capture price as a share of the baseload price. Solar's falls as more panels generate in the same hours.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}
        ${selectHtml("res", "Resolution", [["1M", "Monthly"], ["1w", "Weekly"], ["1y", "Yearly"]])}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.ratePanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Capture rate", size: "tall", overview: true, source: BOTH });
    this.pricePanel = new ChartPanel(root.querySelector("[data-b]"), { title: "Capture price", size: "short", source: BOTH });
    this.panels = [this.ratePanel, this.pricePanel];
  }

  async render(id) {
    const s = this.state;
    const table = await getCaptureDaily();
    if (id !== this.renderId) return;
    const from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    const days = dateRange(from, s.to).map(d => table.byDate.get(d)).filter(r => r && r.base != null);
    if (!days.length) throw new Error("no capture data in this period yet");
    const ly = dateRange(addDays(from, -364), addDays(s.to, -364)).map(d => table.byDate.get(d)).filter(r => r && r.base != null);
    const rateCard = (k, label) => {
      const c = captureOf(days, k);
      const r = rateOf(days, k);
      const rl = rateOf(ly, k);
      return card(label, c == null ? "–" : EUR(c), r == null ? "" : `${fmtNumber(r, 0)}% of baseload${rl != null ? `; ${fmtNumber(rl, 0)}% a year earlier` : ""}`);
    };
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card("Baseload price", EUR(baseOf(days)), fmtPeriod(from, s.to), " accent"),
      rateCard("solar", "Solar"), rateCard("wind", "Wind"), rateCard("lignite", "Lignite"), rateCard("gas", "Gas")
    ]);
    const sr = rateOf(days, "solar");
    const srl = rateOf(ly, "solar");
    let text = `${cap(fmtFromTo(from, s.to))}, German solar output earned ${EUR(captureOf(days, "solar"))} on average, ${fmtNumber(sr, 0)}% of the ${EUR(baseOf(days))} baseload price`;
    if (srl != null) text += `, against ${fmtNumber(srl, 0)}% a year earlier`;
    text += `. Wind's capture rate was ${fmtNumber(rateOf(days, "wind"), 0)}%.`;
    this.headline.textContent = text;
    const key = d => (s.res === "1w" ? weekStart(d) : s.res === "1y" ? d.slice(0, 4) + "-01-01" : d.slice(0, 7) + "-01");
    const groups = new Map();
    for (const r of days) {
      const g = key(r.date);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    const keys = [...groups.keys()].sort();
    const xLabel = s.res === "1M" ? fmtMonth : s.res === "1y" ? x => String(new Date(x + 43200000).getUTCFullYear()) : x => `Week of ${fmtDate(x)}`;
    const line = (t, fn, unit, extra = {}) => ({ name: t.label, colour: t.colour, type: "line", width: 1.6, unit, decimals: unit === "%" ? 0 : 2,
      data: keys.map(g => [parisMidnight(g), fn(groups.get(g), t.k)]).filter(p => p.at(1) != null), ...extra });
    const shown = TECHS.filter(t => ["solar", "wind_onshore", "wind_offshore", "lignite", "gas"].includes(t.k));
    this.ratePanel.setTitle("Capture rate by technology", `${fmtPeriod(from, s.to)} · % of the baseload price`);
    this.ratePanel.render({
      xType: "time", xLabel, xHeader: "Period", yName: "%", source: BOTH,
      series: shown.map(t => line(t, rateOf, "%", { width: t.k === "solar" ? 2.4 : 1.6 })),
      notes: ["Each point is the output-weighted price over the period divided by the average baseload price. Above 100% means the technology ran mostly in dearer hours."]
    });
    this.pricePanel.setTitle("Capture price and baseload", `${fmtPeriod(from, s.to)} · €/MWh`);
    this.pricePanel.render({
      xType: "time", xLabel, xHeader: "Period", yName: "€/MWh", zeroLine: true, source: BOTH,
      series: [
        { name: "Baseload", colour: "--s-avg", type: "line", dashed: true, width: 1.6, unit: "€/MWh", decimals: 2, data: keys.map(g => [parisMidnight(g), baseOf(groups.get(g))]) },
        ...shown.map(t => line(t, captureOf, "€/MWh"))
      ]
    });
  }
}

// ---------- Residual Demand ----------
export class DeResidual extends Base {
  constructor(root) {
    super(root, "prices/residual", { preset: "last90" });
    root.innerHTML = `
      ${heroHtml("German residual demand", "and prices.", "Residual demand is the demand left for other plants after wind and solar. The lower it is, the more often cheap renewables set the price.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.dayPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Residual demand", size: "tall", overview: true, source: BOTH });
    this.bandPanel = new ChartPanel(root.querySelector("[data-b]"), { title: "Price by residual demand", size: "short", source: BOTH });
    this.panels = [this.dayPanel, this.bandPanel];
  }

  async render(id) {
    const s = this.state;
    const from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    const got = await Promise.all([getHourly(from, s.to), getCaptureDaily()]);
    if (id !== this.renderId) return;
    const rows = got.at(0).filter(r => r.residual != null);
    const table = got.at(1);
    if (rows.length < 24) throw new Error("not enough hourly data in this period yet");
    const priced = rows.filter(r => r.de != null);
    const lo = rows.reduce((m, r) => (!m || r.residual < m.residual ? r : m), null);
    const hi = rows.reduce((m, r) => (!m || r.residual > m.residual ? r : m), null);
    const sorted = [...priced].sort((a, b) => a.residual - b.residual);
    const q = Math.max(1, Math.round(sorted.length / 4));
    const lowQ = meanOf(sorted.slice(0, q).map(r => r.de));
    const highQ = meanOf(sorted.slice(-q).map(r => r.de));
    const avgRes = meanOf(rows.map(r => r.residual));
    const share = pct(meanOf(rows.map(r => r.load - r.residual)), meanOf(rows.map(r => r.load)));
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card("Average residual demand", GWs(avgRes), `Wind and solar covered ${fmtNumber(share, 1)}% of demand`, " accent"),
      card("Lowest hour", GWs(lo.residual), fmtDate(lo.t)),
      card("Highest hour", GWs(hi.residual), fmtDate(hi.t)),
      card("Price, lowest quarter", lowQ == null ? "–" : EUR(lowQ), "Hours with the least residual demand"),
      card("Price, highest quarter", highQ == null ? "–" : EUR(highQ), "Hours with the most residual demand")
    ]);
    let text = `German residual demand, the demand left after wind and solar, averaged ${GWs(avgRes)} ${fmtFromTo(from, s.to)}, ranging from ${GWs(lo.residual)} to ${GWs(hi.residual)}.`;
    if (lowQ != null && highQ != null) text += ` Day-ahead prices averaged ${EUR(lowQ)} in the quarter of hours with the lowest residual demand, against ${EUR(highQ)} in the highest quarter.`;
    this.headline.textContent = text;
    const days = dateRange(from, s.to).map(d => table.byDate.get(d)).filter(r => r && r.res_mean != null);
    const ser = (name, col, colour, width, extra = {}) => ({ name, colour, type: "line", width, symbols: false, unit: "GW", decimals: 1, data: days.map(r => [parisMidnight(r.date), r[col] / 1000]), ...extra });
    this.dayPanel.setTitle("Daily residual demand and baseload price", `${fmtPeriod(from, s.to)} · GW (left), €/MWh (right)`);
    this.dayPanel.render({
      xType: "time", xLabel: fmtDate, xHeader: "Date", yName: "GW", source: BOTH,
      yAxis2: { name: "€/MWh", format: v => fmtNumber(v, 0) },
      series: [
        ser("Lowest hour", "res_min", "--s-avg", 1, { dashed: true }),
        ser("Highest hour", "res_max", "--s-avg", 1, { dashed: true }),
        ser("Average", "res_mean", "--s-actual", 2.4),
        { name: "Baseload price", colour: "--s-ly", type: "line", yAxis: 1, width: 1.4, symbols: false, unit: "€/MWh", decimals: 2, data: days.filter(r => r.base != null).map(r => [parisMidnight(r.date), r.base]) }
      ],
      notes: ["Residual demand is SMARD's residual load: grid load minus wind and solar output."]
    });
    const step = 5000;
    const minB = Math.floor(Math.min(...priced.map(r => r.residual)) / step);
    const maxB = Math.floor(Math.max(...priced.map(r => r.residual)) / step);
    const bands = [];
    for (let b = minB; b <= maxB; b++) {
      const list = priced.filter(r => Math.floor(r.residual / step) === b);
      if (list.length) bands.push({ label: `${fmtNumber(b / 0.2, 0)}–${fmtNumber((b + 1) / 0.2, 0)} GW`, list });
    }
    this.bandPanel.setTitle("Average price by residual demand", `${fmtPeriod(from, s.to)} · €/MWh in 5 GW bands; line = share of hours (right)`);
    this.bandPanel.render({
      xType: "category", categories: bands.map(b => b.label), xLabel: x => x, xHeader: "Residual demand", yName: "€/MWh", zeroLine: true, source: BOTH,
      yAxis2: { name: "% of hours", format: v => fmtNumber(v, 0) },
      series: [
        { name: "Average price", colour: "--s-actual", type: "bar", barWidth: 18, unit: "€/MWh", decimals: 2, avg: false, data: bands.map((b, i) => [i, meanOf(b.list.map(r => r.de))]) },
        { name: "Share of hours", colour: "--s-ly", type: "line", yAxis: 1, width: 1.6, unit: "%", decimals: 1, avg: false, data: bands.map((b, i) => [i, pct(b.list.length, priced.length)]) }
      ]
    });
  }
}
