'use strict';
/**
 * writing-flow.mount — the HTTP surface of writing-flow.js (docs/207-WRITING-FLOW.md). server.js calls
 * mount(app, deps) once; the two lines to add are in docs/207 §9. Nothing else in server.js changes.
 *
 *   GET /api/writing-flow/board?tf=5|15|both&scope=today|last&type=CW|PW|CB|PB|CSC|PSC|UNW&minStrength=&src=INDEX|STOCK&limit=
 *       the Writing Board: today's strong events (scope=today) + every classified row of each symbol's last
 *       closed candle; scope=last gives the last candle only
 *   GET /api/writing-flow/chart?sym=NIFTY&tf=3|5|15[&day=YYYY-MM-DD]
 *       OI profile per strike (total, change today, change 15m), top-N CW / PW zones, CE / PE walls and
 *       their shifts with candle times, strong-event markers with candle times, per-candle net CE / net PE
 *       writing (ATM ± 5) and PCR, the S/R text and bias, and the score contribution (a computed field)
 *   GET /api/writing-flow/status          inputs, config source, counters
 *   GET /api/writing-flow/scorecard       the forward outcome log per type (n ≥ 30 gate)
 *
 * READ ONLY toward the bot. It calls no broker. The index chains reach it from alerts-engine (the same
 * process-wide WritingFlow instance); the stock minutes are alerts-engine's parse when that is attached,
 * otherwise this module reads data/blast-watch/min itself (incremental, the same file).
 *
 * deps (all optional): flow (a WritingFlow — tests), flowDeps (options for the shared instance), now,
 * noTimer (no per-minute tick — tests).
 */
const wfMod = require('./writing-flow.js');

const IST = 5.5 * 3600e3;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;

function mount(app, deps = {}) {
  const W = deps.flow || wfMod.shared(deps.flowDeps);
  const now = deps.now || W.now || Date.now;
  let past = null;                                         // one cached read-only view of an earlier day

  /** today's instance, with stock minutes read here when alerts-engine has not attached them recently */
  function live() {
    const t = now(), day = ymd(t);
    if (W.day !== day) W.setDay(day);
    /* alerts-engine attaches its parse every minute of the session; after the close its last parse is
       complete, so it is kept. Read here only when nothing is attached, or the session is on and the
       attachment has stopped (alerts-engine down). */
    const att = W.stats.stockAttachedAt, m = minIST(t), session = m >= 9 * 60 + 15 && m <= 15 * 60 + 35;
    if (!W.stock || (W.stock !== W._own && session && (!att || t - att > 150e3)) || W.stock === W._own) W.readStockMinutes(day);
    return { W, t };
  }
  /** the last trading day on or before `day` (W.tradingDay = market-calendar; deps.isTradingDay in tests) */
  function lastSession(day) { let d = day; for (let i = 0; i < 15 && !W.tradingDay(d); i++) d = new Date(Date.parse(d + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return d; }
  /* no day asked on a weekend / holiday: the last session is shown (read-only), and the reply says so —
     never "today's" board built from a non-session feed (docs/207 §12) */
  function resolve(day) {
    const today = ymd(now());
    if (day || W.tradingDay(today)) return { V: view(day), shift: null };
    const shown = lastSession(today);
    return { V: view(shown), shift: { requested: today, shown, why: 'today is not a trading day (market-calendar) — showing the last session' } };
  }
  function view(day) {
    const today = ymd(now());
    if (!day || day === today) return live();
    if (!past || past.day !== day) {
      const P = new wfMod.WritingFlow({ dir: W.dir, blastMinDir: W.blastMinDir, sweepDir: W.sweepDir, readOnly: true, config: W.deps.config, lotOf: W.deps.lotOf, isTradingDay: W.deps.isTradingDay,
        now: () => dayStart(day) + (15 * 60 + 31) * 60e3 });
      P.setDay(day); P.readStockMinutes(day);
      past = { day, P };
    }
    return { W: past.P, t: dayStart(day) + (15 * 60 + 31) * 60e3 };
  }
  const fail = (res, e) => res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) });

  app.get('/api/writing-flow/board', (req, res) => {
    try {
      const day = DAY.test(String(req.query.day || '')) ? String(req.query.day) : null;
      const { V: { W: V, t }, shift } = resolve(day);
      const tfq = String(req.query.tf || 'both');
      const tfs = tfq === '5' ? [5] : tfq === '15' ? [15] : [5, 15];
      const type = /^(CW|PW|CB|PB|CSC|PSC|UNW)$/.test(String(req.query.type || '')) ? String(req.query.type) : null;
      const ms = Number(req.query.minStrength); const src = /^(INDEX|STOCK)$/.test(String(req.query.src || '')) ? String(req.query.src) : null;
      const scope = String(req.query.scope || 'today') === 'last' ? 'last' : 'today';
      const B = V.board({ tfs, upto: t, type, minStrength: Number.isFinite(ms) && ms > 0 ? ms : null, src, scope, limit: Math.max(1, Math.min(5000, Number(req.query.limit) || 1000)) });
      res.json(shift ? { ...B, nonTradingDay: shift } : B);
    } catch (e) { fail(res, e); }
  });

  app.get('/api/writing-flow/chart', (req, res) => {
    try {
      const sym = String(req.query.sym || req.query.symbol || req.query.inst || req.query.q || '').trim().toUpperCase();
      if (!/^[A-Z0-9&_-]{1,30}$/.test(sym)) return res.status(400).json({ ok: false, error: 'sym required (e.g. NIFTY or RELIANCE)' });
      const tf = Number(req.query.tf) || 5;
      if (!wfMod.TFS.includes(tf)) return res.status(400).json({ ok: false, error: `tf must be ${wfMod.TFS.join(' | ')} — the writing overlays are built on 3, 5 and 15-minute candles` });
      const day = DAY.test(String(req.query.day || '')) ? String(req.query.day) : null;
      const { V: { W: V, t }, shift } = resolve(day);
      const C = V.chart(sym, tf, t);
      res.json(shift && C && typeof C === 'object' ? { ...C, nonTradingDay: shift } : C);
    } catch (e) { fail(res, e); }
  });

  app.get('/api/writing-flow/status', (_req, res) => { try { res.json(W.status()); } catch (e) { fail(res, e); } });
  app.get('/api/writing-flow/scorecard', (_req, res) => { try { res.json(W.scorecard({ force: true })); } catch (e) { fail(res, e); } });

  if (!deps.noTimer) {
    /* every minute, 35 s past it: write newly closed candles (alerts-engine also ticks at :20 — tick is
       idempotent), and read the stock minutes here only when alerts-engine has not attached them */
    const go = () => {
      try {
        const t = now(), m = minIST(t);
        if (m < 9 * 60 + 15 || m > 15 * 60 + 40) return;
        if (!W.tradingDay(ymd(t))) return;                 // weekend / holiday: no session to record
        live(); W.tick(t);
      } catch (e) { W.stats.lastError = 'mount tick: ' + String(e && e.message || e).slice(0, 160); }
    };
    const first = setTimeout(() => { go(); const iv = setInterval(go, 60e3); if (iv.unref) iv.unref(); }, 60e3 - (Date.now() % 60e3) + 35e3);
    if (first.unref) first.unref();
  }
  return W;
}

module.exports = { mount };
