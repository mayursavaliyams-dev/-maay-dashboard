'use strict';
// Observe existing held state only. No broker client, subscription mutation or order path.
const http = require('http');
const PATHS = Object.freeze(['/api/market-calendar', '/healthz', '/api/bot-readiness']);
const VERSION = 'market-session-readonly-probe-v1';
const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const count = x => Number.isSafeInteger(x) && x >= 0 ? x : null;
const timestamp = x => typeof x === 'string' && Number.isFinite(Date.parse(x)) ? Date.parse(x) : null;
const recent = (x, now, limit) => timestamp(x) != null && timestamp(x) <= now && now - timestamp(x) <= limit;
function baseUrl(value = 'http://127.0.0.1:3000') {
  const u = new URL(value);
  if (u.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(u.hostname)
      || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw Error('LOCALHOST_BASE_REQUIRED');
  return u.origin;
}
function requestJson(base, pathname) {
  base = baseUrl(base);
  if (!PATHS.includes(pathname)) return Promise.reject(Error('PATH_NOT_ALLOWED'));
  return new Promise((resolve, reject) => {
    const req = http.get(base + pathname, {headers:{Accept:'application/json','Cache-Control':'no-cache'}}, res => {
      if (res.statusCode !== 200) { res.resume(); reject(Error('LOCAL_STATUS_UNAVAILABLE')); return; }
      let body = '', size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) { req.destroy(Error('RESPONSE_LIMIT')); return; }
        body += chunk;
      });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { reject(Error('INVALID_LOCAL_JSON')); } });
      res.on('error', () => reject(Error('LOCAL_STATUS_UNAVAILABLE')));
    });
    req.setTimeout(8000, () => req.destroy(Error('LOCAL_STATUS_TIMEOUT')));
    req.on('error', () => reject(Error('LOCAL_STATUS_UNAVAILABLE')));
  });
}
function sessionState(calendar, now) {
  const s = obj(obj(calendar).session);
  if (s.calendarKnown !== true || s.timingsKnown !== true || s.segment !== 'NSE_FNO'
      || !recent(s.at, now, 20000) || typeof s.open !== 'boolean') return {state:'INCONCLUSIVE_CALENDAR'};
  if (s.open && (s.tradingDay !== true || s.phase !== 'CONTINUOUS' || timestamp(s.openAt) == null || timestamp(s.closeAt) == null
      || now < timestamp(s.openAt) || now >= timestamp(s.closeAt)
      || s.day !== new Date(now + 330 * 60000).toISOString().slice(0,10))) return {state:'INCONCLUSIVE_CALENDAR'};
  return {state:s.open ? 'OPEN' : 'SKIPPED_MARKET_CLOSED', day:s.day, phase:s.phase,
    special:s.special === true, openAt:s.openAt, closeAt:s.closeAt};
}
function evaluate(readiness, now) {
  const r = obj(readiness), f = obj(r.feed), issues = [];
  const coverage = {};
  for (const key of ['estimate','planned','subscribed','received','fresh']) {
    const row = (Array.isArray(r.coverage) ? r.coverage : []).find(x => obj(x).key === key);
    coverage[key] = count(obj(row).count);
  }
  const validSnapshot = recent(r.generatedAt, now, 10000);
  if (!validSnapshot) issues.push('READINESS_TIMESTAMP_UNAVAILABLE_OR_STALE');
  if (f.live !== true) issues.push('FEED_NOT_CONNECTED_OR_UNVERIFIED');
  const threshold = typeof f.qualityThresholdMs === 'number' && f.qualityThresholdMs > 0 && f.qualityThresholdMs <= 60000 ? f.qualityThresholdMs : null;
  const qualityValid = validSnapshot && threshold != null && recent(f.qualityAt, now, threshold) && recent(f.censusAt, now, threshold)
    && timestamp(f.qualityAt) <= timestamp(r.generatedAt) && timestamp(f.censusAt) <= timestamp(r.generatedAt);
  const continuousBasis=f.freshnessBasis==='CONTINUOUS_SESSION_EXCHANGE_TIME';
  const quality = {};
  for (const key of ['recentPriceReceipt','freshTradePrice','freshOiReceipt','executableDepth','missingExchangeTime','staleExchangeTime','oldConnection']) {
    const row = (Array.isArray(f.qualityRows) ? f.qualityRows : []).find(x => obj(x).key === key);
    quality[key] = qualityValid ? count(obj(row).count) : null;
  }
  if (continuousBasis) {
    const row=(Array.isArray(f.qualityRows)?f.qualityRows:[]).find(x=>obj(x).key==='continuousTradePrice');
    quality.continuousTradePrice=qualityValid?count(obj(row).count):null;
    if(quality.continuousTradePrice==null||obj(f.sessionQualification).version!=='continuous-session-quality-v1')issues.push('SESSION_QUALIFICATION_UNAVAILABLE');
    if(count(obj(f.sessionQualification).unknown)>0)issues.push('SESSION_CLASSIFICATION_INCOMPLETE');
  }
  if (!qualityValid) { coverage.fresh = null; issues.push('EXCHANGE_TIME_CENSUS_UNAVAILABLE_OR_STALE'); }
  if (Object.values(coverage).some(x => x == null)) issues.push('COVERAGE_COUNTS_MISSING');
  const exceeds = (a,b) => a != null && b != null && a > b;
  if (exceeds(coverage.subscribed,coverage.planned) || exceeds(coverage.received,coverage.subscribed)
      || exceeds(coverage.fresh,coverage.received)) issues.push('COVERAGE_COUNT_INCONSISTENCY');
  if (qualityValid && coverage.fresh !== quality[continuousBasis?'continuousTradePrice':'freshTradePrice']) issues.push('FRESH_CENSUS_COUNT_MISMATCH');
  if (Object.entries(quality).some(([key,n]) => exceeds(n,key === 'oldConnection' ? coverage.planned : coverage.subscribed))) issues.push('QUALITY_COUNT_INCONSISTENCY');
  const segmentNames = ['NSE_FNO','NSE_EQ'];
  const segments = (Array.isArray(f.segments) ? f.segments : []).filter(x=>segmentNames.includes(obj(x).segment)).map(x=>{
    const result = {segment:x.segment};
    for (const key of ['wanted','subscribed','received','freshTradePrice','freshOiReceipt','executableDepth']) result[key] = qualityValid ? count(x[key]) : null;
    if (exceeds(result.subscribed,result.wanted) || exceeds(result.received,result.subscribed) || exceeds(result.freshTradePrice,result.received)
        || ['freshTradePrice','freshOiReceipt','executableDepth'].some(key=>exceeds(result[key],result.subscribed))) issues.push('SEGMENT_COUNT_INCONSISTENCY');
    return result;
  });
  const scanner = obj(r.scanner), market = obj(r.market);
  const candle = {stale:typeof scanner.stale === 'boolean' ? scanner.stale : null,
    maxAgeSec:typeof scanner.candleMaxAgeSec === 'number' ? scanner.candleMaxAgeSec : null,
    limitSec:typeof scanner.candleLimitSec === 'number' ? scanner.candleLimitSec : null,
    optionLegs:count(scanner.optionLegs), optionWarm:count(scanner.optionWarm), wsOptionRoutes:count(scanner.wsOptionRoutes)};
  const state = issues.length ? 'INCONCLUSIVE_DATA' : coverage.subscribed === 0 ? 'NO_SUBSCRIPTIONS'
    : coverage.fresh === coverage.subscribed ? 'COMPLETE_FRESH_COUNTS' : 'PARTIAL_FRESH_COUNTS';
  return {state, freshnessBasis:continuousBasis?'CONTINUOUS_SESSION_EXCHANGE_TIME':'RAW_EXCHANGE_TIME', generatedAt:validSnapshot ? r.generatedAt : null, coverage, quality, qualityAt:qualityValid ? f.qualityAt : null,
    thresholdMs:threshold, feedLive:typeof f.live === 'boolean' ? f.live : null,
    lastMessageAgeSec:typeof f.lastMessageAgeSec === 'number' && Number.isFinite(f.lastMessageAgeSec) && f.lastMessageAgeSec >= 0 ? f.lastMessageAgeSec : null,
    segments, candle, issues:[...new Set(issues)],
    strategySessionSupported:typeof market.strategySessionSupported === 'boolean' ? market.strategySessionSupported : null,
    freshFraction:!issues.length && coverage.subscribed > 0 ? coverage.fresh / coverage.subscribed : null};
}
async function run(options = {}, dependencies = {}) {
  const base = baseUrl(options.base), samples = options.samples == null ? 3 : options.samples;
  const intervalMs = options.intervalMs == null ? 15000 : options.intervalMs;
  if (!Number.isInteger(samples) || samples < 1 || samples > 20 || !Number.isInteger(intervalMs) || intervalMs < 1000 || intervalMs > 60000) throw Error('INVALID_SAMPLE_OPTIONS');
  const now = dependencies.now || Date.now, sleep = dependencies.sleep || (ms => new Promise(resolve=>setTimeout(resolve,ms)));
  const request = dependencies.request || (pathname=>requestJson(base,pathname));
  const result = {version:VERSION, startedAt:new Date(now()).toISOString(), mode:'HELD_STATE_GET_ONLY', state:'INCONCLUSIVE_DATA',
    liveReadiness:'UNPROVEN', contractIdentity:'UNVERIFIED', scaleStagesExecuted:false, samples:[],
    aggregateScope:'ALL_CONFIGURED_FEED_IDS; NSE_FNO segment also includes index instruments',
    limitations:['Aggregate feed IDs do not verify stock/CE/PE identity, expiry, strike or lot size.',
      'OI and depth are receipt-time metrics; no directional inference.',
      'An infrequently traded contract can have an old exchange trade time without a broken socket.',
      'No orders, subscription changes, broker refreshes or 1-to-5000 staged load test are performed.',
      'Per-contract age percentiles and full historical coverage are unmeasured.']};
  let expectedBoot = null, expectedDay = null;
  try {
    for (let i = 0; i < samples; i++) {
      const before = sessionState(await request(PATHS[0]), now());
      result.session = before;
      if (before.state !== 'OPEN') { result.state = result.samples.length ? 'INCONCLUSIVE_SESSION_CHANGED' : before.state; break; }
      if (expectedDay != null && expectedDay !== before.day) { result.state = 'INCONCLUSIVE_SESSION_CHANGED'; break; }
      expectedDay = before.day;
      const healthBefore = obj(await request(PATHS[1]));
      const boot = count(healthBefore.bootId);
      if (healthBefore.status !== 'ok' || !boot) { result.state = 'INCONCLUSIVE_PROCESS_HEALTH'; break; }
      if (expectedBoot != null && boot !== expectedBoot) { result.state = 'INCONCLUSIVE_PROCESS_RESTART'; break; }
      expectedBoot = boot;
      const readiness = await request(PATHS[2]);
      const healthAfter = obj(await request(PATHS[1]));
      if (healthAfter.status !== 'ok' || healthAfter.bootId !== boot) { result.state = 'INCONCLUSIVE_PROCESS_RESTART'; break; }
      const after = sessionState(await request(PATHS[0]), now());
      if (after.state !== 'OPEN' || after.day !== expectedDay || obj(obj(readiness).market).open !== true
          || obj(obj(readiness).market).day !== expectedDay) { result.state = 'INCONCLUSIVE_SESSION_CHANGED'; break; }
      result.samples.push({observedAt:new Date(now()).toISOString(), bootId:boot, ...evaluate(readiness,now())});
      result.state = result.samples.some(x=>x.state === 'INCONCLUSIVE_DATA') ? 'INCONCLUSIVE_DATA' : 'OBSERVED_HELD_COUNTS';
      if (i + 1 < samples) await sleep(intervalMs);
    }
  } catch (_) { result.state = 'INCONCLUSIVE_LOCAL_STATUS'; }
  result.completedAt = new Date(now()).toISOString();
  return result;
}
async function cli(args = process.argv.slice(2)) {
  const options = {}, known = {'--base':'base','--samples':'samples','--interval-ms':'intervalMs','--out':'out'};
  for (let i=0;i<args.length;i+=2) {
    if (!known[args[i]] || args[i+1] == null || args[i+1].startsWith('--') || Object.hasOwn(options,known[args[i]])) throw Error('INVALID_CLI_OPTIONS');
    options[known[args[i]]] = ['--samples','--interval-ms'].includes(args[i]) ? Number(args[i+1]) : args[i+1];
  }
  const report = await run(options), json = JSON.stringify(report,null,2) + '\n';
  if (options.out) require('fs').writeFileSync(options.out,json,{encoding:'utf8',flag:'wx'});
  process.stdout.write(json);
  if (report.state.startsWith('INCONCLUSIVE')) process.exitCode = 2;
}
if (require.main === module) cli().catch(()=>{process.stderr.write('Read-only probe failed; check local status/options/output path.\n');process.exitCode=2;});
module.exports = {VERSION,PATHS,baseUrl,requestJson,sessionState,evaluate,run,cli};
