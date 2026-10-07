'use strict';
/**
 * fraud-radar — the earliest PUBLIC sign of trouble, and the ledger that records it (docs/177).
 * Run: node test/fraud-radar.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * THE LINE THIS GUARDS
 *
 *   A fraud that has not been disclosed cannot be found here, and nothing may be added
 *   that tries: it would be unpublished price-sensitive information, and trading on it
 *   is insider trading under the SEBI (PIT) Regulations. What this catches is the
 *   MOMENT IT BECOMES PUBLIC — usually the company's own Regulation 30 filing.
 *
 *   It also never says a share will fall or that a put should be bought. docs/160: of
 *   187 moves of 5% or more, only 3 had a genuine earlier news cause.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const R = require(path.join(ROOT, 'fraud-radar.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const f = (title, extra = {}) => R.classify({ title, symbols: ['AAA'], ...extra });

console.log('fraud-radar\n');

/* ── §1 what it catches ──────────────────────────────────────────────────── */
console.log('  §1 — the public channels');
{
  const filing = f('AAA Limited — Disclosure of fraud by an employee detected in the Mumbai branch', { kind: 'FILING', tier: 'A1' });
  ok(filing && filing.class === 'FRAUD_DISCLOSED' && filing.severity === 'HIGH' && /Regulation 30/.test(filing.why),
    'a company disclosing a fraud to the exchange is HIGH, and the rule that forced it is named');
  ok(/company's own filing/.test(filing.channel), 'and the channel says the company itself said it');
  const media = f('AAA reports fraud by an employee, says report');
  ok(media && media.severity === 'LOW' && /media report/.test(media.channel), 'the same thing from an outlet only is LOW, and says so');
  ok(f('Statutory auditor resigns from AAA citing lack of information', { kind: 'FILING', tier: 'A1' }).class === 'AUDITOR_EXIT', 'an auditor resigning is caught');
  ok(f('AAA orders forensic audit of its subsidiary accounts', { kind: 'FILING', tier: 'A1' }).class === 'FORENSIC_AUDIT', 'a forensic audit is caught');
  ok(f('CFO of AAA resigns with immediate effect').class === 'KEY_PERSON_EXIT', 'a CFO leaving is caught');
  ok(/not an accusation/.test(f('CFO of AAA resigns with immediate effect').why), 'and it says plainly that an exit is not an accusation');
  ok(f('AAA defaults in payment of interest on non-convertible debentures', { kind: 'FILING', tier: 'A1' }).class === 'DEFAULT', 'a payment default is caught');
  ok(f('Income Tax department search operation at AAA premises', { kind: 'FILING', tier: 'A1' }).class === 'SEARCH_SEIZURE', 'a search by an agency is caught');
  ok(f('NCLT admits AAA into corporate insolvency resolution process').class === 'INSOLVENCY', 'an insolvency admission is caught');
  ok(f('Short-seller report alleges accounting problems at AAA').class === 'SHORT_SELLER', 'a short-seller report is caught');
  ok(/stated interest, not a neutral report/.test(f('Hindenburg report on AAA').why), 'and it says the short seller profits if the price falls');
  ok(f('AAA delays submission of financial results for the quarter', { kind: 'FILING', tier: 'A1' }).class === 'DELAYED_RESULTS', 'results that cannot be filed are caught');
  ok(f('Sebi passes order against AAA and imposes penalty of Rs 2 crore').class === 'REGULATOR_ACTION', 'a regulator order is caught');
}

/* ── §2 what it refuses ──────────────────────────────────────────────────── */
console.log('\n  §2 — the traps, every one from the real archive');
{
  ok(f('ASM Technologies share price hits record high') === null,
    'a COMPANY called ASM is not the exchange\'s surveillance list (the bare abbreviation used to catch it)');
  ok(f('Company shares move under ASM framework stage 2').class === 'SURVEILLANCE', 'while the surveillance framework itself still is');
  ok(f('ITC fraud worth Rs 74,782 crore detected in FY26; Maharashtra, Gujarat lead') === null,
    'input tax credit fraud across GST is not the company called ITC');
  ok(f('Subex inks pact for fraud management solutions') === null, 'a fraud-prevention product is not a fraud');
  ok(f('AAA appoints new statutory auditors for FY27') === null, 'an appointment is not an exit');
  ok(f('Managing director retires after completion of his term') === null, 'a term ending is not a sudden exit');
  ok(f('Sebi sees no fraud in the closing auction session') === null, 'the authority saying it found nothing is not a flag');
  ok(f('Sebi proposes draft norms on related-party transactions') === null, 'rule-making is not a flag');
  ok(f('') === null && R.classify(null) === null, 'empty input is null');
}

/* ── §3 a closed case is not an open one ─────────────────────────────────── */
console.log('\n  §3 — a closure is the opposite of a red flag');
{
  const c = f('Sebi drops fraud, disclosure charges in the AAA case');
  ok(c && c.closed === true && c.severity === 'CLOSED' && /CLOSED/.test(c.name),
    'a dropped case is kept and marked CLOSED — it carries every fraud word and means the opposite');
  const scanned = R.scan([{ id: 'x', title: 'Sebi drops fraud charges against AAA', symbols: ['AAA'], publishedAt: new Date().toISOString() }], { now: Date.now() });
  ok(scanned[0].flag.severity === 'CLOSED', 'and it stays CLOSED through the scan');
}

/* ── §4 it never says what the price will do ─────────────────────────────── */
console.log('\n  §4 — no direction, ever');
{
  /* the READING itself — the fields a caller would act on. The `why` and `limit` lines
     are prose that deliberately contains "buy a put" in order to refuse it, so they are
     checked separately below. */
  const reading = [f('Sebi passes order against AAA imposing a penalty'), f('CFO of AAA resigns')]
    .map((x) => [x.class, x.name, x.severity, x.status, x.channel].join(' ')).join(' ');
  ok(!/\b(buy|sell|short|long|put|call|bullish|bearish|target|upside|downside)\b/i.test(reading),
    'the reading a caller acts on — class, name, severity, status, channel — carries no direction and no instrument');
  ok(/nothing here is a suggestion/i.test(f('CFO of AAA resigns').limit), 'and each flag carries that limit with it');
  const src = fs.readFileSync(path.join(ROOT, 'fraud-radar.js'), 'utf8');
  ok(/insider trading/i.test(src) && /must not be sought|none should be added|not try to reach it|tries to reach it/i.test(src),
    'the module states that undisclosed information is out of bounds');
}

/* ── §5 the ledger ───────────────────────────────────────────────────────── */
console.log('\n  §5 — every flag written down with the price at that moment');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-'));
  let clock = Date.parse('2026-09-18T09:00:00Z');
  const L = new R.FraudLedger({ dir: tmp, now: () => clock });
  const sig = R.scan([{ id: 'n1', title: 'AAA Limited — fraud by an employee detected', symbols: ['AAA'], tier: 'A1', kind: 'FILING',
                        publishedAt: new Date(clock - 60000).toISOString() }], { now: clock });
  ok(sig.length === 1 && sig[0].flag.severity === 'HIGH', 'the scan found the filing');
  const w = L.record(sig, new Map([['AAA', { spot: 100, atmStrike: 100, ce: 5, pe: 4, at: '2026-09-18T08:55:00.000Z' }]]), clock);
  ok(w.written === 1 && w.error === null, 'it is written once');
  const row = L.read('2026-09-18').rows[0];
  ok(row.price.spot === 100 && row.price.ce === 5 && row.resolution === null && /question, not an answer/.test(row.resolutionNote),
    'the row keeps the price at that moment and says it is still a question, not an answer');
  ok(L.record(sig, null, clock).written === 0, 'the same flag is not written twice');
  const noCtx = new R.FraudLedger({ dir: path.join(tmp, 'b'), now: () => clock });
  noCtx.record(R.scan([{ id: 'n2', title: 'BBB Limited — payment default on NCDs', symbols: ['BBB'], tier: 'A1', kind: 'FILING', publishedAt: new Date(clock).toISOString() }], { now: clock }), null, clock);
  const r2 = noCtx.read('2026-09-18').rows[0];
  ok(r2.price === null && /none is invented/.test(r2.priceWhy), 'a stock with no price at that moment records null, and says why — never a guessed price');
  const h = L.history('AAA', { days: 2, now: clock });
  ok(h.rows.length === 1 && L.history('ZZZ', { days: 2, now: clock }).note.includes('not "nothing is wrong"'),
    'history reads back, and an empty one says "nothing was published and seen", not "nothing is wrong"');
  /* a failed write must not swallow the flag */
  const bad = new R.FraudLedger({ dir: path.join(tmp, 'c'), now: () => clock });
  const real = fs.appendFileSync; fs.appendFileSync = () => { throw new Error('disk full'); };
  let res; try { res = bad.record(sig, null, clock); } finally { fs.appendFileSync = real; }
  ok(res.error === 'disk full' && bad.stats.writeErrors === 1 && bad.record(sig, null, clock).written === 1,
    'a failed write is reported and retried — the flag is not lost');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §6 wired ────────────────────────────────────────────────────────────── */
console.log('\n  §6 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/app\.get\('\/api\/fraud-radar\/live'/.test(server) && /app\.get\('\/api\/fraud-radar\/history'/.test(server), 'the live and history routes exist');
  ok(/_fraudLedger\.record\(flags, ctx, now\)/.test(server), 'every scan is written to the ledger with the price context');
  ok(/kind: 'fraud-red-flag'/.test(server) && /sig\.flag\.severity !== 'HIGH'/.test(server), 'only a HIGH flag raises an inbox alert');
  ok(/unpublished price-sensitive information/i.test(server), 'and the route states the boundary');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'option-chains.html'), 'utf8');
  ok(/REDFLAG/.test(page) && /🚩/.test(page) && /put ખરીદવાની સલાહ તો બિલકુલ નથી/.test(page),
    'the page has the filter and says in Gujarati that it is not a suggestion to buy a put');
}

console.log(`\n${pass} assertions passed`);
