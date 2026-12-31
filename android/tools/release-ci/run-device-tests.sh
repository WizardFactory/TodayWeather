#!/bin/sh
# Release CI's device tests without a runner of their own (docs/development/ci-tiers.md): the instrumented
# classes that need no private input, no Cordova build and no network, each in a new install on the emulator.
#   ANDROID_SERIAL=emulator-5554 android/tools/release-ci/run-device-tests.sh <out-dir> [Class[:name=value[,name=value...]] ...]
# Without classes it runs the release list below. A class passes when every test it declares ran and passed:
# a failed, crashed, ignored or assumption-skipped test (which the plain output still counts in `OK (N tests)`)
# ends the run with status 1, as does a class that reports fewer tests than it declares.
# Emulator only and offline while this build is installed (tools/emulator/offline.sh). Requires
# Python 3 and ./gradlew assembleDebug assembleDebugAndroidTest. The classes with their own runner are run by it:
# ParityDeviceTest (parity-reference/run-native-smoke.sh), ShellFitDeviceTest and WindowFitDeviceTest
# (large-screen/), ChartDeviceTest (chart-reference/device-smoke.sh), SettingsHandoffTest
# (emulator/run-settings-handoffs.sh).
# A test that returns early without its runner argument (EntryIntentTest without migration=hold) still counts as
# passed: name the argument its runner passes.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../emulator/offline.sh"

# Keep the active supervisor in this shell, including steps that capture output.
# An interrupted wait does not prove that the supervisor has stopped its group.
step_pid=
step_dir=
interrupted=0
cleaning=0
offline_started=0
offline_verified=0
suite_complete=0
package_outcome_unknown=0
exec 3>&2

stop_step() {
    interrupted=1
    [ "$cleaning" = 0 ] || return 0
    if [ -n "$step_pid" ]; then kill -TERM "$step_pid" 2>/dev/null || :; fi
}

adb_supervision_failed() {
    case "$1" in 4|125|130) return 0 ;; *) return 1 ;; esac
}

adb() {
    if [ "$interrupted" = 1 ] && [ "$cleaning" = 0 ]; then return 130; fi
    case "$*" in
        install\ *) step_timeout=${ADB_INSTALL_TIMEOUT:-120} ;;
        shell\ am\ instrument\ *) step_timeout=${ADB_INSTRUMENT_TIMEOUT:-900} ;;
        *) step_timeout=${ADB_STEP_TIMEOUT:-60} ;;
    esac
    python3 "$HERE/adb-step.py" "$step_timeout" "${ADB_STEP_GRACE:-5}" "$@" &
    step_pid=$!
    if [ "$interrupted" = 1 ] && [ "$cleaning" = 0 ]; then stop_step; fi
    while :; do
        step_status=0
        wait "$step_pid" || step_status=$?
        if [ "$step_status" -le 128 ] || ! kill -0 "$step_pid" 2>/dev/null; then break; fi
    done
    step_pid=
    case "$step_status" in 126|127) step_status=125 ;; esac
    if [ "$interrupted" = 1 ] && [ "$cleaning" = 0 ]; then step_status=130; fi
    case "$1:$step_status" in
        install:0) ;;
        install:*|uninstall:4|uninstall:125|uninstall:130) package_outcome_unknown=1 ;;
    esac
    case "$step_status" in
        4) echo "adb $*: timed out after ${step_timeout}s" >&3 ;;
        125) echo "adb $*: supervisor failed" >&3 ;;
        130) echo "adb $*: interrupted" >&3 ;;
    esac
    return "$step_status"
}

capture_adb() {
    capture_status=0
    if [ "$1" = --stderr ]; then
        shift
        adb "$@" > "$step_dir/output" 2>&1 || capture_status=$?
    else
        adb "$@" > "$step_dir/output" || capture_status=$?
    fi
    adb_output=$(cat "$step_dir/output")
    return "$capture_status"
}

restore_network() {
    airplane 0 || return $?
    adb shell svc wifi enable || return $?
    adb shell svc data enable
}

record_rollback_status() {
    if [ "$1" = 4 ]; then cleanup_status=4; fi
}

cleanup_device() {
    cleanup_status=0
    for package in "$PKG.test" "$PKG"; do
        removal_status=0
        adb uninstall "$package" >/dev/null 2>&1 || removal_status=$?
        if adb_supervision_failed "$removal_status" && [ "$cleanup_status" != 4 ]; then
            cleanup_status=$removal_status
        fi
    done
    if [ "$package_outcome_unknown" = 0 ]; then
        query_status=0
        packages_removed || query_status=$?
        case "$query_status" in
            0) ;;
            4|125|130) cleanup_status=$query_status ;;
            *) cleanup_status=5 ;;
        esac
    fi
    if [ "$package_outcome_unknown" = 1 ] || [ "$cleanup_status" != 0 ]; then
        echo "cleanup: package removal cannot be confirmed; leaving the emulator offline" >&2
        [ "$cleanup_status" != 0 ] || cleanup_status=5
        return "$cleanup_status"
    fi
    [ "$offline_verified" = 1 ] || return 0
    restore_network || {
        cleanup_status=$?
        # A restore command may have changed the device before hanging.
        # Attempt all three offline controls even if one of them fails.
        airplane 1 || record_rollback_status "$?"
        adb shell svc wifi disable || record_rollback_status "$?"
        adb shell svc data disable || record_rollback_status "$?"
        echo "cleanup: could not restore emulator networking" >&2
        if adb_supervision_failed "$cleanup_status"; then return "$cleanup_status"; fi
        return 5
    }
}

