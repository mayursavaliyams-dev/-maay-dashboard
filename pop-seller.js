/**
 * POP SELLER — Antigravity Pro
 *
 * Real 100% PoP scanner using Black-Scholes delta.
 *
 * PoP for a SOLD option = 1 - |delta|
 * Far-OTM strikes (delta → 0) = PoP → 100%
 *
 * Since chain API only returns ATM±10, we GENERATE far-OTM strikes
 * and compute BS delta ourselves using spot/strike/IV/DTE.
 *
 * SAFETY: Paper-only by default. Live hard-gated.
 */

const POP_LIVE_ENABLED = process.env.POP_LIVE_ENABLED === 'true';

// ── Contract metadata: the Instrument Registry is the single source of truth ───
//
// MIGRATION C1c-3 (2026-07-09). This module previously declared:
//
//   const LOT_SIZE = { NIFTY: 75, BANKNIFTY: 35, SENSEX: 20, FINNIFTY: 65, BANKEX: 30 };
//   function lotSize(inst) { return LOT_SIZE[inst] || 75; }
//   const STEP     = { NIFTY: 50, BANKNIFTY: 100, SENSEX: 100, FINNIFTY: 50, BANKEX: 100 };
//   function strikeStep(inst) { return STEP[inst] || 50; }
//
// The broker contract master (GET /v2/option/contract, re-queried 2026-07-09) reports
// NIFTY 65, BANKNIFTY 30, SENSEX 20, FINNIFTY 60, BANKEX 30. Because every rupee figure
// this module emits is `premium × lot`, the wrong constants overstated maxProfit,
// creditCollected and realised paper P&L by +15.4% (NIFTY), +16.7% (BANKNIFTY) and
// +8.3% (FINNIFTY). The `|| 75` fallback priced ANY unknown symbol at 75 — MIDCPNIFTY,
// whose true lot is 120, would have been off by −37.5% with no warning.
//
// There is now NO fallback. An instrument the registry does not know, or that ships
// `tradingEnabled:false`, yields `null` — and every caller REFUSES rather than guesses.
// FINNIFTY / BANKEX / MIDCPNIFTY are known to the registry but disabled by default;
// enable one explicitly with `<INST>_TRADING_ENABLED=true` and it will use the
// broker-verified lot, never the old constant.
const instrumentRegistry = require('./instrument-registry.js');

/** Contract lot size, or null when the instrument is unknown/disabled. Never guesses. */
function lotSize(inst) { return instrumentRegistry.lotSize(inst); }

/** Strike interval, or null when the instrument is unknown/disabled. Never guesses. */
function strikeStep(inst) { return instrumentRegistry.step(inst); }

// ── Time to expiry ────────────────────────────────────────────────────────────
//
// MIGRATION C1c-3a (2026-07-09). This function previously read:
//
//   const targetDay = (inst === 'SENSEX' || inst === 'BANKEX') ? 2 : 4;  // Tue or Thu
//
// i.e. "NIFTY expires Thursday, SENSEX expires Tuesday". The broker contract master says
// the exact opposite: NIFTY's expiries fall on TUESDAYS (2026-07-14, -21, -28) and
// SENSEX's on THURSDAYS (2026-07-09, -16, -23, -30). The two were SWAPPED.
//
// Worse, it assumed a WEEKLY expiry for every instrument. BANKNIFTY, FINNIFTY,
// MIDCPNIFTY and BANKEX are MONTHLY-only (post-SEBI single-weekly-per-exchange), so
// their DTE was capped at 8 days when the truth was ~19. Understated T shrinks |delta|,
// which INFLATES the reported PoP — every position looked safer than it was.
//
// T feeds Black-Scholes, so this corrupted every delta, every PoP, every premium
// estimate and every iron-condor breakeven this module produced.
//
// The expiry calendar now lives in the Instrument Registry, derived from the broker's
// own expiry lists: NSE instruments expire on a Tuesday, BSE on a Thursday; weekly
// instruments take the next such weekday, monthly-only take the LAST of the month.
// Contracts stop trading at 15:30 IST.

/**
 * Time to expiry in years. null when the instrument is unknown/disabled.
 * @param {Date} [now] injectable clock — without it a test cannot compare this against the
 *                     registry without both sides reading `new Date()` at different instants.
 */
function daysToExpiry(inst, now = new Date()) { return instrumentRegistry.timeToExpiryYears(inst, now); }

// ── Black-Scholes helpers ─────────────────────────────────────────────────────
function normalCDF(x) {
  const a1=0.254829592, a2=-0.284496736, a3=1.421413741, a4=-1.453152027, a5=1.061405429, p=0.3275911;
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + p * x);
  const y = 1 - (((((a5*t+a4)*t)+a3)*t+a2)*t+a1)*t*Math.exp(-x*x);
  return 0.5 * (1 + sign * y);
}

const RISK_FREE = 0.065; // 6.5%

/**
 * Black-Scholes delta.
 *
 * MIGRATION C1c-3b (2026-07-09). The degenerate branch previously read:
 *
 *     if (T <= 0 || sigma <= 0 || S <= 0 || K <= 0) return type === 'CE' ? 1 : -1;
 *
 * which returns |delta| = 1 for EVERY option, ignoring moneyness. Since
 * PoP = (1 − |delta|) × 100, a deep-OTM call at expiry reported delta 1 → PoP 0%,
 * when the truth is delta ≈ 0 → PoP ≈ 100%. Exactly inverted, and inverted in the
 * dangerous direction only for the ITM case (a certain loser shown as a certain winner
 * would be worse, but the OTM case hid genuinely safe strikes).
 *
 * At T = 0 the option's delta IS its expiry payoff slope: a call is worth 1 unit of
 * spot exposure iff it finishes in the money. With sigma = 0 the underlying is
 * deterministic, so the same rule applies to the forward S·e^(rT). Exactly at the money
 * the slope is undefined; 0.5 is the conventional limit and the only value that keeps
 * put-call delta parity (Δcall − Δput = 1) intact.
 */
