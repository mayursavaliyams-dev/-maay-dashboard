'use strict';

const HISTORY_URL = 'https://api-t1.fyers.in/data/history';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!['--symbol', '--date'].includes(key) || !argv[i + 1] || argv[i + 1].startsWith('--')) {
      throw new Error('USAGE: node tools/probe-fyers-expired.js --symbol NSE:<expired-option-symbol> --date YYYY-MM-DD');
    }
    out[key.slice(2)] = argv[++i];
  }
  if (!out.symbol || !out.date || !/^NSE:[A-Z0-9&_-]+$/i.test(out.symbol) || !isDate(out.date)) {
    throw new Error('INVALID_ARGUMENTS: provide one NSE option symbol and a valid YYYY-MM-DD date');
  }
  return out;
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function nextDate(value) {
  const d = new Date(`${value}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function istDate(timestamp) {
  const n = Number(timestamp);
  const ms = Number.isFinite(n) ? (Math.abs(n) < 1e12 ? n * 1000 : n) : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function summarize(payload, date) {
  if (!payload || payload.s !== 'ok' || !Array.isArray(payload.candles)) {
    throw new Error('FYERS_RESPONSE_INVALID');
  }
  const parallelOi = Array.isArray(payload.oi) ? payload.oi
    : Array.isArray(payload.open_interest) ? payload.open_interest : null;
  const rows = payload.candles.map((row, index) => ({ row, index })).filter(({ row }) => {
    const ts = Array.isArray(row) ? row[0] : row && (row.timestamp ?? row.time);
    return istDate(ts) === date;
  });
  const oiRows = rows.reduce((count, entry) => {
    const { row, index } = entry;
    const value = Array.isArray(row)
      ? (row.length >= 7 ? row[6] : parallelOi && parallelOi[index])
      : row && (row.oi ?? row.open_interest ?? row.openInterest ?? (parallelOi && parallelOi[index]));
    const present = value !== null && value !== undefined && value !== '';
    return count + (present && Number.isFinite(Number(value)) ? 1 : 0);
  }, 0);
  return {
    status: rows.length ? (oiRows === rows.length ? 'OI_VERIFIED' : oiRows ? 'OI_PARTIAL' : 'OI_MISSING') : 'NO_CANDLES',
    date,
    bars: rows.length,
    barsWithOi: oiRows,
    oiCoveragePct: rows.length ? Math.round((oiRows / rows.length) * 10000) / 100 : 0,
  };
}

async function runProbe({ symbol, date, appId, accessToken, fetchImpl = globalThis.fetch }) {
  if (!appId || !accessToken) throw new Error('OWNER_ACTION_REQUIRED: FYERS_APP_ID and FYERS_ACCESS_TOKEN must be set privately');
  if (!symbol || !/^NSE:[A-Z0-9&_-]+$/i.test(symbol) || !isDate(date)) {
    throw new Error('INVALID_ARGUMENTS: provide one NSE option symbol and a valid YYYY-MM-DD date');
  }
  if (typeof fetchImpl !== 'function') throw new Error('FETCH_UNAVAILABLE: use Node.js with built-in fetch');
  const params = new URLSearchParams({
    symbol,
    resolution: '1',
    date_format: '1',
    range_from: date,
    range_to: nextDate(date),
    cont_flag: '0',
  });
  const response = await fetchImpl(`${HISTORY_URL}?${params}`, {
    method: 'GET',
    headers: { Authorization: `${appId}:${accessToken}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`FYERS_HTTP_${response.status}`);
  const result = summarize(await response.json(), date);
  return { symbol, ...result };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  try {
    const args = parseArgs(argv);
    const result = await runProbe({
      ...args,
      appId: env.FYERS_APP_ID,
      accessToken: env.FYERS_ACCESS_TOKEN,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.status !== 'OI_VERIFIED') process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

if (require.main === module) main();

module.exports = { HISTORY_URL, isDate, nextDate, parseArgs, runProbe, summarize };
