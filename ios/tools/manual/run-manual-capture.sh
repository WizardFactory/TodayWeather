#!/bin/sh
# IN-18 part 3 (#2967): the screenshots of the native user manual (docs/user/ios-app) from the running app.
#   run-manual-capture.sh [--no-ads [--store [--locale <language-REGION>]]] <out-dir> <tw* iPhone or iPad simulator udid>
# --no-ads (#3122): the app is built with empty TW_ADMOB_BANNER_IOS and TW_ADMOB_APP_OPEN_IOS, so AdsSettings is nil
# (#3263: a build serves ads only with the banner unit): no UMP, no Ads SDK start and no ad request; the test then fails
# any screenshot with a banner. No app code changes.
# --store (with --no-ads): testCaptureTheStoreScreens instead, the App Store images (store-0N-*) with Seoul saved, the
# last on the Home Screen with the app's widgets, on a simulator the run creates and deletes.
# Builds the app and the UI tests ad hoc signed (the app needs its App Group entitlement to finish its start) into
# ios/build/DerivedData with ios/Private.xcconfig (TW_SERVER_URL, TW_PLACES_API_KEY_IOS): read-only weather, geocode,
# nationwide and warning GETs to the legacy server and Places predictions from Google. No GoogleService-Info.plist is
# in the build, so no FCM token exists and no push request or Firebase call can be made; the journey discards its
# alarm edits. The run touches only the app: it uninstalls it, sets the simulator's position to Seoul City Hall,
# installs the app and grants it location while in use, writes the answer "Ask App Not to Track" to the TCC database
# (no UMP explainer over the page), runs ManualUITests with TEST_RUNNER_TW_MANUAL_UI=1 (the app in Korean) and exports
# the named screenshots to <out-dir>/raw. The server host and the Places key are parsed with Python and replaced by
# placeholders in every saved log, which are then scanned for them. The app is uninstalled at the end.
set -eu
ADS=on
if [ "${1:-}" = --no-ads ]; then ADS=off; shift; fi
STORE=0
if [ "${1:-}" = --store ]; then STORE=1; shift; fi
if [ "$STORE" = 1 ] && [ "$ADS" != off ]; then echo "--store needs --no-ads" >&2; exit 2; fi
LOCALE=ko-KR
LOCALIZED=0
if [ "${1:-}" = --locale ]; then
  [ "$STORE" = 1 ] || { echo "--locale needs --no-ads --store" >&2; exit 2; }
  LOCALE=${2:?locale is required}
  LOCALIZED=1
  shift 2
fi
OUT=$1
UDID=$2
BUNDLE=net.wizardfactory.todayweather
TEST=testCaptureTheManual
[ "$STORE" = 0 ] || TEST=testCaptureTheStoreScreens
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
run_phase() {
  if [ "$LOCALIZED" = 1 ]; then
    python3 "$HERE/run-simulator-phase.py" "$@"
  else
    shift 2
    if [ "$1" = --capture ]; then shift; fi
    "$@"
  fi
}
wait_for_boot() {
  if [ "$LOCALIZED" = 1 ]; then
    run_phase "$1" 360 xcrun simctl bootstatus "$UDID" -b
  else
    xcrun simctl bootstatus "$UDID" -b >/dev/null
  fi
}
LIST=$(run_phase template-lookup 60 --capture xcrun simctl list devices)
NAME=$(printf '%s\n' "$LIST" | grep "$UDID" | sed 's/ (.*//; s/^ *//')
case "$NAME" in tw*) ;; *) echo "refusing simulator '$NAME' ($UDID): only tw* simulators of this project" >&2; exit 2 ;; esac
CAPTURE="$IOS/../scripts/verification/store-captures/capture.py"
if [ "$LOCALIZED" = 1 ]; then
  case " $(python3 "$CAPTURE" locales) " in *" $LOCALE "*) ;; *) echo "Unsupported locale: $LOCALE" >&2; exit 2 ;; esac
  SOURCE=$(python3 "$CAPTURE" source)
  [ ! -e "$IOS/Private.xcconfig" ] || { echo "Use a clean checkout without private inputs for localized store capture" >&2; exit 2; }
  mkdir -p "$(dirname "$OUT")"
  mkdir "$OUT"
