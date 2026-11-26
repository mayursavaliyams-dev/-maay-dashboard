'use strict';
/**
 * ema-scanner/options — Step 4: from an ELIGIBLE card to one option contract, with
 * paper sizing. Nothing here places an order; there is no order code on this path.
 *
 * WHERE EVERY NUMBER COMES FROM (D4, D7, D9)
 *
 *   expiry / strike / securityId   Dhan's contract master (dhan-history.expiries /
 *                                  strikes / resolveOption). Never a computed date or
 *                                  strike — a listed contract or nothing.
 *   lot                            stocks: NSE's lot file (nse-sources.lotOf) checked
 *                                  against Dhan's master lot; they must agree or the
 *                                  lot is "—" with the reason. Indices: the broker-
 *                                  verified instrument registry.
 *   bid / ask / ltp / volume / OI  one Dhan quote of THAT contract (quoteBatch on
 *                                  NSE_FNO), read at the moment of the pick.
 *   IV                             the bot's own chain sweep, with its age; older than
 *                                  option.ivMaxAgeMin → null. No BSM fallback is
 *                                  invented here.
 *
 *   Missing bid or ask → status NO_DATA. A paper entry needs the ask; an ask that
 *   was not sent is not reconstructed from LTP.
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pos = (v) => (isNum(v) && v > 0 ? v : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const DAY_MS = 86400e3;

/** Nearest listed expiry on/after `day`; roll to the next when <= rollIfDaysLeft days remain. */
function pickExpiry(expiries, day, cfg) {
  const list = (expiries || []).filter((e) => typeof e === 'string' && e >= day).sort();
  if (!list.length) return { expiry: null, why: 'no listed expiry on or after today' };
  const cur = list[0];
  const daysLeft = Math.round((Date.parse(cur) - Date.parse(day)) / DAY_MS);
  if (daysLeft <= cfg.option.rollIfDaysLeft) {
    if (list[1]) return { expiry: list[1], daysLeft: Math.round((Date.parse(list[1]) - Date.parse(day)) / DAY_MS), rolled: true, why: `${cur} has ${daysLeft} day(s) left → next expiry` };
    return { expiry: cur, daysLeft, rolled: false, why: `${cur} has ${daysLeft} day(s) left and no next expiry is listed` };
  }
  return { expiry: cur, daysLeft, rolled: false, why: null };
}

/** ATM = listed strike nearest spot; 1ITM / 1OTM step one listed strike from it. */
function chooseStrike(strikes, spot, leg, cfg) {
  const ks = (strikes || []).filter(isNum).sort((a, b) => a - b);
  if (!ks.length || !isNum(spot)) return null;
  let i = 0;
  for (let j = 1; j < ks.length; j++) if (Math.abs(ks[j] - spot) < Math.abs(ks[i] - spot)) i = j;
  const mode = cfg.option.strikeMode;
  const itmStep = leg === 'CE' ? -1 : 1;       // ITM call = lower strike, ITM put = higher
  if (mode === '1ITM') i += itmStep;
  if (mode === '1OTM') i -= itmStep;
  return i >= 0 && i < ks.length ? ks[i] : null;
}

/**
 * Lot for a symbol. { lot, source, note }. lot null when unknown or when the two
 * sources disagree (D4).
 */
function lotFor({ kind, nseLot, dhanLot, registryLot }) {
  if (kind === 'index') {
    if (pos(registryLot)) return { lot: registryLot, source: 'instrument-registry', note: null };
    /* FINNIFTY / MIDCPNIFTY / SENSEX are not in the registry: the lot of the contract itself
       in Dhan's scrip master is the exchange's lot for that contract (owner, 2026-09-28) */
    return pos(dhanLot) ? { lot: dhanLot, source: 'Dhan contract master (index not in the registry)', note: null }
      : { lot: null, source: null, note: 'index lot not in the registry or the Dhan contract master' };
  }
  const a = pos(nseLot), b = pos(dhanLot);
  if (a && b && a !== b) return { lot: null, source: null, note: `NSE lot ${a} ≠ Dhan lot ${b} — not guessed` };
  if (a) return { lot: a, source: b ? 'NSE lot file = Dhan master' : 'NSE lot file (Dhan master had none)', note: null };
  if (b) return { lot: b, source: 'Dhan master (NSE lot file had none)', note: null };
  return { lot: null, source: null, note: 'no lot in NSE file or Dhan master' };
}

/** Top of book from a Dhan marketfeed/quote row. 0 is "no quote", not a price. */
function parseQuote(q) {
  if (!q || typeof q !== 'object') return null;
  const d = q.depth || {};
  const bid = pos(d.buy && d.buy[0] ? Number(d.buy[0].price) : null);
  const ask = pos(d.sell && d.sell[0] ? Number(d.sell[0].price) : null);
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  /* 26-11: trade / receive time carried through (option-freshness.js); null when the source does not give it */
  return { ltp: pos(num(q.last_price)), bid, ask, volume: num(q.volume), oi: num(q.oi), lttAt: num(q.lttAt), recvAt: num(q.priceAt) ?? num(q.feedAt) };
}

/**
 * Liquidity checks. Returns { ok, why[], spreadPct, volContracts, minVol }.
 * sessionFrac (0..1, optional): share of the session already traded. The quote's volume
 * is the day's volume SO FAR, so with option.volProRata the floor scales with it.
 */
