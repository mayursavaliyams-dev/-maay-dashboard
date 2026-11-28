'use strict';
/**
 * bot-auditor — nightly AI health/log audit in simple Gujarati (owner plan 2026-11-09, item #3).
 *
 * HOW IT WORKS
 *   1. COLLECT (read-only, 0 broker calls): new server.log lines since the last audit (byte offset kept in
 *      state; first run = last 30,000 lines), grouped into error SIGNATURES with counts (numbers masked so
 *      "429 at 10:01" and "429 at 10:05" are one signature); boots in boot-reasons.jsonl since last audit;
 *      watchdog lines; /healthz; news-ai status; daily-research log tail.
 *   2. ASK the model ONCE with that compact evidence (never the raw log) → JSON
 *      {items:[{level:RED|AMBER|GREEN, title_gu, detail_gu, count, signature}], nextStep_gu}.
 *   3. VALIDATE: every item must quote a signature that exists in the evidence (else dropped, counted),
 *      count is taken from OUR tally (model number ignored), level must be RED/AMBER/GREEN.
 *   4. SAVE data/bot-audit/YYYY-MM-DD.json (never deleted) and serve on /api/bot-audit/*.
 *   No model? → the same evidence is still saved with status AI_UNAVAILABLE (counts are facts on their own).
 *
 * WHAT IT IS NOT: it never restarts, edits, deletes or calls a broker. Advice only.
 */
const fs = require('fs');
const path = require('path');
/* Gujarati prose needs a stronger model than haiku (measured 2026-11-09: haiku Gujarati was garbled). Once-a-day /
   low-volume calls, fixed-price plan. Override with AI_GU_MODEL. */
const GU_MODEL = process.env.AI_GU_MODEL || 'claude-sonnet-5-5';   // 2026-11-09: sonnet-4-6 long Gujarati garbled; gateway lists sonnet-5-5
const GU_RX = /[઀-૿]/;
/* every item line and the next step must carry Gujarati script */
const isGujarati = (ai) => !!ai && (ai.items || []).every((i) => GU_RX.test(String(i.title_gu || '') + String(i.detail_gu || '')))
  && (!ai.nextStep_gu || GU_RX.test(ai.nextStep_gu));

const MAX_SIGS = 40;
const ERR_RX = /error|failed|failure|exception|ECONN|ETIMEDOUT|timeout|too many requests|refus|crash|unhandled|cannot|not defined|EADDRINUSE/i;
const NOISE_RX = /orders? refuses|order capability: refuses|untraded leg refused/i; /* by-design safety banners, not faults */

