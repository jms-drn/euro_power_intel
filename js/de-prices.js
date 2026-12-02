// Germany Prices: Short term, Explorer and Spreads.
// Germany is the DE-LU bidding zone (DE-AT-LU before 1 Oct 2018). Spreads
// are Germany minus each neighbour, so positive means Germany was dearer.
// "Converged" means the two hourly prices were within 0.01 EUR/MWh.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card, periodHtml } from "./market-common.js";
import { QH_SWITCH, fmtByUnit, isPeak, toHours, toQuarters } from "./market-data.js";
import { TimeExplorer } from "./time-explorer.js";
import { addDays, dateKey, dateRange, fmtDate, fmtDateTime, fmtFromTo, fmtMonth, fmtNumber, fmtPeriod, fmtTime, heroHtml, parisMidnight, todayParis, weekStart, writeHash } from "./util.js";
import { ENTSOE, PARTNERS, PRICE_FIRST, ZONE_INFO, getSpreadsDaily, getZonePrices } from "./de-data.js";
import { Base, EUR, cards, eur, headlineBlock, meanOf, mul, pct, selectHtml, signed, wireHeadline } from "./es-common.js";

const gap = v => signed(v, x => "€" + fmtNumber(x, 2));
const low = z => z.toLowerCase();
const cap = s => s.at(0).toUpperCase() + s.slice(1);
// Time-weighted average price of a list of points.
function wmean(rows) {
  let s = 0;
  let m = 0;
  for (const r of rows) if (r.eur != null) { s += mul(r.eur, r.min); m += r.min; }
  return m ? s / m : null;
}

// ---------- Short term ----------
export class DePricesShort {
  constructor(root) {
    this.root = root;
    this.writesHash = true;
    this.state = { day: "today", cmp: "FR" };
    root.innerHTML = `
      ${heroHtml("German prices,", "today and tomorrow.", "The German day-ahead price every 15 minutes against a chosen neighbour, the day's key figures and the spread to each neighbour. Tomorrow's prices appear after the auction, around 13:00.")}
      <div class="toolbar"><div class="field"><span>Day</span><div class="segmented" role="group" data-dayseg><button type="button" data-day="today">Today</button><button type="button" data-day="tomorrow">Tomorrow</button></div></div>
        <label class="field"><span>Compare with</span><select data-cmp>${PARTNERS.map(p => `<option value="${p.z}">${p.name}</option>`).join("")}</select></label></div>
      ${headlineBlock()}
      <div data-cards></div>
      <div data-chart></div>
      <div data-bars></div>`;
    this.headline = wireHeadline(root);
    root.querySelector("[data-dayseg]").addEventListener("click", e => { const b = e.target.closest("[data-day]"); if (b) { this.state.day = b.dataset.day; this.activate(); } });
    root.querySelector("[data-cmp]").addEventListener("change", e => { this.state.cmp = e.target.value; this.activate(); });
    this.panel = new ChartPanel(root.querySelector("[data-chart]"), { title: "Day-ahead prices", size: "tall", source: ENTSOE });
    this.barPanel = new ChartPanel(root.querySelector("[data-bars]"), { title: "Spread to each neighbour", size: "short", source: ENTSOE });
  }

  setParams(p) { for (const k of Object.keys(this.state)) if (p.has(k)) this.state[k] = p.get(k); }

