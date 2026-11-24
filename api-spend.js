'use strict';
/**
 * api-spend — the paid AI API ledger + (reference) spend guard (T15; TEAM-PROTOCOL §5).
 * Docs: docs/241-API-SPEND.md.
 *
 *   record(provider, model, inputTokens, outputTokens, opts?) → the ledger row (₹ list-price from config/api-prices.json),
 *        appended to data/api-spend/<YYYY-MM>.jsonl (IST month) under a safe-write lock.
 *   guard(priority) → { allowed, level:'ok'|'70'|'90'|'100', reason, pct, monthInr, budgetInr }
 *        2026-11-03 (fixed ₹499/mo plan, owner): the DEFAULT live-bot instance is on a FLAT monthly plan,
 *        not pay-per-use, so the metered ₹4,500 cap is REMOVED — guard returns allowed:true (level 'ok')
 *        regardless of monthInr; spend is still logged for transparency. capEnabled is false by default;
 *        set env API_SPEND_FIXED_PLAN=0 to restore the metered cap, or pass an explicit budgetInr to keep it:
 *        < 70 %  ok    → every priority allowed
 *        ≥ 70 %  '70'  → allowed; a P4 note is written once per month
 *        ≥ 90 %  '90'  → only P0 / P1 allowed; a P2 note once per month
 *        ≥ 100 % '100' → nothing allowed until the next IST month; a P2 note once per month
 *        FAIL-CLOSED: an unreadable ledger, a corrupt line, a bad priority or any error → allowed:false.
 *   summary() → today / month / reference ₹ (list-price estimate) / forecast (month-to-date ÷ elapsed days × days in month).
 *
 * Owner rules: Claude + OpenAI only (any other provider throws). The ₹ number is a REFERENCE (list-price estimate),
 * NOT a bill — the owner pays a flat ₹499/month AI plan. Keys are never read here: this file only counts tokens.
 * Prices: config/api-prices.json, each model with sourceUrl + checkedAt + status (verified on the official page, T66).
 *   ₹ uses the USDINR of the call day (createRateResolver) and the row says usdInr / rateSource / rateDate / estimated.
 *   dailyReportLine(at) → "AI ખર્ચ: આજે ₹X · મહિને ₹Y / ₹4,500 (Z%) · key: none|Claude|OpenAI|Claude+OpenAI".
 */
const fs = require('fs');
const path = require('path');
const { withLock } = require('./safe-write.js');
const { dataDir, dataPath, ROOT } = require('./data-paths.js');

const BUDGET_INR = 4500;   // reference denominator only — NOT an enforced cap since 2026-11-03 (see FIXED_PLAN).
/* Owner decision 2026-11-03: the owner is on a FIXED ₹499/month AI plan (flat), not
   pay-per-use, so the metered ₹4,500/month CAP is REMOVED. Paid AI calls are no longer
   blocked at 70/90/100 % of ₹4,500. The ledger still records list-price spend for
   transparency (see summary / dailyReportLine "reference" wording). Set
   API_SPEND_FIXED_PLAN=0 to restore the metered cap. */
const FIXED_PLAN = process.env.API_SPEND_FIXED_PLAN !== '0';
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

/* T66: a model row is { inputPerM, outputPerM, cacheWritePerM?, cacheReadPerM?, longPrompt?, status, sourceUrl, checkedAt }.
   The T15 names inputUsdPerM / outputUsdPerM are still read so an older table keeps working. */
const inOf = (x) => Number(x.inputPerM ?? x.inputUsdPerM);
const outOf = (x) => Number(x.outputPerM ?? x.outputUsdPerM);

/** price of one model: exact, then without the date suffix; unknown → the provider's most expensive (priceKnown:false).
    priceVerified is true only for a row whose status is 'verified' (read on the provider's official page). */
