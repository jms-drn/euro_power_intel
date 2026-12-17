// Germany Flows: Live map and Explorer. Physical flows on Germany's 11
// borders from ENTSO-E, hourly. Positive (net) means power left Germany.
// Map arrows are drawn in screen pixels (custom series): shaft and head are
// one shape ending exactly at the tip, whatever the zoom. A soft light wave
// runs from tail to tip through each arrow, head included: the arrow is cut
// into thin slices whose brightness rises and falls one after another. No
// wave when the device asks for reduced motion, and never in PNG exports.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { ChartPanel } from "./chart.js";
import { card } from "./market-common.js";
import { TimeExplorer } from "./time-explorer.js";
import { HOUR, addDays, cssVar, dateKey, fmtDateTime, fmtLongDate, fmtNumber, fmtTime, heroHtml, parisMidnight, todayParis } from "./util.js";
import { DE_BORDERS, FLOW_SRC, borderOf, getDeFlowDaily, getDeFlowsRaw, loadDeMap, netOf } from "./de-flows-data.js";
import { cards, headlineBlock, meanOf, mul, wireHeadline } from "./es-common.js";

const gw = mw => `${fmtNumber(Math.abs(mw) / 1000, mw && Math.abs(mw) < 1000 ? 2 : 1)} GW`;
const RECENT = 172800000;
// Arrow ends [German side, neighbour side] as [lon, lat]; each label sits
// beyond the neighbour end (pos), clear of the arrow and the other labels.
const ARROWS = {
  FR: { geo: [[7.9, 48.75], [6.7, 48.45]], pos: "left" },
  NL: { geo: [[7.1, 52.3], [5.9, 52.35]], pos: "left" },
  BE: { geo: [[6.2, 50.65], [5.2, 50.55]], pos: "left" },
  AT: { geo: [[12.6, 47.85], [13.9, 47.45]], pos: "right" },
  CH: { geo: [[8.4, 47.75], [8.3, 46.95]], pos: "bottom" },
  CZ: { geo: [[13.1, 50.35], [14.5, 49.95]], pos: "right" },
  PL: { geo: [[14.3, 52.3], [15.9, 52.35]], pos: "right" },
  NO2: { geo: [[7.9, 54.45], [6.3, 57.0]], pos: "left" },
  DK1: { geo: [[9.35, 54.8], [9.3, 55.9]], pos: "top" },
  DK2: { geo: [[11.95, 54.4], [12.05, 55.25]], pos: "top" },
  SE4: { geo: [[13.5, 54.6], [14.3, 55.45]], pos: "right" }
};
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// Outline of one arrow (shaft and head) in pixels, from a to b.
function arrowPoints(a, b, w) {
  const dx = b.at(0) - a.at(0);
  const dy = b.at(1) - a.at(1);
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(mul(len, 0.5), mul(w, 1.4) + 9);
  const hw = w / 2;
  const hh = mul(w, 1.05) + 5;
  const bx = b.at(0) - mul(ux, head);
  const by = b.at(1) - mul(uy, head);
  const side = (x, y, d) => [x - mul(uy, d), y + mul(ux, d)];
  return [side(a.at(0), a.at(1), hw), side(bx, by, hw), side(bx, by, hh), [b.at(0), b.at(1)],
    side(bx, by, -hh), side(bx, by, -hw), side(a.at(0), a.at(1), -hw)];
}

// The same arrow cut into thin slices along its length, for the light wave.
// Each slice: {pts, f}, f = how far along the arrow it sits (0 tail, 1 tip).
function arrowSlices(a, b, w) {
  const dx = b.at(0) - a.at(0);
  const dy = b.at(1) - a.at(1);
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(mul(len, 0.5), mul(w, 1.4) + 9);
  const shaft = len - head;
  const hw = w / 2;
  const hh = mul(w, 1.05) + 5;
  const at = (d, o) => [a.at(0) + mul(ux, d) - mul(uy, o), a.at(1) + mul(uy, d) + mul(ux, o)];
  const half = d => (d <= shaft ? hw : mul(hh, (len - d) / head));
  const cuts = [];
  const ns = Math.max(3, Math.round(shaft / 5));
  const nh = Math.max(3, Math.round(head / 4));
  for (let i = 0; i <= ns; i++) cuts.push(mul(shaft, i / ns));
  for (let i = 1; i <= nh; i++) cuts.push(shaft + mul(head, i / nh));
  const out = [];
  for (let i = 1; i < cuts.length; i++) {
    const d0 = cuts.at(i - 1);
    const d1 = cuts.at(i);
    const w0 = d0 >= shaft ? half(d0 + 0.001) : hw;
    const w1 = half(d1);
    out.push({ pts: [at(d0, w0), at(d1, w1), at(d1, -w1), at(d0, -w0)], f: (d0 + d1) / 2 / len });
  }
  return out;
}

