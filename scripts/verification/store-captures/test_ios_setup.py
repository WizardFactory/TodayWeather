"""Device-free regression checks for the offline Simulator runner."""
import os
from pathlib import Path
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[3]
TOOLS = ROOT / "ios/tools/manual"
TEMPLATE = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE"
OWNED = "EEEEEEEE-DDDD-CCCC-BBBB-AAAAAAAAAAAA"


class SimulatorSetupTest(unittest.TestCase):
    def run_capture(self, failure):
        with TemporaryDirectory() as work:
            root = Path(work)
            mocks = {
                "git": 'case "$1" in diff) exit 0 ;; rev-parse) echo a9ce122ed4f9160fa2d860d473ab24778bd4a1bd ;; *) exit 2 ;; esac',
                "python3": f'''
                    case "$1:${{2:-}}" in
                      */capture.py:serve)
                        echo 12345 > "$5"
                        exec {shlex.quote(sys.executable)} -c "import time; time.sleep(60)"
                        ;;
                    esac
                    exec {shlex.quote(sys.executable)} "$@"
                ''',
                "uuidgen": f"echo {OWNED}",
                "xcrun": f'''
                    echo "$*" >> "$CAPTURE_CALLS"
                    case "$*" in
                      "simctl list devices -j")
                        echo '{{"devices":{{"iOS-test":[{{"udid":"{TEMPLATE}","deviceTypeIdentifier":"com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max"}}]}}}}'
                        ;;
                      "simctl list devices") echo "    tw-template ({TEMPLATE}) (Shutdown)" ;;
                      "simctl create "*) echo {OWNED} ;;
                      "simctl bootstatus "*) if [ "$CAPTURE_FAILURE" = boot ]; then echo "Boot watchdog expired"; exit 1; fi ;;
                    esac
                ''',
                "xcodebuild": 'echo "Stub compilation failed" >&2; exit 65',
            }
            for name, body in mocks.items():
                command = root / name
                command.write_text("#!/bin/sh\n" + body + "\n")
                command.chmod(0o755)
            result = subprocess.run(
                ["sh", str(TOOLS / "run-manual-capture.sh"), "--no-ads", "--store", "--locale", "ko-KR",
                 str(root / "output"), TEMPLATE],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
                env={**os.environ, "PATH": f"{root}{os.pathsep}{os.environ['PATH']}",
                     "CAPTURE_CALLS": str(root / "calls"), "CAPTURE_FAILURE": failure},
            )
            build = root / "output/build.log"
            return result, (root / "calls").read_text(), build.read_text() if build.exists() else None

    def test_boot_failure_keeps_command_output_status_and_cleans_up(self):
        result, calls, build = self.run_capture("boot")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Boot watchdog expired", result.stdout)
        self.assertIn("phase=initial-bootstatus status=1", result.stderr)
        self.assertIn(f"simctl delete {OWNED}", calls)
        self.assertNotIn(f"simctl delete {TEMPLATE}", calls)
        self.assertIsNone(build)

    def test_build_failure_preserves_diagnostics(self):
        result, calls, build = self.run_capture("build")
        self.assertEqual(result.returncode, 65, result.stderr)
        self.assertIn("phase=build-for-testing status=65", result.stderr)
        self.assertIn("Stub compilation failed", build)
        self.assertIn(f"simctl delete {OWNED}", calls)

    def test_phase_kills_a_stalled_command_and_reports_timeout(self):
        result = subprocess.run(
            [sys.executable, str(TOOLS / "run-simulator-phase.py"), "bootstatus", "0.5",
             "sh", "-c", "echo waiting; sleep 30 & wait"],
            capture_output=True, text=True, timeout=5,
        )
        self.assertEqual(result.returncode, 124)
        self.assertIn("waiting", result.stdout)
        self.assertIn("phase=bootstatus status=124 timeout=0.5s", result.stderr)

    def test_create_output_is_data_on_success_and_a_diagnostic_on_failure(self):
        for code in (0, 42):
            with self.subTest(code=code):
                result = subprocess.run(
                    [sys.executable, str(TOOLS / "run-simulator-phase.py"), "template-create", "3",
                     "--capture", "sh", "-c", f"echo create-output; exit {code}"],
                    capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(result.returncode, code)
                self.assertEqual(result.stdout, "" if code else "create-output\n")
                if code:
                    self.assertIn("create-output", result.stderr)
                self.assertIn(f"phase=template-create status={code}", result.stderr)
