#!/usr/bin/env python3
"""Judge an `xcresulttool get test-results summary` JSON for the Watch release job (ios-release.yml, #3340).

A run passes only when tests ran and every one of them passed: at least one passed test, no failed test and no
skipped test. An empty test action, a run that skipped everything and a run with a failure all fail the job.
Prints one line with the counts.

    python3 ios/tools/watch_test_summary.py <summary.json>
"""
import json
import sys

KEYS = ("totalTestCount", "passedTests", "failedTests", "skippedTests")


def verdict(summary):
    """Returns (passed, reason)."""
    counts = {k: summary.get(k) for k in KEYS}
    if any(not isinstance(v, int) for v in counts.values()):
        return False, "summary lacks test counts"
    if counts["totalTestCount"] <= 0 or counts["passedTests"] <= 0:
        return False, "no test passed"
    if counts["failedTests"] != 0:
        return False, "failed tests"
    if counts["skippedTests"] != 0:
        return False, "skipped tests"
    return True, "all tests passed"


def main(path):
    summary = json.load(open(path))
    passed, reason = verdict(summary)
    print("TWWatchTests " + ", ".join("%s=%s" % (k, summary.get(k)) for k in KEYS) + " (" + reason + ")")
    return 0 if passed else 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