else
  mkdir -p "$OUT"
fi
OUT=$(cd "$OUT" && pwd)
HOST=
KEY=
if [ "$LOCALIZED" = 0 ]; then
PRIVATE="$IOS/Private.xcconfig"
[ -f "$PRIVATE" ] || { echo "ios/Private.xcconfig is needed (TW_SERVER_URL, TW_PLACES_API_KEY_IOS)" >&2; exit 2; }
# The private values, parsed with Python (never printed): the server's host and the Places key.
eval "$(python3 - "$PRIVATE" <<'PY'
import shlex, sys
from urllib.parse import urlsplit
values = {}
for line in open(sys.argv[1], encoding="utf-8"):
    if "=" in line and not line.lstrip().startswith("//"):
        k, v = line.split("=", 1)
        values[k.strip()] = v.strip()
server = values.get("TW_SERVER_URL", "").replace("$()", "")
host = urlsplit(server).hostname or ""
key = values.get("TW_PLACES_API_KEY_IOS", "")
if not host or not key:
    sys.exit("ios/Private.xcconfig needs TW_SERVER_URL and TW_PLACES_API_KEY_IOS")
print(f"HOST={shlex.quote(host)}; KEY={shlex.quote(key)}")
PY
)"
fi
redact() { python3 -c 'import sys
host, key = sys.argv[1], sys.argv[2]
text = sys.stdin.read()
for value, replacement in ((host, "<server>"), (key, "<places-key>")):
    if value:
        text = text.replace(value, replacement)
sys.stdout.write(text)' "$HOST" "$KEY"; }
# --store changes the Home Screen (it removes the other apps' widgets and adds the app's), so it runs on a simulator this
# run creates (the given simulator's device type and runtime, Korean system language) and deletes on every exit; the
# given simulator is not booted, shut down or changed. Cleanup deletes only the device this run created (its UDID, or
# its run-unique name when an exit interrupts the creation) and fails the run when the deletion cannot be confirmed.
STORE_DEVICE=tw_store_capture_$(uuidgen | tr -d - | cut -c1-12 | tr 'A-F' 'a-f')
CREATED=
CREATING=
FIXTURE_PID=
# The created device's UDID; or, when an exit interrupts simctl create, the device found by the run-unique name (only
# once this run started creating it). A failed lookup is reported with the name, for manual removal.
created_udids() {
  if [ -n "$CREATED" ]; then echo "$CREATED"; return 0; fi
  [ -n "$CREATING" ] || return 0
  LIST=$(run_phase cleanup-lookup 30 --capture xcrun simctl list devices) || { echo "cleanup: cannot list simulators; check for $STORE_DEVICE" >&2; return 1; }
  printf '%s\n' "$LIST" | sed -n "s/^ *$STORE_DEVICE (\([0-9A-F-]*\)).*/\1/p"
}
cleanup() {
  status=$?
  set +e
  if [ -n "$FIXTURE_PID" ]; then kill "$FIXTURE_PID" 2>/dev/null; wait "$FIXTURE_PID" 2>/dev/null; fi
  if [ "$STORE" = 1 ]; then
    UDIDS=$(created_udids) || { [ "$status" -ne 0 ] || status=6; }
    for u in $UDIDS; do
      run_phase cleanup-shutdown 30 xcrun simctl shutdown "$u" 2>/dev/null
      run_phase cleanup-delete 45 xcrun simctl delete "$u"; deleted=$?
      if LIST=$(run_phase cleanup-verify 30 --capture xcrun simctl list devices) && ! printf '%s\n' "$LIST" | grep -q "($u)"; then
        :
      else
        echo "cleanup: could not confirm that the simulator $u ($STORE_DEVICE) was deleted (simctl delete exit $deleted)" >&2
        [ "$status" -ne 0 ] || status=6
      fi
    done
  else
    xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
FIXTURE_URL=
if [ "$LOCALIZED" = 1 ]; then
  echo "phase=fixture-start started timeout=45s"
  python3 "$CAPTURE" serve "$LOCALE" "$OUT/fixture-requests.jsonl" "$OUT/fixture-port" &
  FIXTURE_PID=$!
  i=0
  until [ -s "$OUT/fixture-port" ]; do
    if ! kill -0 "$FIXTURE_PID" 2>/dev/null; then
      status=1
      wait "$FIXTURE_PID" || status=$?
      FIXTURE_PID=
      echo "phase=fixture-start status=$status: fixture exited before readiness" >&2
      exit "$status"
    fi
    i=$((i + 1))
    [ "$i" -le 45 ] || { echo "phase=fixture-start status=124: offline fixture not ready after 45 seconds" >&2; exit 124; }
    sleep 1
  done
  echo "phase=fixture-start status=0"
  FIXTURE_URL=http://127.0.0.1:$(cat "$OUT/fixture-port")
fi
if [ "$STORE" = 1 ]; then
  LIST=$(run_phase simulator-inventory 60 --capture xcrun simctl list devices) || {
    status=$?
    echo "cannot list simulators" >&2
    exit "$status"
  }
  ! printf '%s\n' "$LIST" | grep -q " $STORE_DEVICE (" || { echo "a simulator named $STORE_DEVICE exists already" >&2; exit 2; }
  DEVICES=$(run_phase template-config 60 --capture xcrun simctl list devices -j)
  CONFIG=$(printf '%s\n' "$DEVICES" | python3 -c 'import json, shlex, sys
udid = sys.argv[1]
for runtime, devices in json.load(sys.stdin)["devices"].items():
    for d in devices:
        if d["udid"] == udid:
            print("TYPE=" + shlex.quote(d["deviceTypeIdentifier"]) + "; RUNTIME=" + shlex.quote(runtime))
            sys.exit(0)
sys.exit(f"simulator template {udid} is missing from inventory")' "$UDID")
  eval "$CONFIG"
  if [ "$LOCALIZED" = 1 ]; then
    case "$TYPE" in
      com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max) DEVICE=iphone69 ;;
      com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5*) DEVICE=ipad13 ;;
      *) echo "Unsupported store simulator type: $TYPE" >&2; exit 2 ;;
    esac
  fi
  CREATING=1
  CREATED=$(run_phase simulator-create 120 --capture xcrun simctl create "$STORE_DEVICE" "$TYPE" "$RUNTIME")
  UDID=$CREATED
  [ "$LOCALIZED" = 0 ] || echo "Simulator $UDID ($TYPE / $RUNTIME)"
  if [ "$LOCALIZED" = 0 ]; then
    xcrun simctl boot "$UDID"
    wait_for_boot initial-bootstatus
    xcrun simctl spawn "$UDID" defaults write -g AppleLanguages -array "$LOCALE"
    xcrun simctl spawn "$UDID" defaults write -g AppleLocale "${LOCALE%-*}_${LOCALE#*-}"
    xcrun simctl shutdown "$UDID"
  fi
