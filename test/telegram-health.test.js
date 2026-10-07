'use strict';
/* @test:unit @test:integration @test:failure @test:performance — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* telegram-notify (opt-in, never shows the token) + scanner-health (feed down, stale prices, token, 429 burst) */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log('telegram + health\n');
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID;
  const { TelegramNotify, redact } = require('../telegram-notify');
  const sent = [];
  const tg = new TelegramNotify({ post: async (tok, chat, text) => { sent.push({ tok, chat, text, at: Date.now() }); } });
  ok(!tg.enabled() && tg.send('x').queued === false, 'without TELEGRAM_BOT_TOKEN / CHAT_ID: nothing is sent (opt-in)');
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABCsecretTOKEN'; process.env.TELEGRAM_CHAT_ID = '999';
  ok(tg.enabled() && !JSON.stringify(tg.status()).includes('ABCsecret'), 'enabled; status never contains the token');
  tg.send('a', { key: 'k1' }); tg.send('a again', { key: 'k1' }); tg.send('b');
  await sleep(1400);
  ok(sent.length === 2 && tg.stats.deduped === 1, 'same key within 10 min sent once');
  ok(sent[1].at - sent[0].at >= 1000, 'at most one message per ~1.1 s');
  ok(redact('https://api.telegram.org/bot123456:ABCsecretTOKEN/sendMessage failed') === 'https://api.telegram.org/bot***/sendMessage failed', 'errors are redacted');
  const bad = new TelegramNotify({ post: async () => { throw new Error('HTTP 400 for bot123456:ABCsecretTOKEN'); } });
  bad.send('x'); await sleep(50);
  ok(bad.stats.failed === 1 && !bad.stats.lastError.includes('ABCsecret'), 'a failed send is counted, token redacted');

  /* health */
  const said = [];
  let clock = Date.parse('2026-10-01T10:00:00+05:30');
  const feedMod = require('../dhan-tick-feed');
  const { DhanTickFeed } = feedMod;
  const fake = new DhanTickFeed({ now: () => clock }); fake.wanted.set('NSE_EQ:1', { seg: 'NSE_EQ', id: 1 });
  const realPeek = feedMod.peek; feedMod.peek = () => fake;
  const OO = { S: { lastPollAt: new Date(clock).toISOString(), lastError: null } };
  let hours = 20, refusals = 0;
  const H = require('../scanner-health')({ notify: (t, o) => said.push(o.key), optionOrb: OO, now: () => clock, tokenHoursLeft: () => hours, rateStats: () => ({ quote: { refusals }, data: { refusals: 0 } }) });
  H.check(); clock += 20e3; H.check();
  ok(!said.includes('feed-down'), 'feed down for 20 s: no alert yet');
  clock += 15e3; H.check();
  ok(said.includes('feed-down'), 'feed down > 30 s during the session → alert');
  OO.S.lastPollAt = new Date(clock - 90e3).toISOString(); H.check();
  ok(said.includes('stale-prices'), 'option prices 90 s old → alert');
  hours = 1.5; H.check();
  ok(said.some((k) => /^token-.*-2h$/.test(k)), 'token under 2 hours → alert (hours from the token date only)');
  refusals = 7; H.check();
  ok(said.includes('429-burst'), '7 new 429 refusals in a minute → alert');
  clock = Date.parse('2026-10-03T10:00:00+05:30'); const before = said.length; hours = 20; H.check();
  ok(said.length === before, 'Saturday: no market alerts');
  feedMod.peek = realPeek;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
