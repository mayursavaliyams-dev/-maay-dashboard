'use strict';
const COMMANDS=Object.freeze(['status','plan','manifest','census']);
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
function request(value){
  if(Buffer.byteLength(JSON.stringify(value)||'')>2048)throw Error('IPC_REQUEST_REJECTED');
  if(!plain(value)||value.v!==1||typeof value.id!=='string'||!/^[a-f0-9-]{36}$/.test(value.id)||!COMMANDS.includes(value.command)
    ||Object.keys(value).some(k=>!['v','id','command','params'].includes(k)))throw Error('IPC_REQUEST_REJECTED');
  const p=value.params===undefined?{}:value.params;if(!plain(p))throw Error('IPC_REQUEST_REJECTED');
  const allowed=value.command==='manifest'?['stage','offset','limit']:value.command==='plan'?['stage']:[];
  if(Object.keys(p).some(k=>!allowed.includes(k)))throw Error('IPC_REQUEST_REJECTED');
  if(p.stage!==undefined&&![1,10,100,1000,5000].includes(p.stage))throw Error('IPC_REQUEST_REJECTED');
  if(p.offset!==undefined&&(!Number.isInteger(p.offset)||p.offset<0||p.offset>6000))throw Error('IPC_REQUEST_REJECTED');
  if(p.limit!==undefined&&(!Number.isInteger(p.limit)||p.limit<1||p.limit>100))throw Error('IPC_REQUEST_REJECTED');
  return {v:1,id:value.id,command:value.command,params:{...p}};
}
module.exports={COMMANDS,request};
