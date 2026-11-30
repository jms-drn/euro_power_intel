// The notification bell: events for the market on screen only. France's
// come from data/alerts.json (links without a market), Spain's from
// data/es/alerts.json (links "es/..."), Germany's from data/de/alerts.json
// (links "de/...", shown once Germany is listed in markets.js). All show by
// default; topic buttons narrow them, and a topic can be muted. A count and
// a glow show unseen ones; seen alerts, muted topics and spread settings are
// remembered in this browser.
// Germany's spread alerts carry partner, rule ("dod" or "drift") and move
// (EUR/MWh). They show only when the move reaches the reader's threshold
// (Alert settings; defaults 20 day on day, 15 drift) and the partner is not
// switched off. A drift alert shows only on the day it crosses the threshold.
// Old Spain basin links (es/hydro/map) open es/hydro/overview.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { MARKETS } from "./markets.js";

const TOPICS = { prices: "Prices", generation: "Generation", hydro: "Hydro", nuclear: "Nuclear", flows: "Flows", demand: "Demand" };
const LEVEL = { record: "Record", month: "Month record", since: "Highest/lowest since", event: "Event" };
const PARTNERS = ["FR", "NL", "AT", "CZ", "PL", "DK1", "CH"];
const DEFAULTS = { dod: 20, drift: 15, off: [] };
const FOOT = {
  fr: "Records, the highest or lowest values for a while, negative prices and new unplanned nuclear outages.",
  es: "Records, the highest or lowest values for a while, negative prices and hydro reserves unusual for the time of year.",
  de: "Records, the highest or lowest values for a while, negative prices and large moves in day-ahead spreads to Germany's neighbours."
};
const button = document.getElementById("bell");
const panel = document.getElementById("bell-panel");
const count = button.querySelector(".bell-count");
let alerts = [];
let topic = "all";
let loaded = false;
let showSettings = false;
let marketNow = () => "fr";
let closeOthers = () => {};

const marketOf = a => { const s = a.link.split("/").at(0); return MARKETS[s] ? s : "fr"; };
const rawPath = a => (MARKETS[a.link.split("/").at(0)] ? a.link.slice(a.link.indexOf("/") + 1) : a.link);
const pathOf = a => rawPath(a).replace(/^hydro\/map(?=$|[/?])/, "hydro/overview");
const topicOf = a => pathOf(a).split(/[/?]/).at(0);
const readSet = name => { try { return new Set(JSON.parse(localStorage.getItem(name) || "[]")); } catch (error) { return new Set(); } };
const saveSet = (name, set, keep) => { try { localStorage.setItem(name, JSON.stringify([...set].slice(-keep))); } catch (error) { void error; } };
const fmtDay = d => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(Date.parse(`${d}T12:00:00Z`));

function spreadPrefs() {
  try {
    const got = JSON.parse(localStorage.getItem("spreadAlerts") || "{}");
    return { dod: Number(got.dod) > 0 ? Number(got.dod) : DEFAULTS.dod, drift: Number(got.drift) > 0 ? Number(got.drift) : DEFAULTS.drift, off: Array.isArray(got.off) ? got.off : [] };
  } catch (error) { return { ...DEFAULTS }; }
}
function saveSpreadPrefs(p) { try { localStorage.setItem("spreadAlerts", JSON.stringify(p)); } catch (error) { void error; } }

// Spread alerts pass only when they reach the reader's own threshold.
function passes(a, prefs) {
  if (!a.rule) return true;
  if (prefs.off.includes(a.partner)) return false;
  const limit = a.rule === "drift" ? prefs.drift : prefs.dod;
  if (Math.abs(a.move || 0) < limit) return false;
  if (a.rule === "drift" && a.prev != null && Math.abs(a.prev) >= limit) return false;
  return true;
}

function recent({ includeMuted = false } = {}) {
  const cutoff = new Date(Date.now() - 345600000).toISOString().slice(0, 10);
  const off = readSet("mutedTopics");
  const prefs = spreadPrefs();
  return alerts.filter(a => a.date >= cutoff && marketOf(a) === marketNow() && passes(a, prefs) && (includeMuted || !off.has(topicOf(a))));
}

export function renderBell() {
  const seen = readSet("seenAlerts");
  const unseen = recent().filter(a => !seen.has(a.id)).length;
  count.textContent = unseen > 9 ? "9+" : String(unseen);
  count.hidden = !unseen;
  button.classList.toggle("glow", unseen > 0);
  const name = MARKETS[marketNow()].name;
  button.title = unseen ? `${unseen} new notable ${unseen === 1 ? "event" : "events"} in ${name}` : `Notable events in ${name}`;
}

function settingsHtml() {
  const p = spreadPrefs();
  const box = (key, label) => `<label class="field"><span>${label}</span><input type="number" min="1" step="1" value="${p[key]}" data-spread-limit="${key}" style="width:5.5em"></label>`;
  return `<div class="bell-settings">
    <p class="muted">Spread alerts (DE minus each neighbour, base, €/MWh). Saved in this browser only.</p>
    <div class="bell-filters">${box("dod", "Day-on-day change of at least")}${box("drift", "7-day vs 30-day average gap of at least")}</div>
    <div class="bell-filters">${PARTNERS.map(z => `<button type="button" data-partner="${z}" aria-pressed="${!p.off.includes(z)}">${z}</button>`).join("")}</div>
    <div class="bell-filters"><button type="button" data-spread-reset>Reset to 20 and 15, all partners</button><button type="button" data-settings>Done</button></div>
  </div>`;
}

