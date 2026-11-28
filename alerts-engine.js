'use strict';
/**
 * alerts-engine — one place that watches everything and tells the owner, loudest first.
 *
 * OWNER'S PRIMARY TARGET: catch stock and index option contracts that can go 2X / 5X / 25X as
 * early as possible. Every other alert stays on, quieter. Five priorities:
 *   P1 TARGET (loud) · P2 TRADE (normal) · P3 RISK & EXIT (short beep, open paper positions)
 *   P4 INFO (silent: log + digest + summary) · P5 SYSTEM (silent unless critical)
 *
 * HONESTY (binding — docs/187-196): no Greek or parameter rule has predicted option buys, and
 * implied vol already prices the moves that can be seen coming. So:
 *   · "Prob" beside a potential multiple is a MEASURED frequency from the bot's own recorded
 *     prices (alerts-prob.js), with n, sessions and window shown. A bucket with n < 30 (or with
 *     too few distinct underlying-days) shows "Prob n/a (n=…)" and the P1 candidate alert does
 *     NOT fire — the contract is recorded as "unmeasured".
 *   · 25X is LOTTERY, always: no CALL/PUT side, muted by default.
 *   · Every rule whose input is not available live is registered "NOT WIRED: <reason>" and
 *     never produces an alert. "PARTIAL" says exactly which half is missing.
 *   · Rules that are rules (EMA score, OI wall, squeeze) say so in the message: a rule, not a
 *     backtest.
 *
 * Read only. Alert only. No order code, no broker import. Live inputs are the running bot's own
 * HTTP APIs (in-process) and the files its recorders write; this module writes only under
 * data/alerts-engine/ and config/alerts.json (the settings page).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { dataPath } = require('./data-paths.js');
const { writeFileAtomicSync, writeJsonSync, readJsonSync } = require('./safe-write');
const prob = require('./alerts-prob.js');
const CTX = require('./alert-context.js');   // 26-11: eventAt / delay / stock track / chain link next to each alert
const CN = require('./contract-name.js');   // owner's contract name (docs/252): 'NIFTY 14 OCT 2026 PE 24850.00'
/* A catch that keeps its fallback still says what happened (PERF-DEBT T14): one line per site per minute. */
const _warnAt = new Map();
function warnOnce(where, e) {
  const now = Date.now(); if (now - (_warnAt.get(where) || 0) < 60e3) return; _warnAt.set(where, now);
  console.warn(`[alerts-engine] ${where}: ${e && e.message ? e.message : e}`);
}
const mismatch = require('./oi-mismatch.js');
const writingFlow = require('./writing-flow.js');

const IST = 5.5 * 3600e3;
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
const NMIN = CLOSE - OPEN + 1;                       // minute slots 09:15 … 15:30
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const SQUEEZE_FINAL_GRACE_MS = 90e3;   // T156: a fetched 5-min chart bar is final only this long after its close
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hmOf = (ms) => hm(minIST(ms));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dMon = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? `${d.slice(8, 10)}-${MON[Number(d.slice(5, 7)) - 1]}` : String(d || '—'));
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
/* T86 (docs/198 §61): the index chain inputs — [inst, route, chainAt required]. All three are Dhan chains. */
const CHAIN_SOURCES = Object.freeze([
  ['NIFTY', '/api/nifty/options/analytics', false],
  ['BANKNIFTY', '/api/banknifty/options/analytics', false],
  ['SENSEX', '/api/index-chain/latest?inst=SENSEX', true],
]);
const CHAIN_MAX_AGE_MS = 60e3;   // a chain that ARRIVED more than 60 s ago is stale (bot loop reads every ~4.5 s + lane wait)
const inr = (v) => (isNum(v) ? '₹' + Math.round(v).toLocaleString('en-IN') : '—');
const px = (v) => (isNum(v) ? '₹' + v.toFixed(2) : '—');

/* ════════════════════════════════════════════════════════════════════════════════════════════
   1. THE RULE REGISTRY — 26 types, each with its priority, its family (for dedupe/upgrade), its
      wiring status and its defaults. The settings page renders this list as-is.
   ════════════════════════════════════════════════════════════════════════════════════════════ */
const RULES = [
  // P1 TARGET
  { id: 'cand2x', n: 1, p: 'P1', name: '2X candidate', family: 'candidate', wired: 'LIVE',
    uses: 'measured table (alerts-prob.js) × live premium from the index chain polls and the blast-watch minute record',
    note: 'fires when measured P(≥2X by close) ≥ prob AND potential ≥ 2, bucket n ≥ minN',
    defaults: { prob: 0.30, potential: 2, minPremium: 1 } },
  { id: 'cand5x', n: 2, p: 'P1', name: '5X candidate', family: 'candidate', wired: 'LIVE',
    uses: 'same as 2X candidate', note: 'fires when measured P(≥5X by close) ≥ prob AND potential ≥ 5; an upgrade of a 2X alert re-alerts inside 15 min',
    defaults: { prob: 0.10, potential: 5, minPremium: 1 } },
  { id: 'milestone', n: 3, p: 'P1', name: 'Multiplier milestone from day low', family: 'milestone', wired: 'LIVE',
    uses: 'today\'s minute prices: data/opt-candles (index) and data/blast-watch/min (stock)',
    note: 'a FACT, not a forecast: premium is k× its lowest price today, with the minutes it took. Levels below loudFrom are logged, not pushed (replay of 2026-10-08: 1,097 of 1,529 milestones were 1.5X)',
    defaults: { levels: [1.5, 2, 3, 5, 10, 25], minLow: 1, loudFrom: 2 } },
  { id: 'oiWallSqueeze', n: 4, p: 'P1', name: 'OI wall squeeze', family: 'oiwall', wired: 'PARTIAL',
    partial: 'index only (NIFTY, BANKNIFTY, SENSEX chains). A stock\'s 7 recorded strikes are not its whole chain, so its biggest wall is unknown.',
    uses: '/api/*/options/analytics (OI per strike, spot) + /api/chart/candles 5m (ATR14)',
    note: 'spot within atrMult × ATR of the biggest OI wall AND that wall\'s OI down ≥ unwindPct% in lookbackMin — a rule, not a backtest',
    defaults: { atrMult: 0.5, unwindPct: 2, lookbackMin: 15 } },
  { id: 'silentBuildup', n: 5, p: 'P1', name: 'Silent build-up', family: 'silent', wired: 'PARTIAL',
    partial: 'stocks only, and the OI is NSE "OI spurts – underlyings": futures AND options of the stock combined (no futures-only live OI exists in the bot), refreshed every ~3 min. Index futures OI: not available.',
    uses: 'nse-sources.oiUnderlyings() (latestOI, underlyingValue)',
    note: 'price flat (|move| < flatPct%) while OI rose > oiUpPct% in lookbackMin — a rule, not a backtest',
    defaults: { oiUpPct: 3, flatPct: 0.3, lookbackMin: 15 } },
  // P2 TRADE
  { id: 'emaCross', n: 6, p: 'P2', name: 'EMA 9/21 cross (score ≥ 8, all gates)', family: 'ema', wired: 'LIVE',
    uses: 'the EMA 9/21 scanner\'s stored cards, cards-<day>.jsonl in the folder named by config/alerts.json inputs.emaCardsDir (read only; fields read defensively — the scanner is being changed)',
    note: 'state ELIGIBLE, no blocking gate, score ≥ minScore/10, bar closed in the last 10 min; replayed catch-up cards are skipped',
    defaults: { minScore: 8, maxAgeMin: 10 } },
  { id: 'oiPriceMismatch', n: 7, p: 'P2', name: 'OI–price mismatch (strength ≥ 7, types 1–9)', family: 'mismatch', wired: 'PARTIAL',
    partial: 'stocks: the 210-stock chain sweep reaches each symbol every ~41-42 min (measured 2026-10-01…10-08; 14 min in September), so a stock\'s window is its previous sweep, not 15 min — the real window is on every alert; stock types 3-5 use NSE OI spurts (futures + options combined, ~3 min). Index: no futures OI in the bot — types 3-5 use the polled strikes\' total option OI. A symbol needs minHist baseline samples of its own changes before any strength exists (stocks seeded from the archive; index builds live, ~1 session).',
    uses: 'oi-mismatch.js over: index chain polls (Dhan: /api/nifty|banknifty/options/analytics, SENSEX /api/index-chain/latest — T86), data/stock-options/<day>.jsonl (sweep), nse-sources.oiUnderlyings()',
    note: 'nine OI-vs-price divergences (docs/204), strength 1-10 = 2.5 × geometric mean of the legs\' z-scores against the symbol\'s own history (each z capped at 4). DESCRIPTIVE: OI build-up rules measured no edge (OI panel −2.7 pts vs market, 20 sessions); every alert carries a forward scorecard and is "unmeasured" until its type has n ≥ 30 outcomes',
    defaults: { minStrength: 7, lookbackMin: 15, zMin: 1, minHist: 20 } },
  { id: 'ivSpike', n: 8, p: 'P2', name: 'IV spike (ATM IV +3 pts in 15 min)', family: 'iv', wired: 'PARTIAL',
    partial: 'index only. Stock option IV exists only in the 210-stock chain sweep, which is not read per minute here.',
    uses: '/api/*/options/analytics (iv per strike)', note: 'ATM IV = mean of CE and PE IV at the ATM strike',
    defaults: { points: 3, lookbackMin: 15 } },
  { id: 'volBurst', n: 9, p: 'P2', name: 'Strike volume burst', family: 'vol', wired: 'LIVE',
    uses: 'stock: day volume per minute (blast-watch record); index: chain volume per poll',
    note: 'volume of the 5-min bar that just closed > mult × the average of the previous `bars` 5-min bars, and at least minVolumeLots lots, with an average of at least minAvgLots lots (a 3× burst of a contract that trades ten lots a day is noise: measured 1,740 alerts on 2026-10-08 without the floor at 1-min bars)',
    defaults: { mult: 3, bars: 20, minVolumeLots: 20, minAvgLots: 1 } },
  { id: 'oiWallShift', n: 10, p: 'P2', name: 'OI wall shifted', family: 'wallshift', wired: 'PARTIAL',
    partial: 'index only (see OI wall squeeze).', uses: '/api/*/options/analytics',
    note: 'the strike with the most CE (or PE) OI moved ≥ minStrikes strikes from where it was lookbackMin ago, and held for two polls',
    defaults: { minStrikes: 1, lookbackMin: 15 } },
  { id: 'squeezeBreakout', n: 11, p: 'P2', name: 'Range breakout after squeeze', family: 'squeeze', wired: 'PARTIAL',
    partial: 'index only. 210 stock candle sets every 5 minutes would be 210 broker history calls on the shared lane.',
    uses: '/api/chart/candles 5m for NIFTY, BANKNIFTY, SENSEX',
    note: 'Bollinger(20,2) width of the previous bar in its lowest pctile% of the last `history` bars, and the last closed bar closed outside the band — a rule, not a backtest',
    defaults: { bbLen: 20, bbStd: 2, pctile: 20, history: 120 } },
  { id: 'lottery', n: 12, p: 'P2', name: '25X LOTTERY', family: 'lottery', wired: 'LIVE',
    uses: 'measured table, P(≥25X by close)', note: 'never a side. Muted by default. Measured frequency ≥ minProb in a measured bucket.',
    defaults: { minProb: 0.005 } },
  // P3 RISK & EXIT
  { id: 'posPremium', n: 13, p: 'P3', name: 'Open position: +40% book half / +60% target / −30% SL', family: 'pospnl', wired: 'LIVE',
    uses: '/api/positions (every paper engine) + live premium', note: 'P&L % from the position\'s side: a short leg gains when the premium falls',
    defaults: { bookPct: 40, targetPct: 60, slPct: -30 } },
  { id: 'trailExit', n: 14, p: 'P3', name: 'Trail exit (5-min close × EMA21 / Supertrend flip)', family: 'trail', wired: 'LIVE',
    uses: '5-min bars of the leg\'s premium built from today\'s minute closes', note: 'needs 22 closed 5-min bars of the leg; high/low of a bar are of minute closes',
    defaults: { ema: 21, stLen: 10, stMult: 3 } },
  { id: 'ivCrush', n: 15, p: 'P3', name: 'IV crush on an open position', family: 'ivcrush', wired: 'PARTIAL',
    partial: 'index legs only (stock option IV not read per minute).', uses: '/api/*/options/analytics iv of the leg',
    note: 'leg IV fell ≥ points from its highest reading while held today', defaults: { points: 3 } },
  { id: 'eodReminder', n: 16, p: 'P3', name: '15:00 reminder · 15:15 square-off', family: 'eod', wired: 'LIVE',
    uses: '/api/positions', note: 'only when a paper position is open', defaults: { reminderAt: '15:00', squareOffAt: '15:15' } },
  { id: 'dayStop', n: 17, p: 'P3', name: 'Daily loss limit / 2 consecutive losses', family: 'daystop', wired: 'LIVE',
    uses: 'paper trade ledgers in data/ (read only)', note: 'closed paper trades of today, every engine together',
    defaults: { dailyLossRs: 10000, consecutiveLosses: 2 } },   // owner's risk.max_daily_loss_rs (option-system wins), was 3000
  // P4 INFO
  { id: 'news', n: 18, p: 'P4', name: 'News-lane score ≥ 7', family: 'news', wired: 'LIVE',
    uses: 'data/news-panel/<day>.jsonl (score, side, symbols)', note: 'measured: news does not predict the move (3 of 187) — information only',
    defaults: { minScore: 7 } },
  { id: 'events', n: 19, p: 'P4', name: 'Results / events in the next 3 days', family: 'events', wired: 'LIVE',
    uses: 'bt-data/board-meetings.json + /api/catalyst-calendar (F&O stocks only)', note: 'says WHEN, not which way',
    defaults: { days: 3 } },
  { id: 'banList', n: 20, p: 'P4', name: 'F&O ban list changes', family: 'ban', wired: 'LIVE',
    uses: 'nse-sources.banList() (NSE fo_secban file)', note: '', defaults: {} },
  { id: 'indexTrend', n: 21, p: 'P4', name: 'NIFTY / BANKNIFTY 15-min EMA 9/21 trend change', family: 'trend', wired: 'LIVE',
    uses: '/api/chart/candles tf=15 (ema9, ema21)', note: 'compared on the last two CLOSED 15-min bars', defaults: { insts: ['NIFTY', 'BANKNIFTY'] } },
  { id: 'expiryDay', n: 22, p: 'P4', name: 'Expiry-day notice', family: 'expiry', wired: 'LIVE',
    uses: 'instrument-registry.nextExpiry (holiday-adjusted) + the stock expiry in the blast-watch record', note: '', defaults: {} },
  // P5 SYSTEM
  { id: 'dataHealth', n: 23, p: 'P5', name: 'Data stale / WS disconnect / token / Data API plan', family: 'health', wired: 'PARTIAL',
    partial: 'Data API plan "not Active": NOT WIRED — no endpoint in the bot reports the Dhan Data API subscription state. Stale data, WS disconnect/reconnect and token state are live.',
    uses: '/api/data-health, /api/data-panel (feeds), /api/dhan/token', note: 'critical (delivered) = stale > staleMin during market hours, or token not VALID / < tokenHoursLeft h',
    defaults: { staleMin: 5, tokenHoursLeft: 1 } },
  { id: 'rateLimit', n: 24, p: 'P5', name: 'Option-chain rate-limit hit / missing data > 10%', family: 'ratelimit', wired: 'LIVE',
    uses: '/api/data-panel (lane refusals, overLimit, feed coverage) + the blast-watch minute record (contracts without a price)',
    note: 'missing > missingPct% of the watched universe is critical', defaults: { missingPct: 10 } },
  // PHASE 1D — CALL / PUT writing (writing-flow.js, docs/207). Thresholds come from config/option-system.json
  // (writing.alert_heavy_strength, writing.alert_covering_strength, oi.wall_near_atr) — the single source of numbers.
  { id: 'heavyWriting', n: 25, p: 'P2', name: 'Heavy CALL / PUT writing (strength ≥ writing.alert_heavy_strength, 8)', family: 'writing', wired: 'PARTIAL',
    partial: 'index: NIFTY, BANKNIFTY, SENSEX chain polls only. Stock: only the blast-watch ladder strikes (ATM ±3 today, ±5 after the ladder change) — the 210-stock sweep (~42 min) cannot give a 5-minute window. A strike needs 5 earlier windows of its own before it has a strength (09:50 at the earliest on 5-min candles).',
    uses: 'writing-flow.js over the index chain polls and data/blast-watch/min (per-minute LTP + OI)',
    note: 'CE (PE) OI up ≥ writing.oi_change_min_pct with the premium not up, on the 5-min candle that just closed; strength = |OI Δ contracts| ÷ that strike\'s 20-window average × 2.5. DESCRIPTIVE ("estimated from OI + premium"): OI build-up rules measured no edge (OI panel −2.95 pts vs following the market, 20 sessions); every alert carries a forward outcome log and is "unmeasured" until its type has n ≥ 30',
    defaults: { minContracts: 20 } },
  { id: 'writersCovering', n: 26, p: 'P1', name: 'CALL / PUT writers covering near spot (strength ≥ writing.alert_covering_strength, 7)', family: 'covering', wired: 'PARTIAL',
    partial: 'same inputs as heavy writing; "near spot" needs ATR14 of 5-min spot bars built from minute prices (from ~10:30), and that ATR is of minute closes, so it understates a true ATR.',
    uses: 'writing-flow.js (CSC / PSC rows) + ATR14 of the underlying\'s 5-min bars',
    note: 'CE (PE) OI down ≥ writing.oi_change_min_pct with the premium up ≥ writing.premium_change_min_pct, strike within oi.wall_near_atr × ATR of spot. DESCRIPTIVE — a short-covering reading is not a measured squeeze; forward outcome log, "unmeasured" until n ≥ 30',
    defaults: { minContracts: 20 } },
  // 10-10-2026 — the live news diagram (news-diagram.js, docs/220). DESCRIPTIVE: news does not predict the move
  // (measured: 3 of 187 big moves had an unscheduled leading cause in the news). Input: the builder's
  // data/news-report/diagram-events-<day>.jsonl, read incrementally; each event names the item that caused it.
  { id: 'newsDiagramScore', n: 27, p: 'P2', name: 'News update: a new item takes a stock to score ≥ 8', family: 'newsdiag', wired: 'LIVE',
    uses: 'data/news-report/diagram-events-<day>.jsonl (type "score", written by the news diagram builder)',
    note: 'P1 when the item is a raw NSE filing no newspaper has carried yet; cooldown cooldownMin per stock; deduped by item id. DESCRIPTIVE — context, not a signal (news led 3 of 187 big moves)',
    defaults: { minScore: 8, cooldownMin: 15 } },
  { id: 'newsDiagramFlip', n: 28, p: 'P2', name: 'News side flip (CALL / PUT / WAIT)', family: 'newsflip', wired: 'LIVE',
    uses: 'data/news-report/diagram-events-<day>.jsonl (type "flip")',
    note: 'the stock\'s news side changed after a new item (old → new, reason, source link); cooldown cooldownMin per stock. DESCRIPTIVE — the side is news-speed\'s fixed rule, not a forecast',
    defaults: { cooldownMin: 15 } },
  { id: 'newsDiagramHealth', n: 29, p: 'P5', name: 'News feed BLOCKED 3 runs in a row / news builder error', family: 'newshealth', wired: 'LIVE',
    uses: 'data/news-report/diagram-events-<day>.jsonl (types "feed", "builder")',
    note: 'critical (delivered): a source BLOCKED blockedRunsToBackoff runs in a row (the builder then reads it every backoffMin, config/news-diagram.json), or the builder threw',
    defaults: {} },
  // 10-10-2026 — the Early Buzz Lane (buzz-lane.js, docs/221). UNVERIFIED until CONFIRMED; never a side. Input:
  // data/buzz/events-<day>.jsonl, read incrementally; each event names its buzz item.
  { id: 'buzzCorroborating', n: 30, p: 'P4', name: '[BUZZ][UNVERIFIED] buzz CORROBORATING with strength ≥ 7', family: 'buzz', wired: 'LIVE',
    uses: 'data/buzz/events-<day>.jsonl (type "corroborating", written by the buzz lane)',
    note: 'info only: "STOCK — type — n sources in m min — CORROBORATING — not confirmed"; once per item. UNVERIFIED — no score, no side',
    defaults: { minStrength: 7 } },
  { id: 'buzzConfirmed', n: 31, p: 'P2', name: 'Buzz CONFIRMED (filing / company release / tier-1 newspaper) — first buzz NN min earlier', family: 'buzzconf', wired: 'LIVE',
    uses: 'data/buzz/events-<day>.jsonl (type "confirmed")',
    note: 'the normal news alert shape with "first buzz NN min earlier"; the score stays news-speed\'s fixed rule. DESCRIPTIVE — news does not predict the move (measured 3 of 187)',
    defaults: {} },
  { id: 'buzzDenied', n: 32, p: 'P4', name: 'Buzz DENIED (NSE News / Rumour Verification clarification)', family: 'buzzden', wired: 'LIVE',
    uses: 'data/buzz/events-<day>.jsonl (type "denied")', note: 'info only, with the clarification link', defaults: {} },
  { id: 'buzzPreMove', n: 33, p: 'P4', name: 'Market moved before public news (price ≥ 2% / OI ≥ 3% since the first buzz)', family: 'buzzmove', wired: 'LIVE',
    uses: 'data/buzz/events-<day>.jsonl (type "premove"; thresholds config/buzz-sources.json preMove)', note: 'info only, once per item; the buzz is still UNVERIFIED', defaults: {} },
  { id: 'buzzHealth', n: 34, p: 'P5', name: 'Buzz source BLOCKED (e.g. Reddit 403 / 429) — backed off', family: 'buzzhealth', wired: 'LIVE',
    uses: 'data/buzz/events-<day>.jsonl (type "health")', note: 'logged: a public source refused blockedRunsToP5 polls in a row; the lane backs off (Retry-After honoured)', defaults: {} },
  // 11-10-2026 — config-guard.js (owner order: "any config change without a config_changes entry → startup warning +
  // P5 alert"). Raised once per incident at the bot's start, always critical, so it is delivered even when muted.
  { id: 'configUnlogged', n: 35, p: 'P5', name: 'Config file changed with no change-log entry (checked at startup)', family: 'configguard', wired: 'LIVE',
    uses: 'config-guard.js: config/option-system.json vs data/option-system/changes.jsonl, config/alerts.json vs data/alerts-engine/mute-changes.jsonl + config-changes.jsonl (fingerprints in data/config-guard/)',
    note: 'critical (delivered): keys whose value on disk is not the last logged value — old → new listed; who/when is unknown by definition (no log row). Also: file unreadable, deleted, change log shortened',
    defaults: {} },
  // 11-10-2026 — token-sources.js (owner order: "if two token sources disagree → P5 critical alert", docs/240).
  { id: 'tokenSourceMismatch', n: 36, p: 'P5', name: 'Dhan token sources disagree (checked at startup)', family: 'tokensources', wired: 'LIVE',
    uses: 'token-sources.js: data/dhan-token.json (TokenManager, dhan-auth.js) vs the in-process served token vs DHAN_ACCESS_TOKEN (legacy, must be unset); fingerprints only (GET /api/token/sources)',
    note: 'critical (delivered): two present sources with different fingerprints, or the legacy DHAN_ACCESS_TOKEN still set. Never carries a token — sha256 first 8 hex only',
    defaults: {} },
  // 11-10-2026 — restart-note.js (owner order: "after a PC restart, tell me to resume the autopilot sessions").
  { id: 'pcRestart', n: 37, p: 'P4', name: 'PC / bot restarted — resume the S1 / S2 autopilot sessions (checked at startup)', family: 'pcrestart', wired: 'LIVE',
    uses: 'restart-note.js: data/logs/last-shutdown.json (boot-reasons.js clean-shutdown marker, read before boot-reasons consumes it) + os.uptime(); one line per raise in data/logs/restart-notes.jsonl (read by the DAILY-REPORT writer)',
    note: 'ONE alert per start when the previous run did not shut down cleanly OR the machine has been up < 15 min (a PC restart). P4: logged + feed, not pushed',
    defaults: {} },
  // 12-10-2026 — T72: the three PROMPT-OPTION-SYSTEM §8 types that had no engine rule (#6, #8, #19). Point-in-time inputs
  // only: CLOSED 5-min candles (a forming bar is never read) and chain polls taken at or before the evaluation time.
  // #6 and #8 start INFO_ONLY (startInfoOnly: a config without the key is INFO_ONLY too) — logged + measured by
  // alert-scorecard.js, not delivered, until the rule beats random with n ≥ 30. #19 is P3 (never INFO_ONLY).
  { id: 'squeezeReversal', n: 38, p: 'P1', name: 'Squeeze reversal at an OI wall (§8 #6)', family: 'sqrev', wired: 'PARTIAL', startInfoOnly: true,
    partial: 'index only (NIFTY, BANKNIFTY, SENSEX chain polls): a stock\'s 7 recorded strikes are not its whole chain, so its biggest wall is unknown.',
    uses: 'index chain polls (biggest CE / PE OI wall, OI per strike) + /api/chart/candles 5m (closed bars, ATR14)',
    note: 'TOP: the 5-min bar before the last closed one made the session high within atrMult × ATR of the biggest CE wall while that wall\'s OI fell ≥ unwindPct% in lookbackMin (writers covering = the squeeze), the last closed bar closed below that bar\'s low, and the CE wall is still the same strike (the wall held) → PUT. BOTTOM = mirror with the PE wall → CALL. A rule, not a backtest — INFO_ONLY until it beats random with n ≥ 30',
    defaults: { atrMult: 0.5, unwindPct: 2, lookbackMin: 15 } },
  { id: 'reversalTopBottom', n: 39, p: 'P2', name: 'Reversal TOP / BOTTOM with stock + option success % and n (§8 #8)', family: 'reversal', wired: 'PARTIAL', startInfoOnly: true,
    partial: 'index only (NIFTY, BANKNIFTY, SENSEX 5-min candles from /api/chart/candles): stocks need the EMA scanner\'s multi-day 1-min bars, which the alerts engine is not given. Index volume is absent (signal 5 null); the ORB level needs 1-min bars (signal 8 uses the session extreme only); signals 6 / 7 are null when writing-flow / the mismatch log have nothing for the bar.',
    uses: 'reversal-engine.js scanSymbol (the same code as the REVERSAL tab and the walk-forward) on closed 5-min bars + its success lines (bt-data/reversal-wf-result.json OOS lookup, data/reversal/outcomes-*.jsonl paper)',
    note: 'a confirmed candidate (signal 9) whose engine side is PUT / CALL (shown ≥ reversal.trade_min_score, no gate), decided in the last maxAgeMin minutes. The message carries the same-combination Stock / Option success % with n (n < 30 → "Not enough data") and the family\'s walk-forward verdict (FAILED: PF 0.576 < 1.3) — INFO_ONLY until it beats random with n ≥ 30',
    defaults: { maxAgeMin: 10 } },
  { id: 'revAgainstOpen', n: 40, p: 'P3', name: 'Reversal against an open paper trade — exit warning (§8 #19)', family: 'revexit', wired: 'PARTIAL',
    partial: 'index positions only (the reversal scan runs on index 5-min candles). A neutral position (straddle / strangle: as many bullish as bearish legs) has no direction to be against.',
    uses: '/api/positions (every paper engine) + the reversal scan above',
    note: 'a confirmed reversal (signal 9, shown ≥ minScore) decided AFTER the position\'s entry and in the last maxAgeMin minutes, against the position\'s direction (long CE / short PE = up; long PE / short CE = down). A WARNING for an open PAPER position — never an order, never INFO_ONLY (P3)',
    defaults: { minScore: 5, maxAgeMin: 10 } },
  // 13-10-2026 — T164 (docs/227 §12): a published outlook that can never be graded must not stay silent.
  { id: 'outlookGradeMissed', n: 41, p: 'P5', name: 'Outlook not graded: its target trading day has no NIFTY bar (checked at startup)', family: 'outlookgrade', wired: 'LIVE',
    uses: 'outlook.js gradeCheck: data/outlook accuracy records (read only) vs the NIFTY daily bars on disk + the outlook nifty cache; market-calendar decides trading days',
    note: 'critical (delivered): ONE alert per target day (onceKey) whose target is a trading day BEFORE today with actual null and no NIFTY bar (the bar for today comes with the 20:00 evening job) — a holiday / weekend target is noSession, a future target is pending, never missed. Listed in GET /api/outlook/accuracy missedGrades[]',
    defaults: {} },
];
const RULE = Object.fromEntries(RULES.map((r) => [r.id, r]));
/* T71 (S2 request 2026-10-12 11:15): the PROMPT-OPTION-SYSTEM §8 alert-type number each engine rule raises (a list when a
   rule covers several). Rules the spec does not list (news diagram, buzz lane, config guard, token sources, restart
   note) → null. GET /api/alerts-engine/settings rules[].spec8. */
