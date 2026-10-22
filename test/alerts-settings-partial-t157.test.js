'use strict';
/* T157: POST /api/alerts-engine/settings is a FULL replace. A body that leaves out a key the current config has must be
   refused (PARTIAL_BODY) and change nothing — 10-13 02:3x a rules-only body reset cap 30→0, emaCross off→on and
   3 infoOnly flags. A full body (GET config + change) still saves. Temp dirs only; no bot data touched. */
// @test:unit @test:regression
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { AlertsEngine } = require('../alerts-engine.js');

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-t157-'));
const dirs = { optCandles: path.join(tmp, 'opt-candles'), blastMin: path.join(tmp, 'blast-min'), emaCards: path.join(tmp, 'ema'), newsPanel: path.join(tmp, 'news'),
  boardMeetings: path.join(tmp, 'board-meetings.json'), ledgers: [path.join(tmp, 'gb-trades.json')], stockOptions: path.join(tmp, 'stock-options') };
function engine() {
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  return new AlertsEngine({ now: () => Date.UTC(2026, 9, 13, 2, 0), dir, configFile: path.join(dir, 'alerts.json'), dirs, noBuild: true,
    inbox: { send: async () => ({ delivered: true }) }, lotOf: () => 100, foSymbols: () => ['ABC'] });
}

try {
  const E = engine();
  /* the owner's state before the incident: cap 30, volBurst infoOnly */
  const base = E.saveConfig({ ...E.cfg, cap: { ...E.cfg.cap, p2TradePerDay: 30 }, rules: { ...E.cfg.rules, volBurst: { ...E.cfg.rules.volBurst, infoOnly: true } } }, { who: 'test', reason: 'setup' });
  ok(base.ok && E.cfg.cap.p2TradePerDay === 30 && E.cfg.rules.volBurst.infoOnly === true, 'setup: full body saves (cap 30, volBurst infoOnly)');
  const fileBefore = fs.readFileSync(E.configFile, 'utf8');

  /* the 02:3x incident body: only the squeeze rule */
  const sq = E.cfg.rules.squeezeBreakout ? { ...E.cfg.rules.squeezeBreakout, infoOnly: true } : { on: true, infoOnly: true };
  const r1 = E.saveConfig({ rules: { squeezeBreakout: sq } }, { who: 'test', reason: 'incident replay' });
  ok(!r1.ok && /^PARTIAL_BODY/.test(r1.errors[0]), 'a rules-only body is refused with PARTIAL_BODY');
  ok(/\bcap\b/.test(r1.errors[0]), 'the refusal names the missing top-level key (cap)');
  ok(E.cfg.cap.p2TradePerDay === 30 && E.cfg.rules.volBurst.infoOnly === true, 'refused save leaves memory unchanged (cap 30, volBurst infoOnly)');
  ok(fs.readFileSync(E.configFile, 'utf8') === fileBefore, 'refused save leaves config/alerts.json byte-identical');

  /* one level down: the full top level but rules missing a rule */
  const rulesLess = { ...E.cfg.rules }; delete rulesLess.volBurst;
  const r2 = E.saveConfig({ ...E.cfg, rules: rulesLess });
  ok(!r2.ok && /rules\.volBurst/.test(r2.errors[0]), 'a body missing one rule (rules.volBurst) is refused and names it');
  const capLess = { ...E.cfg.cap }; delete capLess.p2TradePerDay;
  const r3 = E.saveConfig({ ...E.cfg, cap: capLess });
  ok(!r3.ok && /cap\.p2TradePerDay/.test(r3.errors[0]), 'a body missing cap.p2TradePerDay is refused and names it');
  ok(!E.saveConfig(null).ok && !E.saveConfig([]).ok, 'a non-object body is refused');

  /* the exempt keys: mute / muteUpdatedAt may be left out (kept from the current config) */
  const noMute = { ...E.cfg }; delete noMute.mute; delete noMute.muteUpdatedAt;
  const r4 = E.saveConfig({ ...noMute, cap: { ...E.cfg.cap, p2TradePerDay: 31 } }, { who: 'test', reason: 'mute omitted' });
  ok(r4.ok && E.cfg.cap.p2TradePerDay === 31, 'a full body without mute / muteUpdatedAt still saves');

  /* the right way: full config from GET /settings with one change */
  const full = JSON.parse(JSON.stringify(E.settings().config)); full.rules.volBurst.bars = 25;
  const r5 = E.saveConfig(full, { who: 'test', reason: 'full body' });
  ok(r5.ok && E.cfg.rules.volBurst.bars === 25 && E.cfg.rules.volBurst.infoOnly === true && E.cfg.cap.p2TradePerDay === 31, 'GET config + one change saves only that change');

  /* first save with no current config: nothing to compare against → not refused as partial */
  const E2 = engine(); const saved = E2.cfg; E2.cfg = null;
  const r6 = E2.saveConfig({ ...saved });
  ok(r6.ok, 'with no current config a full body saves (nothing to be partial against)');

  console.log(`\n${n} passed`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