function bsDelta(S, K, T, sigma, type) {
  if (!(S > 0) || !(K > 0)) return 0;                 // nonsensical inputs → no exposure
  if (T <= 0 || sigma <= 0) {
    const fwd = T > 0 ? S * Math.exp(RISK_FREE * T) : S;   // sigma=0 ⇒ deterministic forward
    const itm = fwd > K ? 1 : fwd < K ? 0 : 0.5;           // ATM: conventional 0.5
    return type === 'CE' ? itm : itm - 1;                  // preserves Δcall − Δput = 1
  }
  const d1 = (Math.log(S/K) + (RISK_FREE + sigma*sigma/2)*T) / (sigma*Math.sqrt(T));
  return type === 'CE' ? normalCDF(d1) : normalCDF(d1) - 1;
}

/**
 * Compute real PoP% using BS delta.
 * Uses IV from chain if available, else falls back to ATM IV estimate.
 */
function realPoP(S, K, T, iv, type) {
  // iv from chain may be % string or decimal — normalize
  let sigma = Number(iv);
  if (!sigma || !isFinite(sigma) || isNaN(sigma)) sigma = 0;
  if (sigma > 5) sigma = sigma / 100; // convert % to decimal
  if (sigma <= 0) {
    // Fallback: estimate IV from moneyness (typical NIFTY: 12-18% ATM)
    const moneyness = Math.abs(K - S) / S;
    sigma = 0.14 + moneyness * 0.5; // ~14% ATM, rises for OTM
  }
  sigma = Math.max(0.05, Math.min(sigma, 2.0)); // clamp 5%–200%
  const delta = bsDelta(S, K, T, sigma, type);
  const pop = (1 - Math.abs(delta)) * 100;
  return { pop: +pop.toFixed(1), delta: +delta.toFixed(4), sigma: +(sigma*100).toFixed(1), T };
}

/**
 * Generate far-OTM strike range beyond what chain provides.
 * Returns strikes from ATM±range in step increments.
 */
function generateStrikes(spot, inst, rangePercent = 10) {
  const step = strikeStep(inst);
  if (!step) return { strikes: [], atm: null };   // C1c-3: unknown/disabled → refuse, never guess
  const atm  = Math.round(spot / step) * step;
  const lo   = Math.round(spot * (1 - rangePercent/100) / step) * step;
  const hi   = Math.round(spot * (1 + rangePercent/100) / step) * step;
  const strikes = [];
  for (let k = lo; k <= hi; k += step) strikes.push(k);
  return { strikes, atm };
}

/**
 * Scan for high-PoP sell candidates.
 * Merges chain LTP/IV data with BS-computed PoP for far-OTM strikes.
 *
 * @param {object} opts
 *   inst, spot, chainStrikes (from API), minPoP (default 90), atmIV
 */
// The smallest premium worth publishing. Below this a "candidate" is noise: the tick size is
// ₹0.05, so a ₹0.50 option is ten ticks from worthless and its bid-ask straddles its own value.
const MIN_PUBLISHABLE_PREMIUM = 0.5;

const _PROFILE_FILE = require('path').join(__dirname, 'data', 'pop-seller-profiles.json');

function _normaliseIvPct(iv) {
  const n = Number(iv);
  if (!Number.isFinite(n) || n <= 0) return null;
  return +(n > 5 ? n : n * 100).toFixed(1);
}