fi
LIBRARY="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library"
TCC="$LIBRARY/TCC/TCC.db"
if [ "$LOCALIZED" = 1 ]; then
  # Apply the system locale to the newly created device before its first boot.
  GLOBAL_PREFS="$LIBRARY/Preferences/.GlobalPreferences.plist"
  run_phase set-system-locale 30 python3 "$CAPTURE" ios-locale "$LOCALE" "$GLOBAL_PREFS"
fi

DERIVED="$IOS/build/DerivedData"
STORE_LABELS=
STORE_CITY=
STORE_TEMPERATURE=
STORE_SPRINGBOARD_ADD=
if [ "$LOCALIZED" = 1 ]; then
  DERIVED="$OUT/DerivedData"
  STORE_LABELS=$(python3 "$CAPTURE" labels "$LOCALE")
  STORE_CITY=$(python3 "$CAPTURE" city "$LOCALE")
  STORE_TEMPERATURE=$(python3 "$CAPTURE" temperature "$LOCALE")
  STORE_SPRINGBOARD_ADD=$(python3 "$CAPTURE" springboard-label "$LOCALE")
  set -- "TW_SERVER_URL=$FIXTURE_URL" TW_PLACES_API_KEY_IOS=
else
  set --
fi

NO_ADS=
[ "$ADS" = on ] || NO_ADS="TW_ADMOB_BANNER_IOS= TW_ADMOB_APP_OPEN_IOS="
# shellcheck disable=SC2086 # NO_ADS is two build settings or nothing.
run_phase build-for-testing 960 xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$DERIVED" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGNING_REQUIRED=YES \
  DEVELOPMENT_TEAM= "$@" COMPILER_INDEX_STORE_ENABLE=NO TW_WEATHER_PHOTOS_URL= TW_MAIL_TO= $NO_ADS build-for-testing \
  > "$OUT/build.raw.log" 2>&1 || {
    build_status=$?
    redact < "$OUT/build.raw.log" > "$OUT/build.log"
    rm -f "$OUT/build.raw.log"
    echo "phase=build-for-testing status=$build_status (build.log)" >&2
    [ "$LOCALIZED" = 1 ] || exit 1
    exit "$build_status"
  }
