'use strict';
/**
 * big-move-research — owner order 2026-11-11 ("key free che, extreme use, F&O big
 * movement capture કરી measurement આપ"): a scheduled, budget-unlimited research job
 * that runs the bot's read-only AI agent against the SIX evidence tools and writes
 * the report to data/daily-research-reports.jsonl.
 *
 * ARMS (prompts live in config/, owner-editable — no prompt copy in code):
 *   A  big-move-prompt-A.md  event + OI + momentum → 2-3 stock picks, trigger/confirmation/invalidation
 *   B  big-move-prompt-B.md  OI-buildup arm  → top-5 OI confluence (WAITs when deltas are empty)
 *
 * USAGE
 *   node tools/big-move-research.js            both arms, sequential (the scheduled job)
 *   node tools/big-move-research.js A         arm A only
 *   node tools/big-move-research.js B --force arm B, run even on a holiday
 *
 * SAFETY (owner rules): PAPER-only research — NO orders, NO config write, NO restart.
 *   • holiday / weekend → SKIP (0 calls) unless --force
 *   • bot down / 404    → one log line, exit 0 (scheduled job never crash-loops)
 *   • key invalid (401) → the agent answers NO_KEY/HTTP_401 → logged, 0 billed, no retry
 *   • spend IS recorded to data/api-spend (transparency kept; the owner removed the
 *     monthly cap — a run's cost shows up in the ledger and in this tool's stdout)
 *
 * SCHEDULE: registered by tools/big-move-research-install.ps1, weekdays 16:30 IST
 * (after the 15:40 derivatives end, inside the market-closed window — 0 Dhan calls;
 * the agent's evidence comes from the bot's own GET-only routes).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const REPORTS = path.join(ROOT, 'data', 'daily-research-reports.jsonl');
const POST_TIMEOUT_MS = 180e3;          // sonnet-5.5 with 6 tools can run 60-120s

const ARMS = {
  A: { prompt: path.join(ROOT, 'config', 'big-move-prompt-A.md'), tag: 'A' },
  B: { prompt: path.join(ROOT, 'config', 'big-move-prompt-B.md'), tag: 'B' },
};

function loadHolidays() {
  try { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'market-holidays.json'), 'utf8')); return new Set((j.holidays || []).map((h) => h.date)); }
  catch (_) { return new Set(); }
}
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const istWeekday = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };

function postAgent(body) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/ai-agent/run', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(JSON.stringify(body)) }, timeout: POST_TIMEOUT_MS },
    (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve({ httpStatus: res.statusCode, json: JSON.parse(d || '{}') }); } catch (_) { resolve({ httpStatus: res.statusCode, json: null }); } }); });
    req.on('error', (e) => resolve({ httpStatus: null, json: null, netError: String((e && e.code) || e.message || e).slice(0, 80) }));
    req.on('timeout', () => { req.destroy(); resolve({ httpStatus: null, json: null, netError: 'timeout ' + POST_TIMEOUT_MS + 'ms' }); });
    req.end(JSON.stringify(body));
  });
}

async function runArm(tag, taskId) {
  const arm = ARMS[tag];
  if (!arm) return { tag, status: 'NO_SUCH_ARM' };
  let prompt;
  try { prompt = fs.readFileSync(arm.prompt, 'utf8').trim(); } catch (e) { return { tag, status: 'PROMPT_MISSING', note: arm.prompt + ' unreadable (' + (e.code || e.message) + ')' }; }
  const r = await postAgent({ prompt, provider: 'auto', model: null, toolIds: ['master-trades', 'oi-change', 'stock-moments', 'nse-events', 'pattern-signals', 'gamma-blast'], taskId });
  const j = r.json || {};
  if (r.netError || r.httpStatus === null) return { tag, status: 'BOT_DOWN', note: 'agent route unreachable: ' + (r.netError || 'no response') + ' — nothing billed' };
  if (r.httpStatus === 404) return { tag, status: 'ROUTES_MISSING', note: '/api/ai-agent not mounted on this boot — restart the bot first' };
  if (j.ok && j.output) {
    fs.mkdirSync(path.dirname(REPORTS), { recursive: true });
    fs.appendFileSync(REPORTS, JSON.stringify({ arm: tag, day: istToday(), at: new Date().toISOString(), taskId: j.taskId, provider: j.provider, model: j.model, tokensIn: j.usage && j.usage.inputTokens, tokensOut: j.usage && j.usage.outputTokens, costInr: j.costInr, output: j.output.slice(0, 8000) }) + '\n');
    return { tag, status: 'DONE', taskId: j.taskId, model: j.model || null, tokens: (j.usage && j.usage.inputTokens || 0) + '/' + (j.usage && j.usage.outputTokens || 0), costInr: j.costInr != null ? j.costInr : null, where: 'data/daily-research-reports.jsonl' };
  }
  const kind = /NO_KEY|401|authentication/i.test((j.error || '') + ' ' + (j.status || '')) ? 'KEY_INVALID' : String(j.status || 'FAILED');
  return { tag, status: kind, taskId: j.taskId, note: (j.error || j.note || '').slice(0, 200), billed: 0 };
}

async function main() {
  const arg = (process.argv[2] || 'AB').toUpperCase();
  const force = process.argv.includes('--force');
  const want = arg.includes('A') ? ['A', 'B'].filter((t) => arg.includes(t)) : ['A', 'B'];
  const day = istToday();
  const holidays = loadHolidays();
  if (!istWeekday(day) || (holidays.has(day) && !force)) {
    console.log('[big-move-research] SKIP — ' + day + ' is a ' + (!istWeekday(day) ? 'weekend' : 'exchange holiday') + ' (0 API calls). Use --force to override.');
    return;
  }
  const totalRs = { sum: 0 };
  for (const tag of want) {
    const r = await runArm(tag, 'bigmove-' + tag.toLowerCase() + '-' + day + '-' + Math.floor(Date.now() / 1000).toString(36));
    totalRs.sum += Number(r.costInr) || 0;
    console.log('[big-move-research] arm ' + tag + ': ' + r.status +
      (r.taskId ? ' (' + r.taskId + ')' : '') +
      (r.costInr != null ? ' | billed Rs' + Number(r.costInr).toFixed(2) : '') +
      (r.note ? ' | ' + r.note : ''));
  }
  console.log('[big-move-research] done — this session billed Rs' + totalRs.sum.toFixed(2) + ' (recorded to data/api-spend; no cap, owner fixed-plan rule)');
}

if (require.main === module) main().catch((e) => { console.error('[big-move-research] runner error (no retry, logged only):', e.message); });

module.exports = { main, runArm, ARMS, REPORTS };
