#!/usr/bin/env node
'use strict';
/**
 * perf-debt-report — writes PERF-DEBT.md: every raw write / unvalidated read / silent catch in the runtime scope that
 * test/perf-budget.test.js counts, with file:line, a risk tier and a batch plan.
 *
 * Uses test/perf-scan.js — THE SAME scope and patterns as the test — so the totals here are the test's totals.
 * Read-only apart from PERF-DEBT.md. Run: node tools/perf-debt-report.js [--out PERF-DEBT.md] [--check]
 *   --check  write nothing; exit 1 when the totals differ from test/perf-debt-baseline.json
 *
 * TIERS (owner order 2026-10-11)
 *   1 order path   place-guarded, live-connector, broker order code, stop-loss, live-supervisor, execution layer
 *   2 risk engine  risk-*, margin-*, capital, positions book
 *   3 alerts       alerts-engine, alerts.js, alert clients
 *   4 data writers ledgers, archives, opt-candles, iv-history, warehouse, stores, recorders, safe-write itself
 *   5 everything else
 * A file's tier comes from its name (FILE_TIER). server.js holds all of these, so each server.js site is tiered by the
 * code around it (the hit line + the 40 lines above, nearest marker wins) — a heuristic, marked "ctx" in the table.
 */
const fs = require('fs');
const path = require('path');
const SCAN = require('../test/perf-scan.js');

const ROOT = SCAN.ROOT;
const args = process.argv.slice(2);
const OUT = path.resolve(ROOT, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'PERF-DEBT.md');
const CHECK = args.includes('--check');
const BATCH = 25;

const TIER_NAME = { 1: 'order path', 2: 'risk engine', 3: 'alerts', 4: 'data writers', 5: 'everything else' };
const FILE_TIER = [
  [1, /^(place-guarded|live-connector|live-supervisor|live-supervisor-wiring|live-permission|stop-loss|execution-engine|execution-config|limit-order-engine|order-breaker|flatten|broker-connector|connector-select|dhan-connector|upstox-connector|amibroker-bridge|afternoon-engine)\.js$/],
  [2, /^(risk-[a-z-]+|margin-[a-z-]+|capital[a-z-]*|positions-book|event-risk-filter)\.js$/],
  [3, /^(alerts|alerts-engine|alerts-engine\.mount|alerts-prob|public\/js\/(gb2-alert|notify))\.js$/],
  [4, /^(safe-write|opt-candles-archive|iv-snapshot|[a-z-]*ledger|forward-test-logger|option-warehouse|warehouse-[a-z]+|[a-z-]*-store|blast-watch|daily-candles|upstox-candles|dhan-history|[a-z-]+\/candles)\.js$/],
];
/* why afternoon-engine is tier 1: it holds a placeOrder reference (one of the bot's order paths). */
const CTX_MARKERS = [
  [1, /placeOrder|place_order|\/api\/(order|orders|live|execution|nifty\/position|positions\/(enter|exit))|execution|stop-?loss|stopLoss|live-supervisor|liveSupervisor|place-guarded|squareOff|square-off|flatten|kill-?switch|emergency/i],
  [2, /\brisk\b|riskGuard|risk-|margin|CAPITAL|capital/i],
  [3, /alert|inbox|notify/i],
  [4, /ledger|archive|opt-?candles|optCandles|iv-history|ivHistory|ivSnapshot|warehouse|trades\.json|-trades|persist|_save|save[A-Z]|snapshot|record/i],
];

function tierOf(site, rawLines) {
  for (const [t, re] of FILE_TIER) if (re.test(site.file)) return { tier: t, how: 'file' };
  if (site.file === 'server.js') {
    const lo = Math.max(0, site.line - 41), win = rawLines.slice(lo, site.line);
    let best = null;
    for (let i = win.length - 1; i >= 0 && !best; i--) for (const [t, re] of CTX_MARKERS) if (re.test(win[i])) { best = { tier: t, how: 'ctx' }; break; }
    return best || { tier: 5, how: 'ctx' };
  }
  return { tier: 5, how: 'file' };
}