function buildMarketProfile({ inst='NIFTY', spot, chainStrikes=[], atmIV=null, regime=null, indicators=null, now=undefined } = {}) {
  const T = daysToExpiry(inst, now || new Date());
  const ivPct = _normaliseIvPct(atmIV);
  let ceOI = 0, peOI = 0, volume = 0;
  for (const row of chainStrikes || []) {
    ceOI += Number(row.ce?.oi || 0);
    peOI += Number(row.pe?.oi || 0);
    volume += Number(row.ce?.volume || 0) + Number(row.pe?.volume || 0);
  }
  const pcr = ceOI > 0 ? +(peOI / ceOI).toFixed(2) : null;
  const dteDays = T != null ? +(T * 365).toFixed(1) : null;
  const trend = String(indicators?.trend || indicators?.direction || 'UNKNOWN').toUpperCase();
  const regimeVerdict = String(regime?.verdict || regime || 'UNKNOWN').toUpperCase();
  const reasons = [];
  let profile = 'BALANCED_PREMIUM';
  let allowSelling = true;
  let minPoP = 82;
  let minPremium = MIN_PUBLISHABLE_PREMIUM;
  let sizeScale = 1;

  if (!lotSize(inst) || !strikeStep(inst) || T == null) {
    profile = 'STAND_DOWN';
    allowSelling = false;
    minPoP = 100;
    sizeScale = 0;
    reasons.push('instrument or expiry metadata unavailable');
  }
  if (dteDays != null && dteDays < 0.5) {
    profile = 'STAND_DOWN';
    allowSelling = false;
    reasons.push('expiry time too short');
  }
  if (regimeVerdict === 'STAND-DOWN' || regimeVerdict === 'STAND_DOWN') {
    profile = 'STAND_DOWN';
    allowSelling = false;
    minPoP = 100;
    sizeScale = 0;
    reasons.push('regime says stand down');
  } else if (!['REDUCE', 'SELL-ON', 'SELL_ON'].includes(regimeVerdict)) {
    /* T11 (docs/228 §2): an UNKNOWN regime (VIX or event risk unreadable, or no regime at
       all) used to fall through to BALANCED_PREMIUM with allowSelling true. Not knowing the
       regime is not permission to sell premium. */
    profile = 'STAND_DOWN';
    allowSelling = false;
    minPoP = 100;
    sizeScale = 0;
    reasons.push('regime UNKNOWN — VIX or event risk could not be read; no new selling');
  } else if (regimeVerdict === 'REDUCE') {
    profile = 'REDUCED_PREMIUM';
    minPoP = Math.max(minPoP, 88);
    sizeScale = Math.min(sizeScale, 0.5);
    reasons.push('regime says reduce');
  } else if (regimeVerdict === 'SELL-ON' || regimeVerdict === 'SELL_ON') {
    profile = 'SELL_PREMIUM';
    minPoP = Math.min(minPoP, 78);
    reasons.push('regime supports premium selling');
  }

  if (ivPct != null && ivPct >= 22 && allowSelling) {
    profile = profile === 'BALANCED_PREMIUM' ? 'SELL_PREMIUM' : profile;
    minPoP = Math.min(minPoP, 80);
    reasons.push(`IV ${ivPct}% is rich`);
  } else if (ivPct != null && ivPct < 12) {
    profile = profile === 'STAND_DOWN' ? profile : 'REDUCED_PREMIUM';
    minPoP = Math.max(minPoP, 90);
    sizeScale = Math.min(sizeScale, 0.5);
    reasons.push(`IV ${ivPct}% is cheap`);
  } else if (ivPct == null) {
    minPoP = Math.max(minPoP, 88);
    reasons.push('ATM IV unavailable');
  }

  if (pcr != null && (pcr < 0.55 || pcr > 1.8)) {
    profile = allowSelling ? 'REDUCED_PREMIUM' : profile;
    minPoP = Math.max(minPoP, 90);
    sizeScale = Math.min(sizeScale, 0.5);
    reasons.push(`PCR ${pcr} is extreme`);
  }
  if (trend === 'STRONG_UP' || trend === 'STRONG_DOWN' || trend === 'TRENDING') {
    profile = allowSelling ? 'REDUCED_PREMIUM' : profile;
    minPoP = Math.max(minPoP, 90);
    sizeScale = Math.min(sizeScale, 0.5);
    reasons.push(`market trend ${trend} increases short-premium risk`);
  }
  if (!chainStrikes.length) {
    profile = allowSelling ? 'DATA_WEAK' : profile;
    minPoP = Math.max(minPoP, 92);
    sizeScale = Math.min(sizeScale, 0.25);
    reasons.push('option chain unavailable');
  }

  return {
    inst: String(inst || 'NIFTY').toUpperCase(),
    profile,
    allowSelling,
    minPoP,
    minPremium,
    sizeScale,
    conditions: { spot: Number(spot) || null, atmIV: ivPct, dteDays, pcr, ceOI, peOI, volume, regime: regimeVerdict, trend },
    reasons: reasons.length ? reasons : ['balanced market profile'],
    generatedAt: new Date().toISOString(),
    paperOnly: true,
  };
}

function saveMarketProfile(profile) {
  const safe = require('./safe-write.js');
  const doc = safe.readJsonSync(_PROFILE_FILE, { fallback: { version: 1, profiles: {} }, onRecover: () => {} });
  if (!doc.profiles || typeof doc.profiles !== 'object') doc.profiles = {};
  const inst = String(profile?.inst || 'NIFTY').toUpperCase();
  const hist = Array.isArray(doc.profiles[inst]) ? doc.profiles[inst] : [];
  hist.push(profile);
  doc.profiles[inst] = hist.slice(-100);
  doc.updatedAt = new Date().toISOString();
  safe.writeJsonSync(_PROFILE_FILE, doc, { pretty: true, backup: true });
  return profile;
}

function loadMarketProfiles(inst = null) {
  const safe = require('./safe-write.js');
  const doc = safe.readJsonSync(_PROFILE_FILE, { fallback: { version: 1, profiles: {} }, onRecover: () => {} });
  if (!inst) return doc;
  return { version: doc.version || 1, profiles: { [String(inst).toUpperCase()]: doc.profiles?.[String(inst).toUpperCase()] || [] }, updatedAt: doc.updatedAt || null };
}

/**
 * @param {Date} [now] - INJECT THE CLOCK. Without this, every caller and every test is at the
 *   mercy of the wall clock: `T` feeds Black-Scholes, so a suite that passes at 23:59 IST can
 *   fail at 00:01 when the expiry moves a day closer. That is exactly what happened.
 */