redact < "$OUT/build.raw.log" > "$OUT/build.log"
rm -f "$OUT/build.raw.log"
APP="$DERIVED/Build/Products/Debug-iphonesimulator/TodayWeather.app"
[ ! -e "$APP/GoogleService-Info.plist" ] || { echo "the build holds a Firebase configuration: no push may be possible here" >&2; exit 1; }
# The ad settings the build carries, each key present: --no-ads keeps the app ID with both units empty; otherwise
# Google's test app ID and demo units (the Debug values of Support/App.xcconfig). Since #3263 the build has no native or
# interstitial unit.
python3 - "$APP/Info.plist" "$ADS" "${FIXTURE_URL:-}" <<'PY' || exit 1
import plistlib, sys
info, ads = plistlib.load(open(sys.argv[1], "rb")), sys.argv[2]
if sys.argv[3] and info.get("TWServerURL") != sys.argv[3]:
    sys.exit("the built app does not point to the offline fixture")
keys = ("GADApplicationIdentifier", "TWAdMobBannerUnit", "TWAdMobAppOpenUnit")
missing = [k for k in keys if not isinstance(info.get(k), str)]
if missing:
    sys.exit(f"the built Info.plist lacks {missing}")
retired = [k for k in ("TWAdMobNativeUnit", "TWAdMobInterstitialUnit") if k in info]
if retired:
    sys.exit(f"the built Info.plist still has the retired {retired}: build this checkout again")
app, banner, app_open = (info[k] for k in keys)
if app != "ca-app-pub-3940256099942544~1458002511":
    sys.exit("the built app does not carry Google's test app ID (the Debug value)")
if ads == "off":
    if banner or app_open:
        sys.exit("--no-ads: the built app still has ad units")
elif (banner, app_open) != ("ca-app-pub-3940256099942544/2435281174", "ca-app-pub-3940256099942544/5575463023"):
    sys.exit("the built app does not carry Google's demo ad units: build again without --no-ads")
PY
echo "ads: $ADS" > "$OUT/ads.txt"

if [ "$LOCALIZED" = 0 ]; then
  xcrun simctl boot "$UDID" 2>/dev/null || true
  wait_for_boot prepare-permissions-bootstatus
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl shutdown "$UDID" 2>/dev/null || true
  sqlite3 "$TCC" "DELETE FROM access WHERE service='kTCCServiceUserTracking' AND client='$BUNDLE';
    INSERT INTO access (service, client, client_type, auth_value, auth_reason, auth_version, flags)
    VALUES ('kTCCServiceUserTracking', '$BUNDLE', 0, 0, 2, 1, 0);"
