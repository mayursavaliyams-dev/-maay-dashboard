'use strict';
/**
 * propicks-track — a return is only computed from a corroborated anchor.
 * Run: node test/propicks-track.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — measured 2026-09-08
 *
 * `data/investing-propicks.json` holds 13 stocks captured from a screenshot,
 * each with a `priceWhenAdded` and a `pickedAt`, and none with a current price.
 *
 * Filling in live prices takes one call and produces a tidy table of returns from
 * +200.4% to -72.8%. Every figure in it would be wrong: checked against the real
 * close on the stated pick date, **all 13 anchors disagree**, by -75% to +156%.
 * The symbols are right; all 13 carry the *same* pick date, which a real pick
 * history never would.
 *
 * So the assertions below are all about one rule: a return is a measurement, and
 * a measurement from an uncorroborated anchor is a fabricated number wearing the
 * shape of one.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const T = require(path.join(ROOT, 'propicks-track.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* Injected history and quotes: every branch below is exercised without a
   network, including the ones that matter most, which are the missing ones. */
const HIST = {
  GOODCO: [{ date: new Date('2025-08-01'), close: 100 }],
  BADCO: [{ date: new Date('2025-08-01'), close: 400 }],
  HOLIDAY: [{ date: new Date('2025-08-04'), close: 50 }],
  NOHIST: [],
};
const chart = async (sym) => ({ quotes: HIST[sym.replace('.NS', '')] || [] });
const quotes = async (syms) => ({
  quotes: new Map(syms.filter((s) => s !== 'NOQUOTE').map((s) => [s, { price: 120, changePct: 1.1 }])),
  missing: syms.filter((s) => s === 'NOQUOTE'), error: null,
});
const deps = { chart, quotes };

console.log('propicks-track\n');