function renderPanel() {
  const seen = readSet("seenAlerts");
  const off = readSet("mutedTopics");
  const code = marketNow();
  const m = MARKETS[code];
  const all = recent({ includeMuted: true });
  const topics = [...new Set(all.map(topicOf))].filter(t => TOPICS[t]);
  const list = all.filter(a => (topic === "all" ? !off.has(topicOf(a)) : topicOf(a) === topic));
  const filters = topics.length > 1 || off.size ? `<div class="bell-filters">${["all", ...topics].map(t => `<button type="button" data-topic="${t}" aria-pressed="${topic === t}">${t === "all" ? "All" : TOPICS[t]}${off.has(t) ? " (muted)" : ""}</button>`).join("")}
      ${topic !== "all" ? `<button type="button" class="bell-mute" data-mute="${topic}">${off.has(topic) ? "Unmute" : "Mute"} ${TOPICS[topic]}</button>` : ""}</div>` : "";
  const items = list.length ? `<ul class="bell-list">${list.map(a => `<li><a href="#${marketOf(a)}/${pathOf(a)}" class="${seen.has(a.id) ? "" : "unseen"}"><span class="bell-level ${a.level}">${LEVEL[a.level] || ""}</span><b>${a.title}</b><span>${a.detail}</span><span class="muted">${fmtDay(a.date)} · open the data →</span></a></li>`).join("")}</ul>`
    : `<p class="muted bell-empty">Nothing notable for ${m.name} in the past four days.</p>`;
  const link = code === "de" ? ` <button type="button" class="bell-mute" data-settings>${showSettings ? "Hide alert settings" : "Alert settings"}</button>` : "";
  panel.innerHTML = `<div class="bell-head"><b>Notable events · ${m.name}</b><span class="muted">Past 4 days</span></div>
    ${code === "de" && showSettings ? settingsHtml() : filters + items}
    <p class="bell-foot muted">${FOOT[code] || FOOT.es}${link}</p>`;
}

export function toggleBell(open) {
  const show = open ?? panel.hidden;
  panel.hidden = !show;
  button.setAttribute("aria-expanded", show);
  if (show) {
    renderPanel();
    saveSet("seenAlerts", new Set([...readSet("seenAlerts"), ...recent().map(a => a.id)]), 300);
    renderBell();
  } else {
    showSettings = false;
  }
}

// Called when the market on screen changes: back to "All".
export function resetBellTopic() {
  topic = "all";
  showSettings = false;
  renderBell();
}

export const bellLoaded = () => loaded;

async function germanAlerts() {
  if (!MARKETS.de) return [];
  try {
    const res = await fetch("data/de/alerts.json", { cache: "no-cache" });
    if (!res.ok) return [];
    const json = await res.json();
    return json.alerts || [];
  } catch (error) { return []; }
}

export async function loadBell() {
  try {
    const got = await Promise.all([
      import("./market-data.js").then(m => m.getAlerts()).catch(() => ({})),
      import("./es-data.js").then(m => m.getEsAlerts()).catch(() => []),
      germanAlerts()
    ]);
    alerts = [...((got.at(0) || {}).alerts || []), ...got.at(1), ...got.at(2)];
    loaded = true;
    renderBell();
    if (!panel.hidden) renderPanel();
  } catch (error) { console.error(error); }
}

// getMarket returns the market on screen; close shuts the other menus.
export function setupBell(getMarket, close) {
  marketNow = () => { const m = getMarket(); return MARKETS[m] ? m : "fr"; };
  closeOthers = close;
  button.addEventListener("click", event => { event.stopPropagation(); closeOthers(); toggleBell(); });
  panel.addEventListener("change", event => {
    const box = event.target.closest("[data-spread-limit]");
    if (!box) return;
    const p = spreadPrefs();
    const v = Number(box.value);
    if (v > 0) { p[box.dataset.spreadLimit] = v; saveSpreadPrefs(p); renderBell(); }
  });
  panel.addEventListener("click", event => {
    event.stopPropagation();
    if (event.target.closest("input")) return;
    if (event.target.closest("[data-settings]")) { showSettings = !showSettings; renderPanel(); return; }
    const partner = event.target.closest("[data-partner]");
    if (partner) {
      const p = spreadPrefs();
      const z = partner.dataset.partner;
      p.off = p.off.includes(z) ? p.off.filter(x => x !== z) : p.off.concat(z);
      saveSpreadPrefs(p);
      renderPanel();
      renderBell();
      return;
    }
    if (event.target.closest("[data-spread-reset]")) {
      saveSpreadPrefs({ ...DEFAULTS });
      renderPanel();
      renderBell();
      return;
    }
    const t = event.target.closest("[data-topic]");
    if (t) { topic = t.dataset.topic; renderPanel(); return; }
    const mute = event.target.closest("[data-mute]");
    if (mute) {
      const off = readSet("mutedTopics");
      if (off.has(mute.dataset.mute)) off.delete(mute.dataset.mute); else off.add(mute.dataset.mute);
      saveSet("mutedTopics", off, 50);
      renderPanel();
      renderBell();
      return;
    }
    if (event.target.closest("a")) toggleBell(false);
  });
  document.addEventListener("click", () => { if (!panel.hidden) toggleBell(false); });
}
