// Germany data: loaders for the files written by scripts/de_store.py
// (SMARD hourly demand and generation), de_spreads.py and de_alerts.py.
// Times in the files are UTC; days are Berlin days (the same clock as Paris).
// Code note: no asterisks here (chat formatting strips them when pasted).
import { cached, fetchText, parseUtc } from "./data.js";
import { addDays, parisMidnight } from "./util.js";

export const DE_FIRST = "2015-01-01";
export const SMARD = "Bundesnetzagentur | SMARD.de";
export const ENTSOE = "ENTSO-E Transparency Platform";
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

// ---------- Spreads (EUR/MWh, DE minus partner) ----------
export const getSpreadsDaily = () => daily("spreads/daily");
