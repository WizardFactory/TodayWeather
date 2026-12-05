# #3313 regional UX verification

**Status, 2026-12-05:** Work candidate. Initial integration baseline
`afdc4e251b5ada92e598b81f6cb336781ea1a41f`. The shared native capture used
`4cfb175ce292276252cf31d1621427edc2fa4a24`. Earlier scenario and larger-text
screens retain their original source revisions.

[SC-1 through SC-8](../../../../specs/issue-2613-regional-ux.md#7-user-scenarios-sc-1sc-8) ·
[Manuals](../../../user/regional-ux/README.md) ·
[Localization key handoff and slot measurements](../../../rewrite/regional-ux-localization.md)

| Scenario | Web evidence | Android evidence | iOS evidence |
| --- | --- | --- | --- |
| SC-1 | Four Korean tabs, Korean menu, Seoul Air and Tokyo keeps Air, JMA footer and city-centered map. | API 36 Seoul four-tab shell, menu and Air. Korean abroad PNG pending. | Korean device showing Tokyo with four tabs and Air selected. Korean iPhone and iPad preparation captures also show four tabs for Seoul in both Hourly and Air. |
| SC-2 | Three tabs across en-US, ja-JP, fr-FR and es-ES in desktop and installed PWA layouts. Stored Air opens Hourly, is omitted from the chooser and stays stored. Direct/shared Air routes redirect to Hourly and retain the link marker. The detail opens automatically with eligible air data and stays closed when both observation and coordinate forecast data are absent. Automatic opening with forecast data alone remains unverified. | The shared capture records the three-tab en-US shell on API 36. The API 24 runtime test records tab labels for en-US and ja-JP. The API 36 supplement measures es-ES, fr-FR, de-DE and pt-BR at 1.3. The other integrated locale and persisted-startup pictures remain open. | The shared capture records three tabs in all six non-Korean locales. A separate crossed-city test exercises the saved Air preference, and the exact-source pilot shows the corrected Japanese startup guide. |
| SC-3 | Madrid AEMET fixture, detail and expiry of the detail, banner and daily marker. Switching from Madrid to London rejects a delayed result. Paris Météo-France detail retains issuer French and clears when the source becomes stale, with `endsAt` omitted. | Instrumented fixture warning color, expiry and detail tests. Matching images and final rerun pending. | The Madrid AEMET fixture shows localized controls and dates. The pilot also exercises expiry and a late response from a previous city. Paris warning UI and final rerun pending. |
| SC-4 | JMA, AEMET and Met Office target attributes, signed coordinates and map root checked. Footer reappears after expiry. | Korean menu and JVM/device handoff checks. International location cases pending. | Madrid official portal and wind map rows in menu. Final mixed locale and country sweep pending. |
| SC-5 | Tokyo WBGT, wind pills and units. Berlin CAMS 85 grains/m³, attribution and stale-pollen omission. Google UTC date is asserted separately. | JVM presentation evidence. Matching pollen, wind and WBGT device images pending. | Tokyo Wind & Gusts at xxxLarge and Madrid expanded Hourly with 8,5 m/s in fr-CA. CAMS and Google adapter evidence. Representative pollen provider views are pending. |
| SC-6 | Tokyo forecast-only OpenWeather sheet, distinct station/model rows tested separately, and Escape restores focus. An en-MX Mexico City journey opens the AQI 135 chip, shows station and forecast groups, restores focus, and omits the chip after both feeds are removed. | Instrumented distinct air rows, with exact AQI journey and missing data variants pending. | Tokyo forecast-only sheet in the sync simulator. Exact Mexico City/Santiago elevated-AQI and missing-data variants remain pending. |
| SC-7 | Sydney coordinate UV window and separate Daily range with 65% and 0.47 in sample. The Santiago case verifies no nighttime UV chip and a 3–22°C range with 65% and 12 mm of rain. | JVM range/precipitation presentation evidence. Sydney and Santiago on-device journeys pending. | The sync simulator checked Madrid daily metrics with missing temperature ranges. Sydney and Santiago UI journeys remain pending. |
| SC-8 | Arrow-key selection, focus restoration, regional Wind control height >=44 CSS px, and axe scoped to Hourly. At 130% app text size, German and Brazilian Portuguese forecast tabs and metric controls fit. After #3326 the hourly labels also stay separated at both narrow PWA widths. | Phone split/rotation, Fold and Tablet. API 24 recorded native tab bounds and a French Canadian widget label at enlarged type. The #3329 Android Launcher case shows the full fr-FR daily ranges at 1.3. Spoken TalkBack is pending. | The later exact iPhone pilot passed the Air accessibility-tree case for seven languages. #3327 adds xxxLarge German and Brazilian Portuguese menu and startup evidence. The fr-CA widget results are hosted WidgetKit. The shared run includes iPad portrait originals at Dynamic Type Large. Spoken VoiceOver and integrated iPad split-window evidence remain open. |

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
  Add Widget control. The manual uses `raw/store-05-widgets.png`.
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
`4cfb175c` still has no accepted originals. [Focused follow-up](https://github.com/WizardFactory/TodayWeather/actions/runs/47495841976/artifacts/15922019380)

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

In the integrated en-US Android Hourly original, the chart legend overlaps
the blue `39` point label. In the fr-FR iPhone Hourly original, the legend
swatch covers a blue temperature point. Both effects are visible in the
raw PNGs and match the PDF render. These captures demonstrate the
forecast state and locale. Chart readability at the affected points
remains a fit limitation.

Before #3342, the Web source and build inputs were identical between
`7a3062b887d3187930b7b3c1309e3aa3697f7ca7` and the shared capture commit.
The comparison covered `web/`, `packages/weather-core/`, root package
manifests, toolchain pins and shared action definitions. The
[pre-#3342 Web PDF](https://github.com/WizardFactory/TodayWeather/blob/308a71bd34061959d802d4025f185284c2461b36/docs/user/regional-ux/web/manual.pdf)
and the dated chart-overlap reproduction document that earlier build.

### Remaining integration checks

The shared capture provides iOS app examples for all seven locales and
accepted iOS Home Screen examples for five locales. The French and
Japanese Home Screen rows still need accepted originals. The Apple
device-level gaps and six incomplete Android rows are listed above.
The smaller, larger-text app and widget suites below retain their own
revisions. Wider type coverage and the native warning, pollen and AQI
cases listed in the scenario matrix remain open. Real warning-provider
availability remains unverified.

### German and Brazilian Portuguese interim checks

The [Web manual](../../../user/regional-ux/web/manual.pdf) and
[capture provenance](../../../user/regional-ux/web/provenance.json) record
the four screens from the Web baseline `afdc4e251`. On desktop and in the
installed Chromium PWA, all three forecast tabs stayed on one line and
their scroll widths matched their client widths at normal type.

| Locale | Offline example | Visible tabs | Native evidence available before integration |
| --- | --- | --- | --- |
| de-DE | Berlin, Sonnig | Stündlich, Täglich, Überblick | iOS Madrid pilot shows Stündlich, Wind und Böen and Amtliche Wetterwarnungen. Android API 24 recorded `8.11.` and `0,5 mm` in the forecast fixture. |
| pt-BR | São Paulo, Ensolarado | Por hora, Por dia, Resumo | iOS Madrid pilot shows Por hora, Vento e rajadas and Alertas meteorológicos oficiais. Android API 24 recorded Por hora and Por dia in region BR, with a 321 x 126 px Hourly hit box. |

At 390 CSS px the hourly metric controls wrap onto two rows. The German
hour labels sit close together under the chart. The mobile and desktop
metric controls still show English fallback wording in both locales.

The [iOS Madrid pilot originals and slot measurements](https://github.com/WizardFactory/TodayWeather/actions/runs/47436302861/artifacts/15897931939)
are from `b6a26d76d`. Each locale has four app originals at 375 x 667 pt,
Large Dynamic Type. In both, the warning validity wraps to two lines.
The hourly tab and official-warning menu label each occupy one line.
The [iOS guide](../../../user/regional-ux/ios/manual.pdf) includes the
Hourly and menu states. That pilot lacked the startup chooser, actual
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
