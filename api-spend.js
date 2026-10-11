'use strict';
/**
 * api-spend — the paid AI API ledger + budget guard (T15, owner decision TEAM-PROTOCOL §5, 11-Oct-2026).
 * Docs: docs/241-API-SPEND.md.
 *
 *   record(provider, model, inputTokens, outputTokens, opts?) → the ledger row (₹ cost from config/api-prices.json),
 *        appended to data/api-spend/<YYYY-MM>.jsonl (IST month) under a safe-write lock.
 *   guard(priority) → { allowed, level:'ok'|'70'|'90'|'100', reason, pct, monthInr, budgetInr }
 *        < 70 %  ok    → every priority allowed
 *        ≥ 70 %  '70'  → allowed; a P4 note is written once per month
 *        ≥ 90 %  '90'  → only P0 / P1 allowed; a P2 note once per month
 *        ≥ 100 % '100' → nothing allowed until the next IST month; a P2 note once per month
 *        FAIL-CLOSED: an unreadable ledger, a corrupt line, a bad priority or any error → allowed:false.
 *   summary() → today / month / % of ₹4,500 / forecast (month-to-date ÷ elapsed days × days in month).
 *
 * Owner rules: Claude + OpenAI only (any other provider throws); budget ₹4,500/month (raising it needs owner
 * approval — it is a constant here, not a config key). Keys are never read here: this file only counts tokens.
 * Prices are ESTIMATED (config/api-prices.json says source + date).
 */
const fs = require('fs');
const path = require('path');
const { withLock } = require('./safe-write.js');
const { dataDir, dataPath, ROOT } = require('./data-paths.js');

const BUDGET_INR = 4500;
const PROVIDERS = Object.freeze(['anthropic', 'openai']);
const PRIORITIES = Object.freeze(['P0', 'P1', 'P2', 'P3', 'P4', 'P5']);
const IST_MS = 5.5 * 3600e3;

const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMonth = (ms) => istDate(ms).slice(0, 7);
const daysInMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const r2 = (x) => Math.round(x * 100) / 100;

function loadPrices(file) {
  const j = require('./safe-write').readJsonSync(file);
  if (!j || !(Number(j.usdInr) > 0) || !j.models || typeof j.models !== 'object') throw new Error('api-prices.json: usdInr and models are required');
  return j;
}

/** strip a trailing date snapshot: claude-haiku-4-5-20251001 → claude-haiku-4-5; gpt-4o-2024-08-06 → gpt-4o */
const baseModel = (m) => String(m || '').trim().toLowerCase().replace(/-\d{8}$/, '').replace(/-\d{4}-\d{2}-\d{2}$/, '');

/** price of one model: exact, then without the date suffix; unknown → the provider's most expensive (priceKnown:false) */
function priceOf(prices, provider, model) {
  const table = (prices.models || {})[provider] || {};
  const m = String(model || '').toLowerCase();
  const hit = table[m] || table[baseModel(m)];
  if (hit) return { inputUsdPerM: Number(hit.inputUsdPerM), outputUsdPerM: Number(hit.outputUsdPerM), priceKnown: true };
  const all = Object.values(table);
  if (!all.length) throw new Error(`api-prices.json has no ${provider} prices`);
  return { inputUsdPerM: Math.max(...all.map((x) => Number(x.inputUsdPerM))), outputUsdPerM: Math.max(...all.map((x) => Number(x.outputUsdPerM))), priceKnown: false };
}

/** ₹ and $ of one call. Cache tokens (Anthropic usage.cache_creation_input_tokens / cache_read_input_tokens) are priced
    at the multipliers in api-prices.json (1.25× / 0.1× of input). */
function costOf(prices, provider, model, inputTokens, outputTokens, cache = {}) {
  const p = priceOf(prices, provider, model);
  const cw = Number(cache.cacheWriteTokens) || 0, cr = Number(cache.cacheReadTokens) || 0;
  const usd = (inputTokens * p.inputUsdPerM + outputTokens * p.outputUsdPerM
    + cw * p.inputUsdPerM * (Number(prices.cacheWriteMultiplier) || 1.25) + cr * p.inputUsdPerM * (Number(prices.cacheReadMultiplier) || 0.1)) / 1e6;
  return { usd, inr: usd * Number(prices.usdInr), priceKnown: p.priceKnown };
}

