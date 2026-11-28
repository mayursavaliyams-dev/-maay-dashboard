'use strict';

/** Join underlying WATCH observations with held options and filings on their original clocks. */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const work = path.resolve(__dirname, '..');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const iso = t => Number.isFinite(t) ? new Date(t).toISOString() : null;
const sessionDay = t => new Date(t + 19800000).toISOString().slice(0, 10);
const finitePrice = n => Number.isFinite(n) && n > 0;
const spreadPct = (b, a) => finitePrice(b) && finitePrice(a) && a >= b ? 200 * (a - b) / (a + b) : null;
const firstOf = (old, next) => !old || next.r < old.r;
const lastOf = (old, next) => !old || next.r >= old.r;

// Retain only the earliest two distinct values. One must differ from any given baseline.
function rememberNext(values, row, identity) {
  const same = values.findIndex(x => identity(x) === identity(row));
  if (same !== -1) {
    if (firstOf(values[same], row)) values[same] = row;
  } else values.push(row);
  values.sort((a, b) => a.r - b.r);
  if (values.length > 2) values.length = 2;
}

const bookKey = p => JSON.stringify([p.bid, p.ask]);
const priceKey = p => p.price;
function record(candidate, row, depth) {
  const state = candidate.state, decision = candidate.decisionMs;
  if (!Number.isSafeInteger(row.r) || row.r > decision + 5 * 60000) return;
  if (depth) {
    const book = { r:row.r, lastTradeT:row.t, bid:row.b?.[0]?.[0] ?? null, ask:row.a?.[0]?.[0] ?? null,
      bidQty:row.b?.[0]?.[1] ?? null, askQty:row.a?.[0]?.[1] ?? null };
    if (row.r <= decision) {
      if (lastOf(state.book, book)) state.book = book;
    } else rememberNext(state.nextBooks, book, bookKey);
    return;
  }
  if (!finitePrice(row.ltp)) return;
  const packet = { r:row.r, t:row.t, price:row.ltp, cumulativeVolume:row.vol ?? null, oi:row.oi ?? null,
    packetBid:row.bid ?? null, packetAsk:row.ask ?? null };
  if (finitePrice(row.bid) || finitePrice(row.ask)) {
    const quote = {r:row.r, lastTradeT:row.t, bid:row.bid ?? null, ask:row.ask ?? null};
    if (row.r <= decision) {
      if (lastOf(state.carriedBook, quote)) state.carriedBook = quote;
    } else rememberNext(state.nextCarriedBooks, quote, bookKey);
  }
  if (row.r <= decision && lastOf(state.packet, packet)) state.packet = packet;
  if (!Number.isSafeInteger(row.t) || sessionDay(row.t) !== candidate.day) return;
  if (row.r <= decision && row.t <= decision) {
    if (!state.trade || row.t > state.trade.t || (row.t === state.trade.t && row.r > state.trade.r))
      state.trade = packet;
  } else if (row.r > decision && row.t > decision && row.t <= row.r + 1500) {
    rememberNext(state.nextTrades, packet, priceKey);
  }
}

