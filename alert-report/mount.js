'use strict';
/**
 * alert-report/mount.js — Alert Report + backtest jobs + improvement tasks (owner 29-11). INFO_ONLY, 0 broker calls.
 *
 *   GET  /api/alert-report/range                 held 1-min data range (backfill cache + one-side study + recorded bars)
 *   POST /api/alert-report/backtest {rule, from, to, symbols?}   start a backtest job (tools/alert-backtest.js, child process)
 *   GET  /api/alert-report/backtest/:id          job status / progress, and the summary when done (no trade list)
 *   GET  /api/alert-report/backtest/:id/trades?offset&limit&side&outcome&h&q   the trade list, paged and filtered
 *   GET  /api/alert-report/jobs                  recent jobs (newest first)
 *   GET  /api/alert-report/improve               improvement tasks from the last research run (tools/improve-research.js)
 *   POST /api/alert-report/research              run the research now (child process)
 * One backtest / research at a time. Results: data/alert-report/bt/<id>.json (+ .progress.json).
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomicSync, readJsonSync } = require('../safe-write');
// Last job-file I/O failure (close / FAILED-status write); kept instead of a silent catch (perf-budget), read by GET /jobs.
let lastIoError = null;
const { spawn } = require('child_process');

module.exports = function mountAlertReport(app, deps = {}) {
  const ROOT = deps.root || path.join(__dirname, '..');
  const DIR = path.join(ROOT, 'data', 'alert-report'), BT = path.join(DIR, 'bt');
  const node = process.execPath;
  let running = null, rangeMemo = null;
  /* the rule / filter names come from the engine itself (owner 30-11 added pullback rules + VWAP / ADX / RSI / RVOL filters) */
  let BTM = null; try { BTM = require(path.join(ROOT, 'tools', 'alert-backtest.js')); } catch (_) { BTM = null; }
  const RULES = BTM ? Object.keys(BTM.RULES) : ['ema3', 'ema5', 'ema15', 'st-ema'];
  const FILTERS = BTM ? Object.keys(BTM.FILTERS) : ['none'];
  // missing -> null (fallback); corrupt (no .bak) -> null, same as before (job file not readable yet).
  const readJson = (f) => { try { return readJsonSync(f, { fallback: null }); } catch (_) { return null; } };

  function range() {
    if (rangeMemo && Date.now() - rangeMemo.at < 10 * 60e3) return rangeMemo.v;
    let v; try { v = require(path.join(ROOT, 'tools', 'alert-backtest.js')).heldRange(); } catch (e) { v = { min: null, max: null, error: e.message }; }
    rangeMemo = { at: Date.now(), v }; return v;
  }
  function start(body) {
    const rule = String(body && body.rule || ''), from = String(body && body.from || ''), to = String(body && body.to || '');
    if (!RULES.includes(rule)) return { code: 400, body: { ok: false, error: 'rule must be one of ' + RULES.join(', ') } };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return { code: 400, body: { ok: false, error: 'from / to = YYYY-MM-DD, from ≤ to' } };
    const syms = Array.isArray(body.symbols) ? body.symbols.map((s) => String(s).toUpperCase()).filter((s) => /^[A-Z0-9&-]{1,20}$/.test(s)).slice(0, 250) : [];
    const filter = body.filter == null || body.filter === '' ? 'none' : String(body.filter);
    if (!FILTERS.includes(filter)) return { code: 400, body: { ok: false, error: 'filter must be one of ' + FILTERS.join(', ') } };
    if (running) return { code: 409, body: { ok: false, error: 'a job is already running (' + running.id + ')', id: running.id } };
    fs.mkdirSync(BT, { recursive: true });
    const id = 'bt' + Date.now().toString(36);
    const out = path.join(BT, id + '.json'), prog = path.join(BT, id + '.progress.json');
    writeFileAtomicSync(prog, JSON.stringify({ status: 'QUEUED', rule, from, to, filter, symbols: syms, at: new Date().toISOString() }));
    const args = [path.join(ROOT, 'tools', 'alert-backtest.js'), '--rule', rule, '--from', from, '--to', to, '--out', out, '--progress', prog];
    if (syms.length) args.push('--symbols', syms.join(','));
    if (filter !== 'none') args.push('--filter', filter);
    const log = fs.openSync(path.join(BT, id + '.log'), 'w');   // the child's stderr / stdout, so a failure has a reason
    const ch = spawn(node, args, { cwd: ROOT, windowsHide: true, stdio: ['ignore', log, log] });
    running = { id, kind: 'backtest', ch };
    ch.on('exit', (code, sig) => {
      running = null; try { fs.closeSync(log); } catch (e) { lastIoError = 'close log: ' + e.message; }
      if (!fs.existsSync(out)) {   // ended without a result: say so instead of leaving RUNNING forever
        let tail = ''; try { tail = fs.readFileSync(path.join(BT, id + '.log'), 'utf8').slice(-300); } catch (_) { tail = ''; }
        const p0 = readJson(prog) || {};
        if (p0.status !== 'FAILED') try { writeFileAtomicSync(prog, JSON.stringify(Object.assign(p0, { status: 'FAILED', error: 'stopped (code ' + code + (sig ? ', ' + sig : '') + ') ' + tail.trim() }))); } catch (e) { lastIoError = 'write FAILED status: ' + e.message; }
      }
    });
    ch.on('error', (e) => { running = null; try { writeFileAtomicSync(prog, JSON.stringify({ status: 'FAILED', error: e.message })); } catch (e2) { lastIoError = 'write FAILED status: ' + e2.message; } });
    return { code: 200, body: { ok: true, id } };
  }
  const memo = new Map();   // id → parsed result (last 3)
  function result(id) {
    if (!/^bt[a-z0-9]+$/.test(id)) return null;
    if (memo.has(id)) return memo.get(id);
    const j = readJson(path.join(BT, id + '.json')); if (!j) return null;
    memo.set(id, j); if (memo.size > 3) memo.delete(memo.keys().next().value);
    return j;
  }
  function status(id) {
    const r = result(id);
    if (r) { const { trades, ...rest } = r; return Object.assign({ status: 'DONE', id, tradeCount: trades.length }, rest); }
    const p = readJson(path.join(BT, id + '.progress.json'));
    if (!p) return running && running.id === id ? { id, status: 'RUNNING' } : null;   // the progress file is being replaced right now
    if (p.status === 'DONE') return Object.assign({ id }, p, { status: 'WRITING' });   // DONE without a readable result yet: keep polling
    return Object.assign({ id }, p);
  }
  function trades(id, q) {
    const r = result(id); if (!r) return null;
    let t = r.trades;
    if (q.side === 'CALL' || q.side === 'PUT') t = t.filter((x) => x.side === q.side);
    const h = ['15', '30', '60', 'close'].includes(q.h) ? q.h : 'close';
    if (['CORRECT', 'WRONG', 'BREAKEVEN', 'NO_DATA', 'NA'].includes(q.outcome)) t = t.filter((x) => x.h[h] && x.h[h].outcome === q.outcome);
    if (q.q) { const s = String(q.q).toUpperCase(); t = t.filter((x) => x.symbol.includes(s) || x.day.includes(s)); }
    const off = Math.max(0, parseInt(q.offset, 10) || 0), lim = Math.min(1000, Math.max(1, parseInt(q.limit, 10) || 100));
    return { ok: true, total: t.length, offset: off, rows: t.slice(off, off + lim) };
  }
  function jobs() {
    let f = []; try { f = fs.readdirSync(BT).filter((x) => /^bt[a-z0-9]+\.progress\.json$/.test(x)); } catch (_) { f = []; }
    return f.map((x) => { const id = x.replace('.progress.json', ''); const p = readJson(path.join(BT, x)) || {}; return { id, status: p.status, rule: p.rule, from: p.from, to: p.to, filter: p.filter || 'none', trades: p.trades, at: p.at, error: p.status === 'FAILED' ? String(p.error || '').slice(0, 200) : undefined }; })
      .sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, 30);
  }
  function research() {
    if (running) return { code: 409, body: { ok: false, error: 'a job is already running (' + running.id + ')' } };
    const ch = spawn(node, [path.join(ROOT, 'tools', 'improve-research.js')], { cwd: ROOT, windowsHide: true, stdio: 'ignore' });
    running = { id: 'research', kind: 'research', ch }; ch.on('exit', () => { running = null; }); ch.on('error', () => { running = null; });
    return { code: 200, body: { ok: true, id: 'research' } };
  }

  /* every live alert of one day from the scorecard day file (the API's 'recent' keeps only 200) — paged + filtered */
  function live(q) {
    const day = String(q.day || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { code: 400, body: { ok: false, error: 'day=YYYY-MM-DD' } };
    const j = readJson(path.join(ROOT, 'data', 'scorecard', day + '.json'));
    if (!j || !Array.isArray(j.rows)) return { code: 404, body: { ok: false, error: 'no scorecard file for ' + day } };
    let r = j.rows;
    if (q.source) r = r.filter((x) => x.source === q.source);
    if (q.side === 'CALL' || q.side === 'PUT') r = r.filter((x) => (q.side === 'CALL' ? x.dir > 0 : x.dir < 0));
    const h = ['15', '30', '60', 'close'].includes(q.h) ? q.h : 'close';
    if (['CORRECT', 'WRONG', 'BREAKEVEN', 'NO_DATA', 'NA', 'INFO'].includes(q.outcome)) r = r.filter((x) => x.h && x.h[h] && x.h[h].outcome === q.outcome);
    if (q.first === '1') r = r.filter((x) => x.isFirst);
    if (q.q) { const s2 = String(q.q).toUpperCase(); r = r.filter((x) => String(x.symbol).includes(s2)); }
    r = r.slice().sort((x, y) => x.at - y.at);
    const off = Math.max(0, parseInt(q.offset, 10) || 0), lim = Math.min(1000, Math.max(1, parseInt(q.limit, 10) || 100));
    return { code: 200, body: { ok: true, day, total: r.length, offset: off, sources: [...new Set(j.rows.map((x) => x.source))].sort(), rows: r.slice(off, off + lim), cfg: j.cfg || null } };
  }
  function days() { try { return fs.readdirSync(path.join(ROOT, 'data', 'scorecard')).map((f) => (/^(\d{4}-\d{2}-\d{2})\.json$/.exec(f) || [])[1]).filter(Boolean).sort(); } catch (_) { return []; } }
  if (app) {
    app.get('/api/alert-report/range', (_req, res) => res.json(Object.assign({ ok: true }, range())));
    app.post('/api/alert-report/backtest', (req, res) => { const r = start(req.body); res.status(r.code).json(r.body); });
    app.get('/api/alert-report/backtest/:id', (req, res) => { const s = status(req.params.id); if (!s) return res.status(404).json({ ok: false, error: 'no job' }); res.json(Object.assign({ ok: true }, s)); });
    app.get('/api/alert-report/backtest/:id/trades', (req, res) => { const t = trades(req.params.id, req.query || {}); if (!t) return res.status(404).json({ ok: false, error: 'no result' }); res.json(t); });
    app.get('/api/alert-report/jobs', (_req, res) => res.json({ ok: true, running: running ? { id: running.id, kind: running.kind } : null, lastIoError, jobs: jobs() }));
    app.get('/api/alert-report/live', (req, res) => { const r = live(req.query || {}); res.status(r.code).json(r.body); });
    app.get('/api/alert-report/live-days', (_req, res) => res.json({ ok: true, days: days() }));
    app.get('/api/alert-report/improve', (_req, res) => res.json(Object.assign({ ok: true }, readJson(path.join(DIR, 'improve.json')) || { tasks: [], builtAt: null, note: 'research not run yet' })));
    app.get('/api/alert-report/filter-study', (_req, res) => res.json(Object.assign({ ok: true }, readJson(path.join(DIR, 'filter-study.json')) || { rules: [], builtAt: null, note: 'filter study not run yet (node tools/alert-filter-study.js)' })));
    app.post('/api/alert-report/research', (_req, res) => { const r = research(); res.status(r.code).json(r.body); });
  }
  return { start, status, trades, jobs, range };
};
