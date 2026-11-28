'use strict';
/* @test:unit @test:failure @test:concurrency — api-calls.js, the shared Dhan daily call counter (T158, docs/248).
   Every case runs in its own temp directory (API_CALLS_DIR) with its own policy file (API_CALLS_CONFIG):
   nothing here can touch data/api-calls or make a Dhan call. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const ROOT = path.join(__dirname, '..');
const MOD = path.join(ROOT, 'api-calls.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'api-calls-test-'));
let caseNo = 0;

function setup(policy = {}) {
  const d = path.join(TMP, `c${++caseNo}`);
  fs.mkdirSync(d, { recursive: true });
  const cfg = path.join(d, 'policy.json');
  /* the S3 time window (16:00-08:00) is tested in its own case; elsewhere it is off so a case never depends on the wall clock */
  fs.writeFileSync(cfg, JSON.stringify(policy.windows === undefined ? { ...policy, windows: { s3: null } } : policy));
  process.env.API_CALLS_DIR = path.join(d, 'counter');
  process.env.API_CALLS_CONFIG = cfg;
  AC._resetForTests();
  return { dir: process.env.API_CALLS_DIR, cfg };
}
const AC = require(MOD);
const IST = 330 * 60000;
const at = (day, hm) => Date.parse(`${day}T${hm}:00Z`) - IST;      // an IST wall-clock instant
const readDay = (dir, day) => JSON.parse(fs.readFileSync(path.join(dir, `${day}.json`), 'utf8'));

function child(code, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', code], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { err += b; });
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve(out) : reject(new Error(`child exit ${c}: ${err.slice(0, 400)}`))));
  });
}

