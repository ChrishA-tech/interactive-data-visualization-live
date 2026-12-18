# Interactive Data Visualization - Live GB Carbon Intensity

An interactive visualization of how clean Great Britain's electricity is, built on live data from the [Carbon Intensity API](https://api.carbonintensity.org.uk) (National Energy System Operator, no API key required). The chart is hand-rolled SVG with no chart library and no CDN dependency, so the page works from any static host and every number can be traced to an endpoint.

![Data source](https://img.shields.io/badge/data-live%20API-brightgreen) ![Tests](https://img.shields.io/badge/tests-node%3Atest-blue) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

## What it shows

- **Current carbon intensity** in gCO2/kWh with its index band (low, moderate, high), labelled as actual or forecast depending on what the API has published.
- **Forecast against actual** as a dashed forecast line and a solid actual line, switchable between Both, Forecast only and Actual only.
- **Four ranges**: Today, Last 24 hours, Last 7 days and Tomorrow, each fetched from its documented endpoint when selected.
- **Generation mix right now**: fuel shares as sorted bars, plus a renewable share figure (wind, solar, hydro and biomass).
- **Forecast quality for the selected range**: mean absolute error and bias across periods that already have a measured actual, and the cleanest two-hour window by mean forecast.
- **Inspection**: hover or tap the chart for a tooltip, or use the keyboard-accessible scrubber slider to step through half-hour periods with a live readout. The plotted data is also available as a table.

The source, the exact endpoints used and the retrieval time (local and UTC) are shown at the top of the page after every fetch.

## Live data, no fallback

All data is fetched at runtime in the browser:

| Endpoint | Used for |
| --- | --- |
| `GET /intensity` | Current half-hour intensity |
| `GET /generation` | Current generation mix |
| `GET /intensity/date/{date}` | Today and Tomorrow ranges |
| `GET /intensity/{from}/{to}` | Last 24 hours and Last 7 days ranges |

There is no sample, cached or synthetic data anywhere in the app. If a request times out (10 second limit), returns an HTTP error, returns malformed JSON, fails schema validation or contains an empty series, the chart clears and a loud error banner with a retry button replaces it. Periods whose actual has not been measured yet arrive as `null` and are drawn as a gap in the actual line, never interpolated or filled.

## Run it

Requires Node.js 18 or newer for the local server and tests. The page itself is plain HTML, CSS and JavaScript.

```bash
npm start        # serves at http://localhost:4173
npm test         # unit tests for parsing and transforms
```

Any static file server works too, for example `python3 -m http.server 4173`. Opening `index.html` directly from disk also works in most browsers because the API allows cross-origin requests, but a local server is the reliable route.

## Project structure

```text
index.html          Page structure and copy
styles.css          Layout, responsive rules, reduced-motion support
src/data.js         Pure parsing, validation and transforms (no DOM, no network)
src/app.js          Fetching with timeout, SVG rendering, controls, tooltips
server.mjs          Dependency-free static server for local viewing
tests/data.test.js  node:test unit tests with tiny test-only fixtures
```

Keeping `src/data.js` pure is deliberate: the same validation and maths that run in the browser are unit-tested in Node, and the test fixtures are labelled test-only and never reach the page.

## Error handling

- **Timeout**: every request uses an `AbortController` with a 10 second limit and reports the timeout by name.
- **HTTP errors**: a non-2xx status is reported with its status code and URL.
- **Schema errors**: missing arrays, invalid timestamps, non-numeric forecasts, negative actuals and out-of-range generation percentages all throw a typed `DataError` with a `schema` code.
- **Empty data**: an empty series or a generation mix summing to zero throws an `empty` error instead of rendering a blank chart that looks like zero.
- **Stale responses**: if a second range is selected while a fetch is in flight, the older response is discarded by request id so it cannot overwrite newer data.
- **Partial actuals**: `null` actuals are valid data, not an error. Forecast error statistics simply exclude those periods and say how many measured periods they used.

## Error analysis from a real live run

Values below are from a live run on 18 December 2026 at 02:41 UTC, fetched through the same `src/data.js` parsing code the page uses. They will differ whenever you run it; that is the point of live data.

| Range | Periods | With actual | Forecast min-max | Mean absolute error | Bias (actual - forecast) |
| --- | --- | --- | --- | --- | --- |
| Today (18 Dec) | 48 | 4 | 91-129 | 47.0 | -47.0 |
| Last 24 hours | 48 | 47 | 90-129 | 29.6 | +4.9 |
| Last 7 days | 336 | 291 | 68-240 | 17.3 | -6.6 |
| Tomorrow (19 Dec) | 36 | 0 | 107-151 | n/a | n/a |

At that moment the current period (02:00-02:30 UTC) reported forecast 115 and actual 66 gCO2/kWh, index low, with wind supplying 57.8% of generation, gas 27.6%, nuclear 9.7% and biomass 4.8% - a renewable share of 62.6%.

Three findings worth knowing before trusting any single number:

1. **Early-morning forecasts can be far off.** In the first four measured periods of 18 December the forecast overshot the actual by 47 gCO2/kWh on average, because wind output was stronger than expected. Over seven days the mean absolute error was a calmer 17.3, so a single morning is a poor guide to overall forecast quality. The page therefore always states how many measured periods an error figure is based on.
2. **Actuals can have long gaps.** In the seven-day window, 44 consecutive periods from 12 December 08:00 UTC to 13 December 06:00 UTC had `null` actuals even though they were days in the past. The actual line breaks across that gap rather than bridging it, and those periods are excluded from error statistics instead of being treated as zero.
3. **Endpoints can briefly disagree, and tomorrow is partial.** The current-period endpoint reported an actual of 66 for 02:00-02:30 UTC while the day endpoint still showed `null` actual and a moderate index for the same half-hour, because the day view had not caught up. The page labels which endpoint each figure came from. Tomorrow returned only 36 of 48 periods, since the forecast horizon does not yet cover the full day; the chart plots what exists and the period count is shown in the source line.

## Accessibility

- The scrubber is a native range input, so every period can be inspected with arrow keys, with the readout announced through a live region.
- Range and series controls are real buttons with `aria-pressed` state and visible focus outlines.
- The full plotted series is available as a data table.
- Layout is responsive down to small phones, and `prefers-reduced-motion` disables transitions.

## Tests

```bash
npm test
```

Eight `node:test` cases cover intensity and generation parsing, rejection of empty and malformed payloads, forecast error maths with partial actuals, the cleanest-window search, renewable share and endpoint construction. CI runs the same tests plus syntax checks on every push and pull request.

## License

MIT, Copyright (c) 2026 Chrish Pep Felix A. Data remains the property of its publisher; see the Carbon Intensity API for its terms.
