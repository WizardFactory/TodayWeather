# Widgets, notifications, and lifecycle (`SMK-08`, `SMK-09`, `OPT-01`, `OPT-02`)

Verifies home-screen widgets, safely scoped push notifications (`S09`), optional deep links/share hand-offs, post-run crash/ANR buffers, device restoration, and repository/export hygiene. Policy and tier rules live in [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md).

## Sub-features

- `SMK-08` **Widgets and notifications (`S09`):** record **widget** and **live push (`S09`)** separately (`S09` is `N/A` in `tier-a-core` and `tier-a-ads --push-scope ad-only`, required with cleanup in `tier-a-ads --push-scope push` and `tier-b`).
- `SMK-09` **Stability, crash logs, restoration, and hygiene:** `mobile_smoke.py font-scale --phase smk-09 --restore`, `check-crashes` (`pre-reboot` and Tier B `post-reboot`), and `hygiene`.
- `OPT-01` / `OPT-02` **Deep links and share sheet (optional):** run when a PR touches links, widget intents, or sharing.

## How to get to it (user POV)

- Home screen widget (Android Glance widget; iOS `WeatherWidget` / `net.wizardfactory.todayweather.todayext`): view current weather and tap to open that place.
- City notification settings (`S09`): bell icon on a place row (`S02`) or weather header (`S03`/`S04`).
- Reference contracts: [Android release Device gate](../../../../docs/operations/android-release.md#5-device-gate), [iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance).

## Driving it with `mobile_smoke.py` / `adb` / `devicectl`

Preconditions: `SMK-01`–`SMK-07` completed (or skipped with recorded reason); `mobile_smoke.py doctor` baseline files exist for in-scope platform(s).

- **Android & iOS `SMK-08` widgets and notifications (Guided manual + CLI evidence):**
  - **Widget:** verify home-screen widget shows current weather and tap opens that place (with `E-8` App Open suppression when route arrives within the settle window — Android before resume; iOS within 500 ms after scene activation; `E-8` is `N/A` in `tier-a-core`). Capture `$OUT/<platform>/smk-08-widget.png` or record `MANUAL_REQUIRED` if no widget is placed.
  - **Notifications (`S09`):** in `tier-a-core` / `tier-a-ads --push-scope ad-only`, mark live push `N/A` (optionally inspect `S09` UI and tap Cancel without saving). In `tier-a-ads --push-scope push` / `tier-b`, add one distinguishable temporary alarm, verify registration + delivery + tap navigation, delete the alarm, and verify removal.
- **Optional `OPT-01` (deep link) & `OPT-02` (share sheet):**
  Target a destination **different** from the currently displayed screen and record URL navigation and `E-8` App Open suppression separately (`E-8` / `E-9` App Open checks are `N/A` in `tier-a-core`):
  - Android deep link: `adb -s "$ANDROID_SERIAL" shell am start -a android.intent.action.VIEW -d "todayweather://<non-current-place-index>" net.wizardfactory.todayweather` (or `https://link.todayweather.ai/place/<non-current-slug>`).
  - iOS deep link: `xcrun devicectl device process openURL --device "$IOS_UDID" "todayweather://widget?place=<place-id>"` (or Universal Link `https://link.todayweather.ai/place/<non-current-slug>`).
  - Share sheet (`OPT-02`): trigger Share from `S03`, dismiss OS share sheet, confirm return without spurious App Open (`E-9`).
- **Android `SMK-09` restore, crash/ANR check, & Tier B post-reboot (CLI):**
  First restore any temporary in-app mutations (theme, units, temporary places/alarms, baseline selected place), then run:
  ```sh
  python3 "$SMOKE" font-scale --serial "$ANDROID_SERIAL" --phase smk-09 --restore --out "$OUT"
  python3 "$SMOKE" check-crashes --platform android --serial "$ANDROID_SERIAL" --phase pre-reboot --out "$OUT"
  ```
  - **Tier B post-reboot:** reboot the phone, cold-launch TodayWeather, re-verify preserved state against `$OUT/android/baseline-before-upgrade.txt`, check for R8 linkage errors (`ClassNotFoundException`, `NoSuchMethodError`, `NoSuchFieldError`), and collect separate post-reboot logs:
    ```sh
    python3 "$SMOKE" check-crashes --platform android --serial "$ANDROID_SERIAL" --phase post-reboot --out "$OUT"
    ```
- **iOS `SMK-09` restore, crash diff, & Tier B post-reboot (CLI):**
  First restore any temporary manual mutations (Dynamic Type, locale, theme, units, temporary places/alarms, baseline selected place), then run:
  ```sh
  python3 "$SMOKE" check-crashes --platform ios --udid "$IOS_UDID" --phase pre-reboot --out "$OUT"
  ```
  - **Tier B post-reboot:** reboot the phone, unlock and launch TodayWeather, re-verify preserved state against `$OUT/ios/baseline-before-upgrade.txt`, and run phase-to-phase post-reboot crash diff (add `--operator-attested-reboot` only if `devicectl` omits boot timestamps after you rebooted):
    ```sh
    python3 "$SMOKE" check-crashes --platform ios --udid "$IOS_UDID" --phase post-reboot --out "$OUT"
    ```
  - If any new `TodayWeather` or `WeatherWidget` `.ips` file is reported, copy it to `$OUT/ios/` via `xcrun devicectl device copy from --device "$IOS_UDID" --domain-type systemCrashLogs --source <file> --destination "$OUT/ios/"` and mark `SMK-09` `FAIL`.
- **Workspace and build-export hygiene check (CLI):**
  Pass every Git build worktree (`--worktree`), any non-Git Android Tier B export (`--export "$BUILD"`), any temporary `$PRIVATE` staging directory (`--private-dir "$PRIVATE"`), and `--out "$OUT"` (add `--require-clean-git` for Tier B):
  ```sh
  python3 "$SMOKE" hygiene --worktree . --out "$OUT"
  ```
  Confirm `$OUT/` proof artifacts remain intact after cleanup.

## Gotchas

- **Do not run destructive reset commands:** never use `devicectl device settings reset` or `pm clear` as cleanup.
- **Pre-reboot lease check:** `check-crashes --phase pre-reboot` fails (`1 FAIL`) on Android if this run's `font_scale` lease was not released via `font-scale --restore`.
- **Privacy in PR summaries:** never copy raw `systemCrashLogs`, `dumpsys`, push tokens, personal city names, UDIDs, or ADB serials into PR comments or tracked files.
