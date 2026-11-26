'use strict';
/**
 * alerts-engine.mount — the HTTP surface of alerts-engine.js. server.js calls mount(app, deps)
 * once (the lines to add are in docs/202-ALERTS-MOUNT.md); nothing else in server.js changes.
 *
 *   GET  /api/alerts-engine/feed?since=<ms>&day=YYYY-MM-DD&priority=P1&limit=500&includeMuted=1
 *                                               (types the owner switched OFF are hidden unless includeMuted=1)
 *   GET  /api/alerts-engine/stream              Server-Sent Events, one `data:` per new alert (?includeMuted=1 as /feed)
 *   GET  /api/alerts-engine/settings            config + the 24 rules with wiring status + live inputs
 *   POST /api/alerts-engine/settings            validated, written to config/alerts.json; body.who / body.reason
 *                                               are logged on each data/alerts-engine/config-changes.jsonl row
 *                                               (POST is behind the server's route guard / control token)
 *   GET  /api/alerts-engine/mute                the owner's per-type delivery mute {ok, types[], updatedAt}
 *   POST /api/alerts-engine/mute                {type, sound?, enabled?, confirm?} → same shape; 400 bad input,
 *                                               400 CONFIRM_REQUIRED (enabled:false without confirm:true), 409 LOCKED
 *                                               (same route guard as POST /settings)
 *   GET  /api/alerts-engine/mute/changes?limit=50  the mute log, read only, newest first (max 500), one row per
 *                                               changed field {at, who, rule, field:'sound'|'enabled', old, new, reason}
 *   GET  /api/alerts-engine/summary?day=       P1/P2 alerts with their outcome (max multiple, time to 2X, SL); T71: rows[].chart
 *                                               (the alert's exact-candle ?at= URL) + rows[].at (ms) — a summary saved before T71
 *                                               gets both from alerts-<day>.jsonl by id. GET /settings rules[].spec8 = the §8 number
 *   GET  /api/alerts-engine/prob                the measured probability table, summarised
 *   GET  /api/alerts-engine/scorecard?rows=1    T37: the saved alert scorecard (data/alerts-engine/scorecard.json, built by
 *                                               node alert-scorecard.js) — per rule / family / priority / score bucket: n,
 *                                               +40 % / SL / 2X / 5X, PF after costs, random-side B0 + percentile. Read only.
 *   GET  /api/alerts-engine/capture?day=YYYY-MM-DD  T55: data/capture-census/<day>.json as-is + ok:true (no day = newest);
 *                                               unknown / bad day → 404 {ok:false, error:'NO_CENSUS', reason, available[]}
 *   GET  /api/alerts-engine/capture/days        {ok, days[], latest}. Built after the close: node tools/capture-census.js <day>
 *   GET  /api/alerts-engine/status
 *
 * deps (all optional): fetch (server's _stFetch — in-process HTTP to the running bot), inbox (the
 * server's Alerts instance), noTimer, noBuild (telegram is ignored: removed by owner 2026-09-14, A16), and anything AlertsEngine accepts.
 */
