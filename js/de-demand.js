// Germany: Demand (Today, Explorer, By TSO area). SMARD hourly grid load for
// Germany's control area, residual load (load minus wind and solar) and the
// four TSO areas. The areas add up to the national figure in recent years;
// in earlier years SMARD's area figures differ from it by up to about 3%.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { bindPeriod, card, periodHtml } from "./market-common.js";
import { fmtByUnit } from "./market-data.js";
import { TimeExplorer } from "./time-explorer.js";
import { HOUR, addDays, dateKey, dateRange, fmtDateTime, fmtFromTo, fmtLongDate, fmtNumber, fmtPct, fmtPeriod, fmtTime, heroHtml, parisMidnight, todayParis, writeHash } from "./util.js";
import { DE_FIRST, SMARD, TSOS, getDemandDaily, getDemandRaw } from "./de-data.js";
import { GW, cards, headlineBlock, meanOf, pct, wireHeadline } from "./es-common.js";

const DAY364 = 31449600000;
const TSO_NOTE = "The four areas add up to Germany's total in recent years; in earlier years SMARD's area figures differ from it by up to about 3%.";
const pp = (a, b) => (a != null && b != null ? `${a - b >= 0 ? "+" : "−"}${fmtNumber(Math.abs(a - b), 1)} pp on last year` : "");

export class DeDemandToday {
  constructor(root) {
    this.root = root;
    this.writesHash = true;
    this.state = { days: "2" };
    root.innerHTML = `
      ${heroHtml("German demand,", "right now.", "Hourly grid load for Germany from the Bundesnetzagentur's SMARD platform, against the same weekday last year, with residual load: the demand left after wind and solar.")}
      <div class="toolbar"><label class="field"><span>Chart shows</span><select data-days><option value="2">Yesterday and today</option><option value="7">Last 7 days</option><option value="14">Last 14 days</option></select></label></div>
      ${headlineBlock()}
      <div data-cards></div>
      <div data-chart></div>`;
    this.headline = wireHeadline(root);
    root.querySelector("[data-days]").addEventListener("change", e => { this.state.days = e.target.value; this.activate(); });
    this.panel = new ChartPanel(root.querySelector("[data-chart]"), { title: "Demand", size: "tall", source: SMARD });
  }

  setParams(p) { if (p.has("days")) this.state.days = p.get("days"); }

