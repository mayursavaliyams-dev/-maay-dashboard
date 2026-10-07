'use strict';
/* @test:unit @test:integration @test:failure @test:memory-leak — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* fivepaisa: off without keys; TOTP login → access token (cached for the day, never shown); scrip master → ScripCode;
   1-min candles (IST); live feed subscribe + quotes; 200 cap; 401 drops the token. Fake broker only. */
const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path'); const EventEmitter = require('events');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const FP = require('../fivepaisa.js');
const KEYS = { FIVEPAISA_USER_KEY: 'UK', FIVEPAISA_ENCRYPTION_KEY: 'EK', FIVEPAISA_USER_ID: 'UID', FIVEPAISA_CLIENT_CODE: 'C123', FIVEPAISA_PIN: '9999', FIVEPAISA_TOTP_SECRET: 'JBSWY3DPEHPK3PXP' };
process.env.FIVEPAISA_ENABLED = '1';   // 03-10-2026: 5paisa is cancelled by default; these tests switch it on on purpose
const setKeys = (on) => { for (const [k, v] of Object.entries(KEYS)) { if (on) process.env[k] = v; else delete process.env[k]; } };
const NOW = Date.parse('2026-09-30T05:00:00Z');
const jwt = 'x.' + Buffer.from(JSON.stringify({ RedirectServer: 'A' })).toString('base64') + '.y';
const MASTER = {
  nse_fo: 'Exch,ExchType,ScripCode,Name,Expiry,ScripType,StrikeRate,FullName,TickSize,LotSize,QtyLimit,Multiplier,SymbolRoot,BOCOAllowed,ISIN,ScripData,Series\n' +
          'N,D,55501,RELIANCE 27 OCT 2026 CE 1190.00,2026-10-27,CE,1190,,0.05,500,0,1,RELIANCE,N,,x,\nN,D,55502,RELIANCE 27 OCT 2026 PE 1190.00,2026-10-27,PE,1190,,0.05,500,0,1,RELIANCE,N,,x,\nB,D,1,X,2026-10-27,CE,1,,0.05,1,0,1,X,N,,x,\n',
  nse_eq: 'Exch,ExchType,ScripCode,Name,Expiry,ScripType,StrikeRate,FullName,TickSize,LotSize,QtyLimit,Multiplier,SymbolRoot,BOCOAllowed,ISIN,ScripData,Series\nN,C,2885,RELIANCE,1980-01-01,XX,0,,0.1,1,0,1,RELIANCE,Y,INE,x,EQ\n',
};
const calls = [];
function fakeFetch(url, o = {}) {
  calls.push({ url, body: o.body ? JSON.parse(o.body) : null, headers: o.headers || {} });
  const j = (status, body) => Promise.resolve({ status, json: async () => body, text: async () => JSON.stringify(body) });
  if (/TOTPLogin/.test(url)) return j(200, { body: { Status: 0, RequestToken: 'RT1', Message: '' }, head: { Status: 0 } });
  if (/GetAccessToken/.test(url)) return j(200, { body: { Status: 0, Message: 'Success', AccessToken: jwt, ClientCode: 'C123' } });
  if (/historical/.test(url)) {
    if (fakeFetch.expire) { fakeFetch.expire = false; return j(401, { message: 'unauthorized' }); }
    return j(200, { status: 'success', data: { candles: [['2026-09-30T09:15:00', 30, 31, 29.5, 30.5, 1200], ['2026-09-30T09:16:00', 30.5, 32, 30.4, 31.8, 900], ['2026-09-29T15:29:00', 28, 28, 28, 28, 5]] } });
  }
  return j(404, {});
}
const sockets = [];
class FakeWS extends EventEmitter { constructor(url) { super(); this.url = url; this.sent = []; sockets.push(this); setImmediate(() => this.emit('open')); } send(m) { this.sent.push(JSON.parse(m)); } ping() {} close() { this.emit('close'); } }
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  console.log('fivepaisa\n');
  setKeys(false); FP._reset();
  ok(FP.shared() === null && FP.configured().missing.length === 6, 'no keys in .env → OFF (shared() is null), the 6 missing names are listed');

  setKeys(true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-'));
  const resolveDhan = async (seg, id) => ({ 'NSE_FNO:900': { kind: 'option', symbol: 'RELIANCE', expiry: '2026-10-27', strike: 1190, type: 'CE' }, 'NSE_EQ:2885': { kind: 'equity', symbol: 'RELIANCE' } })[`${seg}:${id}`] || null;
  const F = new FP.FivePaisa({ dir, fetch: fakeFetch, now: () => NOW, WebSocketImpl: FakeWS, totp: () => '123456', masterLoader: async (seg) => MASTER[seg], resolveDhan });

  /* auth */
  const t = await F.token();
  const login = calls.find((c) => /TOTPLogin/.test(c.url)), acc = calls.find((c) => /GetAccessToken/.test(c.url));
  ok(login.body.head.Key === 'UK' && login.body.body.Email_ID === 'C123' && login.body.body.TOTP === '123456' && login.body.body.PIN === '9999', 'TOTP login: head.Key = user key, Email_ID = client code, TOTP, PIN');
  ok(acc.body.body.RequestToken === 'RT1' && acc.body.body.EncryKey === 'EK' && acc.body.body.UserId === 'UID' && t.token === jwt && t.clientCode === 'C123', 'access token exchanged with RequestToken + EncryKey + UserId');
  const n0 = calls.length; await F.token();
  ok(calls.length === n0 && fs.existsSync(path.join(dir, 'token.json')), 'the day\'s token is reused (memory + data/5paisa/token.json), no second login');
  ok(!JSON.stringify(F.status()).includes(jwt) && !JSON.stringify(F.status()).includes('9999'), 'status never shows the token or the PIN');
  ok(FP.feedHost(jwt) === 'wss://aopenfeed.5paisa.com/feeds/api/chat?Value1=', 'feed host picked from the token\'s RedirectServer (A)');

  /* master + resolve */
  ok((await F.resolve('NSE_FNO', 900)).ScripCode === 55501 && (await F.resolve('NSE_EQ', 2885)).ScripCode === 2885, 'Dhan id → 5paisa ScripCode (RELIANCE 1190 CE Oct → 55501, RELIANCE cash → 2885)');
  ok((await F.resolve('NSE_FNO', 901)) === null && F.stats.unmapped === 1, 'an id with no match: null, counted — never a guessed ScripCode');

  /* candles */
  const rows = await F.minutes('NSE_FNO', 900, '2026-09-30', '2026-09-30');
  const hc = calls.filter((c) => /historical/.test(c.url)).at(-1);
  ok(/\/V2\/historical\/N\/D\/55501\/1m\?from=2026-09-30&end=2026-09-30$/.test(hc.url) && hc.headers.Authorization === `Bearer ${jwt}`, 'candles: V2/historical/N/D/<ScripCode>/1m with a Bearer token');
  ok(rows.length === 2 && rows[0].ts === Date.parse('2026-09-30T09:15:00+05:30') && rows[1].close === 31.8 && rows[0].volume === 1200, 'rows in IST, oldest first, the other day dropped');
  fakeFetch.expire = true; let err = null; try { await F.minutes('NSE_FNO', 900, '2026-09-30', '2026-09-30'); } catch (e) { err = e; }
  ok(err && !fs.existsSync(path.join(dir, 'token.json')) && F._tok === null, 'HTTP 401: the cached token is dropped (a fresh login next time)');

  /* live feed */
  F.want('NSE_FNO', [900, 901]); await tick(); await tick(); await tick(); await tick();
  const ws = sockets.at(-1);
  ok(ws && ws.url.startsWith('wss://aopenfeed.5paisa.com/feeds/api/chat?Value1=') && ws.sent.some((m) => m.Method === 'MarketFeedV3' && m.Operation === 'Subscribe' && m.ClientCode === 'C123' && m.MarketFeedData.some((x) => x.ScripCode === 55501 && x.Exch === 'N' && x.ExchType === 'D')), 'feed: connects with token|client code and subscribes MarketFeedV3 for the mapped scrip');
  ws.emit('message', Buffer.from(JSON.stringify([{ Exch: 'N', ExchType: 'D', Token: 55501, LastRate: 31.5, TotalQty: 5400, BidRate: 31.4, OffRate: 31.6, BidQty: 500, OffQty: 1000, PClose: 28, OpenRate: 30, High: 32, Low: 29.5 }])));
  const r1 = F.take('NSE_FNO', [900, 901]);
  ok(r1.out[900] && r1.out[900].last_price === 31.5 && r1.out[900].volume === 5400 && r1.out[900].ohlc.close === 28 && r1.need.includes(901), 'a packet → a Dhan-shape quote (LTP, day volume, prev close, book); the unmapped id stays for REST');
  const saved = Date.now; F.now = () => NOW + 60e3;
  ok(!F.take('NSE_FNO', [900]).out[900], 'a quote older than 20 s is not served');
  F.now = () => NOW;
  process.env.FIVEPAISA_WS_MAX = '3'; for (let i = 0; i < 10; i++) F.want('NSE_FNO', [1000 + i]); await tick();
  ok(F.wanted.size <= 3 && F.stats.overLimit >= 7, 'the subscription cap (FIVEPAISA_WS_MAX, default 200) is respected — the rest counted overLimit');
  delete process.env.FIVEPAISA_WS_MAX;
  F.stop();

  /* read-only */
  const src = fs.readFileSync(path.join(__dirname, '..', 'fivepaisa.js'), 'utf8');
  ok(!/PlaceOrder|OrderRequest|ModifyOrder|CancelOrder|placeorder/i.test(src), 'no order path in fivepaisa.js (prices and candles only)');
  setKeys(false); FP._reset();
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
