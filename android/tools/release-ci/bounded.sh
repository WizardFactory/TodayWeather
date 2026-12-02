# Sourced by run-device-tests.sh after tools/emulator/offline.sh: every adb call has a time limit, so a stalled device
# or adb server ends the run naming the step instead of using up the job's timeout (release CI runs 46858244685 and
# 46873243719 on the hosted API 24 emulator). The limits are in seconds; a slower device can raise them, and
# test-runners.sh shortens them:
#   ADB_LIMIT       any adb call not named below, offline_cleanup's removal and package check included (60)
#   INSTALL_LIMIT   one APK install (120: passing hosted API 24 run 46858184868 spent 103 s of its 287 s outside the
#                   tests' own time, on 14 installs, 14 removals and the rest, so an install takes seconds; run 46873243719
#                   ran five classes in 130 s, then one install gave no answer for 300 s: a stall, not a slow install)
#   INSTRUMENT_LIMIT one class's instrumentation (900)
#   STEP_GRACE      from SIGTERM to SIGKILL at a limit (10)
ADB_LIMIT=${ADB_LIMIT:-60}
INSTALL_LIMIT=${INSTALL_LIMIT:-120}
INSTRUMENT_LIMIT=${INSTRUMENT_LIMIT:-900}
STEP_GRACE=${STEP_GRACE:-10}
# A timed-out step marks the run, also from a command substitution's subshell, whose exit ends only the subshell.
STEP_FAILED=${TMPDIR:-/tmp}/device-step-failed.$$
STEP_MARK=${TMPDIR:-/tmp}/device-step-deadline.$$
rm -f "$STEP_FAILED"
STEP_TIMED_OUT=0
# The named-step messages go to the runner's stderr even when a step's own output is discarded.
exec 3>&2

# bounded <limit> <name> <command...>: runs the command in a process group of its own and returns its status. A
# watchdog keeps the deadline itself: at the limit it records it, sends SIGTERM to the group and, after STEP_GRACE
# seconds, SIGKILL; the wait therefore ends by the limit plus the grace. A step whose deadline passed returns 124 with
# STEP_TIMED_OUT=1, whatever its own status, and its name is reported.
bounded() {
    bounded_limit=$1
    bounded_name=$2
    shift 2
    rm -f "$STEP_MARK"
    perl -e 'setpgrp(0, 0); exec { $ARGV[0] } @ARGV or exit 127' "$@" &
    bounded_pid=$!
    perl -e '($limit, $grace, $pid, $mark) = @ARGV; sleep $limit; open(my $f, ">", $mark); close $f;
        kill "TERM", -$pid; sleep $grace; kill "KILL", -$pid' "$bounded_limit" "$STEP_GRACE" "$bounded_pid" "$STEP_MARK" \
        </dev/null >/dev/null 2>&1 &
    bounded_watch=$!
    bounded_status=0
    wait "$bounded_pid" || bounded_status=$?
    kill "$bounded_watch" 2>/dev/null || true
    wait "$bounded_watch" 2>/dev/null || true
    if [ -e "$STEP_MARK" ]; then
        rm -f "$STEP_MARK"
        STEP_TIMED_OUT=1
        echo "$bounded_name did not finish within $bounded_limit s; stopped" >&3
        return 124
    fi
    STEP_TIMED_OUT=0
    return "$bounded_status"
}

# step <limit> <name> <command...>: bounded, and a step past its deadline ends the run with status 4.
step() {
    step_status=0
    bounded "$@" || step_status=$?
    if [ "$STEP_TIMED_OUT" = 1 ]; then
        : > "$STEP_FAILED"
        exit 4
    fi
    return "$step_status"
}

# Every adb call of the runner and of offline.sh's functions (offline_cleanup, packages_removed, airplane) is a step.
adb() {
    step "$ADB_LIMIT" "adb $*" adb "$@"
}

# Ends the run with status 4 when a step in a command substitution timed out.
steps_finished() {
    [ ! -e "$STEP_FAILED" ] || exit 4
}

# install_apk <name> <apk>: an install that stalls (no answer by INSTALL_LIMIT) restarts the adb server and is retried
# once, visibly; a second stall ends the run with status 4. An install that fails ends the run (set -e) without a
# retry. Installs are not test results, and instrumentation is never retried.
install_apk() {
    install_status=0
    bounded "$INSTALL_LIMIT" "$spec: installing $1" adb install "$2" >/dev/null || install_status=$?
    [ "$STEP_TIMED_OUT" = 1 ] || return "$install_status"
    echo "$spec: installing $1 stalled; restarting adb and retrying once" >&3
    adb kill-server || true
    adb start-server
    adb wait-for-device
    step "$INSTALL_LIMIT" "$spec: installing $1 (retry)" adb install -r "$2" >/dev/null
}
