'use strict';
const SESSION = require('./ema-scanner/session');
// INFO_ONLY notifications from held FINAL candles; never quotes, subscriptions or orders.
const { dataPath } = require('./data-paths');
const { readJsonSync, writeJsonSync } = require('./safe-write');
const fs = require('fs'), path = require('path');
const KIND = 'stock-paper-supertrend-ema', TF = 180000, IST = 19800000;
function create(o) {
  const now = o.now || Date.now, calendar = o.calendar || require('./market-calendar');
  const file = o.file || dataPath('stock-paper-supertrend-alerts.json', 'STOCK_PAPER_ALERTS_FILE');
  /* owner 29-11 (Alert Report P1): the inbox keeps only 500 rows, so the scorecard lost most of these alerts. Every delivered
     alert is ALSO appended to a day log <dataDir>/stock-paper-supertrend-log/<day>.jsonl (append only, one line per alert). */
  const logDir = o.logDir || path.join(path.dirname(file), 'stock-paper-supertrend-log');
  function dayLog(day, row) { try { fs.mkdirSync(logDir, { recursive: true }); fs.appendFileSync(path.join(logDir, day + '.jsonl'), JSON.stringify(row) + '\n'); } catch (e) { view.logErrors = (view.logErrors || 0) + 1; view.logError = e.code || e.message; } }
  const defer = o.defer || (() => new Promise(resolve => setImmediate(resolve)));
  const every = o.setInterval || setInterval, clear = o.clearInterval || clearInterval;
  let timer = null, busy = false, stopped = false, slotSeen = null, evaluated = new Set(), readySymbols = new Set();
  let view = { running: false, marketOpen: false, lastScanAt: null, checked: 0, ready: 0, universe: 0, readErrors: 0, error: null };
  function session(t) {
    const d = new Date(t + IST).toISOString().slice(0, 10);
    const span = SESSION.forDay(d, { _derived: { openMin: 555, closeMin: 930, equityEndMin: 915, tzOffsetMs: IST } }, calendar, 'NSE_EQ');
    const dayStart = Date.parse(d + 'T00:00:00+05:30'), open = dayStart + span.openMin * 60000, close = dayStart + span.closeMin * 60000;
    if (!calendar.yearCovered(d, { segment: 'NSE_CASH' }) || span.unsupported || !span.tradingDay || !Number.isFinite(open) || !Number.isFinite(close) || open >= close || t < open + 21 * 60000 + 5000 || t >= close) return null;
    return { day: d, slot: open + Math.floor((t - open - 5000) / TF) * TF };
  }
  function rows() {
    const box = o.inbox.inbox({ limit: 500 });
    if (!box || box.ok === false || !Array.isArray(box.rows)) throw Error('ALERT_INBOX_UNAVAILABLE');
    return box.rows.filter(r => r.kind === KIND);
  }
  function status() {
    try { return { ok: true, info: 'INFO_ONLY', ...view, rows: rows().slice(0, 25) }; }
    catch (_) { return { ok: false, ...view, error: 'ALERT_INBOX_UNAVAILABLE', rows: [] }; }
  }
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    try {
      const context = session(now());
      view.marketOpen = !!context;
      if (!context) { view.error = null; view.ready = 0; return; }
      if (slotSeen !== context.slot) { slotSeen = context.slot; evaluated = new Set(); readySymbols = new Set(); view.checked = 0; view.ready = 0; view.readErrors = 0; }
      const universe = o.market.universe();
      if (!universe?.ok || !Array.isArray(universe.symbols)) throw Error('UNIVERSE_UNAVAILABLE');
      const symbols = [...new Set([...universe.symbols, ...o.movement.indices()])];
      if (symbols.length > 500 || symbols.some(s => typeof s !== 'string' || !/^[A-Z0-9&._-]{1,40}$/.test(s))) throw Error('INVALID_UNIVERSE');
      view.universe = symbols.length;
      const saved = readJsonSync(file, { fallback: { day: context.day, ids: {} } });
      if (!saved || typeof saved.day !== 'string' || !saved.ids || typeof saved.ids !== 'object' || Array.isArray(saved.ids)) throw Error('ALERT_STATE_INVALID');
      const ledger = saved.day === context.day ? saved : { day: context.day, ids: {} };
      const inInbox = new Set(rows().map(r => r.id));
      for (const symbol of symbols) {
        await defer(); // bounded work per turn: do not block feed processing for the universe
        if (stopped || session(now())?.slot !== context.slot) break;
        if (evaluated.has(symbol)) continue;
        view.checked++;
        let r;
        try { r = o.movement.read(symbol); } catch (_) { view.readErrors++; continue; }
        const s = r?.supertrendEma;
        if (r?.ok !== true || r.info !== 'INFO_ONLY' || r.symbol !== symbol || r.tfMin !== 3 ||
            !['STOCK', 'INDEX'].includes(r.instrumentKind) || r.status === 'UNAVAILABLE' ||
            Date.parse(r.lastClosedAt) !== context.slot || !Number.isFinite(Date.parse(r.asOf)) ||
            now() - Date.parse(r.asOf) < 0 || now() - Date.parse(r.asOf) > 30000 ||
            s?.version !== 'supertrend-ema-v1' || s.length !== 10 || s.factor !== 2 || s.emaFast !== 9 || s.emaSlow !== 21) continue;
        readySymbols.add(symbol); view.ready = readySymbols.size;
        if (s.status !== 'SIGNAL') { evaluated.add(symbol); continue; }
        const id = `${KIND}:${symbol}:${context.day}:${context.slot - TF}:${s.direction}`;
        if (!['UP', 'DOWN'].includes(s.direction) || s.signalId !== `${symbol}:${context.day}:${context.slot - TF}:${s.direction}` ||
            s.studySide !== (s.direction === 'UP' ? 'CALL' : 'PUT') ||
            ![s.score, s.close, s.cancelLevel].every(Number.isFinite) ||
            s.score < 1 || s.score > 10 ||
            !['supertrend', 'emaOrder', 'closeBeyondEma9', 'emaSlopes', 'noChase'].every(k => s.checks?.[k] === true)) continue;
        if (ledger.ids[symbol] !== id && !inInbox.has(id)) {
          const side = r.instrumentKind === 'INDEX' ? (s.direction === 'UP' ? 'ઉપરની દિશા' : 'નીચેની દિશા') : `${s.studySide} અભ્યાસ`;
          const sent = await o.inbox.send({ id, kind: KIND,
            title: `${symbol} · SuperTrend + EMA · ${side}`,
            body: `3-minute candle ${r.lastClosedAt} પર નવી પુષ્ટિ. ${s.direction === 'UP' ? '+' : '−'} | Prediction score ${s.score}/10 (નિયમોનો મેળ, probability નથી). બંધ ભાવ ${s.close}; રદ-સ્તર ${s.cancelLevel}. SuperTrend(10,2) અને EMA9/21 એક દિશામાં. પાછળ ન દોડો; option premium/IV અલગ તપાસો. INFO_ONLY — આ ઐતિહાસિક alert છે, order નથી.` });
          if (!sent?.delivered) throw Error('ALERT_DELIVERY_FAILED');
          dayLog(context.day, { id, symbol, kind: r.instrumentKind, dir: s.direction === 'UP' ? 1 : -1, direction: s.direction, at: new Date(now()).toISOString(), candleClosedAt: r.lastClosedAt, score: s.score, close: s.close, cancelLevel: s.cancelLevel });
        }
        ledger.ids[symbol] = id;
        writeJsonSync(file, ledger, { backup: true });
        evaluated.add(symbol);
      }
      view.lastScanAt = new Date(now()).toISOString(); view.error = null;
    } catch (e) { view.error = e.code || e.message || 'ALERT_SCAN_FAILED'; }
    finally { busy = false; }
  }
  function start() {
    if (timer !== null) return;
    stopped = false; view.running = true;
    timer = every(() => { void tick(); }, 15000); timer?.unref?.();
    void tick();
  }
  function stop() { stopped = true; view.running = false; if (timer !== null) clear(timer); timer = null; evaluated.clear(); readySymbols.clear(); }
  return { start, stop, tick, status };
}
module.exports = { create, KIND };
