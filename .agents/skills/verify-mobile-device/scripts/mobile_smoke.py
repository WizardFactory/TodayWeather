#!/usr/bin/env python3
"""Deterministic physical-device smoke helper for native TodayWeather Android & iOS builds.

Stdlib-only Python 3.9+ CLI implementing the contract in specs/issue-3399.md.
Exit codes: 0 = PASS, 1 = FAIL, 2 = BLOCKED.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shlex
import shutil
import sqlite3
import stat
import struct
import subprocess
import sys
import tempfile
import time
from typing import Optional
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile

EXIT_PASS = 0
EXIT_FAIL = 1
EXIT_BLOCKED = 2

BUNDLE_ID = "net.wizardfactory.todayweather"
ANDROID_MAIN_ACTIVITY = f"{BUNDLE_ID}/.MainActivity"
TEST_PUBLISHER = "ca-app-pub-3940256099942544"
ANDROID_TEST_APP_ID = f"{TEST_PUBLISHER}~3347511713"
ANDROID_TEST_BANNER = f"{TEST_PUBLISHER}/9214589741"
ANDROID_TEST_APP_OPEN = f"{TEST_PUBLISHER}/9257395921"
PROD_APP_ID_RE = re.compile(r"ca-app-pub-[0-9]{16}~[0-9]{10}")
IOS_TEST_APP_ID_RE = re.compile(r"ca-app-pub-3940256099942544~[0-9]{10}")
IOS_TEST_UNIT_RE = re.compile(r"ca-app-pub-3940256099942544/[0-9]{10}")
APPLE_UDID_RE = re.compile(r"^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{16}|[0-9a-fA-F]{40})$")
HEX_40_RE = re.compile(r"^[0-9a-fA-F]{40}$")
MDNS_ADB_RE = re.compile(r"^adb-([A-Za-z0-9_]+)-[^.]+\._adb-tls-connect\._tcp\.?$", re.I)
ANDROID_HOST_PORT_RE = re.compile(r"^(?:[A-Za-z0-9_.-]+|\[[0-9a-fA-F:]+\]):\d+$")
IOS_IPS_RE = re.compile(r"^(TodayWeather|WeatherWidget)[-.][^/]*\.ips$")
ANDROID_PREFIXED_ID_RE = re.compile(r"^(?:serial|model|device|product):[A-Za-z0-9_.:-]+$", re.I)
ANDROID_SERIAL_TOKEN_RE = re.compile(r"^(?:emulator-\d+|[A-Z0-9]{8,24})$")
ANDROID_EMULATOR_RE = re.compile(r"^emulator-\d+$")
FONT_SCALE_RE = re.compile(r"^[0-9]+(?:\.[0-9]+)?$")
REPO_PRIVATE_PATHS = (
    "android/private.properties",
    "android/app/google-services.json",
    "ios/Private.xcconfig",
    "ios/TodayWeather/GoogleService-Info.plist",
)
EXPORT_PRIVATE_PATHS = (
    "android/private.properties",
    "android/app/google-services.json",
)
IOS_MARKERS_RE = re.compile(r"\b(?:ios|iphone|ipad|apple|udid)\b", re.I)
ANDROID_MARKERS_RE = re.compile(r"\b(?:android|galaxy|pixel|samsung|adb)\b", re.I)
EXCLUDE_LINE_RE = re.compile(r"^\s*[-*+]?\s*(?:\*\*|__)?\s*Exclude\b", re.I)
ACTIVE_LINE_RE = re.compile(r"^\s*[-*+]?\s*(?:\*\*|__)?\s*Active\b", re.I)
EXCLUDED_SECTION_HEADING_RE = re.compile(
    r"^#+\s*Excluded(?:\s+(?:physical|test|mobile|local))?(?:\s+(?:devices?|phones?|targets?|hardware|list))?\s*:?\s*$",
    re.I,
)
ANY_HEADING_RE = re.compile(r"^#+\s+")
BACKTICK_TOKEN_RE = re.compile(r"`([^`\n]+)`")

INT32_MIN = -(1 << 31)
INT32_MAX = (1 << 31) - 1
INT64_MIN = -(1 << 63)
INT64_MAX = (1 << 63) - 1


class SmokeFail(Exception):
    """Verification ran and detected a failure (exit 1)."""


class SmokeBlocked(Exception):
    """Precondition unmet or tool/environment error prevented verification (exit 2)."""


def _utc_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _norm_token(raw: str) -> str:
    cleaned = raw.strip().strip('"').strip("'").strip()
    return unicodedata.normalize("NFC", cleaned).casefold()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _write_excl_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise SmokeBlocked(f"output already exists (write-once): {path.name}") from exc
    except OSError as exc:
        raise SmokeBlocked(f"cannot create output file {path.name}: {exc.strerror}") from exc
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
    except OSError as exc:
        raise SmokeBlocked(f"failed writing {path.name}: {exc.strerror}") from exc


def _write_excl_text(path: Path, text: str) -> None:
    _write_excl_bytes(path, text.encode("utf-8"))


def _write_excl_json(path: Path, payload: dict) -> None:
    _write_excl_text(path, json.dumps(payload, indent=2, sort_keys=True) + "\n")


def _read_json(path: Path, label: str) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise SmokeBlocked(f"missing {label} ({path.name})") from exc
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SmokeBlocked(f"unreadable or invalid {label} ({path.name})") from exc
    if not isinstance(data, dict):
        raise SmokeBlocked(f"invalid {label} structure ({path.name})")
    return data


def _default_runner(cmd, **kwargs):
    return subprocess.run(cmd, **kwargs)


def _run_cmd(runner, cmd, env, binary=False):
    kwargs = {"capture_output": True, "env": env}
    if not binary:
        kwargs["text"] = True
    try:
        return runner(cmd, **kwargs)
    except FileNotFoundError as exc:
        raise SmokeBlocked(f"required CLI tool not found: {cmd[0]}") from exc
    except OSError as exc:
        raise SmokeBlocked(f"failed to execute {cmd[0]}: {exc.strerror}") from exc


# --- Exclusions & Canonical Device Resolution ---


def load_exclusions(home: Path, extra_paths: list) -> dict:
    """Parse local exclusion file(s) strictly.

    Returns dict with keys:
      all_tokens: set of normalized excluded tokens (checked on BOTH platforms)
      android_unmatchable: bool (True if an Android-applicable exclusion line has no host-matchable ID)
      has_android_exclusions: bool
    """
    paths = []
    default_path = home / ".agents/device-testing.md"
    try:
        os.lstat(str(default_path))
    except FileNotFoundError:
        pass
    except OSError as exc:
        raise SmokeBlocked(f"cannot access exclusion file ({default_path.name})") from exc
    else:
        paths.append((default_path, True))
    for ep in extra_paths:
        paths.append((Path(ep), False))

    all_tokens = set()
    android_unmatchable = False
    has_android_exclusions = False

    for p, _is_default in paths:
        try:
            text = p.read_text(encoding="utf-8")
        except FileNotFoundError as exc:
            raise SmokeBlocked(f"exclusion file not found ({p.name})") from exc
        except (OSError, UnicodeDecodeError) as exc:
            raise SmokeBlocked(f"cannot read or decode exclusion file ({p.name})") from exc

        in_excluded_section = False
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if ANY_HEADING_RE.match(line):
                if EXCLUDED_SECTION_HEADING_RE.match(line):
                    in_excluded_section = True
                    continue
                if "exclud" in line.casefold():
                    raise SmokeBlocked(f"ambiguous exclusion-like heading in {p.name}; refusing to proceed")
                in_excluded_section = False
                continue
            if ACTIVE_LINE_RE.match(line):
                continue

            is_excl_line = bool(EXCLUDE_LINE_RE.match(line)) or (
                in_excluded_section and line.startswith(("-", "*", "+"))
            )
            if not is_excl_line:
                if "exclud" in line.casefold():
                    raise SmokeBlocked(f"ambiguous exclusion-like line in {p.name}; refusing to proceed")
                continue

            raw_tokens = BACKTICK_TOKEN_RE.findall(line)
            norm_tokens = []
            for t in raw_tokens:
                stripped_raw = t.strip().strip('"').strip("'")
                nt = _norm_token(t)
                if not nt:
                    continue
                norm_tokens.append(nt)
                if nt.startswith("serial:") and len(nt) > len("serial:"):
                    sub = nt[len("serial:") :]
                    norm_tokens.append(sub)
                    mdns_sub = MDNS_ADB_RE.match(stripped_raw.split(":", 1)[1])
                    if mdns_sub:
                        norm_tokens.append(_norm_token(mdns_sub.group(1)))
                mdns_m = MDNS_ADB_RE.match(stripped_raw)
                if mdns_m:
                    norm_tokens.append(_norm_token(mdns_m.group(1)))
            if not norm_tokens:
                raise SmokeBlocked(f"exclusion line in {p.name} has zero extractable backticked tokens")
            all_tokens.update(norm_tokens)

            has_apple_udid = any(APPLE_UDID_RE.match(t.strip().strip('"').strip("'")) for t in raw_tokens)
            has_ios_marker = bool(IOS_MARKERS_RE.search(line)) or has_apple_udid
            has_android_marker = bool(ANDROID_MARKERS_RE.search(line))
            ios_only = has_ios_marker and not has_android_marker

            if not ios_only:
                has_android_exclusions = True
                # Require an unambiguous host-matchable Android identifier:
                # prefixed key (serial:/model:/device:/product:), mDNS adb-*, emulator-NNNN,
                # or uppercase-alphanumeric hardware serial (8-24 chars containing both letter and digit).
                # Explicitly rejects friendly names (Galaxy, GalaxyS21), dates/OS versions (14, 2026-12-10),
                # and unsupported bare IP:port addresses.
                has_host_id = False
                for t in raw_tokens:
                    stripped = t.strip().strip('"').strip("'")
                    if not stripped or APPLE_UDID_RE.match(stripped):
                        continue
                    if ANDROID_PREFIXED_ID_RE.match(stripped):
                        val_part = stripped.split(":", 1)[1]
                        if not ANDROID_HOST_PORT_RE.match(val_part):
                            has_host_id = True
                            break
                    elif ANDROID_HOST_PORT_RE.match(stripped):
                        continue
                    elif MDNS_ADB_RE.match(stripped):
                        has_host_id = True
                        break
                    elif ANDROID_SERIAL_TOKEN_RE.match(stripped) and (
                        stripped.startswith("emulator-")
                        or (any(ch.isalpha() for ch in stripped) and any(ch.isdigit() for ch in stripped))
                    ):
                        has_host_id = True
                        break
                if not has_host_id:
                    android_unmatchable = True

    return {
        "all_tokens": all_tokens,
        "android_unmatchable": android_unmatchable,
        "has_android_exclusions": has_android_exclusions,
    }


def _parse_adb_devices(output: str) -> list:
    devices = []
    for raw in output.splitlines():
        line = raw.strip()
        if not line or line.startswith("List of devices") or line.startswith("*"):
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        serial, state = parts[0], parts[1]
        kv = {}
        for tok in parts[2:]:
            if ":" in tok:
                k, v = tok.split(":", 1)
                kv[k] = v
        mdns_m = MDNS_ADB_RE.match(serial)
        canonical = None
        if ANDROID_HOST_PORT_RE.match(serial):
            canonical = None
        elif mdns_m:
            canonical = _norm_token(mdns_m.group(1))
        else:
            canonical = _norm_token(serial)
        aliases = {_norm_token(serial)}
        if canonical:
            aliases.add(_norm_token(canonical))
        for k in ("model", "device", "product"):
            if k in kv:
                aliases.add(_norm_token(kv[k]))
                aliases.add(_norm_token(f"{k}:{kv[k]}"))
        devices.append(
            {
                "serial": serial,
                "state": state,
                "canonical_device_id": canonical,
                "aliases": aliases,
                "meta": kv,
            }
        )
    return devices


def _resolve_android_target(runner, env, serial: str, exclusions: dict) -> dict:
    if exclusions["android_unmatchable"]:
        raise SmokeBlocked("Android-applicable exclusion entry lacks a host-matchable identifier")
    if ANDROID_EMULATOR_RE.match(serial):
        raise SmokeBlocked("Android emulator target is unsupported for physical-device smoke")
    p = _run_cmd(runner, ["adb", "devices", "-l"], env)
    if p.returncode != 0:
        raise SmokeBlocked("adb devices -l failed")
    devices = _parse_adb_devices(p.stdout)
    matches = [d for d in devices if d["serial"] == serial and d["state"] == "device"]
    if len(matches) != 1:
        raise SmokeBlocked("Android target is not uniquely online in adb devices -l")
    dev = matches[0]
    if dev["canonical_device_id"] is None:
        raise SmokeBlocked("host:port wireless Android transport is unsupported; use USB or mDNS adb-<serial>")
    if ANDROID_EMULATOR_RE.match(dev["canonical_device_id"]):
        raise SmokeBlocked("Android emulator target is unsupported for physical-device smoke")
    if dev["aliases"] & exclusions["all_tokens"]:
        raise SmokeBlocked("target Android device matches local exclusion list")
    return dev


def _list_ios_devices(runner, env) -> tuple:
    with tempfile.TemporaryDirectory(prefix="tw-devicectl-") as td:
        json_path = Path(td) / "devices.json"
        p = _run_cmd(runner, ["xcrun", "devicectl", "list", "devices", "--json-output", str(json_path)], env)
        if p.returncode != 0:
            raise SmokeBlocked("xcrun devicectl list devices failed")
        if not json_path.is_file():
            raise SmokeBlocked("xcrun devicectl did not write devices JSON output")
        raw_text = json_path.read_text(encoding="utf-8")
        try:
            payload = json.loads(raw_text)
        except ValueError as exc:
            raise SmokeBlocked("failed to parse devicectl devices JSON") from exc
    devices = payload.get("result", {}).get("devices", [])
    if not isinstance(devices, list):
        raise SmokeBlocked("unexpected devicectl devices JSON structure")
    parsed = []
    for d in devices:
        hw = d.get("hardwareProperties") or {}
        dp = d.get("deviceProperties") or {}
        cp = d.get("connectionProperties") or {}
        udid = hw.get("udid")
        if not udid:
            continue
        reality = (hw.get("reality") or "physical").lower()
        if reality != "physical":
            continue
        aliases = set()
        for val in (
            udid,
            d.get("identifier"),
            hw.get("ecid"),
            hw.get("serialNumber"),
            dp.get("name"),
        ):
            if val is not None and str(val).strip():
                aliases.add(_norm_token(str(val)))
        for host in cp.get("localHostnames") or []:
            if host and str(host).strip():
                aliases.add(_norm_token(str(host)))
        tunnel = (cp.get("tunnelState") or "").lower()
        transport = (cp.get("transportType") or "").lower()
        connected = tunnel in ("connected", "available") or (tunnel == "" and transport in ("wired", "localnetwork"))
        parsed.append(
            {
                "canonical_device_id": str(udid),
                "identifier": str(d.get("identifier") or udid),
                "aliases": aliases,
                "connected": connected,
                "boot_meta": {
                    "booted_at": dp.get("bootedAt") or dp.get("bootTime"),
                    "uptime": dp.get("uptime"),
                },
                "raw": d,
            }
        )
    return parsed, raw_text, p.stdout


def _resolve_ios_target(runner, env, target: str, exclusions: dict) -> dict:
    devices, _raw_json, _stdout = _list_ios_devices(runner, env)
    needle = _norm_token(target)
    matches = [d for d in devices if needle in d["aliases"] and d["connected"]]
    if len(matches) != 1:
        raise SmokeBlocked("iOS target does not uniquely match one connected physical device")
    dev = matches[0]
    if dev["aliases"] & exclusions["all_tokens"]:
        raise SmokeBlocked("target iOS device matches local exclusion list")
    return dev


# --- Locks & Per-Device Font-Scale Lease ---


def _device_cache_dir(home: Path, sub: str) -> Path:
    d = home / ".cache/todayweather-mobile-smoke" / sub
    d.mkdir(parents=True, exist_ok=True)
    return d


def _device_lock_path(home: Path, canonical_device_id: str) -> Path:
    return _device_cache_dir(home, "device-locks") / f"{_sha256_text(canonical_device_id)}.lock"


def _device_lease_path(home: Path, canonical_device_id: str) -> Path:
    return _device_cache_dir(home, "device-leases") / f"{_sha256_text(canonical_device_id)}.json"


@contextmanager
def _acquire_locks(home: Path, out_platform_dir: Path, resource_key: str, canonical_device_id: Optional[str], owned_files: list):
    out_platform_dir.mkdir(parents=True, exist_ok=True)
    res_lock = out_platform_dir / f".{resource_key}.lock"
    dev_lock = _device_lock_path(home, canonical_device_id) if canonical_device_id else None
    acquired = []
    try:
        for lp in [p for p in (res_lock, dev_lock) if p is not None]:
            try:
                _write_excl_json(lp, {"pid": os.getpid(), "acquired_at": _utc_now(), "resource": resource_key})
                acquired.append(lp)
            except SmokeBlocked as exc:
                raise SmokeBlocked(f"active lock held ({lp.name}); refusing concurrent execution") from exc
        for owned in owned_files:
            if os.path.lexists(str(owned)):
                raise SmokeBlocked(f"owned output already exists (use a fresh --out directory): {owned.name}")
        yield
    finally:
        for lp in reversed(acquired):
            try:
                lp.unlink()
            except OSError:
                pass


# --- DEX Parser (string_ids + BuildConfig static_values) ---


def _read_uleb128(buf: bytes, off: int) -> tuple:
    result = 0
    shift = 0
    while True:
        if off >= len(buf):
            raise SmokeBlocked("truncated ULEB128 in DEX")
        b = buf[off]
        off += 1
        result |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            return result, off
        shift += 7


def _decode_encoded_value(buf: bytes, off: int, strings: list) -> tuple:
    if off >= len(buf):
        raise SmokeBlocked("truncated DEX encoded_value")
    header = buf[off]
    off += 1
    vtype = header & 0x1F
    varg = (header >> 5) & 0x07
    if vtype == 0x1F:  # VALUE_BOOLEAN
        return bool(varg), off
    if vtype == 0x1E:  # VALUE_NULL
        return None, off
    size = varg + 1
    if vtype == 0x17:  # VALUE_STRING
        val = int.from_bytes(buf[off : off + size], "little", signed=False)
        off += size
        return (strings[val] if val < len(strings) else None), off
    if vtype in (0x00, 0x02, 0x03, 0x04, 0x06, 0x10, 0x11, 0x18, 0x19, 0x1A, 0x1B):
        val = int.from_bytes(buf[off : off + size], "little", signed=False)
        off += size
        return val, off
    raise SmokeBlocked(f"unsupported DEX encoded_value type: 0x{vtype:02x}")


def _decode_mutf8(raw: bytes) -> str:
    """Decode Android DEX Modified UTF-8 (0xC0 0x80 -> NUL, 3-byte surrogate pairs -> supplementary scalar)."""
    units = []
    i = 0
    n = len(raw)
    while i < n:
        b0 = raw[i]
        if b0 < 0x80:
            units.append(b0)
            i += 1
        elif (b0 & 0xE0) == 0xC0 and i + 1 < n:
            b1 = raw[i + 1]
            units.append(((b0 & 0x1F) << 6) | (b1 & 0x3F))
            i += 2
        elif (b0 & 0xF0) == 0xE0 and i + 2 < n:
            b1 = raw[i + 1]
            b2 = raw[i + 2]
            units.append(((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F))
            i += 3
        else:
            units.append(0xFFFD)
            i += 1
    out = []
    j = 0
    m = len(units)
    while j < m:
        u = units[j]
        if 0xD800 <= u <= 0xDBFF and j + 1 < m and 0xDC00 <= units[j + 1] <= 0xDFFF:
            cp = 0x10000 + ((u - 0xD800) << 10) + (units[j + 1] - 0xDC00)
            out.append(chr(cp))
            j += 2
        else:
            out.append(chr(u))
            j += 1
    return "".join(out)


def parse_dex_bytes(dex: bytes) -> tuple:
    """Return (all_strings: set[str], build_config_fields: dict | None) from one DEX buffer."""
    if len(dex) < 112 or not dex.startswith(b"dex\n"):
        raise SmokeBlocked("invalid DEX header")
    string_ids_size, string_ids_off = struct.unpack_from("<II", dex, 56)
    type_ids_size, type_ids_off = struct.unpack_from("<II", dex, 64)
    field_ids_size, field_ids_off = struct.unpack_from("<II", dex, 80)
    class_defs_size, class_defs_off = struct.unpack_from("<II", dex, 96)

    strings = []
    for i in range(string_ids_size):
        (sdata_off,) = struct.unpack_from("<I", dex, string_ids_off + i * 4)
        _utf16_len, pos = _read_uleb128(dex, sdata_off)
        end = dex.find(b"\x00", pos)
        if end < 0:
            raise SmokeBlocked("unterminated DEX string")
        strings.append(_decode_mutf8(dex[pos:end]))

    types = []
    for i in range(type_ids_size):
        (didx,) = struct.unpack_from("<I", dex, type_ids_off + i * 4)
        types.append(strings[didx])

    fields = []
    for i in range(field_ids_size):
        cidx, tidx, nidx = struct.unpack_from("<HHI", dex, field_ids_off + i * 8)
        fields.append((cidx, tidx, strings[nidx]))

    build_config = None
    target_desc = "Lnet/wizardfactory/todayweather/BuildConfig;"
    for i in range(class_defs_size):
        (
            cidx,
            _acc,
            _sup,
            _ifaces,
            _src,
            _ann,
            class_data_off,
            static_values_off,
        ) = struct.unpack_from("<IIIIIIII", dex, class_defs_off + i * 32)
        if cidx >= len(types) or types[cidx] != target_desc:
            continue
        if class_data_off == 0:
            build_config = {}
            break
        pos = class_data_off
        sf_size, pos = _read_uleb128(dex, pos)
        _if_size, pos = _read_uleb128(dex, pos)
        _dm_size, pos = _read_uleb128(dex, pos)
        _vm_size, pos = _read_uleb128(dex, pos)
        static_fields = []
        fidx = 0
        for _ in range(sf_size):
            diff, pos = _read_uleb128(dex, pos)
            _facc, pos = _read_uleb128(dex, pos)
            fidx += diff
            static_fields.append(fields[fidx])
        values = []
        if static_values_off != 0:
            arr_size, apos = _read_uleb128(dex, static_values_off)
            for _ in range(arr_size):
                v, apos = _decode_encoded_value(dex, apos, strings)
                values.append(v)
        bc = {}
        for idx, (_fcidx, ftidx, fname) in enumerate(static_fields):
            if idx < len(values):
                bc[fname] = values[idx]
            else:
                tdesc = types[ftidx] if ftidx < len(types) else ""
                if tdesc == "Z":
                    bc[fname] = False
                elif tdesc in ("B", "S", "C", "I", "J", "F", "D"):
                    bc[fname] = 0
                else:
                    bc[fname] = None
        build_config = bc
        break

    return set(strings), build_config


def parse_apk_dex(apk_path: Path) -> tuple:
    all_strings = set()
    build_config = None
    try:
        with zipfile.ZipFile(apk_path, "r") as zf:
            dex_names = sorted(n for n in zf.namelist() if re.fullmatch(r"classes\d*\.dex", n))
            if not dex_names:
                raise SmokeBlocked("APK contains no classes*.dex files")
            for name in dex_names:
                s, bc = parse_dex_bytes(zf.read(name))
                all_strings.update(s)
                if bc is not None:
                    build_config = bc
    except (zipfile.BadZipFile, OSError) as exc:
        raise SmokeBlocked(f"cannot read APK zip {apk_path}: {exc}") from exc
    return all_strings, build_config


# --- Deterministic iOS Bundle Tree SHA-256 ---


def compute_bundle_tree_sha256(app_dir: Path) -> str:
    if not app_dir.is_dir():
        raise SmokeBlocked(f"iOS .app directory not found: {app_dir}")
    entries = []
    for root, dirnames, filenames in os.walk(str(app_dir), followlinks=False):
        dirnames.sort()
        root_p = Path(root)
        for name in sorted(filenames):
            p = root_p / name
            rel = p.relative_to(app_dir).as_posix()
            try:
                st = os.lstat(str(p))
            except OSError as exc:
                raise SmokeBlocked(f"cannot stat bundle entry {rel}: {exc.strerror}") from exc
            mode = st.st_mode
            if stat.S_ISREG(mode):
                entries.append((rel, f"F\0{rel}\0{st.st_size}\0{_sha256_file(p)}\n"))
            elif stat.S_ISLNK(mode):
                entries.append((rel, f"L\0{rel}\0{os.readlink(str(p))}\n"))
            else:
                raise SmokeBlocked(f"unsupported special file in bundle: {rel}")
        # Also include directory symlinks (os.walk puts dir symlinks into dirnames when followlinks=False)
        for dname in list(dirnames):
            dp = root_p / dname
            try:
                st = os.lstat(str(dp))
            except OSError as exc:
                raise SmokeBlocked(f"cannot stat bundle dir {dname}: {exc.strerror}") from exc
            if stat.S_ISLNK(st.st_mode):
                rel = dp.relative_to(app_dir).as_posix()
                entries.append((rel, f"L\0{rel}\0{os.readlink(str(dp))}\n"))
                dirnames.remove(dname)
    entries.sort(key=lambda item: item[0])
    h = hashlib.sha256()
    for _, line in entries:
        h.update(line.encode("utf-8"))
    return h.hexdigest()


# --- Helper Utilities ---


def _find_aapt2(env: dict) -> str:
    found = shutil.which("aapt2", path=env.get("PATH"))
    if found:
        return found
    sdk = env.get("ANDROID_HOME") or env.get("ANDROID_SDK_ROOT") or str(Path.home() / "Library/Android/sdk")
    bt = Path(sdk) / "build-tools"
    if bt.is_dir():
        versions = sorted(bt.iterdir(), reverse=True)
        for v in versions:
            cand = v / "aapt2"
            if cand.is_file():
                return str(cand)
    return "aapt2"


def _unescape_java_prop(s: str) -> str:
    units = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n:
            nxt = s[i + 1]
            if nxt == "t":
                units.append(ord("\t"))
                i += 2
            elif nxt == "n":
                units.append(ord("\n"))
                i += 2
            elif nxt == "r":
                units.append(ord("\r"))
                i += 2
            elif nxt == "f":
                units.append(ord("\f"))
                i += 2
            elif nxt == "u":
                if i + 6 > n or not re.fullmatch(r"[0-9a-fA-F]{4}", s[i + 2 : i + 6]):
                    raise SmokeBlocked("malformed \\uXXXX unicode escape in properties file")
                units.append(int(s[i + 2 : i + 6], 16))
                i += 6
            else:
                units.append(ord(nxt))
                i += 2
        else:
            units.append(ord(ch))
            i += 1
    # Combine UTF-16 surrogate pairs from adjacent \uD800-\uDBFF \uDC00-\uDFFF escapes just like Java String
    out = []
    j = 0
    m = len(units)
    while j < m:
        u = units[j]
        if 0xD800 <= u <= 0xDBFF and j + 1 < m and 0xDC00 <= units[j + 1] <= 0xDFFF:
            cp = 0x10000 + ((u - 0xD800) << 10) + (units[j + 1] - 0xDC00)
            out.append(chr(cp))
            j += 2
        else:
            out.append(chr(u))
            j += 1
    return "".join(out)


def _parse_properties(path: Path) -> dict:
    """Parse a .properties file following Java Properties.load(InputStream) semantics."""
    try:
        raw_bytes = path.read_bytes()
    except OSError as exc:
        raise SmokeBlocked(f"cannot read properties file ({path.name}): {exc.strerror}") from exc
    text = raw_bytes.decode("iso-8859-1")
    # Java Properties.load ends lines ONLY at \r\n, \n, or \r (never \f or 0x85)
    lines = re.split(r"\r\n|\n|\r", text)
    props = {}
    i = 0
    n = len(lines)
    ws = " \t\f"
    while i < n:
        line = lines[i].lstrip(ws)
        i += 1
        if not line or line[0] in ("#", "!"):
            continue
        # Handle backslash line continuation (odd number of trailing backslashes)
        logical = line
        while True:
            bs = 0
            idx = len(logical) - 1
            while idx >= 0 and logical[idx] == "\\":
                bs += 1
                idx -= 1
            if bs % 2 == 1:
                logical = logical[:-1]
                if i < n:
                    logical += lines[i].lstrip(ws)
                    i += 1
                else:
                    break
            else:
                break
        # Split key and value on first unescaped '=', ':', or whitespace
        k_end = 0
        llen = len(logical)
        escaped = False
        while k_end < llen:
            c = logical[k_end]
            if escaped:
                escaped = False
                k_end += 1
                continue
            if c == "\\":
                escaped = True
                k_end += 1
                continue
            if c in ("=", ":") or c in ws:
                break
            k_end += 1
        key = _unescape_java_prop(logical[:k_end])
        v_start = k_end
        while v_start < llen and logical[v_start] in ws:
            v_start += 1
        if v_start < llen and logical[v_start] in ("=", ":"):
            v_start += 1
            while v_start < llen and logical[v_start] in ws:
                v_start += 1
        val = _unescape_java_prop(logical[v_start:])
        props[key] = val
    return props


def _read_ios_info_plist(app_dir: Path) -> dict:
    plist_path = app_dir / "Info.plist"
    try:
        with plist_path.open("rb") as f:
            info = plistlib.load(f)
    except Exception as exc:  # noqa: BLE001 - fixed error message so secret values are never echoed
        raise SmokeBlocked("Info.plist could not be read or parsed") from exc
    if not isinstance(info, dict):
        raise SmokeBlocked("Info.plist could not be read or parsed")
    return info


def _query_ios_app(runner, env, udid: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="tw-ios-app-") as td:
        jp = Path(td) / "apps.json"
        p = _run_cmd(
            runner,
            [
                "xcrun",
                "devicectl",
                "device",
                "info",
                "apps",
                "--device",
                udid,
                "--bundle-id",
                BUNDLE_ID,
                "--json-output",
                str(jp),
            ],
            env,
        )
        if p.returncode != 0:
            raise SmokeBlocked("devicectl device info apps failed")
        if jp.is_file():
            try:
                data = json.loads(jp.read_text(encoding="utf-8"))
            except ValueError as exc:
                raise SmokeBlocked("failed to parse devicectl info apps JSON") from exc
            apps = data.get("result", {}).get("apps", [])
            for a in apps:
                if a.get("bundleIdentifier") == BUNDLE_ID:
                    ver = str(a.get("version") or "").strip()
                    bld = str(a.get("bundleVersion") or "").strip()
                    url = str(a.get("url") or "").strip()
                    if not ver or not bld or not url:
                        raise SmokeBlocked("devicectl info apps missing required version, build, or url")
                    return {
                        "bundle_id": BUNDLE_ID,
                        "version": ver,
                        "build": bld,
                        "url": url,
                        "raw_stdout": p.stdout,
                    }
        raise SmokeBlocked(f"{BUNDLE_ID} is not installed on target iOS device")


def _android_pull_single_apk_sha256(runner, env, serial: str) -> str:
    p = _run_cmd(runner, ["adb", "-s", serial, "shell", "pm", "path", BUNDLE_ID], env)
    if p.returncode != 0:
        raise SmokeBlocked("adb shell pm path failed")
    paths = [ln.strip()[len("package:") :].strip() for ln in p.stdout.splitlines() if ln.strip().startswith("package:")]
    if len(paths) == 0:
        raise SmokeBlocked(f"{BUNDLE_ID} package path not found on Android device")
    if len(paths) > 1:
        raise SmokeBlocked("split APK installation unsupported; install a single APK")
    with tempfile.TemporaryDirectory(prefix="tw-apk-hash-") as td:
        local = Path(td) / "installed.apk"
        pp = _run_cmd(runner, ["adb", "-s", serial, "pull", paths[0], str(local)], env)
        if pp.returncode != 0 or not local.is_file():
            raise SmokeBlocked("failed to pull installed base.apk for SHA-256 verification")
        return _sha256_file(local)


def _android_read_boot_id(runner, env, serial: str) -> str:
    p = _run_cmd(runner, ["adb", "-s", serial, "shell", "cat", "/proc/sys/kernel/random/boot_id"], env)
    val = p.stdout.strip()
    if p.returncode != 0 or not val:
        raise SmokeBlocked("failed to read Android boot_id")
    return val


def _is_newer_cordova_claim(marker_val, adopted_generation: int) -> bool:
    """Return True iff marker_val is a complete schema-1 Cordova hand-back claim newer than adopted_generation."""
    if not marker_val:
        return False
    if isinstance(marker_val, str):
        try:
            obj = json.loads(marker_val)
        except ValueError:
            return False
    elif isinstance(marker_val, dict):
        obj = marker_val
    else:
        return False
    if not isinstance(obj, dict):
        return False
    if obj.get("schema") != 1 or obj.get("writer") != "cordova" or obj.get("complete") is not True:
        return False
    gen = obj.get("generation")
    if isinstance(gen, bool) or not isinstance(gen, int):
        return False
    return gen > adopted_generation


def _push_json_has_records(val) -> bool:
    if not val:
        return False
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
        except ValueError:
            return True
    elif isinstance(val, dict):
        parsed = val
    else:
        return True
    if not isinstance(parsed, dict):
        return True
    return bool(parsed.get("pushList") or parsed.get("records") or parsed.get("alarmList"))


def _extract_manifest_admob_app_id(xmltree: str) -> Optional[str]:
    """Extract android:value for meta-data android:name="com.google.android.gms.ads.APPLICATION_ID"."""
    lines = xmltree.splitlines()
    in_meta = False
    meta_indent = -1
    cur_name = None
    cur_val = None
    for raw in lines:
        stripped = raw.lstrip()
        indent = len(raw) - len(stripped)
        if stripped.startswith("E: "):
            if in_meta and cur_name == "com.google.android.gms.ads.APPLICATION_ID" and cur_val is not None:
                return cur_val
            if stripped.startswith("E: meta-data"):
                in_meta = True
                meta_indent = indent
                cur_name = None
                cur_val = None
            elif in_meta and indent <= meta_indent:
                in_meta = False
                cur_name = None
                cur_val = None
            continue
        if in_meta:
            if indent <= meta_indent and stripped:
                if cur_name == "com.google.android.gms.ads.APPLICATION_ID" and cur_val is not None:
                    return cur_val
                in_meta = False
                cur_name = None
                cur_val = None
                continue
            if "android:name" in stripped or ":name(" in stripped:
                m = re.search(r'="([^"]*)"', stripped)
                if m:
                    cur_name = m.group(1)
            elif "android:value" in stripped or ":value(" in stripped:
                m = re.search(r'="([^"]*)"', stripped)
                if m:
                    cur_val = m.group(1)
    if in_meta and cur_name == "com.google.android.gms.ads.APPLICATION_ID" and cur_val is not None:
        return cur_val
    return None


def _run_as_exists(runner, env, serial: str, kind: str, rel_path: str) -> Optional[bool]:
    """Return True iff `stat -L -c %F` confirms expected type ('-f' file or '-d' dir, dereferencing symlinks),
    False iff stat explicitly reports No such file or directory for rel_path, None on any other error/type.
    """
    quoted = shlex.quote(rel_path)
    p = _run_cmd(runner, ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "stat", "-L", "-c", "%F", quoted], env)
    if p.returncode == 0:
        out_l = (p.stdout or "").strip().lower()
        if kind == "-d":
            return True if out_l == "directory" else None
        if kind == "-f":
            return True if out_l in ("regular file", "regular empty file") else None
        return None
    combined = f"{p.stdout or ''}\n{p.stderr or ''}".lower()
    if (
        p.returncode == 1
        and "stat:" in combined
        and rel_path.lower() in combined
        and "no such file or directory" in combined
    ):
        return False
    return None


UNIT_SETTINGS_KEYS = (
    "temperatureUnit",
    "windSpeedUnit",
    "pressureUnit",
    "distanceUnit",
    "precipitationUnit",
    "airUnit",
)


def _is_finite_number(val) -> bool:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return False
    return val == val and val not in (float("inf"), float("-inf"))


def _is_valid_place_obj(p) -> bool:
    if not isinstance(p, dict):
        return False
    if not isinstance(p.get("currentPosition"), bool) or not isinstance(p.get("disable"), bool):
        return False
    for opt_s in ("name", "address", "country", "source", "photo"):
        v = p.get(opt_s)
        if v is not None and not isinstance(v, str):
            return False
    loc = p.get("location")
    if loc is not None:
        if not isinstance(loc, dict) or not _is_finite_number(loc.get("lat")) or not _is_finite_number(loc.get("long")):
            return False
    cord = p.get("cordova")
    if cord is not None and not isinstance(cord, dict):
        return False
    return True


def _is_int_in_range(val, lo: int, hi: int) -> bool:
    return isinstance(val, int) and not isinstance(val, bool) and lo <= val <= hi


def _is_valid_app_state_obj(st: dict, platform: str) -> bool:
    """Validate AppState JSON fields per platform decoder contract before trusting migration completion.

    Matches AppState.swift:296-384 (64-bit Swift Int; explicit null for handBackGeneration throws)
    and AppState.kt:1-160 (32-bit Kotlin Int for schemaVersion/placeIndex/handBackGeneration,
    64-bit Long for migratedAtMillis; absent or explicit null allowed for handBackGeneration).

    If the app's own decoder would reject the file as corrupt, the app re-runs Cordova migration
    on launch, so this returns False.
    """
    if not isinstance(st, dict):
        return False
    int_lo, int_hi = (INT32_MIN, INT32_MAX) if platform == "android" else (INT64_MIN, INT64_MAX)
    sv = st.get("schemaVersion")
    pi = st.get("placeIndex")
    if not _is_int_in_range(sv, int_lo, int_hi):
        return False
    if not _is_int_in_range(pi, int_lo, int_hi):
        return False
    places = st.get("places")
    if not isinstance(places, list) or not all(_is_valid_place_obj(p) for p in places):
        return False
    units = st.get("units")
    if not isinstance(units, dict):
        return False
    for uk in UNIT_SETTINGS_KEYS:
        if not isinstance(units.get(uk), str):
            return False
    settings = st.get("settings")
    if not isinstance(settings, dict):
        return False
    for sk in ("startupPage", "refreshInterval", "theme"):
        if not isinstance(settings.get(sk), str):
            return False
    if not isinstance(st.get("expandShortChart"), bool):
        return False
    extras = st.get("cordovaExtras")
    if not isinstance(extras, dict) or not all(isinstance(k, str) for k in extras.keys()):
        return False
    push = st.get("push")
    if not isinstance(push, dict):
        return False
    for opt_s in ("registrationId", "fcmToken"):
        val = push.get(opt_s)
        if val is not None and not isinstance(val, str):
            return False
    for req_s in ("type", "category"):
        if not isinstance(push.get(req_s), str):
            return False
    if not isinstance(push.get("needsAlertIntro"), bool):
        return False
    recs = push.get("records")
    if not isinstance(recs, list) or not all(isinstance(r, dict) for r in recs):
        return False
    return _is_valid_migration_obj(st.get("migration"), platform)


def _is_valid_migration_obj(mig, platform: str) -> bool:
    """Match AppState.swift:322-330 & AppState.kt:153-160 MigrationInfo decoding contract.

    Note: `source` is "" on a clean native install where no Cordova storage was present.
    On iOS (`AppState.swift:329`), `m["handBackGeneration"].map { try int($0, ...) }` accepts
    an omitted key but rejects an explicit JSON `null`. On Android (`AppState.kt:159`),
    `Int? = null` accepts omitted, explicit `null`, or a signed 32-bit integer.
    """
    if not isinstance(mig, dict):
        return False
    src = mig.get("source")
    ts = mig.get("migratedAtMillis")
    keys = mig.get("keys")
    if not isinstance(src, str) or not _is_int_in_range(ts, INT64_MIN, INT64_MAX):
        return False
    if not isinstance(keys, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in keys.items()):
        return False
    lsf = mig.get("localStorageFile")
    if lsf is not None and not isinstance(lsf, str):
        return False
    if platform == "ios":
        if "handBackGeneration" in mig:
            if not _is_int_in_range(mig["handBackGeneration"], INT64_MIN, INT64_MAX):
                return False
    else:
        hbg = mig.get("handBackGeneration")
        if hbg is not None and not _is_int_in_range(hbg, INT32_MIN, INT32_MAX):
            return False
    return True


def _inspect_android_push_state(runner, env, serial: str, debuggable: bool) -> dict:
    if not debuggable:
        return {
            "status": "NOT_RUN",
            "reason": "non-debuggable release build",
            "quiescent": False,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    pid_p = _run_cmd(runner, ["adb", "-s", serial, "shell", "pidof", BUNDLE_ID], env)
    if pid_p.returncode == 0:
        quiescent = not pid_p.stdout.strip()
    elif pid_p.returncode == 1 and not (pid_p.stderr or "").strip() and not (pid_p.stdout or "").strip():
        quiescent = True
    else:
        return {
            "status": "BLOCKED",
            "reason": "failed to query Android process quiescence via pidof",
            "quiescent": False,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }

    probe_p = _run_cmd(runner, ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "id"], env)
    if probe_p.returncode != 0:
        return {
            "status": "BLOCKED",
            "reason": "run-as failed for debuggable package",
            "quiescent": quiescent,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }

    has_state = _run_as_exists(runner, env, serial, "-f", "files/app_state.json")
    if has_state is None:
        return {
            "status": "BLOCKED",
            "reason": "failed to probe files/app_state.json via run-as",
            "quiescent": quiescent,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    app_state = None
    app_state_exists = bool(has_state)
    if app_state_exists:
        state_p = _run_cmd(runner, ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "cat", "files/app_state.json"], env)
        if state_p.returncode != 0:
            return {
                "status": "BLOCKED",
                "reason": "failed to read existing files/app_state.json",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        try:
            app_state = json.loads(state_p.stdout)
        except ValueError:
            return {
                "status": "BLOCKED",
                "reason": "unparseable app_state.json",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        if not isinstance(app_state, dict):
            return {
                "status": "BLOCKED",
                "reason": "invalid app_state.json root (expected JSON object)",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        push_raw = app_state.get("push")
        if push_raw is not None and not isinstance(push_raw, dict):
            return {
                "status": "BLOCKED",
                "reason": "invalid app_state.json push object",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        recs_raw = (push_raw or {}).get("records")
        if recs_raw is not None and not isinstance(recs_raw, list):
            return {
                "status": "BLOCKED",
                "reason": "invalid app_state.json push.records list",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }

    adopted_gen = 0
    if app_state is not None and isinstance(app_state.get("migration"), dict):
        g = app_state["migration"].get("handBackGeneration")
        if isinstance(g, int) and not isinstance(g, bool):
            adopted_gen = g

    # Inspect Cordova SharedPreferences suites (group.net.wizardfactory.todayweather & legacy suite)
    has_sp_dir = _run_as_exists(runner, env, serial, "-d", "shared_prefs")
    if has_sp_dir is None:
        return {
            "status": "BLOCKED",
            "reason": "failed to probe Android shared_prefs directory",
            "quiescent": quiescent,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    suite_files = set()
    if has_sp_dir:
        sp_p = _run_cmd(runner, ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "ls", "-1", "shared_prefs"], env)
        if sp_p.returncode != 0:
            return {
                "status": "BLOCKED",
                "reason": "failed to list Android shared_prefs directory",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        suite_files = set(ln.strip() for ln in sp_p.stdout.splitlines() if ln.strip())
    has_newer_handback = False
    has_suite_push_data = False
    has_suite_alarm_records = False
    # Android SharedPreferencesImpl prioritizes <name>.xml.bak over <name>.xml on loadFromDisk()
    for base_sf in (f"group.{BUNDLE_ID}.xml", f"{BUNDLE_ID}_preferences.xml"):
        bak_sf = f"{base_sf}.bak"
        if bak_sf in suite_files:
            sf = bak_sf
        elif base_sf in suite_files:
            sf = base_sf
        else:
            continue
        xml_p = _run_cmd(runner, ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "cat", f"shared_prefs/{sf}"], env)
        if xml_p.returncode != 0:
            return {
                "status": "BLOCKED",
                "reason": f"unreadable Android shared_prefs/{sf}",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        try:
            root = ET.fromstring(xml_p.stdout)
        except ET.ParseError:
            return {
                "status": "BLOCKED",
                "reason": f"unparseable Android shared_prefs/{sf}",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        for elem in root.findall("string"):
            k = elem.attrib.get("name", "")
            v = elem.text or ""
            if k == "_twHandBack" and _is_newer_cordova_claim(v, adopted_gen):
                has_newer_handback = True
            if k in ("pushData2", "pushData") and v:
                has_suite_push_data = True
                if _push_json_has_records(v):
                    has_suite_alarm_records = True

    # Check Cordova WebView localStorage (distinguish confirmed absence from read/exec error)
    wv1_exists = _run_as_exists(runner, env, serial, "-d", "app_webview/Default/Local Storage/leveldb")
    wv2_exists = _run_as_exists(runner, env, serial, "-f", "app_webview/Local Storage/https_localhost_0.localstorage")
    if wv1_exists is None or wv2_exists is None:
        return {
            "status": "BLOCKED",
            "reason": "failed to probe Android Cordova WebView storage",
            "quiescent": quiescent,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    has_cordova_webview = bool(wv2_exists)
    if wv1_exists:
        wv1 = _run_cmd(
            runner,
            ["adb", "-s", serial, "shell", "run-as", BUNDLE_ID, "ls", shlex.quote("app_webview/Default/Local Storage/leveldb")],
            env,
        )
        if wv1.returncode != 0:
            return {
                "status": "BLOCKED",
                "reason": "failed to list Android Cordova WebView leveldb directory",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        if wv1.stdout.strip():
            has_cordova_webview = True

    # Check WorkManager DB (+ WAL & SHM together!)
    has_pending_token_work = False
    wm_rel = None
    for cand_rel in ("no_backup/androidx.work.workdb", "databases/androidx.work.workdb"):
        ex = _run_as_exists(runner, env, serial, "-f", cand_rel)
        if ex is None:
            return {
                "status": "BLOCKED",
                "reason": f"failed to probe Android WorkManager DB {cand_rel}",
                "quiescent": quiescent,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }
        if ex:
            wm_rel = cand_rel
            break

    if wm_rel is not None:
        with tempfile.TemporaryDirectory(prefix="tw-wm-") as td:
            db_local = Path(td) / "androidx.work.workdb"
            main_p = _run_cmd(runner, ["adb", "-s", serial, "exec-out", "run-as", BUNDLE_ID, "cat", wm_rel], env, binary=True)
            if main_p.returncode != 0 or not main_p.stdout:
                return {
                    "status": "BLOCKED",
                    "reason": "unreadable WorkManager DB",
                    "quiescent": quiescent,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            db_local.write_bytes(main_p.stdout)
            for suffix in ("-wal", "-shm"):
                aux_exists = _run_as_exists(runner, env, serial, "-f", wm_rel + suffix)
                if aux_exists is None:
                    return {
                        "status": "BLOCKED",
                        "reason": f"failed to probe WorkManager {suffix}",
                        "quiescent": quiescent,
                        "clean_for_non_push": False,
                        "no_alarm_records": False,
                    }
                if aux_exists:
                    aux_p = _run_cmd(
                        runner,
                        ["adb", "-s", serial, "exec-out", "run-as", BUNDLE_ID, "cat", wm_rel + suffix],
                        env,
                        binary=True,
                    )
                    if aux_p.returncode != 0:
                        return {
                            "status": "BLOCKED",
                            "reason": f"WorkManager {suffix} exists but could not be copied",
                            "quiescent": quiescent,
                            "clean_for_non_push": False,
                            "no_alarm_records": False,
                        }
                    if aux_p.stdout:
                        (Path(td) / ("androidx.work.workdb" + suffix)).write_bytes(aux_p.stdout)
            try:
                conn = sqlite3.connect(str(db_local))
                try:
                    # AndroidX WorkManager 2.12.0 WorkTypeConverters:
                    # ENQUEUED=0, RUNNING=1, SUCCEEDED=2, FAILED=3, BLOCKED=4, CANCELLED=5
                    cur = conn.execute(
                        "SELECT COUNT(*) FROM WorkSpec s JOIN WorkName n ON s.id = n.work_spec_id "
                        "WHERE n.name = 'push-token' AND s.state IN (0, 1, 4)"
                    )
                    cnt = cur.fetchone()[0]
                    has_pending_token_work = cnt > 0
                finally:
                    conn.close()
            except sqlite3.Error:
                return {
                    "status": "BLOCKED",
                    "reason": "failed to query WorkManager SQLite DB",
                    "quiescent": quiescent,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }

    has_records = False
    has_fcm_token = False
    has_registration_id = False
    migration_done = False
    if app_state is not None:
        push = app_state.get("push") or {}
        records = push.get("records") or []
        has_records = len(records) > 0
        has_fcm_token = bool(push.get("fcmToken"))
        has_registration_id = bool(push.get("registrationId"))
        migration_done = _is_valid_app_state_obj(app_state, "android")

    migrated_state = app_state_exists and migration_done
    if migrated_state:
        clean_for_non_push = (
            not has_newer_handback
            and not has_records
            and not has_fcm_token
            and not has_registration_id
            and not has_pending_token_work
        )
        no_alarm_records = not has_newer_handback and not has_records
    else:
        clean_for_non_push = (
            not has_newer_handback
            and not has_records
            and not has_fcm_token
            and not has_registration_id
            and not has_suite_push_data
            and not has_cordova_webview
            and not has_pending_token_work
        )
        no_alarm_records = (
            not has_newer_handback
            and not has_records
            and not has_suite_alarm_records
            and not has_cordova_webview
        )

    return {
        "status": "PASS",
        "quiescent": quiescent,
        "app_state_exists": app_state_exists,
        "has_records": has_records,
        "has_fcm_token": has_fcm_token,
        "has_registration_id": has_registration_id,
        "has_newer_handback": has_newer_handback,
        "has_suite_push_data": has_suite_push_data,
        "has_cordova_webview": has_cordova_webview,
        "has_pending_token_work": has_pending_token_work,
        "clean_for_non_push": clean_for_non_push,
        "no_alarm_records": no_alarm_records,
    }


def _check_ios_unlocked(runner, env, udid: str) -> str:
    """Query structured devicectl lockState JSON and require explicit passcodeRequired == False."""
    with tempfile.TemporaryDirectory(prefix="tw-ios-lock-") as td:
        jp = Path(td) / "lock-state.json"
        p = _run_cmd(
            runner,
            ["xcrun", "devicectl", "device", "info", "lockState", "--device", udid, "--json-output", str(jp)],
            env,
        )
        if p.returncode != 0:
            raise SmokeBlocked("failed to read iOS lockState")
        if not jp.is_file():
            raise SmokeBlocked("devicectl device info lockState did not write JSON output")
        try:
            raw_json = jp.read_text(encoding="utf-8")
            payload = json.loads(raw_json)
        except (OSError, UnicodeDecodeError, ValueError) as exc:
            raise SmokeBlocked("failed to read or parse devicectl lockState JSON") from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("result"), dict):
        raise SmokeBlocked("unexpected devicectl lockState JSON structure")
    pr = payload["result"].get("passcodeRequired")
    if not isinstance(pr, bool):
        raise SmokeBlocked("devicectl lockState JSON missing boolean passcodeRequired")
    if pr is True:
        raise SmokeBlocked("iOS device is locked; unlock before proceeding")
    return raw_json


def _query_ios_processes(runner, env, udid: str) -> tuple:
    """Query iOS running processes via structured devicectl JSON; raises SmokeBlocked on any error or malformed schema."""
    with tempfile.TemporaryDirectory(prefix="tw-ios-procs-") as td:
        jp = Path(td) / "processes.json"
        p = _run_cmd(
            runner,
            ["xcrun", "devicectl", "device", "info", "processes", "--device", udid, "--json-output", str(jp)],
            env,
        )
        if p.returncode != 0:
            raise SmokeBlocked("devicectl device info processes failed")
        if not jp.is_file():
            raise SmokeBlocked("devicectl device info processes did not write JSON output")
        try:
            raw_json = jp.read_text(encoding="utf-8")
            payload = json.loads(raw_json)
        except (OSError, UnicodeDecodeError, ValueError) as exc:
            raise SmokeBlocked("failed to read or parse devicectl processes JSON") from exc
    if not isinstance(payload, dict):
        raise SmokeBlocked("unexpected devicectl processes JSON root")
    res = payload.get("result")
    if not isinstance(res, dict) or not isinstance(res.get("runningProcesses"), list):
        raise SmokeBlocked("unexpected devicectl processes JSON structure (missing result.runningProcesses)")
    tw_pids = []
    for entry in res["runningProcesses"]:
        if not isinstance(entry, dict):
            raise SmokeBlocked("unexpected process entry in devicectl processes JSON")
        exe = entry.get("executable")
        pid = entry.get("processIdentifier")
        if not isinstance(exe, str) or not exe.strip() or isinstance(pid, bool) or not isinstance(pid, int) or pid <= 0:
            raise SmokeBlocked("malformed executable or processIdentifier in devicectl processes JSON")
        if "TodayWeather.app/TodayWeather" in exe:
            tw_pids.append(pid)
    return tw_pids, p.stdout, raw_json


def _inspect_ios_push_state(runner, env, udid: str, is_release: bool) -> dict:
    if is_release:
        return {
            "status": "NOT_RUN",
            "reason": "non-debuggable release build",
            "quiescent": False,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    try:
        tw_pids, _proc_stdout, _proc_json = _query_ios_processes(runner, env, udid)
    except SmokeBlocked as exc:
        return {
            "status": "BLOCKED",
            "reason": str(exc),
            "quiescent": False,
            "app_group_checked": False,
            "clean_for_non_push": False,
            "no_alarm_records": False,
        }
    quiescent = len(tw_pids) == 0

    with tempfile.TemporaryDirectory(prefix="tw-ios-push-") as td:
        app_c = Path(td) / "app"
        grp_c = Path(td) / "group"
        app_c.mkdir()
        grp_c.mkdir()
        p_app = _run_cmd(
            runner,
            [
                "xcrun",
                "devicectl",
                "device",
                "copy",
                "from",
                "--device",
                udid,
                "--domain-type",
                "appDataContainer",
                "--domain-identifier",
                BUNDLE_ID,
                "--source",
                ".",
                "--destination",
                str(app_c),
            ],
            env,
        )
        p_grp = _run_cmd(
            runner,
            [
                "xcrun",
                "devicectl",
                "device",
                "copy",
                "from",
                "--device",
                udid,
                "--domain-type",
                "appGroupDataContainer",
                "--domain-identifier",
                f"group.{BUNDLE_ID}",
                "--source",
                ".",
                "--destination",
                str(grp_c),
            ],
            env,
        )
        if p_app.returncode != 0 or p_grp.returncode != 0:
            return {
                "status": "BLOCKED",
                "reason": "appDataContainer or appGroupDataContainer unreadable via devicectl",
                "quiescent": quiescent,
                "app_group_checked": p_grp.returncode == 0,
                "clean_for_non_push": False,
                "no_alarm_records": False,
            }

        has_records = False
        has_fcm_token = False
        has_registration_id = False
        has_queued_tokens = False
        has_handback_claim = False
        has_app_group_push_data = False
        has_app_group_alarm_records = False
        has_webkit_storage = False
        app_state_exists = False
        migration_done = False

        # Inspect exact AppStateStore.standardURL() path: Library/Application Support/TodayWeather/app_state.json
        adopted_gen = 0
        state_file = app_c / "Library/Application Support/TodayWeather/app_state.json"
        if os.path.lexists(str(state_file)):
            app_state_exists = True
            try:
                st = json.loads(state_file.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError, ValueError):
                return {
                    "status": "BLOCKED",
                    "reason": "unparseable iOS app_state.json",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            if not isinstance(st, dict):
                return {
                    "status": "BLOCKED",
                    "reason": "invalid iOS app_state.json root (expected JSON object)",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            push_raw = st.get("push")
            if push_raw is not None and not isinstance(push_raw, dict):
                return {
                    "status": "BLOCKED",
                    "reason": "invalid iOS app_state.json push object",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            push = push_raw or {}
            recs_raw = push.get("records")
            if recs_raw is not None and not isinstance(recs_raw, list):
                return {
                    "status": "BLOCKED",
                    "reason": "invalid iOS app_state.json push.records list",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            has_records = len(recs_raw or []) > 0
            has_fcm_token = bool(push.get("fcmToken"))
            has_registration_id = bool(push.get("registrationId"))
            mig = st.get("migration")
            migration_done = _is_valid_app_state_obj(st, "ios")
            if migration_done and isinstance(mig, dict):
                g = mig.get("handBackGeneration")
                if isinstance(g, int) and not isinstance(g, bool):
                    adopted_gen = g

        # Inspect PushTokenQueue (exact PushTokenQueue.standard() path: Library/Application Support/TodayWeather/push_tokens.json)
        qf = app_c / "Library/Application Support/TodayWeather/push_tokens.json"
        if os.path.lexists(str(qf)):
            try:
                qdata = json.loads(qf.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return {
                    "status": "BLOCKED",
                    "reason": "unreadable or invalid iOS PushTokenQueue",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            if isinstance(qdata, dict) and isinstance(qdata.get("tokens"), list):
                has_queued_tokens = len(qdata["tokens"]) > 0
            else:
                return {
                    "status": "BLOCKED",
                    "reason": "unexpected iOS PushTokenQueue JSON structure",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }

        # Inspect WebKit WebsiteData localStorage matching WebKitLocalStorage.swift:42-45
        # (Library/WebKit/WebsiteData AND Library/WebKit/<child>/WebsiteData)
        wk_base = app_c / "Library/WebKit"
        if wk_base.is_dir():
            wk_roots = [wk_base / "WebsiteData"]
            for child in sorted(wk_base.iterdir()):
                if child.name != "WebsiteData" and child.is_dir():
                    wk_roots.append(child / "WebsiteData")
            for wkr in wk_roots:
                if wkr.is_dir() and (
                    any(wkr.rglob("*localstorage*")) or any(wkr.rglob("localstorage.sqlite3"))
                ):
                    has_webkit_storage = True
                    break

        # Always inspect App Group plists for CordovaHandBack marker (_twHandBack) AND pushData2/pushData!
        for pf in grp_c.rglob("*.plist"):
            try:
                with pf.open("rb") as f:
                    pdata = plistlib.load(f)
            except Exception:  # noqa: BLE001
                return {
                    "status": "BLOCKED",
                    "reason": "unparseable App Group plist",
                    "quiescent": quiescent,
                    "app_group_checked": True,
                    "clean_for_non_push": False,
                    "no_alarm_records": False,
                }
            if isinstance(pdata, dict):
                for k, v in pdata.items():
                    if k == "_twHandBack" and _is_newer_cordova_claim(v, adopted_gen):
                        has_handback_claim = True
                    if k in ("pushData2", "pushData") and v:
                        has_app_group_push_data = True
                        if _push_json_has_records(v):
                            has_app_group_alarm_records = True

        migrated_state = app_state_exists and migration_done
        if migrated_state:
            clean_for_non_push = (
                not has_handback_claim
                and not has_records
                and not has_fcm_token
                and not has_registration_id
                and not has_queued_tokens
            )
            no_alarm_records = not has_handback_claim and not has_records
        else:
            clean_for_non_push = (
                not has_handback_claim
                and not has_records
                and not has_fcm_token
                and not has_registration_id
                and not has_app_group_push_data
                and not has_webkit_storage
                and not has_queued_tokens
            )
            no_alarm_records = (
                not has_handback_claim
                and not has_records
                and not has_app_group_alarm_records
                and not has_webkit_storage
            )

        return {
            "status": "PASS",
            "quiescent": quiescent,
            "app_group_checked": True,
            "app_state_exists": app_state_exists,
            "has_records": has_records,
            "has_fcm_token": has_fcm_token,
            "has_registration_id": has_registration_id,
            "has_queued_tokens": has_queued_tokens,
            "has_handback_claim": has_handback_claim,
            "has_app_group_push_data": has_app_group_push_data,
            "has_webkit_storage": has_webkit_storage,
            "clean_for_non_push": clean_for_non_push,
            "no_alarm_records": no_alarm_records,
        }


def _git_status_entries(runner, env, worktree: Path) -> tuple:
    p_top = _run_cmd(runner, ["git", "-C", str(worktree), "rev-parse", "--show-toplevel"], env)
    if p_top.returncode != 0 or not p_top.stdout.strip():
        raise SmokeBlocked(f"not a git worktree: {worktree}")
    top = Path(p_top.stdout.strip()).resolve()
    p_st = _run_cmd(
        runner,
        ["git", "-C", str(top), "-c", "status.showUntrackedFiles=all", "status", "--porcelain=v1", "-z"],
        env,
    )
    if p_st.returncode != 0:
        raise SmokeBlocked(f"git status failed in {top}")
    raw_tokens = p_st.stdout.split("\0")
    entries = []
    i = 0
    while i < len(raw_tokens):
        tok = raw_tokens[i]
        if not tok:
            i += 1
            continue
        if len(tok) >= 2 and (tok[0] in ("R", "C") or tok[1] in ("R", "C")) and i + 1 < len(raw_tokens):
            entries.append(f"{tok}\0{raw_tokens[i + 1]}")
            i += 2
        else:
            entries.append(tok)
            i += 1
    return top, entries


def _check_parent_accessible(parent: Path) -> None:
    try:
        st = os.stat(str(parent))
    except PermissionError as exc:
        raise SmokeBlocked(f"permission denied accessing directory: {parent}") from exc
    except FileNotFoundError:
        return
    except OSError as exc:
        raise SmokeBlocked(f"cannot access directory {parent}: {exc.strerror}") from exc
    if not stat.S_ISDIR(st.st_mode):
        return
    try:
        with os.scandir(str(parent)):
            pass
    except PermissionError as exc:
        raise SmokeBlocked(f"permission denied reading directory: {parent}") from exc
    except OSError as exc:
        raise SmokeBlocked(f"cannot read directory {parent}: {exc.strerror}") from exc


def _assert_path_absent_lstat(root_dir: Path, rel_path: str, label: str) -> None:
    # Verify every existing parent component along rel_path is accessible (catches EACCES!)
    cur = root_dir
    parts = Path(rel_path).parts
    _check_parent_accessible(cur)
    for part in parts[:-1]:
        cur = cur / part
        try:
            st = os.lstat(str(cur))
        except FileNotFoundError:
            return
        except PermissionError as exc:
            raise SmokeBlocked(f"permission denied inspecting parent {cur}") from exc
        except OSError as exc:
            raise SmokeBlocked(f"cannot inspect parent {cur}: {exc.strerror}") from exc
        if stat.S_ISLNK(st.st_mode):
            raise SmokeBlocked(f"symlinked intermediate directory in {label}: {cur}")
        _check_parent_accessible(cur)

    target = root_dir / rel_path
    try:
        os.lstat(str(target))
    except FileNotFoundError:
        return
    except PermissionError as exc:
        raise SmokeBlocked(f"permission denied inspecting {target}") from exc
    except OSError as exc:
        raise SmokeBlocked(f"cannot inspect {target}: {exc.strerror}") from exc
    raise SmokeFail(f"leftover private input present in {label}: {target}")


# --- Subcommand Handlers ---


def cmd_discover(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    out = Path(args.out)
    if args.platform in ("android", "both"):
        if exclusions["android_unmatchable"]:
            raise SmokeBlocked("Android-applicable exclusion entry lacks a host-matchable identifier")
        p = _run_cmd(runner, ["adb", "devices", "-l"], env)
        if p.returncode != 0:
            raise SmokeBlocked("adb devices -l failed")
        adir = out / "android"
        adir.mkdir(parents=True, exist_ok=True)
        (adir / "devices.txt").write_text(p.stdout, encoding="utf-8")
        for idx, d in enumerate(_parse_adb_devices(p.stdout), start=1):
            excl = bool(d["aliases"] & exclusions["all_tokens"])
            if excl:
                stdout.write(f"android\t#{idx}\tEXCLUDED (do not target)\n")
            elif d["canonical_device_id"] is None:
                stdout.write(f"android\t#{idx}\tUNSUPPORTED_NETWORK (host:port unsupported; do not target)\n")
            elif ANDROID_EMULATOR_RE.match(d["serial"]):
                stdout.write(f"android\t#{idx}\tEMULATOR (not a physical device; do not target)\n")
            else:
                stdout.write(f"android\t#{idx}\t{d['state']}\tinventory=android/devices.txt\n")
    if args.platform in ("ios", "both"):
        devices, raw_json, raw_stdout = _list_ios_devices(runner, env)
        idir = out / "ios"
        idir.mkdir(parents=True, exist_ok=True)
        (idir / "devices.json").write_text(raw_json, encoding="utf-8")
        (idir / "devices.txt").write_text(raw_stdout, encoding="utf-8")
        for idx, d in enumerate(devices, start=1):
            excl = bool(d["aliases"] & exclusions["all_tokens"])
            if excl:
                stdout.write(f"ios\t#{idx}\tEXCLUDED (do not target)\n")
            else:
                st = "connected" if d["connected"] else "disconnected"
                stdout.write(f"ios\t#{idx}\t{st}\tinventory=ios/devices.json\n")
    return EXIT_PASS


def cmd_install_ios(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    dev = _resolve_ios_target(runner, env, args.udid, exclusions)
    out_dir = Path(args.out) / "ios"
    receipt_path = out_dir / "install-receipt.json"
    with _acquire_locks(home, out_dir, "install-receipt", dev["canonical_device_id"], [receipt_path]):
        app_path = Path(args.app).resolve()
        info = _read_ios_info_plist(app_path)
        if info.get("CFBundleIdentifier") != BUNDLE_ID:
            raise SmokeFail("unexpected CFBundleIdentifier in iOS .app")
        tree_sha = compute_bundle_tree_sha256(app_path)
        with tempfile.TemporaryDirectory(prefix="tw-ios-inst-") as td:
            inst_json = Path(td) / "install.json"
            p = _run_cmd(
                runner,
                [
                    "xcrun",
                    "devicectl",
                    "device",
                    "install",
                    "app",
                    "--device",
                    dev["canonical_device_id"],
                    "--json-output",
                    str(inst_json),
                    str(app_path),
                ],
                env,
            )
            if p.returncode != 0 or not inst_json.is_file():
                raise SmokeBlocked("devicectl device install app failed")
            try:
                inst_payload = json.loads(inst_json.read_text(encoding="utf-8"))
            except ValueError as exc:
                raise SmokeBlocked("failed to parse devicectl install JSON") from exc
            outcome = (inst_payload.get("info") or {}).get("outcome") or inst_payload.get("outcome") or ""
            if outcome != "success":
                raise SmokeFail(f"devicectl install outcome was not success: {outcome}")
        live = _query_ios_app(runner, env, dev["canonical_device_id"])
        if live["version"] != str(info.get("CFBundleShortVersionString", "")) or live["build"] != str(
            info.get("CFBundleVersion", "")
        ):
            raise SmokeFail("post-install device version/build does not match .app Info.plist")
        receipt = {
            "receipt_kind": "tier-a",
            "outcome": "success",
            "canonical_device_id": dev["canonical_device_id"],
            "app_realpath": str(app_path),
            "app_tree_sha256": tree_sha,
            "bundle_id": BUNDLE_ID,
            "version": live["version"],
            "build": live["build"],
            "installed_url": live["url"],
            "devicectl_install": inst_payload,
            "recorded_at": _utc_now(),
        }
        _write_excl_json(receipt_path, receipt)
        stdout.write(f"IOS_INSTALL_RECEIPT_OK ({receipt_path})\n")
    return EXIT_PASS


def cmd_ios_tier_b_receipt(args, home, runner, env, stdout, _stderr) -> int:
    if not args.testflight_upload_attested or not args.testflight_install_attested:
        raise SmokeBlocked("both --testflight-upload-attested and --testflight-install-attested are required")
    if not HEX_40_RE.match(args.candidate_commit):
        raise SmokeBlocked("--candidate-commit must be a 40-character hex SHA")
    exclusions = load_exclusions(home, args.exclusions)
    dev = _resolve_ios_target(runner, env, args.udid, exclusions)
    out_dir = Path(args.out) / "ios"
    receipt_path = out_dir / "install-receipt.json"
    with _acquire_locks(home, out_dir, "install-receipt", dev["canonical_device_id"], [receipt_path]):
        archive_real = Path(os.path.realpath(args.archive))
        if not str(archive_real).endswith(".xcarchive") or not archive_real.is_dir():
            raise SmokeBlocked("--archive must resolve to an existing .xcarchive directory")
        app_real = Path(os.path.realpath(str(archive_real / "Products/Applications/TodayWeather.app")))
        if not app_real.is_dir():
            raise SmokeBlocked("TodayWeather.app not found inside archive Products/Applications/")
        info = _read_ios_info_plist(app_real)
        if info.get("CFBundleIdentifier") != BUNDLE_ID:
            raise SmokeFail("unexpected CFBundleIdentifier in archive .app")
        tree_sha = compute_bundle_tree_sha256(app_real)
        live = _query_ios_app(runner, env, dev["canonical_device_id"])
        if live["version"] != str(info.get("CFBundleShortVersionString", "")) or live["build"] != str(
            info.get("CFBundleVersion", "")
        ):
            raise SmokeFail("installed iOS version/build does not match archive .app Info.plist")
        receipt = {
            "receipt_kind": "tier-b",
            "canonical_device_id": dev["canonical_device_id"],
            "archive_realpath": str(archive_real),
            "app_realpath": str(app_real),
            "app_tree_sha256": tree_sha,
            "bundle_id": BUNDLE_ID,
            "version": live["version"],
            "build": live["build"],
            "candidate_commit": args.candidate_commit.lower(),
            "installed_url": live["url"],
            "testflight_upload_attested": True,
            "testflight_install_attested": True,
            "recorded_at": _utc_now(),
        }
        _write_excl_json(receipt_path, receipt)
        stdout.write(f"IOS_TIER_B_RECEIPT_OK ({receipt_path})\n")
    return EXIT_PASS


def cmd_doctor(args, home, runner, env, stdout, _stderr) -> int:
    if args.tier == "tier-a-ads" and not args.push_scope:
        raise SmokeBlocked("--push-scope {ad-only,push} is required for --tier tier-a-ads")
    if args.tier != "tier-a-ads" and args.push_scope:
        raise SmokeBlocked("--push-scope is only valid for --tier tier-a-ads")
    exclusions = load_exclusions(home, args.exclusions)
    out_dir = Path(args.out) / args.platform

    if args.platform == "android":
        if not args.serial:
            raise SmokeBlocked("--serial is required for --platform android")
        dev = _resolve_android_target(runner, env, args.serial, exclusions)
        owned = [
            out_dir / n
            for n in (
                "baseline.json",
                "push-state.json",
                "private-dirs.json",
                "worktrees-baseline.json",
                "doctor.txt",
                "os-version.txt",
                "package-dump.txt",
                "font-scale-before.txt",
                "wm-size.txt",
                "run-start-time.txt",
                "boot-id-before.txt",
            )
        ]
    else:
        if not args.udid:
            raise SmokeBlocked("--udid is required for --platform ios")
        dev = _resolve_ios_target(runner, env, args.udid, exclusions)
        owned = [
            out_dir / n
            for n in (
                "baseline.json",
                "push-state.json",
                "private-dirs.json",
                "worktrees-baseline.json",
                "doctor.txt",
                "lock-state.txt",
                "crash-files-before.txt",
                "crash-files-before.json",
            )
        ]

    with _acquire_locks(home, out_dir, "doctor", dev["canonical_device_id"], owned):
        allowed_pre_doctor = {
            "devices.txt",
            "devices.json",
            "baseline-before-upgrade.txt",
            "install-receipt.json",
            ".doctor.lock",
        }
        for existing in out_dir.iterdir():
            if existing.name not in allowed_pre_doctor:
                raise SmokeBlocked(f"unexpected pre-existing file in --out/{args.platform}: {existing.name}; use a fresh --out directory")

        pre_upgrade_sha = None
        if args.tier == "tier-b":
            pre_path = out_dir / "baseline-before-upgrade.txt"
            if not pre_path.is_file() or pre_path.stat().st_size == 0:
                raise SmokeBlocked(f"Tier B requires non-empty pre-upgrade baseline ({pre_path.name})")
            pre_upgrade_sha = _sha256_file(pre_path)

        run_id = str(uuid.uuid4())
        worktrees = [Path(w) for w in (args.worktree or ["."])]
        wt_snaps = {}
        for wt in worktrees:
            top, entries = _git_status_entries(runner, env, wt)
            wt_snaps[str(top)] = entries

        if args.platform == "android":
            lease_path = _device_lease_path(home, dev["canonical_device_id"])
            if os.path.lexists(str(lease_path)):
                raise SmokeBlocked("active per-device font_scale lease exists; restore the prior run first")

            boot_before = _android_read_boot_id(runner, env, dev["serial"])
            p_os = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "getprop", "ro.build.version.release"], env)
            if p_os.returncode != 0:
                raise SmokeBlocked("failed to read Android OS version")
            p_pkg = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "dumpsys", "package", BUNDLE_ID], env)
            if p_pkg.returncode != 0:
                raise SmokeBlocked("failed to dump Android package metadata")
            doc_lines = [
                ln for ln in p_pkg.stdout.splitlines() if re.search(r"versionCode|versionName|flags=|lastUpdateTime", ln)
            ]
            if not doc_lines:
                raise SmokeBlocked(f"{BUNDLE_ID} metadata not found on device")
            vc_m = re.search(r"versionCode=(\d+)", p_pkg.stdout)
            vn_m = re.search(r"versionName=([^\s]+)", p_pkg.stdout)
            inst_build = vc_m.group(1) if vc_m else ""
            inst_version = vn_m.group(1) if vn_m else ""
            if not inst_version or not inst_build:
                raise SmokeBlocked(f"failed to parse versionName/versionCode for {BUNDLE_ID}")
            inst_debuggable = "DEBUGGABLE" in p_pkg.stdout

            if args.expect_version and inst_version != args.expect_version:
                raise SmokeFail(f"versionName mismatch: expected={args.expect_version} actual={inst_version}")
            if args.expect_build and inst_build != args.expect_build:
                raise SmokeFail(f"versionCode mismatch: expected={args.expect_build} actual={inst_build}")
            if args.expect_debuggable is not None:
                exp_dbg = args.expect_debuggable == "true"
                if inst_debuggable != exp_dbg:
                    raise SmokeFail(f"debuggable mismatch: expected={exp_dbg} actual={inst_debuggable}")

            p_fs = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "settings", "get", "system", "font_scale"], env)
            if p_fs.returncode != 0:
                raise SmokeBlocked("failed to read Android font_scale")
            fs_val = p_fs.stdout.strip()
            if fs_val != "null":
                if not FONT_SCALE_RE.match(fs_val):
                    raise SmokeBlocked(f"invalid Android font_scale baseline: {fs_val}")
                try:
                    dval = Decimal(fs_val)
                except InvalidOperation as exc:
                    raise SmokeBlocked(f"invalid decimal font_scale: {fs_val}") from exc
                if not (Decimal("0") < dval <= Decimal("5.0")):
                    raise SmokeBlocked(f"font_scale out of supported range (0, 5.0]: {fs_val}")

            p_wm = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "wm", "size"], env)
            if p_wm.returncode != 0:
                raise SmokeBlocked("failed to read Android wm size")
            p_ts = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", 'date "+%m-%d %H:%M:%S.000"'], env)
            run_ts = p_ts.stdout.replace("\r", "").strip()
            if p_ts.returncode != 0 or not run_ts:
                raise SmokeBlocked("failed to read Android device clock")
            boot_after = _android_read_boot_id(runner, env, dev["serial"])
            if boot_after != boot_before:
                raise SmokeBlocked("Android device rebooted during doctor baseline capture")

            push_state = _inspect_android_push_state(runner, env, dev["serial"], inst_debuggable)
            push_state["run_id"] = run_id

            _write_excl_text(out_dir / "os-version.txt", p_os.stdout)
            _write_excl_text(out_dir / "package-dump.txt", p_pkg.stdout)
            _write_excl_text(out_dir / "doctor.txt", "\n".join(doc_lines[:10]) + "\n")
            _write_excl_text(out_dir / "font-scale-before.txt", fs_val + "\n")
            _write_excl_text(out_dir / "wm-size.txt", p_wm.stdout)
            _write_excl_text(out_dir / "run-start-time.txt", run_ts + "\n")
            _write_excl_text(out_dir / "boot-id-before.txt", boot_before + "\n")
            _write_excl_json(out_dir / "push-state.json", push_state)
            baseline = {
                "run_id": run_id,
                "platform": "android",
                "canonical_device_id": dev["canonical_device_id"],
                "tier": args.tier,
                "push_scope": args.push_scope,
                "installed_version": inst_version,
                "installed_build": inst_build,
                "installed_debuggable": inst_debuggable,
                "font_scale_before": fs_val,
                "boot_id": boot_before,
                "run_start_time": run_ts,
                "baseline_before_upgrade_sha256": pre_upgrade_sha,
                "recorded_at": _utc_now(),
            }
        else:
            lock_raw_json = _check_ios_unlocked(runner, env, dev["canonical_device_id"])
            live_app = _query_ios_app(runner, env, dev["canonical_device_id"])
            if args.expect_version and live_app["version"] != args.expect_version:
                raise SmokeFail(f"iOS version mismatch: expected={args.expect_version} actual={live_app['version']}")
            if args.expect_build and live_app["build"] != args.expect_build:
                raise SmokeFail(f"iOS build mismatch: expected={args.expect_build} actual={live_app['build']}")
            crash_raw_json, crash_raw_txt, _crash_names = _query_ios_crash_files(runner, env, dev["canonical_device_id"])
            push_state = _inspect_ios_push_state(runner, env, dev["canonical_device_id"], args.tier == "tier-b")
            push_state["run_id"] = run_id

            _write_excl_text(out_dir / "lock-state.txt", lock_raw_json)
            _write_excl_text(out_dir / "doctor.txt", live_app["raw_stdout"])
            _write_excl_text(out_dir / "crash-files-before.txt", crash_raw_txt)
            _write_excl_text(out_dir / "crash-files-before.json", crash_raw_json)
            _write_excl_json(out_dir / "push-state.json", push_state)
            baseline = {
                "run_id": run_id,
                "platform": "ios",
                "canonical_device_id": dev["canonical_device_id"],
                "tier": args.tier,
                "push_scope": args.push_scope,
                "installed_version": live_app["version"],
                "installed_build": live_app["build"],
                "installed_url": live_app["url"],
                "boot_meta": dev["boot_meta"],
                "baseline_before_upgrade_sha256": pre_upgrade_sha,
                "recorded_at": _utc_now(),
            }

        _write_excl_json(
            out_dir / "private-dirs.json",
            {"run_id": run_id, "private_dirs": [str(Path(d)) for d in (args.private_dir or [])]},
        )
        _write_excl_json(
            out_dir / "worktrees-baseline.json",
            {"run_id": run_id, "recorded_at": _utc_now(), "worktrees": wt_snaps},
        )
        _write_excl_json(out_dir / "baseline.json", baseline)
        if args.tier in ("tier-a-core", "tier-a-ads") and push_state.get("status") != "PASS":
            raise SmokeBlocked(f"doctor Debug push-state inspection blocked: {push_state.get('reason')}")
        stdout.write(f"DOCTOR_OK ({args.platform}, run_id={run_id})\n")
    return EXIT_PASS


def cmd_build_inputs(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    out_dir = Path(args.out) / args.platform
    baseline = _read_json(out_dir / "baseline.json", "baseline.json")

    if args.platform == "android":
        if not args.serial or not args.apk or not args.private_props:
            raise SmokeBlocked("Android build-inputs requires --serial, --apk, and --private-props")
        dev = _resolve_android_target(runner, env, args.serial, exclusions)
    else:
        if not args.udid or not args.app or not args.install_receipt:
            raise SmokeBlocked("iOS build-inputs requires --udid, --app, and --install-receipt")
        dev = _resolve_ios_target(runner, env, args.udid, exclusions)

    if baseline.get("canonical_device_id") != dev["canonical_device_id"]:
        raise SmokeBlocked("device does not match baseline.json canonical_device_id")

    tier = baseline["tier"]
    push_scope = baseline.get("push_scope")
    run_id = baseline["run_id"]
    owned = [out_dir / "build-inputs.json", out_dir / "build-inputs.txt"]

    with _acquire_locks(home, out_dir, "build-inputs", dev["canonical_device_id"], owned):
        push_handling = None
        if tier == "tier-a-ads" and push_scope == "ad-only":
            if args.push_isolated and args.accept_bounded_test_push:
                raise SmokeBlocked("choose either --push-isolated or --accept-bounded-test-push, not both")
            if args.push_isolated:
                push_handling = "push-isolated: operator-attested"
            elif args.accept_bounded_test_push:
                push_handling = "bounded-test-push: operator-accepted"
            else:
                raise SmokeBlocked("tier-a-ads ad-only requires --push-isolated or --accept-bounded-test-push")

        report_lines = [f"platform={args.platform}", f"tier={tier}", f"push_scope={push_scope or 'none'}"]
        if push_handling:
            report_lines.append(f"push_handling={push_handling}")
        if args.ios_notifications_ungranted:
            report_lines.append("ios_notifications_ungranted=operator-attested")

        if args.platform == "android":
            apk_path = Path(args.apk).resolve()
            if not apk_path.is_file():
                raise SmokeBlocked(f"APK file not found: {apk_path}")
            apk_sha = _sha256_file(apk_path)
            installed_sha = _android_pull_single_apk_sha256(runner, env, dev["serial"])
            if apk_sha != installed_sha:
                raise SmokeFail("local --apk SHA-256 does not match installed base.apk on device")
            report_lines.append("installed_apk_sha256_match=true")

            aapt2 = _find_aapt2(env)
            p_badg = _run_cmd(runner, [aapt2, "dump", "badging", str(apk_path)], env)
            p_xml = _run_cmd(runner, [aapt2, "dump", "xmltree", "--file", "AndroidManifest.xml", str(apk_path)], env)
            p_res = _run_cmd(runner, [aapt2, "dump", "resources", str(apk_path)], env)
            if p_badg.returncode != 0 or p_xml.returncode != 0 or p_res.returncode != 0:
                raise SmokeBlocked("aapt2 inspection failed on APK")

            if f"name='{BUNDLE_ID}'" not in p_badg.stdout:
                raise SmokeFail("APK package name mismatch")
            b_vc = re.search(r"versionCode='(\d+)'", p_badg.stdout)
            b_vn = re.search(r"versionName='([^']+)'", p_badg.stdout)
            if not b_vc or not b_vn:
                raise SmokeBlocked("aapt2 badging missing versionCode or versionName")
            if b_vn.group(1) != baseline.get("installed_version") or b_vc.group(1) != baseline.get("installed_build"):
                raise SmokeBlocked("APK versionName/versionCode does not match doctor baseline.json")
            is_debuggable = "application-debuggable" in p_badg.stdout
            if tier in ("tier-a-core", "tier-a-ads") and not is_debuggable:
                raise SmokeFail("Tier A APK must be debuggable")
            if tier == "tier-b" and is_debuggable:
                raise SmokeFail("Tier B release APK must not be debuggable")
            report_lines.append(f"debuggable={str(is_debuggable).lower()}")

            has_google_app_id = "string/google_app_id" in p_res.stdout
            if tier == "tier-a-core" and has_google_app_id:
                raise SmokeFail("Firebase google_app_id must be absent in tier-a-core APK")
            if tier in ("tier-a-ads", "tier-b") and not has_google_app_id:
                raise SmokeFail(f"Firebase google_app_id must be present in {tier} APK")
            report_lines.append(f"google_services_present={str(has_google_app_id).lower()}")

            manifest_app_id = _extract_manifest_admob_app_id(p_xml.stdout)
            if manifest_app_id is None:
                raise SmokeFail("AndroidManifest.xml missing com.google.android.gms.ads.APPLICATION_ID meta-data")
            if tier in ("tier-a-core", "tier-a-ads"):
                if manifest_app_id != ANDROID_TEST_APP_ID:
                    raise SmokeFail("Tier A APK manifest must use Google sample AdMob App ID")
                report_lines.append("manifest_admob_app_id=google-test")
            else:
                if manifest_app_id.startswith(TEST_PUBLISHER) or not PROD_APP_ID_RE.fullmatch(manifest_app_id):
                    raise SmokeFail("Tier B APK manifest must contain a non-sample production AdMob App ID")
                report_lines.append("manifest_admob_app_id=production")

            props = _parse_properties(Path(args.private_props))
            expected_live = {}
            for key in ("TW_SERVER_URL", "TW_WEATHER_PHOTOS_URL", "TW_MAIL_TO", "TW_PLACES_API_KEY_ANDROID"):
                if tier in ("tier-a-core", "tier-a-ads"):
                    val = env[key] if key in env else props.get(key, "")
                else:
                    val = props.get(key, "")
                if key == "TW_SERVER_URL":
                    val = val.rstrip("/")
                if not val:
                    raise SmokeFail(f"required Android live input resolved empty: {key}")
                expected_live[key] = val

            dex_strings, bc = parse_apk_dex(apk_path)
            if tier in ("tier-a-core", "tier-a-ads"):
                if bc is None:
                    raise SmokeFail("Lnet/wizardfactory/todayweather/BuildConfig; missing in Debug APK DEX")
                if bc.get("BANNER_AD_UNIT") != ANDROID_TEST_BANNER:
                    raise SmokeFail("Debug BuildConfig.BANNER_AD_UNIT is not Google test banner unit")
                if bc.get("APP_OPEN_AD_UNIT") != ANDROID_TEST_APP_OPEN:
                    raise SmokeFail("Debug BuildConfig.APP_OPEN_AD_UNIT is not Google test App Open unit")
                if bc.get("RELEASE_ADS") is not False:
                    raise SmokeFail("Debug BuildConfig.RELEASE_ADS must be false")
                report_lines.append("buildconfig_test_ad_units=true")
                bc_map = {
                    "TW_SERVER_URL": "SERVER_URL",
                    "TW_WEATHER_PHOTOS_URL": "WEATHER_PHOTOS_URL",
                    "TW_MAIL_TO": "MAIL_TO",
                    "TW_PLACES_API_KEY_ANDROID": "PLACES_API_KEY",
                }
                for key, field_name in bc_map.items():
                    ok = bc.get(field_name) == expected_live[key]
                    report_lines.append(f"{key}_verified={str(ok).lower()}")
                    if not ok:
                        raise SmokeFail(f"Debug BuildConfig.{field_name} does not match expected {key}")
            else:
                if any(s.startswith(f"{TEST_PUBLISHER}/") for s in dex_strings):
                    raise SmokeFail("Tier B Release APK DEX contains Google sample ad unit string")
                for key, val in expected_live.items():
                    ok = val in dex_strings
                    report_lines.append(f"{key}_present_in_dex={str(ok).lower()}")
                    if not ok:
                        raise SmokeFail(f"Tier B Release APK DEX missing compiled {key}")
                if not args.release_chain_log:
                    raise SmokeBlocked("Tier B Android build-inputs requires --release-chain-log")
                try:
                    log_text = Path(args.release_chain_log).read_text(encoding="utf-8")
                except OSError as exc:
                    raise SmokeBlocked(f"cannot read --release-chain-log: {exc.strerror}") from exc
                if "release ad inputs: app ID, banner and App Open units set" not in log_text:
                    raise SmokeFail("release-chain-log missing checkReleaseAds success line")
                if f"APK SHA-256: {apk_sha}" not in log_text:
                    raise SmokeFail("release-chain-log APK SHA-256 does not match --apk")
                if re.search(r"^\s*FAIL\b", log_text, re.M):
                    raise SmokeFail("release-chain-log contains FAIL lines")
                report_lines.append("release_chain_log_verified=true")

            verdict = {
                "run_id": run_id,
                "platform": "android",
                "tier": tier,
                "push_scope": push_scope,
                "push_handling": push_handling,
                "status": "PASS",
                "installed_apk_sha256": installed_sha,
                "recorded_at": _utc_now(),
            }
        else:
            app_path = Path(os.path.realpath(args.app))
            info = _read_ios_info_plist(app_path)
            if info.get("CFBundleIdentifier") != BUNDLE_ID:
                raise SmokeFail("iOS Info.plist CFBundleIdentifier mismatch")
            for key in ("TWServerURL", "TWWeatherPhotosURL", "TWMailTo", "TWPlacesAPIKey"):
                val = info.get(key)
                ok = isinstance(val, str) and bool(val.strip())
                report_lines.append(f"{key}_present={str(ok).lower()}")
                if not ok:
                    raise SmokeFail(f"required iOS Info.plist key missing or empty: {key}")

            gplist = app_path / "GoogleService-Info.plist"
            if tier == "tier-a-core":
                if os.path.lexists(str(gplist)):
                    raise SmokeFail("GoogleService-Info.plist must be absent from tier-a-core .app")
                report_lines.append("google_service_plist_present=false")
            else:
                if not gplist.is_file():
                    raise SmokeFail(f"GoogleService-Info.plist must be present in {tier} .app")
                try:
                    with gplist.open("rb") as f:
                        gdata = plistlib.load(f)
                except Exception as exc:  # noqa: BLE001
                    raise SmokeBlocked("GoogleService-Info.plist could not be read or parsed") from exc
                if (
                    not isinstance(gdata, dict)
                    or gdata.get("BUNDLE_ID") != BUNDLE_ID
                    or not isinstance(gdata.get("GOOGLE_APP_ID"), str)
                    or not gdata.get("GOOGLE_APP_ID").strip()
                ):
                    raise SmokeFail("GoogleService-Info.plist BUNDLE_ID or GOOGLE_APP_ID invalid")
                report_lines.append("google_service_plist_present=true")

            if tier in ("tier-a-core", "tier-a-ads"):
                app_id = str(info.get("GADApplicationIdentifier") or "")
                banner = str(info.get("TWAdMobBannerUnit") or "")
                app_open = str(info.get("TWAdMobAppOpenUnit") or "")
                if not (
                    IOS_TEST_APP_ID_RE.fullmatch(app_id)
                    and IOS_TEST_UNIT_RE.fullmatch(banner)
                    and IOS_TEST_UNIT_RE.fullmatch(app_open)
                    and not app_id.endswith("~0000000000")
                    and not banner.endswith("/0000000000")
                    and not app_open.endswith("/0000000000")
                ):
                    raise SmokeFail("Tier A iOS .app must use Google test publisher AdMob IDs (3940256099942544)")
                report_lines.append("ios_ad_units=google-test")
            else:
                repo_root = Path(__file__).resolve().parents[4]
                checker = repo_root / "ios/tools/ads/check_release.py"
                if not checker.is_file() or not os.access(str(checker), os.R_OK):
                    raise SmokeBlocked(f"iOS release ad checker missing or unreadable: {checker}")
                p_chk = _run_cmd(runner, [sys.executable, str(checker), str(app_path)], env)
                if p_chk.returncode != 0:
                    raise SmokeFail("ios/tools/ads/check_release.py failed on .app")
                report_lines.append("ios_ad_units=production-verified")

            receipt = _read_json(Path(args.install_receipt), "install-receipt")
            live_app = _query_ios_app(runner, env, dev["canonical_device_id"])
            if (
                live_app["version"] != baseline.get("installed_version")
                or live_app["build"] != baseline.get("installed_build")
                or live_app["url"] != baseline.get("installed_url")
            ):
                raise SmokeBlocked("installed iOS app changed since doctor baseline.json")
            if live_app["version"] != str(info.get("CFBundleShortVersionString", "")) or live_app["build"] != str(
                info.get("CFBundleVersion", "")
            ):
                raise SmokeFail("installed iOS version/build does not match .app Info.plist")
            live_tree_sha = compute_bundle_tree_sha256(app_path)
            if receipt.get("canonical_device_id") != dev["canonical_device_id"]:
                raise SmokeBlocked("install-receipt canonical_device_id does not match target device")
            if receipt.get("bundle_id") != BUNDLE_ID:
                raise SmokeFail("install-receipt bundle_id mismatch")
            if receipt.get("app_tree_sha256") != live_tree_sha:
                raise SmokeFail("install-receipt app_tree_sha256 does not match live .app contents")
            if receipt.get("installed_url") != live_app["url"]:
                raise SmokeFail("install-receipt installed_url does not match live device install url")
            if receipt.get("version") != live_app["version"] or receipt.get("build") != live_app["build"]:
                raise SmokeFail("install-receipt version/build does not match live device")

            if tier in ("tier-a-core", "tier-a-ads"):
                if receipt.get("receipt_kind") != "tier-a" or receipt.get("outcome") != "success":
                    raise SmokeBlocked("Tier A requires a successful install-ios receipt (receipt_kind=tier-a)")
                report_lines.append("artifact_device_binding=install-ios-tree-sha256")
            else:
                if receipt.get("receipt_kind") != "tier-b":
                    raise SmokeBlocked("Tier B requires an ios-tier-b-receipt (receipt_kind=tier-b)")
                arch_real = receipt.get("archive_realpath") or ""
                expected_app_real = os.path.realpath(str(Path(arch_real) / "Products/Applications/TodayWeather.app"))
                if str(app_path) != receipt.get("app_realpath") or receipt.get("app_realpath") != expected_app_real:
                    raise SmokeFail("Tier B --app path does not match archive Products/Applications/TodayWeather.app")
                if not HEX_40_RE.match(str(receipt.get("candidate_commit") or "")):
                    raise SmokeFail("Tier B receipt candidate_commit invalid")
                if not (receipt.get("testflight_upload_attested") is True and receipt.get("testflight_install_attested") is True):
                    raise SmokeBlocked("Tier B receipt missing upload/install attestations")
                report_lines.append("upload_and_testflight_install=operator-attested")
                report_lines.append("artifact_device_binding=tier-b-archive-tree-sha256")

            verdict = {
                "run_id": run_id,
                "platform": "ios",
                "tier": tier,
                "push_scope": push_scope,
                "push_handling": push_handling,
                "status": "PASS",
                "app_tree_sha256": live_tree_sha,
                "installed_url": live_app["url"],
                "installed_version": live_app["version"],
                "installed_build": live_app["build"],
                "recorded_at": _utc_now(),
            }

        _write_excl_text(out_dir / "build-inputs.txt", "\n".join(report_lines) + "\n")
        _write_excl_json(out_dir / "build-inputs.json", verdict)
        stdout.write(f"BUILD_INPUTS_OK ({args.platform}, tier={tier})\n")
    return EXIT_PASS


def cmd_launch(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    out_dir = Path(args.out) / args.platform
    baseline = _read_json(out_dir / "baseline.json", "baseline.json")
    bi = _read_json(out_dir / "build-inputs.json", "build-inputs.json")

    if args.platform == "android":
        if not args.serial:
            raise SmokeBlocked("--serial is required for --platform android")
        dev = _resolve_android_target(runner, env, args.serial, exclusions)
        owned = [out_dir / "launch.json", out_dir / "smk-01-launch.txt", out_dir / "smk-01-launch.png"]
    else:
        if not args.udid:
            raise SmokeBlocked("--udid is required for --platform ios")
        dev = _resolve_ios_target(runner, env, args.udid, exclusions)
        owned = [
            out_dir / "launch.json",
            out_dir / "smk-01-launch.txt",
            out_dir / "smk-01-launch.png",
            out_dir / "smk-01-process.txt",
        ]

    if baseline.get("canonical_device_id") != dev["canonical_device_id"]:
        raise SmokeBlocked("device does not match baseline.json")
    if (
        bi.get("run_id") != baseline.get("run_id")
        or bi.get("platform") != args.platform
        or bi.get("tier") != baseline.get("tier")
        or bi.get("status") != "PASS"
    ):
        raise SmokeBlocked("build-inputs.json missing, stale run_id/platform/tier, or not PASS")

    tier = baseline["tier"]
    push_scope = baseline.get("push_scope")
    run_id = baseline["run_id"]

    with _acquire_locks(home, out_dir, "launch", dev["canonical_device_id"], owned):
        if tier == "tier-b":
            pre_path = out_dir / "baseline-before-upgrade.txt"
            if not pre_path.is_file() or _sha256_file(pre_path) != baseline.get("baseline_before_upgrade_sha256"):
                raise SmokeBlocked("Tier B baseline-before-upgrade.txt missing or modified since doctor")

        if args.platform == "android":
            # Stop app FIRST for quiescent re-verification
            p_stop = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "am", "force-stop", BUNDLE_ID], env)
            if p_stop.returncode != 0:
                raise SmokeBlocked("adb shell am force-stop failed")
            live_sha = _android_pull_single_apk_sha256(runner, env, dev["serial"])
            if live_sha != bi.get("installed_apk_sha256"):
                raise SmokeBlocked("installed Android APK changed since build-inputs")

            live_ps = None
            if tier == "tier-a-core" or (tier == "tier-a-ads" and push_scope == "ad-only"):
                live_ps = _inspect_android_push_state(runner, env, dev["serial"], bool(baseline.get("installed_debuggable")))
                if live_ps.get("status") != "PASS":
                    raise SmokeBlocked(f"quiescent Android push-state check blocked: {live_ps.get('reason')}")
                if live_ps.get("quiescent") is not True:
                    raise SmokeBlocked("Android app process is not quiescent before push-state gate")
                if tier == "tier-a-core" and not live_ps.get("clean_for_non_push"):
                    raise SmokeBlocked("tier-a-core launch blocked: push-state is not clean_for_non_push")
                if tier == "tier-a-ads" and push_scope == "ad-only" and not live_ps.get("no_alarm_records"):
                    raise SmokeBlocked("tier-a-ads ad-only launch blocked: alarm records present")

            start_t = time.time()
            p_start = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "am", "start", "-W", "-n", ANDROID_MAIN_ACTIVITY], env)
            if p_start.returncode != 0:
                raise SmokeBlocked("adb shell am start failed")
            if "Status: ok" not in p_start.stdout or "LaunchState: COLD" not in p_start.stdout:
                raise SmokeFail("Android launch did not confirm Status: ok and LaunchState: COLD")
            if args.wait_seconds > 0:
                time.sleep(args.wait_seconds)
            p_cap = _run_cmd(runner, ["adb", "-s", dev["serial"], "exec-out", "screencap", "-p"], env, binary=True)
            if p_cap.returncode != 0 or not p_cap.stdout.startswith(b"\x89PNG\r\n\x1a\n"):
                raise SmokeBlocked("Android screencap failed or returned invalid PNG")
            _write_excl_text(out_dir / "smk-01-launch.txt", p_start.stdout)
            _write_excl_bytes(out_dir / "smk-01-launch.png", p_cap.stdout)
            if (out_dir / "smk-01-launch.png").stat().st_mtime + 1.0 < start_t:
                raise SmokeBlocked("captured PNG timestamp precedes launch")
            _write_excl_json(
                out_dir / "launch.json",
                {
                    "run_id": run_id,
                    "platform": "android",
                    "tier": tier,
                    "status": "PASS",
                    "installed_apk_sha256": live_sha,
                    "quiescent_push_state": live_ps,
                    "visual_inspection": "REQUIRED",
                    "recorded_at": _utc_now(),
                },
            )
        else:
            _check_ios_unlocked(runner, env, dev["canonical_device_id"])
            # Terminate running TodayWeather if active so push-state check is strictly quiescent
            tw_pids, _pre_proc_out, _pre_proc_json = _query_ios_processes(runner, env, dev["canonical_device_id"])
            for pid in tw_pids:
                p_term = _run_cmd(
                    runner,
                    [
                        "xcrun",
                        "devicectl",
                        "device",
                        "process",
                        "terminate",
                        "--device",
                        dev["canonical_device_id"],
                        "--pid",
                        str(pid),
                    ],
                    env,
                )
                if p_term.returncode != 0:
                    raise SmokeBlocked("failed to terminate running TodayWeather before quiescent push-state check")
            live_app = _query_ios_app(runner, env, dev["canonical_device_id"])
            if (
                live_app["url"] != bi.get("installed_url")
                or live_app["version"] != bi.get("installed_version")
                or live_app["build"] != bi.get("installed_build")
            ):
                raise SmokeBlocked("installed iOS app changed since build-inputs")

            live_ps = None
            if tier == "tier-a-core" or (tier == "tier-a-ads" and push_scope == "ad-only"):
                live_ps = _inspect_ios_push_state(runner, env, dev["canonical_device_id"], tier == "tier-b")
                if live_ps.get("status") != "PASS":
                    raise SmokeBlocked(f"quiescent iOS push-state check blocked: {live_ps.get('reason')}")
                if live_ps.get("quiescent") is not True:
                    raise SmokeBlocked("iOS TodayWeather process is not quiescent before push-state gate")
                if tier == "tier-a-core" and not live_ps.get("clean_for_non_push"):
                    raise SmokeBlocked("tier-a-core iOS launch blocked: push-state not clean_for_non_push")
                if tier == "tier-a-ads" and push_scope == "ad-only" and not live_ps.get("no_alarm_records"):
                    raise SmokeBlocked("tier-a-ads ad-only iOS launch blocked: alarm records present")

            p_l = _run_cmd(
                runner,
                [
                    "xcrun",
                    "devicectl",
                    "device",
                    "process",
                    "launch",
                    "--terminate-existing",
                    "--activate",
                    "--device",
                    dev["canonical_device_id"],
                    BUNDLE_ID,
                ],
                env,
            )
            if p_l.returncode != 0:
                raise SmokeBlocked("devicectl device process launch failed")
            if args.wait_seconds > 0:
                time.sleep(args.wait_seconds)
            png_path = out_dir / "smk-01-launch.png"
            with tempfile.TemporaryDirectory(prefix="tw-ios-png-") as td:
                tmp_png = Path(td) / "cap.png"
                p_cap = _run_cmd(
                    runner,
                    [
                        "xcrun",
                        "devicectl",
                        "device",
                        "capture",
                        "screenshot",
                        "--device",
                        dev["canonical_device_id"],
                        "--destination",
                        str(tmp_png),
                    ],
                    env,
                )
                if p_cap.returncode != 0 or not tmp_png.is_file():
                    raise SmokeBlocked("devicectl screenshot capture failed")
                png_bytes = tmp_png.read_bytes()
            if not png_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
                raise SmokeBlocked("captured iOS screenshot is not a valid PNG")
            post_pids, post_proc_stdout, _post_proc_json = _query_ios_processes(runner, env, dev["canonical_device_id"])
            if not post_pids:
                raise SmokeFail("TodayWeather process not observed after iOS launch")
            _write_excl_text(out_dir / "smk-01-launch.txt", p_l.stdout)
            _write_excl_bytes(png_path, png_bytes)
            _write_excl_text(out_dir / "smk-01-process.txt", post_proc_stdout)
            _write_excl_json(
                out_dir / "launch.json",
                {
                    "run_id": run_id,
                    "platform": "ios",
                    "tier": tier,
                    "status": "PASS",
                    "installed_url": live_app["url"],
                    "quiescent_push_state": live_ps,
                    "visual_inspection": "REQUIRED",
                    "recorded_at": _utc_now(),
                },
            )
        stdout.write(f"LAUNCH_OK ({args.platform}); VISUAL_INSPECTION_REQUIRED\n")
    return EXIT_PASS


def _scales_equal(a: str, b: str) -> bool:
    if a == "null" or b == "null":
        return a == b
    try:
        return Decimal(a) == Decimal(b)
    except InvalidOperation:
        return False


def cmd_font_scale(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    out_dir = Path(args.out) / "android"
    baseline = _read_json(out_dir / "baseline.json", "baseline.json")
    dev = _resolve_android_target(runner, env, args.serial, exclusions)
    if baseline.get("canonical_device_id") != dev["canonical_device_id"]:
        raise SmokeBlocked("device does not match baseline.json")
    run_id = baseline["run_id"]
    orig_scale = str(baseline["font_scale_before"])

    # Validate --set decimal BEFORE acquiring any lock or lease!
    if args.set_value is not None:
        if not FONT_SCALE_RE.match(args.set_value):
            raise SmokeBlocked(f"invalid --set font_scale value: {args.set_value}")
        try:
            dval = Decimal(args.set_value)
        except InvalidOperation as exc:
            raise SmokeBlocked(f"invalid --set decimal: {args.set_value}") from exc
        if not (Decimal("0") < dval <= Decimal("5.0")):
            raise SmokeBlocked(f"--set font_scale out of supported range (0, 5.0]: {args.set_value}")

    owned = [out_dir / f"font-scale-set-{args.phase}.json"] if args.set_value is not None else []
    lease_path = _device_lease_path(home, dev["canonical_device_id"])

    with _acquire_locks(home, out_dir, "font-scale", dev["canonical_device_id"], owned):
        existing_lease = _read_json(lease_path, "device lease") if os.path.lexists(str(lease_path)) else None
        if existing_lease is not None and existing_lease.get("run_id") != run_id:
            raise SmokeBlocked("another run holds the per-device font_scale lease")

        if args.set_value is not None:
            if existing_lease is None:
                _write_excl_json(
                    lease_path,
                    {
                        "run_id": run_id,
                        "out_dir": str(Path(args.out).resolve()),
                        "original_scale": orig_scale,
                        "pid": os.getpid(),
                        "acquired_at": _utc_now(),
                    },
                )
            p_put = _run_cmd(
                runner, ["adb", "-s", dev["serial"], "shell", "settings", "put", "system", "font_scale", args.set_value], env
            )
            if p_put.returncode != 0:
                raise SmokeBlocked("failed to set Android font_scale")
            p_get = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "settings", "get", "system", "font_scale"], env)
            if p_get.returncode != 0:
                raise SmokeBlocked("failed to re-read Android font_scale")
            actual = p_get.stdout.strip()
            ok = _scales_equal(actual, args.set_value)
            _write_excl_json(
                out_dir / f"font-scale-set-{args.phase}.json",
                {
                    "run_id": run_id,
                    "phase": args.phase,
                    "expected": args.set_value,
                    "actual": actual,
                    "status": "PASS" if ok else "FAIL",
                    "recorded_at": _utc_now(),
                },
            )
            if not ok:
                raise SmokeFail(f"font_scale set mismatch: expected={args.set_value} actual={actual}")
            stdout.write(f"FONT_SCALE_SET_OK ({args.phase}, {actual})\n")
            return EXIT_PASS

        # --restore: find next sequential attempt number
        attempt = 1
        while os.path.lexists(str(out_dir / f"font-scale-restore-{args.phase}-{attempt}.json")) or os.path.lexists(
            str(out_dir / f"font-scale-after-{args.phase}-{attempt}.txt")
        ):
            attempt += 1

        if existing_lease is not None:
            mode = "write-and-verify"
            if orig_scale == "null":
                p_w = _run_cmd(
                    runner, ["adb", "-s", dev["serial"], "shell", "settings", "delete", "system", "font_scale"], env
                )
            else:
                p_w = _run_cmd(
                    runner, ["adb", "-s", dev["serial"], "shell", "settings", "put", "system", "font_scale", orig_scale], env
                )
            if p_w.returncode != 0:
                raise SmokeBlocked("failed to restore Android font_scale")
        else:
            mode = "verify-only"

        p_get = _run_cmd(runner, ["adb", "-s", dev["serial"], "shell", "settings", "get", "system", "font_scale"], env)
        if p_get.returncode != 0:
            raise SmokeBlocked("failed to re-read Android font_scale after restore")
        actual = p_get.stdout.strip()
        ok = _scales_equal(actual, orig_scale)
        _write_excl_text(out_dir / f"font-scale-after-{args.phase}-{attempt}.txt", actual + "\n")
        _write_excl_json(
            out_dir / f"font-scale-restore-{args.phase}-{attempt}.json",
            {
                "run_id": run_id,
                "phase": args.phase,
                "attempt": attempt,
                "mode": mode,
                "expected": orig_scale,
                "actual": actual,
                "status": "PASS" if ok else "FAIL",
                "recorded_at": _utc_now(),
            },
        )
        if not ok:
            raise SmokeFail(f"font_scale restore mismatch: expected={orig_scale} actual={actual}")
        if existing_lease is not None:
            try:
                lease_path.unlink()
            except OSError as exc:
                raise SmokeBlocked(f"failed to release per-device lease: {exc.strerror}") from exc
        stdout.write(f"FONT_SCALE_RESTORE_OK ({args.phase}, attempt={attempt}, mode={mode})\n")
    return EXIT_PASS


def _parse_ios_crash_files_json(raw_json: str) -> set:
    try:
        payload = json.loads(raw_json)
    except ValueError as exc:
        raise SmokeBlocked("failed to parse devicectl systemCrashLogs JSON") from exc
    if not isinstance(payload, dict):
        raise SmokeBlocked("unexpected devicectl systemCrashLogs JSON root")
    res = payload.get("result")
    if not isinstance(res, dict) or not isinstance(res.get("files"), list):
        raise SmokeBlocked("unexpected devicectl systemCrashLogs JSON structure (missing result.files list)")
    names = set()
    for entry in res["files"]:
        if not isinstance(entry, dict):
            raise SmokeBlocked("unexpected file entry in devicectl systemCrashLogs JSON")
        raw_name = entry.get("name") or entry.get("relativePath")
        if not isinstance(raw_name, str) or not raw_name.strip():
            raise SmokeBlocked("missing name/relativePath in devicectl systemCrashLogs JSON entry")
        base = raw_name.strip().rsplit("/", 1)[-1]
        if IOS_IPS_RE.match(base):
            names.add(base)
    return names


def _read_ios_crash_files_json_file(path: Path, label: str) -> tuple:
    try:
        raw_json = path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise SmokeBlocked(f"missing {label} ({path.name})") from exc
    except (OSError, UnicodeDecodeError) as exc:
        raise SmokeBlocked(f"unreadable or invalid UTF-8 in {label} ({path.name})") from exc
    return raw_json, _parse_ios_crash_files_json(raw_json)


def _query_ios_crash_files(runner, env, udid: str) -> tuple:
    with tempfile.TemporaryDirectory(prefix="tw-ios-crash-") as td:
        jp = Path(td) / "crash-files.json"
        p = _run_cmd(
            runner,
            [
                "xcrun",
                "devicectl",
                "device",
                "info",
                "files",
                "--device",
                udid,
                "--domain-type",
                "systemCrashLogs",
                "--json-output",
                str(jp),
            ],
            env,
        )
        if p.returncode != 0:
            raise SmokeBlocked("failed to collect iOS systemCrashLogs")
        if not jp.is_file():
            raise SmokeBlocked("devicectl device info files did not write JSON output")
        raw_json, names = _read_ios_crash_files_json_file(jp, "devicectl systemCrashLogs JSON")
    return raw_json, p.stdout, names


def cmd_check_crashes(args, home, runner, env, stdout, _stderr) -> int:
    exclusions = load_exclusions(home, args.exclusions)
    out_dir = Path(args.out) / args.platform
    baseline = _read_json(out_dir / "baseline.json", "baseline.json")
    phase = args.phase

    if args.platform == "android":
        if not args.serial:
            raise SmokeBlocked("--serial is required for --platform android")
        dev = _resolve_android_target(runner, env, args.serial, exclusions)
        owned = [
            out_dir / f"crashes-{phase}.json",
            out_dir / f"crash-logcat-{phase}.txt",
            out_dir / f"events-logcat-{phase}.txt",
            out_dir / f"crash-matches-{phase}.txt",
            out_dir / f"anr-matches-{phase}.txt",
        ]
    else:
        if not args.udid:
            raise SmokeBlocked("--udid is required for --platform ios")
        dev = _resolve_ios_target(runner, env, args.udid, exclusions)
        owned = [
            out_dir / f"crashes-{phase}.json",
            out_dir / f"crash-files-after-{phase}.txt",
            out_dir / f"crash-files-after-{phase}.json",
            out_dir / f"new-app-crashes-{phase}.txt",
        ]

    if baseline.get("canonical_device_id") != dev["canonical_device_id"]:
        raise SmokeBlocked("device does not match baseline.json")
    run_id = baseline["run_id"]

    with _acquire_locks(home, out_dir, f"crashes-{phase}", dev["canonical_device_id"], owned):
        if args.platform == "android":
            if phase == "pre-reboot":
                lease_path = _device_lease_path(home, dev["canonical_device_id"])
                if os.path.lexists(str(lease_path)):
                    lrec = _read_json(lease_path, "device lease")
                    if lrec.get("run_id") == run_id:
                        raise SmokeFail("font_scale lease for this run is still active; restore font_scale before pre-reboot")
                boot_before = _android_read_boot_id(runner, env, dev["serial"])
                if boot_before != baseline.get("boot_id"):
                    raise SmokeBlocked("Android device rebooted before pre-reboot crash collection")
                ts = str(baseline.get("run_start_time") or "")
                if not ts:
                    raise SmokeBlocked("missing run_start_time in baseline.json")
                p_crash = _run_cmd(runner, ["adb", "-s", dev["serial"], "logcat", "-d", "-b", "crash", "-T", ts], env)
                p_ev = _run_cmd(runner, ["adb", "-s", dev["serial"], "logcat", "-d", "-b", "events", "-T", ts], env)
                if p_crash.returncode != 0 or p_ev.returncode != 0:
                    raise SmokeBlocked("failed to collect Android pre-reboot logcat")
                boot_after = _android_read_boot_id(runner, env, dev["serial"])
                if boot_after != boot_before:
                    raise SmokeBlocked("Android device rebooted during pre-reboot crash collection")
                boot_id_used = boot_before
            else:
                pre_rec = _read_json(out_dir / "crashes-pre-reboot.json", "crashes-pre-reboot.json")
                if pre_rec.get("run_id") != run_id or pre_rec.get("completed") is not True:
                    raise SmokeBlocked("completed pre-reboot crash receipt for this run_id is required before post-reboot")
                boot_before = _android_read_boot_id(runner, env, dev["serial"])
                if boot_before == pre_rec.get("boot_id"):
                    raise SmokeBlocked("Android device has not rebooted since pre-reboot crash collection")
                p_crash = _run_cmd(runner, ["adb", "-s", dev["serial"], "logcat", "-d", "-b", "crash"], env)
                p_ev = _run_cmd(runner, ["adb", "-s", dev["serial"], "logcat", "-d", "-b", "events"], env)
                if p_crash.returncode != 0 or p_ev.returncode != 0:
                    raise SmokeBlocked("failed to collect Android post-reboot logcat")
                boot_after = _android_read_boot_id(runner, env, dev["serial"])
                if boot_after != boot_before:
                    raise SmokeBlocked("Android device rebooted again during post-reboot crash collection")
                boot_id_used = boot_before

            crash_hits = [ln for ln in p_crash.stdout.splitlines() if BUNDLE_ID in ln]
            anr_hits = [ln for ln in p_ev.stdout.splitlines() if re.search(rf"am_anr.*{re.escape(BUNDLE_ID)}", ln)]
            _write_excl_text(out_dir / f"crash-logcat-{phase}.txt", p_crash.stdout)
            _write_excl_text(out_dir / f"events-logcat-{phase}.txt", p_ev.stdout)
            _write_excl_text(out_dir / f"crash-matches-{phase}.txt", "\n".join(crash_hits) + ("\n" if crash_hits else ""))
            _write_excl_text(out_dir / f"anr-matches-{phase}.txt", "\n".join(anr_hits) + ("\n" if anr_hits else ""))
            ok = not crash_hits and not anr_hits
            _write_excl_json(
                out_dir / f"crashes-{phase}.json",
                {
                    "run_id": run_id,
                    "platform": "android",
                    "phase": phase,
                    "boot_id": boot_id_used,
                    "completed": True,
                    "status": "PASS" if ok else "FAIL",
                    "crash_matches": len(crash_hits),
                    "anr_matches": len(anr_hits),
                    "recorded_at": _utc_now(),
                },
            )
            if not ok:
                raise SmokeFail(f"TodayWeather crash or ANR detected during Android {phase}")
            stdout.write(f"NO_APP_CRASH_OR_ANR_IN_LOGCAT ({phase})\n")
        else:
            reboot_verified = None
            if phase == "pre-reboot":
                prev_file = out_dir / "crash-files-before.json"
                _, prev_names = _read_ios_crash_files_json_file(prev_file, "iOS Doctor baseline crash-files-before.json")
            else:
                pre_rec = _read_json(out_dir / "crashes-pre-reboot.json", "crashes-pre-reboot.json")
                if pre_rec.get("run_id") != run_id or pre_rec.get("completed") is not True:
                    raise SmokeBlocked("completed iOS pre-reboot crash receipt for this run_id is required")
                prev_file = out_dir / "crash-files-after-pre-reboot.json"
                _, prev_names = _read_ios_crash_files_json_file(prev_file, "crash-files-after-pre-reboot.json")
                pre_boot = pre_rec.get("boot_meta") or {}
                cur_boot = dev.get("boot_meta") or {}
                pre_up = pre_boot.get("uptime")
                cur_up = cur_boot.get("uptime")
                if pre_boot.get("booted_at") and cur_boot.get("booted_at"):
                    if cur_boot["booted_at"] == pre_boot["booted_at"]:
                        raise SmokeBlocked("iOS device boot time unchanged; device has not rebooted")
                    reboot_verified = "devicectl-boot-time"
                elif (
                    isinstance(pre_up, (int, float))
                    and not isinstance(pre_up, bool)
                    and isinstance(cur_up, (int, float))
                    and not isinstance(cur_up, bool)
                    and cur_up < pre_up
                ):
                    reboot_verified = "devicectl-uptime-decrease"
                elif args.operator_attested_reboot:
                    reboot_verified = "operator-attested"
                else:
                    raise SmokeBlocked("iOS reboot could not be proved via devicectl; pass --operator-attested-reboot after rebooting")

            cur_raw_json, cur_raw_txt, cur_names = _query_ios_crash_files(runner, env, dev["canonical_device_id"])
            new_crashes = sorted(cur_names - prev_names)
            _write_excl_text(out_dir / f"crash-files-after-{phase}.txt", cur_raw_txt)
            _write_excl_text(out_dir / f"crash-files-after-{phase}.json", cur_raw_json)
            _write_excl_text(out_dir / f"new-app-crashes-{phase}.txt", "\n".join(new_crashes) + ("\n" if new_crashes else ""))
            ok = len(new_crashes) == 0
            _write_excl_json(
                out_dir / f"crashes-{phase}.json",
                {
                    "run_id": run_id,
                    "platform": "ios",
                    "phase": phase,
                    "completed": True,
                    "status": "PASS" if ok else "FAIL",
                    "new_crashes": new_crashes,
                    "boot_meta": dev.get("boot_meta"),
                    "reboot_verified": reboot_verified,
                    "recorded_at": _utc_now(),
                },
            )
            if not ok:
                raise SmokeFail(f"new TodayWeather/WeatherWidget iOS report(s) detected ({phase}): {', '.join(new_crashes)}")
            stdout.write(f"NO_NEW_TODAYWEATHER_IOS_CRASH ({phase})\n")
    return EXIT_PASS


def cmd_hygiene(args, _home, runner, env, stdout, _stderr) -> int:
    for raw_w in (args.worktree or ["."]):
        if "\x00" in str(raw_w):
            raise SmokeBlocked("invalid --worktree argument")
    for raw_e in (args.export or []):
        if "\x00" in str(raw_e):
            raise SmokeBlocked("invalid --export argument")
    for raw_p in (args.private_dir or []):
        if "\x00" in str(raw_p):
            raise SmokeBlocked("invalid --private-dir argument")
    worktrees = [Path(w) for w in (args.worktree or ["."])]
    exports = [Path(e) for e in (args.export or [])]
    private_dirs = [Path(p) for p in (args.private_dir or [])]

    # Load per-platform worktrees-baseline.json (earliest per top) and private-dirs.json when --out given
    wt_baselines = {}
    if args.out:
        if "\x00" in str(args.out):
            raise SmokeBlocked("invalid --out argument")
        out_root = Path(args.out)
        try:
            out_st = os.stat(str(out_root))
        except FileNotFoundError as exc:
            raise SmokeBlocked("--out directory not found") from exc
        except (OSError, ValueError) as exc:
            raise SmokeBlocked("cannot access --out directory") from exc
        if not stat.S_ISDIR(out_st.st_mode):
            raise SmokeBlocked("--out directory not found")

        # Explicitly traverse immediate platform subdirectories instead of Path.glob,
        # which silently swallows PermissionError on inaccessible directories/files.
        try:
            with os.scandir(str(out_root)) as it:
                dir_entries = sorted(list(it), key=lambda e: e.name)
        except OSError as exc:
            raise SmokeBlocked("cannot scan --out directory") from exc

        platform_dirs = []
        seen_names = set()
        for entry in dir_entries:
            seen_names.add(entry.name)
            sub = out_root / entry.name
            try:
                sub_st = os.stat(str(sub))
            except FileNotFoundError:
                if entry.name in ("android", "ios"):
                    raise SmokeBlocked("cannot access platform record directory in --out")
                continue
            except OSError as exc:
                raise SmokeBlocked("cannot access platform record directory in --out") from exc
            if stat.S_ISDIR(sub_st.st_mode):
                platform_dirs.append(sub)
        for known in ("android", "ios"):
            if known not in seen_names:
                sub = out_root / known
                try:
                    sub_st = os.stat(str(sub))
                except FileNotFoundError:
                    continue
                except OSError as exc:
                    raise SmokeBlocked("cannot access platform record directory in --out") from exc
                if stat.S_ISDIR(sub_st.st_mode):
                    platform_dirs.append(sub)

        parsed_wt = []
        for sub in platform_dirs:
            pdir_file = sub / "private-dirs.json"
            try:
                os.lstat(str(pdir_file))
            except FileNotFoundError:
                pass
            except (OSError, ValueError) as exc:
                raise SmokeBlocked("cannot access private-dirs.json") from exc
            else:
                rec = _read_json(pdir_file, "private-dirs.json")
                pdirs = rec.get("private_dirs")
                if not isinstance(pdirs, list) or not all(
                    isinstance(d, str) and bool(d.strip()) and "\x00" not in d for d in pdirs
                ):
                    raise SmokeBlocked(
                        "invalid private-dirs.json schema (expected list of non-empty valid path strings for private_dirs)"
                    )
                for d in pdirs:
                    private_dirs.append(Path(d))

            wt_file = sub / "worktrees-baseline.json"
            try:
                os.lstat(str(wt_file))
            except FileNotFoundError:
                pass
            except (OSError, ValueError) as exc:
                raise SmokeBlocked("cannot access worktrees-baseline.json") from exc
            else:
                rec = _read_json(wt_file, "worktrees-baseline.json")
                wmap = rec.get("worktrees")
                if not isinstance(wmap, dict) or not all(
                    isinstance(k, str)
                    and bool(k.strip())
                    and "\x00" not in k
                    and isinstance(v, list)
                    and all(isinstance(e, str) and "\x00" not in e for e in v)
                    for k, v in wmap.items()
                ):
                    raise SmokeBlocked(
                        "invalid worktrees-baseline.json schema (expected dict of worktree -> string list)"
                    )
                parsed_wt.append((str(rec.get("recorded_at") or ""), wmap))

        parsed_wt.sort(key=lambda item: item[0])
        for _, wmap in parsed_wt:
            for k, entries in wmap.items():
                if k not in wt_baselines:
                    wt_baselines[k] = set(entries)

    # 1. Check all Git worktrees
    for wt in worktrees:
        if not str(wt).strip():
            raise SmokeBlocked("empty --worktree argument")
        top, entries = _git_status_entries(runner, env, wt)
        for rel in REPO_PRIVATE_PATHS:
            _assert_path_absent_lstat(top, rel, f"worktree {top}")
        if args.require_clean_git:
            if entries:
                raise SmokeFail(f"dirty git working tree in {top}")
        else:
            if str(top) in wt_baselines:
                new_entries = [e for e in entries if e not in wt_baselines[str(top)]]
                if new_entries:
                    raise SmokeFail(f"new dirty git entries created during smoke run in {top}")
            elif entries:
                raise SmokeFail(f"dirty git working tree in {top}")

    # 2. Check all non-Git Android Tier B exports (NEVER runs git inside export!)
    for exp in exports:
        if not str(exp).strip():
            raise SmokeBlocked("empty --export argument")
        try:
            st = os.stat(str(exp))
        except FileNotFoundError as exc:
            raise SmokeBlocked(f"Android build export not found: {exp}") from exc
        except PermissionError as exc:
            raise SmokeBlocked(f"permission denied accessing Android build export: {exp}") from exc
        except OSError as exc:
            raise SmokeBlocked(f"cannot access Android build export {exp}: {exc.strerror}") from exc
        if not stat.S_ISDIR(st.st_mode):
            raise SmokeBlocked(f"Android build export is not a directory: {exp}")
        _check_parent_accessible(exp)
        cand_file = exp / "CANDIDATE"
        try:
            cand_text = cand_file.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError) as exc:
            raise SmokeBlocked(f"Android build export missing readable CANDIDATE SHA file: {exp}") from exc
        if not HEX_40_RE.match(cand_text):
            raise SmokeBlocked(f"Android build export CANDIDATE file is not a 40-hex SHA: {exp}")
        android_sub = exp / "android"
        try:
            ast_st = os.stat(str(android_sub))
        except OSError as exc:
            raise SmokeBlocked(f"Android build export missing accessible android/ directory: {exp}") from exc
        if not stat.S_ISDIR(ast_st.st_mode):
            raise SmokeBlocked(f"Android build export android/ is not a directory: {exp}")
        for rel in EXPORT_PRIVATE_PATHS:
            _assert_path_absent_lstat(exp, rel, f"build export {exp}")

    # 3. Check all temporary $PRIVATE staging dirs
    dedup_priv = list(dict.fromkeys(str(p) for p in private_dirs if str(p).strip()))
    for pstr in dedup_priv:
        p = Path(pstr)
        _check_parent_accessible(p.parent)
        try:
            os.lstat(str(p))
        except FileNotFoundError:
            continue
        except PermissionError as exc:
            raise SmokeBlocked(f"permission denied inspecting private staging dir: {p}") from exc
        except OSError as exc:
            raise SmokeBlocked(f"cannot inspect private staging dir {p}: {exc.strerror}") from exc
        raise SmokeFail(f"temporary PRIVATE staging directory still exists: {p}")

    stdout.write(
        f"WORKSPACE_HYGIENE_OK ({len(worktrees)} worktree(s), {len(exports)} export(s), {len(dedup_priv)} private-dir(s))\n"
    )
    return EXIT_PASS


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_disc = sub.add_parser("discover", help="Discover online devices and flag excluded devices")
    p_disc.add_argument("--platform", choices=("android", "ios", "both"), required=True)
    p_disc.add_argument("--out", required=True)
    p_disc.add_argument("--exclusions", action="append", default=[])
    p_disc.set_defaults(func=cmd_discover)

    p_inst = sub.add_parser("install-ios", help="Install Tier A iOS .app and write tree-SHA-256 install receipt")
    p_inst.add_argument("--udid", required=True)
    p_inst.add_argument("--app", required=True)
    p_inst.add_argument("--out", required=True)
    p_inst.add_argument("--exclusions", action="append", default=[])
    p_inst.set_defaults(func=cmd_install_ios)

    p_tbr = sub.add_parser("ios-tier-b-receipt", help="Write Tier B iOS archive/TestFlight provenance receipt after install")
    p_tbr.add_argument("--udid", required=True)
    p_tbr.add_argument("--archive", required=True)
    p_tbr.add_argument("--candidate-commit", required=True)
    p_tbr.add_argument("--testflight-upload-attested", action="store_true")
    p_tbr.add_argument("--testflight-install-attested", action="store_true")
    p_tbr.add_argument("--out", required=True)
    p_tbr.add_argument("--exclusions", action="append", default=[])
    p_tbr.set_defaults(func=cmd_ios_tier_b_receipt)

    p_doc = sub.add_parser("doctor", help="Capture write-once read-only device & push-state baseline")
    p_doc.add_argument("--platform", choices=("android", "ios"), required=True)
    p_doc.add_argument("--tier", choices=("tier-a-core", "tier-a-ads", "tier-b"), required=True)
    p_doc.add_argument("--push-scope", choices=("ad-only", "push"))
    p_doc.add_argument("--serial")
    p_doc.add_argument("--udid")
    p_doc.add_argument("--out", required=True)
    p_doc.add_argument("--expect-version")
    p_doc.add_argument("--expect-build")
    p_doc.add_argument("--expect-debuggable", choices=("true", "false"))
    p_doc.add_argument("--worktree", action="append", default=[])
    p_doc.add_argument("--private-dir", action="append", default=[])
    p_doc.add_argument("--exclusions", action="append", default=[])
    p_doc.set_defaults(func=cmd_doctor)

    p_bi = sub.add_parser("build-inputs", help="Verify compiled private inputs & ad/Firebase config on target artifact")
    p_bi.add_argument("--platform", choices=("android", "ios"), required=True)
    p_bi.add_argument("--serial")
    p_bi.add_argument("--udid")
    p_bi.add_argument("--out", required=True)
    p_bi.add_argument("--apk")
    p_bi.add_argument("--app")
    p_bi.add_argument("--install-receipt")
    p_bi.add_argument("--release-chain-log")
    p_bi.add_argument("--private-props")
    p_bi.add_argument("--push-isolated", action="store_true")
    p_bi.add_argument("--accept-bounded-test-push", action="store_true")
    p_bi.add_argument("--ios-notifications-ungranted", action="store_true")
    p_bi.add_argument("--exclusions", action="append", default=[])
    p_bi.set_defaults(func=cmd_build_inputs)

    p_l = sub.add_parser("launch", help="Run quiescent pre-launch gates, cold-launch app, and capture PNG")
    p_l.add_argument("--platform", choices=("android", "ios"), required=True)
    p_l.add_argument("--serial")
    p_l.add_argument("--udid")
    p_l.add_argument("--out", required=True)
    p_l.add_argument("--wait-seconds", type=float, default=4.0)
    p_l.add_argument("--exclusions", action="append", default=[])
    p_l.set_defaults(func=cmd_launch)

    p_fs = sub.add_parser("font-scale", help="Set or restore Android font_scale with per-device lease protection")
    p_fs.add_argument("--serial", required=True)
    p_fs.add_argument("--out", required=True)
    p_fs.add_argument("--phase", choices=("smk-04", "smk-09"), required=True)
    grp = p_fs.add_mutually_exclusive_group(required=True)
    grp.add_argument("--set", dest="set_value")
    grp.add_argument("--restore", action="store_true")
    p_fs.add_argument("--exclusions", action="append", default=[])
    p_fs.set_defaults(func=cmd_font_scale)

    p_cc = sub.add_parser("check-crashes", help="Inspect phase-separated Android/iOS crash and ANR logs")
    p_cc.add_argument("--platform", choices=("android", "ios"), required=True)
    p_cc.add_argument("--serial")
    p_cc.add_argument("--udid")
    p_cc.add_argument("--out", required=True)
    p_cc.add_argument("--phase", choices=("pre-reboot", "post-reboot"), required=True)
    p_cc.add_argument("--operator-attested-reboot", action="store_true")
    p_cc.add_argument("--exclusions", action="append", default=[])
    p_cc.set_defaults(func=cmd_check_crashes)

    p_hy = sub.add_parser("hygiene", help="Verify zero leftover private inputs across Git worktrees, Android exports, and staging dirs")
    p_hy.add_argument("--worktree", action="append", default=[])
    p_hy.add_argument("--export", action="append", default=[])
    p_hy.add_argument("--private-dir", action="append", default=[])
    p_hy.add_argument("--out")
    p_hy.add_argument("--require-clean-git", action="store_true")
    p_hy.set_defaults(func=cmd_hygiene)

    return parser


def main(
    argv: Optional[list] = None,
    *,
    home: Optional[Path] = None,
    runner=None,
    env: Optional[dict] = None,
    stdout=None,
    stderr=None,
) -> int:
    out_stream = stdout if stdout is not None else sys.stdout
    err_stream = stderr if stderr is not None else sys.stderr
    run_fn = runner if runner is not None else _default_runner
    proc_env = dict(os.environ) if env is None else dict(env)
    home_dir = home if home is not None else Path(proc_env.get("HOME", str(Path.home())))

    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else EXIT_BLOCKED
        return EXIT_PASS if code == 0 else EXIT_BLOCKED

    try:
        return args.func(args, home_dir, run_fn, proc_env, out_stream, err_stream)
    except SmokeFail as exc:
        err_stream.write(f"FAIL: {exc}\n")
        return EXIT_FAIL
    except SmokeBlocked as exc:
        err_stream.write(f"BLOCKED: {exc}\n")
        return EXIT_BLOCKED


if __name__ == "__main__":
    sys.exit(main())
