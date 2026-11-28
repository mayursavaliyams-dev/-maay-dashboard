'use strict';
// @test:unit @test:regression -- isolated temporary files; no live data mutation.
const fs=require('fs'),path=require('path'),os=require('os'),zlib=require('zlib'),assert=require('assert'),crypto=require('crypto');
const ROOT=path.join(__dirname,'..');
const A=require(path.join(ROOT,'opt-candles-archive'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'archive-listing-')),dir=path.join(temp,'live'),to=path.join(temp,'archive');
fs.mkdirSync(dir);for(const m of ['2025-12','2026-06','invalid-month'])fs.mkdirSync(path.join(to,m),{recursive:true});
const put=(day,value)=>fs.writeFileSync(path.join(to,day.slice(0,7),day+'.json.gz'),zlib.gzipSync(JSON.stringify({date:day,value})));
put('2025-12-31','older');put('2026-06-01','archived');
fs.writeFileSync(path.join(dir,'2026-06-01.json'),JSON.stringify({date:'2026-06-01',value:'live'}));
fs.writeFileSync(path.join(dir,'2026-06-02.json'),JSON.stringify({date:'2026-06-02',value:'latest'}));
for(const name of ['2026-06-03xjsonxgz','2026-06-03.json.gz.tmp','junk.json.gz'])fs.writeFileSync(path.join(to,'2026-06',name),'junk');
fs.writeFileSync(path.join(to,'invalid-month','2026-06-04.json.gz'),'junk');
let n=0;const eq=(a,b,m)=>{assert.deepStrictEqual(a,b,m);n++;};
eq(A.listDays({dir,to}),['2025-12-31','2026-06-01','2026-06-02'],'list merges sorted archived/live dates, ignores junk and deduplicates');
eq(A.readDay('2025-12-31',{dir,to}),{date:'2025-12-31',value:'older'},'listed archived date can be read');
eq(A.readDay('2026-06-01',{dir,to}).value,'live','live copy keeps precedence');
eq(A.listDays({dir:path.join(temp,'missing-live'),to}),['2025-12-31','2026-06-01'],'archive-only directory is visible');
const before=new Map();for(const day of ['2025-12-31','2026-06-01']){const p=path.join(to,day.slice(0,7),day+'.json.gz');before.set(p,crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));}
const restore=path.join(temp,'restored');eq(A.restoreAll(restore,{dir,to}),2,'read-only archive source restores both dates into a separate output');
eq(JSON.parse(fs.readFileSync(path.join(restore,'2025-12-31.json'),'utf8')).value,'older','restored gzip content is exact');
eq(A.restoreAll(restore,{dir,to}),0,'repeat restore preserves existing outputs');
for(const [p,h]of before)eq(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),h,'archive source bytes unchanged');
assert.throws(()=>A.restoreAll(dir,{dir,to}),/separate/);n++;
console.log(JSON.stringify({status:'PASS',assertions:n,temp,productionFilesChanged:false}));