function decorate(candidate, cfg) {
  const {state, decisionMs} = candidate;
  const {book, trade, packet} = state;
  const useCarried = state.carriedBook && (!book || state.carriedBook.r > book.r);
  const quote = useCarried ? state.carriedBook : book;
  const spread = spreadPct(quote?.bid, quote?.ask);
  const reasons = [];
  if (!candidate.currentDayMaster) reasons.push('NO_SAME_DAY_INSTRUMENT_MASTER');
  if (!trade || decisionMs - trade.t > cfg.stale.quoteMaxAgeSec * 1000) reasons.push('NO_RECENT_SESSION_TRADE');
  if (!book || decisionMs - book.r > cfg.stale.quoteMaxAgeSec * 1000 ||
      spreadPct(book.bid, book.ask) == null) reasons.push('NO_RECENT_TWO_SIDED_DEPTH_RECORD');
  if (spread == null) reasons.push('NO_TWO_SIDED_QUOTE');
  if (spread != null && spread > cfg.option.maxSpreadPct) reasons.push('WIDE_SPREAD');
  const afterBooks = [...state.nextBooks.map(x => ({...x, source:'DEPTH_ARCHIVE'})),
    ...state.nextCarriedBooks.map(x => ({...x, source:'PRICE_PACKET'}))].sort((a,b) => a.r - b.r);
  const changedBook = quote && afterBooks.find(x => bookKey(x) !== bookKey(quote));
  const changedPrice = trade && state.nextTrades.find(x => priceKey(x) !== priceKey(trade));
  const nextBook = changedBook || (!quote && afterBooks[0]) || null;
  const nextPrice = changedPrice || null;
  return {symbol:candidate.symbol, side:candidate.side, expiry:candidate.expiry, strike:candidate.strike, id:candidate.id,
    selection:candidate.selection, inLadder:candidate.inLadder, upstoxIdAgrees:candidate.upstoxIdAgrees,
    optionStatus:reasons.length ? 'OPTION WAIT' : 'REPLAY_QUOTED', reasons,
    atWatch:{lastTrade:trade ?? null, latestPricePacket:packet ?? null, depth:book ?? null,
      quoteSource:!quote ? null : useCarried ? 'BID_ASK_CARRIED_BY_PRICE_PACKET' : 'DEPTH_ARCHIVE',
      quoteReceiptAt:quote?.r ?? null, bid:quote?.bid ?? null, ask:quote?.ask ?? null, spread:spread == null ? null : +(quote.ask - quote.bid).toFixed(8),
      spreadPct:spread, priceExchangeAgeMs:trade ? decisionMs - trade.t : null, depthReceiptAgeMs:book ? decisionMs - book.r : null,
      cumulativeVolume:packet?.cumulativeVolume ?? null, oi:packet?.oi ?? null, fieldOrigin:'volume and OI as carried by latest received packet; original field update clocks unavailable'},
    firstLaterBookObservation:nextBook && {kind:quote ? 'CHANGED_BID_OR_ASK' : 'FIRST_DOCUMENTED_BOOK', ...nextBook,
      receivedAfterMs:nextBook.r - decisionMs, observedAt:iso(nextBook.r)},
    firstLaterDifferentTrade:nextPrice && {...nextPrice, deltaFromWatchTrade: +(nextPrice.price - trade.price).toFixed(8),
      receivedAfterMs:nextPrice.r - decisionMs, observedAt:iso(nextPrice.r)} };
}

function candidates(event, grace, master, up, config) {
  const side = event.direction === 'UP' ? 'CE' : 'PE';
  const all = master.contracts(event.symbol, {today:event.day}).filter(r => r.exchange === 'NSE' && r.instrument === 'OPTSTK' &&
    r.option_type === side && r.expiry >= event.day && finitePrice(r.strike_price));
  const expiry = [...new Set(all.map(r => r.expiry))].sort()[0];
  const ranked = all.filter(r => r.expiry === expiry).sort((a,b) =>
    Math.abs(a.strike_price - event.price) - Math.abs(b.strike_price - event.price) || a.strike_price - b.strike_price);
  const configured = config.lists.flatMap(x => x.stocks).find(s => s.symbol === event.symbol);
  const strikes = new Set(config.expiry === expiry ? configured?.strikes || [] : []);
  const nearest = ranked[0], tracked = ranked.find(r => strikes.has(r.strike_price));
  return [...new Set([nearest, tracked].filter(Boolean))].map(r => ({symbol:event.symbol, side, day:event.day,
    expiry, strike:r.strike_price, id:Number(r.securityId), decisionMs:event.closeMs + grace,
    currentDayMaster:sessionDay(fs.statSync(master.CSV()).mtimeMs) === event.day,
    selection:r === nearest && r === tracked ? 'ATM_AND_NEAREST_LADDER' : r === nearest ? 'NEAREST_LISTED_ATM' : 'NEAREST_LADDER',
    inLadder:strikes.has(r.strike_price), upstoxIdAgrees:up.opt?.[[event.symbol,expiry,r.strike_price,side].join('|')] === 'NSE_FO|' + r.securityId,
    state:{nextBooks:[], nextCarriedBooks:[], nextTrades:[]}}));
}

