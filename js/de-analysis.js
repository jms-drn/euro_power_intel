// Germany Prices: Mix & Price and Negative Prices, from the hourly market
// file (data/de/hourly): the German day-ahead price averaged to the hour,
// with SMARD's demand and generation in the same hour.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card, periodHtml } from "./market-common.js";
import { addDays, dateKey, fmtDate, fmtFromTo, fmtNumber, fmtPeriod, fmtTime, heroHtml, todayParis } from "./util.js";
import { BOTH, DE_FUELS, ENTSOE, PRICE_FIRST, getHourly, vreOf } from "./de-data.js";
import { Base, EUR, cards, headlineBlock, meanOf, pct } from "./es-common.js";

const cap = s => s.at(0).toUpperCase() + s.slice(1);
const GWs = v => (v == null ? "–" : fmtNumber(v / 1000, 1) + " GW");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PRICE_BANDS = [[-Infinity, 0, "Below 0"], [0, 25, "0–25"], [25, 50, "25–50"], [50, 75, "50–75"], [75, 100, "75–100"],
  [100, 150, "100–150"], [150, 200, "150–200"], [200, 300, "200–300"], [300, Infinity, "300 and above"]];
const SHARE_BANDS = [0, 10, 20, 30, 40, 50, 60, 70, 80];