function scanPoP({ inst='NIFTY', spot, chainStrikes=[], minPoP=90, maxResults=30, atmIV=null, now=undefined, marketProfile=null }) {
  if (marketProfile && marketProfile.allowSelling === false) return [];
  const effectiveMinPoP = marketProfile ? Math.max(Number(minPoP) || 0, Number(marketProfile.minPoP) || 0) : minPoP;
  const effectiveMinPremium = marketProfile ? Math.max(MIN_PUBLISHABLE_PREMIUM, Number(marketProfile.minPremium) || 0) : MIN_PUBLISHABLE_PREMIUM;
  const T    = daysToExpiry(inst, now || new Date());
  const lot  = lotSize(inst);
  const step = strikeStep(inst);
  // C1c-3: an unknown or trading-disabled instrument has no verified contract size.
  // Emitting `premium × 75` for it would be a fabricated rupee figure. Return nothing.
  if (!lot || !step) return [];
  const atm  = Math.round(spot / step) * step;

  // Build IV map from chain (strike → {ceIV, peIV})
  const ivMap = {};
  let sumIV = 0, ivCount = 0;
  for (const row of chainStrikes) {
    const k = Number(row.strike);
    const ceIV = Number(row.ce?.iv) || 0;
    const peIV = Number(row.pe?.iv) || 0;
    ivMap[k] = { ceIV, peIV };
    if (ceIV > 0 && ceIV < 200) { sumIV += ceIV > 5 ? ceIV/100 : ceIV; ivCount++; }
    if (peIV > 0 && peIV < 200) { sumIV += peIV > 5 ? peIV/100 : peIV; ivCount++; }
  }
  // ATM IV estimate
  const estimatedATMIV = atmIV || (ivCount > 0 ? sumIV/ivCount : 0.14);

  // Build LTP map
  const ltpMap = {};
  for (const row of chainStrikes) {
    ltpMap[Number(row.strike)] = { ceLtp: Number(row.ce?.ltp)||0, peLtp: Number(row.pe?.ltp)||0 };
  }

  // Generate strike range ±8% to include near-ATM high-premium strikes
  const { strikes: allStrikes } = generateStrikes(spot, inst, 8);
  const out = [];

  for (const K of allStrikes) {
    const ivData = ivMap[K] || {};
    const ltpData = ltpMap[K] || {};

    // SELL CALL — OTM when K > spot
    if (K > spot) {
      const iv = ivData.ceIV || estimatedATMIV;
      const { pop, delta, sigma } = realPoP(spot, K, T, iv, 'CE');
      if (pop >= effectiveMinPoP) {
        const ltp = ltpData.ceLtp || estimatePremium(spot, K, T, sigma/100, 'CE');
        // Filter the PUBLISHED premium, not the raw one. `ltp = 0.504` passed the raw filter and
        // was then published as `0.50` — a candidate that violated the very rule that admitted it.
        if (+ltp.toFixed(2) > effectiveMinPremium) {
          out.push({
            side:'SELL_CE', strike:K, type:'CE',
            premium: +ltp.toFixed(2),
            pop, delta, iv: +(sigma).toFixed(1),
            dte: +(T*365).toFixed(1),
            distance: +(K-spot).toFixed(0),
            distancePct: +(((K-spot)/spot)*100).toFixed(2),
            maxProfit: +(ltp*lot).toFixed(0),
            breakeven: +(K+ltp).toFixed(2),
            lot, fromChain: !!ltpData.ceLtp,
            marketProfile: marketProfile ? marketProfile.profile : null,
            profileMinPoP: marketProfile ? effectiveMinPoP : null,
            sizeScale: marketProfile ? marketProfile.sizeScale : null,
          });
        }
      }
    }

    // SELL PUT — OTM when K < spot
    if (K < spot) {
      const iv = ivData.peIV || estimatedATMIV;
      const { pop, delta, sigma } = realPoP(spot, K, T, iv, 'PE');
      if (pop >= effectiveMinPoP) {
        const ltp = ltpData.peLtp || estimatePremium(spot, K, T, sigma/100, 'PE');
        if (+ltp.toFixed(2) > effectiveMinPremium) {   // see the CE branch: publish what you filtered
          out.push({
            side:'SELL_PE', strike:K, type:'PE',
            premium: +ltp.toFixed(2),
            pop, delta: +Math.abs(delta).toFixed(4), iv: +(sigma).toFixed(1),
            dte: +(T*365).toFixed(1),
            distance: +(spot-K).toFixed(0),
            distancePct: +(((spot-K)/spot)*100).toFixed(2),
            maxProfit: +(ltp*lot).toFixed(0),
            breakeven: +(K-ltp).toFixed(2),
            lot, fromChain: !!ltpData.peLtp,
            marketProfile: marketProfile ? marketProfile.profile : null,
            profileMinPoP: marketProfile ? effectiveMinPoP : null,
            sizeScale: marketProfile ? marketProfile.sizeScale : null,
          });
        }
      }
    }
  }

  // Sort: highest PoP first, then nearest strike (most premium)
  out.sort((a,b) => b.pop - a.pop || a.distance - b.distance);
  return out.slice(0, maxResults);
}

/**
 * Estimate BS option premium when LTP not available from chain.
 */
function estimatePremium(S, K, T, sigma, type) {
  if (T <= 0 || sigma <= 0) return 0;
  const r = 0.065;
  const d1 = (Math.log(S/K) + (r+sigma*sigma/2)*T) / (sigma*Math.sqrt(T));
  const d2 = d1 - sigma*Math.sqrt(T);
  const disc = Math.exp(-r*T);
  if (type === 'CE') return Math.max(0, S*normalCDF(d1) - K*disc*normalCDF(d2));
  return Math.max(0, K*disc*normalCDF(-d2) - S*normalCDF(-d1));
}

/**
 * Build Iron Condor from best equidistant CE+PE candidates.
 */
function buildIronCondor({ inst, spot, chainStrikes, minPoP=90, atmIV=null, now=undefined, marketProfile=null }) {
  const lot = lotSize(inst);
  if (!lot) return null;                          // C1c-3: unknown/disabled → refuse, never guess

  const cands = scanPoP({ inst, spot, chainStrikes, minPoP, maxResults:60, atmIV, now, marketProfile });
  // Prefer nearest OTM on each side (most premium, still high PoP)
  const bestCE = cands.filter(c=>c.side==='SELL_CE').sort((a,b)=>a.distance-b.distance)[0];
  const bestPE = cands.filter(c=>c.side==='SELL_PE').sort((a,b)=>a.distance-b.distance)[0];
  if (!bestCE || !bestPE) return null;

  const credit = +(bestCE.premium + bestPE.premium).toFixed(2);
  const combPoP = +((bestCE.pop/100)*(bestPE.pop/100)*100).toFixed(1);
  const T      = daysToExpiry(inst);

  return {
    inst, spot,
    legs:[
      { action:'SELL', type:'CE', strike:bestCE.strike, premium:bestCE.premium, pop:bestCE.pop, delta:bestCE.delta },
      { action:'SELL', type:'PE', strike:bestPE.strike, premium:bestPE.premium, pop:bestPE.pop, delta:bestPE.delta }
    ],
    /* What this actually is. The function is named buildIronCondor and returns
       two SHORT legs with no protective wings — the mislabel is already recorded
       in this module's health verdict, on pop.html and in pop-seller.test.js
       (D6). What was missing is that none of it reached the DATA: a position
       opened from here landed in the ledger with nothing saying the loss is
       uncapped. A warning that lives only on a screen does not survive into the
       record, and the record is what anyone reads afterwards.

       backtest-report.js defines IRON_CONDOR as "short strangle + protective
       wings, max loss = wing width − net credit". This has no wings, so there is
       no wing width and maxLoss is null — not a large number, not zero. */
    structureType: 'SHORT_STRANGLE',
    definedRisk: false,
    maxLoss: null,
    riskNote: 'Two uncovered short legs, no wings. Loss is not capped and maxLoss is unknowable, not large.',
    credit, maxProfit: +(credit*lot).toFixed(0),
    combinedPoP: combPoP,
    marketProfile: marketProfile ? marketProfile.profile : null,
    sizeScale: marketProfile ? marketProfile.sizeScale : null,
    profileReason: marketProfile ? marketProfile.reasons : null,
    upperBreakeven: +(bestCE.strike + credit).toFixed(2),
    lowerBreakeven: +(bestPE.strike - credit).toFixed(2),
    daysToExpiry: +(T*365).toFixed(1),
    lot
  };
}

