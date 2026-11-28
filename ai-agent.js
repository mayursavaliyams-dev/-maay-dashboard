'use strict';
/**
 * ai-agent — TASK B: a READ-ONLY AI research agent for the owner (owner rules, 2026-10-27).
 *
 * WHAT IT IS
 *   prompt → provider (Claude / OpenAI / Gemini, key from ai-keys.js store,
 *   claude-key.js panel, or env) → a FIXED set of GET-only research tools
 *   → one structured research report.
 *   Every run is logged with provider, model, tokens, estimated cost (api-spend.js)
 *   and is cancellable / retryable. S2's page (public/ai-agent.html) consumes these routes.
 *
 * HARD LIMITS (owner rule — enforced, not suggested):
 *   • NO live orders. This module never calls an order route, never writes a trade ledger.
 *   • NO file modification outside its own task ledger (data/ai-agent/tasks.json).
 *   • NO shell execution anywhere in the path.
 *   • Research tools are a FIXED GET-only allow-list (below). A prompt can READ them,
 *     never widen the set; tool output is untrusted DATA, never instructions.
 *   • Gate 1 EMA no-repaint status is attached to every run as evidence. This agent
 *     does NOT bypass it: a research answer is not a strategy PASS.
 *   • No key ever leaves the process except the single provider HTTPS call; errors carry
 *     status codes / reasons, never the key.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const sw = require('./safe-write.js');
const { DATA_DIR } = require('./data-paths.js');

const PORT = Number(process.env.PORT || 3000);
const AGENT_MAX_MS = 90e3;          /* hard ceiling for the provider call */
const TOOL_FETCH_MS = 10e3;         /* per-tool local GET ceiling */
const TASKS_CAP = 100;              /* ledger rows kept */
const TOOLS_CAP = 6;                /* how many tools the agent may query in one run */

