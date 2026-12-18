"use strict";
/* Browser layer: fetch live data, render hand-rolled SVG, wire controls.
   All parsing and maths live in data.js. No fallback data anywhere. */

const BASE = "https://api.carbonintensity.org.uk";
const TIMEOUT_MS = 10000;
const FUEL_COLOURS = {
  wind: "#3ddc97", solar: "#f5b84c", gas: "#ff8a5c", nuclear: "#b18cff",
  biomass: "#7bc96f", hydro: "#5cc8ff", coal: "#8a8f98", imports: "#ff6b81", other: "#c9d4e6",
};

const state = { range: "today", series: "both", points: [], selected: 0, requestId: 0 };
const $ = (id) => document.getElementById(id);

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error(`Request to ${url} timed out after ${TIMEOUT_MS / 1000} seconds.`);
    }
    throw new Error(`Network error fetching ${url}: ${err && err.message ? err.message : err}`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`Response from ${url} was not valid JSON.`);
  }
}

function fmtTimeUtc(iso) {
  return iso ? iso.replace("T", " ").replace(/:00Z$/, " UTC").replace(/Z$/, " UTC") : "-";
}
function fmtLocal(ms) {
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

function showError(err) {
  $("error-detail").textContent = err && err.message ? err.message : String(err);
  $("error-banner").hidden = false;
  $("chart-status").textContent = "Live data unavailable. See the error above.";
  $("chart-status").hidden = false;
  $("chart").innerHTML = "";
  $("mix-bars").innerHTML = '<p class="chart-status">Generation mix unavailable.</p>';
  $("scrubber").disabled = true;
  $("readout").textContent = "No live data to inspect.";
  for (const id of ["kpi-current", "kpi-renewable", "kpi-mae"]) $(id).textContent = "-";
  $("kpi-window").textContent = "-";
}

function clearError() {
  $("error-banner").hidden = true;
  $("error-detail").textContent = "";
}

function renderKpis(current, generation, points) {
  const summary = window.CarbonData.summarise(points);
  const currentValue = current.actual !== null ? current.actual : current.forecast;
  $("kpi-current").textContent = currentValue;
  $("kpi-current-note").textContent =
    `${current.index} index, ${current.actual !== null ? "actual" : "forecast (actual not yet published)"} ` +
    `for ${fmtTimeUtc(current.from)} to ${fmtTimeUtc(current.to)}. Forecast was ${current.forecast}.`;
  $("kpi-renewable").textContent = window.CarbonData.renewableShare(generation.mix);
  $("kpi-mae").textContent = summary.mae === null ? "n/a" : summary.mae;
  $("kpi-mae-note").textContent = summary.mae === null
    ? "No actuals in this range yet, so forecast error cannot be measured."
    : `Across ${summary.actualCount} measured periods. Bias ${summary.bias > 0 ? "+" : ""}${summary.bias} (actual minus forecast).`;
  const win = window.CarbonData.cleanestWindow(points, 4);
  if (win) {
    $("kpi-window").textContent = `${fmtLocal(win.start.fromMs)} - ${fmtLocal(win.end.toMs)}`;
    $("kpi-window-note").textContent = `Mean forecast ${win.meanForecast} gCO2/kWh across four consecutive half-hours in this range.`;
  } else {
    $("kpi-window").textContent = "n/a";
  }
  return summary;
}

function renderMix(generation) {
  $("mix-sub").textContent =
    `Share of generation by fuel for ${fmtTimeUtc(generation.from)} to ${fmtTimeUtc(generation.to)}, largest first. ` +
    `Percentages sum to ${generation.total}% as returned by the API.`;
  $("mix-bars").innerHTML = generation.mix.map((row) => {
    const colour = FUEL_COLOURS[row.fuel.toLowerCase()] || "#c9d4e6";
    return `<div class="mix-row">
      <span class="fuel">${row.fuel}</span>
      <span class="mix-track"><span class="mix-fill" style="display:block;width:${row.perc}%;background:${colour}"></span></span>
      <span class="pct">${row.perc}%</span>
    </div>`;
  }).join("");
}

function renderTable(points) {
  $("data-table").querySelector("tbody").innerHTML = points.map((p) =>
    `<tr><td>${fmtTimeUtc(p.from)}</td><td>${p.forecast}</td><td>${p.actual === null ? "not yet measured" : p.actual}</td><td>${p.index}</td></tr>`
  ).join("");
}

function linePath(points, x, y, key) {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (p[key] === null) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${x(p.fromMs).toFixed(1)},${y(p[key]).toFixed(1)} `;
    pen = true;
  }
  return d.trim();
}

function renderChart() {
  const points = state.points;
  const svg = $("chart");
  if (!points.length) return;
  const width = 1000;
  const height = 360;
  const pad = { left: 52, right: 16, top: 16, bottom: 36 };
  const values = [];
  if (state.series !== "actual") values.push(...points.map((p) => p.forecast));
  if (state.series !== "forecast") values.push(...points.filter((p) => p.actual !== null).map((p) => p.actual));
  if (!values.length) values.push(...points.map((p) => p.forecast));
  const minV = Math.max(0, Math.floor((Math.min(...values) - 10) / 10) * 10);
  const maxV = Math.ceil((Math.max(...values) + 10) / 10) * 10;
  const minT = points[0].fromMs;
  const maxT = points[points.length - 1].toMs;
  const x = (ms) => pad.left + ((ms - minT) / (maxT - minT)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - minV) / (maxV - minV)) * (height - pad.top - pad.bottom);

  const ticks = 5;
  let grid = "";
  for (let i = 0; i <= ticks; i += 1) {
    const v = minV + ((maxV - minV) * i) / ticks;
    grid += `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(v)}" y2="${y(v)}" stroke="#26355a" stroke-width="1"/>` +
      `<text x="${pad.left - 8}" y="${y(v) + 4}" text-anchor="end" fill="#a8b6cc" font-size="12">${Math.round(v)}</text>`;
  }
  const labelEvery = Math.max(1, Math.floor(points.length / 6));
  let xLabels = "";
  points.forEach((p, i) => {
    if (i % labelEvery !== 0 && i !== points.length - 1) return;
    const label = state.range === "last7d"
      ? new Date(p.fromMs).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })
      : p.from.slice(11, 16);
    xLabels += `<text x="${x(p.fromMs)}" y="${height - 10}" text-anchor="middle" fill="#a8b6cc" font-size="12">${label}</text>`;
  });

  const selected = points[state.selected];
  const area = state.series !== "actual"
    ? `<path d="${linePath(points, x, y, "forecast")} L${x(points[points.length - 1].fromMs)},${y(minV)} L${x(points[0].fromMs)},${y(minV)} Z" fill="rgba(245,184,76,.13)" stroke="none"/>`
    : "";
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.innerHTML =
    grid + xLabels + area +
    (state.series !== "actual"
      ? `<path d="${linePath(points, x, y, "forecast")}" fill="none" stroke="#f5b84c" stroke-width="2.5" stroke-dasharray="7 4" stroke-linejoin="round"/>` : "") +
    (state.series !== "forecast"
      ? `<path d="${linePath(points, x, y, "actual")}" fill="none" stroke="#3ddc97" stroke-width="3" stroke-linejoin="round"/>` : "") +
    (selected
      ? `<line x1="${x(selected.fromMs)}" x2="${x(selected.fromMs)}" y1="${pad.top}" y2="${height - pad.bottom}" stroke="#5cc8ff" stroke-width="1.5"/>` +
        `<circle cx="${x(selected.fromMs)}" cy="${y(selected.forecast)}" r="5" fill="#f5b84c" stroke="#0b1220" stroke-width="2"/>` +
        (selected.actual !== null
          ? `<circle cx="${x(selected.fromMs)}" cy="${y(selected.actual)}" r="5" fill="#3ddc97" stroke="#0b1220" stroke-width="2"/>` : "")
      : "") +
    `<text x="${pad.left}" y="${height - 10}" fill="transparent">.</text>`;
  $("chart-status").hidden = true;
  updateReadout();
}

