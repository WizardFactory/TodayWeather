"""Fault injection through the release runner's real shell entry point."""
import fcntl
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent
RUNNER = HERE.parent / "run-device-tests.sh"
SUITES = HERE.parent / "run-suites.sh"
PACKAGE = "net.wizardfactory.todayweather"
# Leave room for shell and Python startup on contended CI hosts. A leaked fake
# adb still outlives the harness deadline and will fail the test.
STALL_SECONDS = 30
RUNNER_LIMIT_SECONDS = 20
# Fault, expected runner exit, reported step, expected final network.
CASES = (
    ("deaf-step", 4, "shell input keyevent", "online"),
    ("deaf-descendant", 4, "shell getprop ro.product.model", "online"),
    ("late-success", 4, "shell input keyevent", "online"),
    ("cleanup-removal", 4, "uninstall " + PACKAGE, "offline"),
    ("cleanup-query", 4, "shell pm list packages", "offline"),
    ("term-install", 130, "install", "offline"),
    ("int-install", 130, "install", "offline"),
    ("install-timeout", 4, "install", "offline"),
    ("airplane-toggle", 4, "airplane-mode disable", "offline"),
    ("old-airplane-toggle", 4, "wait-for-device", "offline"),
    ("get-state-timeout", 4, "get-state", "untouched"),
    ("instrument-timeout", 4, "shell am instrument", "online"),
    ("no-device", 2, "No device", "untouched"),
    ("suite-term-install", 130, "install", "offline"),
    ("suite-install-timeout", 1, "device-tests exit 4", "offline"),
)


