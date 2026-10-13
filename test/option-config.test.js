'use strict';
/* @test:unit @test:regression @test:failure @test:integration — 2026-10-09 (docs/206): config/option-system.json,
   the owner's single source of numbers (docs/205 spec B). Proves: the shipped file holds EXACTLY the owner's keys and
   defaults except the recorded resolutions; an unknown key / missing key / wrong type / out-of-range / broken relation
   is an error naming the key (every problem listed, never a silent default); set()/patch() validate all-or-nothing,
   write, log (old → new, time, who) and notify onChange; consumer precedence/status bookkeeping; the API; and the
   strike ladder adapter (held keys reported, the dataPath crash fixed, a broken file stops it loudly).
   The scanner parity half lives with the scanner's own suites (named in docs/206 §7), so a scanner rollback removes it.
   No broker call. Every write goes to a temp directory. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const throwsWith = (fn, re, m) => { let msg = ''; try { fn(); } catch (e) { msg = e.message; } ok(re.test(msg), `${m}${msg ? '' : ' (did not throw)'}`); return msg; };

const ROOT = path.join(__dirname, '..');
const OC = require(path.join(ROOT, 'option-config.js'));
const SHIPPED = OC.DEFAULT_FILE;

/* the owner's JSON exactly as pasted on 2026-10-09 (docs/205 spec B) — except universe.stock_strikes_each_side,
   which the owner's work order of 2026-10-11 (STEP 1) set to 3 (was 5) */
const OWNER = {"universe":{"stocks_from":"dhan_master_OPTSTK","indices":["NIFTY","BANKNIFTY","FINNIFTY","MIDCPNIFTY","SENSEX"],"stock_strikes_each_side":3,"index_strikes_each_side":10,"include_next_expiry_if_days_left_le":2,"min_stock_price":50},"session":{"tz":"Asia/Kolkata","open":"09:15","close":"15:30","entry_start":"09:30","entry_end":"14:45","no_new_after":"14:00","no_new_after_exception_score":10,"square_off":"15:15","reminder":"15:00"},"candles":{"main_tf":5,"confirm_tf":15,"fast_tf":3,"warmup_bars":200,"close_grace_ms":1500},"ema":{"fast":9,"slow":21,"trend":50,"seed":"first","cross_lookback_bars":3,"min_gap_atr":0.10,"slope_bars":3},"indicators":{"atr":14,"rsi":14,"adx":14,"adx_min":20,"chop":14,"chop_max":61.8,"supertrend_period":10,"supertrend_mult":3,"vol_avg":20,"vol_spike_x":1.5,"bb_period":20,"bb_sd":2,"squeeze_pct":20,"vwap_band_sd":2},"iv":{"rising_points_vs_open":2,"spike_points_15m":3,"too_high_vs_7d_pct":30,"pctile_min_days":60,"pctile_good_low":20,"pctile_good_high":60,"pctile_too_high":80,"event_block_days":3,"snapshot_time":"15:15"},"oi":{"window_min":15,"improve_min_pct":1.0,"silent_buildup_pct":3.0,"silent_buildup_max_move_atr":0.3,"wall_near_atr":0.5,"wall_shift_strikes":1},"writing":{"snapshot_min":5,"oi_change_min_pct":2.0,"premium_change_min_pct":1.0,"marker_min_strength":6,"alert_heavy_strength":8,"alert_covering_strength":7,"lines_top_n":3},"mismatch":{"alert_min_strength":7,"absorption_vol_x":3,"absorption_max_move_atr":0.2},"multiplier":{"milestones":[1.5,2,3,5,10,25],"base":"day_low","candidate_2x_min_prob":0.30,"candidate_5x_min_prob":0.10,"lottery_min_x":25,"strike_vol_burst_x":3,"expiry_gamma_days":3},"gates":{"room_to_run_x":1.5,"max_spread_pct":2.5,"illiquid_spread_pct":3.0,"min_option_vol_contracts":500,"block_fo_ban":true,"block_event_day":true,"otm_block_expiry_week":true},"score":{"raw_max":15,"trade_min":8,"max_opposite":2,"weights":{"ema_cross":3,"confirm_tf":1,"iv_rising":2,"oi_improving":2,"volume":1,"vwap":1,"iv_level":1,"market":1,"sector":1,"rel_strength":1,"option_flow":1},"rel_strength_min_pct":0.5,"option_flow_vol_x":2},"reversal":{"vwap_stretch_atr":2.0,"ema_stretch_atr":1.5,"wick_min_pct":60,"climax_vol_x":3,"failed_breakout_bars":2,"trade_min_score":7,"require_confirmation":true,"block_after":"14:30","success_stock_atr":1.0,"fail_stock_atr":0.5,"success_window_bars":12},"option_trade":{"capital_per_trade":25000,"strikes":["ATM","OTM1"],"sl_pct":30,"target_pct":60,"partial_book_pct":40,"partial_book_qty_pct":50,"trail":"ema21_or_supertrend","entry_price":"next_candle_ask","slippage_ticks":2},"risk":{"max_daily_loss_rs":10000,"max_open_trades":3,"max_trades_per_day":6,"stop_after_consecutive_losses":2,"one_position_per_underlying":true},"stats":{"min_samples_for_pct":30,"ci":"wilson95","paper_rolling_days":30,"backtest_months":12,"wf_train_months":6,"wf_test_months":2,"learning_min_outcomes":200},"alerts":{"dedupe_min":15,"send_within_s":30,"telegram":false,"sound":true,"lottery_muted":true,"quiet_mode_p1_only":false,"predigest_time":"09:00","summary_time":"15:45","stale_after_min":5},"data":{"chain_min_interval_s":3.1,"ws_max_connections_this_bot":1,"ws_batch":100,"ws_instrument_budget":5000},
  /* T183 Running Strikes — owner order 2026-10-13 (docs/255): the owner's numbers (2.5 % spread, 30/60 min, 20-bar volume, 3-min candles, H5 at 7, 2X / −30 %, n ≥ 30) */
  "running":{"enabled":true,"tf_min":3,"min_bars":10,"continuity_window_min":30,"r2_short_min":30,"r2_long_min":60,"r2_good":0.8,"r2_ok":0.6,"flow_window_min":30,"vol_avg_bars":20,"vol_ratio_min":1.5,"max_spread_pct":2.5,"illiquid_cap":6,"discontinuous_cap":4,"h5_log_score":7,"h5_target_x":2,"h5_stop_pct":30,"h5_min_n":30},
  /* T179 brokerChart — owner order "↗ Broker" 2026-10-13 (S2 T176); owner 2026-10-14: explicit Angel One + openMode / tabName */
  "brokerChart":{"broker":"Angel One","baseUrl":"https://www.angelone.in/trade/tradeone/chart","symbolUrlTemplate":"","openMode":"hash-ef5x","tabName":"angelone-chart"}};
