#!/usr/bin/env python3
"""Check native assistant metadata sources independently of runtime phrase catalogs."""
from pathlib import Path
import re
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[2]
LANGUAGES = ("en", "ko", "ja", "es", "pt", "de", "fr")
STRINGS = re.compile(r'^\s*"((?:[^"\\]|\\.)+)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;', re.MULTILINE)
IOS = ROOT / "ios/Support/AssistantLocalizations"
ANDROID = ROOT / "android/app/src/assistant/res"


def populated(entries, path):
    names = [name for name, _ in entries]
    if not names or len(set(names)) != len(names) or any(not val.strip() for _, val in entries):
        raise SystemExit(f"Missing, empty or duplicate metadata string: {path.relative_to(ROOT)}")
    return dict(entries)


def ios_file(language, table):
    path = IOS / f"{language}.lproj/{table}.strings"
    return populated(STRINGS.findall(path.read_text(encoding="utf-8")), path)


def android_file(language):
    folder = "values" if language == "en" else f"values-{language}"
    path = ANDROID / folder / "weather_app_functions_strings.xml"
    return populated([(node.attrib["name"], "".join(node.itertext()))
                      for node in ElementTree.parse(path).getroot().findall("string")], path)


def main():
    tables = ("AppShortcuts", "Localizable")
    expected = {table: set(ios_file("en", table)) for table in tables}
    android_keys = set(android_file("en"))
    for language in LANGUAGES:
        for table in tables:
            contents = ios_file(language, table)
            if set(contents) != expected[table]:
                raise SystemExit(f"iOS {language} {table} metadata keys differ from English")
            if table == "AppShortcuts" and any(
                phrase.count("${applicationName}") != 1 for phrase in contents.values()
            ):
                raise SystemExit(f"iOS {language} shortcut requires one application name token")
        if set(android_file(language)) != android_keys:
            raise SystemExit(f"Android {language} metadata keys differ from English")
        print(f"{language}: iOS shortcut and intent strings; Android registration strings")


if __name__ == "__main__":
    main()
