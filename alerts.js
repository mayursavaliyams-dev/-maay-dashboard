/* alerts.js — the main bot's one way of telling a human something.
 *
 * WHY THIS EXISTS
 *
 * `server.js:54` reads `const telegram = null`, with the comment: "Telegram
 * integration removed. `telegram` stays null so every guarded `telegram?.enabled`
 * call site throughout the file safely no-ops."
 *
 * Every alert path in the main bot is therefore dead code — token expiry, the
 * data-source watchdog's HEALTHY→DEGRADED→DOWN transition, trade events. The
 * watchdog correctly detects its own failure and has no way to say so, and
 * `start-bot.ps1:59` launches the server with `-WindowStyle Minimized`, so the
 * console nobody is watching is the only place it lands. `docs/113` §7.3.
 *
 * WHY NOT REUSE stock/telegram.js
 *
 * A complete 84-line `TelegramAlerter` already exists in the sibling stock bot.
 * Requiring it across the deployable boundary would be the wrong direction:
 * `test/estate-boundary.test.js` exists precisely because those two deployables
 * once leaked into each other through a shared flag and a shared `.env`, and no
 * module test could catch it because nothing was wrong with any module — "the
 * defect was in the space between them". Today there is not one main→stock/
 * require. This does not add the first.
 *
 * It also has a flaw this must not copy: when disabled, its every method is a
 * "safe no-op, so callers never need to guard". That is the shape of every defect
 * in `docs/113` — an absence that returns something indistinguishable from
 * success. A caller cannot tell "sent" from "silently dropped".
 *
 * THE RULE HERE: EVERY SEND RETURNS WHAT HAPPENED
 *
 *   { delivered: true,  id, at }
 *   { delivered: false, reason: 'NOT_CONFIGURED' | 'DUPLICATE' | 'RATE_LIMITED'
 *                             | 'TRANSPORT_ERROR' | 'DISABLED', detail, id, at }
 *
 * `delivered: false` is never an error a caller must handle — it is a fact a
 * caller may record. What it may not do is look like `true`.
 *
 * WHAT THIS IS FOR
 *
 * It is the precondition for the 10-task monitoring system in `docs/116`. That
 * design is nine parts detection and one part delivery, and the delivery part is
 * the one that is zero today. Detection nobody receives is not monitoring.
 */

'use strict';

const https = require('https');
const { dataPath } = require('./data-paths.js');
const { writeJsonSync, readJsonSync } = require('./safe-write');

const LEDGER = dataPath('alerts-sent.json', 'ALERTS_LEDGER_FILE');

/* THE IN-BOT INBOX.
   ──────────────────────────────────────────────────────────────────────────
   Telegram was the only transport, so with no token every alert returned
   DISABLED and the monitor's whole output was a counter of things it had
   refused to say. That is a delivery channel nobody asked for standing in the
   way of one that needs nothing: the bot has a screen.

   So every alert is written HERE first, unconditionally, and Telegram becomes
   an optional second copy. The inbox cannot be DISABLED, has no token, and
   fails only if the disk does — and when the disk does fail it says so rather
   than reporting the alert as delivered. */
const INBOX = dataPath('alerts-inbox.json', 'ALERTS_INBOX_FILE');

const DEFAULTS = Object.freeze({
  /* An hourly monitor that goes wrong sends a message every few seconds. The cap
     is the difference between a noisy hour and a phone nobody looks at again.
     When it trips it says so ONCE, rather than going quiet. */
  maxPerHour: 30,
  /* How long an id counts as already-sent. A monitoring task re-runs hourly and
     will re-detect the same catalyst; the same alert must not arrive twice. Long
     enough to cover a trading day, short enough that tomorrow's genuine repeat
     still arrives. */
  dedupeWindowMs: 14 * 3600 * 1000,
  /* Kept small: the point of this file is delivery, not history. */
  keepRows: 500,
  timeoutMs: 10000,
});

