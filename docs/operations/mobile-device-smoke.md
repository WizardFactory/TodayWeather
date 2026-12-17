# Mobile physical-device smoke test guideline (Android & iOS)

Single source of truth for repeatable physical-device smoke verification of the native TodayWeather Android (`android/`) and iOS (`ios/`) apps. Execute the deterministic CLI steps through the project-local helper at [`.agents/skills/verify-mobile-device/scripts/mobile_smoke.py`](../../.agents/skills/verify-mobile-device/scripts/mobile_smoke.py) using the playbook in [`.agents/skills/verify-mobile-device/SKILL.md`](../../.agents/skills/verify-mobile-device/SKILL.md).

Related contracts:
- Parity screen IDs (`S01`–`S12`): [Android parity checklist](../../android/parity.md), [iOS parity checklist](../../ios/parity.md)
- Native ad and bottom-area contract (`2.2.0+`): [issue-3246 spec](../../specs/issue-3246.md)
- Private build inputs and cleanup: [private inputs](private-inputs.md)
- Release runbooks: [Android release runbook](android-release.md#5-device-gate), [iOS App Store release](../../ios/README.md#physical-device-acceptance), [GitHub Releases](github-releases.md)

## Authorization, device exclusions, and data safety

Physical phones hold real user data, store installations, and active push registrations. Every physical-device smoke run MUST preserve these invariants:

1. **Per-run operator authorization.** Never target a physical phone silently. Emulator-only rules in [AGENTS.md](../../AGENTS.md#android-device-and-profiling-skills) remain the default for profiling and automated device scripts; running on a physical device requires explicit operator approval for that run.
2. **Operator-managed device exclusions.** Before addressing any device, `mobile_smoke.py` reads `~/.agents/device-testing.md` (when present, plus any `--exclusions` files). Record device exclusions in list items or entries under an `Excluded` section heading (not inside Markdown headings). `mobile_smoke.py` parses explicit exclusion entries (`- **Exclude ...**`, `- Exclude ...`, or non-empty entries under an `Excluded` section heading), strips quotes, normalizes names with Unicode NFC + casefold, ignores `Active` lines, checks all extracted tokens across both platforms, and fails closed (`2 BLOCKED`) on unreadable, ambiguous (including exclusion declarations in headings), or unmatchable Android friendly-name exclusions (an exclusion file with zero exclusions is allowed). All targets are resolved strictly from host-side metadata (`devicectl list devices --json-output` and `adb devices -l`); `host:port` wireless Android targets are unconditionally rejected (`2 BLOCKED`) so zero commands are ever sent to an excluded or unverified device. When excluding an Android phone, record an explicit host-matchable identifier (`serial:<val>`, `model:<val>`, `device:<val>`, `product:<val>`, an mDNS `adb-<serial>-...` token, or an 8–24 character uppercase-alphanumeric hardware serial; use the `serial:` / `model:` / `device:` / `product:` prefix for lowercase, all-numeric, short, or model/device/product tokens).
3. **No personal device identifiers or secrets in Git.** Never commit personal device names, UDIDs, ADB serials, saved personal locations, push tokens, server URLs, or API keys to tracked files, PR comments, or issue comments.
4. **Destructive actions require explicit per-action approval.** Never run `adb uninstall`, `adb shell pm clear`, `adb install -d`, `xcrun devicectl device uninstall app`, or `xcrun devicectl device settings reset` without explicit operator approval for that specific device and action. When a `Debug` APK conflicts with a Play-signed install or an iOS developer build conflicts with an App Store install (`IXErrorDomain`), stop and ask the operator before removing existing app data.
5. **Never click ads.** Never tap or click any real or test ad creative during smoke runs. Observe load, placement, non-overlap, and dismissal behavior only.
6. **Private-input hygiene.** Source private inputs live under `~/.config/todayweather/` ([private inputs](private-inputs.md)). Remove temporary copies (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) from Git worktrees immediately after building. On Android Tier B exports (`$BUILD` from `export_candidate.py`), remove ONLY `$BUILD/android/private.properties`, `$BUILD/android/app/google-services.json`, and temporary `$PRIVATE` immediately after `check-apk.sh` succeeds while keeping `$BUILD` (`CANDIDATE` and outputs) until release close ([Android Step 4](android-release.md#4-build-and-sign)). Verify clean hygiene with `mobile_smoke.py hygiene`.

## Verification tiers and push-safety contract

Choose the tier that matches the candidate under test.

| Tier | Purpose | Build & Firebase / Ad inputs | Push-safety gate (before `SMK-01` launch) | Ad expectation |
| --- | --- | --- | --- | --- |
| **Tier A-Core (No-Firebase)** (`--tier tier-a-core`) | Pre-merge sanity check of non-ad, non-push PRs with **zero** Firebase/push network traffic | `Debug` build with live `TW_SERVER_URL`/`TWServerURL`, photo feed, mail, and Places key; **Firebase config omitted** (`google_app_id` / `GoogleService-Info.plist` absent); Google test ad units (`3940256099942544`) | `mobile_smoke.py doctor` & quiescent `launch` require `clean_for_non_push == true`: zero alarm records, zero `fcmToken`, zero `registrationId` (which would send `DELETE /push`), zero pending Android WorkManager `"push-token"` work (including WAL), zero iOS `TodayWeather/push_tokens.json` queued tokens, and no unmigrated Cordova storage or newer `cordova` `_twHandBack` claim (`appDataContainer` + App Group `group.net.wizardfactory.todayweather` / Android `shared_prefs` + WebView). | Omitting Firebase disables `RemoteBannerConfig` and `AppOpenPolicy`; `SMK-05` live ads, `BA-6` banner hiding, and `OPT` App Open are explicitly **`N/A`**. |
| **Tier A-Ads / Firebase** (`--tier tier-a-ads --push-scope {ad-only,push}`) | Pre-merge verification of ad layout (`SMK-05`), Remote Config, or push PRs | `Debug` build with live server/photo/mail/Places inputs, **Firebase config present** so Remote Config enables banner/App Open, and Google **test ad units** (`3940256099942544`, `RELEASE_ADS=false` / `[config=Debug]`) | **`ad-only`:** requires `no_alarm_records == true` (allows a stored test-device `fcmToken` across repeated runs without wiping) AND explicit `--accept-bounded-test-push` (accepting bounded test-device `PUT /push` / `DELETE /push` with zero alarms) OR `--push-isolated` (operator-attested non-production push backend). **`push`:** live `S09` alarm testing authorized with cleanup. | Google **test ad units** only (`3940256099942544`). Never treat test ads as production-ad proof. |
| **Tier B — Release-candidate smoke** (`--tier tier-b`) | Pre-submission release gate ([Android Step 5](android-release.md#5-device-gate), [iOS Physical device acceptance](../../ios/README.md#physical-device-acceptance)) | Signed non-debuggable release APK upgrading store APK (`adb install -r`, chained `checkReleaseAds` + `check-apk.sh` log) or TestFlight release build upgrading App Store build (`ios/tools/ads/check_release.py` + `ios-tier-b-receipt`) | Pre-upgrade store baseline (`baseline-before-upgrade.txt`, including device ID & push registration) captured BEFORE upgrade; existing saved places, selected place, units, settings, alarms, and analytics choice verified immediately after upgrade AND after device reboot. | **Production ads** after applicable UMP/ATT consent; **zero test ads**. |

## Common smoke scenarios (`SMK-01` – `SMK-09`)

Execute all applicable scenarios in order. Scenarios reference canonical parity screen IDs (`S01`–`S12`) and the `2.2.0+` bottom-area/ad contract (`BA-1`–`BA-12`, `PR-1`–`PR-5`).

| ID | Area | Screens / rules | Core verification | Tier differences |
| --- | --- | --- | --- | --- |
| `SMK-01` | Preflight, install, build inputs, and cold launch | Install metadata, compiled inputs, launcher entry | `mobile_smoke.py discover` → `doctor` → `build-inputs` → `launch`. Verifies exclusions, expected version/build/debuggable flag, artifact-to-device binding (Android single-APK `base.apk` SHA-256 + DEX `BuildConfig`/`string_ids`; iOS `install-ios` or `ios-tier-b-receipt` deterministic bundle tree SHA-256 + `installed_url`), non-empty compiled live inputs (recording key names & boolean outcomes only, never values), push-safety gate, quiescent cold launch, and visual inspection of `smk-01-launch.png`. | Tier A-Core verifies Firebase absent + test ads + `clean_for_non_push`; Tier A-Ads verifies Firebase present + test ads + `ad-only`/`push` gate; Tier B verifies release non-debuggable build + `checkReleaseAds`/`check-apk.sh` (Android) or `check_release.py` + archive receipt (iOS). |
| `SMK-02` | Onboarding and place management | `S01`, `S02` | Fresh install (`S01`) shortcut/search adds directly; search from Favorites (`S02`) adds once and stays there with the prior selection intact (`#3482`). Search from a weather header opens an unsaved city on that tab and the outline star saves it (`#3180`). Verify that tapping a saved place row in `S02` navigates to that place's configured startup tab (`Hourly`/`Daily`/`Air`, falling back to `Hourly` when startup page is Saved Locations) — verified after BOTH cancelling weather-header search AND leaving a focused search input and returning to `S02` — and edit mode removes only the temporary test place. | Tier B FIRST compares live state against `baseline-before-upgrade.txt` BEFORE any mutation, and repeats the comparison after reboot in `SMK-09`. |
| `SMK-03` | Core weather and air screens | `S03`, `S04`, `S05` | Load live weather/air data; verify yesterday comparison, horizontal scrolling on both hourly (`S03`) and daily (`S04`) charts, air pollutant/station cards (`S05`), and pull-to-refresh without error. | Tier B additionally checks that R8/Release did not strip localized strings or chart labels. |
| `SMK-04` | Bottom tab bar, locale, and font-scale adaptation | Shell bottom bar, `BA-8` | Switch across all 4 tabs (Hourly, Daily, Air, Places); verify legible non-overlapping tabs at default and enlarged font scale (Android: `mobile_smoke.py font-scale --phase smk-04 --set 1.3` / `--restore`; iOS: Dynamic Type) / long-label locale (e.g., German); verify TalkBack/VoiceOver labels and selected state (or record `MANUAL_REQUIRED`). | Prioritize locale/font-scale matrix when a PR touches shell, tabs, or typography. |
| `SMK-05` | Banner, App Open, and non-overlap | `BA-1`–`BA-12`, `PR-1`–`PR-5` | Scroll **all four tabs** (`S02`, `S03`, `S04`, `S05`) to the bottom and confirm the actual lowest rendered actionable item clears the bottom stack and triggers its own handler outside the ad strip (`BA-12`). Background and return to observe App Open (when eligible) plus exact tab, place, scroll position (`PR-3`), and banner (`PR-4`) restoration. Distinguish suppression (`BA-7`, cap, chance) or no-fill from observed impressions. **Never click ads.** | **Tier A-Core: `N/A`** (Firebase omitted). **Tier A-Ads:** Google test ads (`3940256099942544`). **Tier B:** production ads after UMP/ATT consent, zero test ads. |
| `SMK-06` | Side menu and Korea-only screens | `S06`, `S10`, `S11`, `S12`, `BA-6` | Open/close side menu (`S06`) and verify version row and viewport restoration. On KR region, open Weather Warnings (`S12`), Nationwide Weather (`S10`), and Nationwide Air (`S11`) and confirm clean return to prior tab. | `BA-6` tab-banner hiding is **`N/A`** in Tier A-Core; verified in Tier A-Ads and Tier B. |
| `SMK-07` | Settings, units, and themes | `S07`, `S08` | Toggle one theme and — when push-safe — at least one unit (e.g., °C/°F), confirm live reflection on `S03`, then restore original settings. | In Tier A-Core (clean state) and Tier A-Ads `ad-only` (`no_alarm_records == true`, so `onUnitsChanged` has zero records to post), unit toggle is safe; if alarm records exist in a non-push run, mark unit sub-check `NOT_RUN` and test theme only. Tier B confirms stored settings/analytics choice matched pre-upgrade baseline first. |
| `SMK-08` | Widgets and notifications | Home widget, `S09` | Record **widget** and **live push (`S09`)** separately. Widget: verify home widget displays current data and tap opens that place (with `E-8` App Open suppression when eligible). Live push (`S09`): add one distinguishable temporary alarm, verify delivery and tap navigation, delete alarm, and confirm removal. | Tier A-Core & Tier A-Ads `ad-only`: mark live push `N/A` while keeping widget status explicit (`PASS` or `MANUAL_REQUIRED`). Tier A-Ads `push` & Tier B: both widget and full live `S09` round-trip required. |
| `SMK-09` | Stability, crash logs, restoration, and hygiene | Crash/ANR buffers, device & repo state | Restore temporary settings (`mobile_smoke.py font-scale --phase smk-09 --restore` on Android; manual restore on iOS), run `mobile_smoke.py check-crashes --phase pre-reboot`, and run `mobile_smoke.py hygiene`. | Tier B restores temporary edits and collects `pre-reboot` logs first, then reboots **both** phones, re-verifies preserved baseline state, and runs `check-crashes --phase post-reboot` (sandwiched Android `boot_id` change + full post-boot buffer; iOS phase-to-phase diff + boot-time change or `--operator-attested-reboot`) and `hygiene --require-clean-git --export "$BUILD" --private-dir "$PRIVATE"`. |

### Optional scenarios (`OPT`)

| ID | Trigger | Verification |
| --- | --- | --- |
| `OPT-01` | Deep links / entry routes | Launch a non-current destination URL (Android: `todayweather://<non-current-index>` or `https://link.todayweather.ai/place/<slug>`; iOS: `todayweather://widget?place=<place-id>` or `https://link.todayweather.ai/place/<slug>`). Record URL navigation and `E-8` App Open suppression separately (`E-8` requires cold launch or full background return where App Open is eligible; `N/A` in Tier A-Core). |
| `OPT-02` | Share sheet hand-off | Trigger Share from `S03`/`S04`/`S05`, dismiss the share sheet, and verify tab/scroll restoration without spurious App Open (`E-9`; App Open check `N/A` in Tier A-Core). |

### Explicit out-of-scope boundaries

- **Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`):** excluded until Watch provisioning profiles are configured ([Apple Watch signing](private-inputs.md#apple-watch-signing-3325)). Record Watch checks as `N/A` or `BLOCKED`.
- **Physical-device test suites:** unattended XCUITest suites remain out of scope. Use [WebDriverAgent](#iphone-xr-control-with-webdriveragent) for supervised iOS interaction within the approved run.

## CLI execution contract (`mobile_smoke.py`)

`.agents/skills/verify-mobile-device/scripts/mobile_smoke.py` (stdlib Python 3.9+, zero third-party packages) enforces exclusions, write-once `O_EXCL` receipts, per-device locking, and deterministic exit codes:

- **`0` (`PASS`):** check ran to completion and passed.
- **`1` (`FAIL`):** check ran and observed a defect (version/build mismatch, bad ad IDs, missing compiled input, crash/ANR match, font-scale restore mismatch, leftover private input, dirty git diff).
- **`2` (`BLOCKED`):** unmet precondition, excluded device, bare `IP:port` Android target, split APK, active lock/lease conflict, locked iOS screen, `EACCES`, unreadable container/plist, or CLI/environment failure.

**Platform boundaries:**
- **Android (`adb -s "$ANDROID_SERIAL"`):** supports CLI automation for doctor, build-inputs, cold launch, screenshot capture, touch/scroll injection (`screencap`-guided coordinates when OEM `uiautomator dump` stalls), `font-scale`, and crash/ANR inspection.
- **iOS (`xcrun devicectl --device "$IOS_UDID"`):** supports CLI automation for discovery, install receipts, lockState, doctor, push-state container checks, cold launch, screenshots, and `systemCrashLogs` diffs. For interaction or unsupported screenshot capture, follow [iPhone XR control](#iphone-xr-control-with-webdriveragent).

**Manual stale-lock / lease recovery:** per-device locks live under `~/.cache/todayweather-mobile-smoke/device-locks/<sha256>.lock` and Android `font_scale` leases live under `~/.cache/todayweather-mobile-smoke/device-leases/<sha256>.json`. If a process crashes mid-run leaving a stale lock or lease, inspect the lock/lease JSON (`pid`, `out_dir`, `original_scale`), verify that PID is no longer running, manually restore Android `font_scale` to `original_scale` if a lease exists, and remove only the verified stale file before starting a fresh `--out` run.

## iPhone XR control with WebDriverAgent

For an authorized physical iOS UI run, check the installed **WebDriverAgent (WDA)** runner before requesting manual taps. On 2026-12-17 the XR running iOS 18.7.12 rejected both CoreDevice screenshot capture and the legacy screenshot service. The existing WDA 16.15.3 runner provided screenshots and taps over USB without an update. Check the actual device each time.

1. Read the exclusions and run `mobile_smoke.py discover`. Pin the approved XR from the private inventory. An idle CoreDevice tunnel can show **disconnected** even over USB. For an unambiguously identified, approved device, query `xcrun devicectl device info lockState --device "$IOS_UDID"`, then repeat discovery in a fresh output directory. Require a unique connected match and an unlocked screen. Never try another phone as a fallback.
2. Keep the normal install, doctor, build-inputs, push-safety and launch checks. If launch succeeds and **only** screenshot capture fails, retain the helper's blocked result and collect the missing visual evidence separately. Record whether the view was captured at launch or after reactivation. A later screenshot cannot certify a cold launch.
3. In the approved run, coordinate exclusive use of the XR. Inspect the output of `xcrun devicectl device info apps --device "$IOS_UDID"` locally and set `WDA_ID` to the exact installed WebDriverAgent runner bundle ID. Stop if the lookup fails or the runner identity is ambiguous. Use a fresh, ignored `$OUT`. If WDA is already active, skip the launch block. Continue with an existing session only when you can verify it and its forward belong to this run.

```sh
(
  : "${IOS_UDID:?}" "${OUT:?}" "${WDA_ID:?}"
  stop() { printf '%s\n' "$1" >&2; exit 1; }
  umask 077
  mkdir -p "$OUT/ios" || stop 'Cannot create the private run directory.'

  port_owners() {
    lsof -nP -Fp -iTCP:18144 -sTCP:LISTEN 2>"$OUT/ios/wda-port.err"
  }
  port_status=0
  owners=$(port_owners) || port_status=$?
  [ "$port_status" -eq 1 ] && [ -z "$owners" ] && [ ! -s "$OUT/ios/wda-port.err" ] ||
    stop 'Port 18144 is occupied or its ownership could not be checked.'

  processes="$OUT/ios/wda-processes.txt"
  xcrun devicectl device info processes --device "$IOS_UDID" >"$processes" 2>&1 ||
    stop 'Process lookup failed. Check the private process log.'
  grep -Eq '^[[:space:]]*[0-9]+[[:space:]]+/' "$processes" ||
    stop 'Process lookup returned no recognizable process rows.'
  match_status=0
  grep -Fi -e WebDriverAgent -e "$WDA_ID" "$processes" >/dev/null || match_status=$?
  [ "$match_status" -eq 1 ] || stop 'WDA is already running or its state is unclear.'

  iproxy -u "$IOS_UDID" -s 127.0.0.1 18144:8100 >"$OUT/ios/iproxy.log" 2>&1 &
  proxy_pid=$!
  trap 'kill "$proxy_pid" 2>/dev/null; wait "$proxy_pid" 2>/dev/null' EXIT
  trap 'exit 1' HUP INT TERM
  sleep 1
  owners=$(port_owners) && [ "$owners" = "p$proxy_pid" ] && [ ! -s "$OUT/ios/wda-port.err" ] ||
    stop 'The new iproxy does not own port 18144 exclusively.'
  xcrun devicectl device process launch --device "$IOS_UDID" "$WDA_ID" >"$OUT/ios/wda-launch.log" 2>&1 ||
    stop 'Runner launch failed. Check the private launch log before retrying.'
  owners=$(port_owners) && [ "$owners" = "p$proxy_pid" ] && [ ! -s "$OUT/ios/wda-port.err" ] ||
    stop 'Lost exclusive port ownership. Check runner cleanup before retrying.'
  curl --noproxy '*' --fail --silent --show-error --retry 5 --retry-all-errors --retry-delay 1 \
    --max-time 4 http://127.0.0.1:18144/status >"$OUT/ios/wda-status.json" ||
    stop 'Readiness request failed. Check runner cleanup before retrying.'
  printf 'Run-owned iproxy PID: %s\n' "$proxy_pid"
  trap - EXIT HUP INT TERM
)
```

4. Confirm the run-owned forward still owns the port and check readiness and OS in the local status response before creating a session. The block closes its own forward on error. If launch was attempted but readiness fails, check the private launch log and a fresh process listing. Stop only a runner you can confirm this run started. If ownership is unclear, stop the procedure and report it before retrying. A connection reset during startup can be transient. Check USB pairing, port ownership, device lock and runner launch errors before updating anything. If the runner is missing, expired or incompatible, repair or update only that runner within authorization, then verify readiness again. Preserve the app under test and its data.
5. Use WDA's local HTTP API. Create a session with `POST /session` and `{"capabilities":{"alwaysMatch":{"bundleId":"net.wizardfactory.todayweather","shouldTerminateApp":false}}}`. Read the returned session ID. Decode the base64 `value` from `GET /screenshot` under the ignored run directory. Use `GET /session/<id>/window/size` for logical dimensions. Scale screenshot coordinates into points before `POST /session/<id>/wda/tap` with numeric `x` and `y`. Recheck the screen after layout changes, especially when disabling weather warnings moves the Save button. Never tap ads or unrelated notifications.
6. For SMK-08, verify the one approved schedule before saving, then use `POST /wda/homescreen` with `{}`. Verify the incoming app and test location before tapping the banner. If the banner disappears, swipe down from the top left to open Notification Center. On the unlocked XR a tap could reveal Open without launching the app. A full right swipe across the verified test row worked with `POST /session/<id>/wda/dragfromtoforduration` and numeric `fromX`, `fromY`, `toX`, `toY`, `duration` (0.16 seconds). Recheck the row before each gesture. Keep only the test notification crop from that screen. Record delivery, gesture, destination, any picker, and cleanup separately. Confirm the temporary records and pending deletions are gone. Live production registration still requires explicit approval.
7. End only your session with `DELETE /session/<id>`, stop a runner you started and close only your own `iproxy` process. Verify the listener is gone. Keep raw captures private. Report WDA evidence separately from helper receipts. Use `MANUAL_REQUIRED` for remaining operator-only steps or when authorized control cannot be established, with the specific reason.

## Status vocabulary and honest reporting

Every scenario row uses one of six statuses:

- **`PASS`:** Observed directly on the physical device with matching evidence for this exact candidate.
- **`FAIL`:** Observed defect, crash, overlap, missing text, test ad in Tier B, or lost state.
- **`MANUAL_REQUIRED`:** Interactive step requires operator touch/permission/system-settings action on the physical device and has not yet been executed.
- **`NOT_RUN`:** Applicable scenario was not executed in this run; state why.
- **`BLOCKED`:** Prerequisite missing or device/environment prevented execution.
- **`N/A`:** Scenario does not apply to this tier or PR scope (for example `SMK-05` live ads in Tier A-Core).

## Local evidence and PR reporting

1. **Raw evidence stays local and ignored.** Store all artifacts under ignored `reports/mobile-smoke/<YYYY-MM-DD>-<scope>/` (`$OUT`):
   ```text
   reports/mobile-smoke/<YYYY-MM-DD>-<scope>/
   ├── summary.md
   ├── android/
   │   ├── baseline.json
   │   ├── push-state.json
   │   ├── build-inputs.json / build-inputs.txt
   │   ├── launch.json / smk-01-launch.txt / smk-01-launch.png
   │   ├── font-scale-before.txt / font-scale-set-smk-04.json / font-scale-restore-*.json
   │   ├── crashes-pre-reboot.json / crash-logcat-pre-reboot.txt / events-logcat-pre-reboot.txt
   │   └── crashes-post-reboot.json / crash-logcat-post-reboot.txt / events-logcat-post-reboot.txt  # Tier B
   └── ios/
       ├── install-receipt.json
       ├── baseline.json
       ├── push-state.json
       ├── build-inputs.json / build-inputs.txt
       ├── launch.json / smk-01-launch.txt / smk-01-launch.png / smk-01-process.txt
       ├── crash-files-before.json / crashes-pre-reboot.json / new-app-crashes-pre-reboot.txt
       └── crashes-post-reboot.json / crash-files-after-post-reboot.json / new-app-crashes-post-reboot.txt  # Tier B
   ```
2. **Sanitized PR / release summary.** Share only a sanitized table in PR or release notes: candidate commit/PR, tier (`Tier A-Core` / `Tier A-Ads` / `Tier B`), device class and OS version (never personal names, UDIDs, or serials), per-scenario status, execution mode (`CLI`, `WebDriverAgent` or `Guided manual`), local evidence path, and explicit limitations or `MANUAL_REQUIRED` items.
3. **Never infer one platform or tier from another.** Passing Android CLI smoke does not pass iOS; passing Tier A does not satisfy Tier B.
4. **Accepted `app_state.json` scope limitation.** Push-state inspection validates the `migration` and `push` contract of native `app_state.json`; full native decode validity of unrelated UI/domain fields (`Place`, `Settings`, `UnitSettings`) in a hand-edited or partially corrupted file is out of scope for this local smoke helper.