function liquidity(qt, lot, cfg, sessionFrac) {
  const O = cfg.option;
  const why = [];
  let spreadPct = null, volContracts = null;
  if (qt.bid && qt.ask) {
    spreadPct = r2(((qt.ask - qt.bid) / ((qt.ask + qt.bid) / 2)) * 100);
    if (spreadPct > O.maxSpreadPct) why.push(`bid-ask ${spreadPct}% > ${O.maxSpreadPct}%`);
  } else why.push('bid/ask not sent');
  let minVol = O.minVolContracts, basis = null;
  if (O.volProRata && isNum(sessionFrac)) {
    const f = Math.min(1, Math.max(O.volProRataMinPct / 100, sessionFrac));
    minVol = Math.ceil(O.minVolContracts * f);
    basis = `${O.minVolContracts} × ${Math.round(f * 100)}% of the session`;
  }
  if (isNum(qt.volume) && lot) {
    volContracts = O.volumeUnit === 'shares' ? Math.floor(qt.volume / lot) : qt.volume;
    if (volContracts < minVol) why.push(`volume ${volContracts} < ${minVol} contracts${basis ? ` (${basis})` : ''}`);
  } else why.push('volume not sent');
  if (qt.ask !== null && qt.ask < O.minPremium) why.push(`premium ${qt.ask} < ${O.minPremium}`);
  return { ok: why.length === 0, why, spreadPct, volContracts, minVol, volumeUnit: O.volumeUnit, volumeUnitVerified: O.volumeUnitVerified };
}

/** Paper sizing on the ask. */
function size(ask, lot, cfg, chargesFn) {
  const Z = cfg.sizing;
  if (!pos(ask) || !pos(lot)) return null;
  const oneLot = r2(ask * lot);
  const lots = Math.min(Z.maxLots, Math.floor(Z.capitalPerTrade / oneLot));
  const qty = lots * lot;
  const slPremium = r2(ask * (1 - Z.slPct / 100));
  const tgtPremium = r2(ask * (1 + Z.tgtPct / 100));
  const ch = chargesFn && qty > 0 ? chargesFn(ask, ask, qty) : null;
  return {
    oneLot, lots, qty, capitalUsed: r2(oneLot * lots),
    slPremium, tgtPremium,
    maxLossRs: r2((ask - slPremium) * qty), targetRs: r2((tgtPremium - ask) * qty),
    chargesEstRs: ch ? ch.total : null,
    chargesNote: 'charges.js rates are UNKNOWN (THE-ONE-DOCUMENT E1) — estimate only',
    note: lots === 0 ? `1 lot = ₹${oneLot} is more than capitalPerTrade ₹${Z.capitalPerTrade}` : null,
  };
}

/**
 * The whole pick. `d` (injected, so it is testable without a broker):
 *   expiries(sym) → [iso]              strikes(sym, expiry) → [k]
 *   resolveOption(sym, {expiry, strike, type}) → { securityId, segment, lot } | null
 *   quote(segment, securityId) → Promise<dhan quote row | null>
 *   nseLot(sym) · registryLot(sym) · iv(sym, strike, leg) → { iv, ageMin } | null
 *   charges(entry, exit, qty) → { total }
 */
async function pickOption(card, spot, d, cfg, day) {
  const leg = card.leg;
  const out = { symbol: card.symbol, leg, status: 'NO_DATA', why: [], expiry: null, strike: null };
  const ex = pickExpiry(await d.expiries(card.symbol), day, cfg);
  out.expiry = ex.expiry; out.daysLeft = ex.daysLeft ?? null; out.rolled = !!ex.rolled; out.expiryNote = ex.why;
  if (!ex.expiry) { out.why.push(ex.why); return out; }
  const k = chooseStrike(await d.strikes(card.symbol, ex.expiry), spot, leg, cfg);
  out.strike = k;
  if (k === null) { out.why.push(`no listed ${cfg.option.strikeMode} strike for spot ${spot}`); return out; }
  const c = d.resolveOption(card.symbol, { expiry: ex.expiry, strike: k, type: leg });
  if (!c) { out.why.push('contract not in Dhan master'); return out; }
  out.securityId = c.securityId; out.segment = c.segment;
  const L = lotFor({ kind: card.kind, nseLot: d.nseLot(card.symbol), dhanLot: c.lot, registryLot: d.registryLot(card.symbol) });
  out.lot = L.lot; out.lotSource = L.source;
  if (!L.lot) { out.why.push(L.note); return out; }
  let raw = null;
  try { raw = await d.quote(c.segment, c.securityId); } catch (e) { out.why.push(`quote failed: ${e.message}`); return out; }
  const qt = parseQuote(raw);
  if (!qt) { out.why.push('no quote for the contract'); return out; }
  Object.assign(out, { ltp: qt.ltp, bid: qt.bid, ask: qt.ask, volume: qt.volume, oi: qt.oi, quotedAt: d.now ? d.now() : Date.now() });
  const ivr = d.iv ? d.iv(card.symbol, k, leg) : null;
  out.iv = ivr && isNum(ivr.iv) && ivr.ageMin <= cfg.option.ivMaxAgeMin ? ivr.iv : null;
  out.ivAgeMin = ivr ? ivr.ageMin : null;
  const liq = liquidity(qt, L.lot, cfg, d.sessionFrac ? d.sessionFrac() : undefined);
  out.liquidity = liq;
  out.sizing = size(qt.ask, L.lot, cfg, d.charges);
  if (!qt.ask || !qt.bid) { out.why.push('bid/ask not sent — no paper entry possible'); out.status = 'NO_DATA'; return out; }
  if (!liq.ok) { out.why.push(...liq.why); out.status = 'ILLIQUID'; return out; }
  if (!out.sizing || out.sizing.lots === 0) { out.why.push(out.sizing ? out.sizing.note : 'sizing failed'); out.status = 'TOO_COSTLY'; return out; }
  out.status = 'OK';
  return out;
}

module.exports = { pickExpiry, chooseStrike, lotFor, parseQuote, liquidity, size, pickOption };
