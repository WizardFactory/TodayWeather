# Weather assistant policy

The policy hooks can be imported from the package entry point or from
`dist/policy/index.js` within this package. Pass them to
`createWeatherAssistant` alongside the existing location and weather adapters.

```ts
const resolveTime = createTimeResolver({
  weekendConvention: (zone, context) => trustedWeekendConvention(zone, context),
});
const decide = createDecisionEvaluator({ approval: fixtureApproval });
const assistant = createWeatherAssistant({ clock, resolve, readWeather, resolveTime, decide });
```

`createTimeResolver` uses the service's single request snapshot. It interprets
civil times in the destination zone or the explicitly requested common zone.
Successful windows disclose the resulting UTC span and each destination's local
dates. Point reads occupy one millisecond. A clock without an explicit end
covers one elapsed hour. A date without a clock covers its full civil day.
The default Saturday–Sunday convention covers Seoul, Tokyo, Singapore, Hong Kong,
Shanghai, New York, Los Angeles, London, Paris and Berlin. An explicit
`weekendConvention` callback can return `saturday-sunday` or ask for dates by
returning `undefined`. An ambiguous start returns two offset-bearing
choices. The caller can select `earlier` or `later` in the repeated zone.
After clarifying an ambiguous end, the caller can express both bounds as an
absolute interval. A multi-site civil comparison with a fold at only some
sites needs separate resolved requests to retain the distinct local times.
A skipped time asks for a different clock or date.

[Policy revision 1](policy-v1.json) contains synthetic calibration for
conformance. A trusted fixture configuration can approve its exact version,
`conformance` scope and named criteria. An absent or mismatching approval
returns weather facts with an abstention. Production judgments require a
separately calibrated and approved revision. Source authorization belongs to
the upstream adapter. This policy also requires credit and fresh source stamps
on every supporting fact.

## Decision rules

- Use exact forecast locations. The service keeps the internal weather target
  in the weather reader. The policy sees validated facts, gaps and display sites.
- Instant-based metrics use the aligned hourly samples in a range. A point
  comparison uses an exact forecast sample or the latest fresh observation for
  a now request. Compare observation times within the table's skew limit and
  preserve those times in the result.
- Period-based metrics need one containing period for a point, or consecutive,
  nonoverlapping periods covering the whole range. Precipitation uses confirmed
  accumulation totals. A warning clearance needs explicit evidence covering
  the requested time. Unsupported coverage and conflicting evidence withhold
  the judgment.
- Comparisons need equal elapsed durations and matching measurement shapes.
  Match units, basis, coverage, standard, statistic and relative interval
  boundaries across sites. Normalize eligible inputs to Celsius, m/s and mm
  for evaluation. Temperature uses the sample mean, precipitation the total,
  and air quality the comparable AQI. Numeric preferences require direction.
- Activity rules run in order. Their predicates use inclusive boundaries with
  the stated numerical tolerance. A unique highest ranked eligible destination
  can be recommended. Equal rankings across all destinations return a tie.
  A tied subset or a set of unsafe destinations yields an abstention.
  Clothing supports single-site advice. Laundry and car washing are outside
  this revision.
- Recommendations and ties cite the sorted supporting fact IDs. Decisions
  withhold when the requested range exceeds the rule, the wire support limit,
  or a mandatory signal is missing. Other useful facts remain visible.

## Native conformance

Read [clock vectors](../../fixtures/policy-time.json) and
[decision vectors](../../fixtures/policy-decisions.json) alongside the policy
JSON in Swift and Kotlin. A clock window tuple is `from, until, localDate,
endLocalDate`. The vector's site zone supplies the output window zone.
Decision measurements are tuples of `value, unit, coverage` followed by an
optional fact-field override. Expand the named profile using the default
measurements and apply the case overrides. A null measurement omits that fact.
Instant facts use the window start for both endpoints. Period facts span the
fixture window. The expected status, kind, action, reason, winner and facts
are asserted through the service hooks in the Node suite.

From the package root, run `npm run build` and
`node --test test/policy*.mjs` on Node 22.12 or later. The reader integration
uses injected transport with synthetic Korean and overseas responses.
