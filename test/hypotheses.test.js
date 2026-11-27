'use strict';
/**
 * T150 / T151 / T153 / T154 — hypotheses.js (LOG-ONLY hypothesis logger) + tools/hypotheses-daily.js evaluation.
 *
 * @test:unit @test:regression @test:failure @test:characterization
 *
 *   1 LOG-ONLY guarantee: no delivery / order module is required (static), and a full simulated logger day
 *     (09:08 pre-open → 09:45 outcome → H1/H2/H3) loads no such module, calls no global fetch, touches only NSE
 *     URLs through the injected fetch, and writes only inside its temp directory.
 *   2 pre-open parse (NSE shape, alternative shape, parse_failed), features, H4 rule, 20-day volume UNMEASURED.
 *   3 time-to-first-move (k = 0.5 %), media delay, filing classifier, effective session.
 *   4 evaluation thresholds: verdictOf, a perfect vs a no-skill predictor (2X and H4).
 *   5 POISON test: every stored value after the row time is replaced with garbage → identical rows.
 *   6 store dedupe + outcome fill never edits a prediction; polite NSE client (gap, daily cap).
 *   7 item 6a: alerts-engine emaCross off; ema-cross stock alerts labelled INFO_ONLY.
 * Offline only: 0 broker calls, 0 network; every file lives in an OS temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const Module = require('module');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hyp-test-'));
process.env.HYPOTHESES_DIR = path.join(TMP, 'hyp-env');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const ROOT = path.join(__dirname, '..');
const H = require('../hypotheses.js');
const D = '2026-10-16', PREV = '2026-10-15';
const T = (h, m, s = 0, day = D) => H.atHms(day, [h, m, s]);
const strip = (rows) => rows.map(({ loggedAt, ...r }) => r);

/* ─────────────── fixtures ─────────────── */
const KEYS1 = ['S:AAA', 'S:BBB'];
const KEYS2 = ['S:AAA', 'S:BBB', 'AAA|CE|100|2026-10-27', 'AAA|CE|105|2026-10-27', 'AAA|CE|110|2026-10-27', 'AAA|PE|95|2026-10-27', 'BBB|PE|190|2026-10-27'];
/** minute row of the fixture day (m = IST minute) */
function blastRow(m, poison = false) {
  const t = H.atMin(D, m) + 6000;
  const k = m - 555;   /* minutes since 09:15 */
  const aaa = 100 + Math.min(k, 5) * 0.2 + Math.max(0, k - 5) * 0.01;   /* +1 % by 09:20 */
  const bbb = 200 - Math.min(k, 5) * 0.1;
  if (m === 555) return { m, t, p: [aaa, bbb], v: [1000, 2000], oi: [null, null] };
  const p = [aaa, bbb, 8 - k * 0.05, 5.5 - k * 0.04, 3 - k * 0.02, 4, 6];
  const v = [1000 * k, 2000 * k, 80 * k, 30 * k, 20 * k, 10 * k, 5 * k];
  if (poison) return { m, t, p: p.map(() => 0.01), v: v.map(() => 9e9), oi: p.map(() => null) };
  return { m, t, p, v, oi: p.map(() => null) };
}
function blastLines(toMin, { poisonAfter = Infinity } = {}) {
  const out = [JSON.stringify({ keys: KEYS1, o: [100, 200], at: H.atMin(D, 555) + 6000 }), JSON.stringify(blastRow(555))];
  if (toMin >= 556) out.push(JSON.stringify({ keys: KEYS2, o: [100, 200, null, null, null, null, null], at: H.atMin(D, 556) + 6000 }));
  for (let m = 556; m <= toMin; m++) out.push(JSON.stringify(blastRow(m, H.atMin(D, m) + 6000 > poisonAfter)));
  return out;
}
function storeOf(lines, opts = { ring: Infinity, retainBefore: [T(9, 21)] }) { const s = H.snapStore(opts); for (const l of lines) s.ingestLine(l); return s; }
const ALERT = (at, over = {}) => ({ id: `al-${at}`, at, day: D, rule: 'heavyWriting', tag: 'STOCK', subject: 'AAA 105 CE', infoOnly: true, fields: { writing: { type: 'CE', strike: 105, strength: 9, cls: 'CW', dOIc: 40 } }, ...over });
const FILING = (seenAt, over = {}) => ({ seenAt: new Date(seenAt).toISOString(), symbol: 'AAA', subject: 'Bagging/Receiving of orders/contracts', detail: 'AAA Ltd has informed the Exchange about Bagging/Receiving of orders/contracts', time: '16-Oct-2026 09:58:30', sortTime: '2026-10-16 09:58:30', ...over });
const PRIOR = new Map([['AAA|CE|100|2026-10-27', 1000], ['AAA|CE|105|2026-10-27', 100000], ['AAA|CE|110|2026-10-27', 0]]);
const FO = new Set(['AAA', 'BBB']);

