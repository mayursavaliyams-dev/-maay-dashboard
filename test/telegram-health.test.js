'use strict';
/* @test:unit @test:integration @test:failure — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* telegram-notify (REMOVED by owner 2026-09-14, A16 2026-10-12: every send refused) + scanner-health (feed down, stale prices, token, 429 burst) */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
(async () => {
  console.log('telegram (removed) + health\n');
  const { TelegramNotify, redact } = require('../telegram-notify');
  const posted = [];
  /* even with both variables set and a post function handed in, nothing can be sent */
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABCsecretTOKEN'; process.env.TELEGRAM_CHAT_ID = '999';
  const tg = new TelegramNotify({ post: async (tok, chat, text) => { posted.push(text); } });
  const r = tg.send('x', { key: 'k1' });
  ok(!tg.enabled() && r.queued === false && r.code === 'TELEGRAM_REMOVED', 'Telegram removed: send refused with TELEGRAM_REMOVED, even with token + chat set');
  ok(posted.length === 0 && tg.status().state === 'REMOVED' && !JSON.stringify(tg.status()).includes('ABCsecret'), 'nothing posted; status says REMOVED and carries no token');
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID;
  ok(redact('bot123456:ABCsecretTOKEN failed') === 'bot*** failed', 'redact() kept for old callers');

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
