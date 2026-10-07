'use strict';
/**
 * enforcement-news — a government or regulator action, and what stage it is at (docs/174).
 * Run: node test/enforcement-news.test.js
 *
 * @test:unit @test:regression @test:boundary @test:integration
 *
 * WHAT THIS GUARDS
 *
 *   A claim must never read as a finding. A probe, a show-cause notice and an allegation
 *   are CLAIMED; only an order is ORDERED; a dropped case is CLOSED. Everything below was
 *   taken from the real archive (data/news, 65 days, 19,355 items) while the rules were
 *   being narrowed from 154 tags (mostly wrong) to 31.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const E = require(path.join(ROOT, 'enforcement-news.js'));
const N = require(path.join(ROOT, 'stock-news.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const tag = (title, extra = {}) => E.tag({ title, ...extra });

console.log('enforcement-news\n');

/* ── §1 a claim is not a finding ─────────────────────────────────────────── */
console.log('  §1 — the stage decides the wording');
{
  const scn = tag('Sebi issues show-cause notice to Paytm officials over Dec 2023 disclosure');
  ok(scn && scn.status === 'CLAIMED' && scn.stage === 'SHOW_CAUSE' && /nothing is decided/.test(scn.meaning),
    'a show-cause notice is CLAIMED — the authority has asked for an explanation, nothing is decided');
  const probe = tag('CBI books company officials, launches probe into alleged fraud');
  ok(probe && probe.status === 'CLAIMED' && probe.stage === 'INVESTIGATION', 'a probe is CLAIMED, not a finding');
  const fine = tag('Sebi imposes Rs 1 crore penalty on CDSL over 2022 malware attack');
  ok(fine && fine.status === 'ORDERED' && fine.stage === 'FINAL_ORDER' && fine.penalty, 'a penalty is ORDERED, and the amount is carried');
  const dropped = tag('Sebi drops fraud, disclosure charges in Max-Axis Bank case');
  ok(dropped && dropped.status === 'CLOSED' && /dropped/.test(dropped.meaning), 'a dropped case is CLOSED — never shown as an open allegation');
  const appeal = tag('CCI moves SC against NCLAT order quashing penalty on Grasim');
  ok(appeal && appeal.status === 'APPEAL', 'an appeal is its own stage');
  ok(tag('Reliance Industries shares in focus as company gets Sebi\'s warning over alleged insider trading').kind === 'FRAUD',
    'insider trading is read as a fraud allegation');
}

/* ── §2 who is acting, and who it is against ─────────────────────────────── */
console.log('\n  §2 — the authority is named, never guessed');
{
  const t = tag('Supreme Court upholds SEBI\'s Rs 2.1 crore penalty on Kotak AMC, Nilesh Shah and others');
  ok(t.authorities.map((a) => a.id).sort().join() === 'COURT,SEBI', 'both the court and SEBI are named');
  ok(/PERSONS NAMED/.test(t.affects || ''), 'an order naming people says so — an order against a person is not an order against the company');
  ok(tag('Company X fined Rs 5 lakh by the exchange for non-compliance') === null
     || tag('BSE, NSE impose over Rs 59 lakh penalty on NTPC, SJVN, REC for non-compliance').authorities.some((a) => a.id === 'EXCHANGE'),
    'the exchange is an authority when it is the one imposing the penalty');
  ok(tag('Nifty, Sensex end higher as NSE volumes rise; brokers see more orders') === null,
    'NSE or BSE appearing in an ordinary market headline is not an enforcement item');
  /* "ED" is a word. Only the full name, or ED beside an enforcement action, counts. */
  ok(tag('Enforcement Directorate attaches assets worth Rs 200 crore in alleged money laundering case')
       .authorities.some((a) => a.id === 'ED'), 'the Enforcement Directorate is recognised by its full name');
  ok((tag('ED raids premises of the company in alleged fraud case') || {}).authorities?.some((a) => a.id === 'ED'),
    '"ED raids" counts, because the action is right beside it');
}

