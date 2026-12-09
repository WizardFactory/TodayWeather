#!/usr/bin/env python3
"""Cases for ios/tools/watch_test_summary.py, the Watch release job's verdict (#3340). Run in PR CI."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from watch_test_summary import verdict  # noqa: E402


def summary(total, passed, failed, skipped):
    return {"totalTestCount": total, "passedTests": passed, "failedTests": failed, "skippedTests": skipped}


class VerdictTests(unittest.TestCase):
    def test_no_test_ran(self):
        self.assertEqual(verdict(summary(0, 0, 0, 0)), (False, "no test passed"))

    def test_a_failure(self):
        self.assertEqual(verdict(summary(155, 154, 1, 0)), (False, "failed tests"))

    def test_everything_skipped(self):
        self.assertEqual(verdict(summary(155, 0, 0, 155)), (False, "no test passed"))

    def test_some_skipped(self):
        self.assertEqual(verdict(summary(155, 150, 0, 5)), (False, "skipped tests"))

    def test_all_passed(self):
        self.assertEqual(verdict(summary(155, 155, 0, 0)), (True, "all tests passed"))

    def test_missing_counts(self):
        self.assertEqual(verdict({"totalTestCount": 155}), (False, "summary lacks test counts"))


if __name__ == "__main__":
    unittest.main()
