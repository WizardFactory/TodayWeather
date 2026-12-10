# Physical-device verification map (TodayWeather mobile)

Maintained feature map for `.agents/skills/verify-mobile-device/`. Read this index before running a physical-device smoke check, then follow the matching feature recipe against the canonical policy in [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md).

## Baseline preconditions

- Explicit operator authorization for the physical-device run and selected tier (**Tier A** PR/Debug or **Tier B** Release Candidate).
- Operator exclusion list (`~/.agents/device-testing.md` when present) checked; excluded devices strictly untouched.
- Scoped local evidence directory created under ignored `reports/mobile-smoke/<YYYY-MM-DD>-<scope>/` (`$OUT`).
- Android doctor (`adb -s "$ANDROID_SERIAL"`) and/or iOS doctor (`xcrun devicectl --device "$IOS_UDID"`) passed with expected version/build identity and baseline settings saved (`font-scale-before.txt`, `crash-files-before.txt`).
- Never click real or test ads; never run uninstall/clear/reset commands without explicit per-action operator approval.

## Driving conventions

- Pass `-s "$ANDROID_SERIAL"` on every Android `adb` command and `--device "$IOS_UDID"` on every iOS `devicectl` command.
- Visually inspect every captured screenshot before marking a UI expectation `PASS`.
- Record the scenario ID (`SMK-01`–`SMK-09`, `OPT-01`–`OPT-02`), execution mode (`CLI` vs `Guided manual`), observed outcome, and evidence file path inside `$OUT/`.
- Restore every temporary device or app setting (`font_scale`, locale, theme, units, temporary place, temporary alarm) in cleanup without deleting `$OUT/`.

## Proof and skip reporting

- UI proof requires a visual screenshot (`screencap -p` on Android; `devicectl device capture screenshot` on iOS) plus verified observed state, not merely a zero exit code.
- Stability proof requires reading the post-run crash buffer (`logcat -d -b crash` on Android; `systemCrashLogs` diff on iOS).
- Report unexecuted iOS interactive steps honestly as `MANUAL_REQUIRED`; report missing prerequisites as `BLOCKED` and out-of-scope tier checks as `N/A`. Never substitute emulator/simulator results for physical-device proof.

## Coverage boundary

- **Covered:** native Android (`android/`) and native iOS (`ios/`) phone builds across `S01`–`S12`, bottom tab bar, `2.2.0+` banner/App Open layout, home-screen widgets, scoped `S09` notifications, and crash-log/hygiene checks.
- **Optional (`OPT`):** deep links (`OPT-01`) and share sheet hand-offs (`OPT-02`), covered when a PR touches linking or sharing.
- **Explicitly unmapped / out of scope:** Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`, blocked on Watch provisioning profiles), automated physical-device XCUITest driving (separate future issue), and historical Cordova/TodayAir clients.

## Features

- [Startup and places](./startup-and-places.md) (`SMK-01`, `SMK-02` — `S01`, `S02`): preflight, install identity, cold launch, onboarding/saved places, and Tier B upgrade state preservation.
- [Weather and air](./weather-and-air.md) (`SMK-03` — `S03`, `S04`, `S05`): live forecast loading, hourly/daily charts, yesterday comparison, air quality details, and pull-to-refresh.
- [Navigation and ads](./navigation-and-ads.md) (`SMK-04`, `SMK-05` — bottom bar, `BA-1`–`BA-12`, `PR-1`–`PR-5`): 4-tab switching, font-scale/locale adaptation, fixed/floating banner non-overlap, and App Open return.
- [Settings and locales](./settings-and-locales.md) (`SMK-06`, `SMK-07` — `S06`–`S08`, `S10`–`S12`): side menu, Korea-only warnings/nationwide pages without banner, units, themes, and restoration.
- [Widgets, notifications, and lifecycle](./widget-and-lifecycle.md) (`SMK-08`, `SMK-09`, `OPT-01`, `OPT-02` — `S09`, widgets, stability): home widget refresh/tap, scoped live alarm verification, crash logs, optional link/share checks, restoration, and workspace hygiene.
