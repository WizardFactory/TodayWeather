"""Device-free checks for the hosted Android capture's framework and transfer handling."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from android_transport import adb, pull, ready


PACKAGE = "net.wizardfactory.todayweather"
REMOTE = f"/sdcard/Android/data/{PACKAGE}/files/manual/."


def framework(pid, *, system="ko-KR", app="ko-KR"):
    return 0, f"{pid}\n1\n{system}\nLocales for {PACKAGE} for user 0 are [{app}]\n", ""


class AndroidTransportTest(unittest.TestCase):
    def test_waits_for_the_same_framework_after_a_restart_and_wrong_locale(self):
        samples = [framework(104), framework(203), framework(203, app="en-US"),
                   framework(203), framework(203), framework(203)]
        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=samples) as probe, \
                patch("android_transport.time.sleep"):
            output = Path(work)
            self.assertEqual(ready("7", "ko-KR", PACKAGE, output), 0)
            self.assertEqual(probe.call_count, len(samples))
            self.assertTrue(all(call.args[:2] == ("7", "shell") for call in probe.call_args_list))
            log = (output / "framework-readiness.log").read_text()
            self.assertIn("framework probe 6 exit=0", log)
            self.assertIn("are [en-US]", log)

    def test_unsettled_framework_or_wrong_system_locale_exhausts_the_bound(self):
        for samples in ([framework(pid) for pid in range(12)],
                        [framework(203, system="en-US")] * 12):
            with self.subTest(samples=samples), TemporaryDirectory() as work, \
                    patch("android_transport.adb", side_effect=samples) as probe, patch("android_transport.time.sleep"):
                output = Path(work)
                self.assertEqual(ready("7", "ko-KR", PACKAGE, output), 124)
                self.assertEqual(probe.call_count, 12)

    def test_retries_transfer_into_a_fresh_directory_without_promoting_partial_files(self):
        def copy(transport, command, source, destination, *, timeout):
            self.assertEqual((transport, command, source, timeout), ("7", "pull", REMOTE, 45))
            stage = Path(destination)
            if stage.name == ".transfer-1":
                (stage / "store-04-air.json").write_text("retained partial file")
                return 42, "store-04-air.json: 100%", "transport interrupted"
            for name in ("store-04-air.json", "store-05-widgets.png", "store-06-widgets.png"):
                (stage / name).write_text("completed transfer data")
            return 0, "completed", ""

        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=copy) as command:
            output = Path(work)
            self.assertEqual(pull("7", REMOTE, output), 0)
            self.assertEqual(command.call_count, 2)
            self.assertEqual((output / ".transfer-1/store-04-air.json").read_text(), "retained partial file")
            self.assertEqual((output / "store-04-air.json").read_text(), "completed transfer data")
            self.assertTrue((output / "store-06-widgets.png").is_file())
            self.assertIn("transport interrupted", (output / "adb-pull-1.log").read_text())

    def test_two_failed_transfers_keep_the_first_status_and_no_selected_capture(self):
        results = [(42, "", "first transport rejected"), (124, "", "ADB timed out")]
        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=results) as command:
            output = Path(work)
            self.assertEqual(pull("7", REMOTE, output), 42)
            self.assertEqual(command.call_count, 2)
            self.assertEqual(list(output.glob("store-*")), [])
            self.assertIn("exit=124", (output / "adb-pull-2.log").read_text())

    def test_timeout_preserves_adb_progress_and_uses_the_owned_transport(self):
        error = subprocess.TimeoutExpired("adb", 45, b"partial progress", b"stream stalled")
        with patch("android_transport.subprocess.run", side_effect=error) as process:
            status, stdout, stderr = adb("7", "pull", REMOTE, "/tmp/test-transfer", timeout=45)
            self.assertEqual(status, 124)
            self.assertEqual(stdout, "partial progress")
            self.assertIn("stream stalled", stderr)
            self.assertIn("timed out after 45s", stderr)
            self.assertEqual(process.call_args.args[0], ["adb", "-t", "7", "pull", REMOTE, "/tmp/test-transfer"])
            self.assertEqual(process.call_args.kwargs["timeout"], 45)
