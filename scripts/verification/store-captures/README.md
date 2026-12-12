# Localized native store captures (#2613 step 2)

The store package targets seven representative device locales. Play uses the full
device tag. App Store Japanese and Korean use `ja` and `ko`; the other App Store
directories use the full tag. The same saved Seoul example runs on every device.
The system region controls the app shell and launcher. The Korean set opens the
Air tab. Other regions open the forecast's air detail sheet with three tabs in the
shell. The store frames preserve the #3122 layout, display sizes and existing brand
names. See the [maintained package and capture background](../../../docs/operations/cordova-store-release.md#versioned-listing-drafts).

## Candidate inputs and receipts

Use a clean checkout at the agreed integration SHA, without native private inputs.
Install Pillow in the Python environment used to write and validate native
receipts. Use a fresh ignored result directory, for example
`reports/verification/2613-store-captures/<candidate-sha>/`. The real tests use
the existing native flows, the simulator's Home Screen and the AVD launcher. The
Seoul corpus is an offline recording of server1's Korean response. For each
language the fixture returns what server1 returns: the same catalog key, chosen
from the recorded grade, in that language (`server-strings.json`, copied from
`server/locales`). Station, address and KMA/KECO source text stay Korean, as in
server1. It represents the time in the recorded response. The app supplies its
own in-app text and widget layouts.

- On macOS with Xcode 26.6 and the iOS 26.5 runtime, use unmodified
  `tw*` template UDIDs for iPhone 17 Pro Max and iPad Pro 13-inch (M5).
  Run the commands below for each tag printed by `capture.py locales`.
  Each command owns a fresh simulator and a fresh output directory. The iOS
  simulator build uses an ad hoc identity for App Group entitlements, without
  a certificate or provisioning profile. The runner sets the disposable
  simulator's global language and region before the first boot and verifies
  them after boot. The runner seeds the localized city
  in the fresh simulator's app container before launch and verifies the selected
  saved place there after the test. The UI test verifies the forecast's visible
  city and the same city and reading on the widget page.
  For non-English sets it also records the visible localized Add Widget control
  from SpringBoard. The native receipt revalidates that system observation
  separately from the simulator preferences, forecast and widget readings.
- On an Android SDK host, install the API 36 Google APIs system image and SDK
  emulator. Set `TW_STORE_SYSTEM_IMAGE` for the host ABI if necessary.
  The store runner owns a disposable Pixel 8 AVD, wipes it for each locale
  and builds the Debug app and instrumentation APK at the current checkout.
  The optional `ko-KR:KR` argument selects a single-language smoke.
- Preserve the raw folders, capture JSON, device records, fixture and logs.
  Inspect every screen for correct UI language, chart data and layout. The runners
  verify the visible widget city and reading before capture. The Android emulator
  checks the launcher accessibility tree on each intended page. The iOS simulator
  checks the exact Home Screen screenshot through Vision text recognition. Native
  receipts record the observed tab IDs and widget evidence. Final artwork still
  needs visual review.

```sh
ios/tools/manual/run-manual-capture.sh --no-ads --store --locale "$LOCALE" "$RUN/iphone69/$LOCALE" "$IPHONE_UDID"
ios/tools/manual/run-manual-capture.sh --no-ads --store --locale "$LOCALE" "$RUN/ipad13/$LOCALE" "$IPAD_UDID"
android/tools/store/capture.sh --localized "$RUN/android"
```

With Pillow, Python Playwright and its matching headless Chromium, compose the exact integrated candidate.
The Android crop is measured from the captured viewport on the chosen profile.
Keep each iOS frame whole. The command accepts 21 native capture receipts bound
to the candidate, rejects synthetic receipts and duplicate images, and emits
70 App Store PNGs plus 42 Play JPEGs and a manifest. Keep the composed package
outside Git with the raw evidence. Use `capture.py synthetic-receipt` and the
composer's `--synthetic-fixture` mode for generated images. That mode writes a
manifest marked `synthetic-fixture-composition` and carries no device observations.
Native receipts carry both the original file SHA-256 and a SHA-256 over decoded
dimensions and RGBA pixels. Re-encoding the same screen with different PNG
metadata still fails the duplicate check, both inside one device/locale set
and across the entire native package.

```sh
python3 client/fastlane/compose_store_screenshots.py --localized \
  --out "$RUN/package" --android "$RUN/android" \
  --iphone "$RUN/iphone69" --ipad "$RUN/ipad13" \
  --crop-top "$STATUS_PX" --crop-bottom "$NAVIGATION_PX" --chromium "$CHROMIUM" \
  --commit "$SHA" --capture-commit "$SHA" --captured-on "$DATE"
```

GitHub Actions smoke artifact names include the exact candidate SHA. A Korean
smoke checks the capture route while native localization is in development.
For iOS, `ios-setup-<display>-<locale>-<SHA>` contains the stage log, including
template creation, Simulator boot progress, timeouts and cleanup. The matching
`raw-ios-<display>-<locale>-<SHA>` contains any emitted build, test and export
logs as well as native captures when the tests succeed.

The normal Repository artifacts PR job runs the device-free checks with
`python3 -m unittest discover -s scripts/verification/store-captures`.

## Hosted production

When AK identifies the integrated candidate SHA, dispatch the registered
**Repository artifacts** workflow on the preparation branch (or the integration
branch once it contains the tools), passing the full candidate SHA. The dispatch
uses a workflow filename already registered on the default branch. The reusable
workflow runs from the selected dispatch ref; every job checks out and verifies
the immutable candidate SHA. The candidate must already contain the capture tools
and native localization. The dispatch ref does not need a source edit.

```sh
gh workflow run artifact-policy.yml --repo WizardFactory/TodayWeather \
  --ref feat/2613-localized-store-captures -f store_capture_sha="$SHA" -f store_capture_mode=full
```

The explicit dispatch runs 14 iOS captures and seven Play captures, then composes
the 112-file package. Use the resulting run to download
`localized-store-package-<SHA>`, `raw-android-<SHA>` and the 14
`raw-ios-<display>-<locale>-<SHA>` artifacts. The manifest is inside the package
at `screenshots/manifest.json`. Artifacts are retained for 30 days; download
the inspected package and raw evidence before they expire. The full run also
keeps device text-size readbacks in `layout-android-<SHA>` and
`layout-ios-<display>-<locale>-<SHA>`, outside the originals and package. These
record the captured devices' settings. Use separately measured native layout
tests for larger-type widths, line counts and overflow.

Pushes to the preparation branch run the Korean smoke. A manual smoke accepts
`store_capture_locale=fr-FR` to exercise the French app and widgets on a
candidate containing those catalogs and the regional shell. The candidate check
reports missing iOS locale resources before starting the device jobs. Ordinary
artifact checks keep their existing triggers and scope.