// Brightness keyframes for a slice at position f: dark, a short rise and
// fall, dark again. Every slice shares one duration, so the wave stays in step.
function waveFrames(f) {
  const start = mul(f, 0.45);
  const steps = [[0, 0], [start, 0], [start + 0.1, 0.55], [start + 0.26, 0], [1, 0]];
  const frames = [];
  for (const st of steps) {
    if (frames.length && st.at(0) <= frames.at(-1).percent) continue;
    frames.push({ percent: st.at(0), style: { opacity: st.at(1) } });
  }
  return frames;
}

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
    const lines = DE_BORDERS.filter(b => now.has(b.z) && ARROWS[b.z]).map(b => {
      const v = now.get(b.z);
      const a = ARROWS[b.z];
      const de = a.geo.at(0);
      const nb = a.geo.at(1);
      const outward = v.net >= 0;
      return { b, v, pos: a.pos, label: nb, coords: outward ? [de, nb] : [nb, de], width: 3 + mul(7, Math.abs(v.net) / max), colour: cssVar(outward ? "--s-actual" : "--s-d1") };
    });
    const tip = l => `<b>${l.b.name}</b><br>${l.v.net >= 0 ? "Germany exporting" : "Germany importing"} net <b>${gw(l.v.net)}</b><br>Germany → ${l.b.short}: ${gw(l.v.exp)}<br>${l.b.short} → Germany: ${gw(l.v.imp)}`;
    const option = (tk, { forExport }) => {
      const still = forExport || reduced();
      return {
        backgroundColor: "transparent", animation: !still,
        tooltip: forExport ? undefined : { trigger: "item", backgroundColor: tk.tooltip, borderColor: tk.border, textStyle: { color: tk.text, fontSize: 12 },
          formatter: p => (p.seriesType === "custom" ? tip(lines.at(p.dataIndex)) : "") },
        geo: {
          map: "de-region", roam: !forExport, scaleLimit: { min: 1, max: 5 }, boundingCoords: [[2.5, 59.2], [19.5, 45.6]],
          top: forExport ? 100 : 10, bottom: forExport ? 60 : 10, silent: true, label: { show: false },
          itemStyle: { areaColor: cssVar("--map-other"), borderColor: tk.muted, borderWidth: 1 },
          regions: ["Germany", "Luxembourg"].map(name => ({ name, itemStyle: { areaColor: cssVar("--map-land"), borderColor: tk.text, borderWidth: 1.4 } }))
        },
        series: [
          { type: "custom", coordinateSystem: "geo", z: 3, animationDurationUpdate: 0,
            data: lines.map(l => l.coords.at(0)),
            renderItem: (params, api) => {
              const l = lines.at(params.dataIndex);
              const a = api.coord(l.coords.at(0));
              const b = api.coord(l.coords.at(1));
              const arrow = { type: "polygon", shape: { points: arrowPoints(a, b, l.width) },
                style: { fill: l.colour, opacity: 0.95, shadowBlur: still ? 0 : 8, shadowColor: l.colour } };
              if (still) return arrow;
              const len = Math.hypot(b.at(0) - a.at(0), b.at(1) - a.at(1));
              const duration = 1800 + mul(len, 6);
              const wave = arrowSlices(a, b, l.width).map(sl => ({
                type: "polygon", silent: true, shape: { points: sl.pts },
                style: { fill: "#ffffff", opacity: 0 },
                keyframeAnimation: { duration, loop: true, keyframes: waveFrames(sl.f) }
              }));
              return { type: "group", children: [arrow].concat(wave) };
            } },
          { type: "scatter", coordinateSystem: "geo", symbolSize: 0, z: 5, silent: true,
            data: lines.map(l => ({ name: `${l.b.short} ${l.v.net >= 0 ? "export" : "import"} ${gw(l.v.net)}`, value: l.label, label: { position: l.pos } })),
            label: { show: true, formatter: p => p.name, distance: 10, color: tk.text, fontSize: 11, fontWeight: 600, fontFamily: "Inter",
              backgroundColor: tk.tooltip, borderColor: tk.border, borderWidth: 1, borderRadius: 4, padding: [3, 6] } }
        ]
      };
    };
    this.mapPanel.setTitle("Net flow on each border, latest hour", `${fmtDateTime(t)} Berlin time · arrow width shows size`);
    this.mapPanel.render({
      series: [], source: FLOW_SRC, legendCaption: null,
      custom: {
        option, exportSize: 760,
        legend: [{ name: "Germany exporting", colour: "--s-actual" }, { name: "Germany importing", colour: "--s-d1" }],
        table: () => ({ headers: ["Border", "Germany exports (MW)", "Germany imports (MW)", "Net (MW)"], rows: lines.map(l => [l.b.name, Math.round(l.v.exp), Math.round(l.v.imp), Math.round(l.v.net)]) })
      },
      notes: ["Each arrow points the way the net flow runs; labels say whether Germany is exporting to or importing from that zone. Luxembourg shares Germany's bidding zone and is shaded with it. DK1, DK2, SE4 and NO2 are the Danish, Swedish and Norwegian bidding zones. Map: Natural Earth."]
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
