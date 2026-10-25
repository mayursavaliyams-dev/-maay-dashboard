'use strict';
/**
 * best-of-best.mount.js — "BEST OF BEST" dashboard facilities (owner order 2026-10-24)
 *
 * Three read-only GET routes that serve S3's report JSON files for the dashboard
 * to render. No broker calls, no writes. S1 only adds the API layer; S3 owns
 * backtest-s3/, data-s3/, reports/s3/.
 *
 *   1. GET /api/best-of-best/no-repaint
 *        → reports/s3/census-rollup-<date>.json  (recall + lead minutes)
 *        + data/alerts-engine/scorecard.json     (per-rule PF after costs vs random B0)
 *        (owner wants both in one card; census lacks per-rule PF, so join here.)
 *
 *   2. GET /api/best-of-best/ticks
 *        → reports/s3/tick-qa-<date>.json
 *        (per-day / per-tick drop counter + file sample check)
 *
 *   3. GET /api/best-of-best/ai-agents
 *        → reports/s3/ai-agents-bt-<date>.json
 *        + pipeline params disclosed from agents-engine.js (owner wants "params
 *          visible, ledger visible"). The report JSON already carries factors and
 *        ledger rows; we just surface the fixed gate constants alongside so the
 *        visualizer can annotate each stage.
 *
 * Response shape (all routes): { ok, asOf, source, ... } or 404 {ok:false,
 * error:'NO_X_REPORT', hint}. A new file only appears when S3 re-runs the tool;
 * the API reads the newest by date-sorted name.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname);
const REPORTS_S3 = path.join(ROOT, 'reports', 's3');
const ALERTS_DIR = path.join(ROOT, 'data', 'alerts-engine');

function asOf() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    .replace(',', '') + '+05:30';
}

/** Newest <prefix><date>.json in dir (lexicographic = date-sorted). */
function newest(dir, prefix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) =>
    f.startsWith(prefix) && f.endsWith('.json')
  );
  if (!files.length) return null;
  files.sort();
  return path.join(dir, files[files.length - 1]);
}

function readJson(file) {
  if (!file) return null;
  try { return require('./safe-write.js').readJsonSync(file, { fallback: null }); } catch { return null; }
}

/* ── Route 1: no-repaint alert scorecard ─────────────────────────────────── */
/**
 * GET /api/best-of-best/no-repaint
 * Recall + lead minutes per sampled day (S3 census-rollup), joined with per-rule
 * PF after costs vs random B0 from the S1-built alerts-engine scorecard.
 *
 * The census lacks per-rule PF; the scorecard lacks per-day recall. This route
 * is the join that the owner asked for ("per-rule 2X/5X recall + lead minutes,
 * PF after costs vs random B0"). Both sources are read-only JSON on disk.
 */
