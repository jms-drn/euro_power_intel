// Germany flows data: loaders for the files written by scripts/de_flows.py
// and the country outlines written by scripts/de_map_outlines.py.
//   data/de/flows/YYYY/YYYY-MM.csv  hourly MW: start_utc, z_exp, z_imp
//   data/de/daily/flows.csv         daily MW: exp, imp, net, z_net, z_exp, z_imp
//   data/de/map/europe-de.json      Natural Earth outlines (public domain)
// Exports (z_exp) are Germany to the neighbour; net = exports minus imports,
// so positive means power left Germany.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { cached, fetchText, parseUtc } from "./data.js";
import { addDays, parisMidnight } from "./util.js";

export const FLOW_SRC = "ENTSO-E Transparency Platform (physical flows)";
// Border order, names and map arrows ([German side, neighbour side] as [lon, lat]).
export const DE_BORDERS = [
  { z: "FR", name: "France", short: "FR", colour: "--z-fr", geo: [[8.2, 48.9], [6.6, 48.6]] },
  { z: "NL", name: "Netherlands", short: "NL", colour: "--f-hydro", geo: [[7.2, 52.3], [5.9, 52.3]] },
  { z: "BE", name: "Belgium", short: "BE", colour: "--z-be", geo: [[6.4, 50.7], [5.3, 50.6]] },
  { z: "AT", name: "Austria", short: "AT", colour: "--f-wind", geo: [[12.2, 47.9], [13.6, 47.4]] },
  { z: "CH", name: "Switzerland", short: "CH", colour: "--z-ch", geo: [[8.3, 47.8], [8.2, 47.0]] },
  { z: "CZ", name: "Czech Republic", short: "CZ", colour: "--f-coal", geo: [[13.3, 50.6], [14.6, 50.0]] },
  { z: "PL", name: "Poland", short: "PL", colour: "--f-gas", geo: [[14.0, 52.0], [15.8, 52.2]] },
  { z: "DK1", name: "Denmark West (DK1)", short: "DK1", colour: "--f-bio", geo: [[9.4, 54.6], [9.1, 55.9]] },
  { z: "DK2", name: "Denmark East (DK2)", short: "DK2", colour: "--de-wind-off", geo: [[11.9, 54.3], [11.9, 55.4]] },
  { z: "SE4", name: "Sweden South (SE4)", short: "SE4", colour: "--de-hydro", geo: [[13.4, 54.4], [13.8, 55.8]] },
  { z: "NO2", name: "Norway South (NO2)", short: "NO2", colour: "--de-pump", geo: [[8.2, 54.0], [7.4, 58.3]] }
];
export const borderOf = z => DE_BORDERS.find(b => b.z === z);

const num = s => (s === "" || s == null ? null : Number(s));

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

// Daily table: {rows, byDate}, every value a number (MW) or null.
export function getDeFlowDaily() {
  return cached("de-flows-daily", async () => {
    const text = await fetchText("data/de/daily/flows.csv", { optional: true }).catch(() => "");
    const rows = rowsOf(text).map(r => {
      const o = { date: r.date };
      for (const k of Object.keys(r)) if (k !== "date") o[k] = num(r[k]);
      return o;
    });
    return { rows, byDate: new Map(rows.map(r => [r.date, r])) };
  });
}

// Hourly flows between two dates: [{t, z_exp, z_imp, ...}] sorted by time.
export function getDeFlowsRaw(from, to) {
  return cached("de-flows-" + from + "-" + to, async () => {
    const lo = parisMidnight(from);
    const hi = parisMidnight(addDays(to, 1));
    const texts = await Promise.all(monthsOf(from, to).map(ym =>
      fetchText("data/de/flows/" + ym.slice(0, 4) + "/" + ym + ".csv", { optional: true }).catch(() => "")));
    const out = [];
    for (const text of texts) {
      for (const r of rowsOf(text)) {
        const t = parseUtc(r.start_utc);
        if (!(t >= lo && t < hi)) continue;
        const rec = { t };
        for (const b of DE_BORDERS) {
          const p = b.z.toLowerCase();
          rec[p + "_exp"] = num(r[p + "_exp"]);
          rec[p + "_imp"] = num(r[p + "_imp"]);
        }
        out.push(rec);
      }
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  });
}

// Net flow of one border in one hourly row (MW), or null if either side is missing.
export function netOf(r, z) {
  const p = z.toLowerCase();
  const e = r[p + "_exp"];
  const i = r[p + "_imp"];
  return e == null || i == null ? null : e - i;
}

// Registers the outline map with ECharts once, as "de-region".
let mapReady = null;
export function loadDeMap() {
  if (!mapReady) {
    mapReady = fetchText("data/de/map/europe-de.json").then(text => {
      globalThis.echarts.registerMap("de-region", JSON.parse(text));
    });
  }
  return mapReady;
}
