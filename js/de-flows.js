// Germany Flows: Live map and Explorer. Physical flows on Germany's 11
// borders from ENTSO-E, hourly. Positive (net) means power left Germany.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card } from "./market-common.js";
import { TimeExplorer } from "./time-explorer.js";
import { HOUR, addDays, cssVar, dateKey, fmtDateTime, fmtLongDate, fmtNumber, fmtTime, heroHtml, parisMidnight, todayParis } from "./util.js";
import { DE_BORDERS, FLOW_SRC, borderOf, getDeFlowDaily, getDeFlowsRaw, loadDeMap, netOf } from "./de-flows-data.js";
import { cards, headlineBlock, meanOf, mul, wireHeadline } from "./es-common.js";

const gw = mw => `${fmtNumber(Math.abs(mw) / 1000, mw && Math.abs(mw) < 1000 ? 2 : 1)} GW`;
const RECENT = 172800000;

export class DeFlowsMap {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      ${heroHtml("Power across Germany's borders,", "right now.", "Physical flows on each of Germany's 11 borders, latest from ENTSO-E: what crossed each border in the most recent hour, and the past week. Flows are measured, not scheduled, so they include loop flows through neighbours.")}
      ${headlineBlock()}
      <div data-cards></div>
      <div data-map></div>
      <div data-week></div>`;
    this.headline = wireHeadline(root);
    this.mapPanel = new ChartPanel(root.querySelector("[data-map]"), { title: "Latest hour", size: "map", table: true, source: FLOW_SRC });
    this.weekPanel = new ChartPanel(root.querySelector("[data-week]"), { title: "Past 7 days", size: "tall", overview: true, source: FLOW_SRC });
  }

  async activate() {
    try {
      await loadDeMap();
      const today = todayParis();
      const rows = await getDeFlowsRaw(addDays(today, -7), today);
      const latestPer = new Map(DE_BORDERS.map(b => {
        const hit = rows.filter(r => netOf(r, b.z) != null).at(-1);
        return [b.z, hit ? hit.t : -Infinity];
      }));
      const recent = DE_BORDERS.filter(b => latestPer.get(b.z) > Date.now() - RECENT);
      if (!recent.length) throw new Error("no recent flow data");
      const t = Math.min(...recent.map(b => latestPer.get(b.z)));
      const row = rows.find(r => r.t === t);
      const now = new Map(recent.map(b => {
        const p = b.z.toLowerCase();
        return [b.z, { exp: row[p + "_exp"], imp: row[p + "_imp"], net: netOf(row, b.z) }];
      }).filter(x => x.at(1).net != null));
      const net = [...now.values()].reduce((a, v) => a + v.net, 0);
      const start = parisMidnight(today);
      const full = r => recent.every(b => netOf(r, b.z) != null);
      const todayNet = meanOf(rows.filter(r => r.t >= start && full(r)).map(r => recent.reduce((a, b) => a + netOf(r, b.z), 0)));
      const sorted = [...now].sort((a, b) => b.at(1).net - a.at(1).net);
      const out = sorted.filter(x => x.at(1).net > 50);
      const inn = sorted.filter(x => x.at(1).net < -50).reverse();
      const hour = `${fmtTime(t)}–${fmtTime(t + HOUR)}`;
      const list = arr => arr.slice(0, 3).map(x => `${borderOf(x.at(0)).name} (${gw(x.at(1).net)})`).join(", ").replace(/, ([^,]+)$/, " and $1");
      this.headline.textContent = `Germany was ${net >= 0 ? "exporting" : "importing"} a net ${gw(net)} between ${hour} on ${fmtLongDate(dateKey(t))}${out.length ? `, sending power to ${list(out)}` : ""}${inn.length ? `${out.length ? ", while" : ","} taking it from ${list(inn)}` : ""}.`;
      const big = (arr, sign) => arr.at(0) ? `${borderOf(arr.at(0).at(0)).name} ${sign} ${gw(arr.at(0).at(1).net)}` : "None";
      this.root.querySelector("[data-cards]").innerHTML = cards([
        card(net >= 0 ? "Net exports, latest hour" : "Net imports, latest hour", gw(net), `${hour} · ${now.size} of ${DE_BORDERS.length} borders`, " accent"),
        card(todayNet != null && todayNet >= 0 ? "Net exports today so far" : "Net imports today so far", todayNet != null ? gw(todayNet) : "–", "Average of complete hours"),
        card("Largest export", big(out, "→"), "Latest hour"),
        card("Largest import", big(inn, "←"), "Latest hour"),
        card("Borders exporting / importing", `${out.length} / ${inn.length}`, "Net flow above 50 MW either way")
      ]);
      this.renderMap(now, t);
      this.weekPanel.setTitle("Net flow on each border, past 7 days", "GW · positive = Germany exporting");
      this.weekPanel.render({
        xType: "time", xLabel: fmtDateTime, yName: "GW", zeroLine: true, source: FLOW_SRC,
        series: [
          ...recent.map(b => ({ name: b.name, colour: b.colour, type: "line", width: 1.2, symbols: false, unit: "GW", decimals: 2,
            data: rows.filter(r => netOf(r, b.z) != null).map(r => [r.t, netOf(r, b.z) / 1000]) })),
          { name: "Net total", colour: "--s-actual", type: "line", width: 2.6, z: 20, symbols: false, unit: "GW", decimals: 2,
            data: rows.filter(full).map(r => [r.t, recent.reduce((a, b) => a + netOf(r, b.z), 0) / 1000]) }
        ],
        notes: ["Hourly averages of ENTSO-E's physical flows; the latest hours can be revised. Net total covers hours with data on every border shown. Click a legend entry to hide a border."]
      });
    } catch (error) {
      console.error(error);
      this.headline.textContent = `Flow data could not be loaded (${error.message}).`;
    }
  }

  renderMap(now, t) {
    const max = Math.max(1000, ...[...now.values()].map(v => Math.abs(v.net)));
    const lines = DE_BORDERS.filter(b => now.has(b.z)).map(b => {
      const v = now.get(b.z);
      const out = v.net >= 0;
      const de = b.geo.at(0);
      const nb = b.geo.at(1);
      return { b, v, coords: out ? [de, nb] : [nb, de], width: 2 + mul(10, Math.abs(v.net) / max), colour: cssVar(out ? "--s-actual" : "--s-d1") };
    });
    const option = (tk, { forExport }) => ({
      backgroundColor: "transparent", animation: false,
      tooltip: forExport ? undefined : { trigger: "item", backgroundColor: tk.tooltip, borderColor: tk.border, textStyle: { color: tk.text, fontSize: 12 },
        formatter: p => { const l = lines.find(x => x.b.z === p.data?.z); return l ? `<b>${l.b.name}</b><br>${l.v.net >= 0 ? "Germany exporting" : "Germany importing"} net <b>${gw(l.v.net)}</b><br>Germany → ${l.b.short}: ${gw(l.v.exp)}<br>${l.b.short} → Germany: ${gw(l.v.imp)}` : ""; } },
      geo: {
        map: "de-region", roam: !forExport, scaleLimit: { min: 1, max: 5 }, boundingCoords: [[2.5, 59.2], [19.5, 45.6]],
        top: forExport ? 100 : 10, bottom: forExport ? 60 : 10, silent: true, label: { show: false },
        itemStyle: { areaColor: cssVar("--map-other"), borderColor: tk.grid, borderWidth: 1 },
        regions: ["Germany", "Luxembourg"].map(name => ({ name, itemStyle: { areaColor: cssVar("--map-land"), borderColor: tk.axis, borderWidth: 1.2 } }))
      },
      series: [
        { type: "lines", coordinateSystem: "geo", z: 3, symbol: ["none", "arrow"], symbolSize: 12,
          data: lines.map(l => ({ z: l.b.z, coords: l.coords, lineStyle: { color: l.colour, width: l.width, opacity: 0.9, curveness: 0 } })) },
        { type: "scatter", coordinateSystem: "geo", symbolSize: 0, z: 4, silent: true,
          data: lines.map(l => ({ name: `${l.b.short} ${l.v.net >= 0 ? "→" : "←"} ${gw(l.v.net)}`, value: l.b.geo.at(1) })),
          label: { show: true, formatter: p => p.name, position: "right", distance: 6, color: tk.text, fontSize: 11, fontWeight: 600, fontFamily: "Inter" } }
      ]
    });
    this.mapPanel.setTitle("Net flow on each border, latest hour", `${fmtDateTime(t)} Berlin time · arrow width shows size`);
    this.mapPanel.render({
      series: [], source: FLOW_SRC, legendCaption: null,
      custom: {
        option, exportSize: 760,
        legend: [{ name: "Germany exporting", colour: "--s-actual" }, { name: "Germany importing", colour: "--s-d1" }],
        table: () => ({ headers: ["Border", "Germany exports (MW)", "Germany imports (MW)", "Net (MW)"], rows: lines.map(l => [l.b.name, Math.round(l.v.exp), Math.round(l.v.imp), Math.round(l.v.net)]) })
      },
      notes: ["Each arrow points the way the net flow runs. Luxembourg shares Germany's bidding zone and is shaded with it. DK1, DK2, SE4 and NO2 are the Danish, Swedish and Norwegian bidding zones. Map: Natural Earth."]
    });
  }

  refreshTheme() { this.mapPanel.refreshTheme(); this.weekPanel.refreshTheme(); }
}

// ---------- Explorer ----------
function sumOf(r, k) {
  let s = 0;
  let n = 0;
  for (const b of DE_BORDERS) {
    const v = r[b.z.toLowerCase() + "_" + k];
    if (v != null) { s += v; n += 1; }
  }
  return n ? s : null;
}

export function deFlowsExplorer(root) {
  const daily = k => (r, b) => (b === "all" ? r[k] : r[b.toLowerCase() + "_" + k]);
  return new TimeExplorer(root, {
    key: "de/flows/explorer",
    hero: ["Explore Germany's cross-border flows,", "since 2015.", "Physical flows on Germany's borders from ENTSO-E: net exports, exports or imports for all borders or one, hourly to yearly, against earlier years or another border."],
    firstDate: "2015-01-01", source: FLOW_SRC, fine: "1h", resolutions: ["1h", "1d", "1w", "1M", "1y"],
    subjects: [{ value: "all", label: "All borders" }, ...DE_BORDERS.map(b => ({ value: b.z, label: b.name }))],
    subjectLabel: "Border", compareSubjects: true, compareLabel: "Another border…",
    measures: {
      net: { label: "Net exports (exports minus imports)", short: "net exports", unit: "GW", scale: 1000, decimals: 2, agg: "mean", zeroLine: true, daily: daily("net") },
      exp: { label: "Exports from Germany", short: "exports", unit: "GW", scale: 1000, decimals: 2, agg: "mean", yMin: 0, daily: daily("exp") },
      imp: { label: "Imports into Germany", short: "imports", unit: "GW", scale: 1000, decimals: 2, agg: "mean", yMin: 0, daily: daily("imp") }
    },
    defaults: { measure: "net", subject: "all", preset: "last90", res: "1d" },
    loadDaily: getDeFlowDaily,
    loadRaw: async (b, from, to, measure) => (await getDeFlowsRaw(from, to)).map(r => {
      const e = b === "all" ? sumOf(r, "exp") : r[b.toLowerCase() + "_exp"];
      const i = b === "all" ? sumOf(r, "imp") : r[b.toLowerCase() + "_imp"];
      const v = measure === "exp" ? e : measure === "imp" ? i : e == null || i == null ? null : e - i;
      return { t: r.t, min: 60, v };
    }),
    hasQuarters: () => false,
    fmt: (v, m) => (v == null ? "–" : m.zeroLine ? `${v < 0 ? "−" : ""}${fmtNumber(Math.abs(v) / 1000, 2)} GW` : `${fmtNumber(v / 1000, 2)} GW`),
    sentenceSubject: (m, subj) => (subj === "All borders" ? `German ${m.short}` : `German ${m.short} ${m.short === "imports" ? "from" : m.short === "exports" ? "to" : "with"} ${subj}`),
    notes: () => ["Physical (measured) flows, so they can differ from the commercial exchanges agreed in the markets. Belgium (ALEGrO) and Norway (NordLink) start when their interconnectors opened, around 2020. Before Oct 2018 Swiss flows add up the Amprion and TransnetBW areas, and Danish and Swedish flows come from the zone Germany then shared with Austria. All borders adds up the borders with data each hour."]
  });
}
