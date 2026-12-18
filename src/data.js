"use strict";
/* Pure parsing and transforms for the GB Carbon Intensity API.
   No network, no DOM, no fallback data: invalid input throws. */

class DataError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DataError";
    this.code = code;
  }
}

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function parseIntensity(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) {
    throw new DataError("schema", "Intensity response is missing its data array.");
  }
  if (payload.data.length === 0) {
    throw new DataError("empty", "Intensity response contained no periods.");
  }
  return payload.data.map((row, i) => {
    const from = row && row.from;
    const to = row && row.to;
    const intensity = row && row.intensity;
    if (typeof from !== "string" || typeof to !== "string" || !intensity || typeof intensity !== "object") {
      throw new DataError("schema", `Intensity period ${i} is missing from, to or intensity.`);
    }
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
      throw new DataError("schema", `Intensity period ${i} has invalid timestamps.`);
    }
    if (!isFiniteNumber(intensity.forecast) || intensity.forecast < 0) {
      throw new DataError("schema", `Intensity period ${i} has no valid forecast value.`);
    }
    const actual = intensity.actual;
    if (actual !== null && actual !== undefined && (!isFiniteNumber(actual) || actual < 0)) {
      throw new DataError("schema", `Intensity period ${i} has an invalid actual value.`);
    }
    return {
      from,
      to,
      fromMs,
      toMs,
      forecast: intensity.forecast,
      actual: actual === undefined ? null : actual,
      index: typeof intensity.index === "string" ? intensity.index : "unknown",
    };
  }).sort((a, b) => a.fromMs - b.fromMs);
}

function parseGeneration(payload) {
  const data = payload && payload.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.generationmix)) {
    throw new DataError("schema", "Generation response is missing its generationmix array.");
  }
  if (data.generationmix.length === 0) {
    throw new DataError("empty", "Generation response contained no fuels.");
  }
  const mix = data.generationmix.map((row, i) => {
    if (!row || typeof row.fuel !== "string" || row.fuel.length === 0 || !isFiniteNumber(row.perc) || row.perc < 0 || row.perc > 100) {
      throw new DataError("schema", `Generation row ${i} has an invalid fuel or percentage.`);
    }
    return { fuel: row.fuel, perc: row.perc };
  });
  const total = mix.reduce((sum, r) => sum + r.perc, 0);
  if (total <= 0) {
    throw new DataError("empty", "Generation percentages sum to zero.");
  }
  return {
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    mix: [...mix].sort((a, b) => b.perc - a.perc),
    total: Math.round(total * 10) / 10,
  };
}

const RENEWABLE_FUELS = ["wind", "solar", "hydro", "biomass"];

function renewableShare(mix) {
  const total = mix
    .filter((r) => RENEWABLE_FUELS.includes(r.fuel.toLowerCase()))
    .reduce((sum, r) => sum + r.perc, 0);
  return Math.round(total * 10) / 10;
}

function summarise(points) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new DataError("empty", "Cannot summarise an empty series.");
  }
  const forecasts = points.map((p) => p.forecast);
  const withActual = points.filter((p) => p.actual !== null);
  const errors = withActual.map((p) => p.actual - p.forecast);
  const cleanest = points.reduce((best, p) => (p.forecast < best.forecast ? p : best), points[0]);
  const dirtiest = points.reduce((worst, p) => (p.forecast > worst.forecast ? p : worst), points[0]);
  return {
    count: points.length,
    actualCount: withActual.length,
    forecastMin: Math.min(...forecasts),
    forecastMax: Math.max(...forecasts),
    forecastMean: Math.round((forecasts.reduce((a, b) => a + b, 0) / forecasts.length) * 10) / 10,
    actualMean: withActual.length
      ? Math.round((withActual.reduce((a, p) => a + p.actual, 0) / withActual.length) * 10) / 10
      : null,
    mae: errors.length
      ? Math.round((errors.reduce((a, e) => a + Math.abs(e), 0) / errors.length) * 10) / 10
      : null,
    bias: errors.length
      ? Math.round((errors.reduce((a, e) => a + e, 0) / errors.length) * 10) / 10
      : null,
    cleanest,
    dirtiest,
  };
}

/* Best run of `windowSize` consecutive periods by mean forecast.
   Returns null when the series is shorter than the window. */
function cleanestWindow(points, windowSize) {
  if (!Array.isArray(points) || !Number.isInteger(windowSize) || windowSize < 1 || points.length < windowSize) {
    return null;
  }
  let best = null;
  let running = 0;
  for (let i = 0; i < points.length; i += 1) {
    running += points[i].forecast;
    if (i >= windowSize) running -= points[i - windowSize].forecast;
    if (i >= windowSize - 1) {
      const mean = running / windowSize;
      if (!best || mean < best.meanForecast) {
        best = {
          start: points[i - windowSize + 1],
          end: points[i],
          meanForecast: Math.round(mean * 10) / 10,
          periods: windowSize,
        };
      }
    }
  }
  return best;
}

function rangeUrl(base, range, now) {
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const day = (d) => d.toISOString().slice(0, 10);
  switch (range) {
    case "today":
      return `${base}/intensity/date/${day(now)}`;
    case "tomorrow": {
      const d = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      return `${base}/intensity/date/${day(d)}`;
    }
    case "last24": {
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      return `${base}/intensity/${iso(from)}/${iso(now)}`;
    }
    case "last7d": {
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      return `${base}/intensity/${iso(from)}/${iso(now)}`;
    }
    default:
      throw new DataError("range", `Unknown range: ${range}`);
  }
}

const api = { DataError, parseIntensity, parseGeneration, renewableShare, summarise, cleanestWindow, rangeUrl, RENEWABLE_FUELS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.CarbonData = api;
