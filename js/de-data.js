// Germany data: loaders for the files written by scripts/de_store.py
// (SMARD hourly demand and generation), de_spreads.py, de_hourly.py and
// de_alerts.py, and day-ahead prices for Germany and its neighbours.
// Times in the files are UTC; days are Berlin days (the same clock as Paris).
// Polish prices are used from 1 Jan 2018 (earlier years are patchy) and
// Austrian from 1 Oct 2018 (before that Austria shared Germany's price).
// Code note: no asterisks here (chat formatting strips them when pasted).
import { cached, fetchText, parseUtc } from "./data.js";
import { getPrices } from "./market-data.js";
import { addDays, dateKey, parisMidnight } from "./util.js";

export const DE_FIRST = "2015-01-01";
export const PRICE_FIRST = "2015-01-05";
export const SMARD = "Bundesnetzagentur | SMARD.de";
export const ENTSOE = "ENTSO-E Transparency Platform";
export const BOTH = "ENTSO-E (prices); Bundesnetzagentur | SMARD.de (generation and demand)";
// The four transmission system operators' control areas. "value" is the
// hourly column, "daily" the column in data/de/daily/demand.csv.
export const TSOS = [
  { value: "load_amprion", daily: "mean_amprion", label: "Amprion", colour: "--s-actual" },
  { value: "load_tennet", daily: "mean_tennet", label: "TenneT", colour: "--s-d1" },
  { value: "load_50hertz", daily: "mean_50hertz", label: "50Hertz", colour: "--s-id" },
  { value: "load_transnetbw", daily: "mean_transnetbw", label: "TransnetBW", colour: "--s-ly" }
];
export const DEMAND_COLS = ["load", "residual", "load_50hertz", "load_amprion", "load_tennet", "load_transnetbw"];
export const MIX_COLS = ["lignite", "hard_coal", "gas", "nuclear", "wind_onshore", "wind_offshore", "solar", "biomass",
  "hydro", "pump_gen", "pump_load", "other_conventional", "other_renewable"];
const HOURLY_COLS = ["de", "de_neg", "de_zero", "load", "residual"].concat(MIX_COLS);

// German generation types, in stacking order (steady plant at the bottom).
// Colours are defined here (--de-...) so the German charts do not depend on
// variables in style.css.
export const DE_FUELS = [
  { value: "nuclear", label: "Nuclear", colour: "--de-nuclear" },
  { value: "lignite", label: "Lignite", colour: "--de-lignite" },
  { value: "hard_coal", label: "Hard coal", colour: "--de-coal" },
  { value: "gas", label: "Gas", colour: "--de-gas" },
  { value: "other_conventional", label: "Other conventional", colour: "--de-other" },
  { value: "biomass", label: "Biomass", colour: "--de-bio" },
  { value: "hydro", label: "Hydro", colour: "--de-hydro" },
  { value: "pump_gen", label: "Pumped storage", colour: "--de-pump" },
  { value: "other_renewable", label: "Other renewables", colour: "--de-other-ren" },
  { value: "wind_offshore", label: "Wind offshore", colour: "--de-wind-off" },
  { value: "wind_onshore", label: "Wind onshore", colour: "--de-wind-on" },
  { value: "solar", label: "Solar", colour: "--de-solar" }
];
const FUEL_CSS = ":root{--de-nuclear:#a78bca;--de-lignite:#8c6d4f;--de-coal:#6b7280;--de-gas:#d4935f;--de-other:#9ca3af;--de-bio:#7fa36b;--de-hydro:#4f9da6;--de-pump:#6f8fc7;--de-other-ren:#a3c293;--de-wind-off:#3b7fae;--de-wind-on:#6cb4dd;--de-solar:#e5c55e}";
if (typeof document !== "undefined" && !document.getElementById("de-fuel-colours")) {
  const el = document.createElement("style");
  el.id = "de-fuel-colours";
  el.textContent = FUEL_CSS;
  document.head.appendChild(el);
}
export const vreOf = r => (r.wind_onshore ?? 0) + (r.wind_offshore ?? 0) + (r.solar ?? 0);

// Price zones. Colours for NL, AT, CZ, PL and DK1 borrow the site's fuel
// colours until zone colours are added to style.css.
export const ZONE_INFO = {
  DE: { name: "Germany", adj: "German", colour: "--z-de" },
  FR: { name: "France", adj: "French", colour: "--z-fr" },
  NL: { name: "Netherlands", adj: "Dutch", colour: "--f-hydro" },
  AT: { name: "Austria", adj: "Austrian", colour: "--f-wind" },
  CZ: { name: "Czech Republic", adj: "Czech", colour: "--f-coal" },
  PL: { name: "Poland", adj: "Polish", colour: "--f-gas" },
  DK1: { name: "Denmark (DK1)", adj: "west Danish", colour: "--f-bio" },
  CH: { name: "Switzerland", adj: "Swiss", colour: "--z-ch" }
};
export const PARTNERS = ["FR", "NL", "AT", "CZ", "PL", "DK1", "CH"].map(z => ({ z, ...ZONE_INFO[z] }));
const PARTNER_FROM = { AT: "2018-10-01", PL: "2018-01-01" };
export const partnerFrom = z => PARTNER_FROM[z] || PRICE_FIRST;
export const partnerOk = (z, d) => !PARTNER_FROM[z] || d >= PARTNER_FROM[z];

