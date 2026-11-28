'use strict';

const { SlowTrendEngine } = require('./engine');
const STEP = 300000;
const isoDay = ms => new Date(ms + 19800000).toISOString().slice(0, 10);
const fresh = (stamp, at, limit) => Number.isFinite(stamp) && stamp <= at && at - stamp <= limit;

// The producer never awaits journal/filing I/O. Overflow and failed writes stay visible.
class Lane {
  constructor(limit, run, clock = Date.now) {
    this.limit = limit;
    this.run = run;
    this.clock = clock;
    this.queue = [];
    this.busy = false;
    this.lastSuccess = null;
    this.sourceAt = null;
    this.refused = 0;
    this.failed = 0;
    this.lastFault = null;
  }
  offer(item) {
    if (this.queue.length + Number(!!this.inFlight) >= this.limit) {
      this.refused++;
      this.lastFault = { reason: 'QUEUE_FULL', id: item.setupId, at: this.clock() };
      return false;
    }
    this.queue.push(item);
    if (!this.busy) {
      this.busy = true;
      setImmediate(() => this.drain());
    }
    return true;
  }
  async drain() {
    while (this.queue.length) {
      const item = this.queue.shift();
      this.inFlight = item;
      try {
        const result=await this.run(item);
        this.lastSuccess = this.clock();
        this.sourceAt = result && Object.hasOwn(result,'sourceAt') ? result.sourceAt : item.sourceAt ?? item.closeMs;
      } catch (err) {
        this.failed++;
        this.lastFault = { reason: err.message, id: item.setupId, at: this.clock() };
      }
      this.inFlight = null;
    }
    this.busy = false;
  }
  status(now) {
    return { limit: this.limit, queued: this.queue.length, busy: this.busy, refused: this.refused,
      failed: this.failed, lastFault: this.lastFault, ...ages(this.lastSuccess, this.sourceAt, now) };
  }
}

function ages(lastSuccess, sourceAt, now) {
  return { lastSuccess, sourceAt, ageMs: Number.isFinite(sourceAt) && sourceAt<=now ? now-sourceAt : null };
}

// Shared builder owns the minute store and its coverage intervals. Reading five sealed
// minutes does not populate its frozen-answer cache or change the existing scanner.
function readFive(builder, startMs, { now, grace, feedAt, official = false }) {
  if (now < startMs + STEP + grace) return null;
  if (!official && (!(feedAt >= startMs + STEP) || !builder.wsCovered(startMs, startMs + STEP))) return null;
  const minutes = official ? builder._bars : builder._ws.min;
  let bar = null;
  let coveredUntradedMinutes=0;
  for (let i = 0; i < 5; i++) {
    const t = startMs + i * 60000;
    const m = minutes.get(t);
    // WsBars distinguishes a covered interval with no trades from a feed hole.
    // Use only actual trades for OHLC; an official minute missing from disk has no such proof.
    if (!m && !official) { coveredUntradedMinutes++; continue; }
    if (!m || m.t !== t || (official && m.src !== 'rest') ||
        ![m.o,m.h,m.l,m.c].every(v => Number.isFinite(v) && v > 0) ||
        m.h < Math.max(m.o,m.c) || m.l > Math.min(m.o,m.c)) return null;
    const volume = Number.isSafeInteger(m.v) && m.v >= 0 ? m.v : null;
    if (!bar) bar = { startMs, open:m.o, high:m.h, low:m.l, close:m.c, volume, complete:true };
    else {
      bar.high = Math.max(bar.high, m.h);
      bar.low = Math.min(bar.low, m.l);
      bar.close = m.c;
      bar.volume = bar.volume === null || volume === null ? null : bar.volume + volume;
    }
  }
  if (bar) bar.coveredUntradedMinutes=coveredUntradedMinutes;
  return bar;
}

function nearby(contracts, event) {
  const side = event.direction === 'UP' ? 'CE' : 'PE';
  const candidates = contracts.filter(c => c.exchange === 'NSE' && c.instrument === 'OPTSTK' &&
    c.option_type === side && /^\d{4}-\d\d-\d\d$/.test(c.expiry) && c.expiry >= event.day &&
    Number.isFinite(c.strike_price) && c.strike_price > 0 && /^[1-9]\d*$/.test(c.securityId));
  const expiry = candidates.reduce((d,c) => d === null || c.expiry < d ? c.expiry : d, null);
  const ids=new Set(), strikes=new Set(), badIds=new Set(), badStrikes=new Set();
  const current=candidates.filter(c=>c.expiry===expiry);
  for (const c of current) {
    if(ids.has(c.securityId)) badIds.add(c.securityId);
    if(strikes.has(c.strike_price)) badStrikes.add(c.strike_price);
    ids.add(c.securityId); strikes.add(c.strike_price);
  }
  return current.filter(c => c.tracked !== false && !badIds.has(c.securityId) && !badStrikes.has(c.strike_price)).sort((a,b) =>
    Math.abs(a.strike_price-event.price) - Math.abs(b.strike_price-event.price) || a.strike_price - b.strike_price).slice(0,3);
}

