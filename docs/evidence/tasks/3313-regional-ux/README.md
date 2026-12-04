# #3313 regional UX verification

**Status, 2026-12-04:** Work candidate. Initial integration baseline
`afdc4e251b5ada92e598b81f6cb336781ea1a41f`. Native screenshots below are
interim and have their own source revisions. Final signoff requires rechecking
against the integration commit that contains the regional UX and locale
runtime for all three clients.

[SC-1 through SC-8](../../../../specs/issue-2613-regional-ux.md#7-user-scenarios-sc-1sc-8) ·
[Manuals](../../../user/regional-ux/README.md) ·
[Localization key handoff and slot measurements](../../../rewrite/regional-ux-localization.md)

| Scenario | Web at baseline | Android interim | iOS interim |
| --- | --- | --- | --- |
| SC-1 | Four Korean tabs, Korean menu, Seoul Air and Tokyo keeps Air, JMA footer and city-centered map. | API 36 Seoul four-tab shell, menu and Air. Korean abroad PNG pending. | Korean device showing Tokyo with four tabs and Air selected. Seoul journey pending. |
| SC-2 | Three tabs across en-US, ja-JP, fr-FR and es-ES in desktop and installed PWA layouts. Stored Air opens Hourly, is omitted from the chooser and stays stored. Direct/shared Air routes redirect with the link marker and appropriate detail. | English three-tab image has no recorded raw tag. JVM/device settings checks support filtering. Exact locale and persisted-startup captures pending. | en-US and language-only ja menu, Hourly fallback in pilot. Exact ja-JP runtime was checked as locale logic only. fr-FR and es-ES images pending. |
| SC-3 | Madrid AEMET fixture, detail and expiry of the detail, banner and daily marker. Switching from Madrid to London rejects a delayed result. Paris warning UI evidence pending. | Instrumented fixture warning color, expiry and detail tests. Matching images and final rerun pending. | Madrid warning detail and expiry in the pilot. Paris warning UI and final rerun pending. |
| SC-4 | JMA, AEMET and Met Office target attributes, signed coordinates and map root checked. Footer reappears after expiry. | Korean menu and JVM/device handoff checks. International location cases pending. | Madrid official portal and wind map rows in menu. Final mixed locale and country sweep pending. |
| SC-5 | Tokyo WBGT, wind pills and units. Berlin CAMS 85 grains/m³, attribution and stale-pollen omission. Google UTC date is asserted separately. | JVM presentation evidence. Matching pollen, wind and WBGT device images pending. | Tokyo Wind & Gusts at xxxLarge. CAMS and Google adapter evidence; representative provider views pending. |
| SC-6 | Tokyo forecast-only OpenWeather sheet, distinct station/model rows tested separately, and Escape restores focus. Mexico City/Santiago elevated-AQI journey pending. | Instrumented distinct air rows, with exact AQI journey and missing data variants pending. | Forecast sheet pilot in Tokyo. Mexico City/Santiago elevated-AQI journey pending. |
| SC-7 | Sydney coordinate UV window and separate Daily range with 65% and 0.47 in sample. Night-only UV and Santiago metric rain journey pending. | JVM range/precipitation presentation evidence. Sydney and Santiago on-device journeys pending. | UV unit-level coverage; Sydney and Santiago UI journeys pending. |
| SC-8 | Arrow-key selection, focus restoration, regional Wind control height >=44 CSS px, and axe scoped to Hourly. Browser viewport sizes are 1280 x 900 and 390 x 844 for locale tabs. | Phone split/rotation, Fold and Tablet. Tests assert 48 dp targets and tab selection. Spoken TalkBack pending. | iPhone and simulated fold sizes, larger text, target bounds and no overlap assertions. Spoken VoiceOver and final iPad runtime evidence pending. |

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
  The localized forecast-only variant omits the station and its direct Air
  dialog expectation fails in that setup. The maintained test with eligible
  air data passes. The [ads sandbox](../../../../web/e2e/ads-air-places.spec.ts)
  separately passed all 19 cases including absence of script requests and ad
  pushes on international shared Air redirects.
- Android reused the originals from
  [run 47411372133, attempt 2](https://github.com/WizardFactory/TodayWeather/actions/runs/47411372133/attempts/2),
  specifically Debug and instrumentation on Java 17 and API 36,
  `ee364fd4619e27895762c57601664a3d647098f1`. Pixel 8, Pixel Fold and Pixel
  Tablet were exercised with offline Seoul data and synthetic shell state.
  [The store capture Korean smoke](https://github.com/WizardFactory/TodayWeather/actions/runs/47420625400)
  came from a separate feature head `a9ce122ed`. The French preview failed
  localization/capture checks at `23fa55ff5). These runs establish no final
  multi-locale fit result.
- iOS reused [run 47415292630](https://github.com/WizardFactory/TodayWeather/actions/runs/47415292630)
  and its [original xcresult and attachment inventory](https://github.com/WizardFactory/TodayWeather/actions/runs/47415292630/artifacts/15885841001).
  Xcode 26.6 built a simulator configuration without code signing; iPhone 17
  ran iOS 26.5. The actual checkout was PR merge
  `acb8d4f89d4934c155aa3075d61dc0f3e570ee44`, feature parent `c37847301`
  and integration parent `07da5c7e2`. Test windows injected the locale
  and served offline fixture responses. PR #3315's catalog-sync candidate
  and the seven-language runtime require a fresh integrated check. The
  [pre-sync follow-up](https://github.com/WizardFactory/TodayWeather/actions/runs/47419881872)
  preserves the later gas-unit and row-expiry evidence separately.
- [Regional diagram](../../../architecture/diagrams/regional-ux-2613.html)
  was regenerated with Archify 3.2.0. Showcase validation, delivery, strict
  artifact check and live Chromium interaction passed. The separate visual
  run covered both themes at 1440 x 900 and 2048 x 1320.
- The manuals use selected, visually screened fixture images. All 29 pages
  (19 Web, four Android, six iOS) were rendered and visually inspected.
  PDF text, page count, screenshot paths and PNG hashes were checked.
  The [mobile catalog check](../../../../scripts/verification/mobile-catalogs.py)
  passed all seven shared catalogs, 328 keys and the 33 existing length
  budgets. This does not measure rendered native overlay slots. PDF page
  renders and raw test/Archify output are kept in the task's ignored evidence
  directory. Published manifest hashes correspond to the retained files.

## Final integration check

Use one shared capture run per native platform and exact integrated build.
The Android and iOS owners supply the native scenario and fit evidence.
Reuse the capture owner's original screenshots as applicable. Capture missing
scenario-specific states in the same verification lane. Before updating the
manual manifests, check the exact product revision, raw locale, resolved
region, viewport/type settings, city, fixture state and observed result.
Re-run the relevant browser checks against integrated Web inputs, or
document source/build-input equivalence with the baseline. Rebuild and render
each changed PDF. Record the exact head/base and verification results for
independent PR review. The evidence here is offline fixture verification.
The installed PWA check used local fixtures. Real warning-provider
availability remains unverified.
