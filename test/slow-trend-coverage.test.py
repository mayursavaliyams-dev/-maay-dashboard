import gzip
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parents[1] / "tools" / "slow-trend-coverage.py"
spec = importlib.util.spec_from_file_location("coverage_audit", MODULE)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class CoverageAuditTests(unittest.TestCase):
    def test_poll_cannot_refresh_old_trade(self):
        state = {}
        audit.observe({"r": 99000, "t": 1000, "ltp": 80}, 100000, 90000, state, False)
        self.assertEqual(state["receivedAt"], 99000)
        self.assertNotIn("tradeAt", state)
        self.assertFalse(audit.row_measures({}, state, 100000, 60)["fresh5s"])

    def test_uses_both_clocks_and_dated_close(self):
        state = {}
        audit.observe({"r": 98900, "t": 97000, "ltp": 120}, 100000, 90000, state, False)
        v = audit.row_measures({}, state, 100000, 100)
        self.assertTrue(v["fresh5s"])
        self.assertEqual(v["moveFromDatedClosePct"], 20.0)
        self.assertIsNone(audit.row_measures({}, state, 100000, None)["moveFromDatedClosePct"])
        self.assertFalse(audit.row_measures({}, state, 103000, 100)["fresh5s"])

    def test_future_or_late_arrival_excluded(self):
        state = {}
        audit.observe({"r": 7000, "t": 19000, "ltp": 10}, 10000, 0, state, False)
        self.assertNotIn("tradeAt", state)
        audit.observe({"r": 10001, "t": 9800, "ltp": 11}, 10000, 0, state, False)
        self.assertNotIn("tradeAt", state)

    def test_latest_future_packet_replaces_cache_but_does_not_erase_an_observed_trade(self):
        state = {}
        audit.observe({"r": 9950, "t": 9800, "ltp": 11}, 10000, 0, state, False)
        audit.observe({"r": 9999, "t": 10100, "ltp": 12}, 10000, 0, state, False)
        measured = audit.row_measures({}, state, 10000, None)
        self.assertTrue(measured["fresh5s"])
        self.assertFalse(measured["latestPacketBothClocks5s"])
        self.assertFalse(measured["latestPacketAdmissible5s"])

    def test_exact_cutoff_included_and_excessive_clock_skew_flagged(self):
        state = {}
        audit.observe({"r": 8000, "t": 10000, "ltp": 11}, 10000, 0, state, False)
        measured = audit.row_measures({}, state, 10000, None)
        self.assertTrue(measured["latestPacketBothClocks5s"])
        self.assertFalse(measured["latestPacketAdmissible5s"])
        audit.observe({"r": 10000, "t": 10000, "ltp": 11}, 10000, 0, state, False)
        audit.observe({"r": 10001, "t": 10001, "ltp": 13}, 10000, 0, state, False)
        self.assertTrue(audit.row_measures({}, state, 10000, None)["latestPacketAdmissible5s"])
        self.assertEqual(state["receivedAt"], 10000)

    def test_most_recent_invalid_book_cancels_older_book(self):
        state = {}
        audit.observe({"r": 7000, "t": 7000, "b": [[3]], "a": [[4]]}, 10000, 0, state, True)
        audit.observe({"r": 8000, "t": 7900, "b": [[4]], "a": []}, 10000, 0, state, True)
        self.assertFalse(audit.row_measures({}, state, 10000, None)["bookReceipt5s"])

    def test_reads_sealed_and_open_gzip_members_without_partial_line(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "ticks.gz"
            p.write_bytes(gzip.compress(b'{"id":1}\n') + gzip.compress(b'{"id":2}\n{"id":')[:-4])
            meta = {}
            self.assertEqual([json.loads(x)["id"] for x in audit.json_lines(p, meta)], [1, 2])
            self.assertFalse(meta["sealed"])
            self.assertGreater(meta["partialLineBytes"], 0)

    def test_bhav_must_carry_exact_internal_day(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            path = root / "bt-data/bhav-equity/eq-20261125.csv.gz"
            path.parent.mkdir(parents=True)
            with gzip.open(path, "wt") as f:
                f.write("date,sym,close\n2026-11-23,MCX,1\n2026-11-25,MCX,3565\n")
            self.assertEqual(audit.closes(root, "2026-11-25"), {"MCX": 3565.0})
            self.assertEqual(audit.closes(root, "2026-11-24"), {})


if __name__ == "__main__":
    unittest.main()
