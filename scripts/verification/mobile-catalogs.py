#!/usr/bin/env python3
"""Check canonical mobile catalogs and both checked-in native imports."""
import hashlib
import json
import re
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCALES = set("de en es fr ja ko pt".split())
NEW_LOCALES = {"es", "fr", "pt"}
PLACEHOLDERS = re.compile(r"%[sd]")
CATALOGS = ROOT / "client/www/locales"
IOS = ROOT / "ios"
ANDROID = ROOT / "android/app"
TRACKING = ROOT / "client/resources/ios/tracking-settings/strings.json"
NATIVE = IOS / "Support/native-strings.json"
BUDGETS = ROOT / "client/resources/mobile-catalog-lengths.json"
# Brand names, notation, and valid words spelled the same in English and a new locale.
SHARED_WITH_ENGLISH = {
    "LOC_AIR_QUALITY_INDEX_CN", "LOC_ATTENTION", "LOC_CHINA", "LOC_CO", "LOC_E", "LOC_ERROR",
    "LOC_GUIDE", "LOC_HOUR", "LOC_MANUAL", "LOC_N", "LOC_NO2", "LOC_NORMAL", "LOC_O3", "LOC_OK",
    "LOC_PM10", "LOC_PUBLIC", "LOC_S", "LOC_SO2", "LOC_SPECIAL_WEATHER_NOTE", "LOC_STATION",
    "LOC_TODAYAIR", "LOC_TODAYWEATHER", "LOC_VERSION", "LOC_WIDGET", "LOC_WIZARDFACTORY",
}
APP_NAMES = dict(de="HeuteWetter", en="TodayWeather", es="TodayWeather", fr="TodayWeather",
                 ja="今日天気", ko="오늘날씨", pt="TodayWeather")


def read_json(path, unique=False):
    def pairs_to_dict(pairs):
        result = dict(pairs)
        assert not unique or len(result) == len(pairs), f"{path}: duplicate key"
        return result

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=pairs_to_dict)


def catalogs():
    assert {p.stem for p in CATALOGS.glob("*.json")} == LOCALES, "canonical locale set"
    english = read_json(CATALOGS / "en.json")
    result = {}
    for code in sorted(LOCALES):
        catalog = read_json(CATALOGS / f"{code}.json", unique=code in NEW_LOCALES)
        assert catalog.keys() == english.keys(), f"{code}: English key parity"
        for key, value in catalog.items():
            assert isinstance(value, str) and value.strip(), f"{code}: empty or invalid {key}"
            if code in NEW_LOCALES | {"de"}:
                assert PLACEHOLDERS.findall(value) == PLACEHOLDERS.findall(english[key]), f"{code}: {key} placeholders"
            if code in NEW_LOCALES and value == english[key]:
                assert key in SHARED_WITH_ENGLISH, f"{code}: review English text for {key}"
        assert catalog["LOC_TODAYWEATHER"] == APP_NAMES[code], f"{code}: app brand"
        if code in NEW_LOCALES:
            attribution = catalog["LOC_KAQ_DESCRIPTION"]
            assert "KAQFS" in attribution and "Youn-Seo Koo" in attribution, f"{code}: KAQ attribution"
        result[code] = catalog
    return result


def lengths(strings, name, budgets):
    for slot, keys in budgets.items():
        for key, limit in keys.items():
            text = unicodedata.normalize("NFC", PLACEHOLDERS.sub("-99", strings[key]))
            assert len(text) <= limit, f"{name}: {slot} {key} has {len(text)} characters, budget {limit}"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ios_values(path):
    values = {}
    pattern = re.compile(r'("(?:[^"\\]|\\.)*") = ("(?:[^"\\]|\\.)*");')
    for line in path.read_text(encoding="utf-8").splitlines()[1:]:
        key, value = map(json.loads, pattern.fullmatch(line).groups())
        assert key not in values, f"{path}: duplicate {key}"
        values[key] = value
    return values