const FIX = {
  writes: 'safe-write writeFileAtomicSync / writeJsonSync (tmp + fsync + rename)',
  reads: 'readJsonSync (or read → try JSON.parse, ENOENT vs corrupt told apart, fail closed)',
  catches: 'name the failure: count + log it (server.js _noteCatch pattern), or rethrow; keep the fallback',
};
const KIND_LABEL = { writes: 'raw write', reads: 'unvalidated read', catches: 'silent catch' };

function build() {
  const sites = SCAN.scan();
  const counts = SCAN.counts(sites);
  const raw = new Map();
  const rawOf = (f) => { if (!raw.has(f)) raw.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r/g, '').split('\n')); return raw.get(f); };
  const all = [];
  for (const k of ['writes', 'reads', 'catches']) for (const s of sites[k]) all.push({ ...s, ...tierOf(s, rawOf(s.file)) });
  /* batch order: tier, then the file (one file is fixed and tested as a unit), then the line */
  const KO = { catches: 0, writes: 1, reads: 2 };
  all.sort((a, b) => a.tier - b.tier || (a.file === 'server.js') - (b.file === 'server.js') || a.file.localeCompare(b.file) || a.line - b.line || KO[a.kind] - KO[b.kind]);
  all.forEach((s, i) => { s.batch = Math.floor(i / BATCH) + 1; });
  return { sites, counts, all };
}

function table(rows) {
  const L = ['| # | tier | kind | file:line | code (trimmed) |', '|---|---|---|---|---|'];
  for (const s of rows) L.push(`| ${s.n} | ${s.tier}${s.how === 'ctx' ? ' (ctx)' : ''} | ${KIND_LABEL[s.kind]} | \`${s.file}:${s.line}\` | \`${s.text.replace(/\|/g, '\\|').replace(/`/g, "'").slice(0, 110)}\` |`);
  return L.join('\n');
}

