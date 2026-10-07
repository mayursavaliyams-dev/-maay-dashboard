#!/usr/bin/env node
'use strict';
/**
 * tools/ema-scanner-install.js — applies (or reverts) the ONE protected hunk the EMA
 * scanner needs: its mount in server.js. The package — evidence, diff, risk, rollback,
 * tests — is docs/EMA-SCANNER-05-APPROVAL-PACKAGE.md. Running this with --apply IS the
 * owner's approval; nothing else in the scanner touches server.js.
 *
 *   node tools/ema-scanner-install.js            check only (default): prints what it would do
 *   node tools/ema-scanner-install.js --apply    insert the hunk (backup first, syntax-checked)
 *   node tools/ema-scanner-install.js --revert   remove the hunk (backup first)
 *
 * Safe to run twice: the hunk sits between two marker lines and is never inserted
 * twice. If server.js no longer has exactly one anchor line, it refuses.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FILE = process.env.EMA_SCANNER_SERVER_FILE || path.join(ROOT, 'server.js');
const BEGIN = '/* >>> ema-scanner mount (docs/EMA-SCANNER-05-APPROVAL-PACKAGE.md) >>> */';
const END = '/* <<< ema-scanner mount <<< */';
const ANCHOR = "app.listen(PORT, '0.0.0.0'";

const HUNK = [
  BEGIN,
  '/* EMA 9/21 CE/PE scanner. PAPER ONLY: no order code, no order route, no order button.',
  '   Reads the existing Dhan token through dhan-history; quotes through the live connector. */',
  'try {',
  "  const _emaSrc = require('./nse-sources');",
  "  const _emaReg = require('./instrument-registry');",
  "  require('./ema-scanner')(app, {",
  '    scannerOnly: true,   // owner 2026-09-26: scanner only, no paper book — the decision is the owner\'s',
  "    dir: require('./data-paths.js').dataPath('ema-scanner', 'EMA_SCANNER_DIR'),",
  '    universe: () => { const l = _emaSrc.foSymbols(); return l.length ? l : _soStore.symbols(); },',
  "    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,",
  '    nseLot: (s) => _emaSrc.lotOf(s) || null,',
  '    registryLot: (s) => { try { return _emaReg.lotSize(s); } catch (_) { return null; } },',
  '    banList: () => _emaSrc.banList(),',
  '    eventToday: (s, d) => (_calendarLast && _calendarLast.ok ? _calendar.isMeetingDay(s, d) : null),',
  '    newsFor: (s) => {',
  '      const ev = (_foLastEvents || []).filter((e) => Array.isArray(e.symbols) && e.symbols.includes(s));',
  '      if (!ev.length) return null;',
  '      const best = ev.reduce((a, b) => ((b.score || 0) > (a.score || 0) ? b : a));',
  '      return { score: best.score ?? null, dir: best.direction || best.sentiment || null, title: best.title || null };',
  '    },',
  '    optionIv: (s, k, leg) => {',
  '      const rec = _soStore.latest && _soStore.latest.get(s);',
  '      const row = rec && Array.isArray(rec.strikes) ? rec.strikes.find((x) => x && x.k === k) : null;',
  "      const side = row ? row[leg === 'CE' ? 'ce' : 'pe'] : null;",
  '      return side && side.iv !== null && side.iv !== undefined ? { iv: side.iv, ageMin: (Date.now() - Number(rec.at)) / 60000 } : null;',
  '    },',
  '  });',
  "} catch (e) { console.error('[ema-scanner] mount failed:', e.message); }",
  END,
  '',
].join('\n');

function status(src) {
  const anchors = src.split('\n').filter((l) => l.startsWith(ANCHOR)).length;
  const b = src.indexOf(BEGIN), e = src.indexOf(END);
  return { anchors, installed: b >= 0 && e > b, partial: (b >= 0) !== (e >= 0) };
}

function syntaxOk(file) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: r.status === 0, err: (r.stderr || '').slice(0, 800) };
}

function main() {
  const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--revert') ? 'revert' : 'check';
  const src = fs.readFileSync(FILE, 'utf8');
  const s = status(src);
  console.log(`server.js: ${FILE}\n  anchor lines: ${s.anchors} · installed: ${s.installed}${s.partial ? ' · PARTIAL (one marker missing)' : ''}`);
  if (s.partial) { console.error('A marker is missing — fix by hand; refusing to guess.'); process.exit(1); }
  if (mode === 'check') {
    console.log(s.installed ? 'Nothing to do. Use --revert to remove.' : `Would insert ${HUNK.split('\n').length - 1} lines before "${ANCHOR}…". Run with --apply.`);
    return;
  }
  if (mode === 'apply' && s.installed) { console.log('Already installed — nothing changed.'); return; }
  if (mode === 'revert' && !s.installed) { console.log('Not installed — nothing changed.'); return; }
  if (mode === 'apply' && s.anchors !== 1) { console.error(`Expected exactly one "${ANCHOR}" line, found ${s.anchors}. Refusing.`); process.exit(1); }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bakDir = process.env.EMA_SCANNER_BACKUP_DIR || path.join(ROOT, 'backups');
  fs.mkdirSync(bakDir, { recursive: true });
  const bak = path.join(bakDir, `server.js.pre-ema-scanner-${mode}-${stamp}`);
  fs.copyFileSync(FILE, bak);

  let out;
  if (mode === 'apply') {
    const lines = src.split('\n');
    const i = lines.findIndex((l) => l.startsWith(ANCHOR));
    out = [...lines.slice(0, i), ...HUNK.split('\n').slice(0, -1), ...lines.slice(i)].join('\n');
  } else {
    const b = src.indexOf(BEGIN), e = src.indexOf(END) + END.length;
    out = src.slice(0, b) + src.slice(e).replace(/^\n/, '');
  }
  const tmp = FILE.replace(/\.js$/, '') + '.ema-tmp.js';
  fs.writeFileSync(tmp, out);
  const chk = syntaxOk(tmp);
  if (!chk.ok) { fs.unlinkSync(tmp); console.error('Syntax check FAILED — server.js left untouched.\n' + chk.err); process.exit(1); }
  fs.renameSync(tmp, FILE);
  console.log(`${mode === 'apply' ? 'Installed' : 'Removed'}. Backup: ${bak}\nRestart the bot, then open /ema-scanner.html.`);
}

if (require.main === module) main();
module.exports = { HUNK, BEGIN, END, ANCHOR, status };