/**
 * Payoff curve for a set of legs.
 */
function payoffCurve(legs, spot, lot, points=41) {
  // C1c-3: server.js:4170 passes `popSeller.lotSize(inst)` straight in. That is now null
  // for an unknown/disabled instrument. Multiplying by null would silently yield a
  // flat zero payoff curve — a plausible-looking lie. Return nothing instead.
  const L = Number(lot);
  if (!Number.isFinite(L) || L <= 0) return [];
  lot = L;
  const lo=spot*0.96, hi=spot*1.04, step=(hi-lo)/(points-1);
  return Array.from({length:points}, (_,i) => {
    const px = lo+step*i;
    const pnl = legs.reduce((s,leg) => {
      const sign = leg.action==='SELL' ? 1 : -1;
      const intr = leg.type==='CE' ? Math.max(0,px-leg.strike) : Math.max(0,leg.strike-px);
      return s + sign*(leg.premium-intr);
    }, 0);
    return { spot:+px.toFixed(2), pnl:+(pnl*lot).toFixed(0) };
  });
}

// ── Paper position book ───────────────────────────────────────────────────────
//
// MIGRATION C3 / P2 (2026-07-09). This book was module-global MEMORY ONLY — every
// restart erased all open paper positions, and no portfolio engine could ever see
// them (the "sixth book" finding). It now persists through safe-write with the same
// contract as every other ledger: atomic + .bak, recover on corruption, and if the
// file is unrecoverable REFUSE to save so the corrupt bytes survive for forensics.
/* POP_BOOK_FILE lets a test point the ledger somewhere disposable.
 *
 * Added 2026-09-02 after the new safety tests were found writing into the real
 * paper book — they opened, closed and unwound positions in data/pop-book.json,
 * leaving test rows in the operator's ledger. A test that has to touch the
 * production ledger to run is a test nobody will want to run. */
const _BOOK_FILE = process.env.POP_BOOK_FILE || require('path').join(__dirname, 'data', 'pop-book.json');
const _safeWrite = require('./safe-write.js');
let _book = [];
let _idSeq = 1;
let _bookCorrupt = false;
/* T130 (A17): the shared paper risk gate (paper-gate.js, docs/244). Set by server.js only — a test or tool that does
   not set it keeps the old behaviour. A multi-leg structure is ONE trade: its first leg takes the gate slot, the other
   legs share the slot id; the slot is freed when the structure's last OPEN leg closes (P&L = the legs' sum). */
let _paperGate = null;
function setPaperGate(g) { _paperGate = g || null; return !!_paperGate; }
/** open gate ids (for the gate's leak sweep) */
function openGateIds() { return [...new Set(_book.filter((p) => p.status === 'OPEN' && p.gateId).map((p) => p.gateId))]; }
function _gateExitIfDone(gateId, reason) {
  if (!_paperGate || !gateId) return;
  const rows = _book.filter((p) => p.gateId === gateId);
  if (rows.some((p) => p.status === 'OPEN')) return;
  const closed = rows.filter((p) => p.status === 'CLOSED');
  const pnl = closed.length && closed.every((p) => Number.isFinite(Number(p.pnl))) ? closed.reduce((a, p) => a + Number(p.pnl), 0) : null;
  _paperGate.exit({ engine: 'pop-seller', id: gateId, pnl, reason });
}

(function _loadBook() {
  try {
    const s = _safeWrite.readJsonSync(_BOOK_FILE, {
      fallback: { book: [], idSeq: 1 },
      onRecover: (reason, bak) => console.warn(`[pop-seller] book was corrupt (${reason}); recovered from ${bak}.`),
    });
    _book = Array.isArray(s.book) ? s.book : [];
    _idSeq = Number.isFinite(s.idSeq) && s.idSeq > 0 ? s.idSeq : (_book.reduce((m, p) => Math.max(m, p.id || 0), 0) + 1);
  } catch (e) {
    _bookCorrupt = true;
    console.error(`[pop-seller] BOOK UNRECOVERABLE: ${e.message}`);
    console.error('[pop-seller] Saving is DISABLED for the book. The file is untouched.');
  }
})();

// How much history the book keeps. Closed positions are an audit trail, not state; open ones
// ARE state and are never subject to a cap.
const BOOK_CLOSED_CAP = 2000;

/**
 * Bound the book WITHOUT ever dropping an open position.
 *
 * THE BUG THIS REPLACES — found while writing the memory-leak test, and worse than the leak:
 *   `_saveBook()` wrote `_book.slice(-2000)`. That is the last 2,000 entries by INSERTION order.
 *   A position opened on Monday and still open sits at the FRONT of the array. After 2,000 later
 *   round-trips it fell outside the window and was **silently dropped from disk**. On the next
 *   restart the live position simply did not exist. A cap designed to protect the file was
 *   quietly deleting the only rows that could not be reconstructed.
 *
 * Open positions are kept unconditionally. Only closed rows are trimmed, oldest first.
 */
function _bounded(book) {
  const open = book.filter((p) => p.status === 'OPEN');
  const closed = book.filter((p) => p.status !== 'OPEN');
  if (closed.length <= BOOK_CLOSED_CAP) return book;
  const kept = closed.slice(-BOOK_CLOSED_CAP);
  return [...kept, ...open].sort((a, b) => (a.id || 0) - (b.id || 0));
}