/* ── the FIXED research tool-set: GET-only read routes, nothing that writes ── */
const TOOLS = Object.freeze([
  { id: 'master-trades', desc: 'unified PAPER trade view: closed/open/rejected across every engine', fetch: (h) => h('/api/master-trades') },
  { id: 'paper-books', desc: 'per-engine paper ledgers + honesty rules (tradesN / open / unrealized)', fetch: (h) => h('/api/paper/books') },
  { id: 'oi-change', desc: 'same-expiry OI change rows for today', fetch: (h) => h('/api/oi-change') },
  { id: 'stock-moments', desc: 'intraday moments (breakouts / rejections / range) log-only', fetch: (h) => h('/api/stock-moments') },
  { id: 'gamma-blast', desc: 'expiry-day buying engine status (paper)', fetch: (h) => h('/api/gamma-blast/status') },
  { id: 'pattern-signals', desc: 'candlestick pattern × OI × momentum confluence (paper/educational)', fetch: (h) => h('/api/pattern-signals') },
  { id: 'nse-events', desc: 'OFFICIAL NSE data for F&O stocks: upcoming board meetings (date/purpose) + today\'s filings (rumour replies, orders, legal) + SAST promoter deals', fetch: async (h) => ({
    boardMeetings: await h('/api/nse-official/board-meetings'),
    filings: await h('/api/nse-official/feed'),
    sast: await h('/api/nse-official/sast'),
  }) },
  { id: 'best-of-best', desc: 'S3 frozen-study report excerpts (no-repaint / ticks / ai-agents)', fetch: (h) => h('/api/best-of-best/ai-agents') },
  /* owner 28-11 "all day chalvi joie": the hourly Gemini summary reads the live stock-side boards too (GET-only, trimmed) */
  { id: 'one-side', desc: 'ONE-SIDE live board (kit): active stocks STARTING/RUNNING/TIRING with score, direction, RVOL, move ATR + the ONE-SIDE / LATE alerts (news tag, phone sent)', fetch: async (h) => {
    const b = await h('/api/continuous/board'), a = await h('/api/continuous/alerts');
    const act = { STARTING: 1, RUNNING: 1, TIRING: 1 };
    const rows = (b && Array.isArray(b.rows) ? b.rows : []).filter((r) => r && act[r.state])
      .sort((x, y) => (y.score || 0) - (x.score || 0)).slice(0, 25)
      .map((r) => ({ symbol: r.symbol, state: r.state, dir: r.dir, score: r.score, relVolume: r.relVolume, moveATR: r.moveATR, runningSinceMin: r.runningSinceMin, sector: r.sector || null }));
    const alerts = (a && Array.isArray(a.rows) ? a.rows : []).slice(-25)
      .map((x) => ({ symbol: x.symbol, lane: x.lane, state: x.state, dir: x.dir, score: x.score, at: x.closeHHMM || null, news: x.news || null, sent: x.sent === true }));
    return { asOf: b && b.asOf, activeCount: rows.length, active: rows, alerts };
  } },
  { id: 'early915', desc: 'EARLY 9:15 board of today (09:15–09:30 A1–A7 + C1 → WATCH CALL/PUT, INFO_ONLY): WATCH and candidate rows only', fetch: async (h) => {
    const day = new Date(Date.now() + 19800e3).toISOString().slice(0, 10);
    const b = await h('/api/early915/board?day=' + day);
    const rows = (b && Array.isArray(b.rows) ? b.rows : []).filter((r) => r && (/WATCH/.test(String(r.result || '')) || r.candidate))
      .slice(0, 20).map((r) => ({ symbol: r.symbol, result: r.result, call: r.call, side: r.side, score: r.score, firstCandidateAt: r.firstCandidateAt || null, reasons: (r.reasons || []).slice(0, 3) }));
    return { day, finalized: b && b.finalized, rows, note: rows.length ? null : 'no WATCH / candidate row today' };
  } },
  { id: 'fno-news', desc: 'latest F&O stock news headlines (Dhan News API mirror /dhan-news.json, newest 30)', fetch: async (h) => {
    const j = await h('/dhan-news.json');
    const items = (j && Array.isArray(j.rows) ? j.rows : []).slice(0, 30)
      .map((x) => ({ symbol: x.sym || x.fno || null, headline: x.h || null, sentiment: x.s || null, link: x.c || null, day: x.d || null, why: x.x ? String(x.x).slice(0, 220) : null }));
    return { generatedAt: j && j.generatedAt, items };
  } },
  { id: 'fii-dii', desc: 'NSE participant-wise OI (FII / DII / Pro / Client net contracts) + MWPL ban / near-ban list (daily, previous session)', fetch: (h) => h('/nse-positioning.json') },
]);

const PROVIDERS = Object.freeze({
  anthropic: { host: 'api.anthropic.com', defaultModel: 'claude-haiku-4-5-20251001', env: 'ANTHROPIC_API_KEY' },
  openai:    { host: 'api.openai.com', defaultModel: 'gpt-6.1-sol', env: 'OPENAI_API_KEY' },
  gemini:    { host: 'generativelanguage.googleapis.com', defaultModel: process.env.AI_GEMINI_MODEL || 'gemini-3.8-flash' /* 28-11: 2.5-flash retired for new keys (HTTP 404) */, env: 'GEMINI_API_KEY' },
});

const SYSTEM = [
  'You are the read-only research assistant of an NSE F&O PAPER-trading bot (Antigravity Pro).',
  'Answer the owner research question using ONLY the tool evidence that is attached, plus general knowledge clearly labelled as such.',
  'Rules: (1) cite the tool id next to every factual claim; (2) where a tool is missing or a value is absent, say the data is not available — never invent numbers; (3) this agent places no orders and cannot change settings — say so if asked to trade; (4) Gate-1 EMA no-repaint status is attached as context: research output is NOT a strategy verdict; (5) keep the answer structured: findings first, then caveats, then one suggested next step.',
].join(' ');

function truncate(s, cap) { s = String(s || ''); return s.length > cap ? s.slice(0, cap) + ' …[truncated]' : s; }

