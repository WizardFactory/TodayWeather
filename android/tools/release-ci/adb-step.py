"""Run one adb command in its own process group with a monotonic deadline."""

import math
import os
import signal
import subprocess
import sys
import time


def signal_group(child, sig):
    try:
        os.killpg(child.pid, sig)
    except ProcessLookupError:
        pass
    except PermissionError:
        # macOS returns EPERM when the group has only a zombie left.
        if sys.platform != "darwin" or child.poll() is None:
            raise


def run(timeout, grace, args):
    cancelled = False

    def cancel(_signum, _frame):
        nonlocal cancelled
        cancelled = True

    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    deadline = time.monotonic() + timeout
    child = subprocess.Popen(["adb", *args], start_new_session=True)
    while not cancelled:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            status = child.wait(timeout=min(remaining, 0.1))
        except subprocess.TimeoutExpired:
            continue
        if not cancelled and time.monotonic() < deadline:
            # Reserve these statuses for the supervisor itself.
            return 1 if status < 0 or status in (4, 125, 130) else status
        break

    result = 130 if cancelled else 4
    signal_group(child, signal.SIGTERM)
    # Even if adb exits on TERM, a child may still be running in its group.
    # Keep the leader unreaped during grace and kill the group before returning.
    time.sleep(grace)
    signal_group(child, signal.SIGKILL)
    child.wait()
    return result


def main():
    try:
        timeout, grace = map(float, sys.argv[1:3])
        if not all(math.isfinite(value) and value > 0 for value in (timeout, grace)):
            raise ValueError("the timeout and grace must be finite and positive")
        return run(timeout, grace, sys.argv[3:])
    except (OSError, ValueError) as error:
        print(f"adb supervisor: {error}", file=sys.stderr)
        return 125


if __name__ == "__main__":
    sys.exit(main())
