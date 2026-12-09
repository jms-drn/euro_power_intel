// Germany: Generation (Today, Explorer). SMARD hourly generation by fuel
// for Germany's control area since 2015. Nuclear ends on 15 Apr 2023, when
// the last three reactors closed (SMARD kept publishing zeros until 2024).
// Pumped-storage pumping is shown below zero.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card } from "./market-common.js";
import { fmtByUnit } from "./market-data.js";
import { TimeExplorer } from "./time-explorer.js";
import { HOUR, addDays, dateKey, fmtDateTime, fmtLongDate, fmtNumber, fmtPct, fmtPeriod, fmtTime, heroHtml, parisMidnight, todayParis, writeHash } from "./util.js";
import { DE_FIRST, DE_FUELS, SMARD, getMixDaily, getMixRaw } from "./de-data.js";
import { GW, cards, headlineBlock, meanOf, mul, pct, wireHeadline } from "./es-common.js";

export const NUCLEAR_END = "2023-04-16";
export const GROUPS = {
  total: DE_FUELS.map(f => f.value),
  ren: ["wind_onshore", "wind_offshore", "solar", "biomass", "hydro", "other_renewable"],
  vre: ["wind_onshore", "wind_offshore", "solar"],
  wind: ["wind_onshore", "wind_offshore"],
  fossil: ["lignite", "hard_coal", "gas", "other_conventional"],
  coal: ["lignite", "hard_coal"]
};
const LABELS = {
  total: "Total generation", ren: "Renewables", vre: "Wind and solar", wind: "Wind (onshore and offshore)",
  fossil: "Fossil (lignite, coal, gas, other)", coal: "Coal (lignite and hard coal)", pump: "Pumped-storage pumping"
};
export const fuelName = k => LABELS[k] || (DE_FUELS.find(f => f.value === k) || {}).label || k;
const dayOf = r => r.date || dateKey(r.t);

// One fuel's output (MW); nuclear is blank after the last reactors closed.
export function fuelVal(r, f) {
  if (f === "nuclear" && dayOf(r) >= NUCLEAR_END) return null;
  return r[f] ?? null;
}
// A fuel or a group of fuels (MW); "pump" is pumping consumption.
export function groupVal(r, k) {
  if (k === "pump") return r.pump_load ?? null;
  const set = GROUPS[k];
  if (!set) return fuelVal(r, k);
  let s = 0;
  let n = 0;
  for (const f of set) {
    const v = fuelVal(r, f);
    if (v != null) { s += v; n += 1; }
  }
  return n ? s : null;
}
export const shareOf = (r, k) => { const t = groupVal(r, "total"); const v = groupVal(r, k); return v != null && t ? pct(v, t) : null; };
const shareRows = (rows, k) => pct(rows.reduce((s, r) => s + (groupVal(r, k) || 0), 0), rows.reduce((s, r) => s + (groupVal(r, "total") || 0), 0));

export class DeGenToday {
  constructor(root) {
    this.root = root;
    this.writesHash = true;
    this.state = { days: "2" };
    root.innerHTML = `
      ${heroHtml("German generation,", "right now.", "Hourly output by fuel from the Bundesnetzagentur's SMARD platform, today so far against the same hours on the same weekday last year. Pumped-storage pumping is shown below zero.")}
      <div class="toolbar"><label class="field"><span>Chart shows</span><select data-days><option value="2">Yesterday and today</option><option value="7">Last 7 days</option><option value="14">Last 14 days</option></select></label></div>
      ${headlineBlock()}
      <div data-cards></div>
      <div data-chart></div>`;
    this.headline = wireHeadline(root);
    root.querySelector("[data-days]").addEventListener("change", e => { this.state.days = e.target.value; this.activate(); });
    this.panel = new ChartPanel(root.querySelector("[data-chart]"), { title: "Generation mix", size: "tall", source: SMARD });
  }

  setParams(p) { if (p.has("days")) this.state.days = p.get("days"); }

