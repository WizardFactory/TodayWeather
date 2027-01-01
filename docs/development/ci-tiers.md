# PR CI and release CI

Checks run in two tiers. **PR CI** answers "may this change merge?" within minutes. **Release CI** answers "is this exact commit fit to release?" and may take as long as that needs. AK set both rules on 2026-11-23: pull-request checks finish in minutes, and the release checks are precise even when they are slow.

| | PR CI | Release CI |
| --- | --- | --- |
| Question | May this change merge? | Is this commit fit to release? |
| Runs on | Every pull request that touches the target's paths, and the push to `master` | A named commit on manual dispatch, and nightly on `master` when the target changed |
| Time | Track time to feedback per target. Ten minutes is a reference point | No budget; job timeouts only |
| Contents | Source and snapshot consistency checks, unit and JVM tests, a build | Everything PR CI runs, on the same commit, plus emulator, simulator and browser suites, release-variant lint and builds, size, language and OS-version matrices |
| Needs | No emulator, simulator, device, provider network or secret | Hosted emulators and simulators; still no secret unless the target's release document names a protected environment |
| A failure stops | The merge of that pull request | The release: no candidate is tagged from a commit without a passed run |

`master` has no branch protection (2026-11-23), so neither tier is enforced by GitHub. The merge rule is the [SDLC policy](../../AGENTS.md)'s, and the release rule is each target's runbook.

## Placing a check

1. A check goes to PR CI when it is hermetic and fast: it reads the checkout, needs no device and no network beyond dependency downloads, and its result helps the author decide whether the change can merge.
2. A check goes to release CI when it needs an emulator, a simulator, a real browser session against a deployed site or a matrix of sizes, languages or OS versions, or when its cost is justified by integration or release risk.
3. Moving a check out of PR CI requires its place in release CI in the same change. No coverage is dropped to save time.
4. Release CI reruns the PR checks on the commit it verifies. PR CI is path-filtered, so it may never have run on that exact commit.
5. When release CI keeps finding one kind of defect, add a fast check of that kind to PR CI (a JVM or unit test of the same rule) and keep the slow one.
6. A nightly failure is fixed on `master` before the next candidate. A nightly run is early notice and no substitute for the run on the release commit.
7. Release CI workflows build no store binary, sign nothing and publish nothing unless the target's release document says so. Actions from outside GitHub and Gradle are pinned to a commit SHA.

A check that needs a private input, a physical device or store access belongs to neither tier. It is a manual gate of the target's runbook, with its evidence referenced in the release notes.