function priceOf(prices, provider, model) {
  const table = (prices.models || {})[provider] || {};
  const m = String(model || '').toLowerCase();
  const hit = table[m] || table[baseModel(m)];
  if (hit) {
    return { inputUsdPerM: inOf(hit), outputUsdPerM: outOf(hit), cacheWritePerM: hit.cacheWritePerM, cacheReadPerM: hit.cacheReadPerM,
      longPrompt: hit.longPrompt || null, priceKnown: true, priceVerified: hit.status === 'verified', checkedAt: hit.checkedAt || null };
  }
  const all = Object.values(table);
  if (!all.length) throw new Error(`api-prices.json has no ${provider} prices`);
  return { inputUsdPerM: Math.max(...all.map(inOf)), outputUsdPerM: Math.max(...all.map(outOf)), longPrompt: null, priceKnown: false, priceVerified: false, checkedAt: null };
}

/** ₹ and $ of one call. Cache tokens (Anthropic usage.cache_creation_input_tokens / cache_read_input_tokens) are priced
    at the model's own cacheWritePerM / cacheReadPerM when the table has them (Opus 5.5 / Sonnet 5.5 read at 0.05×),
    else at the table multipliers (1.25× / 0.1× of input). A model with a longPrompt tier (Haiku 5.5) pays the tier's
    prices for the whole request when input + cache tokens exceed overTokens. usdInr: the call's rate (default: table). */
function costOf(prices, provider, model, inputTokens, outputTokens, cache = {}, usdInr) {
  let p = priceOf(prices, provider, model);
  const cw = Number(cache.cacheWriteTokens) || 0, cr = Number(cache.cacheReadTokens) || 0;
  const lp = p.longPrompt;
  if (lp && inputTokens + cw + cr > Number(lp.overTokens)) {
    p = { ...p, inputUsdPerM: inOf(lp), outputUsdPerM: outOf(lp), cacheWritePerM: lp.cacheWritePerM, cacheReadPerM: lp.cacheReadPerM };
  }
  const cwPer = Number(p.cacheWritePerM) > 0 ? Number(p.cacheWritePerM) : p.inputUsdPerM * (Number(prices.cacheWriteMultiplier) || 1.25);
  const crPer = Number(p.cacheReadPerM) > 0 ? Number(p.cacheReadPerM) : p.inputUsdPerM * (Number(prices.cacheReadMultiplier) || 0.1);
  const usd = (inputTokens * p.inputUsdPerM + outputTokens * p.outputUsdPerM + cw * cwPer + cr * crPer) / 1e6;
  const rate = Number(usdInr) > 0 ? Number(usdInr) : Number(prices.usdInr);
  return { usd, inr: usd * rate, priceKnown: p.priceKnown, priceVerified: p.priceVerified, checkedAt: p.checkedAt };
}

/**
 * T66 — USD→INR for a call made at time t (IST day). Order:
 *   1. the bot's own USDINR series: data/outlook/cache/usdinr.json (Yahoo INR=X, interval 1d) — the latest daily
 *      close dated on or before the IST day. estimated:false when that close is ≤ maxAgeDays old, else true (stale).
 *   2. the last rate this ledger used (<ledger dir>/usdinr-last.json) — estimated:true.
 *   3. config/api-prices.json usdInr — estimated:true.
 * The RBI reference-rate archive is not scraped: it is an ASP.NET postback form with no rate on the page (checked
 * 2026-10-12). Returns { usdInr, rateSource, rateDate, estimated }. Never throws for a missing/broken series (that is
 * what the fallbacks are for); every fallback is logged.
 */