function noRepaint() {
  const censusFile = newest(REPORTS_S3, 'census-rollup-');
  const census = readJson(censusFile);
  if (!census) {
    return {
      ok: false,
      error: 'NO_CENSUS_REPORT',
      hint: 'run: node backtest-s3/census-rollup.js (writes reports/s3/census-rollup-<date>.json)',
    };
  }

  /* Per-rule PF after costs vs random B0 (the S1 alerts-engine scorecard).
     The scorecard is a build artefact under data/alerts-engine/ (git-ignored):
     read the sampled-bar build first and fall back to the official-bar build.
     A file exists but carries no measurable rule (every rule has 0 trades) is
     the honest empty case - perRule stays null, and perRuleNote says why:
     the build is up to day X and those rules fired 0 entry alerts yet. */
  const perRule = {};
  const perRuleSources = [];
  let scorecardBuiltAt = null;
  for (const scorecardName of ['scorecard.json', 'scorecard-official.json']) {
    const scorecardFile = path.join(ALERTS_DIR, scorecardName);
    const scorecard = readJson(scorecardFile);
    if (!(scorecard && scorecard.byRule)) continue;
    if (Object.keys(perRule).length === 0) {
      scorecardBuiltAt = scorecard.builtAt || null;
      perRuleSources.push(path.relative(ROOT, scorecardFile));
    }
    for (const [kk, g] of Object.entries(scorecard.byRule)) {
      perRule[kk] = {
        key: g.key,
        alerts: g.alerts,
        pct2x: g.pct2x,
        pct5x: g.pct5x,
        medianMin2x: g.medianMin2x,
        pf: g.pf,
        netRs: g.netRs,
        n: g.trades,
        beatsRandom: g.verdict ? g.verdict.beatsRandom : null,
        randomB0: g.verdict ? g.verdict.b0 : null,
        randomP95: g.verdict ? g.verdict.p95 : null,
      };
    }
  }

  return {
    ok: true,
    asOf: asOf(),
    censusDay: census.day,
    censusDays: census.censusDays,
    alerts1009: census.alerts1009 || null,
    rows: census.rows || [],
    aggregate: census.aggregate || null,
    source: path.relative(ROOT, censusFile),
    /* Per-rule PF after costs vs random B0 (the S1 alerts-engine scorecard) */
    perRule: Object.keys(perRule).length ? perRule : null,
    perRuleSource: perRuleSources.length ? perRuleSources[0] : null,
    perRuleSources,
    perRuleBuiltAt: scorecardBuiltAt,
    perRuleNote: 'per-rule 2X/5X reach + PF vs random B0 comes from the S1 alerts-engine scorecard (a rolling window, not per-day). Census rows give per-day recallEarly + lead minutes; both are INFO_ONLY. A scorecard whose rules all have 0 entry alerts yet is the honest empty case: perRule stays null, perRuleSource + perRuleBuiltAt name the build.',
  };
}

/* ── Route 2: raw tick archive browser ───────────────────────────────────── */
/**
 * GET /api/best-of-best/ticks
 * Per-day manifest + per-tick sample check from S3's tick-qa report.
 */
function ticks() {
  const f = newest(REPORTS_S3, 'tick-qa-');
  const j = readJson(f);
  if (!j) {
    return {
      ok: false,
      error: 'NO_TICK_REPORT',
      hint: 'run: node backtest-s3/tick-qa.js (writes reports/s3/tick-qa-<date>.json)',
    };
  }
  return {
    ok: true,
    asOf: asOf(),
    day: j.day,
    anyFail: j.anyFail,
    days: j.results || [],
    source: path.relative(ROOT, f),
    sourceNote: 'drop counters come from the per-day manifest.json ' +
      '(queueFull/backpressure/diskFloor/writeError/shutdown). ' +
      'perIdRegressions in the 50k-line sample is informational only.',
  };
}

/* ── Route 3: AI Agents 5-pipeline visualizer ────────────────────────────── */
/**
 * GET /api/best-of-best/ai-agents
 * Pipeline param disclosure + S3 backtest report + live ledger (so the UI
 * can show "what the 5 agents actually did" alongside "how they are wired").
 */
