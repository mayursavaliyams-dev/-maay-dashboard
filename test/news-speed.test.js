'use strict';
/* @test:unit @test:integration @test:failure — new modules (02-10-2026): origin-feeds + news-speed. Contract tests, nothing prior to pin. */
/* origin-feeds: RSS/Atom parsed, watched names matched whole-word, both times kept, first read after a start
   left out of the delay, a refused site shown as refused. news-speed: per-source delay with bad publish times
   counted not averaged, filing → newspaper trail, the 06:00 report (window, headline rule, dedup, score, saved). */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const O = require('../origin-feeds.js'); const NSm = require('../news-speed.js');
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);

(async () => {
  console.log('news-speed\n');
  /* ── parsing and matching ── */
  const atom = '<feed><entry><title>8-K - ACCENTURE PLC (0001467373) (Filer)</title><link rel="alternate" type="text/html" href="https://www.sec.gov/x"/><updated>2026-10-01T06:45:00-04:00</updated><id>urn:a1</id></entry></feed>';
  const rss = '<rss><channel><item><title><![CDATA[Cognizant Reports Third Quarter 2026 Results]]></title><link>https://prn/x</link><pubDate>Wed, 28 Oct 2026 20:05:00 +0000</pubDate><guid>g1</guid></item><item><title>Wiproxy Corp news</title><link>https://prn/y</link><pubDate>bad date</pubDate></item></channel></rss>';
  const A = O.parseFeed(atom, 'atom'), R = O.parseFeed(rss, 'rss');
  ok(A.length === 1 && A[0].link === 'https://www.sec.gov/x' && A[0].publishedAt === Date.parse('2026-10-01T06:45:00-04:00'), 'Atom entry: title, link, publish time');
  ok(R.length === 2 && R[0].title.startsWith('Cognizant') && R[1].publishedAt === null, 'RSS item read; an unreadable date stays null (never guessed)');
  ok(O.matchWatch(A[0].title, O.DEFAULT_WATCH)[0].moves.includes('INFY') && O.matchWatch('Wiproxy Corp news', O.DEFAULT_WATCH).length === 0, 'watched name matched as a whole word (Accenture → INFY…; "Wiproxy" is not Wipro)');

  /* ── polling: both times kept, first read flagged, refused site reported ── */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-')); let clock = at('2026-10-01', 16, 20);
  let body = atom, refuse = false;
  const fake = async (u) => (refuse && /prnewswire/.test(u) ? { ok: false, status: 403, text: async () => '' } : { ok: true, status: 200, text: async () => (/sec\.gov.*8-K/.test(u) ? body : '<rss></rss>') });
  const F = O.create({ dir, now: () => clock, fetch: fake, cfgFile: path.join(dir, 'none.json') });
  await F.tick();
  let rows = F.rowsOf('2026-10-01');
  ok(rows.length === 1 && rows[0].firstRead === true && rows[0].publishedAt && rows[0].seenAt === clock, 'first read after a start: kept with both times, flagged firstRead (its gap is our downtime)');
  body = atom.replace('urn:a1', 'urn:a2').replace('06:45:00', '06:58:00'); clock = at('2026-10-01', 16, 29); refuse = true;
  await F.tick();
  rows = F.rowsOf('2026-10-01');
  const r2 = rows.find((r) => r.uid.endsWith('urn:a2'));
  ok(r2 && r2.firstRead === false && r2.lagSec === 60, `a new filing on the next read: delay measured ${r2 && r2.lagSec} s (published 16:28, seen 16:29)`);
  const st = F.status().find((s) => s.key === 'prnewswire');
  ok(st.ok === false && /403/.test(st.error), 'a site that refuses is shown as refused with its reason');
  await F.tick(); ok(F.rowsOf('2026-10-01').length === 2, 'the same item is never stored twice');

  /* ── news-speed over files ── */
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-'));
  fs.mkdirSync(path.join(data, 'nse-filings')); fs.mkdirSync(path.join(data, 'news'));
  const D = '2026-10-01';
  const fil = [
    { seenAt: new Date(at(D, 10, 58, 5)).toISOString(), symbol: 'SYMBIOTEC', company: 'Symbiotec Pharmalab Limited', subject: 'General Updates', detail: 'EIR from US FDA', time: '01-Oct-2026 10:57:00', sortTime: '2026-10-01 10:57:00', file: 'https://nse/x.pdf' },
    { seenAt: new Date(at(D, 11, 0, 50)).toISOString(), symbol: 'LT', company: 'Larsen & Toubro Limited', subject: 'Bagging/Receiving of orders/contracts', detail: 'Larsen & Toubro wins a mega order', time: '01-Oct-2026 11:00:00', sortTime: '2026-10-01 11:00:00', file: null },
    { seenAt: new Date(at(D, 12, 1, 0)).toISOString(), symbol: 'LT', company: 'Larsen & Toubro Limited', subject: 'Trading Window', detail: 'closure', time: '01-Oct-2026 12:00:00', sortTime: '2026-10-01 12:00:00', file: null },
  ];
  fs.writeFileSync(path.join(data, 'nse-filings', `${D}.jsonl`), fil.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const med = [
    { title: 'Symbiotec Pharmalab surges after Pithampur facility gets EIR from US FDA', url: 'https://bs/1', source: 'bs', sourceName: 'Business Std', publishedAt: new Date(at(D, 11, 16)).toISOString(), capturedAt: new Date(at(D, 11, 30)).toISOString(), stocks: [], impactScore: 40 },
    { title: 'L&T bags mega order; shares rally, record high', url: 'https://et/1', source: 'et', sourceName: 'ET Markets', publishedAt: new Date(at(D, 11, 40)).toISOString(), capturedAt: new Date(at(D, 11, 45)).toISOString(), stocks: ['LT'], impactScore: 70 },
    { title: 'L&T bags mega order; shares rally, record high', url: 'https://mint/1', source: 'mint', sourceName: 'Mint', publishedAt: new Date(at(D, 11, 41)).toISOString(), capturedAt: new Date(at(D, 11, 45)).toISOString(), stocks: ['LT'], impactScore: 70 },
    { title: '5 stocks to watch: Kirloskar, others', url: 'https://et/2', source: 'et', sourceName: 'ET Markets', publishedAt: new Date(at(D, 9, 0)).toISOString(), capturedAt: new Date(at(D, 9, 5)).toISOString(), stocks: ['VEDL'], impactScore: 30 },
    { title: 'Old evergreen story', url: 'https://mc/1', source: 'mc', sourceName: 'Moneycontrol', publishedAt: '2024-01-01T00:00:00Z', capturedAt: new Date(at(D, 9, 5)).toISOString(), stocks: [], impactScore: 10 },
  ];
  fs.writeFileSync(path.join(data, 'news', `news-${D}.jsonl`), med.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const titleStocks = (t) => (/L&T/.test(t) ? ['LT'] : []);
  const NS = NSm.create({ dataDir: data, origin: F, foSymbols: () => ['LT', 'SYMBIOTEC', 'VEDL', 'INFY', 'TCS'], titleStocks, now: () => at('2026-10-02', 5, 41),
    classify: (c) => (/orders/.test(c) ? { verdict: 'MAPPED', type: 'ORDER / DEAL' } : /Trading Window/.test(c) ? { verdict: 'NOT_A_CATALYST' } : { verdict: 'UNMAPPED' }),
    sentiment: (t) => (/bags|rally|record/.test(t) ? { score: 60, label: 'BULLISH' } : { score: 0, label: 'NEUTRAL' }) });
  const m = NS.measure(D);
  const nse = m.find((r) => r.source === 'NSE Reg-30 filings'), mc = m.find((r) => r.source === 'Moneycontrol'), sec = m.find((r) => r.source === 'SEC EDGAR 8-K');
  ok(nse.n === 3 && nse.p50 === 60, `NSE filing → bot: median ${nse.p50} s`);
  ok(mc.bad === 1 && mc.p50 === null, 'a 2-year-old publish time is counted as bad time, never averaged in');
  ok(sec && sec.n === 1 && sec.p50 === 60, 'SEC 8-K delay counts only the non-first-read item (60 s)');
  const tr = NS.trails(D);
  const sy = tr.rows.find((r) => r.symbol === 'SYMBIOTEC');
  ok(sy && sy.media && sy.media.gapMin === 19 && sy.weSawSec === 65, 'trail: filing 10:57 → bot +65 s → Business Std 11:16 (+19 min)');

  const rep = NS.buildReport('2026-10-02', { from: at(D, 6, 0), to: at('2026-10-02', 5, 40) });
  const lt = rep.rows.find((r) => r.symbol === 'LT');
  ok(lt && lt.count === 2 && lt.items.some((i) => i.source === 'NSE filing') && lt.items.filter((i) => i.stage === 'MEDIA').length === 1, 'report: L&T order filing + one newspaper story (the same story from two sites counted once; trading-window filing left out)');
  ok(lt.score >= 7 && lt.sign === '+' && lt.side === 'CALL', `report: L&T score ${lt.score}/10 + CALL (catalyst filing, 2 source types, strong tone, high impact)`);
  ok(!rep.rows.some((r) => r.symbol === 'VEDL'), 'a stock named only in a story\'s tags, not in its headline, is left out');
  ok(rep.rows.every((r) => r.score >= 1 && r.score <= 10 && ['+', '−', '±'].includes(r.sign) && ['CALL', 'PUT', 'WAIT'].includes(r.side)), 'every row carries score 1–10, +/− and CALL/PUT/WAIT');
  ok(fs.existsSync(path.join(data, 'news-report', '2026-10-02.json')) && fs.readFileSync(path.join(data, 'news-report', '2026-10-02.html'), 'utf8').includes('LT'), 'report saved as JSON and HTML in data/news-report');
  ok(NS.reportDays()[0] === '2026-10-02' && NS.reportOf('2026-10-02').rows.length === rep.rows.length, 'saved days listed; an old report opens again');

  /* routes + 05:40 timer */
  const routes = {}; const app = { get: (p, f) => { routes['GET ' + p] = f; }, post: (p, f) => { routes['POST ' + p] = f; } };
  const call = (k, query = {}, loop = true) => new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(o) { resolve({ code: this.code, ...o }); }, setHeader() {} }; routes[k]({ query, body: {}, loop }, res); });
  const data2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ns2-'));
  let now2 = at('2026-10-05', 5, 39);
  const M = NSm.mount(app, { dataDir: data2, origin: null, foSymbols: () => [], noTimer: true, now: () => now2, isLoopback: (req) => !!req.loop });
  const v = await call('GET /api/news-speed', { day: D });
  ok(v.ok && v.chain.length >= 8 && v.chain.some((c) => /SEC EDGAR/.test(c.name)) && v.chain.some((c) => /Bloomberg/.test(c.name) && /^NO/.test(c.inBot)), 'GET /api/news-speed: the chain with what is read and what is not (paid terminals: NO)');
  ok((await call('POST /api/news-report/build', { day: '2026-10-05' }, false)).code === 403, 'build only from this PC');
  await M.tick(); ok(!M.reportOf('2026-10-05'), '05:39: no report yet');
  now2 = at('2026-10-05', 5, 40); await M.tick(); ok(!!M.reportOf('2026-10-05'), '05:40: the day\'s report is built and saved');
  const g = await call('GET /api/news-report', { day: '2026-10-05' }); ok(g.ok && g.report.day === '2026-10-05', 'GET /api/news-report returns the saved report');
  /* Monday's report starts where Friday's stopped (weekend news included) */
  fs.mkdirSync(path.join(data2, 'news-report'), { recursive: true });
  const M2 = NSm.create({ dataDir: data2, foSymbols: () => [], now: () => at('2026-10-12', 5, 40) });
  M2.buildReport('2026-10-09'); const mon = M2.buildReport('2026-10-12');
  ok(mon.window.from === new Date(at('2026-10-09', 5, 40)).toISOString(), `Monday's window starts at Friday's 05:40 (${mon.window.from}) — Saturday and Sunday news included`);

  const src = ['origin-feeds.js', 'news-speed.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  ok(!/placeOrder|\/orders|order_type|transaction_type/i.test(src), 'no order code (read only)');
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
