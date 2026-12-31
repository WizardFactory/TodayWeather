# Place resolution

Import the location functions from the `locations/index.js` module. A weather service can bind its reader as follows.

```ts
const locations = createLocationAdapter({ clock, verifySharing });
const assistant = createWeatherAssistant({
  clock,
  resolve: locations.resolve,
  authorizePoint: locations.authorizePoint,
  resolveTime,
  readWeather: protectTerrainAdvice(readWeather),
  decide,
  format,
});
```

Pass a trusted context as the second argument when invoking an operation. Set
`channel` to `assistant`, use an authenticated caller ID, and assign a
`selectionScope` for the original lookup. Keep that scope for the selected
reference on a later turn and start a new scope for an unrelated lookup.
Unresolved names produce labelled choices or a recoverable gap. Present their
labels and localities as text when the host lacks a picker. References expire
after two minutes by default and are held in a bounded process-local map.
Resolution after process restart or on a different worker can require a new
lookup. Supply a stable route to the same worker if reference continuity matters.

The trusted host supplies the request ID and any sharing evidence separately
from the tool JSON. The injected verifier checks user intent and returns
short-lived claims for that caller, request, purpose, exact point and its
verified time zone. Verification should be idempotent. Private points have
generic labels, and their wire references are ephemeral placeholders.
Catalog evidence for a raw public point must match its coordinates exactly.
`WeatherTarget` is the internal reader input. The service projects sites and
facts into its public result. Apply `protectTerrainAdvice` around the reader
to surface an essential terrain gap for advice about an approximate point.

## Public catalog and POI

The built-in city points come from the shared city catalog and native town data.
The catalog includes the localized place names used in MCP and Android
discovery examples. Bare personal aliases in the seven supported languages
lead to clarification before provider lookup. The service also checks exact
matches in locality components separated by commas, semicolons, slashes or
ideographic commas. Multiword proper names can still use public lookup.
Configuration can supply another independently reviewed catalog. It should
include known collisions, verified local aliases, an IANA zone and the actual
forecast point. A substitute includes a named forecast site and limitations.

The Disneyland park coordinates (P625) and source names come from these Wikidata
structured-data revisions under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
Locality aliases distinguish the travel area from the park's location. For
example, Tokyo context points to the park in Urayasu, Chiba. The catalog uses
the ISO country or territory code, including HK for Hong Kong.

| Park | Wikidata item and revision |
| --- | --- |
| Tokyo Disneyland | [Q843997, 2588393781](https://www.wikidata.org/w/index.php?title=Q843997&oldid=2588393781) |
| Disneyland, California | [Q181185, 2562300098](https://www.wikidata.org/w/index.php?title=Q181185&oldid=2562300098) |
| Disneyland Park, Paris | [Q2313567, 2562308873](https://www.wikidata.org/w/index.php?title=Q2313567&oldid=2562308873) |
| Hong Kong Disneyland | [Q605959, 2588383691](https://www.wikidata.org/w/index.php?title=Q605959&oldid=2588383691) |
| Shanghai Disneyland Park | [Q865312, 2573172037](https://www.wikidata.org/w/index.php?title=Q865312&oldid=2573172037) |

A public POI transport activates when it has a current approval record and the
provider switch is enabled. Supply only channels and languages whose coverage,
terms, data use and attribution rules were reviewed. Match the candidate
source to the approval, configure a per-minute provider quota, keep credentials
inside the transport, and honor the abort signal. Discovery and choices require
terms that permit their use with attribution on the resolved site. The resolver
includes the approved attribution in the matched site's limitations. The
transport receives public names and hints only. The resolver filters exact
normalized names and aliases using the supplied context and asks for selection
when several distinct places match. Synthetic landmark and terrain records
exercise the transport and catalog interfaces in the test fixtures.

## Native public lookup

Mount `createNativePlacesHandler` on a trusted HTTPS listener with a fixed
configured origin. Construct the Fetch `Request` URL from trusted transport and
listener information. Validate the actual listener origin at the mounting
boundary and keep request URLs, authorization headers and bodies out of access
logs. This handler has an independent enable switch and requires an injected
app bearer verifier. The authorization must cover the configured origin and
provide a caller ID and a stable, server-established lookup scope. Keep grant
lifetimes at five minutes or less. A native app can request a fresh grant for
the same scope during an active lookup.

`POST /v1/places/resolve` accepts UTF-8 JSON with `language`, `query` and optional
`country` and `locality`, or `language` and `ref`. Send credentials in the
Authorization header. HTTP 200 returns the validated `result`, with a separate
`catalogPoint` containing the ID, country and coordinates for an exact catalog
match. Provider-only matches omit this field. Keep placements derived from a
device's private location or saved places on the device. Use the local catalog
or ask the user to clarify if remote search cannot supply a usable result.

The handler returns no-store responses and caps JSON bytes, per-caller requests,
and concurrent requests. Explicitly call the handler's `invalidateSelections()`
on rollback to discard pending native lookups and their references. The assistant
channel uses a separate reference scope.
