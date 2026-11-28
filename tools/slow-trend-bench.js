'use strict';

// Offline kernel comparison on the bot's held data. No modules from the live
// server, credentials, scheduling, network, alert transport or broker orders.
// node tools/slow-trend-bench.js > path/to/benchmark.json
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const root = path.resolve(__dirname, '..');
const day = '2026-11-13';
const MIB = 1024 ** 2;
const STEP = 300_000;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

function distribution(samples) {
  if (!samples.length) return { count: 0, mean: null, p50: null, p95: null, max: null };
  samples.sort((a, b) => a - b);
  const q = p => samples[Math.ceil(samples.length * p) - 1];
  return {
    count: samples.length, mean: samples.reduce((a, b) => a + b, 0) / samples.length,
    p50: q(0.5), p95: q(0.95), max: samples.at(-1),
  };
}

function makeTape() {
  const { gunzipSync } = require('node:zlib');
  const { normalizeRows } = require('../tools/stock-weekly-replay');
  const { aggregate } = require('../ema-scanner/candles');
  const cfg = require('../ema-scanner/config').load();
  const calendar = require('../market-calendar');
  const scope = calendar.sessionAt(day + 'T09:15:00+05:30', { segment: 'NSE_CASH', cashClass: 'CAS' });
  if (!scope.open || scope.special || !scope.timingsKnown) throw new Error('Unknown normal cash bounds');
  const slots = (scope.closeMin - scope.openMin) / 5;
  const opening = Date.parse(scope.openAt);
  const list = JSON.parse(fs.readFileSync(path.join(root, 'data', 'fo-eligibility', day + '.json')));
  if (list.day !== day || !(Date.parse(list.fetchedAt) <= opening)) throw new Error('Dated membership unavailable before open');
  const symbols = Object.keys(list.symbols).sort();
  const batches = Array.from({ length: slots }, () => []);
  const missing = [];
  let inputMinutes = 0, finalizedBars = 0, volumeUnknown = 0;
  for (const symbol of symbols) {
    const file = symbol.replace(/[^A-Za-z0-9_-]/g, '_') + '__' + day + '__' + day + '.json.gz';
    const filename = path.join(root, 'bt-data', 'one-side-1m', file);
    if (!fs.existsSync(filename)) { missing.push({ symbol, missingFile: true }); continue; }
    const source = JSON.parse(gunzipSync(fs.readFileSync(filename)));
    if (source.sym !== symbol || source.vendor !== 'dhan' || source.kind !== 'OFFICIAL_1M' ||
        source.from !== day || source.to !== day) throw new Error('Unexpected historical source ' + file);
    const { rows } = normalizeRows(source.rows.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })));
    inputMinutes += rows.length;
    const full = aggregate(rows, 5, cfg, 'NSE_EQ', calendar).filter(b => b.day === day && b.full && !b.sampled);
    for (const b of full) {
      const slot = (b.t - opening) / STEP;
      if (!batches[slot]) throw new Error('Candle outside expected cash hours');
      batches[slot].push([symbol, b.t, b.o, b.h, b.l, b.c, b.v]);
      finalizedBars++;
      if (b.v === null) volumeUnknown++;
    }
    if (full.length !== slots) missing.push({ symbol, full: full.length, expected: slots });
  }
  return {
    text: batches.map(batch => JSON.stringify(batch) + '\n').join(''),
    coverage: { day, firstOpenIST: scope.openAt, lastCloseIST: scope.closeAt, inputMinutes,
      stocks: symbols.length, expectedSlots: slots, finalizedBars,
      missingCandles: symbols.length * slots - finalizedBars, missing, volumeUnknown,
      optionQuotesProcessed: 0, actualFreshStocks: null, actualFreshOptions: null },
  };
}

