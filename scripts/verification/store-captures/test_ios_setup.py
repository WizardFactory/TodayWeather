"""Device-free regression checks for the offline Simulator runner."""
import contextlib
import io
import json
import os
from pathlib import Path
import runpy
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch


ROOT = Path(__file__).resolve().parents[3]
TOOLS = ROOT / "ios/tools/manual"
TEMPLATE = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE"
OWNED = "EEEEEEEE-DDDD-CCCC-BBBB-AAAAAAAAAAAA"


class SimulatorSetupTest(unittest.TestCase):
    def test_hosted_create_failure_cleans_only_its_registered_template(self):
        source = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        for mode, status in (("error", 42), ("timeout", 124), ("unregistered", 42),
                             ("inventory-recovery", 42), ("inventory-timeout", 124),
                             ("inventory-mixed", 124), ("inventory-error", 69)):
            with self.subTest(mode=mode), TemporaryDirectory() as work:
                root = Path(work)
                commands = {
                    "python3": f'''
                        case "${{2:-}}" in
                          template-create|device-types)
                            target=$1; phase=$2; shift 3
                            exec {shlex.quote(sys.executable)} "$target" "$phase" 0.5 "$@" ;;
                        esac
                        exec {shlex.quote(sys.executable)} "$@"
                    ''',
                    "xcrun": f'''
                        case "$*" in
                          "simctl list devicetypes")
                            echo attempt >> "$MOCK_DIR/inventory"
                            case "$MOCK_TEST" in
                              inventory-recovery)
                                if [ "$(wc -l < "$MOCK_DIR/inventory")" -eq 1 ]; then sleep 30; fi
                                ;;
                              inventory-timeout) sleep 30 ;;
                              inventory-mixed)
                                if [ "$(wc -l < "$MOCK_DIR/inventory")" -eq 1 ]; then sleep 30; fi
                                exit 69
                                ;;
                              inventory-error) exit 69 ;;
                            esac
                            ;;
                          "simctl list devices -j")
                            name=$(cat "$MOCK_DIR/name")
                            printf '{{"devices":{{"test":['
                            if [ "$MOCK_TEST" != unregistered ]; then
                              printf '{{"name":"%s","udid":"{OWNED}"}},' "$name"
                            fi
                            printf '{{"name":"%s-old","udid":"{TEMPLATE}"}}]}}}}\n' "$name"
                            ;;
                          "simctl create "*)
                            printf '%s' "$3" > "$MOCK_DIR/name"
                            if [ "$MOCK_TEST" != unregistered ]; then echo {OWNED}; fi
                            if [ "$MOCK_TEST" = timeout ]; then sleep 30; fi
                            exit 42
                            ;;
                          "simctl delete "*) echo "$3" >> "$MOCK_DIR/deletes" ;;
                        esac
                    ''',
                }
                for name, body in commands.items():
                    path = root / name
                    path.write_text("#!/bin/sh\n" + body)
                    path.chmod(0o755)
                result = subprocess.run(
                    ["bash", str(TOOLS / "run-hosted-store-capture.sh")], cwd=ROOT,
                    env={**os.environ, "PATH": f"{root}{os.pathsep}{os.environ['PATH']}",
                         "RUNNER_TEMP": str(root), "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "3",
                         "GITHUB_JOB": "ios", "DEVICE": "iPhone-17-Pro-Max", "LOCALE": "ko-KR",
                         "SHA": source, "MOCK_DIR": str(root), "MOCK_TEST": mode},
                    capture_output=True, text=True, timeout=8,
                )
                self.assertEqual(result.returncode, status, result.stdout)
                self.assertEqual((root / "ios-setup.log").read_text(), result.stdout)
                if mode.startswith("inventory-"):
                    attempts = (root / "inventory").read_text().splitlines()
                    self.assertEqual(len(attempts), 1 if mode == "inventory-error" else 2)
                    if mode != "inventory-recovery":
                        self.assertFalse((root / "name").exists())
                        self.assertFalse((root / "deletes").exists())
                        continue
                self.assertEqual((root / "name").read_text(), "tw-store-template-42-3-ios-iPhone-17-Pro-Max-ko-KR")
                if mode == "unregistered":
                    self.assertFalse((root / "deletes").exists())
                else:
                    self.assertEqual((root / "deletes").read_text().splitlines(), [OWNED])

    def run_capture(self, failure, layout_evidence=False):
        with TemporaryDirectory() as work:
            root = Path(work)
            mocks = {
                "git": 'case "$1" in diff) exit 0 ;; rev-parse) echo a9ce122ed4f9160fa2d860d473ab24778bd4a1bd ;; *) exit 2 ;; esac',
                "python3": f'''
                    case "$1:${{2:-}}" in
                      */capture.py:serve)
                        if [ "$CAPTURE_FAILURE" = fixture ]; then exit 73; fi
                        printf '{{"path":"/weather/v000903/coord/37.56,126.98","status":200}}\n' > "$4"
                        echo 12345 > "$5"
                        exec {shlex.quote(sys.executable)} -c "import time; time.sleep(60)"
                        ;;
                      */capture.py:ios-locale)
                        if [ "$CAPTURE_FAILURE" = locale ]; then exit 124; fi
                        target=$1; language=$3; shift 4
                        if [ "$#" -gt 0 ] && [ "$CAPTURE_FAILURE" = locale-readback ]; then
                          echo "Waited for the Simulator preference file"; exit 124
                        fi
                        exec {shlex.quote(sys.executable)} "$target" ios-locale "$language" "$MOCK_CONTAINER/preferences.plist" "$@"
                        ;;
                      */capture.py:receipt)
                        echo "verify native receipt" >> "$CAPTURE_CALLS"
                        if [ "$CAPTURE_FAILURE" = relocated-container ]; then exit 0; fi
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
                      "simctl list devices")
                        if [ "$CAPTURE_FAILURE" = inventory ] && [ -e "$CAPTURE_CALLS.inventory" ]; then exit 124; fi
                        touch "$CAPTURE_CALLS.inventory"
                        echo "    tw-template ({TEMPLATE}) (Shutdown)"
                        ;;
                      "simctl create "*) echo {OWNED} ;;
                      "simctl bootstatus "*) if [ "$CAPTURE_FAILURE" = boot ]; then echo "Boot watchdog expired"; exit 1; fi ;;
                      "simctl install "*)
                        if [ "$CAPTURE_FAILURE" = install-timeout ]; then echo "Stub install timed out"; exit 124; fi
                        ;;
                      "simctl location "*)
                        if [ "$CAPTURE_FAILURE" = location ]; then echo "Location service did not respond"; exit 124; fi
                        ;;
                      "simctl ui "*" content_size")
                        if [ "$CAPTURE_FAILURE" = test-export ]; then echo "Dynamic Type service busy"; exit 124; fi
                        echo large
                        ;;
                      "simctl get_app_container "*)
                        if [ -d "$MOCK_CONTAINER.reinstalled" ]; then echo "$MOCK_CONTAINER.reinstalled"; else echo "$MOCK_CONTAINER"; fi
                        ;;
                      "simctl spawn "*" log show "*) echo "Stub simulator crash log" ;;
                      "xcresulttool export "*)
                        case "$CAPTURE_FAILURE" in
                          relocated-container|invalid-relocated-container)
                            {shlex.quote(sys.executable)} - "$7" <<'PY'
import json, sys
from pathlib import Path
raw = Path(sys.argv[1])
files = ["store-01-compare", "store-02-hourly", "store-03-daily", "store-04-air", "store-05-widgets"]
for name in files:
    (raw / (name + ".png")).write_text("Shell fixture only")
attachments = [{{"suggestedHumanReadableName": name, "exportedFileName": name + ".png"}} for name in files]
for page in (1, 5):
    name = f"store-gallery-page-{{page}}-observation"
    filename = f"gallery-{{page}}.json"
    (raw / filename).write_text(json.dumps({{"page": page, "confirmationLabel": "Offline fixture label"}}))
    attachments.append({{"suggestedHumanReadableName": name + "_1.json", "exportedFileName": filename}})
(raw / "manifest.json").write_text(json.dumps([{{"attachments": attachments}}]))
PY
                            exit 0
                            ;;
                        esac
                        if [ "$CAPTURE_FAILURE" = springboard-export ]; then
                          printf 'Removal limit reached: Maps, Calendar\n\nSpringBoard failure snapshot\n' > "$7"/snapshot.txt
                          printf '[{{"attachments":[{{"suggestedHumanReadableName":"springboard-no-remove","exportedFileName":"snapshot.txt"}}]}}]' > "$7"/manifest.json
                          exit 0
                        fi
                        if [ "$CAPTURE_FAILURE" = widget-observation ]; then
                          printf 'Offline attachment fixture' > "$7"/widget.png
                          printf 'Offline title attachment fixture' > "$7"/title.png
                          printf 'Offline Home Screen attachment fixture' > "$7"/home.png
                          printf 'Offline removal alert attachment fixture' > "$7"/removal.png
                          printf 'Offline gallery attachment fixture' > "$7"/gallery.png
                          printf 'SpringBoard gallery hierarchy fixture\n' > "$7"/gallery.txt
                          printf '[{{"attachments":[{{"suggestedHumanReadableName":"springboard-widget-observation-failed_1.png","exportedFileName":"widget.png"}},{{"suggestedHumanReadableName":"app-title-observation-failed_1.png","exportedFileName":"title.png"}},{{"suggestedHumanReadableName":"springboard-home-observation-failed_1.png","exportedFileName":"home.png"}},{{"suggestedHumanReadableName":"springboard-removal-observation-failed_1.png","exportedFileName":"removal.png"}},{{"suggestedHumanReadableName":"springboard-gallery-observation-failed_1.png","exportedFileName":"gallery.png"}},{{"suggestedHumanReadableName":"springboard-gallery-hierarchy_1.txt","exportedFileName":"gallery.txt"}}]}}]' > "$7"/manifest.json
                          exit 0
                        fi
                        echo "Stub export deadline"; exit 124
                        ;;
                    esac
                ''',
                "sqlite3": "exit 0",
                "xcodebuild": f'''
                    echo "xcodebuild $*" >> "$CAPTURE_CALLS"
                    if [ "$CAPTURE_FAILURE" = build ]; then echo "Stub compilation failed" >&2; exit 65; fi
                    while [ "$#" -gt 0 ]; do
                      case "$1" in
                        -derivedDataPath) shift; derived=$1 ;;
                        TW_SERVER_URL=*) fixture=${{1#TW_SERVER_URL=}} ;;
                        test-without-building)
                          case "$CAPTURE_FAILURE" in test-export|springboard-export|widget-observation) echo "Stub XCTest failed"; exit 65 ;; esac
                          case "$CAPTURE_FAILURE" in
                            relocated-container|invalid-relocated-container)
                              mkdir "$MOCK_CONTAINER.reinstalled"
                              mv "$MOCK_CONTAINER/Library" "$MOCK_CONTAINER.reinstalled/"
                              if [ "$CAPTURE_FAILURE" = invalid-relocated-container ]; then
                                state="$MOCK_CONTAINER.reinstalled/Library/Application Support/TodayWeather/app_state.json"
                                {shlex.quote(sys.executable)} - "$state" <<'PY'
import json, sys
from pathlib import Path
path = Path(sys.argv[1])
state = json.loads(path.read_text())
state["placeIndex"] = -1
path.write_text(json.dumps(state))
PY
                              fi
                              ;;
                          esac
                          echo "Test Case stub testCaptureTheStoreScreens passed."
                          exit 0
                          ;;
                      esac
                      shift
                    done
                    app="$derived/Build/Products/Debug-iphonesimulator/TodayWeather.app"
                    mkdir -p "$app"
                    {shlex.quote(sys.executable)} - "$app/Info.plist" "$fixture" <<'PY'
import plistlib, sys
with open(sys.argv[1], "wb") as file:
    plistlib.dump({{"GADApplicationIdentifier": "ca-app-pub-3940256099942544~1458002511",
                   "TWAdMobBannerUnit": "", "TWAdMobAppOpenUnit": "", "TWServerURL": sys.argv[2]}}, file)
PY
                ''',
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
                     "CAPTURE_CALLS": str(root / "calls"), "CAPTURE_FAILURE": failure,
                     "TW_STORE_LAYOUT_EVIDENCE_DIR": str(root / "layout") if layout_evidence else "",
                     "MOCK_CONTAINER": str(root / "container")},
            )
            diagnostics = {log.name: log.read_text() for log in (root / "output").glob("*.log")}
            for path in root.rglob("device.txt"):
                diagnostics[str(path.relative_to(root))] = path.read_text()
            for path in (root / "output").rglob("*.png"):
                diagnostics[str(path.relative_to(root / "output"))] = path.read_bytes()
            for path in (root / "output").rglob("store-gallery-page-*-observation.json"):
                diagnostics[str(path.relative_to(root / "output"))] = json.loads(path.read_text())
            observed = root / "output" / "observed-state.json"
            if observed.exists():
                diagnostics[observed.name] = json.loads(observed.read_text())
            return result, (root / "calls").read_text(), diagnostics

    def test_boot_failure_keeps_command_output_status_and_cleans_up(self):
        result, calls, logs = self.run_capture("boot")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Boot watchdog expired", result.stdout)
        self.assertIn("phase=capture-bootstatus status=1", result.stderr)
        self.assertIn(f"simctl delete {OWNED}", calls)
        self.assertNotIn(f"simctl delete {TEMPLATE}", calls)
        self.assertNotIn("xcodebuild.log", logs)

    def test_build_failure_preserves_diagnostics(self):
        result, calls, logs = self.run_capture("build")
        self.assertEqual(result.returncode, 65, result.stderr)
        self.assertIn("phase=build-for-testing status=65", result.stderr)
        self.assertIn("Stub compilation failed", logs["build.log"])
        self.assertIn(f"simctl delete {OWNED}", calls)

    def test_inventory_preserves_its_timeout_status(self):
        result, calls, _ = self.run_capture("inventory")
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertIn("phase=simulator-inventory status=124", result.stderr)
        self.assertNotIn("simctl delete", calls)

    def test_fixture_failure_exits_before_mutating_a_simulator(self):
        result, calls, _ = self.run_capture("fixture")
        self.assertEqual(result.returncode, 73, result.stderr)
        self.assertIn("phase=fixture-start status=73", result.stderr)
        self.assertNotIn("simctl create", calls)

    def test_locale_setup_timeout_preserves_status_and_cleans_up(self):
        result, calls, logs = self.run_capture("locale")
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertIn("phase=set-system-locale status=124", result.stderr)
        self.assertNotIn("defaults write", calls)
        self.assertNotIn("build.log", logs)
        self.assertIn(f"simctl delete {OWNED}", calls)

    def test_post_boot_timeouts_are_bounded_after_app_install(self):
        for failure, phase, message in (
            ("locale-readback", "check-system-locale", "Waited for the Simulator preference file"),
            ("location", "set-location", "Location service did not respond"),
        ):
            with self.subTest(failure=failure):
                result, calls, logs = self.run_capture(failure)
                self.assertEqual(result.returncode, 124, result.stderr)
                self.assertIn(f"phase={phase} started timeout=90s", result.stderr)
                self.assertIn(f"phase={phase} status=124", result.stderr)
                self.assertIn(message, result.stdout)
                self.assertIn(f"simctl install {OWNED}", calls)
                self.assertIn(f"simctl delete {OWNED}", calls)
                self.assertEqual(calls.splitlines().count(f"simctl boot {OWNED}"), 1)
                self.assertNotIn("xcodebuild.log", logs)
                self.assertNotIn("verify native receipt", calls)

    def test_install_timeout_keeps_setup_and_install_logs_and_cleans_the_device(self):
        result, calls, logs = self.run_capture("install-timeout")
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertIn("phase=app-install status=124", result.stderr)
        self.assertIn("Stub install timed out", logs["install.log"])
        self.assertIn(f"simctl delete {OWNED}", calls)
        self.assertNotIn(f"simctl delete {TEMPLATE}", calls)
        self.assertNotIn("test-without-building", calls)
        self.assertNotIn("verify native receipt", calls)

    def test_export_timeout_and_earlier_xctest_failure_keep_the_original_status(self):
        for failure, status in (("export", 124), ("test-export", 65)):
            with self.subTest(failure=failure):
                result, calls, logs = self.run_capture(failure)
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertIn("Stub export deadline", logs["export.log"])
                self.assertIn("xcresulttool export attachments", calls)
                self.assertIn(f"simctl delete {OWNED}", calls)
                self.assertEqual(calls.splitlines().count(f"simctl boot {OWNED}"), 1)
                self.assertEqual(calls.splitlines().count(f"simctl shutdown {OWNED}"), 1)

    def test_localized_app_first_launch_belongs_to_xctest(self):
        result, calls, _ = self.run_capture("export")
        self.assertIn("test-without-building", calls)
        self.assertNotIn(f"simctl launch {OWNED}", calls)
        self.assertNotIn(" content_size", calls)
        self.assertEqual(result.returncode, 124, result.stderr)

    def test_optional_layout_readback_is_separate_and_preserves_capture_status(self):
        for failure, status, message in (
            ("relocated-container", 0, "\nlarge\n"),
            ("test-export", 65, "Dynamic Type readback unavailable (exit 124)"),
        ):
            with self.subTest(failure=failure):
                result, calls, diagnostics = self.run_capture(failure, layout_evidence=True)
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertIn(f"simctl ui {OWNED} content_size", calls)
                evidence = diagnostics["layout/device.txt"]
                self.assertIn("locale=ko-KR", evidence)
                self.assertIn("runtime=iOS-test", evidence)
                self.assertIn(message, evidence)
                self.assertNotIn("output/raw/device.txt", diagnostics)

    def test_springboard_failure_snapshot_is_retained_with_the_test_status(self):
        result, calls, logs = self.run_capture("springboard-export")
        self.assertEqual(result.returncode, 65, result.stderr)
        self.assertIn("-only-testing:TodayWeatherUITests/ManualUITests/testDefaultWidgetRemovalBudget", calls)
        self.assertNotIn("verify native receipt", calls)
        self.assertEqual(logs.get("springboard.log"), "Removal limit reached: Maps, Calendar\n\nSpringBoard failure snapshot\n")

    def test_observation_failure_screenshots_are_retained_outside_raw(self):
        result, calls, diagnostics = self.run_capture("widget-observation")
        self.assertEqual(result.returncode, 65, result.stderr)
        self.assertNotIn("verify native receipt", calls)
        self.assertEqual(diagnostics.get("springboard-widget-observation-failed.png"), b"Offline attachment fixture")
        self.assertEqual(diagnostics.get("app-title-observation-failed.png"), b"Offline title attachment fixture")
        self.assertEqual(diagnostics.get("springboard-home-observation-failed.png"), b"Offline Home Screen attachment fixture")
        self.assertEqual(diagnostics.get("springboard-removal-observation-failed.png"), b"Offline removal alert attachment fixture")
        self.assertEqual(diagnostics.get("springboard-gallery-observation-failed.png"), b"Offline gallery attachment fixture")
        self.assertEqual(diagnostics.get("springboard-gallery.log"), "SpringBoard gallery hierarchy fixture\n")
        self.assertNotIn("raw/store-01-compare.png", diagnostics)
        self.assertNotIn("raw/store-05-widgets.png", diagnostics)

    def test_receipt_reads_the_container_relocated_by_xctest(self):
        result, calls, diagnostics = self.run_capture("relocated-container")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls.count(f"simctl get_app_container {OWNED}"), 2)
        self.assertIn("verify native receipt", calls)
        self.assertEqual(diagnostics["observed-state.json"]["places"][1]["name"], "서울")
        for page in (1, 5):
            self.assertEqual(diagnostics[f"raw/store-gallery-page-{page}-observation.json"],
                             {"page": page, "confirmationLabel": "Offline fixture label"})

        result, calls, diagnostics = self.run_capture("invalid-relocated-container")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("invalid selected place index", result.stderr)
        self.assertNotIn("verify native receipt", calls)
        self.assertNotIn("observed-state.json", diagnostics)

    def test_phase_kills_a_stalled_command_and_reports_timeout(self):
        result = subprocess.run(
            [sys.executable, str(TOOLS / "run-simulator-phase.py"), "bootstatus", "0.5",
             "sh", "-c", "echo waiting; sleep 30 & wait"],
            capture_output=True, text=True, timeout=5,
        )
        self.assertEqual(result.returncode, 124)
        self.assertIn("waiting", result.stdout)
        self.assertIn("phase=bootstatus status=124 timeout=0.5s", result.stderr)

    def test_phase_preserves_install_timeout_when_group_kill_is_denied(self):
        run = runpy.run_path(str(TOOLS / "run-simulator-phase.py"))["main"]
        command = ["xcrun", "simctl", "install", OWNED, "/tmp/test.app"]
        for direct_kill_denied in (False, True):
            with self.subTest(direct_kill_denied=direct_kill_denied):
                child = Mock(pid=42)
                child.communicate.side_effect = subprocess.TimeoutExpired(command, 120)
                if direct_kill_denied:
                    child.kill.side_effect = PermissionError(1, "Operation not permitted")
                    child.wait.side_effect = subprocess.TimeoutExpired(command, 5)
                diagnostic = io.StringIO()
                with (patch.object(sys, "argv", ["phase.py", "app-install", "120", *command]),
                      patch("signal.signal"),
                      patch("subprocess.Popen", return_value=child),
                      patch("os.killpg", side_effect=PermissionError(1, "Operation not permitted")),
                      contextlib.redirect_stderr(diagnostic)):
                    self.assertEqual(run(), 124)
                child.kill.assert_called_once_with()
                child.wait.assert_called_once_with(timeout=5)
                self.assertIn("phase=app-install status=124 timeout=120s", diagnostic.getvalue())
                self.assertIn("could not stop the process group", diagnostic.getvalue())
                if direct_kill_denied:
                    self.assertIn("did not exit within 5s", diagnostic.getvalue())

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
