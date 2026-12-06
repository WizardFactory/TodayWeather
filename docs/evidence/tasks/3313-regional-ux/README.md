# #3313 regional UX verification

**Status, 2026-12-06:** Work candidate. The final integration revision
is `91bd5708`. Its [final capture](#final-capture-at-91bd5708)
(21 receipts, 112 originals) supplies the Android and iOS store pages.
The earlier shared runs at `110f1691e` and `4cfb175c` and the separate
scenario and larger-text sources retain their original receipts and
revisions.
[Product equivalence](#product-equivalence-to-final-integration-91bd5708)
records which other revisions and guide pages it carries forward.

[SC-1 through SC-8](../../../../specs/issue-2613-regional-ux.md#7-user-scenarios-sc-1sc-8) ·
[Manuals](../../../user/regional-ux/README.md) ·
[Localization key handoff and slot measurements](../../../rewrite/regional-ux-localization.md)

| Scenario | Web evidence | Android evidence | iOS evidence |
| --- | --- | --- | --- |
| SC-1 | Korean shell, Seoul Air, and Tokyo with four tabs, a JMA footer and city-centered map. | The Seoul originals cover the Korean shell and Air. The device Compose fixture verifies four tabs and selected Air for a Korean device viewing Japan and checks international menu rows after changing the region. | The hosted Korean/Tokyo original shows four tabs and selected Air. Its model assertion verifies the Korean national menu. The shared Seoul originals show four tabs on iPhone and iPad. |
| SC-2 | Saved Air resolves to Hourly, stays stored and is omitted from Settings. Shared routes retain the link marker and avoid ads. Focused Chromium checks verify automatic detail opening with a coordinate forecast alone and correct omission with neither feed. | API 36 shared en-US three-tab original, API 24 locale runtime and API 36 larger-text checks. The domain parity suite covers region and startup resolution. | `ShellLocaleTests` and the hosted startup test cover bare Japanese, Austrian German and the saved preference. The shared app originals show three tabs in the six non-Korean locales. |
| SC-3 | Madrid warning, timed clearing of banner, sheet and daily marker, and rejection of a delayed warning on switching to London. Paris without `endsAt` clears on freshness expiry and retains the French bulletin. | API 36 `RegionalShellDeviceTest` verifies Paris banner/detail expiry and AEMET warning severity in both surfaces. The JVM forecast test rejects stale metadata at changed coordinates. | The exact iPhone suite opens AEMET and discards a late Madrid warning after switching to Tokyo. The corrected Paris fixture opens Météo-France and clears the French banner, detail and Daily marker at source freshness expiry. |
| SC-4 | Browser checks for JMA, AEMET and Met Office links, signed Wind Map coordinates, the map root and footer return. The shared portal table covers NWS and SMN AR. | The Settings handoff test asserts the actual Wind Map root browser intent. Device and domain fixtures cover menu eligibility, portal targets and signed URL construction. | The hosted tests exercise the Madrid menu, AEMET source and footer return, and record the no-city Wind Map root opener. A hosted Bangkok case omits the banner, footer and menu link for an unmapped country. |
| SC-5 | Tokyo WBGT, wind controls and units, Berlin CAMS 85 grains/m³ with attribution and expiry, and Google UTC labeling. | The device Compose fixture exercises metric controls. The JVM presentation suite covers CAMS/Google scales and stale omission. | The exact iPhone suite checks Tokyo WBGT and Wind at xxxLarge. The Madrid CAMS Daily original shows pollen alongside separate UV, warning and precipitation rows. |
| SC-6 | Mexico City AQI 135 opens the in-place sheet. Mixed and forecast-only labels have distinct attribution, closing restores focus, and removing both feeds hides the chip. | The device Compose fixture shows separate Tokyo observations and forecast values from the station series at the same hour. JVM coverage checks the separate coordinate forecast source. | The exact iPhone suite opens Tokyo forecast-only Air through the link handler and checks OpenWeather attribution, close and Hourly selection. Separate hosted cases exercise source separation and removing expired rows. |
| SC-7 | Sydney UV window. Santiago shows no nighttime UV chip and displays the 3–22°C range with 65% and 12 mm rain. | JVM presentation and shared policy fixtures cover UV and Daily metrics. | The exact iPhone Madrid fixture verifies 70% and 5 mm together with missing temperatures. The Tokyo fixture reaches Daily range UI. |
| SC-8 | Keyboard navigation, focus restoration, scoped axe and measured Wind control height. German and Brazilian Portuguese labels stay separated at both narrow PWA widths at 130%. | Compose selected semantics, 48 dp tab and Feels targets, stable banner strip, and real API 36 full/split windows. | Selected accessibility traits, forecast tab and Wind targets, banner strip and injected fold exclusion. Shared iPad originals record portrait at Dynamic Type Large. See [the SC-8 evidence matrix](#sc-8-accessibility-and-window-evidence). |

### Product equivalence to integration `f1da91e2`

Integration `f1da91e2c7959d63a98e40aaf59e05552b660cd4` adds #3345 to
`110f1691e`. The comparison below uses `git diff --name-only <revision>
f1da91e2`. Product paths exclude test sources and capture tools: for Web,
`web/` and `packages/weather-core`; for iOS, `ios/` without
`TodayWeatherTests`, `TodayWeatherUITests` and `ios/tools`; for Android,
`android/` without `src/test`, `src/androidTest` and `android/tools`.
Evidence keeps its tested SHA. Equivalence lets it stand for the
integrated revision.

| Platform | Identical product paths at `f1da91e2` | Different product paths, kept as history |
| --- | --- | --- |
| Web | `1e3573df`, `60bd266d`, `110f1691e` | `afdc4e251` changed chart, locale, request, state and catalog sources; `7a3062b8` and `dcb757e9` predate the chart and catalog changes |
| iOS | `3c18568e`, `3a05f3ea`, `d715ddf8`, `4ee3fc5a`, `42da31f2`, `cca5b142`, `823bfd09`, `6a9e1648`, `ad70903b`, `c836e0b8`, `60bd266d`, `969e7176`, `aef8bd2c`, `4cfb175c`, `110f1691e` | `d3e6b16d`, `b6a26d76`, `afdc4e251`, `f7f5670a`, `d5d6d834`, `8cbb33d7`, `0b150677` |
| Android | All except `widget/WeatherWidgets.kt`: `3ab48403d`, `60bd266d`, `e1927375`, `f5cd4ef8`, `6bd5b965`, `c6fc5880`, `a60abbdd`, `91f9bda0`, `5c687815`, `4cfb175c`, `110f1691e` | `ee364fd4`, `cccae24ad`, `56bf1b16`, `a9ce122ed`, `23fa55ff5` |

#3345 changes only the Android widget renderer's hourly heading fit; the
Daily Forecast widget's cells are unchanged. Android app screens and the
`91f9bda0` Daily widget page therefore carried forward to `f1da91e2`.
Hourly Forecast widget pages needed new launcher originals; the
[final capture](#final-capture-at-91bd5708) supplied them. The Android
guide's Pixel Fold page was an `ee364fd4` original. That revision
differs in the activity, shell language, regional strings and forecast
views that render it. The Fold shell-fit original from
[release run 47576449634, attempt 1](https://github.com/WizardFactory/TodayWeather/actions/runs/47576449634/artifacts/15956781866)
at `fd1e4300` is byte-identical to it (SHA-256 `6b0d76e8…`). That run's
overall failure came from the phone API 24 leg timing out while installing
the APK, before any test ran. The Fold job passed shell-fit and
window-fit. The page now cites the byte-identical original from the
[final android-release run](#final-capture-at-91bd5708).

Integration `264023ef1bb54c34f0dc4a4bad1a85d3795c5370` adds #3351, #3352,
#3354, #3355, #3356 and #3357 to `f1da91e2`. Web product paths are
unchanged. On iOS, the Forecast page, Hourly chart, Air chart and page,
share text and number formatting changed. The WidgetKit views, menus,
startup and the regional warning and air sheets did not, and existing
number formatting calls keep their output. On Android, the Weather and
Daily tabs, Hourly chart, Air page, national pages, number and date
formats and the widget renderer changed; the menu did not. #3357 changes
the capture fixture's server strings, not the apps.

Integration `fd1e43005c00964edb6b8a8feab2ebe2b1e09900` adds
#3360 and #3361 to `264023ef`. #3360 changes only the iOS Hourly chart
and Weather page. #3361 changes four German catalog entries on both
platforms (`LOC_SAVED_LOCATIONS`, `LOC_DETAIL_WEATHER` and the hourly and
daily air-forecast titles). None of these entries appears in the German
menu and Home Screen pages carried forward below. Web product paths
are unchanged. Since `f1da91e2`, the only Android widget change outside
the #3345 hourly heading fit is the decimal separator of the yesterday
comparison, which the Daily Forecast widget page does not show.

### Product equivalence to final integration `91bd5708`

The final integration `91bd570830c9c35bbfc658f0b3df6289b320bb31` adds
#3367, #3368, #3370 and #3371 to `fd1e4300`. Using the product paths
defined above, only Android `widget/WeatherWidgets.kt` changed:

- [#3370](https://github.com/WizardFactory/TodayWeather/pull/3370) fits
  server condition and air-grade phrases whole.
- [#3371](https://github.com/WizardFactory/TodayWeather/pull/3371) fits
  the Current widget's opt-in yesterday row.

#3367 and #3368 change only iOS tests and test references.
`ios/provenance/hourly-columns-captures.json` is read only by tests. The
iOS app, WidgetKit and catalog sources are identical at `fd1e4300` and
`91bd5708`. Web product paths are unchanged since `f1da91e2`. Pages in the
last column keep their tested SHA and were not re-captured at the final
SHA.

| Guide | Re-sourced at `91bd5708` | Carried forward by equivalence, not re-captured at the final SHA |
| --- | --- | --- |
| iOS | 23–30 and 37 from the [final capture](#final-capture-at-91bd5708) | 1–10 and 14–21 (pilot `fd1e4300`) and 40 (`ed119cc9`) have identical iOS product sources. 11–13 (`3c18568e` larger-text menu and start) and widget pages 22, 31–36, 38 and 39 (`4cfb175c`, `110f1691e`) show menu, startup and Home Screen widget views. Since those revisions, the iOS product changes up to `91bd5708` are in the Forecast page, Hourly and Air charts, Air page, share text, number and yesterday formatting, four German catalog entries (#3361) and the asset provenance manifests. The menu (`Shell`), startup chooser (`Start`) and WidgetKit extension sources are unchanged. The extension's `NativeLocale.number` calls keep their output, and the German pages show none of the changed entries. |
| Android | 1, 2, 5, 6 and 8–23, plus the new page 24, from the final capture. Page 4 cites [android-release 47640893122](https://github.com/WizardFactory/TodayWeather/actions/runs/47640893122/artifacts/15984252634) (byte-identical Fold original). | Since `e1927375` and `91f9bda0`, the Android product changes up to `91bd5708` are in the forecast, chart, air and national page code and its number and text formatting, four German catalog entries (#3361), the asset provenance manifest and `widget/WeatherWidgets.kt`. Page 3 (`e1927375` Korean Tokyo menu) is drawn by the unchanged shell (`ui/shell/Shell.kt`, `MainActivity.kt`) from the unchanged Korean catalog. Page 7 (`91f9bda0` Daily Forecast widget at font scale 1.3) is equivalent by code reading. It reads values through the unchanged `WidgetReadings` and `ChartFormats`. `DeviceWeatherFormats` only adds a minute format. The `Text` change concerns the yesterday comparison, which this widget does not draw. #3345, #3356, #3370 and #3371 leave its card padding, `Reading` and `Cells` unchanged; its width changes only through the side padding rounded to whole pixels, which stays 16 dp at 420 dpi. |
| Web | None | All 27 pages. Web product paths are identical at `f1da91e2` and `91bd5708`. |

### Scenario evidence at integration `60bd266d`

The capture recovery merged at `110f1691e` with unchanged Web and
native product inputs. Its changes concern capture checks and harnesses.
Each scenario below keeps the tested SHA.

- Web's [reviewed #3342 build](#reviewed-web-regional-wording-and-request-locales-2026-12-05)
  has unchanged Web source and build inputs at `60bd266d`. Its broader
  Chromium execution passed 46 cases, including all 12
  [regional UX cases](../../../../web/e2e/regional-ux.spec.ts). The
  [portal and wind parity tests](../../../../packages/weather-core/test/regional-policy.test.ts)
  consume the shared golden tables. The earlier named-city checks and the
  separate ads execution below retain their own build provenance.
  Two targeted Chromium cases passed against a clean ad-free build with
  `60bd266d` in `release.json`. A saved `/air/s_…` and saved/catalog
  shared URLs redirected to Hourly, preserving the shared marker where
  present. With only a fresh OpenWeather coordinate forecast, they opened
  the detail automatically and showed Forecast and OpenWeather. With
  neither feed, the action and dialog were absent. Startup alone retained
  the saved preference and opened three-tab Hourly with the sheet closed.
  A separate local Chromium check on the source-equivalent `1e3573df`
  artifact additionally verified automatic opening on the shared
  `/place/tokyo?view=air` and `/loc?lat=35.69&lon=139.692&view=air&from=link`
  entry forms with forecast-only data. Both exercises used the isolated
  network namespace. The separate ads build verifies zero ad script
  requests and pushes on shared redirects. A clean Air redirect retains
  the normal Hourly consent-controlled ad behavior.
- Android's [API 36 device run](https://github.com/WizardFactory/TodayWeather/actions/runs/47411372133/attempts/2)
  has four passing `RegionalShellDeviceTest` cases at `ee364fd4`.
  The class is unchanged at `60bd266d`. The app and runtime changed
  in between, so that is fixture-level evidence from the original build.
  The later `3ab48403d` run covers the same regional class and the actual
  locale runtime on [API 36](https://github.com/WizardFactory/TodayWeather/actions/runs/47466227111/artifacts/15909857997)
  and [API 24](https://github.com/WizardFactory/TodayWeather/actions/runs/47466227111/artifacts/15910009518).
  The regional class mounts production Compose in a ComponentActivity
  with injected models and clock. The Settings handoff records the root
  browser intent on API 36. Foreground app, core-data, core-domain and
  build wiring match `60bd266d`. The widget renderer changed separately
  and has its own verified
  [Launcher run](https://github.com/WizardFactory/TodayWeather/actions/runs/47491050660/artifacts/15920199043).
  At product-equivalent `e1927375`, the Pixel 8/API 36
  [Android scenario supplement](https://github.com/WizardFactory/TodayWeather/actions/runs/47501611063/artifacts/15924269524)
  has 13 original 945 × 1680 px PNG files with matching runner hashes
  and 12 distinct rasters. The Tokyo menu and Wind Map intent checkpoint
  share the same raster. Four tests passed. MainActivity shows Korean
  Tokyo Air and its national menu,
  intercepts JMA and centered Wind Map intents, and launches Hourly with
  a saved Air preference for en-US, bare ja and de-AT. The Settings picker
  omits Air and the saved value remains `3`. The process was already
  running for instrumentation. Separate production Compose fixtures pass
  Mexico City's mixed, forecast-only sheet and neither-feed states, plus
  Sydney daylight and the Santiago nighttime/Daily case. The fifth test
  recorded Berlin CAMS 85 grains/m³ and then stopped when a generic WBGT
  matcher found both the chip and panel text. The Tokyo wind assertions
  in that test did not run. The Tokyo Air fixture supplies Korean-shell
  selection evidence and contains synthetic legacy air values. The test
  host's forecast screenshots supply fixture evidence. MainActivity
  safe-area conclusions use the separate window-fit run. The
  [Android bounds, wind and signed-link follow-up](https://github.com/WizardFactory/TodayWeather/actions/runs/47502511962/artifacts/15925731548)
  passes six of six at product-equivalent `f5cd4ef8`, with 17 verified
  original files and 15 distinct hashes. MainActivity intercepts the
  Met Office handoff and centered London map (`-0.13,51.51`) as well as
  Tokyo (`139.76,35.68`). The device Compose fixture verifies WBGT 28 °C,
  UV 8, sustained wind 9 m/s and gust 12 m/s. The run repeats the earlier
  AQI and daylight cases successfully and records the SC-8 targets below.
  The [separate cold-start receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47503905397/artifacts/15925787408)
  at product-equivalent `6bd5b965` passes seed and readback in two
  distinct API 36 processes. After force-stop, fresh MainActivity opens
  en-US Hourly with the three-option chooser and reads the unchanged
  DataStore value `3`. Its offline summary text is retained from the
  Korean corpus.
- The [Android AppContent supplement](https://github.com/WizardFactory/TodayWeather/blob/c6fc5880b5c1e2a38debcbca8ba88ba4c43300b6/android/app/src/test/java/net/wizardfactory/todayweather/ui/forecast/RegionalScenarioClosureTest.kt)
  passed five API 34 Robolectric cases at product-equivalent `c6fc5880`.
  Injected weather, city and network inputs exercise the running Compose
  app content. A delayed Madrid response cannot follow the switch to
  London; an unknown agency link is omitted; an AEMET banner, open
  detail and Daily marker clear at source freshness expiry without
  refetch. Calm weather keeps sustained wind without gusts, and an
  unsupported active metric resets when changing cities. The forecast-only
  AQI chip opens by keyboard, retains attribution and returns focus to
  Hourly on close. A native Air entry waits for its deferred forecast and
  then opens in Hourly. These observations use the local UI/test host.
  The [exact shared capture](#shared-integration-capture) supplies the
  accepted en-US Seoul originals. The
  [Android policy tests](../../../../android/core-domain/src/test/kotlin/net/wizardfactory/todayweather/core/domain/RegionalPolicyTest.kt)
  cover the shared portal, startup, Wind Map and UV cases.
- The iOS [exact full test result](https://github.com/WizardFactory/TodayWeather/actions/runs/47479484799/artifacts/15917494156)
  and [selected simulator originals](https://github.com/WizardFactory/TodayWeather/actions/runs/47479520318/artifacts/15917045068)
  come from `4ee3fc5a` with iPhone 17/iOS 26.5. The product iOS sources
  are unchanged at `60bd266d`. The comparison found only test and capture
  harness changes under `ios/`. The Madrid fixture extraction preserves
  the assertions and inputs used in the original run. The pilot has the
  Korean/Tokyo four-tab original and Japanese startup originals. The full
  result also covers seven-language Air accessibility and compact
  portrait, landscape and split/Stage Manager frame injection.
  The [iOS scenario supplement](https://github.com/WizardFactory/TodayWeather/actions/runs/47501582632/artifacts/15924944790)
  at product-equivalent `42da31f2` uses iPhone 17/iOS 26.5 and a 393 × 852
  pt hosted view at Dynamic Type Large. Four selectors with nine
  parameterized cases passed. Chicago and Buenos Aires open intercepted
  NWS/SMN portal URLs and signed Wind Map coordinates. Berlin CAMS 85
  grains/m³ and Google 4/5 retain their respective attribution and date
  formats. The Mexico City AQI 135 chip, Santiago forecast-only chip and
  neither-feed state distinguish observed and coordinate data and close
  back to Hourly. Sydney shows a UV window; Santiago omits it at night and
  shows 3–22°C with 65% and 12 mm. The Paris selector stopped after the
  banner and initial Daily marker, waiting for the source link. The
  fixture supplied `METEOFRANCE` where the product expects the canonical
  `meteo-france` issuer key. The diagnostic is retained. The corrected
  [Paris-only run](https://github.com/WizardFactory/TodayWeather/actions/runs/47503195224/artifacts/15925818192)
  passes on product-equivalent `cca5b142`, with three iPhone hosted
  originals at 393 × 852 pt, Large, fr-FR. It observes the source link
  intent and French issuer text, then clears the banner, open detail and
  Daily marker at the 30-second source freshness limit, with `endsAt`
  absent and the item expiry still an hour out. The official footer
  target becomes available again.
- The [Korean Tokyo and London focused run](https://github.com/WizardFactory/TodayWeather/actions/runs/47506035862/artifacts/15928295460)
  at `969e7176` uses iPhone 17/iOS 26.5 and a 393 × 852 pt app-hosted
  window. Its iOS app and widget sources match `110f1691e`; only test,
  capture-tool and workflow files differ.
  It shows a populated Tokyo forecast at 24°, four Korean tabs, no active
  warning and no fixture Air data. Accessibility activation intercepts
  the exact JMA URL. The Wind original shows the complete official
  warning footer. On Weather, two geometry assertions failed after
  setting a candidate scroll view's offset. The footer accessibility
  frame extended from y=898.33 to 942.33, below the window and the tab
  row at y=780. The probe did not exercise a user swipe or a coordinate
  tap, and the Weather diagnostic does not show the link. These failures
  are a diagnostic of that programmatic scroll; the real-swipe check
  below shows the footer is reachable on Weather. Wind activation
  shows sustained 8 m/s with no gust row. Selecting London from Saved
  Places then shows 16°, drops unsupported Wind and Tier 1 controls
  and leaves Weather selected. The two geometry failures are retained
  alongside the passing shell, URL and forecast assertions.
- The [Korean Tokyo Weather-footer check](https://github.com/WizardFactory/TodayWeather/actions/runs/47529825636/artifacts/15937142111)
  at `aef8bd2c` passed `ManualUITests/testKoreanTokyoWeatherFooterCanBeReachedBySwiping`
  on an iPhone 17/iOS 26.5 Simulator with a 402 × 874 pt window. Its iOS
  app, widget and catalog sources match `110f1691e` and `f1da91e2`. The
  ad-free build loaded a seeded Korean Tokyo place from a loopback
  fixture and kept Weather selected under four Korean tabs. Before
  scrolling, the footer frame started at y=912, below the window and the
  bottom menu at y=776. One real `swipeUp` moved it to y=610–654, 122 pt
  above the menu and hittable. A coordinate tap at its center recorded
  `https://www.jma.go.jp/bosai/warning/` once through a Simulator-only
  opener recorder; no browser opened. A reserved ad-banner strip, the
  393 × 852 pt window, larger Dynamic Type, spoken VoiceOver, a physical
  device and an actual Safari visit were not measured. Its originals show
  the fixture's repeated hour as two adjacent `오후 2시` labels.
- The same check passed again, on iOS product sources identical to the
  final integration's, in
  [run 47577664209, attempt 1](https://github.com/WizardFactory/TodayWeather/actions/runs/47577664209/artifacts/15959149996)
  at verification-only `ed119cc9`: integration `fd1e4300` plus six test,
  capture-tool and workflow files. The workflow's source receipt records
  identical iOS app, WidgetKit and catalog sources to `fd1e4300`. The
  recorded frames place the footer at y=912 before swiping and after the
  first slow `swipeUp`, then at y=610–654 and hittable after the second,
  above the bottom menu at y=776 in the 402 × 874 pt window. A further
  swipe leaves it there. A coordinate tap at (201, 632) recorded
  `https://www.jma.go.jp/bosai/warning/` once. The fixture repeats one
  2 PM hour in all ten hourly entries. With whole hourly columns (#3360)
  the chart draws two separate `오후 2시` columns. The guide's last page
  uses this run's Weather-view original
  (`sc1-tokyo-weather-footer-visible.png`) and no longer shows the
  `969e7176` Wind view. The unmeasured variants above remain unmeasured.

The [FR iPhone recovery receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47497922050/artifacts/15924460094)
at `613d0a468` and the `224a737d` recovery receipts for
[JA iPhone](https://github.com/WizardFactory/TodayWeather/actions/runs/47498054782/artifacts/15924510388),
[EN iPad](https://github.com/WizardFactory/TodayWeather/actions/runs/47498054782/artifacts/15924676047),
[JA iPad](https://github.com/WizardFactory/TodayWeather/actions/runs/47498054782/artifacts/15923868513)
and [ES iPad](https://github.com/WizardFactory/TodayWeather/actions/runs/47498054782/artifacts/15923449108)
verify actual first-page Home widgets with Seoul fixtures. The separate
[`1a7b4c14` PT iPad preview](https://github.com/WizardFactory/TodayWeather/actions/runs/47501619773/artifacts/15925387045)
has a five-original receipt and two first-page Seul/3,3° widgets. These
capture-tool revisions have matching iOS product inputs and retain
separate original receipts. The shared-run total below uses the
approved shared integration capture.

[RX-5](../../../../plans/issue-2613-regional-ux.md#rx-5--architecture-docs-user-manuals--final-gate)
calls for representative actual three-tab and four-tab manual images.
The [spec's platform checks](../../../../specs/issue-2613-regional-ux.md#8-verification-approach)
also accept fixture-driven UI and unit results. The rows below identify
the behavior still missing direct proof. A focused execution can supply
assertions and selected originals. Final manual and store intake
required the complete shared set of 112 accepted originals (42 Android,
35 iPhone and 35 iPad), which the
[final capture at `91bd5708`](#final-capture-at-91bd5708) supplied. The
earlier shared run below supplied 41 accepted originals and 20 separately
inspected iOS app-only frames.

| Area | Focused evidence still needed | Existing route and owner |
| --- | --- | --- |
| SC-1 / SC-4 · iOS links | Korean Tokyo data, four tabs, visible Wind-view footer and the intercepted JMA URL are verified at `969e7176`. A real swipe and coordinate tap at `aef8bd2c`, and again at `ed119cc9`, whose iOS product sources equal the final integration's, reach the Weather-view footer and record the JMA URL. Banner-strip, 393 pt, larger-type and spoken VoiceOver variants are unmeasured. At `ed119cc9` (first at `4f3d95a1`), Bangkok (TH, no portal) shows no warning banner, official footer or menu link, and the recording opener receives nothing. The London (GB) control shows both and hands off the Met Office warnings URL. Other unmapped countries, the four-tab shell, a real browser open and a device are unmeasured. | iPhone 17/iOS 26.5, `ManualScenarioTests/koreanTokyoFooterAndWindResetAfterSavedCityChange()` in the [focused run](https://github.com/WizardFactory/TodayWeather/actions/runs/47506035862/artifacts/15928295460), [RX-4](https://github.com/WizardFactory/TodayWeather/issues/3312). The Weather-view reach uses XCUITest `ManualUITests/testKoreanTokyoWeatherFooterCanBeReachedBySwiping` in the [`aef8bd2c` run](https://github.com/WizardFactory/TodayWeather/actions/runs/47529825636/artifacts/15937142111) and the [`ed119cc9` run 47577664209](https://github.com/WizardFactory/TodayWeather/actions/runs/47577664209/artifacts/15959149996). The omission uses `ManualScenarioTests/unmappedCountryOmitsOfficialWarningLinks` at 393 × 852 pt, Large. The record of reference is the same `ed119cc9` run 47577664209; its Bangkok and London originals are byte-identical to those of the earlier verification-only [run 47550474158](https://github.com/WizardFactory/TodayWeather/actions/runs/47550474158/artifacts/15946127823) at `4f3d95a1`. The first attempt, run 47548900280 at `be96f31e`, timed out waiting 8 s for London's first screen and is kept as a diagnostic. |
| SC-5 · Calm and missing gust | iOS hosted and Android app-content results both record sustained wind without gusts, then omit unsupported Wind and select Weather for a calm saved city. The Berlin/Tokyo forecasts and SC-7 UV/Daily results are recorded above. | iOS `969e7176` hosted selector and Android `c6fc5880` Robolectric with offline inputs. |
| SC-8 · Layout scope | The Android and iOS focused runs verify sampled targets and selected semantics. The iOS 393 pt case now verifies Tier 2 center hits and wind/gust accessibility labels with units. The three iPad tab targets occupy a centered 592 pt span in both tested orientations. The outer surface bounds and other unit-bearing combinations remain unmeasured. | The [iOS passing hit-target record](https://github.com/WizardFactory/TodayWeather/actions/runs/47504264324/artifacts/15927250602) supersedes the earlier failing hit assertions for the fresh Hourly state. RX-3's wide-menu result is from Robolectric. |

### SC-8 accessibility and window evidence

The [scenario and verification plan](../../../../specs/issue-2613-regional-ux.md#7-user-scenarios-sc-1sc-8)
require 48 × 48 dp/pt bottom targets, 48 × 48 dp Android, 44 × 44 pt iOS
and 44 × 44 CSS px Web inline targets, selected semantics and preservation
of the warning, reserved banner strip and safe area. The records below
identify the controls and dimensions the executed assertions cover.

| Observable | Android | iOS | Web |
| --- | --- | --- | --- |
| Bottom-tab selection and targets | `RegionalShellDeviceTest`, `3ab48403d` on API 24/36, asserts selected Air in the four-tab shell and selected Hourly after switching to three tabs. Locations, Hourly and Daily each pass width and height ≥48 dp. The [API 36 supplementary tab run](https://github.com/WizardFactory/TodayWeather/actions/runs/47488076455/artifacts/15918898945) measures Hourly/Daily click areas of 276 × 133 px (about 105 × 51 dp) for ES, FR, DE and PT at 1.3. | `BannerLayoutTests/BA_8_voiceOverReadsTheSelectedTab`, exact `4ee3fc5a`, checks each Korean four-tab button's selected trait, label, order and center accessibility hit. The Korean hosted book-fold test checks tab widths ≥48 pt. The international `SC_5_SC_6_SC_7_SC_8_forecastSwitchingAndAirSheet` measures only the selected Hourly target ≥48 × 48 pt at xxxLarge. | Chromium `1e3573df` exercises the three-tab shell and keyboard/focus. The native bottom-menu size applies to the native shells. |
| Tier 1 and Tier 2 | `sc3_sc5_sc8_warningAndMetricControlsRenderAndRespondOnDevice` verifies Tier 2 Feels ≥48 × 48 dp, taps it and observes selected semantics. The later `f5cd4ef8` emulator run adds both dimensions for four Tier 1 chips, four Tier 2 pills, and Tier 2 activation/selection. | `SC_5_SC_6_SC_7_SC_8_forecastSwitchingAndAirSheet` verifies Tier 2 Wind ≥44 × 44 pt, activates it and checks the selected pill and rendered panel. `localizedRegionalScenes` repeats the Wind measurement across its locale fixtures. The Air coordinate row separately verifies pollutant labels and ppm / µg/m³ units. | The [Chromium forecast case](../../../../web/e2e/regional-ux.spec.ts) asserts selected Wind and ArrowRight switching. The two-case, isolated `1e3573df` follow-up measured Tokyo pollen and WBGT at 104 × 44 and 325 × 44 CSS px. Weather, Wind, Feels and Air pills were 92, 120, 169 and 104 CSS px wide, all 44 CSS px high. The WBGT button text includes the metric and °F. |
| Warning and reserved banner strip | The Paris warning target passes height ≥48 dp, opens the detail and disappears on expiry in `RegionalShellDeviceTest`. A separate case asserts identical strip bounds when the shell changes from four tabs to three. | Madrid and Jeju checks cover warning activation and accessible warning text. The localized Madrid result measures the detail source control. `BannerLayoutTests` checks the 361 × 56 pt stand-in banner, 8 pt gap, injected 34 pt bottom inset, unchanged tab positions during fill/failure, and reevaluation under injected rotation. | The isolated `1e3573df` follow-up measures the active Madrid warning at 964 × 96.39 CSS px, opens its detail and observes timed dismissal. The Web layout has no native reserved strip. |
| Safe area and actual window geometry | API 36 `ee364fd4` `WindowFitDeviceTest` read actual system insets and full and split app bounds at 1.3. Full/split configurations in dp were Pixel 8 411 × 914 / 411 × 452, Fold 841 × 701 / 416 × 701, and Tablet 1280 × 800 / 635 × 800. The suite also exercised rotation. | The `4ee3fc5a` iPhone Simulator host checks exclusion of the banner, tabs and Weather/Wind pills from a 31 pt injected fold. The exact iPad system rotation result below records real portrait and landscape windows at largest type. iPadOS Split View and Stage Manager remain unmeasured. | The installed PWA evidence records actual 390 and 320 CSS px wide viewports at 130% and the focused chart label inside the measured viewport. |

In the six-case `f5cd4ef8` emulator run, the three international
MainActivity tabs measure 105.5, 105.1 and 105.1 dp wide, each 48 dp high,
with Hourly alone selected. The four Korean tabs measure about 78.5 × 48
dp, with Air alone selected in the recorded state. The Compose fixture
measures visible targets at 420 dpi. Tier 1 AQI, pollen, UV and WBGT measure
432, 249, 782 and 773 × 126 px. Tier 2 Weather, Wind, Feels after scrolling
and Air/Pollen measure 208, 286, 470 and 258 × 126 px. Each pill reports
selected after activation. The warning measures 881 × 158 px and opens
and closes. All measured visible targets meet 48 dp in both dimensions.
MainActivity safe-area geometry uses the separate window-fit results.

Android's local `BroadRegionalAccessibilityEvidenceTest` passed two
Robolectric Compose cases with the `f5cd4ef8` product source. In the
simulated 1024 × 768 dp en-US window, the centered bottom menu measures
600 × 56 dp. It has three 196 × 48 dp tabs with 2 dp gaps, Tab roles
and only Hourly selected. Two Tier 1 buttons expose the semantic text
`WBGT · 24h peak 28 °C · Severe warning` and `Wind gusts 12 m/s`.
The archived actual tablet case uses four Korean tabs. The wide
international measurement is from Robolectric.

The [iOS `823bfd09` target record](https://github.com/WizardFactory/TodayWeather/actions/runs/47504264324/artifacts/15927250602)
passes on product-equivalent iPhone 17/iOS 26.5, 393 × 852 pt at xxxLarge.
The three en-US tabs measure 116.33 × 48 pt each with 2 pt gaps. All nine
observations recorded the correct selected state and center accessibility
hit as each tab was activated. Tier 1 warning and AQI targets measure
369 × 87.33 and 250.33 × 44 pt, resolve at center, and open their sheets.
The injected safe area is 393 × 759 pt at y=59. The stand-in banner and
tab surfaces are each 361 × 56 pt with an 8 pt gap. Tier 2 Weather and
Wind measure 105.33 × 48 and 149.33 × 48 pt before switching; Wind measures
154.33 × 48 pt when selected. Center hits and selection passed. The wind
row exposes “Wind speed · 8 m/s, Wind gusts · 11 m/s” in accessibility.
The [earlier `c836e0b8` diagnostic](https://github.com/WizardFactory/TodayWeather/actions/runs/47502437172/artifacts/15925322621)
retains two center-hit failures immediately after dismissing sheets.
The passing run records fresh Hourly and the activated Wind state.

The current platform UI results measure semantics, activation and geometry.
Spoken TalkBack, spoken VoiceOver and physical-device observations were
unmeasured. The [iPadOS system rotation diagnostic](https://github.com/WizardFactory/TodayWeather/actions/runs/47502048496/artifacts/15925501854)
at `ad70903b` reached the app startup in portrait. XCTest timed out
querying the initial popup at largest type before the landscape step.
The [follow-up orientation run](https://github.com/WizardFactory/TodayWeather/actions/runs/47504014948/artifacts/15926843123)
at `6a9e1648` passes on iPad Pro 13-inch M5/iOS 26.5 using en-US at
xxxLarge. The actual system window rotates from 1032 × 1376 pt portrait
to 1376 × 1032 pt Landscape Left and back. All three 196 × 48 pt tabs
are hittable with 2 pt gaps, and only Hourly is selected in each state.
Portrait tab positions start at x220, x418 and x616, all y1296.
Landscape positions start at x392, x590 and x788, all y952. The target
span is 592 pt in both orientations, with equal margins of 220 pt and
392 pt respectively. The XCTest attachment records the target bounds.
The [legend overlaps in the final capture](#final-capture-at-91bd5708)
remain in the authentic originals and affect chart readability at the
marked points. The Tier 2 center-hit assertion above is a separate
interaction check.

## Executions and provenance

- Web built with `npm run build` on Node 22.23.3. The tested ad-free production
  artifact reports the exact baseline SHA in `release.json`. The maintained
  [regional UX Playwright suite](../../../../web/e2e/regional-ux.spec.ts) passed
  all 12 Chromium cases with the [offline fixtures](../../../../web/e2e/fixtures.ts).
  A task-local variant added screenshot checkpoints and ten locale/layout
  cases. All ten assert the exact locale's tabs and current-condition text.
  A separate Chromium install and launch used fresh profiles and a localhost
  preview. For all five locales at 390 x 844, the window reported
  `display-mode: standalone` and the expected tab count and condition text.
  The fixture sends natural condition text in the language requested by the
  compiled app. This leaves the app's regional label fallback visible.
  A task-local direct Air case had neither observations nor a coordinate air
  forecast. Hourly opened and retained the link marker. The assertion that
  the detail would open automatically failed. The maintained test with
  eligible air data passes. SC-6 separately verifies opening the forecast-only
  Tokyo detail using the Air details button in Overview. The
  [ads sandbox](../../../../web/e2e/ads-air-places.spec.ts)
  separately passed all 19 cases including absence of script requests and ad
  pushes on international shared Air redirects. Targeted named-city checks
  exercised the Paris no-`endsAt` freshness case, Mexico City AQI 135 with
  three source-availability states across the suite, and Santiago night UV
  and metric Daily precipitation.
- Android reused the originals from
  [run 47411372133, attempt 2](https://github.com/WizardFactory/TodayWeather/actions/runs/47411372133/attempts/2),
  specifically Debug and instrumentation on Java 17 and API 36,
  `ee364fd4619e27895762c57601664a3d647098f1`. Pixel 8, Pixel Fold and Pixel
  Tablet were exercised with offline Seoul data and synthetic shell state.
  [The store capture Korean smoke](https://github.com/WizardFactory/TodayWeather/actions/runs/47420625400)
  came from a separate feature head `a9ce122ed`. The French preview failed
  localization/capture checks at `23fa55ff5`. These runs establish no final
  multi-locale fit result.
- Android API 24 [candidate run 47439942949](https://github.com/WizardFactory/TodayWeather/actions/runs/47439942949)
  checked out `56bf1b169fc6c1cab7d35a7abcc1955cb7a5fde5`. The phone archive
  contains instrumentation logs and no PNGs. Three locale runtime cases and
  the two-city reopen case passed. The runner supplied the raw locale at
  Activity creation and verified `en-US` to `fr-CA` requests for Seoul and
  London with Canadian units after reopening in one process. The Android
  owner also reported the later candidate
  [`cccae24ad` exact run](https://github.com/WizardFactory/TodayWeather/actions/runs/47442733274)
  passed JVM, lint and API 24/36 phones, Fold and Tablet. Each run belongs to
  its feature revision.
- The [Korean Android preparation artifact](https://github.com/WizardFactory/TodayWeather/actions/runs/47475409253/artifacts/15913453042)
  comes from `8cbb33d7d6230b62fcb96ae76f66af728142686b` with the offline Seoul
  fixture. Its exact-revision native receipt covers six originals, including
  the Home Screen Forecast, Clock, Current Weather and Air widgets. Android
  font scale was unmeasured. The Forecast widget shortens its fourth hour
  label with an ellipsis in this sample.
- The earlier preparation revision `f7f5670a` has [Korean iPhone app originals](https://github.com/WizardFactory/TodayWeather/actions/runs/47465213845/artifacts/15909417316)
  at 1320 x 2868 px and [Korean iPad app originals](https://github.com/WizardFactory/TodayWeather/actions/runs/47465213845/artifacts/15910071384)
  at 2064 x 2752 px. Each set has four distinct frames: comparison, expanded
  Hourly, Daily and Air. Both used the offline Seoul fixture and unmeasured
  default type. In the separate `springboard-widget-observation-failed.png`
  in each artifact, both Seoul widgets visibly show 3°. The whole-screen
  OCR check missed the dark widget's 3° reading and the iPad image shows
  Home Screen page two. Both diagnostic originals remain in those artifacts.
- The [later Korean iPhone preparation artifact](https://github.com/WizardFactory/TodayWeather/actions/runs/47467744422/artifacts/15913086693)
  at `d5d6d8340c92418dcfd62dd507844a04c560b459` contains five distinct
  1320 x 2868 px originals. Both XCTest cases passed.
  `raw/store-widget-observation.json` recorded Seoul and 3° for both widgets
  shown on the first Home Screen page. The post-XCTest saved-state container lookup
  failed before the workflow could issue an acceptance receipt.
- The [Korean iPhone preparation artifact with a receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47475409253/artifacts/15914446478)
  at `8cbb33d7d6230b62fcb96ae76f66af728142686b` contains five distinct
  1320 x 2868 px originals. The exact-revision native receipt verifies
  four tabs, two Seoul widget readings of 3° and the Korean SpringBoard
  Add Widget control. An earlier guide used its `raw/store-05-widgets.png`;
  iOS page 22 now comes from the
  [shared integration capture](#shared-integration-capture) at `4cfb175c`.
  The iPhone 17 Pro Max simulator used ad-free Debug on iOS 26.5 with
  the offline Seoul fixture and unmeasured default type. The paired iPad
  material from this revision is app-only.
- Separately, [Korean iPad preparation artifact 15916474450](https://github.com/WizardFactory/TodayWeather/actions/runs/47481309669/artifacts/15916474450)
  has five original 2064 x 2752 px images and a native receipt at
  `0b150677bfff84e5d38407d81468988d00f40c4b`. The iPad Pro 13-inch M5
  simulator on iOS 26.5 shows two Seoul widgets reading 3° on the first
  Home Screen page. It uses unmeasured default type and the offline Seoul
  fixture. The [shared integration capture](#shared-integration-capture) records the later iPad outcomes.
- iOS reused the exact [#3315 sync simulator run](https://github.com/WizardFactory/TodayWeather/actions/runs/47422110025)
  and its [PNG originals and xcresult](https://github.com/WizardFactory/TodayWeather/actions/runs/47422110025/artifacts/15890922671).
  Xcode 26.6 built TodayWeather without code signing and ran iPhone 17 with
  iOS 26.5. The checkout was `d3e6b16d179292c1824bf316b339369994af5e60`,
  with integration parent `afdc4e251` and review parent `d0309f704`.
  Test windows injected the locale and served offline fixture responses.
  The original [earlier pilot](https://github.com/WizardFactory/TodayWeather/actions/runs/47415292630)
  remains attributable to its PR merge checkout `acb8d4f89`.
  The [`b6a26d76d` runtime pilot](https://github.com/WizardFactory/TodayWeather/actions/runs/47436302861)
  provides [44 original PNGs and test results](https://github.com/WizardFactory/TodayWeather/actions/runs/47436302861/artifacts/15897931939).
  All 44 local PNG hashes match the extraction inventory. The seven locales
  have native Madrid Hourly, warning, Air and menu captures. Startup samples
  cover the original five locales. The French and Spanish Madrid views use
  xxxLarge. Korean, English, Japanese, German and Brazilian Portuguese Madrid
  views use Large. The warning preview
  retains the offline issuer's English event copy. The selected expanded chart,
  regional scenes, startup slot checks and Canadian French widget render passed.
  The pilot failed its Air chart accessibility-tree assertion.
- [#3324](https://github.com/WizardFactory/TodayWeather/pull/3324) merged
  into integration at `d715ddf8cda61b4335d073a8e3a779f766f0336a`.
  The [tested iOS head](https://github.com/WizardFactory/TodayWeather/actions/runs/47479520318/artifacts/15917045068)
  is `4ee3fc5aed0d3154f547a6453e3ec5779d01a9c3`, with 62 required
  iPhone Simulator pilot cases passed. Both revisions have the same
  `ios/` Git tree `6704bf3a35dec602a3e5ac4649ca3142771dc740`.
  The three changed paths are under `web/`. This establishes iOS source
  equivalence for that pilot. Keep its artifacts attributed to the
  tested head and reuse the covered slots at the merge. The pilot's
  hosted WidgetKit captures and simulator tests leave real Home Screen
  placement and the shared seven-locale capture open.
  [Path comparison](https://github.com/WizardFactory/TodayWeather/compare/4ee3fc5aed0d3154f547a6453e3ec5779d01a9c3...d715ddf8cda61b4335d073a8e3a779f766f0336a)
- The iOS guide's 18 app-hosted pages from `d3e6b16d` and `b6a26d76`
  were then replaced by the same-named originals from the
  [`4ee3fc5a` pilot artifact](https://github.com/WizardFactory/TodayWeather/actions/runs/47479520318/artifacts/15917045068).
  The iOS app and widget sources at `4ee3fc5a` match `110f1691e`; only
  test and capture-tool files under `ios/` differ. Each replacement was
  extracted from the artifact's xcresult and matches the iOS owner's
  retained copy by SHA-256. The window size and Dynamic Type of each
  test case match the existing captions. Six originals are byte-identical
  to the earlier pages. The other twelve differ in run-time fixture dates
  and in the current numeric date and hour formats. Pages 1–10, 14–21
  were rebuilt, rendered and visually checked.
- The same 18 pages were then re-sourced at integration `fd1e4300`,
  the intended final revision at that time, from one dispatch of the same pilot,
  [run 47581705330, attempt 1](https://github.com/WizardFactory/TodayWeather/actions/runs/47581705330/artifacts/15959844796).
  All 13 `RegionalWeatherTests` cases passed. The run's only failure,
  `MatrixScreenshotTests/weatherPages(size:language:)`, failed the same
  way in [iOS release verification 47576452289](https://github.com/WizardFactory/TodayWeather/actions/runs/47576452289)
  at this revision and produces none of these pages. The release run's
  artifacts hold test results and chart comparisons but no attachments,
  so the pilot was dispatched once. Five originals (the four menus and
  the small widget) are byte-identical to the `4ee3fc5a` pages. The
  warning and air sheets differ only in run-time fixture times. The
  Weather pages also show the final Hourly fit, and the German page shows
  the `Orte` tab from #3361. All 18 were extracted from the xcresult,
  rebuilt into the guide, rendered and checked.
- [Regional diagram](../../../architecture/diagrams/regional-ux-2613.html)
  was regenerated with Archify 3.2.0. Showcase validation, delivery, strict
  artifact check and live Chromium interaction passed. The separate visual
  run covered both themes at 1440 x 900 and 2048 x 1320.
- The Android and iOS manuals use selected, visually screened fixture images
  and were rebuilt and visually checked (seven Android and 24 iOS pages). The
  27-page Web manual retains the five detailed regional journeys. The
  German default-size desktop and installed PWA images use the #3326
  build. The guide adds two larger-text PWA examples after the fix.
  PDF text, page count, screenshot paths and PNG hashes were checked.
  The [mobile catalog check](../../../../scripts/verification/mobile-catalogs.py)
  passed all seven shared catalogs, 328 keys and the 33 existing length
  budgets. This does not measure rendered native overlay slots. PDF page
  renders and raw test/Archify output are kept in the task's ignored evidence
  directory. Published manifest hashes correspond to the retained files.

## Final capture at `91bd5708`

[Run 47640986657](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657)
was the only full capture dispatched at the final integration
`91bd570830c9c35bbfc658f0b3df6289b320bb31`. All 21 device/locale receipts
record that source. The [store package](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15987811775)
holds 112 framed originals; the guides use the unframed raw originals
behind it. Each raw file was accepted only if three checks passed:
its receipt `capture.json` appears in the package's receipt list, the
receipt names the final SHA, and the file's SHA-256 equals the
receipt's `images` entry. The fixture hashes equal those of the
rehearsal captures at `fd1e4300` and `bf41a76c`. No guide image comes
from those rehearsals.

- **Android.** The [raw Pixel 8 originals](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15984543402)
  ([layout and font readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985215178))
  supply guide pages 1, 2, 5, 6 and 8–23, plus a new page 24. The
  emulator runs API 36 at 420 dpi, 1080 × 1920 px and font scale 1.0.
  - **Checks.** Korean hour labels are separated (#3351). The German
    tab reads `Orte` (#3361). Every Forecast widget hour label is
    complete in all seven languages, including Korean `오후 12시`
    (AND-HOME-KO-01, #3345). The Clock widget shows each sky condition
    whole on one line.
  - **New page 24.** It shows the es-ES Current Weather widget. That
    widget draws `Mayormente nublado` whole on two lines in smaller
    text, with a smaller sky icon. Its glyph run measures 31 px against
    36 px for `Mostly cloudy` in en-US.
  - **Chart legend.** The Hourly legend crosses a temperature point in
    the ko-KR, en-US, fr-FR, es-ES, de-DE and pt-BR originals; only
    ja-JP is clear. The Korean comparison original on page 1 shows the
    same overlap at the blue `4`.
  - **Widget cell height.** The launcher gives the widget cell one of
    two heights 2 px apart. The height varies by run and locale; in
    this run en-US and ja-JP got the shorter one. Widget content can
    therefore sit 1–4 px higher or lower between runs. Nothing is cut
    at either height.
- **Android Fold.** Page 4 cites
  [android-release run 47640893122](https://github.com/WizardFactory/TodayWeather/actions/runs/47640893122/artifacts/15984252634).
  Its `fold-api36` device suite passed in attempt 1 (job 146054924274)
  and carried into the successful attempt 2. Attempt 1 failed elsewhere
  before any test ran: a phone API 24 `adb install` timeout and a
  Gradle plugin download in one build job. The gestural
  `shell-fit/natural-main.png` is byte-identical to the `fd1e4300` and
  `ee364fd4` originals (SHA-256 `6b0d76e8…`).
- **AND-WIDGET-COND-01.** In the `fd1e4300` rehearsal capture
  (run 47576557662), the es-ES and pt-BR Current Weather widgets cut the
  server condition to `Mayormente nubl…` and `Predomínio de nu…`. That
  broke the place-name-only ellipsis rule.
  [#3370](https://github.com/WizardFactory/TodayWeather/pull/3370)
  draws a server condition or air-grade phrase whole or leaves it out,
  trying in turn:
  - one line;
  - two lines;
  - smaller text down to 10 sp;
  - less vertical card padding.

  If none fits, it omits the phrase and keeps the condition as the
  icon's accessibility description. `WidgetPhraseUnchangedTest` pins
  the layouts whose phrase already fit to their earlier rendering.
  [#3371](https://github.com/WizardFactory/TodayWeather/pull/3371)
  applies the same fit to the Current widget's opt-in yesterday row.
  The final capture keeps that option off. The final es-ES widget
  appears on page 24.
- **iOS.** All 14 Apple receipts were accepted: iOS 26.5, Xcode 26.6
  (17F113), Dynamic Type Large. Each set has four app scenes and the
  Home Screen with two widgets. This closes the Spanish and Brazilian
  Portuguese iPad rows that had no receipt at `110f1691e`. The iPhone
  ja-JP and iPad de-DE sets passed on attempt 2, after a weather popup
  following a launch stall. The iPad es-ES set recovered inside its job.

  | Locale | iPhone 17 Pro Max | iPad Pro 13-inch M5 |
  | --- | --- | --- |
  | ko-KR | 5 verified · [Raw 15985656861](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985656861) | 5 verified · [Raw 15985594218](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985594218) |
  | en-US | 5 verified · [Raw 15985425268](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985425268) | 5 verified · [Raw 15986553488](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15986553488) |
  | ja-JP | 5 verified (attempt 2) · [Raw 15987223183](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15987223183) | 5 verified · [Raw 15986510175](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15986510175) |
  | fr-FR | 5 verified · [Raw 15984328650](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15984328650) | 5 verified · [Raw 15984479743](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15984479743) |
  | es-ES | 5 verified · [Raw 15984248934](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15984248934) | 5 verified · [Raw 15986281900](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15986281900) |
  | de-DE | 5 verified · [Raw 15985805228](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985805228) | 5 verified (attempt 2) · [Raw 15987491979](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15987491979) |
  | pt-BR | 5 verified · [Raw 15985153340](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15985153340) | 5 verified · [Raw 15984788677](https://github.com/WizardFactory/TodayWeather/actions/runs/47640986657/artifacts/15984788677) |

  Guide pages 23–30 and 37 use these raw originals. The iOS app,
  WidgetKit and catalog sources are identical at `fd1e4300` and
  `91bd5708`. The pages show four Korean tabs and three tabs elsewhere,
  separated Korean hour labels (#3352) and the German `Orte` tab
  (#3361). The Hourly legend covers a temperature point in the en-US,
  fr-FR, es-ES, de-DE and pt-BR iPhone originals; ko-KR and ja-JP are
  clear.

## Approved shared capture at `110f1691e`

[Run 47503823735](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735)
was dispatched once from integration at
`110f1691eebf59b8fdf58f1d86b440febc8d943c`, tree
`8ca71db8153010d307c698875301bd36b8d2ebb9`. The coordinator's
capture target was 21 device/locale receipts and 112 genuine originals.
This run's intake verified 82 originals across 15 accepted device/locale
receipts. The [final capture](#final-capture-at-91bd5708) later supplied
all 21 receipts.

| Locale | iPhone 17 Pro Max | iPad Pro 13-inch M5 |
| --- | --- | --- |
| ko-KR | No accepted receipt · [Diagnostic 15926955169](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926955169) · [Layout 15926214197](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926214197) | No receipt in this run |
| en-US | 5 verified · [Raw 15927491271](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927491271) · [Layout 15927575832](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927575832) | 5 verified · [Raw 15927731938](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927731938) · [Layout 15928125171](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15928125171) |
| ja-JP | No accepted receipt · [Diagnostic 15927931767](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927931767) · [Layout 15928195827](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15928195827) | 5 verified · [Raw 15927232352](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927232352) · [Layout 15927421365](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927421365) |
| fr-FR | 5 verified · [Raw 15927867049](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927867049) · [Layout 15928046175](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15928046175) | 5 verified · [Raw 15926770344](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926770344) · [Layout 15926735472](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926735472) |
| es-ES | 5 verified · [Raw 15925888782](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15925888782) · [Layout 15925549606](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15925549606) | No receipt in this run |
| de-DE | 5 verified · [Raw 15927995082](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927995082) · [Layout 15927537357](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927537357) | No accepted receipt · [Diagnostic 15926579059](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926579059) · [Layout 15926479399](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926479399) |
| pt-BR | 5 verified · [Raw 15925444395](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15925444395) · [Layout 15926510618](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926510618) | No accepted receipt · [Diagnostic 15926692257](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926692257) |

- Android supplied all seven accepted receipts and 42 distinct original
  1080 × 1920 px files. The Pixel 8 emulator ran API 36 at 420 dpi with
  measured font scale 1.0, using the offline Seoul fixture. The layout
  observation **AND-HOME-KO-01** is a product finding. In
  `ko-KR/store-05-widgets.png`, the Forecast widget truncates the last
  hour to `오후 12…`; the Clock widget below shows `오후 12시`.
  The other six locales show complete hour labels in the original
  owner's visual review. The Korean truncation fails the
  [place-name-only ellipsis rule](../../../../specs/design-system.md#33-type-roles).
  The original stayed accepted as authentic, and the affected guide
  screenshot was marked for refresh after independent verification of
  the Android author's fix. Fixed by
  [#3345](https://github.com/WizardFactory/TodayWeather/pull/3345); the
  [final capture](#final-capture-at-91bd5708) shows every Korean
  Forecast hour, and guide page 5 uses it.
  [Raw and receipts 15926467204](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926467204) ·
  [Device and font 15926229188](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926229188)
  The interim [Android guide](../../../user/regional-ux/android/manual.pdf)
  then had 23 pages and used this capture for seven-locale Hourly and Home
  examples; those pages now come from the
  [final capture](#final-capture-at-91bd5708). All pages were rendered, visually reviewed and checked
  against their editable copy, source file hashes and embedded pixels.
  In that guide, the en-US Hourly image on page 9 showed the legend
  crossing the blue `39` label, and the source PNG and rendered page
  matched. Its pages 1 and 2 used the `ko-KR/store-01-compare.png` and
  `store-04-air.png` originals from this capture, and page 3 the Korean
  Tokyo menu original from the `e1927375` scenario supplement. Both
  revisions matched `f1da91e2` in Android app, core and resource sources
  except the #3345 widget renderer, which these screens do not use.
  Page 3 is carried forward unchanged; its comparison with `91bd5708` is
  in [Product equivalence to final integration `91bd5708`](#product-equivalence-to-final-integration-91bd5708).
- Defect **AND-HOURLY-KO-01**, fixed by
  [#3351](https://github.com/WizardFactory/TodayWeather/pull/3351) in
  integration `264023ef`: in the
  ko-KR app Hourly chart, adjacent hour labels overlapped. In
  `ko-KR/store-01-compare.png` and `store-02-hourly.png`, the `시` of
  `오후 9시` runs into the following `오전` at 1080 px width and font
  scale 1.0. The other six locales' labels (`21時`, `9 PM`, `21 h`,
  `21`, `21 Uhr`, `21`) keep visible gaps. The app chart sources are
  unchanged between `110f1691e` and `f1da91e2`, so that revision
  carries the same layout. Guide pages 1 and 8 showed this build until
  the final capture. The ko-KR iPhone Hourly chart had the same collision
  (**IOS-HOURLY-KO-01**, iOS guide page 23), fixed by
  [#3352](https://github.com/WizardFactory/TodayWeather/pull/3352).
  Android pages 1 and 8 and iOS page 23 now come from the
  [final capture](#final-capture-at-91bd5708), which shows both fixes.
- Accepted Apple rows capture the actual first Home Screen with two
  populated widgets and four distinct forecast app screens on iOS 26.5.
  Verified Apple device samples recorded Dynamic Type Large. The iPhone
  originals are 1320 × 2868 px and the iPad originals 2064 × 2752 px.
  In this run the Hourly chart legend overlapped a temperature marker
  in the es-ES and pt-BR iPhone originals, and the fr-FR iPhone original
  kept the earlier overlap between the legend and the blue point. The
  40-page interim
  [iOS guide](../../../user/regional-ux/ios/manual.pdf) refreshed selected
  examples and added French and Japanese iPad Home Screen examples. Its
  Hourly and Air pages 23–30 and 37 now come from the
  [final capture](#final-capture-at-91bd5708). The guide's last page shows Tokyo's official warning footer on the Weather view,
  reached by swiping, from the separate `ed119cc9` run.
  All pages were rendered, visually reviewed and checked for editable
  text, source hashes and embedded pixels.
- The ko-KR iPhone did not issue a receipt on its first attempt. The
  diagnostic shows the localized weather-load error and an empty
  Hourly title where XCTest expected 서울. The loopback server logged
  intended HTTP 200 for three GETs before writing their bodies. All
  three writes failed, and the simulator logged no response bytes and
  client cancellation near the 10-second weather request deadline.
  The diagnostic stays outside the verified-original count.
  [Diagnostic 15926955169](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926955169) ·
  [Setup logs 15926119972](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926119972)
- The ja-JP iPhone installed successfully, then hit the 45-second
  app-container lookup timeout before XCTest. The artifact has build
  and install logs.
  [Setup logs 15928111198](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15928111198)
- The pt-BR iPad first timed out during the gallery accessibility query.
  The interrupted export left no usable attachments. The built-in
  recovery then timed out on app installation without an accepted
  capture. The de-DE iPad timed out on the initial forecast chart
  accessibility query. Both rows stay
  outside the verified-original count.
  [PT first attempt 15927410430](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15927410430) ·
  [PT installation diagnostic 15926692257](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926692257) ·
  [DE chart diagnostic 15926579059](https://github.com/WizardFactory/TodayWeather/actions/runs/47503823735/artifacts/15926579059)

## Shared integration capture

The [#3318 shared run](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247)
used the clean `integration/2613-localization` commit
`4cfb175ce292276252cf31d1621427edc2fa4a24` with offline Seoul weather.
The run finished with a failing matrix overall. Eight device-locale sets
produced 41 distinct originals that match the native file and decoded-pixel
receipts. Five additional Apple sets produced 20 distinct app-only originals.

| Locale | Android Pixel 8 | iPhone 17 Pro Max | iPad Pro 13-inch M5 |
| --- | --- | --- | --- |
| ko-KR | Unattempted | App and Home Screen | App and Home Screen |
| en-US | App and both launcher pages | App and Home Screen | Logs only |
| ja-JP | Unattempted | App only | Logs only |
| fr-FR | Unattempted | App only | App only |
| es-ES | Launcher selector failure | App and Home Screen | App only |
| de-DE | Unattempted | App and Home Screen | App and Home Screen |
| pt-BR | Unattempted | App and Home Screen | App only |

The [Android job](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/job/145590845893)
produced six accepted en-US originals. The file and decoded-pixel SHA-256
hashes matched the exact-SHA native receipt for all six distinct files. The
Pixel 8 emulator reports Android 16/API 36 x86_64, 1080 × 1920 px, 420 dpi and
font scale 1.0. Its forecast has three tabs. On the first launcher page,
Forecast and Clock show Seoul and 37°F. On the second, Current shows 37°F
and Air shows AQI 50. [Raw PNGs and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921613770) ·
[Device settings](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921453485)

The same Android job reached es-ES at font scale 1.0. The launcher displayed
`Añadir a pantalla de inicio`, which the capture selector did not recognize.
The job published device settings for es-ES and stopped before running
ja-JP, de-DE, pt-BR, fr-FR and ko-KR. Earlier scenario and larger-text
captures retain their original sources.
The focused es-ES follow-up at `5c687815` exercised the native add and cancel
controls and captured both Home Screens. That set documents the capture
tool correction under its own revision. The Android es-ES row at
`4cfb175c` received no accepted originals; the later shared runs at
`110f1691e` and [`91bd5708`](#final-capture-at-91bd5708) supplied them. [Focused follow-up](https://github.com/WizardFactory/TodayWeather/actions/runs/47495841976/artifacts/15922019380)

The ko-KR iPad Pro 13-inch M5 simulator on iOS 26.5 and Xcode 26.6 (17F113)
produced five accepted 2064 × 2752 px originals at Dynamic Type Large.
The native receipt matches the file and decoded-pixel hashes, the four
tabs, the localized SpringBoard control `위젯 추가` and two Seoul widgets
that each show 3.3°. [Raw originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921917678) ·
[Dynamic Type readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921379844)

The ko-KR and en-US iPhone 17 Pro Max cases on iOS 26.5 produced five
accepted 1320 × 2868 px originals each at Dynamic Type Large. The Korean
app shows four tabs and both Seoul widgets show 3.3°. The English app
shows three tabs and both widgets show 37°. [Korean iPhone originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923093715) ·
[Korean readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923565151) ·
[English iPhone originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923063710) ·
[English readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923311272)

The ja-JP iPhone 17 Pro Max simulator on iOS 26.5 captured four distinct
1320 × 2868 px app originals at Dynamic Type Large. The shell observation
records three tabs for ソウル. SpringBoard remained in edit mode, so
this case supplies app evidence only. [App originals and diagnostic log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921249374) ·
[Dynamic Type readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921169447)

The fr-FR iPhone also produced four distinct app originals and records
three tabs for Séoul. The widget gallery's add-button assertion failed,
and the Dynamic Type readback timed out. [App originals and diagnostic log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921749186) ·
[Readback result](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922620127)
The fr-FR iPad recorded Dynamic Type Large and four app originals, including
the Air detail sheet with French controls. It encountered the same gallery
assertion. [iPad app originals and log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922024626) ·
[iPad readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923180445)

The pt-BR iPad produced four distinct app originals at Dynamic Type Large.
They show Seul and the forecast tabs Locais, Por hora and Por dia. XCTest
timed out while inspecting the Home Screen, so the set supplies app
evidence only. [App originals and diagnostic log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15921249672) ·
[Dynamic Type readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922450183)

The en-US iPad test did not export any originals. Its result bundle lacked
the metadata required to retrieve attachments. [Diagnostic logs](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922915583)
The ja-JP iPad built the test app, then timed out during simulator install.
Its artifact contains no app or Home Screen originals. [Build log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923121349)

The es-ES iPad produced four distinct app originals at Dynamic Type Large,
with Seúl and the three forecast tabs. Its final Home Screen observation
did not establish an accepted widget receipt. [App originals and diagnostic log](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922202993) ·
[Dynamic Type readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922307675)
The es-ES iPhone completed all five scenes at Dynamic Type Large and
provides the accepted Spanish Home Screen original. Both Seúl widgets
display 3,3° and the system control reads `Añadir widget`. [iPhone originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922927729) ·
[iPhone readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923052395)

The de-DE and pt-BR iPhone 17 Pro Max cases on iOS 26.5 produced five
accepted 1320 × 2868 px originals each at Dynamic Type Large. The file and
decoded-pixel hashes match both native receipts. Each shows three tabs and
two Home Screen widgets with 3,3°. The German system control reads
`Widget hinzufügen`, and the Brazilian Portuguese control reads
`Adicionar Widget`. The app and widgets display Seoul in German and
Seul in Brazilian Portuguese. [German originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922257539) ·
[German readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922242673) ·
[Brazilian Portuguese originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922353623) ·
[Brazilian Portuguese readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923076757)
The de-DE iPad also produced five accepted 2064 × 2752 px originals at
Dynamic Type Large. Its two Seoul widgets show 3,3° alongside the German
SpringBoard control `Widget hinzufügen`. [iPad originals and receipt](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15923400989) ·
[iPad readback](https://github.com/WizardFactory/TodayWeather/actions/runs/47493253247/artifacts/15922754525)

In the earlier integrated en-US Android Hourly original, the chart legend
overlaps the blue `39` point label. In the fr-FR iPhone Hourly original,
the legend swatch covers a blue temperature point. Both effects are
visible in the raw PNGs and match the earlier PDF render. Chart
readability at the affected points remains a fit limitation.
[Original Android Hourly](https://github.com/WizardFactory/TodayWeather/blob/5e62a6728c8c9661609a4fa360ed904ac449b0d2/docs/user/regional-ux/android/screenshots/integrated-android-en-US-02-hourly.png) ·
[Original French iPhone Hourly](https://github.com/WizardFactory/TodayWeather/blob/5e62a6728c8c9661609a4fa360ed904ac449b0d2/docs/user/regional-ux/ios/screenshots/integrated-iphone69-fr-FR-02-hourly.png)

Before #3342, the Web source and build inputs were identical between
`7a3062b887d3187930b7b3c1309e3aa3697f7ca7` and the shared capture commit.
The comparison covered `web/`, `packages/weather-core/`, root package
manifests, toolchain pins and shared action definitions. The
[pre-#3342 Web PDF](https://github.com/WizardFactory/TodayWeather/blob/308a71bd34061959d802d4025f185284c2461b36/docs/user/regional-ux/web/manual.pdf)
and the dated chart-overlap reproduction document that earlier build.

### Coverage of the earlier `4cfb175c` run

That shared capture provides iOS app examples for all seven locales and
accepted iOS Home Screen examples for five locales. The French and
Japanese Home Screen rows were incomplete in that run. The later
[`110f1691e` capture](#approved-shared-capture-at-110f1691e) adds both
Home Screen examples on iPad and completes Android across seven locales.
The [targeted scenario checks](#scenario-evidence-at-integration-60bd266d) use
the existing fixture suites. The smaller larger-text app and widget
suites below retain their own revisions. Live provider availability
remains outside the offline fixture results.

### German and Brazilian Portuguese interim checks

The [Web manual](../../../user/regional-ux/web/manual.pdf) and
[capture provenance](../../../user/regional-ux/web/provenance.json) record
the four screens first captured at the Web baseline `afdc4e251` and
recaptured at `f1da91e2`. On desktop and in the
installed Chromium PWA, all three forecast tabs stayed on one line and
their scroll widths matched their client widths at normal type.

| Locale | Offline example | Visible tabs | Native evidence available before integration |
| --- | --- | --- | --- |
| de-DE | Berlin, Sonnig | Stündlich, Täglich, Überblick | iOS Madrid pilot shows Stündlich, Wind und Böen and Amtliche Wetterwarnungen. Android API 24 recorded `8.11.` and `0,5 mm` in the forecast fixture. |
| pt-BR | São Paulo, Ensolarado | Por hora, Por dia, Resumo | iOS Madrid pilot shows Por hora, Vento e rajadas and Alertas meteorológicos oficiais. Android API 24 recorded Por hora and Por dia in region BR, with a 321 x 126 px Hourly hit box. |

At 390 CSS px the hourly metric controls wrapped onto two rows. The German
hour labels sat close together under the chart. The mobile and desktop
metric controls then showed English fallback wording in both locales,
before [#3342](#reviewed-web-regional-wording-and-request-locales-2026-12-05).

The [iOS Madrid pilot originals and slot measurements](https://github.com/WizardFactory/TodayWeather/actions/runs/47436302861/artifacts/15897931939)
are from `b6a26d76d`. Each locale has four app originals at 375 x 667 pt,
Large Dynamic Type. In both, the warning validity wraps to two lines.
The hourly tab and official-warning menu label each occupy one line.
The [iOS guide](../../../user/regional-ux/ios/manual.pdf) shows the
same Hourly and menu states from the pilot below, re-sourced at `fd1e4300`. That pilot lacked the startup chooser, actual
Home Screen captures and larger-type checks for those two locales. The
focused supplement below extends its coverage.

### Native larger-text checks, 2026-12-05

[#3327 iOS originals and geometry](https://github.com/WizardFactory/TodayWeather/actions/runs/47490649286/artifacts/15920394695)
use source `3c18568e478543d4449900d2da9afb535eeeecfd`, with shipping
iOS source matching `3a05f3ea`. Three focused test selectors passed,
including both German and Brazilian Portuguese menu arguments.
The [retained German menu frame](../../../user/regional-ux/ios/screenshots/de-DE-menu-xxxlarge.png)
shows five English values in the canonical German catalog. These are
`Theme setting`, `Light theme`, `Ad privacy choices`, `Privacy policy`
and `Terms of use`. The values match the baseline German catalog and
the imported shipping German resources at the tested revision and at
`50f7d96c`. See the [German source catalog](../../../../client/www/locales/de.json),
[iOS importer](../../../../ios/tools/import_client_assets.py) and
[shipping German resources](../../../../ios/Core/Sources/TWResources/Client/de.lproj/Localizable.strings).

Both menus at 375 x 667 pt xxxLarge expose all 14 fixture rows, with
a 375 x 561 pt viewport and 296 pt of scrolling. The German terms row
and its Brazilian Portuguese equivalent are visible at the end. On
Brazilian Portuguese first launch, the 269.33 x 62.67 pt current-location
button was initially below the fold. After 111 pt of scroll it is fully
visible with a one-line label. Accessibility activation reached the offline
permission double. The resulting dialog wraps Fechar over two lines and
Configurações over four. The [iOS guide](../../../user/regional-ux/ios/manual.pdf)
uses the original menu and scrolled startup captures.

The same iOS supplemental artifact reports fr-CA Classic widget content
on 158 x 158 pt and 338 x 158 pt app-hosted canvases at Large and xxxLarge.
In the full small canvas the AQI stays inside the frame and uses two lines
at Large and one at xxxLarge. The medium AQI uses one line, and the six
daily ranges use two lines at both sizes. An app-inset diagnostic reproduced
cropping outside the small canvas. These WidgetKit results use one locale
and host. Actual Home Screen geometry is covered separately.

The [#3328 Android originals and instrumentation](https://github.com/WizardFactory/TodayWeather/actions/runs/47488076455/artifacts/15918898945)
at `a60abbdd25aaad78a636dad192646030dc4c9bc5` record portrait
945 x 1680 px at 420 dpi, system font scale 1.3, API 36 Pixel 8, offline
Seoul, and exact per-app locale tags set with LocaleManager. All four
Hourly/Daily labels are one line without ellipsis, with 276 x 133 px
touch rectangles.

| Android locale | Hourly label and text width | Daily label and text width |
| --- | --- | --- |
| es-ES | Por hora, 142 px | Por día, 118 px |
| fr-FR | Par heure, 161 px | Par jour, 130 px |
| de-DE | Stündlich, 158 px | Täglich, 122 px |
| pt-BR | Por hora, 142 px | Por dia, 118 px |

The fr-FR Home Screen daily widget in that run cut off the first two
temperature ranges at the bottom of the card. The [#3329 exact launcher
artifact](https://github.com/WizardFactory/TodayWeather/actions/runs/47491050660/artifacts/15920199043)
at `91f9bda0e3c992fe1c18dbb128d9d83011f93ad8` shows the full ranges
at system font scales 1.0 and 1.3. At 1.3 the card is 838 x 394 px, and
Aujourd’hui 2/8° and Demain 4/11° are fully visible. The test image used
by the [Android manual](../../../user/regional-ux/android/manual.pdf)
is the 1.3 original. #3327 and #3329 are in integration at `50f7d96c`.
The [shared integration capture](#shared-integration-capture) records
which default-type cases have accepted originals.

### Web recapture at integration `f1da91e2`, 2026-12-05

The 14 Web guide pages first captured at `afdc4e251` were recaptured
from a clean, ad-free build of `f1da91e2`. That build has the same
`web/` and Weather Core trees as `1e3573df` and includes the #3326 and
#3342 chart, locale, request, state and catalog changes. Its browser
files differ from an `afdc4e251` build. The original named-capture
spec and the installed-PWA script ran under `scripts/web-e2e-offline.sh`
with the same offline fixtures, Node 22.23.3, npm 10.9.9, Playwright
1.63.0 and Chromium 1243. The PWA clock was pinned to the original
capture moments, which the page shows as its date. No weather provider
was contacted.

- 13 pages are byte-identical to the `afdc4e251` originals, so the
  guide keeps those files under the `f1da91e2` source.
- The Madrid warning detail differs only in the forecast behind the
  dialog, which sits 37 px further down. The dialog and sidebar
  match. An `afdc4e251` rebuild captured the same way produces the new
  image byte for byte, and seven runs gave identical bytes. The earlier
  frame therefore reflects that run's timing, not the source. The guide
  now uses the `f1da91e2` image.
- 24 of 25 spec cases passed. The US startup case captured its page and
  then failed the later Air details assertion after the shared
  `from=link` redirect (spec line 187), as the original runs did. The
  separate `1e3573df` check above verifies automatic opening on both
  shared entry forms. Both PWA runs passed in standalone mode with four
  and three tabs.
- Tab widths at 1280 and 390 CSS px match the original log for ko-KR,
  en-US, ja-JP, fr-FR and es-ES, with no overflow. The German and
  Brazilian Portuguese slot measurements come from `1e3573df`, which
  has the same Web sources.

The browser suites were rerun locally at `f1da91e2` the way the Web PR
workflow runs them, all inside `scripts/web-e2e-offline.sh`, with Chromium,
WebKit and Firefox. The offline proof passed.

| Command | Result |
| --- | --- |
| `npm run test:e2e` (ad-free build) | 245 of 246 passed; Chromium 227 + 1 failure, WebKit 9, Firefox 9 |
| `npm run test:e2e:ads` (ads fixture build) | 58 of 58 passed |
| `npx playwright test --grep @candidate` (ads fixture build) | 9 of 9 passed |

`regional-ux.spec.ts` (12), `regional-locales.spec.ts` (17), `i18n.spec.ts`
(17) and `ads-air-places.spec.ts` (19, plus 2 candidate cases) all passed.
The one failure is `clean-addresses.spec.ts:1073` (a service-worker salt
race outside the regional scope). It passed four of five isolated
reruns, and its failing line varied. The Web PR run for `1e3573df`, which has
the same Web, package, lockfile and Playwright inputs, passed all 246.
The PR workflow skips the candidate step for the ad-free release; the
real ads candidate build needs repository ad variables and was not built.

Korean Hourly labels use the 24-hour form `{hour}시`
([catalog](../../../../web/src/i18n/ko.ts)), not `오후 9시`. The minimum
gaps between adjacent label text bounds across all 32 Seoul demo labels
(negative would mean overlap) are:

| Viewport | 100% text | 130% text |
| --- | ---: | ---: |
| 390 × 844 CSS px | 15.78 px | 17.14 px |
| 320 × 700 CSS px | 5.78 px | 4.14 px |
| 1280 × 900 desktop | 31.50 px | 40.00 px |

No Korean label overlaps or wraps. The closest pair is `15시`–`18시`.
The base column, scaled with text size, keeps them apart. The
`dcb757e9` measured-width widening, which separated German labels, does
not engage for Korean because the widest label (31–40 px) is narrower
than the column. For comparison at 320 px and 130%, en-US has 11.14 px,
de-DE 5.69 px after widening, and ja-JP 1.14 px (43 px `15時` labels in
43.64 px columns, just below the widening threshold). These measurements
used a plain Chromium window with the app's text-size setting, not the
installed PWA, and offline demo weather.

### Web verification before the hourly chart fix, 2026-12-05

The original illustrated journeys retain Web capture SHA `afdc4e251b5ada92e598b81f6cb336781ea1a41f`.
The combined candidate Git tree is `9926afb69abe8bfc5eeed5298f3f580c3c594d45`.
The source comparison includes `web/`, Weather Core, the root npm manifests
and lockfile, Design Tokens, the PWA theme and precache generators, Vite CSP
inputs, the static preview route and headers in `infra/web/`, Playwright
configuration, and the KMA example used by the regional browser suite.
Those source inputs match. Rebuilds used Node 22.23.3, npm 10.9.9, the npm
lockfile and offline cache, unset ad variables and a fixed build time.
All 20 browser files, including the JS, CSS, HTML, service worker and
manifest, match both original capture output and the combined build
byte-for-byte. The fresh `release.json` files differ only in the `commit`
field, which records the supplied source ID. The combined build records
the Git tree ID there. The original capture metadata retains its original
build time.
The maintained regional UX suite passed 12 cases in Chromium on the
combined build with loopback fixtures.

The German and Brazilian Portuguese checks use the Web app's 130% text
size in desktop Chromium (1280 x 900) and the installed standalone PWA
(390 x 844 and 320 x 844). At all three
sizes in both locales, the three tab labels stay on one line. The tab
and metric controls remain inside the layout, all three forecast tabs
can be selected, and arrow-key selection moves focus to Wind & Gusts.
The metric controls use one row on desktop and three on the two PWA widths.
The longest control wraps to two lines at 320 CSS px.

| Locale | Minimum adjacent hour-label gap at 130% on desktop | PWA at 390 CSS px | PWA at 320 CSS px | Original PWA chart at 320 CSS px |
| --- | ---: | ---: | ---: | --- |
| de-DE | 25.28 px | -2.92 px | -15.92 px | [Berlin chart](de-DE-pwa-320-1.3-chart.png) |
| pt-BR | 46.14 px | 19.89 px | 6.56 px | [São Paulo chart](pt-BR-pwa-320-1.3-chart.png) |

Negative gaps mean adjacent text bounds overlap. The German labels
overlapped in the narrow PWA before the fix. The chart samples use the selected
Weather metric and offline localized conditions. This check covers the app's
text-size setting in Chromium. Browser zoom, other engines and live
provider behaviour remain unverified in this pass.

### Web verification after the hourly chart fix, 2026-12-05

[#3326](https://github.com/WizardFactory/TodayWeather/pull/3326) was checked
at `dcb757e9a61ed9b9808c6155d4f8a93fb2fe3b86` and merged into integration
as `7a3062b887d3187930b7b3c1309e3aa3697f7ca7`. Both have Git tree
`450aded4bb48ee6af0a19070624d1a944753aaf3`. One local Chromium batch on
the clean, exact ad-free build captured the replacement German desktop
(1280 x 900) and installed PWA (390 x 844) at 100% app text. The original
Portuguese default-size images remain valid. Their desktop and 390 CSS px
chart spacing and text size matched before and after the change.

The Web owner's measured build and the exact reviewed build have identical
browser assets. The two large-text pages reuse original installed PWA
captures from that measurement. The Chromium fixture used the Weather
metric at 130% app text, with Berlin and São Paulo held constant.

| Locale | Minimum adjacent hour-label gap on desktop | PWA at 390 CSS px | PWA at 320 CSS px | Result at 320 CSS px |
| --- | ---: | ---: | ---: | --- |
| de-DE | 25.28 px | 5.78 px | 5.78 px | [End-key capture at #3326](https://github.com/WizardFactory/TodayWeather/blob/42c31ee0777975bc0b52bab30996e2118e0d32ed/docs/user/regional-ux/web/screenshots/de-DE-large-type-hourly.png) |
| pt-BR | 46.14 px | 19.89 px | 6.88 px | [São Paulo chart at #3326](https://github.com/WizardFactory/TodayWeather/blob/42c31ee0777975bc0b52bab30996e2118e0d32ed/docs/user/regional-ux/web/screenshots/pt-BR-large-type-hourly.png) |

Forecast tab navigation and metric keyboard selection passed at all three
widths for both locales. In the 320 CSS px German PWA, pressing End
scrolls the chart to show the last hour completely. The
[exact-head Web job](https://github.com/WizardFactory/TodayWeather/actions/runs/47484188863/job/145561907128)
also passed the hosted browser checks. The previous captures and
measurements above preserve the reproduction.

### Reviewed Web regional wording and request locales, 2026-12-05

[#3342](https://github.com/WizardFactory/TodayWeather/pull/3342) at
`1e3573df0b54dbe98b4c9b4b2b4584ee1eb814e4` addresses the non-Korean English
fallback on regional controls and preserves the managed region in
outgoing locale headers. The capture build and the clean ad-free build
at that commit share every browser file except `release.json`. It merged
as `92ee73fd27a75d42592d68ce55d511848c0a3ac2` with the same `web/`
tree and build inputs. The intervening changes affect Android capture and
workflow files. Both desktop
and installed Chromium show the translated Japanese, French, Spanish,
German and Brazilian Portuguese controls. The historical Web fallback
described above preceded this fix. The five existing English values in
the separate German iOS catalog remain as documented under native larger text.

The guide updates ten default desktop and installed PWA examples, two
320 × 844 installed PWA examples at 130% app text and the Paris warning.
The German and Brazilian Portuguese hourly labels show minimum adjacent
gaps of 5.78 and 6.88 CSS px. After End in the German chart, the focused
last hour `14Uhr` spans x=203.61 to 259.39 CSS px inside the chart's
x=42.59 to 262.59 CSS px bounds. The Paris warning shows the localized
title, source and close controls alongside the original Météo-France
bulletin text. The English Madrid example stays as captured.

The browser logs for the five replaced locale pairs show their full
regional tags on weather and warning requests. Korean and US English
desktop and installed controls were pixel-identical before and after the
fix under the held fixtures. The existing Mexico City and Santiago pages
retain their English-rendered samples. The transport verification covers
`en-MX` and `en-CL` with the actual server locale resolver and offline
fixtures. Independent verification on the exact Web commit passed
17 Chromium cases and 11 unit cases.
