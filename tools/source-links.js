#!/usr/bin/env node
'use strict';
/**
 * tools/source-links.js — READ-ONLY source-link research CLI (2026-11-09). No orders, no broker, no login.
 *
 *   node tools/source-links.js import "<links.txt>"          offline: build/refresh registry (keeps statuses)
 *   node tools/source-links.js status                         offline: counts (attempts ≠ unique ≠ reachable ≠ reviewed ≠ usable)
 *   node tools/source-links.js pilot --ids SL-a,SL-b --yes-network      fetch exactly these rows
 *   node tools/source-links.js run --batch 25 --yes-network  next batch from the checkpoint cursor (resume = run again)
 *   node tools/source-links.js stop                           create STOP file → a running batch ends after current items
 *   node tools/source-links.js unstop                         archive the STOP file (renamed, not deleted)
 *   node tools/source-links.js analyse --max-calls 2 --yes-ai  (also needs env SOURCE_LINKS_AI=1) Claude notes for
 *                                                             reviewed, F&O-relevant, not-yet-analysed rows
 *   node tools/source-links.js export                         offline: CSV + Markdown summary under data/source-links/
 *
 * Network and AI are separate opt-ins. Without --yes-network nothing is fetched; without SOURCE_LINKS_AI=1 AND
 * --yes-ai no model is called. Rollback = stop using it: the module is not wired into trading in any way.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const Runner = require(path.join(ROOT, 'source-links', 'runner.js'));
const Analyst = require(path.join(ROOT, 'source-links', 'analyst.js'));

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (n) => argv.includes(n);
const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const out = (o) => console.log(JSON.stringify(o, null, 1));

/* PDF text engine is OPT-IN per command: --pdf-engine xpdf (old local pdftotext 4.00, hardened child process) */
const pdfEngine = val('--pdf-engine', null);
const PTX = pdfEngine ? require(path.join(ROOT, 'source-links', 'pdf-text.js')) : null;
const pdfText = pdfEngine === 'pdfjs' ? PTX.pdfjsToText : pdfEngine === 'xpdf' ? PTX.pdfToText : null;
if (pdfEngine && !pdfText) { console.log(JSON.stringify({ ok: false, error: 'unknown --pdf-engine (pdfjs | xpdf)' })); process.exit(2); }
const runner = Runner.create({ foList: () => Runner.loadFoList(ROOT), pdfText });
const dir = runner.dir;

