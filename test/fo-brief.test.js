'use strict';
/**
 * fo-brief — the spec's nine closing lines, never omitted and never guessed.
 * Run: node test/fo-brief.test.js
 *
 * @test:unit @test:regression @test:failure
 *
 * docs/158 ends every run with nine named lines and states the test they must
 * pass: a reader should know in 30 seconds what changed, which stock matters,
 * which direction, whether the move is still available, and what would confirm
 * or cancel it. The same spec's DATA QUALITY RULE forbids inventing any of it:
 * a missing input must read "DATA NOT AVAILABLE / NOT VERIFIED".
 */
const assert = require('assert');
const path = require('path');
const B = require(path.join(__dirname, '..', 'fo-brief.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-brief\n');

const NOW = Date.parse('2026-09-16T05:00:00Z');   // 10:30 IST
const line = (r, k) => r.lines.find((x) => x.key === k);
const cand = (o) => ({ id: o.id || 'c1', symbols: o.symbols || ['ABB'], eventType: o.eventType || 'REGULATORY',
  title: o.title || 't', score: o.score == null ? 8.6 : o.score, band: o.band || 'MEANINGFUL',
  tier: o.tier || 'B', priority: o.priority == null ? 1 : o.priority, priorityLabel: o.priorityLabel || '0–2 hours old',
  lagging: !!o.lagging });

/* ── §1 the nine lines exist, in the spec's order, always ─────────────────── */
{
  const r = B.brief({ now: NOW });
  const want = ['MARKET BIAS', 'BEST NEGATIVE SETUP', 'BEST POSITIVE SETUP', 'FINAL #1', 'FINAL #2',
    'AVOID / ALREADY PRICED', 'NEXT RECHECK', 'NEW MATERIAL EVENTS FOUND', 'CONFIDENCE IN THIS RUN'];
  ok(r.lines.length === 9 && r.lines.every((l, i) => l.key === want[i]),
     'all nine lines are present and in the spec\'s own order, even with no scan at all');
  ok(r.ran === false && /SCAN HAS NOT RUN/.test(r.note),
     'and "the scan has not run" is stated as itself, not as an empty result');
  ok(r.lines.every((l) => l.value === B.NA), 'with no inputs every line carries the spec\'s exact phrase');
  ok(r.lines.every((l) => typeof l.src === 'string' && l.src.length > 10), 'and every line says WHY it is missing');
}

/* ── §2 a live run fills what it measured ─────────────────────────────────── */
{
  const last = {
    at: '2026-09-16T05:00:00Z', eventsSeen: 72,
    candidates: [cand({ id: 'n1', symbols: ['IDEA'], eventType: 'REGULATORY', score: 8.8 }),
                 cand({ id: 'p1', symbols: ['HCLTECH'], eventType: 'ORDER / DEAL', score: 8.9, tier: 'A1' }),
                 cand({ id: 'l1', symbols: ['PAYTM'], eventType: 'CAPITAL', score: 9.4, lagging: true })],
    commander: { minScore: 8.5, top: [], field: { lanesRun: 8, lanesWithRealSource: 2, laggingExcluded: 1, blindLanes: [] } },
    confirm: { rows: [{ id: 'n1', verdict: 'MOVING' }] },
    coverage: { pct: 98.6 },
    market: { index: { NIFTY: { changePct: -0.42 }, BANKNIFTY: { changePct: 0.18 } } },
    agents: { rows: [] },
  };
  const phase = { phase: 'MORNING', rule: '10:30–13:00 IST — recheck: price vs VWAP, opening range, volume' };
  const r = B.brief({ last, phase, calibration: { scored: 0, minResolved: 30 }, preThreshold: 29, now: NOW });

  ok(r.marketStatus === 'OPEN' && r.phase === 'MORNING', 'MARKET STATUS comes from the session phase, in the spec\'s four words');
  ok(/NIFTY -0.42%/.test(line(r, 'MARKET BIAS').value) && /BANKNIFTY \+0.18%/.test(line(r, 'MARKET BIAS').value),
     'MARKET BIAS uses the index quotes the scan already fetched');
  ok(/IDEA/.test(line(r, 'BEST NEGATIVE SETUP').value), 'the best negative setup is the top-scoring negative-class candidate');
  ok(/HCLTECH/.test(line(r, 'BEST POSITIVE SETUP').value) && /tier A1/.test(line(r, 'BEST POSITIVE SETUP').value),
     'the best positive setup carries its source tier');
  ok(!/PAYTM/.test(line(r, 'BEST NEGATIVE SETUP').value) && !/PAYTM/.test(line(r, 'BEST POSITIVE SETUP').value),
     'a 9.4-scoring headline that REPORTS the move is excluded from both, however high it scored');
  ok(/lane 9 MOVING/.test(line(r, 'BEST NEGATIVE SETUP').value), 'and lane 9\'s confirmation travels on the line');
  ok(/52.5%/.test(line(r, 'BEST NEGATIVE SETUP').src), 'the direction rule is labelled with its measured accuracy, not presented as fact');
}

/* ── §3 nothing cleared the bar: the spec's own sentence, not a blank ─────── */
{
  const last = { at: 'x', eventsSeen: 12, candidates: [], commander: { minScore: 8.5, top: [], field: { lanesRun: 8, lanesWithRealSource: 2 } }, coverage: { pct: 18.1 } };
  const r = B.brief({ last, phase: { phase: 'AFTERNOON', rule: '14:00–15:30 IST' }, calibration: { scored: 0, minResolved: 30 }, now: NOW });
  ok(line(r, 'FINAL #1').value === B.NO_SETUP, 'FINAL #1 is the spec\'s exact "NO HIGH-CONVICTION ... WAIT." sentence');
  ok(line(r, 'FINAL #2').value === B.NO_SETUP, 'and so is FINAL #2');
  ok(line(r, 'BEST NEGATIVE SETUP').value === 'none this run', '"none this run" is said plainly rather than left blank');
}

/* ── §4 only one strong setup ─────────────────────────────────────────────── */
{
  const last = { at: 'x', eventsSeen: 5, candidates: [cand({ id: 'a' })],
    commander: { minScore: 8.5, top: [cand({ id: 'a', symbols: ['TCS'] })], field: { lanesRun: 8, lanesWithRealSource: 4 } },
    coverage: { pct: 98.6 } };
  const r = B.brief({ last, phase: { phase: 'MORNING', rule: 'x' }, now: NOW });
  ok(/TCS/.test(line(r, 'FINAL #1').value), 'FINAL #1 is the commander\'s first');
  ok(/only one setup/.test(line(r, 'FINAL #2').value), 'and FINAL #2 says one setup was strong enough — the spec allows exactly that');
}

/* ── §5 the move-already-happened test ───────────────────────────────────── */
{
  const withCap = { at: 'x', eventsSeen: 3, candidates: [], commander: { top: [], field: {} }, coverage: {},
    agents: { rows: [
      { id: 'r1', symbols: ['SUZLON'], computed: { captured: { status: 'MOVE_MOSTLY_CAPTURED', movedWithCatalystPct: 6.2 } } },
      { id: 'r2', symbols: ['ABB'], computed: { captured: { status: 'FRESH', movedWithCatalystPct: 1.1 } } },
    ] } };
  const r = B.brief({ last: withCap, phase: { phase: 'MORNING', rule: 'x' }, now: NOW });
  ok(/SUZLON \+6.2% already moved/.test(line(r, 'AVOID / ALREADY PRICED').value), 'a captured move is named with how far it already went');
  ok(!/ABB/.test(line(r, 'AVOID / ALREADY PRICED').value), 'and a FRESH one is not listed as already priced');

  const noAgents = { at: 'x', eventsSeen: 3, candidates: [], commander: { top: [], field: {} }, coverage: {}, agents: { rows: [] } };
  const r2 = B.brief({ last: noAgents, phase: { phase: 'MORNING', rule: 'x' }, now: NOW });
  ok(line(r2, 'AVOID / ALREADY PRICED').value === B.NA && /did not run on anything/.test(line(r2, 'AVOID / ALREADY PRICED').src),
     'with no candidate reaching the reading layer the line is UNAVAILABLE and says the test never ran — not "nothing is priced in"');
}

/* ── §6 confidence is a basis, never a percentage ─────────────────────────── */
{
  const last = { at: 'x', eventsSeen: 72, candidates: [], coverage: { pct: 18.1 },
    commander: { top: [], field: { lanesRun: 8, lanesWithRealSource: 2, laggingExcluded: 30 } } };
  const r = B.brief({ last, phase: { phase: 'MORNING', rule: 'x' }, calibration: { scored: 0, minResolved: 30 }, now: NOW });
  const c = line(r, 'CONFIDENCE IN THIS RUN');
  ok(/2 of 8 lanes had a real source/.test(c.value), 'confidence names how many lanes could actually look');
  ok(/0 of a minimum 30 forecasts have ever been scored/.test(c.value),
     'and that no likelihood this system has produced has ever been checked against a price');
  ok(/30 move-report headlines were kept out/.test(c.value), 'and how many move-reports were excluded from the ranking');
  ok(!/\d+\s*%\s*confiden/i.test(c.value) && /decoration/.test(c.src),
     'it is never expressed as a confidence percentage, and the source line says why');
}

/* ── §7 the phase words the spec uses ─────────────────────────────────────── */
{
  ok(B.marketStatus({ phase: 'PRE_OPEN' }) === 'PRE-OPEN' && B.marketStatus({ phase: 'POST_CLOSE' }) === 'POST-CLOSE'
     && B.marketStatus({ phase: 'WEEKEND' }) === 'CLOSED' && B.marketStatus({ phase: 'OPENING_REACTION' }) === 'OPEN',
     'MARKET STATUS maps to the spec\'s four words: OPEN / CLOSED / PRE-OPEN / POST-CLOSE');
  ok(B.marketStatus(null) === B.NA, 'and with no phase it is UNAVAILABLE rather than assumed CLOSED');
}

console.log(`\n${pass} assertions passed`);
