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
6. **Private-input hygiene.** Source private inputs live under `~/.config/todayweather/` ([private inputs](private-inputs.md)). If a temporary copy (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) was placed into a Git worktree or an Android Tier B release export (`$BUILD` from `export_candidate.py`, plus any temporary `$PRIVATE` staging directory), remove it immediately after the build and verify zero leftover private inputs and a clean `git status --short` on every build checkout before finishing.

## Verification tiers

Choose the tier that matches the candidate under test.

| Tier | Purpose | Build & inputs | Data & upgrade expectation | Ad expectation |
| --- | --- | --- | --- | --- |
| **Tier A — PR / Debug smoke** | Pre-merge sanity check of feature, layout, or bug-fix PRs on physical hardware | `Debug` build from the PR candidate with live read-only server (`TW_SERVER_URL`/`TWServerURL`), photo feed, feedback address, Places key, and Firebase config when relevant | Runs on an authorized test phone; if replacing a differently signed install requires uninstalling, obtain explicit operator approval first. For **non-push Tier A** runs, confirm before `SMK-01` first launch that either (a) production push writes are blocked / routed to an isolated non-production push backend, **or** (b) the device holds **no stored push registration records (active or inactive), no stored/pending push token, and new push-token acquisition/delivery is disabled** during startup and the run (omitting Firebase config alone does not stop `POST /push-list` when stored records and a stored token already exist, and a clean fresh install with active Firebase/APNs token retrieval against the production URL can still acquire a first token on startup and send `PUT /push` to production); without that guarantee, block/isolate production push writes before launch | Google **test ad units** (`RELEASE_ADS=false` on Android; `[config=Debug]` in `ios/Support/App.xcconfig`). Never ship or treat test ads as production-ad proof |
| **Tier B — Release-candidate smoke** | Pre-submission release gate ([Android Step 5](android-release.md#5-device-gate), [iOS Physical device acceptance](../../ios/README.md#physical-device-acceptance)) | Release-signed APK (`adb -s "$ANDROID_SERIAL" install -r` over the store APK) or TestFlight release build over the App Store build; R8/Release optimization enabled; candidate provenance confirmed via `check-apk.sh` + `checkReleaseAds` (Android) / `check_release.py` (iOS) | Must record pre-upgrade store baseline first, then confirm existing saved places, selected place, units, settings, alarms, and analytics consent choice are preserved both immediately after upgrade and after device reboot | **Production ads** after applicable UMP/ATT consent under ordinary eligibility rules; **zero test ads** |

## Common smoke scenarios (`SMK-01` – `SMK-09`)

Execute all applicable scenarios in order. Scenarios reference canonical parity screen IDs (`S01`–`S12`) and the `2.2.0+` bottom-area/ad contract (`BA-1`–`BA-12`, `PR-1`–`PR-5`).

| ID | Area | Screens / rules | Core verification | Tier A vs Tier B difference |
| --- | --- | --- | --- | --- |
| `SMK-01` | Preflight, install, and cold launch | Install metadata, build inputs, launcher entry | Verify authorized device only (exclusions honored); confirm expected package/bundle ID, version/build, and debuggable/release flag; verify non-empty presence in the built artifact / candidate build record and record **names and boolean/pass outcomes only** (never values) of the required private build inputs for this tier/scope (`TW_SERVER_URL`/`TWServerURL`, photo/mail, `TW_PLACES_API_KEY_ANDROID`/`TWPlacesAPIKey`, Firebase when in scope, and test vs release AdMob app ID + banner + App Open units) in `$OUT/<platform>/build-inputs.txt`; stop (`BLOCKED`) if a required input is missing or empty; and cold-launch to a usable foreground state without crash. | Tier A confirms debuggable build + candidate commit + Google test ad units + required live-server/Places/Firebase presence; Tier B confirms release-signed non-debuggable upgrade over the store baseline (`check-apk.sh` + `checkReleaseAds` on Android; `check_release.py` on iOS). |
| `SMK-02` | Onboarding and place management | `S01`, `S02` | Verify initial start (`S01` shortcut/search adds directly) or saved-places list (`S02`) renders cleanly; on `S02`, search opens a city unsaved (`#3180`), tapping the header outline star saves it to the list, switching places loads each city, and edit mode removes only the temporary test place. | Tier B additionally requires recorded pre-upgrade store baseline state and verifies existing saved places, selected place, and alarms survive both the upgrade and a device reboot with no duplicates. |
| `SMK-03` | Core weather and air screens | `S03`, `S04`, `S05` | Load live server weather and air data; verify yesterday comparison, horizontal scrolling on both hourly (`S03`) and daily (`S04`) charts, air pollutant/station cards (`S05`), and pull-to-refresh update without error state. | Same core check; Tier B additionally checks that R8/Release did not strip localized strings or chart labels. |
| `SMK-04` | Bottom tab bar, locale, and font-scale adaptation | Shell bottom bar, `BA-8` | Switch across all 4 tabs (Hourly, Daily, Air, Places); verify labels and icons remain legible at default and enlarged font scale / long-label locale (e.g., German) with no unintended clipping, overlap, or broken bar height (labels may wrap and the bar may grow per `BA-8`); verify TalkBack/VoiceOver accessibility labels and selected-tab state (or record `MANUAL_REQUIRED` if assistive audio is not exercised). | Same core check; prioritize locale/font-scale matrix when a PR touches shell, tabs, or typography. |
| `SMK-05` | Banner, App Open, and non-overlap | `BA-1`–`BA-12`, `PR-1`–`PR-5` | Scroll **all four tabs** (`S02`, `S03`, `S04`, `S05`) to the bottom and confirm the last row/action sits completely above the bottom stack and triggers its own handler outside the ad strip (`BA-12`). Android: full-width opaque bottom bar with fixed banner strip above it and no page content under the strip. iOS: floating translucent tab menu with reserved banner strip above it and matching bottom content inset. Background and return to verify App Open (when eligible), plus exact tab, place, scroll position, and banner restoration on close (`PR-3`, `PR-4`). Distinguish legitimate suppression (`BA-7`, cap, chance) or no-fill from observed impressions. **Never click ads.** | Tier A verifies Google test ad units; Tier B verifies real production ads after UMP/ATT consent and confirms zero test ads appear. |
| `SMK-06` | Side menu and Korea-only screens | `S06`, `S10`, `S11`, `S12`, `BA-6` | Open and close the side menu and confirm the tab banner and viewport restore cleanly. For a Korea location/region, open weather warnings (`S12`), nationwide weather (`S10`), and nationwide air (`S11`); confirm pages over the tabs display no tab banner and return cleanly to the prior tab. | Same across tiers. |
| `SMK-07` | Settings, units, and themes | `S07`, `S08` | Change one theme (e.g., Dark or Photo) and — when push-safe — at least one unit (e.g., °C/°F), confirm the weather screen reflects both changes without broken contrast or layout, then restore the device's original settings. | In Tier A when live push is out of scope, toggle units only when either (a) production push writes are blocked / isolated to a non-production push backend or (b) the device holds **no stored push registration records (active or inactive), no stored/pending push token, and disabled new-token acquisition/delivery**, because `onUnitsChanged` calls `POST /push-list` whenever stored records and a stored token exist even without live Firebase token retrieval (`B6`), and active token delivery can send `PUT /push` even with zero records; otherwise mark the unit sub-check `NOT_RUN` and verify theme only. Tier B confirms stored units, settings, and analytics choice matched pre-upgrade state before any temporary test change. |
| `SMK-08` | Widgets and notifications | Home widget, `S09` | Record **widget** and **live push (`S09`)** outcomes separately. Widget: verify home-screen widget renders fresh data and tapping it opens the corresponding place without App Open when the route arrives within the `E-8` settle period. Live push (`S09`): register a distinguishable temporary alarm, confirm delivery and tap-to-place navigation, then delete the alarm and verify removal. | Tier A non-push PRs mark live push delivery `N/A` (or inspect `S09` UI without saving) while keeping widget status explicit (`PASS` or `MANUAL_REQUIRED`); Tier B and push-touching PRs require both widget and full live alarm verification with cleanup. |
| `SMK-09` | Stability, crash logs, restoration, and hygiene | Crash/ANR buffers, device & repo state | Verify crash/ANR collection commands exit `0` (failure marks `BLOCKED`, never `PASS`). Restore test font scale (using `settings delete` when baseline was `null`), locale, theme, units, temporary places, and baseline selected place. Inspect Android `logcat -d -b crash -T <device-run-start>` + `logcat -d -b events -T <device-run-start>` (`am_anr`) and iOS normalized `systemCrashLogs` filenames (newly added `TodayWeather-*.ips` or `WeatherWidget-*.ips` only; excludes Watch targets and metadata changes) for zero crashes/ANRs during the run, writing pre-reboot and post-reboot outputs to distinct files (`*-pre-reboot.txt` / `*-post-reboot.txt`). Verify zero leftover private inputs across every resolved Git build worktree root (with clean `git status`) and across any non-Git Android Tier B build export directory (`$BUILD` from `export_candidate.py`). | Tier B checks for R8 linkage errors (`ClassNotFoundException`, `NoSuchMethodError`, `NoSuchFieldError`, missing resource) on Android, restores all temporary test mutations first, saves `*-pre-reboot.txt` evidence, then reboots the phone on **both** Android and iOS, re-verifies clean startup + full state preservation against the pre-upgrade baseline, and saves separate `*-post-reboot.txt` crash/ANR evidence without overwriting pre-reboot files. |

### Optional scenarios (`OPT`)

Run these when the PR or release specifically touches deep links, entry intents, widgets, or sharing:

| ID | Trigger | Verification |
| --- | --- | --- |
| `OPT-01` | Deep links / entry routes | Open a platform-supported URL pointing to a destination different from the currently open screen (Android: `todayweather://<non-current-place-index>` or `https://link.todayweather.ai/place/<non-current-slug>`; iOS: `todayweather://widget?place=<place-id>` or `https://link.todayweather.ai/place/<non-current-slug>`). Record URL navigation and `E-8` App Open suppression separately: verify `E-8` from a cold launch or full background return (`E-1`/`E-2`) where App Open would otherwise be eligible (Android: route before resume; iOS: within 500 ms after scene activation; later arrival is an ordinary entry). If App Open eligibility cannot be confirmed, record suppression as unverified/`NOT_RUN`. |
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
| Font scale override & restore | Read: `adb -s "$ANDROID_SERIAL" shell settings get system font_scale`; Set: `put system font_scale <val>`; Restore: `put` numeric baseline or `delete system font_scale` when baseline was `null` | Abort before mutating if reading baseline fails or returns empty; always restore and re-read in `SMK-09` (even after a failure). |
| Crash & ANR buffer check | `adb -s "$ANDROID_SERIAL" logcat -d -b crash` and `adb -s "$ANDROID_SERIAL" logcat -d -b events` | Verify both collection commands exit `0` before inspecting for `net.wizardfactory.todayweather` crashes, `am_anr` entries, or Tier B R8 linkage errors; collection failure is `BLOCKED`, never `PASS`. |

### iOS (`xcrun devicectl --device "$IOS_UDID"`)

Physical iOS verification combines **CLI-automated checks** (`xcrun devicectl`) with **guided manual UI checks** performed on the phone. Always pass `--device "$IOS_UDID"` explicitly for one authorized device.

| Capability | Mode | Command / procedure | Notes |
| --- | --- | --- | --- |
| List devices | CLI | `xcrun devicectl list devices` | Filter out excluded UDIDs/names before selecting `IOS_UDID`. |
| Lock state | CLI | `xcrun devicectl device info lockState --device "$IOS_UDID"` | Confirm unlocked before launch/capture. |
| Installed app check | CLI | `xcrun devicectl device info apps --device "$IOS_UDID" --bundle-id net.wizardfactory.todayweather` | Confirm `Version` and `Bundle Version`. |
| Cold launch | CLI | `xcrun devicectl device process launch --terminate-existing --activate --device "$IOS_UDID" net.wizardfactory.todayweather` | Add `--console` (bounded with timeout) when capturing live launch logs; omit when leaving the app running cleanly. |
| Screenshot capture | CLI | `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination "$OUT/ios/<name>.png"` | Visually inspect the captured image; capture requires the device screen to be awake/unlocked. |
| System crash logs | CLI | `xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs` | Check for any newly added `TodayWeather` or `WeatherWidget` `.ips` crash reports created during the run; pull only needed reports to `$OUT/ios/` via `devicectl device copy from`. |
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
   │   ├── build-inputs.txt
   │   ├── doctor.txt
   │   ├── font-scale-before.txt
   │   ├── run-start-time.txt
   │   ├── smk-01-launch.png
   │   ├── crash-logcat-pre-reboot.txt
   │   ├── events-logcat-pre-reboot.txt
   │   ├── crash-logcat-post-reboot.txt    # Tier B only
   │   └── events-logcat-post-reboot.txt   # Tier B only
   └── ios/
       ├── build-inputs.txt
       ├── doctor.txt
       ├── smk-01-launch.png
       ├── crash-files-before.txt
       ├── crash-files-after-pre-reboot.txt
       ├── new-app-crashes-pre-reboot.txt
       ├── crash-files-after-post-reboot.txt  # Tier B only
       └── new-app-crashes-post-reboot.txt    # Tier B only
   ```
2. **Sanitized PR / release summary.** Share only a sanitized table in the PR or release record: candidate commit/PR, tier (`Tier A` / `Tier B`), device class and OS version (no personal names, UDIDs, or serials), per-scenario status (`SMK-01`–`SMK-09`), execution mode (`CLI` vs `Guided manual`), local evidence directory path, and explicit limitations or `MANUAL_REQUIRED` items.
3. **Never infer one platform or tier from another.** Passing Android CLI smoke does not pass iOS; passing Tier A Debug smoke does not satisfy Tier B signed-release upgrade checks.