const SPEC8 = Object.freeze({
  cand2x: 1, cand5x: 2, milestone: 3, oiWallSqueeze: 4, writersCovering: 4, silentBuildup: 5, squeezeReversal: 6,
  emaCross: 7, reversalTopBottom: 8, oiPriceMismatch: 9, heavyWriting: 10, oiWallShift: 11, ivSpike: 12, volBurst: 13, squeezeBreakout: 14, lottery: 15,
  posPremium: 16, trailExit: 17, ivCrush: 18, revAgainstOpen: 19, eodReminder: 20, dayStop: 21,
  news: 22, events: 23, banList: 24, indexTrend: 25, expiryDay: 26, dataHealth: 27, rateLimit: 28,
});
const spec8Of = (id) => (Object.prototype.hasOwnProperty.call(SPEC8, id) ? SPEC8[id] : null);
const SOUND = { P1: 'loud', P2: 'normal', P3: 'beep', P4: 'none', P5: 'none' };

/* ── the owner's per-type mute (docs/202 §Per-type mute) — DELIVERY ONLY. A muted type is still detected,
   logged, counted in the summary and outcome-measured exactly as before.
     Sound OFF   → the alert is SHOWN everywhere an un-muted alert is (feed, stream, inbox, toast), with
                   sound 'none' and soundMuted:true (the page draws a small 🔕).
     Enabled OFF → held 'muted (owner)': hidden from the feed / stream the UI reads (opt-in ?includeMuted=1
                   for audits), never sent to the inbox / toast; still in alerts-<day>.jsonl, the summary
                   and the outcome measurement. Disabling needs confirm:true and is logged.
   Locks: a P3 type (risk & exit of an open paper position) can never be disabled, only silenced; a P5 type
   can be disabled, but a single P5 alert with critical:true is always delivered (its sound CAN be off). */
const MUTE_LOCK = Object.freeze({ P3: 'P3 always on (owner rule)', P5: 'critical P5 alerts are always delivered' });
const muteLock = (id) => { const r = RULE[id]; return { lockedEnabled: !!r && r.p === 'P3', lockReason: r ? MUTE_LOCK[r.p] || null : null }; };
const OWNER_MUTED = 'muted (owner)';
/** an alert hidden by the owner's Enabled-OFF switch (logged + measured, not listed) */
const isOwnerMuted = (a) => !!a && a.held === OWNER_MUTED;

/** mute-changes.jsonl rows → one row per changed field, newest first (T58). Three on-disk shapes:
      POST /mute (current)  {at, via, type, from, to, confirm, ip, origin}
      POST /mute (older)    {at, via, type, was, now}
      POST /settings        {at, via:'settings', before:{<type>:{sound,enabled}}, after:{…}, confirm} — only
                            non-default types are stored, so a missing type/field means the default (true).
    who = row.who, else "ip · origin", else null. reason = row.reason or null (the mute log has no reason yet). */
function muteChangeRows(lines) {
  const out = [];
  const FIELDS = ['sound', 'enabled'];
  const val = (m, f) => !(m && typeof m === 'object' && m[f] === false);
  const whoOf = (r) => (typeof r.who === 'string' && r.who) || ([r.ip, r.origin].filter(Boolean).join(' · ') || null);
  (Array.isArray(lines) ? lines : []).forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const base = { at: r.at || null, who: whoOf(r), reason: (typeof r.reason === 'string' && r.reason) || null, via: r.via || null, confirm: r.confirm === true, _i: i };
    const pair = r.from || r.to ? [r.from, r.to] : r.was || r.now ? [r.was, r.now] : null;
    if (r.type && pair) {
      for (const f of FIELDS) { const o = val(pair[0], f), n = val(pair[1], f); if (o !== n) out.push({ ...base, rule: r.type, field: f, old: o, new: n }); }
    } else if (r.before || r.after) {
      const b = r.before || {}, a = r.after || {};
      for (const t of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
        for (const f of FIELDS) { const o = val(b[t], f), n = val(a[t], f); if (o !== n) out.push({ ...base, rule: t, field: f, old: o, new: n }); }
      }
    }
  });
  /* newest first; same time → later line first */
  out.sort((x, y) => (String(y.at || '') < String(x.at || '') ? -1 : String(y.at || '') > String(x.at || '') ? 1 : y._i - x._i));
  return out.map(({ _i, ...r }) => r);
}

/* ── the owner's daily P2 trade-alert cap (owner order 2026-10-11, docs/202 §Daily P2 trade-alert cap) — DELIVERY ONLY.
   A "P2 trade alert" = a P2 alert of one of these rules that names a CALL / PUT side or a strike:
     emaCross (side) · volBurst (contract) · squeezeBreakout (side) · heavyWriting (strike) · lottery (contract;
     muted by default, so it never uses the budget unless unmuted) · newsDiagramScore / newsDiagramFlip (only
     when the side is CALL or PUT — WAIT does not count; a raw-filing newsDiagramScore is P1 and never counts).
   Never counted: oiPriceMismatch (symbol + type, no side, no strike), ivSpike (index, no side), oiWallShift (a
   wall location, no tradable leg or side), buzzConfirmed (side always WAIT).
   Once cap.p2TradePerDay of them were DELIVERED on an IST day, a further one is delivered only when its score /
   strength (1-10) ≥ cap.p2OverflowMinScore; otherwise held 'capped (daily P2 limit N; score < S)' — still in
   alerts-<day>.jsonl, the summary and the outcome measurement (the scorecard needs every alert). An alert with
   no 1-10 score (volBurst, squeezeBreakout, lottery without a blast score) cannot pass the overflow gate.
   cap.p2TradePerDay = 0 means no cap (the default; config/alerts.json holds the owner's 30). */
const P2_TRADE_RULES = Object.freeze(['emaCross', 'volBurst', 'squeezeBreakout', 'heavyWriting', 'lottery', 'newsDiagramScore', 'newsDiagramFlip', 'reversalTopBottom']);
const P2_TRADE_NEVER = Object.freeze({ oiPriceMismatch: 'symbol + mismatch type: no side, no strike', ivSpike: 'index ATM IV: no side, no strike',
  oiWallShift: 'an OI wall location (old → new strike), not a tradable leg; no side', buzzConfirmed: 'side is always WAIT' });
/** does this (built) alert count against the daily P2 trade cap? */
function isP2Trade(a) {
  if (!a || a.priority !== 'P2' || !P2_TRADE_RULES.includes(a.rule)) return false;
  const f = a.fields || {};
  const side = /^(CALL|PUT)$/.test(String(f.side || ''));
  const strike = (a.contract && isNum(Number(a.contract.strike)) && a.contract.strike !== null) || (f.writing && isNum(f.writing.strike));
  return !!(side || strike);
}
/** the alert's 1-10 score / strength, or null: fields.writing.strength, else the last "x/10" in fields.score */
function alertScore(a) {
  const f = (a && a.fields) || {};
  if (f.writing && isNum(f.writing.strength)) return f.writing.strength;
  if (isNum(f.score)) return f.score;
  const m = String(f.score == null ? '' : f.score).match(/(\d+(?:\.\d+)?)\s*\/\s*10(?!\d)/g);
  if (!m) return null;
  const v = Number(m[m.length - 1].replace(/\s*\/\s*10$/, ''));
  return isNum(v) ? v : null;
}
/* ── INFO_ONLY by evidence (T38, owner order 2026-10-11; TEAM-PROTOCOL §5 "disable a broken non-P3 alert type with
   confirm log + reason"). config rules.<id>.infoOnly = true: the rule is still evaluated, logged in alerts-<day>.jsonl,
   outcome-measured (summary + alert-scorecard.js) and LISTED in the feed / stream with infoOnly:true and an
   [INFO_ONLY] tag — but never toast / sound / inbox-delivered and never counted against the daily P2 trade cap.
   Set only through the logged settings path (who + reason with n / PF / B0 percentile → config-changes.jsonl).
   Locks: a P3 rule can never be INFO_ONLY (validator refuses); a critical P5 alert is always delivered. */
const INFO_ONLY = 'INFO_ONLY (scorecard: did not beat random — logged and measured, not delivered)';
const isInfoOnly = (a) => !!a && a.infoOnly === true;
const CAPPED = 'capped';
const isCapped = (a) => !!a && typeof a.held === 'string' && a.held.startsWith(CAPPED + ' (');
/** the day's cap counters, counted from that day's alert rows (the log is the truth after a restart) */
function p2CapCount(day, rows) {
  const c = { day, deliveredP2Trade: 0, cappedP2Trade: 0, overflowDelivered: 0 };
  for (const a of rows || []) {
    if (!a || !a.p2Trade) continue;
    if (isCapped(a)) c.cappedP2Trade++;
    else if (!a.held) { c.deliveredP2Trade++; if (a.p2Overflow) c.overflowDelivered++; }
  }
  return c;
}

function defaultConfig() {
  return {
    version: 1,
    quiet: false,                    // quiet mode: only P1 is delivered (everything is still logged)
    muteLottery: true,               // 25X LOTTERY logged, never delivered, unless unmuted
    dedupeMin: 15,
    budgetRs: 25000,
    maxPerTickPerRule: 5,            // a flood guard: the rest of a tick's matches are counted, not sent
    /* daily P2 trade-alert cap (see P2_TRADE_RULES): 0 = no cap; after p2TradePerDay delivered, only score ≥ p2OverflowMinScore */
    cap: { p2TradePerDay: 0, p2OverflowMinScore: 9 },
    publicBaseUrl: 'http://localhost:3000',
    /* Telegram REMOVED by the owner (2026-09-14, A16 2026-10-12): no telegram / telegramDigest / telegramPriorities keys */
    channels: { inbox: true, toast: true, sound: true },
    prob: { minN: 30, minClusters: 5, potentialProb: 0.10, indexFrom: '2026-09-15' },
    inputs: { emaCardsDir: null },   // rule 6's source folder, relative to the repo — set in config/alerts.json
    schedule: { digestAt: '09:00', summaryAt: '15:45' },        // live evaluation is 09:15–15:30 (fixed: the session)
    /* startInfoOnly (T72): a new, unmeasured rule is INFO_ONLY by default — a config file without the key stays safe */
    rules: Object.fromEntries(RULES.map((r) => [r.id, { on: r.wired !== 'NOT WIRED', ...(r.startInfoOnly ? { infoOnly: true } : {}), ...JSON.parse(JSON.stringify(r.defaults)) }])),
    /* owner's per-type delivery mute: only the types that differ from { sound: true, enabled: true } are stored */
    mute: {},
    muteUpdatedAt: null,
  };
}

/** validate a settings object; unknown keys are dropped, wrong types refused (never coerced silently) */
function validateConfig(input) {
  const d = defaultConfig(), errors = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['settings must be a JSON object'], config: d };
  const out = JSON.parse(JSON.stringify(d));
  const bool = (v, k) => { if (v === undefined) return undefined; if (typeof v !== 'boolean') { errors.push(`${k} must be true/false`); return undefined; } return v; };
  const num = (v, k, lo, hi) => { if (v === undefined) return undefined; if (!isNum(v) || v < lo || v > hi) { errors.push(`${k} must be a number ${lo}…${hi}`); return undefined; } return v; };
  const set = (o, k, v) => { if (v !== undefined) o[k] = v; };
  set(out, 'quiet', bool(input.quiet, 'quiet'));
  set(out, 'muteLottery', bool(input.muteLottery, 'muteLottery'));
  set(out, 'dedupeMin', num(input.dedupeMin, 'dedupeMin', 1, 240));
  set(out, 'budgetRs', num(input.budgetRs, 'budgetRs', 100, 1e8));
  set(out, 'maxPerTickPerRule', num(input.maxPerTickPerRule, 'maxPerTickPerRule', 1, 100));
  if (input.cap !== undefined) {
    if (!input.cap || typeof input.cap !== 'object' || Array.isArray(input.cap)) errors.push('cap must be an object {p2TradePerDay, p2OverflowMinScore}');
    else {
      const pd = input.cap.p2TradePerDay, ms = input.cap.p2OverflowMinScore;
      if (pd !== undefined) { if (Number.isInteger(pd) && pd >= 0 && pd <= 1000) out.cap.p2TradePerDay = pd; else errors.push('cap.p2TradePerDay must be a whole number 0…1000 (0 = no cap)'); }
      if (ms !== undefined) { if (isNum(ms) && ms >= 1 && ms <= 10) out.cap.p2OverflowMinScore = ms; else errors.push('cap.p2OverflowMinScore must be a number 1…10 (the alert score scale)'); }
    }
  }
  if (input.publicBaseUrl !== undefined) { if (typeof input.publicBaseUrl === 'string' && /^https?:\/\/[^\s]+$/.test(input.publicBaseUrl)) out.publicBaseUrl = input.publicBaseUrl.replace(/\/+$/, ''); else errors.push('publicBaseUrl must be an http(s) URL'); }
  if (input.channels && typeof input.channels === 'object') {
    for (const k of Object.keys(d.channels)) set(out.channels, k, bool(input.channels[k], `channels.${k}`));
    /* Telegram REMOVED (owner 2026-09-14, A16 2026-10-12): an old file's telegram:false / telegramDigest:false /
       telegramPriorities are accepted and dropped; switching it on is refused */
    for (const k of ['telegram', 'telegramDigest']) if (input.channels[k] !== undefined && input.channels[k] !== false) errors.push(`channels.${k}: TELEGRAM_REMOVED — owner removed Telegram 2026-09-14 (re-confirmed A16 2026-10-12); only false (or no key) is accepted`);
  }
  if (input.prob && typeof input.prob === 'object') {
    /* the floor on n is the honesty rule itself: it may be raised, never lowered below 30 */
    set(out.prob, 'minN', num(input.prob.minN, 'prob.minN', 30, 100000));
    set(out.prob, 'minClusters', num(input.prob.minClusters, 'prob.minClusters', 1, 10000));
    set(out.prob, 'potentialProb', num(input.prob.potentialProb, 'prob.potentialProb', 0.01, 0.9));
    if (input.prob.indexFrom !== undefined) { if (/^\d{4}-\d{2}-\d{2}$/.test(String(input.prob.indexFrom))) out.prob.indexFrom = input.prob.indexFrom; else errors.push('prob.indexFrom must be YYYY-MM-DD'); }
  }
  if (input.inputs && typeof input.inputs === 'object' && input.inputs.emaCardsDir !== undefined) {
    const v = input.inputs.emaCardsDir;
    if (v === null || (typeof v === 'string' && /^data[\\/][A-Za-z0-9._\\/-]{1,80}$/.test(v) && !/\.\./.test(v))) out.inputs.emaCardsDir = v; else errors.push('inputs.emaCardsDir must be a folder under data/');
  }
  if (input.schedule && typeof input.schedule === 'object') for (const k of Object.keys(d.schedule)) {
    const v = input.schedule[k]; if (v === undefined) continue;
    if (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) out.schedule[k] = v; else errors.push(`schedule.${k} must be HH:MM`);
  }
  if (input.rules && typeof input.rules === 'object') {
    for (const [id, r] of Object.entries(input.rules)) {
      if (!RULE[id]) { errors.push(`unknown rule ${id}`); continue; }
      if (!r || typeof r !== 'object') { errors.push(`rules.${id} must be an object`); continue; }
      const tgt = out.rules[id];
      if (r.infoOnly !== undefined) {
        if (typeof r.infoOnly !== 'boolean') errors.push(`rules.${id}.infoOnly must be true/false`);
        else if (r.infoOnly && RULE[id].p === 'P3') errors.push(`rules.${id}.infoOnly is LOCKED: P3 risk & exit alerts are never INFO_ONLY (owner rule)`);
        else if (r.infoOnly) tgt.infoOnly = true;          // absent = false (a file without the key is unchanged)
        else if (RULE[id].startInfoOnly) tgt.infoOnly = false;   // T72: an explicit OFF is kept (absent = INFO_ONLY for these)
      }
      if (r.on !== undefined) {
        if (typeof r.on !== 'boolean') errors.push(`rules.${id}.on must be true/false`);
        else if (r.on && RULE[id].wired === 'NOT WIRED') errors.push(`rules.${id} is NOT WIRED and cannot be switched on: ${RULE[id].reason}`);
        else tgt.on = r.on;
      }
      for (const [k, dv] of Object.entries(RULE[id].defaults)) {
        const v = r[k]; if (v === undefined) continue;
        if (Array.isArray(dv)) {
          if (Array.isArray(v) && v.length && v.every((x) => (typeof dv[0] === 'number' ? isNum(x) && x > 0 : typeof x === typeof dv[0]))) tgt[k] = typeof dv[0] === 'number' ? [...v].sort((a, b) => a - b) : v;
          else errors.push(`rules.${id}.${k} must be a list like ${JSON.stringify(dv)}`);
        } else if (typeof dv === 'number') { if (isNum(v) && Math.abs(v) <= 1e9) tgt[k] = v; else errors.push(`rules.${id}.${k} must be a number`); }
        else if (typeof dv === 'string') { if (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) tgt[k] = v; else errors.push(`rules.${id}.${k} must be HH:MM`); }
      }
    }
  }
  if (input.mute !== undefined) {
    if (!input.mute || typeof input.mute !== 'object' || Array.isArray(input.mute)) errors.push('mute must be an object {<ruleId>: {sound, enabled}}');
    else for (const [id, m] of Object.entries(input.mute)) {
      if (!RULE[id]) { errors.push(`mute: unknown rule ${id}`); continue; }
      if (!m || typeof m !== 'object' || Array.isArray(m)) { errors.push(`mute.${id} must be an object {sound, enabled}`); continue; }
      const s = m.sound === undefined ? true : m.sound, e = m.enabled === undefined ? true : m.enabled;
      if (typeof s !== 'boolean') { errors.push(`mute.${id}.sound must be true/false`); continue; }
      if (typeof e !== 'boolean') { errors.push(`mute.${id}.enabled must be true/false`); continue; }
      if (!e && muteLock(id).lockedEnabled) { errors.push(`mute.${id}.enabled is LOCKED: ${muteLock(id).lockReason}`); continue; }
      if (!s || !e) out.mute[id] = { sound: s, enabled: e };
    }
  }
  if (input.muteUpdatedAt !== undefined) {
    const v = input.muteUpdatedAt;
    if (v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v)))) out.muteUpdatedAt = v; else errors.push('muteUpdatedAt must be an ISO time or null');
  }
  /* the measured thresholds of the primary target may not be loosened below the owner's spec */
  if (out.rules.cand2x.prob < 0.30) errors.push('rules.cand2x.prob may not be set below 0.30 (owner spec)');
  if (out.rules.cand5x.prob < 0.10) errors.push('rules.cand5x.prob may not be set below 0.10 (owner spec)');
  const mm = out.rules.oiPriceMismatch;
  if (!(mm.minStrength >= 1 && mm.minStrength <= 10)) errors.push('rules.oiPriceMismatch.minStrength must be 1…10');
  if (!(mm.lookbackMin >= 5 && mm.lookbackMin <= 60)) errors.push('rules.oiPriceMismatch.lookbackMin must be 5…60');
  if (!(mm.zMin >= 0.5 && mm.zMin <= 5)) errors.push('rules.oiPriceMismatch.zMin must be 0.5…5');
  if (!(mm.minHist >= 10 && mm.minHist <= 300)) errors.push('rules.oiPriceMismatch.minHist must be 10…300 (a z-score of fewer than 10 samples is not a measurement)');
  return { ok: errors.length === 0, errors, config: errors.length ? null : out };
}

/* ── option-system precedence (config/option-system.json via option-config.js, docs/206 §5) ───────────────
   The owner's single source of numbers WINS over config/alerts.json for every key mapped below; config/alerts.json
   keeps everything option-system does not have (budgetRs, prob.*, rule switches, lookbacks, …). A broken
   option-system file stops the engine at construction with that file's error — never a silent fallback.
   Values are read when the engine is built (the bot's start): a change saved on /option-system.html applies at
   the next restart. [option-system key, alerts config path, value from option-system] */
const OC = require('./option-config.js');
const OS_ALERTS = Object.freeze([
  ['alerts.dedupe_min', 'dedupeMin', (s) => s.alerts.dedupe_min],
  ['alerts.quiet_mode_p1_only', 'quiet', (s) => s.alerts.quiet_mode_p1_only],
  ['alerts.lottery_muted', 'muteLottery', (s) => s.alerts.lottery_muted],
  ['alerts.sound', 'channels.sound', (s) => s.alerts.sound],
  ['alerts.predigest_time', 'schedule.digestAt', (s) => s.alerts.predigest_time],
  ['alerts.summary_time', 'schedule.summaryAt', (s) => s.alerts.summary_time],
  ['alerts.stale_after_min', 'rules.dataHealth.staleMin', (s) => s.alerts.stale_after_min],
  ['multiplier.milestones', 'rules.milestone.levels', (s) => [...s.multiplier.milestones]],
  ['multiplier.candidate_2x_min_prob', 'rules.cand2x.prob', (s) => s.multiplier.candidate_2x_min_prob],
  ['multiplier.candidate_5x_min_prob', 'rules.cand5x.prob', (s) => s.multiplier.candidate_5x_min_prob],
  ['multiplier.strike_vol_burst_x', 'rules.volBurst.mult', (s) => s.multiplier.strike_vol_burst_x],
  ['mismatch.alert_min_strength', 'rules.oiPriceMismatch.minStrength', (s) => s.mismatch.alert_min_strength],
  ['oi.silent_buildup_pct', 'rules.silentBuildup.oiUpPct', (s) => s.oi.silent_buildup_pct],
  ['oi.wall_near_atr', 'rules.oiWallSqueeze.atrMult', (s) => s.oi.wall_near_atr],
  ['oi.wall_shift_strikes', 'rules.oiWallShift.minStrikes', (s) => s.oi.wall_shift_strikes],
  ['iv.spike_points_15m', 'rules.ivSpike.points', (s) => s.iv.spike_points_15m],
  ['iv.event_block_days', 'rules.events.days', (s) => s.iv.event_block_days],
  ['indicators.bb_period', 'rules.squeezeBreakout.bbLen', (s) => s.indicators.bb_period],
  ['indicators.bb_sd', 'rules.squeezeBreakout.bbStd', (s) => s.indicators.bb_sd],
  ['indicators.squeeze_pct', 'rules.squeezeBreakout.pctile', (s) => s.indicators.squeeze_pct],
  ['indicators.supertrend_period', 'rules.trailExit.stLen', (s) => s.indicators.supertrend_period],
  ['indicators.supertrend_mult', 'rules.trailExit.stMult', (s) => s.indicators.supertrend_mult],
  ['option_trade.partial_book_pct', 'rules.posPremium.bookPct', (s) => s.option_trade.partial_book_pct],
  ['option_trade.target_pct', 'rules.posPremium.targetPct', (s) => s.option_trade.target_pct],
  ['option_trade.sl_pct', 'rules.posPremium.slPct', (s) => -s.option_trade.sl_pct],
  ['session.reminder', 'rules.eodReminder.reminderAt', (s) => s.session.reminder],
  ['session.square_off', 'rules.eodReminder.squareOffAt', (s) => s.session.square_off],
  ['risk.max_daily_loss_rs', 'rules.dayStop.dailyLossRs', (s) => s.risk.max_daily_loss_rs],
  ['risk.stop_after_consecutive_losses', 'rules.dayStop.consecutiveLosses', (s) => s.risk.stop_after_consecutive_losses],
]);
/* keys with a fixed meaning here: registered so the settings page says who reads them, not applied as numbers */
const OS_ALERTS_HELD = Object.freeze([
  ['multiplier.base', 'milestone base', 'the milestone rule always measures from the option\'s lowest price today — "day_low" is the only value option-system accepts'],
  ['multiplier.lottery_min_x', 'lottery rule (25X)', 'the measured probability table holds P(≥2X), P(≥5X) and P(≥25X) only (alerts-prob.js): another multiple needs the table rebuilt for it'],
  ['alerts.telegram', 'Telegram (REMOVED)', 'REMOVED by owner 2026-09-14 (re-confirmed A16 2026-10-12): option-system accepts only false; there is no Telegram channel in this engine'],
]);
const getDotted = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
/** T157: keys the current config has (top level + one level down, e.g. rules.volBurst, cap.p2TradePerDay) that the
    save body leaves out. mute / muteUpdatedAt are exempt (kept from the current config when absent). No config yet → []. */