function optionEvidence(contract, quote, at, rules) {
  const q = quote || {};
  const bid = q.depth?.buy?.[0]?.price ?? null, ask = q.depth?.sell?.[0]?.price ?? null;
  const book = q.depthOk === true && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid &&
    q.depth.buy[0].quantity > 0 && q.depth.sell[0].quantity > 0;
  const spreadPct = book ? 200*(ask-bid)/(ask+bid) : null;
  const priceOk = q.priceCurrent === true && q.last_price > 0 && fresh(q.priceAt,at,rules.maxAgeMs) &&
    fresh(q.exchangeMs,at,rules.maxAgeMs);
  const bookOk = q.depthCurrent === true && fresh(q.depthAt,at,rules.maxAgeMs);
  const reason = !rules.identityVerified ? 'CONTRACT_IDENTITY_STALE' : !priceOk ? 'PRICE_STALE' :
    !bookOk || !book ? 'BOOK_MISSING_OR_STALE' : spreadPct > rules.maxSpreadPct ? 'WIDE_SPREAD' : null;
  return { id: String(contract.securityId), expiry: contract.expiry, strike: contract.strike_price,
    type: contract.option_type, checkedAt:at, quoteTime:q.exchangeMs ?? null, priceReceivedAt:q.priceAt ?? null,
    depthReceivedAt:q.depthAt ?? null, bid, ask, spreadPct, ltp:priceOk ? q.last_price : null,
    volume:q.depthCurrent && fresh(q.depthAt,at,rules.maxAgeMs) && Number.isSafeInteger(q.volume) ? q.volume : null,
    oi:q.oiCurrent && fresh(q.oiAt,at,rules.maxAgeMs) && Number.isSafeInteger(q.oi) ? q.oi : null,
    status: reason ? 'OPTION WAIT' : 'QUOTED', reason };
}