function _saveBook() {
  if (_bookCorrupt) return;   // never write over a book we could not read
  _book = _bounded(_book);    // the in-memory book is bounded too: it used to grow forever
  try { _safeWrite.writeJsonSync(_BOOK_FILE, { book: _book, idSeq: _idSeq }, { backup: true }); }
  catch (e) { console.error(`[pop-seller] book save failed: ${e.message}`); }
}

/* The stored width of `autoKey`. It used to be sliced to 200 silently, which was
 * harmless while nothing read the key back. Once the key decides whether a
 * structure is a duplicate, two different alerts that agree for 200 characters
 * become the same structure — so an over-long key is refused instead of trimmed. */
const AUTOKEY_MAX = 200;

/** Open positions carrying this autoKey. The empty array means "looked, none open". */
function openByAutoKey(autoKey) {
  if (!autoKey) return [];
  const k = String(autoKey);
  return _book.filter((p) => p.status === 'OPEN' && p.autoKey === k);
}

/**
 * Everything sellPoP() would refuse, decided WITHOUT opening anything.
 *
 * This exists because the auto route opens a multi-leg structure one leg at a
 * time. Discovering on leg 2 that the trade is impossible used to leave leg 1
 * open while the caller was told BLOCKED — a naked short created by a response
 * that said nothing had happened. Every leg is now checked before any leg opens.
 *
 * @returns {{ok:true, lot:number}|{ok:false, reason:string}}
 */
function validateSell({ inst, premium, lot, tradeMode = 'paper', confirmLive = false, autoKey = null }) {
  if (tradeMode === 'live' && (!POP_LIVE_ENABLED || !confirmLive)) {
    return { ok: false, reason: 'LIVE blocked — POP_LIVE_ENABLED=true + confirmLive required.' };
  }
  if (autoKey != null && String(autoKey).length > AUTOKEY_MAX) {
    return { ok: false, reason: `autoKey is longer than ${AUTOKEY_MAX} characters. It is refused rather than truncated: two alerts that agree for ${AUTOKEY_MAX} characters would become one structure.` };
  }
  const resolvedLot = Number(lot) > 0 ? Number(lot) : lotSize(inst);
  if (!resolvedLot) {
    return { ok: false, reason: `No verified contract size for ${inst}. The Instrument Registry does not know it, or it ships tradingEnabled:false. Set ${String(inst||'').toUpperCase()}_TRADING_ENABLED=true to opt in — the registry will supply the broker-verified lot.` };
  }
  if (!(Number(premium) > 0)) {
    return { ok: false, reason: `premium must be a positive number, got ${JSON.stringify(premium)}. A zero premium collects no credit and would price every later P&L off it.` };
  }
  return { ok: true, lot: resolvedLot };
}

/**
 * Mark every OPEN row of a structure as UNWOUND.
 *
 * Rows are marked, never removed. A position that should not have been opened
 * still happened, and a ledger that deletes its mistakes cannot be audited —
 * the same rule the rest of this file follows about not fabricating a book.
 */
function unwindStructure(structureId, reason = 'unwound') {
  if (!structureId) return { ok: false, reason: 'no structureId' };
  const hit = _book.filter((p) => p.status === 'OPEN' && p.structureId === structureId);
  for (const p of hit) {
    p.status = 'UNWOUND';
    p.unwoundAt = new Date().toISOString();
    p.unwindReason = String(reason).slice(0, 200);
  }
  if (hit.length) _saveBook();
  for (const gid of new Set(hit.map((p) => p.gateId).filter(Boolean))) _gateExitIfDone(gid, 'UNWOUND');
  return { ok: true, unwound: hit.length, ids: hit.map((p) => p.id) };
}

