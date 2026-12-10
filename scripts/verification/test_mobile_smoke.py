#!/usr/bin/env python3
"""Offline unit and contract test suite for .agents/skills/verify-mobile-device/scripts/mobile_smoke.py."""
from __future__ import annotations

import ast
import hashlib
import io
import json
import os
import plistlib
import re
import sqlite3
import stat
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from typing import Optional
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / ".agents/skills/verify-mobile-device/scripts/mobile_smoke.py"
TEST_PATH = Path(__file__).resolve()


def _encode_mutf8(s: str) -> bytes:
    """Encode Python str to Android DEX Modified UTF-8 (NUL -> C0 80, supplementary -> 3+3 surrogate pair)."""
    out = bytearray()
    for ch in s:
        cp = ord(ch)
        if cp == 0:
            out.extend(b"\xc0\x80")
        elif cp <= 0x7F:
            out.append(cp)
        elif cp <= 0x7FF:
            out.append(0xC0 | (cp >> 6))
            out.append(0x80 | (cp & 0x3F))
        elif cp <= 0xFFFF:
            out.append(0xE0 | (cp >> 12))
            out.append(0x80 | ((cp >> 6) & 0x3F))
            out.append(0x80 | (cp & 0x3F))
        else:
            cp2 = cp - 0x10000
            hi = 0xD800 + (cp2 >> 10)
            lo = 0xDC00 + (cp2 & 0x3FF)
            for u in (hi, lo):
                out.append(0xE0 | (u >> 12))
                out.append(0x80 | ((u >> 6) & 0x3F))
                out.append(0x80 | (u & 0x3F))
    return bytes(out)


def make_valid_app_state(
    *,
    fcm_token=None,
    registration_id=None,
    records=None,
    handback_gen=None,
    migration_override="DEFAULT",
    push_override=None,
    platform_type: str = "android",
) -> dict:
    if migration_override == "DEFAULT":
        mig = {
            "source": "",
            "migratedAtMillis": 1700000000000,
            "keys": {},
        }
        # AppState.swift:288 omits handBackGeneration when nil (and rejects explicit null on decode);
        # AppState.kt:159 serializes explicit null or Int and accepts both.
        if handback_gen is not None or platform_type != "ios":
            mig["handBackGeneration"] = handback_gen
    else:
        mig = migration_override
    push = (
        {
            "registrationId": registration_id,
            "type": platform_type,
            "category": "",
            "fcmToken": fcm_token,
            "records": list(records or []),
            "needsAlertIntro": False,
        }
        if push_override is None
        else push_override
    )
    return {
        "schemaVersion": 1,
        "places": [
            {
                "currentPosition": True,
                "disable": True,
                "name": None,
                "address": None,
                "country": None,
                "location": None,
                "source": None,
                "photo": None,
                "cordova": None,
            }
        ],
        "placeIndex": 0,
        "units": {
            "temperatureUnit": "C",
            "windSpeedUnit": "m/s",
            "pressureUnit": "hPa",
            "distanceUnit": "km",
            "precipitationUnit": "mm",
            "airUnit": "airkorea",
        },
        "settings": {"startupPage": "0", "refreshInterval": "0", "theme": "light"},
        "push": push,
        "expandShortChart": False,
        "cordovaExtras": {},
        "migration": mig,
    }


