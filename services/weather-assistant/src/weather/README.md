# Weather API evidence reader

Import `createWeatherReader` from `dist/weather/index.js` within this package and pass the returned function as `WeatherAssistantDependencies.readWeather`. Inject a Fetch-compatible transport and an ISO instant clock. Source approvals come from the host's trusted configuration. An omitted approval, data-use decision or attribution decision disables that source.

```ts
const readWeather = createWeatherReader({
  fetch: (url, init) => fetch(url, init),
  clock: () => new Date().toISOString(),
  approvals: hostWeatherApprovals,
});
```

The reader accepts the internal `WeatherTarget` issued by the location resolver after authorization. The target stays in process and identifies the point used for the fixed TodayWeather API origin. Read-only GETs omit credentials, reject redirects and use no-store. Concurrent identical reads share only their pending request. A transient primary failure can retry once. An upstream 429 or a 503 with `Retry-After` ends that attempt without a retry. Each optional request uses one attempt and its own deadline.

## Evidence boundaries

- Use the service clock for the request snapshot passed as `retrievedAt`. Check expiry again against the injected clock after the reads finish. Provider publication and observation times come from evidence. Overseas `pubDate.VC` supplies a cache freshness anchor and leaves `issuedAt` absent. The public wire has no verified VC forecast issue time.
- Match the VC civil time zone to the resolved site. A malformed identifier yields `unknown_zone`, and a different zone yields `coverage_mismatch`. Both reject that payload. With an absent identifier and verified site context, use eligible UTC hourly details and offset-bearing observations. Naive observations and civil daily aggregates yield `unknown_zone` when their civil time is required.
- Domestic comparison reads request Celsius from the provider so the evaluator can subtract the original values before converting the difference. Unit-dependent wire fields require a matching unit declaration. W1's explicit Celsius and millimeter values keep their canonical units until presentation. Overseas precipitation amounts and independently qualified probabilities are for the verified hour ending at `at`. Legacy chart rows supply no one-hour evidence.
- Hourly weather displays individual timestamped samples and verified intervals. Available samples can be sparse across the requested window. A successful sample read can contain gaps between samples. Precipitation state, daily aggregates, policy decisions and comparisons still require their own verified interval coverage.
- Daily temperatures carry `coverage: "aggregate"` and `statistic: "min"` or `"max"`. Their spans follow the viewed zone's calendar days, including DST. A valid single extremum may survive with a missing-field gap. A reversed pair is excluded. Each declined or uncovered signal retains its own reason. Stored day forecasts with mixed source cycles require conservative validity and carry an unknown-issue gap.
- Air values use separate observation and forecast records. PM values are concentrations in µg/m³. Grades name their standard and pollutant. A non-current request with a future part needs a usable forecast for each requested pollutant in `[max(now, from), until)`. An interval forecast must intersect that part. Current observations can remain as timestamped context alongside a missing-forecast gap and stay outside future decisions. The coordinate air forecast indexes have distinct scales with no verified equivalent among the assistant's four standards.
- Google pollen dates use UTC. Its categories encode the supplied type or plant and index, such as `type_TREE_index_0`. KMA species grades use a separate vocabulary and Korean calendar dates. The contract has no grains/m³ unit for CAMS concentration. Those data produce a coverage gap.
- The supported official coordinate warning responses need a matching issuer, point, area and validity window. An empty current response establishes coverage only at the checked point and request instant when verified. Korean `specialInfo` without verifiable source validity can support a bounded ranked row when the API supplies valid ranked metadata. It cannot support a structured warning or clearance.

## Shared fixtures

[Weather API fixtures](../../fixtures/weather-wire.json) provide synthetic Korea, optional air and pollen, and official warning responses with expected units, spans, reason behavior and credits. [Overseas one-hour fixtures](../../../../server/test/offline/fixtures/overseas-hourly-evidence.json) are read directly by the TypeScript checks, including the qualified probability case, repeated New York hour and non-integral offset case. MCP tests can inject these bodies via the transport. Swift and Kotlin tests can feed the same JSON to their own readers.

From the package root, build the package and run `node --test test/weather-reader.test.mjs` with Node 22.12 or later. All fixtures are replayed locally.