function readFilingStores(root, day) {
  return ['nse-filings','stock-news'].map(dir => {
    const file = path.join(root,'data',dir,day + '.jsonl');
    return {dir, rows:fs.existsSync(file) ? fs.readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s)) : null};
  });
}

function filings(stores, symbol, at) {
  const results = new Map(), checks = [];
  for (const {dir,rows} of stores) {
    if (!rows) { checks.push({source:dir, present:false}); continue; }
    let before = 0;
    for (const r of rows) {
      const raw = dir === 'nse-filings';
      const seen = Date.parse(raw ? r.seenAt : r.writtenAt);
      if (!Number.isFinite(seen) || seen > at) continue;
      before++;
      if (raw ? r.symbol !== symbol : r.kind !== 'OFFICIAL' || !r.symbols?.includes(symbol)) continue;
      const time = raw ? Date.parse(String(r.sortTime).replace(' ','T') + '+05:30') : Date.parse(r.publishedAt);
      const url = raw ? r.file : r.url;
      let host;
      try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
      if (!/(^|\.)nseindia\.(com|in)$/.test(host) || !Number.isFinite(time) || time > at || !url) continue;
      results.set(url, {title:raw ? r.subject : r.title, url, publishedAt:iso(time), availableAt:iso(seen)});
    }
    checks.push({source:dir, present:true, recordsAvailableByWatch:before});
  }
  return {items:[...results.values()], checked:checks};
}

function groupCandidates(joins) {
  const ids = new Map();
  for (const {options} of joins) for (const c of options) {
    if (!ids.has(c.id)) ids.set(c.id, []);
    ids.get(c.id).push(c);
  }
  return ids;
}