// ---------- Mix & Price ----------
export class DeMixPrice extends Base {
  constructor(root) {
    super(root, "prices/mix", { preset: "last90" });
    root.innerHTML = `
      ${heroHtml("German prices", "and the generation mix.", "What was generating when German day-ahead prices were high or low, and how prices moved with the share of demand covered by wind and solar. Hourly prices with SMARD's hourly generation.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.mixPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Mix by price", size: "tall", source: BOTH });
    this.sharePanel = new ChartPanel(root.querySelector("[data-b]"), { title: "Price by share", size: "short", source: BOTH });
    this.panels = [this.mixPanel, this.sharePanel];
  }

  async render(id) {
    const s = this.state;
    const rows = (await getHourly(s.from < PRICE_FIRST ? PRICE_FIRST : s.from, s.to)).filter(r => r.de != null && r.load);
    if (id !== this.renderId) return;
    if (rows.length < 24) throw new Error("not enough hourly data in this period yet");
    const share = r => pct(vreOf(r), r.load);
    const avgP = list => meanOf(list.map(r => r.de));
    const high = rows.filter(r => share(r) >= 50);
    const lowS = rows.filter(r => share(r) < 20);
    const sorted = [...rows].sort((a, b) => a.de - b.de);
    const tenth = Math.max(1, Math.round(rows.length / 10));
    const cheap = sorted.slice(0, tenth);
    const dear = sorted.slice(-tenth);
    const fuelAvg = (list, f) => meanOf(list.map(r => r[f]));
    const shareOfHours = list => fmtNumber(pct(list.length, rows.length), 1) + "% of hours";
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card("Average price", EUR(avgP(rows)), fmtNumber(rows.length, 0) + " hours", " accent"),
      card("Wind and solar ≥ half of demand", high.length ? EUR(avgP(high)) : "–", shareOfHours(high)),
      card("Wind and solar < a fifth", lowS.length ? EUR(avgP(lowS)) : "–", shareOfHours(lowS)),
      card("Dearest tenth of hours", EUR(avgP(dear)), `Gas ${GWs(fuelAvg(dear, "gas"))}, lignite ${GWs(fuelAvg(dear, "lignite"))}`),
      card("Cheapest tenth of hours", EUR(avgP(cheap)), `Wind and solar ${GWs(meanOf(cheap.map(vreOf)))}`)
    ]);
    let text = `${cap(fmtFromTo(s.from, s.to))}, German day-ahead prices averaged ${EUR(avgP(rows))}`;
    if (high.length && lowS.length) text += `: ${EUR(avgP(high))} when wind and solar covered at least half of demand, against ${EUR(avgP(lowS))} when they covered less than a fifth`;
    text += `. Gas plants ran at ${GWs(fuelAvg(dear, "gas"))} on average in the dearest tenth of hours and ${GWs(fuelAvg(cheap, "gas"))} in the cheapest.`;
    this.headline.textContent = text;
    // Average output by fuel in each price band.
    const bands = PRICE_BANDS.map(b => ({ label: b.at(2), list: rows.filter(r => r.de >= b.at(0) && r.de < b.at(1)) })).filter(b => b.list.length);
    const used = DE_FUELS.filter(f => rows.some(r => (r[f.value] || 0) > 0));
    this.mixPanel.setTitle("Average generation by price band", `${fmtPeriod(s.from, s.to)} · GW, stacked; line = share of hours (right)`);
    this.mixPanel.render({
      xType: "category", categories: bands.map(b => b.label + " €/MWh"), xLabel: x => x, xHeader: "Price band", yName: "GW", source: BOTH,
      yAxis2: { name: "% of hours", format: v => fmtNumber(v, 0) },
      series: [
        ...used.map(f => ({ name: f.label, colour: f.colour, type: "bar", stack: "mix", unit: "GW", decimals: 1, avg: false, data: bands.map((b, i) => [i, (fuelAvg(b.list, f.value) || 0) / 1000]) })),
        { name: "Share of hours", colour: "--s-ly", type: "line", yAxis: 1, width: 1.6, unit: "%", decimals: 1, avg: false, data: bands.map((b, i) => [i, pct(b.list.length, rows.length)]) }
      ],
      notes: ["Each bar is the average output in the hours whose price fell in that band. Prices from Oct 2025 are 15-minute prices averaged to the hour."]
    });
    const sb = SHARE_BANDS.map((lo, i) => {
      const hi = SHARE_BANDS.at(i + 1) ?? Infinity;
      return { label: hi === Infinity ? lo + "% and above" : lo + "–" + hi + "%", list: rows.filter(r => share(r) >= lo && share(r) < hi) };
    }).filter(b => b.list.length);
    this.sharePanel.setTitle("Average price by wind and solar share of demand", `${fmtPeriod(s.from, s.to)} · €/MWh; line = share of hours (right)`);
    this.sharePanel.render({
      xType: "category", categories: sb.map(b => b.label), xLabel: x => x, xHeader: "Wind and solar share", yName: "€/MWh", zeroLine: true, source: BOTH,
      yAxis2: { name: "% of hours", format: v => fmtNumber(v, 0) },
      series: [
        { name: "Average price", colour: "--s-actual", type: "bar", barWidth: 22, unit: "€/MWh", decimals: 2, avg: false, data: sb.map((b, i) => [i, avgP(b.list)]) },
        { name: "Share of hours", colour: "--s-ly", type: "line", yAxis: 1, width: 1.6, unit: "%", decimals: 1, avg: false, data: sb.map((b, i) => [i, pct(b.list.length, rows.length)]) }
      ],
      notes: ["Wind and solar output as a share of demand (grid load) in the same hour."]
    });
  }
}

// ---------- Negative Prices ----------
export class DeNegative extends Base {
  constructor(root) {
    const today = todayParis();
    super(root, "prices/negative", { preset: "custom", from: today.slice(0, 4) + "-01-01", to: today });
    root.innerHTML = `
      ${heroHtml("Negative German prices,", "hour by hour.", "How many hours the German day-ahead price fell below zero, against earlier years, and at what time of day. From Oct 2025 each 15-minute period counts as a quarter of an hour.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.cumPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Cumulative", size: "tall", source: ENTSOE });
    this.hourPanel = new ChartPanel(root.querySelector("[data-b]"), { title: "By hour", size: "short", source: ENTSOE });
    this.panels = [this.cumPanel, this.hourPanel];
  }