function createSpend(o = {}) {
  const dir = o.dir || dataDir('api-spend', 'API_SPEND_DIR');
  const notesFile = o.notesFile || path.join(dir, 'notes.jsonl');
  const pricesFile = o.pricesFile || process.env.API_PRICES_FILE || path.join(ROOT, 'config', 'api-prices.json');
  const budgetInr = Number(o.budgetInr) > 0 ? Number(o.budgetInr) : BUDGET_INR;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const log = o.log || ((m) => console.warn(m));
  const fileOf = (ym) => path.join(dir, `${ym}.jsonl`);

  /** rows of one IST month. Missing file → []. Unreadable file or a corrupt line → throws (callers fail closed). */
  function readMonth(ym) {
    let text;
    try { text = fs.readFileSync(fileOf(ym), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const rows = [];
    text.split('\n').forEach((l, i) => {
      if (!l.trim()) return;
      let r; try { r = JSON.parse(l); } catch (_) { throw new Error(`api-spend ledger ${ym}.jsonl line ${i + 1} is corrupt`); }
      if (!r || !(Number(r.inr) >= 0)) throw new Error(`api-spend ledger ${ym}.jsonl line ${i + 1} has no ₹ value`);
      rows.push(r);
    });
    return rows;
  }

  function record(provider, model, inputTokens, outputTokens, opts = {}) {
    if (!PROVIDERS.includes(provider)) throw new Error(`api-spend: provider "${provider}" is not allowed (owner rule: Claude + OpenAI only)`);
    const inT = Math.max(0, Math.round(Number(inputTokens) || 0)), outT = Math.max(0, Math.round(Number(outputTokens) || 0));
    const cache = { cacheWriteTokens: Math.max(0, Number(opts.cacheWriteTokens) || 0), cacheReadTokens: Math.max(0, Number(opts.cacheReadTokens) || 0) };
    const prices = loadPrices(pricesFile);
    const c = costOf(prices, provider, model, inT, outT, cache);
    const t = now();
    const row = {
      at: new Date(t).toISOString(), provider, model: String(model || ''), inputTokens: inT, outputTokens: outT,
      ...(cache.cacheWriteTokens ? { cacheWriteTokens: cache.cacheWriteTokens } : {}), ...(cache.cacheReadTokens ? { cacheReadTokens: cache.cacheReadTokens } : {}),
      usd: Math.round(c.usd * 1e6) / 1e6, inr: Math.round(c.inr * 1e4) / 1e4, usdInr: Number(prices.usdInr),
      priceKnown: c.priceKnown, priceEvidence: prices.evidence || 'Estimated', pricesAsOf: prices.pricesAsOf || null,
      priority: PRIORITIES.includes(opts.priority) ? opts.priority : null, purpose: opts.purpose ? String(opts.purpose).slice(0, 80) : null,
      tokensEstimated: opts.estimated === true,
    };
    const file = fileOf(istMonth(t));
    withLock(file, () => { fs.appendFileSync(file, JSON.stringify(row) + '\n'); });
    return row;
  }

  function summary() {
    const t = now(), ym = istMonth(t), today = istDate(t);
    const rows = readMonth(ym);
    const sum = (rs) => rs.reduce((a, r) => a + Number(r.inr), 0);
    const monthInr = sum(rows), todayRows = rows.filter((r) => istDate(Date.parse(r.at)) === today);
    const elapsed = Number(today.slice(8, 10)), dim = daysInMonth(ym);
    const forecastInr = (monthInr / elapsed) * dim;
    const pct = (monthInr / budgetInr) * 100;
    const byModel = {};
    for (const r of rows) { const k = `${r.provider}/${r.model}`; byModel[k] = byModel[k] || { calls: 0, inr: 0 }; byModel[k].calls++; byModel[k].inr += Number(r.inr); }
    for (const k of Object.keys(byModel)) byModel[k].inr = r2(byModel[k].inr);
    return {
      ok: true, month: ym, today, budgetInr,
      todayInr: r2(sum(todayRows)), todayCalls: todayRows.length,
      monthInr: r2(monthInr), monthCalls: rows.length, pct: r2(pct),
      forecastInr: r2(forecastInr), forecastPct: r2((forecastInr / budgetInr) * 100), elapsedDays: elapsed, daysInMonth: dim,
      level: levelOf(pct), byModel, file: path.relative(ROOT, fileOf(ym)).replace(/\\/g, '/'),
      evidence: 'Estimated (token counts from the provider response; ₹ from config/api-prices.json, Estimated prices)',
    };
  }

  const levelOf = (pct) => (pct >= 100 ? '100' : pct >= 90 ? '90' : pct >= 70 ? '70' : 'ok');

  /** one note per (month, level), never repeated; returned rows feed DAILY-REPORT and GET /api/api-spend */
  function readNotes() {
    try { return fs.readFileSync(notesFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  function note(s) {
    if (s.level === 'ok') return null;
    if (readNotes().some((n) => n.month === s.month && n.level === s.level)) return null;
    const priority = s.level === '70' ? 'P4' : 'P2';
    const text = s.level === '70' ? `API spend ${s.pct}% of ₹${s.budgetInr} this month (₹${s.monthInr}) — 70% note`
      : s.level === '90' ? `API spend ${s.pct}% of ₹${s.budgetInr} — only P0/P1 may use paid AI until next month`
        : `API spend ${s.pct}% of ₹${s.budgetInr} — paid AI calls STOPPED until next month`;
    const n = { at: new Date(now()).toISOString(), month: s.month, level: s.level, priority, pct: s.pct, monthInr: s.monthInr, text };
    fs.mkdirSync(path.dirname(notesFile), { recursive: true });
    withLock(notesFile, () => fs.appendFileSync(notesFile, JSON.stringify(n) + '\n'));
    log(`[api-spend] ${priority} ${text}`);
    return n;
  }

  function guard(priority) {
    try {
      if (!PRIORITIES.includes(priority)) return { allowed: false, level: null, reason: `BAD_PRIORITY "${priority}" — fail-closed, no paid call` };
      loadPrices(pricesFile);   // a broken price table must stop paid calls too (their cost could not be counted)
      const s = summary();
      try { note(s); } catch (e) { log(`[api-spend] note not written: ${e.message}`); }
      const base = { level: s.level, pct: s.pct, monthInr: s.monthInr, budgetInr: s.budgetInr };
      if (s.level === '100') return { allowed: false, ...base, reason: `month spend ₹${s.monthInr} ≥ 100% of ₹${s.budgetInr} — no paid calls until next month` };
      if (s.level === '90') {
        const hi = priority === 'P0' || priority === 'P1';
        return { allowed: hi, ...base, reason: hi ? `≥ 90% of budget — ${priority} still allowed` : `≥ 90% of budget — only P0/P1 may use paid AI (${priority} refused)` };
      }
      return { allowed: true, ...base, reason: s.level === '70' ? '≥ 70% of budget — allowed, P4 note written' : 'under 70% of budget' };
    } catch (e) {
      return { allowed: false, level: null, reason: `guard error — fail-closed: ${String(e.message || e).slice(0, 160)}` };
    }
  }

  return { record, guard, summary, readMonth, readNotes, dir, notesFile, pricesFile, budgetInr };
}

let _default = null;
const def = () => (_default = _default || createSpend());

/** GET /api/api-spend — read only. */
function mount(app, spend) {
  app.get('/api/api-spend', (_req, res) => {
    const S = spend || def();
    try { res.json({ ...S.summary(), notes: S.readNotes().slice(-10).reverse() }); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200), note: 'ledger unreadable → the guard refuses every paid call (fail-closed)' }); }
  });
}

module.exports = {
  createSpend, mount, loadPrices, priceOf, costOf, baseModel, istMonth, daysInMonth, BUDGET_INR, PROVIDERS,
  record: (...a) => def().record(...a), guard: (...a) => def().guard(...a), summary: () => def().summary(),
  _resetDefault: () => { _default = null; },
};
