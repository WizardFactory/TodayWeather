# Physical-device verification map (TodayWeather mobile)

Maintained feature map for `.agents/skills/verify-mobile-device/`. Read [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md) for canonical tier, push-safety, and status rules, and run deterministic CLI steps via [`scripts/mobile_smoke.py`](../scripts/mobile_smoke.py) (`SMOKE=".agents/skills/verify-mobile-device/scripts/mobile_smoke.py"`, invoked as `python3 "$SMOKE" ...`).

## Conventions

- Run `discover` → `doctor` → `build-inputs` → `launch` via `mobile_smoke.py` before driving interactive UI steps.
- Visually inspect every captured PNG before marking a UI scenario `PASS`.
- Drive Android UI with `adb -s "$ANDROID_SERIAL"` (`screencap`-guided coordinates if OEM `uiautomator dump` stalls); for iOS follow [WebDriverAgent control](../../../../docs/operations/mobile-device-smoke.md#iphone-xr-control-with-webdriveragent) first. The guided steps in each feature recipe describe the same UI journey. Reserve manual handoff for steps that still need the operator.
- Never click ads; never run destructive uninstall/clear/reset commands without explicit per-action approval; restore every temporary setting in `SMK-09`.
- Out of scope: Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`), unattended physical-device XCUITest suites, and historical Cordova/TodayAir clients.

## Features

- [Startup and places](./startup-and-places.md) (`SMK-01`, `SMK-02` — `S01`, `S02`): build-inputs, quiescent cold launch, onboarding/saved places, and Tier B upgrade state preservation.
- [Weather and air](./weather-and-air.md) (`SMK-03` — `S03`, `S04`, `S05`): live forecast loading, hourly/daily horizontal chart scroll, yesterday comparison, air quality details, and pull-to-refresh.
- [Navigation and ads](./navigation-and-ads.md) (`SMK-04`, `SMK-05` — bottom bar, `BA-1`–`BA-12`, `PR-1`–`PR-5`): 4-tab switching, `font-scale` / Dynamic Type & locale adaptation, fixed/floating banner non-overlap, and App Open return.
- [Settings and locales](./settings-and-locales.md) (`SMK-06`, `SMK-07` — `S06`–`S08`, `S10`–`S12`): side menu, Korea-only warnings/nationwide pages without banner, units, themes, and restoration.
- [Widgets, notifications, and lifecycle](./widget-and-lifecycle.md) (`SMK-08`, `SMK-09`, `OPT-01`, `OPT-02` — `S09`, widgets, stability): home widget refresh/tap, scoped live alarm verification, crash/ANR buffers, optional link/share checks, restoration, and hygiene.
