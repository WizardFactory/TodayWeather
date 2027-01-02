# Weather assistant presentation

Spread `createPresentation({ catalog, preferences, approvedPublicPoint })` into
the dependencies passed to `createWeatherAssistant`. The hooks are independent
of the delivery channel. Pass the WebApp's public catalog entries as
`{ id, lat, lon }` records, using the public slug as `id`. A resolver can return
a matching slug on its internal weather target. Only exact matching points
produce a catalog link.

- `formatWeatherResult(draft)` builds bounded plain text in all seven languages.
  It describes evidence, the local forecast window, typed gaps, clarifications
  and decisions. Compatible daily temperature lows and highs share a date
  and retain their units. For a window with additional entries beyond the text
  limit, send the structured facts alongside the summary when the host supports
  them. Cards and detail links are optional. The text and MCP card translate
  KMA and Google pollen categories through the same presentation catalog. Valid
  indices for unknown plants display the general pollen label and level, and
  malformed values display as unavailable. Structured facts retain their codes.
  The card deduplicates identical pollen rows and keeps different readings for
  a shared place and day within its row limit.
- The catalog owns Brazilian Portuguese assistant wording and the localized
  pollen kinds and levels. After building the service, run
  `node ios/tools/import_assistant_assets.mjs` from the repository root to
  regenerate both native phrase copies. The `--check` flag verifies the copies.
  Upstream ranked summary prose uses English for Portuguese, Spanish and French.
- `resolvePresentationPreferences(tags, savedUnits, explicit, deviceRegion)`
  supplies a supported wire language and separately selects a device region.
  The optional `preferences(context)` hook supplies trusted device or profile
  settings. Explicit request units override saved settings, which override
  regional defaults. The service passes the selected units to the reader
  before formatting the resulting facts.
- `detailUrl(call, location, context)` uses the requested view or pollutant.
  Pass a trusted `approvedPublicPoint(point, context)` predicate to enable
  coordinate previews for verified public landmarks. A coordinate preview
  carries its exact approved URL internally through validation. If a channel
  revalidates the result, carry the trusted approval separately using
  `ResultContext.approvedPublicPointUrl`. Treat a client-supplied URL as
  untrusted. Render the link as a user-activated action.

The public destinations use the existing link host's city, pollutant and
coordinate routes. The destination preserves place and view. The existing
routes open the current detail screen and have no parameter for a specific
forecast time window. The summary carries the requested time window. Private
points and unsupported views omit the link. Private result sites use response
identifiers and a reserved `private_display_` reference marker to satisfy the
wire shape. The service rejects reuse of that marker before location lookup.
Keep native saved-place keys and destination handles in local process state.

Focused checks are `node --test test/presentation.test.mjs` after the package
build and `playwright test --project=chromium assistant-preview.spec.ts` against
an ad-free WebApp test artifact. The browser and service checks consume the same
link vectors.