const leaves = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, p + k + '.') : [[p + k, v]]));
const clone = (v) => JSON.parse(JSON.stringify(v));
const shipped = () => JSON.parse(fs.readFileSync(SHIPPED, 'utf8'));
const with_ = (fn) => { const r = clone(shipped()); fn(r); return r; };

console.log('option-config — the shipped file\n');
{
  const file = shipped();
  const fk = leaves(file).map(([k]) => k).sort(), ok_ = leaves(OWNER).map(([k]) => k).sort();
  ok(JSON.stringify(fk) === JSON.stringify(ok_), `the file has exactly the owner's ${ok_.length} keys — none added, none dropped`);
  ok(JSON.stringify(Object.keys(OC.SCHEMA).sort()) === JSON.stringify(ok_), 'the schema knows exactly those keys');
  const diff = leaves(OWNER).filter(([k, v]) => JSON.stringify(leaves(file).find(([x]) => x === k)[1]) !== JSON.stringify(v)).map(([k]) => k).sort();
  ok(JSON.stringify(diff) === JSON.stringify(['ema.seed', 'iv.pctile_min_days']), `values equal the owner's except the two approved resolutions: ${diff.join(', ')}`);
  ok(file.ema.seed === 'sma' && file.iv.pctile_min_days === 20 && file.session.no_new_after === '14:00' && file.session.entry_end === '14:45'
    && file.option_trade.entry_price === 'next_candle_ask' && file.universe.stock_strikes_each_side === 3, 'resolutions: seed sma, pctile 20 days, no_new_after 14:00 inside entry_end 14:45, entry next_candle_ask, stock strikes ±3 (owner work order 2026-10-11)');
  for (const k of ['ema.seed', 'iv.pctile_min_days', 'session.no_new_after', 'option_trade.entry_price', 'universe.stock_strikes_each_side']) assert.ok(OC.RESOLUTIONS[k] && OC.RESOLUTIONS[k].why, k);
  ok(true, 'each resolution is recorded with its reason (RESOLUTIONS, shown by the API and the page)');
  OC.reset();
  const c = OC.load(SHIPPED);
  ok(Object.isFrozen(c) && Object.isFrozen(c.score.weights) && c.ema.fast === 9, 'the shipped file validates and loads frozen');
  ok(OC.get('ema').slow === 21 && OC.get('score.weights').ema_cross === 3 && OC.get() === c, 'get(section), get(dotted path), get() whole');
  throwsWith(() => OC.get('nope'), /unknown section or key "nope"/, 'get() of an unknown section throws');
}

