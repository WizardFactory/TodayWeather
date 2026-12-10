# Spec: Mobile physical-device smoke test guideline and verification skill (#3399)

Consumes [intent](../intent/issue-3399.md). Applies to native Android (`android/`) and native iOS (`ios/`) builds of TodayWeather (2.2.0+ ad/shell contract in [issue-3246](issue-3246.md) and parity screen IDs `S01`–`S12` in [android/parity.md](../android/parity.md) and [ios/parity.md](../ios/parity.md)).

## 1. Canonical guideline (`docs/operations/mobile-device-smoke.md`)

1. **Single source of truth.** `docs/operations/mobile-device-smoke.md` is the maintained authority for physical-device smoke testing across native Android and iOS. Linked operational docs (`docs/operations/android-release.md`, `ios/README.md`, `docs/operations/github-releases.md`) and `AGENTS.md` point here instead of duplicating scenario tables.
2. **Two verification tiers:**
   - **Tier A — PR / Debug smoke:** verifies feature or UI PRs before merge using `Debug` builds configured with live read-only server/photo/feedback inputs, Firebase config when relevant, and Google test ad units (`RELEASE_ADS=false` / `[config=Debug]`). Any uninstall, data wipe, or signature-conflict replacement on a physical phone requires explicit operator approval beforehand.
   - **Tier B — Release-candidate smoke:** verifies a release-signed upgrade candidate (`adb install -r` over the store APK on Android; TestFlight over the App Store build on iOS) with existing saved places, units, settings, alarms, and analytics choice preserved, R8/Release optimization active, production ads after consent (zero test ads), and restart stability.
