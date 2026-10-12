'use strict';
/**
 * telegram-notify — TELEGRAM IS REMOVED. This module is a permanent refusal, not a sender.
 *
 * The owner removed Telegram from the whole program on 2026-09-14 and re-confirmed it on 2026-10-12
 * (APPROVALS A16 = "ના": keep it removed everywhere). Until 2026-10-12 this file still held an opt-in
 * sender to the Telegram Bot API (it never sent anything: TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID were never set).
 * That code is gone (copy in backups/telegram-removal_2026-10-12/). The module is kept only so the scanner
 * modules that were handed `notify` keep loading: every send() is refused and counted, nothing is queued,
 * no network module is loaded, no environment variable is read.
 *
 * The bot's only alert channel is the inbox (alerts.js) + the pages. test/telegram-removed.test.js fails
 * if any runtime code can reach the Telegram Bot API or its web previews again, or a config switches Telegram back on.
 */
const REMOVED = Object.freeze({
  code: 'TELEGRAM_REMOVED',
  reason: 'owner removed Telegram 2026-09-14 (re-confirmed A16 2026-10-12)',
});

/** kept for old callers: scrubs anything that looks like a bot token from a text */
const redact = (s) => String(s || '').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***');

class TelegramNotify {
  constructor() { this.stats = { sent: 0, refused: 0, lastRefusedAt: null }; }
  enabled() { return false; }
  status() { return { enabled: false, removed: true, state: 'REMOVED', code: REMOVED.code, reason: REMOVED.reason, ...this.stats }; }
  /** always refused; never throws */
  send() {
    this.stats.refused++; this.stats.lastRefusedAt = new Date().toISOString();
    return { queued: false, removed: true, code: REMOVED.code, reason: REMOVED.reason };
  }
}
let _one = null;
module.exports = { TelegramNotify, shared: () => (_one || (_one = new TelegramNotify())), redact, REMOVED };