function istDay(ms) { return new Date(ms + 330 * 60000).toISOString().slice(0, 10); }
function signatureOf(line) {
  return String(line).replace(/\x1b\[[0-9;]*m/g, '').replace(/[0-9a-f]{8,}/gi, 'H').replace(/\d+(\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** Pure: lines → [{signature, count, example}] sorted by count. */
function groupErrors(lines) {
  const m = new Map();
  for (const raw of lines) {
    const line = String(raw || '');
    if (!ERR_RX.test(line) || NOISE_RX.test(line)) continue;
    const sig = signatureOf(line);
    if (!sig) continue;
    const e = m.get(sig) || { signature: sig, count: 0, example: line.trim().slice(0, 240) };
    e.count++; m.set(sig, e);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

function create(deps = {}) {
  const root = deps.root || __dirname;
  const logDir = deps.logDir || path.join(root, 'data', 'logs');
  const outDir = deps.outDir || path.join(root, 'data', 'bot-audit');
  const stateFile = path.join(outDir, 'state.json');
  const now = deps.now || (() => Date.now());
  const ask = deps.ask || ((o) => require('./claude-ai').ask(o));
  const aiAvailable = deps.aiAvailable || (() => require('./claude-ai').aiAvailable());
  const getJson = deps.getJson || (async () => null);
  let running = false;

  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
  const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp-' + process.pid; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, f); };

  function readNewLog(state) {
    const f = path.join(logDir, 'server.log');
    let size = 0; try { size = fs.statSync(f).size; } catch (_) { return { lines: [], from: null, to: null, note: 'server.log missing' }; }
    let from = Number(state.logOffset);
    let note = null;
    if (!Number.isFinite(from) || from < 0 || from > size) { from = Math.max(0, size - 6e6); note = from > 0 ? 'first audit or log rotated — read the last ~6 MB' : null; }
    const len = Math.min(size - from, 12e6);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(f, 'r'); try { fs.readSync(fd, buf, 0, len, from); } finally { fs.closeSync(fd); }
    let lines = buf.toString('utf8').split(/\r?\n/);
    if (note) lines = lines.slice(-30000);
    return { lines, from, to: from + len, note };
  }
  function readJsonl(name, sinceMs) {
    try {
      return fs.readFileSync(path.join(logDir, name), 'utf8').split(/\r?\n/).filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
        .filter((x) => x && (!sinceMs || Date.parse(x.at) > sinceMs));
    } catch (_) { return []; }
  }

  async function collect(state) {
    const nowMs = now();
    const since = Date.parse(state.lastAuditAt || '') || nowMs - 86400e3;
    const log = readNewLog(state);
    const errors = groupErrors(log.lines);
    const boots = readJsonl('boot-reasons.jsonl', since).map((b) => ({ at: b.at, startedBy: String(b.startedBy || '').slice(0, 60), clean: b.lastExitHint ? !!b.lastExitHint.clean : null }));
    let watchdog = [];
    try { watchdog = fs.readFileSync(path.join(logDir, 'watchdog.log'), 'utf8').split(/\r?\n/).filter(Boolean).slice(-200)
      .filter((l) => { const t = Date.parse(l.slice(0, 19).replace(' ', 'T') + '+05:30'); return Number.isFinite(t) && t > since; }).slice(-10); } catch (_) { watchdog = []; }
    let research = [];
    try { research = fs.readFileSync(path.join(root, 'data', 'daily-research-log.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).slice(-3).map((l) => JSON.parse(l)); } catch (_) { research = []; }
    const [health, newsAi, aiKey] = await Promise.all([getJson('/healthz').catch(() => null), getJson('/api/news-ai/status').catch(() => null), getJson('/api/claude-status').catch(() => null)]);
    return {
      window: { since: new Date(since).toISOString(), until: new Date(nowMs).toISOString(), logBytes: log.to != null ? log.to - log.from : 0, logNote: log.note },
      errorLinesTotal: errors.reduce((s, e) => s + e.count, 0), signatures: errors.length, errors: errors.slice(0, MAX_SIGS),
      boots: { count: boots.length, list: boots.slice(-10) }, watchdog,
      health: health ? { status: health.status, bootId: health.bootId, uptimeSec: health.uptimeSec } : { status: 'NO_ANSWER' },
      newsAi: newsAi ? { lastResult: newsAi.lastResult, totalTagged: newsAi.totalTagged } : null,
      /* only the LATEST daily-research run is current; earlier lines are history already superseded by a later run */
      dailyResearchLatest: research.length ? { day: research[research.length - 1].day, status: research[research.length - 1].status, note: String(research[research.length - 1].note || '').slice(0, 100) } : null,
      dailyResearchHistory_superseded: research.slice(0, -1).map((r) => ({ day: r.day, status: r.status })),
      aiKeyNow: aiKey ? { enabled: !!aiKey.enabled, hasApiKey: !!aiKey.hasApiKey } : null,
      _logTo: log.to,
    };
  }

  const SYSTEM = 'You audit a paper-trading bot\'s health evidence. Write for a non-technical owner in SIMPLE GUJARATI script '
    + '(code identifiers stay English). Use ONLY the evidence given; never invent a cause you cannot see. '
    + 'Return ONLY JSON: {"items":[{"level":"RED|AMBER|GREEN","signature":"<copy exactly one signature string from evidence.errors, or \\"\\" for a non-log item>",'
    + '"title_gu":"<=12 words","detail_gu":"<=35 words: what it means and why it matters"}],"nextStep_gu":"<=40 words, the single most useful next action"}. '
    + 'RED = something is broken or never runs; AMBER = degraded / rate-limited / repeated; GREEN = healthy fact worth stating. '
    + 'Max 8 items, most important first. Safety banners about orders being refused are by design, not problems. '
    + 'dailyResearchHistory_superseded is OLD history: never report it as a current problem. Judge the key only from aiKeyNow and dailyResearchLatest; never tell the owner to change the key unless dailyResearchLatest itself says KEY_INVALID. '
    + 'Every title_gu, detail_gu and nextStep_gu MUST be a sentence in GUJARATI SCRIPT. Use everyday spoken Gujarati; only single technical words stay in English (module, error, log, key, API, snapshot, restart) rather than inventing Gujarati coinages. '
    + 'Short, plain sentences. Good style example: title_gu "IV snapshot માં 4 stock બાકી રહ્યા", detail_gu "215 માંથી 211 stock નો IV સાચવાયો, 4 નો નહીં. Trading પર અસર નથી, પણ કાલે ફરી થાય તો તપાસવું." '
    + 'A boot with clean:false right after a start-bot.ps1 launcher start is a planned restart, not a crash, unless watchdog lines show a crash.';

  function validate(raw, ev) {
    const known = new Map(ev.errors.map((e) => [e.signature, e.count]));
    const out = { items: [], dropped: 0, nextStep_gu: null };
    if (!raw || !Array.isArray(raw.items)) return out;
    for (const it of raw.items.slice(0, 8)) {
      const level = ['RED', 'AMBER', 'GREEN'].includes(it && it.level) ? it.level : null;
      const sig = String((it && it.signature) || '');
      if (!level || (sig && !known.has(sig))) { out.dropped++; continue; }
      out.items.push({ level, signature: sig || null, count: sig ? known.get(sig) : null,
        title_gu: String(it.title_gu || '').slice(0, 140), detail_gu: String(it.detail_gu || '').slice(0, 400) });
    }
    out.nextStep_gu = raw.nextStep_gu ? String(raw.nextStep_gu).slice(0, 400) : null;
    return out;
  }
  function parseObj(text) {
    const s = String(text || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch (_) { return null; }
  }

  async function run() {
    if (running) return { ok: false, status: 'BUSY' };
    running = true;
    try {
      const state = readJson(stateFile, {});
      const ev = await collect(state);
      const logTo = ev._logTo; delete ev._logTo;
      const nowMs = now();
      const day = istDay(nowMs);
      const report = { ok: true, day, at: new Date(nowMs).toISOString(), evidence: ev, status: null, ai: null };
      const av = aiAvailable() || {};
      if (av.reason || av.enabled === false || av.keyPresent === false) report.status = 'AI_UNAVAILABLE';
      else {
        let text = null;
        /* Gujarati is required: an answer whose lines carry no Gujarati script is asked again ONCE (2026-11-09 the
           model wrote all-English after being told to keep technical words English); still English → langOk:false */
        const user0 = 'Evidence (JSON):\n' + JSON.stringify(ev).slice(0, 30000);
        let parsed = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const user = attempt ? user0 + '\n\nYour previous answer was in English. Write title_gu, detail_gu and nextStep_gu as GUJARATI-SCRIPT sentences (only single technical words may stay English).' : user0;
          try { text = await ask({ system: SYSTEM, user, maxTokens: 1800, timeoutMs: 90000, priority: 'P3', purpose: 'bot-auditor', model: GU_MODEL }); } catch (_) { text = null; }
          parsed = parseObj(text);
          if (!parsed) break;
          report.ai = validate(parsed, ev);
          report.ai.langOk = isGujarati(report.ai);
          if (report.ai.langOk) break;
        }
        report.status = parsed ? 'DONE' : 'AI_NO_ANSWER';
      }
      /* keep every run of the day: append to that day's file (never overwrite earlier runs) */
      const f = path.join(outDir, day + '.json');
      const prev = readJson(f, { day, runs: [] });
      prev.runs.push(report);
      writeJson(f, prev);
      if (logTo != null) writeJson(stateFile, { ...state, logOffset: logTo, lastAuditAt: report.at });
      return { ...report };
    } finally { running = false; }
  }

  function latest() {
    let days = []; try { days = fs.readdirSync(outDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort(); } catch (_) { days = []; }
    if (!days.length) return { ok: true, report: null, days: [] };
    const d = readJson(path.join(outDir, days[days.length - 1]), { runs: [] });
    return { ok: true, report: d.runs[d.runs.length - 1] || null, days: days.map((x) => x.slice(0, 10)).slice(-30) };
  }
  function day(dayStr) { const d = readJson(path.join(outDir, String(dayStr).slice(0, 10) + '.json'), null); return d ? { ok: true, ...d } : { ok: false, error: 'no audit for that day' }; }
  return { run, latest, day, collect, validate, groupErrors, _outDir: outDir };
}

function mount(app, deps = {}) {
  const M = create(deps);
  app.get('/api/bot-audit/latest', (_q, r) => { try { r.json(M.latest()); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.get('/api/bot-audit/day/:day', (q, r) => { try { r.json(M.day(q.params.day)); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.post('/api/bot-audit/run', async (_q, r) => { try { r.json(await M.run()); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  if (deps.timer !== false) {
    /* once a day at/after 18:30 IST; checks every 5 min, runs at most once per IST day from the timer */
    let lastTimerDay = null;
    const t = setInterval(() => {
      const ist = new Date(Date.now() + 330 * 60000); const hm = ist.getUTCHours() * 100 + ist.getUTCMinutes(); const d = ist.toISOString().slice(0, 10);
      if (hm >= 1830 && lastTimerDay !== d) { lastTimerDay = d; M.run().catch(() => {}); }
    }, 5 * 60000);
    if (t.unref) t.unref();
  }
  return M;
}

module.exports = { isGujarati, create, mount, groupErrors, signatureOf };