function updateReadout() {
  const p = state.points[state.selected];
  if (!p) return;
  const error = p.actual === null ? "actual not yet measured" : `actual ${p.actual}, error ${p.actual - p.forecast > 0 ? "+" : ""}${p.actual - p.forecast}`;
  $("readout").textContent =
    `${fmtTimeUtc(p.from)} to ${fmtTimeUtc(p.to)} (${fmtLocal(p.fromMs)} local): forecast ${p.forecast} gCO2/kWh, ${error}, index ${p.index}.`;
  $("scrubber").value = state.selected;
}

function selectNearest(clientX) {
  const svg = $("chart");
  const rect = svg.getBoundingClientRect();
  if (!state.points.length || rect.width === 0) return;
  const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  state.selected = Math.round(fraction * (state.points.length - 1));
  renderChart();
  const p = state.points[state.selected];
  const tip = $("tooltip");
  tip.hidden = false;
  tip.textContent = `${p.from.slice(0, 10)} ${p.from.slice(11, 16)} UTC - forecast ${p.forecast}` +
    (p.actual === null ? ", actual pending" : `, actual ${p.actual}`) + ` (${p.index})`;
  tip.style.left = `${Math.min(rect.width - 270, Math.max(0, clientX - rect.left + 14))}px`;
  tip.style.top = "12px";
}