const PREOPEN = { declines: 1, advances: 1, data: [
  { metadata: { symbol: 'AAA', lastPrice: 101, iep: 101, previousClose: 100, finalQuantity: 5000, pChange: 1 }, detail: { preOpenMarket: { IEP: 101, totalBuyQuantity: 30000, totalSellQuantity: 10000, finalQuantity: 5000, lastUpdateTime: '16-Oct-2026 09:07:58', prevClose: 100 } } },
  { metadata: { symbol: 'BBB', lastPrice: 198, iep: 198, previousClose: 200, finalQuantity: 7000 }, detail: { preOpenMarket: { IEP: 198, totalBuyQuantity: 10000, totalSellQuantity: 25000, finalQuantity: 7000, lastUpdateTime: '16-Oct-2026 09:07:58' } } },
  { metadata: { symbol: 'CCC', lastPrice: 50, previousClose: 50, finalQuantity: 10 }, detail: { preOpenMarket: { IEP: 50.1, totalBuyQuantity: 100, totalSellQuantity: 100, finalQuantity: 10, lastUpdateTime: '16-Oct-2026 09:07:58' } } },
  { metadata: { symbol: 'BAD' }, detail: {} },
] };
const FOINDEX = { data: [{ symbol: 'SECURITIES IN F&O', priority: 1, open: 1, lastPrice: 1 }, { symbol: 'AAA', open: 101, lastPrice: 102.6 }, { symbol: 'BBB', open: 198, lastPrice: 195.9 }, { symbol: 'CCC', open: 50, lastPrice: 50.1 }] };

