// Run on Windows from the project folder:  node tools\claude-fetch-ema-st-12m.js
// Fetches 12 months of 1-min candles (Dhan, counted by the normal api-calls budget) for 20 F&O stocks
// into bt-data/ema-st-12m/. Resumable: run again if it stops.
// Resumable 12-month 1-min fetch for the EMA+Supertrend backtest (Claude, 2026-11-15)
const ROOT=require('path').join(__dirname,'..'); process.chdir(ROOT);
require(ROOT+'/node_modules/dotenv').config({path:ROOT+'/.env'});
const fs=require('fs'),zlib=require('zlib'),D=require(ROOT+'/dhan-history.js');
const OUT=ROOT+'/bt-data/ema-st-12m';
const SYMS=["RELIANCE","HDFCBANK","ICICIBANK","SBIN","INFY","TCS","AXISBANK","BAJFINANCE","LT","KOTAKBANK","BHARTIARTL","ITC","HINDUNILVR","MARUTI","SUNPHARMA","WIPRO","NTPC","POWERGRID","TATASTEEL","TATACONSUM"];
const FROM='2025-11-14', TO='2026-11-13', T0=Date.now(), BUDGET=4*3600e3;
const add=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const h=new D({});h.noUpstoxFallback=true;
for(const s of SYMS){
  const done=`${OUT}/${s}.json.gz`; if(fs.existsSync(done)) continue;
  const part=`${OUT}/${s}.part.json`; let st=fs.existsSync(part)?JSON.parse(fs.readFileSync(part)):{cursor:FROM,rows:[]};
  while(st.cursor<=TO){
    if(Date.now()-T0>BUDGET){fs.writeFileSync(part,JSON.stringify(st));console.log('PAUSE',s,st.cursor,st.rows.length);process.exit(0)}
    const end=add(st.cursor,27)>TO?TO:add(st.cursor,27);
    let r=null;
    for(let k=0;k<20&&r===null;k++){try{r=await h.intraday(s,{interval:'1',from:st.cursor,to:end})}catch(e){ if(/LOCK|budget|429|refus/i.test(e.message)){console.log("W",e.code,e.message.slice(0,140));await sleep(2500)} else {console.log('ERR',s,st.cursor,e.code,e.message);await sleep(2000)} }}
    if(r===null){fs.writeFileSync(part,JSON.stringify(st));console.log('STUCK',s,st.cursor);process.exit(0)}
    for(const b of r) st.rows.push([b.ts,b.open,b.high,b.low,b.close,b.volume]);
    st.cursor=add(end,1);
  }
  fs.writeFileSync(done,zlib.gzipSync(JSON.stringify(st.rows))); try{fs.renameSync(part,part+'.done')}catch(_){}
  console.log('DONE',s,st.rows.length);
}
console.log('ALL_DONE',h._stats.calls);process.exit(0)})();
