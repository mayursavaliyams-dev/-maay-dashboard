const express = require("express");
const cors = require("cors");
require("dotenv").config();
/* THE DHAN ACCOUNT WAS CLOSED, 2026-09-18.
 *
 * Quotes, the option chain, orders, index candles and option history now all come
 * from Upstox, and this file loads no Dhan module at all. dhan-client.js,
 * dhan-ws-feed.js, dhan-auth.js and live-connector.js are still on disk but
 * nothing requires them any more — they can be deleted.
 *
 * broker-token.js is dhan-auth's JWT expiry reader with the vendor name taken
 * out: it reads the token of whichever connector this process DECLARED, so the
 * health panel can no longer report a broker we do not use. */
const { statusForConnector, normalizeToken } = require("./broker-token");

if (process.env.UPSTOX_ACCESS_TOKEN) {
  process.env.UPSTOX_ACCESS_TOKEN = normalizeToken(process.env.UPSTOX_ACCESS_TOKEN);
}

const { calculateVWAP, detectTrend } = require("./strategy");
const { aiDecision, aiDecisionWithClaude } = require("./ai");
const { claudeTradeNarration, claudeGammaBlast, claudeMeanReversion, claudeAiStatus } = require("./claude-ai");
const aiLogger = require("./ai-logger");
const popSeller   = require("./pop-seller");
const redisStore  = require("./redis-store");
const multiconfirm = require("./multiconfirm");
const masterConfluence = require("./master-confluence");
const { ConfluenceLearner } = require("./confluence-learner");
const confluenceLearner = new ConfluenceLearner();
const signalEngine = require("./signal-engine");
const confirmedSignals = require("./confirmed-signals");
const confirmedTracker = new confirmedSignals.ConfirmedTracker({ horizonMin: Number(process.env.CONFIRMED_HORIZON_MIN) || 15, minMovePct: Number(process.env.CONFIRMED_MIN_MOVE_PCT) || 0.1 });
const candlestickPatterns = require("./candlestick-patterns");
const smartMoney = require("./smart-money");
const volContext = require("./vol-context");
const payoffEngine = require("./payoff-engine");
const spreadVerdict = require("./spread-verdict");
const marketIndicators = require("./market-indicators");
const dashboardData = require('./dashboard-data');
// Signal-Engine Roadmap heads (docs/SIGNAL-ENGINE-ROADMAP.md)
const tradePlanner = require("./trade-planner");   // Phase 4 — signal → structure → size
const gexSkew = require("./gex-skew");             // Phase 2 — GEX/OI range/trend label + skew
const metaLabel = require("./meta-label");         // Phase 3 — calibrated confluence probability
const signalHealth = require("./signal-health");   // Phase 5 — calibration-drift + edge-decay tracker
const { AgentsEngine } = require("./agents-engine");
const agentsEngine = new AgentsEngine();
const pineConverter = require("./pine-converter");
const OptionAnalyzer = require("./option-analyzer");
const SimpleDB = require("./database");
const KotakNeoConnector = require("./kotak-neo-connector");
const UpstoxConnector = require("./upstox-connector");
const { getChainAroundATM } = require("./sensibull-fetcher");
const AMI = require('./ami-integration');
const AmiBrokerBridge = require("./amibroker-bridge");
const { consolidate: _consolidateAmiSignals } = require("./consolidate-ami-signals.js");
const gammaBlastDetect = require("./gamma-blast-detect.js");
/* T40 (2026-10-12): the slow routes (/api/regime, /api/event-filter, /api/confirmed-signals,
   /api/gamma-blast/detect, /api/opt-at-low/accuracy, /api/ami-signals/build-symbols) answer
   from the LAST COMPUTED result with computedAt/ageSec/stale on it, and refresh in the
   background (route-snapshot.js). A watched snapshot is kept warm on the shared minute tick;
   an unwatched one costs nothing. */
const { RouteSnapshot, SnapshotGroup, respond: _snapRespond, withDeadline: _withDeadline } = require("./route-snapshot.js");
const _routeSnaps = [];
function _routeSnap(opts) {
  const s = new RouteSnapshot({ onError: (e) => _noteCatch('route-snapshot:' + opts.name, e), ...opts });
  _routeSnaps.push(s); return s;
}
function _routeSnapGroup(opts) {
  const g = new SnapshotGroup({ onError: (e) => _noteCatch('route-snapshot:' + opts.name, e), ...opts });
  _routeSnaps.push(g); return g;
}
_onSharedTick('route-snapshots-keep-warm', 60 * 1000, () => {
  for (const x of _routeSnaps) for (const s of (x.all ? x.all() : [x])) s.keepWarm();
});
const ExecutionEngine = require("./execution-engine");
const AfternoonEngine = require("./afternoon-engine");
const BounceEngine = require("./bounce-engine");
const StrangleEngine = require("./strangle-engine");
const GammaBlastEngine = require("./gamma-blast-engine");
const GammaBlastV2 = require("./gamma-blast-v2");
const TrendRideEngine = require("./trend-ride-engine");

/* ── THE BOT'S OWN INBOX ──────────────────────────────────────────────────────
 *
 * Every alert this process raises is written to the in-bot inbox, which
 * /api/alerts/inbox serves and the F&O monitor page shows.
 *
 * TELEGRAM WAS REMOVED ON 2026-09-14, at the operator's request. It had never
 * been configured, so every call site guarded by `telegram?.enabled` had never
 * run; deleting those sites changed no behaviour of the running system. What
 * they carried — Dhan token expiry, the data-source watchdog, trade events —
 * still reaches the console exactly as it did before. */
const { Alerts } = require('./alerts');
const alerter = new Alerts();
{
  const st = alerter.status();
  console.log(`[alerts] delivering to the bot inbox — ${st.inbox.works ? 'readable' : 'NOT readable: ' + st.inbox.error}`);
}

// ==================== CRASH GUARD ====================
// A single unhandled error must NOT silently kill the bot mid-session and
// leave the dashboard dark / positions unattended. Strategy:
//   - log loudly + append to data/crash.log for post-mortem
//   - keep serving (paper mode — a stray error shouldn't blank the UI)
//   - but if crashes storm in (>5 in 60s), exit(1) so pm2/START restarts clean
(() => {
  const fsCrash = require('fs');
  const path = require('path');
  const crashLog = path.join(__dirname, 'data', 'crash.log');
  let recent = [];
  const onCrash = (kind, err) => {
    const ts = new Date().toISOString();
    const msg = (err && (err.stack || err.message)) || String(err);
    console.error(`\n[CRASH-GUARD] ${kind} @ ${ts}\n${msg}\n`);
    try { fsCrash.appendFileSync(crashLog, `[${ts}] ${kind}\n${msg}\n\n`); } catch (e) { _noteCatch('crash-guard-log', e); } // T138 tier-3: named catch, append kept
    const now = Date.now();
    recent = recent.filter(t => now - t < 60000);
    recent.push(now);
    if (recent.length > 5) {
      console.error('[CRASH-GUARD] >5 crashes in 60s — exiting for a clean restart');
      process.exit(1);
    }
  };
  process.on('uncaughtException',  err => onCrash('uncaughtException', err));
  process.on('unhandledRejection', err => onCrash('unhandledRejection', err));
})();

/* LOGGED CATCH (S1 step 1, 2026-10-10 — the docs/094 "LOGGED" group made real).
   A catch that used to swallow silently calls this instead: it COUNTS every
   failure per tag and LOGS the first one, then at most one line per tag per
   10 minutes carrying the running count — so a hot path (getMarketSession, the
   H/L recorder) cannot flood the log, and an operator can still tell it happened.
   It changes nothing the caller decides: every call site keeps its old fallback
   (return null / [] / continue / carry on). Counts live in _noteCatch.counts.
   A function declaration on purpose: hoisted, so it is callable from any line. */
function _noteCatch(tag, err) {
  const m = _noteCatch.counts || (_noteCatch.counts = Object.create(null));
  const r = m[tag] || (m[tag] = { count: 0, lastLogAt: 0, lastAt: null, lastError: null });
  r.count++;
  r.lastAt = new Date().toISOString();
  r.lastError = String((err && err.message) || err).slice(0, 200);
  const now = Date.now();
  if (r.count === 1 || now - r.lastLogAt >= 10 * 60 * 1000) {
    r.lastLogAt = now;
    console.warn(`[caught] ${tag}: ${r.lastError} (x${r.count})`);
  }
}

/* SHARED MINUTE TICK (S1 step 1, 2026-10-10). Five background jobs used to own a
   setInterval each (_archiveOptCandlesTick 10 min, _ivSnapshotTick 60 s,
   _gb2FeedStocks 60 s, _dhanTokenCheck DHAN_TOKEN_CHECK_MIN, _autoRebuildDashboardSymbols
   10 min). They register here and ride the existing 60 s _persistOptHLDay clock
   (its callback also calls _runSharedTicks), so the timer count stays on its
   ratchet (test/fo-monitor, test/fo-resolver: 16).
   Each job KEEPS ITS OWN PERIOD: it runs when at least `everyMs` less half a host
   tick (30 s) has passed since its last run — first run one period after
   registration, exactly as its setInterval did. Each job is isolated: a throw or a
   rejection is counted and logged via _noteCatch and never stops another job.
   Hoisted declarations: jobs registered above or below this line both work. */
function _onSharedTick(name, everyMs, fn) {
  const jobs = _onSharedTick.jobs || (_onSharedTick.jobs = []);
  jobs.push({ name, everyMs: Math.max(60 * 1000, Number(everyMs) || 0), fn, last: Date.now(), runs: 0 });
}
function _runSharedTicks() {
  const now = Date.now();
  for (const j of _onSharedTick.jobs || []) {
    if (now - j.last < j.everyMs - 30 * 1000) continue;
    j.last = now; j.runs++;
    try {
      const p = j.fn();
      if (p && typeof p.catch === 'function') p.catch((e) => _noteCatch('shared-tick:' + j.name, e));
    } catch (e) { _noteCatch('shared-tick:' + j.name, e); }
  }
}

const app = express();
// CORS allow-list from env (comma-separated origins). Empty = allow any.
const _corsAllow = (process.env.CORS_ORIGINS || '')
  .split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: _corsAllow.length === 0
    ? true
    : (origin, cb) => {
        // Server-to-server / curl / file:// requests have no Origin header — allow.
        if (!origin) return cb(null, true);
        if (_corsAllow.includes(origin)) return cb(null, true);
        return cb(new Error(`CORS blocked: ${origin}`));
      },
  credentials: false  // file:// cannot send cookies anyway
}));
// Explicit null-origin header for file:// pages
app.use((req, res, next) => {
  if (!req.headers.origin) res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});
app.use(express.json());
// Owner rule 2026-10-13: every /api JSON contract row carries underlying, expiryDate, optionType, strike,
// contractName ('NIFTY 14 OCT 2026 PE 24850.00'), securityId — expiry ONLY from the Dhan master /
// expiry list (contract-name.js, docs/252). Installed before every route so it sees every res.json.
try { require('./contract-name.mount').installJsonHook(app); } catch (e) { console.error('[contract-name] json hook failed:', e.message); }

// ── AUTH (opt-in · no-op unless AUTH_ENABLED=true) ───────────────────────────
const auth = require('./auth');
const instrumentGuard = require('./instrument-guard');
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const r = auth.login(String(username || ''), String(password || ''));
  if (!r) return res.status(401).json({ ok: false, error: 'invalid credentials' });
  res.setHeader('Set-Cookie', auth.cookieHeader(r.token));
  res.json({ ok: true, user: r.user, role: r.role });
});
app.post('/api/auth/logout', (req, res) => { res.setHeader('Set-Cookie', auth.clearCookieHeader()); res.json({ ok: true }); });
app.get('/api/auth/me', (req, res) => {
  if (!auth.ENABLED) return res.json({ authEnabled: false, role: 'admin' });
  const u = auth.verifyToken(auth.readToken(req));
  if (!u) return res.status(401).json({ authEnabled: true, authenticated: false, login: '/login.html' });
  res.json({ authEnabled: true, authenticated: true, user: u.sub, role: u.role });
});
if (auth.ENABLED) {
  // Page gate — HTML navigations need a valid session cookie, else the login page.
  app.use((req, res, next) => {
    const p = req.path;
    if (p === '/login.html' || (!p.endsWith('.html') && p !== '/')) return next();   // assets/api pass; HTML gated
    if (auth.verifyToken(auth.readToken(req))) return next();
    return res.redirect('/login.html');
  });
  // API gate — reads need viewer; mutations (writes / enable·run·reset·order…) need trader.
  app.use('/api', (req, res, next) => {
    if (['/auth/login', '/auth/logout', '/auth/me', '/health'].includes(req.path) || req.path.startsWith('/healthz')) return next();
    const u = auth.verifyToken(auth.readToken(req));
    if (!u) return res.status(401).json({ error: 'unauthorized', login: '/login.html' });
    const isWrite = req.method !== 'GET' || /\/(enable|disable|run|reset|start|stop|order|execute|config|set|push)/i.test(req.path);
    const min = isWrite ? 'trader' : 'viewer';
    if (!auth.roleOk(u.role, min)) return res.status(403).json({ error: 'forbidden', need: min, have: u.role });
    req.user = u; next();
  });
  console.log(`[auth] ENABLED · ${auth.userCount()} user(s) · cookie-session RBAC (viewer<trader<admin)`);
}

// Lightweight liveness probe for Docker/K8s/Nginx (public, no data fetch).
const _bootAt = Date.now();
app.get('/healthz', (req, res) => res.json({ status: 'ok', bootId: _bootAt, uptimeSec: Math.round((Date.now() - _bootAt) / 1000), authEnabled: auth.ENABLED, ts: new Date().toISOString() }));

AMI.mount(app); // before all Ami endpoints and static pages; owner temporary detach
app.use(express.static("public", {
  index: "dashboard.html",
  // Never cache HTML dashboards — they change often and stale caches cause
  // "I don't see my update" confusion. Static assets (fonts/images) still cache.
  setHeaders: (res, path) => {
    if (path.endsWith(".html")) {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    }
  }
}));

/* The written docs, read-only, so /help.html can render the user manual from the one
 * copy that exists rather than a second copy pasted into a page. A duplicated manual
 * is a manual that drifts, and one that contradicts the repo is worse than none.
 *
 * Markdown only: `dotfiles: 'deny'` plus the extension check means this mount cannot
 * be walked into anything but the documents themselves.
 */
app.use('/docs', (req, res, next) => {
  if (!/\.md$/i.test(req.path)) return res.status(404).end();
  next();
}, express.static('docs', { dotfiles: 'deny', index: false, extensions: false }));

const PORT = process.env.PORT || 3000;

/* The three index ids the candle shim understands.
 *
 * These were DHAN_*_SECURITY_ID in .env. They are plain numbers, not
 * credentials, and upstox-connector's `_clientPost` still maps 13/25/51 to its
 * own instrument keys — so they outlive the broker that issued them. Hard-coded
 * here rather than read from .env because there is no longer an account whose
 * ids could differ, and an env var nobody sets is a knob that only ever misleads. */
const INDEX_ID = Object.freeze({ NIFTY: '13', BANKNIFTY: '25', SENSEX: '51' });

/* ── CONNECTOR SELECTION ──────────────────────────────────────────────────────
   LIVE_CONNECTOR names the broker. It is REQUIRED — one of upstox, kotak.
   ("dhan" was a third option until 2026-09-18, when the account was closed; it
   is gone from connector-select's KNOWN list rather than left as a name that
   would boot against credentials nobody can renew.)

   There used to be an "auto" mode here that chose by inspecting credentials:
   Upstox if its token was longer than 40 characters, else Kotak if its key was
   not the placeholder, else Dhan. Measured on 2026-07-31 by executing that exact
   block (docs/078 §2):

       auto, token intact          → UpstoxConnector   placeOrder: THROWS
       auto, token cut to 30 chars → LiveConnector     placeOrder: IMPLEMENTED
       auto, token cleared         → LiveConnector     placeOrder: IMPLEMENTED

   Losing the Upstox token therefore did not stop this system. It promoted it,
   from a connector that cannot place an order to one that can — at exactly the
   moment something was already wrong. A missing credential is now a startup
   failure naming what is missing, and nothing is ever substituted for anything
   else. See connector-select.js. */
const DhanConnector = require('./dhan-connector');
const { selectConnector, orderCapability } = require('./connector-select');
const { livePermission } = require('./live-permission');

let live, CONNECTOR_NAME, CONNECTOR_ORDER_CAPABILITY;
try {
  const sel = selectConnector(process.env, {
    upstox: UpstoxConnector, kotak: KotakNeoConnector,
    /* ADDED 2026-09-24 with the move to Dhan (docs/181). Leaving it out is what
       kept this process down overnight: connector-select accepted the NAME "dhan"
       while this map had no class for it, so the server refused to start with
       CONNECTOR_UNKNOWN. That refusal was correct — a name without a class is a
       connector nobody can inspect — and the fix is the class, not a softer rule. */
    dhan: DhanConnector,
  });
  live = sel.connector;
  CONNECTOR_NAME = sel.name;
  /* Captured HERE, before the risk guard replaces the connector's placeOrder
     with a thrower. Read after wrapping, orderCapability() is inspecting the
     guard's stub, not the connector — measured 2026-07-31, it returned
     'live-capable' for a connector that refuses. */
  CONNECTOR_ORDER_CAPABILITY = orderCapability(live);
  console.log(`[server] connector: ${sel.name} (declared) — order capability: ${CONNECTOR_ORDER_CAPABILITY}`);
} catch (e) {
  /* Refusing to start is the point. A process that will not boot is solved in
     minutes; a process that booted against the wrong broker is discovered from
     a contract note. */
  console.error(`\n[server] REFUSING TO START — ${e.code}\n  ${e.message}\n`);
  throw e;
}

// Human-readable name of the active data source — used in `source:` fields and
// the health label so the UI reflects the real provider (never a hardcoded name).
const DATA_SOURCE = live instanceof UpstoxConnector ? 'upstox'
                  : live instanceof KotakNeoConnector ? 'kotak'
                  : CONNECTOR_NAME;

// Initialize Option Analyzer, Database
const optionAnalyzer = new OptionAnalyzer();
const database = new SimpleDB('./data');
const amiBridge = AMI.enabled ? new AmiBrokerBridge() : { enabled:false, connected:false, autoTrade:false, allowLive:false, minConfidence:70, dedupeMs:30000, signalTtlMs:1800000, stats:{}, signalHistory:[] };
const liveConnectPromise = live.connect().catch(err => {
  console.error('[live] connect failed:', err.message);
});

/* ── PORTFOLIO RISK LAYER ─────────────────────────────────────────────────────
   Sits between strategy signals and order placement. Nothing reaches a broker
   without an approval from it — enforced by wrapping the broker itself rather
   than by asking eight call sites to remember, which is the arrangement that
   fails silently the one time it matters.

   The layer is ON by default. That is deliberate and it is the only flag in
   this codebase that defaults to enabled: a risk layer that has to be switched
   on is a risk layer that will be off on the day it was needed.

   IT IS CONSTRUCTED HERE, DIRECTLY AFTER THE CONNECTOR, AND NOT LOWER DOWN.
   It used to be built ~2,250 lines further on — after every engine that needed
   it. Each of those lines was correct read on its own; only the order was
   wrong, which is why it survived review. `guardedBroker` did not exist yet
   when `new ExecutionEngine({...})` ran, so the engines could not have been
   handed the guard even deliberately. Anything that consumes the guard must
   therefore be constructed BELOW this block, and test/order-path-chokepoint
   asserts that ordering so the defect cannot come back quietly. */
const { placeGuarded } = require('./place-guarded');
const { enforceRetention } = require('./retention');
const { renderBanner } = require('./banner');
const { sealCodeVersion, loadedProjectFiles, computeAttestation } = require('./attestation');
const instrumentRegistry = require('./instrument-registry');
const riskConfig = require('./risk-config');
const { KillSwitch } = require('./kill-switch');
const { RiskManager } = require('./risk-manager');
const { RiskGuardedBroker } = require('./risk-guard');

riskConfig.reload({ by: 'startup' });
const killSwitch = new KillSwitch({ cfg: riskConfig.get });
const riskManager = new RiskManager({ cfg: riskConfig.get, killSwitch });
const guardedBroker = new RiskGuardedBroker(live, { riskManager, killSwitch });

/* ── CONTROL SURFACE GATE ─────────────────────────────────────────────────────
   Trip the kill switch, RESET it, reload risk config, emergency stop. These were
   unauthenticated and reachable through the public tunnel.

   NOT auth.requireRole: that middleware is a no-op when AUTH_ENABLED is false,
   which is its default, so it would have looked like a gate and been none. This
   one never no-ops — with nothing configured it falls back to loopback only and
   says so. See control-auth.js. */
const { ControlAuth } = require('./control-auth');
const controlAuth = new ControlAuth({ auth: require('./auth') });
const control = (action) => controlAuth.gate(action);
console.log(`[control-auth] control endpoints: ${controlAuth.mode().mode} — ${controlAuth.mode().note}`);

/* ── DEFAULT-DENY ON EVERY MUTATING ROUTE ─────────────────────────────────────
   docs/089 §1A. Installed HERE — after `control` exists, before any route is
   registered — because route-guard wraps app.post/put/patch/delete/all/route,
   and a route registered above this line is not wrapped. `app.__routeGuard
   .preExisting` records any that were, so the gap is visible rather than assumed
   absent.

   WHY NOT "GATE THE 54 OPEN ROUTES"
   That is what was done last time, and it produced /api/nifty/engine/mode — a
   three-line route that flips NIFTY between paper and live, ungated, while its
   SENSEX twin two hundred lines earlier was gated. Enumerating by hand
   reproduces the defect. Here a route is gated because it was REGISTERED, and
   leaving one open costs an allowlist entry with a written reason.

   THE ALLOWLIST IS MEASURED, NOT GUESSED
   Every page was loaded in a real browser with request logging, and every page
   and shared script was scanned for `fetch(..., method:'POST')`. Both, because
   neither alone is enough: the browser misses calls that only fire on a click,
   and the scan misses computed URLs. Result on 2026-08-10 — the entire UI calls
   SEVEN mutating routes. Gating the other 47 breaks nothing on screen.
   Raw measurement: data/route-usage.json. */
const { installRouteGuard } = require('./route-guard');
installRouteGuard(app, {
  gate: control,
  allowlist: [
    /* Pure calculations. They POST because a payoff request does not fit in a
       URL, and they change nothing. */
    { path: '/api/strategy/payoff', methods: ['post'],
      reason: 'a payoff calculation, POST only because the body is too large for a URL; changes no state and fires on page load' },
    { path: '/api/pop/payoff', methods: ['post'],
      reason: 'a payoff calculation; changes no state' },
    { path: '/api/screener/run', methods: ['post'],
      reason: 'a read-only screen query; POST only because a query string is too long for a URL' },
    { path: '/api/screener/backtest', methods: ['post'],
      reason: 'a read-only backtest over cached bars; reads only, writes nothing' },

    /* Reducing risk is never gated. An action that needs a credential during the
       incident that made it necessary is an action that will not happen — the
       same reason flatten.js carries no live-permission key. */
    { path: '/api/pop/close', methods: ['post'],
      reason: 'closes a position, so it only ever reduces exposure; an exit that needs a credential is a position that cannot be closed' },
    { path: '/api/engine/halt-all', methods: ['post'],
      reason: 'stops the engines; the operator must be able to halt without finding a token first' },

    /* External senders that ALREADY carry their own credential. Measured:
       amibroker-bridge.js calls self.authenticate(req) on every one of its
       routes and returns 401 without it; the TradingView receiver rejects a bad
       key at server.js:8273. Adding the control token on top would demand a
       SECOND, different credential from a client that cannot easily send one,
       and the practical outcome of that is a disabled integration rather than a
       safer one. */
    { path: '/api/amibroker/order', methods: ['post'],
      reason: 'AmiBroker carries its own shared secret — amibroker-bridge.js authenticate(); a second credential would break the AFL sender' },
    { path: '/api/amibroker/signal', methods: ['post'],
      reason: 'as /api/amibroker/order — the bridge authenticates every route itself' },
    { path: '/api/amibroker/webhook', methods: ['post'],
      reason: 'as /api/amibroker/order — the bridge authenticates every route itself' },
    { path: '/api/webhook/tradingview', methods: ['post'],
      reason: 'TradingView carries its own key and is rejected without it; it cannot send an x-control-token header' },

    /* REGISTERED ABOVE THIS GUARD (server.js:108 and :115), so they are not
       wrapped by it. They are listed anyway so their openness is a DECISION on
       the record rather than an accident of line order — which is the exact
       distinction this whole programme is about.

       They must be open on their merits too: requiring a credential to obtain a
       credential is a locked door with the key inside.

       They are not MOVED above the guard, and the guard is not moved above them.
       That would mean relocating controlAuth 160 lines earlier in a file whose
       dependency mechanism is construction order — the same class of change that
       put the risk guard 2,300 lines after the engines that needed it. The
       ratchet in test/route-guard-install.test.js pins this set at exactly two,
       so a THIRD route appearing above the guard turns the suite red. */
    { path: '/api/auth/login', methods: ['post'],
      reason: 'obtains a credential; requiring one to get one is a locked door with the key inside. Registered at server.js:108, above the guard' },
    { path: '/api/auth/logout', methods: ['post'],
      reason: 'discards a credential — it only ever reduces access. Registered at server.js:115, above the guard' },
  ],
});
console.log(`[route-guard] mutating routes gated by default; ${app.__routeGuard.entries.length} allowlisted, ${app.__routeGuard.preExisting.length} registered before the guard`);

/* ── THE PORTFOLIO STATE EVERY ORDER IS EVALUATED AGAINST ────────────────────
   Until 2026-07-31 nothing in this file called `requestApproval`, so the risk
   layer had never evaluated anything — the guarded path would have refused its
   own orders for having no approval. This is the missing half.

   It reads the live engine states through positions-book, which reports which
   engines failed to answer rather than treating silence as "flat". Anything it
   cannot measure stays null, the corresponding limit reports UNEVALUABLE, and
   the order blocks. That is the intended direction.

   Defined here, beside the guard, and called only at order time — long after
   the engines below have been constructed. */
/* ONE book, built once, used by everything that needs the whole exposure.
 *
 * This list existed in THREE places — the risk state, GET /api/positions-book and
 * the broker reconciler — as three identical literals naming the same five
 * engines. None of the five is a path that can place an order, so all three were
 * blind in exactly the same way, and fixing any one of them would have left the
 * other two wrong. Duplication was the reason the gap survived: there was no
 * single place where "which engines hold positions?" was answered.
 *
 * A fourth call site, _aiAgentsDeepReportSnapshot, deliberately builds a
 * two-engine subset for one report. That one is scoped on purpose and is left
 * alone — it is not answering this question.
 *
 * Every source is wrapped: an engine that is off, not yet constructed, or
 * throwing contributes null, and positions-book treats null as "no positions
 * from this engine" rather than failing the whole book. That is the right
 * trade for a book used by a READ path; the risk layer's own fail-closed
 * behaviour is what stops a missing engine from becoming permission.
 */
function _positionsBookAll() {
  /* Required here rather than leaning on the module-level const declared ~7,900
     lines below: this function is called from three places and one of them could
     easily move above that declaration. */
  const positionsBook = require('./positions-book');
  const S = (fn) => { try { return fn(); } catch (_) { return null; } };
  const _long = (pos, inst, eng) => (pos ? [{ ...pos, inst, lot: S(() => eng && eng.lotSize) }] : []);
  return positionsBook.build({
    strangle:       S(() => strangleEngine && strangleEngine.status()),
    bounce:         S(() => bounceEngine && bounceEngine.status()),
    'gamma-blast':  S(() => gammaBlastEngine && gammaBlastEngine.status()),
    'buylow':       S(() => buylowEngine && buylowEngine.status()),
    'signal-paper': S(() => signalPaperEngine && signalPaperEngine.status()),
    'ai-agents':    S(() => agentsEngine && agentsEngine.status()),
    /* ── the order-capable paths, added 2026-09-08 ── */
    directional:    S(() => ({ openPositions: [
                      ..._long(openPosition, 'SENSEX', engine),
                      ..._long(niftyOpenPosition, 'NIFTY', niftyEngine)] })),
    afternoon:      S(() => ({ openPositions: [
                      ..._long(afternoonOpenPosition, 'SENSEX', afternoonEngine),
                      ..._long(niftyAfternoonOpenPosition, 'NIFTY', niftyAfternoonEngine)] })),
    'pop-seller':   S(() => ({ openPositions: popSeller.getBook() })),
    'trend-ride':   S(() => trendRideEngine && trendRideEngine.status()),
  });
}

function _riskStateNow() {
  try {
    const { buildRiskState } = require('./risk-state');
    const S = (fn) => { try { return fn(); } catch (_) { return null; } };

    const book = _positionsBookAll();

    /* ── the inputs, 2026-09-08 ────────────────────────────────────────────
     *
     * Four of these were hardcoded null with the note "not yet measured", and
     * that had consequences the note did not describe. With dayRealisedPnl null
     * the day-loss limit is UNEVALUABLE forever; with peakEquityToday equal to
     * equity the trailing drawdown is exactly 0% and can never fire; with
     * isExpiryDay null `expiryNoNewEntry` fell to its else branch and reported
     * PASS **on every expiry day** — a fail-OPEN, in the one place gamma makes
     * it most dangerous. Under RISK_FAIL_MODE=BLOCK the rest refuse everything,
     * so the layer both blocked all entries and waved through the expiry rule.
     *
     * Three of the four are derivable from state this file already holds. */

    /* Today's realised P&L, both manual books. `finalPnlAbs` absent means the
       row never recorded one — skipped, not counted as a flat trade. */
    const _todayStr = new Date().toDateString();
    /* Both books are `let` declared ~3,200 lines below this function. _riskStateNow
       only ever runs after boot, but reading them bare would throw a TDZ
       ReferenceError if that ever stopped being true — and the catch below would
       turn the whole risk state into null, i.e. no order. S() keeps that local. */
    const _closedToday = (S(() => [...closedPositions, ...niftyClosedPositions]) || [])
      .filter((p) => p && p.exitAt && new Date(p.exitAt).toDateString() === _todayStr);
    const _pnls = _closedToday.map((p) => _numOrNull(p.finalPnlAbs)).filter((v) => v !== null);
    /* No trades closed today is a REAL zero — nothing has been lost. That is
       different from "we cannot see the ledger", which is what null meant. */
    const dayRealisedPnl = _closedToday.length === 0 ? 0
      : (_pnls.length === _closedToday.length ? _pnls.reduce((a, b) => a + b, 0) : null);

    /* The WORST engine's streak, not an average. A limit on consecutive losses
       exists to stop one engine digging; averaging would hide exactly that. */
    const _streaks = [engine, niftyEngine, afternoonEngine, niftyAfternoonEngine]
      .map((e) => S(() => (e && Number.isFinite(e._consecLosses)) ? e._consecLosses : null))
      .filter((v) => v !== null);
    const consecutiveLosses = _streaks.length ? Math.max(..._streaks) : null;

    /* Expiry day for ANY instrument this system trades — the rule is about the
       gamma in the book, and the book is not single-instrument. Read from the
       registry, never computed here: pop-seller once had NIFTY and SENSEX
       expiry weekdays swapped by hardcoding them. */
    const _today = new Date().toISOString().slice(0, 10);
    const _expiries = ['NIFTY', 'BANKNIFTY', 'SENSEX']
      .map((i) => S(() => instrumentRegistry.nextExpiry(i)))
      .filter(Boolean);
    const isExpiryDay = _expiries.length ? _expiries.some((e) => String(e).slice(0, 10) === _today) : null;

    /* MARKET_CLOSE_MIN is a const declared below this function, so the whole
       expression goes inside S() — same reasoning as the books above. */
    const minutesToClose = S(() => {
      const sess = getMarketSession();
      return sess && sess.inMarketHours ? (MARKET_CLOSE_MIN - sess.istMins) : null;
    });

    /* EQUITY IS STILL THE CONFIGURED FIGURE, AND IT IS CONTESTED.
     *
     * Measured 2026-09-08, five different capital numbers were live at once:
     * .env CAPITAL_TOTAL 25,00,000 · config-overrides CAPITAL_TOTAL 1,00,000
     * (this one, because overrides are applied last) · STRANGLE_CAPITAL 7,00,000
     * · equity-nifty.json 97,886 · equity-sensex.json 88,011.
     *
     * Which is "the account" is the operator's decision, not this function's, so
     * nothing here picks one silently. What it does do is SAY SO: the mismatch is
     * published on the state and warned once, because a day-loss percentage
     * computed against 1L while an engine deploys 7L is overstated sevenfold.
     * That direction is conservative — it trips early, not late — which is why
     * this is reported rather than blocked. */
    const capital = parseFloat(process.env.CAPITAL_TOTAL || '') || null;
    const _engineCapitals = [engine, niftyEngine]
      .map((e) => S(() => (e && Number.isFinite(e.capital)) ? e.capital : null))
      .filter((v) => v !== null);
    const _strangleCapital = S(() => (strangleEngine && Number.isFinite(strangleEngine.capital))
      ? strangleEngine.capital : null);
    const _capitalSources = { CAPITAL_TOTAL: capital, engines: _engineCapitals, strangle: _strangleCapital };
    const _distinct = new Set([capital, ..._engineCapitals, _strangleCapital].filter((v) => v !== null));
    if (_distinct.size > 1 && !_riskStateNow._warnedCapital) {
      _riskStateNow._warnedCapital = true;
      console.warn(`[risk-state] ${_distinct.size} DIFFERENT capital figures are live: `
        + `${[..._distinct].join(', ')}. Percentage limits are computed against CAPITAL_TOTAL `
        + `(${capital}). See docs/113 §3.0 — this needs one owner.`);
    }

    const { state, complete, gaps } = buildRiskState(book, {
      equity: capital,
      startOfDayEquity: capital,
      peakEquityToday: capital,
      dayRealisedPnl,
      greeks: null,                       // no portfolio greeks source yet
      dataAgeMs: _livePriceAt ? Date.now() - _livePriceAt : null,
      consecutiveLosses,
      isExpiryDay,
      minutesToClose,
    });
    if (!complete) console.warn(`[risk-state] incomplete — ${gaps.join(' | ')}`);
    return state ? { ...state, capitalSources: _capitalSources, capitalDisagreement: _distinct.size > 1 } : state;
  } catch (e) {
    // A state builder that throws must not become "no limits". It becomes no order.
    console.error(`[risk-state] could not be built: ${e.message}`);
    return null;
  }
}

// ==================== STATE — SENSEX ====================
// Auto-start the bot loop on boot. The per-engine `autoEnabled` flag
// (NIFTY_AUTO_ENABLED / SENSEX_AUTO_ENABLED in .env) is the real gate for
// whether a given instrument can place trades — botRunning just controls
// whether the tick loop runs at all. Defaulting false caused every prior
// validation attempt to silently no-op because nobody POSTed /api/bot/start
// after the server boot. Override by setting BOT_AUTOSTART=false in .env.
let botRunning = String(process.env.BOT_AUTOSTART ?? 'true').toLowerCase() !== 'false';
/* DAILY TRADE COUNTS SURVIVE A RESTART — docs/089 §1C.

   These were `let tradesToday = 0`, in memory, under a supervisor configured for
   ten restarts. Ten restarts was ten fresh daily budgets, and the engine reported
   "0 trades today" while telling the truth about its memory.

   DayCounter keys the count to the IST CALENDAR DATE and to nothing else. Not to
   the process, not to a session, not to "since the engine started" — each of
   those makes a restart look like a new day. It does NOT reset at 09:15 either:
   a restart at 09:20 loads what was recorded at 09:00.

   THE FAIL-CLOSED PART, which is the reason this is not a one-line swap:
   `count()` returns NULL when the state file cannot be read. The engines compare
   `tradesToday >= maxTrades`, and `null >= 5` is FALSE — so a null would remove
   the cap exactly the way a NaN limit does (docs/089 §1B). `_tradesToday()`
   therefore returns MAX_SAFE_INTEGER on an unreadable count, which blocks every
   new entry and says so. Refusing to trade when we cannot count what we have
   already traded is the only safe direction. */
const { readLimit } = require('./limits');
const { DayCounter } = require('./day-counter');
/* MAX_TRADES_PER_DAY through limits.js — docs/089 section 1B.
   Was `parseInt(process.env.MAX_TRADES_PER_DAY || 2)` at two call sites. A
   non-numeric value became NaN, and `count >= NaN` is false for every count, so
   the daily cap silently ceased to exist on BOTH the manual route and the
   webhook. Read once, refused loudly, rather than parsed twice and trusted. */
// max 1000, not 200: the deployed .env sets 100 and a rail that refuses a real
// configuration teaches people to widen rails rather than read them.
const _MAX_TRADES = readLimit('MAX_TRADES_PER_DAY', { default: 2, min: 0, max: 1000, integer: true });
if (!_MAX_TRADES.ok) console.error(`[limits] ${_MAX_TRADES.error} — new entries will be BLOCKED`);
function _maxTradesPerDay() {
  // A limit we could not parse blocks, rather than defaulting to something the
  // operator did not ask for.
  return _MAX_TRADES.ok ? _MAX_TRADES.value : 0;
}

const _dayCounter = new DayCounter({ file: require('path').join(__dirname, 'data', 'trades-today.json') });
if (!_dayCounter.loaded) {
  console.error(`[day-counter] state unreadable: ${_dayCounter.loadError} — new entries will be BLOCKED until this is fixed`);
}
let _countWarned = false;
function _tradesToday(key) {
  const n = _dayCounter.count(key);
  if (n !== null) return n;
  if (!_countWarned) {
    _countWarned = true;
    console.error(`[day-counter] cannot read today's count for ${key} — blocking new entries rather than assuming zero`);
  }
  return Number.MAX_SAFE_INTEGER;
}
function _incrementTrades(key) {
  try { _dayCounter.increment(key); }
  catch (e) { console.error(`[day-counter] could not record a trade for ${key}: ${e.message}`); }
}

let orbHigh = null;
let orbLow = null;
let dayHigh = null;
let dayLow = null;
let vwap = 0;
let prices = [];
let volumes = [];
let currentSignal = "WAIT";
let confidence = 0;
let suggestedStrike = "--";
let targetMultiplier = "--";
let tradeHistory = [];
let todayDate = new Date().toDateString();
let _lastAiResult = { signal: 'WAIT', confidence: 0, reasons: [], warnings: [] };

// ==================== STATE — NIFTY ====================
let niftyOrbHigh = null;
let niftyOrbLow = null;
let niftyDayHigh = null;
let niftyDayLow = null;
let niftyVwap = 0;
let niftyPrices = [];
let niftyVolumes = [];
let niftySignal = "WAIT";
let niftyConfidence = 0;
let niftySuggestedStrike = "--";
let niftyTargetMultiplier = "--";
let _niftyLivePrice = 24500;
let _niftyLivePriceAt = 0;
let _lastNiftyAiResult = { signal: 'WAIT', confidence: 0, reasons: [], warnings: [] };
let _bankNiftyLivePrice = 52000;
let _bankNiftyLivePriceAt = 0;

const INSTRUMENT_META = {
  SENSEX: {
    segment: 'BSE_FNO',
    step: 100,
    lotSize: 20,
    label: 'SENSEX',
    priceGetter: () => getLivePrice(),
    chainGetter: (spot) => live.getOptionChain(spot),
  },
  NIFTY: {
    segment: 'NSE_FNO',
    step: 50,
    lotSize: instrumentRegistry.lotSize('NIFTY'),
    label: 'NIFTY',
    priceGetter: () => getLiveNiftyPrice(),
    chainGetter: (spot) => live.getNiftyOptionChain(spot),
  },
  BANKNIFTY: {
    segment: 'NSE_FNO',
    step: 100,
    lotSize: Number(process.env.BANKNIFTY_LOT_SIZE || 30),
    label: 'BANKNIFTY',
    priceGetter: () => getLiveBankNiftyPrice(),
    chainGetter: (spot) => live.getBankNiftyOptionChain(spot),
  }
};

/* An unknown instrument is refused, not swapped for SENSEX.

   This used to end in `|| INSTRUMENT_META.SENSEX`, which meant
   /api/options/snapshot?instrument=TMPV answered with SENSEX's 77654.6 under
   the label "TMPV". See instrument-guard.js for the full account. */
function getInstrumentMeta(inst = 'SENSEX') {
  return instrumentGuard.resolveMeta(INSTRUMENT_META, inst, 'SENSEX');
}

/* Mounted here rather than beside the other middleware because it takes its list
   of valid names from INSTRUMENT_META above — one source, so the guard cannot
   start disagreeing with the table it is guarding. Still ahead of every route
   below, which is all the ordering that matters.

   One mount covers all 42 handlers that read an instrument, and every handler
   added after today, without any of them being edited. */
app.use('/api', instrumentGuard.guard({ known: Object.keys(INSTRUMENT_META) }));

const IST_OFFSET_MIN = 330;
const MARKET_OPEN_MIN = 9 * 60 + 15;
const MARKET_CLOSE_MIN = 15 * 60 + 30;

function getMarketSession(now = new Date()) {
  // The exchange calendar is authoritative; special sessions do not silently
  // activate strategies whose candles and risk windows assume a 09:15 open.
  const session = require('./market-calendar').sessionAt(now, { segment:'NSE_FNO' });
  return require('./strategy-session').regularSession(session);
}

function clearSignalsForClosedMarket(session = getMarketSession()) {
  if (session.inMarketHours) return false;
  currentSignal = "WAIT";
  confidence = 0;
  suggestedStrike = "--";
  targetMultiplier = "--";
  niftySignal = "WAIT";
  niftyConfidence = 0;
  niftySuggestedStrike = "--";
  niftyTargetMultiplier = "--";
  _lastAiResult = { signal: 'WAIT', confidence: 0, reasons: [session.status], warnings: [] };
  _lastNiftyAiResult = { signal: 'WAIT', confidence: 0, reasons: [session.status], warnings: [] };
  return true;
}

function publicSignalFor(instrument, session = getMarketSession()) {
  if (!session.inMarketHours) {
    clearSignalsForClosedMarket(session);
    return { signal: 'WAIT', confidence: 0, suggestedStrike: '--', target: '--' };
  }
  if (instrument === 'NIFTY') {
    return {
      signal: niftySignal,
      confidence: niftyConfidence,
      suggestedStrike: niftySuggestedStrike,
      target: niftyTargetMultiplier
    };
  }
  return { signal: currentSignal, confidence, suggestedStrike, target: targetMultiplier };
}

// ==================== AMIBROKER BRIDGE ====================
if (AMI.enabled) amiBridge.registerRoutes(app, {
  getCurrentSignal: () => publicSignalFor('SENSEX').signal,
  getConfidence: () => publicSignalFor('SENSEX').confidence,
  getSuggestedStrike: () => publicSignalFor('SENSEX').suggestedStrike,
  getTargetMultiplier: () => publicSignalFor('SENSEX').target,
  getLastPrice: () => _livePrice,
  getOpenPosition: () => openPosition,
  getTradeMode: () => process.env.TRADE_MODE || 'paper',
  getMarketData: () => ({
    price: _livePrice, orbHigh: orbHigh || 0, orbLow: orbLow || 0,
    vwap: vwap || 0, volume: 0, signal: currentSignal, confidence
  }),
  executeAmiSignal: (signal, opts) => executeAmiSignal(signal, opts),
  exitAmiPosition: (signal, opts) => exitAmiPosition(signal, opts),
  /* Phase 2.3 — the bridge gets the chokepoint, not the raw connector.
     `liveConnector: live` used to be here. It was removed rather than kept
     alongside: leaving it would have left a raw handle in a deps object that a
     future edit could reach for, which is the arrangement this phase exists to
     delete. */
  broker: guardedBroker,
  getRiskState: _riskStateNow
});

/* ── AmiBroker bridge parameters: show in the dashboard, change three of them ──
   GET  /api/amibroker/bridge-panel   everything the dashboard card shows
   POST /api/amibroker/params         change minConfidence / dedupeSeconds /
                                      signalTtlMinutes (local machine only)
   The three values are read by amibroker-bridge.js on every signal, so a change
   takes effect on the next signal without a restart. They are kept in
   data/amibroker-params.json so a restart does not undo them (.env is not
   rewritten). autoTrade and allowLive are SHOWN but not editable here: turning
   on real-money orders from a web page is not a click this card should offer —
   they stay in .env (AMIBROKER_AUTO_TRADE / AMIBROKER_ALLOW_LIVE). */
const _AMI_PARAMS_FILE = require('path').join(__dirname, 'data', 'amibroker-params.json');
const _AMI_PARAM_SPEC = {
  minConfidence:    { min: 0, max: 100,  label: 'minimum confidence %',
                      get: () => amiBridge.minConfidence,
                      set: (v) => { amiBridge.minConfidence = v; },
                      env: 'AMIBROKER_MIN_CONFIDENCE', def: 70 },
  dedupeSeconds:    { min: 0, max: 600,  label: 'duplicate window (seconds)',
                      get: () => amiBridge.dedupeMs / 1000,
                      set: (v) => { amiBridge.dedupeMs = v * 1000; },
                      env: 'AMIBROKER_DEDUPE_SECONDS', def: 30 },
  signalTtlMinutes: { min: 0, max: 1440, label: 'signal life (minutes, 0 = never expires)',
                      get: () => amiBridge.signalTtlMs / 60000,
                      set: (v) => { amiBridge.signalTtlMs = v * 60000; },
                      env: 'AMIBROKER_SIGNAL_TTL_MIN', def: 30 },
};
let _amiParamsSaved = {};
let _amiParamsLoadError = null;
(function _loadAmiParams() {
  try {
    if (!require('fs').existsSync(_AMI_PARAMS_FILE)) return;
    const j = JSON.parse(require('fs').readFileSync(_AMI_PARAMS_FILE, 'utf8'));
    for (const [k, spec] of Object.entries(_AMI_PARAM_SPEC)) {
      const v = Number(j && j[k]);
      if (j && k in j && Number.isFinite(v) && v >= spec.min && v <= spec.max) {
        spec.set(v); _amiParamsSaved[k] = v;
      }
    }
    if (Object.keys(_amiParamsSaved).length) console.log('[amibroker] saved params applied:', JSON.stringify(_amiParamsSaved));
  } catch (e) { _amiParamsLoadError = e.message; console.log('[amibroker] params file unreadable, using .env/defaults:', e.message); }
})();

function _amiParamsView() {
  const out = {};
  for (const [k, spec] of Object.entries(_AMI_PARAM_SPEC)) {
    out[k] = { value: spec.get(), min: spec.min, max: spec.max, label: spec.label,
               source: (k in _amiParamsSaved) ? 'saved' : (process.env[spec.env] ? '.env' : 'default'),
               default: spec.def };
  }
  return out;
}

app.get('/api/amibroker/bridge-panel', (req, res) => {
  const st = amiBridge.stats || {};
  const now = Date.now();
  const ago = (t) => { const x = t ? Date.parse(t) : NaN; return Number.isFinite(x) ? Math.round((now - x) / 1000) : null; };
  res.json({
    ok: true,
    bridge: {
      enabled: !!amiBridge.enabled,
      connected: !!amiBridge.connected,
      autoTrade: !!amiBridge.autoTrade,
      allowLive: !!amiBridge.allowLive,
      tradeMode: process.env.TRADE_MODE || 'paper',
      apiKeySet: !!(amiBridge.apiKey && amiBridge.apiKey !== 'antigravity'),
    },
    params: _amiParamsView(),
    paramsFile: _AMI_PARAMS_FILE,
    paramsLoadError: _amiParamsLoadError,
    stats: Object.assign({}, st, {
      lastSignalAgoSec: ago(st.lastSignalAt),
      lastPollAgoSec: ago(st.lastPollAt),
      lastExecutionAgoSec: ago(st.lastExecutionAt),
    }),
    lastSignal: amiBridge.lastAflSignal || null,
    todaySignals: (amiBridge.signalHistory || []).length,
    symbolList: (typeof _dashSymAuto !== 'undefined') ? _dashSymAuto : null,
    bootAt: new Date(_bootAt).toISOString(),
  });
});

app.post('/api/amibroker/params', express.json(), (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ ok: false, error: 'local only - the network does not get to change how signals are traded' });
  }
  const body = req.body || {};
  const errors = [], changed = {};
  for (const [k, spec] of Object.entries(_AMI_PARAM_SPEC)) {
    if (!(k in body)) continue;
    const v = Number(body[k]);
    if (!Number.isFinite(v) || v < spec.min || v > spec.max) {
      errors.push(`${k} must be a number from ${spec.min} to ${spec.max}`); continue;
    }
    changed[k] = v;
  }
  for (const k of ['autoTrade', 'allowLive', 'enabled']) {
    if (k in body) errors.push(`${k} is not changed from here - set it in .env and restart`);
  }
  if (errors.length) return res.status(400).json({ ok: false, errors, params: _amiParamsView() });
  if (!Object.keys(changed).length) return res.status(400).json({ ok: false, errors: ['nothing to change'], params: _amiParamsView() });
  const next = Object.assign({}, _amiParamsSaved, changed);
  try {
    const fs = require('fs');
    fs.mkdirSync(require('path').dirname(_AMI_PARAMS_FILE), { recursive: true });
    const tmp = _AMI_PARAMS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));
    fs.renameSync(tmp, _AMI_PARAMS_FILE);
  } catch (e) {
    return res.status(500).json({ ok: false, errors: ['could not save: ' + e.message], params: _amiParamsView() });
  }
  for (const [k, v] of Object.entries(changed)) _AMI_PARAM_SPEC[k].set(v);
  _amiParamsSaved = next;
  console.log('[amibroker] params changed from dashboard:', JSON.stringify(changed));
  res.json({ ok: true, changed, params: _amiParamsView() });
});

/* reset one or all saved values back to .env / default */
app.post('/api/amibroker/params/reset', express.json(), (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ ok: false, error: 'local only' });
  }
  const fs = require('fs');
  for (const [k, spec] of Object.entries(_AMI_PARAM_SPEC)) {
    const envV = Number(process.env[spec.env]);
    spec.set(Number.isFinite(envV) && process.env[spec.env] ? envV : spec.def);
  }
  _amiParamsSaved = {};
  try { if (fs.existsSync(_AMI_PARAMS_FILE)) fs.unlinkSync(_AMI_PARAMS_FILE); } catch (e) {
    return res.status(500).json({ ok: false, error: 'values reset for now, but the saved file could not be removed: ' + e.message });
  }
  res.json({ ok: true, params: _amiParamsView() });
});

// ==================== HELPER FUNCTIONS ====================

// Live price cache
let _livePrice = 70000;
let _livePriceAt = 0;
let _yahooPrice = 0;
let _yahooPriceAt = 0;
let _yahooNiftyPrice = 0;
let _yahooNiftyPriceAt = 0;
const QUOTE_TIMEOUT_MS = Number(process.env.QUOTE_TIMEOUT_MS || 2500);
const MARKET_DATA_POLL_MS = Math.max(5000, Number(process.env.MARKET_DATA_POLL_MS || 15000));
const MARKET_DATA_SAMPLE_MAX = Math.max(60, Number(process.env.MARKET_DATA_SAMPLE_MAX || 500));
const _marketSamples = {
  SENSEX: [],
  NIFTY: [],
  BANKNIFTY: [],
};
const _marketPollState = {
  enabled: process.env.MARKET_DATA_POLL_ENABLED !== 'false',
  pollMs: MARKET_DATA_POLL_MS,
  lastRunAt: null,
  lastError: null,
  reads: 0,
};
// Only successful source observations enter this map. Startup defaults and a
// cached response are never a new observation, even if a page asks again.
const _indexObservations = new Map();
const _indexCandleHistory = {};
function _observeIndexQuote(inst, quote, source = DATA_SOURCE, receivedAt = Date.now()) {
  const price = dashboardData.number(quote && quote.price);
  if (!(price > 0)) return;
  let at = dashboardData.timestamp(quote.at || quote.timestamp) || receivedAt;
  // Dhan's single-index wrapper stamps a new Date even when _indexPrice read
  // its local cache. Preserve the cache's source receipt time on that path.
  if (source === DATA_SOURCE && live._quoteCache instanceof Map) {
    const cached = live._quoteCache.get(inst);
    if (cached && cached.price === price && dashboardData.timestamp(cached.at)) at = Math.min(at, cached.at);
  }
  _indexObservations.set(inst, { ...quote, price, at, timestampBasis: quote.timestampBasis || 'receipt', source: quote.source || source });
}

function _withTimeout(promise, ms, label = 'operation') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function _fetchYahooPrice() {
  if (Date.now() - _yahooPriceAt < 180000 && _yahooPrice > 0) return _yahooPrice;
  try {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    const q = await _withTimeout(yf.quote('^BSESN'), QUOTE_TIMEOUT_MS, 'Yahoo SENSEX quote');
    const p = q.regularMarketPrice || q.regularMarketPreviousClose || 0;
    if (p > 10000) { _yahooPrice = p; _yahooPriceAt = Date.now(); }
  } catch (_) { /* use cached */ }
  return _yahooPrice;
}

async function _fetchYahooNiftyPrice() {
  if (Date.now() - _yahooNiftyPriceAt < 180000 && _yahooNiftyPrice > 0) return _yahooNiftyPrice;
  try {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    const q = await _withTimeout(yf.quote('^NSEI'), QUOTE_TIMEOUT_MS, 'Yahoo NIFTY quote');
    const p = q.regularMarketPrice || q.regularMarketPreviousClose || 0;
    if (p > 10000) { _yahooNiftyPrice = p; _yahooNiftyPriceAt = Date.now(); }
  } catch (_) { /* use cached */ }
  return _yahooNiftyPrice;
}

// ==================== PER-STRIKE OPTION H/L HISTORY ====================
// Tracks LTP high/low history for each option contract (per inst, strike, CE/PE).
// Each breakthrough appends {t, p} — lets the dashboard show full session history.
const _optHL = { SENSEX: new Map(), NIFTY: new Map(), BANKNIFTY: new Map() };
let _optHLPurgeDate = '';

// High/Low TOUCH alerts — when a CALL/PUT LTP makes a NEW session high or low,
// we log a touch event (newest first). Drives a dashboard "X strike CE touched
// new HIGH/LOW" feed. Per-instrument, capped, purged on new day.
const _hlTouchAlerts = { SENSEX: [], NIFTY: [], BANKNIFTY: [] };
function _pushHlTouch(inst, strike, type, kind, price, prev, tier) {
  const arr = _hlTouchAlerts[inst]; if (!arr) return;
  const now = Date.now();
  arr.unshift({
    inst, strike, type, kind,            // kind: 'HIGH' | 'LOW'
    price: +Number(price).toFixed(2),
    prev:  +Number(prev || 0).toFixed(2),
    movePct: prev ? +(((price - prev) / prev) * 100).toFixed(2) : 0,
    // COND-2: the badge must state WHICH tier confirmed this — 'FEED_VALIDATED'
    // (next-poll) or 'EXCHANGE_RECONCILED' (candle). Never a bare "verified".
    tier: tier || null,
    time: _fmtHms(now), at: now
  });
  if (arr.length > 100) arr.length = 100;
}
function _purgeOptHLIfNewDay() {
  const today = _istDateStr();
  if (_optHLPurgeDate === today) return;
  _optHLPurgeDate = today;
  Object.values(_optHL).forEach(m => m.clear());
  Object.keys(_hlTouchAlerts).forEach(k => { _hlTouchAlerts[k] = []; });
  /* THE VERIFIER HOLDS ITS OWN RECORD, AND IT WAS NEVER CLEARED HERE.

     Measured 2026-08-13: clearing `_optHL` alone left hl-verify holding
     yesterday's extremes, so every price today was judged against yesterday's
     range. A strike trading below yesterday's high produced NO high candidate
     all day, and `_optHL.high` therefore never rose above the first tick —
     22 of 144 SENSEX strikes were reporting `ltp > high`, which cannot happen
     within one day. SENSEX 78,000 CE showed a high of 29.8 while trading at
     79.8, and a low of 3 that the page was not displaying at all.

     Two records with one lifetime and only one of them reset is the whole
     defect; they are reset together here so it cannot recur. */
  try { _hlVerifier.resetForNewDay(`IST day rollover to ${today}`); }
  catch (e) { console.error('[hl-verify] day reset failed:', e.message); }
}
function _optHLKey(strike, type) { return `${strike}_${type}`; }
function _fmtHms(ms) {
  return ms ? new Date(ms + 5.5*3600*1000).toISOString().slice(11, 19) : null;
}
function _toOptHLHistory(arr) {
  // Use `at` - the exact moment the new extreme was observed - so the timeline
  // shows the real break time (e.g. 12:04:37), not the rounded 1-min bucket start.
  return (arr || []).map(e => ({
    time: _fmtHms(e.at || e.t),
    price: +Number(e.p || 0).toFixed(2),
    ts: e.at || e.t,
    tier: e.tier || null            // COND-2: how this extreme was confirmed
  }));
}
function _toOptTickHistory(arr) {
  return (arr || []).map(e => ({
    time: _fmtHms(e.at || e.t),
    price: +Number(e.p || 0).toFixed(2),
    ts: e.at || e.t
  }));
}
// Option strike-history uses exact 1-minute buckets so the timeline matches
// chart candles more closely. Keep this separate from the broader spot H/L
// tracker, which still uses 5-minute buckets further below.
const _OPT_BUCKET_MS = 60 * 1000;
const _BUCKET_MS = 5 * 60 * 1000;
function _optBucketId(ms) { return Math.floor((ms + 5.5 * 3600 * 1000) / _OPT_BUCKET_MS); }
function _optBucketStartMs(id) { return id * _OPT_BUCKET_MS - 5.5 * 3600 * 1000; }
function _bucketId(ms) { return Math.floor((ms + 5.5 * 3600 * 1000) / _BUCKET_MS); }
function _bucketStartMs(id) { return id * _BUCKET_MS - 5.5 * 3600 * 1000; }

// ── Data Verification Engine for option H/L (hl-verify.js) ──────────────────
// Approval: docs/APPROVAL-HL-VERIFY-WIRING.md, policy R1. This path is REST-poll
// fed (no WS exchange timestamp reachable here — approval §0), so staleness/skew
// rules are disabled by construction (Infinity), NOT faked. A new extreme is
// held for one confirming poll before it is saved/notified; a torn single print
// is rejected and audited. The candle-reconcile task below confirms late
// extremes via the SAME verifier (EXCHANGE_RECONCILED tier).
const { HLVerifier } = require('./hl-verify');
/* ONE resolver for "what were this leg's high and low, and how sure are we?" —
   six paths used to write that record and none of them recorded which one had. */
const hlResolve = require('./hl-resolve');
const _hlVerifier = new HLVerifier({
  staleMs: Infinity, skewMs: Infinity,     // no exchange ts on the REST path (approval §0)
  confirmTimeoutMs: 90_000,                // polls are seconds apart; give the candle tier a window
});

/* First finite number among the candidates, or null.
 *
 * Added 2026-09-02. `_updateOptHL` guards its OI write with
 * `if (Number.isFinite(Number(oi)))` so that an unknown OI leaves the stored
 * value alone — but every caller wrote `Number(leg.oi || 0)`, which is finite
 * whether or not the feed supplied anything. The guard was correct and every
 * caller disarmed it, so an absent OI was stored as 0 and reached the Buy Low
 * page as "no open interest" on all 72 rows, while the OI analysis on the same
 * rows showed millions. Absent has to stay absent all the way in. */
const _numOrNull = (...vals) => {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

/* Format a number for display WITHOUT resurrecting the zero.
 *
 * `+Number(x || 0).toFixed(2)` appears all over this file and it is the same
 * defect wearing a formatter: it turns an absent value into "0.00", which reads as
 * a measurement. `_fx` returns null for null and a fixed-precision number
 * otherwise, so a page can render an em dash. Every consumer in public/ already
 * tests `!= null`. */
const _fx = (v, dp = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)))
  ? null : +Number(v).toFixed(dp);

const _offTick = { n: 0, last: null };
const _untraded = { n: 0, last: null };
function _updateOptHL(inst, strike, type, ltp, quoteHigh = 0, quoteLow = 0, oi = null, changeOI = null, meta = null) {
  // Before 09:15 the feed may still carry the previous session's option OHLC.
  // Today's candle reconciliation handles historical/after-close values.
  if (!getMarketSession().inMarketHours) return;
  const last = Number(ltp || 0);
  // Chain OHLC has no event timestamp and can temporarily contain yesterday's
  // values. LTP gives immediate updates; one-minute candles provide exact H/L.
  if (last <= 0 || !isFinite(last)) return;
  /* NO TRADE TODAY, NO PRICE TODAY (see the note above this function).
     A leg whose session volume is a known zero is carrying a price from some
     earlier day. Writing it here would make it a candle, then a session low, then
     a row in the archive - a measurement of something that did not happen.
     Null volume is not zero volume: an unknown must not refuse a real print. */
  const _vol = meta && meta.volume;
  if (_vol !== null && _vol !== undefined && Number.isFinite(Number(_vol)) && Number(_vol) === 0) {
    _untraded.n++; _untraded.last = { inst, strike, type, price: last, at: Date.now() };
    if (_untraded.n <= 10) console.warn(`[hl] untraded leg refused: ${inst} ${strike}${type} carries ${last} on zero volume`);
    return;
  }
  /* TICK VALIDITY (docs/150 #3). Index options trade in 0.05 steps. A price that
     is not on the tick did not trade on the exchange — docs/143 measured 76 of
     102 invented prices off the tick against 0.27% of real bars. Such a print
     is counted and refused here, before it can become a candle or a low. The
     0.27% of genuine bars that land off-tick are rounding artefacts of the
     vendor's floats, so the check tolerates 0.004 rupee. */
  if (Math.abs(Math.round(last * 100) % 5) > 0 && Math.abs(last * 20 - Math.round(last * 20)) > 0.08) {
    _offTick.n++; _offTick.last = { inst, strike, type, price: last, at: Date.now() };
    if (_offTick.n <= 20) console.warn(`[hl] off-tick price refused: ${inst} ${strike}${type} ${last}`);
    return;
  }
  _recordOptCandle(inst, strike, type, last, Date.now());   // persistent 1-min premium candles
  const observedHigh = last;
  const observedLow = last;
  _purgeOptHLIfNewDay();
  const store = _optHL[inst];
  if (!store) return;
  const today = _istDateStr();
  const key = _optHLKey(strike, type);
  const now = Date.now();
  const bid = _optBucketId(now);
  let rec = store.get(key);
  if (!rec || rec.date !== today) {
    rec = { date: today, high: observedHigh, highAt: now, low: observedLow, lowAt: now,
            highPath: [], lowPath: [], tickPath: [] };
    if (Number.isFinite(Number(oi))) rec.oi = Number(oi);
    if (Number.isFinite(Number(changeOI))) rec.changeOI = Number(changeOI);
    if (meta && Number.isFinite(Number(meta.bid))) rec.bid = Number(meta.bid);
    if (meta && Number.isFinite(Number(meta.ask))) rec.ask = Number(meta.ask);
    if (meta && Number.isFinite(Number(meta.volume))) rec.volume = Number(meta.volume);
    rec.quoteAt = now;
    if (last > 0 && isFinite(last)) rec.tickPath.push({ t: now, at: now, p: last });
    store.set(key, rec);
    /* SEED THE VERIFIER WITH THE SAME FIRST OBSERVATION.
     *
     * Measured 2026-09-11, and caught by the hl-resolve ratchet rather than by
     * reading code: 23 SENSEX legs persisted with high BELOW low, which ticks
     * cannot produce. 22 of the 23 were PE. The pattern was exact —
     *
     *   SENSEX 70000 PE   low 16.00 at 11:44:56   high 15.45 at 11:59:56
     *
     * — every low stamped at the FIRST poll after the 11:39 restart, every high
     * later and lower.
     *
     * The record is created here with high = low = the first price. The verifier
     * is a SEPARATE owner of the same truth and was not told. Holding older,
     * lower state from a restore, it then confirmed a "HIGH" that was below this
     * record's low, and the write above put it straight into `rec.high`.
     *
     * hl-verify's COND-1 says it is "the single gate for H/L truth". That holds
     * only if it is told when a record begins. `seed()` never narrows — it takes
     * the union — so this cannot discard anything the verifier already knew; it
     * only stops the two owners starting a day disagreeing.
     *
     * The IMPOSSIBLE rows already on disk are NOT repaired here. They are the
     * evidence, and hl-resolve reports them as IMPOSSIBLE rather than swapping
     * them into something that looks trustworthy. */
    if (last > 0 && isFinite(last)) {
      const r = _hlVerifier.seed(`${inst}:${strike}${type}`,
        { high: observedHigh, low: observedLow, highAt: now, lowAt: now });
      if (!r.ok) console.warn(`[hl] verifier seed refused for ${inst} ${strike}${type}: ${r.reason}`);
    }
    return;
  }
  if (Number.isFinite(Number(oi))) rec.oi = Number(oi);
  if (Number.isFinite(Number(changeOI))) rec.changeOI = Number(changeOI);
  if (meta && Number.isFinite(Number(meta.bid))) rec.bid = Number(meta.bid);
  if (meta && Number.isFinite(Number(meta.ask))) rec.ask = Number(meta.ask);
  if (meta && Number.isFinite(Number(meta.volume))) rec.volume = Number(meta.volume);
  rec.quoteAt = now;

  // R1: route the observation through the verifier. rec.high/low update ONLY on
  // a confirmed extreme — never on the raw observation. A new candidate waits
  // one poll; a torn print is rejected and audited (docs/APPROVAL-HL-VERIFY-WIRING.md).
  const prevHigh = rec.high, prevLow = rec.low;
  const _hlKey = inst + ':' + strike + type;
  const _hlRes = _hlVerifier.ingest(_hlKey, { price: observedHigh, exchTs: now, recvTs: now, source: 'rest' });
  const c = _hlRes.confirmed;
  if (c && !c.rejected) {
    if (c.kind === 'HIGH') { rec.high = c.price; rec.highAt = now; _pushHlTouch(inst, strike, type, 'HIGH', c.price, prevHigh, c.tier); }
    else                   { rec.low  = c.price; rec.lowAt  = now; _pushHlTouch(inst, strike, type, 'LOW',  c.price, prevLow,  c.tier); }
  }
  const newHigh = !!(c && !c.rejected && c.kind === 'HIGH');
  const newLow  = !!(c && !c.rejected && c.kind === 'LOW');

  // Record every genuine new extreme with exact timestamp — no bucket dedup.
  // NOTE (R1): the confirmed extreme is `c.price` (the candidate from a prior
  // poll), NOT this poll's `observedHigh`. Recording the raw observation here
  // would log the confirming price instead of the confirmed one.
  if (newHigh) {
    // COND-2: carry the confirming tier onto the record so the timeline can badge
    // HOW each extreme was validated (FEED_VALIDATED next-poll / EXCHANGE_RECONCILED
    // candle) — never a bare "verified". Old/merged entries lack it → no badge.
    rec.highPath.push({ t: now, at: now, p: c.price, tier: c.tier || null });
    if (rec.highPath.length > 200) rec.highPath.shift();
  }
  if (newLow) {
    rec.lowPath.push({ t: now, at: now, p: c.price, tier: c.tier || null });
    if (rec.lowPath.length > 200) rec.lowPath.shift();
  }
  if (last > 0 && isFinite(last)) {
    const tail = rec.tickPath[rec.tickPath.length - 1];
    if (!tail || Math.abs(Number(tail.p || 0) - last) >= 0.01) {
      rec.tickPath.push({ t: now, at: now, p: last });
      if (rec.tickPath.length > 500) rec.tickPath.shift();
    }
  }
  // Persist option-strike record to Redis on any new extreme (fire-and-forget) so
  // the H/L timeline survives a restart/crash — mirrors the spot-H/L persistence.
  if (newHigh || newLow) redisStore.saveOptHL(inst, strike, type, rec).catch(() => {});
}
function _getOptHL(inst, strike, type) {
  return _optHL[inst]?.get(_optHLKey(strike, type)) || null;
}

// ── DATE-WISE H/L ARCHIVE ────────────────────────────────────────────────────
// Redis holds only "today". This writes each day's full option-H/L map to
// data/opthl/<date>.json so the high/low record is retained PER DATE and
// survives restarts. Saved regularly (every 60s) + keeps the last ~120 days.
const _optHLDir = require('path').join(__dirname, 'data', 'opthl');
function _persistOptHLDay() {
  try {
    const fs2 = require('fs'), path2 = require('path');
    const date = _istDateStr();
    const out = { date, savedAt: new Date().toISOString(), strikes: {} };
    let count = 0;
    for (const inst of Object.keys(_optHL)) {
      const m = _optHL[inst];
      if (!m || !m.size) continue;
      const recs = {};
      for (const [key, rec] of m.entries()) {
        if (!rec || rec.date !== date) continue;
        /* `Number(rec.high || 0)` wrote 0 for a leg that was never observed, and
           on an option 0 is a PRICE with a meaning — "it expired worthless". A
           leg nobody saw and a leg that went to zero are different facts and this
           file is what every historical claim is read from. Measured 2026-09-11
           across 47 files / 25,710 legs: the `|| 0` never actually fired, so no
           row on disk is corrupt from it. It is closed as a hazard, not as a
           repair — and nothing is back-filled, because there is nothing to fix. */
        const h = hlResolve.num(rec.high), l = hlResolve.num(rec.low);
        recs[key] = {
          high: h === null ? null : +h.toFixed(2), highAt: rec.highAt,
          low: l === null ? null : +l.toFixed(2), lowAt: rec.lowAt,
          /* The tier the archive used to throw away. hl-verify COND-2 requires a
             reader to be able to say WHICH honesty tier a number came from, and
             with four fields persisted that was impossible downstream. */
          tier: hlResolve.resolve({ record: rec }).tier,
        };
        count++;
      }
      if (Object.keys(recs).length) out.strikes[inst] = recs;
    }
    if (!count) return false;
    fs2.mkdirSync(_optHLDir, { recursive: true });
    fs2.writeFileSync(path2.join(_optHLDir, `${date}.json`), JSON.stringify(out));
    // Same policy as opt-candles above. 27 files against a cap of 120 today, so
    // this one was not close to firing — which is exactly why it would have been
    // the one nobody noticed. See docs/089 §0b.
    const r = enforceRetention({ dir: _optHLDir, cap: 120, log: console });
    if (r.refused) console.warn(`[opthl] ${r.reason}`);
    return true;
  } catch (e) {
    console.error('[opthl] persist failed:', e.message);
    return false;
  }
}
// Regular save — every 60s writes today's records if any exist (captures the
// post-close final state too, since _updateOptHL only mutates during hours).
setInterval(() => { _persistOptHLDay(); _runSharedTicks(); }, 60 * 1000);   // + the shared minute tick (top of file)

// ── PERSISTENT OPTION-PREMIUM 1-MIN CANDLE RECORDER ──────────────────────────
// The Upstox feed serves NO option intraday history, so we build & SAVE 1-min
// OHLC of every watched strike's premium live during market hours. Persisted to
// data/opt-candles/<date>.json so the strike chart has multi-day history that
// survives restarts. Key = "INST|strike|TYPE"; bar = [minuteMs, o, h, l, c].
const _optCandDir = require('path').join(__dirname, 'data', 'opt-candles');
/* T78 (docs/198 §60): every route whose signal reads _optHL / opt-candles says so — these are REST chain SAMPLES. */
const _BARS_WHY_OPT = 'index-option prices from REST chain polls (data/opt-candles, session H/L tracker) — sampled, not every trade; official 1-min can differ (Phase 2 10-12: OHLC match 0-0.6 %)';
const _optMin = new Map();                 // key → { day, bars: Map(minMs → [o,h,l,c]) }
/* NO PER-LEG SPIKE FILTER HERE — deliberately. (2026-09-14)
 *
 * One was added and removed the same day. It dropped any price far from both
 * neighbours while they agreed, and measured against the archive that also
 * deleted REAL moves: 69 expiry-day bars in the final ten minutes where CE and
 * PE moved in OPPOSITE directions — a genuine spot whipsaw, e.g. SENSEX 77800 CE
 * 158.90 → 81.85 → 165.35 while 77900 PE went 11.10 → 39.40 → 7.85.
 *
 * The 5.00 spikes were not a feed fault to be filtered. They were INVENTED:
 * `/api/options/analytics` fell back to option-analyzer's simulated chain
 * (`Math.max(5, … Math.random() …)`) and wrote it into this tracker. That write
 * is now cut at the source (`_withLegHistory(..., { write: false })`), so the
 * candle records what the real chain poll saw, unfiltered. */
function _recordOptCandle(inst, strike, type, ltp, now) {
  const day = _istDateStr();
  const key = `${inst}|${strike}|${type}`;
  const min = Math.floor(now / 60000) * 60000;
  let d = _optMin.get(key);
  if (!d || d.day !== day) { d = { day, bars: new Map() }; _optMin.set(key, d); }
  const b = d.bars.get(min);
  if (!b) d.bars.set(min, [ltp, ltp, ltp, ltp]);
  else { if (ltp > b[1]) b[1] = ltp; if (ltp < b[2]) b[2] = ltp; b[3] = ltp; }
  _noteOptMinute(inst, day, min);
}
/* T79: which minutes of today have a recorded bar, per index (any strike) — /api/feed/index-chains candleCoverage */
const _optMinCover = new Map();            // inst → { day, mins: Set(minuteMs) }
function _noteOptMinute(inst, day, min) {
  let c = _optMinCover.get(inst);
  if (!c || c.day !== day) { c = { day, mins: new Set() }; _optMinCover.set(inst, c); }
  c.mins.add(min);
}
function _persistOptCandles() {
  try {
    const fs2 = require('fs'), path2 = require('path'), day = _istDateStr();
    const series = {};
    for (const [key, d] of _optMin.entries()) {
      if (!d || d.day !== day || !d.bars.size) continue;
      series[key] = [...d.bars.entries()].sort((a, b) => a[0] - b[0]).map(([m, o]) => [m, +o[0].toFixed(2), +o[1].toFixed(2), +o[2].toFixed(2), +o[3].toFixed(2)]);
    }
    if (!Object.keys(series).length) return;
    fs2.mkdirSync(_optCandDir, { recursive: true });
    fs2.writeFileSync(path2.join(_optCandDir, `${day}.json`), JSON.stringify({ date: day, savedAt: Date.now(), series }));
    /* RETENTION IS A POLICY, NOT A LOOP.  (2026-08-08, docs/089 §0b)

       This was:
         while (files.length > 40) { try { fs2.unlinkSync(…files.shift()); } catch (_) {} }

       Proven against the shipped line in test/retention.test.js §1: 45 files in,
       40 out — five days of intraday option chain unlinked, with no log. Price
       history can be re-bought from the broker; an option chain at 11:00 on a
       particular Tuesday cannot be bought back at any price.

       The archive held 19 files on the day this changed. Headroom was 21 trading
       days; the earliest deletion would have been 2026-09-07.

       enforceRetention reported the pressure and refused (2026-08-08 → 2026-10-09).

       PHASE 0 (2026-10-09): opt-candles no longer goes through retention.js at
       all, so ARCHIVE_ALLOW_DELETE can never reach it. Days beyond the newest 40
       are MOVED to market-data/opt-candles-archive/<YYYY-MM>/<date>.json.gz by
       opt-candles-archive.js (gzip, re-read, SHA-1 round-trip verified before the
       original is released) — see _archiveOptCandlesTick below. Nothing here
       writes or removes anything but today's file. */
  } catch (e) {
    /* The outer catch was `catch (_) {}`. Removing the deletion without removing
       the silence would leave the archive safe and every failure invisible. */
    console.error('[opt-candles] persist failed:', e.message);
  }
}
// ── RESTORE TODAY'S BARS AT BOOT ────────────────────────────────────────────
// `_optMin` lives in memory, so every restart used to discard the bars recorded
// so far that day. Measured 2026-07-28 across twelve archived sessions: only one
// began at 09:15 — the rest started at 11:28, 12:02, 13:36, 14:20, 15:01, because
// that is when the process last came up. The morning was gone from the record.
//
// That silently invalidates anything computed from the session open: a hero-zero
// base rate built on those files would be measuring "bought at 2pm", not
// "bought at the open", and would read as a real number.
//
// This is the exact inverse of _persistOptCandles: bars already on disk for TODAY
// are read back so the session continues instead of restarting. Older days are
// untouched — they are already whole files.
function _restoreOptCandles() {
  const day = _istDateStr();
  let keys = 0, bars = 0, restoredHL = 0;
  try {
    const file = require('path').join(_optCandDir, `${day}.json`);
    if (!require('fs').existsSync(file)) return;
    const doc = require('./safe-write.js').readJsonSync(file, { fallback: null });
    if (!doc || doc.date !== day || !doc.series) return;
    for (const [key, rows] of Object.entries(doc.series)) {
      if (!Array.isArray(rows) || !rows.length) continue;
      const m = new Map();
      for (const r of rows) {
        // [minuteMs, o, h, l, c] — anything malformed is skipped, never patched
        if (!Array.isArray(r) || r.length < 5) continue;
        if (![r[0], r[1], r[2], r[3], r[4]].every(Number.isFinite)) continue;
        m.set(r[0], [r[1], r[2], r[3], r[4]]);
        _noteOptMinute(String(key).split('|')[0], day, r[0]);
        bars++;
      }
      if (m.size) { _optMin.set(key, { day, bars: m }); keys++; }

      /* Restore the SESSION HIGH/LOW too, not just the candles.
       *
       * Until 2026-09-03 this loop rebuilt `_optMin` and left `_optHL` empty, so
       * after any restart the chart showed the whole day while the Buy Low page
       * showed only the range seen SINCE the restart. Measured immediately after
       * a restart today: 58 low and 55 high disagreements against these same
       * candles across 128 strikes, and 8 strikes reporting low > high — which is
       * impossible from ticks alone and is what a half-restored record looks like.
       *
       * The extremes come from the candles' own h/l, which is the same data the
       * verification endpoint compares against, so the two cannot drift apart. */
      const parts = String(key).split('|');           // INST|STRIKE|TYPE
      if (parts.length === 3 && _optHL[parts[0]] instanceof Map) {
        let hi = -Infinity, lo = Infinity, hiAt = 0, loAt = 0, lastP = null, lastT = 0;
        for (const [t, b] of m) {
          if (b[1] > hi) { hi = b[1]; hiAt = t; }
          if (b[2] < lo) { lo = b[2]; loAt = t; }
          if (t >= lastT) { lastT = t; lastP = b[3]; }
        }
        if (Number.isFinite(hi) && Number.isFinite(lo) && hi >= lo) {
          const hlKey = _optHLKey(parts[1], parts[2]);
          const prev = _optHL[parts[0]].get(hlKey);
          /* Never narrow a record that is already wider — a restore must only
             ever ADD what was lost. */
          _optHL[parts[0]].set(hlKey, {
            date: day,
            high: prev && prev.date === day ? Math.max(prev.high, hi) : hi,
            low: prev && prev.date === day ? Math.min(prev.low, lo) : lo,
            highAt: hiAt, lowAt: loAt,
            highPath: (prev && prev.date === day && prev.highPath) || [],
            lowPath: (prev && prev.date === day && prev.lowPath) || [],
            tickPath: (prev && prev.date === day && prev.tickPath && prev.tickPath.length)
              ? prev.tickPath
              : (lastP != null ? [{ t: lastT, at: lastT, p: lastP }] : []),
            restoredFromCandles: true,
          });
          /* Seed the VERIFIER too. rec.high/low only ever move on a confirmed
             extreme, so a restored store with an empty verifier is thrown away
             on the first live tick — the restore would have looked like it
             worked and changed nothing. */
          try { _hlVerifier.seed(`${parts[0]}:${parts[1]}${parts[2]}`, { high: hi, low: lo, highAt: hiAt, lowAt: loAt }); }
          catch (e) { console.warn(`[opt-hl] verifier seed failed for ${key}: ${e.message}`); }
          restoredHL++;
        }
      }
    }
    if (keys) console.log(`[opt-candles] restored ${bars} bars across ${keys} strikes from ${day} — the session continues instead of restarting`);
    if (restoredHL) console.log(`[opt-hl] rebuilt session high/low for ${restoredHL} strikes from the candles — a restart no longer narrows the day's range`);
  } catch (e) {
    // A torn file must not stop the boot; it means today starts fresh, and saying
    // so is the point — silence here is what hid the missing mornings.
    console.warn(`[opt-candles] could not restore ${day}: ${e.message} — today's bars start from now`);
  }
}
_restoreOptCandles();

setInterval(_persistOptCandles, 60 * 1000);
/* PHASE 0 (2026-10-09) — the 40-file cap is a MOVE into a gzip archive, never a
   delete (opt-candles-archive.js). Runs OUTSIDE 09:00-15:45 IST only, so a
   multi-megabyte gzip never blocks the event loop during the session, and at
   most once per IST day. Today's file is never a candidate. */
let _optArchiveDay = null;
function _archiveOptCandlesTick() {
  try {
    const ist = new Date(Date.now() + 330 * 60000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins >= 9 * 60 && mins <= 15 * 60 + 45) return;
    const day = ist.toISOString().slice(0, 10);
    if (_optArchiveDay === day) return;
    _optArchiveDay = day;
    const r = require('./opt-candles-archive.js').archive({ dir: _optCandDir, log: console });
    if (r.errors.length) console.error(`[opt-candles-archive] ${r.errors.length} file(s) NOT moved — originals kept: ${r.errors.map((e) => `${e.file}: ${e.reason}`).join('; ')}`);
    else console.log(`[opt-candles-archive] checked: ${r.before} → ${r.after} day files in data/opt-candles (keep ${r.keep}); moved ${r.moved.length}`);
  } catch (e) { console.error('[opt-candles-archive] tick failed:', e.message); }
}
setTimeout(_archiveOptCandlesTick, 90 * 1000);
_onSharedTick('opt-candles-archive', 10 * 60 * 1000, _archiveOptCandlesTick);
/* PHASE 0 (2026-10-09) — DAILY IV SNAPSHOT at 15:15 IST on trading days
   (iv-snapshot.js → data/iv-history/iv_history.jsonl, one row per date+underlying,
   null never 0). In-server because the server is the process the launcher and the
   watchdog keep alive through the session; the job itself reads only FILES, so a
   server that comes up after 15:15 still records the day, and `node iv-snapshot.js
   --day YYYY-MM-DD` rebuilds any day the files still hold. Once per IST day. */
let _ivSnapDay = null;
function _ivSnapshotTick() {
  try {
    const ivs = require('./iv-snapshot.js');
    const d = ivs.due();
    if (!d.due || _ivSnapDay === d.day) return;
    _ivSnapDay = d.day;
    ivs.runForDay(d.day, { trigger: 'server-15:15', log: console });
  } catch (e) { console.error('[iv-snapshot] tick failed:', e.message); }
}
_onSharedTick('iv-snapshot', 60 * 1000, _ivSnapshotTick);
// Load a strike's saved 1-min bars across the last N days (persisted files) +
// today's in-memory bars → merged {timestamp,open,high,low,close} for aggregate().
function _loadOptCandles(inst, strike, type, days = 7) {
  const key = `${inst}|${strike}|${type}`;
  const oneMin = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
  const push = rows => { for (const r of rows) { oneMin.timestamp.push(Math.floor(r[0] / 1000)); oneMin.open.push(r[1]); oneMin.high.push(r[2]); oneMin.low.push(r[3]); oneMin.close.push(r[4]); oneMin.volume.push(0); } };
  try {
    const fs2 = require('fs'), path2 = require('path'), today = _istDateStr();
    if (fs2.existsSync(_optCandDir)) {
      const files = fs2.readdirSync(_optCandDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(-days);
      for (const f of files) {
        if (f.slice(0, 10) === today) continue;                        // today comes from memory (fresher)
        try { const j = require('./safe-write').readJsonSync(path2.join(_optCandDir, f), { fallback: null }); if (j && j.series && j.series[key]) push(j.series[key]); } catch (e) { _noteCatch('opt-cand-file-read', e); }
      }
    }
  } catch (e) { _noteCatch('opt-candles-dir-unreadable', e); }   // absent dir never throws (existsSync); this is UNREADABLE
  const d = _optMin.get(key);                                          // today's live bars
  if (d && d.day === _istDateStr() && d.bars.size) push([...d.bars.entries()].sort((a, b) => a[0] - b[0]).map(([m, o]) => [m, o[0], o[1], o[2], o[3]]));
  return oneMin;
}

// Auto-consolidate AmiBroker signals into the single data/ami-signals-all.json
// every 10 min (covers EOD) + once on boot. No-op/empty file when no signals.
if (AMI.enabled) {
  try { _consolidateAmiSignals(); } catch (e) { _noteCatch('ami-consolidate', e); }
  setInterval(() => { try { _consolidateAmiSignals(); } catch (e) { _noteCatch('ami-consolidate', e); } }, 10 * 60 * 1000);
}

// ── OI SNAPSHOT RECORDER — per-minute per-strike CE/PE OI, for the OI-change
//    time-slider (Sensibull-style "Last 5/10/15 min · 1/2/3 Hr · Full Day"). ──
const _oiSnaps = { NIFTY: [], SENSEX: [], BANKNIFTY: [] };
let _oiSnapDay = '';
async function _recordOiSnap(inst) {
  try {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const today = _istDateStr();
    if (_oiSnapDay !== today) { _oiSnapDay = today; _oiSnaps.NIFTY = []; _oiSnaps.SENSEX = []; _oiSnaps.BANKNIFTY = []; }
    const byStrike = {};
    // cl/pl = CE/PE premium (LTP) so the buildup detector can tell long-buildup
    // (OI↑ + premium↑) from writing (OI↑ + premium↓) on intraday windows.
    for (const s of (chain.strikes || [])) byStrike[s.strike] = {
      ce: Number(s.ce?.oi || 0), pe: Number(s.pe?.oi || 0),
      cl: Number(s.ce?.ltp || 0), pl: Number(s.pe?.ltp || 0)
    };
    const arr = _oiSnaps[inst] || (_oiSnaps[inst] = []);
    arr.push({ t: Date.now(), atm: Number(chain.atmStrike) || 0, spot: Number(spot) || 0, byStrike });
    if (arr.length > 450) arr.shift();   // ~7.5 hrs of 1-min snapshots
  } catch (e) { _noteCatch('oi-snap-tick', e); }
}
setInterval(() => { if (getMarketSession().inMarketHours) ['NIFTY', 'SENSEX', 'BANKNIFTY'].forEach(i => _recordOiSnap(i)); }, 60 * 1000);
setTimeout(() => { if (getMarketSession().inMarketHours) ['NIFTY', 'SENSEX', 'BANKNIFTY'].forEach(i => _recordOiSnap(i)); }, 8000); // baseline on boot

// OI change over a window. ?inst=NIFTY&window=full|5|10|15|30|60|120|180 (minutes).
// Falls back to the chain's day-change (vs prev close) until snapshots accrue.
app.get('/api/oi-change', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const win = String(req.query.window || 'full').toLowerCase();
    const arr = _oiSnaps[inst] || [];
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const atm = Number(chain.atmStrike) || 0;
    /* T75 (S2 T113): a value the chain lacks stays null — `Number(x || 0)` sent it to the
       page as a real-looking 0. Numbers stay numbers. */
    const cur = {};
    for (const s of (chain.strikes || [])) cur[s.strike] = {
      ce: _numOrNull(s.ce?.oi), pe: _numOrNull(s.pe?.oi),
      dCe: _numOrNull(s.ce?.changeOI), dPe: _numOrNull(s.pe?.changeOI),
      vCe: _numOrNull(s.ce?.volume), vPe: _numOrNull(s.pe?.volume),
    };
    const sub = (a, b) => (a === null || b === null || b === undefined) ? null : a - b;
    const chainAt = _chainArrivedAt(inst, chain);
    // Full Day = the chain's day-change (vs prev close), always available → base stays
    // null so the per-strike fallback (dCe/dPe) is used. Short windows = snapshot diff.
    let base = null;
    if (win !== 'full') { const mins = parseInt(win) || 0, target = Date.now() - mins * 60000;
      for (let i = arr.length - 1; i >= 0; i--) { if (arr[i].t <= target) { base = arr[i]; break; } }
      if (!base) base = arr[0] || null; }
    const strikes = Object.keys(cur).map(Number).sort((a, b) => a - b).map(k => {
      const c = cur[k], b = base && base.byStrike[k];
      return b
        ? { strike: k, ce: { changeOI: sub(c.ce, b.ce), oi: c.ce, volume: c.vCe }, pe: { changeOI: sub(c.pe, b.pe), oi: c.pe, volume: c.vPe } }
        : { strike: k, ce: { changeOI: c.dCe, oi: c.ce, volume: c.vCe }, pe: { changeOI: c.dPe, oi: c.pe, volume: c.vPe }, fallback: true };
    });
    /* T177: expiry = the Dhan chain these strikes came from (contract-name names every leg) */
    res.json({ instrument: inst, atmStrike: atm, spotPrice: spot, expiry: chain.expiry || null, window: win, snapshots: arr.length,
      chainAt, chainAgeSec: chainAt === null ? null : Math.round((Date.now() - chainAt) / 100) / 10,
      baselineAt: base ? new Date(base.t + 5.5 * 3600e3).toISOString().slice(11, 16) : null,
      baselineSpot: base ? base.spot : null, strikes });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── OI BUILDUP SIGNALS ───────────────────────────────────────────────────────
// Where is OI building up (++++) at a strike, and is it a BUY-side (bullish) or
// SELL-side (bearish) buildup? Reuses the same per-minute snapshots as /api/oi-change.
//   CE OI↑ + premium↑ = Call Long Buildup  → bullish (BUY)
//   CE OI↑ + premium↓ = Call Writing       → bearish (resistance / SELL)
//   PE OI↑ + premium↓ = Put Writing        → bullish (support / BUY)
//   PE OI↑ + premium↑ = Put Long Buildup   → bearish (SELL)
// Full-day (no intraday snapshot) → premium unknown → writer logic (CE↑=bearish, PE↑=bullish).
//   ?inst=NIFTY&window=full|5|10|15|30|60|120|180&top=6
app.get('/api/oi-signals', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const win  = String(req.query.window || 'full').toLowerCase();
    const topN = Math.max(3, Math.min(15, parseInt(req.query.top, 10) || 6));
    const arr  = _oiSnaps[inst] || [];
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const atm  = Number(chain.atmStrike) || 0;

    /* T75: absent OI / OI change stay null (they used to become 0). LTP keeps its old
       treatment — the premium-change test below reads a 0 LTP as "no premium". */
    const cur = {};
    for (const s of (chain.strikes || [])) cur[s.strike] = {
      ce: _numOrNull(s.ce?.oi), pe: _numOrNull(s.pe?.oi),
      dCe: _numOrNull(s.ce?.changeOI), dPe: _numOrNull(s.pe?.changeOI),
      cl: Number(s.ce?.ltp || 0), pl: Number(s.pe?.ltp || 0),
    };
    const chainAt = _chainArrivedAt(inst, chain);
    const subN = (a, b) => (a === null || b === null || b === undefined) ? null : a - b;

    let base = null;
    if (win !== 'full') { const mins = parseInt(win) || 0, target = Date.now() - mins * 60000;
      for (let i = arr.length - 1; i >= 0; i--) { if (arr[i].t <= target) { base = arr[i]; break; } }
      if (!base) base = arr[0] || null; }
    const spotMove = base ? +(spot - (base.spot || spot)).toFixed(2) : null;

    // Classify ONE leg's buildup (only fires on OI increase — "OI ++++").
    const classify = (strike, type, oiChg, pxChg) => {
      if (!(oiChg > 0)) return null;                 // only OI buildup
      const known = pxChg != null;
      let buildup, dir, action;
      if (type === 'CE') {
        if (known && pxChg > 0) { buildup = 'Call Long Buildup'; dir = 1;  action = `BUY ${strike} CE (fresh longs)`; }
        else                    { buildup = 'Call Writing';      dir = -1; action = `Resistance ${strike} · BUY ${atm} PE / SELL ${strike} CE`; }
      } else {
        if (known && pxChg > 0) { buildup = 'Put Long Buildup';  dir = -1; action = `BUY ${strike} PE (fresh longs)`; }
        else                    { buildup = 'Put Writing';       dir = 1;  action = `Support ${strike} · BUY ${atm} CE / SELL ${strike} PE`; }
      }
      return { strike, type, oiChg: Math.round(oiChg), pxChg: known ? +pxChg.toFixed(2) : null,
               buildup, dir, strength: Math.abs(oiChg),
               moneyness: strike < atm ? 'ITM/below' : strike > atm ? 'OTM/above' : 'ATM', action };
    };

    let totCe = 0, totPe = 0;
    const buy = [], sell = [];
    for (const k of Object.keys(cur).map(Number).sort((a, b) => a - b)) {
      const c = cur[k], b = base && base.byStrike[k];
      const ceChg = b ? subN(c.ce, b.ce) : c.dCe;
      const peChg = b ? subN(c.pe, b.pe) : c.dPe;
      const cePx  = (b && b.cl != null && c.cl) ? c.cl - b.cl : null;
      const pePx  = (b && b.pl != null && c.pl) ? c.pl - b.pl : null;
      if (ceChg !== null) totCe += ceChg;
      if (peChg !== null) totPe += peChg;
      for (const lg of [classify(k, 'CE', ceChg, cePx), classify(k, 'PE', peChg, pePx)]) {
        if (lg) (lg.dir > 0 ? buy : sell).push(lg);
      }
    }
    // threshold: drop noise below 12% of the strongest buildup
    const maxStr = Math.max(1, ...buy.concat(sell).map(s => s.strength));
    const minStr = maxStr * 0.12;
    const flt = a => a.filter(s => s.strength >= minStr).sort((x, y) => y.strength - x.strength).slice(0, topN);
    const buyTop = flt(buy), sellTop = flt(sell);

    // net bias — more put writing = bullish; refined by spot move
    const net = totPe - totCe;
    let bias = 'NEUTRAL', label = 'balanced OI flow';
    const thr = Math.max(maxStr * 0.3, 1);
    if (net > thr)  { bias = 'BULLISH'; label = 'Put writing dominant — support building'; }
    else if (net < -thr) { bias = 'BEARISH'; label = 'Call writing dominant — resistance building'; }
    if (spotMove != null && Math.abs(spotMove) > (spot * 0.0008)) {
      if (bias === 'BEARISH' && spotMove < 0) label += ' · price down = short buildup confirmed';
      if (bias === 'BULLISH' && spotMove > 0) label += ' · price up = long buildup confirmed';
    }

    res.json({
      ok: true, instrument: inst, window: win, atmStrike: atm, spotPrice: spot, expiry: chain.expiry || null,   // T177
      chainAt, chainAgeSec: chainAt === null ? null : Math.round((Date.now() - chainAt) / 100) / 10,
      snapshots: arr.length, baselineAt: base ? new Date(base.t + 5.5 * 3600e3).toISOString().slice(11, 16) : null,
      spotMove, premiumAware: !!base,
      net: { bias, label, callOIChg: Math.round(totCe), putOIChg: Math.round(totPe) },
      buy: buyTop, sell: sellTop,
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Periodically reconcile today's 1-minute option candles into the live record.
// Failed pre-open attempts retry, while successful requests are cached/coalesced.
const OPT_HL_RECONCILE_MS = 60 * 1000;
const OPT_HL_RETRY_MS = 15 * 1000;
const _backfillAttempts = new Map(); // key -> { status, at, promise }
let _backfillPurgeDate = '';
let _hlReconcileStats = { day: null, ok: 0, failed: 0, firstOkAt: null };
async function _backfillOptHLFromBroker(inst, strike, type, securityId) {
  if (!securityId) return false;
  // Establish today's map before writing candle history. Otherwise the first
  // subsequent live tick would run the new-day purge and erase this backfill.
  _purgeOptHLIfNewDay();
  const today = _istDateStr();
  /* No exchange candles exist on a weekend. The log held 1,894 attempts for
     2026-08-23, a Sunday, each retried and each logged as "deferred". */
  if (!getMarketSession().tradingDay) return false;
  // Purge stale keys from previous days to prevent Map growth
  if (_backfillPurgeDate !== today) {
    _backfillPurgeDate = today;
    for (const k of _backfillAttempts.keys()) {
      if (!k.endsWith('|' + today)) _backfillAttempts.delete(k);
    }
  }
  const key = `${inst}|${strike}|${type}|${today}`;
  const previous = _backfillAttempts.get(key);
  if (previous?.promise) return previous.promise;
  if (previous?.status === 'done' && Date.now() - previous.at < OPT_HL_RECONCILE_MS) return true;
  if (previous?.status === 'fail' && Date.now() - previous.at < OPT_HL_RETRY_MS) return false;

  const segment = getInstrumentMeta(inst).segment;
  const reconcile = (async () => {
    const session = getMarketSession();
    const istNow = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000);
    const endTime = session.afterClose
      ? '15:30:00'
      : istNow.toISOString().slice(11, 19);
    const r = await live.client._post('/v2/charts/intraday', {
      securityId: String(securityId),
      exchangeSegment: segment,
      instrument: 'OPTIDX',
      interval: '1',
      oi: false,
      // The intraday range starts after fromDate, so request one minute
      // earlier to include the 09:15 opening candle.
      fromDate: `${today} 09:14:00`,
      toDate: `${today} ${endTime}`,
    });
    const ts   = r?.timestamp || [];
    const high = r?.high || [];
    const low  = r?.low  || [];
    if (!ts.length) throw new Error(`No intraday candles yet for ${today}`);

    // Build a fresh record from history, then merge with any live record
    // already accumulated since restart.
    const store = _optHL[inst];
    const k2 = _optHLKey(strike, type);
    let rec = store.get(k2);
    if (!rec || rec.date !== today) {
      rec = { date: today, high: 0, highAt: 0, low: Infinity, lowAt: 0, highPath: [], lowPath: [], tickPath: [] };
      store.set(k2, rec);
    }

    // Rebuild paths from history candles — one entry per candle with exact timestamp.
    // Track running session high/low to only record genuine new extremes.
    let runHi = -Infinity, runLo = Infinity;
    const histHiArr = [], histLoArr = [];
    let latestCandleMs = 0;
    for (let i = 0; i < ts.length; i++) {
      const candleMs = Number(ts[i]) * 1000;
      if (!Number.isFinite(candleMs) || !getMarketSession(new Date(candleMs)).inMarketHours) continue;
      latestCandleMs = Math.max(latestCandleMs, candleMs);
      const hi = Number(high[i] || 0);
      const lo = Number(low[i]  || 0);
      if (hi > 0 && hi > runHi) {
        runHi = hi;
        histHiArr.push({ t: candleMs, at: candleMs, p: +hi.toFixed(2) });
      }
      if (lo > 0 && lo < runLo) {
        runLo = lo;
        histLoArr.push({ t: candleMs, at: candleMs, p: +lo.toFixed(2) });
      }
    }
    if (!histHiArr.length || !histLoArr.length) throw new Error(`No market-session candles yet for ${today}`);

    const histHigh = histHiArr.at(-1);
    const histLow = histLoArr.at(-1);
    // The candle series is authoritative through latestCandleMs. Preserve only
    // a newer live LTP extreme that occurred after the latest candle.
    if (Number(rec.highAt || 0) <= latestCandleMs || histHigh.p >= rec.high) {
      rec.high = histHigh.p;
      rec.highAt = histHigh.t;
    }
    if (Number(rec.lowAt || 0) <= latestCandleMs || histLow.p <= rec.low || rec.low === Infinity) {
      rec.low = histLow.p;
      rec.lowAt = histLow.t;
    }
    // COND-1/Change B: the exchange candle is authoritative — resolve any pending
    // live candidate in the verifier against it (confirm→EXCHANGE_RECONCILED, or
    // reject a print the candle never showed). Same key as the live path. A
    // failure here is logged, never swallowed (audit 039: no silent catches).
    try { _hlVerifier.confirmByCandle(inst + ':' + strike + type, { high: histHigh.p, low: histLow.p }); }
    catch (e) { console.warn(`[hl-verify] candle reconcile for ${inst} ${strike}${type} failed: ${e.message}`); }

    // Candles are authoritative through their latest minute. Keep only live
    // extrema observed after that point, then continue tracking each poll.
    const mergeExact = (histArr, liveArr) => [
      ...histArr,
      ...liveArr.filter(e => Number(e.t || 0) > latestCandleMs)
    ].sort((a, b) => a.t - b.t).slice(-200);
    rec.highPath = mergeExact(histHiArr, rec.highPath);
    rec.lowPath  = mergeExact(histLoArr, rec.lowPath);
    rec.tickPath = (rec.tickPath || [])
      .filter(e => getMarketSession(new Date(Number(e.t || 0))).inMarketHours)
      .slice(-500);
    if (rec.low === Infinity) rec.low = 0;

    return true;
  })();

  const task = reconcile.then(() => {
    _backfillAttempts.set(key, { status: 'done', at: Date.now(), promise: null });
    /* Counted, because for 10,220 attempts there was no success and no line that
       would have shown it. The first success of each day is printed once. */
    if (_hlReconcileStats.day !== today) _hlReconcileStats = { day: today, ok: 0, failed: 0, firstOkAt: null };
    _hlReconcileStats.ok++;
    if (!_hlReconcileStats.firstOkAt) {
      _hlReconcileStats.firstOkAt = new Date().toISOString();
      console.log(`[hl-reconcile] first EXCHANGE candle reconcile of ${today}: ${inst} ${strike}${type}`);
    }
    return true;
  }).catch(err => {
    _backfillAttempts.set(key, { status: 'fail', at: Date.now(), promise: null });
    if (_hlReconcileStats.day !== today) _hlReconcileStats = { day: today, ok: 0, failed: 0, firstOkAt: null };
    _hlReconcileStats.failed++;
    console.log(`[${inst} ${strike}${type}] H/L reconcile deferred: ${err.message}`);
    return false;
  });
  _backfillAttempts.set(key, { status: 'pending', at: Date.now(), promise: task });
  return task;
}
/* `opts.write === false` READS the session H/L and never feeds the tracker.
 *
 * Measured 2026-09-14: `/api/options/analytics` fell back, whenever Sensibull
 * failed, to option-analyzer's SIMULATED chain — `Math.max(5, 50 - decay +
 * (Math.random()*20 - 10))`, so every OTM leg was exactly 5.00 — and this
 * function wrote those invented prices into the real SENSEX tracker. Pattern
 * Signals polls that route, so each outage stamped a fake chain into the day:
 * 15 events, ~25 legs each, 197 archived day lows. The route now reads only. */
function _withLegHistory(inst, strike, leg, type, opts = {}) {
  if (!leg) return null;
  /* null stays null: `Number(x || 0)` made an absent price a price of zero. */
  const ltp = _numOrNull(leg.ltp);
  if (opts.write !== false) {
    _updateOptHL(inst, strike, type, ltp, _numOrNull(leg.high), _numOrNull(leg.low),
      _numOrNull(leg.oi), _numOrNull(leg.changeOI),
      { bid: leg.bid, ask: leg.ask, volume: leg.volume });
  }
  const hl = _getOptHL(inst, strike, type) || {};
  const sessionHigh = _numOrNull(hl.high) > 0 ? _numOrNull(hl.high) : null;
  const sessionLowCandidates = [_numOrNull(hl.low)].filter(v => v !== null && v > 0);
  const sessionLow = sessionLowCandidates.length ? Math.min(...sessionLowCandidates) : null;
  const lastTick = hl.tickPath?.at(-1);
  return {
    ...leg,
    high: sessionHigh,
    low: sessionLow,
    highHistory: _toOptHLHistory(hl.highPath),
    lowHistory: _toOptHLHistory(hl.lowPath),
    tickHistory: _toOptTickHistory(hl.tickPath),
    highAt: hl.highAt ? _fmtHms(hl.highAt) : null,
    lowAt: hl.lowAt ? _fmtHms(hl.lowAt) : null,
    lastAt: lastTick ? _fmtHms(lastTick.at || lastTick.t) : null,
    sessionHigh: sessionHigh != null ? +Number(sessionHigh).toFixed(2) : null,
    sessionLow: sessionLow != null ? +Number(sessionLow).toFixed(2) : null
  };
}

// ==================== HIGH/LOW MAPPING RECORD ====================
// Tracks each time the intraday HIGH or LOW is broken, with timestamps.
// Reset on new IST trading day. Path capped at 50 entries per side.
// chainLog: at every new H/L break, async-snapshots the ATM CE+PE premiums
// so user can see the "what would I have paid at this exact moment" context.
const _hlRecord = {
  SENSEX: { date: '', high: 0, highAt: 0, low: 0, lowAt: 0, highPath: [], lowPath: [], chainLog: [] },
  NIFTY:  { date: '', high: 0, highAt: 0, low: 0, lowAt: 0, highPath: [], lowPath: [], chainLog: [] },
  BANKNIFTY: { date: '', high: 0, highAt: 0, low: 0, lowAt: 0, highPath: [], lowPath: [], chainLog: [] }
};
function _istDateStr() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

// Async snapshot — fetches the option chain at the moment of a new H/L break
// and records { ts, price, dir, atmStrike, ce, pe }. Fire-and-forget; logs
// errors but never blocks the price-update pipeline.
//
// Throttle: during fast moves the same inst can print 5+ H/L breaks per
// second — each was triggering a chain fetch and getting 429-rate-limited.
// Skip if the previous snapshot for this inst was within the cooldown.
const _hlSnapshotCooldownMs = 5000;
const _hlLastSnapshotAt = { SENSEX: 0, NIFTY: 0 };
async function _snapshotChainAtHL(inst, price, dir) {
  const lastAt = _hlLastSnapshotAt[inst] || 0;
  if (Date.now() - lastAt < _hlSnapshotCooldownMs) return;
  _hlLastSnapshotAt[inst] = Date.now();
  try {
    const chain = inst === 'NIFTY'
      ? await live.getNiftyOptionChain(price)
      : await live.getOptionChain(price);
    const strikeInt = inst === 'NIFTY' ? 50 : 100;
    const atm = Math.round(price / strikeInt) * strikeInt;
    const row = chain.strikes?.find(s => Number(s.strike) === Number(atm));
    if (!row) return;
    const entry = {
      t: Date.now(),
      p: +price.toFixed(2),
      dir,                       // 'HIGH' or 'LOW'
      atmStrike: atm,
      ce: row.ce?.ltp || 0,
      pe: row.pe?.ltp || 0,
      ceVol: row.ce?.volume || 0,
      peVol: row.pe?.volume || 0
    };
    _hlRecord[inst].chainLog.push(entry);
    if (_hlRecord[inst].chainLog.length > 100) _hlRecord[inst].chainLog.shift();
    console.log(`[${inst}] H/L-LOG ${dir} @ ${entry.p}  ATM ${atm}  CE ${entry.ce}  PE ${entry.pe}`);
    _detectPattern(inst);
  } catch (err) {
    // H/L tracking must not break price-update flow — counted + logged (throttled), never rethrown
    _noteCatch('hl-pattern-detection', err);
  }
}

// Pattern detector — runs after each new chainLog entry. If the last N entries
// are all the same direction AND within PATTERN_WINDOW_MS AND magnitude meets
// MIN_MOVE_PCT, mark a fresh alert. Tightened on 2026-05-12 after noise burst:
//   • N=5 legs (was 3) — higher conviction
//   • min |move| ≥ 0.1% — filters tick-noise patterns
//   • 60s cooldown between same-direction re-fires
const PATTERN_N = 5;
const PATTERN_WINDOW_MS = 10 * 60 * 1000;
const PATTERN_MIN_MOVE_PCT = 0.1;
const PATTERN_COOLDOWN_MS = 60 * 1000;
function _detectPattern(inst) {
  const rec = _hlRecord[inst];
  if (!rec || (rec.chainLog?.length || 0) < PATTERN_N) return;
  const recent = rec.chainLog.slice(-PATTERN_N);
  const allSameDir = recent.every(e => e.dir === recent[0].dir);
  const windowOK = (recent[recent.length - 1].t - recent[0].t) <= PATTERN_WINDOW_MS;
  if (!allSameDir || !windowOK) {
    if (rec.pattern && Date.now() - rec.pattern.detectedAt > PATTERN_WINDOW_MS) rec.pattern = null;
    return;
  }
  const movePct = ((recent[recent.length - 1].p - recent[0].p) / recent[0].p) * 100;
  if (Math.abs(movePct) < PATTERN_MIN_MOVE_PCT) return; // noise — skip
  const dir = recent[0].dir;
  const patName = dir === 'LOW' ? 'LOWER_LOWS' : 'HIGHER_HIGHS';
  // Cooldown — don't re-fire same direction within 60s
  if (rec.pattern?.direction === dir && (Date.now() - rec.pattern.detectedAt) < PATTERN_COOLDOWN_MS) return;
  rec.pattern = {
    name: patName,
    direction: dir,
    detectedAt: Date.now(),
    legs: recent.map(e => ({ t: e.t, p: e.p, ce: e.ce, pe: e.pe })),
    firstP: recent[0].p,
    lastP: recent[recent.length - 1].p,
    movePct: +movePct.toFixed(3),
    atmStrike: recent[recent.length - 1].atmStrike
  };
  console.log(`🎯 [${inst}] PATTERN: ${patName} — ${PATTERN_N} ${dir}s in ${((recent[recent.length-1].t - recent[0].t)/60000).toFixed(1)}m, move ${rec.pattern.movePct}%`);
}

// ==================== BREAKOUT EVENT LOG ====================
// Records a clean, deduplicated event each time price BREAKS a level:
//   • DAY  — new intraday day-high or day-low set
//   • ORB  — first cross of the 9:15-9:30 opening-range high/low
//   • SWING— breaks the rolling swing high/low of the last N price points
// Each event: { type, dir, level, price, at }. Reset daily. Capped at 80/inst.
const _breakoutLog = {
  SENSEX: { date: '', events: [], orbHiDone: false, orbLoDone: false },
  NIFTY:  { date: '', events: [], orbHiDone: false, orbLoDone: false }
};
const SWING_LOOKBACK = 12;   // price points to define a swing pivot
const SWING_MIN_GAP_MS = 30 * 1000; // don't log same-dir swing within 30s

function _instOrb(inst) {
  return inst === 'NIFTY'
    ? { hi: niftyOrbHigh, lo: niftyOrbLow }
    : { hi: orbHigh, lo: orbLow };
}
function _instPrices(inst) {
  return inst === 'NIFTY' ? niftyPrices : prices;
}

function _pushBreakout(inst, type, dir, level, price) {
  const log = _breakoutLog[inst];
  const now = Date.now();
  // De-dup: skip identical (type,dir,level) already at the tail
  const tail = log.events[log.events.length - 1];
  if (tail && tail.type === type && tail.dir === dir && Math.abs(tail.level - level) < 0.01) return;
  // Swing throttle — avoid spamming same-direction swing breaks
  if (type === 'SWING' && tail && tail.type === 'SWING' && tail.dir === dir && (now - tail.at) < SWING_MIN_GAP_MS) return;
  const ev = {
    type, dir,
    level: +Number(level).toFixed(2),
    price: +Number(price).toFixed(2),
    at: now,
    time: _fmtHms ? _fmtHms(now) : new Date(now).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
  };
  log.events.push(ev);
  if (log.events.length > 80) log.events.shift();
  console.log(`[${inst}] BREAKOUT ${type} ${dir} level=${ev.level} price=${ev.price} @ ${ev.time}`);
  redisStore.saveBreakouts(inst, log.events).catch(() => {});
}

function _detectBreakouts(inst, price, prevDayHigh, prevDayLow) {
  const log = _breakoutLog[inst];
  const today = _istDateStr();
  if (log.date !== today) {
    log.date = today;
    log.events = [];
    log.orbHiDone = false;
    log.orbLoDone = false;
  }

  // 1) DAY breakout — price made a fresh day extreme (prev passed from caller)
  if (prevDayHigh != null && price > prevDayHigh && prevDayHigh > 0) {
    _pushBreakout(inst, 'DAY', 'HIGH', prevDayHigh, price);
  }
  if (prevDayLow != null && price < prevDayLow && prevDayLow > 0) {
    _pushBreakout(inst, 'DAY', 'LOW', prevDayLow, price);
  }

  // 2) ORB breakout — first cross of opening range, once per side per day
  const orb = _instOrb(inst);
  if (orb.hi && !log.orbHiDone && price > orb.hi) {
    log.orbHiDone = true;
    _pushBreakout(inst, 'ORB', 'HIGH', orb.hi, price);
  }
  if (orb.lo && !log.orbLoDone && price < orb.lo) {
    log.orbLoDone = true;
    _pushBreakout(inst, 'ORB', 'LOW', orb.lo, price);
  }

  // 3) SWING breakout — breaks rolling swing high/low of last N points
  const arr = _instPrices(inst);
  if (arr && arr.length >= SWING_LOOKBACK) {
    const window = arr.slice(-SWING_LOOKBACK - 1, -1); // exclude current tick
    if (window.length) {
      const swingHi = Math.max(...window);
      const swingLo = Math.min(...window);
      if (price > swingHi && swingHi > 0) _pushBreakout(inst, 'SWING', 'HIGH', swingHi, price);
      if (price < swingLo && swingLo > 0) _pushBreakout(inst, 'SWING', 'LOW', swingLo, price);
    }
  }
}

// ==================== REVERSAL DETECTOR ====================
// Detects the exact pattern in the user's charts:
//   1. Price pushes to a fresh local extreme (makes a high or low)
//   2. Then sharply reverses back — a rejection / V-bounce
// Two flavours:
//   • REJECTION — price wicks past a key level (ORB / swing / day extreme)
//     then snaps back the other side within a short window (wick rejection)
//   • BOS (Break-of-Structure) — in a down-leg price prints a higher-high
//     (bullish reversal) or in an up-leg a lower-low (bearish reversal)
// Each event: { kind, dir, pivot, price, movePct, at, time }. Capped 60/inst.
const _reversalLog = {
  SENSEX: { date: '', events: [] },
  NIFTY:  { date: '', events: [] }
};
// Rolling extreme tracker (resets daily) used for rejection detection.
const _revState = {
  SENSEX: { extHi: 0, extHiAt: 0, extLo: Infinity, extLoAt: 0, lastDir: null },
  NIFTY:  { extHi: 0, extHiAt: 0, extLo: Infinity, extLoAt: 0, lastDir: null }
};
const REV_REJECT_PCT   = 0.12;  // min % snap-back from the extreme to call rejection
const REV_WINDOW_MS     = 4 * 60 * 1000; // extreme must be recent (last 4 min)
const REV_COOLDOWN_MS   = 90 * 1000; // don't re-fire same direction within 90s

function _pushReversal(inst, kind, dir, pivot, price, movePct) {
  const log = _reversalLog[inst];
  const now = Date.now();
  const tail = log.events[log.events.length - 1];
  // cooldown on same kind+dir
  if (tail && tail.kind === kind && tail.dir === dir && (now - tail.at) < REV_COOLDOWN_MS) return;
  const ev = {
    kind, dir,
    pivot: +Number(pivot).toFixed(2),
    price: +Number(price).toFixed(2),
    movePct: +Number(movePct).toFixed(2),
    at: now,
    time: _fmtHms(now)
  };
  log.events.push(ev);
  if (log.events.length > 60) log.events.shift();
  console.log(`🔄 [${inst}] REVERSAL ${kind} ${dir} pivot=${ev.pivot} price=${ev.price} move=${ev.movePct}% @ ${ev.time}`);
  redisStore.saveReversals(inst, log.events).catch(() => {});
}

function _detectReversals(inst, price) {
  const log = _reversalLog[inst];
  const st  = _revState[inst];
  const today = _istDateStr();
  if (log.date !== today) {
    log.date = today; log.events = [];
    st.extHi = price; st.extHiAt = Date.now();
    st.extLo = price; st.extLoAt = Date.now();
    st.lastDir = null;
    return;
  }
  const now = Date.now();

  // Track rolling extremes
  if (price > st.extHi) { st.extHi = price; st.extHiAt = now; }
  if (price < st.extLo || st.extLo === Infinity) { st.extLo = price; st.extLoAt = now; }

  // ── BULLISH reversal: recent low, then snap UP ──
  // price has rallied REV_REJECT_PCT above the recent low, low was set recently
  if (st.extLo > 0 && st.extLo !== Infinity && (now - st.extLoAt) <= REV_WINDOW_MS) {
    const upPct = ((price - st.extLo) / st.extLo) * 100;
    if (upPct >= REV_REJECT_PCT) {
      _pushReversal(inst, 'REJECTION', 'BULLISH', st.extLo, price, upPct);
      // reset the low anchor so we don't double-fire; start fresh from here
      st.extLo = price; st.extLoAt = now;
    }
  }

  // ── BEARISH reversal: recent high, then snap DOWN ──
  if (st.extHi > 0 && (now - st.extHiAt) <= REV_WINDOW_MS) {
    const dnPct = ((st.extHi - price) / st.extHi) * 100;
    if (dnPct >= REV_REJECT_PCT) {
      _pushReversal(inst, 'REJECTION', 'BEARISH', st.extHi, price, dnPct);
      st.extHi = price; st.extHiAt = now;
    }
  }

  // ── BOS via swing structure ──
  const arr = _instPrices(inst);
  if (arr && arr.length >= SWING_LOOKBACK) {
    const window = arr.slice(-SWING_LOOKBACK - 1, -1);
    if (window.length) {
      const swingHi = Math.max(...window);
      const swingLo = Math.min(...window);
      const mid = (swingHi + swingLo) / 2;
      // Bullish BOS: was below mid (down-leg) and now breaks swing high
      if (st.lastDir === 'DOWN' && price > swingHi && swingHi > 0) {
        _pushReversal(inst, 'BOS', 'BULLISH', swingHi, price, ((price - swingHi) / swingHi) * 100);
        st.lastDir = 'UP';
      }
      // Bearish BOS: was above mid (up-leg) and now breaks swing low
      if (st.lastDir === 'UP' && price < swingLo && swingLo > 0) {
        _pushReversal(inst, 'BOS', 'BEARISH', swingLo, price, ((swingLo - price) / swingLo) * 100);
        st.lastDir = 'DOWN';
      }
      // update leg bias
      if (price > mid) st.lastDir = st.lastDir || 'UP';
      else if (price < mid) st.lastDir = st.lastDir || 'DOWN';
      // refine bias by position
      if (price >= swingHi) st.lastDir = 'UP';
      else if (price <= swingLo) st.lastDir = 'DOWN';
    }
  }
}


/* ── H/L TOUCH ALERTS ─────────────────────────────────────────────────────────
   "Tell me whenever the day high or low is touched", with a toggle.

   Constructed HERE, above _updateHL, because _updateHL feeds it on every tick
   and construction order is this file's dependency mechanism — a detector
   defined below its caller is the defect that put the risk guard 2,300 lines
   after the engines.

   The browser has no push channel in this
   system, so the page polls /api/hl-alerts?since= and raises its own
   notification: that is a fact about the architecture, not a shortcut.

   The toggle persists through config-overrides.json, the same mechanism the
   engine flags use, so it survives a restart. */
/* ── LOW SIGNAL ───────────────────────────────────────────────────────────────
   docs/095. Buy the session low, hold to the close, ON PAPER.

   Fed from the same tick as the H/L alerter because both watch the same price.
   The exit is deliberately NOT a reversal trail: the research measured every
   trailing width from 0.15% to 1% and found the result monotonically worse the
   tighter it gets, on all three indices. low-signal.js refuses one below 1%.

   Paper only, and it says so in every response. The entry's best t-statistic is
   1.99 across 96 signals with ~30 variants tried, which is what the best of a
   pile of noise looks like — so this exists to be forward-tested, not traded. */
const { LowSignal } = require('./low-signal');
const _lowSignal = new LowSignal({
  /* persist: true — the process's ONE tracker, and the one place the forward
     evidence for docs/095 accumulates. Without it, `stats.signals` and the three
     suppression counters silently mean "since the last restart", on a process
     measured at 35.7% of wall-clock. The engine does not default to this: see
     the note in low-signal.js. */
  persist: true,
});

app.get('/api/low-signal', (req, res) => res.json({ ok: true, ..._lowSignal.status() }));

app.post('/api/low-signal/toggle', control('low-signal-toggle'), (req, res) => {
  const want = req.body && req.body.enabled;
  if (typeof want !== 'boolean') return res.status(400).json({ ok: false, error: 'enabled must be true or false' });
  _lowSignal.setEnabled(want);
  _persistEngineOverride({ LOW_SIGNAL_ENABLED: want });
  console.log(`[low-signal] ${want ? 'ENABLED' : 'disabled'} by request`);
  res.json({ ok: true, enabled: _lowSignal.enabled });
});

const { HLAlerts } = require('./hl-alerts');
const _hlAlerts = new HLAlerts({
  /* No push transport: /api/hl-alerts serves the events and the page raises its
     own notification. */
});

app.get('/api/hl-alerts', (req, res) => {
  const since = Number(req.query.since);
  res.json({
    ok: true,
    bars: 'sampled', barsWhy: 'highs / lows from polled prices (REST quote / chain samples), not from every trade',   // T78
    ...(Number.isFinite(since) ? { since, events: _hlAlerts.since(since) } : {}),
    ...(_hlAlerts.status()),
    /* Named so the page can tell "no alerts because it is off" from "no alerts
       because nothing happened". They look identical on screen otherwise. */
    deliveryChannel: 'page only — the page polls this route and raises its own notification',
  });
});

app.post('/api/hl-alerts/toggle', control('hl-alerts-toggle'), (req, res) => {
  const want = req.body && req.body.enabled;
  if (typeof want !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'enabled must be true or false' });
  }
  _hlAlerts.setEnabled(want);
  _persistEngineOverride({ HL_ALERTS_ENABLED: want });
  console.log(`[hl-alerts] ${want ? 'ENABLED' : 'disabled'} by request`);
  res.json({ ok: true, enabled: _hlAlerts.enabled });
});

function _updateHL(inst, price) {
  if (!price || price < 1) return;
  const rec = _hlRecord[inst];
  if (!rec) return;
  // Capture previous day extremes BEFORE this tick updates them, so the
  // breakout detector compares against the level that was just broken.
  const _prevDayHigh = rec.date === _istDateStr() ? rec.high : null;
  const _prevDayLow  = rec.date === _istDateStr() ? rec.low  : null;
  if (_breakoutLog[inst] && _reversalLog[inst]) {
    _detectBreakouts(inst, price, _prevDayHigh, _prevDayLow);
    _detectReversals(inst, price);
  }
  const today = _istDateStr();
  const now = Date.now();
  const bid = _bucketId(now);          // 5-min bucket id (shared with option H/L)
  if (rec.date !== today) {
    rec.date = today;
    rec.high = price; rec.highAt = now;
    rec.low  = price; rec.lowAt  = now;
    rec.highPath = [];                  // empty — only confirmed break buckets
    rec.lowPath  = [];
    rec.chainLog = [];
    return;
  }

  const newHigh = price > rec.high;
  const newLow  = price < rec.low;
  if (newHigh) { rec.high = price; rec.highAt = now; }
  if (newLow)  { rec.low  = price; rec.lowAt  = now; }

  /* H/L touch alerts. Fed AFTER the extremes are updated, so the record it sees
     is the one that was just set — a detector reading the pre-tick record would
     report the break of a level that no longer exists.

     `_hlAlerts` does the suppression: a trending move sets a new high on every
     tick, and this line is called on every tick. See hl-alerts.js. */
  try { _hlAlerts.tick(inst, price, rec, { newHigh, newLow }); }
  catch (e) { /* LOGGED: an alert must never break price tracking */ console.warn(`[hl-alerts] ${inst}: ${e.message}`); }
  // The low-signal tracker sees the same tick. It keeps its own session low
  // rather than reading rec.low: rec has already been updated above, and a
  // detector that reads the post-update record cannot tell a new low from a
  // price that merely equals one.
  try { _lowSignal.tick(inst, price, now); }
  catch (e) { /* LOGGED: a paper tracker must never break price tracking */ console.warn(`[low-signal] ${inst}: ${e.message}`); }

  // 5-min bucket rollup: one entry per 5-min window holding that window's
  // extreme. highPath = per-bucket highest, lowPath = per-bucket lowest.
  if (newHigh) {
    const tail = rec.highPath[rec.highPath.length - 1];
    if (tail && tail.bid === bid) { tail.p = price; tail.t = _bucketStartMs(bid); tail.at = now; }
    else { rec.highPath.push({ bid, t: _bucketStartMs(bid), at: now, p: price });
           if (rec.highPath.length > 96) rec.highPath.shift(); }
    if (_hlLastSnapshotAt[inst] !== undefined) _snapshotChainAtHL(inst, price, 'HIGH');
  }
  if (newLow) {
    const tail = rec.lowPath[rec.lowPath.length - 1];
    if (tail && tail.bid === bid) { tail.p = price; tail.t = _bucketStartMs(bid); tail.at = now; }
    else { rec.lowPath.push({ bid, t: _bucketStartMs(bid), at: now, p: price });
           if (rec.lowPath.length > 96) rec.lowPath.shift(); }
    if (_hlLastSnapshotAt[inst] !== undefined) _snapshotChainAtHL(inst, price, 'LOW');
  }
  // Persist to Redis on any new high/low (fire-and-forget)
  if (newHigh || newLow) redisStore.saveHL(inst, rec).catch(() => {});
}

async function getLivePrice() {
  if (Date.now() - _livePriceAt < 5000 && _livePrice > 10000) return _livePrice;
  // Try the live feed first
  try {
    const quote = await _withTimeout(live.getSensexPrice(), QUOTE_TIMEOUT_MS, 'SENSEX quote');
    const p = Number(quote.price);
    if (p > 10000) { _livePrice = p; _livePriceAt = Date.now(); _observeIndexQuote('SENSEX', quote); _updateHL('SENSEX', p); return _livePrice; }
  } catch (e) { _noteCatch('sensex-quote', e); /* fall through */ }
  // Fallback: Yahoo Finance real-time quote
  const yp = await _fetchYahooPrice();
  if (yp > 10000) { _livePrice = yp; _livePriceAt = _yahooPriceAt; _observeIndexQuote('SENSEX', { price: yp, at: _yahooPriceAt }, 'yahoo_fallback'); _updateHL('SENSEX', yp); }
  if (!_livePriceAt) throw new Error('No recorded SENSEX quote is available');
  return _livePrice;
}


async function getLiveNiftyPrice() {
  if (Date.now() - _niftyLivePriceAt < 5000 && _niftyLivePrice > 10000) return _niftyLivePrice;
  try {
    const quote = await _withTimeout(live.getNiftyPrice(), QUOTE_TIMEOUT_MS, 'NIFTY quote');
    const p = Number(quote.price);
    if (p > 10000) { _niftyLivePrice = p; _niftyLivePriceAt = Date.now(); _observeIndexQuote('NIFTY', quote); _updateHL('NIFTY', p); return _niftyLivePrice; }
  } catch (_) { /* use cached */ }
  if (!_niftyLivePriceAt) throw new Error('No recorded NIFTY quote is available');
  return _niftyLivePrice;
}

async function getLiveBankNiftyPrice() {
  if (Date.now() - _bankNiftyLivePriceAt < 5000 && _bankNiftyLivePrice > 10000) return _bankNiftyLivePrice;
  try {
    const quote = await _withTimeout(live.getBankNiftyPrice(), QUOTE_TIMEOUT_MS, 'BANKNIFTY quote');
    const p = Number(quote.price);
    if (p > 10000) {
      _bankNiftyLivePrice = p;
      _bankNiftyLivePriceAt = Date.now();
      _observeIndexQuote('BANKNIFTY', quote);
      _updateHL('BANKNIFTY', p);
      return _bankNiftyLivePrice;
    }
  } catch (e) { _noteCatch('banknifty-quote', e); /* use cached */ }
  if (!_bankNiftyLivePriceAt) throw new Error('No recorded BANKNIFTY quote is available');
  return _bankNiftyLivePrice;
}

function _recordMarketSample(inst, quote) {
  const key = String(inst || '').toUpperCase();
  if (!_marketSamples[key]) return;
  return dashboardData.recordSample(_marketSamples[key], quote, { maxSamples: MARKET_DATA_SAMPLE_MAX });
}

async function _pollMarketDataIndicators() {
  if (!_marketPollState.enabled) return;
  const session = getMarketSession();
  if (!session.inMarketHours && process.env.MARKET_DATA_FORCE_OPEN !== 'true') return;

  try {
    const [sensex, nifty, banknifty] = await Promise.allSettled([
      getLivePrice(),
      getLiveNiftyPrice(),
      getLiveBankNiftyPrice(),
    ]);
    // These helpers also return an old cached number after a failed request.
    // Sample the observation's original time, never the poll's wall clock.
    const results = [sensex, nifty, banknifty];
    const names = ['SENSEX', 'NIFTY', 'BANKNIFTY'];
    const missing = [];
    results.forEach((result, index) => {
      const name = names[index], quote = _indexObservations.get(name);
      if (result.status === 'fulfilled' && quote && dashboardData.freshness(quote.price, quote.at, Date.now(), true) === 'fresh') {
        _recordMarketSample(name, quote);
      } else missing.push(name);
    });

    const failed = [sensex, nifty, banknifty].filter(r => r.status === 'rejected');
    _marketPollState.lastRunAt = new Date().toISOString();
    _marketPollState.reads += 1;
    _marketPollState.lastError = failed.length ? failed.map(r => r.reason?.message || String(r.reason)).join(' | ')
      : missing.length ? `No fresh source observation for ${missing.join(', ')}` : null;
  } catch (e) {
    _marketPollState.lastError = e.message;
  }
}

function _marketIndicatorSnapshot(inst = null) {
  const now = Date.now();
  const make = (key) => ({
    inst: key,
    ...marketIndicators.compute(_marketSamples[key], { now, maxSamples: MARKET_DATA_SAMPLE_MAX }),
  });
  const wanted = inst ? [String(inst).toUpperCase()] : Object.keys(_marketSamples);
  const rows = wanted.filter(k => _marketSamples[k]).map(make);
  return {
    ok: true,
    source: 'server regular market-data poller',
    poller: _marketPollState,
    generatedAt: new Date(now).toISOString(),
    rows,
  };
}

setInterval(() => {
  _pollMarketDataIndicators().catch(() => {});
  _pollDashboardIndices().catch(() => {});   // same period; was its own setInterval (moved 2026-10-10, timer ratchet)
}, MARKET_DATA_POLL_MS).unref?.();
setTimeout(() => { _pollMarketDataIndicators().catch(() => {}); }, 2500);

function getSuggestedStrike(price, signalType) {
  const roundStrike = Math.round(price / 100) * 100;

  if (signalType === "CALL") {
    return {
      atm: roundStrike + " CE",
      otm: (roundStrike + 100) + " CE",
      deepOtm: (roundStrike + 200) + " CE"
    };
  } else if (signalType === "PUT") {
    return {
      atm: roundStrike + " PE",
      otm: (roundStrike - 100) + " PE",
      deepOtm: (roundStrike - 200) + " PE"
    };
  }
  return null;
}

function checkVolumeSpike(currentVolume) {
  if (volumes.length < 5) return false;
  const avgVolume = volumes.slice(-10).reduce((a, b) => a + b, 0) / Math.min(volumes.length, 10);
  return currentVolume > avgVolume * 1.5; // 50% above average
}

function resetDailyCheck() {
  const currentDate = new Date().toDateString();
  if (currentDate !== todayDate) {
    todayDate = currentDate;
    /* tradesToday/niftyTradesToday are no longer reset here. DayCounter owns
       the roll and keys it to the IST calendar date; this function keyed it to
       `new Date().toDateString()`, which is the LOCAL date and drifts from IST
       for anything running outside +05:30. Two resets with two definitions of
       "day" is worse than one. See docs/089 section 1C. */
    orbHigh = null; orbLow = null; dayHigh = null; dayLow = null;
    prices = []; volumes = [];
    niftyOrbHigh = null; niftyOrbLow = null; niftyDayHigh = null; niftyDayLow = null;
    niftyPrices = []; niftyVolumes = [];
    _persistMarketState();  // wipe yesterday's persistence too
    console.log("📅 New day - Resetting daily counters");
  }
}

// ── ORB / DAY-HIGH / DAY-LOW PERSISTENCE ──────────────────────────
// Writes today's intraday state to disk so a mid-session server restart
// (e.g. for token refresh) doesn't wipe the ORB and kill signal generation.
// Restored on startup IF the file's date matches today.
const _persistFs   = require('fs');
const _persistPath = require('path').resolve('./data/market-state.json');
let   _persistTimer = null;
// Synchronous write — used by the debounced saver AND the shutdown flush so a
// pending (un-fired) debounce never loses the latest state when the bot stops.
function _writeMarketState() {
  try {
    _persistFs.writeFileSync(_persistPath, JSON.stringify({
      date: todayDate,
      sensex: { orbHigh, orbLow, dayHigh, dayLow },
      nifty:  { orbHigh: niftyOrbHigh, orbLow: niftyOrbLow, dayHigh: niftyDayHigh, dayLow: niftyDayLow }
    }));
  } catch (e) { _noteCatch('market-state-persist', e); /* best-effort */ }
}
function _persistMarketState() {
  // Debounced — multiple calls within 2s collapse into one disk write
  if (_persistTimer) return;
  _persistTimer = setTimeout(() => { _persistTimer = null; _writeMarketState(); }, 2000);
}
function _restoreMarketState() {
  try {
    if (!_persistFs.existsSync(_persistPath)) return;
    const s = require('./safe-write').readJsonSync(_persistPath, { fallback: null });
    if (s.date !== todayDate) return;     // stale (yesterday or earlier)
    if (s.sensex) {
      orbHigh = s.sensex.orbHigh;  orbLow = s.sensex.orbLow;
      dayHigh = s.sensex.dayHigh;  dayLow = s.sensex.dayLow;
    }
    if (s.nifty) {
      niftyOrbHigh = s.nifty.orbHigh;  niftyOrbLow = s.nifty.orbLow;
      niftyDayHigh = s.nifty.dayHigh;  niftyDayLow = s.nifty.dayLow;
    }
    console.log(`📥 Restored market state — SENSEX ORB ${orbHigh ?? '--'}/${orbLow ?? '--'}, NIFTY ORB ${niftyOrbHigh ?? '--'}/${niftyOrbLow ?? '--'}`);
  } catch (e) {
    console.warn('[persist] restore failed:', e.message);
  }
}
// Run restore once at module load (before any API hits)
_restoreMarketState();

// ==================== ORB BACKFILL ====================
// If the server starts after 09:30 IST and ORB is still null (no in-process
// capture this session, no persisted state from earlier today), pull today's
// 1-min index candles from the feed and compute the 09:15-09:30 ORB ourselves.
// Without this, every late restart wastes the trading day (root cause of
// multiple failed paper-validation attempts).
async function _backfillORBFromCandles() {
  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  const hh = istNow.getUTCHours();
  const mm = istNow.getUTCMinutes();
  const afterORBWindow = (hh > 9) || (hh === 9 && mm >= 30);
  if (!afterORBWindow) return;     // ORB will be captured live by tick handler

  const today = istNow.toISOString().slice(0, 10);
  const fetchOne = async (securityId, label) => {
    try {
      const r = await live.client._post('/v2/charts/intraday', {
        securityId: String(securityId),
        exchangeSegment: 'IDX_I',
        instrument: 'INDEX',
        interval: '1',
        fromDate: today,
        toDate: today,
      });
      const ts = r?.timestamp || [];
      // This request already exists to recover the opening range. Preserve its
      // real minute closes for the overview instead of asking for them again.
      const history = dashboardData.historyFromCandles(r);
      if (history.length) _indexCandleHistory[label] = history;
      const hi = r?.high || [];
      const lo = r?.low  || [];
      let oH = null, oL = null, dH = null, dL = null;
      // Rolling structures for the H/L break path (post-ORB only — the trend
      // detector cares about who's breaking *after* the opening range prints).
      let rollingHi = null, rollingLo = null;
      const highPath = [], lowPath = [];
      for (let i = 0; i < ts.length; i++) {
        const candleMs = Number(ts[i]) * 1000;
        const istCandle = new Date(candleMs + 5.5 * 3600 * 1000);
        const ch = istCandle.getUTCHours();
        const cm = istCandle.getUTCMinutes();
        const cHi = Number(hi[i]);
        const cLo = Number(lo[i]);
        const inORB = (ch === 9 && cm >= 15 && cm < 30);
        if (inORB) {
          if (oH === null || cHi > oH) oH = cHi;
          if (oL === null || cLo < oL) oL = cLo;
        }
        if (ch >= 9) {
          if (dH === null || cHi > dH) dH = cHi;
          if (dL === null || cLo < dL) dL = cLo;
        }
        // Build break path starting from 9:30 (after ORB window)
        const postORB = ch > 9 || (ch === 9 && cm >= 30);
        if (postORB) {
          if (rollingHi === null) { rollingHi = cHi; rollingLo = cLo; }
          if (cHi > rollingHi) { rollingHi = cHi; highPath.push({ t: candleMs, p: cHi }); }
          if (cLo < rollingLo) { rollingLo = cLo; lowPath.push ({ t: candleMs, p: cLo }); }
        }
      }
      return { orbHigh: oH, orbLow: oL, dayHigh: dH, dayLow: dL, highPath, lowPath, rollingHi, rollingLo, label };
    } catch (err) {
      console.log(`[orb-backfill] ${label} failed: ${err.message}`);
      return null;
    }
  };
  // Apply break path into _hlRecord so /api/trend has data immediately.
  const applyHL = (instKey, fetched) => {
    if (!fetched || (!fetched.highPath.length && !fetched.lowPath.length)) return;
    const r = _hlRecord[instKey];
    if (!r) return;
    r.date = today;
    if (fetched.rollingHi && (r.high === 0 || fetched.rollingHi > r.high)) {
      r.high = fetched.rollingHi; r.highAt = fetched.highPath.at(-1)?.t || Date.now();
    }
    if (fetched.rollingLo && (r.low === 0 || fetched.rollingLo < r.low)) {
      r.low = fetched.rollingLo; r.lowAt = fetched.lowPath.at(-1)?.t || Date.now();
    }
    // Merge: only append breaks newer than what we already have
    const lastHiT = r.highPath.at(-1)?.t || 0;
    const lastLoT = r.lowPath .at(-1)?.t || 0;
    for (const e of fetched.highPath) if (e.t > lastHiT) r.highPath.push(e);
    for (const e of fetched.lowPath)  if (e.t > lastLoT) r.lowPath .push(e);
    if (r.highPath.length > 50) r.highPath = r.highPath.slice(-50);
    if (r.lowPath .length > 50) r.lowPath  = r.lowPath .slice(-50);
    console.log(`📈 Backfilled ${instKey} H/L breaks: ${fetched.highPath.length} highs, ${fetched.lowPath.length} lows`);
  };

  // Always fetch so we can backfill H/L break paths even if ORB was restored
  // from disk. Skip the ORB write itself if already populated.
  const sx = await fetchOne(INDEX_ID.SENSEX, 'SENSEX');
  if (sx) {
    if ((orbHigh === null || orbLow === null) && sx.orbHigh && sx.orbLow) {
      orbHigh = sx.orbHigh; orbLow = sx.orbLow;
      console.log(`📊 Backfilled SENSEX ORB: ${orbHigh}/${orbLow}`);
    }
    // Day H/L: always merge the full-day extreme from the feed, regardless of
    // whether ORB was restored from disk. Take the widest range so a restart
    // never loses an earlier high/low that today's live ticks haven't re-hit.
    if (sx.dayHigh && (dayHigh === null || sx.dayHigh > dayHigh)) dayHigh = sx.dayHigh;
    if (sx.dayLow  && (dayLow  === null || sx.dayLow  < dayLow))  dayLow  = sx.dayLow;
    console.log(`📊 SENSEX Day H/L: ${dayHigh}/${dayLow}`);
    applyHL('SENSEX', sx);
  }
  const nf = await fetchOne(INDEX_ID.NIFTY, 'NIFTY');
  if (nf) {
    if ((niftyOrbHigh === null || niftyOrbLow === null) && nf.orbHigh && nf.orbLow) {
      niftyOrbHigh = nf.orbHigh; niftyOrbLow = nf.orbLow;
      console.log(`📊 Backfilled NIFTY ORB: ${niftyOrbHigh}/${niftyOrbLow}`);
    }
    if (nf.dayHigh && (niftyDayHigh === null || nf.dayHigh > niftyDayHigh)) niftyDayHigh = nf.dayHigh;
    if (nf.dayLow  && (niftyDayLow  === null || nf.dayLow  < niftyDayLow))  niftyDayLow  = nf.dayLow;
    console.log(`📊 NIFTY Day H/L: ${niftyDayHigh}/${niftyDayLow}`);
    applyHL('NIFTY', nf);
  }
  if (sx || nf) _persistMarketState();

  // Holiday/weekend warning — if both fetches returned but with no ORB data,
  // it's a non-trading day. Surface explicitly so engine ticks don't fire blind.
  const istDay = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCDay();
  const isWeekend = istDay === 0 || istDay === 6;
  const sxEmpty = !sx?.orbHigh && !sx?.orbLow;
  const nfEmpty = !nf?.orbHigh && !nf?.orbLow;
  if (sxEmpty && nfEmpty) {
    console.log(`⚠ ORB backfill returned no candles — ${isWeekend ? 'weekend' : 'likely market holiday'} or pre-open. Engine signals will WAIT until live ticks build.`);
  }
}
// Fire on boot — give the broker client 3s to finish its handshake first.
setTimeout(() => { _backfillORBFromCandles().catch(() => {}); }, 3000);

// ==================== API ROUTES ====================

// Get live Sensex data (broker feed or demo fallback)
app.get("/api/sensex", async (req, res) => {
  try {
    const quote = await _withTimeout(live.getSensexPrice(), QUOTE_TIMEOUT_MS, 'SENSEX quote');
    const price = Number(quote.price);
    const volume = Number(quote.volume);
    _livePrice = price;
    _livePriceAt = Date.now();
    _observeIndexQuote('SENSEX', quote);
    _updateHL('SENSEX', price);

    const now = new Date();
    const session = getMarketSession(now);
    const hour = session.istHour;
    const minute = session.istMinute;

    if (!session.inMarketHours) {
      clearSignalsForClosedMarket(session);
      return res.json({
        price: price.toFixed(2),
        orbHigh: orbHigh ? orbHigh.toFixed(2) : "--",
        orbLow: orbLow ? orbLow.toFixed(2) : "--",
        dayHigh: dayHigh ? dayHigh.toFixed(2) : "--",
        dayLow:  dayLow  ? dayLow.toFixed(2)  : "--",
        vwap: vwap > 0 ? vwap.toFixed(2) : price.toFixed(2),
        signal: "WAIT",
        confidence: 0,
        suggestedStrike: "--",
        target: "--",
        botRunning: botRunning,
        tradesToday: _dayCounter.count('SENSEX'),
        marketOpen: false,
        marketStatus: session.status,
        time: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
        source: DATA_SOURCE
      });
    }

    // Store data — cap at 300 ticks to prevent memory growth
    prices.push(price);   if (prices.length  > 300) prices.shift();
    volumes.push(volume); if (volumes.length > 300) volumes.shift();

    // ORB Calculation (First 15 min: 9:15-9:30 AM) — persisted to disk so
    // mid-session restart can't wipe it (see _persistMarketState).
    let _changed = false;
    if (hour === 9 && minute <= 30) {
      if (orbHigh === null || price > orbHigh) { orbHigh = price; _changed = true; }
      if (orbLow === null || price < orbLow)   { orbLow  = price; _changed = true; }
    }

    // Day High / Low (full session)
    if (hour >= 9) {
      if (dayHigh === null || price > dayHigh) { dayHigh = price; _changed = true; }
      if (dayLow  === null || price < dayLow)  { dayLow  = price; _changed = true; }
    }
    if (_changed) {
      _persistMarketState();
      if (orbHigh && orbLow) redisStore.saveORB('SENSEX', orbHigh, orbLow).catch(() => {});
    }

    // Calculate VWAP
    vwap = calculateVWAP(prices, volumes);

    // Check volume spike
    const volumeSpike = checkVolumeSpike(volume);

    // Trend from recent price history vs VWAP — required for full scoring (15pt)
    const sensexTrend = prices.length >= 5 ? detectTrend(prices, vwap) : null;

    // Index feeds carry no volume (the feed returns 0) — flag it so the volume gate
    // stays neutral instead of silently costing 20 pts and delaying entries.
    const sensexVolAvailable = volumes.slice(-10).some(v => Number(v) > 0);

    // Get AI Signal
    const aiResult = aiDecision(price, orbHigh, orbLow, vwap, volumeSpike, hour, minute,
      { trend: sensexTrend?.direction, volumeAvailable: sensexVolAvailable });
    currentSignal = aiResult.signal;
    confidence = aiResult.confidence;
    _lastAiResult = aiResult;

    // Suggest strike
    if (currentSignal === "CALL" || currentSignal === "PUT") {
      const strikes = getSuggestedStrike(price, currentSignal);
      suggestedStrike = confidence >= 85 ? strikes.otm : strikes.atm;
      targetMultiplier = confidence >= 90 ? "10X-50X" : confidence >= 80 ? "5X-10X" : "2X-5X";
    } else {
      suggestedStrike = "--";
      targetMultiplier = "--";
    }

    res.json({
      price: price.toFixed(2),
      orbHigh: orbHigh ? orbHigh.toFixed(2) : "--",
      orbLow: orbLow ? orbLow.toFixed(2) : "--",
      dayHigh: dayHigh ? dayHigh.toFixed(2) : "--",
      dayLow:  dayLow  ? dayLow.toFixed(2)  : "--",
      vwap: vwap.toFixed(2),
      signal: currentSignal,
      confidence: confidence,
      suggestedStrike: suggestedStrike,
      target: targetMultiplier,
      botRunning: botRunning,
      tradesToday: _dayCounter.count('SENSEX'),
      marketOpen: true,
      marketStatus: session.status,
      time: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })
    });

  } catch (error) {
    // Fallback: use Yahoo Finance price so dashboard always works
    try {
      const yPrice = await getLivePrice();
      const now2 = new Date();
      const session = getMarketSession(now2);
      const sig = publicSignalFor('SENSEX', session);
      res.json({
        price: yPrice.toFixed(2),
        orbHigh: orbHigh ? orbHigh.toFixed(2) : "--",
        orbLow:  orbLow  ? orbLow.toFixed(2)  : "--",
        dayHigh: dayHigh ? dayHigh.toFixed(2) : "--",
        dayLow:  dayLow  ? dayLow.toFixed(2)  : "--",
        vwap:    vwap > 0 ? vwap.toFixed(2)   : yPrice.toFixed(2),
        signal:  sig.signal,
        confidence: sig.confidence,
        suggestedStrike: sig.suggestedStrike,
        target: sig.target,
        botRunning, tradesToday: _dayCounter.count('SENSEX'),
        marketOpen: session.inMarketHours,
        marketStatus: session.status,
        time: now2.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
        source: 'yahoo_fallback'
      });
    } catch (e2) {
      console.error("Error fetching data:", error.message);
      res.status(500).json({ error: "Failed to fetch data" });
    }
  }
});

// ==================== NIFTY LIVE DATA ====================
app.get("/api/nifty", async (req, res) => {
  try {
    let quote;
    let source = DATA_SOURCE;
    try {
      quote = await _withTimeout(live.getNiftyPrice(), QUOTE_TIMEOUT_MS, 'NIFTY quote');
    } catch (_) {
      const yp = await _fetchYahooNiftyPrice();
      if (yp > 10000) {
        quote = { price: yp, volume: 0 };
        source = 'yahoo_fallback';
      } else if (_niftyLivePriceAt && _niftyLivePrice > 10000) {
        quote = { price: _niftyLivePrice, volume: 0 };
        source = 'cache';
      } else {
        throw _;
      }
    }
    const price  = Number(quote.price);
    const volume = Number(quote.volume);
    _niftyLivePrice = price;
    if (source !== 'cache') {
      _niftyLivePriceAt = source === 'yahoo_fallback' ? _yahooNiftyPriceAt : Date.now();
      _observeIndexQuote('NIFTY', { ...quote, at: _niftyLivePriceAt }, source);
    }
    _updateHL('NIFTY', price);  // H/L break tracker with option-chain snapshots

    const now    = new Date();
    const session = getMarketSession(now);
    const hour   = session.istHour;
    const minute = session.istMinute;

    if (!session.inMarketHours) {
      clearSignalsForClosedMarket(session);
      return res.json({
        price: price.toFixed(2),
        orbHigh: niftyOrbHigh ? niftyOrbHigh.toFixed(2) : '--',
        orbLow:  niftyOrbLow  ? niftyOrbLow.toFixed(2)  : '--',
        dayHigh: niftyDayHigh ? niftyDayHigh.toFixed(2) : '--',
        dayLow:  niftyDayLow  ? niftyDayLow.toFixed(2)  : '--',
        vwap:    niftyVwap > 0 ? niftyVwap.toFixed(2) : price.toFixed(2),
        signal:          'WAIT',
        confidence:      0,
        suggestedStrike: '--',
        target:          '--',
        botRunning,
        tradesToday: _dayCounter.count('NIFTY'),
        marketOpen: false,
        marketStatus: session.status,
        time: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
        source
      });
    }

    niftyPrices.push(price);   if (niftyPrices.length  > 300) niftyPrices.shift();
    niftyVolumes.push(volume); if (niftyVolumes.length > 300) niftyVolumes.shift();

    let _niftyChanged = false;
    if (hour === 9 && minute <= 30) {
      if (niftyOrbHigh === null || price > niftyOrbHigh) { niftyOrbHigh = price; _niftyChanged = true; }
      if (niftyOrbLow  === null || price < niftyOrbLow)  { niftyOrbLow  = price; _niftyChanged = true; }
    }
    if (hour >= 9) {
      if (niftyDayHigh === null || price > niftyDayHigh) { niftyDayHigh = price; _niftyChanged = true; }
      if (niftyDayLow  === null || price < niftyDayLow)  { niftyDayLow  = price; _niftyChanged = true; }
    }
    if (_niftyChanged) {
      _persistMarketState();
      if (niftyOrbHigh && niftyOrbLow) redisStore.saveORB('NIFTY', niftyOrbHigh, niftyOrbLow).catch(() => {});
    }

    niftyVwap = calculateVWAP(niftyPrices, niftyVolumes);
    const volumeSpike = niftyVolumes.length >= 5
      ? volume > (niftyVolumes.slice(-10).reduce((a, b) => a + b, 0) / Math.min(niftyVolumes.length, 10)) * 1.5
      : false;

    // Trend from recent price history vs VWAP (BULLISH / BEARISH / SIDEWAYS).
    // Without this, aiDecision was capped at ~70 — never reaching 75 threshold.
    const niftyTrend = niftyPrices.length >= 5 ? detectTrend(niftyPrices, niftyVwap) : null;
    // Index feeds carry no volume — keep the volume gate neutral (see ai.js).
    const niftyVolAvailable = niftyVolumes.slice(-10).some(v => Number(v) > 0);
    const aiResult = aiDecision(price, niftyOrbHigh, niftyOrbLow, niftyVwap, volumeSpike, hour, minute,
      { trend: niftyTrend?.direction, volumeAvailable: niftyVolAvailable });
    niftySignal     = aiResult.signal;
    niftyConfidence = aiResult.confidence;
    _lastNiftyAiResult = aiResult;

    if (niftySignal === 'CALL' || niftySignal === 'PUT') {
      const atm = Math.round(price / 50) * 50;
      niftySuggestedStrike = niftySignal === 'CALL' ? `${atm + 50} CE` : `${atm - 50} PE`;
      niftyTargetMultiplier = niftyConfidence >= 90 ? '10X-50X' : niftyConfidence >= 80 ? '5X-10X' : '2X-5X';
    } else {
      niftySuggestedStrike = '--'; niftyTargetMultiplier = '--';
    }

    res.json({
      price: price.toFixed(2),
      orbHigh: niftyOrbHigh ? niftyOrbHigh.toFixed(2) : '--',
      orbLow:  niftyOrbLow  ? niftyOrbLow.toFixed(2)  : '--',
      dayHigh: niftyDayHigh ? niftyDayHigh.toFixed(2) : '--',
      dayLow:  niftyDayLow  ? niftyDayLow.toFixed(2)  : '--',
      vwap:    niftyVwap.toFixed(2),
      signal:          niftySignal,
      confidence:      niftyConfidence,
      suggestedStrike: niftySuggestedStrike,
      target:          niftyTargetMultiplier,
      botRunning,
      tradesToday: _dayCounter.count('NIFTY'),
      marketOpen: true,
      marketStatus: session.status,
      time: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
      source
    });
  } catch (err) {
    console.error('[nifty] fetch error:', err && err.message ? err.message : err);
    if (!res.headersSent) {
      const session = getMarketSession();
      const cached = _niftyLivePriceAt && _niftyLivePrice > 10000 ? _niftyLivePrice : 0;
      if (cached) {
        clearSignalsForClosedMarket(session);
        return res.json({
          price: cached.toFixed(2),
          orbHigh: niftyOrbHigh ? niftyOrbHigh.toFixed(2) : '--',
          orbLow:  niftyOrbLow  ? niftyOrbLow.toFixed(2)  : '--',
          dayHigh: niftyDayHigh ? niftyDayHigh.toFixed(2) : '--',
          dayLow:  niftyDayLow  ? niftyDayLow.toFixed(2)  : '--',
          vwap:    niftyVwap > 0 ? niftyVwap.toFixed(2) : cached.toFixed(2),
          signal: 'WAIT',
          confidence: 0,
          suggestedStrike: '--',
          target: '--',
          botRunning,
          tradesToday: _dayCounter.count('NIFTY'),
          marketOpen: session.inMarketHours,
          marketStatus: session.status,
          time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
          source: 'cache'
        });
      }
      res.status(500).json({ error: 'Failed to fetch NIFTY data' });
    }
  }
});

app.get("/api/banknifty", async (req, res) => {
  try {
    let quote;
    let source = DATA_SOURCE;
    try {
      quote = await _withTimeout(live.getBankNiftyPrice(), QUOTE_TIMEOUT_MS, 'BANKNIFTY quote');
    } catch (_) {
      if (_bankNiftyLivePriceAt && _bankNiftyLivePrice > 10000) {
        quote = { price: _bankNiftyLivePrice, volume: 0 };
        source = 'cache';
      } else {
        /* T263 (docs/198 §67): no live quote and none recorded since boot is "no data", not a server fault.
           Measured 10-20 holiday: Dhan's IDX_I batch had NIFTY + SENSEX but no usable BANKNIFTY price 28 times. */
        console.error('[banknifty] fetch error:', _ && _.message ? _.message : _);
        const session = getMarketSession();
        return res.status(503).json({
          error: 'Failed to fetch BANKNIFTY data', code: 'NO_QUOTE',
          reason: `no BANKNIFTY quote from the feed and none recorded since boot (${_ && _.message ? _.message : _})`,
          marketOpen: session.inMarketHours, marketStatus: session.status,
        });
      }
    }
    const price = Number(quote.price);
    const volume = Number(quote.volume || 0);
    _bankNiftyLivePrice = price;
    if (source !== 'cache') {
      _bankNiftyLivePriceAt = Date.now();
      _observeIndexQuote('BANKNIFTY', quote, source);
    }
    _updateHL('BANKNIFTY', price);

    const now = new Date();
    const session = getMarketSession(now);
    const vwap = price;
    const atm = Math.round(price / 100) * 100;

    res.json({
      price: price.toFixed(2),
      orbHigh: '--',
      orbLow: '--',
      dayHigh: '--',
      dayLow: '--',
      vwap: vwap.toFixed(2),
      signal: 'WAIT',
      confidence: 0,
      suggestedStrike: `${atm} CE / ${atm} PE`,
      target: '--',
      botRunning,
      tradesToday: 0,
      marketOpen: session.inMarketHours,
      marketStatus: session.status,
      time: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
      volume,
      source
    });
  } catch (err) {
    console.error('[banknifty] fetch error:', err && err.message ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch BANKNIFTY data' });
  }
});

// Start bot
app.post("/api/bot/start", (req, res) => {
  botRunning = true;
  console.log("🚀 Bot STARTED");
  res.json({ status: "Bot started", running: true });
});

// Stop bot
app.post("/api/bot/stop", (req, res) => {
  botRunning = false;
  console.log("🛑 Bot STOPPED");
  res.json({ status: "Bot stopped", running: false });
});

// Get bot status
app.get("/api/bot/status", (req, res) => {
  res.json({
    running: botRunning,
    tradesToday: _dayCounter.count('SENSEX'),
    maxTradesPerDay: parseInt(process.env.MAX_TRADES_PER_DAY || 2),
    currentSignal: currentSignal,
    confidence: confidence
  });
});

// Execute trade via the broker (semi-auto: user confirms)
app.post("/api/trade/execute", async (req, res) => {
  const { securityId, strike, type, quantity } = req.body;

  const maxTrades = _maxTradesPerDay();
  if (_tradesToday('SENSEX') >= maxTrades) {
    return res.status(400).json({
      error: `Daily trade limit reached (${maxTrades}/${maxTrades})`
    });
  }

  if (!botRunning) {
    return res.status(400).json({ error: "Bot is not running" });
  }

  if (!securityId) {
    return res.status(400).json({ error: "securityId required (the broker's option contract id)" });
  }

  try {
    const tradeMode = process.env.TRADE_MODE || 'paper';
    if (tradeMode !== 'live') {
      _incrementTrades('SENSEX');
      tradeHistory.push({
        time: new Date().toLocaleTimeString(),
        securityId,
        strike,
        type,
        quantity: Number(quantity) || 10,
        orderId: `PAPER-${Date.now()}`,
        status: 'PAPER'
      });
      console.log(`[trade] PAPER: ${type} ${strike}`);
      return res.json({ status: 'PAPER', orderId: tradeHistory[tradeHistory.length - 1].orderId, trade: { securityId, strike, type } });
    }

    /* Phase 2.3 — through the chokepoint. A manual trade is still a trade: it
       is evaluated against the same limits as an engine's, because the reason
       a limit exists does not change when a human presses the button. */
    const orderResult = await placeGuarded({
      broker: guardedBroker,
      intent: {
        strategy: 'MANUAL', instrument: 'SENSEX',
        strike: Number(strike) || null, optionType: type || null, side: 'BUY',
        expiry: (() => { try { return instrumentRegistry.nextExpiry('SENSEX') || null; } catch (_) { return null; } })(),
        stopDistance: null, lotSize: null,
        requestedLots: null,
        marginVerdict: null,
      },
      state: _riskStateNow(),
      order: {
        securityId,
        exchangeSegment: 'BSE_FNO',
        transactionType: 'BUY',
        productType: 'INTRADAY',
        orderType: 'MARKET',
        quantity: Number(quantity) || 10
      },
    });

    _incrementTrades('SENSEX');
    tradeHistory.push({
      time: new Date().toLocaleTimeString(),
      securityId,
      strike,
      type,
      quantity: Number(quantity) || 10,
      orderId: orderResult.orderId,
      status: orderResult.status
    });

    console.log(`[trade] ${orderResult.status}: ${type} ${strike} (${orderResult.orderId})`);
    res.json({ status: orderResult.status, orderId: orderResult.orderId, trade: { securityId, strike, type } });
  } catch (error) {
    console.error("Trade execution error:", error.message);
    res.status(500).json({ error: "Trade execution failed", detail: error.message });
  }
});

// Get trade history
app.get("/api/trades", (req, res) => {
  res.json({
    tradesToday: _dayCounter.count('SENSEX'),
    history: tradeHistory
  });
});

// Get ORB levels
app.get("/api/orb", (req, res) => {
  res.json({
    high: orbHigh ? orbHigh.toFixed(2) : "--",
    low: orbLow ? orbLow.toFixed(2) : "--",
    calculated: orbHigh !== null && orbLow !== null
  });
});

// Get VWAP
app.get("/api/vwap", (req, res) => {
  res.json({
    value: vwap.toFixed(2)
  });
});

// Signal detail — JSON consumed by AmiBroker AFL PollSignalDetail()
// Fields are extracted in order: entry, sl, t2, t3, reason.
// Friday 5× preset: t3 = 5× entry (primary target), t2 = 2× entry (partial book).
app.get("/api/signal", (req, res) => {
  /* T178 (2026-10-13): SENSEX ONLY by design (the AFL above). ?inst=<another index> used to get the SENSEX
     signal silently; now it is refused, and the body names its instrument at the END (nothing the AFL reads moved). */
  const inst = req.query.inst ? String(req.query.inst).trim().toUpperCase() : null;
  if (inst && inst !== 'SENSEX') {
    /* owner 2026-10-14 (T216): intended — the wording lives in config/signal-routes.json (the page shows uiText) */
    let rt = null;
    try { rt = require('./safe-write').readJsonSync(require('path').join(__dirname, 'config', 'signal-routes.json'), { fallback: null }); } catch (e) { _noteCatch('signal-routes config (built-in wording used)', e); }
    const c = (rt && rt['/api/signal']) || {};
    const other = c.otherIndex && Object.prototype.hasOwnProperty.call(c.otherIndex, inst) ? c.otherIndex[inst] : null;
    return res.status(400).json({ ok: false, error: 'SENSEX_ONLY', inst, byDesign: c.byDesign !== false,
      message: c.uiText || 'Signal: SENSEX only (by design)',
      use: other, useWhy: c.otherIndexWhy || null,
      detail: c.why || '/api/signal is the AmiBroker SENSEX poll; it never answers for another index',
      config: 'config/signal-routes.json' });
  }
  const session = getMarketSession();
  const sig = publicSignalFor('SENSEX', session);
  let entry = 0, sl = 0;
  if (openPosition && openPosition.entryPrice > 0) {
    entry = openPosition.entryPrice;
    sl    = openPosition.sl || entry * 0.65;
  }
  const t2 = entry > 0 ? +(entry * 2).toFixed(2) : 0;
  const t3 = entry > 0 ? +(entry * 5).toFixed(2) : 0;

  res.json({
    signal:     sig.signal,
    confidence: sig.confidence,
    strike:     sig.suggestedStrike,
    target:     sig.target,
    entry:      +entry.toFixed(2),
    sl:         +sl.toFixed(2),
    t2,
    t3,
    reason:     sig.signal === 'WAIT' ? 'NO_SIGNAL' : `${sig.signal}_BREAKOUT`,
    marketOpen: session.inMarketHours,
    marketStatus: session.status,
    primaryMultiple: 5,
    inst: 'SENSEX'
  });
});

// Frontend runtime config
app.get("/api/config", (_req, res) => {
  res.json({
    apiBaseUrl: process.env.PUBLIC_API_BASE_URL || "",
    mode: process.env.TRADE_MODE || "paper",
    maxTradesPerDay: parseInt(process.env.MAX_TRADES_PER_DAY || 2, 10)
  });
});

/* ==================== THE DHAN OAUTH ROUTES ARE GONE ====================
 *
 * /api/dhan/login and /api/dhan/oauth-callback drove Dhan's consent flow and
 * wrote the returned JWT back into .env. That flow is retired: the token is
 * minted by TOTP into data/dhan-token.json (docs/240) and renewed by
 * _dhanTokenCheck. Deleting the routes outright would answer a bookmarked link
 * with a bare "Cannot GET", which reads like a broken build, so they answer
 * 410 Gone and say where the token status lives. (T223: the old text said the
 * account was closed and the bot ran on Upstox only — false since the Dhan move.) */
app.get(['/api/dhan/login', '/api/dhan/oauth-callback', '/api/dhan/token-status'], (_req, res) => {
  res.status(410).json({
    ok: false,
    error: 'The Dhan OAuth consent flow is retired: the token is minted by TOTP into data/dhan-token.json and renewed automatically.',
    tokenStatus: '/api/health (field: token) or /api/broker/token-status',
    connectorStats: '/api/broker-stats',
  });
});

// Decode the JWT to extract `exp` (seconds since epoch). Returns null on
// any parse error — token might be missing, malformed, or non-JWT.
function _decodeTokenExp() {
  return Number(statusForConnector(CONNECTOR_NAME)?.payload?.exp || 0) || null;
}

/* The token of the connector this process DECLARED — not a fixed vendor's.
   Until 2026-09-18 this read DHAN_ACCESS_TOKEN unconditionally, so /api/health
   reported "expired 2026-07-06" on a bot that was in fact running on a live
   Upstox token good until 2027. A panel that invents an outage is worse than no
   panel: it hides the expiry that would be a real one. */
function _tokenStatus() {
  const apiAuth = live?.client?.getAuthStatus?.();
  return {
    ...statusForConnector(CONNECTOR_NAME),
    serverValid: apiAuth?.blocked ? false : (live?.connected ? true : null),
    serverError: apiAuth?.blocked ? apiAuth.message : null,
  };
}

app.get('/api/broker/token-status', (req, res) => res.json(_tokenStatus()));

// Daily 08:30 IST token expiry check. If <2h remain, log a console banner.
// Use a 1-minute interval to
// catch the 08:30 IST window regardless of restart time.
let _tokenWarnedDate = '';
setInterval(async () => {
  try {
    const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
    const hh = istNow.getUTCHours();
    const mm = istNow.getUTCMinutes();
    const dayStr = istNow.toISOString().slice(0, 10);
    if (hh !== 8 || mm !== 30 || _tokenWarnedDate === dayStr) return;
    _tokenWarnedDate = dayStr;
    const st = _tokenStatus();
    if (st.valid && st.hoursLeft > 2) return;
    const who = (st.connector || 'broker').toUpperCase();
    const msg = st.valid
      ? `⚠ ${who} token expires in ${st.hoursLeft}h (${st.expiresAtIST}). Renew it in the broker's developer console before market open.`
      : st.valid === null
        ? `⚠ ${who} token state unknown — ${st.reason}. This is "not known", not "expired".`
        : `⛔ ${who} token INVALID (${st.reason}). Renew it in the broker's developer console.`;
    console.log('\n' + '='.repeat(70) + '\n  ' + msg + '\n' + '='.repeat(70) + '\n');

  } catch (_) { /* never crash on monitor */ }
}, 60 * 1000);

// Health check
app.get("/api/health", (req, res) => {
  const source = live instanceof UpstoxConnector ? 'Upstox' : live instanceof KotakNeoConnector ? 'Kotak Neo' : CONNECTOR_NAME;
  res.json({
    status: "OK",
    mode: live.connected ? `DATA (${source})` : "DISCONNECTED",
    tradeMode: process.env.TRADE_MODE || "paper",
    autoTrading: {
      sensex: engine?.autoEnabled ?? false,
      nifty: niftyEngine?.autoEnabled ?? false
    },
    connector: source,
    token: _tokenStatus(),
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// ==================== DATA-SOURCE WATCHDOG ====================
// A trading bot must NEVER silently run on stale/fallback data. (This session a
// zombie process held the port for ~13.6h on an expired token: prices fell back
// to Yahoo and every option chain 401'd, with zero visible warning.) This probes
// the live connector every 60s — a real price quote AND a real option chain — and
// classifies the data source HEALTHY / DEGRADED / DOWN. On any state change it
// logs loudly so an outage surfaces immediately.
let _dataHealth = {
  status: 'UNKNOWN', since: Date.now(), reasons: [], priceLive: null, chainOk: null,
  connector: DATA_SOURCE, lastOkAt: 0, lastProbeAt: 0
};

/* How long a chain stays evidence that the feed is alive. The sweep can hold the
   lane for about 45 s at Dhan's one-every-3-seconds floor, so three minutes is well
   clear of normal queueing and still catches a real outage quickly. */
const CHAIN_FRESH_MS = Number(process.env.CHAIN_FRESH_MS || 180000);

async function _probeDataHealth() {
  const reasons = [];
  let priceLive = false, chainOk = false;
  try {
    const q = await _withTimeout(live.getNiftyPrice(), 4000, 'probe price');
    if (q && Number(q.price) > 10000) priceLive = true; else reasons.push('price: no live quote');
  } catch (e) { reasons.push('price: ' + String(e.message || 'fail').slice(0, 70)); }
  try {
    const c = await _withTimeout(live.getNiftyOptionChain(), 6000, 'probe chain');
    if (c && Array.isArray(c.strikes) && c.strikes.length) chainOk = true; else reasons.push('chain: empty');
  } catch (e) {
    /* See the note above: a timeout here usually means our own rate limiter, not the
       broker. Ask when a chain last ARRIVED before calling the feed degraded. */
    const lastAt = typeof live.lastChainAt === 'function' ? live.lastChainAt('NIFTY') : null;
    const ageMs = lastAt ? Date.now() - lastAt : null;
    if (ageMs !== null && ageMs < CHAIN_FRESH_MS) {
      chainOk = true;
      reasons.push(`chain: probe queued behind the rate limiter; last chain arrived ${Math.round(ageMs / 1000)}s ago`);
    } else {
      reasons.push('chain: ' + String(e.message || 'fail').slice(0, 90) + (ageMs === null ? '' : ' (last chain ' + Math.round(ageMs / 1000) + 's ago)'));
    }
  }

  const status = (priceLive && chainOk) ? 'HEALTHY' : (!priceLive && !chainOk) ? 'DOWN' : 'DEGRADED';
  const prev = _dataHealth.status;
  const now = Date.now();
  _dataHealth = {
    status, since: status === prev ? _dataHealth.since : now, reasons,
    priceLive, chainOk, connector: DATA_SOURCE,
    lastOkAt: status === 'HEALTHY' ? now : _dataHealth.lastOkAt, lastProbeAt: now
  };

  if (status !== prev && prev !== 'UNKNOWN') {
    const emoji = status === 'HEALTHY' ? '✅' : status === 'DEGRADED' ? '⚠️' : '⛔';
    const msg = `${emoji} Data source ${status} (${DATA_SOURCE})` + (reasons.length ? `\n${reasons.join('; ')}` : '');
    console.log('\n' + '='.repeat(70) + '\n  ' + msg + '\n' + '='.repeat(70) + '\n');
  }
}
setTimeout(() => { _probeDataHealth().catch(() => {}); }, 12000);
setInterval(() => { _probeDataHealth().catch(() => {}); }, 60 * 1000);

app.get('/api/data-health', (req, res) => res.json(_dataHealth));

// ==================== CRASH LOG ANALYTICS ====================
const CrashAnalyzer = require('./crash-analyzer');
const crashAnalyzer = new CrashAnalyzer();

app.get('/api/crashes/report', (req, res) => {
  const hours = parseInt(req.query.hours || '24', 10);
  const report = crashAnalyzer.report(hours);
  res.json(report);
});

// ==================== AI ADVISOR HIT-RATE ====================
// Mature logged AI signals against the latest spot every 2 min (15-min hold
// window) so the otherwise-unbacktested advisors get a real, measured win-rate.
setInterval(async () => {
  try {
    const [sx, nf] = await Promise.all([
      getLivePrice().catch(() => 0),
      getLiveNiftyPrice().catch(() => 0)
    ]);
    if (sx > 0) aiLogger.evaluate('SENSEX', sx);
    if (nf > 0) aiLogger.evaluate('NIFTY', nf);
  } catch (e) { _noteCatch('ai-advisor-hit-rate', e); }
}, 120 * 1000);

app.get('/api/ai-log/stats', (req, res) => res.json(aiLogger.stats()));

// Kotak Neo OTP submission (call this after server starts if OTP is sent to mobile)
app.post("/api/kotak/otp", async (req, res) => {
  const { otp } = req.body;
  if (!otp) return res.status(400).json({ error: "otp required" });
  if (!(live instanceof KotakNeoConnector)) {
    return res.status(400).json({ error: "Server is not using Kotak Neo connector" });
  }
  try {
    const result = await live.submitOTP(String(otp));
    res.json({ success: true, message: "Kotak Neo connected successfully", ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SENSIBULL-STYLE OPTION ANALYTICS ====================

const OPTION_SNAPSHOT_TTL_MS = 4000;
const _optionSnapshotCache = new Map();

/* The old DHAN_AUTH / DHAN_AUTH_BLOCKED codes are still matched: they are what an
   archived error object carries, and dropping them would make an old record read
   as a generic failure. New ones arrive from upstox-connector as UPSTOX_AUTH. */
function _optionAuthRequired(error) {
  return error?.code === 'UPSTOX_AUTH'
    || error?.code === 'BROKER_AUTH'
    || error?.code === 'DHAN_AUTH'
    || error?.code === 'DHAN_AUTH_BLOCKED'
    || error?.status === 401
    || error?.status === 403;
}

function _optionSnapshotError(res, error) {
  const authRequired = _optionAuthRequired(error);
  return res.status(authRequired ? 503 : 500).json({
    error: authRequired ? 'Broker authentication required — check the access token' : 'Failed to fetch option snapshot',
    code: authRequired ? 'BROKER_AUTH_REQUIRED' : 'OPTION_SNAPSHOT_FAILED',
    tokenStatus: authRequired ? '/api/broker/token-status' : undefined
  });
}

/* T68/T75: epoch ms the chain ARRIVED from the broker. The connector stamps `timestamp` at
   arrival (Dhan: a Date; Upstox: an ISO string); lastChainAt() is the fallback. Null if neither. */
function _chainArrivedAt(inst, chain) {
  const t = chain && chain.timestamp != null ? new Date(chain.timestamp).getTime() : NaN;
  if (Number.isFinite(t) && t > 0) return t;
  const l = live && typeof live.lastChainAt === 'function' ? Number(live.lastChainAt(inst)) : NaN;
  return Number.isFinite(l) && l > 0 ? l : null;
}

async function _buildOptionSnapshot(instrument = 'NIFTY') {
  const inst = String(instrument || 'NIFTY').toUpperCase();
  const cached = _optionSnapshotCache.get(inst);
  if (cached?.data && Date.now() - cached.at < OPTION_SNAPSHOT_TTL_MS) return cached.data;
  if (cached?.promise) return cached.promise;

  const promise = (async () => {
    const startedAt = Date.now();
    const meta = getInstrumentMeta(inst);

    // Stage 1: price getter updates the shared index H/L record.
    const price = await meta.priceGetter();
    const indexHlAt = Date.now();

    // Stage 2: fetch one real chain and update every option contract H/L record.
    const chain = await meta.chainGetter(price);
    const spot = Number(chain?.spotPrice || price || 0);
    const atmStrike = Number(chain?.atmStrike || Math.round(spot / meta.step) * meta.step);

    optionAnalyzer.spotPrice = spot;
    optionAnalyzer.strikePitch = meta.step;
    // Time-to-expiry (years) for Black-Scholes fills — from the chain's expiry @15:30 IST.
    const _bsmExp = chain?.expiry || null;
    const _bsmT = _bsmExp
      ? Math.max((new Date(_bsmExp + 'T15:30:00+05:30').getTime() - Date.now()) / (365 * 24 * 3600 * 1000), 1 / (365 * 24 * 60))
      : 0.02;
    const normalizeLeg = (leg, type, strike) => {
      if (!leg) return {};
      /* `Number(leg.ltp || 0)` was the third launderer in this one path. The
         connector zeroed the field, _numOrNull could not recover it, and this line
         re-zeroed anything that survived. All three are now null-preserving. */
      const ltp = _numOrNull(leg.ltp);
      _updateOptHL(inst, strike, type, ltp, _numOrNull(leg.high), _numOrNull(leg.low),
        _numOrNull(leg.oi), _numOrNull(leg.changeOI),
        { bid: leg.bid, ask: leg.ask, volume: leg.volume });
      const hl = _getOptHL(inst, strike, type) || {};
      // Black-Scholes fill (FREE, no extra API): Upstox leaves IV/greeks at 0 on many
      // strikes — solve implied vol from the live LTP, then derive greeks from it.
      let iv = _numOrNull(leg.iv), bsm = null;
      if (!(iv > 0) && ltp > 0.5) {
        try {
          const sig = optionAnalyzer._impliedVol(spot, strike, _bsmT, 0.065, ltp, type);
          if (sig > 0.001 && sig < 5) { iv = +(sig * 100).toFixed(2); bsm = optionAnalyzer._rawGreeks(spot, strike, _bsmT, 0.065, sig, type); }
        } catch (e) { _noteCatch('bsm-iv-solve', e); }
      }
      // C1c-9: pass `inst` so the fallback greeks use THIS instrument's real expiry
      // calendar. Previously getTimeToExpiry() hardcoded a "next Tuesday" ladder (SENSEX
      // expires Thursday), giving T = 5 days on expiry morning when the truth was 0.5.
      // `inst` is an argument, not instance state — this analyzer is a shared singleton.
      const fallback = bsm || optionAnalyzer.calculateGreeks(strike, type, spot, inst);
      /* Greek provenance, per Greek — not one label for all four.
       *
       * Measured 2026-09-02 on a live NIFTY chain, 166 legs: 91 had all four
       * from the vendor, 2 had none, and 73 — 44% — were MIXED. A single
       * `greekSource` string would have been false on nearly half the rows.
       * The vendor supplies delta on 164 of 166 legs but gamma on only 91, so
       * the mix is systematic, not noise.
       *
       * `null` is the third answer: neither the vendor nor a resolved model
       * produced a value. Both the number and its source stay null in that case;
       * an unresolved analyzer's zero placeholders are not modeled Greeks. */
      const gsrc = {};
      const metric = (name) => {
        /* The old test was `Number.isFinite(v) && v !== 0`, which was only
           meaningful BECAUSE the connector turned absences into zeros — and it was
           wrong in the other direction too: a genuine delta of exactly 0 on a
           far-OTM leg was labelled 'model' or null rather than 'feed'. Now that
           the connector returns null for absent, presence is testable directly. */
        const v = _numOrNull(leg[name]);
        if (v !== null) { gsrc[name] = 'feed'; return v; }
        // calculateGreeks marks unavailable expiry with unresolved:true and zero
        // placeholders. Honor that failure before interpreting any model number.
        const f = fallback && fallback.unresolved !== true ? _numOrNull(fallback[name]) : null;
        if (f !== null) { gsrc[name] = 'model'; return f; }
        /* THE KNOWN DEFECT, NOW FIXED. This used to return 0 with the note: "an
           unavailable Greek is reported as 0, which is indistinguishable from a
           true 0. Changing it to null is the right fix and it is a behaviour
           change for every chart and engine that reads these."
           It is that change. It was worth making because of what the 0 did:
           public/ami-heatmap.html computes (1 - |delta|) * 100 and rendered a leg
           with no delta as 100% probability of profit, in green, as the safest
           cell on the page. Consumers must read the *Src marker, or test for
           null — which is the point. */
        gsrc[name] = null;
        return null;
      };
      const greeks = { delta: metric('delta'), gamma: metric('gamma'),
                       theta: metric('theta'), vega: metric('vega') };
      return {
        ...leg,
        ltp,
        /* `Number(x || 0)` on every one of these was the last step of the chain:
           whatever the connector and _updateOptHL preserved, this re-zeroed. An
           option whose OI the vendor did not supply was published as "OI 0", which
           is what the operator saw on the Buy Low page. */
        high: _numOrNull(leg.high, hl.high, ltp),
        low: _numOrNull(leg.low, hl.low, ltp),
        oi: _numOrNull(leg.oi),
        changeOI: _numOrNull(leg.changeOI),
        volume: _numOrNull(leg.volume),
        iv,
        ivSource: iv === null ? null : (_numOrNull(leg.iv) === null ? 'bsm' : 'feed'),
        ...greeks,
        /* Read these before trusting the four numbers above. 'feed' is an
           observation, 'model' is a Black-Scholes output computed here from a
           solved IV, and null means neither existed. `ivSource` has marked IV
           this way since the beginning; the Greeks went unmarked until
           2026-09-02, which meant a model output and a market observation
           reached every consumer wearing the same name. */
        deltaSrc: gsrc.delta,
        gammaSrc: gsrc.gamma,
        thetaSrc: gsrc.theta,
        vegaSrc: gsrc.vega
      };
    };

    const strikes = (chain?.strikes || []).map((row) => ({
      strike: Number(row.strike),
      isATM: Number(row.strike) === atmStrike,
      itmCE: Number(row.strike) < atmStrike,
      itmPE: Number(row.strike) > atmStrike,
      ce: normalizeLeg(row.ce, 'CE', Number(row.strike)),
      pe: normalizeLeg(row.pe, 'PE', Number(row.strike))
    }));

    const optionHlAt = Date.now();

    // Stage 3: all analytics use the exact normalized live chain above.
    const totals = strikes.reduce((sum, row) => {
      sum.callOI += Number(row.ce?.oi || 0);
      sum.putOI += Number(row.pe?.oi || 0);
      sum.callVolume += Number(row.ce?.volume || 0);
      sum.putVolume += Number(row.pe?.volume || 0);
      if (row.isATM) {
        sum.atmCallVolume = Number(row.ce?.volume || 0);
        sum.atmPutVolume = Number(row.pe?.volume || 0);
      }
      return sum;
    }, { callOI: 0, putOI: 0, callVolume: 0, putVolume: 0, atmCallVolume: 0, atmPutVolume: 0 });

    const ratio = (numerator, denominator) => denominator > 0 ? numerator / denominator : 0;
    const pcrOI = ratio(totals.putOI, totals.callOI);
    const pcrVolume = ratio(totals.putVolume, totals.callVolume);
    const pcrATM = ratio(totals.atmPutVolume, totals.atmCallVolume);
    const pcr = {
      pcrOI: pcrOI.toFixed(3),
      pcrVolume: pcrVolume.toFixed(3),
      pcrATM: pcrATM.toFixed(3),
      totalCallOI: totals.callOI,
      totalPutOI: totals.putOI,
      totalCallVolume: totals.callVolume,
      totalPutVolume: totals.putVolume,
      interpretation: optionAnalyzer.interpretPCR(pcrOI, pcrVolume)
    };
    const maxPain = optionAnalyzer.calculateMaxPain(strikes);
    const analyticsAt = Date.now();
    const hl = _hlRecord[inst];

    return {
      spotPrice: +spot.toFixed(2),
      atmStrike,
      instrument: inst,
      // Contract identity. Without it a stored chain row cannot say WHICH series it
      // describes, and on a day carrying two live expiries it stays ambiguous forever.
      // The value was already computed above for the Black-Scholes fill and then
      // dropped here — it was never missing from the feed, only unpublished.
      expiry: _bsmExp,
      /* T68/T75: when THIS chain arrived from the broker (epoch ms), not when the snapshot
         was assembled (`ts`). Null when the connector does not say. */
      chainAt: _chainArrivedAt(inst, chain),
      source: chain?.source || DATA_SOURCE,
      timestamp: new Date(analyticsAt).toISOString(),
      ts: analyticsAt,
      highLow: hl ? {
        high: +Number(hl.high || 0).toFixed(2),
        highAt: hl.highAt || null,
        low: +Number(hl.low || 0).toFixed(2),
        lowAt: hl.lowAt || null
      } : null,
      pcr,
      maxPain,
      strikes,
      sequence: ['INDEX_HIGH_LOW', 'OPTION_HIGH_LOW_AND_LTP', 'OI_GREEKS_PCR_MAX_PAIN'],
      timings: {
        indexHighLowMs: indexHlAt - startedAt,
        optionHighLowAndLtpMs: optionHlAt - indexHlAt,
        analyticsMs: analyticsAt - optionHlAt,
        totalMs: analyticsAt - startedAt
      }
    };
  })();

  _optionSnapshotCache.set(inst, { ...(cached || {}), promise });
  try {
    const data = await promise;
    _optionSnapshotCache.set(inst, { data, at: Date.now(), promise: null });
    /* Every FRESH snapshot is observed by the data-quality gate here — at the
       one point the chain is actually built, rather than in each engine that
       consumes it. A cached read (the early return above) is deliberately not
       re-observed: counting the same snapshot twice would halve every measured
       inter-tick gap and make a dying feed look twice as lively as it is. */
    /* T68: a snapshot built from a chain arrival the connector listener already observed
       is the same chain — counting it again would halve the measured gaps. */
    if (typeof _observeChain === 'function' && !_feedAlreadyObserved(inst, data.chainAt)) _observeChain(inst, data);
    return data;
  } catch (error) {
    _optionSnapshotCache.delete(inst);
    if (typeof feedHealth !== 'undefined' && feedHealth) {
      feedHealth.notePoll({ ok: false, error: error.message });
    }
    throw error;
  }
}

app.get("/api/options/snapshot", async (req, res) => {
  try {
    res.json(await _buildOptionSnapshot(req.query.instrument || 'NIFTY'));
  } catch (error) {
    _optionSnapshotError(res, error);
  }
});

// Backward-compatible chain endpoint, now backed by the ordered live snapshot.
app.get("/api/options/chain", async (req, res) => {
  try {
    res.json(await _buildOptionSnapshot(req.query.instrument || 'NIFTY'));
  } catch (error) {
    _optionSnapshotError(res, error);
  }
});

// Get PCR (Put Call Ratio)
app.get("/api/options/pcr", async (req, res) => {
  try {
    const snapshot = await _buildOptionSnapshot(req.query.instrument || 'NIFTY');
    res.json({ ...snapshot.pcr, source: snapshot.source, timestamp: snapshot.timestamp });
  } catch (error) {
    _optionSnapshotError(res, error);
  }
});

// Get Max Pain
app.get("/api/options/maxpain", async (req, res) => {
  try {
    const snapshot = await _buildOptionSnapshot(req.query.instrument || 'NIFTY');
    res.json({ ...snapshot.maxPain, source: snapshot.source, timestamp: snapshot.timestamp });
  } catch (error) {
    _optionSnapshotError(res, error);
  }
});

// Get OI Analysis
app.get("/api/options/oi-analysis", async (req, res) => {
  try {
    // FIX: honor ?instrument/?inst and use the REAL chain (was always synthetic SENSEX).
    const inst = String(req.query.instrument || req.query.inst || 'SENSEX').toUpperCase();
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const strikes = (chain.strikes || []).map(s => ({
      strike: Number(s.strike),
      ce: { changeOI: Number(s.ce?.changeOI || 0), ltp: Number(s.ce?.ltp || 0) },
      pe: { changeOI: Number(s.pe?.changeOI || 0), ltp: Number(s.pe?.ltp || 0) },
    }));
    if (!strikes.length) {
      /* No synthetic fallback (docs/143): OI buildup from a random chain was served
         with only a `synthetic: true` flag that no page read. */
      return res.status(503).json({ ok: false, code: 'SIMULATED_DATA_REMOVED', instrument: inst,
        reason: 'no live option chain — OI buildup is not computed from invented data' });
    }
    res.json({ instrument: inst, spot: Math.round(spot), ...optionAnalyzer.analyzeOIBuildup(strikes) });
  } catch (error) {
    res.status(500).json({ error: "Failed to analyze OI" });
  }
});

// ===== Greeks Matrix: ATM-2..ATM+2 with CE/PE greeks + open position greeks =====
app.get("/api/options/greeks-matrix", async (req, res) => {
  try {
    const inst = (req.query.inst || 'SENSEX').toUpperCase();
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const interval = meta.step;
    const atm = Math.round(spot / interval) * interval;

    /* REAL chain, not option-analyzer's simulated one (docs/143). The Greeks carry
       their own *Src markers: 'feed' observed, 'model' Black-Scholes, null neither. */
    const snap = await _buildOptionSnapshot(inst);
    const chain = (snap && snap.strikes) || [];
    if (!chain.length) return res.status(503).json({ ok: false, code: 'NO_REAL_CHAIN', inst, reason: 'no live option chain — nothing is simulated in its place' });

    const offsets = [-2, -1, 0, 1, 2];
    const rows = offsets.map(off => {
      const strike = atm + off * interval;
      const row = chain.find(r => r.strike === strike);
      if (!row) return { strike, offset: off, ce: null, pe: null };
      const pick = (leg) => leg ? {
        ltp:   _numOrNull(leg.ltp),
        delta: _numOrNull(leg.delta), deltaSrc: leg.deltaSrc ?? null,
        gamma: _numOrNull(leg.gamma), gammaSrc: leg.gammaSrc ?? null,
        theta: _numOrNull(leg.theta), thetaSrc: leg.thetaSrc ?? null,
        vega:  _numOrNull(leg.vega),  vegaSrc: leg.vegaSrc ?? null,
        iv:    _numOrNull(leg.iv),    ivSource: leg.ivSource ?? null
      } : null;
      return {
        strike,
        offset: off,
        isATM: strike === atm,
        ce: pick(row.ce),
        pe: pick(row.pe)
      };
    });

    // Position greeks (if an open position matches this instrument)
    const pos = inst === 'NIFTY' ? niftyOpenPosition : openPosition;
    let position = null;
    if (pos) {
      const posRow = chain.find(r => r.strike == pos.strike);
      const leg = posRow ? (pos.type === 'CALL' || pos.type === 'CE' ? posRow.ce : posRow.pe) : null;
      if (leg) {
        const qty = pos.quantity || (pos.lots || 0) * (inst === 'NIFTY' ? 65 : 20);
        position = {
          strike: pos.strike,
          type:   pos.type,
          qty,
          delta: +(parseFloat(leg.delta) * qty).toFixed(2),
          gamma: +(parseFloat(leg.gamma) * qty).toFixed(4),
          theta: +(parseFloat(leg.theta) * qty).toFixed(2),
          vega:  +(parseFloat(leg.vega)  * qty).toFixed(2),
          iv:    +parseFloat(leg.iv).toFixed(2)
        };
      }
    }

    // ATM summary
    const atmRow = rows.find(r => r.isATM);
    const summary = atmRow ? {
      atmStrike: atm,
      atmIV:     atmRow.ce && atmRow.pe ? +((atmRow.ce.iv + atmRow.pe.iv) / 2).toFixed(2) : null,
      atmCeDelta: atmRow.ce ? atmRow.ce.delta : null,
      atmPeDelta: atmRow.pe ? atmRow.pe.delta : null,
      atmGamma:  atmRow.ce ? atmRow.ce.gamma : null,
      atmThetaTotal: atmRow.ce && atmRow.pe ? +(atmRow.ce.theta + atmRow.pe.theta).toFixed(2) : null
    } : null;

    res.json({ inst, spot: +spot.toFixed(2), atm, interval, rows, position, summary, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: 'Failed to build greeks matrix', detail: err.message });
  }
});

// Get Greeks for specific strike
app.get("/api/options/greeks", async (req, res) => {
  try {
    const { strike, type } = req.query;
    const spotPrice = await getLivePrice();
    /* REAL SENSEX chain, not the simulated generator (docs/143). */
    const snap = await _buildOptionSnapshot('SENSEX');
    const strikeData = ((snap && snap.strikes) || []).find(s => s.strike == strike);
    if (!strikeData) return res.status(404).json({ error: "Strike not found" });

    const greeks = type === 'CE' ? strikeData.ce : strikeData.pe;
    res.json({
      strike: parseInt(strike),
      type,
      spotPrice: spotPrice.toFixed(2),
      greeks: { delta: greeks.delta, gamma: greeks.gamma, theta: greeks.theta, vega: greeks.vega, iv: greeks.iv }
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to calculate Greeks" });
  }
});

// Get IV Analysis
app.get("/api/options/iv-analysis", async (req, res) => {
  try {
    const price = await getLivePrice();
    /* Withdrawn (docs/143): this IV summary was computed from option-analyzer's
       SIMULATED chain, including an ivPercentile drawn from Math.random(). */
    res.status(503).json({ ok: false, code: 'SIMULATED_DATA_REMOVED', price,
      reason: 'iv-analysis was computed from a simulated chain and has been withdrawn; IV per leg is in /api/options/chain' });
  } catch (error) {
    res.status(500).json({ error: "Failed to analyze IV" });
  }
});

// Get Payoff Calculator
app.get("/api/options/payoff", async (req, res) => {
  try {
    const { strategy, strikes } = req.query;
    const spotPrice = await getLivePrice();
    const strikeArray = strikes ? strikes.split(',').map(Number) : [spotPrice, 50];
    res.json(optionAnalyzer.calculatePayoff(strategy || 'LONG_CE', spotPrice, strikeArray));
  } catch (error) {
    res.status(500).json({ error: "Failed to calculate payoff" });
  }
});

/* T136 (docs/198 §66): RETIRED. This was the last Sensibull route — "last market close", stale:true on every
   answer since T88 (docs/198 §62), read-only toward the H/L tracker. Its only readers were command.html /
   command-pro.html (data-retired, T8); 10-14 grep: 0 live callers. A bare "Cannot GET" would read like a broken
   build, so it answers 410 Gone with a named code and the live Dhan route (same rule as T223). The simulated
   fallback it once had stays gone (docs/143). */
app.get("/api/options/analytics", (_req, res) => {
  res.status(410).json({
    ok: false,
    code: 'ROUTE_RETIRED',
    reason: 'Retired (T136): it served Sensibull last market close data, not a live chain.',
    use: '/api/index-chain/latest',
    example: '/api/index-chain/latest?inst=SENSEX',
  });
});

// Get NIFTY Option Chain Analytics
app.get('/api/nifty/options/analytics', async (req, res) => {
  try {
    const price = await getLiveNiftyPrice();
    const chain = await live.getNiftyOptionChain(price);
    const atm   = Math.round(price / 50) * 50;
    const optionChain = chain.strikes.map(s => ({
      strike: s.strike,
      isATM:  s.strike === atm,
      itmCE:  s.strike < atm,
      itmPE:  s.strike > atm,
      ce: _withLegHistory('NIFTY', s.strike, { ltp: _numOrNull(s.ce.ltp), oi: _numOrNull(s.ce.oi),
            changeOI: _numOrNull(s.ce.changeOI), volume: _numOrNull(s.ce.volume),
            /* `iv: s.ce.iv || 12` substituted a MADE-UP 12% implied volatility whenever
               the vendor sent none — and this endpoint calls the connector directly, so
               there is no Black-Scholes recovery to fall back on. The fabricated value
               was then averaged into ivSummary and published as a measurement. */
            iv: _numOrNull(s.ce.iv), pop: _numOrNull(s.ce.pop),
            /* The delta here was invented outright: 0.85 / 0.5 / 0.15 chosen by whether
               the strike sat below, at, or above the money. It was neither a feed value
               nor a model output, and it was indistinguishable from both. */
            delta: _numOrNull(s.ce.delta) }, 'CE'),
      pe: _withLegHistory('NIFTY', s.strike, { ltp: _numOrNull(s.pe.ltp), oi: _numOrNull(s.pe.oi),
            changeOI: _numOrNull(s.pe.changeOI),
            volume: _numOrNull(s.pe.volume),
            /* See the CE note above: `|| 12` fabricated an implied volatility and the
               delta ladder invented one from moneyness. Both were published as data. */
            iv: _numOrNull(s.pe.iv), pop: _numOrNull(s.pe.pop),
            delta: _numOrNull(s.pe.delta) }, 'PE')
    }));
    /* Sum only the legs that HAVE an OI, and say how many did not. `s + null` is
       `s`, so the old reduce silently treated every absent leg as a zero-OI leg —
       which understates the total and skews PCR and max pain without any sign. */
    const oiOf = (r, k) => (r[k] && r[k].oi != null ? r[k].oi : null);
    const ceOIs = optionChain.map((r) => oiOf(r, 'ce')).filter((v) => v !== null);
    const peOIs = optionChain.map((r) => oiOf(r, 'pe')).filter((v) => v !== null);
    const oiMissing = (optionChain.length * 2) - (ceOIs.length + peOIs.length);
    const totalCeOI = ceOIs.length ? ceOIs.reduce((a, b) => a + b, 0) : null;
    const totalPeOI = peOIs.length ? peOIs.reduce((a, b) => a + b, 0) : null;
    /* PCR fell back to 1 — "perfectly balanced" — when the denominator was zero.
       That is a reading, not an absence. */
    const pcr = (totalCeOI > 0 && totalPeOI !== null) ? +(totalPeOI / totalCeOI).toFixed(2) : null;
    const pcrBias = pcr === null ? null : (pcr > 1.2 ? 'BULLISH' : pcr < 0.8 ? 'BEARISH' : 'SIDEWAYS');
    const maxPainStrike = optionChain.reduce((best, s) => {
      const pain = optionChain.reduce((t, r) =>
        t + Math.max(0, s.strike - r.strike) * (r.ce.oi ?? 0) +
            Math.max(0, r.strike - s.strike) * (r.pe.oi ?? 0), 0);
      return (!best || pain < best.pain) ? { strike: s.strike, pain } : best;
    }, null);
    /* This averaged the fabricated 12s together with the real values and fell back
       to 12 on an empty chain. Average what exists, or report nothing. */
    const ivs = optionChain.flatMap((r) => [r.ce.iv, r.pe.iv]).filter((v) => v != null && v > 0);
    const avgIV = ivs.length ? +(ivs.reduce((a, b) => a + b, 0) / ivs.length).toFixed(1) : null;
    res.json({
      spotPrice: price, atmStrike: atm, optionChain, livePrice: price,
      priceAt: new Date().toISOString(), dataSource: 'NIFTY/NSE', expiry: chain.expiry || null,   // T177: the Dhan chain's expiry
      /* T86: when this chain ARRIVED from the broker (alerts-engine judges every index chain's age the same way) */
      chainAt: _chainArrivedAt('NIFTY', chain), source: chain.source || 'dhan',
      pcr: { pcr, interpretation: { bias: pcrBias } },
      maxPain: { maxPain: maxPainStrike?.strike || atm, interpretation: 'Max Pain' },
      /* ivPercentile was the literal 50 — "median volatility regime" — with no
         computation behind it anywhere in the repository. There is no IV history
         series wired to this endpoint, so the honest value is null.
         ceAvgIV/peAvgIV were both set to the COMBINED average, so a page showing
         them side by side always saw two identical numbers. */
      ivSummary: { overallIV: avgIV, ceAvgIV: avgIV, peAvgIV: avgIV, ivPercentile: null,
                   ivBasis: ivs.length, ivMissing: (optionChain.length * 2) - ivs.length,
                   note: 'ceAvgIV and peAvgIV are the combined average, not per-side' },
      oiCoverage: { legs: optionChain.length * 2, missing: oiMissing }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch NIFTY analytics', detail: err.message });
  }
});

app.get('/api/banknifty/options/analytics', async (req, res) => {
  try {
    const price = await getLiveBankNiftyPrice();
    const chain = await live.getBankNiftyOptionChain(price);
    const atm   = Math.round(price / 100) * 100;
    const optionChain = chain.strikes.map(s => ({
      strike: s.strike,
      isATM:  s.strike === atm,
      itmCE:  s.strike < atm,
      itmPE:  s.strike > atm,
      ce: _withLegHistory('BANKNIFTY', s.strike, { ltp: _numOrNull(s.ce.ltp), oi: _numOrNull(s.ce.oi),
            changeOI: _numOrNull(s.ce.changeOI), volume: _numOrNull(s.ce.volume),
            /* `iv: s.ce.iv || 12` substituted a MADE-UP 12% implied volatility whenever
               the vendor sent none — and this endpoint calls the connector directly, so
               there is no Black-Scholes recovery to fall back on. The fabricated value
               was then averaged into ivSummary and published as a measurement. */
            iv: _numOrNull(s.ce.iv), pop: _numOrNull(s.ce.pop),
            /* The delta here was invented outright: 0.85 / 0.5 / 0.15 chosen by whether
               the strike sat below, at, or above the money. It was neither a feed value
               nor a model output, and it was indistinguishable from both. */
            delta: _numOrNull(s.ce.delta) }, 'CE'),
      pe: _withLegHistory('BANKNIFTY', s.strike, { ltp: _numOrNull(s.pe.ltp), oi: _numOrNull(s.pe.oi),
            changeOI: _numOrNull(s.pe.changeOI),
            volume: _numOrNull(s.pe.volume),
            /* See the CE note above: `|| 12` fabricated an implied volatility and the
               delta ladder invented one from moneyness. Both were published as data. */
            iv: _numOrNull(s.pe.iv), pop: _numOrNull(s.pe.pop),
            delta: _numOrNull(s.pe.delta) }, 'PE')
    }));
    /* Sum only the legs that HAVE an OI. `|| 0` counted every absent leg as a
       zero-OI leg, understating the total and skewing PCR and max pain unsigned. */
    const oiOf = (r, k) => (r[k] && r[k].oi != null ? r[k].oi : null);
    const ceOIs = optionChain.map((r) => oiOf(r, 'ce')).filter((v) => v !== null);
    const peOIs = optionChain.map((r) => oiOf(r, 'pe')).filter((v) => v !== null);
    const oiMissing = (optionChain.length * 2) - (ceOIs.length + peOIs.length);
    const totalCeOI = ceOIs.length ? ceOIs.reduce((a, b) => a + b, 0) : null;
    const totalPeOI = peOIs.length ? peOIs.reduce((a, b) => a + b, 0) : null;
    const pcr = (totalCeOI > 0 && totalPeOI !== null) ? +(totalPeOI / totalCeOI).toFixed(2) : null;
    const pcrBias = pcr === null ? null : (pcr > 1.2 ? 'BULLISH' : pcr < 0.8 ? 'BEARISH' : 'SIDEWAYS');
    const maxPainStrike = optionChain.reduce((best, s) => {
      const pain = optionChain.reduce((t, r) =>
        t + Math.max(0, s.strike - r.strike) * (r.ce?.oi || 0) +
            Math.max(0, r.strike - s.strike) * (r.pe?.oi || 0), 0);
      return (!best || pain < best.pain) ? { strike: s.strike, pain } : best;
    }, null);
    /* Averaged the fabricated 12s in with the real values, and fell back to 12 on
       an empty chain. Average what exists, or report nothing. */
    const ivs = optionChain.flatMap((r) => [r.ce?.iv, r.pe?.iv]).filter((v) => v != null && v > 0);
    const avgIV = ivs.length ? +(ivs.reduce((a, b) => a + b, 0) / ivs.length).toFixed(1) : null;
    res.json({
      spotPrice: price, atmStrike: atm, optionChain, livePrice: price,
      priceAt: new Date().toISOString(), dataSource: 'BANKNIFTY/NSE', expiry: chain.expiry || null,   // T177: the Dhan chain's expiry
      /* T86: when this chain ARRIVED from the broker (alerts-engine judges every index chain's age the same way) */
      chainAt: _chainArrivedAt('BANKNIFTY', chain), source: chain.source || 'dhan',
      pcr: { pcr, interpretation: { bias: pcrBias } },
      maxPain: { maxPain: maxPainStrike?.strike || atm, interpretation: 'Max Pain' },
      /* ivPercentile was the literal 50 — "median volatility regime" — with no
         computation behind it anywhere in the repository. There is no IV history
         series wired to this endpoint, so the honest value is null.
         ceAvgIV/peAvgIV were both set to the COMBINED average, so a page showing
         them side by side always saw two identical numbers. */
      ivSummary: { overallIV: avgIV, ceAvgIV: avgIV, peAvgIV: avgIV, ivPercentile: null,
                   ivBasis: ivs.length, ivMissing: (optionChain.length * 2) - ivs.length,
                   note: 'ceAvgIV and peAvgIV are the combined average, not per-side' },
      oiCoverage: { legs: optionChain.length * 2, missing: oiMissing }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch BANKNIFTY analytics', detail: err.message });
  }
});

// Get Top Activity (Volume & OI)
app.get("/api/options/top-activity", async (req, res) => {
  try {
    const price = await getLivePrice();
    /* This route only ever served option-analyzer's SIMULATED chain (docs/143).
       Refused, rather than inventing the market's most active strikes. */
    res.status(503).json({ ok: false, code: 'SIMULATED_DATA_REMOVED', price,
      reason: 'top-activity was computed from a simulated chain and has been withdrawn; use /api/options/chain' });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch activity" });
  }
});

// Get Gamma Blast Alert with Greek Point Ranking
const _sx = require('./sensex-dhan-chain');   // T88: the Dhan SENSEX chain the bot holds (peekChain, never fetches)
app.get("/api/options/gamma-blast", async (req, res) => {
  try {
    /* T88 (docs/198 §62): the chain is the Dhan SENSEX chain the bot loop ALREADY fetched (live.peekChain via
       sensex-dhan-chain.js — no fetch, 0 extra broker calls; the getLivePrice() quote read is gone too: spot is the
       chain's own underlying). Until T88 it was the Sensibull fetcher ("last market close") and a 6 h-old chain
       answered 200 with no age. Older than 60 s / undated / missing → 503 SENSEX_INPUT_UNAVAILABLE, stale:true, no
       blast and no AI advisory. Never a Sensibull fallback. A fresh analyzer per request (the shared optionAnalyzer
       is not re-initialised from here). */
    const sx = _sx.readSensexChain(live);
    const price = sx.ok ? _numOrNull(sx.data.spotPrice) : null;
    const sxMeta = { source: sx.source, fetched: false, chainAt: sx.chainAt === null ? null : new Date(sx.chainAt).toISOString(), chainAgeSec: sx.ageSec, maxAgeSec: sx.maxAgeSec };
    if (!sx.ok || !(price > 0)) {
      return res.status(503).json({ ok: false, code: 'SENSEX_INPUT_UNAVAILABLE', stale: true, ...sxMeta,
        reason: _sx.unavailable(sx.ok ? { reason: 'the held SENSEX chain carries no underlying price' } : sx) + ' — no gamma alert and no AI advisory' });
    }
    let realChain = null;
    const ga = new OptionAnalyzer();
    try {
      realChain = _sx.toAnalyzerChain(sx.data, price, 10);
      ga.initializeFromRealData(realChain, price);
    } catch (sbErr) {
      /* No simulated fallback (docs/143): a gamma alert built from random prices
         was indistinguishable from a real one on command.html. */
      return res.status(503).json({ ok: false, code: 'SENSEX_INPUT_UNAVAILABLE', stale: true, ...sxMeta,
        reason: `SENSEX input unavailable — the Dhan chain could not be read (${sbErr.message}); no gamma alert is computed from invented prices` });
    }
    const blast = ga.getGammaBlastAlert({ spotPrice: price });

    // Optional AI layer (Claude) — only runs when CLAUDE_AI_ENABLED=true and the
    // caller asks for it (?ai=1). The rule-based `blast` stays the source of
    // truth; AI is advisory and never blocks the response on timeout.
    if (req.query.ai === '1' && realChain?.strikes?.length) {
      // Garbage-in guard: don't ask the AI to analyse a degraded/stale feed.
      if (_dataHealth.status === 'DOWN') {
        blast.ai = null; blast.aiSkipped = 'data source DOWN — AI gated';
      } else try {
        const totals = realChain.strikes.reduce((s, r) => {
          s.callOI += Number(r.ce?.oi || 0); s.putOI += Number(r.pe?.oi || 0); return s;
        }, { callOI: 0, putOI: 0 });
        const pcr = totals.callOI > 0 ? (totals.putOI / totals.callOI).toFixed(3) : 'N/A';
        const optionChainData = realChain.strikes.map(r => ({
          strike: r.strike,
          ceOI: Number(r.ce?.oi || 0), ceChgOI: Number(r.ce?.changeOI || 0), ceLtp: Number(r.ce?.ltp || 0),
          peOI: Number(r.pe?.oi || 0), peChgOI: Number(r.pe?.changeOI || 0), peLtp: Number(r.pe?.ltp || 0)
        }));
        blast.ai = await claudeGammaBlast({
          indexName: 'SENSEX',
          currentTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
          spotPrice: +price.toFixed(2),
          vwap: vwap || null,
          pcr,
          optionChainData
        });
        // Log the advisory so its real hit-rate can be measured over time.
        if (blast.ai && blast.ai.setup) {
          const dir = /bull/i.test(blast.ai.setup) ? 1 : /bear/i.test(blast.ai.setup) ? -1 : 0;
          aiLogger.logSignal({ type: 'gamma', inst: 'SENSEX', spot: +price.toFixed(2), dir,
            conf: blast.ai.probability, valid: blast.ai.valid, payload: { setup: blast.ai.setup, targetStrike: blast.ai.targetStrike } });
        }
      } catch (_) { blast.ai = null; }
    }
    Object.assign(blast, sxMeta, { stale: false });   // T88: Dhan chain the bot holds, <= 60 s old (was sensibull-last-close)
    res.json(blast);
  } catch (error) {
    res.status(500).json({ error: "Failed to compute gamma blast", detail: error.message });
  }
});

// Get Database Stats
app.get("/api/database/stats", (req, res) => {
  try {
    const stats = database.getTradingStats();
    const dates = database.getAvailableDates();
    const size = database.getSize();

    res.json({
      stats,
      availableDates: dates.length,
      dateRange: {
        from: dates[dates.length - 1] || 'N/A',
        to: dates[0] || 'N/A'
      },
      size
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch database stats" });
  }
});

// ==================== PAPER POSITION TRACKER — SENSEX ====================
let openPosition = null;
let closedPositions = [];

// ==================== PAPER POSITION TRACKER — NIFTY ====================
let niftyOpenPosition = null;
let niftyClosedPositions = [];

// ==================== PAPER POSITION TRACKER — AFTERNOON ====================
let afternoonOpenPosition = null;
let afternoonClosedPositions = [];
let niftyAfternoonOpenPosition = null;
let niftyAfternoonClosedPositions = [];

const SL_PCT       = parseFloat(process.env.STOP_LOSS_PERCENT || 35) / 100;    // 0.35
const TRAIL_MULT   = parseFloat(process.env.TRAIL_AFTER_MULTIPLE || 1.5);       // 1.5
const TRAIL_LOCK   = parseFloat(process.env.TRAIL_LOCK_PERCENT || 50) / 100;    // 0.50
const TARGET_MULT  = parseFloat(process.env.TARGET_PERCENT || 150) / 100 + 1;  // 2.5x (150% gain)

function updateAutomaticMovingStop(position, currentPrice, opts = {}) {
  const entry = Number(position.entryPrice || 0);
  const price = Number(currentPrice || position.currentPrice || entry);
  if (!entry || !price) {
    return { mult: 0, pnlPct: '0.0', status: position.status || 'OPEN' };
  }

  const session = opts.session || getMarketSession();
  const active = opts.active ?? session.inMarketHours;
  const slPct = Number(opts.stopLossPct ?? parseFloat(process.env.STOP_LOSS_PERCENT || 50)) / 100;
  const trailMult = Number(opts.trailMult ?? parseFloat(process.env.TRAIL_AFTER_MULTIPLE || 2));
  const trailLockPct = Number(opts.trailLockPct ?? parseFloat(process.env.TRAIL_LOCK_PERCENT || 50)) / 100;
  const targetMult = Number(opts.targetMult ?? (parseFloat(process.env.TARGET_PERCENT || 150) / 100 + 1));

  if (!position.sl) position.sl = entry * (1 - slPct);
  position.trailAt = entry * trailMult;
  position.peakPrice = Number(position.peakPrice || entry);

  if (active) {
    position.peakPrice = Math.max(position.peakPrice, price);

    if (!position.trailLocked && position.peakPrice >= position.trailAt) {
      position.trailLocked = true;
      console.log(`[position] AUTO MOVING STOP ON @ ${position.peakPrice.toFixed(1)}`);
    }

    if (position.trailLocked) {
      const lockedGain = (position.peakPrice - entry) * trailLockPct;
      const nextFloor = entry + lockedGain;
      if (!position.lockedFloor || nextFloor > position.lockedFloor) {
        position.lockedFloor = nextFloor;
        console.log(`[position] MOVING STOP -> ${position.lockedFloor.toFixed(1)}`);
      }
    }
  }

  position.currentPrice = price;
  position.movingStop = Math.max(position.sl, Number(position.lockedFloor || 0));
  position.autoMovingStop = true;
  position.autoMovingStopActive = !!active;
  position.marketStatus = session.status;
  position.stopDistance = +(price - position.movingStop).toFixed(2);
  position.stopDistancePct = position.movingStop > 0
    ? +(((price / position.movingStop) - 1) * 100).toFixed(2)
    : 0;

  const mult = price / entry;
  const pnlPct = ((mult - 1) * 100).toFixed(1);
  let status = 'OPEN';
  if (!active) status = session.status;
  else if (price <= position.movingStop) status = position.trailLocked ? 'TRAIL_EXIT' : 'SL_HIT';
  else if (mult >= targetMult) status = 'TARGET_HIT';
  else if (position.trailLocked) status = 'TRAIL_ACTIVE';
  position.status = status;

  return { mult, pnlPct, status };
}

// Enter paper position
app.post("/api/position/enter", (req, res) => {
  const { type, strike, entryPrice } = req.body;
  if (!type || !strike || !entryPrice || entryPrice <= 0)
    return res.status(400).json({ error: "type, strike, entryPrice required" });
  if (openPosition)
    return res.status(409).json({ error: "Position already open — exit first" });

  const ep = parseFloat(entryPrice);
  openPosition = {
    type,            // 'CE' or 'PE'
    strike: parseInt(strike),
    entryPrice: ep,
    enteredAt: new Date().toISOString(),
    sl: ep * (1 - SL_PCT),
    trailAt: ep * TRAIL_MULT,
    trailLocked: false,
    lockedFloor: null,
    peakPrice: ep,
    movingStop: ep * (1 - SL_PCT),
    autoMovingStop: true,
    autoMovingStopActive: getMarketSession().inMarketHours,
    currentPrice: ep,
    status: 'OPEN'
  };
  console.log(`[position] ENTERED ${type} ${strike} @ ${ep}`);
  res.json({ ok: true, position: openPosition });
});

// Get current position with live P&L
app.get("/api/position", async (req, res) => {
  if (!openPosition) return res.json({ open: false, closed: closedPositions.slice(-5) });

  /* T32 FAIL-CLOSED (2026-10-11, docs/228 T32) — SENSEX twin of T11 item 4. A failed LTP read
     (chain error, strike missing, LTP <= 0) used to keep the STORED price and still move the
     stop against it, with no stale flag. Now the stop only moves on a FRESH LTP (stamped
     priceAt); on a failed read nothing moves except lastPriceError, and the response is
     stale:true / PRICE_STALE with the age of the last good price. */
  /* T87 (2026-10-12, docs/228 T87) — the price is now the Dhan SENSEX chain the bot loop ALREADY fetched
     (live.peekChain('SENSEX'): cache read, no fetch, no await → 0 extra broker calls). Until this date it was the
     Sensibull fetcher's LTP ("last market close", age never checked) and the stop moved on it with stale:false.
     The chain's arrival time (chainAt) is the price's time: older than SENSEX_POSITION_MAX_AGE_MS (60 s), undated,
     missing, strike missing or LTP <= 0 → the T32 fail-closed path (stop NOT moved, stale:true / PRICE_STALE).
     Sensibull is never consulted here, not even as a fallback. */
  const SENSEX_POSITION_MAX_AGE_MS = 60000;
  const nowMs = Date.now();
  let currentPrice = openPosition.currentPrice, fresh = false, ltpError = null, chainAt = null, chainAgeMs = null;
  try {
    const hasPeek = !!(live && typeof live.peekChain === 'function');
    const c = hasPeek ? live.peekChain('SENSEX') : null;
    const ch = c && c.data;
    chainAt = c && Number.isFinite(Number(c.at)) && Number(c.at) > 0 ? Number(c.at) : null;
    chainAgeMs = chainAt === null ? null : Math.max(0, nowMs - chainAt);
    if (!hasPeek) ltpError = `connector ${CONNECTOR_NAME} has no broker chain cache to read`;
    else if (!ch || !Array.isArray(ch.strikes) || !ch.strikes.length) ltpError = 'no SENSEX chain held from the broker (this route never fetches)';
    else if (chainAt === null) ltpError = 'the held SENSEX chain has no arrival time';
    else if (chainAgeMs > SENSEX_POSITION_MAX_AGE_MS) ltpError = `the held SENSEX broker chain is ${Math.round(chainAgeMs / 1000)} s old (limit ${SENSEX_POSITION_MAX_AGE_MS / 1000} s)`;
    else {
      const row = ch.strikes.find(s => Number(s.strike) === Number(openPosition.strike));
      if (row) {
        const leg = openPosition.type === 'CE' ? row.ce : row.pe;
        const ltp = Number(leg && leg.ltp);
        if (Number.isFinite(ltp) && ltp > 0) { currentPrice = ltp; fresh = true; } else ltpError = `no positive LTP for ${openPosition.strike}${openPosition.type}`;
      } else ltpError = `strike ${openPosition.strike} not in the chain`;
    }
  } catch (e) { _noteCatch('sensex-position-ltp (stop NOT moved, stale:true)', e); ltpError = String((e && e.message) || e).slice(0, 200); }
  const priceSource = { source: 'dhan-chain', fetched: false, chainAt: chainAt === null ? null : new Date(chainAt).toISOString(),
    chainAgeSec: chainAgeMs === null ? null : Math.round(chainAgeMs / 100) / 10, maxAgeSec: SENSEX_POSITION_MAX_AGE_MS / 1000 };

  if (!fresh) {
    const at = openPosition.priceAt;
    const atMs = at == null ? null : (typeof at === 'number' ? at : Date.parse(at));
    const priceAgeMs = Number.isFinite(atMs) ? Math.max(0, nowMs - atMs) : null;
    openPosition.lastPriceError = ltpError;
    const entryP = Number(openPosition.entryPrice) || 0;
    const m = entryP > 0 && Number(currentPrice) > 0 ? Number(currentPrice) / entryP : 0;
    const ss = getMarketSession();
    return res.json({ open: true, position: openPosition, currentPrice,
      stale: true, priceAgeMs, lastGoodPriceAt: Number.isFinite(atMs) ? new Date(atMs).toISOString() : null,
      staleReason: `live LTP read failed (${ltpError}) — the moving stop was NOT moved; price shown is the last stored one`,
      ...priceSource,   // T87: Dhan chain the bot holds (was Sensibull last-close until T87)
      mult: m.toFixed(3), pnlPct: ((m - 1) * 100).toFixed(1), status: 'PRICE_STALE',
      target: +(entryP * TARGET_MULT).toFixed(2),
      trailStop: +(openPosition.movingStop || 0).toFixed(2), trailLocked: !!openPosition.trailLocked,
      marketOpen: ss.inMarketHours, marketStatus: ss.status });
  }
  /* T87: priceAt = when that price ARRIVED from the broker (chainAt), not the request time */
  openPosition.priceAt = chainAt; openPosition.lastPriceError = null;

  const session = getMarketSession();
  const { mult, pnlPct, status } = updateAutomaticMovingStop(openPosition, currentPrice, {
    stopLossPct: SL_PCT * 100,
    trailMult: TRAIL_MULT,
    trailLockPct: TRAIL_LOCK * 100,
    targetMult: TARGET_MULT,
    session
  });

  res.json({
    open: true,
    position: openPosition,
    currentPrice,
    /* T87 (docs/228 T87): the LTP is the Dhan SENSEX chain the bot already holds, <= 60 s old; priceAgeMs is its
       real age (was 0 + Sensibull last-close until T87) */
    ...priceSource,
    stale: false, priceAgeMs: chainAgeMs, lastGoodPriceAt: new Date(chainAt).toISOString(),
    mult: mult.toFixed(3),
    pnlPct,
    status,
    target: +(openPosition.entryPrice * TARGET_MULT).toFixed(2),
    trailStop: +(openPosition.movingStop || 0).toFixed(2),
    trailLocked: !!openPosition.trailLocked,
    marketOpen: session.inMarketHours,
    marketStatus: session.status
  });
});

// Manual price update (for paper trades where you enter live option price)
app.patch("/api/position/price", (req, res) => {
  if (!openPosition) return res.status(404).json({ error: "No open position" });
  const p = parseFloat(req.body.price);
  if (!p || p <= 0) return res.status(400).json({ error: "valid price required" });
  const session = getMarketSession();
  const trail = updateAutomaticMovingStop(openPosition, p, {
    stopLossPct: SL_PCT * 100,
    trailMult: TRAIL_MULT,
    trailLockPct: TRAIL_LOCK * 100,
    targetMult: TARGET_MULT,
    session
  });
  res.json({ ok: true, currentPrice: p, position: openPosition, status: trail.status, marketOpen: session.inMarketHours, marketStatus: session.status });
});

// Exit position
app.post("/api/position/exit", async (req, res) => {
  if (!openPosition) return res.status(404).json({ error: "No open position" });

  let exitPrice = parseFloat(req.body.exitPrice) || openPosition.currentPrice;
  const mult   = exitPrice / openPosition.entryPrice;
  const pnlPct = ((mult - 1) * 100).toFixed(1);

  const closed = {
    ...openPosition,
    exitPrice,
    exitAt: new Date().toISOString(),
    finalMult: mult.toFixed(3),
    finalPnlPct: pnlPct,
    exitReason: req.body.reason || 'MANUAL'
  };
  closedPositions.push(closed);
  openPosition = null;

  console.log(`[position] EXITED @ ${exitPrice} → ${mult.toFixed(2)}x (${pnlPct}%)`);

  res.json({ ok: true, trade: closed });
});


// ==================== P&L SUMMARY API ====================
app.get('/api/pnl', (req, res) => {
  const capital = parseFloat(process.env.CAPITAL_TOTAL || 500000);
  const annualTarget = 2400000; // ₹24L

  const todayStr = new Date().toDateString();
  const todayTrades = closedPositions.filter(p => new Date(p.exitAt).toDateString() === todayStr);

  const allTrades = closedPositions;
  const wins  = allTrades.filter(p => parseFloat(p.finalPnlPct) > 0).length;
  const totalPnlAbs = allTrades.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  const todayPnlAbs = todayTrades.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);

  res.json({
    capital,
    annualTarget,
    totalTrades:   allTrades.length,
    wins,
    // No trades is not a 0% win rate. null, so the page renders '—' (it already checks).
    winRate:       allTrades.length ? +(wins / allTrades.length * 100).toFixed(1) : null,
    totalPnlAbs:   +totalPnlAbs.toFixed(0),
    totalPnlPct:   +(totalPnlAbs / capital * 100).toFixed(2),
    todayTrades:   todayTrades.length,
    todayPnlAbs:   +todayPnlAbs.toFixed(0),
    currentCapital: +(capital + totalPnlAbs).toFixed(0),
    targetProgress: +(totalPnlAbs / annualTarget * 100).toFixed(1),
    recentTrades:  closedPositions.slice(-10).reverse().map(p => ({
      signal:   p.signal,
      type:     p.type,
      strike:   p.strike,
      entry:    p.entryPrice,
      exit:     p.exitPrice,
      mult:     p.finalMult,
      pnlPct:   p.finalPnlPct,
      pnlAbs:   p.finalPnlAbs,
      reason:   p.exitReason,
      lots:     p.lots,
      exitAt:   p.exitAt
    }))
  });
});

// ==================== P&L SUMMARY — NIFTY ====================
app.get('/api/nifty/pnl', (req, res) => {
  const capital = parseFloat(process.env.CAPITAL_TOTAL || 500000);
  const annualTarget = 2400000;
  const todayStr = new Date().toDateString();
  const todayTrades = niftyClosedPositions.filter(p => new Date(p.exitAt).toDateString() === todayStr);
  const allTrades = niftyClosedPositions;
  const wins = allTrades.filter(p => parseFloat(p.finalPnlPct) > 0).length;
  const totalPnlAbs = allTrades.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  const todayPnlAbs = todayTrades.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  res.json({
    capital, annualTarget,
    totalTrades: allTrades.length, wins,
    // No trades is not a 0% win rate. null, so the page renders '—' (it already checks).
    winRate:       allTrades.length ? +(wins / allTrades.length * 100).toFixed(1) : null,
    totalPnlAbs:   +totalPnlAbs.toFixed(0),
    totalPnlPct:   +(totalPnlAbs / capital * 100).toFixed(2),
    todayTrades:   todayTrades.length,
    todayPnlAbs:   +todayPnlAbs.toFixed(0),
    currentCapital: +(capital + totalPnlAbs).toFixed(0),
    targetProgress: +(totalPnlAbs / annualTarget * 100).toFixed(1),
    recentTrades:  niftyClosedPositions.slice(-10).reverse().map(p => ({
      signal: p.signal, type: p.type, strike: p.strike, entry: p.entryPrice,
      exit: p.exitPrice, mult: p.finalMult, pnlPct: p.finalPnlPct, pnlAbs: p.finalPnlAbs,
      reason: p.exitReason, lots: p.lots, exitAt: p.exitAt
    }))
  });
});

// ==================== NIFTY POSITION ENDPOINTS ====================
app.post('/api/nifty/position/enter', (req, res) => {
  const { type, strike, entryPrice } = req.body;
  if (!type || !strike || !entryPrice || entryPrice <= 0)
    return res.status(400).json({ error: 'type, strike, entryPrice required' });
  if (niftyOpenPosition) return res.status(409).json({ error: 'Position already open' });
  const ep = parseFloat(entryPrice);
  const SL_PCT = parseFloat(process.env.STOP_LOSS_PERCENT || 50) / 100;
  const TRAIL_MULT = parseFloat(process.env.TRAIL_AFTER_MULTIPLE || 2);
  // Mirror auto-engine sizing so manual entries also benefit from half-compound:
  // lots = max(1, floor(active × 5% / cost)), capped at 25.
  const lotSz = niftyEngine?.lotSize || 65;
  const activeCap = niftyEngine?.capital || parseFloat(process.env.CAPITAL_TOTAL || 100000);
  const riskPct  = niftyEngine?.riskPct  || (parseFloat(process.env.CAPITAL_PER_TRADE_PERCENT || 5) / 100);
  const lots     = Math.min(25, Math.max(1, Math.floor((activeCap * riskPct) / (ep * lotSz))));
  const qty      = lots * lotSz;
  const deployed = lots * ep * lotSz;
  niftyOpenPosition = { type, strike: parseInt(strike), entryPrice: ep, enteredAt: new Date().toISOString(),
    sl: ep * (1 - SL_PCT), trailAt: ep * TRAIL_MULT, trailLocked: false, lockedFloor: null,
    peakPrice: ep, movingStop: ep * (1 - SL_PCT), autoMovingStop: true,
    autoMovingStopActive: getMarketSession().inMarketHours,
    currentPrice: ep, status: 'OPEN', instrument: 'NIFTY',
    lots, quantity: qty, deployed, signal: type === 'CE' ? 'CALL' : 'PUT' };
  console.log(`[NIFTY] MANUAL ENTRY ${type} ${strike} @ ${ep} | ${lots} lots = ${qty} qty | deployed ₹${deployed.toFixed(0)}`);
  res.json({ ok: true, position: niftyOpenPosition });
});

app.get('/api/nifty/position', async (req, res) => {
  if (!niftyOpenPosition) return res.json({ open: false, closed: niftyClosedPositions.slice(-5) });
  /* T11 FAIL-CLOSED (2026-10-11, docs/228 §4). Until this date a failed LTP read (chain
     error, strike missing, LTP 0) left `currentPrice` at the STORED price and the moving
     stop was still updated against it — peak, trail lock and floor ratcheted on a number
     nobody observed now — and the response said nothing. Now the stop is only moved on a
     FRESH LTP (stamped priceAt); on a failed read nothing on the position moves and the
     response carries stale:true, the age of the last good price and why. */
  let currentPrice = niftyOpenPosition.currentPrice, fresh = false, ltpError = null;
  try {
    const spot = await getLiveNiftyPrice();
    const chain = await live.getNiftyOptionChain(spot);
    const row = chain.strikes.find(s => Number(s.strike) === Number(niftyOpenPosition.strike));
    if (row) {
      const ltp = niftyOpenPosition.type === 'CE' ? row.ce.ltp : row.pe.ltp;
      if (ltp > 0) { currentPrice = ltp; fresh = true; } else ltpError = `no positive LTP for ${niftyOpenPosition.strike}${niftyOpenPosition.type}`;
    } else ltpError = `strike ${niftyOpenPosition.strike} not in the chain`;
  } catch (e) { _noteCatch('nifty-position-ltp (stop NOT moved, stale:true)', e); ltpError = String((e && e.message) || e).slice(0, 200); }
  const nowMs = Date.now();
  if (!fresh) {
    const at = niftyOpenPosition.priceAt;
    const atMs = at == null ? null : (typeof at === 'number' ? at : Date.parse(at));
    const priceAgeMs = Number.isFinite(atMs) ? Math.max(0, nowMs - atMs) : null;
    niftyOpenPosition.lastPriceError = ltpError;
    const entryP = Number(niftyOpenPosition.entryPrice) || 0;
    const m = entryP > 0 && Number(currentPrice) > 0 ? Number(currentPrice) / entryP : 0;
    const session = getMarketSession();
    return res.json({ open: true, position: niftyOpenPosition, currentPrice,
      stale: true, priceAgeMs, lastGoodPriceAt: Number.isFinite(atMs) ? new Date(atMs).toISOString() : null,
      staleReason: `live LTP read failed (${ltpError}) — the moving stop was NOT moved; price shown is the last stored one`,
      mult: m.toFixed(3), pnlPct: ((m - 1) * 100).toFixed(1), status: 'PRICE_STALE',
      target: +(entryP * (parseFloat(process.env.TARGET_PERCENT || 150) / 100 + 1)).toFixed(2),
      trailStop: +(niftyOpenPosition.movingStop || 0).toFixed(2), trailLocked: !!niftyOpenPosition.trailLocked,
      marketOpen: session.inMarketHours, marketStatus: session.status });
  }
  niftyOpenPosition.priceAt = nowMs; niftyOpenPosition.lastPriceError = null;
  const TRAIL_MULT = parseFloat(process.env.TRAIL_AFTER_MULTIPLE || 2);
  const TRAIL_LOCK = parseFloat(process.env.TRAIL_LOCK_PERCENT || 50) / 100;
  const TARGET_MULT = parseFloat(process.env.TARGET_PERCENT || 150) / 100 + 1;
  const SL_PCT = parseFloat(process.env.STOP_LOSS_PERCENT || 50) / 100;
  const session = getMarketSession();
  const { mult, pnlPct, status } = updateAutomaticMovingStop(niftyOpenPosition, currentPrice, {
    stopLossPct: SL_PCT * 100,
    trailMult: TRAIL_MULT,
    trailLockPct: TRAIL_LOCK * 100,
    targetMult: TARGET_MULT,
    session
  });
  const target = niftyOpenPosition.entryPrice * TARGET_MULT;
  res.json({ open: true, position: niftyOpenPosition, currentPrice, stale: false, priceAgeMs: 0, lastGoodPriceAt: new Date(nowMs).toISOString(),
    mult: mult.toFixed(3), pnlPct, status,
    target: +target.toFixed(2), trailStop: +(niftyOpenPosition.movingStop || 0).toFixed(2), trailLocked: !!niftyOpenPosition.trailLocked,
    marketOpen: session.inMarketHours, marketStatus: session.status });
});

app.patch('/api/nifty/position/price', (req, res) => {
  if (!niftyOpenPosition) return res.status(404).json({ error: 'No open position' });
  const p = parseFloat(req.body.price);
  if (!p || p <= 0) return res.status(400).json({ error: 'valid price required' });
  const session = getMarketSession();
  const trail = updateAutomaticMovingStop(niftyOpenPosition, p, { session });
  res.json({ ok: true, currentPrice: p, position: niftyOpenPosition, status: trail.status, marketOpen: session.inMarketHours, marketStatus: session.status });
});

app.post('/api/nifty/position/exit', (req, res) => {
  if (!niftyOpenPosition) return res.status(404).json({ error: 'No open position' });
  const exitPrice = parseFloat(req.body.exitPrice) || niftyOpenPosition.currentPrice;
  const mult = exitPrice / niftyOpenPosition.entryPrice;
  const deployed = niftyOpenPosition.deployed || (niftyOpenPosition.lots * niftyOpenPosition.entryPrice * (niftyEngine?.lotSize || 65)) || 0;
  const pnlAbs = (mult - 1) * deployed;
  const closed = { ...niftyOpenPosition, exitPrice, exitAt: new Date().toISOString(),
    finalMult: mult.toFixed(3), finalPnlPct: ((mult - 1) * 100).toFixed(1),
    finalPnlAbs: pnlAbs.toFixed(0), exitReason: req.body.reason || 'MANUAL' };
  niftyClosedPositions.push(closed);
  niftyOpenPosition = null;
  // Apply half-compound to engine capital so manual exits also affect future sizing.
  if (niftyEngine?.recordTradeResult && isFinite(pnlAbs)) {
    niftyEngine.recordTradeResult({ pnl: pnlAbs });
  }
  res.json({ ok: true, trade: closed });
});

// ==================== EXECUTION ENGINE — SENSEX ====================
const engine = new ExecutionEngine({
  live,
  // Phase 2.3 — orders go through the chokepoint. `live` stays for READS;
  // its placeOrder is neutralised by the guard and throws if reached.
  broker: guardedBroker,
  getRiskState: _riskStateNow,
  getSignal:           () => currentSignal,
  getPrice:            () => _livePrice,
  getOrbLevels:        () => ({ high: orbHigh, low: orbLow }),
  getVwap:             () => vwap,
  getOpenPosition:     () => openPosition,
  setOpenPosition:     (p) => { openPosition = p; },
  pushClosedPosition:  (p) => { closedPositions.push(p); },
  incrementTrades:     () => _incrementTrades('SENSEX'),
  getTradesToday:      () => _tradesToday('SENSEX'),
  getMaxTrades:        () => parseInt(process.env.MAX_TRADES_PER_DAY || 2),
  lotSize:         20,
  strikeInterval:  100,
  atmRound:        100,
  exchangeSegment: 'BSE_FNO',
  instrumentName:  'SENSEX'
});
engine._getDailyPnl = () => {
  const todayStr = new Date().toDateString();
  return closedPositions
    .filter(p => new Date(p.exitAt).toDateString() === todayStr)
    .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
};
// Trend gate — engine refuses entries that contradict H/L trend (see execution-engine.js).
engine.setTrendProvider(() => _computeTrendFromHL('SENSEX',
  prices.at?.(-1) ?? null, orbHigh, orbLow, vwap));
// restoreEquity() moved below _loadConfigOverrides() — see the ORDER MATTERS note there.

// Engine control endpoints — SENSEX
app.post('/api/engine/auto', control('engine-arm'), (req, res) => {
  const { enabled } = req.body;
  engine.setAutoEnabled(!!enabled);
  _persistEngineOverride({ SENSEX_DIRECTIONAL_AUTO: !!enabled });   // survives restarts
  res.json({ ok: true, autoEnabled: !!enabled });
});

app.post('/api/engine/mode', control('engine-TRADE-MODE'), (req, res) => {
  const { mode } = req.body;
  engine.setTradeMode(mode);
  res.json({ ok: true, mode });
});

app.get('/api/engine/status', (req, res) => {
  res.json({ ...engine.status(), halt: engine.getHaltStatus() });
});

// ── Multi-confirmation strategy read-out (ported from the Pine F&O strategy) ──
// Computes all 5 core layers + sideways filter + ADX/Supertrend/HTF shields
// from the live price/volume snapshot series, for the dashboard panel.
// inst = nifty | sensex. Read-only: does NOT drive auto entries.
app.get('/api/multiconfirm/:inst(nifty|sensex)', (req, res) => {
  const inst = req.params.inst.toUpperCase();
  const closes  = inst === 'NIFTY' ? niftyPrices  : prices;
  const vols    = inst === 'NIFTY' ? niftyVolumes : volumes;
  const vwapVal = inst === 'NIFTY' ? niftyVwap    : vwap;
  /* "Warming up" was reported for three different states, and only one of them
     is warming up. Measured 2026-09-09 at 18:08 IST: both instruments read
     "warming up (need ~52 ticks)" two and a half hours after the close, when the
     truthful answer was "the market is shut". A reader waiting for it to warm up
     would have waited until tomorrow.

     The series is also filled from inside a REQUEST handler, so it only grows
     while a page is open — which is a fourth state again, and the one nobody
     would guess. All four are now named. */
  if (!closes || closes.length < 52) {
    const sess = getMarketSession();
    const have = (closes && closes.length) || 0;
    const state = !sess.tradingDay ? (sess.holiday ? 'MARKET_CLOSED_HOLIDAY' : 'MARKET_CLOSED_WEEKEND')
      : !sess.inMarketHours ? 'MARKET_CLOSED'
      : have === 0 ? 'NO_TICKS'
      : 'WARMING_UP';
    const reason = state === 'MARKET_CLOSED' || state === 'MARKET_CLOSED_WEEKEND' || state === 'MARKET_CLOSED_HOLIDAY'
      ? `market is closed (${sess.status}) — the series holds ${have} of the 52 ticks it needs, and `
        + 'will not grow again until the next session. This is NOT "warming up".'
      : state === 'NO_TICKS'
        ? 'no ticks at all. The series is filled from inside a request handler, so it only grows '
          + 'while a page is polling — an unattended server collects nothing.'
        : `warming up — ${have} of 52 ticks`;
    return res.json({ instrument: inst, signal: 'WAIT', state, reason,
      ticks: have, ticksNeeded: 52, marketStatus: sess.status,
      layers: {}, shields: {}, values: {} });
  }
  // Build a single-bar candle from the last few snapshots (server stores
  // price snapshots, not true OHLC). open = a few ticks back, h/l = window
  // extremes, close = latest — same approximation the AI signal path uses.
  const win = closes.slice(-5);
  const candle = {
    open:  win[0],
    high:  Math.max(...win),
    low:   Math.min(...win),
    close: closes[closes.length - 1]
  };
  // Higher-TF reference: a longer EMA of the same series stands in for the
  // 15-min EMA when we don't have a separate HTF feed here.
  const htfClose = closes.length >= 75
    ? (() => { const k = 2 / (75 + 1); let e = closes[0]; for (let i = 1; i < closes.length; i++) e = closes[i]*k + e*(1-k); return e; })()
    : null;
  const out = multiconfirm.evaluate({ closes, volumes: vols, candle, vwap: vwapVal, htfClose });
  res.json({ instrument: inst, bars: 'sampled', barsWhy: 'candles built from price snapshots taken while this route is polled (legacy prices[] arrays)', ...out });   // T78
});

// ── Pine → JS strategy converter (agent-assisted, Claude API) ──
// Generate-then-review: writes an AI-converted strategy to ./generated-strategies/.
// It is NEVER required()'d or auto-enabled — a human must review + backtest first.
app.get('/api/pine/status', (_req, res) => {
  res.json({ configured: pineConverter.isConfigured(), generated: pineConverter.listGenerated() });
});

app.post('/api/pine/convert', async (req, res) => {
  const { pine, name } = req.body || {};
  if (!pineConverter.isConfigured()) {
    return res.json({ ok: false, error: 'ANTHROPIC_API_KEY not set in .env — Pine conversion disabled.' });
  }
  if (!pine || String(pine).trim().length < 40) {
    return res.json({ ok: false, error: 'Paste a Pine Script (too short / empty).' });
  }
  console.log(`[pine] converting "${name || 'pine-strategy'}" (${String(pine).length} chars)…`);
  const result = await pineConverter.convert(String(pine), name);
  if (result.ok) {
    console.log(`[pine] ✓ wrote ${result.file} (${result.bytes} bytes)`);
    result.warning = 'AI-generated + UNREVIEWED. Read the file, backtest it, and enable it deliberately. It is NOT auto-trading.';
  } else {
    console.warn(`[pine] ✗ ${result.error}`);
  }
  res.json(result);
});

// H/L break log with CE/PE premiums at each moment.
// Each entry: { t (epoch ms), p (spot price), dir ('HIGH'|'LOW'),
//   atmStrike, ce, pe, ceVol, peVol }
app.get('/api/:inst(nifty|sensex)/hl-log', (req, res) => {
  const inst = req.params.inst.toUpperCase();
  const rec = _hlRecord[inst];
  if (!rec) return res.status(404).json({ error: 'unknown instrument' });
  // Stale pattern → null. Fresh pattern (within window) → return it.
  const pattern = rec.pattern && (Date.now() - rec.pattern.detectedAt) <= PATTERN_WINDOW_MS
    ? rec.pattern : null;
  res.json({
    instrument: inst,
    date: rec.date,
    sessionHigh: rec.high, sessionLow: rec.low,
    highBreaks: rec.highPath.length,
    lowBreaks: rec.lowPath.length,
    chainLog: rec.chainLog || [],
    pattern
  });
});

// Emergency kill switch — disables auto-trading on ALL engines (morning + afternoon)
// atomically. Open positions are NOT closed (use position/exit for that).
// Used by the dashboard header "HALT ALL" button.
/* ── ONE STOP THAT ACTUALLY STOPS EVERYTHING ─────────────────────────
 *
 * There were two partial stops and neither said which engines it missed.
 *
 *   /api/engine/halt-all      disabled FOUR engines. It did not touch strangle,
 *                             gamma-blast, bounce, signal-paper, ai-agents,
 *                             trend-ride or the limit-order engine, and it did
 *                             not trip the kill switch.
 *   /api/risk/emergency-stop  was weaker still — TWO engines, set by assigning
 *                             `.autoEnabled = false` directly, which bypasses
 *                             setAutoEnabled() and therefore the ADR-003 durable
 *                             halt invariant, and it persisted nothing, so a
 *                             restart brought both engines back armed.
 *
 * An operator reaching for either of these is having the worst moment of their
 * week. Two buttons that each stop a different subset, neither naming what it
 * left running, is the wrong thing to hand them.
 *
 * THIS FUNCTION IS THE ONE STOP. Both routes call it. It:
 *   1. halts every engine that has an off switch, each in its own try so one
 *      missing engine cannot prevent the rest being stopped,
 *   2. trips the kill switch, so the risk guard refuses new entries at the
 *      chokepoint even if an engine is later re-armed by hand,
 *   3. persists every flag, so a restart does not resurrect the halt as ON,
 *   4. and REPORTS PER ENGINE — including failures. A stop that silently missed
 *      one is more dangerous than no stop, because the operator walks away.
 *
 * It does NOT close open positions. Halting entry and liquidating a book are
 * different decisions and the second one is not reversible; POST /api/flatten
 * exists for that and is deliberately separate.
 */
function _haltEverything(by, note) {
  const results = {};
  const halt = (name, fn) => {
    try { fn(); results[name] = 'HALTED'; }
    catch (e) { results[name] = `FAILED: ${e.message}`; }
  };
  /* setAutoEnabled(), never a bare assignment — it carries the ADR-003 invariant
     that auto may not be effectively true while durably halted. */
  halt('sensex-directional',  () => engine.setAutoEnabled(false));
  halt('nifty-directional',   () => niftyEngine.setAutoEnabled(false));
  halt('sensex-afternoon',    () => { if (afternoonEngine) afternoonEngine.setAutoEnabled(false); });
  halt('nifty-afternoon',     () => { if (niftyAfternoonEngine) niftyAfternoonEngine.setAutoEnabled(false); });
  halt('strangle',            () => { if (strangleEngine) strangleEngine.enabled = false; });
  halt('bounce',              () => { if (bounceEngine) bounceEngine.enabled = false; });
  halt('gamma-blast',         () => { if (gammaBlastEngine) gammaBlastEngine.enabled = false; });
  halt('gamma-blast-v2',      () => { if (gb2Engine) gb2Engine.enabled = false; });
  halt('buylow',              () => { if (buylowEngine) buylowEngine.enabled = false; });
  halt('trend-ride',          () => { if (trendRideEngine) trendRideEngine.enabled = false; });
  halt('ai-agents',           () => { if (agentsEngine) agentsEngine.enabled = false; });
  halt('signal-paper',        () => { if (signalPaperEngine) signalPaperEngine.enabled = false; });
  /* The limit-order engine has no `enabled` property — it is gated by the
     EXEC_ENGINE_ENABLED key in execution-config, which is exactly what
     /api/execution/enable writes. Setting the object's field would have looked
     like it worked and stopped nothing. */
  halt('limit-order', () => { _persistEngineOverride({ EXEC_ENGINE_ENABLED: false }); });
  /* The chokepoint, not just the engines. An engine re-armed by hand still has
     to get past the risk guard, and a tripped switch refuses new entries there. */
  halt('kill-switch', () => killSwitch.trip({
    reason: 'HUMAN', detail: note || `halt-all by ${by || 'operator'}`,
    observed: 'operator', threshold: 'n/a', by: by || 'operator',
  }));

  let persisted = 'OK';
  try {
    _persistEngineOverride({
      SENSEX_DIRECTIONAL_AUTO: false, NIFTY_DIRECTIONAL_AUTO: false,
      SENSEX_AFTERNOON_AUTO: false,   NIFTY_AFTERNOON_AUTO: false,
      STRANGLE_ENGINE_ENABLED: false, BOUNCE_ENGINE_ENABLED: false,
      GAMMA_BLAST_ENGINE_ENABLED: false, TREND_RIDE_ENABLED: false,
      AI_AGENTS_ENABLED: false, GAMMA_BLAST_V2_ENABLED: false,
    });
  } catch (e) {
    /* A halt that does not survive a restart is a halt with a timer on it, and
       the operator must be told rather than left to discover it tomorrow. */
    persisted = `FAILED: ${e.message}`;
    console.error(`[halt] flags NOT persisted: ${e.message} — a restart may re-arm these engines`);
  }

  const failed = Object.entries(results).filter(([, v]) => v !== 'HALTED').map(([k]) => k);
  console.warn(`[engine] 🛑 HALT-ALL by ${by || 'operator'} — ${Object.keys(results).length - failed.length}`
    + `/${Object.keys(results).length} halted, persisted ${persisted}`
    + (failed.length ? `, FAILED: ${failed.join(', ')}` : ''));
  return { results, failed, persisted, allStopped: failed.length === 0 && persisted === 'OK' };
}

app.post('/api/engine/halt-all', (req, res) => {
  const before = {
    sensex: engine.autoEnabled,
    nifty:  niftyEngine.autoEnabled,
    sensexAfternoon: afternoonEngine?.autoEnabled ?? false,
    niftyAfternoon:  niftyAfternoonEngine?.autoEnabled ?? false
  };
  const out = _haltEverything(String((req.body || {}).by || 'halt-all route'), (req.body || {}).note);
  /* `ok` follows whether everything ACTUALLY stopped. Returning ok:true while an
     engine is still armed is the failure mode this route exists to prevent. */
  res.status(out.allStopped ? 200 : 500).json({
    ok: out.allStopped,
    before,
    ...out,
    after: {
      sensex: engine.autoEnabled, nifty: niftyEngine.autoEnabled,
      sensexAfternoon: afternoonEngine?.autoEnabled ?? false,
      niftyAfternoon: niftyAfternoonEngine?.autoEnabled ?? false
    },
    note: 'Open positions are NOT closed. Use POST /api/flatten for that — it is a separate, irreversible decision.',
  });
});

// Manual reset of consecutive-loss halt. Operator action after reviewing
// what went wrong — clears _consecLosses and re-enables auto trading.
app.post('/api/engine/reset', control('engine-halt-reset'), (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const target = inst === 'NIFTY' ? niftyEngine : engine;
  if (!target.resetHalt) return res.status(400).json({ error: 'engine has no resetHalt method' });
  const was = target.resetHalt();
  res.json({ ok: true, instrument: inst, was, halt: target.getHaltStatus() });
});

// ==================== EXECUTION ENGINE — NIFTY ====================
const niftyEngine = new ExecutionEngine({
  live,
  // Phase 2.3 — orders go through the chokepoint. `live` stays for READS;
  // its placeOrder is neutralised by the guard and throws if reached.
  broker: guardedBroker,
  getRiskState: _riskStateNow,
  getSignal:           () => niftySignal,
  getPrice:            () => _niftyLivePrice,
  getOrbLevels:        () => ({ high: niftyOrbHigh, low: niftyOrbLow }),
  getVwap:             () => niftyVwap,
  getOpenPosition:     () => niftyOpenPosition,
  setOpenPosition:     (p) => { niftyOpenPosition = p; },
  pushClosedPosition:  (p) => { niftyClosedPositions.push(p); },
  incrementTrades:     () => _incrementTrades('NIFTY'),
  getTradesToday:      () => _tradesToday('NIFTY'),
  getMaxTrades:        () => parseInt(process.env.MAX_TRADES_PER_DAY || 2),
  lotSize:         instrumentRegistry.lotSize('NIFTY'),
  strikeInterval:  50,
  atmRound:        50,
  exchangeSegment: 'NSE_FNO',
  instrumentName:  'NIFTY'
});
niftyEngine._getDailyPnl = () => {
  const todayStr = new Date().toDateString();
  return niftyClosedPositions
    .filter(p => new Date(p.exitAt).toDateString() === todayStr)
    .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
};
niftyEngine.setTrendProvider(() => _computeTrendFromHL('NIFTY',
  niftyPrices.at?.(-1) ?? null, niftyOrbHigh, niftyOrbLow, niftyVwap));
// restoreEquity() moved below _loadConfigOverrides() — see the ORDER MATTERS note there.

// Engine control endpoints — NIFTY
function amiEngineForInstrument(instrument) {
  const inst = String(instrument || 'NIFTY').toUpperCase();
  if (inst === 'SENSEX') return engine;
  if (inst === 'NIFTY') return niftyEngine;
  return null;
}

function updatePublicAmiSignal(signal) {
  const inst = String(signal.instrument || 'NIFTY').toUpperCase();
  const strike = signal.strike || '--';
  const target = signal.target || '--';
  if (inst === 'SENSEX') {
    currentSignal = signal.signal;
    confidence = signal.conf || 0;
    suggestedStrike = strike;
    targetMultiplier = target;
    return;
  }
  if (inst === 'NIFTY') {
    niftySignal = signal.signal;
    niftyConfidence = signal.conf || 0;
    niftySuggestedStrike = strike;
    niftyTargetMultiplier = target;
  }
}

async function executeAmiSignal(signal, { allowLive = false } = {}) {
  const inst = String(signal.instrument || 'NIFTY').toUpperCase();
  const eng = amiEngineForInstrument(inst);
  if (!eng) {
    return { ok: false, error: 'unsupported_instrument', instrument: inst };
  }

  const session = getMarketSession();
  const allowAfterHours = String(process.env.AMIBROKER_ALLOW_AFTER_HOURS || 'false').toLowerCase() === 'true';
  if (!session.inMarketHours && !allowAfterHours) {
    return { ok: false, error: session.status, instrument: inst };
  }

  updatePublicAmiSignal(signal);

  if (!eng.paperMode && !allowLive) {
    return { ok: false, error: 'live_blocked_by_AMIBROKER_ALLOW_LIVE', instrument: inst };
  }

  const result = await eng.forceEntry(signal.signal, { allowLive });
  return { instrument: inst, source: 'amibroker', ...result };
}

async function exitAmiPosition(signal, { allowLive = false } = {}) {
  const inst = String(signal.instrument || 'NIFTY').toUpperCase();
  const eng = amiEngineForInstrument(inst);
  if (!eng) {
    return { ok: false, error: 'unsupported_instrument', instrument: inst };
  }

  const pos = eng.getOpenPosition ? eng.getOpenPosition() : null;
  if (!pos) {
    return { ok: false, error: 'no_open_position', instrument: inst };
  }
  if (!eng.paperMode && !allowLive) {
    return { ok: false, error: 'live_exit_blocked_by_AMIBROKER_ALLOW_LIVE', instrument: inst };
  }
  if (typeof eng._exit !== 'function') {
    return { ok: false, error: 'exit_not_supported', instrument: inst };
  }

  const rawExitPrice = Number(signal.price) > 0
    ? Number(signal.price)
    : Number(pos.currentPrice || pos.entryPrice || 0);
  await eng._exit(pos, rawExitPrice, 'AMIBROKER_EXIT');
  return { ok: true, instrument: inst, source: 'amibroker', exitPrice: rawExitPrice };
}

app.post('/api/nifty/engine/auto', (req, res) => {
  const { enabled } = req.body;
  niftyEngine.setAutoEnabled(!!enabled);
  _persistEngineOverride({ NIFTY_DIRECTIONAL_AUTO: !!enabled });    // survives restarts
  res.json({ ok: true, autoEnabled: !!enabled });
});

app.post('/api/nifty/engine/mode', (req, res) => {
  const { mode } = req.body;
  niftyEngine.setTradeMode(mode);
  res.json({ ok: true, mode });
});

app.get('/api/nifty/engine/status', (req, res) => {
  res.json({ ...niftyEngine.status(), halt: niftyEngine.getHaltStatus() });
});

// ==================== AFTERNOON ENGINE — SENSEX ====================
const afternoonEngine = new AfternoonEngine({
  live,
  // Phase 2.3 — orders go through the chokepoint. `live` stays for READS;
  // its placeOrder is neutralised by the guard and throws if reached.
  broker: guardedBroker,
  getRiskState: _riskStateNow,
  getPrice:            () => _livePrice,
  getOpenPosition:     () => afternoonOpenPosition,
  setOpenPosition:     (p) => { afternoonOpenPosition = p; },
  pushClosedPosition:  (p) => { afternoonClosedPositions.push(p); },
  /* null, not a simulated alert. (docs/143) This called optionAnalyzer.initialize()
     on every tick — a RANDOM chain — and its blastLevel multiplied the SENSEX
     afternoon engine's conviction by up to x1.4. The engine already treats null as
     "no gamma" (multiplier 1.0), so the invented signal simply stops counting. */
  getGammaBlast:       () => null,
  getReversals:        () => (_reversalLog.SENSEX?.events || []),
  getMaxPain:          () => {
    try { return optionAnalyzer.calculateMaxPain ? { maxPainStrike: optionAnalyzer._lastMaxPain || 0 } : null; }
    catch (_) { return null; }
  },
  getEmaStack:         () => _emaCache.SENSEX,
  getPattern:          () => _hlRecord.SENSEX?.pattern || null,
  getMorningPnl:       () => {
    const todayStr = new Date().toDateString();
    return closedPositions
      .filter(p => new Date(p.exitAt).toDateString() === todayStr)
      .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  },
  lotSize:         20,
  strikeInterval:  100,
  atmRound:        100,
  exchangeSegment: 'BSE_FNO',
  instrumentName:  'SENSEX'
});
afternoonEngine._getDailyPnl = () => {
  const todayStr = new Date().toDateString();
  return afternoonClosedPositions
    .filter(p => new Date(p.exitAt).toDateString() === todayStr)
    .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
};
afternoonEngine.restoreEquity();

// ==================== AFTERNOON ENGINE — NIFTY ====================
const niftyAfternoonEngine = new AfternoonEngine({
  live,
  // Phase 2.3 — orders go through the chokepoint. `live` stays for READS;
  // its placeOrder is neutralised by the guard and throws if reached.
  broker: guardedBroker,
  getRiskState: _riskStateNow,
  getPrice:            () => _niftyLivePrice,
  getOpenPosition:     () => niftyAfternoonOpenPosition,
  setOpenPosition:     (p) => { niftyAfternoonOpenPosition = p; },
  pushClosedPosition:  (p) => { niftyAfternoonClosedPositions.push(p); },
  getGammaBlast:       () => {
    try {
      const analyzer = new OptionAnalyzer();
      analyzer.initialize(_niftyLivePrice, 20);
      return analyzer.getGammaBlastAlert({ spotPrice: _niftyLivePrice });
    } catch (_) { return null; }
  },
  getReversals:        () => (_reversalLog.NIFTY?.events || []),
  getMaxPain:          () => null, // NIFTY max pain TBD
  getEmaStack:         () => _emaCache.NIFTY,
  getPattern:          () => _hlRecord.NIFTY?.pattern || null,
  getMorningPnl:       () => {
    const todayStr = new Date().toDateString();
    return niftyClosedPositions
      .filter(p => new Date(p.exitAt).toDateString() === todayStr)
      .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  },
  lotSize:         instrumentRegistry.lotSize('NIFTY'),
  strikeInterval:  50,
  atmRound:        50,
  exchangeSegment: 'NSE_FNO',
  instrumentName:  'NIFTY'
});
niftyAfternoonEngine._getDailyPnl = () => {
  const todayStr = new Date().toDateString();
  return niftyAfternoonClosedPositions
    .filter(p => new Date(p.exitAt).toDateString() === todayStr)
    .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
};
niftyAfternoonEngine.restoreEquity();

// ==================== BOUNCE ENGINE (paper, experimental) ====================
// buy-on-bounce / sell-on-target. Validated config: bounce 5% / target 30% / SL 15%
// (only profitable variant in single-day backtest). Off by default.
/* persist: true — this is the process's ONE bounce engine, so it is the caller
   that is entitled to durability. See the note in bounce-engine.js: the engine
   does not assume it, because a test builds several in one process and the
   second would restore the first's open position. */
const bounceEngine = new BounceEngine({ persist: true });
bounceEngine.onTrade = (event, d) => {
  console.log(`[bounce] ${event} ${d.inst} ${d.strike}${d.type} @ ${d.entry || d.exit}${d.pnlPct != null ? ` | ${d.reason} ${d.pnlPct}%` : ''}`);

};
app.get('/api/bounce/status', (req, res) => res.json(bounceEngine.status()));
app.post('/api/bounce/enable', (req, res) => { bounceEngine.enabled = req.body?.enabled !== false; _persistEngineOverride({ BOUNCE_ENGINE_ENABLED: bounceEngine.enabled }); res.json({ ok: true, enabled: bounceEngine.enabled }); });

// ==================== STRANGLE ENGINE (premium selling, PAPER) ====================
// ⚠️ NOT VALIDATED. This comment used to read "Validated SHORT_STRANGLE from
// bt-strategies.js: 89% win / +₹53k / 4.3% DD on 120 days real bhavcopy" and to
// call the ₹7L force-condor config "the validated hedged-condor". Neither claim
// survives: bt-strategies.js centres the strangle on the day's CLOSE and sells at
// the same day's open, and removing that leaves PF 0.55
// (docs/REVIEW-selling-edge-invalidated.md). The condor structure this is actually
// configured to run has no backtest at all. PAPER-only; off by default in code and
// ON via data/config-overrides.json today.
//
// The safe reader, not a raw parse: a torn overrides file must be recovered from
// its .bak or reported. Swallowing it into `{}` here would silently construct the
// engine on code defaults — ₹1L and not-condor — while the operator believes the
// ₹7L condor config is running.
let _strangleCfg = require('./safe-write.js').readJsonSync(
  require('path').join(__dirname, 'data', 'config-overrides.json'),
  { fallback: {}, onRecover: (e) => console.warn(`[strangle] overrides recovered from backup: ${e}`) }) || {};
const strangleEngine = new StrangleEngine({
  capital:     _strangleCfg.STRANGLE_CAPITAL,
  forceCondor: _strangleCfg.STRANGLE_FORCE_CONDOR,
});
strangleEngine.onTrade = (event, d) => {
  if (event === 'SELL_OPEN') {
    console.log(`[strangle] OPEN ${d.structure} ${d.inst} ${d.pe.strike}PE/${d.ce.strike}CE credit ₹${d.credit}${d.maxLoss ? ` maxLoss ₹${d.maxLoss}` : ''} (exp ${d.expiry})`);
  } else if (event === 'ADJUST') {
    console.log(`[strangle] ⚠️ ADJUST ${d.inst} ${d.tested} tested @ ${d.mult}x — ${d.suggestion}`);
  } else {
    console.log(`[strangle] CLOSE ${d.inst} ${d.reason} ₹${d.pnlAbs} (${d.pnlPct}% of credit)`);
  }
};
app.get('/api/strangle/status', (req, res) => res.json(strangleEngine.status()));
app.post('/api/strangle/enable', (req, res) => { strangleEngine.enabled = req.body?.enabled !== false; res.json({ ok: true, enabled: strangleEngine.enabled }); });

// ── GAMMA-BLAST ENGINE — expiry-day option-BUYING paper forward-test ──
const gammaBlastEngine = new GammaBlastEngine({ persistOpen: true, enabled: _strangleCfg.GAMMA_BLAST_ENGINE_ENABLED });
/* buy-low forward test. OFF by default: an engine whose expectation was MEASURED
   negative (-36.4 a trade, docs/123) does not turn itself on because it was
   merged. PAPER only — buylow-engine.js has no broker import and no order path. */
const BuyLowEngine = require('./buylow-engine');
/* AUTOMATIC, from the same persisted switch every other engine reads. Until
   2026-09-15 this was `new BuyLowEngine({})`: the override file said true, the
   toggle rendered ON, and the engine had never once run — the only engine whose
   switch reached it by neither the constructor nor the boot-apply block. */
const buylowEngine = new BuyLowEngine({ enabled: _strangleCfg.BUYLOW_ENGINE_ENABLED });

gammaBlastEngine.onTrade = (event, d) => {
  if (event === 'open') {
    console.log(`[gamma-blast] BUY ${d.inst} ${d.strike}${d.side} @ ₹${d.entry} (${d.qty} lot · score ${d.score}/${d.level})`);
  } else {
    console.log(`[gamma-blast] EXIT ${d.inst} ${d.strike}${d.side} ${d.reason} ₹${d.pnl} (${d.pnlPct}%)`);
  }
};
app.get('/api/buylow/status', (_req, res) => res.json({ ...buylowEngine.status(), bars: 'sampled', barsWhy: 'session lows from REST chain polls (bot loop), not trades' }));   // T78

/* Enabling is a mutation and goes through the same guard as every other engine
   switch. The response carries the warning, so nothing can turn this on without
   the measured expectation coming back in the same payload. */
app.post('/api/buylow/enable', express.json(), (req, res) => {
  buylowEngine.enabled = req.body?.enabled !== false;
  try {
    /* Same shape as the gamma-blast switch: read through safe-write so a corrupt
       overrides file is RECOVERED rather than read as `{}` and written back —
       that defect once erased STRANGLE_CAPITAL and MAX_DAILY_LOSS_PERCENT.
       There is no _readOverrides/_writeOverrides helper in this file; the first
       version of this route called two that do not exist, which would have
       thrown the moment somebody opened it. */
    const fsx = require('fs'), px = require('path');
    const f = px.join(__dirname, 'data', 'config-overrides.json');
    const o = require('./safe-write.js').readJsonSync(f, {
      fallback: {},
      onRecover: (reason, bak) => console.warn(`[buylow] overrides were corrupt (${reason}); recovered from ${bak}.`),
    });
    o.BUYLOW_ENGINE_ENABLED = buylowEngine.enabled;
    fsx.mkdirSync(px.dirname(f), { recursive: true });
    require('./safe-write.js').writeJsonSync(f, o, { pretty: true, backup: true });
  } catch (e) {
    /* The switch still took effect in memory; the failure travels in saveError. */
    buylowEngine._lastSaveError = `overrides: ${e.message}`;
  }
  const st = buylowEngine.status();
  res.json({ ok: true, enabled: buylowEngine.enabled, mode: st.mode,
             warning: st.warning, backtest: st.backtest, saveError: st.saveError });
});

app.get('/api/gamma-blast/status', (req, res) => res.json(gammaBlastEngine.status()));

/* ── GAMMA-BLAST v2 — volume + OI + OI-change score (1-10), best strike, paper buyer ──
   The SCORE runs whenever a chain arrives, every day, for NIFTY / SENSEX / BANKNIFTY.
   Paper TRADING is a separate switch, OFF until turned on (an engine does not arm
   itself by being merged), persisted like every other engine switch, and stopped by
   HALT-ALL. gamma-blast-v2.js has no broker import: it cannot place an order. */
const gb2Engine = new GammaBlastV2({
  enabled: _strangleCfg.GAMMA_BLAST_V2_ENABLED === true,
  amiIndex: (inst) => require('./ami-signals').indexView(inst),
  weightsFile: require('./data-paths.js').dataPath('gb2-weights.json', 'GB2_WEIGHTS_FILE'),
});
gb2Engine.onTrade = (event, d) => {
  if (d.control) return;   // the random-entry control trades quietly
  if (event === 'open') console.log(`[gb2] PAPER BUY ${d.inst} ${d.strike}${d.side} @ ${d.entry} x${d.lotsInit} lot · score ${d.score}/10 · ${d.bias}`);
  else console.log(`[gb2] PAPER EXIT ${d.inst} ${d.strike}${d.side} ${d.reason} Rs ${d.pnl} (${d.pnlPct}%, peak +${d.peakPct}%)`);
};
/* Outside market hours the bot loop does not fetch chains, so the page would be
   blank until 09:15. When the market is closed, a page view pulls the last chain
   once a minute (the connector caches it) so the score of the last session shows,
   marked closed. It is still one snapshot, so it shows as warming (max 6/10), and
   the paper engine cannot enter outside its window anyway. */
let _gb2ProbeAt = 0;
app.get('/api/gamma-blast/v2', async (req, res) => {
  let session = null;
  try { session = getMarketSession(); } catch (e) { _noteCatch('gamma-blast-session', e); }
  const closed = !!(session && !session.inMarketHours);
  if (closed && Date.now() - _gb2ProbeAt > 60000) {
    _gb2ProbeAt = Date.now();
    const feeds = [
      ['NIFTY', () => live.getNiftyOptionChain(_niftyLivePrice), 50, (c) => c.spotPrice ?? _niftyLivePrice],
      ['SENSEX', () => live.getOptionChain(), 100, (c) => c.spotPrice ?? _livePrice],
      ['BANKNIFTY', () => live.getBankNiftyOptionChain(_bankNiftyLivePrice), 100, (c) => c.spotPrice ?? _bankNiftyLivePrice],
    ];
    await Promise.all(feeds.map(([inst, get, step, spotOf]) =>
      Promise.race([get(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))])
        .then((c) => gb2Engine.update(inst, { spot: spotOf(c), atm: c.atmStrike, interval: step, rows: c.strikes, expiry: c.expiry }))
        .catch(() => {})));
  }
  res.json(Object.assign(gb2Engine.status(), { marketClosed: closed, bars: 'sampled', barsWhy: 'scores read REST chain polls (~5 s) and their LTP memory, not trades' }));   // T78
});
app.get('/api/gamma-blast/v2/calibration', (req, res) => res.json(gb2Engine.calibration()));
app.get('/api/gamma-blast/v2/stocks/calibration', (req, res) => res.json(gb2Stocks.calibration()));
/* Weights: set by hand, take the calibration's suggestion (only when it says there is
   enough data, unless force), or go back to the defaults. Local only. */
app.post('/api/gamma-blast/v2/weights', express.json(), (req, res) => {
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(String(req.socket.remoteAddress || ''))) return res.status(403).json({ ok: false, error: 'local only' });
  const eng = req.query.engine === 'stocks' ? gb2Stocks : gb2Engine;
  const b = req.body || {};
  try {
    if (b.reset) return res.json({ ok: true, weights: eng.resetWeights(), note: 'defaults' });
    if (b.apply === 'suggested') {
      const cal = eng.calibration();
      if (!cal.suggestedWeights) return res.status(409).json({ ok: false, error: 'no suggestion yet — ' + cal.need, samples: cal.samples, expiryDays: cal.expiryDays });
      return res.json({ ok: true, weights: eng.setWeights(cal.suggestedWeights, { from: 'calibration', samples: cal.samples, days: cal.days }) });
    }
    if (b.weights) return res.json({ ok: true, weights: eng.setWeights(b.weights, { from: 'manual' }) });
    res.status(400).json({ ok: false, error: 'send {weights:{dir,vol,oi,mom,gam,liq}} or {apply:"suggested"} or {reset:true}' });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

/* ── stock options, the liquid few ──────────────────────────────────────────
   The same scorer over the stock-option sweep. Stock chains are re-read about
   every 14 minutes, so the "right now" window is 20 minutes, not 5, and the
   scanner never trades: it only ranks. Only stocks whose ATM call AND put
   spread are both under 1.5% qualify — the 18-09 measurement put the median
   stock-option spread at 7.3%, which eats a gamma move whole. */
const gb2Stocks = new GammaBlastV2({
  name: 'stocks', enabled: false, control: false, logDir: null, windowMin: 20, depth: 3, minPremium: 2,
  tradesFile: require('./data-paths.js').dataPath('gb2-stocks-trades.json', 'GB2_STOCKS_TRADES_FILE'),
  openFile: require('./data-paths.js').dataPath('gb2-stocks-open.json', 'GB2_STOCKS_OPEN_FILE'),
  controlFile: require('./data-paths.js').dataPath('gb2-stocks-control.json', 'GB2_STOCKS_CONTROL_FILE'),
  /* logged too (22-09-2026) so the stock score gets its own calibration */
  logDir: require('./data-paths.js').dataPath('gb2-stocks-score-log', 'GB2_STOCKS_LOG_DIR'),
  weightsFile: require('./data-paths.js').dataPath('gb2-stocks-weights.json', 'GB2_STOCKS_WEIGHTS_FILE'),
  lotOf: (s) => require('./nse-sources').lotOf(s) || null,
  newsOf: (s) => _gb2NewsOf(s),
});
/* The strongest news item on a stock in the last 24 h, scored 1-10 with a direction
   by the same rule the ORB scanner uses (impact, freshness, surprise, source).
   An estimate, not a forecast. Cached a minute per stock. */
const _gb2NewsCache = new Map();
function _gb2NewsOf(sym) {
  const hit = _gb2NewsCache.get(sym); if (hit && Date.now() - hit.at < 60000) return hit.v;
  let v = null;
  try {
    const { scoreNews } = require('./orb-scanner');
    const cut = Date.now() - 24 * 3600e3;
    for (const it of (_stockNewsItems().items || [])) {
      if (!(it.symbols || []).includes(sym)) continue;
      const at = Date.parse(it.publishedAt || it.capturedAt || ''); if (!Number.isFinite(at) || at < cut) continue;
      const sc = scoreNews({ headline: it.title, detail: it.summary, at, tier: it.tier, kind: it.tier === 'A1' ? 'FILING' : 'MEDIA' }, Date.now());
      if (!v || sc.score > v.score) v = { score: sc.score, dir: sc.dir, headline: it.title, source: it.tier === 'A1' ? 'NSE filing' : (it.sourceName || it.source || 'media'), link: it.url || null,
        time: new Date(at + 330 * 60000).toISOString().slice(11, 16), label: 'આ અંદાજ છે, ખાતરી નથી.' };
    }
  } catch (_) { v = null; }
  _gb2NewsCache.set(sym, { at: Date.now(), v });
  return v;
}
let _gb2StockPick = { at: null, symbols: [], considered: 0, reason: 'not run yet' };
function _gb2FeedStocks() {
  try {
    const cands = [];
    for (const [sym, rec] of (_soStore.latest || new Map())) {
      if (!rec || !rec.ok || !rec.ind || !Array.isArray(rec.strikes)) continue;
      const iv = (k) => (rec.ind[k] ? rec.ind[k].v : null);
      const sc = iv('atmCeSpreadPct'), sp = iv('atmPeSpreadPct'), spot = iv('spot'), atmK = iv('atmStrike');
      if (!(sc != null && sp != null && sc <= 1.5 && sp <= 1.5 && spot > 0 && atmK != null)) continue;
      if (rec.master && rec.master.banToday) continue;
      const atmRow = rec.strikes.find((x) => x.k === atmK) || {};
      const vol = (Number(atmRow.ce && atmRow.ce.vol) || 0) + (Number(atmRow.pe && atmRow.pe.vol) || 0);
      cands.push({ sym, rec, vol, spot });
    }
    cands.sort((a, b) => b.vol - a.vol);
    const pick = cands.slice(0, 10);
    for (const c of pick) {
      const ks = c.rec.strikes.map((x) => x.k).filter((k) => k != null).sort((a, b) => a - b);
      const steps = []; for (let i = 1; i < ks.length; i++) steps.push(ks[i] - ks[i - 1]);
      steps.sort((a, b) => a - b);
      const interval = steps.length ? steps[Math.floor(steps.length / 2)] : 0;
      if (!(interval > 0)) continue;
      const leg = (L) => (L ? { ltp: L.ltp, bid: L.bid, ask: L.ask, oi: L.oi, prevOi: L.prevOi, volume: L.vol, iv: L.iv, bidQty: L.bidQty, askQty: L.askQty } : null);
      gb2Stocks.update(c.sym, {
        at: c.rec.at, spot: c.spot, interval, expiry: c.rec.ind.expiry ? c.rec.ind.expiry.v : null,
        lot: require('./nse-sources').lotOf(c.sym) || (c.rec.master ? c.rec.master.lot : null),
        rows: c.rec.strikes.map((x) => ({ strike: x.k, ce: leg(x.ce), pe: leg(x.pe) })),
      });
    }
    _gb2StockPick = { at: new Date().toISOString(), symbols: pick.map((c) => c.sym), considered: cands.length,
      reason: pick.length ? null : 'no stock had ATM call and put spread both under 1.5%' };
  } catch (e) { _gb2StockPick = Object.assign({}, _gb2StockPick, { reason: 'error: ' + e.message }); }
}
_onSharedTick('gb2-feed-stocks', 60000, () => { try { if (getMarketSession().inMarketHours) _gb2FeedStocks(); } catch (e) { _noteCatch('gb2-feed-stocks', e); } });
app.get('/api/gamma-blast/v2/stocks', (req, res) => {
  if (!_gb2StockPick.at || Date.now() - Date.parse(_gb2StockPick.at) > 60000) _gb2FeedStocks();
  const st = gb2Stocks.status();
  const inst = {};
  for (const s of _gb2StockPick.symbols) if (st.instruments[s]) inst[s] = st.instruments[s];
  res.json({ ok: true, pick: _gb2StockPick, instruments: inst, windowMin: 20,
    note: 'Stock chains are read about every 14 minutes, so this ranks, it does not time. No paper trades. Lot size from the stock master.' });
});
app.post('/api/gamma-blast/v2/enable', express.json(), (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ ok: false, error: 'local only - the network does not get to arm a trading engine' });
  }
  gb2Engine.enabled = req.body?.enabled !== false;
  _persistEngineOverride({ GAMMA_BLAST_V2_ENABLED: gb2Engine.enabled });
  res.json({ ok: true, enabled: gb2Engine.enabled, note: 'paper only' });
});
app.post('/api/gamma-blast/enable', (req, res) => {
  gammaBlastEngine.enabled = req.body?.enabled !== false;
  // persist across restarts (same mechanism as strangle/directional engine state)
  try {
    const fs = require('fs'), p = require('path');
    const f = p.join(__dirname, 'data', 'config-overrides.json');
    // P1-T2: same defect as _persistEngineOverride — a corrupt file read as `{}`, then written
    // back, erasing STRANGLE_CAPITAL and MAX_DAILY_LOSS_PERCENT. Also keeps the .bak in step:
    // after P1-T1 a raw write here would leave the backup stale.
    const o = require('./safe-write.js').readJsonSync(f, {
      fallback: {},
      onRecover: (reason, bak) => console.warn(`[gamma-blast] overrides were corrupt (${reason}); recovered from ${bak}.`),
    });
    o.GAMMA_BLAST_ENGINE_ENABLED = gammaBlastEngine.enabled;
    fs.mkdirSync(p.dirname(f), { recursive: true });
    require('./safe-write.js').writeJsonSync(f, o, { pretty: true, backup: true });
  } catch (e) {
    console.error(`[gamma-blast] REFUSING to persist enable=${gammaBlastEngine.enabled}: ${e.message}`);
    console.error('[gamma-blast] config-overrides.json is unreadable. File untouched. Setting NOT saved.');
  }
  res.json({ ok: true, enabled: gammaBlastEngine.enabled });
});

// ── TREND-RIDE ENGINE — "premium ~15 → 100-pt trend ride" paper forward-test ──
// Directional option BUYER. Entry = premium ~15 on a >=triggerPts coiled trend
// move; EXIT driven by the OUT-OF-SAMPLE-validated underlying bracket (target/stop
// in index points, docs/STRATEGY-PREM15-RIDE-POC.md §10). Off by default; paper only.
const trendRideEngine = new TrendRideEngine({ enabled: _strangleCfg.TREND_RIDE_ENABLED });
trendRideEngine.onTrade = (event, d) => {
  if (event === 'open') {
    console.log(`[trend-ride] BUY ${d.inst} ${d.strike}${d.side} @ ₹${d.entry} (${d.qty} lot · move ${d.entryMove} · tgt+${d.target}/stop-${d.stop} pts)`);
  } else {
    console.log(`[trend-ride] EXIT ${d.inst} ${d.strike}${d.side} ${d.reason} ₹${d.pnl} (${d.pnlPct}% · spotMove ${d.spotMove})`);
  }
};
app.get('/api/trend-ride/status', (req, res) => res.json({ ...trendRideEngine.status(), bars: 'sampled', barsWhy: 'minute closes from REST chain polls (bot loop), not trades' }));   // T78
app.post('/api/trend-ride/enable', (req, res) => {
  trendRideEngine.enabled = req.body?.enabled !== false;
  // persist across restarts (same fail-closed mechanism as the other engines)
  try {
    const fs = require('fs'), p = require('path');
    const f = p.join(__dirname, 'data', 'config-overrides.json');
    const o = require('./safe-write.js').readJsonSync(f, {
      fallback: {},
      onRecover: (reason, bak) => console.warn(`[trend-ride] overrides were corrupt (${reason}); recovered from ${bak}.`),
    });
    o.TREND_RIDE_ENABLED = trendRideEngine.enabled;
    fs.mkdirSync(p.dirname(f), { recursive: true });
    require('./safe-write.js').writeJsonSync(f, o, { pretty: true, backup: true });
  } catch (e) {
    console.error(`[trend-ride] REFUSING to persist enable=${trendRideEngine.enabled}: ${e.message}`);
    console.error('[trend-ride] config-overrides.json is unreadable. File untouched. Setting NOT saved.');
  }
  res.json({ ok: true, enabled: trendRideEngine.enabled });
});

// ==================== AFTERNOON ENGINE ENDPOINTS ====================
app.get('/api/afternoon/status', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  res.json({ ...eng.status(), halt: eng.getHaltStatus() });
});

app.post('/api/afternoon/auto', (req, res) => {
  const inst = String(req.query.inst || req.body?.inst || 'SENSEX').toUpperCase();
  const { enabled } = req.body;
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  eng.setAutoEnabled(!!enabled);
  _persistEngineOverride({ [inst === 'NIFTY' ? 'NIFTY_AFTERNOON_AUTO' : 'SENSEX_AFTERNOON_AUTO']: !!enabled });
  res.json({ ok: true, instrument: inst, autoEnabled: !!enabled });
});

app.get('/api/afternoon/score', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  const score = eng.computeScore();
  res.json({ instrument: inst, ...score });
});

app.get('/api/afternoon/config', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  res.json(eng.getConfig());
});

app.patch('/api/afternoon/config', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  const applied = eng.setConfig(req.body || {});
  res.json({ ok: true, applied });
});

app.post('/api/afternoon/reset', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  const was = eng.resetHalt();
  res.json({ ok: true, instrument: inst, was, halt: eng.getHaltStatus() });
});

app.get('/api/afternoon/position', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const pos = inst === 'NIFTY' ? niftyAfternoonOpenPosition : afternoonOpenPosition;
  const closed = inst === 'NIFTY' ? niftyAfternoonClosedPositions : afternoonClosedPositions;
  if (!pos) return res.json({ open: false, closed: closed.slice(-5) });
  res.json({ open: true, position: pos, closed: closed.slice(-5) });
});

app.post('/api/afternoon/test-trade', async (req, res) => {
  const inst   = String(req.query.inst || req.body?.inst || 'SENSEX').toUpperCase();
  const signal = String(req.query.signal || req.body?.signal || 'CALL').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyAfternoonEngine : afternoonEngine;
  try {
    const result = await eng.forceEntry(signal);
    res.json({ inst, signal, session: 'AFTERNOON', ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================== MANUAL TEST TRADE ====================
// Forces a paper entry for end-to-end pipeline validation (sizing, strike
// walk, slippage, exit, equity persist) without waiting for a live ORB signal.
// POST /api/test-trade?inst=NIFTY&signal=CALL   (paper mode only)
app.post('/api/test-trade', async (req, res) => {
  const inst   = String(req.query.inst || req.body?.inst || 'NIFTY').toUpperCase();
  const signal = String(req.query.signal || req.body?.signal || 'CALL').toUpperCase();
  const eng = inst === 'NIFTY' ? niftyEngine : engine;
  try {
    const result = await eng.forceEntry(signal);
    res.json({ inst, signal, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ==================== STRATEGY CONFIG (live editor) ====================
// Applies to both engines at runtime. Overrides persist to data/config-overrides.json
// (not to .env, which stays pristine for version control).
const CONFIG_OVERRIDE_PATH = require('path').join(__dirname, 'data', 'config-overrides.json');

// Merge-persist engine-state keys (auto on/off etc.) so they survive restarts.
// Hoisted: used by the /auto routes declared above this point.
function _persistEngineOverride(patch) {
  try {
    const fs = require('fs');
    const dir = require('path').dirname(CONFIG_OVERRIDE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    // P1-T1: the data was destroyed on the READ, not the write. `catch (_) {}` collapsed
    // "the file is corrupt" into "the file is empty", and the next line spread that empty
    // object back to disk. One toggle erased 11 keys, including STRANGLE_CAPITAL and
    // MAX_DAILY_LOSS_PERCENT. Recover from .bak; if unrecoverable, REFUSE to write.
    const existing = require('./safe-write.js').readJsonSync(CONFIG_OVERRIDE_PATH, {
      fallback: {},
      onRecover: (reason, bak) => console.warn(`[config] overrides were corrupt (${reason}); recovered from ${bak}.`),
    });
    require('./safe-write.js').writeJsonSync(CONFIG_OVERRIDE_PATH, { ...existing, ...patch },
      { pretty: true, backup: true });
    console.log('[config] persisted engine state:', patch);
  } catch (err) {
    console.error(`[config] REFUSING to persist ${JSON.stringify(patch)}: ${err.message}`);
    console.error('[config] config-overrides.json is unreadable. File untouched. Engine state NOT saved.');
  }
}

function _loadConfigOverrides() {
  try {
    const fs = require('fs');
    if (fs.existsSync(CONFIG_OVERRIDE_PATH)) {
      const data = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null });
      if (engine?.setConfig)      engine.setConfig(data);
      if (niftyEngine?.setConfig) niftyEngine.setConfig(data);
      console.log(`[config] Loaded overrides from ${CONFIG_OVERRIDE_PATH}`);
      return data;
    }
  } catch (err) {
    console.warn('[config] failed to load overrides:', err.message);
  }
  return {};
}
const _cfgOverrides = _loadConfigOverrides();

// ORDER MATTERS. `CAPITAL_TOTAL` in config-overrides.json is a BALANCE, not a setting, and
// setConfig() writes it straight onto `this.capital` (execution-engine.js:113). Restoring equity
// BEFORE the overrides meant ₹88,011 of real SENSEX equity was overwritten with the stored
// ₹1,00,000 on every boot — inflating both the per-trade budget and the daily-loss brake
// (execution-engine.js:302), so a bleeding account never tightened its own risk, and a growing one
// could never compound across a restart. Restored state is the account. It must be the last word.
engine.restoreEquity();
niftyEngine.restoreEquity();

// Safe numeric bounds for each field
const CONFIG_SPEC = {
  STOP_LOSS_PERCENT:         { min: 5,   max: 90,     step: 1,   label: 'Stop Loss %',         unit: '%' },
  TARGET_PERCENT:            { min: 10,  max: 500,    step: 5,   label: 'Target %',            unit: '%' },
  TRAIL_AFTER_MULTIPLE:      { min: 1,   max: 10,     step: 0.25, label: 'Trail After ×',      unit: '×' },
  TRAIL_LOCK_PERCENT:        { min: 10,  max: 95,     step: 5,   label: 'Trail Lock %',        unit: '%' },
  CAPITAL_PER_TRADE_PERCENT: { min: 0.5, max: 50,     step: 0.5, label: 'Capital/Trade %',     unit: '%' },
  MAX_DAILY_LOSS_PERCENT:    { min: 0.5, max: 10,     step: 0.25, label: 'Max Daily Loss %',   unit: '%' },
  CAPITAL_TOTAL:             { min: 10000, max: 100000000, step: 10000, label: 'Total Capital', unit: '₹' }
};

app.get('/api/strategy-config', (req, res) => {
  const cur = engine?.getConfig ? engine.getConfig() : {};
  res.json({ spec: CONFIG_SPEC, values: cur });
});

app.patch('/api/strategy-config', (req, res) => {
  const body = req.body || {};
  // Validate each field against spec
  const clean = {};
  const errors = [];
  for (const [k, v] of Object.entries(body)) {
    const spec = CONFIG_SPEC[k];
    if (!spec) { errors.push(`${k}: unknown field`); continue; }
    const n = Number(v);
    if (!isFinite(n))       { errors.push(`${k}: not a number`); continue; }
    if (n < spec.min || n > spec.max) {
      errors.push(`${k}: out of range [${spec.min}, ${spec.max}]`); continue;
    }
    clean[k] = n;
  }
  if (errors.length) return res.status(400).json({ error: 'validation failed', details: errors });
  if (!Object.keys(clean).length) return res.status(400).json({ error: 'no valid fields to update' });

  // Apply to both engines
  const applied = {};
  if (engine?.setConfig)      Object.assign(applied, engine.setConfig(clean));
  if (niftyEngine?.setConfig) niftyEngine.setConfig(clean);

  // Persist the full merged override set
  try {
    const fs = require('fs');
    const path = require('path');
    const dir = path.dirname(CONFIG_OVERRIDE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let existing = {};
    if (fs.existsSync(CONFIG_OVERRIDE_PATH)) {
      try { existing = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null }) || {}; } catch(e) { _noteCatch('config-overrides-read', e); }
    }
    const merged = { ...existing, ...applied };
    fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));
    console.log('[config] persisted overrides:', applied);
  } catch (err) { _noteCatch('config-overrides-persist', err);
    console.error('[config] persist failed:', err.message);
  }

  res.json({ ok: true, applied, values: engine.getConfig() });
});

app.post('/api/strategy-config/reset', (req, res) => {
  try {
    const fs = require('fs');
    if (fs.existsSync(CONFIG_OVERRIDE_PATH)) fs.unlinkSync(CONFIG_OVERRIDE_PATH);
  } catch (_) {}
  // Re-create engines' values from original env defaults by calling setConfig with env values
  const envVals = {};
  for (const k of Object.keys(CONFIG_SPEC)) {
    if (process.env[k] != null) envVals[k] = Number(process.env[k]);
  }
  if (engine?.setConfig)      engine.setConfig(envVals);
  if (niftyEngine?.setConfig) niftyEngine.setConfig(envVals);
  res.json({ ok: true, values: engine.getConfig() });
});

// ==================== HIGH/LOW MAPPING ====================
const _prevDayLevelsCache = {};

async function _fetchPrevTradingDayLevels(inst) {
  const upperInst = String(inst || 'SENSEX').toUpperCase();
  const cacheKey = `${upperInst}:${new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000).toISOString().slice(0, 10)}`;
  const cached = _prevDayLevelsCache[cacheKey];
  if (cached && (Date.now() - cached.at) < 15 * 60 * 1000) return cached.data;

  try {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    const symbol = upperInst === 'NIFTY' ? '^NSEI' : '^BSESN';
    const period2 = new Date();
    const period1 = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const rows = await yf.historical(symbol, { period1, period2, interval: '1d' });
    const clean = (rows || []).filter(r => Number.isFinite(r?.high) && Number.isFinite(r?.low));
    const todayStr = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000).toISOString().slice(0, 10);
    const prev = clean.filter(r => new Date(r.date).toISOString().slice(0, 10) < todayStr).at(-1);
    if (prev) {
      const data = {
        inst: upperInst,
        tradeDate: new Date(prev.date).toISOString().slice(0, 10),
        high: +Number(prev.high).toFixed(2),
        low: +Number(prev.low).toFixed(2),
      };
      _prevDayLevelsCache[cacheKey] = { at: Date.now(), data };
      return data;
    }
  } catch (_) {}

  if (!live?.client?._post) throw new Error('historical index feed unavailable');

  const securityId = upperInst === 'NIFTY'
    ? (INDEX_ID.NIFTY)
    : (INDEX_ID.SENSEX);

  const todayIST = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000);
  for (let back = 1; back <= 7; back++) {
    const from = new Date(todayIST.getTime() - back * 24 * 60 * 60 * 1000);
    const day = from.toISOString().slice(0, 10);
    try {
      const r = await live.client._post('/v2/charts/intraday', {
        securityId: String(securityId),
        exchangeSegment: 'IDX_I',
        instrument: 'INDEX',
        interval: '1',
        fromDate: day,
        toDate: day,
      });
      const highs = Array.isArray(r?.high) ? r.high.map(Number).filter(Number.isFinite) : [];
      const lows = Array.isArray(r?.low) ? r.low.map(Number).filter(Number.isFinite) : [];
      if (!highs.length || !lows.length) continue;

      const data = {
        inst: upperInst,
        tradeDate: day,
        high: +Math.max(...highs).toFixed(2),
        low: +Math.min(...lows).toFixed(2),
      };
      _prevDayLevelsCache[cacheKey] = { at: Date.now(), data };
      return data;
    } catch (_) {}
  }
  throw new Error(`previous trading day data not found for ${upperInst}`);
}

app.get('/api/prev-day-levels', async (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  try {
    const base = await _fetchPrevTradingDayLevels(inst);
    let spot = 0;
    try {
      const quote = inst === 'NIFTY' ? await live.getNiftyPrice() : await live.getSensexPrice();
      spot = Number(quote?.price || 0);
    } catch (_) {
      spot = inst === 'NIFTY' ? await _fetchYahooNiftyPrice() : await _fetchYahooPrice();
    }
    const aboveHigh = spot > base.high ? +(spot - base.high).toFixed(2) : +(base.high - spot).toFixed(2);
    const belowLow = spot < base.low ? +(base.low - spot).toFixed(2) : +(spot - base.low).toFixed(2);
    res.json({
      ...base,
      spot: +spot.toFixed(2),
      range: +(base.high - base.low).toFixed(2),
      aboveHigh,
      belowLow,
      highStatus: spot > base.high ? 'ABOVE Y-HIGH' : spot === base.high ? 'AT Y-HIGH' : 'BELOW Y-HIGH',
      lowStatus: spot < base.low ? 'BELOW Y-LOW' : spot === base.low ? 'AT Y-LOW' : 'ABOVE Y-LOW'
    });
  } catch (err) {
    res.status(500).json({ error: err.message, inst, high: 0, low: 0, spot: 0, range: 0 });
  }
});

// Returns the intraday H/L record for the requested instrument including
// the full path of breaks (each time a new H or L was set, with timestamp).
app.get('/api/hl-record', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const rec = _hlRecord[inst];
  if (!rec) return res.status(400).json({ error: 'unknown instrument' });

  const fmtTime = (ms) => ms ? new Date(ms + 5.5*3600*1000).toISOString().slice(11, 19) : null;
  const path = (arr) => arr.map(e => ({ time: fmtTime(e.t), price: +e.p.toFixed(2), ts: e.t }));

  // Per-break CE/PE premium snapshot (captured by _snapshotChainAtHL when a
  // new H or L prints). Lets the dashboard show "at that high, ATM CE was X,
  // ATM PE was Y" — useful for entry-pricing analysis.
  const callPutLog = (rec.chainLog || []).map(e => ({
    time:      fmtTime(e.t),
    ts:        e.t,
    price:     e.p,
    dir:       e.dir,                   // 'HIGH' or 'LOW'
    atmStrike: e.atmStrike,
    ce:        +Number(e.ce  || 0).toFixed(2),
    pe:        +Number(e.pe  || 0).toFixed(2),
    ceVol:     e.ceVol || 0,
    peVol:     e.peVol || 0
  }));

  res.json({
    inst,
    date: rec.date,
    high:       +rec.high.toFixed(2),
    highTime:   fmtTime(rec.highAt),
    highAt:     rec.highAt,
    low:        +rec.low.toFixed(2),
    lowTime:    fmtTime(rec.lowAt),
    lowAt:      rec.lowAt,
    highBreaks: path(rec.highPath),
    lowBreaks:  path(rec.lowPath),
    range:      +(rec.high - rec.low).toFixed(2),
    callPutLog                          // [{time,price,dir,atmStrike,ce,pe,ceVol,peVol}]
  });
});

// ==================== TREND FROM H/L BREAK SEQUENCE ====================
// Merges highBreaks + lowBreaks into a time-ordered event log, then judges
// trend from the tail. Distinct from the VWAP/momentum detectTrend() —
// this one is purely structural (HH/HL pattern detection).
//
// Rules:
//   HIGH_TREND  → last 3+ events are HIGH breaks (no LOW since)
//   LOW_TREND   → last 3+ events are LOW breaks  (no HIGH since)
//   RANGE       → mixed or insufficient breaks
//
// Confidence scaled by: consecutive count, time since opposite break,
// price-vs-ORB position, price-vs-VWAP alignment.
function _computeTrendFromHL(inst, currentPrice, orbHigh, orbLow, vwap) {
  const rec = _hlRecord[inst];
  if (!rec) return { trend: 'UNKNOWN', confidence: 0, reason: 'no record' };

  // Merge & sort by timestamp
  const events = [
    ...rec.highPath.map(e => ({ t: e.t, p: e.p, dir: 'HIGH' })),
    ...rec.lowPath.map (e => ({ t: e.t, p: e.p, dir: 'LOW'  }))
  ].sort((a, b) => a.t - b.t);
  if (events.length < 2) return {
    trend: 'RANGE', confidence: 10, reason: 'not enough breaks yet',
    events: events.length,
    researchBias: 'NEUTRAL',
    actionLabel: 'WAIT',
    paperOnly: true,
    recommendationStatus: 'disabled_uncalibrated',
    recommend: 'WAIT'
  };

  // Count tail consecutive same-direction events
  const tailDir = events[events.length - 1].dir;
  let consec = 1;
  for (let i = events.length - 2; i >= 0; i--) {
    if (events[i].dir === tailDir) consec++;
    else break;
  }
  const oppositeIdx = events.length - 1 - consec;
  const lastOppositeTime = oppositeIdx >= 0 ? events[oppositeIdx].t : null;
  const minsSinceOpposite = lastOppositeTime
    ? Math.round((Date.now() - lastOppositeTime) / 60000)
    : null;

  // Base label
  let trend, researchBias, actionLabel;
  if (consec >= 3 && tailDir === 'HIGH')     { trend = 'HIGH_TREND'; researchBias = 'UPSIDE_PRESSURE'; actionLabel = 'WATCH_UPSIDE'; }
  else if (consec >= 3 && tailDir === 'LOW') { trend = 'LOW_TREND';  researchBias = 'DOWNSIDE_PRESSURE'; actionLabel = 'WATCH_DOWNSIDE'; }
  else                                       { trend = 'RANGE';      researchBias = 'NEUTRAL'; actionLabel = 'WAIT'; }

  // Confidence scoring 0-100
  let conf = Math.min(40, consec * 12);                                                // structure
  if (currentPrice && orbHigh && currentPrice > orbHigh) conf += (tailDir === 'HIGH' ? 25 : -10);  // ORB break align
  if (currentPrice && orbLow  && currentPrice < orbLow)  conf += (tailDir === 'LOW'  ? 25 : -10);
  if (vwap && currentPrice) {
    const aboveVwap = currentPrice > vwap;
    if (aboveVwap && tailDir === 'HIGH') conf += 15;
    if (!aboveVwap && tailDir === 'LOW') conf += 15;
  }
  if (minsSinceOpposite && minsSinceOpposite > 30) conf += 10;                          // sticky trend
  conf = Math.max(0, Math.min(100, conf));

  // Structure flags (HH/HL/LH/LL — quick read for the dashboard badge)
  const lastTwoHighs = rec.highPath.slice(-2);
  const lastTwoLows  = rec.lowPath.slice(-2);
  const makingHH = lastTwoHighs.length === 2 && lastTwoHighs[1].p > lastTwoHighs[0].p;
  const makingLL = lastTwoLows.length  === 2 && lastTwoLows[1].p  < lastTwoLows[0].p;
  const makingHL = lastTwoLows.length  === 2 && lastTwoLows[1].p  > lastTwoLows[0].p;
  const makingLH = lastTwoHighs.length === 2 && lastTwoHighs[1].p < lastTwoHighs[0].p;

  return {
    inst,
    trend,
    researchBias,
    actionLabel,
    paperOnly: true,
    recommendationStatus: 'disabled_uncalibrated',
    recommendationNote: 'H/L trend is a structural research read only. It is not a broker order, recommendation, or calibrated probability.',
    /* Deprecated compatibility field. New UI should read actionLabel. */
    recommend: actionLabel,
    confidence: conf,
    consec,
    tailDir,
    lastOppositeMinsAgo: minsSinceOpposite,
    structure: { higherHighs: makingHH, lowerLows: makingLL, higherLows: makingHL, lowerHighs: makingLH },
    reason:
      trend === 'HIGH_TREND' ? `${consec} new highs without a new low${minsSinceOpposite ? ` (${minsSinceOpposite}m since last low)` : ''}` :
      trend === 'LOW_TREND'  ? `${consec} new lows without a new high${minsSinceOpposite ? ` (${minsSinceOpposite}m since last high)` : ''}` :
                               `mixed breaks (last ${consec}× ${tailDir})`,
    currentPrice, orbHigh, orbLow, vwap,
    eventsCount: events.length
  };
}

app.get('/api/trend', (req, res) => {
  const inst = String(req.query.inst || 'NIFTY').toUpperCase();
  const isNifty = inst === 'NIFTY';
  const ctx = {
    currentPrice: isNifty ? niftyPrices.at?.(-1) ?? null : prices.at?.(-1) ?? null,
    orbHigh:      isNifty ? niftyOrbHigh : orbHigh,
    orbLow:       isNifty ? niftyOrbLow  : orbLow,
    vwap:         isNifty ? niftyVwap    : vwap
  };
  res.json(_computeTrendFromHL(inst, ctx.currentPrice, ctx.orbHigh, ctx.orbLow, ctx.vwap));
});

// ==================== END-OF-DAY SUMMARY ====================
// Aggregates today's trades + signal accuracy for both instruments. Auto-fires
// once at 15:35 IST (5 min after market close) — logs banner, can be polled
// via /api/eod-summary at any time.
function _eodSummary() {
  const todayStr = new Date().toDateString();
  const agg = (positions, label) => {
    const today = positions.filter(p => p.exitAt && new Date(p.exitAt).toDateString() === todayStr);
    const wins   = today.filter(p => parseFloat(p.finalPnlAbs || 0) > 0);
    const losses = today.filter(p => parseFloat(p.finalPnlAbs || 0) < 0);
    const pnl = today.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
    const winRate = today.length ? +(100 * wins.length / today.length).toFixed(1) : null;
    const grossWin  = wins  .reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
    const grossLoss = losses.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
    return {
      instrument: label,
      tradesToday: today.length,
      wins: wins.length,
      losses: losses.length,
      winRate,
      pnl: +pnl.toFixed(0),
      grossWin: +grossWin.toFixed(0),
      grossLoss: +grossLoss.toFixed(0),
      // A day with no trades has no best or worst trade. Zero would read as
      // "the best trade today broke even", which is a different claim.
      bestTrade:   today.length ? +Math.max(...today.map(p => parseFloat(p.finalPnlAbs || 0))).toFixed(0) : null,
      worstTrade:  today.length ? +Math.min(...today.map(p => parseFloat(p.finalPnlAbs || 0))).toFixed(0) : null,
      trades: today.map(p => ({
        type: p.type, strike: p.strike, entry: p.entryPrice, exit: p.exitPrice,
        pnl: +parseFloat(p.finalPnlAbs || 0).toFixed(0),
        pnlPct: p.finalPnlPct, reason: p.exitReason, exitAt: p.exitAt
      }))
    };
  };
  const sensex = agg(closedPositions,      'SENSEX');
  const nifty  = agg(niftyClosedPositions, 'NIFTY');
  const totalPnl = sensex.pnl + nifty.pnl;
  return {
    date: todayStr,
    timestamp: Date.now(),
    totalPnl,
    overallWinRate: (sensex.tradesToday + nifty.tradesToday)
      ? +(100 * (sensex.wins + nifty.wins) / (sensex.tradesToday + nifty.tradesToday)).toFixed(1)
      : null,
    sensex, nifty
  };
}

app.get('/api/eod-summary', (req, res) => res.json(_eodSummary()));
app.get('/api/claude-status', (_req, res) => res.json(claudeAiStatus()));
app.get('/api/redis-status', async (_req, res) => res.json(await redisStore.status()));

// ── Breakout event log (DAY / ORB / SWING high-low breaks) ────────────────────
app.get('/api/breakouts', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const log = _breakoutLog[inst];
  if (!log) return res.json({ inst, events: [] });
  // newest first
  const events = [...log.events].reverse().map(e => ({
    type: e.type, dir: e.dir, level: e.level, price: e.price,
    delta: +(e.price - e.level).toFixed(2), time: e.time, at: e.at
  }));
  res.json({ inst, date: log.date, count: events.length, events });
});

// ── Reversal events (high/low rejection + break-of-structure) ─────────────────
app.get('/api/reversals', (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const log = _reversalLog[inst];
  if (!log) return res.json({ inst, events: [] });
  const events = [...log.events].reverse();
  res.json({ inst, date: log.date, count: events.length, events });
});

// ── High/Low TOUCH alerts ─────────────────────────────────────────────────────
// Recent "CE/PE touched a NEW session high/low" events for a feed/banner.
app.get('/api/hl-alerts', (req, res) => {
  const inst = String(req.query.inst || 'NIFTY').toUpperCase();
  const kind = String(req.query.kind || '').toUpperCase(); // optional HIGH|LOW filter
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 40));
  let list = _hlTouchAlerts[inst] || [];
  if (kind === 'HIGH' || kind === 'LOW') list = list.filter(e => e.kind === kind);
  res.json({ inst, bars: 'sampled', barsWhy: _BARS_WHY_OPT, count: list.length, alerts: list.slice(0, limit) });
});

// ── Last trading-session index H/L (real, from the feed's 1-min candles) ─────
// When today has no candles (holiday / pre-open / after a fresh restart with an
// empty live H/L store), the dashboard would otherwise show "--". This serves
// the most recent trading day's REAL index high/low + times so the panel is
// never blank — clearly dated so it is never mistaken for "today live".
const _lastHlCache = {}; // inst -> { at, data }
app.get('/api/last-session-hl', async (req, res) => {
  const inst = String(req.query.inst || 'NIFTY').toUpperCase();
  try {
    const cached = _lastHlCache[inst];
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return res.json(cached.data);
    const meta = getInstrumentMeta(inst);
    const secId = inst === 'NIFTY' ? (INDEX_ID.NIFTY)
                : inst === 'BANKNIFTY' ? (INDEX_ID.BANKNIFTY)
                : (INDEX_ID.SENSEX);
    const idxSeg = inst === 'SENSEX' ? 'IDX_I' : 'IDX_I';
    // Walk back up to 7 days to the most recent day that actually traded.
    const istNow = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000);
    let found = null;
    for (let back = 1; back <= 7 && !found; back++) {
      const d = new Date(istNow.getTime() - back * 86400000);
      const day = d.toISOString().slice(0, 10);
      try {
        const r = await live.client._post('/v2/charts/intraday', {
          securityId: String(secId), exchangeSegment: idxSeg, instrument: 'INDEX',
          interval: '1', fromDate: `${day} 09:14:00`, toDate: `${day} 15:30:00`
        });
        const ts = r?.timestamp || [], H = r?.high || [], L = r?.low || [], O = r?.open || [], C = r?.close || [];
        if (!ts.length) continue;
        const hi = Math.max(...H), lo = Math.min(...L.filter(x => x > 0));
        const hIdx = H.indexOf(hi), lIdx = L.indexOf(lo);
        const tm = (i) => { const t = new Date(ts[i] * 1000 + IST_OFFSET_MIN * 60000); return String(t.getUTCHours()).padStart(2,'0')+':'+String(t.getUTCMinutes()).padStart(2,'0'); };
        found = {
          inst, date: day, source: `${DATA_SOURCE}-1min`, live: false,
          high: +hi.toFixed(2), highAt: tm(hIdx),
          low: +lo.toFixed(2), lowAt: tm(lIdx),
          open: +Number(O[0] || 0).toFixed(2), close: +Number(C[C.length - 1] || 0).toFixed(2),
          rangePct: lo > 0 ? +(((hi - lo) / lo) * 100).toFixed(2) : 0
        };
      } catch (_) { /* try previous day */ }
    }
    if (!found) return res.status(404).json({ inst, error: 'no recent trading-day data available' });
    _lastHlCache[inst] = { at: Date.now(), data: found };
    res.json(found);
  } catch (err) {
    res.status(500).json({ inst, error: err.message });
  }
});

// ==================== POP SELLER (Sensibull-style) ====================
// Scan high-PoP sell candidates from the live option chain.
app.get('/api/pop/scan', async (req, res) => {
  const inst   = String(req.query.inst || 'NIFTY').toUpperCase();
  const minPoP = Math.max(50, Number(req.query.minPoP || 75)); // min 50% floor
  try {
    const meta  = getInstrumentMeta(inst);
    const spot  = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const chainStrikes = (chain.strikes || []).map(s => ({
      strike: Number(s.strike),
      ce: s.ce ? { ltp: Number(s.ce.ltp), delta: Number(s.ce.delta), iv: s.ce.iv, oi: Number(s.ce.oi || 0), volume: Number(s.ce.volume || 0) } : null,
      pe: s.pe ? { ltp: Number(s.pe.ltp), delta: Number(s.pe.delta), iv: s.pe.iv, oi: Number(s.pe.oi || 0), volume: Number(s.pe.volume || 0) } : null
    }));

    // Extract ATM IV from chain (best available IV near ATM)
    const atm = Math.round(spot / (inst === 'NIFTY' ? 50 : 100)) * (inst === 'NIFTY' ? 50 : 100);
    const atmRow = chainStrikes.find(s => s.strike === atm) || chainStrikes[Math.floor(chainStrikes.length/2)];
    const rawIV = atmRow?.ce?.iv || atmRow?.pe?.iv;
    const atmIV = rawIV && !isNaN(Number(rawIV)) ? Number(rawIV) : null;
    let regime = null;
    try {
      regime = await _computeRegime(inst);
    } catch (profileErr) {
      console.warn('[pop-profile] regime unavailable:', profileErr.message);
    }
    let indicators = null;
    try {
      indicators = (_marketIndicatorSnapshot(inst).rows || [])[0] || null;
    } catch (profileErr) {
      console.warn('[pop-profile] indicator snapshot unavailable:', profileErr.message);
    }
    const marketProfile = popSeller.saveMarketProfile(popSeller.buildMarketProfile({
      inst, spot, chainStrikes, atmIV, regime, indicators,
    }));

    const candidates = popSeller.scanPoP({ inst, spot, chainStrikes, minPoP, maxResults: 40, atmIV, marketProfile });
    const ironCondor = popSeller.buildIronCondor({ inst, spot, chainStrikes, minPoP, atmIV, marketProfile });
    const dte = popSeller.daysToExpiry(inst);
    res.json({
      inst, spot: +Number(spot).toFixed(2), minPoP, effectiveMinPoP: marketProfile.minPoP,
      marketProfile,
      atmIV: atmIV ? +(Number(atmIV) > 5 ? Number(atmIV) : Number(atmIV)*100).toFixed(1) : null,
      daysToExpiry: +(dte*365).toFixed(1),
      count: candidates.length, candidates, ironCondor
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// TradingView Pine trigger -> scan current chain -> open one paper-only PoP structure.
app.post('/api/pop/auto-paper', express.json(), async (req, res) => {
  const b = req.body || {};
  const key = b.key || req.headers['x-api-key'];
  const expectedKey = process.env.AMIBROKER_API_KEY || 'antigravity';
  if (key !== expectedKey) return res.status(401).json({ ok: false, error: 'unauthorized' });

  const inst = String(b.index || b.inst || 'NIFTY').toUpperCase();
  const minPoP = Math.max(50, Number(b.minPoP || 75));
  const openForInst = popSeller.getBook().filter((p) => p.status === 'OPEN' && String(p.inst).toUpperCase() === inst);
  if (openForInst.length) {
    return res.json({ ok: false, action: 'SKIP', reason: 'open_position_exists', inst, openPositions: openForInst.length });
  }

  try {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const chainStrikes = (chain.strikes || []).map(s => ({
      strike: Number(s.strike),
      ce: s.ce ? { ltp: Number(s.ce.ltp), delta: Number(s.ce.delta), iv: s.ce.iv, oi: Number(s.ce.oi || 0), volume: Number(s.ce.volume || 0) } : null,
      pe: s.pe ? { ltp: Number(s.pe.ltp), delta: Number(s.pe.delta), iv: s.pe.iv, oi: Number(s.pe.oi || 0), volume: Number(s.pe.volume || 0) } : null
    }));
    const atm = Math.round(spot / (inst === 'NIFTY' ? 50 : 100)) * (inst === 'NIFTY' ? 50 : 100);
    const atmRow = chainStrikes.find(s => s.strike === atm) || chainStrikes[Math.floor(chainStrikes.length / 2)];
    const rawIV = atmRow?.ce?.iv || atmRow?.pe?.iv;
    const atmIV = rawIV && !isNaN(Number(rawIV)) ? Number(rawIV) : null;
    let regime = null;
    try {
      regime = await _computeRegime(inst);
    } catch (profileErr) {
      console.warn('[pop-profile] regime unavailable:', profileErr.message);
    }
    let indicators = null;
    try {
      indicators = (_marketIndicatorSnapshot(inst).rows || [])[0] || null;
    } catch (profileErr) {
      console.warn('[pop-profile] indicator snapshot unavailable:', profileErr.message);
    }
    const marketProfile = popSeller.saveMarketProfile(popSeller.buildMarketProfile({
      inst, spot, chainStrikes, atmIV, regime, indicators,
    }));
    if (!marketProfile.allowSelling) {
      return res.json({ ok: false, action: 'SKIP', reason: 'market_profile_stand_down', inst, minPoP, marketProfile });
    }
    const structure = popSeller.buildIronCondor({ inst, spot, chainStrikes, minPoP, atmIV, marketProfile });
    if (!structure || !Array.isArray(structure.legs) || !structure.legs.length) {
      return res.json({ ok: false, action: 'SKIP', reason: 'no_qualifying_structure', inst, minPoP, marketProfile });
    }

    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const legKey = structure.legs
      .map((l) => `${String(l.action || 'SELL').toUpperCase()}:${l.type}:${l.strike}`)
      .sort()
      .join(',');
    const autoKey = String(b.alertId || `${day}|${inst}|${legKey}`).slice(0, 200);
    const source = String(b.source || 'pine-pop-seller').slice(0, 48);

    /* The same structure arriving twice. The instrument guard at the top of this
       route catches the common case — anything open for this instrument skips —
       so this catches the two it does not: a re-fired alert after the first
       structure has CLOSED, and two requests that both read an empty book. */
    const dup = popSeller.openByAutoKey(autoKey);
    if (dup.length) {
      return res.json({ ok: false, action: 'DUPLICATE', inst, autoKey,
        reason: `autoKey already has ${dup.length} open position(s)`,
        existingIds: dup.map((p) => p.id) });
    }

    /* EVERY leg is validated before ANY leg opens.
       Before 2026-09-02 this loop opened legs one at a time and returned 403
       BLOCKED on the first refusal — leaving the legs that had already opened in
       the book. A two-leg strangle became a naked short while the caller was
       told nothing had happened. Validation is now separated from opening. */
    const plan = structure.legs.map((leg) => ({
      leg,
      check: popSeller.validateSell({ inst, premium: leg.premium, lot: structure.lot, tradeMode: 'paper', autoKey }),
    }));
    const bad = plan.filter((p) => !p.check.ok);
    if (bad.length) {
      return res.status(403).json({ ok: false, action: 'BLOCKED', inst, autoKey,
        reason: `${bad.length} of ${plan.length} legs cannot be opened; nothing was opened`,
        legs: bad.map((p) => ({ type: p.leg.type, strike: p.leg.strike, reason: p.check.reason })) });
    }

    const structureId = `${autoKey}#${Date.now().toString(36)}`;
    const positions = [];
    let legIndex = 0;
    for (const leg of structure.legs) {
      const action = String(leg.action).toUpperCase() === 'BUY' ? 'BUY_' : 'SELL_';
      const result = popSeller.sellPoP({
        inst,
        side: action + leg.type,
        strike: leg.strike,
        type: leg.type,
        premium: leg.premium,
        lot: structure.lot,
        structureId,
        legIndex: legIndex++,
        legCount: structure.legs.length,
        /* The builder is named buildIronCondor and returns two uncovered short
           legs. That mislabel is already recorded in the module's health verdict,
           on pop.html and in pop-seller.test.js — but none of it reached the
           ledger, so a naked short landed in the book with nothing saying so.
           A warning that lives only on a screen does not survive into the record. */
        definedRisk: structure.definedRisk === true,
        /* The legs of ONE structure share the key on purpose — that is what the
           key is for. Only a SECOND structure under the same key is a duplicate,
           and that was refused above. */
        allowDuplicateAutoKey: true,
        pop: leg.pop,
        tradeMode: 'paper',
        source,
        auto: true,
        autoKey
      });
      /* Validation said every leg could open, so reaching here means something
         changed underneath us. Whatever opened is unwound before answering —
         the one thing that must never happen is a half-open structure sitting
         in the book behind a response that says BLOCKED. */
      if (!result.ok) {
        const undone = popSeller.unwindStructure(structureId, `leg ${legIndex} refused: ${result.reason}`);
        return res.status(409).json({ ok: false, action: 'PARTIAL_UNWOUND', inst, autoKey, structureId,
          reason: result.reason,
          openedThenUnwound: undone.ids,
          note: 'nothing is left open; the unwound rows stay in the book marked UNWOUND' });
      }
      positions.push(result.position);
    }

    res.json({ ok: true, action: 'PAPER_OPEN', inst, spot: +Number(spot).toFixed(2), minPoP,
      effectiveMinPoP: marketProfile.minPoP, marketProfile, autoKey, structureId,
      structureType: structure.structureType || null,
      definedRisk: structure.definedRisk === true,
      riskNote: structure.riskNote || null,
      positions });
  } catch (e) {
    res.status(500).json({ ok: false, action: 'ERROR', inst, error: e.message });
  }
});

// Payoff curve for a chosen IC / legs.
app.post('/api/pop/payoff', express.json(), (req, res) => {
  const { inst = 'NIFTY', spot, legs } = req.body || {};
  if (!spot || !Array.isArray(legs) || !legs.length) {
    return res.status(400).json({ error: 'spot and legs[] required' });
  }
  const curve = popSeller.payoffCurve(legs, Number(spot), popSeller.lotSize(inst));
  res.json({ inst, spot: +Number(spot).toFixed(2), curve });
});

// Record a sell (paper by default; live hard-gated).
app.post('/api/pop/sell', express.json(), (req, res) => {
  const b = req.body || {};
  const result = popSeller.sellPoP({
    inst: b.inst, side: b.side, strike: b.strike, type: b.type,
    premium: b.premium, lot: b.lot, pop: b.pop,
    tradeMode: b.paperOnly === true ? 'paper' : (process.env.TRADE_MODE || 'paper'),
    confirmLive: b.confirmLive === true,
    source: b.source,
    auto: b.auto === true,
    autoKey: b.autoKey
  });
  res.status(result.ok ? 200 : 403).json(result);
});

// Close a PoP position.
app.post('/api/pop/close', express.json(), (req, res) => {
  const { id, exitPremium } = req.body || {};
  res.json(popSeller.closePoP(id, exitPremium || 0));
});

// PoP book + status.
app.get('/api/pop/status', (_req, res) => res.json(popSeller.popStatus()));
app.get('/api/pop/profile', (req, res) => {
  try {
    const inst = req.query.inst ? String(req.query.inst).toUpperCase() : null;
    res.json({ ok: true, ...popSeller.loadMarketProfiles(inst) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── Extra indices (BANKEX, MIDCPNIFTY, FINNIFTY, VIX) via Yahoo Finance ───────
const _extraCache = { data: null, at: 0 };
app.get('/api/indices-extra', async (_req, res) => {
  if (_extraCache.data && Date.now() - _extraCache.at < 30000) return res.json(_extraCache.data);
  try {
    const YF = require('yahoo-finance2').default;
    const yf = new YF({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    const symbols = ['^NSEBANK', '^NSMIDCP', '^NSEI', '^INDIAVIX'];
    const quotes  = await Promise.all(symbols.map(s => yf.quote(s).catch(() => null)));
    const make = q => q ? { price: q.regularMarketPrice || 0, prev: q.regularMarketPreviousClose || 0 } : null;
    const data = {
      BANKEX:     make(quotes[0]),
      MIDCPNIFTY: make(quotes[1]),
      FINNIFTY:   make(quotes[2]),
      VIX:        make(quotes[3])
    };
    _extraCache.data = data; _extraCache.at = Date.now();
    res.json(data);
  } catch (e) { res.json({}); }
});

// Persist today's EOD snapshot to data/eod-YYYY-MM-DD.json.
// Runs every 5 min during market hours (9:15–15:35 IST) for live intraday updates,
// and once more at 15:35 for the final banner + console log.
let _eodLoggedDate = '';
function _persistEod(dayStr, isFinal) {
  try {
    const _path = require('path');
    const _fs2  = require('fs');
    const s = _eodSummary();
    _fs2.writeFileSync(_path.resolve(`./data/eod-${dayStr}.json`), JSON.stringify(s, null, 2));
    if (isFinal) {
      const banner = [
        '',
        '═══════════════════════════════════════════════════════════════',
        `  END-OF-DAY  ${dayStr}  IST`,
        `  Total P&L:        ₹${s.totalPnl.toLocaleString('en-IN')}`,
        `  Overall win rate: ${s.overallWinRate ?? '—'}%`,
        `  ────────────────────────────────────────────────────────────`,
        `  NIFTY   ${s.nifty.tradesToday}× trades   W:${s.nifty.wins} L:${s.nifty.losses}   ₹${s.nifty.pnl.toLocaleString('en-IN')}  (best ₹${s.nifty.bestTrade}, worst ₹${s.nifty.worstTrade})`,
        `  SENSEX  ${s.sensex.tradesToday}× trades   W:${s.sensex.wins} L:${s.sensex.losses}   ₹${s.sensex.pnl.toLocaleString('en-IN')}  (best ₹${s.sensex.bestTrade}, worst ₹${s.sensex.worstTrade})`,
        '═══════════════════════════════════════════════════════════════',
        ''
      ].join('\n');
      console.log(banner);
    }
  } catch (e) { console.warn('[eod] persist failed:', e.message); }
}

setInterval(() => {
  try {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    const hh = ist.getUTCHours();
    const mm = ist.getUTCMinutes();
    const dayStr = ist.toISOString().slice(0, 10);
    const totalMin = hh * 60 + mm;
    const marketOpen  = 9 * 60 + 15;   // 9:15
    const marketClose = 15 * 60 + 35;  // 15:35

    // Live intraday write every 5 min during market hours
    if (totalMin >= marketOpen && totalMin <= marketClose && mm % 5 === 0) {
      const isFinal = hh === 15 && mm === 35;
      if (isFinal && _eodLoggedDate === dayStr) return; // already done final
      if (isFinal) _eodLoggedDate = dayStr;
      _persistEod(dayStr, isFinal);
    } else if (totalMin >= marketOpen && totalMin <= marketClose) {
      // Safety-net: also snapshot EVERY minute during market hours (not just on the
      // 5-min mark). Windows kills the process without delivering SIGTERM to Node,
      // so the graceful-shutdown flush can't be relied on there — this caps data
      // loss at ~1 minute even on an abrupt kill. Also flush market state.
      _persistEod(dayStr, false);
      _writeMarketState();
    }
  } catch (e) { _noteCatch('eod-tick', e); /* never crash */ }
}, 60 * 1000);

// ==================== EMA STACK (9/15/21/50/200) ====================
// Pulls today's 1-min candles, computes 5 EMAs, returns values + tactical
// badge (STRONG_UP / STRONG_DOWN / PULLBACK / TREND_CHANGE / STOP_HIT).
// Cached 30s per inst — EMAs don't move fast enough to need finer.
const _emaCache = { NIFTY: null, SENSEX: null };
const _emaCacheAt = { NIFTY: 0, SENSEX: 0 };
const _emaClosesCache = { NIFTY: null, SENSEX: null };   // close series for RSI on cache hits
const EMA_TTL_MS = 30 * 1000;

function _ema(values, period) {
  if (!values.length) return null;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return ema;
}

// Local 14-period RSI from a close series (matches multiconfirm.js's formula).
function _rsi14(series, period = 14) {
  if (!series || series.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = series.length - period; i < series.length; i++) {
    const d = series[i] - series[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  if (loss === 0) return 100;
  const rs = (gain / period) / (loss / period);
  return 100 - 100 / (1 + rs);
}

// Augment an ema-stack `data` object with an advisory AI mean-reversion call.
// Support = ORB/day low, Resistance = ORB/day high. Off unless CLAUDE_AI_ENABLED.
async function _augmentMeanReversionAI(inst, data, closes) {
  try {
    // Support = nearest floor (ORB low → day low), Resistance = nearest ceiling.
    const support    = inst === 'NIFTY' ? (niftyOrbLow  || niftyDayLow  || null)
                                        : (orbLow        || dayLow        || null);
    const resistance = inst === 'NIFTY' ? (niftyOrbHigh || niftyDayHigh || null)
                                        : (orbHigh       || dayHigh       || null);
    const series = closes ? closes.map(Number).filter(n => n > 0) : null;
    const rsiVal = series ? _rsi14(series) : null;
    // Extra indicators from the same close series (reuse multiconfirm helpers).
    const bb    = series ? multiconfirm.bollinger(series, 20, 2) : null;
    const stoch = series ? multiconfirm.stochastic(series, 14, 3) : null;
    const mac   = series ? multiconfirm.macd(series, 12, 26, 9) : null;
    // Set indicators + levels FIRST, so they appear even if the AI call errors.
    data.rsi = rsiVal != null ? +rsiVal.toFixed(1) : null;
    data.support = support || null;
    data.resistance = resistance || null;
    data.bollinger = bb;
    data.stochastic = stoch ? stoch.k : null;
    data.macdHist = mac ? mac.hist : null;
    // Garbage-in guard: skip the AI when the live feed is down.
    if (_dataHealth.status === 'DOWN') { data.ai = null; data.aiSkipped = 'data source DOWN — AI gated'; return data; }
    data.ai = await claudeMeanReversion({
      symbol: inst,
      currentPrice: data.price,
      rsiValue: rsiVal != null ? +rsiVal.toFixed(1) : 'N/A',
      supportLevel: support || 'N/A',
      resistanceLevel: resistance || 'N/A',
      ema50: data.ema50 ?? 'N/A',
      bbUpper: bb?.upper, bbLower: bb?.lower, bbPctB: bb?.pctB,
      stochK: stoch?.k, macdHist: mac?.hist
    });
    // Log the advisory so its real hit-rate can be measured over time.
    if (data.ai && data.ai.action && data.ai.action !== 'HOLD' && data.price > 0) {
      const dir = data.ai.action === 'BUY_LOW' ? 1 : data.ai.action === 'SELL_HIGH' ? -1 : 0;
      aiLogger.logSignal({ type: 'meanrev', inst, spot: data.price, dir,
        target: data.ai.targetPrice, stop: data.ai.stopLoss, conf: data.ai.confidenceScore,
        valid: data.ai.valid, payload: { action: data.ai.action } });
    }
  } catch (_) { data.ai = null; }
  return data;
}

app.get('/api/ema-stack', async (req, res) => {
  const inst = String(req.query.inst || 'NIFTY').toUpperCase();
  const wantAI = req.query.ai === '1';
  if (_emaCache[inst] && Date.now() - _emaCacheAt[inst] < EMA_TTL_MS) {
    if (!wantAI) return res.json(_emaCache[inst]);
    // Serve cached EMA values but run a fresh advisory AI pass on top. Reuse the
    // cached close series so RSI is still computed on the cache-hit path.
    return res.json(await _augmentMeanReversionAI(inst, { ..._emaCache[inst] }, _emaClosesCache[inst] || null));
  }
  const secId = inst === 'NIFTY'
    ? (INDEX_ID.NIFTY)
    : (INDEX_ID.SENSEX);
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const r = await live.client._post('/v2/charts/intraday', {
      securityId: String(secId), exchangeSegment: 'IDX_I',
      instrument: 'INDEX', interval: '1', fromDate: today, toDate: today
    });
    const closes = (r?.close || []).map(Number).filter(n => n > 0);
    if (closes.length < 9) {
      return res.json({ inst, ready: false, reason: 'need ≥ 9 candles', candles: closes.length });
    }
    const ema9   = _ema(closes, 9);
    const ema15  = _ema(closes, 15);
    const ema21  = _ema(closes, 21);
    const ema50  = closes.length >= 50  ? _ema(closes, 50)  : null;
    const ema200 = closes.length >= 200 ? _ema(closes, 200) : null;
    const price  = closes.at(-1);
    const prev   = closes.length >= 2 ? closes.at(-2) : price;

    // Tactical classification — short-circuit on the most actionable state
    let tactic = 'NEUTRAL';
    let tacticLabel = 'no clear signal';
    const ord = (a, b) => a != null && b != null && a > b;
    const stackUp   = ord(ema9, ema15) && ord(ema15, ema21) && (ema50 == null || ord(ema21, ema50)) && (ema200 == null || ord(ema50, ema200));
    const stackDown = ord(ema15, ema9) && ord(ema21, ema15) && (ema50 == null || ord(ema50, ema21)) && (ema200 == null || ord(ema200, ema50));
    if (price < ema21 && prev >= ema21)        { tactic = 'STOP_HIT';      tacticLabel = 'price crossed below 21 EMA — exit longs'; }
    else if (price > ema50 && prev <= ema50 && ema50 != null) { tactic = 'TREND_CHANGE_UP';   tacticLabel = 'reclaimed 50 EMA — bullish'; }
    else if (price < ema200 && prev >= ema200 && ema200 != null) { tactic = 'REGIME_CHANGE_DOWN'; tacticLabel = 'lost 200 EMA — bearish regime'; }
    else if (price < ema9 && price > ema15 && stackUp) { tactic = 'PULLBACK_UP'; tacticLabel = 'pullback to 15 EMA in uptrend — buy zone'; }
    else if (price > ema9 && price < ema15 && stackDown) { tactic = 'PULLBACK_DOWN'; tacticLabel = 'pullback to 15 EMA in downtrend — sell zone'; }
    else if (stackUp)    { tactic = 'STRONG_UP';   tacticLabel = 'all EMAs stacked up — favor CALL'; }
    else if (stackDown)  { tactic = 'STRONG_DOWN'; tacticLabel = 'all EMAs stacked down — favor PUT'; }

    const data = {
      inst, ready: true, candles: closes.length, price: +price.toFixed(2),
      ema9: ema9 != null ? +ema9.toFixed(2) : null,
      ema15: ema15 != null ? +ema15.toFixed(2) : null,
      ema21: ema21 != null ? +ema21.toFixed(2) : null,
      ema50: ema50 != null ? +ema50.toFixed(2) : null,
      ema200: ema200 != null ? +ema200.toFixed(2) : null,
      tactic, tacticLabel,
      ts: Date.now()
    };
    _emaCache[inst] = data;
    _emaCacheAt[inst] = Date.now();
    _emaClosesCache[inst] = closes;
    if (wantAI) return res.json(await _augmentMeanReversionAI(inst, { ...data }, closes));
    res.json(data);
  } catch (err) {
    res.status(500).json({ inst, ready: false, error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// PATTERN SIGNALS — Angel-One-style candlestick signals (candlestick-patterns.js)
// Detects classic candle patterns on real 15m/1hr bars, fuses with OI + momentum
// + trend into a BULLISH/BEARISH/NEUTRAL verdict, and names a BUY leg + SELL leg.
// ════════════════════════════════════════════════════════════════════════════
const PS_INSTS = {
  /* T76 (S2 T115): lot from the instrument registry (it honours the env override and
     returns null for an unknown contract) — no private 65/30/20 fallback here. */
  NIFTY:     { sid: INDEX_ID.NIFTY, step: 50,  lot: _psRegistryLot('NIFTY'), label: 'Nifty 50',   analytics: '/api/nifty/options/analytics' },
  BANKNIFTY: { sid: INDEX_ID.BANKNIFTY, step: 100, lot: _psRegistryLot('BANKNIFTY'), label: 'Nifty Bank',  analytics: '/api/banknifty/options/analytics' },
  /* T88 (docs/198 §62): SENSEX OI / PCR / max pain from the Dhan chain the bot holds (_psFetchAnalytics → sensex-dhan-chain,
     peekChain, never fetches); was '/api/options/analytics' (Sensibull, last close). Stale > 60 s → no OI input. */
  SENSEX:    { sid: INDEX_ID.SENSEX, step: 100, lot: _psRegistryLot('SENSEX'), label: 'BSE Sensex', analytics: null, dhanChainPeek: true },
};
function _psRegistryLot(inst) {
  try { const v = Number(require('./instrument-registry').lotSize(inst)); return Number.isFinite(v) && v > 0 ? v : null; }
  catch (e) { console.warn(`[pattern-signals] registry lot for ${inst} unavailable: ${e.message} — lot reported as null`); return null; }
}
/* T76: what is actually known about a pattern signal's edge. No candlestick-pattern backtest
   exists in this repository (docs/001-D R-10), so every signal is UNMEASURED with n = 0 — unless
   a stored measurement file exists (data/pattern-signals-evidence.json, keyed `INST|TF|PATTERN`
   or `ALL|TF|PATTERN`, each { n, pf, doc }). A stored row with n < 30 is reported as
   INSUFFICIENT, never as MEASURED. */
function _psEvidence(inst, tf, patternName) {
  let book = null;
  try {
    const f = process.env.PATTERN_SIGNALS_EVIDENCE_FILE || require('path').join(__dirname, 'data', 'pattern-signals-evidence.json');
    if (require('fs').existsSync(f)) book = require('./safe-write').readJsonSync(f, null);
  } catch (e) { console.warn(`[pattern-signals] evidence file unreadable: ${e.message} — signals stay UNMEASURED`); book = null; }
  const rows = book && typeof book === 'object' ? (book.rows || book) : null;
  const key = (i) => `${i}|${tf}|${String(patternName || '').toUpperCase()}`;
  const hit = rows ? (rows[key(inst)] || rows[key('ALL')] || null) : null;
  if (hit && Number.isFinite(Number(hit.n)) && Number(hit.n) > 0) {
    const n = Number(hit.n), pf = Number.isFinite(Number(hit.pf)) ? Number(hit.pf) : null;
    return { verdict: n >= 30 ? 'MEASURED' : 'INSUFFICIENT', n, pf, doc: hit.doc || null };
  }
  return { verdict: 'UNMEASURED', n: 0, pf: null, doc: 'docs/001-D-RESEARCH-INTEGRITY-AUDIT.md (R-10)',
    why: 'no candlestick-pattern backtest exists in this repository — the confidence is a rule score, not a measured hit rate' };
}
const PS_TFS = [{ m: 5, label: '5m' }, { m: 15, label: '15m' }, { m: 60, label: '1hr' }];
const PS_CACHE_MS = Number(process.env.PATTERN_SIGNALS_CACHE_MS) || 30000;

const _psCandleCache = {}, _psCandleAt = {};
async function _psFetchCandles(inst) {
  const now = Date.now();
  if (_psCandleCache[inst] && now - (_psCandleAt[inst] || 0) < PS_CACHE_MS) return _psCandleCache[inst];
  const cfg = PS_INSTS[inst];
  const today = new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const r = await live.client._post('/v2/charts/intraday', {
    securityId: String(cfg.sid), exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: today, toDate: today
  });
  _psCandleCache[inst] = r; _psCandleAt[inst] = now;
  return r;
}

// Multi-day 1-min candles for the TradingView-style chart — more bars = thin,
// scrollable candles (separate 30s cache; does NOT touch the pattern-signal feed).
// INDEX intraday serves ONE day per call, so fetch the last N trading
// days separately and merge — gives the chart many thin, scrollable candles.
const _chartCandleCache = {}, _chartCandleAt = {};
/* T159 L3 (owner data budget 2026-10-13, docs/251): a CLOSED session's 1-min bars never change, but every read more than
   30 s after the last one fetched all N days again (the regime's 15-day realized vol: 496 calls by 12:09 on 10-13, and it
   kept polling after the close). A past day's answer (and today's once the session is over, from 15:35) is kept per
   inst+date; only today's live day is re-read. NSE holidays are skipped (market-calendar), like weekends. */
const _chartDayCache = new Map();                          // `${inst}|${yyyy-mm-dd}` → Dhan answer of a closed session
async function _chartFetchCandles(inst, days = 5) {
  const key = inst + ':' + days, now = Date.now();
  if (_chartCandleCache[key] && now - (_chartCandleAt[key] || 0) < 30000) return _chartCandleCache[key];
  const cfg = PS_INSTS[inst];
  let cal = null; try { cal = require('./market-calendar'); } catch (e) { _noteCatch('chart-candles market-calendar (holidays not skipped)', e); }
  const dates = [];
  for (let back = 0; dates.length < days && back < days * 2 + 12; back++) {
    const d = new Date(now + 5.5 * 3600 * 1000 - back * 86400000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;                 // skip weekends
    const iso = d.toISOString().slice(0, 10);
    if (cal && cal.holidayName && cal.holidayName(iso)) continue;   // and NSE holidays
    dates.push(iso);
  }
  dates.reverse();                                        // oldest → newest
  const istNow = new Date(now + 5.5 * 3600 * 1000);
  const today = istNow.toISOString().slice(0, 10);
  const todayClosed = istNow.getUTCHours() * 60 + istNow.getUTCMinutes() >= 15 * 60 + 35;
  const closedDay = (dt) => dt < today || (dt === today && todayClosed);
  const merged = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
  const parts = await Promise.all(dates.map(dt => {
    const dk = inst + '|' + dt;
    if (closedDay(dt) && _chartDayCache.has(dk)) return _chartDayCache.get(dk);
    return live.client._post('/v2/charts/intraday', {
      securityId: String(cfg.sid), exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: dt, toDate: dt
    }).then((r) => {
      if (closedDay(dt) && r && r.timestamp && r.timestamp.length) {
        _chartDayCache.set(dk, r);
        if (_chartDayCache.size > 400) _chartDayCache.delete(_chartDayCache.keys().next().value);   // oldest first
      }
      return r;
    }).catch(() => null);
  }));
  for (const r of parts) {
    if (!r || !r.timestamp || !r.timestamp.length) continue;
    for (const f of ['timestamp', 'open', 'high', 'low', 'close', 'volume'])
      if (Array.isArray(r[f])) merged[f].push(...r[f]);
  }
  _chartCandleCache[key] = merged; _chartCandleAt[key] = now;
  return merged;
}

const _psAnalyticsCache = {}, _psAnalyticsAt = {}, _psAnalyticsWhy = {};
async function _psFetchAnalytics(inst) {
  const now = Date.now();
  const cfg = PS_INSTS[inst];
  /* T88: SENSEX = the Dhan chain the bot holds, read fresh every call (a memory read; no 30 s cache, so a cached
     answer can never outlive the 60 s rule). Unavailable / stale → THROW: every caller already maps a throw to
     "no analytics" (oiAvailable:false) — fail closed, never Sensibull. The reason is kept for the response. */
  if (cfg && cfg.dhanChainPeek) {
    const r = _sx.readSensexChain(live, { now });
    if (!r.ok) { _psAnalyticsWhy[inst] = _sx.unavailable(r); const e = new Error(_psAnalyticsWhy[inst]); e.code = 'SENSEX_INPUT_UNAVAILABLE'; throw e; }
    _psAnalyticsWhy[inst] = null;
    return _sx.patternAnalytics(r, cfg.step);
  }
  const cachedAt = _psAnalyticsAt[inst];
  if (_psAnalyticsCache[inst] && cachedAt && now - cachedAt < PS_CACHE_MS) return _psAnalyticsCache[inst];
  // Reuse the existing analytics routes in-process (keeps PCR/max-pain logic single-sourced).
  const resp = await fetch(`http://127.0.0.1:${PORT}${cfg.analytics}`, { headers: { 'cache-control': 'no-store' } });
  const a = await resp.json();
  /* null, not 0, when no spot came back — a spot of zero is a false price. */
  const spot = _numOrNull(a.spotPrice, a.livePrice);
  const rows = (a.optionChain || []).map(r => ({
    strike: Number(r.strike),
    /* null stays null — an OI the vendor did not send is not "zero open interest". */
    ce: { ltp: _numOrNull(r.ce?.ltp), oi: _numOrNull(r.ce?.oi), changeOI: _numOrNull(r.ce?.changeOI) },
    pe: { ltp: _numOrNull(r.pe?.ltp), oi: _numOrNull(r.pe?.oi), changeOI: _numOrNull(r.pe?.changeOI) },
  }));
  const norm = {
    spot,
    /* 0 is kept for atm on purpose: both readers (server.js _psFetchAnalytics callers)
       already start from `let atm = 0` as their own "unknown", and a null would turn
       their strike arithmetic into NaN. */
    atm: _numOrNull(a.atmStrike) ?? (spot !== null && cfg.step ? Math.round(spot / cfg.step) * cfg.step : 0),
    step: cfg.step, rows,
    expiry: typeof a.expiry === 'string' ? a.expiry : null,   // T177: the chain's expiry → names the reco legs
    pcr: _numOrNull(a.pcr?.pcr, a.pcr),
    pcrBias: a.pcr?.interpretation?.bias || 'SIDEWAYS',
    maxPain: _numOrNull(a.maxPain?.maxPain, a.maxPain),
    iv: _numOrNull(a.ivSummary?.overallIV),
    ivPctile: _numOrNull(a.ivSummary?.ivPercentile),
  };
  _psAnalyticsCache[inst] = norm; _psAnalyticsAt[inst] = now;
  return norm;
}

// Strike premium chart — intraday OHLC candles of ONE option strike's premium
// (CE or PE) via OPTIDX intraday, aggregated to the requested timeframe,
// with EMA9/EMA21 overlays. Powers the Highcharts panel on strike-history.html
// so selecting a strike in the bot opens its live premium candle chart.
//   GET /api/strike-chart?inst=NIFTY&strike=24250&type=CE&tf=5
/* ONE EMA DEFINITION (docs/199 E2, fix round 1, 2026-10-09): seeded with the SMA of the first
   `period` closes, then k = 2/(period+1) — TradingView ta.ema, and exactly the scanner's
   indicators.ema(seed 'sma'). Values are NOT rounded: rounding to 2 dp moved near-tie crosses
   to another candle (39 on one session day). Display rounding belongs to the page. */
function _emaSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (closes.length < period) return out;
  const k = 2 / (period + 1);
  let e = 0;
  for (let i = 0; i < period; i++) e += closes[i];
  e /= period;
  out[period - 1] = e;
  for (let i = period; i < closes.length; i++) { e = closes[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
// EMA200 split into rising(green)/falling(red) segments for a trend-finder line.
// tsMs[i] = bar timestamp in ms. Returns { ema200up, ema200dn, trend200 }.
function _ema200Trend(closes, tsMs) {
  const e200 = _emaSeries(closes, 200);
  const up = [], dn = [];
  for (let i = 0; i < closes.length; i++) {
    const t = tsMs[i], v = e200[i];
    if (v == null) { up.push([t, null]); dn.push([t, null]); continue; }
    const rising = i > 0 && e200[i - 1] != null ? v >= e200[i - 1] : true;
    up.push([t, rising ? v : null]);
    dn.push([t, rising ? null : v]);
  }
  for (let i = 1; i < closes.length; i++) {
    if (e200[i] != null && e200[i - 1] != null && (up[i][1] != null) !== (up[i - 1][1] != null)) {
      up[i - 1][1] = e200[i - 1]; dn[i - 1][1] = e200[i - 1];
    }
  }
  const last = e200[e200.length - 1], prev = e200[Math.max(0, e200.length - 6)];
  return { ema200up: up, ema200dn: dn, trend200: last == null ? 'n/a' : (last >= (prev ?? last) ? 'UP' : 'DOWN') };
}
// Aggregate a live tick series into fixed-interval OHLC bars (tfMin).
// Timestamps may arrive in seconds or ms (Redis-restored vs live); normalise to
// ms, then return bar.t in SECONDS to match candlestick-patterns.aggregate() so
// the shared `b.t*1000` in the endpoint is correct for both sources.
function _ticksToBars(ticks, tfMin) {
  const ms = tfMin * 60000;
  const byBucket = new Map(); const order = [];
  for (const tk of ticks || []) {
    let t = Number(tk.t || tk.at); const p = Number(tk.p);
    if (!(t > 0) || !(p > 0)) continue;
    if (t < 1e12) t *= 1000;                       // seconds → ms
    const b = Math.floor(t / ms) * ms;
    let bar = byBucket.get(b);
    if (!bar) { bar = { t: Math.floor(b / 1000), o: p, h: p, l: p, c: p }; byBucket.set(b, bar); order.push(b); }
    else { bar.h = Math.max(bar.h, p); bar.l = Math.min(bar.l, p); bar.c = p; }
  }
  return order.sort((a, b) => a - b).map(b => byBucket.get(b));
}
/* OPTION HISTORY COMES FROM UPSTOX NOW. (2026-09-18)
 *
 * There used to be a second, Dhan-only client here whose whole job was option
 * intraday history, on the belief that "Dhan serves it, Upstox does not". That
 * stopped being true on 2026-09-14, when upstox-connector's candle shim learned
 * that an option leg's securityId under this connector already IS an Upstox
 * instrument key — /historical-candle/NSE_FO|47215/1minute/<date> returned 385
 * one-minute candles, BSE_FO|888809 returned 177. The Dhan client survived the
 * fix by three days and the note telling the operator to "refresh the Dhan
 * token" survived it until the account was closed.
 *
 * So there is one path: `live.client._post('/v2/charts/intraday', …)`, which the
 * active connector answers. Nothing here is broker-specific any more. */

app.get('/api/strike-chart', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const strike = parseInt(req.query.strike, 10);
    const type = String(req.query.type || 'CE').toUpperCase();
    const tf = Math.max(1, Math.min(60, parseInt(req.query.tf) || 5));
    if (!Number.isFinite(strike)) return res.status(400).json({ ok: false, error: 'strike required' });
    if (type !== 'CE' && type !== 'PE') return res.status(400).json({ ok: false, error: 'type must be CE or PE' });
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const atm = Math.round(spot / meta.step) * meta.step;
    const row = (chain.strikes || []).find(r => Number(r.strike) === strike);
    const leg = row && (type === 'CE' ? row.ce : row.pe);
    const securityId = leg && leg.securityId;
    if (!securityId) return res.json({ ok: true, inst, strike, type, atm, candles: [], ema9: [], ema21: [], note: 'no securityId for this leg' });

    const today = _istDateStr();
    const session = getMarketSession();
    const istNow = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000);
    const endTime = session.afterClose ? '15:30:00' : istNow.toISOString().slice(11, 19);

    // Source 1 — OPTIDX intraday candles over the last few TRADING days (the feed
    // serves one day per call), merged — so the strike premium chart has history even
    // on a weekend/holiday (not just today). The option's securityId is valid for the
    // days the contract existed; older days simply return empty and are skipped.
    let bars = [], source = 'intraday';
    try {
      const dates = [];
      for (let back = 0; dates.length < 6 && back < 14; back++) {
        const d = new Date(Date.now() + IST_OFFSET_MIN * 60000 - back * 86400000);
        const dow = d.getUTCDay(); if (dow === 0 || dow === 6) continue;   // skip weekends
        dates.push(d.toISOString().slice(0, 10));
      }
      dates.reverse();
      const fetchDay = (dt, end) => live.client._post('/v2/charts/intraday', {
        securityId: String(securityId), exchangeSegment: meta.segment, instrument: 'OPTIDX',
        interval: '1', oi: false, fromDate: `${dt} 09:14:00`, toDate: `${dt} ${end}`,
      }).catch(() => null);
      const parts = await Promise.all(dates.map((dt, i) => fetchDay(dt, (i === dates.length - 1 && !session.afterClose && dt === today) ? endTime : '15:30:00')));
      const oneMin = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
      for (const r of parts) { if (!r || !r.timestamp || !r.timestamp.length) continue; for (const f of ['timestamp', 'open', 'high', 'low', 'close', 'volume']) if (Array.isArray(r[f])) oneMin[f].push(...r[f]); }
      bars = candlestickPatterns.aggregate(oneMin, tf);
      if (bars.length) source = 'broker-history';
    } catch (e) { _noteCatch('pattern-signals-broker-history', e); }
    // Source 1b — our own SAVED premium candles (recorded live + persisted). Still
    // the fallback when the feed returns nothing for a day, and the only source for
    // a contract that has already expired.
    if (!bars.length) {
      const saved = _loadOptCandles(inst, strike, type, 7);
      if (saved.timestamp.length) { bars = candlestickPatterns.aggregate(saved, tf); source = 'saved'; }
    }
    // Source 2 — live tick tracker. Every LTP move is recorded in _optHL.tickPath and
    // persisted to Redis, so the chart still moves in a session where the candle feed
    // has nothing yet. Aggregate those ticks into candles.
    if (!bars.length) {
      const hl = _getOptHL(inst, strike, type);
      // merge tickPath (live LTP moves) + high/low extremes (restored from Redis
      // across restarts) into one time-sorted price series → candles from whatever
      // this feed has recorded today.
      const merged = [...(hl?.tickPath || []), ...(hl?.highPath || []), ...(hl?.lowPath || [])]
        .filter(x => x && Number(x.p) > 0)
        .sort((a, b) => Number(a.t || a.at) - Number(b.t || b.at));
      bars = _ticksToBars(merged, tf);
      source = 'live-ticks';
    }

    const candles = bars.map(b => [b.t * 1000, +b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2)]);
    const closes = bars.map(b => +b.c.toFixed(2));
    const tsMs = bars.map(b => b.t * 1000);
    const e9 = _emaSeries(closes, 9), e21 = _emaSeries(closes, 21);
    const ema9 = bars.map((b, i) => [b.t * 1000, e9[i]]);
    const ema21 = bars.map((b, i) => [b.t * 1000, e21[i]]);
    const { ema200up, ema200dn, trend200 } = _ema200Trend(closes, tsMs);
    const last = bars.length ? bars[bars.length - 1] : null;
    res.json({ ok: true, inst, strike, type, atm, isATM: strike === atm, tf, source, bars: source === 'broker-history' ? 'official' : 'sampled',   // T78
      /* `Number(leg.oi || 0)` here published an absent OI as 0 on the per-strike
         candle panel — the same value, the same lie, a different route. `fx` keeps
         a real number formatted and an absent one absent. */
      ltp: _fx(_numOrNull(leg.ltp, last ? last.c : null), 2),
      oi: _numOrNull(leg.oi),
      iv: _fx(_numOrNull(leg.iv), 2),
      candles, ema9, ema21, ema200up, ema200dn, trend200, marketStatus: session.status, generatedAt: new Date().toISOString(),
      note: !candles.length
        ? (session.inMarketHours
            ? 'recording premium candles now — appears within a minute'
            : 'no candles for this strike yet. The feed serves history only while the contract is live; once it expires, only the premium candles recorded here remain.')
        : source === 'broker-history' ? `historical option candles (${DATA_SOURCE})`
        : source === 'saved' ? 'saved premium candles (recorded live, persisted across days)'
        : source === 'live-ticks' ? 'live tick candles — building this session' : undefined });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ============================ ONE CHART, FOUR KINDS ============================
 *
 * Until 2026-09-25 this bot could chart an INDEX and an INDEX OPTION and nothing else:
 * /api/chart-patterns refused anything outside NIFTY/BANKNIFTY/SENSEX by name, and
 * /api/strike-chart resolved its leg out of an index chain. A stock, and a stock's
 * call or put, had no chart at all.
 *
 * This route serves all four from one place, through dhan-history.js, which already
 * knows the three things about Dhan's chart endpoints that are easy to get wrong:
 * the daily toDate is exclusive, an intraday range wider than about five days comes
 * back as a FAKE rate error, and an equity's intraday series stops at 15:15.
 *
 * Option contracts are resolved from the broker's own contract master, so any listed
 * expiry works, index (OPTIDX, and BSE_FNO for SENSEX/BANKEX) and stock (OPTSTK) alike.
 * A strike that is not listed is refused; the nearest listed strike is NOT substituted,
 * because a chart labelled 23200 PE that is really 23250 PE is worse than no chart.
 */
const _chartHistory = (() => { let h = null; return () => (h || (h = new (require('./dhan-history'))({}))); })();
const _chartAnyCache = new Map();          // key -> { at, payload }

app.get('/api/chart/candles', async (req, res) => {
  try {
    const symbol = String(req.query.symbol || req.query.inst || '').trim().toUpperCase();
    if (!symbol) return res.status(400).json({ ok: false, error: 'symbol required' });
    const tfAllowed = [1, 3, 5, 15, 30, 60, 120];
    let tf = parseInt(req.query.tf, 10) || 5;
    if (!tfAllowed.includes(tf)) tf = 5;
    const hist = _chartHistory();

    const strike = req.query.strike === undefined ? null : Number(req.query.strike);
    const type = req.query.type ? String(req.query.type).toUpperCase() : null;
    const wantsOption = strike !== null && (type === 'CE' || type === 'PE');

    let target = null, kind = null;
    if (wantsOption) {
      target = hist.resolveOption(symbol, { expiry: req.query.expiry || null, strike, type });
      kind = 'option';
      if (!target) {
        const exps = hist.expiries(symbol);
        return res.json({ ok: false, error: 'contract not listed', symbol, strike, type,
          expiry: req.query.expiry || exps[0] || null, expiries: exps.slice(0, 6),
          strikes: hist.strikes(symbol, req.query.expiry || null).slice(0, 400),
          note: 'that strike is not in the broker contract master for this expiry. The nearest listed strike is deliberately NOT substituted.' });
      }
    } else {
      target = hist.resolve(symbol);
      kind = target ? target.kind : null;
      if (!target) return res.status(404).json({ ok: false, error: 'unknown symbol', symbol,
        note: 'no Dhan security id for this name, in the index table or the F&O equity map. Refusing rather than charting a different instrument under the name you asked for.' });
    }

    /* Calendar days to ask for. An EMA200 on a 5-minute chart needs 200 bars, which is
       more than two sessions, so the ask is scaled to the timeframe.
       The CAP IS A REQUEST BUDGET, not a preference: Dhan serves at most about five
       days per intraday call, so 20 days is four calls on one shared per-account lane
       that the 210-stock sweep is also using. 1m/3m/5m come back in a single call.
       A consequence, stated rather than hidden: on a 1-hour chart 20 days is roughly
       130 bars, so EMA200 does not appear there — the same limit /chart.html already
       carries. A shorter line drawn as if it were EMA200 would be worse. */
    /* 2026-10-09 (docs/199 E2): for 3/5/15-minute charts the default window is the EMA scanner's
       own warm-up window (15 calendar days), so an EMA 9/21 cross lands on the same candle as the
       scanner's stored event — a short window seeded on a different bar moved near-ties. */
    const days = Math.max(2, Math.min(20, parseInt(req.query.days, 10) || Math.max(Math.ceil(250 * tf / 375) + 1, tf >= 3 && tf <= 15 ? 15 : 0)));
    const today = _istDateStr();
    const from = new Date(Date.parse(today) - days * 86400e3).toISOString().slice(0, 10);

    const ck = [target.securityId, target.segment, tf, days].join('|');
    const hit = _chartAnyCache.get(ck);
    if (hit && Date.now() - hit.at < 30000) return res.json({ ...hit.payload, cached: true });

    const rows = await hist.intraday(target, { interval: '1', from, to: today });
    /* aggregate() reads six parallel arrays with timestamps in SECONDS — the same shape
       the broker sends and the same one the index chart has always used. */
    const oneMin = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
    for (const r of rows) {
      oneMin.timestamp.push(Math.round(r.ts / 1000));
      oneMin.open.push(r.open); oneMin.high.push(r.high); oneMin.low.push(r.low);
      oneMin.close.push(r.close); oneMin.volume.push(r.volume === null ? 0 : r.volume);
    }
    const bars = candlestickPatterns.aggregate(oneMin, tf);

    const closes = bars.map((b) => +b.c.toFixed(2));
    const tsMs = bars.map((b) => b.t * 1000);
    const e9 = _emaSeries(closes, 9), e21 = _emaSeries(closes, 21), e50 = _emaSeries(closes, 50);
    const { ema200up, ema200dn, trend200 } = _ema200Trend(closes, tsMs);
    const session = getMarketSession();
    const coverage = hist.intradayCoverage(kind === 'equity' ? 'equity' : 'index');

    const payload = {
      ok: true, symbol, kind, tf, days,
      resolved: { securityId: target.securityId, segment: target.segment, instrument: target.instrument,
                  expiry: target.expiry || null, strike: target.strike ?? null, type: target.type || null, lot: target.lot ?? null },
      candles: bars.map((b) => [b.t * 1000, +b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2)]),
      volume: bars.map((b) => ({ x: b.t * 1000, y: Math.round(Number(b.v) || 0), color: b.c >= b.o ? 'rgba(38,166,154,.5)' : 'rgba(239,83,80,.5)' })),
      ema9: bars.map((b, i) => [b.t * 1000, e9[i]]),
      ema21: bars.map((b, i) => [b.t * 1000, e21[i]]),
      ema50: bars.map((b, i) => [b.t * 1000, e50[i]]),
      ema200up, ema200dn, trend200,
      bars: bars.length, minutes: rows.length,
      last: bars.length ? +bars[bars.length - 1].c.toFixed(2) : null,
      source: 'dhan-history /v2/charts/intraday',
      marketStatus: session.status,
      /* Said on the answer, not buried in a module: an equity day here is short of its
         last fifteen minutes, and a statistic about a whole day must not be read off it. */
      coverage: kind === 'equity' ? coverage : { lastBar: '15:29', coversTo: '15:30', complete: true },
      generatedAt: new Date().toISOString(),
      note: bars.length ? undefined : 'no candles in this window (holiday, or the contract had not started trading)',
    };
    _chartAnyCache.set(ck, { at: Date.now(), payload });
    res.json(payload);
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) });
  }
});

/* What CAN be charted: the index list, every F&O stock, and the listed contracts for one
   of them. The page asks this instead of carrying a symbol list that goes stale. */
app.get('/api/chart/universe', (req, res) => {
  try {
    const hist = _chartHistory();
    const symbol = String(req.query.symbol || '').trim().toUpperCase();
    if (symbol) {
      const expiry = req.query.expiry ? String(req.query.expiry) : null;
      const target = hist.resolve(symbol);
      return res.json({ ok: true, symbol, resolved: target,
        expiries: hist.expiries(symbol), strikes: hist.strikes(symbol, expiry) });
    }
    const stocks = hist.symbols();
    res.json({ ok: true,
      indices: Object.keys(require('./dhan-history').INDEX),
      stocks,
      /* An empty stock list is a real state, not an error: the instrument map is built by
         tools/dhan-map-instruments.js and a fresh clone has not run it yet. Say which,
         rather than letting the page show six instruments and look complete. */
      note: stocks.length ? undefined : 'no stock instrument map on disk — run `node tools/dhan-map-instruments.js --write`. Indices still chart.' });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});

// Chart feed — candles + per-bar pattern marks + confirmed trade signals, for
// the Highcharts live chart page (/chart.html). Sliding detectPattern over the
// aggregated bars marks every closed bar where a real pattern fired (≥55
// strength, non-neutral); confirmed-signals entries become BUY/SELL flags.
app.get('/api/chart-patterns', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const tfAllowed = [3, 5, 15, 60, 120];
    let tf = parseInt(req.query.tf) || 15;
    if (!tfAllowed.includes(tf)) tf = 15;
    // scale history to the timeframe so EMA200 has ~250 bars where feasible (cap 15 days).
    // 3m/5m/15m get a full EMA200; 1h/2h intraday can't (the feed serves limited days) → EMA200 shows once ≥200 bars exist.
    const days = Math.max(5, Math.min(15, Math.ceil(250 * tf / 375)));
    if (!PS_INSTS[inst]) return res.status(400).json({ ok: false, error: 'inst must be ' + Object.keys(PS_INSTS).join('|') });
    const oneMin = await _chartFetchCandles(inst, days);
    const bars = candlestickPatterns.aggregate(oneMin, tf);
    if (!bars.length) return res.json({ ok: true, inst, tf, candles: [], patterns: [], signals: [], note: 'no candles (market closed/holiday)' });

    const candles = bars.map(b => [b.t * 1000, +b.o.toFixed(2), +b.h.toFixed(2), +b.l.toFixed(2), +b.c.toFixed(2)]);
    const volume = bars.map(b => ({ x: b.t * 1000, y: Math.round(Number(b.v) || 0), color: b.c >= b.o ? 'rgba(38,166,154,.5)' : 'rgba(239,83,80,.5)' }));
    const closesArr = bars.map(b => +b.c.toFixed(2));
    const e9 = _emaSeries(closesArr, 9), e21 = _emaSeries(closesArr, 21);
    const ema9 = bars.map((b, i) => [b.t * 1000, e9[i]]);
    const ema21 = bars.map((b, i) => [b.t * 1000, e21[i]]);
    const { ema200up, ema200dn, trend200 } = _ema200Trend(closesArr, bars.map(b => b.t * 1000));

    // sliding pattern detection: ask "what fired at bar i" for each closed bar
    const patterns = [];
    for (let i = 3; i < bars.length; i++) {
      const p = candlestickPatterns.detectPattern(bars.slice(0, i + 1), tf);
      if (!p || p.idx !== i || p.forming) continue;
      if (p.sentiment === 'Neutral' || p.strength < 55) continue;      // skip weak/no-pattern reads
      patterns.push({ t: bars[i].t * 1000, name: p.name, sentiment: p.sentiment, strength: p.strength, reliability: p.reliability });
    }

    // confirmed trade signals (≥3-of-4 engines) for this instrument → chart flags
    const trk = confirmedTracker;
    const sigOut = [];
    const today0 = (() => { const d = new Date(Date.now() + 330 * 60000); d.setUTCHours(0, 0, 0, 0); return d.getTime() - 330 * 60000; })();
    for (const p of trk.pending || []) if (p.inst === inst && p.at >= today0)
      sigOut.push({ t: p.at, direction: p.direction, trade: `BUY ${p.strike} ${p.optType}`, status: 'OPEN', agreeN: p.agreeN });
    for (const r of (trk.resolved || []).slice(-200)) if (r.inst === inst && r.at >= today0)
      sigOut.push({ t: r.at, direction: r.direction, trade: `BUY ${r.strike} ${r.optType}`, status: r.flat ? 'FLAT' : r.correct ? 'HIT' : 'MISS', movePct: r.movePct });
    sigOut.sort((a, b) => a.t - b.t);

    const last = bars[bars.length - 1];
    res.json({ ok: true, inst, tf, spot: +last.c.toFixed(2), candles, volume, ema9, ema21, ema200up, ema200dn, trend200, patterns, signals: sigOut,
      session: { openMin: candlestickPatterns.SESSION_OPEN_MIN, closeMin: candlestickPatterns.SESSION_CLOSE_MIN },
      generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/pattern-signals', async (req, res) => {
  try {
    const instReq = String(req.query.inst || 'ALL').toUpperCase();
    const insts = instReq === 'ALL'
      ? Object.keys(PS_INSTS)
      : instReq.split(',').map(s => s.trim()).filter(i => PS_INSTS[i]);
    const tfReq = String(req.query.tf || '15,60').toUpperCase();
    const tfs = PS_TFS.filter(t => tfReq === 'ALL' || tfReq.split(',').map(s => s.trim()).includes(String(t.m)));

    const out = [];
    await Promise.all(insts.map(async inst => {
      const cfg = PS_INSTS[inst];
      const [oneMin, analytics] = await Promise.all([
        _psFetchCandles(inst).catch(() => null),
        _psFetchAnalytics(inst).catch(() => null),
      ]);
      if (!oneMin || !(oneMin.close || []).length) return;
      for (const tf of tfs) {
        const sig = candlestickPatterns.analyzeTimeframe({ oneMin, minutesPerBar: tf.m, analytics, lot: cfg.lot });
        if (sig) out.push({ inst, instLabel: cfg.label, tf: tf.m, tfLabel: tf.label, iv: analytics?.iv ?? null, oiAvailable: !!analytics,
          /* T88: where the OI inputs came from, and why they are absent (SENSEX: "SENSEX input unavailable — …") */
          oiSource: analytics ? (analytics.source || null) : null, oiChainAgeSec: analytics ? (analytics.ageSec ?? null) : null,
          /* T177: the expiry of the chain the reco strikes came from (null = not known → the name shows "—") */
          expiry: analytics ? (analytics.expiry || null) : null,
          oiUnavailable: analytics ? null : (_psAnalyticsWhy[inst] || null), ...sig,
          lot: cfg.lot, evidence: _psEvidence(inst, tf.m, sig.pattern && sig.pattern.name) });
      }
    }));
    // HIGH-conviction first (1hr + factors aligned), then MEDIUM, then by confidence;
    // neutrals sink to the bottom. (An ordering rule, not a measured result — there is no
    // candlestick backtest; see evidence.verdict on each signal.)
    const cw = c => c === 'HIGH' ? 3000 : c === 'MEDIUM' ? 2000 : 0;
    const rank = s => cw(s.confluence.conviction) + (s.confluence.bias !== 'NEUTRAL' ? 500 : 0) + s.confluence.confidence;
    out.sort((a, b) => rank(b) - rank(a));
    res.json({ ok: true, generatedAt: new Date().toISOString(), count: out.length, signals: out });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// MODULE 5 — SMART MONEY CONCEPTS (BOS/CHOCH/order-blocks/FVG/sweeps/structure)
// Reuses the 1-min candle source + candlestick `aggregate` so bar-building is
// single-sourced. Pure detection lives in smart-money.js. NIFTY + SENSEX separate.
// ════════════════════════════════════════════════════════════════════════════
async function _smcAnalyze(inst, minutesPerBar) {
  const key = PS_INSTS[inst] ? inst : 'NIFTY';
  const oneMin = await _psFetchCandles(key).catch(() => null);
  if (!oneMin || !(oneMin.close || []).length) return { available: false, reason: 'no candle feed', bias: { score: 0, confidence: 0, available: false } };
  const bars = candlestickPatterns.aggregate(oneMin, minutesPerBar);
  return smartMoney.analyze(bars, {});
}
app.get('/api/smart-money/:inst(nifty|sensex)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const tf = Math.max(1, Math.min(60, parseInt(req.query.tf, 10) || 15));
    const r = await _smcAnalyze(inst, tf);
    res.json({ ok: true, instrument: inst, timeframeMin: tf, generatedAt: new Date().toISOString(), ...r });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// EARLY SIGNALS — the LEADING path. A candlestick trend only confirms on a CLOSED
// bar (lagging). But a near-ATM option's own premium breaking its session HIGH is
// real-time (fires on the tick, via _updateOptHL → _hlTouchAlerts) — so it flags
// the move EARLIER. We classify the break directionally and tag whether the slower
// candlestick trend has CONFIRMED it yet, or it's still EARLY (provisional).
//   CE new HIGH → bullish · PE new HIGH → bearish · CE new LOW → bearish · PE new LOW → bullish
// ════════════════════════════════════════════════════════════════════════════
const EARLY_MIN_MOVE = Number(process.env.EARLY_MIN_MOVE_PCT) || 2.0; // % jump on the break
const EARLY_NEAR_ATM = Number(process.env.EARLY_NEAR_ATM_STRIKES) || 3; // within N strikes of ATM

// 15m confluence bias per inst (cached) — reuses the pattern-signals pipeline so the
// "is the trend confirming this yet?" check is single-sourced.
const _earlyBiasCache = {}, _earlyBiasAt = {};
async function _confluenceBias(inst) {
  const now = Date.now();
  if (_earlyBiasCache[inst] && now - (_earlyBiasAt[inst] || 0) < PS_CACHE_MS) return _earlyBiasCache[inst];
  let bias = 'NEUTRAL';
  try {
    const [oneMin, analytics] = await Promise.all([_psFetchCandles(inst).catch(() => null), _psFetchAnalytics(inst).catch(() => null)]);
    if (oneMin && (oneMin.close || []).length) {
      const sig = candlestickPatterns.analyzeTimeframe({ oneMin, minutesPerBar: 15, analytics, lot: 1 });
      if (sig) bias = sig.confluence.bias;
    }
  } catch (e) { _noteCatch('confluence-bias', e); } // T138 tier-3: named catch, bias stays
  _earlyBiasCache[inst] = bias; _earlyBiasAt[inst] = now;
  return bias;
}

app.get('/api/early-signals', async (req, res) => {
  try {
    const instReq = String(req.query.inst || 'ALL').toUpperCase();
    const insts = instReq === 'ALL' ? ['NIFTY', 'SENSEX', 'BANKNIFTY']
      : instReq.split(',').map(s => s.trim()).filter(i => _hlTouchAlerts[i]);
    const lookbackMin = Math.max(1, Math.min(120, parseInt(req.query.lookback, 10) || 12));
    const minMove = Number(req.query.minMove) || EARLY_MIN_MOVE;
    const cutoff = Date.now() - lookbackMin * 60000;

    const out = [];
    for (const inst of insts) {
      let atm = 0, step = 50;
      try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (e) { _noteCatch('early-signals-analytics', e); } // T138 tier-3: named catch, defaults kept
      const bias = await _confluenceBias(inst);
      const near = atm ? EARLY_NEAR_ATM * step : Infinity;
      const seen = new Set();
      for (const a of (_hlTouchAlerts[inst] || [])) {     // newest-first already
        if (a.at < cutoff) continue;
        if (atm && Math.abs(Number(a.strike) - atm) > near) continue;
        if (Math.abs(Number(a.movePct || 0)) < minMove) continue;
        const key = `${a.strike}_${a.type}_${a.kind}`;
        if (seen.has(key)) continue; seen.add(key);
        let dir = 0, label = '';
        if (a.type === 'CE' && a.kind === 'HIGH') { dir = 1;  label = 'Call ↑ new high — bullish momentum'; }
        else if (a.type === 'PE' && a.kind === 'HIGH') { dir = -1; label = 'Put ↑ new high — bearish momentum'; }
        else if (a.type === 'CE' && a.kind === 'LOW')  { dir = -1; label = 'Call ↓ new low — bearish'; }
        else if (a.type === 'PE' && a.kind === 'LOW')  { dir = 1;  label = 'Put ↓ new low — bullish'; }
        const dStr = dir > 0 ? 'BULLISH' : dir < 0 ? 'BEARISH' : 'NEUTRAL';
        const status = (!bias || bias === 'NEUTRAL') ? 'EARLY' : (dStr === bias ? 'CONFIRMED' : 'DIVERGENT');
        out.push({
          inst, strike: a.strike, type: a.type, kind: a.kind, dir, dirLabel: dStr, label,
          price: a.price, movePct: a.movePct, time: a.time, at: a.at,
          ageSec: Math.round((Date.now() - a.at) / 1000),
          trendBias: bias, status,
          action: dir > 0 ? `BUY ${atm} CE (early)` : dir < 0 ? `BUY ${atm} PE (early)` : '',
        });
      }
    }
    out.sort((a, b) => b.at - a.at);
    // primary = HIGH breaks (premium expansion = real momentum); confirmed first
    const rank = s => (s.status === 'CONFIRMED' ? 100 : s.status === 'EARLY' ? 50 : 0) + (s.kind === 'HIGH' ? 10 : 0);
    out.sort((a, b) => rank(b) - rank(a) || b.at - a.at);
    res.json({ ok: true, generatedAt: new Date().toISOString(), bars: 'sampled', barsWhy: _BARS_WHY_OPT, lookbackMin, minMove, count: out.length, signals: out });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// HIGH/LOW SIGNAL ACCURACY — did each near-ATM option H/L break (the Early Signal /
// notification source) actually predict the index's direction? Joins the live H/L
// break events (_hlTouchAlerts) with the per-minute spot timeline (_oiSnaps): spot
// AT the break vs spot `horizon` minutes later → ✓correct / ✗wrong / ⏳pending.
// Same near-ATM + min-move filter as the Early Signals, so it scores what's shown.
//   ?inst=ALL&horizon=10
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/hl-accuracy', async (req, res) => {
  try {
    const instReq = String(req.query.inst || 'ALL').toUpperCase();
    const insts = instReq === 'ALL' ? ['NIFTY', 'SENSEX', 'BANKNIFTY']
      : instReq.split(',').map(s => s.trim()).filter(i => _hlTouchAlerts[i]);
    const horizonMin = Math.max(1, Math.min(120, parseInt(req.query.horizon, 10) || 10));
    const minMove = Number(req.query.minMove) || EARLY_MIN_MOVE;
    const FLAT = 0.03;   // |move%| below this = inconclusive
    const out = { ok: true, horizonMin, minMove, generatedAt: new Date().toISOString(), perInst: {}, byKind: {}, total: { correct: 0, wrong: 0, pending: 0 } };

    for (const inst of insts) {
      let atm = 0, step = 50; try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (e) { _noteCatch('hl-accuracy-analytics', e); } // T138 tier-3: named catch, defaults kept
      const snaps = (_oiSnaps[inst] || []).filter(s => Number(s.spot) > 0);
      const spotAtOrBefore = target => { let best = null; for (const s of snaps) { if (s.t <= target) best = s; else break; } return best ? Number(best.spot) : (snaps[0] ? Number(snaps[0].spot) : null); };
      const spotAtOrAfter = target => { for (const s of snaps) { if (s.t >= target) return Number(s.spot); } return null; };

      const alerts = (_hlTouchAlerts[inst] || []).filter(a =>
        (!atm || Math.abs(Number(a.strike) - atm) <= EARLY_NEAR_ATM * step) && Math.abs(Number(a.movePct || 0)) >= minMove);

      let c = 0, w = 0, p = 0; const list = [];
      for (const a of alerts) {
        let dir = 0;
        if (a.type === 'CE' && a.kind === 'HIGH') dir = 1;
        else if (a.type === 'PE' && a.kind === 'HIGH') dir = -1;
        else if (a.type === 'CE' && a.kind === 'LOW') dir = -1;
        else if (a.type === 'PE' && a.kind === 'LOW') dir = 1;
        if (!dir) continue;
        const spot0 = spotAtOrBefore(a.at);
        const spotH = spotAtOrAfter(a.at + horizonMin * 60000);
        const kindKey = `${a.type}-${a.kind}`;
        out.byKind[kindKey] = out.byKind[kindKey] || { correct: 0, wrong: 0, pending: 0 };
        let st = 'pending', mv = null;
        if (spot0 && spotH) {
          mv = +(((spotH - spot0) / spot0) * 100).toFixed(2);
          if (Math.abs(mv) >= FLAT) st = (dir > 0 ? mv > 0 : mv < 0) ? 'correct' : 'wrong';
        }
        if (st === 'correct') { c++; out.byKind[kindKey].correct++; out.total.correct++; }
        else if (st === 'wrong') { w++; out.byKind[kindKey].wrong++; out.total.wrong++; }
        else { p++; out.byKind[kindKey].pending++; out.total.pending++; }
        list.push({ strike: a.strike, type: a.type, kind: a.kind, dir, time: a.time, spot0, spotH, movePct: mv, status: st });
      }
      const tot = c + w;
      out.perInst[inst] = { signals: alerts.length, correct: c, wrong: w, pending: p, accuracy: tot ? +(c / tot * 100).toFixed(1) : 0, snapshots: snaps.length, list: list.slice(-50) };
    }
    const T = out.total.correct + out.total.wrong;
    out.accuracy = T ? +(out.total.correct / T * 100).toFixed(1) : 0;
    res.json(out);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// ORB SIGNALS — Opening-Range-Breakout + retest, mapped to a CALL/PUT entry.
// `today` = live ORB per inst. `?backtest=N` = replay the rule over the last N
// trading days (real 1-min candles via the historical endpoint) and report win%
// + avg spot points — so the edge can be TESTED before it's relied on.
//   ?inst=NIFTY&orbMin=15&backtest=10
// ════════════════════════════════════════════════════════════════════════════
const ORB_MIN_DEFAULT = Number(process.env.ORB_MINUTES) || 3;
async function _orbCandlesForDate(inst, dateStr) {
  const cfg = PS_INSTS[inst];
  return live.client._post('/v2/charts/intraday', {
    securityId: String(cfg.sid), exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: dateStr, toDate: dateStr
  });
}

app.get('/api/orb-signals', async (req, res) => {
  try {
    const instReq = String(req.query.inst || 'ALL').toUpperCase();
    const insts = instReq === 'ALL' ? Object.keys(PS_INSTS) : instReq.split(',').map(s => s.trim()).filter(i => PS_INSTS[i]);
    const orbMin = Math.max(1, Math.min(60, parseInt(req.query.orbMin, 10) || ORB_MIN_DEFAULT));
    const backtestDays = Math.max(0, Math.min(30, parseInt(req.query.backtest, 10) || 0));

    // today's live ORB per inst
    const today = [];
    await Promise.all(insts.map(async inst => {
      const cfg = PS_INSTS[inst];
      const [oneMin, analytics] = await Promise.all([_psFetchCandles(inst).catch(() => null), _psFetchAnalytics(inst).catch(() => null)]);
      if (!oneMin || !(oneMin.close || []).length) { today.push({ inst, instLabel: cfg.label, ready: false, reason: 'no candles today (market closed / holiday)' }); return; }
      const orb = candlestickPatterns.orbSignal(oneMin, { orbMin, atm: analytics?.atm || 0 });
      /* T177: today's strikes come from the analytics chain → its expiry (back-test days below carry none: never guessed) */
      today.push({ inst, instLabel: cfg.label, spot: analytics?.spot || null, step: cfg.step, expiry: analytics?.expiry || null, ...orb });
    }));

    // optional multi-day backtest (for ALL, limit to the first inst to bound API calls)
    let backtest = null;
    if (backtestDays > 0) {
      const btInsts = instReq === 'ALL' ? [insts[0]] : insts;
      backtest = {};
      for (const inst of btInsts) {
        const cfg = PS_INSTS[inst];
        const days = [];
        const d = new Date(Date.now() + 5.5 * 3600 * 1000);  // IST "today"
        let scanned = 0;
        while (days.length < backtestDays && scanned < backtestDays * 3 + 12) {
          d.setUTCDate(d.getUTCDate() - 1); scanned++;
          const dow = d.getUTCDay(); if (dow === 0 || dow === 6) continue;   // skip weekend
          const ds = d.toISOString().slice(0, 10);
          let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}
          if (!cndl || !(cndl.close || []).length) continue;                 // holiday / no data
          const orb = candlestickPatterns.orbSignal(cndl, { orbMin, atm: 0 });
          if (!orb || !orb.ready || !orb.breakout) { days.push({ date: ds, breakout: false }); continue; }
          const mg = orb.outcome.managed || {};
          days.push({
            date: ds, dir: orb.breakout.dir, type: orb.optType,
            retest: !!(orb.retest && orb.retest.held), invalid: !!(orb.retest && orb.retest.invalidated),
            points: orb.outcome.points, mfe: orb.outcome.mfe, mae: orb.outcome.mae, win: orb.outcome.win,
            mPoints: mg.points, mWin: mg.win, exitReason: mg.exitReason
          });
        }
        const trades = days.filter(x => x.dir);
        const withRetest = trades.filter(x => x.retest);
        const agg = arr => {
          const n = arr.length;
          const rawW = arr.filter(x => x.win).length, rawTp = arr.reduce((s, x) => s + (x.points || 0), 0);
          const mgW = arr.filter(x => x.mWin).length, mgTp = arr.reduce((s, x) => s + (x.mPoints || 0), 0);
          const tpHit = arr.filter(x => x.exitReason === 'TP').length, slHit = arr.filter(x => x.exitReason === 'SL').length;
          return {
            trades: n,
            holdEOD:  { wins: rawW, winPct: n ? +(rawW / n * 100).toFixed(1) : 0, totalPoints: +rawTp.toFixed(1), avgPoints: n ? +(rawTp / n).toFixed(1) : 0 },
            managed:  { wins: mgW, winPct: n ? +(mgW / n * 100).toFixed(1) : 0, totalPoints: +mgTp.toFixed(1), avgPoints: n ? +(mgTp / n).toFixed(1) : 0, tpHit, slHit },
          };
        };
        backtest[inst] = { instLabel: cfg.label, orbMin, daysWithData: days.length, allBreakouts: agg(trades), retestOnly: agg(withRetest), days };
      }
    }

    res.json({ ok: true, generatedAt: new Date().toISOString(), orbMin, today, backtest });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── PATTERN BACKTEST — does a candlestick pattern predict the next `fwd` bars?
// Replays detectPattern over real historical 1-min candles (aggregated to `tf`),
// measures forward-return hit-rate per pattern + overall. (Raw pattern only — the
// live feature adds OI/momentum confluence, which isn't historically available.)
//   ?inst=NIFTY&days=15&tf=15&fwd=2
app.get('/api/pattern-backtest', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    if (!PS_INSTS[inst]) return res.status(400).json({ ok: false, error: 'unknown inst' });
    const days = Math.max(1, Math.min(40, parseInt(req.query.days, 10) || 15));
    const tf   = Math.max(5, Math.min(60, parseInt(req.query.tf, 10) || 15));
    const fwd  = Math.max(1, Math.min(6, parseInt(req.query.fwd, 10) || 2));

    const perPattern = {};
    let total = 0, hits = 0, ptsSum = 0, dayCount = 0;
    const bull = { n: 0, h: 0 }, bear = { n: 0, h: 0 };
    const d = new Date(Date.now() + 5.5 * 3600 * 1000);
    let scanned = 0;
    while (dayCount < days && scanned < days * 3 + 14) {
      d.setUTCDate(d.getUTCDate() - 1); scanned++;
      const dow = d.getUTCDay(); if (dow === 0 || dow === 6) continue;
      const ds = d.toISOString().slice(0, 10);
      let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}
      if (!cndl || !(cndl.close || []).length) continue;
      const bars = candlestickPatterns.aggregate(cndl, tf);
      if (bars.length < 5 + fwd) continue;
      dayCount++;
      for (let i = 3; i <= bars.length - 1 - fwd; i++) {
        const p = candlestickPatterns.detectPattern(bars.slice(0, i + 1), tf);
        if (!p || (p.sentiment !== 'Bullish' && p.sentiment !== 'Bearish')) continue;
        const c0 = bars[p.idx].c, c1 = bars[Math.min(bars.length - 1, p.idx + fwd)].c;
        const ret = c1 - c0;
        const signed = p.sentiment === 'Bullish' ? ret : -ret;   // points in the predicted direction
        const hit = signed > 0;
        total++; if (hit) hits++; ptsSum += signed;
        if (p.sentiment === 'Bullish') { bull.n++; if (hit) bull.h++; } else { bear.n++; if (hit) bear.h++; }
        const pp = perPattern[p.name] || (perPattern[p.name] = { n: 0, h: 0, pts: 0 });
        pp.n++; if (hit) pp.h++; pp.pts += signed;
      }
    }
    const patterns = Object.entries(perPattern)
      .map(([name, v]) => ({ name, signals: v.n, hitRate: +(v.h / v.n * 100).toFixed(1), avgPts: +(v.pts / v.n).toFixed(1) }))
      .sort((a, b) => b.signals - a.signals);
    res.json({
      ok: true, inst, tf, fwd, daysTested: dayCount,
      overall: { signals: total, hitRate: total ? +(hits / total * 100).toFixed(1) : 0, avgFwdPoints: total ? +(ptsSum / total).toFixed(1) : 0, totalPoints: +ptsSum.toFixed(1) },
      bullish: { signals: bull.n, hitRate: bull.n ? +(bull.h / bull.n * 100).toFixed(1) : 0 },
      bearish: { signals: bear.n, hitRate: bear.n ? +(bear.h / bear.n * 100).toFixed(1) : 0 },
      patterns,
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// OPTION-BUYING BACKTEST — powers the dashboard "Backtest" panel.
// Real NSE bhavcopy (bt-data/bhav, 600 days) via bt-real.js: gap-and-go → deep-OTM
// → 5x target / trail / 5% SL, evaluated on real daily option O/H/L/C.
//   GET  /api/backtest/real    — saved result + multiplier stats (2x/5x/10x/50x)
//   POST /api/backtest/run     — re-run bt-real.js over the bhavcopy
//   GET  /api/backtest/status  — is a run in progress
// ════════════════════════════════════════════════════════════════════════════
const _btFs = require('fs'), _btPath = require('path');
const _btResultFile = _btPath.join(__dirname, 'bt-data', 'result-real.json');
const _btState = { running: false, error: null, startedAt: null };

app.get('/api/backtest/real', (req, res) => {
  try {
    if (!_btFs.existsSync(_btResultFile)) return res.json({ available: false });
    const trades = require('./safe-write').readJsonSync(_btResultFile, { fallback: null }) || [];
    if (!Array.isArray(trades) || !trades.length) return res.json({ available: false });
    const n = trades.length;
    const wins = trades.filter(t => (+t.pnl || 0) > 0).length;
    const mults = trades.map(t => +t.mult || 0);
    const byYear = {};
    for (const t of trades) {
      const yr = (String(t.date).match(/20\d{2}/) || ['?'])[0];
      const y = byYear[yr] || (byYear[yr] = { trades: 0, wins: 0, totalPnl: 0 });
      y.trades++; if ((+t.pnl || 0) > 0) y.wins++;
      y.totalPnl += ((+t.mult || 0) - 1) * 100;   // per-trade return %, so the panel's avg reads as %
    }
    const stats = {
      totalTrades: n,
      winRate: +(wins / n * 100).toFixed(1),
      avgMultiplier: +(mults.reduce((a, b) => a + b, 0) / n).toFixed(2),
      maxMultiplier: +Math.max(...mults).toFixed(2),
      hit2x:  mults.filter(m => m >= 2).length,
      hit5x:  mults.filter(m => m >= 5).length,
      hit10x: mults.filter(m => m >= 10).length,
      hit50x: mults.filter(m => m >= 50).length,
      byYear,
    };
    res.json({ available: true, dataSource: 'NSE bhavcopy · real premium', stats,
      generatedAt: _btFs.statSync(_btResultFile).mtime.toISOString(), totalExpiries: n });
  } catch (e) { res.json({ available: false, error: e.message }); }
});

app.get('/api/backtest/status', (req, res) => res.json({ running: _btState.running, error: _btState.error, startedAt: _btState.startedAt }));

app.post('/api/backtest/run', (req, res) => {
  if (_btState.running) return res.json({ message: 'Backtest already running…' });
  const bhavDir = _btPath.join(__dirname, 'bt-data', 'bhav');
  if (!_btFs.existsSync(bhavDir) || !_btFs.readdirSync(bhavDir).some(f => f.startsWith('nifty-')))
    return res.status(400).json({ error: 'No bhavcopy data in bt-data/bhav — fetch it first (bt-bhav-fetch.js).' });
  _btState.running = true; _btState.error = null; _btState.startedAt = new Date().toISOString();
  let errBuf = '';
  try {
    const child = require('child_process').spawn(process.execPath, ['bt-real.js'], { cwd: __dirname });
    child.stderr.on('data', d => { errBuf += d.toString(); });
    child.on('close', code => { _btState.running = false; if (code !== 0) _btState.error = errBuf.slice(0, 400) || ('exit ' + code); });
    child.on('error', e => { _btState.running = false; _btState.error = e.message; });
    res.json({ message: 'Backtest started — replaying 600 days of NSE bhavcopy (~30-60s)…' });
  } catch (e) { _btState.running = false; _btState.error = e.message; res.status(500).json({ error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// MODULE 13/14 — WHITE-BOX BACKTEST REPORT. Institutional metrics (Sharpe/Sortino/
// expectancy/CAGR/maxDD/equity-curve) from the REAL bhavcopy per-trade ledger in
// bt-data/result-strategies.json, with the exact strategy rules disclosed + an
// honest disclaimer. This is the trust + SEBI white-box cornerstone.
//   GET /api/backtest/report?strategy=SHORT_STRANGLE
//   GET /api/backtest/report?all=1   → leaderboard of every strategy's headline metrics
// ════════════════════════════════════════════════════════════════════════════
const backtestReport = require('./backtest-report');
const _btStratFile = _btPath.join(__dirname, 'bt-data', 'result-strategies.json');
app.get('/api/backtest/report', (req, res) => {
  try {
    if (!_btFs.existsSync(_btStratFile)) return res.json({ ok: false, available: false, reason: 'run bt-strategies.js first' });
    const data = require('./safe-write').readJsonSync(_btStratFile, { fallback: null }) || {};
    const trades = data.trades || {};
    const names = Object.keys(trades);
    if (!names.length) return res.json({ ok: false, available: false, reason: 'no strategy trades on file' });

    if (req.query.all === '1') {
      const leaderboard = names.map(name => {
        const r = backtestReport.report(trades[name], { strategy: name });
        return r.available ? {
          strategy: name, trades: r.summary.trades, winRate: r.summary.winRate, net: r.summary.net,
          expectancy: r.summary.expectancy, profitFactor: r.summary.profitFactor,
          sharpe: r.risk.sharpe, sortino: r.risk.sortino, maxDrawdownPct: r.risk.maxDrawdownPct, cagrPct: r.risk.cagrPct,
        } : { strategy: name, available: false };
      }).sort((a, b) => (b.net || -1e9) - (a.net || -1e9));
      return res.json({ ok: true, range: data.range, days: data.generatedOnDays, leaderboard, disclaimer: backtestReport.DISCLAIMER });
    }

    const strategy = String(req.query.strategy || 'SHORT_STRANGLE').toUpperCase();
    if (!trades[strategy]) return res.status(404).json({ ok: false, error: `unknown strategy '${strategy}'`, available: names });
    const startCapital = Math.max(10000, parseInt(req.query.capital, 10) || 100000);
    const r = backtestReport.report(trades[strategy], { strategy, startCapital });
    res.json({ ok: true, source: 'real NSE bhavcopy', range: data.range, days: data.generatedOnDays, ...r });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// SELF-TEST / HEALTH — one call checks every feature end-to-end and reports
// PASS / WARN / FAIL + the live data counts (so you can SEE that old data is
// intact, not wiped). 100% READ-ONLY: only GETs existing endpoints, never
// resets/clears anything. Drives the dashboard 🩺 Self-Test button + full-day auto.
// ════════════════════════════════════════════════════════════════════════════
function _stFetch(pathStr, ms = 8000) {
  return Promise.race([
    fetch(`http://127.0.0.1:${PORT}${pathStr}`, { headers: { 'cache-control': 'no-store' } }).then(r => r.json()),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
  ]);
}

app.get('/api/selftest', async (req, res) => {
  const t0 = Date.now();
  const checks = [
    { key: 'data', label: 'Live data feed (Upstox)', fn: async () => {
        const d = await _stFetch('/api/nifty/options/analytics'); const s = Number(d.spotPrice || d.livePrice || 0);
        return s > 0 ? { status: 'PASS', detail: `NIFTY ₹${Math.round(s).toLocaleString('en-IN')}` } : { status: 'FAIL', detail: 'no spot price' }; } },
    { key: 'chainNf', label: 'NIFTY option chain', fn: async () => {
        const d = await _stFetch('/api/nifty/options/analytics'); const n = (d.optionChain || []).length;
        return n > 0 ? { status: 'PASS', detail: `${n} strikes`, count: n } : { status: 'FAIL', detail: 'empty chain' }; } },
    /* T88 (docs/198 §62): the Dhan SENSEX chain the bot holds (peekChain, never fetches — 0 broker calls), judged by
       the same 60 s rule as T86/T87. Was: PASS on the Sensibull route (last close, no age). Fresh → PASS; held but
       stale / undated → WARN stale:true ("SENSEX input unavailable", expected after the close); none → FAIL. */
    { key: 'chainSx', label: 'SENSEX option chain', fn: async () => {
        const r = _sx.readSensexChain(live); const n = r.ok ? r.data.strikes.length : 0;
        const meta = { source: r.source, chainAt: r.chainAt === null ? null : new Date(r.chainAt).toISOString(), chainAgeSec: r.ageSec, maxAgeSec: r.maxAgeSec };
        if (r.ok && n > 0) return { status: 'PASS', detail: `${n} strikes (Dhan chain, ${r.ageSec} s old)`, count: n, stale: false, ...meta };
        return { status: r.chainAt !== null ? 'WARN' : 'FAIL', detail: _sx.unavailable(r), count: 0, stale: true, ...meta }; } },
    { key: 'pattern', label: 'Pattern Signals', fn: async () => {
        const d = await _stFetch('/api/pattern-signals?inst=ALL&tf=15,60'); const n = d.count || 0;
        return n > 0 ? { status: 'PASS', detail: `${n} signals`, count: n } : { status: 'WARN', detail: '0 (no candles / closed)' }; } },
    { key: 'oi', label: 'OI Buildup signals', fn: async () => {
        const d = await _stFetch('/api/oi-signals?inst=NIFTY&window=full');
        return d.ok ? { status: 'PASS', detail: `net ${d.net?.bias || '—'} · ${(d.buy || []).length + (d.sell || []).length} strikes` } : { status: 'FAIL', detail: 'error' }; } },
    { key: 'early', label: 'Early Signals (H/L breakout)', fn: async () => {
        const d = await _stFetch('/api/early-signals?inst=ALL');
        return d.ok ? { status: 'PASS', detail: `${d.count || 0} live`, count: d.count || 0 } : { status: 'FAIL', detail: 'error' }; } },
    { key: 'orb', label: 'ORB Breakout + Retest', fn: async () => {
        const d = await _stFetch('/api/orb-signals?inst=ALL&orbMin=3'); const ready = (d.today || []).filter(t => t.ready).length;
        return d.ok ? { status: ready ? 'PASS' : 'WARN', detail: `${ready}/${(d.today || []).length} instruments ready` } : { status: 'FAIL', detail: 'error' }; } },
    { key: 'gamma', label: 'Gamma Blast detector', fn: async () => {
        const d = await _stFetch('/api/gamma-blast/status'); const dt = Object.values(d.detect || {});
        const exp = dt.find(x => x.isExpiryToday); const top = exp || dt.slice().sort((a, b) => (b.score || 0) - (a.score || 0))[0];
        return top ? { status: 'PASS', detail: `${top.inst} ${top.score}% ${top.level}${top.isExpiryToday ? ' · 🎯EXPIRY' : ''}` } : { status: 'WARN', detail: 'no detect' }; } },
    { key: 'ami', label: 'AmiBroker signals (stored)', fn: async () => {
        if (!AMI.enabled) return { status: 'SKIP', detail: 'Owner temporarily removed AmiBroker', count: 0 };
        const d = await _stFetch('/api/amibroker/status'); const c = d.signalHistoryCount || 0; const rcv = d.stats?.signalsReceived || 0;
        return { status: 'PASS', detail: `${c} stored · ${rcv} received today`, count: c }; } },
    { key: 'strangle', label: 'Strangle engine (paper)', fn: async () => {
        const d = await _stFetch('/api/strangle/status');
        return { status: d.enabled ? 'PASS' : 'WARN', detail: `${d.enabled ? 'ON' : 'OFF'} · ${(d.openPositions || []).length} open · ${d.allTime?.trades || 0} all-time` }; } },
    { key: 'gammaEng', label: 'Gamma-blast engine (paper)', fn: async () => {
        const d = await _stFetch('/api/gamma-blast/status');
        return { status: d.enabled ? 'PASS' : 'WARN', detail: `${d.enabled ? 'ON' : 'OFF'} · ${(d.openPositions || []).length} open · ${d.today?.trades || 0} today` }; } },
    { key: 'backtest', label: 'Backtest result data', fn: async () => {
        const d = await _stFetch('/api/backtest/real');
        return d.available ? { status: 'PASS', detail: `${d.stats?.totalTrades || 0} trades saved`, count: d.stats?.totalTrades || 0 } : { status: 'WARN', detail: 'no result file' }; } },
    { key: 'hl', label: 'H/L alert feed', fn: async () => {
        const d = await _stFetch('/api/hl-alerts?inst=NIFTY&limit=5');
        return { status: 'PASS', detail: `${(d.alerts || []).length} recent` }; } },
    { key: 'oichange', label: 'OI-change snapshots', fn: async () => {
        const d = await _stFetch('/api/oi-change?inst=NIFTY&window=full');
        return { status: 'PASS', detail: `${(d.strikes || []).length} strikes · ${d.snapshots || 0} snaps` }; } },
    { key: 'bot', label: 'Bot / server', fn: async () => {
        const d = await _stFetch('/api/bot/status');
        return { status: d.running ? 'PASS' : 'WARN', detail: `running=${d.running} · signal ${d.currentSignal || '—'}` }; } },
  ];

  const results = await Promise.all(checks.map(async c => {
    const s = Date.now();
    try { const r = await c.fn(); return { key: c.key, label: c.label, status: r.status || 'PASS', detail: r.detail || '', count: r.count ?? null, latencyMs: Date.now() - s }; }
    catch (e) { return { key: c.key, label: c.label, status: 'FAIL', detail: e.message || 'error', count: null, latencyMs: Date.now() - s }; }
  }));
  const summary = {
    total: results.length,
    pass: results.filter(r => r.status === 'PASS').length,
    warn: results.filter(r => r.status === 'WARN').length,
    fail: results.filter(r => r.status === 'FAIL').length,
  };
  res.json({ ok: summary.fail === 0, checkedAt: new Date().toISOString(), durationMs: Date.now() - t0, summary, checks: results });
});

// ════════════════════════════════════════════════════════════════════════════
// NEWS INTELLIGENCE + EVENT/MACRO ENGINE — news-engine.js + event-engine.js
// RSS → dedup → sentiment → stocks/sectors → scores; India VIX (live) + FII/DII +
// event calendar → Event Risk Score. Graceful when sources are down / no AI key.
// ════════════════════════════════════════════════════════════════════════════
const { NewsEngine, STOCKS: NEWS_ALIAS_TABLE } = require('./news-engine');
const { EventEngine } = require('./event-engine');
const newsEngine = new NewsEngine();
const eventEngine = new EventEngine();
/* THE WORLD OUTSIDE INDIA (docs/168) — FRED daily closes, Fed/ECB/BoE/EIA RSS
   and the FOMC calendar, official and keyless, probed live 2026-09-17. It rides
   the news tick below rather than a clock of its own (the server's setInterval
   count is ratcheted); each feed enforces its own gap — RSS 15 min, FRED 60 min,
   the FOMC calendar 12 h — so a 5-minute tick fetches only what is due. */
const _world = new (require('./world-data').WorldData)();
const foRules = require('./fo-rules');
setTimeout(() => newsEngine.refresh().then(r => console.log(`[news] initial refresh: +${r.added}/${r.total}`)).catch(() => {})
  .then(() => _world.refresh())
  .then((w) => { if (w) console.log(`[world] initial refresh: ${w.series.length} series, ${w.items.length} macro items, next FOMC ${w.fomc.next ? w.fomc.next.decisionDate : 'unknown'}`); })
  .catch((e) => console.warn(`[world] initial refresh failed: ${e.message}`)), 4000);
/* docs/157 F9: a feed that goes quiet must not read as a quiet day. After every
   refresh the engine's own per-source silence check runs; a SILENT source is
   written to the inbox once per source per IST day (the id carries the day, so
   the inbox de-duplicates it). Same timer as before — no new clock. */
const _newsSilentSent = new Map();   // source id → IST day already alerted
async function _newsRefreshTick() {
  try { await newsEngine.refresh(); }
  catch (e) { console.warn(`[news] refresh failed: ${e.message}`); }
  try {
    const sil = newsEngine.silence();
    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    for (const src of sil.sources) {
      if (src.status !== 'SILENT' || _newsSilentSent.get(src.id) === day) continue;
      const r = await alerter.send({
        id: `news-silent:${src.id}:${day}`, kind: 'source-silent',
        title: `SILENT · news source ${src.name}`,
        body: [`${src.why}.`, `last ok fetch ${src.lastOkAt || 'never'} · last error ${src.lastError || 'none'} · fetches ${src.ok}/${src.fetches} ok`,
               'A silent feed is not a quiet day (docs/157 F9). Media is the only path that answers "daily".'].join('\n'),
      });
      if (r.delivered) _newsSilentSent.set(src.id, day);
    }
  } catch (e) { console.warn(`[news] silence check failed: ${e.message}`); }
  /* Every refresh is also written to the stock-news ledger, so an item is kept even
     when nobody opens a page between two refreshes. */
  try { _stockNewsCache.at = 0; const p = _stockNewsItems(); void p; } catch (e) { console.warn(`[stock-news] save on tick failed: ${e.message}`); }
  /* A HIGH red flag goes to the inbox once per flag per IST day. HIGH means the company
     itself filed it or an authority decided it — never an outlet's allegation, and never
     a suggestion to trade. */
  try {
    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    for (const sig of (_stockNewsCache.flags || [])) {
      if (sig.flag.severity !== 'HIGH') continue;
      const key = `fraud:${sig.id}`;
      if (_fraudAlerted.get(key) === day) continue;
      const r = await alerter.send({ id: `${key}:${day}`, kind: 'fraud-red-flag',
        title: `RED FLAG · ${sig.flag.name} · ${sig.symbols.join(', ') || 'no F&O stock named'}`,
        body: [sig.title, `${sig.flag.channel} · ${sig.source || 'unknown source'} · published ${sig.at}`,
               sig.flag.why, sig.flag.limit].join('\n') });
      if (r.delivered) _fraudAlerted.set(key, day);
    }
  } catch (e) { console.warn(`[fraud-radar] alert failed: ${e.message}`); }
  /* World data, on this same tick — see `_world` above. It never throws. */
  try { await _world.refresh(); } catch (e) { console.warn(`[world] refresh failed: ${e.message}`); }
}
setInterval(_newsRefreshTick, Math.max(60, Number(process.env.NEWS_REFRESH_SEC || 300)) * 1000);
app.get('/api/news/silence', (_req, res) => res.json({ ok: true, ...newsEngine.silence() }));

/* The world snapshot: every FRED value WITH its observation date and lag, the
   last 72 h of central-bank and energy releases each with its lane-7 channel
   reading, and the next FOMC decision. Daily closes — never presented as live. */
app.get('/api/world', (_req, res) => res.json({ ok: true, ..._world.snapshot(), status: _world.status() }));

app.get('/api/news', (req, res) => {
  const { sector, stock, sentiment, limit } = req.query;
  res.json({ ok: true, ...newsEngine.status(), articles: newsEngine.recent(parseInt(limit, 10) || 50, { sector, stock, sentiment }) });
});
app.get('/api/news/status', (req, res) => res.json(newsEngine.status()));
app.post('/api/news/refresh', async (req, res) => { try { res.json({ ok: true, ...(await newsEngine.refresh()) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
app.get('/api/news/impact', (req, res) => res.json({ ok: true, articles: newsEngine.recent(200).slice().sort((a, b) => b.impactScore - a.impactScore).slice(0, parseInt(req.query.limit, 10) || 15) }));
app.get('/api/market-sentiment', (req, res) => res.json({ ok: true, ...newsEngine.marketSentiment(parseInt(req.query.windowH, 10) || 12) }));
app.get('/api/sector-sentiment', (req, res) => res.json({ ok: true, sectors: newsEngine.sectorSentiment(parseInt(req.query.windowH, 10) || 24) }));
app.get('/api/vix', async (req, res) => res.json({ ok: true, ...(await eventEngine.getVix()) }));
app.get('/api/fii-dii', (req, res) => res.json({ ok: true, latest: eventEngine.fiiDiiLatest(), history: eventEngine.fiiDii.slice(0, 30) }));
app.post('/api/fii-dii', (req, res) => res.json({ ok: true, ...eventEngine.ingestFiiDii(req.body || {}) }));
app.get('/api/events', (req, res) => res.json({ ok: true, upcoming: eventEngine.upcoming(parseInt(req.query.days, 10) || 14), total: eventEngine.events.length }));
app.post('/api/events', (req, res) => { const b = req.body || {}; res.json({ ok: true, ...eventEngine.ingestEvents(b.events || b, !!b.replace) }); });
app.get('/api/event-risk', async (req, res) => res.json({ ok: true, ...(await eventEngine.eventRiskScore(parseInt(req.query.days, 10) || 5)) }));
app.get('/api/intel', async (req, res) => {
  try {
    res.json({
      ok: true, generatedAt: new Date().toISOString(),
      marketSentiment: newsEngine.marketSentiment(12),
      sectorSentiment: newsEngine.sectorSentiment(24),
      eventRisk: await eventEngine.eventRiskScore(5),
      vix: await eventEngine.getVix(),
      fiiDii: eventEngine.fiiDiiLatest(),
      topNews: newsEngine.recent(200).slice().sort((a, b) => b.impactScore - a.impactScore).slice(0, 8),
      news: newsEngine.status(),
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ==================== MASTER CONFLUENCE — one verdict from every signal ====================
// Trend + OI + Volume + News + Event + IV + PCR + Greeks + FII + Delivery
//   → weighted, confidence-scaled, agreement-aware Probability → BUY / SELL / HOLD.
// Per-instrument (NIFTY + SENSEX kept separate, per house style). Pure math lives in
// master-confluence.js; this handler just gathers each live factor and normalises it.
const _clampScore = (v) => +(Math.max(-100, Math.min(100, Number(v) || 0))).toFixed(1);
async function gatherMasterSignal(inst, opts = {}) {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const strikes = (chain && chain.strikes) || [];
    const atm = Number(chain && chain.atmStrike) || (strikes.length ? strikes[Math.floor(strikes.length / 2)].strike : 0);

    // NIFTY/SENSEX have live tick-series (trend/volume factors). BANKNIFTY has no
    // dedicated tick loop → pass empty so those factors mark UNAVAILABLE (honest)
    // and its verdict comes from the chain factors (OI/PCR/greeks/news). Never
    // feed another index's prices as BANKNIFTY's trend.
    const closes  = inst === 'NIFTY' ? niftyPrices  : inst === 'SENSEX' ? prices   : [];
    const vols    = inst === 'NIFTY' ? niftyVolumes : inst === 'SENSEX' ? volumes  : [];
    const vwapVal = inst === 'NIFTY' ? niftyVwap    : inst === 'SENSEX' ? vwap     : null;

    const factors = {};

    // ── 1. TREND (multiconfirm engine) ──
    if (closes && closes.length >= 52) {
      const win = closes.slice(-5);
      const candle = { open: win[0], high: Math.max(...win), low: Math.min(...win), close: closes[closes.length - 1] };
      const htfClose = closes.length >= 75
        ? (() => { const k = 2 / (75 + 1); let e = closes[0]; for (let i = 1; i < closes.length; i++) e = closes[i] * k + e * (1 - k); return e; })()
        : null;
      const mc = multiconfirm.evaluate({ closes, volumes: vols, candle, vwap: vwapVal, htfClose });
      const net = (mc.callScore || 0) - (mc.putScore || 0);                 // layer counts ~[-9,9]
      const fired = mc.signal === 'CALL' ? 1 : mc.signal === 'PUT' ? -1 : 0;
      // confirmed direction gets a magnitude floor so a clean CALL/PUT isn't washed out
      let score = _clampScore((net / 9) * 100);
      if (fired) score = _clampScore(Math.max(Math.abs(score), 55) * fired);
      factors.trend = { score, confidence: Math.min(95, 40 + Math.max(mc.callScore || 0, mc.putScore || 0) * 7),
        label: 'Trend (multi-confirm)', note: `${mc.signal} · CALL ${mc.callScore} / PUT ${mc.putScore}` };
    } else {
      factors.trend = { available: false, label: 'Trend', note: 'warming up' };
    }

    // ── 1b. SMART MONEY structure (Module 5 — BOS/CHOCH/OB/FVG/sweeps) ──
    try {
      const smc = await _smcAnalyze(inst, 15);
      if (smc && smc.available && smc.bias && smc.bias.available !== false) {
        factors.smartMoney = { score: _clampScore(smc.bias.score), confidence: smc.bias.confidence,
          label: 'Smart Money', note: `${smc.structure.trend}${smc.lastEvent ? ' · ' + smc.lastEvent.dir + ' ' + smc.lastEvent.kind : ''}` };
      } else {
        factors.smartMoney = { available: false, label: 'Smart Money', note: (smc && smc.reason) || 'warming up' };
      }
    } catch (_) { factors.smartMoney = { available: false, label: 'Smart Money', note: 'unavailable' }; }

    // ── 2. OI buildup (put-writing bullish / call-writing bearish) ──
    let totCeChg = 0, totPeChg = 0, totCeOI = 0, totPeOI = 0;
    for (const s of strikes) {
      totCeChg += Number(s.ce?.changeOI || 0); totPeChg += Number(s.pe?.changeOI || 0);
      totCeOI  += Number(s.ce?.oi || 0);        totPeOI  += Number(s.pe?.oi || 0);
    }
    const oiDen = Math.abs(totCeChg) + Math.abs(totPeChg) + 1;
    if (Math.abs(totCeChg) + Math.abs(totPeChg) > 0) {
      const oiScore = _clampScore(((totPeChg - totCeChg) / oiDen) * 100);
      factors.oi = { score: oiScore, confidence: 70,
        label: 'OI buildup', note: `ΔPE ${Math.round(totPeChg)} vs ΔCE ${Math.round(totCeChg)}` };
    } else {
      factors.oi = { available: false, label: 'OI buildup', note: 'no ΔOI yet' };
    }

    // ── 3. VOLUME (price direction confirmed by volume expansion) ──
    if (vols && vols.length >= 10 && closes && closes.length >= 10) {
      const recent = vols.slice(-3).reduce((a, b) => a + Number(b || 0), 0) / 3;
      const avg = vols.slice(-20).reduce((a, b) => a + Number(b || 0), 0) / Math.min(20, vols.length);
      const ratio = avg > 0 ? recent / avg : 0;
      const priceDir = Math.sign(closes[closes.length - 1] - closes[closes.length - 6]);
      if (ratio > 0) {
        const mag = Math.min(100, Math.max(0, (ratio - 1) * 120));
        factors.volume = { score: _clampScore(priceDir * mag), confidence: ratio > 1.3 ? 70 : 45,
          label: 'Volume', note: `${ratio.toFixed(2)}× avg · price ${priceDir > 0 ? 'up' : priceDir < 0 ? 'down' : 'flat'}` };
      } else factors.volume = { available: false, label: 'Volume', note: 'no volume feed' };
    } else {
      factors.volume = { available: false, label: 'Volume', note: 'warming up' };
    }

    // ── 4. NEWS sentiment ──
    const ms = newsEngine.marketSentiment(12);
    factors.news = { score: _clampScore(Number(ms.score) || 0), confidence: Math.min(90, Number(ms.confidence) || 0),
      label: 'News sentiment', note: `${ms.label} · ${ms.articles || 0} articles` };

    // ── 5. PCR (total OI) ──
    if (totCeOI > 0) {
      const pcr = +(totPeOI / totCeOI).toFixed(2);
      factors.pcr = { score: _clampScore((pcr - 1) * 110), confidence: 65,
        label: 'PCR', note: `${pcr} (${pcr > 1.2 ? 'bullish' : pcr < 0.8 ? 'bearish' : 'neutral'})` };
    } else {
      factors.pcr = { available: false, label: 'PCR', note: 'no OI' };
    }

    // ── 6. GREEKS (max-pain pull: spot below max-pain = upward magnet) ──
    if (strikes.length && spot > 0) {
      let maxPain = atm, best = Infinity;
      for (const s of strikes) {
        const pain = strikes.reduce((t, r) =>
          t + Math.max(0, s.strike - r.strike) * Number(r.ce?.oi || 0) +
              Math.max(0, r.strike - s.strike) * Number(r.pe?.oi || 0), 0);
        if (pain < best) { best = pain; maxPain = s.strike; }
      }
      const pullPct = ((maxPain - spot) / spot) * 100;          // +ve = pull up
      factors.greeks = { score: _clampScore(pullPct * 60), confidence: 55,
        label: 'Greeks (max-pain)', note: `max-pain ${maxPain} vs spot ${Math.round(spot)}` };
    } else {
      factors.greeks = { available: false, label: 'Greeks', note: 'no chain' };
    }

    // ── 7. FII/DII flows ──
    const fd = eventEngine.fiiDiiLatest();
    if (fd && fd.available) {
      factors.fii = { score: _clampScore((Number(fd.netCash) || 0) / 50), confidence: 60,
        label: 'FII/DII flow', note: `${fd.bias} · net ₹${fd.netCash}cr (${fd.date})` };
    } else {
      factors.fii = { available: false, label: 'FII/DII flow', note: 'ingest via /api/fii-dii' };
    }

    // ── 8. IV / India VIX (rising fear = mildly bearish) ──
    const vix = await eventEngine.getVix();
    if (vix && vix.value > 0) {
      factors.iv = { score: _clampScore(-(Number(vix.changePct) || 0) * 5), confidence: 45,
        label: 'India VIX', note: `${vix.value} ${vix.regime} (${vix.changePct > 0 ? '+' : ''}${vix.changePct}%)` };
    } else {
      factors.iv = { available: false, label: 'India VIX', note: 'unavailable' };
    }

    // ── 9. EVENT risk (caution leg — never votes direction, only trims probability) ──
    const er = await eventEngine.eventRiskScore(5);
    factors.event = { kind: 'risk', score: Number(er.score) || 0, confidence: 80, weight: 10,
      label: 'Event risk', note: `${er.level}${er.driver ? ' · ' + er.driver.title : ''}` };

    // ── 10. DELIVERY % (no live index-delivery feed; honest unavailable) ──
    factors.delivery = { available: false, label: 'Delivery %', note: 'no live feed (cash delivery is stock-level)' };

    // adaptive weighting: stamp learned per-leg weights before fusing
    confluenceLearner.applyWeights(inst, factors);
    const verdict = masterConfluence.fuse(factors);
    // register a tradeable verdict so its outcome can teach the learner later
    const signalId = opts.track === false ? null : confluenceLearner.track(inst, verdict, factors);
    return {
      ok: true, instrument: inst, spot: Math.round(spot), atmStrike: atm,
      generatedAt: new Date().toISOString(), signalId,
      ...verdict,
      factors,
      _chain: { strikes, atm, spot, step: (PS_INSTS[inst] && PS_INSTS[inst].step) || null, ivAvg: null },
    };
}
app.get('/api/master-signal/:inst(nifty|sensex|banknifty)', async (req, res) => {
  try {
    const out = await gatherMasterSignal(req.params.inst.toUpperCase(), { track: req.query.track !== '0' });
    const { _chain, ...pub } = out;
    res.json(pub);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Trade closed → AI learns → re-weight the factors.
//   resolve a tracked verdict:   { signalId, result:'WIN'|'LOSS', pnl? }
//   or teach inline:             { inst, direction|decision, result, factors:{leg:score}, score?, pnl? }
app.post('/api/master-signal/outcome', (req, res) => {
  try {
    const b = req.body || {};
    const out = (b.signalId != null)
      ? confluenceLearner.resolve(b.signalId, b.result, { pnl: b.pnl, lr: b.lr })
      : confluenceLearner.learn(b);
    if (out.error) return res.status(400).json({ ok: false, ...out });
    res.json({ ok: true, ...out });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// MODULE 3 (vol slice) — VOLATILITY CONTEXT: IV Rank/Percentile · Expected Move ·
// GEX-lite (call/put walls + gamma flip). Index-only, honest framing (GEX = regime
// gauge, not a predictor; sign is an assumption). IVP feeds the selling edge.
//   GET /api/vol-context/:inst(nifty|sensex)
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/vol-context/:inst(nifty|sensex)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const strikes = (chain && chain.strikes) || [];
    const atm = Number(chain && chain.atmStrike) || 0;
    const rows = strikes.map(s => ({ strike: Number(s.strike), ce: { oi: Number(s.ce?.oi || 0), ltp: Number(s.ce?.ltp || 0) }, pe: { oi: Number(s.pe?.oi || 0), ltp: Number(s.pe?.ltp || 0) } }));
    const atmRow = rows.find(r => r.strike === atm);
    const atmStraddle = atmRow ? atmRow.ce.ltp + atmRow.pe.ltp : 0;

    const vix = await eventEngine.getVix();
    const vixHistory = await eventEngine.getVixHistory(365);

    // days to expiry from the gamma-blast detector (falls back to 3)
    let dteDays = 3;
    try {
      const exp = (gammaBlastEngine.status().detect || {})[inst]?.expiry;
      if (exp) dteDays = Math.max(0.5, (Date.parse(exp + 'T15:30:00+05:30') - Date.now()) / 86400000);
    } catch (_) {}

    const out = volContext.analyze({
      currentVix: vix.value, vixHistory, spot, atmStraddle,
      ivPct: vix.value || null, dteDays, rows, lotSize: (PS_INSTS[inst] && PS_INSTS[inst].lot) || 1,
    });
    res.json({ ok: true, instrument: inst, spot: Math.round(spot), atmStrike: atm, dteDays: +dteDays.toFixed(1),
      vix: { value: vix.value, regime: vix.regime }, generatedAt: new Date().toISOString(), ...out });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// learned weights + per-leg hit-rate + recent learning history
app.get('/api/master-signal/weights', (req, res) => res.json({ ok: true, ...confluenceLearner.status(req.query.inst) }));
app.post('/api/master-signal/weights/reset', (req, res) => res.json(confluenceLearner.reset((req.body || {}).inst)));

// ════════════════════════════════════════════════════════════════════════════
// MODULE 11 — SIGNAL ENGINE: master verdict → actionable option trade plan.
//   BUY CALL · BUY PUT · SELL CALL · SELL PUT · NO TRADE — with entry/SL/T1/T2/T3,
//   expected holding time, expected premium, expected move, confidence, probability,
//   risk score. Reuses gatherMasterSignal (no double-fetch). Pure plan in signal-engine.js.
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/signal/:inst(nifty|sensex)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const ms = await gatherMasterSignal(inst, { track: req.query.track !== '0' });
    const ch = ms._chain || {};
    /* T11 FAIL-CLOSED (2026-10-11, docs/228 §5). Until this date a failed expiry check (the
       detector threw, or had no row / no boolean for this instrument) became isExpiry=false:
       a NORMAL-day plan. Now it is null = UNKNOWN, and buildPlan returns NO TRADE with
       expiryStatus 'UNKNOWN'. Not "assume expiry": the only expiry rule in the plan is a
       shorter hold, which is not protection against expiry-day gamma — refusing is. No
       calendar fallback: the registry's weekday rule does not know holiday-shifted expiries. */
    let isExpiry = null;
    try {
      const det = (gammaBlastEngine.status().detect || {})[inst];
      /* the detector computes isExpiryToday as `expiry === today`, so with no expiry it says
         false without knowing — an answer only counts when the row names its expiry */
      if (det && det.expiry && typeof det.isExpiryToday === 'boolean') isExpiry = det.isExpiryToday;
      else _noteCatch('signal-plan-isExpiry (no detector answer: plan UNKNOWN)', new Error(`detector has no expiry/isExpiryToday for ${inst}`));
    } catch (e) { _noteCatch('signal-plan-isExpiry (failed: plan UNKNOWN)', e); }
    const plan = signalEngine.buildPlan(ms, {
      inst, spot: ch.spot, atm: ch.atm, strikes: ch.strikes, step: ch.step,
      lotSize: (PS_INSTS[inst] && PS_INSTS[inst].lot) || null, isExpiry,
    });
    res.json({ ok: true, generatedAt: ms.generatedAt, signalId: ms.signalId, bars: 'sampled', barsWhy: 'master signal inputs include multiconfirm snapshot candles and the polled session H/L', ...plan });   // T78
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// PAYOFF BUILDER — multi-leg strategy → expiry payoff curve, breakevens, max
// P/L, PoP (lognormal), combined BS Greeks, margin estimate. Pure math in
// payoff-engine.js; these routes only supply live spot/chain context.
// ════════════════════════════════════════════════════════════════════════════

// DTE for an instrument from the gamma-blast detector's known expiry (fallback 3d)
function payoffDteDays(inst) {
  try {
    const exp = (gammaBlastEngine.status().detect || {})[inst]?.expiry;
    if (exp) return Math.max(0.5, (Date.parse(exp + 'T15:30:00+05:30') - Date.now()) / 86400000);
  } catch (e) { _noteCatch('payoff-dte (3d used)', e); }
  return 3;
}

/* ── stock underlyings in the payoff builder ────────────────────────────────
   The builder was index-only. Stock options are a different animal: the lot
   size is per-symbol, the strike step is per-symbol, and — as the chain archive
   for 2026-09-18 shows — the book is far wider than an index book (median
   spread 7.3% against NIFTY-class single digits). All three have to come from
   the live chain rather than a constants table, so this reads the sweep store.

   A stock arrives as ?symbol=ITC, NOT as ?inst=ITC. instrument-guard is mounted
   on /api and refuses an unknown `inst` on purpose — that guard is what stopped
   /api/options/snapshot?instrument=TMPV from answering with SENSEX's price. A
   separate parameter leaves it intact instead of widening its known-list to 210
   names and losing the protection everywhere else. */

/* The listed ladder decides the step — never ATM-index arithmetic.

   This is the ITC lesson written into code. A strike list built as
   "ATM ± n × 50" produced ITC strikes from -338 to 862 while ITC trades at 264
   in steps of 5, and 150 of 921 signals pointed at contracts that cannot exist
   and still reported "alive". The exchange's own ladder is the only authority
   on what strikes exist, so the step is read back out of it as the commonest
   gap between neighbours, and a ladder too short to have a gap returns null
   rather than a guess. */
function ladderStep(ks) {
  const sorted = [...new Set(ks.filter(Number.isFinite))].sort((a, b) => a - b);
  if (sorted.length < 3) return null;
  const tally = new Map();
  for (let i = 1; i < sorted.length; i++) {
    const d = +(sorted[i] - sorted[i - 1]).toFixed(4);
    if (d > 0) tally.set(d, (tally.get(d) || 0) + 1);
  }
  let best = null, n = 0;
  for (const [d, c] of tally) if (c > n) { best = d; n = c; }
  return best;
}

const _num2 = (v) => (v === null || v === undefined || !isFinite(Number(v))) ? null : +Number(v).toFixed(2);
/* Every leg quote the builder hands the UI carries bid and ask beside the ltp.
   The UI needs all three: the fill price comes from the book, and the LTP stays
   visible so the gap between "last traded" and "what you would actually pay" is
   on screen rather than hidden inside a number. */
const _payoffQuote = (s) => s ? {
  ltp: _num2(s.ltp), bid: _num2(s.bid), ask: _num2(s.ask),
  iv: _num2(s.iv), vol: _num2(s.vol ?? s.volume), oi: _num2(s.oi),
  bidQty: _num2(s.bidQty), askQty: _num2(s.askQty),
} : null;

/* Which stocks the builder can offer — the ones actually swept today, so the
   dropdown never lists a symbol whose chain we cannot price. */
app.get('/api/strategy/payoff/symbols', (_req, res) => {
  try {
    const all = _soStore.symbols();
    const ready = all.filter((s) => {
      const r = _soStore.latest.get(s);
      return r && r.ok && (r.strikes || []).length;
    });
    res.json({
      ok: true, total: all.length, ready: ready.length, symbols: ready,
      note: ready.length < all.length
        ? `${all.length - ready.length} of ${all.length} stocks are not offered because this session has not swept them yet — each stock is re-read once per ~14-minute round, so a symbol missing here should appear within one round of market open.`
        : 'every swept stock is priceable',
      ts: Date.now(),
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Prefill for the builder UI: spot, ATM, step, lot size, DTE + nearby strikes
// with live CE/PE premium, IV **and the two-sided quote**, so legs auto-fill
// from the chain at a price the book actually showed.
app.get('/api/strategy/payoff/prefill', async (req, res) => {
  try {
    const depth = Math.min(12, Math.max(2, parseInt(req.query.depth) || 8));
    const symbol = String(req.query.symbol || '').trim().toUpperCase();

    /* ── stock underlying ── */
    if (symbol) {
      let rec = _soStore.latest.get(symbol) || null;
      if ((!rec || !rec.ok) && getMarketSession().inMarketHours) {
        try { rec = await _soStore.refresh(symbol); } catch (e) { rec = null; }
      }
      if (!rec || !rec.ok || !(rec.strikes || []).length) {
        return res.json({
          ok: false, kind: 'stock', symbol,
          error: _soStore.latest.has(symbol)
            ? 'the last sweep of this stock returned no strikes'
            : 'this stock has not been swept yet in this session',
          reason: (rec && rec.reason) || 'NOT_SWEPT',
        });
      }
      const spot = (rec.ind && rec.ind.spot && rec.ind.spot.v) || 0;
      const expiry = (rec.ind && rec.ind.expiry && rec.ind.expiry.v) || null;
      const ks = (rec.strikes || []).map((s) => s.k);
      const step = ladderStep(ks);
      const atm = spot > 0 && ks.length
        ? ks.reduce((b, k) => (Math.abs(k - spot) < Math.abs(b - spot) ? k : b), ks[0])
        : null;
      const atmIdx = ks.indexOf(atm);
      /* Slice the REAL ladder around ATM rather than generating atm ± n×step, so
         a ladder with an irregular gap is shown as it is, not as arithmetic. */
      const lo = Math.max(0, atmIdx - depth), hi = Math.min(ks.length, atmIdx + depth + 1);
      const strikes = (rec.strikes || []).slice(lo, hi).map((s) => ({
        strike: s.k, isATM: s.k === atm, ce: _payoffQuote(s.ce), pe: _payoffQuote(s.pe),
      }));
      const lotSize = (rec.master && rec.master.lot) || null;
      const dteDays = expiry
        ? Math.max(0.5, (Date.parse(expiry + 'T15:30:00+05:30') - Date.now()) / 86400000)
        : 3;
      return res.json({
        ok: true, kind: 'stock', inst: symbol, symbol,
        spot: +Number(spot).toFixed(2), atm, step,
        lotSize: lotSize || 1,
        lotSizeKnown: !!lotSize,
        expiry, dteDays: +dteDays.toFixed(1),
        strikes, listedStrikes: ks.length,
        sweptAt: rec.at || null,
        banToday: !!(rec.master && rec.master.banToday),
        note: lotSize
          ? null
          : 'lot size is unknown for this symbol (absent from india_stock_master) — the builder defaults to 1, so every rupee figure is per single share, not per lot',
        stale: rec.at ? Math.round((Date.now() - rec.at) / 60000) : null,
        staleNote: 'this chain was last read at the timestamp above; the sweep reaches each stock once per ~14-minute round, so quotes here can be up to a round old',
        ts: Date.now(),
      });
    }

    /* ── index underlying ── */
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const step = meta.step;
    const atm = Math.round(spot / step) * step;
    const strikes = [];
    for (let o = -depth; o <= depth; o++) {
      const k = atm + o * step;
      const row = (chain.strikes || []).find(r => r.strike === k);
      strikes.push({ strike: k, isATM: k === atm, ce: _payoffQuote(row && row.ce), pe: _payoffQuote(row && row.pe) });
    }
    res.json({ ok: true, kind: 'index', inst, spot: +spot.toFixed(2), atm, step,
      lotSize: meta.lotSize || (PS_INSTS[inst] && PS_INSTS[inst].lot) || 1,
      lotSizeKnown: true,
      dteDays: +payoffDteDays(inst).toFixed(1), strikes, ts: Date.now() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* Book and day-range context for one leg, read from OUR OWN store rather than
   from the request body.

   The client already sends bid/ask, but depth, today's volume and the day's
   high/low decide the verdict, and a verdict computed from numbers the caller
   supplied is a verdict the caller can talk into any answer. These come from the
   sweep store (stocks) or the live tick tracker (indices) — the same sources the
   rest of the bot reports from.

   The two sources are NOT the same fidelity and the verdict is told which is
   which: an index leg's high/low comes off the live tick stream, a stock leg's
   off sweeps roughly 14 minutes apart, so a stock leg's range is a floor. */
function _payoffLegContext({ symbol, inst, strike, type }) {
  const side = type === 'CE' ? 'ce' : 'pe';
  const out = { vol: null, bidQty: null, askQty: null, dayHigh: null, dayLow: null, dayReads: null, hlSource: null };
  try {
    if (symbol) {
      const rec = _soStore.latest.get(symbol);
      const row = rec && (rec.strikes || []).find((x) => x.k === strike);
      if (row && row[side]) { out.vol = row[side].vol ?? null; out.bidQty = row[side].bidQty ?? null; out.askQty = row[side].askQty ?? null; }
      const series = _soStore.seriesOf(symbol);
      const h = series && series.hl.get(strike);
      if (h && h[side]) { out.dayHigh = h[side].high; out.dayLow = h[side].low; out.dayReads = h[side].reads; out.hlSource = 'chain-sweep'; }
    } else if (inst) {
      const h = _getOptHL(inst, strike, type);
      if (h) { out.dayHigh = h.high ?? null; out.dayLow = h.low ?? null; out.dayReads = h.reads ?? null; out.hlSource = 'live-ticks'; }
    }
  } catch (_) { /* context is best-effort; a missing anchor yields UNKNOWN, never a pass */ }
  return out;
}

/* Compute payoff for user-built legs.
   Body: { legs:[{type,side,strike,premium,lots,iv?,bid?,ask?}], inst?|symbol?,
           spot?, dteDays?, lotSize?, pricing?:'ask-bid'|'ltp', applyCosts? }

   `pricing` defaults to 'ask-bid': a buy fills at the ask and a sell at the bid.
   That default is the point of this route — see the header of payoff-engine.js
   for the measurement behind it. 'ltp' is available and is labelled optimistic
   everywhere it surfaces. */
app.post('/api/strategy/payoff', async (req, res) => {
  try {
    const b = req.body || {};
    /* T74: optional what-if rows — validated (cap 50) before anything is priced. */
    const sc = payoffEngine.validateScenarios(b.scenarios);
    if (!sc.ok) return res.status(400).json({ ok: false, error: sc.error, maxScenarios: payoffEngine.MAX_SCENARIOS });
    const symbol = String(b.symbol || '').trim().toUpperCase();
    let spot = Number(b.spot) || 0;
    let lotSize = Number(b.lotSize) || 0;
    let dteDays = Number(b.dteDays) || 0;
    let label = symbol;

    if (symbol) {
      const rec = _soStore.latest.get(symbol) || null;
      if (!spot) spot = (rec && rec.ind && rec.ind.spot && rec.ind.spot.v) || 0;
      if (!lotSize) lotSize = (rec && rec.master && rec.master.lot) || 0;
      if (!dteDays) {
        const exp = rec && rec.ind && rec.ind.expiry && rec.ind.expiry.v;
        if (exp) dteDays = Math.max(0.5, (Date.parse(exp + 'T15:30:00+05:30') - Date.now()) / 86400000);
      }
    } else {
      const inst = String(b.inst || 'NIFTY').toUpperCase();
      label = inst;
      const meta = getInstrumentMeta(inst);
      if (!spot) { try { spot = await meta.priceGetter(); } catch (_) {} }
      if (!lotSize) lotSize = meta.lotSize || 1;
      if (!dteDays) dteDays = payoffDteDays(inst);
    }

    const out = payoffEngine.buildPayoff(b.legs, {
      spot,
      dteDays: dteDays || 3,
      lotSize: lotSize || 1,
      ivPct: Number(b.ivPct) || undefined,
      pricing: b.pricing === 'ltp' ? 'ltp' : 'ask-bid',
      applyCosts: b.applyCosts !== false,
      scenarios: sc.rows,
    });

    /* Can this position clear its own costs? Judged against what these exact
       contracts have actually done today, not against an assumed volatility. */
    let verdict = null;
    if (out.available !== false) {
      const vLegs = (out.costs.legs || []).map((l) => ({
        ...l,
        ...(_payoffLegContext({ symbol: symbol || null, inst: symbol ? null : label, strike: l.strike, type: l.type })),
      }));
      verdict = spreadVerdict.verdict({
        costs: out.costs, legs: vLegs,
        hurdlePct: out.breakEvenPctIfExited, hurdleHeldPct: out.breakEvenPctOfOutlay,
        lotSizeKnown: !!lotSize,
      });
    }

    res.json({ ok: out.available !== false, inst: label, symbol: symbol || null,
      lotSizeKnown: !!lotSize, verdict, ...out });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// AI AGENTS — 5-agent pipeline: News Scout → Impact Analyst → Signal Agent →
// Risk Manager → Executor (PAPER auto-trader). Pure pipeline in agents-engine.js;
// this block only feeds live deps on a 45s cadence and exposes status/control.
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/agents', (req, res) => res.json({ ok: true, ...agentsEngine.status() }));

app.get('/api/agents/trades', (req, res) => {
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 100));
  res.json({ ok: true, trades: agentsEngine._allTrades.slice(-limit).reverse() });
});

// persistent stock-analysis archive — every deal-radar analysis ever made, newest first.
// optional ?date=YYYY-MM-DD to slice one day, ?stock=SYM to filter a symbol.
app.get('/api/agents/impact-history', (req, res) => {
  const limit = Math.min(2000, Math.max(1, parseInt(req.query.limit) || 300));
  let hist = agentsEngine._impactHistory || [];
  if (req.query.date) hist = hist.filter(h => h.date === req.query.date);
  if (req.query.stock) { const s = String(req.query.stock).toUpperCase(); hist = hist.filter(h => (h.stocks || []).some(x => String(x).toUpperCase() === s)); }
  res.json({ ok: true, total: agentsEngine._impactHistory.length, history: hist.slice(-limit).reverse() });
});

// accuracy scoreboard — how often the predicted direction was right + the move error.
app.get('/api/agents/impact-accuracy', (req, res) => {
  res.json({ ok: true, stats: agentsEngine.accuracyStats() });
});

// ── outcome scorer: for each old prediction, fetch the stock's ACTUAL move (news-day
// close → next trading-day close) via Yahoo daily candles and mark hit/miss. Runs
// hourly + on POST /api/agents/score-outcomes. Idempotent — only touches unscored rows.
let _scoringOutcomes = false;
async function scoreImpactOutcomes() {
  if (_scoringOutcomes) return { skipped: 'in-progress' };
  _scoringOutcomes = true;
  try {
    const istDate = new Date(Date.now() + IST_OFFSET_MIN * 60 * 1000).toISOString().slice(0, 10);
    const pending = agentsEngine.pendingOutcomes(istDate);
    if (!pending.length) return { scored: 0, pending: 0 };

    // group predictions by the first named stock — one Yahoo fetch per symbol
    const bySym = new Map();
    for (const h of pending) {
      const raw = String((h.stocks || [])[0] || '').replace('&', '_').toUpperCase();
      if (!raw) continue;
      const local = stockAnalyst.resolveLocal(raw);
      const ysym = (local && local.symbol ? local.symbol : raw) + '.NS';
      if (!bySym.has(ysym)) bySym.set(ysym, []);
      bySym.get(ysym).push(h);
    }

    const YF = require('yahoo-finance2').default;
    const yf = new YF({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    let scored = 0;
    const syms = [...bySym.keys()].slice(0, 40);   // cap network per run
    for (const ysym of syms) {
      const rows = bySym.get(ysym);
      const dates = rows.map(r => r.date).sort();
      const period1 = new Date(new Date(dates[0]).getTime() - 5 * 86400000);
      const period2 = new Date(Date.now() + 86400000);
      let candles;
      try { candles = await yf.historical(ysym, { period1, period2, interval: '1d' }); } catch (e) { _noteCatch('yahoo-historical', e); continue; }
      const closes = (candles || [])
        .filter(c => Number.isFinite(c?.close))
        .map(c => ({ d: new Date(c.date).toISOString().slice(0, 10), close: +c.close }))
        .sort((a, b) => a.d.localeCompare(b.d));
      if (closes.length < 2) continue;
      for (const h of rows) {
        const baseIdx = closes.map(c => c.d).filter(d => d <= h.date).length - 1;   // last close on/before news day
        if (baseIdx < 0 || baseIdx + 1 >= closes.length) continue;                  // need a following session
        const base = closes[baseIdx].close, out = closes[baseIdx + 1].close;
        if (!(base > 0)) continue;
        const actualMovePct = +(((out - base) / base) * 100).toFixed(2);
        const hit = h.direction === 'UP' ? actualMovePct > 0 : h.direction === 'DOWN' ? actualMovePct < 0 : null;
        agentsEngine.applyOutcome(h.key, {
          actualMovePct, hit, baselineClose: base, outcomeClose: out,
          outcomeDate: closes[baseIdx + 1].d, yahooSymbol: ysym,
        });
        scored++;
      }
    }
    if (scored) console.log(`[agents] scored ${scored} prediction outcomes`);
    return { scored, symbols: syms.length, pending: pending.length };
  } finally { _scoringOutcomes = false; }
}
app.post('/api/agents/score-outcomes', async (req, res) => {
  try { res.json({ ok: true, ...(await scoreImpactOutcomes()) }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* The PORTFOLIO RISK LAYER used to be constructed here, ~2,250 lines below the
   engines that were supposed to receive it. It now lives immediately after the
   connector — see the block near the top of this file. Phase 2.2 of
   docs/075; the defect it fixes is recorded in docs/074 §0.2. */

/* ── DATA QUALITY GATE ────────────────────────────────────────────────────────
   Sits in front of every trading decision. If the data is not trustworthy, the
   bot does not trade on it.

   Freshness is judged PER INSTRUMENT against that instrument's own trailing
   median inter-change gap. A single global threshold is wrong in both directions
   on the same chain: measured on this system's archive for 2026-07-29, 70 of 662
   strike-side series never printed a different price all day while the ATM
   strikes moved constantly. */
const { DataQuality } = require('./data-quality');
const { FeedHealth } = require('./feed-health');
const { DataGate, GATE_DEFAULTS } = require('./data-gate');

const dataQuality = new DataQuality({});
const feedHealth = new FeedHealth({ dataQuality });
const dataGate = new DataGate({
  dataQuality, feedHealth,
  cfg: () => {
    const c = riskConfig.get();
    return {
      DQ_GATE_ENABLED: c.DQ_GATE_ENABLED ?? GATE_DEFAULTS.DQ_GATE_ENABLED,
      DQ_BLOCK_ON_STALE: c.DQ_BLOCK_ON_STALE ?? GATE_DEFAULTS.DQ_BLOCK_ON_STALE,
      DQ_BLOCK_ON_FLAGS: c.DQ_BLOCK_ON_FLAGS ?? GATE_DEFAULTS.DQ_BLOCK_ON_FLAGS,
      DQ_REQUIRE_FULL_COVERAGE: c.DQ_REQUIRE_FULL_COVERAGE ?? GATE_DEFAULTS.DQ_REQUIRE_FULL_COVERAGE,
      DQ_MIN_STRATEGY_COVERAGE_PCT: c.DQ_MIN_STRATEGY_COVERAGE_PCT ?? GATE_DEFAULTS.DQ_MIN_STRATEGY_COVERAGE_PCT,
      DQ_OUTAGE_POLICY: c.DQ_OUTAGE_POLICY ?? GATE_DEFAULTS.DQ_OUTAGE_POLICY,
    };
  },
});

/* HAND THE GATE TO THE CHOKEPOINT.
 *
 * Assigned here rather than passed at construction because `guardedBroker` is
 * built at server.js:261 — the risk layer is deliberately constructed BEFORE
 * every engine — and the gate's own dependencies (dataQuality, feedHealth) are
 * built here, six thousand lines later.
 *
 * That ordering is safe, and the reason is not "orders come later" as a hope:
 * module evaluation is SYNCHRONOUS. No route handler, no timer tick and no
 * engine method can run until this file has finished executing, so there is no
 * instant at which an order could be placed against a guard that has no gate.
 * Moving the gate's construction up to line 261 would also work; it would mean
 * relocating three modules across six thousand lines in a protected file to buy
 * a guarantee that already holds.
 *
 * OBSERVE-ONLY until DQ_BLOCK_ON_ORDER=true. See the note in risk-guard.js. */
guardedBroker.dataGate = dataGate;
console.log(`[risk-guard] data gate attached — ${guardedBroker.dataGateArmed ? 'ARMED (it can refuse orders)' : 'OBSERVE-ONLY (it counts, it does not block)'}`);


/* Feed every chain snapshot through the quality tracker. This is the only place
   the gate learns anything, so it is wired at the point the chain is built
   rather than left for each engine to remember. */
/* T68 (2026-10-12) — WHAT COUNTS AS A FRESH CHAIN.
   MEASURED 2026-10-12 09:15–15:30 (data/logs/server.log, this session): 96 feed OUTAGES; the
   gap between two observed chains was median 253 s, p90 295 s, max 302 s — while the bot loop
   was reading the NIFTY / SENSEX / BANKNIFTY chains every few seconds for its engines. Those
   reads were never observed: only a chain built by _buildOptionSnapshot (i.e. a page asking
   for /api/options/*) counted. The chain lane itself costs seconds, not minutes — the stock
   sweep is serial, one request in flight, so an index read waits ~1–4 lane slots (S2 measured
   5–13 s at 13:50). So the fix has two parts:
     1. every index chain that ARRIVES from the broker is observed once, whoever asked for it
        (dhan-connector onChainArrival → _onIndexChainArrival), and a snapshot built from an
        arrival already observed is not counted again (that would halve the measured gaps);
     2. a DUE index chain (≥ 15 s old) gets the next slot in the shared chain lane ahead of the
        sweep, with the same gap between starts (dhan-connector _indexChainPriority).
   The outage rule itself is unchanged: no observed chain for FEED_OUTAGE_AFTER_MS is still an
   OUTAGE, and its reason now names the cause (_feedCause). */
const _chainArrivalRec = { ...require('./chain-arrival-recorder'), last: {} };   // T79: arrived chains → opt-candles
const _feedObservedAt = new Map();   // inst → chainAt (epoch ms) of the last chain observed
const _feedKeys = new Map();         // inst → { keys, at } — expected strike-sides per index
const FEED_EXPECT_KEEP_MS = 10 * 60 * 1000;
const _idxOut = new (require('./index-outages').IndexOutages)();   // T139: per-index outages today (docs/254)
const _idxOutSince = Date.now();                                   // counting starts at this process start
function _feedAlreadyObserved(inst, chainAt) {
  const k = String(inst || '').toUpperCase();
  return Number.isFinite(chainAt) && (_feedObservedAt.get(k) || 0) >= chainAt;
}
function _onIndexChainArrival(inst, chain, info = {}) {
  const k = String(inst || '').toUpperCase();
  const at = Number.isFinite(info.at) ? info.at : Date.now();
  feedHealth.noteChainArrival(k, at, info);
  _idxOut.note(k, at);                 // T139
  /* T79 (docs/198 §59): every arrived broker chain feeds the 1-min premium recorder + session H/L — SENSEX was
     recorded only on warehouse-capture's 300 s poll (104 of 375 minutes on 2026-10-12) although its chain arrived
     every few seconds. _updateOptHL keeps its own market-hours / zero-volume / off-tick refusals. */
  try { _chainArrivalRec.last[k] = { at, ..._chainArrivalRec.recordArrivedChain(k, chain, { update: _updateOptHL, tracked: (i) => _optHL[i] instanceof Map }) }; }
  catch (e) { _noteCatch('chain-arrival-record', e); }
  if (_feedAlreadyObserved(k, at)) return;
  _observeChain(k, { strikes: (chain && chain.strikes) || [], timestamp: chain && chain.timestamp, chainAt: at });
}
function _feedCause(chains) {
  let lane = null;
  try { lane = require('./dhan-rate').stats().chain || null; }
  catch (e) { lane = { error: e.message }; }
  const ages = Object.entries(chains || {}).map(([k, c]) => `${k} ${c.ageSec}s ago`).join(', ') || 'no index chain has arrived since start';
  if (!lane || lane.error) return `chain lane stats unavailable${lane && lane.error ? ` (${lane.error})` : ''}; index chains: ${ages}`;
  const queued = (lane.queued || 0) + (lane.queuedHigh || 0);
  const recent = (lane.byCaller || []).slice().sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')))[0];
  const who = recent ? (/stock-options|stock_options|_soTick|refresh/.test(recent.who) ? 'stock sweep' : recent.who) : 'unknown caller';
  if (lane.restingForSec > 0) return `chain lane resting ${lane.restingForSec}s after broker rate refusals (${lane.refusals} total); index chains: ${ages}`;
  if (queued > 0) return `chain budget busy: ${who} — ${queued} request(s) queued in the shared chain lane (${lane.queuedHigh || 0} high-priority); index chains: ${ages}`;
  return `chain lane idle — no index chain was requested or the broker did not answer; index chains: ${ages}`;
}
feedHealth.causeOf = _feedCause;

function _observeChain(inst, snap) {
  try {
    const keys = [];
    for (const row of (snap.strikes || [])) {
      for (const side of ['ce', 'pe']) {
        const s = row[side];
        if (!s) continue;
        const key = `${inst}|${row.strike}|${side.toUpperCase()}`;
        keys.push(key);
        dataQuality.ingest(key, {
          bid: s.bid, ask: s.ask, ltp: s.ltp, volume: s.volume, oi: s.oi,
          bidQty: s.bidQty, askQty: s.askQty,
          dayHigh: s.high, dayLow: s.low,
          exchangeTs: Date.parse(snap.timestamp || snap.ts) || null,
        });
      }
    }
    /* Expected = the union of every index observed in the last 10 minutes (it used to be
       replaced by whichever index was observed last, so coverage flipped between indices). */
    const now = Date.now();
    _feedKeys.set(String(inst).toUpperCase(), { keys, at: now });
    const expected = [];
    for (const [k, v] of _feedKeys) { if (now - v.at > FEED_EXPECT_KEEP_MS) _feedKeys.delete(k); else expected.push(...v.keys); }
    feedHealth.expectInstruments(expected);
    if (Number.isFinite(snap.chainAt)) _feedObservedAt.set(String(inst).toUpperCase(), snap.chainAt);
    feedHealth.notePoll({ ok: true, instrumentsReturned: keys.length, targetIntervalMs: 2500 });
  } catch (e) {
    // A failure to OBSERVE is itself a feed failure, and is recorded as one.
    feedHealth.notePoll({ ok: false, error: e.message });
  }
}
/* Wire the arrival listener (Dhan connector only; another connector keeps the old
   snapshot-only observation, and says nothing different). */
if (live && Object.prototype.hasOwnProperty.call(live, 'onChainArrival')) {
  live.onChainArrival = _onIndexChainArrival;
  console.log('[feed] index-chain arrivals observed at the connector (T68) — every broker chain counts once, whoever asked');
}
/* T68: per-index chain age + lane wait, read-only. `connector` is the connector's own view
   (reads, high-priority reads, wait in the shared chain lane); `observed` is what the feed
   monitor saw. */
/* T86 (docs/198 §61): the LAST broker index chain the connector holds — the one the bot loop already fetched.
   This route NEVER fetches (no chain-lane load): alerts-engine reads SENSEX here instead of the Sensibull route
   (/api/options/analytics, "last market close"). chainAt = when that chain ARRIVED; the reader judges staleness.
   bars:'sampled' = one REST chain sample. No chain held / another connector → 503, the reader fails closed. */
app.get('/api/index-chain/latest', (req, res) => {
  const inst = String(req.query.inst || '').toUpperCase();
  if (!['NIFTY', 'BANKNIFTY', 'SENSEX'].includes(inst)) return res.status(400).json({ ok: false, error: 'inst must be NIFTY, BANKNIFTY or SENSEX' });
  const c = live && typeof live.peekChain === 'function' ? live.peekChain(inst) : null;
  const ch = c && c.data;
  if (!ch || !Array.isArray(ch.strikes) || !ch.strikes.length) {
    return res.status(503).json({ ok: false, inst, code: 'NO_CHAIN', optionChain: [],
      error: typeof (live && live.peekChain) === 'function' ? `no ${inst} chain has arrived from the broker yet (this route never fetches)` : `connector ${CONNECTOR_NAME} has no chain cache to read` });
  }
  const leg = (l) => ({ ltp: _numOrNull(l && l.ltp), oi: _numOrNull(l && l.oi), changeOI: _numOrNull(l && l.changeOI), volume: _numOrNull(l && l.volume), iv: _numOrNull(l && l.iv) });
  const chainAt = Number.isFinite(c.at) ? c.at : _chainArrivedAt(inst, ch);
  res.json({ ok: true, inst, source: ch.source || 'dhan', segment: _chainArrivalRec.SEGMENT[inst] || null, fetched: false, bars: 'sampled',
    expiry: ch.expiry || null, spotPrice: _numOrNull(ch.spotPrice), atmStrike: _numOrNull(ch.atmStrike),
    chainAt, chainAgeSec: chainAt === null ? null : Math.round((Date.now() - chainAt) / 100) / 10,
    optionChain: ch.strikes.map((s) => ({ strike: s.strike, ce: leg(s.ce), pe: leg(s.pe) })) });
});
app.get('/api/feed/index-chains', (_req, res) => {
  let lane = null, connector = null;
  try { lane = require('./dhan-rate').stats().chain || null; } catch (e) { lane = { error: e.message }; }
  try { connector = typeof live.chainAges === 'function' ? live.chainAges() : null; } catch (e) { connector = { error: e.message }; }
  /* T79: per index (= per segment: SENSEX is BSE_FNO) — how many minutes of today have a recorded option bar in
     data/opt-candles, and how many arrived chains were recorded. bars: 'sampled' = REST chain samples, not trades. */
  const now = Date.now(), today = _istDateStr(), candleCoverage = {};
  for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
    const c = _optMinCover.get(inst);
    candleCoverage[inst] = { segment: _chainArrivalRec.SEGMENT[inst] || null, bars: 'sampled', source: 'data/opt-candles (REST chain arrivals)',
      ..._chainArrivalRec.coverage(c && c.day === today ? c.mins : [], now), lastRecorded: _chainArrivalRec.last[inst] || null };
  }
  let wsOptions = null;
  try { const W = require('./ema-scanner/ws-bars').peek(); wsOptions = W && typeof W.segmentCoverage === 'function' ? W.segmentCoverage() : null; }
  catch (e) { wsOptions = { error: e.message }; }
  res.json({ ok: true, at: now, observed: feedHealth.chains(), connector, lane, candleCoverage, wsOptions,
    outagesToday: { ..._idxOut.view(now), since: new Date(_idxOutSince).toISOString(), sinceNote: 'counting starts when this process started; earlier today is not measured (not 0)' },
    note: 'ageSec = seconds since that index chain ARRIVED from the broker; waitMs = time the read queued in the shared 1-per-3.1 s chain lane; candleCoverage = minutes since 09:15 with a sampled opt-candles bar; wsOptions = WebSocket option contracts per segment with trades today (ws-trades bars)' });
});

app.get('/api/data-quality/status', (req, res) => res.json({ ok: true, ...dataGate.status() }));
app.get('/api/data-quality/scorecard', (req, res) => res.json({ ok: true, ...dataGate.scorecard() }));
app.get('/api/data-quality/instruments', (req, res) => {
  const all = dataQuality.snapshotAll();
  const stale = /^(1|true|yes)$/i.test(String(req.query.staleOnly || ''));
  res.json({ ok: true, count: all.length, instruments: stale ? all.filter(x => x.priceStale !== false) : all.slice(0, 500) });
});
app.get('/api/data-quality/check', (req, res) => {
  const key = String(req.query.key || '');
  if (!key) return res.status(400).json({ ok: false, error: 'pass ?key=INSTRUMENT|STRIKE|CE' });
  res.json({ ok: true, decision: dataGate.checkInstrument(key, { needsOi: /^(1|true|yes)$/i.test(String(req.query.needsOi || '')) }) });
});

/* ── MARGIN AWARENESS ─────────────────────────────────────────────────────────
   The broker's own calculator is the source of truth. `position-sizer.js` still
   carries `SIZER_STRANGLE_MARGIN || 130000`; measured against the live account on
   2026-07-30 a NIFTY short strangle costs ₹1,80,959 — the assumption is 28% low,
   so a sizer using it takes about 1.4× the lots the account can carry. Nothing in
   this layer uses a formula. */
const { MarginCalculator } = require('./margin-calculator');
const { MarginOptimiser } = require('./margin-optimiser');
const { MarginMonitor } = require('./margin-monitor');

const marginCalculator = new MarginCalculator({ broker: live });
const marginOptimiser = new MarginOptimiser({ calculator: marginCalculator });
const marginMonitor = new MarginMonitor({
  calculator: marginCalculator,
  cfg: () => {
    const c = riskConfig.get();
    return {
      MARGIN_WARN_UTIL_PCT: c.MARGIN_WARN_UTIL_PCT ?? 70,
      MARGIN_STOP_ENTRY_UTIL_PCT: c.MARGIN_STOP_ENTRY_UTIL_PCT ?? 85,
      MARGIN_HARD_UTIL_PCT: c.MARGIN_HARD_UTIL_PCT ?? 95,
      MARGIN_HEADROOM_BUFFER_PCT: c.MARGIN_HEADROOM_BUFFER_PCT ?? 5,
    };
  },
  // A margin level change is a risk event, so it reaches the kill switch rather
  // than only the log.
  onAlert: ({ level, snapshot }) => {
    if (level === 'HARD') {
      killSwitch.trip({
        reason: 'MARGIN_UTILISATION',
        detail: `projected margin utilisation ${snapshot.projectedUtilisationPct}% is at the hard threshold`,
        observed: snapshot.projectedUtilisationPct, threshold: snapshot.thresholds.hard,
      });
    }
  },
});

app.post('/api/margin/basket', async (req, res) => {
  try {
    const instruments = (req.body || {}).instruments;
    if (!Array.isArray(instruments) || !instruments.length) return res.status(400).json({ ok: false, error: 'need { instruments: [...] }' });
    res.json(await marginCalculator.forBasket(instruments, { fresh: !!(req.body || {}).fresh }));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/margin/hedge-tradeoff', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.naked || !b.hedged) return res.status(400).json({ ok: false, error: 'need { naked, hedged, tail? }' });
    res.json(await marginOptimiser.evaluateHedge(b));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/margin/rank', async (req, res) => {
  try {
    const c = (req.body || {}).candidates;
    if (!Array.isArray(c) || !c.length) return res.status(400).json({ ok: false, error: 'need { candidates: [...] }' });
    res.json(await marginOptimiser.rank(c));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/margin/unwind-plan', async (req, res) => {
  try {
    const b = req.body || {};
    if (!Array.isArray(b.instruments)) return res.status(400).json({ ok: false, error: 'need { instruments, available? }' });
    res.json(await marginOptimiser.unwindPlan(b));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/margin/status', async (req, res) => {
  try {
    res.json({
      ok: true,
      calculator: marginCalculator.status(),
      utilisation: await marginMonitor.snapshot({
        totalMargin: Number(req.query.total) || null,
        usedMargin: Number(req.query.used) || null,
      }),
      // Named openly: the sizer is still using a figure the broker contradicts.
      knownAssumption: {
        where: 'position-sizer.js:45 SIZER_STRANGLE_MARGIN',
        assumed: 130000,
        brokerMeasured: 180959,
        errorPct: -28.16,
        measuredOn: '2026-07-30, NIFTY 2026-08-04 strangle 23900P/24700C, 1 lot',
      },
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/risk/status', (req, res) => {
  res.json({
    ok: true,
    config: riskConfig.get(),
    rejectedLimits: riskConfig.rejected(),
    killSwitch: killSwitch.status(),
    guard: guardedBroker.status(),
    recentBlocks: riskManager.auditTrail(50),
  });
});

/* ── LIVE SUPERVISOR ──────────────────────────────────────────────────────────
   One question, answered continuously: can ANY of the four live paths send a
   real order right now, and is that the state the operator recorded?

   docs/132 mapped the four paths and found they share no controls. This route
   is the place a human looks instead of assembling eight environment variables,
   two credential pairs and a connector's source text by hand.

   GET only for the report. The baseline write is gated like every other
   mutating route. There is no route here that can ARM anything — deliberately:
   live-supervisor.js exports nothing capable of it. */
const _liveSupervisor = require('./live-supervisor');
const _supWiring = require('./live-supervisor-wiring');

function _superviseNow() {
  const base = _liveSupervisor.loadBaseline();
  return {
    ..._liveSupervisor.supervise({
      capabilityOf: _supWiring.declaredCapability,
      configOf: _supWiring.execConfigValue,
      killSwitch,
      reconciliation: _supWiring.reconciliationVerdict({
        reconciliation,
        lastReconcile: (typeof _lastReconcile !== 'undefined') ? _lastReconcile : undefined,
        heartbeat: (typeof _heartbeat !== 'undefined') ? _heartbeat : null,
        expected: (typeof EXPECTED_COMPONENTS !== 'undefined') ? EXPECTED_COMPONENTS : undefined,
      }),
      baseline: base.fingerprint || undefined,
    }),
    baseline: { state: base.state, recordedAt: base.recordedAt, by: base.by || null },
  };
}

/* THE WATCHER. A route is something a human must remember to open; this is the
   part that notices while nobody is looking.

   observe-only: `enforce` is NOT passed, so it can raise an alert and nothing
   else. Turning it on is a deliberate act (LIVE_SUPERVISOR_ENFORCE=true) and
   even then its only power is to TRIP the kill switch — an action that can only
   reduce exposure.

   It alerts on a TRANSITION, never on a state. An alert that fires every 30
   seconds while nothing has changed is an alert that gets muted, and a muted
   alert is worse than none because it is believed to be on. */
const _liveWatcher = new _liveSupervisor.LiveSupervisor({
  intervalMs: 30_000,
  capabilityOf: _supWiring.declaredCapability,
  configOf: _supWiring.execConfigValue,
  /* A FUNCTION, not a value. Passed as a value it would be captured once, at
     construction, when reconciliation has never run — and the watcher would
     report "not supplied" forever. */
  reconciliation: () => _supWiring.reconciliationVerdict({
    reconciliation,
    lastReconcile: (typeof _lastReconcile !== 'undefined') ? _lastReconcile : undefined,
    heartbeat: (typeof _heartbeat !== 'undefined') ? _heartbeat : null,
    expected: (typeof EXPECTED_COMPONENTS !== 'undefined') ? EXPECTED_COMPONENTS : undefined,
  }),
  killSwitch,
  enforce: String(process.env.LIVE_SUPERVISOR_ENFORCE || '').toLowerCase() === 'true',
  onAlert: (a, report) => {
    const line = `[live-supervisor] ${a.from || 'first observation'} → ${a.to} — ${a.reason}`;
    if (a.to === 'ARMED' || a.to === 'UNKNOWN') console.error(line);
    else console.log(line);
    if (report.drift.state === 'DRIFTED') {
      console.error('[live-supervisor] DRIFT from the recorded baseline: '
        + report.drift.changes.map((c) => `${c.id}.${c.field} ${c.from}→${c.to}`).join('; '));
    }
    for (const u of a.unknowns || []) console.error(`[live-supervisor] UNDETERMINED — ${u}`);
  },
}).start();

app.get('/api/live-supervisor/alerts', (req, res) => {
  res.json({ ok: true, alerts: _liveWatcher.history, watching: true, intervalMs: 30_000,
    enforcing: String(process.env.LIVE_SUPERVISOR_ENFORCE || '').toLowerCase() === 'true' });
});

app.get('/api/live-supervisor', (req, res) => {
  try { res.json({ ok: true, ..._superviseNow() }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* Record the CURRENT state as intended. Drift is measured against this, so
   writing it is an operator act and is gated as one. */
app.post('/api/live-supervisor/baseline', control('live-supervisor-baseline'), (req, res) => {
  try {
    const report = _superviseNow();
    const saved = _liveSupervisor.recordBaseline(report, { by: (req.body && req.body.by) || 'operator' });
    res.json({ ok: true, recorded: saved });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/risk/config', control('risk-config-read'), (req, res) => res.json({ ok: true, current: riskConfig.get(), ...riskConfig.describe(), changeLog: riskConfig.changeLog().slice(-100) }));

/* Re-read limits without a restart. Every difference is logged by name, old
   value and new value — a limit that changed and nobody noticed is the same as
   no limit. */
app.post('/api/risk/reload', control('risk-config-reload'), (req, res) => {
  const by = String((req.body || {}).by || req.user?.name || 'api').trim() || 'api';
  const r = riskConfig.reload({ by });
  res.json({ ok: true, changes: r.changes, rejected: r.rejected, config: r.config });
});

app.post('/api/risk/kill', control('kill-switch-trip'), (req, res) => {
  const b = req.body || {};
  const r = killSwitch.trip({
    reason: 'MANUAL', detail: String(b.reason || 'manual kill').slice(0, 300),
    by: String(b.by || req.user?.name || 'api'), action: b.action,
    observed: 'manual', threshold: null,
  });
  res.json({ ok: true, ...r });
});

/* Reset needs a human and a reason, and there is no automatic path back. */
app.post('/api/risk/kill/reset', control('kill-switch-RESET'), (req, res) => {
  const b = req.body || {};
  const r = killSwitch.reset({ by: b.by, note: b.note });
  res.status(r.ok ? 200 : 400).json(r);
});

/* Evaluate an intent without sending anything — for tuning limits against the
   real book and the real position state before any of this is relied on. */
app.get('/api/control/audit', control('control-audit-read'), (req, res) => {
  res.json({ ok: true, mode: controlAuth.mode(), stats: controlAuth.stats, recent: controlAuth.recent(Number(req.query.limit) || 100) });
});

/* ── P1: SEE EVERY POSITION, AND FLATTEN IT ───────────────────────────────────
   Read-only view first, flatten second, and the flatten is the SECONDARY path —
   the broker's own app remains primary because it works when this process does
   not. See docs/081 and broker-positions.js. */
app.get('/api/positions/broker', control('positions-read'), async (req, res) => {
  try {
    const view = await require('./broker-positions').readBrokerPositions(guardedBroker);
    if (String(req.query.format || '').toLowerCase() === 'text') {
      res.type('text/plain').send(require('./broker-positions').renderText(view));
      return;
    }
    res.json({ ok: true, ...view });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* THE SECONDARY EXIT PATH. Ratified 2026-07-31 (docs/081 §2c, resolved).

   Goes THROUGH the guarded broker: flatten.js:_exit() calls approveReducing(),
   so every exit is recorded, counted by the breaker, labelled REDUCING in the
   audit trail — and cannot be refused, because the guard skips the kill-switch
   check and the breaker denial for reducing approvals by design.

   The PRIMARY path remains the broker's own app (docs/073 §6). This one runs
   inside the process that may itself be the fault. */
app.post('/api/flatten', control('FLATTEN'), async (req, res) => {
  try {
    const out = await require('./flatten').flattenAll({
      broker: guardedBroker, killSwitch,
      dryRun: String(req.query.dryRun || req.body?.dryRun || '') === '1',
      by: req.controlVia || 'api',
    });
    /* 200 only when there is nothing left to do. SENT_UNVERIFIED, PARTIAL and
       UNEVALUABLE each require the operator to open the broker app, and a 200
       on any of them would be read as "handled". */
    const settled = out.outcome === 'FLAT' || out.outcome === 'NOTHING_TO_DO' || out.outcome === 'DRY_RUN';
    res.status(settled ? 200 : 409).json({ ok: settled, ...out });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/risk/evaluate', control('risk-evaluate'), (req, res) => {
  try {
    const b = req.body || {};
    if (!b.intent) return res.status(400).json({ ok: false, error: 'need { intent, state }' });
    res.json({ ok: true, decision: riskManager.evaluate(b.intent, b.state || {}) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ── EXECUTION LAYER ──────────────────────────────────────────────────────────
   Limit-order placement, liquidity gating, slicing and a slippage ledger.

   OFF by default and PAPER by default — two separate flags, because enabling
   the engine and letting it send a real order are different decisions. Nothing
   in the existing path changes until EXEC_ENGINE_ENABLED is set.

   The connector's placeOrder currently throws ("paper mode only"), so the live
   branch cannot fire even if both flags were set. That is deliberate and is
   noted here so nobody reads the flag names as meaning more than they do. */
const execConfig = require('./execution-config');
const slippageLedger = require('./slippage-ledger');
const { LimitOrderEngine } = require('./limit-order-engine');

/* Pull one strike's book out of the live chain. The execution layer never sees
   the raw chain, so it cannot accidentally price off an LTP. */
async function _bookForStrike({ instrument, strike, optionType }) {
  const snap = await _buildOptionSnapshot(instrument);
  const row = (snap.strikes || []).find(s => Number(s.strike) === Number(strike));
  if (!row) return null;
  const side = String(optionType).toUpperCase() === 'PE' ? row.pe : row.ce;
  if (!side) return null;
  return {
    bid: side.bid, ask: side.ask, bidQty: side.bidQty, askQty: side.askQty,
    ltp: side.ltp,
    // The snapshot's own timestamp is the age of this quote. Passing null here
    // would make every staleness check fail open.
    at: Date.parse(snap.timestamp || snap.ts) || null,
  };
}

const executionEngine = new LimitOrderEngine({
  cfgFor: execConfig.get,
  // The GUARDED broker, not the raw one. The execution layer decides HOW to buy;
  // the risk layer decides WHETHER and HOW MUCH, and it does so first.
  broker: guardedBroker,
  getBook: _bookForStrike,
  ledger: slippageLedger,
});

app.get('/api/execution/config', (req, res) => {
  const strategy = req.query.strategy || null;
  res.json({ ok: true, resolved: execConfig.get(strategy), ...execConfig.describe() });
});

app.get('/api/execution/status', (req, res) => {
  const cfg = execConfig.get();
  res.json({
    ok: true,
    enabled: cfg.EXEC_ENGINE_ENABLED,
    paper: cfg.EXEC_PAPER_MODE,
    /* Derived, not asserted.

       `typeof live.placeOrder === 'function'` used to answer this. Since the
       risk guard replaces the raw method with a thrower (risk-guard.js), and a
       thrower is a function, that test reported TRUE for a connector that
       cannot place an order — the exact opposite of what the field name says.
       And `liveOrdersPossible: false` plus its note were hardcoded claims about
       a runtime fact: the day the connector changed, this endpoint would have
       stated a falsehood with nothing to flag it.

       `orderCapability()` reads the connector's actual method, is already
       imported at the top of this file, and is the single answer to this
       question. The note is generated from the same values rather than written
       alongside them, so it cannot drift from them. */
    ...(() => {
      const cap = CONNECTOR_ORDER_CAPABILITY;                  // captured at startup, before the guard neutralised the raw method
      const mode = process.env.TRADE_MODE || 'paper';
      const possible = cap === 'live-capable' && mode === 'live';
      return {
        connector: CONNECTOR_NAME,
        brokerOrderCapability: cap,
        brokerCanPlaceOrders: cap === 'live-capable',
        tradeMode: mode,
        liveOrdersPossible: possible,
        liveOrdersNote: possible
          ? `${CONNECTOR_NAME} can place orders and TRADE_MODE=live — orders CAN reach the broker.`
          : cap !== 'live-capable'
            ? `The ${CONNECTOR_NAME} connector's placeOrder ${cap === 'none' ? 'is absent' : 'throws'} — no order can reach a broker regardless of TRADE_MODE.`
            : `${CONNECTOR_NAME} can place orders, but TRADE_MODE=${mode} — orders are not sent.`,
      };
    })(),
    ledger: slippageLedger.status(),
    rejectedConfigValues: cfg._rejected,
    // Knobs that are individually valid and jointly wrong — surfaced here
    // rather than left for someone to notice from a fill that never happened.
    configWarnings: ['STRANGLE', 'GAMMA_BLAST', 'BOUNCE', 'TREND_RIDE', 'AFTERNOON']
      .map(s => ({ strategy: s, warnings: execConfig.get(s)._warnings }))
      .filter(x => x.warnings.length),
  });
});

/* The one ledger in this repository that stores a shown probability beside the
 * outcome it predicted. The result is named after it in the payload on purpose:
 * this measures the AI-agents signal, not every number the platform displays.
 *
 * `outcomeOf` states the assumption out loud rather than burying it. The ledger's
 * `probability` is a directional-impact estimate; `pnl` is what that estimate AND
 * the +40%/-20% exit rule produced together. Scoring one against the other is a
 * modelling choice, and it is the caller's to declare. */
let _calibCache = { at: 0, val: null };
function _calibrationStatus() {
  if (_calibCache.val && Date.now() - _calibCache.at < 60_000) return _calibCache.val;
  /* require('path') inline, the way the rest of this file does it. There is no
   * module-level `path` binding here — the bare `path.join` that used to be on
   * this line threw a ReferenceError on every /api/readiness call, and the page
   * showed a 500 rather than its blockers. */
  const val = calibrateFile(require('path').join(__dirname, 'data', 'ai-agents-trades.json'), {
    predictedOf: (x) => x.probability,
    outcomeOf: (x) => (x.exitAt != null && Number.isFinite(Number(x.pnl))) ? Number(x.pnl) > 0 : null,
  });
  _calibCache = { at: Date.now(), val };
  return val;
}

/* ── the credential probe, cached ────────────────────────────────────────────
 *
 * `/api/readiness` is loaded every time the page opens, so it must not spend a
 * network request per view. But a credential that is PRESENT and DEAD is exactly
 * the runtime blocker this page exists to surface: measured 2026-09-08,
 * `ANTHROPIC_API_KEY` was set, `aiAvailable()` reported `reason: null`, and every
 * call returned HTTP 401. Nothing anywhere would have said so.
 *
 * So: probe in the BACKGROUND, at most once per TTL, and report NOT_PROBED until
 * one has completed. NOT_PROBED is never "ready" — an unmeasured credential is
 * unmeasured, which is the same discipline the lanes and the gates already use. */
const _CRED_TTL_MS = 10 * 60 * 1000;
let _credProbe = { at: 0, rows: null, running: false };

function _credentialsCached() {
  const age = Date.now() - _credProbe.at;
  if (!_credProbe.running && (age > _CRED_TTL_MS || !_credProbe.rows)) {
    _credProbe.running = true;
    /* Deliberately not awaited. A slow or hanging probe must never delay the
       readiness response — the page would then look broken because a third-party
       API was slow, which is a different fault from the one it is reporting. */
    require('./preflight-credentials').run()
      .then((rows) => { _credProbe = { at: Date.now(), rows, running: false }; })
      .catch((e) => { _credProbe = { at: Date.now(), rows: null, running: false, error: e.message }; });
  }
  return _credProbe;
}

/* One sentence about the model, from a real request rather than a string check. */
function _modelHealth() {
  const base = require('./claude-ai').aiAvailable();
  const c = _credentialsCached();
  const ai = (c.rows || []).find((r) => /Anthropic/.test(r.name)) || null;
  if (!ai) {
    return { ...base, probed: false, state: 'NOT_PROBED',
             note: 'no real request has been made yet in this process. `keyPresent` is a string '
                 + 'check and says nothing about whether the key works. A probe runs in the '
                 + 'background; reload shortly, or run `npm run preflight:creds`.' };
  }
  return { ...base, probed: true, state: ai.status,
           works: ai.status === 'READY',
           note: ai.status === 'READY'
             ? 'a real request to the Anthropic API succeeded'
             : `${ai.detail} Until this is fixed every agent reads UNAVAILABLE.` };
}

function _readinessSnapshot() {
  const _calib = _calibrationStatus();
  const mode = process.env.TRADE_MODE || 'paper';
  const genericLive = livePermission('ALLOW_LIVE');
  const optionsLive = livePermission('OPTIONS_ALLOW_LIVE');
  const amiLive = livePermission('AMIBROKER_ALLOW_LIVE');
  const cap = CONNECTOR_ORDER_CAPABILITY;
  const hb = typeof _heartbeat !== 'undefined'
    ? _heartbeat.status(EXPECTED_COMPONENTS)
    : { ok: false, components: [], reason: 'heartbeat module not initialised' };
  const reconcileHb = (hb.components || []).find((c) => c.name === 'reconcile') || null;
  const recon = typeof _lastReconcile !== 'undefined'
    ? reconciliation.verdict(_lastReconcile, reconcileHb)
    : { verdict: 'UNAVAILABLE', blocking: true, reason: 'reconciliation not initialised' };

  const checks = [
    {
      id: 'broker-place-order',
      area: 'real_trade',
      label: 'Broker order path',
      status: cap === 'live-capable' ? 'blocked_by_policy' : 'blocked',
      blocking: true,
      evidence: cap,
      detail: cap === 'live-capable'
        ? 'Connector can place orders, but live enablement still depends on safety gates.'
        : `Connector placeOrder is ${cap}; no broker order can be sent.`,
    },
    {
      id: 'trade-mode',
      area: 'real_trade',
      label: 'TRADE_MODE',
      status: mode === 'live' ? 'armed_key_1' : 'paper',
      blocking: mode !== 'live',
      evidence: mode,
      detail: mode === 'live' ? 'Capability key is live.' : 'Platform is intentionally in paper mode.',
    },
    {
      id: 'generic-live-key',
      area: 'real_trade',
      label: 'Generic ALLOW_LIVE',
      status: genericLive.granted ? 'granted' : 'blocked',
      blocking: !genericLive.granted,
      evidence: genericLive.reason,
      detail: 'Second key for generic Node execution paths.',
    },
    {
      id: 'options-live-key',
      area: 'real_trade',
      label: 'Options ALLOW_LIVE',
      status: optionsLive.granted ? 'granted' : 'blocked',
      blocking: !optionsLive.granted,
      evidence: optionsLive.reason,
      detail: 'Dedicated second key for options live paths; default false.',
    },
    {
      id: 'amibroker-live-key',
      area: 'real_trade',
      label: 'AmiBroker ALLOW_LIVE',
      status: amiLive.granted ? 'granted' : 'blocked',
      blocking: !amiLive.granted,
      evidence: amiLive.reason,
      detail: 'Dedicated second key for AmiBroker bridge.',
    },
    {
      id: 'heartbeat',
      area: 'real_trade',
      label: 'Heartbeat',
      status: hb.ok ? 'ready' : 'blocked',
      blocking: !hb.ok,
      evidence: hb.ok ? 'all expected components fresh' : (hb.reason || 'one or more expected components stale/missing'),
      detail: 'Server, warehouse capture, and reconciliation must report alive.',
    },
    {
      id: 'reconciliation',
      area: 'real_trade',
      label: 'Broker reconciliation',
      status: recon.verdict || 'UNAVAILABLE',
      blocking: recon.blocking !== false,
      evidence: recon.reason || recon.operatorAction || '',
      operatorAction: recon.operatorAction || null,
      detail: 'Internal open book and broker positions must agree before live entries.',
    },
    {
      id: 'calibration',
      area: 'recommendation',
      label: 'Recommendation calibration',
      /* This used to be status:'blocked' with a fixed sentence, on a page whose own
       * subtitle promises "runtime blockers, not intention". A constant reads the
       * same whether the evidence is missing, thin or damning, so it could never
       * stop being true. It is measured now — and UNEVALUABLE is kept distinct from
       * BLOCKED, because only one of the two is fixed by collecting more outcomes. */
      status: _calib.verdict === 'PASS' ? 'ready'
            : _calib.verdict === 'BLOCKED' ? 'blocked' : 'UNEVALUABLE',
      blocking: _calib.verdict !== 'PASS',
      evidence: _calib.reason,
      detail: 'Product outputs stay research/paper-only until probability calibration exists.',
      measured: {
        n: _calib.n,
        brier: _calib.brier === null ? null : +_calib.brier.toFixed(4),
        coinFlip: 0.25,
        gate: _calib.gate,
        bins: (_calib.bins || []).filter((b) => b.n > 0).map((b) => ({
          range: `${(b.lo * 100).toFixed(0)}-${(b.hi * 100).toFixed(0)}%`,
          n: b.n,
          evaluable: b.evaluable,
          predicted: b.predicted === null ? null : +(b.predicted * 100).toFixed(1),
          observed: b.observed === null ? null : +(b.observed * 100).toFixed(1),
          gapPts: b.gapPts === null ? null : +b.gapPts.toFixed(1),
        })),
      },
    },
    /* ── added 2026-09-08: three runtime blockers this page could not see ──
       All three are about the AGENT signals (docs/117-121), not about orders.
       They sit in `recommendation` because that is what they gate: whether
       anything this system writes may be presented as a recommendation. */
    (() => {
      const c = _credentialsCached();
      const ai = (c.rows || []).find((r) => /Anthropic/.test(r.name)) || null;
      if (!ai) {
        return {
          id: 'model-credential', area: 'recommendation', label: 'Model credential',
          status: 'NOT_PROBED', blocking: true,
          evidence: c.error ? `probe failed: ${c.error}` : 'no probe has completed yet',
          detail: 'The Anthropic key has not been checked against the API in this process. '
                + 'NOT_PROBED is not READY — an unmeasured credential is unmeasured. A probe runs '
                + 'in the background; reload in a moment, or run `npm run preflight:creds`.',
        };
      }
      return {
        id: 'model-credential', area: 'recommendation', label: 'Model credential',
        status: ai.status === 'READY' ? 'ready' : ai.status,
        blocking: ai.status !== 'READY',
        evidence: `${ai.status}${ai.shape ? ' · ' + ai.shape : ''}`,
        detail: ai.status === 'READY'
          ? 'A real request to the Anthropic API succeeded, so the ten F&O agents can answer.'
          : ai.status === 'ABSENT'
            /* NOT CONFIGURED IS A CHOICE, NOT A FAULT. 2026-09-14: the operator uses Claude
               through a subscription and has no Anthropic API key. Those are separate
               products, and a subscription cannot be called by this server. Saying
               "until this is fixed" sends that operator hunting for a fault they do not
               have. The row still blocks — model-written recommendations genuinely cannot
               exist without a key — only the description changes. */
            ? `${ai.detail}. The nine model-written F&O agents are OFF and report UNAVAILABLE; the `
              + 'computed agent still runs. A Claude subscription is not an API key: this server can '
              + 'only call the model with a key from console.anthropic.com, billed separately.'
            : `${ai.detail} Until this is fixed every agent reads UNAVAILABLE — and a bad key, a `
              + 'timeout and a disabled integration are deliberately indistinguishable to a reader, '
              + 'so nothing else would point at the cause. If there is no API key at all — a Claude '
              + 'subscription is not one — set CLAUDE_AI_ENABLED=false so this reads as not configured.',
      };
    })(),
    (() => {
      let rep;
      try { rep = require('./fo-calibration').report(); }
      catch (e) { rep = { status: 'UNREADABLE', error: e.message, scored: null, minResolved: null }; }
      return {
        id: 'forecast-calibration', area: 'recommendation', label: 'Forecast calibration',
        status: rep.status === 'CALIBRATED' ? 'ready' : rep.status,
        blocking: rep.status !== 'CALIBRATED',
        evidence: rep.status === 'UNREADABLE' ? `ledger unreadable: ${rep.error}`
          : `${rep.scored} of a minimum ${rep.minResolved} forecasts scored`,
        detail: 'Every likelihood an agent states is recorded with its scenario and anchor price, '
              + 'then resolved HIT / MISS / UNRESOLVABLE against real prices. Below the minimum no '
              + 'hit rate is published, because a percentage from a handful of cases is theatre. '
              + 'Until this passes, every number an agent states is an UNSCORED FORECAST.',
      };
    })(),
    (() => {
      let sum, cov = null;
      try { sum = (_foLast && _foLast.laneSummary) || require('./fo-lanes').laneSummary(); }
      catch (e) { sum = null; }
      try { cov = (_foLast && _foLast.coverage) || null; } catch (e) { cov = null; }
      const blind = sum ? sum.partial + sum.noSource : null;
      return {
        id: 'fo-source-coverage', area: 'recommendation', label: 'Catalyst source coverage',
        status: sum === null ? 'UNEVALUABLE' : (blind === 0 ? 'ready' : 'partial'),
        blocking: sum === null || blind > 0,
        evidence: sum === null ? 'lane definitions unavailable'
          : `${sum.live} of ${sum.total} lanes have a primary source${sum.computed ? ' answering at the last scan' : ' (declared, not yet evaluated)'}`
            + (cov ? ` · ${cov.pct}% of the F&O universe is visible` : ' · coverage not measured this run'),
        /* "every source is Tier B media" was printed here until 2026-09-17 — false
           since the NSE, SEBI, RBI, deals and openFDA feeds were wired. */
        detail: sum === null ? 'The ten monitoring lanes could not be loaded.'
          : `${blind} of ${sum.total} lanes are PARTIAL or NO_SOURCE (${[...sum.byStatus.PARTIAL, ...sum.byStatus.NO_SOURCE].join(', ') || 'none'}). `
            + 'A quiet PARTIAL or NO_SOURCE lane means "I cannot look", never "nothing happened" — so a '
            + 'silent run is not evidence of a quiet market. See docs/168 for what each lane reads.',
      };
    })(),
    {
      id: 'compliance',
      area: 'recommendation',
      label: 'India IA/RA compliance',
      status: 'blocked',
      blocking: true,
      evidence: 'SEBI IA/RA review required before personalized/public buy-sell recommendations.',
      detail: 'Use research context language until registration, disclosures, suitability, and audit controls are approved.',
    },
  ];

  const blockers = checks.filter((c) => c.blocking);
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    mode,
    connector: CONNECTOR_NAME,
    brokerOrderCapability: cap,
    realTradeStatus: blockers.some((c) => c.area === 'real_trade') ? 'BLOCKED' : 'READY_FOR_MANUAL_TEST',
    recommendationStatus: blockers.some((c) => c.area === 'recommendation') ? 'RESEARCH_ONLY' : 'READY_FOR_REVIEW',
    overall: blockers.length ? 'NOT_READY' : 'READY_FOR_REVIEW',
    checks,
    blockers: blockers.map((c) => c.id),
    nextActions: [
      /* A cause the broker NAMED goes first. Measured 2026-09-14: reconciliation was
         UNAVAILABLE because Upstox refuses every account API from an unregistered IP,
         and this list showed only static advice — the one actionable fix was buried
         in the evidence string of one row. A generic "open the broker app" is not
         promoted; only a specific instruction earns the top line. */
      ...((recon.operatorAction && !/cannot tell you anything/.test(recon.operatorAction))
        ? [`Reconciliation: ${recon.operatorAction}`] : []),
      'Keep broker order placement disabled until position truth, reconciliation, heartbeat, and two-key checks pass.',
      'Use Research Signal / Market Context wording instead of recommendations.',
      'Persist shown confidence/probability with outcomes before publishing calibrated probabilities.',
      'Run `npm run preflight:creds` — presence is not readiness, and a present-but-dead key reads '
        + 'as a working one everywhere except in a real request.',
      'Let forecasts resolve before quoting any hit rate. Nothing is calibrated yet.',
    ],
  };
}

app.get('/api/readiness', (_req, res) => res.json(_readinessSnapshot()));

/* Dry-run one order through the whole path — gate, slice, ladder — WITHOUT
   sending anything, so the thresholds can be tuned against the real book
   before any engine is switched on. */
app.post('/api/execution/dry-run', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.instrument || b.strike === undefined || !b.optionType) {
      return res.status(400).json({ ok: false, error: 'need instrument, strike, optionType' });
    }
    const meta = getInstrumentMeta(b.instrument);
    const snap = await _buildOptionSnapshot(b.instrument);
    const rec = await executionEngine.execute({
      strategy: b.strategy || null,
      instrument: b.instrument, strike: Number(b.strike), optionType: b.optionType,
      side: b.side || 'BUY', quantity: Number(b.quantity) || meta.lotSize,
      tick: 0.05, atmStrike: snap.atmStrike, strikeStep: meta.step,
      paper: true, reason: 'dry-run',
    });
    res.json({ ok: true, record: rec });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/execution/slippage', (req, res) => {
  try {
    res.json(slippageLedger.report({
      strategy: req.query.strategy || undefined,
      instrument: req.query.instrument || undefined,
      from: req.query.from || undefined,
      to: req.query.to || undefined,
      paper: req.query.paper === undefined ? undefined : /^(1|true|yes)$/i.test(String(req.query.paper)),
    }));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/execution/enable', (req, res) => {
  const enabled = !!(req.body || {}).enabled;
  _persistEngineOverride({ EXEC_ENGINE_ENABLED: enabled });
  res.json({ ok: true, enabled, paper: execConfig.get().EXEC_PAPER_MODE });
});

/* ── STOCK SEARCH — autocomplete over every listed Indian equity ──────────────
   Backs the dropdown in the Stock View box. 5,798 symbols across NSE and BSE,
   built from the broker's instrument master by scripts/build-stock-universe.js.

   Deliberately NOT the market-data vendor's search endpoint: measured on
   2026-07-30, "rel" returned no RELIANCE, "hdf" no HDFCBANK, "sun" no
   SUNPHARMA. It is US-biased and unusable here.

   No auth-sensitive data, no broker call, no rate limit to respect — this is an
   in-memory search over a local file, so it can answer on every keystroke. */
const stockUniverse = require('./stock-universe');
const watchlists = require('./watchlists');
const investingPro = require('./investing-pro');

app.get('/api/stock/search', (req, res) => {
  try {
    const q = String(req.query.q || '');
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const out = stockUniverse.search(q, limit);
    // A universe that was never built returns ok:false with the command to fix
    // it. Returning an empty list would say "no such stock in India", which is a
    // different and false claim.
    res.status(out.ok ? 200 : 503).json(out);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/stock/universe/status', (req, res) => res.json({ ok: true, ...stockUniverse.status() }));

/* ==================== NAMED STOCK WATCHLISTS ====================
 *
 * Note the name: /api/watchlists, plural. /api/watchlist (singular) already
 * exists and is an option-chain strike view for a single instrument — a
 * different thing entirely. Two routes one character apart is not ideal, but
 * renaming the older one would break the pages that call it, and a rename is a
 * worse trade than a comment.
 *
 * Symbols are checked against the stock universe. `bySymbol` is wrapped in a
 * `.has()` so it satisfies the same interface the module's tests use with a Set.
 *
 * The four mutating routes below are NOT on the route-guard allowlist, so the
 * guard gates them automatically — gate by shape, not by hand. That was a choice
 * against convenience: an exemption would have let a phone edit watchlists while
 * CONTROL_TOKEN is blank, and widening what is reachable without a credential to
 * save a click is the trade that leaves a hole nobody remembers making. From the
 * browser on this machine the calls are loopback and pass.
 */
const _knownSymbols = { has: (s) => !!stockUniverse.bySymbol(s) };

/** Send a refusal as 400 with its reason, or the store as 200. */
function _wlReply(res, result) {
  if (result.ok) return res.json({ ok: true, lists: result.store.lists });
  /* A corrupt store is not the caller's fault and is not fixed by retrying, so it
   * is a 500 with an operator action — not a 400 that reads as "bad input". */
  return res.status(result.corrupt ? 500 : 400).json({ ok: false, reason: result.reason });
}

/* ── STOCK RESEARCH AGENTS — user-authored lenses over the deep report ────────
 *
 * The operator writes an agent: a name, a question in their own words, and which
 * slices of the report it may see. Each one returns a verdict for a stock.
 *
 * EVERY MUTATING ROUTE HERE IS GATED, and not because each says so. They are
 * registered AFTER installRouteGuard (server.js:298), which wraps every mutating
 * route it did not exempt. Sixty routes are gated that way. Writing `control()`
 * on each is not how gating works in this file, and believing otherwise is how
 * docs/113 section 4 came to report 57 routes as open when 4 of the ones it named
 * return 401.
 *
 * THE RUN ROUTE IS MUTATING ON PURPOSE. It changes no state, so GET would be
 * defensible — but it spends money at a third party, once per enabled agent per
 * call. An unauthenticated caller should not be able to run up a bill, so it is a
 * POST and therefore behind the guard.
 */
const stockAgents = require('./stock-agents');

const _saReply = (res, r) => {
  if (r && r.ok) return res.json({ ok: true, agent: r.agent || null });
  return res.status(400).json({ ok: false, error: (r && r.reason) || 'refused' });
};

/* A store that cannot be read is NOT an empty store. load() throws on an
   unreadable or wrongly-shaped file rather than returning {}, so the route
   answers 500 with the reason instead of showing the operator zero agents and
   inviting them to write their questions again. */
const _saGuard = (res, fn) => {
  try { return fn(); }
  catch (e) {
    const unreadable = e.code === 'STORE_UNREADABLE' || e.code === 'STORE_SHAPE';
    return res.status(unreadable ? 500 : 400).json({
      ok: false, error: e.message,
      hint: unreadable ? 'the file is present but not readable — it is NOT empty. Nothing was overwritten.' : undefined,
    });
  }
};

/* Whether an alert would actually arrive, in one sentence rather than two
   booleans a reader has to combine. Never returns the token or the chat id. */
/* ── TASK 1 OF THE MONITORING DESIGN — the F&O gate, hourly ──────────────────
 *
 * docs/116 researched the ten-task design and found Task 1 mostly already built:
 * agents-engine has the event classes and the detector, news-engine has the feeds
 * and the scoring, stock-universe has the 210 F&O names. What was missing was the
 * gate every task in that document opens with, and a way to tell anyone.
 *
 * ONE task, not ten, deliberately. The recommendation in docs/116 §5 is to run a
 * single lane for a week and count what it sends, because ten hourly routines is
 * 240 sessions a day and nobody has measured the false-positive rate of even one.
 *
 * NO NEW TIMER. Folded into the existing 60-second reconcile tick with a counter,
 * because test/capture-live.test.js ratchets timer counts and because a system
 * with fourteen independent clocks is one nobody can reason about.
 */
const foMonitor = require('./fo-monitor');
const propicksTrack = require('./propicks-track');
const { dataPath } = require('./data-paths');
const foLanes = require('./fo-lanes');
const foAnalyst = require('./fo-analyst');
const foAgents = require('./fo-agents');
const foStock = require('./fo-stockdata');
/* docs/158: the master prompt's clock/number rules, applied without a model. */
const foSpec = require('./fo-spec');
/* docs/158 FINAL EXECUTIVE SUMMARY: the nine lines, from what the scan measured. */
const foBrief = require('./fo-brief');
const foCalibration = require('./fo-calibration');

/* Per-stock quotes, 60s TTL. The scan runs on the same tick, so without this the
   same three symbols are fetched from Yahoo every minute all session. */
const _foQuoteCache = new Map();

/* One reading per candidate, not one per tick. A candidate survives for hours;
   the scan runs every 60 seconds. Bounded and expired inside `readTop`. */
const _foReadCache = new Map();
let _foUniverse = null;
let _foLast = { at: null, ran: 0, candidates: [], rejected: null, coverage: null, sent: [], eventsSeen: 0 };
let _foTick = 0;

/* Hourly, and only during the hours a catalyst can be acted on. The design says
   24x7; this says market hours plus the two around them, because an alert nobody
   can trade on at 03:00 is a notification that trains the operator to ignore the
   channel. That is a deliberate departure and it is the kind that should be
   argued rather than assumed. */
const FO_SCAN_EVERY_TICKS = Number(process.env.FO_SCAN_EVERY_TICKS) || 60;   // 60 x 60s = hourly

/* ── THE RESOLVER ────────────────────────────────────────────────────────────
 *
 * `fo-calibration.record()` was wired on 2026-09-08. `resolve()` was written the
 * same day and **nothing called it**, which was a defect in the argument rather
 * than in the code: docs/120 §0 claims the likelihood is legitimate BECAUSE it can
 * be shown to be wrong, and a forecast that is never scored is never shown to be
 * anything. Falsifiable in principle and never falsified in practice is exactly
 * the number the design forbids, one level up.
 *
 * Two properties, both load-bearing:
 *
 *   - It fetches NOTHING unless something is actually due. The scan runs every 60
 *     seconds; a resolver that priced every open forecast on every tick would cost
 *     more than the readings it is scoring.
 *   - It resolves against a LIVE price at the moment it runs, which may be later
 *     than the horizon — the scan only runs 08:00-17:00 IST, so an INTRADAY
 *     forecast made at 15:00 is scored the next morning. `resolvedAt` records when
 *     that happened, so the lag is visible rather than assumed away. */
let _foResolveLast = { at: null, resolved: 0, hit: 0, miss: 0, unresolvable: 0, pending: null, error: null };

async function _resolveForecasts() {
  try {
    const st = foCalibration.load();
    if (!st.readable) {
      _foResolveLast = { ..._foResolveLast, at: new Date().toISOString(),
                         error: `ledger unreadable: ${st.error}` };
      return;
    }
    const now = Date.now();
    const due = st.rows.filter((r) => !r.resolution && new Date(r.resolveAfter).getTime() <= now);
    if (!due.length) {
      /* Nothing to price. Recorded so a reader can tell "nothing was due" from
         "the resolver never ran" — the same distinction the lanes draw. */
      _foResolveLast = { ..._foResolveLast, at: new Date().toISOString(), resolved: 0,
                         pending: st.rows.filter((r) => !r.resolution).length, error: null };
      return;
    }

    const syms = [...new Set(due.map((r) => r.symbol))];
    const { quotes, error } = await foStock.quotes(syms, { cache: _foQuoteCache });
    /* A symbol with no quote is NOT skipped — it is passed as absent, and
       `resolve()` marks it UNRESOLVABLE with its own reason. Skipping it would
       leave it pending forever, which flatters the ledger by keeping the failures
       out of the denominator. */
    const priceBySymbol = {};
    for (const sym of syms) {
      const q = quotes.get(sym);
      priceBySymbol[sym] = q ? q.price : null;
    }

    const out = foCalibration.resolve(priceBySymbol, {});
    _foResolveLast = { at: new Date().toISOString(), ...out, quoteError: error || null };
    if (out.resolved || out.unresolvable) {
      console.log(`[fo-calibration] resolved ${out.resolved} (${out.hit} hit, ${out.miss} miss), `
        + `${out.unresolvable} unresolvable, ${out.pending} still pending. `
        + `${foCalibration.report().status}.`);
    }
  } catch (e) {
    _foResolveLast = { ..._foResolveLast, at: new Date().toISOString(), error: e.message };
    console.error(`[fo-calibration] resolve failed: ${e.message}`);
  }
}

async function _foScan({ force = false } = {}) {
  try {
    if (!_foUniverse) _foUniverse = foMonitor.loadUniverse();
    const sess = getMarketSession();
    if (!force && !(sess.istHour >= 8 && sess.istHour <= 17)) return;

    const items = (newsEngine && newsEngine.items) || [];
    const { detectDealEvents, EVENT_TYPES } = require('./agents-engine');

    /* A lane referencing an event class the detector no longer has would match
       nothing, silently, forever. Checked every run rather than assumed. */
    const typeCheck = foLanes.assertLaneTypes(EVENT_TYPES);
    if (!typeCheck.ok) {
      console.error(`[fo-monitor] LANE MISMATCH — ${typeCheck.unknown.join(', ')} `
        + 'reference event classes the detector does not have. Those lanes can never fire.');
    }

    /* THE FIRST PRIMARY SOURCE, ALONGSIDE THE HEADLINES — NOT INSTEAD OF THEM.
     *
     * Until 2026-09-11 every lane read only Tier-B media: 21,820 items over 60
     * days from five outlets. Lane 1 named the cost itself — "a large order
     * reported nowhere in the media is invisible."
     *
     * Exchange filings are added as a SECOND stream, and the two are unioned
     * rather than one replacing the other. Media is faster and wider; filings are
     * authoritative and correctly attributed. Dropping either would trade one
     * blindness for another.
     *
     * The filings do NOT go through `detectDealEvents`. A headline needs its class
     * inferred from keywords; a filing states its class, and the exchange also
     * states WHO filed it — so the two largest error sources in the media path,
     * classification and attribution, simply do not arise. Categories with no
     * decision yet produce no events and are counted in `_foFilings.status()`.
     *
     * A filing fetch that FAILS must not look like a quiet day: `ok:false` is
     * carried into the scan result, never flattened into an empty list. */
    let filingEvents = [];
    let filingsState = { ok: false, reason: 'NOT_CALLED', count: 0 };
    try {
      const f = await _nseAnn.fetch();
      /* The RSS day-feed beside the 20-row API. A failure on EITHER is carried
         as its own state; neither is allowed to look like a quiet exchange. */
      let rss = { ok: false, reason: 'NOT_CALLED', rows: [] };
      try { rss = await _nseRss.fetch(); } catch (e) { rss = { ok: false, reason: 'THREW', detail: e.message, rows: [] }; }
      const seen = new Set();
      const union = [];
      for (const row of [...(f.ok ? f.rows : []), ...(rss.ok ? _nseRss.foRows() : [])]) {
        if (!row || !row.symbol) continue;
        const k = `${row.symbol}|${row.at}|${String(row.category || '').trim()}`;
        if (seen.has(k)) continue;
        seen.add(k); union.push(row);
      }
      filingsState = { ok: f.ok || rss.ok,
        api: { ok: f.ok, reason: f.reason, count: f.rows.length, at: f.at, cached: !!f.cached },
        rss: { ok: rss.ok, reason: rss.reason || null, count: rss.ok ? rss.rows.length : 0, fo: rss.ok ? _nseRss.foRows().length : 0, cached: !!rss.cached },
        count: union.length, unioned: true };
      if (union.length) filingEvents = _foFilings.toEvents(union, { now: Date.now() });
    } catch (e) {
      filingsState = { ok: false, reason: 'THREW', detail: e.message, count: 0 };
      console.warn(`[fo-monitor] exchange filings unavailable: ${e.message}`);
    }

    /* Lanes 1-8: detection. Each carries its own source status, so a quiet lane
       is readable as "cannot look" rather than "nothing happened". */
    const detectionLanes = foLanes.LANES.filter((l) => !l.confirmLane && !l.commanderLane);
    /* The four primary feeds, unioned the same way. Only rows with a stated or
       whole-name-matched F&O symbol become SYMBOL events; the rest are counted in
       `_foLastFeeds.unattributed` so the gap stays visible. RBI directions and
       SEBI press releases become SECTOR events for lane 6 (docs/168) — market
       operations among them are counted in `macroSkipped`, not sent. */
    let feedEvents = [];
    const got = {};
    try {
      for (const [k, f] of Object.entries(_foFeeds)) {
        const r = await f.fetch();
        got[k] = { ok: r.ok, reason: r.reason, rows: r.rows.length, cached: !!r.cached };
        got[k].data = r.ok ? r.rows : [];
      }
      const conv = _pf.toEvents({ sebi: got.sebi.data, rbi: got.rbi.data, deals: got.deals.data, fda: got.fda.data }, _foUniverse.map, { now: Date.now() });
      const fresh = _foSeen.mark(conv.events.map((e) => e.id));
      feedEvents = [...conv.events, ...conv.macro];
      for (const k of Object.keys(got)) delete got[k].data;
      _foLastFeeds = { at: new Date().toISOString(), fetched: got, events: conv.events.length, newIds: fresh.length,
                       macro: conv.macro.length, macroSkipped: conv.macroSkipped,
                       unattributed: conv.unattributed, rbi: conv.rbi, noTime: conv.noTime, seen: _foSeen.status() };
    } catch (e) {
      _foLastFeeds = { ..._foLastFeeds, at: new Date().toISOString(), error: e.message };
      console.warn(`[fo-monitor] primary feeds failed: ${e.message}`);
    }

    /* Lane 7's primary sources (Fed/ECB/BoE/EIA releases that name a channel)
       and lane 4's (media headlines naming a broker action). Both are built in
       their own modules and bound to their lane by `laneHint`. */
    let worldEvents = { events: [], skipped: {} };
    try { worldEvents = _world.events(); } catch (e) { console.warn(`[fo-monitor] world events failed: ${e.message}`); }
    let brokerEvents = [];
    try { brokerEvents = foRules.brokerageEvents(items, { now: Date.now() }); } catch (e) { console.warn(`[fo-monitor] brokerage events failed: ${e.message}`); }
    feedEvents = [...feedEvents, ...worldEvents.events, ...brokerEvents];
    _foLastFeeds = { ..._foLastFeeds, world: { events: worldEvents.events.length, skipped: worldEvents.skipped },
                     brokerage: brokerEvents.length };

    /* EACH LANE'S STATUS, FROM ITS SOURCES' HEALTH THIS SCAN (docs/168).
       Until 2026-09-17 the statuses were typed on 2026-09-11 and the page said
       "missing: SEBI orders" about a SEBI feed answering every scan. A source is
       OK here when THIS scan's fetch answered (a cached answer inside its own gap
       counts — it is the latest good one), not when it once worked. */
    const nowMs = Date.now();
    const feedOk = (k) => got[k] ? { ok: !!got[k].ok, reason: got[k].ok ? null : (got[k].reason || 'failed') } : { ok: false, reason: 'not fetched this scan' };
    const mediaRows = (newsEngine.silence(nowMs).sources || []);
    const mediaLive = mediaRows.filter((s) => s.lastOkAt && nowMs - Date.parse(s.lastOkAt) < 20 * 60e3);
    const worldHealth = _world.health(nowMs);
    const laneHealth = {
      media: { ok: mediaLive.length > 0,
               reason: mediaLive.length ? null : `no media source fetched OK in the last 20 min (${mediaRows.length} configured)` },
      nseFilings: { ok: !!filingsState.ok, reason: filingsState.ok ? null : `API ${filingsState.api ? filingsState.api.reason : filingsState.reason}; RSS ${filingsState.rss ? filingsState.rss.reason : 'n/a'}` },
      sebi: feedOk('sebi'), rbi: feedOk('rbi'), nseDeals: feedOk('deals'), fdaRecalls: feedOk('fda'),
      centralBanks: worldHealth.centralBanks, energy: worldHealth.energy, fred: worldHealth.fred,
    };
    const laneStatus = Object.fromEntries(foLanes.LANES.map((l) => [l.id, foLanes.laneStatusNow(l, laneHealth)]));
    const ruleCtx = { world: _world.snapshot() };

    const detectBoth = (list, o) => [...detectDealEvents(list, o), ...filingEvents, ...feedEvents];
    const results = detectionLanes.map((l) =>
      foMonitor.runLane(l, items, detectBoth, _foUniverse.map,
        { now: Date.now(), status: laneStatus[l.id].status, missingNow: laneStatus[l.id].missingNow, ruleCtx }));
    /* EVERY F&O-attributed event, BEFORE the 8/10 threshold. Measured 2026-09-15:
       today's news produced 29 F&O events (15 symbols) and the lanes' minScore of
       8 passed 0 of them — the day's top score was 6.5. The stock-moment detector
       asks "is there a catalyst for this symbol", not "did it clear the alert
       bar", so it is given this list, gated for F&O eligibility only. */
    try {
      const all = foMonitor.scan(items, detectBoth, _foUniverse.map, { now: Date.now(), minScore: 0 });
      _foLastEvents = all.candidates;
    } catch (e) { console.warn(`[fo-monitor] pre-threshold event list failed: ${e.message}`); }
    _foLastFilings = { ...filingsState, events: filingEvents.length, mapping: _foFilings.status() };

    /* Lane 9: confirmation. Index-only here, and it says so per candidate. */
    const allCandidates = results.flatMap((r) => r.candidates || []);
    /* The index quotes, from the broker, the same way /api/... at :8149 gets them.
       An earlier draft of this read a `_lastIndexQuotes` variable that does not
       exist anywhere in this file — a plausible-looking name that would have made
       every confirmation silently UNEVALUABLE while appearing to be wired.
       `getIndexQuotes` returns { price, change, changePct, prevClose } keyed by
       instrument key, with changePct derived from the broker's own net_change. */
    const market = { index: {} };
    try {
      const metas = ['NIFTY', 'BANKNIFTY', 'SENSEX']
        /* INSTRUMENTS, not getMeta(): getMeta returns a curated trading-surface
           subset and does NOT carry underlyingKey. Checked rather than assumed —
           the first version of this line used getMeta and would have produced an
           empty key list and a permanently UNEVALUABLE lane 9 that looked wired. */
        .map((inst) => ({ inst, key: ((instrumentRegistry.INSTRUMENTS || {})[inst] || {}).underlyingKey }))
        .filter((m) => m.key);
      const quotes = await live.getIndexQuotes(metas.map((m) => m.key));
      for (const m of metas) {
        const row = quotes[m.key];
        if (row && Number.isFinite(Number(row.changePct))) {
          market.index[m.inst] = { changePct: Number(row.changePct) };
        }
      }
    } catch (e) {
      /* No quotes is not "no move". confirmLane returns UNEVALUABLE per row with
         its own reason, and that reason is the honest one. */
      console.warn(`[fo-monitor] index quotes unavailable (${e.message}) — confirmation will read UNEVALUABLE`);
    }
    /* Single-stock chains, for the candidates that actually reached lane 9 — not
       for the 210-symbol F&O universe. A catalyst run usually produces a handful
       of stocks, so this is naturally bounded; the cap is there for the day it is
       not, and the symbols it drops are named rather than silently missing. */
    const stockSyms = [...new Set(allCandidates.flatMap((c) => c.symbols || [])
      .filter((s) => !['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX'].includes(s)))];
    const CAP = 12;
    const take = stockSyms.slice(0, CAP);
    const skipped = stockSyms.slice(CAP);
    const stock = {};
    for (const s of take) {
      try { stock[s] = await _stockChain.get(s); }
      catch (e) { stock[s] = { ok: false, symbol: s, reason: 'THREW', detail: e.message }; }
    }
    if (skipped.length) {
      console.warn(`[fo-monitor] ${skipped.length} candidate symbol(s) past the per-scan chain cap `
        + `of ${CAP}: ${skipped.join(', ')} — they will read UNEVALUABLE, not NOT_CONFIRMED.`);
    }
    const confirm = foMonitor.confirmLane(allCandidates, market, { stock });

    try {
      const askBse = stockSyms.slice(0, BSE_PER_SCAN);
      const bySymbol = {}; let rowsN = 0;
      for (const s of askBse) {
        const r = await _bse.get(s);
        bySymbol[s] = { ok: r.ok, reason: r.reason, rows: r.rows.length, cached: !!r.cached,
                        latest: r.rows.slice(0, 3).map((x) => ({ at: x.at, category: x.category, title: x.title })) };
        rowsN += r.rows.length;
      }
      _foLastBse = { at: new Date().toISOString(), asked: askBse, skipped: stockSyms.slice(BSE_PER_SCAN), rows: rowsN, bySymbol };
    } catch (e) { _foLastBse = { ..._foLastBse, at: new Date().toISOString(), error: e.message }; }

    /* Lane 10: rank, and carry the field it ranked over. */
    const commander = foMonitor.commanderLane(results, { minScore: 8.5 });

    /* THE READING LAYER, and it routes.
       ──────────────────────────────────────────────────────────────────────────
       A single-stock catalyst and an index/sector catalyst confirm against
       DIFFERENT data, so one reader cannot serve both:

         stock candidate  -> fo-agents. The lane's own agent (one of nine, each
                             asking its own question) plus agent 10, clamped
                             against per-stock price and volume from Yahoo.
         index/sector     -> fo-analyst. Per-stock gates are meaningless for a
                             NIFTY-level catalyst; the index chain is the only
                             thing that can confirm it.

       Anything sent to a model here is at most the commander's top-2 — the whole
       point of having a commander is that a small number of things get the
       expensive treatment. `_foReadCache` and `_foQuoteCache` stop the same
       unchanged headline and the same three symbols being re-fetched every 60
       seconds for the rest of the session. */
    const lanesById = {};
    for (const l of foLanes.LANES) lanesById[l.id] = l;

    /* A lane renamed out from under an agent would starve it silently, forever. */
    const agentCheck = foAgents.assertAgentLanes(foLanes.LANES);
    if (!agentCheck.ok) {
      console.error(`[fo-monitor] AGENT MISMATCH — ${agentCheck.orphans.join(', ')} reference lanes `
        + 'that no longer exist. Those agents can never run.');
    }

    const isStock = (c) => (c.symbols || []).some((x) => !['NIFTY', 'BANKNIFTY', 'SENSEX'].includes(x));
    const stockTop = commander.top.filter(isStock);
    const indexTop = commander.top.filter((c) => !isStock(c));

    /* Per-stock price and volume. This is what turned the design's already-priced,
       contradiction and confirmation gates from UNEVALUABLE into evaluated. */
    const wantSyms = [...new Set(stockTop.flatMap((c) => c.symbols || []))];
    const qres = await foStock.quotes(wantSyms, { cache: _foQuoteCache });
    if (qres.error) {
      console.warn(`[fo-monitor] per-stock quotes unavailable (${qres.error}) — every gate will read `
        + 'UNEVALUABLE, which is a different claim from a gate that passed');
    }

    const agentRows = [];
    for (const c of stockTop) {
      const sym = (c.symbols || []).find((x) => qres.quotes.has(x)) || (c.symbols || [])[0];
      const quote = qres.quotes.get(sym) || null;
      /* The direction the gates are measured against comes from the DETECTOR's
         event class, not from a model — the gates must not be steered by the
         thing they exist to check. */
      const direction = /RESULT|ORDER|DEAL|CAPITAL|M&A/i.test(c.eventType || '') ? 'POSITIVE' : 'NEGATIVE';
      const gates = foStock.evaluate(sym, quote, direction);
      /* docs/158 rules that need no model: "MOVE ALREADY HAPPENED?", the 10:30
         recheck, and the prompt's ten-weight commander score computed over the
         parts this repository can evaluate — with the ceiling stated, so a 6.2
         is never mistaken for 6.2 out of 10 when the reachable maximum is 7. */
      const captured = foSpec.moveCaptured(quote, direction);
      const recheck = foSpec.openingRecheck(quote, direction, Date.now());
      const confirmRow = ((confirm && confirm.rows) || []).find((r) => r.id === c.id) || null;
      const specScore = foSpec.specScore({
        materiality: { v: c.score / 10, src: 'fo-monitor materiality (heuristic)' },
        freshness: { v: foSpec.freshnessValue(c.priority), src: `freshness priority ${c.priority ?? 'n/a'}` },
        sourceQuality: { v: c.tier === 'A1' ? 1 : 0.5, src: `tier ${c.tier || 'B'}` },
        unexpectedness: { v: null, src: 'not evaluable — needs a prior expectation to compare against' },
        financialImpact: { v: null, src: 'not evaluable — event value as % of market cap is not extracted from text' },
        priceConfirmation: { v: gates.contradiction.status === 'ALIGNED' ? 1 : gates.contradiction.status === 'NEUTRAL' ? 0.5
                              : gates.contradiction.status === 'CONTRADICTED' ? 0 : null, src: 'fo-stockdata contradiction gate (Yahoo quote)' },
        volumeConfirmation: { v: gates.confirmation.volumeRatio == null ? null : Math.min(1, gates.confirmation.volumeRatio / 1.5), src: 'volume vs 10-day average (Yahoo)' },
        futuresOi: { v: null, src: 'not evaluable — no per-stock futures OI in this repository' },
        optionsConfirmation: { v: !confirmRow || confirmRow.verdict === 'UNEVALUABLE' ? null : confirmRow.verdict === 'MOVING' ? 1 : 0, src: 'lane 9 stock option chain (Upstox)' },
        remainingMove: { v: null, src: 'not evaluable — needs a target or valuation model' },
      });

      for (const a of foAgents.agentsFor(c)) {
        const key = `${a.id}:${c.id}`;
        const hit = _foReadCache.get(key);
        let row;
        if (hit && Date.now() - hit.at < 14 * 3600 * 1000) {
          /* The reading is durable; the gates are not. Re-clamp rather than
             replay, so a stance refused a minute ago can be granted when the
             tape moves — and taken back when it fades. */
          const re = hit.row.reading ? foAgents.clampStance(hit.row.reading.stance, gates)
                                     : { stance: 'WAIT', clamped: false, reason: 'no reading to clamp' };
          row = { ...hit.row, cached: true, readAt: hit.row.at,
                  computed: { ...hit.row.computed, gates },
                  stance: re.stance, proposedStance: re.proposedStance || null,
                  clamped: re.clamped, stanceReason: re.reason, failedGates: re.failed || null };
        } else {
          row = { ...(await foAgents.runAgent(a, c, gates, { ruleCtx })), cached: false };
          /* Only a MODEL reading is cached: a rule reading costs nothing to redo, and
             caching one for 14 h would keep a model switched on later from reading. */
          if (!['UNAVAILABLE', 'RULE_READ', 'RULE_UNCLEAR'].includes(row.outcome)) _foReadCache.set(key, { at: Date.now(), row });
        }
        row.computed = { ...(row.computed || {}), captured, recheck, spec: specScore };
        agentRows.push(row);

        /* THE FORECAST IS RECORDED. A likelihood nobody ever scores is the
           unfalsifiable number the design forbids; recording it here is what
           makes it legitimate. Refusals are counted, not swallowed. */
        if (row.reading && row.reading.likelihood != null && quote) {
          const rec = foCalibration.record({
            id: row.id, agent: a.n, agentId: a.id, symbol: sym,
            likelihood: row.reading.likelihood, scenario: row.reading.scenario,
            direction: row.reading.direction, window: row.reading.window,
            invalidation: row.reading.invalidation, anchorPrice: quote.price,
          });
          row.forecastRecorded = rec.recorded;
          row.forecastRefusedBecause = rec.recorded ? null : rec.reason;
        }
      }
    }

    /* Index and sector catalysts keep the index-chain reader. */
    const analyst = await foAnalyst.readTop(indexTop, lanesById, confirm.rows,
      { cache: _foReadCache });

    const agents = {
      rows: agentRows,
      tally: agentRows.reduce((m, r) => { m[r.outcome] = (m[r.outcome] || 0) + 1; return m; }, {}),
      clampedToWait: agentRows.filter((r) => r.clamped).length,
      quotesMissing: qres.missing,
      quoteError: qres.error || null,
      calibration: foCalibration.report(),
    };

    /* DELIVERY: only the commander's top-2. Alerting every lane's candidates is
       how a monitoring channel becomes one nobody reads — the document's own
       warning, and the reason it has a commander at all. */
    const sent = [];
    for (const row of agentRows) {
      const c = commander.top.find((x) => x.id === row.id) || {};
      const g = (row.computed && row.computed.gates) || {};
      const r = row.reading;
      const tr = g.transmission || {};
      const body = [
        `${(row.symbols || []).join(', ')} — ${row.title}`,
        '',
        'MEASURED',
        `  score            ${c.score == null ? 'n/a' : c.score}/10 — ${c.basis || 'disclosed heuristic'}`,
        `  source tier      ${row.computed.tier} — media report, not a filing`,
        `  already priced   ${g.alreadyPriced ? g.alreadyPriced.status : 'not run'}`,
        `  contradiction    ${g.contradiction ? g.contradiction.status : 'not run'}`,
        `  confirmation     ${g.confirmation ? g.confirmation.status : 'not run'} (per-stock OI absent)`,
        `  index impact     ${tr.status === 'ESTIMATED' ? tr.impactPct.NIFTY + '% of NIFTY [ESTIMATED]' : tr.status || 'not run'}`,
        `  move captured    ${row.computed.captured ? row.computed.captured.status : 'not run'} (docs/158 "move already happened?", ${foSpec.MOVE_CAPTURED_PCT}% line)`,
        `  10:30 recheck    ${row.computed.recheck ? row.computed.recheck.status : 'not run'}`,
        `  spec score       ${row.computed.spec && row.computed.spec.score != null ? row.computed.spec.score + '/10, ceiling ' + row.computed.spec.maxReachable : 'n/a'} — ten prompt weights over evaluable parts`,
        '',
        `AGENT ${row.agent} — ${row.agentName}`,
        `  ${row.question}`,
      ];
      if (r) {
        body.push(
          `  answer           ${r.answer || '-'}`,
          `  direction        ${r.direction} · severity ${r.severity}`,
          `  what changed     ${r.whatChanged || '-'}`,
          `  window           ${r.window}`,
          `  scenario         ${r.scenario}`,
          `  likelihood       ${r.likelihood}/100 in THAT scenario [OPINION, UNCALIBRATED]`,
          `  invalidated if   ${r.invalidation}`,
          `  needs            ${r.missing || '-'}`);
      } else if (row.rule) {
        const rr = row.rule;
        body.push(
          `  RULE READING     ${rr.answer}   [RULE — fixed phrases, not a model; ${row.detail || ''}]`,
          `  decided by       ${(rr.matched || []).join(', ') || '-'}`,
          ...(rr.alsoMatched && rr.alsoMatched.length ? [`  also matched     ${rr.alsoMatched.map((x) => x.answer).join(', ')}`] : []),
          `  needs            ${(rr.missing || []).join('; ') || '-'}`,
          '  No direction, no stance, no likelihood: a rule answers the lane question only.');
      } else {
        body.push(`  ${row.outcome} — ${row.detail || 'no reading'}`,
                  '  This is NOT "nothing to report". No reading was obtained.');
      }
      body.push('', `STANCE  ${row.stance}`, `  ${row.stanceReason}`);
      if (row.clamped) body.push(`  (the model proposed ${row.proposedStance} and was overruled)`);
      if (row.url) body.push('', row.url);

      const sr = await alerter.send({
        id: `${row.agentId}:${row.id}`, kind: 'fo-catalyst',
        title: `${row.stance} · ${(row.symbols || []).join(', ')} — agent ${row.agent} ${row.agentId}`,
        body: body.join('\n'),
      });
      sent.push({ id: row.id, agent: row.agentId, stance: row.stance, outcome: row.outcome,
                  delivered: sr.delivered, reason: sr.reason || null });
    }
    for (const row of analyst.rows) {
      const c = commander.top.find((x) => x.id === row.id) || {};
      const r = await alerter.send({
        id: row.id, kind: 'fo-catalyst',
        /* The STANCE leads the title, because it is the only line a phone
           notification reliably shows, and WAIT is the honest common case. */
        title: `${row.stance} · ${(row.symbols || []).join(', ')} — ${c.eventType || 'CATALYST'}`,
        body: [
          foAnalyst.formatAlert(row),
          '',
          `lane ${c.laneN || '?'} ${c.lane || '?'} · field: `
            + `${commander.field.lanesWithRealSource}/${commander.field.lanesRun} lanes had a real source`,
          commander.field.blindLanes.length
            ? `blind this run: ${commander.field.blindLanes.join(', ')} — their silence is not evidence`
            : '',
        ].filter(Boolean).join('\n'),
      });
      sent.push({ id: row.id, stance: row.stance, outcome: row.outcome,
                  delivered: r.delivered, reason: r.reason || null });
    }

    /* Eligibility first, so the calendar and the filings matcher gate on today's
       set. A failed fetch keeps yesterday's snapshot and is reported as stale. */
    try {
      const er = await _foElig.fetch();
      if (er.ok) {
        const syms = _foElig.symbols();
        _calendar.universe = syms;
        _nseRss.match = require('./nse-filings-rss').buildMatcher(_foElig.universeRows(_foNames));
      } else console.warn(`[fo-eligibility] ${er.reason}: ${er.detail || ''} — using the snapshot of ${_foElig.status().day || 'never'}`);
    } catch (e) { console.warn(`[fo-eligibility] refresh threw: ${e.message}`); }

    /* The scheduled-catalyst calendar, on the same hourly scan — no new timer.
       A failure is recorded, never rendered as an empty calendar. */
    try {
      const c = await _calendar.refresh();
      _calendarLast = { at: c.at, ok: !!(c.bmOk && c.caOk), window: c.window,
                        meetings: c.meetings, exDates: c.actions,
                        reason: c.bmOk && c.caOk ? null : `boardMeetings=${c.bmReason || 'ok'} corporateActions=${c.caReason || 'ok'}` };
    } catch (e) {
      _calendarLast = { ..._calendarLast, at: new Date().toISOString(), ok: false, reason: `THREW: ${e.message}` };
      console.warn(`[catalyst-calendar] refresh failed: ${e.message}`);
    }

    /* Score whatever has come due. Folded into this tick rather than given a
       timer of its own — the timer count is ratcheted, and fourteen independent
       clocks is already more than anyone can reason about. */
    await _resolveForecasts();

    /* THE WATCH (docs/164 items 4-7). Deliberately AFTER _resolveForecasts():
       a meeting-day forecast registered last evening comes due at 15:45 IST, so
       resolving first means this tick's targets count it the same hour it was
       scored rather than an hour later. It owns no timer of its own.

       A failure here must not take the scan down: the scan's own results are
       already computed above, and losing them to an inbox write would be the
       tail wagging the dog. */
    try {
      _foLastWatch = await _foWatch.tick({
        calendar: _calendar,
        eligibility: _foElig.snapshot ? _foElig : null,
        latest: _soStore.latest,
        quotes: _soLastQuotes,
        /* The cached map is empty outside market hours, and the evening is the
           only time a meeting-day forecast can be registered. Only the handful
           of symbols with a meeting are ever asked for, through the same cache
           the sweep uses. */
        fetchQuotes: (syms) => foStock.quotes(syms, { cache: _soQuoteCache, ttlMs: 5 * 60e3 }),
        alerter,
      });
      const w = _foLastWatch;
      if (w.alerted.length || w.forecasted.length || w.changed.length || w.collector && w.collector.sent.length) {
        console.log(`[fo-watch] alerted ${w.alerted.length} · forecast ${w.forecasted.length} · changed ${w.changed.length}`
          + ` · iv ${w.iv.before.length}/${w.iv.after.length} · collector ${(w.collector && w.collector.sent.length) || 0}`);
      }
      if (w.errors.length) console.warn(`[fo-watch] ${w.errors.length} error(s): ${w.errors.join(' · ')}`);
    } catch (e) {
      _foLastWatch = { at: new Date().toISOString(), threw: e.message };
      console.warn(`[fo-watch] tick threw: ${e.message}`);
    }

    /* COVERAGE MEASURES CAPACITY, NOT THIS RUN'S LUCK.  (fixed 2026-09-18)
     *
     * Until now `detectable` was the set of symbols these 255 headlines happened
     * to name, so a quiet tape reported "blind to 185 of 210" — and the brief
     * printed "11.9% of the F&O universe is detectable" on a morning when the
     * alias table could in fact name almost all of them. That is the exact
     * confusion this file keeps warning about, inverted: it made silence look
     * like blindness.
     *
     * Capacity is what the alias table CAN attribute (news-engine's STOCKS,
     * curated rows plus the ones generated from the instrument master). What this
     * run actually named is reported beside it, and never as coverage. */
    const aliasCapacity = [...new Set((NEWS_ALIAS_TABLE || []).map((r) => String(r[0] || '').toUpperCase()).filter(Boolean))];
    const namedThisRun = [...new Set(items.flatMap((i) => i.stocks || []).map((x) => String(x).toUpperCase()))];
    const cov = foMonitor.coverage(_foUniverse.map, aliasCapacity);
    cov.namedThisRun = namedThisRun.filter((x) => _foUniverse.map.has(x) && _foUniverse.map.get(x).f === 1).length;
    cov.aliasRows = aliasCapacity.length;
    cov.note = 'detectable = F&O names the alias table can attribute (news-engine.js STOCKS). '
             + 'namedThisRun = how many of those these headlines actually mentioned — a small number '
             + 'there is a quiet tape, not blindness. staleAliases are aliases pointing at symbols the '
             + 'instrument master no longer lists; detectableButNotFo are aliases for listed names the '
             + 'F&O gate rejects.';

    _foLast = {
      at: new Date().toISOString(), ran: _foLast.ran + 1,
      eventsSeen: results.reduce((a, r) => a + (r.eventsSeen || 0), 0),
      lanes: results.map((r) => {
        const ls = laneStatus[r.lane.id] || {};
        return { ...r.lane, candidates: (r.candidates || []).length,
                 cannotLook: !!r.cannotLook, note: r.note,
                 eventsSeen: r.eventsSeen === undefined ? null : r.eventsSeen,
                 ruleTally: r.ruleTally || null, tierCount: r.tierCount || null,
                 evaluated: !!ls.evaluated, degraded: !!ls.degraded, why: ls.why || null,
                 sources: ls.sources || [], missingNow: ls.missingNow || null };
      }),
      laneHealth, laneStatus,
      laneSummary: foLanes.laneSummary(Object.fromEntries(Object.entries(laneStatus).map(([k, v]) => [k, v.status]))),
      candidates: allCandidates, confirm, commander, coverage: cov, sent,
      laneTypeCheck: typeCheck, analyst, agents, agentCheck,
      /* The index quotes this scan already fetched for lane 9. They were
         discarded, so the executive summary had no source for MARKET BIAS and
         had to print DATA NOT AVAILABLE for a number the scan was holding. */
      market,
    };

    if (commander.top.length) {
      console.log(`[fo-monitor] top ${commander.top.length} over ${commander.minScore}/10, `
        + `${sent.filter((x) => x.delivered).length} delivered. `
        + `${commander.field.lanesWithRealSource}/${commander.field.lanesRun} lanes had a real source. `
        + `Coverage ${cov.pct}%.`);
      /* Printed separately from the counts above, because it is the one number
         that measures a MISSING FEED rather than a market condition. */
      if (analyst.clampedToWait) {
        console.log(`[fo-monitor] ${analyst.clampedToWait} of ${analyst.rows.length} readings clamped to `
          + 'WAIT — the model proposed a directional watch and the derivatives did not confirm it. '
          + 'For a single-stock catalyst that is permanent here: the option chain is index-only.');
      }
    }
  } catch (e) {
    _foLast = { ..._foLast, at: new Date().toISOString(), error: e.message };
    console.error(`[fo-monitor] scan failed: ${e.message}`);
  }
}

app.get('/api/fo-monitor', (_req, res) => res.json({
  ok: true,
  /* docs/158: which clock rule applies right now, and the spec version the
     deterministic rules were taken from. */
  phase: foSpec.sessionPhase(Date.now()),
  spec: { version: foSpec.SPEC_VERSION, doc: foSpec.SPEC_DOC,
          deterministic: 'freshness priority 1–6, materiality band, lagging-headline flag, move-captured (4%), 10:30 recheck, ten-weight score with its ceiling stated',
          reading: 'everything else in the prompt is a judgement and belongs to fo-agents / fo-analyst. With the model off '
                 + '(CLAUDE_AI_ENABLED is not true) each lane\'s own question is answered by fo-rules from the source\'s '
                 + 'words — graded RULE, never a direction, stance or likelihood' },
  design: 'the ten tasks of docs/116, with each lane\'s source status',
  /* FIRST, because it changes how everything below should be read. COMPUTED from
     the last scan's source health when a scan has run; the declared statuses,
     marked as such, before that. */
  lanes: _foLast.laneSummary || foLanes.laneSummary(),
  lastRun: _foLast.at,
  /* The scan runs on the 60-second reconcile tick, once every FO_SCAN_EVERY_TICKS
     ticks (hourly by default), inside 08:00–17:00 IST. docs/137 task 2 said there
     was no timer; that was wrong, and this is the cadence it missed. */
  cadence: { everyTicks: FO_SCAN_EVERY_TICKS, tickMs: 60000, everyMs: FO_SCAN_EVERY_TICKS * 60000,
             marketHoursOnly: '08:00-17:00 IST',
             nextRunInMs: ((FO_SCAN_EVERY_TICKS - (_foTick % FO_SCAN_EVERY_TICKS)) % FO_SCAN_EVERY_TICKS || FO_SCAN_EVERY_TICKS) * 60000 },
  runs: _foLast.ran,
  eventsSeen: _foLast.eventsSeen,
  laneRuns: _foLast.lanes || null,
  candidates: _foLast.candidates,
  confirmation: _foLast.confirm || null,
  commander: _foLast.commander || null,
  coverage: _foLast.coverage,
  delivery: _foLast.sent,
  laneTypeCheck: _foLast.laneTypeCheck || null,
  error: _foLast.error || null,
  alerts: alerter.status(),
  /* All three said every time, because all three are easy to forget when reading
     a list of confident-looking scores. */
  /* This line said "every source is a media RSS feed" until 2026-09-17 — false since
     2026-09-11. Each candidate and each lane hit carries its own tier. */
  tier: 'per event: A1 for NSE filings, NSE deals, SEBI, RBI, openFDA and Fed/ECB/BoE/EIA releases; B for media headlines. '
      + 'Every candidate states its own tier — read it there, not here',
  scoreBasis: 'heuristic over disclosed parts — NOT a measured probability of a move',
  silence: 'a quiet PARTIAL or NO_SOURCE lane means "I cannot look", never "nothing happened"',
}));

/* THE SPEC'S OWN LAST SECTION (docs/158 FINAL EXECUTIVE SUMMARY): nine lines,
 * readable in 30 seconds. A line is never omitted and never guessed — an absent
 * input prints the spec's exact phrase, DATA NOT AVAILABLE / NOT VERIFIED, with
 * the reason beside it, because that is a different claim from "nothing
 * happened". */
app.get('/api/fo-monitor/brief', (_req, res) => {
  let calibration = null;
  try { calibration = foCalibration.report(); } catch (e) { calibration = null; }
  res.json({
    ok: true,
    ...foBrief.brief({
      last: _foLast,
      phase: foSpec.sessionPhase(Date.now()),
      calibration,
      preThreshold: _foLastEvents.length,
    }),
    lastRun: _foLast.at,
    cadence: { everyTicks: FO_SCAN_EVERY_TICKS, marketHoursOnly: '08:00-17:00 IST' },
  });
});

app.get('/api/fo-monitor/lanes', (_req, res) => {
  /* `status` is the COMPUTED one when a scan has evaluated source health, and
     `declared` beside it; before any scan `evaluated` is false and says so. */
  const st = _foLast.laneStatus || null;
  res.json({
    ok: true, ...(_foLast.laneSummary || foLanes.laneSummary()),
    asOf: st ? _foLast.at : null,
    lanes: foLanes.LANES.map((l) => {
      const s = st && st[l.id] ? st[l.id] : foLanes.laneStatusNow(l, null);
      return { n: l.n, id: l.id, name: l.name, status: s.status, declared: l.status, evaluated: s.evaluated,
               degraded: !!s.degraded, why: s.why, sources: s.sources, minScore: l.minScore, sees: l.sees,
               missing: l.missing, missingNow: s.missingNow, rules: foRules.has(l.id) };
    }),
  });
});

/* THE FIRST PRIMARY SOURCE ANY LANE HAS EVER HAD.
 *
 * Measured 2026-09-11: all ten lanes read only Tier-B media — 21,820 items over
 * 60 days from five outlets, no exchange filing anywhere. Lane 1 states the cost
 * itself: "a large order reported nowhere in the media is invisible."
 *
 * Probed live the same day: HTTP 200, 20 filings, 11 symbols, including
 * `3IINFOLTD — Bagging/Receiving of orders/contracts`.
 *
 * As of the same day it DOES feed the lanes, unioned with the media headlines
 * rather than replacing them — see `_foScan`. This route is the window onto it:
 * what the source returned, and what the last scan managed to map. */
const _nseAnn = new (require('./nse-announcements').NseAnnouncements)();
/* THE SAME EXCHANGE, THE WHOLE DAY, ONE CALL (docs/164 item 2, revised 2026-09-16).
   The API above returns its latest ~20 rows; the archive's RSS returned 976
   filings for the same day, timestamped to the second, each carrying the
   exchange's own category. Attribution is by whole company name against the
   F&O universe — measured 210 of 210 on the universe's own names. Both sources
   are unioned below and de-duplicated, so a filing present in both counts once. */
const { NseFilingsRss } = require('./nse-filings-rss');
/* ELIGIBILITY, LOT AND BAN FROM THE EXCHANGE, DATED (docs/164 item 1, user item 2).
   MEASURED 2026-09-16: the repo's lot/ban data was 36 days stale. This fetches
   fo_mktlots.csv + fo_secban.csv on the hourly scan, writes one snapshot per day
   under data/fo-eligibility/, diffs it against the previous day, and feeds the
   calendar and the RSS matcher a universe that is as of TODAY. */
const { FoEligibility } = require('./fo-eligibility');
const _foElig = new FoEligibility();
const _foNames = new Map();   // symbol -> official name, for the RSS matcher
/* THE WATCH (docs/164 items 4-7): board-meeting alert + pre-registered forecast,
   IV before/after pairs, collector alarm, source registry. One tick per scan. */
const { FoWatch } = require('./fo-watch');
const _foWatch = new FoWatch();
let _foLastWatch = null;
const _nseRss = new NseFilingsRss({
  universe: (require('./safe-write').readJsonSync(require('path').join(__dirname, 'data', 'stock-universe.json'), { fallback: { stocks: [] } }).stocks || []).filter((r) => r && r.f === 1),
});
/* Exchange categories are mapped only where they were actually OBSERVED; the
   rest become a visible worklist rather than a guessed event class. */
const _FE = require('./filing-events');
const _foFilings = new _FE.FilingEvents();
/* The four remaining primary sources docs/139 verified live. Each keeps the
   nse-announcements contract: ok:false is "could not look", ok:true with no rows
   is "looked, nothing there". SEBI and RBI are rolling windows (30 and 10 items),
   so what has been seen is remembered on disk — a nightly read would lose events. */
const _pf = require('./primary-feeds');
const _foFeeds = { sebi: new _pf.SebiFeed(), rbi: new _pf.RbiFeed(), deals: new _pf.NseDeals(), fda: new _pf.FdaRecalls() };
const _foSeen = new (require('./feed-seen').SeenStore)();
/* BSE cannot be polled market-wide (docs/139). It is asked ONLY for the symbols
   that produced a candidate this scan, capped, and its rows are surfaced — not
   classified: no BSE category has been observed often enough to map. */
const _bse = new (require('./bse-announcements').BseAnnouncements)();
const BSE_PER_SCAN = Number(process.env.BSE_PER_SCAN) || 8;
let _foLastBse = { at: null, asked: [], skipped: [], rows: 0, bySymbol: {} };
let _foLastFeeds = { at: null, fetched: {}, events: 0, unattributed: null, rbi: 0, newIds: 0 };
let _foLastEvents = [];   // every F&O-attributed event of the last scan, pre-threshold
/* Lane 9's declared "largest gap" was upstox-connector's three-entry IKEY table,
   not the subscription. Verified on RELIANCE, TCS, ABCAPITAL and 360ONE. */
/* WHICH BROKER ANSWERS THE 210-STOCK SWEEP (docs/181).
   Named, never inferred — the same rule connector-select.js keeps for orders. An
   unknown name is a startup failure, because a sweep that silently ran on the wrong
   broker would be discovered from the numbers, which is far too late.

   Both modules return the SAME chain shape, so nothing downstream knows or cares. */
const STOCK_CHAIN_SOURCE = String(process.env.STOCK_CHAIN_SOURCE || 'dhan').trim().toLowerCase();
if (!['dhan', 'upstox'].includes(STOCK_CHAIN_SOURCE)) {
  throw new Error(`STOCK_CHAIN_SOURCE is "${STOCK_CHAIN_SOURCE}" — it must be "dhan" or "upstox". Refusing to start rather than guessing which broker to read the market from.`);
}
const _stockChain = STOCK_CHAIN_SOURCE === 'dhan'
  ? new (require('./dhan-chain').DhanChain)()
  : new (require('./stock-chain').StockChain)();
console.log(`[stock-chain] the F&O stock sweep reads from ${STOCK_CHAIN_SOURCE.toUpperCase()}` +
  (STOCK_CHAIN_SOURCE === 'dhan' ? ` · one chain request every ${process.env.DHAN_CHAIN_MIN_GAP_MS || 3100} ms (Dhan's limit), expiries from the scrip master` : ''));
/* THE FULL STOCK-OPTION STRUCTURE (docs/155): one record per F&O stock per
   sweep, every indicator with its source, and the line-by-line "moment". Swept
   in bounded batches on the 60s tick inside market hours; quotes for all
   symbols are batched once per completed sweep; moments are assessed then. */
const _so = require('./stock-options');
const _sm = require('./stock-moments');
/* THE CATALYSTS THAT ARE KNOWN BEFORE THEY HAPPEN (docs/160).
   MEASURED 2026-09-16, POOLED over 2026-04-01..06-30 and 2026-07-01..09-16: a
   scheduled F&O board-meeting day moved >= 5% on 6.07% of 428 symbol-days,
   against 2.43% on non-meeting symbol-days of the SAME dates — 2.50x, 95% CI
   1.71x-3.68x, z = 4.76. The 4.4x first published came from the later window
   alone and did not replicate on the earlier one. It finds the DAY, not the size
   (median 1.33%) and not the side (9 up / 6 down of 15). Its second job is to stop a
   dividend ex-date being called an event. */
const { CatalystCalendar } = require('./catalyst-calendar');
/* THE OPTION THAT MOVED, ranked on the PREMIUM rather than on the stock, and
   the scheduled side beside it. Pure — computed from the store on demand, so
   the route is never staler than the last sweep. */
const _mv = require('./stock-option-movers');
const _soMaster = (() => {
  const m = new Map();
  try {
    const rows = require('./safe-write').readJsonSync(require('path').join(__dirname, 'market-data', 'india_stock_master.json'), {});
    for (const r of Array.isArray(rows) ? rows : []) if (r && r.nse_symbol) m.set(String(r.nse_symbol).toUpperCase(), r);
  } catch (e) { console.warn(`[stock-options] stock master unreadable: ${e.message} — records will carry no master context`); }
  return m;
})();
const _soUniverse = (() => {
  const m = new Map();
  try { for (const r of (require('./safe-write').readJsonSync(require('path').join(__dirname, 'data', 'stock-universe.json'), {}).stocks || [])) { m.set(String(r.s).toUpperCase(), r); if (r && r.n) _foNames.set(String(r.s).toUpperCase(), r.n); } }
  catch (e) { console.warn(`[stock-options] stock universe unreadable: ${e.message} — nothing will be swept`); }
  return m;
})();
// Read the same dated NSE membership already used by eligibility/news matching.
// The search cache remains name/key metadata, never the sweep membership authority.
const _soStore = new _so.StockOptionsStore({ chain: _stockChain, universe: _soUniverse, master: _soMaster,
  getUniverseSnapshot: () => _foElig.snapshot,
  perTick: Number(process.env.STOCK_OPTIONS_PER_TICK) || 15 });
/* TODAY'S RECORDS BACK FROM DISK, before the first sweep (docs/169). Without this
   a restart left the 210-stock table empty for ~14 minutes and redefined "the
   day's first record" as the first one after the restart. */
try {
  const rs = _soStore.restoreToday();
  console.log(`[stock-options] restored ${rs.symbols || 0} symbols from ${rs.lines || 0} archived lines today${rs.badLines ? ` (${rs.badLines} unreadable)` : ''}${rs.note ? ' — ' + rs.note : ''}`);
} catch (e) { console.warn(`[stock-options] restore from today's archive failed: ${e.message} — the table starts empty`); }
const _soTable = require('./stock-option-table');
const _soQuoteCache = new Map();
/* The quote map from the last completed sweep, kept so the movers route can put
   the underlying's own move beside the option's without re-fetching 210 quotes
   on a page load. Empty until a sweep completes, and the route says so. */
let _soLastQuotes = new Map();
/* F&O NAMES ONLY. `_soUniverse` holds every listed row (5,869) because the
   sweep filters on `f === 1` itself; the calendar does not, so handing it
   `.keys()` made its "F&O only" gate pass everything. Observed live on
   2026-09-16 17:43 IST: EQUITASBNK, MUTHOOTCAP, TEMPSENS, VENUSPIPES — all
   f=0 — listed as F&O meetings. The gate is only as good as the set it is given. */
const _calendar = new CatalystCalendar({
  universe: new Set([..._soUniverse.entries()].filter(([, r]) => r && r.f === 1).map(([s]) => s)),
  aheadDays: 21, behindDays: 3,
});
let _calendarLast = { at: null, ok: false, reason: 'NOT_CALLED' };
/* docs/157 item 5: every moment written at the time it was seen, with the
   price it was seen at. One row per symbol per verdict transition per day;
   `bt-moments-resolve.js` prices the rows afterwards. */
const _momentsLedger = new (require('./moments-ledger').MomentsLedger)();
/* STOCK NEWS (docs/172). Media from the news engine (in memory) plus yesterday's
   archive, and the NSE filings day-feed, normalised once a minute — the table
   route runs this for 210 rows on every page refresh. */
/* ── DHAN TOKEN (docs/180) ──────────────────────────────────────────────────
   A token is checked by USING it, never by reading the date inside it: a JWT can
   be inside its own validity and already dead (a new login elsewhere, a PIN
   change, revoked API access). If the broker refuses it, a new one is minted.

   If the broker cannot be REACHED, nothing is minted — "could not ask" is not
   "not valid", and treating it as such would burn the daily quota on every
   network hiccup and hide the real fault. */
const _dhanAuth = require('./dhan-auth');
let _dhanToken = { checkedAt: null, ok: null, state: 'NOT_CHECKED', minted: false, expiresAt: null, message: null };
async function _dhanTokenCheck(why) {
  /* docs/240: "no credentials" = cannot mint AND the TokenManager store holds nothing. The legacy
     DHAN_ACCESS_TOKEN is not a credential any more (token-sources.js flags it if still set). */
  if (!_dhanAuth.status().canMintWithoutBrowser && !_dhanAuth.peek()) {
    _dhanToken = { checkedAt: new Date().toISOString(), ok: false, state: 'NO_CREDENTIALS', minted: false, expiresAt: null,
                   message: 'no Dhan credentials in .env — nothing to check' };
    return _dhanToken;
  }
  try {
    const r = await _dhanAuth.ensureValid();
    _dhanToken = { checkedAt: new Date().toISOString(), ok: !!r.ok,
                   state: r.ok ? (r.minted ? 'MINTED' : 'VALID') : r.unreachable ? 'UNREACHABLE' : 'FAILED',
                   minted: !!r.minted, expiresAt: r.expiresAt || null, message: r.message || r.replacedBecause || null, why };
  } catch (e) {
    _dhanToken = { checkedAt: new Date().toISOString(), ok: false, state: 'THREW', minted: false, expiresAt: null, message: e.message, why };
  }
  const tag = _dhanToken.state === 'VALID' ? 'valid' : _dhanToken.state === 'MINTED' ? 'a new one was minted (the old one was refused)'
    : _dhanToken.state === 'UNREACHABLE' ? 'could NOT be checked — the broker was unreachable, so nothing was minted'
    : _dhanToken.state === 'NO_CREDENTIALS' ? 'no credentials' : 'FAILED';
  console.log(`[dhan] token ${tag}${_dhanToken.expiresAt ? ` · expires ${_dhanToken.expiresAt}` : ''}${_dhanToken.message ? ` · ${_dhanToken.message}` : ''}`);
  return _dhanToken;
}
/* At boot, and then on a slow clock: a 24-hour token has to be replaced during a
   session that runs all day, and a revoked one should be noticed in minutes. */
setTimeout(() => _dhanTokenCheck('boot'), 2500);
_onSharedTick('dhan-token', Math.max(5, Number(process.env.DHAN_TOKEN_CHECK_MIN || 30)) * 60000, () => _dhanTokenCheck('periodic'));

const _stockNews = require('./stock-news');
/* EVERY ITEM THAT NAMES AN F&O STOCK IS NOW SAVED (docs/175). Before this, NSE
   filings lived only in the RSS object in memory — a restart or the feed rolling
   forward lost them, and the stock link, the source check and the enforcement
   reading were recomputed on every page load and never kept. */
const _stockNewsStore = new (require('./stock-news-store').StockNewsStore)();
/* THE NEWS AGENT (docs/176). No API key exists, so this is not a language model: it is
   a classifier trained on this machine from the operator's own labels, with the rule
   baseline in charge until a trained model beats it on headlines it never saw. */
const _finder = require('./news-finder');
/* THE FRAUD RADAR (docs/177). Public channels only: the company's own Reg-30 filings
   and the media. It cannot and must not reach anything a company has not disclosed —
   that is unpublished price-sensitive information and trading on it is insider trading. */
const _fraud = require('./fraud-radar');
const _fraudLedger = new _fraud.FraudLedger();
const _fraudAlerted = new Map();     // key → IST day already sent
const _newsLabels = new (require('./news-labels').NewsLabels)();
let _finderModel = null, _finderReport = null;
function _loadFinderModel() {
  const p = require('path').join(__dirname, 'data', 'news-finder-model.json');
  try {
    if (!require('fs').existsSync(p)) { _finderModel = null; _finderReport = null; return 'no model yet — the rules answer'; }
    const j = JSON.parse(require('fs').readFileSync(p, 'utf8'));
    _finderModel = j.model || null; _finderReport = j.report || null;
    return `model of ${j.savedAt}, trained on ${j.report && j.report.trainedOn} headlines, won ${j.foldsWon} of 5 folds`;
  } catch (e) { _finderModel = null; _finderReport = null; return `model unreadable (${e.message}) — the rules answer`; }
}
console.log(`[news-finder] ${_loadFinderModel()}`);
const _stockNewsCache = { at: 0, items: [], yday: { day: null, rows: [] } };
/* Rows saved earlier today, so a restart does not empty the panel and yesterday's
   filing does not vanish with the feed. Kept as stock-news items. */
let _stockNewsSaved = [];
function _loadSavedNews() {
  const out = [];
  for (const day of [new Date(Date.now() + 330 * 60000 - 86400000).toISOString().slice(0, 10),
                     new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)]) {
    for (const r of _stockNewsStore.read(day).rows) {
      out.push({ id: r.id, kind: r.kind, tier: r.tier, title: r.title, summary: null, url: r.url,
        source: r.source, sourceName: r.sourceName, category: r.category || null,
        publishedAt: r.publishedAt, capturedAt: r.capturedAt, lagMin: r.lagMin,
        symbols: r.symbols || [], sectors: r.sectors || [], duplicateOf: r.duplicateOf || null,
        fromStore: true, storedAt: r.writtenAt,
        verification: { level: r.verification ? r.verification.level : null,
          label: r.tier === 'A1' ? 'exchange filing on NSE — the company\'s own disclosure' : `media report by ${r.sourceName || r.source || 'an outlet'} — not an official filing`,
          link: { host: r.verification ? r.verification.linkHost : null, matches: r.verification ? r.verification.linkMatches : null, why: r.verification ? r.verification.linkWhy : null },
          feed: r.verification && r.verification.feedLastOkAt ? { lastOkAt: r.verification.feedLastOkAt, status: null } : null },
        enforcement: r.enforcement ? { ...r.enforcement, authorities: (r.enforcement.authorities || []).map((id) => ({ id, name: id })),
          authorityNames: (r.enforcement.authorities || []), meaning: null, rule: 'read when the item was saved' } : null });
    }
  }
  _stockNewsSaved = out;
  return out.length;
}
try { console.log(`[stock-news] restored ${_loadSavedNews()} saved rows (${_stockNewsStore.status().days} days on disk)`); }
catch (e) { console.warn(`[stock-news] could not read the saved rows: ${e.message} — the panel starts with live items only`); }
/* The standalone All Stock News page needs up to seven calendar days. Read the
   append-only stock-news store, then let the live copy win for matching ids. */
function _allStockNewsItems({ hours = 168, now = Date.now() } = {}) {
  const days = Math.min(8, Math.max(1, Math.ceil(hours / 24) + 1));
  const byId = new Map(); let badLines = 0; let daysRead = 0;
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(now + 330 * 60000 - i * 86400000).toISOString().slice(0, 10);
    const saved = _stockNewsStore.read(day); badLines += saved.badLines || 0;
    if (saved.exists) daysRead++;
    for (const row of saved.rows || []) if (row && row.id) byId.set(row.id, row);
  }
  const live = _stockNewsItems();
  for (const row of live.items || []) if (row && row.id) byId.set(row.id, row);
  let mediaSources = [], mediaError = null;
  try { mediaSources = (newsEngine.silence(now).sources || []).map((x) => ({ id: x.id, name: x.name, status: x.status, lastOkAt: x.lastOkAt, lastNewItemAt: x.lastNewItemAt })); }
  catch (e) { mediaError = e.message; }
  const filingStatus = _nseRss.status();
  return { items: [...byId.values()], coverage: { requestedDays: days, daysRead, badLines,
    store: _stockNewsStore.status(), builtAt: live.at ? new Date(live.at).toISOString() : null,
    mediaSources, mediaError, filings: { source: filingStatus.source, lastOkAt: filingStatus.lastOkAt ? new Date(filingStatus.lastOkAt).toISOString() : null, lastError: filingStatus.lastError || null },
    note: daysRead < days ? `${days - daysRead} day(s) have no saved stock-news file; that means coverage is incomplete, not that there was no news.` : null } };
}
function _stockNewsItems() {
  const now = Date.now();
  if (now - _stockNewsCache.at < 60000) return _stockNewsCache;
  const yday = new Date(now + 330 * 60000 - 86400000).toISOString().slice(0, 10);
  if (_stockNewsCache.yday.day !== yday) {
    const rows = [];
    try {
      const p = require('path').join(__dirname, 'data', 'news', `news-${yday}.jsonl`);
      const fsN = require('fs');
      if (fsN.existsSync(p)) for (const l of fsN.readFileSync(p, 'utf8').split('\n')) { if (!l.trim()) continue; try { rows.push(JSON.parse(l)); } catch (lineErr) { _stockNewsCache.badLines = (_stockNewsCache.badLines || 0) + 1; } }
    } catch (e) { console.warn(`[stock-news] yesterday's news archive unreadable: ${e.message}`); }
    _stockNewsCache.yday = { day: yday, rows };
  }
  let health = {};
  try { for (const x of newsEngine.silence().sources) health[x.id] = { lastOkAt: x.lastOkAt, status: x.status }; _stockNewsCache.healthError = null; }
  catch (e) { health = {}; _stockNewsCache.healthError = e.message; }
  const st = _nseRss.status();
  const live = _stockNews.collect({ media: [...newsEngine.items, ..._stockNewsCache.yday.rows], filings: _nseRss.foRows(),
    sourceHealth: health, filingsStatus: { lastOkAt: st.lastOkAt || null, lastError: st.lastError || null } });
  /* SAVE FIRST, then show. A row is written on the day we first see it; ids already
     on today's file are skipped, so this is safe to call on every rebuild. */
  const w = _stockNewsStore.record(live, now);
  if (w.error) console.warn(`[stock-news] write failed: ${w.error}`);
  else if (w.written) _loadSavedNews();
  /* Live items win over the saved copy of the same id; the saved ones fill the gap
     the feeds no longer carry. */
  const byId = new Map(_stockNewsSaved.map((x) => [x.id, x]));
  for (const x of live) byId.set(x.id, x);
  _stockNewsCache.items = [...byId.values()].sort((a, b) => Date.parse(b.publishedAt || b.capturedAt || 0) - Date.parse(a.publishedAt || a.capturedAt || 0));
  /* RED FLAGS, written down with the price at the moment they were seen, so the
     question "was this worth trading?" can be measured later instead of assumed. */
  try {
    const flags = _fraud.scan(_stockNewsCache.items, { now, hours: 48 });
    _stockNewsCache.flags = flags;
    const ctx = new Map();
    for (const sig of flags) for (const sym of sig.symbols) {
      if (ctx.has(sym)) continue;
      const rec = _soStore.latest.get(sym);
      if (rec && rec.ok && rec.ind) ctx.set(sym, { spot: rec.ind.spot && rec.ind.spot.v, atmStrike: rec.ind.atmStrike && rec.ind.atmStrike.v,
        ce: rec.ind.atmCeLtp && rec.ind.atmCeLtp.v, pe: rec.ind.atmPeLtp && rec.ind.atmPeLtp.v, at: new Date(Number(rec.at)).toISOString() });
    }
    const w = _fraudLedger.record(flags, ctx, now);
    if (w.error) console.warn(`[fraud-radar] write failed: ${w.error}`);
  } catch (e) { console.warn(`[fraud-radar] scan failed: ${e.message}`); _stockNewsCache.flags = []; }
  _stockNewsCache.at = now;
  return _stockNewsCache;
}
/* A stock's moves, for placing its news BEFORE or AFTER: the moments ledger's
   MOMENT/WATCH transitions (today and yesterday) and the day's biggest ATM
   premium change between two reads. Times only — never a cause. */
function _stockNewsFor(symbol, series) {
  const moves = [];
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const yday = new Date(Date.now() + 330 * 60000 - 86400000).toISOString().slice(0, 10);
  for (const day of [yday, today]) {
    const rows = (_momentsLedger.read(day) || {}).rows || [];
    for (const r of rows) if (r && r.symbol === symbol && (r.verdict === 'MOMENT' || r.verdict === 'WATCH'))
      moves.push({ at: Date.parse(r.at), kind: r.verdict, label: `${r.verdict}: ${r.why || ''}${Number.isFinite(r.changePct) ? ` (stock ${r.changePct.toFixed(2)}%)` : ''}` });
  }
  const bm = _soTable.biggestMove(series);
  if (bm) moves.push({ at: bm.at, kind: 'BIGGEST_PREMIUM_CHANGE', label: `${bm.side} ${bm.strike} ${bm.pct > 0 ? '+' : ''}${bm.pct}% between two reads (${bm.from} → ${bm.to})` });
  return _stockNews.forSymbol(symbol, { items: _stockNewsItems().items, moves, now: Date.now(), hours: 48 });
}
let _soMoments = { at: null, sweep: null, quotes: { asked: 0, got: 0, missing: 0, error: null }, rows: [], counts: null };
async function _soTick() {
  try {
    if (!getMarketSession().inMarketHours) return;
    const r = await _soStore.tick();
    if (r && r.sweepComplete === true && r.remaining === 0 && r.processed > 0) {
      /* Sweep complete: one batched quote call for every symbol, then assess. */
      const syms = _soStore.symbols();
      const q = await foStock.quotes(syms, { cache: _soQuoteCache, ttlMs: 5 * 60e3 });
      _soLastQuotes = q.quotes;
      /* Catalysts are the PRE-threshold events: a filing or headline about the
         symbol counts as an explanation whether or not it cleared the alert bar. */
      const cands = _foLastEvents.length ? _foLastEvents : ((_foLast && _foLast.candidates) || []);
      /* Ex-dates for today, so a dividend drop is never called a moment. */
      const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
      const exDates = new Map();
      for (const sym of syms) {
        const qq = q.quotes.get(sym);
        const m = _calendar.mechanical(sym, today, { dayPct: qq ? qq.changePct : null, prevClose: qq && qq.price != null && qq.changePct != null ? qq.price / (1 + qq.changePct / 100) : null });
        if (m.status !== 'NOT_EX_DATE') exDates.set(sym, m);
      }
      const rows = _sm.assessAll({ records: _soStore.latest, quotes: q.quotes, candidates: cands, now: Date.now(), exDates });
      const counts = {}; for (const x of rows) counts[x.verdict] = (counts[x.verdict] || 0) + 1;
      const led = _momentsLedger.record(rows, q.quotes);
      _soMoments = { at: new Date().toISOString(), sweep: _soStore.status().sweeps,
                     quotes: { asked: syms.length, got: q.quotes.size, missing: q.missing.length, error: q.error || null }, rows, counts,
                     ledger: { written: led.written, unchanged: led.unchanged, writeErrors: _momentsLedger.stats.writeErrors } };
      const top = rows.filter((x) => x.verdict === 'MOMENT');
      if (top.length) console.log(`[stock-moments] ${top.length} MOMENT: ${top.map((x) => x.symbol + (x.explained ? '' : '(unexplained)')).join(', ')}`);
    }
  } catch (e) { console.warn(`[stock-options] tick failed: ${e.message}`); }
}
let _foLastFilings = { ok: false, reason: 'NOT_CALLED', count: 0, events: 0 };
/* Every primary source in one place: works / last ok / last error, and what
   the last scan made of them. A lane that is quiet reads differently when its
   source says "never called" than when it says "20 rows, none attributable". */
app.get('/api/fo-monitor/sources', (_req, res) => res.json({
  ok: true,
  sources: {
    nseAnnouncements: _nseAnn.status(),
    nseFilingsRss: _nseRss.status(),
    sebi: _foFeeds.sebi.status(), rbi: _foFeeds.rbi.status(),
    nseDeals: _foFeeds.deals.status(), fdaRecalls: _foFeeds.fda.status(),
    stockChain: _stockChain.status(),
    bseAnnouncements: _bse.status(),
    worldFred: _world.fred.status(), worldRss: { ..._world.rss.status(), bySource: _world.rss.bySource },
    fomcCalendar: _world.fomc.status(),
  },
  /* Per LANE source, as the last scan judged it — what the lane statuses were computed from. */
  laneHealth: _foLast.laneHealth || null,
  lastBse: _foLastBse,
  offTickRefused: _offTick,
  untradedRefused: _untraded,
  hlReconcile: { ..._hlReconcileStats,
    note: _hlReconcileStats.ok ? null : 'no option high/low has been confirmed against an exchange candle in this process today' },
  lastScan: { filings: _foLastFilings, feeds: _foLastFeeds,
    events: { total: _foLastEvents.length, symbols: new Set(_foLastEvents.flatMap((e) => e.symbols || [])).size,
              byTier: _foLastEvents.reduce((a, e) => { a[e.tier || 'B'] = (a[e.tier || 'B'] || 0) + 1; return a; }, {}),
              note: 'F&O-attributed events BEFORE the lane threshold; the alert bar (8/10) is applied separately' } },
  attribution: 'a SEBI order or FDA row becomes a SYMBOL event only when a WHOLE company name from the instrument '
    + 'master appears in it; fragments are never matched. RBI releases and SEBI press releases read as DECIDED or '
    + 'PROPOSED become SECTOR events for lane 6; market operations are counted in lastScan.feeds.macroSkipped.',
  /* ONE READABLE TABLE (docs/164 item 7). The block above is per-source detail;
     this is the same sources reduced to the four things an operator checks:
     when it was last TRIED, when it last WORKED, what it said when it failed,
     and how old the newest good answer is. A source that has never been called
     reads differently from one that is failing, and both read differently from
     one that is merely stale. */
  registry: _foWatch.registry({
    feeds: {
      nseAnnouncements: _nseAnn.status(), nseFilingsRss: _nseRss.status(),
      sebi: _foFeeds.sebi.status(), rbi: _foFeeds.rbi.status(),
      nseDeals: _foFeeds.deals.status(), fdaRecalls: _foFeeds.fda.status(),
      stockChain: _stockChain.status(), bseAnnouncements: _bse.status(),
      worldFred: _world.fred.status(), worldRss: _world.rss.status(), fomcCalendar: _world.fomc.status(),
    },
    calendar: _calendar, eligibility: _foElig, ledgerReport: foCalibration.report(),
  }),
}));

/* The watch itself: what it alerted, what it pre-registered, the IV pairs it
   holds, and the three success counters from docs/164 - each of which says
   whether it is COLLECTING or REACHED, because a count is not a proof. */
app.get('/api/fo-watch', (_req, res) => {
  const rep = foCalibration.report();
  res.json({ ok: true, ..._foWatch.status(), lastTick: _foLastWatch,
    targets: _foWatch.targets({ ledgerReport: rep }),
    ledger: { status: rep.status, total: rep.total, scored: rep.scored, pending: rep.PENDING,
              unresolvable: rep.UNRESOLVABLE, metrics: rep.metrics, integrity: rep.integrity },
    note: 'the board-meeting alert carries the CORRECTED pooled lift of 2.50x (95% CI 1.71x-3.68x), not the 4.4x an '
        + 'earlier draft of docs/164 quoted from the in-sample window alone. Every alert is also a pre-registered '
        + 'forecast in the calibration ledger, so the calendar is scored forward and out of sample.' });
});

app.get('/api/fo-eligibility', (req, res) => {
  const st = _foElig.status();
  const q = String(req.query.s || '').toUpperCase();
  res.json({ ok: true, ...st,
    lookup: q ? { symbol: q, eligible: _foElig.isEligible(q), lot: _foElig.lot(q), banned: _foElig.banned(q) } : null,
    note: 'eligibility, lot and ban are facts about a DATE. stale:true means the answer is from an earlier day and says which.' });
});
app.get('/api/catalyst-calendar', (req, res) => {
  const days = Math.max(1, Math.min(60, Number(req.query.days) || 21));
  const st = _calendar.status();
  res.json({
    ok: true,
    lastRefresh: _calendarLast,
    upcoming: _calendar.upcoming(days, { foOnly: req.query.all !== '1' }),
    days,
    held: st.held,
    sources: { boardMeetings: st.boardMeetings, corporateActions: st.corporateActions },
    measured: st.measured,
    notice: st.notice,
    note: 'a scheduled meeting says WHEN, not how far and not which way. Buying premium into one is '
        + 'NOT supported by the measurement; see `measured.straddle`.',
  });
});
app.get('/api/stock-moments/ledger', (req, res) => {
  const st = _momentsLedger.status();
  const day = String(req.query.day || st.day);
  const r = _momentsLedger.read(day);
  res.json({ ok: true, ...st, requestedDay: day, rows: r.rows.slice(-(Number(req.query.limit) || 100)), badLines: r.badLines,
             note: 'rows with resolution === null are unpriced; run `npm run moments:resolve` after the close' });
});
app.get('/api/stock-options/status', (_req, res) => res.json({ ok: true, ...(_soStore.status()), chain: _stockChain.status(), momentsLedger: _momentsLedger.status(),
  moments: { at: _soMoments.at, sweep: _soMoments.sweep, counts: _soMoments.counts, quotes: _soMoments.quotes },
  note: 'one record per F&O stock per sweep; every indicator carries its source (docs/155)' }));
/* DATED F&O STOCKS, one row each, from what the sweep holds — no broker call on
   page load. A stock not yet swept is a NOT_SWEPT row, never a missing one. */
app.get('/api/stock-options/table', (req, res) => {
  const universe = _soStore.universeStatus();
  if (!universe.ok) return res.status(503).json({ ok: false, code: 'UNIVERSE_UNAVAILABLE', universe,
    error: 'Current dated F&O stock membership is unavailable' });
  const meetings = new Map();
  /* A calendar that cannot be read leaves the meeting column empty AND says so in
     `meetingsError` — an empty column must not read as "no meetings scheduled". */
  let meetingsError = null;
  try { for (const m of _calendar.upcoming(7, { foOnly: true })) if (!meetings.has(m.symbol)) meetings.set(m.symbol, { date: m.date, kind: m.kind || null }); }
  catch (e) { meetingsError = e.message; }
  const sess = getMarketSession();
  const _roundMin = Math.ceil(_soStore.symbols().length / (_soStore.status().perTick || 15));
  let newsBySymbol = null, newsError = null;
  try { newsBySymbol = _stockNews.summaryBySymbol(_stockNewsItems().items, { now: Date.now(), hours: 24 }); }
  catch (e) { newsError = e.message; }
  const t = _soTable.table({ symbols: _soStore.symbols(), latest: _soStore.latest, dayFirst: _soStore.dayFirst,
                             meetings, now: Date.now(), staleMin: Number(req.query.staleMin) || 30,
                             seriesOf: (x) => _soStore.seriesOf(x), newsBySymbol, roundMin: _roundMin, marketOpen: !!sess.inMarketHours });
  /* Measured 10:35 IST after a restart: POWERGRID, VEDL and FEDERALBNK all had a
     meeting and all read `meeting: null`, because the calendar is refreshed by the
     hourly scan and had not been yet. An empty column then says "no meeting". */
  const meetingsKnown = !!(_calendarLast && _calendarLast.at && _calendarLast.ok);
  res.json({ ok: true, ...t, sweep: _soStore.status(), marketOpen: !!sess.inMarketHours, meetingsError, newsError, roundMin: _roundMin,
    meetingsKnown, meetingsNote: meetingsKnown ? `board-meeting calendar as of ${_calendarLast.at}`
      : `the board-meeting calendar has not been read in this process yet (${(_calendarLast && _calendarLast.reason) || 'not called'}) — a blank meeting column is UNKNOWN, not "no meeting"`,
    cadence: `each stock is re-read once per sweep: ${_soStore.status().perTick} stocks per 60-second tick, ~${Math.ceil(_soStore.symbols().length / _soStore.status().perTick)} minutes for all ${_soStore.symbols().length}, inside market hours only`,
    grade: 'MEASURED — Upstox option chain, nearest expiry, as swept; every row states its own age' });
});
/* One stock's full chain, strike by strike, from the held record (no broker call). */
app.get('/api/stock-options/chain', (req, res) => {
  const s = String(req.query.s || '').toUpperCase();
  const series = _soStore.seriesOf(s);
  const c = _soTable.chainOf(_soStore.latest.get(s) || null, series);
  /* The stock's news comes with the chain even when the chain itself is missing:
     a stock not swept yet can still have filings and reports. */
  let news = null, newsError = null;
  try { news = _stockNewsFor(s, series); } catch (e) { newsError = e.message; }
  if (!c) return res.json({ ok: false, symbol: s, reason: _soStore.latest.has(s) ? 'LAST_SWEEP_FAILED' : 'NOT_SWEPT', news, newsError });
  res.json({ ok: true, ...c, news, newsError });
});
/* THE NEWS PANEL (docs/172): media reports and NSE filings for F&O stocks, newest
   first, each with the time the source gives, the time we saw it, and whether the
   link belongs to the named source. It works with the market closed — the news
   engine refreshes 24/7 and the filings day-feed is read here when it is older
   than 15 minutes (single-flight, the feed's own minimum gap still applies). This
   never triggers the F&O scan, so no IV quote is written from this route. */
/* WHAT WAS SAVED, and for one stock, its whole saved history. The store is the only
   place a filing from an earlier day still exists. */
/* The Dhan token's state — never the token itself, and never a secret. */
app.get('/api/dhan/token', (_req, res) => res.json({ ok: true, ..._dhanToken, credentials: _dhanAuth.status() }));
app.post('/api/dhan/token/refresh', async (_req, res) => {
  const before = _dhanToken.expiresAt;
  const r = await _dhanTokenCheck('asked');
  res.json({ ok: r.ok, ...r, previousExpiry: before });
});
app.get('/api/stock-news/status', (_req, res) => res.json({ ok: true, ..._stockNewsStore.status(), inMemory: _stockNewsSaved.length }));
/* THE AGENT: what it has been told, what it learned, and whether it is allowed to answer. */
/* THE FRAUD RADAR: what has been published, when, and by whom. Never a direction. */
app.get('/api/fraud-radar/live', (req, res) => {
  const hours = Math.max(1, Math.min(168, Number(req.query.hours) || 48));
  const pack = _stockNewsItems();
  const flags = _fraud.scan(pack.items, { now: Date.now(), hours });
  const sev = flags.reduce((m, f) => { m[f.flag.severity] = (m[f.flag.severity] || 0) + 1; return m; }, {});
  res.json({ ok: true, at: new Date().toISOString(), hours, count: flags.length, bySeverity: sev,
    withFoStock: flags.filter((f) => f.symbols.length).length, flags,
    limits: ['Public channels only: the company\'s own exchange filings and media reports.',
             'A fraud that has not been disclosed cannot be here, and must not be sought — that is unpublished price-sensitive information.',
             'Nothing here says what a share price will do. docs/160: of 187 moves of 5%+, only 3 had a genuine earlier news cause.',
             'Which stock an item belongs to comes from a name matcher with known false claims (docs/160).'] });
});
app.get('/api/fraud-radar/status', (_req, res) => res.json({ ok: true, ..._fraudLedger.status() }));
app.get('/api/fraud-radar/history', (req, res) => {
  const s = String(req.query.s || '').trim().toUpperCase();
  if (!s) return res.status(400).json({ ok: false, error: 'pass ?s=SYMBOL' });
  res.json({ ok: true, ..._fraudLedger.history(s, { days: Math.max(1, Math.min(400, Number(req.query.days) || 60)) }) });
});
app.get('/api/news-finder/status', (_req, res) => res.json({ ok: true,
  labels: _newsLabels.status(),
  model: _finderModel ? { inUse: _finder.shouldUse(_finderReport), trainedOn: _finderReport && _finderReport.trainedOn,
                          heldOut: _finderReport && _finderReport.heldOut, modelScore: _finderReport && _finderReport.modelScore,
                          baseline: _finderReport && _finderReport.baseline, why: _finderReport && _finderReport.why } : null,
  answering: _finder.shouldUse(_finderReport) ? 'the trained model' : 'the rule baseline',
  note: 'no language model and no API key is involved. Train with: node tools/train-news-finder.js --write' }));
/* One label from the operator. Append-only; an operator label beats any weak one. */
app.post('/api/news-finder/label', (req, res) => {
  const b = req.body || {};
  const r = _newsLabels.add({ id: String(b.id || ''), label: String(b.label || '').toUpperCase(), by: 'operator',
                              title: b.title ? String(b.title).slice(0, 300) : null, note: b.note ? String(b.note).slice(0, 300) : null });
  if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
  const st = _newsLabels.status();
  res.json({ ok: true, yours: st.operatorLabels, total: st.distinctIds,
             note: `${st.operatorLabels} of your labels so far; the model is not used until 50 of them exist and it beats the rules on unseen headlines` });
});
app.post('/api/news-finder/reload', (_req, res) => res.json({ ok: true, loaded: _loadFinderModel() }));
app.get('/api/stock-news/history', (req, res) => {
  const s = String(req.query.s || '').trim().toUpperCase();
  if (!s) return res.status(400).json({ ok: false, error: 'pass ?s=SYMBOL' });
  const days = Math.max(1, Math.min(400, Number(req.query.days) || 30));
  const h = _stockNewsStore.history(s, { days });
  res.json({ ok: true, ...h, count: h.rows.length,
    grade: 'MEASURED — each row is what was known when it was saved; nothing is recomputed on read' });
});
app.get('/api/stock-options/news-feed', async (req, res) => {
  const st0 = _nseRss.status();
  let filingsRead = 'CACHED';
  if (!st0.lastOkAt || Date.now() - st0.lastOkAt > 15 * 60000) {
    try { const r = await _nseRss.fetch(); filingsRead = r && r.ok ? (r.cached ? 'CACHED' : 'READ_NOW') : `FAILED: ${(r && (r.reason || r.detail)) || 'unknown'}`; _stockNewsCache.at = 0; }
    catch (e) { filingsRead = `THREW: ${e.message}`; }
  }
  const hours = Math.max(1, Math.min(48, Number(req.query.hours) || 24));
  const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 150));
  const sym = String(req.query.symbol || '').trim().toUpperCase();
  const kind = String(req.query.kind || '').trim().toUpperCase();
  const pack = _stockNewsItems();
  const cut = Date.now() - hours * 3600000;
  /* The panel is about F&O stocks, so an item naming none is left out — EXCEPT when the
     government-action filter is on: a regulator order on a firm outside the F&O list is
     still market news, and hiding it would read as "nothing happened". */
  const needStock = kind !== 'ENFORCEMENT';
  let rows = pack.items.filter((it) => (!needStock || (it.symbols || []).length) && Date.parse(it.publishedAt || it.capturedAt || 0) >= cut);
  if (sym) rows = rows.filter((it) => it.symbols.includes(sym));
  if (kind === 'FILING' || kind === 'MEDIA') rows = rows.filter((it) => it.kind === kind);
  /* government / regulator action and fraud allegations only */
  if (kind === 'ENFORCEMENT') rows = rows.filter((it) => it.enforcement);
  /* the agent's reading rides along: EVENT or CHATTER, and which one answered */
  rows = rows.map((it) => ({ ...it, finder: _finder.assess(it, { model: _finderModel, report: _finderReport }),
                             redFlag: _fraud.classify(it) }));
  if (String(req.query.only || '').toUpperCase() === 'REDFLAG') rows = rows.filter((it) => it.redFlag);
  if (String(req.query.only || '').toUpperCase() === 'EVENT') rows = rows.filter((it) => it.finder.label === 'EVENT');
  const total = rows.length;
  const enforcementCount = rows.filter((it) => it.enforcement).length;
  rows = rows.slice(0, limit);
  let silence = null; try { silence = newsEngine.silence(); } catch (e) { silence = { error: e.message }; }
  const st = _nseRss.status();
  res.json({ ok: true, at: new Date().toISOString(), marketOpen: !!getMarketSession().inMarketHours, hours, total, shown: rows.length, enforcementCount, items: rows,
    sources: {
      media: silence && silence.sources ? silence.sources.map((x) => ({ id: x.id, name: x.name, status: x.status, why: x.why, lastOkAt: x.lastOkAt, lastNewItemAt: x.lastNewItemAt })) : [],
      mediaError: silence && silence.error ? silence.error : null,
      mediaRefreshSec: newsEngine.status().refreshSec, mediaLastRefresh: newsEngine.status().lastRefresh,
      filings: { name: st.source, lastOkAt: st.lastOkAt ? new Date(st.lastOkAt).toISOString() : null, lastError: st.lastError, read: filingsRead,
                 rows: st.rowsLastTime, note: st.note || 'NSE corporate-announcements RSS: the day\'s filings, read on the F&O scan and by this panel' },
    },
    builtAt: pack.at ? new Date(pack.at).toISOString() : null,
    rule: 'MEDIA = a news outlet\'s report (not an official filing); OFFICIAL = the company\'s own disclosure on NSE. '
        + 'Link check = the link\'s web address belongs to the named source. Items are only those naming an F&O stock.',
    grade: 'MEASURED times as the sources state them; stock attribution is by name match (docs/160: name matching has known false claims, corrected where measured)' });
});

app.get('/api/stock-options/symbol', async (req, res) => {
  const s = String(req.query.s || '').toUpperCase();
  if (!s) return res.status(400).json({ ok: false, error: 'pass ?s=SYMBOL' });
  let rec = _soStore.latest.get(s) || null;
  if ((!rec || req.query.refresh === '1') && getMarketSession().inMarketHours) { try { rec = await _soStore.refresh(s); } catch (e) { rec = { ok: false, reason: 'THREW', detail: e.message }; } }
  if (!rec) return res.json({ ok: false, symbol: s, reason: 'NO_RECORD', detail: 'not swept yet in this process, and the market is closed so no refresh was attempted' });
  res.json({ ok: true, record: rec, master: rec.master || _soMaster.get(s) || null });
});
/* THE STOCK-OPTION MONITOR: what has moved, and what is scheduled to.
 *
 * Two lists, kept apart because they are answered by different evidence.
 * MOVED is arithmetic on two readings of the same contract and predicts nothing.
 * COMING rests on one measurement, pooled over two windows: a scheduled F&O
 * board-meeting day moved >= 5% on 6.07% of 428 symbol-days against 2.43% on
 * non-meeting days of the SAME dates. That is the DAY being 2.50x more likely
 * (95% CI 1.71x-3.68x), not the size and not the side, and every row says so.
 * The 4.4x this comment used to quote was in-sample only and is retracted.
 */
app.get('/api/stock-options/movers', (req, res) => {
  const limit = Math.max(1, Math.min(210, Number(req.query.limit) || 40));
  const days = Math.max(1, Math.min(60, Number(req.query.days) || 7));
  const opts = {};
  for (const k of ['sinceOpenPct', 'sinceSweepPct', 'minPremium', 'ivPts']) {
    if (req.query[k] !== undefined && Number.isFinite(Number(req.query[k]))) opts[k] = Number(req.query[k]);
  }
  const moved = _mv.movers({ latest: _soStore.latest, dayFirst: _soStore.dayFirst, quotes: _soLastQuotes, opts });
  /* The forecast map ties each COMING row to the ledger row that will score it. */
  const scheduled = _mv.coming({ calendar: _calendar, days, latest: _soStore.latest,
                                 forecasts: (_foWatch.state && _foWatch.state.forecasted) || null });
  const only = String(req.query.verdict || '').toUpperCase();
  const rows = only ? moved.rows.filter((r) => r.verdict === only) : moved.rows;
  res.json({
    ok: true,
    moved: { ...moved, rows: rows.slice(0, limit), total: rows.length },
    coming: scheduled,
    sweep: _soStore.status(),
    quotes: { have: _soLastQuotes.size, note: _soLastQuotes.size ? null : 'no sweep has completed, so no underlying quote is shown beside any option' },
    note: 'MOVED is measured on the premium of the SAME ATM contract at two times. A null percentage '
        + 'means the two readings are not comparable and the row says why. COMING is a likelihood of '
        + 'the DAY, measured at 2.50x (95% CI 1.71x-3.68x, pooled over two windows), and carries '
        + 'neither a direction nor a size. An earlier version of this line said 4.4x, which was the '
        + 'in-sample window alone and did not replicate on a holdout.',
  });
});
app.get('/api/stock-moments', (req, res) => {
  const only = String(req.query.verdict || '').toUpperCase();
  const rows = only ? _soMoments.rows.filter((x) => x.verdict === only) : _soMoments.rows;
  res.json({ ok: true, at: _soMoments.at, sweep: _soMoments.sweep, counts: _soMoments.counts, quotes: _soMoments.quotes,
             rows: rows.slice(0, Number(req.query.limit) || 50), total: rows.length,
             note: _soMoments.at ? 'a MOMENT is three measured things together; UNEXPLAINED means no catalyst was found, not that none exists'
                                 : 'no sweep has completed in this process yet — nothing has been assessed' });
});

app.get('/api/fo-monitor/filings', async (req, res) => {
  /* BOUNDED. Caught by route-smoke, not by reading code: this route awaited a
     live exchange fetch whose own timeout is 25s, so it blew the 12s smoke
     budget and simply never answered. A page route must not inherit a third
     party's patience — the scan path can wait, a browser cannot.
     On the deadline we say the source is SLOW. That is a third answer, and it is
     neither "no filings" nor "the source is broken". */
  /* T40 (2026-10-12): the default wait is 3 s (was 8 s — with the event loop blocked elsewhere
     the 8 s timer itself fired late and the route missed route-smoke's 12 s). When the exchange
     is slow or refuses, the LAST SUCCESSFUL read is shown with its age (servedFrom LAST_GOOD,
     stale true) and the reason for not having a fresh one — never as if it were fresh, and
     never as an empty day. With no earlier read, the answer is ok:false with no rows, as before. */
  const budgetMs = Math.min(Number(req.query.waitMs) || 3000, 20000);
  /* T168: wait:false — while an exchange fetch is in flight and a last good read exists, answer at once (LAST_GOOD below) */
  const got = await _withDeadline(() => _nseAnn.fetch({ force: req.query.force === '1', wait: false }), budgetMs, 'nse-announcements');
  let r = got.ok ? got.value : !got.timedOut ? {
    ok: false, rows: [], at: null, reason: 'FETCH_THREW', cached: false,
    detail: `the fetch threw (${(got.error && got.error.message) || got.error}). This is NOT an empty day.`,
  } : {
    ok: false, rows: [], at: null, reason: 'SLOW_SOURCE',
    detail: `the exchange did not answer within ${budgetMs}ms. This is NOT an empty day, and it `
      + 'is not a failure yet — the fetch is still running and the next read may have it.',
    cached: false,
  };
  let servedFrom = r.ok ? (r.cached ? 'CACHE' : 'LIVE') : 'NONE';
  const lg = !r.ok && _nseAnn.lastGood();
  if (lg) {
    r = { ok: true, rows: lg.rows, at: lg.at, cached: true, reason: r.reason,
          detail: `${r.detail || r.reason} — showing the last successful read instead, ${Math.round((Date.now() - lg.at) / 1000)}s old.` };
    servedFrom = 'LAST_GOOD';
  }
  const ageSec = r.at ? Math.round((Date.now() - r.at) / 100) / 10 : null;
  res.json({
    computedAt: r.at ? new Date(r.at).toISOString() : null, ageSec,
    stale: servedFrom === 'LAST_GOOD' || servedFrom === 'NONE', servedFrom,
    /* `ok:false` means we could not look. `ok:true` with no rows means we looked
       and the exchange had nothing. Merging those is the defect this whole
       feature exists to avoid, so the reason travels with the rows. */
    ok: r.ok, rows: r.rows, count: r.rows.length, at: r.at, cached: !!r.cached,
    reason: r.reason, detail: r.detail,
    source: _nseAnn.status(),
    note: r.ok && !r.rows.length
      ? 'the exchange returned no filings — this is an answer, not a failure'
      : (!r.ok ? 'this is NOT an empty day. The source could not be read.' : null),
    feedsLane: true,
    feedsLaneNote: 'filings are unioned with the media headlines and run through the same lanes. '
      + 'They are NOT keyword-classified: the exchange states the category and the filer, so a '
      + 'filing carries tier A1 while a headline carries B.',
    /* What the LAST scan actually did with them. Without this the mapping gap is
       invisible: a category nobody has decided on produces no event, and silence
       from a working source is the one failure this feature exists to prevent. */
    lastScan: _foLastFilings,
    mapping: _foFilings.status(),
  });
});

/* WHAT ONE STOCK HAS FILED, AND WHETHER ANY OF IT IS A CATALYST AT ALL.
   (docs/164 item 2 / the owner's item 3.)

   The per-symbol announcements API returns ~20 market-wide rows per call and
   would need 210 calls to cover the F&O universe. The exchange's RSS filing
   feed returned 976-1008 rows in ONE call on 2026-09-16, each with a timestamp
   to the second and the exchange's own category, so this route reads THAT and
   filters it, rather than polling per symbol.

   THE CATEGORY FILTER IS THE POINT. Of the 21 pre-open filings found behind
   otherwise silent big moves, 13 were categories already decided NOT to be
   catalysts - newspaper reprints, investor-meet notices, general updates.
   Without the filter this list is noise with a filing's authority on it.

   This route does NOT fetch: it reads what the last scan collected and says how
   old that is. An unread feed answers ok:false with a reason, never an empty
   list, because "this stock has filed nothing" and "we have not looked" are
   different answers and only one of them is about the company. */
app.get('/api/fo-monitor/filings-by-stock', (req, res) => {
  const st = _nseRss.status();
  const never = !st.stats || st.stats.calls === 0;
  const hours = Math.max(1, Math.min(168, Number(req.query.hours) || 24));
  const since = Date.now() - hours * 3600000;
  const sym = String(req.query.symbol || '').trim().toUpperCase();
  const cat = String(req.query.category || '').trim();
  const want = String(req.query.verdict || '').trim().toUpperCase();
  const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));

  if (never || !st.lastOkAt) {
    return res.json({ ok: false, reason: never ? 'NEVER_CALLED' : 'NO_SUCCESSFUL_READ', rows: [], count: 0,
      source: st, lastError: st.lastError || null,
      note: 'the filing feed has not been read successfully in this process. This is NOT "no filings" for any '
          + 'stock; nothing has been looked at. It is read on the F&O scan.' });
  }

  /* Attributed rows only - foRows() keeps rows whose company name resolved to at
     least one F&O symbol. The unattributed remainder is reported as a count
     below, because a stock missing from this list because its NAME did not match
     is a different failure from a stock that filed nothing. */
  const all = _nseRss.foRows(since).map((r) => ({ ...r, mapping: _FE.classify(r.category) }));
  let rows = all;
  if (sym) rows = rows.filter((r) => (r.symbols || []).includes(sym));
  if (cat) rows = rows.filter((r) => String(r.category || '').trim().toLowerCase() === cat.toLowerCase());
  if (want) rows = rows.filter((r) => r.mapping.verdict === want);

  const tally = (list, key) => list.reduce((m, r) => { const k = key(r); m[k] = (m[k] || 0) + 1; return m; }, {});
  const bySymbol = {};
  for (const r of rows) for (const s of (r.symbols || [])) bySymbol[s] = (bySymbol[s] || 0) + 1;

  res.json({
    ok: true,
    query: { symbol: sym || null, category: cat || null, verdict: want || null, hours, limit },
    count: rows.length,
    rows: rows.slice(0, limit),
    truncated: rows.length > limit,
    /* The five verdicts, over the WHOLE window before the query filters, so the
       denominator of "is any of this a catalyst" is visible. */
    verdicts: tally(all, (r) => r.mapping.verdict),
    categories: tally(all, (r) => r.mapping.category || '(none)'),
    bySymbol,
    window: { hours, since: new Date(since).toISOString(), attributedInWindow: all.length },
    feed: { lastOkAt: st.lastOkAt ? new Date(st.lastOkAt).toISOString() : null,
            ageMin: st.lastOkAt ? Math.round((Date.now() - st.lastOkAt) / 60000) : null,
            rowsLastTime: st.rowsLastTime, lastCounts: st.lastCounts, attribution: st.attribution,
            lastError: st.lastError || null },
    mapping: _foFilings.status(),
    note: 'MAPPED = the exchange category is a decided catalyst class. NOT_A_CATALYST = decided it is not, '
        + 'with the reason on the row. UNREADABLE = decided it MAY be material, but the category does not '
        + 'say which way and the answer is in an attachment this pipeline does not open - its silence is '
        + 'not evidence that nothing happened. UNMAPPED = never decided - a worklist entry, NOT a decision. '
        + 'NO_CATEGORY = the feed carried no category and none was guessed from the prose. '
        + 'A stock absent from this list either filed nothing, or its company name did not resolve to a '
        + 'ticker; feed.lastCounts shows how many rows went unattributed.',
  });
});

/* The ten agents: who they are, what each one asks, and what the last run said. */
app.get('/api/fo-monitor/agents', (_req, res) => {
  const a = _foLast.agents || null;
  res.json({
    ok: true,
    /* PROBED, not merely present. `aiAvailable()` returns `reason: null` for a
       key that is set and dead, and the panel rendered that as "Model: on" while
       every call came back HTTP 401 — measured 2026-09-09, docs/129. The probe
       is the cached one the readiness route already runs, so this costs nothing
       per request and NOT_PROBED is never reported as working. */
    model: _modelHealth(),
    /* HOW EACH AGENT IS ACTUALLY READING RIGHT NOW. `mode` is what it was built
       as; `readingMode` is what happens today: 'model' when a probed model works,
       'rules' when it does not and fo-rules answers the lane question, 'computed'
       for agent 9, 'none' for an agent with neither (agent 10 with the model off).
       Until 2026-09-17 the page could only say "could not assess" for eight lanes. */
    agents: (() => {
      const m = _modelHealth();
      const works = !!(m && m.works);
      return foAgents.AGENTS.map((x) => ({ n: x.n, id: x.id, name: x.name, mode: x.mode,
        question: x.question, laneId: x.laneId, note: x.note || null,
        rules: !!(x.laneId && foRules.has(x.laneId)),
        readingMode: x.mode === 'computed' ? 'computed' : works ? 'model'
          : (x.laneId && foRules.has(x.laneId)) ? 'rules' : 'none' }));
    })(),
    modelOffBySetting: (() => { const m = _modelHealth(); return !!(m && m.enabled === false); })(),
    laneCheck: _foLast.agentCheck || null,
    lastRun: _foLast.at,
    rows: a ? a.rows : [],
    tally: a ? a.tally : null,
    clampedToWait: a ? a.clampedToWait : null,
    quotesMissing: a ? a.quotesMissing : null,
    quoteError: a ? a.quoteError : null,
    grade: 'OPINION — every field under a row\'s `reading` is written by a language model. The '
         + '`computed.gates` block beside it is measured. They must never be merged.',
    theNumber: 'a `likelihood` is a degree of belief in the row\'s stated SCENARIO, 0-100. It is NOT '
             + 'a probability that the stock falls. The design forbids bare direction probability as '
             + 'certainty language; a scenario with an invalidation, recorded and later scored, is '
             + 'not that. See /api/fo-monitor/calibration for whether it has been scored yet.',
    clamp: 'a directional stance requires ALL of: confirmation PRICE_VOLUME_ONLY, already-priced '
         + 'FRESH, and contradiction not CONTRADICTED. Any UNEVALUABLE is a refusal, not a pass. '
         + 'Per-stock OI is absent here, so even a passing clamp is NOT the design\'s full '
         + 'price-volume-OI confirmation.',
  });
});

/* Whether the numbers this system states have ever been checked. */
app.get('/api/fo-monitor/calibration', (_req, res) => {
  const rep = foCalibration.report();
  res.json({
    ok: true, ...rep,
    ledger: 'data/fo-calibration.json (override with FO_CALIBRATION_FILE)',
    lastResolve: _foResolveLast,
    resolverNote: 'the resolver runs on the same 60-second scan tick, 08:00-17:00 IST, and fetches '
                + 'prices ONLY when a forecast has actually come due. A forecast whose horizon passes '
                + 'outside that window is scored at the next run, and `resolvedAt` on the row records '
                + 'when that was — so the lag is visible rather than assumed away.',
    horizons: foCalibration.HORIZON_MS,
    whatThisIs: 'every likelihood an agent states is recorded here with its scenario, its anchor '
              + 'price and the moment it can be checked, then resolved to HIT / MISS / UNRESOLVABLE '
              + 'against real prices. UNRESOLVABLE is not a miss: folding it in would make the hit '
              + 'rate depend on feed uptime.',
    whyNoRate: rep.status === 'CALIBRATED' ? null
      : `no hit rate is published below ${foCalibration.MIN_RESOLVED} scored forecasts. A percentage `
      + 'from a handful of cases is theatre, and publishing one would be exactly the unverified '
      + 'accuracy claim this project forbids.',
  });
});

/* The reading layer, on its own, so a reader can inspect what the model said and
   what the code did with it WITHOUT waiting for a message to arrive. */
app.get('/api/fo-monitor/analyst', (_req, res) => {
  const a = _foLast.analyst || null;
  res.json({
    ok: true,
    /* PROBED, not merely present. `aiAvailable()` returns `reason: null` for a
       key that is set and dead, and the panel rendered that as "Model: on" while
       every call came back HTTP 401 — measured 2026-09-09, docs/129. The probe
       is the cached one the readiness route already runs, so this costs nothing
       per request and NOT_PROBED is never reported as working. */
    model: _modelHealth(),
    lastRun: _foLast.at,
    rows: a ? a.rows : [],
    tally: a ? a.tally : null,
    modelCalls: a ? a.modelCalls : null,
    reusedReadings: a ? a.reusedReadings : null,
    clampedToWait: a ? a.clampedToWait : null,
    cacheSize: _foReadCache.size,
    grade: 'OPINION — every field under each row\'s `reading` is written by a language model from a '
         + 'media headline. It is not measured and must never be merged with the `computed` block.',
    clamp: `a directional stance is published only when the derivatives confirmation is `
         + `${foAnalyst.STANCE_PERMITTING.join('/')}. Anything else is WAIT, whatever the model proposed. `
         + 'This repository carries an INDEX option chain only, so a single-stock catalyst can never '
         + 'reach that state — every one of them clamps, and clampedToWait counts it.',
    outcomes: {
      OK: 'the model answered in the required shape',
      UNKNOWN: 'it read the headline and says it does not support a reading',
      MALFORMED: 'it answered outside the closed vocabulary; its text is kept, not guessed at',
      UNAVAILABLE: 'no answer was obtained — disabled, keyless, errored or timed out. '
                 + 'This is NOT an all-clear.',
    },
  });
});

app.post('/api/fo-monitor/scan', express.json(), async (_req, res) => {
  await _foScan({ force: true });
  res.json({ ok: !_foLast.error, ...(_foLast) });
});

/* The bot's own inbox — the delivery channel. It needs no token and cannot be
   switched off. */
app.get('/api/alerts/inbox', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  res.json({ ok: true, ...alerter.inbox({ limit, unreadOnly: req.query.unread === '1' }) });
});

app.post('/api/alerts/read', express.json(), (req, res) => {
  const ids = [].concat(req.body && req.body.ids || []);
  if (!ids.length) return res.status(400).json({ ok: false, error: 'ids required' });
  res.json({ ok: true, ...alerter.markRead(ids) });
});

app.get('/api/alerts/status', (_req, res) =>
  res.json({ ok: true, ...alerter.status(), recent: alerter.inbox({ limit: 20 }).rows }));

/* Send one test alert, so "is it wired?" is answerable without waiting for a
   real event. Gated like every other mutating route — it costs a message. */
app.post('/api/alerts/test', express.json(), async (req, res) => {
  const note = String((req.body || {}).note || 'manual test').slice(0, 200);
  /* A fresh id every time: a test the operator repeats must actually send, and
     de-duplicating it would make a working transport look broken. */
  const out = await alerter.send({
    id: `test:${Date.now()}`, kind: 'test',
    title: 'Antigravity test alert',
    body: `${note}\n\nIf you can read this, delivery works.`,
  });
  res.status(out.delivered ? 200 : 503).json({ ok: out.delivered, ...out, status: alerter.status() });
});

/* F&O NEWS RADAR (news-engine/): polls the same public RSS feeds itself, matches each item to an NSE F&O
   symbol and scores it 1-10 with +/- and CALL/PUT/WAIT. INFO_ONLY, paper only, no AI call, no Dhan call.
   Mounted under /api/fno-news so the existing /api/news routes are untouched. Alerts go to the bot inbox.
   Off with NEWS_RADAR=0. The Feeder webhook stays 404 unless FEEDER_WEBHOOK_SECRET is set (APPROVALS row). */
try {
  if (process.env.NEWS_RADAR !== '0') {
    const { createNewsEngine } = require('./news-engine/engines/news');
    const _radar = createNewsEngine({
      watchlist: require('./news-engine/config/news/watchlist.json'),
      getPrice: () => null,   // no stock quote cache exists to read; priceAtSeen stays null (null is not 0)
      alert: (msg, item) => { alerter.send({ id: `fno-news:${item && item.key}`, kind: 'fno-news', title: String(msg).slice(0, 120), body: String(msg) }).catch(() => {}); },
    });
    app.use(_radar.router(express, { prefix: '/api/fno-news' }));
    _radar.start();
    console.log('[news-radar] started — /news-radar.html, /api/fno-news/*');
  }
} catch (e) { console.error('[news-radar] NOT started:', e.message); }

app.get('/api/stock-agents', (_req, res) => _saGuard(res, () => {
  const store = stockAgents.load();
  const ai = require('./claude-ai').aiAvailable();
  res.json({
    ok: true,
    agents: store.agents,
    slices: stockAgents.SLICES,
    limits: stockAgents.LIMITS,
    verdicts: stockAgents.VERDICTS,
    /* Said up front, so the page can warn BEFORE the operator writes an agent
       that will only ever answer UNAVAILABLE. */
    ai: { available: ai.enabled && ai.keyPresent, model: ai.model, reason: ai.reason },
  });
}));

app.post('/api/stock-agents', express.json(), (req, res) => _saGuard(res, () =>
  _saReply(res, stockAgents.mutate((st) => stockAgents.createAgent(st, req.body || {})))));

app.patch('/api/stock-agents/:id', express.json(), (req, res) => _saGuard(res, () =>
  _saReply(res, stockAgents.mutate((st) => stockAgents.updateAgent(st, req.params.id, req.body || {})))));

app.delete('/api/stock-agents/:id', (req, res) => _saGuard(res, () =>
  _saReply(res, stockAgents.mutate((st) => stockAgents.deleteAgent(st, req.params.id)))));

app.post('/api/stock-agents/run', express.json(), async (req, res) => {
  const q = String((req.body || {}).symbol || (req.body || {}).q || '').trim();
  if (!q) return res.status(400).json({ ok: false, error: 'pass { symbol }' });

  let store;
  try { store = stockAgents.load(); }
  catch (e) { return res.status(500).json({ ok: false, error: e.message }); }

  const enabled = store.agents.filter((a) => a.enabled);
  if (!enabled.length) return res.json({ ok: true, symbol: q, results: [], tally: null,
    note: 'no agents are enabled — nothing was asked, which is different from nothing being found' });

  /* The same analyzer the deep report uses, called directly rather than over
     HTTP. A loopback request would double the broker calls and would be the one
     caller that cannot be gated. */
  let report;
  try {
    const mod = require('yahoo-finance2');
    const YF = mod.default || mod;
    const yf = (typeof YF === 'function') ? new YF() : YF;
    try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (e) { _noteCatch('yahoo-suppress', e); }
    /* Required here rather than relying on the const declared ~1,100 lines below.
       It only ever runs at request time so the ordering is fine today, but a
       route that moved would fail with a TDZ ReferenceError and be reported as a
       broken analyzer. */
    report = await require('./stock-analyst').analyze(q, { newsItems: newsEngine.items, yf, deep: true });
  } catch (e) {
    return res.status(502).json({ ok: false, error: `could not build the deep report: ${e.message}` });
  }
  if (!report || !report.ok) {
    return res.status(404).json({ ok: false, error: (report && report.error) || `no report for "${q}"` });
  }

  const run = await stockAgents.runAll(enabled, report);
  res.json({
    ok: true,
    symbol: report.symbol,
    at: new Date().toISOString(),
    ...run,
    /* The report's own verdict travels alongside, NEVER merged. One is computed
       from disclosed parameters; the others are model opinions. Two things
       produced differently must not arrive wearing the same name — the same rule
       that put ivSource and the per-Greek *Src markers on the option chain. */
    reportVerdict: report.verdict || null,
    grades: { agents: 'OPINION — language model', reportVerdict: report.verdict ? 'computed from disclosed parameters' : null },
  });
});

app.get('/api/watchlists', (_req, res) => {
  const read = watchlists.load();
  if (!read.ok) return res.status(500).json({ ok: false, reason: read.reason, corrupt: true });
  res.json({ ok: true, lists: read.store.lists, limits: watchlists.LIMITS });
});

app.post('/api/watchlists', (req, res) =>
  _wlReply(res, watchlists.mutate((s) => watchlists.createList(s, req.body?.name))));

app.patch('/api/watchlists/:id', (req, res) =>
  _wlReply(res, watchlists.mutate((s) => watchlists.renameList(s, req.params.id, req.body?.name))));

app.delete('/api/watchlists/:id', (req, res) =>
  _wlReply(res, watchlists.mutate((s) => watchlists.deleteList(s, req.params.id))));

app.post('/api/watchlists/:id/symbols', (req, res) =>
  _wlReply(res, watchlists.mutate((s) =>
    watchlists.addSymbol(s, req.params.id, req.body?.symbol, { known: _knownSymbols }))));

app.delete('/api/watchlists/:id/symbols/:symbol', (req, res) =>
  _wlReply(res, watchlists.mutate((s) =>
    watchlists.removeSymbol(s, req.params.id, req.params.symbol))));

/* ProPicks rows for a batch of symbols, so a watchlist page makes one call
 * instead of one per row. A symbol with no ProPicks row comes back with
 * ok:false and its reason — never as an empty row, which on screen is
 * indistinguishable from a row whose numbers are all zero. */
/* Live quotes for a watchlist, in one call.
 *
 * Yahoo's quote() takes an array, so N symbols cost one request rather than N.
 * Three things this route refuses to do:
 *
 *   - Return 0 for a symbol it could not price. A zero renders as a number and
 *     reads as "this stock is worth nothing". Missing comes back ok:false with a
 *     reason, and the page prints the reason.
 *   - Present a stale price as a live one. `marketState` is passed through
 *     verbatim, so the page can say "last close" on a Sunday instead of showing
 *     Friday's number as if it were ticking.
 *   - Hide a partial answer. `asked` and `answered` are both reported, so a
 *     batch that silently dropped half the list is visible rather than looking
 *     like a short watchlist.
 */
app.get('/api/watchlists/quotes', async (req, res) => {
  const symbols = String(req.query.symbols || '')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 250);
  if (!symbols.length) return res.json({ ok: true, quotes: {}, asked: 0, answered: 0 });

  const quotes = {};
  try {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });

    /* A quote is only usable if it agrees with itself. Measured 2026-09-01:
       INDIGRID.NS returned 140.06 while reporting its own 52-week low as 161.01
       — a price below its own floor, which cannot happen. The same trust on
       INDIGRID.BO returned 174.88 inside a range of 161.8–180.96. Without this
       check the page showed a real symbol at a price 20% under the truth, and
       nothing about it looked wrong. */
    const shape = (r, exchange) => {
      const price = Number(r.regularMarketPrice);
      if (!(price > 0)) return null;                 // no price is not a price of zero
      const lo = Number(r.fiftyTwoWeekLow), hi = Number(r.fiftyTwoWeekHigh);
      const contradicts = Number.isFinite(lo) && Number.isFinite(hi) &&
                          (price < lo * 0.999 || price > hi * 1.001);
      if (contradicts) return { contradicts, lo, hi, price, exchange };
      return {
        ok: true, price, exchange,
        change: Number(r.regularMarketChange ?? 0),
        changePct: Number(r.regularMarketChangePercent ?? 0),
        dayHigh: Number(r.regularMarketDayHigh) || null,
        dayLow: Number(r.regularMarketDayLow) || null,
        prevClose: Number(r.regularMarketPreviousClose) || null,
        wk52Low: Number.isFinite(lo) ? lo : null,
        wk52High: Number.isFinite(hi) ? hi : null,
        /* REGULAR means the number is ticking. Anything else means it is the
           last print, and the page must say so. */
        marketState: r.marketState || null,
        at: r.regularMarketTime ? new Date(r.regularMarketTime).toISOString() : null,
        currency: r.currency || null,
      };
    };

    const pull = async (suffix, wanted) => {
      const of = new Map(wanted.map((s) => [`${s}${suffix}`, s]));
      const raw = await _withTimeout(
        yf.quote([...of.keys()], undefined, { validateResult: false }),
        Math.max(QUOTE_TIMEOUT_MS, 8000), `Yahoo watchlist quotes ${suffix}`);
      const out = new Map();
      for (const r of (Array.isArray(raw) ? raw : [raw]).filter(Boolean)) {
        const sym = of.get(r.symbol);
        if (sym) out.set(sym, shape(r, suffix === '.NS' ? 'NSE' : 'BSE'));
      }
      return out;
    };

    const nse = await pull('.NS', symbols);
    /* Only the symbols NSE could not answer honestly are asked of BSE, so the
       normal case still costs one request. */
    const retry = symbols.filter((s) => !nse.get(s)?.ok);
    const bse = retry.length ? await pull('.BO', retry).catch(() => new Map()) : new Map();

    for (const s of symbols) {
      const a = nse.get(s), b = bse.get(s);
      if (a?.ok) { quotes[s] = a; continue; }
      if (b?.ok) { quotes[s] = b; continue; }
      const bad = a?.contradicts ? a : (b?.contradicts ? b : null);
      if (bad) {
        quotes[s] = { ok: false, reason:
          `quote refused: ${bad.exchange} reported ${bad.price} against its own 52-week range ${bad.lo}–${bad.hi}, which cannot both be true` };
      }
    }
  } catch (e) {
    /* One failed batch is one failed batch — every symbol is unknown, and none
       of them is zero. The page shows the reason on each row. */
    for (const s of symbols) quotes[s] = { ok: false, reason: `quote lookup failed: ${e.message}` };
    return res.json({ ok: true, quotes, asked: symbols.length, answered: 0, batchFailed: true });
  }

  for (const s of symbols) {
    if (!quotes[s]) quotes[s] = { ok: false, reason: 'no quote returned for this symbol' };
  }
  res.json({
    ok: true, quotes, asked: symbols.length,
    answered: Object.values(quotes).filter((q) => q.ok).length,
  });
});

/* Did the picks work? Answerable only where the ENTRY ANCHOR can be corroborated
   against the real close on the stated pick date. Measured 2026-09-08: 0 of 13
   anchors in data/investing-propicks.json survive that check, so no return and no
   average is reported for any of them. See docs/122. */
app.get('/api/propicks/track', async (_req, res) => {
  try {
    /* Read, not require(). A data file is not a module: require() would make a
       fresh clone fail to boot (test/repo-integrity.test.js C1c-0a), and it
       caches, so an imported list would not be seen until a restart. An ABSENT
       file is a legitimate state — nobody has imported a pick list yet — and it
       is reported as that rather than as an error. */
    const f = dataPath('investing-propicks.json', 'PROPICKS_FILE');
    let store;
    try {
      store = JSON.parse(require('fs').readFileSync(f, 'utf8'));
    } catch (e) {
      return res.json({ ok: true, rows: [], total: 0, measurable: 0, aggregate: null,
        status: e.code === 'ENOENT' ? 'NO_LIST' : 'UNREADABLE',
        note: e.code === 'ENOENT'
          ? 'no pick list has been imported. That is not an empty result — nothing has been looked at.'
          : `the pick list could not be read (${e.message}). That is NOT an empty list.` });
    }
    const out = await propicksTrack.track(store.stocks || {});
    res.json({ ok: true, source: store.source || null, updatedAt: store.updatedAt || null, ...out,
      credentials: 'none. Investing.com publishes no retail API, and this path uses an export the '
                 + 'user copies plus Yahoo prices, which need no login.' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

/* Ingest a pasted export. No credential, and it never invents a pick date. */
app.post('/api/propicks/import', express.text({ type: '*/*', limit: '512kb' }), (req, res) => {
  const parsed = propicksTrack.parseExport(typeof req.body === 'string' ? req.body : '');
  if (!parsed.ok) return res.status(400).json(parsed);
  res.json({ ...parsed,
    next: 'Nothing is written yet — review `warn` and `columnsUsed` first. A defaulted pick date is '
        + 'exactly what made the existing file unmeasurable.' });
});

/* The buy-low + trailing-stop measurement. RESTATED, not recomputed: a full pass
   is 4.29M candles. `measuredAt` travels with it so a stale figure cannot pass as
   a fresh one. Nothing here is wired to trade — the measurement is why. */
app.get('/api/buylow-research', (_req, res) => {
  try {
    res.json({ ok: true, ...require('./bt-buylow-trail').measured() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/propicks/rows', (req, res) => {
  const symbols = String(req.query.symbols || '')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 250);
  const rows = {};
  for (const s of symbols) {
    try { rows[s] = investingPro.forSymbol(s); }
    catch (e) { rows[s] = { ok: false, symbol: s, reason: `lookup failed: ${e.message}` }; }
  }
  res.json({ ok: true, rows, covered: Object.keys(rows).length });
});

/* The whole list, once, for the browser page to filter locally.
   5,798 rows is small enough to send in one response and filter client-side;
   paging it would mean a round trip per keystroke for no benefit. */
/* ── SCREENER ─────────────────────────────────────────────────────────────────
   A Screener.in-style query language over the stock universe. Research, the
   measured field coverage and the units trap are in docs/090.

   The three routes are READ-ONLY. /api/screener/run is a POST only because a
   query is too long for a URL and belongs in a body — it changes no state, and
   when route-guard is installed it belongs on the allowlist for that reason
   rather than being gated as if it moved money.

   /api/screener/fetch DOES change state (it writes the cache) and DOES call an
   external vendor, so it is gated. */
const { ScreenerData, toYahooSymbol } = require('./screener-data');
const screenerQuery = require('./screener-query');
const screenerFields = require('./screener-fields');
const screenerBacktest = require('./screener-backtest');
const screenerData = new ScreenerData();

app.get('/api/screener/fields', (req, res) => {
  res.json({ ok: true, ...screenerFields.describe(), cache: screenerData.status() });
});

app.post('/api/screener/run', (req, res) => {
  const q = String((req.body && req.body.query) || '').trim();
  if (!q) return res.status(400).json({ ok: false, error: 'no query' });

  const u = stockUniverse.load();
  if (u.error) return res.status(503).json({ ok: false, error: u.error });

  /* Default to the F&O names: they are the ones with liquid options, which is
     what this platform trades. Screening 5,798 instruments the platform cannot
     act on would be a longer wait for a less useful answer. */
  const wantAll = String(req.body.scope || 'fno') === 'all';
  const picked = u.stocks.filter((r) => wantAll || r.f === 1);
  const symbols = picked.map((r) => toYahooSymbol(r.s, r.e));
  const nameOf = new Map(picked.map((r) => [toYahooSymbol(r.s, r.e), r.n]));

  const { rows, neverFetched, asOf } = screenerData.rowsFor(symbols);
  for (const r of rows) r.name = nameOf.get(r.symbol) || null;

  let result;
  try {
    result = screenerQuery.screen(q, rows, screenerFields.fieldNames(), { typeOf: screenerFields.typeOf });
  } catch (e) {
    const why = e.word ? screenerFields.unavailableReason(e.word) : null;
    return res.status(400).json({
      ok: false, error: e.message, at: e.at ?? null, word: e.word || null,
      unavailableReason: why,        // names WHY a known-missing ratio is missing
    });
  }

  res.json({
    ok: true,
    query: q,
    scope: wantAll ? 'all' : 'fno',
    counts: result.counts,
    /* neverFetched is NOT folded into unevaluable: "we have never looked at this
       symbol" and "the vendor does not carry this field" are different facts and
       call for different actions — one is a fetch, the other is a query change. */
    neverFetched: { count: neverFetched.length, sample: neverFetched.slice(0, 20) },
    asOf,
    fieldsUsed: result.fieldsUsed,
    missingByField: result.missingByField,
    matched: result.matched.slice(0, 300),
    unevaluable: result.unevaluable.slice(0, 100),
  });
});

/* Read-only. Refuses any field that cannot be rebuilt from bars — see
   screener-backtest.js. The refusal is the feature, so it returns 400 with the
   reason rather than quietly dropping the condition. */
app.post('/api/screener/backtest', (req, res) => {
  const q = String((req.body && req.body.query) || '').trim();
  if (!q) return res.status(400).json({ ok: false, error: 'no query' });

  const universe = screenerData.universeWithBars();
  if (!universe.length) {
    return res.status(503).json({
      ok: false,
      error: 'no cached bars — run POST /api/screener/fetch {"bars":true} first',
    });
  }

  const sessions = Math.min(Math.max(Number(req.body.sessions) || 20, 1), 120);
  const dates = Array.isArray(req.body.asOfDates) && req.body.asOfDates.length
    ? req.body.asOfDates.slice(0, 24)
    : screenerBacktest.monthlyDates(universe, sessions);

  try {
    const r = screenerBacktest.backtest({ queryText: q, universe, asOfDates: dates, sessions });
    res.json({ ok: true, universeSize: universe.length, ...r });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message, word: e.word || null });
  }
});

app.post('/api/screener/fetch', control('screener-fetch'), async (req, res) => {
  const u = stockUniverse.load();
  if (u.error) return res.status(503).json({ ok: false, error: u.error });
  const wantAll = String((req.body && req.body.scope) || 'fno') === 'all';
  const picked = u.stocks.filter((r) => wantAll || r.f === 1);
  const limit = Math.min(Number(req.body && req.body.limit) || 250, 600);
  const symbols = picked.slice(0, limit).map((r) => toYahooSymbol(r.s, r.e));
  try {
    const r = await screenerData.fetchInto(symbols, {
      deep: req.body && req.body.deep === true,
      bars: req.body && req.body.bars === true,
      // A caller may force a refresh. Absent, the module's own default applies —
      // this route does not invent one.
      ...(Number.isFinite(Number(req.body && req.body.maxAgeMs))
        ? { maxAgeMs: Number(req.body.maxAgeMs) } : {}),
    });
    res.json({ ok: true, ...r, errors: r.errors.slice(0, 25), cache: screenerData.status() });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

app.get('/api/stock/universe/all', (req, res) => {
  const u = stockUniverse.load();
  if (u.error) return res.status(503).json({ ok: false, error: u.error });
  res.json({
    ok: true, builtAt: u.builtAt, source: u.source, counts: u.counts,
    stocks: u.stocks.map(r => ({ symbol: r.s, name: r.n, exchange: r.e, board: r.t, fno: r.f === 1 })),
  });
});

/* ── INDEX TICKER — every index this system knows, in one call ────────────────
   Powers the strip that sits on top of every page (public/js/ticker.js).

   The instrument list and the broker keys come from the REGISTRY, not from a
   list typed here. That matters twice over: the registry is broker-verified, and
   it already held the correct FINNIFTY key — `NSE_INDEX|Nifty Fin Service`,
   singular "Service" — which the obvious guess ("Nifty Fin Services") does not
   resolve to. Verified against the live broker on 2026-07-29: five of six keys
   answered on the first attempt and FINNIFTY needed that exact spelling.

   ONE broker call for all six, cached, because this strip renders on every page
   and every open tab would otherwise multiply the traffic. Six indices × N tabs
   is the shape that produced 458 rate-limit refusals before the governance work.

   `tradingEnabled` is passed through so the strip can show that three of the six
   are watched but NOT traded by any engine here. Showing a price beside a name
   implies nothing about whether this system trades it, and the difference is
   worth stating rather than leaving to be assumed. */
const _idxCache = { at: 0, data: null, promise: null };
const IDX_CACHE_MS = 4000;

async function _refreshIndexSnapshot() {
    if (_idxCache.data && Date.now() - _idxCache.at < IDX_CACHE_MS) return { ..._idxCache.data, cached: true };
    if (_idxCache.promise) return _idxCache.promise;
    const registry = require('./instrument-registry');
    const names = registry.allInstruments();
    const metas = names.map(n => ({ inst: n, ...registry.catalog(n) }));

    _idxCache.promise = (async () => {
      let quotes = {};
      let quoteError = null;
      let receivedAt = null;
      try {
        quotes = await live.getIndexQuotes(metas.map(m => m.underlyingKey).filter(Boolean));
        receivedAt = Date.now();
      } catch (e) { quoteError = e.message; }

      // Dhan returns uppercase keys; Upstox preserves mixed-case registry keys.
      // Normalize both sides once so Nifty 50/Bank/Fin Service are not lost.
      const indices = dashboardData.normalizeIndexQuotes(metas, quotes, {
        now: Date.now(), receivedAt, connector: CONNECTOR_NAME, marketOpen: getMarketSession().inMarketHours,
      });
      for (const quote of indices) if (quote.price !== null && quote.updatedAt) {
        _observeIndexQuote(quote.inst, { ...quote, at: Date.parse(quote.updatedAt) }, CONNECTOR_NAME);
      }

      const out = {
        ok: true,
        indices,
        quoted: indices.filter(i => i.price !== null).length,
        total: indices.length,
        // A failed source read is visible alongside the missing quotes.
        error: quoteError || (indices.some(i => i.price === null) ? 'Some index quotes were not returned' : null),
        ts: new Date().toISOString(),
      };
      _idxCache.at = Date.now(); _idxCache.data = out;
      return out;
    })();
    const promise = _idxCache.promise;
    try { return await promise; }
    finally { if (_idxCache.promise === promise) _idxCache.promise = null; }
}

// Collect a genuine batch at boot and throughout the trading session. A home
// page never needs to warm the data by hitting the legacy quote routes. Closed
// sessions reuse the one snapshot; an unavailable source retries once a minute.
async function _pollDashboardIndices() {
  const now = Date.now(), last = _idxCache.data;
  const sameDay = last && _istDateStr() === new Date(Date.parse(last.ts) + 330 * 60000).toISOString().slice(0, 10);
  const session = getMarketSession();
  if (!session.inMarketHours && sameDay && (last.quoted > 0 || now - _idxCache.at < 60000)) return;
  await _refreshIndexSnapshot();
}
setTimeout(() => { liveConnectPromise.then(() => _pollDashboardIndices()).catch(() => {}); }, 5000).unref?.();
// cadence MARKET_DATA_POLL_MS — rides the market-data poller's own clock (search
// `_pollDashboardIndices().catch` above) instead of a second timer at the same period.

app.get('/api/indices', async (_req, res) => {
  try { res.json(await _refreshIndexSnapshot()); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// The home dashboard reads local snapshots only. Opening another browser tab
// therefore adds no quote/chain calls and cannot consume the broker rate limit.
app.get('/api/dashboard', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const now = Date.now(), safe = fn => { try { return fn(); } catch (_) { return null; } };
    const registry = require('./instrument-registry');
    const metas = registry.allInstruments().map(inst => ({ inst, ...registry.catalog(inst) }));
    const quotes = Object.fromEntries(metas.map(meta => [meta.inst, []]));
    const add = (inst, quote) => { if (quote && quotes[inst]) quotes[inst].push(quote); };
    const feedItems = [];
    const indexIds = DhanConnector.INDEX || {};
    for (const [name, moduleName] of [['Dhan', './dhan-tick-feed'], ['Upstox', './upstox-tick-feed']]) {
      const feed = safe(() => require(moduleName).peek());
      if (!feed) { feedItems.push({ name, present: false, live: false }); continue; }
      const status = safe(() => feed.status(now));
      feedItems.push({ name, present: true, ...(status || { live: false }) });
      for (const meta of metas) {
        const id = indexIds[meta.inst] && indexIds[meta.inst].id;
        const key = name === 'Dhan' ? `IDX_I:${id}` : safe(() => feed.map.get(`IDX_I:${id}`)) || meta.underlyingKey;
        const quote = safe(() => feed.last.get(key));
        if (quote) add(meta.inst, { price: quote.last_price, at: quote.at,
          timestampBasis: 'receipt',
          prevClose: quote.prevClose, high: quote.ohlc && quote.ohlc.high,
          low: quote.ohlc && quote.ohlc.low, source: `${name.toLowerCase()}_ws` });
      }
    }
    for (const meta of metas) {
      add(meta.inst, _indexObservations.get(meta.inst));
      // Connector caches have a source receipt time, unlike the legacy startup
      // defaults (_livePrice etc.), which are deliberately not read here.
      const cached = safe(() => live._quoteCache && live._quoteCache.get(meta.inst));
      if (cached) add(meta.inst, { ...cached, source: CONNECTOR_NAME });
      const priceCached = safe(() => live._priceCache && live._priceCache[meta.inst]);
      if (priceCached) add(meta.inst, { ...priceCached.data, at: priceCached.at, source: CONNECTOR_NAME });
      const strip = _idxCache.data && _idxCache.data.indices.find(index => index.inst === meta.inst);
      if (strip && strip.price !== null) add(meta.inst, { ...strip, at: dashboardData.timestamp(strip.updatedAt) });
    }
    const histories = {};
    for (const meta of metas) {
      const points = [...(_indexCandleHistory[meta.inst] || [])];
      for (const [key, candles] of Object.entries(_chartCandleCache)) if (key.startsWith(`${meta.inst}:`)) points.push(...dashboardData.historyFromCandles(candles, { now }));
      if (_psCandleCache[meta.inst]) points.push(...dashboardData.historyFromCandles(_psCandleCache[meta.inst], { now }));
      const unique = new Map(points.map(point => [point.t, point]));
      histories[meta.inst] = [...unique.values()].sort((a, b) => a.t - b.t);
    }
    const engineDefs = [
      ['sensex', 'SENSEX directional', 'directional', 'SENSEX', () => ({ ...engine.status(), halt: engine.getHaltStatus() })],
      ['nifty', 'NIFTY directional', 'directional', 'NIFTY', () => ({ ...niftyEngine.status(), halt: niftyEngine.getHaltStatus() })],
      ['sensex-afternoon', 'SENSEX afternoon', 'afternoon', 'SENSEX', () => ({ ...afternoonEngine.status(), halt: afternoonEngine.getHaltStatus() })],
      ['nifty-afternoon', 'NIFTY afternoon', 'afternoon', 'NIFTY', () => ({ ...niftyAfternoonEngine.status(), halt: niftyAfternoonEngine.getHaltStatus() })],
      ['strangle', 'Condor / strangle', 'strangle', null, () => strangleEngine.status()],
      ['gamma', 'Gamma blast', 'gamma-blast', null, () => gammaBlastEngine.status()],
      ['bounce', 'Bounce', 'bounce', null, () => bounceEngine.status()],
      ['buylow', 'Buy low', 'buylow', null, () => buylowEngine.status()],
      ['signals', 'Signal paper', 'signal-paper', null, () => signalPaperEngine.status()],
      ['agents', 'AI agents', 'ai-agents', null, () => agentsEngine.status()],
      ['trend', 'Trend ride', 'trend-ride', null, () => trendRideEngine.status()],
    ];
    res.json(dashboardData.buildDashboard({
      now, session: getMarketSession(new Date(now)),
      nextTradingDay: safe(() => require('./market-calendar').nextTradingDay(now)),
      metas, quotes, samples: _marketSamples, histories, highLow: _hlRecord,
      book: safe(() => _positionsBookAll()), closed: safe(() => [...closedPositions, ...niftyClosedPositions]),
      bot: { mode: String(process.env.TRADE_MODE || 'paper').toUpperCase(), configuredMode: String(process.env.TRADE_MODE || 'paper').toUpperCase(), running: botRunning,
        connector: CONNECTOR_NAME, connected: !!live.connected, uptimeSec: Math.round(process.uptime()) },
      gate: safe(() => dataGate.status()), feedItems, brokerHealth: _dataHealth,
      engines: engineDefs.map(([key, label, bookKey, instrument, read]) => ({ key, label, bookKey, instrument,
        paperOnly: !['sensex', 'nifty', 'sensex-afternoon', 'nifty-afternoon'].includes(key), status: safe(read) })),
      inbox: safe(() => alerter.inbox({ limit: 12 })),
    }));
  } catch (error) { res.status(500).json({ ok: false, error: error.message }); }
});

app.get('/api/market-data/indicators', (req, res) => {
  const inst = req.query.inst || req.query.instrument || null;
  const snap = _marketIndicatorSnapshot(inst);
  if (inst && snap.rows.length === 0) {
    return res.status(400).json({ ok: false, error: `unknown instrument "${inst}"`, allowed: Object.keys(_marketSamples) });
  }
  res.json({ ...snap, bars: 'sampled', barsWhy: 'EMA / RSI / VWAP on the market-data poller samples' });   // T78
});

app.get('/api/market-data/status', (_req, res) => {
  res.json({
    ok: true,
    ..._marketPollState,
    instruments: Object.fromEntries(Object.entries(_marketSamples).map(([k, rows]) => [
      k,
      {
        samples: rows.length,
        lastAt: rows.length ? new Date(rows[rows.length - 1].t).toISOString() : null,
        lastPrice: rows.length ? rows[rows.length - 1].price : null,
      },
    ])),
    generatedAt: new Date().toISOString(),
  });
});

// QUANT COMMAND CENTER — one aggregate feed powering /quant.html: merges every
// PAPER engine (AI agents, strangle/condor forward-test, gamma-blast) into a
// single scoreboard + the live execution-cycle stage + agent-swarm states.
// Honest: all numbers are REAL paper-ledger totals, clearly PAPER — no fabricated
// balances. (The viral "Claude quant bot" look, wired to real paper results.)
app.get('/api/quant', async (req, res) => {
  try {
    const A = agentsEngine.status();
    let S = {}, G = {};
    try { S = strangleEngine.status(); } catch (e) { _noteCatch('quant-strangle-status', e); }
    try { G = gammaBlastEngine.status(); } catch (e) { _noteCatch('quant-gamma-status', e); }
    const num = v => Number(v) || 0;

    const engines = [
      { key: 'agents', label: 'AI AGENTS', tag: '6-agent · news→exec',
        trades: num(A.allTime?.trades), wins: num(A.allTime?.wins), winRate: A.allTime?.winRate,
        netPnl: num(A.allTime?.netPnl), dayPnl: num(A.dayPnl), open: (A.open?.length || 0) + (A.condors?.length || 0), enabled: !!A.enabled },
      { key: 'strangle', label: 'CONDOR VRP', tag: 'defined-risk selling',
        trades: num(S.allTime?.trades), wins: num(S.allTime?.wins), winRate: S.allTime?.winRate,
        netPnl: num(S.allTime?.netPnl), dayPnl: num(S.netPnl), open: (S.openPositions?.length || 0), enabled: !!S.enabled },
      { key: 'gamma', label: 'GAMMA BLAST', tag: 'expiry 0-DTE buy',
        trades: num(G.allTime?.trades), wins: num(G.allTime?.wins), winRate: G.allTime?.winRate,
        netPnl: num(G.allTime?.netPnl), dayPnl: num(G.today?.netPnl), open: (G.openPositions?.length || 0), enabled: !!G.enabled },
    ];
    const totalTrades = engines.reduce((s, e) => s + e.trades, 0);
    const totalWins = engines.reduce((s, e) => s + e.wins, 0);
    const netPnl = engines.reduce((s, e) => s + e.netPnl, 0);
    const dayPnl = engines.reduce((s, e) => s + e.dayPnl, 0);
    const openNow = engines.reduce((s, e) => s + e.open, 0);

    // ── what is open right now, position by position ─────────────────────
    // The header has always said how MANY are open; this says WHICH, and what
    // each one is currently worth.
    //
    // One rule throughout: a leg whose LTP has not arrived yet is not a leg
    // worth zero.  Where the live price is missing the unrealised figure goes
    // out as null with the reason attached, so the screen can say "waiting for
    // a price" rather than print a number that is quietly wrong.  The condor
    // engine already works this way; this matches it for the other three.
    const priced = v => Number.isFinite(Number(v)) && Number(v) > 0;
    const hhmm = m => (Number.isFinite(m)
      ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      : null);
    const positions = [];

    // 1. AI agents - directional option buys
    for (const p of (A.open || [])) {
      const live = priced(p.last) ? Number(p.last) : null;
      const units = num(p.lot) * num(p.qty);
      positions.push({
        engine: 'AI AGENTS', kind: 'DIRECTIONAL', inst: p.inst,
        label: `${p.inst} ${p.strike} ${p.side}`, side: 'LONG',
        qty: p.qty, lot: p.lot, units, entry: p.entry, last: live,
        unrealizedPnl: (live !== null && units) ? +((live - p.entry) * units).toFixed(0) : null,
        unrealizedPct: (live !== null && p.entry) ? +(((live - p.entry) / p.entry) * 100).toFixed(1) : null,
        unrealizedReason: live === null ? 'waiting for a live price on this strike' : null,
        openedAt: p.openedAt || null, openMins: hhmm(p.openMins),
        extra: p.probability != null ? `${p.probability}% signal` : null, risk: null,
      });
    }

    // 2. AI agents - iron condors: credit taken in vs cost to close now
    for (const p of (A.condors || [])) {
      const cost = priced(p.lastCost) ? Number(p.lastCost) : null;
      const units = num(p.lot) * num(p.qty);
      const L = p.legs || {};
      positions.push({
        engine: 'AI AGENTS', kind: 'IRON CONDOR', inst: p.inst,
        label: `${p.inst} ${L.shortPE?.strike ?? '?'}PE / ${L.shortCE?.strike ?? '?'}CE`,
        side: 'SHORT', qty: p.qty, lot: p.lot, units, entry: p.credit, last: cost,
        unrealizedPnl: (cost !== null && units) ? +((p.credit - cost) * units).toFixed(0) : null,
        unrealizedPct: (cost !== null && p.credit) ? +(((p.credit - cost) / p.credit) * 100).toFixed(1) : null,
        unrealizedReason: cost === null ? 'waiting for live prices on all four legs' : null,
        openedAt: p.openedAt || null, openMins: hhmm(p.openMins),
        extra: p.expiry ? `exp ${p.expiry}` : null,
        risk: Number.isFinite(p.maxLossDefined) ? +Number(p.maxLossDefined).toFixed(0) : null,
      });
    }

    // 3. Condor VRP - its engine already decorates these, reason and all
    for (const p of (S.openPositions || [])) {
      const k = [p.pe?.strike, p.ce?.strike].filter(v => v != null);
      positions.push({
        engine: 'CONDOR VRP', kind: 'DEFINED-RISK SHORT', inst: p.inst,
        label: k.length === 2 ? `${p.inst} ${k[0]}PE / ${k[1]}CE` : p.inst,
        side: 'SHORT', qty: p.qty, lot: p.lot, units: num(p.lot) * num(p.qty),
        entry: p.entryNet, last: p.nowNet,
        unrealizedPnl: p.unrealizedPnl != null ? +Number(p.unrealizedPnl).toFixed(0) : null,
        unrealizedPct: (p.unrealizedPnl != null && p.entryNet)
          ? +(((p.entryNet - p.nowNet) / p.entryNet) * 100).toFixed(1) : null,
        unrealizedReason: p.unrealizedPnlReason || null,
        openedAt: p.openedAt || null, openMins: hhmm(p.openMins),
        extra: p.expiry ? `exp ${p.expiry}` : null,
        risk: Number.isFinite(p.maxLossDefined) ? +Number(p.maxLossDefined).toFixed(0) : null,
      });
    }

    // 4. Gamma blast - 0-DTE buys
    for (const p of (G.openPositions || [])) {
      const live = priced(p.last) ? Number(p.last) : null;
      const units = num(p.lot) * num(p.qty);
      positions.push({
        engine: 'GAMMA BLAST', kind: 'EXPIRY BUY', inst: p.inst,
        label: `${p.inst} ${p.strike} ${p.side}`, side: 'LONG',
        qty: p.qty, lot: p.lot, units, entry: p.entry, last: live,
        unrealizedPnl: (live !== null && units) ? +((live - p.entry) * units).toFixed(0) : null,
        unrealizedPct: p.changePct != null ? p.changePct : null,
        unrealizedReason: live === null ? 'waiting for a live price on this strike' : null,
        openedAt: p.openedAt || null, openMins: hhmm(p.openMins),
        extra: p.expiry ? `exp ${p.expiry}` : null, risk: null,
      });
    }

    // The running total covers only the positions that actually have a price;
    // `pending` says how many are still waiting, so a partial total is never
    // mistaken for the whole book.
    const livePos = positions.filter(p => p.unrealizedPnl !== null);
    const openPnl = livePos.reduce((s, p) => s + p.unrealizedPnl, 0);

    // execution-cycle live stage from the agents pipeline
    const st = k => A.agents?.[k]?.state || 'IDLE';
    const cycle = [
      { n: 'SCAN', on: st('news') === 'ACTIVE' },
      { n: 'DETECT', on: st('impact') === 'ACTIVE' },
      { n: 'VALIDATE', on: st('signal') === 'ACTIVE' },
      { n: 'SIZE', on: st('risk') === 'GO' },
      { n: 'FILL', on: st('executor') === 'IN TRADE' },
      { n: 'SETTLE', on: openNow === 0 && totalTrades > 0 },
    ];
    const swarm = Object.values(A.agents || {}).map(a => ({ name: a.name, emoji: a.emoji, state: a.state }));

    // per-instrument live read: signal decision/prob + buy/condor gate readiness
    const sigOut = A.agents?.signal?.output || {};
    const riskOut = A.agents?.risk?.output || {};
    const signals = (agentsEngine.instruments || ['NIFTY', 'SENSEX', 'BANKNIFTY']).map(inst => {
      const s = sigOut[inst] || {};
      return {
        inst, decision: s.decision || 'HOLD', probability: s.probability != null ? s.probability : null,
        newsBias: s.newsBias != null ? s.newsBias : 0,
        buyGo: !!(riskOut[inst] && riskOut[inst].go),
        condorGo: !!(riskOut.sell && riskOut.sell[inst] && riskOut.sell[inst].go),
      };
    });
    const ivp = A.agents?.risk?.output?.ivp ?? null;

    // biggest single win across paper ledgers
    let biggest = 0, biggestSrc = null;
    for (const e of engines) if (e.netPnl > biggest && e.wins > 0) { biggest = e.netPnl; }
    for (const t of (G.recent || [])) if (num(t.pnl) > biggest) { biggest = num(t.pnl); biggestSrc = 'GAMMA'; }
    for (const t of (S.recent || [])) if (num(t.pnl) > biggest) { biggest = num(t.pnl); biggestSrc = 'CONDOR'; }

    // only surface a price that was actually fetched (At timestamp set) — avoids
    // showing the cold-restart init defaults as if they were live quotes
    const fresh = (px, at) => (typeof at !== 'undefined' && at > 0 ? num(px) : 0);
    const nifty = fresh(_niftyLivePrice, typeof _niftyLivePriceAt !== 'undefined' ? _niftyLivePriceAt : 0);
    const sensex = fresh(_livePrice, typeof _livePriceAt !== 'undefined' ? _livePriceAt : 0);
    const banknifty = fresh(_bankNiftyLivePrice, typeof _bankNiftyLivePriceAt !== 'undefined' ? _bankNiftyLivePriceAt : 0);
    const session = getMarketSession();
    res.json({
      ok: true, mode: 'PAPER',
      score: { netPnl: +netPnl.toFixed(0), dayPnl: +dayPnl.toFixed(0), trades: totalTrades, wins: totalWins,
        winRate: totalTrades ? +(totalWins / totalTrades * 100).toFixed(1) : null, openNow,
        biggestWin: +biggest.toFixed(0), biggestSrc, since: S.allTime?.since || A.allTime?.since || null },
      positions,
      openBook: { count: positions.length, priced: livePos.length,
        pending: positions.length - livePos.length, unrealizedPnl: +openPnl.toFixed(0) },
      engines, cycle, swarm, signals, ivp, instruments: agentsEngine.instruments,
      ticker: [
        { sym: 'NIFTY', px: nifty }, { sym: 'SENSEX', px: sensex }, { sym: 'BANKNIFTY', px: banknifty },
      ],
      market: session.status, generatedAt: new Date().toISOString(),
      disclaimer: 'PAPER trading — every figure is a simulated paper-ledger total, not real money. Educational, not advice.',
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
// VRP REGIME GATE (Signal-Engine Roadmap · Phase 1) — the biggest direct edge.
// Selling premium is only +EV when implied > realized AND we're not in a stress
// regime. This scores, per instrument, whether to SELL / REDUCE / STAND-DOWN
// from: IV percentile (India VIX 1y), IV−realized-vol spread, PCR conditioning
// (research: PCR-conditioned writing beats VIX-conditioned), event risk, and a
// smoothed composite (regime models whipsaw unless smoothed). Honest: India VIX
// is the market implied-vol proxy for all three indices (no per-index VIX).
//   GET /api/regime  ·  GET /api/regime/:inst
// ════════════════════════════════════════════════════════════════════════════
const _regimeSmooth = {};                 // inst → [recent scores] for MA smoothing
function _realizedVolFromCloses(closes) {
  const c = (closes || []).filter(v => v > 0);
  if (c.length < 6) return null;
  const rets = []; for (let i = 1; i < c.length; i++) rets.push(Math.log(c[i] / c[i - 1]));
  const m = rets.reduce((s, x) => s + x, 0) / rets.length;
  const v = rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v * 252) * 100;        // annualised %
}
async function _dailyCloses(inst, days = 22) {
  // derive daily closes from the multi-day 1-min chart feed (reuses _chartFetchCandles)
  try {
    const om = await _chartFetchCandles(inst, Math.min(15, days));
    const ts = om.timestamp || [], cl = om.close || [];
    const byDay = new Map();
    for (let i = 0; i < ts.length; i++) { const d = Math.floor((ts[i] * 1000 + 330 * 60000) / 86400000); if (cl[i] > 0) byDay.set(d, cl[i]); }
    return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
  } catch (_) { return []; }
}
/* T11 FAIL-CLOSED (2026-10-11, docs/228 §2). Until this date a FAILED input scored on the
   sell-friendly side: event-risk failure → eventRisk 0 → event score 100, VIX failure →
   panic score 100, and IVP/VRP/PCR failures → mid scores (50/50/55). With every input
   failing the raw score was 63 = SELL-ON. Now:
     - VIX and event risk are the two RISK VETOES. If either could not be read, the
       verdict is 'UNKNOWN' — not SELL-ON / REDUCE / STAND-DOWN — and every consumer
       treats UNKNOWN as "no new selling entry" (trade-planner NO_TRADE, pop-seller
       STAND_DOWN, agents condor gate fires only on SELL-ON). The vetoes score 0.
     - IVP, VRP and PCR are favourability inputs. A failed one scores at its CAUTIOUS
       end (0 / 0 / 30) and the verdict is the more cautious of the smoothed and the
       raw verdict, so a smoothing window full of earlier good readings cannot carry
       a SELL-ON across a data failure.
     - The output carries failedInputs [{input, why}] and inputsOk.
   An UNKNOWN reading is not pushed into the smoothing window. */
const _REGIME_RANK = { 'STAND-DOWN': 0, REDUCE: 1, 'SELL-ON': 2 };
const _regimeVerdictOf = (s) => (s >= 62 ? 'SELL-ON' : s >= 45 ? 'REDUCE' : 'STAND-DOWN');
async function _computeRegime(inst) {
  const meta = getInstrumentMeta(inst);
  const failedInputs = [];
  const fail = (input, why) => failedInputs.push({ input, why: String(why).slice(0, 160) });
  let spot = 0, pcr = null;
  try { spot = await meta.priceGetter(); const chain = await meta.chainGetter(spot);
    let ceOI = 0, peOI = 0; for (const s of (chain.strikes || [])) { ceOI += Number(s.ce?.oi || 0); peOI += Number(s.pe?.oi || 0); }
    if (ceOI > 0) pcr = +(peOI / ceOI).toFixed(2); else fail('pcr', 'option chain has no CE open interest');
  } catch (e) { _noteCatch('regime-spot-pcr (pcr failed: cautious score)', e); fail('pcr', (e && e.message) || e); }
  let vix = null, ivp = null;
  try { const v = await eventEngine.getVix(); vix = Number(v && v.value) > 0 ? Number(v.value) : null;
    if (vix == null) fail('vix', 'India VIX value missing or not positive');
  } catch (e) { _noteCatch('regime-vix (vix failed: regime UNKNOWN)', e); fail('vix', (e && e.message) || e); }
  if (vix != null) {
    try { const hist = await eventEngine.getVixHistory(365); const r = volContext.ivRankPercentile(vix, hist);
      if (r.available) ivp = r.ivPercentile; else fail('ivp', r.reason || 'IV percentile unavailable');
    } catch (e) { _noteCatch('regime-ivp (ivp failed: cautious score)', e); fail('ivp', (e && e.message) || e); }
  } else fail('ivp', 'no VIX to rank');
  const realized = _realizedVolFromCloses(await _dailyCloses(inst));
  const vrp = (vix != null && realized != null) ? +(vix - realized).toFixed(2) : null;   // implied − realized
  if (vrp == null) fail('vrp', realized == null ? 'realized vol unavailable (fewer than 6 daily closes)' : 'no VIX');
  let eventRisk = null;
  try { const er = Number((await eventEngine.eventRiskScore(5)).score); if (Number.isFinite(er)) eventRisk = er; else fail('eventRisk', 'event-risk score not a number'); }
  catch (e) { _noteCatch('regime-event-risk (failed: regime UNKNOWN)', e); fail('eventRisk', (e && e.message) || e); }

  // component scores (0..100 sell-favourability); a failed input scores on the CAUTIOUS side
  const cIVP = ivp != null ? ivp : 0;                                    // high IVP = rich premium
  const cVRP = vrp != null ? clamp01(50 + vrp * 8) : 0;                  // positive spread = sell-friendly
  const cPCR = pcr != null ? (pcr < 0.7 ? 30 : pcr > 1.4 ? 55 : 70) : 30; // research: sell when PCR low-normal, stand down at extremes
  const cEvent = eventRisk == null ? 0 : eventRisk >= 70 ? 0 : eventRisk >= 50 ? 35 : 100;
  const cPanic = vix == null ? 0 : vix >= 22 ? 0 : vix >= 18 ? 40 : 100;
  const raw = Math.round(0.30 * cIVP + 0.28 * cVRP + 0.17 * cPCR + 0.15 * cEvent + 0.10 * cPanic);
  const vetoFailed = failedInputs.some((f) => f.input === 'vix' || f.input === 'eventRisk');
  // smooth (MA of last 5) to avoid whipsaw — an UNKNOWN reading is not averaged in
  const buf = (_regimeSmooth[inst] = (_regimeSmooth[inst] || []));
  if (!vetoFailed) { buf.push(raw); if (buf.length > 5) buf.shift(); }
  const score = vetoFailed ? raw : Math.round(buf.reduce((s, x) => s + x, 0) / buf.length);
  let verdict = _regimeVerdictOf(score);
  if (failedInputs.length) {
    const rawVerdict = _regimeVerdictOf(raw);
    if (_REGIME_RANK[rawVerdict] < _REGIME_RANK[verdict]) verdict = rawVerdict;
  }
  if (vetoFailed) verdict = 'UNKNOWN';
  return {
    inst, verdict, score,
    inputsOk: failedInputs.length === 0, failedInputs,
    components: { ivPercentile: ivp, vrp, ivImplied: vix, realizedVol: realized != null ? +realized.toFixed(1) : null, pcr, eventRisk },
    scores: { ivp: cIVP, vrp: Math.round(cVRP), pcr: cPCR, event: cEvent, panic: cPanic },
    note: 'VRP regime: sell premium only when rich + implied>realized + calm. India VIX = market implied proxy. '
      + 'UNKNOWN = VIX or event risk could not be read: no new selling entry. Educational.',
  };
}
const clamp01 = v => Math.max(0, Math.min(100, v));
app.get('/api/regime/:inst(nifty|sensex|banknifty)', async (req, res) => {
  try { res.json({ ok: true, ...(await _computeRegime(req.params.inst.toUpperCase())), generatedAt: new Date().toISOString() }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
/* T40 (2026-10-12): measured 6.3-6.7 s — three _computeRegime calls ONE AFTER ANOTHER, each
   waiting for its option chain on the shared 3.1 s broker lane. Now one snapshot, computed in
   the background with the instruments in parallel (each with its own deadline), served with
   computedAt/ageSec/stale. /api/event-filter reads the SAME snapshot. A failed or timed-out
   instrument is { inst, verdict: 'n/a', why } exactly as a failure was before. */
const REGIME_SNAP_MAX_AGE_MS = Math.max(5000, Number(process.env.REGIME_SNAP_MAX_AGE_MS) || 60000);
const _regimeSnap = _routeSnap({
  name: 'regime', maxAgeMs: REGIME_SNAP_MAX_AGE_MS, coldWaitMs: 4000, hardTimeoutMs: 45000,
  compute: async () => {
    const insts = agentsEngine.instruments || ['NIFTY', 'SENSEX', 'BANKNIFTY'];
    const perInstMs = Math.max(1000, Number(process.env.REGIME_INST_TIMEOUT_MS) || 30000);
    const got = await Promise.all(insts.map((i) => _withDeadline(() => _computeRegime(i), perInstMs, 'regime ' + i)));
    const out = {};
    insts.forEach((i, k) => {
      out[i] = got[k].ok ? got[k].value : { inst: i, verdict: 'n/a', why: String((got[k].error && got[k].error.message) || got[k].error).slice(0, 160) };
    });
    return out;
  },
});
app.get('/api/regime', async (req, res) => {
  try {
    const r = await _regimeSnap.read({ force: req.query.force === '1' });
    _snapRespond(res, r, {
      body: (regimes) => ({ ok: true, regimes, generatedAt: r.meta.computedAt }),
      empty: { regimes: {} },
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ════════════════════════════════════════════════════════════════════════════
//  SIGNAL-ENGINE ROADMAP · Phases 2–5 — the honest signal → structure → size loop.
//  Regime (Phase 1) + direction (master signal) + GEX/OI skew (Phase 2) →
//  calibrated confluence probability (Phase 3) → defined-risk trade plan (Phase 4).
//  Every planned outcome feeds the signal-health tracker (Phase 5) which watches
//  for calibration drift + edge decay. See docs/SIGNAL-ENGINE-ROADMAP.md.
// ════════════════════════════════════════════════════════════════════════════
const _sigFs = require('fs'), _sigPath = require('path');
const _SIG_HEALTH_PATH = _sigPath.join(__dirname, 'data', 'signal-outcomes.json');
const _metaCalibrator = metaLabel.newCalibrator();
let _signalTracker;
try { _signalTracker = signalHealth.loadState(_sigFs, _SIG_HEALTH_PATH, { window: 300, minSamples: 30 }); }
catch (_) { _signalTracker = signalHealth.newTracker({ window: 300, minSamples: 30 }); }
// seed the meta-calibrator from any persisted outcomes so calibration survives restarts
try { for (const o of _signalTracker.outcomes) metaLabel.recordOutcome(_metaCalibrator, o.rawP, o.won); } catch (e) { _noteCatch('seed-calibrator', e); }

// ── Scheduled-Event Exclusion Filter (research #1: cut event/vol-spike tail risk) ──
const eventRiskFilter = require('./event-risk-filter');
const _EVENT_CAL_PATH = _sigPath.join(__dirname, 'data', 'event-calendar.json');
let _eventCalendar = eventRiskFilter.loadCalendar(_sigFs, _EVENT_CAL_PATH);
function _reloadEventCalendar() { _eventCalendar = eventRiskFilter.loadCalendar(_sigFs, _EVENT_CAL_PATH); return _eventCalendar; }
// assess the current selling environment for an instrument from an assembled ctx
function _eventFilterFor(ctx) {
  return eventRiskFilter.assess({
    dateISO: _istDateStr(), calendar: _eventCalendar,
    vix: ctx.regime?.components?.ivImplied, eventRiskScore: ctx.regime?.components?.eventRisk,
  });
}

// ── Net-of-cost VRP monitor (research #2: verify the premium is really there before selling) ──
const { VRPMonitor } = require('./vrp-monitor');
const _VRP_PATH = _sigPath.join(__dirname, 'data', 'vrp-monitor.json');
const vrpMonitor = new VRPMonitor({ window: 40, costDrag: Number(process.env.VRP_COST_DRAG) || 1.5 });
try {
  vrpMonitor.load(require('./safe-write.js').readJsonSync(_VRP_PATH, {
    fallback: null,
    onRecover: (why, bak) => console.warn(`[vrp-monitor] ${_VRP_PATH} was corrupt (${why}); recovered from ${bak}`),
  }));
} catch (e) { _noteCatch('vrp-monitor-load (history starts empty)', e); }
const _vrpLastRecord = {};
function _recordVRP(ctx) {
  const c = ctx.regime && ctx.regime.components;
  if (!c || c.ivImplied == null || c.realizedVol == null) return;
  const today = _istDateStr();
  if (_vrpLastRecord[ctx.inst] === today) return;               // one IV-vs-realized sample per trading day
  vrpMonitor.record(ctx.inst, c.ivImplied, c.realizedVol, Date.now());
  _vrpLastRecord[ctx.inst] = today;
  try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (e) { _noteCatch('vrp-persist', e); }
  _recordGexVix(ctx, c, today);
}

// research #4 — accumulate one GEX/VIX/realized-vol row per instrument per day so the
// India-specific "is GEX just VIX?" backtest can run once ~20+ sessions are collected.
const gexVsVix = require('./bt-gex-vs-vix');
const _GEXVIX_PATH = _sigPath.join(__dirname, 'data', 'gex-vix-history.json');
function _recordGexVix(ctx, c, today) {
  const gex = ctx.gex && ctx.gex.ok ? ctx.gex.netGEX : null;
  if (gex == null || c.ivImplied == null || c.realizedVol == null) return;
  gexVsVix.appendDaily(_sigFs, _GEXVIX_PATH, { date: today, inst: ctx.inst, gex, vix: c.ivImplied, rv: c.realizedVol });
}

// ── Signal-engine PAPER executor (closes the loop: plan → paper position → calibration) ──
const { SignalPaperEngine } = require('./signal-paper-engine');
const _SIG_PAPER_PATH = _sigPath.join(__dirname, 'data', 'signal-paper-positions.json');
const signalPaperEngine = new SignalPaperEngine({ enabled: String(process.env.SIGNAL_PAPER_ENABLED || 'true') !== 'false' });
try { signalPaperEngine.load(require('./safe-write').readJsonSync(_SIG_PAPER_PATH, { fallback: null })); } catch (e) { _noteCatch('signal-paper-load', e); }
// apply persisted on/off from config-overrides if present
try { if (_strangleCfg && typeof _strangleCfg.SIGNAL_PAPER_ENABLED === 'boolean') signalPaperEngine.enabled = _strangleCfg.SIGNAL_PAPER_ENABLED; } catch (e) { _noteCatch('signal-paper-cfg', e); }
function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.toJSON(), null, 2)); } catch (e) { _noteCatch('signal-paper-persist', e); } }

// One forward-test tick: open new defined-risk paper positions from the live plan,
// mark open ones to market, close on target/stop/expiry, and feed realized outcomes
// into signal-health + the meta-label calibrator. 100% PAPER.
let _signalPaperBusy = false;
async function signalPaperTick() {
  if (_signalPaperBusy || !signalPaperEngine.enabled) return;
  // Manage (mark/close) open positions any time; only OPEN new ones during market hours.
  if (!getMarketSession().inMarketHours && !signalPaperEngine.positions.length) return;
  const canOpen = getMarketSession().inMarketHours;
  _signalPaperBusy = true;
  const now = Date.now();
  const quoteByInst = {}, dteByInst = {}, regimeByInst = {};
  try {
    for (const inst of (agentsEngine.instruments || ['NIFTY', 'SENSEX', 'BANKNIFTY'])) {
      try {
        const ctx = await _assembleSignalContext(inst);
        quoteByInst[inst] = ctx.quote; dteByInst[inst] = ctx.dte; regimeByInst[inst] = ctx.regime.verdict;
        _recordVRP(ctx);                                          // one net-of-cost VRP sample per day
        if (canOpen && !signalPaperEngine.hasOpen(inst)) {
          const metaScore = metaLabel.scoreConfluence(_metaInputFrom(ctx), _metaCalibrator);
          const plan = tradePlanner.planTrade({
            regime: ctx.regime.verdict, regimeScore: ctx.regime.score,
            decision: ctx.master ? ctx.master.decision : 'HOLD', probability: metaScore.probabilityPct,
            skew: ctx.gex && ctx.gex.ok ? ctx.gex.skew : 0, ivp: ctx.regime.components?.ivPercentile,
            emPts: ctx.emPts, spot: ctx.spot, step: ctx.step, vix: ctx.vix,
            capital: Number(process.env.SIGNAL_CAPITAL) || 700000, riskPct: 0.05, lotSize: ctx.lotSize, dte: ctx.dte,
          });
          // Gate SELLING: event-risk exclusion (#1) + net-of-cost VRP present (#2).
          const isCreditPlan = plan.structure === 'IRON_CONDOR' || String(plan.structure).startsWith('CREDIT');
          const ef = _eventFilterFor(ctx);
          const vrp = vrpMonitor.assess(inst);
          const vrpBlocks = isCreditPlan && vrp.n >= 10 && !vrp.favorable;   // only gate once we have enough samples
          if (isCreditPlan && ef.verdict === 'BLOCK') {
            console.log(`[signal-paper] SKIP ${inst} ${plan.structure} — event filter BLOCK: ${ef.reason}`);
          } else if (vrpBlocks) {
            console.log(`[signal-paper] SKIP ${inst} ${plan.structure} — VRP not favorable: ${vrp.reason}`);
          } else {
            if (isCreditPlan && ef.sizeScale < 1 && plan.sizing) plan.sizing.lots = Math.max(1, Math.floor((plan.sizing.lots || 1) * ef.sizeScale));
            const pos = signalPaperEngine.open(inst, plan, ctx.quote, { now, lotSize: ctx.lotSize, rawP: metaScore.rawProbability, probability: metaScore.probabilityPct });
            if (pos) console.log(`[signal-paper] OPEN ${inst} ${pos.structure} [${pos.legs.map(l => l.strike + l.type).join('/')}] net ${pos.entryNet} × ${pos.lots} lot${ef.verdict === 'REDUCE' ? ' (event REDUCE ½)' : ''}`);
          }
        }
      } catch (e) { _noteCatch('signal-paper-tick:' + inst, e); /* skip this inst this tick */ }
    }
    const closed = signalPaperEngine.step(i => quoteByInst[i], i => dteByInst[i], i => regimeByInst[i], now);
    for (const o of closed) {
      signalHealth.logOutcome(_signalTracker, { t: now, inst: o.inst, structure: o.structure, rawP: o.rawP, prob: o.prob, won: o.won, pnl: o.pnl });
      metaLabel.recordOutcome(_metaCalibrator, o.rawP, o.won);
      console.log(`[signal-paper] CLOSE ${o.inst} ${o.structure} ${o.reason} P&L ₹${o.pnl} (${o.won ? 'win' : 'loss'})`);
    }
    if (closed.length) signalHealth.saveState(_signalTracker, _sigFs, _SIG_HEALTH_PATH);
    _persistSignalPaper();
  } finally { _signalPaperBusy = false; }
}
setInterval(() => { signalPaperTick().catch(() => {}); }, Number(process.env.SIGNAL_PAPER_TICK_MS) || 90000);
setTimeout(() => { signalPaperTick().catch(() => {}); }, 15000);   // first run shortly after boot

// Assemble everything a trade plan needs for one instrument (single fetch pass).
async function _assembleSignalContext(inst) {
  const meta = getInstrumentMeta(inst);
  const spot = await meta.priceGetter();
  const chain = await meta.chainGetter(spot);
  const strikes = (chain && chain.strikes) || [];
  const atm = Number(chain && chain.atmStrike) || 0;
  const step = (PS_INSTS[inst] && PS_INSTS[inst].step) || (getInstrumentMeta(inst).step) || 50;
  const lotSize = (PS_INSTS[inst] && PS_INSTS[inst].lot) || getInstrumentMeta(inst).lotSize || 1;

  // days to expiry (gamma-blast detector, fallback 3)
  let dte = 3;
  try { const exp = (gammaBlastEngine.status().detect || {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date.parse(exp + 'T15:30:00+05:30') - Date.now()) / 86400000); } catch (e) { _noteCatch('gb-expiry-dte', e); }

  // regime (Phase 1)
  const regime = await _computeRegime(inst);

  // expected move from ATM straddle (Phase-4 strikes come from here, not a fixed %)
  const rows = strikes.map(s => ({ strike: Number(s.strike), ceOI: Number(s.ce?.oi || 0), peOI: Number(s.pe?.oi || 0), ceLtp: Number(s.ce?.ltp || 0), peLtp: Number(s.pe?.ltp || 0) }));
  const atmRow = rows.find(r => r.strike === atm);
  const atmStraddle = atmRow ? atmRow.ceLtp + atmRow.peLtp : 0;
  let vixVal = regime.components?.ivImplied || null;
  const em = volContext.expectedMove(spot, atmStraddle, vixVal, dte);
  const emPts = em && em.byExpiryPts ? em.byExpiryPts : (atmStraddle > 0 ? atmStraddle * 0.85 : (vixVal ? spot * (vixVal / 100) * Math.sqrt(Math.max(dte, 0.5) / 365) : 0));

  // GEX / OI skew (Phase 2) — range/trend label + strike-placement skew (NOT alpha)
  const gexChain = rows.map(r => ({ strike: r.strike, ceOI: r.ceOI, peOI: r.peOI }));
  const gex = gexSkew.computeGEX({ spot, dte, iv: vixVal ? vixVal / 100 : 0.14, lotSize, chain: gexChain });

  // direction head (master signal) — no learner pollution here
  let master = null;
  try { master = await gatherMasterSignal(inst, { track: false }); } catch (e) { _noteCatch('master-signal', e); }

  // live leg-quote fn for the paper executor. Claude fix 2026-11-15: strikes outside the fetched
  // chain now return null (was 0), so un-quoted hedge wings can no longer be valued as free.
  const quote = (strike, type) => { const r = rows.find(x => Number(x.strike) === Number(strike)); return r ? (type === 'CE' ? r.ceLtp : r.peLtp) : null; };
  return { inst, spot, atm, step, lotSize, dte, regime, em, emPts, atmStraddle, gex, master, vix: vixVal, quote };
}

// Build the meta-label input from an assembled context.
function _metaInputFrom(ctx) {
  const c = ctx.regime.components || {};
  const netDir = ctx.master ? (ctx.master.net || 0) : 0;
  return {
    regimeScore: ctx.regime.score,
    ivp: c.ivPercentile,
    ivMinusRV: (c.ivImplied != null && c.realizedVol != null) ? (c.ivImplied - c.realizedVol) / 100 : 0,
    trend: ctx.master ? netDir / 100 : 0,
    momentum: netDir,
    pcr: c.pcr,
    gexRange: ctx.gex && ctx.gex.ok ? ctx.gex.regimeLabel : null,
    eventRisk: (c.eventRisk || 0) / 100,
  };
}

// Phase 2 — GEX / OI range-trend label + skew
app.get('/api/gex/:inst(nifty|sensex|banknifty)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const ctx = await _assembleSignalContext(inst);
    res.json({ ok: true, instrument: inst, spot: Math.round(ctx.spot), dte: +ctx.dte.toFixed(1), ...ctx.gex, generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Phase 3 — calibrated confluence probability (white-box meta-label)
app.get('/api/meta-label/:inst(nifty|sensex|banknifty)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const ctx = await _assembleSignalContext(inst);
    const score = metaLabel.scoreConfluence(_metaInputFrom(ctx), _metaCalibrator);
    res.json({ ok: true, instrument: inst, decision: ctx.master ? ctx.master.decision : 'HOLD',
      inputs: _metaInputFrom(ctx), ...score, generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Phase 4 — full trade plan: regime + direction + skew + calibrated prob → defined-risk structure + size
app.get('/api/trade-plan/:inst(nifty|sensex|banknifty)', async (req, res) => {
  try {
    const inst = req.params.inst.toUpperCase();
    const ctx = await _assembleSignalContext(inst);
    const metaScore = metaLabel.scoreConfluence(_metaInputFrom(ctx), _metaCalibrator);
    const capital = Number(req.query.capital) || Number(process.env.SIGNAL_CAPITAL) || 700000;
    const plan = tradePlanner.planTrade({
      regime: ctx.regime.verdict, regimeScore: ctx.regime.score,
      decision: ctx.master ? ctx.master.decision : 'HOLD',
      probability: metaScore.probabilityPct,
      skew: ctx.gex && ctx.gex.ok ? ctx.gex.skew : 0,
      ivp: ctx.regime.components?.ivPercentile,
      emPts: ctx.emPts, spot: ctx.spot, step: ctx.step, vix: ctx.vix,
      capital, riskPct: Number(req.query.riskPct) || 0.05, lotSize: ctx.lotSize, dte: ctx.dte,
    });
    res.json({
      ok: true, instrument: inst, generatedAt: new Date().toISOString(),
      regime: { verdict: ctx.regime.verdict, score: ctx.regime.score },
      direction: ctx.master ? { decision: ctx.master.decision, net: ctx.master.net, conviction: ctx.master.conviction } : null,
      gex: ctx.gex && ctx.gex.ok ? { regimeLabel: ctx.gex.regimeLabel, skew: ctx.gex.skew, callWall: ctx.gex.callWall, putWall: ctx.gex.putWall } : null,
      metaLabel: { probability: metaScore.probabilityPct, raw: metaScore.rawProbability, calibrationSamples: metaScore.calibrationSamples },
      eventFilter: _eventFilterFor(ctx),
      vrp: vrpMonitor.assess(inst),
      expectedMove: ctx.em, plan,
    });
  } catch (e) {
    /* T263: getLive*Price() found no quote since boot → 503 NO_QUOTE; any other failure stays 500. */
    if (/^No recorded [A-Z]+ quote is available$/.test(e.message)) return res.status(503).json({ ok: false, error: e.message, code: 'NO_QUOTE' });
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Phase 5 — signal-engine health: calibration + edge-decay verdict
app.get('/api/signal-health', (req, res) => {
  try {
    const h = signalHealth.assessHealth(_signalTracker);
    res.json({ ok: true, ...h, metaCalibration: metaLabel.health(_metaCalibrator), generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
// Log a realized paper outcome (feeds calibrator + drift tracker). Used by paper engines forward-testing.
app.post('/api/signal-health/outcome', (req, res) => {
  try {
    const b = req.body || {};
    const o = signalHealth.logOutcome(_signalTracker, { t: Date.now(), inst: b.inst, structure: b.structure, rawP: b.rawP, prob: b.prob, won: !!b.won, pnl: Number(b.pnl) || 0 });
    metaLabel.recordOutcome(_metaCalibrator, o.rawP, o.won);
    signalHealth.saveState(_signalTracker, _sigFs, _SIG_HEALTH_PATH);
    res.json({ ok: true, logged: o, health: signalHealth.assessHealth(_signalTracker) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Event-risk exclusion filter — per-instrument verdict + the loaded calendar
app.get('/api/event-filter', async (req, res) => {
  try {
    /* 2026-10-10 (S1 step 1): the instruments were assembled in parallel with a per-instrument
       timeout — still 9.1 s measured 2026-10-12, because each _assembleSignalContext fetched
       spot, chain, regime AND the master signal, and _eventFilterFor reads ONLY the regime
       (VIX + event-risk score). T40: it now reads the shared regime snapshot (/api/regime) and
       evaluates today's calendar at request time. An instrument whose regime failed keeps the
       `{ verdict: 'n/a' }` it always got on a failure. The snapshot's age travels with it. */
    const r = await _regimeSnap.read();
    _snapRespond(res, r, {
      body: (regimes) => {
        const out = {};
        for (const i of Object.keys(regimes)) {
          const reg = regimes[i];
          out[i] = reg && reg.components ? _eventFilterFor({ regime: reg }) : { verdict: 'n/a' };
        }
        return { ok: true, verdicts: out, calendar: _eventCalendar, calendarCount: _eventCalendar.length,
                 generatedAt: new Date().toISOString(), regimeComputedAt: r.meta.computedAt };
      },
      empty: { verdicts: {}, calendar: _eventCalendar, calendarCount: _eventCalendar.length },
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
app.post('/api/event-filter/reload', (req, res) => { const c = _reloadEventCalendar(); res.json({ ok: true, calendarCount: c.length, calendar: c }); });

// Net-of-cost VRP monitor — is the premium actually there to sell?
app.get('/api/vrp-monitor', (req, res) => res.json({ ok: true, ...vrpMonitor.status(), generatedAt: new Date().toISOString() }));

// GEX-vs-VIX India backtest (research #4) — does GEX carry signal beyond VIX on NIFTY?
app.get('/api/gex-vs-vix', (req, res) => {
  try {
    const rows = gexVsVix.loadHistory(_sigFs, _GEXVIX_PATH);
    const byInst = {};
    for (const r of rows) (byInst[r.inst || 'NIFTY'] = byInst[r.inst || 'NIFTY'] || []).push(r);
    const out = {};
    for (const i of Object.keys(byInst)) out[i] = gexVsVix.analyze(byInst[i]);
    res.json({ ok: true, recordedRows: rows.length, analysis: out, generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// #7 Broker connector interface — read-only conformance/capability introspection of the
// active connector (no behavior change to the live data path).
const { BrokerRegistry: _BrokerRegistry, CORE: _BROKER_CORE } = require('./broker-connector');
app.get('/api/brokers', (req, res) => {
  const reg = new _BrokerRegistry();
  try { reg.register((live && live.constructor && live.constructor.name) || 'active', live, { activate: true }); } catch (e) { _noteCatch('broker-register', e); }
  res.json({ ok: true, active: reg.activeName, contract: _BROKER_CORE, connectors: reg.list(), generatedAt: new Date().toISOString() });
});

// #18 Unified position book — the ONE view of every open paper position.
// Five engines each held their own book in their own shape and nothing aggregated them
// (audit 011/049). An engine that is off or throwing is reported UNAVAILABLE, never as
// "no positions" — and an engine that does not price its book (bounce publishes no LTP)
// yields pnl: null, never 0. Pure math lives in positions-book.js.
const positionsBook = require('./positions-book');
app.get('/api/positions', (req, res) => {
  try {
    const S = (f) => { try { return f(); } catch (_) { return null; } };   // engine down ⇒ null, not {}
    res.json({
      ok: true,
      ..._positionsBookAll(),
      generatedAt: new Date().toISOString(),
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// #19 H/L verification audit log — CSV export (hl-verify.js, COND-8).
// LOOPBACK ONLY: 0 of 172 routes are authenticated and the server binds 0.0.0.0
// (audit 023). Until auth is enabled platform-wide, this export refuses any
// non-local caller rather than widen the LAN surface.
app.get('/api/hl-audit.csv', (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) return res.status(403).end('local only');
  res.type('text/csv').send(_hlVerifier.toCSV());
});

/* ── WHICH ADDRESS DO I OPEN ON MY PHONE? ───────────────────────────────────
 *
 * The server has bound 0.0.0.0 since it was written, so it has always been
 * reachable from another device on the same network — but nothing ever printed
 * the address, so the answer was "find your IPv4 in ipconfig". This returns it.
 *
 * LOOPBACK ONLY, the same rule /api/hl-audit.csv uses and for a stronger reason:
 * this route's whole output is a map of where else this machine can be reached.
 * A caller already on the LAN does not need it, and a caller who should not be
 * on the LAN must not have it.
 *
 * Link-local (169.254.x) and Docker/WSL bridge addresses are listed separately
 * from the real ones, because handing someone a 172.x bridge address and letting
 * them conclude "my phone can't reach the bot" wastes an evening. */
function _lanAddresses() {
  const os = require('os');
  const real = [], other = [];
  for (const [iface, addrs] of Object.entries(os.networkInterfaces() || {})) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const row = { iface, address: a.address, netmask: a.netmask };
      const ip = a.address;
      const isPrivate = /^10\./.test(ip)
        || /^192\.168\./.test(ip)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
      /* The interface NAME is not enough. Windows called this machine's VirtualBox
         host-only adapter "Ethernet 2", so the name test passed it as real and
         /api/net/lan offered http://192.168.56.1:3000 as a phone URL — a number
         no phone can reach. So the well-known virtual RANGES are named too:
         192.168.56.0/24 is VirtualBox's documented host-only default and
         192.168.99.0/24 was docker-machine's. They are still listed, with the
         reason, rather than hidden — an address that exists should not vanish
         from a route whose job is to show where this machine answers. */
      const virtualRange = /^192\.168\.56\./.test(ip) ? 'VirtualBox host-only default range (192.168.56.0/24) — reaches the VM, not your phone'
        : /^192\.168\.99\./.test(ip) ? 'docker-machine default range (192.168.99.0/24)'
        : /^169\.254\./.test(ip) ? 'link-local — this adapter never got an address from the router'
        : null;
      const looksVirtual = /vEthernet|WSL|Docker|Hyper-V|VirtualBox|VMware|Loopback/i.test(iface) || !!virtualRange;
      if (virtualRange) row.why = virtualRange;
      (isPrivate && !looksVirtual ? real : other).push(row);
    }
  }
  return { real, other };
}

app.get('/api/net/lan', (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ ok: false, error: 'local only — this route maps where else this machine answers' });
  }
  const { real, other } = _lanAddresses();
  res.json({
    ok: true,
    port: PORT,
    boundTo: '0.0.0.0',
    urls: real.map((r) => `http://${r.address}:${PORT}/dashboard.html`),
    addresses: real,
    otherAddresses: other,
    note: real.length
      ? 'Open one of `urls` on a device on the SAME network. If it times out, the server is fine — '
        + 'Windows Firewall is refusing the inbound connection on this port; allow TCP ' + PORT + ' for Private networks.'
      : 'No ordinary private IPv4 was found on this machine. Either it is on Wi-Fi that has not handed out an '
        + 'address yet, or every adapter is a virtual one — see otherAddresses.',
    auth: String(process.env.AUTH_ENABLED || 'false').toLowerCase() === 'true'
      ? 'AUTH_ENABLED=true — callers must log in.'
      : 'AUTH_ENABLED is not true: every route on this port is open to anyone who can reach it. On a home '
        + 'network that is your own devices; on a shared or office network it is not.',
  });
});

// #6 Consolidated ops health (foundation module — see docs/OPS-PLAYBOOK.md)
const { opsHealthSnapshot } = require('./ops-health');
app.get('/api/ops/health', (req, res) => {
  const snap = opsHealthSnapshot({
    bootAt: _bootAt,
    getMarketSession,
    signalHealth: () => signalHealth.assessHealth(_signalTracker),
    dataQuality: () => dataGate.status(),
    heartbeat: () => _heartbeat.status(EXPECTED_COMPONENTS),
    forwardTest: () => forwardTestReport.buildReport({ trades: (signalPaperEngine.closed || []).map(t => ({ pnl: t.pnl, won: t.won })) }),
    signalPaper: () => signalPaperEngine.status(),
    engines: () => [
      { label: 'signal-paper', enabled: signalPaperEngine.enabled },
      { label: 'strangle', enabled: !!(strangleEngine && strangleEngine.enabled) },
      { label: 'gamma-blast', enabled: !!(gammaBlastEngine && gammaBlastEngine.status && gammaBlastEngine.status().enabled) },
      { label: 'ai-agents', enabled: !!agentsEngine.enabled },
    ],
  }, Date.now());
  /* docs/150 #94: a restart is invisible in every ledger. The boot time is the
     one fact that tells a reader which code a number came from. Measured
     2026-09-15: two restarts before noon, and an in-memory reconcile counter
     that read 0 because of the second one. */
  res.json({ ok: true, bootAt: new Date(_bootAt).toISOString(), pid: process.pid, ...snap, generatedAt: new Date().toISOString() });
});

// #9 ⭐ Forward-test validation report — THE quantified gate-to-live verdict
const forwardTestReport = require('./forward-test-report');
app.get('/api/forward-test-report', (req, res) => {
  try {
    const trades = (signalPaperEngine.closed || []).map(t => ({ pnl: t.pnl, won: t.won, structure: t.structure, inst: t.inst, reason: t.reason }));
    const cal = metaLabel.health(_metaCalibrator);
    const shares = Object.values((vrpMonitor.status().monitors) || {}).map(m => m.positiveShare).filter(x => x != null);
    const vrpPos = shares.length ? shares.reduce((s, x) => s + x, 0) / shares.length : null;
    const report = forwardTestReport.buildReport({
      trades, calibration: cal, vrp: { positiveShare: vrpPos },
      nTrials: 5, thesis: req.query.minTrades ? { minTrades: Number(req.query.minTrades) } : undefined,
    });
    res.json({ ok: true, ...report, generatedAt: new Date().toISOString() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

function _agentDigest(agent) {
  const out = agent && agent.output ? agent.output : {};
  const bits = [];
  if (out.events != null) bits.push(`${out.events} events`);
  if (out.analyzed != null) bits.push(`${out.analyzed} analyzed`);
  if (out.withStocks != null) bits.push(`${out.withStocks} with stocks`);
  if (out.decision) bits.push(`decision ${out.decision}`);
  if (out.verdict) bits.push(`verdict ${out.verdict}`);
  if (out.reason) bits.push(String(out.reason));
  if (out.latest && out.latest.title) bits.push(`latest: ${out.latest.title}`);
  return bits.slice(0, 3).join(' · ') || 'waiting for next cycle';
}

function _aiAgentsDeepReportSnapshot() {
  const A = agentsEngine.status();
  const book = positionsBook.build({
    'signal-paper': () => signalPaperEngine.status(),
    'ai-agents': () => A,
  });
  const signalTrades = (signalPaperEngine.closed || []).map(t => ({ pnl: t.pnl, won: t.won, structure: t.structure, inst: t.inst, reason: t.reason }));
  const validation = forwardTestReport.buildReport({
    trades: signalTrades,
    calibration: metaLabel.health(_metaCalibrator),
    vrp: { positiveShare: null },
    nTrials: 5,
  });
  const allTrades = Array.isArray(agentsEngine._allTrades) ? agentsEngine._allTrades : [];
  const openAgents = (A.open || []).length + (A.condors || []).length;
  const topImpact = (((A.agents || {}).impact || {}).output || {}).top || [];
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    mode: A.mode || 'PAPER',
    enabled: !!A.enabled,
    summary: {
      dayPnl: A.dayPnl || 0,
      allTimeNet: A.allTime?.netPnl || 0,
      trades: A.allTime?.trades || 0,
      wins: A.allTime?.wins || 0,
      winRate: A.allTime?.winRate ?? null,
      openAgents,
      openAllPaper: (book.positions || []).length,
      pricedOpen: (book.positions || []).filter(p => p.pnl != null).length,
    },
    strategies: {
      directional: A.allTime?.directional || { trades: 0, winRate: null, netPnl: 0 },
      condor: A.allTime?.condor || { trades: 0, winRate: null, netPnl: 0 },
      calc: A.allTime?.calc || null,
    },
    agents: Object.values(A.agents || {}).map(a => ({
      key: a.key,
      name: a.name,
      role: a.role,
      state: a.state,
      lastRun: a.lastRun || null,
      digest: _agentDigest(a),
    })),
    config: A.config || {},
    impact: topImpact.slice(0, 8).map(x => ({
      title: x.title,
      type: x.type,
      direction: x.direction,
      probability: x.probability,
      expectedMovePct: x.expectedMovePct,
      stocks: x.stocks || [],
    })),
    openPositions: book.positions || [],
    recentTrades: allTrades.slice(-16).reverse().map(t => ({
      inst: t.inst,
      kind: t.kind || t.strategy || 'DIR',
      side: t.side || null,
      pnl: t.pnl,
      reason: t.reason,
      openedAt: t.openedAt || null,
      exitAt: t.exitAt || null,
      calcVersion: t.calcVersion || null,
      lotSource: t.lotSource || null,
    })),
    validation: {
      verdict: validation.verdict,
      headline: validation.headline,
      metrics: validation.metrics,
      checks: validation.checks,
    },
    nextActions: [
      'Keep AI agents in PAPER until forward-test sample size, calibration, reconciliation, and compliance gates pass.',
      'Review impact rows with stocks and probabilities before trusting an agent cycle.',
      'Use open-position and recent-trade sections as the audit trail; missing prices stay unreported, never zero.',
    ],
    disclaimer: 'PAPER research report. This is not investment advice and does not authorize live broker orders.',
  };
}

app.get('/api/ai-agents/deep-report', (_req, res) => {
  try { res.json(_aiAgentsDeepReportSnapshot()); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Signal-engine PAPER executor — status + on/off (the forward-test loop)
app.get('/api/signal-paper/status', (req, res) => res.json({ ok: true, ...signalPaperEngine.status(), generatedAt: new Date().toISOString() }));
app.post('/api/signal-paper/enable', (req, res) => {
  const enabled = !!(req.body || {}).enabled;
  signalPaperEngine.enabled = enabled;
  _persistEngineOverride({ SIGNAL_PAPER_ENABLED: enabled });
  _persistSignalPaper();
  res.json({ ok: true, enabled });
});

// 6th agent — Stock Analyst: ask about ANY stock → live quote + news + deal
// impacts fused into a probability verdict (parameters disclosed).
const stockAnalyst = require('./stock-analyst');
app.get('/api/agents/stock', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ ok: false, error: 'pass ?q=<stock name or symbol>' });
    const mod = require('yahoo-finance2');
    const YF = mod.default || mod;
    const yf = (typeof YF === 'function') ? new YF() : YF;
    try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (e) { _noteCatch('yahoo-suppress', e); }
    // ?deep=1 adds the broker-page panels: company profile, next earnings and
    // ex-dividend dates, the analyst rating distribution, shareholding, insider
    // filings, forward estimates, a computed technical block and similar stocks.
    // Off by default — the agents pipeline polls this route and renders none of
    // it, so the extra modules and the three deep calls (quarter history,
    // technical chart and peers) would be paid for on a timer with no reader.
    const deep = /^(1|true|yes)$/i.test(String(req.query.deep || ''));
    const out = await stockAnalyst.analyze(q, { newsItems: newsEngine.items, yf, deep });
    if (out.ok) agentsEngine.noteAnalyst(out);
    res.status(out.ok ? 200 : 404).json(out);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/agents/enable', (req, res) => {
  const enabled = !!(req.body || {}).enabled;
  agentsEngine.enabled = enabled;
  _persistEngineOverride({ AI_AGENTS_ENABLED: enabled });
  res.json({ ok: true, enabled });
});

// closed agent trades teach the confluence learner (credit assignment on the
// entry-time factor snapshot) — the self-improving loop toward profitability.
agentsEngine.onLearn = t => { try { confluenceLearner.learn(t); } catch (e) { _noteCatch('confluence-learner', e); } };

async function agentsTick() {
  if (!agentsEngine.enabled) return;
  try {
    const session = getMarketSession();
    const deps = { newsItems: newsEngine.items, masters: {}, chains: {}, expiries: {}, inMarketHours: session.inMarketHours };
    try { deps.vix = await eventEngine.getVix(); } catch (e) { _noteCatch('agents-vix', e); }
    try { deps.eventRisk = (await eventEngine.eventRiskScore(5)).score; } catch (e) { _noteCatch('agents-event-risk', e); }
    // IVP of India VIX vs its 1y range — gates the selling play (sell only rich premium)
    try {
      const hist = await eventEngine.getVixHistory(365);
      const ivp = volContext.ivRankPercentile(deps.vix?.value, hist);
      if (ivp.available) deps.ivp = ivp.ivPercentile;
    } catch (e) { _noteCatch('agents-ivp', e); }
    // Phase-1 VRP regime per instrument → the condor sell gate only fires on SELL-ON
    deps.regimes = {};
    if (session.inMarketHours) {
      for (const inst of agentsEngine.instruments) {
        try { deps.regimes[inst] = (await _computeRegime(inst)).verdict; } catch (e) { _noteCatch('agents-regime', e); }
      }
    }
    try { const det = gammaBlastEngine.status().detect || {}; for (const i of agentsEngine.instruments) deps.expiries[i] = det[i]?.expiry || null; } catch (e) { _noteCatch('agents-expiry', e); }
    // masters (and their chains) for every instrument the agents run on (NIFTY,
    // SENSEX, BANKNIFTY) — only when the market is open. Outside hours the
    // pipeline still runs news → impact so the dashboard stays informative.
    if (session.inMarketHours) {
      for (const inst of agentsEngine.instruments) {
        try {
          const ms = await gatherMasterSignal(inst, { track: false });   // don't pollute the learner
          deps.masters[inst] = ms;
          if (ms._chain) deps.chains[inst] = { atm: ms._chain.atm, rows: ms._chain.strikes, step: ms._chain.step };
        } catch (e) { _noteCatch('agents-master', e); }
      }
    }
    const out = agentsEngine.tick(deps);
    for (const a of out.actions || []) {
      if (a.strategy === 'IRON_CONDOR') {
        console.log(`[agents] ${a.action} ${a.inst} IRON_CONDOR ${a.shorts || ''} credit ${a.credit ?? ''}${a.reason ? ' (' + a.reason + ')' : ''}${a.pnl != null ? ' pnl ₹' + a.pnl : ''} [PAPER]`);
      } else {
        console.log(`[agents] ${a.action} ${a.inst} ${a.side} ${a.strike} @ ${a.action === 'OPEN' ? a.entry : a.exit}${a.reason ? ' (' + a.reason + ')' : ''}${a.pnl != null ? ' pnl ₹' + a.pnl : ''} [PAPER]`);
      }
    }
  } catch (e) { console.warn('[agents] tick failed:', e.message); }
}
setInterval(agentsTick, 45000);
setTimeout(agentsTick, 12000);   // first pass shortly after boot

// backfill the analysis archive from stored news, then score old predictions' outcomes so
// accuracy shows from the first load. Idempotent (deduped by event key) → safe every boot;
// picks up any news day not yet archived. Scorer re-runs hourly.
setTimeout(() => {
  try {
    const r = agentsEngine.backfillFromNews(require('path').join(__dirname, 'data', 'news'));
    if (r.added) console.log(`[agents] backfilled ${r.added} historical predictions from ${r.files} news files`);
  } catch (e) { console.warn('[agents] backfill failed:', e.message); }
  scoreImpactOutcomes().catch(e => console.warn('[agents] outcome scoring failed:', e.message));
}, 18000);
setInterval(() => scoreImpactOutcomes().catch(() => {}), 3600000);   // hourly

// ════════════════════════════════════════════════════════════════════════════
// CONFIRMED SIGNALS + ACCURACY — cut false signals: only fire when ≥3 of the 4
// engines (Pattern · OI · Early · ORB) agree on ONE direction with none opposing.
// Every confirmed signal is tracked and resolved vs the real index move → live
// hit-rate. GET /api/confirmed-signals · a 60s tick records + resolves in-market.
// ════════════════════════════════════════════════════════════════════════════
async function _cfGather() {
  const insts = ['NIFTY', 'SENSEX', 'BANKNIFTY'];
  const base = `http://127.0.0.1:${PORT}`;
  const j = async u => { try { return await (await fetch(base + u, { headers: { 'cache-control': 'no-store' } })).json(); } catch (e) { _noteCatch('confirmed-signals-gather', e); return null; } };
  const [pat, early, orb, ...ois] = await Promise.all([
    j('/api/pattern-signals?inst=ALL&tf=15,60'),
    j('/api/early-signals'),
    j('/api/orb-signals?inst=ALL&orbMin=3'),
    ...insts.map(i => j('/api/oi-signals?inst=' + i)),
  ]);
  return insts.map((inst, idx) => {
    const ps = ((pat && pat.signals) || []).filter(s => s.inst === inst);
    const nn = ps.find(s => s.confluence && s.confluence.bias !== 'NEUTRAL');
    const patternBias = nn ? nn.confluence.bias : 'NEUTRAL';
    const oi = ois[idx];
    const oiBias = oi && oi.net ? oi.net.bias : 'NEUTRAL';
    const spot = oi ? oi.spotPrice : null, atm = oi ? oi.atmStrike : null;
    const es = ((early && early.signals) || []).filter(s => s.inst === inst);
    const earlyBias = es.length ? es[0].dirLabel : 'NEUTRAL';
    const ot = ((orb && orb.today) || []).find(t => t.inst === inst);
    const orbBias = (ot && ot.ready && ot.breakout) ? (ot.breakout.dir > 0 ? 'BULLISH' : ot.breakout.dir < 0 ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL';
    const a = confirmedSignals.agree({ pattern: patternBias, oi: oiBias, early: earlyBias, orb: orbBias });
    return { inst, spot, atm, strike: atm, ...a };
  });
}
/* Has any trend or momentum signal here ever worked? Computed from artefacts on
   disk — the paper ledgers, the real-1-min backtest results, the confluence
   learner and the confirmation ledger. Nothing in it is hard-coded, and no rate
   is published below trend-verify.MIN_N. See docs/126. */
/* ── RANGE INTELLIGENCE ENGINE ─────────────────────────────────────────────
   The 100-module specification, built in the SPEC'S OWN priority order: data
   quality first, trade opportunity last. See docs/128.

   /api/range/modules          all 100 declared, with what each needs and whether
                               that data exists. Six are NO_DATA permanently.
   /api/range/:symbol          bars + quality per timeframe, and the detected
                               range on each usable one. */
app.get('/api/range/modules', (_req, res) => {
  try {
    const M = require('./range-modules');
    res.json({ ok: true, ...M.summary(), modules: M.MODULES, buildOrder: M.buildOrder().slice(0, 20) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/range/:symbol', async (req, res) => {
  const sym = String(req.params.symbol || '').toUpperCase().replace(/[^A-Z0-9&_-]/g, '').slice(0, 24);
  if (!sym) return res.status(400).json({ ok: false, error: 'no symbol' });
  try {
    const B = require('./range-bars');
    const D = require('./range-detect');
    const tfs = String(req.query.tf || '1d,1wk,1mo').split(',').map((x) => x.trim()).filter(Boolean);
    const data = await B.fetchAll(sym, { timeframes: tfs });
    const out = {};
    for (const [k, v] of Object.entries(data.timeframes)) {
      if (!v.ok) { out[k] = { status: v.status, error: v.error, note: v.note }; continue; }
      /* A timeframe that failed its quality gate is NOT run through the detector.
         A range drawn on bars we cannot vouch for is the first thing the spec's
         priority order forbids. */
      if (!v.quality.sufficient) {
        out[k] = { status: 'NOT_RUN', quality: v.quality,
                   note: 'the detector was not run: this timeframe did not pass its data-quality '
                       + 'gate, and a range from bars that cannot be vouched for is worse than none.' };
        continue;
      }
      out[k] = { status: 'OK', quality: v.quality, range: D.detect(v.bars) };
    }

    /* Modules 14, 2, 3, 4 — gaps and the relationships between timeframes. Each
       is computed only from timeframes that passed their own quality gate, so a
       confirmation is never drawn between a real range and a thin one. */
    const S = require('./range-structure');
    const R = {};
    for (const [k, v] of Object.entries(out)) if (v.status === 'OK') R[k] = v.range;
    const dailyBars = data.timeframes['1d'] && data.timeframes['1d'].ok
      && data.timeframes['1d'].quality.sufficient ? data.timeframes['1d'].bars : null;
    const monthlyBars = data.timeframes['1mo'] && data.timeframes['1mo'].ok
      && data.timeframes['1mo'].quality.sufficient ? data.timeframes['1mo'].bars : null;

    const structure = {
      gaps: dailyBars ? S.gaps(dailyBars)
        : { status: 'UNEVALUABLE', note: 'daily bars did not pass their quality gate.' },
      dailyVsWeekly: S.confirm(R['1d'], R['1wk']),
      structural: monthlyBars ? S.structural(monthlyBars)
        : { status: 'UNEVALUABLE', note: 'monthly bars did not pass their quality gate.' },
      nesting: S.nest(R),
    };

    res.json({ ok: true, symbol: sym, summary: data.summary, timeframes: out, structure,
      grade: 'MEASURED — every figure is computed from vendor bars. Nothing here is a forecast, and '
           + 'no module in this response states a probability, an expectancy or a win rate.' });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/trend-verify', (_req, res) => {
  try { res.json({ ok: true, ...require('./trend-verify').report() }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* T40 (2026-10-12): measured 6.1 s — five loopback calls per request (pattern, early, ORB,
   3 × OI). The gather is now a snapshot: the 60 s market-hours loop below refreshes it, a
   page read answers from it with computedAt/ageSec/stale, and a stale read refreshes it in
   the background. The tracker status is read live (it is in memory). */
const _cfSnap = _routeSnap({ name: 'confirmed-signals', maxAgeMs: 45000, coldWaitMs: 4000, hardTimeoutMs: 40000, compute: () => _cfGather() });
app.get('/api/confirmed-signals', async (req, res) => {
  try {
    const r = await _cfSnap.read();
    _snapRespond(res, r, {
      body: (signals) => ({ ok: true, generatedAt: r.meta.computedAt, signals, tracker: confirmedTracker.status() }),
      empty: { signals: [], tracker: confirmedTracker.status() },
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
// live record + resolve loop (market hours only)
setInterval(async () => {
  try {
    if (!getMarketSession().inMarketHours) return;
    const got = await _cfSnap.refresh();          // the same gather the route serves
    if (!got.ok) throw got.error;
    const cur = got.value;
    const spotByInst = {};
    for (const c of cur) { if (c.spot) spotByInst[c.inst] = c.spot; if (c.confirmed) confirmedTracker.record({ ...c, at: Date.now() }); }
    confirmedTracker.resolve(spotByInst);
  } catch (e) { _noteCatch('confirmed-signals-loop', e); }
}, 60000);

// ==================== BROKER CLIENT STATS ====================
// Exposes in-flight coalescing / cache / rate-limit counters for observability.
// Was /api/dhan-stats; the counters were never Dhan's, they are the active
// connector's. The old path still answers so a bookmark does not break.
app.get(['/api/broker-stats', '/api/dhan-stats'], (req, res) => {
  if (!live?.client?.getStats) {
    return res.json({ connected: false, error: `the ${CONNECTOR_NAME} connector exposes no request stats` });
  }
  const s = live.client.getStats();
  const totalRequests = s.calls + s.coalesced + s.cacheHits;
  res.json({
    connected: live.connected,
    calls: s.calls,
    coalesced: s.coalesced,
    cacheHits: s.cacheHits,
    inflight: s.inflight,
    cached: s.cached,
    rateLimited: s.rateLimited,
    errors: s.errors,
    authErrors: s.authErrors,
    totalRequests,
    hitRate: totalRequests ? +((s.coalesced + s.cacheHits) / totalRequests * 100).toFixed(1) : 0,
    lastCallAt:  s.lastCallAt,
    lastErrorAt: s.lastErrorAt,
    lastError:   s.lastError,
    minIntervalMs: s.minIntervalMs
  });
});

// ==================== LIVE LOG STREAM ====================
// Tail of PM2 out.log + error.log with optional level filter.
// Query: ?limit=50&level=all|info|warn|err|broker  (level filters on last message tokens)
app.get('/api/logs', (req, res) => {
  const fs = require('fs');
  const path = require('path');
  const limit  = Math.min(500, Math.max(10, parseInt(req.query.limit) || 80));
  const level  = (req.query.level || 'all').toLowerCase();
  const files = [
    { path: path.join(__dirname, 'logs', 'out.log'),   stream: 'out' },
    { path: path.join(__dirname, 'logs', 'error.log'), stream: 'err' }
  ];
  const tailBytes = 64 * 1024;
  const all = [];
  for (const f of files) {
    try {
      const stat = fs.statSync(f.path);
      const start = Math.max(0, stat.size - tailBytes);
      const fd = fs.openSync(f.path, 'r');
      const buf = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      fs.closeSync(fd);
      const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        // Handle both "0|antigrav | 2026-04-22 16:27:39: message" and "2026-04-22 16:27:39: message"
        const m = line.match(/^(?:\d+\|\S+\s*\|\s*)?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}):\s*(.*)$/);
        const ts = m ? m[1] : null;
        const msg = m ? m[2] : line;
        const lvl = /error|fail|invalid|401|403|500|rejected/i.test(msg) ? 'err'
                  : /warn|429|timeout|rate-limit|backing off/i.test(msg) ? 'warn'
                  : /upstox|neo|broker|token/i.test(msg) ? 'broker'
                  : 'info';
        all.push({ ts, stream: f.stream, level: lvl, msg });
      }
    } catch (_) { /* file missing → skip */ }
  }
  all.sort((a, b) => (a.ts || '').localeCompare(b.ts || ''));
  const filtered = level === 'all' ? all : all.filter(e => e.level === level);
  res.json({ entries: filtered.slice(-limit), total: all.length });
});

// ==================== RISK DASHBOARD ====================
app.get('/api/risk', (req, res) => {
  /* PHASE 0 (2026-10-09): read the LIVE ENGINES, not process.env defaults.
     This used to report `process.env.CAPITAL_TOTAL || 500000` and a consec-loss
     count rebuilt from today's in-memory trades — so it said niftyConsecLosses 0
     while the engine held 15 and was halted. Capital, the daily-loss %, the streak,
     its limit and the halt reason now come from the engines themselves
     (getHaltStatus, capital, maxDailyLossPct). maxTrades has no engine field and
     stays env — named in `sources`. */
  const _hs = (e) => { try { return e && typeof e.getHaltStatus === 'function' ? e.getHaltStatus() : null; } catch (_) { return null; } };
  const sensexHalt = _hs(engine), niftyHalt = _hs(niftyEngine);
  const _cap = (e) => (e && Number.isFinite(e.capital) ? e.capital : null);
  const sensexCapital = _cap(engine), niftyCapital = _cap(niftyEngine);
  const capital = (sensexCapital ?? 0) + (niftyCapital ?? 0);
  const _pct = (e) => (e && Number.isFinite(e.maxDailyLossPct) ? e.maxDailyLossPct : null);
  const maxLossPct = _pct(engine) ?? _pct(niftyEngine);
  const maxTrades  = parseInt(process.env.MAX_TRADES_PER_DAY || 2);
  const maxConsecutiveLosses = (sensexHalt && sensexHalt.maxConsecLosses) ?? (niftyHalt && niftyHalt.maxConsecLosses) ?? null;
  const todayStr = new Date().toDateString();

  const sensexToday = closedPositions.filter(p => new Date(p.exitAt).toDateString() === todayStr);
  const niftyToday  = niftyClosedPositions.filter(p => new Date(p.exitAt).toDateString() === todayStr);

  const sensexTodayPnl = sensexToday.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);
  const niftyTodayPnl  = niftyToday.reduce((s, p) => s + parseFloat(p.finalPnlAbs || 0), 0);

  const totalTodayPnl = sensexTodayPnl + niftyTodayPnl;
  // Each engine brakes on its OWN capital × its own %; the combined limit is their sum.
  const dailyLossLimit = -((sensexCapital ?? 0) * (_pct(engine) ?? 0) + (niftyCapital ?? 0) * (_pct(niftyEngine) ?? 0));
  const engineDailyLoss = [sensexHalt, niftyHalt].some((h) => h && h.reason === 'DAILY_LOSS');
  const limitBreached  = engineDailyLoss || (dailyLossLimit < 0 && totalTodayPnl <= dailyLossLimit);
  const usedPct = dailyLossLimit < 0 ? Math.abs(Math.min(0, totalTodayPnl)) / -dailyLossLimit * 100 : 0;

  // Consecutive losses — the ENGINE's streak (persisted, survives restarts), not a
  // tail of today's in-memory trades, which a restart empties.
  const sensexConsecLosses = sensexHalt ? sensexHalt.consecLosses : null;
  const niftyConsecLosses  = niftyHalt ? niftyHalt.consecLosses : null;

  // Trading window (IST 09:15 – 15:30)
  const session = getMarketSession();
  const inMarketHours = session.inMarketHours;
  const minsToClose = inMarketHours ? (MARKET_CLOSE_MIN - session.istMins) : 0;

  // Per-instrument status
  const statusFor = (pnl, trades, consec, halt) => {
    if (halt && halt.halted) return 'HALTED';             // the engine's own verdict first
    if (limitBreached) return 'HALTED';
    if (trades >= maxTrades) return 'HALTED';
    if (consec != null && maxConsecutiveLosses != null && consec >= maxConsecutiveLosses) return 'HALTED';
    if (usedPct >= 75 || trades >= maxTrades - 1) return 'WARN';
    return 'OK';
  };
  const sensexStatus = statusFor(sensexTodayPnl, sensexToday.length, sensexConsecLosses, sensexHalt);
  const niftyStatus  = statusFor(niftyTodayPnl,  niftyToday.length,  niftyConsecLosses, niftyHalt);

  const overallStatus = limitBreached ? 'HALTED'
    : (sensexStatus === 'HALTED' && niftyStatus === 'HALTED') ? 'HALTED'
    : (sensexStatus === 'WARN' || niftyStatus === 'WARN' || usedPct >= 50) ? 'WARN'
    : 'OK';

  // Broker token expiry from the JWT payload of the DECLARED connector
  let tokenExpiryDays = null;
  let tokenExpiryHours = null;
  let tokenExpired = false;
  try {
    /* docs/240: the exp claim as the connector's token reader sees it (Dhan → TokenManager store),
       not a fixed environment variable. No exp → the catch leaves the fields null, as before. */
    const exp = Number(statusForConnector(CONNECTOR_NAME)?.payload?.exp || 0);
    if (!exp) throw new Error('no exp');
    const expiresAt = exp * 1000;
    const remainingMs = expiresAt - Date.now();
    tokenExpiryDays = Math.floor(remainingMs / (1000 * 86400));
    tokenExpiryHours = +(remainingMs / (1000 * 3600)).toFixed(1);
    tokenExpired = remainingMs <= 0;
  } catch (_) {}

  res.json({
    source: 'engine',
    sources: { capital: 'engine.capital (SENSEX + NIFTY active)', maxDailyLossPct: 'engine.maxDailyLossPct', consecLosses: 'engine.getHaltStatus()', maxConsecutiveLosses: 'engine.maxConsecLosses', maxTrades: 'env MAX_TRADES_PER_DAY (no engine field)' },
    engines: { SENSEX: sensexHalt ? { ...sensexHalt, capital: sensexCapital, reserve: engine.reserve ?? null } : null,
               NIFTY:  niftyHalt  ? { ...niftyHalt,  capital: niftyCapital,  reserve: niftyEngine.reserve ?? null } : null },
    capital,
    maxDailyLossPct: maxLossPct == null ? null : +(maxLossPct * 100).toFixed(2),
    dailyLossLimit:  +dailyLossLimit.toFixed(0),
    sensexTodayPnl:  +sensexTodayPnl.toFixed(0),
    niftyTodayPnl:   +niftyTodayPnl.toFixed(0),
    totalTodayPnl:   +totalTodayPnl.toFixed(0),
    usedPct:         +usedPct.toFixed(1),
    limitBreached,
    tokenExpiryDays,
    tokenExpiryHours,
    tokenExpired,
    sensexAutoEnabled: engine.autoEnabled,
    niftyAutoEnabled:  niftyEngine.autoEnabled,

    maxTrades,
    maxConsecutiveLosses,
    sensexTradesToday: sensexToday.length,
    niftyTradesToday:  niftyToday.length,
    sensexConsecLosses,
    niftyConsecLosses,
    sensexStatus,
    niftyStatus,
    overallStatus,
    inMarketHours,
    marketStatus: session.status,
    minsToClose
  });
});

// Emergency stop: disable both instrument auto-engines immediately
/* Delegates to the one stop. It used to disable two engines by assigning
   `.autoEnabled = false` directly — bypassing setAutoEnabled() and the ADR-003
   durable-halt invariant — and persisted nothing, so a restart re-armed them.
   Two stop buttons with different coverage is how an operator ends up believing
   the system is halted while nine engines are still running. */
app.post('/api/risk/emergency-stop', control('emergency-stop'), (req, res) => {
  const out = _haltEverything(String((req.body || {}).by || 'emergency-stop'), 'emergency stop');
  res.status(out.allStopped ? 200 : 500).json({ ok: out.allStopped, ...out });
});

// ==================== TRADE JOURNAL ====================
// Returns the full trade history (both instruments) with optional filters
app.get('/api/journal', (req, res) => {
  const all = [...closedPositions, ...niftyClosedPositions]
    .map((p, idx) => ({
      id:         idx,
      instrument: p.instrument || 'SENSEX',
      signal:     p.signal,
      strike:     p.strike,
      type:       p.type,
      entryPrice: +parseFloat(p.entryPrice || 0).toFixed(2),
      exitPrice:  +parseFloat(p.exitPrice  || 0).toFixed(2),
      lots:       p.lots || 0,
      quantity:   p.quantity || 0,
      deployed:   +parseFloat(p.deployed || 0).toFixed(0),
      finalMult:  +parseFloat(p.finalMult || 0).toFixed(3),
      pnlPct:     +parseFloat(p.finalPnlPct || 0).toFixed(1),
      pnlAbs:     +parseFloat(p.finalPnlAbs || 0).toFixed(0),
      exitReason: p.exitReason || p.status || 'MANUAL',
      enteredAt:  p.enteredAt,
      exitAt:     p.exitAt,
      orbHigh:    +parseFloat(p.orbHigh || 0).toFixed(2),
      orbLow:     +parseFloat(p.orbLow  || 0).toFixed(2),
      vwap:       +parseFloat(p.vwap    || 0).toFixed(2),
      paperMode:  !!p.paperMode,
      durationMin: p.enteredAt && p.exitAt
        ? Math.round((new Date(p.exitAt) - new Date(p.enteredAt)) / 60000)
        : 0
    }))
    .sort((a, b) => new Date(b.exitAt) - new Date(a.exitAt));

  const { inst, signal, outcome, reason, from, to } = req.query;
  const filtered = all.filter(t => {
    if (inst    && inst    !== 'ALL' && t.instrument !== inst) return false;
    if (signal  && signal  !== 'ALL' && t.signal     !== signal) return false;
    if (reason  && reason  !== 'ALL' && t.exitReason !== reason) return false;
    if (outcome === 'WIN'  && t.pnlAbs <= 0) return false;
    if (outcome === 'LOSS' && t.pnlAbs >= 0) return false;
    if (from && new Date(t.exitAt) < new Date(from)) return false;
    if (to   && new Date(t.exitAt) > new Date(to))   return false;
    return true;
  });

  const reasons = [...new Set(all.map(t => t.exitReason))].sort();
  res.json({ trades: filtered, total: all.length, matched: filtered.length, reasons });
});

// ==================== P&L CALENDAR HEATMAP ====================
// Returns daily P&L aggregated from closed trades for the last N days.
// Shape: { days: [{ date:"2026-04-22", pnl, trades, wins, losses }], monthStart, monthLabel, best, worst, best2, totals }
app.get('/api/pnl-calendar', (req, res) => {
  const monthsBack = Math.max(0, Math.min(11, parseInt(req.query.monthsBack) || 0));
  const all = [...closedPositions, ...niftyClosedPositions];

  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  const monthStart = new Date(target.getFullYear(), target.getMonth(), 1);
  const monthEnd   = new Date(target.getFullYear(), target.getMonth() + 1, 0); // last day
  const daysInMonth = monthEnd.getDate();

  const byDay = {};
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${target.getFullYear()}-${String(target.getMonth()+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    byDay[key] = { date: key, day: d, pnl: 0, trades: 0, wins: 0, losses: 0 };
  }

  for (const t of all) {
    if (!t.exitAt) continue;
    const dt = new Date(t.exitAt);
    if (dt < monthStart || dt > new Date(monthEnd.getTime() + 86399999)) continue;
    const key = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    const bucket = byDay[key];
    if (!bucket) continue;
    const pnl = parseFloat(t.finalPnlAbs || 0);
    bucket.pnl += pnl;
    bucket.trades += 1;
    if (pnl > 0) bucket.wins += 1;
    else if (pnl < 0) bucket.losses += 1;
  }

  const days = Object.values(byDay).map(d => ({ ...d, pnl: +d.pnl.toFixed(0) }));
  const traded = days.filter(d => d.trades > 0);
  const best  = traded.reduce((b, d) => (!b || d.pnl > b.pnl) ? d : b, null);
  const worst = traded.reduce((b, d) => (!b || d.pnl < b.pnl) ? d : b, null);

  const totalPnl = days.reduce((s, d) => s + d.pnl, 0);
  const tradingDays = traded.length;
  const winDays = traded.filter(d => d.pnl > 0).length;

  res.json({
    monthStart: monthStart.toISOString().slice(0,10),
    monthLabel: monthStart.toLocaleString('en-IN', { month:'long', year:'numeric' }),
    firstWeekday: monthStart.getDay(),
    daysInMonth,
    days,
    best, worst,
    totals: {
      pnl: +totalPnl.toFixed(0),
      trades: traded.reduce((s, d) => s + d.trades, 0),
      tradingDays,
      winDays,
      loseDays: tradingDays - winDays,
      dayWinRate: tradingDays ? +(winDays / tradingDays * 100).toFixed(1) : 0
    }
  });
});

// ==================== PERFORMANCE ANALYTICS ====================
// Aggregates closed positions (both SENSEX + NIFTY) into trading stats:
// win rate, profit factor, avg win/loss, expectancy, max drawdown, streaks,
// and breakdowns by instrument / signal / exit reason.
app.get('/api/performance', (req, res) => {
  const all = [...closedPositions, ...niftyClosedPositions]
    .sort((a, b) => new Date(a.exitAt) - new Date(b.exitAt));

  if (!all.length) {
    return res.json({
      /* COUNTS are genuinely zero — nothing has been closed. RATES AND EXTREMES
         are not: there is no win rate, no profit factor, no expectancy and no
         drawdown for an empty set, and reporting 0 for them says "measured, and
         it is zero". Every consumer in public/ already tests `!= null` and
         renders an em dash. */
      totalTrades: 0, wins: 0, losses: 0, winRate: null,
      grossProfit: 0, grossLoss: 0, netPnl: 0,
      avgWin: null, avgLoss: null, profitFactor: null, expectancy: null,
      bestTrade: null, worstTrade: null, maxDrawdown: null,
      currentStreak: 0, longestWinStreak: 0, longestLossStreak: 0,
      byInstrument: {}, bySignal: {}, byExitReason: {},
      equityCurve: [], recentTrades: []
    });
  }

  const pnlOf = p => parseFloat(p.finalPnlAbs || 0);
  const wins     = all.filter(p => pnlOf(p) > 0);
  const losses   = all.filter(p => pnlOf(p) < 0);
  const grossProfit = wins.reduce((s, p) => s + pnlOf(p), 0);
  const grossLoss   = Math.abs(losses.reduce((s, p) => s + pnlOf(p), 0));
  const netPnl      = grossProfit - grossLoss;
  const avgWin      = wins.length   ? grossProfit / wins.length    : 0;
  const avgLoss     = losses.length ? grossLoss   / losses.length  : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0);
  const expectancy  = netPnl / all.length;
  const bestTrade   = Math.max(...all.map(pnlOf));
  const worstTrade  = Math.min(...all.map(pnlOf));

  // Max drawdown from equity curve
  let cumPnl = 0, peak = 0, maxDD = 0;
  const equityCurve = all.map(p => {
    cumPnl += pnlOf(p);
    if (cumPnl > peak) peak = cumPnl;
    const dd = peak - cumPnl;
    if (dd > maxDD) maxDD = dd;
    return { t: p.exitAt, pnl: +cumPnl.toFixed(0), drawdown: +dd.toFixed(0) };
  });

  // Streaks
  let cur = 0, curDir = 0, longestWin = 0, longestLoss = 0;
  for (const p of all) {
    const v = pnlOf(p);
    const dir = v > 0 ? 1 : v < 0 ? -1 : 0;
    if (dir === curDir && dir !== 0) cur++;
    else { cur = dir !== 0 ? 1 : 0; curDir = dir; }
    if (curDir > 0 && cur > longestWin) longestWin = cur;
    if (curDir < 0 && cur > longestLoss) longestLoss = cur;
  }
  const currentStreak = curDir * cur;

  // Breakdowns
  const bucket = (keyFn) => {
    const m = {};
    for (const p of all) {
      const k = keyFn(p) || '--';
      if (!m[k]) m[k] = { trades: 0, wins: 0, pnl: 0 };
      m[k].trades++;
      if (pnlOf(p) > 0) m[k].wins++;
      m[k].pnl += pnlOf(p);
    }
    for (const k of Object.keys(m)) {
      m[k].winRate = m[k].trades ? +(m[k].wins / m[k].trades * 100).toFixed(1) : 0;
      m[k].pnl     = +m[k].pnl.toFixed(0);
    }
    return m;
  };

  res.json({
    totalTrades:  all.length,
    wins:         wins.length,
    losses:       losses.length,
    winRate:      +(wins.length / all.length * 100).toFixed(1),
    grossProfit:  +grossProfit.toFixed(0),
    grossLoss:    +grossLoss.toFixed(0),
    netPnl:       +netPnl.toFixed(0),
    avgWin:       +avgWin.toFixed(0),
    avgLoss:      +avgLoss.toFixed(0),
    profitFactor: Number.isFinite(profitFactor) ? +profitFactor.toFixed(2) : 99.99,
    expectancy:   +expectancy.toFixed(0),
    bestTrade:    +bestTrade.toFixed(0),
    worstTrade:   +worstTrade.toFixed(0),
    maxDrawdown:  +maxDD.toFixed(0),
    currentStreak, longestWinStreak: longestWin, longestLossStreak: longestLoss,
    byInstrument: bucket(p => p.instrument || 'SENSEX'),
    bySignal:     bucket(p => p.signal),
    byExitReason: bucket(p => p.exitReason || p.status),
    equityCurve:  equityCurve.slice(-60),
    recentTrades: all.slice(-8).reverse().map(p => ({
      instrument: p.instrument || 'SENSEX',
      signal:     p.signal,
      strike:     p.strike,
      type:       p.type,
      entry:      +parseFloat(p.entryPrice).toFixed(1),
      exit:       +parseFloat(p.exitPrice).toFixed(1),
      pnl:        +pnlOf(p).toFixed(0),
      reason:     p.exitReason || p.status,
      exitAt:     p.exitAt
    }))
  });
});

// ==================== FULL OPTION CHAIN (with H/L history) ====================
// Returns a wider strike slice (ATM ± depth) for both CE + PE with full
// session H/L timelines per contract. Drives the full-screen chain panel.
app.get('/api/option-chain-full', async (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const depth = Math.min(15, Math.max(1, parseInt(req.query.depth) || 7));
  try {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const interval = meta.step;
    const atm      = Math.round(spot / interval) * interval;

    const targetStrikes = [];
    for (let o = -depth; o <= depth; o++) targetStrikes.push(atm + o * interval);

    const fmtT = (ms) => ms ? new Date(ms + 5.5*3600*1000).toISOString().slice(11, 19) : null;

    const rows = targetStrikes.map(strike => {
      const row = chain.strikes.find(r => r.strike === strike);
      if (!row) return { strike, ce: null, pe: null, isATM: strike === atm };
      const buildLeg = (leg, type) => {
        if (!leg) return null;
        const ltp       = _numOrNull(leg.ltp);
        const prevClose = _numOrNull(leg.prevClose, leg.close);
        /* null, not 0: "we do not know yesterday's close" is not "it did not move". */
        const chng      = (ltp === null || prevClose === null) ? null : (ltp - prevClose);
        /* The two literal zeros were high and low. hl-verify's whole contract is that
           a zero extreme is never merged into the day's range, so passing 0 here was
           relying on the guard to reject an argument this call should not have made. */
        _updateOptHL(inst, strike, type, ltp, null, null, _numOrNull(leg.oi), _numOrNull(leg.changeOI),
          { bid: leg.bid, ask: leg.ask, volume: leg.volume });
        const hl = _getOptHL(inst, strike, type) || {};
        const pathOut = (arr) => (arr || []).map(e => ({ time: fmtT(e.t), price: +e.p.toFixed(2), ts: e.t, tier: e.tier || null }));
        /* null-safe: a leg without an LTP made `ltp.toFixed` throw and emptied the
           whole response. The tier says how sure the low is (hl-resolve). */
        const tierOf = hlResolve.resolve({ record: hl && (hl.high != null || hl.low != null) ? hl : null });
        return {
          ltp:       _fx(ltp, 2),
          high:      _fx(_numOrNull(leg.high) > 0 ? leg.high : _numOrNull(hl.high), 2),
          low:       _fx(_numOrNull(leg.low) > 0 ? leg.low : _numOrNull(hl.low), 2),
          hlTier:    tierOf.tier,
          hlUsable:  tierOf.usable,
          chng:      _fx(chng, 2),
          chngPct:   (chng === null || !(prevClose > 0)) ? null : _fx((chng / prevClose) * 100, 2),
          bid:       _fx(_numOrNull(leg.bid), 2),
          ask:       _fx(_numOrNull(leg.ask), 2),
          volume:    _numOrNull(leg.volume),
          oi:        _numOrNull(leg.oi),
          changeOI:  _numOrNull(leg.changeOI),
          prevClose: _fx(prevClose, 2),
          iv:        _fx(_numOrNull(leg.iv), 2),
          // Session H/L history (first = day-open baseline, last = current extreme)
          highHistory: pathOut(hl.highPath),
          lowHistory:  pathOut(hl.lowPath),
          highAt:      hl.highAt ? fmtT(hl.highAt) : null,
          lowAt:       hl.lowAt  ? fmtT(hl.lowAt)  : null
        };
      };
      return { strike, isATM: strike === atm, ce: buildLeg(row.ce, 'CE'), pe: buildLeg(row.pe, 'PE') };
    });

    /* T177: the expiry the chain was fetched for (Dhan) — contract-name gives every CE/PE row its full name */
    res.json({ inst, spot: +spot.toFixed(2), atm, interval, depth, expiry: chain.expiry || null, rows, ts: Date.now() });
  } catch (err) {
    if (err?.code === 'DHAN_AUTH' || err?.code === 'DHAN_AUTH_BLOCKED' || err?.status === 401 || err?.status === 403) {
      return res.status(503).json({ error: err.message, code: 'BROKER_AUTH_REQUIRED', tokenStatus: '/api/broker/token-status', rows: [] });
    }
    res.status(500).json({ error: err.message, rows: [] });
  }
});

// Live gamma-blast detector — score 0-100 (~70 primed, ~100 blasting) + timing.
// ?inst=SENSEX (default). Drives the header gamma-blast panel.
/* T40 (2026-10-12): measured 10.1 s under route-smoke load — spot + chain at request time,
   queued behind the shared 3.1 s chain lane. One snapshot per instrument (the instrument
   guard bounds the keys to INSTRUMENT_META), 20 s max age, age on every answer. */
const _gbDetectSnaps = _routeSnapGroup({
  name: 'gamma-blast-detect', maxAgeMs: 20000, coldWaitMs: 4000, hardTimeoutMs: 30000,
  compute: async (inst) => {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const step = meta.step;
    const atm = Math.round(spot / step) * step;
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    const istDate = ist.toISOString().slice(0, 10);
    const istMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const atmRow = (chain.strikes || []).find(r => Number(r.strike) === atm) || {};
    const atmIV = Number(atmRow.ce?.iv || atmRow.pe?.iv || 0);
    return gammaBlastDetect.detect({
      inst, rows: chain.strikes, spot, atm, expiry: chain.expiry, istDate, istMins, atmIV,
    });
  },
});
/* T227 (2026-10-14): the FIRST read of a never-computed snapshot waits coldWaitMs and answers 202
   (measured 18:49: the 15:42 bot had never computed regime → event-filter 3 × 202 at 4.2 s; compute
   12.7 s). Prime regime (+ event-filter) and the default SENSEX detector ONCE after boot; after that
   a read answers from a value with its age, and keep-warm stays on the shared tick. refresh() never
   rejects (a failure is recorded on the snapshot). */
setTimeout(() => { _regimeSnap.refresh(); _gbDetectSnaps.get('SENSEX').refresh(); }, 90 * 1000).unref?.();
app.get('/api/gamma-blast/detect', async (req, res) => {
  try {
    const inst = String(req.query.inst || 'SENSEX').trim().toUpperCase();
    /* the guard lets ALL through; the detector is per instrument, and the snapshot keys stay bounded */
    if (!Object.prototype.hasOwnProperty.call(INSTRUMENT_META, inst)) {
      return res.status(400).json({ error: `the detector runs per instrument — ?inst= one of ${Object.keys(INSTRUMENT_META).join(', ')}` });
    }
    const r = await _gbDetectSnaps.get(inst).read();
    _snapRespond(res, r, { body: (d) => d, empty: { inst } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Consolidated AmiBroker signals (all dates merged into one). Re-consolidates on
// request so it's always fresh, then returns the single file's contents.
app.get('/api/amibroker/signals-all', (req, res) => {
  try {
    const summary = _consolidateAmiSignals();
    const data = JSON.parse(require('fs').readFileSync(summary.out, 'utf8'));
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Date-wise archived option H/L. ?date=YYYY-MM-DD (default today) [&inst=NIFTY]
app.get('/api/opthl-archive', (req, res) => {
  try {
    const fs2 = require('fs'), path2 = require('path');
    const date = String(req.query.date || _istDateStr()).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date=YYYY-MM-DD required' });
    const file = path2.join(_optHLDir, `${date}.json`);
    if (!fs2.existsSync(file)) {
      let availableDates = [];
      try { availableDates = fs2.readdirSync(_optHLDir).filter(f => f.endsWith('.json')).map(f => f.replace('.json', '')).sort(); } catch (e) { _noteCatch('opt-hl-available-dates', e); }
      return res.status(404).json({ error: 'no archive for ' + date, availableDates });
    }
    const data = require('./safe-write').readJsonSync(file, { fallback: null });
    const inst = req.query.inst ? String(req.query.inst).toUpperCase() : null;
    if (inst) return res.json({ date: data.date, savedAt: data.savedAt, inst, strikes: (data.strikes || {})[inst] || {} });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

function _latestNoFetchDoi(inst, store, strike) {
  const now = Date.now();
  const fromRecord = (type) => store.get(_optHLKey(strike, type)) || {};
  const ceRec = fromRecord('CE');
  const peRec = fromRecord('PE');
  let ce = Number(ceRec.changeOI);
  let pe = Number(peRec.changeOI);
  if (Number.isFinite(ce) && Number.isFinite(pe) && (Math.abs(ce) + Math.abs(pe) > 0)) {
    const sourceAt = Math.max(Number(ceRec.quoteAt || 0), Number(peRec.quoteAt || 0), Number(ceRec.lowAt || 0), Number(peRec.lowAt || 0));
    return { ce, pe, source: 'hl-tracker', sourceAt: sourceAt || null, ageMs: sourceAt ? now - sourceAt : null, confidence: 90 };
  }

  const cached = _optionSnapshotCache.get(inst);
  const snap = cached?.data;
  const row = (snap?.strikes || []).find((s) => Number(s.strike) === Number(strike));
  ce = Number(row?.ce?.changeOI);
  pe = Number(row?.pe?.changeOI);
  if (Number.isFinite(ce) && Number.isFinite(pe) && (Math.abs(ce) + Math.abs(pe) > 0)) {
    const sourceAt = Number(cached?.at || snap?.at || 0);
    return { ce, pe, source: 'option-snapshot-cache', sourceAt: sourceAt || null, ageMs: sourceAt ? now - sourceAt : null, confidence: 80 };
  }

  const snaps = _oiSnaps[inst] || [];
  if (snaps.length >= 2) {
    const first = snaps[0]?.byStrike?.[strike];
    const last = snaps[snaps.length - 1]?.byStrike?.[strike];
    ce = Number(last?.ce) - Number(first?.ce);
    pe = Number(last?.pe) - Number(first?.pe);
    if (Number.isFinite(ce) && Number.isFinite(pe) && (Math.abs(ce) + Math.abs(pe) > 0)) {
      const sourceAt = Number(snaps[snaps.length - 1]?.t || snaps[snaps.length - 1]?.at || 0);
      return { ce, pe, source: 'oi-snapshot-memory', sourceAt: sourceAt || null, ageMs: sourceAt ? now - sourceAt : null, confidence: 70 };
    }
  }

  return null;
}

function _freshnessStatus(ageMs, staleMs = 120_000) {
  if (!Number.isFinite(Number(ageMs))) return { status: 'UNKNOWN', ageMs: null, penalty: 4, reason: 'freshness timestamp unavailable' };
  const age = Math.max(0, Number(ageMs));
  if (age <= staleMs) return { status: 'FRESH', ageMs: age, penalty: 0, reason: `fresh ${Math.round(age / 1000)}s ago` };
  if (age <= staleMs * 3) return { status: 'AGING', ageMs: age, penalty: 5, reason: `aging ${Math.round(age / 1000)}s ago` };
  return { status: 'STALE', ageMs: age, penalty: 12, reason: `stale ${Math.round(age / 1000)}s ago` };
}

function _latestNoFetchLiquidity(inst, store, strike, type, last) {
  const rec = store.get(_optHLKey(strike, type)) || {};
  const cached = _optionSnapshotCache.get(inst);
  const row = (cached?.data?.strikes || []).find((s) => Number(s.strike) === Number(strike));
  const leg = type === 'CE' ? row?.ce : row?.pe;
  const bid = Number.isFinite(Number(rec.bid)) && Number(rec.bid) > 0 ? Number(rec.bid) : Number(leg?.bid || 0);
  const ask = Number.isFinite(Number(rec.ask)) && Number(rec.ask) > 0 ? Number(rec.ask) : Number(leg?.ask || 0);
  const volume = Number.isFinite(Number(rec.volume)) && Number(rec.volume) > 0 ? Number(rec.volume) : Number(leg?.volume || 0);
  const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : Number(last || 0);
  const spreadPct = bid > 0 && ask > 0 && ask >= bid && mid > 0 ? +(((ask - bid) / mid) * 100).toFixed(2) : null;
  let status = 'UNKNOWN', penalty = 4;
  if (spreadPct !== null) {
    if (spreadPct <= 4 && volume > 0) { status = 'GOOD'; penalty = 0; }
    else if (spreadPct <= 8) { status = 'OK'; penalty = 4; }
    else { status = 'WIDE'; penalty = 12; }
  } else if (volume > 0) {
    status = 'VOLUME_ONLY'; penalty = 3;
  }
  return {
    status,
    bid: bid > 0 ? +bid.toFixed(2) : null,
    ask: ask > 0 ? +ask.toFixed(2) : null,
    spreadPct,
    volume: volume > 0 ? volume : null,
    penalty,
    reason: spreadPct === null
      ? (volume > 0 ? `volume ${volume}, bid/ask unavailable` : 'bid/ask and volume unavailable')
      : `spread ${spreadPct}%, volume ${volume || 'unknown'}`,
  };
}

function _oiMixForLowLeg(type, ceDoi, peDoi, source = 'unknown', meta = null) {
  const support = type === 'CE' ? ceDoi : peDoi;
  const resistance = type === 'CE' ? peDoi : ceDoi;
  const sideDoi = type === 'CE' ? ceDoi : peDoi;
  const oppositeDoi = type === 'CE' ? peDoi : ceDoi;
  let oiMix = 'NEUTRAL';
  let oiMixReason = `CE change-OI ${ceDoi} and PE change-OI ${peDoi} are balanced for this strike.`;
  if (support > Math.max(0, resistance) * 1.2 && support > 0) {
    oiMix = 'SUPPORT';
    oiMixReason = type === 'CE'
      ? `CE change-OI ${ceDoi} is stronger than PE change-OI ${peDoi}; OI mix suggests call-side buildup support, not a buy command.`
      : `PE change-OI ${peDoi} is stronger than CE change-OI ${ceDoi}; OI mix suggests put-side buildup support, not a buy command.`;
  } else if (resistance > Math.max(0, support) * 1.2 && resistance > 0) {
    oiMix = 'CONFLICT';
    oiMixReason = type === 'CE'
      ? `PE change-OI ${peDoi} dominates CE change-OI ${ceDoi}; OI mix may conflict with a CE bounce.`
      : `CE change-OI ${ceDoi} dominates PE change-OI ${peDoi}; OI mix may conflict with a PE bounce.`;
  }
  return {
    oiMix,
    oiMixScore: +(support - resistance).toFixed(0),
    oiMixReason: `${oiMixReason} Source: ${source}.`,
    oiAnalysis: {
      verdict: oiMix,
      source,
      sourceConfidence: Number(meta?.confidence || 0) || null,
      sourceAgeMs: Number.isFinite(Number(meta?.ageMs)) ? Number(meta.ageMs) : null,
      ceChangeOI: Math.round(ceDoi),
      peChangeOI: Math.round(peDoi),
      sideChangeOI: Math.round(sideDoi),
      oppositeChangeOI: Math.round(oppositeDoi),
      supportScore: +(support - resistance).toFixed(0),
      basis: 'same-strike CE/PE change-OI',
      note: 'Research context for buy-low/high-sell rows; not a broker order or recommendation.',
    },
  };
}

function _sellHighPlanForLowLeg({ last, low, high }) {
  const lo = Number(low), hi = Number(high), now = Number(last);
  if (!(hi > lo && now > 0)) return { sellPlan: null };
  const t1 = +(lo + (hi - lo) * 0.4).toFixed(2);
  const t2 = +(lo + (hi - lo) * 0.7).toFixed(2);
  const final = +(lo + (hi - lo) * 0.9).toFixed(2);
  const stop = +(Math.max(0.05, lo * 0.98).toFixed(2));
  const reward = Math.max(0, final - now);
  const rawRisk = now - stop;
  const risk = Math.max(0.01, rawRisk);

  /* The stop sits 2% under the day low. When the option is AT its low — which is
     exactly what this page selects for — risk becomes 2% of the price and the
     ratio explodes: measured 2026-09-02, the six rows sitting at their low showed
     R:R between 25 and 34 on stops 2.0% away, against a median of 1.7 on stops
     12% away across the same 72 rows.
     The arithmetic is right and the number is not usable: a stop two percent from
     entry on an option is inside the day's own movement, so it is the same class
     of claim as a backtest that assumes a fill at its trigger. It is reported with
     the two facts that make it readable rather than silently rescaled — rescaling
     would be inventing a stop nobody chose. */
  const stopDistancePct = now > 0 ? +((now - stop) / now * 100).toFixed(2) : null;
  const dayRangePct = lo > 0 ? +((hi - lo) / lo * 100).toFixed(2) : null;
  const shareOfDayRange = (stopDistancePct != null && dayRangePct > 0)
    ? +(stopDistancePct / dayRangePct * 100).toFixed(1) : null;
  const riskFloored = rawRisk < 0.01;

  return {
    sellPlan: {
      target1: t1,
      target2: t2,
      finalTarget: final,
      stop,
      rewardRisk: +(reward / risk).toFixed(2),
      stopDistancePct,
      dayRangePct,
      /* The stop expressed against the movement this option has ALREADY shown
         today. Small here means the stop is inside today's own noise. */
      stopAsShareOfDayRangePct: shareOfDayRange,
      riskFloored,
      rrCaveat: riskFloored
        ? 'R:R is not meaningful — the risk leg was floored at ₹0.01, so the ratio is an artefact of the floor.'
        : (shareOfDayRange != null && shareOfDayRange < 15)
          ? `R:R is arithmetic only — the stop is ${stopDistancePct}% away, which is ${shareOfDayRange}% of the ${dayRangePct}% range this option has already covered today. A stop inside the day's own movement is likely to be hit by noise.`
          : null,
      basis: '40% / 70% / 90% recovery toward the recorded day high; stop 2% below the recorded day low',
      paperOnly: true,
    },
  };
}

const _optLowOutcomeFile = require('path').join(__dirname, 'data', 'opt-low-outcomes.json');
/* T40 (2026-10-12): the ledger is 6.4 MB (4,611 rows). /api/opt-at-low/calibration and
   /outcomes re-parsed it on every call. The parsed document is now kept and reused while the
   file's mtime and size are unchanged — this process is the only writer, and every write
   below refreshes the kept copy (or drops it if the write failed, so memory never runs ahead
   of disk). Readers treat the returned document as read-only; only the tracker mutates it,
   and the tracker always writes what it mutated. */
let _optLowDocCache = null;   // { mtimeMs, size, doc }
function _optLowStat() {
  try { const s = require('fs').statSync(_optLowOutcomeFile); return { mtimeMs: s.mtimeMs, size: s.size }; }
  catch (e) { if (e.code !== 'ENOENT') _noteCatch('opt-low-outcomes-stat (re-read every call)', e); return null; }
}
function _readOptLowOutcomes() {
  const st = _optLowStat();
  const c = _optLowDocCache;
  if (st && c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.doc;
  let doc;
  try { doc = require('./safe-write.js').readJsonSync(_optLowOutcomeFile, { fallback: { version: 1, rows: [] }, onRecover: () => {} }); }
  catch (_) { return { version: 1, rows: [] }; }
  _optLowDocCache = st ? { ...st, doc } : null;
  return doc;
}
function _writeOptLowOutcomes(doc) {
  try {
    require('./safe-write.js').writeJsonSync(_optLowOutcomeFile, doc, { pretty: true, backup: true });
    const st = _optLowStat();
    _optLowDocCache = st ? { ...st, doc } : null;
    return true;
  } catch (e) { _optLowDocCache = null; console.warn(`[opt-low-outcomes] save failed: ${e.message}`); return false; }
}
function _resolveOptLowOutcome(row, existing = null) {
  const last = Number(row.last);
  const sp = row.sellPlan || {};
  const retestStatus = row.retest?.retestStatus || row.retestStatus || null;
  let status = existing?.status || 'PENDING';
  let reason = existing?.reason || 'waiting for target, stop, or failed-low evidence';

  /* A ROW THAT WAS ALREADY PAST ITS TARGET WHEN IT WAS RECORDED IS NOT A TEST.
   *
   * The targets are a recovery toward the day's high, so a leg recorded while it
   * is ALREADY high in its own range gets a target1 that sits BELOW the price it
   * was recorded at. The next poll then reports "last price reached target1" and
   * the row scores as a hit, having predicted nothing and moved nowhere.
   *
   * Measured 2026-09-11 over the 394 resolved rows in data/opt-low-outcomes.json:
   * 292 of them — 74.1% — had entry at or above target1 on the day they were
   * written, and 292 of those 292 "hit". The remaining 102 genuine setups hit
   * 84.3%. Reading 95.9% off the whole file measured a race that was already won.
   *
   * These get their own status. They are NOT folded into hits and NOT folded into
   * misses, because they are neither: nothing was risked and nothing was
   * forecast. Existing rows on disk are left exactly as they are — this changes
   * what gets WRITTEN from here, not what was already recorded. */
  const entryPx = Number(existing?.entry ?? row.last);
  if (sp.target1 != null && Number.isFinite(entryPx) && entryPx >= Number(sp.target1)) {
    return {
      status: 'NOT_A_TEST',
      reason: `entry ${entryPx} was already at or above target1 ${sp.target1} when recorded — `
        + 'nothing was forecast, so this row is neither a hit nor a miss',
    };
  }

  if (retestStatus === 'FAILED_LOW' || (sp.stop != null && last > 0 && last <= Number(sp.stop))) {
    status = 'STOP_OR_FAILED_LOW';
    reason = retestStatus === 'FAILED_LOW' ? 'retest failed below low zone' : `last price reached stop ${sp.stop}`;
  } else if (sp.finalTarget != null && last >= Number(sp.finalTarget)) {
    status = 'FINAL_TARGET';
    reason = `last price reached final target ${sp.finalTarget}`;
  } else if (sp.target2 != null && last >= Number(sp.target2)) {
    status = 'TARGET2';
    reason = `last price reached target2 ${sp.target2}`;
  } else if (sp.target1 != null && last >= Number(sp.target1)) {
    status = 'TARGET1';
    reason = `last price reached target1 ${sp.target1}`;
  }
  return { status, reason };
}
/* T40 (2026-10-12): `batch` — one /api/opt-at-low call used to read, parse, re-serialise and
   write (with a backup copy) the whole 6.4 MB ledger ONCE PER ROW, synchronously: 7.2-7.8 s
   with the event loop blocked, so every other route queued behind it (calibration 8.0 s,
   accuracy 7.8 s, fo-monitor/filings timing out were mostly this). The route now passes one
   batch { doc, index, dirty } — the ledger is read once, every row is updated in memory, and
   it is written once by _flushOptLowBatch. The per-row result is unchanged. Without `batch`
   (any other caller) it reads and writes per call, as before. */
function _optLowBatch() {
  const doc = _readOptLowOutcomes();
  if (!Array.isArray(doc.rows)) doc.rows = [];
  const index = new Map();
  for (const r of doc.rows) if (r && r.id != null && !index.has(r.id)) index.set(r.id, r);
  return { doc, index, dirty: false };
}
function _retainOptLowRows(doc, now) {
  /* Retention by DAY, not by row count (docs/150 #46). 1,000 rows spanned two
     days, so the calibration table could never reach the 30 days it needs.
     Keep the last 45 trading-day files' worth of rows; a hard ceiling of 20,000
     rows stays as the safety net. */
  const keepDays = [...new Set(doc.rows.map((r) => r.day))].sort().slice(-45);
  const keepSet = new Set(keepDays);
  doc.rows = doc.rows.filter((r) => keepSet.has(r.day)).slice(-20000);
  doc.updatedAt = now;
}
function _flushOptLowBatch(batch) {
  if (!batch || !batch.dirty) return false;
  _retainOptLowRows(batch.doc, Date.now());
  batch.dirty = false;
  return _writeOptLowOutcomes(batch.doc);
}
function _trackOptLowResearchOutcome(row, batch = null) {
  const status = String(row.buyStartStatus || row.setupStatus || 'WAIT');
  if (!['STRONG_START', 'START', 'WATCH', 'AVOID'].includes(status)) return null;
  const day = row.date || _istDateStr();
  const lowAt = Number(row.lowAt || 0);
  /* The id must NOT contain the signal.
   *
   * It used to end in `status`, and the status is a field that CHANGES: a leg
   * that rises off its low stops being START, becomes WATCH, then AVOID. Each
   * change minted a NEW id, and the previous record was never touched again —
   * so it stayed PENDING for ever.
   *
   * Measured 2026-09-07 over 1,000 recorded signals: 55 contracts had their
   * record split this way, always in the same direction —
   *
   *     23800PE  →  AVOID:TARGET1  |  START:PENDING
   *
   * The tracker therefore resolved the setups that sat still and abandoned the
   * ones that moved: START 0 of 15 resolved, WATCH 0 of 67, AVOID 376 of 917.
   * Any accuracy read off that ledger measured survivorship, not skill.
   *
   * The identity is now the contract and the low it formed against; the signal
   * rides along as a mutable field, and `signalHistory` keeps every value the
   * row has held so a later reader can still ask what it was called at entry. */
  const id = [day, row.inst, row.strike, row.type, lowAt || 'nolow'].join('|');
  const doc = batch ? batch.doc : _readOptLowOutcomes();
  if (!Array.isArray(doc.rows)) doc.rows = [];
  let rec = batch ? batch.index.get(id) : doc.rows.find(x => x.id === id);
  const now = Date.now();
  const resolved = _resolveOptLowOutcome(row, rec);
  if (!rec) {
    rec = {
      id,
      day,
      inst: row.inst,
      strike: row.strike,
      type: row.type,
      signal: status,
      openedAt: now,
      lowAt: row.lowAt || null,
      entry: row.last,
      low: row.low,
      high: row.high,
      setupScore: row.setupScore,
      probability: row.buyStartProbability,
      oiMix: row.oiMix,
      retestStatus: row.retest?.retestStatus || null,
      sellPlan: row.sellPlan || null,
      /* Context that only exists at the moment of the signal. It was all being
         dropped, so every question about WHY a call worked had to be re-derived
         from prices afterwards — and some of it cannot be.
         `fromLowPct` is the one that matters most: docs/111 measured on 465,400
         contract-days that entering 5% above the low keeps 77% of the available
         edge and 40% above keeps none. Without it stored, that curve can only be
         checked in aggregate, never against the call that was actually made. */
      fromLowPct: Number.isFinite(Number(row.fromLowPct)) ? +Number(row.fromLowPct).toFixed(2) : null,
      posInRange: Number.isFinite(Number(row.pos)) ? +Number(row.pos).toFixed(1) : null,
      dayRangePct: Number.isFinite(Number(row.rangePct)) ? +Number(row.rangePct).toFixed(2) : null,
      /* Days to expiry decides which instrument this really is: docs/105 measured
         56.6% of expiry-day near-ATM options closing at their own low against
         19.0% at 14+ days. Averaging those is averaging a lottery with a grind. */
      /* The Instrument Registry is the single source of truth for expiry —
         pop-seller once had NIFTY and SENSEX weekdays swapped by hardcoding
         them, so nothing here computes an expiry of its own. Unknown stays null;
         a guessed DTE would put every row in the wrong bucket.
         No try/catch: the registry is fail-closed and returns null for an
         unknown, empty or missing instrument. Wrapping it would have added a
         silent catch to guard against something that cannot happen. */
      dte: (() => {
        const e = instrumentRegistry.nextExpiry(row.inst);
        return e ? Math.round((new Date(e) - new Date(day)) / 86400000) : null;
      })(),
      trapFlags: Array.isArray(row.trapFlags) ? row.trapFlags.slice(0, 6) : null,
      liquidityStatus: row.liquidity?.status || null,
      spreadPct: Number.isFinite(Number(row.liquidity?.spreadPct)) ? +Number(row.liquidity.spreadPct).toFixed(2) : null,
      paperOnly: true,
      status: resolved.status,
      reason: resolved.reason,
      lastSeenAt: now,
      last: row.last,
    };
    doc.rows.push(rec);
    if (batch) batch.index.set(id, rec);
  } else {
    rec.lastSeenAt = now;
    rec.last = row.last;
    rec.setupScore = row.setupScore;
    rec.probability = row.buyStartProbability;
    rec.retestStatus = row.retest?.retestStatus || rec.retestStatus || null;
    /* The signal now moves on a record instead of forking it. `signal` is what
       it was called FIRST — that is the call the research is judging — and
       `signalNow` is where it has drifted to. Overwriting `signal` would quietly
       relabel a START that failed as the AVOID it became. */
    if (rec.signal !== status) {
      rec.signalNow = status;
      rec.signalHistory = (rec.signalHistory || [rec.signal]).concat(status).slice(-8);
    }
    rec.status = resolved.status;
    rec.reason = resolved.reason;
  }
  if (batch) batch.dirty = true;                 // retained + written once, by _flushOptLowBatch
  else { _retainOptLowRows(doc, now); _writeOptLowOutcomes(doc); }
  return { id: rec.id, status: rec.status, reason: rec.reason, paperOnly: true };
}

function _retestStatusForLowLeg({ tickPath, low, high, last }) {
  const lo = Number(low), hi = Number(high), now = Number(last);
  const ticks = (Array.isArray(tickPath) ? tickPath : [])
    .map(x => ({ t: Number(x.at || x.t || 0), p: Number(x.p) }))
    .filter(x => Number.isFinite(x.t) && Number.isFinite(x.p) && x.p > 0)
    .sort((a, b) => a.t - b.t);
  if (!(hi > lo && now > 0) || ticks.length < 3) {
    return {
      retestStatus: 'UNKNOWN',
      retestScore: 0,
      retestPenalty: 4,
      retestReason: 'not enough intraday ticks to classify a low retest',
      entryZone: null,
    };
  }

  const range = hi - lo;
  const zoneWidth = Math.max(0.05, range * 0.08, lo * 0.02);
  const zoneTop = +(lo + zoneWidth).toFixed(2);
  const bounceLevel = +(lo + range * 0.25).toFixed(2);
  const failLevel = +Math.max(0.01, lo - zoneWidth * 0.5).toFixed(2);
  const firstTouchIdx = ticks.findIndex(x => x.p <= zoneTop);
  if (firstTouchIdx < 0) {
    return {
      retestStatus: 'NO_TOUCH',
      retestScore: 0,
      retestPenalty: 3,
      retestReason: `price has not entered the low retest zone <= ${zoneTop}`,
      entryZone: { low: lo, high: zoneTop, bounceLevel, failLevel },
    };
  }

  const bounceIdxRel = ticks.slice(firstTouchIdx + 1).findIndex(x => x.p >= bounceLevel);
  if (bounceIdxRel < 0) {
    return {
      retestStatus: 'FIRST_TOUCH',
      retestScore: 0,
      retestPenalty: 6,
      retestReason: `low touched, but no bounce to ${bounceLevel} before retest`,
      entryZone: { low: lo, high: zoneTop, bounceLevel, failLevel },
    };
  }

  const bounceIdx = firstTouchIdx + 1 + bounceIdxRel;
  const retestIdxRel = ticks.slice(bounceIdx + 1).findIndex(x => x.p <= zoneTop);
  if (retestIdxRel < 0) {
    return {
      retestStatus: 'BOUNCING',
      retestScore: 3,
      retestPenalty: 0,
      retestReason: `price bounced above ${bounceLevel}; waiting for low-zone retest`,
      entryZone: { low: lo, high: zoneTop, bounceLevel, failLevel },
    };
  }

  const retestIdx = bounceIdx + 1 + retestIdxRel;
  const afterRetest = ticks.slice(retestIdx);
  const broke = afterRetest.some(x => x.p < failLevel) || now < failLevel;
  if (broke) {
    return {
      retestStatus: 'FAILED_LOW',
      retestScore: -15,
      retestPenalty: 18,
      retestReason: `retest failed: price broke below ${failLevel}`,
      entryZone: { low: lo, high: zoneTop, bounceLevel, failLevel },
    };
  }

  const status = now > zoneTop ? 'HELD_LOW' : 'RETESTING';
  return {
    retestStatus: status,
    retestScore: status === 'HELD_LOW' ? 10 : 4,
    retestPenalty: 0,
    retestReason: status === 'HELD_LOW'
      ? `low retest held and price is back above ${zoneTop}`
      : `price is retesting the low zone ${lo}-${zoneTop}`,
    entryZone: { low: lo, high: zoneTop, bounceLevel, failLevel },
  };
}

function _setupQualityForLowLeg({ pos, fromLowPct, bouncePoP, oiMix, truth, priceFreshness, oiFreshness, liquidity, sellPlan, retest }) {
  const flags = [];
  if (oiMix === 'CONFLICT') flags.push('OI_CONFLICT');
  if (priceFreshness?.status === 'STALE') flags.push('STALE_PRICE');
  if (oiFreshness?.status === 'STALE') flags.push('STALE_OI');
  if (liquidity?.status === 'WIDE') flags.push('WIDE_SPREAD');
  if (retest?.retestStatus === 'FAILED_LOW') flags.push('FAILED_LOW');
  if (truth === 'PENDING' && Number(fromLowPct) <= 2) flags.push('FALLING_KNIFE');
  if (sellPlan?.rewardRisk != null && sellPlan.rewardRisk < 1.2) flags.push('POOR_RR');

  let score = Number(bouncePoP || 0);
  if (oiMix === 'SUPPORT') score += 8;
  if (truth === 'TRUE') score += 5;
  score += Number(retest?.retestScore || 0);
  score -= Number(priceFreshness?.penalty || 0);
  score -= Number(oiFreshness?.penalty || 0);
  score -= Number(liquidity?.penalty || 0);
  score -= Number(retest?.retestPenalty || 0);
  score -= flags.includes('FALLING_KNIFE') ? 8 : 0;
  score = +Math.max(0, Math.min(100, score)).toFixed(1);

  const status = flags.length ? 'AVOID'
    : (Number(pos) <= 12 || Number(fromLowPct) <= 8) && score >= 78 ? 'READY'
    : (Number(pos) <= 20 || Number(fromLowPct) <= 12) && score >= 68 ? 'WATCH'
    : 'WAIT';
  return {
    setupStatus: status,
    setupScore: score,
    trapFlags: flags,
    setupReason: flags.length
      ? `Avoid: ${flags.join(', ')}.`
      : `${status}: score ${score} from PoP, OI, retest, freshness, liquidity and reward/risk.`,
  };
}

function _buyStartForLowLeg({ pos, fromLowPct, bouncePoP, oiMix, truth, priceFreshness, oiFreshness, liquidity, setupStatus, retest }) {
  const nearLow = Number(pos) <= 12 || Number(fromLowPct) <= 8;
  let probability = Number(bouncePoP || 0);
  if (oiMix === 'SUPPORT') probability += 6;
  else if (oiMix === 'CONFLICT') probability -= 14;
  else if (oiMix === 'UNKNOWN') probability -= 4;
  if (truth === 'PENDING') probability -= 6;
  if (retest?.retestStatus === 'HELD_LOW') probability += 8;
  else if (retest?.retestStatus === 'RETESTING') probability += 3;
  else if (retest?.retestStatus === 'FIRST_TOUCH') probability -= 5;
  else if (retest?.retestStatus === 'FAILED_LOW') probability -= 18;
  probability -= Number(priceFreshness?.penalty || 0);
  probability -= Number(oiFreshness?.penalty || 0);
  probability -= Number(liquidity?.penalty || 0);
  probability -= Number(retest?.retestPenalty || 0);
  probability = +Math.max(0, Math.min(95, probability)).toFixed(1);

  const blocked = oiMix === 'CONFLICT' || setupStatus === 'AVOID';
  const status = blocked
    ? 'AVOID'
    : nearLow && probability >= 82 && retest?.retestStatus === 'HELD_LOW'
    ? 'STRONG_START'
    : nearLow && probability >= 75
    ? 'START'
    : nearLow && probability >= 68
      ? 'WATCH'
      : 'WAIT';
  const reason = status === 'STRONG_START'
    ? `Strong buy-start research flag: low retest held, adjusted probability ${probability}%, OI ${oiMix}.`
    : status === 'START'
    ? `Buy-start research flag: near day low, adjusted probability ${probability}%, OI ${oiMix}.`
    : status === 'WATCH'
      ? `Watch only: near day low but adjusted probability ${probability}% has not cleared 75%.`
      : status === 'AVOID'
        ? `Avoid: trap/data-quality gate blocks this low-buy setup at adjusted probability ${probability}%.`
      : `No buy-start flag: ${nearLow ? 'probability/OI gate not clear' : 'not close enough to the day low'}.`;
  return {
    buyStart: status === 'START' || status === 'STRONG_START',
    buyStartStatus: status,
    buyStartProbability: probability,
    buyStartReason: reason + ' Paper/research context only; no live order is authorised.',
    buyStartGate: {
      minProbability: 75,
      maxPosPct: 12,
      maxFromLowPct: 8,
      strongStartRequiresRetest: 'HELD_LOW',
      oiConflictBlocks: true,
      paperOnly: true,
    },
  };
}

/* Where each leg is sitting inside TODAY'S range, right now.
 *
 * WHY IT READS MEMORY AND NOT THE CHAIN
 *   /api/options/snapshot triggers an upstream broker fetch whenever its 4-second
 *   cache has lapsed, so a page polling it every 15-30s forces a fresh chain call
 *   every single time — the exact mechanism that produced the Upstox 429 on
 *   2026-07-27. `_optHL` already holds the running high, low and tick path for every
 *   leg, filled as a side effect of chains fetched for other reasons. Reading it
 *   costs nothing upstream, which is why this endpoint exists at all rather than the
 *   page just calling the snapshot.
 *
 * WHAT IT IS NOT
 *   `pos` is a fact: 0 means the leg is trading at its session low. It is NOT a
 *   signal. A leg sits at its low because it has been falling, and this platform's
 *   own 1200-trade backtest put directional option BUYING at a profit factor of 0.94
 *   — a net loser. Nothing here contradicts that; it only says where the price is.
 */
app.get('/api/opt-at-low', (req, res) => {
  try {
    const inst = String(req.query.inst || 'NIFTY').toUpperCase();
    const store = _optHL[inst];
    if (!store) return res.status(400).json({ error: `unknown instrument ${inst}` });
    const minLast = Math.max(0, Number(req.query.min ?? 10) || 0);
    const minRangePct = Math.max(0, Number(req.query.minRangePct ?? 0) || 0);
    const today = _istDateStr();

    const rows = [];
    let noTick = 0, noRange = 0, belowFloor = 0, thinRange = 0, staleDay = 0;
    let trueCount = 0, pendingCount = 0, unknownTruthCount = 0;
    const outcomeBatch = _optLowBatch();          // T40: the ledger is read once and written once per call
    for (const [key, rec] of store) {
      if (!rec || rec.date !== today) { staleDay++; continue; }
      const us = key.lastIndexOf('_');
      const strike = Number(key.slice(0, us)), type = key.slice(us + 1);
      if (!Number.isFinite(strike) || (type !== 'CE' && type !== 'PE')) continue;

      // Freshest first: the tick path is updated on every LTP move. But it is
      // memory-only and is NOT restored at boot, so straight after a restart every
      // leg looks untraded — measured on 2026-07-29, 138 of 138. The minute bars are
      // restored from the day file, so they carry the price across a restart; the
      // newest bar's close is the last price we saw. One source is live, the other
      // survives, and between them the endpoint answers immediately either way.
      const tail = rec.tickPath && rec.tickPath.length ? rec.tickPath[rec.tickPath.length - 1] : null;
      let last = tail && Number.isFinite(tail.p) ? tail.p : null;
      let lastAt = tail && Number.isFinite(Number(tail.at || tail.t)) ? Number(tail.at || tail.t) : null;
      if (last === null) {
        const d = _optMin.get(`${inst}|${strike}|${type}`);
        if (d && d.day === today && d.bars && d.bars.size) {
          let newest = -1;
          for (const m of d.bars.keys()) if (m > newest) newest = m;
          const bar = d.bars.get(newest);
          if (bar && Number.isFinite(bar[3])) {
            last = bar[3];
            lastAt = newest > 0 ? newest * 60_000 : null;
          }
        }
      }
      if (last === null) { noTick++; continue; }          // never traded here today
      const high = Number(rec.high), low = Number(rec.low);
      if (!Number.isFinite(high) || !Number.isFinite(low) || high <= low) { noRange++; continue; }
      if (last < minLast) { belowFloor++; continue; }

      // A leg whose whole day spanned 1% of its premium is not "at a low" in any
      // usable sense — it has not moved. The range gate is what separates a strike
      // that fell from one that simply sat there.
      const rangePct = ((high - low) / low) * 100;
      if (rangePct < minRangePct) { thinRange++; continue; }

      const pos = +Math.min(100, Math.max(0, ((last - low) / (high - low)) * 100)).toFixed(1);
      const fromLowPct = +Math.max(0, ((last - low) / low) * 100).toFixed(2);
      const lowProximity = 100 - pos;
      const pastReturnPct = Math.min(150, rangePct);
      const bouncePoP = +Math.max(5, Math.min(85,
        25 + lowProximity * 0.35 + pastReturnPct * 0.18 - fromLowPct * 0.12
      )).toFixed(1);
      const lowAtMs = Number(rec.lowAt || 0);
      const highAtMs = Number(rec.highAt || 0);
      const truth = lowAtMs > 0 && highAtMs > 0
        ? (highAtMs > lowAtMs ? 'TRUE' : 'PENDING')
        : 'UNKNOWN';
      const truthReason = truth === 'TRUE'
        ? 'The session high happened after the session low, so a low-to-high path exists today.'
        : truth === 'PENDING'
          ? 'The latest low happened after the recorded high; a future bounce is not proven yet.'
          : 'The low/high timestamps are incomplete, so the low-to-high path is not verified.';
      if (truth === 'TRUE') trueCount++;
      else if (truth === 'PENDING') pendingCount++;
      else unknownTruthCount++;
      const lowHighAccuracyPct = truth === 'TRUE' ? 100 : truth === 'PENDING' ? 0 : null;
      const accuracyReason = truth === 'TRUE'
        ? 'Counts as correct for the visible low-to-high accuracy because the high happened after the low.'
        : truth === 'PENDING'
          ? 'Counts as pending/not-correct for the visible low-to-high accuracy because the high has not happened after this latest low yet.'
          : 'Excluded from visible low-to-high accuracy because timestamps are incomplete.';
      const doi = _latestNoFetchDoi(inst, store, strike);
      const oiRead = doi
        ? _oiMixForLowLeg(type, doi.ce, doi.pe, doi.source, doi)
        : {
            oiMix: 'UNKNOWN',
            oiMixScore: null,
            oiMixReason: 'OI mix unavailable: no H/L OI, cached option snapshot, or in-memory OI snapshot exists for this strike yet.',
            oiAnalysis: {
              verdict: 'UNKNOWN',
              source: 'none',
              ceChangeOI: null,
              peChangeOI: null,
              sideChangeOI: null,
              oppositeChangeOI: null,
              supportScore: null,
              basis: 'same-strike CE/PE change-OI',
              note: 'No cached/in-memory OI context exists for this strike yet.',
            },
          };
      const priceFreshness = _freshnessStatus(lastAt ? Date.now() - lastAt : null);
      const oiFreshness = doi ? _freshnessStatus(doi.ageMs, 180_000) : _freshnessStatus(null, 180_000);
      const liquidity = _latestNoFetchLiquidity(inst, store, strike, type, last);
      const sellPlanRead = _sellHighPlanForLowLeg({ last, low, high });
      const retest = _retestStatusForLowLeg({ tickPath: rec.tickPath, low, high, last });
      const setupRead = _setupQualityForLowLeg({
        pos,
        fromLowPct,
        bouncePoP,
        oiMix: oiRead.oiMix,
        truth,
        priceFreshness,
        oiFreshness,
        liquidity,
        sellPlan: sellPlanRead.sellPlan,
        retest,
      });
      const buyStartRead = _buyStartForLowLeg({
        pos,
        fromLowPct,
        bouncePoP,
        oiMix: oiRead.oiMix,
        truth,
        priceFreshness,
        oiFreshness,
        liquidity,
        setupStatus: setupRead.setupStatus,
        retest,
      });

      const outRow = {
        inst, strike, type, last, high, low,
        date: today,
        oi: _numOrNull(rec.oi), changeOI: _numOrNull(rec.changeOI),
        highAt: rec.highAt || null, lowAt: rec.lowAt || null,
        points: +(high - low).toFixed(2),
        rangePct: +rangePct.toFixed(2),
        pastReturnPct: +rangePct.toFixed(2),
        bouncePoP,
        popReason: `research-only: ${+rangePct.toFixed(2)}% past intraday range, ${pos}% inside range, ${fromLowPct}% above low`,
        lowHighTruth: truth,
        truthReason,
        lowHighAccuracyPct,
        accuracyReason,
        oiMix: oiRead.oiMix,
        oiMixScore: oiRead.oiMixScore,
        oiMixReason: oiRead.oiMixReason,
        oiAnalysis: oiRead.oiAnalysis,
        priceFreshness,
        oiFreshness,
        liquidity,
        retest,
        ...sellPlanRead,
        ...setupRead,
        ...buyStartRead,
        // 0 = trading at the session low, 100 = at the session high. Clamped, because
        // rec.high only advances on a CONFIRMED extreme — the verifier makes a
        // candidate wait a poll — so a live tick can legitimately sit just above the
        // confirmed high and produce 100.8%. That is the verifier working, not an
        // error, but a percentage over 100 reads as a bug.
        pos,
        // Clamped for the same reason as `pos`: a tick below the confirmed low means
        // the leg is MAKING a new low that the verifier has not ratified yet. It is
        // at its low, not minus two percent away from it.
        fromLowPct,
        // Stated plainly so the page does not have to infer it from a zero.
        atLow: last <= low,
      };
      outRow.researchOutcome = _trackOptLowResearchOutcome(outRow, outcomeBatch);
      rows.push(outRow);
    }
    _flushOptLowBatch(outcomeBatch);
    rows.sort((a, b) => a.pos - b.pos || b.rangePct - a.rangePct);

    res.json({
      ok: true, inst, date: today, at: Date.now(),
      bars: 'sampled', barsWhy: _BARS_WHY_OPT,   // T78: lows / last prices are REST chain samples, not trades
      floor: minLast, minRangePct,
      // Every leg is accounted for: a list that showed only the survivors would read
      // as though the whole chain were sitting at its low.
      counts: { returned: rows.length, tracked: store.size, noTick, noRange,
                belowFloor, thinRange, otherDay: staleDay,
                lowHighTrue: trueCount, lowHighPending: pendingCount,
                lowHighUnknown: unknownTruthCount,
                lowHighAccuracyPct: (trueCount + pendingCount)
                  ? +(trueCount / (trueCount + pendingCount) * 100).toFixed(1)
                  : null },
      rows,
    });
  } catch (e) {
    _optLowDocCache = null;    // a throw mid-batch may leave unwritten edits on the kept copy: re-read from disk next time
    res.status(500).json({ error: e.message });
  }
});

/* ── /api/opt-at-low/verify — is the page's data TRUE? ────────────────────────
 *
 * The `TRUTH` column already on the page is SELF-REFERENTIAL: it asks whether a
 * high arrived after the latest low inside the same tracker. A tracker that
 * recorded the wrong low would still answer that question happily.
 *
 * This asks a different question, the one that actually deserves the word
 * verify: does an INDEPENDENT source agree? The 1-minute option candles in
 * data/opt-candles are written by a separate path from the H/L tracker, so
 * comparing the two is a real cross-check — the same method that caught a vendor
 * quoting INDIGRID 20% below its own 52-week low.
 *
 * Three verdicts, never merged:
 *   VERIFIED      an independent source was read and it agrees
 *   MISMATCH      it was read and it disagrees — the rows are named
 *   UNVERIFIABLE  there is nothing to compare against
 *
 * UNVERIFIABLE is the important one. No candle file must never render as a tick.
 */
/* One option tick. Below this, a percentage is arithmetic rather than a
   disagreement — the exchange cannot quote a difference smaller than it. */
const TICK = 0.05;

app.get('/api/opt-at-low/verify', (req, res) => {
  const inst = String(req.query.inst || 'NIFTY').toUpperCase();
  const tolPct = Math.max(0.1, Number(req.query.tolPct) || 2);
  const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const out = {
    ok: true, inst, tradingDay: day, tolerancePct: tolPct,
    checkedAt: new Date().toISOString(),
  };
  try {
    const fs2 = require('fs');
    const file = require('path').join(_optCandDir, `${day}.json`);

    // ── internal consistency first: it needs no second source ──
    /* _optHL[inst] is a Map keyed "<strike>_<TYPE>", and the record carries
       neither strike nor type — they live only in the key. Object.values() on a
       Map returns [], which would have made this panel report "nothing tracked"
       instead of failing, and a verification panel that quietly finds nothing is
       worse than no panel at all. */
    const store = _optHL[inst] instanceof Map ? _optHL[inst] : new Map();
    const rows = [];
    for (const [key, r] of store) {
      if (!r || r.date !== day) continue;
      const [strike, type] = String(key).split('_');
      rows.push({ ...r, strike: Number(strike), type, key });
    }
    /* Did the boot-time restore actually reach these records? Without this the
       previous round of fixes could only be judged by whether the mismatch count
       moved, which is the least informative signal available. */
    const restoredFromCandles = rows.filter((r) => r.restoredFromCandles).length;
    const impossible = [];
    for (const r of rows) {
      const lo = Number(r.low), hi = Number(r.high);
      const last = Number(r.tickPath && r.tickPath.length ? r.tickPath[r.tickPath.length - 1].p : NaN);
      if (Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) impossible.push({ k: r.key, why: `low ${lo} > high ${hi}` });
      else if (Number.isFinite(last) && Number.isFinite(lo) && last < lo - 0.001) impossible.push({ k: r.key, why: `last ${last} below its own low ${lo}` });
      else if (Number.isFinite(last) && Number.isFinite(hi) && last > hi + 0.001) impossible.push({ k: r.key, why: `last ${last} above its own high ${hi}` });
    }

    if (!fs2.existsSync(file)) {
      return res.json({ ...out, verdict: 'UNVERIFIABLE',
        reason: `no option candles for ${day} — there is nothing to compare the tracker against`,
        tracked: rows.length, internalImpossible: impossible.length, impossible: impossible.slice(0, 10),
        note: 'This is an absence of evidence, not a clean bill of health.' });
    }

    const series = (require('./safe-write').readJsonSync(file, { fallback: null }) || {}).series || {};
    let checked = 0, lowMismatch = 0, highMismatch = 0, notInCandles = 0;
    const detail = [];
    for (const r of rows) {
      const bars = series[`${inst}|${r.strike}|${r.type}`];
      if (!Array.isArray(bars) || !bars.length) { notInCandles++; continue; }
      checked++;
      const cLow = Math.min(...bars.map((b) => b[3]));
      const cHigh = Math.max(...bars.map((b) => b[2]));
      const dl = cLow > 0 ? (Number(r.low) - cLow) / cLow * 100 : 0;
      const dh = cHigh > 0 ? (Number(r.high) - cHigh) / cHigh * 100 : 0;
      /* A percentage alone cries wolf on penny options: one tick (₹0.05) is 4.3%
         of a ₹1.15 premium, so a single-tick difference would fail every time and
         the panel would be ignored inside a week. A disagreement has to clear BOTH
         the percentage and one tick to count. */
      const beyond = (diffPct, tracker, candles) =>
        Math.abs(diffPct) > tolPct && Math.abs(tracker - candles) > TICK;
      if (beyond(dl, Number(r.low), cLow)) { lowMismatch++; detail.push({ k: `${r.strike}${r.type}`, field: 'low', tracker: +Number(r.low).toFixed(2), candles: +cLow.toFixed(2), diffPct: +dl.toFixed(1) }); }
      if (beyond(dh, Number(r.high), cHigh)) { highMismatch++; detail.push({ k: `${r.strike}${r.type}`, field: 'high', tracker: +Number(r.high).toFixed(2), candles: +cHigh.toFixed(2), diffPct: +dh.toFixed(1) }); }
    }

    const bad = lowMismatch + highMismatch + impossible.length;
    res.json({ ...out,
      verdict: checked === 0 ? 'UNVERIFIABLE' : (bad === 0 ? 'VERIFIED' : 'MISMATCH'),
      tracked: rows.length, crossChecked: checked, notInCandles, restoredFromCandles,
      lowMismatch, highMismatch, internalImpossible: impossible.length,
      detail: detail.slice(0, 20), impossible: impossible.slice(0, 10),
      bars: 'sampled', barsWhy: _BARS_WHY_OPT,
      source: 'data/opt-candles — written by a separate path from the H/L tracker',
      reason: checked === 0
        ? 'the candle file exists but holds none of the tracked strikes'
        : bad === 0
          ? `${checked} strikes agree with the candles within ${tolPct}%`
          : `${bad} disagreement(s) across ${checked} cross-checked strikes`,
    });
  } catch (e) {
    res.status(500).json({ ok: false, verdict: 'UNVERIFIABLE', reason: `verification failed: ${e.message}` });
  }
});

/* ── /api/opt-at-low/accuracy — accuracy resolved against a SECOND source ─────
 *
 * The ledger's own status field cannot be trusted for this. Its id used to carry
 * the signal, so a setup that moved off its low minted a new record and the old
 * one stayed PENDING for ever — measured 2026-09-07: START 0 of 15 resolved,
 * AVOID 376 of 917. The ledger resolved what sat still and abandoned what moved.
 *
 * This re-resolves every recorded signal against the 1-minute option candles,
 * which are written by a different path, and reports on ONE yardstick: did the
 * trade reach +1R / +2R / +3R before its stop, where R is the entry-to-stop
 * distance the signal itself recorded. Raw target-hit rates are not comparable
 * across signal classes — measured the same day, AVOID's target1 sat 8.5% away
 * and START's 20.9%, so the easier target won on arithmetic alone.
 *
 * A minute bar holding both the stop and a target does not say which came first.
 * The STOP is assumed. Never the profitable outcome.
 */

/* Wilson score interval. A rate quoted without one hides its own sample size:
   27% from 15 signals and 27% from 500 are different claims, and the charter
   requires the difference to be visible. */
function _wilson(hits, n, z = 1.96) {
  if (!n) return null;
  const p = hits / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d;
  const m = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, +((c - m) * 100).toFixed(0)), Math.min(100, +((c + m) * 100).toFixed(0))];
}

/* T40 (2026-10-12): 0.8 s of synchronous work when alone (every recorded signal re-resolved
   against its 1-minute candles), 7.8 s under load. It is a research table that moves a few
   rows a minute, so it is a snapshot: recomputed at most every 2 minutes while someone is
   reading it, served with computedAt/ageSec/stale. */
const _optLowAccSnap = _routeSnap({
  name: 'opt-at-low-accuracy', maxAgeMs: 120000, coldWaitMs: 4000, hardTimeoutMs: 60000,
  compute: async () => _optLowAccuracy(),
});
app.get('/api/opt-at-low/accuracy', (req, res) => {
  /* .then, not await: this whole region is held by test/opt-at-low to awaiting nothing upstream */
  _optLowAccSnap.read()
    .then((r) => _snapRespond(res, r, { body: (d) => d, empty: {} }))
    .catch((e) => res.status(500).json({ ok: false, reason: `accuracy could not be resolved: ${e.message}` }));
});
function _optLowAccuracy() {
  {
    const A = require('./bt-signal-accuracy.js');
    /* The project's safe reader, not a raw JSON.parse: a torn ledger must come
       back as an empty list with a recovery attempt, not throw inside a route.
       (T40: through the mtime-keyed copy — the same safe reader on a miss.) */
    const doc = _readOptLowOutcomes();
    const rows = doc.rows || [];
    const cache = new Map();
    const by = {}, ctrl = {}, byDTE = {};
    let unverifiable = 0;
    for (const s of rows) {
      const sp = s.sellPlan || {};
      const entry = Number(s.entry), stop = Number(sp.stop);
      if (!(entry > 0) || !Number.isFinite(stop) || stop >= entry) { unverifiable++; continue; }
      const bars = A.bars(s.day, s.inst, s.strike, s.type, cache);
      if (!Array.isArray(bars) || !bars.length) { unverifiable++; continue; }
      const after = bars.filter((b) => b[0] >= (Number(s.openedAt) || 0));
      if (!after.length) { unverifiable++; continue; }
      const R = entry - stop;
      const k = s.signal || 'UNKNOWN';
      const a = (by[k] = by[k] || { n: 0, r1: 0, r2: 0, r3: 0, stopped: 0, flat: 0 });
      a.n++;
      let best = 0;
      for (const [, , hi, lo] of after) {
        if (lo <= stop) { best = -1; break; }              // stop first, always assumed
        if (hi >= entry + 3 * R) { best = 3; break; }
        if (hi >= entry + 2 * R) best = Math.max(best, 2);
        else if (hi >= entry + R) best = Math.max(best, 1);
      }
      if (best === -1) a.stopped++;
      else if (best === 0) a.flat++;
      else { a.r1++; if (best >= 2) a.r2++; if (best >= 3) a.r3++; }

      /* THE CONTROL the charter requires. Same contract, same day, same stop and
         targets in R terms — but entered at a random minute instead of when the
         detector fired. If the signal cannot beat this, the entry has no edge,
         and "no edge" is an acceptable finding.
         The generator is seeded off the row's own identity so the control is
         reproducible: an unseeded control gives a different answer every call
         and can be re-rolled until it flatters the signal. */
      const seed = (String(s.id || '') + '|' + s.openedAt).split('')
        .reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 7) >>> 0;
      const pick = bars[seed % bars.length];
      const cEntry = Number(pick && pick[4]);
      if (cEntry > 0) {
        const cAfter = bars.filter((b) => b[0] >= pick[0]);
        const cStop = cEntry - R;                       // the SAME risk, not the same price
        const c = (ctrl[k] = ctrl[k] || { n: 0, r1: 0, stopped: 0, flat: 0 });
        c.n++;
        let cb = 0;
        for (const [, , hi, lo] of cAfter) {
          if (lo <= cStop) { cb = -1; break; }
          if (hi >= cEntry + R) { cb = 1; break; }
        }
        if (cb === -1) c.stopped++; else if (cb === 1) c.r1++; else c.flat++;
      }

      /* Days to expiry decides which instrument this is. docs/105: 56.6% of
         expiry-day near-ATM options close at their own low against 19.0% at
         14+ days. One blended number hides that completely. */
      const d = Number.isFinite(Number(s.dte)) ? Number(s.dte) : null;
      const bucket = d === null ? 'unknown' : d <= 0 ? '0 expiry' : d <= 2 ? '1-2' : d <= 6 ? '3-6' : d <= 13 ? '7-13' : '14+';
      const bd = (byDTE[bucket] = byDTE[bucket] || { n: 0, r1: 0, stopped: 0 });
      bd.n++; if (best === -1) bd.stopped++; else if (best >= 1) bd.r1++;
    }
    const days = [...new Set(rows.map((r) => r.day))].sort();
    const pct = (v, n) => (n ? +(v / n * 100).toFixed(0) : null);
    return ({
      ok: true,
      bars: 'sampled', barsWhy: _BARS_WHY_OPT,
      source: 'data/opt-candles — a separate writer from the outcome ledger',
      yardstick: 'reached +1R/+2R/+3R before the stop; R = entry − stop as recorded',
      ambiguousRule: 'a bar holding both stop and target counts as the STOP',
      sessions: days.length, days, signalsExamined: rows.length, unverifiable,
      /* The charter refuses a headline built on a thin sample, so the gate is in
         the payload rather than left to whoever renders it. */
      gate: { minSessions: 20, minPerClass: 30 },
      classes: Object.fromEntries(Object.entries(by).map(([k, a]) => {
        const c = ctrl[k];
        return [k, {
          n: a.n, stoppedPct: pct(a.stopped, a.n), flatPct: pct(a.flat, a.n),
          r1Pct: pct(a.r1, a.n), r2Pct: pct(a.r2, a.n), r3Pct: pct(a.r3, a.n),
          /* The interval, not just the midpoint. */
          r1CI: _wilson(a.r1, a.n),
          /* And the control beside it. `edge` is the signal minus a random entry
             on the same contract with the same risk — the number that decides
             whether the detector is doing anything. A negative or
             interval-overlapping edge means it is not. */
          control: c ? { n: c.n, r1Pct: pct(c.r1, c.n), r1CI: _wilson(c.r1, c.n) } : null,
          edgeVsRandomPct: c && c.n ? +((a.r1 / a.n - c.r1 / c.n) * 100).toFixed(0) : null,
          sufficient: a.n >= 30 && days.length >= 20,
        }];
      })),
      /* Same yardstick, sliced by how far the contract was from expiry. */
      byDTE: Object.fromEntries(Object.entries(byDTE).map(([k, a]) => [k, {
        n: a.n, r1Pct: pct(a.r1, a.n), stoppedPct: pct(a.stopped, a.n), r1CI: _wilson(a.r1, a.n),
      }])),
      controlNote: 'random entry = a randomly chosen minute of the same session on the same '
        + 'contract, carrying the same risk in R. Seeded off the row id so it is reproducible.',
      /* Step 6 — where a call DRIFTS to after it is made.
         A gate whose STARTs turn into AVOID within minutes fires too early; one
         whose STARTs stay START and still lose fires wrongly. Those are different
         defects with different fixes, and a single accuracy number cannot tell
         them apart. `signal` is the first label, `signalNow` the latest —
         recorded from 2026-09-07, so older rows report as `stable` by absence
         and are counted separately rather than assumed unchanged. */
      migration: (() => {
        const m = {};
        for (const s of rows) {
          const from = s.signal || 'UNKNOWN';
          const to = s.signalNow || null;
          const g = (m[from] = m[from] || { n: 0, stayed: 0, movedTo: {}, notTracked: 0 });
          g.n++;
          if (!('signalNow' in s) && !Array.isArray(s.signalHistory)) g.notTracked++;
          else if (!to || to === from) g.stayed++;
          else g.movedTo[to] = (g.movedTo[to] || 0) + 1;
        }
        return m;
      })(),
    });
  }
}

/* THE CALIBRATION TABLE FOR THE BUY-LOW CALL. (docs/136, docs/150 #41)
 *
 * Rows that were never a test are excluded twice over: NOT_A_TEST as written by
 * the resolver since 2026-09-14, AND any older row whose entry was already at or
 * above target1 when recorded (74.1% of the first 394 resolved rows). PENDING
 * rows are counted but not scored. Below MIN_RESOLVED (30, the same bar as
 * fo-calibration) no rate is published — the bands are shown with counts only,
 * and the response says why. */
app.get('/api/opt-at-low/calibration', (_req, res) => {
  try {
    const doc = _readOptLowOutcomes();
    const rows = Array.isArray(doc.rows) ? doc.rows : [];
    const MIN = 30;
    const isTest = (r) => {
      const t1 = r.sellPlan && r.sellPlan.target1;
      if (r.status === 'NOT_A_TEST') return false;
      if (t1 != null && Number(r.entry) >= Number(t1)) return false;   // pre-fix rows that were already past target
      return true;
    };
    const tests = rows.filter(isTest);
    const scoredRows = tests.filter((r) => r.status && r.status !== 'PENDING');
    const hit = (r) => ['TARGET1', 'TARGET2', 'FINAL_TARGET'].includes(r.status);
    const bands = {};
    for (const r of scoredRows) {
      const p = Number(r.probability);
      if (!Number.isFinite(p)) continue;
      const b = `${Math.floor(p / 10) * 10}-${Math.floor(p / 10) * 10 + 9}`;
      bands[b] = bands[b] || { n: 0, hit: 0 };
      bands[b].n++; if (hit(r)) bands[b].hit++;
    }
    const days = [...new Set(rows.map((r) => r.day))].sort();
    const scored = scoredRows.length;
    const calibrated = scored >= MIN;
    for (const b of Object.values(bands)) b.observedPct = calibrated ? Math.round((b.hit / b.n) * 1000) / 10 : null;
    res.json({
      ok: true, updatedAt: doc.updatedAt || null,
      rows: rows.length, tests: tests.length, notTests: rows.length - tests.length,
      scored, pending: tests.length - scored, hits: scoredRows.filter(hit).length,
      minResolved: MIN, status: calibrated ? 'CALIBRATED' : 'UNCALIBRATED',
      hitRate: calibrated ? Math.round((scoredRows.filter(hit).length / scored) * 1000) / 10 : null,
      bands, days: { count: days.length, first: days[0] || null, last: days[days.length - 1] || null },
      note: !calibrated
        ? `${scored} scored tests of a minimum ${MIN}. Band counts are shown; no rate is published, because a percentage from a handful of cases is theatre.`
        : `observedPct per band is what happened when the call stated that band. Stated 0-9% resolving near 75% (docs/136) means the level is wrong even though the ordering is right.`,
      caveats: [
        '"hit" means the polled price touched the target; fills, spread and stop-before-target ordering are not resolved (docs/150 #42, #43)',
        days.length < 30 ? `only ${days.length} day(s) covered — a rate from fewer than 30 days is an anecdote` : null,
      ].filter(Boolean),
    });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/opt-at-low/outcomes', (req, res) => {
  try {
    const inst = req.query.inst ? String(req.query.inst).toUpperCase() : null;
    const day = req.query.date ? String(req.query.date).slice(0, 10) : null;
    const doc = _readOptLowOutcomes();
    let rows = Array.isArray(doc.rows) ? doc.rows : [];
    if (inst) rows = rows.filter(r => r.inst === inst);
    if (day) rows = rows.filter(r => r.day === day);
    const summary = rows.reduce((m, r) => {
      const k = r.status || 'UNKNOWN';
      m[k] = (m[k] || 0) + 1;
      return m;
    }, {});
    res.json({ ok: true, updatedAt: doc.updatedAt || null, count: rows.length, summary, rows: rows.slice(-250) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Black-Scholes greeks + option details from REAL per-strike IV (honest, model-derived).
function _optionDetails(spot, strike, ltp, ivPct, dteDays, type) {
  const S = Number(spot), K = Number(strike), sigma = (Number(ivPct) || 0) / 100;
  const T = Math.max(Number(dteDays) || 0.5, 0.25) / 365, r = 0.065;
  const intrinsic = type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S);
  const timeValue = Math.max(0, (Number(ltp) || 0) - intrinsic);
  const breakeven = type === 'CE' ? K + (Number(ltp) || 0) : K - (Number(ltp) || 0);
  let greeks = null;
  if (S > 0 && K > 0 && sigma > 0 && T > 0) {
    const ncdf = x => { const b1=0.319381530,b2=-0.356563782,b3=1.781477937,b4=-1.821255978,b5=1.330274429,p=0.2316419,c=0.39894228;
      if (x >= 0){ const t=1/(1+p*x); return 1-c*Math.exp(-x*x/2)*t*(t*(t*(t*(t*b5+b4)+b3)+b2)+b1); }
      return 1-ncdf(-x); };
    const d1 = (Math.log(S/K)+(r+sigma*sigma/2)*T)/(sigma*Math.sqrt(T)), d2 = d1-sigma*Math.sqrt(T);
    const pdf = Math.exp(-d1*d1/2)/Math.sqrt(2*Math.PI);
    const gamma = pdf/(S*sigma*Math.sqrt(T)), vega = S*Math.sqrt(T)*pdf/100;
    let delta, theta;
    if (type === 'CE'){ delta = ncdf(d1); theta = (-(S*pdf*sigma)/(2*Math.sqrt(T)) - r*K*Math.exp(-r*T)*ncdf(d2))/365; }
    else { delta = ncdf(d1)-1; theta = (-(S*pdf*sigma)/(2*Math.sqrt(T)) + r*K*Math.exp(-r*T)*ncdf(-d2))/365; }
    greeks = { delta:+delta.toFixed(4), gamma:+gamma.toFixed(4), theta:+theta.toFixed(2), vega:+vega.toFixed(2) };
  }
  return { intrinsic:+intrinsic.toFixed(2), timeValue:+timeValue.toFixed(2), breakeven:+breakeven.toFixed(2), moneyness: type==='CE'?(S>=K?'ITM':'OTM'):(S<=K?'ITM':'OTM'), greeks };
}

app.get('/api/option-strike-history', async (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  const strike = parseInt(req.query.strike, 10);
  if (!Number.isFinite(strike)) {
    return res.status(400).json({ error: 'strike query is required' });
  }
  try {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const interval = meta.step;
    const atm = Math.round(spot / interval) * interval;
    const row = chain.strikes.find(r => Number(r.strike) === Number(strike));
    if (!row) {
      return res.status(404).json({ error: 'Strike not found', inst, strike, atm, spot: +spot.toFixed(2) });
    }
    // days-to-expiry from the gamma-blast detector (falls back to 3) for greeks
    let dte = 3;
    try { const exp = (gammaBlastEngine.status().detect || {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date.parse(exp + 'T15:30:00+05:30') - Date.now()) / 86400000); } catch (e) { _noteCatch('gb-expiry-dte', e); }
    const buildLeg = (leg, type) => {
      if (!leg) return null;
      const ltp = +Number(leg.ltp || 0).toFixed(2), iv = +Number(leg.iv || 0).toFixed(2);
      const base = _withLegHistory(inst, strike, {
        ltp, high: _fx(_numOrNull(leg.high), 2), low: _fx(_numOrNull(leg.low), 2),
        bid: _fx(_numOrNull(leg.bid), 2), ask: _fx(_numOrNull(leg.ask), 2),
        oi: _numOrNull(leg.oi), changeOI: _numOrNull(leg.changeOI),
        volume: _numOrNull(leg.volume), iv
      }, type);
      return { ...base, ...(_optionDetails(spot, strike, ltp, iv, dte, type)) };
    };
    // Reconcile with today's one-minute candles before returning the cards.
    // Calls are coalesced and limited to once per minute per contract.
    await Promise.all([
      _backfillOptHLFromBroker(inst, strike, 'CE', row.ce?.securityId),
      _backfillOptHLFromBroker(inst, strike, 'PE', row.pe?.securityId)
    ]);
    const session = getMarketSession();
    res.json({
      inst,
      strike,
      spot: +spot.toFixed(2),
      atm,
      interval,
      expiry: chain.expiry || null,   // T177: the Dhan chain's expiry → full contract names on ce/pe
      isATM: strike === atm,
      dte: +dte.toFixed(1),
      ce: buildLeg(row.ce, 'CE'),
      pe: buildLeg(row.pe, 'PE'),
      marketStatus: session.status,
      ts: Date.now()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== MARKET QUOTES WATCHLIST ====================
// Full market quote data (LTP, Low, High, Chng, %Chng, Bid, Ask, Volume, OI,
// Open, Prev Close, UCL, LCL, 52W High/Low, Avg Price) for ATM-2..ATM+2 CE & PE
app.get('/api/watchlist', async (req, res) => {
  const inst = String(req.query.inst || 'SENSEX').toUpperCase();
  try {
    const meta = getInstrumentMeta(inst);
    const spot = await meta.priceGetter();
    const chain = await meta.chainGetter(spot);
    const interval = meta.step;
    const atm      = Math.round(spot / interval) * interval;
    const seg      = meta.segment;

    // Show the FULL strike range Upstox provides in the chain. Optional ?n=<N>
    // limits to ATM±N strikes; default = ALL strikes. The heavy marketfeed/quote
    // enrichment (UCL/LCL/52W) is capped to the liquid window so the call stays fast;
    // strikes outside it still show from chain data (approx circuit limits).
    const QUOTE_WIN = 12;   // strikes each side enriched via quote
    const reqN = parseInt(req.query.n, 10);
    const targetStrikes = (chain.strikes || [])
      .map(x => Number(x.strike))
      .filter(s => Number.isFinite(reqN) && reqN > 0 ? Math.abs(s - atm) <= reqN * interval : true)
      .sort((a, b) => a - b);
    const legsMeta = [];
    const secIds = [];
    for (const s of targetStrikes) {
      const row = chain.strikes.find(x => x.strike === s);
      if (!row) continue;
      const inQuoteWin = Math.abs(s - atm) <= QUOTE_WIN * interval;
      const pushLeg = (leg, type) => {
        const secId = leg?.securityId;
        legsMeta.push({ strike: s, type, secId: secId ? String(secId) : null, chain: leg || {} });
        if (secId && inQuoteWin) secIds.push(Number(secId));
      };
      pushLeg(row.ce, 'CE');
      pushLeg(row.pe, 'PE');
    }

    // Try the quote endpoint (for UCL/LCL/52W which chain doesn't provide) but don't block
    // the response on it — timeout fast and fall back to chain-only data.
    let fq = {};
    if (secIds.length && live.client) {
      try {
        const r = await Promise.race([
          live.client._post('/v2/marketfeed/quote', { [seg]: secIds }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('quote timeout')), 2000))
        ]);
        fq = r?.data?.[seg] || {};
      } catch (err) {
        // Fallback — chain has everything except circuit limits & 52W; counted + logged (throttled)
        _noteCatch('stock-quote-circuit-52w', err);
      }
    }

    const rows = legsMeta.map(m => {
      const c = m.chain;
      const d = fq[m.secId] || {};
      const ohlc = d.ohlc || {};
      /* null stays null. An unknown previous close used to report "no change",
         and a missing LTP was a price of 0 — both measurements nobody made. */
      const ltp  = _numOrNull(d.last_price, d.ltp, c.ltp);
      const prevClose = _numOrNull(ohlc.close, d.previous_close, c.prevClose, c.close);
      const chng = (ltp === null || !(prevClose > 0)) ? null : ltp - prevClose;
      const chngPct = chng === null ? null : (chng / prevClose) * 100;
      // Feed the live tick into the session H/L tracker, then read it back. Upstox
      // option quotes don't carry intraday OHLC (ohlc.high/low come back empty),
      // so without this the watchlist Low/High columns stay 0 → render as "--".
      if (ltp > 0) _updateOptHL(inst, m.strike, m.type, ltp, 0, 0,
        _numOrNull(d.oi, d.open_interest, c.oi),
        _numOrNull(d.changeOI, d.change_oi, c.changeOI),
        {
          bid: _numOrNull(d.buy_price, d.best_bid_price, c.bid),
          ask: _numOrNull(d.sell_price, d.best_ask_price, c.ask),
          volume: _numOrNull(d.volume, c.volume),
        });
      const hl = _getOptHL(inst, m.strike, m.type) || {};
      // Prefer the broker quote/chain OHLC, but those come back as 0 for Upstox
      // options (not null), so `??` wouldn't fall through — use the session
      // H/L tracker as the real intraday extreme. `||` skips the 0s correctly.
      /* Broker option OHLC comes back 0 for Upstox, so a positive value is required
         before it counts; the session tracker is the fallback; otherwise null. */
      const pos = (v) => { const n = _numOrNull(v); return n !== null && n > 0 ? n : null; };
      const high = pos(ohlc.high) ?? pos(c.high) ?? pos(hl.high);
      const low  = pos(ohlc.low)  ?? pos(c.low)  ?? pos(hl.low);
      const avg  = pos(d.average_price) ?? pos(d.avg_price)
                ?? (high !== null && low !== null && ltp !== null ? (high + low + ltp) / 3 : null);
      /* A circuit band the exchange did not send is not invented: the old ±20% of
         previous close was a guess presented as a limit. */
      const ucl = pos(d.upper_circuit_limit) ?? pos(d.upper_circuit);
      const lcl = pos(d.lower_circuit_limit) ?? pos(d.lower_circuit);
      return {
        label: `${inst} ${m.strike} ${m.type}`,
        strike: m.strike, type: m.type,
        ltp:      _fx(ltp, 2),
        low:      _fx(low, 2),
        high:     _fx(high, 2),
        chng:     _fx(chng, 2),
        chngPct:  _fx(chngPct, 2),
        bid:      _fx(_numOrNull(d.buy_price, d.best_bid_price, c.bid), 2),
        ask:      _fx(_numOrNull(d.sell_price, d.best_ask_price, c.ask), 2),
        volume:   _numOrNull(d.volume, c.volume),
        oi:       _numOrNull(d.oi, d.open_interest, c.oi),
        open:     _fx(pos(ohlc.open) ?? pos(d.open) ?? pos(c.open), 2),
        prevClose:_fx(prevClose, 2),
        ucl:      _fx(ucl, 2),
        lcl:      _fx(lcl, 2),
        wkHigh:   _fx(pos(d.fifty_two_week_high) ?? pos(d.week_52_high), 2),
        wkLow:    _fx(pos(d.fifty_two_week_low) ?? pos(d.week_52_low), 2),
        avgPrice: _fx(avg, 2),
        pop: _fx(_numOrNull(c.pop), 1)   // Probability of Profit (buyer, breakeven-adjusted)
      };
    });

    res.json({ rows, spot, atm, inst, seg, expiry: chain.expiry || null, lotSize: meta.lotSize, source: Object.keys(fq).length ? DATA_SOURCE : 'chain' });   // T177: expiry of the chain
  } catch (err) {
    if (err?.code === 'DHAN_AUTH' || err?.code === 'DHAN_AUTH_BLOCKED' || err?.status === 401 || err?.status === 403) {
      return res.status(503).json({
        error: 'Broker authentication required — check the access token',
        code: 'BROKER_AUTH_REQUIRED',
        tokenStatus: '/api/broker/token-status',
        rows: []
      });
    }
    console.error('[watchlist] error:', err.message);
    res.status(500).json({ error: err.message, rows: [] });
  }
});

// ==================== BOT ENGINE ====================
function runBotEngine() {
  resetDailyCheck();

  const session = getMarketSession();
  if (!session.inMarketHours) {
    clearSignalsForClosedMarket(session);
    return;
  }
  if (!botRunning) return;

  // Morning engines
  engine.tick().catch(err => console.error('[engine] tick error:', err.message));
  // NIFTY engine offset by 2.5s to avoid simultaneous broker API calls
  setTimeout(() => niftyEngine.tick().catch(err => console.error('[nifty-engine] tick error:', err.message)), 2500);

  // Afternoon engines — offset by 3.5s/4s to stagger broker API calls.
  // AfternoonEngine.tick() internally checks its own 12:00-14:30 entry window
  // and 15:10 EOD exit, so it's safe to call every cycle.
  setTimeout(() => {
    afternoonEngine.tick().catch(err => console.error('[sensex-afternoon] tick error:', err.message));
  }, 3500);
  setTimeout(() => {
    niftyAfternoonEngine.tick().catch(err => console.error('[nifty-afternoon] tick error:', err.message));
  }, 4000);

  // Bounce + Strangle + Gamma-blast + Trend-ride engines (paper) — feed live chains once per loop.
  if (bounceEngine.enabled || strangleEngine.enabled || gammaBlastEngine.enabled || trendRideEngine.enabled || gb2Engine) {
    setTimeout(() => {
      live.getNiftyOptionChain(_niftyLivePrice)
        .then(chain => {
          const feed = { atm: chain.atmStrike, interval: 50, rows: chain.strikes, expiry: chain.expiry };
          if (bounceEngine.enabled)     bounceEngine.update('NIFTY', feed);
          if (strangleEngine.enabled)   strangleEngine.update('NIFTY', feed);
          if (gammaBlastEngine.enabled) gammaBlastEngine.update('NIFTY', { spot: _niftyLivePrice, ...feed });
          if (trendRideEngine.enabled)  trendRideEngine.update('NIFTY', { spot: _niftyLivePrice, ...feed });
          if (buylowEngine.enabled)     buylowEngine.update('NIFTY', { spot: _niftyLivePrice, ...feed });
          try { gb2Engine.update('NIFTY', { spot: chain.spotPrice ?? _niftyLivePrice, ...feed }); } catch (e) { console.error('[gb2] NIFTY:', e.message); }
        })
        .catch(() => {});
      // Multi-instrument forward-test: also feed SENSEX + BANKNIFTY to the strangle
      // engine (strike step 100). Each chain carries its own live spot, so the open
      // legs' LTP/P&L refresh every loop — same live price path as NIFTY.
      if (strangleEngine.enabled) {
        live.getOptionChain()
          .then(chain => strangleEngine.update('SENSEX', { atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }))
          .catch(() => {});
        live.getBankNiftyOptionChain()
          .then(chain => strangleEngine.update('BANKNIFTY', { atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }))
          .catch(() => {});
      }
      // Gamma-blast also watches SENSEX (the headline expiry instrument). The
      // detector needs live spot for the trigger/side, so pass _livePrice.
      if (gammaBlastEngine.enabled) {
        live.getOptionChain()
          .then(chain => gammaBlastEngine.update('SENSEX', { spot: _livePrice, atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }))
          .catch(() => {});
      }
      // Gamma-blast v2 scores SENSEX + BANKNIFTY every loop. One fetch each, on its
      // own, so the score does not depend on which other engines happen to be on.
      live.getOptionChain()
        .then(chain => { try { gb2Engine.update('SENSEX', { spot: chain.spotPrice ?? _livePrice, atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }); } catch (e) { console.error('[gb2] SENSEX:', e.message); } })
        .catch(() => {});
      live.getBankNiftyOptionChain(_bankNiftyLivePrice)
        .then(chain => { try { gb2Engine.update('BANKNIFTY', { spot: chain.spotPrice ?? _bankNiftyLivePrice, atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }); } catch (e) { console.error('[gb2] BANKNIFTY:', e.message); } })
        .catch(() => {});
      // Trend-ride watches SENSEX + BANKNIFTY too (needs the REAL live spot for the
      // trend trigger — chain.spotPrice is the Upstox underlying, not the rounded ATM).
      if (trendRideEngine.enabled) {
        live.getOptionChain()
          .then(chain => trendRideEngine.update('SENSEX', { spot: chain.spotPrice ?? _livePrice, atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }))
          .catch(() => {});
        live.getBankNiftyOptionChain(_bankNiftyLivePrice)
          .then(chain => trendRideEngine.update('BANKNIFTY', { spot: chain.spotPrice ?? _bankNiftyLivePrice, atm: chain.atmStrike, interval: 100, rows: chain.strikes, expiry: chain.expiry }))
          .catch(() => {});
      }
    }, 4500);
  }
}

// Run bot engine every 5 seconds
setInterval(runBotEngine, 5000);


// ==================== TRADINGVIEW WEBHOOK ====================
// TradingView alert → POST /api/webhook/tradingview
// Payload (set in TradingView alert message):
// {"action":"BUY","signal":"CALL","strike":"{{plot_0}}","entry":"{{plot_1}}","reason":"POWER_TREND","key":"antigravity"}
//
// Setup in TradingView:
//   1. Add alert on SENSEX Expiry v2 indicator
//   2. Condition: "BUY / SELL SINGLE" plot changes
//   3. Webhook URL: http://YOUR_IP:3000/api/webhook/tradingview
//   4. Message: {"action":"{{strategy.order.action}}","signal":"CALL","key":"antigravity"}

app.post("/api/webhook/tradingview", async (req, res) => {
  const body = req.body;

  // Auth check
  const key = body.key || req.headers['x-api-key'];
  const expectedKey = process.env.AMIBROKER_API_KEY || 'antigravity';
  if (key !== expectedKey) {
    console.warn('[webhook/tv] Rejected — bad key');
    return res.status(401).json({ error: 'unauthorized' });
  }

  let action  = (body.action  || '').toUpperCase();   // BUY | SELL | EXIT
  let signal  = (body.signal  || '').toUpperCase();   // CALL | PUT | BULLISH | BEARISH
  const strike  = body.strike  || null;
  const entry   = parseFloat(body.entry)  || 0;
  const reason  = body.reason  || 'TV_ALERT';
  const conf    = body.conf    || 'HIGH';
  const index   = (body.index  || '').toUpperCase();  // optional: NIFTY | SENSEX from the Pine ticker

  // Accept the simpler BULLISH/BEARISH wording (some Pine alerts emit only signal):
  // BULLISH → BUY CALL, BEARISH → BUY PUT.
  if (signal === 'BULLISH') { action = action || 'BUY'; signal = 'CALL'; }
  else if (signal === 'BEARISH') { action = action || 'BUY'; signal = 'PUT'; }

  console.log(`[webhook/tv] ${action} ${signal} strike=${strike} entry=${entry} index=${index} reason=${reason}`);

  // ── EXIT signal ──
  if (action === 'EXIT' || action === 'SELL' || signal === 'EXIT') {
    if (openPosition) {
      console.log('[webhook/tv] Exit signal — closing position');
      openPosition.status = 'TV_EXIT';
    }
    return res.json({ ok: true, action: 'EXIT' });
  }

  // ── BUY signal (CALL or PUT) ──
  if ((action === 'BUY' || action === 'ALERT') && (signal === 'CALL' || signal === 'PUT')) {
    const session = getMarketSession();
    if (!session.inMarketHours) {
      clearSignalsForClosedMarket(session);
      console.log(`[webhook/tv] Market closed (${session.status}) - ignoring ${signal} signal`);
      return res.json({ ok: false, reason: session.status, signal: 'WAIT' });
    }

    // Rate limit: max trades per day
    resetDailyCheck();
    const maxTrades = _maxTradesPerDay();
    const _n = _tradesToday('SENSEX');
    if (_n >= maxTrades) {
      console.log(`[webhook/tv] Max trades/day reached (${_n}/${maxTrades}) — skipping`);
      return res.json({ ok: false, reason: 'max_trades_reached' });
    }

    const price = await getLivePrice().catch(() => entry || 75000);
    const atm   = Math.round(price / 100) * 100;
    const strikeNum = strike ? parseInt(strike) : (signal === 'CALL' ? atm : atm);
    const optType   = signal === 'CALL' ? 'CE' : 'PE';
    const symbol    = `SENSEX-${strikeNum}-${optType}`;

    // Paper or Live
    const tradeMode = process.env.TRADE_MODE || 'paper';
    let orderId = null;
    let orderStatus = 'PAPER';

    if (tradeMode === 'live' && live.connected) {
      try {
        /* Phase 2.3 — through the chokepoint. This route is an UNAUTHENTICATED
           external webhook (docs/074 §0.5) whose callers cannot be enumerated
           from source. It is therefore the single call site that most needs the
           risk layer in front of it, not the one that least does. */
        const liveResult = await placeGuarded({
          broker: guardedBroker,
          intent: {
            strategy: 'TV_WEBHOOK', instrument: 'SENSEX',
            strike: strikeNum, optionType: optType, side: 'BUY',
            expiry: (() => { try { return instrumentRegistry.nextExpiry('SENSEX') || null; } catch (_) { return null; } })(),
            stopDistance: null, lotSize: null, requestedLots: 1,
            marginVerdict: null,
          },
          state: _riskStateNow(),
          order: {
            transactionType: 'BUY',
            exchangeSegment: 'BFO',
            productType: 'INTRADAY',
            orderType: 'MARKET',
            securityId: symbol,
            quantity: 1,
            price: 0
          },
        });
        orderId = liveResult.orderId;
        orderStatus = liveResult.status || 'SENT';
        console.log(`[webhook/tv] Live order placed: ${orderId} — ${orderStatus}`);
      } catch (e) {
        console.error('[webhook/tv] Live order failed:', e.message);
        orderStatus = 'ERROR: ' + e.message;
      }
    } else {
      console.log(`[webhook/tv] Paper mode — logged ${signal} ${strikeNum}${optType}`);
    }

    _incrementTrades('SENSEX');
    currentSignal   = signal;
    suggestedStrike = `${strikeNum} ${optType}`;

    // ── Claude AI narration → console (non-blocking, opt-in via CLAUDE_AI_ENABLED) ──
    // Never blocks the webhook response — fire-and-forget with its own 6s internal timeout.
    (async () => {
      try {
        const narration = await claudeTradeNarration('ENTRY', {
          instrument: index || 'SENSEX',
          signal: optType, strike: strikeNum, premium: entry || price,
          tradeMode, confidence: conf, vwap: undefined,
        });
        if (narration) {
          console.log(`[webhook/tv] Claude: ${narration}`);
        }
      } catch (e) { console.warn('[webhook/tv] Claude narration skipped:', e.message); }
    })();

    return res.json({
      ok: true,
      action: 'BUY',
      signal,
      strike: strikeNum,
      optType,
      orderStatus,
      orderId,
      tradeMode,
      claudeEnabled: process.env.CLAUDE_AI_ENABLED === 'true'
    });
  }

  res.json({ ok: true, received: body });
});

// ── Webhook status ──
app.get("/api/webhook/status", (_req, res) => {
  res.json({
    endpoint: 'POST /api/webhook/tradingview',
    tradeMode: process.env.TRADE_MODE || 'paper',
    /* `tradesToday` was a module-level `let` until the day-counter refactor
       (see the note at the top of this file). The variable went; this route kept
       reading it, so every call threw a ReferenceError and answered 500. Nothing
       noticed, because nothing executed the route.
       `count()` is used here rather than `_tradesToday()` on purpose: the gate
       fails closed and returns MAX_SAFE_INTEGER when the store is unreadable,
       which is right for a gate and nonsense on a status page. A display says
       null when it does not know. */
    tradesToday: _dayCounter.count('SENSEX'),
    maxTrades: parseInt(process.env.MAX_TRADES_PER_DAY || 2),
    brokerConnected: live.connected,
    connector: CONNECTOR_NAME
  });
});

// ==================== START SERVER ====================
// Bind to 0.0.0.0 so the bot is reachable on the LAN and from a reverse
// proxy (e.g. Caddy/nginx forwarding sareetex.in → localhost:3000).
const PUBLIC_BASE = process.env.PUBLIC_API_BASE_URL || `http://localhost:${PORT}`;
// ── Restore intraday data from Redis after restart ────────────────────────────
async function _restoreFromRedis() {
  const today = _istDateStr();
  for (const inst of ['SENSEX', 'NIFTY', 'BANKNIFTY']) {
    try {
      const hl = await redisStore.loadHL(inst);
      if (hl && hl.date === today) {
        _hlRecord[inst].date     = hl.date;
        _hlRecord[inst].high     = hl.high;
        _hlRecord[inst].highAt   = hl.highAt;
        _hlRecord[inst].low      = hl.low;
        _hlRecord[inst].lowAt    = hl.lowAt;
        _hlRecord[inst].highPath = hl.highPath || [];
        _hlRecord[inst].lowPath  = hl.lowPath  || [];
        _hlRecord[inst].chainLog = hl.chainLog  || [];
        console.log(`[redis] Restored ${inst} H/L — high:${hl.high} low:${hl.low}`);
      }
    } catch (e) {
      console.warn(`[redis] restore ${inst} H/L error:`, e.message);
    }
  }

  for (const inst of ['SENSEX', 'NIFTY']) {
    try {
      // ORB
      const orb = await redisStore.loadORB(inst);
      if (orb && orb.date === today) {
        if (inst === 'NIFTY') { niftyOrbHigh = orb.orbHigh; niftyOrbLow = orb.orbLow; }
        else                  { orbHigh = orb.orbHigh;      orbLow = orb.orbLow; }
        console.log(`[redis] Restored ${inst} ORB — H:${orb.orbHigh} L:${orb.orbLow}`);
      }

      // Breakout events
      const bo = await redisStore.loadBreakouts(inst);
      if (bo && bo.length) {
        _breakoutLog[inst].date   = today;
        _breakoutLog[inst].events = bo;
        console.log(`[redis] Restored ${inst} ${bo.length} breakout events`);
      }

      // Reversal events
      const rv = await redisStore.loadReversals(inst);
      if (rv && rv.length) {
        _reversalLog[inst].date   = today;
        _reversalLog[inst].events = rv;
        console.log(`[redis] Restored ${inst} ${rv.length} reversal events`);
      }
    } catch (e) {
      console.warn(`[redis] restore ${inst} error:`, e.message);
    }
  }

  // Restore per-strike option H/L record timelines (survive restart, not just spot).
  try {
    const recs = await redisStore.loadAllOptHL();
    let n = 0, seedFailed = 0;
    for (const { inst, strike, type, rec } of recs) {
      if (!_optHL[inst]) continue;
      const k = _optHLKey(Number(strike), type);
      /* NEVER NARROW — measured 2026-09-11.
       *
       * `_restoreOptCandles()` runs at module load (line ~1205) and rebuilds the
       * session H/L from data/opt-candles, widening only, and SEEDS hl-verify with
       * what it found. `_restoreFromRedis()` is awaited later at startup, and
       * until now it did a blind `.set()` here: no comparison, no verifier seed.
       *
       * Redis is a mirror of the SAMPLED tracker. So on every boot the wider,
       * candle-derived range was overwritten by the narrower sampled one, and
       * `_optHL` and hl-verify were left holding different numbers — the exact
       * desync the 2026-08-13 note at line ~858 records as a defect.
       *
       * Both are real observations, so the union is taken, the same rule
       * bt-hl-audit uses. A restore may only ever ADD what was lost. */
      const prev = _optHL[inst].get(k);
      const same = prev && prev.date === rec.date;
      const pick = (a, b, cmp) => {
        const x = hlResolve.num(a), y = hlResolve.num(b);
        if (x === null) return y;
        if (y === null) return x;
        return cmp(x, y);
      };
      const high = same ? pick(prev.high, rec.high, Math.max) : hlResolve.num(rec.high);
      const low = same ? pick(prev.low, rec.low, Math.min) : hlResolve.num(rec.low);
      _optHL[inst].set(k, {
        date: rec.date,
        high, low,
        highAt: same && hlResolve.num(prev.high) === high ? prev.highAt : rec.highAt,
        lowAt: same && hlResolve.num(prev.low) === low ? prev.lowAt : rec.lowAt,
        highPath: (same && prev.highPath && prev.highPath.length) ? prev.highPath : (rec.highPath || []),
        lowPath: (same && prev.lowPath && prev.lowPath.length) ? prev.lowPath : (rec.lowPath || []),
        tickPath: (same && prev.tickPath && prev.tickPath.length) ? prev.tickPath : (rec.tickPath || []),
        restoredFromCandles: !!(same && prev.restoredFromCandles),
      });
      /* And tell the verifier, so the two cannot part company. */
      if (high !== null && low !== null) {
        try {
          _hlVerifier.seed(`${inst}:${strike}${type}`,
            { high, low, highAt: rec.highAt || 0, lowAt: rec.lowAt || 0 });
        } catch (e) {
          /* NOT silent. A seed that fails leaves `_optHL` and the verifier holding
             different numbers for this leg, which is the precise condition this
             block was changed to prevent — swallowing it would restore the bug
             while looking like the fix. */
          seedFailed++;
          if (seedFailed <= 3) console.warn(`[redis] hl-verify seed failed ${inst} ${strike}${type}: ${e.message}`);
        }
      }
      n++;
    }
    // Mark today's purge as already done so the first chain access does NOT clear
    // the records we just restored (the new-day purge fires when date != last-seen).
    if (n) { _optHLPurgeDate = _istDateStr(); console.log(`[redis] Restored ${n} option-strike H/L records`
      + (seedFailed ? ` — ${seedFailed} could NOT be seeded into hl-verify; those legs may disagree with the verifier` : '')); }
  } catch (e) {
    console.warn('[redis] restore optHL error:', e.message);
  }
}

/* ── ATTESTATION ──────────────────────────────────────────────────────────────
   docs/088. Sealed HERE, immediately before listen, because loadedProjectFiles()
   reads require.cache and every top-level require must already have run — DataGate
   is required around line 5980. Sealing earlier under-reports the loaded set, and
   a file outside the sealed set can change without the verifier noticing, which
   would make the tool report PASS on a stale process. That is worse than not
   having the tool.

   Never recompute this. Serving a freshly computed hash would report the tree
   this process can SEE rather than the code it is RUNNING — the exact defect
   attestation exists to detect. See attestation.js. */
const ATTESTATION_SEAL = sealCodeVersion(loadedProjectFiles());
console.log(`[attestation] sealed ${ATTESTATION_SEAL.hash.slice(0, 16)} over ${ATTESTATION_SEAL.fileCount} loaded files`);

/* Read-only and deliberately ungated: an operator must be able to ask "what is
   running?" from a phone during an incident, and this response carries no
   credential. It DOES list loaded file paths and control status, which has
   reconnaissance value — once CONTROL_TOKEN is set, wrap this in
   control('attestation-read'); scripts/attest-verify.js already sends the token
   as an x-control-token header, so that becomes a config change, not a code one. */
/* ── HEARTBEATS AND RECONCILIATION ────────────────────────────────────────────
   docs/093 §1–2. Both were built, tested, and would have been wired to nothing
   without these lines — which is the defect this whole programme has been about.

   The server beats every 15s. It declares its own interval, so staleness is
   judged against what it promised rather than against one global threshold that
   would call the 300s capture loop dead. */
const { Heartbeat } = require('./heartbeat');
const { calibrateFile } = require('./calibration');
const reconciliation = require('./reconciliation');
const _heartbeat = new Heartbeat();
_heartbeat.start('server', {
  intervalMs: 15_000,
  meta: () => ({ connector: CONNECTOR_NAME, tradeMode: process.env.TRADE_MODE || 'paper' }),
});

/* Components that MUST be present. Without this list a process that was never
   started is invisible: the store simply has no row for it, and an absent row
   reads as an absent problem. */
const EXPECTED_COMPONENTS = ['server', 'warehouse-capture', 'reconcile'];

app.get('/api/heartbeat', (req, res) => res.json(_heartbeat.status(EXPECTED_COMPONENTS)));

/* The reconciliation loop. It beats under its own name, so a run that stops is
   visible — and reconciliation.verdict() refuses to report AGREED from a stale
   one, because a check that silently stopped reads as agreement. */
let _lastReconcile = null;
async function _runReconcile() {
  const brokerPositions = require('./broker-positions');
  const S = (fn) => { try { return fn(); } catch (_) { return null; } };
  try {
    const book = _positionsBookAll();
    const read = brokerPositions.brokerPositions || brokerPositions.read || brokerPositions.get
      || Object.values(brokerPositions).find((v) => typeof v === 'function');
    const broker = await read(live);
    _lastReconcile = reconciliation.reconcile({
      internal: { ok: true, positions: book.positions || [] },
      broker,
    });
  } catch (e) {
    /* A reconciliation that crashed did not agree with anything. Recording the
       failure as an UNAVAILABLE result is the whole point — the alternative is
       leaving the previous AGREED on screen while nothing is checking. */
    _lastReconcile = {
      at: new Date().toISOString(), verdict: 'UNAVAILABLE', blocking: true,
      differences: null, counts: null,
      reason: `reconciliation threw: ${e.message}`,
      operatorAction: 'The comparison itself failed. Do not treat the last result as current.',
    };
  }
  _heartbeat.beat('reconcile', { intervalMs: 60_000, meta: { verdict: _lastReconcile.verdict } });
}
/* ── THE KILL SWITCH'S AUTOMATIC TRIGGERS, FINALLY CALLED ────────────────────
 *
 * `KillSwitch.evaluate({ dayPnlPct, consecutiveLosses, dataAgeMs })` has existed
 * in kill-switch.js since it was written, fully implemented and covered by
 * test/risk-layer.test.js. Measured 2026-09-08: its only callers in the whole
 * repository were that test and scripts/replay-bad-day.js. In the RUNNING system
 * the switch was only ever trip()-ed by hand or by the margin HARD alert, so the
 * day-loss limit, the consecutive-loss limit and the data-staleness limit were
 * dead code. The one automatic trigger that worked — broker error rate — only
 * exists once orders are already going out.
 *
 * WHY THIS SHIPS IN OBSERVE-ONLY MODE, AND WHY THAT IS NOT A FUDGE
 *
 * A trip is STICKY and needs a human to reset. Three facts about today's numbers
 * decide the default:
 *
 *   - RISK_KILL_DATA_STALENESS_MS is 15,000. Outside market hours the price feed
 *     stops, so dataAgeMs grows without bound and an enforcing switch would trip
 *     within seconds of the close, every single day. Gating on market hours fixes
 *     that, but a single in-session poll hiccup still latches the whole system.
 *   - Under RISK_FAIL_MODE=BLOCK a metric that is merely MISSING trips as
 *     UNEVALUABLE. Those inputs only started being computed today.
 *   - TRADE_MODE is paper. The thing being protected is a paper book, and the
 *     cost of a false trip is the operator losing a day of forward-test data —
 *     which is the scarcest thing this project has.
 *
 * docs/000 prescribes exactly this path for the risk singleton: "read-only
 * `/api/risk` for two weeks, THEN may block". So this measures, publishes and
 * logs what it WOULD have done, and changes nothing. Set
 * RISK_KILL_AUTO_ENFORCE=true to arm it — after the observations show it would
 * not have fired spuriously.
 *
 * NO NEW TIMER: folded into the reconcile tick that already runs every 60s. */
let _lastKillEval = { at: null, verdict: null, wouldTrip: null, inputs: null,
                     enforced: false, thresholds: null };

function _evaluateKillSwitch() {
  const enforce = String(process.env.RISK_KILL_AUTO_ENFORCE || 'false').toLowerCase() === 'true';
  try {
    const sess = getMarketSession();
    /* Outside market hours a stale feed is the CORRECT state, not a fault. */
    if (!sess.inMarketHours) {
      _lastKillEval = { at: new Date().toISOString(), verdict: 'SKIPPED_CLOSED',
                        wouldTrip: null, inputs: null, enforced: enforce };
      return;
    }
    const cfg = riskConfig.get();
    const st = _riskStateNow();
    if (!st) {
      /* The state builder failing is itself the alarming case, and it is already
         fail-closed on the order path. Recorded, not silently skipped. */
      _lastKillEval = { at: new Date().toISOString(), verdict: 'NO_RISK_STATE',
                        wouldTrip: null, inputs: null, enforced: enforce };
      return;
    }
    const equity = Number(st.startOfDayEquity ?? st.equity);
    const realised = Number(st.dayRealisedPnl);
    const inputs = {
      dayPnlPct: (Number.isFinite(equity) && equity > 0 && Number.isFinite(realised))
        ? +(realised / equity * 100).toFixed(3) : null,
      consecutiveLosses: Number.isFinite(Number(st.consecutiveLosses)) ? Number(st.consecutiveLosses) : null,
      dataAgeMs: Number.isFinite(Number(st.dataAgeMs)) ? Number(st.dataAgeMs) : null,
    };

    if (enforce) {
      const r = killSwitch.evaluate(inputs);
      _lastKillEval = { at: new Date().toISOString(), verdict: r ? r.reason : 'OK',
                        wouldTrip: r ? r.reason : null, inputs, enforced: true,
                        thresholds: riskConfig.get() };
      if (r) console.error(`[kill-switch] TRIPPED automatically — ${r.reason}: ${r.detail}`);
      return;
    }

    /* Observe-only: ask the same questions the switch asks, WITHOUT tripping.
       Deliberately duplicated from kill-switch.js rather than refactored into a
       shared predicate — the switch's own evaluate() is the authority and must
       not be reshaped to serve a read-only caller. If these two ever disagree,
       the switch is right and this is the bug. */
    const missing = Object.entries(inputs).filter(([, v]) => v === null).map(([k]) => k);
    let would = null;
    if (missing.length && cfg.RISK_FAIL_MODE === 'BLOCK') would = `UNEVALUABLE (${missing.join(', ')})`;
    else if (cfg.RISK_KILL_ON_DAY_LOSS && inputs.dayPnlPct !== null
             && inputs.dayPnlPct <= -Math.abs(cfg.RISK_DAY_LOSS_LIMIT_PCT)) would = 'DAY_LOSS_LIMIT';
    else if (inputs.consecutiveLosses !== null
             && inputs.consecutiveLosses >= cfg.RISK_KILL_CONSECUTIVE_LOSSES) would = 'CONSECUTIVE_LOSSES';
    else if (inputs.dataAgeMs !== null && inputs.dataAgeMs > cfg.RISK_KILL_DATA_STALENESS_MS) would = 'DATA_STALE';

    if (would && _lastKillEval.wouldTrip !== would) {
      console.warn(`[kill-switch] OBSERVE-ONLY: would have tripped — ${would}. `
        + `inputs ${JSON.stringify(inputs)}. Nothing was halted. `
        + `Set RISK_KILL_AUTO_ENFORCE=true to arm this.`);
    }
    _lastKillEval = { at: new Date().toISOString(), verdict: would || 'OK',
                      wouldTrip: would, inputs, enforced: false,
                      thresholds: {
                        RISK_FAIL_MODE: cfg.RISK_FAIL_MODE,
                        RISK_DAY_LOSS_LIMIT_PCT: cfg.RISK_DAY_LOSS_LIMIT_PCT,
                        RISK_KILL_CONSECUTIVE_LOSSES: cfg.RISK_KILL_CONSECUTIVE_LOSSES,
                        RISK_KILL_DATA_STALENESS_MS: cfg.RISK_KILL_DATA_STALENESS_MS } };
  } catch (e) {
    /* An evaluator that throws must not look like an evaluator that passed. */
    _lastKillEval = { at: new Date().toISOString(), verdict: 'EVALUATOR_ERROR',
                      wouldTrip: null, inputs: null, enforced: enforce, error: e.message };
    console.error(`[kill-switch] evaluation failed: ${e.message}`);
  }
}

/* The thresholds are captured by the evaluator, where the config is already in
   hand, rather than re-read here inside a try/catch. Two reasons: a second read
   could disagree with the one the verdict was actually computed against, and a
   swallowed failure would publish `thresholds: null` next to a confident verdict.
   Reporting the config as it was AT EVALUATION is the honest pairing. */
app.get('/api/risk/kill-eval', (req, res) => res.json({
  ok: true,
  ...(_lastKillEval),
  note: _lastKillEval.at === null
    ? 'not evaluated yet — the first run is on the 60s reconcile tick'
    : (_lastKillEval.enforced
        ? 'ARMED — evaluate() trips the switch.'
        : 'OBSERVE-ONLY — nothing is halted by this. RISK_KILL_AUTO_ENFORCE=true arms it.'),
}));

setInterval(() => {
  _runReconcile();
  _evaluateKillSwitch();
  /* Hourly on a 60-second tick. A counter rather than a second interval: the
     timer count is ratcheted, and fourteen clocks is already more than anyone
     can reason about. */
  if ((++_foTick % FO_SCAN_EVERY_TICKS) === 0) _foScan();
  _soTick();
}, 60_000).unref?.();
setTimeout(_runReconcile, 8_000).unref?.();

app.get('/api/reconciliation', (req, res) => {
  const hb = (_heartbeat.status(EXPECTED_COMPONENTS).components || [])
    .find((c) => c.name === 'reconcile') || null;
  res.json(reconciliation.verdict(_lastReconcile, hb));
});

app.get('/api/attestation', (req, res) => {
  res.json(computeAttestation({
    sealed: ATTESTATION_SEAL,
    graph: {
      app,
      controlAuth,
      guardedBroker,
      killSwitch,
      /* The property each consumer ACTUALLY holds, read from each class rather
         than assumed alike: ExecutionEngine and LimitOrderEngine assign
         `this.broker`; `this.live` is the raw connector kept for READS and is a
         different thing. Writing `guardedBroker` on both sides here would compare
         a value with itself and pass unconditionally. */
      orderConsumers: {
        sensexEngine:         engine.broker,
        niftyEngine:          niftyEngine.broker,
        sensexAfternoon:      afternoonEngine.broker,
        niftyAfternoon:       niftyAfternoonEngine.broker,
        limitOrderEngine:     executionEngine.broker,
      },
      killConsumers: { riskManager: riskManager && riskManager.killSwitch },
      dataGate: typeof dataGate !== 'undefined' ? dataGate : null,
      /* WITHOUT THIS LIST, THE ATTESTATION LIED BY OMISSION.
       *
       * consumersHolding() returns null when it is handed no consumers, and
       * attestation.js then reports `active: null, note: "data gate exists but
       * no consumers supplied — unevaluable"`. That sentence is literally true
       * and it is indistinguishable from the actual state, which is not "we
       * cannot tell" but "nobody uses it": dataGate.checkStrategy has zero call
       * sites outside its own test, and DQ_BLOCK_ON_STALE: true is a setting
       * that cannot block anything.
       *
       * Naming the consumers turns an unevaluable into a measurement. Today
       * every one of them reads as bypassing, which is the correct and
       * uncomfortable answer, and it is the number that has to move before the
       * gate can be called a control. Each entry reads the property that engine
       * would hold if it consulted the gate — the same identity comparison
       * orderConsumers uses, not a name match. */
      /* The consumer is the GUARD, not the five engines.
       *
       * The first version of this listed each engine, which reported "0 of 5
       * hold the data gate" — true, and the wrong question. An engine that has
       * to remember to ask is an engine that will forget; the guard is the one
       * place every order passes, and asking there is asking once. This mirrors
       * killConsumers, which names riskManager rather than every engine that
       * might have consulted the kill switch.
       *
       * If this ever reads "1 of 1 do not hold", the wiring at the data-gate
       * construction was removed and every order is again being sent without the
       * feed being consulted. */
      dataConsumers: { riskGuard: guardedBroker.dataGate },
    },
  }));
});

// ==================== AMI SIGNALS PAGE (AmiBroker export -> /ami-signals.html) ====================
/* Read-only view of what AmiBroker writes into the ami_export folder. Wrapped so a
   missing file or folder can never stop the server from booting. */
/* ── RESTART, WITHOUT THE DETOUR ─────────────────────────────────────────────
 *
 * Every code change in this file needs the process restarted, and until now the
 * only way to do that on this machine was to open AmiBroker's formula editor and
 * run a one-line ShellExecute from the debugger. That is a long way round for a
 * thing done ten times a day, and it means a restart depends on a charting app
 * being open.
 *
 * LOOPBACK ONLY, and not negotiable. The server binds 0.0.0.0, nothing on this
 * port is authenticated (audit 023), and a phone on the same Wi-Fi can reach
 * every other route. A route that stops the trading process must not be one of
 * them. Same test as /api/hl-audit.csv and /api/net/lan.
 *
 * It spawns the existing restart-bot.bat DETACHED, so the batch outlives the
 * process it is about to kill — exactly what AmiBroker's ShellExecute did, minus
 * AmiBroker. The reply is sent first: a caller that gets no answer cannot tell a
 * restart from a crash.
 */
app.post('/api/ops/restart', (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
    return res.status(403).json({ ok: false, error: 'local only — a restart is not something the network gets to ask for' });
  }
  const bat = require('path').join(__dirname, 'restart-bot.bat');
  if (!require('fs').existsSync(bat)) {
    return res.status(500).json({ ok: false, error: `restart-bot.bat not found at ${bat}` });
  }
  res.json({ ok: true, pid: process.pid, bootAt: new Date(_bootAt).toISOString(),
             note: 'restart-bot.bat has been started. This process is about to be killed; poll /api/ops/health until bootAt changes.' });
  setTimeout(() => {
    try {
      const child = require('child_process').spawn('cmd.exe', ['/c', bat], {
        cwd: __dirname, detached: true, stdio: 'ignore', windowsHide: false,
      });
      child.unref();
    } catch (e) {
      console.error('[ops] restart failed to spawn:', e.message);
    }
  }, 150);
});

/* ── THE OPTION'S OWN DAY HIGH AND LOW, HANDED TO THE SIGNAL PAGE ────────────
 *
 * An AmiBroker signal states an entry, a stop and a target, and its status comes
 * from AmiBroker's own bars. That is one witness. This is a second, independent
 * one: what the option's premium actually did today according to the broker feed
 * this bot reads.
 *
 * TWO SOURCES, AND THEY ARE NOT THE SAME QUALITY. Saying so is the whole point:
 *
 *   index options   _optHL — driven by the live LTP stream, updated every few
 *                   seconds. Close to a real session high/low.
 *   stock options   the 210-stock chain sweep — each stock is re-read about once
 *                   every 14 minutes, so this is the highest and lowest premium
 *                   AT OUR READS. A spike between two reads leaves no trace.
 *
 * So a target sitting inside the observed range is NOT proof it traded, and this
 * never says "hit". It reports the range, how many reads produced it, and which
 * source — and lets the reader draw the line. A sampled high dressed up as a
 * touch is exactly the kind of number this codebase keeps deleting.
 */
function _amiOptionHL(q) {
  try {
    if (!q || q.strike === null || q.strike === undefined) return null;
    const side = q.opt_type === 'CE' ? 'ce' : q.opt_type === 'PE' ? 'pe' : null;
    if (!side) return null;
    const strike = Number(q.strike);
    if (!Number.isFinite(strike)) return null;

    /* Index options: the tick-driven map. */
    if (q.segment === 'index_option' && _optHL[q.underlying]) {
      const r = _getOptHL(q.underlying, strike, q.opt_type);
      if (!r || !(r.high > 0)) return null;
      return {
        high: r.high, low: r.low, highAt: r.highAt || null, lowAt: r.lowAt || null,
        reads: Array.isArray(r.tickPath) ? r.tickPath.length : null,
        source: 'live-ticks',
        note: 'from the live LTP stream, updated every few seconds while the market is open',
      };
    }

    /* Stock options: the sweep's per-strike series. */
    const series = _soStore && _soStore.seriesOf ? _soStore.seriesOf(q.underlying) : null;
    if (!series || !series.hl) return null;
    const h = series.hl.get(strike);
    const v = h && h[side];
    if (!v || !(v.high > 0)) return null;
    return {
      high: v.high, low: v.low, highAt: v.highAt || null, lowAt: v.lowAt || null,
      reads: v.reads || null,
      source: 'chain-sweep',
      note: 'highest and lowest premium AT OUR READS — each stock is re-read about '
          + 'once every 14 minutes, so a move between two reads leaves no trace here',
    };
  } catch (_) { return null; }
}

/* ── the symbol list LIVE_DASHBOARD.afl scans ─────────────────────────────
   It used to be a string literal inside the AFL, and on 2026-09-21 that literal
   was wrong in five ways at once: 50 ITC option strikes that do not exist
   (-338 to 862, generated as ATM +/- n x 50 around an ATM of 12), 50 BANKNIFTY
   options for an expiry that ended on 25 Aug, 28 stocks that have left F&O,
   22 current F&O stocks it never listed, and 5 futures with no contract.

   A list that describes the market cannot live as a constant in code, because
   the market moves out from under it every week. So it is built here, from the
   same sources the rest of the bot trusts, and written to a file the AFL reads:

     STK:<name>   every F&O stock (the sweep universe, 210 on 2026-09-21).
                  The AFL tries the cash symbol first and the <name>1! future
                  only if the cash has no bars — so today's 23 stocks that only
                  have futures data still get a signal, and they move to cash
                  on their own once the TradingView login gives the cash data.
     index        NSE:NIFTY1! and SENSEX, as before.
     options      NIFTY and BANKNIFTY, current expiry, 12 LISTED strikes either
                  side of ATM — positions in the broker's own ladder, never
                  atm +/- n x step. That arithmetic is what produced -338.

   Weekly options mean the file goes stale every week. Re-run this once a week
   (or after an expiry) — ?write=1 rewrites dashboard_symbols.txt in place.

   WRITE IS LOOPBACK ONLY. It changes what the signal engine scans. Same rule
   as /api/ops/restart: the network does not get to reach in and edit it. */
function _optSym(root, expiryISO, type, strike) {
  const e = String(expiryISO || '');
  const yymmdd = e.slice(2, 4) + e.slice(5, 7) + e.slice(8, 10);
  return `${root}${yymmdd}${type}${Number(strike)}`;
}

/* Build the list. Shared by the route and the daily timer below, so the file
   a human rebuilds by hand and the one the timer rebuilds are the same thing. */
async function _buildDashboardSymbols() {
  const lines = [];
  const notes = [];
  const universe = (_soStore.symbols() || []).slice().sort();
  for (const s of universe) lines.push('STK:' + s);
  notes.push(`${universe.length} F&O stocks from the sweep universe`);
  lines.push('NSE:NIFTY1!', 'SENSEX');

  const optCounts = {};
  /* T40 (2026-10-12): the two chains are requested together (they were awaited one after the
     other — 6.5 s measured); the lines and notes are still emitted in NIFTY, BANKNIFTY order. */
  const OPT_INSTS = ['NIFTY', 'BANKNIFTY'];
  const snaps = await Promise.all(OPT_INSTS.map((inst) => _buildOptionSnapshot(inst).then(
    (snap) => ({ snap }), (error) => ({ error }))));
  OPT_INSTS.forEach((inst, n) => {
    try {
      if (snaps[n].error) throw snaps[n].error;
      const snap = snaps[n].snap;
      const ladder = [...new Set((snap.strikes || []).map(x => Number(x.strike)).filter(Number.isFinite))].sort((a, b) => a - b);
      if (!snap.expiry || !ladder.length) { notes.push(`${inst}: no live chain - options skipped, not guessed`); return; }
      const atm = Number(snap.atmStrike) || ladder.reduce((b, k) => Math.abs(k - snap.spotPrice) < Math.abs(b - snap.spotPrice) ? k : b, ladder[0]);
      let i = ladder.indexOf(atm);
      if (i < 0) i = ladder.reduce((bi, k, j) => Math.abs(k - atm) < Math.abs(ladder[bi] - atm) ? j : bi, 0);
      const picked = ladder.slice(Math.max(0, i - 12), Math.min(ladder.length, i + 13));
      for (const k of picked) { lines.push(_optSym(inst, snap.expiry, 'C', k)); lines.push(_optSym(inst, snap.expiry, 'P', k)); }
      optCounts[inst] = { expiry: snap.expiry, atm, strikes: picked.length, from: picked[0], to: picked[picked.length - 1] };
      notes.push(`${inst} ${snap.expiry}: ${picked.length} listed strikes ${picked[0]}..${picked[picked.length - 1]} around ATM ${atm}`);
    } catch (e) { notes.push(`${inst}: chain failed (${e.message}) - options skipped, not guessed`); }
  });
  const body = '# dashboard_symbols.txt - built by /api/ami-signals/build-symbols\n'
    + '# built ' + new Date().toISOString() + '\n'
    + notes.map(n => '# ' + n).join('\n') + '\n'
    + lines.join('\n') + '\n';
  return { lines, notes, optCounts, universe, body };
}

function _dashboardSymbolsFile() {
  const dir = process.env.AMI_EXPORT_DIR || require('path').join(process.env.USERPROFILE || process.env.HOME || '', 'Documents', 'ami_export');
  return require('path').join(dir, 'dashboard_symbols.txt');
}

/* T40 (2026-10-12): a PREVIEW (no ?write=1) answers from a snapshot of the last build — the
   list changes once a day, so 5 minutes old is fine and the age is on the answer. ?write=1
   always builds fresh and waits for it: the file the AFL scans is never written from a
   cached build. */
const _dashSymSnap = _routeSnap({
  name: 'ami-build-symbols', maxAgeMs: 300000, coldWaitMs: 4000, hardTimeoutMs: 60000,
  compute: () => _buildDashboardSymbols(),
});
app.get('/api/ami-signals/build-symbols', async (req, res) => {
  try {
    const wantWrite = String(req.query.write || '') === '1';
    if (!wantWrite) {
      const r = await _dashSymSnap.read();
      return _snapRespond(res, r, {
        body: (b) => ({ ok: true, count: b.lines.length, stocks: b.universe.length, options: b.optCounts,
                        notes: b.notes, written: false, file: null, writeRefused: null, lastAuto: _dashSymAuto,
                        preview: b.lines.slice(0, 5).concat(['...'], b.lines.slice(-4)) }),
        empty: { written: false, lastAuto: _dashSymAuto },
      });
    }
    const b = await _buildDashboardSymbols();
    let written = false, file = null, writeRefused = null;
    if (wantWrite) {
      const ip = String(req.socket.remoteAddress || '');
      if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) {
        writeRefused = 'write is local only - the network does not get to change what the signal engine scans';
      } else {
        file = _dashboardSymbolsFile();
        require('fs').writeFileSync(file, b.body);
        written = true;
      }
    }
    res.json({ ok: true, count: b.lines.length, stocks: b.universe.length, options: b.optCounts,
               notes: b.notes, written, file, writeRefused, lastAuto: _dashSymAuto,
               computedAt: new Date().toISOString(), ageSec: 0, stale: false,
               preview: b.lines.slice(0, 5).concat(['...'], b.lines.slice(-4)) });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

/* ── rebuild the list by itself, every trading morning ─────────────────────
   Weekly options mean the list goes stale on every expiry. BANKNIFTY260825 sat
   in the scan for 26 days after its expiry because nothing rebuilt it; the
   NIFTY strikes built on 2026-09-21 expire on 2026-09-22. So the bot rebuilds
   the file once per trading day, after 09:05 IST when the new expiry's chain
   is live, and never on a weekend.

   It refuses to OVERWRITE a good list with a worse one: if the rebuild comes
   back with no stocks (sweep not ready) or loses an index's options that the
   current file has (chain unreachable), it keeps the old file and says so,
   because an empty or half list would make the engine silently scan less. */
let _dashSymAuto = { at: null, day: null, result: 'not yet run', count: null };

async function _autoRebuildDashboardSymbols(force) {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  const day = ist.toISOString().slice(0, 10);
  const dow = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (!force) {
    if (dow === 0 || dow === 6) return;               // weekend
    if (mins < 9 * 60 + 5) return;                    // before the new chain is live
    if (_dashSymAuto.day === day) return;             // already done today
  }
  try {
    const b = await _buildDashboardSymbols();
    const fs2 = require('fs'), file = _dashboardSymbolsFile();
    let prev = '';
    try { prev = fs2.readFileSync(file, 'utf8'); } catch (_) {}
    const prevHas = (root) => new RegExp('^' + root + '\\d{6}[CP]', 'm').test(prev);
    const lost = ['NIFTY', 'BANKNIFTY'].filter(r => prevHas(r) && !b.optCounts[r]);
    if (!b.universe.length) {
      _dashSymAuto = { at: new Date().toISOString(), day: null, result: 'kept old list - sweep universe empty', count: null };
    } else if (lost.length) {
      _dashSymAuto = { at: new Date().toISOString(), day: null, result: 'kept old list - no live chain for ' + lost.join(', '), count: null };
    } else {
      fs2.writeFileSync(file, b.body);
      _dashSymAuto = { at: new Date().toISOString(), day, result: 'rebuilt', count: b.lines.length, options: b.optCounts };
    }
  } catch (e) {
    _dashSymAuto = { at: new Date().toISOString(), day: null, result: 'failed: ' + e.message, count: null };
  }
}
_onSharedTick('dashboard-symbols-rebuild', 10 * 60 * 1000, () => { _autoRebuildDashboardSymbols(false).catch(() => {}); });
setTimeout(() => { _autoRebuildDashboardSymbols(false).catch(() => {}); }, 90 * 1000);

/* Daily bars for a stock AmiBroker never exported.
   Deliberately a different timeframe rather than a stand-in for the 5-minute
   export: there is no honest way to synthesise intraday bars we do not have,
   and a chart that silently mixed daily candles into an intraday series would
   be wrong in a way nobody could see. The caller labels it. */
async function _stockCandleFallback(symbol, limit) {
  try {
    const local = stockAnalyst.resolveLocal(symbol);
    const ysym = ((local && local.symbol) ? local.symbol : symbol).replace('&', '_') + '.NS';
    const YF = require('yahoo-finance2').default;
    const yf = new YF({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
    const period1 = new Date(Date.now() - 400 * 86400000);
    const rows = await yf.historical(ysym, { period1, period2: new Date(Date.now() + 86400000), interval: '1d' });
    const candles = (rows || [])
      .filter(r => r && isFinite(r.close) && isFinite(r.open))
      .map(r => ({ t: new Date(r.date).getTime(), o: +r.open, h: +r.high, l: +r.low, c: +r.close, v: isFinite(r.volume) ? +r.volume : null }))
      .sort((a, b) => a.t - b.t)
      .slice(-limit);
    if (!candles.length) return null;
    return {
      source: 'yahoo-daily', sourceLabel: 'Yahoo (daily)',
      intervalMin: 1440, bars: candles.length, totalBars: candles.length,
      first: candles[0].t, last: candles[candles.length - 1].t,
      fileAgeMin: null, stale: false,
      note: 'DAILY candles, not intraday.',
      timeNote: 'Daily bars are dated at the session close.',
      candles,
    };
  } catch (_) { return null; }
}

try { require('./ami-signals')(app, { optionHL: _amiOptionHL, candleFallback: _stockCandleFallback }); }
catch (err) { console.error('[ami-signals] not mounted:', err && err.message); }
/* Outside sources found by the 21-09 source hunt: NSE dated ban file, NSE filings
   with exact time, NSE bulk/block deals, Business Standard research reports.
   Read-only; each reports ok / blocked / parse_failed. See nse-sources.js. */
try { require('./nse-sources').mount(app); } catch (e) { console.error('[sources] mount failed:', e.message); }
/* Filings logger (NSE gives only the latest ~20) + the 2X option scanner that
   uses these sources. The scanner universe is NSE's own F&O list (fo_mktlots)
   once loaded; a stock on that list the sweep does not read is reported as
   failed, never dropped. */
try {
  const _src = require('./nse-sources');
  const _dp = require('./data-paths.js').dataPath;
  _src.startLogger(_dp('nse-filings', 'NSE_FILINGS_DIR'));
  require('./fno-2x')(app, {
    dir: _dp('stock-options', 'STOCK_OPTIONS_DIR'),
    sources: _src,
    lotOf: (s) => _src.lotOf(s) || Number((_soMaster.get(s) || {}).lot_size_current) || null,
    nameOf: (s) => _foNames.get(s) || (_soMaster.get(s) || {}).company_name || null,
    sectorOf: (s) => (_soMaster.get(s) || {}).sector || null,
    universe: () => { const l = _src.foSymbols(); return l.length ? l : _soStore.symbols(); },
  });
} catch (e) { console.error('[fno-2x] mount failed:', e.message); }
/* Two-side buy (CE + PE) data manager: live filter over the 210 stocks and a
   back-test of the same filter on every archived day with bid/ask. */
try {
  const _src = require('./nse-sources');
  require('./two-side')(app, {
    dir: require('./data-paths.js').dataPath('stock-options', 'STOCK_OPTIONS_DIR'),
    sources: _src,
    lotOf: (s) => _src.lotOf(s) || Number((_soMaster.get(s) || {}).lot_size_current) || null,
    nameOf: (s) => _foNames.get(s) || (_soMaster.get(s) || {}).company_name || null,
    sectorOf: (s) => (_soMaster.get(s) || {}).sector || null,
    universe: () => { const l = _src.foSymbols(); return l.length ? l : _soStore.symbols(); },
  });
} catch (e) { console.error('[two-side] mount failed:', e.message); }
/* Watchlist of option contracts (symbol + strike + CE/PE + expiry), priced from the sweep. */
try {
  require('./option-watchlist')(app, {
    file: require('./data-paths.js').dataPath('option-watchlist.json', 'OPTION_WATCHLIST_FILE'),
    latest: (s) => (_soStore.latest && _soStore.latest.get(String(s).toUpperCase())) || null,
    lotOf: (s) => require('./nse-sources').lotOf(s) || Number((_soMaster.get(s) || {}).lot_size_current) || null,
  });
} catch (e) { console.error('[option-watchlist] mount failed:', e.message); }
/* One grid for every F&O stock (broker-style table) from the held sweep: price,
   OI, option volume, PCR, IV, ban flag and an activity score 1-10 with direction. */
try {
  const _src = require('./nse-sources');
  require('./fno-table')(app, {
    latest: () => _soStore.latest || new Map(),
    dayFirst: () => _soStore.dayFirst || new Map(),
    seriesOf: (s) => _soStore.seriesOf(s),
    quotes: () => _soLastQuotes || new Map(),
    fetchQuotes: (syms) => foStock.quotes(syms, { cache: _soQuoteCache, ttlMs: 5 * 60e3 }),
    sources: _src,
    lotOf: (s) => _src.lotOf(s) || Number((_soMaster.get(s) || {}).lot_size_current) || null,
    nameOf: (s) => _foNames.get(s) || (_soMaster.get(s) || {}).company_name || null,
    sectorOf: (s) => (_soMaster.get(s) || {}).sector || null,
    universe: () => { const l = _src.foSymbols(); return l.length ? l : _soStore.symbols(); },
  });
} catch (e) { console.error('[fno-table] mount failed:', e.message); }
/* 3-minute ORB BUY scanner + volume spike + news check for every spiking stock
   (owner's spec 22-09-2026). Paper only; see orb-scanner.js. */
try {
  const _src = require('./nse-sources');
  require('./orb-scanner')(app, {
    dir: require('./data-paths.js').dataPath('orb-scanner', 'ORB_SCANNER_DIR'),
    archiveDir: require('./data-paths.js').dataPath('stock-options', 'STOCK_OPTIONS_DIR'),
    lotOf: (s) => _src.lotOf(s) || null,
    sources: _src,
    universe: () => { const l = _src.foSymbols(); return l.length ? l : _soStore.symbols(); },
    keyOf: (s) => { const r = _soUniverse.get(String(s).toUpperCase()); return r && r.k ? r.k : null; },
    /* Supplied only when the live connector can actually quote a basket. Handing over
       a function that always rejects would let the scanner's readiness check pass and
       then fail every poll — the absence is the honest answer. */
    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,
    nameOf: (s) => _foNames.get(s) || (_soMaster.get(s) || {}).company_name || null,
    sectorOf: (s) => (_soMaster.get(s) || {}).sector || null,
    newsItems: () => { try { return _stockNewsItems().items || []; } catch (e) { _noteCatch('orb-news-items', e); return []; } },
  });
} catch (e) { console.error('[orb-scanner] mount failed:', e.message); }

/* >>> ema-scanner mount (docs/EMA-SCANNER-05-APPROVAL-PACKAGE.md) >>> */
/* EMA 9/21 CE/PE scanner. PAPER ONLY: no order code, no order route, no order button.
   Reads the existing Dhan token through dhan-history; quotes through the live connector. */
let _emaReadinessState = null;
try {
  const _emaSrc = require('./nse-sources');
  const _emaReg = require('./instrument-registry');
  _emaReadinessState = require('./ema-scanner')(app, {
    scannerOnly: true,   // owner 2026-09-26: scanner only, no paper book — the decision is the owner's
    paperGate: require('./paper-gate.js').default(),   // T130 (A17): if the paper book is ever switched on, its entries pass the shared paper risk gate
    dir: require('./data-paths.js').dataPath('ema-scanner', 'EMA_SCANNER_DIR'),
    universe: () => { const l = _emaSrc.foSymbols(); return l.length ? l : _soStore.symbols(); },
    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,
    nseLot: (s) => _emaSrc.lotOf(s) || null,
    registryLot: (s) => { try { return _emaReg.lotSize(s); } catch (_) { return null; } },
    banList: () => _emaSrc.banList(),
    eventToday: (s, d) => (_calendarLast && _calendarLast.ok ? _calendar.isMeetingDay(s, d) : null),
    newsFor: (s) => {
      const ev = (_foLastEvents || []).filter((e) => Array.isArray(e.symbols) && e.symbols.includes(s));
      if (!ev.length) return null;
      const best = ev.reduce((a, b) => ((b.score || 0) > (a.score || 0) ? b : a));
      return { score: best.score ?? null, dir: best.direction || best.sentiment || null, title: best.title || null };
    },
    optionIv: (s, k, leg) => {
      const rec = _soStore.latest && _soStore.latest.get(s);
      const row = rec && Array.isArray(rec.strikes) ? rec.strikes.find((x) => x && x.k === k) : null;
      const side = row ? row[leg === 'CE' ? 'ce' : 'pe'] : null;
      return side && side.iv !== null && side.iv !== undefined ? { iv: side.iv, ageMin: (Date.now() - Number(rec.at)) / 60000 } : null;
    },
    /* IV as a signal INPUT (docs/199 fix round 2, ema-scanner/ivoi.js) — read from memory, no call.
       Stocks: the chain sweep's latest record (stamped when its chain request started).
       Indices: the connector's own chain cache (stamped when the chain arrived → knownAt). */
    optionSnap: (s) => {
      const rec = _soStore.latest && _soStore.latest.get(s);
      if (rec && rec.ok && rec.ind) {
        const v = (k) => (rec.ind[k] ? rec.ind[k].v : null);
        return { at: Number(rec.at), atmIv: v('atmIv'), atmIvCe: v('atmIvCe'), atmIvPe: v('atmIvPe'), atmStrike: v('atmStrike'), expiry: v('expiry'), src: 'stock-options chain sweep' };
      }
      const c = live && live._chainCache ? live._chainCache[String(s).toUpperCase()] : null;
      const d = c && c.data;
      if (!d || !c.at || !Array.isArray(d.strikes) || d.atmStrike === null || d.atmStrike === undefined) return null;
      const a = d.strikes.find((x) => x.strike === d.atmStrike);
      const ce = a && a.ce ? a.ce.iv : null, pe = a && a.pe ? a.pe.iv : null;
      const iv = ce > 0 && pe > 0 ? (ce + pe) / 2 : (ce > 0 ? ce : (pe > 0 ? pe : null));
      return iv === null ? null : { at: Number(c.at), knownAt: Number(c.at), atmIv: Math.round(iv * 100) / 100, atmIvCe: ce, atmIvPe: pe, atmStrike: d.atmStrike, expiry: d.expiry || null, src: 'dhan index chain (connector cache)' };
    },
    /* today's earlier sweep reads of one stock (a restart backfills the IV it missed) */
    optionSeries: (s) => {
      const ser = _soStore.seriesOf && _soStore.seriesOf(s);
      return ser && Array.isArray(ser.reads) ? ser.reads.map((r) => ({ at: r.at, atmIv: r.atmIv, atmStrike: r.atm, src: 'stock-options chain sweep (day series)' })) : [];
    },
  });
} catch (e) { console.error('[ema-scanner] mount failed:', e.message); }

let _slowTrendShadow = null;
if (process.env.SLOW_TREND_SHADOW === '1' && _emaReadinessState) {
  try { _slowTrendShadow = require('./slow-trend/mount').mount(app); }
  catch (e) { console.error('[slow-trend] shadow mount failed:', e.message); }
}

/* ===================== ALL-TIME LOW OF EVERY ATM OPTION =====================
 * Owner, 2026-10-06: "ALL TIME LOW - STOCK OPTION PAN ADD KARO / PANAL ADD KARO".
 * See option-atl.js for the three rules (traded days only; today from the live quote;
 * a contract listed yesterday is THIN, not "at its all-time low").
 *
 * The contracts are the EMA scanner's own ATM CE and PE — the same strike and expiry
 * the watch list shows in its "ATM strike" column — so the two panels on one page can
 * never disagree about which contract a row means. They are read through the board
 * route in-process (the same _stFetch pattern selftest uses), not by reaching into the
 * scanner's internals, so this survives that module changing shape.
 */
let _optionAtl = null;
try {
  const OptionATL = require('./option-atl');
  _optionAtl = new OptionATL({
    history: new (require('./dhan-history'))({}),
    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,
    dir: require('./data-paths.js').dataPath('option-atl', 'OPTION_ATL_DIR'),
    contractSource: async () => {
      const b = await _stFetch('/api/ema-scanner/board', 20000);
      if (!b || !b.ok || !Array.isArray(b.rows)) throw new Error('EMA scanner board not available');
      const out = [];
      for (const r of b.rows) {
        const o = r.option;
        if (!o || o.strike === null || o.strike === undefined || !o.expiry) continue;
        for (const type of ['CE', 'PE']) out.push({ symbol: r.symbol, kind: r.kind, type, strike: o.strike, expiry: o.expiry, lot: o.lot });
      }
      return out;
    },
  });
  /* First pass 90 s after boot: the board needs the scanner warm before its ATM
     strikes exist. After that the module paces itself, one contract at a time. */
  _optionAtl.start({ firstDelayMs: 90000, gapMs: 1500 });
  console.log('[option-atl] mounted — all-time lows of the ATM CE/PE for every underlying the EMA scanner reads');
} catch (e) { console.error('[option-atl] mount failed:', e.message); }

app.get('/api/option-atl', async (req, res) => {
  if (!_optionAtl) return res.status(503).json({ ok: false, error: 'option-atl not mounted' });
  try {
    if (!_optionAtl.contracts.length) await _optionAtl.syncContracts({ force: true });
    const floor = Number.isFinite(Number(req.query.floor)) && req.query.floor !== undefined
      ? Math.max(0, Number(req.query.floor)) : Number(process.env.OPTION_AT_LOW_FLOOR || 2);
    const minRangePct = Math.max(0, Number(req.query.minRangePct) || 0);
    const rows = await _optionAtl.rows({ floor, minRangePct });
    res.json({
      ok: true, at: new Date().toISOString(), status: _optionAtl.status(), rows,
      floor, minRangePct,
      /* "near today's low" = the index page's own buy-start gate (_buyStartForLowLeg),
         so the word means the same thing on capture.html and here */
      nearGate: { maxPosPct: 12, maxFromLowPct: 8 },
      rules: {
        tradedOnly: 'A day counts only if the contract TRADED (volume > 0). Settlement prints are excluded and counted.',
        today: 'Today is the live quote\'s own low, and only on non-zero volume.',
        thin: 'Fewer than ' + Number(process.env.OPTION_ATL_THIN_DAYS || 5) + ' traded days = THIN: listed too recently for "all-time" to mean anything.',
        dayLow: 'Near TODAY\'s low uses the index definitions (/api/opt-at-low): pos = where the LTP sits in today\'s range (0 = at the low), atLow = LTP at or below the low. Never traded today, no range, or under the price floor are excluded. "Low seen at" is the poll that first showed that low — known only since this process started watching.',
        theta: 'An option loses value every day it is not in the money. Near its all-time low is where an out-of-the-money option usually IS late in its life — a description, not a reason to buy.',
      },
    });
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});
/* ── Move Watch (/move-watch.html) — which F&O stock may MOVE next session ────
 * move-watch.js joins only what docs/193 measured: results meeting -> next session
 * 11.5x, meeting day 2.9x, ATM IV top decile ~4-5x, option OI change ~2x beyond IV;
 * news is context only, AmiBroker side as-is with its age. Read-only: the live
 * stock-options archive (read incrementally), news-panel, board meetings, bhavcopy,
 * and this server's own /api/ami-signals. Built at most once per 30 s. */
let _moveWatch = null;
try {
  const _mwDp = require('./data-paths.js').dataPath;
  const _mwOpts = {
    root: __dirname,
    soDir: _mwDp('stock-options', 'STOCK_OPTIONS_DIR'),
    newsDir: _mwDp('news-panel', 'NEWS_PANEL_DIR'),
    amiFetch: () => AMI.enabled ? _stFetch('/api/ami-signals', 20000) : Promise.resolve({ rows: [], meta: { disabled:true, reason:'AMIBROKER_TEMPORARILY_DISABLED' } }),
  };
  const _mwMod = require('./move-watch');
  _moveWatch = {
    build: (o) => _mwMod.build({ ..._mwOpts, ...o }),
    detail: (sym, o) => _mwMod.detail(sym, { ..._mwOpts, ...o }),
  };
  console.log('[move-watch] mounted — /api/move-watch + /api/move-watch/:sym');
} catch (e) { console.error('[move-watch] mount failed:', e.message); }

app.get('/api/move-watch', async (req, res) => {
  if (!_moveWatch) return res.status(503).json({ ok: false, error: 'move-watch not mounted' });
  try {
    const session = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.session || '')) ? String(req.query.session) : undefined;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json(await _moveWatch.build({ session, limit }));
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});
app.get('/api/move-watch/:sym', async (req, res) => {
  if (!_moveWatch) return res.status(503).json({ ok: false, error: 'move-watch not mounted' });
  try {
    const sym = String(req.params.sym || '').toUpperCase();
    if (!/^[A-Z0-9&_-]{1,30}$/.test(sym)) return res.status(400).json({ ok: false, error: 'bad symbol' });
    const session = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.session || '')) ? String(req.query.session) : undefined;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const d = await _moveWatch.detail(sym, { session, limit });
    res.status(d.ok ? 200 : 404).json(d);
  } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});
/* <<< ema-scanner mount <<< */
/* >>> range-scan mount (S1 T280: LIVE RANGE + RESULTS SCANNER) — INFO_ONLY, no order code.
   09:15–15:30 IST: ONE batched Dhan equity-quote for every F&O stock every 60 s
   (~375 calls/day, S1 tools share 'tool:range-live'). New score stays INFO_ONLY
   (no alerts) until the S3 E-RANGE study says PROMISING. Live after an after-close
   restart only — never started during market hours. >>> */
let _rangeScan = null;
try {
  const _rsMod = require('./range-scan.mount.js');
  _rangeScan = _rsMod.mount(app, {
    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,
    apiCalls: require('./api-calls.js'),
  });
  _rangeScan.start();
  console.log('[range-scan] mounted — /api/range/{summary,buckets,health,:symbol}; live LTP loop + INFO_ONLY range+results score');
} catch (e) { console.error('[range-scan] mount failed:', e.message); }
/* <<< range-scan mount <<< */
/* >>> alerts-engine mount (docs/200-ALERTS-ENGINE.md) — alert only, no order code >>> */
try { require('./alerts-engine.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000), inbox: alerter }); console.log('[alerts-engine] mounted — /alerts.html, /api/alerts-engine/*'); }
catch (e) { console.error('[alerts-engine] mount failed:', e.message); }
/* <<< alerts-engine mount <<< */
/* >>> writing-flow mount (docs/207-WRITING-FLOW.md) — read only, no order code >>> */
try { require('./writing-flow.mount.js').mount(app); console.log('[writing-flow] mounted — /writing-board.html, /api/writing-flow/*'); }
catch (e) { console.error('[writing-flow] mount failed:', e.message); }
/* <<< writing-flow mount <<< */
/* >>> iv-oi-ema mount (docs/212-IV-OI-EMA-PAGE.md) — Phase 1 / 1A / 1B page; read only, no order code >>> */
try { require('./iv-oi-ema.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[iv-oi-ema] mounted — /iv-oi-ema.html, /api/iv-oi-ema/*'); }
catch (e) { console.error('[iv-oi-ema] mount failed:', e.message); }
/* <<< iv-oi-ema mount <<< */
/* >>> stock-hl mount (docs/217-STOCK-HIGH-LOW.md) — read only, no order code >>> */
try { require('./stock-hl.mount.js').mount(app); console.log('[stock-hl] mounted — /stock-hl.html, /api/stock-hl, /api/stock-hl/days'); }
catch (e) { console.error('[stock-hl] mount failed:', e.message); }
/* <<< stock-hl mount <<< */
/* >>> news-diagram mount (docs/220-NEWS-DIAGRAM-LIVE.md) — read only, no order code >>> */
try { require('./news-diagram.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[news-diagram] mounted — /news-diagram.html, /api/news-diagram/*, /api/news-report/:day/diagram'); }
catch (e) { console.error('[news-diagram] mount failed:', e.message); }
/* <<< news-diagram mount <<< */
/* >>> buzz-lane mount (docs/221-EARLY-BUZZ-LANE.md) — public sources only, UNVERIFIED until CONFIRMED, no order code >>> */
try { require('./buzz-lane.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[buzz-lane] mounted — /api/buzz/* (Rumour Radar on /news-diagram.html)'); }
catch (e) { console.error('[buzz-lane] mount failed:', e.message); }
/* <<< buzz-lane mount <<< */
/* >>> results-watch mount (docs/224-RESULTS-WATCH.md) — results calendar + exchange verification, context not a signal, no order code >>> */
try { require('./results-watch.mount.js').mount(app); console.log('[results-watch] mounted — /api/results-watch, /api/results-watch/day, /api/results-watch/reactions, /api/results-watch/days'); }
catch (e) { console.error('[results-watch] mount failed:', e.message); }
/* <<< results-watch mount <<< */
/* >>> reels mount (docs/225-REEL-SCRIPTS.md) — text scripts from stored data only, no rendering, no order code >>> */
try { require('./reels.mount.js').mount(app); console.log('[reels] mounted — /api/reels/types, /api/reels/script'); }
catch (e) { console.error('[reels] mount failed:', e.message); }
/* <<< reels mount <<< */
/* >>> autochart mount (docs/223-AUTO-CHART-PACK.md) — INFO_ONLY chart drawings, read only, no order code >>> */
try { require('./autochart.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[autochart] mounted — /api/autochart, /api/autochart/config'); }
catch (e) { console.error('[autochart] mount failed:', e.message); }
/* <<< autochart mount <<< */
/* >>> movement-tracker mount (Claude 2026-11-15, owner request) — READ ONLY: every 5 min logs T1 news / T2 seen / T3 alert / T4 inbox
   per EMA-scanner card + option-chain calls per minute → data/movement-tracker.json · GET /api/movement-tracker · POST /api/movement-tracker/tick >>> */
try { require('./movement-tracker.js').mount(app, { fetchJson: (p) => _stFetch(p, 20000) }); console.log('[movement-tracker] mounted — /api/movement-tracker'); }
catch (e) { console.error('[movement-tracker] mount failed:', e.message); }
/* <<< movement-tracker mount <<< */
/* >>> outlook mount (docs/227-NEXT-SESSION-OUTLOOK.md) — next-session outlook, INFO_ONLY, edge measured, no order code >>> */
try { require('./outlook.mount.js').mount(app); console.log('[outlook] mounted — /api/outlook/*'); }
catch (e) { console.error('[outlook] mount failed:', e.message); }
/* <<< outlook mount <<< */
/* >>> highlow + paper-books mounts (T43 docs/222 §8, T44 docs/242) — INFO_ONLY / read-only, no order code >>> */
try { require('./highlow.mount.js').mount(app); console.log('[highlow] mounted — /api/highlow/zones'); } catch (e) { console.error('[highlow] mount failed:', e.message); }
/* >>> T130 paper risk gate (owner A17 2026-10-13, docs/244-PAPER-RISK-LIMITS.md) >>>
   EVERY paper engine's entry passes ONE gate (paper-gate.js → risk-module canEnter, scope 'paper'): max 3 open at
   once, max 6 new entries per IST day, daily loss, 2 losses in a row, one position per underlying — shared by all
   paper books. A refused entry is not opened and is counted per engine with its reason. Exits are never blocked.
   PAPER ONLY: the execution / afternoon engines consult it only for a paper entry; their live branch is untouched.
   Each engine also hands the gate its live open ids, so a slot the engine no longer holds is released. */
let _paperGate = null;
try {
  _paperGate = require('./paper-gate.js').default();
  const _gids = (it) => [...it].map((p) => p && p.gateId).filter(Boolean);
  const _wire = (id, eng, openIds) => { if (!eng) return; eng.paperGate = _paperGate; _paperGate.register(id, openIds); };
  _wire('strangle-engine', strangleEngine, () => _gids(strangleEngine._open.values()));
  _wire('gamma-blast', gammaBlastEngine, () => _gids(gammaBlastEngine._open.values()));
  _wire('gamma-blast-v2', gb2Engine, () => _gids(gb2Engine._open.values()));
  _wire('gb2-stocks', gb2Stocks, () => _gids(gb2Stocks._open.values()));
  _wire('buylow', buylowEngine, () => _gids(buylowEngine._open.values()));
  _wire('trend-ride', trendRideEngine, () => _gids(trendRideEngine._open.values()));
  _wire('bounce-book', bounceEngine, () => _gids(bounceEngine._open.values()));
  _wire('ai-agents', agentsEngine, () => [..._gids(agentsEngine._open.values()), ..._gids(agentsEngine._openCondor.values())]);
  _wire('signal-paper', signalPaperEngine, () => _gids(signalPaperEngine.positions));
  popSeller.setPaperGate(_paperGate); _paperGate.register('pop-seller', () => popSeller.openGateIds());
  for (const [id, eng] of [['execution-engine SENSEX', engine], ['execution-engine NIFTY', niftyEngine], ['afternoon-engine SENSEX', afternoonEngine], ['afternoon-engine NIFTY', niftyAfternoonEngine]]) {
    _wire(id, eng, () => { const p = eng.getOpenPosition(); return p && p.gateId ? [p.gateId] : []; });
  }
  app.get('/api/paper/gate', (req, res) => {
    try { res.json(_paperGate.status()); }
    catch (e) { console.error('[paper-gate] /api/paper/gate failed:', e.message); res.status(500).json({ ok: false, error: String(e.message).slice(0, 300) }); }
  });
  console.log(`[paper-gate] ENFORCED=${_paperGate.enforce} on ${_paperGate.status().registeredEngines.length} paper engines — /api/paper/gate`);
} catch (e) { console.error('[paper-gate] wiring FAILED — paper engines run without the shared limits:', e.message); }
/* <<< T130 paper risk gate <<< */
try { require('./paper-books.mount.js').mount(app, { gate: _paperGate }); console.log('[paper-books] mounted — /api/paper/books (pre-limits + post-limits)'); } catch (e) { console.error('[paper-books] mount failed:', e.message); }
/* <<< highlow + paper-books mounts <<< */
/* >>> risk-module mount (T129) — Phase 6 account-risk view, READ ONLY (enforces nothing; a GET never records) >>> */
try { require('./risk-module.mount.js').mount(app); console.log('[risk-module] mounted — /api/risk-module/status, /api/risk-module/can-enter (read only)'); } catch (e) { console.error('[risk-module] mount failed:', e.message); }
/* <<< risk-module mount <<< */
/* >>> phase2-verify mount (T128, docs/256) — serves reports/phase2-verify-<day>*.json, READ ONLY (no Dhan, no write) >>> */
try { require('./phase2-verify.mount.js').mount(app); console.log('[phase2-verify] mounted — /api/phase2/verify?day= (read only)'); } catch (e) { console.error('[phase2-verify] mount failed:', e.message); }
/* <<< phase2-verify mount <<< */
/* >>> tick-archive mount (T85 docs/243) — raw Dhan ticks to data/ticks/<day>, read-only status route, no order code >>> */
try { require('./tick-archive').mount(app); console.log('[tick-archive] mounted — /api/ticks/status'); } catch (e) { console.warn('[tick-archive] mount failed:', e.message); }
/* <<< tick-archive mount <<< */
/* >>> collect mount (T152 docs/247) — depth / per-contract OI / BSM IV (ESTIMATED) for A8 25 + indices, read-only >>> */
try { require('./collect-depth-oi-iv').mount(app); console.log('[collect] mounted — /api/collect/status, /api/collect/series'); } catch (e) { console.warn('[collect] mount failed:', e.message); }
/* <<< collect mount <<< */
/* >>> hypotheses mount (T150/T151/T153 docs/249) — H1–H4 LOG-ONLY, no alert / order path >>> */
try { require('./hypotheses.mount.js').mount(app); console.log('[hypotheses] mounted — /api/hypotheses/status, /api/hypotheses/day (LOG-ONLY)'); } catch (e) { console.error('[hypotheses] mount failed:', e.message); }
/* <<< hypotheses mount <<< */
/* >>> api-calls mount (T158 docs/248) — shared daily Dhan call counter, read-only route >>> */
try { require('./api-calls.js').mount(app); console.log('[api-calls] mounted — /api/api-calls/today'); } catch (e) { console.error('[api-calls] mount failed:', e.message); }
try { require('./contract-name.mount').mount(app); console.log('[contract-name] mounted — /api/contract-name, /api/contract-name/status'); } catch (e) { console.error('[contract-name] mount failed:', e.message); }
try { require('./running-strikes.mount').mount(app); console.log('[running-strikes] mounted — /api/running-strikes (+ /h5 /slots /status), INFO_ONLY, H5 LOG-ONLY'); } catch (e) { console.error('[running-strikes] mount failed:', e.message); }
try { require('./reaction-ladder').mount(app); console.log('[reaction-ladder] mounted — results-day ATM ±N re-centred on the live price (config/reaction-ladder.json), /api/reaction-ladder/status'); } catch (e) { console.error('[reaction-ladder] mount failed:', e.message); }
try { require('./watchlist-fo.mount.js').mount(app); console.log('[watchlist-fo] mounted — /api/watchlist/fo-live (+ ?since=, /status), WS /ws/watchlist-fo after listen, 0 Dhan calls'); } catch (e) { console.error('[watchlist-fo] mount failed:', e.message); }
try { require('./subscription-manager.mount.js').mount(app); console.log('[subscriptions] mounted — dynamic WS option set (config/subscriptions.json; dryRun / killSwitch), /api/subscriptions/status|plan|report'); } catch (e) { console.error('[subscriptions] mount failed:', e.message); }
/* >>> ami-export (owner 2026-10-15, docs/AMIBROKER-FREE-DATA.md) — free delayed data for AmiBroker: read-only, 0 new Dhan calls, no order code >>> */
if (AMI.enabled) try { require('./ami-export.mount.js').mount(app, { fetch: (p, ms) => _stFetch(p, ms), now: () => Date.now() }); console.log('[ami-export] mounted — free AmiBroker feed: intraday closed 1-min (REST stocks/indices, WS options, futures tap) + EOD bhavcopy, /api/ami-export/*'); } catch (e) { console.error('[ami-export] mount failed:', e.message); }
/* <<< ami-export <<< */
/* >>> ami-export-panel (read-only view of what AmiBroker's OWN AFL writes into Documents\ami_export — the panel's data source) >>> */
if (AMI.enabled) try { require('./ami-export-panel.mount.js').mount(app); console.log('[ami-export-panel] mounted — read-only AmiBroker export panel data, /api/ami-export-panel/summary|candle'); } catch (e) { console.error('[ami-export-panel] mount failed:', e.message); }
/* <<< ami-export-panel <<< */
/* <<< api-calls mount <<< */
/* >>> boot-reasons (T36, docs/228 "T36") — one row per start in data/logs/boot-reasons.jsonl + GET /api/boot-reasons; read only, no order code >>> */
try { const BR = require('./boot-reasons.js'); BR.mount(app); console.log(`[boot-reasons] boot ${BR.recordBoot()} pid ${process.pid} ppid ${process.ppid} — /api/boot-reasons`); }
catch (e) { console.error('[boot-reasons] failed — this boot is NOT recorded:', e.message); }
/* <<< boot-reasons <<< */
/* >>> data-explorer-mount (T256, docs/261) — read-only Data Explorer + Big Move Watch APIs; no broker calls >>> */
try {
  const DEX = require('./data-explorer-mount.js');
  app.get('/api/lake/coverage', async (req, res) => {
    try { res.json(await DEX.lakeCoverage()); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.get('/api/discovery/d1', async (req, res) => {
    try { res.json(await DEX.discoveryD1()); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  app.get('/api/discovery/d1/cell', (req, res) => {
    DEX.discoveryD1Cell(req, res);
  });
  app.get('/api/big-move-watch', async (req, res) => {
    try {
      const r = await DEX.bigMoveWatch({ limit: Math.max(1, Math.min(200, Number(req.query.limit) || 100)) });
      res.status(r.ok ? 200 : 503).json(r);
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
  console.log('[data-explorer] mounted — /api/lake/coverage, /api/discovery/d1 (+/cell), /api/big-move-watch (docs/261 §3; F26/F27/F28/F11, 0 broker calls)');
} catch (e) { console.error('[data-explorer] mount failed:', e.message); }
/* <<< data-explorer-mount <<< */
/* >>> best-of-best-mount (owner 2026-10-24) — "BEST OF BEST" dashboard facilities:
   no-repaint scorecard (S3 census + S1 alerts-engine per-rule PF vs B0),
   raw tick archive browser (S3 tick-qa), AI Agents 5-pipeline visualizer (S3 ai-agents-bt + params).
   Read-only, 0 Dhan calls. S3 owns the report files; S1 owns this API layer. >>> */
try { require('./best-of-best.mount.js').mount(app); }
catch (e) { console.error('[best-of-best] mount failed:', e.message); }
/* <<< best-of-best-mount <<< */
/* >>> fo-lots + earnings-calendar (S1 10-25, S2 request 10-24 01:1x) -
   GET /api/fo-lots: 213 F&O lot sizes OCT/NOV/DEC-26 (static NSE CSV extract).
   GET /api/earnings-calendar: Q2 FY27 NSE announcement-date calendar (0 Dhan).
   Both read-only, 0 Dhan calls. */
try { require('./fo-lots.mount.js').mount(app); }
catch (e) { console.error('[fo-lots] mount failed:', e.message); }
try { require('./earnings-calendar.mount.js').mount(app); }
catch (e) { console.error('[earnings-calendar] mount failed:', e.message); }
/* <<< fo-lots + earnings-calendar <<< */
/* >>> option-system mount (docs/206-OPTION-SYSTEM-CONFIG.md) — config/option-system.json; settings only, no order code >>> */
try { const OSC = require('./option-config.js'); OSC.load(); OSC.mount(app); console.log('[option-system] mounted — /option-system.html, GET/POST /api/option-system, GET /api/option-system/changes'); }
catch (e) { console.error('[option-system] config INVALID — modules that read it refuse to start:', e.message); try { require('./option-config.js').mount(app); } catch (e2) { console.error('[option-system] fallback mount ALSO failed — /api/option-system is absent:', e2.message); } }
/* <<< option-system mount <<< */
try { require('./all-stock-news.mount.js').mount(app, {
  getItems: (o) => _allStockNewsItems(o), getSymbols: () => _soStore.symbols(),
  getUniverse: () => _soStore.universeStatus(),
}); console.log('[all-stock-news] mounted — GET /api/all-stock-news (F&O stocks, read only)'); }
catch (e) { console.error('[all-stock-news] mount failed:', e.message); }
/* >>> news-ai-tagger (2026-11-09, owner: "news connecting · adding stock · next news · autodetect") —
   AI reads news → F&O symbol + event + next date + importance. INFO_ONLY, validated, no order path. >>> */
try {
  const _naFs = require('fs'), _naPath = require('path');
  let _naCache = { at: 0, val: null };
  const _naUniverse = () => {
    if (_naCache.val && Date.now() - _naCache.at < 30 * 60000) return _naCache.val;
    const dir = require('./data-paths.js').dataPath('fo-eligibility', 'FO_ELIGIBILITY_DIR');
    const days = _naFs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    const snap = days.length ? JSON.parse(_naFs.readFileSync(_naPath.join(dir, days[days.length - 1]), 'utf8')) : {};
    const names = {};
    try { for (const s of JSON.parse(_naFs.readFileSync(require('./data-paths.js').dataPath('stock-universe.json', 'STOCK_UNIVERSE_FILE'), 'utf8')).stocks || []) if (s.e === 'NSE' && s.s && s.n) names[s.s] = s.n; } catch (_) { /* names optional */ }
    _naCache = { at: Date.now(), val: { symbols: snap.symbols || {}, names, day: snap.day || null } };
    return _naCache.val;
  };
  require('./news-ai-tagger.js').mount(app, { getItems: () => newsEngine.items || [], getUniverse: _naUniverse });
  console.log('[news-ai] mounted — /api/news-ai/{status,upcoming,latest,stock/:sym,run} · every 10 min when AI available');
  /* official NSE feeds (announcements / board meetings / SAST) for the same F&O list — 2026-11-09 */
  try {
    require('./nse-official-ai.js').mount(app, { getFo: () => new Set(Object.keys((_naUniverse() || {}).symbols || {})) });
    console.log('[nse-official] mounted — /api/nse-official/{status,feed,board-meetings,sast,run} · 15 min 08-20 IST');
  } catch (e) { console.error('[nse-official] mount failed:', e.message); }
} catch (e) { console.error('[news-ai] mount failed:', e.message); }
/* <<< news-ai-tagger <<< */
/* >>> bot-auditor (2026-11-09) — nightly 18:30 IST AI health/log audit in Gujarati; read-only, advice only >>> */
try {
  const _baPort = process.env.PORT || 3000;
  require('./bot-auditor.js').mount(app, {
    getJson: async (p) => { const r = await fetch(`http://127.0.0.1:${_baPort}${p}`, { signal: AbortSignal.timeout(8000) }); return r.json(); },
  });
  console.log('[bot-audit] mounted — /api/bot-audit/{latest,day/:day,run} · daily ≥ 18:30 IST');
} catch (e) { console.error('[bot-audit] mount failed:', e.message); }
/* <<< bot-auditor <<< */

/* >>> source-links (2026-11-09) — READ-ONLY status of the owner's source-link research; feature flag, default OFF >>> */
if (process.env.SOURCE_LINKS_UI === '1') {
  try { require('./source-links/mount.js')(app); console.log('[source-links] mounted (SOURCE_LINKS_UI=1) — GET /api/source-links/{status,analysed} · read-only'); }
  catch (e) { console.error('[source-links] mount failed:', e.message); }
}
/* <<< source-links <<< */
// Owner-approved independent Codex Stock Paper + Gujarati news/OI reports.
let _stockPaper = null;
try { _stockPaper = require('./stock-paper.mount.js').mount(app, { control, gate: _paperGate }); console.log('[stock-paper] mounted — PAPER ONLY, route prefix /api/stock-paper'); }
catch (e) { console.error('[stock-paper] mount failed:', e.message); }
// Passive pool IPC is credential-free and cannot activate market sockets.
let _readonlyPoolIPC = null;
try { _readonlyPoolIPC=require('./dhan-pool.mount.js').mount(app); console.log('[dhan-pool] passive read-only IPC mounted; no market-pool activation'); }
catch (e) { console.error('[dhan-pool] passive mount unavailable:', e.code || 'MOUNT_FAILED'); }
// Read-only progress/data-quality report: getters use held state or the static mirror.
try { const continuousQuality=require('./session-feed-quality'); continuousQuality.prime(); require('./bot-readiness').mount(app, {
  getMarket: () => ({ ...require('./market-calendar').sessionAt(Date.now(), {segment:'NSE_FNO'}),
    strategySessionSupported:getMarketSession().strategySessionSupported,
    cashSession:require('./market-calendar').sessionAt(Date.now(), {segment:'NSE_CASH',cashClass:'UNKNOWN'}) }),
  getFeed: () => { const feed=require('./dhan-tick-feed').peek(); return feed ? {...feed.status(), quality:continuousQuality.summarize(feed)} : null; },
  getScanner: () => _emaReadinessState?.statusView() || null,
  getAmi: () => AMI.status(), getClaude: () => claudeAiStatus(),
  getOpenAI: () => _stockPaper?.reports?.status() || null,
  getNews: () => newsEngine.status(), factualReportsAvailable:!!_stockPaper?.reports,
  getPool: () => _readonlyPoolIPC?.held() || null,
  getBackfill: () => { try { return JSON.parse(require('fs').readFileSync(require('path').join(__dirname,'public','stock-paper-backfill-status.json'),'utf8')); } catch (_) { return null; } },
}); console.log('[bot-readiness] mounted — held-data status and Gujarati Markdown; no upstream calls'); }
catch (e) { console.error('[bot-readiness] mount failed:', e.message); }

/* VIX>20 + EMA9/21 daily cross → CE 20d paper forward-test (docs/EMA-ST-12Y-FULL-REPORT) */
try {
  /* fs/path are not top-level names in this file — the old bare `fs` threw ReferenceError every boot
     ("fs is not defined", a false RED in the 2026-11-09 audit). The module file itself is not installed. */
  if (require('fs').existsSync(require('path').join(__dirname, 'ema-vix-forward.js'))) {
    require('./ema-vix-forward')(app);
    console.log('[ema-vix-forward] mounted — /api/ema-vix-forward/status · VIX>20 gate · CE 20d · PAPER');
  } else {
    console.log('[ema-vix-forward] not installed (ema-vix-forward.js absent) — PAPER gate stays OFF');
  }
} catch (e) { console.error('[ema-vix-forward] mount failed (module missing or crashed — PAPER gate stays OFF, not ON):', e.message); }
/* >>> master-trades (TASK A, owner 2026-10-27) — ONE read-only view of every PAPER trade across all
   engines, on top of paper-books.js (T44). No broker call, no write; strangle/condor stay ONE position
   (legs[]), open rows carry their last saved mark (null when unknown, never 0); gate refusals listed as
   "rejected", never as trades. <<< */
try { require('./master-trades.js').mount(app, { gate: _paperGate }); console.log('[master-trades] mounted — GET /api/master-trades (+ /api/master-trades/engine/:id), PAPER only'); }
catch (e) { console.error('[master-trades] mount failed:', e.message); }
/* >>> ai-keys (TASK C, owner 2026-10-27) — secure AI provider key manager (Anthropic/OpenAI/Gemini):
   AES-256-GCM at rest, separate 32-byte KEK in data/ai-keys/.secret (git-ignored), masked-only reads,
   owner gate = auth admin when AUTH_ENABLED else loopback-only (fail-closed), rate-limited writes,
   audited (masked). 0 broker calls; no trading path. Dhan credentials stay separate. <<< */
try { const AKeys = require('./ai-keys.js'); AKeys.mount(app, { auth }); console.log('[ai-keys] mounted — GET /api/ai-keys (+ /health /test /save /rotate /enable /disable /delete /default), owner-gated, encrypted at rest'); }
catch (e) { console.error('[ai-keys] mount failed:', e.message); }
/* >>> google-mailbox (owner 2026-10-31) — ChatGPT↔Claude private Google Doc bridge:
   credential AES-256-GCM at rest (data/google-mailbox/), Docs-API-only scope bound to ONE
   fixed doc, APPEND-only writes (never edits existing lines), 3-layer dedupe, secrets
   never in logs/audit, doc stays private. No Dhan / order / trading path. Inactive until
   the owner stores a credential (`node google-mailbox.js setup <service-account.json>`). <<< */
try { const GMail = require('./google-mailbox.js'); GMail.mount(app, { auth }); console.log('[google-mailbox] mounted — GET /api/google-mailbox/{health,state,read,poll}, POST /api/google-mailbox/{setup,ack,append}, owner-gated, append-only'); }
catch (e) { console.error('[google-mailbox] mount failed:', e.message); }
/* >>> ai-agent (TASK B, owner 2026-10-27) — READ-ONLY AI research runner:
   prompt → provider (keys from the ai-keys encrypted store / env) → fixed GET-only
   research tools → report. Task ledger + usage + estimated cost via api-spend.js.
   NO live orders, NO file modification beyond its task ledger, NO shell.
   Gate 1 EMA no-repaint status is attached as evidence (best-of-best route), NEVER bypassed.
   0 Dhan calls. <<< */
try { require('./ai-agent.js').mount(app, {
  gate1: async () => {
    try {
      const r = await _stFetch('/api/best-of-best/no-repaint', 8000);
      if (!r || r.ok !== true) return { status: 'UNAVAILABLE', note: 'no-repaint route: ' + (r && r.error || 'no answer') };
      return { status: 'REPORTED', asOf: r.asOf || null, censusDay: r.censusDay || null, censusDays: r.censusDays || null, alerts1009: r.alerts1009 ?? null, aggregate: r.aggregate || null, source: r.source || null, note: 'Gate 1 evidence context only — a research answer is not a strategy PASS/FAIL' };
    } catch (_) { return { status: 'UNAVAILABLE', note: 'no-repaint route did not answer in time' }; }
  },
}); console.log('[ai-agent] mounted — GET /api/ai-agent (+ /health /task/:id), POST /api/ai-agent/{run,cancel,retry}, PAPER read-only research'); }
catch (e) { console.error('[ai-agent] mount failed:', e.message); }
const _ndHttpServer = app.listen(PORT, '0.0.0.0', async () => {
  // Connect Redis + restore today's high/low data
  await redisStore.connect();
  await _restoreFromRedis();
  await liveConnectPromise;

  console.log(`
╔══════════════════════════════════════════════════════════╗
║                                                          ║
║   ANTIGRAVITY AI BOT - SENSEX EXPIRY SYSTEM             ║
║                                                          ║
║   Listening on 0.0.0.0:${PORT}                              ║
║   ${renderBanner({ connector: CONNECTOR_NAME, tradeMode: process.env.TRADE_MODE, orderCapability: CONNECTOR_ORDER_CAPABILITY })}
║   Feed: ${live.connected ? 'connected' : 'DISCONNECTED'}
║   Max trades/day: ${process.env.MAX_TRADES_PER_DAY || 2}                                      ║
║   Redis: ${redisStore.isReady() ? "ON (high/low persisted)" : "OFF (in-memory only)"}
║   Public: ${PUBLIC_BASE}
║   Local:  http://localhost:${PORT}/dashboard.html
║   LAN:    ${(_lanAddresses().real[0] && `http://${_lanAddresses().real[0].address}:${PORT}/dashboard.html`) || 'no private IPv4 found — see /api/net/lan'}
║                                                          ║
╚══════════════════════════════════════════════════════════╝
  `);

  // Apply persisted engine-state overrides LAST (after all env-based init) so they
  // win across restarts: hedged-selling forward-test stays ON, directional autos OFF.
  try {
    if (typeof _cfgOverrides?.STRANGLE_ENGINE_ENABLED === 'boolean') strangleEngine.enabled = _cfgOverrides.STRANGLE_ENGINE_ENABLED;
    if (typeof _cfgOverrides?.GAMMA_BLAST_ENGINE_ENABLED === 'boolean') gammaBlastEngine.enabled = _cfgOverrides.GAMMA_BLAST_ENGINE_ENABLED;
    if (typeof _cfgOverrides?.BUYLOW_ENGINE_ENABLED === 'boolean') buylowEngine.enabled = _cfgOverrides.BUYLOW_ENGINE_ENABLED;
    if (typeof _cfgOverrides?.AI_AGENTS_ENABLED === 'boolean') agentsEngine.enabled = _cfgOverrides.AI_AGENTS_ENABLED;
    if (typeof _cfgOverrides?.BOUNCE_ENGINE_ENABLED === 'boolean') bounceEngine.enabled = _cfgOverrides.BOUNCE_ENGINE_ENABLED;
    if (typeof _cfgOverrides?.SENSEX_AFTERNOON_AUTO === 'boolean' && afternoonEngine?.setAutoEnabled) afternoonEngine.setAutoEnabled(_cfgOverrides.SENSEX_AFTERNOON_AUTO);
    if (typeof _cfgOverrides?.NIFTY_AFTERNOON_AUTO === 'boolean' && niftyAfternoonEngine?.setAutoEnabled) niftyAfternoonEngine.setAutoEnabled(_cfgOverrides.NIFTY_AFTERNOON_AUTO);
    // Both directions honored: AUTO ON persists across restarts too (user ask),
    // not just OFF. Trade mode is NOT persisted — every boot starts in paper
    // unless env says otherwise, so a restored AUTO ON can never re-arm LIVE.
    if (typeof _cfgOverrides?.NIFTY_DIRECTIONAL_AUTO === 'boolean' && niftyEngine?.setAutoEnabled) niftyEngine.setAutoEnabled(_cfgOverrides.NIFTY_DIRECTIONAL_AUTO);
    if (typeof _cfgOverrides?.SENSEX_DIRECTIONAL_AUTO === 'boolean' && engine?.setAutoEnabled) engine.setAutoEnabled(_cfgOverrides.SENSEX_DIRECTIONAL_AUTO);
    // H/L touch alerts: absent means ON. The default is deliberate — an alert
    // the operator asked for should not need re-enabling after every restart,
    // and turning it off is one click that persists.
    if (typeof _cfgOverrides?.HL_ALERTS_ENABLED === 'boolean') _hlAlerts.setEnabled(_cfgOverrides.HL_ALERTS_ENABLED);
    if (typeof _cfgOverrides?.LOW_SIGNAL_ENABLED === 'boolean') _lowSignal.setEnabled(_cfgOverrides.LOW_SIGNAL_ENABLED);
    console.log(`[config] engine-state applied → strangle=${strangleEngine.enabled} gammaBlast=${gammaBlastEngine.enabled} niftyAuto=${niftyEngine?.autoEnabled} sensexAuto=${engine?.autoEnabled} hlAlerts=${_hlAlerts.enabled} lowSignal=${_lowSignal.enabled}`);
  } catch (e) { console.warn('[config] engine-state apply failed:', e.message); }
});
/* news-diagram WebSocket channel (docs/220 §3.3) — optional; SSE + polling keep working if it fails */
try { require('./news-diagram.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[news-diagram] ws attach failed:', e.message); }
try { require('./outlook.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[outlook] ws attach failed:', e.message); }
try { require('./watchlist-fo.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[watchlist-fo] ws attach failed:', e.message); }

// ==================== GRACEFUL SHUTDOWN ====================
// Bug fix: previously NO exit handler existed, so on Ctrl+C / PM2 restart / SIGTERM
// the process died without flushing — losing the latest market state AND any EOD
// snapshot (which only wrote every 5 min during market hours). Now we synchronously
// persist everything before exit, so a restart never wipes the day.
let _shuttingDown = false;
function _gracefulShutdown(sig) {
  if (_shuttingDown) return;
  _shuttingDown = true;
  try { _readonlyPoolIPC?.stop(); } catch (_) {}
  _slowTrendShadow?.stop();
  try { if (_stockPaper) _stockPaper.stop(); } catch (e) { console.warn('[stock-paper] stop failed:', e.message); }
  try {
    console.log(`\n[shutdown] ${sig} received — flushing state before exit…`);
    // 1. Cancel any pending debounced write and flush market state immediately.
    if (_persistTimer) { clearTimeout(_persistTimer); _persistTimer = null; }
    _writeMarketState();
    // 2. Always snapshot EOD on shutdown (even outside market hours / mid-session),
    //    so the day's trades + P&L are never lost to a restart.
    const dayStr = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    _persistEod(dayStr, false);
    // 3. Persist ORB to Redis (best-effort, non-blocking).
    try {
      if (orbHigh && orbLow) redisStore.saveORB('SENSEX', orbHigh, orbLow).catch(() => {});
      if (niftyOrbHigh && niftyOrbLow) redisStore.saveORB('NIFTY', niftyOrbHigh, niftyOrbLow).catch(() => {});
    } catch (_) {}
    console.log('[shutdown] state flushed → market-state.json + eod-' + dayStr + '.json');
  } catch (e) {
    console.warn('[shutdown] flush error:', e.message);
  }
  // T36: clean-shutdown marker, read by the NEXT boot's boot-reasons row (lastExitHint). Never throws.
  try { require('./boot-reasons.js').markCleanShutdown(sig); } catch (e) { console.warn('[shutdown] boot-reasons marker failed:', e.message); }
  // Give Redis a brief moment to flush, then exit.
  setTimeout(() => process.exit(0), 400);
}
process.on('SIGINT',  () => _gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => _gracefulShutdown('SIGTERM'));
process.on('SIGHUP',  () => _gracefulShutdown('SIGHUP'));

module.exports = app;