/* ═══════════════ 1 LOG-ONLY ═══════════════ */
console.log('\n1 LOG-ONLY guarantee');
const FORBIDDEN = /alerts-engine|alerts-inbox|inbox|notify|notifier|telegram|toast|sound|order-|placeOrder|broker|live-connector|dhan-|upstox|equity-connector|paper-|strangle|gamma-blast/i;
{
  for (const f of ['hypotheses.js', 'hypotheses.mount.js', 'tools/hypotheses-daily.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const reqs = [...src.matchAll(/require\(\s*(?:path\.join\([^)]*?'([^']+)'\)|'([^']+)')/g)].map((m) => m[1] || m[2]);
    const bad = reqs.filter((r) => FORBIDDEN.test(r));
    eq(bad, [], `${f}: requires no delivery / order / broker module (${reqs.length} requires checked)`);
    ok(!/\.(send|notify|push)\s*\(\s*['"`]?(inbox|alert)/i.test(src) && !/deliver\(/.test(src), `${f}: no send / notify / deliver call`);
  }
  const src = fs.readFileSync(path.join(ROOT, 'hypotheses.js'), 'utf8');
  ok(!/\.writeFileSync\(/.test(src) && !/JSON\.parse\([^)]*readFileSync/.test(src) && !/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(src), 'hypotheses.js: no raw writeFileSync, no unvalidated JSON read, no silent catch (perf ratchet)');
  const msrc = fs.readFileSync(path.join(ROOT, 'hypotheses.mount.js'), 'utf8');
  ok(!/\.writeFileSync\(/.test(msrc) && !/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(msrc), 'hypotheses.mount.js: perf-ratchet clean');
}

/** a simulated logger day; returns what it observed */
async function loggerDay() {
  const base = path.join(TMP, 'day');
  const dirs = { dir: path.join(base, 'hyp'), alertsDir: path.join(base, 'alerts'), blastDir: path.join(base, 'blast'), filingsDir: path.join(base, 'filings'), foDir: path.join(base, 'fo'), bhavStkDir: path.join(base, 'bhav') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(dirs.foDir, `${D}.json`), JSON.stringify({ day: D, symbols: { AAA: { lot: 100 }, BBB: { lot: 50 } } }));
  const csv = 'date,sym,expiry,strike,type,open,high,low,close,settle,oi,chgOi,vol,under,underSrc,lot\n' +
    `${PREV},AAA,2026-10-27,100,CE,1,1,1,1,1,0,0,10,100,u,100\n${PREV},AAA,2026-10-27,105,CE,1,1,1,1,1,0,0,1000,100,u,100\n${PREV},BBB,2026-10-27,190,PE,1,1,1,1,1,0,0,1,200,u,50\n`;
  fs.writeFileSync(path.join(dirs.bhavStkDir, `stk-${PREV.replace(/-/g, '')}.csv.gz`), zlib.gzipSync(csv));
  const blastFile = path.join(dirs.blastDir, `${D}.jsonl.gz`);
  let written = 0;
  const lines = blastLines(15 * 60 + 29);
  const writeBlastUntil = (t) => { const keep = lines.filter((l) => { const o = JSON.parse(l); return (o.keys ? o.at : o.t) <= t; }); for (const l of keep.slice(written)) fs.appendFileSync(blastFile, zlib.gzipSync(l + '\n')); written = keep.length; };
  let clock = T(9, 0);
  const calls = [];
  const fetch = async (url) => {
    calls.push({ url, at: clock });
    if (!/^https:\/\/www\.nseindia\.(com|in)\//.test(url)) throw new Error('non-NSE url ' + url);   // 28-11: nseindia.com 301s to nseindia.in
    const body = url.includes('pre-open') ? PREOPEN : url.includes('equity-stockIndices') ? FOINDEX : '';
    return { ok: true, status: 200, headers: { raw: () => ({ 'set-cookie': ['nsit=x; Path=/'] }) }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  const loaded = [];
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { loaded.push(req); return origLoad.call(this, req, ...rest); };
  const gf = global.fetch; let globalFetchCalls = 0;
  global.fetch = async () => { globalFetchCalls++; throw new Error('global fetch must not be used'); };
  const L = H.createLogger({ ...dirs, fetch, now: () => clock, sleep: async (ms) => { clock += ms; } });
  const at = async (t, fn) => { clock = t; if (fn) fn(); writeBlastUntil(clock); await L.tick(); };
  try {
    await at(T(9, 8, 20));
    await at(T(9, 16, 10));
    await at(T(9, 21, 10));
    await at(T(9, 30, 10), () => fs.appendFileSync(path.join(dirs.alertsDir, `alerts-${D}.jsonl`), JSON.stringify(ALERT(T(9, 30, 0))) + '\n' + JSON.stringify(ALERT(T(9, 30, 0), { id: 'idx', subject: 'NIFTY 25000 CE', tag: 'INDEX' })) + '\n'));
    await at(T(9, 45, 10));
    await at(T(10, 0, 30), () => fs.appendFileSync(path.join(dirs.filingsDir, `${D}.jsonl`), JSON.stringify(FILING(T(10, 0, 0))) + '\n' + JSON.stringify(FILING(T(10, 0, 5), { symbol: 'AAA', subject: 'Copy of Newspaper Publication', sortTime: 'x' })) + '\n'));
    await at(T(10, 1, 0));
  } finally { Module._load = origLoad; global.fetch = gf; }
  const files = []; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else files.push(path.relative(base, p).replace(/\\/g, '/')); } };
  walk(base);
  return { rows: H.readDay(D, dirs.dir), calls, loaded, globalFetchCalls, files, st: H.readState(D, dirs.dir), info: L.info(), dirs };
}

(async () => {
  const day = await loggerDay();
  {
    const bad = day.loaded.filter((r) => FORBIDDEN.test(r));
    eq(bad, [], 'a full logger day loads no delivery / order / broker module');
    eq(day.globalFetchCalls, 0, 'global fetch never called (only the injected NSE client)');
    ok(day.calls.length > 0 && day.calls.every((c) => /^https:\/\/www\.nseindia\.(com|in)\//.test(c.url)), `every outbound request is a public NSE URL (${day.calls.length})`);
    const gaps = day.calls.slice(1).map((c, i) => c.at - day.calls[i].at);
    ok(gaps.every((g) => g >= 1500), `NSE requests ≥ 1.5 s apart (min gap ${Math.min(...gaps)} ms)`);
    eq(day.st.nseCalls, day.calls.length, 'NSE request counter persisted = requests made');
    const outside = day.files.filter((f) => !/^(hyp|alerts|blast|filings|fo|bhav)\//.test(f));
    eq(outside, [], 'the logger wrote only inside its own directories');
    ok(day.files.filter((f) => f.startsWith('hyp/')).every((f) => /^hyp\/(2026-10-16\.jsonl|state-2026-10-16\.json(\.bak)?|preopen\/2026-10-16(-0945)?\.json(\.bak)?)$/.test(f)), 'its outputs: day rows, state, pre-open + 09:45 snapshots');
    ok(day.rows.every((r) => r.info === 'LOG_ONLY'), 'every row is labelled LOG_ONLY');
    eq(day.info.lastError, null, 'no tick error');
  }

  console.log('\n  logger day: the four hypotheses');
  {
    const by = (h) => day.rows.filter((r) => r.hypothesis === h);
    eq(by('H4').map((r) => [r.symbol, r.features.direction, r.time]), [['AAA', 'UP', '09:08:21'], ['BBB', 'DOWN', '09:08:21']], 'H4: AAA UP (gap +1 %, imb +0.5), BBB DOWN (gap −1 %, imb −0.43), CCC no call — predicted at 09:08 (stamped at the response, after the polite 1.5 s gap)');
    eq(by('H4').map((r) => [r.outcome.move, r.outcome.hit, r.outcome.src]), [['UP', true, 'nse-0945'], ['DOWN', true, 'nse-0945']], 'H4 outcome filled at 09:45 from the NSE F&O snapshot (+1.58 % / −1.06 %)');
    ok(by('H4').every((r) => r.loggedAt <= T(9, 9) || r.t < T(9, 15)) && by('H4').every((r) => r.t < T(9, 15)), 'H4 predictions are stamped before the 09:15 open (outcome did not exist)');
    eq(by('H4')[0].features.volRatio, null, 'pre-open volume ratio = null (UNMEASURED) with no 20-day history');
    ok(/UNMEASURED/.test(by('H4')[0].features.volWhy), 'and says UNMEASURED with the day count');
    const h2 = by('H2');
    eq(h2.map((r) => [r.symbol, r.sides[0], r.time, r.contract.map((c) => c.strike)]), [['AAA', 'CE', '09:20:06', [100]]], 'H2: AAA +1 % → CE; only the 100 CE has ≥ 25 % of its prior-day volume; stamped 09:20:06 (data < 09:21)');
    const h1 = by('H1');
    eq(h1.map((r) => [r.symbol, r.sides[0], r.contract.map((c) => c.strike)]), [['AAA', 'CE', [105, 110]]], 'H1: heavy CE writing at 105 → the 105 CE (Rs 4.94) + 110 CE (Rs 2.72), both < Rs 5 within ±2 strikes; 100 CE (Rs 7.3) not; the INDEX alert ignored');
    const h3 = by('H3');
    eq(h3.map((r) => [r.symbol, r.features.category, r.time, r.sides]), [['AAA', 'ORDER', '10:00:00', ['CE', 'PE']]], 'H3: the order filing (time = our receive time), the newspaper copy ignored');
    eq(h3[0].features.receiveLagSec, 90, 'H3 fast lane: receive lag = our seenAt − exchange time (90 s)');
  }

  /* ═══════════════ 2 pre-open ═══════════════ */
  console.log('\n2 pre-open parse + H4 rule');
  {
    const p = H.parsePreopen(PREOPEN);
    ok(p.ok && p.rows.length === 3 && p.bad === 1, 'NSE shape: 3 rows parsed, 1 malformed row counted (not silently dropped)');
    eq(p.rows[0], { sym: 'AAA', iep: 101, prevClose: 100, buyQty: 30000, sellQty: 10000, preVol: 5000, lastUpdate: '16-Oct-2026 09:07:58', lastUpdateAt: T(9, 7, 58) }, 'AAA row: IEP, prev close, buy / sell qty, final quantity, update time');
    const alt = H.parsePreopen({ data: [{ metadata: { symbol: 'X', iep: 10, previousClose: 9.8, finalQuantity: 3 }, detail: { preOpenMarket: { ati: { totalbuyQuantity: 5, totalSellQuantity: 1 } } } }] });
    ok(alt.ok && alt.rows[0].iep === 10 && alt.rows[0].buyQty === 5 && alt.rows[0].preVol === 3, 'alternative shape (metadata.iep + ati quantities) parses');
    const bad = H.parsePreopen({ data: [{ metadata: { symbol: 'X' } }] });
    ok(!bad.ok && /parse_failed/.test(bad.why), 'a shape change → parse_failed, never "no imbalance"');
    ok(!H.parsePreopen({ error: 'blocked' }).ok, 'no data[] → parse_failed');
    const f = H.h4Features(p.rows[0], { days: 0, measured: false, bySym: new Map() });
    eq([f.gapPct, f.imb], [1, 0.5], 'features: gap 1 %, imbalance (30k − 10k) / 40k = 0.5');
    eq([H.h4Predict({ gap: 0.005, imb: 0.2 }), H.h4Predict({ gap: -0.005, imb: -0.2 }), H.h4Predict({ gap: 0.006, imb: -0.3 }), H.h4Predict({ gap: 0.0049, imb: 0.9 }), H.h4Predict({ gap: null, imb: 1 })], ['UP', 'DOWN', null, null, null], 'rule: UP at gap ≥ +0.5 % & imb ≥ +0.20; DOWN mirrored; disagreement or small gap → no call');
    /* 20-day history */
    const hd = path.join(TMP, 'hist');
    for (let i = 1; i <= 19; i++) { const d = new Date(Date.parse('2026-09-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10); fs.mkdirSync(path.join(hd, 'preopen'), { recursive: true }); fs.writeFileSync(path.join(hd, 'preopen', `${d}.json`), JSON.stringify({ rows: [{ sym: 'AAA', preVol: 1000 }] })); }
    let h = H.volHistory(D, hd);
    ok(!h.measured && h.days === 19, '19 stored days → volume UNMEASURED');
    fs.writeFileSync(path.join(hd, 'preopen', '2026-09-30.json'), JSON.stringify({ rows: [{ sym: 'AAA', preVol: 3000 }] }));
    h = H.volHistory(D, hd);
    ok(h.measured && h.days === 20, '20 stored days → measured');
    const g = H.h4Features(p.rows[0], h);
    eq(g.volRatio, 4.5455, 'volRatio = 5000 / mean of 20 days (19 × 1000 + 3000) / 20 = 1,100 → 4.55');
    fs.writeFileSync(path.join(hd, 'preopen', `${D}.json`), JSON.stringify({ rows: [{ sym: 'AAA', preVol: 1e9 }] }));
    eq(H.volHistory(D, hd).bySym.get('AAA').includes(1e9), false, 'the day itself never enters its own history (no look-ahead)');
    const rows = H.deriveH4({ day: D, fetchedAt: T(9, 8, 20), parsed: p, hist: h });
    eq(rows.map((r) => [r.symbol, r.features.h4v]), [['AAA', true], ['BBB', null]], 'H4V flag: AAA volume-confirmed; BBB no history → null (UNMEASURED, not false)');
    const o = H.h4Outcome(rows[0], { open: 100, last: 99 }, 'x');
    eq([o.move, o.hit, o.signRight], ['DOWN', false, false], 'outcome: −1 % against an UP call = miss');
    eq(H.h4Outcome(rows[0], null, 'x').why, 'NO_PRICE', 'no price → NO_PRICE (never a 0 % return)');
  }

  /* ═══════════════ 3 fast lane ═══════════════ */
  console.log('\n3 time-to-first-move, media delay, classifier, session');
  {
    const bars = [{ t: T(9, 15), c: 101 }, { t: T(9, 16), c: 101.2 }, { t: T(10, 1), c: 101.3 }, { t: T(10, 2), c: 101.9 }, { t: T(10, 3), c: 100 }];
    const fm = H.firstMove(bars, T(10, 0), T(15, 30), 0.005, 100);
    eq([fm.time, fm.dir, fm.ret], ['10:02:00', 'UP', 0.0059], 'first ≥ 0.5 % 1-min return after the filing: 10:02 UP +0.59 % (the 09:15 gap is before the filing)');
    const g = H.firstMove(bars, T(9, 15), T(15, 30), 0.005, 100);
    eq([g.time, g.ret], ['09:15:00', 0.01], 'overnight filing: the 09:15 bar vs the previous close (+1 %) is the first move');
    eq(H.firstMove(bars, T(9, 15), T(15, 30), 0.005, null).time, '10:02:00', 'no previous close → the first bar cannot be scored, the next ones are');
    eq(H.firstMove(bars, T(10, 0), T(15, 30), 0.05, 100), null, 'k = 5 % → none (null, never 0 minutes)');
    ok(H.PREREG.H3.k === 0.005, 'k is pre-registered at 0.5 %');
    const row = { symbol: 'AAA', features: { category: 'ORDER', filingAt: T(9, 58, 30), receivedAt: T(10, 0) } };
    const news = [
      { kind: 'MEDIA', symbols: ['AAA'], seen: T(10, 30), title: 'AAA bags Rs 500 crore order', src: 'et' },
      { kind: 'MEDIA', symbols: ['AAA'], seen: T(10, 10), title: 'AAA CEO interview', src: 'bs' },
      { kind: 'FILING', symbols: ['AAA'], seen: T(10, 5), title: 'AAA order' },
      { kind: 'MEDIA', symbols: ['BBB'], seen: T(10, 6), title: 'BBB wins order' },
    ];
    const m = H.mediaFor(row, news);
    eq([m.time, m.delayMin, m.beforeFiling], ['10:30:00', 31.5, false], 'media delay: first same-event MEDIA item (keyword match, same stock) 31.5 min after the filing');
    eq(H.mediaFor(row, news.slice(1)), null, 'no same-event media → null (UNMEASURED, never 0)');
    eq([['Financial Results', ''], ['Outcome of Board Meeting', 'approved the Financial Results for the quarter'], ['Outcome of Board Meeting', 'appointment of director'], ['Bagging/Receiving of orders/contracts', ''], ['Press Release', 'Company secures new order worth Rs 100 crore'], ['Acquisition', ''], ['Action(s) taken or orders passed', ''], ['General Updates', 'SEBI passed an order against the promoter'], ['Certificate under SEBI (Depositories and Participants) Regulations, 2018', ''], ['Disclosure under SEBI Takeover Regulations', ''], ['Pendency of Litigation(s)/dispute(s) or the outcome impacting the Company', 'received an order from GST Authority']].map(([subject, detail]) => H.classifyFiling({ subject, detail })),
      ['RESULTS', 'RESULTS', null, 'ORDER', 'ORDER', 'MA', 'REGULATOR', 'REGULATOR', null, null, 'REGULATOR'], 'material classifier: results / orders / M&A / regulator; routine SEBI certificates + SAST disclosures excluded; subject wins over detail');
    eq(H.parseNseTime('16-Oct-2026 09:58:30'), T(9, 58, 30), 'NSE time "16-Oct-2026 09:58:30" = IST');
    eq(H.parseNseTime('2026-10-16'), null, 'unknown time format → null, never a guess');
    const s1 = H.effectiveSession(T(8, 0)), s2 = H.effectiveSession(T(11, 0)), s3 = H.effectiveSession(T(16, 0)), s4 = H.effectiveSession(T(10, 0, 0, '2026-10-17'));
    eq([s1.day, H.hms(s1.t), s2.day, H.hms(s2.t), s3.day, H.hms(s3.t), s4.day, H.hms(s4.t)], [D, '09:15:00', D, '11:00:00', '2026-10-19', '09:15:00', '2026-10-19', '09:15:00'], 'session: pre-open → 09:15; in session → itself; after close / Saturday → next session 09:15');
  }

  /* ═══════════════ 4 evaluation ═══════════════ */
  console.log('\n4 evaluation thresholds');
  {
    const good = { n: 40, clusters: 12, rows: 50, recall: 0.5, timeP95: 0.1, clusterP95: 0.2, precision: 0.2, base: 0.05, liftLo: 2.1 };
    eq(H.verdictOf(good).verdict, 'PASS', 'all five checks pass → PASS');
    eq(H.verdictOf({ ...good, n: 29 }).verdict, 'COLLECTING', 'n 29 moves → COLLECTING');
    eq(H.verdictOf({ ...good, clusters: 9 }).verdict, 'COLLECTING', '9 clusters → COLLECTING');
    eq(H.verdictOf({ ...good, rows: 0 }).verdict, 'COLLECTING', 'no prediction row → COLLECTING');
    eq(H.verdictOf({ ...good, recall: 0.15 }).verdict, 'FAIL', 'recall above the time p95 but not the cluster p95 → FAIL');
    eq(H.verdictOf({ ...good, liftLo: 1 }).verdict, 'FAIL', 'lift lower bound exactly 1 → FAIL (must be > 1)');
    eq(H.verdictOf({ ...good, precision: 0.099 }).verdict, 'FAIL', 'precision 1.98 × base → FAIL (needs ≥ 2 ×)');
    eq(H.verdictOf({ ...good, precision: 0.1 }).verdict, 'PASS', 'precision exactly 2 × base → PASS');
    ok(Object.isFrozen(H.PREREG) && Object.isFrozen(H.PREREG.GATE) && H.PREREG.evalFrom === '2026-10-16', 'PREREG frozen; evaluation starts 2026-10-16');
    eq([H.PREREG.GATE.minMoves, H.PREREG.GATE.minClusters, H.PREREG.GATE.liftLowAbove, H.PREREG.GATE.precisionVsBase], [30, 10, 1, 2], 'gate numbers = the owner order (30 moves, 10 clusters, lift low > 1, 2 × base)');

    const TD = require('../tools/hypotheses-daily.js');
    const days = []; for (let i = 0; i < 12; i++) days.push(new Date(Date.parse('2026-11-02T00:00:00Z') + i * 864e5).toISOString().slice(0, 10));
    const syms = Array.from({ length: 20 }, (_, i) => `S${i}`);
    const U = syms.flatMap((s) => ['CE', 'PE'].map((side) => ({ cluster: `${s}|${side}`, sym: s, side, src: 'STOCK' })));
    const movesOf = (day) => [0, 1, 2].map((j) => { const sym = `S${(j * 7 + day.charCodeAt(9)) % 20}`; return { sym, side: j % 2 ? 'PE' : 'CE', day, start: { t: H.atMin(day, 600 + j * 60), price: 3 } }; });
    const mk = (day, perfect) => movesOf(day).map((m, j) => ({ hypothesis: 'H1', symbol: perfect ? m.sym : `S${(j * 3 + 11 + day.charCodeAt(9)) % 20}`, sides: [perfect ? m.side : (m.side === 'CE' ? 'PE' : 'CE')], t: m.start.t - (perfect ? 10 : 200) * 60e3 }));
    const ctx = (perfect) => ({ iter: 200, censusOf: (d) => ({ bars: 'official', moves: movesOf(d) }), universeOf: () => U, rowsOf: (d) => mk(d, perfect) });
    const P1 = TD.evaluate2x('H1', days, ctx(true));
    ok(P1.verdict === 'PASS' && P1.n === 36 && P1.recall === 1, `perfect predictor (36 moves, ${P1.clusters} clusters) → PASS (recall 1, precision ${P1.precision}, base ${P1.base})`);
    const F1 = TD.evaluate2x('H1', days, ctx(false));
    ok(F1.verdict === 'FAIL' && F1.recall === 0, `no-skill predictor → FAIL (${F1.why})`);
    const few = TD.evaluate2x('H1', days.slice(0, 5), ctx(true));
    eq(few.verdict, 'COLLECTING', '5 days (15 moves) → COLLECTING even when perfect');
    eq(TD.evaluate2x('H2', days, ctx(true)).n, 12, 'H2 class = moves starting 09:21–10:20 only (fixture moves at 10:00 / 11:00 / 12:00 → only the 10:00 one per day, 12)');

    const h4ctx = (mode) => ({ iter: 200, h4Of: (d) => {
      const U4 = new Map(); for (let i = 0; i < 50; i++) U4.set(`X${i}`, i < 3 ? 0.02 : i < 6 ? -0.02 : 0.001);
      const preds = mode === 'perfect' ? [0, 1, 2].map((i) => ({ sym: `X${i}`, dir: 'UP', v: null })).concat([3, 4, 5].map((i) => ({ sym: `X${i}`, dir: 'DOWN', v: null })))
        : mode === 'inverted' ? [0, 1, 2].map((i) => ({ sym: `X${i}`, dir: 'DOWN', v: null })).concat([3, 4, 5].map((i) => ({ sym: `X${i}`, dir: 'UP', v: null }))) : [];
      return { universe: U4, preds };
    } });
    const E = TD.evaluateH4(days, h4ctx('perfect'));
    ok(E.verdict === 'PASS' && E.byDirection.UP.n === 36 && E.byDirection.DOWN.clusters === 12, `H4 perfect: UP + DOWN pass (36 moves each over 12 day-clusters; sign accuracy ${E.signAccuracy.p})`);
    eq(TD.evaluateH4(days, h4ctx('inverted')).verdict, 'FAIL', 'H4 inverted calls → FAIL');
    eq(TD.evaluateH4(days.slice(0, 9), h4ctx('perfect')).verdict, 'COLLECTING', 'H4 on 9 days (27 moves / 9 clusters) → COLLECTING');
    eq(TD.evaluateH4(days, h4ctx('perfect'), 'H4V').verdict, 'UNMEASURED', 'H4V without measured pre-open volume → UNMEASURED');
    eq([TD.isoWeek('2026-10-18'), TD.isoWeek('2026-01-01'), TD.isoWeek('2026-12-31')], ['2026-W42', '2026-W01', '2026-W53'], 'ISO week of the weekly report file name');
  }

  /* ═══════════════ 5 POISON ═══════════════ */
  console.log('\n5 POISON test — nothing stored after the row time can change a row');
  {
    const asOf = T(9, 30, 0);
    const clean = storeOf(blastLines(9 * 60 + 30));
    const poisoned = storeOf(blastLines(15 * 60 + 29, { poisonAfter: asOf }));
    const al = [ALERT(T(9, 30, 0))], alP = al.concat([ALERT(T(9, 31, 0)), ALERT(T(14, 0, 0), { fields: { writing: { type: 'CE', strike: 100, strength: 10 } } })]);
    const a = H.deriveH1({ day: D, asOf, alerts: al, snaps: clean }), b = H.deriveH1({ day: D, asOf, alerts: alP, snaps: poisoned });
    ok(a.length === 1, 'H1 clean: one row');
    eq(strip(b), strip(a), 'H1: future alerts + every later snapshot set to Rs 0.01 / 9e9 volume → identical rows');
    const c2 = H.deriveH2({ day: D, asOf: T(9, 21, 5), snaps: storeOf(blastLines(560)), priorVol: PRIOR });
    const p2 = H.deriveH2({ day: D, asOf: T(15, 0), snaps: storeOf(blastLines(15 * 60 + 29, { poisonAfter: T(9, 20, 59) })), priorVol: PRIOR });
    ok(c2.rows.length === 1, 'H2 clean: one row');
    eq(strip(p2.rows), strip(c2.rows), 'H2: every snapshot from 09:21 on poisoned → identical row (only data < 09:21 used)');
    eq(H.deriveH2({ day: D, asOf: T(9, 20, 59), snaps: storeOf(blastLines(560)), priorVol: PRIOR }).rows, [], 'H2 before 09:21 → nothing (cannot log early)');
    const fl = [FILING(T(10, 0))], flP = fl.concat([FILING(T(10, 0, 1), { sortTime: 'later', subject: 'Financial Results' })]);
    eq(strip(H.deriveH3({ day: D, asOf: T(10, 0), filings: flP, foSet: FO })), strip(H.deriveH3({ day: D, asOf: T(10, 0), filings: fl, foSet: FO })), 'H3: a filing we received 1 s after the row time is invisible');
    eq(H.deriveH3({ day: D, asOf: T(10, 0), filings: fl, foSet: new Set(['BBB']) }), [], 'H3: non-F&O stock ignored');
    const st = storeOf(blastLines(9 * 60 + 40));
    eq(st.at('AAA|CE|110|2026-10-27', T(9, 30, 0)).t, H.atMin(D, 569) + 6000, 'snapshot lookup returns the last minute stamped at or before the time (09:29:06 for 09:30:00)');
  }

  /* ═══════════════ 6 store + NSE client ═══════════════ */
  console.log('\n6 store dedupe, outcome fill, polite NSE client');
  {
    const sd = path.join(TMP, 'store');
    const r1 = H.deriveH3({ day: D, asOf: T(10, 0), filings: [FILING(T(10, 0))], foSet: FO });
    eq(H.appendRows(D, r1, sd).length, 1, 'first append writes the row');
    eq(H.appendRows(D, r1, sd).length, 0, 'the same id again → not duplicated');
    const rows = H.readDay(D, sd); const before = JSON.stringify({ ...rows[0], outcome: null });
    rows[0].outcome = { hit2x: true }; H.rewriteDay(D, rows, sd);
    const after = H.readDay(D, sd)[0];
    ok(after.outcome.hit2x === true && JSON.stringify({ ...after, outcome: null }) === before, 'outcome fill rewrites atomically and leaves the prediction untouched');
    let clock = 0; const sleeps = []; let taken = 0;
    const cl = H.nseClient({ fetch: async () => ({ ok: true, status: 200, headers: { raw: () => ({ 'set-cookie': ['a=b; Path=/'] }) }, text: async () => '{"data":[]}' }), now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; }, counter: { take: () => (taken < 3 ? (taken++, true) : false) } });
    await cl.getJson('https://www.nseindia.com/api/x');
    ok(sleeps.length === 1 && sleeps[0] === 1500, 'cookie then API: the second request waits 1.5 s');
    await cl.getJson('https://www.nseindia.com/api/x');
    let capped = false; try { await cl.getJson('https://www.nseindia.com/api/x'); } catch (e) { capped = /cap/.test(e.message); }
    ok(capped && taken === 3, 'daily cap reached → refuses (no request sent)');
    eq(H.PREREG.NSE.maxPerDay, 200, 'cap = 200 NSE requests / day for this module');
    /* a start after the 09:08–09:11 window with NSE down: history-only, at most 3 tries 5 min apart */
    const ld = path.join(TMP, 'late'); let c2 = T(11, 0); let reqs = 0;
    const L2 = H.createLogger({ dir: path.join(ld, 'hyp'), alertsDir: ld, blastDir: ld, filingsDir: ld, foDir: ld, bhavStkDir: ld, now: () => c2, sleep: async (ms) => { c2 += ms; }, fetch: async () => { reqs++; throw new Error('NSE down'); } });
    for (let i = 0; i < 90; i++) { await L2.tick(); c2 += 20e3; }
    ok(reqs === 3 && H.readDay(D, path.join(ld, 'hyp')).length === 0, `late start + NSE down for 30 min → ${reqs} requests (3 tries), no H4 row`);
    ok(H.PREREG.NSE.minGapMs >= 1000, 'gap ≥ 1 s (owner rule)');
  }

  /* ═══════════════ 7 item 6a ═══════════════ */
  console.log('\n7 stock EMA cross alerts stay INFO_ONLY');
  {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8'));
    eq(cfg.rules.emaCross.on, false, 'config/alerts.json rules.emaCross.on = false (alerts engine delivers no EMA cross)');
    const src = fs.readFileSync(path.join(ROOT, 'ema-cross.js'), 'utf8');
    ok(/return \{ \.\.\.noMsg\(sa\), info: 'INFO_ONLY'/.test(src), 'ema-cross API: every stockAlerts row carries info INFO_ONLY');
    ok(/\(\{ \.\.\.noMsg\(e\), info: 'INFO_ONLY' \}\)/.test(src) && /stockAlertsInfo: 'INFO_ONLY'/.test(src), 'fast (early) stock alerts + the list itself labelled INFO_ONLY');
  }

  console.log('\n  miss-study extension (growing sample)');
  {
    const MS = require('../tools/miss-study.js');
    eq(MS.censusFileOf('1999-01-01', { allowSampled: true }), null, 'a day with no census → null (the study skips it with a note, never throws)');
    const ds = MS.censusDaysSince('2099-01-01', { allowSampled: true });
    eq(ds, [], 'no census day after the start → empty list (the job says "no census day yet")');
    ok(typeof MS.universeOf === 'function', 'universeOf exported for the hypotheses evaluation');
  }

  /* mount */
  console.log('\n  mount: routes answer LOG_ONLY without starting a timer');
  {
    const routes = {};
    const app = { get: (p, fn) => { routes[p] = fn; } };
    const M = require('../hypotheses.mount.js');
    const lg = M.mount(app, { dir: path.join(TMP, 'store'), logger: false });
    eq(lg, null, 'logger:false → no timer');
    const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
    const a = res(); routes['/api/hypotheses/status']({ query: {} }, a);
    ok(a.code === 200 && a.body.info === 'LOG_ONLY' && a.body.evaluation.H1.verdict === 'COLLECTING' && a.body.evalFrom === '2026-10-16', 'status: LOG_ONLY, COLLECTING before any evaluation, evalFrom 10-16');
    const b = res(); routes['/api/hypotheses/day']({ query: { day: D } }, b);
    ok(b.body.ok && b.body.n === 1, 'day rows served');
    const c = res(); routes['/api/hypotheses/day']({ query: { day: '../x' } }, c);
    eq(c.code, 400, 'bad day → 400');
  }

  console.log(`\nhypotheses: ${n} checks passed`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.log('  (temp dir left: ' + e.message + ')'); }
})().catch((e) => { console.error(e); process.exit(1); });
