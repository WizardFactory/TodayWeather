#!/usr/bin/env python3
"""Verify readiness and transfer captures from the runner's existing emulator transport."""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time


def adb(transport, *args, timeout):
    command = ["adb", "-t", transport, *args]
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired as error:
        stdout = (error.stdout or b"").decode(errors="replace")
        stderr = (error.stderr or b"").decode(errors="replace")
        return 124, stdout, stderr + f"\nADB timed out after {timeout}s\n"
    return result.returncode, result.stdout, result.stderr


def log_result(log, name, result):
    status, stdout, stderr = result
    print(datetime.now(timezone.utc).isoformat(), name, f"exit={status}", file=log, flush=True)
    if stdout:
        print(stdout.rstrip(), file=log, flush=True)
    if stderr:
        print(stderr.rstrip(), file=log, flush=True)


def ready(transport, locale, package, output):
    probe = (
        "pidof system_server; getprop sys.boot_completed; getprop persist.sys.locale; "
        f"cmd locale get-app-locales {shlex.quote(package)}"
    )
    match_app = re.compile(rf"Locales for {re.escape(package)} for user \d+ are \[{re.escape(locale)}\]")
    previous_pid = None
    stable = 0
    with (output / "framework-readiness.log").open("w") as log:
        for attempt in range(1, 13):
            result = adb(transport, "shell", probe, timeout=5)
            log_result(log, f"framework probe {attempt}", result)
            status, stdout, _ = result
            lines = stdout.strip().splitlines()
            if (status == 0 and len(lines) == 4 and lines[0].isdigit()
                    and lines[1:3] == ["1", locale] and match_app.fullmatch(lines[3])):
                pid = lines[0]
                stable = stable + 1 if pid == previous_pid else 1
                previous_pid = pid
                if stable == 3:
                    print(f"{locale}: framework ready on transport {transport}, system_server PID {pid}")
                    return 0
            else:
                previous_pid, stable = None, 0
            if attempt < 12:
                time.sleep(2)
    print(f"{locale}: locale and framework readiness did not settle; see {output / 'framework-readiness.log'}",
          file=sys.stderr)
    return 124


def pull(transport, remote, output):
    first_status = None
    for attempt in (1, 2):
        stage = output / f".transfer-{attempt}"
        stage.mkdir()
        result = adb(transport, "pull", remote, str(stage) + "/", timeout=45)
        with (output / f"adb-pull-{attempt}.log").open("w") as log:
            log_result(log, f"capture transfer {attempt}", result)
        status = result[0]
        if status == 0:
            for path in stage.iterdir():
                path.rename(output / path.name)
            stage.rmdir()
            return 0
        if first_status is None:
            first_status = status
    print(f"Capture transfer failed twice; inspect {output / 'adb-pull-1.log'} and {output / 'adb-pull-2.log'}",
          file=sys.stderr)
    return first_status


def diagnostics(transport, output):
    commands = {
        "framework-after": ("shell", "pidof", "system_server"),
        "framework-events": ("logcat", "-b", "events", "-d", "-t", "300", "-v", "threadtime"),
        "framework-system": ("logcat", "-b", "system", "-d", "-t", "300", "-v", "threadtime"),
        "crash": ("logcat", "-b", "crash", "-d", "-t", "200", "-v", "threadtime"),
    }
    for name, args in commands.items():
        with (output / f"{name}.log").open("w") as log:
            log_result(log, name, adb(transport, *args, timeout=10))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("ready", "pull", "diagnostics"):
        command = commands.add_parser(name)
        command.add_argument("transport", type=int)
        command.add_argument("output", type=Path)
        if name == "ready":
            command.add_argument("locale")
            command.add_argument("package")
        elif name == "pull":
            command.add_argument("remote")
    args = parser.parse_args()
    transport = str(args.transport)
    if args.command == "ready":
        return ready(transport, args.locale, args.package, args.output)
    if args.command == "pull":
        return pull(transport, args.remote, args.output)
    diagnostics(transport, args.output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