function sellPoP({ inst, side, strike, type, premium, lot, pop, tradeMode='paper', confirmLive=false, source=null, auto=false, autoKey=null,
                   structureId=null, legIndex=null, legCount=null, allowDuplicateAutoKey=false, definedRisk=null }) {
  const wantLive = tradeMode === 'live';
  /* One rule, one place. These checks used to be written out here and again in
     validateSell(), and the two had already drifted: validateSell refused a zero
     premium and sellPoP did not, so the route was safe and a direct call was
     not. A rule kept in two copies is a rule that disagrees with itself. */
  const check = validateSell({ inst, premium, lot, tradeMode, confirmLive, autoKey });
  if (!check.ok) {
    return { ok:false, reason: wantLive && !POP_LIVE_ENABLED
      ? 'LIVE blocked — POP_LIVE_ENABLED=true + confirmLive required. (IC backtest 0/26 wins — validate paper first.)'
      : check.reason };
  }
  // C1c-3: the contract size is resolved before anything opens. `creditCollected`
  // and the eventual `pnl` are both `× lot`, so an unverified lot fabricates every
  // rupee figure on this position for the rest of its life.
  const resolvedLot = check.lot;
  /* An autoKey with an open position under it is the same structure arriving
     twice. The route already skips while ANY position is open for the
     instrument, which catches the common case; this catches the ones it does
     not — a re-fired alert after the first structure closed, and two requests
     that both read an empty book. `allowDuplicateAutoKey` exists so the legs of
     ONE structure can share a key, which is the whole point of the key. */
  if (autoKey && !allowDuplicateAutoKey) {
    const already = openByAutoKey(autoKey);
    if (already.length) {
      return { ok:false, code:'DUPLICATE', reason:`autoKey ${autoKey} already has ${already.length} open position(s): ids ${already.map(p=>p.id).join(', ')}`, existing: already.map(p=>p.id) };
    }
  }
  if (autoKey != null && String(autoKey).length > AUTOKEY_MAX) {
    return { ok:false, reason:`autoKey is longer than ${AUTOKEY_MAX} characters and is refused rather than truncated.` };
  }
  let gateId = null;
  if (_paperGate && !wantLive) {
    const sid = structureId ? String(structureId).slice(0, 64) : null;
    const sib = sid ? _book.find((p) => p.status === 'OPEN' && p.structureId === sid && p.gateId) : null;
    if (sib) gateId = sib.gateId;
    else {
      const g = _paperGate.tryEnter({ engine: 'pop-seller', symbol: String(inst || '').toUpperCase(), key: sid || autoKey || `${inst}|${side}|${strike}` });
      if (!g.allow) return { ok:false, code:'RISK_GATE', reason:`risk gate: ${g.reasons.join('; ')}`, reasons: g.reasons };
      gateId = g.id;
    }
  }
  const pos = {
    id: _idSeq++, inst, side, strike, type,
    premium: +Number(premium).toFixed(2),
    lot: resolvedLot,
    pop: pop != null ? +Number(pop).toFixed(1) : null,
    creditCollected: +(Number(premium)*resolvedLot).toFixed(0),
    lotSource: Number(lot) > 0 ? 'caller-supplied' : 'instrument-registry',
    openAt: new Date().toISOString(),
    mode: wantLive ? 'LIVE' : 'PAPER',
    status: 'OPEN'
  };
  if (source) pos.source = String(source).slice(0, 48);
  if (auto) pos.auto = true;
  if (autoKey) pos.autoKey = String(autoKey);
  /* Which structure this leg belongs to, and where in it. Without these a
     two-leg strangle is two unrelated rows and a half-open structure is
     invisible — you would have to count rows per autoKey to notice. */
  if (structureId) pos.structureId = String(structureId).slice(0, 64);
  /* Carried into the row, not just shown on a page. `definedRisk === false` is
     an uncovered short: the loss is not capped. It is recorded explicitly
     rather than inferred from `side`, because inferring it later means every
     reader has to re-derive it and one of them will get it wrong. */
  if (definedRisk === false || definedRisk === true) {
    pos.definedRisk = definedRisk;
    if (definedRisk === false) pos.riskNote = 'uncovered short — loss is not capped';
  }
  if (Number.isInteger(legIndex)) pos.legIndex = legIndex;
  if (Number.isInteger(legCount)) pos.legCount = legCount;
  if (gateId) pos.gateId = gateId;
  _book.push(pos);
  _saveBook();
  return { ok:true, position:pos };
}

function closePoP(id, exitPremium=0) {
  const pos = _book.find(p=>p.id===Number(id)&&p.status==='OPEN');
  if (!pos) return { ok:false, reason:'not found / already closed' };
  pos.status = 'CLOSED';
  pos.exitPremium = +Number(exitPremium).toFixed(2);
  pos.exitAt = new Date().toISOString();
  pos.pnl = +((pos.premium - pos.exitPremium)*pos.lot).toFixed(0);
  _saveBook();
  if (pos.gateId) _gateExitIfDone(pos.gateId, 'CLOSED');
  else if (_paperGate && pos.mode !== 'LIVE') _paperGate.exit({ engine: 'pop-seller', id: null, pnl: pos.pnl, reason: 'CLOSED (pre-limits position)' });
  return { ok:true, position:pos };
}

function getBook() { return _book.map(p=>({...p})); }

// How many closed rows a status poll carries. Measured: after 5,000 paper round-trips in one
// process, `popStatus()` returned a 1.4 MB JSON containing 5,002 positions — of which exactly
// ONE was open. A dashboard timer polls this endpoint. The response grew without bound while
// the information in it did not.
const STATUS_CLOSED_ROWS = 200;

function popStatus() {
  const open   = _book.filter(p=>p.status==='OPEN');
  const closed = _book.filter(p=>p.status!=='OPEN');
  return {
    liveEnabled: POP_LIVE_ENABLED,
    bookCorrupt: _bookCorrupt,
    openPositions: open.length,
    totalCredit: open.reduce((s,p)=>s+(p.creditCollected||0),0),
    // Every open position, always — they are state. Plus a bounded tail of closed rows, which
    // are an audit trail. `closedTotal` says what was left out, so a truncated view never
    // masquerades as a complete one.
    closedTotal: closed.length,
    closedShown: Math.min(closed.length, STATUS_CLOSED_ROWS),
    book: [...closed.slice(-STATUS_CLOSED_ROWS), ...open]
      .sort((a,b)=>(a.id||0)-(b.id||0))
      .map(p=>({...p})),
  };
}

const ENGINE_ID = 'pop-seller';
const ENGINE_VERSION = '0.1.0';

/**
 * verdict() — the AI Architecture Rule surface (ratified 2026-07-09).
 *
 * ADDITIVE. `scanPoP()` and every existing caller are untouched. This method exists
 * beside them, not instead of them, and it is the ONLY surface the future Meta
 * Decision Engine may read.
 *
 * WHY THIS ENGINE ABSTAINS TODAY, AND WILL KEEP ABSTAINING
 *
 *   1. The rule states: no probabilities may be published until a calibrated Meta
 *      Decision exists. This engine's entire output IS a probability. So the verdict
 *      surface carries no PoP at all — not in `score`, not in `evidence`.
 *   2. `reliability` must be MEASURED out-of-sample. It never has been. A null
 *      reliability means weight 0, which means veto-only, which means an `ok` verdict
 *      would buy nothing and risk something.
 *   3. This engine has already been measurably wrong in the direction that makes a
 *      position look SAFER: before commit 6e9380a it reported BANKNIFTY at 5% OTM as
 *      100.0% PoP when the truth was 91.8%, because the expiry weekdays were swapped.
 *      That is the strongest argument for the rule, not against it.
 *
 * `reliability` is INJECTED, never self-reported. An engine grading its own homework
 * is how `reliability: 0.95` appears next to a number nobody ever checked. When a
 * measured value is supplied, the caller may re-read this method; until then it abstains.
 *
 * @param {object} [opts]
 * @param {number|null} [opts.reliability] - measured out-of-sample; null ⇒ abstain
 * @param {string} [opts.computedAt]       - ISO-8601, injected (this module reads no clock here)
 */
