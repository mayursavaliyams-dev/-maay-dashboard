'use strict';
/**
 * highlow.mount — the HTTP surface of the High-Low zones (T43; docs/222 §8). READ ONLY: no broker call, no order
 * code, writes nothing. server.js calls mount(app) once, from ONE guarded block (lines in docs/222 §8).
 *
 *   GET /api/highlow/zones?symbol=NIFTY&day=YYYY-MM-DD&at=HH:MM
 *       symbol   required (alias sym). An index (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX) or an F&O stock.
 *       day      default: today (IST). A future day → 400.
 *       at       optional IST time; default: 15:30 for a past day, NOW for today. Clamped to the request time and
 *                floored to the 5-minute boundary → `asOf`. Nothing that closed after asOf is read (look-ahead test).
 *
 * EVERY answer is labelled INFO_ONLY and carries the measured backtest (docs/222 §3): the decision family had
 * n 0 trades (no confirmed signal passed every gate); the confirmed zone signals WITHOUT gates were PF 0.58 (n 720)
 * vs a random side PF 0.57 — the zones do not tell direction better than luck. No CALL / PUT is ever returned.
 *
 * deps (all optional, tests): data (a highlow-data instance), now, cfg, ocfg, ttlMs.
 */
const HD = require('./highlow-data.js');
const HL = require('./highlow-zones.js');

const IST = 330 * 60000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SYM = /^[A-Z0-9&_-]{1,30}$/;
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TF = 5 * 60e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;

/** Measured, docs/222 §3 — bt-data/highlow/result-2026-10-10.json (re-confirmed by result-2026-10-11-confirm.json) */
const BACKTEST = Object.freeze({
  source: 'docs/222 §3 · bt-data/highlow/result-2026-10-10.json',
  window: '2026-04-10..2026-10-09 (out of sample, real 5-min premiums, after costs)',
  decision: 'INFO ONLY',
  gated: Object.freeze({ family: 'HL', what: 'confirmed + every gate', n: 0 }),
  ungated: Object.freeze({ family: 'HLC', what: 'confirmed, no gates', n: 720, pf: 0.58, winPct: 35.7, rsPerTrade: -1323 }),
  random: Object.freeze({ family: 'B0', what: '20 seeded coin flips of the side, same entry and exits', pf: 0.57 }),
  reading: 'the zones do not tell the direction better than luck',
});
const VERDICT = 'INFO ONLY — backtest PF 0.58 = luck (random 0.57)';

function mount(app, deps = {}) {
  const data = deps.data || HD.create();
  const now = deps.now || Date.now;
  const TTL = deps.ttlMs || 60e3;
  const cache = new Map();
  const fail = (res, code, status, error) => res.status(status).json({ ok: false, code, error: String(error).slice(0, 400), info: 'INFO_ONLY', verdict: VERDICT, backtest: BACKTEST, brokerCalls: 0 });

  app.get('/api/highlow/zones', (req, res) => {
    try {
      const sym = String(req.query.symbol || req.query.sym || '').trim().toUpperCase();
      if (!sym) return fail(res, 'BAD_REQUEST', 400, 'symbol required (?symbol=NIFTY)');
      if (!SYM.test(sym)) return fail(res, 'BAD_REQUEST', 400, 'bad symbol');
      const t = now(), today = ymd(t);
      const day = String(req.query.day || today);
      if (!DAY.test(day)) return fail(res, 'BAD_REQUEST', 400, 'bad day (YYYY-MM-DD)');
      if (day > today) return fail(res, 'BAD_REQUEST', 400, `day ${day} is in the future`);
      const atQ = String(req.query.at || '');
      if (atQ && !AT.test(atQ)) return fail(res, 'BAD_REQUEST', 400, 'bad at (HH:MM, IST)');
      let asOf = atQ ? dayStart(day) + (Number(atQ.slice(0, 2)) * 60 + Number(atQ.slice(3, 5))) * 60e3 : dayStart(day) + 930 * 60e3;
      if (asOf > t) asOf = t;                                     // never past the request time
      asOf = Math.floor(asOf / TF) * TF;
      const key = `${sym}|${day}|${asOf}`;
      const hit = cache.get(key);
      if (hit && t - hit.at < (day < today ? 30 * 60e3 : TTL)) return res.json({ ...hit.body, requestedAt: t, cached: true });
      const s = data.snapshot(sym, day, asOf, deps.cfg || HL.loadConfig(), deps.ocfg || HL.optionSystem());
      if (!s.ok) return fail(res, s.code, s.code === 'NO_SPOT' || s.code === 'NOT_A_TRADING_DAY' ? 404 : s.code === 'SPOT_SCALE_MISMATCH' ? 409 : 500, s.error);
      const body = { ok: true, info: 'INFO_ONLY', verdict: VERDICT, notASignal: 'zones are context only — this API never returns a side', backtest: BACKTEST, ...s, requestedAt: t, brokerCalls: 0 };
      if (cache.size > 100) cache.clear();
      cache.set(key, { at: t, body });
      res.json(body);
    } catch (e) {
      console.error('[highlow] /api/highlow/zones failed:', e.message);
      fail(res, 'ERROR', 500, e.message);
    }
  });
  return data;
}

module.exports = { mount, BACKTEST, VERDICT };
