'use strict';
/* @test:unit @test:integration @test:failure — new module (02-10-2026): fast-news (the owner's Telegram channels
   + pasted WhatsApp / broker / TV items) and news-speed.leads() "who was first". Contract tests. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const FN = require('../fast-news.js'); const NSm = require('../news-speed.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const D = '2026-10-05';

const post = (ch, id, iso, html) => `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="${ch}/${id}" data-view="x"><div class="tgme_widget_message_text js-message_text" dir="auto">${html}</div><div class="tgme_widget_message_footer"><a class="tgme_widget_message_date" href="https://t.me/${ch}/${id}"><time datetime="${iso}" class="time">x</time></a></div></div></div>`;
const photo = (ch, id) => `<div class="tgme_widget_message js-widget_message" data-post="${ch}/${id}"><a class="tgme_widget_message_photo_wrap"></a><time datetime="2026-10-05T03:00:00+00:00" class="time">x</time></div>`;

(async () => {
  console.log('fast-news\n');
  /* ── helpers ── */
  const P = FN.parseTelegram(post('mktnews', 10, '2026-10-05T03:40:00+00:00', '<b>HAL</b> bags ₹2,000 cr order<br/>from MoD &amp; more') + photo('mktnews', 11));
  ok(P.length === 1 && P[0].text === 'HAL bags ₹2,000 cr order\nfrom MoD & more' && P[0].postedAt === Date.parse('2026-10-05T03:40:00Z') && P[0].link === 'https://t.me/mktnews/10', 'Telegram post: text without tags, post time, link; a photo without caption skipped');
  ok(FN.channelName('@mkt_news') === 'mkt_news' && FN.channelName('https://t.me/s/MktNews/55') === 'MktNews' && FN.channelName('t.me/+AbCd123') === null && FN.channelName('ab') === null, 'channel names: @name, t.me links accepted; private invite link and junk refused');
  const now = at(D, 10, 0);
  ok(FN.heardTime('09:41', now) === at(D, 9, 41) && FN.heardTime('nonsense', now) === null && FN.heardTime('', now) === null, '"09:41" = today 09:41 IST; unreadable time refused');
  ok(FN.isLocalNet({ socket: { remoteAddress: '::ffff:192.168.1.7' } }) && FN.isLocalNet({ socket: { remoteAddress: '127.0.0.1' } }) && !FN.isLocalNet({ socket: { remoteAddress: '49.36.10.2' } }), 'paste allowed from the PC and the home Wi-Fi only, not from the internet');

  /* ── module: channels, polling, paste ── */
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-')); let clock = at(D, 9, 5);
  let page = post('mktnews', 10, '2026-10-05T03:30:00+00:00', 'Old post about BEL');
  let refuse = false;
  const fake = async (u) => (refuse ? { ok: true, status: 200, text: async () => '<html>no messages</html>' } : { ok: true, status: 200, text: async () => page });
  const fo = ['HAL', 'BEL', 'RELIANCE', 'TCS', 'IDEA'];
  const F = FN.create({ dir: path.join(data, 'fast-news'), cfgFile: path.join(data, 'fast-news.json'), now: () => clock, fetch: fake, foSymbols: () => fo, detect: (t) => (/reliance/i.test(t) ? ['RELIANCE'] : []) });
  const sc = F.setChannels(['@mktnews', 't.me/+secret', 'mktnews']);
  ok(sc.channels.join() === 'mktnews' && sc.rejected.join() === 't.me/+secret', 'channel list saved once; private link rejected with its name');
  await F.tick();
  let rows = F.rowsOf(D);
  ok(rows.length === 1 && rows[0].firstRead === true && rows[0].stocks.join() === 'BEL', 'first read after a start is flagged firstRead (its delay is our downtime); bare symbol BEL found');
  clock = at(D, 9, 42);
  page += post('mktnews', 12, '2026-10-05T04:11:00+00:00', 'HAL bags big defence order; IDEA of the day: BUY');
  await F.tick();
  rows = F.rowsOf(D);
  const hal = rows.find((r) => r.uid === 'tg|mktnews/12');
  ok(hal && !hal.firstRead && hal.lagSec === 60 && hal.stocks.join() === 'HAL', 'new post: delay 60 s measured, HAL found, "IDEA" as a word not taken as Vodafone Idea');
  await F.tick(); ok(F.rowsOf(D).length === 2, 'the same post is never stored twice');
  refuse = true; clock = at(D, 9, 50); await F.tick();
  ok(/no public preview/.test(F.status()[0].error), 'a channel without a public preview is shown with the reason');

  const tip = F.addTip({ text: 'Reliance board to consider fund raise — WhatsApp group', from: 'WhatsApp', heardAt: '09:30', symbols: 'tcs, xyz' });
  ok(tip.postedAt === at(D, 9, 30) && tip.stocks.sort().join() === 'RELIANCE,TCS' && tip.source === 'WhatsApp', 'pasted item: your time kept, stocks from the text + typed F&O symbols (unknown XYZ dropped)');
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
  ok(lh.verdict === 'YOU FIRST' && lh.filing.leadMin === 22 && lh.media.leadMin === 59, `HAL: Telegram 09:41 → filing reached bot 10:03 (+${lh.filing.leadMin} min), ET 10:40 (+${lh.media.leadMin} min) → YOU FIRST`);
  ok(lr.verdict === 'BOT FIRST' && lr.filing.leadMin === -29, 'RELIANCE: the filing reached the bot 29 min before the WhatsApp item → BOT FIRST');
  ok(lt.verdict === 'BOT NEVER GOT IT' && !lt.filing && !lt.media, 'TCS: no filing, no newspaper → BOT NEVER GOT IT');
  ok(L.youFirst === 1 && L.botFirst === 1 && L.never === 1 && L.bySource.length === 2 && !L.rows.some((r) => r.symbol === 'BEL'), 'summary per source; first-read posts left out of the comparison');

  /* ── the 06:00 report carries your sources ── */
  const rep = NS.buildReport(plusDay(D), { save: false });
  const rh = rep.rows.find((r) => r.symbol === 'HAL');
  ok(rh && rh.items.some((i) => i.source === 'Telegram @mktnews') && rh.items.some((i) => i.stage === 'YOUR SOURCE'), 'morning report: your Telegram item listed with the stock as "YOUR SOURCE"');
  const v = NS.view(D);
  ok(v.fast && v.fast.channels.length === 1 && v.fast.leads.checks === 3 && v.chain.some((c) => c.stage === 'YOUR SOURCE'), 'page data: channels, who-was-first and the chain row');

  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
function plusDay(d) { return new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10); }
