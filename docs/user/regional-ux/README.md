# Regional forecasts in TodayWeather

| Surface | Illustrated guide | Editable source | Capture revision |
| --- | --- | --- | --- |
| Web desktop and installed PWA | [PDF](web/manual.pdf) | [JSON](web/manual.json) | Baseline `afdc4e251` and #3326 hourly-chart fix `dcb757e9` |
| Android | [PDF](android/manual.pdf) | [JSON](android/manual.json) | Feature `ee364fd46`, preparation `8cbb33d7`, larger-text widget `91f9bda0` and integrated en-US `4cfb175c` |
| iOS | [PDF](ios/manual.pdf) | [JSON](ios/manual.json) | Sync build `d3e6b16d`, runtime pilot `b6a26d76`, Korean preparation `f7f5670a` and `8cbb33d7`, larger-text checks `3c18568e`, and integrated captures `4cfb175c` |

A device set to Korea retains Air alongside the other tabs. Elsewhere, open
air information from the forecast when available. Change the viewed city
to see its forecast, relevant indicators and official warning source.
The device region still controls which tabs you see.

Screens show real app controls with offline sample data. The PWA screens show
the installed app in a Chromium standalone window. Some new regional
labels still use their English fallback in the Japanese, French, Spanish,
German and Brazilian Portuguese Web UI. The native guides illustrate the
recorded candidate builds. The iOS
Madrid warning uses sample English agency text alongside localized controls
and dates. The Canadian French iOS widget uses a hosted WidgetKit view.
Korean widget examples come from the iPhone and iPad simulators and the
Android emulator Home Screens. The integrated en-US Android pages include both emulator
Home Screens and the hourly, daily and air-quality views.
The Web guide shows the larger-text hourly chart in German and Brazilian
Portuguese after the chart label spacing fix.
See the [scenario evidence and remaining verification](../../evidence/tasks/3313-regional-ux/README.md).

Each platform directory contains the PDF, editable JSON, the screenshots
referenced by that JSON, and a capture manifest. Rebuild with the installed
screenshot-manual skill's `build_manual.py manual.json manual.pdf`, then use
`render_pages.py manual.pdf <output-directory>` to verify every page.
