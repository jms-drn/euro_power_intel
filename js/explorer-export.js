// Full-resolution CSV download for every explorer built on time-explorer.js.
// The chart switches long periods to daily values so it stays quick; this
// adds a "Download hourly CSV" (or 15-minute) button that always keeps the
// resolution chosen in the Resolution box, for the whole period, in one file.
// It adds itself to every TimeExplorer, so no page file needs changing beyond
// importing this module once (es-power.js does).
// Columns: time in UTC, time in Paris, then one column per selected series
// (the ticked series, or the main series plus "Another series" if chosen).
// Comparison years are not included. Values use the chart's unit.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { TimeExplorer } from "./time-explorer.js";
import { csvDateTime, daysBetween } from "./util.js";

const LIMIT = { "15m": 62, "1h": 400 };
const PER_DAY = { "15m": 96, "1h": 24 };
const NAME = { "15m": "15-minute", "1h": "hourly" };
const EXCEL_ROWS = 1048575;
const mul = (a, b) => a / (1 / b);
const quote = s => '"' + String(s).replace(/"/g, '""') + '"';

function period(ex) {
  const s = ex.state;
  const c = ex.cfg;
  const from = s.from < c.firstDate ? c.firstDate : s.from;
  const last = c.lastDate ? c.lastDate() : null;
  const to = last && s.to > last ? last : s.to;
  return { from, to };
}

function wanted(ex) {
  const s = ex.state;
  const m = ex.measure();
  const ok = s.view === "series" && (s.res === "15m" || s.res === "1h") && m && m.intraday !== false;
  return ok ? s.res : null;
}

function seriesList(ex) {
  const s = ex.state;
  if (ex.cfg.multi && ex.subjects().length > 1) return ex.subjects();
  const list = [s.subject];
  if (s.cmp && s.cmp !== s.subject) list.push(s.cmp);
  return list;
}

function ensureBar(ex) {
  if (ex.exportBar) return ex.exportBar;
  const bar = document.createElement("div");
  bar.className = "toolbar-row explorer-export";
  bar.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0 10px";
  bar.innerHTML = '<button class="btn ghost small" type="button" data-full-csv></button><span class="hint" data-full-note></span>';
  const head = ex.root.querySelector(".headline");
  if (head) head.after(bar); else ex.root.prepend(bar);
  bar.querySelector("[data-full-csv]").addEventListener("click", () => download(ex));
  ex.exportBar = bar;
  return bar;
}

function refresh(ex) {
  const bar = ensureBar(ex);
  const res = wanted(ex);
  bar.hidden = !res;
  if (!res || ex.exportBusy) return;
  const { from, to } = period(ex);
  const days = daysBetween(from, to) + 1;
  const rows = mul(days, PER_DAY[res]);
  const btn = bar.querySelector("[data-full-csv]");
  btn.disabled = false;
  btn.textContent = "Download " + NAME[res] + " CSV (about " + rows.toLocaleString("en-GB") + " rows)";
  const note = bar.querySelector("[data-full-note]");
  const parts = [];
  if (days > LIMIT[res]) parts.push("The chart shows this period daily; the download keeps every " + (res === "1h" ? "hour" : "quarter-hour") + ".");
  if (rows > EXCEL_ROWS) parts.push("Too many rows for one Excel sheet; choose a shorter period or hourly.");
  note.textContent = parts.join(" ");
}

async function download(ex) {
  const res = wanted(ex);
  if (!res || ex.exportBusy) return;
  const btn = ex.exportBar.querySelector("[data-full-csv]");
  const { from, to } = period(ex);
  const m = ex.measure();
  const sc = m.scale || 1;
  const digits = (m.decimals ?? 1) + 1;
  const list = seriesList(ex);
  ex.exportBusy = true;
  btn.disabled = true;
  try {
    const maps = list.map(() => new Map());
    const y0 = Number(from.slice(0, 4));
    const y1 = Number(to.slice(0, 4));
    for (let y = y0; y <= y1; y++) {
      const a = y === y0 ? from : y + "-01-01";
      const b = y === y1 ? to : y + "-12-31";
      btn.textContent = "Preparing " + y + "…";
      for (let i = 0; i < list.length; i++) {
        const part = await ex.raw(list.at(i), a, b, res);
        const target = maps.at(i);
        for (const entry of part) target.set(entry.at(0), entry.at(1));
      }
    }
    const times = new Set();
    for (const mp of maps) for (const t of mp.keys()) times.add(t);
    const sorted = Array.from(times).sort((p, q) => p - q);
    const head = ["Time (UTC)", "Time (Europe/Paris)"].concat(list.map(v => ex.subjectLabel(v) + " " + m.label.toLowerCase() + " (" + m.unit + ")"));
    const lines = [head.map(quote).join(",")];
    for (const t of sorted) {
      const cells = [new Date(t).toISOString().slice(0, 16) + "Z", csvDateTime(t)];
      for (const mp of maps) {
        const v = mp.get(t);
        cells.push(v == null ? "" : (v / sc).toFixed(digits));
      }
      lines.push(cells.join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = ex.cfg.key.replace(/\//g, "-") + "-" + res + "-" + from + "-to-" + to + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    btn.textContent = "Downloaded " + sorted.length.toLocaleString("en-GB") + " rows";
    setTimeout(() => { ex.exportBusy = false; refresh(ex); }, 2500);
  } catch (error) {
    console.error(error);
    btn.textContent = "Download failed: " + error.message;
    setTimeout(() => { ex.exportBusy = false; refresh(ex); }, 4000);
  }
}

if (!TimeExplorer.prototype.fullExportAdded) {
  TimeExplorer.prototype.fullExportAdded = true;
  const original = TimeExplorer.prototype.update;
  TimeExplorer.prototype.update = function (...args) {
    try { refresh(this); } catch (error) { console.error(error); }
    return original.apply(this, args);
  };
}
