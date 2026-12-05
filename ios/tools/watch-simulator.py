#!/usr/bin/env python3
"""Choose an Apple Watch simulator for iOS release verification (ios-release.yml, #3340).

Takes the newest available watchOS runtime first (`xcrun simctl list runtimes available`), then, among the
available simulators on that runtime, the smallest case: the lowest millimetre size, an SE model before others of
the same size, then the name. Simulators on older runtimes are ignored. When the newest runtime has none, it
creates `tw_ci_watch` on that runtime from its smallest supported Apple Watch type. It fails with a message when the
toolchain has no watchOS simulator runtime. Prints `udid=`, `name=`, `os=` and `created=` lines (GITHUB_OUTPUT
format). No model or OS version is fixed here, so a runner image update cannot break the choice.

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
    """Smallest case first; an SE model before others of the same size; then the name."""
    mm = re.search(r"(\d+)\s*mm", name)
    return (int(mm.group(1)) if mm else 999, 0 if " SE" in name else 1, name)


def newest_runtime(runtimes):
    """The newest available watchOS runtime in `simctl list runtimes available -j` output, or None."""
    watch = [r for r in runtimes.get("runtimes", [])
             if r.get("platform") == "watchOS" and r.get("isAvailable", True)]
    return max(watch, key=lambda r: version(r["version"])) if watch else None


def choose(runtimes, devices):
    """Returns ("existing", udid, name, os), ("create", device type, runtime) or None."""
    runtime = newest_runtime(runtimes)
    if runtime is None:
        return None
    on_runtime = [d for d in devices.get("devices", {}).get(runtime["identifier"], [])
                  if d.get("isAvailable", True)]
    if on_runtime:
        device = min(on_runtime, key=lambda d: size_rank(d["name"]))
        return "existing", device["udid"], device["name"], runtime["version"]
    types = [t for t in runtime.get("supportedDeviceTypes", []) if t.get("productFamily") == "Apple Watch"]
    if not types:
        return None
    return "create", min(types, key=lambda t: size_rank(t["name"])), runtime


def main():
    choice = choose(simctl("runtimes", "available"), simctl("devices", "available"))
    if choice is not None and choice[0] == "create" and "--no-create" in sys.argv:
        choice = None
    if choice is None:
        sys.exit("no watchOS simulator runtime with an Apple Watch device type is available in this Xcode "
                 "(xcrun simctl list runtimes); install one with: xcodebuild -downloadPlatform watchOS")
    if choice[0] == "existing":
        _, udid, name, os, created = *choice, False
    else:
        _, kind, runtime = choice
        udid = subprocess.run(["xcrun", "simctl", "create", "tw_ci_watch", kind["identifier"], runtime["identifier"]],
                              check=True, capture_output=True, text=True).stdout.strip()
        name, os, created = f"tw_ci_watch ({kind['name']})", runtime["version"], True
    print(f"udid={udid}\nname={name}\nos={os}\ncreated={'true' if created else 'false'}")


if __name__ == "__main__":
    main()
