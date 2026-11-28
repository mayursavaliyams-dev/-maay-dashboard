// Direct Dhan /v2/charts/intraday fetch (owner-approved, no shared counter). Resumable, ~3 req/s.
const ROOT=process.argv[2]; process.chdir(ROOT);
require(ROOT+'/node_modules/dotenv').config({path:ROOT+'/.env'});
const fs=require('fs'),zlib=require('zlib');
const D=require(ROOT+'/dhan-history.js'); const h=new D({});   // used ONLY for symbol->securityId (local file)
const BASE=(process.env.DHAN_BASE_URL||'https://api.dhan.co').replace(/\/$/,'');
const HDR={'Content-Type':'application/json','access-token':null /* filled from dhan-auth.ensureValid() below; the legacy env token is never read */,'client-id':process.env.DHAN_CLIENT_ID};
const OUT=ROOT+'/bt-data/ema-st-12m';
const SYMS=["RELIANCE","HDFCBANK","ICICIBANK","SBIN","INFY","TCS","AXISBANK","BAJFINANCE","LT","KOTAKBANK","BHARTIARTL","ITC","HINDUNILVR","MARUTI","SUNPHARMA","WIPRO","NTPC","POWERGRID","TATASTEEL","TATACONSUM"];
const FROM='2025-11-14',TO='2026-11-13',T0=Date.now(),BUDGET=150e3;
const add=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let calls=0,last=0;
async function post(body){for(let k=0;k<6;k++){const w=350-(Date.now()-last);if(w>0)await sleep(w);last=Date.now();calls++;
  const r=await fetch(BASE+'/v2/charts/intraday',{method:'POST',headers:HDR,body:JSON.stringify(body)});const t=await r.text();
  if(r.ok){try{return JSON.parse(t)}catch(_){return {}}}
  if(r.status===429||r.status>=500){await sleep(3000*(k+1));continue}
  throw new Error('HTTP '+r.status+' '+t.slice(0,160))}throw new Error('retries exhausted')}
(async()=>{const t=await require(ROOT+'/dhan-auth').ensureValid();if(!t||!t.token){console.log('NO_TOKEN',t&&t.reason);process.exit(1)}HDR['access-token']=t.token;
for(const s of SYMS){
  const done=`${OUT}/${s}.json.gz`;if(fs.existsSync(done))continue;
  const id=h.resolve(s);if(!id){console.log('NOID',s);continue}
  const part=`${OUT}/${s}.part.json`;let st=fs.existsSync(part)?JSON.parse(fs.readFileSync(part)):{cursor:FROM,rows:[]};
  while(st.cursor<=TO){
    if(Date.now()-T0>BUDGET){fs.writeFileSync(part,JSON.stringify(st));console.log('PAUSE',s,st.cursor,st.rows.length,'calls',calls);process.exit(0)}
    const end=add(st.cursor,4)>TO?TO:add(st.cursor,4);
    let j;try{j=await post({securityId:id.securityId,exchangeSegment:'NSE_EQ',instrument:'EQUITY',interval:'1',oi:false,fromDate:st.cursor,toDate:add(end,1)})}
    catch(e){fs.writeFileSync(part,JSON.stringify(st));console.log('ERR',s,st.cursor,e.message);process.exit(1)}
    const d=(j&&j.data)||j||{},ts=d.timestamp||[];
    for(let i=0;i<ts.length;i++){const ms=ts[i]*1000,day=new Date(ms+19800e3).toISOString().slice(0,10);if(day<st.cursor||day>end)continue;
      if(d.close[i]==null)continue;st.rows.push([ms,d.open[i],d.high[i],d.low[i],d.close[i],d.volume[i]])}
    st.cursor=add(end,1)}
  st.rows.sort((a,b)=>a[0]-b[0]);fs.writeFileSync(done,zlib.gzipSync(JSON.stringify(st.rows)));try{fs.renameSync(part,part+'.done')}catch(_){}
  console.log('DONE',s,st.rows.length,'calls',calls)}
console.log('ALL_DONE calls',calls);process.exit(0)})();