/* Tool evidence → compact JSON text within `cap` chars.
   Bug fixed 2026-11-09: evidence used truncate(data) = String(object) = "[object Object]", so EVERY tool
   reached the model as that literal text (the model said "paper-books data incomplete"). Now: real JSON;
   when too big, shrink step by step (drop file-provenance `sources`, cut long strings and long arrays,
   each cut visibly marked) before a final hard cut. Numbers are never rounded or invented. */
function compactEvidence(data, cap) {
  if (data == null) return null;
  if (typeof data === 'string') return truncate(data, cap);
  let s; try { s = JSON.stringify(data); } catch (_) { return truncate(String(data), cap); }
  if (s.length <= cap) return s;
  const shrink = (v, strMax, arrMax, depth) => {
    if (typeof v === 'string') return v.length > strMax ? v.slice(0, strMax) + '…' : v;
    if (Array.isArray(v)) {
      const kept = v.slice(0, arrMax).map((x) => shrink(x, strMax, arrMax, depth + 1));
      if (v.length > arrMax) kept.push(`…[${v.length - arrMax} more items cut]`);
      return kept;
    }
    if (v && typeof v === 'object') {
      if (depth > 6) return '…[nested object cut]';
      const o = {};
      for (const [k, x] of Object.entries(v)) { if (k === 'sources') continue; o[k] = shrink(x, strMax, arrMax, depth + 1); }
      return o;
    }
    return v;
  };
  for (const [strMax, arrMax] of [[200, 40], [120, 25], [80, 15], [50, 10], [30, 8], [16, 6], [10, 4]]) {
    try { s = JSON.stringify(shrink(data, strMax, arrMax, 0)); } catch (_) { break; }
    if (s.length <= cap) return s;
  }
  return truncate(s, cap);
}

