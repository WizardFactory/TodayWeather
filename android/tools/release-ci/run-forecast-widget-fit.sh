#!/usr/bin/env bash
# Forecast widget regression on an offline #3313 launcher fixture. Invocation owns a disposable emulator.
set -euo pipefail
out=${1:?evidence directory required}
variant=${2:-fr-daily}
case "$variant" in
  fr-daily) viewport=945x1680 ;;
  ko-hourly) viewport=1080x1920 ;;
  *) echo "Unknown Forecast widget check: $variant" >&2; exit 2 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
source "$here/../emulator/offline.sh"
adb() { command adb -s "$ANDROID_SERIAL" "$@"; }
emulator_guard
mkdir -p "$out"
if [ "$variant" = ko-hourly ]; then
  transport_helper="$here/../../../scripts/verification/store-captures/android_transport.py"
  python3 "$transport_helper" ready-serial "$ANDROID_SERIAL" "$out" ko-KR
fi
device_output=/data/local/tmp/tw-3313-layout
adb shell mkdir -p "$device_output"
adb shell wm size "$viewport"
adb shell wm density 420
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
  printf 'system_locale='
  adb shell getprop persist.sys.locale
  printf 'navigation_mode='
  adb shell settings get secure navigation_mode
} > "$out/config.txt"
sha256sum "$here"/../../app/build/outputs/apk/{debug/app-debug.apk,androidTest/debug/app-debug-androidTest.apk} > "$out/apk.sha256"
if [ "$variant" = ko-hourly ]; then
  pull_korean_evidence() {
    adb pull "$device_output/." "$out"
    find "$out" -maxdepth 1 -name '*.png' -print0 | sort -z | xargs -0 -r sha256sum > "$out/png.sha256"
  }
  CLEANUP_HOOK=pull_korean_evidence
  trap offline_cleanup EXIT
  trap 'exit 130' INT TERM
  go_offline
  adb shell settings put system font_scale 1.0
  adb shell settings get system font_scale > "$out/font-scale-1.0.txt"
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard
  adb install "$here/../../app/build/outputs/apk/debug/app-debug.apk"
  adb install "$here/../../app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"
  adb shell cmd locale set-app-locales "$PKG" --locales ko-KR
  python3 "$transport_helper" ready-serial "$ANDROID_SERIAL" "$out" ko-KR --package "$PKG"
  python3 "$here/../../../scripts/verification/store-captures/capture.py" fixture ko-KR > "$out/fixture.json"
  adb shell run-as "$PKG" mkdir -p files
  adb shell -T "run-as $PKG sh -c 'cat > files/store-fixture.json'" < "$out/fixture.json"
  instrument "$out/ForecastWidgetFitDeviceTest-ko-KR.txt" -e weather store-fixture -e storeLocale ko-KR \
    -e ads off -e manual true -e font 1.0 -e variant ko-hourly \
    -e class "$PKG.ForecastWidgetFitDeviceTest" "$PKG.test/$PKG.TestRunner"
  instrumentation_passed "$out/ForecastWidgetFitDeviceTest-ko-KR.txt" 1 "$INSTRUMENT_STATUS"
  pull_korean_evidence
  test -s "$out/ko-KR-hourly-forecast-1.0.png"
  CLEANUP_HOOK=
  exit 0
fi

status=0
for scale in 1.0 1.3; do
  adb shell settings put system font_scale "$scale"
  adb shell settings get system font_scale > "$out/font-scale-$scale.txt"
  bash "$here/run-device-tests.sh" "$out" "ForecastWidgetFitDeviceTest:weather=locale-reopen,ads=off,manual=true,font=$scale" || status=$?
done
adb pull "$device_output/." "$out"
for scale in 1.0 1.3; do
  if [ ! -s "$out/fr-FR-daily-forecast-$scale.png" ]; then
    echo "Missing or empty French Forecast launcher PNG for font scale $scale" >&2
    status=1
  fi
done
find "$out" -maxdepth 1 -name '*.png' -print0 | sort -z | xargs -0 -r sha256sum > "$out/png.sha256"
exit "$status"
