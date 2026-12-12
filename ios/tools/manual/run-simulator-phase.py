#!/usr/bin/env python3
"""Run one capture phase with a deadline, preserving its stdout and stderr."""
import os
import signal
import subprocess
import sys


def interrupted(_signum, _frame):
    raise KeyboardInterrupt


def main():
    phase, seconds, *command = sys.argv[1:]
    capture_output = command[0] == "--capture"
    if capture_output:
        command = command[1:]
    print(f"phase={phase} started timeout={seconds}s", file=sys.stderr, flush=True)
    signal.signal(signal.SIGTERM, interrupted)
    try:
        child = subprocess.Popen(command, stdout=subprocess.PIPE if capture_output else None, start_new_session=True)
    except OSError as error:
        print(f"phase={phase} status=127 {error}", file=sys.stderr)
        return 127
    try:
        output, _ = child.communicate(timeout=float(seconds))
        code = child.returncode
        status = code if code >= 0 else 128 - code
        if output:
            stream = sys.stdout if status == 0 else sys.stderr
            stream.buffer.write(output)
            stream.flush()
        print(f"phase={phase} status={status}", file=sys.stderr)
        return status
    except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        except PermissionError as group_error:
            print(f"phase={phase} could not stop the process group: {group_error}", file=sys.stderr)
            try:
                child.kill()
            except ProcessLookupError:
                pass
            except PermissionError as process_error:
                print(f"phase={phase} could not stop the command: {process_error}", file=sys.stderr)
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            print(f"phase={phase} command did not exit within 5s after termination", file=sys.stderr)
        if isinstance(error, subprocess.TimeoutExpired):
            if error.output:
                sys.stderr.buffer.write(error.output)
                sys.stderr.flush()
            print(f"phase={phase} status=124 timeout={seconds}s", file=sys.stderr)
            return 124
        print(f"phase={phase} status=130 interrupted", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