function verdict(opts = {}) {
  const V = require('./engine-verdict.js');
  const reliability = opts.reliability != null ? opts.reliability : null;

  const limitations = [
    'PoP = 1 - |Black-Scholes delta|, which is the risk-neutral probability of finishing OTM, ' +
      'not the real-world probability. The two differ by the volatility risk premium — the very ' +
      'edge this engine exists to harvest.',
    'PoP is the probability of expiring OTM. It is NOT the probability of never being breached ' +
      'intraday, which is materially lower. A stop is hit on the path, not at expiry.',
    'combinedPoP = popCE x popPE assumes the two breaches are independent. Spot cannot pierce both ' +
      'sides, so combined PoP is understated.',
    'buildIronCondor() returns two short legs and no wings: unbounded loss, and no maxLoss field, ' +
      'under a name that promises defined risk.',
    'closePoP() applies no transaction charges, while three other engines use charges.js.',
    'When the chain supplies no IV, realPoP() SYNTHESISES one from moneyness (0.14 + 0.5 x |K-S|/S). ' +
      'That number was never observed in any market.',
  ];

  const missingEvidence = [
    { input: 'out-of-sample outcome labels', reason: '41 labelled outcomes exist platform-wide; ~200 are needed to calibrate' },
    { input: 'risk-engine', reason: 'module absent — no portfolio-level exposure check exists' },
    { input: 'realised-vs-implied volatility series', reason: 'no daily NAV or RV series is captured' },
  ];

  const assumptions = {
    r: RISK_FREE,
    q: 0,
    terminalDistribution: 'lognormal',
    iv_when_chain_is_silent: 'SYNTHESISED from moneyness — not observed',
    oi_unit: 'UNVERIFIED',
  };

  if (reliability == null) {
    return V.abstain(ENGINE_ID, ENGINE_VERSION,
      'reliability has never been measured out-of-sample; and the AI Architecture Rule forbids ' +
      'publishing a probability until a calibrated Meta Decision Engine exists. This engine ' +
      'produces nothing but probabilities, so it publishes nothing.',
      { limitations, missingEvidence, assumptions, computedAt: opts.computedAt || null });
  }

  // Reachable only once reliability is a MEASURED number. Even then this engine holds no
  // directional view — it sells premium in both directions — so `score` stays null rather
  // than being coerced onto a -1..+1 direction axis it does not live on. null, never 0.
  return V.build({
    engine: ENGINE_ID, engineVersion: ENGINE_VERSION,
    status: 'ok',
    score: null,
    confidence: null,
    reliability,
    sampleSize: opts.sampleSize != null ? opts.sampleSize : null,
    limitations, missingEvidence, assumptions,
    computedAt: opts.computedAt || null,
  });
}

// ── API RULE (ratified 2026-07-09) ──────────────────────────────────────────
// The engine core above stays pure and knows nothing of HTTP. The eleven surfaces live
// in the SERVICE ADAPTER, built from a description. An engine is not a service.
//
// The health evidence is deliberately narrow. `bookCorrupt` is a fact this module owns and
// can prove. Broker connectivity, data freshness and expiry-day state are NOT reported here,
// because this module cannot observe them — and a health check that reports 'ok' for a thing
// it never checked is the most expensive kind of green light.
const _svc = require('./module-contract.js').defineModule({
  name: 'pop-seller',
  version: ENGINE_VERSION,
  // This module is re-required with a busted cache by its own test suite to get a fresh book.
  // Without `replace`, the registry would keep an adapter closed over the DISCARDED instance
  // and report its health and metrics — a green light from a corpse.
  replace: true,
  checks: () => {
    const { HEALTH } = require('./module-contract.js');
    const open = _book.filter((p) => p.status === 'OPEN').length;
    return [
      { name: 'book',
        status: _bookCorrupt ? HEALTH.DOWN : HEALTH.OK,
        detail: _bookCorrupt ? 'data/pop-book.json unrecoverable — saving is refused so the bytes survive'
                             : `${open} open position(s) restored` },
      { name: 'reliability',
        status: HEALTH.UNKNOWN,
        detail: 'never measured out-of-sample; verdict() abstains. This is UNKNOWN, not ok — ' +
                'the module works, but nobody has ever checked whether it is right' },
    ];
  },
  metrics: () => ({
    open_positions: _book.filter((p) => p.status === 'OPEN').length,
    book_size: _book.length,
    book_corrupt: _bookCorrupt ? 1 : 0,
    credit_collected: _book.filter((p) => p.status === 'OPEN')
      .reduce((s, p) => s + (p.creditCollected || 0), 0),
  }),
  config: () => ({
    POP_LIVE_ENABLED,                 // false; live is hard-gated
    RISK_FREE,
    engineVersion: ENGINE_VERSION,
  }),
  channels: [{ name: 'book', description: 'open paper positions, on change' }],
  onShutdown: () => { _saveBook(); },   // the book is already atomic; this flushes on SIGTERM
});

module.exports = {
  scanPoP, buildIronCondor, payoffCurve,
  sellPoP, closePoP, getBook, popStatus,
  validateSell, openByAutoKey, unwindStructure, AUTOKEY_MAX,
  setPaperGate, openGateIds,
  /* The ledger path this module actually resolved. Exported so a test can ASK
     instead of assuming — a test that hardcoded data/pop-book.json is what
     deleted the operator's live book on 2026-09-02. */
  bookFile: () => _BOOK_FILE,
  lotSize, popFromDelta: (d) => +(1-Math.abs(Number(d)||0))*100,
  daysToExpiry, realPoP, bsDelta,
  buildMarketProfile, saveMarketProfile, loadMarketProfiles,
  verdict,
  service: _svc,
  // Exported as a testable seam. The rule that bounds the book is the rule that must never
  // evict an open position, so it is a pure function with its own tests rather than three
  // lines hidden inside _saveBook() where nothing could reach them.
  _bounded,
};