function createRateResolver(o = {}) {
  const seriesFile = o.seriesFile || path.join(o.outlookDir || dataDir('outlook', 'OUTLOOK_DIR'), 'cache', 'usdinr.json');
  const stateFile = o.stateFile;
  const maxAgeDays = Number(o.maxAgeDays) > 0 ? Number(o.maxAgeDays) : 5;
  const log = o.log || ((m) => console.warn(m));
  const safe = require('./safe-write');
  let memo = null;   // { mtimeMs, bars } — the series file is ~350 KB; parse it once per change, not once per call

  function seriesBars() {
    let st;
    try { st = fs.statSync(seriesFile); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (memo && memo.mtimeMs === st.mtimeMs) return memo.bars;
    const j = safe.readJsonSync(seriesFile);
    const bars = (j && Array.isArray(j.bars) ? j.bars : []).filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.d) && Number(b.c) > 0);
    memo = { mtimeMs: st.mtimeMs, bars };
    return bars;
  }
  function lastKnown() {
    if (!stateFile) return null;
    const j = safe.readJsonSync(stateFile, { fallback: null });
    return j && Number(j.usdInr) > 0 ? j : null;
  }
  function remember(r) {
    if (!stateFile) return;
    try {
      const old = lastKnown();
      if (old && old.usdInr === r.usdInr && old.rateDate === r.rateDate) return;
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      safe.writeJsonSync(stateFile, { usdInr: r.usdInr, rateDate: r.rateDate, rateSource: r.rateSource, savedAt: new Date().toISOString() });
    } catch (e) { log(`[api-spend] last-known USDINR not saved: ${e.message}`); }
  }

  function resolve(t, prices) {
    const day = istDate(t);
    try {
      const bars = seriesBars();
      const usable = (bars || []).filter((b) => b.d <= day);
      if (usable.length) {
        const b = usable[usable.length - 1];
        const ageDays = Math.round((Date.parse(day) - Date.parse(b.d)) / 864e5);
        const r = { usdInr: Math.round(Number(b.c) * 1e4) / 1e4, rateSource: 'outlook-cache USDINR (Yahoo INR=X daily close)', rateDate: b.d, estimated: ageDays > maxAgeDays };
        if (r.estimated) log(`[api-spend] USDINR close ${b.d} is ${ageDays} days old — rate marked estimated`);
        remember(r);
        return r;
      }
      log(`[api-spend] no USDINR close on or before ${day} in ${seriesFile} — using a fallback rate`);
    } catch (e) { log(`[api-spend] USDINR series unreadable (${e.message}) — using a fallback rate`); }
    let lk = null;
    try { lk = lastKnown(); } catch (e) { log(`[api-spend] last-known USDINR unreadable: ${e.message}`); }
    if (lk) return { usdInr: Number(lk.usdInr), rateSource: `last-known (${lk.rateSource || 'unknown source'})`, rateDate: lk.rateDate || null, estimated: true };
    return { usdInr: Number(prices.usdInr), rateSource: 'config/api-prices.json usdInr', rateDate: prices.usdInrAsOf || null, estimated: true };
  }
  return { resolve, seriesFile, stateFile };
}

/* T66 — which paid-AI keys are present, as BOOLEANS reported by the modules that own them. This file never reads a
   key or .env. Claude: claude-ai.js aiAvailable().keyPresent. OpenAI: no module in the bot reports an OpenAI key
   (there is no OpenAI call site), so it is false until such a module exists. */
function keyStatus(log = (m) => console.warn(m)) {
  let claude = null;
  try { claude = require('./claude-ai.js').aiAvailable().keyPresent === true; }
  catch (e) { log(`[api-spend] claude-ai key status unavailable: ${e.message}`); }
  return { claude, openai: require('./openai-stock-report.js').available() };
}
const keyLabel = (k) => (k.claude === null ? 'unknown' : [k.claude && 'Claude', k.openai && 'OpenAI'].filter(Boolean).join('+') || 'none');
const inrFmt = (x) => '₹' + Number(x).toLocaleString('en-IN', { maximumFractionDigits: 2 });