async function run(root, replayPath, out, allWatches = false) {
  const replay = read(replayPath), events = allWatches ? replay.targetEvents.filter(e => e.type==='WATCH') : ['MCX','INDHOTEL'].map(s => replay.targetEvents
    .filter(e => e.symbol === s && e.type === 'WATCH').sort((a,b) => a.closeMs - b.closeMs)[0]).filter(Boolean);
  if (!events.length) throw new Error('No target-day WATCH in the supplied replay.');
  const day = events[0].day, earliest = Math.min(...events.map(e => e.closeMs));
  const cfg = read(path.join(root,'config','ema-scanner.json')), grace = cfg.candles.wsCloseGraceMs;
  const ladder = read(path.join(root,'config','ema-cross-watchlist.json'));
  if (ladder.ladder.for !== day || Date.parse(ladder.ladder.at) > earliest) throw new Error('No as-of ladder');
  const master = require(path.join(root,'dhan-contracts.js'));
  if (fs.statSync(master.CSV()).mtimeMs > earliest) throw new Error('Post-WATCH master');
  const upDir = path.join(root,'data','upstox');
  const upFile = fs.readdirSync(upDir).filter(f => /^upstox-instruments-\d{4}-\d\d-\d\d\.json$/.test(f) &&
    fs.statSync(path.join(upDir, f)).mtimeMs <= earliest).sort().at(-1);
  const up = upFile ? read(path.join(upDir, upFile)) : {};
  const joins = events.map(event => ({event, options:candidates(event,grace,master,up,ladder)}));
  const ids = groupCandidates(joins);
  const included = new RegExp('"id":(' + [...ids.keys()].join('|') + '),');
  const dir = path.join(root,'data','ticks',day);
  const finalHour = Math.max(...events.map(e => Number(new Date(e.closeMs+grace+300000+19800000).toISOString().slice(11,13))));
  const files = fs.readdirSync(dir).filter(f => /^(depth-)?NSE_FNO-\d\d(?:-p\d+)?\.jsonl\.gz$/.test(f) &&
    Number(f.match(/NSE_FNO-(\d\d)/)[1]) >= 9 && Number(f.match(/NSE_FNO-(\d\d)/)[1]) <= finalHour).sort();
  const prefixes = [];
  const cutoff = replay.asOfArchiveMs;
  if (!Number.isSafeInteger(cutoff)) throw new Error('Missing replay archive cutoff.');
  const filingStores = readFilingStores(root,day);
  for (const name of files) {
    const file = path.join(dir,name), fd = fs.openSync(file,'r'), bytes = fs.fstatSync(fd).size;
    prefixes.push({name, bytes}); if (!bytes) {fs.closeSync(fd); continue;}
    const stream = fs.createReadStream(file,{fd,end:bytes-1});
    const gunzip = zlib.createGunzip({finishFlush:zlib.constants.Z_SYNC_FLUSH});
    stream.on('error', e => gunzip.destroy(e));
    let tail = '';
    for await (const chunk of stream.pipe(gunzip)) {
      const lines = (tail+chunk.toString('utf8')).split('\n');
      tail = lines.pop();
      for (const line of lines) {
        if (!included.test(line)) continue;
        const r = JSON.parse(line);
        if (r.r <= cutoff) for (const candidate of ids.get(r.id)) record(candidate,r,name.startsWith('depth-'));
      }
    }
  }
  const report = {mode:'HELD_REPLAY', day, readOnlyRoot:root, sources:prefixes, replayCutoff:iso(cutoff),
    underlyingRunId:replay.runId ?? null,
    masterBuiltAt:master.age().builtAt, upstoxMirror:upFile, graceMs:grace, rules:{maxAgeMs:cfg.stale.quoteMaxAgeSec*1000,maxSpreadPct:cfg.option.maxSpreadPct},
    note:'Book timestamp is local receipt of a changed archived book. Book LTT is the last trade time, not an exchange book time. '
      + 'Changes are observations, not caused by the WATCH. Decision cutoff is close plus configured grace. No alert delivery or execution.',
    cases:joins.map(({event,options})=>{
      const checked = options.map(c=>decorate(c,cfg));
      return {setupId:event.setupId, event, decisionCutoff:iso(event.closeMs+grace), lookaheadForReactionMs:300000,
        reactionWindowComplete:cutoff>=event.closeMs+grace+300000,
        optionStatus:checked.some(c=>c.optionStatus==='REPLAY_QUOTED') ? 'REPLAY_QUOTED' : 'OPTION WAIT',
        missing:checked.length ? null : 'NO_DATED_LISTED_CANDIDATE',
        availableOfficialFilings:filings(filingStores,event.symbol,event.closeMs+grace), options:checked};
    })};
  if (allWatches) {
    // One compact row per setup, keyed by the original underlying WATCH; cases retain full evidence.
    report.watchlist = report.cases.map(c => {
      const q=c.options.find(o=>o.selection.startsWith('ATM_') || o.selection==='NEAREST_LISTED_ATM') || c.options[0];
      return {setupId:c.setupId, symbol:c.event.symbol, direction:c.event.direction,
        watchCloseMs:c.event.closeMs, price:c.event.price, rvol:c.event.rvol, optionStatus:c.optionStatus,
        contract:q ? {expiry:q.expiry, side:q.side, strike:q.strike, id:q.id} : null,
        bid:q?.atWatch.bid ?? null, ask:q?.atWatch.ask ?? null, reasons:q?.reasons ?? [c.missing],
        earliestLaterBookMs:q?.firstLaterBookObservation?.r ?? null,
        officialFilingCount:c.availableOfficialFilings.items.length};
    });
  }
  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  return report;
}

if (require.main === module) {
  const args = process.argv.slice(2), allWatches = args.includes('--all');
  const [root, input, out] = args.filter(v => v !== '--all');
  run(path.resolve(root || work),input || path.join(work,'outputs','slow-trend','replay-summary.json'),
    out || path.join(work,'outputs','slow-trend',allWatches ? 'option-watchlist.json' : 'option-replay.json'), allWatches)
    .then(r => console.log(JSON.stringify({watchEvents:r.cases.length, candidates:r.cases.reduce((a,c)=>a+c.options.length,0),
      withOfficialFilings:r.cases.filter(c=>c.availableOfficialFilings.items.length).length})))
    .catch(e => { console.error(e.message); process.exitCode=1; });
}
module.exports = {record, decorate, filings, groupCandidates};