(async () => {
  if (cmd === 'import') {
    const f = argv[1]; if (!f || !fs.existsSync(f)) { out({ ok: false, error: 'give the links file path' }); process.exit(2); }
    out(runner.importFile(f));
  } else if (cmd === 'status') {
    const reg = runner.registry(); if (!reg) { out({ ok: false, error: 'NO_REGISTRY' }); return; }
    out({ sourceFile: reg.sourceFile, sourceSha256: reg.sourceSha256, parse: reg.counts, live: runner.counts(reg),
      checkpoint: (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'checkpoint.json'), 'utf8')); } catch (_) { return null; } })() });
  } else if (cmd === 'pilot' || cmd === 'run') {
    if (!flag('--yes-network')) { out({ ok: false, error: 'network is opt-in: add --yes-network' }); process.exit(2); }
    const ids = cmd === 'pilot' ? String(val('--ids', '')).split(',').filter(Boolean) : null;
    if (cmd === 'pilot' && !ids.length) { out({ ok: false, error: 'pilot needs --ids' }); process.exit(2); }
    const r = await runner.runBatch({ ids, batch: Number(val('--batch', 25)), concurrency: Number(val('--concurrency', 3)), maxRuntimeMs: Number(val('--max-minutes', 20)) * 60e3 });
    out(r);
  } else if (cmd === 'run-all') {
    /* repeated small batches until: nothing left to handle, STOP file, or the time limit. Network only. */
    if (!flag('--yes-network')) { out({ ok: false, error: 'network is opt-in: add --yes-network' }); process.exit(2); }
    const until = Date.now() + Number(val('--max-hours', 8)) * 3600e3;
    const logf = path.join(dir, 'run-all.log');
    let k = 0, idle = 0;
    while (Date.now() < until) {
      if (fs.existsSync(path.join(dir, 'STOP'))) { fs.appendFileSync(logf, new Date().toISOString() + ' STOP file — ending\n'); break; }
      const r = await runner.runBatch({ batch: Number(val('--batch', 100)), concurrency: Number(val('--concurrency', 3)), maxRuntimeMs: 30 * 60e3 });
      k++;
      const c = r.counts || {};
      fs.appendFileSync(logf, new Date().toISOString() + ' batch ' + k + ' handled ' + r.handled + ' cursor ' + r.cursor + ' attempts ' + c.attemptsTotal
        + ' reachable ' + c.reachable + ' reviewed ' + c.contentReviewed + ' blocked ' + c.blocked + ' pending ' + c.pending
        + ' paused ' + Object.keys(r.pausedHosts || {}).join(',').slice(0, 200) + (r.error ? ' ERROR ' + r.error : '') + '\n');
      if (!r.ok) break;
      idle = r.handled === 0 ? idle + 1 : 0;
      if (idle >= 3) { fs.appendFileSync(logf, new Date().toISOString() + ' 3 empty batches — only paused/retry-later rows left, ending\n'); break; }
    }
    out({ ok: true, batches: k, counts: runner.counts() });
  } else if (cmd === 'pdf') {
    if (!flag('--yes-network') || !pdfText) { out({ ok: false, error: 'needs --yes-network and --pdf-engine pdfjs' }); process.exit(2); }
    out(await runner.runBatch({ pdfPending: true, batch: Number(val('--batch', 25)), concurrency: Number(val('--concurrency', 2)), maxRuntimeMs: Number(val('--max-minutes', 30)) * 60e3 }));
  } else if (cmd === 'scrub-cache') {
    /* offline: mask personal e-mails/phones in already-cached page text (files rewritten in place, none removed) */
    const { scrubPII } = require(path.join(ROOT, 'source-links', 'extract.js'));
    const cdir = path.join(dir, 'cache'); let files = 0, changed = 0;
    for (const f of fs.existsSync(cdir) ? fs.readdirSync(cdir).filter((x) => x.endsWith('.json')) : []) {
      const p = path.join(cdir, f); let j; try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { continue; }
      files++;
      const t = scrubPII(j.text), d = j.description ? scrubPII(j.description) : j.description;
      if (t !== j.text || d !== j.description) { j.text = t; j.description = d; j.piiScrubbedAt = new Date().toISOString(); const tmp = p + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(j)); fs.renameSync(tmp, p); changed++; }
    }
    out({ ok: true, files, changed });
  } else if (cmd === 'rescore') {
    out(runner.rescore());
  } else if (cmd === 'stop') {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'STOP'), new Date().toISOString()); out({ ok: true, stop: 'requested' });
  } else if (cmd === 'unstop') {
    const f = path.join(dir, 'STOP'); if (fs.existsSync(f)) fs.renameSync(f, f + '.done-' + Date.now()); out({ ok: true });
  } else if (cmd === 'analyse') {
    const enabled = process.env.SOURCE_LINKS_AI === '1' && flag('--yes-ai');
    if (!enabled) { out({ ok: false, status: 'DISABLED', note: 'needs env SOURCE_LINKS_AI=1 and --yes-ai (paid/plan calls are opt-in)' }); return; }
    require('dotenv').config({ path: path.join(ROOT, '.env') });          // the bot's existing secret mechanism; nothing printed
    const ai = require(path.join(ROOT, 'claude-ai.js'));
    const reg = runner.registry(); const fo = Runner.loadFoList(ROOT);
    /* ids already analysed (from the append-only log) are skipped even if the registry was not updated */
    const done = new Set();
    try { for (const l of fs.readFileSync(path.join(dir, 'analysis.jsonl'), 'utf8').split('\n')) { if (!l.trim()) continue; for (const x of (JSON.parse(l).results || [])) if (x.sourceId && x.status === 'VALIDATED') done.add(x.sourceId); } } catch (_) { /* no log yet */ }   // failed / not-returned stay retryable
    const cand = reg.rows.filter((r) => r.contentReview === 'extracted' && !r.analysis && !done.has(r.id) && !r.sameContentAs && r.relevance && r.relevance.symbols.length)
      .sort((a, b) => (b.relevance.hits - a.relevance.hits));
    const srcs = cand.map((r) => { let c = null; try { c = JSON.parse(fs.readFileSync(path.join(dir, 'cache', r.id + '.json'), 'utf8')); } catch (_) { c = null; }
      return c && { id: r.id, row: r.row, url: r.url, title: c.title, text: c.text, reliability: r.reliability, publishedAt: c.publishedAt, fetchedAt: c.fetchedAt }; }).filter(Boolean);
    const A = Analyst.create({ ask: ai.ask, enabled: true, maxCalls: Number(val('--max-calls', 1)), model: val('--model', 'claude-haiku-5-5') });
    const r = await A.analyse(srcs, fo);
    const byId = new Map(reg.rows.map((x) => [x.id, x]));
    for (const x of r.results || []) if (x.sourceId && x.status === 'VALIDATED' && byId.has(x.sourceId)) byId.get(x.sourceId).analysis = { at: new Date().toISOString(), ...x };
    /* a link run holds the registry → do NOT rewrite it (would race); the jsonl log is the record */
    let lockHeld = false; try { lockHeld = JSON.parse(fs.readFileSync(path.join(dir, 'run.lock'), 'utf8')).released !== true; } catch (_) { lockHeld = false; }
    if (!lockHeld) { const t = path.join(dir, 'registry.json.tmp-' + process.pid); fs.writeFileSync(t, JSON.stringify(reg)); fs.renameSync(t, path.join(dir, 'registry.json')); }
    fs.appendFileSync(path.join(dir, 'analysis.jsonl'), JSON.stringify({ at: new Date().toISOString(), calls: r.calls, failedCalls: r.failedCalls, results: r.results }) + '\n');
    out({ ...r, results: (r.results || []).map((x) => ({ sourceId: x.sourceId, status: x.status, symbol: x.symbol, eventType: x.eventType, facts: (x.facts || []).length, usable: x.usable, validation: x.validation })) });
  } else if (cmd === 'export') {
    const reg = runner.registry(); if (!reg) { out({ ok: false, error: 'NO_REGISTRY' }); return; }
    const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const cols = ['id', 'row', 'url', 'host', 'sourceClass', 'status', 'http', 'attempts', 'lastCheckedAt', 'redirects', 'contentType', 'contentReview', 'publishedAt', 'symbols', 'sameContentAs', 'error'];
    const lines = [cols.join(',')].concat(reg.rows.map((r) => cols.map((c) => esc(c === 'symbols' ? (r.relevance ? r.relevance.symbols.join(' ') : '') : c === 'publishedAt' ? (r.publishedAt && r.publishedAt.iso) : r[c])).join(',')));
    fs.writeFileSync(path.join(dir, 'registry-export.csv'), lines.join('\n'));
    out({ ok: true, csv: path.join(dir, 'registry-export.csv'), counts: runner.counts(reg) });
  } else {
    console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 18).join('\n'));
  }
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