(async () => {
  console.log('api-calls — shared daily Dhan call counter\n');

  /* 1. shape + ensure + file-missing behaviour */
  {
    const { dir } = setup({});
    const day = '2026-10-13', t = at(day, '10:00');
    const r0 = await AC.reserve('s3', 1, { endpoint: '/v2/charts/intraday', mustExist: true, now: t });
    ok(!r0.ok && r0.code === 'NO_DAY_FILE' && !fs.existsSync(path.join(dir, `${day}.json`)), 'file missing + mustExist (S3 rule) → refused NO_DAY_FILE, and no file is created');
    const st0 = AC.status(day);
    ok(st0.ok && st0.exists === false && /0 Dhan calls/.test(st0.note), 'status() of a missing day says exists:false and "make 0 Dhan calls"');
    const e1 = await AC.ensureToday({ now: t });
    const e2 = await AC.ensureToday({ now: t });
    ok(e1.ok && e1.created && e2.ok && !e2.created, 'ensureToday() creates the file once, then reports it exists');
    const d = readDay(dir, day);
    ok(d.day === day && d.limit === 90000 && d.reserveForBot === 0 && d.enforceBot === false && d.caps.s3 === 20000 && d.total === 0
       && d.shares.bot === 50000 && d.shares.tools === 20000 && d.shares.s3 === 20000
       && typeof d.bySource === 'object' && typeof d.byEndpoint === 'object' && d.updatedAt && d.createdAt, 'new file = owner 2026-10-13: {limit 90,000, reserveForBot 0, enforceBot false, caps.s3 20,000, shares bot 50,000 / tools 20,000 / s3 20,000, total 0, …}');
    ok(AC.DEFAULTS.limit === 90000 && AC.DEFAULTS.windows.s3.from === '16:00' && AC.DEFAULTS.windows.s3.to === '08:00', 'DEFAULTS = the owner\'s numbers, S3 window 16:00-08:00 IST');
    const r1 = await AC.reserve('s3', 1, { endpoint: '/v2/charts/intraday', mustExist: true, now: t });
    const d1 = readDay(dir, day);
    ok(r1.ok && r1.counted && r1.total === 1 && r1.remaining === 89999 && d1.bySource.s3 === 1 && d1.byEndpoint['/v2/charts/intraday'] === 1,
      'with the file present S3 reserves: total 1, remaining 89,999 (90,000 − 1)');
    const r2 = await AC.reserve('phase4', 1, { now: at('2026-10-14', '10:00') });
    ok(r2.ok && fs.existsSync(path.join(dir, '2026-10-14.json')), 'a source without mustExist creates the day file itself');
  }

  /* 2. limit, reserve-for-bot, caps, enforceBot */
  {
    const { dir } = setup({ limit: 10, reserveForBot: 4, caps: { s3: 3 } });
    const day = '2026-10-13', t = at(day, '11:00');
    let got = 0;
    for (let i = 0; i < 6; i++) if ((await AC.reserve('s1-tools', 1, { endpoint: 'x', now: t })).ok) got++;
    const r7 = await AC.reserve('s1-tools', 1, { endpoint: 'x', now: t });
    ok(got === 6 && !r7.ok && r7.code === 'DAY_LIMIT' && r7.remaining === 0, 'tools: 6 of limit 10 − reserve 4, the 7th is refused DAY_LIMIT');
    const big = await AC.reserve('phase4', 5, { now: t });
    ok(!big.ok && big.code === 'DAY_LIMIT', 'a batch reserve(n=5) that would pass the line is refused whole');
    const d = readDay(dir, day);
    ok(d.total === 6 && d.refused.total === 6 && d.refused.byCode.DAY_LIMIT === 6 && d.refused.bySource['s1-tools'] === 1, 'refusals are recorded in the file (refused.total / bySource / byCode) and never added to total');
    let botOk = 0;
    for (let i = 0; i < 4; i++) if ((await AC.reserve('bot', 1, { endpoint: 'lane:chain', now: t })).ok) botOk++;
    const over = await AC.reserve('bot', 1, { endpoint: 'lane:chain', now: t });
    ok(botOk === 4 && over.ok && over.counted && over.overLimit === true && readDay(dir, day).total === 11, 'bot uses the reserve (4 more → 10), then is COUNTED but not refused (enforceBot false): total 11, overLimit');
    const s = await AC.setPolicy('enforceBot', 'true', { now: t, why: 'test' });
    const refusedBot = await AC.reserve('bot', 1, { endpoint: 'lane:chain', now: t });
    ok(s.ok && !refusedBot.ok && refusedBot.code === 'DAY_LIMIT' && readDay(dir, day).policyChanges.length === 1, 'setPolicy(enforceBot true) is logged in the file and the bot is then refused at the limit');
    const t2 = at('2026-10-15', '20:00');
    let s3ok = 0;
    for (let i = 0; i < 3; i++) if ((await AC.reserve('s3', 1, { now: t2 })).ok) s3ok++;
    const cap = await AC.reserve('s3', 1, { now: t2 });
    ok(s3ok === 3 && !cap.ok && cap.code === 'SOURCE_CAP', 'caps.s3 (3 here, 20,000 in production) refuses the 4th S3 call SOURCE_CAP');
    const capOpt = await AC.reserve('phase4', 2, { now: t2, cap: 1 });
    ok(!capOpt.ok && capOpt.code === 'SOURCE_CAP', 'a caller-given cap is honoured too (min of file cap and opts.cap)');
    const bad = await AC.reserve('Bad Name!', 1, { now: t2 });
    const badN = await AC.reserve('s3', 0, { now: t2 });
    ok(!bad.ok && bad.code === 'BAD_SOURCE' && !badN.ok && badN.code === 'BAD_N', 'a bad source name or n is refused, never counted');
  }

  /* 2b. owner 2026-10-13: three shares (bot 50,000 · tools 20,000 · s3 20,000) + the S3 window 16:00-08:00 */
  {
    const { dir } = setup({ limit: 1000, reserveForBot: 0, shares: { bot: 4, tools: 3, s3: 2 }, windows: { s3: { from: '16:00', to: '08:00' } } });
    const day = '2026-10-15', t = at(day, '11:00');
    let tools = 0;
    for (const src of ['s1-tools', 'tool:orb', 'phase4']) if ((await AC.reserve(src, 1, { now: t })).ok) tools++;
    const t4 = await AC.reserve('tool:other', 1, { now: t });
    ok(tools === 3 && !t4.ok && t4.code === 'SHARE' && /tools share: 3 \+ 1 > 3/.test(t4.reason), 's1-tools, tool:* and phase4 spend ONE tools share; the 4th call is refused SHARE');
    const day3 = await AC.reserve('s3', 1, { now: t });
    ok(!day3.ok && day3.code === 'OUTSIDE_WINDOW' && /16:00–08:00/.test(day3.reason), 'S3 at 11:00 IST → refused OUTSIDE_WINDOW (S3 fetches 16:00-08:00 only)');
    const n1 = await AC.reserve('s3', 1, { now: at(day, '16:00') }), n2 = await AC.reserve('s3-underlying', 1, { now: at('2026-10-15', '23:59') });
    const n3 = await AC.reserve('s3', 1, { now: at(day, '23:00') });
    ok(n1.ok && n2.ok && !n3.ok && n3.code === 'SHARE', "S3 at 16:00 and an 's3-*' worker at 23:59 are inside the window and share the s3 share; the 3rd is refused SHARE");
    const early = await AC.reserve('s3', 1, { now: at('2026-10-16', '07:59') }), late = await AC.reserve('s3', 1, { now: at('2026-10-16', '08:00') });
    ok(early.ok && !late.ok && late.code === 'OUTSIDE_WINDOW', 'the window wraps midnight: 07:59 next day inside (a NEW day = a new share), 08:00 outside');
    let bot = 0; for (let i = 0; i < 5; i++) { const r = await AC.reserve('bot', 1, { endpoint: 'lane:quote', now: t }); if (r.ok && r.counted) bot++; }
    const last = await AC.reserve('bot', 1, { endpoint: 'lane:quote', now: t });
    ok(bot === 5 && last.ok && last.overLimit === true && last.code === 'SHARE', 'the bot past its share (4) is COUNTED, never refused, and flagged overLimit SHARE (count-only until enforceBot)');
    const st = AC.status(day);
    ok(st.byGroup.bot.used === 6 && st.byGroup.bot.over === true && st.byGroup.bot.enforced === false && st.byGroup.tools.used === 3 && st.byGroup.tools.remaining === 0 && st.byGroup.s3.used === 2 && st.byGroup.s3.window.from === '16:00',
      'status().byGroup: used / share / remaining / over / window / enforced per group');
    const ss = await AC.setPolicy('shares.tools', '5', { now: t, why: 'test' });
    const t5 = await AC.reserve('tool:other', 1, { now: t });
    ok(ss.ok && ss.from === 3 && ss.to === 5 && t5.ok, 'setPolicy shares.tools 3 → 5 is logged and applies at once');
    ok(!(await AC.setPolicy('shares.nobody', '5', { now: t })).ok, 'an unknown share group is refused');
    void dir;
  }

  /* 2c. owner 2026-11-28: S3 may call Dhan ALL DAY on a weekend / NSE holiday (real market-calendar.js) */
  {
    setup({ limit: 1000, reserveForBot: 0, windows: { s3: { from: '16:00', to: '08:00' } } });
    const sat = await AC.reserve('s3', 1, { now: at('2026-11-28', '14:00') });
    ok(sat.ok && sat.counted, 'Sat 2026-11-28 14:00 → s3 allowed (weekend, no session)');
    const mon = await AC.reserve('s3', 1, { now: at('2026-11-30', '14:00') });
    ok(!mon.ok && mon.code === 'OUTSIDE_WINDOW', 'Mon 2026-11-30 14:00 → OUTSIDE_WINDOW (trading day keeps 16:00-08:00)');
    const hol = await AC.reserve('s3', 1, { now: at('2026-11-24', '11:00') });
    ok(hol.ok && hol.counted, 'NSE holiday Tue 2026-11-24 11:00 → s3 allowed (listed in config/market-holidays.json)');
    const tool = await AC.reserve('s1-tools', 1, { now: at('2026-11-28', '14:00') });
    ok(tool.ok, 'tools lane is unaffected (it has no window)');
    ok(AC.nonTradingDay('2026-11-28') && AC.nonTradingDay('2026-11-24') && !AC.nonTradingDay('2026-11-30') && !AC.nonTradingDay('2026-11-08'),
      'calendar: Sat / holiday = no session; Mon and the listed Sunday Muhurat session 2026-11-08 = session day (normal window)');
    ok(AC.nonTradingDay('2031-06-07') && !AC.nonTradingDay('2031-06-04'), 'year not in the calendar: weekend open, weekday fail-closed (normal window)');
    const st = AC.status('2026-11-28');
    ok(st.byGroup.s3.windowAllDay === true && AC.status('2026-11-30').byGroup.s3.windowAllDay === false, 'status().byGroup.s3.windowAllDay shows the rule');
    AC._setNonTradingForTests(() => { throw new Error('calendar broken'); });
    const broken = await AC.reserve('s3', 1, { now: at('2026-12-05', '12:00') });
    AC._setNonTradingForTests(null);
    ok(!broken.ok && broken.code === 'OUTSIDE_WINDOW', 'a broken calendar fails closed (normal 16:00-08:00 window), never crashes reserve()');
  }

  /* 3. roll-over at IST midnight */
  {
    const { dir } = setup({});
    const a = Date.parse('2026-10-13T18:29:59.500Z');               // 23:59:59.5 IST on 10-13
    await AC.reserve('s1-tools', 2, { now: a });
    await AC.reserve('s1-tools', 1, { now: a + 1000 });            // 00:00:00.5 IST on 10-14
    ok(readDay(dir, '2026-10-13').total === 2 && readDay(dir, '2026-10-14').total === 1, 'roll-over: 23:59:59.5 IST counts on 10-13, 00:00:00.5 IST starts 2026-10-14.json at 1');
    ok(AC.msToNext000005(Date.parse('2026-10-13T18:30:00Z')) === 5000 && AC.msToNext000005(Date.parse('2026-10-13T18:29:59Z')) === 6000, 'the daily timer fires at 00:00:05 IST');
  }

  /* 4. lock: stale recovery, timeout, fail closed */
  {
    const { dir } = setup({});
    const lock = path.join(dir, '.lock');
    fs.mkdirSync(dir, { recursive: true });
    const deadPid = await new Promise((res) => { const p = spawn(process.execPath, ['-e', '0']); p.on('close', () => res(p.pid)); });
    fs.writeFileSync(lock, JSON.stringify({ pid: deadPid, host: os.hostname(), at: Date.now(), nonce: 'dead' }));
    let t0 = Date.now();
    const r1 = await AC.reserve('s1-tools', 1);
    ok(r1.ok && Date.now() - t0 < 1000 && AC.stats().staleBroken === 1 && !fs.existsSync(lock), `a lock left by a dead pid (${deadPid}) is broken at once (${Date.now() - t0} ms) and the call is counted`);
    fs.writeFileSync(lock, JSON.stringify({ pid: 4242, host: 'another-host', at: Date.now() - 60e3, nonce: 'old' }));
    const r2 = await AC.reserve('s1-tools', 1);
    ok(r2.ok && AC.stats().staleBroken === 2, 'a lock older than 10 s (holder on another host) is broken as stale');
    fs.writeFileSync(lock, '');
    const past = new Date(Date.now() - 30e3); fs.utimesSync(lock, past, past);
    const r2b = await AC.reserve('s1-tools', 1);
    ok(r2b.ok && AC.stats().staleBroken === 3, 'an EMPTY lock (holder died mid-write) is judged by its mtime and broken after 10 s');
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)']);
    await new Promise((r) => setTimeout(r, 150));
    fs.writeFileSync(lock, JSON.stringify({ pid: holder.pid, host: os.hostname(), at: Date.now(), nonce: 'live' }));
    t0 = Date.now();
    const r3 = await AC.reserve('s1-tools', 1);
    const waited = Date.now() - t0;
    ok(!r3.ok && r3.code === 'LOCK_TIMEOUT' && waited >= 1900 && waited < 4000, `a live holder: the tool waits the 2 s maximum (${waited} ms) then is REFUSED (fail closed)`);
    const r4 = await AC.reserve('bot', 1, { waitMs: 200 });
    ok(r4.ok && r4.counted === false && AC.stats().uncounted === 1, 'the bot (count-only) is never blocked by the lock: ok, counted:false, uncounted +1');
    ok(fs.existsSync(lock) && JSON.parse(fs.readFileSync(lock, 'utf8')).nonce === 'live', 'a live holder\'s lock is never broken or removed');
    holder.kill();
    await new Promise((r) => holder.on('close', r));
    const r5 = await AC.reserve('s1-tools', 1);
    ok(r5.ok && readDay(dir, AC.istDay()).total === 4, 'after the holder dies its lock is recovered; total is exact (4)');
  }

  /* 5. corrupt day file → fail closed for tools, count-only bot stays up */
  {
    const { dir } = setup({});
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${AC.istDay()}.json`), '{"day": "2026-');
    const r = await AC.reserve('s3', 1);
    const b = await AC.reserve('bot', 1);
    ok(!r.ok && /fail closed/.test(r.reason) && b.ok && b.counted === false, 'a corrupt day file: S3/tools refused (fail closed); bot ok but NOT counted (never a guessed count)');
    ok(AC.status().ok === false && AC.status().exists === true, 'status() reports the corrupt file instead of a number');
  }

  /* 6. concurrency: two processes × 1,000 reserves → exact total */
  {
    const { dir, cfg } = setup({ limit: 100000, reserveForBot: 0 });
    const code = (src) => `const AC = require(${JSON.stringify(MOD)}); (async () => { let ok = 0, bad = 0, codes = {};
      for (let i = 0; i < 1000; i++) { const r = await AC.reserve(${JSON.stringify(src)}, 1, { endpoint: 'ep-' + (i % 3) }); if (r.ok) ok++; else { bad++; codes[r.code] = (codes[r.code] || 0) + 1; } }
      process.stdout.write(JSON.stringify({ ok, bad, codes, stats: AC.stats() })); })();`;
    const env = { API_CALLS_DIR: dir, API_CALLS_CONFIG: cfg };
    const t0 = Date.now();
    const [a, b] = (await Promise.all([child(code('s3'), env), child(code('phase4'), env)])).map((s) => JSON.parse(s));
    const d = readDay(dir, AC.istDay());
    ok(a.ok === 1000 && b.ok === 1000, `both processes got all 1,000 (refused: ${JSON.stringify(a.codes)} / ${JSON.stringify(b.codes)}; ${Date.now() - t0} ms)`);
    ok(d.total === 2000 && d.bySource.s3 === 1000 && d.bySource.phase4 === 1000, `exact total under contention: ${d.total} = 1000 + 1000, no lost update`);
    ok(d.byEndpoint['ep-0'] + d.byEndpoint['ep-1'] + d.byEndpoint['ep-2'] === 2000, 'byEndpoint sums to the total');
    ok(!fs.existsSync(path.join(dir, '.lock')) && fs.readdirSync(dir).filter((f) => /\.tmp-|\.stale-/.test(f)).length === 0, 'no lock, temp or stale file left behind');
  }

  /* 7. dhan-rate wiring: one place, before the request, no double count, refusal fails the job only */
  {
    const { dir } = setup({ limit: 100, reserveForBot: 0 });
    const R = require(path.join(ROOT, 'dhan-rate.js'));
    R._reset();
    ok(AC.procSource() === 'tool:api-calls.test', 'a process that is not <repo>/server.js is never counted as "bot" (here: tool:api-calls.test)');
    AC.setSource('s1-tools');
    let sent = 0;
    await R.run('data', 0, async () => { sent++; return 1; });
    await R.run('chain', 0, async () => { sent++; return 1; });
    await R.run('t', 0, async () => { sent++; return 1; });
    let d = readDay(dir, AC.istDay());
    ok(sent === 3 && d.total === 2 && d.bySource['s1-tools'] === 2 && d.byEndpoint['lane:data'] === 1 && d.byEndpoint['lane:chain'] === 1,
      'every data / chain lane job is counted under the process source; a non-Dhan lane ("t") is not');
    const pre = await AC.reserve('s3', 1, { endpoint: '/v2/charts/rollingoption', prepay: true });
    await R.run('data', 0, async () => { sent++; return 1; });
    d = readDay(dir, AC.istDay());
    ok(pre.ok && d.total === 3 && d.bySource.s3 === 1 && d.bySource['s1-tools'] === 2 && AC.stats().prepaidUsed === 1, 'prepay: an explicit reserve(s3) covers the next lane call — counted once, not twice');
    await AC.setPolicy('limit', 3, { why: 'test' });
    let ran = false, err = null;
    try { await R.run('data', 0, async () => { ran = true; return 1; }); } catch (e) { err = e; }
    ok(err && err.code === 'DHAN_BUDGET' && !ran && R.stats().data.budgetRefusals === 1, 'over the budget the lane job is rejected DHAN_BUDGET and the request function never runs (fail closed)');
    await AC.setPolicy('limit', 10, { why: 'test' });
    const v = await R.run('data', 0, async () => 'next');
    ok(v === 'next', 'the lane is not stalled: the next job runs once the budget allows');
    AC.setSource('s3', { mustExist: true });
    process.env.API_CALLS_DIR = path.join(dir, 'empty');
    err = null;
    try { await R.run('data', 0, async () => 1); } catch (e) { err = e; }
    ok(err && err.code === 'DHAN_BUDGET' && err.budget.code === 'NO_DAY_FILE', 'a process declared s3 (mustExist) makes 0 calls while the day file is missing');
    process.env.API_CALLS_DIR = dir;
  }

  /* 8. phase4-dhan names its source; the HTTP route is read-only */
  {
    const P4 = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));
    ok(P4.sourceForWorker('s3-underlying') === 's3' && P4.sourceForWorker('opt-w1') === 'phase4', "phase4-dhan: workers 's3-*' count as s3, every other worker as phase4");
    const src = fs.readFileSync(path.join(ROOT, 'tools', 'phase4-dhan.js'), 'utf8');
    ok(/e\.code === 'DHAN_BUDGET'\) throw Object\.assign\([^;]*code: 'STOP'/.test(src), 'phase4-dhan turns a DHAN_BUDGET refusal into STOP (the job stops, it does not retry)');
    const { dir } = setup({});
    await AC.reserve('s1-tools', 3, { endpoint: 'x' });
    const routes = {};
    AC.mount({ get: (p, h) => { routes[p] = h; } }, { daily: false });
    const call = (q) => new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, b }); } }; routes['/api/api-calls/today']({ query: q }, res); });
    const a = await call({});
    const bad = await call({ day: 'x' });
    ok(a.code === 200 && a.b.exists && a.b.total === 3 && a.b.remainingForTools === 89997 && a.b.botMode === 'COUNT_ONLY' && a.b.byGroup && bad.code === 400, 'GET /api/api-calls/today → total 3, remainingForTools 89,997, byGroup, botMode COUNT_ONLY; bad day → 400');
    const before = fs.readFileSync(path.join(dir, `${AC.istDay()}.json`), 'utf8');
    await call({});
    ok(fs.readFileSync(path.join(dir, `${AC.istDay()}.json`), 'utf8') === before, 'the route never writes');
  }

  AC._resetForTests();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.log('  (temp dir left: ' + e.message + ')'); }
  console.log(`\n${n} assertions passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
