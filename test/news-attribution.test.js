'use strict';
/**
 * news-attribution — every F&O stock can be named by a headline, and no
 * headline names the wrong one.
 * Run: node test/news-attribution.test.js
 *
 * @test:unit @test:regression @test:boundary
 *
 * Measured 2026-09-15: the hand-written alias table covered 46 of 210 F&O
 * symbols, so 164 stocks could never receive a news catalyst however loud the
 * news. The gap is filled from the instrument masters by whole name. The risk
 * that creates is the opposite one — a generic or partial name claiming another
 * company's headline — and that is what most of these assertions guard.
 */
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { STOCKS, detectStocks } = require(path.join(ROOT, 'news-engine.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('news-attribution\n');

const uni = require(path.join(ROOT, 'data', 'stock-universe.json')).stocks.filter((r) => r.f === 1).map((r) => String(r.s).toUpperCase());
const have = new Set(STOCKS.map((r) => r[0]));
const covered = uni.filter((s) => have.has(s)).length;
ok(covered >= 190, `${covered} of ${uni.length} F&O symbols have at least one alias (was 46)`);
ok(STOCKS.filter((r) => r[3] === 'generated').length > 100, 'generated rows are marked as generated, so curated and derived aliases can be told apart');

const stocks = (t) => detectStocks(t).stocks;
ok(stocks('Reserve Bank of India holds repo rate').length === 0, '"Reserve Bank of India" attributes NOTHING — "bank" alone is excluded as generic');
ok(stocks('State Bank of India cuts deposit rates').join() === 'SBIN', '"State Bank of India" is SBIN only');
ok(!stocks('City Union Bank Q2 profit up').includes('UNIONBANK'), '"City Union Bank" does not claim UNIONBANK — a substring of another listed name is never an alias');
ok(stocks('Biocon gets USFDA nod for biosimilar').includes('BIOCON'), 'a distinctive one-word brand (Biocon) attributes');
ok(!stocks('Container volumes at ports rise').includes('CONCOR'), 'a generic one-word name ("container") never attributes');
/* CHANGED 2026-09-18: the exchange renamed Zomato to ETERNAL, and the curated row was
   renamed with it, so "eternal" IS now that company's name. The old assertion — written
   when ZOMATO was the ticker and "eternal" was only an English adjective — was inverted.
   Measured over the 65-day archive before changing it: all 41 items containing the word
   "eternal" are about the company ("Eternal among 4 stocks flashing bullish signals",
   "Eternal's investors can prepare for..."), and none use it as an adjective.
   The GENERATED path still refuses generic one-word names; this is a curated alias. */
ok(stocks('Eternal among 4 stocks flashing bullish signals').includes('ETERNAL'), '"Eternal" attributes ETERNAL — the exchange renamed Zomato, and the curated row was renamed with it');
ok(stocks('Zomato delivery volumes rise').includes('ETERNAL'), 'and the old name still points at the same company, so history stays readable');
ok(require(path.join(ROOT, 'news-engine.js')).STOCKS.some((r) => r[0] === 'ETERNAL' && !r[3]), 'the claim comes from the curated row, not from a generated one-word alias');
ok(stocks('Coforge bags large deal from US insurer').includes('COFORGE'), 'Coforge attributes');
ok(!stocks('Abbott India launches drug').includes('ABB'), '"Abbott" does not attribute ABB — derived aliases match whole words only');
ok(stocks('ABB India bags order').includes('ABB'), 'while "ABB India" does');
ok(stocks('LIC raises stake in ITC').includes('LICI') && stocks('LIC raises stake in ITC').includes('ITC'), '"LIC" attributes LICI (curated) beside ITC');
ok(!stocks('NMDC Steel plant commissioned').includes('NMDC') && stocks('NMDC iron ore output up').includes('NMDC'), 'longest match wins: "NMDC Steel" is not NMDC, "NMDC iron ore" is');
ok(!stocks('Siemens Energy India lists').includes('SIEMENS') && stocks('Siemens India order book').includes('SIEMENS'), '"Siemens Energy" is not SIEMENS');

/* ── the arm that shares the brand ──────────────────────────────────────────────
   Measured 2026-09-18 over 23,760 archived items: 236 claims came from a sibling that
   shares the parent's brand — SBI Funds, SBI Life, Airtel Payments Bank, L&T Technology
   Services, Kotak Securities, PNB Housing, M&M Finance. Most of those siblings are
   separately listed companies of their own. The old rule suppressed the parent whenever
   a sibling appeared ANYWHERE in the text, which silently lost the parent in a headline
   naming both; the sibling's NAME is now cut out and the alias looked for in the rest. */
console.log('\n  the arm that shares the brand');
ok(!stocks('SBI Life Share Price Live Updates: SBI Life gains').includes('SBIN'), '"SBI Life" alone is not SBIN — SBILIFE is its own listed company');
ok(stocks('SBI Q1 profit rises 12%; SBI Life also gains').includes('SBIN'), 'but a headline naming BOTH still attributes SBIN — the sibling name is cut out, not the whole headline');
ok(!stocks('Razorpay announces UPI Switch in partnership with Airtel Payments Bank').includes('BHARTIARTL'), '"Airtel Payments Bank" is not Bharti Airtel');
ok(stocks('Bharti Airtel Q1 profit doubles on tariff hike').includes('BHARTIARTL'), 'while Bharti Airtel itself still attributes');
ok(!stocks('L&T Technology Services net profit rises 12.96% in the June quarter').includes('LT'), '"L&T Technology Services" is not Larsen & Toubro');
ok(stocks('Larsen & Toubro bags order worth Rs 2,500 crore').includes('LT'), 'while Larsen & Toubro itself does');
ok(!stocks('Stocks to buy: NBCC among 3 shares Amol Athawale of Kotak Securities recommends').includes('KOTAKBANK'), 'the broking arm recommending shares is not news about Kotak Mahindra Bank');
ok(stocks('Kotak Mahindra Bank Q2 results beat estimates').join() === 'KOTAKBANK', 'and Kotak Mahindra Bank attributes ONLY itself — "Mahindra" inside the bank name no longer claims M&M too');
ok(!stocks('PNB Housing Finance ends higher as board to consider fundraising').includes('PNB'), '"PNB Housing Finance" is PNBHOUSING, not PNB');
ok(!stocks('M&M Finance gains after Q1 disbursement climbs 21% YoY').includes('M&M'), '"M&M Finance" is not M&M');
ok(stocks('M&M Q1 tractor sales rise 15%').includes('M&M'), 'while M&M itself does');
ok(stocks('Reliance Industries, Jio Financial announce Q1 earnings dates').includes('RELIANCE'), 'a headline naming Reliance Industries AND Jio Financial keeps RELIANCE — the old rule dropped it (12 such claims recovered)');
ok(stocks('Market wrap: Bajaj Finance, Bajaj Finserv, TCS among top gainers').includes('BAJFINANCE'), 'and the same for Bajaj Finance beside Bajaj Finserv');
console.log(`\n${pass} assertions passed`);
