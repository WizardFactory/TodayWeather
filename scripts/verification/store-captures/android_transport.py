#!/usr/bin/env python3
"""Verify readiness and transfer captures from the runner's existing emulator transport."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time


def adb(transport, *args, timeout):
    target = [] if transport is None else ["-t", transport]
    command = ["adb", *target, *args]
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


def _wait_for_framework(run_probe, locale, service_pattern, log_path, target, attempts):
    previous_pid = None
    stable = 0
    with log_path.open("w") as log:
        for attempt in range(1, attempts + 1):
            result = run_probe()
            log_result(log, f"framework probe {attempt}", result)
            status, stdout, _ = result
            lines = stdout.strip().splitlines()
            if (status == 0 and len(lines) == 4 and lines[0].isdigit()
                    and lines[1:3] == ["1", locale] and service_pattern.fullmatch(lines[3])):
                pid = lines[0]
                stable = stable + 1 if pid == previous_pid else 1
                previous_pid = pid
                if stable == 3:
                    print(f"{locale}: framework ready on {target}, system_server PID {pid}")
                    return 0
            else:
                previous_pid, stable = None, 0
            if attempt < attempts:
                time.sleep(2)
    print(f"{locale}: locale and framework readiness did not settle; see {log_path}", file=sys.stderr)
    return 124


def _framework_probe(locale, package):
    prefix = "pidof system_server; getprop sys.boot_completed; getprop persist.sys.locale; "
    if package is None:
        return prefix + "cmd package path android", re.compile(r"package:/[^\n]+[.]apk")
    return (
        prefix + f"cmd locale get-app-locales {shlex.quote(package)}",
        re.compile(rf"Locales for {re.escape(package)} for user \d+ are \[" + re.escape(locale) + r"\]"),
    )


def ready(transport, locale, package, output):
    probe, pattern = _framework_probe(locale, package)
    return _wait_for_framework(lambda: adb(transport, "shell", probe, timeout=5), locale, pattern,
                               output / "framework-readiness.log", f"transport {transport}", attempts=12)


def ready_serial(serial, locale, package, output):
    if not re.fullmatch(r"emulator-\d+", serial):
        raise ValueError(f"Not an emulator serial: {serial}")
    probe, pattern = _framework_probe(locale, package)
    log_name = "framework-startup.log" if package is None else "framework-readiness.log"
    return _wait_for_framework(lambda: adb(None, "-s", serial, "shell", probe, timeout=5), locale, pattern,
                               output / log_name, serial, attempts=24)


def recover_transport(serial, avd, pid, output):
    """Follow an ADB reconnect only to this run's still-running, disposable AVD."""
    pattern = re.compile(rf"{re.escape(serial)}\s+device\s+.*\btransport_id:(\d+)\s*")
    with (output / "adb-reconnect.log").open("w") as log:
        for attempt in range(1, 13):
            try:
                os.kill(pid, 0)
            except OSError as error:
                print(f"Emulator process {pid} is unavailable: {error}", file=log)
                return None
            status, stdout, stderr = adb(None, "devices", "-l", timeout=3)
            line = next((line for line in stdout.splitlines() if line.startswith((serial + " ", serial + "\t"))), "")
            log_result(log, f"transport inventory {attempt}", (status, line, stderr))
            match = pattern.fullmatch(line) if status == 0 else None
            if match:
                transport = match[1]
                result = adb(transport, "shell", "getprop", "ro.boot.qemu.avd_name", timeout=3)
                log_result(log, f"verify {serial} transport {transport}", result)
                status, stdout, _ = result
                if status == 0 and stdout.strip() == avd:
                    return transport
                if status == 0 and stdout.strip():
                    print(f"{serial} reports a different AVD; refusing recovery", file=log)
                    return None
            if attempt < 12:
                time.sleep(2)
    return None


def pull(transport, remote, output, serial, avd, pid):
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
            return 0, transport
        if first_status is None:
            first_status = status
            transport = recover_transport(serial, avd, pid, output)
            if transport is None:
                print(f"Capture transport did not recover; inspect {output / 'adb-reconnect.log'}", file=sys.stderr)
                break
    print(f"Capture transfer failed; inspect {output / 'adb-pull-1.log'} and any retry log", file=sys.stderr)
    return first_status, None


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
            command.add_argument("serial")
            command.add_argument("avd")
            command.add_argument("pid", type=int)
    serial_ready = commands.add_parser("ready-serial")
    serial_ready.add_argument("serial")
    serial_ready.add_argument("output", type=Path)
    serial_ready.add_argument("locale")
    serial_ready.add_argument("--package")
    args = parser.parse_args()
    if args.command == "ready-serial":
        return ready_serial(args.serial, args.locale, args.package, args.output)
    transport = str(args.transport)
    if args.command == "ready":
        return ready(transport, args.locale, args.package, args.output)
    if args.command == "pull":
        status, selected = pull(transport, args.remote, args.output, args.serial, args.avd, args.pid)
        if status == 0:
            print(selected)
        return status
    diagnostics(transport, args.output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
