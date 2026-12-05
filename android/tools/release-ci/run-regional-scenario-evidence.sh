#!/usr/bin/env bash
# Single-device offline #3313 layout supplement. Invocation owns a disposable emulator.
set -euo pipefail
out=${1:?evidence directory required}
here=$(cd "$(dirname "$0")" && pwd)
source "$here/../emulator/offline.sh"
adb() { command adb -s "$ANDROID_SERIAL" "$@"; }
emulator_guard
mkdir -p "$out"
device_output=/data/local/tmp/tw-3313-layout
adb shell mkdir -p "$device_output"
adb shell wm size 945x1680
adb shell wm density 420
adb shell settings put system font_scale 1.0
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 0
{
  git rev-parse HEAD
  git ls-tree HEAD android/app/src/main android/core-domain/src/main android/core-data/src/main
  printf 'fingerprint='
  adb shell getprop ro.build.fingerprint
  adb shell am get-config
  printf 'time_zone='
  adb shell getprop persist.sys.timezone
  adb shell wm size
  adb shell wm density
  printf 'font_scale='
  adb shell settings get system font_scale
  printf 'navigation_mode='
  adb shell settings get secure navigation_mode
} > "$out/config.txt"
sha256sum "$here"/../../app/build/outputs/apk/{debug/app-debug.apk,androidTest/debug/app-debug-androidTest.apk} > "$out/apk.sha256"
status=0
bash "$here/run-device-tests.sh" "$out" RegionalScenarioEvidenceDeviceTest:weather=locale-reopen,ads=off,manual=true,regionalManual=true || status=$?
adb pull "$device_output/." "$out"
find "$out" -maxdepth 1 -name '*.png' -print0 | sort -z | xargs -0 -r sha256sum > "$out/png.sha256"
exit "$status"
