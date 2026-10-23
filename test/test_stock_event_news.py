import importlib.util
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

spec = importlib.util.spec_from_file_location("news", Path(__file__).parents[1] / "tools/stock-event-news.py")
news = importlib.util.module_from_spec(spec)
spec.loader.exec_module(news)


class LedgerTests(unittest.TestCase):
    def test_date_only_delays_availability(self):
        self.assertEqual(news.available("2024-04-06", None), "2024-04-07T00:00:00+05:30")
        self.assertIsNone(news.iso("2024-04-06T09:00:00"))

    def test_retrospective_not_backdated(self):
        row = next(r for r in news.seed_rows() if r["status"] == "RETROSPECTIVE_REFERENCE")
        self.assertEqual(row["event_date"], "2025-03-10")
        self.assertGreater(row["available_at"][:10], row["event_date"])
        self.assertEqual(row["timing"], "RETROSPECTIVE")
        self.assertIsNone(row["knownBeforeEvent"])

    def test_unknown_eligibility_and_no_causality(self):
        for row in news.seed_rows():
            self.assertEqual(row["eligibility"], "UNKNOWN")
            self.assertFalse(row["causalClaim"])
        self.assertTrue(any(r["status"] == "ALLEGATION" for r in news.seed_rows()))
        self.assertTrue(any(r["status"] == "CORRECTION" for r in news.seed_rows()))
        foreign = next(r for r in news.seed_rows() if r["symbol"] == "ADANIGREEN")
        self.assertFalse(foreign["joinEligible"])
        self.assertIsNone(foreign["collectorAvailableAt"])
        self.assertEqual(foreign["available_at"], "2024-11-22T00:00:00-05:00")

    def test_local_timestamp_attribution_and_malformed(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "data/nse-filings").mkdir(parents=True)
            records = [
                dict(symbol="ABC", subject="CEO appointment", sortTime="2025-02-03 18:00:00",
                     seenAt="2025-02-03T13:00:00Z", file="https://nsearchives.nseindia.com/a.pdf"),
                dict(symbol="ABC", subject="No time", file="https://example.com/missing"),
            ]
            (root / "data/nse-filings/2025-02-03.jsonl").write_text(
                "\n".join(json.dumps(r) for r in records) + "\n{broken", encoding="utf-8")
            rows, audit = news.local_rows(root)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["publishedAt"], "2025-02-03T18:00:00+05:30")
            self.assertEqual(rows[0]["collectorAvailableAt"], "2025-02-03T13:00:00+00:00")
            self.assertEqual(rows[0]["available_at"], "2025-02-03T13:00:00+00:00")
            self.assertEqual(rows[0]["publicAvailabilityAt"], "2025-02-03T18:00:00+05:30")
            self.assertFalse(rows[0]["attributionVerified"])
            self.assertEqual(rows[0]["status"], "UNREVIEWED")
            self.assertEqual(audit["nse-filings"]["malformed"], 1)
            self.assertEqual(audit["nse-filings"]["missingPublication"], 1)

    def test_invalid_rows_and_determinism(self):
        self.assertIsNone(news.canonical("ABC", "2020-01-01", "x", "https://example.com"))
        self.assertIsNone(news.canonical("ABC", "2025-01-01", "x", "javascript:x"))
        self.assertEqual(news.seed_rows(), news.seed_rows())

    def test_windows_and_symbol_encoding(self):
        windows = list(news.monthly_windows())
        self.assertEqual(str(windows[0][0]), "2021-10-20")
        self.assertEqual(str(windows[-1][1]), "2026-10-19")
        self.assertEqual(len(windows), 61)
        self.assertIn("symbol=M%26M", news.nse_url("M&M", *windows[0]))
        for prior, current in zip(windows, windows[1:]):
            self.assertEqual(prior[1] + news.dt.timedelta(days=1), current[0])

    def test_source_block_stops_and_records_without_zero_event_claim(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch.object(news.urllib.request, "urlopen", side_effect=TimeoutError) as fetch:
                result = news.fetch_nse(["ABC", "DEF"], Path(folder), 5)
                self.assertEqual(fetch.call_count, 1)
            self.assertEqual(result["status"], "SOURCE_UNAVAILABLE")
            record = json.loads((Path(folder) / "news-nse-ABC-2021-10.json").read_text())
            self.assertFalse(record["complete"])
            self.assertNotIn("rows", record)

    def test_fetch_cache_resume_and_budget(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, limit): return b'[{"symbol":"ABC"}]'
        with tempfile.TemporaryDirectory() as folder:
            with patch.object(news.urllib.request, "urlopen", return_value=Response()) as fetch, patch.object(news.time, "sleep"):
                news.fetch_nse(["ABC"], Path(folder), 1)
                news.fetch_nse(["ABC"], Path(folder), 1)
                self.assertEqual(fetch.call_count, 2)
                self.assertIn("from_date=01-11-2021", fetch.call_args.args[0])
            self.assertEqual(len(list(Path(folder).glob("news-nse-ABC-*.json"))), 2)

    def test_sebi_listing_parser_and_no_empty_on_block(self):
        text = '''1 to 2 of 50 records<table>
        <tr><td>Sep 09, 2024</td><td>Orders</td><td><a href="/order.html">Infosys Ltd.</a></td></tr>
        <tr><td>Sep 09, 2024</td><td>Orders</td><td><a href="https://evil.example/o">Bad host</a></td></tr>
        </table>'''
        rows, total = news.parse_sebi_listing(text)
        self.assertEqual(total, 50)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["date"], "2024-09-09")
        self.assertEqual(news.parse_sebi_listing("Unauthorized activity"), ([], None))
        self.assertEqual(news.parse_sebi_listing("No record(s) available."), ([], 0))

    def test_sebi_attribution_does_not_confuse_hcl_infosystems(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            (path / "news-sebi-INFY.json").write_text(json.dumps(dict(
                status="FETCHED", symbol="INFY", query="Infosys", fetchedAt="2026-10-20T12:00:00+05:30",
                truncated=True, rows=[
                    dict(date="2024-09-09", title="Order Infosys Ltd", type="Orders", url="https://www.sebi.gov.in/a"),
                    dict(date="2024-09-09", title="Order HCL Infosystems Ltd", type="Orders", url="https://www.sebi.gov.in/b")])))
            rows = news.sebi_rows(path)
            self.assertEqual(len(rows), 1)
            self.assertFalse(rows[0]["orderOutcomeVerified"])
            self.assertTrue(rows[0]["searchTruncated"])
            self.assertEqual(len(json.loads((path / "news-sebi-exclusions.json").read_text())), 1)
            self.assertEqual(news.sebi_rows(path), rows)

    def test_alias_period_filters_before_normalization(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            cache = dict(status="FETCHED", symbol="OLD", query="Company", fetchedAt="2026-10-20T12:00:00+05:30",
                         validFrom="2021-10-20", validTo="2023-10-26", truncated=False,
                         queryNameEvidence={"sourceFile": "official.csv"},
                         rows=[dict(date=d, title="Company order", type="Orders", url=f"https://www.sebi.gov.in/{d}")
                               for d in ["2023-10-26", "2023-10-27"]])
            (path / "news-sebi-OLD-alias-x.json").write_text(json.dumps(cache))
            rows = news.sebi_rows(path)
            self.assertEqual([r["event_date"] for r in rows], ["2023-10-26"])
            self.assertEqual(rows[0]["queryNameEvidence"]["sourceFile"], "official.csv")

    def test_case_stages_and_timezone_do_not_create_lookahead(self):
        rows = news.case_rows()
        self.assertEqual(len(rows), 26)
        self.assertEqual(len({r["eventGroupId"] for r in rows}), 26)
        self.assertTrue(all(r["predictiveValidationEligible"] is False for r in rows))
        initial = next(r for r in rows if r["caseGroupId"] == "ADANI_US" and r["caseStage"] == "INITIAL")
        self.assertEqual(news.date_of(initial["timestampSourceUtc"]), "2024-11-21")
        self.assertEqual(news.iso(initial["available_at"]), "2024-11-21T02:40:13+05:30")
        self.assertFalse(initial["joinEligible"])
        court = next(r for r in rows if r["status"] == "JUDICIAL_DIRECTIONS")
        self.assertGreater(court["available_at"][:10], "2023-01-27")
        with tempfile.TemporaryDirectory() as folder:
            news.write_case_pack(Path(folder))
            pack = json.loads((Path(folder) / "news-case-pack.json").read_text(encoding="utf-8"))
            self.assertEqual(len(pack["cases"]), 12)
            self.assertFalse(pack["completeLegalHistory"])
        lifted = next(r for r in rows if r["caseGroupId"] == "IIFL_GOLD" and r["caseStage"] == "LATER_OUTCOME")
        self.assertEqual(lifted["event_date"], "2024-09-19")
        self.assertEqual(lifted["available_at"][:10], "2025-06-25")
        self.assertFalse(lifted["joinEligible"])
        asirvad = next(r for r in rows if r["caseGroupId"] == "MANAPPURAM_ASIRVAD" and r["caseStage"] == "INITIAL")
        self.assertEqual(asirvad["available_at"][:10], "2024-10-19")
        self.assertFalse(asirvad["initialReactionExecutable"])
        policy = next(r for r in rows if r["caseGroupId"] == "POLICYBZR_DISTRIBUTION" and r["caseStage"] == "INITIAL")
        self.assertEqual(policy["available_at"], policy["firstSeenAt"])
        self.assertGreater(news.dt.datetime.fromisoformat(policy["available_at"]),
                           news.dt.datetime.fromisoformat("2026-09-24T09:15:00+05:30"))

    def test_query_plan_requires_source_and_valid_period(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            plan = path / "plan.json"
            plan.write_text(json.dumps([dict(symbol="ABC", queryName="Company",
                                             validFrom="2023-02-01", validTo="2023-01-01", sourceFile="x.csv")]))
            with patch.object(news.urllib.request, "urlopen") as fetch:
                with self.assertRaises(ValueError):
                    news.fetch_sebi_plan(plan, path, 1)
                fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