console.log('\nunknown keys, missing keys, types, ranges, relations');
{
  throwsWith(() => OC.validate(with_((r) => { r.ema.fats = 9; })), /ema\.fats: unknown key/, 'a typo inside a section ("ema.fats") is an error naming the key');
  throwsWith(() => OC.validate(with_((r) => { r.extras = { a: 1 }; })), /extras: unknown key/, 'an unknown section is an error naming it');
  throwsWith(() => OC.validate(with_((r) => { r.score.weights.luck = 1; })), /score\.weights\.luck: unknown key/, 'an unknown score weight is refused');
  throwsWith(() => OC.validate(with_((r) => { delete r.risk.max_open_trades; })), /risk\.max_open_trades: missing/, 'a missing key is an error naming it — no default is filled in');
  throwsWith(() => OC.validate(with_((r) => { r.ema.fast = '9'; })), /ema\.fast: must be a whole number/, 'a string where a number belongs is refused');
  throwsWith(() => OC.validate(with_((r) => { r.ema.fast = 9.5; })), /ema\.fast: must be a whole number/, 'a fraction where a whole number belongs is refused');
  throwsWith(() => OC.validate(with_((r) => { r.universe.stock_strikes_each_side = 40; })), /universe\.stock_strikes_each_side: must be 1\.\.15, got 40/, 'out of range names the range');
  throwsWith(() => OC.validate(with_((r) => { r.multiplier.candidate_2x_min_prob = 1.2; })), /candidate_2x_min_prob: must be at most 1/, 'a probability above 1 is refused');
  throwsWith(() => OC.validate(with_((r) => { r.option_trade.sl_pct = 0; })), /option_trade\.sl_pct: must be above 0/, 'a 0 % stop-loss is refused (exclusive minimum)');
  throwsWith(() => OC.validate(with_((r) => { r.ema.seed = 'ema'; })), /ema\.seed: must be one of "sma", "first"/, 'an enum outside its values is refused');
  throwsWith(() => OC.validate(with_((r) => { r.session.open = '9:15'; })), /session\.open: must be a time "HH:MM"/, 'a time not written HH:MM is refused');
  throwsWith(() => OC.validate(with_((r) => { r.alerts.telegram = true; })), /alerts\.telegram: must be one of false/, 'Telegram cannot be switched on — it was removed from the program');
  throwsWith(() => OC.validate(with_((r) => { r.multiplier.milestones = [1.5, 3, 2]; })), /milestones: must be strictly increasing/, 'milestones must increase');
  throwsWith(() => OC.validate(with_((r) => { r.universe.indices = ['NIFTY', 'NIFTY']; })), /universe\.indices: must not repeat/, 'a repeated index is refused');
  throwsWith(() => OC.validate(with_((r) => { r.universe.indices = ['NIFTY', 'GIFTNIFTY']; })), /universe\.indices: item 2 must be one of/, 'an index outside the five is refused');
  throwsWith(() => OC.validate(with_((r) => { r.score.weights.ema_cross = 4; })), /weights add up to 16 but raw_max is 15/, 'weights that no longer add up to raw_max are refused');
  throwsWith(() => OC.validate(with_((r) => { r.ema.fast = 30; })), /ema: need fast < slow < trend/, 'fast EMA longer than slow is refused');
  throwsWith(() => OC.validate(with_((r) => { r.session.no_new_after = '14:50'; })), /no_new_after ≤ entry_end/, 'no_new_after after entry_end (the outer bound) is refused');
  throwsWith(() => OC.validate(with_((r) => { r.candles.main_tf = 10; })), /candles\.main_tf: 10 min does not divide the 375-minute session/, 'a timeframe that leaves a stub bar is refused');
  throwsWith(() => OC.validate(with_((r) => { r.data.ws_instrument_budget = 6000; })), /over 5,000 ids × 1 connection/, 'a feed budget above 5,000 ids per connection is refused');
  const msg = throwsWith(() => OC.validate(with_((r) => { r.ema.fats = 1; delete r.oi.window_min; r.iv.pctile_too_high = 101; })), /ema\.fats[\s\S]*iv\.pctile_too_high[\s\S]*oi\.window_min/, 'every problem is listed in one error, not just the first');
  ok(msg.split('\n').length >= 4, `(${msg.split('\n').length - 1} problems reported)`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-'));
  const broken = path.join(tmp, 'broken.json');
  fs.writeFileSync(broken, '{ "universe": ');
  OC.reset();
  throwsWith(() => OC.load(broken), new RegExp('unreadable \\(' + broken.replace(/[\\.]/g, (c) => '\\' + c) + '\\)'), 'an unreadable file stops load() with the file named');
  fs.writeFileSync(broken, JSON.stringify(with_((r) => { r.ema.fats = 1; })));
  OC.reset();
  throwsWith(() => OC.load(broken), /ema\.fats: unknown key/, 'an invalid file stops load() — never a silent fallback to defaults');
  OC.reset();
}

console.log('\nset(), patch(), the change log and onChange()');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-set-'));
const cfgFile = path.join(tmp, 'option-system.json');
const logFile = path.join(tmp, 'log', 'changes.jsonl');
fs.copyFileSync(SHIPPED, cfgFile);
process.env.OPTION_SYSTEM_CONFIG = cfgFile;
process.env.OPTION_SYSTEM_CHANGES_FILE = logFile;
OC.reset();
{
  const seen = [];
  const off = OC.onChange((c) => seen.push(c));
  const r = OC.set('ema.fast', 8, 'test-owner');
  const disk = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  ok(r.ok && r.changed.length === 1 && disk.ema.fast === 8 && OC.get('ema').fast === 8, 'set() writes the file and the cache');
  const log = OC.changes();
  ok(log.length === 1 && log[0].key === 'ema.fast' && log[0].old === 9 && log[0].new === 8 && log[0].who === 'test-owner' && !Number.isNaN(Date.parse(log[0].at)),
    `logged: ${JSON.stringify(log[0])}`);
  ok(seen.length === 1 && seen[0].key === 'ema.fast' && seen[0].old === 9 && seen[0].new === 8 && seen[0].who === 'test-owner', 'onChange heard {key, old, new, who, at}');

  const before = fs.readFileSync(cfgFile, 'utf8');
  throwsWith(() => OC.set('ema.fast', 25, 'x'), /ema: need fast < slow < trend/, 'an invalid set() is refused with the reason');
  throwsWith(() => OC.set('ema.fats', 8, 'x'), /ema\.fats: unknown key/, 'set() of an unknown key is refused');
  throwsWith(() => OC.set('ema.fast', 7, ''), /who .* is required/, 'every change must say who made it');
  ok(fs.readFileSync(cfgFile, 'utf8') === before && OC.changes().length === 1 && seen.length === 1, 'refused changes write nothing, log nothing, notify no one');

  const r0 = OC.set('ema.fast', 8, 'x');
  ok(r0.ok && r0.changed.length === 0 && OC.changes().length === 1, 'setting the same value is a no-op: no log line');

  throwsWith(() => OC.set('score.raw_max', 16, 'x'), /weights add up to 15 but raw_max is 16/, 'raw_max alone cannot break the weight sum');
  const p = OC.patch({ score: { raw_max: 16, weights: { ema_cross: 4 } }, 'risk.max_open_trades': 2 }, 'test-owner');
  ok(p.ok && p.changed.length === 3 && OC.get('score').raw_max === 16 && OC.get('risk').max_open_trades === 2, 'patch() changes several keys together (nested or dotted), validated as one file');
  ok(OC.changes().length === 4 && OC.changes().slice(-3).every((c) => c.at === p.at), 'one log line per changed key, same time stamp');

  const bad = OC.onChange(() => { throw new Error('listener boom'); });
  const r2 = OC.set('ema.fast', 7, 'x');
  ok(r2.ok && OC.get('ema').fast === 7 && OC.describe().listenerErrors >= 1, 'a failing listener is counted and reported, and does not undo or block the change');
  bad(); off();
  OC.set('ema.fast', 6, 'x');
  ok(seen.length === 5, 'unsubscribe works (no call after off())');
}

console.log('\nconsumers: wired / held / pending / no consumer yet');
{
  throwsWith(() => OC.registerConsumer('fake', [{ key: 'ema.nope', status: 'wired' }]), /maps unknown key ema\.nope/, 'a consumer cannot map a key the schema does not have');
  throwsWith(() => OC.registerConsumer('fake', [{ key: 'ema.fast', status: 'maybe' }]), /status must be wired or held/, 'a consumer must say wired or held');
  OC.registerConsumer('fake-module', [{ key: 'reversal.wick_min_pct', target: 'fake.wick', status: 'wired' }, { key: 'reversal.climax_vol_x', target: 'fake.climax', status: 'held', note: 'differs' }]);
  const km = OC.keyMap();
  ok(km['reversal.wick_min_pct'][0].status === 'wired' && km['reversal.climax_vol_x'][0].status === 'held' && km['reversal.climax_vol_x'][0].note === 'differs', 'a registered consumer shows per key with its status and note');
  require(path.join(ROOT, 'alerts-engine.js'));
  const km2 = OC.keyMap();
  ok(km2['alerts.dedupe_min'].some((c) => c.consumer === 'alerts-engine' && c.status === 'wired') && km2['risk.max_daily_loss_rs'].some((c) => c.consumer === 'alerts-engine' && c.status === 'wired')
    && km2['multiplier.lottery_min_x'].some((c) => c.consumer === 'alerts-engine' && c.status === 'held') && !Object.values(km2).flat().some((c) => c.status === 'pending'),
    'the alerts engine registers itself: alerts.* / risk.max_daily_loss_rs WIRED, lottery_min_x HELD (fixed 25X table), nothing left PENDING');
  ok(km2['alerts.send_within_s'].length === 0 && km2['mismatch.absorption_vol_x'].length === 0, 'keys with no home in the engine (send_within_s, absorption_*) show no consumer — not faked');
  ok(km['reversal.trade_min_score'].length === 0 && km['stats.ci'].length === 0, 'reversal / stats keys with no reader show no consumer — never faked as wired');
  OC._consumers.delete('fake-module');
  const d = OC.describe();
  ok(d.ok && d.keys.length === 164 && d.counts.keys === 164 && d.counts.wired + d.counts.held + d.counts.pending + d.counts.none === 164, `describe(): ${JSON.stringify(d.counts)}`);
  const k = d.keys.find((x) => x.key === 'universe.stock_strikes_each_side');
  ok(k.type === 'int' && k.min === 1 && k.max === 15 && k.label && k.resolution && k.value === 3, 'each key carries kind, range, label, value and its resolution');
}

console.log('\nthe API (fake express app)');
{
  const routes = {};
  const app = { get: (p, ...h) => { routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { routes['POST ' + p] = h[h.length - 1]; } };
  OC.mount(app);
  ok(['GET /api/option-system', 'POST /api/option-system', 'GET /api/option-system/changes'].every((r) => routes[r]), 'three routes: GET values+schema, POST patch, GET changes');
  const call = (r, req = {}) => { let out = { status: 200 }; const res = { status: (s) => { out.status = s; return res; }, json: (j) => { out.body = j; return res; } }; routes[r]({ query: {}, ...req }, res); return out; };
  const g = call('GET /api/option-system');
  ok(g.status === 200 && g.body.ok && g.body.keys.length === 164 && g.body.values.ema.fast === 6, 'GET returns values, schema and ranges');
  const p = call('POST /api/option-system', { body: { patch: { 'ema.fast': 9 }, who: 'api-test' } });
  ok(p.status === 200 && p.body.ok && p.body.changed[0].new === 9 && /restart/.test(p.body.restart), 'POST applies a valid patch and says when it takes effect');
  const bad = call('POST /api/option-system', { body: { patch: { 'ema.fast': 99, 'ema.fats': 1 }, who: 'api-test' } });
  ok(bad.status === 400 && bad.body.ok === false && bad.body.errors.some((e) => /ema\.fats: unknown key/.test(e)), `POST refuses an invalid patch with the errors: ${bad.body.errors.join(' | ')}`);
  const none = call('POST /api/option-system', { body: { 'ema.fast': 9 } });
  ok(none.status === 400, 'POST without { patch } is refused');
  const ch = call('GET /api/option-system/changes', { query: { limit: '2' } });
  ok(ch.body.ok && ch.body.changes.length === 2 && ch.body.changes[1].who === 'api-test', 'GET changes returns the log, newest last, limited');
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const guardAt = server.indexOf('installRouteGuard(app'), mountAt = server.indexOf("require('./option-config" + ".js')");   // split: repo-integrity reads a literal require() here as a dangling import
  ok(guardAt > 0 && mountAt > guardAt && server.indexOf('app.listen(PORT') > mountAt, 'server.js mounts it after the route guard (POST gated like /api/alerts-engine/settings) and before app.listen');
  ok(!/'\/api\/option-system'/.test(server.slice(server.indexOf('allowlist: ['), server.indexOf('installRouteGuard(app') + 6000)), 'POST /api/option-system is not on the guard allowlist');
}

console.log('\nthe strike ladder (blast-ladder.js)');
{
  fs.copyFileSync(SHIPPED, cfgFile); OC.reset();
  const BL = require(path.join(ROOT, 'blast-ladder.js'));
  const lt = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-bl-'));
  const wl = path.join(lt, 'wl.json'); fs.writeFileSync(wl, JSON.stringify({ expiry: '2026-10-27', lists: [] }));
  process.env.BLAST_WATCH_DIR = path.join(lt, 'bw'); process.env.BTST_DIR = path.join(lt, 'btst');
  let L = null, err = '';
  try { L = BL.create({ cfgFile: wl }); } catch (e) { err = e.message; }
  ok(L && !err, `create() without btstDir no longer throws (was: dataPath('btst') with no override name → ema-cross ran with no ladder)${err ? ': ' + err : ''}`);
  const st = L.status();
  const s5 = st.optionSystem.find((x) => x.key === 'universe.stock_strikes_each_side');
  ok(s5 && s5.status === 'held' && s5.value === 3 && s5.using === 3 && L.options.n === 3, 'stock_strikes_each_side is HELD: the ladder reports the owner\'s 3 and keeps ATM ±3 — stored = held, nothing changes (measured 4,686 contracts at ±5 > 3,600 brake)');
  ok(st.optionSystem.find((x) => x.key === 'universe.include_next_expiry_if_days_left_le').status === 'held' && L.options.minSessionsLeft === 0, 'include_next_expiry is HELD (a different rule from the ladder\'s roll), minSessionsLeft stays 0');
  ok(OC.keyMap()['universe.stock_strikes_each_side'].some((c) => c.consumer === 'blast-ladder' && c.status === 'held'), 'the ladder is registered as the consumer of both keys');
  const L2 = BL.create({ cfgFile: wl, optionSystem: { load: () => clone(shipped()) }, options: { n: 4 } });
  ok(L2.options.n === 4, 'an explicit option (tests) still wins over the option-system layer');
  const wiredView = BL.optionSystemView(with_((r) => { r.universe.stock_strikes_each_side = 6; }));
  ok(wiredView[0].value === 6, 'the view reads the value from whatever file is loaded');
  fs.writeFileSync(cfgFile, JSON.stringify(with_((r) => { r.universe.stock_strikes_each_side = 99; })));
  OC.reset();
  throwsWith(() => BL.create({ cfgFile: wl }), /universe\.stock_strikes_each_side: must be 1\.\.15/, 'a broken option-system file stops the ladder at create() with the key named (ema-cross logs it)');
  delete process.env.BLAST_WATCH_DIR; delete process.env.BTST_DIR;
}

console.log('\nthe 90% WebSocket rule (owner work order 2026-10-11 STEP 1, docs/226 §5)');
{
  fs.copyFileSync(SHIPPED, cfgFile); OC.reset();
  const at = (k) => OC.wsEstimate(with_((r) => { r.universe.stock_strikes_each_side = k; }));
  const e3 = at(3), e5 = at(5), e7 = at(7);
  ok(e3.breakdown.stockLadder.contracts === 2982 && e5.breakdown.stockLadder.contracts === 4686 && e7.breakdown.stockLadder.contracts === 6390,
    'the ladder term equals the docs/226 plan() dry runs: ±3 2,982 · ±5 4,686 · ±7 6,390 (213 stocks × 2 × (2N+1))');
  /* T84 (2026-10-12): + the index option ladder on the WebSocket — 3 indices × 2 × 21 strikes (±10) = 126 */
  ok(e3.count === 3966 && e3.pct === 79.3 && !e3.over && e3.limit === 4500, `±3 ≈ 3,850 (docs/226) + 126 index options (T84): ${e3.count} = ${e3.pct}% of 5,000 — under the 4,500 line`);
  ok(e5.count === 5670 && e5.pct === 113.4 && e5.over, `±5 ≈ 5,510-5,545 (docs/226) + 126: ${e5.count} = ${e5.pct}% — over`);
  ok(e7.count === 7374 && e7.pct === 147.5 && e7.over, `±7 ≈ 7,215-7,250 (docs/226) + 126: ${e7.count} = ${e7.pct}% — over`);
  ok(e3.maxStockStrikesEachSide === 3 && at(4).over && !at(1).over, 'the largest allowed value is ±3 (±4 = 4,818 is over 4,500)');
  ok(e3.breakdown.stockPrices === 213 && e3.breakdown.otherIds === 645 && e3.breakdown.indexStrikesOnWs === 126 && e3.breakdown.indexLadder.contracts === 126 && e3.grade === 'Estimated', 'the breakdown names every term (index ladder 126) and the grade');
  ok(OC.wsEstimate(with_((r) => { r.universe.index_strikes_each_side = 30; })).count === 3840 + 3 * 2 * 61 && !OC.wsEstimate(with_((r) => { r.universe.index_strikes_each_side = 30; })).over, 'index ±30 (the schema maximum) = 4,206, still under the line');
  ok(OC.WS_KEYS.includes('universe.index_strikes_each_side'), 'universe.index_strikes_each_side is a WebSocket key (a change to it must land under the line)');
  OC.validate(with_((r) => { r.universe.stock_strikes_each_side = 3; }));
  ok(true, 'validate(±3) passes');
  throwsWith(() => OC.validate(with_((r) => { r.universe.stock_strikes_each_side = 5; })), /WS_BUDGET: universe\.stock_strikes_each_side 5 → estimated 5,670 WebSocket instruments on 1 connection = 113\.4% of 5,000 \(limit 90% = 4,500\)\. Breakdown: stock ladder 213 stocks × 2 \(CE\+PE\) × 11 strikes = 4,686/, 'validate(±5) is refused with count, % and breakdown');
  throwsWith(() => OC.validate(with_((r) => { r.universe.stock_strikes_each_side = 7; })), /WS_BUDGET: .* 7,374 .* 147\.5%/, 'validate(±7) — the 11:47 value — is refused');
  throwsWith(() => OC.validate(with_((r) => { r.data.ws_instrument_budget = 4000; })), /WS_BUDGET: .* 3,966 .* 99\.2% of 4,000 \(limit 90% = 3,600\)/, 'a lower data.ws_instrument_budget lowers the line (90% of the smaller of 5,000 and the budget)');
  ok(!!OC.validate(with_((r) => { r.universe.stock_strikes_each_side = 5; }), 'x', { ws: false }), 'validate(…, { ws: false }) skips only this rule (load() uses it)');

  const before = fs.readFileSync(cfgFile, 'utf8'), rows = OC.changes().length;
  let err = null; try { OC.set('universe.stock_strikes_each_side', 5, 'ws-test'); } catch (e) { err = e; }
  ok(err && err.code === 'WS_BUDGET' && err.wsEstimate && err.wsEstimate.count === 5670, 'patch() to ±5 throws code WS_BUDGET with the estimate');
  ok(fs.readFileSync(cfgFile, 'utf8') === before && OC.changes().length === rows, 'and writes nothing, logs nothing');

  /* a file ALREADY over the line on disk: loads (the bot keeps running) with a loud warning */
  fs.writeFileSync(cfgFile, JSON.stringify(with_((r) => { r.universe.stock_strikes_each_side = 5; }), null, 2));
  OC.reset();
  const warned = [], w0 = console.warn; console.warn = (...a) => warned.push(a.join(' '));
  let loaded = null; try { loaded = OC.load(); } finally { console.warn = w0; }
  ok(loaded && loaded.universe.stock_strikes_each_side === 5, 'a file over the line on disk still loads (no crash)');
  ok(warned.some((l) => /WARNING .* OVER the 90% WebSocket rule: WS_BUDGET: .* 5,670/.test(l)) && OC.describe().wsWarning && OC.describe().wsWarning.estimate.count === 5670, 'with a loud console warning, and describe().wsWarning carries it');
  let e4 = null; try { OC.set('universe.stock_strikes_each_side', 4, 'ws-test'); } catch (e) { e4 = e; }
  ok(e4 && e4.code === 'WS_BUDGET', 'while over: a change to a key the estimate reads must land under the line (5 → 4 = 4,818 refused)');
  const w1 = console.warn; console.warn = () => {};
  let other = null; try { other = OC.set('risk.max_open_trades', 2, 'ws-test'); } finally { console.warn = w1; }
  ok(other.ok && other.changed.length === 1 && /WS_BUDGET/.test(other.wsWarning), 'but a change to another key is not held hostage (lowering a risk limit stays possible) and carries wsWarning');
  fs.copyFileSync(SHIPPED, cfgFile); OC.reset();
  ok(OC.describe().wsEstimate.count === 3966 && OC.describe().wsWarning === null, 'the shipped file (±3, index ±10): describe().wsEstimate 3,966, no warning');
}

console.log('\nthe disk audit + POST /api/config/change + GET /api/config/changes (real express app, ephemeral port)');
(async () => {
  const express = require('express');
  const { ControlAuth, readAudit, auditFileFor, istDay } = require(path.join(ROOT, 'control-auth.js'));
  const { installRouteGuard } = require(path.join(ROOT, 'route-guard.js'));
  const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-audit-'));
  process.env.CONFIG_AUDIT_DIR = auditDir;
  fs.copyFileSync(SHIPPED, cfgFile); OC.reset();
  const quiet = { warn() {}, error() {}, log() {} };
  const ca = new ControlAuth({ token: () => null, auth: null, log: quiet });
  const app = express();
  app.use(express.json());
  installRouteGuard(app, { gate: (a) => ca.gate(a) });
  OC.mount(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const UA = 'oc-test-agent/1.0';
  const post = async (p, body, headers = {}) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA, origin: base, referer: base + '/option-system.html', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), setCookie: r.headers.get('set-cookie') }; };
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
  const auditRows = () => { const f = auditFileFor(istDay(Date.now()), auditDir); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
  const good = { file: 'option-system', patch: { 'ema.fast': 8 }, who: 'Mayur (test)', reason: 'test: safe save of the fast EMA', confirm: true };
  try {
    /* error codes */
    const e1 = await post('/api/config/change', { ...good, who: undefined });
    ok(e1.status === 400 && e1.body.code === 'WHO_REQUIRED', 'no who → 400 WHO_REQUIRED');
    ok((await post('/api/config/change', { ...good, who: 'settings page' })).body.code === 'WHO_REQUIRED' && (await post('/api/config/change', { ...good, who: 'x' })).body.code === 'WHO_REQUIRED', 'who "settings page" or 1 character → WHO_REQUIRED');
    const e2 = await post('/api/config/change', { ...good, reason: 'ok' });
    ok(e2.status === 400 && e2.body.code === 'REASON_REQUIRED', 'reason under 5 characters → 400 REASON_REQUIRED');
    const e3 = await post('/api/config/change', { ...good, confirm: 'yes' });
    ok(e3.status === 400 && e3.body.code === 'CONFIRM_REQUIRED', 'confirm not exactly true → 400 CONFIRM_REQUIRED');
    const e4 = await post('/api/config/change', { ...good, patch: { 'ema.fats': 8 } });
    ok(e4.status === 400 && e4.body.code === 'VALIDATION' && e4.body.errors.some((x) => /ema\.fats: unknown key/.test(x)), `a bad key → 400 VALIDATION with the message: ${e4.body.error}`);
    ok((await post('/api/config/change', { ...good, file: 'alerts' })).body.code === 'VALIDATION', 'an unknown file → 400 VALIDATION');
    const e5 = await post('/api/config/change', { ...good, patch: { 'universe.stock_strikes_each_side': 5 } });
    ok(e5.status === 409 && e5.body.code === 'WS_BUDGET' && e5.body.wsEstimate.count === 5670 && /113\.4%/.test(e5.body.error), `±5 → 409 WS_BUDGET with the estimate: ${e5.body.error.slice(0, 120)}…`);
    ok(OC.changes().every((c) => c.key !== 'universe.stock_strikes_each_side' || c.who !== 'Mayur (test)'), 'no refused request reached the change log');

    /* dryRun preview (S2 request 2026-10-11): the server's own old → new + WS estimate, nothing written or logged */
    const logLen = OC.changes().length, fileBefore = fs.readFileSync(OC.fileOf ? OC.fileOf() : OC.describe().file, 'utf8');
    const d1 = await post('/api/config/change', { file: 'option-system', patch: { 'ema.fast': 8 }, dryRun: true });
    ok(d1.status === 200 && d1.body.dryRun === true && d1.body.changed.length === 1 && d1.body.changed[0].old === 9 && d1.body.changed[0].new === 8 && d1.body.wsEstimate.count === 3966,
      'dryRun:true needs no who/reason/confirm and returns {dryRun, changed[old→new], wsEstimate}');
    const d2 = await post('/api/config/change', { file: 'option-system', patch: { 'universe.stock_strikes_each_side': 5 }, dryRun: true });
    ok(d2.status === 409 && d2.body.code === 'WS_BUDGET' && d2.body.wsEstimate.count === 5670, 'dryRun of ±5 → 409 WS_BUDGET with the server estimate');
    ok((await post('/api/config/change', { file: 'option-system', patch: {}, dryRun: true })).body.code === 'VALIDATION', 'dryRun with an empty patch → 400 VALIDATION');
    ok(OC.changes().length === logLen && fs.readFileSync(OC.fileOf ? OC.fileOf() : OC.describe().file, 'utf8') === fileBefore, 'a dry run writes nothing: file and change log unchanged');

    /* success: who + reason + auditId logged; cookie set when absent */
    const s = await post('/api/config/change', good);
    ok(s.status === 200 && s.body.ok && s.body.changed.length === 1 && s.body.changed[0].key === 'ema.fast' && s.body.changed[0].old === 9 && s.body.changed[0].new === 8
      && s.body.wsEstimate.count === 3966 && !Number.isNaN(Date.parse(s.body.at)) && /^a-\d{8}-[0-9a-f]{10}$/.test(s.body.auditId), `success → {ok, changed[{key,old,new}], wsEstimate, at, auditId ${s.body.auditId}}`);
    const row = OC.changes().slice(-1)[0];
    ok(row.who === 'Mayur (test)' && row.reason === 'test: safe save of the fast EMA' && row.auditId === s.body.auditId && row.old === 9 && row.new === 8, `the change log row carries who, reason and auditId: ${JSON.stringify(row)}`);
    ok(/^ag_sid=[A-Za-z0-9_-]{16,64}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/.test(s.setCookie || ''), `no ag_sid cookie sent → the response sets one (HttpOnly, SameSite=Strict): ${s.setCookie}`);
    const sid = /^ag_sid=([^;]+)/.exec(s.setCookie)[1];

    /* the audit file */
    await new Promise((r) => setTimeout(r, 30));
    const rec = auditRows().find((x) => x.auditId === s.body.auditId);
    ok(rec && rec.route === 'POST /api/config/change' && rec.outcome === 'ALLOWED' && rec.via === 'loopback' && rec.status === 200 && rec.finished === true, 'the audit file has the request: route, outcome, via, status');
    ok(rec.ip === '127.0.0.1' && rec.userAgent === UA && rec.origin === base && rec.referer === base + '/option-system.html' && rec.session === sid && rec.sessionNew === true && rec.who === 'Mayur (test)' && rec.whyGiven === 'test: safe save of the fast EMA',
      'with ip, userAgent, origin, referer, session (= the cookie it set), who and reason as sent');
    ok(rec.changes && rec.changes[0].key === 'ema.fast' && rec.changes[0].old === 9 && rec.changes[0].new === 8 && rec.result === 'OK' && rec.body.keys.includes('patch.ema.fast') && rec.body.values.confirm === true, 'and the body summary + old → new from the module');
    const denied = auditRows().filter((x) => x.result === 'WHO_REQUIRED' || x.result === 'WS_BUDGET');
    ok(denied.length >= 2 && denied.every((x) => x.status >= 400), 'refused requests are audited too (result code + status)');

    /* cookie present → reused, not re-set */
    const s2 = await post('/api/config/change', { ...good, patch: { 'ema.fast': 9 } }, { cookie: `ag_sid=${sid}` });
    await new Promise((r) => setTimeout(r, 30));
    const rec2 = auditRows().find((x) => x.auditId === s2.body.auditId);
    ok(s2.status === 200 && !s2.setCookie && rec2.session === sid && rec2.sessionNew === false, 'a request that carries ag_sid gets no new cookie and is recorded under the same session');

    /* GET /api/config/changes: newest first, with who/reason/at/old/new + auditId link */
    const g = await get('/api/config/changes?file=option-system&limit=100');
    ok(g.status === 200 && g.body.ok && g.body.order === 'newest first' && g.body.changes[0].auditId === s2.body.auditId && g.body.changes[1].auditId === s.body.auditId, 'GET /api/config/changes lists newest first');
    const c1 = g.body.changes[1];
    ok(c1.who === 'Mayur (test)' && c1.reason === 'test: safe save of the fast EMA' && c1.old === 9 && c1.new === 8 && c1.at && c1.audit === `/api/config/audit?id=${s.body.auditId}`, 'each row: who, reason, at, old, new, auditId + its audit link');
    ok(g.body.wsEstimate && g.body.wsEstimate.count === 3966, 'and the current WS estimate');
    ok((await get('/api/config/changes?file=nope')).status === 400, 'an unknown file → 400');
    const a = await get(`/api/config/audit?id=${encodeURIComponent(s.body.auditId)}`);
    ok(a.status === 200 && a.body.records[0].userAgent === UA && readAudit(s.body.auditId, auditDir).length === 1, 'GET /api/config/audit?id= returns the disk record');
    ok((await get('/api/config/audit?id=a-20000101-0000000000')).status === 404, 'an unknown auditId → 404');

    /* the OLD route still works and is now audited */
    const o = await post('/api/option-system', { patch: { 'ema.fast': 7 }, who: 'old page' });
    await new Promise((r) => setTimeout(r, 30));
    const ro = auditRows().find((x) => x.auditId === o.body.auditId);
    ok(o.status === 200 && o.body.ok && ro && ro.route === 'POST /api/option-system' && ro.changes[0].new === 7 && ro.who === 'old page' && OC.changes().slice(-1)[0].auditId === o.body.auditId, 'POST /api/option-system still works, and is audited (old → new, auditId in the log row)');
    const o5 = await post('/api/option-system', { patch: { 'universe.stock_strikes_each_side': 7 }, who: 'old page' });
    ok(o5.status === 400 && o5.body.code === 'WS_BUDGET' && o5.body.errors.some((x) => /147\.5%/.test(x)), 'the old route refuses ±7 too (400 + code WS_BUDGET, as its page expects)');

    /* a request the gate DENIES is written at once */
    const d = await post('/api/config/change', good, { 'x-forwarded-for': '198.51.100.7' });
    const rd = auditRows().find((x) => x.auditId === d.body.auditId);
    ok(d.status === 401 && rd && rd.outcome === 'DENIED' && rd.forwardedFor === '198.51.100.7' && rd.status === 401, 'a denied request (through a proxy, no credential) is on disk too, with its forwarded-for');
    ok(!JSON.stringify(auditRows()).includes('control_token'), 'no credential in the audit file');
  } finally {
    server.close();
    delete process.env.CONFIG_AUDIT_DIR;
  }
  delete process.env.OPTION_SYSTEM_CONFIG; delete process.env.OPTION_SYSTEM_CHANGES_FILE; OC.reset();
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