const PARTIAL_EXEMPT = new Set(['mute', 'muteUpdatedAt']);
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
function missingKeys(cur, input) {
  if (!isObj(cur)) return [];
  if (!isObj(input)) return ['(body is not an object)'];
  const out = [];
  for (const k of Object.keys(cur)) {
    if (PARTIAL_EXEMPT.has(k)) continue;
    if (input[k] === undefined) { out.push(k); continue; }
    if (isObj(cur[k]) && isObj(input[k])) for (const k2 of Object.keys(cur[k])) if (input[k][k2] === undefined) out.push(`${k}.${k2}`);
  }
  return out;
}
const setDotted = (o, p, v) => { const ks = p.split('.'); let x = o; for (let i = 0; i < ks.length - 1; i++) x = x[ks[i]]; x[ks[ks.length - 1]] = v; };
/** lay option-system values over a validated alerts config (a copy) → { config, applied: [{ key, path, value, was }] } */
function applyOptionSystem(cfg, sys) {
  const out = JSON.parse(JSON.stringify(cfg)), applied = [];
  for (const [key, p, fn] of OS_ALERTS) { const value = fn(sys); applied.push({ key, path: p, value, was: getDotted(cfg, p) }); setDotted(out, p, value); }
  return { config: out, applied };
}
OC.registerConsumer('alerts-engine', [
  ...OS_ALERTS.map(([key, p]) => ({ key, target: `config/alerts.json ${p} (option-system wins)`, status: 'wired', applies: 'restart' })),
  ...OS_ALERTS_HELD.map(([key, target, note]) => ({ key, target, status: 'held', applies: 'restart', note })),
]);

/* ════════════════════════════════════════════════════════════════════════════════════════════
   2. THE CHART DEEP LINK — opens /chart-any.html at the exact candle (tf + candle open time).
      The candle grid is the same as /api/chart/candles (candlestick-patterns.aggregate): bars
      are counted from 09:15 IST in steps of tf minutes.
   ════════════════════════════════════════════════════════════════════════════════════════════ */
const CHART_TFS = [1, 3, 5, 15, 60];
function candleOpen(ms, tf) {
  const day = ymd(ms); let m = minIST(ms);
  m = Math.max(OPEN, Math.min(CLOSE - 1, m));
  const slot = Math.floor((m - OPEN) / tf);
  return dayStart(day) + (OPEN + slot * tf) * 60e3;
}
function chartLink({ sym, type = null, strike = null, expiry = null, tf = 5, at }, base = '') {
  const S = String(sym || '').toUpperCase();
  const t = CHART_TFS.includes(Number(tf)) ? Number(tf) : 5;
  const q = [INDICES.has(S) ? `inst=${encodeURIComponent(S)}` : `q=${encodeURIComponent(S)}`];
  if ((type === 'CE' || type === 'PE') && isNum(Number(strike)) && strike !== null) {
    q.push(`type=${type}`, `strike=${encodeURIComponent(strike)}`);
    if (expiry) q.push(`expiry=${encodeURIComponent(expiry)}`);
  }
  q.push(`tf=${t}`);
  if (isNum(at)) q.push(`at=${Math.floor(candleOpen(at, t) / 1000)}`);
  return `${base || ''}/chart-any.html?${q.join('&')}`;
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
   3. SMALL INDICATOR HELPERS (pure)
   ════════════════════════════════════════════════════════════════════════════════════════════ */
function emaSeries(vals, n) { const k = 2 / (n + 1); const out = []; let e = null; for (const v of vals) { e = e === null ? v : v * k + e * (1 - k); out.push(e); } return out; }
function atr(bars, n = 14) {
  if (bars.length < n + 1) return null; const tr = [];
  for (let i = 1; i < bars.length; i++) { const b = bars[i], p = bars[i - 1]; tr.push(Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c))); }
  let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n; for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n; return a;
}
function supertrend(bars, n = 10, mult = 3) {
  if (bars.length < n + 2) return null;
  const dirs = []; let fu = null, fl = null, dir = 1, a = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (i > 0) { const p = bars[i - 1]; const tr = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c)); a = a === null ? tr : (a * (n - 1) + tr) / n; }
    if (a === null) { dirs.push(null); continue; }
    const hl2 = (b.h + b.l) / 2, bu = hl2 + mult * a, bl = hl2 - mult * a, pc = bars[i - 1].c;
    fu = fu === null || bu < fu || pc > fu ? bu : fu;
    fl = fl === null || bl > fl || pc < fl ? bl : fl;
    if (dir === 1 && b.c < fl) dir = -1; else if (dir === -1 && b.c > fu) dir = 1;
    dirs.push(dir);
  }
  return dirs;
}
/** minute closes (index 0 = 09:15) → closed tf-minute bars up to minute `upto` (exclusive of the open bar) */
/* T78 (2026-10-12): WHICH BARS an alert's decision read — a label on the alert, never an input to any rule.
     'ws-trades' a contract whose minutes are the FINAL WebSocket-trade closes (ws-bars, T84)
     'sampled'   a contract priced from the recorded minute samples (index: data/opt-candles = REST chain samples; stock:
                 data/blast-watch/min = one last price per minute), and the writing-flow board (chain / minute samples)
     'official'  rules decided on official 1-min / 5-min bars (EMA scanner cards, /api/chart/candles = Dhan REST)
     null        not bar-based (chain snapshot / OI / news / positions / system) */
