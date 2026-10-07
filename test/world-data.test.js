'use strict';
/**
 * world-data — official world sources, with their dates, and never called live.
 * Run: node test/world-data.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * THE THING THIS GUARDS
 *
 * A world tile that says "Brent 130.80" without "close of 2026-09-15" is invented
 * freshness. A holiday written by FRED as "." read as 0 is an invented crash. A
 * central bank's NAME read as a rates channel put 10 of 10 macro items into lane 7
 * on the day this was built. No network here: every fetch is a fake.
 */

const assert = require('assert');
const path = require('path');
const W = require(path.join(__dirname, '..', 'world-data.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body, headers: { getSetCookie: () => [] } });

(async () => {
  console.log('world-data\n');

  /* ── §1 — FRED CSV ───────────────────────────────────────────────────────── */
  console.log('  §1 — FRED values keep their dates, and a holiday is not zero');
  const obs = W.parseFredCsv('observation_date,DCOILBRENTEU\n2026-09-10,120.1\n2026-09-11,.\n2026-09-14,\n2026-09-15,130.8\n');
  ok(obs.length === 2 && obs.every((o) => o.value !== 0), 'FRED\'s "." and blank days are skipped — a closed market is not a price of 0');
  const l = W.latestOf({ id: 'DCOILBRENTEU', name: 'Brent crude', unit: '$/bbl' }, obs, Date.parse('2026-09-17T04:00:00Z'));
  ok(l.value === 130.8 && l.date === '2026-09-15' && l.prevDate === '2026-09-10', 'the latest value carries its own observation date and the previous one');
  ok(l.lagDays === 2 && l.changePct === 8.91, 'and its lag in days (2) and change (+8.91%) — the lag is what stops it being read as live');
  const empty = W.latestOf({ id: 'X', name: 'x', unit: '' }, [], Date.now());
  ok(empty.value === null && empty.change === null && empty.lagDays === null, 'no observations → nulls, not zeros');

  /* ── §2 — the FOMC calendar ──────────────────────────────────────────────── */
  console.log('\n  §2 — the Fed\'s own meeting calendar');
  const html = `
    <h4><a id="1">2027 FOMC Meetings</a></h4>
    <div class="fomc-meeting__month col"><strong>January</strong></div><div class="fomc-meeting__date col">26-27</div>
    <h4><a id="2">2026 FOMC Meetings</a></h4>
    <div class="fomc-meeting__month col"><strong>January</strong></div><div class="fomc-meeting__date col">27-28</div>
    <div class="fomc-meeting__month col"><strong>Apr/May</strong></div><div class="fomc-meeting__date col">30-1</div>
    <div class="fomc-meeting__month col"><strong>September</strong></div><div class="fomc-meeting__date col">15-16*</div>
    <h4><a id="3">2021 FOMC Meetings</a></h4>
    <div class="fomc-meeting__month col"><strong>December</strong></div><div class="fomc-meeting__date col">14-15*</div>`;
  const cal = W.parseFomcCalendar(html);
  ok(cal.length === 5, 'every meeting in every year panel is parsed');
  ok(cal[0].decisionDate === '2021-12-15' && cal[cal.length - 1].decisionDate === '2027-01-27',
    'meetings come back in TIME order — the page lists 2027 before 2026 before 2021, and page order made "last meeting" December 2021');
  const sep = cal.find((x) => x.decisionDate === '2026-09-16');
  ok(sep && sep.sep === true && sep.statementIst === '2026-09-16 23:30 IST', 'September 15-16*: SEP meeting, statement 2:00 pm New York = 23:30 IST in summer time');
  const jan = cal.find((x) => x.decisionDate === '2026-01-28');
  ok(jan.statementIst === '2026-01-29 00:30 IST', 'January: 2:00 pm New York in winter time = 00:30 IST the NEXT day — New York\'s own DST rule, not a fixed offset');
  ok(cal.some((x) => x.decisionDate === '2026-05-01' && x.label === 'Apr/May 30-1'), 'an Apr/May 30-1 meeting decides on May 1');
  ok(W.parseFomcCalendar('<html>layout changed</html>').length === 0, 'a changed layout parses to nothing — never a guessed date');

  /* ── §3 — the RSS feeds ──────────────────────────────────────────────────── */
  console.log('\n  §3 — central bank and energy RSS');
  const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map((i) => `<item><title><![CDATA[${i.t}]]></title><link>${i.l}</link>${i.d ? `<pubDate>${i.d}</pubDate>` : ''}</item>`).join('')}</channel></rss>`;
  const now = Date.parse('2026-09-17T04:00:00Z');
  const bodies = {
    fed: rss([{ t: 'Federal Reserve issues FOMC statement', l: 'f1', d: 'Wed, 16 Sep 2026 18:00:00 GMT' },
              { t: 'Federal Reserve Board announces approval of application by Cadence Bank', l: 'f2', d: 'Wed, 16 Sep 2026 17:00:00 GMT' }]),
    boe: rss([{ t: 'Chancellor announces Bank of England appointments', l: 'b1', d: 'Wed, 16 Sep 2026 15:03:08 +0100' },
              { t: 'Bank Rate maintained at 3.75% - September 2026', l: 'b2', d: 'Thu, 17 Sep 2026 12:00:00 +0100' },
              { t: 'An item with no date', l: 'b3' }]),
    eia: rss([{ t: 'Corpus Christi LNG expansion makes facility the second-largest in the United States', l: 'e1', d: 'Tue, 15 Sep 2026 09:00:00 EST' }]),
  };
  const sources = [
    { key: 'fed', source: 'FED', group: 'centralBanks', url: 'http://t/fed' },
    { key: 'ecb', source: 'ECB', group: 'centralBanks', url: 'http://t/ecb' },
    { key: 'boe', source: 'BOE', group: 'centralBanks', url: 'http://t/boe' },
    { key: 'eia', source: 'EIA', group: 'energy', url: 'http://t/eia' },
  ];
  const fetch = async (u) => {
    if (u.includes('/ecb')) return reply('Forbidden', 403);
    const k = u.split('/').pop(); return reply(bodies[k] || '');
  };
  const feed = new W.MacroRssFeed({ fetch, sources });
  const got = await feed.fetch();
  ok(got.ok && got.rows.length === 5, 'four sources, one refused: the three that answered give 5 dated rows');
  ok(feed.bySource.ecb.ok === false && /HTTP_403/.test(feed.bySource.ecb.reason) && /partial/.test(feed.status().lastError),
    'the refused source is recorded per source and the feed says it is PARTIAL — not a quiet central bank');
  ok(feed.bySource.boe.noTime === 1, 'an item with no publication time is COUNTED and not placed in time by guess');
  ok(feed.groupOk('centralBanks').ok && feed.groupOk('energy').ok, 'each group reads as answering when any of its sources did');

  /* ── §4 — the whole: events for lane 7, and health ───────────────────────── */
  console.log('\n  §4 — lane 7 events and source health');
  const fred = new W.FredFeed({ fetch: async (u) => reply(u.includes('DCOILBRENTEU')
    ? 'observation_date,DCOILBRENTEU\n2026-09-14,121.25\n2026-09-15,130.8\n' : 'observation_date,X\n2026-09-15,1\n'),
    series: [{ id: 'DCOILBRENTEU', name: 'Brent crude', unit: '$/bbl', channel: 'CRUDE' }, { id: 'DGS10', name: 'US 10y', unit: '%', channel: 'US_RATES' }] });
  const fomc = new W.FomcCalendarFeed({ fetch: async () => reply(html) });
  const world = new W.WorldData({ fred, rss: new W.MacroRssFeed({ fetch, sources }), fomc, persist: false, maxAgeH: 72 });
  const realNow = Date.now;
  Date.now = () => now;   // the snapshot's own clock, for a deterministic 72-hour window
  try {
    const snap = await world.refresh();
    ok(snap.series.length === 2 && snap.series[0].id === 'DCOILBRENTEU' && snap.series[0].date === '2026-09-15',
      'the snapshot carries every series with its date');
    ok(/DAILY CLOSES/.test(snap.grade) && /not live/.test(snap.grade), 'and says, in its grade, that these are daily closes and not live prices');
    const ev = world.events(now);
    const titles = ev.events.map((e) => e.title);
    ok(titles.includes('FED — Federal Reserve issues FOMC statement') && titles.includes('BOE — Bank Rate maintained at 3.75% - September 2026')
      && titles.some((t) => /LNG/.test(t)), 'the FOMC statement, the Bank Rate decision and the LNG report become lane-7 events');
    ok(!titles.some((t) => /appointments|Cadence Bank/.test(t)) && ev.skipped.NO_CHANNEL === 2,
      'the Bank of England appointments and the Fed bank approval do NOT, and are counted as NO_CHANNEL');
    ok(ev.events.every((e) => e.tier === 'A1' && e.laneHint === 'global-macro' && e.eventWeight === 0 && e.stocks.length === 0),
      'every world event is tier A1, bound to lane 7, weightless and symbol-free — it informs, it does not alert');
    ok(snap.fomc.next && snap.fomc.next.decisionDate === '2027-01-27' && snap.fomc.last.decisionDate === '2026-09-16',
      'the next FOMC decision and the last one are read in time order');
    const h = world.health(now);
    ok(h.fred.ok && h.centralBanks.ok && h.energy.ok, 'health: FRED, central banks and energy all answering');
    const stale = world.health(now + 4 * 3600e3);
    ok(stale.fred.ok === false && /stale/.test(stale.fred.reason),
      'four hours later with no refresh, FRED (60-minute gap) reads stale — a working-looking badge must expire');
  } finally { Date.now = realNow; }

  const dead = new W.WorldData({ fred: new W.FredFeed({ fetch: async () => reply('', 500), series: [{ id: 'X', name: 'x', unit: '' }] }),
                                 rss: new W.MacroRssFeed({ fetch: async () => { throw new Error('ECONNRESET'); }, sources }),
                                 fomc: new W.FomcCalendarFeed({ fetch: async () => reply('', 503) }), persist: false });
  const snap2 = await dead.refresh();
  const h2 = dead.health();
  ok(snap2.series.length === 0 && h2.fred.ok === false && h2.centralBanks.ok === false,
    'when everything fails the snapshot is EMPTY and health says not ok — not a quiet world');
  ok(/UNREACHABLE|HTTP_500|last attempt failed/.test(h2.fred.reason), 'and says why');

  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
