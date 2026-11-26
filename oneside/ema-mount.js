'use strict';
// T299 STEP 3b: GET /api/ema/triggers?day=YYYY-MM-DD[&tf=3|5|15] - read-only, from data/ema-state/<day>.json.
// Per stock x timeframe: last EMA9/21/50 and the K.crossTrigger price (the price at which the NEXT closed candle
// would cross EMA9/21). INFO_ONLY, 0 Dhan, memory/disk only. NOT wired into server.js yet (owner/foreign-hunk gate).
const ES = require('./ema-state');

const istToday = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);

function triggersFromState(state, tfFilter) {
  const rows = [];
  for (const [sym, tfs] of Object.entries((state && state.symbols) || {})) {
    for (const tf of ES.TFS) {
      if (tfFilter && tf !== tfFilter) continue;
      const s = tfs && tfs[tf];
      if (!s) { rows.push({ sym, tf, status: 'NO_STATE' }); continue; }
      const snap = new ES.EmaTracker(s).snapshot();
      rows.push({ sym, tf, status: 'OK', lastT: snap.lastT, ema9: snap.ema9, ema21: snap.ema21, ema50: snap.ema50, trigger: snap.trigger || null });
    }
  }
  return rows;
}

function mountEmaRoutes(app, { root }) {
  app.get('/api/ema/triggers', (req, res) => {
    const day = String((req.query && req.query.day) || istToday());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(400).json({ ok: false, code: 'BAD_DAY' });
    const tfRaw = req.query && req.query.tf;
    const tf = tfRaw === undefined ? null : Number(tfRaw);
    if (tf !== null && !ES.TFS.includes(tf)) return res.status(400).json({ ok: false, code: 'BAD_TF' });
    let state;
    try { state = ES.load(root, day); } catch (e) { return res.status(500).json({ ok: false, code: 'STATE_UNREADABLE', error: e.message }); }
    if (!state) return res.status(404).json({ ok: false, code: 'NO_STATE', day, hint: 'node tools/ema-state-build.js --day ' + day });
    res.json({ ok: true, infoOnly: true, day, builtFrom: state.builtFrom, sessions: state.sessions ?? null, rows: triggersFromState(state, tf) });
  });
}

module.exports = { mountEmaRoutes, triggersFromState };
