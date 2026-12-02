# WebApp native ads: AdSense in-feed slots (#3277)

Behaviour and design contract for native ads in the WebApp (`web/`, PWA and desktop modes). Requirements: [#3277](https://github.com/WizardFactory/TodayWeather/issues/3277). Intent: [intent](../intent/issue-3277.md). Delivery: [plan](../plans/issue-3277.md). Flow: [ad delivery diagram](../docs/architecture/diagrams/web-ad-delivery.html) ([source](../docs/architecture/diagrams/web-ad-delivery.sequence.json)). Written against `master` at `b27b44dd4` on 2026-12-02. Nothing here is implemented yet.

Every numbered case below is implemented by a unit or browser test that names the case ID. Browser tests use a stub ad script supplied by the test ([verification](#verification)); no test contacts the ad network.

## What changes and what stays

| Today | With this change |
| --- | --- |
| No ads, no ad script, no cookies, no analytics | In-feed ads on three pages in builds that carry ad values. Google's ad script sets cookies and uses browser storage. Still no analytics SDK. |
| [Web ad contract](../docs/architecture/web-client.md#advertising-not-yet-integrated) of #3122, not yet used | Implemented as written: one owning module, build-time values only, no runtime off switch. Its last rule changes: AdSense documents no test configuration, so captures that document ads use the capture tooling's stub ad ([verification](#verification)). |
| CSP in one response header, `script-src 'self'` | The document's policy moves into the built `index.html`; the header keeps the directives a document cannot set ([CSP](#content-security-policy)). |
| Coordinate places open at `/weather/p_<lat>_<lon>/…` | They open at a coordinate-free address ([addresses](#coordinate-free-addresses)). |
| `/membership` says the web version is free | Unchanged. No ad-removal purchase is added (specification S13: ads shown, no purchase). |

Unchanged: routes other than the coordinate place address, weather and air data, snapshots, the service worker update flow, the native apps, the Cordova clients and the backend.

## Format and network

The format is the Google AdSense **in-feed** ad: Google renders the creative and its ad badge inside the publisher's `ins` element, at the container's width and an automatic height, in a style (fonts, colours, padding, image ratio) set per ad unit in the AdSense console ([in-feed ads](https://support.google.com/adsense/answer/9189958)). AdMob does not serve websites; the web needs AdSense for Content, applied for with the Google account that owns AdMob, and the site is the root domain `todayweather.ai` ([AdMob and AdSense accounts](https://support.google.com/admob/answer/6023158), [sites](https://support.google.com/adsense/answer/12170421)). Auto ads stay off for the site: Google places no anchor, vignette or automatic ad.

Each placement has two ad units, one styled for the light theme and one for the dark theme, because the style belongs to the unit.

## Build configuration

| Value | Shape | Meaning |
| --- | --- | --- |
| `VITE_ADSENSE_CLIENT` | `ca-pub-` and 16 digits | Publisher ID |
| `VITE_ADSENSE_UNITS` | JSON object. Keys: `weather`, `air`, `places`. Each value: `{"light": U, "dark": U}` with `U = {"slot": "<digits>", "layoutKey": "<text>"}` | The ad units. `slot` and `layoutKey` are copied from the code the console generates for the unit. A placement missing from the object has no slot. |

| ID | Input | Result |
| --- | --- | --- |
| BC-1 | Both values absent or empty | Ad-free build: no ad script, no consent request, no slot element, the ad-free document policy |
| BC-2 | Both values valid | Ads build: `release.json` has `"ads": true` (otherwise `false`) |
| BC-3 | Only one value, a malformed publisher ID, invalid JSON, an unknown placement key, a placement without both themes, an empty `slot` | The build fails with a message naming the value |
| BC-4 | Valid values with `VITE_WEB_MODE=demo` | The build fails: demo builds never carry ads |

The values are public identifiers but stay out of Git like the apps' ad unit IDs ([private inputs](../docs/operations/private-inputs.md)). The release build receives them as GitHub Actions repository variables; pull-request builds have none and are ad-free. No URL parameter, `localStorage` or IndexedDB value, or other runtime setting changes BC-1 or BC-2.

## Placements and eligibility

A slot exists only while its page shows its own weather content.

| ID | Page and state | Slot |
| --- | --- | --- |
| EL-1 | `/weather/<place>/hourly`, `/daily`, `/overview` with weather rendered, from the network or a stored snapshot | `weather`: directly after the air summary panel (before the precipitation panel, or the details panel when there is no precipitation panel). One slot for the three views. |
| EL-2 | `/air/<place>` with the air detail rendered | `air`: after the hourly pollutant panel |
| EL-3 | `/locations` with at least one saved place and an empty search field | `places`: below the last saved place. Of the three placements this page is the closest to a navigation screen, which Google's policies exclude; it is the first to drop if the site review or a policy notice objects. |
| EL-4 | An address that contains coordinates: a `p_<lat>_<lon>` segment, or `lat`/`lon` query values | None |
| EL-5 | Shared-link previews `/place/<id>` and `/loc` | None |
| EL-6 | `/`, `/start` (also the saved-places list embedded there), `/nation/*`, `/warnings`, `/settings/*`, `/notifications/*`, `/help`, `/membership`, unknown routes | None |
| EL-7 | Loading, error, empty ("select a place", no air data) states of EL-1 to EL-3; `/locations` while the search field has text | None |
| EL-8 | The browser reports offline when the page opens | None. A slot filled earlier stays when the connection drops. |
| EL-9 | Ad-free and demo builds | None on any page |

Nationwide views, warnings and previews carry no ad in this change: warnings are emergency information, and previews keep the "open in the app" banner as their only prompt.

## Coordinate-free addresses

The ad request sends the page address to Google ([PII in URLs](https://support.google.com/adsense/answer/6156630)). Current-location and address-search places have the ID `p_<lat>_<lon>` (three decimals, about 100 m), which is in the address today. Google requires opt-in consent before a publisher discloses information that can infer a user's precise location ([Publisher Policies](https://support.google.com/adsense/answer/10502938)). The WebApp keeps coordinates out of every address that can carry an ad instead.

| ID | Case | Result |
| --- | --- | --- |
| AD-1 | A coordinate place is saved (current-location entry or address-search favorite) | It has a stable local key: random, at least 8 characters of `a-z0-9`, stored with the place, unrelated to the coordinates. Its address segment is `s_<key>`. |
| AD-2 | The app navigates to a saved coordinate place (list, start route, current-location fix, view tabs, air link, notifications link) | The address uses `s_<key>` |
| AD-3 | A saved coordinate place is opened by its old address `/weather/p_…/…` or `/air/p_…` (bookmark, history) | The address is replaced by the `s_<key>` address before any ad request; the page shows the same place |
| AD-4 | A `p_…` address of a place that is not saved, or `/loc?lat=…&lon=…` | Today's behaviour, and EL-4: no ad |
| AD-5 | Preferences saved before this change | Each coordinate place receives a key when the state is restored; favorites, their order, the current-location entry and snapshots are kept. Place IDs do not change. |
| AD-6 | A new current-location fix replaces the current-location entry | The entry keeps its key, so the address does not change with the position |
| AD-7 | "Open in the app" links and shared links built from a page showing a coordinate place | They carry the place's coordinates or public ID from the stored place, as today; the key never leaves the browser except in the page address |
| AD-8 | Backup export and import | Keys are exported with their places; an imported place without a key receives one |

Catalog places keep their addresses (`/weather/seoul/hourly`).

## Requests

| ID | Case | Result |
| --- | --- | --- |
| RQ-1 | First eligible slot of the document | The ad script (`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=<publisher>`, `async`) is added once, after the page's weather content has rendered. It is never added on an ineligible page. |
| RQ-2 | The slot is more than one viewport height away from the visible area | No request yet |
| RQ-3 | The slot comes within one viewport height of the visible area | One request (`adsbygoogle.push`) for its `ins`, exactly once, also when React runs the effect twice (`StrictMode`) |
| RQ-4 | Timer, weather refetch, window focus or visibility change, reconnect, theme, language or text-size change, window resize or rotation, menu open or close, a switch between hourly, daily and overview, a pollutant or station change on the air page, scrolling the slot out of view and back | No new request; the slot and its ad stay |
| RQ-5 | The user navigates to another page or another place, including Back and Forward | The old slot is removed with its page; the new page's slot follows RQ-2 and RQ-3 |
| RQ-6 | The theme when the slot is created | Selects the light or dark unit. A later theme change keeps the unit (RQ-4). |
| RQ-7 | The ad script fails to load (blocked, offline, error) | No slot content, no message, no retry on a timer. The next page visit may try again. |
| RQ-8 | The request address | Every request is made from an address without coordinates (EL-4, AD-3) |

Google forbids refreshing ads without a user request ([ad placement policies](https://support.google.com/adsense/answer/1346295)); RQ-4 and RQ-5 are the WebApp's reading of it for a single-page app, for which Google publishes no guidance.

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

The policy for the document is delivered by a `<meta http-equiv="Content-Security-Policy">` element that the build writes as the first element after the character set. The policy and the bootstrap hash then travel with the HTML: a release, a rollback and a cached shell each carry a policy that matches their own scripts.

| Where | Policy |
| --- | --- |
| Response header (CloudFront, every response) | `worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` and the existing `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS and `nosniff` headers |
| Document, ad-free build | `default-src 'self'; script-src 'sha256-<bootstrap>' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' <API origin of the build>` |
| Document, ads build | `default-src 'self'; script-src 'sha256-<bootstrap>' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https:; frame-src https:` |

The ads build follows Google's example for `script-src` (`'unsafe-inline'`, `https:` and, in the ad-free policy, `'self'` are fallbacks that browsers with `'strict-dynamic'` ignore) and leaves images, frames, connections and inline styles open to HTTPS, as the example does. The ad-free build keeps today's limits; only the way scripts are admitted changes.

| ID | Case | Result |
| --- | --- | --- |
| CS-1 | Built `index.html` | Its first element after `<meta charset>` is the policy; it has exactly one inline script, the bootstrap, and no other `script` element. The policy's hash equals the SHA-256 of the bootstrap text. |
| CS-2 | Bootstrap | Applies the saved appearance before first paint (what `/theme.js` does today), then adds the entry module named in the document. It contains no ad code. |
| CS-3 | Ad-free build under its policy | The browser suite passes with no CSP violation; a script, frame, image or connection to another origin is blocked |
| CS-4 | Ads build under its policy, with the stub ad script | The stub loads, adds a second script from another origin, a frame, an inline style, an image and a connection, with no CSP violation |
| CS-5 | Chromium, WebKit and Firefox | CS-3 and CS-4 hold in each, including a lazily loaded language chunk and the service worker registration |
| CS-6 | Upload preflight | Refuses an artifact whose `index.html` carries a document policy while the live response header still has `script-src` or `default-src` (the header would block the bootstrap) |
| CS-7 | Live smoke | Reads the document policy from the HTML and the header policy from the response; fails when the ad-free policy's `connect-src` lacks the API origin, or when the header lacks `frame-ancestors 'none'` |
| CS-8 | A shell cached by the service worker | Carries its own policy; an ad-free shell cached earlier stays ad-free until the user accepts the update |

Evidence (Chromium 153, 2026-12-02, local stand-in pages): the hash form ran the bootstrap, a module with a static and a dynamic import and the service worker registration, and admitted a second-origin script added by trusted code; a parser-inserted `script src` was blocked, so the tag Vite emits today cannot stay. The same policy delivered by `meta` with the reduced header behaved identically. Today's artifact runs under the reduced header, and the new artifact fails under today's header: the header changes first. WebKit, Firefox and the real ad script are unverified until CS-5 and the production check.

Rollout order: (1) apply the reduced header; (2) upload the first artifact that carries a document policy. A rollback to an artifact from before this change needs no header change; it runs with the reduced header, without a script policy, until the next release.

## Consent and privacy

| ID | Case | Result |
| --- | --- | --- |
| CP-1 | Visitor from the EEA, the UK or Switzerland, ads build | Google's Privacy & messaging consent message (a Google-certified CMP) appears when the ad script loads, before a personalized request. It is configured in the AdSense console and served by the ad script; the WebApp ships no consent UI of its own. |
| CP-2 | Visitor from a US state with an applicable law | Google's US states message, configured the same way |
| CP-3 | Google's script reports that a privacy choice can be reopened | Settings shows the row "Ad privacy choices" (in the UI language); it opens Google's message. Otherwise the row is absent. The row never loads the ad script by itself on an ad-free build. |
| CP-4 | Help "Location and privacy" and Settings privacy text, seven languages | State that pages with ads load Google's ad script, that Google and its partners use cookies to show and measure ads, and how to opt out (Google Ads Settings); link to the privacy policy |
| CP-5 | Privacy policy pages on `todayweather.ai/mobile/` (`client/fastlane/privacy/`, every published language) | Has a WebApp section with the disclosure AdSense requires ([required content](https://support.google.com/adsense/answer/1348695)) and names the tool, its operator, the items, the purpose and the opt-out, as the Korean privacy-policy guideline recommends |
| CP-6 | Ad-free build | No consent message, no ad cookies; the texts of CP-4 describe ads conditionally ("pages that show ads") |

The WebApp is not directed at children under 14. It adds no analytics; AdSense's own reports are the measurement.

## Seller declaration

`https://todayweather.ai/ads.txt` holds one line, `google.com, <publisher ID>, DIRECT, f08c47fec0942fa0`, with the publisher ID read from the AdSense console ([ads.txt](https://support.google.com/adsense/answer/9785052)); the line has the shape `client/scripts/make-app-ads.mjs` prints for `/app-ads.txt` ([#2871](issue-2871.md)). The root file covers `app.todayweather.ai`; no subdomain file is needed. It is published as a root object of the `todayweather.ai` bucket, like `/app-ads.txt`, and joins the protected paths of the [landing spec](landing.md): the landing build and uploader never emit, rewrite or delete it, and the planned landing edge function passes it through. `/app-ads.txt` is unchanged.

## Turning ads off

AdSense has no remote switch for manual ad units. Ads are turned off by releasing an ad-free build (BC-1) or by rolling back to one. Sessions on a cached ads shell keep ads until they accept the update. The runbook records this limit; no remote configuration SDK is added for it.

## Design

One module, `web/src/ads/`, owns everything in this spec except the address change and the CSP build step. Pages import only `AdSlot`.

| Part | Owns | Used by |
| --- | --- | --- |
| `config.ts` | `readAdSettings(env)`: validation of BC-1 to BC-4, shared by `vite.config.ts` (build failure, `release.json`) and the client | Build, module |
| `eligibility.ts` | `adPlacement(address, pageState)`: a pure function for EL-1 to EL-9 and RQ-8. `pageState` says which content is rendered and whether the browser is online. | `AdSlot` |
| `loader.ts` | The single script load (RQ-1, RQ-7) and the privacy-choice state (CP-3) | `AdSlot`, Settings |
| `AdSlot.tsx` | `<AdSlot placement="weather" \| "air" \| "places" pageKey={…} ready={…} />`: the container, the `ins`, the viewport observer, the single push, the fill state (RQ-2 to RQ-6, LY-1 to LY-5). `pageKey` is the placement plus the place ID, so React creates a new slot only on RQ-5. | `Weather.tsx`, `App.tsx` (saved places) |

`web/src/state.ts` owns the place key and its migration (AD-1, AD-5, AD-8); the route helpers and `resolvePlace` own AD-2 to AD-4; `web/src/deeplink.ts` owns AD-7. `web/vite.config.ts` owns the bootstrap and the document policy (CS-1, CS-2); `infra/web/static/stack.json` stays the single source of the header policy.

Alternatives not taken:

| Alternative | Why not |
| --- | --- |
| Google Ad Manager native styles | Full HTML and CSS control, but needs an Ad Manager account on top of AdSense and usually a Google representative; no gain for one small site |
| Kakao AdFit, Dable, Naver | AdFit's web product is banners, not native; Dable needs an article site; none offers a content-styled web format |
| AdSense Auto ads, anchor or vignette ads | Google chooses positions and may cover content; conflicts with the layout rules |
| Host allowlist CSP | Not supported by Google; breaks without notice when Google changes domains |
| Per-response nonce at the edge | Needs Lambda@Edge rewriting every HTML response; the hash form needs no compute |
| Policy hash in the response header | Every bootstrap change would need a header change in step with the upload, and a rollback could meet a header that blocks it |
| Ads only on catalog places, keeping `p_` addresses | Current-location and address-search places would never show an ad |
| Ad page in a same-origin frame with a clean address | The request would name a page without content, which Google's policies treat as an inaccurate URL and an ad on a screen without content |
| Firebase Remote Config on the web as an off switch | Adds an SDK and its storage to every visit for a switch a release already provides |

## Verification

- **Stub ad script.** Browser tests route the ad script URL to a test double that records each `push`, the page address at that moment and the `ins` attributes, and sets `data-ad-status` to `filled` (with a fixed-height child) or `unfilled`, or fails to load, as the test chooses. It also adds the second-origin script, frame, style, image and connection of CS-4, and can report a reopenable privacy choice (CP-3). The stub lives in the test tree; the shipped client has no test mode.
- **Unit tests.** `config.ts` (BC), `eligibility.ts` (EL, RQ-8), place keys and migration (AD-1, AD-5, AD-6, AD-8), the bootstrap hash (CS-1).
- **Browser tests** (`web/e2e/`, ad-free build and ads build): EL, RQ, LY, AD-2 to AD-4, CS-3 to CS-5, CP-3. The layout check runs with the ads build and a filled stub.
- **Live smoke.** Blocks the ad hosts, so scheduled runs make no ad request; checks CS-7 and that `release.json` states `ads`.
- **Production check (C7).** View only, never a click: each placement filled in light and dark themes, no CSP violation in the console, impressions per unit in the AdSense report.
- **Captures.** Manual and store captures use an ad-free build. Captures that document ads use the stub with a labelled sample creative.

## Assumptions and open points

- The in-feed code the console generates carries `data-ad-format="fluid"`, a slot ID and a layout key. The layout key appears in no official page fetched on 2026-12-02; if the generated code differs, the unit shape of `VITE_ADSENSE_UNITS` follows the generated code.
- Google's script exposes whether a privacy choice can be reopened (CP-3); the exact API is confirmed against Google's Privacy & messaging JavaScript reference when CP-3 is built.
- Whether Google's review accepts a client-rendered weather tool is unknown until it answers; whether its crawler runs JavaScript is undocumented.
- Google publishes nothing on ads in an installed PWA window; it is treated as a browser page. AdSense inside an app's WebView has its own rules ([AdSense program policies](https://support.google.com/adsense/answer/48182)); this change embeds the WebApp in no app.
- The existing `Referrer-Policy: no-referrer` stays. If fill is unusually low in the production check, it is the first setting to revisit.