class Alerts {
  /**
   * @param {object} [cfg]
   * @param {string} [cfg.botToken]  defaults to TELEGRAM_BOT_TOKEN
   * @param {string} [cfg.chatId]    defaults to TELEGRAM_CHAT_ID
   * @param {boolean}[cfg.enabled]   defaults to TELEGRAM_ENABLED === 'true'
   * @param {string} [cfg.ledgerFile] omit for the default path; a test passes its own
   */
  constructor(cfg = {}) {
    this.botToken = cfg.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '';
    this.chatId = cfg.chatId ?? process.env.TELEGRAM_CHAT_ID ?? '';
    this.enabled = cfg.enabled ?? (String(process.env.TELEGRAM_ENABLED || '').toLowerCase() === 'true');
    this.opts = { ...DEFAULTS, ...(cfg.opts || {}) };
    this.now = cfg.now || (() => Date.now());
    this.log = cfg.log || console;
    /* Injectable so a test can drive every branch without a network or a token. */
    this._post = cfg.post || this._httpPost.bind(this);

    /* Explicit, so a caller and a status page can BOTH see why nothing arrives. */
    this.configured = !!(this.botToken && this.chatId);
    if (this.enabled && !this.configured) {
      this.log.warn('[alerts] TELEGRAM_ENABLED=true but the bot token or chat id is missing — '
        + 'nothing will be delivered, and every send will say so.');
    }

    this.ledgerFile = cfg.ledgerFile !== undefined ? cfg.ledgerFile : LEDGER;
    this.inboxFile = cfg.inboxFile !== undefined ? cfg.inboxFile : INBOX;
    this._inboxError = null;
    this.stats = { attempted: 0, delivered: 0, duplicate: 0, rateLimited: 0, failed: 0,
                   unconfigured: 0, inboxed: 0, inboxFailed: 0 };
    this._rows = this._load();
    this._cappedAt = null;
  }

  /* ── the ledger ──────────────────────────────────────────────────────────── */

  _load() {
    if (!this.ledgerFile) return [];
    try {
      const rows = readJsonSync(this.ledgerFile, {
        fallback: [],
        onRecover: (reason, bak) => this.log.warn(`[alerts] ledger was corrupt (${reason}); recovered from ${bak}.`),
      });
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      /* Unreadable is not empty. Starting fresh would re-send everything already
         delivered, which on a monitoring system means the operator's phone
         repeating a day of alerts. Refuse to dedupe rather than duplicate. */
      this.log.error(`[alerts] ledger unreadable: ${e.message} — de-duplication is OFF until it is fixed. `
        + 'Sends will still work; repeats are possible.');
      this._dedupeBroken = true;
      return [];
    }
  }

  _save() {
    if (!this.ledgerFile) return;
    try { writeJsonSync(this.ledgerFile, this._rows.slice(-this.opts.keepRows), { backup: true }); }
    catch (e) { this.log.error(`[alerts] ledger save failed: ${e.message}`); }
  }

  /* ── the transport ───────────────────────────────────────────────────────── */