  async activate() {
    writeHash("demand/today", this.state);
    this.root.querySelector("[data-days]").value = this.state.days;
    try {
      const today = todayParis();
      const from = addDays(today, 1 - Number(this.state.days));
      const rows = (await getDemandRaw(addDays(from, -1), today)).filter(r => r.load != null);
      if (!rows.length) throw new Error("no demand data yet");
      const last = rows.at(-1);
      const day = dateKey(last.t);
      const offset = last.t - parisMidnight(day);
      const lyDay = addDays(day, -364);
      const ly = (await getDemandRaw(addDays(from, -364), addDays(today, -364))).filter(r => r.load != null);
      const dayRows = rows.filter(r => dateKey(r.t) === day);
      const lyRows = ly.filter(r => dateKey(r.t) === lyDay && r.t - parisMidnight(lyDay) <= offset);
      const avgNow = meanOf(dayRows.map(r => r.load));
      const avgLy = meanOf(lyRows.map(r => r.load));
      const change = avgNow != null && avgLy ? pct(avgNow - avgLy, avgLy) : null;
      const peak = dayRows.reduce((m, r) => (!m || r.load > m.load ? r : m), null);
      const resNow = meanOf(dayRows.map(r => r.residual));
      const resLy = meanOf(lyRows.map(r => r.residual));
      const vre = avgNow && resNow != null ? pct(avgNow - resNow, avgNow) : null;
      const vreLy = avgLy && resLy != null ? pct(avgLy - resLy, avgLy) : null;
      const label = day === today ? "today" : "on " + fmtLongDate(day);
      const upTo = fmtTime(last.t + HOUR);
      this.root.querySelector("[data-cards]").innerHTML = cards([
        card("Latest demand", GW(last.load), `Hour from ${fmtTime(last.t)}`, " accent"),
        card(day === today ? "Average so far today" : "Average", GW(avgNow), change != null ? `${fmtPct(change, 1)} on the same hours last year` : ""),
        card(day === today ? "Peak so far today" : "Peak", peak ? GW(peak.load) : "–", peak ? `Hour from ${fmtTime(peak.t)}` : ""),
        card("Residual load", GW(resNow), "Average so far, after wind and solar"),
        card("Wind and solar share", vre != null ? fmtNumber(vre, 1) + "%" : "–", pp(vre, vreLy) || "Of demand so far")
      ]);
      let text = `German demand averaged ${GW(avgNow)} ${label} to ${upTo}`;
      if (change != null) text += `, ${fmtNumber(Math.abs(change), 1)}% ${change >= 0 ? "above" : "below"} the same hours on the same weekday last year`;
      text += ".";
      if (vre != null) text += ` Wind and solar covered ${fmtNumber(vre, 1)}% of it${vreLy != null ? `, against ${fmtNumber(vreLy, 1)}% a year earlier` : ""}.`;
      this.headline.textContent = text;
      const start = parisMidnight(from);
      const shown = rows.filter(r => r.t >= start);
      const line = (name, colour, list, col, shift, width, extra = {}) => ({ name, colour, type: "line", width, unit: "GW", decimals: 2, data: list.filter(r => r[col] != null).map(r => [r.t + shift, r[col] / 1000]), ...extra });
      this.panel.setTitle("Demand every hour", `${fmtPeriod(from, today)} · GW`);
      this.panel.render({
        xType: "time", xLabel: fmtDateTime, yName: "GW", source: SMARD,
        markAreas: [{ from: parisMidnight(today), to: parisMidnight(addDays(today, 1)), label: "Today", colour: "--today" }],
        series: [
          line("Same weekday last year", "--s-ly", ly.filter(r => r.t + DAY364 >= start), "load", DAY364, 1.4),
          line("Residual load", "--s-d1", shown, "residual", 0, 1.6, { dashed: true }),
          line("Demand", "--s-actual", shown, "load", 0, 2.6, { z: 20 })
        ],
        notes: ["Grid load for Germany's control area, hourly, as published by SMARD; the latest hours are usually about two hours old. Residual load is demand minus wind and solar output."]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `Demand data could not be loaded (${error.message}).`;
    }
  }

  refreshTheme() { this.panel.refreshTheme(); }
}

export function deDemandExplorer(root) {
  const col = { load: "mean", residual: "residual_mean" };
  for (const t of TSOS) col[t.value] = t.daily;
  const m = (label, short, fn, extra = {}) => ({ label, short, unit: "GW", scale: 1000, decimals: 2, agg: "mean", daily: fn, ...extra });
  return new TimeExplorer(root, {
    key: "de/demand/explorer",
    hero: ["Explore German demand,", "since 2015.", "Hourly grid load from SMARD at any resolution from an hour to a year, for Germany, its four TSO areas or residual load, against last year, the average and range of earlier years, a chosen year or another series."],
    firstDate: DE_FIRST, source: SMARD, fine: "1h", resolutions: ["1h", "1d", "1w", "1M", "1y"],
    subjects: [
      { value: "load", label: "Demand" }, { value: "residual", label: "Residual load" },
      ...TSOS.map(t => ({ value: t.value, label: t.label + " area" }))
    ],
    subjectLabel: "Series", compareSubjects: true, compareLabel: "Another series…",
    measures: {
      mean: m("Average demand", "demand", (r, k) => r[col[k]] ?? null),
      peak: m("Daily peak", "daily peak", (r, k) => (k === "load" ? r.peak : null), { agg: "max", intraday: false }),
      min: m("Daily minimum", "daily minimum", (r, k) => (k === "load" ? r.minimum : null), { agg: "min", intraday: false }),
      energy: { label: "Energy (GWh)", short: "energy", unit: "GWh", decimals: 0, agg: "sum", intraday: false, daily: (r, k) => (k === "load" ? r.energy_gwh : null) }
    },
    defaults: { measure: "mean", subject: "load", preset: "last30", res: "1d" },
    loadDaily: getDemandDaily,
    loadRaw: async (k, from, to) => (await getDemandRaw(from, to)).map(r => ({ t: r.t, v: r[k], min: r.min })),
    hasQuarters: () => false,
    fmt: (v, mm) => fmtByUnit(v, mm),
    sentenceSubject: (mm, subj) => (subj === "Demand" ? `German ${mm.short}` : `${subj} ${mm.short}`),
    notes: () => ["Grid load for Germany's control area from SMARD, hourly. Daily peak, minimum and energy are for Germany as a whole. Daily figures need at least 20 hours of data. " + TSO_NOTE]
  });
}

export class DeDemandTso {
  constructor(root) {
    this.root = root;
    this.writesHash = true;
    this.state = { preset: "last30", from: "", to: "" };
    root.innerHTML = `
      ${heroHtml("German demand", "by TSO area.", "Grid load in the control areas of Germany's four transmission system operators, from SMARD. The areas are grid regions, not federal states.")}
      <div class="toolbar">${periodHtml(DE_FIRST)}</div>
      ${headlineBlock()}
      <div data-cards></div>
      <div data-chart></div>`;
    this.headline = wireHeadline(root);
    this.period = bindPeriod(root, this.state, () => this.activate());
    this.panel = new ChartPanel(root.querySelector("[data-chart]"), { title: "Demand by TSO area", size: "tall", source: SMARD });
  }

  setParams(p) { for (const k of Object.keys(this.state)) if (p.has(k)) this.state[k] = p.get(k); }

  async activate() {
    if (this.state.preset !== "custom") this.period.apply(); else this.period.sync();
    writeHash("demand/tso", this.state);
    try {
      const from = this.state.from;
      const to = this.state.to < todayParis() ? this.state.to : todayParis();
      const table = await getDemandDaily();
      const days = dateRange(from, to).filter(d => table.byDate.has(d));
      if (!days.length) throw new Error("no data for this period");
      const stats = TSOS.map(t => {
        const cur = [];
        const ref = [];
        for (const d of days) {
          const v = table.byDate.get(d)?.[t.daily];
          if (v == null) continue;
          cur.push(v);
          const w = table.byDate.get(addDays(d, -364))?.[t.daily];
          if (w != null) ref.push([v, w]);
        }
        const mean = meanOf(cur);
        const a = meanOf(ref.map(x => x.at(0)));
        const b = meanOf(ref.map(x => x.at(1)));
        return { ...t, mean, change: ref.length && b ? pct(a - b, b) : null };
      });
      const total = stats.reduce((s, x) => s + (x.mean || 0), 0);
      for (const x of stats) x.share = total ? pct(x.mean || 0, total) : null;
      const totalCur = meanOf(days.map(d => table.byDate.get(d).mean).filter(v => v != null));
      this.root.querySelector("[data-cards]").innerHTML = cards([
        card("Germany", GW(totalCur), "Average demand, national figure", " accent"),
        ...stats.map(x => card(x.label, GW(x.mean), `${x.share != null ? fmtNumber(x.share, 1) + "% of the four areas" : ""}${x.change != null ? " · " + fmtPct(x.change, 1) + " on last year" : ""}`))
      ]);
      const big = [...stats].sort((p, q) => (q.share || 0) - (p.share || 0)).at(0);
      const moved = stats.filter(x => x.change != null).sort((p, q) => Math.abs(q.change) - Math.abs(p.change)).at(0);
      let text = `${big.label}'s area took the largest share of German demand ${fmtFromTo(from, to)}, ${fmtNumber(big.share, 1)}% (${GW(big.mean)} on average).`;
      if (moved) text += ` Demand in ${moved.label}'s area changed most on a year earlier, ${moved.change >= 0 ? "up" : "down"} ${fmtNumber(Math.abs(moved.change), 1)}%.`;
      this.headline.textContent = text;
      this.panel.setTitle("Average daily demand by TSO area", `${fmtPeriod(from, to)} · GW, stacked`);
      this.panel.render({
        xType: "time", xLabel: x => fmtLongDate(dateKey(x)), yName: "GW", source: SMARD,
        series: TSOS.map(t => ({
          name: t.label, colour: t.colour, type: "line", stack: "tso", unit: "GW", decimals: 2, width: 0.6, areaOpacity: 0.8, symbols: false,
          data: days.filter(d => table.byDate.get(d)?.[t.daily] != null).map(d => [parisMidnight(d), table.byDate.get(d)?.[t.daily] / 1000])
        })),
        notes: ["Shares are of the four areas' combined total. Changes on last year compare the same weekdays 364 days earlier, for days with data in both years. " + TSO_NOTE]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `The data could not be loaded (${error.message}).`;
    }
  }

  refreshTheme() { this.panel.refreshTheme(); }
}
