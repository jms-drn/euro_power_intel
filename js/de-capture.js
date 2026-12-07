// Germany Prices: Capture Prices and Residual Demand.
// Capture price: the day-ahead price weighted by a technology's hourly
// output (data/de/daily/capture.csv, built by scripts/de_hourly.py).
// Capture rate: capture price as a share of the baseload price.
// Residual demand: demand minus wind and solar (SMARD).
// Only days with both prices and generation count, so today and tomorrow
// (priced, but SMARD's generation not yet complete) are left out.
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
// A day counts only when it has a baseload price and a full day of generation.
const complete = r => r && r.base != null && r.gen_wind != null;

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
    const days = dateRange(from, s.to).map(d => table.byDate.get(d)).filter(complete);
    if (!days.length) throw new Error("no capture data in this period yet");
    const to = days.at(-1).date;
    const ly = dateRange(addDays(from, -364), addDays(to, -364)).map(d => table.byDate.get(d)).filter(complete);
    const rateCard = (k, label) => {
      const c = captureOf(days, k);
      const r = rateOf(days, k);
      const rl = rateOf(ly, k);
      return
