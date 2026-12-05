#!/bin/sh
# Runs the named device suites of release CI on one emulator and reports every result
# (docs/development/ci-tiers.md, .github/workflows/android-release.yml):
#   ANDROID_SERIAL=emulator-5554 android/tools/release-ci/run-suites.sh <out-dir> <suite> [<suite> ...]
# Suites: device-tests (run-device-tests.sh), parity, shell-fit, window-fit, settings-handoffs (the existing runners named below;
# shell-fit is for a tablet or a foldable; parity and window-fit accept only an AVD named tw_*, and "fold" in
# the name turns the fold steps on). Ordinary test failures do not stop the next suite. A device-tests
# supervisor or cleanup failure stops the run because the emulator may need to stay offline.
# The status is 1 when any suite failed, 2 for an unknown suite and 130 on interruption. Each runner refuses anything
# but an emulator, keeps it offline while the app is installed and removes the app. Requires ./gradlew
# assembleDebug assembleDebugAndroidTest.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
TOOLS=$HERE/..
OUT=${1:?pass an evidence directory}
shift
[ $# -gt 0 ] || { echo "name at least one suite" >&2; exit 2; }
for suite in "$@"; do
    case "$suite" in device-tests|parity|shell-fit|window-fit|settings-handoffs) ;; *) echo "unknown suite $suite" >&2; exit 2 ;; esac
done
mkdir -p "$OUT"
: > "$OUT/summary.txt"
failed=0
interrupted=0
runner_pid=
stop_runner() {
    interrupted=1
    if [ -n "$runner_pid" ]; then kill -TERM "$runner_pid" 2>/dev/null || :; fi
}
run_device_suite() {
    # This runner handles cancellation explicitly. Keep the other suites in
    # the foreground so their existing SIGINT behavior is preserved.
    trap stop_runner INT TERM
    sh "$@" &
    runner_pid=$!
    if [ "$interrupted" = 1 ]; then stop_runner; fi
    while :; do
        status=0
        wait "$runner_pid" || status=$?
        if [ "$status" -le 128 ] || ! kill -0 "$runner_pid" 2>/dev/null; then break; fi
    done
    runner_pid=
    trap - INT TERM
}
for suite in "$@"; do
    [ "$interrupted" = 0 ] || exit 130
    case "$suite" in
        device-tests) runner=$HERE/run-device-tests.sh ;;
        parity) runner=$TOOLS/parity-reference/run-native-smoke.sh ;;
        shell-fit) runner=$TOOLS/large-screen/run-shell-fit.sh ;;
        window-fit) runner=$TOOLS/large-screen/run-window-fit.sh ;;
        settings-handoffs) runner=$TOOLS/emulator/run-settings-handoffs.sh ;;
    esac
    echo "== $suite"
    start=$(date +%s)
    status=0
    if [ "$suite" = device-tests ]; then
        run_device_suite "$runner" "$OUT/$suite" > "$OUT/$suite.log" 2>&1
    else
        sh "$runner" "$OUT/$suite" > "$OUT/$suite.log" 2>&1 || status=$?
    fi
    if [ "$suite" = settings-handoffs ] && [ "$status" = 0 ]; then
        evidence=$OUT/$suite
        if [ ! -s "$evidence/ko-KR/about-ko.png" ] || [ ! -s "$evidence/en-US/about-en.png" ] ||
           { [ ! -s "$evidence/ko-KR/nullschool.png" ] && [ ! -s "$evidence/ko-KR/nullschool-no-browser.png" ]; }; then
            echo "Missing SettingsHandoffTest locale or Korean wind map evidence" >> "$OUT/$suite.log"
            status=1
        fi
    fi
    seconds=$(($(date +%s) - start))
    if [ "$status" = 0 ]; then
        echo "passed $suite ${seconds}s" | tee -a "$OUT/summary.txt"
    else
        tail -n 60 "$OUT/$suite.log"
        echo "FAILED $suite exit $status ${seconds}s" | tee -a "$OUT/summary.txt"
        failed=1
    fi
    [ "$interrupted" = 0 ] || exit 130
    case "$suite:$status" in
        device-tests:4|device-tests:5|device-tests:125|device-tests:130|settings-handoffs:5) break ;;
    esac
done
exit $failed
