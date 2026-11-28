'use strict';
/**
 * daily-ai-research — the owner's scheduled post-close Claude research task
 * (owner order 2026-11-03: "bot ne Claude API kevi riri use kari shake, eno
 * best use — research karine task ready karine scheduled kari do").
 *
 * WHAT IT DOES
 *   One thin runner, called by the Windows scheduled task at 16:15 IST on
 *   weekdays. It:
 *     1. Skips exchange holidays (config/market-holidays.json, the bot's one
 *        list) and weekends — no off-day runs, no wasted calls.
 *     2. POSTs today's fixed research question to the RUNNING bot's
 *        /api/ai-agent/run (the read-only research agent, mounted at
 *        server.js:15534). The agent gathers evidence from its OWN seven
 *        GET-only tools (master-trades, paper-books, oi-change,
 *        stock-moments, gamma-blast, pattern-signals, best-of-best) — 0 Dhan
 *        calls, 0 orders, no config write.
 *     3. Appends one honest status line to data/daily-research-log.jsonl
 *        (task id, provider/model, status, billed ₹, reason). The FULL report
 *        lives in the agent's own ledger (data/ai-agent/tasks.json) — this
 *        log never duplicates it and NEVER carries a key.
 *
 * FAIL-CLOSED (owner rule — no monthly cap, so safety lives here):
 *   • no valid key / 401        → status KEY_INVALID, billed 0, NO retry
 *   • bot not running           → status BOT_DOWN, 0 billed
 *   • agent route not mounted    → status ROUTES_MISSING, "restart needed"
 *   • provider timeout (90s)     → status TIMEOUT (the agent's own estimate
 *     may be billed by api-spend — that is the module's existing behaviour)
 *   • budget guard refusal       → status BUDGET_BLOCKED (api-spend guard,
 *     the owner's own ledger; NOT a new cap this runner invents)
 *   In every case the runner logs ONE line and exits 0 — a scheduled job must
 *   never crash-loop, and a skip is never presented as a report.
 *
 * COST (sized to the owner's ₹4,500/mo budget, haiku price from
 * config/api-prices.json — verified row): input $1/M, output $5/M, cache
 * reads $0.10/M. One run ≈ a few thousand tokens in + ~1k out ≈ well under
 * ₹1. ~22 weekday runs a month stays comfortably inside the owner's number
 * even without a per-task cap. This is an ESTIMATE until the first real run;
 * the agent's task ledger records the actual billed figure every time.
 *
 * USAGE
 *   node tools/daily-ai-research.js            (holiday + bot + key checks, one run)
 *   node tools/daily-ai-research.js --force    (run even on a holiday — owner override)
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const LOG_FILE = path.join(ROOT, 'data', 'daily-research-log.jsonl');
const HOLIDAYS_FILE = path.join(ROOT, 'config', 'market-holidays.json');
const POST_TIMEOUT_MS = 95e3;            // agent ceiling is 90s; leave 5s for the socket

/* The research question lives in config/daily-ai-research-prompt.md (owner-editable,
   one source of truth — a runner that hard-codes it would drift from the page).
   The evidence comes from the agent's tool layer, never from this runner. */
const PROMPT_FILE = path.join(ROOT, 'config', 'daily-ai-research-prompt.md');
function loadPrompt() {
  try {
    let p = fs.readFileSync(PROMPT_FILE, 'utf8').trim();
    if (p) return p;
  } catch (_) {}
  return FALLBACK_PROMPT;
}
const FALLBACK_PROMPT = [
  'સાંજનો research recap (post-close, 16:15 IST). આજનો session તમારા પાસેની evidence (tools) પરથી જ જુઓ, ઘેરનું કંઈ ન સેવનિ:',
  '1) Market read: NIFTY/SENSEX direction + range, OI change નું પ્રબંધ (CE vs PE) — source બતો (tool id).',
  '2) Engine check: master-trades માં આજના closed/open positions + P&L, rejected entries કારણ — કોઈ engine ભાંડયું કે nahi.',
  '3) Anomalies: WAIT reasons (STALE DATA / DATA GAP / CANDLE NOT FINAL), stale quotes, missing contracts — કયું વધ્યું.',
  '3b) આવતા દિવસોની official NSE board meetings / filings (nse-events tool) — તારીખ અને symbol tool માંથી જ.',
  '4) એક suggested next step (આવતી સવાર માટે) — trigger/confirmation/no-chase સાથે, ચોખાનું નહીં.',
  'ડેટા ન મળે ત્યા "ડેટા મળ્યો નથી" રેખવો — કદી આંકડો સેવવો ન. Report 15 lines સુધી, ગુજરાતી માં.'
].join('\n');
const TOOL_IDS = ['master-trades', 'oi-change', 'stock-moments', 'nse-events'];   // 4 tools (cap is 6); nse-events = official NSE board meetings/filings for the next-events line
const PROVIDER = 'auto';       // the owner's default provider (panel default, else anthropic).
/* 2026-11-09: owner is on a FIXED-price key plan, and the haiku recap came out mostly English → the once-a-day
   report uses the stronger Gujarati model. AI_DAILY_MODEL overrides; an empty value = the provider default. */
