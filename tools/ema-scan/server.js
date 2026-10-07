#!/usr/bin/env node
'use strict';
/**
 * tools/ema-scan/server.js — the EMA 9/21 scanner ON ITS OWN, as the owner asked
 * ("only scanner … baki hu joish", 2026-09-26).
 *
 *   EMA-SCANNER.bat           (or)   node tools/ema-scan/server.js
 *   then open http://localhost:3100
 *
 * WHAT IT IS
 *   The same engine as ema-scanner/ (candles → EMA 9/21 cross on CLOSED 3/5/15-min
 *   bars → score → gates → matching stock option), run in its own small process on
 *   port 3100. It needs NO change to server.js and does not touch the bot's paper books.
 *   Scanner only: it shows crosses and the option leg; it never opens a position and
 *   has no order code at all.
 *
 * TOKEN
 *   It reads the bot's existing Dhan token through dhan-auth (data/dhan-token.json or
 *   DHAN_ACCESS_TOKEN in .env) — exactly what the bot uses. It never asks for, prints
 *   or stores a token itself.
 *
 * RATE
 *   Quotes go through dhan-rate's 'quote' lane (one call per 1.2 s), candles through
 *   dhan-history's chart lane. If the bot is running at the same time, both processes
 *   share the account's limits — the scanner polls every 10 s with 2-3 calls, so it
 *   stays small, but a 429 is counted and shown on the page.
 *
 * GATES THAT NEED NSE FILES
 *   The F&O ban list is read from NSE (nse-sources). The results calendar needs the
 *   bot's hourly NSE scan and is not available here, so in this standalone mode an
 *   unknown ban list / event day is shown as "?" (warn) instead of blocking — the
 *   owner decides. A KNOWN ban still blocks.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
process.chdir(ROOT);
try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch (_) { /* optional */ }

const express = require('express');
const CFG = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const mount = require(path.join(ROOT, 'ema-scanner', 'index.js'));
const auth = require(path.join(ROOT, 'dhan-auth.js'));
const rate = require(path.join(ROOT, 'dhan-rate.js'));
const { dataPath } = require(path.join(ROOT, 'data-paths.js'));

const PORT = Number(process.env.EMA_SCAN_PORT || 3100);
const BASE = String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const QUOTE_GAP_MS = Number(process.env.EMA_SCAN_QUOTE_GAP_MS || 1200);

/* standalone: unknown ban/event → warn ("?"), known ban still blocks */
const raw = JSON.parse(fs.readFileSync(CFG.DEFAULT_FILE, 'utf8'));
raw.gates.banListUnknown = 'warn';
raw.gates.eventDayUnknown = 'warn';
const cfg = CFG.validate(raw);

const qstats = { calls: 0, okCalls: 0, failed: 0, refused429: 0, lastError: null };
async function quoteBatch(segment, ids) {
  const list = (ids || []).map(Number).filter(Number.isFinite);
  if (!list.length) return {};
  const t = await auth.ensureValid();
  if (!t || !t.token) throw Object.assign(new Error(`Dhan token unavailable: ${(t && t.reason) || 'unknown'}`), { code: 'NO_TOKEN' });
  const out = {};
  for (let i = 0; i < list.length; i += 1000) {
    const body = { [segment]: list.slice(i, i + 1000) };
    const j = await rate.run('quote', QUOTE_GAP_MS, async () => {
      qstats.calls++;
      const r = await fetch(`${BASE}/v2/marketfeed/quote`, { method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': t.token, 'client-id': CLIENT() },
        body: JSON.stringify(body) });
      if (r.status === 429) { qstats.refused429++; rate.noteRefusal('quote'); throw new Error('Dhan 429 (rate) on quote'); }
      if (!r.ok) { qstats.failed++; throw new Error(`Dhan quote HTTP ${r.status}`); }
      qstats.okCalls++;
      return r.json();
    }).catch((e) => { qstats.lastError = e.message; throw e; });
    Object.assign(out, (j && j.data && j.data[segment]) || {});
  }
  return out;
}

const H = new (require(path.join(ROOT, 'dhan-history.js')))({});
let banCache = { at: 0, v: null };
async function banList() {
  if (Date.now() - banCache.at < 15 * 60e3 && banCache.v) return banCache.v;
  try { banCache = { at: Date.now(), v: await require(path.join(ROOT, 'nse-sources.js')).banList() }; }
  catch (e) { banCache = { at: Date.now(), v: { ok: false, error: e.message } }; }
  return banCache.v;
}

const app = express();
const api = mount(app, {
  cfg, hist: H, quoteBatch, scannerOnly: true,
  dir: dataPath('ema-scanner/standalone', 'EMA_SCANNER_DIR'),
  universe: () => H.symbols(),
  nseLot: () => null,                       // Dhan's contract master lot is used (lotFor)
  registryLot: (s) => { try { return require(path.join(ROOT, 'instrument-registry.js')).lotSize(s); } catch (_) { return null; } },
  banList, eventToday: () => null, newsFor: () => null, optionIv: () => null,
});
app.get('/api/ema-scan/quote-stats', (_req, res) => res.json({ ok: true, ...qstats, lanes: rate.stats ? rate.stats() : null }));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'page.html')));

app.listen(PORT, '127.0.0.1', () => {
  console.log(`EMA 9/21 scanner (scanner only) → http://localhost:${PORT}`);
  console.log(`symbols from Dhan map: ${H.symbols().length} + indices ${cfg.live.indices.join(', ')}`);
  console.log('Warm-up runs in the background (about 15 minutes for all stocks). Paper only — no orders.');
});
process.on('SIGINT', () => { api.stop(); process.exit(0); });
