'use strict';
/** Manual long stock-option PAPER book. No broker/order API. A persisted fill
 * intent bridges the shared gate and this book; recovery never invents ticks. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sw = require('./safe-write');
const liquidity = require('./liquidity-gate');
const { dataDir } = require('./data-paths');
const { dayOf } = require('./stock-paper-market');
const NAME = 'stock-paper';
const clone = (x) => JSON.parse(JSON.stringify(x));
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const round = (x) => Math.round(x * 100) / 100;
const onTick = (p, tick) => num(p) && p > 0 && num(tick) && tick > 0 && Math.abs(p / tick - Math.round(p / tick)) < 0.0001;
const fail = (code, reason, more = {}) => ({ ok: false, code, reason, ...more });
const stable = (x) => JSON.stringify(x, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
const hhmm = (x) => { if (!/^\d{2}:\d{2}$/.test(x || '')) throw new Error('Invalid session config'); return Number(x.slice(0,2)) * 60 + Number(x.slice(3)); };
const savedContract = (c) => c && typeof c.symbol==='string' && /^\d+$/.test(c.securityId) && c.segment==='NSE_FNO' && c.instrument==='OPTSTK' && /^\d{4}-\d{2}-\d{2}$/.test(c.expiry) && ['CE','PE'].includes(c.type) && num(c.strike) && c.strike>0 && Number.isSafeInteger(c.lot) && c.lot>0 && num(c.tick) && c.tick>0;
function validBook(b) {
  if(!b || b.version!==1 || !['orders','positions','closed'].every(k=>Array.isArray(b[k])) || !b.requests || typeof b.requests!=='object' || Array.isArray(b.requests))return false;
  const ids=new Set();
  for(const r of b.orders){if(!r||typeof r.id!=='string'||ids.has(r.id)||!savedContract(r.contract)||!Number.isSafeInteger(r.lots)||r.lots<1||!['PENDING','FILLING','FILLED','CANCELLED','REJECTED'].includes(r.status))return false;ids.add(r.id);}
  ids.clear();
  for(const p of [...b.positions,...b.closed]){if(!p||typeof p.id!=='string'||ids.has(p.id)||!savedContract(p.contract)||!Number.isSafeInteger(p.lots)||p.lots<1||p.qty!==p.lots*p.contract.lot||!num(p.entryPrice)||p.entryPrice<=0||!num(p.openedAt)||typeof p.gateId!=='string'||!p.gateId)return false;ids.add(p.id);}
  return true;
}

function create(o = {}) {
  const now = o.now || (() => Date.now());
  const market = o.market || require('./stock-paper-market').create({ now });
  const gate = o.gate || require('./paper-gate').default();
  const config = o.config || (() => require('./option-config').get());
  const execution = o.execution || (() => require('./execution-config').get('STOCK_PAPER'));
  const calendar = o.calendar || require('./market-calendar');
  const dir = o.dir || dataDir('stock-paper', 'STOCK_PAPER_DIR');
  const file = path.join(dir, 'state.json');
  const write = o.write || ((s) => { fs.mkdirSync(dir, { recursive: true }); sw.writeJsonSync(file, s, { pretty: true }); });
  let book = { version: 1, orders: [], positions: [], closed: [], requests: {}, recoveredAt: null };
  let timer = null, fatal = null, busy = false, currentRequest = null, subscriptionStatus = null; const provisional = new Set();
  try { book = sw.readJsonSync(file, { fallback: book, onRecover: () => { throw new Error('Paper ledger backup recovery requires review'); } }); }
  catch (e) { if (e.code !== 'ENOENT') fatal = `Unreadable paper ledger: ${e.message}`; }
  if (!validBook(book)) fatal = 'Invalid paper ledger schema';
  if (fatal) book = { version: 1, orders: [], positions: [], closed: [], requests: {}, recoveredAt: null };
  function commit(next) { try { write(next); book = next; } catch (e) { fatal = `Paper persistence failed: ${e.message}`; throw e; } }
  function cfg() { const c = typeof config === 'function' ? config() : config; if (!c || !c.option_trade || !c.session || !c.risk) throw new Error('Paper config unavailable'); return c; }
  function session(t = now()) {
    const c = cfg(), day = dayOf(t), minute = Math.floor(((t + 330 * 60000) % 86400000) / 60000);
    const covered = calendar.yearCovered(day) === true, tradingDay = covered && calendar.isTradingDay(day) === true;
    const open = hhmm(c.session.open), end = hhmm(c.session.close);
    const entryStart = Math.max(570, hhmm(c.session.entry_start));
    const entryEnd = Math.min(840, hhmm(c.session.no_new_after), hhmm(c.session.entry_end));
    const exchange = typeof calendar.sessionAt === 'function' ? calendar.sessionAt(t,{segment:'NSE_FNO'}) : null;
    const policy = exchange ? require('./strategy-session').regularSession(exchange) : null;
    const sessionPermits = policy ? policy.inMarketHours === true : tradingDay;
    return { day, minute, covered, tradingDay, exchangeOpen:exchange?.inMarketHours ?? null,
      sessionStatus:policy?.status || null, strategySessionSupported:policy?.strategySessionSupported ?? null,
      open: sessionPermits && minute >= open && minute < end,
      entryOpen: sessionPermits && minute >= entryStart && minute < entryEnd, entryStart, entryEnd,
      squareOff: Math.min(915, hhmm(c.session.square_off)), close: end };
  }
  function limits() { const c = cfg(); return { capitalPerTrade: Math.min(25000, c.option_trade.capital_per_trade), slPct: c.option_trade.sl_pct, targetPct: c.option_trade.target_pct, maxDepthAgeMs: 5000, pendingMax: 20, ...c.risk }; }
  function intentGuard(c, lots, t) {
    const s = session(t), lim = limits();
    if (!Number.isSafeInteger(lots) || lots < 1 || !Number.isSafeInteger(lots * c.lot)) return fail('BAD_LOTS','Lots must be positive whole lots');
    if (!num(lim.capitalPerTrade) || lim.capitalPerTrade <= 0 || !num(lim.slPct) || lim.slPct <= 0 || lim.slPct >= 100 || !num(lim.targetPct) || lim.targetPct <= 0) return fail('CONFIG_INVALID','Capital/stop/target config is invalid');
    if (!s.entryOpen) return fail('ENTRY_SESSION','New entries only 09:30–14:00 IST on a covered trading day');
    if (c.expiry <= s.day) return fail('EXPIRY_BLOCK','Stock option expiry-day/new expired entries are blocked');
    const e = market.eligibility(c.symbol,t);
    if (!e || e.day !== s.day || e.eligible !== true) return fail('ELIGIBILITY_UNKNOWN',e && e.reason || 'Today\'s F&O eligibility is unavailable');
    if (e.banned !== false) return fail(e.banned === true ? 'FNO_BAN' : 'BAN_UNKNOWN',e.reason || 'Today\'s ban check does not permit new positions');
    return { ok: true };
  }
  function fresh(q, t) { return q && q.connectionFresh === true && num(q.depthAt) && q.depthAt <= t && t - q.depthAt <= 5000 && dayOf(q.depthAt) === dayOf(t); }
  function inspect(contract, lots = 1) {
    const r = market.resolve(contract); if (!r.ok) return { ...r, canBuy:false, checks:[], quote:null };
    const c = r.contract, t = now(), q = market.quote(c), g = intentGuard(c,lots,t), checks = [];
    const add = (name, pass, reason) => checks.push({ name, pass:!!pass, detail:reason });
    add('entry',g.ok,g.reason || 'Entry date/session/eligibility/ban permit');
    add('master',q.masterFresh === true,'Master must be from today and available by now');
    add('freshDepth',fresh(q,t),'Current-connection book must be from this session and <=5 seconds old');
    add('tick',onTick(q.ask,c.tick) && onTick(q.bid,c.tick),'Bid/ask must align to the authoritative tick');
    const ex = typeof execution === 'function' ? execution() : execution;
    const configuredSpread=cfg().gates && cfg().gates.max_spread_pct;
    const liq = liquidity.check({ book:q,quantity:lots*c.lot,side:'BUY',strike:c.strike,atmStrike:q.atmStrike,strikeStep:q.strikeStep,
      cfg:{...ex,EXEC_MAX_REL_SPREAD:Math.min(ex.EXEC_MAX_REL_SPREAD,num(configuredSpread)?configuredSpread/100:ex.EXEC_MAX_REL_SPREAD),EXEC_MAX_QUOTE_AGE_MS:Math.min(5000,ex.EXEC_MAX_QUOTE_AGE_MS)},now:t,quoteAt:q.depthAt });
    checks.push(...liq.checks);
    add('capital',num(q.ask) && q.ask * lots * c.lot <= limits().capitalPerTrade,`Premium outlay must be <= ₹${limits().capitalPerTrade}`);
    const bad = checks.filter((x) => !x.pass);
    return {ok:true,contract:c,quote:q,checks,canBuy:bad.length===0,reason:bad.length?bad.map((x)=>x.detail).join('; '):null};
  }
  function interests() { return [...book.positions.map((p)=>p.contract),...book.orders.filter((r)=>r.status==='PENDING'||r.status==='FILLING').map((r)=>r.contract)]; }
  function protect() { try { subscriptionStatus = market.protect(interests()); } catch (_) { subscriptionStatus = {ok:false,reason:'Subscription protection unavailable; fresh executable quotes still required'}; } }
  function openIds() { return [...book.positions.map((p)=>p.gateId),...book.closed.filter((p)=>!p.gateSynced).map((p)=>p.gateId),...provisional].filter(Boolean); }
  function positionFrom(order, gateId, recovered = false) {
    const f=order.fillIntent;
    return {id:`p-${order.id}`,orderId:order.id,contract:clone(order.contract),lots:order.lots,qty:order.lots*order.contract.lot,
      entryPrice:f.price,entryCost:round(f.price*order.lots*order.contract.lot),openedAt:f.at,gateId,status:'OPEN',
      stopPrice:f.price*(1-f.slPct/100),targetPrice:f.price*(1+f.targetPct/100),slPct:f.slPct,targetPct:f.targetPct,
      exitRequested:null,recoveryGap:recovered?{detectedAt:now(),reason:'Process restart; no retrospective fills or marks'}:null};
  }
  function syncExits() {
    for(const p of book.closed.filter((x)=>!x.gateSynced)) {
      const r=gate.exit({engine:NAME,id:p.gateId,pnl:p.pnl,at:p.closedAt,reason:p.exitReason});
      if(r && r.ok) {const n=clone(book);n.closed.find((x)=>x.id===p.id).gateSynced=true;commit(n);}
    }
  }
  // Recover before registering: the shared gate must not sweep an in-flight
  // durable intent as a vanished position. Never replay a pending limit order.
  if (!fatal && (book.positions.length || book.orders.some((r)=>['PENDING','FILLING'].includes(r.status)) || book.closed.some((r)=>!r.gateSynced))) {
    try {
      const n=clone(book), gs=gate.status({at:now()});
      if(!gs || gs.ok===false || !Array.isArray(gs.openGated)) throw new Error('Shared risk ledger unavailable during recovery');
      const entryRows=gate.risk && typeof gate.risk.ownRecords==='function' ? gate.risk.ownRecords({toDay:dayOf(now())}).flatMap((r)=>r.entries) : gs.openGated;
      const openGateIds=new Set(gs.openGated.map((g)=>g.id));
      for(const r of n.orders.filter((x)=>['PENDING','FILLING'].includes(x.status))) {
        const orphan=entryRows.find((g)=>openGateIds.has(g.id) && g.source===NAME && g.meta && g.meta.key===r.id);
        if(r.status==='FILLING' && r.fillIntent && orphan) {n.positions.push(positionFrom(r,orphan.id,true));r.status='FILLED';r.gateId=orphan.id;r.positionId=`p-${r.id}`;r.reason='Recovered durable fill intent from shared gate';}
        else {r.status='CANCELLED';r.reason='RESTART_CANCELLED: pending orders are never replayed';r.updatedAt=now();}
      }
      for(const p of n.positions) p.recoveryGap={detectedAt:now(),reason:'Process restart; no retrospective fills or marks'};
      n.recoveredAt=now();commit(n);
    } catch(e) {fatal=`Recovery blocked: ${e.message}`;}
  }
  if (!fatal) gate.register(NAME,openIds);
  function request(kind,input,fn) {
    if(fatal) return fail('PERSISTENCE_BLOCKED',fatal);
    if(busy) return fail('BUSY','Another paper transition is in progress');
    const key=input && input.requestId;
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(key))return fail('REQUEST_ID','A stable requestId of 8–100 letters, numbers, _ or - is required');
    const hash=crypto.createHash('sha256').update(stable({kind,...input})).digest('hex');
    const old=book.requests[key];
    if(old) {
      if(old.hash!==hash)return fail('IDEMPOTENCY_CONFLICT','requestId was already used for different input');
      if(old.result)return {...clone(old.result),duplicate:true};
      const order=book.orders.find((r)=>r.requestId===key);
      return {ok:false,code:'RECOVERED_REQUEST',reason:'An interrupted request is already recorded; inspect the saved state before a new action',duplicate:true,order:clone(order||null)};
    }
    busy=true;
    try {const intent=clone(book);intent.requests[key]={hash,result:null,at:now()};commit(intent);currentRequest=key;const result=fn();const n=clone(book);n.requests[key]={hash,result:clone(result),at:now()};commit(n);return result;}
    catch(e){return fail('PERSISTENCE_BLOCKED',fatal||e.message);}finally{busy=false;currentRequest=null;protect();}
  }
  function attemptFill(id) {
    let order=book.orders.find((r)=>r.id===id);if(!order||order.status!=='PENDING')return;
    const t=now(), r=market.resolve(order.contract);
    const common=r.ok?intentGuard(r.contract,order.lots,t):r;
    if(!common.ok){const n=clone(book),a=n.orders.find((x)=>x.id===id);a.status='CANCELLED';a.reason=common.reason;a.updatedAt=t;commit(n);return;}
    const check=inspect(order.contract,order.lots),q=check.quote;
    const within=q && num(q.ask) && q.ask <= (order.mode==='LIMIT'?order.limitPrice:order.maxAsk)+1e-8;
    if(!check.canBuy||!within){const reason=!check.canBuy?check.reason:order.mode==='LIVE'?'ASK_INCREASED: ask exceeds the displayed maximum':'WAIT_LIMIT: ask is above the unchanged limit';if(order.mode==='LIMIT'&&order.reason===reason)return;const n=clone(book),a=n.orders.find((x)=>x.id===id);a.reason=reason;if(order.mode==='LIVE')a.status='REJECTED';a.updatedAt=t;commit(n);return;}
    const n=clone(book),a=n.orders.find((x)=>x.id===id),lim=limits();
    a.status='FILLING';a.fillIntent={price:q.ask,depthAt:q.depthAt,at:t,slPct:lim.slPct,targetPct:lim.targetPct};commit(n);
    const g=gate.tryEnter({engine:NAME,symbol:a.contract.symbol,key:a.id,at:t,meta:{paper:true,securityId:a.contract.securityId}});
    if(!g||!g.allow||g.enforced!==true||!g.id){const b=clone(book),v=b.orders.find((x)=>x.id===id);v.status=order.mode==='LIVE'?'REJECTED':'PENDING';v.reason=`RISK_GATE: ${g && g.reasons && g.reasons.join('; ') || 'Shared risk enforcement unavailable'}`;delete v.fillIntent;commit(b);return;}
    provisional.add(g.id);
    const next=clone(book),filled=next.orders.find((x)=>x.id===id),p=positionFrom(filled,g.id);
    filled.status='FILLED';filled.positionId=p.id;filled.gateId=g.id;filled.updatedAt=t;filled.reason=null;next.positions.push(p);commit(next);provisional.delete(g.id);
  }
  function createOrder(input={}) {return request('ORDER',input,()=>{
    const resolved=market.resolve(input.contract);if(!resolved.ok)return resolved;
    const c=resolved.contract,g=intentGuard(c,input.lots,now());if(!g.ok)return g;
    if(!['LIVE','LIMIT'].includes(input.mode))return fail('BAD_MODE','mode must be LIVE or LIMIT (both PAPER only)');
    const bound=input.mode==='LIMIT'?input.limitPrice:input.maxAsk;
    if(!onTick(bound,c.tick))return fail('BAD_PRICE','Positive limit/maxAsk aligned to the contract tick is required');
    if(bound*input.lots*c.lot>limits().capitalPerTrade)return fail('CAPITAL','Order maximum premium exceeds capital per trade');
    if(book.orders.filter((x)=>x.status==='PENDING').length>=20)return fail('PENDING_LIMIT','Cancel an existing pending order first');
    const order={id:crypto.randomUUID(),requestId:currentRequest,createdAt:now(),updatedAt:now(),contract:c,lots:input.lots,mode:input.mode,status:'PENDING',limitPrice:input.mode==='LIMIT'?bound:null,maxAsk:input.mode==='LIVE'?bound:null,reason:null};
    const n=clone(book);n.orders.push(order);commit(n);try{subscriptionStatus=market.watch(c);}catch(_){subscriptionStatus={ok:false,reason:'Contract watch unavailable'};}attemptFill(order.id);
    const saved=book.orders.find((x)=>x.id===order.id);return {ok:saved.status!=='REJECTED'&&saved.status!=='CANCELLED',paper:true,order:clone(saved),position:clone(book.positions.find((p)=>p.orderId===order.id)||null),...(saved.status==='REJECTED'?{code:'ENTRY_REJECTED',reason:saved.reason}:{})};
  });}
  function cancel(id,input={}){return request('CANCEL',{...input,id},()=>{const order=book.orders.find((r)=>r.id===id);if(!order)return fail('NOT_FOUND','Order not found');if(order.status!=='PENDING')return fail('NOT_PENDING','Only a pending order can be cancelled');const n=clone(book),r=n.orders.find((x)=>x.id===id);r.status='CANCELLED';r.reason='USER_CANCELLED';r.updatedAt=now();commit(n);return{ok:true,order:clone(r)};});}
  function exitQuote(p,t) {
    const q=market.quote(p.contract),s=session(t);
    const valid=s.open && p.contract.expiry>=s.day && fresh(q,t) && onTick(q.bid,p.contract.tick) && num(q.bidQty) && q.bidQty>=p.qty && !(num(q.ask)&&q.ask<q.bid);
    return {q,valid,reason:valid?null:!s.open?'Market closed; awaiting executable session book':p.contract.expiry<s.day?'Expired unresolved position; settlement is not fabricated':'Fresh bid and sufficient bid quantity unavailable'};
  }
  function attemptExit(id,reason) {
    const p=book.positions.find((r)=>r.id===id);if(!p)return false;
    const t=now(),x=exitQuote(p,t);
    if(!x.valid){const s=session(t),status=s.minute>=s.close||s.day>dayOf(p.openedAt)||p.contract.expiry<s.day?'UNRESOLVED':'EXIT_PENDING';if(p.exitRequested&&p.status===status&&p.reason===x.reason)return false;const n=clone(book),v=n.positions.find((r)=>r.id===id);v.exitRequested=v.exitRequested||{at:t,reason};v.status=status;v.reason=x.reason;commit(n);return false;}
    const n=clone(book),closed={...p,status:'CLOSED',exitPrice:x.q.bid,exitDepthAt:x.q.depthAt,closedAt:t,exitReason:reason,pnl:round((x.q.bid-p.entryPrice)*p.qty),pnlBasis:'GROSS bid minus ask; broker fees not modelled',gateSynced:false};
    n.positions=n.positions.filter((r)=>r.id!==id);n.closed.push(closed);commit(n);syncExits();return true;
  }
  function close(id,input={}){return request('CLOSE',{...input,id},()=>{const p=book.positions.find((r)=>r.id===id);if(!p)return fail('NOT_FOUND','Open position not found');const done=attemptExit(id,'MANUAL');return {ok:true,paper:true,status:done?'CLOSED':'WAIT',position:clone(book.positions.find((r)=>r.id===id)||book.closed.find((r)=>r.id===id))};});}
  function tick(){
    if(fatal||busy)return fail('PERSISTENCE_BLOCKED',fatal||'Transition in progress');busy=true;
    try{
      syncExits();const t=now(),s=session(t);
      for(const p of [...book.positions]) {
        const x=exitQuote(p,t);let why=p.exitRequested&&p.exitRequested.reason;
        if(!why&&(s.day>dayOf(p.openedAt)||s.minute>=s.squareOff))why='SQUARE_OFF';
        if(!why&&fresh(x.q,t)&&num(x.q.bid)&&x.q.bid>0){if(x.q.bid<=p.stopPrice)why='STOP';else if(x.q.bid>=p.targetPrice)why='TARGET';}
        if(why)attemptExit(p.id,why);
      }
      for(const order of [...book.orders])if(order.status==='PENDING')attemptFill(order.id);
      protect();return{ok:true};
    }catch(e){return fail('PERSISTENCE_BLOCKED',fatal||e.message);}finally{busy=false;}
  }
  function state(){
    let s=null,lim=null,error=fatal;try{s=session();lim=limits();}catch(e){error=error||e.message;}
    const positions=book.positions.map((p)=>{let x=null;try{x=exitQuote(p,now());}catch(_){error=error||'Position quote unavailable';}return{...clone(p),mark:x&&x.valid?x.q.bid:null,unrealized:x&&x.valid?round((x.q.bid-p.entryPrice)*p.qty):null};});
    return{ok:!error,paper:true,now:now(),session:s,limits:lim,orders:clone(book.orders),positions,closed:clone(book.closed),error,subscriptionStatus,recoveredAt:book.recoveredAt,pnlBasis:'GROSS executable bid minus entry ask; fees not modelled'};
  }
  function start(){if(timer)return;protect();timer=setInterval(tick,1000);timer.unref?.();}
  function stop(){if(timer)clearInterval(timer);timer=null;}
  return{state,createOrder,cancel,close,tick,start,stop,interests,inspect,file};
}
module.exports={create,NAME,onTick};