The landing site has two such commands: `npm run check:site-live` reads the public site, and `npm run check:site-copies` judges the operator's evidence files. Its hourly publisher runs in AWS CodeBuild, not in Actions. PR CI ([Landing page](../../.github/workflows/landing.yml)) tests all three offline with `npm run test:site`, together with the job's template. The [marketing release tool](../architecture/landing-site.md#marketing-release) runs by hand too; PR CI tests it with a local Git origin and a bucket in memory, and rebuilds the landing font with pinned tools. There is no release CI for the site: a merge into `master` is the release once the job runs in rolling mode ([runbook](../operations/landing-deploy.md#10-hourly-publication-of-the-generated-pages)).

## Merge, nightly and release decisions

The November 24 design treats PR latency as a feedback measure. Keep a reliable twelve-minute build when it catches merge defects. Record both time waiting for a runner and time executing. Prioritize changes using the time to the last required result and the regressions caught.

| Decision | Input and evidence | Owner and outcome |
| --- | --- | --- |
| Merge a change | Changed targets, including shared inputs, their PR checks and any pre-merge checks required for the impact. Bind extra visual checks to the latest PR head. | The PR author supplies results and the reviewer checks scope and revision before merge. A newer push supersedes earlier evidence. |
| Detect a regression on master | Run the target's full verification when relevant inputs changed. Reuse the release suite and selectors for full coverage. Record the assessed SHA and distinguish a skipped nightly from a completed test run. | The target maintainer investigates a failure, holds that target's next candidate and verifies the fix. A recurring failure should gain a small PR regression test. |
| Qualify a release candidate | Run the target's release procedure for the exact source and artifact identity. Store apps require a successful full verification on the named SHA, including the base PR checks. Link the run in the release record. | The operator checks the evidence before tagging or building the store candidate and carries out the runbook's signing, device and rollout steps. |

Android and iOS already share full verification between nightly and manual dispatch. For the WebApp, preserve the successful master-push artifact, its digest, the guarded deployment and the post-upload live smoke. For server1, retain the service and gather host runbooks. Server2 verifies its musl candidate ahead of a future rollout. The target inventory below distinguishes existing automation from operator checks. The first proposed change to pre-merge coverage is limited to the [iOS forecast header pilot](../../plans/issue-3089.md#forecast-header-pilot). [iOS decision flow at the pre-pilot revision](diagrams/ios-ci-decisions.html) · [Editable source](diagrams/ios-ci-decisions.json) · [Target release runbooks](../operations/github-releases.md)

## Targets

Durations are the wall time of successful pull-request runs read from GitHub Actions on 2026-11-23 (the last 12 to 20 runs of each workflow unless a row says otherwise), queueing included: from the run's creation to the completion of its successful attempt, so a rerun counts from the first attempt's creation.

| Target | PR CI | Measured | Release CI | State |
| --- | --- | --- | --- | --- |
| Android app (`android/`) | [Android](../../.github/workflows/android.yml) | median 1.8 min, longest 9.4 min | [Android release verification](../../.github/workflows/android-release.yml) | Split as described below |
| iOS app (`ios/`) | [iOS](../../.github/workflows/ios.yml) | Before the split: median 99.7 min, longest 202.1 min with macOS runner queueing; 43 and 51 min of job time after [#3131](https://github.com/WizardFactory/TodayWeather/pull/3131). After ([#3157](https://github.com/WizardFactory/TodayWeather/pull/3157), one run): 22.3 min, made of 10.0 min macOS queueing and a 12.3 min job | [iOS release verification](../../.github/workflows/ios-release.yml) | Split as described below. Measure queue time separately from package tests and compilation in [#3089](https://github.com/WizardFactory/TodayWeather/issues/3089) |
| Webapp (`web/`, `packages/`) | [Web app](../../.github/workflows/web.yml), [Design system](../../.github/workflows/design-system.yml) | median 3.0 and 3.6 min | [Webapp guarded release](../../.github/workflows/web-release.yml) checks the Release, the artifact, the page the artifact links to and the live site after upload; [Web live smoke](../../.github/workflows/web-live-smoke.yml) | Split. Since #3277 WA-2 the Web app workflow also installs WebKit and Firefox and runs the document policy cases in them. One measured run with them ([run 46967136399](https://github.com/WizardFactory/TodayWeather/actions/runs/46967136399), pull request, 2026-12-02): job `verify` 4 min 29 s wall time, of which the three-browser install took 38 s and `npm run test:e2e` 2 min 55 s (162 passed, including the 8 WebKit and 8 Firefox policy cases). One run, not a median. Since #3277 WA-4 it also makes the fixture ads build (`npm run build:web:ads-fixture`, under 2 s locally) and runs the ads suite (`npm run test:e2e:ads`; by `--list` at the end of the #3296 review: 23 Chromium, 2 WebKit and 2 Firefox cases; the ad-free suite has 190 Chromium, 9 WebKit and 9 Firefox cases). Every browser-test step runs in a network namespace that leads nowhere (`scripts/web-e2e-offline.sh`). With the first composition (17 Chromium cases and the CS-4 case in WebKit and Firefox) its Chromium and WebKit part took 33 s in one local run (2026-12-03, Apple Silicon; Firefox did not start locally). A `master` push that builds an ads candidate (release switch on) adds an ad-free test build and the `@candidate` cases. First CI run of WA-4 ([run 47034018627](https://github.com/WizardFactory/TodayWeather/actions/runs/47034018627), pull request #3296, 2026-12-03): ad-free browser suite 4 min 4 s, ads suite 59 s, job about 6.5 min, measured with the first composition. One run, not a median. |
| Backend server1 (`server/`) | [Gather offline](../../.github/workflows/gather-offline.yml), [RSS offline](../../.github/workflows/rss-offline.yml) | median 16.9 and 2.2 min | None in Actions: an operator rollout per host ([GitHub Releases](../operations/github-releases.md)) | Gather offline is the longer of the two checks |
| Backend server2 (`server2/`) | [Server2](../../.github/workflows/server2.yml) | median 54.0 min, longest 169.1 min before sharding; median 16.0 min (5 runs from 2026-11-23 05:00 UTC) after [#3140](https://github.com/WizardFactory/TodayWeather/pull/3140) and [#3148](https://github.com/WizardFactory/TodayWeather/pull/3148) | The same workflow builds and verifies the musl candidate | Sharded; [#3139](https://github.com/WizardFactory/TodayWeather/issues/3139) continues |
| Repository | [Repository artifacts](../../.github/workflows/artifact-policy.yml) | median 0.7 min | — | PR CI only |

This document defines the tiers for all targets. Android and iOS are split as described below; the other rows record where each target stands, and their splits are separate work.

## Android

PR CI runs the JVM suites of every module, the imported-asset, corpus, route-table and reference consistency checks, the release tools' checks (among them `tools/release/test-release-ads.sh`: release packaging needs the app ID, banner and App Open units, with made-up IDs, #3262), and the build without `client/`. Both jobs compile the debug instrumentation test target and `:baselineprofile` (one variant; both share its sources), whose variants are release-type only, so `assembleDebug` alone would skip it (#3224); generating the profile needs a device and stays manual ([android/README.md](../../android/README.md#baseline-profile)).

PR runs of the release workflow check lint and the called PR jobs without starting the emulator matrix.

Release CI is [Android release verification](../../.github/workflows/android-release.yml). It holds no secret, builds debug and test APKs only, and installs them on hosted emulators that stay offline while the app is installed. R8 shrinks only the release build, so neither tier runs it: the operator's release build is the first ([runbook, step 4](../operations/android-release.md#4-build-and-sign)), and the device gate the first run of the shrunk code.

| Job | What it checks |
| --- | --- |
| PR checks on the commit | Both jobs of the PR workflow, on the verified commit |
| Release lint | `./gradlew lintRelease` for every module |
| Device suites, phone API 36 | `device-tests`, `parity`, `window-fit`, `settings-handoffs` |
| Device suites, phone API 24 | `device-tests` |
| Device suites, tablet API 36 | `shell-fit`, `window-fit` |
| Device suites, foldable API 36 | `shell-fit`, `window-fit` with the fold steps |
| Verified commit | Fails unless every job above passed, and names the commit |

| Suite | Runner under `android/tools/` | Tests |
| --- | --- | --- |
| `device-tests` | `release-ci/run-device-tests.sh` | `CoreOnDeviceTest`, `PullRefreshDeviceTest`, `EntryIntentTest` with the migration held, `AppOpenDeviceTest` and `ScrollOffsetDeviceTest` with the offline App Open fixture, `BottomAreaDeviceTest` (BA-11, BA-12 with a stand-in banner) with gesture navigation, at font 2.0 with three-button navigation and in landscape, each asserting the navigation mode in effect (API 29+; three-button on API 24) and its banner state, `WidgetEntryDeviceTest` with the offline weather fixture (widget taps opening their place, tab and pollutant, #3487), and `NotificationNavigationDeviceTest` with the offline regional fixture (cold and warm taps, foreground actions, stale targets and matched warnings, #3488) |
| `parity` | `parity-reference/run-native-smoke.sh` | `ParityDeviceTest` in Korean and English |
| `shell-fit` | `large-screen/run-shell-fit.sh` | `ShellFitDeviceTest` with gesture and three-button navigation, on the tablet and the foldable |
| `window-fit` | `large-screen/run-window-fit.sh` | `WindowFitDeviceTest`: split screen, rotation, fold, font scale 1.0 and 1.3 |

`release-ci/run-suites.sh` runs a job's suites in turn and reports their results. The main device, parity and large-screen suites read adb's status and the raw instrumentation status of each test (`instrument` and `instrumentation_passed` in `emulator/offline.sh`): a failed adb, or a failed, crashed, ignored or assumption-skipped test fails it, where the plain `OK (N tests)` line would count a skipped test as run. PR CI checks this with recorded outputs and an adb test double (`emulator/test-instrumentation-passed.sh`, `release-ci/test-runners.sh`).

The API 36 phone job also runs `SettingsHandoffTest` through `emulator/run-settings-handoffs.sh` on its disposable Google APIs image. After the runner confirms the selected emulator is online and booted, it builds a separate APK pair with an empty `TW_SERVER_URL` and `TW_MAIL_TO=feedback@example.com`. It runs offline in `ko-KR` and `en-US`, checks successful instrumentation and both locale captures, and requires a Korean `nullschool.png` or `nullschool-no-browser.png` capture. The existing device archive includes the logs and screenshots.

The `device-tests` runner uses Python 3 to bound adb calls, including cleanup. The default is 60 seconds per call, 120 seconds for an install and 900 seconds for instrumentation. A deadline logs the adb step and returns status 4 after sending TERM and then KILL to the command's process group. A failed or interrupted install can leave work pending inside Android. The runner leaves networking disabled if the install outcome or subsequent package removal is uncertain. The suite driver stops after a supervision or cleanup failure to avoid starting another suite on that emulator. The runner self-test exercises these paths under both `sh` and `dash`. On Ubuntu both commands select dash.

Start a run for a commit and read its result:

```sh
gh workflow run android-release.yml --ref <branch or tag at that commit> -f ref=<full SHA>
gh run list --workflow android-release.yml --limit 5
gh run view <run id> --json conclusion,jobs --jq '.conclusion, (.jobs[] | "\(.name): \(.conclusion)")'
```

A device job can fail for a reason of the hosted runner: an emulator that does not finish booting, or a slow one on which a test's own time limit runs out. Run the failed jobs again once with `gh run rerun <run id> --failed`; a job that fails again is a finding to look into, not something to rerun until it passes.

The run's title and its `Verified commit` job name the commit. `ref` is required and must be the full 40-character SHA of the commit that gets checked out: a run of a branch name would not say which commit it verified, so it fails. `--ref` must point at that same commit, because the jobs, the called PR workflow included, are those of the commit the run starts from; a run started from another commit fails at once. For the head of `master` use `--ref master -f ref=$(git rev-parse origin/master)`. For an earlier commit, push a branch at it first (`git push origin <full SHA>:refs/heads/verify/<name>`) and start the run from that branch. The nightly run is scheduled for 02:30 Asia/Seoul (17:30 UTC). GitHub starts this repository's scheduled runs hours late: the six runs from 2026-11-24 to 2026-11-29 started 5.4 to 9.9 hours after that time, so expect it between about 08:00 and 12:30 Asia/Seoul. It does nothing when no input of the Android PR workflow (the paths that start it: `android/`, the client sources it imports, the server routes it reads) and neither workflow changed since the last passed nightly run.

The suites that need a Cordova APK, the Firebase configuration, the production server, a Play Store image, an emulator of the reference captures' type, a physical device or the signed release APK are not in release CI. They are the manual gates of the [Android release runbook](../operations/android-release.md#manual-gates); the gates that need a Cordova APK are not run since 2026-11-24.

## iOS

PR CI is [iOS](../../.github/workflows/ios.yml), one macOS job and no simulator:

1. In the full checkout, the import tools and generators run again and must change nothing under `ios/` (client assets, golden corpus, chart scenes, push requests, weather timing, air scales, settings steps, ad privacy entries, hand-back starts, the server route table). They read `client/` and `android/` and need the macOS `jsc` shell.
2. `client/`, `android/`, `tw.ios/`, `ta.ios/` and `applewatch/` are removed; everything after builds as the standalone app.
3. `swift test` runs the package tests of `ios/Core` on macOS (the Apple Watch suite `TWWatchTests` included), then `ios/tools/ads/test_check_release.py` the release archive's ad check cases (#3263: app ID, banner and App Open units and a marketing version of 2.2.0 or later required; a malformed app ID refused), `test_check_tab_switch.py` the tab-switch check's judgement and the Watch tool cases (#3340, seconds): `ios/tools/watch-manual/test_fixture_server.py` for the manual's fixture server (time shift, readiness only after listening, a request log without paths), `ios/tools/test_watch_simulator.py` for the release job's simulator choice and `ios/tools/test_watch_test_summary.py` for its test-count verdict.
4. `xcodebuild build-for-testing` compiles the app with its app-hosted test bundle, and the UI tests, for the iOS Simulator, and the `TodayWeatherWatch` scheme (Watch app, complication extension and `TWWatchTests`) for the watchOS Simulator, without booting one.

Release CI is [iOS release verification](../../.github/workflows/ios-release.yml). It reruns the PR job on the commit, then runs the scheme's app-hosted suites on the iPhone 17 simulator (iOS 26.5) in the standalone checkout. That includes the screenshot comparisons and the IN-18 size and language matrix; tests that need production access or a Cordova build skip without their variables. When a comparison fails, the renders and difference images are uploaded as `screenshot-compare-<run>-<attempt>`. It signs nothing and holds no secret.

| Job | What it checks |
| --- | --- |
| PR checks on the commit | The PR job above, on the verified commit |
| Watch tests on a watchOS simulator | `xcodebuild test` of the `TodayWeatherWatch` scheme (#3340): the `TWWatchTests` suite on the newest available watchOS runtime's smallest Watch, chosen by `ios/tools/watch-simulator.py` without a fixed model or version (the newest available watchOS runtime first, then its smallest case; with no simulator on that runtime a `tw_ci_watch` one it creates and the job deletes; no watchOS runtime fails the job). The `xcresulttool` test list and summary are uploaded as `watch-tests-<run>-<attempt>`, and `ios/tools/watch_test_summary.py` fails the job unless at least one test passed and none failed or was skipped |
| App-hosted suites on the simulator | `xcodebuild test` of the `TodayWeather` scheme without a selector, so new tests run too. Tests that need production access or a Cordova build (`AirLiveTests`, `ProductionNationTests`, `CordovaUpgradeTests`) skip without their variables, as they did before. Then the `bottom` and `favorites` modes of `ios/tools/places-ui/run-places-ui.sh` (XCUITest, local fixture server, ad hoc signing, no secret) on its own `tw_ci_places` simulator: `bottom` verifies Saved Places' last row lies above the rounded menu and a coordinate tap opens its place (#3261 BA-12), and `favorites` verifies saved-place row taps open Hourly after cancelling weather-header search, cancelling in-tab search while focused, and leaving a focused search input and returning to Saved Places (#3435 AC3); their logs and screenshots are uploaded as `places-ui-bottom-<run>-<attempt>` and `places-ui-favorites-<run>-<attempt>` |
| Verified commit | Fails unless all three jobs passed, and names the commit |

A pull request that changes the Watch sources, `TWWatch`, `TWWatchTests`, the Watch scheme, `ios/tools/watch-simulator.py` or `ios/tools/watch_test_summary.py` also starts the release workflow (on GitHub's merge commit), so the Watch suite runs on a simulator before merge.

Start it and read it as for Android, from a branch or tag at the commit: `gh workflow run ios-release.yml --ref <branch or tag> -f ref=<full SHA>`. The nightly run is scheduled for 03:00 Asia/Seoul (18:00 UTC) and starts late in the same way: the five runs from 2026-11-25 to 2026-11-29 started 5.0 to 7.7 hours after that time, about 08:00 to 10:45 Asia/Seoul. It does nothing when no input of the iOS PR workflow and neither workflow changed since the last passed nightly run.

**Before merging an iOS pull request that can change what the app draws**, run iOS release verification on its head and link the passed run in the pull request. This covers a view, a layout, a font, an image, a screenshot reference or a tolerance, and also logic whose output appears on screen (formatting, units, texts, the data a page shows), even when package tests cover it:

```sh
gh workflow run ios-release.yml --ref <branch> -f ref=<full SHA of the head>
```

PR CI no longer runs the screenshot suites, so this run is what keeps a visual regression out of `master`. The branch must be in this repository and contain `ios-release.yml`; a branch made before the workflow existed merges `master` first. For a pull request from a fork, a maintainer first reviews its diff at one head, because the run executes that code with this repository's permissions. Only then does the maintainer push that reviewed full SHA, and no other, to a branch here (`git push origin <reviewed full SHA>:refs/heads/verify/<name>`), run release verification from that branch with the same SHA, link the run, and delete the branch. A commit pushed to the fork after the review is reviewed again before it runs. A run started by a pull request event, which happens when the pull request changes the release workflow or a forecast header pilot input, checks GitHub's merge commit and not the head, so it is not this run. Only a change that cannot alter what is drawn may skip it: tools, documents, CI, and tests that do not touch rendering. The nightly run catches the rest, for changes under the iOS PR workflow's paths.
