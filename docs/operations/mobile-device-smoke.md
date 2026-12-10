# Mobile physical-device smoke test guideline (Android & iOS)

Single source of truth for repeatable physical-device smoke verification of the native TodayWeather Android (`android/`) and iOS (`ios/`) apps. Use this guideline together with the project-local verification skill at [`.agents/skills/verify-mobile-device/SKILL.md`](../../.agents/skills/verify-mobile-device/SKILL.md).

Related contracts:
- Parity screen IDs (`S01`–`S12`): [Android parity checklist](../../android/parity.md), [iOS parity checklist](../../ios/parity.md)
- Native ad and bottom-area contract (`2.2.0+`): [issue-3246 spec](../../specs/issue-3246.md)
- Private build inputs and cleanup: [private inputs](private-inputs.md)
- Release runbooks: [Android release runbook](android-release.md#5-device-gate), [iOS App Store release](../../ios/README.md#physical-device-acceptance), [GitHub Releases](github-releases.md)

## Authorization, device exclusions, and data safety

Physical phones hold real user data, store installations, and active push registrations. Every physical-device smoke run MUST preserve these invariants:

1. **Per-run operator authorization.** Never target a physical phone silently. Emulator-only rules in [AGENTS.md](../../AGENTS.md#android-device-and-profiling-skills) remain the default for profiling and automated device scripts; running on a physical device requires explicit operator approval for that run.
2. **Operator-managed device exclusions.** Before enumerating or addressing connected devices, read the operator's local device-testing preference file (for example `~/.agents/device-testing.md` when present) and filter out every excluded device. Never build for, install onto, launch on, wake, query interactively, or capture screenshots from an excluded device.
3. **No personal device identifiers or secrets in Git.** Never commit personal device names, UDIDs, ADB serials, saved personal locations, push tokens, server URLs, or API keys to tracked files, PR comments, or issue comments.
4. **Destructive actions require explicit per-action approval.** Never run `adb uninstall`, `adb shell pm clear`, `adb install -d`, `xcrun devicectl device uninstall app`, or `xcrun devicectl device settings reset` without explicit operator approval for that specific device and action. When a `Debug` APK conflicts with a Play-signed install or an iOS developer build conflicts with an App Store install (`IXErrorDomain`), stop and ask the operator before removing existing app data.
5. **Never click ads.** Never tap or click any real or test ad creative during smoke runs. Observe load, placement, non-overlap, and dismissal behavior only.
6. **Private-input hygiene.** Source private inputs live under `~/.config/todayweather/` ([private inputs](private-inputs.md)). If a temporary copy (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) was placed into a worktree to build a candidate, remove it immediately after the build and verify `git status --short` is clean before finishing.

## Verification tiers

Choose the tier that matches the candidate under test.

| Tier | Purpose | Build & inputs | Data & upgrade expectation | Ad expectation |
| --- | --- | --- | --- | --- |
| **Tier A — PR / Debug smoke** | Pre-merge sanity check of feature, layout, or bug-fix PRs on physical hardware | `Debug` build from the PR candidate with live read-only server (`TW_SERVER_URL`/`TWServerURL`), photo feed, feedback address, and Firebase config when relevant | Runs on an authorized test phone; if replacing a differently signed install requires uninstalling, obtain explicit operator approval first | Google **test ad units** (`RELEASE_ADS=false` on Android; `[config=Debug]` in `ios/Support/App.xcconfig`). Never ship or treat test ads as production-ad proof |
| **Tier B — Release-candidate smoke** | Pre-submission release gate ([Android Step 5](android-release.md#5-device-gate), [iOS Physical device acceptance](../../ios/README.md#physical-device-acceptance)) | Release-signed APK (`adb install -r` over the store APK) or TestFlight release build over the App Store build; R8/Release optimization enabled | Must preserve existing saved places, selected place, units, settings, alarms, and analytics consent choice across upgrade and device reboot | **Production ads** after applicable UMP/ATT consent under ordinary eligibility rules; **zero test ads** |

## Common smoke scenarios (`SMK-01` – `SMK-09`)

Execute all applicable scenarios in order. Scenarios reference canonical parity screen IDs (`S01`–`S12`) and the `2.2.0+` bottom-area/ad contract (`BA-1`–`BA-12`, `PR-1`–`PR-5`).

| ID | Area | Screens / rules | Core verification | Tier A vs Tier B difference |
| --- | --- | --- | --- | --- |
| `SMK-01` | Preflight, install, and cold launch | Install metadata, launcher entry | Verify authorized device only (exclusions honored), confirm expected package/bundle ID, version/build, and debuggable/release mode without printing secrets, and cold-launch to a usable foreground state without crash. | Tier A confirms debuggable build + candidate commit; Tier B confirms release-signed non-debuggable upgrade over the store baseline. |
| `SMK-02` | Onboarding and place management | `S01`, `S02` | Verify initial start or saved-places list renders cleanly; search/add, switch selected place, and remove a temporary test place cleanly. | Tier B additionally verifies existing saved places, selected place, and no duplicate alarms survive the upgrade. |
| `SMK-03` | Core weather and air screens | `S03`, `S04`, `S05` | Load live server weather and air data; verify yesterday comparison, hourly/daily chart horizontal scroll, air pollutant/station cards, and pull-to-refresh update without error state. | Same core check; Tier B additionally checks that R8/Release did not strip localized strings or chart labels. |
| `SMK-04` | Bottom tab bar, locale, and font-scale adaptation | Shell bottom bar, `BA-8` | Switch across all 4 tabs (Hourly, Daily, Air, Places); verify labels and icons remain legible at default and enlarged font scale / long-label locale (e.g., German) with no unintended clipping, overlap, or layout jump; confirm accessibility labels where checked. | Same core check; prioritize locale/font-scale matrix when a PR touches shell, tabs, or typography. |
| `SMK-05` | Banner, App Open, and non-overlap | `BA-1`–`BA-12`, `PR-1`–`PR-5` | Scroll each tab to the bottom and confirm the last row/action sits completely above the bottom stack. Android: full-width opaque bottom bar with fixed banner strip above it and no page content under the strip. iOS: floating translucent tab menu with reserved banner strip above it and matching bottom content inset. Background and return to verify App Open (when eligible) and banner restoration on close. **Never click ads.** | Tier A verifies Google test ad units; Tier B verifies real production ads after UMP/ATT consent and confirms zero test ads appear. |
| `SMK-06` | Side menu and Korea-only screens | `S06`, `S10`, `S11`, `S12`, `BA-6` | Open and close the side menu and confirm the tab banner and viewport restore cleanly. For a Korea location/region, open weather warnings (`S12`), nationwide weather (`S10`), and nationwide air (`S11`); confirm pages over the tabs display no tab banner and return cleanly to the prior tab. | Same across tiers. |
| `SMK-07` | Settings, units, and themes | `S07`, `S08` | Change at least one unit (e.g., °C/°F) and one theme (e.g., Dark or Photo), confirm the weather screen reflects both changes without broken contrast or layout, then restore the device's original settings. | Tier B also confirms stored units, settings, and analytics choice matched the pre-upgrade state before any temporary test change. |
| `SMK-08` | Widgets and notifications | Home widget, `S09` | Verify the home-screen widget renders fresh data and tapping it opens the corresponding place. For live push notifications (`S09`), register a distinguishable temporary alarm, confirm delivery and tap-to-place navigation, then delete the alarm and verify removal. | Tier A non-push PRs may mark live push delivery `N/A` (or verify `S09` UI without saving); Tier B and push-touching PRs require the full live alarm check and cleanup. |
| `SMK-09` | Stability, crash logs, restoration, and hygiene | Crash buffers, device & repo state | Inspect Android crash logcat / iOS system crash logs and console output for zero app crashes. Restore any test font scale, locale, theme, units, and temporary places. Verify zero leftover private inputs in any worktree and clean `git status`. | Tier B Android also checks for R8 errors (`ClassNotFoundException`, `NoSuchMethodError`, `NoSuchFieldError`, missing resource) and verifies clean start after device reboot. |

### Optional scenarios (`OPT`)

Run these when the PR or release specifically touches deep links, entry intents, widgets, or sharing:

| ID | Trigger | Verification |
| --- | --- | --- |
| `OPT-01` | Deep links / entry routes | Open a supported `todayweather://` or web link into the app; verify target place/tab opens directly without an App Open interruption (`E-8`). |
| `OPT-02` | Share sheet hand-off | Trigger Share from `S03`/`S04`/`S05`, dismiss the OS share sheet, and verify return to the same tab/scroll position with banner restored and no spurious App Open (`E-9`). |

### Explicit out-of-scope boundaries

- **Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`):** excluded from standard physical-device smoke until Watch development and distribution provisioning profiles are configured ([Apple Watch signing](private-inputs.md#apple-watch-signing-3325)). Record Watch checks as `N/A` or `BLOCKED` with that reason rather than implying coverage.
- **Automated physical-device XCUITest driving:** not part of this guideline. Interactive iOS UI steps are executed through the guided-manual contract below until a dedicated physical-device XCUITest runner is built in a separate issue.

## Platform execution contracts

### Android (`adb -s "$ANDROID_SERIAL"`)

Android physical devices support CLI automation for doctor checks, launch, screen capture, touch/scroll injection, font-scale toggles, and crash-log inspection. Always bind one explicit authorized serial via `ANDROID_SERIAL` and pass `-s "$ANDROID_SERIAL"` to every `adb` command.

| Capability | Command | Notes |
| --- | --- | --- |
| List devices | `adb devices -l` | Filter out excluded devices before selecting `ANDROID_SERIAL`. |
| Package metadata | `adb -s "$ANDROID_SERIAL" shell dumpsys package net.wizardfactory.todayweather` | Confirm `versionCode`, `versionName`, `DEBUGGABLE` flag (present for Tier A, absent for Tier B), and `lastUpdateTime`. |
| Screen / lock check | `adb -s "$ANDROID_SERIAL" shell dumpsys window policy` | Confirm screen awake/unlocked before UI driving. |
| Cold launch | `adb -s "$ANDROID_SERIAL" shell am force-stop net.wizardfactory.todayweather && adb -s "$ANDROID_SERIAL" shell am start -W -n net.wizardfactory.todayweather/.MainActivity` | Records launch timing and component identity. |
| Screen capture | `adb -s "$ANDROID_SERIAL" exec-out screencap -p > "$OUT/android/<name>.png"` | Inspect actual pixels visually; do not rely on exit code alone. |
| UI driving | `adb -s "$ANDROID_SERIAL" shell input tap <x> <y>` / `input swipe <x1> <y1> <x2> <y2> <ms>` / `input keyevent KEYCODE_HOME` | Prefer verified coordinates from the captured screenshot dimensions; on Samsung/OEM phones where `uiautomator dump` can fail or stall, fall back directly to `screencap`-guided coordinates. |
| Font scale override & restore | Read: `adb -s "$ANDROID_SERIAL" shell settings get system font_scale`; Set: `put system font_scale <val>` | Always record the initial value first and restore it in `SMK-09` (even after a failure). |
| Crash buffer check | `adb -s "$ANDROID_SERIAL" logcat -d -b crash` | Inspect for `net.wizardfactory.todayweather` crashes, ANRs, or Tier B R8 linkage errors. |

### iOS (`xcrun devicectl --device "$IOS_UDID"`)

Physical iOS verification combines **CLI-automated checks** (`xcrun devicectl`) with **guided manual UI checks** performed on the phone. Always pass `--device "$IOS_UDID"` explicitly for one authorized device.

| Capability | Mode | Command / procedure | Notes |
| --- | --- | --- | --- |
| List devices | CLI | `xcrun devicectl list devices` | Filter out excluded UDIDs/names before selecting `IOS_UDID`. |
| Lock state | CLI | `xcrun devicectl device info lockState --device "$IOS_UDID"` | Confirm unlocked before launch/capture. |
| Installed app check | CLI | `xcrun devicectl device info apps --device "$IOS_UDID" --bundle-id net.wizardfactory.todayweather` | Confirm `Version` and `Bundle Version`. |
| Cold launch | CLI | `xcrun devicectl device process launch --terminate-existing --activate --device "$IOS_UDID" net.wizardfactory.todayweather` | Add `--console` (bounded with timeout) when capturing live launch logs; omit when leaving the app running cleanly. |
| Screenshot capture | CLI | `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination "$OUT/ios/<name>.png"` | Visually inspect the captured image; capture requires the device screen to be awake/unlocked. |
| System crash logs | CLI | `xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs` | Check for any new `TodayWeather` `.ips` crash reports created during the run; pull only needed reports to `$OUT/ios/` via `devicectl device copy from`. |
| In-app UI driving | **Guided manual** | Operator performs tab switches, scrolling, search/add/delete, side menu, unit/theme toggles, Dynamic Type/locale checks, widget taps, and OS permission prompts on the phone; CLI captures screenshots and crash logs between checkpoints | Without an authorized physical-device XCUITest runner, `devicectl` cannot tap arbitrary UI elements inside the app. If the operator does not run a manual step during an agent-only session, record `MANUAL_REQUIRED` (never `PASS`). |

## Status vocabulary and honest reporting

Every scenario row in a smoke report uses one of six statuses:

- **`PASS`:** Observed directly on the physical device with matching evidence (screenshot, log, or operator confirmation) for this exact candidate.
- **`FAIL`:** Observed defect, crash, overlap, missing text, test ad in Tier B, or lost state. Blocks merge/release until fixed and re-verified.
- **`MANUAL_REQUIRED`:** Interactive step requires operator touch/permission/system-settings action on the physical device (common for iOS interactive journeys during CLI-only sessions) and has not yet been executed.
- **`NOT_RUN`:** Applicable scenario was not executed in this run; state why.
- **`BLOCKED`:** Prerequisite missing or device/environment prevented execution (for example locked phone without operator present, offline network, or missing provisioning profile).
- **`N/A`:** Scenario does not apply to this tier or PR scope (for example live push delivery in a Tier A UI-only PR).

## Local evidence and PR reporting

1. **Raw evidence stays local and ignored.** Store screenshots, screen recordings, `dumpsys` output, `logcat`, and iOS crash/console logs under ignored `reports/mobile-smoke/<YYYY-MM-DD>-<scope>/`:
   ```text
   reports/mobile-smoke/<YYYY-MM-DD>-<scope>/
   ├── summary.md
   ├── android/
   │   ├── doctor.txt
   │   ├── smk-01-launch.png
   │   └── crash-logcat.txt
   └── ios/
       ├── doctor.txt
       ├── smk-01-launch.png
       └── crash-files.txt
   ```
2. **Sanitized PR / release summary.** Share only a sanitized table in the PR or release record: candidate commit/PR, tier (`Tier A` / `Tier B`), device class and OS version (no personal names, UDIDs, or serials), per-scenario status (`SMK-01`–`SMK-09`), execution mode (`CLI` vs `Guided manual`), local evidence directory path, and explicit limitations or `MANUAL_REQUIRED` items.
3. **Never infer one platform or tier from another.** Passing Android CLI smoke does not pass iOS; passing Tier A Debug smoke does not satisfy Tier B signed-release upgrade checks.