function createSpend(o = {}) {
  const dir = o.dir || dataDir('api-spend', 'API_SPEND_DIR');
  const notesFile = o.notesFile || path.join(dir, 'notes.jsonl');
  const pricesFile = o.pricesFile || process.env.API_PRICES_FILE || path.join(ROOT, 'config', 'api-prices.json');
  const hasExplicitBudget = Number(o.budgetInr) > 0;
  const budgetInr = hasExplicitBudget ? Number(o.budgetInr) : BUDGET_INR;
  /* 2026-11-03 fixed-plan: the cap only blocks paid calls when an instance passes an explicit
     budgetInr (tests / future metered instances). The DEFAULT live bot is on the owner's flat
     ₹499/month AI plan, so capEnabled=false → guard/reserve never block on the ₹ cap. */
  const capEnabled = hasExplicitBudget ? true : !FIXED_PLAN;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const log = o.log || ((m) => console.warn(m));
  const fileOf = (ym) => path.join(dir, `${ym}.jsonl`);
  const reservationsFile = path.join(dir, 'reservations.json');
  const budgetLock = path.join(dir, 'budget');
  function reservations() {
    const value = require('./safe-write').readJsonSync(reservationsFile, { fallback: {} });
    if (!value || Array.isArray(value) || typeof value !== 'object' || Object.values(value).some(r => !r || !Number.isFinite(r.usd) || r.usd < 0 || !Number.isFinite(r.inr) || r.inr < 0 || !Number.isFinite(Date.parse(r.at)))) throw new Error('invalid API spend reservations');
    return value;
  }
  const rates = createRateResolver({ outlookDir: o.outlookDir, seriesFile: o.rateSeriesFile, stateFile: o.rateStateFile || path.join(dir, 'usdinr-last.json'), log });
  const keys = typeof o.keys === 'function' ? o.keys : () => keyStatus(log);

  /** rows of one IST month. Missing file → []. Unreadable file or a corrupt line → throws (callers fail closed). */
  function readMonth(ym) {
    let text;
    try { text = fs.readFileSync(fileOf(ym), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const rows = [];
    text.split('\n').forEach((l, i) => {
      if (!l.trim()) return;
      let r; try { r = JSON.parse(l); } catch (_) { throw new Error(`api-spend ledger ${ym}.jsonl line ${i + 1} is corrupt`); }
      if (!r || !Number.isFinite(Number(r.inr)) || !(Number(r.inr) >= 0)) throw new Error(`api-spend ledger ${ym}.jsonl line ${i + 1} has no ₹ value`);
      if (r.purpose === 'stock-report' && (typeof r.usd !== 'number' || !Number.isFinite(r.usd) || r.usd < 0)) throw new Error(`api-spend ledger ${ym}.jsonl line ${i + 1} has invalid report USD cost`);
      rows.push(r);
    });
    return rows;
  }

  function record(provider, model, inputTokens, outputTokens, opts = {}) {
    if (!PROVIDERS.includes(provider)) throw new Error(`api-spend: provider "${provider}" is not allowed (owner rule: Claude + OpenAI only)`);
    const inT = Math.max(0, Math.round(Number(inputTokens) || 0)), outT = Math.max(0, Math.round(Number(outputTokens) || 0));
    const cache = { cacheWriteTokens: Math.max(0, Number(opts.cacheWriteTokens) || 0), cacheReadTokens: Math.max(0, Number(opts.cacheReadTokens) || 0) };
    const prices = loadPrices(pricesFile);
    // A bounded request that crosses midnight is charged to its reservation day;
    // otherwise the daily cap could lose its hold during reconciliation.
    const held = opts.reservationId ? reservations()[opts.reservationId] : null;
    const t = held ? Date.parse(held.at) : now();
    const rate = rates.resolve(t, prices);
    const c = costOf(prices, provider, model, inT, outT, cache, rate.usdInr);
    const row = {
      at: new Date(t).toISOString(), provider, model: String(model || ''), inputTokens: inT, outputTokens: outT,
      ...(cache.cacheWriteTokens ? { cacheWriteTokens: cache.cacheWriteTokens } : {}), ...(cache.cacheReadTokens ? { cacheReadTokens: cache.cacheReadTokens } : {}),
      usd: Math.round(c.usd * 1e6) / 1e6, inr: Math.round(c.inr * 1e4) / 1e4,
      usdInr: rate.usdInr, rateSource: rate.rateSource, rateDate: rate.rateDate, estimated: rate.estimated,
      priceKnown: c.priceKnown, priceVerified: c.priceVerified, priceCheckedAt: c.checkedAt,
      priceEvidence: c.priceVerified ? 'Verified' : c.priceKnown ? 'Unverified' : 'Unknown model', pricesAsOf: prices.pricesAsOf || null,
      priority: PRIORITIES.includes(opts.priority) ? opts.priority : null, purpose: opts.purpose ? String(opts.purpose).slice(0, 80) : null,
      tokensEstimated: opts.estimated === true,
      ...(opts.reservationId ? { reservationId: String(opts.reservationId) } : {}),
      ...(held ? { completedAt: new Date(now()).toISOString() } : {}),
    };
    const file = fileOf(istMonth(t));
    const recorded = withLock(budgetLock, () => {
      const prior = opts.reservationId && readMonth(istMonth(t)).find(r => r.reservationId === opts.reservationId);
      if (!prior) fs.appendFileSync(file, JSON.stringify(row) + '\n');
      if (opts.reservationId) {
        const rs = reservations(); delete rs[opts.reservationId];
        require('./safe-write').writeJsonSync(reservationsFile, rs);
      }
      return prior || row;
    });
    return recorded;
  }

  function summary(at) {
    const t = at == null ? now() : (at instanceof Date ? at.getTime() : Number(at)), ym = istMonth(t), today = istDate(t);
    const rows = readMonth(ym);
    const sum = (rs) => rs.reduce((a, r) => a + Number(r.inr), 0);
    // An unknown request remains reserved across restart. A recorded reservation is
    // excluded even if a crash occurred between ledger append and reserve removal.
    const ids = new Set(rows.map(r => r.reservationId).filter(Boolean));
    const held = Object.entries(reservations()).filter(([id,r]) => !ids.has(id) && istMonth(Date.parse(r.at)) === ym).map(([,r]) => r);
    const reservedInr = sum(held), monthInr = sum(rows) + reservedInr, todayRows = rows.filter((r) => istDate(Date.parse(r.at)) === today);
    const elapsed = Number(today.slice(8, 10)), dim = daysInMonth(ym);
    const forecastInr = (monthInr / elapsed) * dim;
    const pct = (monthInr / budgetInr) * 100;
    const byModel = {};
    for (const r of rows) { const k = `${r.provider}/${r.model}`; byModel[k] = byModel[k] || { calls: 0, inr: 0 }; byModel[k].calls++; byModel[k].inr += Number(r.inr); }
    for (const k of Object.keys(byModel)) byModel[k].inr = r2(byModel[k].inr);
    return {
      ok: true, month: ym, today, budgetInr, capEnabled,
      todayInr: r2(sum(todayRows)), todayCalls: todayRows.length,
      monthInr: r2(monthInr), monthCalls: rows.length, pct: r2(pct),
      recordedMonthInr: r2(sum(rows)), reservedInr: r2(reservedInr),
      forecastInr: r2(forecastInr), forecastPct: r2((forecastInr / budgetInr) * 100), elapsedDays: elapsed, daysInMonth: dim,
      level: levelOf(pct), byModel, file: path.relative(ROOT, fileOf(ym)).replace(/\\/g, '/'),
      evidence: 'token counts from the provider response × list price from config/api-prices.json (each row says priceVerified) × USDINR of the call day (each row says rateSource / estimated)',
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
      /* fixed-plan (owner ₹499/mo): the metered ₹ cap does not block paid calls.
         Spend is still recorded in the ledger; only the threshold enforcement is off. */
      if (!capEnabled) return { allowed: true, level: 'ok', pct: s.pct, monthInr: s.monthInr, budgetInr: s.budgetInr, reason: `fixed-plan — no monthly cap enforced (owner ₹499/mo); spend still logged (${s.monthInr} inr this month)` };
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

  /** Atomically reserve the maximum cost BEFORE a paid request. Shared guards
      include reservations, so a report cannot hide its in-flight monthly cost. */
  function reserve({ id, usd, purpose, priority = 'P3', dailyCapUsd = 5 }) {
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(id || '') || !(usd > 0) || !Number.isFinite(usd)) throw new Error('invalid reservation');
    return withLock(budgetLock, () => {
      const rs = reservations();
      if (rs[id]) return { allowed: false, reason: 'RESERVATION_ALREADY_EXISTS' };
      const g = guard(priority);
      if (!g.allowed) return g;
      const t = now(), day = istDate(t), rows = readMonth(istMonth(t));
      if(rows.some(r=>r.reservationId===id))return {allowed:false,reason:'RESERVATION_ALREADY_RECORDED'};
      const recordedIds = new Set(rows.map(r => r.reservationId).filter(Boolean));
      const dailyUsed = rows.filter(r => r.purpose === purpose && istDate(Date.parse(r.at)) === day).reduce((s,r) => s + Number(r.usd || 0),0)
        + Object.entries(rs).filter(([rid,r]) => !recordedIds.has(rid) && r.purpose === purpose && istDate(Date.parse(r.at)) === day).reduce((s,[,r]) => s+r.usd,0);
      if (dailyUsed + usd > dailyCapUsd + 1e-9) return { allowed:false, reason:'DAILY_USD_CAP', dailyUsed, dailyCapUsd };
      const rate = rates.resolve(t, loadPrices(pricesFile)), inr = usd * rate.usdInr;
      if (capEnabled) {
        const ceiling = ['P0','P1'].includes(priority) ? budgetInr : budgetInr * .9;
        if (g.monthInr + inr > ceiling) return { allowed:false, reason:'MONTHLY_RESERVATION_CAP' };
      }
      rs[id] = { at:new Date(t).toISOString(), usd, inr, purpose, priority, status:'RESERVED' };
      require('./safe-write').writeJsonSync(reservationsFile, rs);
      return { allowed:true, id, usd, inr, dailyUsed };
    });
  }
  function release(id) {
    return withLock(budgetLock, () => { const rs=reservations(); delete rs[id]; require('./safe-write').writeJsonSync(reservationsFile,rs); });
  }
  function markUnknown(id) {
    return withLock(budgetLock, () => { const rs=reservations(); if(rs[id]) { rs[id].status='UNKNOWN_COST'; require('./safe-write').writeJsonSync(reservationsFile,rs); } });
  }

  /** T66 — one Gujarati line for DAILY-REPORT:
      "AI ખર્ચ: આજે ₹X · મહિને ₹Y / ₹4,500 (Z%) · key: none|Claude|OpenAI|Claude+OpenAI" (key = presence only).
      An unreadable ledger is said so, never shown as ₹0. */
  function dailyReportLine(at) {
    const k = keyLabel(keys());
    let s;
    try { s = summary(at); }
    catch (e) { return `AI ખર્ચ: ledger વંચાતું નથી (${String(e.message || e).slice(0, 80)}) — paid AI બંધ (fail-closed) · key: ${k}`; }
    return `AI ખર્ચ: આજે ${inrFmt(s.todayInr)} · મહિને ${inrFmt(s.monthInr)} (reference, list-price · fixed ₹499/mo plan — no per-use cap) · key: ${k}`;
  }

  return { record, guard, summary, dailyReportLine, readMonth, readNotes, rates, dir, notesFile, pricesFile, budgetInr, reserve, release, markUnknown, reservations };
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
  createSpend, mount, loadPrices, priceOf, costOf, baseModel, istMonth, daysInMonth, BUDGET_INR, PROVIDERS, createRateResolver, keyStatus,
  record: (...a) => def().record(...a), guard: (...a) => def().guard(...a), summary: () => def().summary(), dailyReportLine: (at) => def().dailyReportLine(at),
  _resetDefault: () => { _default = null; },
};
