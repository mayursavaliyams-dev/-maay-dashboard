/* ═══════════════════════════════════════════════════════════════════════════
   ui-help.js — the ONE glossary, "?" tooltips on table headers and metrics, and the
   first-run tour (UI Step 9, docs/232-UI-UPGRADE-REPORT.md). ui-kit.js loads it on first use:

     UIKit.help.headers(tableEl, page)  → a "?" button in every <th> whose label is in the glossary
                                          (re-applied after every page re-render of the header)
     UIKit.help.mark(el)                → "?" buttons for every [data-help="id"] inside el
     UIKit.help.tour(steps, key)        → a skippable step tour, shown once (localStorage, try/catch)
     UIHelp.GLOSSARY / UIHelp.render(el) → the glossary page (/glossary.html) reads the same list

   The "?" is drawn by CSS (::after) and carries an aria-label, so the header's TEXT does not change:
   the shared table helper (ui-table.js) keys hidden columns, card roles and the CSV header on that text.
   A click on "?" is stopped in the capture phase, so it never also sorts the column.

   HONESTY: definitions say what the number IS and how it is computed, never what it predicts. Where a
   family failed its backtest (docs/218: every signal family failed Phase 4) the entry says INFO ONLY.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.UIHelp) return;

  /* id · t (label) · d (definition) · f (formula / source) · g (group) · h (header texts that map here) */
  var G = [
    // ── signals scanner (iv-oi-ema) ──
    { id: 'time', g: 'Scanner', t: 'Time', h: ['Time'], d: 'Close time (IST) of the candle the row was computed on, or the time an event was recorded.', f: 'main timeframe = 5-minute candles (config/option-system.json)' },
    { id: 'symbol', g: 'Scanner', t: 'Symbol', h: ['Symbol', 'Underlying'], d: 'The underlying: an F&O stock, or an index (marked INDEX).', f: '—' },
    { id: 'side', g: 'Scanner', t: 'Side', h: ['Side'], d: 'CALL or PUT only when EVERY gate passed; otherwise WAIT. A side is not an order and nothing acts on it. Every signal family failed its Phase 4 backtest (docs/218), so a side is INFO ONLY.', f: 'all gates PASS → side of the score sign; any gate FAIL or missing input → WAIT' },
    { id: 'score', g: 'Scanner', t: 'Score x/10 ±', h: ['Score x/10 ±', 'Score'], d: 'How many of the 12 checks agree, scaled to 10. The sign is the direction the checks lean (+ CALL side, − PUT side). A high score is not a probability.', f: 'shown = round(raw × 10 ÷ 15), clamped 1–10' },
    { id: 'raw', g: 'Scanner', t: 'Raw /15', h: ['Raw /15'], d: 'Points before scaling. "(has/of data)" = checks that had their input; a check with missing data scores 0, never a guess.', f: 'EMA cross 3 · IV rising 2 · OI improving 2 · 15-min confirm, volume, VWAP, IV level, NIFTY, sector, relative strength, option flow 1 each · fresh writing against = penalty' },
    { id: 'emacross', g: 'Scanner', t: 'EMA Cross', h: ['EMA Cross'], d: 'Latest EMA 9 × EMA 21 cross on the main timeframe. ▲ BULL = fast crossed above slow, ▼ BEAR = below; ✓ = valid by the scanner rules. The EMA family backtest is FAIL (docs/209: PF 0.74).', f: 'EMA(n) = close × k + EMA(prev) × (1 − k), k = 2 ÷ (n + 1)' },
    { id: 'crosstime', g: 'Scanner', t: 'Cross Time', h: ['Cross Time'], d: 'Close time of the candle on which the cross happened.', f: '—' },
    { id: 'crossprice', g: 'Scanner', t: 'Cross Price', h: ['Cross Price'], d: 'Underlying close on the cross candle.', f: '—' },
    { id: 'barssince', g: 'Scanner', t: 'Bars Since', h: ['Bars Since'], d: 'Candles since the cross.', f: 'count of closed candles after the cross candle' },
    { id: 'sincecross', g: 'Scanner', t: '% Since Cross', h: ['% Since Cross'], d: 'How far price has moved since the cross.', f: '(close − cross price) ÷ cross price × 100' },
    { id: 'ivnow', g: 'Scanner', t: 'IV Now', h: ['IV Now'], d: 'ATM implied volatility now, in %. The source (feed or Black-Scholes sweep) is on hover; bsm = ESTIMATED.', f: 'average of ATM CE and PE IV' },
    { id: 'ivdopen', g: 'Scanner', t: 'IV Δ Open', h: ['IV Δ Open'], d: 'Change in ATM IV since the open, in IV points.', f: 'IV now − IV at the first reading after 09:15' },
    { id: 'ivvs7', g: 'Scanner', t: 'IV vs 7D', h: ['IV vs 7D'], d: 'ATM IV now against its 7-day average, in IV points.', f: 'IV now − mean(IV of the last 7 sessions)' },
    { id: 'ivpct', g: 'Scanner', t: 'IV %ile', h: ['IV %ile', 'IV · ક્રમ'], d: 'Share of past sessions whose IV was below today\'s. "short" = the IV history is shorter than the minimum days needed, so no percentile is shown.', f: 'count(IV past < IV now) ÷ days × 100, only when days ≥ the configured minimum' },
    { id: 'oibuildup', g: 'Scanner', t: 'OI Buildup', h: ['OI Buildup'], d: 'Price change read together with open-interest change on the ATM ± 2 strikes.', f: 'price ↑ OI ↑ long buildup · price ↓ OI ↑ short buildup · price ↑ OI ↓ short covering · price ↓ OI ↓ long unwinding' },
    { id: 'oid15', g: 'Scanner', t: 'OI Δ 15m', h: ['OI Δ 15m', 'OI ફેરફાર'], d: 'Change in open interest of the ATM ± 2 strikes over 15 minutes, in %.', f: '(OI now − OI 15 min ago) ÷ OI 15 min ago × 100' },
    { id: 'pcr', g: 'Scanner', t: 'PCR', h: ['PCR'], d: 'Put–call ratio of open interest. A magnitude only; it is never turned into an exposure number.', f: 'total PE OI ÷ total CE OI (strikes read)' },
    { id: 'volx', g: 'Scanner', t: 'Vol x', h: ['Vol x'], d: 'Volume of the last candle against its recent average.', f: 'volume(last 5-min) ÷ average volume(previous 20 candles)' },
    { id: 'vwap', g: 'Scanner', t: 'VWAP', h: ['VWAP'], d: 'Whether price is above or below the session VWAP. An index has no volume, so no VWAP.', f: 'VWAP = Σ(hlc3 × volume) ÷ Σ volume since 09:15' },
    { id: 'nifty', g: 'Scanner', t: 'NIFTY', h: ['NIFTY'], d: 'Side of NIFTY\'s own 15-minute EMA 9/21 and its effect on the score.', f: '+1 same side as the row, −1 against' },
    { id: 'sector', g: 'Scanner', t: 'Sector', h: ['Sector'], d: 'Sector index of the stock and the side of its 15-minute EMA 9/21. "—" = no sector mapped.', f: '—' },
    { id: 'rs', g: 'Scanner', t: 'RS %', h: ['RS %'], d: 'Relative strength: how much better or worse than NIFTY the stock moved today.', f: 'stock % change − NIFTY % change (since the open)' },
    { id: 'optflow', g: 'Scanner', t: 'Opt Flow', h: ['Opt Flow'], d: '✓ when the option premium trades above its own session VWAP AND option volume is high.', f: 'premium > premium VWAP AND option volume > 2 × its 20-candle average' },
    { id: 'room', g: 'Scanner', t: 'Room %', h: ['Room %'], d: 'Distance from spot to the nearest OI wall on the side\'s way (CE wall above for CALL, PE wall below for PUT), in % of spot.', f: '|wall − spot| ÷ spot × 100; gate needs ≥ room_x × (target% × premium ÷ |delta|) points' },
    { id: 'expmove', g: 'Scanner', t: 'Exp Move %', h: ['Exp Move %'], d: 'Expected remaining move of the underlying today, in % of spot. Capped by the daily ATR.', f: 'ATR(15-min) × √(candles left), capped at ATR(14 days); ÷ spot × 100' },
    { id: 'bemove', g: 'Scanner', t: 'BE Move %', h: ['BE Move %'], d: 'Underlying move needed for the ATM option to break even, in % of spot.', f: 'premium ÷ |delta| ÷ spot × 100' },
    { id: 'theta', g: 'Scanner', t: 'Theta ₹/hr', h: ['Theta ₹/hr'], d: 'Time decay of one lot per trading hour (a cost to a buyer).', f: 'theta per day × lot ÷ session hours' },
    { id: 'potx', g: 'Scanner', t: 'Potential X', h: ['Potential X', 'Potential'], d: 'What the premium would be worth if the underlying made its expected move, as a multiple of today\'s premium. A model value, not a forecast.', f: 'BS price(spot ± expected move, same IV) ÷ premium now' },
    { id: 'prob', g: 'Scanner', t: 'Prob', h: ['Prob', 'Prob (n)'], d: 'Beside a multiple: |delta| (risk-neutral, approximate) unless a MEASURED frequency exists for that bucket with n ≥ 30. "n/a" = too few cases. Not a probability of profit.', f: '|delta|, or measured hits ÷ n in the bucket' },
    { id: 'mismatch', g: 'Scanner', t: 'Mismatch', h: ['Mismatch'], d: 'Latest OI-versus-price mismatch event for the symbol (OI says one thing, price another).', f: 'oiPriceMismatch rule, alerts-engine' },
    { id: 'premium', g: 'Scanner', t: 'ATM/OTM1 Premium', h: ['ATM/OTM1 Premium', 'Premium'], d: 'Last premium of the ATM option and of the first out-of-the-money strike, on the side\'s type. Bid/ask and spread on hover.', f: '—' },
    { id: 'lot', g: 'Scanner', t: 'Lot', h: ['Lot'], d: 'Contract lot size from the instrument registry / NSE lot file. Never a typed number: missing lot → "—" and every ₹ figure is "—".', f: 'registry (Dhan master = NSE lot file)' },
    { id: 'onelot', g: 'Scanner', t: '1-Lot ₹', h: ['1-Lot ₹'], d: 'Cost of one lot at the current premium.', f: 'premium × lot' },
    { id: 'lots', g: 'Scanner', t: 'Lots', h: ['Lots'], d: 'How many lots the per-trade capital rule allows. CAPITAL TOO LOW = one lot costs more than the rule allows.', f: 'floor(capital per trade ÷ 1-lot ₹)' },
    { id: 'sltarget', g: 'Scanner', t: 'SL/Target', h: ['SL/Target'], d: 'Paper stop-loss and target premium from the configured exit plan.', f: 'premium × (1 − SL%) / premium × (1 + target%)' },
    { id: 'lossprofit', g: 'Scanner', t: 'Loss/Profit ₹', h: ['Loss/Profit ₹'], d: 'Paper ₹ at the stop and at the target, net of estimated charges. Charge rates are UNKNOWN (THE-ONE-DOCUMENT E1), so these are estimates.', f: '(premium − SL) × qty + charges / (target − premium) × qty − charges' },
    { id: 'news', g: 'Scanner', t: 'News ±', h: ['News ±', 'સમાચાર'], d: 'Score of the latest news item for the symbol and its sign. Measured: news did not lead 184 of 187 big moves — context, not a signal.', f: 'news-diagram score 0–10, sign + / −' },
    { id: 'flags', g: 'Scanner', t: 'Flags', h: ['Flags'], d: 'Trust and risk states of the row: LOTTERY, NEWS AGAINST, CAPITAL TOO LOW, STALE, IV TOO HIGH, candidates.', f: '—' },
    // ── High-Low (stock-hl) ──
    { id: 'hl-stock', g: 'High-Low', t: 'Stock / Contract', h: ['Stock', 'Contract'], d: 'The F&O stock, or one option contract of it (strike + CE/PE).', f: '—' },
    { id: 'hl-rank', g: 'High-Low', t: '#', h: ['#'], d: 'Row rank in the current sort.', f: '—' },
    { id: 'hl-spot', g: 'High-Low', t: 'Spot', h: ['Spot'], d: 'The stock\'s last traded price and its change from the day\'s open.', f: '(last − open) ÷ open × 100' },
    { id: 'hl-slow', g: 'High-Low', t: 'Stock low / high', h: ['Stock low', 'Stock high'], d: 'The stock\'s own day low / high and the minute it happened (snapshots where its volume rose).', f: 'min / max of minute snapshots' },
    { id: 'hl-best', g: 'High-Low', t: 'Best contract', h: ['Best contract'], d: 'The contract with the best low-then-high capture today among the strikes and side selected.', f: 'max(capture ×)' },
    { id: 'hl-buy', g: 'High-Low', t: 'Buy low / Sell high', h: ['Buy low', 'Sell high'], d: 'The lowest print BEFORE the later highest print, and that high. HINDSIGHT: nobody times both ends.', f: 'low = min before the high; high = max after that low' },
    { id: 'hl-cap', g: 'High-Low', t: 'Capture ×', h: ['Capture ×', 'Best capture'], d: 'Sell ÷ buy in time order — an UPPER BOUND, not something a trader could have taken.', f: 'sell high ÷ buy low (low first)' },
    { id: 'hl-min', g: 'High-Low', t: 'Low→High', h: ['Low→High'], d: 'Minutes from the low print to the high print, when the low came first.', f: 'high time − low time' },
    { id: 'hl-x2', g: 'High-Low', t: '≥2× contracts', h: ['≥2× contracts'], d: 'Contracts whose high ÷ low reached 2×, and of them how many made the low first.', f: 'count(high ÷ low ≥ 2)' },
    { id: 'hl-maxx', g: 'High-Low', t: 'Max high÷low', h: ['Max high÷low', 'High ÷ low'], d: 'Day high ÷ day low in EITHER order (so it can overstate what was capturable).', f: 'day high ÷ day low' },
    { id: 'hl-near', g: 'High-Low', t: 'Near low', h: ['Near low'], d: 'Contracts whose LTP is within the near-low % of their day low.', f: '(LTP − low) ÷ low × 100 ≤ near %' },
    { id: 'hl-atm', g: 'High-Low', t: 'ATM', h: ['ATM'], d: 'Strikes from the one nearest the stock\'s last price (0 = ATM, + = higher strike).', f: '—' },
    { id: 'hl-dlow', g: 'High-Low', t: 'Day low / Day high', h: ['Day low', 'Day high'], d: 'Lowest / highest print of the contract today and when.', f: 'minute snapshots, not ticks' },
    { id: 'hl-lowfirst', g: 'High-Low', t: 'Low first?', h: ['Low first?'], d: 'YES = the high came after the low (a buy-low → sell-high pair existed). NO = the high came first.', f: '—' },
    { id: 'hl-ltp', g: 'High-Low', t: 'LTP', h: ['LTP'], d: 'Last trade seen (a snapshot where the day volume rose) and its age in minutes.', f: '—' },
    { id: 'hl-from', g: 'High-Low', t: 'From low', h: ['From low'], d: 'How far the LTP sits above the day low. 0% = at the low.', f: '(LTP − low) ÷ low × 100' },
    { id: 'hl-prints', g: 'High-Low', t: 'Prints', h: ['Prints'], d: 'Snapshots at which this contract traded. A 3× off five prints is thin.', f: '—' },
    { id: 'expiry', g: 'High-Low', t: 'Expiry', h: ['Expiry'], d: 'Contract expiry date. EXPIRY / EXPIRY-1 flags the last two sessions (premiums behave differently).', f: '—' },
    // ── Writing board ──
    { id: 'wb-strike', g: 'Writing', t: 'Strike', h: ['Strike'], d: 'Option strike of the event.', f: '—' },
    { id: 'wb-cepe', g: 'Writing', t: 'CE/PE', h: ['CE/PE'], d: 'Call (CE) or put (PE).', f: '—' },
    { id: 'wb-type', g: 'Writing', t: 'Type', h: ['Type'], d: 'Class of the OI + premium change on that candle.', f: 'CW = CE OI ↑ premium ↓/flat · PW = PE OI ↑ premium ↓/flat · CB/PB = OI ↑ premium ↑ · CSC/PSC = OI ↓ premium ↑ · UNW = OI ↓ premium ↓/flat' },
    { id: 'wb-doic', g: 'Writing', t: 'OI Δ (contracts)', h: ['OI Δ (contracts)'], d: 'Change in open interest on the candle, in contracts. "—" = lot unknown.', f: 'Δ OI units ÷ lot' },
    { id: 'wb-doipct', g: 'Writing', t: 'OI Δ %', h: ['OI Δ %'], d: 'Change in open interest on the candle, in %.', f: 'Δ OI ÷ OI before × 100' },
    { id: 'wb-dppct', g: 'Writing', t: 'Premium Δ %', h: ['Premium Δ %'], d: 'Change in premium on the candle, in %.', f: '(close − previous close) ÷ previous close × 100' },
    { id: 'wb-strength', g: 'Writing', t: 'Strength', h: ['Strength'], d: 'How unusual the OI change is for that strike, 1–10.', f: '|OI Δ contracts| ÷ the strike\'s 20-window average × 2.5, capped at 10' },
    { id: 'wb-dist', g: 'Writing', t: 'Distance from spot %', h: ['Distance from spot %'], d: 'How far the strike is from spot.', f: '(strike − spot) ÷ spot × 100' },
    { id: 'wb-bias', g: 'Writing', t: 'Bias', h: ['Bias'], d: 'The classic textbook reading of the type — not a measured forecast.', f: '—' },
    { id: 'chart', g: 'General', t: 'Chart', h: ['Chart', 'Chart ↗'], d: 'Opens the shared chart drawer on the exact candle of this row (Ctrl/middle-click: the full chart page).', f: 'UIKit.openChart(symbol, tf, at)' },
    // ── Move watch (Gujarati headers) ──
    { id: 'mw-stock', g: 'Move watch', t: 'Stock', h: ['સ્ટોક'], d: 'The F&O stock; click opens its research detail.', f: '—' },
    { id: 'mw-score', g: 'Move watch', t: 'Move score', h: ['સ્કોર'], d: 'Measured-signal points for a BIG move next session — size only, never direction.', f: 'day after results 5 · meeting day 3 · IV top 10% 2 (top 25% 1) · OI +10% 1; IV with ATM spread > 5% is not counted' },
    { id: 'mw-why', g: 'Move watch', t: 'Reasons', h: ['કારણ'], d: 'Which measured signals added points.', f: '—' },
    { id: 'mw-spot', g: 'Move watch', t: 'Price · change', h: ['ભાવ · ફેરફાર'], d: 'Last price and % change today.', f: '(last − previous close) ÷ previous close × 100' },
    { id: 'mw-spark', g: 'Move watch', t: 'Today\'s graph', h: ['આજનો ગ્રાફ'], d: 'Small intraday line of the stock; click opens the chart drawer.', f: '—' },
    { id: 'mw-opt', g: 'Move watch', t: 'ATM · CE / PE', h: ['ATM · CE / PE'], d: 'ATM strike and the CE / PE premiums.', f: '—' },
    { id: 'mw-ami', g: 'Move watch', t: 'AmiBroker', h: ['AmiBroker'], d: 'Latest AmiBroker export for the stock, with its age. STALE when old.', f: '—' },
    // ── Alerts ──
    { id: 'al-pri', g: 'Alerts', t: 'Pri (P1–P5)', h: ['Pri'], d: 'Priority. P1 target candidates (2X / 5X, measured), P2 trade, P3 risk & exit, P4 info, P5 system.', f: 'set per alert type in alerts-engine (config/alerts.json)' },
    { id: 'al-tag', g: 'Alerts', t: 'Tag', h: ['Tag'], d: '[INDEX] or [STOCK] — which universe raised the alert.', f: '—' },
    { id: 'al-alert', g: 'Alerts', t: 'Alert', h: ['Alert'], d: 'Alert title, the rule number and name.', f: '—' },
    { id: 'al-contract', g: 'Alerts', t: 'Contract / subject', h: ['Contract / subject'], d: 'The option contract or the subject the alert is about.', f: '—' },
    { id: 'al-delivered', g: 'Alerts', t: 'Delivered', h: ['Delivered'], d: 'Channels the alert reached (inbox, toast, sound). "logged only" / muted alerts were recorded but not delivered.', f: '—' },
    { id: 'al-outcome', g: 'Alerts', t: 'Outcome', h: ['Outcome'], d: 'What the premium did AFTER the alert, from the recorded minute closes: highest multiple reached and whether −30% (the stop) was touched. "—" = no outcome recorded (the summary is final at 15:45).', f: 'max close after ÷ price at alert; SL hit = any close ≤ 0.70 × price at alert' },
    { id: 'al-unread', g: 'Alerts', t: 'Unread', h: ['●'], d: 'A dot marks an alert you have not opened on this device (kept in this browser only).', f: '—' },
    // ── Home cards / metrics ──
    { id: 'm-indexpct', g: 'Home', t: 'Index %', d: 'Change of the index from the previous close. "closed" = the feed marks the session closed; the last price is shown.', f: '(last − previous close) ÷ previous close × 100' },
    { id: 'm-vix', g: 'Home', t: 'India VIX', d: 'NSE volatility index (30-day implied volatility of NIFTY options), with its change and regime.', f: '/api/vix' },
    { id: 'm-breadth', g: 'Home', t: 'Breadth (scanner)', d: 'Of the scanner\'s symbols, how many trade above vs below their session VWAP. NOT the NSE advance/decline count — no endpoint in the bot serves that.', f: 'count(VWAP side = above) / count(below), /api/iv-oi-ema/table' },
    { id: 'm-signals', g: 'Home', t: 'Top signals', d: 'The five strongest scanner rows by score. Every signal family failed its Phase 4 backtest (docs/218), so they are INFO ONLY; WAIT rows are shown when nothing passed every gate.', f: 'sort by |score|, then raw' },
    { id: 'm-hits', g: 'Home', t: '2X / 5X hits', d: 'Option premiums that ARE k× their lowest close today — a fact, not a forecast (closes only).', f: 'premium close ÷ lowest close today ≥ 2 (or 5)' },
    { id: 'm-news', g: 'Home', t: 'Top news', d: 'Highest-scored news items of the current window, with score and side. Context, not a signal.', f: '/api/news-report/:day/diagram' },
    { id: 'm-buzz', g: 'Home', t: 'Open buzz', d: 'Rumours from public sources not yet confirmed or denied. UNVERIFIED until CONFIRMED; buzz never changes a score or side.', f: 'buzz + corroborating items, /api/buzz/view' },
    { id: 'm-health', g: 'Home', t: 'Feed health', d: 'The bot\'s own verdict on its data feed, heartbeats, signal health and forward test.', f: '/api/ops/health' },
    { id: 'm-paper', g: 'Home', t: 'Paper P&L today', d: 'PAPER profit and loss of trades CLOSED today by the signal paper engine, plus today\'s P&L the risk module reports for the directional engines. No real order exists.', f: 'Σ pnl of signal-paper trades closed today (IST) + /api/risk totalTodayPnl' },
    { id: 'm-risk', g: 'Home', t: 'Risk limits used', d: 'Share of the daily loss limit already used, trades today against the cap, and consecutive losses against the halt level.', f: 'used% = today\'s loss ÷ daily loss limit × 100 (/api/risk)' },
    { id: 'm-events', g: 'Home', t: 'Next events', d: 'Board meetings / results and ex-dates in the next 3 days. A meeting says WHEN, not how far or which way.', f: '/api/results-watch + /api/catalyst-calendar' },
    { id: 'pop', g: 'General', t: 'PoP (risk-neutral, 1−|Δ|)', d: 'Probability of finishing out of the money under the risk-neutral model — not the probability of profit and not a safety guarantee. Shown capped at "≥99%", never 100%.', f: '(1 − |delta|) × 100' },
    { id: 'paper', g: 'General', t: 'PAPER', d: 'Paper trading only — no real order is placed anywhere in this app.', f: '—' },
    { id: 'stale', g: 'General', t: 'STALE', d: 'The data is older than it should be. It is shown as recorded, never refreshed by guessing.', f: 'age > the page\'s freshness limit' },
    { id: 'unverified', g: 'General', t: 'UNVERIFIED', d: 'Not confirmed by a second source.', f: '—' },
    { id: 'info_only', g: 'General', t: 'INFO_ONLY', d: 'Information only — not a trade signal. Used wherever a backtest failed or was never run.', f: '—' },
    { id: 'dash', g: 'General', t: '— (dash)', d: 'The value is not available. It is never 0: a real zero prints as 0.', f: 'null → "—"' }
  ];
  var BY = {}, HEAD = {};
  G.forEach(function (e) { BY[e.id] = e; (e.h || []).forEach(function (h) { var k = norm(h); if (!HEAD[k]) HEAD[k] = []; HEAD[k].push(e); }); });
  function norm(s) { return String(s || '').replace(/[▲▼⇅]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* a header text can mean different things on two pages ("Time", "Score"): the page's own group wins */
  var PAGE_GROUP = { 'iv-oi-ema': 'Scanner', 'stock-hl': 'High-Low', 'writing-board': 'Writing', 'move-watch': 'Move watch', 'alerts': 'Alerts', 'home': 'Home' };
  function lookup(label, page) {
    var list = HEAD[norm(label)]; if (!list) return null;
    var g = PAGE_GROUP[page];
    for (var i = 0; i < list.length; i++) if (list[i].g === g) return list[i];
    return list[0];
  }
  function btn(e) {
    return '<button type="button" class="uik-help" data-help-id="' + esc(e.id) + '" aria-label="What is ' + esc(e.t) + '?" aria-haspopup="dialog"></button>';
  }

  /* ── popover (one, reused) ── */
  var pop = null, popFor = null;
  function closePop(back) {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    if (back && popFor && document.contains(popFor)) popFor.focus();
    if (popFor) popFor.setAttribute('aria-expanded', 'false');
    popFor = null;
  }
  function openPop(b) {
    var e = BY[b.getAttribute('data-help-id')]; if (!e) return;
    if (!pop) {
      pop = document.createElement('div'); pop.className = 'uik-helppop'; pop.id = 'uikHelpPop'; pop.hidden = true;
      pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-modal', 'false');
      document.body.appendChild(pop);
    }
    if (popFor === b && !pop.hidden) { closePop(true); return; }
    pop.setAttribute('aria-label', e.t);
    pop.innerHTML = '<div class="uik-helppop-hd"><b>' + esc(e.t) + '</b><button type="button" class="uik-iconbtn uik-helppop-x" aria-label="Close">✕</button></div>'
      + '<p>' + esc(e.d) + '</p>' + (e.f && e.f !== '—' ? '<p class="uik-helppop-f"><span>Formula / source</span>' + esc(e.f) + '</p>' : '')
      + '<a href="/glossary.html#' + esc(e.id) + '">Glossary →</a>';
    pop.hidden = false;
    var r = b.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 16);
    pop.style.width = w + 'px';
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    var top = r.bottom + 6; pop.style.left = left + 'px'; pop.style.top = top + 'px';
    var ph = pop.getBoundingClientRect().height;
    if (top + ph > window.innerHeight - 8) pop.style.top = Math.max(8, r.top - ph - 6) + 'px';
    if (popFor) popFor.setAttribute('aria-expanded', 'false');
    popFor = b; b.setAttribute('aria-expanded', 'true');
    pop.querySelector('.uik-helppop-x').focus();
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('.uik-help');
    if (b) { ev.stopPropagation(); ev.preventDefault(); openPop(b); return; }   // capture: the header never also sorts
    if (pop && !pop.hidden) {
      if (ev.target.closest('.uik-helppop-x')) { ev.stopPropagation(); closePop(true); return; }
      if (!ev.target.closest('.uik-helppop')) closePop(false);
    }
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && pop && !pop.hidden) { ev.stopPropagation(); closePop(true); }
    /* Enter / Space on a "?" inside a <th>: the page may bind keydown on headers — keep it ours */
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList && ev.target.classList.contains('uik-help')) { ev.preventDefault(); ev.stopPropagation(); openPop(ev.target); }
  }, true);
  window.addEventListener('scroll', function () { closePop(false); }, true);

  /* ── header decoration ── */
  function decorate(table, page) {
    var head = table.tHead; if (!head) return 0;
    var n = 0;
    [].forEach.call(head.querySelectorAll('th'), function (th) {
      if (th.querySelector('.uik-help')) { n++; return; }
      var label = th.textContent;
      var e = lookup(label, page); if (!e) return;
      th.insertAdjacentHTML('beforeend', btn(e)); n++;
    });
    return n;
  }
  function headers(table, page) {
    if (!table) return null;
    page = page || location.pathname.replace(/^\/|\.html$/g, '');
    decorate(table, page);
    if (table.__uikHelp) return table.__uikHelp;
    var busy = false;
    var mo = new MutationObserver(function () { if (busy) return; busy = true; requestAnimationFrame(function () { decorate(table, page); mo.takeRecords(); busy = false; }); });
    mo.observe(table, { childList: true, subtree: true });   // the page re-renders its header (iv-oi-ema per tab, stock-hl per view)
    table.__uikHelp = { stop: function () { mo.disconnect(); } };
    return table.__uikHelp;
  }
  /** every [data-help="id"] inside el gets a "?" after it (cards, KPI labels) */
  function mark(el) {
    [].forEach.call((el || document).querySelectorAll('[data-help]'), function (x) {
      if (x.querySelector(':scope > .uik-help')) return;
      var e = BY[x.getAttribute('data-help')]; if (e) x.insertAdjacentHTML('beforeend', btn(e));
    });
  }

  /* ── first-run tour: steps [{sel, title, text}], shown once per key; Skip / Esc ends it ── */
  function seen(key, set) {
    try { if (set) { localStorage.setItem('ag-tour-' + key, '1'); return true; } return localStorage.getItem('ag-tour-' + key) === '1'; }
    catch (e) { return set ? false : false; }
  }
  function tour(steps, key, force) {
    if (!steps || !steps.length) return;
    if (!force && seen(key)) return;
    var i = 0, box = document.createElement('div'), ring = document.createElement('div'), back = document.activeElement;
    box.className = 'uik-tour'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'false'); box.setAttribute('aria-live', 'polite');
    ring.className = 'uik-tour-ring'; ring.setAttribute('aria-hidden', 'true');
    document.body.appendChild(ring); document.body.appendChild(box);
    function end() { seen(key, true); box.remove(); ring.remove(); document.removeEventListener('keydown', onKey, true); if (back && back.focus) back.focus(); }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); end(); } }
    document.addEventListener('keydown', onKey, true);
    function show() {
      var s = steps[i], el = s.sel ? document.querySelector(s.sel) : null;
      box.setAttribute('aria-label', 'Tour step ' + (i + 1) + ' of ' + steps.length);
      box.innerHTML = '<div class="uik-tour-n">Step ' + (i + 1) + ' of ' + steps.length + '</div><b>' + esc(s.title) + '</b><p>' + esc(s.text) + '</p>'
        + '<div class="uik-tour-ft"><button type="button" class="uik-tour-skip">Skip tour</button>'
        + (i > 0 ? '<button type="button" class="uik-tour-prev">Back</button>' : '')
        + '<button type="button" class="uik-tour-next">' + (i === steps.length - 1 ? 'Done' : 'Next') + '</button></div>';
      if (el) {
        try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { agCatch('ui-help.scroll', e, 'scrollIntoView options unsupported (old browser): the ring is still placed on the element'); }
        var r = el.getBoundingClientRect();
        ring.hidden = false; ring.style.left = (r.left - 4) + 'px'; ring.style.top = (r.top - 4) + 'px'; ring.style.width = (r.width + 8) + 'px'; ring.style.height = (r.height + 8) + 'px';
        var mobile = window.matchMedia('(max-width:600px)').matches;
        if (mobile) { box.style.left = '8px'; box.style.right = '8px'; box.style.top = 'auto'; box.style.bottom = 'calc(var(--uik-bottom-h, 0px) + 8px)'; }
        else {
          var bw = 320, left = Math.max(8, Math.min(window.innerWidth - bw - 8, r.left)), top = r.bottom + 10;
          if (top + 200 > window.innerHeight) top = Math.max(8, r.top - 210);
          box.style.left = left + 'px'; box.style.top = top + 'px'; box.style.right = 'auto'; box.style.bottom = 'auto';
        }
      } else { ring.hidden = true; box.style.left = '50%'; box.style.top = '30%'; box.style.transform = 'translateX(-50%)'; }
      box.querySelector('.uik-tour-skip').onclick = end;
      var p = box.querySelector('.uik-tour-prev'); if (p) p.onclick = function () { i--; show(); };
      box.querySelector('.uik-tour-next').onclick = function () { if (i === steps.length - 1) end(); else { i++; show(); } };
      box.querySelector('.uik-tour-next').focus();
    }
    show();
  }

  /* ── glossary page ── */
  function render(el, q) {
    q = norm(q || '');
    var groups = {}, order = [];
    G.forEach(function (e) {
      if (q && (norm(e.t) + ' ' + norm(e.d) + ' ' + norm(e.f)).indexOf(q) < 0) return;
      if (!groups[e.g]) { groups[e.g] = []; order.push(e.g); }
      groups[e.g].push(e);
    });
    if (!order.length) { el.innerHTML = '<div class="uik-empty" role="status"><b>No term matches “' + esc(q) + '”</b><span>Try a shorter word (e.g. "IV", "lot", "PoP").</span></div>'; return 0; }
    var n = 0;
    el.innerHTML = order.map(function (g) {
      return '<section class="gl-sec" aria-labelledby="gl-' + esc(g.replace(/\W+/g, '')) + '"><h2 id="gl-' + esc(g.replace(/\W+/g, '')) + '">' + esc(g) + '</h2><dl>'
        + groups[g].map(function (e) { n++; return '<div class="gl-item" id="' + esc(e.id) + '"><dt>' + esc(e.t) + '</dt><dd>' + esc(e.d) + (e.f && e.f !== '—' ? '<code>' + esc(e.f) + '</code>' : '') + '</dd></div>'; }).join('')
        + '</dl></section>';
    }).join('');
    return n;
  }

  window.UIHelp = { GLOSSARY: G, get: function (id) { return BY[id] || null; }, lookup: lookup, headers: headers, mark: mark, tour: tour, render: render, button: function (id) { return BY[id] ? btn(BY[id]) : ''; } };
})();
