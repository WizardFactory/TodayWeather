#!/usr/bin/env python3
"""Cases for ios/tools/watch-simulator.py, the release job's watchOS simulator choice (#3340). Run in PR CI."""
import importlib.util
import os
import unittest

_spec = importlib.util.spec_from_file_location(
    "watch_simulator", os.path.join(os.path.dirname(os.path.abspath(__file__)), "watch-simulator.py"))
ws = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ws)

OLD = "com.apple.CoreSimulator.SimRuntime.watchOS-26-2"
NEW = "com.apple.CoreSimulator.SimRuntime.watchOS-27-2"


def kind(name):
    return {"name": name, "productFamily": "Apple Watch",
            "identifier": "type." + name.replace(" ", "-").replace("(", "").replace(")", "")}


def runtime(identifier, version, *types, available=True):
    return {"identifier": identifier, "version": version, "platform": "watchOS", "isAvailable": available,
            "supportedDeviceTypes": [kind(t) for t in types]}


RUNTIMES = {"runtimes": [
    {"identifier": "com.apple.CoreSimulator.SimRuntime.iOS-27-2", "version": "27.2", "platform": "iOS",
     "supportedDeviceTypes": [{"name": "iPhone 17", "productFamily": "iPhone", "identifier": "type.iPhone-17"}]},
    runtime(OLD, "26.2", "Apple Watch SE 3 (40mm)"),
    runtime(NEW, "27.2", "Apple Watch Series 12 (46mm)", "Apple Watch Series 12 (42mm)",
            "Apple Watch Ultra 4 (49mm)", "Apple Watch SE 3 (44mm)"),
]}


def device(udid, name, available=True):
    return {"udid": udid, "name": name, "isAvailable": available}


class ChooseTests(unittest.TestCase):
    def test_newest_runtime_then_smallest_case(self):
        devices = {"devices": {
            OLD: [device("old-se", "Apple Watch SE 3 (40mm)")],
            NEW: [device("ultra", "Apple Watch Ultra 4 (49mm)"), device("s46", "Apple Watch Series 12 (46mm)"),
                  device("s42", "Apple Watch Series 12 (42mm)")],
        }}
        self.assertEqual(ws.choose(RUNTIMES, devices), ("existing", "s42", "Apple Watch Series 12 (42mm)", "27.2"))

    def test_se_breaks_a_size_tie(self):
        devices = {"devices": {NEW: [device("s44", "Apple Watch Series 12 (44mm)"),
                                     device("se44", "Apple Watch SE 3 (44mm)")]}}
        self.assertEqual(ws.choose(RUNTIMES, devices)[1], "se44")

    def test_older_runtime_devices_are_ignored_and_the_newest_gets_one_created(self):
        devices = {"devices": {OLD: [device("old-se", "Apple Watch SE 3 (40mm)")],
                               NEW: [device("gone", "Apple Watch SE 3 (44mm)", available=False)]}}
        action, kind_, chosen = ws.choose(RUNTIMES, devices)
        self.assertEqual(action, "create")
        self.assertEqual(kind_["name"], "Apple Watch Series 12 (42mm)")
        self.assertEqual(chosen["identifier"], NEW)

    def test_unavailable_newer_runtime_is_skipped(self):
        runtimes = {"runtimes": RUNTIMES["runtimes"] + [runtime("watchOS-28-0", "28.0", "Apple Watch SE 4 (40mm)",
                                                                available=False)]}
        devices = {"devices": {NEW: [device("se44", "Apple Watch SE 3 (44mm)")]}}
        self.assertEqual(ws.choose(runtimes, devices)[1], "se44")

    def test_no_watch_runtime(self):
        self.assertIsNone(ws.choose({"runtimes": RUNTIMES["runtimes"][:1]}, {"devices": {}}))

    def test_version_order_is_numeric(self):
        runtimes = {"runtimes": [runtime("r9", "9.2", "Apple Watch (40mm)"), runtime("r10", "10.5", "Apple Watch (41mm)")]}
        self.assertEqual(ws.newest_runtime(runtimes)["identifier"], "r10")


if __name__ == "__main__":
    unittest.main()
