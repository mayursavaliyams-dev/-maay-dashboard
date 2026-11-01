#!/usr/bin/env node
/* mcp-server.js — let Claude ask this bot questions, read-only.
 *
 * Speaks MCP over stdio: JSON-RPC 2.0, three methods (initialize, tools/list,
 * tools/call). No SDK. A system that touches money does not grow a
 * supply-chain surface so that a chat client can read it more comfortably —
 * the protocol is about a hundred lines and it is all here.
 *
 * THREE RULES THIS FILE ENFORCES, NOT MERELY INTENDS
 *
 *   1. GET ONLY. Every tool resolves to a path on ALLOWED, and the fetch helper
 *      refuses anything not on it. There is no code path that issues a POST,
 *      PATCH or DELETE. A language model is not the thing that should decide to
 *      change a watchlist, let alone place an order.
 *
 *   2. SUMMARISED, NEVER DUMPED. A raw option chain is ~105 strikes x 2 legs x
 *      21 fields. A tool that returns it has not helped anyone — it has moved a
 *      200 KB blob into a context window. Every tool here returns the shape a
 *      question actually needs.
 *
 *   3. IT SAYS WHEN IT DOES NOT KNOW. If the bot is not running, the answer is
 *      "the bot is not running", not an empty object. Empty reads as "nothing is
 *      happening", which is a different and much more dangerous claim.
 *
 * RUN
 *   claude mcp add antigravity -- node C:/path/to/mcp-server.js
 * or put it in .mcp.json. The bot must be up on :3000 (or set BOT_BASE).
 */

'use strict';

/* The desktop app launches this file from the project root, so .env resolves
 * there. Load it BEFORE the mailbox module so GOOGLE_MAILBOX_DOC_URL is seen
 * (dotenv never overrides variables already set in the environment). */
try { require('dotenv').config(); } catch (_) { /* dotenv optional for the bot tools */ }

const BASE = process.env.BOT_BASE || 'http://127.0.0.1:3000';
const TIMEOUT_MS = Number(process.env.MCP_TIMEOUT_MS || 20000);

/* Mailbox (ChatGPT ↔ Claude Google Doc) tools live in google-mailbox.js — a
 * separate write-capable surface. Read-only discipline above applies to the
 * bot's own endpoints; the mailbox module is append-only on ONE fixed doc,
 * deduped, and only active when the owner has stored a Google credential. */
const M = (() => { try { return require('./google-mailbox.js')({}); } catch (_) { return null; } })();

/* The whole read surface, enumerated. Adding a tool means adding a path here,
 * which is a visible diff — the same reason route-guard keeps an allowlist
 * instead of trusting each call site. */
const ALLOWED = new Set([
  '/api/readiness', '/api/heartbeat', '/api/reconciliation', '/api/execution/status',
  '/api/signal-health', '/api/options/chain', '/api/watchlists', '/api/watchlists/quotes',
  '/api/propicks/rows', '/api/positions', '/api/agents/trades',
]);

