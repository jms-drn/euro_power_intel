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
        const ch = a != null && b ? pct(a - b, b) : 