def fake_adb(args):
    fault = os.environ["ADB_TEST_FAULT"].removeprefix("suite-")
    state = Path(os.environ["ADB_TEST_STATE"])
    command = " ".join(args)
    with (state / "calls").open("a") as calls:
        print(command, file=calls)

    def stall():
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        # A finite delay bounds leaked test doubles even if the runner is broken.
        time.sleep(STALL_SECONDS)
        (state / "leaked").touch()

    if command.startswith("shell cmd connectivity airplane-mode"):
        if fault == "old-airplane-toggle":
            print("No shell command implementation.", file=sys.stderr)
            return
        enabling_airplane = args[-1] == "enable"
        (state / "network").write_text("offline" if enabling_airplane else "online")
        if fault == "airplane-toggle" and not enabling_airplane:
            stall()
        return
    if command == "shell settings put global airplane_mode_on 1":
        (state / "network").write_text("offline")
    if command == "shell svc wifi enable" or command == "shell svc data enable":
        (state / "network").write_text("online")

    if fault == "no-device" and command == "get-state":
        sys.exit(1)
    if fault == "get-state-timeout" and command == "get-state":
        stall()
    if fault == "deaf-step" and command.startswith("shell input keyevent"):
        stall()
    if fault == "late-success" and command.startswith("shell input keyevent"):
        # Simulate a command reporting success in response to cancellation.
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        time.sleep(STALL_SECONDS)
    if fault == "deaf-descendant" and command == "shell getprop ro.product.model":
        # Leave the leader's default TERM disposition intact and hold the output
        # descriptors open in a descendant that ignores TERM.
        if os.fork() == 0:
            stall()
            sys.exit(0)
        time.sleep(STALL_SECONDS)
    if command.startswith("install ") and fault in ("term-install", "int-install", "install-timeout"):
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        with (state / "install-lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            (state / "install-active").touch()
            time.sleep(STALL_SECONDS)
            (state / "leaked").touch()
    if command.startswith("uninstall ") and (state / "install-active").exists():
        with (state / "install-lock").open() as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                (state / "cleanup-race").touch()
    if command.startswith("shell am instrument "):
        (state / "instrumented").touch()
        if fault == "instrument-timeout":
            stall()
    if fault == "cleanup-removal" and command == f"uninstall {PACKAGE}" and (state / "instrumented").exists():
        stall()
    if fault == "cleanup-query" and command == "shell pm list packages":
        stall()
    if fault == "old-airplane-toggle" and command == "wait-for-device" and (state / "instrumented").exists():
        if not (state / "wait-stalled").exists():
            (state / "wait-stalled").touch()
            stall()
    os.execv(str(HERE / "adb"), ["adb", *args])


def check(shell, fault, expected_status, step, network, bin_dir):
    with tempfile.TemporaryDirectory() as directory:
        state = Path(directory)
        scratch = state / "scratch"
        scratch.mkdir()
        evidence = state / "evidence"
        env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", ANDROID_SERIAL="emulator-5554",
                   TMPDIR=str(scratch), ADB_TEST_FAULT=fault, ADB_TEST_STATE=str(state),
                   FAKE_ADB_CASE="passed", FAKE_ADB_STATUS="0",
                   FAKE_ADB_SOURCES=str(HERE / "../../../app/src/androidTest/java/net/wizardfactory/todayweather"),
                   ADB_STEP_TIMEOUT="2",
                   ADB_INSTALL_TIMEOUT="2", ADB_INSTRUMENT_TIMEOUT="2", ADB_STEP_GRACE="0.2")
        specs = ("CoreOnDeviceTest",) if fault != "deaf-step" else ("CoreOnDeviceTest", "PullRefreshDeviceTest")
        suite_case = fault.startswith("suite-")
        args = [str(SUITES), str(evidence), "device-tests", "parity"] if suite_case else [str(RUNNER), str(evidence), *specs]
        fault = fault.removeprefix("suite-")
        runner = subprocess.Popen([shell, *args],
                                  env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  text=True, start_new_session=True)
        if fault in ("term-install", "int-install"):
            deadline = time.monotonic() + RUNNER_LIMIT_SECONDS
            while not (state / "install-active").exists() and runner.poll() is None and time.monotonic() < deadline:
                time.sleep(0.02)
            if (state / "install-active").exists():
                runner.send_signal(signal.SIGTERM if fault == "term-install" else signal.SIGINT)
        try:
            log, _ = runner.communicate(timeout=RUNNER_LIMIT_SECONDS)
        except subprocess.TimeoutExpired:
            os.killpg(runner.pid, signal.SIGKILL)
            log, _ = runner.communicate(timeout=STALL_SECONDS + 1)
            raise AssertionError(f"runner exceeded the test deadline\n{log}") from None

        observed_network = (state / "network").read_text() if (state / "network").exists() else "untouched"
        calls = (state / "calls").read_text().splitlines()
        if fault in ("no-device", "get-state-timeout"):
            assert calls == ["get-state"] and not evidence.exists(), calls
        if fault in ("deaf-step", "late-success", "deaf-descendant", "term-install", "int-install", "install-timeout"):
            assert not any(call.startswith("shell am instrument ") for call in calls), calls
        if fault in ("term-install", "int-install"):
            assert (state / "install-active").exists(), calls
        if fault in ("cleanup-removal", "cleanup-query", "term-install", "int-install", "install-timeout"):
            assert "shell cmd connectivity airplane-mode disable" not in calls, calls
        assert runner.returncode == expected_status and step in log, (runner.returncode, log)
        assert observed_network == network, (observed_network, calls, log)
        if fault == "instrument-timeout":
            assert sum(call.startswith("shell am instrument ") for call in calls) == 1, calls
        if suite_case:
            assert "== parity" not in log, log
        assert not (state / "leaked").exists() and not (state / "cleanup-race").exists(), calls
        assert not list(scratch.iterdir()), list(scratch.iterdir())


def main():
    if sys.argv[1:2] == ["--adb"]:
        fake_adb(sys.argv[2:])
        return 0

    failed = False
    with tempfile.TemporaryDirectory() as directory:
        bin_dir = Path(directory)
        adb = bin_dir / "adb"
        adb.write_text('#!/bin/sh\nexec python3 "$ADB_DEADLINE_FIXTURE" --adb "$@"\n')
        adb.chmod(0o755)
        sleep = bin_dir / "sleep"
        sleep.write_text("#!/bin/sh\nexit 0\n")
        sleep.chmod(0o755)
        os.environ["ADB_DEADLINE_FIXTURE"] = str(Path(__file__).resolve())
        for shell in ("sh", "dash"):
            if shutil.which(shell) is None:
                print(f"{shell} is required for the adb deadline checks", file=sys.stderr)
                failed = True
                continue
            for fault, status, step, network in CASES:
                try:
                    check(shell, fault, status, step, network, bin_dir)
                except AssertionError as error:
                    print(f"FAIL {shell} {fault}: {error}", flush=True)
                    failed = True
                else:
                    print(f"ok   {shell} {fault}: exit {status}, network {network}", flush=True)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