const { AlertsEngine, isOwnerMuted } = require('./alerts-engine.js');
const prob = require('./alerts-prob.js');
const { readJsonSync } = require('./safe-write.js');
/* A catch that keeps its fallback still says what happened (PERF-DEBT T14): one line per site per minute. */
const _warnAt = new Map();
function warnOnce(where, e) {
  const now = Date.now(); if (now - (_warnAt.get(where) || 0) < 60e3) return; _warnAt.set(where, now);
  console.warn(`[alerts-engine.mount] ${where}: ${e && e.message ? e.message : e}`);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function mount(app, deps = {}) {
  const E = deps.engine || new AlertsEngine(deps);
  LIVE = E;   // peek(): other modules raise their P5 through the same engine (subscription-manager, docs/260)
  let json = null; try { json = require('express').json({ limit: '200kb' }); } catch (_) { json = null; }

  /* ?includeMuted=1 (audits / stats only): also list the alerts of types the owner switched OFF (held 'muted (owner)').
     Without it they are hidden from the feed and the stream — still in alerts-<day>.jsonl, the summary and the outcome. */
  const wantMuted = (req) => /^(1|true|yes)$/i.test(String(req.query.includeMuted || ''));

  app.get('/api/alerts-engine/feed', (req, res) => {
    try {
      const day = DAY.test(String(req.query.day || '')) ? String(req.query.day) : null;
      const pr = /^P[1-5]$/.test(String(req.query.priority || '')) ? String(req.query.priority) : null;
      res.json(E.feed({ since: Number(req.query.since) || 0, day, priority: pr, limit: Math.max(1, Math.min(2000, Number(req.query.limit) || 500)), includeMuted: wantMuted(req) }));
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });

  app.get('/api/alerts-engine/stream', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`retry: 5000\n\n`);
    const withMuted = wantMuted(req);
    const off = E.subscribe((a) => { if (!withMuted && isOwnerMuted(a)) return; try { res.write(`data: ${JSON.stringify(a)}\n\n`); } catch (e) { warnOnce('stream write', e); } });
    const hb = setInterval(() => { try { res.write(`: hb ${Date.now()}\n\n`); } catch (e) { warnOnce('stream heartbeat', e); } }, 25000);
    if (hb.unref) hb.unref();
    req.on('close', () => { off(); clearInterval(hb); });
  });

  app.get('/api/alerts-engine/settings', (_req, res) => { try { res.json(E.settings()); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
  const post = (req, res) => {
    try {
      /* who / reason in the body ride on every config-changes.jsonl row of this save (config-guard reads that log) */
      const r = E.saveConfig(req.body, { ip: req.ip || (req.socket && req.socket.remoteAddress) || null });
      res.status(r.ok ? 200 : 400).json(r.ok ? { ok: true, config: r.config } : { ok: false, errors: r.errors });
    } catch (e) { res.status(500).json({ ok: false, errors: [String(e.message || e).slice(0, 200)] }); }
  };
  if (json) app.post('/api/alerts-engine/settings', json, post); else app.post('/api/alerts-engine/settings', post);

  /* the owner's per-type DELIVERY mute (docs/202 §Per-type mute). The POST is registered exactly like POST /settings:
     after server.js's route guard, so the same guard applies (loopback, or the control token from another device). */
  app.get('/api/alerts-engine/mute', (_req, res) => { try { res.json(E.muteView()); } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); } });
  /* T58 (S2 request 2026-10-11 23:21): the mute log, read only, newest first, one row per changed field */
  app.get('/api/alerts-engine/mute/changes', (req, res) => {
    try { res.json(E.muteChanges({ limit: req.query.limit })); } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  const postMute = (req, res) => {
    try {
      const who = { ip: req.ip || (req.socket && req.socket.remoteAddress) || null, origin: req.get('origin') || req.get('referer') || null };
      const { status, ...r } = E.setMute(req.body, who);
      res.status(status || (r.ok ? 200 : 400)).json(r);
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  };
  if (json) app.post('/api/alerts-engine/mute', json, postMute); else app.post('/api/alerts-engine/mute', postMute);

  app.get('/api/alerts-engine/summary', (req, res) => {
    try {
      const day = DAY.test(String(req.query.day || '')) ? String(req.query.day) : E.day || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
      let saved = null; try { saved = readJsonSync(require('path').join(E.dir, `summary-${day}.json`), { fallback: null }); } catch (e) { warnOnce('summary read', e); }
      /* T71: every row carries chart (the alert's own exact-candle ?at= URL, as in the feed) + at (ms). A summary saved
         before T71 has neither: joined from that day's alerts-<day>.jsonl by id (null when the alert has no chart) */
      if (saved && Array.isArray(saved.rows) && saved.rows.some((r) => r && (r.chart === undefined || r.at === undefined))) {
        const byId = new Map(E.readLog(day).map((a) => [a.id, a]));
        saved.rows = saved.rows.map((r) => { const a = byId.get(r && r.id); return { ...r, at: r.at !== undefined ? r.at : (a && Number.isFinite(a.at) ? a.at : null), chart: r.chart !== undefined ? r.chart : (a && a.chart) || null }; });
      }
      res.json(saved ? { ...saved, saved: true } : { ...E.summary(day), saved: false });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });

  app.get('/api/alerts-engine/prob', (_req, res) => {
    try {
      const P = E.cfg.prob;
      res.json({ ...prob.summary(E.table, { minN: P.minN, minClusters: P.minClusters }), table: E.tableInfo(), method: E.table ? E.table.method : null, bars: 'sampled', barsWhy: 'probabilities measured on recorded minute closes (index: data/opt-candles REST chain samples; stock: blast-watch/min)', gate: { minN: P.minN, minClusters: P.minClusters } });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.get('/api/alerts-engine/scorecard', (req, res) => {
    try {
      /* read only; the builder (alert-scorecard.js, a backtest tool) is NOT loaded into the bot */
      /* T132: ?bars=official serves the scorecard re-built on Dhan official 1-min bars (scorecard-official.json); the
         label is the file's own bars field (a file built before T132 has none → 'sampled', as T78 labelled it) */
      const wantOfficial = String(req.query.bars || '') === 'official';
      const file = wantOfficial ? (deps.scorecardOfficialFile || require('path').join(E.dir, 'scorecard-official.json')) : (deps.scorecardFile || require('path').join(E.dir, 'scorecard.json'));
      const j = require('./safe-write.js').readJsonSync(file, { fallback: null });
      if (!j) return res.status(404).json({ ok: false, error: 'NOT_BUILT', note: wantOfficial ? 'run: node tools/official-option-bars.js --fetch, then node alert-scorecard.js --bars official (writes data/alerts-engine/scorecard-official.json)' : 'run: node alert-scorecard.js (writes data/alerts-engine/scorecard.json)' });
      const bars = j.bars === 'official' || j.bars === 'ws-trades' ? j.bars : 'sampled';
      if (/^(1|true|yes)$/i.test(String(req.query.rows || ''))) return res.json({ ...j, bars });   // T78: outcomes priced on recorded minute samples
      const { rows, ...rest } = j;
      res.json({ ...rest, bars, rowsOmitted: Array.isArray(rows) ? rows.length : 0 });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  /* T55 (S2 request 2026-10-12 00:19): the T39 capture census, read only. The file is served AS-IS plus ok:true;
     the builder (tools/capture-census.js) is NOT loaded into the bot — S1's schedule runs it after the close. */
  const captureDir = deps.captureDir || process.env.CAPTURE_CENSUS_DIR || require('path').join(__dirname, 'data', 'capture-census');
  const captureDays = () => {
    let names = [];
    try { names = require('fs').readdirSync(captureDir); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.map((f) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)).filter(Boolean).map((m) => m[1]).sort();
  };
  app.get('/api/alerts-engine/capture/days', (_req, res) => {
    try { const days = captureDays(); res.json({ ok: true, days, latest: days.length ? days[days.length - 1] : null }); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.get('/api/alerts-engine/capture', (req, res) => {
    try {
      /* T132: ?bars=official&day=D → data/capture-census/official/<day>.json (the census re-built on official bars) */
      if (String(req.query.bars || '') === 'official') {
        const day = String(req.query.day || '');
        if (!DAY.test(day)) return res.status(400).json({ ok: false, error: 'BAD_DAY', reason: 'bars=official needs day=YYYY-MM-DD' });
        const j = require('./safe-write.js').readJsonSync(require('path').join(captureDir, 'official', `${day}.json`), { fallback: null });
        if (!j || typeof j !== 'object') return res.status(404).json({ ok: false, error: 'NO_CENSUS', day, bars: 'official', reason: 'no official-bars census for this day (node tools/capture-census.js <day> --bars official)' });
        return res.json({ ok: true, ...j });
      }
      const days = captureDays();
      const asked = req.query.day == null || req.query.day === '' ? null : String(req.query.day);
      const day = asked == null ? (days.length ? days[days.length - 1] : null) : asked;
      if (!day || !DAY.test(day) || !days.includes(day)) {
        return res.status(404).json({ ok: false, error: 'NO_CENSUS', day: asked, reason: !day ? 'no census built yet' : !DAY.test(day) ? 'day must be YYYY-MM-DD' : 'no census for this day', available: days });
      }
      const j = require('./safe-write.js').readJsonSync(require('path').join(captureDir, `${day}.json`), { fallback: null });
      if (!j || typeof j !== 'object') return res.status(404).json({ ok: false, error: 'NO_CENSUS', day, reason: 'file vanished', available: days });
      res.json({ ok: true, ...j });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.get('/api/alerts-engine/status', (_req, res) => res.json(E.status()));

  /* 26-11 (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md steps 3–4): shadow tick milestones + the timeliness report */
  const tmCfg = (() => { try { return readJsonSync(deps.tickMilestonesConfig || require('path').join(__dirname, 'config', 'tick-milestones.json'), { fallback: null }) || {}; } catch (e) { warnOnce('tick-milestones config', e); return {}; } })();
  if (tmCfg.enabled === true && !deps.noTimer) {
    try {
      const TM = require('./tick-milestones.js');
      let idx = null;
      const ms = () => (E.cfg && E.cfg.rules && E.cfg.rules.milestone) || {};
      E.tickMs = new TM.TickMilestones({ dir: E.dir, levels: () => ms().levels || [2, 3, 5], minLow: () => (typeof ms().minLow === 'number' ? ms().minLow : 0),
        maxKeys: typeof tmCfg.maxKeys === 'number' ? tmCfg.maxKeys : 40000, contractOf: (k) => (idx ? idx.get(k) || null : null) });
      let attached = null, masterMtime = null;
      const master = () => { try { return require('fs').statSync(require('./dhan-contracts').CSV()).mtimeMs; } catch (e) { warnOnce('tick-milestones master stat', e); return null; } };
      const check = () => {
        try {
          const mt = master();
          if (mt !== null && mt !== masterMtime) { idx = TM.masterIndex(); masterMtime = mt; }      // rebuilt only when the master file changes
          const feed = require('./dhan-tick-feed').peek();
          if (feed && feed !== attached && typeof feed.on === 'function') { feed.on('tick', (k, q) => { try { E.tickMs.onTick(k, q); } catch (e) { warnOnce('tick-milestones onTick', e); } }); attached = feed; }
        } catch (e) { warnOnce('tick-milestones attach', e); }
      };
      const t0 = setTimeout(check, 30e3); if (t0.unref) t0.unref();
      const iv = setInterval(check, 60e3); if (iv.unref) iv.unref();
    } catch (e) { console.error('[alerts-engine] tick-milestones unavailable:', e.message); }
  }
  app.get('/api/alerts-engine/timeliness', (req, res) => {
    try {
      const day = DAY.test(String(req.query.day || '')) ? String(req.query.day) : new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
      const r = require('./alert-timeliness.js').report({ dir: E.dir, day });
      res.status(r.ok ? 200 : 404).json({ ...r, tickMilestones: E.tickMs ? E.tickMs.status() : { enabled: false } });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });

  if (!deps.noBuild) E.ensureTable();
  /* config-guard (2026-10-11): a config file changed with no change-log entry → startup warning + P5 alert
     configUnlogged through THIS engine. Runs once, where the bot's engine starts (the timers below are the same
     production-only switch); tests that mount with noTimer never touch the real config files. GET /api/config-guard. */
  if (!deps.noTimer && deps.configGuard !== false) {
    try { const CG = require('./config-guard.js'); CG.mount(app); CG.startupCheck({ engine: E }); }
    catch (e) { console.error('[config-guard] startup check failed:', e.message); }
  }
  /* token-sources (2026-10-11, docs/240): every Dhan token source fingerprinted at the bot's start; two that
     disagree, or the legacy DHAN_ACCESS_TOKEN still set → console.warn (names + fingerprints only) + P5 alert
     tokenSourceMismatch (critical, always delivered). GET /api/token/sources is mounted whenever the engine is. */
  try {
    const TS = require('./token-sources.js'); TS.mount(app);
    if (!deps.noTimer && deps.tokenSources !== false) TS.startupCheck({ engine: E });
  } catch (e) { console.error('[token-sources] startup check failed:', e.message); }
  /* outlook grade check (T164, 2026-10-13): a published outlook whose target trading day has no NIFTY bar → console.warn
     + P5 alert outlookGradeMissed (critical, once per record). Read only; GET /api/outlook/accuracy lists missedGrades[]. */
  if (!deps.noTimer && deps.outlookGrade !== false) {
    try { require('./outlook.js').gradeCheck({ engine: E }).catch((e) => console.error('[outlook] grade check failed:', e.message)); }
    catch (e) { console.error('[outlook] grade check failed:', e.message); }
  }
  /* api-spend (T15, 2026-10-12, docs/241): GET /api/api-spend — today / month / % of ₹4,500 / forecast + 70/90/100 notes.
     Read only; the guard itself lives in the paid-call sites (claude-ai.js, pine-converter.js, preflight-credentials.js). */
  try { require('./api-spend.js').mount(app, deps.apiSpend); } catch (e) { console.error('[api-spend] mount failed:', e.message); }
  /* restart-note (2026-10-11, owner STEP 1): previous run not shut down cleanly OR machine up < 15 min → ONE P4 alert
     pcRestart "Resume autopilot …" + a line in data/logs/restart-notes.jsonl (DAILY-REPORT). GET /api/restart-notes. */
  try {
    const RN = require('./restart-note.js'); RN.mount(app);
    if (!deps.noTimer && deps.restartNote !== false) RN.startupCheck({ engine: E });
  } catch (e) { console.error('[restart-note] startup check failed:', e.message); }
  if (!deps.noTimer) {
    /* every minute, 20 s past it — after blast-watch has written its minute and the chain loop has polled */
    const go = () => { E.tick().catch(() => {}); };
    const first = setTimeout(() => { go(); const iv = setInterval(go, 60e3); if (iv.unref) iv.unref(); }, 60e3 - (Date.now() % 60e3) + 20e3);
    if (first.unref) first.unref();
  }
  return E;
}

let LIVE = null;
module.exports = { mount, peek: () => LIVE };
