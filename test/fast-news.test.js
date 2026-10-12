'use strict';
/* @test:unit @test:integration @test:failure — new module (02-10-2026): fast-news (pasted WhatsApp / broker / TV
   items) and news-speed.leads() "who was first". Contract tests.
   2026-10-12 (owner A16): the Telegram channel reader is REMOVED — no fetch, the channel list refuses (410). */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const FN = require('../fast-news.js'); const NSm = require('../news-speed.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const D = '2026-10-05';

(async () => {
  console.log('fast-news\n');
  /* ── helpers ── */
  const now = at(D, 10, 0);
  ok(FN.heardTime('09:41', now) === at(D, 9, 41) && FN.heardTime('nonsense', now) === null && FN.heardTime('', now) === null, '"09:41" = today 09:41 IST; unreadable time refused');
  ok(FN.isLocalNet({ socket: { remoteAddress: '::ffff:192.168.1.7' } }) && FN.isLocalNet({ socket: { remoteAddress: '127.0.0.1' } }) && !FN.isLocalNet({ socket: { remoteAddress: '49.36.10.2' } }), 'paste allowed from the PC and the home Wi-Fi only, not from the internet');
  ok(!FN.FROM_LIST.some((x) => /telegram/i.test(x)) && FN.parseTelegram === undefined && FN.channelName === undefined, 'Telegram removed: not a paste source, no channel parser exported');

  /* ── module: Telegram reader removed, paste kept ── */
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-')); let clock = at(D, 9, 5);
  const cfgFile = path.join(data, 'fast-news.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ telegram: [{ name: 'mktnews' }] }));           // an old list on disk is ignored
  const fetched = [];
  const fo = ['HAL', 'BEL', 'RELIANCE', 'TCS', 'IDEA'];
  const F = FN.create({ dir: path.join(data, 'fast-news'), cfgFile, now: () => clock, fetch: async (u) => { fetched.push(u); return { ok: true, status: 200, text: async () => '' }; },
    foSymbols: () => fo, detect: (t) => (/reliance/i.test(t) ? ['RELIANCE'] : []) });
  assert.throws(() => F.setChannels(['@mktnews']), (e) => e.code === 'TELEGRAM_REMOVED' && e.status === 410); n++; console.log('  ✓ setChannels refuses: TELEGRAM_REMOVED (410)');
  await F.tick(); await F.tick();
  ok(fetched.length === 0 && F.channels().length === 0 && F.status().length === 0 && F.telegram().state === 'REMOVED', 'tick reads nothing (no fetch even with an old channel list on disk); status says REMOVED');
  ok(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).telegram.length === 1, 'the config file is not rewritten by the module');

  clock = at(D, 9, 42);
  const hal = F.addTip({ text: 'HAL bags big defence order; IDEA of the day: BUY', from: 'Broker app', heardAt: '09:41' });
  ok(hal.postedAt === at(D, 9, 41) && hal.stocks.join() === 'HAL' && hal.source === 'Broker app', 'pasted item: HAL found, "IDEA" as a word not taken as Vodafone Idea');
  const tip = F.addTip({ text: 'Reliance board to consider fund raise — WhatsApp group', from: 'WhatsApp', heardAt: '09:30', symbols: 'tcs, xyz' });
  ok(tip.postedAt === at(D, 9, 30) && tip.stocks.sort().join() === 'RELIANCE,TCS' && tip.source === 'WhatsApp', 'pasted item: your time kept, stocks from the text + typed F&O symbols (unknown XYZ dropped)');
  ok(F.addTip({ text: 'heard this on a channel today', from: 'Telegram' }).source === 'Other', 'a paste labelled "Telegram" is stored as "Other" (not a source any more)');
  assert.throws(() => F.addTip({ text: 'short' }), /at least 8/); n++; console.log('  ✓ an empty / too short paste is refused');
  assert.throws(() => F.addTip({ text: 'HAL order news text', heardAt: '25:99' }), /time not understood/); n++; console.log('  ✓ an impossible time is refused, never guessed');

  /* ── leads: who was first ── */
  fs.mkdirSync(path.join(data, 'nse-filings')); fs.mkdirSync(path.join(data, 'news'));
  const iso = (ms) => new Date(ms).toISOString(); const ist = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  fs.writeFileSync(path.join(data, 'nse-filings', `${D}.jsonl`), [
    { symbol: 'HAL', company: 'Hindustan Aeronautics Limited', subject: 'Award of Order', sortTime: ist(at(D, 10, 2)), seenAt: iso(at(D, 10, 3)) },
    { symbol: 'RELIANCE', company: 'Reliance Industries Limited', subject: 'Board Meeting Intimation', sortTime: ist(at(D, 9, 0)), seenAt: iso(at(D, 9, 1)) },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(path.join(data, 'news', `news-${D}.jsonl`), [
    { title: 'HAL shares jump on defence order', stocks: ['HAL'], sourceName: 'ET Markets', url: 'u1', publishedAt: iso(at(D, 10, 30)), capturedAt: iso(at(D, 10, 40)) },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  const NS = NSm.create({ dataDir: data, reportDir: path.join(data, 'news-report'), fast: F, foSymbols: () => fo, now: () => clock,
    titleStocks: (t) => (/HAL/.test(t) ? ['HAL'] : []), sentiment: () => ({ score: 50, label: 'BULLISH' }), classify: () => ({ verdict: 'MAPPED', type: 'ORDER' }) });
  const L = NS.leads(D);
  const lh = L.rows.find((r) => r.symbol === 'HAL'), lr = L.rows.find((r) => r.symbol === 'RELIANCE'), lt = L.rows.find((r) => r.symbol === 'TCS');
  ok(lh.verdict === 'YOU FIRST' && lh.filing.leadMin === 22 && lh.media.leadMin === 59, `HAL: broker app 09:41 → filing reached bot 10:03 (+${lh.filing.leadMin} min), ET 10:40 (+${lh.media.leadMin} min) → YOU FIRST`);
  ok(lr.verdict === 'BOT FIRST' && lr.filing.leadMin === -29, 'RELIANCE: the filing reached the bot 29 min before the WhatsApp item → BOT FIRST');
  ok(lt.verdict === 'BOT NEVER GOT IT' && !lt.filing && !lt.media, 'TCS: no filing, no newspaper → BOT NEVER GOT IT');
  ok(L.youFirst === 1 && L.botFirst === 1 && L.never === 1 && L.telegramPosts === 0, 'summary per pasted item; no Telegram posts');

  /* ── the 06:00 report carries your sources ── */
  const rep = NS.buildReport(plusDay(D), { save: false });
  const rh = rep.rows.find((r) => r.symbol === 'HAL');
  ok(rh && rh.items.some((i) => i.source === 'Broker app') && rh.items.some((i) => i.stage === 'YOUR SOURCE'), 'morning report: your pasted item listed with the stock as "YOUR SOURCE"');
  const v = NS.view(D);
  ok(v.fast && v.fast.channels.length === 0 && v.fast.telegram.state === 'REMOVED' && v.fast.leads.checks === 3 && v.chain.some((c) => c.stage === 'YOUR SOURCE')
    && !v.chain.some((c) => /telegram|t\.me/i.test(JSON.stringify(c))), 'page data: no channels, Telegram REMOVED, who-was-first, the paste chain row and no Telegram chain row');

  /* ── the channel-list route answers 410 ── */
  const routes = {};
  const app = { get: () => {}, post: (p, fn) => { routes[p] = fn; } };
  NSm.mount(app, { fast: F, dataDir: data, reportDir: path.join(data, 'news-report2'), noTimer: true, isLocalNet: () => true });
  let status = null, body = null;
  await routes['/api/fast-news/channels']({ body: { channels: ['mktnews'] }, socket: { remoteAddress: '127.0.0.1' } }, { status(s) { status = s; return this; }, json(b) { body = b; return this; } });
  ok(status === 410 && body.error === 'TELEGRAM_REMOVED' && /2026-09-14/.test(body.reason), 'POST /api/fast-news/channels → 410 TELEGRAM_REMOVED with the reason');

  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
function plusDay(d) { return new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10); }
