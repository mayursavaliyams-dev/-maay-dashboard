/**
 * ui-paper-limits — T153 pre-limits | post-limits split on the /home.html Paper books card
 * (owner A17, S1 T130 MAILBOX 2026-10-13 01:05, docs/244 §6/§10; docs/233 §T153).
 * Run: node test/ui-paper-limits.test.js
 *
 * @test:regression @test:unit
 *
 * public/js/home-books.js in node, fed test/fixtures/ui-paper-limits-2026-10-13/paper-books.json:
 * books/totals = the live body, preLimits = paper-books.js preLimits() on the real archive, postLimits = hand-made
 * in the exact backend shape (route not live before the 09:15 restart).
 * Checks: both periods shown side by side, never one sum; FROZEN figures as sent; post-limits states
 * (COUNTING / NO_ENTRY_YET / NO_GATE / UNREADABLE) never a fake ₹0; unknown P&L counted, not ₹0;
 * limits table limit / now / BLOCKS; refusals per engine; null → "—"; escaping; old body unchanged.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const B = require(path.join(PUB, 'js', 'home-books.js'));
const page = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-paper-limits-2026-10-13', 'paper-books.json'), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(FIX));
const idText = (h, id) => { const m = h.match(new RegExp('id="' + id + '">([^<]*)<')); return m ? m[1] : null; };
const sec = (h, id) => { const i = h.indexOf('id="' + id + '"'); if (i < 0) return null; const j = h.indexOf('</section>', i); return h.slice(i, j); };
const row = (h, attr, id) => { const m = h.match(new RegExp('<tr ' + attr + '="' + id + '">([\\s\\S]*?)</tr>')); return m ? m[1] : null; };

console.log('ui-paper-limits (T153: pre | post side by side, never summed, honest states)');

// ── both periods, side by side ──
{
  const h = B.html(FIX);
  ok(/id="pbSplit"/.test(h) && sec(h, 'pbPre') && sec(h, 'pbPost'), 'split block with a Before and an After column');
  ok(h.indexOf('id="pbPre"') < h.indexOf('id="pbPost"'), 'Before comes first, After second');
  ok(/never added together/.test(h), 'says the two periods are never added');
  ok(h.includes(B.esc(FIX.booksScope)), 'backend booksScope shown (the old totals mix both periods)');
  ok(/જૂના paper આંકડા/.test(h) && /નવા નિયમ પછી/.test(h), 'Gujarati sub-labels from docs/244 §10');
}

// ── pre-limits = FROZEN archive exactly as sent ──
{
  const h = B.html(FIX), P = FIX.preLimits;
  ok(idText(h, 'pbPreRs') === B.rs(P.totals.realizedRs.value) && idText(h, 'pbPreRs') === '+₹3,19,312.62', 'pre-limits realised = archive total (+₹3,19,312.62)');
  ok(idText(h, 'pbPreN') === '655', 'pre-limits trades = 655');
  ok(/FROZEN/.test(sec(h, 'pbPre')) && /last day 2026-10-12/.test(h), 'FROZEN badge + last day');
  ok(/−₹15,715.04/.test(h) && /\+₹3,109.77/.test(h) && /<td class="num">174<\/td>/.test(h), 'replay row 10-09: 180 → 6, −₹15,715.04 vs +₹3,109.77, 174 refused');
  ok(/not evidence of an edge/.test(h), 'replay caveat shown');
  ok(/\(not in total\)/.test(row(h, 'data-pre', 'gamma-blast-v2-control')), 'control twin marked "not in total" (backend notInTotal list)');
  ok(!/data-pre="gb2-stocks"/.test(h), 'ABSENT book has no ₹ row');
  const j = clone(); j.preLimits.books[0].total.realizedRs = 9999999;
  ok(idText(B.html(j), 'pbPreRs') === '+₹3,19,312.62', 'book rows changed → archive total unchanged (no page sum)');
  const k = clone(); k.preLimits = { label: 'pre-limits', status: 'ABSENT', reason: 'no archive yet' };
  ok(/pre-limits ABSENT — no archive yet/.test(B.html(k)) && !/id="pbPreRs"/.test(B.html(k)), 'pre-limits ABSENT → reason, no figure');
}

// ── post-limits COUNTING ──
{
  const h = B.html(FIX), Q = FIX.postLimits;
  ok(idText(h, 'pbPostSt') === 'COUNTING' && /ENFORCED/.test(sec(h, 'pbPost')), 'gate COUNTING + ENFORCED');
  ok(idText(h, 'pbPostRs') === B.rs(Q.totals.realizedRs) && idText(h, 'pbPostRs') === '+₹628.25', 'post realised = backend totals.realizedRs');
  ok(idText(h, 'pbPostN') === '4 · 1', 'entries · open from the backend');
  ok(idText(h, 'pbPostUnk') === '1' && /Realised since the limits <b class="pill warn"/.test(h), 'unknown P&L counted and flagged PARTIAL, never ₹0');
  ok(/<td class="num warn">1<\/td>/.test(row(h, 'data-post', 'bounce')), 'per-engine unknown highlighted');
  ok(idText(h, 'pbPreRs') !== null && !h.includes(B.rs(FIX.preLimits.totals.realizedRs.value + Q.totals.realizedRs)), 'no pre + post sum anywhere on the card');
}

// ── limits now + refusals ──
{
  const h = B.html(FIX);
  ok(/BLOCKS new entries/.test(row(h, 'data-rule', 'stop_after_consecutive_losses')), 'wouldBlock true → BLOCKS new entries');
  ok(/room/.test(row(h, 'data-rule', 'max_open_trades')) && /<td class="num">3<\/td><td class="num">1<\/td>/.test(row(h, 'data-rule', 'max_open_trades')), 'open trades limit 3, now 1, room');
  ok(/<td class="num">₹5,000\.00<\/td><td class="num">\+₹628\.25<\/td>/.test(row(h, 'data-rule', 'max_daily_loss_rs')), 'loss limit in ₹ with no sign; current realised keeps its sign');
  ok(/NIFTY 1/.test(row(h, 'data-rule', 'one_position_per_underlying')) && />on</.test(row(h, 'data-rule', 'one_position_per_underlying')), 'one-per-underlying: on, now "NIFTY 1"');
  ok(B.ruleVal('max_open_trades', null) === '—' && B.ruleVal('one_position_per_underlying', {}) === 'none', 'null current → "—"; empty map → "none"');
  ok(/<td class="num warn" title="3 distinct">39<\/td>/.test(row(h, 'data-eng', 'bounce')) && /2 losses in a row/.test(row(h, 'data-eng', 'bounce')), 'refusals per engine (39, 3 distinct, last reason)');
  ok(/before the limits<\/b> \(not gated trades\): ai-agents 2 · −₹410\.00 \(\+1 unknown\)/.test(h), 'pre-limits exits listed apart');
}

// ── honest states ──
{
  const j = clone();
  j.postLimits = { label: 'post-limits', status: 'NO_ENTRY_YET', enforced: true, since: null, days: 0, byEngine: {}, totals: { entries: 0, open: 0, closed: 0, realizedRs: 0, wins: 0, losses: 0, pnlUnknown: 0, released: 0 }, today: { day: '2026-10-13', byEngine: {}, refusals: [], released: [], preLimitsExits: {} }, limits: FIX.postLimits.limits };
  const h = B.html(j), p = sec(h, 'pbPost');
  ok(idText(h, 'pbPostSt') === 'NO GATED ENTRY YET' && /no gated entry yet/.test(p), 'NO_ENTRY_YET → said in words');
  ok(!/id="pbPostRs"/.test(p) && !/₹0\.00/.test(p), 'NO_ENTRY_YET → no ₹0.00 shown (backend zeros not painted)');
  ok(/id="pbLimits"/.test(p) && /no entry attempt yet/.test(p), 'limits still shown; empty engine list said');
  for (const st of ['NO_GATE', 'UNREADABLE']) {
    const k = clone(); k.postLimits = { label: 'post-limits', status: st, reason: st === 'NO_GATE' ? 'the paper gate is not wired in this process' : 'ENOENT <x>' };
    const q = sec(B.html(k), 'pbPost');
    ok(/nothing is shown as ₹0/.test(q) && !/₹[\d,]+\.\d\d/.test(q) && !/id="pbLimits"/.test(q), st + ' → reason, no figure, no limits table');
  }
  const u = clone(); u.postLimits.limits = null;
  ok(/Limits now: — \(not sent\)/.test(B.html(u)), 'limits missing → "—"');
}

// ── old body (no split fields) unchanged ──
{
  const j = clone(); delete j.preLimits; delete j.postLimits; delete j.booksScope;
  ok(B.splitHtml(j) === '' && !/pbSplit/.test(B.html(j)), 'body without preLimits/postLimits → card exactly as before (no split block)');
  const old = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'paper-books.json'), 'utf8'));
  ok(!/pbSplit/.test(B.html(old)) && /id="pbToday"/.test(B.html(old)), 'T57 fixture still renders the T57 card');
}

// ── escaping ──
{
  const j = clone();
  j.postLimits.today.byEngine['<img src=x>'] = { allowed: 0, refused: 1, refusedDistinct: 1, exits: 0, lastReason: '"><script>x</script>' };
  j.preLimits.books[0].name = '<b onmouseover=1>'; j.booksScope = '<i>s</i>';
  const h = B.html(j);
  ok(!h.includes('<img src=x>') && !h.includes('<script>') && !h.includes('<b onmouseover') && !h.includes('<i>s</i>'), 'engine names, reasons, book names, scope escaped');
}

// ── page ──
{
  ok(/home-books\.js\?v=20261013/.test(page), 'home.html loads the new home-books.js (cache key bumped)');
  const css = page.slice(page.indexOf('/* T153'), page.indexOf('@media (max-width:1280px)'));
  ok(css.length > 0 && /\.pb-split\{display:grid/.test(css) && !/overflow(-y)?:\s*(auto|scroll)|max-height/.test(css), 'split CSS: grid, no inner scroll');
  ok(/#cBooks\.pb-wide\{grid-column:1\/-1\}/.test(css) && /classList\.toggle\('pb-wide', !!\$\('pbSplit'\)\)/.test(page), 'card takes the full row only while the split is shown');
  const src = fs.readFileSync(path.join(PUB, 'js', 'home-books.js'), 'utf8');
  ok(!/\.reduce\(/.test(src) && !/fetch\(/.test(src) && !/telegram/i.test(src), 'module: no reduce, no fetch, no Telegram');
}

console.log('\nui-paper-limits: ' + pass + ' passed');
