'use strict';
/**
 * telegram-notify — scanner alerts to the owner's phone (owner, 29-09-2026: "badha default ok",
 * item 15/16: page beep + Telegram for signals and for health problems).
 *
 * HISTORY: alerts.js had a Telegram sender that was removed on 2026-09-14 at the operator's
 * request (it had never been configured). This is a SEPARATE, opt-in sender for the scanners
 * only: it does nothing until the owner himself puts TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID
 * in .env. The token is never logged, returned or shown; errors are redacted.
 *
 * One message per 1.1 s (Telegram allows ~1/s per chat), the same key at most once per
 * dedupeMin, a queue of at most 200 (oldest dropped and counted). Text only — no orders.
 */
const https = require('https');

const TOKEN = () => String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const CHAT = () => String(process.env.TELEGRAM_CHAT_ID || '').trim();
const redact = (s) => String(s || '').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***').replace(TOKEN() || '\u0000', '***');

class TelegramNotify {
  constructor(o = {}) {
    this.post = o.post || defaultPost;
    this.dedupeMs = (o.dedupeMin ?? 10) * 60e3;
    this.q = []; this.seen = new Map(); this.busy = false; this.last = 0;
    this.stats = { sent: 0, failed: 0, deduped: 0, dropped: 0, lastError: null, lastSentAt: null };
  }
  enabled() { return !!(TOKEN() && CHAT()); }
  status() { return { enabled: this.enabled(), tokenSet: !!TOKEN(), chatSet: !!CHAT(), queued: this.q.length, ...this.stats }; }
  /** queue one message; returns what happened (never throws) */
  send(text, { key = null } = {}) {
    if (!this.enabled()) return { queued: false, reason: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set in .env' };
    const t = Date.now();
    if (key) { const p = this.seen.get(key); if (p && t - p < this.dedupeMs) { this.stats.deduped++; return { queued: false, reason: 'duplicate' }; } this.seen.set(key, t); }
    if (this.q.length >= 200) { this.q.shift(); this.stats.dropped++; }
    this.q.push(String(text).slice(0, 3900));
    this._pump();
    return { queued: true };
  }
  async _pump() {
    if (this.busy) return; this.busy = true;
    try {
      while (this.q.length) {
        const wait = this.last + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const text = this.q.shift(); this.last = Date.now();
        try { await this.post(TOKEN(), CHAT(), text); this.stats.sent++; this.stats.lastSentAt = new Date().toISOString(); }
        catch (e) { this.stats.failed++; this.stats.lastError = redact(e.message).slice(0, 160); }
      }
    } finally { this.busy = false; }
  }
}
function defaultPost(token, chat, text) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true });
    const req = https.request({ hostname: 'api.telegram.org', path: `/bot${token}/sendMessage`, method: 'POST', timeout: 10000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => (res.statusCode === 200 ? resolve() : reject(new Error(`Telegram HTTP ${res.statusCode}: ${d.slice(0, 120)}`))));
    });
    req.on('timeout', () => req.destroy(new Error('Telegram timeout')));
    req.on('error', reject); req.end(body);
  });
}
let _one = null;
module.exports = { TelegramNotify, shared: () => (_one || (_one = new TelegramNotify())), redact };
