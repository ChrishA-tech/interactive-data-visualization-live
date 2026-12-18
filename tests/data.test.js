"use strict";
/* Unit tests for parsing and transforms.
   The fixtures below are tiny, hand-written and test-only. They are never
   shown in the app, which renders live API data or an error state. */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DataError, parseIntensity, parseGeneration, renewableShare, summarise, cleanestWindow, rangeUrl,
} = require("../src/data.js");

const intensityFixture = {
  data: [
    { from: "2026-01-01T00:00Z", to: "2026-01-01T00:30Z", intensity: { forecast: 100, actual: 90, index: "low" } },
    { from: "2026-01-01T00:30Z", to: "2026-01-01T01:00Z", intensity: { forecast: 120, actual: 130, index: "moderate" } },
    { from: "2026-01-01T01:00Z", to: "2026-01-01T01:30Z", intensity: { forecast: 80, actual: null, index: "low" } },
    { from: "2026-01-01T01:30Z", to: "2026-01-01T02:00Z", intensity: { forecast: 60, actual: null, index: "low" } },
  ],
};

test("parseIntensity keeps null actuals and sorts by time", () => {
  const shuffled = { data: [...intensityFixture.data].reverse() };
  const points = parseIntensity(shuffled);
  assert.equal(points.length, 4);
  assert.equal(points[0].forecast, 100);
  assert.equal(points[2].actual, null);
});

test("parseIntensity rejects empty, missing and malformed payloads", () => {
  assert.throws(() => parseIntensity({ data: [] }), (e) => e instanceof DataError && e.code === "empty");
  assert.throws(() => parseIntensity({}), (e) => e.code === "schema");
  assert.throws(() => parseIntensity(null), (e) => e.code === "schema");
  const bad = { data: [{ from: "x", to: "y", intensity: { forecast: 1, actual: 1 } }] };
  assert.throws(() => parseIntensity(bad), (e) => e.code === "schema");
  const badForecast = { data: [{ from: "2026-01-01T00:00Z", to: "2026-01-01T00:30Z", intensity: { forecast: "high", actual: null } }] };
  assert.throws(() => parseIntensity(badForecast), (e) => e.code === "schema");
  const badActual = { data: [{ from: "2026-01-01T00:00Z", to: "2026-01-01T00:30Z", intensity: { forecast: 10, actual: -5 } }] };
  assert.throws(() => parseIntensity(badActual), (e) => e.code === "schema");
});

test("summarise computes forecast error only where actuals exist", () => {
  const s = summarise(parseIntensity(intensityFixture));
  assert.equal(s.count, 4);
  assert.equal(s.actualCount, 2);
  assert.equal(s.mae, 10); // (|-10| + |+10|) / 2
  assert.equal(s.bias, 0);
  assert.equal(s.forecastMin, 60);
  assert.equal(s.forecastMax, 120);
  assert.equal(s.cleanest.forecast, 60);
});

test("summarise reports null error when nothing is measured yet", () => {
  const future = parseIntensity({ data: intensityFixture.data.slice(2) });
  const s = summarise(future);
  assert.equal(s.mae, null);
  assert.equal(s.actualMean, null);
});

test("cleanestWindow finds the lowest mean forecast run", () => {
  const points = parseIntensity(intensityFixture);
  const win = cleanestWindow(points, 2);
  assert.equal(win.meanForecast, 70); // (80 + 60) / 2
  assert.equal(win.start.forecast, 80);
  assert.equal(cleanestWindow(points, 5), null);
  assert.equal(cleanestWindow(points, 0), null);
});

test("parseGeneration sorts descending and validates percentages", () => {
  const gen = parseGeneration({
    data: {
      from: "2026-01-01T00:00Z", to: "2026-01-01T00:30Z",
      generationmix: [
        { fuel: "gas", perc: 30 }, { fuel: "wind", perc: 55.5 }, { fuel: "nuclear", perc: 14.5 },
      ],
    },
  });
  assert.deepEqual(gen.mix.map((r) => r.fuel), ["wind", "gas", "nuclear"]);
  assert.equal(gen.total, 100);
  assert.throws(() => parseGeneration({ data: { generationmix: [] } }), (e) => e.code === "empty");
  assert.throws(
    () => parseGeneration({ data: { generationmix: [{ fuel: "gas", perc: 140 }] } }),
    (e) => e.code === "schema"
  );
  assert.throws(() => parseGeneration({}), (e) => e.code === "schema");
});

test("renewableShare counts wind, solar, hydro and biomass only", () => {
  const mix = [
    { fuel: "wind", perc: 50 }, { fuel: "solar", perc: 5 }, { fuel: "hydro", perc: 2 },
    { fuel: "biomass", perc: 3 }, { fuel: "gas", perc: 30 }, { fuel: "nuclear", perc: 10 },
  ];
  assert.equal(renewableShare(mix), 60);
});

test("rangeUrl builds the documented endpoints and rejects unknown ranges", () => {
  const now = new Date("2026-01-02T12:00:00Z");
  assert.equal(rangeUrl("https://api.example", "today", now), "https://api.example/intensity/date/2026-01-02");
  assert.equal(rangeUrl("https://api.example", "tomorrow", now), "https://api.example/intensity/date/2026-01-03");
  assert.equal(
    rangeUrl("https://api.example", "last24", now),
    "https://api.example/intensity/2026-01-01T12:00:00Z/2026-01-02T12:00:00Z"
  );
  assert.throws(() => rangeUrl("https://api.example", "last-year", now), (e) => e.code === "range");
});
