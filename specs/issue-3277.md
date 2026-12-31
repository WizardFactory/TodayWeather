# WebApp native ads: AdSense in-feed slots (#3277)

Behaviour and design contract for native ads in the WebApp (`web/`, PWA and desktop modes). Requirements: [#3277](https://github.com/WizardFactory/TodayWeather/issues/3277). Intent: [intent](../intent/issue-3277.md). Delivery: [plan](../plans/issue-3277.md). Flow: [ad delivery diagram](../docs/architecture/diagrams/web-ad-delivery.html) ([source](../docs/architecture/diagrams/web-ad-delivery.sequence.json)). Written against `master` at `b27b44dd4` on 2026-12-02. WA-0 to WA-7 are merged; ads are off. The work that remains is bounded by the [integration contract](#integration-contract).

Every numbered case below is implemented by a unit or browser test that names the case ID, except the cases that can only be observed in production or in the runbook: CP-1, CP-2, CP-7, the publication part of CP-8 and the operator's steps of CS-8, which the release record covers. Browser tests use a stub ad script supplied by the test ([verification](#verification)); no test contacts the ad network.

## Integration contract

AK's decision of 2026-12-31 puts the remaining work on `integration/3277-web-ads` and into one pull request to `master`. That pull request is a deployable candidate without ads: the [#3452 site](issue-3452.md), the server1 change it depends on ([#3534](https://github.com/WizardFactory/TodayWeather/issues/3534)) and the release guards. Five clauses bind its whole diff, conflict resolutions included. These clause IDs are cited as "integration contract I1 to I5".

- **I1 · Clients and server1.** A caller of the public coordinate route can name one air provider; when that provider has nothing usable, the weather still arrives, without air. The choice is applied before anything is collected, cached or rendered ([contract](issue-3452.md#air-selection-and-publication-rights)). A request without the parameter keeps its present behaviour for the WebApp in every mode, iOS, Android and the widgets, in what they send and in what they receive.
- **I2 · Content.** Offline inputs alone reproduce the 62 city pages in their languages, the content pages in seven languages, the discovery files and the launch checks. "Hourly" describes how often a refresh is tried; the time a page shows is the time of its observation. A template or a green test is not evidence that a schedule runs.
- **I3 · No release by merging.** A merge into the integration branch reaches neither host. The hourly job reads public `master` only. A manual release or restore checks its origin and the real target pages before it exposes a link to them, and `sitemap.xml` has one writer at any time. A public link that is broken today is checked again once its target exists.
- **I4 · Ads stay off.** `web/ads-release.json` stays `{"ads": false}`. The candidate changes no seller file and contains no secret, ad unit, new ad-network call, response header transition, policy publication or request to Google. The cases BC, EL, AD, RQ, LY, CS and CP below keep holding, with documents free of coordinates and ads exercised only through test fixtures.
- **I5 · One candidate, one body of evidence.** Unit merges, full diff, checks and independent review refer to the same base, head and merge result. A new head or a moved base voids what it affects. The work ends with that pull request open at the [final checkpoint](../plans/issue-3277.md#final-pre-merge-checkpoint).

## What changes and what stays

| Today | With this change |
| --- | --- |
| No ads, no ad script, no cookies, no analytics | In-feed ads on three pages in builds that carry ad values. Google's ad script sets cookies and uses browser storage. Still no analytics SDK. |
| [Web ad contract](../docs/architecture/web-client.md#advertising) of #3122, not yet used | Implemented as written: one owning module, build-time values only, no runtime off switch. Its last rule changes: AdSense documents no test configuration, so captures that document ads use the capture tooling's stub ad ([verification](#verification)). |
| CSP in one response header, `script-src 'self'` | The document's policy moves into the built `index.html`. The header passes through a bridge state and ends with the directives a document cannot set ([CSP](#content-security-policy)). |
| Saved coordinate places open at `/weather/p_<lat>_<lon>/…`; every in-app navigation stays in one document | Saved coordinate places open at a coordinate-free address. Unsaved coordinate places and `/loc` previews keep their addresses. The app knows the exact list of clean addresses it produces; a document loaded at any other address never gets the ad script, and moving between the two kinds loads a new document ([addresses](#coordinate-free-addresses)). |
| `/membership` says the web version is free | Unchanged. No ad-removal purchase is added (specification S13: ads shown, no purchase). |

Unchanged: routes other than the coordinate place address, weather and air data, snapshots, the service worker update flow, the native apps, the Cordova clients and the backend.

## Format and network

The format is the Google AdSense **in-feed** ad: Google renders the creative and its ad badge inside the publisher's `ins` element, at the container's width and an automatic height, in a style (fonts, colours, padding, image ratio) set per ad unit in the AdSense console ([in-feed ads](https://support.google.com/adsense/answer/9189958)). AdMob does not serve websites; the web needs AdSense for Content, applied for with the Google account that owns AdMob, and the site is the root domain `todayweather.ai` ([AdMob and AdSense accounts](https://support.google.com/admob/answer/6023158), [sites](https://support.google.com/adsense/answer/12170421)). Auto ads stay off for the site: Google places no anchor, vignette or automatic ad.

Each placement has two ad units, one styled for the light theme and one for the dark theme, because the style belongs to the unit.

## Build configuration

| Value | Shape | Meaning |
| --- | --- | --- |
| `VITE_ADSENSE_CLIENT` | `ca-pub-` and 16 digits (the form the ad code uses; `ads.txt` uses `pub-` and the same digits) | Publisher ID for the client build |
| `VITE_ADSENSE_UNITS` | JSON object. Keys: `weather`, `air`, `places`. Each value: `{"light": U, "dark": U}` with `U = {"slot": "<digits>", "layoutKey": "<text>"}` | The ad units. `slot` and `layoutKey` are copied from the code the console generates for the unit. A placement missing from the object has no slot. |

| ID | Input | Result |
| --- | --- | --- |
| BC-1 | Both values absent or empty | Ad-free build: no ad script, no consent request, no slot element, the ad-free document policy |
| BC-2 | Both values valid | Ads build: `release.json` has `"ads": true` (otherwise `false`; a `release.json` from before this change has no `ads` field and counts as `false`) |
| BC-3 | Only one value, a malformed publisher ID, invalid JSON, an object that names no placement, an unknown placement key, a placement without both themes, a unit with another field, an empty or non-digit `slot`, an empty `layoutKey` | The build fails with a message naming the value |
| BC-4 | Valid values with `VITE_WEB_MODE=demo` | The build fails: demo builds never carry ads |
| BC-5 | The fixture publisher ID the tests build with (`ca-pub-0000000000000000`) | The upload tool refuses the artifact; it is never a deployment candidate |
| BC-6 | The tracked release switch `web/ads-release.json` (`{"ads": false}` or `{"ads": true}`) | `false`: the workflow passes no ad values to the candidate build, so it is ad-free. `true`: the workflow passes the repository variables, and the run fails when they are missing or invalid (BC-3 and the comparison with `release.json` below). The switch is read by the workflow, not by the client. Turning ads on or off is a reviewed change of this file. |

The values are public identifiers but stay out of Git like the apps' ad unit IDs ([private inputs](../docs/operations/private-inputs.md)). They are GitHub Actions repository variables. No URL parameter, `localStorage` or IndexedDB value, or other runtime setting changes BC-1 or BC-2.

The Web app workflow makes up to three builds, each in its own directory:

| Build | Directory | Inputs | Used for |
| --- | --- | --- | --- |
| Candidate | `web/dist` | On a `push` to `master`: the switch (BC-6) and, when it is `true`, the repository variables. On a pull request or a manual run: no ad values, whatever the switch says. | Uploaded as `web-static-dist`. Only the `master` push artifact is a deployment candidate, as today. |
| Ad-free test build | `web/dist` when the candidate is ad-free; otherwise `web/dist-adfree`, built without ad values | — | The ad-free browser suite |
| Fixture ads build | `web/dist-ads-fixture` | The fixture values of BC-5 | The ads browser suite with the stub; never uploaded as `web-static-dist` |

On a `master` push the workflow fails when the candidate's `release.json` `ads` differs from the switch. When the candidate has ads, the policy cases (CS-4) and one weather slot case also run against `web/dist` itself with the stub, so the bundle that can be deployed is the one that was checked.

## Placements and eligibility

A slot exists only on an allowed address, while its page shows its own weather content.

**Allowed addresses.** The decoded page address must be exactly one of these, with an optional trailing slash. Anything else is not allowed: another path, a `p_<lat>_<lon>` segment, any other query parameter (also one that merely looks like a place or a pair of numbers), and any fragment.

| Path | Place segment | Query |
| --- | --- | --- |
| `/weather/<place>/hourly`, `/daily`, `/overview` | A catalog ID, or `s_<key>` of a saved place | None |
| `/air/<place>` | Same | None, or `pollutant=<code>` with a pollutant code the page knows |
| `/locations` | — | None |

The address is checked when a slot is about to add the ad script and again, synchronously, immediately before each request.

**Addresses that may add the ad script.** Only in a clean document (AD-9): the allowed slot addresses above, when a slot is eligible there; and the clean Settings address (`/settings`, with or without the trailing slash), only by the reader's press on "Ad privacy choices" (CP-3), which makes no slot request. The loader checks both conditions itself immediately before it adds the script. No other address adds it.

| ID | Page and state | Slot |
| --- | --- | --- |
| EL-1 | Allowed weather address with weather rendered, from the network or a stored snapshot | `weather`: directly after the air summary panel, before the grid of detail tiles. One slot for the three views. |
| EL-2 | Allowed air address with the air detail panel rendered, also when only its hourly chart is empty | `air`: after the hourly pollutant panel |
| EL-3 | `/locations` with at least one saved place and an empty search field | `places`: below the last saved place. Of the three placements this page is the closest to a navigation screen, which Google's policies exclude; it is the first to drop if the site review or a policy notice objects. |
| EL-4 | Any address outside the allowed table: coordinates in the path or query (plain or percent-encoded), an unexpected query parameter or fragment, a link arrival (`from=link`) | None, and no slot adds the ad script |
| EL-5 | Shared-link previews `/place/<id>` and `/loc` | None |
| EL-6 | `/`, `/start` (place search and recommended cities), `/nation/*`, `/warnings`, `/settings/*`, `/notifications/*`, `/help`, `/membership`, unknown routes | None |
| EL-7 | Loading, error and empty states of EL-1 to EL-3 ("select a place", no air data at all); `/locations` while the search field has text | None |
| EL-8 | The browser reports offline | No new slot. A slot filled earlier stays when the connection drops. |
| EL-9 | Ad-free and demo builds | None on any page |

Nationwide views, warnings and previews carry no ad in this change: warnings are emergency information, and previews keep the "open in the app" banner as their only prompt.

## Coordinate-free addresses

The ad request sends the page address to Google ([PII in URLs](https://support.google.com/adsense/answer/6156630)). Current-location and address-search places have the ID `p_<lat>_<lon>` (three decimals, about 100 m), which is in the address today. Google requires opt-in consent before a publisher discloses information that can infer a user's precise location ([Publisher Policies](https://support.google.com/adsense/answer/10502938)). AK decided on 2026-12-02 that coordinate-free addresses are part of this issue.

The design does not try to recognize coordinates in an address. It lists the addresses that are known to be free of them, and treats every other address as unsafe for the ad script.

**Clean addresses.** One pure function, `cleanAddress`, decides. An address is clean only when, decoded once, it is exactly one of the forms below, with an optional trailing slash and no fragment. Every other address is not clean: `/loc`, a `p_…` segment or any other place segment, a sub-path or parameter that is not listed, a listed parameter with a value that is not listed, a fragment, an unknown route.

| Route | Place segment | Query (each parameter optional, values from the route's own list) |
| --- | --- | --- |
| `/`, `/start`, `/locations`, `/warnings`, `/help`, `/membership`, `/settings`, `/nation/weather`, `/nation/air` | — | None |
| `/weather/<place>/hourly`, `/daily`, `/overview` | A catalog ID, or `s_` and a key of the form AD-1 gives | `from=link` |
| `/air/<place>` | Same | `pollutant=<code>`, `from=link` |
| `/notifications/<place>` | Same | None |
| `/place/<catalog ID>` | A catalog ID | `view=<view>`, `pollutant=<code>`, `from=link` |

The table follows the routes and parameters of `web/src/App.tsx` and `web/src/deeplink.ts` at this commit; WA-3 pins it with a table-driven unit test. The slot addresses of the previous section are a subset of it.

**Clean documents.** A document is clean when the address it was loaded with is clean. This is decided once, at startup, before the first render, and never changes for that document.

| ID | Case | Result |
| --- | --- | --- |
| AD-1 | A coordinate place is saved (current-location entry or address-search favorite) | Its address segment is `s_<key>`, where the key is derived, never stored: the first 65 bits of HMAC-SHA-256 in base32 (`a-z2-7`, 13 characters), keyed with the UTF-8 bytes of the stored salt string and computed over the UTF-8 bytes of the place ID; the first current-location entry of the list uses the message `"current"` instead (AD-6), and any further entry marked current uses its place ID. The salt is one per-browser secret in `localStorage` (`tw.web.v1.address-salt`), separate from the preferences, in canonical form only: exactly 43 base64url characters that decode to 32 random bytes and encode back to the same text. Test vector: salt `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`, place ID `p_37.5_127.1` → key `tp43xjhsq2oif`; message `current` → `purnreih2kbfv`. The key is unrelated to the coordinates and cannot be reversed without the salt. |
| AD-2 | The app navigates to a saved coordinate place (list, start route, current-location fix, view tabs, air link, notifications link) | The address uses `s_<key>`; the view, `pollutant` and `from=link` parts are kept as today |
| AD-3 | A saved coordinate place is opened by its old address `/weather/p_…/…` or `/air/p_…`, a `/loc` link lands on it, or a preview is saved | The app goes to the `s_<key>` address by replacing the document (AD-9), keeping the view, `pollutant` and `from=link`; the page shows the same place. A saved preview does so only after its preferences write completed (AD-14). A link arrival stays a link arrival (no ad, EL-4). Which place the landing shows follows from its address alone: an `s_<key>` address names a saved place; a catalog ID with `from=link` names the catalog city, as before this change; and a `p_<lat>_<lon>` segment with `from=link` names the stored place with exactly that ID, which is that point (any other saved place stays excluded from a link arrival). Whenever the preferences are read or imported, every stored ID is either a catalog ID whose city's point equals the place's rounded point (the 3-decimal rounding of `coordinates()`) exactly, or the coordinate ID `p_<lat>_<lon>` of the place's own rounded point; any other ID (a catalog ID at another point, a `p_` ID naming another point, or any other text, possible only through an import or old data) is replaced by the place's own coordinate ID, keeping its name, address and place in the list (its old snapshots may be dropped). Every ID therefore names its own point: a saved place with a catalog ID and the catalog city are the same point, and a stored `p_` ID matches its coordinates. When a list repeats an ID, the first occurrence wins, as before; the selection follows only the entry kept, and a selection on an entry merged into one already kept at the same point selects that entry. The app itself only stores IDs that satisfy this rule: live geocoding and, since this change, the demo build's current-location answer use the coordinate ID of the point. |
| AD-4 | A `p_…` address of a place that is not saved, or a `/loc?lat=…&lon=…` preview | Today's address and behaviour; the address is not clean, so no ad and no ad script (EL-4, EL-5, AD-9) |
| AD-5 | Preferences saved before this change | At the first start, before the first route renders, the salt is created (AD-12); every saved coordinate place then has its derived address. The preferences record, place IDs, favorites, their order, the current-location entry and snapshots (keyed by place ID) are unchanged. This covers data written by released (live) builds. Demo builds are never deployed (the uploader accepts only live direct artifacts); a current-location entry an earlier demo build stored under a catalog ID at another point may be normalised to its coordinate ID (AD-3). |
| AD-6 | A new current-location fix replaces the current-location entry | The entry's key is HMAC(salt, `"current"`), so the address does not change with the position. Only the first entry marked current has this key; a further one (old or imported preferences) is addressed by its place ID, so each opens its own point. |
| AD-7 | "Open in the app" links, shared links and the backup file | They are built from the stored place (coordinates or public ID), as today. A key appears only in the page address: it is not in a shared link, and neither a key nor the salt is in the backup file. An imported coordinate place resolves with this browser's salt. An import is applied, and the snapshots of places it drops are deleted, only when its preferences write completes without an error; when it throws, the list and snapshots stay and the storage notice says so. |
| AD-8 | An `s_<key>` address that no place in the stored preferences derives (another browser, cleared storage, a place deleted here or in another tab) | Today's unknown-place state ("select a place"), no ad. Resolution derives the keys of the stored places and compares; nothing else is looked up. |
| AD-9 | Navigation | In-document navigation happens only from a clean address to a clean address in a clean document, and between addresses that are not clean in a document that is not clean. Every other move is a document load (`location.assign`, or `location.replace` for a redirect): from a document that is not clean to a clean address, and from a clean document to an address that is not clean (a place shown without saving at the 30-place limit, a preview). A clean document's history therefore holds clean addresses only, Back and Forward across the boundary are ordinary document history, and the ad script, which only a clean document can add, never shares a document with an address that the app, a link or a redirect produced and that is not clean. The one exception is text the reader types into the address bar (AD-13). One navigation helper applies the rule; links and programmatic navigation use nothing else. A document the app loads for a move receives, once, presentation state that in-document navigation would have kept: that the reader made the move (focus goes to the page), a notice such as the full-list toast, and a help section to scroll to. It never carries which place opens; that follows from the address (AD-3). Every start reads and discards that hand-over, and applies it only when started at exactly its address within ten seconds, so a cancelled navigation can at worst move focus or show a notice once in a later visit. The install help opens `/help` and scrolls to its section; no fragment enters the address. |
| AD-10 | A build from before this change runs on the same browser (rollback) | It ignores the salt and never rewrites it. It opens `p_…` addresses as before and shows the unknown-place state for `s_…` addresses. The preferences format and place IDs are unchanged, so after the newer build returns the same `s_<key>` addresses resolve, and the selected place and snapshots are intact, for data written by released (live) builds (AD-5). While the service worker that controls a page is from before this change (an update still waiting), an offline document load would be answered with that build's shell, so the page makes no `s_<key>` address: saved coordinate places keep their `p_…` addresses until a worker that answers that it knows them is in control. A change of controlling worker withdraws `s_<key>` addresses at once; only the answer of the worker now in control restores them. A start asks the controlling worker before its first render and waits for the answer for at most 300 ms, so a fresh document names a saved coordinate place by its `s_<key>` address at once instead of loading its `p_…` address first; without an answer in that time it keeps `p_…` addresses and asks again after the render. The answer counts at the first render only while the worker that gave it still controls the page, and the stored salt is read for the last time after that wait. |
| AD-11 | A place is deleted, or the browser data is cleared from Settings | A deleted place's address stops resolving with it (AD-8); nothing else is removed. Clearing removes the preferences, the display settings, the salt and the snapshot database, and reports success only when each removal is confirmed (the records read back as absent, the database deletion succeeded rather than being blocked or failing); otherwise it says it could not delete everything and the screen shows what is still stored. A new salt is created afterwards. |
| AD-12 | Two tabs create the salt at the same time (the first start after the update in two tabs) | They agree on one salt. A start reads the salt; only when the read returned no value (never when it failed) does it create one, inside a cross-tab lock (Web Locks, name `tw.web.v1.address-salt`), reading it again inside the lock, writing only if it is still absent, and using it only when the value read back equals the value written. Only this creation can wait, before the first render. A start listens for a change of the salt from before its first wait and reads the stored value again immediately before its first render, so a clear in another tab during the start is not missed. One rule decides whether a stored value is used, on every read (start, that re-read, the app's re-read and its `storage` listener): the browser has Web Locks, the value is canonical and it is the value stored now. An existing value is never overwritten or removed except by clearing the browser data, also when it is not canonical. When a tab sees the salt removed or replaced by another tab, it stops using its salt at once (no `s_<key>` address is made or resolved with it), reads or creates the salt again, and takes the result only while it is still the stored value. Without Web Locks, or when the salt cannot be read or written, does not read back as written, or is not canonical, the session makes no `s_<key>` address: saved coordinate places keep their `p_…` addresses and carry no ad. Writes of the preferences themselves are as before this change; two tabs changing the place list at the same moment keep the existing last-write-wins behaviour, which this issue does not change. |
| AD-13 | The reader types into the address bar of a clean document so that only the fragment changes (for example `#lat=…`), which every browser applies to the open document without a load | Outside the guarantee: no web page can prevent this change, and the text is the reader's own input, not a location the WebApp collected. The app still limits it: on the `hashchange` or `popstate` event it loads the new address as a new document at once and makes no request in between. Between the browser's change and that load, an ad script already running in the document could read the typed text. The app's own in-page anchor, the skip link, moves focus without changing the fragment. |
| AD-14 | The preferences write throws when a coordinate place is saved (storage full or blocked) | The place counts as unsaved: the app stays on, or goes to, its coordinate address, shows it from the address with today's storage notice, switches to no `s_<key>` document and shows no ad. A save counts when its `setItem` completes without an error; there is no read-back and no rollback. When a later save succeeds, AD-3 applies. |

Catalog places keep their addresses (`/weather/seoul/hourly`). An address that arrives with anything extra, for example a campaign parameter, is not clean: its page shows no ad, and the next navigation to a clean address loads a clean document. The address of a saved coordinate place can no longer be pasted into another browser (AD-8); sharing goes through the share action, as today. `specs/deeplink.md` and the deep-link browser tests that expect a `p_…` address after saving change with WA-3.

## Requests

A **visit** is the time the app stays on one page: the placement and its place (`weather` + place, `air` + place, `places`). Switching between hourly, daily and overview, changing `pollutant`, and Back or Forward among those stay in the visit. The visit ends when the route shell reports another page, including pages without a slot. The route shell, not the slot component, reports visits, so a slot that disappears and returns is still in the same visit.

| ID | Case | Result |
| --- | --- | --- |
| RQ-1 | First eligible slot of the document | The ad script (`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=<publisher>`, `async`) is added once per document, after the page's weather content has rendered. No slot adds it on an address or page outside EL-1 to EL-3. The only other way it is added is the reader's press in Settings (CP-3), which creates no slot and no request. |
| RQ-2 | The slot is more than one viewport height away from the visible area | No request yet |
| RQ-3 | The slot comes within one viewport height of the visible area, the script is ready, the visit is still the current one and the address is allowed at that moment | One request (`adsbygoogle.push`) for its `ins`: at most one per visit, also when React runs the effect twice (`StrictMode`) |
| RQ-4 | Timer, weather refetch, window focus or visibility change, theme, language or text-size change, window resize or rotation, menu open or close, a switch between hourly, daily and overview, a pollutant or station change on the air page, scrolling the slot out of view and back | No new request; the slot and its ad stay |
| RQ-5 | The user navigates to another page or another place, including Back and Forward to it | The old slot is removed with its page and a new visit starts; its slot follows RQ-2 and RQ-3 |
| RQ-6 | The theme when the slot is created | Selects the light or dark unit. A later theme change keeps the unit (RQ-4). |
| RQ-7 | The ad script fails to load (blocked, offline, error) | No slot content, no message, no retry on a timer. The next visit may try again. |
| RQ-8 | The request address | Every slot request the app makes (`push`) comes from an allowed address (EL-4) in a clean document (AD-9). After a typed fragment (AD-13) the app makes no `push` before the new document loads, also when the first request of the visit was still pending. What Google's script, already running, does in that moment is outside the app's control and outside the guarantee (plan D10). |
| RQ-9 | After the request, the slot's content condition ends within the visit: search text on `/locations`, an error or empty state replacing the page content | The slot and its ad are removed and not created again in this visit, also when the content returns |
| RQ-10 | Before the first request of a visit the page becomes eligible: the content renders, the connection returns, the search field is cleared | The slot is created then and follows RQ-2 and RQ-3 |
| RQ-11 | The user leaves for another page while the ad script is still loading | The script's arrival makes no request for the visit that ended; the new page decides for itself |

Google forbids refreshing ads without a user request ([ad placement policies](https://support.google.com/adsense/answer/1346295)); RQ-3 to RQ-5 and RQ-9 are the WebApp's reading of it for a single-page app, for which Google publishes no guidance.

## Layout

| ID | Case | Result |
| --- | --- | --- |
| LY-1 | Slot container | Full width of the page's panel column, with a block `ins` and no fixed height. At a 320 px viewport it is at least 250 px wide, the minimum of a fluid unit. |
| LY-2 | Before the slot is filled | Zero height, no margin, no border, no placeholder. It is not hidden with `display: none`. |
| LY-3 | Filled (`data-ad-status="filled"`) | The container takes the panel gap above and below. It has no heading or label of its own: Google's badge marks the ad, and custom labels other than "Advertisements" or "Sponsored Links" are not allowed. The container has the accessible name "Advertisement" in the UI language. |
| LY-4 | Unfilled (`data-ad-status="unfilled"`), script blocked or failed | Zero height and no margin remain; the page looks like an ad-free build |
| LY-5 | Any fill or no-fill | Content above the slot does not move. A fill moves only content below the slot. |
| LY-6 | Neighbours | The slot is in the vertical scroll, outside the horizontal chart scrollers, and separated from the nearest control by at least the panel gap. No sticky or floating ad. |
| LY-7 | Desktop mode | The slot has the width of the main column's panels |
| LY-8 | Text-size setting, sky backgrounds, motion | Do not apply inside the ad |

## Content security policy

Google supports only a strict CSP for AdSense, because the domains its code uses change, and warns that tighter policies may break without notice ([CSP for AdSense](https://support.google.com/adsense/answer/16283098)). Its example is nonce-based. A static site cannot issue a nonce per response, so the WebApp uses the hash form of the same strict policy: one inline bootstrap script allowed by its SHA-256, and `'strict-dynamic'` for what that script loads.

The policy for the document is delivered by a `<meta http-equiv="Content-Security-Policy">` element that the build writes as the first element after the character set. The policy and the bootstrap hash then travel with the HTML. The response header keeps a script policy for as long as an artifact without a document policy can still be served, and is reduced only when ads need it.

| Document policy | Text |
| --- | --- |
| Ad-free build | `default-src 'self'; script-src 'sha256-<bootstrap>' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' <API origin of the build>` |
| Ads build | `default-src 'self'; script-src 'sha256-<bootstrap>' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https:; frame-src https:` |

| Header state | `Content-Security-Policy` response header | Serves |
| --- | --- | --- |
| Original | Today's policy (`script-src 'self'`, …) | Artifacts without a document policy |
| Bridge | Today's policy with the bootstrap hash added: `script-src 'self' 'sha256-<bootstrap>'` (two hashes while a release changes the bootstrap) | Artifacts without a document policy and ad-free artifacts with one. Scripts stay restricted for both. An ads artifact runs, but its ad script is blocked. |
| Reduced | `worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` | Artifacts with a document policy, ad-free or ads. An artifact without one would run without a script policy and is refused. |

The other response headers (`X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, `nosniff`) do not change. The ads build follows Google's example for `script-src` (`'unsafe-inline'`, `https:` and, in the ad-free policy, `'self'` are fallbacks that browsers with `'strict-dynamic'` ignore) and leaves images, frames, connections and inline styles open to HTTPS, as the example does. The ad-free build keeps today's limits; only the way scripts are admitted changes. The bootstrap text does not contain the entry file's name, so its hash changes only when the bootstrap source changes.

| ID | Case | Result |
| --- | --- | --- |
| CS-1 | Built `index.html` | Its first element after `<meta charset>` is the policy; it has exactly one inline script, the bootstrap, and no other `script` element. The policy's hash equals the SHA-256 of the bootstrap text. |
| CS-2 | Bootstrap | Applies the saved appearance before first paint (what `/theme.js` does today, built from the same source), then adds the entry module named in the document, only when that is a same-origin script directly under `/assets/` (otherwise it loads nothing). It contains no ad code. `/theme.js` stays a served file and the route function keeps allowing it while an artifact from before this change is a rollback target; removing it is a later, separate change. |
| CS-3 | Ad-free build under its policy | The browser suite passes with no CSP violation. A parser-inserted script, an inline script without the hash, and a frame, image or connection to another origin are blocked. |
| CS-4 | Ads build under its policy with the reduced header, with the stub ad script | The stub loads, adds a second script from another origin, a frame, an inline style, an image and a connection, with no CSP violation |
| CS-5 | Chromium, WebKit and Firefox | CS-3 (WA-2) and CS-4 (WA-4) hold in each, including a lazily loaded language chunk and the service worker registration |
| CS-6 | Compatibility check of an artifact against the live header, run by the upload preflight before any write | A live header is in a state only when it is byte-equal to the template text for that state. A document has a policy only when it starts with the expected prefix the build writes (doctype, `html` language, `head`, the character set, the policy `meta`, the theme colour and the bootstrap naming its entry) and its policy is byte-equal to the allowed policy text (ad-free or ads) for the hash of the bootstrap that follows; a document that mentions a policy in any other form is refused under every header, and one that mentions none is an artifact without a document policy. Allowed pairs only: no document policy with Original or Bridge; ad-free document policy with Bridge (its hash must be in the header) or Reduced; ads document policy with Reduced. Every other pair is refused with the reason. |
| CS-7 | Backup of the current deployment before an upload (`scripts/web-release-snapshot.mjs`), on the manual path and in the guarded release workflow | Checks the hosting only (alias, origin, access control, HTTPS, route function, error mappings). It makes no claim about a candidate, and accepts each header state, so a deployment of either artifact form can be backed up and restored. |
| CS-8 | Header change (runbook step) | Before Original to Bridge: nothing to check. Before Bridge to Reduced: the live `index.html` carries a document policy. Before Reduced to Bridge: the live `index.html` is ad-free with a document policy and its bootstrap hash is in the new header. Before Bridge to Original: the live `index.html` has no document policy. Before Bridge to Bridge with other hashes (a release that changes the bootstrap): the live `index.html` has no document policy, or its bootstrap hash is among the new ones. Original and Reduced never change into each other directly. After each change the operator waits until the distribution reports deployed and runs the live smoke; each state reached this way is an allowed pair of CS-6. |
| CS-9 | Live smoke | Reads the header from the response and the document policy from the HTML. Passes for the allowed pairs of CS-6. Fails when the header lacks `frame-ancestors 'none'`, when a document policy's hash does not match its bootstrap, when the entry module the document names does not return 200, or when an ad-free policy's `connect-src` lacks the API origin. With no document policy it applies today's header checks. Reports `ads` from `release.json` (absent counts as `false`). |
| CS-10 | Online navigation with a service worker | The worker asks the network first, so a navigation gets the current HTML with the current header and its own document policy, before the user accepts an update |
| CS-11 | Offline navigation | The worker answers with the cached `index.html` and the header stored with it; the pair was allowed when it was cached, and stays self-consistent whatever the live header is now |

Threat model of CS-6, CS-8 and CS-9: these checks prevent pairing mistakes between artifacts produced by this repository's build (or by earlier builds) and the live header. They are not a defence against a hand-crafted or tampered `index.html`. The guarded release workflow verifies the SHA-256 of the archived artifact it downloads; the manual uploader refuses a `-dirty` build but does not tie `index.html` to its commit, so on that path the operator relies on choosing an artifact built by CI or from a clean checkout. The remaining safeguards against a malformed document are three exact rules: the attribute name `http-equiv` is counted case-insensitively (attribute names are never decoded from character references), and a document with a policy has exactly one, in the expected prefix, while a document without one has none; the bootstrap contains no `<`, CR (U+000D) or NUL (U+0000), which the build refuses to emit, so the text checked is the text the browser hashes; and the policy and the header are byte-equal to the allowed texts. Any other document is invalid under every header.

Rollout:

1. Original to Bridge, with the bootstrap hash of the candidate. Today's artifact keeps working with its script restriction.
2. Upload the first artifact with a document policy (ad-free).
3. Bridge to Reduced, only when the first ads release is prepared. From then on a rollback target must carry a document policy.

Rollback to an artifact from before this change, from wherever the rollout stands. Each step leaves an allowed pair, so the live smoke passes after each:

1. If the live artifact has ads: upload an ad-free artifact with a document policy (header still Reduced).
2. If the header is Reduced: Reduced to Bridge, with the live bootstrap hash.
3. Upload the old artifact. It still finds `/theme.js` (CS-2).
4. Bridge to Original.

A unit test walks both sequences, rollout and rollback from an ads release, through the compatibility pairs. A browser test serves a frozen copy of the shell from before this change (its `index.html`, `/theme.js`, service worker and precache list) behind the bridge header and checks the appearance script, a new service worker installation and an offline start.

Evidence (Chromium 153, 2026-12-02, local stand-in pages): the hash form ran the bootstrap, a module with a static and a dynamic import and the service worker registration, and admitted a second-origin script added by trusted code; a parser-inserted `script src` was blocked, so the tag Vite emits today cannot stay. The same policy delivered by `meta` behaved identically. Under the bridge header the ad-free document ran with third-party scripts blocked, and a document without a policy ran as today. A document with a policy fails under today's header, so the header changes first. WebKit, Firefox and the real ad script are unverified until CS-5 and the production check.

## Consent and privacy

| ID | Case | Result |
| --- | --- | --- |
| CP-1 | Visitor from the EEA, the UK or Switzerland, ads build | Google's Privacy & messaging consent message (a Google-certified CMP) appears when the ad script loads. It is configured in the AdSense console and served by the ad script; the WebApp ships no consent UI of its own. No ad request leaves the browser before the visitor answers. |
| CP-2 | Visitor from a US state with an applicable law | Google's US states message, configured the same way |
| CP-3 | Settings, ads build | The row "Ad privacy choices" (in the UI language) is always present. Pressing it on the clean Settings address (`/settings` or `/settings/`) in a clean document loads the ad script if this document has not loaded it, and then: opens Google's European regulations message when the TCF API reports that GDPR applies; says that no European choice applies when Google reports otherwise and points to Google's own US states link when shown; says that the choices could not be loaded, with a retry, when the script fails to load or does not answer within 10 seconds. In a document that is not clean (Settings opened with anything extra in its address), the press first loads `/settings` as a new document and adds no script; the reader presses again there. If the script is still loading at the deadline, Retry reloads clean Settings and the reader presses again. The press creates no slot and no ad request. |
| CP-4 | Help "Location and privacy" and Settings privacy text, seven languages | State that pages that can show ads, and the "Ad privacy choices" row, load Google's ad script, also when no ad appears; that Google and its partners use cookies to show and measure ads; and how to opt out (Google Ads Settings). They link to the privacy policy in the UI language when that page is published (Korean, English, Japanese today), otherwise to the English page. |
| CP-5 | Privacy policy pages on `todayweather.ai/mobile/` (`client/fastlane/privacy/`: Korean, English, Japanese) | Gain a WebApp section, which they lack today: the disclosure AdSense requires ([required content](https://support.google.com/adsense/answer/1348695)), and the tool, its operator, the items, the purpose and the opt-out, as the Korean privacy-policy guideline recommends. The German, French, Portuguese and Spanish pages belong to the landing plan (LP-05), not to this issue. |
| CP-6 | Ad-free build | No consent message, no ad cookies, no Settings row; the texts of CP-4 describe ads conditionally ("pages that can show ads") |
| CP-7 | Production, after the messages are published (O2), with Google's own message preview or test method and the browser's network log | Before the answer: the European message is shown and no ad request has been sent. After "do not consent": the page works, and every ad request is of Google's limited or non-personalized kind. After consent: an ad can fill. After withdrawing through the Settings row: the next page's requests are again of the limited or non-personalized kind. Check the US states opt-out through Google's own link and verify the resulting request mode. |
| CP-8 | Before the first ads artifact is uploaded | AK has approved the wording, the three policy pages are published, and their public addresses return the WebApp section. In each of the seven UI languages the in-app policy link opens a published page: its own language for Korean, English and Japanese, the English page for the others. |

**Google integration (WA-6).** The `CONSENT_API_READY` callback enables the TCF listener, which checks `gdprApplies`. The app requests `googlefc.showRevocationMessage` through the callback queue for a European choice. AdSense supplies its own US states link. The custom US states dialog requires a link override supported by Ad Manager only. [Privacy & Messaging JavaScript API](https://developers.google.com/funding-choices/fc-api-docs).

The app sets `adsbygoogle.pauseAdRequests = 1` before loading the script and releases it after the TCF signal reports either that GDPR does not apply or that the user's stored or new choice is available. While the EU message waits for an answer, slots hold their request inside the app. When Google supplies a decisive response, the slot checks its visit, current address, visibility and online status again before pushing a request. Google documents the pause switch for time to answer a consent prompt. The TCF integration and actual suppression of network requests are checked separately against the published message in CP-7. [AdSense ad code examples](https://support.google.com/adsense/answer/9042142).

Preview the message in AdSense. Google's `fc=alwaysshow` website preview uses query strings outside the clean-address rules, so verify the actual ad requests on ordinary clean addresses from browsers in the relevant regions after publication. Use the regional opt-out and network evidence for US states rather than the European Settings action. Google documents `npa=1` in publisher-tag requests. Confirm AdSense limited-ad serving for the release with the provider evidence available for that request and record any unclassified requests as unverified. [AdSense message testing](https://support.google.com/adsense/answer/10924669), [publisher tag settings](https://support.google.com/admanager/answer/7678538), [AdSense limited ads](https://support.google.com/adsense/answer/14210870).


Who holds the request until the answer is confirmed against Google's Privacy & messaging reference at the start of WA-6, together with the marks that identify a limited or non-personalized request in the network log. If Google's script holds requests itself, CP-1 is Google's behaviour and CP-7 is its check. If it does not, the loader holds them with `adsbygoogle.pauseAdRequests` ([ad request pausing](https://support.google.com/adsense/answer/7670312)) until Google reports the answer, and the stub tests of WA-6 cover the hold as well.

The WebApp is not directed at children under 14. It adds no analytics; AdSense's own reports are the measurement.

## Seller declaration

`https://todayweather.ai/ads.txt` holds one line, `google.com, pub-<16 digits>, DIRECT, f08c47fec0942fa0`. The publisher ID is the one the AdSense console shows; here it takes the `pub-` form, not the `ca-pub-` form of the client build. The line has the shape `client/scripts/make-app-ads.mjs` prints for `/app-ads.txt` ([#2871](issue-2871.md)), and AdSense's own snippet for the site is identical to the published `/app-ads.txt` line ([ads.txt](https://support.google.com/adsense/answer/9785052)). The root file covers `app.todayweather.ai`; no subdomain file is needed. It is a root object of the `todayweather.ai` bucket, like `/app-ads.txt`, and joins the protected paths of the [landing spec](landing.md): the landing build and uploader never emit, rewrite or delete it, and the planned landing edge function passes it through. `/app-ads.txt` is unchanged.

The file was published on 2026-12-02 for the ownership check of the AdSense application (plan O1).

## Turning ads off

AdSense has no remote switch for manual ad units. Ads are turned off by releasing an ad-free build: a reviewed change sets the release switch to `false` (BC-6) and its `master` push produces the candidate, or an earlier ad-free artifact with a document policy is uploaded. Online navigations get the new HTML at once, because the service worker asks the network first; a page that is already open keeps its running code and its ads until it is reloaded, and an offline start uses the cached shell. The runbook records this limit; no remote configuration SDK is added for it.

## Design

One module, `web/src/ads/`, owns everything in this spec except the address change and the CSP build step. Pages import only `AdSlot`; the route shell reports visits.

| Part | Owns | Used by |
| --- | --- | --- |
| `config.ts` | `readAdSettings(env)`: validation of BC-1 to BC-4, shared by `vite.config.ts` (build failure, `release.json`) and the client. The build never reads the release switch; the workflow reads it (BC-6) and the upload tool refuses the fixture ID (BC-5). | Build, module |
| `eligibility.ts` | `adPlacement(address, pageState)`: a pure function over the decoded path, query and fragment for the allowed-address table and EL-1 to EL-9. `pageState` says which content is rendered, whether a search is active and whether the browser is online. | `AdSlot`, `loader.ts` |
| `visit.ts` | The current visit and its state (`idle`, `requested`, `closed`): one request per visit, RQ-5, RQ-9 to RQ-11. Fed by one hook in the route shell on every route change. | `AdSlot`, route shell |
| `loader.ts` | The single script load, refused outside a clean document and the addresses that may add the script (RQ-1, RQ-7), and the privacy-choice action with its three outcomes (CP-3) | `AdSlot`, Settings |
| `AdSlot.tsx` | `<AdSlot placement="weather" \| "air" \| "places" ready={…} />`: the container, the `ins`, the viewport observer, the address re-check and the push, the fill state (RQ-2, RQ-3, RQ-6, LY-1 to LY-5) | `Weather.tsx`, `App.tsx` (saved places) |

`web/src/state.ts` owns the salt, its one-time creation under the lock and the confirmed preferences write (AD-1, AD-5, AD-11, AD-12, AD-14), and `web/src/address-key.ts` the key derivation (AD-1, AD-6); the route helpers and `resolvePlace` own AD-2 to AD-4 and AD-8; `cleanAddress` and one navigation helper own the clean-document rule (AD-9, AD-13), and every link and programmatic navigation goes through the helper; `web/src/deeplink.ts` owns AD-7. `web/vite.config.ts` owns the bootstrap and the document policy (CS-1, CS-2); `infra/web/static/stack.json` holds the header policy of the template, which the local preview reads. The upload preflight reads the live CloudFront policy and the live smoke reads the live response, so CS-6 and CS-9 are written against live state.

Alternatives not taken:

| Alternative | Why not |
| --- | --- |
| Google Ad Manager native styles | Full HTML and CSS control, but needs an Ad Manager account on top of AdSense and usually a Google representative; no gain for one small site |
| Kakao AdFit, Dable, Naver | AdFit's web product is banners, not native; Dable needs an article site; none offers a content-styled web format |
| AdSense Auto ads, anchor or vignette ads | Google chooses positions and may cover content; conflicts with the layout rules |
| Host allowlist CSP | Not supported by Google; breaks without notice when Google changes domains |
| Per-response nonce at the edge | Needs Lambda@Edge rewriting every HTML response; the hash form needs no compute |
| Policy hash in the response header for good | Every bootstrap change would need a header change in step with the upload; the bridge state does this once, for the transition |
| Reducing the header before the first new artifact | Today's artifact, and a rollback to it, would run without a script policy |
| Keys stored inside the preferences record | A build from before this change rewrites the preferences with the fields it knows and would drop them |
| Random keys in a separate record beside the preferences (built in WA-3 and replaced during its review) | Two records must stay consistent across tabs, failed writes and restarts; that took locked commits, a pending marker and recovery, and each review round found another gap. Keys derived from one salt need no second record |
| Session keys for unsaved coordinate places and `/loc` previews | Would change the deep-link contract for pages that carry no ad; the document boundary (AD-9) keeps them apart from the ad script instead |
| Reloading only when the ad script is already in the document | On Back or Forward the browser changes the address before any script runs, so a loaded ad script could read coordinates for a moment; the boundary in both directions leaves no such moment |
| Recognizing coordinates in an address by pattern (a `p_` segment, `lat` and `lon`) | Any pattern list misses a form (another parameter name, another route, an encoding); the list of clean addresses the app itself produces cannot |
| Rewriting a not-clean address into its canonical form at entry | The history entry would be cleaned, but the rule would again depend on recognizing what to remove; marking the whole document instead needs no such judgment |
| Implicit ads builds once the variables exist | An unrelated web change merged later would become an ads candidate unnoticed; the tracked switch makes it a reviewed decision (BC-6) |
| Ads only on catalog places, keeping `p_` addresses | Current-location and address-search places would never show an ad |
| Ad page in a same-origin frame with a clean address | The request would name a page without content, which Google's policies treat as an inaccurate URL and an ad on a screen without content |
| Keeping a removed ad element and re-attaching it | Moving the ad's frame reloads it, which is a refresh without navigation |
| Firebase Remote Config on the web as an off switch | Adds an SDK and its storage to every visit for a switch a release already provides |

## Verification

- **Stub ad script.** Browser tests route the ad script URL to a test double. It records the page address when it is loaded and at each `push`, with the `ins` attributes, and sets `data-ad-status` to `filled` (with a fixed-height child) or `unfilled`, answers after a delay, or fails to load, as the test chooses. It also adds the second-origin script, frame, style, image and connection of CS-4, and can report a privacy choice that can be reopened, none, or no answer (CP-3). The stub lives in the test tree; the shipped client has no test mode.
- **Unit tests.** `config.ts` (BC-1 to BC-4); the upload tool's refusal of the fixture ID (BC-5); the script the workflow uses to choose the candidate's inputs from the release switch and to compare `release.json` with it (BC-6); `cleanAddress`, table-driven (every clean form; and as not clean: `/loc`, `p_…` segments, `/settings/p_0_0`, `/settings?center=37.55%2C126.98`, an unknown parameter on each route, a listed parameter with coordinates as its value, percent-encoded and doubly encoded forms, a fragment); `eligibility.ts` (allowed slot addresses, EL); `visit.ts` (RQ-5, RQ-9 to RQ-11); derived keys and the salt (AD-1 against the platform's HMAC-SHA-256, AD-5, AD-6, AD-8, AD-11's confirmed clearing, AD-12's one salt for two tabs and no new salt after a failed read, AD-14's write that throws, CODEX-3285-23's second current entry, the catalog-ID normalisation of AD-3, and the AD-1 test vector computed outside the code base; AD-10 with the preferences rewritten the way the previous build rewrites them); a source check that only the navigation helper uses the router's navigation functions (AD-9); the bootstrap hash (CS-1); the compatibility pairs and the rollout and rollback sequences (CS-6, CS-8, CS-9).
- **Browser tests** (`web/e2e/`), by the task that adds them:
  - WA-2, ad-free build: CS-3 in Chromium, WebKit and Firefox; the frozen pre-change shell behind the bridge header.
  - WA-3, ad-free build: AD-2 to AD-4, AD-8; each crossing of AD-9 is a document load and each same-kind move is not, including Back and Forward, and entries such as `/settings?center=…` followed by a move to a weather page; the hand-edited fragment (AD-13); two tabs for AD-12 (simultaneous first start, a tab starting while the other creates the salt, a place deleted in one tab while the other shows its address); no `s_<key>` address without Web Locks or with a salt that cannot be read or written; saving a preview with the preferences write failing, then a later successful save and re-entry (AD-14); the backup file without key or salt, and clearing that cannot remove everything (AD-11); the changed address assertions of the deep-link tests.
  - WA-4, fixture ads build, weather slot: EL-1, EL-4 to EL-9; one request per visit; no request after each event of RQ-4 that the weather page has; an error or empty state during a refetch (RQ-9); offline then online before the first request (RQ-10); Back and Forward among the views of one place (no request) and to another page (new request); leaving while the delayed stub is loading (RQ-11); a saved coordinate place at its `s_<key>` address shows the slot, and no stub load or push is recorded in a document that is not clean (RQ-8); with the stub running, a fragment typed into the address makes the app load a new document and the stub records no push between the change and the load, both when a slot is already filled and when the stub is loaded but the first push of the visit is still pending (AD-13); CS-4 in the three browsers; LY-1 to LY-6.
  - WA-5: EL-2, EL-3, EL-7; pollutant and station changes (RQ-4); search and clear on `/locations` (RQ-9); the theme units (RQ-6); LY-7.
  - WA-6: CP-3 with a choice, with none, with a failed load, from Settings as the first page at `/settings` and at `/settings/`, and in a document that is not clean (`/settings?x=1`, `/settings/p_0_0`: a document load of `/settings`, no stub load); CP-4's links in the seven languages; CP-6.
- **Layout check** (`scripts/web-layout-check.mjs`): gains the fixture ads build, the stub, a saved-places fixture and a scroll to each slot. It first asserts that the slot is filled, then measures that content above the slot did not move, that an unfilled slot has no height or margin, and that the text-size and theme settings leave the ad's own box unchanged (LY-8). A browser that cannot start fails the run when the check is run for a release.
- **CI.** Pull-request and `master` runs of the Web app workflow execute the unit tests, the builds of the table under [build configuration](#build-configuration) and the browser tests in Chromium, and the policy cases (CS-3, CS-4) also in WebKit and Firefox. Only a `master` push produces a deployment candidate, so the candidate's commit has passed these checks, and an ads candidate has passed the candidate checks on its own bundle. The layout check runs before the pull requests that change layout and before the ads release, as the [test guide](../docs/webapp/testing.md) prescribes.
- **Live smoke.** Blocks the ad hosts, so scheduled runs make no ad request; checks CS-9.
- **Production check (C7).** View only, never a click: each placement filled in light and dark themes; no CSP violation in the console; for every address the app, a link or a redirect produces (the scope of plan D10; a fragment typed into the address bar is not part of this check), the browser's network log shows ad requests only from allowed addresses, and no request to the ad network while an address that is not clean is open (a `/loc` preview, an unsaved `p_…` address, `/settings?x=1`), also after arriving there from an ad page and going Back to it; CP-7; impressions per unit in the AdSense report.
- **Captures.** Manual and store captures use an ad-free build. Captures that document ads use the stub with a labelled sample creative.

## Assumptions and open points

- The in-feed code the console generates carries `data-ad-format="fluid"`, a slot ID and a layout key. The layout key appears in no official page fetched on 2026-12-02; if the generated code differs, the unit shape of `VITE_ADSENSE_UNITS` follows the generated code.
- The published Privacy & messaging configuration and consent-dependent request modes are qualified in CP-7 after site approval.
- Scope of the address guarantee (planner's decision under AK's delegation of 2026-12-02; AK may change it): it covers every address the app, a link or a redirect produces. It does not cover text the reader types into the address bar of an open ad page (AD-13), which no page can prevent and which is not location data the WebApp collected.
- The Web Locks API is available in the browsers the WebApp supports; a browser without it keeps `p_…` addresses and shows no ad on coordinate places (AD-12).
- Whether Google's review accepts a client-rendered weather tool is unknown until it answers; whether its crawler runs JavaScript is undocumented.
- Google publishes nothing on ads in an installed PWA window; it is treated as a browser page. AdSense inside an app's WebView has its own rules ([AdSense program policies](https://support.google.com/adsense/answer/48182)); this change embeds the WebApp in no app.
- The existing `Referrer-Policy: no-referrer` stays. If fill is unusually low in the production check, it is the first setting to revisit.
