'use strict';
/**
 * oneside/optflow-mount — OPTION FLOW recorder + read-only routes (ORDER-20261126-1455). INFO_ONLY, paper, no order code.
 * ON by default; set OPTFLOW_RECORD=0 to disable. The recorder shares the Dhan chain queue (about 1 req / 3.1 s).
 * One symbol per tick (rotation over the universe, 09:20-15:30 IST, trading days) -> data/oneside-store/optflow/<day>.jsonl.
 *   GET /api/optflow/{unusual,contracts,premium,buildup,results}   (rows with Side = WAIT; "contracts" needs 5 days of files)
 */
const fs = require('fs');
const path = require('path');
const O = require('./optflow');
const RES = require('./optflow-results');
const BU = require('./optflow-buildup');
const { istDay, istMinute } = require('./store');

module.exports = function mountOptFlow(app, deps = {}) {
  const recordFlag = process.env.OPTFLOW_RECORD;
  const enabled = deps.enabled != null ? deps.enabled : recordFlag === undefined || recordFlag === '1';
  const now = deps.now || (() => Date.now());
  const dir = path.join(deps.root, 'optflow');
  const S = { day: null, i: 0, base: new Map(), baseSpot: new Map(), latest: new Map(), unusual: [], premium: [], sweeps: 0, errors: 0, last: null, busy: false };
  const isTrading = deps.isTradingDay || (() => { const d = new Date(now() + 330 * 60e3).getUTCDay(); return d !== 0 && d !== 6; });

  async function step() {
    if (!enabled || S.busy || !deps.chain || typeof deps.chain.getFull !== 'function') return;
    const t = now(); const day = istDay(t); const m = istMinute(t);
    if (!isTrading(day) || m < 9 * 60 + 20 || m > 15 * 60 + 30) return;
    if (S.day !== day) { S.day = day; S.i = 0; S.base = new Map(); S.baseSpot = new Map(); S.latest = new Map(); S.unusual = []; S.premium = []; }
    const syms = (await deps.universe()).map((s) => String(s).toUpperCase());
    if (!syms.length) return;
    const sym = syms[S.i % syms.length]; S.i++; if (S.i % syms.length === 0) S.sweeps++;
    S.busy = true;
    try {
      const ch = await deps.chain.getFull(sym, {});
      const rows = O.flatten(ch, sym, new Date(t).toISOString(), 5);
      if (!rows.length) { S.errors++; return; }
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, day + '.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      const spot = rows[0].spot;
      if (!S.base.has(sym + '|base')) { S.base.set(sym + '|base', true); S.baseSpot.set(sym, spot); for (const r of rows) if (r.ltp != null) S.base.set(`${sym}|${r.strike}|${r.side}`, r.ltp); }
      const bs = S.baseSpot.get(sym);
      const mv = (bs > 0 && spot != null) ? (spot - bs) / bs * 100 : null;
      S.latest.set(sym, rows);
      S.unusual = S.unusual.filter((r) => r.symbol !== sym).concat(O.unusualOi(rows));
      S.premium = S.premium.filter((r) => r.symbol !== sym).concat(O.premiumSpike(rows, S.base, mv));
      S.last = rows[0].t;
    } catch (e) { S.errors++; } finally { S.busy = false; }
  }

  const reply = (res, rows, extra = {}) => res.json({ ok: true, day: S.day, enabled, info: 'INFO_ONLY', rows, ...extra });
  app.get('/api/optflow/unusual', (_q, res) => reply(res, S.unusual));
  app.get('/api/optflow/premium', (_q, res) => reply(res, S.premium));
  app.get('/api/optflow/contracts', (_q, res) => reply(res, [], { note: 'needs 5 days of optflow files (recording starts next trading session by default; OPTFLOW_RECORD=0 disables it)' }));
  app.get('/api/optflow/buildup', (_q, res) => { const b = BU.load(deps.root); reply(res, b.rows, { source: 'held NSE F&O bhavcopy (end of day), largest-OI stock future vs same contract previous file; big price jumps may be corporate actions (not checked)', bhavDay: b.day, file: b.file, error: b.error }); });
  app.get('/api/optflow/results', (_q, res) => reply(res, RES.rows(deps.filingsDir || path.join(deps.root, '..', 'nse-filings')), { source: 'held NSE filings (last 3 days), board meeting / results only' }));
  app.get('/api/optflow/status', (_q, res) => res.json({ ok: true, enabled, day: S.day, sweeps: S.sweeps, symbolsSeen: S.latest.size, errors: S.errors, last: S.last }));

  const timer = enabled ? setInterval(() => { step().catch(() => {}); }, 3200) : null;
  if (timer && timer.unref) timer.unref();
  return { step, state: () => S, stop: () => { if (timer) clearInterval(timer); } };
};
