'use strict';
// PAPER-only control surface. Reads never fetch a quote or generate a report.
function mount(app,o={}) {
  if(typeof o.control!=='function')throw new Error('Stock Paper requires the existing control gate');
  if(!o.gate)throw new Error('Stock Paper requires the shared paper risk gate');
  const market=o.market||require('./stock-paper-market').create(o.marketOptions||{});
  const engine=o.engine||require('./stock-paper-engine').create({...o.engineOptions,market,gate:o.gate});
  const movement=o.movement||require('./stock-paper-movement').create({market,...o.movementOptions});
  const movementAlerts=o.movementAlerts||require('./stock-paper-alerts').create({market,movement,inbox:o.inbox||new (require('./alerts').Alerts)(),...o.alertOptions});
  const reports=o.reports||require('./stock-report-service').create({dataOptions:{universe:()=>market.universe().symbols,...o.dataOptions},...o.reportOptions});
  const base='/api/stock-paper';
  const reply=(res,result)=>res.status(result?.ok===false?(result.code==='GENERATION_BUSY'||result.code==='REQUEST_ID_CONFLICT'?409:400):200).json(result);
  const wrap=fn=>(req,res)=>{try{const r=fn(req,res);if(r&&typeof r.then==='function')r.catch(()=>res.status(500).json({ok:false,code:'STOCK_PAPER_UNAVAILABLE',reason:'Data or persistence unavailable'}));}catch(_){res.status(500).json({ok:false,code:'STOCK_PAPER_UNAVAILABLE',reason:'Data or persistence unavailable'});}};
  app.get(base+'/universe',wrap((req,res)=>reply(res,market.universe())));
  app.get(base+'/movement/universe',wrap((req,res)=>{res.setHeader('Cache-Control','no-store');return reply(res,{ok:true,indices:movement.indices()});}));
  app.get(base+'/movement',wrap((req,res)=>{res.setHeader('Cache-Control','no-store');return reply(res,movement.read(req.query.symbol));}));
  app.get(base+'/movement/alerts',wrap((req,res)=>{res.setHeader('Cache-Control','no-store');return res.json(movementAlerts.status());}));
  app.get(base+'/contracts',wrap((req,res)=>reply(res,market.contracts(req.query.symbol,req.query.expiry))));
  app.get(base+'/quote',wrap((req,res)=>{
    const q=req.query, found=market.contracts(q.symbol,q.expiry).contracts||[];
    const contract=found.find(c=>c.symbol===q.symbol&&c.expiry===q.expiry&&c.securityId===String(q.securityId)&&c.type===q.type&&c.strike===Number(q.strike));
    if(!contract)return reply(res,{ok:false,code:'CONTRACT_MISMATCH',reason:'Exact authoritative stock option required'});
    return reply(res,engine.inspect(contract,q.lots==null?1:Number(q.lots)));
  }));
  app.get(base+'/state',wrap((req,res)=>res.json({...engine.state(),aiStatus:reports.status()})));
  function post(route,action,fn){app.post(base+route,o.control('stock-paper:'+action),wrap((req,res)=>reply(res,fn(req))));}
  post('/watch','watch',req=>market.watch(req.body?.contract));
  post('/orders','create',req=>engine.createOrder(req.body));
  post('/orders/:id/cancel','cancel',req=>engine.cancel(req.params.id,req.body));
  post('/positions/:id/close','close',req=>engine.close(req.params.id,req.body));
  post('/reports','report',req=>reports.submit(req.body));
  app.get(base+'/reports/latest',wrap((req,res)=>res.json({ok:true,report:reports.latest({symbol:req.query.symbol,expiry:req.query.expiry})})));
  app.get(base+'/reports/:id/markdown',wrap((req,res)=>{
    const md=reports.markdown(req.params.id);if(md==null)return res.status(404).json({ok:false,code:'REPORT_NOT_FOUND',reason:'Saved report not found'});
    res.setHeader('Content-Type','text/markdown; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="${req.params.id}.md"`);res.send(md);
  }));
  app.get(base+'/reports/:id',wrap((req,res)=>{const report=reports.get(req.params.id);if(!report)return res.status(404).json({ok:false,code:'REPORT_NOT_FOUND',reason:'Saved report not found'});res.json({ok:true,report});}));
  if(o.start!==false){reports.recover();engine.start();movementAlerts.start();}
  return {market,engine,reports,movement,movementAlerts,stop:()=>{movementAlerts.stop();engine.stop();}};
}
module.exports={mount};
