'use strict';
const fs=require('fs'),crypto=require('crypto');
const {normalize,validDay}=require('./dhan-readonly-pool-plan');
function* csvRows(text){
  let row=[],cell='',quoted=false,afterQuote=false;
  if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}else cell+=ch;}
    else if(ch==='"'){if(cell||afterQuote)throw Error('MASTER_CSV_QUOTE');quoted=true;}
    else if(ch===','){row.push(cell);cell='';afterQuote=false;}
    else if(ch==='\n'||ch==='\r'){
      row.push(cell);if(row.some(x=>x!==''))yield row;row=[];cell='';afterQuote=false;
      if(ch==='\r'&&text[i+1]==='\n')i++;
    }else{if(afterQuote)throw Error('MASTER_CSV_AFTER_QUOTE');cell+=ch;}
    if(cell.length>100000||row.length>100)throw Error('MASTER_CSV_LIMIT');
  }
  if(quoted)throw Error('MASTER_CSV_UNCLOSED_QUOTE');
  if(cell||row.length||afterQuote){row.push(cell);if(row.some(x=>x!==''))yield row;}
}
function parseMaster(text,{day,sha256,mtime=null}={}){
  if(!validDay(day))throw Error('INVALID_PLAN_DAY');
  const rows=csvRows(text),header=rows.next().value;
  const required=['EXCH_ID','SEGMENT','SECURITY_ID','INSTRUMENT','UNDERLYING_SECURITY_ID','UNDERLYING_SYMBOL','LOT_SIZE','SM_EXPIRY_DATE','STRIKE_PRICE','OPTION_TYPE'];
  if(!header||required.some(k=>header.filter(x=>x===k).length!==1))throw Error('MASTER_HEADER_CHANGED');
  const col=Object.fromEntries(required.map(k=>[k,header.indexOf(k)]));const records=new Map();let scanned=0,invalid=0,expired=0;
  for(const values of rows){
    scanned++;if(scanned>1000000)throw Error('MASTER_ROW_LIMIT');
    if(values.length!==header.length)throw Error('MASTER_COLUMN_COUNT');
    const get=k=>values[col[k]];
    if(get('EXCH_ID')!=='NSE')continue;
    const option=get('SEGMENT')==='D'&&get('INSTRUMENT')==='OPTSTK';
    const equity=get('SEGMENT')==='E'&&get('INSTRUMENT')==='EQUITY';
    if(!option&&!equity)continue;
    if(option&&get('SM_EXPIRY_DATE')<day){expired++;continue;}
    let record;
    try{record=normalize({exchange:'NSE',segment:option?'NSE_FNO':'NSE_EQ',instrument:option?'OPTSTK':'EQUITY',
      id:get('SECURITY_ID'),symbol:get('UNDERLYING_SYMBOL'),underlyingId:get('UNDERLYING_SECURITY_ID'),
      expiry:get('SM_EXPIRY_DATE'),optionType:get('OPTION_TYPE'),strike:get('STRIKE_PRICE'),lotSize:Number(get('LOT_SIZE'))},option?'OPTION':'UNDERLYING');}
    catch(_){invalid++;continue;}
    if(records.has(record.key))throw Error('MASTER_DUPLICATE_FEED_ID');
    records.set(record.key,record);
  }
  return {source:'CACHED_DHAN_MASTER',sha256:sha256||crypto.createHash('sha256').update(text).digest('hex'),day:null,
    verifiedAt:null,currentListingVerified:false,mtime,records,inventory:{scanned,invalid,expired,accepted:records.size}};
}
function loadCachedMaster(file,{day}={}){
  const before=fs.statSync(file);if(before.size>64*1024*1024)throw Error('MASTER_FILE_LIMIT');
  const bytes=fs.readFileSync(file),after=fs.statSync(file);
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||bytes.length!==before.size)throw Error('MASTER_CHANGED_DURING_READ');
  return parseMaster(bytes.toString('utf8'),{day,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),mtime:after.mtime.toISOString()});
}
function fixtureManifest(master,{day,count=5000}={}){
  if(!validDay(day)||!Number.isSafeInteger(count)||count<1||count>5000)throw Error('INVALID_FIXTURE_REQUEST');
  const groups=new Map();
  for(const row of master.records.values())if(row.kind==='OPTION'&&row.expiry>=day){
    const equity=master.records.get('NSE_EQ:'+row.underlyingId);
    if(!equity||equity.symbol!==row.symbol)continue;
    if(!groups.has(row.symbol))groups.set(row.symbol,{equity,options:[]});
    if(groups.get(row.symbol).equity.id!==equity.id)throw Error('AMBIGUOUS_UNDERLYING_ID');
    groups.get(row.symbol).options.push(row);
  }
  const ordered=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b,'en')).map(([,v])=>v);
  ordered.forEach(g=>g.options.sort((a,b)=>a.expiry.localeCompare(b.expiry)||Number(a.id)-Number(b.id)));
  const options=[];let cursor=0;
  while(options.length<count){let added=0;for(const g of ordered)if(g.options[cursor]&&options.length<count){options.push(g.options[cursor]);added++;}if(!added)throw Error('INSUFFICIENT_DISTINCT_OPTIONS');cursor++;}
  return {options,underlyings:ordered.map(g=>g.equity),selection:'OFFLINE_DETERMINISTIC_IDENTITY_FIXTURE_NOT_ATM_OR_LIQUIDITY_SELECTION'};
}
module.exports={csvRows,parseMaster,loadCachedMaster,fixtureManifest};