async function load() {
  const requestId = ++state.requestId;
  clearError();
  $("chart-status").hidden = false;
  $("chart-status").textContent = "Loading live data.";
  const now = new Date();
  const rangeEndpoint = window.CarbonData.rangeUrl(BASE, state.range, now);
  try {
    const [currentPayload, generationPayload, rangePayload] = await Promise.all([
      fetchJson(`${BASE}/intensity`),
      fetchJson(`${BASE}/generation`),
      fetchJson(rangeEndpoint),
    ]);
    if (requestId !== state.requestId) return; // a newer request superseded this one
    const current = window.CarbonData.parseIntensity(currentPayload)[0];
    const generation = window.CarbonData.parseGeneration(generationPayload);
    const points = window.CarbonData.parseIntensity(rangePayload);
    state.points = points;
    const nowMs = Date.now();
    const nearest = points.findIndex((p) => nowMs >= p.fromMs && nowMs < p.toMs);
    state.selected = nearest >= 0 ? nearest : Math.max(0, points.findIndex((p) => p.actual === null) - 1);
    if (state.selected < 0) state.selected = points.length - 1;
    const scrubber = $("scrubber");
    scrubber.max = points.length - 1;
    scrubber.disabled = false;
    renderKpis(current, generation, points);
    renderMix(generation);
    renderTable(points);
    renderChart();
    const retrieved = new Date();
    $("source-line").innerHTML =
      `Source: <a href="${BASE}" rel="noopener">api.carbonintensity.org.uk</a> (National Energy System Operator). ` +
      `Fetched live at ${retrieved.toLocaleString()} local (${retrieved.toISOString()} UTC) from ` +
      `<code>/intensity</code>, <code>/generation</code> and <code>${rangeEndpoint.replace(BASE, "")}</code>. ` +
      `${points.length} half-hour periods in this range.`;
  } catch (err) {
    if (requestId !== state.requestId) return;
    showError(err);
    $("source-line").textContent = `Source: api.carbonintensity.org.uk. Last fetch attempt failed at ${new Date().toLocaleString()} local.`;
  }
}

function wireControls() {
  $("range-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-range]");
    if (!button) return;
    state.range = button.dataset.range;
    for (const b of $("range-controls").querySelectorAll("button")) {
      b.setAttribute("aria-pressed", String(b === button));
    }
    load();
  });
  $("series-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-series]");
    if (!button) return;
    state.series = button.dataset.series;
    for (const b of $("series-controls").querySelectorAll("button")) {
      b.setAttribute("aria-pressed", String(b === button));
    }
    renderChart();
  });
  $("refresh-button").addEventListener("click", load);
  $("retry-button").addEventListener("click", load);
  $("scrubber").addEventListener("input", (event) => {
    state.selected = Number(event.target.value);
    renderChart();
  });
  const wrap = $("chart-wrap");
  wrap.addEventListener("pointermove", (event) => selectNearest(event.clientX));
  wrap.addEventListener("pointerdown", (event) => selectNearest(event.clientX));
  wrap.addEventListener("pointerleave", () => { $("tooltip").hidden = true; });
  window.addEventListener("resize", () => renderChart());
}

wireControls();
load();
