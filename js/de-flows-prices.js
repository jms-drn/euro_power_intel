// Germany Flows: Flows and prices. Hourly physical flow on each border
// against the day-ahead price gap (Germany minus neighbour). Borders with a
// day-ahead price on the site: FR, NL, BE, AT, CH, CZ, PL, DK1. DK2, SE4
// and NO2 are left out (no prices stored for those zones yet).
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card, periodHtml } from "./market-common.js";
import { toHours } from "./market-data.js";
import { addDays, cssVar, fmtDateTime, fmtFromTo, fmtNumber, fmtPeriod, heroHtml, parisMidnight, todayParis } from "./util.js";
import { PRICE_FIRST, getHourly, getZonePrices, partnerFrom } from "./de-data.js";
import { DE_BORDERS, FLOW_SRC, borderOf, getDeFlowsRaw, netOf } from "./de-flows-data.js";
import { Base, cards, headlineBlock, meanOf, mul, pct, selectHtml } from "./es-common.js";

const SRC = "ENTSO-E Transparency Platform (prices and physical flows)";
const PRICED = ["FR", "NL", "BE", "AT", "CH", "CZ", "PL", "DK1"];
const gw = mw => `${fmtNumber(Math.abs(mw) / 1000, mw && Math.abs(mw) < 1000 ? 2 : 1)} GW`;
const cap = s => s.at(0).toUpperCase() + s.slice(1);

