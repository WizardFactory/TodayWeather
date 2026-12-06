# Regional forecasts in TodayWeather

| Surface | Illustrated guide | Editable source | Capture revision |
| --- | --- | --- | --- |
| Web desktop and installed PWA | [PDF](web/manual.pdf) | [JSON](web/manual.json) | Integration `f1da91e2` recapture of the `afdc4e251` baseline pages and reviewed regional-language build `1e3573df` |
| Android | [PDF](android/manual.pdf) | [JSON](android/manual.json) | Final seven-locale capture and Fold shell at `91bd5708`, larger-text widget `91f9bda0` and Korean Tokyo menu `e1927375` |
| iOS | [PDF](ios/manual.pdf) | [JSON](ios/manual.json) | Final capture `91bd5708` for Hourly and Air; pilot `fd1e4300` and Korean Tokyo footer `ed119cc9`, identical in iOS product sources; larger-text checks `3c18568e` and Home Screen widgets from `4cfb175c` and `110f1691e`, carried forward by equivalence |

A device set to Korea retains Air alongside the other tabs. Elsewhere, open
air information from the forecast when available. Change the viewed city
to see its forecast, relevant indicators and official warning source.
The device region still controls which tabs you see.

Screens show real app controls with offline sample data. The PWA screens show
the installed app in a Chromium standalone window. The reviewed Web
captures show the translated regional controls in Japanese, French,
Spanish, German and Brazilian Portuguese. The native guides illustrate the
recorded candidate builds. The iOS
Madrid warning uses sample English agency text alongside localized controls
and dates. The Canadian French iOS widget uses a hosted WidgetKit view.
The iOS guide includes integrated app views in all seven languages and
Home Screen widgets in all seven across the two shared runs. Its last
page shows the Tokyo official warning link above the tab bar in Korean. The Android
guide includes Hourly and Home
Screen examples in all seven languages from the final capture.
It shows both widget pages for Korean and US English and a Spanish
Current Weather widget. Widgets show the sky condition whole or leave
it out; they never cut it short.
The Web guide shows the larger-text hourly chart in German and Brazilian
Portuguese after the chart label spacing fix.
See the [scenario evidence and remaining verification](../../evidence/tasks/3313-regional-ux/README.md).

Each platform directory contains the PDF, editable JSON, the screenshots
referenced by that JSON, and a capture manifest. Rebuild with the installed
screenshot-manual skill's `build_manual.py manual.json manual.pdf`, then use
`render_pages.py manual.pdf <output-directory>` to verify every page.