const BARS_OFFICIAL = new Set(['emaCross', 'squeezeBreakout', 'squeezeReversal', 'reversalTopBottom', 'revAgainstOpen', 'indexTrend']);
const BARS_SAMPLED = new Set(['heavyWriting', 'writersCovering']);
function labelBars(rows, C) {
  const ws = new Map();
  for (const c of C || []) ws.set(`${c.sym}|${c.type}|${c.strike}|${c.expiry || ''}`, !!c.wsFinal);
  for (const a of rows || []) {
    if (a.bars) continue;
    if (BARS_OFFICIAL.has(a.rule)) { a.bars = 'official'; continue; }
    if (BARS_SAMPLED.has(a.rule)) { a.bars = 'sampled'; continue; }
    const k = a.contract ? `${a.contract.sym}|${a.contract.type}|${a.contract.strike}|${a.contract.expiry || ''}` : null;
    if (k && ws.has(k)) a.bars = ws.get(k) ? 'ws-trades' : 'sampled';
  }
  return rows;
}
function barsFromMinutes(p, tf, upto) {
  const out = [];
  for (let s = 0; s * tf < NMIN; s++) {
    const a = s * tf, b = a + tf; if (OPEN + b > upto) break;
    let o = null, h = -Infinity, l = Infinity, c = null;
    for (let i = a; i < b && i < NMIN; i++) { const v = p[i]; if (!isNum(v) || Number.isNaN(v)) continue; if (o === null) o = v; h = Math.max(h, v); l = Math.min(l, v); c = v; }
    if (o !== null) out.push({ t: OPEN + a, o, h, l, c });
  }
  return out;
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
   4. THE MESSAGE (owner's format: Gujarati text, symbols and labels in English)
   ════════════════════════════════════════════════════════════════════════════════════════════ */
// owner rule 2026-10-13: '<UNDERLYING> <DD> <MON> <YYYY> <CE|PE> <STRIKE.00>'; expiry only from the Dhan master /
// expiry list (contract-name.js) — an unlisted expiry prints '—', never a guessed date
function contractName(c) { return c ? CN.nameOf({ underlying: c.sym, optionType: c.type, strike: c.strike, expiry: c.expiry, securityId: c.securityId }) : ''; }
function probText(pr, k) {
  if (!pr) return 'Prob n/a';
  if (!pr.measured) return `Prob n/a (n=${pr.n || 0}${pr.reason && !/^n=/.test(pr.reason) ? '; ' + pr.reason : ''})`;
  const v = pr.prob && isNum(pr.prob[k]) ? pr.prob[k] : null;
  return `Prob ${v === null ? 'n/a' : v.toFixed(v < 0.01 ? 3 : 2)} (n=${pr.n}, ${pr.days} sessions)`;
}
function formatMessage(a, cfg = defaultConfig()) {
  const head = `[${a.priority}][${a.tag}] ${a.contract ? contractName(a.contract) : a.subject} — ${a.title}${a.upgrade ? ' ⬆ UPGRADE' : ''}`;
  const L2 = [], L3 = [];
  const f = a.fields || {};
  if (isNum(f.premium)) L2.push(`Premium ${px(f.premium)}`);
  if (f.potential !== undefined) L2.push(`Potential ${f.potential === null ? 'n/a' : f.potential + 'X'}`);
  if (f.probK !== undefined) L2.push(probText(f.prob, f.probK));
  if (f.score !== undefined) L2.push(`Score ${f.score === null ? 'n/a' : f.score}`);
  if (f.side) L2.push(`Side ${f.side}`);
  for (const x of f.extra2 || []) L2.push(x);
  if (f.oiWall) L3.push(`OI wall ${f.oiWall}`);
  if (f.iv) L3.push(`IV ${f.iv}`);
  if (isNum(f.lots)) L3.push(`Lots for ${inr(cfg.budgetRs)}: ${f.lots}`);
  if (isNum(f.zeroRisk)) L3.push(`Zero risk ${inr(f.zeroRisk)}`);
  for (const x of f.extra3 || []) L3.push(x);
  if (a.chart) L3.push(`Chart: ${(cfg.publicBaseUrl || '') + a.chart}`);
  return [head, L2.join(' | '), L3.join(' | '), a.gu || ''].filter(Boolean).join('\n');
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
   5. THE ENGINE
   ════════════════════════════════════════════════════════════════════════════════════════════ */
class AlertsEngine {
  /**
   * @param {object} deps
   * @param {Function} [deps.fetch]       async (path) → JSON from the running bot (in-process HTTP)
   * @param {Function} [deps.now]
   * @param {string}   [deps.dir]         data/alerts-engine
   * @param {string}   [deps.configFile]  config/alerts.json
   * @param {object}   [deps.dirs]        { optCandles, blastMin, emaCards, newsPanel, boardMeetings, ledgers[] }
   * (deps.telegram is ignored: Telegram was REMOVED by the owner 2026-09-14, A16 2026-10-12 — nothing here sends to it)
   * @param {object}   [deps.inbox]       an alerts.js Alerts instance
   * @param {Function} [deps.banList] [deps.oiUnderlyings] [deps.foSymbols] [deps.lotOf]
   * @param {object}   [deps.probTable]   a built table (tests); otherwise read/built under dir
   */
  constructor(deps = {}) {
    this.deps = deps;
    this.now = deps.now || Date.now;
    this.dir = deps.dir || dataPath('alerts-engine', 'ALERTS_ENGINE_DIR');
    this.configFile = deps.configFile || path.join(__dirname, 'config', 'alerts.json');
    const D = deps.dirs || {};
    this.dirs = {
      optCandles: D.optCandles || dataPath('opt-candles', 'OPT_CANDLES_DIR'),
      blastMin: D.blastMin || path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min'),
      /* the scanner's folder comes from config (inputs.emaCardsDir), not from a name in this file: the scanner
         keeps a boundary ratchet (only its registration sites may name it), and if it is rolled back this
         input simply reads as missing on the settings page */
      emaCards: D.emaCards || null,
      newsPanel: D.newsPanel || dataPath('news-panel', 'NEWS_PANEL_DIR'),
      newsReport: D.newsReport || dataPath('news-report', 'NEWS_REPORT_DIR'),
      buzz: D.buzz || dataPath('buzz', 'BUZZ_DIR'),
      boardMeetings: D.boardMeetings || path.join(__dirname, 'bt-data', 'board-meetings.json'),
      ledgers: D.ledgers || ['gamma-blast-trades.json', 'gamma-blast-v2-trades.json', 'buylow-trades.json', 'trend-ride-trades.json', 'ai-agents-trades.json']
        .map((f) => dataPath(f, 'ALERTS_LEDGER_' + f.replace(/\W+/g, '_').toUpperCase())),
    };
    this.cfg = this.loadConfig();
    if (!this.dirs.emaCards && this.cfg.inputs && this.cfg.inputs.emaCardsDir) this.dirs.emaCards = path.resolve(__dirname, this.cfg.inputs.emaCardsDir);
    this.table = deps.probTable || null;
    /* rule 7 — the OI–price mismatch detector (oi-mismatch.js); writes only under this.dir */
    this.dirs.stockOptions = D.stockOptions || dataPath('stock-options', 'STOCK_OPTIONS_DIR');
    this.mm = deps.mismatch || new mismatch.MismatchDetector({ dir: this.dir, sweepDir: this.dirs.stockOptions, now: () => this.now(), noSpawn: !!deps.noBuild });
    /* rules 25, 26 — CALL / PUT writing (writing-flow.js). In the bot this is the process-wide instance the
       /api/writing-flow mount reads; an engine given its own dir (tests) gets a private one under that dir. */
    this.wf = deps.writingFlow || (deps.dir
      ? new writingFlow.WritingFlow({ dir: path.join(this.dir, 'writing-flow'), blastMinDir: this.dirs.blastMin, sweepDir: this.dirs.stockOptions, now: () => this.now(),
        lotOf: deps.lotOf ? (sym, _exp, src) => (src === 'STOCK' ? deps.lotOf(sym) : undefined) : undefined })
      : writingFlow.shared());
    this.listeners = new Set();
    this.inputs = {};                 // collector → { ok, at, error, note }
    this.stats = { ticks: 0, fired: 0, suppressed: 0, capped: 0, muted: 0, quiet: 0, unmeasured: 0, errors: 0, lastTickAt: null, lastError: null };
    this._resetDay(null);
  }

  /* ── config ─────────────────────────────────────────────────────────────────────────── */
  loadConfig() {
    let base = null;
    try {
      const raw = readJsonSync(this.configFile);
      const v = validateConfig(raw);
      if (v.ok) base = v.config; else this._configError = v.errors.join('; ');
    } catch (e) { this._configError = fs.existsSync(this.configFile) ? `config/alerts.json unreadable: ${e.message}` : null; }
    return this._withOptionSystem(base || defaultConfig());
  }
  /** option-system wins for the mapped keys; the result is re-validated (the owner-spec floors still apply). Throws loudly. */
  _withOptionSystem(cfg) {
    const sys = (this.deps.optionSystem || OC).load();   // a broken config/option-system.json throws here, naming the key
    const lay = applyOptionSystem(cfg, sys);
    const v = validateConfig(lay.config);
    if (!v.ok) throw new Error(`alerts-engine: option-system values refused — ${v.errors.join('; ')}`);
    this._osApplied = lay.applied;
    return v.config;
  }
  /**
   * @param {object} input  the settings (validated; unknown keys dropped)
   * @param {object} [meta] { who, reason, ip } — written on every config-changes.jsonl row of this save
   *                        (falls back to input.who / input.reason, which the validator otherwise drops)
   */
  saveConfig(input, meta = {}) {
    const v = validateConfig(input);
    if (!v.ok) return { ok: false, errors: v.errors };
    /* a key option-system owns is changed on /option-system.html, not here: refusing says so instead of saving a
       value that would be silently replaced at the next load */
    const sys = (this.deps.optionSystem || OC).load();
    const owned = OS_ALERTS.filter(([key, p, fn]) => getDotted(input, p) !== undefined && JSON.stringify(getDotted(v.config, p)) !== JSON.stringify(fn(sys)))
      .map(([key, p]) => `${p} is set by config/option-system.json ${key} — change it on /option-system.html`);
    if (owned.length) return { ok: false, errors: owned };
    /* T157: a save is a FULL replace, so a body that leaves out a key the current config has would silently reset it
       to its default (10-13 02:3x: a rules-only body reset cap 30→0, emaCross off→on and 3 infoOnly flags). Refuse it:
       send the whole config from GET /settings with the change made (mute / muteUpdatedAt keep their own rule below). */
    const partial = missingKeys(this.cfg, input);
    if (partial.length) return { ok: false, errors: [`PARTIAL_BODY: a settings save replaces the whole config; missing ${partial.slice(0, 12).join(', ')}${partial.length > 12 ? ` (+${partial.length - 12} more)` : ''} — send the full config from GET /api/alerts-engine/settings with your change`] };
    /* the per-type mute has its own route (POST /api/alerts-engine/mute): a settings save that does not name
       it keeps the current mute instead of resetting it to "all on" */
    if (input.mute === undefined) v.config.mute = JSON.parse(JSON.stringify((this.cfg && this.cfg.mute) || {}));
    if (input.muteUpdatedAt === undefined) v.config.muteUpdatedAt = (this.cfg && this.cfg.muteUpdatedAt) || null;
    /* the same confirm step as POST /mute: a settings save that newly DISABLES a type must say confirm:true */
    const newlyOff = Object.entries(v.config.mute || {}).filter(([id, m]) => m.enabled === false && this.muteOf(id).enabled).map(([id]) => id);
    if (newlyOff.length && input.confirm !== true) return { ok: false, errors: [`CONFIRM_REQUIRED: this save disables ${newlyOff.join(', ')} (hidden from lists, toasts and inbox; still logged and measured) — send confirm:true`] };
    const cfg = this._withOptionSystem(v.config);
    const prevCfg = this.cfg;
    const before = prevCfg && prevCfg.mute;
    /* the log's `old` is what the FILE held before this write (config-guard compares the file, not memory): a key the
       file did not have yet (e.g. a newly added default) is logged as op 'add' with no `old`. Unreadable → memory. */
    const prevDisk = this._readConfigFile();
    this._writeConfig(cfg);
    if (JSON.stringify(before || {}) !== JSON.stringify(cfg.mute)) this._logMute({ via: 'settings', before: before || {}, after: cfg.mute, confirm: input.confirm === true });
    const m = meta && typeof meta === 'object' ? meta : {};
    const str = (x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 200) : null);
    this._logSettings(prevDisk || prevCfg, cfg, { who: str(m.who) || str(input.who), reason: str(m.reason) || str(input.reason), ip: str(m.ip) });
    return { ok: true, config: cfg };
  }
  /** config/alerts.json as it is on disk now (parsed), or null when absent / unreadable */
  _readConfigFile() {
    let text;
    try { text = fs.readFileSync(this.configFile, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') this.stats.lastError = `config read: ${e.message}`; return null; }
    try { const j = JSON.parse(text); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch (e) { this.stats.lastError = `config parse: ${e.message}`; return null; }
  }
  /** one line per changed key of a settings save (mute excluded: it has its own log), data/alerts-engine/config-changes.jsonl.
      Added 2026-10-11 so that every write of config/alerts.json has a log row (config-guard.js checks it at startup).
      `who` / `reason` / `ip` (when given) ride on every row of the save. */
  _logSettings(prev, next, meta = {}) {
    const flat = (o, p = '', out = {}) => { for (const k of Object.keys(o || {})) { const q = p ? `${p}.${k}` : k; const v = o[k]; if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, q, out); else out[q] = v; } return out; };
    const a = flat(prev || {}), b = flat(next || {}), at = new Date(this.now()).toISOString(), rows = [];
    const by = {}; for (const k of ['who', 'reason', 'ip']) if (meta && meta[k]) by[k] = meta[k];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (k === 'muteUpdatedAt' || k.startsWith('mute.') || JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      if (!(k in a)) rows.push({ at, via: 'settings', key: k, new: b[k], op: 'add', ...by });
      else rows.push(k in b ? { at, via: 'settings', key: k, old: a[k], new: b[k], ...by } : { at, via: 'settings', key: k, old: a[k], new: null, op: 'del', ...by });
    }
    if (!rows.length) return;
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(path.join(this.dir, 'config-changes.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); }
    catch (e) { this.stats.errors++; this.stats.lastError = `settings log write: ${e.message}`; console.error('[alerts-engine] settings change log NOT written:', e.message); }
  }
  _writeConfig(cfg) {
    fs.mkdirSync(path.dirname(this.configFile), { recursive: true });
    writeFileAtomicSync(this.configFile, JSON.stringify(cfg, null, 2) + '\n');
    this.cfg = cfg; this._configError = null;
  }
  /** one line per mute change, data/alerts-engine/mute-changes.jsonl (there is no other settings change log) */
  _logMute(row) {
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(path.join(this.dir, 'mute-changes.jsonl'), JSON.stringify({ at: new Date(this.now()).toISOString(), ...row }) + '\n'); }
    catch (e) { this.stats.errors++; this.stats.lastError = `mute log write: ${e.message}`; }
  }

  /** GET /api/alerts-engine/mute/changes (T58, S2 request 2026-10-11 23:21): read only, newest first,
      one row per changed FIELD — {at, who, rule, field:'sound'|'enabled', old, new, reason, via, confirm}. */
  muteChanges({ limit = 50 } = {}) {
    const file = path.join(this.dir, 'mute-changes.jsonl');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const lines = [];
    let bad = 0;
    for (const l of text.split('\n')) { if (!l.trim()) continue; try { lines.push(JSON.parse(l)); } catch (_) { bad++; } }
    const all = muteChangeRows(lines);
    const n = Math.max(1, Math.min(500, Math.floor(Number(limit)) || 50));
    return { ok: true, order: 'newest first', file: 'data/alerts-engine/mute-changes.jsonl', total: all.length, badLines: bad, changes: all.slice(0, n) };
  }

  /* ── the owner's per-type delivery mute (GET / POST /api/alerts-engine/mute) ─────────── */
  muteOf(id) { const m = (this.cfg.mute || {})[id]; return { sound: !(m && m.sound === false), enabled: !(m && m.enabled === false) }; }
  muteView() {
    return { ok: true, types: RULES.map((r) => ({ type: r.id, name: r.name, priority: r.p, ...this.muteOf(r.id), ...muteLock(r.id) })), updatedAt: this.cfg.muteUpdatedAt || null };
  }
  /**
   * body { type, sound?, enabled?, confirm? } → { ok:true, status:200, ...muteView() } | { ok:false, status:400|409, error, … }.
   * enabled:false needs confirm:true (else 400 CONFIRM_REQUIRED); enabling and sound changes need none.
   * Changes delivery only; persisted in config/alerts.json `mute` (atomic write), each change logged with
   * {at, via, type, from, to, confirm, ip, origin} — `who` = { ip, origin } from the route.
   */
  setMute(body, who = {}) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const bad = (error, extra = {}) => ({ ok: false, status: 400, error, ...extra });
    if (typeof b.type !== 'string' || !RULE[b.type]) return bad('UNKNOWN_TYPE', { errors: [`type must be one of the ${RULES.length} rule ids (GET /api/alerts-engine/mute)`] });
    if (b.sound === undefined && b.enabled === undefined) return bad('BAD_REQUEST', { errors: ['give sound and/or enabled (true/false)'] });
    const errs = [];
    if (b.sound !== undefined && typeof b.sound !== 'boolean') errs.push('sound must be true/false');
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') errs.push('enabled must be true/false');
    if (errs.length) return bad('BAD_REQUEST', { errors: errs });
    const lock = muteLock(b.type);
    if (b.enabled === false && lock.lockedEnabled) return { ok: false, status: 409, error: 'LOCKED', type: b.type, lockReason: lock.lockReason };
    if (b.enabled === false && b.confirm !== true) {
      return bad('CONFIRM_REQUIRED', { type: b.type, message: `Disabling "${RULE[b.type].name}" hides its alerts from the Alert Center, toasts and inbox (they are still logged and outcome-measured). Send the same request with confirm:true to proceed.` });
    }
    const was = this.muteOf(b.type);
    const now = { sound: b.sound === undefined ? was.sound : b.sound, enabled: b.enabled === undefined ? was.enabled : b.enabled };
    if (now.sound !== was.sound || now.enabled !== was.enabled) {
      const next = JSON.parse(JSON.stringify(this.cfg));
      next.mute = { ...(next.mute || {}) };
      if (now.sound && now.enabled) delete next.mute[b.type]; else next.mute[b.type] = now;
      next.muteUpdatedAt = new Date(this.now()).toISOString();
      const v = validateConfig(next);
      if (!v.ok) return bad('INVALID', { errors: v.errors });
      this._writeConfig(v.config);
      this._logMute({ via: 'mute', type: b.type, from: was, to: now, confirm: b.confirm === true,
        ip: who && who.ip ? String(who.ip).slice(0, 64) : null, origin: who && who.origin ? String(who.origin).slice(0, 200) : null });
    }
    return { status: 200, ...this.muteView() };
  }
  settings() {
    return { ok: true, config: this.cfg, configFile: path.relative(__dirname, this.configFile), configError: this._configError || null,
      ruleCount: RULES.length, optionSystem: { applied: this._osApplied || [], held: OS_ALERTS_HELD.map(([key, target, note]) => ({ key, target, note })) },
      defaults: defaultConfig(), rules: RULES.map((r) => ({ ...r, spec8: spec8Of(r.id), on: !!(this.cfg.rules[r.id] && this.cfg.rules[r.id].on), infoOnly: !!(this.cfg.rules[r.id] && this.cfg.rules[r.id].infoOnly), sound: SOUND[r.p] })),
      inputs: this.inputs, telegram: { enabled: false, removed: true, state: 'REMOVED', reason: 'owner removed Telegram 2026-09-14 (re-confirmed A16 2026-10-12)' } };
  }

  /* ── per-day state (restored from today's log after a restart, so a restart does not re-alert) ── */
  _resetDay(day) {
    this.day = day;
    this.recent = new Map();          // dedupe key → { at, level }
    this.once = new Set();            // once-per-day keys
    this.alerts = [];                 // today's fired alerts (also in the jsonl)
    this.unmeasured = new Map();      // bucket key → { contracts:Set, n, reason, example }
    this.hist = { chain: {}, oiU: new Map(), ivLeg: new Map(), trend: {}, squeezeBar: {}, lastHealth: {}, refusals: null, disconnect: null };
    this.mkt = { stock: null, index: null };
    this.done = { digest: false, summary: false, table: false };
    this._cardsOff = 0; this._newsOff = 0; this._cards = []; this._news = []; this._ndOff = 0; this.hist.ndCool = new Map(); this._bzOff = 0;
    this.p2Cap = p2CapCount(day, []);
    if (!day) return;
    const logRows = this.readLog(day);
    this.p2Cap = p2CapCount(day, logRows);     // the daily P2 trade cap survives a restart: counted from the log
    for (const a of logRows) {
      this.alerts.push(a);
      if (a.dedupeKey) { const r = this.recent.get(a.dedupeKey); if (!r || a.at >= r.at) this.recent.set(a.dedupeKey, { at: a.at, level: a.level || 0 }); }
      if (a.onceKey) this.once.add(a.onceKey);
      if (a.rule === 'digest') this.done.digest = true;
    }
    try { if (fs.existsSync(path.join(this.dir, `summary-${day}.json`))) this.done.summary = true; } catch (e) { warnOnce('summary marker check', e); }
  }
  logFile(day) { return path.join(this.dir, `alerts-${day}.jsonl`); }
  readLog(day) {
    try { return fs.readFileSync(this.logFile(day), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); }
    catch (_) { return []; }
  }

  /* ── delivery ───────────────────────────────────────────────────────────────────────── */
  _inbox() { if (this.deps.inbox !== undefined) return this.deps.inbox; if (!this._inboxObj) { try { const { Alerts } = require('./alerts.js'); this._inboxObj = new Alerts(); } catch (_) { this._inboxObj = null; } } return this._inboxObj; }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /**
   * One candidate alert → dedupe (15 min, upgrade re-alerts) → priority routing → persist.
   * @returns {object|null} the stored alert, or null when suppressed
   */
  emit(c, t = this.now()) {
    const rule = RULE[c.rule]; if (!rule) return null;
    const rc = this.cfg.rules[c.rule] || {};
    if (!rc.on || rule.wired === 'NOT WIRED') return null;
    if (c.onceKey && this.once.has(c.onceKey)) return null;
    const ck = c.contract ? `${c.contract.sym}|${c.contract.type || ''}|${c.contract.strike ?? ''}|${c.contract.expiry || ''}` : (c.subject || '');
    const dedupeKey = `${rule.family}|${ck}`;
    const level = isNum(c.level) ? c.level : 0;
    const prev = this.recent.get(dedupeKey);
    let upgrade = false;
    if (prev && t - prev.at < this.cfg.dedupeMin * 60e3) {
      if (level > prev.level) upgrade = true;
      else { this.stats.suppressed++; return null; }
    }
    const priority = c.priority || rule.p;
    const a = {
      id: `${ymd(t)}-${t}-${Math.random().toString(36).slice(2, 7)}`, at: t, day: ymd(t), hm: hmOf(t),
      rule: c.rule, n: rule.n, name: rule.name, priority, tag: c.tag || (c.contract ? (INDICES.has(c.contract.sym) ? 'INDEX' : 'STOCK') : 'INDEX'),
      title: c.title || rule.name, subject: c.subject || null, contract: c.contract || null, level, upgrade,
      fields: c.fields || {}, gu: c.gu || '', chart: c.chart || null, dedupeKey, onceKey: c.onceKey || null,
      bars: c.bars || null,                                        // T78: 'sampled' | 'ws-trades' | 'official' | null (not bar-based)
      critical: !!c.critical, lottery: c.rule === 'lottery', sound: priority === 'P5' && c.critical ? 'critical' : (SOUND[priority] || 'none'), price: isNum(c.price) ? c.price : null,
    };
    if (a.lottery) a.fields.side = 'LOTTERY (no side)';
    a.text = formatMessage(a, this.cfg);
    this._enrich(a, c);                                          // 26-11: eventAt / delaySec / ctx.stock / chainUrl (additive only)
    /* routing: what is delivered, and why not when it is not */
    const ch = this.cfg.channels, deliver = [];
    /* the owner's per-type mute: never a P3 alert, never a critical P5 alert (they are always delivered) */
    const om = this.muteOf(c.rule), alwaysOn = rule.p === 'P3' || priority === 'P3' || (priority === 'P5' && a.critical);
    let held = null;
    /* T38 INFO_ONLY: listed with the tag, never delivered, never in the P2 cap (P3 / critical P5 exempt) */
    if (rc.infoOnly === true && !alwaysOn) { a.infoOnly = true; a.text = '[INFO_ONLY] ' + a.text; }
    if (a.lottery && this.cfg.muteLottery) held = 'muted (LOTTERY)';
    else if (!om.enabled && !alwaysOn) held = OWNER_MUTED;
    else if (a.infoOnly) held = INFO_ONLY;
    else if (this.cfg.quiet && priority !== 'P1') held = 'quiet mode (P1 only)';
    else if (priority === 'P4' || (priority === 'P5' && !a.critical)) held = 'silent (log + summary)';
    else if (c.logOnly) held = c.logOnly;
    /* the daily P2 trade-alert cap (owner order 2026-10-11): checked last, so an alert held for any other reason
       never uses the day's budget. Counted per IST day (a.day); the counter is rebuilt from that day's log. */
    const p2t = !a.infoOnly && isP2Trade(a);
    if (p2t) {
      if (!this.p2Cap || this.p2Cap.day !== a.day) this.p2Cap = p2CapCount(a.day, a.day === this.day ? this.alerts : this.readLog(a.day));
      const cap = this.cfg.cap || {}, lim = cap.p2TradePerDay || 0, minS = cap.p2OverflowMinScore;
      a.p2Trade = true; a.capScore = alertScore(a);
      if (!held && lim > 0 && this.p2Cap.deliveredP2Trade >= lim) {
        if (isNum(a.capScore) && a.capScore >= minS) a.p2Overflow = true;
        else held = `${CAPPED} (daily P2 limit ${lim}; score < ${minS})`;
      }
    }
    /* soundMuted is a boolean on every new row: true only when the owner's Sound OFF silenced a delivered alert
       (soundMutedBy says who). Since 2026-10-11 this includes a critical P5 alert — it stays delivered. */
    a.soundMuted = false;
    if (held) { a.sound = 'none'; a.held = held; if (/muted/.test(held)) this.stats.muted++; else if (/quiet/.test(held)) this.stats.quiet++; else if (held === INFO_ONLY) this.stats.infoOnly = (this.stats.infoOnly || 0) + 1; }
    else {
      if (ch.sound && !om.sound) { a.sound = 'none'; a.soundMuted = true; a.soundMutedBy = 'owner'; }
      else if (!ch.sound) a.sound = 'none';
      if (ch.inbox) { const ib = this._inbox(); if (ib && typeof ib.send === 'function') { Promise.resolve(ib.send({ id: 'ae:' + a.id, title: a.text.split('\n')[0], body: a.text, kind: 'alerts-engine', soundMuted: a.soundMuted })).catch(() => {}); deliver.push({ ch: 'inbox', ok: true }); } }
      if (ch.toast) deliver.push({ ch: 'toast', ok: true });
    }
    a.delivered = deliver;
    if (p2t) { if (isCapped(a)) this.p2Cap.cappedP2Trade++; else if (!held) { this.p2Cap.deliveredP2Trade++; if (a.p2Overflow) this.p2Cap.overflowDelivered++; } }
    this.recent.set(dedupeKey, { at: t, level });
    if (a.onceKey) this.once.add(a.onceKey);
    this.alerts.push(a); this.stats.fired++;
    this._append(a);
    for (const fn of this.listeners) safe(() => fn(a));
    return a;
  }
  /* 26-11 (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md step 1): what the owner needs NEXT TO the alert, added after the
     message text is built so nothing existing changes. eventAt = when the condition became true (rule's own minute, or the
     shadow TICK event when its day-low agrees with the rule's low within 1 %); delaySec = at − eventAt; null = unknown.
     ctx.stock = the stock's one-side track from the in-process one-side scanner (no HTTP); chainUrl = the strike page. */
  _enrich(a, c) {
    try {
      let ev = isNum(c.eventAt) && c.eventAt <= a.at ? c.eventAt : null, src = ev == null ? null : (c.eventSource || 'rule');
      if (isNum(c.levelX)) a.levelX = c.levelX;
      if (a.rule === 'milestone' && a.contract && this.tickMs && isNum(c.levelX)) {
        const k = `${a.contract.sym}|${a.contract.type}|${Number(a.contract.strike)}|${a.contract.expiry}`;
        const sh = safe(() => this.tickMs.lookup(k, c.levelX), null);
        if (sh && isNum(sh.tickAt) && sh.tickAt <= a.at) {
          a.tickEventAt = sh.tickAt; a.tickLow = sh.low;
          const sameLow = isNum(c.lowSampled) && c.lowSampled > 0 && Math.abs(sh.low / c.lowSampled - 1) <= 0.01;
          if (sameLow || ev == null) { ev = sh.tickAt; src = 'tick'; }
        }
      }
      a.eventAt = ev; a.eventSource = src; a.delaySec = CTX.delaySec(a.at, ev);
      const sym = a.contract && a.contract.sym ? String(a.contract.sym).toUpperCase() : this._symOfSubject(a);
      a.chainUrl = sym ? CTX.chainUrl(sym) : null;
      a.ctx = { stock: sym && !CTX.INDEX.has(sym) ? this._stockCtx(sym, a.contract && a.contract.type) : null };
    } catch (e) { this.stats.enrichErrors = (this.stats.enrichErrors || 0) + 1; this.stats.lastError = `enrich: ${e.message}`; }
  }
  /** a STOCK alert with no contract names its stock first in the subject ("LODHA T3", "NIFTYFPI") — only a board stock counts */
  _symOfSubject(a) {
    if (a.tag !== 'STOCK' || !a.subject) return null;
    const m = /^([A-Z][A-Z0-9&-]{1,20})\b/.exec(String(a.subject)); if (!m) return null;
    const src = this._stockSource();
    return src && typeof src.row === 'function' && src.row(m[1]) ? m[1] : null;
  }
  _stockSource() {
    if (this.deps.stockSource) return typeof this.deps.stockSource === 'function' ? this.deps.stockSource() : this.deps.stockSource;
    const m = safe(() => require('./oneside/mount'), null);
    return m && typeof m.peek === 'function' ? safe(() => m.peek(), null) : null;
  }
  _stockCtx(sym, type) {
    const src = this._stockSource(); if (!src) return null;
    const row = typeof src.row === 'function' ? safe(() => src.row(sym), null) : null;
    const bars = typeof src.bars === 'function' ? safe(() => src.bars(sym), null) : null;
    return CTX.stockContext({ row, bars, optionType: type || null });
  }
  _append(a) {
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(this.logFile(a.day), JSON.stringify(a) + '\n'); }
    catch (e) { this.stats.errors++; this.stats.lastError = `log write: ${e.message}`; }
  }

  /**
   * The list the UI reads. An alert of a type the owner switched OFF (held 'muted (owner)') is left out unless
   * includeMuted is true (audits / stats); `hiddenMuted` says how many were left out, so the absence is visible.
   * The jsonl, the summary and the outcome measurement are not filtered.
   */
  feed({ since = 0, day = null, limit = 500, priority = null, includeMuted = false } = {}) {
    const d = day || ymd(this.now());
    const rows = d === this.day ? this.alerts : this.readLog(d);
    const inWindow = rows.filter((a) => a.at > Number(since || 0) && (!priority || a.priority === priority));
    const listed = includeMuted ? inWindow : inWindow.filter((a) => !isOwnerMuted(a));
    const out = listed.slice(-limit);
    return { ok: true, day: d, count: out.length, rows: out, includeMuted: !!includeMuted, hiddenMuted: inWindow.length - listed.length,
      stats: this.stats, unmeasured: this.unmeasuredView(), probTable: this.tableInfo() };
  }
  unmeasuredView() { return [...this.unmeasured.entries()].map(([k, v]) => ({ bucket: k, contracts: v.contracts.size, n: v.n, reason: v.reason, example: v.example })).sort((a, b) => b.contracts - a.contracts).slice(0, 40); }
  tableInfo() { const t = this.table; return t ? { builtAt: t.builtAt, window: t.window, cases: t.cases, cells: Object.keys(t.cells || {}).length } : { builtAt: null, note: this._tableNote || 'not built yet' }; }

  /* ── the measured table: read it, or build it in a CHILD process (never on the bot's thread) ── */
  ensureTable() {
    const f = path.join(this.dir, 'prob-table.json');
    if (!this.deps.probTable) { try { const t = readJsonSync(f, { fallback: null }); if (t && t.cells) this.table = t; } catch (e) { warnOnce('prob-table read', e); } }
    if (this.deps.noBuild || this._building) return;
    const age = this.table ? this.now() - Date.parse(this.table.builtAt) : Infinity;
    if (age < 20 * 3600e3 && this.table && (this.table.window.indexFrom === this.cfg.prob.indexFrom)) return;
    this._building = true; this._tableNote = 'building in a child process…';
    try {
      const ch = spawn(process.execPath, [path.join(__dirname, 'alerts-prob.js'), '--build', '--out', f, '--index-from', this.cfg.prob.indexFrom], { stdio: 'ignore', windowsHide: true });
      ch.on('exit', (code) => { this._building = false; this._tableNote = code === 0 ? null : `table build exited ${code}`; if (code === 0) { try { this.table = readJsonSync(f); } catch (e) { this._tableNote = e.message; } } });
      ch.on('error', (e) => { this._building = false; this._tableNote = 'table build failed: ' + e.message; });
    } catch (e) { this._building = false; this._tableNote = 'table build failed: ' + e.message; }
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════
     6. COLLECTORS — each records whether its input is there, so "no alert" is never confused
        with "no input". All are read-only.
     ════════════════════════════════════════════════════════════════════════════════════════ */
  /** an exchange session on `day`? (market-calendar + listed special sessions; deps.isTradingDay overrides) */
  tradingDay(day) {
    try { return !!(this.deps.isTradingDay || writingFlow.isTradingDay)(day); } catch (_) { return true; }
  }
  _in(name, ok, extra = {}) { this.inputs[name] = { ok: !!ok, at: new Date(this.now()).toISOString(), ...extra }; }
  async _get(p) {
    const f = this.deps.fetch || (async (u) => { const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}${u}`, { headers: { 'cache-control': 'no-store' } }); return r.json(); });
    return f(p);
  }

  /** stock options: data/blast-watch/min/<day>.jsonl.gz, read incrementally (each minute is its own gzip member) */
  readStockMinutes(day) {
    const f = path.join(this.dirs.blastMin, `${day}.jsonl.gz`);
    if (!this.mkt.stock || this.mkt.stock.day !== day) this.mkt.stock = { day, off: 0, keys: [], c: new Map(), lastM: null, coverage: null };
    const S = this.mkt.stock;
    let st; try { st = fs.statSync(f); } catch (_) { this._in('stockMinutes', false, { error: `no ${path.basename(f)} yet (blast-watch records from 09:15)` }); return S; }
    if (st.size > S.off) {
      let buf; try { const fd = fs.openSync(f, 'r'); buf = Buffer.alloc(st.size - S.off); fs.readSync(fd, buf, 0, buf.length, S.off); fs.closeSync(fd); } catch (e) { this._in('stockMinutes', false, { error: e.message }); return S; }
      let text; try { text = zlib.gunzipSync(buf).toString('utf8'); } catch (e) { this._in('stockMinutes', false, { error: 'a minute is still being written: ' + e.message }); return S; }
      S.off = st.size;
      for (const line of text.split('\n')) {
        if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
        if (x.keys) { S.keys = x.keys; continue; }
        if (!Array.isArray(x.p) || !isNum(x.m)) continue;
        const i = x.m - OPEN; if (i < 0 || i >= NMIN) continue;
        let have = 0;
        for (let j = 0; j < S.keys.length; j++) {
          const k = S.keys[j]; let c = S.c.get(k);
          if (!c) { c = newSeries(k); S.c.set(k, c); }
          const p = x.p[j]; if (isNum(p) && p > 0) { c.p[i] = p; have++; }
          if (Array.isArray(x.v) && isNum(x.v[j])) c.v[i] = x.v[j];
          if (Array.isArray(x.oi) && isNum(x.oi[j])) c.oi[i] = x.oi[j];
        }
        S.lastM = x.m; S.coverage = S.keys.length ? have / S.keys.length : null;
      }
    }
    this._in('stockMinutes', S.lastM !== null, { lastMinute: S.lastM === null ? null : hm(S.lastM), contracts: S.c.size, coveragePct: S.coverage === null ? null : Math.round(S.coverage * 1000) / 10 });
    return S;
  }
  /** index options: data/opt-candles/<day>.json (1-min OHLC of every polled strike) */
  readIndexMinutes(day) {
    const f = path.join(this.dirs.optCandles, `${day}.json`);
    if (!this.mkt.index || this.mkt.index.day !== day) this.mkt.index = { day, mtime: 0, c: new Map(), lastM: null };
    const X = this.mkt.index;
    let st; try { st = fs.statSync(f); } catch (_) { this._in('indexMinutes', false, { error: `no data/opt-candles/${day}.json yet` }); return X; }
    if (`${st.mtimeMs}:${st.size}` !== X.mtime) {      // size too: two writes inside one clock tick share an mtime
      let j; try { j = readJsonSync(f); } catch (e) { this._in('indexMinutes', false, { error: e.message }); return X; }
      X.mtime = `${st.mtimeMs}:${st.size}`; const base = dayStart(day);
      for (const [k, bars] of Object.entries((j && j.series) || {})) {
        const [inst, ks, type] = k.split('|'); const strike = Number(ks);
        if (!inst || !isNum(strike) || (type !== 'CE' && type !== 'PE') || !Array.isArray(bars)) continue;
        const key = `${inst}|${type}|${strike}`;
        let c = X.c.get(key); if (!c) { c = newSeries(key, { sym: inst, type, strike, src: 'INDEX' }); X.c.set(key, c); }
        for (const b of bars) { if (!Array.isArray(b) || !isNum(b[0]) || !isNum(b[4])) continue; const i = Math.round((b[0] - base) / 60e3) - OPEN; if (i >= 0 && i < NMIN && b[4] > 0) { c.p[i] = b[4]; if (X.lastM === null || OPEN + i > X.lastM) X.lastM = OPEN + i; } }
      }
    }
    this._in('indexMinutes', X.lastM !== null, { lastMinute: X.lastM === null ? null : hm(X.lastM), contracts: X.c.size });
    return X;
  }
  /** T84 (owner 2026-10-12): FINAL 1-minute option closes built from the Dhan WebSocket trades by the EMA scanner's builders
      (ws-bars router; a minute closes at its end + close_grace_ms, later trades are LATE_TICK only). null = router not mounted. */
  readWsMinutes(day) {
    let W = this.deps.wsBars;
    if (W === undefined) { try { W = require('./ema-scanner/ws-bars').peek(); } catch (e) { warnOnce('ws-bars', e); W = null; } }
    if (!W || typeof W.optionMinutes !== 'function') { this._in('wsOptionBars', true, { contracts: 0, note: 'WebSocket option bars not mounted — minute record only' }); return null; }
    let m = null; try { m = W.optionMinutes(day); } catch (e) { this._in('wsOptionBars', false, { error: e.message }); return null; }
    this._in('wsOptionBars', true, { contracts: m.size });
    return m;
  }
  /** a contract's minute series with the FINAL WebSocket closes laid over it: a covered minute with no trade is NaN (never a
      price); a minute the feed did not cover keeps the record's value. Volume / OI stay the record's (cumulative) arrays. */
  _wsOverlay(series, w, key, extra = {}) {
    const p = new Float32Array(NMIN).fill(NaN);
    if (series) p.set(series.p);
    for (let i = 0; i < NMIN && i < w.st.length; i++) { if (w.st[i] === 1) p[i] = w.p[i]; else if (w.st[i] === 2) p[i] = NaN; }
    const base = series || { key, v: new Float64Array(NMIN).fill(NaN), oi: new Float64Array(NMIN).fill(NaN), ...extra };
    return { ...base, p, wsFinal: true };
  }
  /* T86 (docs/198 §61): every index chain is a BROKER (Dhan) chain, judged by the same freshness rule. SENSEX used to
     come from /api/options/analytics — the Sensibull route, whose fetcher says "last market close", stamped with the
     poll time so its age was invisible. It now reads the SENSEX chain the bot loop already fetched
     (/api/index-chain/latest — never fetches, no extra chain-lane load). chainAt = when the chain ARRIVED from the
     broker; older than CHAIN_MAX_AGE_MS → stale → null. SENSEX must carry a chainAt and has NO fallback (no minute-record
     parity, never the Sensibull route): unavailable = "SENSEX input unavailable — no SENSEX alerts". `at` stays the
     poll time (the history grid every rule reads is unchanged). */
  async readChains(t) {
    const out = {};
    for (const [inst, url, needAt] of CHAIN_SOURCES) {
      let meta = { source: null, chainAt: null, ageSec: null, stale: null, bars: 'sampled' };
      try {
        const j = await this._get(url);
        const rows = Array.isArray(j && j.optionChain) ? j.optionChain : [];
        if (!rows.length || !isNum(Number(j.spotPrice))) throw new Error(j && j.error ? j.error : 'empty chain');
        const ca = Number(j.chainAt), chainAt = j.chainAt != null && isNum(ca) && ca > 0 ? ca : null;
        const ageMs = chainAt === null ? null : t - chainAt;
        meta = { source: j.source || null, chainAt, ageSec: ageMs === null ? null : Math.round(ageMs / 100) / 10, stale: ageMs === null ? null : ageMs > CHAIN_MAX_AGE_MS, bars: 'sampled' };
        if (needAt && chainAt === null) throw new Error('the chain carries no chainAt — its age is unknown');
        if (meta.stale) throw new Error(`stale: the chain arrived ${meta.ageSec} s ago (limit ${CHAIN_MAX_AGE_MS / 1000} s)`);
        out[inst] = { inst, at: t, spot: Number(j.spotPrice), atm: j.atmStrike, rows, chainAt, stale: false, source: meta.source, bars: 'sampled' };
      } catch (e) {
        out[inst] = null;
        const msg = String(e.message || e).slice(0, 160);
        this._in('chain:' + inst, false, { error: inst === 'SENSEX' ? `SENSEX input unavailable — no SENSEX alerts (${msg})` : msg, url, ...meta });
        continue;
      }
      this._in('chain:' + inst, true, { strikes: out[inst].rows.length, url, ...meta });
    }
    return out;
  }
  readJsonlTail(file, offKey, bufKey) {
    let st; try { st = fs.statSync(file); } catch (_) { return { ok: false, rows: [] }; }
    if (st.size < this[offKey]) this[offKey] = 0;
    if (st.size === this[offKey]) return { ok: true, rows: [] };
    let txt; try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(st.size - this[offKey]); fs.readSync(fd, b, 0, b.length, this[offKey]); fs.closeSync(fd); txt = b.toString('utf8'); } catch (e) { return { ok: false, rows: [], error: e.message }; }
    const cut = txt.lastIndexOf('\n'); if (cut < 0) return { ok: true, rows: [] };
    this[offKey] += Buffer.byteLength(txt.slice(0, cut + 1));
    const rows = txt.slice(0, cut).split('\n').map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
    return { ok: true, rows };
  }

  /** everything one tick needs, gathered once */
  async collect(t = this.now()) {
    const day = ymd(t), m = minIST(t);
    if (this.day !== day) this._resetDay(day);
    const ctx = { t, day, m, chains: {}, stock: null, index: null, cards: [], news: [], positions: null, trades: null, ban: null, meetings: null, candles: {}, oiU: null, health: {}, blast: null };
    /* the live block needs a SESSION, not only the clock: on Sat 2026-10-10 the broker chain served moving
       OI / LTP with the spot frozen at Friday's close, and 226 market alerts, a writing board and OI-mismatch
       samples were built from it (docs/207 §12). market-calendar decides; deps.isTradingDay in tests. */
    const session = this.tradingDay(day);
    ctx.tradingDay = session;
    this._in('session', true, session ? { tradingDay: true } : { tradingDay: false, note: 'not a trading day (market-calendar) — chains, minutes, positions and candles are not read' });
    const live = session && m >= OPEN && m <= CLOSE + 5;
    if (live) {
      ctx.stock = this.readStockMinutes(day);
      ctx.index = this.readIndexMinutes(day);
      ctx.ws = this.readWsMinutes(day);                 // T84: FINAL 1-min option closes from the WebSocket trades
      ctx.chains = await this.readChains(t);
      if (this.dirs.emaCards) {
        const C = this.readJsonlTail(path.join(this.dirs.emaCards, `cards-${day}.jsonl`), '_cardsOff');
        ctx.cards = C.rows; this._in('emaCards', C.ok, { newCards: C.rows.length, ...(C.ok ? {} : { error: 'no cards file for today yet' }) });
      } else this._in('emaCards', false, { error: 'inputs.emaCardsDir is not set in config/alerts.json' });
      try { ctx.positions = await this._get('/api/positions'); this._in('positions', !!(ctx.positions && ctx.positions.ok), { open: ctx.positions && ctx.positions.positions ? ctx.positions.positions.length : null }); }
      catch (e) { this._in('positions', false, { error: e.message }); }
      ctx.trades = this.readTrades(day);
      try { const b = await this._get('/api/blast-watch'); ctx.blast = b && Array.isArray(b.blasts) ? b.blasts : null; } catch (_) { ctx.blast = null; }
      /* index candles — 5m every 5 min (squeeze, ATR), 15m every 15 min (trend) */
      const need = (k, every) => { const last = this['_c_' + k] || 0; if (t - last < every * 60e3 - 5e3) return false; this['_c_' + k] = t; return true; };
      for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
        if (need('5' + inst, 5)) { try { const j = await this._get(`/api/chart/candles?symbol=${inst}&tf=5`); this._candles5 = this._candles5 || {}; this._candles5[inst] = j && j.ok ? { ...j, fetchedAt: t } : null; /* T156: fetch time decides finality */ this._in('candles5:' + inst, !!(j && j.ok), j && j.ok ? { bars: j.bars } : { error: j && (j.error || j.note) }); } catch (e) { this._in('candles5:' + inst, false, { error: e.message }); } }
      }
      for (const inst of this.cfg.rules.indexTrend.insts || []) {
        if (need('15' + inst, 15)) { try { const j = await this._get(`/api/chart/candles?symbol=${inst}&tf=15`); this._candles15 = this._candles15 || {}; this._candles15[inst] = j && j.ok ? j : null; this._in('candles15:' + inst, !!(j && j.ok), j && j.ok ? { bars: j.bars } : { error: j && (j.error || j.note) }); } catch (e) { this._in('candles15:' + inst, false, { error: e.message }); } }
      }
      ctx.candles = { tf5: this._candles5 || {}, tf15: this._candles15 || {} };
      if (need('oiU', 3)) { try { const fn = this.deps.oiUnderlyings || (() => require('./nse-sources').oiUnderlyings()); const r = await fn(); this._oiU = r; this._in('oiUnderlyings', !!(r && r.ok), r && r.ok ? { symbols: r.map.size, nseAt: r.at } : { error: r && r.error }); } catch (e) { this._in('oiUnderlyings', false, { error: e.message }); } }
      ctx.oiU = this._oiU || null;
      /* rule 7: today's 210-stock chain sweep, read incrementally (≤ 8 MB per tick) */
      const sw = safe(() => this.mm.readSweeps(day), { ok: false, error: 'sweep read threw' });
      this._in('stockSweeps', sw.ok, sw.ok ? { added: sw.added, behindBytes: sw.behindBytes } : { error: sw.error });
    }
    const N = this.readJsonlTail(path.join(this.dirs.newsPanel, `${day}.jsonl`), '_newsOff');
    ctx.news = N.rows; this._in('newsPanel', N.ok, { newRows: N.rows.length });
    const ND = this.readJsonlTail(path.join(this.dirs.newsReport, `diagram-events-${day}.jsonl`), '_ndOff');
    ctx.newsDiagram = ND.rows; this._in('newsDiagram', true, ND.ok ? { newEvents: ND.rows.length } : { note: 'no news diagram events today yet' });
    const BZ = this.readJsonlTail(path.join(this.dirs.buzz, `events-${day}.jsonl`), '_bzOff');
    ctx.buzz = BZ.rows; this._in('buzz', true, BZ.ok ? { newEvents: BZ.rows.length } : { note: 'no buzz lane events today yet' });
    if (!this._banAt || t - this._banAt > 30 * 60e3) { this._banAt = t; try { const fn = this.deps.banList || (() => require('./nse-sources').banList()); this._ban = await fn(); this._in('banList', !!(this._ban && this._ban.ok), this._ban && this._ban.ok ? { tradeDate: this._ban.tradeDate } : { error: this._ban && this._ban.error }); } catch (e) { this._in('banList', false, { error: e.message }); } }
    ctx.ban = this._ban || null;
    if (m >= 8 * 60 + 55 && m <= CLOSE + 20) {
      for (const [k, u] of [['dataHealth', '/api/data-health'], ['dataPanel', '/api/data-panel'], ['token', '/api/dhan/token']]) {
        try { ctx.health[k] = await this._get(u); this._in(k, true); } catch (e) { ctx.health[k] = null; this._in(k, false, { error: e.message }); }
      }
    }
    return ctx;
  }
  readTrades(day) {
    const rows = [];
    for (const f of this.dirs.ledgers) {
      let a; try { a = readJsonSync(f); } catch (_) { continue; }
      if (!Array.isArray(a)) a = Array.isArray(a && a.trades) ? a.trades : [];
      for (const x of a) {
        if (!x || !isNum(Number(x.pnl))) continue;
        const d = x.closeDate || x.date || (x.exitAt ? ymd(Date.parse(x.exitAt)) : null);
        if (d !== day) continue;
        const at = x.exitAt ? Date.parse(x.exitAt) : (isNum(x.closeMins) ? dayStart(day) + x.closeMins * 60e3 : null);
        rows.push({ engine: path.basename(f, '.json'), pnl: Number(x.pnl), at, inst: x.inst, strike: x.strike, side: x.side || x.type });
      }
    }
    rows.sort((a, b) => (a.at || 0) - (b.at || 0));
    this._in('tradeLedgers', true, { todayClosed: rows.length });
    return rows;
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════
     7. THE UNIVERSE OF LIVE CONTRACTS — one shape for index and stock
     ════════════════════════════════════════════════════════════════════════════════════════ */
  contracts(ctx) {
    const out = [], mi = ctx.m - OPEN;
    const lastIdx = (arr, upto) => { for (let i = Math.min(upto, NMIN - 1); i >= 0 && i > upto - 4; i--) if (!Number.isNaN(arr[i])) return i; return -1; };
    let reg = null; try { reg = require('./instrument-registry'); } catch (e) { warnOnce('instrument-registry (contracts)', e); }
    const cal = safe(() => require('./market-calendar'), null);
    /* T84: a contract the WebSocket router covers is priced on its FINAL 1-min closes (closed at minute end + grace — the
       no-repaint rule), never on a forming minute; null = not covered / router behind → the record and chain stand */
    const wsOf = (key, ser, extra) => {
      const w = ctx.ws && ctx.ws.get(key);
      if (!w || w.lastM === null || ctx.m - w.lastM > 3) return null;
      let j = -1; for (let i = Math.min(mi, NMIN - 1, w.st.length - 1); i >= 0; i--) if (w.st[i] === 1) { j = i; break; }
      return j < 0 ? null : { series: this._wsOverlay(ser, w, key, extra), ltp: w.p[j] };
    };
    /* index: the chain is the live price; the minute record gives today's path */
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
      const ch = ctx.chains[inst];
      let exp = null; try { exp = prob.indexExpiry(inst, ctx.day, cal); } catch (e) { warnOnce(`indexExpiry ${inst}`, e); }
      const dte = prob.sessionsBetween(ctx.day, exp, cal);
      const lot = reg ? safe(() => reg.lotSize(inst), null) : null;
      if (!ch) {
        /* T86: SENSEX fails CLOSED — no chain (unavailable / stale / no chainAt) = no SENSEX contracts at all */
        if (inst === 'SENSEX') continue;
        /* chain poll down: fall back to the minute record, spot by put-call parity — the same
           method the probability table was measured with */
        if (!ctx.index) continue;
        const legs = [...ctx.index.c.values()].filter((c) => c.sym === inst);
        const at = (c) => { const i = lastIdx(c.p, mi); return i >= 0 ? c.p[i] : null; };
        let best = null; const by = new Map();
        for (const c of legs) { const b = by.get(c.strike) || {}; b[c.type] = at(c); by.set(c.strike, b); }
        for (const [k, b] of by) if (isNum(b.CE) && isNum(b.PE)) { const d = Math.abs(b.CE - b.PE); if (!best || d < best.d) best = { d, spot: k + b.CE - b.PE }; }
        if (!best) continue;
        for (const c of legs) { const W = wsOf(`${inst}|${c.type}|${c.strike}`, c); const ltp = W ? W.ltp : at(c); if (!(ltp > 0)) continue; out.push({ key: `${inst}|${c.type}|${c.strike}|${exp}`, src: 'INDEX', sym: inst, type: c.type, strike: c.strike, expiry: exp, dte, lot, ltp, spot: best.spot, series: W ? W.series : c, iv: null, oi: null, vol: null, fromMinutes: true, wsFinal: !!W }); }
        continue;
      }
      for (const r of ch.rows) for (const type of ['CE', 'PE']) {
        const leg = r[type === 'CE' ? 'ce' : 'pe'] || {};
        const ser = ctx.index && ctx.index.c.get(`${inst}|${type}|${r.strike}`);
        const W = wsOf(`${inst}|${type}|${r.strike}`, ser || null, { sym: inst, type, strike: r.strike, src: 'INDEX' });
        const ltp = W ? W.ltp : Number(leg.ltp);
        if (!(ltp > 0)) continue;
        out.push({ key: `${inst}|${type}|${r.strike}|${exp}`, src: 'INDEX', sym: inst, type, strike: r.strike, expiry: exp, dte, lot, ltp, spot: ch.spot, series: W ? W.series : ser || null, iv: isNum(leg.iv) ? leg.iv : null, oi: isNum(leg.oi) ? leg.oi : null, vol: isNum(leg.volume) ? leg.volume : null, wsFinal: !!W });
      }
    }
    /* stock: the blast-watch minute record */
    if (ctx.stock) {
      const lotOf = this.deps.lotOf || ((s) => safe(() => require('./nse-sources').lotOf(s), null));
      for (const [k, c] of ctx.stock.c) {
        if (k.startsWith('S:')) continue;
        const W = wsOf(k, c);
        const i = lastIdx(c.p, mi); if (i < 0 && !W) continue;
        const [sym, type, ks, expiry] = k.split('|');
        const s = ctx.stock.c.get('S:' + sym); const si = s ? lastIdx(s.p, mi) : -1;
        out.push({ key: k, src: 'STOCK', sym, type, strike: Number(ks), expiry, dte: prob.sessionsBetween(ctx.day, expiry, cal), lot: lotOf(sym), ltp: W ? W.ltp : c.p[i], spot: si >= 0 ? s.p[si] : null, series: W ? W.series : c, iv: null, wsFinal: !!W });
      }
    }
    /* T84: a ladder contract the WebSocket router has FINAL minutes for but the minute record does not (record late / down) */
    if (ctx.ws) {
      const lotOf = this.deps.lotOf || ((s) => safe(() => require('./nse-sources').lotOf(s), null));
      const seen = new Set(out.map((c) => c.key));
      for (const [k, w] of ctx.ws) {
        if (w.src !== 'STOCK' || seen.has(k)) continue;
        const W = wsOf(k, null, { sym: w.sym, type: w.type, strike: w.strike, src: 'STOCK' }); if (!W) continue;
        const s = ctx.stock && ctx.stock.c.get('S:' + w.sym); const si = s ? lastIdx(s.p, mi) : -1;
        out.push({ key: k, src: 'STOCK', sym: w.sym, type: w.type, strike: Number(w.strike), expiry: w.expiry, dte: prob.sessionsBetween(ctx.day, w.expiry, cal), lot: lotOf(w.sym), ltp: W.ltp, spot: si >= 0 ? s.p[si] : null, series: W.series, iv: null, wsFinal: true });
      }
    }
    return out;
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════
     8. THE EVALUATORS — one per rule; each returns candidate alerts (pure on ctx + history)
     ════════════════════════════════════════════════════════════════════════════════════════ */
  runRules(ctx) {
    const R = this.cfg.rules, out = [];
    const live = ctx.tradingDay !== false && ctx.m >= OPEN && ctx.m <= CLOSE;   // a session, not only the clock (docs/207 §12)
    const add = (list) => { for (const x of list || []) out.push(x); };
    const C = live ? this.contracts(ctx) : [];
    this._chainHistory(ctx);
    this._wfFeed(ctx);
    if (live) {
      add(this.evCandidates(ctx, C));
      add(this.evMilestones(ctx, C));
      add(this.evWallSqueeze(ctx));
      add(this.evSilent(ctx));
      add(this.evEma(ctx));
      add(this.evMismatch(ctx));
      add(this.evIvSpike(ctx));
      add(this.evVolBurst(ctx, C));
      add(this.evWallShift(ctx));
      add(this.evSqueeze(ctx));
      add(this.evPositions(ctx, C));
      add(this.evDayStop(ctx));
      add(this.evIndexTrend(ctx));
      add(this.evWriting(ctx));
      /* T72 — §8 #6 / #8 / #19 */
      if (R.squeezeReversal && R.squeezeReversal.on) add(this.evSqueezeReversal(ctx));
      if ((R.reversalTopBottom && R.reversalTopBottom.on) || (R.revAgainstOpen && R.revAgainstOpen.on)) {
        const rv = this._revRows(ctx);
        if (R.reversalTopBottom.on) add(this.evReversalTopBottom(ctx, rv));
        if (R.revAgainstOpen.on) add(this.evRevAgainstOpen(ctx, rv));
      }
    }
    add(this.evNews(ctx));
    add(this.evNewsDiagram(ctx));
    add(this.evBuzz(ctx));
    add(this.evBan(ctx));
    add(this.evSystem(ctx));
    /* rule 7's forward scorecard: prices 15/30/60 min after each detection and at the close */
    safe(() => { this.mm.setDay(ctx.day); this._mmPrices(ctx); this.mm.resolveOutcomes(ctx.t); }, null);
    labelBars(out, C);                                              // T78: which bars each alert's decision used (label only)
    /* the flood guard: at most maxPerTickPerRule per rule per tick, best first */
    const by = new Map(); for (const a of out) { if (!R[a.rule] || !R[a.rule].on || !this._wouldFire(a, ctx.t)) continue; const l = by.get(a.rule) || []; l.push(a); by.set(a.rule, l); }
    const keep = [];
    for (const [, l] of by) { l.sort((a, b) => (b.rank || 0) - (a.rank || 0)); keep.push(...l.slice(0, this.cfg.maxPerTickPerRule)); this.stats.capped += Math.max(0, l.length - this.cfg.maxPerTickPerRule); }
    const P = { P1: 0, P2: 1, P3: 2, P4: 3, P5: 4 };
    keep.sort((a, b) => P[RULE[a.rule].p] - P[RULE[b.rule].p]);    // primary alerts first
    return keep;
  }

  /** the dedupe decision of emit(), without its side effects */
  _wouldFire(c, t) {
    if (c.onceKey && this.once.has(c.onceKey)) return false;
    const rule = RULE[c.rule]; if (!rule) return false;
    const ck = c.contract ? `${c.contract.sym}|${c.contract.type || ''}|${c.contract.strike ?? ''}|${c.contract.expiry || ''}` : (c.subject || '');
    const prev = this.recent.get(`${rule.family}|${ck}`);
    return !(prev && t - prev.at < this.cfg.dedupeMin * 60e3 && !((isNum(c.level) ? c.level : 0) > prev.level));
  }
  _features(c, ctx) { return { src: c.src, premium: c.ltp, minute: ctx.m, dte: c.dte, otm: prob.otmOf(c.type, c.strike, c.spot) }; }
  _sizing(c) {
    if (!isNum(c.lot) || !(c.lot > 0) || !(c.ltp > 0)) return {};
    const lots = Math.floor(this.cfg.budgetRs / (c.ltp * c.lot));
    return { lots, zeroRisk: lots * c.lot * c.ltp };
  }
  _wallInfo(inst) {
    const h = this.hist.chain[inst]; if (!h || !h.length) return null;
    const now = h[h.length - 1], then = h.find((x) => x.at >= now.at - 16 * 60e3 && x.at <= now.at - 14 * 60e3) || h[0];
    const ce = now.ceWall, unw = then && then.ceWall && then.ceWall.strike === ce.strike && ce.oi < then.ceWall.oi;
    const iv = now.atmIv, ivThen = then ? then.atmIv : null;
    return { oiWall: ce ? `${ce.strike} CE${unw ? ' unwinding' : ''}` : null, iv: isNum(iv) ? `${iv.toFixed(1)}${isNum(ivThen) ? (iv > ivThen ? ' ↑' : iv < ivThen ? ' ↓' : ' =') : ''}` : null };
  }
  _chartFor(c, t, tf = 5) { return chartLink({ sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry, tf, at: t }); }

  /* 1, 2, 12 — the measured candidates */
  evCandidates(ctx, C) {
    const R = this.cfg.rules, P = this.cfg.prob, out = [];
    if (!this.table) { this._in('probTable', false, { error: this._tableNote || 'not built' }); return out; }
    this._in('probTable', true, { builtAt: this.table.builtAt, window: this.table.window });
    for (const c of C) {
      if (!(c.ltp > 0) || ctx.m > 15 * 60) continue;
      const lk = prob.lookup(this.table, this._features(c, ctx), { minN: P.minN, minClusters: P.minClusters, potentialProb: P.potentialProb });
      if (!lk.key) continue;
      if (!lk.measured) {
        /* the honesty rule: no measured frequency, no P1 candidate. Recorded as "unmeasured". */
        const u = this.unmeasured.get(lk.key) || { contracts: new Set(), n: lk.n, reason: lk.reason, example: null };
        u.contracts.add(c.key); u.example = u.example || `${c.sym} ${c.strike} ${c.type} ${px(c.ltp)}`; this.unmeasured.set(lk.key, u); this.stats.unmeasured++;
        continue;
      }
      const base = { contract: { sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry }, price: c.ltp, chart: this._chartFor(c, ctx.t) };
      const once = (lv) => `cand|${c.key}|${lv}|${ctx.day}`;   // once per contract, level and day; a higher level re-alerts
      const wall = c.src === 'INDEX' ? this._wallInfo(c.sym) : null;
      const blast = c.src === 'STOCK' && Array.isArray(ctx.blast) ? ctx.blast.find((b) => b.key === c.key) : null;
      const fields = { premium: c.ltp, potential: lk.potential, prob: lk, score: blast ? `${blast.score}/10 ${blast.sign} (blast rule)` : null, side: c.type === 'CE' ? 'CALL' : 'PUT',
        oiWall: wall && wall.oiWall ? wall.oiWall : (c.src === 'STOCK' ? 'n/a (stock)' : null), iv: wall && wall.iv ? wall.iv : (isNum(c.iv) ? c.iv.toFixed(1) : 'n/a'), ...this._sizing(c),
        extra3: [`Avg value at close ${isNum(lk.endAvg) ? lk.endAvg.toFixed(2) + 'x' : 'n/a'}`, `Window ${this._win(c.src)}`], bucket: lk.key };
      const gu = (k) => `આવા જૂના ${lk.n} કેસમાંથી ${(lk.prob[k] * 100).toFixed(lk.prob[k] < 0.01 ? 1 : 0)}% દિવસ બંધ થતાં પહેલાં ${k} ગણા થયા (${lk.days} દિવસ, ${this._win(c.src)}). બંધ સમયે સરેરાશ ${isNum(lk.endAvg) ? lk.endAvg.toFixed(2) : '—'} ગણા રહ્યા${isNum(lk.endAvg) && lk.endAvg < 1 ? ' — ન વેચો તો મોટા ભાગે ઘટે છે' : ''}. આ માપેલી આવૃત્તિ છે, ખાતરી નથી.`;
      const ok5 = R.cand5x.on && lk.prob[5] >= R.cand5x.prob && lk.potential >= R.cand5x.potential && c.ltp >= R.cand5x.minPremium;
      const ok2 = R.cand2x.on && lk.prob[2] >= R.cand2x.prob && lk.potential >= R.cand2x.potential && c.ltp >= R.cand2x.minPremium;
      if (ok5) out.push({ ...base, rule: 'cand5x', level: 2, onceKey: once(2), title: '5X candidate', rank: lk.prob[5] * 10, fields: { ...fields, probK: 5 }, gu: gu(5) });
      else if (ok2) out.push({ ...base, rule: 'cand2x', level: 1, onceKey: once(1), title: '2X candidate', rank: lk.prob[2], fields: { ...fields, probK: 2 }, gu: gu(2) });
      if (R.lottery.on && lk.prob[25] > 0 && lk.prob[25] >= R.lottery.minProb) {
        out.push({ ...base, rule: 'lottery', level: 3, onceKey: once(3), title: '25X LOTTERY', rank: lk.prob[25], fields: { ...fields, probK: 25, potential: 25, side: 'LOTTERY (no side)' },
          gu: `લોટરી: આવા ${lk.n} કેસમાંથી માત્ર ${(lk.prob[25] * 100).toFixed(1)}% 25 ગણા થયા. ગુમાવી શકો એટલા જ પૈસા. કોઈ CALL/PUT સલાહ નથી.` });
      }
    }
    return out;
  }
  _win(src) { const w = this.table && this.table.window && this.table.window[src]; return w && w.from ? `${dMon(w.from)}–${dMon(w.to)}` : 'n/a'; }

  /* 3 — milestone k× from the day's low (a fact) */
  evMilestones(ctx, C) {
    const R = this.cfg.rules.milestone, out = [], mi = ctx.m - OPEN;
    for (const c of C) {
      const s = c.series; if (!s) continue;
      let low = Infinity, lowI = -1;
      for (let i = 0; i <= Math.min(mi, NMIN - 1); i++) { const v = s.p[i]; if (!Number.isNaN(v) && v > 0 && v < low) { low = v; lowI = i; } }
      if (!(low >= R.minLow) || lowI < 0) continue;
      const mult = c.ltp / low; let lv = -1;
      R.levels.forEach((k, i) => { if (mult >= k) lv = i; });
      if (lv < 0) continue;
      const k = R.levels[lv], mins = Math.max(0, ctx.m - (OPEN + lowI));
      /* 26-11 timing (docs/ALERT-2940-TIMING-RESEARCH): the first sampled minute at/above k × low after the low → eventAt =
         the END of that minute (the latest the cross can have happened in that sample); not in the series → null */
      let evAt = null;
      for (let j = lowI + 1; j <= Math.min(mi, NMIN - 1); j++) { const v = s.p[j]; if (!Number.isNaN(v) && v >= k * low) { evAt = Math.min(ctx.t, Date.parse(`${ctx.day}T00:00:00+05:30`) + (OPEN + j + 1) * 60e3); break; } }
      out.push({ rule: 'milestone', level: lv + 1, title: `${k}X from day low`, contract: { sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry }, price: c.ltp,
        eventAt: evAt, eventSource: evAt == null ? null : 'minute-sample', levelX: k, lowSampled: low,
        onceKey: `milestone|${c.key}|${k}|${ctx.day}`, rank: mult, logOnly: k < R.loudFrom ? `below ${R.loudFrom}X (log only — loudFrom)` : null,
        chart: this._chartFor(c, ctx.t, 1),
        fields: { premium: c.ltp, side: c.type === 'CE' ? 'CALL' : 'PUT', extra2: [`Day low ${px(low)} at ${hm(OPEN + lowI)}`, `Now ${mult.toFixed(2)}X in ${mins} min`], ...this._sizing(c) },
        gu: `દિવસના નીચા ભાવ ${px(low)} (${hm(OPEN + lowI)}) થી ${mult.toFixed(2)} ગણો થયો, ${mins} મિનિટમાં. આ હકીકત છે, આગાહી નથી.` });
    }
    return out;
  }

  /* history of each index chain: walls, ATM IV, per-strike volume and OI */
  _chainHistory(ctx) {
    for (const [inst, ch] of Object.entries(ctx.chains || {})) {
      if (!ch) continue;
      const h = this.hist.chain[inst] || (this.hist.chain[inst] = []);
      if (h.length && h[h.length - 1].at === ch.at) continue;
      let ceWall = null, peWall = null, atmRow = null;
      const legs = {};
      for (const r of ch.rows) {
        const ce = r.ce || {}, pe = r.pe || {};
        if (isNum(ce.oi) && (!ceWall || ce.oi > ceWall.oi)) ceWall = { strike: r.strike, oi: ce.oi };
        if (isNum(pe.oi) && (!peWall || pe.oi > peWall.oi)) peWall = { strike: r.strike, oi: pe.oi };
        if (!atmRow || Math.abs(r.strike - ch.spot) < Math.abs(atmRow.strike - ch.spot)) atmRow = r;
        legs[`CE|${r.strike}`] = { vol: isNum(ce.volume) ? ce.volume : null, oi: isNum(ce.oi) ? ce.oi : null, iv: isNum(ce.iv) ? ce.iv : null, ltp: isNum(ce.ltp) ? ce.ltp : null };
        legs[`PE|${r.strike}`] = { vol: isNum(pe.volume) ? pe.volume : null, oi: isNum(pe.oi) ? pe.oi : null, iv: isNum(pe.iv) ? pe.iv : null, ltp: isNum(pe.ltp) ? pe.ltp : null };
      }
      const ivs = atmRow ? [atmRow.ce && atmRow.ce.iv, atmRow.pe && atmRow.pe.iv].filter(isNum) : [];
      // walls are tracked at their own strike's OI too, so "unwinding" compares like with like
      h.push({ at: ch.at, spot: ch.spot, ceWall, peWall, atmStrike: atmRow ? atmRow.strike : null, atmIv: ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : null, legs });
      while (h.length && h[0].at < ch.at - 120 * 60e3) h.shift();
    }
  }
  _then(h, t, lookMin) { let best = null; for (const x of h) if (x.at <= t - lookMin * 60e3 + 30e3) best = x; return best; }

  /* 4 — OI wall squeeze (index) */
  evWallSqueeze(ctx) {
    const R = this.cfg.rules.oiWallSqueeze, out = [];
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
      const h = this.hist.chain[inst]; if (!h || h.length < 2) continue;
      const now = h[h.length - 1], then = this._then(h, now.at, R.lookbackMin); if (!then) continue;
      const c5 = ctx.candles && ctx.candles.tf5 && ctx.candles.tf5[inst];
      const bars = c5 && Array.isArray(c5.candles) ? c5.candles.map((b) => ({ o: b[1], h: b[2], l: b[3], c: b[4] })) : [];
      const a = atr(bars, 14); if (!isNum(a)) continue;
      for (const [side, w] of [['CE', now.ceWall], ['PE', now.peWall]]) {
        if (!w) continue;
        const prevOi = then.legs[`${side}|${w.strike}`] && then.legs[`${side}|${w.strike}`].oi;
        if (!isNum(prevOi) || prevOi <= 0) continue;
        const dropPct = (prevOi - w.oi) / prevOi * 100, dist = Math.abs(now.spot - w.strike);
        if (dist > R.atrMult * a || dropPct < R.unwindPct) continue;
        const leg = now.legs[`${side}|${w.strike}`] || {};
        const cal = safe(() => require('./market-calendar'), null);
        const exp = safe(() => prob.indexExpiry(inst, ctx.day, cal), null);
        const c = { sym: inst, type: side, strike: w.strike, expiry: exp };
        out.push({ rule: 'oiWallSqueeze', title: 'OI wall squeeze', contract: c, price: leg.ltp, rank: dropPct, chart: chartLink({ sym: inst, tf: 5, at: ctx.t }),
          fields: { premium: leg.ltp, side: side === 'CE' ? 'CALL' : 'PUT', oiWall: `${w.strike} ${side} unwinding −${dropPct.toFixed(1)}% in ${R.lookbackMin} min`, extra2: [`Spot ${r2(now.spot)} is ${dist.toFixed(0)} pts from the wall (ATR ${a.toFixed(0)})`], extra3: ['A rule, not a backtest'] },
          gu: `ભાવ સૌથી મોટી OI દીવાલ (${w.strike} ${side}) ની નજીક છે અને દીવાલ ${dropPct.toFixed(1)}% ઘટી — દીવાલ તૂટે તો ઝડપી ચાલ આવી શકે. આ નિયમ છે, માપેલી સંભાવના નથી.` });
      }
    }
    return out;
  }

  /* 5 — silent build-up (stocks, NSE OI spurts) */
  evSilent(ctx) {
    const R = this.cfg.rules.silentBuildup, out = [];
    const U = ctx.oiU; if (!U || !U.ok || !U.map) return out;
    const stamp = U.at || String(ctx.t);
    for (const [sym, x] of U.map) {
      const oi = Number(x.latestOI), price = Number(x.underlyingValue);
      if (!(oi > 0) || !(price > 0)) continue;
      const h = this.hist.oiU.get(sym) || []; if (!h.length || h[h.length - 1].stamp !== stamp) h.push({ at: ctx.t, stamp, oi, price });
      while (h.length && h[0].at < ctx.t - 60 * 60e3) h.shift(); this.hist.oiU.set(sym, h);
      const then = this._then(h, ctx.t, R.lookbackMin); if (!then || then === h[h.length - 1]) continue;
      const oiUp = (oi - then.oi) / then.oi * 100, mv = (price - then.price) / then.price * 100;
      if (oiUp > R.oiUpPct && Math.abs(mv) < R.flatPct) {
        out.push({ rule: 'silentBuildup', title: 'Silent build-up', subject: sym, tag: INDICES.has(sym) ? 'INDEX' : 'STOCK', rank: oiUp, chart: chartLink({ sym, tf: 5, at: ctx.t }),
          fields: { side: 'n/a (direction unknown)', extra2: [`OI +${oiUp.toFixed(1)}% in ${Math.round((ctx.t - then.at) / 60e3)} min`, `Price ${mv >= 0 ? '+' : ''}${mv.toFixed(2)}%`], extra3: ['OI = futures + options combined (NSE OI spurts)', 'A rule, not a backtest'] },
          gu: `${sym}: ભાવ લગભગ સ્થિર (${mv.toFixed(2)}%) પણ OI ${oiUp.toFixed(1)}% વધ્યું — કોઈ ચૂપચાપ પોઝિશન બનાવે છે. દિશા ખબર નથી.` });
      }
    }
    return out;
  }

  /* 6 — EMA scanner cards (read defensively: the scanner is being changed) */
  evEma(ctx) {
    const R = this.cfg.rules.emaCross, out = [];
    for (const c of ctx.cards || []) {
      if (!c || typeof c !== 'object' || !c.symbol) continue;
      if (c.replay || c.catchUp) continue;
      const raw = Number(c.score); if (!isNum(raw)) continue;
      const s10 = raw > 10 ? raw / 10 : raw;
      const blocked = Array.isArray(c.blockedBy) ? c.blockedBy.length > 0 : (Array.isArray(c.gates) ? c.gates.some((g) => g && g.blocks && !g.pass) : true);
      const eligible = c.state ? c.state === 'ELIGIBLE' : !blocked;
      if (!eligible || blocked || s10 < R.minScore) continue;
      const barEnd = Number(c.barEnd) || (Number(c.barT) + (Number(c.tf) || 5) * 60e3);
      if (!isNum(barEnd) || ctx.t - barEnd > R.maxAgeMin * 60e3 || barEnd > ctx.t + 60e3) continue;
      const leg = c.leg === 'PE' || c.cross === 'DOWN' ? 'PE' : 'CE';
      const pk = c.pick || {};
      const contract = isNum(Number(pk.strike)) && pk.strike !== null ? { sym: String(c.symbol).toUpperCase(), type: leg, strike: Number(pk.strike), expiry: pk.expiry || null } : null;
      const tf = CHART_TFS.includes(Number(c.tf)) ? Number(c.tf) : 5;
      out.push({ rule: 'emaCross', title: `EMA 9/21 cross ${leg === 'CE' ? 'CALL' : 'PUT'}`, contract, subject: contract ? null : String(c.symbol).toUpperCase(), tag: INDICES.has(String(c.symbol).toUpperCase()) ? 'INDEX' : 'STOCK',
        price: isNum(pk.ltp) ? pk.ltp : null, rank: s10, onceKey: `ema|${c.symbol}|${c.tf}|${c.barT}`,
        chart: chartLink({ sym: c.symbol, tf, at: Number(c.barT) }),
        fields: { premium: isNum(pk.ltp) ? pk.ltp : undefined, score: `${s10.toFixed(1)}/10`, side: leg === 'CE' ? 'CALL' : 'PUT', extra2: [`${tf}m bar ${hmOf(Number(c.barT))}`, `close ${c.close ?? '—'}`], extra3: ['EMA scanner rule, not a backtest'] },
        gu: `${c.symbol}: ${tf}-મિનિટ EMA 9/21 ક્રોસ, બધા ગેટ પાસ, સ્કોર ${s10.toFixed(1)}/10. આ સ્કેનરનો નિયમ છે, બેકટેસ્ટ નથી.` });
    }
    return out;
  }

  /* 7 — OI–price mismatch, nine types (oi-mismatch.js, docs/204). Ingest every tick (the baseline
     keeps learning even when the rule is off); evaluate only when it is on. */
  evMismatch(ctx) {
    const R = this.cfg.rules.oiPriceMismatch, out = [], M = this.mm;
    M.setDay(ctx.day);
    for (const [inst, ch] of Object.entries(ctx.chains || {})) if (ch) M.ingestChain(inst, ch);
    const U = ctx.oiU;
    if (U && U.ok && U.map) {
      const stamp = U.at || null;
      if (!stamp || this._mmOiuStamp !== stamp) { this._mmOiuStamp = stamp; for (const [sym, x] of U.map) M.ingestOiU(sym, ctx.t, Number(x && x.underlyingValue), Number(x && x.latestOI)); }
    }
    if (!R || !R.on) return out;
    const det = M.evaluate(ctx.t, R, { dedupeMin: this.cfg.dedupeMin });
    const sk = Object.entries(M.skips).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${v}× ${k}`);
    this._in('oiMismatch', true, { evaluated: M.stats.evaluated, detections: M.stats.detections, outcomes: M.stats.outcomes, pending: M.pending.size, baselineKeys: M.base.size, topSkipReasons: sk });
    const SRC = { chain: 'index chain polls — option OI of the polled strikes', sweep: 'stock chain sweep', oiu: 'NSE OI spurts (futures + options)' };
    for (const x of det) {
      const T = mismatch.TYPE[x.type], ms = M.measuredOf(x.type);
      const legTxt = x.legs.map((l) => `${l.label} ${l.raw > 0 ? '+' : ''}${l.raw}${mismatch.UNIT[l.m]} (z ${l.z}${l.flat ? ', flat' : ''})`);
      const score = ms.measured ? `measured: ${ms.hitPct}% of ${ms.n} read right at 60 min` : `unmeasured (n=${ms.n} of 30)`;
      out.push({ rule: 'oiPriceMismatch', subject: `${x.sym} T${x.type}`, tag: INDICES.has(x.sym) ? 'INDEX' : 'STOCK', level: x.strength, rank: x.strength,
        onceKey: `mm|${x.id}`, price: x.price, title: `T${x.type} ${T.name} — strength ${x.strength}/10${ms.measured ? '' : ' [unmeasured]'}`,
        chart: chartLink({ sym: x.sym, tf: 5, at: x.at }),
        fields: { score: `${x.strength}/10`, side: 'n/a (descriptive)', extra2: [...legTxt, `Window ${x.gapMin} min ${hmOf(x.thenAt)}→${hmOf(x.at)} (${SRC[x.src]})`],
          extra3: [`Scorecard ${score}`, 'DESCRIPTIVE — OI build-up rules measured no edge (doc 204)'],
          mismatch: { id: x.id, type: x.type, strength: x.strength, src: x.src, gapMin: x.gapMin, legs: x.legs, measured: ms.measured, n: ms.n } },
        gu: `${x.sym}: ${T.gu} તાકાત ${x.strength}/10 (${x.gapMin} મિનિટમાં). આ વર્ણન છે, આગાહી નથી — OI નિયમોમાં edge માપાયો નથી${ms.measured ? '' : '; આ પ્રકારનું પરિણામ હજી માપાયું નથી (n<30)'}.` });
    }
    return out;
  }
  /** prices for rule 7's outcomes that the detector does not see itself: the blast-watch stock spot */
  _mmPrices(ctx) {
    const S = ctx.stock; if (!S || !S.c) return;
    for (const sym of this.mm.prices.keys()) {
      const c = S.c.get('S:' + sym); if (!c) continue;
      for (let i = Math.min(ctx.m - OPEN, NMIN - 1); i >= 0 && i > ctx.m - OPEN - 4; i--) { const v = c.p[i]; if (isNum(v) && v > 0) { this.mm.observePrice(sym, dayStart(ctx.day) + (OPEN + i) * 60e3, v); break; } }
    }
  }

  /* 25, 26 — CALL / PUT writing (writing-flow.js, docs/207). The feed runs every tick whether or not the
     rules are on: the chart and the Writing Board read the same instance. */
  _wfFeed(ctx) {
    const W = this.wf; if (!W) return;
    safe(() => {
      if (W.day !== ctx.day) W.setDay(ctx.day);
      for (const [inst, ch] of Object.entries(ctx.chains || {})) if (ch) W.ingestChain(inst, ch);
      if (ctx.stock && ctx.stock.c) W.attachStock(ctx.stock, ctx.day);
      W.tick(ctx.t);
    }, null);
  }
  evWriting(ctx) {
    const R = this.cfg.rules, out = [], W = this.wf;
    if (!W || (!R.heavyWriting.on && !R.writersCovering.on)) return out;
    const minC = Math.min(R.heavyWriting.on ? R.heavyWriting.minContracts : Infinity, R.writersCovering.on ? R.writersCovering.minContracts : Infinity);
    const D = safe(() => W.detections(ctx.t, { minContracts: minC }), null);
    if (!D) { this._in('writingFlow', false, { error: W.stats.lastError || 'detections threw' }); return out; }
    this._in('writingFlow', true, { symbols: W.symbols().length, detections: D.detections.length, config: D.config.source, skips: D.skips });
    for (const x of D.detections) {
      const r = x.row, k = x.candle, heavy = x.kind === 'heavy';
      const rule = heavy ? 'heavyWriting' : 'writersCovering';
      if (!R[rule].on || Math.abs(r.dOIc) < R[rule].minContracts) continue;
      const side = r.type === 'CE' ? 'CALL' : 'PUT';
      const id = `wf-${ctx.day}-${x.sym}-${r.type}-${r.strike}-${r.cls}-${k.t}`;
      W.recordAlert({ id, at: ctx.t, sym: x.sym, rule, cls: r.cls, strike: r.strike, type: r.type, strength: r.strength, spot: x.spot });
      const ms = W.measuredOf(r.cls);
      const sc = ms.measured ? `measured: ${ms.hitPct}% of ${ms.n} read right at 60 min` : `unmeasured (n=${ms.n} of 30)`;
      const title = heavy ? `Heavy ${side} writing at ${r.strike} — strength ${r.strength}/10${ms.measured ? '' : ' [unmeasured]'}`
        : `${side} writers covering near spot ${r.strike} — strength ${r.strength}/10${ms.measured ? '' : ' [unmeasured]'}`;
      const sgn = (v) => (v > 0 ? '+' : '') + v;
      out.push({ rule, subject: CN.nameOf({ underlying: x.sym, optionType: r.type, strike: r.strike, expiry: x.expiry || r.expiry }), tag: x.src, level: r.strength, rank: r.strength, price: x.spot, title,
        onceKey: `wf|${id}`, chart: writingFlow.chartUrl(x.sym, x.tf, k.t),
        fields: { score: `${r.strength}/10`, side: 'n/a (descriptive)',
          extra2: [`OI ${writingFlow.fmtC(r.dOIc)} contracts (${sgn(r.dOIpct)}%)`, `Premium ${r.dPpct === null ? '—' : sgn(r.dPpct) + '%'}`, `${x.tf}-min candle ${k.hmOpen}–${k.hmClose}`, `Spot ${x.spot} (${r.distPct}% to strike)`, ...(heavy ? [] : [`${x.distAtr} ATR from spot (ATR ${x.atr})`])],
          extra3: [`Scorecard ${sc}`, `DESCRIPTIVE — ${writingFlow.LABEL}; OI build-up rules measured no edge (doc 204, 207)`],
          writing: { id, cls: r.cls, strike: r.strike, type: r.type, strength: r.strength, dOIc: r.dOIc, dOIpct: r.dOIpct, dPpct: r.dPpct, tf: x.tf, candle: k.t, measured: ms.measured, n: ms.n } },
        gu: heavy
          ? `${x.sym} ${r.strike} ${r.type}: ${side} OI ${writingFlow.fmtC(r.dOIc)} કોન્ટ્રેક્ટ વધ્યું અને પ્રીમિયમ ${r.dPpct < 0 ? 'ઘટ્યું' : 'સ્થિર રહ્યું'} — ${side} લખનારા (writing) હોવાનો અંદાજ, તાકાત ${r.strength}/10. આ OI + પ્રીમિયમ પરથી અંદાજ છે, આગાહી નથી — OI નિયમોમાં edge માપાયો નથી.`
          : `${x.sym} ${r.strike} ${r.type}: ભાવની નજીક ${side} લખનારા પોઝિશન બંધ કરે છે (OI ${writingFlow.fmtC(r.dOIc)}, પ્રીમિયમ +${r.dPpct}%) — તાકાત ${r.strength}/10. અંદાજ છે, માપેલી સંભાવના નથી.` });
    }
    return out;
  }

  /* 8 — ATM IV spike (index) */
  evIvSpike(ctx) {
    const R = this.cfg.rules.ivSpike, out = [];
    for (const [inst, h] of Object.entries(this.hist.chain)) {
      if (!h.length) continue; const now = h[h.length - 1], then = this._then(h, now.at, R.lookbackMin);
      if (!then || !isNum(now.atmIv) || !isNum(then.atmIv)) continue;
      const d = now.atmIv - then.atmIv; if (d < R.points) continue;
      out.push({ rule: 'ivSpike', title: 'IV spike', subject: inst, tag: 'INDEX', rank: d, chart: chartLink({ sym: inst, tf: 5, at: ctx.t }),
        fields: { iv: `ATM ${then.atmIv.toFixed(1)} → ${now.atmIv.toFixed(1)} (+${d.toFixed(1)} pts in ${R.lookbackMin} min)` },
        gu: `${inst}: ATM IV ${R.lookbackMin} મિનિટમાં ${d.toFixed(1)} પોઇન્ટ વધી — ઓપ્શન મોંઘા થયા.` });
    }
    return out;
  }

  /* 9 — strike volume burst */
  evVolBurst(ctx, C) {
    const R = this.cfg.rules.volBurst, out = [];
    /* the 5-min bar that has just closed: [E-5, E) in minutes from 09:15 */
    const E = Math.floor((ctx.m - OPEN) / 5) * 5; if (E < 10 || ctx.m - OPEN - E > 1 || this.hist.volBar === E) return out;
    this.hist.volBar = E;            // one evaluation per closed bar
    const cumAt = (arr, from, to) => { for (let i = Math.min(to, NMIN - 1); i >= from && i >= 0; i--) if (!Number.isNaN(arr[i])) return arr[i]; return null; };
    const bars = (arr) => {          // newest first: volume of each 5-min bar from a cumulative-volume minute array
      const out2 = [];
      for (let e = E; e - 10 >= 0 && out2.length < R.bars + 1; e -= 5) { const a = cumAt(arr, e - 5, e - 1), b = cumAt(arr, e - 10, e - 6); if (a === null || b === null) { out2.push(null); continue; } out2.push(Math.max(0, a - b)); }
      return out2;
    };
    const judge = (c, cur, avg) => {
      const floor = isNum(c.lot) && c.lot > 0 ? R.minVolumeLots * c.lot : Infinity;
      if (!(avg > 0) || !(cur >= floor) || cur <= R.mult * avg) return;
      if (isNum(c.lot) && avg < R.minAvgLots * c.lot) return;      // 3x of almost nothing is a first trade, not a burst
      out.push({ rule: 'volBurst', title: 'Volume burst', contract: { sym: c.sym, type: c.type, strike: c.strike, expiry: c.expiry }, price: c.ltp, rank: cur / avg, chart: this._chartFor(c, dayStart(ctx.day) + (OPEN + E - 5) * 60e3, 5),
        fields: { premium: c.ltp, side: c.type === 'CE' ? 'CALL' : 'PUT', extra2: [`5-min volume ${Math.round(cur)} = ${(cur / avg).toFixed(1)}× its ${R.bars}-bar average`] },
        gu: `આ સ્ટ્રાઇકમાં 5-મિનિટ વોલ્યુમ છેલ્લા ${R.bars} બારની સરેરાશ કરતાં ${(cur / avg).toFixed(1)} ગણું.` });
    };
    const run = (c, arr) => {
      const b = bars(arr); if (b.length < R.bars + 1 || b[0] === null) return;
      const prev = b.slice(1).filter((x) => x !== null); if (prev.length < R.bars) return;
      judge(c, b[0], prev.reduce((x, y) => x + y, 0) / prev.length);
    };
    for (const c of C) if (c.src === 'STOCK' && c.series) run(c, c.series.v);
    /* index: the chain's cumulative volume per poll, laid onto the minute grid */
    for (const [inst, h] of Object.entries(this.hist.chain)) {
      if (!h.length) continue;
      for (const c of C.filter((x) => x.src === 'INDEX' && x.sym === inst)) {
        const k = `${c.type}|${c.strike}`, arr = new Float64Array(NMIN).fill(NaN);
        for (const x of h) { const l = x.legs[k]; const i = minIST(x.at) - OPEN; if (l && isNum(l.vol) && i >= 0 && i < NMIN) arr[i] = l.vol; }
        run(c, arr);
      }
    }
    return out;
  }

  /* 10 — OI wall shift (index) */
  evWallShift(ctx) {
    const R = this.cfg.rules.oiWallShift, out = [];
    let reg = null; try { reg = require('./instrument-registry'); } catch (e) { warnOnce('instrument-registry (wall shift)', e); }
    for (const [inst, h] of Object.entries(this.hist.chain)) {
      if (h.length < 3) continue; const now = h[h.length - 1], prev = h[h.length - 2], then = this._then(h, now.at, R.lookbackMin); if (!then) continue;
      const step = (reg && safe(() => reg.step(inst), null)) || 50;
      for (const side of ['ceWall', 'peWall']) {
        const a = now[side], b = then[side], p = prev[side]; if (!a || !b || !p || a.strike !== p.strike) continue;
        const n = Math.round((a.strike - b.strike) / step); if (Math.abs(n) < R.minStrikes) continue;
        const S = side === 'ceWall' ? 'CE' : 'PE';
        out.push({ rule: 'oiWallShift', title: `${S} OI wall shifted`, subject: `${inst} ${S} wall`, tag: 'INDEX', rank: Math.abs(n), onceKey: `wallshift|${inst}|${S}|${b.strike}->${a.strike}|${ctx.day}`,
          chart: chartLink({ sym: inst, tf: 5, at: ctx.t }), fields: { oiWall: `${S} ${b.strike} → ${a.strike} (${n > 0 ? '+' : ''}${n} strikes)` },
          gu: `${inst}: ${S} OI દીવાલ ${b.strike} થી ${a.strike} ખસી (${n > 0 ? 'ઉપર' : 'નીચે'}).` });
      }
    }
    return out;
  }

  /* 11 — squeeze breakout (index 5m) */
  evSqueeze(ctx) {
    const R = this.cfg.rules.squeezeBreakout, out = [];
    for (const [inst, j] of Object.entries((ctx.candles && ctx.candles.tf5) || {})) {
      if (!j || !Array.isArray(j.candles)) continue;
      /* T156 (2026-10-13): a chart bar is FINAL only when the candles were fetched ≥ 90 s after its close (5 of 14
         live alerts used a bar fetched 20–50 s after it), and the deciding bar must be today's (10-12 09:15 fired on
         10-09's 15:25 bar). final:true = official history (the backtest), final at the close. */
      const grace = j.final === true ? 0 : SQUEEZE_FINAL_GRACE_MS;
      const asOf = j.final !== true && isNum(j.fetchedAt) ? Math.min(j.fetchedAt, ctx.t) : ctx.t;
      const closed = j.candles.filter((b) => b[0] + 5 * 60e3 + grace <= asOf);
      if (closed.length < R.bbLen + R.history / 4) continue;
      if (ymd(closed[closed.length - 1][0]) !== (ctx.day || ymd(ctx.t))) continue;
      const cl = closed.map((b) => b[4]);
      const bb = (end) => { const w = cl.slice(end - R.bbLen + 1, end + 1); if (w.length < R.bbLen) return null; const m = w.reduce((a, b) => a + b, 0) / w.length; const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / w.length); return { m, up: m + R.bbStd * sd, lo: m - R.bbStd * sd, w: m > 0 ? (2 * R.bbStd * sd) / m : null }; };
      const last = cl.length - 1, prevI = last - 1;
      const widths = []; for (let i = Math.max(R.bbLen - 1, prevI - R.history + 1); i <= prevI; i++) { const b = bb(i); if (b && isNum(b.w)) widths.push(b.w); }
      const pb = bb(prevI), lb = bb(last); if (!pb || !lb || widths.length < 20) continue;
      const rank = widths.filter((w) => w <= pb.w).length / widths.length * 100;
      if (rank > R.pctile) continue;
      const dir = cl[last] > lb.up ? 'UP' : cl[last] < lb.lo ? 'DOWN' : null; if (!dir) continue;
      const barT = closed[last][0];
      if (this.hist.squeezeBar[inst] === barT) continue; this.hist.squeezeBar[inst] = barT;
      out.push({ rule: 'squeezeBreakout', title: `Squeeze breakout ${dir}`, subject: inst, tag: 'INDEX', rank: 100 - rank, onceKey: `squeeze|${inst}|${barT}`, chart: chartLink({ sym: inst, tf: 5, at: barT }),
        fields: { side: dir === 'UP' ? 'CALL' : 'PUT', extra2: [`BB width in the lowest ${rank.toFixed(0)}% of ${widths.length} bars`, `5m close ${cl[last]} ${dir === 'UP' ? '>' : '<'} band ${(dir === 'UP' ? lb.up : lb.lo).toFixed(1)}`], extra3: ['A rule, not a backtest'] },
        gu: `${inst}: Bollinger બેન્ડ સાંકડો હતો (નીચલા ${rank.toFixed(0)}%) અને 5-મિનિટ ભાવ બેન્ડ તોડીને ${dir === 'UP' ? 'ઉપર' : 'નીચે'} બંધ થયો. નિયમ છે, બેકટેસ્ટ નથી.` });
    }
    return out;
  }

  /* 13–16 — open paper positions */
  evPositions(ctx, C) {
    const R = this.cfg.rules, out = [];
    const pos = ctx.positions && Array.isArray(ctx.positions.positions) ? ctx.positions.positions : [];
    const price = new Map(C.map((c) => [`${c.sym}|${c.type}|${c.strike}`, c]));
    for (const p of pos) {
      for (const leg of p.legs || []) {
        const type = leg.type || (/CE/.test(leg.side || '') ? 'CE' : /PE/.test(leg.side || '') ? 'PE' : null);
        const strike = Number(leg.strike); const entry = Number(leg.px ?? p.entryPx);
        if (!type || !isNum(strike) || !(entry > 0)) continue;
        const live = price.get(`${p.inst}|${type}|${strike}`);
        const ltp = isNum(Number(leg.ltp)) && leg.ltp !== null ? Number(leg.ltp) : live ? live.ltp : null;
        if (!(ltp > 0)) continue;
        const short = /SELL/i.test(leg.side || '') || /SHORT/i.test(p.structure || '');
        const pnl = (short ? (entry - ltp) : (ltp - entry)) / entry * 100;
        const contract = { sym: p.inst, type, strike, expiry: live ? live.expiry : null };
        const subj = `${p.engine}|${p.inst}|${type}|${strike}|${p.entryAt || ''}`;
        const chart = chartLink({ sym: p.inst, type, strike, expiry: contract.expiry, tf: 5, at: ctx.t });
        const base = { contract, price: ltp, chart, fields: { premium: ltp, side: short ? 'SHORT (paper)' : 'LONG (paper)', extra2: [`Entry ${px(entry)}`, `P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%`, `Engine ${p.engine}`] } };
        if (R.posPremium.on) {
          if (pnl <= R.posPremium.slPct) out.push({ ...base, rule: 'posPremium', level: 3, title: `SL ${R.posPremium.slPct}% hit`, onceKey: `possl|${subj}`, gu: `સ્ટોપ લોસ ${R.posPremium.slPct}% લાગ્યો (${pnl.toFixed(1)}%) — બહાર નીકળો.` });
          else if (pnl >= R.posPremium.targetPct) out.push({ ...base, rule: 'posPremium', level: 2, title: `Target +${R.posPremium.targetPct}%`, onceKey: `postg|${subj}`, gu: `ટાર્ગેટ +${R.posPremium.targetPct}% પહોંચ્યો (${pnl.toFixed(1)}%).` });
          else if (pnl >= R.posPremium.bookPct) out.push({ ...base, rule: 'posPremium', level: 1, title: `+${R.posPremium.bookPct}% — book 50%`, onceKey: `posbk|${subj}`, gu: `પ્રીમિયમ +${pnl.toFixed(1)}% — અડધું (50%) બુક કરો.` });
        }
        /* 14 trail exit on 5-min bars of the leg's premium */
        if (R.trailExit.on && live && live.series) {
          const bars = barsFromMinutes(live.series.p, 5, ctx.m);
          if (bars.length >= R.trailExit.ema + 1) {
            const cl = bars.map((b) => b.c), e = emaSeries(cl, R.trailExit.ema), n = bars.length - 1;
            const st = supertrend(bars, R.trailExit.stLen, R.trailExit.stMult);
            const against = short ? 1 : -1;      // a long leg exits when premium turns down
            const emaX = against < 0 ? (cl[n - 1] >= e[n - 1] && cl[n] < e[n]) : (cl[n - 1] <= e[n - 1] && cl[n] > e[n]);
            const stX = st && st[n] !== null && st[n - 1] !== null && st[n] !== st[n - 1] && st[n] === against;
            if (emaX || stX) out.push({ ...base, rule: 'trailExit', title: emaX ? '5-min close crossed EMA21' : 'Supertrend flipped', onceKey: `trail|${subj}|${bars[n].t}`,
              chart: chartLink({ sym: p.inst, type, strike, expiry: contract.expiry, tf: 5, at: dayStart(ctx.day) + bars[n].t * 60e3 }),
              gu: `5-મિનિટ બંધ ભાવ ${emaX ? 'EMA21 ને પાર ગયો' : 'પર Supertrend પલટાયો'} — ટ્રેલ એક્ઝિટ.` });
          }
        }
        /* 15 IV crush (index legs) */
        if (R.ivCrush.on && live && isNum(live.iv)) {
          const k = subj; const mx = Math.max(this.hist.ivLeg.get(k) || -Infinity, live.iv); this.hist.ivLeg.set(k, mx);
          if (mx - live.iv >= R.ivCrush.points) out.push({ ...base, rule: 'ivCrush', title: 'IV crush', onceKey: `ivcrush|${subj}`, fields: { ...base.fields, iv: `${mx.toFixed(1)} → ${live.iv.toFixed(1)}` },
            gu: `ખુલ્લી પોઝિશનમાં IV ${(mx - live.iv).toFixed(1)} પોઇન્ટ ઘટી — પ્રીમિયમ દબાશે.` });
        }
      }
    }
    /* 16 — 15:00 / 15:15 */
    if (R.eodReminder.on && pos.length) {
      const toM = (s) => { const [h, mm] = s.split(':').map(Number); return h * 60 + mm; };
      if (ctx.m >= toM(R.eodReminder.squareOffAt)) out.push({ rule: 'eodReminder', level: 2, title: `${R.eodReminder.squareOffAt} square-off`, subject: `${pos.length} open paper position(s)`, onceKey: `eod-sq|${ctx.day}`, gu: `${R.eodReminder.squareOffAt} — હવે બધી ${pos.length} પોઝિશન બંધ કરો.` });
      else if (ctx.m >= toM(R.eodReminder.reminderAt)) out.push({ rule: 'eodReminder', level: 1, title: `${R.eodReminder.reminderAt} reminder`, subject: `${pos.length} open paper position(s)`, onceKey: `eod-rem|${ctx.day}`, gu: `${R.eodReminder.reminderAt} — ખુલ્લી પોઝિશન ${pos.length}. ${R.eodReminder.squareOffAt} સુધીમાં બંધ કરો.` });
    }
    return out;
  }

  /* 17 — daily loss limit / consecutive losses */
  evDayStop(ctx) {
    const R = this.cfg.rules.dayStop, out = [], tr = ctx.trades || [];
    if (!tr.length) return out;
    const sum = tr.reduce((a, b) => a + b.pnl, 0);
    if (sum <= -R.dailyLossRs) out.push({ rule: 'dayStop', title: 'Daily loss limit hit — stop for the day', subject: `paper P&L ${inr(sum)}`, onceKey: `daystop-loss|${ctx.day}`, fields: { extra2: [`${tr.length} closed paper trades today`, `limit ${inr(-R.dailyLossRs)}`] }, gu: `આજનું નુકસાન ${inr(sum)} — મર્યાદા ${inr(R.dailyLossRs)} પાર. આજે ટ્રેડિંગ બંધ.` });
    const lastN = tr.slice(-R.consecutiveLosses);
    if (lastN.length === R.consecutiveLosses && lastN.every((x) => x.pnl < 0)) out.push({ rule: 'dayStop', title: `${R.consecutiveLosses} consecutive losses — stop for the day`, subject: lastN.map((x) => `${x.inst || ''} ${inr(x.pnl)}`).join(', '), onceKey: `daystop-cons|${ctx.day}`, gu: `સતત ${R.consecutiveLosses} નુકસાન — આજે ટ્રેડિંગ બંધ.` });
    return out;
  }

  /* ── T72: the three §8 types without a rule. Point-in-time: only 5-min bars CLOSED by ctx.t, only chain polls
     taken at or before ctx.t — anything later in the inputs (a forming bar, a future poll) is never read. ── */
  /** closed 5-min bars (oldest first) of an index from the /api/chart/candles answer, as of t */
  _closed5(inst, ctx) {
    const j = ctx.candles && ctx.candles.tf5 && ctx.candles.tf5[inst];
    if (!j || !Array.isArray(j.candles)) return [];
    return j.candles.filter((b) => Array.isArray(b) && isNum(b[0]) && b[0] + 5 * 60e3 <= ctx.t && b[2] > 0 && b[3] > 0 && b[4] > 0)
      .map((b) => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4] })).sort((a, b) => a.t - b.t);
  }
  /** the last chain poll of inst taken at or before time `upto` (never after ctx.t) */
  _pollAt(inst, upto, ctx) {
    const h = this.hist.chain[inst] || []; let best = null;
    for (const x of h) if (x.at <= upto && x.at <= ctx.t && (!best || x.at > best.at)) best = x;
    return best;
  }

  /* 38 (§8 #6) — squeeze reversal at an OI wall (index) */
  evSqueezeReversal(ctx) {
    const R = this.cfg.rules.squeezeReversal, out = [];
    this.hist.sqRevBar = this.hist.sqRevBar || {};
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
      const closed = this._closed5(inst, ctx);
      const today = closed.filter((b) => ymd(b.t) === ctx.day);
      if (today.length < 3) continue;
      const c = today[today.length - 1], e = today[today.length - 2], before = today.slice(0, -2);
      if (this.hist.sqRevBar[inst] === c.t) continue;              // one decision per closed bar
      const a = atr(closed.slice(-60), 14); if (!isNum(a)) continue;
      const eEnd = e.t + 5 * 60e3, cEnd = c.t + 5 * 60e3;
      const atE = this._pollAt(inst, eEnd, ctx), then = this._pollAt(inst, eEnd - R.lookbackMin * 60e3 + 30e3, ctx), atC = this._pollAt(inst, Math.max(cEnd, ctx.t), ctx);
      if (!atE || !then || !atC || then === atE) continue;            // not enough chain history for this bar: decide on the next one
      this.hist.sqRevBar[inst] = c.t;
      for (const type of ['TOP', 'BOTTOM']) {
        const top = type === 'TOP', S = top ? 'CE' : 'PE';
        const ext = top ? e.h : e.l;
        const extreme = top ? before.every((b) => e.h >= b.h) && c.h <= e.h : before.every((b) => e.l <= b.l) && c.l >= e.l;
        const confirmed = top ? c.c < e.l : c.c > e.h;
        if (!extreme || !confirmed) continue;
        const w = top ? atE.ceWall : atE.peWall; if (!w) continue;
        const dist = Math.abs(ext - w.strike); if (dist > R.atrMult * a) continue;
        const o0 = then.legs[`${S}|${w.strike}`] && then.legs[`${S}|${w.strike}`].oi, o1 = atE.legs[`${S}|${w.strike}`] && atE.legs[`${S}|${w.strike}`].oi;
        if (!isNum(o0) || !(o0 > 0) || !isNum(o1)) continue;
        const dropPct = (o0 - o1) / o0 * 100; if (dropPct < R.unwindPct) continue;
        const wNow = top ? atC.ceWall : atC.peWall; if (!wNow || wNow.strike !== w.strike) continue;   // the wall broke / moved: not a reversal at it
        const side = top ? 'PUT' : 'CALL';
        out.push({ rule: 'squeezeReversal', title: `Squeeze reversal ${type} at the ${w.strike} ${S} wall → ${side}`, subject: `${inst} ${w.strike} ${S} wall`, tag: 'INDEX', level: 1, rank: dropPct,
          price: atC.spot, onceKey: `sqrev|${inst}|${type}|${c.t}`, chart: chartLink({ sym: inst, tf: 5, at: e.t }),
          fields: { side, oiWall: `${w.strike} ${S} OI −${dropPct.toFixed(1)}% in ${R.lookbackMin} min into the ${top ? 'high' : 'low'}, wall still at ${w.strike}`,
            extra2: [`5m ${hmOf(e.t)} ${top ? 'high' : 'low'} ${r2(ext)} is ${dist.toFixed(0)} pts from the wall (ATR ${a.toFixed(0)})`, `5m ${hmOf(c.t)} close ${r2(c.c)} ${top ? '<' : '>'} ${r2(top ? e.l : e.h)} (reversal confirmed on a closed bar)`],
            extra3: ['A rule, not a backtest — unmeasured until n ≥ 30'],
            reversal: { type, inst, wall: w.strike, wallType: S, dropPct: r2(dropPct), extremeBar: e.t, confirmBar: c.t, atr: r2(a) } },
          gu: `${inst}: ભાવ ${w.strike} ${S} OI દીવાલ સુધી ગયો, દીવાલનું OI ${dropPct.toFixed(1)}% ઘટ્યું (squeeze), પણ દીવાલ ટકી અને 5-મિનિટ બંધ ભાવ પાછો ${top ? 'નીચે' : 'ઉપર'} આવ્યો — ${side} બાજુનો reversal. નિયમ છે, માપેલી સંભાવના નથી.` });
      }
    }
    return out;
  }

  /** the reversal-engine scan of each index on its closed 5-min bars, once per new closed bar (cached) */
  _revRows(ctx) {
    const REV = this.deps.reversalEngine !== undefined ? this.deps.reversalEngine : safe(() => require('./reversal-engine.js'), null);
    if (!REV) { this._in('reversalScan', false, { error: 'reversal-engine.js not loadable' }); return { ok: false, rows: {}, REV: null }; }
    const C = REV.conf(), esc = REV.escConf();
    const bars = (inst) => this._closed5(inst, ctx).map((b) => ({ ...b, v: null }));      // index: no volume → null, never 0
    const nifty = bars('NIFTY');
    const market = nifty.length ? safe(() => REV.prepareMarket(nifty, C, esc, 'NIFTY'), null) : null;
    this._revCache = this._revCache || {};
    const rows = {};
    for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
      const b = bars(inst); if (b.length < 3) continue;
      const lastT = b[b.length - 1].t, k = this._revCache[inst];
      if (k && k.day === ctx.day && k.lastT === lastT) { rows[inst] = k.rows; continue; }
      const wall = safe(() => REV.writingWallProvider(ctx.day, { writingFlow: this.wf }), null);
      const mm = safe(() => REV.mismatchLogProvider(ctx.day, this.dir), null);
      const r = safe(() => REV.scanSymbol({ sym: inst, kind: 'INDEX', bars1m: b, tf: C.candles.main_tf, market, events: null, wall, mismatch: mm, days: new Set([ctx.day]), nowMs: ctx.t }, C, esc), null);
      if (!r) { this._in('reversalScan', false, { error: `scan of ${inst} threw` }); continue; }
      /* no look-ahead: a row is kept only when its decision time is not after the evaluation time */
      rows[inst] = r.filter((x) => isNum(x.decisionMs) && x.decisionMs <= ctx.t);
      this._revCache[inst] = { day: ctx.day, lastT, rows: rows[inst] };
    }
    this._in('reversalScan', true, { insts: Object.keys(rows), rows: Object.values(rows).reduce((s, x) => s + x.length, 0) });
    return { ok: true, rows, REV };
  }
  /** the reversal-engine success lines (backtest OOS lookup + rolling paper), cached 30 min */
  _revStats(REV) {
    const t = this.now();
    if (this._revSt && t - this._revSt.at < 30 * 60e3) return this._revSt.v;
    const v = safe(() => REV.getReversalStats(), null);
    this._revSt = { at: t, v };
    return v;
  }

  /* 39 (§8 #8) — reversal TOP / BOTTOM with stock + option success % and n (index) */
  evReversalTopBottom(ctx, rv) {
    const R = this.cfg.rules.reversalTopBottom, out = [];
    if (!rv || !rv.ok) return out;
    const st = this._revStats(rv.REV);
    const verdict = st && st.backtest && st.backtest.verdict;
    for (const [inst, rows] of Object.entries(rv.rows)) {
      for (const r of rows) {
        if (!r.signals || !r.signals.confirmation || r.signals.confirmation.v !== true) continue;
        if (r.side !== 'PUT' && r.side !== 'CALL') continue;
        if (ctx.t - r.decisionMs > R.maxAgeMin * 60e3) continue;
        const line = st && typeof st.lineFor === 'function' ? st.lineFor(r) : { text: 'Not enough data (n=0)', src: 'no backtest' };
        const paper = st && st.paper ? st.paper.line : 'Stock Not enough data (n=0) | Option Not enough data (n=0)';
        out.push({ rule: 'reversalTopBottom', title: `Reversal ${r.type} → ${r.side} (score ${r.shown}/10)`, subject: `${inst} reversal ${r.type}`, tag: 'INDEX', level: r.shown, rank: r.shown,
          price: r.price, onceKey: `revtb|${r.id}`, chart: chartLink({ sym: inst, tf: r.tf, at: r.eT }),
          fields: { side: r.side, score: `${r.shown}/10 ${r.sign}`,
            extra2: [`${r.type} extreme ${r2(r.extreme)} on the ${hmOf(r.eT)} ${r.tf}-min bar, decided ${r.time}`, `Signals ${r.combo}`],
            extra3: [`Success (same combination, ${line.src}): ${line.text}`, `Paper (rolling): ${paper}`, `Family walk-forward: ${verdict ? verdict.text : 'no result yet'}`],
            success: { text: line.text, src: line.src, n: isNum(line.n) ? line.n : 0, avgR: isNum(line.avgR) ? line.avgR : null, paper },
            reversal: { id: r.id, inst, type: r.type, shown: r.shown, combo: r.combo, decisionMs: r.decisionMs, eT: r.eT, verdictPass: verdict ? verdict.pass === true : null } },
          gu: `${inst}: ${r.type === 'TOP' ? 'ટોચ' : 'તળિયું'} reversal (${r.side}), સ્કોર ${r.shown}/10. આવા જ સંયોજનનો ઇતિહાસ: ${line.text}. આ પરિવાર walk-forward ટેસ્ટમાં નિષ્ફળ — માત્ર માહિતી.` });
      }
    }
    return out;
  }

  /* 40 (§8 #19) — reversal against an open paper trade → exit warning (P3; index positions) */
  evRevAgainstOpen(ctx, rv) {
    const R = this.cfg.rules.revAgainstOpen, out = [];
    if (!rv || !rv.ok) return out;
    const pos = ctx.positions && Array.isArray(ctx.positions.positions) ? ctx.positions.positions : [];
    for (const p of pos) {
      const rows = rv.rows[p.inst]; if (!rows || !rows.length) continue;
      let dir = 0; const legs = [];
      for (const leg of p.legs || []) {
        const type = leg.type || (/CE/.test(leg.side || '') ? 'CE' : /PE/.test(leg.side || '') ? 'PE' : null);
        if (!type) continue;
        const short = /SELL/i.test(leg.side || '') || /SHORT/i.test(p.structure || '');
        dir += (type === 'CE' ? 1 : -1) * (short ? -1 : 1);
        legs.push({ type, strike: Number(leg.strike), short });
      }
      if (!dir || !legs.length) continue;                              // neutral or unreadable: no direction to be against
      const entryMs = isNum(p.entryAt) ? p.entryAt : p.entryAt ? Date.parse(p.entryAt) : NaN;
      const against = rows.filter((r) => r.signals && r.signals.confirmation && r.signals.confirmation.v === true && r.shown >= R.minScore
        && (dir > 0 ? r.type === 'TOP' : r.type === 'BOTTOM') && ctx.t - r.decisionMs <= R.maxAgeMin * 60e3 && (!isNum(entryMs) || r.decisionMs > entryMs));
      if (!against.length) continue;
      const r = against[against.length - 1], L = legs[0];
      const subj = `${p.engine}|${p.inst}|${L.type}|${L.strike}|${p.entryAt || ''}`;
      out.push({ rule: 'revAgainstOpen', title: `Exit warning: ${r.type} reversal against the open ${dir > 0 ? 'bullish' : 'bearish'} paper position`, contract: { sym: p.inst, type: L.type, strike: L.strike, expiry: null },
        level: 1, rank: r.shown, price: null, onceKey: `revexit|${subj}|${r.id}`, chart: chartLink({ sym: p.inst, tf: r.tf, at: r.eT }),
        fields: { side: L.short ? 'SHORT (paper)' : 'LONG (paper)', posDir: dir > 0 ? 'UP' : 'DOWN', score: `${r.shown}/10 ${r.sign}`,
          extra2: [`Engine ${p.engine}`, `Reversal ${r.type} decided ${r.time} (signals ${r.combo})`, isNum(entryMs) ? `Entry ${hmOf(entryMs)}` : 'Entry time unknown — only a fresh reversal is used'],
          extra3: ['A WARNING for a paper position — no order is placed'],
          reversal: { id: r.id, type: r.type, shown: r.shown, decisionMs: r.decisionMs, eT: r.eT }, legs },
        gu: `ખુલ્લી paper પોઝિશન (${p.inst}) ની સામે ${r.type === 'TOP' ? 'ટોચ' : 'તળિયા'} નો reversal (સ્કોર ${r.shown}/10) — બહાર નીકળવાની ચેતવણી. કોઈ ઓર્ડર નથી.` });
    }
    return out;
  }

  /* 21 — 15-min EMA 9/21 trend change */
  evIndexTrend(ctx) {
    const out = [];
    for (const [inst, j] of Object.entries((ctx.candles && ctx.candles.tf15) || {})) {
      if (!j || !Array.isArray(j.ema9) || !Array.isArray(j.ema21)) continue;
      const idx = []; for (let i = 0; i < j.ema9.length; i++) if (j.ema9[i][0] + 15 * 60e3 <= ctx.t && isNum(j.ema9[i][1]) && j.ema21[i] && isNum(j.ema21[i][1])) idx.push(i);
      if (idx.length < 2) continue;
      const a = idx[idx.length - 2], b = idx[idx.length - 1];
      const sa = Math.sign(j.ema9[a][1] - j.ema21[a][1]), sb = Math.sign(j.ema9[b][1] - j.ema21[b][1]);
      if (!sa || !sb || sa === sb) continue;
      const dir = sb > 0 ? 'UP' : 'DOWN', barT = j.ema9[b][0];
      out.push({ rule: 'indexTrend', title: `15-min EMA 9/21 trend ${dir}`, subject: inst, tag: 'INDEX', onceKey: `trend|${inst}|${barT}`, chart: chartLink({ sym: inst, tf: 15, at: barT }),
        fields: { extra2: [`EMA9 ${j.ema9[b][1].toFixed(1)} vs EMA21 ${j.ema21[b][1].toFixed(1)} at ${hmOf(barT)}`] },
        gu: `${inst} 15-મિનિટ EMA 9/21 વલણ ${dir === 'UP' ? 'ઉપર' : 'નીચે'} તરફ બદલાયું.` });
    }
    return out;
  }

  /* 18 — news */
  evNews(ctx) {
    const R = this.cfg.rules.news, out = [];
    for (const x of ctx.news || []) {
      if (!x || !isNum(Number(x.score)) || Number(x.score) < R.minScore) continue;
      const sym = Array.isArray(x.symbols) && x.symbols.length ? String(x.symbols[0]).toUpperCase() : null;
      out.push({ rule: 'news', title: `News ${x.score}/10 ${x.sign || ''} ${x.side || ''}`.trim(), subject: (sym ? sym + ': ' : '') + String(x.title || '').slice(0, 140), tag: sym && !INDICES.has(sym) ? 'STOCK' : 'INDEX',
        onceKey: `news|${x.id || x.link || x.title}`, chart: sym ? chartLink({ sym, tf: 5, at: Number(x.at) || ctx.t }) : null,
        fields: { score: `${x.score}/10 ${x.sign || ''}`, side: x.side || 'WAIT', extra3: [x.srcName || x.src || '', 'news does not predict the move (measured 3 of 187)'] },
        gu: `ન્યૂઝ સ્કોર ${x.score}/10 (${x.side || 'WAIT'}). ન્યૂઝથી દિશા સાબિત નથી — માત્ર માહિતી.` });
    }
    return out;
  }

  /* 27, 28, 29 — the live news diagram's events (news-diagram.js). DESCRIPTIVE: context, not a signal. */
  evNewsDiagram(ctx) {
    const R = this.cfg.rules, out = [];
    const cool = this.hist.ndCool || (this.hist.ndCool = new Map());
    const cooled = (key, min) => { const p = cool.get(key); return p !== undefined && ctx.t - p < min * 60e3; };
    const DESC = 'DESCRIPTIVE — news does not predict the move (measured 3 of 187); context, not a signal';
    for (const e of ctx.newsDiagram || []) {
      if (!e || !e.type) continue;
      const sym = e.symbol ? String(e.symbol).toUpperCase() : null;
      if (e.type === 'score' && R.newsDiagramScore && R.newsDiagramScore.on && sym && isNum(Number(e.score)) && Number(e.score) >= R.newsDiagramScore.minScore) {
        if (cooled('s|' + sym, R.newsDiagramScore.cooldownMin)) continue;
        cool.set('s|' + sym, ctx.t);
        out.push({ rule: 'newsDiagramScore', priority: e.rawFiling ? 'P1' : 'P2', title: `News update ${e.prevScore != null && e.prevScore !== e.score ? `${e.prevScore}→` : ''}${e.score}/10 ${e.side || ''}${e.rawFiling ? ' · raw NSE filing, not yet in newspapers' : ''}`.trim(),
          subject: sym, tag: INDICES.has(sym) ? 'INDEX' : 'STOCK', onceKey: `nd|${e.itemId || e.link || e.title}`, chart: chartLink({ sym, tf: 5, at: Number(e.at) || ctx.t }),
          fields: { score: `${e.score}/10 ${e.sign || ''}`, side: e.side || 'WAIT', extra2: [String(e.title || '').slice(0, 160)], extra3: [e.source || '', e.link || '', DESC].filter(Boolean) },
          gu: `${sym}: નવા સમાચારથી સ્કોર ${e.score}/10 (${e.side || 'WAIT'}). ન્યૂઝ દિશા નથી બતાવતા (માપેલું 3/187) — માત્ર માહિતી.` });
      } else if (e.type === 'flip' && R.newsDiagramFlip && R.newsDiagramFlip.on && sym) {
        if (cooled('f|' + sym, R.newsDiagramFlip.cooldownMin)) continue;
        cool.set('f|' + sym, ctx.t);
        out.push({ rule: 'newsDiagramFlip', title: `News side ${e.from} → ${e.to}`, subject: sym, tag: INDICES.has(sym) ? 'INDEX' : 'STOCK', onceKey: `ndf|${sym}|${e.itemId || e.at}`, chart: chartLink({ sym, tf: 5, at: Number(e.at) || ctx.t }),
          fields: { score: `${e.prevScore ?? '—'}→${e.score}/10`, side: e.to, extra2: [String(e.reason || '').slice(0, 160)], extra3: [e.source || '', e.link || '', DESC].filter(Boolean) },
          gu: `${sym}: ન્યૂઝ બાજુ ${e.from} થી ${e.to} થઈ. માત્ર માહિતી, આગાહી નથી.` });
      } else if ((e.type === 'feed' || e.type === 'builder') && R.newsDiagramHealth && R.newsDiagramHealth.on) {
        const what = e.type === 'feed' ? `${e.name || e.source} BLOCKED ${e.runs} runs in a row` : 'news diagram builder error';
        out.push({ rule: 'newsDiagramHealth', title: what, subject: e.type === 'feed' ? `news feed ${e.source}` : 'news diagram builder', critical: true, onceKey: `ndh|${e.type}|${e.source || ''}|${e.at}`,
          fields: { extra2: [String(e.error || '').slice(0, 160), e.type === 'feed' ? `read every ${e.backoffMin} min until it recovers` : ''].filter(Boolean) },
          gu: e.type === 'feed' ? `ન્યૂઝ સ્ત્રોત ${e.name || e.source} સતત બ્લૉક છે — ${e.backoffMin} મિનિટે એક વાર વાંચીશું.` : 'ન્યૂઝ ડાયાગ્રામ બિલ્ડરમાં ભૂલ.' });
      }
    }
    return out;
  }

  /* 30-34 — the Early Buzz Lane's events (buzz-lane.js, docs/221). UNVERIFIED until CONFIRMED; never a side. */
  evBuzz(ctx) {
    const R = this.cfg.rules, out = [];
    const UNV = 'UNVERIFIED — public niche / social talk, not in any filing or tier-1 newspaper; no score, no side';
    for (const e of ctx.buzz || []) {
      if (!e || !e.type) continue;
      const sym = e.symbol ? String(e.symbol).toUpperCase() : null;
      const tag = sym && INDICES.has(sym) ? 'INDEX' : 'STOCK';
      if (e.type === 'corroborating' && R.buzzCorroborating && R.buzzCorroborating.on && sym && isNum(Number(e.strength)) && Number(e.strength) >= R.buzzCorroborating.minStrength) {
        out.push({ rule: 'buzzCorroborating', title: `[BUZZ][UNVERIFIED] ${sym} — ${e.eventType || 'OTHER'} — ${e.independent} sources in ${e.spanMin ?? '?'} min — CORROBORATING — not confirmed`, subject: sym, tag, onceKey: `bzc|${e.itemId}`,
          fields: { score: `strength ${e.strength}/10 (buzz)`, side: 'WAIT', extra2: [`tiers: ${(e.tiers || []).join(', ')}`, `expected ${e.expected || '±'} (direction only)`], extra3: [UNV] },
          gu: `${sym}: ચર્ચા (અપ્રમાણિત) — ${e.independent} સ્ત્રોત. ફાઇલિંગ કે મોટા અખબારમાં હજુ નથી — માત્ર માહિતી.` });
      } else if (e.type === 'confirmed' && R.buzzConfirmed && R.buzzConfirmed.on && sym) {
        const lead = isNum(Number(e.leadMin)) ? `first buzz ${e.leadMin} min earlier` : 'first buzz time unknown';
        out.push({ rule: 'buzzConfirmed', title: `News confirmed: ${e.eventType || ''} — ${lead}${e.early ? ' · raw NSE filing before newspapers' : ''}`.trim(), subject: sym, tag, onceKey: `bzk|${e.itemId}`, chart: chartLink({ sym, tf: 5, at: Number(e.at) || ctx.t }),
          fields: { side: 'WAIT', extra2: [String(e.title || '').slice(0, 160), `${e.kind || ''}${isNum(Number(e.pricePct)) ? ` · price ${e.pricePct}% since buzz` : ''}${isNum(Number(e.oiPct)) ? ` · OI ${e.oiPct}%` : ''}`], extra3: [e.source || '', e.link || '', 'DESCRIPTIVE — news does not predict the move (measured 3 of 187); the score stays the fixed news rule'].filter(Boolean) },
          gu: `${sym}: ચર્ચા હવે સાબિત (${e.kind || ''}) — પહેલી ચર્ચા ${isNum(Number(e.leadMin)) ? e.leadMin + ' મિનિટ' : '?'} પહેલાં. માત્ર માહિતી.` });
      } else if (e.type === 'denied' && R.buzzDenied && R.buzzDenied.on && sym) {
        out.push({ rule: 'buzzDenied', title: `Buzz DENIED: ${e.eventType || ''} — clarification filed`.trim(), subject: sym, tag, onceKey: `bzd|${e.itemId}`,
          fields: { extra2: [String(e.basis || '').slice(0, 160)], extra3: [e.source || '', e.link || ''].filter(Boolean) }, gu: `${sym}: ચર્ચાને કંપનીએ નકારી / સ્પષ્ટતા આપી.` });
      } else if (e.type === 'premove' && R.buzzPreMove && R.buzzPreMove.on && sym) {
        out.push({ rule: 'buzzPreMove', title: `Market moved before public news (price ${isNum(Number(e.pricePct)) ? e.pricePct + '%' : 'n/a'} · OI ${isNum(Number(e.oiPct)) ? e.oiPct + '%' : 'n/a'} since first buzz)`, subject: sym, tag, onceKey: `bzm|${e.itemId}`, chart: chartLink({ sym, tf: 5, at: Number(e.at) || ctx.t }),
          fields: { side: 'WAIT', extra2: [`${e.eventType || ''} buzz — ${e.state || ''}`], extra3: [UNV] }, gu: `${sym}: જાહેર સમાચાર પહેલાં ભાવ / OI હલ્યા — ચર્ચા હજુ અપ્રમાણિત.` });
      } else if (e.type === 'health' && R.buzzHealth && R.buzzHealth.on) {
        out.push({ rule: 'buzzHealth', title: `${e.name || e.source} BLOCKED ${e.runs} polls in a row — backed off`, subject: `buzz source ${e.source}`, onceKey: `bzh|${e.source}|${e.at}`,
          fields: { extra2: [String(e.error || '').slice(0, 160)] }, gu: `બઝ સ્ત્રોત ${e.source} બ્લૉક છે — થોડો સમય રોકાઈને ફરી વાંચીશું.` });
      }
    }
    return out;
  }

  /* 20 — ban list */
  evBan(ctx) {
    const b = ctx.ban; if (!b || !b.ok || (!(b.entered || []).length && !(b.exited || []).length)) return [];
    return [{ rule: 'banList', title: 'F&O ban list changed', subject: `ban ${b.tradeDate}`, tag: 'STOCK', onceKey: `ban|${b.tradeDate}`,
      fields: { extra2: [`Entered: ${(b.entered || []).join(', ') || '—'}`, `Exited: ${(b.exited || []).join(', ') || '—'}`, `In ban: ${(b.symbols || []).length}`] },
      gu: `F&O બૅન લિસ્ટ બદલાયું (${b.tradeDate}): ઉમેરાયા ${(b.entered || []).join(', ') || '—'}, નીકળ્યા ${(b.exited || []).join(', ') || '—'}.` }];
  }

  /* 19, 22 — the morning items */
  evMorning(ctx) {
    const out = [], R = this.cfg.rules;
    const cal = safe(() => require('./market-calendar'), null);
    if (R.events.on) {
      let fo = null; try { fo = new Set((this.deps.foSymbols || (() => require('./nse-sources').foSymbols()))()); } catch (e) { warnOnce('F&O symbol list', e); }
      const horizon = []; let d = ctx.day; for (let i = 0; i <= R.events.days; i++) { horizon.push(d); d = cal ? cal.nextTradingDay(d) : new Date(Date.parse(d) + 86400e3).toISOString().slice(0, 10); }
      const last = horizon[horizon.length - 1];
      let rows = []; try { rows = readJsonSync(this.dirs.boardMeetings); this._in('boardMeetings', true, { rows: rows.length }); } catch (e) { this._in('boardMeetings', false, { error: e.message }); }
      const seen = new Set();
      for (const r of rows) {
        if (!r || !r.sym || !r.meetingDate || r.meetingDate < ctx.day || r.meetingDate > last) continue;
        if (fo && fo.size && !fo.has(r.sym)) continue;
        const k = `${r.sym}|${r.meetingDate}`; if (seen.has(k)) continue; seen.add(k);
        out.push({ rule: 'events', title: `${r.isResults ? 'Results' : 'Board meeting'} ${dMon(r.meetingDate)}`, subject: r.sym, tag: 'STOCK', onceKey: `events|${k}`, chart: chartLink({ sym: r.sym, tf: 15, at: ctx.t }),
          fields: { extra2: [String(r.purpose || '').slice(0, 90)], extra3: ['says WHEN, not which way (catalyst-calendar: meeting-day big-move rate ×2.5, n=428)'] },
          gu: `${r.sym}: ${dMon(r.meetingDate)} ના રોજ ${r.isResults ? 'પરિણામ' : 'બોર્ડ મીટિંગ'}. મોટી ચાલની શક્યતા વધારે માપી છે — દિશા નહીં.` });
      }
    }
    if (R.expiryDay.on) {
      for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
        const e = safe(() => prob.indexExpiry(inst, ctx.day, cal), null);
        if (e === ctx.day) out.push({ rule: 'expiryDay', title: 'Expiry day', subject: inst, tag: 'INDEX', onceKey: `expiry|${inst}|${ctx.day}`, chart: chartLink({ sym: inst, tf: 5, at: ctx.t }), gu: `આજે ${inst} ની એક્સપાયરી છે — પ્રીમિયમ ઝડપથી ઘટે/વધે.` });
      }
      const S = this.mkt.stock; const exps = new Set();
      if (S) for (const k of S.keys) { const p = k.split('|'); if (p[3]) exps.add(p[3]); }
      try { const wl = readJsonSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), { fallback: null }); if (wl && wl.expiry) exps.add(wl.expiry); } catch (e) { warnOnce('ema-cross watchlist read', e); }
      if (exps.has(ctx.day)) out.push({ rule: 'expiryDay', title: 'Stock options expiry day', subject: 'F&O stocks', tag: 'STOCK', onceKey: `expiry|STOCK|${ctx.day}`, gu: 'આજે સ્ટોક ઓપ્શનની માસિક એક્સપાયરી છે.' });
    }
    return out;
  }

  /* 23, 24 — system */
  evSystem(ctx) {
    const out = [], R = this.cfg.rules, H = ctx.health || {}, mkt = ctx.m >= OPEN && ctx.m <= CLOSE;
    if (R.dataHealth.on) {
      const dh = H.dataHealth;
      if (dh && mkt) {
        const age = isNum(dh.lastOkAt) ? (ctx.t - dh.lastOkAt) / 60e3 : null;
        if ((dh.status && dh.status !== 'HEALTHY') || (age !== null && age > R.dataHealth.staleMin)) {
          out.push({ rule: 'dataHealth', title: `Data STALE${age !== null ? ` ${age.toFixed(0)} min` : ''}`, subject: `data ${dh.status || '?'}`, critical: age === null || age > R.dataHealth.staleMin, onceKey: `stale|${ctx.day}|${Math.floor(ctx.m / 15)}`,
            fields: { extra2: [(dh.reasons || []).join('; ').slice(0, 160) || '—'] }, gu: `ડેટા ${age !== null ? age.toFixed(0) + ' મિનિટથી' : ''} જૂનો — સિગ્નલ પર વિશ્વાસ ન કરો.` });
        }
      }
      const feeds = H.dataPanel && H.dataPanel.now && Array.isArray(H.dataPanel.now.feeds) ? H.dataPanel.now.feeds : [];
      const dhan = feeds.find((f) => /dhan/i.test(f.name || ''));
      if (dhan && mkt) {
        const disc = dhan.lastDisconnect || null;
        if (dhan.enabled && !dhan.live) out.push({ rule: 'dataHealth', title: 'WS disconnected', subject: dhan.name, critical: true, onceKey: `wsdown|${ctx.day}|${Math.floor(ctx.m / 15)}`, fields: { extra2: [`last message ${dhan.lastMsgAgeSec ?? '?'} s ago`, String(dhan.lastError || '')] }, gu: 'લાઇવ ફીડ (WebSocket) બંધ છે.' });
        else if (disc && this.hist.disconnect !== null && disc !== this.hist.disconnect) out.push({ rule: 'dataHealth', title: 'WS reconnected', subject: dhan.name, onceKey: `wsre|${disc}`, fields: { extra2: [`disconnect at ${disc}`] }, gu: 'લાઇવ ફીડ ફરી જોડાઈ.' });
        this.hist.disconnect = disc;
      }
      const tk = H.token;
      if (tk) {
        const hrs = tk.credentials && tk.credentials.stored ? tk.credentials.stored.hoursLeft : null;
        if (tk.state && tk.state !== 'VALID') out.push({ rule: 'dataHealth', title: `Token ${tk.state}`, subject: 'broker token', critical: true, onceKey: `token|${tk.state}|${ctx.day}|${Math.floor(ctx.m / 60)}`, fields: { extra2: [String(tk.message || '')] }, gu: 'બ્રોકર ટોકનમાં સમસ્યા.' });
        else if (isNum(hrs) && hrs < R.dataHealth.tokenHoursLeft && mkt) out.push({ rule: 'dataHealth', title: `Token expires in ${hrs.toFixed(1)} h`, subject: 'broker token', critical: true, onceKey: `tokenexp|${ctx.day}`, gu: 'બ્રોકર ટોકન થોડા સમયમાં પૂરું થશે.' });
      }
    }
    if (R.rateLimit.on) {
      const lanes = H.dataPanel && H.dataPanel.now && H.dataPanel.now.lanes;
      if (lanes) {
        const ref = Object.values(lanes).reduce((a, l) => a + (Number(l && l.refusals) || 0), 0);
        if (this.hist.refusals !== null && ref > this.hist.refusals) out.push({ rule: 'rateLimit', title: 'Rate-limit hit', subject: 'broker lanes', onceKey: `rl|${ctx.day}|${Math.floor(ctx.m / 10)}`, fields: { extra2: [`refusals ${this.hist.refusals} → ${ref}`] }, gu: 'બ્રોકરે વિનંતી નકારી (રેટ લિમિટ) — ડેટા મોડો આવી શકે.' });
        this.hist.refusals = ref;
      }
      const S = ctx.stock;
      if (S && isNum(S.coverage) && mkt && (1 - S.coverage) * 100 > R.rateLimit.missingPct) out.push({ rule: 'rateLimit', title: `Missing data ${((1 - S.coverage) * 100).toFixed(0)}% of universe`, subject: 'blast-watch contracts', critical: true, onceKey: `missing|${ctx.day}|${Math.floor(ctx.m / 15)}`,
        fields: { extra2: [`${Math.round(S.coverage * S.keys.length)} of ${S.keys.length} contracts priced at ${hm(S.lastM)}`] }, gu: `${((1 - S.coverage) * 100).toFixed(0)}% કોન્ટ્રેક્ટનો ભાવ ખૂટે છે.` });
    }
    return out;
  }

  /* ════════════════════════════════════════════════════════════════════════════════════════
     9. SCHEDULE: 09:00 digest · live 09:15–15:30 · 15:45 summary with outcomes → learning log
     ════════════════════════════════════════════════════════════════════════════════════════ */
  async tick(t = this.now()) {
    this.stats.ticks++; this.stats.lastTickAt = new Date(t).toISOString();
    try {
      const ctx = await this.collect(t);
      const toM = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
      const sch = this.cfg.schedule;
      const fired = [];
      if (ctx.m >= toM(sch.digestAt) && ctx.m <= CLOSE && !this.done.digest) fired.push(...this.digest(ctx));
      for (const c of this.runRules(ctx)) { const a = this.emit(c, t); if (a) fired.push(a); }
      if (ctx.m >= toM(sch.summaryAt) && !this.done.summary) { this.summary(ctx.day, { write: true }); this.done.summary = true; }
      if (ctx.m >= toM(sch.summaryAt) + 5 && !this.done.table) { this.done.table = true; this.ensureTable(); }
      this._persistUnmeasured(ctx.day);
      /* rule 7: the stock baseline is re-seeded from the previous sessions' archives once a day (child
         process), and the live index / NSE-OI baseline is written every 15 min */
      if (!this.deps.noBuild) {
        if (ctx.m >= 8 * 60 + 30) this.mm.ensureSeed(ctx.day);
        if (!this._mmPersistAt || t - this._mmPersistAt >= 15 * 60e3) { this._mmPersistAt = t; this.mm.persistBaseline(); }
      }
      return fired;
    } catch (e) { this.stats.errors++; this.stats.lastError = String(e && e.stack || e).slice(0, 300); return []; }
  }
  digest(ctx) {
    const fired = [];
    for (const c of [...this.evMorning(ctx), ...this.evBan(ctx)]) { const a = this.emit(c, ctx.t); if (a) fired.push(a); }
    const items = this.alerts.filter((a) => a.priority === 'P4' && a.day === ctx.day);
    const w = this.table && this.table.window;
    const lines = [`[P4][DIGEST] ${dMon(ctx.day)} pre-open digest`, `${items.length} info items: ${items.slice(0, 12).map((a) => `${a.subject || ''} ${a.title}`).join(' · ') || '—'}`,
      w ? `Prob window: INDEX ${dMon(w.INDEX.from)}–${dMon(w.INDEX.to)} (${w.INDEX.sessions} sessions) · STOCK ${dMon(w.STOCK.from)}–${dMon(w.STOCK.to)} (${w.STOCK.sessions} sessions)` : 'Prob table: not built',
      'આજની સવારની માહિતી: પરિણામ, બૅન લિસ્ટ, એક્સપાયરી. માહિતી છે, સલાહ નથી.'];
    const d = { id: `${ctx.day}-digest`, at: ctx.t, day: ctx.day, hm: hmOf(ctx.t), rule: 'digest', n: 0, name: 'Pre-open digest', priority: 'P4', tag: 'INDEX', title: 'Pre-open digest', subject: `${items.length} items`, fields: {}, text: lines.join('\n'), gu: lines[3], sound: 'none', held: 'silent (log + summary)', delivered: [] };
    this.alerts.push(d); this._append(d); this.done.digest = true;
    for (const fn of this.listeners) safe(() => fn(d));
    return [...fired, d];
  }

  /** outcomes of every P1/P2 alert of a day, from the recorded minute prices */
  summary(day, { write = false } = {}) {
    const rows = day === this.day ? this.alerts : this.readLog(day);
    const S = this._loadDaySeries(day);
    const out = [];
    for (const a of rows) {
      if (a.priority !== 'P1' && a.priority !== 'P2') continue;
      const o = { id: a.id, at: isNum(a.at) ? a.at : null, chart: a.chart || null, hm: a.hm, priority: a.priority, rule: a.rule, title: a.title, tag: a.tag, name: a.contract ? contractName(a.contract) : a.subject, price: a.price, bucket: a.fields && a.fields.bucket || null,
        held: a.held || null, p2Trade: !!a.p2Trade, capped: isCapped(a), infoOnly: isInfoOnly(a),
        prob: a.fields && a.fields.prob && a.fields.prob.measured ? { k: a.fields.probK, p: a.fields.prob.prob[a.fields.probK], n: a.fields.prob.n } : null, outcome: null };
      const ser = a.contract ? S.get(`${a.contract.sym}|${a.contract.type}|${a.contract.strike}`) : null;
      if (!ser || !(a.price > 0)) { o.outcome = { known: false, why: !a.contract ? 'not a contract alert' : !(a.price > 0) ? 'no premium at the alert' : 'contract not in the recorded minute prices' }; out.push(o); continue; }
      const from = minIST(a.at) - OPEN + 1;
      let mx = -Infinity, mxI = -1, t2 = null, sl = null, last = null;
      for (let i = Math.max(0, from); i < NMIN; i++) {
        const v = ser.p[i]; if (Number.isNaN(v) || !(v > 0)) continue; last = v;
        if (v > mx) { mx = v; mxI = i; }
        if (t2 === null && v >= 2 * a.price) t2 = OPEN + i - minIST(a.at);
        if (sl === null && v <= 0.7 * a.price) sl = OPEN + i - minIST(a.at);
      }
      o.outcome = mxI < 0 ? { known: false, why: 'no price after the alert' } : { known: true, maxMult: r2(mx / a.price), maxAt: hm(OPEN + mxI), minutesTo2x: t2, hitSL30: sl !== null, minutesToSL: sl, slBefore2x: sl !== null && (t2 === null || sl < t2), closeMult: r2(last / a.price) };
      out.push(o);
    }
    const known = out.filter((x) => x.outcome && x.outcome.known);
    const res = { ok: true, day, builtAt: new Date(this.now()).toISOString(), alerts: out.length, withOutcome: known.length,
      reached2x: known.filter((x) => x.outcome.minutesTo2x !== null).length, hitSL30: known.filter((x) => x.outcome.hitSL30).length,
      byRule: Object.fromEntries([...new Set(out.map((x) => x.rule))].map((r) => { const k = known.filter((x) => x.rule === r); return [r, { alerts: out.filter((x) => x.rule === r).length, withOutcome: k.length, reached2x: k.filter((x) => x.outcome.minutesTo2x !== null).length, hitSL30: k.filter((x) => x.outcome.hitSL30).length }]; })),
      p2TradeCap: (() => { const c = p2CapCount(day, rows); const cap = this.cfg.cap || {}; return { limit: cap.p2TradePerDay || 0, overflowMinScore: cap.p2OverflowMinScore, ...c, cappedWithOutcome: known.filter((x) => x.capped).length }; })(),
      unmeasured: this.unmeasuredView(), rows: out,
      note: 'outcome = the recorded minute closes after the alert (index: data/opt-candles, stock: data/blast-watch/min). maxMult is of closes; SL = −30% of the alert premium.' };
    if (write) {
      try {
        fs.mkdirSync(this.dir, { recursive: true });
        writeJsonSync(path.join(this.dir, `summary-${day}.json`), res, { pretty: 1 });
        const learn = known.map((x) => JSON.stringify({ day, hm: x.hm, rule: x.rule, bucket: x.bucket, prob: x.prob, price: x.price, ...x.outcome }) + '\n').join('');
        if (learn) fs.appendFileSync(path.join(this.dir, 'learning.jsonl'), learn);
      } catch (e) { this.stats.lastError = 'summary write: ' + e.message; }
      /* the Telegram copy of the summary was removed with Telegram (owner 2026-09-14, A16 2026-10-12): the file above is the summary */
    }
    return res;
  }
  _loadDaySeries(day) {
    const map = new Map();
    if (this.mkt.stock && this.mkt.stock.day === day) for (const [k, c] of this.mkt.stock.c) { if (!k.startsWith('S:')) { const [s, ty, ks] = k.split('|'); map.set(`${s}|${ty}|${Number(ks)}`, c); } }
    else {
      const save = this.mkt.stock; const S = this.readStockMinutes(day); this.mkt.stock = save;
      for (const [k, c] of S.c) if (!k.startsWith('S:')) { const [s, ty, ks] = k.split('|'); map.set(`${s}|${ty}|${Number(ks)}`, c); }
    }
    const saveI = this.mkt.index; const X = saveI && saveI.day === day ? saveI : this.readIndexMinutes(day); this.mkt.index = saveI || X;
    for (const [k, c] of X.c) map.set(k, c);
    return map;
  }
  _persistUnmeasured(day) {
    if (!this.unmeasured.size) return;
    const t = this.now(); if (this._umAt && t - this._umAt < 5 * 60e3) return; this._umAt = t;
    try { fs.mkdirSync(this.dir, { recursive: true }); writeJsonSync(path.join(this.dir, `unmeasured-${day}.json`), { day, at: new Date(t).toISOString(), buckets: this.unmeasuredView() }, { pretty: 1 }); } catch (e) { this.stats.lastError = 'unmeasured write: ' + e.message; }
  }

  /** the daily P2 trade-alert cap: config + today's counters (deliveredP2Trade includes overflowDelivered) */
  p2CapView(day = null) {
    const cap = this.cfg.cap || {};
    const c = day && day !== (this.p2Cap && this.p2Cap.day) ? p2CapCount(day, day === this.day ? this.alerts : this.readLog(day)) : (this.p2Cap || p2CapCount(this.day, []));
    return { limit: cap.p2TradePerDay || 0, overflowMinScore: cap.p2OverflowMinScore, on: (cap.p2TradePerDay || 0) > 0, ...c, rules: P2_TRADE_RULES, neverCounted: P2_TRADE_NEVER };
  }
  status() {
    return { ok: true, day: this.day, stats: this.stats, inputs: this.inputs, probTable: this.tableInfo(), quiet: this.cfg.quiet, muteLottery: this.cfg.muteLottery, done: this.done, listeners: this.listeners.size,
      p2TradeCap: this.p2CapView(),
      mismatch: safe(() => ({ ...this.mm.status(), scorecard: this.mm.scorecard() }), null),
      writingFlow: safe(() => ({ ...this.wf.status(), scorecard: this.wf.scorecard() }), null) };
  }
}

function newSeries(key, extra = {}) {
  const p = new Float32Array(NMIN).fill(NaN), v = new Float64Array(NMIN).fill(NaN), oi = new Float64Array(NMIN).fill(NaN);
  return { key, p, v, oi, ...extra };
}
function safe(fn, dflt) { try { return fn(); } catch (_) { return dflt; } }

module.exports = { AlertsEngine, CHAIN_SOURCES, CHAIN_MAX_AGE_MS, RULES, RULE, labelBars, BARS_OFFICIAL, BARS_SAMPLED, MUTE_LOCK, OWNER_MUTED, isOwnerMuted, muteChangeRows, INFO_ONLY, isInfoOnly, P2_TRADE_RULES, P2_TRADE_NEVER, isP2Trade, alertScore, isCapped, p2CapCount, defaultConfig, validateConfig, chartLink, candleOpen, formatMessage, emaSeries, atr, supertrend, barsFromMinutes, CHART_TFS, OPEN, CLOSE, NMIN, OS_ALERTS, OS_ALERTS_HELD, applyOptionSystem };
