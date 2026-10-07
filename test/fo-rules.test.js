'use strict';
/**
 * fo-rules — each lane's question answered from the source's own words, no model.
 * Run: node test/fo-rules.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:security
 *
 * THE THING THIS GUARDS
 *
 * Two opposite failures. A rule reader that answers too readily turns a phrase list
 * into a confident classifier — "Sebi drops probe" read as a new investigation. A
 * rule reader that reaches for direction turns an event-class reader into the
 * direction predictor docs/164 forbids. Every headline below is REAL: taken from the
 * 64-day archive (data/news, 2026-07-01..2026-09-17) or the live SEBI/RBI feeds on
 * 2026-09-17, and most of them were the traps that shaped a phrase.
 */

const assert = require('assert');
const path = require('path');
const R = require(path.join(__dirname, '..', 'fo-rules.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ans = (lane, title, extra = {}) => R.read(lane, { title, ...extra }).answer;

console.log('fo-rules\n');

/* ── §1 — never a direction, a stance or a likelihood ─────────────────────── */
console.log('  §1 — what a rule reading is not');
{
  const lanes = Object.keys(R.READERS);
  ok(lanes.length === 8, 'eight lanes have a reader; confirm and commander do not');
  ok(R.read('confirm', { title: 'x' }) === null && R.read('commander', { title: 'x' }) === null,
    'a lane with no reader returns null — never a fake answer');
  const titles = ['Sebi imposes penalty of Rs 1.48 crore on Zee Entertainment', 'KEC International bags orders worth Rs 1,063 cr',
    'Federal Reserve issues FOMC statement', 'Apollo Tyres shares jump over 6% after UBS upgrades stock to Buy from Neutral'];
  let clean = true;
  for (const l of lanes) for (const t of titles) {
    const r = R.read(l, { title: t });
    const flat = JSON.stringify(r).toLowerCase();
    if ('direction' in r || 'stance' in r || 'likelihood' in r || /"(direction|stance|likelihood)":/.test(flat)) clean = false;
  }
  ok(clean, 'no reading from any lane carries a direction, stance or likelihood field — docs/164 forbids direction from event class');
  const r = R.read('governance', { title: titles[0] });
  ok(r.grade === 'RULE' && r.version === R.RULES_VERSION && /never a\s+direction/.test(r.limits),
    'every reading is graded RULE, versioned, and states its limit');
  ok(ans('governance', 'Company announces something entirely unrelated') === 'UNCLEAR',
    'no phrase, no answer: UNCLEAR — never a guess towards either end');
}

/* ── §2 — governance: the stage ──────────────────────────────────────────── */
console.log('\n  §2 — lane 3: which stage');
ok(ans('governance', 'Paytm management gets Sebi show cause notice over timing of 2023 loan disclosure announcement') === 'SHOW_CAUSE', 'show cause notice → SHOW_CAUSE');
ok(ans('governance', 'Sebi imposes penalty of Rs 1.48 crore on Zee Entertainment') === 'FINAL_ORDER', 'imposes penalty → FINAL_ORDER');
ok(ans('governance', 'Sebi imposes ₹1 crore penalty on CDSL for alleged cybersecurity lapses') === 'FINAL_ORDER',
  '"imposes ₹1 crore penalty" is FINAL_ORDER, not the ALLEGATION its word "alleged" suggests — the archive trap');
ok(ans('governance', "Supreme Court upholds SEBI's ₹2.1 crore penalty on Kotak AMC, Nilesh Shah and others against Essel Group") === 'FINAL_ORDER', 'upholds → FINAL_ORDER');
ok(ans('governance', 'SEBI — Ex-Parte Interim Order in the matter of cross segment price manipulation by Prrsaar Sampada Private Limited') === 'INTERIM_ORDER',
  'SEBI titles its own stage: "Ex-Parte Interim Order" → INTERIM_ORDER');
ok(ans('governance', 'SEBI — Summary Settlement Order in the matter of Mirae Asset Venture Opportunity Trust AIF') === 'FINAL_ORDER', 'Settlement Order → FINAL_ORDER');
ok(ans('governance', 'SEBI — Appeal No. 7053 of 2026 filed by Prince Pravin Naiya') === 'NOT_ENFORCEMENT',
  'SEBI\'s orders feed carries RTI appeals — 8 of 15 order rows on 2026-09-17 — and they are NOT enforcement');
ok(ans('governance', 'Sebi drops Rs 3,912 crore probe against Max Financial, Axis Bank over disclosure lapses') === 'CLOSED',
  '"Sebi drops ... probe" is a CLOSURE, although it contains the word "probe"');
ok(ans('governance', 'Supriya Lifescience drops after customs probe against senior executive under NDPS Act') === 'INVESTIGATION',
  'while "<stock> drops after ... probe" is a share price falling on an INVESTIGATION — the regulator must be the one dropping it');
ok(ans('governance', 'CCI moves SC against NCLAT order quashing penalty on Grasim') === 'APPEAL', 'moves SC against → APPEAL');
ok(ans('governance', 'SAT sets aside Sebi order against Karvy') === 'CLOSED',
  'a tribunal\'s NAME is not a stage: "SAT sets aside" is the appeal\'s outcome, CLOSED');
ok(ans('governance', 'India initiates anti-dumping probes against five products from China, other nations') === 'NOT_ENFORCEMENT',
  'an anti-dumping probe is a trade remedy, not enforcement against a company');
ok(ans('governance', 'Pushp Brand gets Sebi nod for IPO; A91 Partners, Sixth Sense to partially divest stake') === 'APPROVAL_OR_FILING_NOT_ENFORCEMENT',
  'a Sebi nod for an IPO is not enforcement');
{
  const r = R.read('governance', { title: 'Sebi issues show-cause notice to Paytm officials over Dec 2023 disclosure' });
  ok(/PERSONS NAMED/.test(r.facts.affects), 'an order naming officials says so — an order against a person is not one against the company');
  const p = R.read('governance', { title: 'SEBI — Ex-Parte Interim Order in the matter of cross segment price manipulation by Prrsaar Sampada Private Limited' });
  ok(/PRIVATE COMPANY/.test(p.facts.affects), 'and a private limited company is named as not a listed entity');
}

/* ── §3 — reg30: binding or intention ─────────────────────────────────────── */
console.log('\n  §3 — lane 1: binding or intention');
ok(ans('reg30', 'Natco Pharma completes acquisition of additional 13.25% stake in Adcock Ingram') === 'BINDING', 'completes acquisition → BINDING');
ok(ans('reg30', 'Edvenswa Enterprises signs MoU with Armour1X LLP, Hyderabad') === 'INTENTION', 'MoU → INTENTION');
ok(ans('reg30', 'Block deal ahead! Ribbit Capital likely to offload 1.6% stake in Groww for Rs 1,914 crore') === 'INTENTION', '"likely to" → INTENTION');
ok(ans('reg30', 'Paytm calls off its first-ever bonus issue proposal. Here’s what management said') === 'CANCELLED',
  '"calls off ... proposal" is CANCELLED, not the INTENTION its word "proposal" suggests');
ok(ans('reg30', 'Bitcoin slips under $77K after August rally as macro pressures mount') === 'UNCLEAR',
  '"mount" does not contain the word "mou"');
{
  const r = R.read('reg30', { title: 'KEC International bags orders worth Rs 1,063 cr' });
  ok(r.answer === 'BINDING' && r.facts.value && r.facts.value.crore === 1063, 'an order win extracts its value: ₹1,063 cr');
  ok(r.facts.executionPeriod === null && r.missing.some((m) => /EXECUTION PERIOD/.test(m)),
    'and says the execution period is missing — a large order over ten years is not a large order');
}

/* ── §4 — earnings ───────────────────────────────────────────────────────── */
console.log('\n  §4 — lane 2: does the headline survive');
ok(ans('earnings', 'RIL Q1 Results: Revenue up 25% YoY; profit falls 22% to Rs 20,946 cr due to one-time exceptional item') === 'ONE_OFF_FLAGGED', 'one-time exceptional → ONE_OFF_FLAGGED');
ok(ans('earnings', 'Cupid net profit jumps 194% YoY to ₹44 crore in Q1 as margins expand sharply; raises FY27 guidance') === 'GUIDANCE_RAISED', 'raises FY27 guidance → GUIDANCE_RAISED');
ok(ans('earnings', 'Infosys ADRs fall over 4% as Q1 revenue guidance cut overshadows profit growth') === 'GUIDANCE_CUT', 'guidance cut → GUIDANCE_CUT');
ok(ans('earnings', "Infosys Q1 results LIVE: Guidance cut likely for the IT major - Here's what brokerages expect?") === 'PREVIEW_NOT_RESULT',
  'a guidance cut that is "likely" is an expectation, not a result');
ok(ans('earnings', 'ICICI Bank sets initial guidance for first dollar bond in nearly 9 years, bankers say') === 'NOT_EARNINGS',
  'a bond\'s "initial guidance" is not earnings guidance');
ok(ans('earnings', 'SBI Q1 profit beats estimates on strong loan growth, asset quality') !== 'NOT_EARNINGS',
  'but "loan growth" in a bank\'s results IS earnings — "loan" was removed from the list for exactly this headline');
ok(ans('earnings', 'GAIL Q1 Results: Net profit jumps 96% to ₹4,671 crore; revenue rises 17% YoY') === 'BOTH_SIDES_STATED',
  'profit and revenue both stated, no guidance or one-off → BOTH_SIDES_STATED (a fact about the text, not a beat)');
{
  const r = R.read('earnings', { title: 'Fidel Softech consolidated net profit declines 15.15% in the June 2026 quarter' });
  ok(r.answer === 'ONE_SIDED' && r.missing.some((m) => /revenue not stated/.test(m)) && r.missing.some((m) => /unreported margin/.test(m)),
    'one side only → ONE_SIDED, naming the missing side; an unreported margin is not an unchanged margin');
}

/* ── §5 — brokerage ──────────────────────────────────────────────────────── */
console.log('\n  §5 — lane 4: a change, or a reiteration');
{
  const r = R.read('brokerage', { title: 'Apollo Tyres shares jump over 6% after UBS upgrades stock to Buy from Neutral. Here’s why' });
  ok(r.answer === 'CHANGE_RATING' && r.facts.brokers.join() === 'ubs' && r.facts.newRating === 'BUY' && r.facts.oldRating === 'NEUTRAL',
    'UBS upgrades to Buy from Neutral → CHANGE_RATING, broker UBS, NEUTRAL → BUY');
  const t = R.read('brokerage', { title: 'BSE shares: Prabhudas Lilladher cuts target price to Rs 4,025 as CAS hits derivatives volumes' });
  ok(t.answer === 'CHANGE_TARGET' && t.facts.newTarget === 4025 && t.facts.oldTarget === null && t.missing.includes('old target'),
    'cuts target price to Rs 4,025 → CHANGE_TARGET, new 4025, and the old target is stated as missing');
  ok(R.read('brokerage', { title: 'Motilal Oswal raises target on Trent' }).facts.brokers.join() === 'motilal oswal',
    'the longest broker name wins: "motilal oswal", not also "motilal"');
}
ok(ans('brokerage', 'Delhivery shares plunge 4% as net profit tumbles 65% YoY. Why Nuvama still maintains Buy rating') === 'NOT_A_CHANGE', 'still maintains → NOT_A_CHANGE');
ok(ans('brokerage', 'Pine Labs climbs after brokerage initiates coverage with Rs 200 target') === 'INITIATION', 'initiates coverage → INITIATION, not an upgrade');
ok(ans('brokerage', "Zydus Lifesciences shares drop 3% after Q1 earnings. Here's why Nuvama upgraded rating, hiked target") === 'CHANGE_RATING', 'a rating change outranks the target change beside it');
ok(R.read('brokerage', { title: 'Pine Labs climbs after brokerage initiates coverage with Rs 200 target' }).missing.some((m) => /broker not named/.test(m)),
  'an unnamed "brokerage" is stated as missing the broker');
ok(!R.isBrokerageItem('Crisil Ratings upgrades LT ratings of Skipper to A+ with stable outlook'), 'a credit rating agency is not a brokerage (archive trap)');
ok(!R.isBrokerageItem('CARE Ratings upgrades LT ratings of Arvind to AA with stable outlook'), 'nor CARE Ratings');
ok(!R.isBrokerageItem('India, ADB sign $230 million loan to upgrade Chennai water system'), 'an "upgrade" with no broker is not a broker action');
ok(!R.isBrokerageItem("ETMarkets Smart Talk | Don't dismiss 7.8% GDP growth as a statistical upgrade; the acceleration is real"), 'nor a statistical upgrade');
ok(R.isBrokerageItem('Maruti Suzuki shares jump 5% after Jefferies upgrades rating to Buy. Here\'s the latest target price'), 'while a named broker upgrading is');
{
  const now = Date.parse('2026-09-17T06:00:00Z');
  const items = [
    { id: 'n1', title: 'Apollo Tyres shares jump over 6% after UBS upgrades stock to Buy from Neutral', stocks: ['APOLLOTYRE'], ts: now - 3600e3, impactScore: 60, weight: 0.9 },
    { id: 'n2', title: 'Crisil Ratings upgrades LT ratings of Skipper', stocks: [], ts: now - 3600e3 },
    { id: 'n3', title: 'Delhivery shares plunge 4%. Why Nuvama still maintains Buy rating', stocks: ['DELHIVERY'], ts: now - 3 * 86400e3 },
  ];
  const ev = R.brokerageEvents(items, { now });
  ok(ev.length === 1 && ev[0].laneHint === 'brokerage' && ev[0].tier === 'B' && ev[0].stocks[0] === 'APOLLOTYRE',
    'brokerage events: the broker action becomes a lane-4 event (tier B, laneHint), the credit agency does not, and a 3-day-old one is out of the window');
  ok(ev[0].eventWeight === R.BROKERAGE_WEIGHT.CHANGE_RATING && R.BROKERAGE_WEIGHT.CHANGE_RATING === 0.75,
    'a rating change weighs 0.75 — the same as an NSE deal disclosure, and no more (judgement, stated in the source)');
}

/* ── §6 — pharma ─────────────────────────────────────────────────────────── */
console.log('\n  §6 — lane 5: which classification');
ok(ans('pharma', 'Indoco Remedies drops after USFDA flags 7 observations at Goa plant') === 'FORM_483', '7 observations → FORM_483');
ok(ans('pharma', 'Rubicon Research receives two procedural observations after USFDA inspection') === 'FORM_483',
  '"two procedural observations" → FORM_483, although the number is a word');
ok(ans('pharma', 'Granules India gets zero observations from USFDA for Gagillapur facility') === 'NO_OBSERVATIONS',
  '"zero observations" is a clean outcome, not a Form 483');
ok(ans('pharma', 'Strides Pharma climbs as USFDA issues EIR for Bengaluru plant') === 'EIR_CLOSURE', 'EIR → EIR_CLOSURE');
ok(ans('pharma', "Aurolife Pharma's Raleigh Plant completes USFDA inspection") === 'INSPECTION_OUTCOME_NOT_STATED', 'an inspection with no outcome says so');
ok(ans('pharma', 'PM GatiShakti: 396 infra projects worth Rs 18.66 lakh crore recommended for approval') === 'NOT_PHARMA',
  'an "approval" with no drug-regulator context is NOT_PHARMA (archive trap)');
{
  const f = R.read('pharma', { title: 'USFDA recall (Class II) — Shilpa Medicare Limited: Discolored solution', fda: { classification: 'Class II', firm: 'Shilpa Medicare Limited' } });
  ok(f.answer === 'RECALL_CLASS_II' && /openFDA classification/.test(f.matched[0]), "openFDA's own classification field decides, not a phrase");
  const g = R.read('pharma', { title: 'Indoco Remedies drops after USFDA flags 7 observations at Goa plant' });
  ok(g.facts.observations === 7 && /Goa plant/i.test(g.facts.plant) && g.missing.some((m) => /NOT a final determination/.test(m)),
    'it extracts 7 observations and the Goa plant, and says a Form 483 is not a final determination');
}

/* ── §7 — India macro ────────────────────────────────────────────────────── */
console.log('\n  §7 — lane 6: decided or proposed');
ok(ans('india-macro', 'Money Market Operations as on September 16, 2026') === 'ROUTINE_NOT_POLICY', 'money market operations are plumbing, not policy');
ok(ans('india-macro', 'RBI to conduct Overnight Variable Rate Reverse Repo (VRRR) auction under LAF on September 17, 2026') === 'ROUTINE_NOT_POLICY', 'a VRRR auction is plumbing');
ok(ans('india-macro', 'Reserve Bank of India (Priority Sector Lending – Targets and Classification) Third Amendment Directions, 2026') === 'DECIDED', 'amendment directions → DECIDED');
ok(ans('india-macro', 'Deposits and Accounts – Accounts of Non-resident banks', { rbi: { kind: 'notification' } }) === 'DECIDED',
  'an RBI NOTIFICATION with no phrase is DECIDED by what it is — a binding instrument');
ok(ans('india-macro', 'RBI proposes one-time nod for MFs, insurers to raise bank stakes') === 'PROPOSED', 'proposes → PROPOSED');
ok(ans('india-macro', 'JSW Dulux Q1 Results: Profit drops 12% to Rs 79 crore; board approves stock split') === 'COMPANY_ACTION_NOT_POLICY',
  'a company\'s own board approval is not policy (archive trap: "approves" read DECIDED)');
ok(R.read('india-macro', { title: 'RBI proposes one-time nod for MFs, insurers to raise bank stakes' }).facts.sectors.includes('BANKING'),
  'a banking policy item names the BANKING sector');
ok(R.rbiRoutine('Treasury Bills: Full Auction Result').routine === true && R.rbiRoutine('Monetary Policy Statement').routine === false,
  'rbiRoutine separates a T-bill result from a policy statement');

/* ── §8 — global macro ───────────────────────────────────────────────────── */
console.log('\n  §8 — lane 7: name the channel');
ok(ans('global-macro', 'BPCL, HPCL to IOC: OMC stocks fall up to 5.5% on sharp rebound in crude oil prices') === 'CRUDE', 'crude oil prices → CRUDE');
ok(ans('global-macro', 'Rupee opens 10 paise higher at 94.39 against US dollar') === 'USD_INR', 'rupee vs dollar → USD_INR');
ok(ans('global-macro', 'FED — Federal Reserve issues FOMC statement') === 'US_RATES', 'an FOMC statement → US_RATES');
ok(ans('global-macro', 'FED — Federal Reserve Board announces approval of application by Cadence Bank') === 'NO_CHANNEL',
  'a Fed BANK APPROVAL is not a rates channel — the name alone does not count (live-feed trap)');
ok(ans('global-macro', 'BOE — Chancellor announces Bank of England appointments') === 'NO_CHANNEL',
  'nor are Bank of England appointments — before the fix 10 of 10 macro items became lane events');
ok(ans('global-macro', 'BOE — Bank Rate maintained at 3.75% - September 2026') === 'GLOBAL_RATES', 'while "Bank Rate maintained" is');
ok(ans('global-macro', 'Fedbank Financial board raises borrowing limit to Rs 23,000 crore') === 'NO_CHANNEL', '"Fedbank" is not the Fed');
{
  const r = R.read('global-macro', { title: 'Asian markets today: Nikkei 225, Kospi rise marginally, global cues mixed' });
  ok(r.answer === 'NO_CHANNEL' && r.missing.some((m) => /not a channel/.test(m)), '"global cues" is recognised — as NOT a channel');
  const world = { series: [{ id: 'DCOILBRENTEU', name: 'Brent crude', value: 130.8, unit: '$/bbl', date: '2026-09-15', changePct: 7.88 }] };
  const c = R.read('global-macro', { title: 'OMC stocks fall on sharp rebound in crude oil prices' }, { world });
  ok(c.facts.channels[0].driver.value === 130.8 && c.facts.channels[0].driver.date === '2026-09-15' && /not live/.test(c.facts.channels[0].driver.source),
    'the CRUDE channel carries the measured driver: Brent 130.8, close of 2026-09-15, labelled not live');
  const n = R.read('global-macro', { title: 'OMC stocks fall on sharp rebound in crude oil prices' });
  ok(n.facts.channels[0].driver.value === null && /not loaded/.test(n.facts.channels[0].driver.why),
    'and without world data the driver is null with a reason — never 0');
}

/* ── §9 — flows ──────────────────────────────────────────────────────────── */
console.log('\n  §9 — lane 8: forced, and size');
ok(ans('flows', 'Biocon shares rise 3% after Rs 638-crore block deal; Active Pine likely seller') === 'DISCRETIONARY', 'a block deal is DISCRETIONARY');
ok(ans('flows', "Adani Enterprises up 39% YTD; why is MOFSL betting on Nifty's top gainer?") === 'UNCLEAR', '"MOFSL" is not an OFS');
ok(ans('flows', "Yen heads for biggest weekly drop since May despite Tokyo's support pledges") === 'UNCLEAR', 'support pledges are not a share pledge');
ok(ans('flows', 'IPO lock-in expiry could bring shares worth $7.6 billion to D-Street') === 'LOCK_IN_EXPIRY', 'a lock-in expiry is its own answer');
ok(ans('flows', 'Stock set for MSCI index inclusion effective December 1') === 'FORCED', 'an MSCI inclusion is FORCED');
{
  const d = R.read('flows', { title: 'BLOCK DEAL — RELIANCE BUY 100000 @ 2500 (X)', deal: { kind: 'block', qty: 100000, price: 2500, side: 'BUY', client: 'X' } });
  ok(d.facts.sizeDerivable && d.facts.value.computed && d.facts.value.crore === 25,
    'an NSE deal\'s value is arithmetic from the exchange\'s own quantity and price: 1,00,000 × ₹2,500 = ₹25 cr');
  const n = R.read('flows', { title: 'Promoter stake sale talk lifts shares' });
  ok(n.facts.sizeDerivable === false && n.missing.some((m) => /NOT derivable/.test(m)), 'no count and no value → size NOT derivable, said so');
}

/* ── §10 — extractors: null is not 0 ─────────────────────────────────────── */
console.log('\n  §10 — extractors');
ok(R.money('no money here') === null, 'no amount → null, not 0');
ok(R.money('Rs 18.66 lakh crore').crore === 1866000, 'lakh crore converts');
ok(R.money('$300 million block deal').currency === 'USD' && R.money('$300 million block deal').crore === null,
  'a dollar amount is kept in dollars — no invented exchange rate');

console.log(`\n${pass} assertions passed`);
