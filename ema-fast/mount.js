'use strict';
// STEP 3b routes (INFO_ONLY, GET-only, no order code, no network): read the tracker in memory.
//   GET /api/ema/triggers[?tf=3m&stage=VERIFIED&sym=X]  -> {ok, asOf, triggers[], signals[]}
//   GET /api/ema/fast-status                             -> {ok, asOf, summary, counts}
// Not wired in server.js until a permitted restart; deps.tracker is an EmaFastTracker.
const { summarize } = require('./report');

function view(deps) {
  const tracker = deps.tracker, now = deps.now || (() => Date.now());
  return {
    triggers(q = {}) {
      const tf = q.tf ? String(q.tf) : null, stage = q.stage ? String(q.stage).toUpperCase() : null, sym = q.sym ? String(q.sym).toUpperCase() : null;
      const triggers = tracker.triggers().filter((t) => (!tf || t.tf === tf) && (!sym || t.sym === sym));
      const signals = tracker.signals.filter((s) => (!tf || s.tf === tf) && (!stage || s.stage === stage) && (!sym || s.sym === sym))
        .map((s) => ({ sym: s.sym, tf: s.tf, side: s.side, triggerPrice: s.triggerPrice, stage: s.stage, close: s.close ?? null, history: s.history }));
      return { ok: true, asOf: new Date(now()).toISOString(), info: 'INFO_ONLY', triggers, signals };
    },
    status() {
      const counts = {};
      for (const s of tracker.signals) counts[s.stage] = (counts[s.stage] || 0) + 1;
      return { ok: true, asOf: new Date(now()).toISOString(), info: 'INFO_ONLY', seeded: tracker.state.size, counts, summary: summarize(tracker.signals) };
    },
  };
}
module.exports = function mount(app, deps) {
  const v = view(deps);
  app.get('/api/ema/triggers', (req, res) => res.json(v.triggers(req.query)));
  app.get('/api/ema/fast-status', (req, res) => res.json(v.status()));
  return v;
};
module.exports.view = view;
