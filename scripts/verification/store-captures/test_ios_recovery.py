"""Device-free checks of the hosted capture retry and evidence lifecycle."""
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest


RUNNER = Path(__file__).resolve().parents[3] / "ios/tools/manual/run-hosted-store-capture-with-recovery.sh"


class HostedRecoveryTest(unittest.TestCase):
    def run_attempts(self, setup, trace, first_status, final_status):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            script = root / RUNNER.name
            shutil.copyfile(RUNNER, script)
            (root / "run-hosted-store-capture.sh").write_text("""
set -eu
echo "$TW_STORE_HOSTED_ATTEMPT" >> "$RUNNER_TEMP/attempts"
mkdir "$RUNNER_TEMP/capture" "$TW_STORE_LAYOUT_EVIDENCE_DIR"
echo "$TW_STORE_HOSTED_ATTEMPT" > "$TW_STORE_LAYOUT_EVIDENCE_DIR/device.txt"
if [[ "$TW_STORE_HOSTED_ATTEMPT" == 1 ]]; then
    printf '%s\n' "$FIRST_SETUP" > "$RUNNER_TEMP/ios-setup.log"
    printf '%s\n' "$FIRST_TRACE" > "$RUNNER_TEMP/capture/xcodebuild.log"
    exit "$FIRST_STATUS"
fi
echo retry > "$RUNNER_TEMP/ios-setup.log"
echo retry > "$RUNNER_TEMP/capture/xcodebuild.log"
exit "$FINAL_STATUS"
""")
            result = subprocess.run(
                ["bash", script], capture_output=True, text=True, timeout=5,
                env=os.environ | {
                    "RUNNER_TEMP": directory, "TW_STORE_LAYOUT_EVIDENCE_DIR": str(root / "layout"),
                    "FIRST_SETUP": setup, "FIRST_TRACE": trace,
                    "FIRST_STATUS": str(first_status), "FINAL_STATUS": str(final_status),
                },
            )
            attempts = (root / "attempts").read_text().splitlines()
            preserved = root / "capture-attempts/attempt-1"
            if len(attempts) == 2:
                self.assertEqual((preserved / "ios-setup.log").read_text(), setup + "\n")
                self.assertEqual((preserved / "capture/xcodebuild.log").read_text(), trace + "\n")
                self.assertEqual((preserved / "layout/device.txt").read_text(), "1\n")
                self.assertEqual((root / "layout/device.txt").read_text(), "2\n")
            else:
                self.assertFalse(preserved.exists())
            return result, attempts

    def test_install_timeout_retries_once_and_preserves_a_second_failure(self):
        result, attempts = self.run_attempts("phase=app-install status=124 timeout=120s", "", 124, 65)
        self.assertEqual(attempts, ["1", "2"])
        self.assertEqual(result.returncode, 65)
        self.assertIn("reason=app-install", result.stdout)
        self.assertIn("status=124", result.stdout)

    def test_gallery_accessibility_timeout_retries_once_and_accepts_recovery(self):
        prefix = "Wait for com.apple.springboard to idle\nFind SearchField (First Match)\n"
        for error, status in (
            ("Failed to get matching snapshots: Timed out while evaluating UI query.", 65),
            ("Failed to get list of active applications: Accessibility error kAXErrorIPCTimeout", 124),
        ):
            with self.subTest(error=error):
                result, attempts = self.run_attempts("gallery", prefix + "ManualUITests.swift:898: error: " + error, status, 0)
                self.assertEqual(attempts, ["1", "2"])
                self.assertEqual(result.returncode, 0)
                self.assertIn("reason=gallery-accessibility", result.stdout)

    def test_build_timeout_and_gallery_assertions_remain_terminal(self):
        for setup, trace, status in (
            ("phase=build-for-testing status=124 timeout=960s", "", 124),
            ("phase=app-install status=124 timeout=120s\nphase=template-delete status=124 timeout=45s", "", 124),
            ("gallery", "Wait for com.apple.springboard\nFind SearchField\n: error: the gallery's add button", 65),
            ("app", "Find SearchField\n: error: kAXErrorIPCTimeout", 65),
        ):
            with self.subTest(setup=setup):
                result, attempts = self.run_attempts(setup, trace, status, 0)
                self.assertEqual(attempts, ["1"])
                self.assertEqual(result.returncode, status)

    def test_completed_gallery_search_does_not_make_later_home_timeout_retryable(self):
        trace = (
            "Wait for com.apple.springboard to idle\n"
            "Find SearchField (First Match)\n"
            "Tap Add Widget\nSwipe to first Home Screen page\nFind Calendar Icon\n"
            "ManualUITests.swift:403: error: Failed to get matching snapshots: Timed out while evaluating UI query."
        )
        result, attempts = self.run_attempts("Home", trace, 65, 0)
        self.assertEqual(attempts, ["1"])
        self.assertEqual(result.returncode, 65)
