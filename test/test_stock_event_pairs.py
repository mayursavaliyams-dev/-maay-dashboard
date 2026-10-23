import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('pairs', Path(__file__).resolve().parents[1]/'tools/stock-event-pairs.py')
pairs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pairs)


def row(id, status, matched=None, comparable=True):
    event = dict(id=id, symbol='X')
    if matched:
        event['matchedEventId'] = matched
    return dict(event=event, reactionSession='2024-01-01',
                lags={str(lag):dict(status=status, primaryComparable=comparable) for lag in (2, 3, 5)})


class PairsTest(unittest.TestCase):
    def test_matched_denominator_excludes_both_when_one_missing(self):
        data = dict(events=[row('a','SPIKE'),row('b','NO_SPIKE'),row('c','SPIKE')],
                    controls=[row('ca','NO_SPIKE','a'),row('cb','SPIKE','b'),row('cc','MISSING','c')])
        result = pairs.compare(data)['lags']['2']
        self.assertEqual(result['pairedEvaluable'], 2)
        self.assertEqual(result['pairedSpikeRateDifferencePp'], 0)
        self.assertEqual(result['repeatedControlUses'], 1)
        self.assertEqual(result['excluded'], {'MISSING': 1})

    def test_special_control_and_absent_control(self):
        data = dict(events=[row('a','SPIKE'),row('b','SPIKE')], controls=[row('ca','SPIKE','a',False)])
        result = pairs.compare(data)['lags']['2']
        self.assertIsNone(result['pairedSpikeRateDifferencePp'])
        self.assertEqual(result['excluded'], {'SPECIAL_SESSION': 1, 'NO_CONTROL': 1})

    def test_duplicate_pair_is_rejected(self):
        with self.assertRaises(ValueError):
            pairs.compare(dict(events=[row('a','SPIKE')], controls=[row('c','SPIKE','a'),row('d','SPIKE','a')]))


if __name__ == '__main__':
    unittest.main()