  async activate() {
    writeHash("prices/short", this.state);
    this.root.querySelector("[data-cmp]").value = this.state.cmp;
    try {
      const today = todayParis();
      let day = this.state.day === "tomorrow" ? addDays(today, 1) : today;
      let de = await getZonePrices("DE", day, day);
      let note = "";
      if (!de.length && day !== today) { note = "Tomorrow's prices are not published yet, so today is shown. "; day = today; de = await getZonePrices("DE", day, day); }
      this.root.querySelectorAll("[data-day]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.day === "tomorrow") === (day !== today))));
      if (!de.length) throw new Error("no prices for this day yet");
      const prev = addDays(day, -1);
      const got = await Promise.all([getZonePrices("DE", prev, day), getSpreadsDaily(), getZonePrices(this.state.cmp, prev, day), ...PARTNERS.map(p => getZonePrices(p.z, day, day))]);
      const all = got.at(0);
      const daily = got.at(1);
      const cmpRows = got.at(2);
      const others = got.slice(3);
      const base = wmean(de);
      const basePrev = wmean(all.filter(r => dateKey(r.t) === prev));
      const avgN = n => meanOf(dateRange(addDays(day, -n), addDays(day, -1)).map(d => daily.byDate.get(d)?.de_base));
      const peakRows = de.filter(r => isPeak(r.t));
      const lo = de.reduce((m, r) => (!m || r.eur < m.eur ? r : m), null);
      const hi = de.reduce((m, r) => (!m || r.eur > m.eur ? r : m), null);
      const negH = de.filter(r => r.eur < 0).reduce((a, r) => a + r.min / 60, 0);
      const zeroH = de.filter(r => r.eur === 0).reduce((a, r) => a + r.min / 60, 0);
      const deH = new Map(toHours(de).map(h => [h.t, h.v]));
      const spreads = PARTNERS.map((p, i) => {
        const rows = others.at(i);
        const pb = wmean(rows);
        const ph = toHours(rows).filter(h => deH.has(h.t));
        const same = ph.filter(h => Math.abs(deH.get(h.t) - h.v) <= 0.01).length;
        return { ...p, base: pb, spread: pb == null ? null : base - pb, conv: ph.length ? pct(same, ph.length) : null };
      }).filter(x => x.spread != null);
      const label = day === today ? "today" : "tomorrow";
      this.root.querySelector("[data-cards]").innerHTML = cards([
        card("Baseload " + label, EUR(base), basePrev != null ? gap(base - basePrev) + " on the day before" : "", " accent"),
        card("Against recent days", `${gap(base - avgN(7))} / ${gap(base - avgN(30))}`, "vs 7-day / 30-day average"),
        card("Peak / off-peak", `${eur(wmean(peakRows))} / ${eur(wmean(de.filter(r => !isPeak(r.t))))}`, peakRows.length ? "Mon–Fri 08:00–20:00 / other periods" : "Weekend: no peak period"),
        card("Lowest / highest", `${eur(lo.eur)} / ${eur(hi.eur)}`, `at ${fmtTime(lo.t)} / ${fmtTime(hi.t)}`),
        card("Negative-price hours", fmtNumber(negH, 2) + " h", zeroH ? `plus ${fmtNumber(zeroH, 2)} h at zero` : "Below zero")
      ]);
      const widest = [...spreads].sort((a, b) => Math.abs(b.spread) - Math.abs(a.spread)).at(0);
      let text = `${note}The German day-ahead baseload ${day === today ? "is" : "for tomorrow is"} ${EUR(base)}${basePrev != null ? `, ${gap(base - basePrev)} on the day before` : ""}. Prices range from ${EUR(lo.eur)} at ${fmtTime(lo.t)} to ${EUR(hi.eur)} at ${fmtTime(hi.t)}${negH ? `, with ${fmtNumber(negH, 2)} hours below zero` : ""}.`;
      if (widest) text += ` The widest gap is with ${widest.name}: Germany is ${widest.spread >= 0 ? "dearer" : "cheaper"} by ${eur(Math.abs(widest.spread))}/MWh.`;
      this.headline.textContent = text;
      const c = ZONE_INFO[this.state.cmp];
      const line = (rows, z, width) => ({ name: ZONE_INFO[z].name, colour: ZONE_INFO[z].colour, type: "line", step: "start", width, unit: "€/MWh", decimals: 2, data: rows.map(r => [r.t, r.eur]) });
      this.panel.setTitle(`Germany and ${c.name}, day-ahead prices`, `${fmtPeriod(prev, day)} · €/MWh`);
      this.panel.render({
        xType: "time", xLabel: fmtDateTime, yName: "€/MWh", source: ENTSOE, zeroLine: true,
        markAreas: [{ from: parisMidnight(day), to: parisMidnight(addDays(day, 1)), label: day === today ? "Today" : "Tomorrow", colour: "--today" }],
        series: [line(cmpRows, this.state.cmp, 1.5), line(all, "DE", 2.6)],
        notes: ["Switzerland is not coupled with the EU day-ahead market and stays hourly."]
      });
      this.barPanel.setTitle(`Germany minus each neighbour, ${label}`, "Baseload spread, €/MWh (positive = Germany dearer), and share of hours converged");
      this.barPanel.render({
        xType: "category", categories: spreads.map(x => x.name), xLabel: x => x, xHeader: "Neighbour", yName: "€/MWh", zeroLine: true, source: ENTSOE,
        yAxis2: { name: "% of hours", format: v => fmtNumber(v, 0) },
        series: [
          { name: "Baseload spread", colour: "--s-actual", type: "bar", barWidth: 18, unit: "€/MWh", decimals: 2, avg: false, data: spreads.map((x, i) => [i, x.spread]) },
          { name: "Hours converged", colour: "--s-ly", type: "line", yAxis: 1, width: 1.6, unit: "%", decimals: 0, avg: false, data: spreads.map((x, i) => [i, x.conv]) }
        ],
        notes: ["Converged: the two hourly average prices within €0.01/MWh. Polish prices are shown from 2018 and Austrian from Oct 2018."]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `Prices could not be loaded (${error.message}).`;
    }
  }

  refreshTheme() { this.panel.refreshTheme(); this.barPanel.refreshTheme(); }
}

// ---------- Explorer: zones and spreads ----------
const partnerOf = k => (k.startsWith("S_") ? k.slice(2) : null);
const baseOf = (r, k) => {
  const p = partnerOf(k);
  if (p) return r[low(p) + "_spread"];
  return k === "DE" ? r.de_base : r[low(k) + "_base"];
};
const peakOf = (r, k) => {
  const p = partnerOf(k);
  if (p) return r[low(p) + "_peak"];
  if (k === "DE") return r.de_peak;
  const s = r[low(k) + "_peak"];
  return r.de_peak != null && s != null ? r.de_peak - s : null;
};
const convOf = (r, k) => {
  const p = partnerOf(k);
  if (!p) return null;
  const h = r[low(p) + "_hours"];
  return h ? pct(r[low(p) + "_conv"] || 0, h) : null;
};

export function dePriceExplorer(root) {
  return new TimeExplorer(root, {
    key: "de/prices/explorer",
    hero: ["Explore German day-ahead prices,", "since 2015.", "Day-ahead prices for Germany and its neighbours, and Germany's spread to each, from 15 minutes to a year, against last year, the average and range of earlier years, a chosen year or another series. Spreads also show how often prices converged."],
    firstDate: PRICE_FIRST, source: ENTSOE, fine: "15m",
    subjects: [
      { value: "DE", label: "Germany" },
      ...PARTNERS.map(p => ({ value: p.z, label: p.name })),
      ...PARTNERS.map(p => ({ value: "S_" + p.z, label: "Germany minus " + p.name }))
    ],
    subjectLabel: "Series", compareSubjects: true, compareLabel: "Another series…",
    measures: {
      base: { label: "Baseload price (or spread)", short: "baseload price", unit: "€/MWh", decimals: 2, agg: "mean", zeroLine: true, daily: baseOf },
      peak: { label: "Peak price (Mon–Fri 08:00–20:00)", short: "peak price", unit: "€/MWh", decimals: 2, agg: "mean", zeroLine: true, peak: "peak", daily: peakOf },
      conv: { label: "Hours converged with Germany (%; spreads only)", short: "share of hours converged", unit: "%", decimals: 1, agg: "mean", intraday: false, daily: convOf },
      split: { label: "Hours split from Germany (%; spreads only)", short: "share of hours split", unit: "%", decimals: 1, agg: "mean", intraday: false, daily: (r, k) => { const c = convOf(r, k); return c == null ? null : 100 - c; } },
    },
    defaults: { measure: "base", subject: "DE", cmp: "FR", preset: "last30", res: "1d" },
    loadDaily: getSpreadsDaily,
    loadRaw: async (k, from, to) => {
      const p = partnerOf(k);
      if (!p) return (await getZonePrices(k, from, to)).map(r => ({ t: r.t, v: r.eur, min: r.min }));
      const got = await Promise.all([getZonePrices("DE", from, to), getZonePrices(p, from, to)]);
      const a = toQuarters(got.at(0));
      const b = toQuarters(got.at(1));
      const out = [];
      for (const entry of a) {
        const t = entry.at(0);
        if (b.has(t)) out.push({ t, v: entry.at(1) - b.get(t), min: 15 });
      }
      return out;
    },
    isPeak, hasQuarters: t => t >= QH_SWITCH, step: true,
    quarterNote: "Day-ahead prices were hourly until 30 Sep 2025; earlier hourly prices are repeated across their four quarter-hours.",
    fmt: (v, m) => fmtByUnit(v, m),
    sentenceSubject: (m, subj) => (subj.startsWith("Germany minus") ? `the ${subj.replace("Germany minus ", "Germany–")} ${m.short.replace("price", "spread")}` : `${ZONE_INFO[Object.keys(ZONE_INFO).find(z => ZONE_INFO[z].name === subj)]?.adj || subj} day-ahead ${m.short}`),
    notes: () => ["Germany is the DE-LU zone (DE-AT-LU before 1 Oct 2018). Spreads are Germany minus the neighbour; positive means Germany was dearer. Daily spreads and convergence use hourly average prices; the 15-minute view compares quarter-hours. Polish prices are shown from 2018 (earlier years are patchy) and Austrian from 1 Oct 2018."]
  });
}

// ---------- Spreads ----------
export class DeSpreads extends Base {
  constructor(root) {
    super(root, "prices/spreads", { preset: "last90", res: "1d", measure: "base" });
    root.innerHTML = `
      ${heroHtml("Germany against", "its neighbours.", "The gap between the German day-ahead price and each neighbour's (Germany minus neighbour, so a positive spread means Germany was dearer), and how often the prices converged.")}
      <div class="toolbar">${periodHtml(PRICE_FIRST)}
        ${selectHtml("res", "Resolution", [["1d", "Daily"], ["1w", "Weekly"], ["1M", "Monthly"]])}
        ${selectHtml("measure", "Price", [["base", "Baseload"], ["peak", "Peak"]])}</div>
      ${headlineBlock()}
      <div data-cards></div><div data-a></div><div data-b></div>`;
    this.wire();
    this.spreadPanel = new ChartPanel(root.querySelector("[data-a]"), { title: "Spread", size: "tall", overview: true, source: ENTSOE });
    this.convPanel = new ChartPanel(root.querySelector("[data-b]"), { title: "Converged", size: "short", source: ENTSOE });
    this.panels = [this.spreadPanel, this.convPanel];
  }

  async render(id) {
    const s = this.state;
    const daily = await getSpreadsDaily();
    if (id !== this.renderId) return;
    const dates = dateRange(s.from < PRICE_FIRST ? PRICE_FIRST : s.from, s.to).filter(d => daily.byDate.get(d)?.de_base != null);
    if (!dates.length) throw new Error("no prices in this period");
    const col = z => low(z) + (s.measure === "peak" ? "_peak" : "_spread");
    const stat = (z, ds) => {
      const sp = [];
      let conv = 0;
      let hrs = 0;
      for (const d of ds) {
        const r = daily.byDate.get(d);
        if (!r) continue;
        const v = r[col(z)];
        if (v != null) sp.push(v);
        const h = r[low(z) + "_hours"];
        if (h) { conv += r[low(z) + "_conv"] || 0; hrs += h; }
      }
      return { spread: meanOf(sp), abs: meanOf(sp.map(Math.abs)), conv: hrs ? pct(conv, hrs) : null };
    };
    const lyDates = dates.map(d => addDays(d, -364));
    const stats = PARTNERS.map(p => ({ ...p, now: stat(p.z, dates), ly: stat(p.z, lyDates) })).filter(x => x.now.spread != null);
    if (!stats.length) throw new Error("no spreads in this period");
    const label = s.measure === "peak" ? "peak" : "baseload";
    const deAvg = meanOf(dates.map(d => daily.byDate.get(d)?.[s.measure === "peak" ? "de_peak" : "de_base"]).filter(v => v != null));
    const byGap = [...stats].sort((a, b) => b.now.abs - a.now.abs);
    const byConv = [...stats].filter(x => x.now.conv != null).sort((a, b) => b.now.conv - a.now.conv);
    const far = byGap.at(0);
    const near = byConv.at(0);
    const apart = byConv.at(-1);
    const pcText = v => (v == null ? "–" : fmtNumber(v, 1) + "%");
    const lyText = x => (x.ly.spread != null ? ` · last year ${gap(x.ly.spread)}` : "");
    const span = fmtFromTo(dates.at(0), dates.at(-1));
    let text = `${cap(span)}, German ${label} prices were furthest from ${far.name}'s, ${far.now.spread >= 0 ? "above" : "below"} them by ${eur(Math.abs(far.now.spread))}/MWh on average.`;
    if (near) text += ` They were closest to ${near.name}'s, converging in ${pcText(near.now.conv)} of hours.`;
    this.headline.textContent = text;
    this.root.querySelector("[data-cards]").innerHTML = cards([
      card(`German ${label}`, EUR(deAvg), "Average over the period", " accent"),
      card(`Widest gap: ${far.name}`, gap(far.now.spread), `Typical daily gap ${eur(far.now.abs)}${lyText(far)}`),
      card(`Narrowest gap: ${byGap.at(-1).name}`, gap(byGap.at(-1).now.spread), `Typical daily gap ${eur(byGap.at(-1).now.abs)}${lyText(byGap.at(-1))}`),
      card(`Most converged: ${near ? near.name : "–"}`, near ? pcText(near.now.conv) : "–", near && near.ly.conv != null ? `${signed(near.now.conv - near.ly.conv, v => fmtNumber(v, 1) + " pp")} on the same dates last year` : "Share of hours"),
      card(`Least converged: ${apart ? apart.name : "–"}`, apart ? pcText(apart.now.conv) : "–", "Share of hours")
    ]);
    const key = d => (s.res === "1w" ? weekStart(d) : s.res === "1M" ? d.slice(0, 7) + "-01" : d);
    const series = stats.map(x => {
      const acc = new Map();
      for (const d of dates) {
        const v = daily.byDate.get(d)?.[col(x.z)];
        if (v == null) continue;
        if (!acc.has(key(d))) acc.set(key(d), []);
        acc.get(key(d)).push(v);
      }
      return { name: "Germany minus " + x.name, colour: x.colour, type: "line", width: x.z === far.z ? 2.4 : 1.4, unit: "€/MWh", decimals: 2,
        data: [...acc.keys()].sort().map(k => [parisMidnight(k), meanOf(acc.get(k))]) };
    });
    this.spreadPanel.setTitle(`Germany minus each neighbour, ${label} price`, `${fmtPeriod(dates.at(0), dates.at(-1))} · €/MWh · positive = Germany dearer`);
    this.spreadPanel.render({
      xType: "time", xLabel: s.res === "1M" ? fmtMonth : s.res === "1w" ? x => `Week of ${fmtDate(x)}` : fmtDate, axisLabel: s.res === "1M" ? fmtMonth : undefined,
      xHeader: "Date", yName: "€/MWh", series, zeroLine: true, source: ENTSOE,
      notes: [s.res !== "1d" ? "Each point is the average of the daily spreads in that period." : "", "Click a legend entry to hide a neighbour."].filter(Boolean)
    });
    const months = [...new Set(dates.map(d => d.slice(0, 7)))];
    const monthConv = (z, m) => {
      let c = 0;
      let h = 0;
      for (const d of dates) {
        if (!d.startsWith(m)) continue;
        const r = daily.byDate.get(d);
        const hh = r?.[low(z) + "_hours"];
        if (hh) { c += r[low(z) + "_conv"] || 0; h += hh; }
      }
      return h ? pct(c, h) : null;
    };
    this.convPanel.setTitle("Share of hours converged with Germany, by month", `${fmtPeriod(dates.at(0), dates.at(-1))} · % of hours (the rest is split)`);
    this.convPanel.render({
      xType: "category", categories: months.map(m => fmtMonth(parisMidnight(m + "-01"))), xLabel: x => x, xHeader: "Month", yName: "%", yMin: 0, yScale: false, source: ENTSOE,
      series: stats.map(x => ({ name: x.name, colour: x.colour, type: "line", width: 1.6, unit: "%", decimals: 1, data: months.map((m, i) => [i, monthConv(x.z, m)]) })),
      notes: ["Converged: the German and neighbouring hourly average prices within €0.01/MWh. Split is the rest of the time, usually because the interconnector was full. Polish prices are shown from 2018 and Austrian from Oct 2018."]
    });
  }
}
