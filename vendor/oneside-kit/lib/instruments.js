'use strict';
// Dhan instrument master (api-scrip-master-detailed.csv) → F&O stock universe and ATM±N option ladders.
// Pure parsing: pass the CSV text in; the kit never downloads anything itself.
// Always use security_id for subscriptions; names are only for display.

function parseCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// Build an index of NSE stock options (OPTSTK) and futures (FUTSTK) from the master CSV text.
function buildIndex(csvText) {
  const lines = csvText.split(/\r?\n/);
  const head = parseCsvLine(lines[0]).map(s => s.trim());
  const col = name => head.indexOf(name);
  const C = { ex: col('EXCH_ID'), sid: col('SECURITY_ID'), ins: col('INSTRUMENT'), usid: col('UNDERLYING_SECURITY_ID'),
    usym: col('UNDERLYING_SYMBOL'), disp: col('DISPLAY_NAME'), lot: col('LOT_SIZE'), exp: col('SM_EXPIRY_DATE'),
    strike: col('STRIKE_PRICE'), opt: col('OPTION_TYPE'), tick: col('TICK_SIZE') };
  if (Object.values(C).some(i => i < 0)) throw new Error('Unexpected master CSV header');
  const options = new Map();   // sym -> expiry -> [{strike, CE, PE}]
  const futures = new Map();   // sym -> [{expiry, securityId, lot}]
  const underlyingId = new Map();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = parseCsvLine(lines[i]);
    if (f[C.ex] !== 'NSE') continue;
    const ins = f[C.ins];
    if (ins !== 'OPTSTK' && ins !== 'FUTSTK') continue;
    const sym = f[C.usym], expiry = (f[C.exp] || '').slice(0, 10), lot = Math.round(Number(f[C.lot]));
    underlyingId.set(sym, f[C.usid]);
    if (ins === 'FUTSTK') {
      if (!futures.has(sym)) futures.set(sym, []);
      futures.get(sym).push({ expiry, securityId: f[C.sid], lot });
      continue;
    }
    const strike = Number(f[C.strike]);
    const type = f[C.opt] === 'CE' || f[C.opt] === 'CALL' ? 'CE' : f[C.opt] === 'PE' || f[C.opt] === 'PUT' ? 'PE' : null;
    if (!type) continue;
    if (!options.has(sym)) options.set(sym, new Map());
    const bx = options.get(sym);
    if (!bx.has(expiry)) bx.set(expiry, new Map());
    const bs = bx.get(expiry);
    if (!bs.has(strike)) bs.set(strike, { strike });
    bs.get(strike)[type] = { securityId: f[C.sid], lot, dhanName: f[C.disp], tick: Number(f[C.tick]) };
  }
  for (const arr of futures.values()) arr.sort((a, b) => a.expiry.localeCompare(b.expiry));
  return { options, futures, underlyingId };
}

function universe(idx) { return [...idx.options.keys()].sort(); }

function expiries(idx, sym) {
  const bx = idx.options.get(sym);
  return bx ? [...bx.keys()].sort() : [];
}

// Pick expiry: nearest; roll to next if trading days to expiry <= rollDays.
// tradingDaysTo(dateStr) must be supplied by the caller (holiday calendar lives in the bot).
// tradingDaysTo(expiry) = NSE trading days from TODAY to EXPIRY, BOTH INCLUSIVE, using the NSE holiday list
// (19 Nov → 23 Nov 2026 = 3: 19, 20, 23). With rollDays = 2 the trade-side contract rolls on 20 Nov.
function pickExpiry(idx, sym, todayStr, tradingDaysTo, rollDays = 2) {
  const ex = expiries(idx, sym).filter(e => e >= todayStr);
  if (!ex.length) return null;
  return (tradingDaysTo(ex[0]) <= rollDays && ex[1]) ? ex[1] : ex[0];
}

// ATM±n ladder of CE/PE contracts for a stock and expiry, around spot.
function ladder(idx, sym, expiry, spot, n = 3) {
  const bs = idx.options.get(sym)?.get(expiry);
  if (!bs || !Number.isFinite(spot)) return null;
  const strikes = [...bs.keys()].sort((a, b) => a - b);
  let atmI = 0;
  strikes.forEach((s, i) => { if (Math.abs(s - spot) < Math.abs(strikes[atmI] - spot)) atmI = i; });
  const out = [];
  for (let k = Math.max(0, atmI - n); k <= Math.min(strikes.length - 1, atmI + n); k++) {
    const row = bs.get(strikes[k]);
    out.push({ offset: k - atmI, strike: strikes[k], CE: row.CE || null, PE: row.PE || null });
  }
  return { symbol: sym, expiry, spot, atm: strikes[atmI], rows: out };
}

module.exports = { parseCsvLine, buildIndex, universe, expiries, pickExpiry, ladder };