const DAILY_MODEL = process.env.AI_DAILY_MODEL != null ? (process.env.AI_DAILY_MODEL || undefined) : 'claude-sonnet-5-5';

function loadHolidays(file = HOLIDAYS_FILE) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays || []).map((h) => h.date)); }
  catch (_) { return new Set(); }
}
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const istWeekday = (day) => { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };

function logLine(entry) {
  // append-only; the line is the audit trail. No key, no raw prompt body (400-char
  // cap on notes keeps a giant provider error from bloating the log).
  const row = { at: new Date().toISOString(), ...entry };
  if (row.note) row.note = String(row.note).slice(0, 400);
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.appendFileSync(LOG_FILE, JSON.stringify(row) + '\n');
}

/** POST one run to the running bot. Resolves the agent's response object. */
function postRun(body, timeoutMs = POST_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/ai-agent/run', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(JSON.stringify(body)) },
      timeout: timeoutMs }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve({ httpStatus: res.statusCode, json: JSON.parse(d || '{}') }); } catch (_) { resolve({ httpStatus: res.statusCode, json: null }); } });
    });
    req.on('error', (e) => resolve({ httpStatus: null, json: null, netError: String((e && e.code) || e.message || e).slice(0, 80) }));
    req.on('timeout', () => { req.destroy(); resolve({ httpStatus: null, json: null, netError: 'timeout ' + timeoutMs + 'ms' }); });
    req.end(JSON.stringify(body));
  });
}

/** One run. Pure enough to test: inject holidays / http / now / logger. */
async function run(opts = {}) {
  const today = istToday();
  const force = !!opts.force;
  const holidays = opts.holidays instanceof Set ? opts.holidays : loadHolidays();
  const say = opts.log || logLine;

  if (!istWeekday(today)) { say({ day: today, status: 'SKIP_WEEKEND' }); return { status: 'SKIP_WEEKEND' }; }
  if (holidays.has(today) && !force) { say({ day: today, status: 'SKIP_HOLIDAY', note: 'exchange holiday — ' + today }); return { status: 'SKIP_HOLIDAY' }; }

  const prompt = opts.prompt || loadPrompt();
  const r = await (opts.http || postRun)({ prompt, toolIds: TOOL_IDS, provider: PROVIDER, model: DAILY_MODEL, taskId: 'daily-' + today });
  const j = r.json || {};

  if (r.netError || r.httpStatus === null) {
    say({ day: today, status: 'BOT_DOWN', note: 'agent route unreachable: ' + (r.netError || 'no response') + ' — nothing billed' });
    return { status: 'BOT_DOWN' };
  }
  if (r.httpStatus === 404) {
    say({ day: today, status: 'ROUTES_MISSING', note: '/api/ai-agent not mounted on this boot — restart the bot, then re-run' });
    return { status: 'ROUTES_MISSING' };
  }
  if (j.ok) {
    say({ day: today, status: 'DONE', taskId: j.taskId, provider: j.provider || PROVIDER, model: j.model || null,
          tokensIn: j.usage && j.usage.inputTokens, tokensOut: j.usage && j.usage.outputTokens,
          costInr: j.costInr, note: j.note || 'report in the agent task ledger (data/ai-agent/tasks.json)' });
    return { status: 'DONE', taskId: j.taskId };
  }
  const status = String(j.status || 'FAILED');
  const err = String(j.error || j.note || '');
  let kind = 'FAILED';
  if (/NO_KEY|401|authentication/i.test(status + ' ' + err)) kind = 'KEY_INVALID';
  else if (/CANCELLED/.test(status)) kind = 'CANCELLED';
  else if (/TIMEOUT/i.test(status)) kind = 'TIMEOUT';
  else if (/budget|guard/i.test(err)) kind = 'BUDGET_BLOCKED';
  const billed = kind === 'KEY_INVALID' ? 0 : (j.costInr != null ? j.costInr : null);
  say({ day: today, status: kind, taskId: j.taskId, costInr: billed, note: err || j.note || status + ' — nothing billed for a refused call' });
  return { status: kind, taskId: j.taskId };
}

if (require.main === module) {
  run({ force: process.argv.includes('--force') }).then((r) => {
    console.log('[daily-ai-research] ' + r.status + (r.taskId ? ' (task ' + r.taskId + ')' : '') + ' — log: data/daily-research-log.jsonl');
  }).catch((e) => {
    // the runner must never crash the scheduled task with an unhandled throw
    logLine({ day: istToday(), status: 'RUNNER_ERROR', note: String((e && e.message) || e).slice(0, 200) });
    console.error('[daily-ai-research] runner error:', e.message);
  });
}

module.exports = { run, postRun, loadHolidays, istToday, istWeekday, loadPrompt, FALLBACK_PROMPT, LOG_FILE, PROMPT_FILE, TOOL_IDS };