class ShadowPath {
  constructor({clock=Date.now, journal, news, contracts, quote, rules, capacity=512}) {
    this.clock = clock;
    this.capacity = capacity;
    this.states = new Map();
    this.rows = new Map();
    this.pending = new Map();
    this.stages = {};
    this.failures = {};
    this.contracts = contracts;
    this.quote = quote;
    this.rules = rules;
    this.journal = new Lane(capacity * 2, journal, clock);
    this.news = new Lane(capacity, async event => {
      const item = await news(event);
      if (item) this.annotate(event, { type:'NEWS', news:item, sourceAt:item.publishedAt });
      return {sourceAt:item?.publishedAt ?? null};
    }, clock);
    this.options = new Lane(capacity, event => this.openOptions(event), clock);
  }
  note(stage, at, sourceAt) {
    const previous=this.stages[stage];
    this.stages[stage] = { at, sourceAt:Number.isFinite(sourceAt) ?
      Math.max(previous?.sourceAt ?? 0,sourceAt) : previous?.sourceAt ?? null };
  }
  fault(stage, reason) {
    const prev = this.failures[stage];
    this.failures[stage] = { count:(prev?.count || 0)+1, reason, at:this.clock() };
  }
  setUniverse(symbols) {
    const unique = new Set(symbols);
    if (unique.size > this.capacity) throw Error('SHADOW_UNIVERSE_CAPACITY');
    for (const s of this.states.keys()) if (!unique.has(s)) {
      this.states.delete(s); this.rows.delete(s); this.pending.delete(s);
    }
    for (const s of unique) if (!this.states.has(s)) this.states.set(s,new SlowTrendEngine(s));
  }
  gap(symbol, reason, status='GAP') {
    this.states.get(symbol)?.markGap(reason);
    this.pending.delete(symbol);
    this.rows.set(symbol, { symbol, status, reason, asOfMs:this.clock() });
  }
  ingest(symbol, bar, ctx, times={}) {
    const engine = this.states.get(symbol);
    if (!engine) return null;
    const result = engine.onBar(bar,ctx);
    const now = this.clock();
    if (ctx.silent) return result;
    if (result.reason === 'DUPLICATE') return result;
    const accepted = !['STALE','GAP'].includes(result.status) && engine.lastBar?.startMs === bar.startMs;
    if (accepted) {
      this.note('candle',now,result.closeMs);
      this.note('scanner',now,result.closeMs);
    } else this.pending.delete(symbol);
    const stamps = { marketAt:times.marketAt ?? null, receivedAt:times.receivedAt ?? null,
      candleCloseAt:result.closeMs, calculatedAt:now, signalAt:result.event ? now : null,
      shadowSentAt:null, alertSentAt:null, alertDeliveredAt:null };
    const prev = this.rows.get(symbol);
    const row = { symbol, ...result, ...stamps };
    if (prev && engine.active?.id && prev.setupId === engine.active.id) {
      Object.assign(row,{ setupId:prev.setupId, firstWatch:prev.firstWatch, options:prev.options,
        optionStatus:prev.optionStatus, reaction:prev.reaction, news:prev.news, basis:prev.basis });
    }
    this.rows.set(symbol,row);
    if (!result.event) return result;
    const event = { ...result.event, ...stamps, mode:'SHADOW' };
    row.setupId = event.setupId;
    const first = event.type === 'WATCH' || event.type === 'LATE';
    if (first) {
      row.firstWatch = event;
      row.optionStatus = 'OPTION WAIT';
      row.news = null;
      row.basis = 'કિંમત આધારિત WATCH';
      this.pending.delete(symbol);
      if (event.type === 'WATCH') {
        // Local observation only. There is no external notification transport.
        this.options.offer(event);
      }
      this.news.offer(event);
    } else if (event.type === 'CANCELLED') this.pending.delete(symbol);
    if (this.journal.offer(event) && event.type==='WATCH') {
      row.shadowSentAt = event.shadowSentAt = this.clock();
      this.note('shadowOutbox',event.shadowSentAt,event.closeMs);
    }
    return result;
  }
  annotate(event, extra) {
    const row = this.rows.get(event.symbol);
    if (!row || row.setupId !== event.setupId) return false;
    if (extra.news) row.news = extra.news;
    if (extra.options) { row.options = extra.options; row.optionStatus = extra.optionStatus; }
    if (extra.reaction) { row.reaction = extra.reaction; row.optionStatus = extra.reaction.status; }
    this.journal.offer({ ...event, ...extra, observedMs:this.clock() });
    return true;
  }
  openOptions(event) {
    const row = this.rows.get(event.symbol);
    if (!row || row.setupId !== event.setupId || !this.states.get(event.symbol)?.active) return;
    const at = this.clock();
    const { list, verified } = this.contracts(event.symbol, event.day);
    const selected = nearby(list,event);
    const rules = { ...this.rules, identityVerified:verified };
    const options = selected.map(c => optionEvidence(c,this.quote(c,at),at,rules));
    this.pending.set(event.symbol,{ event, selected, rules, options });
    this.annotate(event,{ type:'OPTION_CHECK', options, optionStatus:options.some(o=>o.status==='QUOTED')?'QUOTED':'OPTION WAIT' });
    const sourceAt=Math.max(...options.map(q=>q.quoteTime || 0),0) || null;
    if(sourceAt!==null) this.note('optionCache',at,sourceAt);
    return {sourceAt};
  }
  checkReactions() {
    const at = this.clock();
    for (const [symbol,p] of this.pending) {
      if (isoDay(at) !== p.event.day) { this.pending.delete(symbol); continue; }
      for (let i=0;i<p.selected.length;i++) {
        const c=p.selected[i], first=p.options[i];
        const q=optionEvidence(c,this.quote(c,at),at,p.rules);
        if (!fresh(q.depthReceivedAt,at,this.rules.maxAgeMs) ||
            !(q.depthReceivedAt > Math.max(p.event.observedMs,first.depthReceivedAt ?? 0)) ||
            !Number.isFinite(q.spreadPct) || (first.bid === q.bid && first.ask === q.ask)) continue;
        const reaction = { ...q, firstWatchCloseMs:p.event.closeMs,
          kind:'FIRST_OBSERVED_BOOK_CHANGE',
          midChange:first.spreadPct!==null ? ((q.bid+q.ask)-(first.bid+first.ask))/2 : null };
        this.annotate(p.event,{ type:'OPTION_REACTION', reaction, sourceAt:q.depthReceivedAt });
        this.note('optionCache',at,q.depthReceivedAt);
        this.pending.delete(symbol);
        break;
      }
    }
  }
  status() {
    const now = this.clock();
    const stages = {};
    for (const name of ['feed','validation','candle','scanner','shadowOutbox','optionCache','dashboard']) {
      const mark = this.stages[name];
      stages[name] = ages(mark?.at ?? null,mark?.sourceAt ?? null,now);
    }
    return { mode:'SHADOW', asOfMs:now, stages, failures:this.failures, journal:this.journal.status(now),
      news:this.news.status(now), optionLane:this.options.status(now), symbols:this.states.size, rows:[...this.rows.values()] };
  }
}
module.exports={ ShadowPath, Lane, readFive, nearby, optionEvidence, isoDay, STEP };
