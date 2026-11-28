'use strict';
/* process-memory.js — read-only memory telemetry for the bot process (Claude full-bot audit 2026-11-29).
 *
 * WHY: server.js grew 1,059 -> 1,914 MB private in 100 min on a closed-market Sunday (process
 * watcher, 28/29-11), 4.3 GB by 27-11 16:15 before the 16:33 death, and the 26-11 run died of a heap
 * OOM. Nothing recorded WHICH part grows (JS heap vs Buffers vs native). This module answers that:
 *   GET /api/process/memory   -> process.memoryUsage() + V8 heap spaces + the last samples
 *   data/logs/server-heap-YYYYMM.log  one line every 15 min (rss / heapUsed / external / arrayBuffers)
 * No broker call, no write outside data/logs, nothing that changes bot behaviour.
 */
const fs = require('fs');
const path = require('path');
const v8 = require('v8');

const MB = (n) => Math.round(n / 1048576);
const EVERY_MS = 15 * 60 * 1000;
const KEEP = 96;                       // 24 h of 15-min samples in memory
const samples = [];

function snap() {
  const m = process.memoryUsage();
  return { at: new Date().toISOString(), uptimeMin: Math.round(process.uptime() / 60),
    rssMB: MB(m.rss), heapTotalMB: MB(m.heapTotal), heapUsedMB: MB(m.heapUsed),
    externalMB: MB(m.external), arrayBuffersMB: MB(m.arrayBuffers || 0) };
}

function logLine(s, dir) {
  try {
    const d = dir || path.join(__dirname, 'data', 'logs');
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, 'server-heap-' + s.at.slice(0, 7).replace('-', '') + '.log');
    fs.appendFileSync(f, `${s.at} pid=${process.pid} up=${s.uptimeMin}m rss=${s.rssMB} heapUsed=${s.heapUsedMB} heapTotal=${s.heapTotalMB} external=${s.externalMB} arrayBuffers=${s.arrayBuffersMB}\n`);
    return true;
  } catch (_) { return false; }   // telemetry only: a failed log line must never touch the bot
}

function record(opts = {}) {
  const s = snap();
  samples.push(s); if (samples.length > KEEP) samples.shift();
  if (!opts.noLog) logLine(s, opts.dir);
  return s;
}

function growth() {
  if (samples.length < 2) return null;
  const a = samples[0], b = samples[samples.length - 1];
  const h = (Date.parse(b.at) - Date.parse(a.at)) / 3600000;
  if (!(h > 0)) return null;
  const per = (k) => Math.round((b[k] - a[k]) / h);
  return { hours: Math.round(h * 10) / 10, rssMBPerHour: per('rssMB'), heapUsedMBPerHour: per('heapUsedMB'), externalMBPerHour: per('externalMB') };
}

function mount(app, opts = {}) {
  record(opts);
  const t = setInterval(() => record(opts), opts.everyMs || EVERY_MS);
  if (t.unref) t.unref();
  app.get('/api/process/memory', (_req, res) => {
    let spaces = [];
    try { spaces = v8.getHeapSpaceStatistics().map((x) => ({ space: x.space_name, usedMB: MB(x.space_used_size), sizeMB: MB(x.space_size) })); } catch (_) { spaces = []; }
    let limitMB = null;
    try { limitMB = MB(v8.getHeapStatistics().heap_size_limit); } catch (_) { limitMB = null; }
    res.json({ ok: true, pid: process.pid, now: snap(), heapLimitMB: limitMB, spaces, growth: growth(), samples });
  });
  return { stop: () => clearInterval(t) };
}

module.exports = { mount, snap, record, growth, _samples: samples };
