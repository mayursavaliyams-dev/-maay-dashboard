'use strict';
/**
 * improve-research — "what does the bot need most now?" (owner 29-11). Reads the bot's own evidence, runs the
 * backtests, and writes data/alert-report/improve.json: one verdict per alert rule + a ranked improvement task list.
 * The Improvement Task page (master-task.js, group "improve") and the Alert Report show it. INFO_ONLY, 0 broker calls.
 *
 * Evidence: (1) live alert record — /api/scorecard?days=30 (every scored alert, right / wrong / unclear);
 *           (2) backtest of every backtestable rule over the full held 1-min range (tools/alert-backtest.js);
 *           (3) data gaps — alerts that could not be scored (NO_DATA share).
 * CLI: node tools/improve-research.js [--days 30] [--no-backtest]   (daily task Claude-Improve-Research 16:20 Mon–Fri)
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'alert-report', 'improve.json');
const R = require(path.join(ROOT, 'public', 'js', 'alert-rules.js'));
const BTK = require(path.join(ROOT, 'tools', 'alert-backtest.js'));
const PORT = Number(process.env.PORT || 3000);
/* fixes already made in code: the task stays visible as FIXED — WAITING (live proof) until the evidence catches up,
   instead of looking open (owner 30-11: the Improvement tab showed the SuperTrend+EMA live-record task as open after the fix) */
const FIXES = [
  { source: 'SUPERTREND+EMA', match: /^Live record incomplete/, at: '2026-11-30', commit: '67c047f1d', check: 'stEmaDayLog',
    what: 'Every SuperTrend+EMA alert is now also written to data/stock-paper-supertrend-log/<day>.jsonl and the scorecard reads it. The live verdict becomes complete as new trading days come in.' },
];
/* generic actions that a filter-study task replaces for the same rule (one concrete task instead of three vague ones) */
const SUPERSEDED_BY_FILTER = ['side-split', 'weak-wrong', 'no-edge', 'weak'];
const slug = (x) => String(x).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

function get(p) {
  return new Promise((res) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p, timeout: 60000 }, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (_) { res(null); } }); })
      .on('error', () => res(null)).on('timeout', function () { this.destroy(); res(null); });
  });
}

