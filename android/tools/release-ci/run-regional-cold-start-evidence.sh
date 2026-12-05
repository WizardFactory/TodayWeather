#!/usr/bin/env bash
# #3313 device half of the regional scenario closure, on a disposable offline emulator.
set -euo pipefail
out=${1:?evidence directory required}
here=$(cd "$(dirname "$0")" && pwd)
source "$here/../emulator/offline.sh"
adb() { command adb -s "$ANDROID_SERIAL" "$@"; }
emulator_guard
mkdir -p "$out"
device_output=/data/local/tmp/tw-3313-layout
app_apks="$here/../../app/build/outputs/apk"
test_class="$PKG.RegionalColdStartDeviceTest"
pull_evidence() {
    adb pull "$device_output/." "$out"
    find "$out" -maxdepth 1 -name '*.png' -print0 | sort -z | xargs -0 -r sha256sum > "$out/png.sha256"
}
export CLEANUP_HOOK=pull_evidence
trap offline_cleanup EXIT
trap 'exit 130' INT TERM
go_offline
adb shell mkdir -p "$device_output"
adb shell wm size 945x1680
adb shell wm density 420
adb shell settings put system font_scale 1.0
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 0
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
{
    git rev-parse HEAD
    git ls-tree HEAD android/app/src/main android/core-domain/src/main android/core-data/src/main
    adb shell getprop ro.build.fingerprint
    adb shell getprop persist.sys.timezone
    adb shell wm size
    adb shell wm density
    adb shell am get-config
    printf 'font_scale='; adb shell settings get system font_scale
    printf 'navigation_mode='; adb shell settings get secure navigation_mode
} > "$out/config.txt"
sha256sum "$app_apks"/{debug/app-debug.apk,androidTest/debug/app-debug-androidTest.apk} > "$out/apk.sha256"
adb install "$app_apks/debug/app-debug.apk"
adb install "$app_apks/androidTest/debug/app-debug-androidTest.apk"
instrument "$out/seed.txt" -e weather locale-reopen -e ads off -e manual true -e class "$test_class#seedSavedAir" "$PKG.test/$PKG.TestRunner"
instrumentation_passed "$out/seed.txt" 1 "$INSTRUMENT_STATUS"
seed_pid=$(tr -d '\r' < "$out/seed.txt" | sed -n 's/^INSTRUMENTATION_STATUS: seed_pid=//p')
[[ "$seed_pid" =~ ^[0-9]+$ ]]
adb shell am force-stop "$PKG"
if adb shell pidof "$PKG"; then
    echo "Application still has a process after force-stop" >&2
    exit 1
fi
printf 'Force-stop confirmed before readback of PID %s\n' "$seed_pid" > "$out/process-restart.txt"
instrument "$out/readback.txt" -e weather locale-reopen -e ads off -e manual true -e seedPid "$seed_pid" \
    -e class "$test_class#freshProcessReadsTheUnchangedAirPreferenceAndOpensHourly" "$PKG.test/$PKG.TestRunner"
instrumentation_passed "$out/readback.txt" 1 "$INSTRUMENT_STATUS"
pull_evidence
test -s "$out/sc2-cold-hourly.png"
test -s "$out/sc2-cold-chooser.png"
CLEANUP_HOOK=