const num = s => (s === "" || s == null ? null : Number(s));

// CSV text to objects (values left as text). Copes with Windows line endings.
function rowsOf(text) {
  const lines = (text || "").replace(/\r/g, "").trim().split("\n");
  const header = (lines.at(0) || "").split(",");
  if (!header.at(0)) return [];
  return lines.slice(1).map(line => {
    const cells = line.split(",");
    const o = {};
    header.forEach((h, i) => { o[h] = cells.at(i); });
    return o;
  });
}

function monthsOf(from, to) {
  const out = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  while (y < ty || (y === ty && m <= tm)) {
    out.push(y + "-" + String(m).padStart(2, "0"));
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// Rows of data/de/NAME/YYYY/YYYY-MM.csv between two dates: {t, min, cols}.
async function monthly(base, from, to, cols) {
  const lo = parisMidnight(from);
  const hi = parisMidnight(addDays(to, 1));
  const texts = await Promise.all(monthsOf(from, to).map(ym =>
    fetchText(base + "/" + ym.slice(0, 4) + "/" + ym + ".csv", { optional: true }).catch(() => "")));
  const out = [];
  for (const text of texts) {
    for (const r of rowsOf(text)) {
      const t = parseUtc(r.start_utc);
      if (!(t >= lo && t < hi)) continue;
      const rec = { t, min: num(r.min) || 60 };
      for (const c of cols) rec[c] = num(r[c]);
      out.push(rec);
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

function table(rows) {
  return { rows, byDate: new Map(rows.map(r => [r.date, r])) };
}

function daily(path) {
  return cached("de-daily-" + path, async () => {
    const text = await fetchText("data/de/" + path + ".csv", { optional: true }).catch(() => "");
    return table(rowsOf(text).map(r => {
      const o = { date: r.date };
      for (const k of Object.keys(r)) if (k !== "date") o[k] = num(r[k]);
      return o;
    }));
  });
}

// ---------- Demand (MW) ----------
export const getDemandDaily = () => daily("daily/demand");
export function getDemandRaw(from, to) {
  return cached("de-demand-" + from + "-" + to, () => monthly("data/de/demand", from, to, DEMAND_COLS));
}

// ---------- Generation (MW) ----------
export const getMixDaily = () => daily("daily/mix");
export function getMixRaw(from, to) {
  return cached("de-mix-" + from + "-" + to, () => monthly("data/de/mix", from, to, MIX_COLS));
}

// ---------- Hourly market file (price, demand and generation) ----------
// data/de/hourly/YYYY.csv: {t, de (EUR/MWh), de_neg, de_zero (hours),
// load, residual and every fuel (MW)}.
function hourlyYear(y) {
  return cached("de-hourly-" + y, async () => {
    const text = await fetchText("data/de/hourly/" + y + ".csv", { optional: true }).catch(() => "");
    return rowsOf(text).map(r => {
      const o = { t: parseUtc(r.start_utc) };
      for (const k of HOURLY_COLS) o[k] = num(r[k]);
      return o;
    });
  });
}
export async function getHourly(from, to) {
  const lo = parisMidnight(from);
  const hi = parisMidnight(addDays(to, 1));
  const years = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.push(y);
  const parts = await Promise.all(years.map(hourlyYear));
  return parts.flat().filter(r => r.t >= lo && r.t < hi);
}
// data/de/daily/capture.csv: base, res_mean/min/max, cap_T and gen_T.
export const getCaptureDaily = () => daily("daily/capture");

// ---------- Prices (EUR/MWh) ----------
// Day-ahead prices of one zone: [{t, min, eur}], without the years left out.
export function getZonePrices(z, from, to) {
  const first = PARTNER_FROM[z];
  return getPrices(z, from, to).then(rows => (first ? rows.filter(r => dateKey(r.t) >= first) : rows));
}

// ---------- Spreads (EUR/MWh, DE minus partner) ----------
// data/de/spreads/daily.csv with Poland before 2018 and Austria before
// Oct 2018 blanked, and rolling averages blanked until they have full windows.
const SPREAD_KEYS = ["_base", "_spread", "_peak", "_conv", "_hours", "_r7", "_r30"];
export function getSpreadsDaily() {
  return cached("de-spreads-clean", async () => {
    const t = await daily("spreads/daily");
    for (const r of t.rows) {
      for (const z of Object.keys(PARTNER_FROM)) {
        const first = PARTNER_FROM[z];
        const p = z.toLowerCase();
        if (r.date < first) { for (const k of SPREAD_KEYS) r[p + k] = null; continue; }
        if (r.date < addDays(first, 6)) r[p + "_r7"] = null;
        if (r.date < addDays(first, 29)) r[p + "_r30"] = null;
      }
    }
    return t;
  });
}