3. **Nine core scenarios (`SMK-01`–`SMK-09`) plus optional/excluded boundaries:**
   - `SMK-01`: Preflight, device authorization/exclusion check, install metadata, private-input presence (names/booleans only, never values), and cold launch.
   - `SMK-02`: Onboarding and place management (`S01`, `S02`) — current location or search, add/switch/delete, plus Tier B upgrade state preservation.
   - `SMK-03`: Core weather and air screens (`S03`, `S04`, `S05`) — live server weather/air load, hourly/daily chart horizontal scroll, yesterday comparison, pull-to-refresh.
   - `SMK-04`: Bottom tab bar and locale/font-scale adaptation — 4-tab switching, default and enlarged font scale / long-label locale (e.g., German) with no unintended truncation, overlap, or broken bar height (labels may wrap and the bar may grow at large text sizes per `BA-8`), icon fallback when applicable, and TalkBack/VoiceOver accessibility labels and selected-tab state.
   - `SMK-05`: Ads and non-overlap (`2.2.0` contract, `BA-1`–`BA-12`, `PR-1`–`PR-5`) — Android full-width opaque bottom bar with fixed banner strip above it and no page content under the strip; iOS floating translucent tab menu with reserved banner strip above it and matching bottom content inset; background→foreground App Open return and banner restoration; **never click a real or test ad**.
   - `SMK-06`: Side menu and Korea-only screens (`S06`, `S10`, `S11`, `S12`) — menu open/close restores tab banner/viewport; Korea-only rows open warnings, nationwide weather, and nationwide air cleanly without showing a tab banner on pages over the tabs.
   - `SMK-07`: Settings, units, and themes (`S07`, `S08`) — unit toggle (e.g., °C/°F) and theme toggle (light/dark/photo) reflect on weather screens, then restore original settings.
   - `SMK-08`: Home screen widgets and notifications (`S09`) — widget refresh and tap-to-place entry; live push alarm registration/delivery/tap (`S09`) runs in Tier B or push-touching PRs using a distinguishable temporary alarm that is deleted and verified removed afterwards.
   - `SMK-09`: Stability, crash logs, restoration, and workspace hygiene — Android `adb logcat -d -b crash` and iOS `xcrun devicectl device info files --domain-type systemCrashLogs` / console error check show zero app crashes; restore test locale/font/theme/units/places; remove temporary private inputs from any build worktree and verify clean `git status`.
   - **Optional (`OPT`):** deep links (`OPT-01`) and share sheet (`OPT-02`) run when a PR touches linking, sharing, or entry routes.
   - **Explicitly out of scope:** Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`) until local Watch development provisioning profiles exist, and automated physical-device XCUITest driving (tracked separately).
4. **Safety, authorization, and privacy invariants:**
   - Every physical-device run requires explicit operator authorization for that run; background/emulator skills (`AGENTS.md` Android profiling rules) remain emulator-only by default.
   - Honor operator-managed local exclusion lists (such as `~/.agents/device-testing.md`) before enumerating or addressing devices; never commit personal device names, UDIDs, serials, locations, or tokens to Git.
   - Never run destructive commands (`adb uninstall`, `pm clear`, `adb install -d`, `devicectl device uninstall app`, `devicectl device settings reset`) without explicit per-action operator approval.
   - Never click any real or test ad during verification.
5. **Platform tool boundaries and status vocabulary:**
   - Android (`adb -s <serial>`): CLI-automatable for device discovery, package metadata, launch, `screencap`, `input tap/swipe/keyevent`, font-scale/locale overrides (with mandatory restore), and `logcat` capture. Note Samsung/OEM `uiautomator dump` flakiness fallback to `screencap` inspection.
   - iOS (`xcrun devicectl --device <udid>`): CLI-automatable for device discovery, `info lockState`, `info apps`, `process launch` (with `--console` where appropriate), `process terminate`, `capture screenshot`, and `info files --domain-type systemCrashLogs` / `copy from`. In-app taps, scrolling, Dynamic Type changes, and OS permission sheets remain **guided manual steps** unless an authorized physical-device XCUITest runner is used.
   - Every scenario row records one honest status: `PASS`, `FAIL`, `MANUAL_REQUIRED`, `NOT_RUN`, `BLOCKED`, or `N/A` (Tier A vs Tier B). Never mark an unexecuted manual step `PASS`.
6. **Evidence retention:** Raw screenshots, screen recordings, and device logs stay strictly local under ignored `reports/mobile-smoke/<YYYY-MM-DD>-<scope>/`. Shared PR comments and Git records contain only sanitized summaries (no serials/UDIDs, private URLs/keys, tokens, or personal saved places).

## 2. Project-local verification skill (`.agents/skills/verify-mobile-device/`)

1. Follows `create-verification-skill` and `writing-for-agents`:
   - `.agents/skills/verify-mobile-device/SKILL.md`: concise frontmatter trigger scoped to physical-device smoke verification of native TodayWeather Android/iOS builds, containing **Preflight & Authorization**, **Doctor**, **Drive** (Android CLI + iOS CLI/guided-manual), **Evidence**, **Cleanup**, and a pointer to `maintain-verification-skill` for drift audits.
   - `.agents/skills/verify-mobile-device/features/README.md`: baseline preconditions, driving conventions, proof/skip reporting rules, coverage boundary (including Apple Watch exclusion), and links to 5 feature recipes:
     - `features/startup-and-places.md` (`SMK-01`, `SMK-02`, `S01`–`S02`)
     - `features/weather-and-air.md` (`SMK-03`, `S03`–`S05`)
     - `features/navigation-and-ads.md` (`SMK-04`, `SMK-05`, bottom bar and 2.2.0 ads)
     - `features/settings-and-locales.md` (`SMK-06`, `SMK-07`, `S06`–`S08`, `S10`–`S12`)
     - `features/widget-and-lifecycle.md` (`SMK-08`, `SMK-09`, `S09`, widgets, crash logs, cleanup)
2. Relative symlinks for both supported agent hosts:
   - `.claude/skills/verify-mobile-device -> ../../.agents/skills/verify-mobile-device`
   - `.codex/skills/verify-mobile-device -> ../../.agents/skills/verify-mobile-device`
   - No hooks required.

## 3. Maintained document links

- `docs/operations/android-release.md` (Step 5 `Device gate`): link to `mobile-device-smoke.md` (Tier B and `SMK-01`–`SMK-09`) and retain the Android-specific signed upgrade / R8 checks without duplicating the shared scenario table.
- `ios/README.md` (`Physical device acceptance`): link to `../docs/operations/mobile-device-smoke.md` (Tier A/B and `SMK-01`–`SMK-09`) while retaining iOS-specific TestFlight/APNs/ATT acceptance details.
- `docs/operations/github-releases.md` (Android & iOS rows): add concise references to `mobile-device-smoke.md`.
- `AGENTS.md`: add a concise pointer under Verification/Android device rules noting that authorized physical-device smoke verification follows `docs/operations/mobile-device-smoke.md` and `.agents/skills/verify-mobile-device/SKILL.md` while respecting operator-managed local exclusion rules (`~/.agents/device-testing.md`) without committing device identifiers.