function render({ counts, all }) {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'perf-debt-baseline.json'), 'utf8'));
  all.forEach((s, i) => { s.n = i + 1; });
  const byTier = {};
  for (const s of all) { const t = byTier[s.tier] || (byTier[s.tier] = { writes: 0, reads: 0, catches: 0, total: 0, srv: 0 }); t[s.kind]++; t.total++; if (s.file === 'server.js') t.srv++; }
  const t13 = all.filter((s) => s.tier <= 3).length;
  const batches = Math.ceil(all.length / BATCH);
  const b1 = all.filter((s) => s.batch === 1), b2 = all.filter((s) => s.batch === 2);
  const files = (rows) => [...new Set(rows.map((s) => s.file))].map((f) => `\`${f}\` ×${rows.filter((s) => s.file === f).length}`).join(', ');
  const out = [];
  out.push('# PERF-DEBT — every raw write, unvalidated read and silent catch in the runtime code');
  out.push('');
  out.push(`Generated ${new Date().toISOString().slice(0, 10)} by \`node tools/perf-debt-report.js\` from \`test/perf-scan.js\` — the same scope and patterns as`);
  out.push('`test/perf-budget.test.js`, so these numbers ARE the test\'s numbers. Do not edit by hand: fix a batch, lower');
  out.push('`test/perf-debt-baseline.json` (lower only), re-run the generator, commit the three together.');
  out.push('');
  out.push('Scope: `server.js` + every file its static require graph reaches (tools/ scripts/ test/ deprecated/ vendor/ excluded) + `public/js/**`.');
  out.push('');
  out.push('## Totals (Measured)');
  out.push('');
  out.push('| kind | count now | baseline (ratchet) | hard limit (target) |');
  out.push('|---|---|---|---|');
  for (const k of ['writes', 'reads', 'catches']) out.push(`| ${KIND_LABEL[k]} | **${counts[k].total}** | ${base[k]} | ${{ writes: 10, reads: 13, catches: 112 }[k]} |`);
  out.push(`| all | **${all.length}** | | |`);
  out.push('');
  out.push('## By risk tier');
  out.push('');
  out.push('| tier | what | raw write | unvalidated read | silent catch | total | of which server.js |');
  out.push('|---|---|---|---|---|---|---|');
  for (const t of [1, 2, 3, 4, 5]) { const x = byTier[t] || { writes: 0, reads: 0, catches: 0, total: 0, srv: 0 }; out.push(`| ${t} | ${TIER_NAME[t]} | ${x.writes} | ${x.reads} | ${x.catches} | ${x.total} | ${x.srv} |`); }
  out.push('');
  out.push('Tier of a file = its name. `server.js` holds every tier, so each server.js site is tiered by the code around it (the hit line and');
  out.push('the 40 lines above, nearest marker wins) — marked **(ctx)**: an Estimate, re-check it when the batch is opened.');
  const scope = SCAN.runtimeFiles(), hit = new Set(all.map((s) => s.file));
  const clean = scope.filter((f) => !hit.has(f) && FILE_TIER.some(([t, re]) => t <= 2 && re.test(f)));
  out.push(`Tier 1-2 files in scope with NO site (Verified, same scan): ${clean.map((f) => '`' + f + '`').join(', ') || 'none'}.`);
  out.push('');
  out.push('## Fix plan');
  out.push('');
  out.push(`- **${batches} batches of ~${BATCH}**, one per evening **after 16:00 IST** (market closed; no restart needed to fix code, the restart`);
  out.push('  rule in WORKLOCK.md still applies). Order: tier, then file (a file is fixed and tested as one unit), then line.');
  out.push(`- Tiers 1-3 hold **${t13}** sites${t13 <= 2 * BATCH ? ', so all of them are in batches 1 and 2' : `: batches 1 and 2 take the first ${2 * BATCH}; the remaining ${t13 - 2 * BATCH} tier 1-3 sites open batch 3, before any tier 4`}.`);
  out.push('- Per batch: fix → `node test/perf-budget.test.js` (it FAILS until the baseline is lowered to the new counts: that is the click of the');
  out.push('  ratchet) → lower `test/perf-debt-baseline.json` → `npm test` → regenerate this file → **one local commit** (never push).');
  out.push('- Fix per kind: raw write → ' + FIX.writes + '; unvalidated read → ' + FIX.reads + '; silent catch → ' + FIX.catches + '.');
  out.push('  A comment inside an empty catch does not count as a fix: the scan strips comments.');
  out.push('- `server.js`: S1\'s file (WORKLOCK: "catch/timer cleanup"). The July rule called it protected; the owner approving a batch list');
  out.push('  that contains server.js lines is the approval package. Backup first, as for every file.');
  const pub = all.filter((s) => s.file.startsWith('public/')).length, pub12 = all.filter((s) => s.file.startsWith('public/') && s.batch <= 2).length;
  out.push(`- \`public/js/*\` sites (${pub}, ${pub12} of them in batches 1-2) are S2's files (WORKLOCK): S1 hands them to S2 in the WORKLOCK queue and does not edit them;`);
  out.push('  the batch\'s baseline is lowered only by what was actually fixed.');
  out.push('');
  out.push(`### Batch 1 (${b1.length} sites) — ${files(b1)}`);
  out.push('');
  out.push(table(b1));
  out.push('');
  out.push(`### Batch 2 (${b2.length} sites) — ${files(b2)}`);
  out.push('');
  out.push(table(b2));
  out.push('');
  out.push('### Later batches');
  out.push('');
  out.push('| batch | tiers | files |');
  out.push('|---|---|---|');
  for (let b = 3; b <= batches; b++) { const r = all.filter((s) => s.batch === b); out.push(`| ${b} | ${[...new Set(r.map((s) => s.tier))].join(', ')} | ${files(r)} |`); }
  out.push('');
  out.push('## Every site');
  for (const t of [1, 2, 3, 4, 5]) {
    const r = all.filter((s) => s.tier === t);
    out.push('');
    out.push(`### Tier ${t} — ${TIER_NAME[t]} (${r.length})`);
    out.push('');
    out.push(r.length ? table(r) : '_none_');
  }
  out.push('');
  return out.join('\n');
}

const data = build();
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'perf-debt-baseline.json'), 'utf8'));
const tot = { writes: data.counts.writes.total, reads: data.counts.reads.total, catches: data.counts.catches.total };
console.log(`perf-debt: writes ${tot.writes} · reads ${tot.reads} · catches ${tot.catches} (baseline ${base.writes} / ${base.reads} / ${base.catches})`);
if (CHECK) process.exit(tot.writes === base.writes && tot.reads === base.reads && tot.catches === base.catches ? 0 : 1);
fs.writeFileSync(OUT, render(data));
console.log(`wrote ${path.relative(ROOT, OUT)}`);