  async render(id) {
    const s = this.state;
    const today = todayParis();
    const to = s.to > addDays(today, 1) ? addDays(today, 1) : s.to;
    const from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    const y1 = Number(to.slice(0, 4));
    const y0 = Math.max(2015, y1 - 5);
    const all = (await getHourly(y0 + "-01-01", to)).filter(r => r.de != null);
    if (id !== this.renderId) return;
    const back = (d, k) => String(Number(d.slice(0, 4)) - k) + (d.slice(4) === "-02-29" ? "-02-28" : d.slice(4));
    const inSpan = (a, b) => all.filter(r => { const d = dateKey(r.t); return d >= a && d <= b; });
    const neg = list => list.reduce((x, r) => x + (r.de_neg || 0), 0);
    const now = inSpan(from, to);
    if (!now.length) throw new Error("no prices in this period");
    const last = inSpan(back(from, 1), back(to, 1));
    const negDays = new Set(now.filter(r => r.de_neg > 0).map(r => dateKey(r.t))).size;
    const low = now.reduce((m, r) => (!m || r.de < m.de ? r : m), null);
    const zero = now.reduce((x, r) => x + (r.de_zero || 0), 0);
    const hNow = neg(now);
    const hLast = last.length ? neg(last) : null;
    const h = v => fmtNumber(v, v % 1 ? 2 : 0) + " h";
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card("Hours below zero", h(hNow), fmtPeriod(from, to), " accent"),
      card("Same dates last year", hLast == null ? "–" : h(hLast), hLast == null ? "" : `${hNow - hLast >= 0 ? "+" : "−"}${fmtNumber(Math.abs(hNow - hLast), 2)} h`),
      card("Days with negative prices", fmtNumber(negDays, 0), `of ${fmtNumber(new Set(now.map(r => dateKey(r.t))).size, 0)} days`),
      card("Lowest hourly price", EUR(low.de), `${fmtDate(low.t)} at ${fmtTime(low.t)}`),
      card("Hours at exactly zero", h(zero), "Not counted as negative")
    ]);
    let text = `German day-ahead prices were below zero for ${h(hNow).replace(" h", " hours")} ${fmtFromTo(from, to)}`;
    if (hLast != null) text += hNow === hLast ? ", the same as on the same dates last year" : `, ${hNow > hLast ? "up" : "down"} from ${h(hLast).replace(" h", " hours")} on the same dates last year`;
    text += `. The lowest hourly price was ${EUR(low.de)} on ${fmtDate(low.t)}.`;
    this.headline.textContent = text;
    // Cumulative negative hours through each year.
    const days = [];
    for (let d = "2024-01-01"; d <= "2024-12-31"; d = addDays(d, 1)) days.push(d.slice(5));
    const series = [];
    for (let y = y0; y <= y1; y++) {
      const byDay = new Map();
      for (const r of all) {
        const d = dateKey(r.t);
        if (d.startsWith(y + "-")) byDay.set(d.slice(5), (byDay.get(d.slice(5)) || 0) + (r.de_neg || 0));
      }
      let run = 0;
      const data = [];
      days.forEach((md, i) => {
        const d = y + "-" + md;
        if (d > to || (md === "02-29" && !byDay.has(md) && y % 4)) return;
        run += byDay.get(md) || 0;
        data.push([i, run]);
      });
      series.push({ name: String(y), colour: y === y1 ? "--s-actual" : y === y1 - 1 ? "--s-ly" : "--s-avg", type: "line", width: y === y1 ? 2.6 : y === y1 - 1 ? 1.8 : 1, symbols: false, unit: "h", decimals: 2, avg: false, data });
    }
    this.cumPanel.setTitle("Hours below zero so far each year", `${y0}–${y1} · cumulative hours`);
    this.cumPanel.render({
      xType: "category", categories: days.map(md => Number(md.slice(3)) + " " + MONTHS.at(Number(md.slice(0, 2)) - 1)), xLabel: x => x, xHeader: "Date", yName: "hours", source: ENTSOE, series,
      notes: ["From Oct 2025 each negative 15-minute period counts as a quarter of an hour."]
    });
    const byHour = list => { const a = new Array(24).fill(0); for (const r of list) a[Number(fmtTime(r.t).slice(0, 2))] += r.de_neg || 0; return a; };
    const hn = byHour(now);
    const hl = byHour(last);
    this.hourPanel.setTitle("Hours below zero by time of day", `${fmtPeriod(from, to)} against the same dates last year · hours, Berlin time`);
    this.hourPanel.render({
      xType: "category", categories: hn.map((v, i) => String(i).padStart(2, "0") + ":00"), xLabel: x => x, xHeader: "Hour starting", yName: "hours", source: ENTSOE,
      series: [
        { name: "Last year", colour: "--s-ly", type: "bar", barWidth: 8, unit: "h", decimals: 2, avg: false, data: hl.map((v, i) => [i, v]) },
        { name: "This period", colour: "--s-actual", type: "bar", barWidth: 8, unit: "h", decimals: 2, avg: false, data: hn.map((v, i) => [i, v]) }
      ]
    });
  }
}