def _encode_uleb128(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            break
    return bytes(out)


def build_synthetic_dex(
    build_config_fields: dict,
    extra_strings: Optional[list] = None,
    include_build_config: bool = True,
) -> bytes:
    """Build a minimal valid DEX binary containing BuildConfig static_values and extra string_ids."""
    strings_set = set(extra_strings or [])
    class_desc = "Lnet/wizardfactory/todayweather/BuildConfig;"
    if include_build_config:
        strings_set.add(class_desc)
        strings_set.add("Ljava/lang/Object;")
        for name, val in build_config_fields.items():
            strings_set.add(name)
            if isinstance(val, bool):
                strings_set.add("Z")
            elif isinstance(val, str):
                strings_set.add("Ljava/lang/String;")
                strings_set.add(val)
            elif val is None:
                strings_set.add("Ljava/lang/String;")
    strings = sorted(strings_set)
    str_to_idx = {s: i for i, s in enumerate(strings)}

    types = []
    if include_build_config:
        type_descs = sorted(
            {class_desc, "Ljava/lang/Object;"}
            | {("Z" if isinstance(v, bool) else "Ljava/lang/String;") for v in build_config_fields.values()}
        )
        types = [str_to_idx[d] for d in type_descs]
        type_to_idx = {d: i for i, d in enumerate(type_descs)}
    else:
        type_to_idx = {}

    fields = []
    field_names_sorted = sorted(build_config_fields.keys()) if include_build_config else []
    for name in field_names_sorted:
        val = build_config_fields[name]
        tdesc = "Z" if isinstance(val, bool) else "Ljava/lang/String;"
        fields.append((type_to_idx[class_desc], type_to_idx[tdesc], str_to_idx[name]))

    # Layout: header (112) | string_ids | type_ids | field_ids | class_defs | data
    header_size = 112
    string_ids_off = header_size
    type_ids_off = string_ids_off + len(strings) * 4
    field_ids_off = type_ids_off + len(types) * 4
    class_defs_off = field_ids_off + len(fields) * 8
    class_defs_count = 1 if include_build_config else 0
    data_start = class_defs_off + class_defs_count * 32

    data = bytearray()
    string_data_offs = []
    for s in strings:
        string_data_offs.append(data_start + len(data))
        utf8 = _encode_mutf8(s)
        data.extend(_encode_uleb128(len(s)))
        data.extend(utf8)
        data.append(0)

    class_data_off = 0
    static_values_off = 0
    if include_build_config:
        class_data_off = data_start + len(data)
        data.extend(_encode_uleb128(len(fields)))  # static_fields_size
        data.extend(_encode_uleb128(0))  # instance_fields_size
        data.extend(_encode_uleb128(0))  # direct_methods_size
        data.extend(_encode_uleb128(0))  # virtual_methods_size
        prev_idx = 0
        for idx in range(len(fields)):
            data.extend(_encode_uleb128(idx - prev_idx))
            data.extend(_encode_uleb128(0x0019))  # public static final
            prev_idx = idx

        static_values_off = data_start + len(data)
        data.extend(_encode_uleb128(len(fields)))
        for name in field_names_sorted:
            val = build_config_fields[name]
            if isinstance(val, bool):
                data.append((1 << 5) | 0x1F if val else (0 << 5) | 0x1F)
            elif val is None:
                data.append(0x1E)
            elif isinstance(val, str):
                sidx = str_to_idx[val]
                if sidx <= 0xFF:
                    data.append((0 << 5) | 0x17)
                    data.extend(struct.pack("<B", sidx))
                elif sidx <= 0xFFFF:
                    data.append((1 << 5) | 0x17)
                    data.extend(struct.pack("<H", sidx))
                else:
                    data.append((3 << 5) | 0x17)
                    data.extend(struct.pack("<I", sidx))

    body = bytearray()
    for off in string_data_offs:
        body.extend(struct.pack("<I", off))
    for tidx in types:
        body.extend(struct.pack("<I", tidx))
    for cidx, tidx, nidx in fields:
        body.extend(struct.pack("<HHI", cidx, tidx, nidx))
    if include_build_config:
        body.extend(
            struct.pack(
                "<IIIIIIII",
                type_to_idx[class_desc],
                0x0011,
                type_to_idx["Ljava/lang/Object;"],
                0,
                0xFFFFFFFF,
                0,
                class_data_off,
                static_values_off,
            )
        )
    body.extend(data)
    file_size = header_size + len(body)
    header = struct.pack(
        "<8sI20sIIIIIIIIIIIIIIIIIIII",
        b"dex\n035\x00",
        0,
        b"\x00" * 20,
        file_size,
        header_size,
        0x12345678,
        0,
        0,
        0,
        len(strings),
        string_ids_off if strings else 0,
        len(types),
        type_ids_off if types else 0,
        0,
        0,
        len(fields),
        field_ids_off if fields else 0,
        0,
        0,
        class_defs_count,
        class_defs_off if class_defs_count else 0,
        len(data),
        data_start,
    )
    return bytes(header + body)


def build_synthetic_apk(path: Path, dex_bytes: bytes) -> Path:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("classes.dex", dex_bytes)
        zf.writestr("AndroidManifest.xml", b"dummy")
    return path


def build_synthetic_ios_app(
    app_dir: Path,
    info: dict,
    google_plist: Optional[dict] = None,
) -> Path:
    app_dir.mkdir(parents=True, exist_ok=True)
    with (app_dir / "Info.plist").open("wb") as f:
        plistlib.dump(info, f)
    (app_dir / "TodayWeather").write_bytes(b"\xcf\xfa\xed\xfeBINARY")
    if google_plist is not None:
        with (app_dir / "GoogleService-Info.plist").open("wb") as f:
            plistlib.dump(google_plist, f)
    return app_dir


def make_png_bytes() -> bytes:
    return b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


class FakeRunner:
    """Deterministic subprocess double recording every command invoked."""

    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def __call__(self, cmd, **kwargs):
        cmd_list = [str(c) for c in cmd]
        self.calls.append(cmd_list)
        return self.handler(cmd_list, kwargs)


def make_completed(cmd, rc=0, stdout="", stderr="", binary=False):
    if binary:
        out = stdout if isinstance(stdout, bytes) else stdout.encode("utf-8")
        err = stderr if isinstance(stderr, bytes) else stderr.encode("utf-8")
    else:
        out = stdout if isinstance(stdout, str) else stdout.decode("utf-8")
        err = stderr if isinstance(stderr, str) else stderr.decode("utf-8")
    return subprocess.CompletedProcess(cmd, rc, out, err)


def load_module():
    import importlib.util

    spec = importlib.util.spec_from_file_location("mobile_smoke", str(SCRIPT_PATH))
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load {SCRIPT_PATH}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules["mobile_smoke"] = mod
    spec.loader.exec_module(mod)
    return mod


class TestSyntaxAndRepoContracts(unittest.TestCase):
    def test_python39_ast_grammar_gate(self):
        self.assertTrue(SCRIPT_PATH.is_file(), f"Missing {SCRIPT_PATH}")
        for p in (SCRIPT_PATH, TEST_PATH):
            src = p.read_text(encoding="utf-8")
            ast.parse(src, filename=str(p), feature_version=(3, 9))

    def test_skill_symlinks_and_markdown_links(self):
        canonical = REPO_ROOT / ".agents/skills/verify-mobile-device"
        self.assertTrue((canonical / "SKILL.md").is_file())
        for host_dir in (".claude/skills/verify-mobile-device", ".codex/skills/verify-mobile-device"):
            link = REPO_ROOT / host_dir
            self.assertTrue(link.is_symlink(), f"{host_dir} must be a symlink")
            raw = os.readlink(link)
            self.assertFalse(os.path.isabs(raw), f"{host_dir} symlink must be relative, got {raw}")
            self.assertEqual(link.resolve(), canonical.resolve())

        md_files = [
            REPO_ROOT / "docs/operations/mobile-device-smoke.md",
            REPO_ROOT / "docs/operations/android-release.md",
            REPO_ROOT / "docs/operations/github-releases.md",
            REPO_ROOT / "ios/README.md",
            *sorted(canonical.rglob("*.md")),
        ]
        missing = []
        for f in md_files:
            txt = re.sub(r"```.*?```", "", f.read_text(encoding="utf-8"), flags=re.S)
            txt = re.sub(r"`[^`\n]+`", "", txt)
            for m in re.finditer(r"\[[^\]]+\]\(([^)]+)\)", txt):
                href = m.group(1).strip()
                if href.startswith(("http://", "https://", "mailto:", "#")):
                    continue
                target = href.split("#", 1)[0]
                if not target:
                    continue
                resolved = (f.parent / target).resolve()
                if not resolved.exists():
                    missing.append((str(f.relative_to(REPO_ROOT)), href))
        self.assertEqual(missing, [], f"Broken markdown links: {missing}")


class TestMobileSmokeCLI(unittest.TestCase):
    def setUp(self):
        self.mod = load_module()
        self.tmp = tempfile.TemporaryDirectory(prefix="tw-smoke-test-")
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        (self.home / ".agents").mkdir(parents=True)
        self.out = self.root / "out"

    def tearDown(self):
        self.tmp.cleanup()

    def write_exclusions(self, content: str, path: Optional[Path] = None) -> Path:
        p = path or (self.home / ".agents/device-testing.md")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        return p

    def run_cli(self, argv, runner, env=None):
        stdout = io.StringIO()
        stderr = io.StringIO()
        merged_env = {"PATH": "/usr/bin:/bin", "HOME": str(self.home)}
        if env:
            merged_env.update(env)
        rc = self.mod.main(
            argv,
            home=self.home,
            runner=runner,
            env=merged_env,
            stdout=stdout,
            stderr=stderr,
        )
        return rc, stdout.getvalue(), stderr.getvalue()

    def ios_devices_payload(self, devices):
        return json.dumps({"result": {"devices": devices}})

    def ios_crash_files_payload(self, filenames):
        return json.dumps({"result": {"files": [{"name": fn, "relativePath": fn} for fn in filenames]}})

    def ios_processes_payload(self, procs):
        return json.dumps({"result": {"runningProcesses": procs}})

    def ios_lock_payload(self, passcode_required=False):
        return json.dumps({"result": {"passcodeRequired": passcode_required}})

    # --- 1. Exclusions & Canonical Device Identity ---

    def test_exclusions_real_shape_blocks_excluded_aliases_and_allows_active(self):
        # Sanitized real-shape policy file: bold Exclude with quoted Korean name + UDID, adjacent Active line
        self.write_exclusions(
            "# Device Testing\n\n"
            "- **Exclude `\"테스트의 iPhone\"` (iPhone 12 Pro Max, UDID `00008101-AAAA000011112222`) from all testing** — owner phone.\n"
            "- Active physical test phones: Galaxy (`SERIALACTIVE1`), iPhone (`00008020-BBBB000033334444`).\n"
        )
        dev_excl = {
            "identifier": "COREDEV-EXCL-UUID",
            "hardwareProperties": {
                "udid": "00008101-AAAA000011112222",
                "ecid": 999888777,
                "serialNumber": "SNEXCL123",
            },
            "deviceProperties": {"name": "테스트의 iPhone"},
            "connectionProperties": {
                "tunnelState": "connected",
                "localHostnames": ["test-excl.coredevice.local"],
            },
        }
        dev_ok = {
            "identifier": "COREDEV-OK-UUID",
            "hardwareProperties": {
                "udid": "00008020-BBBB000033334444",
                "ecid": 111222333,
                "serialNumber": "SNOK456",
            },
            "deviceProperties": {"name": "Test Phone OK"},
            "connectionProperties": {
                "tunnelState": "connected",
                "localHostnames": ["test-ok.coredevice.local"],
            },
        }

        dev_sim = {
            "identifier": "SIM-WATCH-1",
            "hardwareProperties": {"udid": "FF2B21E1-1543-442A-AF24-AA2705ED5FE2", "reality": "simulated", "platform": "watchOS"},
            "deviceProperties": {"name": "Apple Watch Sim"},
            "connectionProperties": {"tunnelState": "disconnected", "transportType": "sameMachine"},
        }

        def handler(cmd, kw):
            if cmd[:3] == ["xcrun", "devicectl", "list"]:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(self.ios_devices_payload([dev_sim, dev_excl, dev_ok]), encoding="utf-8")
                return make_completed(cmd, 0, "ok")
            if cmd[:2] == ["adb", "devices"]:
                return make_completed(
                    cmd,
                    0,
                    "List of devices attached\nSERIALACTIVE1 device usb:1-1 product:p1 model:SM_G996 device:t2s transport_id:1\n",
                )
            return make_completed(cmd, 0, "")

        # Excluded iPhone blocked via CoreDevice UUID, ECID, serial, NFD Korean name, and DNS name
        import unicodedata

        nfd_name = unicodedata.normalize("NFD", "테스트의 iPhone")
        for alias in [
            "00008101-AAAA000011112222",
            "COREDEV-EXCL-UUID",
            "999888777",
            "SNEXCL123",
            nfd_name,
            "test-excl.coredevice.local",
        ]:
            runner = FakeRunner(handler)
            rc, out, err = self.run_cli(
                ["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", alias, "--out", str(self.out / "e1")],
                runner,
            )
            self.assertEqual(rc, 2, (alias, out, err))
            self.assertIn("BLOCKED", err)
            self.assertNotIn("테스트의 iPhone", err)
            # Only list devices called, never info/lockState/apps
            self.assertEqual(len(runner.calls), 1, (alias, runner.calls))

        # Active iPhone NOT blocked by exclusion parser (discover tags excluded and hides raw IDs AND --out path from stdout!)
        runner = FakeRunner(handler)
        secret_out = self.out / "SER_SECRET_999"
        rc, out, err = self.run_cli(["discover", "--platform", "both", "--out", str(secret_out)], runner)
        self.assertEqual(rc, 0, (out, err))
        self.assertIn("EXCLUDED", out)
        for raw_id in ("00008101-AAAA000011112222", "00008020-BBBB000033334444", "SERIALACTIVE1", "SER_SECRET_999"):
            self.assertNotIn(raw_id, out)
        self.assertIn("00008020-BBBB000033334444", (secret_out / "ios/devices.json").read_text(encoding="utf-8"))
        self.assertIn("SERIALACTIVE1", (secret_out / "android/devices.txt").read_text(encoding="utf-8"))

    def test_exclusions_empty_file_allowed_ambiguous_and_mixed_lines_fail_closed(self):
        # 1. Clean policy file with zero exclusions -> allowed
        self.write_exclusions("# Device Testing\n\n- Active physical test phones: `SERIALACTIVE1`.\n")
        runner = FakeRunner(
            lambda cmd, kw: make_completed(
                cmd, 0, "List of devices attached\nSERIALACTIVE1 device model:SM_G996 device:t2s\n"
            )
        )
        rc, _, err = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "empty")], runner)
        self.assertEqual(rc, 0, err)

        # 2. Ambiguous non-Active line containing 'exclud' -> BLOCKED
        self.write_exclusions("Do not touch the excluded phone please.\n")
        rc, _, err = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "ambig")], runner)
        self.assertEqual(rc, 2, err)

        # 3. Exclusion line with zero tokens -> BLOCKED
        self.write_exclusions("- Exclude owner iPhone from testing.\n")
        rc, _, err = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "notok")], runner)
        self.assertEqual(rc, 2, err)

        # 4. Mixed iOS+Android line with serial + UDID -> blocks that Android serial
        self.write_exclusions("- Exclude Galaxy (`SERIALACTIVE1`) and iPhone (`00008101-AAAA000011112222`)\n")
        r_mix = FakeRunner(
            lambda cmd, kw: make_completed(
                cmd, 0, "List of devices attached\nSERIALACTIVE1 device model:SM_G996 device:t2s\n"
            )
        )
        rc, _, err = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SERIALACTIVE1", "--out", str(self.out / "mix1")],
            r_mix,
        )
        self.assertEqual(rc, 2, err)
        self.assertEqual(len(r_mix.calls), 1)  # only adb devices -l

        # 5. Mixed iOS+Android line with friendly-name-only Galaxy + UDID -> blocks ANY Android target
        self.write_exclusions("- Exclude `\"My Galaxy Phone\"` and iPhone (`00008101-AAAA000011112222`)\n")
        rc, _, err = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SERIALACTIVE1", "--out", str(self.out / "mix2")],
            r_mix,
        )
        self.assertEqual(rc, 2, err)

        # 6. iOS-only line whose token matches an Android alias -> STILL blocks Android!
        self.write_exclusions("- Exclude iPhone (`SERIALACTIVE1`, UDID `00008101-AAAA000011112222`)\n")
        rc, _, err = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SERIALACTIVE1", "--out", str(self.out / "iosmatch")],
            r_mix,
        )
        self.assertEqual(rc, 2, err)

        # 7. Unmatchable Android exclusions (`Galaxy`, `GalaxyS21`, `14`, `2026-12-10`, bare `192.168.1.50:5555`)
        #    block BOTH `discover` AND `doctor` with 2 BLOCKED and ZERO adb calls!
        for idx_u, line_u in enumerate(
            [
                "- Exclude `Galaxy` from testing\n",
                "- Exclude `GalaxyS21` from testing\n",
                "- Exclude Pixel on Android `14` from testing\n",
                "- Exclude Android phone added `2026-12-10`\n",
                "- Exclude Android (`192.168.1.50:5555`)\n",
            ]
        ):
            self.write_exclusions(line_u)
            r_unm = FakeRunner(
                lambda cmd, kw: make_completed(
                    cmd, 0, "List of devices attached\nSERIALACTIVE1 device model:SM_G996 device:t2s\n"
                )
            )
            rc_d, _, err_d = self.run_cli(
                ["discover", "--platform", "android", "--out", str(self.out / f"unm_disc_{idx_u}")],
                r_unm,
            )
            self.assertEqual(rc_d, 2, (line_u, err_d))
            rc_doc, _, err_doc = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SERIALACTIVE1", "--out", str(self.out / f"unm_doc_{idx_u}")],
                r_unm,
            )
            self.assertEqual(rc_doc, 2, (line_u, err_doc))
            self.assertEqual(len(r_unm.calls), 0, (line_u, r_unm.calls))

        # 8. Prefixed `serial:SERIALACTIVE1` IS a valid Android host identifier and blocks that target
        self.write_exclusions("- Exclude Android (`serial:SERIALACTIVE1`)\n")
        r_pref = FakeRunner(
            lambda cmd, kw: make_completed(
                cmd, 0, "List of devices attached\nSERIALACTIVE1 device model:SM_G996 device:t2s\n"
            )
        )
        rc, _, err = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SERIALACTIVE1", "--out", str(self.out / "pref")],
            r_pref,
        )
        self.assertEqual(rc, 2, err)
        self.assertEqual(len(r_pref.calls), 1)  # host-only adb devices -l only

        # 9. Mixed-case mDNS exclusion normalizes to hardware serial -> blocks BOTH USB AND rotated mDNS (CODEX-3400-201)!
        self.write_exclusions("- Exclude Android (`serial:ADB-SerialActive1-old99._ADB-TLS-CONNECT._TCP`)\n")
        r_mdns = FakeRunner(
            lambda cmd, kw: make_completed(
                cmd,
                0,
                "List of devices attached\n"
                "SERIALACTIVE1 device usb:1-1 model:SM_G996 device:t2s\n"
                "adb-SERIALACTIVE1-new77._adb-tls-connect._tcp device model:SM_G996 device:t2s\n",
            )
        )
        for tgt in ("SERIALACTIVE1", "adb-SERIALACTIVE1-new77._adb-tls-connect._tcp"):
            r_mdns.calls.clear()
            rc_m, _, err_m = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", tgt, "--out", str(self.out / f"mdns_{tgt[:6]}")],
                r_mdns,
            )
            self.assertEqual(rc_m, 2, (tgt, err_m))
            self.assertEqual(len(r_mdns.calls), 1, (tgt, r_mdns.calls))

        # 9b. Invalid UTF-8 exclusion file -> 2 BLOCKED cleanly with zero device calls (CODEX-3400-212)!
        (self.home / ".agents/device-testing.md").write_bytes(b"\xff\xfe\x00invalid-utf8")
        r_utf = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, ""))
        rc_utf, _, err_utf = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "bad_utf8")], r_utf)
        self.assertEqual(rc_utf, 2)
        self.assertEqual(len(r_utf.calls), 0)
        self.assertNotIn(str(self.home), err_utf)

        # 9c. Unreadable ~/.agents dir (chmod 000) -> 2 BLOCKED with zero calls & no path leak (CODEX-3400-213)!
        (self.home / ".agents/device-testing.md").write_text("- Exclude Android (`serial:12345678`)\n", encoding="utf-8")
        os.chmod(self.home / ".agents", 0o000)
        try:
            r_perm = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, ""))
            rc_pm, _, err_pm = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "perm_excl")], r_perm)
            self.assertEqual(rc_pm, 2)
            self.assertEqual(len(r_perm.calls), 0)
            self.assertNotIn(str(self.home), err_pm)
        finally:
            os.chmod(self.home / ".agents", 0o700)

        # 9d. All-digit prefixed serial (`serial:12345678`) IS valid host-matchable Android exclusion (CLAUDE-3400-205)!
        r_num = FakeRunner(
            lambda cmd, kw: make_completed(
                cmd, 0, "List of devices attached\n12345678 device model:SM_G996\nSEROTHER99 device model:Pixel\n"
            )
        )
        rc_nb, _, _ = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "12345678", "--out", str(self.out / "num_blk")],
            r_num,
        )
        self.assertEqual(rc_nb, 2)
        self.assertEqual(len(r_num.calls), 1)
        rc_nd, out_nd, err_nd = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "num_disc")], r_num)
        self.assertEqual(rc_nd, 0, err_nd)
        self.assertIn("EXCLUDED", out_nd)

        # 9e. Markdown headings containing exclusion declarations MUST block with exit 2 and zero device calls (CODEX-3400-216)!
        # Pure section headings (`## Excluded`, `## Excluded devices`) remain supported.
        for hidx, bad_hdr in enumerate(
            [
                "## Exclude Android (`serial:12345678`)\n",
                "### Excluded: `00008101-AAAA000011112222`\n",
                "## Exclude Pixel 8\n",
            ]
        ):
            self.write_exclusions(bad_hdr)
            r_hdr = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, "List of devices attached\n12345678 device\n"))
            rc_hd, _, err_hd = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / f"hdr_d_{hidx}")], r_hdr)
            self.assertEqual(rc_hd, 2, (bad_hdr, err_hd))
            rc_hc, _, err_hc = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "12345678", "--out", str(self.out / f"hdr_c_{hidx}")],
                r_hdr,
            )
            self.assertEqual(rc_hc, 2, (bad_hdr, err_hc))
            self.assertEqual(len(r_hdr.calls), 0, (bad_hdr, r_hdr.calls))

        self.write_exclusions("## Excluded devices\n- Android (`serial:12345678`)\n")
        r_sec = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, "List of devices attached\n12345678 device\n"))
        rc_sec, _, _ = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "12345678", "--out", str(self.out / "sec_hdr")],
            r_sec,
        )
        self.assertEqual(rc_sec, 2)
        self.assertEqual(len(r_sec.calls), 1)  # host-only adb devices -l only

        # 10. Android emulator target rejected by doctor (2 BLOCKED, 0 calls) & tagged EMULATOR in discover (CODEX-3400-207)!
        self.write_exclusions("# Empty\n")
        r_emu = FakeRunner(
            lambda cmd, kw: make_completed(cmd, 0, "List of devices attached\nemulator-5554 device product:sdk_gphone64\n")
        )
        rc_ed, out_ed, err_ed = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "emu_d")], r_emu)
        self.assertEqual(rc_ed, 0, err_ed)
        self.assertIn("EMULATOR", out_ed)
        r_emu.calls.clear()
        rc_em, _, err_em = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "emulator-5554", "--out", str(self.out / "emu_doc")],
            r_emu,
        )
        self.assertEqual(rc_em, 2, err_em)
        self.assertEqual(len(r_emu.calls), 0)

        # 11. Offline serial failure must NOT leak synthetic serial into stderr (CODEX-3400-210)
        rc_off, _, err_off = self.run_cli(
            ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SYNTH_SERIAL_XYZ", "--out", str(self.out / "off_ser")],
            r_emu,
        )
        self.assertEqual(rc_off, 2)
        self.assertNotIn("SYNTH_SERIAL_XYZ", err_off)

    def test_android_bare_ip_port_unconditionally_blocked_and_zero_device_calls(self):
        # Even with ZERO exclusions, BOTH numeric IP:port AND hostname:port are unconditionally BLOCKED (CODEX-3400-211)!
        self.write_exclusions("# Empty\n")
        adb_out = (
            "List of devices attached\n"
            "192.168.1.50:5555 device model:SM_G996\n"
            "phone.local:5555 device model:SM_G996\n"
        )
        r_disc = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, adb_out))
        rc_d, out_d, err_d = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "ip_disc")], r_disc)
        self.assertEqual(rc_d, 0, err_d)
        self.assertEqual(out_d.count("UNSUPPORTED_NETWORK"), 2, out_d)

        for net_tgt in ("192.168.1.50:5555", "phone.local:5555"):
            runner = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, adb_out))
            rc, _, err = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", net_tgt, "--out", str(self.out / f"ip_{net_tgt[:5]}")],
                runner,
            )
            self.assertEqual(rc, 2, (net_tgt, err))
            self.assertEqual(len(runner.calls), 1)  # ONLY adb devices -l, never getprop

    def test_discover_single_platform_does_not_require_other_cli(self):
        self.write_exclusions("# Empty\n")

        def only_adb(cmd, kw):
            if cmd[0] == "xcrun":
                raise FileNotFoundError("xcrun missing")
            return make_completed(cmd, 0, "List of devices attached\nSER1 device model:Pixel\n")

        rc, _, err = self.run_cli(["discover", "--platform", "android", "--out", str(self.out / "aonly")], FakeRunner(only_adb))
        self.assertEqual(rc, 0, err)

    # --- 2. Android Full Pipeline, WorkManager WAL, DEX BuildConfig, Split APK, Font Lease, Boot ID ---

    def _make_android_env(
        self,
        apk_path: Path,
        state_json: Optional[str] = None,
        wal_pending: bool = False,
        wm_states: Optional[list] = None,
        font_scale_box=None,
        boot_id_box=None,
        split_apk: bool = False,
        shared_prefs_xml: Optional[dict] = None,
        debuggable: bool = True,
        has_firebase_res: bool = False,
        manifest_admob_id: str = "ca-app-pub-3940256099942544~3347511713",
        apk_bytes_box=None,
        split_apk_box=None,
        pidof_box=None,
        state_probe_err: bool = False,
    ):
        if font_scale_box is None:
            font_scale_box = ["1.0"]
        if boot_id_box is None:
            boot_id_box = ["boot-id-1"]
        if apk_bytes_box is None:
            apk_bytes_box = [apk_path.read_bytes()]
        if split_apk_box is None:
            split_apk_box = [split_apk]
        if shared_prefs_xml is None:
            shared_prefs_xml = {}
        if pidof_box is None:
            pidof_box = [(1, "", "")]  # confirmed not running

        # Prepare a real SQLite WAL WorkManager DB if needed
        wm_dir = self.root / "wm_fixture"
        wm_dir.mkdir(exist_ok=True)
        wm_db = wm_dir / "androidx.work.workdb"
        if wm_db.exists():
            for p in wm_dir.glob("androidx.work.workdb*"):
                p.unlink()
        conn = sqlite3.connect(str(wm_db))
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("CREATE TABLE WorkSpec (id TEXT PRIMARY KEY, state INTEGER);")
        conn.execute("CREATE TABLE WorkName (name TEXT, work_spec_id TEXT);")
        states_to_insert = list(wm_states) if wm_states is not None else ([0] if wal_pending else [])
        for idx, st_code in enumerate(states_to_insert):
            wid = f"w{idx}"
            conn.execute("INSERT INTO WorkSpec (id, state) VALUES (?, ?);", (wid, st_code))
            conn.execute("INSERT INTO WorkName (name, work_spec_id) VALUES ('push-token', ?);", (wid,))
        conn.commit()
        # Keep conn open so WAL file definitely holds uncheckpointed pages when populated
        wm_conn = conn

        def handler(cmd, kw):
            joined = " ".join(cmd)
            if cmd[:2] == ["adb", "devices"]:
                return make_completed(
                    cmd,
                    0,
                    "List of devices attached\n"
                    "SER123 device usb:1-1 model:SM_G996 device:t2s\n"
                    "adb-ser123-abcd._adb-tls-connect._tcp device model:SM_G996 device:t2s\n",
                )
            if "getprop ro.build.version.release" in joined:
                return make_completed(cmd, 0, "15\n")
            if "dumpsys package net.wizardfactory.todayweather" in joined:
                flags_str = "DEBUGGABLE HAS_CODE" if debuggable else "HAS_CODE"
                return make_completed(
                    cmd,
                    0,
                    "Package [net.wizardfactory.todayweather]\n"
                    "  versionCode=202000 minSdk=24 targetSdk=36\n"
                    "  versionName=2.2.0\n"
                    f"  flags=[ {flags_str} ]\n",
                )
            if "settings get system font_scale" in joined:
                return make_completed(cmd, 0, font_scale_box[0] + "\n")
            if "settings put system font_scale" in joined:
                font_scale_box[0] = cmd[-1]
                return make_completed(cmd, 0, "")
            if "settings delete system font_scale" in joined:
                font_scale_box[0] = "null"
                return make_completed(cmd, 0, "")
            if "wm size" in joined:
                return make_completed(cmd, 0, "Physical size: 1080x2400\n")
            if 'date "+%m-%d %H:%M:%S.000"' in joined:
                return make_completed(cmd, 0, "12-10 15:00:00.000\n")
            if "/proc/sys/kernel/random/boot_id" in joined:
                return make_completed(cmd, 0, boot_id_box[0] + "\n")
            if "pidof net.wizardfactory.todayweather" in joined:
                prc, pout, perr = pidof_box[0]
                return make_completed(cmd, prc, pout, perr)
            if "run-as net.wizardfactory.todayweather" in joined:
                if cmd[-1] == "id":
                    return make_completed(cmd, 0, "uid=10234(u0_a234)\n")
                if "stat" in cmd and "-c" in cmd and "%F" in cmd:
                    tpath = cmd[-1].strip("'")
                    if tpath == "files/app_state.json":
                        if state_probe_err == "silent":
                            return make_completed(cmd, 1, "", "")
                        if state_probe_err == "cmd_missing":
                            return make_completed(cmd, 127, "", "sh: stat: No such file or directory\n")
                        if state_probe_err == "empty_stdout":
                            return make_completed(cmd, 0, "", "")
                        if state_probe_err == "unexpected_type":
                            return make_completed(cmd, 0, "symbolic link\n", "")
                        if state_probe_err:
                            return make_completed(cmd, 1, "", "")
                        if state_json is not None:
                            return make_completed(cmd, 0, "regular file\n")
                        return make_completed(cmd, 1, "", "stat: 'files/app_state.json': No such file or directory\n")
                    if tpath == "shared_prefs":
                        if shared_prefs_xml:
                            return make_completed(cmd, 0, "directory\n")
                        return make_completed(cmd, 1, "", "stat: 'shared_prefs': No such file or directory\n")
                    if tpath.startswith("app_webview"):
                        return make_completed(cmd, 1, "", f"stat: '{tpath}': No such file or directory\n")
                    if tpath == "no_backup/androidx.work.workdb":
                        return make_completed(cmd, 0, "regular file\n")
                    if tpath == "no_backup/androidx.work.workdb-wal":
                        if (wm_dir / "androidx.work.workdb-wal").exists():
                            return make_completed(cmd, 0, "regular file\n")
                        return make_completed(cmd, 1, "", "stat: 'no_backup/androidx.work.workdb-wal': No such file or directory\n")
                    if tpath == "no_backup/androidx.work.workdb-shm":
                        if (wm_dir / "androidx.work.workdb-shm").exists():
                            return make_completed(cmd, 0, "regular file\n")
                        return make_completed(cmd, 1, "", "stat: 'no_backup/androidx.work.workdb-shm': No such file or directory\n")
                    return make_completed(cmd, 1, "", f"stat: '{tpath}': No such file or directory\n")
                if "ls -1" in joined and "shared_prefs" in joined:
                    return make_completed(cmd, 0, "\n".join(sorted(shared_prefs_xml.keys())) + ("\n" if shared_prefs_xml else ""))
                for sf_name, sf_xml in shared_prefs_xml.items():
                    if len(cmd) >= 2 and cmd[-2] == "cat" and cmd[-1] == f"shared_prefs/{sf_name}":
                        return make_completed(cmd, 0, sf_xml)
                if "cat files/app_state.json" in joined:
                    if state_json is None:
                        return make_completed(cmd, 1, "", "No such file")
                    return make_completed(cmd, 0, state_json)
                if "androidx.work.workdb-wal" in joined:
                    wal_p = wm_dir / "androidx.work.workdb-wal"
                    if wal_p.exists():
                        return make_completed(cmd, 0, wal_p.read_bytes(), binary=True)
                    return make_completed(cmd, 1, b"", b"No such file", binary=True)
                if "androidx.work.workdb-shm" in joined:
                    shm_p = wm_dir / "androidx.work.workdb-shm"
                    if shm_p.exists():
                        return make_completed(cmd, 0, shm_p.read_bytes(), binary=True)
                    return make_completed(cmd, 1, b"", b"No such file", binary=True)
                if "androidx.work.workdb" in joined:
                    return make_completed(cmd, 0, wm_db.read_bytes(), binary=True)
                return make_completed(cmd, 1, "", "not found")
            if "pm path net.wizardfactory.todayweather" in joined:
                if split_apk_box[0]:
                    return make_completed(cmd, 0, "package:/data/app/base.apk\npackage:/data/app/split_config.arm64.apk\n")
                return make_completed(cmd, 0, "package:/data/app/base.apk\n")
            if len(cmd) >= 5 and cmd[3] == "pull":
                Path(cmd[5]).write_bytes(apk_bytes_box[0])
                return make_completed(cmd, 0, "1 file pulled")
            if "aapt2" in Path(cmd[0]).name:
                if "badging" in cmd:
                    dbg_line = "application-debuggable\n" if debuggable else ""
                    return make_completed(
                        cmd,
                        0,
                        "package: name='net.wizardfactory.todayweather' versionCode='202000' versionName='2.2.0'\n"
                        + dbg_line,
                    )
                if "xmltree" in cmd:
                    return make_completed(
                        cmd,
                        0,
                        "  E: meta-data (line=42)\n"
                        '    A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.google.android.gms.ads.APPLICATION_ID" (Raw: "com.google.android.gms.ads.APPLICATION_ID")\n'
                        f'    A: http://schemas.android.com/apk/res/android:value(0x01010024)="{manifest_admob_id}" (Raw: "{manifest_admob_id}")\n',
                    )
                if "resources" in cmd:
                    res_lines = "resource 0x7f010001 string/app_name\n"
                    if has_firebase_res:
                        res_lines += "resource 0x7f010002 string/google_app_id\n"
                    return make_completed(cmd, 0, res_lines)
            if "am force-stop" in joined:
                return make_completed(cmd, 0, "")
            if "am start -W" in joined:
                return make_completed(cmd, 0, "Status: ok\nLaunchState: COLD\n")
            if "screencap -p" in joined:
                return make_completed(cmd, 0, make_png_bytes(), binary=True)
            if "logcat -d -b crash" in joined:
                return make_completed(cmd, 0, "clean crash\n")
            if "logcat -d -b events" in joined:
                return make_completed(cmd, 0, "clean events\n")
            if cmd[0] == "git":
                if "rev-parse" in cmd:
                    return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                if "status" in cmd:
                    return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        return FakeRunner(handler), wm_conn

    def test_android_tier_a_core_full_pipeline_and_dex_buildconfig_checks(self):
        self.write_exclusions("# Empty\n")
        props = self.root / "private.properties"
        props.write_text(
            "TW_SERVER_URL=https://api.example.invalid/\n"
            "TW_WEATHER_PHOTOS_URL=https://photos.example.invalid/feed\n"
            "TW_MAIL_TO=feedback@example.invalid\n"
            "TW_PLACES_API_KEY_ANDROID=PLACES_SECRET_KEY_123\n",
            encoding="utf-8",
        )
        # Gradle strips trailing '/' from SERVER_URL!
        dex_good = build_synthetic_dex(
            {
                "SERVER_URL": "https://api.example.invalid",
                "WEATHER_PHOTOS_URL": "https://photos.example.invalid/feed",
                "MAIL_TO": "feedback@example.invalid",
                "PLACES_API_KEY": "PLACES_SECRET_KEY_123",
                "BANNER_AD_UNIT": "ca-app-pub-3940256099942544/9214589741",
                "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                "RELEASE_ADS": False,
            }
        )
        apk = build_synthetic_apk(self.root / "app-debug.apk", dex_good)
        runner, wm_conn = self._make_android_env(apk)
        try:
            out = self.out / "run1"
            rc, o, e = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--expect-version", "2.2.0", "--expect-build", "202000", "--expect-debuggable", "true", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, (o, e))
            self.assertTrue((out / "android/baseline.json").is_file())
            ps = json.loads((out / "android/push-state.json").read_text())
            self.assertTrue(ps["clean_for_non_push"])
            self.assertTrue(ps["no_alarm_records"])

            # Pre-existing doctor file blocks without touching device
            calls_before = len(runner.calls)
            rc2, _, e2 = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc2, 2, e2)
            # Only adb devices -l (host-only resolution) before lock+existence check
            self.assertLessEqual(len(runner.calls) - calls_before, 1)

            rc, o, e = self.run_cli(
                ["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk), "--private-props", str(props), "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, (o, e))
            bi_txt = (out / "android/build-inputs.txt").read_text()
            self.assertNotIn("PLACES_SECRET_KEY_123", bi_txt)
            self.assertNotIn("feedback@example.invalid", bi_txt)
            self.assertNotIn("https://api.example.invalid", bi_txt)

            rc, o, e = self.run_cli(
                ["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, (o, e))
            self.assertIn("VISUAL_INSPECTION_REQUIRED", o)

            # Font scale set -> cross-out doctor/font-scale blocked (even via mDNS!) -> pre-reboot fails while lease active -> restore -> smk-09 verify-only!
            rc, _, e = self.run_cli(
                ["font-scale", "--serial", "SER123", "--phase", "smk-04", "--set", "1.3", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, e)

            # Second --out using DIFFERENT-CASE mDNS transport for SAME device is BLOCKED by per-device lease (CODEX-3400-214)!
            rc_b, _, e_b = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "adb-ser123-abcd._adb-tls-connect._tcp", "--out", str(self.out / "run2")],
                runner,
            )
            self.assertEqual(rc_b, 2, e_b)

            # pre-reboot fails 1 FAIL while own font_scale lease is still active
            rc_pr, _, e_pr = self.run_cli(
                ["check-crashes", "--platform", "android", "--serial", "SER123", "--phase", "pre-reboot", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc_pr, 1, e_pr)

            # Same-run restore via DIFFERENT-CASE mDNS transport succeeds & releases the shared canonical lease (CODEX-3400-214)!
            rc, _, e = self.run_cli(
                ["font-scale", "--serial", "adb-ser123-abcd._adb-tls-connect._tcp", "--phase", "smk-04", "--restore", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, e)

            # Restore in smk-09 after lease released runs verify-only (zero settings put/delete!)
            calls_before = len(runner.calls)
            rc, _, e = self.run_cli(
                ["font-scale", "--serial", "SER123", "--phase", "smk-09", "--restore", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, e)
            new_calls = [" ".join(c) for c in runner.calls[calls_before:]]
            self.assertFalse(any("settings put" in c or "settings delete" in c for c in new_calls), new_calls)
            r9 = json.loads((out / "android/font-scale-restore-smk-09-1.json").read_text())
            self.assertEqual(r9["mode"], "verify-only")
        finally:
            wm_conn.close()

    def test_android_dex_rejects_prod_buildconfig_even_with_test_strings_and_rejects_empty_env_and_split_apk(self):
        self.write_exclusions("# Empty\n")
        props = self.root / "private.properties"
        props.write_text(
            "TW_SERVER_URL=https://api.example.invalid\n"
            "TW_WEATHER_PHOTOS_URL=https://photos.example.invalid/feed\n"
            "TW_MAIL_TO=feedback@example.invalid\n"
            "TW_PLACES_API_KEY_ANDROID=KEY123\n",
            encoding="utf-8",
        )
        # Mixed DEX: BuildConfig points to PROD unit while test strings also appear in DEX!
        dex_bad_ads = build_synthetic_dex(
            {
                "SERVER_URL": "https://api.example.invalid",
                "WEATHER_PHOTOS_URL": "https://photos.example.invalid/feed",
                "MAIL_TO": "feedback@example.invalid",
                "PLACES_API_KEY": "KEY123",
                "BANNER_AD_UNIT": "ca-app-pub-1234567890123456/1111111111",
                "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                "RELEASE_ADS": False,
            },
            extra_strings=["ca-app-pub-3940256099942544/9214589741", "\x00mutf8\x00test"],
        )
        apk = build_synthetic_apk(self.root / "bad-ads.apk", dex_bad_ads)
        runner, wm_conn = self._make_android_env(apk)
        try:
            out = self.out / "badads"
            self.assertEqual(
                self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out)], runner)[0],
                0,
            )
            rc, _, err = self.run_cli(
                ["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk), "--private-props", str(props), "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 1, err)
        finally:
            wm_conn.close()

        # Empty env var overrides private.properties -> 1 FAIL
        dex_good = build_synthetic_dex(
            {
                "SERVER_URL": "https://api.example.invalid",
                "WEATHER_PHOTOS_URL": "https://photos.example.invalid/feed",
                "MAIL_TO": "feedback@example.invalid",
                "PLACES_API_KEY": "KEY123",
                "BANNER_AD_UNIT": "ca-app-pub-3940256099942544/9214589741",
                "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                "RELEASE_ADS": False,
            }
        )
        apk2 = build_synthetic_apk(self.root / "good.apk", dex_good)
        runner2, wm_conn2 = self._make_android_env(apk2)
        try:
            out2 = self.out / "emptyenv"
            self.assertEqual(
                self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out2)], runner2)[0],
                0,
            )
            rc, _, err = self.run_cli(
                ["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk2), "--private-props", str(props), "--out", str(out2)],
                runner2,
                env={"TW_PLACES_API_KEY_ANDROID": ""},
            )
            self.assertEqual(rc, 1, err)
        finally:
            wm_conn2.close()

        # Split APK installation -> 2 BLOCKED
        runner3, wm_conn3 = self._make_android_env(apk2, split_apk=True)
        try:
            out3 = self.out / "split"
            self.assertEqual(
                self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out3)], runner3)[0],
                0,
            )
            rc, _, err = self.run_cli(
                ["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk2), "--private-props", str(props), "--out", str(out3)],
                runner3,
            )
            self.assertEqual(rc, 2, err)
        finally:
            wm_conn3.close()

    def test_android_workmanager_wal_pending_blocks_tier_a_core(self):
        self.write_exclusions("# Empty\n")
        dex_good = build_synthetic_dex({"RELEASE_ADS": False})
        apk = build_synthetic_apk(self.root / "wal.apk", dex_good)
        runner, wm_conn = self._make_android_env(apk, wal_pending=True)
        try:
            out = self.out / "walrun"
            rc, _, err = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, err)
            ps = json.loads((out / "android/push-state.json").read_text())
            self.assertFalse(ps["clean_for_non_push"])
            self.assertTrue(ps["has_pending_token_work"])
        finally:
            wm_conn.close()

    def test_android_sandwiched_boot_id_and_font_scale_retry_recovery(self):
        self.write_exclusions("# Empty\n")
        dex_good = build_synthetic_dex({"RELEASE_ADS": False})
        apk = build_synthetic_apk(self.root / "boot.apk", dex_good)
        font_box = ["null"]
        boot_box = ["boot-A"]
        runner, wm_conn = self._make_android_env(apk, font_scale_box=font_box, boot_id_box=boot_box)
        try:
            out = self.out / "bootrun"
            self.assertEqual(
                self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out)], runner)[0],
                0,
            )
            self.assertEqual(
                self.run_cli(["font-scale", "--serial", "SER123", "--phase", "smk-04", "--set", "1.3", "--out", str(out)], runner)[0],
                0,
            )
            # Simulate failed restore (font_scale stuck at 1.3 once) then recovery on retry
            orig_handler = runner.handler
            fail_once = [True]

            def flaky(cmd, kw):
                if "settings delete system font_scale" in " ".join(cmd) and fail_once[0]:
                    fail_once[0] = False
                    return make_completed(cmd, 0, "")  # does NOT change font_box[0]
                return orig_handler(cmd, kw)

            runner.handler = flaky
            rc1, _, _ = self.run_cli(
                ["font-scale", "--serial", "SER123", "--phase", "smk-04", "--restore", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc1, 1)  # mismatch FAIL, lease kept!
            self.assertTrue((out / "android/font-scale-restore-smk-04-1.json").is_file())
            rc2, _, e2 = self.run_cli(
                ["font-scale", "--serial", "SER123", "--phase", "smk-04", "--restore", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc2, 0, e2)  # sequential retry attempt=2 succeeds & releases lease!
            self.assertTrue((out / "android/font-scale-restore-smk-04-2.json").is_file())

            # pre-reboot succeeds on boot-A
            rc_pre, _, e_pre = self.run_cli(
                ["check-crashes", "--platform", "android", "--serial", "SER123", "--phase", "pre-reboot", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc_pre, 0, e_pre)
            # post-reboot on SAME boot-A -> 2 BLOCKED (pre-reboot file preserved!)
            rc_same, _, _ = self.run_cli(
                ["check-crashes", "--platform", "android", "--serial", "SER123", "--phase", "post-reboot", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc_same, 2)
            # Change boot_id to boot-B -> post-reboot PASS
            boot_box[0] = "boot-B"
            rc_post, _, e_post = self.run_cli(
                ["check-crashes", "--platform", "android", "--serial", "SER123", "--phase", "post-reboot", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc_post, 0, e_post)
        finally:
            wm_conn.close()

    # --- 3. iOS Receipts, Tree SHA-256, installed_url Drift, Phase-to-Phase Crashes, Per-Device Lock ---

    def test_ios_install_receipt_tree_sha_and_tier_b_installed_url_drift(self):
        self.write_exclusions("# Empty\n")
        archive = self.root / "TodayWeather.xcarchive"
        app = build_synthetic_ios_app(
            archive / "Products/Applications/TodayWeather.app",
            info={
                "CFBundleIdentifier": "net.wizardfactory.todayweather",
                "CFBundleShortVersionString": "2.2.0",
                "CFBundleVersion": "10",
                "TWServerURL": "https://api.example.invalid",
                "TWWeatherPhotosURL": "https://photos.example.invalid",
                "TWMailTo": "mail@example.invalid",
                "TWPlacesAPIKey": "IOS_PLACES_KEY",
                "GADApplicationIdentifier": "ca-app-pub-1234567890123456~1234567890",
                "TWAdMobBannerUnit": "ca-app-pub-1234567890123456/1111111111",
                "TWAdMobAppOpenUnit": "ca-app-pub-1234567890123456/2222222222",
            },
            google_plist={"BUNDLE_ID": "net.wizardfactory.todayweather", "GOOGLE_APP_ID": "1:1:ios:abc"},
        )
        dev_ok = {
            "identifier": "COREDEV-OK",
            "hardwareProperties": {"udid": "00008020-BBBB000033334444", "ecid": 123, "serialNumber": "SN1"},
            "deviceProperties": {"name": "Test iPhone"},
            "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
        }
        url_box = ["file:///private/var/containers/Bundle/Application/UUID-1/TodayWeather.app/"]

        def handler(cmd, kw):
            joined = " ".join(cmd)
            if cmd[:3] == ["xcrun", "devicectl", "list"]:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(self.ios_devices_payload([dev_ok]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            if "info lockState" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_lock_payload(False), encoding="utf-8")
                return make_completed(cmd, 0, "passcodeRequired: false\n")
            if "info apps" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(
                        json.dumps(
                            {
                                "result": {
                                    "apps": [
                                        {
                                            "bundleIdentifier": "net.wizardfactory.todayweather",
                                            "version": "2.2.0",
                                            "bundleVersion": "10",
                                            "url": url_box[0],
                                        }
                                    ]
                                }
                            }
                        ),
                        encoding="utf-8",
                    )
                return make_completed(cmd, 0, f"TodayWeather 2.2.0 (10) {url_box[0]}\n")
            if "systemCrashLogs" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_crash_files_payload(["TodayWeather-2026-11-01.ips"]), encoding="utf-8")
                return make_completed(cmd, 0, "TodayWeather-2026-11-01.ips  Writable 10 KB\n")
            if "copy from" in joined:
                return make_completed(cmd, 1, "", "container unavailable")
            if cmd[0] == sys.executable and "check_release.py" in joined:
                return make_completed(cmd, 0, "Release ad configuration OK\n")
            if cmd[0] == "git":
                if "rev-parse" in cmd:
                    return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        runner = FakeRunner(handler)
        out = self.out / "iostb"
        (out / "ios").mkdir(parents=True)
        (out / "ios/baseline-before-upgrade.txt").write_text("store 1.1.1 baseline\n", encoding="utf-8")
        commit_sha = "a" * 40
        rc, _, err = self.run_cli(
            [
                "ios-tier-b-receipt",
                "--udid",
                "00008020-BBBB000033334444",
                "--archive",
                str(archive),
                "--candidate-commit",
                commit_sha,
                "--testflight-upload-attested",
                "--testflight-install-attested",
                "--out",
                str(out),
            ],
            runner,
        )
        self.assertEqual(rc, 0, err)
        rc, _, err = self.run_cli(
            ["doctor", "--platform", "ios", "--tier", "tier-b", "--udid", "00008020-BBBB000033334444", "--out", str(out)],
            runner,
        )
        self.assertEqual(rc, 0, err)

        # Positive Tier B build-inputs PASS: actually resolves REPO_ROOT/ios/tools/ads/check_release.py!
        rc_ok, _, err_ok = self.run_cli(
            [
                "build-inputs",
                "--platform",
                "ios",
                "--udid",
                "00008020-BBBB000033334444",
                "--app",
                str(app),
                "--install-receipt",
                str(out / "ios/install-receipt.json"),
                "--out",
                str(out),
            ],
            runner,
        )
        self.assertEqual(rc_ok, 0, err_ok)
        chk_calls = [c for c in runner.calls if len(c) >= 2 and c[0] == sys.executable and "check_release.py" in c[1]]
        self.assertEqual(len(chk_calls), 1, runner.calls)
        self.assertEqual(Path(chk_calls[0][1]).resolve(), (REPO_ROOT / "ios/tools/ads/check_release.py").resolve())

        # Drift installed_url after doctor -> build-inputs rejects with 2 BLOCKED (installed app changed since doctor)!
        out_drift = self.out / "iostb_drift"
        (out_drift / "ios").mkdir(parents=True)
        (out_drift / "ios/baseline-before-upgrade.txt").write_text("store 1.1.1 baseline\n", encoding="utf-8")
        self.assertEqual(
            self.run_cli(
                [
                    "ios-tier-b-receipt",
                    "--udid",
                    "00008020-BBBB000033334444",
                    "--archive",
                    str(archive),
                    "--candidate-commit",
                    commit_sha,
                    "--testflight-upload-attested",
                    "--testflight-install-attested",
                    "--out",
                    str(out_drift),
                ],
                runner,
            )[0],
            0,
        )
        self.assertEqual(
            self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-b", "--udid", "00008020-BBBB000033334444", "--out", str(out_drift)], runner)[0],
            0,
        )
        url_box[0] = "file:///private/var/containers/Bundle/Application/UUID-2/TodayWeather.app/"
        rc_drift, _, err_drift = self.run_cli(
            [
                "build-inputs",
                "--platform",
                "ios",
                "--udid",
                "00008020-BBBB000033334444",
                "--app",
                str(app),
                "--install-receipt",
                str(out_drift / "ios/install-receipt.json"),
                "--out",
                str(out_drift),
            ],
            runner,
        )
        self.assertEqual(rc_drift, 2, err_drift)
        self.assertIn("changed since doctor", err_drift)

        # Doctor captures UUID-2 while receipt holds UUID-1 -> build-inputs rejects receipt installed_url mismatch (1 FAIL)!
        out_stale = self.out / "iostb_stale"
        (out_stale / "ios").mkdir(parents=True)
        (out_stale / "ios/baseline-before-upgrade.txt").write_text("store 1.1.1 baseline\n", encoding="utf-8")
        self.assertEqual(
            self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-b", "--udid", "00008020-BBBB000033334444", "--out", str(out_stale)], runner)[0],
            0,
        )
        rc_stale, _, err_stale = self.run_cli(
            [
                "build-inputs",
                "--platform",
                "ios",
                "--udid",
                "00008020-BBBB000033334444",
                "--app",
                str(app),
                "--install-receipt",
                str(out / "ios/install-receipt.json"),
                "--out",
                str(out_stale),
            ],
            runner,
        )
        self.assertEqual(rc_stale, 1, err_stale)
        self.assertIn("installed_url", err_stale)

        # Missing url in devicectl info apps JSON -> 2 BLOCKED (CODEX-3400-108)
        url_box[0] = ""
        rc_nourl, _, err_nourl = self.run_cli(
            ["doctor", "--platform", "ios", "--tier", "tier-b", "--udid", "00008020-BBBB000033334444", "--out", str(self.out / "iostb_nourl")],
            runner,
        )
        self.assertEqual(rc_nourl, 2, err_nourl)

    def test_ios_concurrent_install_blocked_by_per_device_lock(self):
        self.write_exclusions("# Empty\n")
        udid = "00008020-BBBB000033334444"
        lock_dir = self.home / ".cache/todayweather-mobile-smoke/device-locks"
        lock_dir.mkdir(parents=True)
        lock_file = lock_dir / f"{hashlib.sha256(udid.encode('utf-8')).hexdigest()}.lock"
        lock_file.write_text('{"pid": 99999}\n', encoding="utf-8")

        app = build_synthetic_ios_app(
            self.root / "TW.app",
            info={"CFBundleIdentifier": "net.wizardfactory.todayweather", "CFBundleShortVersionString": "2.2.0", "CFBundleVersion": "1"},
        )
        dev_ok = {
            "identifier": "COREDEV-OK",
            "hardwareProperties": {"udid": udid, "ecid": 123, "serialNumber": "SN1"},
            "deviceProperties": {"name": "Test iPhone"},
            "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
        }

        def handler(cmd, kw):
            if cmd[:3] == ["xcrun", "devicectl", "list"]:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(self.ios_devices_payload([dev_ok]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        runner = FakeRunner(handler)
        rc, _, err = self.run_cli(["install-ios", "--udid", udid, "--app", str(app), "--out", str(self.out / "inst2")], runner)
        self.assertEqual(rc, 2, err)
        # Zero install calls executed while device lock held!
        self.assertFalse(any("install" in " ".join(c) for c in runner.calls), runner.calls)

    # --- 4. Hygiene: lstat, EACCES, CANDIDATE, spaces/globs, WIP snapshot ---

    def test_hygiene_eacces_dangling_symlink_spaces_globs_and_wip_snapshot(self):
        self.write_exclusions("# Empty\n")
        wt = self.root / "wt with spaces [a*]"
        (wt / "android/app").mkdir(parents=True)
        (wt / "ios/TodayWeather").mkdir(parents=True)
        exp1 = self.root / "export [1] *"
        (exp1 / "android/app").mkdir(parents=True)
        (exp1 / "CANDIDATE").write_text("b" * 40 + "\n", encoding="utf-8")
        exp2 = self.root / "export [2] *"
        (exp2 / "android/app").mkdir(parents=True)
        (exp2 / "CANDIDATE").write_text("b" * 40 + "\n", encoding="utf-8")

        def git_handler(cmd, kw):
            if "rev-parse" in cmd:
                return make_completed(cmd, 0, str(wt) + "\n")
            if "status" in cmd:
                return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        runner = FakeRunner(git_handler)

        # 1. Dangling symlink at android/private.properties -> 1 FAIL
        (wt / "android/private.properties").symlink_to(self.root / "nonexistent-secret")
        rc, out, err = self.run_cli(["hygiene", "--worktree", str(wt)], runner)
        self.assertEqual(rc, 1, (out, err))
        self.assertNotIn("WORKSPACE_HYGIENE_OK", out)
        (wt / "android/private.properties").unlink()

        # 2. Unreadable export (chmod 000 on exp2) -> 2 BLOCKED (NOT false PASS!)
        os.chmod(exp2, 0o000)
        try:
            rc, out, err = self.run_cli(
                ["hygiene", "--worktree", str(wt), "--export", str(exp1), "--export", str(exp2)],
                runner,
            )
            self.assertEqual(rc, 2, (out, err))
            self.assertNotIn("WORKSPACE_HYGIENE_OK", out)
        finally:
            os.chmod(exp2, 0o700)

        # 3. Clean export1 + export2 with spaces & globs -> 0 PASS
        rc, out, err = self.run_cli(
            ["hygiene", "--worktree", str(wt), "--export", str(exp1), "--export", str(exp2)],
            runner,
        )
        self.assertEqual(rc, 0, (out, err))
        self.assertIn("WORKSPACE_HYGIENE_OK (1 worktree(s), 2 export(s), 0 private-dir(s))", out)

        # 4. Missing CANDIDATE in export -> 2 BLOCKED
        (exp2 / "CANDIDATE").unlink()
        rc, out, err = self.run_cli(["hygiene", "--worktree", str(wt), "--export", str(exp2)], runner)
        self.assertEqual(rc, 2, (out, err))

    def test_android_tier_b_r8_dex_string_ids_and_release_chain_log(self):
        self.write_exclusions("# Empty\n")
        props = self.root / "release-private.properties"
        props.write_text(
            "TW_SERVER_URL=https://api.example.invalid/\n"
            "TW_WEATHER_PHOTOS_URL=https://photos.example.invalid/feed\n"
            "TW_MAIL_TO=feedback@example.invalid\n"
            "TW_PLACES_API_KEY_ANDROID=REL_KEY_999\n",
            encoding="utf-8",
        )
        # R8-shrunk DEX: BuildConfig class removed, only string_ids remain
        dex_rel = build_synthetic_dex(
            {},
            extra_strings=[
                "https://api.example.invalid",
                "https://photos.example.invalid/feed",
                "feedback@example.invalid",
                "REL_KEY_999",
            ],
            include_build_config=False,
        )
        apk = build_synthetic_apk(self.root / "app-release.apk", dex_rel)
        apk_sha = hashlib.sha256(apk.read_bytes()).hexdigest()
        runner, wm_conn = self._make_android_env(
            apk,
            debuggable=False,
            has_firebase_res=True,
            manifest_admob_id="ca-app-pub-1234567890123456~1234567890",
        )
        try:
            # Documented path: $OUT/release-chain.log (outside $OUT/android/) passes doctor -> build-inputs!
            out = self.out / "relb"
            (out / "android").mkdir(parents=True)
            (out / "android/baseline-before-upgrade.txt").write_text("store 1.1.1 baseline\n", encoding="utf-8")
            chain_log = out / "release-chain.log"
            chain_log.write_text(
                "release ad inputs: app ID, banner and App Open units set\n"
                f"- APK SHA-256: {apk_sha}\n"
                "ALL CHECKS PASSED\n",
                encoding="utf-8",
            )
            rc, _, err = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-b", "--serial", "SER123", "--expect-debuggable", "false", "--out", str(out)],
                runner,
            )
            self.assertEqual(rc, 0, err)
            ps = json.loads((out / "android/push-state.json").read_text())
            self.assertEqual(ps["status"], "NOT_RUN")

            # Unexpected stray file inside $OUT/android/ blocks doctor cleanly
            out_badpre = self.out / "relb_badpre"
            (out_badpre / "android").mkdir(parents=True)
            (out_badpre / "android/baseline-before-upgrade.txt").write_text("store baseline\n", encoding="utf-8")
            (out_badpre / "android/release-chain.log").write_text("stray\n", encoding="utf-8")
            rc_bp, _, _ = self.run_cli(
                ["doctor", "--platform", "android", "--tier", "tier-b", "--serial", "SER123", "--out", str(out_badpre)],
                runner,
            )
            self.assertEqual(rc_bp, 2)

            # Tier B uses file-only precedence (empty env var must NOT fail Tier B!)
            rc, o, err = self.run_cli(
                [
                    "build-inputs",
                    "--platform",
                    "android",
                    "--serial",
                    "SER123",
                    "--apk",
                    str(apk),
                    "--private-props",
                    str(props),
                    "--release-chain-log",
                    str(chain_log),
                    "--out",
                    str(out),
                ],
                runner,
                env={"TW_PLACES_API_KEY_ANDROID": ""},
            )
            self.assertEqual(rc, 0, (o, err))

            # Sample test ad unit leaked in Tier B R8 DEX -> 1 FAIL
            dex_leak = build_synthetic_dex(
                {},
                extra_strings=[
                    "https://api.example.invalid",
                    "https://photos.example.invalid/feed",
                    "feedback@example.invalid",
                    "REL_KEY_999",
                    "ca-app-pub-3940256099942544/9214589741",
                ],
                include_build_config=False,
            )
            apk_leak = build_synthetic_apk(self.root / "app-release-leak.apk", dex_leak)
            r_leak, wm2 = self._make_android_env(
                apk_leak,
                debuggable=False,
                has_firebase_res=True,
                manifest_admob_id="ca-app-pub-1234567890123456~1234567890",
            )
            try:
                out2 = self.out / "relb_leak"
                (out2 / "android").mkdir(parents=True)
                (out2 / "android/baseline-before-upgrade.txt").write_text("store baseline\n", encoding="utf-8")
                self.assertEqual(
                    self.run_cli(["doctor", "--platform", "android", "--tier", "tier-b", "--serial", "SER123", "--out", str(out2)], r_leak)[0],
                    0,
                )
                rc_l, _, _ = self.run_cli(
                    [
                        "build-inputs",
                        "--platform",
                        "android",
                        "--serial",
                        "SER123",
                        "--apk",
                        str(apk_leak),
                        "--private-props",
                        str(props),
                        "--release-chain-log",
                        str(chain_log),
                        "--out",
                        str(out2),
                    ],
                    r_leak,
                )
                self.assertEqual(rc_l, 1)
            finally:
                wm2.close()
        finally:
            wm_conn.close()

    def test_android_launch_drift_split_apk_tier_a_ads_fcm_token_and_handback(self):
        self.write_exclusions("# Empty\n")
        props = self.root / "p.properties"
        props.write_text(
            "TW_SERVER_URL=https://api.example.invalid\n"
            "TW_WEATHER_PHOTOS_URL=https://photos.example.invalid\n"
            "TW_MAIL_TO=mail@example.invalid\n"
            "TW_PLACES_API_KEY_ANDROID=K1\n",
            encoding="utf-8",
        )
        dex = build_synthetic_dex(
            {
                "SERVER_URL": "https://api.example.invalid",
                "WEATHER_PHOTOS_URL": "https://photos.example.invalid",
                "MAIL_TO": "mail@example.invalid",
                "PLACES_API_KEY": "K1",
                "BANNER_AD_UNIT": "ca-app-pub-3940256099942544/9214589741",
                "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                "RELEASE_ADS": False,
            }
        )
        apk = build_synthetic_apk(self.root / "ads-debug.apk", dex)
        # Stored fcmToken + zero alarm records + native _twHandBack marker (must NOT falsely trigger handback!)
        state_with_token = json.dumps(make_valid_app_state(fcm_token="tok-abc", handback_gen=2))
        native_xml = (
            "<map>"
            '<string name="_twHandBack">{"schema":1,"generation":3,"writer":"native","complete":true}</string>'
            "</map>"
        )
        apk_box = [apk.read_bytes()]
        split_box = [False]
        runner, wm_conn = self._make_android_env(
            apk,
            state_json=state_with_token,
            has_firebase_res=True,
            shared_prefs_xml={"group.net.wizardfactory.todayweather.xml": native_xml},
            apk_bytes_box=apk_box,
            split_apk_box=split_box,
        )
        try:
            out = self.out / "ads1"
            self.assertEqual(
                self.run_cli(
                    ["doctor", "--platform", "android", "--tier", "tier-a-ads", "--push-scope", "ad-only", "--serial", "SER123", "--out", str(out)],
                    runner,
                )[0],
                0,
            )
            ps = json.loads((out / "android/push-state.json").read_text())
            self.assertFalse(ps["clean_for_non_push"])
            self.assertTrue(ps["no_alarm_records"])
            self.assertFalse(ps["has_newer_handback"])

            # Missing --accept-bounded-test-push / --push-isolated -> 2 BLOCKED
            rc_no_flag, _, _ = self.run_cli(
                ["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk), "--private-props", str(props), "--out", str(out)],
                runner,
            )
            self.assertEqual(rc_no_flag, 2)

            rc_bi, _, err_bi = self.run_cli(
                [
                    "build-inputs",
                    "--platform",
                    "android",
                    "--serial",
                    "SER123",
                    "--apk",
                    str(apk),
                    "--private-props",
                    str(props),
                    "--accept-bounded-test-push",
                    "--out",
                    str(out),
                ],
                runner,
            )
            self.assertEqual(rc_bi, 0, err_bi)

            # Live APK drift before launch -> 2 BLOCKED
            orig_bytes = apk_box[0]
            apk_box[0] = b"DIFFERENT_APK_BYTES"
            rc_drift, _, _ = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out)], runner)
            self.assertEqual(rc_drift, 2)
            apk_box[0] = orig_bytes

            # Split APK in launch -> 2 BLOCKED
            split_box[0] = True
            rc_sp, _, _ = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out)], runner)
            self.assertEqual(rc_sp, 2)
            split_box[0] = False

            # Real launch succeeds!
            rc_l, _, err_l = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out)], runner)
            self.assertEqual(rc_l, 0, err_l)

            # Pre-existing launch.json -> 2 BLOCKED with ZERO am force-stop calls!
            calls_before = len(runner.calls)
            rc_dup, _, _ = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out)], runner)
            self.assertEqual(rc_dup, 2)
            self.assertFalse(any("force-stop" in " ".join(c) for c in runner.calls[calls_before:]))
        finally:
            wm_conn.close()

        # Newer Cordova hand-back claim (writer="cordova", gen 3 > adopted 2) flips both flags False!
        cordova_xml = (
            "<map>"
            '<string name="_twHandBack">{"schema":1,"generation":3,"writer":"cordova","complete":true}</string>'
            "</map>"
        )
        r_hb, wm_hb = self._make_android_env(
            apk,
            state_json=state_with_token,
            has_firebase_res=True,
            shared_prefs_xml={"group.net.wizardfactory.todayweather.xml": cordova_xml},
        )
        try:
            out_hb = self.out / "hb1"
            self.assertEqual(
                self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-ads", "--push-scope", "ad-only", "--serial", "SER123", "--out", str(out_hb)], r_hb)[0],
                0,
            )
            ps_hb = json.loads((out_hb / "android/push-state.json").read_text())
            self.assertTrue(ps_hb["has_newer_handback"])
            self.assertFalse(ps_hb["no_alarm_records"])
            self.assertFalse(ps_hb["clean_for_non_push"])
        finally:
            wm_hb.close()

    def test_android_font_scale_invalid_set_and_cross_out_lease_protection(self):
        self.write_exclusions("# Empty\n")
        apk = build_synthetic_apk(self.root / "fs.apk", build_synthetic_dex({"RELEASE_ADS": False}))
        runner, wm_conn = self._make_android_env(apk)
        try:
            out1 = self.out / "fs1"
            out2 = self.out / "fs2"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out1)], runner)[0], 0)
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out2)], runner)[0], 0)

            # Invalid --set values (0, 6.0, non-numeric) -> 2 BLOCKED and NO lease created!
            for bad in ("0", "0.0", "6.0", "-1.0", "abc"):
                rc, _, _ = self.run_cli(["font-scale", "--serial", "SER123", "--phase", "smk-04", "--set", bad, "--out", str(out1)], runner)
                self.assertEqual(rc, 2, bad)
            lease_dir = self.home / ".cache/todayweather-mobile-smoke/device-leases"
            self.assertEqual(list(lease_dir.glob("*.json")), [])

            # out1 acquires lease
            self.assertEqual(self.run_cli(["font-scale", "--serial", "SER123", "--phase", "smk-04", "--set", "1.3", "--out", str(out1)], runner)[0], 0)

            # out2 tries both --set and --restore while out1 holds lease -> 2 BLOCKED with ZERO settings put/delete!
            calls_before = len(runner.calls)
            rc_s2, _, _ = self.run_cli(["font-scale", "--serial", "SER123", "--phase", "smk-04", "--set", "1.1", "--out", str(out2)], runner)
            rc_r2, _, _ = self.run_cli(["font-scale", "--serial", "SER123", "--phase", "smk-04", "--restore", "--out", str(out2)], runner)
            self.assertEqual(rc_s2, 2)
            self.assertEqual(rc_r2, 2)
            muts = [" ".join(c) for c in runner.calls[calls_before:]]
            self.assertFalse(any("settings put" in m or "settings delete" in m for m in muts), muts)
        finally:
            wm_conn.close()

    def test_ios_tier_a_install_receipt_content_swap_placeholder_ads_and_malformed_plist(self):
        self.write_exclusions("# Empty\n")
        udid = "00008020-BBBB000033334444"
        dev_ok = {
            "identifier": "COREDEV-OK",
            "hardwareProperties": {"udid": udid, "ecid": 123, "serialNumber": "SN1"},
            "deviceProperties": {"name": "Test iPhone"},
            "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
        }
        app_url = "file:///private/var/containers/Bundle/Application/UUID-A/TodayWeather.app/"

        def make_ios_handler(app_container_setup=None):
            def handler(cmd, kw):
                joined = " ".join(cmd)
                if cmd[:3] == ["xcrun", "devicectl", "list"]:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_devices_payload([dev_ok]), encoding="utf-8")
                    return make_completed(cmd, 0, "")
                if "device install app" in joined:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(json.dumps({"info": {"outcome": "success"}}), encoding="utf-8")
                    return make_completed(cmd, 0, "installed\n")
                if "info lockState" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(self.ios_lock_payload(False), encoding="utf-8")
                    return make_completed(cmd, 0, "passcodeRequired: false\n")
                if "info apps" in joined:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(
                        json.dumps({"result": {"apps": [{"bundleIdentifier": "net.wizardfactory.todayweather", "version": "2.2.0", "bundleVersion": "1", "url": app_url}]}}),
                        encoding="utf-8",
                    )
                    return make_completed(cmd, 0, f"TodayWeather 2.2.0 (1) {app_url}\n")
                if "info processes" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(
                            self.ios_processes_payload([{"executable": "file:///System/Library/CoreServices/SpringBoard", "processIdentifier": 101}]),
                            encoding="utf-8",
                        )
                    return make_completed(cmd, 0, "101 /System/Library/CoreServices/SpringBoard\n")
                if "systemCrashLogs" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(self.ios_crash_files_payload([]), encoding="utf-8")
                    return make_completed(cmd, 0, "")
                if "copy from" in joined:
                    dest = Path(cmd[cmd.index("--destination") + 1])
                    dom = cmd[cmd.index("--domain-type") + 1]
                    if app_container_setup:
                        return app_container_setup(dom, dest, cmd)
                    return make_completed(cmd, 0, "")
                if cmd[0] == "git":
                    if "rev-parse" in cmd:
                        return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                    return make_completed(cmd, 0, "")
                return make_completed(cmd, 0, "")
            return FakeRunner(handler)

        base_info = {
            "CFBundleIdentifier": "net.wizardfactory.todayweather",
            "CFBundleShortVersionString": "2.2.0",
            "CFBundleVersion": "1",
            "TWServerURL": "https://api.example.invalid",
            "TWWeatherPhotosURL": "https://photos.example.invalid",
            "TWMailTo": "mail@example.invalid",
            "TWPlacesAPIKey": "SECRET_IOS_KEY_777",
            "GADApplicationIdentifier": "ca-app-pub-3940256099942544~1458002511",
            "TWAdMobBannerUnit": "ca-app-pub-3940256099942544/2934735716",
            "TWAdMobAppOpenUnit": "ca-app-pub-3940256099942544/5575463023",
        }
        app = build_synthetic_ios_app(self.root / "Debug-iphoneos/TodayWeather.app", info=base_info)
        runner = make_ios_handler()
        out = self.out / "iosa1"
        self.assertEqual(self.run_cli(["install-ios", "--udid", udid, "--app", str(app), "--out", str(out)], runner)[0], 0)
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out)], runner)[0], 0)

        # Missing --install-receipt -> 2 BLOCKED
        rc_miss, _, _ = self.run_cli(["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app), "--out", str(out)], runner)
        self.assertEqual(rc_miss, 2)

        # Valid Tier A-Core build-inputs PASS (no secrets leaked in build-inputs.txt)
        rc_ok, _, err_ok = self.run_cli(
            ["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app), "--install-receipt", str(out / "ios/install-receipt.json"), "--out", str(out)],
            runner,
        )
        self.assertEqual(rc_ok, 0, err_ok)
        self.assertNotIn("SECRET_IOS_KEY_777", (out / "ios/build-inputs.txt").read_text())

        # Post-install content-swap preserving identical mtime -> rejected by app_tree_sha256!
        out_swap = self.out / "iosa_swap"
        self.assertEqual(self.run_cli(["install-ios", "--udid", udid, "--app", str(app), "--out", str(out_swap)], runner)[0], 0)
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out_swap)], runner)[0], 0)
        bin_p = app / "TodayWeather"
        orig_st = bin_p.stat()
        bin_p.write_bytes(b"\xcf\xfa\xed\xfeSWAPPED")
        os.utime(bin_p, (orig_st.st_atime, orig_st.st_mtime))
        rc_sw, _, _ = self.run_cli(
            ["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app), "--install-receipt", str(out_swap / "ios/install-receipt.json"), "--out", str(out_swap)],
            runner,
        )
        self.assertEqual(rc_sw, 1)

        # Placeholder 0000000000000000 ad unit rejected in Tier A -> 1 FAIL
        bad_info = dict(base_info, TWAdMobBannerUnit="ca-app-pub-0000000000000000/1234567890")
        app_bad = build_synthetic_ios_app(self.root / "BadAds/TodayWeather.app", info=bad_info)
        out_bad = self.out / "iosa_bad"
        self.assertEqual(self.run_cli(["install-ios", "--udid", udid, "--app", str(app_bad), "--out", str(out_bad)], runner)[0], 0)
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out_bad)], runner)[0], 0)
        rc_ba, _, _ = self.run_cli(
            ["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app_bad), "--install-receipt", str(out_bad / "ios/install-receipt.json"), "--out", str(out_bad)],
            runner,
        )
        self.assertEqual(rc_ba, 1)

        # Malformed Info.plist -> 2 BLOCKED with ZERO leaked secret values!
        app_mal = self.root / "Malformed/TodayWeather.app"
        app_mal.mkdir(parents=True)
        (app_mal / "Info.plist").write_text("<plist>BROKEN SECRET_LEAK_TOKEN_999", encoding="utf-8")
        out_mal = self.out / "iosa_mal"
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out_mal)], runner)[0], 0)
        rc_m, o_m, e_m = self.run_cli(
            ["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app_mal), "--install-receipt", str(out / "ios/install-receipt.json"), "--out", str(out_mal)],
            runner,
        )
        self.assertEqual(rc_m, 2)
        self.assertNotIn("SECRET_LEAK_TOKEN_999", o_m + e_m)

    def test_ios_push_state_app_group_handback_pushdata_and_push_tokens_queue(self):
        self.write_exclusions("# Empty\n")
        udid = "00008020-BBBB000033334444"
        dev_ok = {
            "identifier": "COREDEV-OK",
            "hardwareProperties": {"udid": udid, "ecid": 123, "serialNumber": "SN1"},
            "deviceProperties": {"name": "Test iPhone"},
            "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
        }

        def run_case(name: str, setup_fn, expect_rc: int = 0):
            def handler(cmd, kw):
                joined = " ".join(cmd)
                if cmd[:3] == ["xcrun", "devicectl", "list"]:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_devices_payload([dev_ok]), encoding="utf-8")
                    return make_completed(cmd, 0, "")
                if "info lockState" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(self.ios_lock_payload(False), encoding="utf-8")
                    return make_completed(cmd, 0, "passcodeRequired: false\n")
                if "info apps" in joined:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(
                        json.dumps({"result": {"apps": [{"bundleIdentifier": "net.wizardfactory.todayweather", "version": "2.2.0", "bundleVersion": "1", "url": "file:///app/"}]}}),
                        encoding="utf-8",
                    )
                    return make_completed(cmd, 0, "ok\n")
                if "info processes" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(self.ios_processes_payload([]), encoding="utf-8")
                    return make_completed(cmd, 0, "")
                if "systemCrashLogs" in joined:
                    if "--json-output" in cmd:
                        idx = cmd.index("--json-output") + 1
                        Path(cmd[idx]).write_text(self.ios_crash_files_payload([]), encoding="utf-8")
                    return make_completed(cmd, 0, "")
                if "copy from" in joined:
                    dest = Path(cmd[cmd.index("--destination") + 1])
                    dom = cmd[cmd.index("--domain-type") + 1]
                    return setup_fn(dom, dest, cmd)
                if cmd[0] == "git":
                    if "rev-parse" in cmd:
                        return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                    return make_completed(cmd, 0, "")
                return make_completed(cmd, 0, "")

            out = self.out / name
            rc, _, err = self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out)], FakeRunner(handler))
            self.assertEqual(rc, expect_rc, (name, err))
            return json.loads((out / "ios/push-state.json").read_text())

        # Case 1: Native _twHandBack + migrated empty state -> clean_for_non_push=True
        def s_native(dom, dest, cmd):
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather").mkdir(parents=True)
                (dest / "Library/Application Support/TodayWeather/app_state.json").write_text(
                    json.dumps(make_valid_app_state(handback_gen=1)),
                    encoding="utf-8",
                )
            else:
                (dest / "Library/Preferences").mkdir(parents=True)
                with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                    plistlib.dump({"_twHandBack": '{"schema":1,"generation":2,"writer":"native","complete":true}'}, f)
            return make_completed(cmd, 0, "")

        ps1 = run_case("ios_ps_native", s_native)
        self.assertTrue(ps1["clean_for_non_push"])
        self.assertTrue(ps1["no_alarm_records"])
        self.assertFalse(ps1["has_handback_claim"])

        # Case 2: Unadopted Cordova _twHandBack even when migration done -> BOTH False!
        def s_cordova_claim(dom, dest, cmd):
            s_native(dom, dest, cmd)
            if dom == "appGroupDataContainer":
                with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                    plistlib.dump({"_twHandBack": '{"schema":1,"generation":2,"writer":"cordova","complete":true}'}, f)
            return make_completed(cmd, 0, "")

        ps2 = run_case("ios_ps_claim", s_cordova_claim)
        self.assertTrue(ps2["has_handback_claim"])
        self.assertFalse(ps2["clean_for_non_push"])
        self.assertFalse(ps2["no_alarm_records"])

        # Case 3: First migration (no app_state.json) with pushData2 alarms in App Group -> BOTH False!
        def s_first_mig(dom, dest, cmd):
            if dom == "appGroupDataContainer":
                (dest / "Library/Preferences").mkdir(parents=True)
                with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                    plistlib.dump({"pushData2": json.dumps({"pushList": [{"cityIndex": 0}]})}, f)
            return make_completed(cmd, 0, "")

        ps3 = run_case("ios_ps_first", s_first_mig)
        self.assertFalse(ps3["clean_for_non_push"])
        self.assertFalse(ps3["no_alarm_records"])

        # Case 4a: Empty PushTokenQueue {"tokens": []} -> has_queued_tokens=False, clean_for_non_push=True!
        def s_empty_queue(dom, dest, cmd):
            s_native(dom, dest, cmd)
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather/push_tokens.json").write_text('{"tokens":[]}', encoding="utf-8")
            return make_completed(cmd, 0, "")

        ps4a = run_case("ios_ps_empty_queue", s_empty_queue)
        self.assertFalse(ps4a["has_queued_tokens"])
        self.assertTrue(ps4a["clean_for_non_push"])

        # Case 4b: Non-empty TodayWeather/push_tokens.json {"tokens":["tok1"]} -> clean_for_non_push=False
        def s_queue(dom, dest, cmd):
            s_native(dom, dest, cmd)
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather/push_tokens.json").write_text('{"tokens":["tok1"]}', encoding="utf-8")
            return make_completed(cmd, 0, "")

        ps4 = run_case("ios_ps_queue", s_queue)
        self.assertTrue(ps4["has_queued_tokens"])
        self.assertFalse(ps4["clean_for_non_push"])

        # Case 4c: Corrupt TodayWeather/push_tokens.json -> doctor exits 2 BLOCKED & preserves push-state.json (CODEX-3400-206)
        def s_corrupt_queue(dom, dest, cmd):
            s_native(dom, dest, cmd)
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather/push_tokens.json").write_text("{broken", encoding="utf-8")
            return make_completed(cmd, 0, "")

        ps4c = run_case("ios_ps_corrupt_queue", s_corrupt_queue, expect_rc=2)
        self.assertEqual(ps4c["status"], "BLOCKED")
        self.assertFalse(ps4c["clean_for_non_push"])

        # Case 5: Legacy pushData.alarmList AND unmigrated app_state.json (migration=null) -> BOTH clean & no_alarm_records False!
        def s_legacy_alarm_list(dom, dest, cmd):
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather").mkdir(parents=True)
                (dest / "Library/Application Support/TodayWeather/app_state.json").write_text(
                    json.dumps({"migration": None, "push": {"records": []}}),
                    encoding="utf-8",
                )
            else:
                (dest / "Library/Preferences").mkdir(parents=True)
                with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                    plistlib.dump({"pushData": json.dumps({"alarmList": [{"cityIndex": 0}]})}, f)
            return make_completed(cmd, 0, "")

        ps_leg = run_case("ios_ps_legacy_alarm", s_legacy_alarm_list)
        self.assertFalse(ps_leg["clean_for_non_push"])
        self.assertFalse(ps_leg["no_alarm_records"])

        # Case 5b: Non-object migration ("done" string) & invalid keys map -> treated as unmigrated (CODEX-3400-112/203)!
        def s_bad_migration_str(dom, dest, cmd):
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather").mkdir(parents=True)
                (dest / "Library/Application Support/TodayWeather/app_state.json").write_text(
                    json.dumps({"migration": {"source": "", "migratedAtMillis": 1, "keys": {"a": 123}}, "push": {"records": []}}),
                    encoding="utf-8",
                )
            else:
                (dest / "Library/Preferences").mkdir(parents=True)
                with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                    plistlib.dump({"pushData2": json.dumps({"pushList": [{"cityIndex": 0}]})}, f)
            return make_completed(cmd, 0, "")

        ps_str = run_case("ios_ps_str_mig", s_bad_migration_str)
        self.assertFalse(ps_str["clean_for_non_push"])
        self.assertFalse(ps_str["no_alarm_records"])

        # Case 5b-2: Any Swift/Kotlin AppState decode corruption (boolean fcmToken, missing cordovaExtras,
        # non-bool expandShortChart/needsAlertIntro, missing unit key, malformed Place, 64-bit Swift Int overflow,
        # or explicit null handBackGeneration on iOS) falls back to Cordova App Group alarms (CODEX-3400-203)!
        corrupt_variants = []
        v1 = make_valid_app_state(fcm_token=True, handback_gen=1, platform_type="ios")
        corrupt_variants.append(("bool_tok", v1))
        v2 = make_valid_app_state(handback_gen=1, platform_type="ios")
        del v2["cordovaExtras"]
        corrupt_variants.append(("no_extras", v2))
        v3 = make_valid_app_state(handback_gen=1, platform_type="ios")
        v3["expandShortChart"] = "false"
        corrupt_variants.append(("bad_expand", v3))
        v4 = make_valid_app_state(handback_gen=1, platform_type="ios")
        del v4["push"]["needsAlertIntro"]
        corrupt_variants.append(("no_intro", v4))
        v5 = make_valid_app_state(handback_gen=1, platform_type="ios")
        del v5["units"]["airUnit"]
        corrupt_variants.append(("no_unit", v5))
        v6 = make_valid_app_state(handback_gen=1, platform_type="ios")
        v6["places"] = [{"disable": False}]  # missing currentPosition
        corrupt_variants.append(("bad_place", v6))
        v7 = make_valid_app_state(handback_gen=1, platform_type="ios")
        v7["placeIndex"] = 1 << 63  # overflows 64-bit Swift Int
        corrupt_variants.append(("int64_overflow_placeIndex", v7))
        v8 = make_valid_app_state(handback_gen=1, platform_type="ios")
        v8["schemaVersion"] = -(1 << 63) - 1
        corrupt_variants.append(("int64_underflow_schemaVersion", v8))
        v9 = make_valid_app_state(handback_gen=1, platform_type="ios")
        v9["migration"]["migratedAtMillis"] = 1 << 63
        corrupt_variants.append(("int64_overflow_migratedAtMillis", v9))
        v10 = make_valid_app_state(platform_type="ios")
        v10["migration"]["handBackGeneration"] = None  # AppState.swift:329 throws on explicit null!
        corrupt_variants.append(("ios_explicit_null_handback", v10))
        v11 = make_valid_app_state(handback_gen=1 << 63, platform_type="ios")
        corrupt_variants.append(("int64_overflow_handback", v11))

        for vname, bad_st in corrupt_variants:
            def _make_corrupt_setup(st_obj):
                def _setup(dom, dest, cmd):
                    if dom == "appDataContainer":
                        (dest / "Library/Application Support/TodayWeather").mkdir(parents=True)
                        (dest / "Library/Application Support/TodayWeather/app_state.json").write_text(
                            json.dumps(st_obj), encoding="utf-8"
                        )
                    else:
                        (dest / "Library/Preferences").mkdir(parents=True)
                        with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                            plistlib.dump({"pushData2": json.dumps({"pushList": [{"cityIndex": 0}]})}, f)
                    return make_completed(cmd, 0, "")
                return _setup

            ps_v = run_case(f"ios_ps_corrupt_{vname}", _make_corrupt_setup(bad_st))
            self.assertFalse(ps_v["clean_for_non_push"], vname)
            self.assertFalse(ps_v["no_alarm_records"], vname)

        # Case 5b-3: Android 32-bit Kotlin Int overflow vs explicit null handBackGeneration (CODEX-3400-203 / CLAUDE-3400-207)
        valid_android_null = make_valid_app_state(handback_gen=None, platform_type="android")
        self.assertTrue(self.mod._is_valid_app_state_obj(valid_android_null, "android"))
        self.assertFalse(self.mod._is_valid_app_state_obj(valid_android_null, "ios"))
        valid_ios_absent = make_valid_app_state(handback_gen=None, platform_type="ios")
        self.assertTrue(self.mod._is_valid_app_state_obj(valid_ios_absent, "ios"))
        self.assertTrue(self.mod._is_valid_app_state_obj(valid_ios_absent, "android"))
        for aname, mutate in [
            ("android_int32_placeIndex", lambda s: s.__setitem__("placeIndex", 1 << 31)),
            ("android_int32_schemaVersion", lambda s: s.__setitem__("schemaVersion", -(1 << 31) - 1)),
            ("android_int32_handback", lambda s: s["migration"].__setitem__("handBackGeneration", 1 << 31)),
            ("android_int64_migratedAt", lambda s: s["migration"].__setitem__("migratedAtMillis", 1 << 63)),
        ]:
            st_a = make_valid_app_state(handback_gen=1, platform_type="android")
            mutate(st_a)
            self.assertFalse(self.mod._is_valid_app_state_obj(st_a, "android"), aname)

        # Case 5c: Decoy Documents/app_state.json ignored + nested Library/WebKit/<bundle>/WebsiteData detected (CODEX-3400-204)!
        def s_decoy_and_nested_wk(dom, dest, cmd):
            if dom == "appDataContainer":
                (dest / "Documents").mkdir(parents=True)
                (dest / "Documents/app_state.json").write_text(
                    json.dumps({"migration": {"source": "", "migratedAtMillis": 1, "keys": {}}, "push": {"records": []}}),
                    encoding="utf-8",
                )
                nested_ls = dest / "Library/WebKit/net.wizardfactory.todayweather/WebsiteData/Default/top/frame/LocalStorage"
                nested_ls.mkdir(parents=True)
                (nested_ls / "localstorage.sqlite3").write_bytes(b"sqlite")
            return make_completed(cmd, 0, "")

        ps_nested = run_case("ios_ps_nested_wk", s_decoy_and_nested_wk)
        self.assertFalse(ps_nested["app_state_exists"])
        self.assertTrue(ps_nested["has_webkit_storage"])
        self.assertFalse(ps_nested["clean_for_non_push"])
        self.assertFalse(ps_nested["no_alarm_records"])

        # Case 5d: JSON array root in app_state.json -> BLOCKED (no AttributeError; CODEX-3400-203)
        def s_array_root(dom, dest, cmd):
            if dom == "appDataContainer":
                (dest / "Library/Application Support/TodayWeather").mkdir(parents=True)
                (dest / "Library/Application Support/TodayWeather/app_state.json").write_text("[]", encoding="utf-8")
            return make_completed(cmd, 0, "")

        ps_arr = run_case("ios_ps_array", s_array_root, expect_rc=2)
        self.assertEqual(ps_arr["status"], "BLOCKED")

        # Case 6: Unreadable App Group container -> doctor exits 2 BLOCKED & preserves push-state.json
        def s_grp_fail(dom, dest, cmd):
            if dom == "appGroupDataContainer":
                return make_completed(cmd, 1, "", "denied")
            return make_completed(cmd, 0, "")

        ps5 = run_case("ios_ps_grp_fail", s_grp_fail, expect_rc=2)
        self.assertEqual(ps5["status"], "BLOCKED")
        self.assertFalse(ps5["clean_for_non_push"])

    def test_ios_check_crashes_phase_to_phase_cpu_resource_and_operator_attested_reboot(self):
        self.write_exclusions("# Empty\n")
        udid = "00008020-BBBB000033334444"
        boot_box = [None]
        uptime_box = [None]
        crash_json_box = [self.ios_crash_files_payload(["TodayWeather-old.ips"])]

        def handler(cmd, kw):
            joined = " ".join(cmd)
            if cmd[:3] == ["xcrun", "devicectl", "list"]:
                dp = {"name": "Test iPhone"}
                if boot_box[0] is not None:
                    dp["bootedAt"] = boot_box[0]
                if uptime_box[0] is not None:
                    dp["uptime"] = uptime_box[0]
                dev = {
                    "identifier": "COREDEV-OK",
                    "hardwareProperties": {"udid": udid, "ecid": 123, "serialNumber": "SN1"},
                    "deviceProperties": dp,
                    "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
                }
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(self.ios_devices_payload([dev]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            if "info lockState" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_lock_payload(False), encoding="utf-8")
                return make_completed(cmd, 0, "passcodeRequired: false\n")
            if "info apps" in joined:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(
                    json.dumps({"result": {"apps": [{"bundleIdentifier": "net.wizardfactory.todayweather", "version": "2.2.0", "bundleVersion": "1", "url": "file:///app/"}]}}),
                    encoding="utf-8",
                )
                return make_completed(cmd, 0, "ok\n")
            if "info processes" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_processes_payload([]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            if "systemCrashLogs" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(crash_json_box[0], encoding="utf-8")
                return make_completed(cmd, 0, "listing\n")
            if cmd[0] == "git":
                if "rev-parse" in cmd:
                    return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        runner = FakeRunner(handler)
        out = self.out / "ioscrash"
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out)], runner)[0], 0)

        # Malformed systemCrashLogs JSON -> 2 BLOCKED (never false PASS!)
        saved_json = crash_json_box[0]
        crash_json_box[0] = '{"result": {"files": "NOT_A_LIST"}}'
        rc_mal, _, _ = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out)], runner)
        self.assertEqual(rc_mal, 2)
        crash_json_box[0] = saved_json

        # Corrupt UTF-8 bytes and unreadable chmod 000 on saved crash-files-before.json -> 2 BLOCKED without leaking --out path!
        out_badutf = self.out / "SYNTH_OUT_XYZ"
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out_badutf)], runner)[0], 0)
        bf = out_badutf / "ios/crash-files-before.json"
        bf.write_bytes(b"\xff\xfe\x00invalid-utf8")
        rc_bu, _, err_bu = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out_badutf)], runner)
        self.assertEqual(rc_bu, 2)
        self.assertNotIn("SYNTH_OUT_XYZ", err_bu)
        os.chmod(bf, 0o000)
        try:
            rc_perm, _, err_perm = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out_badutf)], runner)
            self.assertEqual(rc_perm, 2)
            self.assertNotIn("SYNTH_OUT_XYZ", err_perm)
        finally:
            os.chmod(bf, 0o600)

        # Ignore Watch, .ips.synced, metadata changes, & deletions -> pre-reboot PASS!
        crash_json_box[0] = self.ios_crash_files_payload(["TodayWeatherWatch-2026-12-10.ips", "TodayWeather-2026-12-10.ips.synced"])
        rc_pre, _, err_pre = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out)], runner)
        self.assertEqual(rc_pre, 0, err_pre)

        # post-reboot without bootedAt/uptime and without --operator-attested-reboot -> 2 BLOCKED
        rc_no_rb, _, _ = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--out", str(out)], runner)
        self.assertEqual(rc_no_rb, 2)

        # post-reboot with --operator-attested-reboot detects new .cpu_resource-*.ips -> 1 FAIL!
        crash_json_box[0] = self.ios_crash_files_payload(["TodayWeather.cpu_resource-2026-12-10-120000.ips"])
        rc_cpu, _, err_cpu = self.run_cli(
            ["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--operator-attested-reboot", "--out", str(out)],
            runner,
        )
        self.assertEqual(rc_cpu, 1, err_cpu)
        self.assertIn("TodayWeather.cpu_resource-2026-12-10-120000.ips", (out / "ios/new-app-crashes-post-reboot.txt").read_text())

        # Observed UNCHANGED bootedAt STILL blocks post-reboot even with --operator-attested-reboot!
        boot_box[0] = "2026-12-10T01:00:00Z"
        crash_json_box[0] = self.ios_crash_files_payload([])
        out2 = self.out / "ioscrash2"
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out2)], runner)[0], 0)
        self.assertEqual(self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out2)], runner)[0], 0)
        rc_unch, _, _ = self.run_cli(
            ["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--operator-attested-reboot", "--out", str(out2)],
            runner,
        )
        self.assertEqual(rc_unch, 2)

        # Changed bootedAt + WeatherWidget crash -> 1 FAIL
        boot_box[0] = "2026-12-10T02:00:00Z"
        crash_json_box[0] = self.ios_crash_files_payload(["WeatherWidget-2026-12-10.ips"])
        rc_ww, _, _ = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--out", str(out2)], runner)
        self.assertEqual(rc_ww, 1)

        # Uptime-only reboot proof: non-decreasing uptime without attestation -> 2 BLOCKED; decreased uptime -> 0 PASS!
        boot_box[0] = None
        uptime_box[0] = 5000.0
        crash_json_box[0] = self.ios_crash_files_payload([])
        out3 = self.out / "ioscrash_uptime"
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out3)], runner)[0], 0)
        self.assertEqual(self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "pre-reboot", "--out", str(out3)], runner)[0], 0)
        uptime_box[0] = 5200.0
        self.assertEqual(self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--out", str(out3)], runner)[0], 2)
        uptime_box[0] = 45.0
        rc_up, _, err_up = self.run_cli(["check-crashes", "--platform", "ios", "--udid", udid, "--phase", "post-reboot", "--out", str(out3)], runner)
        self.assertEqual(rc_up, 0, err_up)
        self.assertEqual(json.loads((out3 / "ios/crashes-post-reboot.json").read_text())["reboot_verified"], "devicectl-uptime-decrease")

    def test_android_workmanager_blocked_vs_cancelled_and_legacy_alarm_list_and_unmigrated(self):
        self.write_exclusions("# Empty\n")
        apk = build_synthetic_apk(self.root / "wm2.apk", build_synthetic_dex({"RELEASE_ADS": False}))

        # WorkManager state=4 (BLOCKED) IS pending -> has_pending_token_work=True, clean_for_non_push=False
        r_blk, wm_blk = self._make_android_env(apk, wm_states=[4])
        try:
            out_b = self.out / "wm_blocked"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_b)], r_blk)[0], 0)
            ps_b = json.loads((out_b / "android/push-state.json").read_text())
            self.assertTrue(ps_b["has_pending_token_work"])
            self.assertFalse(ps_b["clean_for_non_push"])
        finally:
            wm_blk.close()

        # WorkManager state=5 (CANCELLED) is NOT pending -> has_pending_token_work=False, clean_for_non_push=True
        r_can, wm_can = self._make_android_env(apk, wm_states=[5])
        try:
            out_c = self.out / "wm_cancelled"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_c)], r_can)[0], 0)
            ps_c = json.loads((out_c / "android/push-state.json").read_text())
            self.assertFalse(ps_c["has_pending_token_work"])
            self.assertTrue(ps_c["clean_for_non_push"])
        finally:
            wm_can.close()

        # Legacy pushData.alarmList with unmigrated app_state.json (migration: null) -> BOTH clean & no_alarm_records False!
        legacy_xml = (
            "<map>"
            '<string name="pushData">{"alarmList":[{"cityIndex":0}]}</string>'
            "</map>"
        )
        unmig_state = json.dumps({"migration": None, "push": {"records": []}})
        r_leg, wm_leg = self._make_android_env(
            apk,
            state_json=unmig_state,
            shared_prefs_xml={"group.net.wizardfactory.todayweather.xml": legacy_xml},
        )
        try:
            out_l = self.out / "android_legacy_alarm"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-ads", "--push-scope", "ad-only", "--serial", "SER123", "--out", str(out_l)], r_leg)[0], 0)
            ps_l = json.loads((out_l / "android/push-state.json").read_text())
            self.assertFalse(ps_l["clean_for_non_push"])
            self.assertFalse(ps_l["no_alarm_records"])
        finally:
            wm_leg.close()

        # SharedPreferences .xml.bak ONLY present -> read and blocks non-push (CODEX-3400-111)
        r_bak1, wm_bak1 = self._make_android_env(
            apk,
            shared_prefs_xml={"group.net.wizardfactory.todayweather.xml.bak": legacy_xml},
        )
        try:
            out_b1 = self.out / "android_bak_only"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-ads", "--push-scope", "ad-only", "--serial", "SER123", "--out", str(out_b1)], r_bak1)[0], 0)
            ps_b1 = json.loads((out_b1 / "android/push-state.json").read_text())
            self.assertFalse(ps_b1["clean_for_non_push"])
            self.assertFalse(ps_b1["no_alarm_records"])
        finally:
            wm_bak1.close()

        # SharedPreferences BOTH .xml (clean) and .xml.bak (has alarms) -> .xml.bak wins (SharedPreferencesImpl precedence)!
        clean_xml = "<map></map>"
        r_bak2, wm_bak2 = self._make_android_env(
            apk,
            shared_prefs_xml={
                "group.net.wizardfactory.todayweather.xml": clean_xml,
                "group.net.wizardfactory.todayweather.xml.bak": legacy_xml,
            },
        )
        try:
            out_b2 = self.out / "android_bak_wins"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-ads", "--push-scope", "ad-only", "--serial", "SER123", "--out", str(out_b2)], r_bak2)[0], 0)
            ps_b2 = json.loads((out_b2 / "android/push-state.json").read_text())
            self.assertFalse(ps_b2["clean_for_non_push"])
            self.assertFalse(ps_b2["no_alarm_records"])
        finally:
            wm_bak2.close()

        # Android Kotlin Int32 overflow in app_state.json -> migration not trusted, legacy alarm blocks launch before `am start` (CODEX-3400-203)!
        apk_ovf = build_synthetic_apk(
            self.root / "ovf.apk",
            build_synthetic_dex(
                {
                    "SERVER_URL": "https://api.example.invalid",
                    "WEATHER_PHOTOS_URL": "https://p.example.invalid",
                    "MAIL_TO": "m@example.invalid",
                    "PLACES_API_KEY": "K1",
                    "RELEASE_ADS": False,
                    "BANNER_AD_UNIT": "ca-app-pub-3940256099942544/9214589741",
                    "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                }
            ),
        )
        overflow_state = make_valid_app_state(handback_gen=1, platform_type="android")
        overflow_state["placeIndex"] = 1 << 31
        r_ovf, wm_ovf = self._make_android_env(
            apk_ovf,
            state_json=json.dumps(overflow_state),
            shared_prefs_xml={"group.net.wizardfactory.todayweather.xml": legacy_xml},
        )
        try:
            out_ovf = self.out / "android_int32_overflow"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_ovf)], r_ovf)[0], 0)
            ps_ovf = json.loads((out_ovf / "android/push-state.json").read_text())
            self.assertFalse(ps_ovf["clean_for_non_push"])
            self.assertFalse(ps_ovf["no_alarm_records"])
            pprops = self.root / "ovf.properties"
            pprops.write_text("TW_SERVER_URL=https://api.example.invalid\nTW_WEATHER_PHOTOS_URL=https://p.example.invalid\nTW_MAIL_TO=m@example.invalid\nTW_PLACES_API_KEY_ANDROID=K1\n", encoding="utf-8")
            self.assertEqual(self.run_cli(["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk_ovf), "--private-props", str(pprops), "--out", str(out_ovf)], r_ovf)[0], 0)
            cb_ovf = len(r_ovf.calls)
            rc_ovf, _, _ = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out_ovf)], r_ovf)
            self.assertEqual(rc_ovf, 2)
            self.assertFalse(any("start" in c and "am" in c for c in r_ovf.calls[cb_ovf:]))
        finally:
            wm_ovf.close()

    def test_quiescence_and_probe_errors_block_launch_without_starting_app(self):
        self.write_exclusions("# Empty\n")
        # 1. Android: non-quiescent pidof + state_probe_err -> launch exits 2 BLOCKED with ZERO am start calls!
        props = self.root / "qp.properties"
        props.write_text(
            "TW_SERVER_URL=https://api.example.invalid\n"
            "TW_WEATHER_PHOTOS_URL=https://photos.example.invalid\n"
            "TW_MAIL_TO=mail@example.invalid\n"
            "TW_PLACES_API_KEY_ANDROID=K1\n",
            encoding="utf-8",
        )
        dex = build_synthetic_dex(
            {
                "SERVER_URL": "https://api.example.invalid",
                "WEATHER_PHOTOS_URL": "https://photos.example.invalid",
                "MAIL_TO": "mail@example.invalid",
                "PLACES_API_KEY": "K1",
                "BANNER_AD_UNIT": "ca-app-pub-3940256099942544/9214589741",
                "APP_OPEN_AD_UNIT": "ca-app-pub-3940256099942544/9257395921",
                "RELEASE_ADS": False,
            }
        )
        apk = build_synthetic_apk(self.root / "q.apk", dex)
        pid_box = [(1, "", "")]
        r_a, wm_a = self._make_android_env(apk, pidof_box=pid_box)
        try:
            out_a = self.out / "q_android"
            self.assertEqual(self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_a)], r_a)[0], 0)
            self.assertEqual(self.run_cli(["build-inputs", "--platform", "android", "--serial", "SER123", "--apk", str(apk), "--private-props", str(props), "--out", str(out_a)], r_a)[0], 0)
            # Process still running after force-stop -> launch BLOCKED, ZERO am start!
            pid_box[0] = (0, "12345\n", "")
            calls_before = len(r_a.calls)
            rc_nq, _, err_nq = self.run_cli(["launch", "--platform", "android", "--serial", "SER123", "--wait-seconds", "0", "--out", str(out_a)], r_a)
            self.assertEqual(rc_nq, 2, err_nq)
            self.assertFalse(any("am start" in " ".join(c) for c in r_a.calls[calls_before:]))
        finally:
            wm_a.close()

        # Android silent stat error, missing stat, empty stat stdout, and unexpected type -> doctor exits 2 BLOCKED (CODEX-3400-202/206)!
        for err_mode in ("silent", "cmd_missing", "empty_stdout", "unexpected_type"):
            r_err, wm_err = self._make_android_env(apk, state_probe_err=err_mode)
            try:
                out_e = self.out / f"q_android_probe_{err_mode}"
                rc_e, _, _ = self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_e)], r_err)
                self.assertEqual(rc_e, 2, err_mode)
                ps_e = json.loads((out_e / "android/push-state.json").read_text())
                self.assertEqual(ps_e["status"], "BLOCKED")
                self.assertFalse(ps_e["clean_for_non_push"])
            finally:
                wm_err.close()

        # Android JSON array root in app_state.json -> doctor exits 2 BLOCKED (no AttributeError; CODEX-3400-203)
        r_arr, wm_arr = self._make_android_env(apk, state_json="[]")
        try:
            out_arr = self.out / "q_android_arr"
            rc_arr, _, _ = self.run_cli(["doctor", "--platform", "android", "--tier", "tier-a-core", "--serial", "SER123", "--out", str(out_arr)], r_arr)
            self.assertEqual(rc_arr, 2)
            self.assertEqual(json.loads((out_arr / "android/push-state.json").read_text())["status"], "BLOCKED")
        finally:
            wm_arr.close()

        # 2. iOS: failed/malformed lockState, failed/malformed processes (empty executable, pid=0) -> launch BLOCKED, ZERO process launch!
        udid = "00008020-BBBB000033334444"
        dev_ok = {
            "identifier": "COREDEV-OK",
            "hardwareProperties": {"udid": udid, "ecid": 123, "serialNumber": "SN1"},
            "deviceProperties": {"name": "Test iPhone"},
            "connectionProperties": {"tunnelState": "connected", "localHostnames": ["ok.local"]},
        }
        lock_box = [self.ios_lock_payload(False)]
        proc_box = [(0, self.ios_processes_payload([{"executable": "file:///System/Library/CoreServices/SpringBoard", "processIdentifier": 101}]))]
        app = build_synthetic_ios_app(
            self.root / "QIOS/TodayWeather.app",
            info={
                "CFBundleIdentifier": "net.wizardfactory.todayweather",
                "CFBundleShortVersionString": "2.2.0",
                "CFBundleVersion": "1",
                "TWServerURL": "https://api.example.invalid",
                "TWWeatherPhotosURL": "https://photos.example.invalid",
                "TWMailTo": "mail@example.invalid",
                "TWPlacesAPIKey": "K1",
                "GADApplicationIdentifier": "ca-app-pub-3940256099942544~1458002511",
                "TWAdMobBannerUnit": "ca-app-pub-3940256099942544/2934735716",
                "TWAdMobAppOpenUnit": "ca-app-pub-3940256099942544/5575463023",
            },
        )

        def ios_h(cmd, kw):
            joined = " ".join(cmd)
            if cmd[:3] == ["xcrun", "devicectl", "list"]:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(self.ios_devices_payload([dev_ok]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            if "device install app" in joined:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(json.dumps({"info": {"outcome": "success"}}), encoding="utf-8")
                return make_completed(cmd, 0, "ok\n")
            if "info lockState" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(lock_box[0], encoding="utf-8")
                return make_completed(cmd, 0, "ok\n")
            if "info apps" in joined:
                idx = cmd.index("--json-output") + 1
                Path(cmd[idx]).write_text(
                    json.dumps({"result": {"apps": [{"bundleIdentifier": "net.wizardfactory.todayweather", "version": "2.2.0", "bundleVersion": "1", "url": "file:///app/"}]}}),
                    encoding="utf-8",
                )
                return make_completed(cmd, 0, "ok\n")
            if "info processes" in joined:
                rc_p, body_p = proc_box[0]
                if rc_p == 0 and "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(body_p, encoding="utf-8")
                return make_completed(cmd, rc_p, "procs\n")
            if "systemCrashLogs" in joined:
                if "--json-output" in cmd:
                    idx = cmd.index("--json-output") + 1
                    Path(cmd[idx]).write_text(self.ios_crash_files_payload([]), encoding="utf-8")
                return make_completed(cmd, 0, "")
            if cmd[0] == "git":
                if "rev-parse" in cmd:
                    return make_completed(cmd, 0, str(REPO_ROOT) + "\n")
                return make_completed(cmd, 0, "")
            return make_completed(cmd, 0, "")

        r_i = FakeRunner(ios_h)
        out_i = self.out / "q_ios"
        self.assertEqual(self.run_cli(["install-ios", "--udid", udid, "--app", str(app), "--out", str(out_i)], r_i)[0], 0)
        self.assertEqual(self.run_cli(["doctor", "--platform", "ios", "--tier", "tier-a-core", "--udid", udid, "--out", str(out_i)], r_i)[0], 0)
        self.assertEqual(
            self.run_cli(["build-inputs", "--platform", "ios", "--udid", udid, "--app", str(app), "--install-receipt", str(out_i / "ios/install-receipt.json"), "--out", str(out_i)], r_i)[0],
            0,
        )

        # Unparseable/missing passcodeRequired lockState JSON -> 2 BLOCKED, zero process launch (CODEX-3400-205)!
        lock_box[0] = '{"result": {}}'
        cb = len(r_i.calls)
        self.assertEqual(self.run_cli(["launch", "--platform", "ios", "--udid", udid, "--wait-seconds", "0", "--out", str(out_i)], r_i)[0], 2)
        self.assertFalse(any("process launch" in " ".join(c) for c in r_i.calls[cb:]))
        lock_box[0] = self.ios_lock_payload(False)

        # Failed info processes, malformed JSON, empty executable, pid=0, and non-quiescent running process -> ALL 2 BLOCKED, zero process launch!
        for bad_proc in [
            (1, ""),
            (0, '{"result": {"runningProcesses": "NOT_A_LIST"}}'),
            (0, self.ios_processes_payload([{"executable": "", "processIdentifier": 101}])),
            (0, self.ios_processes_payload([{"executable": "file:///var/TodayWeather.app/TodayWeather", "processIdentifier": 0}])),
            (0, self.ios_processes_payload([{"executable": "file:///var/containers/TodayWeather.app/TodayWeather", "processIdentifier": 555}])),
        ]:
            proc_box[0] = bad_proc
            cb = len(r_i.calls)
            rc_bp, _, _ = self.run_cli(["launch", "--platform", "ios", "--udid", udid, "--wait-seconds", "0", "--out", str(out_i)], r_i)
            self.assertEqual(rc_bp, 2, bad_proc)
            self.assertFalse(any("process launch" in " ".join(c) for c in r_i.calls[cb:]), bad_proc)

        # 3. iOS launch MUST block before `process launch` when app_state.json has Swift Int overflow or explicit null
        #    handBackGeneration AND legacy App Group has an alarm (CODEX-3400-203)!
        proc_box[0] = (0, self.ios_processes_payload([{"executable": "file:///System/Library/CoreServices/SpringBoard", "processIdentifier": 101}]))
        bad_ios_states = [
            ("overflow_placeIndex", {**make_valid_app_state(platform_type="ios"), "placeIndex": 1 << 63}),
            ("explicit_null_handback", {**make_valid_app_state(platform_type="ios"), "migration": {"source": "", "migratedAtMillis": 1700000000000, "keys": {}, "handBackGeneration": None}}),
        ]
        for bname, bad_st in bad_ios_states:
            def ios_corrupt_h(cmd, kw, _st=bad_st):
                joined = " ".join(cmd)
                if "copy from" in joined:
                    dom = cmd[cmd.index("--domain-type") + 1]
                    dest = Path(cmd[cmd.index("--destination") + 1])
                    if dom == "appDataContainer":
                        (dest / "Library/Application Support/TodayWeather").mkdir(parents=True, exist_ok=True)
                        (dest / "Library/Application Support/TodayWeather/app_state.json").write_text(
                            json.dumps(_st), encoding="utf-8"
                        )
                    else:
                        (dest / "Library/Preferences").mkdir(parents=True, exist_ok=True)
                        with (dest / "Library/Preferences/group.net.wizardfactory.todayweather.plist").open("wb") as f:
                            plistlib.dump({"pushData2": json.dumps({"pushList": [{"cityIndex": 0}]})}, f)
                    return make_completed(cmd, 0, "")
                return ios_h(cmd, kw)

            r_ic = FakeRunner(ios_corrupt_h)
            rc_ic, _, err_ic = self.run_cli(
                ["launch", "--platform", "ios", "--udid", udid, "--wait-seconds", "0", "--out", str(out_i)],
                r_ic,
            )
            self.assertEqual(rc_ic, 2, (bname, err_ic))
            self.assertFalse(any("process launch" in " ".join(c) for c in r_ic.calls), (bname, r_ic.calls))

    def test_java_properties_loader_semantics(self):
        # Match Java Properties.load(InputStream): CR/LF-only line breaks (NOT \f or 0x85), escapes,
        # strict \uXXXX rejection, line continuations, trailing spaces, and MUTF-8 surrogate-pair parity (CODEX-3400-208)
        pfile = self.root / "java.properties"
        pfile.write_bytes(
            (
                "  # comment\r\n"
                "  ! alt comment\n"
                "TW_SERVER_URL\fhttps://api.example.invalid/v1/\r"
                "TW_WEATHER_PHOTOS_URL : https\\://photos.example.invalid/a\\=b\\\n"
                "   /feed\x85end\n"
                "TW_MAIL_TO=user\\u0040example.invalid  \n"
                "TW_PLACES_API_KEY_ANDROID=KEY\\uD83D\\uDE00\\\\123\\tX\n"
            ).encode("iso-8859-1")
        )
        parsed = self.mod._parse_properties(pfile)
        self.assertEqual(parsed["TW_SERVER_URL"], "https://api.example.invalid/v1/")
        self.assertEqual(parsed["TW_WEATHER_PHOTOS_URL"], "https://photos.example.invalid/a=b/feed\x85end")
        self.assertEqual(parsed["TW_MAIL_TO"], "user@example.invalid  ")
        self.assertEqual(parsed["TW_PLACES_API_KEY_ANDROID"], "KEY\U0001f600\\123\tX")

        # DEX MUTF-8 parity: supplementary pair, lone surrogate \uD800, and real \uFFFD all remain exact and distinct (CODEX-3400-208)!
        lone_prop = self.root / "lone.properties"
        lone_prop.write_bytes(b"LONE=A\\uD800B\nREPL=A\\uFFFDB\n")
        parsed_l = self.mod._parse_properties(lone_prop)
        self.assertEqual(parsed_l["LONE"], "A\ud800B")
        self.assertEqual(parsed_l["REPL"], "A\ufffdB")
        self.assertNotEqual(parsed_l["LONE"], parsed_l["REPL"])

        dex_bytes = build_synthetic_dex(
            {
                "PLACES_API_KEY": parsed["TW_PLACES_API_KEY_ANDROID"],
                "SERVER_URL": parsed_l["LONE"],
                "MAIL_TO": parsed_l["REPL"],
            }
        )
        dex_strings, bc = self.mod.parse_dex_bytes(dex_bytes)
        self.assertEqual(bc["PLACES_API_KEY"], parsed["TW_PLACES_API_KEY_ANDROID"])
        self.assertEqual(bc["SERVER_URL"], parsed_l["LONE"])
        self.assertEqual(bc["MAIL_TO"], parsed_l["REPL"])
        self.assertNotEqual(bc["SERVER_URL"], bc["MAIL_TO"])
        self.assertIn(parsed["TW_PLACES_API_KEY_ANDROID"], dex_strings)
        self.assertIn(parsed_l["LONE"], dex_strings)

        # Malformed \u12XY escape rejected with SmokeBlocked (matching Java IllegalArgumentException)
        bad_u = self.root / "bad_u.properties"
        bad_u.write_bytes(b"KEY=abc\\u12XY\n")
        with self.assertRaises(self.mod.SmokeBlocked):
            self.mod._parse_properties(bad_u)

        # Hygiene corrupt, NUL-byte, or schema-invalid private-dirs.json & worktrees-baseline.json -> 2 BLOCKED without leaking --out (CODEX-3400-210/215)!
        hyg_out = self.out / "SYNTH_HYG_OUT_99"
        (hyg_out / "android").mkdir(parents=True)
        wt = self.root / "wt_hyg_leak"
        wt.mkdir()
        r_g = FakeRunner(lambda cmd, kw: make_completed(cmd, 0, (str(wt) + "\n") if "rev-parse" in cmd else ""))

        for bad_pd in (
            "{bad",
            "{}",
            '{"private_dirs": null}',
            '{"private_dirs": [123]}',
            '{"private_dirs": ["bad\\u0000path"]}',
            '{"private_dirs": ["   "]}',
        ):
            (hyg_out / "android/private-dirs.json").write_text(bad_pd, encoding="utf-8")
            rc_h1, _, err_h1 = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(hyg_out)], r_g)
            self.assertEqual(rc_h1, 2, bad_pd)
            self.assertIn("private-dirs.json", err_h1)
            self.assertNotIn("SYNTH_HYG_OUT_99", err_h1)
            self.assertNotIn("bad", err_h1)

        (hyg_out / "android/private-dirs.json").write_text('{"private_dirs": []}', encoding="utf-8")
        for bad_wb in (
            "{bad",
            "{}",
            '{"worktrees": null}',
            '{"worktrees": {"/wt": "not-a-list"}}',
            '{"worktrees": {"/wt\\u0000x": []}}',
            '{"worktrees": {"/wt": ["M bad\\u0000file"]}}',
        ):
            (hyg_out / "android/worktrees-baseline.json").write_text(bad_wb, encoding="utf-8")
            rc_h2, _, err_h2 = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(hyg_out)], r_g)
            self.assertEqual(rc_h2, 2, bad_wb)
            self.assertIn("worktrees-baseline.json", err_h2)
            self.assertNotIn("SYNTH_HYG_OUT_99", err_h2)

        # Hygiene EACCES on platform record dir or private-dirs.json / worktrees-baseline.json MUST block (NOT silently skip via Path.glob; CODEX-3400-217)!
        (hyg_out / "android/worktrees-baseline.json").write_text('{"worktrees": {}}', encoding="utf-8")
        os.chmod(hyg_out / "android", 0o000)
        try:
            rc_h3, _, err_h3 = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(hyg_out)], r_g)
            self.assertEqual(rc_h3, 2, err_h3)
            self.assertIn("private-dirs.json", err_h3)
            self.assertNotIn("SYNTH_HYG_OUT_99", err_h3)
        finally:
            os.chmod(hyg_out / "android", 0o700)

        # Also test direct EACCES on lstat of worktrees-baseline.json when private-dirs.json is readable
        real_lstat = os.lstat
        def _eacces_wb(path, *a, **kw):
            if str(path).endswith("worktrees-baseline.json"):
                raise PermissionError(13, "Permission denied")
            return real_lstat(path, *a, **kw)

        with mock.patch("os.lstat", side_effect=_eacces_wb):
            rc_h4, _, err_h4 = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(hyg_out)], r_g)
        self.assertEqual(rc_h4, 2, err_h4)
        self.assertIn("worktrees-baseline.json", err_h4)
        self.assertNotIn("SYNTH_HYG_OUT_99", err_h4)

    def test_hygiene_wip_snapshot_require_clean_git_private_dirs_union_and_subprocess(self):
        self.write_exclusions("# Empty\n")
        wt = self.root / "wt-wip"
        (wt / "android/app").mkdir(parents=True)
        (wt / "ios/TodayWeather").mkdir(parents=True)
        out = self.out / "hyg_out"
        (out / "android").mkdir(parents=True)
        (out / "ios").mkdir(parents=True)
        priv_a = self.root / "tmp-priv-a"
        priv_i = self.root / "tmp-priv-i"
        priv_a.mkdir()
        (out / "android/private-dirs.json").write_text(json.dumps({"private_dirs": [str(priv_a)]}), encoding="utf-8")
        (out / "ios/private-dirs.json").write_text(json.dumps({"private_dirs": [str(priv_i)]}), encoding="utf-8")
        (out / "android/worktrees-baseline.json").write_text(
            json.dumps({"recorded_at": "2026-12-10T01:00:00Z", "worktrees": {str(wt.resolve()): [" M foo.md"]}}),
            encoding="utf-8",
        )

        git_out = [" M foo.md\0"]

        def git_handler(cmd, kw):
            if "rev-parse" in cmd:
                return make_completed(cmd, 0, str(wt) + "\n")
            if "status" in cmd:
                return make_completed(cmd, 0, git_out[0])
            return make_completed(cmd, 0, "")

        runner = FakeRunner(git_handler)

        # Leftover priv_a from android/private-dirs.json -> 1 FAIL
        rc1, _, _ = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(out)], runner)
        self.assertEqual(rc1, 1)
        priv_a.rmdir()

        # Pre-existing WIP (" M foo.md") tolerated against worktrees-baseline.json -> 0 PASS!
        rc2, o2, e2 = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(out)], runner)
        self.assertEqual(rc2, 0, (o2, e2))

        # --require-clean-git fails on pre-existing WIP -> 1 FAIL
        rc3, _, _ = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(out), "--require-clean-git"], runner)
        self.assertEqual(rc3, 1)

        # New untracked file created during run -> 1 FAIL
        git_out[0] = " M foo.md\0?? leftover.tmp\0"
        rc4, _, _ = self.run_cli(["hygiene", "--worktree", str(wt), "--out", str(out)], runner)
        self.assertEqual(rc4, 1)

        # Real subprocess invocation of mobile_smoke.py --help succeeds on current Python runtime
        proc = subprocess.run([sys.executable, str(SCRIPT_PATH), "--help"], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("discover", proc.stdout)


if __name__ == "__main__":
    unittest.main()