export class DeFlowsPrices extends Base {
  constructor(root) {
    super(root, "flows/prices", { preset: "last90", border: "FR" });
    root.innerHTML = `
      ${heroHtml("Flows and", "price gaps.", "Hourly physical flow on each German border against the day-ahead price gap (Germany minus neighbour): average flow by price-gap band, every hour as a point, and how often power flowed from the dearer to the cheaper market.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}
        ${selectHtml("border", "Border", PRICED.map(z => [z, borderOf(z).name]))}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.bandPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Flow by price gap", size: "short", source: SRC });
    this.scatterPanel = new ChartPanel(root.querySelector("[data-b]"), { title: "Every hour", size: "short", source: SRC });
    this.panels = [this.bandPanel, this.scatterPanel];
  }

  async render(id) {
    const s = this.state;
    const to = s.to > todayParis() ? todayParis() : s.to;
    let from = s.from < PRICE_FIRST ? PRICE_FIRST : s.from;
    let note = "";
    if ((parisMidnight(to) - parisMidnight(from)) / 86400000 > 730) { from = addDays(to, -729); note = " Periods are limited to two years on this tab."; }
    const got = await Promise.all([getHourly(from, to), getDeFlowsRaw(from, to), ...PRICED.map(z => getZonePrices(z, from, to))]);
    if (id !== this.renderId) return;
    const deH = new Map(got.at(0).filter(r => r.de != null).map(r => [r.t, r.de]));
    const flows = new Map(got.at(1).map(r => [r.t, r]));
    const stats = PRICED.map((z, i) => {
      const nb = new Map(toHours(got.at(i + 2)).map(p => [p.t, p.v]));
      const pairs = [];
      for (const entry of nb) {
        const t = entry.at(0);
        const a = deH.get(t);
        const r = flows.get(t);
        const n = r ? netOf(r, z) : null;
        if (a == null || n == null) continue;
        pairs.push({ t, spread: a - entry.at(1), net: n });
      }
      const priced = pairs.filter(p => Math.abs(p.spread) >= 1);
      // Against the price gap: Germany dearer but exporting, or cheaper but importing.
      const against = priced.filter(p => (p.spread > 0 && p.net > 100) || (p.spread < 0 && p.net < -100));
      return { z, pairs, priced: priced.length, against: against.length, pct: priced.length ? pct(against.length, priced.length) : null,
        cheapExp: meanOf(pairs.filter(p => p.spread <= -1).map(p => p.net)), dearNet: meanOf(pairs.filter(p => p.spread >= 1).map(p => p.net)) };
    });
    const sel = stats.find(x => x.z === s.border);
    if (!sel || !sel.pairs.length) throw new Error("no hours with both prices and flows on this border in this period");
    const name = borderOf(s.border).name;
    const flowText = v => (v < 0 ? gw(v) + " of imports" : gw(v) + " of exports");
    const cheap = sel.cheapExp == null ? "" : ` When Germany was cheaper, the net flow averaged ${flowText(sel.cheapExp)}.`;
    const dear = sel.dearNet == null ? "" : ` When Germany was dearer, it averaged ${flowText(sel.dearNet)}.`;
    this.headline.textContent = `${cap(fmtFromTo(from, to))}, power flowed from the dearer to the cheaper market on the ${name} border in ${fmtNumber(sel.pct ?? 0, 1)}% of the hours with a price gap of at least €1/MWh.${cheap}${dear}${note}`;
    const ranked = stats.filter(x => x.pct != null).sort((a, b) => b.pct - a.pct);
    const most = ranked.at(0);
    const least = ranked.at(-1);
    const netText = v => (v == null ? "–" : `${v >= 0 ? "→" : "←"} ${gw(v)}`);
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card(`${name}: against the price gap`, sel.pct != null ? `${fmtNumber(sel.pct, 1)}%` : "–", `${fmtNumber(sel.against, 0)} of ${fmtNumber(sel.priced, 0)} hours with a gap of €1 or more`, " accent"),
      card("When Germany was cheaper", netText(sel.cheapExp), `Average net flow to ${name}`),
      card("When Germany was dearer", netText(sel.dearNet), `Average net flow to ${name}`),
      card("Most often against the gap", most ? borderOf(most.z).name : "–", most ? `${fmtNumber(most.pct, 1)}% of hours` : ""),
      card("Least often against the gap", least ? borderOf(least.z).name : "–", least ? `${fmtNumber(least.pct, 1)}% of hours` : "")
    ]);
    const bands = new Map();
    for (const p of sel.pairs) {
      const k = Math.max(-60, Math.min(55, mul(Math.floor(p.spread / 5), 5)));
      if (!bands.has(k)) bands.set(k, []);
      bands.get(k).push(p.net);
    }
    const keys = [...bands.keys()].filter(k => bands.get(k).length >= 5).sort((a, b) => a - b);
    this.bandPanel.setTitle(`Average net flow to ${name} by price gap`, `${fmtPeriod(from, to)} · GW · gap = Germany minus ${name}`);
    this.bandPanel.render({
      xType: "category", categories: keys.map(k => (k <= -60 ? "≤ −60" : k >= 55 ? "≥ 55" : `${k} to ${k + 5}`)), xLabel: x => `€${x}/MWh`, xHeader: "Price gap (€/MWh)", yName: "GW", zeroLine: true, source: SRC, legendCaption: null,
      series: [{ name: "Average net exports", colour: "--s-actual", type: "bar", barWidth: 14, unit: "GW", decimals: 2, avg: false, colourFn: v => (v >= 0 ? "--s-actual" : "--s-d1"),
        data: keys.map((k, i) => [i, meanOf(bands.get(k)) / 1000]) }],
      notes: [`Left: Germany cheaper (exports expected). Right: Germany dearer (imports expected). Bands with fewer than 5 hours are left out. 15-minute prices are averaged to the hour.${partnerFrom(s.border) > PRICE_FIRST ? ` ${name} prices are shown from ${partnerFrom(s.border)}.` : ""}`]
    });
    const step = Math.max(1, Math.floor(sel.pairs.length / 12000));
    const pts = sel.pairs.filter((p, i) => i % step === 0);
    this.scatterPanel.setTitle(`Every hour: net flow against the price gap with ${name}`, fmtPeriod(from, to));
    this.scatterPanel.render({
      source: SRC,
      custom: {
        legend: [{ name: "Each hour", colour: "--s-actual", shape: "dot" }],
        option: t => ({
          backgroundColor: "transparent", animation: false, grid: { left: 56, right: 20, top: 30, bottom: 40 },
          tooltip: { trigger: "item", backgroundColor: t.tooltip, borderColor: t.border, textStyle: { color: t.text, fontSize: 12 },
            formatter: p => `${fmtDateTime(p.value.at(2))}<br>Gap: <b>€${fmtNumber(p.value.at(0), 2)}/MWh</b><br>Net exports: <b>${fmtNumber(p.value.at(1), 2)} GW</b>` },
          xAxis: { type: "value", name: "Germany minus neighbour (€/MWh)", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: t.muted }, axisLabel: { color: t.muted, fontSize: 11 }, splitLine: { lineStyle: { color: t.grid } } },
          yAxis: { type: "value", name: "GW", nameTextStyle: { color: t.muted }, axisLabel: { color: t.muted, fontSize: 11 }, splitLine: { lineStyle: { color: t.grid } } },
          series: [{ type: "scatter", symbolSize: 3, large: true, itemStyle: { color: cssVar("--s-actual"), opacity: 0.5 }, data: pts.map(p => [p.spread, p.net / 1000, p.t]) }]
        }),
        table: () => ({ headers: ["Time (Berlin)", "Price gap (€/MWh)", "Net exports (MW)"], rows: sel.pairs.map(p => [fmtDateTime(p.t), fmtNumber(p.spread, 2), Math.round(p.net)]) })
      }
    });
  }
}

export { DE_BORDERS, FLOW_SRC };
