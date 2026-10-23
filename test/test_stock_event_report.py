import csv
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('event_report', Path(__file__).resolve().parents[1] / 'tools/stock-event-report.py')
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


class CalendarProvenanceTest(unittest.TestCase):
    def render_text(self, evidence=None, audit=None):
        with tempfile.TemporaryDirectory() as folder:
            report.render({'events': [], 'calendarEvidence': evidence}, Path(folder), audit)
            return (Path(folder)/'report-gu.md').read_text(encoding='utf-8')

    def test_documented_crosscheck_retains_limited_claim(self):
        text = self.render_text({'status': 'VERIFIED_WITH_DOCUMENTED_CROSSCHECK'})
        self.assertIn('VERIFIED_WITH_DOCUMENTED_CROSSCHECK', text)
        self.assertIn('સંપૂર્ણ તપાસનો દાવો નથી', text)

    def test_explicit_incomplete_audit_overrides_embedded_evidence(self):
        text = self.render_text({'status': 'VERIFIED_WITH_DOCUMENTED_CROSSCHECK'},
                                {'status': 'KNOWN_INCOMPLETE', 'knownMissingSessions': ['2026-02-01']})
        self.assertIn('2026-02-01', text)
        self.assertNotIn('VERIFIED_WITH_DOCUMENTED_CROSSCHECK', text)

    def test_absent_evidence_never_claims_crosscheck(self):
        self.assertNotIn('VERIFIED_WITH_DOCUMENTED_CROSSCHECK', self.render_text())


if __name__ == '__main__':
    unittest.main()
