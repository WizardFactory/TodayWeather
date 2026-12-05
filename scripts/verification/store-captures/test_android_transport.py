"""Device-free checks for the hosted Android capture's framework and transfer handling."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from android_transport import adb, pull, ready, ready_serial


PACKAGE = "net.wizardfactory.todayweather"
REMOTE = f"/sdcard/Android/data/{PACKAGE}/files/manual/."
SERIAL = "emulator-5554"
AVD = "tw_store_capture_test"
PID = 3017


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

    def test_serial_startup_waits_through_locale_restart_and_checks_the_package_service(self):
        def system(pid, locale, package_path="package:/system/framework/framework-res.apk"):
            return 0, f"{pid}\n1\n{locale}\n{package_path}\n", ""

        samples = [system(104, "en-US"), (1, "", "Broken pipe (32)"),
                   system(203, "ko-KR", "Error: package service unavailable"),
                   system(203, "ko-KR"), system(204, "ko-KR"),
                   system(204, "ko-KR"), system(204, "ko-KR")]
        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=samples) as probe, \
                patch("android_transport.time.sleep"):
            output = Path(work)
            self.assertEqual(ready_serial(SERIAL, "ko-KR", None, output), 0)
            self.assertEqual(probe.call_count, len(samples))
            for call in probe.call_args_list:
                self.assertEqual(call.args[:4], (None, "-s", SERIAL, "shell"))
                self.assertTrue(call.args[4].endswith("cmd package path android"))
                self.assertEqual(call.kwargs, {"timeout": 5})
            self.assertIn("Broken pipe (32)", (output / "framework-startup.log").read_text())

    def test_serial_app_locale_uses_the_same_probe_and_rejects_non_emulators(self):
        with TemporaryDirectory() as work, patch("android_transport.adb", return_value=framework(204)) as probe, \
                patch("android_transport.time.sleep"):
            output = Path(work)
            self.assertEqual(ready_serial(SERIAL, "ko-KR", PACKAGE, output), 0)
            with self.assertRaises(ValueError):
                ready_serial("physical-device", "ko-KR", PACKAGE, output)
            self.assertEqual(probe.call_count, 3)
            self.assertEqual(probe.call_args.args[:4], (None, "-s", SERIAL, "shell"))
            self.assertTrue(probe.call_args.args[4].endswith(f"cmd locale get-app-locales {PACKAGE}"))
            self.assertTrue((output / "framework-readiness.log").exists())

    def test_retries_transfer_into_a_fresh_directory_without_promoting_partial_files(self):
        attempts = 0

        def commands(transport, command, *args, timeout):
            nonlocal attempts
            if command == "devices":
                self.assertEqual((transport, args, timeout), (None, ("-l",), 3))
                attempts += 1
                if attempts == 1:
                    return 0, f"{SERIAL} offline transport_id:7\n", ""
                return 0, f"foreign-phone device transport_id:8\n{SERIAL} device product:emu transport_id:9\n", ""
            if command == "shell":
                self.assertEqual((transport, args, timeout), ("9", ("getprop", "ro.boot.qemu.avd_name"), 3))
                return 0, AVD + "\n", ""
            source, destination = args
            self.assertEqual((command, source, timeout), ("pull", REMOTE, 45))
            stage = Path(destination)
            if transport == "7":
                self.assertEqual(stage.name, ".transfer-1")
                (stage / "store-05-widgets.json").write_text("retained partial file")
                return 1, "store-05-widgets.json: 100%", "device offline"
            self.assertEqual(transport, "9")
            self.assertEqual(stage.name, ".transfer-2")
            for name in ("store-04-air.json", "store-05-widgets.png", "store-06-widgets.png"):
                (stage / name).write_text("completed transfer data")
            return 0, "completed", ""

        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=commands) as command, \
                patch("android_transport.os.kill"), patch("android_transport.time.sleep") as wait:
            output = Path(work)
            self.assertEqual(pull("7", REMOTE, output, SERIAL, AVD, PID), (0, "9"))
            self.assertEqual(command.call_count, 5)
            wait.assert_called_once_with(2)
            self.assertEqual((output / ".transfer-1/store-05-widgets.json").read_text(), "retained partial file")
            self.assertEqual((output / "store-04-air.json").read_text(), "completed transfer data")
            self.assertTrue((output / "store-06-widgets.png").is_file())
            self.assertIn("device offline", (output / "adb-pull-1.log").read_text())
            log = (output / "adb-reconnect.log").read_text()
            self.assertIn("transport 9 exit=0", log)
            self.assertNotIn("foreign-phone", log)

    def test_two_failed_transfers_keep_the_first_status_and_no_selected_capture(self):
        results = [(42, "", "first transport rejected"), (124, "", "ADB timed out")]
        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=results) as command, \
                patch("android_transport.recover_transport", return_value="7"):
            output = Path(work)
            self.assertEqual(pull("7", REMOTE, output, SERIAL, AVD, PID), (42, None))
            self.assertEqual(command.call_count, 2)
            self.assertEqual(list(output.glob("store-*")), [])
            self.assertIn("exit=124", (output / "adb-pull-2.log").read_text())

    def test_refuses_a_replacement_avd_even_on_the_same_serial(self):
        results = [(1, "partial", "device offline"), (0, f"{SERIAL} device product:emu transport_id:9\n", ""),
                   (0, "other_avd\n", "")]
        with TemporaryDirectory() as work, patch("android_transport.adb", side_effect=results) as command, \
                patch("android_transport.os.kill"):
            output = Path(work)
            self.assertEqual(pull("7", REMOTE, output, SERIAL, AVD, PID), (1, None))
            self.assertEqual(command.call_count, 3)
            self.assertIn("different AVD", (output / "adb-reconnect.log").read_text())
            self.assertFalse((output / ".transfer-2").exists())

    def test_persistent_disconnect_and_process_exit_stop_before_retrying_copy(self):
        for exited in (False, True):
            with self.subTest(exited=exited), TemporaryDirectory() as work, \
                    patch("android_transport.os.kill", side_effect=ProcessLookupError if exited else None), \
                    patch("android_transport.time.sleep"):
                results = [(1, "partial", "device offline")] + [(0, f"{SERIAL} offline transport_id:7\n", "")] * 12
                with patch("android_transport.adb", side_effect=results) as command:
                    output = Path(work)
                    self.assertEqual(pull("7", REMOTE, output, SERIAL, AVD, PID), (1, None))
                    self.assertEqual(command.call_count, 1 if exited else 13)
                    self.assertFalse((output / ".transfer-2").exists())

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