  async activate() {
    writeHash("generation/today", this.state);
    this.root.querySelector("[data-days]").value = this.state.days;
    try {
      const today = todayParis();
      const from = addDays(today, 1 - Number(this.state.days));
      const rows = (await getMixRaw(addDays(from, -1), today)).filter(r => r.wind_onshore != null);
      if (!rows.length) throw new Error("no generation data yet");
      const last = rows.at(-1);
      const day = dateKey(last.t);
      const offset = last.t - parisMidnight(day);
      const lyDay = addDays(day, -364);
      const ly = (await getMixRaw(lyDay, lyDay)).filter(r => r.wind_onshore != null && r.t - parisMidnight(lyDay) <= offset);
      const now = rows.filter(r => dateKey(r.t) === day);
      const label = day === today ? "today" : "on " + fmtLongDate(day);
      const changes = [];
      const fuelCard = k => {
        const a = meanOf(now.map(r => groupVal(r, k)));
        const b = meanOf(ly.map(r => groupVal(r, k)));
        const ch = a != null && b ? pct(a - b, b) : null;
        if (ch != null && Math.max(a, b) >= 1000) changes.push({ k, a, b, ch });
        return card(fuelName(k).replace(" (onshore and offshore)", ""), GW(a), b != null ? `${fmtPct(ch, 0)} vs ${GW(b)} last year` : "");
      };
      const ren = shareRows(now, "ren");
      const renLy = ly.length ? shareRows(ly, "ren") : null;
      const pp = ren != null && renLy != null ? `${ren - renLy >= 0 ? "+" : "−"}${fmtNumber(Math.abs(ren - renLy), 1)} pp vs last year` : "";
      this.root.querySelector("[data-cards]").innerHTML = cards([
        fuelCard("wind"), fuelCard("solar"), fuelCard("lignite"), fuelCard("gas"),
        card("Renewable share", ren != null ? fmtNumber(ren, 1) + "%" : "–", pp, " accent")
      ]);
      changes.sort((x, y) => Math.abs(y.ch) - Math.abs(x.ch));
      const top = changes.at(0);
      let text = top ? `German ${fuelName(top.k).replace(" (onshore and offshore)", "").toLowerCase()} output averaged ${GW(top.a)} ${label} to ${fmtTime(last.t + HOUR)}, ${fmtNumber(Math.abs(top.ch), 0)}% ${top.ch >= 0 ? "above" : "below"} the same hours on the same weekday last year (${GW(top.b)}).` : "";
      if (ren != null) text += ` Renewables supplied ${fmtNumber(ren, 1)}% of generation${renLy != null ? `, against ${fmtNumber(renLy, 1)}% a year earlier` : ""}.`;
      this.headline.textContent = text.trim();
      const start = parisMidnight(from);
      const shown = rows.filter(r => r.t >= start);
      const used = DE_FUELS.filter(f => shown.some(r => (fuelVal(r, f.value) || 0) > 0));
      const series = used.map(f => ({ name: f.label, colour: f.colour, type: "line", stack: "mix", unit: "GW", decimals: 2, width: 0.6, areaOpacity: 0.85, symbols: false, data: shown.map(r => [r.t, (fuelVal(r, f.value) || 0) / 1000]) }));
      if (shown.some(r => r.pump_load)) series.push({ name: "Pumping", colour: "--s-ly", type: "line", stack: "pump", unit: "GW", decimals: 2, width: 0.6, areaOpacity: 0.6, symbols: false, data: shown.map(r => [r.t, -(r.pump_load || 0) / 1000]) });
      this.panel.setTitle("Generation by fuel, every hour", `${fmtPeriod(from, today)} · GW, stacked`);
      this.panel.render({
        xType: "time", xLabel: fmtDateTime, yName: "GW", source: SMARD, zeroLine: true,
        markAreas: [{ from: parisMidnight(today), to: parisMidnight(addDays(today, 1)), label: "Today", colour: "--today" }],
        series,
        notes: ["SMARD's latest hours are usually about two hours old. Pumped storage above zero is output; pumping (consumption) is below zero."]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `Generation data could not be loaded (${error.message}).`;
    }
  }

  refreshTheme() { this.panel.refreshTheme(); }
}

export function deGenExplorer(root) {
  return new TimeExplorer(root, {
    key: "de/generation/explorer",
    hero: ["Explore German generation,", "since 2015.", "Hourly output by fuel from SMARD at any resolution from an hour to a year, against last year, the average and range of earlier years, a chosen year or another fuel."],
    firstDate: DE_FIRST, source: SMARD, fine: "1h", resolutions: ["1h", "1d", "1w", "1M", "1y"],
    subjects: [
      ...["wind", "vre", "ren", "fossil", "coal", "total"].map(k => ({ value: k, label: fuelName(k) })),
      ...DE_FUELS.map(f => ({ value: f.value, label: f.value === "nuclear" ? "Nuclear (to 15 Apr 2023)" : f.label, colour: f.colour })),
      { value: "pump", label: fuelName("pump") }
    ],
    subjectLabel: "Fuel", compareSubjects: true, compareLabel: "Another fuel…",
    measures: {
      mean: { label: "Average output", short: "average output", unit: "GW", scale: 1000, decimals: 2, agg: "mean", daily: (r, k) => groupVal(r, k) },
      share: { label: "Share of generation", short: "share of generation", unit: "%", decimals: 1, agg: "mean", daily: (r, k) => (k === "pump" ? null : shareOf(r, k)) },
      energy: { label: "Energy (GWh)", short: "energy", unit: "GWh", decimals: 0, agg: "sum", intraday: false, daily: (r, k) => { const v = groupVal(r, k); return v == null ? null : mul(v, 24) / 1000; } }
    },
    defaults: { measure: "mean", subject: "wind", preset: "last30", res: "1d" },
    loadDaily: getMixDaily,
    loadRaw: async (k, from, to, measure) => (await getMixRaw(from, to)).filter(r => r.wind_onshore != null)
      .map(r => ({ t: r.t, min: 60, v: measure === "share" ? (k === "pump" ? null : shareOf(r, k)) : groupVal(r, k) })),
    hasQuarters: () => false,
    fmt: (v, m) => fmtByUnit(v, m),
    sentenceSubject: (m, subj) => `German ${subj.replace(" (onshore and offshore)", "").replace(" (to 15 Apr 2023)", "").toLowerCase()} ${m.short}`,
    notes: () => ["SMARD hourly generation for Germany's control area. Total generation includes pumped-storage output but not pumping. Renewables: wind, solar, biomass, hydro and other renewables. Nuclear ends on 15 Apr 2023. Daily energy uses the day's average output over 24 hours."]
  });
}
