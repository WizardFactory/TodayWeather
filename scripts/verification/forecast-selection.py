#!/usr/bin/env python3
"""Synchronize the selection oracle and compare projections from actual platform runs."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "specs"
CATALOG = SPEC / "issue-3464-selection.golden.json"
FIXTURES = SPEC / "issue-3464-selection-fixtures"
COPIES = {
    "ios/Core/Tests/TWDomainTests/ForecastSelection": False,
    "ios/Core/Tests/TWDataTests/ForecastSelection": True,
    "android/core-domain/src/test/resources/forecast-selection": False,
    "android/app/src/test/resources/forecast-selection": True,
}
RESULT_FIELDS = {
    "rankedPhrases", "additionalWarningCount", "airBasis", "weatherBasis",
    "owner", "rows", "supportingIds", "groupedIds", "nextChangeMs", "pairing",
    "weatherAtMs", "airAtMs", "weatherEligibleUntilMs", "airEligibleUntilMs", "weatherPrecision",
}
ROW_FIELDS = {"id", "topic", "kind", "atMs", "untilMs", "eligibleUntilMs", "canonicalValue", "action"}


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Repeated JSON key")
    return result


def read(path):
    return json.loads(path.read_bytes(), object_pairs_hook=unique_object)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate():
    catalog = read(CATALOG)
    require(catalog["version"] == 1, "Unsupported catalog version")
    ids = set()
    fixtures = set()
    layers = {"domain": {}, "raw": {}}
    scenarios = set()
    for vector in catalog["vectors"]:
        identifier = vector["id"]
        require(identifier not in ids and bool(identifier), f"Duplicate/empty id {identifier}")
        ids.add(identifier)
        layer = vector["layer"]
        layers[layer][identifier] = vector["expected"]
        scenarios.add(vector["scenario"])
        require(set(vector["expected"]) - {"vigilance"} == RESULT_FIELDS, f"{identifier}: wrong result projection")
        result = vector["expected"]
        if "vigilance" in result:
            decision = result["vigilance"]
            require(set(decision) == {"lead", "upgrades", "continuationIds"}, f"{identifier}: incomplete vigilance")
            require(result["rows"][0]["id"] == decision["lead"]["id"], f"{identifier}: wrong warning")
            periods = [decision["lead"]]
            for upgrade in decision["upgrades"]:
                require(set(upgrade) in ({"next"}, {"next", "peak"}), f"{identifier}: wrong upgrade")
                periods.extend(upgrade.values())
            references = [period["id"] for period in periods] + decision["continuationIds"]
            require(len(set(references)) == len(references) and set(references) <= set(result["supportingIds"]),
                    f"{identifier}: duplicate or unknown period")
            for period in periods:
                require({"id", "department", "eventCode", "startMs", "timing"} <= period.keys() and
                        period["timing"] in ("interval", "period-maximum"), f"{identifier}: invalid period")
        row_ids = set()
        for row in vector["expected"]["rows"]:
            require(set(row) == ROW_FIELDS, f"{identifier}: wrong row projection")
            require(row["id"] not in row_ids, f"{identifier}: duplicate row ID")
            row_ids.add(row["id"])
        require(len(row_ids) <= 2, f"{identifier}: too many rows")
        require(row_ids.isdisjoint(vector["expected"]["groupedIds"]), f"{identifier}: selected and grouped")
        deadline = vector["expected"]["nextChangeMs"]
        require(deadline is None or deadline > vector["asOfMs"], f"{identifier}: stale boundary")
        if layer == "raw":
            require({"requestAirUnit", "requestLanguage", "requestVersion"} <= vector["inputs"].keys(),
                    f"{identifier}: incomplete request")
            filename = vector["inputs"]["fixture"]
            require(Path(filename).name == filename, f"{identifier}: invalid fixture name")
            fixtures.add(filename)
    for layer, items in layers.items():
        digest = hashlib.sha256("\n".join(sorted(items)).encode()).hexdigest()
        require(digest == catalog[layer + "IdsSHA256"], f"{layer}: incorrect canonical IDs")
    require(all(layers.values()), "A layer has no vectors")
    require(scenarios == {f"B{i}" for i in range(1, 14)}, "Missing scenario")
    require(fixtures == {entry.name for entry in FIXTURES.iterdir()}, "Raw fixture inventory mismatch")
    return layers, fixtures


def copies(fixtures, sync):
    for path, include_raw in COPIES.items():
        directory = ROOT / path
        files = {CATALOG.name: CATALOG}
        if include_raw:
            files.update({name: FIXTURES / name for name in fixtures})
        if sync:
            directory.mkdir(exist_ok=True, parents=True)
            for name, source in files.items():
                (directory / name).write_bytes(source.read_bytes())
        require({entry.name for entry in directory.iterdir()} == files.keys(), f"{path}: file inventory mismatch")
        for name, source in files.items():
            require((directory / name).read_bytes() == source.read_bytes(), f"{path}/{name}: source bytes differ")


def compare(directory, layers):
    digest = hashlib.sha256(CATALOG.read_bytes()).hexdigest()
    for platform in ("web", "swift", "kotlin"):
        for layer, expected in layers.items():
            name = f"{platform}-{layer}.json"
            result = read(directory / name)
            require(result["digest"] == digest, f"{name}: wrong fixture digest")
            actual = result["vectors"]
            require(actual.keys() == expected.keys(), f"{name}: different vector IDs")
            for identifier in expected:
                require(actual[identifier] == expected[identifier], f"{name}: mismatch for {identifier}")
            print(f"{name}: {len(actual)} matching results")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--sync", action="store_true")
    mode.add_argument("--compare-dir", type=Path)
    args = parser.parse_args()
    layers, fixtures = validate()
    copies(fixtures, args.sync)
    if args.compare_dir:
        compare(args.compare_dir, layers)
    else:
        print(f"{sum(map(len, layers.values()))} selection vectors, {len(fixtures)} raw fixture files")


if __name__ == "__main__":
    main()
