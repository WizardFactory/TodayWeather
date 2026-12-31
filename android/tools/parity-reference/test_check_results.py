import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('results', Path(__file__).with_name('check-results.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ExecutedCoverageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.manifest = {'sizes': ['320x694'], 'languages': ['en-US'], 'sets': {
            'air': {'testSuites': ['AirScreenshotTest'], 'cases': [{'tolerance': '{lang}/station'}]}}}

    def report(self, output='air-compare 320x694/en-US/station ImageDiff(width=640)', name='AirScreenshotTest', **counts):
        root = ET.Element('testsuite', name='example.' + name, tests='1', **{k: str(v) for k, v in counts.items()})
        ET.SubElement(root, 'system-out').text = output
        ET.ElementTree(root).write(self.root / ('TEST-' + name + '.xml'))

    def verify(self):
        return module.verify_results(self.root, self.manifest)

    def test_accepts_the_declared_case_from_a_successful_owner(self):
        self.report()
        self.assertEqual({'expected': 1, 'observed': 1, 'problems': []}, self.verify())

    def test_missing_execution_fails_even_when_the_test_class_passed(self):
        self.report(output='air-compare historical/en-US/station ImageDiff(width=640)')
        self.assertEqual(0, self.verify()['observed'])
        self.assertIn('missing executed comparison', self.verify()['problems'][0])

    def test_wrong_test_class_cannot_supply_a_receipt(self):
        self.report(name='AnotherTest')
        self.assertEqual(0, self.verify()['observed'])

    def test_registered_owner_cannot_report_another_sets_comparison(self):
        self.manifest['sets']['push'] = {'testSuites': ['AlarmsScreenshotTest'], 'cases': []}
        self.report(name='AlarmsScreenshotTest')
        result = self.verify()
        self.assertEqual(0, result['observed'])
        self.assertIn('output belongs to another suite', result['problems'][0])

    def test_failed_or_skipped_execution_is_not_accepted(self):
        for field in ['failures', 'errors', 'skipped']:
            self.report(**{field: 1})
            self.assertTrue(self.verify()['problems'])

    def test_undeclared_cases_and_malformed_reports_fail(self):
        self.report(output='air-compare 320x694/en-US/extra ImageDiff(width=640)')
        self.assertTrue(any('undeclared' in p for p in self.verify()['problems']))
        (self.root / 'TEST-broken.xml').write_text('<testsuite')
        self.assertTrue(any('TEST-broken' in p for p in self.verify()['problems']))

    def test_malformed_comparison_does_not_satisfy_the_active_case(self):
        self.report(output='air-compare 320x694/en-US/station')
        self.assertEqual({
            'expected': 1, 'observed': 0,
            'problems': ['missing executed comparison: air/320x694/en-US/station'],
        }, self.verify())

    def test_historical_case_neither_requires_nor_accepts_a_matrix_receipt(self):
        self.manifest['sets']['air']['cases'].append({'tolerance': '{lang}/retired', 'historical': True})
        self.report()
        self.assertEqual({'expected': 1, 'observed': 1, 'problems': []}, self.verify())

        self.report(output='air-compare 320x694/en-US/retired ImageDiff(width=640)')
        result = self.verify()
        self.assertEqual(0, result['observed'])
        self.assertIn('undeclared comparison', result['problems'][0])

    def test_only_boolean_true_exempts_a_comparison(self):
        case = self.manifest['sets']['air']['cases'][0]
        for value in ('true', 'false', 1, False):
            with self.subTest(value=value):
                case['historical'] = value
                self.assertEqual({
                    'expected': 1, 'observed': 0,
                    'problems': ['missing executed comparison: air/320x694/en-US/station'],
                }, self.verify())


class CheckedInCoverageTest(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads(Path(__file__).with_name('coverage.json').read_text())

    def test_push_foreground_is_the_only_historical_case(self):
        marked = [
            (name, case['image'], case['tolerance'], case['historical'])
            for name, entry in self.manifest['sets'].items()
            for case in entry['cases']
            if 'historical' in case
        ]
        self.assertEqual(1, len(marked))
        name, image, tolerance, historical = marked[0]
        self.assertEqual(('push', '{lang}/foreground.png', '{lang}/foreground'), (name, image, tolerance))
        self.assertIs(historical, True)

    def test_manifest_requires_all_active_rows_including_push_intro(self):
        with tempfile.TemporaryDirectory() as directory:
            result = module.verify_results(directory, self.manifest)
        self.assertEqual(1056, result['expected'])
        self.assertEqual(0, result['observed'])
        missing = set(result['problems'])
        for size in ('320x694', '360x780', '384x832', '412x892'):
            for lang in ('en-US', 'ko-KR'):
                with self.subTest(size=size, lang=lang):
                    self.assertIn(f'missing executed comparison: push/{size}/{lang}/intro', missing)
                    self.assertNotIn(f'missing executed comparison: push/{size}/{lang}/foreground', missing)


if __name__ == '__main__':
    unittest.main()
