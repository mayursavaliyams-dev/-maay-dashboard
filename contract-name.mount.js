'use strict';
/**
 * contract-name.mount.js — the owner's contract name on every /api JSON answer (docs/252).
 *
 *   installJsonHook(app)  BEFORE any route: wraps res.json for /api/* so every contract-like row
 *                         (CE/PE/FUT + strike + underlying, or a Dhan derivative securityId) gets
 *                         underlying, expiryDate, optionType, strike, contractName, securityId.
 *                         Additive only: an existing underlying / optionType / strike / securityId is
 *                         kept; contractName + expiryDate are the owner's fields and always set.
 *                         Copy-on-write (T174): the route's own object is never changed.
 *                         A hook error is logged (rate-limited) and the body goes out unchanged.
 *   mount(app)            GET /api/contract-name/status · GET /api/contract-name?underlying=&expiry=&type=&strike=
 *                         | ?securityId=  (one name, for reports / tools / S2)
 */
const CN = require('./contract-name');

let _hookErrors = 0;
let _lastHookError = null;

function installJsonHook(app) {
  app.use('/api', (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      let out = body;
      if (body && typeof body === 'object') {
        // copy-on-write (T174): never write into the route's own object — it may be a live ledger row
        try { out = CN.enrich(body, { path: req.path, copy: true }).body; }
        catch (e) {
          out = body;
          _hookErrors++;
          _lastHookError = `${new Date().toISOString()} ${req.path}: ${e.message}`;
          if (_hookErrors <= 5 || _hookErrors % 100 === 0) console.warn(`[contract-name] enrich failed (#${_hookErrors}) on ${req.path}: ${e.message} — body sent unchanged`);
        }
      }
      return send(out);
    };
    next();
  });
}

function mount(app) {
  // load the master now (≈0.4 s, ≈36 MB) instead of on the first /api answer
  const t0 = Date.now();
  CN.enablePersistence();   // only the bot writes data/contract-names/expiries.json (Dhan expiry lists + master expiries)
  CN.resolveContract({ securityId: '-' });
  const st = CN.status();
  console.log(`[contract-name] master ${st.master.rows || 0} derivative rows, ${st.master.underlyings || 0} underlyings in ${Date.now() - t0} ms; recorded expiries ${st.recordedExpiries.dates}`);

  app.get('/api/contract-name/status', (req, res) => {
    res.json({ ...CN.status(), hookErrors: _hookErrors, lastHookError: _lastHookError });
  });

  app.get('/api/contract-name', (req, res) => {
    const q = req.query || {};
    const r = q.securityId
      ? CN.resolveContract({ securityId: q.securityId, exchange: q.exchange, underlying: q.underlying })
      : CN.resolveContract({ underlying: q.underlying, expiry: q.expiry, optionType: q.type || q.optionType, strike: q.strike });
    res.json({ ok: r.contractName !== CN.DASH, ...r });
  });
}

module.exports = { installJsonHook, mount };
