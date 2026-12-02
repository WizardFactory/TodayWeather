#!/bin/sh
# Release CI's device tests without a runner of their own (docs/development/ci-tiers.md): the instrumented
# classes that need no private input, no Cordova build and no network, each in a new install on the emulator.
#   ANDROID_SERIAL=emulator-5554 android/tools/release-ci/run-device-tests.sh <out-dir> [Class[:name=value[,name=value...]] ...]
# Without classes it runs the release list below. A class passes when every test it declares ran and passed:
# a failed, crashed, ignored or assumption-skipped test (which the plain output still counts in `OK (N tests)`)
# ends the run with status 1, as does a class that reports fewer tests than it declares.
# Emulator only and offline while this build is installed (tools/emulator/offline.sh). Requires
# ./gradlew assembleDebug assembleDebugAndroidTest. The classes with their own runner are run by it:
# ParityDeviceTest (parity-reference/run-native-smoke.sh), ShellFitDeviceTest and WindowFitDeviceTest
# (large-screen/), ChartDeviceTest (chart-reference/device-smoke.sh), SettingsHandoffTest
# (emulator/run-settings-handoffs.sh).
# A test that returns early without its runner argument (EntryIntentTest without migration=hold) still counts as
# passed: name the argument its runner passes.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../emulator/offline.sh"
# Every adb call, offline_cleanup's included, is a step with a time limit (bounded.sh): a stall ends the run with status
# 4 naming the step; a stalled install restarts adb and is retried once.
. "$HERE/bounded.sh"
emulator_guard
OUT=${1:?pass an evidence directory}
shift
# EntryIntentTest holds the migration, as tools/upgrade/run-upgrade-test.sh runs it after the Cordova upgrade.
# AppOpenDeviceTest replaces App Open's SDK boundary with its offline fixture (#3258). BottomAreaDeviceTest walks the
# pages with a stand-in banner and the device keyboard (#3259) three times: gesture navigation, the largest font with
# three-button navigation (a phone keeps the banner in both) and landscape with gesture navigation (compact: omitted; the
# navigation bar stays at the bottom, so Saved Places scrolls under the stack, release CI run 46758598106). The test asserts the mode in
# effect on API 29+; API 24 to 28 have three-button navigation only, which it checks instead.
[ $# -gt 0 ] || set -- CoreOnDeviceTest PullRefreshDeviceTest EntryIntentTest:migration=hold \
    AppOpenDeviceTest:appOpen=fixture BottomAreaDeviceTest:nav=gestural,strip=present BottomAreaDeviceTest:font=2.0,nav=threebutton,strip=present \
    BottomAreaDeviceTest:rotation=90,nav=gestural,strip=omitted
APP=$HERE/../../app/build/outputs/apk
SOURCES=$HERE/../../app/src/androidTest/java/net/wizardfactory/todayweather
# On every exit: a step that timed out in a command substitution makes the status 4, then offline_cleanup removes both
# packages through bounded adb calls; when the removal cannot be confirmed in time the network stays off and the run
# ends (status 4 for a stalled call, 5 for an unconfirmed removal).
device_exit() {
    device_status=$?
    set +e
    rm -f "$STEP_MARK"
    [ ! -e "$STEP_FAILED" ] || device_status=4
    rm -f "$STEP_FAILED"
    # The cleanup's own stall ends it with status 4 (step) or 5 (packages_removed); it leaves no mark behind.
    STEP_FAILED=/dev/null
    (exit "$device_status")
    offline_cleanup
}
trap device_exit EXIT
trap 'exit 130' INT TERM

go_offline
mkdir -p "$OUT"
{
    echo "sdk $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
    echo "model $(adb shell getprop ro.product.model | tr -d '\r')"
    echo "abi $(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
} > "$OUT/device.txt"
steps_finished
for spec in "$@"; do
    class=${spec%%:*}
    argument=""
    # name=value pairs, comma-separated, each an instrumentation argument (-e name value).
    [ "$class" = "$spec" ] || argument=$(printf '%s' "${spec#*:}" | tr ',' '\n' | sed 's/^\([^=]*\)=/-e \1 /' | tr '\n' ' ')
    # Each entry has its own evidence file: a class can run with several arguments.
    evidence="$OUT/$(printf '%s' "$spec" | tr ':=,.' '____').txt"
    declared=$(grep -c '^ *@Test' "$SOURCES/$class.kt") || { echo "$class declares no test" >&2; exit 1; }
    step "$ADB_LIMIT" "$spec: removing the test package" adb uninstall $PKG.test >/dev/null 2>&1 || true
    step "$ADB_LIMIT" "$spec: removing the app" adb uninstall $PKG >/dev/null 2>&1 || true
    install_apk "the app" "$APP/debug/app-debug.apk"
    install_apk "the test package" "$APP/androidTest/debug/app-debug-androidTest.apk"
    # An unlocked, awake screen, so a test's activity comes to the front.
    step "$ADB_LIMIT" "$spec: waking the screen" adb shell input keyevent KEYCODE_WAKEUP
    step "$ADB_LIMIT" "$spec: dismissing the keyguard" adb shell wm dismiss-keyguard
    # As instrument in offline.sh, with a limit and never retried: the output is the evidence, adb's status goes to
    # INSTRUMENT_STATUS.
    INSTRUMENT_STATUS=0
    # shellcheck disable=SC2086
    step "$INSTRUMENT_LIMIT" "$spec: the instrumentation" adb shell am instrument -w -r $argument -e class "$PKG.$class" "$PKG.test/$PKG.TestRunner" \
        > "$evidence" || INSTRUMENT_STATUS=$?
    if ! instrumentation_passed "$evidence" "$declared" "$INSTRUMENT_STATUS"; then
        tr -d '\r' < "$evidence" | grep -E '^INSTRUMENTATION_(STATUS: (test|stack)=|STATUS_CODE: -|RESULT|FAILED|CODE)|Exception|Error' | head -n 40 >&2 || true
        echo "$spec: not all of its $declared declared tests passed (failed, skipped or unfinished), or adb failed (status $INSTRUMENT_STATUS)" >&2
        exit 1
    fi
    echo "$spec: $declared of $declared declared tests passed"
done
echo "device tests passed: $*; evidence in $OUT"
