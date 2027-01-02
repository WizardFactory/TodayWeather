#!/usr/bin/env python3
"""Verify the opt-in and default APKs without installing either artifact."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import subprocess
from xml.etree import ElementTree
from zipfile import ZipFile

FUNCTION_PREFIX = "net.wizardfactory.todayweather.assistant.WeatherAppFunctions#"
OPERATIONS = {
    "resolve_location",
    "get_weather",
    "get_precipitation",
    "get_air_quality",
    "get_activity_advice",
    "compare_locations",
}
INVENTORIES = {
    "assets/todayweather_functions.xml": ("id", "enabledByDefault"),
    "assets/app_functions.xml": ("function_id", "enabled_by_default"),
}
BUNDLED_DATA = {
    "tw-assistant/android-summary-phrases.json",
    "tw-assistant/catalog.json",
    "tw-assistant/phrases.json",
    "tw-assistant/policy-v1.json",
}
INVENTORY_FILES = set(INVENTORIES) | {"assets/app_functions_schema.xsd"}
ASSISTANT_MANIFEST = {
    "WeatherAppFunctionService",
    "AssistantPrivatePreviewActivity",
    "android.app.appfunctions.app_metadata",
    "android.permission.BIND_APP_FUNCTION_SERVICE",
    ":weather_functions",
}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def find_aapt():
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    require(sdk, "Set ANDROID_HOME or ANDROID_SDK_ROOT, or pass --aapt")
    tools = [tool for tool in Path(sdk).glob("build-tools/*/aapt")
             if tool.is_file() and os.access(tool, os.X_OK)]
    require(tools, f"No executable build-tools/*/aapt found under {sdk}; pass --aapt to specify one")
    stable = [tool for tool in tools if all(part.isdecimal() for part in tool.parent.name.split("."))]
    if stable:
        return max(stable, key=lambda tool: tuple(map(int, tool.parent.name.split("."))))
    return max(tools)


def inspect(aapt, apk, enabled):
    manifest = subprocess.check_output(
        [aapt, "dump", "xmltree", apk, "AndroidManifest.xml"], text=True
    )
    with ZipFile(apk) as archive:
        entries = archive.namelist()
        if enabled:
            require(all(tag in manifest for tag in ASSISTANT_MANIFEST),
                    "Enabled APK is missing a service, permission or preview declaration")
            actual = {name for name in entries if name.startswith(("assets/app_functions",
                                                                  "assets/todayweather_functions"))}
            require(actual == INVENTORY_FILES, "Enabled APK has unexpected or missing inventory assets")
            for name in sorted(INVENTORY_FILES | BUNDLED_DATA):
                require(entries.count(name) == 1, f"{name}: missing or duplicate asset")
            for name, (id_tag, enabled_tag) in INVENTORIES.items():
                functions = ElementTree.fromstring(archive.read(name)).findall("appfunction")
                require(len(functions) == len(OPERATIONS), f"{name}: wrong function count")
                require({node.findtext(id_tag) for node in functions} ==
                        {FUNCTION_PREFIX + operation for operation in OPERATIONS},
                        f"{name}: incorrect function IDs")
                require(all(node.findtext(enabled_tag) == "true" for node in functions),
                        f"{name}: a function is disabled")
                if name == "assets/todayweather_functions.xml":
                    weather = next(node for node in functions if node.findtext(id_tag) == FUNCTION_PREFIX + "get_weather")
                    description = " ".join(weather.findtext("description", "").split())
                    require("Hourly results are individual samples and can have gaps." in description,
                            "get_weather description is missing the hourly sample and gap statement")
        else:
            require(all(tag not in manifest for tag in ASSISTANT_MANIFEST),
                    "Default APK still exposes assistant manifest entries")
            require(not any(name.startswith(("assets/app_functions", "assets/todayweather_functions",
                                             "tw-assistant/")) for name in entries),
                    "Default APK still contains assistant inventory or resources")
    digest = sha256(apk.read_bytes()).hexdigest()
    print(f"{'enabled' if enabled else 'default'} {digest} {apk.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aapt", type=Path, help="path to aapt (defaults to an installed SDK build tool)")
    parser.add_argument("--enabled", required=True, type=Path)
    parser.add_argument("--default", required=True, type=Path)
    args = parser.parse_args()
    aapt = args.aapt or find_aapt()
    inspect(aapt, args.enabled, True)
    inspect(aapt, args.default, False)


if __name__ == "__main__":
    main()
