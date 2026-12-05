#!/usr/bin/env python3
"""Choose an Apple Watch simulator for iOS release verification (ios-release.yml, #3340).

Reads `xcrun simctl list` and picks, among available watchOS simulators, one on the newest watchOS runtime,
preferring the smallest case (an SE model, then the lowest millimetre size). With none available it creates
`tw_ci_watch` from the newest available watchOS runtime and its smallest supported Apple Watch type. It fails with a
message when the toolchain has no watchOS simulator runtime. Prints `udid=`, `name=`, `os=` and `created=` lines
(GITHUB_OUTPUT format). No model or OS version is fixed here, so a runner image update cannot break the choice.

    python3 ios/tools/watch-simulator.py            choose (or create) and print
    python3 ios/tools/watch-simulator.py --no-create  choose only; fail when none exists
"""
import json
import re
import subprocess
import sys


def simctl(*args):
    return json.loads(subprocess.run(["xcrun", "simctl", "list", *args, "-j"], check=True,
                                     capture_output=True, text=True).stdout)


def version(text):
    return tuple(int(x) for x in re.findall(r"\d+", text))


def size_rank(name):
    """SE first, then the smallest case size in the name."""
    mm = re.search(r"(\d+)\s*mm", name)
    return (0 if " SE" in name else 1, int(mm.group(1)) if mm else 999, name)


def existing():
    found = []
    for runtime, devices in simctl("devices", "available")["devices"].items():
        if ".watchOS-" not in runtime:
            continue
        os = ".".join(str(x) for x in version(runtime.rsplit("watchOS-", 1)[1]))
        for device in devices:
            if device.get("isAvailable", True):
                found.append((version(os), os, device["udid"], device["name"]))
    if not found:
        return None
    newest = max(f[0] for f in found)
    _, os, udid, name = min((f for f in found if f[0] == newest), key=lambda f: size_rank(f[3]))
    return udid, name, os


def create():
    runtimes = [r for r in simctl("runtimes", "available")["runtimes"]
                if r.get("platform") == "watchOS" and r.get("isAvailable", True)]
    if not runtimes:
        return None
    runtime = max(runtimes, key=lambda r: version(r["version"]))
    types = [t for t in runtime.get("supportedDeviceTypes", []) if t.get("productFamily") == "Apple Watch"]
    if not types:
        return None
    kind = min(types, key=lambda t: size_rank(t["name"]))
    udid = subprocess.run(["xcrun", "simctl", "create", "tw_ci_watch", kind["identifier"], runtime["identifier"]],
                          check=True, capture_output=True, text=True).stdout.strip()
    return udid, f"tw_ci_watch ({kind['name']})", runtime["version"]


def main():
    chosen, created = existing(), False
    if chosen is None and "--no-create" not in sys.argv:
        chosen, created = create(), True
    if chosen is None:
        sys.exit("no watchOS simulator runtime is available in this Xcode "
                 "(xcrun simctl list runtimes); install one with: xcodebuild -downloadPlatform watchOS")
    udid, name, os = chosen
    print(f"udid={udid}\nname={name}\nos={os}\ncreated={'true' if created else 'false'}")


if __name__ == "__main__":
    main()
