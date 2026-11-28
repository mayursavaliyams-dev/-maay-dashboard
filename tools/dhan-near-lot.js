'use strict';
/* T301 (S1): lot of the NEAREST unexpired contract.
 * lotByExp: { 'YYYY-MM-DD': lot }. today: IST date 'YYYY-MM-DD' (default = now in IST).
 * Returns the lot of the earliest expiry >= today, or null when none is listed / input is bad.
 * Why: after an NSE lot revision, far-month contracts carry the revised lot; the last lot in
 * CSV insertion order is therefore not the lot that trades now. */
function istToday(nowMs = Date.now()) {
  return new Date(nowMs + 330 * 60000).toISOString().slice(0, 10);
}

function nearLot(lotByExp, today = istToday()) {
  if (!lotByExp || typeof lotByExp !== 'object') return null;
  const live = Object.keys(lotByExp)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today)
    .sort();
  for (const d of live) {
    const lot = Number(lotByExp[d]);
    if (Number.isFinite(lot) && lot > 0) return lot;
  }
  return null;
}

module.exports = { nearLot, istToday };