finish() {
    status=$?
    cleaning=1
    trap - EXIT
    if [ "$interrupted" = 1 ]; then status=130; fi
    if [ "$offline_started" = 1 ]; then
        cleanup_status=0
        cleanup_device || cleanup_status=$?
        if [ "$cleanup_status" = 4 ] ||
            { [ "$cleanup_status" != 0 ] && [ "$status" != 4 ] && [ "$status" != 130 ]; }; then
            status=$cleanup_status
        fi
    fi
    if [ "$interrupted" = 1 ] && [ "$status" != 4 ]; then status=130; fi
    if [ -n "$step_dir" ]; then
        rm -f "$step_dir/output"
        rmdir "$step_dir"
    fi
    if [ "$status" = 0 ] && [ "$suite_complete" = 1 ]; then
        echo "device tests passed: $classes; evidence in $OUT"
    fi
    exit "$status"
}

trap finish EXIT
trap stop_step INT TERM
step_dir=$(mktemp -d "${TMPDIR:-/tmp}/tw-adb-step.XXXXXXXX")
emulator_guard
OUT=${1:?pass an evidence directory}
shift
# EntryIntentTest holds the migration, as tools/upgrade/run-upgrade-test.sh runs it after the Cordova upgrade.
# AppOpenDeviceTest replaces App Open's SDK boundary with its offline fixture (#3258); ScrollOffsetDeviceTest uses it
# in a process of its own for the page's offset across a recreation and an ad that hides the bars (#3297). BottomAreaDeviceTest walks the
# pages with a stand-in banner and the device keyboard (#3259) three times: gesture navigation, the largest font with
# three-button navigation (a phone keeps the banner in both) and landscape with gesture navigation (compact: omitted; the
# navigation bar stays at the bottom, the tightest height, release CI run 46758598106). The test asserts the mode in
# effect on API 29+; API 24 to 28 have three-button navigation only, which it checks instead. WidgetEntryDeviceTest
# delivers the intents of widget taps to the open app with the offline weather fixture (#3487).
[ $# -gt 0 ] || set -- LocaleRuntimeDeviceTest LocaleReopenDeviceTest:weather=locale-reopen RegionalShellDeviceTest CoreOnDeviceTest PullRefreshDeviceTest EntryIntentTest:migration=hold \
    AppOpenDeviceTest:appOpen=fixture ScrollOffsetDeviceTest:appOpen=fixture BottomAreaDeviceTest:nav=gestural,strip=present BottomAreaDeviceTest:font=2.0,nav=threebutton,strip=present \
    BottomAreaDeviceTest:rotation=90,nav=gestural,strip=omitted WidgetEntryDeviceTest:regionalNavigation=fixture,ads=off \
    NotificationNavigationDeviceTest:regionalNavigation=fixture,ads=off
APP=$HERE/../../app/build/outputs/apk
SOURCES=$HERE/../../app/src/androidTest/java/net/wizardfactory/todayweather
offline_started=1
go_offline
offline_verified=1
mkdir -p "$OUT"
{
    for property in sdk:ro.build.version.sdk model:ro.product.model abi:ro.product.cpu.abi; do
        capture_adb shell getprop "${property#*:}"
        printf '%s %s\n' "${property%%:*}" "$adb_output" | tr -d '\r'
    done
} > "$OUT/device.txt"
optional_adb uninstall "$PKG.test" >/dev/null 2>&1
optional_adb uninstall "$PKG" >/dev/null 2>&1
adb install "$APP/debug/app-debug.apk" >/dev/null
adb install "$APP/androidTest/debug/app-debug-androidTest.apk" >/dev/null
for spec in "$@"; do
    class=${spec%%:*}
    argument=""
    # name=value pairs, comma-separated, each an instrumentation argument (-e name value).
    [ "$class" = "$spec" ] || argument=$(printf '%s' "${spec#*:}" | tr ',' '\n' | sed 's/^\([^=]*\)=/-e \1 /' | tr '\n' ' ')
    # Each entry has its own evidence file: a class can run with several arguments.
    evidence="$OUT/$(printf '%s' "$spec" | tr ':=,.' '____').txt"
    declared=$(grep -c '^ *@Test' "$SOURCES/$class.kt") || { echo "$class declares no test" >&2; exit 1; }
    adb shell pm clear "$PKG" >/dev/null
    optional_adb shell pm revoke "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
    # An unlocked, awake screen, so a test's activity comes to the front.
    adb shell input keyevent KEYCODE_WAKEUP
    adb shell wm dismiss-keyguard
    # shellcheck disable=SC2086
    instrument "$evidence" $argument -e class "$PKG.$class" "$PKG.test/$PKG.TestRunner" > /dev/null
    if adb_supervision_failed "$INSTRUMENT_STATUS"; then exit "$INSTRUMENT_STATUS"; fi
    if ! instrumentation_passed "$evidence" "$declared" "$INSTRUMENT_STATUS"; then
        tr -d '\r' < "$evidence" | grep -E '^INSTRUMENTATION_(STATUS: (test|stack)=|STATUS_CODE: -|RESULT|FAILED|CODE)|Exception|Error' | head -n 40 >&2 || true
        echo "$spec: not all of its $declared declared tests passed (failed, skipped or unfinished), or adb failed (status $INSTRUMENT_STATUS)" >&2
        exit 1
    fi
    echo "$spec: $declared of $declared declared tests passed"
done
classes=$*
suite_complete=1