async function worker(arm) {
  const before = arm === 'before';
  const state = new Map(), fingerprint = crypto.createHash('sha256');
  const { computeAll } = before ? require('../ema-scanner/indicators') : {};
  const cfg = before ? require('../ema-scanner/config').load() : null;
  const { SlowTrendEngine } = before ? {} : require('../slow-trend/engine');
  const samples = [], completion = [], batchMs = [], watchMs = [], rss = [];
  let index = 0, inputCount = 0, watches = 0;
  const rssBeforeMiB = process.memoryUsage.rss() / MIB;
  for await (const line of require('node:readline').createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const batch = JSON.parse(line);
    const vectors = [];
    const released = performance.now();
    for (const [symbol, t, o, h, l, c, v] of batch) {
      const started = performance.now();
      let vector, watch = false;
      if (before) {
        if (!state.has(symbol)) state.set(symbol, []);
        const history = state.get(symbol);
        history.push({ t, o, h, l, c, v, day });
        const result = computeAll(history, cfg).series;
        vector = [result.emaFast.at(-1), result.emaSlow.at(-1), result.vwap.at(-1)];
      } else {
        if (!state.has(symbol)) state.set(symbol, new SlowTrendEngine(symbol));
        const result = state.get(symbol).onBar(
          { startMs: t, open: o, high: h, low: l, close: c, volume: v, complete: true },
          { asOfMs: t + STEP, normalSession: true, sessionBars: 72 });
        vector = [result.ema9, result.ema21, result.vwap];
        watch = result.event?.type === 'WATCH';
      }
      const finished = performance.now();
      samples.push(finished - started);
      completion.push(finished - released);
      if (watch) { watches++; watchMs.push(finished - released); }
      vectors.push(vector);
      inputCount++;
    }
    batchMs.push(performance.now() - released);
    fingerprint.update(JSON.stringify(vectors));
    rss.push(process.memoryUsage.rss() / MIB);
    index++;
  }
  const maxRssMiB = process.resourceUsage().maxRSS / 1024; // Node reports KiB on all platforms.
  return {
    arm, inputCount, batches: index, indicatorVectorSha256: fingerprint.digest('hex'),
    rssBeforeMiB, rssAfterEachBatchMiB: distribution(rss), processHighWaterMiB: maxRssMiB,
    oneStockComputeMs: distribution(samples), localBatchReleaseToStockComputedMs: distribution(completion),
    allStocksComputedMs: distribution(batchMs), shadowWatches: before ? null : watches,
    localBatchReleaseToWatchMs: distribution(watchMs),
  };
}

function run() {
  const { spawnSync } = require('node:child_process');
  const { text, coverage } = makeTape();
  const arms = ['before', 'after'].map(arm => {
    const child = spawnSync(process.execPath, [__filename, '--worker', arm], {
      input: text, encoding: 'utf8', maxBuffer: 4 * MIB, windowsHide: true,
    });
    if (child.error || child.status !== 0) throw child.error || new Error(child.stderr);
    return JSON.parse(child.stdout);
  });
  if (arms.some(a => a.inputCount !== coverage.finalizedBars)) throw new Error('Unequal input count');
  const matched = arms[0].indicatorVectorSha256 === arms[1].indicatorVectorSha256;
  if (!matched) throw new Error('EMA/VWAP comparison differs; inspect input or configuration');
  return {
    measuredAt: new Date().toISOString(), nodeVersion: process.version, platform: process.platform + '/' + process.arch,
    source: ['bt-data/one-side-1m/*__' + day + '__' + day + '.json.gz', 'data/fo-eligibility/' + day + '.json'],
    methodology: 'Two fresh Node processes consume the same timestamp-ordered, per-close batch tape. Source file reads, minute validation and aggregation run once in the parent. RSS sampled after each batch in the worker includes its indicator state, instrumentation and stdin buffers. High-water is the OS process maximum. Times are wall-clock in the worker and include within-batch queueing where labelled. Batch release is a local clock after parsing. No 20-session RVOL input in this one-day fixture. Baseline measures the existing computeAll indicator kernel with one newly closed bar per stock per batch, outside the running bot. Both arms cold-start with zero candles. Legacy EMA warmup publication gate and alert/transport are outside this kernel comparison.',
    inputTapeSha256: sha(text), coverage, exactEma9Ema21VwapParity: matched, before: arms[0], after: arms[1],
    feedReceiveToComputeMs: null, exchangeCloseToDeliveredAlertMs: null,
    unavailable: 'Historical minute files contain no original feed receipt, calculation, alert dispatch or delivery clocks.',
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const task = args.length === 0 ? Promise.resolve().then(run)
    : args[0] === '--worker' && ['before', 'after'].includes(args[1]) && args.length === 2
      ? worker(args[1]) : Promise.reject(new Error('Unexpected benchmark arguments'));
  task.then(result => console.log(JSON.stringify(result, null, 2))).catch(err => { console.error(err.message); process.exitCode = 1; });
}