fi
# The localized build has no ad units, so its fresh device needs no tracking
# permission setup. It boots once and still grants the exercised location service.
run_phase capture-boot 90 xcrun simctl boot "$UDID"
wait_for_boot capture-bootstatus
if [ "$LOCALIZED" = 0 ]; then
  run_phase set-location 45 xcrun simctl location "$UDID" set 37.5662952,126.9779451
  run_phase status-bar 45 xcrun simctl status_bar "$UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
fi
# The app installed first and location granted while in use; xcodebuild installs it again over it (data and grants kept).
if [ "$LOCALIZED" = 1 ]; then
  # A child that refuses the timeout signal must not keep the hosted setup pipe open.
  run_phase app-install 120 xcrun simctl install "$UDID" "$APP" > "$OUT/install.log" 2>&1 || {
    install_status=$?
    cat "$OUT/install.log" >&2
    exit "$install_status"
  }
  cat "$OUT/install.log"
  # On a cold hosted boot, bootstatus can finish while preferences and location are still starting.
  run_phase check-system-locale 90 python3 "$CAPTURE" ios-locale "$LOCALE" "$GLOBAL_PREFS" --verify
  run_phase set-location 90 xcrun simctl location "$UDID" set 37.5662952,126.9779451
  run_phase status-bar 45 xcrun simctl status_bar "$UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
  if [ -n "${TW_STORE_LAYOUT_EVIDENCE_DIR:-}" ]; then
    mkdir -p "$TW_STORE_LAYOUT_EVIDENCE_DIR" && {
      printf 'source=%s\nlocale=%s\ndevice=%s\nruntime=%s\n' "$SOURCE" "$LOCALE" "$TYPE" "$RUNTIME"
      run_phase read-dynamic-type 20 --capture xcrun simctl ui "$UDID" content_size ||
        echo "Dynamic Type readback unavailable (exit $?)"
    } > "$TW_STORE_LAYOUT_EVIDENCE_DIR/device.txt" 2>&1 || echo "Could not save Dynamic Type readback" >&2
  fi
else
  run_phase app-install 120 xcrun simctl install "$UDID" "$APP"
fi
run_phase location-permission 45 xcrun simctl privacy "$UDID" grant location "$BUNDLE"