def android_values(path):
    values = {}
    escapes = {"n": "\n", "'": "'", '"': '"', "\\": "\\", "@": "@", "?": "?"}
    for node in ET.parse(path).getroot():
        key = node.attrib["name"]
        assert node.tag == "string" and node.attrib["formatted"] == "false" and key not in values, f"{path}: {key}"
        text = node.text or ""
        if text.startswith('"') and text.endswith('"'):
            text = text[1:-1]
        values[key] = re.sub(r"\\(.)", lambda match: escapes[match[1]], text)
    return values


def provenance(platform, dirs, filenames):
    manifest = read_json(platform / "provenance/client-assets.json", unique=True)
    records = [r for r in manifest["files"] if r["source"].startswith("client/www/locales/")]
    expected = {f"client/www/locales/{code}.json": filenames[code] for code in LOCALES}
    assert manifest["locales"] == dirs, f"{platform}: locale manifest"
    assert len(records) == len(expected), f"{platform}: imported catalog count"
    assert {r["source"]: r["output"] for r in records} == expected, f"{platform}: catalog paths"
    for record in records:
        assert digest(ROOT / record["source"]) == record["source_sha256"], record["source"]
        assert digest(platform / record["output"]) == record["output_sha256"], record["output"]
    return manifest


def imports(catalogs, budgets):
    ios_dir = "Core/Sources/TWResources/Client"
    ios_paths = {code: f"{ios_dir}/{code}.lproj/Localizable.strings" for code in LOCALES}
    assert {p.relative_to(IOS).as_posix() for p in (IOS / ios_dir).glob("*.lproj/Localizable.strings")} == set(ios_paths.values())
    ios_manifest = provenance(IOS, {code: code for code in LOCALES}, ios_paths)
    tracking, native = read_json(TRACKING, unique=True), read_json(NATIVE, unique=True)
    assert native.keys() == LOCALES
    for code, path in ios_paths.items():
        assert not tracking[code].keys() & (catalogs[code].keys() | native[code].keys()), code
        values = ios_values(IOS / path)
        assert values == catalogs[code] | tracking[code] | native[code], f"iOS {code}: translation/override parity"
        lengths(values, f"iOS {code}", budgets)
    for record in ios_manifest["files"]:
        if record["output"] in ios_paths.values():
            assert ROOT / record["tracking_source"] == TRACKING and record["tracking_sha256"] == digest(TRACKING)
            assert ROOT / record["native_source"] == NATIVE and record["native_sha256"] == digest(NATIVE)
            code = Path(record["source"]).stem
            assert record["native_overrides"] == sorted(native[code].keys() & catalogs[code].keys())

    android_dirs = {code: "values" if code == "en" else f"values-{code}" for code in LOCALES}
    android_paths = {code: f"src/main/res/{folder}/client_strings.xml" for code, folder in android_dirs.items()}
    assert {p.relative_to(ANDROID).as_posix() for p in ANDROID.glob("src/main/res/values*/client_strings.xml")} == set(android_paths.values())
    android_manifest = provenance(ANDROID, android_dirs, android_paths)
    renamed = android_manifest["renamed_string_keys"]
    assert renamed == {"LOC_TODAY_THAN_YESTERDAY?": "LOC_TODAY_THAN_YESTERDAY_",
                       "LOC_TODAYWEATHER-TODAY_THAN_YESTERDAY?": "LOC_TODAYWEATHER_TODAY_THAN_YESTERDAY_"}
    for code, path in android_paths.items():
        values = android_values(ANDROID / path)
        assert values == {renamed.get(k, k): v for k, v in catalogs[code].items()}, f"Android {code}: translation parity"
        lengths({key: values[renamed.get(key, key)] for key in catalogs[code]}, f"Android {code}", budgets)


if __name__ == "__main__":
    data = catalogs()
    budgets = read_json(BUDGETS, unique=True)
    for code, catalog in data.items():
        lengths(catalog, code, budgets)
    imports(data, budgets)
    print(f"{len(data)} catalogs x {len(data['en'])} keys, {sum(map(len, budgets.values()))} length budgets, native parity and provenance")
