'use strict';
/* @test:unit @test:integration @test:failure — the Early Buzz Lane (buzz-lane.js, docs/221, owner's spec 7B §J).
   Everything runs in temp folders with a fixed clock and stubbed collectors; no network, the real data/ is never touched. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const B = require('../buzz-lane.js');
const BL = require('../public/js/buzz-logic.js');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const DAY = '2026-10-12';                                        // a Monday (trading day)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buzz-test-'));
const holidayFile = path.join(root, 'holidays.json'); fs.writeFileSync(holidayFile, JSON.stringify({ holidays: [] }));

const NAMES = { INFY: /\binfosys\b/i, TCS: /\btcs\b|tata consultancy/i, SBIN: /\bsbi\b|state bank/i, TATASTEEL: /tata steel/i, WIPRO: /\bwipro\b/i, HCLTECH: /hcl tech/i };
const STUB = {
  detect: (t) => Object.keys(NAMES).filter((s) => NAMES[s].test(String(t))),
  foSymbols: () => Object.keys(NAMES),
  names: (s) => ({ INFY: 'Infosys', TCS: 'Tata Consultancy Services', SBIN: 'State Bank of India' })[s] || null,
  sentiment: (t) => (/acquire|wins|surge/i.test(t) ? { score: 50, label: 'BULLISH' } : /probe|loss/i.test(t) ? { score: -50, label: 'BEARISH' } : { score: 0, label: 'NEUTRAL' }),
  env: {},
};
let clock = at(DAY, 10, 0);
function world(name, extra = {}) {
  const dir = path.join(root, name, 'buzz'), panelDir = path.join(root, name, 'news-panel'), filingsDir = path.join(root, name, 'nse-filings');
  [dir, panelDir, filingsDir].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const feed = { reddit: [], gnews: [], portals: [], fail: {} };
  const coll = (k) => async () => { if (feed.fail[k]) { const e = new Error(feed.fail[k].msg); e.status = feed.fail[k].status; throw e; } return { posts: feed[k].splice(0), requests: 1 }; };
  const px = { candles: [], oi: 1000 };
  const local = async (p) => {
    if (p.startsWith('/api/chart/candles')) return { ok: true, candles: px.candles };
    if (p.startsWith('/api/sources/oi-underlyings')) return { ok: true, at: '12-Oct-2026 10:00:00', row: { latestOI: px.oi } };
    return null;
  };
  const mk = (o = {}) => B.create({ dir, panelDir, filingsDir, holidayFile, now: () => clock, local, collectors: { reddit: coll('reddit'), gnews: coll('gnews'), portals: coll('portals') }, ...STUB, ...extra, ...o });
  const panel = (row) => { const r = { src: 'nse-ann', srcName: 'NSE announcements (RSS)', kind: 'FILING', text: null, link: null, symbols: [], fo: true, category: null, ...row }; fs.appendFileSync(path.join(panelDir, `${new Date(r.seen + 5.5 * 3600e3).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(r) + '\n'); };
  return { dir, panelDir, filingsDir, feed, px, mk, panel };
}
const rd = (id, user, title, t) => ({ id: `reddit|${id}`, src: 'S2', platform: 'reddit', handle: 'u/' + user, domain: 'reddit.com', tier: 'social', at: t, title, text: '', link: `https://www.reddit.com/r/x/${id}` });
const gn = (id, dom, title, t, tier = 'web') => ({ id: `gn|${id}`, src: 'S4', platform: 'gnews', handle: null, domain: dom, outlet: dom, tier, at: t, title, text: '', link: `https://news.google.com/rss/articles/${id}` });
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

(async () => {
  console.log('buzz lane\n');
  const cfg = B.loadConfig();
  ok(cfg.detection.minIndependent === 3 && cfg.detection.windowMin === 60 && cfg.detection.velocityX === 3 && cfg.detection.expireH === 48 && cfg.reliability.badgeMinN === 20 && cfg.reliability.muteBelowPct === 30 && cfg.retentionDays === 90 && cfg.snippetMax === 200
    && cfg.polling.marketMin.S1 === 5 && cfg.polling.marketMin.S2 === 5 && cfg.polling.marketMin.S3 === 10 && cfg.polling.marketMin.S6 === undefined && cfg.telegram.removed === true && cfg.polling.afterHoursMin === 15,
    'config/buzz-sources.json carries every threshold and the cadence (5 / 10 / 15 min) — no number lives only in code');
  assert.throws(() => B.loadConfig(holidayFile)); n++; console.log('  ✓ a config missing its keys stops the lane loudly');

  /* ── independence: unique handles / domains, reposts = 1 ── */
  {
    const t = at(DAY, 9, 30);
    const posts = [
      { platform: 'reddit', handle: 'u/a', at: t, snippet: 'Infosys in talks to acquire Acme, sources say', tier: 'social' },
      { platform: 'reddit', handle: 'u/d', at: t + 60e3, snippet: 'Infosys in talks to acquire Acme, sources say', tier: 'social' },     // a repost
      { platform: 'reddit', handle: 'u/a', at: t + 120e3, snippet: 'More on the Infosys Acme deal talk', tier: 'social' },              // same handle again
      { platform: 'gnews', handle: null, domain: 'smallportal.in', at: t + 180e3, snippet: 'Infosys reportedly eyeing Acme', tier: 'web' },
      { platform: 'gnews', handle: null, domain: 'smallportal.in', at: t + 240e3, snippet: 'Acme shares jump on Infosys report', tier: 'web' },
    ];
    const r = B.independentOf(posts);
    ok(r.n === 2 && r.tiers.length === 2, `independence: a repost counts once, the same handle / domain counts once → 2 sources over 2 tiers (got ${r.n}, ${r.tiers})`);
    ok(B.independentOf([...posts, { platform: 'x', handle: '@c', at: t, snippet: 'Infosys Acme deal near', tier: 'social' }]).n === 3, 'a third handle on another platform makes 3');
  }

  /* ── alias matching, ambiguity, promo, event type ── */
  {
    const E = world('map').mk();
    ok(E.mapText('Infosys in talks to acquire Acme').status === 'MAPPED' && E.mapText('Infosys in talks to acquire Acme').syms[0] === 'INFY', 'alias table: "Infosys" → INFY');
    ok(E.mapText('$SBIN set to raise funds').syms[0] === 'SBIN' && E.mapText('NSE:WIPRO likely to announce').syms[0] === 'WIPRO', 'tickers: $SBIN and NSE:WIPRO map to the symbol');
    const amb = E.mapText('Tata group likely to announce a big merger');
    ok(amb.status === 'UNMAPPED' && /ambiguous/.test(amb.why), 'an ambiguous group name ("Tata group") is Unmapped, never guessed');
    const list = E.mapText('Infosys, Wipro and HCL Tech rally');
    ok(list.status === 'UNMAPPED' && /names 3 stocks/.test(list.why), 'a post naming 3 stocks is a list → Unmapped');
    ok(E.mapText('Nifty closes flat').status === 'NONE', 'a post naming no F&O stock is not stored at all (privacy)');
    ok(E.isPromo('INFY multibagger, target 2000, join our telegram channel') && E.isPromo('Call 9876543210 for sure shot tips') && E.isPromo('t.me/paidgroup INFY') && !E.isPromo('Infosys in talks to acquire Acme, sources say'),
      'promo filter: tip / target / multibagger / join channel / phone numbers / paid-group links are PROMO; a plain report is not');
    ok(E.eventTypeOf('Infosys in talks to acquire Acme') === 'M&A / STAKE' && E.eventTypeOf('SBI plans QIP fund raise') === 'CAPITAL' && E.eventTypeOf('Infosys Q2 results date') === 'RESULTS' && E.eventTypeOf('Infosys CEO visits Pune') === 'OTHER',
      'event type uses the news-diagram / agents-engine category keywords (+ the results rule)');
  }

  /* ── state machine: BUZZ → CORROBORATING → CONFIRMED (raw NSE filing first: +1 early), lead time, price %, OI % ── */
  {
    const w = world('sm'); const E = w.mk();
    w.px.candles = [[at(DAY, 9, 35), 100, 100, 100, 100], [at(DAY, 9, 40), 100, 100, 100, 100], [at(DAY, 10, 45), 103, 103, 103, 103], [at(DAY, 10, 50), 103.5, 103.5, 103.5, 103.5]];
    w.feed.reddit.push(rd('a1', 'alpha', 'Infosys in talks to acquire Acme, sources say', at(DAY, 9, 40)), rd('d1', 'delta', 'Infosys in talks to acquire Acme, sources say', at(DAY, 9, 41)), rd('b1', 'bravo', 'Hearing Infosys could announce Acme acquisition soon', at(DAY, 9, 45)), rd('c1', 'charlie', 'Infosys Acme takeover rumour doing the rounds', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0);
    const r1 = await E.tick(clock, { force: true });
    let it = E._items().find((x) => x.symbol === 'INFY');
    ok(it && it.state === 'BUZZ' && it.independent === 3 && it.firstBuzzAt === at(DAY, 9, 40) && it.type === 'M&A / STAKE', `3 independent Reddit handles in 60 min (a repost counted once) open a BUZZ item at the first post (${it && it.state}, ${it && it.independent})`);
    const v1 = E.view().items.find((x) => x.symbol === 'INFY');
    ok(v1.score === null && v1.side === 'WAIT' && v1.label === 'UNVERIFIED' && ['+', '−', '±'].includes(v1.expected), 'while unverified: score null, side WAIT, label UNVERIFIED, expected ± only');
    ok(r1.events.some((e) => e.type === 'buzz') && lines(path.join(w.dir, `changes-${DAY}.jsonl`)).some((c) => c.to === 'BUZZ' && c.evidence && c.evidence.link), 'the change is logged with time and the evidence link');
    w.feed.gnews.push(gn('g1', 'smallportal.in', 'Infosys reportedly eyeing Acme deal', at(DAY, 10, 2)));
    clock = at(DAY, 10, 5);
    const r2 = await E.tick(clock, { force: true });
    it = E._items().find((x) => x.symbol === 'INFY');
    ok(it.state === 'CORROBORATING' && it.tiers.length === 2 && r2.events.some((e) => e.type === 'corroborating' && e.strength === it.strength), `a web outlet adds a second independent tier → CORROBORATING (strength ${it.strength}/10) and an event for rule 30`);
    ok(it.score === null && it.side === 'WAIT', 'CORROBORATING still has no score and side WAIT');
    w.px.oi = 1060;
    w.panel({ id: 'nse-ann|infy-acq', at: at(DAY, 10, 47), seen: at(DAY, 10, 47) + 20e3, title: 'Infosys Limited — Acquisition', text: 'Infosys has informed the Exchange about acquisition of Acme Inc', link: 'https://nsearchives.nseindia.com/corporate/INFY_acq.pdf', symbols: ['INFY'], category: 'Acquisition' });
    clock = at(DAY, 10, 50);
    const r3 = await E.tick(clock, { force: true });
    it = E._items().find((x) => x.symbol === 'INFY');
    ok(it.state === 'CONFIRMED' && it.confirm.kind === 'EXCHANGE FILING' && it.confirm.link === 'https://nsearchives.nseindia.com/corporate/INFY_acq.pdf' && it.confirmedAt === at(DAY, 10, 47), 'an NSE Acquisition filing confirms it: kind, link and time stored');
    ok(it.leadMin === 67, `lead time = confirmedAt − firstBuzzAt = 10:47 − 09:40 = 67 min (got ${it.leadMin})`);
    ok(it.pricePct === 3 && it.oiPct === 6, `price % (100 → 103) and F&O OI % (1000 → 1060) between first buzz and confirmation (got ${it.pricePct}, ${it.oiPct})`);
    ok(it.early === true && r3.events.some((e) => e.type === 'confirmed' && e.leadMin === 67 && e.early), 'a raw NSE filing before any newspaper → "+1 early"; the confirmed event carries the lead for rule 31');
    ok(fs.readdirSync(w.panelDir).every((f2) => /\.jsonl$/.test(f2)) && !fs.existsSync(path.join(root, 'sm', 'news-report')), 'the lane wrote nothing outside data/buzz/ (no news-diagram row, no score, no side touched)');
  }

  /* ── (a) already public: a tier-1 newspaper or filing on the same stock + type in the last 24 h → no buzz ── */
  {
    const w = world('pub'); const E = w.mk();
    w.panel({ id: 'et|tcs1', src: 'et-markets', srcName: 'ET Markets', kind: 'MEDIA', at: at(DAY, 8, 0), seen: at(DAY, 8, 1), title: 'TCS to acquire a German IT firm', symbols: ['TCS'] });
    w.feed.reddit.push(rd('t1', 'u1', 'TCS in talks to acquire German firm, sources say', at(DAY, 9, 40)), rd('t2', 'u2', 'TCS acquisition chatter today', at(DAY, 9, 45)), rd('t3', 'u3', 'TCS buying a German company reportedly', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    ok(!E._items().some((x) => x.symbol === 'TCS'), 'TCS M&A already in ET (tier 1) this morning → the same talk on Reddit is NOT buzz');
  }

  /* ── promo posts are flagged, never counted, never CONFIRMED ── */
  {
    const w = world('promo'); const E = w.mk();
    w.feed.reddit.push(rd('p1', 'pump1', 'Infosys acquisition coming, multibagger, join our telegram channel', at(DAY, 9, 40)), rd('p2', 'pump2', 'Infosys deal, target 2500, buy now', at(DAY, 9, 42)), rd('p3', 'pump3', 'Infosys merger tips — call 9876543210', at(DAY, 9, 44)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    ok(!E._items().length, 'three PROMO posts open nothing (promo posts do not count as sources)');
  }

  /* ── DENIED from an NSE "Rumour Verification" clarification; the verdict rule ── */
  {
    const RX = B.compile(cfg);
    ok(B.clarificationVerdict('The company denies the news; it is speculative and baseless', RX) === 'DENY' && B.clarificationVerdict('We confirm that the board approved the acquisition', RX) === 'CONFIRM' && B.clarificationVerdict('has informed the Exchange about Rumour Verification - Regulation 30(11)', RX) === 'UNCLEAR',
      'clarification text → DENY / CONFIRM / UNCLEAR');
    const w = world('deny'); const E = w.mk();
    w.feed.reddit.push(rd('s1', 'x1', 'SBI set to raise funds via QIP, sources say', at(DAY, 9, 40)), rd('s2', 'x2', 'State Bank QIP likely this week', at(DAY, 9, 45)), rd('s3', 'x3', 'SBI fund raise reportedly next month', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    ok(E._items().some((x) => x.symbol === 'SBIN' && x.state === 'BUZZ'), 'SBIN CAPITAL buzz opened');
    w.panel({ id: 'nse-ann|sbin-rv', at: at(DAY, 11, 0), seen: at(DAY, 11, 0) + 30e3, title: 'State Bank of India — Rumour Verification - Regulation 30(11)', text: 'State Bank of India has informed the Exchange about Rumour Verification - Regulation 30(11)', link: 'https://nsearchives.nseindia.com/corporate/SBIN_rv.pdf', symbols: ['SBIN'], category: 'Rumour Verification - Regulation 30(11)' });
    clock = at(DAY, 11, 5); const r = await E.tick(clock, { force: true });
    const it = E._items().find((x) => x.symbol === 'SBIN');
    ok(it.state === 'DENIED' && it.deny.link === 'https://nsearchives.nseindia.com/corporate/SBIN_rv.pdf' && /DENIED per the spec/.test(it.deny.basis) && r.events.some((e) => e.type === 'denied'), 'an NSE "Rumour Verification - Regulation 30(11)" filing maps to DENIED (text not machine-read → basis stated), event for rule 32');
    ok(it.confirmedAt === null && it.leadMin === null, 'a denied item has no lead time');
  }

  /* ── EXPIRED after 48 h ── */
  {
    const w = world('exp'); const E = w.mk();
    w.feed.reddit.push(rd('w1', 'y1', 'Wipro likely to announce a buyback, sources say', at(DAY, 9, 40)), rd('w2', 'y2', 'Wipro buyback rumour again', at(DAY, 9, 45)), rd('w3', 'y3', 'Wipro buyback reportedly on the table', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    clock = at(DAY, 10, 0) + 47 * 3600e3; await E.tick(clock, { force: true });
    ok(E._items().find((x) => x.symbol === 'WIPRO').state === 'BUZZ', 'still open at 47 h');
    clock = at(DAY, 9, 40) + 48 * 3600e3 + 60e3; await E.tick(clock, { force: true });
    ok(E._items().find((x) => x.symbol === 'WIPRO').state === 'EXPIRED', 'EXPIRED 48 h after the first buzz with no filing, release or tier-1 story');
  }

  /* ── velocity path: ≥ 3× the stored 7-day baseline (from ≥ 2 sources) opens a buzz with only 2 independent sources ── */
  {
    const w = world('vel'); const E = w.mk();
    for (let k = 1; k <= 4; k++) { const d = new Date(Date.parse(DAY + 'T00:00:00Z') - k * 86400e3).toISOString().slice(0, 10); fs.writeFileSync(path.join(w.dir, `posts-${d}.jsonl`), JSON.stringify({ id: `old${k}`, platform: 'reddit', handle: 'u/old', at: at(d, 12, 0), snippet: 'Infosys chat', map: 'MAPPED', syms: ['INFY'], type: 'OTHER', key: 'infosys chat ' + k }) + '\n'); }
    w.feed.reddit.push(rd('v1', 'k1', 'Infosys in talks to acquire Acme, sources say', at(DAY, 9, 40)), rd('v2', 'k2', 'Infosys and Acme deal close, reportedly', at(DAY, 9, 45)), rd('v3', 'k1', 'Infosys Acme acquisition update', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    const it = E._items().find((x) => x.symbol === 'INFY');
    ok(it && it.state === 'BUZZ' && it.independent === 2 && /velocity/.test(it.qualifiedBy), `2 sources but 3 mentions vs a 0.25/h floor baseline → velocity ${it && it.velocity && it.velocity.ratio}× ≥ 3× opens a BUZZ`);
  }

  /* ── reliability (Wilson 95 %) and auto-mute; re-enable ── */
  {
    const w9 = B.wilson(8, 20);
    ok(Math.abs(w9.lo - 0.2188) < 0.0005 && Math.abs(w9.hi - 0.6134) < 0.0005 && B.wilson(0, 0).lo === null, `Wilson 95%: 8 of 20 → ${(w9.lo * 100).toFixed(1)}–${(w9.hi * 100).toFixed(1)}%; n = 0 → null, never 0`);
    const w = world('rel');
    const mkItem = (i, st) => ({ id: `bz-X-${i}`, symbol: 'INFY', type: 'OTHER', state: st, firstBuzzAt: at(DAY, 9, 0) - i * 86400e3, createdAt: at(DAY, 9, 0) - i * 86400e3, changedAt: at(DAY, 9, 0), confirmedAt: st === 'CONFIRMED' ? at(DAY, 9, 30) - i * 86400e3 : null,
      posts: [{ id: `p${i}`, platform: 'reddit', handle: 'u/spammy', tier: 'social', at: at(DAY, 9, 0) - i * 86400e3, snippet: 'x' + i, key: 'x' + i }], history: [] });
    const its = []; for (let i = 1; i <= 20; i++) its.push(mkItem(i, i <= 4 ? 'CONFIRMED' : i <= 10 ? 'DENIED' : 'EXPIRED'));
    fs.writeFileSync(path.join(w.dir, 'items.json'), JSON.stringify({ v: 1, items: its }));
    const E = w.mk();
    const R = E.reliability().find((r) => r.key === 'reddit:u/spammy');
    ok(R && R.n === 20 && R.confirmedPct === 20 && R.deniedPct === 30 && R.badge && R.medianLeadMin === 30 && R.wilsonLo !== null, `per-source record: n 20, confirmed 20%, denied 30%, median lead 30 min, Wilson ${R && R.wilsonLo}–${R && R.wilsonHi}%, badge at n ≥ 20`);
    ok(R.autoMute && R.muted, 'confirmed < 30% with n ≥ 20 → auto-muted (and listed)');
    w.feed.reddit.push(rd('m1', 'spammy', 'Infosys in talks to acquire Acme, sources say', at(DAY, 9, 40)), rd('m2', 'n2', 'Infosys Acme deal near, reportedly', at(DAY, 9, 45)), rd('m3', 'n3', 'Infosys acquisition of Acme likely', at(DAY, 9, 50)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    ok(!E._items().some((x) => OPENS(x)), 'a muted source is not counted: 2 live sources left → no buzz');
    const um = E.setMute('reddit:u/spammy', false);
    ok(um.ok && E.reliability().find((r) => r.key === 'reddit:u/spammy').muted === false && E.reliability().find((r) => r.key === 'reddit:u/spammy').manual === 'unmuted by owner', 're-enable is possible and recorded ("unmuted by owner")');
    ok(!E.reliability().some((r) => 'followers' in r), 'nothing is weighted by followers (no follower field exists)');
  }

  /* ── a blocked source backs off and raises P5 at the 3rd blocked poll ── */
  {
    const w = world('blk'); const E = w.mk();
    w.feed.fail.reddit = { status: 403, msg: 'HTTP 403 (r/IndianStockMarket)' };
    const evs = [];
    for (let k = 0; k < 3; k++) { clock = at(DAY, 10, 0) + k * 61 * 60e3; const r = await E.tick(clock, { force: true }); evs.push(...r.events); }
    const s = E.sourcesView(clock).find((x) => x.key === 'reddit');
    ok(evs.filter((e) => e.type === 'health').length === 1 && s.status === 'BACKOFF' && s.blockedRuns === 3 && s.backoffUntil > clock, `403 three times → backed off (${s.status}) and ONE health event for rule 34`);
    const v = E.sourcesView(clock);
    ok(v.find((x) => x.key === 'x').status === 'N/A' && /X n\/a/.test(v.find((x) => x.key === 'x').na) && /YouTube n\/a/.test(v.find((x) => x.key === 'youtube').na) && /Trends n\/a/.test(v.find((x) => x.key === 'trends').na) && v.find((x) => x.key === 'telegram').status === 'REMOVED' && /REMOVED by owner/.test(v.find((x) => x.key === 'telegram').na),
      'no key configured → "X n/a", "YouTube n/a"; "Trends n/a" (no official API); Telegram REMOVED (owner), not N/A');
    // T41: never OK + 12 blocked runs → N/A with the reason, and no more requests (forced ticks included)
    for (let k = 3; k < 12; k++) { clock = at(DAY, 10, 0) + k * 61 * 60e3; await E.tick(clock, { force: true }); }
    const g = E.sourcesView(clock).find((x) => x.key === 'reddit');
    ok(g.status === 'N/A' && g.on === false && /never OK/.test(g.na) && /12 blocked runs/.test(g.na), `T41 12 blocked runs, never OK → N/A + reason (${g.status}: ${g.na})`);
    const before = g.lastRunAt; clock += 61 * 60e3; await E.tick(clock, { force: true });
    ok(E.sourcesView(clock).find((x) => x.key === 'reddit').lastRunAt === before, 'T41 a given-up source is not asked again (0 requests)');
  }

  /* ── privacy + retention ── */
  {
    const w = world('priv'); const E = w.mk();
    const long = 'Infosys in talks to acquire Acme, sources say. ' + 'x'.repeat(400);
    w.feed.reddit.push(rd('q1', 'pa', long, at(DAY, 9, 40)), rd('q2', 'pb', 'Nifty closes flat today', at(DAY, 9, 41)));
    clock = at(DAY, 10, 0); await E.tick(clock, { force: true });
    const stored = lines(path.join(w.dir, `posts-${DAY}.jsonl`));
    ok(stored.length === 1 && stored[0].snippet.length <= 200 && stored[0].handle === 'u/pa' && !('text' in stored[0]) && !('title' in stored[0]), 'stored post = id, public handle, time, snippet ≤ 200 chars, link (+ derived flags); a post naming no F&O stock is not stored');
    const old = new Date(Date.parse(DAY + 'T00:00:00Z') - 95 * 86400e3).toISOString().slice(0, 10);
    fs.writeFileSync(path.join(w.dir, `posts-${old}.jsonl`), '{}\n');
    const w2 = world('ret'); fs.writeFileSync(path.join(w2.dir, `posts-${old}.jsonl`), '{}\n');
    const E2 = w2.mk(); clock = at(DAY, 10, 0); await E2.tick(clock, { force: true });
    ok(!fs.existsSync(path.join(w2.dir, `posts-${old}.jsonl`)) && E2._state().pruned.files === 1, 'retention 90 days: a 95-day-old posts file is deleted and counted');
  }

  /* ── rendering rules (logic level) ── */
  {
    ok(BL.stateStyle('BUZZ').dash && BL.stateStyle('BUZZ').label === 'UNVERIFIED' && BL.stateStyle('CORROBORATING').label === 'UNVERIFIED' && BL.stateStyle('DENIED').strike && !BL.stateStyle('CONFIRMED').dash,
      'styles: BUZZ / CORROBORATING dashed grey "UNVERIFIED", DENIED struck through, CONFIRMED solid');
    const row = { symbol: 'INFY', score: 8, sign: '+', side: 'CALL' };
    const u = BL.rowView({ state: 'CORROBORATING', expected: '+' }, row);
    ok(u.score === null && u.side === 'WAIT' && u.sign === null && row.score === 8 && row.side === 'CALL', 'unverified: the radar shows no score, side WAIT — and the diagram row is not changed');
    ok(BL.rowView({ state: 'CONFIRMED', early: true }, row).adjText === '+1 early' && BL.rowView({ state: 'CONFIRMED', early: true }, row).score === 8, 'CONFIRMED: the fixed rule\'s own score, "+1 early" shown for a raw NSE filing first');
    ok(BL.rowView({ state: 'DENIED' }, row).adjText === '−1' && BL.rowView({ state: 'DENIED' }, null).adjText === '', 'DENIED: "−1" only when a scored row exists');
    const its = [{ id: 'a', symbol: 'INFY', state: 'BUZZ', firstBuzzAt: 10, strength: 4 }, { id: 'b', symbol: 'TCS', state: 'CORROBORATING', firstBuzzAt: 20, strength: 7 }, { id: 'c', symbol: 'SBIN', state: 'CORROBORATING', firstBuzzAt: 30, strength: 6 }, { id: 'd', symbol: 'WIPRO', state: 'CONFIRMED', firstBuzzAt: 40, leadMin: 25, confirm: { at: 40 + 25 * 60e3 } }, { id: 'e', symbol: 'HCLTECH', state: 'DENIED', firstBuzzAt: 50 }];
    const d1 = BL.d1Buzz(its, ['TCS', 'WIPRO', 'INFY']);
    ok(d1.links.map((l) => l.to).join() === 'TCS,WIPRO' && d1.links.every((l) => l.dash) && d1.sideBox.map((x) => x.id).join() === 'a' && d1.notDrawn.map((x) => x.id).join() === 'c', 'D1: only CORROBORATING+ flows (dotted) to drawn stocks; BUZZ goes to the side box; a corroborated stock not drawn is listed');
    const d2 = BL.d2Lane(its, 0, 1e12);
    ok(d2.dots.length === 5 && d2.leads.length === 1 && d2.leads[0].text === '+25 min lead', 'D2: one dashed dot per item on the Buzz lane, "+25 min lead" line on confirmation');
    const ring = BL.ringSet(its);
    ok(ring.INFY && ring.TCS && ring.SBIN && !ring.WIPRO && !ring.HCLTECH, 'D3: the grey dashed ring marks OPEN buzz only');
    ok(BL.chip({ open: 3, confirmedToday: 1, deniedToday: 2 }) === 'Open buzz: 3 · Confirmed today: 1 · Denied today: 2', 'header chip text');
    ok(BL.filter(its, { state: 'CORROBORATING', minStrength: 7 }).map((x) => x.id).join() === 'b' && BL.filter(its, { q: 'inf' }).length === 1, 'radar filters: state, strength, stock');
  }

  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });

function OPENS(x) { return x.state === 'BUZZ' || x.state === 'CORROBORATING'; }