async function main() {
  const a = process.argv.slice(2), days = Number((a[a.indexOf('--days') + 1]) || 30) || 30, t0 = Date.now();
  const sc = await get('/api/scorecard?days=' + days);
  const live = sc && Array.isArray(sc.summary) ? sc.summary : [];
  const range = BTK.heldRange();
  const bts = {};
  if (!a.includes('--no-backtest') && range.min && range.max) {
    for (const rule of Object.keys(BTK.RULES)) {
      try { const r = BTK.run({ rule, from: range.min, to: range.max }); bts[rule] = { from: r.from, to: r.to, trades: r.trades.length, days: r.days.length, summary: r.summary }; }
      catch (e) { bts[rule] = { error: e.message }; }
    }
  }
  const rules = [], tasks = [];
  let fs2 = null; try { fs2 = require('../safe-write').readJsonSync(path.join(path.dirname(OUT), 'filter-study.json')); } catch (_) { fs2 = null; }
  const robustOf = {}; for (const r of (fs2 && fs2.rules) || []) if (r.robust && r.robustGain) robustOf[r.rule] = r;
  let superseded = 0;
  for (const s of live) {
    const meta = R.bySource(s.source) || { source: s.source, name: s.source, rule: '—', page: '/scorecard.html' };
    const hClose = s.h && s.h.close || {}, all = Object.values(hClose).filter((v) => typeof v === 'number').reduce((x, y) => x + y, 0);
    const extra = { firstShare: s.n ? s.first / s.n : null, noDataShare: all ? (hClose.NO_DATA || 0) / all : null };
    const bt = meta.bt && bts[meta.bt] && bts[meta.bt].summary ? bts[meta.bt].summary : null;
    if (bt) extra.side = bt.side;
    const res = R.actions(s.source, s.h, extra);
    const btv = bt ? R.verdict(bt.all.h) : null;
    rules.push({ source: s.source, name: meta.name, rule: meta.rule, page: meta.page, n: s.n, first: s.first, verdict: res.verdict, backtest: bt ? { verdict: btv, from: bts[meta.bt].from, to: bts[meta.bt].to, trades: bts[meta.bt].trades, all: bt.all, side: bt.side } : null, actions: res.actions });
    /* live record complete? a rule the backtest fires far more often than the live record shows is under-counted live
       (e.g. SUPERTREND+EMA is read from the 500-message alert inbox — measured 29-11: 410 kept of ~2,400 on 27-11) */
    if (bt && sc && Array.isArray(sc.days) && sc.days.length && bts[meta.bt].days) {
      const liveRate = s.n / sc.days.length, btRate = bts[meta.bt].trades / bts[meta.bt].days;
      if (btRate > 0 && liveRate < 0.5 * btRate) res.actions.unshift({ p: 1, k: 'live-incomplete', t: 'Live record incomplete: about ' + Math.round(liveRate) + ' alerts / day recorded vs ~' + Math.round(btRate) + ' / day in the backtest of the same rule — the live verdict uses a small slice. Write every alert of this rule to a day log (the alert inbox keeps only 500 messages).' });
    }
    res.actions.forEach((x) => {
      if (meta.bt && robustOf[meta.bt] && SUPERSEDED_BY_FILTER.includes(x.k)) { superseded++; return; }   // the filter task below covers it
      const fix = FIXES.find((f) => f.source === s.source && f.match.test(x.t));
      const k = x.k || slug(x.t.replace(/[-+]?\d[\d.,]*%?/g, '')).slice(0, 40);
      tasks.push({ id: 'imp-' + slug(s.source) + '-' + k, k, p: x.p, title: meta.name + ': ' + x.t, rule: s.source, ruleName: meta.name, verdict: res.verdict.label, page: '/alert-report.html',
        status: fix ? 'FIXED_WAITING' : 'OPEN', fix: fix ? { at: fix.at, commit: fix.commit, what: fix.what, check: fix.check } : null,
        how: k === 'live-incomplete' || /^Live record incomplete/.test(x.t) ? 'Alert Report → Live record: alerts / day of this rule close to the backtest (~' + Math.round(bts[meta.bt].trades / bts[meta.bt].days) + ' / day).' : (R.HOW[x.k] || 'Alert Report → Live record → this rule.'),
        evidence: s.n + ' live alerts (' + days + ' days)' + (bt ? ' · backtest ' + bts[meta.bt].trades + ' trades ' + bts[meta.bt].from + '…' + bts[meta.bt].to : '') });
    });
  }
  /* filter study (tools/alert-filter-study.js, P2 30-11): a filter that helped on LEARN and TEST becomes a concrete task */
  const LIVE_BT = new Set(R.RULES.map((x) => x.bt).filter(Boolean));
  /* research-only rules (e.g. the EMA pullback rules, owner 30-11): no live alert yet → one research task comparing them
     with the live cross rule of the same timeframe, using the same filter, on the TEST period */
  const editOf = (rr, f) => { const x = rr && rr.rows.find((y) => y.filter === f); return x ? x.test.all : null; };
  for (const r of Object.values(robustOf)) {
    if (LIVE_BT.has(r.rule)) continue;
    const base = robustOf[r.rule.replace(/-pb1?$/, '')] || (fs2.rules || []).find((y) => y.rule === r.rule.replace(/-pb1?$/, ''));
    const f = 'breadth+vwap', me = editOf(r, f), cross = editOf(base, f), me0 = editOf(r, 'none'), cross0 = editOf(base, 'none');
    if (!me || !cross || !me0 || !cross0) continue;
    tasks.push({ id: 'imp-research-' + r.rule, k: 'research', status: 'NEW', ruleName: r.ruleName, p: 3, rule: r.rule, verdict: 'RESEARCH',
      title: r.ruleName + ': on TEST the pullback entry gave close edge ' + me0.close.edge + ' (no filter) / ' + me.close.edge + ' (breadth + VWAP) vs the live cross ' + cross0.close.edge + ' / ' + cross.close.edge + ' — but ' + Math.round(me.n / Math.max(1, cross.n)) + '× more alerts. Next: a capped version (best 1–2 per stock per day) before any live alert.',
      how: 'Alert Report → Backtest → rule ' + r.rule + ' vs ' + r.rule.replace(/-pb1?$/, '') + ', filter "Breadth + VWAP": compare edge AND alerts per day.',
      page: '/alert-report.html#bt', evidence: 'filter study ' + String(fs2.builtAt || '').slice(0, 10) + ' · ' + r.testTrades + ' TEST alerts (' + r.testDays + ' days)' });
  }
  for (const r of Object.values(robustOf)) {
    if (!LIVE_BT.has(r.rule)) continue;
    r.ruleName = (R.RULES.find((x) => x.bt === r.rule) || {}).name || r.ruleName;   // the same name as the live rows (one entry per rule in the page filter)
    tasks.push({ id: 'imp-filter-' + r.rule, k: 'filter', status: 'NEW', ruleName: r.ruleName, how: 'Alert Report → Backtest → rule ' + r.rule + ', filter "' + r.robust + '", All held: the edge must stay above "No filter". Then a tag on the live alert for 2 weeks.', p: 2, title: r.ruleName + ': add the filter "' + r.robustName + '" — it raised the close edge by +' + r.robustGain.learn + ' (LEARN) and +' + r.robustGain.test + ' (TEST, from ' + fs2.split + '). Show it as a tag on the alert first (INFO_ONLY), check 2 weeks live, then decide.',
      rule: r.rule, verdict: 'filter helps on LEARN + TEST', page: '/alert-report.html#improve', evidence: 'filter study ' + String(fs2.builtAt || '').slice(0, 10) + ' · ' + r.learnTrades + ' LEARN + ' + r.testTrades + ' TEST alerts' });
  }
  /* bot-wide items the evidence shows */
  const scoredRules = rules.filter((r) => r.verdict.code !== 'NOT_SCORED' && r.verdict.code !== 'TOO_FEW');
  const works = scoredRules.filter((r) => r.verdict.code === 'WORKS' || r.verdict.code === 'WEAK');
  if (scoredRules.length && works.length === 0) tasks.push({ id: 'imp-no-edge-anywhere', k: 'no-edge-anywhere', status: 'OPEN', how: 'Alert Report → Live record: at least one rule with verdict WORKS.', p: 1, title: 'No alert rule shows a clear edge yet: before adding new alerts, improve one existing rule at a time with a filter + backtest (start with the rule that has the most alerts).', rule: 'ALL', verdict: 'NO EDGE', page: '/alert-report.html', evidence: scoredRules.length + ' scored rules, 0 with a clear edge' });
  if (range.max) tasks.push({ id: 'imp-history', k: 'history', status: 'OPEN', how: 'Alert Report → Backtest: the held range (top line) starts earlier each week.', p: 3, title: 'Backtests only cover ' + range.min + ' … ' + range.max + ' of 1-min data: let the 5-year backfill continue so every rule can be checked over more months.', rule: 'DATA', verdict: '—', page: '/backfill-board.html', evidence: range.symbols + ' stocks held' });
  const ORD = { OPEN: 0, NEW: 0, FIXED_WAITING: 1 };
  tasks.sort((x, y) => (ORD[x.status] || 0) - (ORD[y.status] || 0) || x.p - y.p);
  const out = { builtAt: new Date().toISOString(), superseded, filterStudyAt: fs2 && fs2.builtAt || null, secs: Math.round((Date.now() - t0) / 1000), days, scorecardDays: sc ? (sc.days || []).length : 0, range, rules, tasks, backtests: Object.fromEntries(Object.entries(bts).map(([k, v]) => [k, { from: v.from, to: v.to, trades: v.trades, days: v.days, error: v.error }])) };
  fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT + '.tmp', JSON.stringify(out, null, 1)); fs.renameSync(OUT + '.tmp', OUT);
  console.log('[improve-research] ' + rules.length + ' rules, ' + tasks.length + ' tasks, ' + out.secs + ' s');
}
if (require.main === module) main().catch((e) => { console.error('[improve-research] FAILED ' + e.message); process.exit(1); });
module.exports = { main };
