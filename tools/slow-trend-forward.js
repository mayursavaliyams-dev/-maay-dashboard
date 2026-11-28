'use strict';

// One forward sample from the running bot's existing atomically published file.
// Invoke during a normal NSE cash session with node tools/slow-trend-forward.js <bot-root>.
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { SlowTrendEngine } = require('../slow-trend/engine');
const calendar = require('../market-calendar');
const STEP = 300000, POLL = 350, GRACE = 75000, MAX_BYTES = 40 * 1024 * 1024;
const dayOf = t => new Date(t + 19800000).toISOString().slice(0, 10);
// The archive omits the REST builder's gap flag. Only the covered WS FINAL
// form attests uninterrupted coverage without independently re-reading minutes.
const wsFinal = 'ws-trades FINAL (EMA scanner builder, close + grace)';
function read(file) {
  const size = fs.statSync(file).size;
  if (size <= 0 || size > MAX_BYTES) throw new Error('Invalid source size');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function stockRows(snapshot, symbol) {
  return snapshot.items?.['S:' + symbol] || [];
}
function certified(row) {
  return row?.[2] === 1 && row[6] === wsFinal && row.slice(3, 6).every(n => Number.isFinite(n) && n > 0) &&
    Number.isFinite(row[1]) && row[1] > 0 && row[4] >= Math.max(row[1], row[3]) && row[5] <= Math.min(row[1], row[3]);
}
function toBar(r) {
  return { startMs:r[0], open:r[3], high:r[4], low:r[5], close:r[1], volume:r[7], complete:true };
}
function scanPrefix(snapshot, symbol, opening, limit, e, prior, profile) {
  const rows = stockRows(snapshot, symbol).filter(r => r[0] >= opening && r[0] < limit).sort((a,b) => a[0] - b[0]);
  const expected = (limit - opening) / STEP;
  const bytes = JSON.stringify(rows);
  if (rows.length !== expected || rows.some((r,i) => r[0] !== opening + i * STEP || !certified(r)) ||
      (expected && !(snapshot.decided?.['S:' + symbol] >= limit - STEP))) return { bytes, valid:false };
  if (e) for (const r of rows) e.onBar(toBar(r), { normalSession:true, sessionBars:72, priorSessionDay:prior,
    rvolProfile:profile, asOfMs:r[0] + STEP });
  return { bytes, valid:true };
}
function stats(values) {
  values.sort((a,b) => a-b);
  const q = p => values.length ? values[Math.ceil(values.length * p) - 1] : null;
  return { count:values.length, p50:q(.5), p95:q(.95), max:q(1) };
}
function acceptedProfiles(saved, symbols, expectedDays, previous, day) {
  const profiles = new Map();
  if (expectedDays.length !== 20 || saved?.day !== day || saved.priorSessionDay !== previous ||
      JSON.stringify(saved.expectedDays) !== JSON.stringify(expectedDays)) return profiles;
  // A later slot has no 20-session denominator if any of the historical
  // continuous sessions was shorter. A valid cumulative curve never falls.
  const historySlots = expectedDays.map(d => {
    const s=calendar.sessionAt(d+'T09:15:00+05:30',{segment:'NSE_CASH',cashClass:'CAS'});
    return s.calendarKnown && s.timingsKnown && s.open && !s.special ? (s.closeMin-s.openMin)/5 : 0;
  });
  if (!historySlots.every(n=>n===72 || n===75)) return profiles;
  const commonSlots=Math.min(...historySlots);
  for (const symbol of symbols) {
    const p=saved.profiles?.[symbol], curve=p?.meanCumulative;
    if (p?.symbol !== symbol || JSON.stringify(p.days) !== JSON.stringify(expectedDays) ||
        !Array.isArray(curve) || curve.length !== 75) continue;
    let last=0;
    const valid=curve.every((v,i) => {
      if (i>=commonSlots) return v===null;
      if (v===null) return last===0;
      if (!Number.isFinite(v) || v<=0 || v<last) return false;
      last=v;
      return true;
    });
    if (valid) profiles.set(symbol,p);
  }
  return profiles;
}
function readPreparedProfiles(file, started, symbols, expectedDays, previous, day) {
  const missing=reason => ({ profiles:new Map(), modifiedAt:null, reason });
  try {
    const stat=fs.statSync(file);
    if (stat.mtimeMs>started) return missing('WRITTEN_AFTER_PROBE_STARTED');
    const saved=read(file), after=fs.statSync(file);
    if (stat.mtimeMs!==after.mtimeMs || stat.size!==after.size) return missing('CHANGED_WHILE_READING');
    const profiles=acceptedProfiles(saved,symbols,expectedDays,previous,day);
    return { profiles, modifiedAt:stat.mtimeMs, reason:profiles.size?'ACCEPTED':'NO_VERIFIED_CURVES' };
  } catch (err) { return missing(err.code || 'UNREADABLE_PROFILE'); }
}
async function readSeedBeforeClose(file, open, targetStart, targetClose, deps={}) {
  const stamp=deps.stamp || (f=>fs.statSync(f).mtimeMs);
  const load=deps.load || read, now=deps.now || Date.now, wait=deps.wait || sleep;
  let lastStamp=stamp(file), snapshot=load(file);
  // If started just after the preceding close, the publisher may not have
  // written those final rows yet. A target that already closed is never seeded.
  while (targetStart>open && snapshot.lastClosed<targetStart-STEP && now()<targetClose-2500) {
    await wait(POLL);
    const current=stamp(file);
    if (current!==lastStamp) { snapshot=load(file); lastStamp=current; }
  }
  return snapshot;
}
async function main(root) {
  if (!root) throw new Error('Supply the running bot root as sole argument');
  const started = Date.now(), day = dayOf(started);
  const session = calendar.sessionAt(started, { segment:'NSE_CASH', cashClass:'CAS' });
  if (!session.open || session.special || !session.timingsKnown) throw new Error('Normal cash session required');
  const open = Date.parse(session.openAt), close = Date.parse(session.closeAt);
  const targetClose = open + (Math.floor((started - open) / STEP) + 1) * STEP;
  if (targetClose > close) throw new Error('No next full regular candle');
  const targetStart = targetClose - STEP, deadline = targetClose + GRACE;
  const previous = calendar.prevExchangeTradingDay(day, { segment:'NSE_CASH' });
  const yesterday = calendar.sessionAt(previous + 'T09:15:00+05:30', { segment:'NSE_CASH', cashClass:'CAS' });
  const filename = d => path.join(root, 'data', 'orb-scanner', 'ema-cross-candles-' + d + '.json');
  const file = filename(day);
  const universe = read(path.join(root, 'data', 'fo-eligibility', day + '.json'));
  if (universe.day !== day || !(Date.parse(universe.fetchedAt) <= started) || !universe.banDateMatchesDay ||
      universe.banDate !== day || !Array.isArray(universe.banned)) throw new Error('Missing dated eligibility or ban list');
  const symbols = Object.keys(universe.symbols).sort();
  const banned = new Set(universe.banned);
  const profileFile=path.resolve(__dirname,'../outputs/slow-trend/replay-profiles.json');
  const expectedDays=require('../slow-trend/mount').expectedHistory(day);
  const loaded=readPreparedProfiles(profileFile,started,symbols,expectedDays,previous,day);
  const profiles=loaded.profiles;
  let prior = yesterday.open && !yesterday.special && fs.existsSync(filename(previous)) ? read(filename(previous)) : null;
  let base=await readSeedBeforeClose(file,open,targetStart,targetClose);
  if (base.day !== day || !Number.isFinite(base.savedAt) || base.savedAt > Date.now() ||
      base.savedAt>=targetClose || base.lastClosed >= targetStart)
    throw new Error('Expected a pre-close source snapshot');
  const states = new Map();
  for (const symbol of symbols) {
    if (banned.has(symbol)) continue;
    const e = new SlowTrendEngine(symbol);
    const seededYesterday = prior?.day === previous && scanPrefix(prior, symbol, Date.parse(yesterday.openAt),
      Date.parse(yesterday.closeAt), e, null).valid;
    const prefix = scanPrefix(base, symbol, open, targetStart, e, previous, profiles.get(symbol));
    states.set(symbol, { e, prefix, seededYesterday:!!seededYesterday });
  }
  prior = null;
  const seedSnapshotSavedAt = base.savedAt;
  base = null;
  const ready = Date.now();
  if (ready >= targetClose) throw new Error('Probe preparation finished after target close; re-run ahead of next close');
  const observed = new Map(), reasons = new Map(), revisions = [], pollErrors = [];
  let lastKey, polls = 0, reads = 0;
  while (Date.now() <= deadline && observed.size < states.size) {
    if (Date.now() < targetClose) { await sleep(Math.min(1000, targetClose - Date.now())); continue; }
    try {
      polls++;
      const stat = fs.statSync(file);
      const key = stat.mtimeMs + '/' + stat.size;
      if (key !== lastKey) {
        const snap = read(file), readAt = Date.now();
        lastKey = key;
        reads++;
        if (snap.day !== day || !Number.isSafeInteger(snap.savedAt) || snap.savedAt > readAt)
          throw new Error('Invalid producer snapshot date or clock');
        if (snap.savedAt >= targetClose && snap.lastClosed >= targetStart) {
          revisions.push({ producerSavedAt:snap.savedAt, observedAt:readAt, bytes:stat.size });
          for (const [symbol,s] of states) {
            if (observed.has(symbol)) continue;
            const rows = stockRows(snap, symbol).filter(r => r[0] === targetStart);
            if (rows.length !== 1 || !certified(rows[0]) || !(snap.decided?.['S:' + symbol] >= targetStart)) {
              reasons.set(symbol, rows.length === 1 ? 'TARGET_FINALITY_UNVERIFIED' : 'TARGET_ABSENT_OR_DUPLICATE');
              continue;
            }
            const prefix = scanPrefix(snap, symbol, open, targetStart, null, previous);
            if (!s.prefix.valid || !prefix.valid || s.prefix.bytes !== prefix.bytes) {
              reasons.set(symbol, 'SEED_GAP_OR_REVISION'); continue;
            }
            const t = Date.now(), perf = performance.now();
            const r = s.e.onBar(toBar(rows[0]), { normalSession:true, sessionBars:72, priorSessionDay:previous,
              rvolProfile:profiles.get(symbol), asOfMs:t });
            const computeMs = performance.now() - perf, computedAt = Date.now();
            observed.set(symbol, { symbol, source:rows[0][6], sourceSavedAt:snap.savedAt, snapshotReadAt:readAt,
              computedAt, computeMs, closeToObservedComputeMs:computedAt-targetClose,
              status:r.status, reason:r.reason, event:r.event, direction:r.direction, price:r.price, rvol:r.rvol,
              previousFullSessionSeed:s.seededYesterday });
          }
        }
      }
    } catch (err) {
      if (pollErrors.length < 10) pollErrors.push({ at:Date.now(), code:err.code || err.message });
    }
    if (observed.size < states.size && Date.now() < deadline) await sleep(POLL);
  }
  const results = [...observed.values()];
  const watches = results.filter(r => r.event?.type === 'WATCH');
  return { mode:'ONE_SLOT_FORWARD_SHADOW', day, started, preparedAt:ready, endedAt:Date.now(), targetStart, targetClose,
    source:file, seedSnapshotSavedAt, previous, pollMs:POLL, deadline, polls, reads, revisions, pollErrors,
    rvolInput:{profileFile,profileMtime:loaded.modifiedAt,reason:loaded.reason,expectedDays,profilesAtStart:profiles.size,
      missingProfile:symbols.filter(s=>!profiles.has(s)),calculatedWithRvol:results.filter(r=>Number.isFinite(r.rvol)).length},
    eligibilityFetchedAt:universe.fetchedAt, configuredStocks:symbols.length, banned:[...banned], attempted:states.size,
    calculated:results.length, shadowWatchCount:watches.length, missing:[...states.keys()].filter(s => !observed.has(s))
      .map(symbol => ({ symbol, reason:reasons.get(symbol) || 'FINAL_SNAPSHOT_NOT_SEEN_BY_DEADLINE' })),
    actualCloseToObservedStockComputeMs:stats(results.map(r => r.closeToObservedComputeMs)),
    actualCloseToShadowWatchFormedMs:stats(watches.map(r => r.closeToObservedComputeMs)),
    receiveToComputeMs:null, closeToSentMs:null, closeToDeliveredMs:null, optionQuotesRead:0, results,
    notes:'One actual future scheduled close; local wall clocks. Poll and atomic snapshot publication delay are included. Rows require the producer WS FINAL tag, per-stock decided watermark, exact contiguous session prefix and unchanged prefix across snapshots. Seed events initialize state and are discarded. Only profiles already on disk at startup and matching the preceding 20 verified normal cash sessions enter current-day seeds and decisions. The file omits original exchange trade and receipt clocks. No external alert transport.',
  };
}
async function attachReceipts(result, coverage) {
  const { createGunzip, constants } = require('node:zlib');
  const { createInterface } = require('node:readline');
  const dir = path.join(path.dirname(result.source), '..', 'ticks', result.day);
  const cfgFile=path.resolve(path.dirname(result.source),'../../config/ema-scanner.json');
  const grace=read(cfgFile).candles?.wsCloseGraceMs;
  if (fs.statSync(cfgFile).mtimeMs>result.started || !Number.isFinite(grace) || grace<0)
    throw new Error('As-of WS sealing grace unavailable');
  const manifest = read(path.join(dir, 'manifest.json'));
  if (coverage.day !== result.day || manifest.day !== result.day || !(manifest.lastAt >= result.targetClose))
    throw new Error('Dated identity or archive watermark missing');
  const ids = new Map();
  for (const row of coverage.rows.filter(r => r.kind === 'stock' && r.eligible && r.isin && Number.isInteger(r.id))) {
    if (ids.has(row.id)) throw new Error('Ambiguous dated cash ID');
    ids.set(row.id, row.symbol);
  }
  const observed = new Map(result.results.map(r => [r.symbol, r]));
  const groups = new Map();
  const hour = ms => new Date(ms + 19800000).getUTCHours();
  const startHour = hour(result.targetStart - STEP), endHour = hour(result.targetClose + GRACE);
  const files = fs.readdirSync(dir).map(file => ({ file, m:/^NSE_EQ-(\d\d)(?:-p(\d+))?\.jsonl\.gz$/.exec(file) }))
    .filter(x => x.m && +x.m[1] >= startHour && +x.m[1] <= endHour)
    .sort((a,b) => +a.m[1]- +b.m[1] || +(a.m[2] || 1)- +(b.m[2] || 1));
  let malformed = 0, carriedPrice = 0, sealedMinute = 0;
  for (const { file } of files) {
    const full = path.join(dir, file), bytes = fs.statSync(full).size;
    if (!bytes) continue;
    const raw = fs.createReadStream(full, { end:bytes-1 });
    const gun = createGunzip({ finishFlush:constants.Z_SYNC_FLUSH }); // snapshot of a still-open gzip member
    raw.on('error', err => gun.destroy(err));
    const lines = createInterface({ input:raw.pipe(gun), crlfDelay:Infinity });
    for await (const line of lines) {
      let tick;
      try { tick = JSON.parse(line); } catch { malformed++; continue; }
      const symbol = ids.get(tick.id), measured = observed.get(symbol);
      if (!measured || !Number.isSafeInteger(tick.t) || !Number.isSafeInteger(tick.r) ||
          tick.r > measured.sourceSavedAt || tick.r < result.targetStart - STEP) continue;
      let g = groups.get(symbol);
      if (!g) { g={ vol:null, latest:null, countAtLatest:0, lastReceipt:-Infinity, issue:null }; groups.set(symbol,g); }
      if (tick.r < g.lastReceipt && tick.r >= result.targetStart) g.issue = 'OUT_OF_ORDER_RECEIPT';
      g.lastReceipt = Math.max(g.lastReceipt, tick.r);
      const prevVol = g.vol;
      g.vol = Number.isSafeInteger(tick.vol) && tick.vol >= 0 ? tick.vol : null;
      if (tick.t < result.targetStart || tick.t >= result.targetClose) continue;
      if (prevVol === null || g.vol === null || g.vol < prevVol) {
        g.issue = 'NO_CONTIGUOUS_TRADE_VOLUME_BASELINE'; continue;
      }
      if (g.vol === prevVol) { carriedPrice++; continue; }
      if (Math.floor(tick.t/60000)<Math.floor((tick.r-grace)/60000)) { sealedMinute++; continue; }
      if (!Number.isFinite(tick.ltp) || tick.ltp <= 0) { g.issue = 'INVALID_TRADE_PRICE'; continue; }
      if (!g.latest || tick.t > g.latest.t) { g.latest = tick; g.countAtLatest = 1; }
      else if (tick.t === g.latest.t) { g.latest=tick; g.countAtLatest++; }
    }
  }
  const samples = [], rejected = {}, watches = [];
  for (const r of observed.values()) {
    const g=groups.get(r.symbol), trade=g?.latest;
    let reason = g?.issue || null;
    if (!r.source.startsWith('ws-trades FINAL')) reason = 'NOT_WS_FINAL';
    else if (!trade) reason ||= 'MISSING_RETAINED_VOLUME_ADVANCE';
    else if (g.countAtLatest > 1) reason ||= 'MULTIPLE_TRADES_SAME_LAST_EXCHANGE_SECOND';
    else if (r.price !== trade.ltp) reason ||= 'FINAL_CLOSE_DIFFERS';
    if (reason) { rejected[reason]=(rejected[reason] || 0)+1; r.tickMatch={ reason }; continue; }
    const ms = r.computedAt-trade.r;
    samples.push(ms);
    if (r.event?.type === 'WATCH') watches.push(ms);
    r.tickMatch = { cashId:trade.id, marketAt:trade.t, receivedAt:trade.r, price:trade.ltp, receiptToComputedMs:ms };
  }
  result.archivedReceiptComparison = { files:files.map(x=>x.file), heldArchiveWatermark:manifest.lastAt,
    sampledAt:Date.now(), manifestDrops:manifest.drops, manifestDropsTotal:manifest.dropsTotal,
    matched:samples.length, rejected, carriedPriceRowsIgnored:carriedPrice, sealedMinuteRowsIgnored:sealedMinute,
    wsCloseGraceMs:grace, malformedLines:malformed,
    lastRetainedTradeReceiptToComputedMs:stats(samples), matchedWatchReceiptToFormedMs:stats(watches),
    limits:'Exact final close and a unique latest retained volume-advancing NSE_EQ trade in the candle. The exchange timestamp has second precision. Equal cumulative volume is a carried quote; multiple volume advances sharing the latest second are excluded. This is receipt-to-local file-reader calculation for matched rows, including market inactivity until bar close and snapshot publication. Provider delivery and packet provenance at the original scanner are unavailable. A malformed trailing record in an open gzip is counted.' };
  const legacyFile=path.join(path.dirname(result.source),'ema-cross-latency-'+result.day+'.jsonl');
  const events=[];
  if (fs.existsSync(legacyFile)) {
    for await (const line of createInterface({input:fs.createReadStream(legacyFile),crlfDelay:Infinity})) {
      let r;
      try { r=JSON.parse(line); } catch { continue; }
      if (r.kind==='STOCK_ALERT' && r.candleCloseAt===result.targetClose && observed.has(r.symbol) &&
          r.alertAt >= result.targetClose && r.latencyMs === r.alertAt - result.targetClose)
        events.push({symbol:r.symbol, side:r.lean, closeMs:r.candleCloseAt, alertAt:r.alertAt, latencyMs:r.latencyMs});
    }
  }
  result.existingEmaScanner = { source:legacyFile, events, sameCandleCloseToRecordedAlertMs:stats(events.map(r=>r.latencyMs)),
    scope:'Logged EMA cross alerts on the same bar and within the tested universe. The legacy EMA-cross trigger differs from Slow Trend and no recipient delivery acknowledgement is present.' };
  return result;
}
if (require.main === module) (process.argv[2] === '--match-receipts' ?
  attachReceipts(read(process.argv[3]),read(process.argv[4])) : main(process.argv[2]))
  .then(r => console.log(JSON.stringify(r, null, 2))).catch(e => {
  console.error(e.message); process.exitCode = 1;
});
module.exports={ acceptedProfiles, readPreparedProfiles, readSeedBeforeClose };
