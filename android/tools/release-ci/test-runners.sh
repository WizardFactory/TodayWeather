#!/bin/sh
# Checks the release CI suites' runners with an adb test double (test/adb): a suite passes only when every test
# passed and adb itself succeeded. An instrumentation that prints a passing result while adb exits with an error,
# and a test skipped by an assumption, must fail the runner and run-suites.sh. A stalled adb call ends the device
# tests within its limit and grace, naming the step, cleanup included; a stalled install is retried once. Needs no
# device; the device tests' limits are shortened (bounded.sh).
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/bin" "$TMP/empty"
cp "$HERE/test/adb" "$TMP/bin/adb"
# The runners wait for the device between steps; the double answers at once.
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/sleep"
chmod +x "$TMP/bin/adb" "$TMP/bin/sleep"
failed=0
check() { # suite, case, adb status, expected status of run-suites.sh
    status=0
    rm -rf "$TMP/state" "$TMP/calls"
    mkdir "$TMP/state"
    : > "$TMP/calls"
    start=$(date +%s)
    FAKE_ADB_CASE=$2 FAKE_ADB_STATUS=$3 FAKE_ADB_EMPTY="$TMP/empty" FAKE_ADB_SOURCES="$HERE/../../app/src/androidTest/java/net/wizardfactory/todayweather" \
        FAKE_ADB_LOG="$TMP/calls" FAKE_ADB_STATE="$TMP/state" ADB_LIMIT=3 INSTALL_LIMIT=3 STEP_GRACE=2 \
        PATH="$TMP/bin:$PATH" ANDROID_SERIAL=emulator-5554 \
        sh "$HERE/run-suites.sh" "$TMP/out-$1-$2-$3" "$1" > "$TMP/log" 2>&1 || status=$?
    seconds=$(($(date +%s) - start))
    if [ "$status" = "$4" ]; then
        echo "ok   $1: $2 output, adb status $3 -> exit $status"
    else
        echo "FAIL $1: $2 output, adb status $3 -> exit $status (want $4)"; tail -n 15 "$TMP/log"; failed=1
    fi
}
for suite in device-tests parity shell-fit window-fit; do
    check "$suite" passed 0 0
    check "$suite" passed 7 1
    check "$suite" skipped 0 1
done
# expect <what> <command...>: a further check of the last case.
expect() {
    what=$1
    shift
    if "$@"; then echo "ok   $what"; else echo "FAIL $what"; tail -n 15 "$TMP/log"; failed=1; fi
}
called() { grep -q -- "$1" "$TMP/calls"; }
status4() { grep -q "FAILED device-tests exit 4 " "$TMP/log"; }
# A stalled step ends the device tests at its limit (3 s here) and names it.
check device-tests stuck 0 1
expect "stuck: status 4" status4
expect "stuck: the step is named" grep -q "CoreOnDeviceTest: waking the screen did not finish within 3 s" "$TMP/log"
# A step that ignores SIGTERM is killed after the grace and never counts as passed (CODEX-3271-45).
check device-tests deaf 0 1
expect "deaf: status 4" status4
expect "deaf: the step is named" grep -q "CoreOnDeviceTest: waking the screen did not finish within 3 s" "$TMP/log"
expect "deaf: killed after the grace, not left to finish (${seconds}s)" [ "$seconds" -lt 20 ]
expect "deaf: the next step never runs" eval '! called "wm dismiss-keyguard" && ! called "am instrument"'
# A removal stalled in cleanup after a timeout ends the run too; the network stays off (CODEX-3271-44).
check device-tests stuck-cleanup 0 1
expect "stuck-cleanup: status 4" status4
expect "stuck-cleanup: the cleanup's removal is named" grep -q "adb uninstall .* did not finish within 3 s" "$TMP/log"
expect "stuck-cleanup: bounded (${seconds}s)" [ "$seconds" -lt 30 ]
expect "stuck-cleanup: the network is not restored" eval '! called "svc wifi enable"'
# An install that stalls once restarts adb, is retried visibly and the run goes on.
check device-tests install-once 0 0
expect "install-once: the retry is shown" grep -q "CoreOnDeviceTest: installing the app stalled; restarting adb and retrying once" "$TMP/log"
expect "install-once: adb restarted" eval 'called "^kill-server" && called "^start-server" && called "^wait-for-device"'
expect "install-once: one retry" [ "$(grep -c "retrying once" "$TMP/out-device-tests-install-once-0/summary.txt" 2>/dev/null)" = 1 ]
# An install that stalls again ends the run naming the retry; nothing is instrumented.
check device-tests install-twice 0 1
expect "install-twice: status 4" status4
expect "install-twice: the retry is named" grep -q "CoreOnDeviceTest: installing the app (retry) did not finish within 3 s" "$TMP/log"
expect "install-twice: no instrumentation" eval '! called "am instrument"'
exit $failed