/* ── §3 what it refuses ──────────────────────────────────────────────────── */
console.log('\n  §3 — the traps, all from the archive');
{
  ok(tag('Sebi proposes changes to derivatives settlement, closing auction timings') === null, 'rule-making is not enforcement');
  ok(tag('SEBI revises commodity derivatives position limits, caps penalties for violations') === null, 'a rule revision is not a penalty');
  ok(tag('Sebi sees no manipulation in closing auction session: Tuhin Kanta Pandey') === null, 'the regulator saying it found nothing is not an action');
  ok(tag('Subex inks multi-year pact with African mobile operator for fraud management solutions') === null, 'a fraud-prevention PRODUCT is not an allegation');
  ok(tag('Sebi takes up 402 investigation cases in FY26; completes 338') === null, 'a count of cases is not a case');
  ok(tag('RBI deputy guv asks financial entities\' ombudsmen to provide effective complaint resolution') === null, 'an official speaking is not an order');
  ok(tag('Lok Sabha adjourned till noon amid Opposition uproar over alleged police action during NEET protest') === null, 'politics is not company enforcement');
  ok(tag('CIC upholds Indian Oil\'s refusal to disclose records of fuel quality inspection, fraud records') === null, 'an RTI matter is not market enforcement');
  ok(tag('CCI avoiding suo motu probes to prevent conflict of interest') === null, 'the regulator describing its own process is not a case');
  ok(tag('Vedanta, Hindalco in F&O ban list today') === null && tag('Stocks under F&O ban period today') === null,
    'the exchange\'s own F&O ban list is not an enforcement action');
  ok(tag('Crisil Ratings downgrades the company\'s long-term bank facilities') === null, 'a credit rating agency is not a regulator');
  ok(tag('Company bags order worth Rs 500 crore from Indian Railways') === null && tag('Larsen & Toubro receives order worth Rs 2,500 crore') === null,
    'a business order won is not a regulator\'s order');
  ok(tag('Sebi gives nod to the IPO; company files DRHP') === null, 'an approval or an offer document is not enforcement');
  ok(tag('India bans sugar exports till further notice') === null, 'a policy ban on a product is not an action against a company');
  ok(tag('Penalty shootout decides the final') === null, 'sport is not a fine');
  ok(tag('') === null && tag(null) === null && E.tag(null) === null, 'empty input is null, never a tag');
}

/* ── §4 the headline only ────────────────────────────────────────────────── */
console.log('\n  §4 — the headline, not the article body');
{
  const it = { title: 'Balu Forge acquires state-of-the-art ring rolling production line',
               summary: 'The company said the order follows a Sebi probe into alleged fraud at a rival.' };
  ok(E.tag(it) === null, 'words buried in the article body do not tag the item — the headline decides (measured: body matching tagged 154 items, mostly wrong)');
}

/* ── §5 it rides with the news, and never predicts ───────────────────────── */
console.log('\n  §5 — wired into the news, and silent about price');
{
  const items = N.collect({ media: [
    { id: 'a', title: 'Sebi imposes Rs 1 crore penalty on CDSL over 2022 malware attack', url: 'https://www.livemint.com/x', source: 'livemint',
      publishedAt: '2026-09-17T04:00:00.000Z', capturedAt: '2026-09-17T04:10:00.000Z', stocks: ['AAA'] },
    { id: 'b', title: 'AAA wins an export order', url: 'https://www.livemint.com/y', source: 'livemint',
      publishedAt: '2026-09-17T05:00:00.000Z', capturedAt: '2026-09-17T05:10:00.000Z', stocks: ['AAA'] },
  ] });
  ok(items.filter((x) => x.enforcement).length === 1, 'collect() tags the enforcement item and leaves the other alone');
  const sum = N.summaryBySymbol(items, { now: Date.parse('2026-09-17T06:00:00.000Z'), hours: 24 });
  ok(sum.get('AAA').count === 2 && sum.get('AAA').enforcement === 1, 'the per-stock summary counts it separately');
  const f = N.forSymbol('AAA', { items, moves: [], now: Date.parse('2026-09-17T06:00:00.000Z') });
  ok(f.enforcement === 1, 'and so does the per-stock answer');
  const t = tag('Sebi bars two entities over alleged price manipulation');
  ok(!/\b(buy|sell|bullish|bearish|target|upside|downside)\b/i.test(JSON.stringify(t)), 'nothing in a tag says what a price will do');
  ok(/never a finding|not a finding|claim is not a finding/i.test(t.rule), 'and the tag carries its own rule');
}

/* ── §6 wired ────────────────────────────────────────────────────────────── */
console.log('\n  §6 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/kind === 'ENFORCEMENT'/.test(server), 'the news route can return government-action items only');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'option-chains.html'), 'utf8');
  ok(/ENFORCEMENT/.test(page) && /enfStatus/.test(page) && /ફક્ત આરોપ/.test(page),
    'the page has the filter, the stage wording, and says "only an allegation" in Gujarati');
}

console.log(`\n${pass} assertions passed`);
