'use strict';
// Pure individual-stock Greek contract. Preserve provider-native values; never model or rescale.
const FIELDS=Object.freeze(['delta','gamma','theta','vega']);
function number(value){
 if(typeof value==='number')return Number.isFinite(value)?value:null;
 if(typeof value!=='string'||!value.trim()||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim()))return null;
 const n=Number(value);return Number.isFinite(n)?n:null;
}
function blocked(input){return !!(input&&(input.unresolved===true||input.modelFallback===true||['MODEL','MODELED','BSM'].includes(input.origin)));}
function values(input,context){const row=input&&typeof input==='object'&&!Array.isArray(input)&&!blocked(input)&&!blocked(context)?input:{};return Object.fromEntries(FIELDS.map(k=>[k,number(row[k])]));}
const time=value=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:null;
function evidence(chain,recordAt){
 const provider=chain&&['dhan','upstox'].includes(chain.source)?chain.source:null,unavailable=blocked(chain),receivedAt=time(chain&&chain.receivedAt);
 return {version:1,origin:unavailable?'UNAVAILABLE':provider?'BROKER_SUPPLIED':'UNVERIFIED_CHAIN',provider,
  normalizedSourceField:'call_options/put_options.option_greeks',providerSourceField:provider==='dhan'?'data.oc[strike].ce/pe.greeks':provider==='upstox'?'data[].call_options/put_options.option_greeks':null,
  recordAt:time(recordAt),recordAtBasis:'SWEEP_REQUEST_START',receivedAt,receivedAtBasis:receivedAt===null?null:'LOCAL_ADAPTER_RESPONSE_PROCESSING',providerAt:null,
  providerAtWhy:'The supplied chain has no documented Greek observation timestamp.',
  units:'provider-native; not normalized',unitsVerified:false,modelFallback:unavailable?(chain.modelFallback===true?true:null):false};
}
function evidenceOf(record){
 const e=record&&record.greeksEvidence;
 if(!e||blocked(e)||e.version!==1||e.modelFallback!==false||!['BROKER_SUPPLIED','UNVERIFIED_CHAIN'].includes(e.origin))return{...evidence(null,record&&record.at),origin:'UNRECORDED',recordAtBasis:null,modelFallback:null,reason:'No usable saved broker-Greek provenance; historical values are not reconstructed.'};
 const out=evidence({source:e.provider,receivedAt:e.receivedAt},record&&record.at);
 if(e.origin!=='BROKER_SUPPLIED')out.origin='UNVERIFIED_CHAIN';
 return out;
}
function sources(input,e){const v=values(input),known=e&&!blocked(e)&&e.version===1&&e.origin==='BROKER_SUPPLIED'&&e.modelFallback===false&&['dhan','upstox'].includes(e.provider);return Object.fromEntries(FIELDS.map(k=>[k,v[k]!==null&&known?'broker':null]));}
module.exports={FIELDS,number,values,evidence,evidenceOf,sources};