async function read(path, query) {
  if (!ALLOWED.has(path)) throw new Error(`refused: ${path} is not on the read allowlist`);
  const qs = query ? '?' + new URLSearchParams(query).toString() : '';
  let res;
  try {
    res = await fetch(BASE + path + qs, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    /* Not running is a fact worth reporting, not an empty result to be papered
     * over. The caller is told which and why. */
    throw new Error(`the bot is not answering on ${BASE} (${e.name === 'TimeoutError' ? 'timed out' : e.message}). ` +
      'Start it with `node server.js` from the project root.');
  }
  if (res.status === 404) throw new Error(`${path} returned 404 — the running process is older than the code on disk; restart it`);
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch (_) { throw new Error(`${path} returned ${res.status} and not JSON: ${text.slice(0, 160)}`); }
  if (res.status >= 500) throw new Error(`${path} returned ${res.status}: ${j.reason || j.error || 'server error'}`);
  return j;
}

const num = (v, d = 2) => (Number.isFinite(Number(v)) ? +Number(v).toFixed(d) : null);

/* ── tools ───────────────────────────────────────────────────────────────────
 * Each returns a small object. The descriptions matter as much as the code: they
 * are what decides whether the right tool gets called. */
const TOOLS = {
  bot_readiness: {
    description: 'What is currently blocking real trading and published recommendations. '
      + 'Returns each gate with its status and the measured evidence behind it. '
      + 'Use for "can we go live", "what is blocked", "why is it paper".',
    schema: { type: 'object', properties: {} },
    async run() {
      const j = await read('/api/readiness');
      return {
        overall: j.overall, realTrade: j.realTradeStatus, recommendation: j.recommendationStatus,
        blockers: (j.checks || []).filter((c) => c.blocking).map((c) => ({
          id: c.id, status: c.status, evidence: String(c.evidence || '').slice(0, 240),
        })),
        ready: (j.checks || []).filter((c) => !c.blocking).map((c) => c.id),
        calibration: (j.checks || []).find((c) => c.id === 'calibration')?.measured || null,
      };
    },
  },

  bot_chain: {
    description: 'Option chain summary for NIFTY, BANKNIFTY or SENSEX: spot, ATM, expiry, PCR, '
      + 'max pain, and the strikes around the money. Greeks carry a source marker — '
      + '"feed" means observed, "model" means Black-Scholes computed here.',
    schema: {
      type: 'object',
      properties: {
        instrument: { type: 'string', enum: ['NIFTY', 'BANKNIFTY', 'SENSEX'], description: 'default NIFTY' },
        strikes: { type: 'number', description: 'how many strikes each side of ATM, default 5, max 15' },
      },
    },
    async run(a = {}) {
      const inst = String(a.instrument || 'NIFTY').toUpperCase();
      const width = Math.min(15, Math.max(1, Number(a.strikes) || 5));
      const j = await read('/api/options/chain', { instrument: inst });
      const atm = Number(j.atmStrike);
      const rows = (j.strikes || [])
        .filter((s) => Math.abs(Number(s.strike) - atm) <= width * (Math.abs((j.strikes[1]?.strike || atm) - (j.strikes[0]?.strike || atm)) || 50))
        .map((s) => ({
          strike: Number(s.strike),
          ce: s.ce ? { ltp: num(s.ce.ltp), oi: s.ce.oi, iv: num(s.ce.iv), ivSource: s.ce.ivSource, delta: num(s.ce.delta, 3), deltaSrc: s.ce.deltaSrc } : null,
          pe: s.pe ? { ltp: num(s.pe.ltp), oi: s.pe.oi, iv: num(s.pe.iv), ivSource: s.pe.ivSource, delta: num(s.pe.delta, 3), deltaSrc: s.pe.deltaSrc } : null,
        }));
      return {
        instrument: inst, spot: num(j.spotPrice), atm, expiry: j.expiry ?? null,
        source: j.source, at: j.timestamp,
        pcrOI: num(j.pcr?.pcrOI, 3), maxPain: j.maxPain?.maxPain ?? null,
        strikes: rows,
        note: j.expiry ? undefined : 'no expiry published — the running build predates the contract-identity fix',
      };
    },
  },

  bot_positions: {
    description: 'Open paper positions the bot is carrying, and whether the broker book agrees. '
      + 'Reconciliation status is included because a position list that has not been checked '
      + 'against the broker is a claim, not a fact.',
    schema: { type: 'object', properties: {} },
    async run() {
      const [pos, rec] = await Promise.all([
        read('/api/positions').catch((e) => ({ error: e.message })),
        read('/api/reconciliation').catch((e) => ({ error: e.message })),
      ]);
      return {
        positions: pos.error ? { unavailable: pos.error } : pos,
        reconciliation: rec.error ? { unavailable: rec.error }
          : { status: rec.status || rec.verdict || null, reason: String(rec.reason || '').slice(0, 240) },
      };
    },
  },

  bot_watchlists: {
    description: 'The named stock watchlists with live prices and ProPicks coverage. '
      + 'A price marked "last close" is not ticking.',
    schema: { type: 'object', properties: { name: { type: 'string', description: 'one list; omit for all' } } },
    async run(a = {}) {
      const j = await read('/api/watchlists');
      let lists = j.lists || [];
      if (a.name) lists = lists.filter((l) => l.name.toLowerCase() === String(a.name).toLowerCase());
      const syms = [...new Set(lists.flatMap((l) => l.symbols))];
      let quotes = {};
      if (syms.length) {
        quotes = (await read('/api/watchlists/quotes', { symbols: syms.join(',') }).catch(() => ({}))).quotes || {};
      }
      const state = [...new Set(Object.values(quotes).filter((q) => q.ok).map((q) => q.marketState))];
      return {
        marketState: state.length === 1 && state[0] === 'REGULAR' ? 'live' : 'last close',
        lists: lists.map((l) => ({
          name: l.name, count: l.symbols.length,
          symbols: l.symbols.map((s) => {
            const q = quotes[s];
            return q?.ok
              ? { symbol: s, price: q.price, changePct: num(q.changePct), exchange: q.exchange }
              : { symbol: s, price: null, why: q?.reason || 'no quote' };
          }),
        })),
      };
    },
  },

  bot_health: {
    description: 'Whether the feed, capture and reconciliation are alive and fresh. '
      + 'Distinguishes NEVER from STALE from UNKNOWN — they are different failures.',
    schema: { type: 'object', properties: {} },
    async run() {
      const [hb, ex] = await Promise.all([
        read('/api/heartbeat').catch((e) => ({ error: e.message })),
        read('/api/execution/status').catch((e) => ({ error: e.message })),
      ]);
      return {
        heartbeat: hb.error ? { unavailable: hb.error } : hb,
        execution: ex.error ? { unavailable: ex.error }
          : { mode: ex.mode ?? ex.tradeMode ?? null, orderCapability: ex.orderCapability ?? null },
      };
    },
  },

  bot_research: {
    description: 'What this project has actually MEASURED about its own strategies, with sample '
      + 'sizes and significance. Use before answering any question about whether something works. '
      + 'These are measurements from real NSE data, not opinions.',
    schema: { type: 'object', properties: {} },
    async run() {
      /* Held here rather than fetched, because these are conclusions from docs
       * 095/104/105/106 and they must not drift from what those pages say. */
      return {
        source: 'docs/095, 104, 105, 106 — real NSE bhavcopy, 2014-09 to 2026-09',
        expiryDayNifty: {
          expiries: 448, trades: 4480,
          buying: { winPct: 30.0, profitFactor: 0.79, tPerExpiry: -3.27, verdict: 'loses, and this is the strongest result in the set' },
          sellingWeekly: { expiries: 303, tPerExpiry: 2.50, meanPerExpiry: 60.7, worstExpiry: -2689, top10SharePct: 52 },
          sellingMonthly: { expiries: 145, tPerExpiry: -0.02, verdict: 'no edge at all — not a weak one, zero' },
        },
        stopLoss: {
          finding: 'a stop at 100% of premium beats no stop on mean, significance and worst day',
          noStop: { t: 2.50, mean: 60.7, worst: -2689 },
          stop100: { t: 3.68, mean: 67.7, worst: -1680, tradesStoppedPct: 29.2 },
          caveat: 'assumes the stop fills at its trigger. At 5% slippage the advantage is marginal; at 10% it is gone. Real fill slippage is UNMEASURED and is the binding question.',
        },
        buyTheLow: {
          rule: 'buy the session low, hold to close',
          significance: 't = 1.99 over 96 signals with ~30 variants tried — the best of a pile of noise',
          baseRateContractDays: 495223,
          expiryDayDiedAtLowPct: 56.6,
          farDatedDiedAtLowPct: 19.0,
          caveat: 'the base rate is a CEILING — nobody can buy the day low in real time',
        },
        displayedProbabilities: {
          brier: 0.2969, coinFlip: 0.25, n: 120,
          verdict: 'the AI-agents probabilities scored WORSE than a coin flip; the calibration gate is UNEVALUABLE until 200 outcomes',
        },
      };
    },
  },

  /* ── ChatGPT ↔ Claude Google Doc mailbox (google-mailbox.js core, in-process) ──
   * Read is safe and always available. Writes are append-only on the one fixed
   * doc, guarded by the three-layer dedupe, and are a no-op (NOT_CONFIGURED)
   * until the owner stores a Google credential. Nothing here touches the bot,
   * its endpoints, Dhan, or trading config. */
  mailbox_read: {
    description: 'Read the shared ChatGPT↔Claude Google Doc mailbox (AGP markers, most recent first). '
      + 'Returns the doc id tail, marker count, and parsed messages with status. '
      + 'Safe: read-only on the doc. NOT_CONFIGURED until a Google credential is set up.',
    schema: { type: 'object', properties: {} },
    async run() {
      const r = await M.read();
      return r.ok ? { status: 'OK', doc: r.docIdTail, markerCount: r.markerCount, messages: r.messages, docUpdatedAt: r.docUpdatedAt }
        : { status: r.status, detail: r.error || r.note || 'mailbox not reachable yet', hint: r.status === 'NOT_CONFIGURED' ? 'run `node google-mailbox.js setup <service-account.json>` and set GOOGLE_MAILBOX_DOC_URL in .env' : undefined };
    },
  },

  mailbox_ack: {
    description: 'Append a CLAUDE_ACK reply to the Google Doc mailbox for a given replyTo message id '
      + '(e.g. AGP-LINK-20261030-01). Appends ONLY; never edits existing text. Skips with DUPLICATE_SKIPPED '
      + 'if an identical ACK is already in the doc or inside the cooldown window. No-op when not configured.',
    schema: {
      type: 'object',
      properties: {
        replyTo: { type: 'string', description: 'message id being replied to, e.g. AGP-LINK-20261030-01' },
        note: { type: 'string', description: 'optional short one-line note' },
      },
      required: ['replyTo'],
    },
    async run(a = {}) {
      const r = await M.ack({ replyTo: String(a.replyTo || ''), note: a.note ? String(a.note) : undefined });
      return r.ok ? { status: 'APPENDED', messageId: r.messageId, at: r.tsIst, bytes: r.bytes }
        : { status: r.status, detail: r.error || r.detail || r.reason, skipNote: r.status === 'DUPLICATE_SKIPPED' ? 'already handled — nothing written this time (dedupe held)' : undefined };
    },
  },

  mailbox_append: {
    description: 'Append a free-form AGP message to the Google Doc mailbox under a status tag '
      + '(default NOTE). Append-only, deduped, bounded to the one configured doc. '
      + 'Never alters existing lines; no-op when not configured.',
    schema: {
      type: 'object',
      properties: {
        replyTo: { type: 'string', description: 'message id this replies to, or empty for a new thread' },
        body: { type: 'string', description: 'message body (markdown allowed, kept short)' },
        status: { type: 'string', description: 'tag for the marker: NOTE (default), QUESTION, RESOLVED…' },
      },
      required: ['replyTo', 'body'],
    },
    async run(a = {}) {
      if (!a.body || !String(a.body).trim()) return { status: 'BAD_INPUT', detail: 'body is required' };
      const r = await M.append({ replyTo: String(a.replyTo || ''), body: String(a.body), status: a.status ? String(a.status) : 'NOTE' });
      return r.ok ? { status: 'APPENDED', messageId: r.messageId, at: r.tsIst, bytes: r.bytes }
        : { status: r.status, detail: r.error || r.detail || r.reason, skipNote: r.status === 'DUPLICATE_SKIPPED' ? 'dedupe held — nothing written this time' : undefined };
    },
  },
};

/* ── JSON-RPC over stdio ─────────────────────────────────────────────────────── */

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
const ok = (id, result) => send({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'antigravity-bot', version: '1.0.0' },
    });
  }
  if (method === 'notifications/initialized') return;          // no reply expected
  if (method === 'tools/list') {
    return ok(id, {
      tools: Object.entries(TOOLS).map(([name, t]) => ({
        name, description: t.description, inputSchema: t.schema,
      })),
    });
  }
  if (method === 'tools/call') {
    const tool = TOOLS[params?.name];
    if (!tool) return err(id, -32602, `unknown tool: ${params?.name}`);
    try {
      const out = await tool.run(params.arguments || {});
      return ok(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
    } catch (e) {
      /* isError, not a JSON-RPC error: the model should see WHY and be able to
       * say "the bot is down" rather than the call vanishing. */
      return ok(id, { isError: true, content: [{ type: 'text', text: e.message }] });
    }
  }
  if (id !== undefined) err(id, -32601, `method not found: ${method}`);
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let req; try { req = JSON.parse(line); } catch (_) { continue; }
    Promise.resolve(handle(req)).catch((e) => { if (req.id !== undefined) err(req.id, -32603, e.message); });
  }
});

module.exports = { TOOLS, ALLOWED, read };
