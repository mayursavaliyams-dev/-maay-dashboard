# Stock Paper implementation contract (Codex, owner approved 2026-10-15)

All mutations are PAPER ONLY and wrapped by injected `control(action)`. GETs do not fetch broker data or create reports. Common errors `{ok:false,code,reason}`. Missing numeric data is null.

## HTTP (root owns stock-paper.mount.js and server mount)
- GET `/api/stock-paper/universe` => `{ok:true,symbols:[string]}`
- GET `/api/stock-paper/movement/universe` => `{ok:true,indices:[string]}`. Supported/configured index observation only, no expansion of stock order/report universe; `Cache-Control: no-store`.
- GET `/api/stock-paper/movement?symbol=` => `{ok:true,info:'INFO_ONLY',version,symbol,tfMin:3,status:'DETECTED'|'WAIT'|'UNAVAILABLE',direction:'UP'|'DOWN'|null,studySide:'CALL'|'PUT'|'WAIT',asOf,lastClosedAt,source,closedBars,metrics,reasons:[],missing:[],thresholds}`. Read-only held FINAL candles; no broker fetch or order side effect. Details in `docs/STOCK-PAPER-MOVEMENT.md`.
- GET `/api/stock-paper/contracts?symbol=&expiry=` => `{ok:true,symbol,expiries:[string],expiry,spot,contracts:[Contract]}`
- GET `/api/stock-paper/quote?symbol=&expiry=&strike=&type=&securityId=` => `{ok:true,contract,quote,checks,canBuy,reason}`; quote includes bid,ask,bidQty,askQty,ltp,depthAt,oi,oiAt,priceAt,ageMs,source. UI missing data => dash, never zero.
- GET `/api/stock-paper/state` => `{ok:true,paper:true,now,session,limits,orders:[],positions:[],closed:[],aiStatus}`; engine state owns all except aiStatus.
- POST `/api/stock-paper/watch` `{contract:Contract}` => `{ok,reason}`; market interest only, no order.
- POST `/api/stock-paper/orders` `{requestId,contract:Contract,lots,mode:'LIVE'|'LIMIT',limitPrice,maxAsk}` => `{ok,order?,position?,code?,reason?}`. LIVE maxAsk is displayed ask, server rejects price increase. LIMIT fills at ask<=limit, never reprices.
- POST `/api/stock-paper/orders/:id/cancel` `{requestId}` => `{ok,...}`
- POST `/api/stock-paper/positions/:id/close` `{requestId}` => `{ok,...}`
- POST `/api/stock-paper/reports` `{symbol,expiry,newsDays:7,requestId}` => `{ok:true,id,status}`; asynchronous saved job, existing identical evidence reused.
- GET `/api/stock-paper/reports/:id` => `{ok:true,report}`. Report fields below. UI polls until COMPLETE/PARTIAL/FAILED, factual report retained when AI unavailable.
- GET `/api/stock-paper/reports/latest?symbol=&expiry=` => `{ok:true,report|null}`. Read-only saved-report lookup; the UI restores the latest matching factual report after page reload or stock/expiry selection.
- GET `/api/stock-paper/reports/:id/markdown` returns attachment text/markdown for saved report (root exports).

Contract = `{symbol,securityId,segment:'NSE_FNO',instrument:'OPTSTK',expiry,strike,type:'CE'|'PE',lot,tick}`. Require exact identity matching authoritative master. Default selected expiry > today, ATM, one lot; user chooses CE/PE. All timestamps ms or explicit ISO, session dates YYYY-MM-DD IST.

Movement additionally returns `instrumentKind:'STOCK'|'INDEX'`, `basis:'STOCK_PRICE_VOLUME'|'INDEX_PRICE_ONLY'`, `volumeApplicable:boolean`. Index version is `one-side-index-v1`; volume metrics and applicable thresholds are null. Calendar/session/FINAL/history/price rules still apply. Index observation never changes paper contracts, news report selection or order controls.

## Module boundaries
- Paper agent owns `stock-paper-engine.js`, `stock-paper-market.js`, additive depth/OI/price freshness in `dhan-tick-feed.js`, subscription hooks in subscription-manager*.js and own tests. Exports `create(opts)` for both. Market: `universe()`, `contracts(symbol,expiry)`, `resolve(contract)`, `quote(contract)`, `eligibility(symbol,at)`, `watch(contract)`, `protect(contracts)`. Engine: `state()`, `createOrder(input)`, `cancel(id,input)`, `close(id,input)`, `tick()`, `start()`, `stop()`, `interests()`. Engine injected market/gate/config/clock/dir, default production wiring permitted. market.quote returns normalized quote with freshness independent of unrelated ticks. No timer until start().
- Report-data agent owns `stock-report-data.js` and own tests. Export `create(opts)` => `{build({symbol,expiry,newsDays:7,now?}), status?}`. `build` async, invoked only from authorized report POST job; archive fetch permitted here, bounded single-flight daily cache. Does not call AI or place orders.
- Root owns `openai-stock-report.js`, report service/persistence, mount, server, spend integration, launcher, docs/merge/activation.
- UI agent owns public/stock-paper.html, public/js/stock-paper.js, optional CSS, sidebar rail and UI tests. Use above endpoints; report UI defensive to missing optional fields. No production POST verification, fixture tests only.

Report factual data: `{symbol,expiry,asOf,newsWindow:{from,to},sessions:[day1,day2],baselineDay,sources:[{id,url,title,source,publishedAt,firstSeenAt,kind}],news:[{id,title,summary,details?,sourceId,publishedAt,firstSeenAt,kind,partial?,correction?}],futures:{rows:[{day,expiry,price,priceChangePct,oi,oiChange,oiChangePct,buildUp}],aggregate:[],missing:[]},options:{expiry,rows:[{day,strike,type,oi,oiChange,oiChangePct,premium,premiumChangePct}],daily:[{day,ceOi,peOi,pcr,coverage}],missing:[]},intraday:{asOf,futures?,options?,coverage,missing:[]},upcoming:[],missing:[],coverage:{...}}`. Schema additive; dates/sources/units explicit. Buildup only same-expiry FUTSTK; option OI is not buying/writing evidence. Old all-expiry OI plus near-price must not be classified.

Saved report extends factual data with `{id,status:'GENERATING'|'COMPLETE'|'PARTIAL'|'FAILED',generatedAt,evidenceHash,ai:{status:'PENDING'|'READY'|'UNAVAILABLE',model,summary?,events?:[],oiExplanation?:[],positives?:[],negatives?:[],uncertainties?:[],reason?,usage?}}`. Narrative items are `{text,sourceIds:[]}`. AI claims only provided evidence; model no tools, no orders. Required inputs absent stay unavailable.

Paper lifecycle: exact lot/tick, 5s depth max, capital 25k and existing shared risk limits, entry09:30-14:00 IST calendar+ban checks, SL30% target60%,15:15 close until15:30 unresolved. Pending no risk reservation; gate only at fill. At restart cancel pending, restore open with gap; no retrospective fills. Persist before acknowledging; duplicate input keys stable. Bid execution only; exits do not apply entry premium/ATM floor. Keep no-quote P&L null. Tests isolated temp dirs.
