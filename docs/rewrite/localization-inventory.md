# Localization inventory

Source baseline: `bd6640f2` (re-baselined 2026-09-25 from `ff7acf3996ccb66c912d2ed4710cf300197d6966`; client, iOS and watch source identical to `ff7acf39`). Neither `server/locales` nor `client/www/locales` changed upstream, so the §5 file counts carry over; the server reference counts in §5 and the fallback search in §2 were rerun at `bd6640f2` with the same results. The static web client added upstream is listed in §1. This file lists the languages each surface supports, where the resources live, how a locale is chosen, and whether the resource key sets match. Statements are **observed source** unless labelled otherwise. **Synthetic execution** means a Node VM run of a function copied verbatim from the checkout. The harnesses are not checked in; [§7](#7-reproduce-the-counts) describes how to rebuild them. **Historical deployment** refers to the dated 2026-09-20 gateway excerpts in the architecture documents. **Library expectation** is the documented behavior of a library whose code is not in this checkout; it is unverified. **Proposal** marks rewrite guidance. No server, app, simulator, provider, database or AWS call was made.

The per-request header chain is already documented in [client data contracts — language negotiation](client-data-contracts.md#language-negotiation). It covers weather and geocode through the gateway, national and warning requests direct to the service host, the push list and UI strings. The gateway facts are in [AWS/code correlation](../architecture/aws-code-correlation.md#mobile-request-exact-public-to-backend-mapping) and the [deployed Lambda excerpts](../architecture/deployed-lambda-excerpts.md). This file does not repeat them.

**How to use during a rewrite.**

- Treat §1 as the locale list to preserve or to change on purpose. Record any change in [decisions and open questions](decisions-and-open-questions.md).
- Use §2–§4 to reproduce the current selection rules, or to replace them deliberately. Proposal: every client should send an explicit, canonical language on each request whose response contains server prose. The server should then resolve that language in one documented place.
- Resolve the §5 findings before migrating strings. That section compares files only. It does not show which strings a screen actually displays.

## TodayWeather rollout scope for #2613

As of 2026-11-20, TodayAir has ceased operation. The mobile rollout covers TodayWeather, including its Air tab and the air-quality line on its hourly and daily tabs. The TodayAir and legacy widget entries below document historical behavior. TodayWeather 1.1.x shipped without widgets, and both native app projects track widgets as follow-up work. The TodayWeather Cordova build and upload work in #2605 is complete. [Release scope](../operations/store-policy-evidence.md) · [Build record](https://github.com/WizardFactory/TodayWeather/issues/2605) · [Forecast header scope](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-7026780963)

The [canonical mobile catalogs](../../client/www/locales) and the [Android](../../android/tools/import_client_assets.py) and [iOS](../../ios/tools/import_client_assets.py) importers use `de, en, es, fr, ja, ko, pt`. The catalog import slice supplies resources and keeps the English resource fallback. Native language selection, settings, request headers and native-only strings are platform-owner work. Server-generated wording is tracked in [#2612](https://github.com/WizardFactory/TodayWeather/issues/2612). [Android scope](https://github.com/WizardFactory/TodayWeather/issues/2877) · [iOS scope](https://github.com/WizardFactory/TodayWeather/issues/2948)

Representative acceptance cases for Cordova, Kotlin and Swift follow. These are expected results for the seven-language rollout. The region comes from the device, independently of the city whose weather is displayed. [Country and formatting rules](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-5851793319)

| Device locale | UI and request language | Fresh-install defaults to check |
| --- | --- | --- |
| `fr-CA` | `fr` | Canadian units, including km/h wind and hPa pressure. Dates and decimals follow Canadian French. |
| `zh-TW` | `en` | International units and formats, including m/s wind, a 24-hour clock and a decimal point. |
| `it-CH` | `en` | Swiss units, including km/h wind. The unsupported language selects international date, time and decimal formats. |

On upgrade, preserve previously saved units, including a user's explicit choice that differs from the device-country default. For release planning, the [21 priority countries](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-5851673892), [47 focus metropolitan areas](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-7020036485) and [17 storefront exclusions](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-6993422895) each have a separate decision record.

## 1. Locales per surface

| Surface | Locales | Resource files | Entries per locale | Selection input | Missing or unsupported input | Source |
| --- | --- | --- | --- | --- | --- | --- |
| Server response prose (Express `i18n` via [`server/lib/i18n/translation.js`](../../server/lib/i18n/translation.js) and [`locale.js`](../../server/lib/i18n/locale.js); updated in #3321 / #2612) | `en, es, ja, de, pt, fr, ko` | [`server/locales/<locale>.json`](../../server/locales) (read-only `updateFiles: false`); persisted warning prose in Mongo `translation.cache` ([warningTranslations.js](../../server/lib/translation/warningTranslations.js)) | 362 keys (7 exact catalogs; checked by `i18n-catalog.test.js` and `budgets.json`) | `twcookie` cookie (if matching a supported catalog), else BCP 47 `Accept-Language` with q-values (§2) | Unsupported/absent tags (including `zh-CN`/`zh-TW`) resolve to `en`; `/v000903/kma/special` cache misses or DB errors fall back to Korean | [app.js#L66-L69](../../server/app.js#L66-L69), [app.js#L97](../../server/app.js#L97), [locale.js](../../server/lib/i18n/locale.js), [translation.js](../../server/lib/i18n/translation.js) |
| Server push text (per message; updated in #3321 / #2612) | Same 7 catalogs (`en, es, ja, de, pt, fr, ko`) | Same read-only catalogs; non-`ko` KMA warning push bundles in `warning.push.translations` / S3 ([warningPush.js](../../server/lib/translation/warningPush.js)) | 362 | Stored `pushInfo.lang` + nullable `pushInfo.region` resolved by `locale.fromPush` → `translation.translator(selected)` (§3) | Routes store `en` / `null` when header is absent or unsupported. Workers resolve absent `lang` to `ko` and unrecognized `lang` to `en` | [controllerPush.js#L577](../../server/controllers/controllerPush.js#L577), [#L809](../../server/controllers/controllerPush.js#L809), [alert.push.controller.js#L542-L548](../../server/controllers/alert.push.controller.js#L542-L548) |
| Canonical mobile catalogs (also read by historical angular-translate) | `de, en, es, fr, ja, ko, pt` | [`client/www/locales/<locale>.json`](../../client/www/locales), imported into both native apps | 328 keys | Historical loader: First browser language, then alias matching (§4) | `preferredLanguage('en')`, `fallbackLanguage('en')`. An unmatched tag stays the preferred language (§4) | [app.js#L422-L439](../../client/www/js/app.js#L422-L439) |
| Bundled iOS `www` copies | Same six | [`tw.ios/www/locales`](../../tw.ios/www/locales), [`ta.ios/www/locales`](../../ta.ios/www/locales) | 251 (TW) and 294 (TA) keys | Same alias table ([tw.ios app.js#L164-L171](../../tw.ios/www/js/app.js#L164-L171)) | — | Older snapshots: each lacks 77 (TW) or 34 (TA) client keys and has one extra, `LOC_THANK_YOU_FOR_USING_TODAYWEATHER`. Whether a release build replaces them is covered by [native consumers](native-consumers-and-plugins.md#2-build-variants-and-cordova-plugins), not here |
| iOS Today widgets (TW and TA) | `Base, en, ko, ja, de, zh-Hans, zh-Hant` `.lproj` | `<tw\|ta>.ios/widget/<lproj>/Localizable.strings`, `MainInterface.strings`, `InfoPlist.strings` | 10, 20 and 1 (`CFBundleDisplayName`) entries | iOS bundle localization chosen from the device languages (platform behavior, not executed) | In TA `zh-Hant` the key `LOC_TODAYAIR` is missing (§5) | [tw LocalizationDefine.h#L19-L31](../../tw.ios/widget/LocalizationDefine.h#L19-L31), [ta LocalizationDefine.h#L19-L31](../../ta.ios/widget/LocalizationDefine.h#L19-L31) |
| iOS app display name | Same seven `.lproj` | [`tw.ios/TodayWeather/<lproj>/InfoPlist.strings`](../../tw.ios/TodayWeather/ko.lproj/InfoPlist.strings), `ta.ios/TodayAir/...` | 1 | Platform | — | `CFBundleDevelopmentRegion` is `English` ([TodayWeather-Info.plist#L5-L6](../../tw.ios/TodayWeather/TodayWeather-Info.plist#L5-L6)) |
| Apple Watch (WatchKit 1 app) | `Base.lproj` only | `applewatch/TodayWeather WatchKit 1 App/Base.lproj/Interface.storyboard` | Not counted | — | No localized variants | Directory listing |
| Android widgets | **Source absent** (external plugins) | — | — | — | — | [Native consumers §1](native-consumers-and-plugins.md#1-consumer-inventory) |
| Static web PWA (`web/`, added upstream in 5722be5e and later) | `ko`, `en`, `es`, `ja`, `de`, `pt`, `fr` (AK, 2026-09-27) | Typed catalogs in [`web/src/i18n/`](../../web/src/i18n/ko.ts); Korean is the key contract. The mobile `client/www/locales` served only as a terminology glossary | 383 keys (identical in every catalog, checked by `web/test/i18n.test.ts`) | Settings `settings.language`, else the first supported browser language (primary subtag); the selected language is sent as `Accept-Language` | Unsupported browser languages, including Chinese, fall back to English ([#2613](https://github.com/WizardFactory/TodayWeather/issues/2613)). Server prose follows the request language only where the backend supports it (server catalogs: ko, en, ja, de, zh-CN, zh-TW; others fall back to English there); backend language support is a separate issue. Upstream English `error.message` and core normalization errors are still shown unchanged (D50) | [Static web client](../architecture/web-client.md#languages); [specification](../webapp/specification.md#supported-languages-and-screen-sizes) |

The widget `Info.plist` files set `CFBundleAllowMixedLocalizations` to true and `CFBundleDevelopmentRegion` to the literal `$(EXECUTABLE_NAME)` ([widget-Info.plist#L5-L8](../../tw.ios/widget/widget-Info.plist#L5-L8), same in `ta.ios`). The effect of that region value is unverified. The widgets set no `Accept-Language` header: the override is commented out ([native consumers §4.1](native-consumers-and-plugins.md#41-request-and-transport)). Server prose in widget responses therefore follows whatever header the platform sends by default, which is not captured.

## 2. Server request locale

Current server1 behavior (updated in #3321 / #2612; replacing the `bd6640f2` six-locale setup):

1. [`server/lib/i18n/translation.js`](../../server/lib/i18n/translation.js) configures `i18n` lazily with `locales: ['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko']`, `directory: server/locales`, `defaultLocale: 'en'`, and `updateFiles: false`. [`app.js#L66-L69`](../../server/app.js#L66-L69) binds `global.__` to the default English translator, and [`app.js#L97`](../../server/app.js#L97) mounts `translation.middleware` after `cookieParser()`.
2. Precedence (verified offline in `server1-localization-smoke.js`): if `req.cookies.twcookie` matches one of the 7 supported catalogs it wins; otherwise [`locale.fromRequest`](../../server/lib/i18n/locale.js#L51-L53) parses `Accept-Language` as BCP 47 tags with q-values, preserves valid region subtags (`es-MX`, `fr-CA`, `de-CH`) in `req.localeInfo`/`res.localeInfo` for number formatting (`locale.formatNumber`), maps any unsupported/absent tag (including `zh-CN`/`zh-TW`) to `en`, and appends `Vary: Accept-Language, Cookie`. No client or widget sets `twcookie`, and the 2026-09-20 weather/geocode gateway behaviors forward no cookies ([AWS/code correlation](../architecture/aws-code-correlation.md#geocoder-and-layered-caching)).
3. Request code passes `res` as the translator (`ts`). For `/v000903/kma/special`, Korean responses skip the translation cache and stay byte-identical; non-Korean responses localize catalog fields via [`kmaWarning.js`](../../server/lib/i18n/kmaWarning.js) and perform a single bounded (300ms) read-only `$in` lookup against `translation.cache` ([warningTranslations.js](../../server/lib/translation/warningTranslations.js)), preserving exact Korean newlines and HTML-escaping cached `comment` lines, while falling back to Korean on miss/timeout/error without outbound LLM calls. `/v000903/kma/special` sets `Vary: Accept-Language` ([route.kma.v000903.js#L81-L88](../../server/routes/v000903/route.kma.v000903.js#L81-L88)).
4. Non-test `global` fallbacks (`translate == undefined ? global : translate`) now resolve against the English read-only `global.__` bound at startup rather than mutating a global locale. Every HTTP caller passes `res`, and push workers pass their per-recipient `translation.translator(selected)`.
5. Server-to-server forwarding copies the incoming header unchanged:
   - the nation fan-out ([route.nation.js#L57](../../server/routes/v000803/route.nation.js#L57), [#L117-L124](../../server/routes/v000803/route.nation.js#L117-L124); [assembly §6](server-response-assembly.md#6-nationwide-screens-regional-air-plus-http-fan-out))
   - `coord2addr` ([controllerTown24h.js#L1832-L1837](../../server/controllers/controllerTown24h.js#L1832-L1837), [#L1875-L1877](../../server/controllers/controllerTown24h.js#L1875-L1877); [assembly location resolution](server-response-assembly.md#location-resolution-ordered)).

   The legacy `/v000803/geo` controller takes `lang` from the query first, then from the header up to the first `-`. It uses that value for the provider `language=` parameter and for `ko`-only branches ([geo.controller.js#L505-L526](../../server/controllers/geo.controller.js#L505-L526), [#L475-L476](../../server/controllers/geo.controller.js#L475-L476)).
6. Historical deployment (2026-09-20): the weather and geocode Lambdas keep only the text before the first `-` of `Accept-Language` and use `en` when the header is absent ([excerpts](../architecture/deployed-lambda-excerpts.md)). With the 7-language server1 catalogs, primary subtags for `en, es, ja, de, pt, fr, ko` match their catalog and `zh` falls back to `en` on both gateway and direct paths (region-specific decimal rules apply when the full tag reaches Express).

## 3. Push worker language

| Step | Behavior (updated in #3321 / #2612) | Source |
| --- | --- | --- |
| Registration | Client `POST /v000902/push-list` sends `Accept-Language` (native/web clients send their selected BCP 47 tag; historical Cordova sends `Util.language`) | [service.push.js#L244](../../client/www/js/service.push.js#L244), [app.js#L130](../../client/www/js/app.js#L130) |
| Normalization | `locale.fromRequest(req)` parses BCP 47 `Accept-Language` against the 7 catalogs (`en, es, ja, de, pt, fr, ko`) with q-values and optional valid region subtag; absent or unsupported headers resolve to `en` with `region: null`. Both `/v000902` and `/v000705` share this resolver | [locale.js#L29-L59](../../server/lib/i18n/locale.js#L29-L59), [route.push.update.list.js#L85](../../server/routes/v000902/route.push.update.list.js#L85), [routePushNotification.js#L36](../../server/routes/v000705/routePushNotification.js#L36) |
| Storage | `locale.setRegistrationLocale(pushInfo, selected)` stores primary `pushInfo.lang` and nullable `pushInfo.region` for every item in the batch | [route.push.update.list.js#L28](../../server/routes/v000902/route.push.update.list.js#L28), [routePushNotification.js#L55](../../server/routes/v000705/routePushNotification.js#L55) |
| Worker default | `locale.fromPush(pushInfo)` resolves records without `lang` to `ko` (`region: null`), and records with unrecognized `lang` (including legacy `zh-CN`/`zh-TW`) to `en` | [locale.js#L42-L49](../../server/lib/i18n/locale.js#L42-L49) |
| Weather fetch | `Accept-Language: locale.fromPush(pushInfo).tag` (preserves region subtag such as `es-MX` or `fr-CA`) to `SERVICE_SERVER` | [controllerPush.js#L652](../../server/controllers/controllerPush.js#L652), [#L853](../../server/controllers/controllerPush.js#L853), [alert.push.controller.js#L36](../../server/controllers/alert.push.controller.js#L36) |
| Text | Each message uses read-only `translation.translator(selected)` bound to `selected.catalog` without re-calling `i18n.configure`. Non-Korean KMA warning pushes in the S3 coordinator wait for persisted translated bundles from `warningPush.js` | [controllerPush.js#L577](../../server/controllers/controllerPush.js#L577), [#L809](../../server/controllers/controllerPush.js#L809), [alert.push.controller.js#L542-L548](../../server/controllers/alert.push.controller.js#L542-L548), [warningPush.js](../../server/lib/translation/warningPush.js) |

Current push registration normalization (`locale.fromRequest` + `locale.setRegistrationLocale`):

| Header | Stored `lang` / `region` | Header | Stored `lang` / `region` |
| --- | --- | --- | --- |
| absent, `""` | `en` / `null` | `es-MX`, `es-419` | `es` / `MX`, `es` / `419` |
| `ko-KR`, `ko-kr,ko;q=0.8` | `ko` / `KR` | `pt-BR`, `fr-CA` | `pt` / `BR`, `fr` / `CA` |
| `en-US,en;q=0.9`, `en-GB` | `en` / `US`, `en` / `GB` | `zh-TW`, `zh-CN`, `zh-Hant-TW`, `zh` | `en` / `null` |
| `ja-JP` / `de-DE` | `ja` / `JP`, `de` / `DE` | `zh-Hant-TW;q=1, fr-Latn-CA;q=0.8` | `fr` / `CA` |

Legacy push workers run in `SERVER_MODE=push`, while opt-in S3 push delivery (`PUSH_STORE=s3`) runs in `bin/push-coordinator` ([provider submission](../architecture/push-notifications.md#provider-submission-and-app-handling)). Both paths share `server/lib/i18n/locale.js` and `translation.translator`, eliminating the previous per-message `i18n.configure` side effect. Message formats are in [server push and purchase](server-push-and-purchase.md#1-inputs-shared-by-both-push-workers).

## 4. Client UI language

`determinePreferredLanguage()` uses the first non-empty `navigator.languages` entry, else `navigator.language` (then older browser properties). It replaces `-` with `_` and negotiates against the registered keys and aliases. An unmatched tag is kept as the preferred language ([vendored angular-translate 2.16.0 #L456-L498](../../tw.ios/www/lib/angular-translate/angular-translate.js#L456-L498), [negotiateLocale #L547-L597](../../tw.ios/www/lib/angular-translate/angular-translate.js#L547-L597), [#L1259-L1270](../../tw.ios/www/lib/angular-translate/angular-translate.js#L1259-L1270)). The library is vendored only in the bundled iOS trees. `client/bower.json` declares `^2.13.0` and `client/www/lib` is not checked in, so the version in a build can differ.

Synthetic execution of the vendored `negotiateLocale` with the app's key and alias table (§7):

| Browser tag | Result | Browser tag | Result |
| --- | --- | --- | --- |
| `ko-KR`, `ko`, `ko-Kore-KR` | `ko` | `zh-CN`, `zh-SG`, `zh-Hans-CN` | `zh-CN` |
| `en-US`, `en` | `en` | `zh-TW`, `zh-HK` | `zh-TW` |
| `ja-JP` | `ja` | `zh-MO`, `zh-Hant-TW`, `zh-Hant-HK` | `zh-CN` (Simplified, through the `zh_*` alias) |
| `de-DE`, `de-AT` | `de` | `zh`, `fr-FR`, `es` | No match; the preferred language stays `zh`, `fr_FR` or `es` |

For an unmatched key, the static loader would request `locales/<key>.json`, which does not exist. Strings would then come from `fallbackLanguage('en')`. This is a library expectation; neither the load failure nor what is displayed was executed. The captured `ko-KR` and `en-US` screens ([screen specifications — locale and region](screen-specifications.md#locale-and-region)) exercise only those two tags. `Util.language` is a separate raw value, used for push, the share URL, the About menu and update text ([device-derived values](client-data-contracts.md#device-derived-values)). No in-app language override exists: no source file calls `$translate.use`.

## 5. Key-set parity (file comparison only)

| Check | Result |
| --- | --- |
| Server locales against each other | `en`, `ko`, `ja` and `de` have identical key sets. `zh-CN` and `zh-TW` name one key `LOC_PLEASE_RESTORE_AFTER_1-2_MINUTES` where the other locales use `LOC_PLEASE_RESTORE_AFTER_1_2_MINUTES` (1 missing and 1 extra per file) |
| Client locales against each other | Same single mismatch in `zh-CN` and `zh-TW` ([historical zh-CN.json#L148](https://github.com/WizardFactory/TodayWeather/blob/7afcd55cea873b97650c2ee861ef2cf23a48d95d/client/www/locales/zh-CN.json#L148)). The client uses the underscore key ([controller.purchase.alexdisler.js#L293-L297](https://github.com/WizardFactory/TodayWeather/blob/bd6640f22c1029c35e8937b108be4b50ea89361a/client/www/js/controller.purchase.alexdisler.js#L293-L297)), so Chinese users would get the `en` fallback for that restore message. That is a library expectation, not executed |
| Server against client | The server key set (322) is a subset of the client set (327). Five keys are client-only: `LOC_SPECIAL_WEATHER_NOTE`, `LOC_NEEDS_ACCESS_TO`, `LOC_STORAGE_SPACE`, `LOC_LOCATION_ACCESS`, `LOC_CALL_INFORMATION`. All 322 shared keys have identical parsed values in all six locales |
| Duplicate key lines | Server files repeat `LOC_SUNRISE`, `LOC_SUNSET` and `LOC_WEATHER`. Client files repeat those three plus `LOC_TYPE_SPECIAL_WEATHER`. A `JSON.parse` loader keeps the last value. Values differ for `LOC_WEATHER` in `ko`, `ja`, `zh-CN` and `zh-TW`, and for `LOC_SUNRISE`/`LOC_SUNSET` in `ja` (for example client `LOC_WEATHER` at [ja.json#L194](../../client/www/locales/ja.json#L194) against [#L283](../../client/www/locales/ja.json#L283)) |
| Values identical to `en` (may be untranslated, or intentionally the same such as units) | Server/client: `ko` 0/0, `ja` 21/26, `zh-CN` 20/25, `zh-TW` 20/25, `de` 44/49 |
| Literal key references | Distinct `LOC_*` tokens in non-test server JS: 131, all present in server `en.json`. In client `www/js`, `www/templates` and `index.html`: 192, all present in client `en.json`. Locale keys with no literal reference: 191 server and 135 client. These were not classified as dead, because keys can also arrive dynamically |
| iOS widgets | TW: all seven `.lproj` have identical key sets for all three files. TA: `zh-Hant` `Localizable.strings` has `LOC_TODAYWEATHER` instead of `LOC_TODAYAIR` ([zh-Hant#L24](../../ta.ios/widget/zh-Hant.lproj/Localizable.strings#L24) against [en#L25](../../ta.ios/widget/en.lproj/Localizable.strings#L25)). The TA button title uses `LOC_TODAYAIR` ([LocalizationDefine.h#L30](../../ta.ios/widget/LocalizationDefine.h#L30), [TodayViewController.m#L362](../../ta.ios/widget/TodayViewController.m#L362)). Platform expectation, not executed: the raw key is displayed in Traditional Chinese. Eight of the ten widget keys also exist in the client locale; `LOC_UPDATE` and `LOC_PLEASE_EXECUTE_MAIN_APP` do not |

## 6. Rewrite rules (proposal)

- Define one supported-locale list and one tag format (BCP 47). Map `zh-Hant-*`, `zh-HK` and `zh-MO` deliberately rather than through `zh_*` → `zh-CN`.
- Make clients send the language explicitly on weather, geocode, national, warning and push-registration requests. Do not rely on WebView or `NSURLSession` defaults. Decide whether the gateway still truncates to the primary subtag.
- Use one default for a missing language on every surface. Today the route default is `en` and the worker default is `ko`.
- Keep the server and client string catalogs separate, but enforce key parity per surface in CI. Remove duplicate keys and fix the `zh` key name and the TA `zh-Hant` widget key before migration.

## 7. Reproduce the counts

Run from the repository root:

- Key counts, per-surface parity and server/client comparison: `node -e` loading `server/locales/*.json` and `client/www/locales/*.json` with `JSON.parse` and diffing `Object.keys` (the bundled `tw.ios/www/locales` and `ta.ios/www/locales` compared the same way).
- Duplicate lines: `grep -oE '^\s*"[^"]+"\s*:' <file> | sort | uniq -d`; value differences by a regex scan that keeps the first and later values.
- Literal references: `grep -rhoE "LOC_[A-Z0-9_?-]+"` over `server` (`--include=*.js`, excluding `node_modules`, `test`, `locales`) and over `client/www/js client/www/templates client/www/index.html`, then `sort -u` and set difference against `en.json`. The `?` in the class is needed for the key `LOC_TODAY_THAN_YESTERDAY?`.
- Widget keys: regex `^\s*"?([^"=\n]+?)"?\s*=\s*"` over each `.strings` file after stripping comments.
- Push normalization: `vm.runInNewContext` over [route.push.update.list.js#L79-L100](../../server/routes/v000902/route.push.update.list.js#L79-L100) wrapped as `function(req, log){…; return language;}`.
- Client negotiation: `vm.runInContext` over the `indexOf`, `lowercase` and `negotiateLocale` source text from the vendored `angular-translate.js`, with the key and alias table from [app.js#L427-L435](../../client/www/js/app.js#L427-L435). Input tags were first converted by the `default` resolver (`-` → `_`, [#L433-L435](../../tw.ios/www/lib/angular-translate/angular-translate.js#L433-L435)).

## Limitations

- The `i18n` module is not installed (0.8.3 per the lock file), so every server precedence, matching and unsupported-locale outcome in §2–§3 is a library expectation. The same applies to the per-message `i18n.configure` side effect. None was executed against Express.
- The client negotiation used the vendored iOS copy of angular-translate. The build-time Bower version and real WebView `navigator.languages` values per OS locale were not captured. The fallback display for unmatched keys was not rendered.
- The widget and app `.lproj` selection, the effect of `CFBundleDevelopmentRegion = $(EXECUTABLE_NAME)`, and the default `Accept-Language` sent by `NSURLSession` or a WebView were not observed on a device or simulator.
- Android widget localization is unknown because its source is absent.
- The parity results compare files. They do not establish which strings a user sees or whether an unreferenced key is dead.

## #2613 mobile catalog length checks

See the [regional UX handoff](regional-ux-localization.md) for new EN/KO
keys and the rendered slot checks for Web, Android and iOS.

Run `python3 scripts/verification/mobile-catalogs.py` from the repository root.
It checks the seven source, Android and iOS catalogs, including the
[per-key character ceilings](../../client/resources/mobile-catalog-lengths.json).
The ceilings preserve the longest reviewed wording for each slot across the seven
languages. The check counts Unicode code points after NFC normalization and
substitutes `-99` for formatting tokens as a short signed-number sample.
Shared brands, symbols and words that match English are explicitly allowed.
Natural phrasing is assessed in copy review. Device fit depends on glyph width,
type size, available width and the rendered values.

| Slot and source | Layout handoff |
| --- | --- |
| [Hourly legend and suffix](../../client/www/templates/tab-forecast.html), [Android chart strings](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/chart/ChartStrings.kt) | The historical legend uses a fixed-height overlay. Both platform owners should check the temperature labels in narrow charts and allow more space or a second line where needed. Check the hour suffix with the regional time-format change. |
| [Air grade legend](../../client/www/templates/tab-air.html), [iOS gauge](../../ios/TodayWeather/Air/AirPageView.swift), [Android air screen](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/air/AirScreen.kt) | Legacy shows up to six grades in one row. The French sensitive-groups label takes 37 characters and the English text already runs long in the legacy layout. Use wrapping or a stacked legend wherever equal-width cells cannot display the full grades. |
| [Tabs](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/shell/Shell.kt), [search controls](../../ios/TodayWeather/Places/PlacesView.swift), [alert controls](../../android/app/src/main/java/net/wizardfactory/todayweather/MainActivity.kt) | Android tabs already wrap and iOS search measures the mode label. Keep room for the search field and check multi-button rows with French “Enregistrer”/“Supprimer” and German “Erneut versuchen” at large text sizes. Wrap or stack the buttons where needed. |
| [Android daily widget and comparison](../../android/app/src/main/java/net/wizardfactory/todayweather/widget/WeatherWidgets.kt) | The daily row uses equal-width cells and single-line labels. The 130 dp family can leave 55 dp per cell after 10 dp side insets. French “Aujourd’hui” is 11 characters, and the strip can prepend an icon. Allow two lines, put the icon on its own row or allocate wider cells. The French and Portuguese comparison labels reach 23 characters with the signed-number sample. Check the 130 dp comparison row and allow a second line if needed. |
| [Active iOS widget](../../ios/WeatherWidget/WeatherWidgetView.swift) | Its localized widget strings and projected cell labels follow the widget's own resource path. The iOS owner handles their length and rendering checks with the widget and RX localization. Android native-only widget and RX labels go to the Android owner. |

Also check four-character weekday abbreviations in the seven-column forecast at
the smallest width. Server-generated weather and air summary prose follows
[#2612](https://github.com/WizardFactory/TodayWeather/issues/2612) and the platform
header layout. Historical widget plugins do not participate in this rollout.
