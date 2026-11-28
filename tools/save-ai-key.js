'use strict';
/**
 * save-ai-key — one-time helper: store a WORKING provider key in the encrypted
 * ai-keys panel store, then run the daily research task once (owner option "A",
 * 2026-11-03: "tame karo" — the missing valid key).
 *
 * USAGE (PC, project root):
 *   node tools\save-ai-key.js anthropic
 *   node tools\save-ai-key.js openai
 *   node tools\save-ai-key.js gemini
 *   → a prompt appears; PASTE THE KEY ONCE (input is NOT echoed, and the key is
 *     never in argv, shell history, logs, or any report).
 *
 * ORDER OF OPERATIONS (fail-closed, owner rule "key save thay pa connected
 * jahaar kariso nahi" — a key is stored ONLY after it is verified):
 *   1. read the key from stdin (hidden), never argv
 *   2. 0-token check: GET the provider's model list (bills nothing; 200 = valid)
 *   3. valid  → save to data/ai-keys (AES-256-GCM, git-ignored) + make it the default
 *   4. valid  → run tools/daily-ai-research.js once → expect "DONE"
 *   5. invalid → NOTHING is stored; the exact HTTP reason is shown (key redacted)
 *
 * 0 Dhan calls, no orders, no config change, no bot restart (the agent resolves
 * the panel key live per call).
 */
const fs = require('fs');
const https = require('https');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROVIDERS = {
  anthropic: { host: 'api.anthropic.com', prefix: 'sk-ant-', check: (k) => ({ path: '/v1/models', headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' } }) },
  openai:    { host: 'api.openai.com',    prefix: 'sk-',     check: (k) => ({ path: '/v1/models?limit=1', headers: { Authorization: 'Bearer ' + k } }) },
  gemini:    { host: 'generativelanguage.googleapis.com', prefix: 'AIza', check: (k) => ({ path: '/v1beta/models?key=' + encodeURIComponent(k), headers: {} }) },
};

/** one hidden line from the interactive console (no echo, backspace works).
    A piped/non-TTY stdin falls back to a plain readline so scripted tests run. */
function readHiddenLine() {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (c) => { buf += c; if (/\r?\n/.test(buf + '\n')) { resolve(buf.trim()); } });
      return;
    }
    let line = '';
    process.stdout.write('paste the key (not echoed, Enter to submit; this never enters argv or history): ');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          process.stdin.setRawMode(false); process.stdin.pause();
          process.stdout.write('\n');
          return resolve(line);
        }
        if (c === '\u0003') { process.stdin.setRawMode(false); process.stdout.write('\ncancelled - nothing saved\n'); process.exit(1); }
        if (c === '\u007F' || c === '\b') { if (line) { line = line.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        if (c < ' ') continue;                 // control keys (e.g. a raw Ctrl+V byte) are not part of a key
        line += c; process.stdout.write('*');  // owner 28-11: show that the paste arrived — one * per character, never the key
      }
    });
    process.stdin.once('end', () => resolve(line));
  });
}

/** 0-token verification. Resolves { ok, httpStatus, reason }. */
function verify(provider, key) {
  const P = PROVIDERS[provider];
  const spec = P.check(key);
  return new Promise((resolve) => {
    const req = https.request({ host: P.host, path: spec.path, method: 'GET', headers: spec.headers, timeout: 20e3 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let reason = 'HTTP ' + res.statusCode;
        if (res.statusCode === 200) {
          let n = 0; try { n = (JSON.parse(d).data || []).length; } catch (_) {}
          reason = 'HTTP 200 — key accepted by ' + P.host + ' (model list: ' + (n || 'ok') + ')';
        } else {
          reason = reason + ' — ' + d.replace(key, '<key>').slice(0, 140);
        }
        resolve({ ok: res.statusCode === 200, httpStatus: res.statusCode, reason });
      });
    });
    req.on('error', (e) => resolve({ ok: false, httpStatus: null, reason: 'network: ' + String((e && e.code) || e.message || e).slice(0, 80) }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, httpStatus: null, reason: 'timeout 20s' }); });
    req.end();
  });
}

async function main() {
  const provider = String(process.argv[2] || '').toLowerCase();
  const alias = provider === 'claude' || provider === 'claudeai' ? 'anthropic' : provider;
  if (!PROVIDERS[alias]) {
    console.log('usage: node tools\\save-ai-key.js ' + Object.keys(PROVIDERS).join('|'));
    process.exit(2);
  }
  const key = (await readHiddenLine()).trim();
  if (!key) { console.log('no key pasted — nothing done.'); process.exit(2); }
  const shape = key.startsWith(PROVIDERS[alias].prefix) ? 'matches' : 'UNUSUAL prefix (saved only if the 0-token check still passes)';
  console.log('key: ' + alias + ' · ' + key.length + ' chars · prefix ' + shape + ' — value never logged');

  console.log('0-token check against ' + PROVIDERS[alias].host + ' …');
  const v = await verify(alias, key);
  if (!v.ok) {
    console.log('NOT SAVED — ' + v.reason);
    console.log('an invalid key is never stored (owner rule); try a key from the provider console, then re-run.');
    process.exit(1);
  }

  /* verified → store in the encrypted panel (AES-256-GCM, separate KEK, git-ignored dir) */
  const A = require(path.join(ROOT, 'ai-keys.js'))();
  const s = A.save({ provider: alias, key, makeDefault: true });
  if (!s.ok) { console.log('store rejected the save: ' + s.error); process.exit(1); }
  console.log('saved: provider=' + alias + ' (masked ' + s.masked + ', default) — raw key encrypted at rest in data/ai-keys/ (git-ignored)');

  /* run the daily research task once — the moment of truth */
  console.log('running the daily research task now …');
  const R = require(path.join(ROOT, 'tools', 'daily-ai-research.js'));
  const r = await R.run({ force: true });
  if (r.status === 'DONE') {
    console.log('DONE ✓  task ' + r.taskId + ' — the full chain works. The scheduled run (weekdays 16:15 IST) now produces reports too.');
    console.log('report: the agent ledger data/ai-agent/tasks.json · log: data/daily-research-log.jsonl');
  } else {
    console.log('task status: ' + r.status + ' (key saved — the provider call itself reported ' + r.status + '); re-run later or check the log.');
  }
}

main().catch((e) => { console.log('helper error: ' + e.message); process.exit(1); });