  /** @returns {Promise<{ok:boolean, detail?:string}>} — never throws, never logs the token. */
  _httpPost(text) {
    return new Promise((resolve) => {
      const body = JSON.stringify({ chat_id: this.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
      const req = https.request({
        hostname: 'api.telegram.org',
        /* The token is in the PATH, which is why nothing here ever logs a URL. */
        path: `/bot${this.botToken}/sendMessage`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, (res) => {
        let raw = '';
        res.on('data', (d) => { raw += d; });
        res.on('end', () => {
          if (res.statusCode === 200) return resolve({ ok: true });
          /* Telegram's error body can echo the request. Report the STATUS and the
             description only — never the raw body, which may carry the token. */
          let desc = `HTTP ${res.statusCode}`;
          try { const j = JSON.parse(raw); if (j && j.description) desc += `: ${j.description}`; } catch (_) { /* not JSON */ }
          resolve({ ok: false, detail: desc });
        });
      });
      req.on('error', (e) => resolve({ ok: false, detail: e.message }));
      req.setTimeout(this.opts.timeoutMs, () => { req.destroy(); resolve({ ok: false, detail: `timeout after ${this.opts.timeoutMs}ms` }); });
      req.write(body);
      req.end();
    });
  }

  /* ── the one method callers use ──────────────────────────────────────────── */

  /**
   * Send one alert.
   *
   * @param {object} a
   * @param {string} a.id     stable identity — the SAME event must produce the SAME id
   *                          across runs, or hourly monitoring will repeat itself.
   *                          Must not contain anything mutable (a score, a price).
   * @param {string} a.title
   * @param {string} a.body
   * @param {string} [a.kind] free label for the ledger: 'catalyst', 'ops', 'trade'
   * @returns {Promise<{delivered:boolean, reason?:string, detail?:string, id:string, at:string}>}
   */
  async send({ id, title, body, kind = 'general' } = {}) {
    const at = new Date(this.now()).toISOString();
    const key = String(id || '').trim();
    if (!key) {
      /* An alert with no id cannot be de-duplicated, and an hourly monitor without
         de-duplication is a machine for repeating itself. Refused, not guessed. */
      return { delivered: false, reason: 'NO_ID', id: '', at,
               detail: 'send() requires a stable id — the same event must produce the same id across runs' };
    }
    this.stats.attempted++;

    /* THE INBOX FIRST, before any transport gate can refuse the alert.
       Telegram being off is a fact about Telegram, not about whether the bot
       has something to say. Writing here first is what makes the panel the
       delivery channel and Telegram an optional second copy. */
    const stored = this._toInbox({ id: key, at, title: title || '', body: body || '', kind });

    if (!this.enabled) {
      this.stats.unconfigured++;
      /* `delivered` means REACHED THE USER SOMEWHERE, and `channel` says where.
         The per-channel truth is spelled out separately so no single field has
         to carry two meanings: a caller that specifically wants "did Telegram
         send" reads telegram.sent, and cannot get it wrong by reading
         `delivered` and assuming. */
      return { delivered: stored.stored, channel: 'inbox', inbox: stored, id: key, at,
               telegram: { sent: false, reason: 'DISABLED',
                           detail: 'TELEGRAM_ENABLED is not true' },
               reason: stored.stored ? 'INBOX_ONLY' : 'INBOX_FAILED',
               detail: stored.stored
                 ? 'shown in the bot. Telegram is off (TELEGRAM_ENABLED is not true), so no second '
                   + 'copy was sent — that is a setting, not a failure.'
                 : `the bot inbox could not be written (${stored.error}), so this alert is NOWHERE. `
                   + 'Telegram is also off.' };
    }
    if (!this.configured) {
      this.stats.unconfigured++;
      return { delivered: false, reason: 'NOT_CONFIGURED', id: key, at,
               detail: 'the bot token or chat id is missing' };
    }

    const now = this.now();
    if (!this._dedupeBroken && this._rows.some((r) => r.id === key && r.delivered
        && (now - Date.parse(r.at)) < this.opts.dedupeWindowMs)) {
      this.stats.duplicate++;
      return { delivered: false, reason: 'DUPLICATE', id: key, at,
               detail: `already delivered within ${Math.round(this.opts.dedupeWindowMs / 3600000)}h` };
    }

    const lastHour = this._rows.filter((r) => r.delivered && (now - Date.parse(r.at)) < 3600000).length;
    if (lastHour >= this.opts.maxPerHour) {
      this.stats.rateLimited++;
      /* Say it ONCE. A cap that announces itself on every suppressed message is a
         second flood wearing a different hat. */
      if (this._cappedAt === null || (now - this._cappedAt) > 3600000) {
        this._cappedAt = now;
        this.log.warn(`[alerts] rate cap reached — ${lastHour} delivered in the last hour, cap ${this.opts.maxPerHour}. `
          + 'Further alerts are suppressed and COUNTED until the hour rolls.');
      }
      this._rows.push({ id: key, kind, at, delivered: false, reason: 'RATE_LIMITED' });
      this._save();
      return { delivered: false, reason: 'RATE_LIMITED', id: key, at,
               detail: `${lastHour} already delivered this hour (cap ${this.opts.maxPerHour})` };
    }

    const text = `🔔 <b>${esc(title)}</b>\n\n${esc(body)}\n\n<i>${istStamp(now)} IST</i>`;
    const res = await this._post(text);

    const row = { id: key, kind, at, delivered: !!res.ok };
    if (!res.ok) row.reason = 'TRANSPORT_ERROR', row.detail = res.detail || null;
    this._rows.push(row);
    this._save();

    if (res.ok) { this.stats.delivered++; return { delivered: true, id: key, at }; }
    this.stats.failed++;
    this.log.error(`[alerts] delivery FAILED for ${key}: ${res.detail || 'no detail'}`);
    return { delivered: false, reason: 'TRANSPORT_ERROR', detail: res.detail || null, id: key, at };
  }

  /* ── compatibility with the ten call sites that predate this file ─────────
   *
   * `server.js` has ~10 sites written against `telegram.sendAlert(title, body)`
   * — a two-argument shape with no id. They are the dead paths: token expiry,
   * the data-source watchdog, trade events. Editing all ten to invent an id each
   * would be ten chances to invent a BAD id, and an id built from a body that
   * contains a price or a timestamp defeats de-duplication silently.
   *
   * So the id is derived from the TITLE and the hour. "Data source DEGRADED"
   * therefore arrives at most once an hour however often the watchdog fires,
   * which is the right cadence for an ops alert and is what those call sites
   * would have wanted if the transport had ever worked.
   *
   * New code should call send() with its own stable id. This is for the ten. */
  sendAlert(title, body) {
    const hour = Math.floor(this.now() / 3600000);
    return this.send({ id: `legacy:${slug(title)}:${hour}`, title, body, kind: 'ops' });
  }

  /** What a status page should show. Never includes the token or the chat id. */
  /* Write to the inbox. Returns whether it landed, never a bare boolean-shaped
     success: a caller that cannot tell "stored" from "the disk refused" will
     eventually report the second as the first. */
  _toInbox(row) {
    try {
      const rows = readJsonSync(this.inboxFile, { fallback: [] });
      const list = Array.isArray(rows) ? rows : [];
      /* Same id inside the dedupe window is the same event, so it is UPDATED in
         place rather than appended — an inbox that repeats itself hourly is one
         nobody reads, which is the failure Telegram's dedupe already guards. */
      const i = list.findIndex((r) => r.id === row.id
        && (Date.parse(row.at) - Date.parse(r.at)) < this.opts.dedupeWindowMs);
      if (i >= 0) { list[i] = { ...list[i], ...row, seenCount: (list[i].seenCount || 1) + 1 }; }
      else list.push({ ...row, seenCount: 1, read: false });
      writeJsonSync(this.inboxFile, list.slice(-this.opts.keepRows), { backup: true });
      this.stats.inboxed++;
      this._inboxError = null;
      return { stored: true, updated: i >= 0 };
    } catch (e) {
      /* Counted, not swallowed. An inbox that silently drops is worse than no
         inbox: the panel would show nothing and mean nothing. */
      this.stats.inboxFailed++;
      this._inboxError = e.message;
      return { stored: false, error: e.message };
    }
  }

  /** What is in the inbox right now, newest first. */
  inbox({ limit = 50, unreadOnly = false } = {}) {
    let rows;
    try { rows = readJsonSync(this.inboxFile, { fallback: [] }); }
    catch (e) {
      /* Unreadable is not empty. Returning [] here would render an empty panel
         that reads as "no alerts". */
      return { ok: false, rows: [], error: e.message,
               note: 'the inbox could not be read. That is NOT an empty inbox.' };
    }
    const list = (Array.isArray(rows) ? rows : []).filter((r) => !unreadOnly || !r.read);
    return { ok: true, total: list.length,
             rows: list.slice(-limit).reverse(),
             unread: list.filter((r) => !r.read).length,
             error: this._inboxError || null };
  }

  /** Mark ids read. Silent on ids that are not there — nothing to correct. */
  markRead(ids) {
    const want = new Set([].concat(ids || []));
    try {
      const rows = readJsonSync(this.inboxFile, { fallback: [] });
      const list = Array.isArray(rows) ? rows : [];
      let n = 0;
      for (const r of list) if (want.has(r.id) && !r.read) { r.read = true; n++; }
      if (n) writeJsonSync(this.inboxFile, list, { backup: true });
      return { ok: true, marked: n };
    } catch (e) { return { ok: false, marked: 0, error: e.message }; }
  }

  status() {
    const now = this.now();
    const lastHour = this._rows.filter((r) => r.delivered && (now - Date.parse(r.at)) < 3600000).length;
    const last = [...this._rows].reverse().find((r) => r.delivered) || null;
    const box = this.inbox({ limit: 1 });
    return {
      /* THE PRIMARY CHANNEL FIRST, because it is the one that always works.
         Leading with Telegram's state made an off switch on an optional second
         copy read as the monitor having nothing to say. */
      inbox: {
        works: box.ok,
        total: box.ok ? box.total : null,
        unread: box.ok ? box.unread : null,
        error: box.ok ? null : box.error,
        note: box.ok
          ? 'every alert is written here first, with no token and nothing to enable. This is where '
            + 'the bot shows you things.'
          : 'the inbox could not be READ. That is not an empty inbox, and alerts may be going nowhere.',
      },
      /* Telegram is a second copy. Optional, and named as such. */
      telegram: {
        enabled: this.enabled,
        configured: this.configured,
        willDeliver: this.enabled && this.configured,
        reason: !this.enabled ? 'TELEGRAM_ENABLED is not true — a setting, not a failure'
              : !this.configured ? 'the bot token or chat id is missing'
              : null,
        optional: 'alerts still reach the bot inbox whether or not this is on',
      },
      enabled: this.enabled,
      configured: this.configured,
      willDeliver: this.enabled && this.configured,
      reason: !this.enabled ? 'TELEGRAM_ENABLED is not true'
            : !this.configured ? 'the bot token or chat id is missing'
            : null,
      dedupe: this._dedupeBroken ? 'OFF — the ledger is unreadable, repeats are possible' : 'on',
      deliveredLastHour: lastHour,
      cap: this.opts.maxPerHour,
      lastDeliveredAt: last ? last.at : null,
      stats: { ...this.stats },
      ledger: this.ledgerFile ? 'persisted' : 'memory-only (no ledgerFile configured)',
    };
  }

  /** Recent attempts, newest first — delivered and not. */
  recent(limit = 50) { return this._rows.slice(-limit).reverse(); }
}

/* Telegram's HTML mode accepts a small tag set; everything else must be escaped
   or a company name containing an ampersand silently drops the message. */
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* A short, stable key from a title. Not a hash: a reader looking at the ledger
   should be able to tell which alert a row is without decoding anything. */
const slug = (s) => String(s == null ? '' : s).toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'untitled';

const istStamp = (ms) => new Date(ms + 5.5 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);

module.exports = { Alerts, DEFAULTS, LEDGER, esc, slug };