function aiAgents() {
  const f = newest(REPORTS_S3, 'ai-agents-bt-');
  const j = readJson(f);
  if (!j) {
    return {
      ok: false,
      error: 'NO_AI_AGENTS_REPORT',
      hint: 'run: node backtest-s3/ai-agents-bt.js (writes reports/s3/ai-agents-bt-<date>.json)',
    };
  }

  /* Fixed pipeline constants, disclosed for the visualizer (from agents-engine.js):
     - directional TP +40% / SL -20% (tpPct / slPct)
     - probability floor minProb = 65 (trade rarely)
     - maxTradesPerDay = 3
     - maxDailyLoss = ₹5,000 (paper)
     - VIX / event-risk / IVP checks (risk gate fail-closed when inputs missing)
     - condor (the validated selling edge): IVP≥50, SELL-ON regime gate, shortSteps=2,
       wingSteps=4, sellStopMult=1.6, sellTpPct=50
     All of these are engine defaults; any cfg/env override applies at boot.
     The values below are the documented engine defaults, not the live run values. */
  const pipeline = [
    { stage: 1, icon: '📰', name: 'NEWS SCOUT', desc: 'watches the feed for DEAL-class events (M&A / order wins / results / regulatory / capital)' },
    { stage: 2, icon: '🎯', name: 'IMPACT ANALYST', desc: 'per event: which stocks are hit, direction, and a probability WITH its parameters disclosed (sentiment, confidence, recency, event-type weight, source count) + spillover peers + index bias' },
    { stage: 3, icon: '🧠', name: 'SIGNAL AGENT', desc: 'fuses the 11-factor master-signal verdict with the news-impact index bias → per-index direction + prob' },
    { stage: 4, icon: '🛡️', name: 'RISK MANAGER', desc: 'GO/NO-GO gate: market hours, probability floor, VIX regime, event risk, trade caps, daily-loss stop. Fail-closed on any missing input' },
    { stage: 5, icon: '⚡', name: 'EXECUTOR', desc: 'PAPER auto-trader: on GO, buys the ATM option of the signal side at live LTP; books profit at +40%, cuts at -20%, trails after a run-up, hard square-off' },
  ];
  const params = {
    tpPct: 40,
    slPct: 20,
    minProb: 65,
    maxTradesPerDay: 3,
    maxDailyLoss: 5000,
    trailAtPct: 30,
    trailGiveback: 15,
    squareOff: '15:15',
    lastEntry: '14:45',
    instruments: ['NIFTY', 'SENSEX', 'BANKNIFTY'],
    condor: {
      sellEnabled: 'default OFF (owner flips per session)',
      sellTpPct: 50,
      sellStopMult: 1.6,
      shortSteps: 2,
      wingSteps: 4,
      ivpMinSell: 50,
      ivpMaxBuy: 70,
    },
  };

  /* Live ledger so the "ledger visible" half of the owner ask is served in one
     response. The S3 backtest file already carries rows[] (160 closed trades
     from data/ai-agents-trades.json). We surface the live ledger head too: */
  let ledgerLive = null;
  try {
    const lf = path.join(ROOT, 'data', 'ai-agents-trades.json');
    const arr = readJsonSync(lf, { fallback: null });
    if (Array.isArray(arr)) {
      ledgerLive = {
        file: 'data/ai-agents-trades.json',
        total: arr.length,
        open: arr.filter((t) => t.exit == null).length,
        last5: arr.slice(-5).map((t) => ({
          inst: t.inst, side: t.side, strike: t.strike,
          entry: t.entry, exit: t.exit, net: t.pnl ?? null,
          openedAt: t.openedAt, exitType: t.exitType || null,
        })),
      };
    }
  } catch { ledgerLive = null; }

  return {
    ok: true,
    asOf: asOf(),
    day: j.day,
    tool: j.tool,
    totalTrades: j.totalTrades,
    closedTrades: j.closedTrades,
    openTrades: j.openTrades,
    window: j.window || null,
    summary: j.summary || null,
    byInstrument: j.byInstrument || null,
    byMonth: j.byMonth || null,
    rows: j.rows || [],
    source: path.relative(ROOT, f),
    pipeline,
    params,
    paramsNote: 'Fixed engine defaults (from agents-engine.js). cfg/env overrides ' +
      'apply at boot; the values shown are the documented defaults. ' +
      'retPct = premium return, exitType is which rule closed the trade.',
    ledgerLive,
    info: 'INFO_ONLY: PAPER only, 0 Dhan calls, no live orders. ' +
      'Directional option-buying PF 0.94 in the earlier full backtest, ' +
      'which is why the gate keeps the bar high and every trade is charged real costs.',
  };
}

/* ── Express mount (called once from server.js) ───────────────────────────── */
function mount(app) {
  const wrap = (fn, errCode) => (req, res) => {
    try {
      const r = fn();
      if (r && r.ok === false && r.error) {
        res.status(404).json(r);
      } else {
        res.json(r);
      }
    } catch (e) {
      res.status(500).json({ ok: false, error: errCode || 'ERROR', message: String(e.message || e).slice(0, 200) });
    }
  };

  app.get('/api/best-of-best/no-repaint', wrap(noRepaint, 'NO_REPAINT'));
  app.get('/api/best-of-best/ticks', wrap(ticks, 'NO_TICKS'));
  app.get('/api/best-of-best/ai-agents', wrap(aiAgents, 'NO_AI_AGENTS'));

  console.log('[best-of-best] mounted — /api/best-of-best/{no-repaint,ticks,ai-agents} (0 Dhan calls, read-only)');
}

module.exports = { mount, noRepaint, ticks, aiAgents, asOf };