STATUS=0
set --
if [ "$LOCALIZED" = 1 ]; then
  # The capture already owns the booted device. Test on it directly so that
  # XCTest sees its language, grants and Home Screen instead of a clone.
  set -- -parallel-testing-enabled NO -only-testing:TodayWeatherUITests/ManualUITests/testDefaultWidgetRemovalBudget \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreHomePageRecoversForegroundBeforeNavigation \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreHomeEditingSkipsOccupiedPressPoints \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreFrenchGalleryConfirmationIsDistinctFromTheMenu \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreWidgetGalleryReacquiresEditAfterFirstAddition \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreHomeExitWaitsThroughEditingAndRejectsAnUnsettledPage \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreHomeExitConfirmsAfterSlowAccessibilitySamples \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreIPadRemovalConfirmationNeedsOneWholeLabel \
    -only-testing:TodayWeatherUITests/ManualUITests/testStoreWidgetOCRPreservesTheCompleteLocalizedCurrentReading
  if [ -n "${TW_STORE_SPANISH_WIDGET_REFERENCE_FILE:-}" ]; then
    set -- "$@" -only-testing:TodayWeatherUITests/ManualUITests/testStoreSpanishWidgetCitiesFromRetainedHomePixels
    TEST_RUNNER_TW_STORE_SPANISH_WIDGET_REFERENCE=$(cat "$TW_STORE_SPANISH_WIDGET_REFERENCE_FILE")
    export TEST_RUNNER_TW_STORE_SPANISH_WIDGET_REFERENCE
  fi
  STATE_FILE='Library/Application Support/TodayWeather/app_state.json'
  DATA=$(run_phase app-container 45 --capture xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
  STATE="$DATA/$STATE_FILE"
  mkdir -p "$(dirname "$STATE")"
  python3 "$CAPTURE" ios-state "$LOCALE" > "$OUT/seeded-state.json"
  (set -C; cat "$OUT/seeded-state.json" > "$STATE")
  echo "Running $LOCALE store UI tests on $DEVICE ($UDID)"
fi
rm -rf "$OUT/manual.xcresult"
TEST_RUNNER_TW_STORE_LOCALE="$LOCALE" TEST_RUNNER_TW_STORE_LABELS="$STORE_LABELS" TEST_RUNNER_TW_STORE_CITY="$STORE_CITY" \
  TEST_RUNNER_TW_STORE_WIDGET_TEMPERATURE="$STORE_TEMPERATURE" TEST_RUNNER_TW_STORE_SPRINGBOARD_ADD="$STORE_SPRINGBOARD_ADD" \
  TEST_RUNNER_TW_MANUAL_UI=1 TEST_RUNNER_TW_MANUAL_ADS=$ADS TEST_RUNNER_TW_STORE_UI=$STORE run_phase test-without-building 900 xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests \
  -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$DERIVED" -resultBundlePath "$OUT/manual.xcresult" \
  "$@" test-without-building -only-testing:"TodayWeatherUITests/ManualUITests/$TEST" > "$OUT/xcodebuild.raw.log" 2>&1 || STATUS=$?
unset TEST_RUNNER_TW_STORE_SPANISH_WIDGET_REFERENCE
redact < "$OUT/xcodebuild.raw.log" > "$OUT/xcodebuild.log"
rm -f "$OUT/xcodebuild.raw.log"
if [ "$LOCALIZED" = 1 ] && [ "$STATUS" != 0 ]; then
  echo "phase=test-without-building status=$STATUS (xcodebuild.log)" >&2
  run_phase simulator-logs 45 xcrun simctl spawn "$UDID" log show --last 5m --style compact \
    --predicate 'process IN {"TodayWeather", "TodayWeatherUITests-Runner", "testmanagerd", "runningboardd"}' \
    > "$OUT/simulator.log" 2>&1 || true
fi
run_phase clear-status-bar 30 xcrun simctl status_bar "$UDID" clear || true
rm -rf "$OUT/raw"
mkdir -p "$OUT/raw"
# The screenshots must all come out (CODEX-IN18P3-1, -4): a failed export, a missing manifest or a set other than the
# test's own shot("NN-name") names fails the run. The test's names are not the published ones (publishing renumbers
# them: the test has no 25 and the shoot-only 27, 28, 32), so the set comes from ManualUITests.swift, not manual.json.
run_phase export-attachments 120 xcrun xcresulttool export attachments --path "$OUT/manual.xcresult" --output-path "$OUT/raw" > "$OUT/export.log" 2>&1 || {
  export_status=$?
  echo "phase=export-attachments status=$export_status (export.log)" >&2
  [ "$STATUS" -ne 0 ] || STATUS=$export_status
}
python3 - "$OUT/raw" "$IOS/TodayWeatherUITests/ManualUITests.swift" "$STORE" <<'PY' || { [ "$STATUS" -ne 0 ] || STATUS=1; }
import json, os, re, sys
d, test_source, store = sys.argv[1], sys.argv[2], sys.argv[3] == "1"
# The manual's shots are NN-name, the store's store-NN-name (testCaptureTheStoreScreens).
pattern = r'shot\("(store-\d\d-[^"]+)"(?:,|\))' if store else r'shot\("(\d\d-[^"]+)"\)'
ours = (lambda n: n.startswith("store-")) if store else (lambda n: n[:2].isdigit())
observations = ("store-shell-observation", "store-widget-observation", "store-system-observation",
                "store-gallery-page-1-observation", "store-gallery-page-5-observation")
observation_files = {f"{name}.json" for name in observations}
diagnostic_images = {"app-chart-observation-failed", "app-title-observation-failed",
                     "springboard-home-observation-failed", "springboard-widget-observation-failed",
                     "springboard-removal-confirmation", "springboard-removal-observation-failed",
                     "springboard-gallery-observation-failed"}
try:
    manifest = json.load(open(os.path.join(d, "manifest.json")))
except OSError:
    sys.exit("no attachment manifest in the export")
keep = set()
for test in manifest:
    for a in test.get("attachments", []):
        name, file = a.get("suggestedHumanReadableName", ""), a.get("exportedFileName", "")
        stem = name.split("_")[0]
        if file.endswith(".png") and ours(name):
            target = stem + ".png"
            os.replace(os.path.join(d, file), os.path.join(d, target))
            keep.add(target)
        elif store and file and name.startswith("springboard-no-remove"):
            os.replace(os.path.join(d, file), os.path.join(os.path.dirname(d), "springboard.log"))
        elif store and file and stem == "springboard-gallery-hierarchy":
            os.replace(os.path.join(d, file), os.path.join(os.path.dirname(d), "springboard-gallery.log"))
        elif store and file.endswith(".png") and stem in diagnostic_images:
            os.replace(os.path.join(d, file), os.path.join(os.path.dirname(d), stem + ".png"))
        elif store and file:
            for proof in observations:
                if name.startswith(proof):
                    os.replace(os.path.join(d, file), os.path.join(d, proof + ".json"))
                    break
for f in os.listdir(d):
    if f not in keep and f not in observation_files:
        os.remove(os.path.join(d, f))
expected = {name + ".png" for name in re.findall(pattern, open(test_source).read())}
if not expected or keep != expected:
    sys.exit(f"screenshots missing: {sorted(expected - keep)}; unexpected: {sorted(keep - expected)}")
PY
rm -rf "$OUT/manual.xcresult"   # its logs are not redacted; the redacted log and the screenshots are kept
# No saved log may hold the private values.
for f in "$OUT"/*.log; do
  python3 -c 'import sys
text = open(sys.argv[1], encoding="utf-8", errors="replace").read()
sys.exit(any(value and value in text for value in sys.argv[2:]))' "$f" "$HOST" "$KEY" || { echo "a private value in $f" >&2; exit 1; }
done
grep -E "Test Case|passed|failed|skipped|error:" "$OUT/xcodebuild.log" | tail -8
ls "$OUT/raw" | wc -l
if ! grep -q "Test Case .*$TEST.* passed" "$OUT/xcodebuild.log"; then
  echo "the manual capture did not pass (or was skipped)" >&2
  [ "$STATUS" -ne 0 ] || STATUS=1
fi
if [ -n "${TW_STORE_SPANISH_WIDGET_REFERENCE_FILE:-}" ] &&
   ! grep -q 'Test Case .*testStoreSpanishWidgetCitiesFromRetainedHomePixels.* passed' "$OUT/xcodebuild.log"; then
  echo "the Spanish WidgetKit original-pixel regression did not pass" >&2
  [ "$STATUS" -ne 0 ] || STATUS=1
fi
if [ "$LOCALIZED" = 1 ] && [ "$STATUS" = 0 ]; then
  # XCTest can reinstall the app and relocate its data container.
  DATA=$(run_phase app-container-readback 45 --capture xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
  STATE="$DATA/$STATE_FILE"
  python3 "$CAPTURE" check-ios-place "$LOCALE" "$STATE"
  cp "$STATE" "$OUT/observed-state.json"
  python3 "$CAPTURE" check-requests "$LOCALE" "$OUT/fixture-requests.jsonl"
  python3 "$CAPTURE" receipt "$LOCALE" "$DEVICE" "$OUT/raw" "$SOURCE" "$TYPE / $RUNTIME / $(xcodebuild -version | tr '\n' ' ')"
fi
exit "$STATUS"