(async () => {

/* ── §1 — the anchor check, which is the whole file ─────────────────────────*/
console.log('  §1 — was the pick really added at that price?');

const good = await T.verifyAnchor('GOODCO', '2025-08-01', 101, deps);
ok(good.status === 'MATCH' && good.actual === 100,
  'a claimed entry within tolerance of the real close is a MATCH');

const bad = await T.verifyAnchor('BADCO', '2025-08-01', 198.95, deps);
ok(bad.status === 'MISMATCH' && bad.gapPct < -40,
  'a claimed 198.95 against a real close of 400 is a MISMATCH — this is the KOLTEPATIL case from '
  + 'the real file, where the claimed entry was less than half the actual close');
ok(/would be fabricated/.test(bad.reason),
  'and the reason says what a return from it would be');

const hol = await T.verifyAnchor('HOLIDAY', '2025-08-02', 50, deps);
ok(hol.status === 'MATCH' && hol.actual === 50,
  'a pick dated on a non-trading day corroborates against the NEXT session, rather than failing');

const noHist = await T.verifyAnchor('NOHIST', '2025-08-01', 100, deps);
ok(noHist.status === 'UNVERIFIABLE' && /NOT the same as a wrong price/.test(noHist.reason),
  'no history at all is UNVERIFIABLE, NOT a mismatch — one says the claim is wrong, the other says '
  + 'it could not be checked, and merging them would condemn every newly added pick');

for (const [claimed, date, why] of [[null, '2025-08-01', 'no claimed price'],
                                    [100, null, 'no pick date'],
                                    [100, 'not-a-date', 'an unparseable date']]) {
  const r = await T.verifyAnchor('GOODCO', date, claimed, deps);
  ok(r.status === 'UNVERIFIABLE', `${why} is UNVERIFIABLE, not a pass and not a failure`);
}

/* ── §2 — no return without a corroborated anchor ───────────────────────────*/
console.log('\n  §2 — the rule');

const store = {
  GOODCO: { propicks: [{ pickedAt: '2025-08-01', priceWhenAdded: 100, strategy: 'S' }] },
  BADCO: { propicks: [{ pickedAt: '2025-08-01', priceWhenAdded: 198.95, strategy: 'S' }] },
  NOHIST: { propicks: [{ pickedAt: '2025-08-01', priceWhenAdded: 100 }] },
  NOQUOTE: { propicks: [{ pickedAt: '2025-08-01', priceWhenAdded: 100 }] },
};
const res = await T.track(store, deps);
const by = (s) => res.rows.find((r) => r.symbol === s);

ok(by('GOODCO').status === 'MEASURED' && by('GOODCO').returnPct === 20,
  'a corroborated anchor at 100 with a live price of 120 measures +20%');
ok(by('BADCO').status === 'UNVERIFIED_ANCHOR' && by('BADCO').returnPct === null,
  'a MISMATCHED anchor produces NO return — not a return with a caveat, and not a zero');
ok(by('NOHIST').status === 'UNVERIFIABLE_ANCHOR' && by('NOHIST').returnPct === null,
  'and neither does an unverifiable one');
ok(by('NOQUOTE').status === 'NO_QUOTE' && by('NOQUOTE').returnPct === null
  && /Not a flat return/.test(by('NOQUOTE').note),
  'no live price is NO_QUOTE — explicitly not a flat return');
ok(res.rows.every((r) => r.returnPct === null || r.status === 'MEASURED'),
  'across every row, a return exists only where the anchor was corroborated');

/* The measured return uses the REAL close, not the claimed one. */
ok(by('GOODCO').returnPct === 20 && by('GOODCO').anchor.actual === 100,
  'and it is measured from the real close, so a claim that merely passes tolerance cannot skew it');

/* ── §3 — no aggregate from the survivors of a data check ───────────────────*/
console.log('\n  §3 — the average that is not reported');

ok(res.aggregate === null,
  'NO average return is published');
ok(/selection rule, not a result/.test(res.aggregateNote),
  'and the reason is stated: averaging the rows that happened to survive a data check is a '
  + 'selection rule, and the worst possible one — it keeps whichever picks had clean data');
ok(res.measurable === 1 && res.total === 4,
  `it reports ${res.measurable} of ${res.total} measurable instead, which is the honest headline`);

const noneOk = await T.track({ BADCO: store.BADCO }, deps);
ok(noneOk.aggregate === null && /This is not a 0% return/.test(noneOk.aggregateNote),
  'and when nothing is measurable it says so rather than reporting zero');

/* ── §4 — the importer, which is what replaces a password ───────────────────*/
console.log('\n  §4 — an export, not a login');

const csv = 'Symbol,Company,Date Added,Price When Added,Strategy\n'
          + 'RELIANCE,Reliance Industries,01/08/2025,2900.50,Value\n'
          + 'INFY.NS,Infosys,2025-08-15,1550,Growth\n';
const p = T.parseExport(csv);
ok(p.ok && p.count === 2, 'a CSV export with a header parses');
ok(p.stocks.INFY && !p.stocks['INFY.NS'],
  'a .NS suffix is stripped, so the symbol matches the rest of the system');
ok(p.stocks.RELIANCE.propicks[0].pickedAt === '2025-08-01',
  'dd/mm/yyyy is normalised to ISO');
ok(p.stocks.INFY.propicks[0].pickedAt === '2025-08-15', 'and an ISO date is kept');
ok(p.stocks.RELIANCE.propicks[0].priceWhenAdded === 2900.5, 'the entry price is a number');

const tsv = T.parseExport('Ticker\tDate\tEntry price\nTCS\t2025-09-01\t4000\n');
ok(tsv.ok && tsv.stocks.TCS, 'a TSV export parses too — the delimiter is detected, not assumed');

const noDate = T.parseExport('Symbol,Price When Added\nTCS,4000\n');
ok(noDate.ok && noDate.stocks.TCS.propicks[0].pickedAt === null,
  'an export with NO date column gives a null pickedAt — never today\'s date');
ok(noDate.warn.some((w) => /NO DATE COLUMN/.test(w)),
  'and warns loudly, because a defaulted date is exactly what made the existing file unmeasurable: '
  + 'all 13 rows share one pick date that matches none of their prices');

const unk = T.parseExport('Symbol,Date,Entry price,Sector,Analyst\nTCS,2025-09-01,4000,IT,X\n');
ok(unk.unrecognised.length === 2 && unk.warn.some((w) => /not recognised/.test(w)),
  'columns it did not understand are REPORTED, not silently dropped');

const bad2 = T.parseExport('Company,Price\nFoo,1\n');
ok(bad2.ok === false && /no symbol column/.test(bad2.reason),
  'an export with no symbol column is refused, and says what it saw');
ok(T.parseExport('').ok === false, 'and so is an empty paste');

/* ── §5 — no credential is involved anywhere ────────────────────────────────*/
console.log('\n  §5 — nothing here logs in');

const src = require('fs').readFileSync(path.join(ROOT, 'propicks-track.js'), 'utf8');
ok(!/password|login|signin|sign_in|INVESTING_USER|INVESTING_PASS/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '')),
  'the module holds no credential, no login and no session — Investing.com publishes no retail API, '
  + 'and a password that opens a whole account is not the way to obtain a list of ticker symbols');
ok(/parseExport/.test(src),
  'the ingest path is an export the user can legitimately copy, and the prices it cannot supply are '
  + 'the ones Yahoo already gives for free');

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