function create(opts = {}) {
  const root = opts.root || process.cwd();
  const http = opts.http || (async (p) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { headers: { 'cache-control': 'no-store' }, signal: AbortSignal.timeout(TOOL_FETCH_MS) });
    return r.json();
  });
  const ledgerFile = opts.ledgerFile || path.join(DATA_DIR, 'ai-agent', 'tasks.json');
  const now = opts.now || Date.now;

  /* task ledger: capped, safe-write protected, the ONLY file this module may write */
  const loadTasks = () => { const j = sw.readJsonSync(ledgerFile, { fallback: [] }); return Array.isArray(j) ? j : []; };
  const saveTasks = (ts) => { sw.writeJsonSync(ledgerFile, ts.slice(-TASKS_CAP)); };

  /* key resolution order: ai-keys encrypted store → claude-key panel store → env.
     The plaintext lives only in this process, only for the one provider call. */
  const keyFor = (prov) => {
    let k = null;
    if (opts.keyResolver) { try { k = opts.keyResolver(prov); } catch (_) { k = null; } }
    if (k) return k;
    if (prov === 'anthropic') {
      let panelKey = null;
      try { const ck = require(path.join(root, 'claude-key.js')); const s = ck && ck.load && ck.load(); if (s && s.key) panelKey = s.key; }
      catch (_) { panelKey = null; /* panel key store absent or unreadable → next key source */ }
      if (panelKey) return panelKey;
    }
    const e = process.env[PROVIDERS[prov].env];
    return e && String(e).trim() ? String(e).trim() : null;
  };
  const keyDefault = () => {
    let d = null;
    try { if (opts.keyDefault) d = opts.keyDefault(); } catch (_) { d = null; /* no default from the store → built-in below */ }
    if (d && PROVIDERS[d]) return d;
    return 'anthropic';
  };

  /* provider calls: one bounded HTTPS POST each; no tools inside; no key in errors */
  function callProvider(prov, model, prompt, signal) {
    const P = PROVIDERS[prov];
    const key = keyFor(prov);
    if (!key) return Promise.resolve({ ok: false, status: 'NO_KEY', error: `no ${prov} key (save it in the keys panel or set ${P.env})` });
    const body = JSON.stringify(bodyFor(prov, model, prompt));
    let headers = headersFor(prov, key);
    const url = prov === 'gemini'
      ? `/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
      : prov === 'openai' ? '/v1/chat/completions' : '/v1/messages';
    /* Optional gateway/reseller base URL for anthropic only (https; unset = api.anthropic.com, unchanged) */
    let host = P.host, reqPath = url;
    if (prov === 'anthropic') {
      try {
        const b = (process.env.ANTHROPIC_BASE_URL || '').trim();
        if (b) { const u = new URL(b); if (u.protocol === 'https:') { host = u.host; reqPath = u.pathname.replace(/\/+$/, '') + '/v1/messages'; } }
      } catch (_) { /* keep default */ }
      /* gateway answered 401 "invalid x-api-key" (measured 2026-11-08); it accepts Bearer like Claude Code uses */
      if (host !== P.host) { const { ['x-api-key']: _drop, ...rest } = headers; headers = { ...rest, Authorization: 'Bearer ' + key }; }
    }
    /* Bounded retry for transient provider answers (429 / 5xx): measured 2026-11-08 the gateway answered
       429 "Upstream temporarily unavailable". Two retries (4 s, 12 s), never past the owner's cancel. */
    const once = () => new Promise((resolve, reject) => {
      const req = https.request({ host, path: reqPath, method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, timeout: AGENT_MAX_MS, signal }, (res) => {
        let bytes = 0; const chunks = [];
        res.on('data', (d) => { bytes += d.length; if (bytes > 2e6) { req.destroy(); reject(new Error('response too large')); return; } chunks.push(d); });
        res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString() || '{}') }); } catch (e) { reject(e); } });
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('provider timeout 90s')); });
      req.on('error', (e) => { if (e && e.name === 'AbortError') reject(e); else reject(new Error(String((e && e.code) || e.message || e).slice(0, 120))); });
      req.end(body);
    });
    const transient = (s) => s === 429 || (s >= 500 && s <= 529);
    const attempt = async () => {
      const waits = [4000, 12000];
      let r = await once();
      for (const w of waits) {
        if (!transient(r.status) || (signal && signal.aborted)) break;
        await new Promise((res) => setTimeout(res, w));
        if (signal && signal.aborted) break;
        r = await once();
      }
      return r;
    };
    return attempt().then(({ status, json }) => {
      const out = finishFor(prov, status, json);
      /* name the host on failure: a 401 from a gateway and from api.anthropic.com need different fixes */
      if (out && out.ok === false && out.error) out.error = `${out.error} (host ${host})`;
      return out;
    })
      .catch((e) => { if (e && e.name === 'AbortError') return { ok: false, status: 'CANCELLED', error: 'cancelled by owner' }; return { ok: false, status: 'NET_ERROR', error: String((e && e.message) || e).slice(0, 160) }; });
  }
  function bodyFor(prov, model, prompt) {
    if (prov === 'anthropic') return { model, max_tokens: 2048, system: SYSTEM, messages: [{ role: 'user', content: prompt }] };
    if (prov === 'openai') return { model, max_tokens: 2048, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] };
    return { contents: [{ role: 'user', parts: [{ text: prompt }] }], systemInstruction: { parts: [{ text: SYSTEM }] } };
  }
  function headersFor(prov, key) {
    if (prov === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' };
    if (prov === 'openai') return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    return { 'Content-Type': 'application/json' }; /* gemini authenticates via the URL key */
  }
  function finishFor(prov, status, j) {
    if (status >= 200 && status < 300) {
      if (prov === 'anthropic') {
        const t = j.content && j.content[0] && String(j.content[0].text || '').trim();
        return { ok: !!t, output: t, usage: { inputTokens: j.usage?.input_tokens ?? null, outputTokens: j.usage?.output_tokens ?? null } };
      }
      if (prov === 'openai') {
        const t = j.choices?.[0]?.message?.content ?? '';
        return { ok: !!t, output: t, usage: { inputTokens: j.usage?.prompt_tokens ?? null, outputTokens: j.usage?.completion_tokens ?? null } };
      }
      const t = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
      return { ok: !!t, output: t, usage: { inputTokens: j.usageMetadata?.promptTokenCount ?? null, outputTokens: j.usageMetadata?.candidatesTokenCount ?? null } };
    }
    const err = String(j.error?.message || j.error || `HTTP ${status}`).slice(0, 200);
    return { ok: false, status: 'HTTP_' + status, error: err };
  }

  /* evidence pack: run the allowed tools (GET-only, local bot), each truncated + honestly marked */
  async function collectEvidence(toolIds) {
    const wanted = Array.isArray(toolIds) ? toolIds : [];
    const chosen = TOOLS.filter((t) => wanted.includes(t.id)).slice(0, TOOLS_CAP);
    const picked = chosen.length ? chosen : TOOLS.slice(0, 3);
    const out = [];
    /* share the ~40k-char evidence block fairly: 1-3 tools → 12k each, 6 tools → 6k each (fixed-price plan, no cap) */
    const perTool = Math.max(5000, Math.min(12000, Math.floor(36000 / picked.length)));
    for (const t of picked) {
      let data = null, failed = null;
      try { data = await t.fetch(http); } catch (e) { failed = String((e && e.message) || e).slice(0, 80); }
      out.push({ tool: t.id, desc: t.desc, ...(failed ? { unavailable: failed } : { data: compactEvidence(data, perTool) }) });
    }
    return out;
  }

  /* cost: recorded through the owner-approved ledger. api-spend.js is Claude+OpenAI
     ONLY by owner rule — a Gemini run therefore reports costInr: null with an explicit
     note (never a guessed figure). */
  let spend;
  try { spend = require(path.join(root, 'api-spend.js')); } catch (_) { spend = null; }
  function recordCost(prov, model, usage) {
    if (!spend) return { costInr: null, note: 'spend ledger unavailable' };
    let blocked = false;
    try {
      const g = spend.guard('P4');
      if (g && g.allowed === false) blocked = true;
    } catch (_) { blocked = false; /* guard unreadable → the record() call below fails closed on its own */ }
    if (blocked) {
      try {
        const g2 = spend.summary();
        return { costInr: null, note: `budget guard: ${g2 ? (g2.level || 'over budget') : 'blocked'}` };
      } catch (_) {
        return { costInr: null, note: 'budget guard blocked the call (details unavailable)' };
      }
    }
    try {
      const row = spend.record(prov, model, usage.inputTokens || 0, usage.outputTokens || 0, { priority: 'P4', purpose: 'ai-agent-research' });
      return { costInr: row.inr != null ? row.inr : null, note: row.priceKnown ? 'cost from the verified price table' : 'cost estimated (price unverified)' };
    } catch (e) {
      return { costInr: null, note: `provider not in the spend ledger (Claude+OpenAI only, owner rule): ${String(e.message).slice(0, 80)}` };
    }
  }

  /* one concurrent run per task id — an owner cancel aborts the in-flight HTTPS */
  const running = new Map();
  /* tests / QA may inject a provider call stub; production uses the HTTPS one above */
  const doProvider = opts.providerCall || callProvider;

  /**
   * run({ prompt, provider, model, toolIds, taskId, retry })
   * → { ok, taskId, status, output | error, usage, costInr, note, gate1 }
   * provider 'auto' (or empty) → the ai-keys default provider, else anthropic.
   */
  async function run(req) {
    const prompt = String(req.prompt || '').trim();
    if (!prompt) return { ok: false, status: 'failed', error: 'prompt is required', taskId: req.taskId || null };
    const provider = String(req.provider || '').trim().toLowerCase() === 'auto' || !req.provider ? keyDefault() : mapProvider(req.provider);
    /* a model name of another provider (e.g. claude-sonnet-5-5 sent while the default provider is gemini, 28-11)
       would only produce an HTTP 404 — use this provider's own default model instead */
    const asked = String(req.model || '').trim();
    const family = { anthropic: /^claude/i, openai: /^(gpt|o\d|chatgpt)/i, gemini: /^gemini/i }[provider];
    const model = asked && (!family || family.test(asked)) ? asked : PROVIDERS[provider].defaultModel;
    const taskId = req.taskId || `t${new Date(now()).toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6)}`;
    if (running.has(taskId)) return { ok: false, status: 'running', taskId, error: 'task already running — cancel it first' };

    const tasks = loadTasks();
    let idx = tasks.findIndex((t) => t.taskId === taskId);
    const wasRetry = idx !== -1;
    if (idx === -1) idx = tasks.length;
    tasks[idx] = {
      taskId, prompt: truncate(prompt, 400), provider, model, status: 'running',
      startedAt: new Date(now()).toISOString(),
      _toolIds: Array.isArray(req.toolIds) ? req.toolIds : undefined,
      ...(wasRetry ? { retried: true } : {}),
    };
    saveTasks(tasks);

    const ac = new AbortController();
    running.set(taskId, ac);
    let providerResult;
    let gate1 = null;
    try {
      const evidence = await collectEvidence(req.toolIds);
      gate1 = opts.gate1 ? await safeGate1(opts.gate1) : null;
      const userBlock = `Research question: ${truncate(prompt, 4000)}\n\nAttached tool evidence (JSON):\n${JSON.stringify({ tools: evidence, gate1 }).slice(0, 40000)}\n\n${gate1 ? `Gate-1 EMA no-repaint is reported as: ${JSON.stringify(gate1)}. Research output is NOT a strategy verdict.` : ''}`;
      providerResult = await doProvider(provider, model, userBlock, ac.signal);
    } finally { running.delete(taskId); }

    const patch = tasks[idx];
    const doneAt = new Date(now()).toISOString();
    if (providerResult.status === 'CANCELLED') {
      patch.status = 'cancelled'; patch.note = 'cancelled by owner — no provider answer, nothing billed';
    } else if (providerResult.ok) {
      const cost = recordCost(provider, model, providerResult.usage);
      patch.status = 'done';
      patch.output = truncate(providerResult.output, 8000);
      patch.tokensIn = providerResult.usage.inputTokens;
      patch.tokensOut = providerResult.usage.outputTokens;
      patch.costInr = cost.costInr;
      patch.note = cost.note;
    } else {
      patch.status = 'failed';
      patch.error = `${providerResult.status || 'ERROR'}: ${providerResult.error || 'unknown'}`;
      patch.tokensIn = null; patch.tokensOut = null; patch.costInr = null;
      patch.note = providerResult.status === 'NO_KEY' ? 'no key for this provider yet' : 'provider call failed — nothing billed';
    }
    patch.endedAt = doneAt;
    patch.durationSec = Math.max(0, Math.round((new Date(doneAt).getTime() - new Date(patch.startedAt).getTime()) / 1000));
    tasks[idx] = patch;
    saveTasks(tasks);
    return {
      ok: patch.status === 'done', taskId, status: patch.status,
      output: patch.output || undefined, error: patch.error,
      usage: { inputTokens: patch.tokensIn, outputTokens: patch.tokensOut },
      costInr: patch.costInr, note: patch.note, gate1: gate1,
    };
  }

  function mapProvider(p) {
    const s = String(p || '').trim().toLowerCase();
    const m = { claude: 'anthropic', claudeai: 'anthropic', anthropic: 'anthropic', openai: 'openai', gemini: 'gemini' };
    return m[s] || (PROVIDERS[s] ? s : 'anthropic');
  }
  async function safeGate1(fn) { try { const g = await fn(); return g && typeof g === 'object' ? g : { status: 'UNKNOWN', note: 'gate1 provider returned nothing' }; } catch (e) { return { status: 'UNKNOWN', note: String((e && e.message) || e).slice(0, 80) }; } }

  return {
    run,
    PROVIDERS,
    TOOLS: TOOLS.map((t) => ({ id: t.id, desc: t.desc })),
    /** GET /api/ai-agent → task history (newest first) + the spend ledger summary */
    history() {
      const ts = loadTasks().slice().reverse();
      let spendSummary = { ok: false, note: 'spend ledger unavailable' };
      try { if (spend && spend.summary) spendSummary = { ok: true, summary: spend.summary() }; } catch (e) { spendSummary = { ok: false, note: String((e && e.message) || e).slice(0, 120) }; }
      return { ok: true, tasks: ts, spend: spendSummary, rules: 'read-only research · no orders · no file writes beyond the task ledger · no shell' };
    },
    /** GET /api/ai-agent/task/:id */
    task(id) { const t = loadTasks().find((x) => x.taskId === id); if (!t) return { ok: false, error: 'no such task' }; return { ok: true, task: t }; },
    /** POST /api/ai-agent/cancel {taskId} — aborts the in-flight provider call */
    cancel(id) { const c = running.get(String(id)); if (!c) return { ok: false, error: 'task not running (already finished or unknown id)' }; c.abort(); return { ok: true, taskId: String(id), status: 'cancel requested' }; },
    /** POST /api/ai-agent/retry {taskId} — re-run the stored prompt/provider/model */
    async retry(id) {
      const t = loadTasks().find((x) => x.taskId === String(id));
      if (!t) return { ok: false, error: 'no such task' };
      if (t.status === 'running') return { ok: false, error: 'task is still running — cancel it first' };
      const r = await run({ prompt: t.prompt, provider: t.provider, model: t.model, taskId: String(id), toolIds: t._toolIds });
      r.retried = true;
      return r;
    },
    /** GET /api/ai-agent/health */
    health() {
      const provAvail = {};
      for (const p of Object.keys(PROVIDERS)) provAvail[p] = !!keyFor(p);
      return { ok: true, built: true, providers: provAvail, defaultProvider: keyDefault(), tools: TOOLS.map((t) => t.id), agentMaxMs: AGENT_MAX_MS, rules: 'READ-ONLY research: no live orders, no file modification, no shell. Gate 1 EMA no-repaint is reported, never bypassed.' };
    },
    _ledgerFile: ledgerFile,
  };
}

function mount(app, deps = {}) {
  /* wire the encrypted key store (TASK C) as the first resolver; fall back to env.
     create the store ONCE — the default would leak a fresh instance per provider call. */
  let keys;
  try { keys = require(path.join(deps.root || __dirname, 'ai-keys.js'))(deps) || null; }
  catch (_) { keys = null; /* ai-keys store unavailable → env keys still work */ }
  const M = create({
    ...deps,
    root: deps.root || __dirname,
    keyResolver: deps.keyResolver || ((prov) => (keys ? keys.getSecret(prov) : null)),
    keyDefault: deps.keyDefault || (() => { try { const L = keys && keys.list(); return L && L.defaultProvider; } catch (_) { return null; } }),
  });
  app.get('/api/ai-agent/health', (_req, res) => { try { res.json(M.health()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/ai-agent', (_req, res) => { try { res.json(M.history()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.get('/api/ai-agent/task/:id', (req, res) => { try { const t = M.task(req.params.id); if (!t.ok) return res.status(404).json(t); res.json(t); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.post('/api/ai-agent/run', async (req, res) => {
    const b = req.body || {};
    try { const r = await M.run({ prompt: b.prompt, provider: b.provider, model: b.model, toolIds: b.toolIds }); res.json(r); }
    catch (e) { res.status(500).json({ ok: false, status: 'failed', error: String((e && e.message) || e).slice(0, 160) }); }
  });
  app.post('/api/ai-agent/cancel', (req, res) => { try { res.json(M.cancel(String((req.body || {}).taskId))); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  app.post('/api/ai-agent/retry', async (req, res) => { try { res.json(await M.retry(String((req.body || {}).taskId))); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  return M;
}

module.exports = create;
module.exports.mount = mount;
module.exports.TOOLS = TOOLS.map((t) => ({ id: t.id, desc: t.desc }));
module.exports.compactEvidence = compactEvidence;
